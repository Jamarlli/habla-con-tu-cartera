/** Lectores de cada fuente de precios. Cada uno devuelve cierres diarios en la divisa de la fuente. */
import type { Red } from "./red.js";

export interface Punto {
  fecha: string; // aaaa-mm-dd
  cierre: number;
  min?: number;
  max?: number;
}

export interface Bruto {
  divisa: string;
  puntos: Punto[];
  desdoblamientos?: string[]; // fechas (solo Yahoo)
}

export type NombreFuente = "vanguard" | "bme" | "euronext" | "nasdaq" | "morningstar" | "yahoo" | "boursorama";

export const FUENTES: Record<NombreFuente, { nombre: string; oficial: boolean; marca: "oficial" | "gestora" | "no_oficial"; web: string }> = {
  vanguard: { nombre: "Vanguard (gestora)", oficial: true, marca: "gestora", web: "vanguard.co.uk" },
  bme: { nombre: "BME, Bolsa de Madrid", oficial: true, marca: "oficial", web: "bolsasymercados.es" },
  euronext: { nombre: "Euronext", oficial: true, marca: "oficial", web: "live.euronext.com" },
  nasdaq: { nombre: "Nasdaq", oficial: true, marca: "oficial", web: "nasdaq.com" },
  morningstar: { nombre: "Morningstar", oficial: false, marca: "no_oficial", web: "morningstar.com" },
  yahoo: { nombre: "Yahoo Finance", oficial: false, marca: "no_oficial", web: "finance.yahoo.com" },
  boursorama: { nombre: "Boursorama", oficial: false, marca: "no_oficial", web: "boursorama.com" },
};

const MS = "https://lt.morningstar.com/api/rest.svc";
const MS_CLAVE = "9vehuxllxs";
const compacta = (f: string) => f.replaceAll("-", "");
const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Yahoo guarda los precios en coma flotante de 32 bits (86.19000244…): se redondean a 4 decimales. */
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
/** La fuente respondió, pero no tiene precios en esas fechas (no es un fallo de red). */
export class SinDatos extends Error {}

const num = (s: string) => Number(s.replace(/[$,\s]/g, ""));
/** Mínimo o máximo del día: si viene vacío o raro, no se usa. */
const lim = (x: number) => (Number.isFinite(x) && x > 0 ? x : undefined);
const enRango = (p: Punto, desde: string, hasta: string) => p.fecha >= desde && p.fecha <= hasta && Number.isFinite(p.cierre) && p.cierre > 0;

export async function vanguard(red: Red, portId: string, desde: string, hasta: string): Promise<Bruto> {
  const query = `query { funds(portIds:["${portId}"]) { pricingDetails { navPrices(startDate:"${desde}", endDate:"${hasta}", limit:0) { items { price asOfDate currencyCode } } } } }`;
  const r = await red.json("https://www.vanguard.co.uk/gpx/graphql", {
    method: "POST",
    headers: { "content-type": "application/json", "x-consumer-id": "uk0" },
    body: JSON.stringify({ query }),
  });
  const items: { price: number; asOfDate: string; currencyCode: string }[] = r?.data?.funds?.[0]?.pricingDetails?.navPrices?.items ?? [];
  if (!items.length) throw new SinDatos("Vanguard no devuelve precios");
  return { divisa: items[0].currencyCode, puntos: items.map((i) => ({ fecha: i.asOfDate, cierre: i.price })).filter((p) => enRango(p, desde, hasta)) };
}

export async function bme(red: Red, isin: string, desde: string, hasta: string): Promise<Bruto> {
  const r = await red.json(
    `https://apiweb.bolsasymercados.es/Market/v1/EQ/HistoricalSharesPrices?type=V&isin=${isin}&from=${compacta(desde)}&to=${compacta(hasta)}&page=0&pageSize=0`,
  );
  const data: { date: string; close: number; high: number; low: number }[] = r?.data ?? [];
  if (!data.length) throw new SinDatos("BME no tiene datos de ese ISIN");
  const puntos = data.map((d) => ({ fecha: `${d.date.slice(0, 4)}-${d.date.slice(4, 6)}-${d.date.slice(6, 8)}`, cierre: d.close, min: lim(d.low), max: lim(d.high) }));
  return { divisa: "EUR", puntos: puntos.filter((p) => enRango(p, desde, hasta)) };
}

