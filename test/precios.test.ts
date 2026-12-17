// Precios de mercado sin red: las fuentes responden con textos de la forma de los reales.
import { describe, expect, it } from "vitest";
import { Red, type Fetch } from "../src/precios/red.js";
import * as F from "../src/precios/fuentes.js";
import { Cache, cerradoHasta } from "../src/precios/cache.js";
import { Precios, comprobar } from "../src/precios/index.js";
import { evaluarDecisiones, historia, valorHistorico } from "../src/historia.js";
import { cartera, excel, llamar } from "./ayuda.js";
import { ejecutarV2 } from "../src/tools-v2.js";

const responder = (cuerpo: (url: string) => string | null): Fetch => async (url) => {
  const t = cuerpo(url);
  return new Response(t ?? "", { status: t === null ? 404 : 200 });
};
const red = (cuerpo: string) => new Red(responder(() => cuerpo));

describe("lectores de las fuentes", () => {
  it("Vanguard: valores liquidativos, ordenados al guardarse", async () => {
    const b = await F.vanguard(
      red(JSON.stringify({ data: { funds: [{ pricingDetails: { navPrices: { items: [{ price: 42.56, asOfDate: "2026-12-14", currencyCode: "EUR" }, { price: 42.1, asOfDate: "2026-12-11", currencyCode: "EUR" }] } } }] } })),
      "9922",
      "2026-12-01",
      "2026-12-14",
    );
    expect(b.divisa).toBe("EUR");
    const c = new Cache();
    const e = await c.tramo("v", "2026-12-01", "2026-12-14", Date.now(), async () => b);
    expect(e.puntos.map((p) => p.fecha)).toEqual(["2026-12-11", "2026-12-14"]);
  });

  it("BME: cierre, mínimo y máximo con fechas aaaammdd", async () => {
    const b = await F.bme(red(JSON.stringify({ data: [{ date: "20261201", close: 10.946, high: 11.05, low: 10.88 }] })), "ES0113900J37", "2026-12-01", "2026-12-05");
    expect(b.puntos).toEqual([{ fecha: "2026-12-01", cierre: 10.946, min: 10.88, max: 11.05 }]);
  });

  it("Euronext: CSV con «;» y fechas dd/mm/aaaa", async () => {
    const csv = '"Historical Data"\n"From 2026-12-01 to 2026-12-05"\nFR0000120073\nDate;Open;High;Low;Last;Close;"Number of Shares"\n04/12/2026;196.00;196.20;194.26;194.26;194.26;1157581\n01/12/2026;192.20;193.38;190.70;192.04;192.04;856306\n';
    const b = await F.euronext(red(csv), "FR0000120073", "XPAR", "2026-12-01", "2026-12-05");
    const ps = [...b.puntos].sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
    expect(ps[0]).toMatchObject({ fecha: "2026-12-01", cierre: 192.04 });
    expect(ps[1]).toMatchObject({ fecha: "2026-12-04", cierre: 194.26, min: 194.26, max: 196.2 });
  });

  it("Morningstar: serie en euros", async () => {
    const b = await F.morningstar(
      red('{ "TimeSeries": { "Security": [ { "HistoryDetail": [ {"EndDate": "2026-10-28", "Value": "83.243" }, {"EndDate": "2026-10-29", "Value": "82.8147" } ] } ] }}'),
      { secId: "F0GBR04G0F", universo: "FOESP$$ALL", ticker: null, bolsa: null, nombre: "", isin: "IE0032620787" },
      true,
      "2026-10-28",
      "2026-10-29",
    );
    expect(b.puntos.map((p) => p.cierre)).toEqual([83.243, 82.8147]);
  });

  it("Yahoo: deshace los desdoblamientos y pasa peniques a libras", async () => {
    const t1 = Date.parse("2024-06-03T13:30:00Z") / 1000;
    const t2 = Date.parse("2024-06-12T13:30:00Z") / 1000;
    const usd = JSON.stringify({
      chart: { result: [{ meta: { currency: "USD", gmtoffset: -14400 }, timestamp: [t1, t2], events: { splits: { a: { date: Date.parse("2024-06-10T13:30:00Z") / 1000, numerator: 10, denominator: 1 } } }, indicators: { quote: [{ close: [115.000001, 125], low: [114, 124], high: [116, 126] }] } }] },
    });
    const b = await F.yahoo(red(usd), "NVDA", "2024-06-01", "2024-06-30");
    expect(b.puntos.map((p) => [p.fecha, p.cierre])).toEqual([
      ["2024-06-03", 1150],
      ["2024-06-12", 125],
    ]);
    expect(b.desdoblamientos).toEqual(["2024-06-10"]);
    const gbp = JSON.stringify({ chart: { result: [{ meta: { currency: "GBp", gmtoffset: 0 }, timestamp: [t1], indicators: { quote: [{ close: [5091], low: [5073], high: [5148] }] } }] } });
    const l = await F.yahoo(red(gbp), "ULVR.L", "2024-06-01", "2024-06-30");
    expect(l.divisa).toBe("GBP");
    expect(l.puntos[0].cierre).toBe(50.91);
  });

  it("Boursorama: días desde 1970", async () => {
    const b = await F.boursorama(red(JSON.stringify({ d: { QuoteTab: [{ d: 20773, o: 80.78, h: 80.78, l: 78.4, c: 79.89 }] } })), "1zVVSM", "EUR", "2026-01-01", "2026-12-31", "2026-12-15");
    expect(b.puntos).toEqual([{ fecha: "2026-11-16", cierre: 79.89, min: 78.4, max: 80.78 }]);
  });

  it("BCE: unidades de la divisa por euro", async () => {
    const csv = 'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE,TITLE\nEXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-10-28,1.1133,"ECB reference exchange rate, US dollar/Euro"\n';
    const m = await F.bce(red(csv), "USD", "2026-10-28", "2026-10-28");
    expect(m.get("2026-10-28")).toBe(1.1133);
  });

  it("una respuesta vacía es un error, para pasar a la fuente siguiente", async () => {
    await expect(F.bme(red(JSON.stringify({ data: [] })), "ES0000000000", "2026-12-01", "2026-12-05")).rejects.toThrow();
  });
});

