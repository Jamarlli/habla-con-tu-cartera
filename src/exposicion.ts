/** Composición de cada producto (clase de activo, países, divisa) según su última cartera publicada en Morningstar. */
import { patrimonio, posiciones, valorEnCurso } from "./core/ledger.js";
import { aMercado, type AMercado } from "./core/rentabilidad.js";
import { SIN_DATOS, SIN_PAIS, divisaPais, paisDeIsin } from "./core/paises.js";
import { morningstarCartera, SinDatos, type CarteraMs } from "./precios/fuentes.js";
import { claseDe, type Precios } from "./precios/index.js";
import type { Cartera } from "./tools.js";

export const SIN_PAIS_ORO = "Sin país (oro/materias primas)";
export const ACCIONES_SIN_SECTOR = "Acciones sueltas (sector sin consultar)";
export const RV_SIN_SECTOR = "Renta variable sin sector";
export type ClaseActivo = "Renta variable" | "Renta fija" | "Liquidez" | "Otros";

export interface Composicion {
  isin: string | null;
  producto: string;
  valor: number;
  /** Fracciones del producto (suman 1). Vacías si no hay datos. */
  clases: Map<ClaseActivo | typeof SIN_DATOS, number>;
  paises: Map<string, number>; // iso3, SIN_PAIS, SIN_PAIS_ORO o SIN_DATOS
  divisas: Map<string, number>;
  /** Sectores de la renta variable; el resto, por su clase (Renta fija, Liquidez, Otros). */
  sectores: Map<string, number>;
  /** Cómo sale la divisa de su renta fija, si tiene. */
  divisaRf: string | null;
  cubierta: boolean;
  fecha: string | null;
  fuente: string | null;
  srri: number | null;
  sri: number | null;
  gastos: number | null; // % anual
  gestion: number | null;
  /** Día en que se pidió la ficha a Morningstar. */
  consultado: string | null;
  sinDatos: string | null; // por qué no hay datos
}

/** Cubierto a euros: «hedged», «hdg», «cubierto», o «EUR H» / «EUR-H», y el nombre dice EUR o €. No vale «Class H» ni «USD Hedged». */
export function cubiertaEur(...nombres: (string | null | undefined)[]): boolean {
  return nombres.some(
    (n) => !!n && /(\b(hedged|hdg|cubiert[oa])\b|(€|\bEUR)[ -]H\b)/i.test(n) && /(\bEUR\b|€)/i.test(n) && !/\b(USD|GBP|CHF|JPY)[ -](hedged|hdg|H)\b/i.test(n),
  );
}

const sumar = <K>(m: Map<K, number>, k: K, v: number) => v && m.set(k, (m.get(k) ?? 0) + v);
const unico = <K>(k: K): Map<K, number> => new Map([[k, 1]]);
const urlMs = (secId: string, etf: boolean) => `https://www.morningstar.es/es/${etf ? "etf" : "funds"}/snapshot/snapshot.aspx?id=${secId}`;

/** Hay cartera si Morningstar da reparto por clases y no es todo «otros» sin países. */
function conCartera(m: CarteraMs | null): m is CarteraMs & { clases: NonNullable<CarteraMs["clases"]> } {
  if (!m?.clases) return false;
  const { rv, rf, liquidez, otros } = m.clases;
  return !(rv + rf + liquidez < 1 && otros > 0 && !m.paises.rv.length && !m.paises.rf.length);
}

export interface Pedido {
  nuevos: number;
  tope: string[];
  errores: string[];
}

