// get_positions y get_performance a precios de mercado, sin red: Morningstar simulado con precios conocidos.
import { describe, expect, it } from "vitest";
import type { Fetch } from "../src/precios/red.js";
import { Precios } from "../src/precios/index.js";
import { ejecutarV2 } from "../src/tools-v2.js";
import { ejecutarValorada } from "../src/valoracion.js";
import { cartera, excel, llamar } from "./ayuda.js";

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
/** A vale 10 hasta el 31-01 y 12 después; B vale 20 hasta el 28-02, 18 hasta el 30-04 y 19 después. */
const precio = (isin: string, f: string) => (isin === A ? (f <= "2026-01-31" ? 10 : 12) : f <= "2026-02-28" ? 20 : f <= "2026-04-30" ? 18 : 19);
const morningstar: Fetch = async (url) => {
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
const sinRed: Fetch = async () => {
  throw new Error("sin conexión");
};
const ctxDe = (c: ReturnType<typeof cartera>, hoy = "2026-06-01", fetch = morningstar) => ({
  cartera: () => c,
  precios: new Precios({ fetch, ahora: () => Date.parse(`${hoy}T12:00:00Z`) }),
  espacio: null,
});

const filas = [
  ["2026-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 3000, 0, 0],
  ["2026-01-05", "Compra", A, "Fondo A", 100, 10, "EUR", 1000, 0, 0],
  ["2026-01-05", "Compra", B, "Fondo B", 50, 20, "EUR", 1000, 0, 0],
  ["2026-03-02", "Traspaso salida", A, "Fondo A", 50, 12, "EUR", 600, 0, 0],
  ["2026-03-04", "Traspaso entrada", B, "Fondo B", 600 / 18, 18, "EUR", 600, 0, 0],
  ["2026-03-31", "Compra", A, "Fondo A", 10, 12, "EUR", 120, 0, 0],
];

describe("valoración a precios de mercado (get_positions y get_performance)", () => {
  it("get_positions con fecha valora con el cierre de ese día, no con la última operación", async () => {
    const c = cartera(excel(filas));
    const ctx = ctxDe(c);
    const r = (await ejecutarValorada(ctx, "get_positions", { fecha: "2026-02-27" })) as any;
    const a = r.datos.posiciones.find((p: any) => p.isin === A);
    // la última operación de A es del 05-01 a 10 €; el 27-02 cotiza a 12 €
    expect(a).toMatchObject({ precio: 12, fecha_precio: "2026-02-27", precio_de: "mercado", valor_eur: 1200, plusvalia_latente_eur: 200 });
    expect(a.fuente).toMatch(/Morningstar/);
    expect(llamar(c, "get_positions", { fecha: "2026-02-27" }).datos.posiciones.find((p: any) => p.isin === A)).toMatchObject({ precio: 10, precio_de: "ultima_operacion" });
    const vh = (await ejecutarV2(ctx, "get_value_history", { hasta: "2026-02-27", solo_resumen: true })).datos as any;
    expect(r.datos.totales.patrimonio_eur).toBe(vh.resumen.valor_final_eur);
    expect(r.avisos.join(" ")).not.toMatch(/No hay cotizaciones actuales/);
  });

  it("get_performance entre fechas da la ganancia y el TWR de get_value_history", async () => {
    const c = cartera(excel(filas));
    const ctx = ctxDe(c);
    for (const [desde, hasta] of [["2026-02-01", "2026-02-27"], ["2026-01-02", "2026-03-31"], ["2026-03-03", "2026-03-03"]]) {
      const p = (await ejecutarValorada(ctx, "get_performance", { desde, hasta })).datos as any;
      const vh = ((await ejecutarV2(ctx, "get_value_history", { desde, hasta, solo_resumen: true })).datos as any).resumen;
      expect(p.ganancia_eur, `${desde}…${hasta}`).toBe(vh.ganancia_en_el_periodo_eur);
      expect(p.rentabilidad_twr_pct, `${desde}…${hasta}`).toBe(vh.rentabilidad_twr_pct);
      expect(p.que_cifra_dar).toMatch(/rentabilidad_twr_pct.*tir_anual_pct/);
    }
    // febrero: A sube de 10 a 12 el 02-02 con 100 participaciones
    expect(((await ejecutarValorada(ctx, "get_performance", { desde: "2026-02-01", hasta: "2026-02-27" })).datos as any).ganancia_eur).toBe(200);
  });

  it("a la fecha de los datos, si el mercado coincide con la última operación, la cifra no cambia", async () => {
    const c = cartera(excel(filas));
    const r = (await ejecutarValorada(ctxDe(c), "get_performance", {})).datos as any;
    expect(r.ganancia_eur).toBe(llamar(c, "get_performance").datos.ganancia_eur);
    expect(r.patrimonio_final_eur).toBe(llamar(c, "get_performance").datos.patrimonio_final_eur);
  });

  it("get_performance pasada la fecha de los datos: valora a mercado y avisa; desde ≥ fecha de los datos no da error", async () => {
    const c = cartera(excel(filas));
    const ctx = ctxDe(c);
    const r = (await ejecutarValorada(ctx, "get_performance", { desde: "2026-04-01", hasta: "2026-06-01" })) as any;
    // B pasa de 18 a 19 el 01-05: 50 + 33,33 participaciones ganan 83,33 €
    expect(r.datos.hasta).toBe("2026-05-31");
    expect(r.datos.ganancia_eur).toBe(83.33);
    expect(r.avisos.join(" ")).toMatch(/no se conocen compras, ventas ni aportaciones posteriores/);
    expect(r.avisos.join(" ")).not.toMatch(/debe ser anterior/);
    const vh = ((await ejecutarV2(ctx, "get_value_history", { desde: "2026-04-01", hasta: "2026-05-31", solo_resumen: true })).datos as any).resumen;
    expect(r.datos.ganancia_eur).toBe(vh.ganancia_en_el_periodo_eur);
    // solo desde: hasta el último cierre
    expect(((await ejecutarValorada(ctx, "get_performance", { desde: "2026-05-01" })).datos as any).hasta).toBe("2026-05-31");
  });

  it("da la TIR anual cuando el periodo pasa de un año", async () => {
    const c = cartera(excel(filas));
    const r = (await ejecutarValorada(ctxDe(c, "2027-02-01"), "get_performance", { hasta: "2027-01-31" })).datos as any;
    expect(r.dias).toBeGreaterThanOrEqual(365);
    expect(r.tir_anual_pct).not.toBeNull();
  });

  it("get_positions con fecha de hoy: posiciones de la fecha de los datos al último cierre, con ganancia por producto", async () => {
    const c = cartera(excel(filas));
    const r = (await ejecutarValorada(ctxDe(c), "get_positions", { fecha: "2026-06-01" })) as any;
    const b = r.datos.posiciones.find((p: any) => p.isin === B);
    expect(b).toMatchObject({ precio: 19, fecha_precio: "2026-05-29", precio_de: "mercado" });
    expect(b.plusvalia_latente_eur).toBe(Math.round((b.valor_eur - b.coste_fifo_eur) * 100) / 100);
    expect(b.ganancia_total_en_este_producto_eur).toBe(b.plusvalia_latente_eur);
    expect(r.datos.posiciones.find((p: any) => p.isin === A).participaciones).toBe(60);
    expect(r.avisos.join(" ")).toMatch(/Los movimientos llegan hasta el 31-03-2026: no se conocen/);
  });

  it("sin red: cae al precio de la última operación y lo dice", async () => {
    const c = cartera(excel(filas));
    const r = (await ejecutarValorada(ctxDe(c, "2026-06-01", sinRed), "get_positions", { fecha: "2026-02-27" })) as any;
    expect(r.datos.posiciones.find((p: any) => p.isin === A)).toMatchObject({ precio: 10, precio_de: "ultima_operacion" });
    expect(r.avisos.join(" ")).toMatch(/Sin precio de mercado para .*última operación/);
  });

  it("si a un producto le falta el cierre de mercado, get_performance no da TWR, como get_value_history", async () => {
    const c = cartera(excel(filas));
    // B no está en ninguna fuente
    const soloA: Fetch = async (url) => (url.includes(B) || url.includes(`MS${B}`) ? new Response("", { status: 404 }) : morningstar(url));
    const ctx = ctxDe(c, "2026-06-01", soloA);
    const p = ((await ejecutarValorada(ctx, "get_performance", { desde: "2026-01-05", hasta: "2026-03-31" })) as any).datos;
    const vh = ((await ejecutarV2(ctx, "get_value_history", { desde: "2026-01-05", hasta: "2026-03-31", solo_resumen: true })) as any).datos;
    expect(vh.resumen.rentabilidad_twr_pct).toBeNull();
    expect(p.rentabilidad_twr_pct).toBeNull();
  });

  it("sin precios de mercado, un periodo posterior a los datos da un error claro y un periodo de un día funciona", () => {
    const c = cartera(excel(filas));
    expect(() => llamar(c, "get_performance", { desde: "2026-04-01" })).toThrow(/Los datos llegan hasta el 31-03-2026 y aquí no hay precios de mercado/);
    expect(llamar(c, "get_performance", { desde: "2026-03-31", hasta: "2026-03-31" }).datos.dias).toBe(1);
    expect(() => llamar(c, "get_performance", { desde: "2026-03-31", hasta: "2026-03-01" })).toThrow(/La fecha inicial \(31-03-2026\) es posterior a la final \(01-03-2026\)/);
  });

  it("un traspaso en curso dice su coste fiscal y su destino, y el coste FIFO total lo incluye", () => {
    const c = cartera(excel(filas));
    const r = llamar(c, "get_positions", { fecha: "2026-03-03" }).datos;
    expect(r.traspasos_en_curso).toHaveLength(1);
    expect(r.traspasos_en_curso[0]).toMatchObject({ valor_en_curso_eur: 600, coste_fifo_eur: 500, llega: "2026-03-04" });
    expect(r.traspasos_en_curso[0].destino).toMatch(/Carmignac|Fondo B/);
    // A: 50 participaciones a 500 €; B: 1000 €; en curso: 500 €
    expect(r.totales.coste_fifo_eur).toBe(2000);
    expect(r.totales.de_ello_en_traspasos_en_curso_eur).toBe(500);
  });
});
