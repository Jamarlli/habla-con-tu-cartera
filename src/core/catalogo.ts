import { normalizar } from "./movimientos.js";


export interface Ficha {
  isin: string;
  nombre: string;
  tipo: string | null; // fondo indexado | ETF | ETC | fondo
  clase: string | null; // renta variable | renta fija | materia prima | ...
  region: string | null;
  sector: string | null;
  indice: string | null;
  alias: string[]; // cómo lo llama un cliente en castellano
  palabras_clave: string[]; // para buscar en los informes del banco
  fuente: string | null; // URL de la ficha pública
}

export type Catalogo = Record<string, Ficha>;

export function ficha(cat: Catalogo, isin: string): Ficha | null {
  return cat[isin] ?? null;
}

/** Distancia de edición simple, para tolerar erratas cortas. */
function lev(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

const VACIAS = new Set(["el", "la", "los", "las", "de", "del", "mi", "fondo", "que", "tengo", "en", "un", "una", "y", "eur", "acc", "index", "fund"]);

/** «S&P» → «sp» antes de normalizar, para que no se pierda. */
const norm = (s: string) => normalizar(s.replace(/&/g, ""));

function palabras(s: string): string[] {
  return norm(s)
    .split(" ")
    .filter((w) => w.length > 1 && !VACIAS.has(w));
}

/**
 * Puntúa cuánto se parece `texto` a un instrumento (0..1), usando ISIN, nombre, alias y palabras clave.
 */
export function puntuar(texto: string, isin: string, nombre: string, f: Ficha | null): number {
  const t = norm(texto);
  if (!t) return 0;
  if (t.replace(/ /g, "") === isin.toLowerCase()) return 1;
  const consulta = palabras(texto);
  if (!consulta.length) return 0;
  const alias = (f?.alias ?? []).map(norm);
  if (alias.some((a) => a === t || (a.length > 3 && t.includes(a)))) return 0.95;
  const vocab = new Set([...palabras(nombre), ...(f?.alias ?? []).flatMap(palabras), ...(f?.palabras_clave ?? []).flatMap(palabras)]);
  let aciertos = 0;
  for (const w of consulta) {
    if (vocab.has(w)) aciertos += 1;
    else if ([...vocab].some((v) => (w.length >= 4 && (v.startsWith(w) || w.startsWith(v)) && Math.min(v.length, w.length) >= 4) || (w.length >= 5 && lev(w, v) <= 1))) aciertos += 0.8;
  }
  return Math.min(0.9, aciertos / consulta.length) * (consulta.length === 1 ? 1 : 0.95);
}
