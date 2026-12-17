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
  ["emergentes", "emergente", "emerging", "em", "mercados emergentes", "emerging markets", "emergents", "marches emergents", "emergent", "emerging market", "paises emergentes", "economias emergentes", "pays emergents"],
  ["gobierno", "gobiernos", "government", "governments", "govt", "gov", "soberano", "soberanos", "soberana", "soberanas", "sovereign", "sovereigns", "gouvernement", "gouvernements", "souverain", "souveraines", "deuda publica", "bonos del estado", "treasury", "treasuries", "tesoro", "etat"],
  ["bonos", "bono", "bond", "bonds", "obligaciones", "renta fija", "fixed income", "obligations", "obligataire", "obligataires"],
  ["oro", "gold", "or"],
  ["plata", "silver", "argent"],
  ["semiconductores", "semiconductor", "semiconductors", "semi conductores", "semi conducteurs", "semiconducteurs", "semi conducteur", "semiconducteur", "chips", "chip", "semis"],
  ["acciones", "accion", "equity", "equities", "stock", "stocks", "actions", "renta variable", "bolsa", "bolsas"],
  ["eeuu", "us", "usa", "u s", "u s a", "america", "american", "americano", "americana", "americanos", "americanas", "estadounidense", "estadounidenses", "estados unidos", "etats unis", "united states", "sp", "sp500:eeuu 500", "norteamericano", "norteamericana", "norteamericanos", "norteamericanas", "americain", "americaine", "americains", "americaines"],
  ["zona euro", "eurozona", "zona del euro", "eurozone", "euro zone", "euro area", "zone euro", "emu"],
  ["europa", "europe", "european", "europeo", "europea", "europeos", "europeas", "europeen", "europeenne", "europeens", "europeennes"],
  ["global", "globales", "mundial", "mundiales", "world", "monde", "mondial", "mondiale", "mondiaux", "mondiales", "todo el mundo", "mundo"],
  // «All World» es el nombre de un índice (el FTSE All-World), no «el mundial» a secas
  ["allworld", "all world"],
  ["tecnologia", "tecnologias", "tecnologico", "tecnologica", "technology", "tech", "technologie", "technologies"],
  ["salud", "health", "healthcare", "sante"],
  ["energia", "energy", "energie"],
  ["inmobiliario", "real estate", "immobilier", "reit", "reits"],
  ["dividendos", "dividendo", "dividend", "dividends", "dividende", "dividendes"],
  ["japon", "japan", "japanese", "japones", "japonesa", "japoneses", "japonais", "japonaise"],
  ["china", "chinese", "chine", "chino", "chinos"],
  ["asia", "asian", "asiatico", "asiatica", "asiaticos", "asiaticas", "asiatique", "asiatiques", "asie", "pacific", "pacifico", "pacifique", "asia pacifico", "asia pacific", "asie pacifique"],
  ["espana", "spain", "espagne", "espanol", "espanola", "espanoles", "espanolas", "spanish", "espagnol", "espagnole", "ibex"],
  ["reino unido", "uk", "united kingdom", "britanico", "britanica", "britanicos", "british", "royaume uni", "britannique"],
  ["monetario", "monetarios", "monetaria", "monetarias", "money market", "mercado monetario", "monetaire", "monetaires", "marche monetaire"],
  ["materias primas", "materia prima", "commodities", "commodity", "matieres premieres"],
  ["corto plazo", "short term", "court terme", "short duration"],
];
const SINONIMO = new Map<string, string>();
for (const g of SINONIMOS) for (const x of g) { const [forma, a] = x.split(":"); SINONIMO.set(forma, a ?? g[0]); }