describe("caché", () => {
  const b = (fechas: string[]): F.Bruto => ({ divisa: "EUR", puntos: fechas.map((fecha) => ({ fecha, cierre: 1 })) });

  it("pide solo lo que falta, por delante y por detrás", async () => {
    const c = new Cache();
    const pedidos: string[] = [];
    const pedir = async (d: string, h: string) => (pedidos.push(`${d}..${h}`), b([d, h]));
    const t0 = Date.parse("2026-06-01T12:00:00Z");
    await c.tramo("k", "2026-03-01", "2026-04-30", t0, pedir);
    await c.tramo("k", "2026-02-01", "2026-04-30", t0, pedir);
    expect(pedidos).toEqual(["2026-03-01..2026-04-30", "2026-02-01..2026-02-28"]);
  });

  it("un trozo que cae en fin de semana (la fuente da error) no tira la serie", async () => {
    const c = new Cache();
    const t0 = Date.parse("2026-06-01T12:00:00Z");
    await c.tramo("k", "2026-03-02", "2026-04-30", t0, async () => b(["2026-03-02", "2026-04-30"]));
    const e = await c.tramo("k", "2026-02-28", "2026-04-30", t0, async () => {
      throw new Error("sin datos");
    });
    expect(e.puntos).toHaveLength(2);
  });

  it("lo de los últimos 5 días antes de pedirlo caduca a las 12 horas", () => {
    const pedido = Date.parse("2026-06-10T12:00:00Z");
    const e = { divisa: "EUR", puntos: [], desde: "2026-01-01", hasta: "2026-06-09", pedido };
    expect(cerradoHasta(e, pedido + 3600_000)).toBe("2026-06-09");
    expect(cerradoHasta(e, pedido + 13 * 3600_000)).toBe("2026-06-05");
  });

  const t = (s: string) => Date.parse(s);
  const entrada = (ultimo: string, hasta: string, pedido: string) => ({ ...b(["2026-12-01", ultimo]), desde: "2026-12-01", hasta, pedido: t(pedido) });

  it("si falta solo el precio de ayer, se vuelve a pedir a la hora", async () => {
    const c = new Cache();
    await c.tramo("k", "2026-12-01", "2026-12-16", t("2026-12-16T23:35:00Z"), async () => b(["2026-12-01", "2026-12-15"]));
    const e = await c.tramo("k", "2026-12-01", "2026-12-16", t("2026-12-17T01:40:00Z"), async () => b(["2026-12-15", "2026-12-16"]));
    expect(e.puntos.at(-1)!.fecha).toBe("2026-12-16");
  });

  it("no se vuelve a pedir cada hora si no falta nada, si lo que falta es el precio de hoy o si falta más de un día", () => {
    const pide = (e: ReturnType<typeof entrada>, ahora: string) => cerradoHasta(e, t(ahora)) < e.hasta;
    expect(pide(entrada("2026-12-16", "2026-12-16", "2026-12-16T23:35:00Z"), "2026-12-17T01:40:00Z")).toBe(false);
    expect(pide(entrada("2026-12-15", "2026-12-16", "2026-12-16T10:00:00Z"), "2026-12-16T12:00:00Z")).toBe(false);
    // domingo: el último laborable es el viernes, que está
    expect(pide(entrada("2026-12-11", "2026-12-13", "2026-12-14T08:00:00Z"), "2026-12-14T10:00:00Z")).toBe(false);
    // faltan el 15 y el 16
    expect(pide(entrada("2026-12-14", "2026-12-16", "2026-12-17T01:00:00Z"), "2026-12-17T03:00:00Z")).toBe(false);
    // han pasado más de 36 h desde que acabó el 16-12
    expect(pide(entrada("2026-12-15", "2026-12-16", "2026-12-18T11:00:00Z"), "2026-12-18T13:00:00Z")).toBe(false);
    // y el caso que sí: falta el 16-12 y es el 17 de madrugada
    expect(pide(entrada("2026-12-15", "2026-12-16", "2026-12-16T23:35:00Z"), "2026-12-17T01:40:00Z")).toBe(true);
  });
});

