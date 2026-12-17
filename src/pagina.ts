import type { Cartera } from "./tools.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export const REPO = "https://github.com/Jamarlli/habla-con-tu-cartera";

const PREGUNTAS = [
  "¿Cuánto llevo ganado desde que empecé?",
  "¿Qué tengo ahora y cuánto pesa cada cosa?",
  "¿Cuánto gané o perdí con el oro?",
  "¿Qué opina el banco del fondo de semiconductores que tengo?",
  "¿Cuánto he pagado en comisiones?",
  "¿Cuánto vale hoy mi cartera?",
  "Hazme un gráfico de cómo ha evolucionado el valor de mi cartera.",
  "¿Hice bien en traspasar el fondo en abril?",
];

const SOLO_LOCAL = new Set(["find_files", "load_files", "load_example"]);
const CON_ENLACE = new Set(["load_positions", "clear_data"]);

export function pagina(origen: string, herramientas: { nombre: string; titulo: string }[], c: Cartera): string {
  const mcp = `${origen}/mcp`;
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Habla con tu cartera · servidor MCP</title>
<style>
  body{font:16px/1.55 system-ui,-apple-system,Segoe UI,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#1d1d1f}
  h1{font-size:28px;margin-bottom:4px} h2{font-size:19px;margin-top:32px}
  code,pre{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:14px;background:#f4f4f6;border-radius:6px}
  code{padding:2px 5px} pre{padding:12px 14px;overflow-x:auto}
  .url{font-size:18px;padding:10px 14px;display:block;border:1px solid #ddd}
  li{margin:4px 0} .gris{color:#666}
</style>
</head>
<body>
<h1>Habla con tu cartera</h1>
<p class="gris">Servidor MCP para que un cliente pregunte por su cartera de inversión a su propio asistente y reciba cifras exactas, precios de mercado con su fuente y citas de los informes del banco.</p>

<h2>Conectarlo</h2>
<code class="url">${esc(mcp)}</code>
<ul>
  <li><b>Claude</b> (web o escritorio): Ajustes → Conectores → Añadir conector personalizado → pega la URL.</li>
  <li><b>Claude Code</b>: <code>claude mcp add --transport http cartera ${esc(mcp)}</code></li>
  <li><b>Con tus propios datos, sin instalar nada</b>: <a href="/subir">sube tus ficheros</a> (Excel o CSV de movimientos y PDF del banco), o crea el enlace sin ficheros si solo tienes una captura de tus posiciones. Se leen en tu navegador y te da un enlace de conector personal para Claude, ChatGPT, Gemini o cualquier asistente con MCP remoto. Se guarda cifrado y se borra a los 7 días sin usarlo.</li>
  <li><b>ChatGPT</b>: Ajustes → Aplicaciones → Ajustes avanzados → Modo desarrollador → Crear aplicación → pega la URL (sin autenticación).</li>
  <li><b>Gemini CLI</b>: <code>gemini mcp add --transport http cartera ${esc(mcp)}</code></li>
  <li><b>Con tus propios datos, en local</b>: <code>npx -y github:Jamarlli/habla-con-tu-cartera</code>. Arranca vacío y el asistente te pide tus ficheros (el Excel de movimientos y los PDF) o una captura de tus posiciones. Lo guarda en tu ordenador, en <code>~/.habla-con-tu-cartera/</code>.</li>
</ul>
<p>Este servidor público usa el material del reto: ${c.movs.length} movimientos de ${esc(c.campo("titular", "cliente") ?? "la cartera")} entre el ${c.primera} y el ${c.corte}, y ${c.bib.info.length} informes PDF. Aquí no se pueden cargar datos: para los tuyos, <a href="/subir">crea tu enlace</a> y úsalo como conector.</p>
<p><b>Precios de mercado.</b> Para la evolución diaria y para juzgar decisiones, el servidor consulta fuentes públicas: primero la gestora o la bolsa (Vanguard, BME, Euronext, Nasdaq) y, si no, Morningstar, Yahoo Finance o Boursorama; el cambio de divisa, del BCE. Cada respuesta dice de qué fuente sale y si es oficial. Es una demo para uso personal, sin ánimo comercial.</p>

<h2>Preguntas para probar</h2>
<ul>${PREGUNTAS.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>

<h2>Herramientas</h2>
<ul>${herramientas.map((h) => `<li><code>${h.nombre}</code>: ${esc(h.titulo)}${SOLO_LOCAL.has(h.nombre) ? ' <span class="gris">(solo en local)</span>' : CON_ENLACE.has(h.nombre) ? ' <span class="gris">(en local o con tu enlace personal)</span>' : ""}</li>`).join("")}</ul>
<p>El modelo no calcula nada: cada cifra sale de una herramienta determinista, con su fuente y su fecha. Si un dato no está, lo dice.</p>

<p class="gris">Código y explicación: <a href="${REPO}">${REPO}</a></p>
</body>
</html>`;
}
