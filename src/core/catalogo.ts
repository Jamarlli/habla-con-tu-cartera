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

const VACIAS = new Set(["el", "la", "los", "las", "de", "del", "mi", "fondo", "que", "tengo", "en", "un", "una", "y", "eur", "acc", "index", "fund",
  // relleno en inglés y francés: «the gold one», «my semiconductor fund», «le fonds d'or»
  "the", "an", "my", "our", "your", "of", "one", "funds", "and", "le", "les", "du", "des", "mon", "ma", "mes", "fonds", "et", "celui", "celle"]);

/**
 * Sinónimos generales en castellano, inglés y francés, para cualquier cartera: cada grupo se reduce a su primera forma,
 * tanto en lo que dice el cliente como en el nombre del producto. Las formas pueden ser de varias palabras.
 */
const SINONIMOS: string[][] = [
  ["emergentes", "emergente", "emerging", "em", "mercados emergentes", "emerging markets", "emergents", "marches emergents", "emergent"],
  ["gobierno", "gobiernos", "government", "governments", "govt", "gov", "soberano", "soberanos", "soberana", "soberanas", "sovereign", "sovereigns", "gouvernement", "gouvernements", "souverain", "souveraines", "deuda publica", "bonos del estado", "treasury", "treasuries", "tesoro"],
  ["bonos", "bono", "bond", "bonds", "obligaciones", "renta fija", "fixed income", "obligations", "obligataire", "obligataires"],
  ["oro", "gold", "or"],
  ["plata", "silver", "argent"],
  ["semiconductores", "semiconductor", "semiconductors", "semi conductores", "semi conducteurs", "semiconducteurs", "semi conducteur", "semiconducteur", "chips", "chip", "semis"],
  ["acciones", "accion", "equity", "equities", "stock", "stocks", "actions", "renta variable", "bolsa", "bolsas"],
  ["eeuu", "us", "usa", "u s", "u s a", "america", "american", "americano", "americana", "americanos", "americanas", "estadounidense", "estadounidenses", "estados unidos", "etats unis", "united states", "sp", "sp500:eeuu 500"],
  ["europa", "europe", "european", "europeo", "europea", "europeos", "europeas", "europeen", "europeenne", "europeens"],
  ["global", "globales", "mundial", "mundiales", "world", "monde", "mondial", "mondiale", "all world", "todo el mundo"],
  ["tecnologia", "tecnologias", "tecnologico", "tecnologica", "technology", "tech", "technologie", "technologies"],
  ["salud", "health", "healthcare", "sante"],
  ["energia", "energy", "energie"],
  ["inmobiliario", "real estate", "immobilier", "reit", "reits"],
  ["dividendos", "dividendo", "dividend", "dividends", "dividende", "dividendes"],
  ["japon", "japan", "japanese", "japones", "japonesa"],
  ["china", "chinese", "chine", "chino", "chinos"],
  ["asia", "asian", "asiatico", "asiatica", "asiatique"],
  ["materias primas", "materia prima", "commodities", "commodity", "matieres premieres"],
  ["corto plazo", "short term", "court terme", "short duration"],
];
const SINONIMO = new Map<string, string>();
for (const g of SINONIMOS) for (const x of g) { const [forma, a] = x.split(":"); SINONIMO.set(forma, a ?? g[0]); }

/** Palabras de una pregunta que no nombran ningún producto: no cuentan como «otro nombre». */
const RELLENO = new Set(
  "cuanto cuanta cuantos cuantas como cual cuales tal va van vale valen valor precio precios tiene tienes tenia llevo he ha has ido gane ganado perdido rentabilidad rendimiento posicion participaciones compre compra compras vendi venta ventas mis tu tus su sus ese esa este esta lo al por con sobre para hoy ahora actual cartera dinero euros invertido fondos producto todo toda todos todas parte mitad vender vendo vendiera quiero si comprar ganar gano perder pierdo".split(" "),
);
// lo mismo en inglés y francés
for (const w of "how much many what which is are was do does did have has had worth price prices own bought sold sell buy position portfolio money invested now today current this that it in on for with about all half part combien quel quelle quels vaut valent valeur prix ai achete vendu vendre acheter portefeuille maintenant aujourd hui actuel ce cette qui pour sur avec tout toute moitie".split(" "))
  RELLENO.add(w);

