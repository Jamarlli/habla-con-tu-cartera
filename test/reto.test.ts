import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { carteraReto, datosReto, llamar, catalogo } from "./ayuda.js";
import { Cartera } from "../src/tools.js";
import empaquetado from "../src/generated/datos.json" with { type: "json" };
import type { Datos } from "../src/core/types.js";

const esperado = JSON.parse(readFileSync("test/fixtures/esperado-reto.json", "utf8"));
const cerca = (a: number, b: number, tol = 0.005) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe("cifras del reto (contra el oráculo en Python)", async () => {
  const c = await carteraReto();

  it("lee 77 movimientos con fechas de calendario sin desfase", () => {
    expect(c.movs.length).toBe(77);
    expect(c.primera).toBe("2025-11-17");
    expect(c.corte).toBe("2026-10-30");
    expect(c.movs.find((m) => m.fila === 7)!.importe).toBe(2419.87);
  });

  it("no hay avisos de carga salvo el del informe de otro cliente", () => {
    expect(c.avisosCarga.length).toBe(1);
    expect(c.avisosCarga[0]).toMatch(/otro cliente/);
  });

  it("posiciones a fecha de corte", () => {
    const r = llamar(c, "get_positions");
    const pos = r.datos.posiciones as any[];
    expect(pos.length).toBe(5);
    for (const p of pos) {
      const e = esperado.total.posiciones[p.isin];
      expect(e, p.isin).toBeTruthy();
      cerca(p.participaciones, e.participaciones, 1e-6);
      cerca(p.coste_fifo_eur, e.coste);
      cerca(p.valor_eur, e.valor);
      expect(p.fecha_precio).toBe(e.fecha_precio);
    }
    cerca(r.datos.efectivo_eur, 927);
    cerca(r.datos.totales.patrimonio_eur, esperado.total.patrimonio);
    expect(r.datos.posiciones_cerradas.map((x: any) => x.isin).sort()).toEqual(["DE000A0S9GB0", "FR0010149120"]);
    expect(r.avisos.join(" ")).toMatch(/Sin precios de mercado: cada producto se valora con el precio de su última operación/);
  });

  it("realizados: S&P −8,07, VanEck +894,01, oro −43,42 (calculados aparte)", () => {
    const r = llamar(c, "get_realized_gains");
    const g = Object.fromEntries((r.datos.ventas as any[]).map((v) => [v.fecha, v.ganancia_eur]));
    expect(g["2026-03-31"]).toBe(-8.07);
    expect(g["2026-06-30"]).toBe(894.01);
    expect(g["2026-10-15"]).toBe(-43.42);
    expect(r.datos.totales.ventas_ganancia_neta_eur).toBe(842.52);
    expect(r.datos.traspasos[0].plusvalia_diferida_eur).toBe(-0.99);
    expect(r.datos.traspasos[0].tributa).toBe(false);
  });

  it("el traspaso de Carmignac conserva fechas y costes originales", () => {
    const e = c.estado();
    const lotes = e.lotes.get("IE0007472115")!;
    const heredados = lotes.filter((l) => l.filaTraspaso === 34);
    expect(heredados.map((l) => l.fechaCompra)).toEqual(["2025-11-18", "2025-12-30", "2026-01-30", "2026-02-27", "2026-03-31"]);
    cerca(heredados.reduce((s, l) => s + l.coste, 0), 4460, 0.01);
    expect(esperado.total.posiciones["IE0007472115"].lotes[0].fecha_compra).toBe("2025-11-18");
  });

  it("el 16-04 el traspaso está en curso y no se pierde patrimonio", () => {
    const r = llamar(c, "get_positions", { fecha: "2026-04-16" });
    expect(r.datos.traspasos_en_curso.length).toBe(1);
    cerca(r.datos.totales.traspasos_en_curso_eur, 4459.01);
    cerca(r.datos.totales.patrimonio_eur, esperado.a_2026_04_16.patrimonio);
  });

  it("el 31-08 avisa de precios de julio", () => {
    const r = llamar(c, "get_positions", { fecha: "2026-08-31" });
    cerca(r.datos.totales.patrimonio_eur, esperado.a_2026_08_31.patrimonio);
    expect(r.avisos.join(" ")).toMatch(/hace 31 días/);
  });

  it("rentabilidad: ganancia y TIR del periodo", () => {
    const r = llamar(c, "get_performance");
    cerca(r.datos.ganancia_eur, esperado.ganancia);
    cerca(r.datos.aportaciones_eur, 27200);
    cerca(r.datos.retiradas_eur, 3000);
    cerca(r.datos.tir_periodo_pct, esperado.rentabilidad_periodo * 100, 0.01);
    expect(r.datos.tir_anual_pct).toBeNull();
    cerca(r.datos.rentabilidad_simple_sobre_aportado_pct, 17.32);
    cerca(r.datos.rentabilidad_simple_sobre_aportado_neto_pct, 19.46);
  });

  it("aportaciones por mes", () => {
    const r = llamar(c, "get_cash_flows", { agrupar: "mes" });
    expect(r.datos.totales.aportaciones_eur).toBe(27200);
    expect(r.datos.periodos.find((p: any) => p.periodo === "2026-08").aportaciones_eur).toBe(300);
    expect(r.datos.periodos.at(-1).saldo_efectivo_al_cierre_eur).toBe(927);
  });

  it("comisiones totales: solo ETF y ETC, 2 € por operación", () => {
    const r = llamar(c, "get_transactions", { limite: 1 });
    const t = r.datos.totales_por_tipo;
    const total = Object.values(t).reduce((s: number, x: any) => s + x.comisiones_eur, 0);
    expect(total).toBe(28);
    expect(r.datos.total_movimientos).toBe(77);
    expect(r.avisos.join(" ")).toMatch(/77 movimientos/);
  });

  it("resuelve nombres coloquiales", () => {
    const top = (t: string) => llamar(c, "resolve_instrument", { texto: t }).datos.candidatos?.[0]?.isin;
    expect(top("el de semiconductores")).toBe("IE00BMC38736");
    expect(top("el oro")).toBe("DE000A0S9GB0");
    expect(top("el S&P")).toBe("IE0032620787");
    expect(top("los bonos")).toBe("IE0007472115");
    expect(top("IE00BYX5NX33")).toBe("IE00BYX5NX33");
    expect(llamar(c, "resolve_instrument", { texto: "Tesla" }).datos.no_encontrado).toBe(true);
  });

  it("reparto por clase suma 100 %", () => {
    const r = llamar(c, "get_allocation", { por: "clase" });
    const suma = (r.datos.reparto as any[]).reduce((s, x) => s + x.peso_pct, 0);
    cerca(suma, 100, 0.05);
    expect(r.datos.reparto.map((x: any) => x.grupo)).toContain("Efectivo");
  });

  it("errores claros con argumentos inválidos", () => {
    expect(() => llamar(c, "get_positions", { fecha: "ayer" })).toThrow(/Fecha no válida/);
    expect(() => llamar(c, "get_transactions", { tipo: "permuta" })).toThrow(/Tipo desconocido/);
    expect(() => llamar(c, "get_bank_view", {})).toThrow();
    expect(() => llamar(c, "get_performance", { desde: "2026-10-30", hasta: "2026-01-01" })).toThrow();
  });
});

