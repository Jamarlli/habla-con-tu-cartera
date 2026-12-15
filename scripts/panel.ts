// Panel para probar el agente en local: chat con Claude conectado al MCP, las preguntas de prueba y las herramientas.
//   npm run panel [-- --datos carpeta] [--puerto 4321]
// Solo escucha en 127.0.0.1: lanza el `claude` de quien lo arranca, con su cuenta.
import { createServer, type ServerResponse } from "node:http";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { cargarCarpeta } from "../src/carga-node.js";
import { Cartera, HERRAMIENTAS, ejecutar } from "../src/tools.js";
import type { Catalogo } from "../src/core/catalogo.js";
import { RAIZ, prepararClaude } from "../evals/claude.js";

const args = process.argv.slice(2);
const opcion = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const dir = resolve(opcion("--datos") ?? join(RAIZ, "data", "reto"));
const puerto = Number(opcion("--puerto") ?? 4321);

const catalogoBase = JSON.parse(readFileSync(join(RAIZ, "data", "catalogo.json"), "utf8")) as Catalogo;
const extra = join(dir, "catalogo.json");
const cartera = new Cartera(await cargarCarpeta(dir), { ...catalogoBase, ...(existsSync(extra) ? JSON.parse(readFileSync(extra, "utf8")) : {}) });
const lanzar = prepararClaude("panel-cartera-tmp", dir);

const listar = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? listar(join(d, n)) : [join(d, n)]));
const ficheros = listar(dir).filter((f) => /\.(xlsx?|pdf)$/i.test(f)).map((f) => relative(dir, f).replace(/\\/g, "/"));

// Preguntas de prueba con la última respuesta guardada de cada una (si se pasaron las evals).
type Caso = { id: string; pregunta: string; tipo: string; esperado: string; respuesta?: string; llamadas?: unknown[]; ok?: boolean };
const guardadas = new Map<string, Caso>();
const resultados = join(RAIZ, "evals", "resultados");
if (existsSync(resultados))
  for (const f of readdirSync(resultados).filter((f) => f.endsWith(".json")).sort())
    for (const c of JSON.parse(readFileSync(join(resultados, f), "utf8")) as Caso[]) guardadas.set(c.id, c);
const preguntas = ["propias", "reservadas"].flatMap((t) =>
  (parse(readFileSync(join(RAIZ, "evals", `${t}.yaml`), "utf8")) as Caso[]).map((p) => {
    const g = guardadas.get(p.id);
    return { id: p.id, tanda: t, pregunta: p.pregunta, tipo: p.tipo, esperado: p.esperado, guardada: g && g.pregunta === p.pregunta ? { respuesta: g.respuesta, llamadas: g.llamadas, ok: g.ok } : null };
  }),
);
const herramientas = HERRAMIENTAS.map((h) => ({ nombre: h.nombre, titulo: h.titulo, descripcion: h.descripcion, esquema: z.toJSONSchema(z.object(h.esquema), { io: "input", unrepresentable: "any" }) }));

function json(res: ServerResponse, estado: number, cuerpo: unknown) {
  res.writeHead(estado, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(cuerpo));
}

const leerCuerpo = (req: import("node:http").IncomingMessage) =>
  new Promise<any>((ok, mal) => {
    let s = "";
    req.on("data", (d) => (s += d)).on("end", () => {
      try { ok(s ? JSON.parse(s) : {}); } catch (e) { mal(e); }
    });
  });

/** Pasa la salida stream-json de claude a eventos simples, uno por línea. */
function traducir(ev: any): object[] {
  if (ev.type === "system" && ev.subtype === "init") return [{ tipo: "inicio", sesion: ev.session_id, mcp: ev.mcp_servers }];
  if (ev.type === "result") return [{ tipo: "fin", texto: ev.result ?? "", sesion: ev.session_id, error: ev.is_error, ms: ev.duration_ms, coste: ev.total_cost_usd }];
  const out: object[] = [];
  for (const c of ev.message?.content ?? []) {
    if (c.type === "text" && c.text?.trim()) out.push({ tipo: "texto", texto: c.text });
    if (c.type === "tool_use") out.push({ tipo: "llamada", id: c.id, nombre: String(c.name).replace(/^mcp__cartera__/, ""), args: c.input });
    if (c.type === "tool_result")
      out.push({ tipo: "resultado", id: c.tool_use_id, error: !!c.is_error, texto: typeof c.content === "string" ? c.content : (c.content ?? []).map((x: any) => x.text ?? "").join("\n") });
  }
  return out;
}

const origen = `http://127.0.0.1:${puerto}`;
createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", origen);
  // Otra web abierta en el navegador no puede usar el panel: solo peticiones de la propia página.
  if (req.method === "POST" && req.headers.origin !== origen && req.headers.origin !== `http://localhost:${puerto}`) return json(res, 403, { error: "origen no permitido" });
  try {
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(readFileSync(join(RAIZ, "scripts", "panel.html")));
    }
    if (req.method === "GET" && url.pathname === "/api/inicio") return json(res, 200, { carpeta: dir, ficheros, preguntas, herramientas });
    if (req.method === "POST" && url.pathname === "/api/herramienta") {
      const { nombre, args } = await leerCuerpo(req);
      try { return json(res, 200, { ok: true, resultado: ejecutar(cartera, nombre, args) }); }
      catch (e) { return json(res, 200, { ok: false, error: (e as Error).message }); }
    }
    if (req.method === "POST" && url.pathname === "/api/preguntar") {
      const { pregunta, sesion, modelo } = await leerCuerpo(req);
      if (typeof pregunta !== "string" || !pregunta.trim()) return json(res, 400, { error: "falta la pregunta" });
      const p = lanzar(pregunta, { modelo: ["haiku", "sonnet", "opus"].includes(modelo) ? modelo : "sonnet", sesion: typeof sesion === "string" ? sesion : undefined, guardarSesion: true });
      res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache" });
      let buf = "", err = "", fin = false;
      p.stdout.on("data", (d) => {
        buf += d;
        const lineas = buf.split("\n");
        buf = lineas.pop()!;
        for (const l of lineas) {
          let ev; try { ev = JSON.parse(l); } catch { continue; }
          for (const e of traducir(ev)) { if ((e as any).tipo === "fin") fin = true; res.write(JSON.stringify(e) + "\n"); }
        }
      });
      p.stderr.on("data", (d) => (err += d));
      p.on("close", (codigo) => {
        if (!fin) res.write(JSON.stringify({ tipo: "fin", error: true, texto: `Claude terminó sin respuesta (código ${codigo}). ${err.slice(0, 400)}` }) + "\n");
        res.end();
      });
      res.on("close", () => { if (p.exitCode === null) p.kill(); });
      return;
    }
    json(res, 404, { error: "no encontrado" });
  } catch (e) {
    json(res, 500, { error: (e as Error).message });
  }
}).listen(puerto, "127.0.0.1", () => {
  console.log(`Panel en ${origen}  ·  ${cartera.movs.length} movimientos y ${cartera.bib.info.length} documentos de ${dir}`);
});
