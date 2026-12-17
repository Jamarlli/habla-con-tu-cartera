/**
 * Los datos que sube un usuario a la versión web: cifrados con una clave que solo está en su enlace.
 * En el almacén (KV) se guarda, bajo el hash del enlace, el contenido cifrado con AES-GCM; sin el enlace no se puede leer.
 * Cada captura va en su propia clave: dos guardadas a la vez no se pisan (el almacén no tiene bloqueos).
 * Se borran solos a los 7 días sin usarlos: cada día de uso vuelve a contar el plazo.
 */
import type { Datos } from "./core/types.js";
import type { Captura } from "./core/capturas.js";
import type { Espacio } from "./tools-v2.js";

export interface KV {
  get(k: string): Promise<string | null>;
  put(k: string, v: string, o?: { expirationTtl?: number }): Promise<void>;
  delete(k: string): Promise<void>;
  list(o: { prefix: string; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
}

export const DIAS = 7;
// El plan gratuito da ~10 ms de CPU por petición: se usa la conversión nativa a base64 si la hay (Workers la tiene).
type ConBase64 = { toBase64?: (o: object) => string };
const fromBase64 = (Uint8Array as unknown as { fromBase64?: (s: string, o: object) => Uint8Array<ArrayBuffer> }).fromBase64;
const b64 = (b: Uint8Array) => {
  const nativa = (b as Uint8Array & ConBase64).toBase64;
  if (nativa) return nativa.call(b, { alphabet: "base64url", omitPadding: true });
  // a trozos: String.fromCharCode(...b) desborda la pila con unos cientos de KB
  let t = "";
  for (let i = 0; i < b.length; i += 0x8000) t += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(t).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const deB64 = (s: string): Uint8Array<ArrayBuffer> => {
  if (fromBase64) return fromBase64(s, { alphabet: "base64url" });
  const t = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const b = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i);
  return b;
};
// Comprimido antes de cifrar: el texto de los PDF ocupa un quinto y hay menos que cifrar, guardar y convertir.
const pasar = async (b: Uint8Array, t: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Blob([b as BlobPart]).stream().pipeThrough(t)).arrayBuffer());

/** Un enlace válido: 32 bytes en base64url (43 caracteres). */
export const esEnlace = (t: string) => /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(t); // el último carácter solo lleva 4 bits

async function claves(token: string): Promise<{ id: string; clave: CryptoKey }> {
  const bytes = deB64(token);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const id = "usuario:" + [...hash].map((x) => x.toString(16).padStart(2, "0")).join("");
  return { id, clave: await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]) };
}

const TTL = { expirationTtl: DIAS * 86400 };
/** Lo guardado en una clave: el contenido cifrado, su iv (la versión) y cuándo se escribió o renovó por última vez. */
interface Guardado {
  iv: string;
  datos: string;
  t?: number;
}

async function cifrar(clave: CryptoKey, x: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, clave, await pasar(new TextEncoder().encode(JSON.stringify(x)), new CompressionStream("gzip"))));
  return JSON.stringify({ iv: b64(iv), datos: b64(cifrado), t: Date.now() } satisfies Guardado);
}
async function descifrar<T>(clave: CryptoKey, g: Guardado): Promise<T> {
  const claro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64(g.iv) }, clave, deB64(g.datos));
  return JSON.parse(new TextDecoder().decode(await pasar(new Uint8Array(claro), new DecompressionStream("gzip")))) as T;
}

