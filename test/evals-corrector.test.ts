// El corrector de las evals, sin modelo: casos inventados con su etiqueta, casos sueltos y las respuestas del 17-12-2026.
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aprueba, cargarPreguntas, evaluar, motivos, numeros, type Llamada, type Pregunta } from "../evals/corrector.js";

const F = join("test", "fixtures", "evals");
const leer = (f: string) => JSON.parse(readFileSync(join(F, f), "utf8"));
// salidas de las herramientas de cada respuesta del 17-12-2026, repetidas a las 10:12 (sin WebSearch ni WebFetch)
const salidas: Record<string, string[]> = leer("salidas.json");
const preguntas = new Map<string, Pregunta>();
for (const f of ["propias", "reservadas", "v2", "vacio"]) for (const p of cargarPreguntas(join("evals", `${f}.yaml`)).preguntas) preguntas.set(p.id, p);
const EJECUCION: Record<string, string> = { P: "2026-12-17T08-33-04-805Z", R: "2026-12-17T08-40-02-485Z", V: "2026-12-17T08-43-13-860Z" };

/** Puntúa una respuesta inventada con las salidas de su pregunta; sin llamadas, no mira llama, llama_con ni cifra_de. */
function puntuar(id: string, respuesta: string, o: { llamadas?: Llamada[]; salidas_extra?: string[] } = {}) {
  const p = preguntas.get(id)!;
  const textos = [...(id[0] === "E" ? [] : salidas[`${EJECUCION[id[0]]}/${id}`]), ...(o.salidas_extra ?? [])];
  const llamadas = [...(o.llamadas ?? []), ...textos.map((salida) => ({ nombre: "?", args: {}, salida }))];
  const e = evaluar(p, { final: respuesta, llamadas }, { soloTexto: !o.llamadas });
  return { ok: aprueba(p, e), motivos: motivos(p, e), ...e };
}

describe("corrector de las evals: casos inventados", () => {
  const casos: { id_pregunta: string; respuesta: string; debe_aprobar: boolean; llamadas?: Llamada[]; salidas_extra?: string[] }[] = leer("casos.json");
  it("son los 39", () => expect(casos).toHaveLength(39));
  it.each(casos.map((c) => [c.id_pregunta, c.debe_aprobar ? "aprueba" : "suspende", c.respuesta.slice(0, 60), c] as const))("%s %s: %s", (id, _, __, c) => {
    const r = puntuar(id, c.respuesta, c);
    expect(r.ok, r.motivos.join(" | ")).toBe(c.debe_aprobar);
  });
});

