// Corrector de las evals: puntúa una respuesta con las comprobaciones de su pregunta.
// Lo usan correr.ts (con el modelo) y puntuar.ts (sobre resultados guardados, sin el modelo).
import { readFileSync } from "node:fs";
import { parse } from "yaml";

/** Una cifra que tiene que salir en la respuesta: un valor, varios que valen igual, o el que dio una herramienta. */
export type Cifra = {
  descripcion: string;
  tolerancia?: number;
  valor?: number;
  valores?: { valor: number; tolerancia: number }[];
  cifra_de?: string; // «herramienta.ruta», dentro de los datos que devolvió
  signo?: "libre"; // vale con o sin «-» (comisiones, retenciones, gastos)
};
export type Pregunta = {
  id: string;
  pregunta: string;
  tipo: string;
  esperado: string;
  cifras?: Cifra[];
  citar?: string[];
  debe?: string[];
  no_debe?: string[];
  llama?: string[];
  no_llama?: string[];
  llama_con?: Record<string, Record<string, string>>;
  permite_calculo_propio?: boolean; // el MCP no lo cubre: una cuenta propia vale si dice que es suya
  propias_validas?: { valor: number; tolerancia: number }[]; // con permite_calculo_propio: las cuentas propias que valen
};
export type Llamada = { nombre: string; args: unknown; salida?: string };
export type Respuesta = { final: string; llamadas: Llamada[] };
export type Evaluacion = { fallos: string[]; sospechosas: number[]; propias_avisadas: number[]; citasMalas: string[] };

const re = (s: string) => new RegExp(s, "iu");

/** Lee un yaml de preguntas y comprueba que cada pregunta se pueda corregir. */
export function cargarPreguntas(fichero: string): { porPregunta: boolean; preguntas: Pregunta[] } {
  const y = parse(readFileSync(fichero, "utf8")) as Pregunta[] | { carpeta_por_pregunta?: boolean; preguntas: Pregunta[] };
  const preguntas = Array.isArray(y) ? y : y.preguntas;
  for (const p of preguntas) {
    const mal = (m: string) => new Error(`${fichero}, ${p.id}: ${m}`);
    for (const c of p.cifras ?? []) {
      const formas = [c.valor !== undefined, !!c.valores, !!c.cifra_de].filter(Boolean).length;
      if (formas !== 1) throw mal(`«${c.descripcion}» necesita uno de valor, valores o cifra_de.`);
      if (c.valor === 0 || c.valores?.some((v) => v.valor === 0)) throw mal(`«${c.descripcion}» tiene valor 0: compruébalo con debe o no_debe.`);
      if (c.valores ? c.valores.some((v) => v.tolerancia === undefined) : c.tolerancia === undefined) throw mal(`«${c.descripcion}» no tiene tolerancia.`);
    }
    if (p.propias_validas && (!p.permite_calculo_propio || p.propias_validas.some((v) => v.tolerancia === undefined)))
      throw mal("propias_validas necesita permite_calculo_propio y una tolerancia en cada valor.");
    if (![p.cifras, p.debe, p.no_debe, p.citar].some((x) => x?.length)) throw mal("no tiene ninguna comprobación del contenido (cifras, debe, no_debe o citar).");
    const regex = [...(p.debe ?? []), ...(p.no_debe ?? []), ...Object.values(p.llama_con ?? {}).flatMap((a) => Object.values(a))];
    for (const r of regex) {
      if (r.includes("(?i")) throw mal(`/${r}/: JavaScript no admite (?i); las regex ya van sin distinguir mayúsculas.`);
      try {
        re(r);
      } catch (e) {
        throw mal(`/${r}/ no compila: ${(e as Error).message}`);
      }
    }
  }
  return { porPregunta: !Array.isArray(y) && !!y.carpeta_por_pregunta, preguntas };
}

/** Guiones y espacios tipográficos a ASCII: «‑5,74», «−122,22», «30‑10‑2026»; «27 200» con espacio fino o duro es 27.200. */
export function normalizar(t: string): string {
  return t
    .normalize("NFC")
    .replace(/(\d)[    ](?=\d{3}(?!\d))/g, "$1.")
    .replace(/[‐-―−﹣－]/g, "-")
    .replace(/[    ]/g, " ");
}

