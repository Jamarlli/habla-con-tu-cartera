// Pasa preguntas a Claude conectado solo a este MCP y comprueba la respuesta.
//   node --import tsx evals/correr.ts evals/propias.yaml [--solo P01,P02] [--modelo sonnet] [--datos carpeta] [--internet]
// Un yaml con `carpeta_por_pregunta: true` y `preguntas:` arranca el servidor vacío, con una carpeta de trabajo nueva
// para cada pregunta; en el texto de la pregunta, {RETO} es una copia de los ficheros del reto.
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RAIZ, prepararClaude } from "./claude.js";
import { aprueba, cargarPreguntas, evaluar, type Llamada, type Pregunta } from "./corrector.js";

const args = process.argv.slice(2);
const opcion = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const fichero = args[0];
const solo = opcion("--solo")?.split(",");
const modelo = opcion("--modelo") ?? "sonnet";
const datos = opcion("--datos");
// con --internet puede buscar y leer webs, como el asistente de muchos clientes
const herramientas = args.includes("--internet") ? "WebSearch,WebFetch" : undefined;

const { porPregunta, preguntas: todas } = cargarPreguntas(fichero);
const preguntas = todas.filter((p) => !solo || solo.includes(p.id));
const lanzarFijo = porPregunta ? null : prepararClaude("evals-cartera-tmp", datos);

/** Con carpeta por pregunta: un servidor vacío sobre una carpeta nueva, y una copia del reto para cargar. */
function lanzador(p: Pregunta) {
  if (lanzarFijo) return { lanzar: lanzarFijo, texto: p.pregunta };
  const base = join(tmpdir(), "evals-cartera-vacio", p.id);
  rmSync(base, { recursive: true, force: true });
  cpSync(join(RAIZ, "data", "reto"), join(base, "reto"), { recursive: true });
  return { lanzar: prepararClaude(`evals-vacio-${p.id}`, undefined, join(base, "espacio")), texto: p.pregunta.replaceAll("{RETO}", join(base, "reto")) };
}

function correrClaude(p0: Pregunta): Promise<{ final: string; llamadas: Llamada[]; error?: string }> {
  return new Promise((ok) => {
    const { lanzar, texto } = lanzador(p0);
    const p = lanzar(texto, { modelo, herramientas });
    let buf = "";
    let err = "";
    p.stdout.on("data", (d) => (buf += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", () => {
      // cada salida con su llamada, emparejadas por id
      const llamadas: Llamada[] = [];
      const porId = new Map<string, Llamada>();
      let final = "";
      for (const linea of buf.split("\n")) {
        if (!linea.trim()) continue;
        let ev: any;
        try {
          ev = JSON.parse(linea);
        } catch {
          continue;
        }
        for (const c of ev.message?.content ?? []) {
          if (c.type === "tool_use") {
            const l: Llamada = { nombre: String(c.name).replace(/^mcp__cartera__/, ""), args: c.input };
            llamadas.push(l);
            porId.set(c.id, l);
          }
          const de = c.type === "tool_result" ? porId.get(c.tool_use_id) : undefined;
          if (de) de.salida = typeof c.content === "string" ? c.content : (c.content ?? []).map((x: any) => x.text ?? "").join("\n");
        }
        if (ev.type === "result") final = ev.result ?? "";
      }
      ok({ final, llamadas, error: final ? undefined : err.slice(0, 500) || buf.slice(-500) });
    });
  });
}

const resultados = [];
let bien = 0;
for (const p of preguntas) {
  const t = Date.now();
  const r = await correrClaude(p);
  const sinMcp = !r.llamadas.length && /no tengo acceso a ninguna herramienta|no tengo ninguna herramienta/i.test(r.final);
  const e = r.error || sinMcp
    ? { fallos: [`error del ejecutor: ${r.error ?? "el servidor MCP no llegó a conectar"}`], sospechosas: [], propias_avisadas: [], citasMalas: [] }
    : evaluar(p, r);
  const ok = aprueba(p, e);
  if (ok) bien++;
  console.log(`${ok ? "ok   " : "FALLO"} ${p.id} (${Math.round((Date.now() - t) / 1000)} s, ${r.llamadas.map((l) => l.nombre).join(" ")})`);
  for (const f of e.fallos) console.log(`        ${f}`);
  if (e.sospechosas.length) console.log(`        cifras que no salen de ninguna herramienta: ${e.sospechosas.join(", ")}`);
  if (e.propias_avisadas.length) console.log(`        cifras propias avisadas${p.permite_calculo_propio ? " (valen en esta pregunta)" : ""}: ${e.propias_avisadas.join(", ")}`);
  if (e.citasMalas.length) console.log(`        citas que no salen de ninguna herramienta: ${e.citasMalas.join(", ")}`);
  resultados.push({ ...p, modelo, internet: !!herramientas, datos: datos ?? null, respuesta: r.final, llamadas: r.llamadas, ...e, ok });
}
mkdirSync(join(RAIZ, "evals", "resultados"), { recursive: true });
const salida = join(RAIZ, "evals", "resultados", `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(salida, JSON.stringify(resultados, null, 2));
console.log(`\n${bien}/${preguntas.length} bien. Detalle: ${salida}`);
