import { beforeAll, describe, expect, it } from "vitest";
import { CAB, cartera, carteraReto, excel, llamar } from "./ayuda.js";
import { aFecha, aNumero } from "../src/core/movimientos.js";
import { coherencia } from "../src/core/coherencia.js";
import { Biblioteca } from "../src/core/documentos.js";
import { tipoPorNombre } from "../src/core/catalogo.js";
import type { Cartera } from "../src/tools.js";

// Excel que no son el del reto: lo que puede traer un banco cualquiera.
const A = "XX0000000001";
const B = "XX0000000002";
const ing = (f: string, x: number) => [f, "Ingreso", "", "Aportación", "", "", "EUR", x, 0, 0];

describe("números y fechas en texto", () => {
  it("lee números en formato español, inglés y con signos raros", () => {
    expect(aNumero("1.234,56")).toBe(1234.56);
    expect(aNumero("1,234.56")).toBe(1234.56);
    expect(aNumero("1,234,567.89")).toBe(1234567.89);
    expect(aNumero("1234,5")).toBe(1234.5);
    expect(aNumero("−500")).toBe(-500);
    expect(aNumero("(500)")).toBe(-500);
    const avisos: string[] = [];
    expect(aNumero("1.234", (t) => avisos.push(t))).toBe(1234);
    expect(avisos[0]).toMatch(/punto de miles/);
  });

  it("valida las fechas y acepta otros formatos", () => {
    expect(aFecha("2026-02-30")).toBeNull();
    expect(aFecha("2026-01-99")).toBeNull();
    expect(aFecha(1e15)).toBeNull();
    expect(aFecha("17/11/2025 10:30:00")).toBe("2025-11-17");
    expect(aFecha("2026/03/31")).toBe("2026-03-31");
    expect(aFecha("31/03/26")).toBe("2026-03-31");
    expect(aFecha("2026-03-31T00:00:00Z")).toBe("2026-03-31");
  });

  it("una fecha imposible en una herramienta da error", () => {
    const c = cartera(excel([ing("2026-01-01", 100)]));
    expect(() => llamar(c, "get_performance", { hasta: "2026-01-99" })).toThrow(/no válida/);
  });
});

describe("cabeceras y filas de otros bancos", () => {
  it("cabeceras largas, sin columna de importe ni de ISIN y ventas en negativo", () => {
    const cab = ["Fecha de operación", "Tipo de operación", "Nombre del producto", "Nº de participaciones", "Precio unitario (€)"];
    const c = cartera(
      excel(
        [
          ["2026-01-01", "Compra", "Fondo Uno", 10, 100],
          ["2026-02-01", "Venta", "Fondo Uno", -10, 120],
        ],
        cab,
      ),
    );
    expect(c.movs).toHaveLength(2);
    expect(c.avisosCarga.join(" ")).toMatch(/no tiene columna ISIN/);
    const g = llamar(c, "get_realized_gains").datos;
    expect(g.ventas[0].ganancia_eur).toBe(200);
    expect(llamar(c, "get_positions").datos.posiciones).toHaveLength(0);
  });

  it("«Importe comisión» es la comisión y «Saldo efectivo», el saldo", () => {
    const cab = ["Fecha", "Tipo", "ISIN", "Producto", "Participaciones", "Importe", "Importe comisión", "Saldo efectivo"];
    const c = cartera(
      excel(
        [
          ["2026-01-01", "Ingreso", "", "", "", 1000, 0, 1000],
          ["2026-01-02", "Compra", A, "Fondo A", 10, 500, 2, 498],
        ],
        cab,
      ),
    );
    expect(c.movs[1].comision).toBe(2);
    expect(c.movs[1].saldoHoja).toBe(498);
    expect(c.avisosCarga.filter((a) => /saldo/.test(a))).toHaveLength(0);
  });

  it("sin columna de precio valora con importe / participaciones y no se rompe", () => {
    const cab = ["Fecha", "Tipo", "ISIN", "Producto", "Participaciones", "Importe"];
    const c = cartera(
      excel(
        [
          ["2026-01-01", "Ingreso", "", "", "", 1000],
          ["2026-01-02", "Compra", A, "Fondo A", 10, 1000],
        ],
        cab,
      ),
    );
    const p = llamar(c, "get_positions").datos;
    expect(p.posiciones[0].valor_eur).toBe(1000);
    expect(p.posiciones[0].plusvalia_latente_eur).toBe(0);
    expect(() => llamar(c, "get_overview")).not.toThrow();
  });

  it("cita la fila real aunque haya filas en blanco", () => {
    const c = cartera(excel([ing("2026-01-01", 100), [], ing("2026-01-02", 50)]));
    expect(c.movs.map((m) => m.fila)).toEqual([2, 4]);
  });

  it("una hoja de lo más reciente a lo más antiguo, con saldo inicial", () => {
    const cab = [...CAB, "Saldo efectivo"];
    const c = cartera(
      excel(
        [
          ["2026-02-01", "Compra", A, "Fondo A", 5, 100, "EUR", 500, 0, 0, 1500],
          ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 1000, 0, 0, 2000],
        ],
        cab,
      ),
    );
    expect(c.avisosCarga.join(" ")).not.toMatch(/no coincide/);
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(1500);
  });

  it("dividendos y gastos mueven el efectivo y la ganancia", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 1000),
        ["2026-03-01", "Dividendo", A, "Fondo A", "", "", "EUR", 50, 0, 9.5],
        ["2026-04-01", "Comisión de custodia", "", "Custodia", "", "", "EUR", 10, 0, 0],
      ]),
    );
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(1030.5);
    expect(llamar(c, "get_overview").datos.totales_desde_el_inicio.dividendos_eur).toBe(50);
    expect(llamar(c, "get_performance").datos.ganancia_eur).toBe(40); // 50 − 10; la retención no es pérdida
  });

  it("un tipo desconocido avisa de que su dinero no entra", () => {
    const c = cartera(excel([ing("2026-01-01", 100), ["2026-01-02", "Permuta", "", "", "", "", "EUR", 5, 0, 0]]));
    expect(c.avisosCarga.join(" ")).toMatch(/no entra en las cuentas/);
  });

  it("los movimientos en otra divisa no se suman con los de euros", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 2000),
        ["2026-01-02", "Compra", A, "Fondo A", 5, 100, "EUR", 500, 2, 0],
        ["2026-01-03", "Compra", B, "ETF USD", 10, 100, "USD", 1000, 5, 0],
      ]),
    );
    const t = llamar(c, "get_transactions", { tipo: "Compra" });
    expect(t.datos.totales_por_tipo.Compra.importe_eur).toBe(500);
    expect(t.datos.movimientos[1].divisa).toBe("USD");
    expect(t.avisos.join(" ")).toMatch(/otra divisa/);
  });

  it("deduce el tipo de producto por el nombre si no hay ficha", () => {
    expect(tipoPorNombre("iShares Core MSCI EM IMI UCITS ETF")).toBe("ETF");
    expect(tipoPorNombre("WisdomTree Physical Gold ETC")).toBe("ETC");
    expect(tipoPorNombre("Amundi Index MSCI Europe Fund")).toBe("fondo");
    expect(tipoPorNombre("Banco Santander")).toBeNull();
  });
});