/** La cartera publicada de un producto, de la caché o de Morningstar (null: no la hay; "tope": no se pidió). */
async function cartaMs(p: Precios, isin: string, clase: ReturnType<typeof claseDe>, pedido: Pedido): Promise<{ m: CarteraMs | null; url: string | null } | "tope"> {
  if (p.red.quedan() < 5) return "tope";
  const f = await p.fichaMs(isin, clase, null);
  if (!f) return { m: null, url: null };
  const url = urlMs(f.secId, clase !== "fondo");
  const hoy = p.hoy();
  const clave = `ms-cartera3:${f.secId}:${hoy.slice(0, 7)}`;
  const guardada = await p.cache.dato(clave);
  if (guardada) {
    const g = JSON.parse(guardada);
    if (!g.sin) return { m: g as CarteraMs, url };
    if (g.hasta >= hoy) return { m: null, url };
  }
  // en el Worker cada ficha nueva cuesta unos 17 ms de CPU: como mucho 2 por llamada
  if (p.red.quedan() < 5 || (p.red.conTope && pedido.nuevos >= 2)) return "tope";
  pedido.nuevos++;
  try {
    // con o sin cartera publicada: el SRRI sirve igual
    const m = { ...(await morningstarCartera(p.red, f.secId)), consultado: hoy };
    await p.cache.guardarDato(clave, JSON.stringify(m));
    return { m, url };
  } catch (e) {
    if (!(e instanceof SinDatos)) {
      pedido.errores.push(isin);
      return { m: null, url };
    }
  }
  // sin ficha: se vuelve a mirar dentro de una semana
  const hasta = new Date(Date.parse(hoy) + 7 * 86400_000).toISOString().slice(0, 10);
  await p.cache.guardarDato(clave, JSON.stringify({ sin: true, hasta }));
  return { m: null, url };
}

/** La ficha de un fondo o ETF cualquiera, esté o no en la cartera (null: no encontrado o sin respuesta). `pedido` se comparte entre los productos de una misma llamada: el tope del Worker es por llamada. */
export async function fichaFondo(p: Precios, isin: string, pedido: Pedido): Promise<{ m: CarteraMs | null; url: string; error: boolean } | "tope" | null> {
  for (const clase of ["fondo", "etf"] as const) {
    const r = await cartaMs(p, isin, clase, pedido);
    if (r === "tope") return r;
    if (r.url) return { m: r.m, url: r.url, error: pedido.errores.includes(isin) };
  }
  return null;
}

/** Moneda de un fondo por su nombre: «$» o «USD» → USD, «€» o «EUR» → EUR, o el código ISO. */
const enNombre = (moneda: string, ...nombres: (string | null | undefined)[]) =>
  nombres.some((n) => !!n && (new RegExp(`\\b${moneda}\\b`).test(n) || (moneda === "USD" && n.includes("$")) || (moneda === "EUR" && n.includes("€"))));

function deCartera(base: Omit<Composicion, "clases" | "paises" | "divisas" | "sectores" | "divisaRf">, m: CarteraMs & { clases: NonNullable<CarteraMs["clases"]> }, avisos: string[]): Composicion {
  const { rv, rf, liquidez, otros } = m.clases;
  const total = rv + rf + liquidez + otros;
  const fr = { rv: rv / total, rf: rf / total, liquidez: liquidez / total, otros: otros / total };
  const clases = new Map<ClaseActivo, number>();
  sumar(clases, "Renta variable", fr.rv);
  sumar(clases, "Renta fija", fr.rf);
  sumar(clases, "Liquidez", fr.liquidez);
  sumar(clases, "Otros", fr.otros);
  const paises = new Map<string, number>();
  for (const [parte, lista] of [
    ["rv", m.paises.rv],
    ["rf", m.paises.rf],
  ] as const) {
    if (!fr[parte]) continue;
    const s = lista.reduce((a, [, v]) => a + v, 0);
    if (s < 1) {
      sumar(paises, SIN_PAIS, fr[parte]);
      avisos.push(`${base.producto}: Morningstar no da los países de su ${parte === "rv" ? "renta variable" : "renta fija"}; va a «${SIN_PAIS}».`);
    } else for (const [iso3, v] of lista) sumar(paises, iso3, (fr[parte] * v) / s);
  }
  sumar(paises, SIN_PAIS, fr.liquidez + fr.otros);
  const sectores = new Map<string, number>();
  const ss = (m.sectores ?? []).reduce((a, [, v]) => a + v, 0);
  if (ss >= 1) for (const [n, v] of m.sectores!) sumar(sectores, n, (fr.rv * v) / ss);
  else sumar(sectores, RV_SIN_SECTOR, fr.rv);
  sumar(sectores, "Renta fija", fr.rf);
  sumar(sectores, "Liquidez", fr.liquidez);
  sumar(sectores, "Otros", fr.otros);
  // divisa: la renta variable por el país de cada empresa; la renta fija, por la moneda de los bonos si se sabe
  const divisas = new Map<string, number>();
  let divisaRf: string | null = null;
  const porPais = (lista: [string, number][], parte: number) => {
    const s = lista.reduce((a, [, v]) => a + v, 0);
    if (s < 1) sumar(divisas, "Sin asignar", parte);
    else for (const [k, v] of lista) sumar(divisas, divisaPais(k) ?? "Otras", (parte * v) / s);
  };
  if (base.cubierta) divisas.set("EUR", 1);
  else {
    if (fr.rv) porPais(m.paises.rv, fr.rv);
    if (fr.rf) {
      const bonos = m.bonos ?? [];
      const sb = bonos.reduce((a, [, v]) => a + v, 0);
      const [moneda, peso] = [...bonos].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
      if (sb > 0 && peso / sb >= 0.95 && (enNombre(moneda, base.producto, m.nombre) || m.divisa === moneda)) {
        sumar(divisas, moneda, fr.rf);
        divisaRf = `${moneda}: sus mayores bonos (${Math.round(sb * 10) / 10} % del fondo) están en ${moneda} y el fondo es en ${moneda}; se supone toda su renta fija en ${moneda} (aproximación)`;
      } else {
        porPais(m.paises.rf, fr.rf);
        divisaRf = "aproximada por el país del emisor (Morningstar no publica la moneda de todos sus bonos): un bono en dólares de un emisor mexicano cuenta en pesos";
      }
    }
    // la liquidez del fondo, en la divisa del fondo
    sumar(divisas, m.divisa ?? "Sin asignar", fr.liquidez);
    sumar(divisas, "Sin asignar", fr.otros);
  }
  return { ...base, clases, paises, divisas, sectores, divisaRf };
}

