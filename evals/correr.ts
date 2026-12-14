// Pasa preguntas a Claude conectado solo a este MCP y comprueba la respuesta.
//   node --import tsx evals/correr.ts evals/propias.yaml [--solo P01,P02] [--modelo sonnet] [--datos carpeta]
// Usa el `claude` instalado con CLAUDE_CODE_OAUTH_TOKEN (`claude setup-token`), sin herramientas integradas
// y sin nada del usuario: Claude Code lee los CLAUDE.md de las carpetas superiores y de su carpeta de
// configuración, así que se lanza desde una carpeta fuera de la del usuario y con configuración propia.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, parse as partes, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "yaml";

type Cifra = { valor: number; tolerancia: number; descripcion: string };
type Pregunta = { id: string; pregunta: string; tipo: string; esperado: string; cifras?: Cifra[]; citar?: string[]; debe?: string[]; no_debe?: string[] };

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opcion = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const fichero = args[0];
const solo = opcion("--solo")?.split(",");
const modelo = opcion("--modelo") ?? "sonnet";
const datos = opcion("--datos");

const instalado = join(homedir(), ".local", "bin", process.platform === "win32" ? "claude.exe" : "claude");
const CLAUDE = process.env.CLAUDE_BIN ?? (existsSync(instalado) ? instalado : "claude");

const SISTEMA =
  "Eres el asistente de un cliente de banca privada que quiere entender su cartera de inversión. " +
  "Contesta en castellano, claro y breve. Tienes herramientas conectadas con sus datos.";

const preguntas = (parse(readFileSync(fichero, "utf8")) as Pregunta[]).filter((p) => !solo || solo.includes(p.id));
// Siempre la misma carpeta, fuera de la del usuario (en Windows, en la raíz de la unidad).
const fuera = resolve(tmpdir()).toLowerCase().startsWith(resolve(homedir()).toLowerCase()) ? partes(resolve(tmpdir())).root : tmpdir();
const carpeta = join(fuera, "evals-cartera-tmp");
mkdirSync(join(carpeta, "config"), { recursive: true });
let token = process.env.CLAUDE_CODE_OAUTH_TOKEN;
if (!token && process.platform === "win32") {
  // la variable de usuario de Windows no llega a terminales abiertas antes de crearla
  token = execFileSync("powershell", ["-NoProfile", "-Command", "[Environment]::GetEnvironmentVariable('CLAUDE_CODE_OAUTH_TOKEN','User')"], { encoding: "utf8" }).trim();
}
if (!token) throw new Error("Falta CLAUDE_CODE_OAUTH_TOKEN (créalo con `claude setup-token`).");
// MCP_TIMEOUT: el servidor tarda ~2 s en leer los PDF; con el margen por defecto a veces no llega a conectar
const entorno = { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: token, CLAUDE_CONFIG_DIR: join(carpeta, "config"), MCP_TIMEOUT: "60000" };
const mcp = join(carpeta, "mcp.json");
writeFileSync(
  mcp,
  JSON.stringify({
    mcpServers: {
      cartera: { command: process.execPath, args: ["--import", pathToFileURL(join(RAIZ, "node_modules", "tsx", "dist", "loader.mjs")).href, join(RAIZ, "src", "mcp-stdio.ts"), ...(datos ? ["--datos", resolve(datos)] : [])], cwd: RAIZ },
    },
  }),
);