/** Gestoras y marcas: si la consulta nombra una que el producto no tiene, es otro producto («iShares MSCI World» no es el Fidelity). */
const MARCAS = new Set(
  "ishares blackrock amundi xtrackers dws spdr invesco lyxor vanguard fidelity carmignac vaneck wisdomtree hsbc ubs jpmorgan pimco nordea robeco schroders bnp pictet franklin templeton axa allianz natixis bestinver cobas azvalor magallanes myinvestor indexa santander bbva caixabank kutxabank ibercaja abante groupama candriam dpam eurizon ossiam deka comgest seilern fundsmith mutuactivos bankinter mapfre sabadell unicaja imantia horos metavalor trea gesconsult arcano".split(" "),
);

/** Nombres de bolsa: solo valen escritos igual («letra» no es «Xetra»). */
const BOLSAS = new Set(["xetra", "nasdaq", "nyse", "euronext", "bme", "lse", "sibe"]);

/** Clase, región y tipo dichos de forma coloquial. Se comparan con la ficha, no con el nombre. */
const RASGOS: { rasgo: string; re: RegExp }[] = [
  { rasgo: "clase:rv", re: /\b(renta variable|acciones|accion|bolsas?|equity|stocks?)\b/g },
  { rasgo: "clase:rf", re: /\b(renta fija|bonos?|deuda|bond|bonds)\b/g },
  { rasgo: "clase:mp", re: /\b(materias? primas?|commodities|oro|gold)\b/g },
  { rasgo: "region:eeuu", re: /\b(eeuu|usa|us|estados unidos|americanos?|americanas?|estadounidenses?|norteamericanos?|norteamericanas?|s ?p 500)\b/g },
  { rasgo: "region:europa", re: /\b(europa|europe|european|europeos?|europeas?|zona euro|euro stoxx)\b/g },
  { rasgo: "region:global", re: /\b(global|globales|mundial|mundiales|world|acwi|all world)\b/g },
  { rasgo: "tipo:indexado", re: /\b(indexados?|indexadas?|indice|gestion pasiva)\b/g },
  { rasgo: "tipo:activa", re: /\b(gestion activa)\b/g },
];

/** «S&P» → «sp» y «EE. UU.» → «eeuu» antes de normalizar, para que no se pierdan. */
const norm = (s: string) => normalizar(s.replace(/&/g, "")).replace(/\bee uu\b/g, "eeuu");

/** Palabras con su forma canónica (`w`) y como las escribió (`o`): «semi-conducteurs» → semiconductores. */
function trozos(s: string): { o: string; w: string }[] {
  const ts = norm(s).split(" ").filter(Boolean);
  const out: { o: string; w: string }[] = [];
  for (let i = 0; i < ts.length; ) {
    let n = 3;
    while (n > 1 && !SINONIMO.has(ts.slice(i, i + n).join(" "))) n--;
    const o = ts.slice(i, i + n).join(" ");
    const can = SINONIMO.get(o);
    if (can) for (const w of can.split(" ")) out.push({ o, w });
    else if (o.length > 1 && !VACIAS.has(o)) out.push({ o, w: o });
    i += n;
  }
  return out;
}

function palabras(s: string): string[] {
  return trozos(s).map((x) => x.w);
}

/** Singular aproximado, para que «semiconductor» y «semiconductores» sean la misma palabra. */
const singular = (w: string) => (w.length > 5 && w.endsWith("es") ? w.slice(0, -2) : w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w);