describe("comprobación con las operaciones", () => {
  it("un fondo cuadra al 0,05 % o al céntimo; un cotizado, dentro del mínimo y el máximo", () => {
    const ops = [{ fecha: "2026-01-05", precio: 10, divisa: "EUR" }];
    expect(comprobar([{ fecha: "2026-01-05", eur: 10.004 }], ops, true).ok).toBe(true);
    expect(comprobar([{ fecha: "2026-01-05", eur: 10.1 }], ops, true).ok).toBe(false);
    expect(comprobar([{ fecha: "2026-01-05", eur: 10.3, min: 9.9, max: 10.4 }], ops, false).cuadran).toBe(1);
  });
});

// --- Cartera inventada con dos fondos del catálogo y precios conocidos (Morningstar simulado) ---
const A = "IE00BYX5NX33";
const B = "FR0010149120";
const habiles = (d: string, h: string) => {
  const out: string[] = [];
  for (let t = Date.parse(d); t <= Date.parse(h); t += 86400_000) {
    const x = new Date(t);
    if (x.getUTCDay() % 6) out.push(x.toISOString().slice(0, 10));
  }
  return out;
};
/** A vale 10 hasta el 31-01 y 12 después; B vale 20 hasta el 28-02 y 18 después. */
const precio = (isin: string, f: string) => (isin === A ? (f <= "2026-01-31" ? 10 : 12) : f <= "2026-02-28" ? 20 : 18);
const morningstarFalso = responder((url) => {
  const u = new URL(url);
  if (u.pathname.includes("/screener")) {
    const isin = u.searchParams.get("term")!;
    return JSON.stringify({ rows: [{ SecId: `MS${isin}`, Name: isin, Isin: isin, Universe: "FOESP$$ALL" }] });
  }
  if (u.pathname.includes("timeseries_price")) {
    const isin = u.searchParams.get("id")!.split("]")[0].slice(2);
    const fechas = habiles(u.searchParams.get("startDate")!, u.searchParams.get("endDate")!);
    return JSON.stringify({ TimeSeries: { Security: [{ HistoryDetail: fechas.map((f) => ({ EndDate: f, Value: String(precio(isin, f)) })) }] } });
  }
  return null;
});
const precios = () => new Precios({ fetch: morningstarFalso, ahora: () => Date.parse("2026-06-01T12:00:00Z") });

