import MiniSearch from "minisearch";
import type { Datos, DocumentoPdf } from "./types.js";

export type ClaseDocumento = "informe_cartera" | "estrategia" | "cliente";

export interface InfoDocumento {
  id: string; // nombre de fichero sin extensión
  fichero: string;
  clase: ClaseDocumento;
  titulo: string;
  fecha: string | null; // aaaa-mm-dd, si se lee de la portada
  paginas: number;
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
    .replace(/([A-Za-zÁÉÍÓÚÜÑáéíóúüñ])[‐­-]\s*\n\s*([a-záéíóúüñ])/g, "$1$2")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/** Forma de búsqueda: sin tildes, minúsculas, «EE. UU.» → eeuu, raíz ligera. */
export function normalizarBusqueda(t: string): string {
  return limpiar(t)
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
  return cliente >= 2 && cliente > estrategia ? "cliente" : "estrategia";
}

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
      const corte = actual.indexOf("\n");
      if (corte >= 0) actual = actual.slice(corte + 1);
    }
    actual += (actual ? "\n" : "") + l;
  }
  if (actual.trim()) out.push(actual);
  return out;
}

export class Biblioteca {
  info: InfoDocumento[];
  private pasajes = new Map<string, Pasaje>();
  private _indice: MiniSearch<Pasaje> | null = null;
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
    }));
    this.textos = new Map(docs.map((d, i) => [this.info[i].id, d.paginas]));
  }

  /** El índice se construye la primera vez que se busca: en el Worker cada petición tiene poco tiempo de CPU. */
  private get indice(): MiniSearch<Pasaje> {
    if (this._indice) return this._indice;
    this._indice = new MiniSearch<Pasaje>({
      fields: ["texto"],
      storeFields: [],
      tokenize: (t) => tokens(t),
      processTerm: (t) => formas(t),
      searchOptions: { tokenize: (t) => tokens(t), processTerm: (t) => formas(t), fuzzy: 0.15, prefix: true },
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
    const res = this.indice.search(consulta, { filter: (r) => permitidos.has(this.pasajes.get(r.id)!.documento) });
    const out: (Pasaje & { puntuacion: number })[] = [];
    const vistos = new Set<string>();
    for (const r of res) {
      const p = this.pasajes.get(r.id)!;
      // Un pasaje por página: si otro trozo de la misma página también encaja, se le añade (no se pierde la otra mitad).
      const clave = `${p.documento}#${p.pagina}`;
      const previo = out.find((x) => `${x.documento}#${x.pagina}` === clave);
      if (previo) {
        if (!vistos.has(clave)) {
          vistos.add(clave);
          previo.texto += `\n[…]\n${p.texto}`;
        }
        continue;
      }
      if (out.length >= max) continue;
      out.push({ ...p, puntuacion: Math.round(r.score * 100) / 100 });
    }
    return out;
  }
}