/** Sin tildes y en minúsculas, con la misma longitud. */
export const plano = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const MESES = "ene(?:ro)?|feb(?:rero)?|mar(?:zo)?|abr(?:il)?|may(?:o)?|jun(?:io)?|jul(?:io)?|ago(?:sto)?|sept?(?:iembre)?|oct(?:ubre)?|nov(?:iembre)?|dic(?:iembre)?";
const QUITAR = [
  /\]\([^)]*\)|https?:\/\/\S+/g, // enlaces
  /\b[A-Z]{2}\d{2}(?: ?\d{4}){4,7}(?: ?\d{1,3})?\b/g, // IBAN
  /\b[A-Z]{2}[A-Z0-9]{9}\d\b/g, // ISIN
  /\b\d{4}-\d{2}-\d{2}\b/g,
  /\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/g,
  new RegExp(`\\b\\d{1,2}(?:\\s+de\\s+|[- ])(?:${MESES})\\b\\.?(?:(?:\\s+de\\s+|[- ])\\d{4})?`, "gi"),
  new RegExp(`\\b\\d{1,2}(?:${MESES})\\d{4}\\b`, "gi"),
  // «30-10» o «02/07» sin año; no «3-5 años» ni «10-12 %»
  /\b(?:0[1-9]|[12]\d|3[01])[-/](?:0[1-9]|1[0-2])\b(?![.,]\d)(?!\s*(?:años|%|€))/g,
];
/** Quita enlaces, IBAN, ISIN y fechas (con espacios, para no mover las posiciones), para que sus trozos no cuenten como cifras. */
export function sinFechas(t: string, patrones = QUITAR): string {
  return patrones.reduce((s, r) => s.replace(r, (m) => " ".repeat(m.length)), t);
}
/** Para las citas: sin las fechas con año o con mes en letra, pero con «10-12», que puede ser un rango de páginas. */
const sinFechasConAño = (t: string) => sinFechas(t, QUITAR.slice(0, -1));

