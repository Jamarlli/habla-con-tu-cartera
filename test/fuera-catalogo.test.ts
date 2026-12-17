// simulate_sale con productos que no están en el catálogo: el tipo sale de la fuente de precios (Morningstar separa fondos, ETF y acciones).
import { describe, expect, it } from "vitest";
import { cartera, excel } from "./ayuda.js";
import { Precios } from "../src/precios/index.js";
import type { Fetch } from "../src/precios/red.js";
import { ejecutarV2 } from "../src/tools-v2.js";
import type { Cartera } from "../src/tools.js";

const ACCION = "ES0144580Y14"; // Iberdrola: en el buscador de acciones de Morningstar
const FONDO = "LU0996182563"; // Amundi Index MSCI World: en el de fondos
const PRECIO: Record<string, number> = { [ACCION]: 15, [FONDO]: 300 };

const habiles = (d: string, h: string) => {
  const out: string[] = [];
  for (let t = Date.parse(d); t <= Date.parse(h); t += 86400_000) if (new Date(t).getUTCDay() % 6) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
const red: Fetch = async (url) => {
  const u = new URL(url);
  let t: string | null = null;
  if (u.pathname.includes("/screener")) {
    const isin = u.searchParams.get("term")!;
    const universo = u.searchParams.get("universeIds")!;
    const esta = (isin === FONDO && universo.startsWith("FO")) || (isin === ACCION && universo.startsWith("E0"));
    t = JSON.stringify({ rows: esta ? [{ SecId: `MS${isin}`, Name: isin, Isin: isin, Universe: universo }] : [] });
  } else if (u.pathname.includes("timeseries_price")) {
    const isin = u.searchParams.get("id")!.split("]")[0].slice(2);
    t = JSON.stringify({ TimeSeries: { Security: [{ HistoryDetail: habiles(u.searchParams.get("startDate")!, u.searchParams.get("endDate")!).map((f) => ({ EndDate: f, Value: String(PRECIO[isin]) })) }] } });
  }
  return new Response(t ?? "", { status: t === null ? 404 : 200 });
};
const caida: Fetch = async () => {
  throw new Error("sin red");
};
const ahora = () => Date.parse("2026-06-01T12:00:00Z");
const simular = async (c: Cartera, fetch: Fetch, args: unknown) => (await ejecutarV2({ cartera: () => c, precios: new Precios({ fetch, ahora }), espacio: null }, "simulate_sale", args)) as any;

// 100 Iberdrola a 10 y 10 Amundi a 200; 500 € de efectivo
const datos = () =>
  cartera(
    excel(
      [
        ["2026-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 3500, 0, 0],
        ["2026-01-05", "Compra", ACCION, "Iberdrola SA", 100, 10, "EUR", 1000, 0, 0],
        ["2026-01-05", "Compra", FONDO, "Amundi Index MSCI World AE-C", 10, 200, "EUR", 2000, 0, 0],
      ],
      undefined,
      [["Fiscalidad", "Retención del 19 % sobre la ganancia al reembolsar fondos."]],
    ),
  );

describe("simulate_sale fuera del catálogo", () => {
  it("con «todo», la acción sin retención y el fondo con el 19 %, y los totales", async () => {
    const c = datos();
    const r = await simular(c, red, { isin: "todo" });
    const p = Object.fromEntries(r.datos.productos.map((x: any) => [x.isin, x]));
    expect(p[ACCION]).toMatchObject({ tipo: "acción", ganancia_estimada_eur: 500, retencion_pct: 0, retencion_estimada_eur: 0 });
    // 10 × (300 − 200) = 1000 de ganancia, al 19 %
    expect(p[FONDO]).toMatchObject({ tipo: "fondo", ganancia_estimada_eur: 1000, retencion_pct: 19, retencion_estimada_eur: 190 });
    expect(r.datos).toMatchObject({ importe_bruto_eur: 4500, retencion_estimada_eur: 190, efectivo_que_recibiria_eur: 4310, efectivo_total_tras_vender_eur: 4810 });
    expect(r.datos.si_no_se_sabe_el_tipo).toBeUndefined();
    // el tipo deducido vale para las demás herramientas
    expect(c.tipo(FONDO)).toBe("fondo");
    expect(c.tipo(ACCION)).toBe("acción");
  });

  it("sin red no se sabe el tipo: da los totales con las dos hipótesis", async () => {
    const r = await simular(datos(), caida, { isin: "todo" });
    expect(r.datos.retencion_estimada_eur).toBeNull();
    // a la última operación no hay ganancia: se prueba con un precio indicado
    const f = await simular(datos(), caida, { isin: FONDO, precio: 300 });
    expect(f.datos.retencion_estimada_eur).toBeNull();
    expect(f.datos.si_no_se_sabe_el_tipo).toEqual({
      si_es_fondo: { retencion_pct: 19, retencion_estimada_eur: 190, efectivo_que_recibiria_eur: 2810 },
      si_cotiza: { retencion_pct: 0, retencion_estimada_eur: 0, efectivo_que_recibiria_eur: 3000 },
    });
    expect(f.avisos.join(" ")).toMatch(/si_no_se_sabe_el_tipo/);
    expect(r.datos.si_no_se_sabe_el_tipo).toMatchObject({
      productos: [FONDO, ACCION],
      si_son_fondos: { retencion_estimada_eur: 0, efectivo_que_recibiria_eur: 3000, efectivo_total_tras_vender_eur: 3500 },
      si_cotizan: { retencion_estimada_eur: 0, efectivo_que_recibiria_eur: 3000, efectivo_total_tras_vender_eur: 3500 },
    });
  });

  it("un argumento desconocido se rechaza diciendo los válidos, en vez de vender todo", async () => {
    await expect(simular(datos(), red, { isin: FONDO, importe: 300 })).rejects.toThrow(/Argumento desconocido: importe\. Los válidos son isin, participaciones, importe_eur, precio/);
    const r = await simular(datos(), red, { isin: "todo", importe_eur: 100 });
    expect(r.avisos.join(" ")).toMatch(/se ignoran participaciones, importe_eur y precio/);
  });
});
