// Vuelve a puntuar un resultado guardado de correr.ts con los yaml y el corrector de ahora, sin lanzar el modelo.
//   node --import tsx evals/puntuar.ts evals/resultados/<fecha>.json
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RAIZ } from "./claude.js";
import { aprueba, cargarPreguntas, evaluar, motivos, type Llamada, type Pregunta } from "./corrector.js";

const preguntas = new Map<string, Pregunta>();
for (const f of ["propias", "reservadas", "v2", "vacio"]) for (const p of cargarPreguntas(join(RAIZ, "evals", `${f}.yaml`)).preguntas) preguntas.set(p.id, p);

const guardados = JSON.parse(readFileSync(process.argv[2], "utf8")) as { id: string; respuesta: string; llamadas: Llamada[]; ok: boolean }[];
let bien = 0;
for (const x of guardados) {
  const p = preguntas.get(x.id);
  if (!p) throw new Error(`${x.id} ya no está en ningún yaml.`);
  // sin salidas guardadas (resultados de antes del 17-12-2026) no se pueden comprobar cifras ni citas
  const sinSalidas = x.llamadas.some((l) => !/^Web/.test(l.nombre) && l.salida === undefined);
  const e = evaluar(p, { final: x.respuesta, llamadas: x.llamadas });
  const ok = aprueba(p, e);
  if (ok) bien++;
  console.log(`${ok ? "ok   " : "FALLO"} ${x.id}${ok !== x.ok ? ` (antes ${x.ok ? "ok" : "FALLO"})` : ""}${sinSalidas ? " (sin salidas guardadas)" : ""}`);
  for (const m of motivos(p, e)) console.log(`        ${m}`);
}
console.log(`\n${bien}/${guardados.length} bien.`);