describe("traspasos raros", () => {
  it("un traspaso desde otra entidad cuenta como aportación, no como ganancia", () => {
    const c = cartera(excel([["2026-01-01", "Traspaso entrada", A, "Fondo A", 100, 100, "EUR", 10000, 0, 0]]));
    const r = llamar(c, "get_performance").datos;
    expect(r.aportaciones_eur).toBe(10000);
    expect(r.ganancia_eur).toBe(0);
    expect(llamar(c, "get_overview").datos.totales_desde_el_inicio.aportaciones_eur).toBe(10000);
  });

  it("un traspaso de un fondo comprado antes de lo que cubre la hoja no se pierde", () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Traspaso salida", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0],
        ["2026-01-03", "Traspaso entrada", B, "Fondo B", 20, 50, "EUR", 1000, 0, 0],
      ]),
    );
    const p = llamar(c, "get_positions").datos;
    expect(p.posiciones[0].participaciones).toBe(20);
    expect(p.totales.patrimonio_eur).toBe(1000);
    expect(llamar(c, "get_performance").datos.ganancia_eur).toBe(0);
  });

  it("traspaso del mismo día con la entrada encima de la salida", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 1000),
        ["2026-01-02", "Compra", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0],
        ["2026-02-01", "Traspaso entrada", B, "Fondo B", 20, 50, "EUR", 1000, 0, 0],
        ["2026-02-01", "Traspaso salida", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0],
      ]),
    );
    const p = llamar(c, "get_positions").datos;
    expect(p.totales.patrimonio_eur).toBe(1000);
    expect(p.totales.traspasos_en_curso_eur).toBe(0);
    expect(llamar(c, "get_performance").datos.ganancia_eur).toBe(0);
  });
});

describe("rentabilidad en casos límite", () => {
  it("todo el periodo en un mismo día no da una TIR absurda", () => {
    const c = cartera(excel([ing("2026-01-01", 1000), ["2026-01-10", "Retirada", "", "", "", "", "EUR", 1000, 0, 0], ing("2026-06-01", 1000)]));
    const r = llamar(c, "get_performance", { desde: "2026-02-01", hasta: "2026-06-01" }).datos;
    expect(r.ganancia_eur).toBe(0);
    expect(r.tir_periodo_pct).toBeNull();
  });

  it("un año natural completo son 365 días y se anualiza", () => {
    const c = cartera(
      excel([
        ing("2025-12-01", 1110),
        ["2025-12-02", "Compra", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0],
        ["2026-12-31", "Compra", A, "Fondo A", 1, 110, "EUR", 110, 0, 0],
      ]),
    );
    const r = llamar(c, "get_performance", { desde: "2026-01-01", hasta: "2026-12-31" }).datos;
    expect(r.dias).toBe(365);
    expect(r.tir_anual_pct).toBeCloseTo(9.01, 1); // (1000 + 1110 − 110) / 1110 sobre 1110 invertidos
  });

  it("el desglose de la ganancia no mezcla ventas anteriores al periodo", () => {
    const c = cartera(
      excel([
        ing("2025-01-01", 1000),
        ["2025-01-02", "Compra", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0],
        ["2025-06-01", "Venta", A, "Fondo A", 10, 150, "EUR", 1500, 0, 0],
        ["2025-06-02", "Retirada", "", "", "", "", "EUR", 1500, 0, 0],
        ing("2026-01-01", 1000),
        ["2026-01-02", "Compra", B, "Fondo B", 10, 100, "EUR", 1000, 0, 0],
        ["2026-03-01", "Compra", B, "Fondo B", 0.0001, 120, "EUR", 0.01, 0, 0],
      ]),
    );
    const r = llamar(c, "get_performance", { desde: "2026-01-01" }).datos;
    expect(r.ganancia_desglose.ganancia_realizada_en_ventas_eur).toBe(0);
    expect(r.ganancia_desglose.plusvalia_latente_eur).toBe(r.ganancia_eur);
  });

  it("el redondeo no se inventa una pérdida de un céntimo", () => {
    const c = cartera(excel([ing("2026-01-01", 5000), ["2026-01-02", "Compra", A, "ETF", 49, 49.385, "EUR", 2419.87, 0, 0]]));
    const p = llamar(c, "get_positions").datos.posiciones[0];
    expect(p.valor_eur).toBe(2419.87);
    expect(p.plusvalia_latente_eur).toBe(0);
  });
});

describe("simulación de venta", () => {
  it("toma el porcentaje de la frase de los fondos, no el primero que aparezca", () => {
    const fondo = "IE0032620787"; // fondo indexado del catálogo
    const c = cartera(
      excel(
        [ing("2026-01-01", 1000), ["2026-01-02", "Compra", fondo, "Vanguard U.S. 500", 10, 100, "EUR", 1000, 0, 0], ["2026-03-01", "Compra", fondo, "Vanguard U.S. 500", 0.01, 125, "EUR", 1.25, 0, 0]],
        CAB,
        [["Fiscalidad", "Los ETF tienen 0% de retención; los fondos tienen un 19% sobre la ganancia."]],
      ),
    );
    expect(llamar(c, "simulate_sale", { isin: fondo }).datos.retencion_pct).toBe(19);
  });
});