/** Euronext da como mucho unos 2 años; CSV con «;» y fechas dd/mm/aaaa. */
export async function euronext(red: Red, isin: string, mic: string, desde: string, hasta: string): Promise<Bruto> {
  const t = await red.texto(
    `https://live.euronext.com/en/ajax/AwlHistoricalPrice/getFullDownloadAjax/${isin}-${mic}?format=csv&decimal_separator=.&date_form=d%2Fm%2FY&op=&adjusted=N&base100=&startdate=${desde}&enddate=${hasta}`,
  );
  const lineas = t.split(/\r?\n/);
  const i = lineas.findIndex((l) => l.startsWith("Date;"));
  if (i < 0) throw new Error("Euronext no devuelve la tabla");
  const cab = lineas[i].split(";").map((c) => c.replaceAll('"', ""));
  const [ci, hi, li] = [cab.indexOf("Close"), cab.indexOf("High"), cab.indexOf("Low")];
  const puntos: Punto[] = [];
  for (const l of lineas.slice(i + 1)) {
    const c = l.split(";");
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(c[0] ?? "");
    if (!m) continue;
    puntos.push({ fecha: `${m[3]}-${m[2]}-${m[1]}`, cierre: Number(c[ci]), min: lim(Number(c[li])), max: lim(Number(c[hi])) });
  }
  if (!puntos.length) throw new SinDatos("Euronext no tiene datos de ese ISIN");
  return { divisa: "EUR", puntos: puntos.filter((p) => enRango(p, desde, hasta)).sort((a, b) => a.fecha.localeCompare(b.fecha)) };
}

/** Plazo de las fuentes rápidas (Nasdaq y Yahoo): si tardan más, no van a responder; Morningstar, más lenta, tiene el general de 8 s. */
export const PLAZO_RAPIDAS_MS = 4_000;

