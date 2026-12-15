// Panel para probar el agente en local: chat con Claude conectado al MCP, las preguntas de prueba y las herramientas.
//   npm run panel [-- --datos carpeta] [--puerto 4321]
// Solo escucha en 127.0.0.1: lanza el `claude` de quien lo arranca, con su cuenta.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { cargarCarpeta } from "../src/carga-node.js";
import { Cartera, HERRAMIENTAS, ejecutar } from "../src/tools.js";
import type { Catalogo } from "../src/core/catalogo.js";
import { RAIZ, prepararClaude } from "../evals/claude.js";

const args = process.argv.slice(2);
const opcion = (n: string) => args.find((a) => a.startsWith(n + "="))?.slice(n.length + 1) ?? (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const reto = join(RAIZ, "data", "reto");
const dir = resolve(opcion("--datos") ?? reto);
const puerto = Number(opcion("--puerto") ?? 4321);
if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) throw new Error(`--puerto no válido: ${opcion("--puerto")}`);

const catalogoBase = JSON.parse(readFileSync(join(RAIZ, "data", "catalogo.json"), "utf8")) as Catalogo;
const extra = join(dir, "catalogo.json");
const cartera = new Cartera(await cargarCarpeta(dir), { ...catalogoBase, ...(existsSync(extra) ? JSON.parse(readFileSync(extra, "utf8")) : {}) });
// Una carpeta por puerto: dos paneles a la vez no se pisan la configuración.
let lanzar: ReturnType<typeof prepararClaude> | undefined;

const listar = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? listar(join(d, n)) : [join(d, n)]));
const ficheros = listar(dir).filter((f) => /\.(xlsx?|pdf)$/i.test(f) && !/(^|[\\/])~\$[^\\/]*$/.test(f)).map((f) => relative(dir, f).replace(/\\/g, "/"));

// Preguntas de prueba. Lo esperado y la última respuesta guardada son del material del reto: con otros datos no se enseñan.
type Caso = { id: string; pregunta: string; tipo: string; esperado: string; respuesta?: string; llamadas?: unknown[]; ok?: boolean; modelo?: string; datos?: string | null };
const esReto = process.platform === "win32" ? dir.toLowerCase() === reto.toLowerCase() : dir === reto;
const guardadas = new Map<string, Caso>();
const resultados = join(RAIZ, "evals", "resultados");
if (esReto && existsSync(resultados))
  for (const f of readdirSync(resultados).filter((f) => f.endsWith(".json")).sort())
    for (const c of JSON.parse(readFileSync(join(resultados, f), "utf8")) as Caso[]) if (!c.datos) guardadas.set(c.id, c);
const preguntas = ["propias", "reservadas"].flatMap((t) =>
  (parse(readFileSync(join(RAIZ, "evals", `${t}.yaml`), "utf8")) as Caso[]).map((p) => {
    const g = guardadas.get(p.id);
    return { id: p.id, tanda: t, pregunta: p.pregunta, tipo: p.tipo, esperado: esReto ? p.esperado : null, guardada: g && g.pregunta === p.pregunta ? { respuesta: g.respuesta, llamadas: g.llamadas, ok: g.ok, modelo: g.modelo ?? "sonnet" } : null };
  }),
);
const herramientas = HERRAMIENTAS.map((h) => ({ nombre: h.nombre, titulo: h.titulo, descripcion: h.descripcion, esquema: z.toJSONSchema(z.object(h.esquema), { io: "input", unrepresentable: "any" }) }));

function json(res: ServerResponse, estado: number, cuerpo: unknown) {
  res.writeHead(estado, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(cuerpo));
}

class PeticionMala extends Error {}
const leerCuerpo = (req: IncomingMessage) =>
  new Promise<Record<string, unknown>>((ok, mal) => {
    let s = "", grande = false;
    req.setEncoding("utf8");
    req.on("data", (d: string) => {
      if (grande) return;
      s += d;
      if (s.length > 100_000) { grande = true; mal(new PeticionMala("petición demasiado grande")); }
    });
    req.on("error", mal);
    req.on("end", () => {
      if (grande) return;
      let v: unknown;
      try { v = s ? JSON.parse(s) : {}; } catch { return mal(new PeticionMala("JSON no válido")); }
      if (typeof v !== "object" || v === null || Array.isArray(v)) return mal(new PeticionMala("se esperaba un objeto JSON"));
      ok(v as Record<string, unknown>);
    });
  });

/** Pasa la salida stream-json de claude a eventos simples, uno por línea. */
function traducir(ev: any): object[] {
  if (ev.type === "system" && ev.subtype === "init") return [{ tipo: "inicio", sesion: ev.session_id }];
  if (ev.type === "result") return [{ tipo: "fin", texto: ev.result || (ev.errors ?? []).join("; "), sesion: ev.session_id, error: ev.is_error }];
  const out: object[] = [];
  for (const c of ev.message?.content ?? []) {
    if (c.type === "tool_use") out.push({ tipo: "llamada", id: c.id, nombre: String(c.name).replace(/^mcp__cartera__/, ""), args: c.input });
    if (c.type === "tool_result")
      out.push({ tipo: "resultado", id: c.tool_use_id, error: !!c.is_error, texto: typeof c.content === "string" ? c.content : (c.content ?? []).map((x: any) => x.text ?? "").join("\n") });
  }
  return out;
}

