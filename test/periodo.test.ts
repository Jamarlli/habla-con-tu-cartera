// get_value_history: el periodo del TWR (comparar_con y días), fechas fuera de la cartera, tamaño de la serie y plazos de las fuentes. Sin red.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CAIDA_MS, Red, type Fetch } from "../src/precios/red.js";
import { Precios } from "../src/precios/index.js";
import { recortarATamano, TOPE_CARACTERES } from "../src/historia.js";
import { EspacioCarpeta } from "../src/espacio-node.js";
import { ejecutarV2 } from "../src/tools-v2.js";
import { PLAZO_RESUMEN_MS, ejecutarValorada } from "../src/valoracion.js";
import { cartera, excel } from "./ayuda.js";

const MSCI = "IE00B4L5Y983";
const EM = "IE00BKM4GZ66"; // el ETF con que se mide «emergentes»
const A = "IE00BYX5NX33"; // fondo del catálogo

const habiles = (d: string, h: string) => {
  const out: string[] = [];
  for (let t = Date.parse(d); t <= Date.parse(h); t += 86400_000) {
    const x = new Date(t);
    if (x.getUTCDay() % 6) out.push(x.toISOString().slice(0, 10));
  }
  return out;
};
type Precio = (f: string) => number;
/** Morningstar simulado (los ISIN que no están no existen); `lentas`: Yahoo y Nasdaq no responden hasta que se corta la petición. */
const red = (precios: Record<string, Precio>, o: { ticker?: string; lentas?: string[] } = {}): Fetch => async (url, init) => {
  const u = new URL(url);
  if (o.lentas?.some((x) => u.hostname.includes(x))) {
    o.lentas.push(`pedida:${u.hostname}`);
    return new Promise((_, no) => init?.signal?.addEventListener("abort", () => no(new Error("abortada"))));
  }
  if (u.pathname.includes("/screener")) {
    const isin = u.searchParams.get("term")!;
    const rows = precios[isin] ? [{ SecId: `MS${isin}`, Name: `Producto ${isin}`, Isin: isin, Universe: u.searchParams.get("universeIds"), Ticker: o.ticker }] : [];
    return new Response(JSON.stringify({ rows }));
  }
  if (u.pathname.includes("timeseries_price")) {
    const isin = u.searchParams.get("id")!.split("]")[0].slice(2);
    const fechas = habiles(u.searchParams.get("startDate")!, u.searchParams.get("endDate")!);
    return new Response(JSON.stringify({ TimeSeries: { Security: [{ HistoryDetail: fechas.map((f) => ({ EndDate: f, Value: String(precios[isin](f)) })) }] } }));
  }
  if (u.hostname.includes("ecb.europa.eu")) return new Response("KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE\n" + fechasBce(u).join("\n"));
  return new Response("", { status: 404 });
};
const fechasBce = (u: URL) => habiles(u.searchParams.get("startPeriod")!, u.searchParams.get("endPeriod")!).map((f) => `EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,${f},1`);
const ahora = (iso: string) => () => Date.parse(iso);
const valor = async (x: object, args: Record<string, unknown>) => (await ejecutarV2(x as any, "get_value_history", args)) as any;

