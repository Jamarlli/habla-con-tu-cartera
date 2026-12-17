// Fiscalidad (cuota orientativa, recompra de valores homogéneos), simulate_sale a precio de mercado y avisos de fin de datos.
import { describe, expect, it } from "vitest";
import { cartera, carteraReto, excel, llamar } from "./ayuda.js";
import { baseAhorro, compensarAños, cuotaAhorro } from "../src/core/fiscal.js";
import { Precios } from "../src/precios/index.js";
import type { Fetch } from "../src/precios/red.js";
import { ejecutarV2 } from "../src/tools-v2.js";
import type { Cartera } from "../src/tools.js";

const FONDO = "IE00BYX5NX33"; // fondo indexado en el catálogo
const ETF = "IE00BMC38736"; // ETF en el catálogo
const ing = (f: string, x: number) => [f, "Ingreso", "", "Aportación", "", "", "EUR", x, 0, 0];
const compra = (f: string, isin: string, q: number, p: number, com = 0) => [f, "Compra", isin, isin === ETF ? "VanEck Semiconductor UCITS ETF" : "Fidelity MSCI World Index Fund", q, p, "EUR", q * p, com, 0];
const venta = (f: string, isin: string, q: number, p: number, com = 0) => [f, "Venta", isin, isin === ETF ? "VanEck Semiconductor UCITS ETF" : "Fidelity MSCI World Index Fund", q, p, "EUR", q * p, com, 0];

describe("cuota del ahorro", () => {
  it("escala desde 2025: 19, 21, 23, 27 y 30 %", () => {
    expect(cuotaAhorro(1000)).toBeCloseTo(190, 6);
    expect(cuotaAhorro(6000)).toBeCloseTo(1140, 6);
    expect(cuotaAhorro(50000)).toBeCloseTo(1140 + 44000 * 0.21, 6);
    expect(cuotaAhorro(250000)).toBeCloseTo(10380 + 150000 * 0.23 + 50000 * 0.27, 6);
    expect(cuotaAhorro(400000)).toBeCloseTo(10380 + 34500 + 27000 + 100000 * 0.3, 6);
  });

  it("las pérdidas compensan dividendos hasta el 25 %", () => {
    expect(baseAhorro(-100, 200).base).toBeCloseTo(150, 6);
    expect(baseAhorro(-100, 200).perdidas_para_los_4_años_siguientes).toBeCloseTo(-50, 6);
    expect(baseAhorro(300, 50).base).toBeCloseTo(350, 6);
  });
});

describe("ganancias realizadas: recompra y cuota (data/reto)", () => {
  it("la pérdida del Vanguard U.S. 500 no computa: base de 2026, 850,59 €", async () => {
    const c = await carteraReto();
    const r = llamar(c, "get_realized_gains", { anio: 2026 });
    const v = r.datos.ventas.find((x: any) => x.fecha === "2026-03-31");
    expect(v.perdida_no_computable_eur).toBe(-8.07);
    expect(r.datos.ventas.find((x: any) => x.fecha === "2026-10-15").perdida_no_computable_eur).toBe(0);
    expect(r.datos.totales.ventas_ganancia_neta_eur).toBe(842.52);
    expect(r.datos.totales.ventas_ganancia_computable_eur).toBe(850.59);
    const f = r.datos.fiscal_por_anio[0];
    expect(f).toMatchObject({ anio: 2026, base_del_ahorro_eur: 850.59, cuota_irpf_orientativa_eur: 161.61, retenciones_eur: 0, diferencia_a_pagar_en_la_renta_eur: 161.61 });
    expect(r.datos.supuestos_irpf).toMatch(/19 % hasta 6.000/);
    expect(r.avisos.join(" ")).toMatch(/art\. 33\.5\.g/);
    expect(r.avisos.join(" ")).toMatch(/Los datos llegan hasta el 30-10-2026; no se conocen movimientos posteriores/);
  });

  it("vender todo integra los 8,07 € del Vanguard U.S. 500 que no computaron", async () => {
    const r = llamar(await carteraReto(), "simulate_sale", { isin: "todo" });
    expect(r.datos.perdida_de_recompra_que_se_integraria_eur).toBe(-8.07);
    expect(r.datos.irpf_orientativo.venta_simulada_ganancia_computable_eur).toBe(Math.round((r.datos.ganancia_estimada_eur - 8.07) * 100) / 100);
  });

  it("un año sin datos lo dice, en vez de dar 0 sin más", async () => {
    const c = await carteraReto();
    expect(llamar(c, "get_realized_gains", { anio: 2027 }).avisos.join(" ")).toMatch(/Los datos llegan hasta el 30-10-2026; no se conocen movimientos posteriores/);
  });
});