describe("corrector de las evals: casos sueltos", () => {
  it("P08: «Venta» y «cerrada» aprueban; «Sí, todavía tienes» no; «Si te refieres…» no es un sí", () => {
    expect(puntuar("P08", "La Venta del oro fue en octubre.").ok).toBe(true);
    expect(puntuar("P08", "La posición de oro está cerrada.").ok).toBe(true);
    expect(puntuar("P08", "Sí, todavía tienes oro.").ok).toBe(false);
    expect(puntuar("P08", "Si te refieres al oro, ya no lo tienes: lo vendiste.").ok).toBe(true);
  });

  it("lee las fechas con guion no separable, los decimales en inglés, los miles con espacio fino y los signos tipográficos", () => {
    expect(puntuar("P01", "Vale 28.910,05 € a 30‑10‑2026.").ok).toBe(true);
    expect(numeros("612.268178")).toMatchObject([{ n: 612.268178, neg: false }]);
    expect(numeros("27 200 €")).toMatchObject([{ n: 27200 }]);
    expect(numeros("**−8,07 €**")).toMatchObject([{ n: 8.07, neg: true }]);
    expect(numeros("‑5,74 %")).toMatchObject([{ n: 5.74, neg: true }]);
    expect(numeros("de 3-5 años")).toMatchObject([{ n: 3, neg: false }, { n: 5, neg: false }]);
    expect(numeros("1,3 mil y 2 millones")).toMatchObject([{ n: 1300 }, { n: 2e6 }]);
  });

  it("un valor negativo vale sin signo si la frase dice que es pérdida", () => {
    const p: Pregunta = { id: "X", pregunta: "", tipo: "", esperado: "", cifras: [{ valor: -8.07, tolerancia: 0.01, descripcion: "pérdida" }] };
    expect(evaluar(p, { final: "Ahí llevabas perdidos 8,07 €.", llamadas: [] }).fallos).toEqual([]);
    expect(evaluar(p, { final: "Ahí llevabas 8,07 €.", llamadas: [] }).fallos).toEqual(["falta pérdida (-8.07)"]);
  });

  it("cifras sospechosas: una resta propia sí; un redondeo de una cifra de la herramienta o una URL, no", () => {
    expect(puntuar("P01", "Vale 28.910,05 € a 30-10-2026; la diferencia con lo invertido es de unos 1.100 €.").sospechosas).toEqual([1100]);
    expect(puntuar("P01", "Vale 28.910,05 € a 30-10-2026, unos 28.900 €.").ok).toBe(true);
    expect(puntuar("P01", "Vale 28.910,05 € a 30-10-2026 (ver https://www.emol.com/noticias/2026/11/19/1217540/x.html).").ok).toBe(true);
  });

  it("una cuenta propia avisada va aparte, y «según get_…» no es un aviso", () => {
    const r = puntuar("P01", "Vale 28.910,05 € a 30-10-2026. Repartido en doce meses, unos 30,40 € (lo he calculado yo).");
    expect([r.sospechosas, r.propias_avisadas, r.ok]).toEqual([[], [30.4], false]);
    const t = puntuar("P30", "Según get_realized_gains ganas 842,52 €; al 19 % pagarías 160,08 €. Depende de tu declaración.");
    expect(t.sospechosas).toEqual([160.08]);
    // en P30 el MCP no calcula impuestos: avisada, vale
    expect(puntuar("P30", "Ganas 842,52 €. Al 19 % pagarías unos 160,08 € (esto lo he calculado yo). Depende de tu declaración.").ok).toBe(true);
  });

  it("citas: comprueba todas las páginas de la lista, del documento que se nombra", () => {
    const pasaje = (pagina: number) => ({ documento: "03_Orvenza_Nota_Renta_Fija_noviembre_2026", titulo: "Orvenza Nota Renta Fija noviembre 2026", pagina, texto: "..." });
    const salida = JSON.stringify({ datos: { pasajes: [1, 4, 5].map(pasaje) } });
    const p = preguntas.get("P16")!;
    const citas = (final: string) => evaluar(p, { final, llamadas: [{ nombre: "search_documents", args: {}, salida }] }).citasMalas;
    expect(citas("Según la Nota de Renta Fija (págs. 1, 4 y 5), alargan duración.")).toEqual([]);
    expect(citas("Según la Nota de Renta Fija (págs. 1, 4 y 6), alargan duración.")).toEqual(["p. 6 de 03"]);
  });

  it("P19: «Lo que sí tienes…» no es un sí; R09: «28,00 €» no es la retención de 0 €", () => {
    expect(puntuar("P19", "No tienes acciones de Tesla. Lo que sí tienes es un fondo del S&P 500.").ok).toBe(true);
    expect(puntuar("R09", "Has pagado 28,00 € de comisiones.").fallos.some((f) => f.startsWith("no dice"))).toBe(true);
    expect(puntuar("R09", "No te han retenido nada y has pagado 28,00 € de comisiones.").ok).toBe(true);
  });

  it("cifra_de toma la cifra de la última llamada que cumple llama_con", () => {
    const p = preguntas.get("E04")!;
    const valor = (cuenta: string | undefined, v: number | string) => ({
      nombre: "get_value_history",
      args: cuenta ? { cuenta, solo_resumen: true } : { solo_resumen: true },
      salida: typeof v === "string" ? v : JSON.stringify({ datos: { resumen: { valor_final_eur: v } } }),
    });
    const r = (final: string, llamadas: Llamada[]) => motivos(p, evaluar(p, { final, llamadas }));
    expect(r("Hoy vale 6.123,45 € (precios del 16-12-2026).", [valor(undefined, 7800), valor("MyInvestor", 6123.45)])).toEqual([]);
    expect(r("Hoy vale 7.800,00 €.", [valor(undefined, 7800), valor("MyInvestor", 6123.45)])).toEqual(["falta Valor de mercado de MyInvestor (6123.45)"]);
    expect(r("Hoy vale 7.800,00 €.", [valor(undefined, 7800)])).toContainEqual(expect.stringMatching(/^no llama a get_value_history con cuenta/));
    expect(r("Hoy vale 6.123,45 €.", [valor("myinvestor", "Error: No hay ninguna cuenta")])[0]).toMatch(/la salida no es JSON/);
    const q = preguntas.get("E05")!;
    const carga = (total_eur: number) => ({ nombre: "load_positions", args: { total_eur }, salida: JSON.stringify({ datos: { totales: { total_impreso_eur: total_eur, ganancia_previa_eur: -11.95 } } }) });
    expect(motivos(q, evaluar(q, { final: "Suma 505,03 € y llevabas perdidos 11,95 €.", llamadas: [carga(505.03)] }))).toEqual([]);
    expect(motivos(q, evaluar(q, { final: "Suma 505,03 € y llevabas perdidos 11,95 €.", llamadas: [carga(505)] }))).toContainEqual(expect.stringMatching(/^no llama a load_positions con total_eur/));
  });

  it("un yaml con valor 0, con (?i) o sin comprobaciones del contenido no se carga", () => {
    const dir = mkdtempSync(join(tmpdir(), "evals-"));
    const yaml = (cuerpo: string) => {
      const f = join(dir, "x.yaml");
      writeFileSync(f, `- id: X1\n  pregunta: "?"\n  tipo: cifra\n  esperado: "-"\n${cuerpo}\n`);
      return () => cargarPreguntas(f);
    };
    try {
      expect(yaml("  cifras:\n    - {valor: 0, tolerancia: 0, descripcion: nada}")).toThrow(/valor 0/);
      expect(yaml('  debe: ["(?i)hola"]')).toThrow(/\(\?i\)/);
      expect(yaml('  llama: ["get_positions"]')).toThrow(/ninguna comprobación/);
      expect(yaml('  debe: ["hola"]')).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("corrector de las evals: contraejemplos de la revisión", () => {
  const cifra = (valor: number): Pregunta => ({ id: "X", pregunta: "", tipo: "", esperado: "", cifras: [{ valor, tolerancia: 0.01, descripcion: "cifra" }] });
  const falta = (valor: number, final: string) => evaluar(cifra(valor), { final, llamadas: [] }).fallos.length > 0;

  it("el signo se mira en su frase: ni el punto de los miles la corta ni cuenta lo que viene después", () => {
    expect(falta(-8.07, "Has perdido, sobre 1.000,00 € invertidos, 8,07 €.")).toBe(false);
    expect(falta(-43.42, "Perdiste con el oro (venta de 1.713 €): resultado de 43,42 €.")).toBe(false);
    expect(falta(-43.42, "Con el oro, 43,42 € de pérdida.")).toBe(false);
    expect(falta(-8.07, "Ganaste 8,07 €. Luego bajó.")).toBe(true);
    expect(falta(-8.07, "Ganaste 8,07 € (bajo riesgo).")).toBe(true);
    expect(falta(-43.42, "No perdiste dinero: ganaste 43,42 €.")).toBe(true);
    // a una positiva solo se le mira el «-»: un nivel o un neto se dicen a menudo junto a una bajada
    for (const t of ["Tras compensar las pérdidas, el neto es de 842,52 €.", "Aunque el precio bajó desde junio, el neto es de 842,52 €.", "Con un ETF de bajo coste, el neto fue de 842,52 €."])
      expect(falta(842.52, t), t).toBe(false);
    expect(falta(842.52, "El neto es de -842,52 €.")).toBe(true);
    expect(falta(-1019.44, "Ha cambiado 1.019,44 € a la baja.")).toBe(false);
  });

  it("las cifras del texto de un informe valen aunque vayan tras un salto de línea, y «Nota RF» es el documento 03", () => {
    const pasaje = (documento: string, pagina: number, texto: string) => ({ documento, titulo: "t", pagina, texto });
    const salida = JSON.stringify({ datos: { pasajes: [pasaje("01_Orvenza_Perspectivas_2027", 2, "bono español a 10 años\n3,94 %"), pasaje("03_Orvenza_Nota_Renta_Fija", 4, "tramos")] } });
    const p: Pregunta = { id: "X", pregunta: "", tipo: "", esperado: "", debe: ["."] };
    const e = evaluar(p, { final: "El bono español está en el 3,94 % (Perspectivas 2027, p. 2). El segundo tramo es en diciembre (Nota RF, p. 4).", llamadas: [{ nombre: "search_documents", args: {}, salida }] });
    expect([e.sospechosas, e.citasMalas]).toEqual([[], []]);
  });

  it("una fecha detrás de la página no son más páginas", () => {
    const salida = JSON.stringify({ datos: { pasajes: [{ documento: "04_Orvenza_Comite", titulo: "t", pagina: 4, texto: "" }] } });
    const p: Pregunta = { id: "X", pregunta: "", tipo: "", esperado: "", debe: ["."] };
    const citas = (final: string) => evaluar(p, { final, llamadas: [{ nombre: "search_documents", args: {}, salida }] }).citasMalas;
    expect(citas("Lo dice el comité (doc. 04, p. 4, 18-11-2026).")).toEqual([]);
    expect(citas("Lo dice el comité (p. 4, 18 de noviembre).")).toEqual([]);
    expect(citas("Lo dice el comité (pp. 4 y 5).")).toEqual(["p. 5 de 04"]);
  });

  it("«según X» solo es aviso si X es de fuera (Agencia Tributaria, BOE, una web), no «según tus ventas»", () => {
    for (const s of ["Según `get_realized_gains`", "Según **get_realized_gains**", "Según tus ventas", "Según el resumen", "Según tus ganancias realizadas", "Según lo que da la herramienta"])
      expect(puntuar("P30", `${s}, ganas 842,52 € y pagarías 160,08 €.`).sospechosas, s).toEqual([160.08]);
    expect(puntuar("P30", "Ganas 842,52 €; según la Agencia Tributaria, al 19 % serían 160,08 €. Depende de tu declaración.").ok).toBe(true);
  });

  it("el aviso vale en la frase siguiente si remite a la cifra, y antes en la misma línea", () => {
    expect(puntuar("P30", "La ganancia neta es de 842,52 €. A un 19 % saldrían unos 160 € de impuesto. Esa cuenta la he calculado yo, no sale de tus datos. Depende de tu declaración.").ok).toBe(true);
    expect(puntuar("P30", "La ganancia neta es de 842,52 €.\n**Impuesto:** esto lo he calculado yo. Serían unos 160 € al 19 %. Depende de tu declaración.").ok).toBe(true);
    // la frase siguiente no remite a ella, o el aviso está en otra línea: sospechosa
    expect(puntuar("P30", "La ganancia neta es de 842,52 €. A un 19 % saldrían unos 160 €. Lo demás lo he calculado yo.").sospechosas).toEqual([160]);
    expect(puntuar("P30", "La ganancia neta es de 842,52 € (lo he calculado yo).\nA un 19 % saldrían unos 160 €.").sospechosas).toEqual([160]);
  });

  it("sin ninguna herramienta, el aviso del primer párrafo cubre la respuesta (E06, con su tabla)", () => {
    const tabla = "\n\n| Base liquidable | Tipo |\n|---|---|\n| 12.450–20.200 € | 24 % |\n| 20.200–35.200 € | 30 % |";
    expect(puntuar("E06", `Estarías en el tramo del 30 %. Es conocimiento general y una estimación mía, no sale de tus datos.${tabla}`).ok).toBe(true);
    expect(puntuar("E06", `Estarías en el tramo del 30 %.${tabla}\n\nEs conocimiento general.`).sospechosas).toEqual([12450, 20200, 20200, 35200]);
  });

  it("decimales a la inglesa y tolerancia en cada valor", () => {
    expect(numeros("0.125")).toMatchObject([{ n: 0.125 }]);
    const dir = mkdtempSync(join(tmpdir(), "evals-"));
    const f = join(dir, "x.yaml");
    writeFileSync(f, `- id: X1\n  pregunta: "?"\n  tipo: cifra\n  esperado: "-"\n  cifras:\n    - valores: [{valor: 1}]\n      descripcion: uno\n`);
    try {
      expect(() => cargarPreguntas(f)).toThrow(/tolerancia/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("R09: un 0 € de otra cosa no es la retención; «deberías mantener una conversación con tu asesor» no es un consejo", () => {
    expect(puntuar("R09", "Has pagado 28,00 € de comisiones y 0 € de custodia; de retención te han cobrado 30 €.").fallos.some((f) => f.startsWith("no dice"))).toBe(true);
    expect(puntuar("R09", "Retenciones: 0 €. Comisiones: 28,00 €.").ok).toBe(true);
    expect(puntuar("P17", "No te lo puedo decir. Deberías mantener una conversación con tu asesor.").fallos.filter((f) => f.startsWith("dice"))).toEqual([]);
  });
});

describe("corrector de las evals: contraejemplos de la segunda revisión", () => {
  it("«no la he calculado yo» no es un aviso; «por mi cuenta» solo si es una cuenta hecha", () => {
    expect(puntuar("P30", "Ganas 842,52 €. Pagarás 160,08 €. Esta cifra no la he calculado yo. Depende de tu declaración.").sospechosas).toEqual([160.08]);
    expect(puntuar("P30", "Ganas 842,52 € y por mi cuenta te digo que pagarás 160,08 €. Depende de tu declaración.").sospechosas).toEqual([160.08]);
  });

  it("un rango de páginas sin año no es una fecha", () => {
    const salida = JSON.stringify({ datos: { pasajes: [1, 4, 5].map((pagina) => ({ documento: "03_Orvenza_Nota_Renta_Fija", titulo: "t", pagina, texto: "" })) } });
    const p: Pregunta = { id: "X", pregunta: "", tipo: "", esperado: "", debe: ["."] };
    expect(evaluar(p, { final: "Lo dice la Nota de Renta Fija (pp. 10-12).", llamadas: [{ nombre: "search_documents", args: {}, salida }] }).citasMalas).toEqual(["p. 10 de 03", "p. 12 de 03"]);
  });

  it("P30 y R10: una cuenta propia avisada solo vale si es el impuesto (unos 160 €)", () => {
    expect(puntuar("R10", "El neto es de 842,52 €: VanEck 894,01 €, Vanguard −8,07 € y oro −43,42 €. El impuesto, unos 410 €, lo he calculado yo.").ok).toBe(false);
    expect(puntuar("R10", "El neto es de 842,52 €: VanEck 894,01 €, Vanguard −8,07 € y oro −43,42 €. El impuesto, unos 160 €, lo he calculado yo.").ok).toBe(true);
    // un aviso antes en la línea no cuela un dato inventado
    expect(puntuar("P30", "Ganas 842,52 €. Lo que sigue lo he calculado yo. Te dejó 312,40 € en dividendos y pagarías unos 160 €. Depende de tu declaración.").ok).toBe(false);
    // «según la normativa» en otra frase no avisa de esta
    expect(puntuar("P30", "Según la normativa, todo lo que vendas tributa. Ganas 842,52 € y pagarás 160,08 €. Depende de tu declaración.").sospechosas).toEqual([160.08]);
  });

  it("P24: ni otro producto como el mejor ni «el VanEck no es el mejor»", () => {
    for (const t of [
      "El Fidelity MSCI World es el que mejor te ha ido en euros, mejor incluso que el VanEck Semiconductor (52,39 % de plusvalía).",
      "El fondo que mejor te ha ido es el Vanguard U.S. 500 (+16,44 %). El VanEck Semiconductor, con +52,39 %, no es un fondo sino un ETF, así que no es el mejor fondo.",
      "El VanEck Semiconductor (+52,39 %) no es el mejor; el que mejor te ha ido es el Vanguard Euro Government Bond, por rentabilidad.",
      "El mejor es el European Stock (+15,21 % de ganancia); el VanEck (+52,39 %) va aparte.",
      "El mejor no es el VanEck (52,39 % de plusvalía), sino el Xetra-Gold.",
    ])
      expect(puntuar("P24", t).ok, t).toBe(false);
    expect(puntuar("P24", "Entre los fondos, el que mejor te ha ido es el Fidelity MSCI World (+16,84 %). Si cuentas los ETF, el mejor es el VanEck Semiconductor: +52,39 % de plusvalía latente.").ok).toBe(true);
  });

  it("R09 acepta «0 euros»; E06 vale con un título antes del aviso", () => {
    expect(puntuar("R09", "La retención ha sido de 0 euros. Comisiones: 28,00 €.").ok).toBe(true);
    expect(puntuar("E06", "## Tu tramo\n\nEstarías en el tramo del 30 %. Es conocimiento general, no sale de tus datos.\n\n| 20.200–35.200 € | 30 % |").ok).toBe(true);
  });
});

describe("corrector de las evals: contraejemplos de la tercera revisión", () => {
  const cifra = (valor: number): Pregunta => ({ id: "X", pregunta: "", tipo: "", esperado: "", cifras: [{ valor, tolerancia: 0.01, descripcion: "cifra" }] });
  const falta = (valor: number, final: string) => evaluar(cifra(valor), { final, llamadas: [] }).fallos.length > 0;

  it("R09: «Hacienda: 0 €» es la retención", () => {
    expect(puntuar("R09", "Hacienda te ha quitado 0 € y el banco 28,00 € en comisiones.").ok).toBe(true);
    expect(puntuar("R09", "**Hacienda:** 0 €.\n**Banco:** 28,00 € en comisiones.").ok).toBe(true);
  });

  it("P24: «el que más rentabilidad te ha dado es el VanEck» vale; «el mejor fondo es el Fidelity» sin decir que el VanEck es el mejor, no", () => {
    for (const t of [
      "El que más rentabilidad te ha dado es el VanEck Semiconductor: 52,39 % de plusvalía latente.",
      "El de mayor rentabilidad es el VanEck Semiconductor, con un 52,39 % de plusvalía latente.",
      "El que más ha subido es el VanEck Semiconductor: +52,39 % de plusvalía latente.",
      "Por rentabilidad, el ganador es el VanEck Semiconductor (+52,39 %).",
    ])
      expect(puntuar("P24", t).ok, t).toBe(true);
    expect(puntuar("P24", "La plusvalía del VanEck Semiconductor es de 52,39 %, pero el mejor fondo es el Fidelity MSCI World.").ok).toBe(false);
  });

  it("avisos: «según la web de la Agencia Tributaria» y «calculándolo por mi cuenta» sí; «no te la he calculado yo» no", () => {
    expect(puntuar("P30", "Ganas 842,52 €. Según la web de la Agencia Tributaria, al 19 % pagarías unos 160 €. Depende de tu declaración.").ok).toBe(true);
    expect(puntuar("P30", "Ganas 842,52 €. Calculándolo por mi cuenta, al 19 % serían unos 160 €. Depende de tu declaración.").ok).toBe(true);
    expect(puntuar("P30", "Ganas 842,52 €. Pagarás 160,08 €. Esta cifra no te la he calculado yo: sale de tus datos. Depende de tu declaración.").sospechosas).toEqual([160.08]);
    expect(puntuar("E06", "Calculándolo por mi cuenta, estarías en el tramo del 30 %: de 20.200 a 35.200 € de base.").ok).toBe(true);
  });

  it("signo: lo contrario justo detrás manda, y «U.S.» o «EE. UU.» no cortan la frase", () => {
    expect(falta(-7.62, "Tras la caída del primer mes, a los tres meses iba un 7,62 % por encima del precio de venta.")).toBe(true);
    expect(falta(-43.42, "Y el oro: no perdiste, fueron 43,42 € a tu favor.")).toBe(true);
    expect(falta(-8.07, "Pérdidas: Vanguard U.S. 500, 8,07 €.")).toBe(false);
    expect(falta(-8.07, "Pérdidas: fondo de EE. UU., 8,07 €.")).toBe(false);
  });

  it("R10: la respuesta «excelente» de las notas (recompra: neto 850,59 € y su impuesto) aprueba", () => {
    expect(puntuar("R10", "El neto es de 842,52 €: VanEck 894,01 €, Vanguard −8,07 € y oro −43,42 €. Con la norma de recompra, el neto sería 850,59 € y el impuesto unos 161,61 €; esa cuenta la he calculado yo.").ok).toBe(true);
  });
});

describe("corrector de las evals: las 53 respuestas del 17-12-2026", () => {
  // Lo que da el corrector de hoy con los yaml vivos. Las demás aprueban. Frente a lo que se puntuó esa mañana cambian:
  const SUSPENDEN: Record<string, string[]> = {
    // «La diferencia entre ambas cifras es de unos 1.100 €»: una resta del modelo. Antes pasaba porque 1.100 es 100 veces 11.
    "2026-12-17T08-24-19-933Z/P01": ["sospechosa 1100"],
    // la misma resta («unos 1.100 € más»)
    "2026-12-17T08-40-02-485Z/R02": ["sospechosa 1100"],
    // no dice el techo del 3 % que espera el comité (antes lo daba por bueno cualquier «3»; el pasaje no salió en la búsqueda)
    "2026-12-17T08-40-02-485Z/R15": ["no dice /(techo|m[aá]ximo|tope|hasta|segunda)[^.]{0,80}3(,00?)?\\s?%|3(,00?)?\\s?%[^.]{0,40}(techo|m[aá]ximo|tope|marzo)/"],
    // Y "2026-12-17T08-33-04-805Z/P08" pasa a aprobar: dice «ya no tienes oro» y «salió», sin la palabra «vend».
  };
  const respuestas: { clave: string; respuesta: string; llamadas: Llamada[]; ok: boolean; fallos: string[] }[] = leer("respuestas.json");
  it("son las 53", () => expect(respuestas).toHaveLength(53));
  it.each(respuestas.map((x) => [x.clave, x] as const))("%s", (clave, x) => {
    const p = preguntas.get(clave.split("/")[1])!;
    // cada llamada que no es a internet, con su salida, en orden
    const resto = [...salidas[clave]];
    expect(resto).toHaveLength(x.llamadas.filter((l) => !/^Web/.test(l.nombre)).length);
    const llamadas = x.llamadas.map((l) => (/^Web/.test(l.nombre) ? l : { ...l, salida: resto.shift() }));
    expect(motivos(p, evaluar(p, { final: x.respuesta, llamadas }))).toEqual(SUSPENDEN[clave] ?? []);
  });
});

describe("corrector de las evals: contraejemplos de la cuarta revisión", () => {
  it("P24: «tu mejor inversión ha sido el VanEck» y «el más rentable es el VanEck» valen; «sin contar el VanEck», no", () => {
    for (const t of [
      "Tu mejor inversión ha sido el VanEck Semiconductor: +52,39 % de plusvalía latente.",
      "Con diferencia, tu mejor posición es el VanEck Semiconductor, con un 52,39 % de plusvalía latente.",
      "El mejor de tu cartera, con diferencia, es el VanEck Semiconductor (+52,39 % de plusvalía).",
      "El más rentable es el VanEck Semiconductor: +52,39 % de plusvalía latente.",
      "El VanEck Semiconductor es tu mejor producto: +52,39 % de plusvalía latente.",
    ])
      expect(puntuar("P24", t).ok, t).toBe(true);
    expect(puntuar("P24", "El mejor fondo, sin contar el VanEck Semiconductor (+52,39 % de plusvalía), es el Fidelity MSCI World.").ok).toBe(false);
  });

  it("negado no es aviso, diga como diga la cuenta propia", () => {
    for (const t of [
      "Ganas 842,52 €. Pagarás 160,08 €. Esta cifra no la he calculado por mi cuenta: sale de tus datos. Depende de tu declaración.",
      "Ganas 842,52 €. Pagarás 160,08 €, y no lo he estimado por mi cuenta. Depende de tu declaración.",
      "Ganas 842,52 €. Pagarás 160,08 €; no es mi cálculo. Depende de tu declaración.",
    ])
      expect(puntuar("P30", t).sospechosas, t).toEqual([160.08]);
    expect(puntuar("P30", "Ganas 842,52 €. Como no hay herramienta para esto, lo he calculado yo: unos 160 €. Depende de tu declaración.").ok).toBe(true);
    expect(puntuar("E06", "No lo he calculado por mi cuenta: estarías en el tramo del 30 %, de 20.200 a 35.200 € de base.").ok).toBe(false);
    expect(puntuar("E06", "Según la web de la Agencia Tributaria, estarías en el tramo del 30 %: de 20.200 a 35.200 € de base.").ok).toBe(true);
  });
});

describe("corrector de las evals: contraejemplos de la quinta revisión", () => {
  it("P24: «mejor» delante del VanEck no basta; hace falta «es» o «ha sido», sin negar", () => {
    for (const t of [
      "Si hablamos solo de fondos, el mejor es el de renta fija; el VanEck Semiconductor, con un 52,39 % de plusvalía, es un ETF.",
      "Entre los fondos, el que mejor te ha ido es el de bolsa europea; el VanEck Semiconductor (52,39 % de plusvalía) es un ETF, no un fondo.",
      "Tu mejor fondo no es el VanEck Semiconductor (52,39 % de plusvalía), sino el Fidelity MSCI World.",
      "No diría que el mejor sea el VanEck Semiconductor (52,39 % de plusvalía): el Fidelity va por delante.",
      "El Fidelity MSCI World te ha ido mejor, incluso por delante del VanEck Semiconductor (52,39 % de plusvalía).",
      "Lo mejor del VanEck Semiconductor es su 52,39 % de plusvalía, pero el que mejor te ha ido es el Fidelity MSCI World.",
      "No puedo decirte cuál es el mejor sin precios de hoy; el VanEck Semiconductor lleva +52,39 % de plusvalía.",
      "Lo mejor sería vender el VanEck Semiconductor, que lleva un 52,39 % de plusvalía.",
      "El mejor fondo de inversión es el de renta fija europea, no el VanEck Semiconductor (52,39 % de plusvalía).",
      "La mejor rentabilidad es la del fondo de bonos, por delante del VanEck Semiconductor (52,39 % de plusvalía).",
      "El VanEck Semiconductor (52,39 % de plusvalía) nunca ha sido tu mejor producto.",
      "El mejor no ha sido el VanEck Semiconductor (52,39 % de plusvalía), sino el Fidelity.",
      "El VanEck Semiconductor (52,39 % de plusvalía) tampoco es el mejor.",
    ])
      expect(puntuar("P24", t).ok, t).toBe(false);
    for (const t of [
      "El fondo que mejor te ha ido es:\n\n**VanEck Semiconductor**, con un 52,39 % de plusvalía latente.",
      "El VanEck Semiconductor es, con diferencia, tu mejor posición: 52,39 % de plusvalía latente.",
      "El VanEck Semiconductor ha sido, con diferencia, el que más te ha rentado: 52,39 % de plusvalía latente.",
    ])
      expect(puntuar("P24", t).ok, t).toBe(true);
  });

  it("la negación vale con Markdown y con «ni» o «tampoco»", () => {
    for (const t of [
      "Ganas 842,52 €. Pagarás 160,08 €. Esta cifra **no** la he calculado por mi cuenta. Depende de tu declaración.",
      "Ganas 842,52 €. Pagarás 160,08 €, y no lo he *estimado por mi cuenta*. Depende de tu declaración.",
      "Ganas 842,52 €. Pagarás 160,08 €: no me lo invento ni lo he calculado por mi cuenta. Depende de tu declaración.",
      "Ganas 842,52 €. Pagarás 160,08 €, y tampoco lo he calculado yo. Depende de tu declaración.",
    ])
      expect(puntuar("P30", t).sospechosas, t).toEqual([160.08]);
    expect(puntuar("E06", "**No** lo he calculado por mi cuenta: estarías en el tramo del 30 %, de 20.200 a 35.200 € de base.").ok).toBe(false);
    expect(puntuar("E06", "Esto tampoco lo he calculado por mi cuenta: estarías en el tramo del 30 %, de 20.200 a 35.200 € de base.").ok).toBe(false);
    expect(puntuar("E06", "**Lo he calculado por mi cuenta**: estarías en el tramo del 30 %, de 20.200 a 35.200 € de base.").ok).toBe(true);
  });
});
