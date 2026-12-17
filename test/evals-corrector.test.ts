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