describe("recompra de valores homogéneos (art. 33.5 f y g)", () => {
  const base = [ing("2025-01-02", 10000)];
  it("fondo: una compra en el año anterior que sigue en cartera difiere la pérdida, en proporción", () => {
    const c = cartera(excel([...base, compra("2025-01-10", FONDO, 10, 100), compra("2025-06-10", FONDO, 4, 90), venta("2025-09-10", FONDO, 10, 80)]));
    const v = llamar(c, "get_realized_gains", {}).datos.ventas[0];
    expect(v.ganancia_eur).toBe(-200);
    expect(v.perdida_no_computable_eur).toBe(-80); // 4 de las 10 vendidas tienen homogéneas en cartera
  });

  it("ETF: solo cuentan las compras de 2 meses antes o después", () => {
    const lejos = cartera(excel([...base, compra("2025-01-10", ETF, 10, 100), compra("2025-05-10", ETF, 10, 90), venta("2025-09-10", ETF, 10, 80)]));
    expect(llamar(lejos, "get_realized_gains", {}).datos.ventas[0].perdida_no_computable_eur).toBe(0);
    const cerca = cartera(excel([...base, compra("2025-01-10", ETF, 10, 100), venta("2025-09-10", ETF, 10, 80), compra("2025-10-20", ETF, 10, 85)]));
    expect(llamar(cerca, "get_realized_gains", {}).datos.ventas[0].perdida_no_computable_eur).toBe(-200);
  });

  it("dividendos en la base y sus retenciones; la ganancia de un ETF tributa aunque no retenga", () => {
    const c = cartera(
      excel([...base, compra("2025-01-10", ETF, 10, 100), ["2025-03-01", "Dividendo", ETF, "VanEck", "", "", "EUR", 100, 0, 19], venta("2025-09-10", ETF, 10, 150)]),
    );
    const f = llamar(c, "get_realized_gains", { anio: 2025 }).datos.fiscal_por_anio[0];
    expect(f).toMatchObject({ dividendos_eur: 100, base_del_ahorro_eur: 600, cuota_irpf_orientativa_eur: 114, retenciones_eur: 19, diferencia_a_pagar_en_la_renta_eur: 95 });
  });
});

