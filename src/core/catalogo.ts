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
  mercado?: string; // MIC de la bolsa donde se opera (XETR, XMAD…), para los cotizados
  ticker?: string; // símbolo en esa bolsa
  vanguard?: string; // portId en vanguard.co.uk, para pedir el valor liquidativo a la gestora
}

export type Catalogo = Record<string, Ficha>;

/** Tipo de producto deducido del nombre, para lo que no está en el catálogo. */
export function tipoPorNombre(nombre: string): string | null {
  if (/\bETC\b/i.test(nombre)) return "ETC";
  if (/\b(ETF|UCITS ETF)\b/i.test(nombre)) return "ETF";
  if (/\b(index fund|fondo indexado)\b/i.test(nombre)) return "fondo indexado";
  if (/\b(funds?|fondos?|fi|sicav|fonds)\b/i.test(nombre)) return "fondo";
  return null;
}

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
  // ISIN, o el nombre entero (sin columna ISIN el «isin» es el nombre: «Fondo A»)
  if (t.replace(/ /g, "") === norm(isin).replace(/ /g, "") || t === norm(nombre)) return 1;
  const consulta = palabras(texto);
  if (!consulta.length) return 0;
  const alias = (f?.alias ?? []).map(norm);
  // El alias dentro de la frase vale si es casi toda la frase: «el de bonos» sí, «bonos high yield» no.
  const cubre = (a: string) => palabras(a).length * 2 >= consulta.length;
  if (alias.some((a) => a === t || (a.length > 3 && ` ${t} `.includes(` ${a} `) && cubre(a)))) return 0.95;
  // Nombre y alias identifican el producto; las palabras clave (región, sector…) solo lo relacionan:
  // «Japón» no es el MSCI World ni «Nvidia» el ETF de semiconductores, por eso pesan menos.
  const vocab = new Set([...palabras(nombre), ...(f?.alias ?? []).flatMap(palabras)]);
  const clave = new Set((f?.palabras_clave ?? []).flatMap(palabras));
  const parecida = (w: string, vs: Set<string>) =>
    [...vs].some((v) => (w.length >= 4 && (v.startsWith(w) || w.startsWith(v)) && Math.min(v.length, w.length) >= 4) || (w.length >= 5 && lev(w, v) <= 1));
  let aciertos = 0;
  for (const w of consulta) {
    if (vocab.has(w)) aciertos += 1;
    else if (parecida(w, vocab)) aciertos += 0.8;
    else if (clave.has(w) || parecida(w, clave)) aciertos += 0.4;
  }
  return Math.min(0.9, aciertos / consulta.length) * (consulta.length === 1 ? 1 : 0.95);
}