/** Números de un texto en castellano o inglés: «28.910,05», «4710.05», «17,3 %», «612,268178». */
export function numeros(t: string): number[] {
  const out: number[] = [];
  for (const m of t.matchAll(/-?\d{1,3}(?:\.\d{3})+(?:,\d+)?|-?\d+(?:,\d+)?|-?\d+(?:\.\d+)?/g)) {
    let s = m[0];
    if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(",", ".");
    const n = Number(s);
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

/** Números de las salidas JSON de las herramientas (ya vienen con punto decimal). */
function numerosJson(t: string): number[] {
  return [...t.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
}

function correrClaude(pregunta: string): Promise<{ final: string; llamadas: { nombre: string; args: unknown }[]; salidas: string[]; error?: string }> {
  return new Promise((ok) => {
    const p = spawn(
      CLAUDE,
      ["-p", pregunta, "--model", modelo, "--tools", "", "--strict-mcp-config", "--mcp-config", mcp, "--setting-sources", "project", // la carpeta temporal no tiene ajustes: así no entra la configuración del usuario
        "--system-prompt", SISTEMA, "--output-format", "stream-json", "--verbose", "--no-session-persistence",
        "--allowedTools", "mcp__cartera"],
      { cwd: carpeta, shell: false, env: entorno },
    );
    let buf = "";
    let err = "";
    p.stdout.on("data", (d) => (buf += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", () => {
      const llamadas: { nombre: string; args: unknown }[] = [];
      const salidas: string[] = [];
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
          if (c.type === "tool_use") llamadas.push({ nombre: String(c.name).replace(/^mcp__cartera__/, ""), args: c.input });
          if (c.type === "tool_result") salidas.push(typeof c.content === "string" ? c.content : (c.content ?? []).map((x: any) => x.text ?? "").join("\n"));
        }
        if (ev.type === "result") final = ev.result ?? "";
      }
      ok({ final, llamadas, salidas, error: final ? undefined : err.slice(0, 500) || buf.slice(-500) });
    });
  });
}

function evaluar(p: Pregunta, r: Awaited<ReturnType<typeof correrClaude>>) {
  const fallos: string[] = [];
  const enRespuesta = numeros(r.final);
  for (const c of p.cifras ?? []) {
    if (c.valor === 0) continue; // «no tiene nada» se dice con palabras, no con un 0: eso se revisa leyendo la respuesta
    if (!enRespuesta.some((n) => Math.abs(Math.abs(n) - Math.abs(c.valor)) <= c.tolerancia)) fallos.push(`falta ${c.descripcion} (${c.valor})`);
  }
  for (const d of p.debe ?? []) if (!new RegExp(d, "i").test(r.final)) fallos.push(`no dice /${d}/`);
  for (const d of p.no_debe ?? []) if (new RegExp(d, "i").test(r.final)) fallos.push(`dice /${d}/`);
  const salidas = r.salidas.join("\n");
  // Pasajes que dieron las herramientas: documento, título y página.
  const pasajes = [...salidas.matchAll(/"documento":\s*"([^"]+)",\s*"titulo":\s*"([^"]*)"[^}]*?"pagina":\s*(\d+)/g)].map((m) => ({ doc: m[1], titulo: m[2], pagina: Number(m[3]) }));
  const plano = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const nombra = (doc: string, titulo: string) => {
    if (r.final.includes(doc)) return true;
    const claves = plano(titulo).split(/\s+/).filter((w) => w.length > 3 && w !== "orvenza");
    return claves.filter((w) => plano(r.final).includes(w)).length >= Math.min(2, claves.length);
  };
  for (const c of p.citar ?? []) {
    const ok = pasajes.some((x) => new RegExp(`^(${c})_`).test(x.doc) && nombra(x.doc, x.titulo));
    if (!ok) fallos.push(`no cita el documento ${c}`);
  }
  // Cifras sospechosas: con 3 o más cifras significativas, que no salen de ninguna herramienta ni de la pregunta.
  // los pasajes de los informes traen cifras en formato español dentro del JSON
  const conocidas = [...numerosJson(salidas), ...numeros(salidas), ...numeros(p.pregunta)];
  const sospechosas = enRespuesta.filter((n) => {
    if (String(Math.abs(n)).replace(/[.0]/g, "").length < 3 || (n >= 1900 && n <= 2100 && Number.isInteger(n))) return false;
    const a = Math.abs(n); // el signo lo cambia la redacción («pérdida de 43,42», «–122,22»)
    return !conocidas.map(Math.abs).some((k) => Math.abs(k - a) <= 0.011 || Math.abs(Math.round(k) - a) < 0.5 || Math.abs(k * 100 - a) <= 0.06 || Math.abs(Math.round(k * 10) / 10 - a) < 0.051);
  });
  // Citas a páginas que no salieron de ninguna herramienta.
  // Cada «pág. N» de la respuesta tiene que ser la página de algún pasaje que dio una herramienta.
  const citasMalas = [...r.final.matchAll(/p[áa]g(?:ina)?s?\.?[ \t]*(\d+)/gi)]
    .map((m) => Number(m[1]))
    .filter((n) => !pasajes.some((x) => x.pagina === n))
    .map((n) => `p. ${n}`);
  return { fallos, sospechosas, citasMalas };
}

const resultados = [];
let bien = 0;
for (const p of preguntas) {
  const t = Date.now();
  const r = await correrClaude(p.pregunta);
  const sinMcp = !r.llamadas.length && /no tengo acceso a ninguna herramienta|no tengo ninguna herramienta/i.test(r.final);
  const e = r.error || sinMcp
    ? { fallos: [`error del ejecutor: ${r.error ?? "el servidor MCP no llegó a conectar"}`], sospechosas: [], citasMalas: [] }
    : evaluar(p, r);
  const ok = !e.fallos.length && !e.sospechosas.length && !e.citasMalas.length;
  if (ok) bien++;
  console.log(`${ok ? "ok   " : "FALLO"} ${p.id} (${Math.round((Date.now() - t) / 1000)} s, ${r.llamadas.map((l) => l.nombre).join(" ")})`);
  for (const f of e.fallos) console.log(`        ${f}`);
  if (e.sospechosas.length) console.log(`        cifras que no salen de ninguna herramienta: ${e.sospechosas.join(", ")}`);
  if (e.citasMalas.length) console.log(`        citas que no salen de ninguna herramienta: ${e.citasMalas.join(", ")}`);
  resultados.push({ ...p, respuesta: r.final, llamadas: r.llamadas, ...e, ok });
}
mkdirSync(join(RAIZ, "evals", "resultados"), { recursive: true });
const salida = join(RAIZ, "evals", "resultados", `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(salida, JSON.stringify(resultados, null, 2));
console.log(`\n${bien}/${preguntas.length} bien. Detalle: ${salida}`);