describe("documentos del reto", async () => {
  const c = await carteraReto();

  it("clasifica el informe de cartera y lo marca como de otro cliente", () => {
    const o = llamar(c, "get_overview");
    const inf = o.datos.documentos.find((d: any) => d.id === "Informe de la cartera");
    expect(inf.tipo).toBe("informe de cartera");
    expect(inf.coherencia).toBe("de_otro_cliente");
    expect(o.datos.documentos.filter((d: any) => d.tipo === "informe de estrategia del banco").length).toBe(6);
  });

  it("la búsqueda por defecto nunca devuelve el informe de otro cliente", () => {
    for (const q of ["rentabilidad de la cartera", "patrimonio", "renta fija", "volatilidad"]) {
      const r = llamar(c, "search_documents", { consulta: q, max: 10 });
      expect(r.datos.pasajes.every((p: any) => p.documento !== "Informe de la cartera"), q).toBe(true);
    }
    const r = llamar(c, "search_documents", { consulta: "patrimonio", documento: "Informe de la cartera" });
    expect(r.datos.pasajes.length).toBeGreaterThan(0);
    expect(r.avisos.join(" ")).toMatch(/otro cliente/);
  });

  it("encuentra las páginas clave", () => {
    const paginas = (q: string) => llamar(c, "search_documents", { consulta: q, max: 10 }).datos.pasajes.map((p: any) => `${p.documento}#${p.pagina}`);
    expect(paginas("semiconductores")).toContain("04_Orvenza_Comite_Inversiones_18nov2026#1");
    expect(paginas("duracion")).toContain("03_Orvenza_Nota_Renta_Fija_noviembre_2026#1");
    // plural en la consulta, singular en el texto (y al revés)
    expect(paginas("bancos centrales")).not.toHaveLength(0);
    expect(paginas("semiconductor")).toContain("04_Orvenza_Comite_Inversiones_18nov2026#1");
  });

  it("la visión del banco sobre semiconductores cita el comité y trae la posición", () => {
    const r = llamar(c, "get_bank_view", { isin: "semiconductores" });
    expect(r.datos.producto.isin).toBe("IE00BMC38736");
    expect(r.datos.posicion_del_cliente.valor_eur).toBeCloseTo(3792.36, 2);
    const citas = r.datos.pasajes.map((p: any) => p.documento);
    expect(citas).toContain("04_Orvenza_Comite_Inversiones_18nov2026");
    expect(r.datos.pasajes.some((p: any) => /semiconductores/i.test(p.texto))).toBe(true);
  });

  it("no une rangos numéricos partidos por guion", async () => {
    const r = llamar(c, "search_documents", { consulta: "Fed 4,25 4,50", max: 10 });
    expect(r.datos.pasajes.map((p: any) => p.texto).join(" ")).not.toMatch(/4,254,50/);
  });
});