describe("documentos", () => {
  it("dos PDF con el mismo nombre en carpetas distintas no rompen", () => {
    const b = new Biblioteca([
      { fichero: "2025/informe.pdf", paginas: ["Hola"] },
      { fichero: "2026/informe.pdf", paginas: ["Adiós"] },
    ]);
    expect(b.info.map((d) => d.id)).toEqual(["2025/informe", "2026/informe"]);
  });

  it("un nombre con guion cuenta igual escrito con guion", () => {
    const r = coherencia("inf", ["Posición: Xetra-Gold ETC 1000 EUR"], [{ isin: "DE000A0S9GB0", nombre: "Xetra-Gold ETC (Xetra: 4GLD)" }]);
    expect(r.veredicto).toBe("coherente");
  });
});

describe("preguntas nuevas sobre el reto", () => {
  let c: Cartera;
  beforeAll(async () => {
    c = await carteraReto();
  });

  it("«Japón» o «Nvidia» no son productos de la cartera, solo temas relacionados", () => {
    for (const t of ["Japón", "Nvidia"]) {
      const r = llamar(c, "resolve_instrument", { texto: t });
      expect(r.datos.no_encontrado, t).toBe(true);
      expect(r.datos.relacionados_por_tema.length, t).toBeGreaterThan(0);
    }
  });

  it("coste medio por participación y comisiones totales ya calculadas", () => {
    const p = llamar(c, "get_positions").datos.posiciones.find((x: any) => x.isin === "IE00BMC38736");
    expect(p.coste_medio_por_participacion_eur).toBeCloseTo(56.56, 2);
    const t = llamar(c, "get_transactions", { isin: "el de semiconductores" }).datos;
    expect(t.comisiones_totales_eur).toBe(24);
  });

  it("ganancias realizadas de un solo producto", () => {
    const g = llamar(c, "get_realized_gains", { isin: "IE00BMC38736" }).datos;
    expect(g.ventas.every((v: any) => v.isin === "IE00BMC38736")).toBe(true);
    expect(g.totales.ventas_ganancia_neta_eur).toBe(894.01);
  });

  it("lo que opina el banco de algo que no tiene se busca como tema", () => {
    const r = llamar(c, "get_bank_view", { isin: "bonos high yield" });
    expect(r.datos.busquedas).toContain("bonos high yield");
  });
});

