// simulate_sale con productos que no están en el catálogo: el tipo sale de la fuente de precios (Morningstar separa fondos, ETF y acciones).
import { describe, expect, it } from "vitest";
import { cartera, excel, llamar } from "./ayuda.js";
import { Precios } from "../src/precios/index.js";
import type { Fetch } from "../src/precios/red.js";
import { ejecutarV2 } from "../src/tools-v2.js";
import { crearServidor } from "../src/servidor.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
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

describe("get_realized_gains fuera del catálogo: el tipo, de la fuente de precios", () => {
  // por el servidor MCP, como un cliente: cada herramienta pide (o no) precios a su manera
  const sesion = async (c: Cartera, fetch: Fetch) => {
    const [a, b] = InMemoryTransport.createLinkedPair();
    await crearServidor({ cartera: () => c, precios: new Precios({ fetch, ahora }), espacio: null }).connect(a);
    const cl = new Client({ name: "prueba", version: "1" });
    await cl.connect(b);
    return async (name: string, args = {}) => {
      const r = (await cl.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
      if (r.isError) throw new Error(r.content[0].text);
      return JSON.parse(r.content[0].text);
    };
  };
  // venta de 10 con pérdida de 200; 5 compradas 9 días antes siguen en cartera
  const fil = (compra2: string) =>
    excel([
      ["2025-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 5000, 0, 0],
      ["2025-05-05", "Compra", ACCION, "Iberdrola SA", 10, 200, "EUR", 2000, 0, 0],
      [compra2, "Compra", ACCION, "Iberdrola SA", 5, 190, "EUR", 950, 0, 0],
      ["2026-02-10", "Venta", ACCION, "Iberdrola SA", 10, 180, "EUR", 1800, 0, 0],
    ]);

  it("da lo mismo antes y después de get_positions, y no se rompe", async () => {
    const llamarA = await sesion(cartera(fil("2026-02-01")), red);
    const a = await llamarA("get_realized_gains");
    await llamarA("get_positions");
    const b = await llamarA("get_realized_gains");
    expect(a.datos.ventas[0]).toMatchObject({ tipo: "acción", ganancia_eur: -200, perdida_no_computable_eur: -100 });
    expect(b.datos).toEqual(a.datos);
  });

  it("simulate_sale de otro producto: el IRPF orientativo ya aplica la regla a la venta de la acción", async () => {
    const c = cartera(
      excel([
        ["2025-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 8000, 0, 0],
        ["2025-05-05", "Compra", ACCION, "Iberdrola SA", 10, 200, "EUR", 2000, 0, 0],
        ["2026-01-05", "Compra", FONDO, "Amundi Index MSCI World AE-C", 10, 200, "EUR", 2000, 0, 0],
        ["2026-02-01", "Compra", ACCION, "Iberdrola SA", 5, 190, "EUR", 950, 0, 0],
        ["2026-02-10", "Venta", ACCION, "Iberdrola SA", 10, 180, "EUR", 1800, 0, 0],
      ]),
    );
    // −200 de la venta, de los que 100 no computan, y +1000 del fondo (10 × (300 − 200))
    const r = await (await sesion(c, red))("simulate_sale", { isin: FONDO });
    expect(r.datos.irpf_orientativo).toMatchObject({ anio: 2026, ventas_perdida_no_computable_eur: -100, ganancias_computables_eur: 900 });
  });

  it("si el tipo llega después, la regla de recompra se recalcula", () => {
    // las 5 de octubre: dentro del año (fondo), fuera de los 2 meses (cotizado)
    const c = cartera(fil("2025-10-01"));
    expect(llamar(c, "get_realized_gains").datos.ventas[0].perdida_no_computable_eur).toBe(0);
    c.deMercado.set(ACCION, "fondo");
    expect(llamar(c, "get_realized_gains").datos.ventas[0].perdida_no_computable_eur).toBe(-100);
  });

  it("sin tipo, si las dos reglas dan lo mismo con los datos, se aplica en la venta y en el año", () => {
    // las 5 compradas 9 días antes están en los 2 meses y en el año: −100 que no computan sea lo que sea
    const r = llamar(cartera(fil("2026-02-01")), "get_realized_gains");
    expect(r.datos.ventas[0]).toMatchObject({ tipo: "sin clasificar", perdida_no_computable_eur: -100 });
    expect(r.datos.ventas[0].perdida_no_computable_segun_el_tipo).toBeUndefined();
    expect(r.datos.fiscal_por_anio[0]).toMatchObject({ ventas_perdida_no_computable_eur: -100, ganancias_computables_eur: -100 });
    expect(r.datos.pendiente_de_compensar_al_final.total_eur).toBe(-100);
    const av = r.avisos.join(" ");
    expect(av).toMatch(/Iberdrola SA: 100,00 € de la pérdida del 10-02-2026 no computan .* no se sabe si cotiza o es un fondo, pero con el año de los fondos sale lo mismo/);
    expect(av).not.toMatch(/eso cambia la regla|se cuenta entera/);
  });

  it("un ISIN no válido no se busca para saber el tipo", async () => {
    let pedidas = 0;
    const cuenta: Fetch = async (url) => {
      pedidas++;
      return red(url);
    };
    const MAL = "LU0000000AA1"; // el dígito de control no cuadra
    const c = cartera(
      excel([
        ["2025-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 5000, 0, 0],
        ["2025-05-05", "Compra", MAL, "Alfa Global", 10, 200, "EUR", 2000, 0, 0],
        ["2025-10-01", "Compra", MAL, "Alfa Global", 5, 190, "EUR", 950, 0, 0],
        ["2026-02-10", "Venta", MAL, "Alfa Global", 10, 180, "EUR", 1800, 0, 0],
      ]),
    );
    await (await sesion(c, cuenta))("get_realized_gains");
    expect(pedidas).toBe(0);
  });

  it("sin recompras en los datos pero con el plazo abierto: el tipo se busca antes, y sale lo mismo antes y después de get_positions", async () => {
    const solo = excel([
      ["2024-01-02", "Ingreso", "", "Aportación", "", "", "EUR", 5000, 0, 0],
      ["2024-01-05", "Compra", ACCION, "Iberdrola SA", 15, 200, "EUR", 3000, 0, 0],
      ["2026-02-10", "Venta", ACCION, "Iberdrola SA", 10, 180, "EUR", 1800, 0, 0],
    ]);
    const llamarA = await sesion(cartera(solo), red);
    const a = await llamarA("get_realized_gains");
    expect(a.datos.ventas[0]).toMatchObject({ tipo: "acción", perdida_no_computable_eur: 0 });
    expect(a.avisos.join(" ")).toMatch(/Iberdrola SA: si compró participaciones del mismo producto hasta el 10-04-2026 \(2 meses/);
    await llamarA("get_positions");
    const b = await llamarA("get_realized_gains");
    expect(b).toEqual(a);
    // sin red no se sabe el tipo: se dicen los dos plazos
    const s = await (await sesion(cartera(solo), caida))("get_realized_gains");
    expect(s.datos.ventas[0]).toMatchObject({ tipo: "sin clasificar", perdida_no_computable_eur: 0 });
    expect(s.avisos.join(" ")).toMatch(/después del 10-02-2026, donde acaban los datos, hasta el 10-04-2026 si cotiza .* o hasta el 10-02-2027 si es un fondo/);
  });

  it("sin red, si el tipo cambia la regla, lo dice con las dos cifras", async () => {
    // las 5 de octubre: dentro del año (fondo), fuera de los 2 meses (cotizado)
    const r = await (await sesion(cartera(fil("2025-10-01")), caida))("get_realized_gains");
    expect(r.datos.ventas[0]).toMatchObject({ tipo: "sin clasificar", perdida_no_computable_eur: 0, perdida_no_computable_segun_el_tipo: { si_cotiza_eur: 0, si_es_fondo_eur: -100 } });
    expect(r.avisos.join(" ")).toMatch(/Iberdrola SA: no se sabe si cotiza .* y eso cambia la regla de recompra/);
  });
});