/** La clave de la captura de una cuenta: con el enlace dentro, para que el nombre de la cuenta no se pueda adivinar. */
async function claveCaptura(id: string, token: string, cuenta: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${token}\0${cuenta.toLowerCase()}`)));
  return `${id}:captura:${[...h].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

async function clavesCapturas(kv: KV, id: string): Promise<string[]> {
  const out: string[] = [];
  let cursor: string | undefined;
  do {
    const r = await kv.list({ prefix: `${id}:captura:`, cursor });
    out.push(...r.keys.map((k) => k.name));
    cursor = r.list_complete ? undefined : r.cursor;
  } while (cursor);
  return out;
}

async function escribir(kv: KV, token: string, datos: Datos): Promise<void> {
  const { id, clave } = await claves(token);
  await kv.put(id, await cifrar(clave, datos), TTL);
}

/** Guarda unos datos nuevos y devuelve su enlace (el secreto). */
export async function guardar(kv: KV, datos: Datos): Promise<string> {
  const token = b64(crypto.getRandomValues(new Uint8Array(32)));
  await escribir(kv, token, datos);
  return token;
}

/**
 * Los datos de un enlace y su versión (cambia con cada escritura), o null si ya no están.
 * Con `conocida` igual a la versión guardada no se descifra nada (datos: null): la cartera que hay en memoria sigue valiendo.
 */
export async function leerVersion(kv: KV, token: string, conocida?: string): Promise<{ version: string; datos: Datos | null } | null> {
  const { id, clave } = await claves(token);
  const [t, ks] = await Promise.all([kv.get(id), clavesCapturas(kv, id)]);
  if (!t) return null;
  const principal = JSON.parse(t) as Guardado;
  const capturas = (await Promise.all(ks.map(async (k) => [k, await kv.get(k)] as const))).flatMap(([k, v]) => (v ? [[k, JSON.parse(v) as Guardado] as const] : []));
  // el plazo de 7 días vuelve a contar con el uso: como mucho, una escritura al día por clave
  const viejo = (g: Guardado) => !g.t || Date.now() - g.t > 86400_000;
  await Promise.all(
    [[id, principal] as const, ...capturas].filter(([, g]) => viejo(g)).map(([k, g]) => kv.put(k, JSON.stringify({ ...g, t: Date.now() }), TTL)),
  );
  const version = [principal.iv, ...capturas.map(([, g]) => g.iv)].join(".");
  if (version === conocida) return { version, datos: null };
  const datos = await descifrar<Datos>(clave, principal);
  const propias = await Promise.all(capturas.map(([, g]) => descifrar<Captura>(clave, g)));
  if (propias.length) {
    // las de antes de guardar cada captura aparte van dentro de los datos; las de su propia clave mandan
    const nombres = new Set(propias.map((c) => c.cuenta.toLowerCase()));
    datos.capturas = [...(datos.capturas ?? []).filter((c) => !nombres.has(c.cuenta.toLowerCase())), ...propias].sort((a, b) => (a.cuenta < b.cuenta ? -1 : 1));
  }
  return { version, datos };
}

export async function leer(kv: KV, token: string): Promise<Datos | null> {
  return (await leerVersion(kv, token))?.datos ?? null;
}

/** Borra los datos de un enlace; false si no había nada (así un enlace inventado no gasta escrituras del almacén). */
export async function borrar(kv: KV, token: string): Promise<boolean> {
  const { id } = await claves(token);
  const [t, ks] = await Promise.all([kv.get(id), clavesCapturas(kv, id)]);
  if (t === null && !ks.length) return false;
  await Promise.all([...(t === null ? [] : [id]), ...ks].map((k) => kv.delete(k)));
  return true;
}

/** Lo que se dice cuando un enlace ya no tiene datos. */
export const caducado = (subir: string) =>
  `Los datos de este enlace ya no están en el servidor: se borran a los ${DIAS} días sin usarlos, o los borró el cliente. Que vuelva a subirlos en ${subir} (con sus ficheros, o sin ninguno si solo tiene una captura) y conecte el enlace nuevo.`;

/** La carpeta de trabajo de un enlace: se pueden guardar capturas y borrarlo todo; los ficheros se suben en la página. */
export class EspacioRemoto implements Espacio {
  soloLectura = null;
  constructor(
    private kv: KV,
    private token: string,
    private subir: string,
    /** Rehace la cartera con los datos nuevos (null: borrados); si no valen, lanza el error. */
    private alCambiar: (d: Datos | null) => void,
  ) {}

  async cargarFicheros(): Promise<string[]> {
    throw new Error(`En la versión web los ficheros se suben en ${this.subir}: el servidor no ve el ordenador del cliente.`);
  }
  async buscarFicheros(): Promise<never> {
    throw new Error(`En la versión web el servidor no ve el ordenador del cliente: que suba sus ficheros en ${this.subir}.`);
  }
  async guardarCaptura(c: Captura): Promise<boolean> {
    const datos = await leer(this.kv, this.token);
    if (!datos) throw new Error(caducado(this.subir));
    const otras = (datos.capturas ?? []).filter((x) => x.cuenta.toLowerCase() !== c.cuenta.toLowerCase());
    const sustituye = otras.length < (datos.capturas ?? []).length;
    this.alCambiar({ ...datos, capturas: [...otras, c] }); // rehace la cartera: si la captura no vale, falla antes de guardar
    // solo se escribe la clave de esta captura: otra que se guarde a la vez va en la suya
    const { id, clave } = await claves(this.token);
    await this.kv.put(await claveCaptura(id, this.token, c.cuenta), await cifrar(clave, c), TTL);
    return sustituye;
  }
  async cargarEjemplo(): Promise<void> {
    throw new Error("Este enlace es de los datos del cliente; el ejemplo está en el conector general, sin enlace personal.");
  }
  async borrar(): Promise<string> {
    await borrar(this.kv, this.token);
    this.alCambiar(null);
    return `Borrado: los datos de este enlace ya no están en el servidor. Para volver a usarlo, sube los ficheros en ${this.subir}.`;
  }
}