describe("segunda revisión: más Excel raros", () => {
  it("un dividendo con precio no cambia el precio ni el nombre de la posición", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 5000),
        ["2026-01-02", "Compra", A, "Fondo A", 100, 50, "EUR", 5000, 0, 0],
        ["2026-03-01", "Dividendo", A, "Dividendo Fondo A", "", 0.5, "EUR", 50, 0, 0],
        ["2026-04-01", "Gasto", A, "Custodia Fondo A", "", "", "EUR", 10, 0, 0],
      ]),
    );
    const p = llamar(c, "get_positions").datos.posiciones[0];
    expect(p.valor_eur).toBe(5000);
    expect(p.producto).toBe("Fondo A");
    expect(p.dividendos_cobrados_eur).toBe(50);
    expect(p.ganancia_total_en_este_producto_eur).toBe(50);
  });

  it("decide el formato de los números por toda la hoja", () => {
    const cab = ["Date", "Type", "ISIN", "Product", "Units", "Price", "Amount"];
    const c = cartera(
      excel(
        [
          ["2026-01-01", "Deposit", "", "", "", "", "10,000.00"],
          ["2026-01-02", "Buy", A, "Fund A", "12.345", "40.50", "499.97"],
          ["2026-01-03", "Buy", B, "Fund B", "0.500", "100.00", "1,500"],
        ],
        cab,
      ),
    );
    expect(c.movs.map((m) => m.tipo)).toEqual(["Ingreso", "Compra", "Compra"]);
    expect(c.movs[1].participaciones).toBe(12.345);
    expect(c.movs[2].participaciones).toBe(0.5);
    expect(c.movs[2].importe).toBe(1500);
    expect(aNumero("1.234,56 EUR")).toBe(1234.56);
    expect(aNumero("0.500")).toBe(0.5);
  });

  it("fechas a la americana y con el mes en letra", () => {
    const c = cartera(
      excel([
        ["01/02/2025", "Ingreso", "", "", "", "", "EUR", 1000, 0, 0],
        ["03/15/2025", "Retirada", "", "", "", "", "EUR", 100, 0, 0],
      ]),
    );
    expect(c.movs.map((m) => m.fecha)).toEqual(["2025-01-02", "2025-03-15"]);
    expect(aFecha("15-mar-2025")).toBe("2025-03-15");
  });

  it("tipos escritos como los escribe cada banco", () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Ingreso por transferencia", "", "", "", "", "EUR", 2000, 0, 0],
        ["2026-01-02", "Suscripción fondos", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0],
        ["2026-02-01", "Reembolso por traspaso", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0],
        ["2026-02-03", "Suscripción por traspaso", B, "Fondo B", 20, 50, "EUR", 1000, 0, 0],
        ["2026-03-01", "Traspaso", B, "Fondo B", -20, 50, "EUR", 1000, 0, 0],
        ["2026-03-02", "Traspaso", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0],
      ]),
    );
    expect(c.movs.map((m) => m.tipo)).toEqual(["Ingreso", "Compra", "Traspaso salida", "Traspaso entrada", "Traspaso salida", "Traspaso entrada"]);
    expect(llamar(c, "get_positions").datos.totales.patrimonio_eur).toBe(2000);
  });

  it("«Saldo participaciones» y «Tipo de activo» no se confunden con el saldo y el tipo", () => {
    const cab = ["Fecha", "Tipo de activo", "Tipo de movimiento", "ISIN", "Producto", "Participaciones", "Importe", "Saldo participaciones"];
    const c = cartera(excel([["2026-01-01", "Fondo", "Compra", A, "Fondo A", 100, 5000, 100]], cab));
    expect(c.movs[0].tipo).toBe("Compra");
    expect(c.movs[0].saldoHoja).toBeNull();
  });

  it("filas de título encima de la tabla no se toman por la cabecera", async () => {
    const XLSX = await import("xlsx");
    const { leerExcel } = await import("../src/carga-node.js");
    const wb = XLSX.utils.book_new();
    const hoja = XLSX.utils.aoa_to_sheet([["Extracto", "Fecha de emisión: 30/10/2026", "Tipo de cuenta: Fondos"], [], CAB, ing("2026-01-01", 100)]);
    XLSX.utils.book_append_sheet(wb, hoja, "Hoja1");
    const d = leerExcel(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }), "x.xlsx");
    expect(d.movimientos.filaCabecera).toBe(3);
  });

  it("un traspaso que tarda dos semanas no cuenta doble", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 5000),
        ["2026-01-02", "Compra", A, "Fondo A", 50, 100, "EUR", 5000, 0, 0],
        ["2026-03-03", "Traspaso salida", A, "Fondo A", 50, 110, "EUR", 5500, 0, 0],
        ["2026-03-17", "Traspaso entrada", B, "Fondo B", 110, 50, "EUR", 5500, 0, 0],
      ]),
    );
    const p = llamar(c, "get_positions").datos;
    expect(p.totales.patrimonio_eur).toBe(5500);
    expect(p.posiciones[0].coste_fifo_eur).toBe(5000);
  });

  it("dos traspasos a la vez se emparejan por el importe más parecido", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 11000),
        ["2026-01-02", "Compra", A, "Pequeño", 10, 100, "EUR", 1000, 0, 0],
        ["2026-01-02", "Compra", B, "Grande", 100, 100, "EUR", 10000, 0, 0],
        ["2026-04-15", "Traspaso salida", A, "Pequeño", 10, 100, "EUR", 1000, 0, 0],
        ["2026-04-15", "Traspaso salida", B, "Grande", 100, 100, "EUR", 10000, 0, 0],
        ["2026-04-16", "Traspaso entrada", "XX0000000003", "Destino Grande", 100, 100.5, "EUR", 10050, 0, 0],
        ["2026-04-17", "Traspaso entrada", "XX0000000004", "Destino Pequeño", 10, 97, "EUR", 970, 0, 0],
      ]),
    );
    const ps = llamar(c, "get_positions").datos.posiciones;
    expect(ps.find((x: any) => x.producto === "Destino Grande").coste_fifo_eur).toBe(10000);
  });

  it("el saldo inicial no se pierde al recolocar un traspaso del mismo día", () => {
    const cab = [...CAB, "Saldo efectivo"];
    const c = cartera(
      excel(
        [
          ["2026-01-01", "Ingreso", "", "", "", "", "EUR", 1000, 0, 0, 1500],
          ["2026-01-02", "Compra", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0, 500],
          ["2026-02-01", "Traspaso entrada", B, "Fondo B", 10, 100, "EUR", 1000, 0, 0, 500],
          ["2026-02-01", "Traspaso salida", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0, 500],
        ],
        cab,
      ),
    );
    expect(llamar(c, "get_positions").datos.totales.patrimonio_eur).toBe(1500);
  });

  it("sin columna ISIN, un nombre corto se encuentra y no da falsos positivos de coherencia", () => {
    const c = cartera(excel([["2026-01-01", "Compra", "Fondo A", 10, 100]], ["Fecha", "Tipo", "Producto", "Participaciones", "Precio"]));
    expect(llamar(c, "resolve_instrument", { texto: "Fondo A" }).datos.candidatos[0].isin).toBe("Fondo A");
    expect(coherencia("inf", ["Letras del Tesoro al 3%"], [{ isin: "Oro", nombre: "Oro" }]).veredicto).toBe("de_otro_cliente");
  });

  it("vender participaciones de antes de la hoja no se inventa ganancia", () => {
    const c = cartera(excel([ing("2026-01-01", 1000), ["2026-01-02", "Compra", A, "Fondo", 5, 100, "EUR", 500, 0, 0], ["2026-02-01", "Venta", A, "Fondo", 8, 100, "EUR", 800, 0, 0]]));
    expect(llamar(c, "get_performance").datos.ganancia_eur).toBe(0);
  });

  it("una hoja solo de compras no deja el efectivo en negativo", () => {
    const c = cartera(excel([["2026-01-01", "Compra", A, "Fondo", 10, 100, "EUR", 1000, 0, 0], ["2026-02-01", "Compra", A, "Fondo", 1, 120, "EUR", 120, 0, 0]]));
    const p = llamar(c, "get_positions");
    expect(p.datos.efectivo_eur).toBe(0);
    expect(p.datos.posiciones[0].peso_pct).toBe(100);
    expect(llamar(c, "get_performance").datos.ganancia_eur).toBe(200);
    expect(p.avisos.join(" ")).toMatch(/viene de fuera/);
  });

  it("la TIR no cuenta los meses con la cuenta vacía", () => {
    const c = cartera(
      excel([
        ing("2025-11-01", 1000),
        ["2025-11-10", "Retirada", "", "", "", "", "EUR", 1000, 0, 0],
        ing("2026-07-01", 1000),
        ["2026-07-02", "Compra", A, "Fondo", 10, 100, "EUR", 1000, 0, 0],
        ["2026-10-30", "Compra", A, "Fondo", 0.0001, 110, "EUR", 0.01, 0, 0],
      ]),
    );
    const r = llamar(c, "get_performance", { desde: "2026-01-01", hasta: "2026-10-30" }).datos;
    expect(r.tir_periodo_pct).toBeCloseTo(10, 0);
  });

  it("retención de fondos en textos fiscales enrevesados", async () => {
    const { retencionFondos } = await import("../src/tools.js");
    expect(retencionFondos("Retención del 0% en ETFs y del 19% en fondos sobre la ganancia.")).toBe(0.19);
    expect(retencionFondos("Los fondos tienen una comisión de gestión del 0,20 % y una retención del 19 % sobre la ganancia.")).toBe(0.19);
    expect(retencionFondos("Retención del 19.5% en fondos.")).toBe(0.195);
    expect(retencionFondos("Los ETF tienen 0% de retención; los fondos tienen un 19% sobre la ganancia.")).toBe(0.19);
    expect(retencionFondos("Sin información.")).toBeNull();
    expect(tipoPorNombre("JPMorgan Funds - US Technology A EUR")).toBe("fondo");
  });

  it("los avisos sobre los datos salen en todas las herramientas", () => {
    const c = cartera(excel([["2026-01-01", "Ingreso", "", "", "", "", "USD", 1000, 0, 0], ing("2026-01-02", 10)]));
    expect(llamar(c, "get_positions").avisos.join(" ")).toMatch(/otra divisa/);
  });

  it("«€» y «Euros» son euros; una compra sin ISIN toma el de su nombre", () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Ingreso", "", "", "", "", "€", 2000, 0, 0],
        ["2026-01-02", "Compra", A, "Fondo A", 10, 100, "Euros", 1000, 0, 0],
        ["2026-01-03", "Compra", "", "Fondo A", 10, 100, "EUR", 1000, 0, 0],
      ]),
    );
    const p = llamar(c, "get_positions").datos;
    expect(p.posiciones[0].participaciones).toBe(20);
    expect(p.efectivo_eur).toBe(0);
  });

  it("si un nombre vale para varios productos, lo dice en vez de elegir uno", async () => {
    const c2 = await carteraReto();
    expect(() => llamar(c2, "simulate_sale", { isin: "Vanguard" })).toThrow(/varios productos/);
  });
});

