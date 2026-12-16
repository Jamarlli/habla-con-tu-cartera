// Lanza el `claude` instalado conectado solo a este MCP. Lo usan las evals y el panel.
// Usa CLAUDE_CODE_OAUTH_TOKEN (`claude setup-token`), sin herramientas integradas y sin nada del usuario:
// Claude Code lee los CLAUDE.md de las carpetas superiores y de su carpeta de configuración, así que se
// lanza desde una carpeta fuera de la del usuario y con configuración propia.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, parse as partes, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const instalado = join(homedir(), ".local", "bin", process.platform === "win32" ? "claude.exe" : "claude");
const CLAUDE = process.env.CLAUDE_BIN ?? (existsSync(instalado) ? instalado : "claude");

const SISTEMA =
  "Eres el asistente de un cliente de banca privada que quiere entender su cartera de inversión. " +
  "Contesta en castellano, claro y breve. Tienes herramientas conectadas con sus datos.";

/**
 * Prepara una carpeta de trabajo propia (`nombre`, fuera de la del usuario) y devuelve con qué lanzar preguntas.
 * El servidor arranca con `datos` (por defecto, el reto) o, con `espacio`, vacío sobre esa carpeta de trabajo.
 */
export function prepararClaude(nombre: string, datos?: string, espacio?: string) {
  // En Windows el temporal está dentro de la carpeta del usuario: se usa la raíz de la unidad.
  const fuera = resolve(tmpdir()).toLowerCase().startsWith(resolve(homedir()).toLowerCase()) ? partes(resolve(tmpdir())).root : tmpdir();
  const carpeta = join(fuera, nombre);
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
        cartera: { command: process.execPath, args: ["--import", pathToFileURL(join(RAIZ, "node_modules", "tsx", "dist", "loader.mjs")).href, join(RAIZ, "src", "mcp-stdio.ts"), ...(espacio ? [] : ["--datos", resolve(datos ?? join(RAIZ, "data", "reto"))])],
          cwd: RAIZ,
          // nunca la carpeta de trabajo ni la caché del usuario
          env: { HABLA_CARTERA_DIR: espacio ?? join(carpeta, "espacio"), HABLA_CARTERA_CACHE: join(carpeta, "cache") },
        },
      },
    }),
  );

  /** Lanza una pregunta. La salida es stream-json: una línea JSON por mensaje. Con `sesion`, sigue esa conversación. */
  // `herramientas`: las integradas que puede usar (por defecto ninguna), p. ej. «Read» para leer los adjuntos.
  // `carpetas`: dónde puede leer, además de su carpeta (p. ej. la de los adjuntos).
  return (pregunta: string, o: { modelo: string; sesion?: string; guardarSesion?: boolean; herramientas?: string; carpetas?: string[] }) =>
    spawn(
      CLAUDE,
      ["-p", "--model", o.modelo, "--tools", o.herramientas ?? "", "--strict-mcp-config", "--mcp-config", mcp, "--setting-sources", "project", // la carpeta no tiene ajustes: así no entra la configuración del usuario
        "--system-prompt", SISTEMA, "--output-format", "stream-json", "--verbose", "--allowedTools", ["mcp__cartera", ...(o.herramientas ? o.herramientas.split(",") : [])].join(","),
        ...(o.carpetas ?? []).flatMap((c) => ["--add-dir", c]),
        ...(o.sesion ? ["--resume", o.sesion] : []), ...(o.guardarSesion ? [] : ["--no-session-persistence"]),
        "--", pregunta], // tras «--»: una pregunta que empieza por «-» no es una opción
      { cwd: carpeta, shell: false, env: entorno },
    );
}
