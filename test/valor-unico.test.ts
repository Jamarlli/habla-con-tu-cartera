// Una sola cifra de valor por fecha: todas las herramientas valoran con los mismos cierres de mercado que get_positions. Sin red.
import { describe, expect, it } from "vitest";
import type { Fetch } from "../src/precios/red.js";
import { Precios } from "../src/precios/index.js";
import { ejecutarV2 } from "../src/tools-v2.js";
import { ejecutarValorada } from "../src/valoracion.js";
import { cartera, carteraReto, excel, llamar } from "./ayuda.js";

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
/** Morningstar simulado: solo precios (sin fichas de composición). */
const red = (precio: (isin: string, f: string) => number): Fetch => async (url) => {
  const u = new URL(url);
  let t: string | null = null;
  if (u.pathname.includes("/screener")) {
    const isin = u.searchParams.get("term")!;
    t = JSON.stringify({ rows: [{ SecId: `MS${isin}`, Name: isin, Isin: isin, Universe: "FOESP$$ALL" }] });
  } else if (u.pathname.includes("timeseries_price")) {
    const isin = u.searchParams.get("id")!.split("]")[0].slice(2);
    const fechas = habiles(u.searchParams.get("startDate")!, u.searchParams.get("endDate")!);
    t = JSON.stringify({ TimeSeries: { Security: [{ HistoryDetail: fechas.map((f) => ({ EndDate: f, Value: String(precio(isin, f)) })) }] } });
  }
  return new Response(t ?? "", { status: t === null ? 404 : 200 });
};
/** A vale 10 hasta el 31-01 y 12 después; B vale 20 hasta el 28-02, 18 hasta el 30-04 y 19 después. */
const mercado = red((isin, f) => (isin === A ? (f <= "2026-01-31" ? 10 : 12) : f <= "2026-02-28" ? 20 : f <= "2026-04-30" ? 18 : 19));
const ctxDe = (c: ReturnType<typeof cartera>, fetch: Fetch = mercado) => ({
  cartera: () => c,
  precios: new Precios({ fetch, ahora: () => Date.parse("2026-06-01T12:00:00Z") }),
  espacio: null,
});

