/**
 * Los datos que sube un usuario a la versión web: cifrados con una clave que solo está en su enlace.
 * En el almacén (KV) se guarda, bajo el hash del enlace, el contenido cifrado con AES-GCM; sin el enlace no se puede leer.
 * Se borran solos a los 7 días.
 */
import type { Datos } from "./core/types.js";
import type { Captura } from "./core/capturas.js";
import type { Espacio } from "./tools-v2.js";

export interface KV {
  get(k: string): Promise<string | null>;
  put(k: string, v: string, o?: { expirationTtl?: number }): Promise<void>;
  delete(k: string): Promise<void>;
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

async function escribir(kv: KV, token: string, datos: Datos): Promise<void> {
  const { id, clave } = await claves(token);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, clave, await pasar(new TextEncoder().encode(JSON.stringify(datos)), new CompressionStream("gzip"))));
  await kv.put(id, JSON.stringify({ iv: b64(iv), datos: b64(cifrado) }), { expirationTtl: DIAS * 86400 });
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
  const t = await kv.get(id);
  if (!t) return null;
  const { iv, datos } = JSON.parse(t) as { iv: string; datos: string };
  if (iv === conocida) return { version: iv, datos: null };
  const claro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64(iv) }, clave, deB64(datos));
  return { version: iv, datos: JSON.parse(new TextDecoder().decode(await pasar(new Uint8Array(claro), new DecompressionStream("gzip")))) as Datos };
}

export async function leer(kv: KV, token: string): Promise<Datos | null> {
  return (await leerVersion(kv, token))?.datos ?? null;
}

/** Borra los datos de un enlace; false si no había nada (así un enlace inventado no gasta escrituras del almacén). */
export async function borrar(kv: KV, token: string): Promise<boolean> {
  const { id } = await claves(token);
  if ((await kv.get(id)) === null) return false;
  await kv.delete(id);
  return true;
}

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
    if (!datos) throw new Error(`Los datos de este enlace ya no existen (se borran a los ${DIAS} días): vuelve a subirlos en ${this.subir}.`);
    const otras = (datos.capturas ?? []).filter((x) => x.cuenta.toLowerCase() !== c.cuenta.toLowerCase());
    const sustituye = otras.length < (datos.capturas ?? []).length;
    const nuevos = { ...datos, capturas: [...otras, c] };
    this.alCambiar(nuevos); // rehace la cartera: si la captura no vale, falla antes de guardar
    await escribir(this.kv, this.token, nuevos);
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