/** Nasdaq devuelve 0 filas con tramos cortos: se piden al menos 60 días. Viene ajustado por desdoblamientos. */
export async function nasdaq(red: Red, ticker: string, clase: "stocks" | "etf", desde: string, hasta: string): Promise<Bruto> {
  const ini = new Date(Math.min(Date.parse(desde), Date.parse(hasta) - 60 * 86400_000));
  const r = await red.json(
    `https://api.nasdaq.com/api/quote/${encodeURIComponent(ticker)}/historical?assetclass=${clase}&fromdate=${iso(ini)}&limit=9999&todate=${hasta}`,
    { headers: { Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/" } },
    PLAZO_RAPIDAS_MS,
  );
  const rows: { date: string; close: string; high: string; low: string }[] = r?.data?.tradesTable?.rows ?? [];
  if (!rows.length) throw new SinDatos("Nasdaq no tiene datos de ese valor");
  const puntos = rows.map((x) => {
    const [m, d, y] = x.date.split("/");
    return { fecha: `${y}-${m}-${d}`, cierre: num(x.close), min: lim(num(x.low)), max: lim(num(x.high)) };
  });
  return { divisa: "USD", puntos: puntos.filter((p) => enRango(p, desde, hasta)).sort((a, b) => a.fecha.localeCompare(b.fecha)) };
}

export interface FichaMs {
  secId: string;
  universo: string;
  ticker: string | null;
  bolsa: string | null; // ExchangeId, p. ej. EX$$$$XETR
  nombre: string;
  isin: string;
  /** Sector de una acción (Global Stock Sector, en castellano). */
  sector?: string | null;
}

/** Buscador de Morningstar: por ISIN o por nombre, en un universo (FOESP$$ALL fondos, ETALL$$ALL ETF/ETC, E0WWE$$ALL acciones). */
export async function morningstarBuscar(red: Red, termino: string, universo: string): Promise<FichaMs[]> {
  const r = await red.json(
    `${MS}/${MS_CLAVE}/security/screener?page=1&pageSize=20&outputType=json&version=1&languageId=es-ES&currencyId=EUR&universeIds=${encodeURIComponent(universo)}&securityDataPoints=SecId%7CName%7CIsin%7CUniverse%7CExchangeId%7CTicker%7CSectorName&term=${encodeURIComponent(termino)}`,
  );
  return (r?.rows ?? []).map((x: any) => ({ secId: x.SecId, universo: x.Universe ?? universo, ticker: x.Ticker ?? null, bolsa: x.ExchangeId ?? null, nombre: x.Name, isin: x.Isin, sector: x.SectorName ?? null }));
}

/** Serie de Morningstar en euros. `fondo` decide el formato del identificador. */
export async function morningstar(red: Red, f: FichaMs, fondo: boolean, desde: string, hasta: string): Promise<Bruto> {
  const id = `${f.secId}]${fondo ? 2 : 3}]0]${f.universo}`;
  const r = await red.json(
    `${MS}/timeseries_price/${MS_CLAVE}?id=${encodeURIComponent(id)}&idtype=Morningstar&currencyId=EUR&frequency=daily&startDate=${desde}&endDate=${hasta}&outputType=JSON&decPlaces=6`,
  );
  const h: { EndDate: string; Value: string }[] = r?.TimeSeries?.Security?.[0]?.HistoryDetail ?? [];
  if (!h.length) throw new SinDatos("Morningstar no devuelve precios");
  return { divisa: "EUR", puntos: h.map((x) => ({ fecha: x.EndDate, cierre: Number(x.Value) })).filter((p) => enRango(p, desde, hasta)) };
}

/** Clave pública con la que Morningstar sirve la ficha completa (la de los precios devuelve una lista vacía). */
const MS_CLAVE_FICHA = "klr5zyak8x";

/** Lo que se usa de la ficha de un fondo: % por clase y % por país dentro de cada parte. */
export interface CarteraMs {
  fecha: string | null;
  nombre: string | null;
  divisa: string | null;
  /** % del fondo; null si Morningstar no da reparto. */
  clases: { rv: number; rf: number; liquidez: number; otros: number } | null;
  /** % dentro de la renta variable y de la renta fija (cada lista suma lo que Morningstar clasifica). */
  paises: { rv: [string, number][]; rf: [string, number][] };
  srri: number | null;
  sri: number | null;
  /** Gastos corrientes (TER) y comisión de gestión, en % anual. */
  gastos: number | null;
  gestion: number | null;
  /** % de la renta variable en cada sector (nombre en castellano). */
  sectores?: [string, number][];
  /** % del fondo en cada moneda, de los bonos de sus mayores posiciones (Morningstar solo publica las 10 primeras). */
  bonos?: [string, number][];
  /** Día en que se pidió la ficha (aaaa-mm-dd). */
  consultado?: string;
}

/** Sectores de Morningstar (Global Stock Sector). */
const SECTORES: Record<string, string> = {
  "101": "Materiales básicos",
  "102": "Consumo cíclico",
  "103": "Servicios financieros",
  "104": "Inmobiliario",
  "205": "Consumo defensivo",
  "206": "Salud",
  "207": "Servicios públicos",
  "308": "Comunicaciones",
  "309": "Energía",
  "310": "Industria",
  "311": "Tecnología",
};

const dia10 = (s: unknown) => (typeof s === "string" && s.length >= 10 ? s.slice(0, 10) : null);
const nums = (bv: { Type: string; Value: number }[] = []) => bv.filter((v) => Number.isFinite(v.Value) && v.Value !== 0);

export async function morningstarCartera(red: Red, secId: string): Promise<CarteraMs> {
  const r = await red.json(
    `${MS}/${MS_CLAVE_FICHA}/security_details/${encodeURIComponent(secId)}?viewId=MFsnapshot&idtype=msid&responseViewFormat=json&languageId=es-ES&currencyId=EUR`,
  );
  const x = r?.[0];
  if (!x) throw new SinDatos("Morningstar no tiene la ficha de ese producto");
  const p = x.Portfolios?.[0];
  const aa = p?.AssetAllocations?.find((a: any) => a.Type === "MorningStarDefault" && a.SalePosition === "N");
  let clases: CarteraMs["clases"] = null;
  const bv = nums(aa?.BreakdownValues);
  if (bv.reduce((s, v) => s + v.Value, 0) >= 1) {
    clases = { rv: 0, rf: 0, liquidez: 0, otros: 0 };
    for (const v of bv) clases[v.Type === "1" ? "rv" : v.Type === "3" ? "rf" : v.Type === "7" ? "liquidez" : "otros"] += v.Value;
  }
  const parte = (t: string): [string, number][] =>
    nums(p?.CountryExposure?.find((c: any) => c.Type === t && c.SalePosition === "N")?.BreakdownValues)
      .filter((v) => v.Value > 0)
      .map((v) => [v.Type, v.Value]);
  const sectores: [string, number][] = nums(p?.GlobalStockSectorBreakdown?.find((c: any) => c.SalePosition === "N")?.BreakdownValues)
    .filter((v) => v.Value > 0 && SECTORES[v.Type])
    .map((v) => [SECTORES[v.Type], v.Value]);
  const bonos = new Map<string, number>();
  for (const h of Array.isArray(p?.PortfolioHoldings) ? p.PortfolioHoldings : []) {
    const moneda = h?.LocalCurrencyCode ?? h?.CurrencyId;
    // solo bonos (B, BT, TP…): ni acciones (E), ni derivados, ni liquidez
    if (typeof moneda === "string" && /^(B|BT|TP|BD|BC)$/.test(h.DetailHoldingTypeId) && Number(h.Weighting) > 0) bonos.set(moneda, (bonos.get(moneda) ?? 0) + Number(h.Weighting));
  }
  const rango = (o: any) => (Number.isFinite(o?.Rank) ? Number(o.Rank) : null);
  const num = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    fecha: dia10(p?.Date),
    nombre: typeof x.Name === "string" ? x.Name : null,
    divisa: x.Currency?.Id ?? null,
    clases,
    paises: { rv: parte("Equity"), rf: parte("Bond") },
    srri: rango(x.CollectedSRRI) ?? rango(x.CalculatedSRRI),
    sri: Number.isFinite(x.KID?.SRI) ? Number(x.KID.SRI) : null,
    gastos: num(x.OngoingCharge) ?? num(x.TotalExpenseRatio),
    gestion: num(x.ManagementFee),
    sectores,
    bonos: [...bonos],
  };
}

/** Yahoo da el cierre ajustado por desdoblamientos: se deshace con los desdoblamientos que trae. Peniques (GBp) a libras. */
export async function yahoo(red: Red, simbolo: string, desde: string, hasta: string): Promise<Bruto> {
  const p1 = Date.parse(desde) / 1000 - 86400;
  // hasta hoy: Yahoo ajusta por todos los desdoblamientos hasta hoy, y solo los trae si caen en lo pedido
  const p2 = Math.floor(Date.now() / 1000) + 86400;
  const r = await red.json(`https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(simbolo)}?period1=${p1}&period2=${p2}&interval=1d&events=split`, {}, PLAZO_RAPIDAS_MS);
  const x = r?.chart?.result?.[0];
  if (!x?.timestamp?.length) throw new SinDatos("Yahoo no tiene datos de ese símbolo");
  const q = x.indicators.quote[0];
  const off = (x.meta.gmtoffset ?? 0) as number;
  const splits: { date: number; numerator: number; denominator: number }[] = Object.values(x.events?.splits ?? {});
  let divisa: string = x.meta.currency ?? "EUR";
  let escala = 1;
  if (divisa === "GBp" || divisa === "GBX") [divisa, escala] = ["GBP", 0.01];
  if (divisa === "ZAc") [divisa, escala] = ["ZAR", 0.01];
  const puntos: Punto[] = [];
  x.timestamp.forEach((t: number, i: number) => {
    if (q.close[i] == null) return;
    // el cierre de antes de un desdoblamiento viene dividido por él: se multiplica para volver al precio de entonces
    const f = splits.filter((s) => s.date > t).reduce((a, s) => a * (s.numerator / s.denominator), 1) * escala;
    puntos.push({ fecha: iso(new Date((t + off) * 1000)), cierre: r4(q.close[i] * f), min: q.low[i] == null ? undefined : r4(q.low[i] * f), max: q.high[i] == null ? undefined : r4(q.high[i] * f) });
  });
  return { divisa, puntos: puntos.filter((p) => enRango(p, desde, hasta)), desdoblamientos: splits.map((s) => iso(new Date((s.date + off) * 1000))) };
}

/** Boursorama: los últimos `n` días, con el día como número de días desde 1970. Solo responde bien a ciertos `n`. */
export async function boursorama(red: Red, simbolo: string, divisa: string, desde: string, hasta: string, hoy: string): Promise<Bruto> {
  const dias = Math.ceil((Date.parse(hoy) - Date.parse(desde)) / 86400_000) + 5;
  const n = [30, 90, 180, 365, 730, 1825].find((x) => x >= dias) ?? 1825;
  const r = await red.json(`https://www.boursorama.com/bourse/action/graph/ws/GetTicksEOD?symbol=${encodeURIComponent(simbolo)}&length=${n}&period=1&guid=`, {
    headers: { "X-Requested-With": "XMLHttpRequest" },
  });
  const tab: { d: number; c: number; h: number; l: number }[] = (r?.d?.QuoteTab ?? []).filter((t: { d: number }) => t.d > 0);
  if (!tab.length) throw new SinDatos("Boursorama no tiene datos de ese símbolo");
  const puntos = tab.map((t) => ({ fecha: iso(new Date(t.d * 86400_000)), cierre: t.c, min: lim(t.l), max: lim(t.h) }));
  return { divisa, puntos: puntos.filter((p) => enRango(p, desde, hasta)) };
}

/** Tipos de cambio de referencia del BCE: unidades de `divisa` por 1 euro. */
export async function bce(red: Red, divisa: string, desde: string, hasta: string): Promise<Map<string, number>> {
  const t = await red.texto(`https://data-api.ecb.europa.eu/service/data/EXR/D.${divisa}.EUR.SP00.A?startPeriod=${desde}&endPeriod=${hasta}&format=csvdata`);
  const [cab, ...filas] = t.trim().split(/\r?\n/);
  const cols = cab.split(",");
  const [fi, vi] = [cols.indexOf("TIME_PERIOD"), cols.indexOf("OBS_VALUE")];
  const out = new Map<string, number>();
  for (const f of filas) {
    const c = f.split(",");
    if (c[vi]) out.set(c[fi], Number(c[vi]));
  }
  if (!out.size) throw new SinDatos(`El BCE no tiene el cambio de ${divisa}`);
  return out;
}