/** Palabras de una pregunta que no nombran ningún producto: no cuentan como «otro nombre». */
const RELLENO = new Set(
  "cuanto cuanta cuantos cuantas como cual cuales tal va van vale valen valor precio precios tiene tienes tenia llevo he ha has ido gane ganado perdido rentabilidad rendimiento posicion participaciones compre compra compras vendi venta ventas mis tu tus su sus ese esa este esta lo al por con sobre para hoy ahora actual cartera dinero euros invertido fondos producto todo toda todos todas parte mitad vender vendo vendiera quiero si comprar ganar gano perder pierdo".split(" "),
);
// lo mismo en inglés y francés («shares» de un fondo son participaciones, no acciones)
for (const w of "how much many what which is are was do does did have has had worth price prices own bought sold sell buy share shares units parts position portfolio money invested now today current this that it in on for with about all half part combien quel quelle quels vaut valent valeur prix ai achete vendu vendre acheter portefeuille maintenant aujourd hui actuel ce cette qui pour sur avec tout toute moitie".split(" "))
  RELLENO.add(w);

/** Gestoras y marcas: si la consulta nombra una que el producto no tiene, es otro producto («iShares MSCI World» no es el Fidelity). */
const MARCAS = new Set(
  "ishares blackrock amundi xtrackers dws spdr invesco lyxor vanguard fidelity carmignac vaneck wisdomtree hsbc ubs jpmorgan pimco nordea robeco schroders bnp pictet franklin templeton axa allianz natixis bestinver cobas azvalor magallanes myinvestor indexa santander bbva caixabank kutxabank ibercaja abante groupama candriam dpam eurizon ossiam deka comgest seilern fundsmith mutuactivos bankinter mapfre sabadell unicaja imantia horos metavalor trea gesconsult arcano".split(" "),
);

/** Nombres de bolsa: solo valen escritos igual («letra» no es «Xetra»). */
const BOLSAS = new Set(["xetra", "nasdaq", "nyse", "euronext", "bme", "lse", "sibe"]);

/** Lo que comparten productos sin relación: la bolsa o el envoltorio («ETF», «UCITS»). */
const GENERICAS = new Set([...BOLSAS, "etf", "etc", "ucits", "acc", "dist", "usd"]);

/**
 * Clase, región, metal y tipo dichos de forma coloquial, en su forma canónica (los sinónimos en inglés y francés ya
 * vienen reducidos). Se comparan con la ficha o, si falta, con el nombre. `txt`: cómo se le explica al cliente.
 */
const RASGOS: { rasgo: string; re: RegExp; txt: string }[] = [
  { rasgo: "clase:rv", re: /\b(acciones|euro stoxx|eurostoxx)\b/g, txt: "renta variable" },
  { rasgo: "clase:rf", re: /\b(bonos|deuda)\b/g, txt: "renta fija" },
  { rasgo: "clase:mp", re: /\b(materias primas|oro|plata)\b/g, txt: "materias primas" },
  { rasgo: "clase:monetario", re: /\bmonetario\b/g, txt: "monetario" },
  { rasgo: "metal:oro", re: /\boro\b/g, txt: "oro" },
  { rasgo: "metal:plata", re: /\bplata\b/g, txt: "plata" },
  { rasgo: "region:eeuu", re: /\beeuu\b/g, txt: "EE. UU." },
  { rasgo: "region:europa", re: /\beuropa\b/g, txt: "Europa" },
  { rasgo: "region:zonaeuro", re: /\b(zona euro|euro stoxx|eurostoxx)\b/g, txt: "zona euro" },
  { rasgo: "region:global", re: /\b(global|acwi)\b/g, txt: "global" },
  { rasgo: "region:emergentes", re: /\bemergentes\b/g, txt: "emergentes" },
  { rasgo: "region:japon", re: /\bjapon\b/g, txt: "Japón" },
  { rasgo: "region:asia", re: /\basia\b/g, txt: "Asia" },
  { rasgo: "region:china", re: /\bchina\b/g, txt: "China" },
  { rasgo: "region:espana", re: /\bespana\b/g, txt: "España" },
  { rasgo: "region:uk", re: /\breino unido\b/g, txt: "Reino Unido" },
  { rasgo: "tipo:indexado", re: /\b(indexados?|indexadas?|indice|gestion pasiva|indiciels?|indicielles?|tracker)\b/g, txt: "indexado" },
  { rasgo: "tipo:activa", re: /\b(gestion activa|gestion active)\b/g, txt: "gestión activa" },
];

