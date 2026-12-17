// Precios de mercado y evolución: caída máxima, rentabilidad anual, sin red, intradía, índices y topes. Sin red de verdad.
import { describe, expect, it } from "vitest";
import type { Fetch } from "../src/precios/red.js";
import { Precios, huecosDeUnDia } from "../src/precios/index.js";
import { evaluarDecisiones } from "../src/historia.js";
import { ejecutarV2 } from "../src/tools-v2.js";
import { cartera, excel } from "./ayuda.js";

const A = "IE00BYX5NX33"; // fondo del catálogo
const B = "FR0010149120"; // fondo del catálogo
const ETF = "IE00B3RBWM25"; // fuera de la cartera
const MSCI = "IE00B4L5Y983"; // ETF de referencia del MSCI World

const habiles = (d: string, h: string) => {
  const out: string[] = [];
  for (let t = Date.parse(d); t <= Date.parse(h); t += 86400_000) {
    const x = new Date(t);
    if (x.getUTCDay() % 6) out.push(x.toISOString().slice(0, 10));
  }
  return out;
};

type Precio = (f: string) => number | null;
/** Morningstar simulado: cada ISIN con su precio por fecha (null: sin precio ese día). Los que no están, no existen. */
const morningstar = (precios: Record<string, Precio>, o: { ticker?: string } = {}): Fetch => async (url) => {
  const u = new URL(url);
  if (u.pathname.includes("/screener")) {
    const isin = u.searchParams.get("term")!;
    const rows = precios[isin] ? [{ SecId: `MS${isin}`, Name: `Producto ${isin}`, Isin: isin, Universe: u.searchParams.get("universeIds"), Ticker: o.ticker }] : [];
    return new Response(JSON.stringify({ rows }));
  }
  if (u.pathname.includes("timeseries_price")) {
    const isin = u.searchParams.get("id")!.split("]")[0].slice(2);
    const fechas = habiles(u.searchParams.get("startDate")!, u.searchParams.get("endDate")!).filter((f) => precios[isin](f) !== null);
    return new Response(JSON.stringify({ TimeSeries: { Security: [{ HistoryDetail: fechas.map((f) => ({ EndDate: f, Value: String(precios[isin](f)) })) }] } }));
  }
  return new Response("", { status: 404 });
};
const caida: Fetch = async () => {
  throw new TypeError("fetch failed");
};
const ahora = (iso: string) => () => Date.parse(iso);
const ctx = (filas: unknown[][], fetch: Fetch, cuando = "2026-06-01T10:00:00Z") => {
  const c = cartera(excel(filas));
  return { cartera: () => c, precios: new Precios({ fetch, ahora: ahora(cuando) }), espacio: null };
};
const valor = async (x: ReturnType<typeof ctx>, args: Record<string, unknown>) => (await ejecutarV2(x, "get_value_history", args)) as any;