/** Rasgos del producto: de su ficha y, si falta, de su nombre. */
function rasgosDe(f: Ficha | null, nombre: string): Set<string> {
  const out = new Set<string>();
  const de = (familia: string, texto: string) => {
    for (const x of RASGOS) if (x.rasgo.startsWith(familia) && new RegExp(x.re.source).test(texto)) out.add(x.rasgo);
  };
  const clase = norm(f?.clase ?? "");
  if (clase) {
    if (clase.startsWith("renta variable")) out.add("clase:rv");
    else if (clase.startsWith("renta fija")) out.add("clase:rf");
    else if (clase.startsWith("materia")) out.add("clase:mp");
  } else de("clase", norm(nombre));
  // «Global (cotizadas en EE. UU.)» es global: lo de dentro del paréntesis es un matiz
  de("region", f?.region ? norm(f.region.replace(/\(.*?\)/g, "")) : norm(nombre));
  const tipo = norm(f?.tipo ?? tipoPorNombre(nombre) ?? "");
  if (/indexado/.test(tipo) || (tipo === "etf" && f?.indice && !/referencia/i.test(f.indice))) out.add("tipo:indexado");
  if (/activa/.test(tipo)) out.add("tipo:activa");
  return out;
}

export interface Parecido {
  puntuacion: number; // 0..1
  no_coincide: string[]; // palabras de la consulta que el producto no tiene (otra marca, otro nombre)
  otra_marca: string[]; // gestoras o marcas de la consulta que no son las del producto
  solo_marca?: boolean; // lo único que coincide es la gestora: no es «relacionado por tema»
}

/**
 * Cuánto se parece `texto` a un instrumento (0..1), usando ISIN, nombre, alias, palabras clave y los rasgos de su ficha.
 */
