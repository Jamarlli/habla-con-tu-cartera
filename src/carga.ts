// Lectura de un Excel, CSV o PDF desde sus bytes, sin nada de Node: la usan el servidor local y la página de subida (en el navegador).
import * as XLSX from "xlsx";
import { extractText, getDocumentProxy } from "unpdf";
import { FILA, FILA_JUNTA, columnasDe, esCabecera, leerCuenta, normalizar, pareceDegiro } from "./core/movimientos.js";
import type { Datos, DocumentoPdf } from "./core/types.js";

/** Las hojas de movimientos: las que tengan cabeceras con «fecha» y «tipo» (puede haber una por año). */
function hojasMovimientos(wb: XLSX.WorkBook, csv = false): { nombre: string; filaCabecera: number }[] {
  const out: { nombre: string; filaCabecera: number }[] = [];
  let degiro = false;
  for (const nombre of wb.SheetNames) {
    const ws = wb.Sheets[nombre];
    const filas = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true });
    // las filas cuentan desde el principio del rango de la hoja, que no siempre es la fila 1
    const inicio = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]).s.r : 0;
    for (let i = 0; i < Math.min(filas.length, 10); i++) {
      degiro ||= pareceDegiro(Array.from(filas[i] ?? [], (c) => String(c ?? "")));
      if (esCabecera(filas[i] ?? [])) {
        out.push({ nombre, filaCabecera: inicio + i + 1 });
        break;
      }
    }
  }
  if (out.length) return out;
  if (degiro) throw new Error("parece un fichero de transacciones de DEGIRO con un formato que no reconozco: no encuentro la columna del valor de cada operación. Pide al cliente que lo descargue de nuevo desde DEGIRO (Actividad → Transacciones → Exportar CSV) o que cargue el «Estado de cuenta» (Account.csv).");
  if (csv) throw new Error("no tiene cabeceras de movimientos (Fecha, Tipo, Importe…) en sus primeras filas.");
  throw new Error(`Ninguna hoja del Excel tiene cabeceras de movimientos (Fecha, Tipo…). Hojas: ${wb.SheetNames.join(", ")}`);
}

/**
 * «Consultar operaciones» de fondos del portal de Inversis (de ahí se baja MyInvestor): una tabla HTML con la cabecera
 * en dos filas (Fechas: Operación y Liquidación) y dos columnas «Operación» (el número y el tipo).
 * Columnas: Fechas (Operación, Liquidación) · Operación (nº) · Mercado · Operación (tipo) · ISIN · Valor · Títulos/NOMINAL · Divisa · Precio Neto · Importe neto.
 * Se pasa a una hoja normal. Devuelve null si no es ese fichero.
 */
function deInversis(wb: XLSX.WorkBook): XLSX.WorkBook | null {
  const filas = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: "" });
  const norm = (x: unknown) => normalizar(String(x ?? ""));
  const i = filas.findIndex((f) => f.some((c) => norm(c) === "fechas") && f.some((c) => norm(c).startsWith("titulos")));
  if (i < 0) return null;
  const cab = filas[i].map(norm);
  const col = (n: string) => cab.findIndex((c) => c === n || c.startsWith(n));
  const [fecha, tipo, isin, valor, titulos, divisa, precio, importe] = [col("fechas"), cab.lastIndexOf("operacion"), col("isin"), col("valor"), col("titulos"), col("divisa"), col("precio"), col("importe")];
  // decimal: el último separador ("11.626" o "11,626")
  const num = (x: unknown) => {
    const t = String(x ?? "").trim();
    if (!t) return null;
    const dec = t.lastIndexOf(",") > t.lastIndexOf(".") ? "," : ".";
    return Number(t.replace(dec === "," ? /\./g : /,/g, "").replace(",", "."));
  };
  const tipoDe = (t: string) => {
    const n = normalizar(t);
    if (/^(suscr\w*|alta)\b.*\b(traspaso|switch)\b/.test(n)) return "Traspaso entrada";
    if (/^(reemb\w*|baja)\b.*\b(traspaso|switch)\b/.test(n)) return "Traspaso salida";
    return t;
  };
  const aoa: unknown[][] = [["Fecha", "Tipo", "ISIN", "Producto", "Participaciones", "Precio", "Divisa", "Importe"]];
  for (const f of filas.slice(i + 1)) {
    // algunas versiones llevan una columna vacía delante: se ancla en la celda del ISIN
    const j = f.findIndex((c) => /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(String(c).trim()));
    const d = j > isin ? j - isin : 0;
    const v = (k: number) => (k < 0 ? "" : f[k + d]);
    if (!/^\d{4}-\d{2}-\d{2}|^\d{1,2}\/\d{1,2}\/\d{4}/.test(String(v(fecha)).trim())) continue; // la segunda fila de la cabecera, totales…
    aoa.push([String(v(fecha)).trim(), tipoDe(String(v(tipo)).trim()), String(v(isin)).trim(), String(v(valor)).trim(), num(v(titulos)), num(v(precio)), String(v(divisa)).trim() || "EUR", num(v(importe))]);
  }
  const nuevo = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(nuevo, XLSX.utils.aoa_to_sheet(aoa), "Operaciones");
  return nuevo;
}

