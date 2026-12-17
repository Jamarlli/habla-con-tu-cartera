// Repite una conversación entera contra el servidor, turno a turno y en la misma sesión.
//   node --import tsx evals/repetir.ts <conversacion.json> <carpeta-salida> [--modelo opus] [--adjuntos carpeta]
// El JSON es { nombre, inicio: "vacio" | "ejemplo", turnos: [{ texto }] }. El agente puede leer ficheros (Read),
// como en un chat con adjuntos, pero no ejecutar nada. Con --internet también puede buscar y leer webs. Guarda, por turno, las herramientas que llamó y la respuesta.
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { prepararClaude } from "./claude.js";

interface Turno {
  texto: string;
}
interface Resultado {
  texto: string;
  herramientas: { nombre: string; args: unknown; error?: string }[];
  respuesta: string;
  segundos: number;
  error?: string;
}

const args = process.argv.slice(2);
const opcion = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const [fichero, salida] = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
if (!fichero || !salida) throw new Error("Uso: repetir.ts <conversacion.json> <carpeta-salida> [--modelo opus] [--adjuntos carpeta]");
const modelo = opcion("--modelo") ?? "opus";
const conv = JSON.parse(readFileSync(fichero, "utf8")) as { nombre: string; inicio: "vacio" | "ejemplo"; turnos: Turno[] };
if (!/^[\w-]+$/.test(conv.nombre)) throw new Error(`Nombre de conversación no válido: ${conv.nombre}`);

function usoSemanal(): number | null {
  try {
    const u = JSON.parse(readFileSync(join(homedir(), ".claude", "secondbrain", "uso.json"), "utf8"));
    return u.rate_limits?.seven_day?.used_percentage ?? null;
  } catch {
    return null;
  }
}

// la carpeta de trabajo del servidor, junto a los resultados (puede tener datos personales): vacía al empezar
const espacio = resolve(salida, `espacio-${conv.nombre}`);
const lanzar = prepararClaude(`repetir-${conv.nombre}`, undefined, espacio);

function turno(texto: string, sesion?: string): Promise<{ r: Resultado; sesion?: string }> {
  const t0 = Date.now();
  return new Promise((ok) => {
    const p = lanzar(texto, { modelo, sesion, guardarSesion: true, herramientas: args.includes("--internet") ? "Read,WebSearch,WebFetch" : "Read", carpetas: opcion("--adjuntos") ? [opcion("--adjuntos")!] : [] });
    let buf = "";
    let err = "";
    p.stdout.on("data", (d) => (buf += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", () => {
      const herramientas: Resultado["herramientas"] = [];
      const porId = new Map<string, Resultado["herramientas"][number]>();
      let respuesta = "";
      let id: string | undefined;
      for (const linea of buf.split("\n")) {
        let ev: any;
        try {
          ev = JSON.parse(linea);
        } catch {
          continue;
        }
        if (ev.type === "system" && ev.session_id) id ??= ev.session_id;
        for (const c of ev.message?.content ?? []) {
          if (c.type === "tool_use") {
            const h = { nombre: String(c.name).replace(/^mcp__cartera__/, ""), args: c.input };
            herramientas.push(h);
            porId.set(c.id, h);
          }
          if (c.type === "tool_result" && c.is_error) {
            const h = porId.get(c.tool_use_id);
            const txt = typeof c.content === "string" ? c.content : (c.content ?? []).map((x: any) => x.text ?? "").join("\n");
            if (h) (h as any).error = txt.slice(0, 600);
          }
        }
        if (ev.type === "result") {
          respuesta = ev.result ?? "";
          id ??= ev.session_id;
        }
      }
      const r: Resultado = { texto, herramientas, respuesta, segundos: Math.round((Date.now() - t0) / 1000) };
      if (!respuesta) r.error = err.slice(0, 800) || buf.slice(-800);
      ok({ r, sesion: id });
    });
  });
}

const out = join(salida, `${conv.nombre}.json`);
mkdirSync(salida, { recursive: true });
const hechos: Resultado[] = [];
if (existsSync(espacio)) rmSync(espacio, { recursive: true, force: true });
mkdirSync(espacio, { recursive: true });
const turnos: Turno[] = conv.inicio === "ejemplo" ? [{ texto: "Carga los datos de ejemplo." }, ...conv.turnos] : conv.turnos;
let sesion: string | undefined;
for (const [i, t] of turnos.entries()) {
  const uso = usoSemanal();
  if (uso !== null && uso >= 95) {
    console.log(`Uso semanal al ${uso} %: paro.`);
    break;
  }
  process.stdout.write(`${conv.nombre} ${i + 1}/${turnos.length}… `);
  const { r, sesion: s } = await turno(t.texto, sesion);
  sesion ??= s;
  hechos.push(r);
  writeFileSync(out, JSON.stringify({ nombre: conv.nombre, modelo, sesion, turnos: hechos }, null, 1));
  console.log(`${r.segundos} s, ${r.herramientas.length} herramientas${r.error ? ", ERROR" : ""}`);
  if (!sesion) {
    console.log("Sin sesión: no se puede seguir la conversación.");
    break;
  }
}
console.log(`Guardado en ${out}`);
