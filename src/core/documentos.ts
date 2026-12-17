import MiniSearch from "minisearch";
import type { Datos, DocumentoPdf } from "./types.js";

export type ClaseDocumento = "informe_cartera" | "estrategia" | "cliente" | "otro";

export interface InfoDocumento {
  id: string; // nombre de fichero sin extensión
  fichero: string;
  clase: ClaseDocumento;
  titulo: string;
  fecha: string | null; // aaaa-mm-dd, si se lee de la portada
  paginas: number;
  sin_texto?: boolean; // PDF escaneado: no se puede leer
}

export interface Pasaje {
  id: string;
  documento: string;
  pagina: number;
  texto: string;
}

/** Une palabras partidas al final de línea y limpia espacios. Es el texto que se devuelve. */
export function limpiar(t: string): string {
  return t
    // el guion de corte de línea (‐ o el blando) se quita; el normal es de una palabra compuesta («franco-alemana») y se queda
    .replace(/([A-Za-zÁÉÍÓÚÜÑáéíóúüñ])[‐­]\s*\n\s*([a-záéíóúüñ])/g, "$1$2")
    .replace(/([A-Za-zÁÉÍÓÚÜÑáéíóúüñ])-\s*\n\s*([a-záéíóúüñ])/g, "$1-$2")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/** Forma de búsqueda: sin tildes, minúsculas, «EE. UU.» → eeuu, raíz ligera. */
export function normalizarBusqueda(t: string): string {
  return limpiar(t)
    // títulos con las letras separadas: «T E M A D E L A Ñ O» → TEMADELAÑO
    .replace(/\b(?:[A-ZÁÉÍÓÚÜÑ]{1,2} ){3,}[A-ZÁÉÍÓÚÜÑ]{1,2}\b/g, (m) => m.replace(/ /g, ""))
    .replace(/EE\.?\s?UU\.?/gi, "eeuu")
    .replace(/Estados Unidos/gi, "eeuu")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/** Formas de una palabra para el índice: ella misma y su singular aproximado (sin «-s» y sin «-es»). */
export function formas(palabra: string): string[] {
  const out = new Set([palabra]);
  if (palabra.length > 4 && palabra.endsWith("s")) out.add(palabra.slice(0, -1));
  if (palabra.length > 5 && palabra.endsWith("es")) out.add(palabra.slice(0, -2));
  return [...out];
}

const VACIAS = new Set(
  "de la el en y a los las del que por con un una para se al lo su sus es mas o no como pero sobre entre este esta ha han muy ya".split(" "),
);

export function tokens(t: string): string[] {
  return normalizarBusqueda(t)
    .split(/[^a-z0-9ñ%]+/)
    .filter((w) => w && !VACIAS.has(w));
}

const MESES: Record<string, string> = {
  enero: "01", febrero: "02", marzo: "03", abril: "04", mayo: "05", junio: "06",
  julio: "07", agosto: "08", septiembre: "09", setiembre: "09", octubre: "10", noviembre: "11", diciembre: "12",
};

const MES_CORTO: Record<string, string> = {
  ene: "01", feb: "02", mar: "03", abr: "04", may: "05", jun: "06", jul: "07", ago: "08", sep: "09", sept: "09", set: "09", oct: "10", nov: "11", dic: "12",
};

/** La primera fecha del texto: «18 de noviembre de 2026», «27/10/2026» o «16 Dic 2026» (también «16 dic. 2026» y «16-dic-2026»). */
export function fechaPortada(texto: string): string | null {
  const t = texto.slice(0, 3000);
  const fechas: { i: number; f: string }[] = [];
  const m1 = t.match(/(\d{1,2}) de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre) de (\d{4})/i);
  if (m1) fechas.push({ i: m1.index!, f: `${m1[3]}-${MESES[m1[2].toLowerCase()]}-${m1[1].padStart(2, "0")}` });
  const m2 = t.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (m2) fechas.push({ i: m2.index!, f: `${m2[3]}-${m2[2]}-${m2[1]}` });
  const m3 = t.match(/\b(\d{1,2})[ -](ene|feb|mar|abr|may|jun|jul|ago|sept?|set|oct|nov|dic)(?![a-záéíóú])\.?[ -](\d{4})\b/i);
  if (m3) fechas.push({ i: m3.index!, f: `${m3[3]}-${MES_CORTO[m3[2].toLowerCase()]}-${m3[1].padStart(2, "0")}` });
  return fechas.sort((a, b) => a.i - b.i)[0]?.f ?? null;
}

const SENALES_INFORME = ["informe de seguimiento", "posicion de la cartera", "test de idoneidad", "detalle de contratos", "rentabilidad de la cartera"];
const SENALES_ESTRATEGIA = ["estrategia", "perspectivas", "comite de inversiones"];
// sin ninguna de estas, el PDF no es un informe de mercados (una receta, una factura…)
const SENALES_MERCADO = /\b(mercados?|bolsas?|renta (fija|variable)|bancos? centra\w*|tipos de interes|inflacion|bce|fed|inversion\w*|cartera|fondos?|bonos?|acciones|activos?|rentabilidad\w*|movimientos|saldo|pib|previsi\w*|economi\w*|crecimiento)\b/;
// certificado de posiciones, extracto de cuenta, ficha de un fondo del cliente, x-ray…
const SENALES_CLIENTE = ["certificado", "extracto", "titular", "saldo", "valor liquidativo", "participaciones", "x-ray"];
// IBAN impreso en grupos de 4 («ES12 3456 …», también con espacio duro o fino) o seguido, aunque lleve una palabra pegada detrás; un ISIN (12 caracteres seguidos) no lo cumple
const IBAN = /\b[a-z]{2}\d{2}(?:[ \u00a0\u2009\u202f]\d{4}){3,7}(?:[ \u00a0\u2009\u202f]\d{1,3})?(?!\d)|\b[a-z]{2}\d{13,32}(?!\d)/g;
/** Dígito de control del IBAN (módulo 97): «UE27 2023 2024 2025 2026» o un ISIN pegado a un importe no lo cumplen. */
function ibanValido(s: string): boolean {
  const t = s.toUpperCase();
  const numeros = (t.slice(4) + t.slice(0, 4)).replace(/[A-Z]/g, (l) => String(l.charCodeAt(0) - 55));
  return [...numeros].reduce((r, d) => (r * 10 + Number(d)) % 97, 0) === 1;
}
/** Algún IBAN válido en el texto; de un grupo de más al final («… 9012 2026») se prueba sin él. */
function tieneIban(t: string): boolean {
  return [...t.matchAll(IBAN)].some((m) => {
    const grupos = m[0].split(/[ \u00a0\u2009\u202f]/);
    if (grupos.length === 1) return ibanValido(m[0]);
    return grupos.some((_, i) => i >= 4 && ibanValido(grupos.slice(0, i + 1).join("")));
  });
}

export function clasificar(doc: DocumentoPdf, manifiesto?: Datos["manifiesto"]): ClaseDocumento {
  if (manifiesto?.informeCartera?.includes(doc.fichero)) return "informe_cartera";
  if (manifiesto?.estrategia?.includes(doc.fichero)) return "estrategia";
  const inicio = normalizarBusqueda(doc.paginas.slice(0, 3).join("\n"));
  if (SENALES_INFORME.filter((s) => inicio.includes(s)).length >= 2) return "informe_cartera";
  // una palabra suelta no basta: «Estrategia Moderada» puede ser el nombre del fondo de un certificado, y «saldo» salir en un informe de mercado
  // un IBAN vale por dos: es de una cuenta concreta, no sale en un informe de mercado
  const cliente = SENALES_CLIENTE.filter((s) => inicio.includes(s)).length + (tieneIban(inicio) ? 2 : 0);
  const estrategia = SENALES_ESTRATEGIA.filter((s) => inicio.includes(s)).length;
  if (cliente >= 2 && cliente > estrategia) return "cliente";
  return estrategia || SENALES_MERCADO.test(inicio) ? "estrategia" : "otro";
}

/** Sin texto que leer: un PDF escaneado o de imágenes. */
export const sinTexto = (doc: DocumentoPdf) => doc.paginas.join("").replace(/\s+/g, "").length < 50;

function titulo(doc: DocumentoPdf): string {
  const base = doc.fichero.split("/").pop()!.replace(/\.pdf$/i, "");
  return base.replace(/^\d+_/, "").replace(/_/g, " ");
}

/** Trocea una página en pasajes de ~tam caracteres que se solapan, cortando por líneas. */
export function trocear(texto: string, tam = 700, solape = 100): string[] {
  const lineas = limpiar(texto).split("\n");
  const out: string[] = [];
  let actual = "";
  for (const l of lineas) {
    if (actual.length + l.length + 1 > tam && actual.length > 0) {
      out.push(actual);
      actual = actual.slice(Math.max(0, actual.length - solape));
      // el solape empieza en una línea, o al menos en una palabra entera
      const corte = actual.indexOf("\n");
      actual = corte >= 0 ? actual.slice(corte + 1) : actual.slice(actual.indexOf(" ") + 1);
    }
    actual += (actual ? "\n" : "") + l;
  }
  if (actual.trim()) out.push(actual);
  return out;
}

/** Sinónimos y siglas: la consulta se amplía con los demás del grupo (en forma de búsqueda). */
const SINONIMOS = [
  ["inteligencia artificial", "ia"],
  ["eeuu", "estadounidense", "americana", "usa"],
  ["renta fija", "bonos", "deuda"],
  ["renta variable", "bolsa", "acciones"],
  ["bce", "banco central europeo"],
  ["fed", "reserva federal"],
  ["semiconductores", "chips"],
  ["petroleo", "crudo", "brent"],
  ["oro", "metales preciosos"],
  // lo que el banco espera: «¿qué rentabilidad espera?», «¿cuánto subirá la bolsa?» → previsiones y escenarios
  ["previsiones", "previsto", "espera", "esperan", "esperamos", "esperada", "esperado", "esperadas", "esperados", "subira", "subiran", "bajara", "bajaran", "retornos", "escenarios", "objetivos"],
];

/** Está la palabra o frase `s` en la consulta (también en singular o plural: «semiconductor» es «semiconductores»)? */
function dice(q: string, s: string): boolean {
  if (s.includes(" ")) return q.includes(` ${s} `);
  const fs = new Set(formas(s));
  return q.trim().split(" ").some((w) => formas(w).some((f) => fs.has(f)));
}

export function ampliar(consulta: string): string {
  const q = ` ${normalizarBusqueda(consulta).replace(/[^a-z0-9ñ%]+/g, " ")} `;
  const extra = SINONIMOS.filter((g) => g.some((s) => dice(q, s))).flatMap((g) => g.filter((s) => !dice(q, s)));
  return [consulta, ...extra].join(" ");
}

// palabras de la pregunta que no son el tema: no se exige que salgan en los pasajes
const PREGUNTA = new Set("que cual cuales cuanto cuanta cuantos cuantas como donde cuando banco bancos informe informes dice dicen opina opinan piensa piensan ve ven vision opinion hay va van sera seran puede pueden tiene tienen sobre hacia".split(" "));

/** Largo a partir del cual una «palabra» es un título con las letras separadas («T E M A D E L A Ñ O» → temadelano…). */
const TITULO = 15;

/** Palabras de la consulta (ni de relleno ni de la pregunta) que no salen en ningún texto, ni ellas ni sus sinónimos. */
export function ausentes(consulta: string, pasajes: { texto: string }[]): string[] {
  const ts = pasajes.flatMap((p) => tokens(p.texto));
  const hay = new Set(ts.flatMap(formas));
  for (const t of ts) if (t.length >= TITULO) hay.add(t);
  const enTitulo = (f: string) => [...hay].some((t) => t.length >= TITULO && t.includes(f));
  return [...new Set(tokens(consulta))].filter((w) => {
    if (w.length < 4 || PREGUNTA.has(w) || /^\d/.test(w) || formas(w).some((f) => hay.has(f) || enTitulo(f))) return false;
    // un sinónimo cuenta: «bolsa» está si sale «renta variable»
    const grupo = SINONIMOS.filter((g) => g.some((s) => !s.includes(" ") && dice(` ${w} `, s))).flat();
    return !grupo.some((s) => (s.includes(" ") ? pasajes.some((p) => ` ${normalizarBusqueda(p.texto).replace(/[^a-z0-9ñ%]+/g, " ")} `.includes(` ${s} `)) : formas(s).some((f) => hay.has(f))));
  });
}

// palabras que solo son inglés: la consulta se repite en castellano
const INGLES = new Set("the of and what is are about does do how why which bank view outlook stocks equities bonds rates interest growth risks risk inflation semiconductors gold oil dollar intelligence says think".split(" "));
export function enIngles(consulta: string): boolean {
  const ws = consulta.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return ws.length > 0 && ws.filter((w) => INGLES.has(w)).length * 2 >= ws.length;
}

/** Une los trozos de una página en orden, sin repetir el solape; entre trozos no seguidos, «[…]». */
function unirTrozos(trozos: { j: number; texto: string }[]): string {
  const ts = [...trozos].sort((a, b) => a.j - b.j);
  let out = ts[0].texto;
  for (let i = 1; i < ts.length; i++) {
    const a = out;
    const b = ts[i].texto;
    if (ts[i].j !== ts[i - 1].j + 1) {
      out = `${a}\n[…]\n${b}`;
      continue;
    }
    let k = Math.min(a.length, b.length);
    while (k > 0 && !a.endsWith(b.slice(0, k))) k--;
    out = a + (k ? b.slice(k) : `\n${b}`);
  }
  return out;
}

// líneas de aviso legal: no dicen nada del mercado
const AVISO_LEGAL = /rentabilidades pasadas no (garantizan|son|implican)|no constituye (una )?(oferta|recomendacion)|advertencias? legal|aviso legal|toda inversion conlleva/;

// palabras de cabecera de tabla («Activo Visión actual Convicción Anterior Motivo»)
const CABECERA = /\b(activo|segmento|vision|actual|conviccion|anterior|antes|ahora|motivo|comentario|fecha|evento|impacto|probabilidad|riesgo|senal|respuesta|nivel|producto|peso|cambio)\b/g;
// verbos con los que el banco toma una decisión
const ACCION = /\b(entran?|salen?|sobreponder\w*|infraponder\w*|neutral|reducimos|aumentamos|recogemos beneficios|compramos|vendemos|mantenemos|preferimos|evitamos|subimos|bajamos|recomendamos|pasamos a)\b/;

export class Biblioteca {
  info: InfoDocumento[];
  private pasajes = new Map<string, Pasaje>();
  private _indice: MiniSearch<Pasaje> | null = null;
  private repetidas = new Set<string>();
  private textos: Map<string, string[]>;

  constructor(docs: DocumentoPdf[], manifiesto?: Datos["manifiesto"]) {
    // id = nombre del fichero; si dos PDF se llaman igual en carpetas distintas, la ruta entera
    const base = (d: DocumentoPdf) => d.fichero.split("/").pop()!.replace(/\.pdf$/i, "");
    const repetidos = new Set(docs.map(base).filter((b, i, xs) => xs.indexOf(b) !== i));
    this.info = docs.map((d) => ({
      id: repetidos.has(base(d)) ? d.fichero.replace(/\.pdf$/i, "") : base(d),
      fichero: d.fichero,
      clase: clasificar(d, manifiesto),
      titulo: titulo(d),
      fecha: fechaPortada(d.paginas[0] ?? ""),
      paginas: d.paginas.length,
      ...(sinTexto(d) ? { sin_texto: true } : {}),
    }));
    this.textos = new Map(docs.map((d, i) => [this.info[i].id, d.paginas]));
  }

  /** El índice se construye la primera vez que se busca: en el Worker cada petición tiene poco tiempo de CPU. */
  private get indice(): MiniSearch<Pasaje> {
    if (this._indice) return this._indice;
    // Cabeceras, pies y avisos legales: las líneas largas que se repiten en 3 páginas o más no puntúan.
    const forma = (l: string) => normalizarBusqueda(l).replace(/\d+/g, "0").trim();
    const paginasDe = new Map<string, number>();
    for (const { id } of this.info)
      for (const p of this.textoDe(id)) for (const l of new Set(limpiar(p).split("\n").map(forma))) if (l.length >= 20) paginasDe.set(l, (paginasDe.get(l) ?? 0) + 1);
    this.repetidas = new Set([...paginasDe].filter(([, n]) => n >= 3).map(([l]) => l));
    // también el final de una de esas líneas (un trozo puede empezar a media línea) y los avisos legales aunque salgan una vez
    const repetida = (l: string) => {
      const f = forma(l);
      return this.repetidas.has(f) || AVISO_LEGAL.test(f) || (f.length >= 20 && [...this.repetidas].some((r) => r.endsWith(f)));
    };
    this._indice = new MiniSearch<Pasaje>({
      fields: ["texto"],
      storeFields: [],
      extractField: (p, campo) => (campo === "texto" ? p.texto.split("\n").filter((l) => !repetida(l)).join("\n") : (p as any)[campo]),
      tokenize: (t) => tokens(t),
      processTerm: (t) => formas(t),
      // sin parecidos: «India» encontraba «indica» y «cobre», «cobra». El prefijo solo sirve para los títulos con las letras
      // separadas, que se leen como una sola palabra («inteligenciaartificial»): buscar() descarta lo demás.
      searchOptions: { tokenize: (t) => tokens(t), processTerm: (t) => formas(t), fuzzy: false, prefix: (t: string) => t.length >= 5 },
    });
    const todos: Pasaje[] = [];
    this.info.forEach(({ id }) => {
      this.textoDe(id).forEach((p, k) => {
        trocear(p).forEach((texto, j) => {
          const pasaje = { id: `${id}#${k + 1}.${j}`, documento: id, pagina: k + 1, texto };
          this.pasajes.set(pasaje.id, pasaje);
          todos.push(pasaje);
        });
      });
    });
    this._indice.addAll(todos);
    return this._indice;
  }

  /**
   * Lo que hay que saber para leer bien un pasaje: la cabecera de su tabla si se ha quedado fuera,
   * y una nota si la tabla marca la convicción solo con el color de los puntos.
   */
  contexto(p: Pasaje): { texto: string; nota?: string } {
    let texto = p.texto;
    const lineas = limpiar(this.textoDe(p.documento)[p.pagina - 1] ?? "").split("\n");
    const inicio = lineas.indexOf(texto.split("\n")[0]);
    const esCabecera = (l: string) => new Set(normalizarBusqueda(l).match(CABECERA) ?? []).size >= 3 && l.length < 120;
    const cab = inicio > 0 ? lineas.slice(0, inicio).reverse().find(esCabecera) : undefined;
    if (cab && /●|▲|▼|\d/.test(texto)) texto = `${cab}\n[…]\n${texto}`;
    const nota = /●( ●){4}/.test(texto)
      ? "En esta tabla la convicción va en el color de los puntos y no se puede leer en el texto: «● ● ● ● ●» no es una convicción de 5 sobre 5. No des la convicción."
      : undefined;
    return nota ? { texto, nota } : { texto };
  }

  /** Frases de los informes que nombran `termino` (un sector o producto) junto a una decisión: «Sale · Semiconductores… Recogemos beneficios». */
  decisiones(termino: string, documentos: string[]): Pasaje[] {
    const base = formas(normalizarBusqueda(termino).trim()).sort((a, b) => a.length - b.length)[0];
    if (!base || base.length < 3) return [];
    const re = new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(es|s)?\\b`);
    const out: Pasaje[] = [];
    for (const id of documentos)
      this.textoDe(id).forEach((pag, k) => {
        const lineas = limpiar(pag).split("\n");
        let hasta = -1;
        lineas.forEach((l, i) => {
          if (i <= hasta || !re.test(normalizarBusqueda(l))) return;
          if (!ACCION.test(normalizarBusqueda(lineas.slice(i, i + 3).join(" ")))) return;
          hasta = i + 4;
          out.push({ id: `${id}#${k + 1}:${i}`, documento: id, pagina: k + 1, texto: lineas.slice(i, i + 5).join("\n") });
        });
      });
    return out;
  }

  /** Avisos de los PDF que no se usan: escaneados o que no parecen del banco. */
  get avisos(): string[] {
    return this.info.flatMap((d) =>
      d.sin_texto
        ? [`«${d.id}» no tiene texto (parece escaneado): no se puede leer. Pide al cliente el PDF original o una captura.`]
        : d.clase === "otro"
          ? [`«${d.id}» no parece un informe del banco (no habla de mercados ni de inversión): no se usa al buscar en los informes.`]
          : [],
    );
  }

  doc(id: string): InfoDocumento | undefined {
    const n = id.toLowerCase().replace(/\.pdf$/, "");
    return this.info.find((d) => d.id.toLowerCase() === n || d.fichero.toLowerCase() === id.toLowerCase());
  }

  textoDe(id: string): string[] {
    return this.textos.get(id) ?? [];
  }

  /** Busca pasajes. Sin `documentos`, solo en los informes de estrategia. */
  buscar(consulta: string, opciones: { documentos?: string[]; max?: number } = {}): (Pasaje & { puntuacion: number })[] {
    const permitidos = new Set(
      opciones.documentos?.length ? opciones.documentos : this.info.filter((d) => d.clase === "estrategia").map((d) => d.id),
    );
    const max = opciones.max ?? 5;
    const q = ampliar(consulta);
    const exactas = new Set(tokens(q).flatMap(formas));
    // cuenta la palabra entera o su plural; por prefijo, solo un título de letras separadas
    const vale = (t: string) => exactas.has(t) || t.length >= TITULO;
    const res = this.indice.search(q, { filter: (r) => permitidos.has(this.pasajes.get(r.id)!.documento) && r.terms.some(vale) });
    const out: (Pasaje & { puntuacion: number; trozos: { j: number; texto: string }[] })[] = [];
    for (const r of res) {
      const p = this.pasajes.get(r.id)!;
      const j = Number(p.id.split(".").pop());
      // Un pasaje por página: los demás trozos de la misma página que encajan se le juntan, en orden (una lista sale entera).
      const previo = out.find((x) => x.documento === p.documento && x.pagina === p.pagina);
      if (previo) previo.trozos.push({ j, texto: p.texto });
      else if (out.length < max) out.push({ ...p, puntuacion: Math.round(r.score * 100) / 100, trozos: [{ j, texto: p.texto }] });
    }
    return out.map(({ trozos, ...p }) => ({ ...p, texto: unirTrozos(trozos) }));
  }
}
