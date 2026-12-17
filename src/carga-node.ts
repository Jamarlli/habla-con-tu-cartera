import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { leerExcel, leerPdf } from "./carga.js";
import type { Datos, DocumentoPdf } from "./core/types.js";
export { leerExcel, leerPdf };
import type { Captura } from "./core/capturas.js";

function listar(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    if (n.toLowerCase().endsWith(".tmp")) continue; // a medio escribir
    const p = join(dir, n);
    const st = statSync(p, { throwIfNoEntry: false }); // pudo desaparecer entre medias
    if (st?.isDirectory()) out.push(...listar(p));
    else if (st) out.push(p);
  }
  return out;
}

const rel = (base: string, p: string) => relative(base, p).split(sep).join("/");

/**
 * Lee una carpeta de datos: uno o más Excel o CSV de movimientos y cualquier número de .pdf (en subcarpetas también).
 * Con `espacio` (la carpeta de trabajo del usuario) el Excel puede faltar, la carpeta puede no existir aún
 * y se leen también las capturas (capturas/*.json).
 */
export async function cargarCarpeta(dir: string, espacio = false): Promise<Datos> {
  if (!existsSync(dir)) {
    if (espacio) return { cuenta: null, documentos: [], capturas: [] };
    throw new Error(`No existe la carpeta de datos: ${dir}`);
  }
  const ficheros = listar(dir);
  const xlsx = ficheros.filter((f) => /\.(xlsx?|csv)$/i.test(f) && !/^~\$/.test(f.split(sep).pop()!));
  const capturas = espacio
    ? ficheros.filter((f) => rel(dir, f).startsWith("capturas/") && f.toLowerCase().endsWith(".json")).map((f) => JSON.parse(readFileSync(f, "utf8")) as Captura)
    : [];
  if (!xlsx.length && !espacio) throw new Error(`No hay ningún Excel o CSV de movimientos en ${dir}.`);
  // varios ficheros de movimientos (uno por banco o bróker): el primero por nombre es el principal
  // un fichero que no se puede leer se deja fuera con un aviso: no tumba los demás
  const avisos: string[] = [];
  const hojas = xlsx.sort().flatMap((f) => {
    try {
      return [leerExcel(readFileSync(f), rel(dir, f))];
    } catch (e) {
      avisos.push(`No se ha podido leer ${(e as Error).message.replace(/\.$/, "")}; se deja fuera.`);
      return [];
    }
  });
  if (!hojas.length && !espacio && !ficheros.some((f) => /\.pdf$/i.test(f))) throw new Error(avisos.join(" "));
  const base = hojas.length
    ? { ...hojas[0], cuenta: hojas.find((h) => h.cuenta)?.cuenta ?? null, ...(hojas.length > 1 ? { otrosMovimientos: hojas.slice(1).map((h) => h.movimientos) } : {}) }
    : { cuenta: null };
  const documentos: DocumentoPdf[] = [];
  for (const f of ficheros.filter((f) => /\.pdf$/i.test(f)).sort()) {
    try {
      documentos.push(await leerPdf(readFileSync(f), rel(dir, f)));
    } catch (err) {
      console.error(`habla-con-tu-cartera: no se puede leer ${rel(dir, f)} (${(err as Error).message}); se deja fuera.`);
      avisos.push(`No se ha podido leer ${(err as Error).message.replace(/\.$/, "")}; se deja fuera.`);
    }
  }
  let manifiesto: Datos["manifiesto"];
  const m = join(dir, "cartera.json");
  if (existsSync(m)) manifiesto = JSON.parse(readFileSync(m, "utf8"));
  return { ...base, documentos, manifiesto, ...(espacio ? { capturas } : {}), ...(avisos.length ? { avisos } : {}) };
}