/** Texto en UTF-8 o, si no lo es, en Windows-1252 (el de muchos bancos). */
function decodificar(buf: Uint8Array): string {
  let texto: string;
  try {
    texto = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    texto = new TextDecoder("windows-1252").decode(buf);
  }
  return texto.replace(/^\uFEFF/, "");
}

export function leerExcel(buf: Uint8Array, fichero: string): { movimientos: NonNullable<Datos["movimientos"]>; cuenta: Datos["cuenta"] } {
  if (!buf.length) throw new Error(`${fichero}: está vacío (0 bytes).`);
  try {
    return leerLibro(buf, fichero);
  } catch (e) {
    const m = (e as Error).message;
    throw new Error(m.startsWith(`${fichero}:`) ? m : `${fichero}: ${m}`);
  }
}

function leerLibro(buf: Uint8Array, fichero: string): { movimientos: NonNullable<Datos["movimientos"]>; cuenta: Datos["cuenta"] } {
  let wb: XLSX.WorkBook;
  let formato: "en" | undefined;
  if (/\.csv$/i.test(fichero)) {
    // como texto, en UTF-8 o, si no lo es, en Windows-1252 (el de muchos bancos): los números y fechas se leen después, como en el Excel
    const texto = decodificar(buf);
    if (!texto.trim()) throw new Error("está vacío.");
    // el separador, por la línea con más campos (la cabecera, no un título que haya antes)
    const cuenta = (l: string, c: string) => l.split(c).length - 1;
    const cabecera = texto.split(/\r?\n/, 20).reduce((a, l) => (cuenta(l, ",") + cuenta(l, ";") > cuenta(a, ",") + cuenta(a, ";") ? l : a), "");
    if (cuenta(cabecera, ",") > cuenta(cabecera, ";")) formato = "en";
    wb = XLSX.read(texto, { type: "string", raw: true });
  } else if (/^\s*</.test(new TextDecoder("latin1").decode(buf.slice(0, 200)))) {
    // un «.xls» que es una tabla HTML (Inversis, MyInvestor…): las celdas como texto, para que las fechas no cambien de día
    wb = XLSX.read(decodificar(buf), { type: "string", raw: true });
    wb = deInversis(wb) ?? wb;
  } else {
    try {
      wb = XLSX.read(buf, { type: "buffer" });
    } catch {
      throw new Error("no es un Excel válido: está dañado, protegido con contraseña o es de otro tipo. Pide al cliente que lo abra y lo vuelva a guardar como .xlsx (sin contraseña) o que lo exporte como CSV.");
    }
  }
  const todas = hojasMovimientos(wb, /\.csv$/i.test(fichero));
  const leer = (h: (typeof todas)[0], desde: number) => {
    const filas = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[h.nombre], { raw: true, range: h.filaCabecera - 1, defval: null });
    // sheet_to_json se salta las filas en blanco: se guarda la fila real para citarla bien
    for (const f of filas) f[FILA] = desde + ((f as { __rowNum__?: number }).__rowNum__ ?? 0) + 1;
    return filas;
  };
  // una hoja con solo la cabecera (la del año nuevo, aún vacía) no cuenta si otras tienen filas
  const hojas = todas.some((h) => leer(h, 0).length) ? todas.filter((h) => leer(h, 0).length) : todas;
  const { nombre, filaCabecera } = hojas[0];
  const filas = leer(hojas[0], 0);
  if (!filas.length && hojas.length === 1) throw new Error(`solo tiene la cabecera${/\.csv$/i.test(fichero) ? "" : ` (hoja «${nombre}»)`}, sin ningún movimiento.`);
  // Más hojas de movimientos (una por año…): con las mismas columnas se leen como la misma cuenta, una detrás de otra
  const avisos: string[] = [];
  const columnas = (fs: Record<string, unknown>[]) => [...new Set(fs.flatMap((f) => Object.keys(f)).filter((k) => k !== FILA && !k.startsWith("__EMPTY")))].map(normalizar).sort().join("|");
  const base = columnas(filas);
  // Una hoja puede repetir filas de otra (todo el año y, aparte, un mes): una fila igual a otra de una hoja ya leída
  // (misma fecha, tipo, ISIN, participaciones e importe) no se cuenta otra vez. Dentro de una misma hoja no se quita nada.
  const col = columnasDe(Object.keys(filas[0] ?? {}).filter((k) => k !== FILA));
  const claves = ["fecha", "tipo", col.isin ? "isin" : "producto", "participaciones", "importe"].map((c) => col[c]).filter(Boolean);
  const clave = (f: Record<string, unknown>) =>
    JSON.stringify(col.fecha && col.tipo ? claves.map((c) => f[c] ?? null) : Object.entries(f).filter(([k]) => k !== FILA && k !== "__rowNum__"));
  // de cada fila, las veces que sale en la hoja leída que más la repite
  const vistas = new Map<string, number>();
  const anotar = (fs: Record<string, unknown>[]) => {
    const n = new Map<string, number>();
    for (const f of fs) n.set(clave(f), (n.get(clave(f)) ?? 0) + 1);
    for (const [k, v] of n) vistas.set(k, Math.max(v, vistas.get(k) ?? 0));
  };
  anotar(filas);
  // otra hoja puede escribir las cabeceras distinto («FECHA», «Operacion»): sus filas pasan a los nombres de la primera
  const nombres = new Map(Object.keys(filas[0] ?? {}).filter((k) => k !== FILA).map((k) => [normalizar(k), k]));
  const renombrar = (f: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(f).map(([k, v]) => [k === FILA || k.startsWith("__EMPTY") ? k : (nombres.get(normalizar(k)) ?? k), v]));
  hojas.slice(1).forEach((h, i) => {
    const desde = FILA_JUNTA * (i + 1);
    let otras = leer(h, desde);
    if (columnas(otras) === base) {
      otras = otras.map(renombrar);
      const usadas = new Map<string, number>();
      const repetidas: number[] = [];
      const nuevas = otras.filter((f) => {
        const k = clave(f);
        const u = usadas.get(k) ?? 0;
        if (u >= (vistas.get(k) ?? 0)) return true;
        usadas.set(k, u + 1);
        repetidas.push((f[FILA] as number) - desde);
        return false;
      });
      const otrasHojas = hojas.slice(0, i + 1).map((x) => `«${x.nombre}»`).join(", ");
      if (otras.length && !nuevas.length) {
        avisos.push(`La hoja «${h.nombre}» repite filas que ya están en ${otrasHojas} (${otras.length === 1 ? "su única fila" : `sus ${otras.length} filas`}: misma fecha, tipo, ISIN, participaciones e importe) y no se lee, para no contar sus movimientos dos veces.`);
        return;
      }
      filas.push(...nuevas);
      anotar(nuevas);
      avisos.push(`El Excel tiene varias hojas de movimientos: «${h.nombre}» se lee con «${nombre}» como la misma cuenta; sus filas se citan como ${desde.toLocaleString("es-ES")} + su fila (la fila ${desde + 5} es su fila 5).`);
      if (repetidas.length)
        avisos.push(`De la hoja «${h.nombre}» ${repetidas.length === 1 ? "se ha quitado 1 fila que repetía" : `se han quitado ${repetidas.length} filas que repetían`} una de ${otrasHojas} (misma fecha, tipo, ISIN, participaciones e importe), para no contarla dos veces: ${repetidas.length === 1 ? "su fila" : "sus filas"} ${repetidas.join(", ")}.`);
    } else avisos.push(`La hoja «${h.nombre}» también parece de movimientos, pero con otras columnas que «${nombre}», y NO se lee: faltan sus movimientos. Guárdala como un fichero aparte y cárgalo también.`);
  });
  const nombreCuenta = wb.SheetNames.find((n) => !hojas.some((h) => h.nombre === n) && /cuenta|cliente|datos|info/i.test(n));
  const cuenta = nombreCuenta
    ? leerCuenta(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[nombreCuenta], { header: 1, raw: true }))
    : null;
  return { movimientos: { fichero, hoja: nombre, filas, filaCabecera, ...(formato ? { formato } : {}), ...(avisos.length ? { avisos } : {}) }, cuenta };
}

export async function leerPdf(buf: Uint8Array, fichero: string): Promise<DocumentoPdf> {
  if (!buf.length) throw new Error(`${fichero}: está vacío (0 bytes).`);
  const pdf = await getDocumentProxy(new Uint8Array(buf)).catch((e: Error) => {
    throw new Error(`${fichero}: el PDF está dañado o no es un PDF (${e.message}).`);
  });
  const { text } = await extractText(pdf, { mergePages: false });
  return { fichero, paginas: text as string[] };
}
