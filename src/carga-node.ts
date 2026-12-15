import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import * as XLSX from "xlsx";
import { extractText, getDocumentProxy } from "unpdf";
import { FILA, esCabecera, leerCuenta } from "./core/movimientos.js";
import type { Datos, DocumentoPdf } from "./core/types.js";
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

/** Busca la hoja de movimientos: la que tenga cabeceras con «fecha» y «tipo». */
function hojaMovimientos(wb: XLSX.WorkBook): { nombre: string; filaCabecera: number } {
  for (const nombre of wb.SheetNames) {
    const filas = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[nombre], { header: 1, raw: true });
    for (let i = 0; i < Math.min(filas.length, 10); i++) {
      if (esCabecera(filas[i] ?? [])) {
        return { nombre, filaCabecera: i + 1 };
      }
    }
  }
  throw new Error(`Ninguna hoja del Excel tiene cabeceras de movimientos (Fecha, Tipo…). Hojas: ${wb.SheetNames.join(", ")}`);
}

export function leerExcel(buf: Buffer | Uint8Array, fichero: string): { movimientos: NonNullable<Datos["movimientos"]>; cuenta: Datos["cuenta"] } {
  const wb = XLSX.read(buf, { type: "buffer" });
  const { nombre, filaCabecera } = hojaMovimientos(wb);
  const ws = wb.Sheets[nombre];
  const filas = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { raw: true, range: filaCabecera - 1, defval: null });
  // sheet_to_json se salta las filas en blanco: se guarda la fila real para citarla bien
  for (const f of filas) f[FILA] = ((f as { __rowNum__?: number }).__rowNum__ ?? 0) + 1;
  const nombreCuenta = wb.SheetNames.find((n) => n !== nombre && /cuenta|cliente|datos|info/i.test(n));
  const cuenta = nombreCuenta
    ? leerCuenta(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[nombreCuenta], { header: 1, raw: true }))
    : null;
  return { movimientos: { fichero, hoja: nombre, filas, filaCabecera }, cuenta };
}

export async function leerPdf(buf: Uint8Array, fichero: string): Promise<DocumentoPdf> {
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: false });
  return { fichero, paginas: text as string[] };
}

/**
 * Lee una carpeta de datos: exactamente un .xlsx y cualquier número de .pdf (en subcarpetas también).
 * Con `espacio` (la carpeta de trabajo del usuario) el Excel puede faltar, la carpeta puede no existir aún
 * y se leen también las capturas (capturas/*.json).
 */
export async function cargarCarpeta(dir: string, espacio = false): Promise<Datos> {
  if (!existsSync(dir)) {
    if (espacio) return { cuenta: null, documentos: [], capturas: [] };
    throw new Error(`No existe la carpeta de datos: ${dir}`);
  }
  const ficheros = listar(dir);
  const xlsx = ficheros.filter((f) => /\.xlsx?$/i.test(f) && !/^~\$/.test(f.split(sep).pop()!));
  const capturas = espacio
    ? ficheros.filter((f) => rel(dir, f).startsWith("capturas/") && f.toLowerCase().endsWith(".json")).map((f) => JSON.parse(readFileSync(f, "utf8")) as Captura)
    : [];
  if (xlsx.length !== 1 && !(espacio && xlsx.length === 0)) {
    throw new Error(
      xlsx.length === 0
        ? `No hay ningún Excel de movimientos en ${dir}.`
        : `Hay ${xlsx.length} Excel en ${dir} (${xlsx.map((f) => rel(dir, f)).join(", ")}); debe haber uno solo.`,
    );
  }
  const base = xlsx.length ? leerExcel(readFileSync(xlsx[0]), rel(dir, xlsx[0])) : { cuenta: null };
  const documentos: DocumentoPdf[] = [];
  for (const f of ficheros.filter((f) => /\.pdf$/i.test(f)).sort()) {
    try {
      documentos.push(await leerPdf(readFileSync(f), rel(dir, f)));
    } catch (err) {
      console.error(`habla-con-tu-cartera: no se puede leer ${rel(dir, f)} (${(err as Error).message}); se deja fuera.`);
    }
  }
  let manifiesto: Datos["manifiesto"];
  const m = join(dir, "cartera.json");
  if (existsSync(m)) manifiesto = JSON.parse(readFileSync(m, "utf8"));
  return { ...base, documentos, manifiesto, ...(espacio ? { capturas } : {}) };
}