describe("comparar_con desde el mismo cierre que el TWR", () => {
  let dir: string;
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

  it("con una captura, el índice empieza al cierre del día de la captura, no el anterior; las fechas fuera de la cartera dan un error claro", async () => {
    dir = mkdtempSync(join(tmpdir(), "espacio-periodo-"));
    const espacio = await EspacioCarpeta.abrir(join(dir, "datos"), resolve("."));
    // MSCI: 100 hasta el 01-12 y 110 después; emergentes: 50 hasta el 28-11, 40 el 01-12 y 38 después
    const precios = new Precios({ fetch: red({ [MSCI]: (f) => (f <= "2026-12-01" ? 100 : 110), [EM]: (f) => (f < "2026-12-01" ? 50 : f === "2026-12-01" ? 40 : 38) }), ahora: ahora("2026-12-17T12:00:00Z") });
    const ctx = { cartera: () => espacio.cartera(), precios, espacio };
    await ejecutarV2(ctx as any, "load_positions", { cuenta: "BancoB", fecha: "2026-12-01", posiciones: [{ isin: MSCI, participaciones: 30, valor_eur: 3000, tipo: "etf" }] });
    const r = (await valor(ctx, { solo_resumen: true, comparar_con: "emergentes" })).datos;
    expect(r.resumen.rentabilidad_twr_pct).toBe(10);
    expect(r.resumen.dias_del_periodo).toBe(15); // del cierre del 01-12 al 16-12
    expect(r.comparacion).toMatchObject({ precio_inicial: { fecha: "2026-12-01", precio_eur: 40 }, precio_final: { fecha: "2026-12-16", precio_eur: 38 }, rentabilidad_pct: -5, diferencia_puntos: 15 });
    expect(r.comparacion.nota).toMatch(/del cierre del 01-12-2026 al 16-12-2026/);

    await expect(valor(ctx, { solo_resumen: true, desde: "2026-01-01", hasta: "2026-06-30" })).rejects.toThrow(/^La cartera empieza el 01-12-2026 \(captura\): no hay datos del periodo pedido, que acaba el 30-06-2026\.$/);
    await expect(valor(ctx, { solo_resumen: true, desde: "2026-12-25" })).rejects.toThrow(/^La fecha de inicio pedida \(25-12-2026\) es futura \(hoy es 17-12-2026\)/);
  });

  it("si el primer día la cartera ya se mueve (compra a un precio distinto del cierre), el índice empieza el cierre anterior", async () => {
    const c = cartera(
      excel([
        ["2026-01-05", "Ingreso", "", "Aportación", "", "", "EUR", 1000, 0, 0],
        ["2026-01-05", "Compra", A, "Fondo A", 100, 9.5, "EUR", 950, 0, 0],
      ]),
    );
    const precios = new Precios({ fetch: red({ [A]: (f) => (f < "2026-02-02" ? 10 : 11), [MSCI]: (f) => (f < "2026-01-05" ? 100 : 104) }), ahora: ahora("2026-06-01T10:00:00Z") });
    const r = (await valor({ cartera: () => c, precios, espacio: null }, { hasta: "2026-03-02", solo_resumen: true, comparar_con: "MSCI World" })).datos;
    // 1.000 € entran el 05-01 y al cierre valen 1.050 (50 de efectivo y 100 x 10): el TWR cuenta desde el cierre anterior, el del 02-01
    expect(r.comparacion.precio_inicial).toEqual({ fecha: "2026-01-02", precio_eur: 100 });
    // los días, como get_performance y el oráculo: del primer movimiento (05-01) al 02-03
    expect(r.resumen.dias_del_periodo).toBe(56);
  });
});

describe("días del periodo", () => {
  it("get_value_history cuenta los días como get_performance: un año natural son 365 aunque a un producto le falte el precio del 31-12, y un fin de semana cuenta", async () => {
    const c = cartera(
      excel([
        ["2025-06-02", "Ingreso", "", "Aportación", "", "", "EUR", 3000, 0, 0],
        ["2025-06-02", "Compra", A, "Fondo A", 100, 10, "EUR", 1000, 0, 0],
        ["2025-06-02", "Compra", MSCI, "ETF MSCI", 10, 100, "EUR", 1000, 0, 0],
      ]),
    );
    // el ETF no tiene precio el 31-12 (Xetra cierra)
    const base = red({ [A]: (f) => (f < "2026-07-01" ? 10 : 11), [MSCI]: () => 100 });
    const f: Fetch = async (url, init) => {
      const r = await base(url, init);
      if (!url.includes("timeseries_price") || !url.includes(MSCI)) return r;
      const j = await r.json();
      j.TimeSeries.Security[0].HistoryDetail = j.TimeSeries.Security[0].HistoryDetail.filter((h: { EndDate: string }) => !h.EndDate.endsWith("-12-31"));
      return new Response(JSON.stringify(j));
    };
    const ctx = { cartera: () => c, precios: new Precios({ fetch: f, ahora: ahora("2027-02-01T10:00:00Z") }), espacio: null };
    for (const [desde, hasta, dias] of [["2026-01-01", "2026-12-31", 365], ["2026-01-01", "2026-03-01", 60], [undefined, "2026-12-31", 577]] as const) {
      const vh = (await valor(ctx, { desde, hasta, solo_resumen: true })).datos.resumen;
      const p = ((await ejecutarValorada(ctx, "get_performance", { desde, hasta })) as any).datos;
      expect(vh.dias_del_periodo, `${desde}…${hasta}`).toBe(dias);
      expect(p.dias, `${desde}…${hasta}`).toBe(dias);
    }
    expect((await valor(ctx, { desde: "2026-01-01", hasta: "2026-12-31", solo_resumen: true })).datos.resumen.rentabilidad_twr_anual_pct).toBe(3.33);
  });
});