/** Dónde está cada rasgo: China, en Asia y en emergentes; Japón, en Asia; la zona euro, España y Reino Unido, en Europa. */
const DENTRO: Record<string, string[]> = {
  "region:zonaeuro": ["region:europa"],
  "region:china": ["region:asia", "region:emergentes"],
  "region:japon": ["region:asia"],
  "region:espana": ["region:europa"],
  "region:uk": ["region:europa"],
  "clase:monetario": ["clase:rf"],
};

/** País del ISIN de una acción → región (el de un fondo es su domicilio, no dónde invierte). */
const PAIS: Record<string, string> = { US: "eeuu", JP: "japon", CN: "china", HK: "china", ES: "espana", GB: "uk" };
for (const p of "DE FR NL IT BE AT FI PT DK SE CH NO".split(" ")) PAIS[p] = "europa";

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

/** Texto canónico (sinónimos reducidos) donde se buscan los rasgos. */
const canonico = (s: string) => ` ${palabras(s).join(" ")} `;

/**
 * Rasgos del producto, de su ficha y, si falta, de su nombre: 1 si es ese (Europa), 0,5 si lo incluye (España está en
 * Europa). `concentrado`: es de un sector o una sola empresa, así que no es «el europeo» ni «el mundial».
 */
function rasgosDe(f: Ficha | null, nombre: string, tipoDado?: string | null, isin = ""): { tiene: Map<string, number>; concentrado: boolean } {
  const tiene = new Map<string, number>();
  const pon = (r: string) => {
    tiene.set(r, 1);
    for (const d of DENTRO[r] ?? []) if (!tiene.has(d)) tiene.set(d, 0.5);
  };
  const de = (familia: string, texto: string) => {
    for (const x of RASGOS) if (x.rasgo.startsWith(familia) && new RegExp(x.re.source).test(texto)) pon(x.rasgo);
  };
  const tipo = norm(tipoDado ?? f?.tipo ?? tipoPorNombre(nombre) ?? "");
  // sin tipo, «Apple Inc.» o «Banco Santander, S.A.» son acciones
  const accion = tipo === "accion" || (!tipo && /\b(inc|corp|corporation|plc|ag|s a|sa|n v|nv|se|s p a|spa|ltd|limited|holdings?)$/.test(norm(nombre)));
  // «Asia Pacific ex Japan» no es de Japón
  const n = canonico(norm(nombre).replace(/\bex [a-z]+/g, " "));
  const clase = norm(f?.clase ?? "");
  if (clase) {
    if (clase.startsWith("renta variable")) pon("clase:rv");
    else if (clase.startsWith("renta fija")) pon("clase:rf");
    else if (clase.startsWith("materia")) pon("clase:mp");
    else if (/monetari/.test(clase)) pon("clase:monetario");
  } else if (/ (bonos|deuda|gobierno) /.test(n)) pon("clase:rf");
  else if (/ monetario /.test(n)) pon("clase:monetario");
  // las mineras de oro son acciones
  else if (accion || / (acciones|miners|mining|producers) /.test(n) || /\b(msci|ftse|stoxx|sp|nasdaq|dow jones|russell|nikkei|topix|ibex|dax|cac)\b/.test(norm(nombre))) pon("clase:rv");
  else de("clase", n);
  if (tiene.has("clase:mp")) de("metal", norm(f?.sector ?? "") ? canonico(f!.sector!) : n);
  // «Global (cotizadas en EE. UU.)» es global: lo de dentro del paréntesis es un matiz
  if (f?.region) de("region", canonico(f.region.replace(/\(.*?\)/g, "")));
  else if (accion && PAIS[isin.slice(0, 2)]) pon(`region:${PAIS[isin.slice(0, 2)]}`);
  else de("region", n.replace(" allworld ", " global "));
  const hay = (familia: string) => [...tiene.keys()].some((r) => r.startsWith(familia));
  // sin ficha, «Euro» en el nombre es la zona euro («iShares Core Euro Government Bond»)
  if (!hay("region") && !f?.region && / euro /.test(n)) pon("region:zonaeuro");
  // un indexado de una región sin bonos ni oro en el nombre es de bolsa («iShares Developed World Index Fund»)
  if (!hay("clase") && hay("region") && /\b(index|indexado|etf)\b/.test(`${tipo} ${norm(nombre)}`)) pon("clase:rv");
  if (/indexado/.test(tipo) || (!f && /\bindex\b/.test(norm(nombre))) || (tipo === "etf" && (f ? f.indice && !/referencia/i.test(f.indice) : !/ active /.test(n)))) pon("tipo:indexado");
  if (/activa/.test(tipo)) pon("tipo:activa");
  const concentrado = accion || ((!!f?.sector || / (semiconductores|tecnologia|salud|energia|inmobiliario) /.test(n)) && !tiene.has("clase:rf") && !tiene.has("clase:mp"));
  return { tiene, concentrado };
}