// A: 10 en enero, 12 en febrero, 9 en marzo, 12,5 desde abril
const pA: Precio = (f) => (f < "2026-02-01" ? 10 : f < "2026-03-01" ? 12 : f < "2026-04-01" ? 9 : 12.5);
const compraA = [
  ["2026-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 1000, 0, 0],
  ["2026-01-05", "Compra", A, "Fondo A", 100, 10, "EUR", 1000, 0, 0],
];

describe("caída máxima, rentabilidad anual y valor inicial (get_value_history)", () => {
  it("la caída máxima sale del índice TWR, con pico, valle y recuperación; el mínimo es solo el valor más bajo", async () => {
    const r = (await valor(ctx(compraA, morningstar({ [A]: pA })), { hasta: "2026-05-29", solo_resumen: true })).datos;
    expect(r.precios_de_mercado).toBe("todos");
    // 120 (febrero) → 90 (marzo): −25 %; vuelve a 125 el 01-04
    expect(r.resumen.caida_maxima).toMatchObject({
      caida_pct: -25,
      pico: { fecha: "2026-02-02", indice_twr: 120, valor_eur: 1200 },
      valle: { fecha: "2026-03-02", indice_twr: 90, valor_eur: 900 },
      recuperada: true,
      fecha_recuperacion: "2026-04-01",
    });
    expect(r.resumen.minimo).toMatchObject({ fecha: "2026-03-02", valor_eur: 900 });
    expect(r.resumen.minimo.nota).toMatch(/valor más bajo/);
    // menos de un año: sin anualizar
    expect(r.resumen.rentabilidad_twr_pct).toBe(25);
    expect(r.resumen.rentabilidad_twr_anual_pct).toBeNull();
  });

  it("sin caídas, caida_pct 0; si no se ha recuperado, lo dice", async () => {
    const x = ctx(compraA, morningstar({ [A]: pA }));
    const sube = (await valor(x, { hasta: "2026-02-27", solo_resumen: true })).datos;
    expect(sube.resumen.caida_maxima.caida_pct).toBe(0);
    const baja = (await valor(x, { hasta: "2026-03-31", solo_resumen: true })).datos;
    expect(baja.resumen.caida_maxima).toMatchObject({ caida_pct: -25, recuperada: false, fecha_recuperacion: null });
  });

  it("con un año o más, la rentabilidad TWR anualizada", async () => {
    const p: Precio = (f) => (f < "2026-01-01" ? 10 : 11);
    const x = ctx(
      [
        ["2025-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 1000, 0, 0],
        ["2025-01-02", "Compra", A, "Fondo A", 100, 10, "EUR", 1000, 0, 0],
      ],
      morningstar({ [A]: p }),
    );
    const r = (await valor(x, { hasta: "2026-01-02", solo_resumen: true })).datos.resumen;
    // del cierre del 01-01-2025 al 02-01-2026: 366 días, +10 %
    expect(r.dias_del_periodo).toBe(366);
    expect(r.rentabilidad_twr_pct).toBe(10);
    expect(r.rentabilidad_twr_anual_pct).toBe(Math.round((1.1 ** (365 / 366) - 1) * 10000) / 100);
  });

  it("valor inicial con su fecha, y el máximo no cae en un sábado sin cotización", async () => {
    const x = ctx([...compraA, ["2026-02-07", "Ingreso", "", "Aportación en sábado", "", "", "EUR", 500, 0, 0]], morningstar({ [A]: pA }));
    const r = (await valor(x, { desde: "2026-02-02", hasta: "2026-02-07", solo_resumen: true })).datos.resumen;
    expect(r).toMatchObject({ valor_inicial_eur: 1000, valor_inicial_a_fecha: "2026-02-01", valor_final_eur: 1700 });
    expect(r.explicacion).toContain("(valor inicial, al cierre del 01-02-2026)");
    // el sábado 07-02 vale más por la aportación, pero ese día no hay precios: el máximo es del viernes
    expect(r.maximo).toEqual({ fecha: "2026-02-02", valor_eur: 1200 });
  });
});

describe("sin precios de mercado (red caída o producto que no existe)", () => {
  it("sin red: precios_de_mercado «ninguno», nada de TWR, máximo, mínimo, caída ni ganancia, y dice que se vuelva a intentar", async () => {
    const r = await valor(ctx(compraA, caida), { hasta: "2026-05-29", solo_resumen: true });
    expect(r.datos.precios_de_mercado).toBe("ninguno");
    expect(r.datos.resumen).toMatchObject({ rentabilidad_twr_pct: null, rentabilidad_twr_anual_pct: null, maximo: null, minimo: null, caida_maxima: null, ganancia_en_el_periodo_eur: null });
    expect(r.datos.resumen.a_fecha_de_los_datos).toMatchObject({ cambio_hasta_el_final_eur: null, cambio_hasta_el_final_pct: null });
    expect(r.datos.resumen.valor_final_eur).toBe(1000); // a precio de la última operación, dicho en posiciones
    expect(r.datos.resumen.posiciones[0].precio_de).toBe("ultima_operacion");
    expect(r.avisos[0]).toMatch(/^Faltan precios de mercado \(de todos los productos\)/);
    expect(r.datos.precios[A].motivo).toMatch(/las fuentes no han respondido.*vuelve a intentarlo/);
  });

  it("con un producto que no está en ninguna fuente: «parte», y no dice que se vuelva a intentar", async () => {
    const x = ctx([...compraA, ["2026-01-05", "Compra", B, "Fondo B", 10, 20, "EUR", 200, 0, 0]], morningstar({ [A]: pA }));
    const r = await valor(x, { hasta: "2026-05-29", solo_resumen: true });
    expect(r.datos.precios_de_mercado).toBe("parte");
    expect(r.datos.resumen.rentabilidad_twr_pct).toBeNull();
    expect(r.avisos[0]).toMatch(/^Faltan precios de mercado \(de Fondo B\)/);
    expect(r.datos.precios[B].motivo).toMatch(/no se encuentra en ninguna fuente como fondo/);
    expect(r.datos.precios[B].motivo).not.toMatch(/vuelve a intentarlo/);
  });

  it("get_price_history distingue «no han respondido» de «no existe», y prueba otro tipo si el dado no es el suyo", async () => {
    const vacio = ctx(compraA, caida);
    await expect(ejecutarV2(vacio, "get_price_history", { producto: ETF, tipo: "etf", desde: "2026-03-02", hasta: "2026-03-31" })).rejects.toThrow(/no han respondido.*vuelve a intentarlo/);
    const nada = ctx(compraA, morningstar({}));
    await expect(ejecutarV2(nada, "get_price_history", { producto: ETF, desde: "2026-03-02", hasta: "2026-03-31" })).rejects.toThrow(/no se encuentra en ninguna fuente/);
    // un ETF pedido como fondo: no está entre los fondos, sí entre los ETF
    const etf = ctx(compraA, async (url, i) => {
      const u = new URL(url);
      if (u.pathname.includes("/screener") && u.searchParams.get("universeIds") === "FOESP$$ALL") return new Response(JSON.stringify({ rows: [] }));
      return morningstar({ [ETF]: () => 50 })(url, i);
    });
    const r = await ejecutarV2(etf, "get_price_history", { producto: ETF, tipo: "fondo", desde: "2026-03-02", hasta: "2026-03-31" });
    expect(r.avisos).toContain("No se encuentra como fondo; sale como etf.");
    expect((r.datos as any).producto).toBe(`Producto ${ETF}`); // nombre aunque no esté en la cartera
  });
});

describe("precio de hoy y fechas futuras", () => {
  const p: Precio = (f) => (f < "2026-06-01" ? 50 : 51);
  it("antes del cierre de Xetra no se usa el precio de hoy; después, sí", async () => {
    const pedir = (hora: string) => new Precios({ fetch: morningstar({ [ETF]: p }), ahora: ahora(hora) }).serie({ isin: ETF, clase: "etf", mercado: "XETR" }, "2026-05-25", "2026-06-01");
    const antes = await pedir("2026-06-01T13:00:00Z"); // 15:00 en Madrid
    expect(antes.puntos.at(-1)).toMatchObject({ fecha: "2026-05-29", precio_eur: 50 });
    expect(antes.avisos.join(" ")).toMatch(/La sesión de hoy aún no ha cerrado/);
    const despues = await pedir("2026-06-01T16:00:00Z"); // 18:00 en Madrid
    expect(despues.puntos.at(-1)).toMatchObject({ fecha: "2026-06-01", precio_eur: 51 });
    // un fondo va por valor liquidativo: si ya está, se usa
    const fondo = await new Precios({ fetch: morningstar({ [A]: p }), ahora: ahora("2026-06-01T13:00:00Z") }).serie({ isin: A, clase: "fondo" }, "2026-05-25", "2026-06-01");
    expect(fondo.puntos.at(-1)!.fecha).toBe("2026-06-01");
  });

  it("con hasta futura, la evolución llega hasta hoy y lo dice; dos llamadas dan lo mismo", async () => {
    const x = ctx(compraA, morningstar({ [A]: pA }), "2026-06-03T10:00:00Z");
    const a = await valor(x, { hasta: "2030-01-01", solo_resumen: true });
    const b = await valor(x, { hasta: "2030-01-01", solo_resumen: true });
    expect(a.datos.hasta).toBe("2026-06-03");
    expect(a.avisos[0]).toMatch(/^La fecha final pedida \(2030-01-01\) es futura/);
    expect(b.datos).toEqual(a.datos);
  });

  it("evaluate_decisions con fecha_final futura compara con el último cierre y lo dice", async () => {
    const x = ctx(compraA, morningstar({ [A]: pA }), "2026-06-03T10:00:00Z");
    const r = await evaluarDecisiones(x.cartera(), x.precios, { fecha_final: "2030-12-31" });
    expect(r.datos.fecha_final).toBe("2026-06-02");
    expect(r.avisos[0]).toBe("La fecha_final pedida (31-12-2030) es futura: se compara con el último cierre disponible, el 02-06-2026.");
  });
});

describe("comparar con un índice (comparar_con)", () => {
  it("MSCI World con su ETF: rentabilidad del mismo periodo y diferencia con el TWR, calculadas por la herramienta", async () => {
    const pM: Precio = (f) => (f < "2026-01-05" ? 100 : f < "2026-04-01" ? 104 : 110);
    const x = ctx(compraA, morningstar({ [A]: pA, [MSCI]: pM }));
    const r = await valor(x, { hasta: "2026-05-29", solo_resumen: true, comparar_con: "MSCI World" });
    expect(r.datos.comparacion).toMatchObject({
      isin: MSCI,
      precio_inicial: { fecha: "2026-01-01", precio_eur: 100 },
      precio_final: { fecha: "2026-05-29", precio_eur: 110 },
      rentabilidad_pct: 10,
      rentabilidad_cartera_twr_pct: 25,
      diferencia_puntos: 15,
    });
    expect(r.datos.comparacion.con).toMatch(/^MSCI World, medido con el iShares Core MSCI World UCITS ETF \(Acc\) \(IE00B4L5Y983\), un ETF que replica el índice/);
    await expect(valor(x, { solo_resumen: true, comparar_con: "el índice de mi cuñado" })).rejects.toThrow(/No sé con qué comparar/);
  });
});

describe("divisa, huecos, oro y topes", () => {
  it("una acción de EE. UU. que llega de Morningstar dice que cotiza en dólares y que el cambio es de Morningstar", async () => {
    const s = await new Precios({ fetch: morningstar({ US0378331005: () => 200 }), ahora: ahora("2026-06-01T10:00:00Z") }).serie({ isin: "US0378331005", clase: "accion", mercado: "XNAS" }, "2026-03-02", "2026-03-31");
    expect(s.divisa_origen).toBe("USD");
    expect(s.avisos.join(" ")).toMatch(/Morningstar da el precio ya pasado a euros con su propio cambio \(no el del BCE\)/);
  });

  it("avisa de un día laborable suelto sin precio en un ETF europeo, pero no de un festivo común", () => {
    const fs = habiles("2026-03-02", "2026-04-10").filter((f) => f !== "2026-03-06" && f !== "2026-04-03" && f !== "2026-04-06");
    expect(huecosDeUnDia(fs)).toEqual(["2026-03-06"]); // 03-04 Viernes Santo y 06-04 Lunes de Pascua son festivos
  });

  it("el precio de un ETC de oro es de una participación, no de la onza", async () => {
    const r = await ejecutarV2(ctx(compraA, morningstar({ [ETF]: () => 80 })), "get_price_history", { producto: ETF, tipo: "etc", desde: "2026-03-02", hasta: "2026-03-31" });
    expect(r.avisos.join(" ")).toMatch(/precio de una participación del ETC.*no el de una onza/);
  });

  it("la serie diaria tiene tope y los eventos son los más recientes, con aviso", async () => {
    const filas: unknown[][] = [["2024-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 100000, 0, 0]];
    for (const f of habiles("2024-01-03", "2025-12-31").filter((_, i) => i % 2 === 0)) filas.push([f, "Compra", A, "Fondo A", 1, 10, "EUR", 10, 0, 0]);
    const r = await valor(ctx(filas, morningstar({ [A]: () => 10 })), { hasta: "2025-12-31", frecuencia: "diaria" });
    expect(r.datos.puntos).toHaveLength(400);
    expect(r.datos.puntos.at(-1).fecha).toBe("2025-12-31");
    expect(r.avisos.join(" ")).toMatch(/La serie diaria tiene \d+ puntos: solo van los 400 últimos/);
    expect(r.datos.eventos).toHaveLength(200);
    expect(r.datos.eventos.at(-1).fecha).toBe(filas.at(-1)![0]);
    expect(r.avisos.join(" ")).toMatch(/en eventos van los 200 más recientes/);
  });
});