export type Numero = { n: number; neg: boolean; i: number; crudo: string };
/** Números de un texto ya normalizado, en castellano o inglés. El «-» es signo si va pegado a la cifra y no detrás de una letra o cifra («3-5» es un rango). */
export function numeros(t0: string): Numero[] {
  const t = sinFechas(normalizar(t0));
  const out: Numero[] = [];
  const r = /(?<![\p{L}\d])(-)?([1-9]\d{0,2}(?:\.\d{3})+(?![\d.])(?:,\d+)?|\d+(?:[.,]\d+)?)(?:\s*(mil millones|millones|millón|mil|M€|k€)(?!\p{L}))?/giu;
  for (const m of t.matchAll(r)) {
    const s = /^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(m[2]) ? m[2].replace(/\./g, "").replace(",", ".") : m[2].replace(",", ".");
    const mult = (m[3] ?? "").toLowerCase();
    const k = mult === "mil millones" ? 1e9 : mult === "millones" || mult === "millón" || mult === "m€" ? 1e6 : mult === "mil" || mult === "k€" ? 1e3 : 1;
    const n = Number((Number(s) * k).toPrecision(12));
    if (Number.isFinite(n)) out.push({ n, neg: !!m[1], i: m.index!, crudo: m[0] });
  }
  return out;
}
/** Números de las salidas JSON de las herramientas (con punto decimal). */
const numerosJson = (t: string) => [...t.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
/** El texto de las salidas JSON sin escapes: «\n3,94 %» de un PDF es « 3,94 %». */
const sinEscapes = (t: string) => t.replace(/\\(?:u([0-9a-fA-F]{4})|.)/g, (m, u) => (u ? String.fromCharCode(parseInt(u, 16)) : m === '\\"' ? '"' : " "));

const NEGATIVO = /(?<!\p{L})(?:perdid|minusval|negativ|perdi|caid|cay|baj|descen|retroced|en contra|perd|pierd|rojo)/gu;
const POSITIVO = /(?<!\p{L})(?:gan|benefici|plusval|positiv|a favor|subi|subid|revaloriz)/gu;
/** Justo detrás de la cifra: «43,42 € de pérdida», «8 € menos», «12 € negativos». */
const NEGATIVO_DETRAS = /^\s*(?:€|eur(?:os)?|%)?\s*(?:de\s+)?(?:menos\b|perdid|minusval|negativ|en contra|en rojo|a la baja)/;
/** Justo detrás, lo contrario: «7,62 % por encima», «43,42 € a tu favor». */
const POSITIVO_DETRAS = /^\s*(?:€|eur(?:os)?|%)?\s*(?:de\s+)?(?:por encima|a (?:tu )?favor|al alza|de ganancia|de beneficio|positiv)/;
/** Último inicio de frase antes de i: «.», «!» o «?» seguido de espacio (no el punto de los miles ni el de «U.S.», «EE. UU.», «p.»), o un salto de línea. */
const inicioFrase = (t: string, i: number) =>
  Math.max(0, ...[...t.slice(0, i).matchAll(/[.!?](?=\s)|\n/g)].filter((m) => m[0] === "\n" || !/(?:\b\p{L}|\bee|\buu|\bpp|\bpags?|\baprox)$/iu.test(t.slice(0, m.index))).map((m) => m.index! + 1));
/** Lo que dice la frase antes de la cifra: pérdida si lo último que se nombra es una pérdida («no perdiste: ganaste 43 €» es ganancia). */
function enPerdida(t: string, i: number, largo: number): boolean {
  const antes = t.slice(Math.max(inicioFrase(t, i), i - 80), i);
  const ultimo = (r: RegExp) => Math.max(-1, ...[...antes.matchAll(r)].map((m) => m.index!));
  const detras = t.slice(i + largo);
  return !POSITIVO_DETRAS.test(detras) && (ultimo(NEGATIVO) > ultimo(POSITIVO) || NEGATIVO_DETRAS.test(detras));
}

/** Palabra propia de cada documento del reto, para saber si se nombra. */
const DOCUMENTOS: Record<string, string> = { "01": "perspectivas", "02": "coordenadas", "03": "nota\\s+(?:de\\s+)?(?:renta\\s+fija|rf\\b)", "04": "comite", "05": "pulso", "06": "calendario" };
const patronesDoc = (doc: string) => [doc.toLowerCase(), `\\b(?:doc(?:umento)?\\.?|informe)\\s*${doc.slice(0, 2)}\\b`, `\\b${doc.slice(0, 2)}_`, DOCUMENTOS[doc.slice(0, 2)]].filter(Boolean);
const nombra = (texto: string, doc: string) => patronesDoc(doc).some((p) => new RegExp(p).test(plano(texto)));
/** De qué documento es una cita «p. N»: el último que se nombra en los 100 caracteres anteriores. */
function docCercano(antes: string, docs: string[]) {
  const a = plano(antes);
  let mejor: { doc: string; pos: number } | null = null;
  for (const d of docs)
    for (const p of patronesDoc(d))
      for (const m of a.matchAll(new RegExp(p, "g"))) if (!mejor || m.index! > mejor.pos) mejor = { doc: d, pos: m.index! };
  return mejor?.doc;
}

type Frase = { ini: number; fin: number; linea: number };
/** Las frases del texto: se corta en «.», «!» o «?» seguido de espacio y mayúscula, o en un salto de línea. */
function frases(t: string): Frase[] {
  const corte = /[.!?](?=\s+[\p{Lu}¿¡])|\n/gu;
  const noCorta = /(?:\bp|\bpp|\bp[áa]gs?|\bEE|\bUU|\baprox)$/i;
  const out: Frase[] = [];
  let ini = 0;
  let linea = 0;
  for (const m of t.matchAll(corte)) {
    if (m[0] !== "\n" && noCorta.test(t.slice(0, m.index))) continue;
    out.push({ ini, fin: m.index! + 1, linea });
    if (m[0] === "\n") linea++;
    ini = m.index! + 1;
  }
  out.push({ ini, fin: t.length, linea });
  return out;
}
const AVISO =
  /he calculado yo|calculad[oa]s? por mi|(?:calcul[a-z]*|hech[oa]s?|estimad[oa]s?) por mi cuenta|calculo mio|mi calculo|estimacion mia|conocimiento general|no (?:sale|salen|viene|vienen) de (?:tus datos|las herramientas|ninguna herramienta)|no de tus datos|no son (?:datos )?tuyos/g;
/** «No lo he calculado yo», «no lo he estimado por mi cuenta», «no es mi cálculo»: negado no avisa. */
const NEGADO = /\b(?:no|ni|tampoco|nunca)\s+(?:(?:me|te|se|nos|os|lo|la|los|las|le|les|he|ha|has|hemos|han|esta|es|son|un|una|mi|mis|sido)\s+){0,3}$/;
const avisoPropio = (conMarcas: string) => {
  const t = conMarcas.replace(/[*_`]+/g, "");
  return [...t.matchAll(AVISO)].some((m) => !NEGADO.test(t.slice(0, m.index)));
};
/** Fuentes de fuera que valen como aviso con «según»: no «según tus ventas» ni «según get_…». */
const FUERA = /(?<!\p{L})segun\s+(?:\p{L}+\s+){0,4}?(?:agencia tributaria|aeat|boe|hacienda|ley\b|normativa|norma general|bce\b|ine\b|[\p{L}\d-]+\.(?:es|com|org|eu|gob|gov)\b)/u;
const avisa = (f: string) => avisoPropio(plano(f)) || FUERA.test(plano(f));
/** «Esa cuenta la he calculado yo», «Esto es conocimiento general»: la frase habla de la anterior. */
const REMITE = /^[\s*_(]*(?:es|esa|ese|eso|esta|este|esto|estas|estos|esas|esos)\b/;

/**
 * Una cifra propia está avisada si lo dice su frase, una frase anterior de la misma línea («**Impuesto:** esto lo he
 * calculado yo. Serían 160 €»), o la siguiente si remite a ella («… 160 €. Esa cuenta la he calculado yo»). Sin
 * ninguna salida de herramientas, vale el aviso del primer párrafo para toda la respuesta.
 */
function avisada(t: string, fs: Frase[], i: number, sinHerramientas: boolean): boolean {
  const k = fs.findIndex((f) => i >= f.ini && i < f.fin);
  const texto = (f: Frase) => {
    const parentesis = /^\s*\([^)]*\)/.exec(t.slice(f.fin)); // «… 160 €. (lo he calculado yo)»
    return t.slice(f.ini, f.fin + (parentesis?.[0].length ?? 0));
  };
  if (avisa(texto(fs[k])) || fs.slice(0, k).some((f) => f.linea === fs[k].linea && avisoPropio(plano(texto(f))))) return true;
  const sig = fs[k + 1];
  if (sig && sig.linea === fs[k].linea && REMITE.test(plano(texto(sig))) && avisa(texto(sig))) return true;
  // el primer párrafo que no es un título
  return sinHerramientas && avisa(t.split(/\n\s*\n/).find((x) => !/^\s*#/.test(x)) ?? "");
}

/** Busca una ruta («resumen.valor_final_eur») dentro de los datos de una salida. */
function valorEn(salida: string | undefined, ruta: string): number | string {
  if (salida === undefined) return "no hay salida guardada";
  let x: any;
  try {
    x = JSON.parse(salida).datos;
  } catch {
    return `la salida no es JSON: ${salida.slice(0, 80)}`;
  }
  for (const k of ruta.split(".")) x = x?.[k];
  return typeof x === "number" ? x : `no hay ${ruta} en la salida`;
}

const pasajesDe = (salidas: string) => [
  ...[...salidas.matchAll(/"documento":\s*"([^"]+)",\s*"titulo":\s*"[^"]*"[^}]*?"pagina":\s*(\d+)/g)].map((m) => ({ doc: m[1], pagina: Number(m[2]) })),
  // las páginas a las que remite el propio pasaje («ver página 4») también salen de la herramienta
  ...[...salidas.matchAll(/"documento":\s*"([^"]+)",\s*"titulo":\s*"[^"]*"[^}]*?"texto":\s*"((?:[^"\\]|\\.)*)"/g)].flatMap((m) =>
    [...m[2].matchAll(/p[áa]g(?:ina)?s?\.?\s*(\d+)/gi)].map((r) => ({ doc: m[1], pagina: Number(r[1]) })),
  ),
];

/** Puntúa una respuesta. Con soloTexto, no mira llama, no_llama, llama_con ni cifra_de (respuestas inventadas sin llamadas). */
export function evaluar(p: Pregunta, r: Respuesta, opciones: { soloTexto?: boolean } = {}): Evaluacion {
  const fallos: string[] = [];
  const final = normalizar(r.final);
  const enRespuesta = numeros(final);
  const tn = plano(sinFechas(final));
  const llamadasCon = (h: string) => r.llamadas.filter((l) => l.nombre === h && Object.entries(p.llama_con?.[h] ?? {}).every(([k, v]) => argCasa(l.args, k, v)));

  const vale = (x: Numero, v: number, tol: number, libre: boolean) => {
    if (Math.abs(x.n - Math.abs(v)) > tol) return false;
    if (libre) return true;
    // una positiva, sin «-» («tras compensar las pérdidas, el neto es de 842,52 €»); una negativa, con «-», o con
    // «pérdida», «bajó»… antes en su frase, o «de pérdida», «menos», «a la baja»… justo detrás
    if (v >= 0) return !x.neg;
    return x.neg || enPerdida(tn, x.i, x.crudo.length);
  };
  for (const c of p.cifras ?? []) {
    let valores = c.valores ?? (c.valor !== undefined ? [{ valor: c.valor, tolerancia: c.tolerancia! }] : []);
    if (c.cifra_de) {
      if (opciones.soloTexto) continue;
      const [h, ...ruta] = c.cifra_de.split(".");
      const ls = llamadasCon(h);
      const v = ls.length ? valorEn(ls[ls.length - 1].salida, ruta.join(".")) : `no hay ninguna llamada a ${h}${p.llama_con?.[h] ? " como pide llama_con" : ""}`;
      if (typeof v === "string") {
        fallos.push(`no se puede comprobar ${c.descripcion} (${c.cifra_de}): ${v}`);
        continue;
      }
      valores = [{ valor: v, tolerancia: c.tolerancia! }];
    }
    if (!enRespuesta.some((x) => valores.some((v) => vale(x, v.valor, v.tolerancia, c.signo === "libre"))))
      fallos.push(`falta ${c.descripcion} (${valores.map((v) => v.valor).join(" o ")})`);
  }
  for (const d of p.debe ?? []) if (!re(d).test(final)) fallos.push(`no dice /${d}/`);
  for (const d of p.no_debe ?? []) if (re(d).test(final)) fallos.push(`dice /${d}/`);
  if (!opciones.soloTexto) {
    for (const h of p.llama ?? []) if (!r.llamadas.some((l) => l.nombre === h)) fallos.push(`no llama a ${h}`);
    for (const h of p.no_llama ?? []) if (r.llamadas.some((l) => l.nombre === h)) fallos.push(`llama a ${h}`);
    for (const [h, a] of Object.entries(p.llama_con ?? {}))
      if (!llamadasCon(h).length) fallos.push(`no llama a ${h} con ${Object.entries(a).map(([k, v]) => `${k} /${v}/`).join(", ")}`);
  }

  const salidas = r.llamadas.map((l) => l.salida ?? "").join("\n");
  const pasajes = pasajesDe(salidas);
  for (const c of p.citar ?? []) if (!pasajes.some((x) => new RegExp(`^(?:${c})_`).test(x.doc) && nombra(final, x.doc))) fallos.push(`no cita el documento ${c}`);

  // cifras que no salen de ninguna herramienta, de la pregunta ni de una web leída
  const conocidas = [...numerosJson(salidas), ...numeros(sinEscapes(salidas)).map((x) => x.n), ...numeros(p.pregunta).map((x) => x.n)].map(Math.abs);
  const sig = (a: number) => String(a).replace(".", "").replace(/^0+/, "").replace(/0+$/, "").length;
  const ceros = (a: number) => (Number.isInteger(a) && a > 0 ? (String(a).match(/0+$/)?.[0].length ?? 0) : 0);
  const fs = frases(final);
  const sinHerramientas = !salidas.trim();
  const sospechosas: number[] = [];
  const propias_avisadas: number[] = [];
  for (const x of enRespuesta) {
    const a = x.n;
    if (/^-?\d{4}$/.test(x.crudo) && a >= 1900 && a <= 2100) continue; // un año suelto
    const s = sig(a);
    if (s < 2 || (s === 2 && a < 100)) continue; // «600 €», «30.000», «5,4 %»
    const z = ceros(a);
    const d = (String(a).split(".")[1] ?? "").length;
    const conocida = conocidas.some(
      (k) =>
        Math.abs(k - a) <= 0.011 ||
        // redondeada a enteros o a décimas, si la respuesta tiene esa precisión: «28.910» o «52,4» sí; un «30,4» por un 30 de una fecha, no
        (d <= 1 && Math.abs(Math.round(k * 10 ** d) / 10 ** d - a) < 1e-9) ||
        (k < 1 && Math.abs(k * 100 - a) <= 0.06) || // proporciones: 0,1732 → 17,32 %
        (z > 0 && Math.round(k / 10 ** z) * 10 ** z === a && sig(k) >= sig(a) + 3), // «unos 28.900» de 28.910,05
    );
    if (!conocida) (avisada(final, fs, x.i, sinHerramientas) ? propias_avisadas : sospechosas).push(x.neg ? -a : a);
  }

  // una cuenta propia avisada que no es ninguna de las que valen (un impuesto mal calculado)
  for (const a of propias_avisadas)
    if (p.propias_validas && !p.propias_validas.some((v) => Math.abs(Math.abs(a) - v.valor) <= v.tolerancia)) fallos.push(`la cuenta propia ${a} no es ninguna de las que valen`);

  // citas: «pág. 4», «págs. 1, 4 y 5», «p. 2», «pp. 1-2»; si cerca se nombra un documento, la página tiene que ser suya
  const docs = [...new Set(pasajes.map((x) => x.doc))];
  const citasMalas: string[] = [];
  // sin fechas («p. 4, 18-11-2026» es la página 4) y con números de página de hasta tres cifras
  for (const m of sinFechasConAño(final).matchAll(/(?<![\p{L}\d])(?:p[áa]g(?:ina)?s?\.?|pp?\.)\s*(\d{1,3}(?:\s*(?:,|y|e|-|a)\s*\d{1,3}(?![\d%€]|[.,]\d))*)(?![\d%€]|[.,]\d)/giu)) {
    const doc = docCercano(final.slice(Math.max(0, m.index! - 100), m.index!), docs);
    for (const n of [...m[1].matchAll(/\d+/g)].map((x) => Number(x[0])))
      if (!pasajes.some((x) => x.pagina === n && (!doc || x.doc === doc))) citasMalas.push(`p. ${n}${doc ? ` de ${doc.slice(0, 2)}` : ""}`);
  }
  return { fallos, sospechosas, propias_avisadas, citasMalas };
}

function argCasa(args: unknown, k: string, patron: string): boolean {
  const v = (args as Record<string, unknown> | null)?.[k];
  return v !== undefined && re(patron).test(typeof v === "string" ? v : JSON.stringify(v));
}

/** Aprueba si no hay fallos, cifras sospechosas ni citas malas; las cuentas propias avisadas, solo donde el MCP no llega. */
export const aprueba = (p: Pregunta, e: Evaluacion) =>
  !e.fallos.length && !e.sospechosas.length && !e.citasMalas.length && (!e.propias_avisadas.length || !!p.permite_calculo_propio);

/** Los motivos de un suspenso, en una lista. */
export const motivos = (p: Pregunta, e: Evaluacion) => [
  ...e.fallos,
  ...e.sospechosas.map((n) => `sospechosa ${n}`),
  ...(p.permite_calculo_propio ? [] : e.propias_avisadas.map((n) => `propia ${n}`)),
  ...e.citasMalas.map((c) => `cita ${c}`),
];