describe("tamaño de la serie", () => {
  it("la serie diaria larga cabe en la respuesta: sin movimientos y con los puntos más recientes, con aviso; con solo_resumen, sin esos avisos", async () => {
    const filas: unknown[][] = [["2024-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 100000, 0, 0]];
    for (const f of habiles("2024-01-03", "2025-12-31").filter((_, i) => i % 2 === 0)) filas.push([f, "Compra", A, "Fondo A", 1, 10, "EUR", 10, 0, 0]);
    const c = cartera(excel(filas));
    const x = { cartera: () => c, precios: new Precios({ fetch: red({ [A]: () => 10 }), ahora: ahora("2026-06-01T10:00:00Z") }), espacio: null };
    const r = await valor(x, { hasta: "2025-12-31", frecuencia: "diaria" });
    expect(JSON.stringify(r.datos, null, 1).length).toBeLessThanOrEqual(TOPE_CARACTERES);
    expect(r.datos.puntos.length).toBeGreaterThan(50);
    expect(r.datos.puntos.at(-1).fecha).toBe("2025-12-31");
    expect(r.datos.eventos).toBeUndefined();
    const av = r.avisos.join(" ");
    expect(av).toContain(`no van los ${filas.length} movimientos del periodo (eventos): pídelos con get_transactions`);
    const d = r.datos.puntos[0].fecha.split("-").reverse().join("-");
    expect(av).toMatch(new RegExp(`La serie tiene \\d+ puntos y no cabe entera en la respuesta: solo van los ${r.datos.puntos.length} últimos \\(desde el ${d}\\)`));
    expect(av).not.toMatch(/La serie diaria tiene|en eventos van/);
    const s = await valor(x, { hasta: "2025-12-31", solo_resumen: true });
    expect(s.avisos.join(" ")).not.toMatch(/en eventos van|La serie/);
  });

  it("si quitando los movimientos ya cabe, los puntos van todos", () => {
    const avisos: string[] = [];
    const datos = { puntos: [{ fecha: "2026-01-02" }, { fecha: "2026-01-05" }], eventos: [{ texto: "x".repeat(500) }] };
    const r = recortarATamano(datos, avisos, 200);
    expect(r).toEqual({ puntos: datos.puntos });
    expect(avisos).toEqual(["Para que la respuesta no sea demasiado larga, no van los 1 movimientos del periodo (eventos): pídelos con get_transactions."]);
    expect(recortarATamano(datos, [], 10_000)).toBe(datos);
  });
});

describe("plazos de las fuentes", () => {
  it("una acción de EE. UU. con Nasdaq y Yahoo caídos no espera a cada una 8 s: Yahoo se pregunta una vez, 4 s, y se va a Morningstar", async () => {
    const lentas = ["yahoo", "nasdaq"];
    const p = new Precios({ fetch: red({ US0378331005: () => 200 }, { ticker: "AAPL", lentas }), ahora: ahora("2026-06-01T10:00:00Z") });
    const t0 = Date.now();
    const s = await p.serie({ isin: "US0378331005", clase: "accion", mercado: "XNAS" }, "2026-03-02", "2026-03-31");
    const ms = Date.now() - t0;
    expect(s.fuente).toBe("Morningstar");
    expect(lentas.filter((x) => x.startsWith("pedida:"))).toEqual(["pedida:query2.finance.yahoo.com"]);
    expect(ms).toBeGreaterThanOrEqual(3_900);
    expect(ms).toBeLessThan(6_000);
  }, 15_000);

  it("si el cambio del BCE no responde, se le pregunta una vez y no por cada fuente en dólares, y el aviso dice que es el cambio", async () => {
    const pedidas: string[] = [];
    const dias = habiles("2026-01-15", "2026-03-31");
    const f: Fetch = async (url) => {
      const u = new URL(url);
      pedidas.push(u.hostname);
      if (u.hostname.includes("ecb.europa.eu")) return new Response("", { status: 503 });
      if (u.hostname.includes("yahoo")) {
        const ts = dias.map((d) => Date.parse(d) / 1000);
        return new Response(JSON.stringify({ chart: { result: [{ meta: { currency: "USD", gmtoffset: 0 }, timestamp: ts, indicators: { quote: [{ close: ts.map(() => 200), low: ts.map(() => 199), high: ts.map(() => 201) }] } }] } }));
      }
      if (u.hostname.includes("nasdaq")) return new Response(JSON.stringify({ data: { tradesTable: { rows: dias.map((d) => ({ date: `${d.slice(5, 7)}/${d.slice(8)}/${d.slice(0, 4)}`, close: "$200", low: "$199", high: "$201" })) } } }));
      return red({ US0378331005: () => 180 }, { ticker: "AAPL" })(url);
    };
    const s = await new Precios({ fetch: f, ahora: ahora("2026-06-01T10:00:00Z") }).serie({ isin: "US0378331005", clase: "accion", mercado: "XNAS" }, "2026-03-02", "2026-03-31");
    expect(s.fuente).toBe("Morningstar");
    expect(pedidas.filter((h) => h.includes("ecb")).length).toBe(1);
    expect(s.avisos.join(" ")).toMatch(/Nasdaq: el cambio USD\/EUR del BCE HTTP 503; Yahoo Finance: el cambio USD\/EUR del BCE HTTP 503/);
  });
});

describe("fuentes que no responden", () => {
  afterEach(() => vi.useRealTimers());
  /** Acepta la petición y no contesta nunca (hasta que se corta). */
  const colgada = (pedidas: string[]): Fetch => (url, init) => {
    pedidas.push(new URL(url).hostname);
    return new Promise((_, no) => init?.signal?.addEventListener("abort", () => no(new Error("abortada"))));
  };
  /** Lo que tarda `p` en tiempo simulado (en pasos de 100 ms). */
  async function cronometro<T>(p: Promise<T>): Promise<{ r: T; ms: number }> {
    let hecho = false;
    p.finally(() => (hecho = true)).catch(() => undefined);
    let ms = 0;
    while (!hecho && ms < 120_000) {
      await vi.advanceTimersByTimeAsync(100);
      ms += 100;
    }
    return { r: await p, ms };
  }

  it("una fuente que no responde se recuerda unos minutos: no se la vuelve a esperar, y las demás sí se preguntan", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-06-01T10:00:00Z") });
    const pedidas: string[] = [];
    const r = new Red(colgada(pedidas));
    const motivo = (p: Promise<string>) => p.then(() => "", (e: Error) => e.message);
    expect((await cronometro(motivo(r.texto("https://lt.morningstar.com/a")))).r).toBe("no responde a tiempo");
    const otra = await cronometro(motivo(r.texto("https://lt.morningstar.com/b")));
    expect(otra.ms).toBeLessThanOrEqual(100);
    expect(otra.r).toMatch(/no respondía hace un momento/);
    // otro servidor no se da por caído
    expect((await cronometro(motivo(r.texto("https://www.vanguard.co.uk/x")))).ms).toBeGreaterThanOrEqual(8_000);
    expect(pedidas).toEqual(["lt.morningstar.com", "www.vanguard.co.uk"]);
    // pasado el rato, se vuelve a preguntar
    vi.advanceTimersByTime(CAIDA_MS);
    r.reiniciar();
    await cronometro(motivo(r.texto("https://lt.morningstar.com/c")));
    expect(pedidas.filter((h) => h === "lt.morningstar.com")).toHaveLength(2);
  });

  it("get_overview no espera los cierres más de unos segundos, lo dice y que se puede volver a llamar; las siguientes no vuelven a esperar", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-06-01T10:00:00Z") });
    const c = cartera(
      excel([
        ["2026-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 3000, 0, 0],
        ["2026-01-05", "Compra", A, "Fondo A", 100, 10, "EUR", 1000, 0, 0],
        ["2026-01-05", "Compra", "FR0010149120", "Fondo B", 50, 20, "EUR", 1000, 0, 0],
      ]),
    );
    const pedidas: string[] = [];
    const ctx = { cartera: () => c, precios: new Precios({ fetch: colgada(pedidas), ahora: ahora("2026-06-01T10:00:00Z") }), espacio: null };
    const o = await cronometro(ejecutarValorada(ctx, "get_overview", {}));
    expect(o.ms).toBeLessThanOrEqual(PLAZO_RESUMEN_MS + 200);
    expect((o.r.datos as any).patrimonio_a_fecha_corte_eur).toBe(3000); // con el precio de la última operación
    expect(o.r.avisos[0]).toMatch(/^Los cierres de mercado no han llegado en 5 s: .*precio de su última operación.*vuelve a llamar a get_overview/);
    const n = pedidas.length;
    for (const nombre of ["get_allocation", "get_positions", "get_bank_view"]) {
      const r = await cronometro(ejecutarValorada(ctx, nombre, nombre === "get_bank_view" ? { isin: A } : {}));
      expect(r.ms, nombre).toBeLessThanOrEqual(100);
      expect(r.r.avisos.join(" "), nombre).toMatch(/Alguna fuente de precios no ha respondido: .*vuelve a llamar a /);
    }
    const e = await cronometro(ejecutarV2(ctx, "get_exposure", {}));
    expect(e.ms).toBeLessThanOrEqual(100);
    expect(pedidas.length).toBe(n);
  });
});