export interface Composiciones {
  fecha: string;
  patrimonio: number;
  filas: Composicion[];
  avisos: string[];
  /** Productos sin composición en esta consulta (tope de peticiones o Morningstar sin responder): con ellos, cualquier total es parcial. */
  faltan: string[];
  /** Acciones sueltas de las que no se ha podido saber el sector. */
  sinSector: string[];
}

/** Composición de todo el patrimonio en una fecha: cada posición (a su cierre de mercado si `m` lo tiene), el efectivo y los traspasos en curso. */
export async function composiciones(c: Cartera, p: Precios, fecha?: string, m?: AMercado): Promise<Composiciones> {
  const a = fecha && fecha < c.corte ? fecha : c.corte;
  const e = aMercado(c.estado(a), a, m);
  const pat = patrimonio(e);
  const avisos: string[] = [];
  if (fecha && c.primera && fecha < c.primera) avisos.push(`El ${fecha.split("-").reverse().join("-")} la cartera aún no existía (empieza el ${c.primera.split("-").reverse().join("-")}).`);
  const pedido: Pedido = { nuevos: 0, tope: [], errores: [] };
  const filas: Composicion[] = [];
  const sinSector: string[] = [];
  const ps = posiciones(e)
    .filter((x) => (x.valor ?? 0) !== 0)
    .sort((x, y) => (y.valor ?? 0) - (x.valor ?? 0));
  // uno a uno, de más a menos valor: si se acaban las peticiones, lo que queda es lo que menos pesa
  for (const x of ps) {
    const tipo = c.tipo(x.isin);
    const clase = claseDe(tipo);
    const ficha = c.ficha(x.isin);
    const base = { isin: x.isin, producto: x.producto, valor: x.valor!, divisaRf: null, cubierta: false, fecha: null, fuente: null, srri: null, sri: null, gastos: null, gestion: null, consultado: null, sinDatos: null };
    const accion = async (sector?: string | null) => {
      if (sector === undefined) sector = p.red.quedan() < 5 ? null : ((await p.fichaMs(x.isin, "accion", null).catch(() => null))?.sector ?? null);
      if (!sector) sinSector.push(x.producto);
      if (!tipo) c.deMercado.set(x.isin, "acción");
      const iso3 = paisDeIsin(x.isin);
      filas.push({ ...base, clases: unico("Renta variable"), paises: unico(iso3 ?? SIN_PAIS), divisas: unico((iso3 && divisaPais(iso3)) || "Sin asignar"), sectores: unico(sector || ACCIONES_SIN_SECTOR) });
    };
    if (tipo && clase === "accion") {
      await accion();
      continue;
    }
    // sin tipo conocido puede ser un fondo, un ETF o una acción: se busca como fondo y como ETF
    let r: Awaited<ReturnType<typeof cartaMs>> = { m: null, url: null };
    for (const cl of tipo ? [clase] : (["fondo", "etf"] as const)) {
      r = await cartaMs(p, x.isin, cl, pedido).catch(() => {
        pedido.errores.push(x.isin);
        return { m: null, url: null };
      });
      if (r === "tope" || r.url) {
        // fuera del catálogo, el tipo es el del universo de Morningstar donde está (fondos o ETF)
        if (!tipo && r !== "tope") c.deMercado.set(x.isin, cl === "fondo" ? "fondo" : "ETF");
        break;
      }
    }
    // ni fondo ni ETF: solo es una acción si Morningstar la tiene como tal; si no, sin datos (un fondo no encontrado no es una acción)
    if (!tipo && r !== "tope" && !r.url) {
      if (p.red.quedan() < 5) r = "tope";
      else {
        const fa = await p.fichaMs(x.isin, "accion", null).catch(() => null);
        if (fa) {
          await accion(fa.sector ?? null);
          continue;
        }
      }
    }
    // sin ficha porque Morningstar no ha respondido (no porque no exista): falta, y vale la pena volver a intentarlo
    if (r !== "tope" && !r.url && p.msNoResponde(x.isin) && !pedido.errores.includes(x.isin)) pedido.errores.push(x.isin);
    if (r === "tope") {
      pedido.tope.push(x.producto);
      filas.push({ ...base, clases: unico(SIN_DATOS), paises: unico(SIN_DATOS), divisas: unico(SIN_DATOS), sectores: unico(SIN_DATOS), sinDatos: "no se ha podido pedir en esta consulta" });
      continue;
    }
    const conIndicador = { ...base, fuente: r.url, fecha: r.m?.fecha ?? null, srri: r.m?.srri ?? null, sri: r.m?.sri ?? null, gastos: r.m?.gastos ?? null, gestion: r.m?.gestion ?? null, consultado: r.m?.consultado ?? null, cubierta: cubiertaEur(x.producto, ficha?.nombre, r.m?.nombre) };
    if (conCartera(r.m)) filas.push(deCartera(conIndicador, r.m, avisos));
    else if (clase === "etc" || ficha?.clase === "materia prima")
      filas.push({ ...conIndicador, clases: unico("Otros"), paises: unico(SIN_PAIS_ORO), divisas: unico(conIndicador.cubierta ? "EUR" : "USD"), sectores: unico("Otros") });
    else
      filas.push({
        ...conIndicador,
        clases: unico(SIN_DATOS),
        paises: unico(SIN_DATOS),
        divisas: unico(SIN_DATOS),
        sectores: unico(SIN_DATOS),
        sinDatos: pedido.errores.includes(x.isin) ? "Morningstar no ha respondido" : r.url ? "Morningstar no publica su cartera" : "no se ha encontrado en Morningstar (o no ha respondido)",
      });
  }
  if (e.efectivo) filas.push({ isin: null, producto: "Efectivo", valor: e.efectivo, clases: unico("Liquidez"), paises: unico(SIN_PAIS), divisas: unico("EUR"), sectores: unico("Liquidez"), divisaRf: null, cubierta: false, fecha: null, fuente: null, srri: null, sri: null, gastos: null, gestion: null, consultado: null, sinDatos: null });
  const transito = e.enTransito.reduce((s, t) => s + valorEnCurso(t), 0);
  if (transito)
    filas.push({ isin: null, producto: "Traspaso en curso", valor: transito, clases: unico(SIN_DATOS), paises: unico(SIN_DATOS), divisas: unico(SIN_DATOS), sectores: unico(SIN_DATOS), divisaRf: null, cubierta: false, fecha: null, fuente: null, srri: null, sri: null, gastos: null, gestion: null, consultado: null, sinDatos: "traspaso en curso" });
  if (pedido.tope.length)
    avisos.push(`Sin composición en esta consulta (van a «${SIN_DATOS}»): ${pedido.tope.join("; ")}. Vuelve a preguntar: la composición se va guardando y la siguiente consulta sigue por donde se quedó.`);
  if (pedido.errores.length)
    avisos.push(`Las fuentes (Morningstar) no han respondido para ${pedido.errores.map((i) => filas.find((x) => x.isin === i)?.producto ?? i).join("; ")}: va a «${SIN_DATOS}». Vuelve a intentarlo dentro de un rato y no estimes su composición por tu cuenta.`);
  return { fecha: a, patrimonio: pat.total, filas, avisos, sinSector, faltan: [...pedido.tope, ...filas.filter((x) => x.isin && pedido.errores.includes(x.isin)).map((x) => x.producto)] };
}