const filas = [
  ["2026-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 3000, 0, 0],
  ["2026-01-05", "Compra", A, "Fondo A", 100, 10, "EUR", 1000, 0, 0],
  ["2026-01-05", "Compra", B, "Fondo B", 50, 20, "EUR", 1000, 0, 0],
  ["2026-02-07", "Ingreso", "", "Aportación en sábado", "", "", "EUR", 500, 0, 0],
  ["2026-03-02", "Traspaso salida", A, "Fondo A", 50, 12, "EUR", 600, 0, 0],
  ["2026-03-04", "Traspaso entrada", B, "Fondo B", 600 / 18, 18, "EUR", 600, 0, 0],
  ["2026-03-31", "Compra", A, "Fondo A", 10, 12, "EUR", 120, 0, 0],
];

describe("evolución del valor (get_value_history)", () => {
  it("con solo_resumen da una cifra, y con hasta, la de ese día", async () => {
    const c = cartera(excel(filas));
    const ctx = { cartera: () => c, precios: precios(), espacio: null };
    const todo = (await ejecutarV2(ctx, "get_value_history", { desde: "2026-01-02", hasta: "2026-03-31" })).datos as any;
    expect(todo.frecuencia).toBe("semanal"); // 64 días hábiles: más de 60
    const r = (await ejecutarV2(ctx, "get_value_history", { hasta: "2026-03-04", solo_resumen: true })).datos as any;
    expect(r.puntos).toBeUndefined();
    expect(r.eventos).toBeUndefined();
    const h = await historia(c, precios(), c.primera, "2026-03-04");
    expect(r.resumen.valor_final_eur).toBe(h.diarios.at(-1)!.valor_eur);
  });

  it("cuadra con get_performance, y una aportación no mueve el índice", async () => {
    const c = cartera(excel(filas));
    const h = await historia(c, precios(), "2026-01-02", "2026-03-31");
    const v = valorHistorico(c, h);
    const perf = llamar(c, "get_performance").datos;
    const ult = h.diarios[h.diarios.length - 1];
    // el 31-03 el mercado da el mismo precio que la última operación de cada fondo
    expect(ult.valor_eur).toBe(perf.patrimonio_final_eur);
    expect(ult.ganancia_eur).toBe(perf.ganancia_eur);
    expect(v.resumen!.valor_inicial_eur).toBe(0);
    const dia = (f: string) => h.diarios.find((d) => d.fecha === f)!;
    // la aportación del sábado 07-02 entra el lunes 09-02 sin mover el índice
    expect(dia("2026-02-09").aportado_neto_eur).toBe(3500);
    expect(dia("2026-02-09").indice_twr).toBe(dia("2026-02-06").indice_twr);
    // A pasa de 10 a 12 el 02-02: 100 participaciones ganan 200 € sobre 3000 €
    expect(dia("2026-02-02").ganancia_eur).toBe(200);
  });

  it("con el traspaso en camino, su valor cuenta como «en curso»", async () => {
    const c = cartera(excel(filas));
    const h = await historia(c, precios(), "2026-03-02", "2026-03-05");
    const dia = (f: string) => h.diarios.find((d) => d.fecha === f)!;
    expect(dia("2026-03-03").traspasos_en_curso_eur).toBe(600);
    expect(dia("2026-03-05").traspasos_en_curso_eur).toBe(0);
  });

  it("da el cambio desde la fecha de los datos, igual que get_positions en esa fecha", async () => {
    const c = cartera(excel([
      ["2026-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 1000, 0, 0],
      ["2026-01-05", "Compra", B, "Fondo B", 50, 20, "EUR", 1000, 0, 0],
    ]));
    const ctx = { cartera: () => c, precios: precios(), espacio: null };
    const r = (await ejecutarV2(ctx, "get_value_history", { hasta: "2026-03-31", solo_resumen: true })).datos as any;
    expect(r.resumen.valor_final_eur).toBe(900);
    expect(r.resumen.a_fecha_de_los_datos.valor_eur).toBe(llamar(c, "get_positions").datos.totales.patrimonio_eur);
    expect(r.resumen.a_fecha_de_los_datos).toMatchObject({ fecha: "2026-01-05", valor_eur: 1000, flujos_desde_esa_fecha_eur: 0, cambio_hasta_el_final_eur: -100, cambio_hasta_el_final_pct: -10 });
    const antes = (await ejecutarV2(ctx, "get_value_history", { hasta: "2026-01-05", solo_resumen: true })).datos as any;
    expect(antes.resumen.a_fecha_de_los_datos).toBeUndefined();
  });

  it("el cambio desde la fecha de los datos no cuenta un traspaso que se va después", async () => {
    const c = cartera(excel([
      ["2026-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 2000, 0, 0],
      ["2026-01-05", "Compra", B, "Fondo B", 50, 20, "EUR", 1000, 0, 0],
      ["2026-01-05", "Compra", A, "Fondo A", 100, 10, "EUR", 1000, 0, 0],
      ["2026-01-10", "Traspaso salida", A, "Fondo A", 100, 10, "EUR", 1000, 0, 0],
    ]));
    const h = await historia(c, precios(), c.primera, "2026-03-31");
    // en la fecha de los datos el traspaso está en curso (1000 €); a los 31 días se da por ido a otra entidad
    expect(h.aFechaDeLosDatos).toMatchObject({ valor_eur: 2000, flujos_desde_esa_fecha_eur: -1000, cambio_hasta_el_final_eur: -100 });
  });

  it("desglosa la ganancia del periodo y la cuenta escrita cuadra", async () => {
    const c = cartera(excel([
      ["2026-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 3000, 0, 0],
      ["2026-01-05", "Compra", A, "Fondo A", 100, 10, "EUR", 1000, 0, 0],
      ["2026-02-10", "Retirada", "", "Retirada", "", "", "EUR", 500, 0, 0],
      ["2026-03-02", "Venta", A, "Fondo A", 50, 12, "EUR", 600, 0, 19],
    ]));
    const h = await historia(c, precios(), "2026-01-02", "2026-03-31");
    const r = valorHistorico(c, h).resumen!;
    expect(r).toMatchObject({ aportaciones_eur: 3000, retiradas_eur: 500, retenciones_eur: 19, ganancia_en_el_periodo_eur: 200 });
    const cuenta = r.valor_final_eur - r.valor_inicial_eur - r.aportaciones_eur + r.retiradas_eur + r.retenciones_eur;
    expect(Math.round(cuenta * 100) / 100).toBe(r.ganancia_en_el_periodo_eur);
    expect(Math.abs(r.ganancia_en_el_periodo_eur! - h.diarios.at(-1)!.ganancia_eur)).toBeLessThanOrEqual(0.02);
    expect(r.explicacion).toBe(`${r.valor_final_eur.toLocaleString("de-DE", { minimumFractionDigits: 2 })} (valor final) − 0,00 (valor inicial, al cierre del 01-01-2026) − 3.000,00 (aportado) + 500,00 (retirado) + 19,00 (retenciones) = 200,00`);
  });

  it("dice la fecha real de los precios y avisa si un producto va por detrás", async () => {
    const C = "LU0996182563";
    // B no tiene aún el precio del 31-03; C, vendido en febrero, se quedó en enero y no cuenta
    const f = responder((url) => {
      const u = new URL(url);
      if (!u.pathname.includes("timeseries_price")) return morningstarFalso(url) as any;
      const isin = u.searchParams.get("id")!.split("]")[0].slice(2);
      const tope = isin === B ? "2026-03-30" : isin === C ? "2026-01-30" : "2026-12-31";
      const fechas = habiles(u.searchParams.get("startDate")!, u.searchParams.get("endDate")!).filter((x) => x <= tope);
      return JSON.stringify({ TimeSeries: { Security: [{ HistoryDetail: fechas.map((x) => ({ EndDate: x, Value: String(precio(isin, x)) })) }] } });
    });
    const p = new Precios({ fetch: async (url, i) => (url.includes("timeseries_price") ? f(url, i) : morningstarFalso(url, i)), ahora: () => Date.parse("2026-06-01T12:00:00Z") });
    const c = cartera(excel([
      ["2026-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 3000, 0, 0],
      ["2026-01-05", "Compra", A, "Fondo A", 100, 10, "EUR", 1000, 0, 0],
      ["2026-01-05", "Compra", B, "Fondo B", 50, 20, "EUR", 1000, 0, 0],
      ["2026-01-05", "Compra", C, "Fondo C", 10, 20, "EUR", 200, 0, 0],
      ["2026-02-02", "Venta", C, "Fondo C", 10, 20, "EUR", 200, 0, 0],
    ]));
    const r = await ejecutarV2({ cartera: () => c, precios: p, espacio: null }, "get_value_history", { hasta: "2026-03-31", solo_resumen: true });
    expect((r.datos as any).resumen.precios_a_fecha).toBe("2026-03-30");
    expect(r.avisos).toContain("Precios hasta el 31-03-2026 (1 producto) y el 30-03-2026 (Fondo B).");
  });
});

describe("decisiones (evaluate_decisions)", () => {
  it("juzga compras y traspasos con el precio de después", async () => {
    const c = cartera(excel(filas));
    const r = await evaluarDecisiones(c, precios(), { fecha_final: "2026-05-29" });
    const d = r.datos.decisiones as any[];
    const compraA = d.find((x) => x.tipo === "compra" && x.isin === A && x.fecha === "2026-01-05");
    expect(compraA).toMatchObject({ valor_final_de_esas_participaciones_eur: 1200, diferencia_pct: 20, veredicto: "a favor" });
    expect(compraA.precio_despues_pct["1m"]).toBe(20);
    const compraB = d.find((x) => x.tipo === "compra" && x.isin === B);
    expect(compraB).toMatchObject({ diferencia_pct: -10, veredicto: "en contra" });
    // 50 A (12 €) → 33,33 B (18 €): mismo valor el día del traspaso y después, porque ninguno cambia: neutro
    const t = d.find((x) => x.tipo === "traspaso");
    expect(t).toMatchObject({ diferencia_pct: 0, veredicto: "neutro" });
  });
});

describe("arreglos de la primera revisión", () => {
  it("Yahoo: un desdoblamiento posterior al tramo también se deshace", async () => {
    const t1 = Date.parse("2024-06-03T13:30:00Z") / 1000;
    const usd = JSON.stringify({
      chart: { result: [{ meta: { currency: "USD", gmtoffset: -14400 }, timestamp: [t1], events: { splits: { a: { date: Date.parse("2024-06-10T13:30:00Z") / 1000, numerator: 10, denominator: 1 } } }, indicators: { quote: [{ close: [115], low: [114], high: [116] }] } }] },
    });
    let url = "";
    const b = await F.yahoo(new Red(responder((u) => ((url = u), usd))), "NVDA", "2024-06-01", "2024-06-05");
    expect(b.puntos[0].cierre).toBe(1150);
    // se pide hasta hoy, para que Yahoo cuente los desdoblamientos de después
    expect(Number(new URL(url).searchParams.get("period2")) * 1000).toBeGreaterThan(Date.now() - 86400_000);
  });

  it("Boursorama: pide una longitud que existe y quita los días a cero", async () => {
    let url = "";
    const t = JSON.stringify({ d: { QuoteTab: [{ d: 0, c: 1, h: 1, l: 1 }, { d: 20773, o: 80, h: 81, l: 78, c: 79 }] } });
    const b = await F.boursorama(new Red(responder((u) => ((url = u), t))), "1rAI", "EUR", "2026-10-01", "2026-12-31", "2026-12-15");
    expect(new URL(url).searchParams.get("length")).toBe("90");
    expect(b.puntos).toHaveLength(1);
  });

  it("una fuente sin precio en ningún día con operación no se da por buena", () => {
    const r = comprobar([{ fecha: "2026-06-01", eur: 10 }], [{ fecha: "2026-01-01", precio: 999, divisa: "EUR" }], true);
    expect(r.ok).toBe(false);
    expect(r.detalle).toMatch(/1 operaciones caen en días sin precio/);
  });

  it("si la primera fuente empieza tarde, el principio sale de la siguiente", async () => {
    const csv = (d: string, h: string) =>
      '"Historical Data"\n"x"\nFR0000120073\nDate;Open;High;Low;Last;Close;"Number of Shares"\n' +
      habiles(d < "2026-03-02" ? "2026-03-02" : d, h).map((f) => `${f.slice(8)}/${f.slice(5, 7)}/${f.slice(0, 4)};1;101;99;100;100;1`).join("\n");
    const f = responder((url) => {
      const u = new URL(url);
      if (u.host === "live.euronext.com") return csv(u.searchParams.get("startdate")!, u.searchParams.get("enddate")!);
      if (u.host.includes("yahoo")) {
        const ts = habiles("2026-01-02", "2026-03-31").map((x) => Date.parse(x + "T16:30:00Z") / 1000);
        return JSON.stringify({ chart: { result: [{ meta: { currency: "EUR", gmtoffset: 3600 }, timestamp: ts, indicators: { quote: [{ close: ts.map(() => 100), low: ts.map(() => 99), high: ts.map(() => 101) }] } }] } });
      }
      return null;
    });
    const p = new Precios({ fetch: f, ahora: () => Date.parse("2026-06-01T12:00:00Z") });
    const s = await p.serie({ isin: "FR0000120073", clase: "accion", mercado: "XPAR", ticker: "AI" }, "2026-01-05", "2026-03-31");
    expect(s.puntos[0].fecha).toBe("2026-01-05");
    expect(s.tramos.map((t) => t.fuente)).toEqual(["Yahoo Finance", "Euronext"]);
  });

  it("decisiones: venta con su ganancia, retirada en sábado y traspaso con participaciones de antes de la hoja", async () => {
    const c = cartera(
      excel([
        ["2026-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 3000, 0, 0],
        ["2026-01-05", "Compra", A, "Fondo A", 100, 10, "EUR", 1000, 0, 0],
        ["2026-02-07", "Retirada", "", "Retirada en sábado", "", "", "EUR", 100, 0, 0],
        ["2026-02-10", "Venta", A, "Fondo A", 20, 12, "EUR", 240, 0, 0],
        ["2026-03-02", "Traspaso salida", A, "Fondo A", 160, 12, "EUR", 1920, 0, 0],
        ["2026-03-04", "Traspaso entrada", B, "Fondo B", 1920 / 18, 18, "EUR", 1920, 0, 0],
      ]),
    );
    const r = await evaluarDecisiones(c, precios(), { fecha_final: "2026-05-29" });
    const d = r.datos.decisiones as any[];
    expect(d.find((x) => x.tipo === "venta")).toMatchObject({ ganancia_de_la_venta_eur: 40, diferencia_pct: 0, veredicto: "neutro" });
    // solo la retirada (del sábado): se juzga, y dice de dónde salen los precios de la cartera
    const sola = await evaluarDecisiones(c, precios(), { tipos: ["retirada"], fecha_final: "2026-05-29" });
    expect((sola.datos.decisiones as any[])[0].veredicto).not.toBe("sin juzgar");
    expect(Object.keys(sola.precios)).toContain(A);
    // 160 salen pero solo 80 se compraron en la hoja: el resultado no se infla por eso
    expect(d.find((x) => x.tipo === "traspaso")).toMatchObject({ diferencia_pct: 0, veredicto: "neutro" });
    expect(Object.keys(r.precios)).toEqual(expect.arrayContaining([A, B]));
  });

  it("evolución: las retenciones no cambian lo aportado, y un traspaso sin llegada deja de estar en curso", async () => {
    const c = cartera(
      excel([
        ["2026-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 3000, 0, 0],
        ["2026-01-05", "Compra", A, "Fondo A", 100, 10, "EUR", 1000, 0, 0],
        ["2026-01-20", "Dividendo", A, "Fondo A", "", "", "EUR", 100, 0, 19],
        ["2026-02-02", "Traspaso salida", A, "Fondo A", 50, 12, "EUR", 600, 0, 0],
      ]),
    );
    const h = await historia(c, precios(), "2026-01-02", "2026-04-01");
    const ult = h.diarios[h.diarios.length - 1];
    // 3000 € de aportación; los 600 € del traspaso sin llegada cuentan como retirada pasado el plazo
    expect(ult.aportado_neto_eur).toBe(2400);
    expect(h.diarios.find((x) => x.fecha === "2026-01-20")!.aportado_neto_eur).toBe(3000);
    expect(ult.traspasos_en_curso_eur).toBe(0);
  });
});

describe("arreglos de la segunda revisión", () => {
  it("una compra en dólares no se juzga como si fueran euros", async () => {
    const c = cartera(
      excel([
        ["2026-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 3000, 0, 0],
        ["2026-01-05", "Compra", A, "Fondo A", 100, 10, "EUR", 1000, 0, 0],
        ["2026-01-05", "Compra", B, "Fondo B", 10, 22, "USD", 220, 0, 0],
      ]),
    );
    const r = await evaluarDecisiones(c, precios(), { tipos: ["compra"], fecha_final: "2026-05-29" });
    expect((r.datos.decisiones as any[]).map((d) => d.isin)).toEqual([A]);
  });

  it("no se empalma con una fuente que no cuadra con las operaciones", async () => {
    const f = responder((url) => {
      const u = new URL(url);
      if (u.host.includes("vanguard")) {
        const items = habiles("2026-01-02", "2026-06-30").map((x) => ({ price: 120, asOfDate: x, currencyCode: "EUR" }));
        return JSON.stringify({ data: { funds: [{ pricingDetails: { navPrices: { items } } }] } });
      }
      if (u.pathname.includes("/screener")) return JSON.stringify({ rows: [{ SecId: "MSX", Name: "X", Isin: "IE0007987708", Universe: "FOESP$$ALL" }] });
      if (u.pathname.includes("timeseries_price")) {
        const d = u.searchParams.get("startDate")!;
        const fechas = habiles(d < "2026-05-01" ? "2026-05-01" : d, u.searchParams.get("endDate")!);
        return JSON.stringify({ TimeSeries: { Security: [{ HistoryDetail: fechas.map((x) => ({ EndDate: x, Value: "100" })) }] } });
      }
      return null;
    });
    const p = new Precios({ fetch: f, ahora: () => Date.parse("2026-07-01T12:00:00Z") });
    const s = await p.serie({ isin: "IE0007987708", clase: "fondo", vanguard: "9922" }, "2026-02-02", "2026-06-30", [{ fecha: "2026-05-05", precio: 100, divisa: "EUR" }]);
    expect(s.tramos.map((t) => t.fuente)).toEqual(["Morningstar"]);
    expect(s.avisos.join(" ")).toMatch(/No hay precios de IE0007987708 antes del 2026-05-01/);
    expect(s.avisos.join(" ")).toMatch(/no cuadra/);
  });

  it("sin Yahoo no se usa Nasdaq, que viene ajustado por desdoblamientos", async () => {
    const f = responder((url) =>
      url.includes("nasdaq.com") ? JSON.stringify({ data: { tradesTable: { rows: [{ date: "05/31/2024", close: "$110.00", high: "$112", low: "$108" }] } } }) : null,
    );
    const p = new Precios({ fetch: f, ahora: () => Date.parse("2026-07-01T12:00:00Z") });
    await expect(p.serie({ isin: "US67066G1040", clase: "accion", mercado: "XNAS", ticker: "NVDA" }, "2024-05-01", "2024-05-31")).rejects.toThrow(/sin Yahoo/);
  });
});

describe("arreglos de la segunda revisión (Neón)", () => {
  const cap = { cuenta: "A", fecha: "2026-01-01", posiciones: [{ isin: "ES0113900J37", producto: "Banco Santander", participaciones: 100, precio: 10, fecha_precio: "2026-01-01", valor_eur: 1000, ganancia_previa_eur: null, participaciones_estimadas: false }], efectivo_eur: 500, total_eur: 1500 };

  it("una hoja solo de operaciones no se come el efectivo de una captura", () => {
    const c = cartera({ ...excel([["2026-02-02", "Compra", A, "Fondo A", 80, 10, "EUR", 800, 0, 0]]), capturas: [cap] });
    const p = llamar(c, "get_positions").datos;
    expect(p.efectivo_eur).toBe(500);
    expect(p.totales.patrimonio_eur).toBe(2300);
  });

  it("una retirada en dólares no se juzga", async () => {
    const c = cartera(
      excel([
        ["2026-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 3000, 0, 0],
        ["2026-01-05", "Compra", A, "Fondo A", 100, 10, "EUR", 1000, 0, 0],
        ["2026-01-15", "Retirada", "", "Retirada", "", "", "USD", 500, 0, 0],
      ]),
    );
    const r = await evaluarDecisiones(c, precios(), { tipos: ["retirada"], fecha_final: "2026-05-29" });
    expect(r.datos.decisiones).toHaveLength(0);
  });

  it("caché: un fallo de red en un tramo largo sí es un error", async () => {
    const c = new Cache();
    const t0 = Date.parse("2026-12-01T12:00:00Z");
    await c.tramo("k", "2026-04-01", "2026-06-30", t0, async () => ({ divisa: "EUR", puntos: [{ fecha: "2026-04-01", cierre: 1 }] }));
    await expect(
      c.tramo("k", "2026-04-01", "2026-10-30", t0, async () => {
        throw new Error("HTTP 500");
      }),
    ).rejects.toThrow(/500/);
  });
});

describe("arreglos de la tercera revisión", () => {
  it("caché: un trozo largo sin datos no tira la fuente, y no se vuelve a pedir", async () => {
    const c = new Cache();
    const t0 = Date.parse("2026-12-01T12:00:00Z");
    const pedidos: string[] = [];
    await c.tramo("k", "2026-03-16", "2026-05-29", t0, async () => ({ divisa: "EUR", puntos: [{ fecha: "2026-03-16", cierre: 1 }] }));
    const vacio = async (d: string, h: string) => {
      pedidos.push(`${d}..${h}`);
      throw new F.SinDatos("Euronext no tiene datos de ese ISIN");
    };
    const e = await c.tramo("k", "2026-01-05", "2026-05-29", t0, vacio);
    expect(e.puntos).toHaveLength(1);
    await c.tramo("k", "2026-01-05", "2026-05-29", t0, vacio);
    expect(pedidos).toEqual(["2026-01-05..2026-03-15"]);
  });

  it("si una fuente no enlaza con la elegida, el principio se busca en la siguiente", async () => {
    const dias = habiles("2026-01-02", "2026-03-31");
    const f = responder((url) => {
      const u = new URL(url);
      if (u.host === "live.euronext.com")
        return '"Historical Data"\n"x"\nFR0000120073\nDate;Open;High;Low;Last;Close;"Number of Shares"\n' +
          dias.filter((x) => x >= "2026-03-02").map((x) => `${x.slice(8)}/${x.slice(5, 7)}/${x.slice(0, 4)};1;101;99;100;100;1`).join("\n");
      if (u.host.includes("yahoo")) {
        const ts = dias.map((x) => Date.parse(x + "T16:30:00Z") / 1000);
        return JSON.stringify({ chart: { result: [{ meta: { currency: "EUR", gmtoffset: 3600 }, timestamp: ts, indicators: { quote: [{ close: ts.map(() => 200), low: ts.map(() => 199), high: ts.map(() => 201) }] } }] } });
      }
      if (u.host.includes("boursorama")) return JSON.stringify({ d: { QuoteTab: dias.map((x) => ({ d: Date.parse(x) / 86400_000, o: 100, h: 101, l: 99, c: 100 })) } });
      return null;
    });
    const p = new Precios({ fetch: f, ahora: () => Date.parse("2026-06-01T12:00:00Z") });
    const s = await p.serie({ isin: "FR0000120073", clase: "accion", mercado: "XPAR", ticker: "AI" }, "2026-01-05", "2026-03-31");
    expect(s.puntos[0].fecha).toBe("2026-01-05");
    expect(s.tramos.map((t) => t.fuente)).toEqual(["Boursorama", "Euronext"]);
  });
});
