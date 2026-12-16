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
// a trozos: String.fromCharCode(...b) desborda la pila con unos cientos de KB
const b64 = (b: Uint8Array) => {
  let t = "";
  for (let i = 0; i < b.length; i += 0x8000) t += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(t).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const deB64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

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
  const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, clave, new TextEncoder().encode(JSON.stringify(datos))));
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
  return { version: iv, datos: JSON.parse(new TextDecoder().decode(claro)) as Datos };
}

export async function leer(kv: KV, token: string): Promise<Datos | null> {
  return (await leerVersion(kv, token))?.datos ?? null;
}

export async function borrar(kv: KV, token: string): Promise<void> {
  await kv.delete((await claves(token)).id);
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
