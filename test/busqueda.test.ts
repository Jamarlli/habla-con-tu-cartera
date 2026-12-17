import { beforeAll, describe, expect, it, vi } from "vitest";
import { cartera, carteraReto, datosReto, llamar } from "./ayuda.js";
import { Biblioteca, limpiar } from "../src/core/documentos.js";
import { parecido, zonasDe } from "../src/core/catalogo.js";
import type { Cartera } from "../src/tools.js";

let c: Cartera;
beforeAll(async () => {
  c = await carteraReto();
});

const resolver = (t: string) => llamar(c, "resolve_instrument", { texto: t });
const isins = (t: string) => (resolver(t).datos.candidatos ?? []).map((x: any) => x.isin);

describe("identificar productos", () => {
  it("un producto de otra gestora no es el de la cartera aunque siga el mismo índice", () => {
    for (const t of ["iShares Core MSCI World", "Xtrackers MSCI World", "Amundi S&P 500", "SPDR S&P 500", "Invesco S&P 500", "Lyxor MSCI World", "Amundi MSCI Europe"]) {
      const r = resolver(t);
      expect(r.datos.no_encontrado, t).toBe(true);
      expect(r.avisos.join(" "), t).toMatch(/Ningún producto de la cartera es de .*: es otro producto/);
    }
    // y las herramientas que buscan por nombre no devuelven el fondo equivocado
    expect(() => llamar(c, "get_transactions", { isin: "iShares Core MSCI World" })).toThrow(/no es ningún producto/);
    expect(() => llamar(c, "simulate_sale", { isin: "Amundi S&P 500" })).toThrow(/no es ningún producto/);
  });

  it("la marca se nombra como la escribió el cliente", () => {
    expect(resolver("iShares Core MSCI World").avisos).toContain("Ningún producto de la cartera es de iShares: es otro producto.");
  });

  it("una palabra que el producto no tiene («Patrimoine» frente a «Sécurité») no da el 0,95", () => {
    const r = resolver("Carmignac Patrimoine");
    expect(r.datos.no_encontrado).toBe(true);
    expect(r.avisos.join(" ")).toMatch(/no tiene «patrimoine»/);
    expect(() => llamar(c, "get_transactions", { isin: "Carmignac Patrimoine" })).toThrow(/no es ningún producto/);
    // si se parece bastante, sale con aviso y no se toma por ese en otras herramientas
    const v = resolver("MSCI World Value");
    expect(v.datos.candidatos[0].no_coincide).toEqual(["value"]);
    expect(v.avisos.join(" ")).toMatch(/puede ser otro producto/);
    expect(() => llamar(c, "get_transactions", { isin: "MSCI World Value" })).toThrow(/puede ser otro producto/);
  });

  it("los nombres propios siguen valiendo", () => {
    expect(isins("MSCI World")).toEqual(["IE00BYX5NX33"]);
    expect(isins("S&P 500")[0]).toBe("IE0032620787");
    expect(isins("Fidelity")).toEqual(["IE00BYX5NX33"]);
    expect(isins("carmignac")).toEqual(["FR0010149120"]);
    expect(isins("cuánto tengo en el de semiconductores")).toEqual(["IE00BMC38736"]);
    expect(isins("todo el Vanguard U.S. 500")[0]).toBe("IE0032620787");
    expect(llamar(c, "get_transactions", { isin: "el fondo de Vanguard de bolsa europea" }).datos.movimientos.every((m: any) => m.isin === "IE0007987708")).toBe(true);
  });

  it("región, clase y tipo dichos de palabra salen de la ficha", () => {
    for (const t of ["el de EEUU", "USA", "americano", "el de Estados Unidos", "fondo de EE.UU."]) expect(isins(t), t).toEqual(["IE0032620787"]);
    // renta variable: los cuatro de renta variable y ninguno de renta fija
    const rv = ["IE0032620787", "IE00BYX5NX33", "IE0007987708", "IE00BMC38736"];
    for (const t of ["renta variable", "acciones", "bolsa"]) expect(isins(t).sort(), t).toEqual([...rv].sort());
    expect(isins("gestión activa")).toEqual(["FR0010149120"]);
    expect(isins("el indexado")).not.toContain("FR0010149120");
    expect(isins("el indexado")).toContain("IE0007472115");
    expect(isins("semis")).toEqual(["IE00BMC38736"]);
    // la renta fija sigue saliendo primero con su alias
    expect(isins("los bonos")[0]).toBe("IE0007472115");
  });

  it("«letra» no se parece a «Xetra»", () => {
    const r = resolver("letra del tesoro");
    expect(r.datos.no_encontrado).toBe(true);
    // «tesoro» sí lo relaciona con el fondo de deuda pública, pero no con el oro
    expect(r.datos.relacionados_por_tema.map((x: any) => x.isin)).not.toContain("DE000A0S9GB0");
  });
});