// la última operación de cada producto es de enero; la fecha de los datos, el 15-04 (A cotiza a 12 y B a 18)
const filas = [
  ["2026-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 3000, 0, 0],
  ["2026-01-05", "Compra", A, "Fondo A", 100, 10, "EUR", 1000, 0, 0],
  ["2026-01-05", "Compra", B, "Fondo B", 50, 20, "EUR", 1000, 0, 0],
  ["2026-04-15", "Ingreso", "", "Aportación", "", "", "EUR", 100, 0, 0],
];

describe("una sola cifra de valor por fecha", () => {
  it("get_overview, get_allocation, get_value_history, get_exposure, check_profile y get_fund_fees dan el patrimonio de get_positions", async () => {
    const c = cartera(excel(filas));
    const ctx = ctxDe(c);
    // 100 × 12 + 50 × 18 + 1100 de efectivo; con la última operación serían 3100
    expect(llamar(c, "get_positions").datos.totales.patrimonio_eur).toBe(3100);
    const pos = (await ejecutarValorada(ctx, "get_positions", {})) as any;
    expect(pos.datos.totales.patrimonio_eur).toBe(3200);

    const ov = (await ejecutarValorada(ctx, "get_overview", {})) as any;
    expect(ov.datos.patrimonio_a_fecha_corte_eur).toBe(3200);
    expect(ov.datos.cotizaciones_actuales).toMatch(/cierre de mercado.*get_positions con la fecha de hoy/);
    expect(ov.avisos.join(" ")).toMatch(/Valorado con el cierre de mercado/);
    expect(ov.avisos.join(" ")).not.toMatch(/Sin precios de mercado:|da esta cifra/);

    const al = (await ejecutarValorada(ctx, "get_allocation", { por: "instrumento" })) as any;
    expect(al.datos.patrimonio_eur).toBe(3200);
    expect(al.datos.reparto.find((x: any) => x.grupo === "Fondo A").valor_eur).toBe(1200);
    // con fecha anterior, los cierres de esa fecha: el 27-02 A vale 12 y B 20
    expect(((await ejecutarValorada(ctx, "get_allocation", { por: "instrumento", fecha: "2026-02-27" })) as any).datos.patrimonio_eur).toBe(3200);

    const vh = ((await ejecutarV2(ctx, "get_value_history", { solo_resumen: true })) as any).datos.resumen;
    // el 29-05: 100 × 12 + 50 × 19 + 1100 = 3250, 50 € más que en la fecha de los datos (no 150)
    expect(vh.a_fecha_de_los_datos).toMatchObject({ fecha: "2026-04-15", valor_eur: 3200, cambio_hasta_el_final_eur: 50 });
    expect(vh.a_fecha_de_los_datos.precios).toMatch(/cierre de mercado.*patrimonio_eur de get_positions/);

    for (const [n, a] of [["get_exposure", { por: "clase" }], ["check_profile", { perfil: "moderado" }]] as const) {
      const r = (await ejecutarV2(ctx, n, a)) as any;
      expect((r.datos.reparto_real ?? r.datos).patrimonio_eur, n).toBe(3200);
      expect(r.avisos.join(" "), n).toMatch(/Valorado con el cierre de mercado/);
    }
    const fees = ((await ejecutarV2(ctx, "get_fund_fees", {})) as any).datos;
    expect(fees.productos.find((x: any) => x.isin === A).valor_eur).toBe(1200);
  });

  it("sin red: todas caen al precio de la última operación y lo dicen", async () => {
    const c = cartera(excel(filas));
    const ctx = ctxDe(c, async () => {
      throw new Error("sin conexión");
    });
    const ov = (await ejecutarValorada(ctx, "get_overview", {})) as any;
    expect(ov.datos.patrimonio_a_fecha_corte_eur).toBe(3100);
    expect(ov.avisos.join(" ")).toMatch(/Sin precio de mercado para Fondo A, Fondo B: se valora con el precio de su última operación/);
    const ex = (await ejecutarV2(ctx, "get_exposure", { por: "clase" })) as any;
    expect(ex.datos.patrimonio_eur).toBe(3100);
    expect(ex.avisos.join(" ")).toMatch(/Sin precio de mercado para Fondo A, Fondo B/);
  });

  it("el aviso sin precios de mercado manda a get_positions con la fecha de hoy, no a dar esta cifra", () => {
    const r = llamar(cartera(excel(filas)), "get_overview");
    expect(r.avisos.join(" ")).toMatch(/Sin precios de mercado: cada producto se valora con el precio de su última operación .*Para lo que vale hoy, get_positions con la fecha de hoy/);
    expect(r.avisos.join(" ")).not.toMatch(/da esta cifra/);
    expect(r.datos.cotizaciones_actuales).toMatch(/última operación.*get_positions con la fecha de hoy/);
  });

  it("get_performance con desde dice la fecha del patrimonio inicial (el cierre del día anterior)", async () => {
    const c = cartera(excel(filas));
    const ctx = ctxDe(c);
    const p = ((await ejecutarValorada(ctx, "get_performance", { desde: "2026-02-02", hasta: "2026-04-15" })) as any).datos;
    const vh = ((await ejecutarV2(ctx, "get_value_history", { desde: "2026-02-02", hasta: "2026-04-15", solo_resumen: true })) as any).datos.resumen;
    expect(p.patrimonio_inicial_a_fecha).toBe("2026-02-01");
    expect(p.patrimonio_inicial_a_fecha).toBe(vh.valor_inicial_a_fecha);
    expect(p.patrimonio_inicial_eur).toBe(vh.valor_inicial_eur);
  });

  it("get_bank_view da la posición del cliente como get_positions: a cierre de mercado y con sus avisos de precio", async () => {
    const c = cartera(excel(filas));
    const ctx = ctxDe(c);
    const pos = ((await ejecutarValorada(ctx, "get_positions", {})) as any).datos.posiciones.find((p: any) => p.isin === A);
    const r = (await ejecutarValorada(ctx, "get_bank_view", { isin: A })) as any;
    expect(pos).toMatchObject({ precio: 12, precio_de: "mercado", fecha_precio: "2026-04-15" });
    expect(r.datos.posicion_del_cliente).toEqual(pos);
    expect(r.avisos.join(" ")).toMatch(/Valorado con el cierre de mercado de cada producto en el 15-04-2026/);
    // sin precios de mercado, con el de la última operación, y lo dice
    const sin = llamar(c, "get_bank_view", { isin: A });
    expect(sin.datos.posicion_del_cliente).toMatchObject({ precio: 10, precio_de: "ultima_operacion" });
    expect(sin.avisos.join(" ")).toMatch(/Sin precios de mercado: cada producto se valora con el precio de su última operación \(del 05-01-2026\)/);
  });

  it("la plusvalía latente total es la de get_performance: valor invertido menos el coste de lo que tiene precio, ya redondeados", async () => {
    const C = "IE0032620787";
    const D = "IE0007987708";
    // A y B valen 10,004 en el mercado; C no tiene cierre (va a 3,333, su última operación); D se ha ido en un traspaso aún en curso
    const c = cartera(excel([
      ["2026-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 100, 0, 0],
      ["2026-01-05", "Compra", A, "Fondo A", 1, 10, "EUR", 10, 0, 0],
      ["2026-01-05", "Compra", B, "Fondo B", 1, 10, "EUR", 10, 0, 0],
      ["2026-01-05", "Compra", C, "Fondo C", 3, 3.333, "EUR", 9.999, 0, 0],
      ["2026-01-05", "Compra", D, "Fondo D", 1, 10, "EUR", 10, 0, 0],
      ["2026-02-27", "Traspaso salida", D, "Fondo D", 1, 10.004, "EUR", 10.004, 0, 0],
    ]));
    const sinC: Fetch = (u, i) => (u.includes(C) ? Promise.resolve(new Response("", { status: 404 })) : red(() => 10.004)(u, i));
    const ctx = ctxDe(c, sinC);
    const r = ((await ejecutarValorada(ctx, "get_positions", { fecha: "2026-03-02" })) as any).datos;
    const p = ((await ejecutarValorada(ctx, "get_performance", { hasta: "2026-03-02" })) as any).datos;
    expect(r.traspasos_en_curso).toHaveLength(1);
    expect(r.posiciones.find((x: any) => x.isin === C)).toMatchObject({ precio: 3.333, precio_de: "ultima_operacion" });
    // cada fila redondea a 0,00; el total es 30,01 − 30,00 (30,007 y 29,999 sin redondear)
    expect(r.posiciones.map((x: any) => x.plusvalia_latente_eur)).toEqual([0, 0, 0]);
    expect(r.totales.valor_invertido_eur).toBe(30.01);
    expect(r.totales.plusvalia_latente_eur).toBe(0.01);
    expect(r.totales.plusvalia_latente_eur).toBe(p.ganancia_desglose.plusvalia_latente_eur);
    // en el reto, la de get_performance y la de test/reto.test.ts
    const reto = await carteraReto();
    expect(llamar(reto, "get_positions").datos.totales.plusvalia_latente_eur).toBe(3867.53);
    expect(llamar(reto, "get_performance").datos.ganancia_desglose.plusvalia_latente_eur).toBe(3867.53);
  });
});