describe("empaquetado para el Worker", () => {
  it("datos.json da las mismas cifras que la carpeta", async () => {
    const a = await carteraReto();
    const b = new Cartera(empaquetado as unknown as Datos, catalogo);
    expect(llamar(b, "get_positions")).toEqual(llamar(a, "get_positions"));
    expect(llamar(b, "get_overview")).toEqual(llamar(a, "get_overview"));
    const d = await datosReto();
    expect((empaquetado as any).documentos.length).toBe(d.documentos.length);
  });
});

describe("reto: desgloses y simulación", () => {
  it("la ganancia se desglosa en latente y realizada", async () => {
    const c = await carteraReto();
    const d = llamar(c, "get_performance").datos.ganancia_desglose;
    expect(d.plusvalia_latente_eur).toBe(3867.53); // 27983,05 − 24115,52, las cifras que se ven
    expect(d.ganancia_realizada_en_ventas_eur).toBe(842.52);
    expect(Math.abs(d.resto_eur)).toBeLessThan(0.05);
    const o = llamar(c, "get_overview").datos.totales_desde_el_inicio;
    expect(o.comisiones_eur).toBe(28);
    expect(o.aportaciones_eur).toBe(27200);
    expect(o.aportado_neto_eur).toBe(24200);
  });

  it("cada posición dice lo realizado antes y el coste heredado de traspasos", async () => {
    const c = await carteraReto();
    const ps = llamar(c, "get_positions").datos.posiciones;
    expect(ps.find((p: any) => p.isin === "IE00BMC38736").ganancia_realizada_en_ventas_previas_eur).toBe(894.01);
    expect(ps.find((p: any) => p.isin === "IE00BMC38736").ganancia_total_en_este_producto_eur).toBe(2197.78);
    const bono = ps.find((p: any) => p.coste_heredado_de_traspasos_eur > 0);
    expect(bono.coste_heredado_de_traspasos_eur).toBe(4460);
    expect(bono.compra_mas_antigua).toBe("2025-11-18");
  });

  it("simula vender 30 participaciones del S&P con FIFO y retención del 19 %", async () => {
    const c = await carteraReto();
    const d = llamar(c, "simulate_sale", { isin: "S&P", participaciones: 30 }).datos;
    expect(d.ganancia_estimada_eur).toBe(400.63);
    expect(d.retencion_estimada_eur).toBe(76.12);
    expect(d.lotes_que_salen[0].fecha_compra).toBe("2025-11-18");
  });

  it("un ETF no tiene retención, y no se puede simular lo que no se tiene", async () => {
    const c = await carteraReto();
    const d = llamar(c, "simulate_sale", { isin: "semiconductores" }).datos;
    expect(d.participaciones_vendidas).toBe(44);
    expect(d.retencion_estimada_eur).toBe(0);
    expect(d.comision_eur).toBe(2);
    expect(() => llamar(c, "simulate_sale", { isin: "oro" })).toThrow(/no es ningún producto que el cliente tenga/);
  });
});