export interface Parecido {
  puntuacion: number; // 0..1
  no_coincide: string[]; // palabras de la consulta que el producto no tiene (otra marca, otro nombre)
  otra_marca: string[]; // gestoras o marcas de la consulta que no son las del producto
  solo_marca?: string; // lo único que coincide es la gestora, la bolsa o «ETF» (lo que coincide): no es «relacionado por tema»
  encaja?: string; // en una búsqueda por rasgos, cuáles cumple («renta variable, global»)
}

/**
 * Cuánto se parece `texto` a un instrumento (0..1), usando ISIN, nombre, alias, palabras clave y los rasgos de su ficha.
 */
export function parecido(texto: string, isin: string, nombre: string, f: Ficha | null, tipo?: string | null): Parecido {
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
  const ct = canonico(texto);
  const pedidos = RASGOS.filter((x) => new RegExp(x.re.source).test(ct));
  const dice = (x: (typeof RASGOS)[number]) => [...ct.matchAll(x.re)].flatMap((m) => m[0].split(" "));
  const deRasgo = new Set(pedidos.flatMap(dice));
  const deClase = new Set(pedidos.filter((x) => !/^(region|metal):/.test(x.rasgo)).flatMap(dice));
  const { tiene, concentrado } = rasgosDe(f, nombre, tipo, isin);
  const familia = (r: string) => r.split(":")[0];
  // lo que el producto dice distinto (emergentes frente a mundial) lo descarta; lo que no dice, no
  const chocan = pedidos.filter((x) => !tiene.has(x.rasgo) && [...tiene.keys()].some((y) => familia(y) === familia(x.rasgo)));
  const choca = chocan.length > 0;
  const contra = new Set(chocan.flatMap(dice));
  // cuánto cumple el producto cada palabra de rasgo: «acciones de Apple» acierta en «acciones» si es una acción
  const cumple = (w: string) => Math.max(0, ...pedidos.filter((x) => dice(x).includes(w)).map((x) => tiene.get(x.rasgo) ?? 0));
  const alias = (f?.alias ?? []).map(norm);
  const parecida = (w: string, vs: Set<string>) =>
    !BOLSAS.has(w) &&
    [...vs].some(
      (v) =>
        !BOLSAS.has(v) &&
        // el prefijo vale solo si el cliente escribe menos («semicon» → semiconductor), no más («eurozone» no es «euro»)
        ((w.length >= 4 && v.startsWith(w)) ||
          singular(w) === singular(v) ||
          // «el ETF de oro»: para el cliente, un ETC también es un ETF
          (w === "etf" && v === "etc") ||
          (w.length >= 5 && w[0] === v[0] && lev(w, v) <= 1) ||
          // «semis» → semiconductores
          (w.length >= 5 && w.endsWith("s") && v.startsWith(w.slice(0, -1)))),
    );
  // Nombre y alias identifican el producto; las palabras clave (región, sector…) solo lo relacionan:
  // «Japón» no es el MSCI World ni «Nvidia» el ETF de semiconductores, por eso pesan menos.
  let aciertos = 0;
  let deMarca = 0;
  // compartir solo la clase que se nombra («bolsa» en «bolsa europea») no lo relaciona por tema; la región, sí
  let porRasgo = 0;
  const sueltas: string[] = [];
  const comunes: string[] = [];
  const soloRasgos = consulta.every((w) => deRasgo.has(w) || RELLENO.has(w));
  // escrito más largo que una palabra del nombre («Eurozone» frente a «Euro»): es otro nombre, salvo en una búsqueda solo por rasgos
  const alargada = (o: string) => !soloRasgos && !o.includes(" ") && [...vocab].some((v) => v.length >= 4 && o.length > v.length && o.startsWith(v));
  for (const w of consulta) {
    const antes = aciertos;
    let deClave = false;
    if (vocab.has(w)) aciertos += 1;
    else if (parecida(w, vocab)) aciertos += 0.8;
    else if ((deClave = clave.has(w) || parecida(w, clave))) aciertos += 0.4;
    // una palabra de rasgo que el producto no dice cuenta 0, no se quita: «el Amundi mundial» no es el monetario de Amundi
    // «europea» (Europa) no es otro nombre de «Euro…» si el producto es de Europa; «Eurozone», sí
    else if (deRasgo.has(w) && !contra.has(w) && ((w === "europa" && cumple(w) > 0) || !alargada(comoDijo(w)))) aciertos += cumple(w);
    else if (!RELLENO.has(w)) sueltas.push(comoDijo(w));
    if (deClase.has(w) && !deClave) porRasgo += aciertos - antes;
    if ((MARCAS.has(w) || GENERICAS.has(w)) && aciertos > antes) {
      deMarca += aciertos - antes;
      comunes.push(w);
    }
  }
  const no_coincide = [...new Set([...otra_marca.map(comoDijo), ...sueltas])];
  const solo_marca = aciertos > 0 && aciertos === deMarca ? (comunes.every((w) => MARCAS.has(w)) ? "la gestora" : `«${comunes.map(comoDijo).join(" ")}»`) : undefined;
  if (!no_coincide.length && !choca) {
    // El alias dentro de la frase vale si es casi toda la frase: «el de bonos» sí, «bonos high yield» no.
    // También dicho en otro idioma: «the bond fund» es el alias «bonos».
    const cubre = (a: string) => palabras(a).length * 2 >= consulta.length;
    const enFrase = (a: string, frase: string) => a.trim().length > 3 && frase.includes(` ${a.trim()} `) && cubre(a);
    if (alias.some((a) => a === t || enFrase(a, ` ${t} `) || canonico(a) === ct || enFrase(canonico(a), ct))) return { puntuacion: 0.95, no_coincide, otra_marca };
    // Solo clase, región o tipo («el de EE. UU.», «renta variable», «el indexado»): 0,7 el que los cumple todos y menos
    // cuantos menos cumple; uno que solo incluye la región (China en Asia) cuenta medio, y uno que no la dice, nada.
    if (pedidos.length && soloRasgos) {
      const suma = pedidos.reduce((s, x) => s + (tiene.get(x.rasgo) ?? 0), 0);
      // un fondo de un sector o una acción no es «el europeo» ni «el mundial»
      const sector = concentrado && pedidos.some((x) => familia(x.rasgo) === "region");
      const encaja = [
        ...pedidos.map((x) => (tiene.get(x.rasgo) === 1 ? x.txt : tiene.has(x.rasgo) ? `parte de ${x.txt}` : `no consta si es ${x.txt}`)),
        ...(sector ? ["es de un sector o una sola empresa"] : []),
      ].join(", ");
      return { puntuacion: suma ? 0.5 + (0.2 * suma) / (pedidos.length + (sector ? 1 : 0)) : 0, no_coincide, otra_marca, ...(suma ? { encaja } : {}) };
    }
  }
  let p = Math.min(0.9, aciertos / consulta.length) * (consulta.length === 1 ? 1 : 0.95);
  // Otra gestora o una clase o región distinta: es otro producto, como mucho «relacionado por tema».
  if (otra_marca.length || choca) p = Math.min(p, 0.3);
  if ((no_coincide.length || choca) && aciertos === porRasgo) p = 0;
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