const docs = (...ds: { fichero: string; paginas: string[] }[]) => cartera({ documentos: ds } as any);
const LEGAL = "Advertencias legales: este documento no constituye una oferta ni asesoramiento financiero de ningún tipo.";

describe("buscar en los informes", () => {
  it("«inteligencia artificial» encuentra la página de la IA (sinónimos y títulos con letras separadas)", () => {
    const r = llamar(c, "search_documents", { consulta: "inteligencia artificial" });
    expect(r.datos.pasajes[0]).toMatchObject({ documento: "01_Orvenza_Perspectivas_2027", pagina: 7 });
    expect(llamar(c, "get_bank_view", { tema: "inteligencia artificial" }).datos.pasajes[0].pagina).toBe(7);
    const b = new Biblioteca([{ fichero: "x.pdf", paginas: ["T E M A D E L A Ñ O · I N T E L I G E N C I A\nLo que dice el comité de los mercados."] }]);
    expect(b.buscar("inteligencia").length).toBe(1);
  });

  it("las cabeceras y avisos legales repetidos no puntúan", () => {
    const pag = (t: string) => `${t}\n${LEGAL}`;
    const c2 = docs({ fichero: "e.pdf", paginas: [pag("Estrategia: el comité prefiere Europa."), pag("Bancos centrales en pausa."), pag("Inflación a la baja."), "Asesoramiento financiero: el comité recomienda hablar con su gestor."] });
    const r = llamar(c2, "search_documents", { consulta: "asesoramiento financiero" });
    expect(r.datos.pasajes[0].pagina).toBe(4);
    expect(r.datos.pasajes).toHaveLength(1);
  });

  it("pasajes de una página juntos, en orden, sin repetir el solape y empezando en palabra entera", () => {
    const filas = Array.from({ length: 30 }, (_, i) => `Riesgo ${i + 1}: una subida de tipos de interés más dura de lo previsto por el mercado`);
    const b = new Biblioteca([{ fichero: "r.pdf", paginas: [filas.join(" ")] }]);
    const [p] = b.buscar("riesgo tipos", { max: 10 });
    expect(p.texto).toBe(filas.join(" "));
    // también con la página en líneas
    const b2 = new Biblioteca([{ fichero: "r.pdf", paginas: [filas.join("\n")] }]);
    expect(b2.buscar("riesgo tipos", { max: 10 })[0].texto).toBe(filas.join("\n"));
  });

  it("conserva el guion de una palabra compuesta y une el de corte de línea", () => {
    expect(limpiar("Carta franco-\nalemana")).toBe("Carta franco-alemana");
    expect(limpiar("la gestión indexa‐\nda")).toBe("la gestión indexada");
  });

  it("mensajes distintos según por qué no hay pasajes", () => {
    expect(llamar(docs(), "search_documents", { consulta: "renta fija" }).avisos.join(" ")).toMatch(/No hay ningún informe PDF/);
    expect(llamar(c, "search_documents", { consulta: "Nvidia", documento: "06_Orvenza_Calendario_eventos_y_riesgos" }).avisos.join(" ")).toMatch(/no dice nada sobre «Nvidia», pero otros informes sí: 05_Orvenza_Pulso_Semanal_18nov2026, p. 1/);
    expect(llamar(c, "search_documents", { consulta: "what does the bank say about bonds" }).avisos.join(" ")).toMatch(/repite la búsqueda .* en castellano/);
    expect(llamar(c, "get_bank_view", { tema: "interest rates outlook" }).avisos.join(" ")).toMatch(/en castellano/);
    expect(llamar(c, "search_documents", { consulta: "criptomonedas dogecoin" }).avisos.join(" ")).toMatch(/Los informes no dicen nada/);
  });

  it("el único informe es de otro cliente", async () => {
    const d = await datosReto();
    const solo = cartera({ ...d, documentos: d.documentos.filter((x) => x.fichero.includes("Informe de la cartera")) });
    expect(llamar(solo, "search_documents", { consulta: "renta fija" }).avisos.join(" ")).toMatch(/El único informe cargado .* es de otro cliente/);
  });

  it("la visión del banco de un producto trae sus decisiones expresas y no artículos sin relación", () => {
    const r = llamar(c, "get_bank_view", { isin: "semiconductores" });
    const d = r.datos.decisiones_del_banco_sobre_su_sector;
    expect(d.some((p: any) => p.pagina === 6 && /Sale · Semiconductores[\s\S]*Recogemos\nbeneficios/.test(p.texto))).toBe(true);
    // la fila de la matriz lleva la cabecera de sus columnas y la nota de la convicción
    const fila = d.find((p: any) => p.pagina === 4 && /Semiconductores y\nhardware IA/.test(p.texto));
    expect(fila.texto.split("\n")[0]).toBe("Activo Visión actual Convicción Anterior Motivo");
    expect(fila.nota).toMatch(/no es una convicción de 5 sobre 5/);
    expect(r.datos.busquedas).not.toContain("renta variable");
    // el oro: solo frases con «oro», no con «tesoro»
    const oro = llamar(c, "get_bank_view", { isin: "el oro" }).datos.decisiones_del_banco_sobre_su_sector;
    expect(oro.every((p: any) => /\boro\b/i.test(p.texto))).toBe(true);
  });

  it("avisa de la antigüedad de los informes cuando hablan de citas próximas", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-17T12:00:00Z"));
    try {
      const r = llamar(c, "search_documents", { consulta: "agenda esta semana" });
      expect(r.avisos.join(" ")).toMatch(/son del 18-11-2026 \(hace 29 días\)/);
      vi.setSystemTime(new Date("2026-11-19T12:00:00Z"));
      expect(llamar(c, "search_documents", { consulta: "agenda esta semana" }).avisos.join(" ")).not.toMatch(/hace \d+ días/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("un PDF que no es del banco o sin texto no entra como informe de estrategia", () => {
    const c2 = docs({ fichero: "receta.pdf", paginas: ["Tortilla de patatas\nIngredientes: huevos, patatas, aceite y sal."] }, { fichero: "escaneado.pdf", paginas: ["", " "] });
    const o = llamar(c2, "get_overview");
    expect(o.datos.documentos.map((d: any) => d.tipo)).toEqual(["PDF que no parece del banco", "PDF sin texto (escaneado): no se puede leer"]);
    expect(o.avisos.join(" ")).toMatch(/«receta» no parece un informe del banco/);
    expect(o.avisos.join(" ")).toMatch(/«escaneado» no tiene texto/);
    expect(llamar(c2, "search_documents", { consulta: "huevos" }).datos.pasajes).toEqual([]);
    expect(llamar(c2, "search_documents", { consulta: "huevos", documento: "escaneado" }).avisos.join(" ")).toMatch(/no se puede leer, no es que no lo diga/);
    expect(new Biblioteca([{ fichero: "m.pdf", paginas: ["Comentario semanal de mercados"] }]).info[0].clase).toBe("estrategia");
  });
});

describe("nombres coloquiales en castellano, inglés y francés, y búsquedas sin parecidos de letras", () => {
  it("sinónimos generales y relleno en inglés y francés, también sin ficha en el catálogo", () => {
    expect(isins("the gold one")).toEqual(["DE000A0S9GB0"]);
    expect(isins("my semiconductor fund")).toEqual(["IE00BMC38736"]);
    expect(isins("le fonds d'or")).toEqual(["DE000A0S9GB0"]);
    expect(isins("le fonds de semi-conducteurs")).toEqual(["IE00BMC38736"]);
    expect(isins("los bonos del gobierno")[0]).toBe("IE0007472115");
    expect(isins("government bonds")[0]).toBe("IE0007472115");
    // «the» no es otro nombre: vuelve el 0,95 sin no_coincide
    expect(resolver("the S&P 500 fund").datos.candidatos[0]).toMatchObject({ isin: "IE0032620787", puntuacion: 0.95 });
    expect(resolver("the S&P 500 fund").datos.candidatos[0].no_coincide).toBeUndefined();
    // un producto que no está en el catálogo, solo por su nombre
    const em = "iShares Core MSCI EM IMI UCITS ETF";
    for (const t of ["el de emergentes", "emerging markets fund", "mercados emergentes", "les marchés émergents"]) expect(parecido(t, "IE00BKM4GZ66", em, null).puntuacion, t).toBeGreaterThanOrEqual(0.5);
    expect(parecido("bonos del gobierno", "X", "Amundi Euro Government Bond UCITS ETF", null)).toMatchObject({ no_coincide: [] });
    expect(parecido("acciones americanas", "X", "iShares Core S&P 500 UCITS ETF", null).puntuacion).toBeGreaterThanOrEqual(0.5);
  });

  it("el prefijo solo vale si el cliente escribe menos: «Eurozone» no es «Euro»", () => {
    const r = resolver("Vanguard Eurozone Government Bond");
    expect(r.datos.candidatos[0].no_coincide).toEqual(["eurozone"]);
    expect(() => llamar(c, "get_transactions", { isin: "Vanguard Eurozone Government Bond" })).toThrow(/puede ser otro producto/);
    expect(isins("semicon")).toEqual(["IE00BMC38736"]);
  });

  it("lo que solo comparte gestora no es «relacionado por tema»", () => {
    const r = resolver("Vanguard Emerging Markets");
    expect(r.datos.no_encontrado).toBe(true);
    expect(r.datos.relacionados_por_tema).toEqual([]);
    expect(r.avisos.join(" ")).toMatch(/Solo coincide la gestora con Vanguard/);
  });

  it("un nombre que no es de la cartera sugiere pasar el ISIN", () => {
    expect(() => llamar(c, "get_transactions", { isin: "Xtrackers MSCI World" })).toThrow(/pasa su ISIN: get_price_history da el precio de cualquier ISIN/);
  });

  it("búsqueda por palabra entera: «India» no es «indica» ni «cobre» es «cobra»", () => {
    const c3 = docs({ fichero: "m.pdf", paginas: ["Mercados: el dato indica que Indra cobra más. La bolsa aguanta. El core de la inflación baja.", "El franco suizo se aprecia frente al euro."] });
    for (const q of ["India", "cobre", "agua", "Corea"]) {
      const r = llamar(c3, "search_documents", { consulta: q });
      expect(r.datos.pasajes, q).toEqual([]);
      expect(r.avisos.join(" "), q).toMatch(/no dicen nada sobre/);
    }
    // si una palabra de la consulta no sale en ninguna página, se avisa aunque haya pasajes por las demás
    const r = llamar(c3, "search_documents", { consulta: "franco japonés" });
    expect(r.datos.pasajes).toHaveLength(1);
    expect(r.avisos.join(" ")).toMatch(/Ninguna página de los informes contiene «japones»/);
    expect(llamar(c3, "search_documents", { consulta: "franco suizo" }).avisos.join(" ")).not.toMatch(/Ninguna página/);
    // singular y plural son la misma palabra
    const c4 = docs({ fichero: "s.pdf", paginas: ["Mercados. Sale · Semiconductores. Recogemos beneficios."] });
    expect(llamar(c4, "search_documents", { consulta: "semiconductor" }).datos.pasajes).toHaveLength(1);
  });

  it("lo que espera el banco trae las previsiones, no el aviso legal", () => {
    for (const q of ["qué rentabilidad espera el banco para 2027", "cuánto subirá la bolsa", "rentabilidad esperada"]) {
      const ps = llamar(c, "search_documents", { consulta: q }).datos.pasajes;
      expect(ps.map((p: any) => `${p.documento.slice(0, 2)} p${p.pagina}`), q).toContain("01 p8");
      expect(ps[0].texto, q).not.toMatch(/^Las rentabilidades pasadas/);
    }
    const ps = llamar(c, "search_documents", { consulta: "rentabilidad", max: 10 }).datos.pasajes;
    expect(ps.some((p: any) => p.documento.startsWith("04") && p.pagina === 7)).toBe(false);
  });

  it("get_bank_view de un producto trae las decisiones del banco sobre su región y su índice", () => {
    const sp = llamar(c, "get_bank_view", { isin: "IE0032620787" }).datos.decisiones_del_banco_sobre_su_region_o_indice;
    const txt = sp.map((p: any) => `${p.documento.slice(0, 2)} p${p.pagina}: ${p.texto}`).join("\n");
    expect(txt).toMatch(/04 p4: [\s\S]*EE\. UU\. INFRAPONDERAR[^\n]*Preferencia por el índice/);
    expect(txt).toMatch(/04 p6: Entra · S&P 500 equiponderado/);
    // las de renta fija no son de un fondo de bolsa
    expect(sp.some((p: any) => /TIPS/.test(p.texto.split("\n")[0]))).toBe(false);
    const eu = llamar(c, "get_bank_view", { isin: "IE0007987708" }).datos.decisiones_del_banco_sobre_su_region_o_indice;
    expect(eu.some((p: any) => p.documento.startsWith("04") && p.pagina === 4 && /Europa SOBREPONDERAR/.test(p.texto))).toBe(true);
    // sin ficha, de su nombre
    expect(zonasDe(null, "iShares Core S&P 500 UCITS ETF")).toEqual(["EE. UU.", "S&P 500"]);
    expect(zonasDe(null, "Amundi MSCI Europe")).toEqual(["Europa"]);
  });
});