describe("tercera revisión", () => {
  const C = "XX0000000003";
  const compraA = ["2026-01-02", "Compra", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0];

  it("un traspaso se empareja con la entrada de importe parecido, no con cualquiera", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 1000),
        compraA,
        ["2026-02-01", "Traspaso salida", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0],
        ["2026-02-02", "Traspaso entrada", B, "Fondo B", 30, 100, "EUR", 3000, 0, 0],
        ["2026-02-05", "Traspaso entrada", C, "Fondo C", 10, 100, "EUR", 1000, 0, 0],
      ]),
    );
    const f = llamar(c, "get_cash_flows", { agrupar: "anio" });
    expect(f.datos.totales.aportaciones_en_especie_eur).toBe(3000);
    expect(f.avisos.join(" ")).toMatch(/traspaso desde otra entidad/);
    const p = llamar(c, "get_positions").datos;
    expect(p.totales.traspasos_en_curso_eur).toBe(0);
    expect(p.totales.patrimonio_eur).toBe(4000);
    expect(llamar(c, "get_performance").datos.ganancia_eur).toBe(0);
  });

  it("la entrada puede ir hasta tres días antes que la salida", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 1000),
        compraA,
        ["2026-01-30", "Traspaso entrada", B, "Fondo B", 20, 50, "EUR", 1000, 0, 0],
        ["2026-02-01", "Traspaso salida", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0],
      ]),
    );
    expect(llamar(c, "get_overview").datos.totales_desde_el_inicio.de_ellas_no_en_efectivo_eur).toBe(0);
    expect(llamar(c, "get_positions").datos.totales.patrimonio_eur).toBe(1000);
  });

  it("una salida que no vuelve en más de un mes cuenta como retirada, no como traspaso en curso", () => {
    const filas = [ing("2026-01-01", 1000), compraA, ["2026-02-01", "Traspaso salida", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0]];
    const pronto = cartera(excel([...filas, ing("2026-02-10", 1)]));
    expect(llamar(pronto, "get_positions").datos.totales.traspasos_en_curso_eur).toBe(1000);
    const tarde = cartera(excel([...filas, ing("2026-04-01", 1)]));
    expect(llamar(tarde, "get_positions").datos.totales.traspasos_en_curso_eur).toBe(0);
    const o = llamar(tarde, "get_overview").datos.totales_desde_el_inicio;
    expect(o.retiradas_eur).toBe(1000);
    expect(o.de_ellas_traspasos_a_otra_entidad_eur).toBe(1000);
    expect(llamar(tarde, "get_cash_flows", { agrupar: "anio" }).datos.totales.traspasos_a_otra_entidad_eur).toBe(1000);
    expect(llamar(tarde, "get_performance").datos.ganancia_eur).toBe(0);
  });

  it("un número con punto que cuadra con participaciones × precio se lee como decimal", () => {
    const c = cartera(excel([["2026-01-02", "Compra", A, "Fondo", "48.123", "10,00", "EUR", "481,23", 0, 0]]));
    expect(c.movs[0].participaciones).toBeCloseTo(48.123, 6);
  });

  it("si toda la cartera es de compras, el aviso no habla de traspasos", () => {
    const c = cartera(excel([compraA]));
    const f = llamar(c, "get_cash_flows");
    expect(f.avisos.join(" ")).toMatch(/compra pagada desde fuera/);
    expect(f.avisos.join(" ")).not.toMatch(/otra entidad/);
  });

  it("intereses deudores restan y una devolución de comisiones suma", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 1000),
        ["2026-02-01", "Intereses deudores", "", "", "", "", "EUR", 5, 0, 0],
        ["2026-03-01", "Devolución de comisiones", "", "", "", "", "EUR", 2, 0, 0],
      ]),
    );
    expect(c.movs.map((m) => m.tipo)).toEqual(["Ingreso", "Gasto", "Gasto"]);
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(997);
  });

  it("una retención en fila aparte resta y una transferencia va según su signo", () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Transferencia", "", "", "", "", "EUR", 1000, 0, 0],
        ["2026-02-01", "Transferencia", "", "", "", "", "EUR", -200, 0, 0],
        ["2026-03-01", "Retención IRPF", "", "", "", "", "EUR", 19, 0, 0],
      ]),
    );
    expect(c.movs.map((m) => m.tipo)).toEqual(["Ingreso", "Retirada", "Retención"]);
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(781);
    const o = llamar(c, "get_overview").datos.totales_desde_el_inicio;
    expect(o.aportaciones_eur).toBe(1000);
    expect(o.retiradas_eur).toBe(200);
  });

  it("«Importe en divisa» no se toma como la columna de divisa", () => {
    const cab = ["Fecha", "Tipo", "ISIN", "Producto", "Participaciones", "Precio", "Importe en divisa", "Importe EUR"];
    const c = cartera(excel([["2026-01-01", "Ingreso", "", "", "", "", 1100, 1000]], cab));
    expect(c.movs[0].divisa).toBe("EUR");
    expect(c.movs[0].importe).toBe(1000);
  });

  it("una venta sin participaciones las saca del importe y el precio", () => {
    const c = cartera(excel([ing("2026-01-01", 1000), compraA, ["2026-02-01", "Venta", A, "Fondo A", "", 125, "EUR", 500, 0, 0]]));
    expect(llamar(c, "get_positions").datos.posiciones[0].participaciones).toBe(6);
    expect(llamar(c, "get_realized_gains").datos.ventas[0].ganancia_eur).toBe(100);
  });

  it("simula vender toda la cartera y vender a un precio supuesto", async () => {
    const r = await carteraReto();
    const pos = llamar(r, "get_positions").datos;
    const todo = llamar(r, "simulate_sale", { isin: "todo" }).datos;
    expect(todo.productos).toHaveLength(pos.posiciones.length);
    expect(todo.importe_bruto_eur).toBe(pos.totales.valor_invertido_eur);
    const isin = pos.posiciones[0].isin;
    const s = llamar(r, "simulate_sale", { isin, participaciones: 1, precio: 1000 });
    expect(s.datos.importe_bruto_eur).toBe(1000);
    expect(s.datos.precio_supuesto).toBe(true);
    expect(s.avisos.join(" ")).toMatch(/precio que se ha indicado/);
  });

  it("filtrar por «Traspaso» da las salidas y las entradas", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 1000),
        compraA,
        ["2026-02-01", "Traspaso salida", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0],
        ["2026-02-02", "Traspaso entrada", B, "Fondo B", 20, 50, "EUR", 1000, 0, 0],
      ]),
    );
    expect(llamar(c, "get_transactions", { tipo: "Traspaso" }).datos.total_movimientos).toBe(2);
  });

  it("la opinión del banco avisa si el nombre vale para varios productos", async () => {
    const r = await carteraReto();
    expect(llamar(r, "get_bank_view", { isin: "Vanguard" }).avisos.join(" ")).toMatch(/varios productos/);
  });
});

