import { describe, expect, it } from "vitest";
import { cartera, excel, llamar } from "./ayuda.js";
import { coherencia } from "../src/core/coherencia.js";
import { redondear2 } from "../src/core/movimientos.js";

const F1 = "FONDO1ISIN01"; // fondo inventado, sin ficha
const F2 = "FONDO2ISIN02";

describe("Excel con otro formato", () => {
  it("acepta cabeceras con sinónimos, en otro orden y filas desordenadas", () => {
    const cab = ["Operación", "Fecha operación", "Nombre", "Código ISIN", "Títulos", "Valor liquidativo", "Moneda", "Gastos", "IRPF", "Importe"];
    const d = excel(
      [
        ["Compra", "15/01/2026", "Fondo Uno", F1, 10, 100, "EUR", 0, 0, 1000],
        ["Aportación", "10/01/2026", "Ingreso", "", "", "", "EUR", 0, 0, 2000],
      ],
      cab,
    );
    const c = cartera(d);
    expect(c.movs.map((m) => m.tipo)).toEqual(["Ingreso", "Compra"]);
    const r = llamar(c, "get_positions");
    expect(r.datos.efectivo_eur).toBe(1000);
    expect(r.datos.posiciones[0].valor_eur).toBe(1000);
  });

  it("calcula el importe si la fórmula viene sin valor, con el redondeo de Excel", () => {
    expect(redondear2(49 * 49.385)).toBe(2419.87);
    const d = excel([
      ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 5000, 0, 0],
      ["2026-01-02", "Compra", F1, "ETF", 49, 49.385, "EUR", null, 2, 0],
    ]);
    const c = cartera(d);
    expect(c.movs[1].importe).toBe(2419.87);
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(2578.13);
  });

  it("sin hoja de cuenta lo dice", () => {
    const c = cartera(excel([["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 100, 0, 0]]));
    expect(llamar(c, "get_overview").datos.cuenta).toMatch(/no trae hoja/);
  });

  it("falla con un mensaje claro si faltan columnas obligatorias", () => {
    expect(() => excel([["2026-01-01", "algo"]], ["Fecha", "Cosa"])).toThrow(/cabeceras de movimientos|columnas obligatorias/);
  });
});

describe("reglas de cálculo", () => {
  it("venta de fondo con plusvalía y retención: ganancia bruta, efectivo neto", () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 1000, 0, 0],
        ["2026-01-02", "Compra", F1, "Fondo", 10, 100, "EUR", 1000, 0, 0],
        ["2026-06-01", "Venta", F1, "Fondo", 10, 150, "EUR", 1500, 0, 95],
      ]),
    );
    const g = llamar(c, "get_realized_gains");
    expect(g.datos.ventas[0].ganancia_eur).toBe(500);
    expect(g.datos.ventas[0].retencion_eur).toBe(95);
    const p = llamar(c, "get_positions");
    expect(p.datos.efectivo_eur).toBe(1405);
    const r = llamar(c, "get_performance");
    expect(r.datos.ganancia_eur).toBe(500); // la retención es impuesto adelantado, no pérdida
    expect(r.datos.retenciones_eur).toBe(95);
  });

  it("una venta tras un traspaso consume primero los lotes heredados más antiguos", () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 3000, 0, 0],
        ["2026-01-02", "Compra", F1, "Origen", 10, 100, "EUR", 1000, 0, 0],
        ["2026-03-01", "Compra", F2, "Destino", 5, 200, "EUR", 1000, 0, 0],
        ["2026-04-01", "Traspaso salida", F1, "Origen", 10, 120, "EUR", 1200, 0, 0],
        ["2026-04-03", "Traspaso entrada", F2, "Destino", 6, 200, "EUR", 1200, 0, 0],
        ["2026-05-01", "Venta", F2, "Destino", 6, 210, "EUR", 1260, 0, 0],
      ]),
    );
    const v = llamar(c, "get_realized_gains").datos.ventas[0];
    expect(v.lotes_consumidos[0].fecha_compra).toBe("2026-01-02"); // heredado del origen
    expect(v.coste_fifo_eur).toBe(1000);
    expect(v.ganancia_eur).toBe(260);
    const t = llamar(c, "get_realized_gains").datos.traspasos[0];
    expect(t.plusvalia_diferida_eur).toBe(200);
    expect(t.tributa).toBe(false);
    const pos = llamar(c, "get_positions").datos.posiciones;
    expect(pos[0].participaciones).toBe(5);
    expect(pos[0].coste_fifo_eur).toBe(1000);
  });

  it("vender de más avisa y vende lo que hay", () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 1000, 0, 0],
        ["2026-01-02", "Compra", F1, "Fondo", 5, 100, "EUR", 500, 0, 0],
        ["2026-02-01", "Venta", F1, "Fondo", 8, 100, "EUR", 800, 0, 0],
      ]),
    );
    expect(c.avisosCarga.join(" ")).toMatch(/solo había 5/);
    expect(llamar(c, "get_positions").datos.posiciones).toHaveLength(0);
    expect(llamar(c, "get_realized_gains").datos.ventas[0].ganancia_eur).toBe(0); // 5/8 de 800 − 500
  });

  it("un traspaso sin entrada avisa y su valor sigue en el patrimonio", () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 1000, 0, 0],
        ["2026-01-02", "Compra", F1, "Fondo", 10, 100, "EUR", 1000, 0, 0],
        ["2026-02-01", "Traspaso salida", F1, "Fondo", 10, 100, "EUR", 1000, 0, 0],
      ]),
    );
    expect(c.avisosCarga.join(" ")).toMatch(/sin entrada/);
    const p = llamar(c, "get_positions");
    expect(p.datos.totales.traspasos_en_curso_eur).toBe(1000);
    expect(p.datos.totales.patrimonio_eur).toBe(1000);
  });

  it("los movimientos en otra divisa se excluyen y se avisa", () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 1000, 0, 0],
        ["2026-01-02", "Compra", F1, "Fondo USD", 10, 50, "USD", 500, 0, 0],
      ]),
    );
    expect(c.avisosCarga.join(" ")).toMatch(/otra divisa/);
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(1000);
    expect(llamar(c, "get_transactions").datos.total_movimientos).toBe(2);
  });

  it("avisa si la columna de saldo no cuadra", () => {
    const cab = [...["Fecha", "Tipo", "ISIN", "Producto", "Participaciones", "Precio", "Divisa", "Importe", "Comisión", "Retención IRPF"], "Saldo efectivo"];
    const c = cartera(
      excel(
        [
          ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 1000, 0, 0, 1000],
          ["2026-01-02", "Compra", F1, "Fondo", 1, 100, "EUR", 100, 0, 0, 950],
        ],
        cab,
      ),
    );
    expect(c.avisosCarga.join(" ")).toMatch(/no coincide con el recalculado/);
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(900);
  });

  it("toma el saldo inicial de un extracto", () => {
    const cab = ["Fecha", "Tipo", "ISIN", "Producto", "Participaciones", "Precio", "Divisa", "Importe", "Comisión", "Retención IRPF", "Saldo efectivo"];
    const c = cartera(excel([["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 100, 0, 0, 600]], cab));
    expect(c.avisosCarga.join(" ")).toMatch(/saldo de efectivo previo de 500/);
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(600);
    const r = llamar(c, "get_performance");
    expect(r.datos.patrimonio_inicial_eur).toBe(500);
    expect(r.datos.ganancia_eur).toBe(0);
  });

  it("un ISIN sin ficha sale como «sin clasificar»", () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 1000, 0, 0],
        ["2026-01-02", "Compra", F1, "Fondo raro", 10, 50, "EUR", 500, 0, 0],
      ]),
    );
    const g = llamar(c, "get_allocation", { por: "region" }).datos.reparto.map((x: any) => x.grupo);
    expect(g).toContain("sin clasificar");
    expect(llamar(c, "get_bank_view", { isin: F1 }).avisos.join(" ")).toMatch(/no tiene ficha/);
  });

  it("rentabilidad de un periodo corto: tasa del periodo, sin anualizar", () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 1000, 0, 0],
        ["2026-01-02", "Compra", F1, "Fondo", 10, 100, "EUR", 1000, 0, 0],
        ["2026-01-16", "Compra", F1, "Fondo", 0.000001, 111, "EUR", 0, 0, 0],
      ]),
    );
    const r = llamar(c, "get_performance");
    expect(r.datos.tir_anual_pct).toBeNull();
    expect(r.datos.tir_periodo_pct).toBeCloseTo(11, 1);
  });
});