export function parecido(texto: string, isin: string, nombre: string, f: Ficha | null): Parecido {
  const nada = { puntuacion: 0, no_coincide: [], otra_marca: [] };
  const t = norm(texto);
  if (!t) return nada;
  // ISIN, o el nombre entero (sin columna ISIN el «isin» es el nombre: «Fondo A»)
  if (t.replace(/ /g, "") === norm(isin).replace(/ /g, "") || t === norm(nombre)) return { ...nada, puntuacion: 1 };
  const dichas = trozos(texto);
  const todas = dichas.map((x) => x.w);
  if (!todas.length) return nada;
  // las palabras de relleno («cuánto vale», «how much») no cuentan para la puntuación
  const consulta = todas.some((w) => !RELLENO.has(w)) ? todas.filter((w) => !RELLENO.has(w)) : todas;
  const comoDijo = (w: string) => dichas.find((x) => x.w === w)?.o ?? w;
  const vocab = new Set([...palabras(nombre), ...(f?.alias ?? []).flatMap(palabras)]);
  const clave = new Set((f?.palabras_clave ?? []).flatMap(palabras));
  const otra_marca = consulta.filter((w) => MARCAS.has(w) && !vocab.has(w));
  // rasgos que pide la consulta, y las palabras que los dicen
  const pedidos = RASGOS.filter((x) => new RegExp(x.re.source).test(t)).map((x) => x.rasgo);
  const deRasgo = new Set(RASGOS.flatMap((x) => [...t.matchAll(x.re)].flatMap((m) => palabras(m[0]))));
  const tiene = rasgosDe(f, nombre);
  const familia = (r: string) => r.split(":")[0];
  const choca = pedidos.some((r) => !tiene.has(r) && [...tiene].some((x) => familia(x) === familia(r)));
  const alias = (f?.alias ?? []).map(norm);
  const parecida = (w: string, vs: Set<string>) =>
    !BOLSAS.has(w) &&
    [...vs].some(
      (v) =>
        !BOLSAS.has(v) &&
        // el prefijo vale solo si el cliente escribe menos («semicon» → semiconductor), no más («eurozone» no es «euro»)
        ((w.length >= 4 && v.startsWith(w)) ||
          singular(w) === singular(v) ||
          (w.length >= 5 && w[0] === v[0] && lev(w, v) <= 1) ||
          // «semis» → semiconductores
          (w.length >= 5 && w.endsWith("s") && v.startsWith(w.slice(0, -1)))),
    );
  // Nombre y alias identifican el producto; las palabras clave (región, sector…) solo lo relacionan:
  // «Japón» no es el MSCI World ni «Nvidia» el ETF de semiconductores, por eso pesan menos.
  let aciertos = 0;
  let deMarca = 0;
  const sueltas: string[] = [];
  for (const w of consulta) {
    const antes = aciertos;
    if (vocab.has(w)) aciertos += 1;
    else if (parecida(w, vocab)) aciertos += 0.8;
    else if (clave.has(w) || parecida(w, clave)) aciertos += 0.4;
    else if (!RELLENO.has(w) && !deRasgo.has(w)) sueltas.push(comoDijo(w));
    if (MARCAS.has(w)) deMarca += aciertos - antes;
  }
  const no_coincide = [...new Set([...otra_marca.map(comoDijo), ...sueltas])];
  const solo_marca = aciertos > 0 && aciertos === deMarca;
  if (!no_coincide.length && !choca) {
    // El alias dentro de la frase vale si es casi toda la frase: «el de bonos» sí, «bonos high yield» no.
    const cubre = (a: string) => palabras(a).length * 2 >= consulta.length;
    if (alias.some((a) => a === t || (a.length > 3 && ` ${t} `.includes(` ${a} `) && cubre(a)))) return { puntuacion: 0.95, no_coincide, otra_marca };
    // Solo clase, región o tipo («el de EE. UU.», «renta variable», «el indexado»): valen los que los tienen todos.
    if (pedidos.length && consulta.every((w) => deRasgo.has(w) || RELLENO.has(w)))
      // lo que el producto no dice (un nombre sin la clase: «iShares Core S&P 500») no lo descarta; lo que dice distinto, sí
      return { puntuacion: pedidos.some((r) => tiene.has(r)) ? 0.7 : 0, no_coincide, otra_marca };
  }
  let p = Math.min(0.9, aciertos / consulta.length) * (consulta.length === 1 ? 1 : 0.95);
  // Otra gestora o una clase o región distinta: es otro producto, como mucho «relacionado por tema».
  if (otra_marca.length || choca) p = Math.min(p, 0.3);
  return { puntuacion: p, no_coincide, otra_marca, ...(solo_marca ? { solo_marca } : {}) };
}

/** Cómo nombran los informes cada zona (forma canónica → texto). */
const ZONAS: Record<string, string> = { eeuu: "EE. UU.", europa: "Europa", emergentes: "emergentes", japon: "Japón", china: "China", asia: "Asia" };

/**
 * Región e índice de un producto, para buscar las decisiones del banco sobre ellos («EE. UU. INFRAPONDERAR», «Entra · S&P 500 equiponderado»):
 * de la ficha y, si falta, del nombre. Lo global no cuenta: no es una decisión sobre el producto.
 */
export function zonasDe(f: Ficha | null, nombre: string): string[] {
  const out: string[] = [];
  const region = f?.region?.replace(/\(.*?\)/g, "").trim();
  if (region && !/global|mundial|sin region|sin región/i.test(region)) out.push(region);
  if (f?.indice && !/referencia/i.test(f.indice)) out.push(f.indice);
  const ws = new Set(palabras(nombre));
  if (!region) for (const [w, z] of Object.entries(ZONAS)) if (ws.has(w)) out.push(z);
  if (/s ?& ?p 500/i.test(nombre) && !out.includes("S&P 500")) out.push("S&P 500");
  return out;
}

export function puntuar(texto: string, isin: string, nombre: string, f: Ficha | null): number {
  return parecido(texto, isin, nombre, f).puntuacion;
}