describe("cuarta revisión", () => {
  const C = "XX0000000003";
  const compraA = ["2026-01-02", "Compra", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0];
  const salidaA = ["2026-02-01", "Traspaso salida", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0];

  it("un periodo que empieza con un traspaso en curso que ya no vuelve no da una pérdida", () => {
    const c = cartera(excel([ing("2026-01-01", 1000), compraA, salidaA, ing("2026-02-10", 500), ing("2026-06-01", 1)]));
    const r = llamar(c, "get_performance", { desde: "2026-02-10", hasta: "2026-06-01" }).datos;
    expect(r.ganancia_eur).toBe(0);
    expect(llamar(c, "get_performance").datos.ganancia_eur).toBe(0);
    // a mitad del plazo sigue en curso, y el flujo de salida cae cuando se da por ido
    expect(llamar(c, "get_positions", { fecha: "2026-02-15" }).datos.totales.traspasos_en_curso_eur).toBe(1000);
    const meses = llamar(c, "get_cash_flows").datos.periodos;
    expect(meses.find((p: any) => p.periodo === "2026-02").traspasos_a_otra_entidad_eur).toBeUndefined();
  });

  it("un traspaso repartido en dos fondos hereda el coste entre los dos", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 1000),
        compraA,
        ["2026-03-01", "Traspaso salida", A, "Fondo A", 10, 200, "EUR", 2000, 0, 0],
        ["2026-03-03", "Traspaso entrada", B, "Fondo B", 10, 100, "EUR", 1000, 0, 0],
        ["2026-03-03", "Traspaso entrada", C, "Fondo C", 10, 100, "EUR", 1000, 0, 0],
      ]),
    );
    const p = llamar(c, "get_positions").datos;
    expect(p.totales.coste_fifo_eur).toBe(1000);
    expect(p.totales.patrimonio_eur).toBe(2000);
    expect(p.totales.traspasos_en_curso_eur).toBe(0);
    const o = llamar(c, "get_overview").datos.totales_desde_el_inicio;
    expect(o.aportaciones_eur).toBe(1000);
    expect(o.retiradas_eur).toBe(0);
    expect(llamar(c, "simulate_sale", { isin: "todo" }).datos.ganancia_estimada_eur).toBe(1000);
  });

  it("a igual importe, la entrada posterior gana a una anterior a la salida", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 1000),
        compraA,
        ["2026-01-30", "Traspaso entrada", B, "Fondo Externo", 10, 100, "EUR", 1000, 0, 0],
        salidaA,
        ["2026-02-02", "Traspaso entrada", C, "Fondo Real", 10, 100, "EUR", 1000, 0, 0],
      ]),
    );
    expect(llamar(c, "get_realized_gains").datos.traspasos[0].a).toBe("Fondo Real");
  });

  it("una entrada adelantada no da un falso aviso de saldo ni mueve la fecha de corte", () => {
    const cab = [...CAB, "Saldo efectivo"];
    const c = cartera(
      excel(
        [
          [...ing("2026-01-01", 1000), 1000],
          [...compraA, 0],
          ["2026-01-30", "Traspaso entrada", B, "Fondo B", 20, 50, "EUR", 1000, 0, 0, 0],
          [...ing("2026-01-31", 500), 500],
          [...salidaA, 500],
        ],
        cab,
      ),
    );
    expect(llamar(c, "get_positions").avisos.join(" ")).not.toMatch(/no coincide/);
    const d = cartera(
      excel([
        ing("2025-12-01", 2000),
        ["2025-12-02", "Compra", C, "Fondo C", 6, 100, "EUR", 600, 0, 0],
        ["2025-12-31", "Traspaso salida", C, "Fondo C", 6, 100, "EUR", 600, 0, 0],
        compraA,
        ["2026-01-30", "Traspaso entrada", B, "Fondo B", 20, 50, "EUR", 1000, 0, 0],
        salidaA,
      ]),
    );
    expect(llamar(d, "get_positions").datos.totales.traspasos_en_curso_eur).toBe(0);
    expect(llamar(d, "get_overview").datos.totales_desde_el_inicio.de_ellas_traspasos_a_otra_entidad_eur).toBe(600);
  });

  it("en una hoja con signo, los gastos y los intereses van según su signo", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 2000),
        ["2026-01-02", "Compra", A, "Fondo A", 10, 100, "EUR", -1000, 0, 0],
        ["2026-02-01", "Comisión custodia", "", "", "", "", "EUR", -5, 0, 0],
        ["2026-02-05", "Devolución comisión custodia", "", "", "", "", "EUR", 5, 0, 0],
        ["2026-02-06", "Retrocesión de comisiones", "", "", "", "", "EUR", 2, 0, 0],
        ["2026-03-01", "Liquidación de intereses", "", "", "", "", "EUR", -3, 0, 0],
      ]),
    );
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(999);
  });

  it("variantes de devoluciones, intereses negativos, IRPF y transferencias", () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Transferencia SEPA", "", "", "", "", "EUR", 1000, 0, 0],
        ["2026-01-02", "Devolución comisiones", "", "", "", "", "EUR", 5, 0, 0],
        ["2026-01-03", "Fee refund", "", "", "", "", "EUR", 3, 0, 0],
        ["2026-01-04", "Intereses negativos", "", "", "", "", "EUR", 4, 0, 0],
        ["2026-01-05", "IRPF", "", "", "", "", "EUR", 10, 0, 0],
      ]),
    );
    expect(c.movs.map((m) => m.tipo)).toEqual(["Ingreso", "Gasto", "Gasto", "Gasto", "Retención"]);
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(994);
  });

  it("el impuesto sobre transacciones financieras es un gasto, no una retención", () => {
    const c = cartera(excel([ing("2026-01-01", 1000), ["2026-01-02", "Impuesto sobre transacciones financieras", "", "", "", "", "EUR", 1.98, 0, 0]]));
    expect(c.movs[1].tipo).toBe("Gasto");
    expect(llamar(c, "get_performance").datos.ganancia_eur).toBe(-1.98);
  });

  it("las filas de retención cuentan en el total de get_transactions, también con la cifra en su columna", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 1000),
        ["2026-02-01", "Retención IRPF", "", "", "", "", "EUR", 19, 0, 0],
        ["2026-03-01", "Retención IRPF", "", "", "", "", "EUR", "", 0, 1],
      ]),
    );
    expect(llamar(c, "get_transactions").datos.retenciones_totales_eur).toBe(20);
    expect(llamar(c, "get_overview").datos.totales_desde_el_inicio.retenciones_eur).toBe(20);
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(980);
  });

  it("columnas de divisa e importe con nombres compuestos", () => {
    const base = ["Fecha", "Tipo", "ISIN", "Producto", "Participaciones", "Precio"];
    const usd = cartera(excel([["2026-01-01", "Ingreso", "", "", "", "", "USD", 1000]], [...base, "Divisa importe", "Importe"]));
    expect(usd.movs[0].divisa).toBe("USD");
    const soloDivisa = cartera(excel([["2026-01-01", "Ingreso", "", "", "", "", "EUR", 1000]], [...base, "Divisa", "Importe en divisa"]));
    expect(soloDivisa.movs[0].importe).toBe(1000);
    const efectivo = cartera(excel([["2026-01-01", "Ingreso", "", "", "", "", 1100, 1000]], [...base, "Efectivo en divisa", "Importe EUR"]));
    expect(efectivo.movs[0].divisa).toBe("EUR");
    expect(efectivo.movs[0].importe).toBe(1000);
    const operacion = cartera(excel([["2026-01-01", "Ingreso", "", "", "", "", "USD", 1000]], [...base, "Divisa operación", "Importe"]));
    expect(operacion.movs[0].divisa).toBe("USD");
  });

  it("números ambiguos: con paréntesis, en el importe, y sin tocar nada si no cuadran", () => {
    const c = cartera(
      excel([
        ["2026-01-02", "Compra", A, "Fondo A", "48.123", "10,00", "EUR", "481,23", 0, 0],
        ["2026-02-02", "Venta", A, "Fondo A", "(48.123)", "10,00", "EUR", "481,23", 0, 0],
      ]),
    );
    expect(c.movs[1].participaciones).toBeCloseTo(48.123, 6);
    expect(c.movs[1].tipo).toBe("Venta");
    const imp = cartera(excel([["2026-01-02", "Compra", A, "Fondo A", "10", "150", "EUR", "1,500", 0, 0]]));
    expect(imp.movs[0].importe).toBe(1500);
    const raro = cartera(excel([["2026-01-02", "Compra", A, "Fondo A", "1.000", "100", "EUR", "500", 0, 0]]));
    expect(raro.movs[0].participaciones).toBe(1000);
    expect(raro.avisosCarga.join(" ")).toMatch(/punto de miles/);
  });

  it("sin participaciones: también en traspasos, y una venta total no deja restos", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 1000),
        ["2026-01-02", "Compra", A, "Fondo A", "", 100, "EUR", 1000, 0, 0],
        ["2026-02-01", "Traspaso salida", A, "Fondo A", "", 110, "EUR", 1100, 0, 0],
        ["2026-02-02", "Traspaso entrada", B, "Fondo B", "", 55, "EUR", 1100, 0, 0],
      ]),
    );
    const p = llamar(c, "get_positions").datos;
    expect(p.posiciones.map((x: any) => x.isin)).toEqual([B]);
    expect(p.posiciones[0].participaciones).toBe(20);
    const v = cartera(
      excel([
        ing("2026-01-01", 1000),
        ["2026-01-02", "Compra", A, "Fondo A", 81.000518, 12.3456, "EUR", 1000, 0, 0],
        ["2026-03-01", "Venta", A, "Fondo A", "", 13.4567, "EUR", 1090, 0, 0],
      ]),
    );
    expect(llamar(v, "get_positions").datos.posiciones).toHaveLength(0);
    expect(llamar(v, "get_overview").datos.totales_desde_el_inicio.de_ellas_no_en_efectivo_eur).toBe(0);
  });

  it("vender «toda mi cartera» da también el efectivo que ya tiene y el total", async () => {
    const r = await carteraReto();
    const s = llamar(r, "simulate_sale", { isin: "toda mi cartera" }).datos;
    expect(s.efectivo_que_ya_tiene_eur).toBe(927);
    expect(s.efectivo_total_tras_vender_eur).toBe(Math.round((s.efectivo_que_recibiria_eur + 927) * 100) / 100);
    expect(llamar(r, "simulate_sale", { isin: "todas las posiciones" }).datos.productos.length).toBeGreaterThan(1);
  });
});