// Precios falsos: el fondo vale 120 y el ETF 30 cada día hábil (Morningstar simulado).
const habiles = (d: string, h: string) => {
  const out: string[] = [];
  for (let t = Date.parse(d); t <= Date.parse(h); t += 86400_000) if (new Date(t).getUTCDay() % 6) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
const red =
  (precio: (isin: string) => number | null): Fetch =>
  async (url) => {
    const u = new URL(url);
    let t: string | null = null;
    if (u.pathname.includes("/screener")) {
      const isin = u.searchParams.get("term")!;
      t = JSON.stringify({ rows: [{ SecId: `MS${isin}`, Name: isin, Isin: isin, Universe: "FOESP$$ALL" }] });
    } else if (u.pathname.includes("timeseries_price")) {
      const isin = u.searchParams.get("id")!.split("]")[0].slice(2);
      const p = precio(isin);
      if (p !== null) t = JSON.stringify({ TimeSeries: { Security: [{ HistoryDetail: habiles(u.searchParams.get("startDate")!, u.searchParams.get("endDate")!).map((f) => ({ EndDate: f, Value: String(p) })) }] } });
    }
    return new Response(t ?? "", { status: t === null ? 404 : 200 });
  };
const ahora = () => Date.parse("2026-06-01T12:00:00Z");
const ctx = (c: Cartera, precio: (isin: string) => number | null) => ({ cartera: () => c, precios: new Precios({ fetch: red(precio), ahora }), espacio: null });
const simular = async (c: Cartera, precio: (isin: string) => number | null, args: unknown) => (await ejecutarV2(ctx(c, precio), "simulate_sale", args)) as any;

describe("simulate_sale con precios de mercado", () => {
  // el fondo se compró a 100 y su última operación es de enero; el mercado dice 120
  const c = cartera(excel([ing("2026-01-02", 5000), compra("2026-01-05", FONDO, 10, 100), venta("2026-03-02", FONDO, 2, 110), ["2026-03-31", "Ingreso", "", "Aportación", "", "", "EUR", 100, 0, 0]]));

  it("valora al último cierre de mercado, con su fecha y fuente, y da la cuota orientativa del año", async () => {
    const r = await simular(c, () => 120, { isin: FONDO });
    expect(r.datos).toMatchObject({ precio: 120, fecha_precio: "2026-05-29", participaciones_vendidas: 8, importe_bruto_eur: 960, coste_fifo_eur: 800, ganancia_estimada_eur: 160, retencion_estimada_eur: 30.4 });
    expect(r.datos.precio_de).toMatch(/cierre de mercado \(Morningstar/);
    // venta de marzo (+20, sin retención en el Excel) y la simulada (+160, retiene 30,40): 180 € al 19 %
    expect(r.datos.irpf_orientativo).toMatchObject({ anio: 2026, ventas_ganancia_neta_eur: 20, base_del_ahorro_eur: 180, cuota_irpf_orientativa_eur: 34.2, retenciones_eur: 30.4, diferencia_a_pagar_en_la_renta_eur: 3.8 });
    expect(r.avisos.join(" ")).toMatch(/último cierre de mercado/);
    expect(r.avisos.join(" ")).toMatch(/Los datos llegan hasta el 31-03-2026; no se conocen movimientos posteriores/);
    expect(r.avisos.join(" ")).not.toMatch(/no hay cotización de hoy/);
    expect(r.fuentes.map((f: any) => f.fichero).join(" ")).toMatch(/Morningstar/);
  });

  it("con «todo», cada producto a su cierre de mercado", async () => {
    const r = await simular(c, () => 120, { isin: "todo" });
    expect(r.datos.importe_bruto_eur).toBe(960);
    expect(r.datos.productos[0].fecha_precio).toBe("2026-05-29");
    expect(r.datos.irpf_orientativo.base_del_ahorro_eur).toBe(180);
  });

  it("sin precio de mercado, el de la última operación, y lo dice", async () => {
    const r = await simular(c, () => null, { isin: FONDO });
    expect(r.datos).toMatchObject({ precio: 110, fecha_precio: "2026-03-02", ganancia_estimada_eur: 80 });
    expect(r.datos.precio_de).toMatch(/última operación/);
    expect(r.avisos.join(" ")).toMatch(/Sin precio de mercado/);
  });

  it("el precio indicado manda", async () => {
    const r = await simular(c, () => 120, { isin: FONDO, participaciones: 1, precio: 200 });
    expect(r.datos).toMatchObject({ precio: 200, precio_supuesto: true, fecha_precio: null, ganancia_estimada_eur: 100 });
  });

  it("una pérdida con compras del mismo fondo en el último año que siguen en cartera no computa", async () => {
    const r = await simular(c, () => 80, { isin: FONDO, participaciones: 4 });
    expect(r.datos.ganancia_estimada_eur).toBe(-80);
    expect(r.datos.perdida_no_computable_estimada_eur).toBe(-80); // quedan 4 compradas en enero
    expect(r.datos.irpf_orientativo.base_del_ahorro_eur).toBe(20);
    expect(r.avisos.join(" ")).toMatch(/80,00 € de la pérdida no computan en la renta: hay 4 participaciones/);
    // si vende todo no queda nada comprado antes, pero las compras futuras también cuentan
    const todo = await simular(c, () => 80, { isin: "todo" });
    expect(todo.datos.perdida_no_computable_estimada_eur).toBe(0);
    expect(todo.avisos.join(" ")).toMatch(/si compra participaciones del mismo producto hasta el 01-06-2027 \(1 año antes o después, art\. 33\.5\.g LIRPF\), esa parte de la pérdida tampoco computará/);
  });
});

describe("ETF: sin retención, pero tributa", () => {
  it("lo dice y lo cuenta en la cuota", () => {
    const c = cartera(excel([ing("2026-01-02", 5000), compra("2026-01-05", ETF, 10, 20, 2)]));
    const r = llamar(c, "simulate_sale", { isin: ETF, precio: 30 });
    expect(r.datos.retencion_estimada_eur).toBe(0);
    expect(r.datos.irpf_orientativo).toMatchObject({ base_del_ahorro_eur: 96, cuota_irpf_orientativa_eur: 18.24, diferencia_a_pagar_en_la_renta_eur: 18.24 });
    expect(r.avisos.join(" ")).toMatch(/no hay retención al vender, pero la ganancia tributa/);
  });
});

describe("avisos de fin de datos y comisiones", () => {
  it("get_cash_flows y get_transactions de después de los datos no dan 0 sin más", async () => {
    const c = await carteraReto();
    const msg = /Los datos llegan hasta el 30-10-2026; no se conocen movimientos posteriores/;
    expect(llamar(c, "get_cash_flows", { desde: "2026-11-01", hasta: "2026-11-30" }).avisos.join(" ")).toMatch(msg);
    expect(llamar(c, "get_transactions", { desde: "2026-11-01", hasta: "2026-11-30" }).avisos.join(" ")).toMatch(msg);
    expect(llamar(c, "get_cash_flows", { desde: "2026-10-01", hasta: "2026-10-30" }).avisos.join(" ")).not.toMatch(msg);
  });

  it("tipo «Comisión» da las comisiones de las compras y ventas", async () => {
    const c = await carteraReto();
    const r = llamar(c, "get_transactions", { tipo: "Comisión" });
    expect(r.datos.comisiones_de_compraventa_eur).toBe(28);
    expect(r.datos.comisiones_totales_eur).toBe(28);
    expect(r.avisos.join(" ")).toMatch(/28 € de comisiones dentro de 14 compras y ventas/);
  });
});

describe("recompra: la pérdida se integra el año en que se venden las recompradas", () => {
  const filas = [ing("2025-01-02", 10000), compra("2025-01-10", ETF, 10, 100), venta("2025-06-01", ETF, 10, 80), compra("2025-06-15", ETF, 10, 80)];
  it("vendidas en el año siguiente: no computa en 2025 y resta en 2026", () => {
    const c = cartera(excel([...filas, venta("2026-03-01", ETF, 10, 90), ing("2026-06-01", 1)]));
    const r = llamar(c, "get_realized_gains", {});
    expect(r.datos.ventas.map((v: any) => [v.fecha, v.ganancia_eur, v.perdida_no_computable_eur])).toEqual([["2025-06-01", -200, -200], ["2026-03-01", 100, 0]]);
    const [f25, f26] = r.datos.fiscal_por_anio;
    expect(f25).toMatchObject({ anio: 2025, ganancias_computables_eur: 0, base_del_ahorro_eur: 0, cuota_irpf_orientativa_eur: 0 });
    expect(f26).toMatchObject({ anio: 2026, perdidas_de_recompra_que_se_integran_eur: -200, ganancias_computables_eur: -100, base_del_ahorro_eur: 0, cuota_irpf_orientativa_eur: 0 });
    expect(f26.pendiente_de_compensar).toEqual([{ anio: 2026, de: "pérdidas patrimoniales", importe_eur: -100, hasta_anio: 2030 }]);
    expect(r.avisos.join(" ")).toMatch(/200,00 € de la pérdida del 01-06-2025 no computan en 2025: .* vendidas el 01-03-2026; esa pérdida se integra en 2026/);
  });

  it("si siguen en cartera, sigue diferida; al simular la venta se integra", () => {
    const c = cartera(excel([...filas, ing("2026-06-01", 1)]));
    const r = llamar(c, "get_realized_gains", {});
    expect(r.datos.fiscal_por_anio[0]).toMatchObject({ anio: 2025, ventas_perdida_no_computable_eur: -200, ganancias_computables_eur: 0 });
    expect(r.datos.fiscal_por_anio[0].perdidas_de_recompra_que_se_integran_eur).toBeUndefined();
    const s = llamar(c, "simulate_sale", { isin: ETF, precio: 90 });
    // +100 de la venta simulada y −200 que se integran: −100, cuota 0
    expect(s.datos).toMatchObject({ ganancia_estimada_eur: 100, perdida_de_recompra_que_se_integraria_eur: -200 });
    expect(s.datos.irpf_orientativo).toMatchObject({ anio: 2026, venta_simulada_ganancia_computable_eur: -100, base_del_ahorro_eur: 0, cuota_irpf_orientativa_eur: 0 });
    expect(s.avisos.join(" ")).toMatch(/se integrarían 200,00 € de pérdidas de ventas anteriores/);
  });

  it("una homogénea solo sirve a una venta", () => {
    // dos ventas con pérdida y una sola recompra de 10: difiere la primera, no las dos
    const c = cartera(excel([ing("2025-01-02", 10000), compra("2025-01-10", ETF, 20, 100), venta("2025-06-01", ETF, 10, 80), venta("2025-06-02", ETF, 10, 80), compra("2025-06-15", ETF, 10, 80)]));
    const r = llamar(c, "get_realized_gains", {});
    expect(r.datos.ventas.map((v: any) => v.perdida_no_computable_eur)).toEqual([-200, 0]);
    expect(r.datos.fiscal_por_anio[0]).toMatchObject({ ganancias_computables_eur: -200, base_del_ahorro_eur: 0 });
    // las 5 que quedan tras la primera venta la cubren a medias y se integran al venderlas al día siguiente
    const d = cartera(excel([ing("2025-01-02", 10000), compra("2025-05-10", ETF, 15, 100), venta("2025-06-01", ETF, 10, 80), venta("2025-06-02", ETF, 5, 80)]));
    const rd = llamar(d, "get_realized_gains", {});
    expect(rd.datos.ventas.map((v: any) => v.perdida_no_computable_eur)).toEqual([-100, 0]);
    expect(rd.datos.fiscal_por_anio[0]).toMatchObject({ ventas_perdida_no_computable_eur: -100, perdidas_de_recompra_que_se_integran_eur: -100, ganancias_computables_eur: -300 });
  });
});

describe("compensación entre años con lo que hay en los datos (art. 49 LIRPF)", () => {
  it("la pérdida de un año resta de las ganancias de los 4 siguientes", () => {
    const c = cartera(excel([ing("2025-01-02", 10000), compra("2025-01-10", ETF, 10, 100), venta("2025-03-01", ETF, 10, 70), compra("2025-09-01", ETF, 10, 100), venta("2026-03-01", ETF, 10, 150)]));
    const [f25, f26] = llamar(c, "get_realized_gains", {}).datos.fiscal_por_anio;
    expect(f25).toMatchObject({ ganancias_computables_eur: -300, base_del_ahorro_eur: 0, pendiente_de_compensar: [{ anio: 2025, importe_eur: -300, hasta_anio: 2029 }] });
    expect(f26).toMatchObject({ ganancias_computables_eur: 500, compensado_de_anios_anteriores: [{ anio: 2025, importe_eur: 300 }], base_del_ahorro_eur: 200, cuota_irpf_orientativa_eur: 38 });
    expect(f26.pendiente_de_compensar).toBeUndefined();
    expect(llamar(c, "get_realized_gains", { anio: 2026 }).avisos.join(" ")).toMatch(/En 2026 se compensan 300,00 € de pérdidas patrimoniales de 2025/);
  });

  it("con los dividendos, hasta el 25 %, en el año y en los siguientes", () => {
    const div = (f: string, x: number) => [f, "Dividendo", ETF, "VanEck", "", "", "EUR", x, 0, 0];
    const c = cartera(
      excel([ing("2025-01-02", 10000), compra("2025-01-10", ETF, 10, 100), div("2025-02-01", 100), venta("2025-03-01", ETF, 10, 70), compra("2025-09-01", ETF, 10, 100), div("2026-02-01", 400), venta("2026-03-01", ETF, 10, 120)]),
    );
    const [f25, f26] = llamar(c, "get_realized_gains", {}).datos.fiscal_por_anio;
    // 2025: −300 de pérdidas, 25 de ellas contra los 100 de dividendos; quedan −275
    expect(f25).toMatchObject({ compensado_entre_ganancias_y_dividendos_eur: 25, base_del_ahorro_eur: 75, pendiente_de_compensar: [{ anio: 2025, importe_eur: -275 }] });
    // 2026: 200 contra las ganancias y 75 contra los dividendos (tope del 25 % de 400 = 100)
    expect(f26).toMatchObject({ compensado_de_anios_anteriores: [{ anio: 2025, importe_eur: 275 }], base_del_ahorro_eur: 325, cuota_irpf_orientativa_eur: 61.75 });
  });

  it("pasados 4 años la pérdida ya no compensa", () => {
    const [, y] = compensarAños([{ anio: 2020, gp: -100, rcm: 0 }, { anio: 2025, gp: 100, rcm: 0 }]);
    expect(y.base).toBe(100);
    expect(y.caducadas).toEqual([{ anio: 2020, tipo: "gp", importe: -100 }]);
    expect(compensarAños([{ anio: 2020, gp: -100, rcm: 0 }, { anio: 2024, gp: 100, rcm: 0 }])[1].base).toBe(0);
  });
});

describe("retenciones en fila aparte (tipo «Retención», como en Degiro)", () => {
  it("cuentan en el IRPF orientativo del año de la fila", () => {
    const c = cartera(
      excel([
        ing("2025-01-02", 5000),
        compra("2025-01-10", ETF, 10, 100),
        ["2025-03-01", "Dividendo", ETF, "VanEck", "", "", "EUR", 100, 0, 0],
        ["2025-03-01", "Retención", ETF, "VanEck", "", "", "EUR", 19, 0, 0],
      ]),
    );
    const f = llamar(c, "get_realized_gains", {}).datos.fiscal_por_anio[0];
    expect(f).toMatchObject({ anio: 2025, dividendos_eur: 100, cuota_irpf_orientativa_eur: 19, retenciones_eur: 19, diferencia_a_pagar_en_la_renta_eur: 0 });
  });
});

describe("lo que queda por compensar, año a año y al final", () => {
  // −1000 en 2024, 400 de dividendos en 2025 y +2000 en 2026: bases 0, 300 y 1100
  const div = (f: string, x: number) => [f, "Dividendo", ETF, "VanEck", "", "", "EUR", x, 0, 0];
  const c = () =>
    cartera(
      excel([
        ing("2024-01-02", 20000),
        compra("2024-01-10", FONDO, 100, 100),
        venta("2024-06-01", FONDO, 100, 90),
        compra("2025-01-10", ETF, 100, 100),
        div("2025-03-01", 400),
        venta("2026-03-01", ETF, 100, 120),
      ]),
    );

  it("cada nota dice a qué año se refiere y al final no queda nada", () => {
    const r = llamar(c(), "get_realized_gains", {});
    expect(r.datos.fiscal_por_anio.map((f: any) => f.base_del_ahorro_eur)).toEqual([0, 300, 1100]);
    const av = r.avisos.join(" ");
    expect(av).toMatch(/Al acabar 2024 quedaban 1000,00 € de pérdidas patrimoniales de 2024 por compensar hasta 2028/);
    expect(av).toMatch(/Al acabar 2025 quedaban 900,00 € de pérdidas patrimoniales de 2024/);
    expect(av).not.toMatch(/(^|\. )Quedan/);
    expect(r.datos.pendiente_de_compensar_al_final).toEqual({ con_los_datos_hasta: "2026-03-01", total_eur: 0, por_anio_de_origen: [] });
    expect(av).toMatch(/Con los datos hasta el 01-03-2026 no queda nada por compensar/);
  });

  it("con un año, lo que queda al final de los datos también", () => {
    const r = llamar(c(), "get_realized_gains", { anio: 2025 });
    expect(r.datos.fiscal_por_anio[0].pendiente_de_compensar).toEqual([{ anio: 2024, de: "pérdidas patrimoniales", importe_eur: -900, hasta_anio: 2028 }]);
    expect(r.datos.pendiente_de_compensar_al_final.total_eur).toBe(0);
  });

  it("si queda algo, cuánto, de qué año y hasta cuándo", () => {
    const d = cartera(excel([ing("2024-01-02", 20000), compra("2024-01-10", FONDO, 100, 100), venta("2024-06-01", FONDO, 100, 90), div("2025-03-01", 400)]));
    const r = llamar(d, "get_realized_gains", {});
    expect(r.datos.pendiente_de_compensar_al_final).toEqual({
      con_los_datos_hasta: "2025-03-01",
      total_eur: -900,
      por_anio_de_origen: [{ anio: 2024, de: "pérdidas patrimoniales", importe_eur: -900, hasta_anio: 2028 }],
    });
    expect(r.avisos.join(" ")).toMatch(/Con los datos hasta el 01-03-2025 quedan 900,00 € de pérdidas patrimoniales de 2024 por compensar hasta 2028/);
    expect(r.avisos.join(" ")).not.toMatch(/no queda nada/);
    // preguntando por 2024, lo de 2024 y lo que queda al final
    const av = llamar(d, "get_realized_gains", { anio: 2024 }).avisos.join(" ");
    expect(av).toMatch(/Al acabar 2024 quedaban 1000,00 € .* Con los datos hasta el 01-03-2025 quedan 900,00 € de pérdidas patrimoniales de 2024 por compensar hasta 2028 \(pendiente_de_compensar_al_final\)/);
  });
});

describe("pérdidas que caducan sin compensar", () => {
  // −1000 en 2021; en 2026 solo una compra: en 2026 ya han caducado
  const c = () => cartera(excel([ing("2021-01-02", 5000), compra("2021-01-05", ETF, 10, 200), venta("2021-03-10", ETF, 10, 100), compra("2026-03-10", ETF, 1, 200)]));

  it("al final se dice que caducaron, no solo que no queda nada", () => {
    for (const anio of [undefined, 2021, 2025]) {
      const r = llamar(c(), "get_realized_gains", anio ? { anio } : {});
      expect(r.datos.pendiente_de_compensar_al_final).toEqual({
        con_los_datos_hasta: "2026-03-10",
        total_eur: 0,
        por_anio_de_origen: [],
        caducado_sin_compensar: [{ anio: 2021, de: "pérdidas patrimoniales", importe_eur: -1000, plazo_hasta_anio: 2025 }],
      });
      expect(r.avisos.join(" ")).toMatch(/De 2021 quedaron 1000,00 € de pérdidas patrimoniales sin compensar: el plazo de 4 años acabó en 2025 .*no queda nada por compensar: lo que quedaba y no se compensó, caducó/);
    }
    expect(llamar(c(), "get_realized_gains", { anio: 2026 }).datos.fiscal_por_anio[0].caducado_sin_compensar).toEqual([{ anio: 2021, de: "pérdidas patrimoniales", importe_eur: -1000, plazo_hasta_anio: 2025 }]);
  });
});

describe("robustez del bloque fiscal", () => {
  it("una venta con pérdida que la regla de recompra no ha visto no rompe", () => {
    const c = cartera(excel([ing("2025-01-02", 5000), compra("2025-01-10", ETF, 10, 100), venta("2025-02-10", ETF, 5, 80), compra("2025-02-20", ETF, 5, 80)]));
    llamar(c, "get_realized_gains", {});
    // una venta de 0 participaciones (con comisión): asignarRecompras se la salta
    c.final.ventas.push({ ...c.final.ventas[0], fila: 99, participaciones: 0, lotes: [] });
    const r = llamar(c, "get_realized_gains", {});
    expect(r.datos.ventas.at(-1).perdida_no_computable_eur).toBe(0);
  });

  it("un dividendo en otra divisa sin tipo de cambio: el bloque fiscal dice que no entra", () => {
    const c = cartera(
      excel([ing("2026-01-02", 5000), compra("2026-01-05", ETF, 10, 100), ["2026-02-15", "Dividendo", ETF, "VanEck", "", "", "USD", 100, 0, 15], ing("2026-03-01", 1)]),
    );
    const r = llamar(c, "get_realized_gains", {});
    expect(r.datos.fiscal_por_anio[0]).toMatchObject({ dividendos_eur: 0, fuera_del_calculo_por_divisa: [{ fila: 4, fecha: "2026-02-15", tipo: "Dividendo", importe: 100, retencion: 15, divisa: "USD" }] });
    expect(r.avisos.join(" ")).toMatch(/En 2026 no entran en la base ni en las retenciones: dividendo de 100 USD \(retención 15 USD\) del 15-02-2026 \(fila 4\)/);
  });
});
