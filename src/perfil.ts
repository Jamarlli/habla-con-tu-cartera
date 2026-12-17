/** El perfil de riesgo del cliente, la cartera modelo del banco para ese perfil y el riesgo de lo que tiene. */
import { normalizar } from "./core/movimientos.js";
import type { Cartera } from "./tools.js";

export const PERFILES = ["conservador", "moderado", "equilibrado", "dinamico", "agresivo"] as const;
export type Perfil = (typeof PERFILES)[number];

/** Perfil conocido de un texto («Moderado (test de idoneidad)», «dinámico»): el que sale antes; null si ninguno. */
export function perfilDe(texto: string | null | undefined): Perfil | null {
  if (!texto) return null;
  const t = normalizar(texto);
  const hallados = PERFILES.map((p) => [p, t.indexOf(p)] as const).filter(([, i]) => i >= 0);
  return hallados.sort((a, b) => a[1] - b[1])[0]?.[0] ?? null;
}

// palabras de perfiles parecidos (en minúsculas, sin tildes; se busca que el texto las contenga)
const PARECIDOS: [string, Perfil][] = [
  ["prudente", "conservador"],
  ["cauto", "conservador"],
  ["defensivo", "conservador"],
  ["tranquil", "conservador"],
  ["conservative", "conservador"],
  ["moderad", "moderado"],
  ["moderate", "moderado"],
  ["equilibrad", "equilibrado"],
  ["balanced", "equilibrado"],
  ["intermedi", "equilibrado"],
  ["decidid", "dinamico"],
  ["crecimiento", "dinamico"],
  ["dinamic", "dinamico"],
  ["dynamic", "dinamico"],
  ["growth", "dinamico"],
  ["agresiv", "agresivo"],
  ["aggressive", "agresivo"],
  ["arriesgad", "agresivo"],
  ["atrevid", "agresivo"],
  ["audaz", "agresivo"],
];

/** Perfil de lo que diga el cliente o los datos, aceptando los parecidos («muy conservador», «moderada», «balanced»); exacto: false si no es el nombre tal cual. */
export function perfilParecido(texto: string | null | undefined): { perfil: Perfil; exacto: boolean } | null {
  if (!texto) return null;
  const t = normalizar(texto.replace(/\(.*?\)/g, ""));
  const p = perfilDe(t);
  if (p) return { perfil: p, exacto: t === p };
  const k = PARECIDOS.find(([w]) => t.includes(w));
  return k ? { perfil: k[1], exacto: false } : null;
}

export interface Reparto {
  liquidez: number;
  renta_fija: number;
  renta_variable: number;
  otros: number;
}

export interface Modelo {
  documento: string;
  fichero: string;
  titulo: string;
  pagina: number;
  fecha: string | null;
  columnas_originales: string[];
  filas: Map<Perfil, { originales: number[]; reparto: Reparto }>;
}

// nombres de columna de varias palabras; el resto de palabras son columnas sueltas
// en minúsculas y sin tildes, con la misma longitud (para los índices)
const minus = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const COMPUESTAS = ["renta fija", "renta variable", "materias primas", "retorno absoluto"];

function columnas(cabecera: string): string[] {
  let resto = cabecera.normalize("NFC").replace(/^\s*perfil\s+/i, "");
  const out: { i: number; c: string }[] = [];
  for (const c of COMPUESTAS) {
    const i = minus(resto).indexOf(c);
    if (i >= 0) {
      out.push({ i, c: resto.slice(i, i + c.length) });
      resto = resto.slice(0, i) + " ".repeat(c.length) + resto.slice(i + c.length);
    }
  }
  for (const m of resto.matchAll(/\S+/g)) out.push({ i: m.index!, c: m[0] });
  return out.sort((a, b) => a.i - b.i).map((x) => x.c);
}

function aReparto(cols: string[], vals: number[]): Reparto {
  const r: Reparto = { liquidez: 0, renta_fija: 0, renta_variable: 0, otros: 0 };
  cols.forEach((c, i) => {
    const n = normalizar(c);
    r[n === "liquidez" || n === "monetario" ? "liquidez" : n === "renta fija" ? "renta_fija" : n === "renta variable" ? "renta_variable" : "otros"] += vals[i];
  });
  return r;
}

/** Tabla «Perfil Liquidez Renta fija Renta variable …» de una página: una fila por perfil, solo los números con «%». */
export function tablaModelo(pagina: string): { columnas: string[]; filas: Map<Perfil, number[]> } | null {
  const lineas = pagina.split("\n");
  const k = lineas.findIndex((l) => /^\s*perfil\s+/i.test(l) && /renta (fija|variable)/i.test(l));
  if (k < 0) return null;
  const cols = columnas(lineas[k]);
  const filas = new Map<Perfil, number[]>();
  for (const l of lineas.slice(k + 1)) {
    const p = perfilDe(l.split(/\d/)[0]);
    if (!p || !normalizar(l).trimStart().startsWith(p)) continue;
    const vals = [...l.matchAll(/(\d+(?:[.,]\d+)?)\s*%/g)].map((m) => Number(m[1].replace(",", ".")));
    if (vals.length === cols.length && !filas.has(p)) filas.set(p, vals);
  }
  return filas.size ? { columnas: cols, filas } : null;
}

/** La cartera modelo más reciente de los informes del banco de este cliente. */
export function carteraModelo(c: Cartera): Modelo | null {
  let mejor: Modelo | null = null;
  for (const id of c.documentosPorDefecto()) {
    const info = c.bib.doc(id)!;
    c.bib.textoDe(id).forEach((pag, i) => {
      const t = tablaModelo(pag);
      if (!t) return;
      if (mejor && (mejor.fecha ?? "") >= (info.fecha ?? "")) return;
      mejor = {
        documento: id,
        fichero: info.fichero,
        titulo: info.titulo,
        pagina: i + 1,
        fecha: info.fecha,
        columnas_originales: t.columnas,
        filas: new Map([...t.filas].map(([p, v]) => [p, { originales: v, reparto: aReparto(t.columnas, v) }])),
      };
    });
  }
  return mejor;
}

export const PREGUNTAS = [
  "¿Sigue siendo correcto tu perfil de riesgo? ¿Cuándo hiciste el test de idoneidad por última vez?",
  "¿Para qué es este dinero y cuándo lo vas a necesitar?",
  "¿Cuánto podrías ver caer la cartera sin vender (por ejemplo, un 10 % o un 20 %)?",
  "¿Tienes un colchón para emergencias aparte de esta cartera?",
  "¿Esperas ingresos o gastos grandes en los próximos años?",
  "¿Hay algo en lo que no quieras invertir, o algo que quieras priorizar?",
  "Donde tu cartera se separa del modelo del banco, ¿es a propósito?",
];