describe("quinta revisión", () => {
  const C = "XX0000000003";
  const D = "XX0000000004";
  const fila = (f: string, tipo: string, x: unknown, ret: unknown = 0) => [f, tipo, "", "", "", "", "EUR", x, 0, ret];

  it("«Impuestos» a secas es una retención, y su devolución la resta", () => {
    const c = cartera(excel([ing("2026-01-01", 1000), fila("2026-02-01", "Impuestos", 19), fila("2026-02-02", "Impuesto extranjero", 15), fila("2026-03-01", "Devolución IRPF", 5)]));
    expect(c.movs.map((m) => m.tipo)).toEqual(["Ingreso", "Retención", "Retención", "Retención"]);
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(971);
    expect(llamar(c, "get_overview").datos.totales_desde_el_inicio.retenciones_eur).toBe(29);
  });

  it("transferencias: las de valores no son dinero y «enviada» resta aunque vaya en positivo", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 1000),
        ["2026-01-02", "Transferencia de valores", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0],
        fila("2026-01-03", "Transferencia de valores", 300),
        fila("2026-01-04", "Transferencia enviada", 300),
        fila("2026-01-05", "Transferencia SEPA emitida", 100),
        fila("2026-01-06", "Transferencia bancaria saliente", 50),
      ]),
    );
    expect(c.movs.map((m) => m.tipo)).toEqual(["Ingreso", "Retirada", "Retirada", "Retirada"]);
    expect(c.avisosCarga.join(" ")).toMatch(/desconocido «Transferencia de valores»/);
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(550);
  });

  it("una sola fila negativa no convierte la hoja en «con signo»", () => {
    const c = cartera(excel([ing("2026-01-01", 2000), compraFila(), fila("2026-02-01", "Comisión custodia", 12), fila("2026-02-02", "Reintegro", -500)]));
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(488);
    const s = cartera(excel([ing("2026-01-01", 1000), fila("2026-02-01", "Comisión custodia", -5), fila("2026-02-05", "Devolución comisión custodia", 5)]));
    expect(llamar(s, "get_positions").datos.efectivo_eur).toBe(1000);
  });

  it("el mes en que un traspaso se da por ido sale en la tabla aunque no tenga movimientos", () => {
    const c = cartera(excel([ing("2026-01-01", 1000), compraFila(), ["2026-01-31", "Traspaso salida", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0], ing("2026-04-10", 5)]));
    const marzo = llamar(c, "get_cash_flows").datos.periodos.find((p: any) => p.periodo === "2026-03");
    expect(marzo.traspasos_a_otra_entidad_eur).toBe(1000);
    expect(marzo.saldo_efectivo_al_cierre_eur).toBe(0);
  });

  it("un reparto en dos no se lleva la entrada de otro traspaso", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 3000),
        ["2026-01-02", "Compra", A, "Fondo A", 20, 100, "EUR", 2000, 0, 0],
        ["2026-01-03", "Compra", D, "Fondo D", 10, 100, "EUR", 1000, 0, 0],
        ["2026-03-01", "Traspaso salida", A, "Fondo A", 20, 100, "EUR", 2000, 0, 0],
        ["2026-03-02", "Traspaso entrada", B, "Fondo B", 10, 100, "EUR", 1000, 0, 0],
        ["2026-03-03", "Traspaso salida", D, "Fondo D", 10, 100, "EUR", 1000, 0, 0],
        ["2026-03-04", "Traspaso entrada", C, "Fondo C", 10, 100, "EUR", 1000, 0, 0],
      ]),
    );
    const t = llamar(c, "get_realized_gains").datos.traspasos;
    expect(t.find((x: any) => x.de === "Fondo D").a).toBe("Fondo C");
  });

  it("un traspaso repartido sale al preguntar por cualquiera de sus dos destinos", () => {
    const c = cartera(
      excel([
        ing("2026-01-01", 1000),
        compraFila(),
        ["2026-03-01", "Traspaso salida", A, "Fondo A", 10, 200, "EUR", 2000, 0, 0],
        ["2026-03-03", "Traspaso entrada", B, "Fondo B", 10, 100, "EUR", 1000, 0, 0],
        ["2026-03-03", "Traspaso entrada", C, "Fondo C", 20, 50, "EUR", 1000, 0, 0],
      ]),
    );
    expect(llamar(c, "get_realized_gains", { isin: C }).datos.traspasos).toHaveLength(1);
  });

  it("un dividendo anulado resta del dividendo, no es una comisión", () => {
    const c = cartera(excel([ing("2026-01-01", 1000), fila("2026-02-01", "Dividendo", 20), fila("2026-02-02", "Dividendo", -20)]));
    const o = llamar(c, "get_overview").datos.totales_desde_el_inicio;
    expect(o.dividendos_eur).toBe(0);
    expect(o.comisiones_eur).toBe(0);
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(1000);
  });

  it("una retención con importe 0 o repetida en su columna cuenta una vez", () => {
    const c = cartera(excel([ing("2026-01-01", 1000), fila("2026-02-01", "Retención IRPF", 0, 19), fila("2026-03-01", "Retención IRPF", 10, 10)]));
    expect(llamar(c, "get_positions").datos.efectivo_eur).toBe(971);
    expect(llamar(c, "get_transactions").datos.retenciones_totales_eur).toBe(29);
    expect(llamar(c, "get_overview").datos.totales_desde_el_inicio.retenciones_eur).toBe(29);
  });

  it("cabeceras de divisa e importe raras", () => {
    const soloEnDivisa = cartera(excel([["2026-01-01", "Ingreso", "Aporte", "EUR", 1000]], ["Fecha", "Tipo", "Concepto", "Divisa", "Importe en divisa"]));
    expect(soloEnDivisa.movs[0].importe).toBe(1000);
    const base = ["Fecha", "Tipo", "ISIN", "Producto", "Participaciones", "Precio"];
    const total = cartera(excel([["2026-01-01", "Ingreso", "", "", "", "", 1000, "EUR", 1000]], [...base, "Total en divisa", "Divisa operación", "Importe"]));
    expect(total.movs[0].divisa).toBe("EUR");
    const tipoMoneda = cartera(excel([["2026-01-01", "Ingreso", "", "", "", "", "USD", 1000]], [...base, "Tipo de moneda", "Importe"]));
    expect(tipoMoneda.movs[0].divisa).toBe("USD");
  });

  it("si dos lecturas de un número cuadran, se mantiene el aviso", () => {
    const c = cartera(excel([["2026-01-02", "Compra", A, "Fondo A", "1.000", "10", "EUR", "10.000", 0, 0]]));
    expect(c.avisosCarga.join(" ")).toMatch(/punto de miles/);
  });

  it("«vender todo» es toda la cartera; «All World» o «todo el fondo X» no", async () => {
    const r = await carteraReto();
    expect(llamar(r, "simulate_sale", { isin: "vender todo" }).datos.productos.length).toBeGreaterThan(1);
    expect(() => llamar(r, "simulate_sale", { isin: "All World" })).toThrow();
    expect(llamar(r, "simulate_sale", { isin: "todo el Vanguard U.S. 500" }).datos.isin).toBe("IE0032620787");
  });
});

function compraFila() {
  return ["2026-01-02", "Compra", A, "Fondo A", 10, 100, "EUR", 1000, 0, 0];
}