function preguntar(res: ServerResponse, pregunta: string, modelo: string, sesion?: string) {
  res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache" });
  const escribir = (e: object) => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(e) + "\n"); };
  let buf = "", err = "", fin = false, cerrado = false;
  let p;
  try {
    lanzar ??= prepararClaude(`panel-cartera-${puerto}`, dir);
    p = lanzar(pregunta, { modelo, sesion, guardarSesion: true });
  } catch (e) {
    escribir({ tipo: "fin", error: true, texto: `No se pudo preparar claude: ${(e as Error).message}` });
    return res.end();
  }
  const linea = (l: string) => {
    let ev; try { ev = JSON.parse(l); } catch { return; }
    for (const e of traducir(ev)) { if ((e as { tipo: string }).tipo === "fin") fin = true; escribir(e); }
  };
  const terminar = (motivo: string) => {
    if (cerrado) return;
    cerrado = true;
    if (buf.trim()) linea(buf);
    if (!fin) escribir({ tipo: "fin", error: true, texto: motivo });
    if (!res.writableEnded) res.end();
  };
  p.stdout.setEncoding("utf8");
  p.stderr.setEncoding("utf8");
  p.stdout.on("data", (d: string) => {
    buf += d;
    const lineas = buf.split("\n");
    buf = lineas.pop()!;
    lineas.forEach(linea);
  });
  p.stderr.on("data", (d: string) => (err += d));
  // Sin este manejador, un `claude` que no arranca (no instalado, ruta mala) tumbaría el panel entero.
  p.on("error", (e) => terminar(`No se pudo lanzar claude: ${e.message}`));
  p.on("close", (codigo) => terminar(`Claude terminó sin respuesta (código ${codigo}). ${err.slice(0, 400)}`));
  res.on("close", () => { if (p.exitCode === null && !p.killed) p.kill(); });
}

const permitidos = [`127.0.0.1:${puerto}`, `localhost:${puerto}`];
createServer(async (req, res) => {
  // Host: otra web que resuelva su dominio a 127.0.0.1 (DNS rebinding) no puede leer nada.
  // Origin: otra web abierta en el navegador no puede lanzar preguntas ni herramientas.
  if (!permitidos.includes(req.headers.host ?? "")) return json(res, 403, { error: "host no permitido" });
  if (req.method === "POST" && !permitidos.some((h) => req.headers.origin === `http://${h}`)) return json(res, 403, { error: "origen no permitido" });
  // Solo la ruta: con new URL, una ruta como «//a:b:c/» se leería como otro servidor y lanzaría un error.
  const ruta = (req.url ?? "/").split("?")[0];
  try {
    if (req.method === "GET" && ruta === "/") {
      const html = readFileSync(join(RAIZ, "scripts", "panel.html"));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY" });
      return res.end(html);
    }
    if (req.method === "GET" && ruta === "/marked.js") {
      const js = join(RAIZ, "node_modules", "marked", "lib", "marked.umd.js");
      if (!existsSync(js)) return json(res, 404, { error: "Falta la librería marked: ejecuta npm install." });
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      return res.end(readFileSync(js));
    }
    if (req.method === "GET" && ruta === "/api/inicio") return json(res, 200, { carpeta: dir, ficheros, preguntas, herramientas });
    if (req.method === "POST" && ruta === "/api/herramienta") {
      const { nombre, args } = await leerCuerpo(req);
      try { return json(res, 200, { ok: true, resultado: ejecutar(cartera, String(nombre), args) }); }
      catch (e) { return json(res, 200, { ok: false, error: (e as Error).message }); }
    }
    if (req.method === "POST" && ruta === "/api/preguntar") {
      const { pregunta, sesion, modelo } = await leerCuerpo(req);
      if (typeof pregunta !== "string" || !pregunta.trim()) return json(res, 400, { error: "falta la pregunta" });
      if (sesion != null && !(typeof sesion === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sesion))) return json(res, 400, { error: "sesión no válida" });
      return preguntar(res, pregunta, ["haiku", "sonnet", "opus"].includes(modelo as string) ? (modelo as string) : "sonnet", (sesion as string) ?? undefined);
    }
    json(res, 404, { error: "no encontrado" });
  } catch (e) {
    if (res.headersSent) return res.end();
    json(res, e instanceof PeticionMala ? 400 : 500, { error: (e as Error).message });
  }
}).listen(puerto, "127.0.0.1", () => {
  console.log(`Panel en http://127.0.0.1:${puerto}  ·  ${cartera.movs.length} movimientos y ${cartera.bib.info.length} documentos de ${dir}`);
});