describe("coherencia del informe", () => {
  it("un informe que nombra los productos es coherente", () => {
    const r = coherencia("inf", ["Posición: Vanguard U.S. 500 Stock Index Fund 7.000 €", "Fidelity MSCI World Index Fund P-ACC"], [
      { isin: "IE0032620787", nombre: "Vanguard U.S. 500 Stock Index Fund Investor EUR Acc" },
      { isin: "IE00BYX5NX33", nombre: "Fidelity MSCI World Index Fund P-ACC-EUR" },
    ]);
    expect(r.veredicto).toBe("coherente");
  });

  it("mencionar un índice suelto no basta", () => {
    const r = coherencia("inf", ["MSCI World (EUR) 1,63% S&P (USD)"], [{ isin: "IE00BYX5NX33", nombre: "Fidelity MSCI World Index Fund P-ACC-EUR" }]);
    expect(r.veredicto).toBe("de_otro_cliente");
  });
});

describe("esquemas de las herramientas", () => {
  it("las reglas piden avisar de lo que no sale de una herramienta", async () => {
    const { HERRAMIENTAS, INSTRUCCIONES } = await import("../src/tools.js");
    expect(INSTRUCCIONES).toContain("esto lo he calculado yo");
    expect(HERRAMIENTAS.find((h) => h.nombre === "get_overview")!.descripcion).toContain("esto lo he calculado yo");
  });

  it("nombres de herramienta y de parámetro que acepta la API de Claude (sin ñ ni tildes)", async () => {
    const { HERRAMIENTAS } = await import("../src/tools.js");
    const valido = /^[a-zA-Z0-9_.-]{1,64}$/;
    for (const h of HERRAMIENTAS) {
      expect(h.nombre).toMatch(valido);
      for (const k of Object.keys(h.esquema)) expect(k, `${h.nombre}.${k}`).toMatch(valido);
    }
  });

  it("las ganancias realizadas se filtran por año", () => {
    const c = cartera(
      excel([
        ["2025-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 1000, 0, 0],
        ["2025-01-02", "Compra", F1, "Fondo", 10, 100, "EUR", 1000, 0, 0],
        ["2025-06-01", "Venta", F1, "Fondo", 5, 120, "EUR", 600, 0, 0],
        ["2026-06-01", "Venta", F1, "Fondo", 5, 130, "EUR", 650, 0, 0],
      ]),
    );
    const v = llamar(c, "get_realized_gains", { anio: 2026 }).datos.ventas;
    expect(v).toHaveLength(1);
    expect(v[0].ganancia_eur).toBe(150);
  });
});
