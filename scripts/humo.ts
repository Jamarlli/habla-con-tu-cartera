// Prueba de humo del MCP con el cliente oficial: lista las herramientas y las llama todas.
//   node --import tsx scripts/humo.ts stdio [carpeta-de-datos]      (HUMO_BIN=ruta/mcp-stdio.js para probar un binario instalado)
//   node --import tsx scripts/humo.ts http http://localhost:8787/mcp
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [modo, destino] = process.argv.slice(2);

const LLAMADAS: [string, Record<string, unknown>][] = [
  ["get_overview", {}],
  ["get_positions", {}],
  ["get_transactions", { limite: 3 }],
  ["get_cash_flows", { agrupar: "mes" }],
  ["get_realized_gains", {}],
  ["get_performance", {}],
  ["get_allocation", { por: "region" }],
  ["resolve_instrument", { texto: "oro" }],
  ["search_documents", { consulta: "renta fija duración" }],
  ["get_bank_view", { isin: "semiconductores" }],
  ["simulate_sale", { isin: "S&P", participaciones: 30 }], // con otros datos, el primer producto abierto
];

async function conectar(): Promise<Client> {
  const cliente = new Client({ name: "humo", version: "1.0.0" });
  if (modo === "http") {
    await cliente.connect(new StreamableHTTPClientTransport(new URL(destino)));
  } else {
    // HUMO_BIN: probar el binario ya instalado (p. ej. el de `npx`) en vez del código fuente
    const entrada = process.env.HUMO_BIN ? [process.env.HUMO_BIN] : ["--import", "tsx", "src/mcp-stdio.ts"];
    const args = [...entrada, ...(destino ? ["--datos", destino] : [])];
    await cliente.connect(new StdioClientTransport({ command: process.execPath, args, stderr: "inherit" }));
  }
  return cliente;
}

let fallos = 0;
const cliente = await conectar();
const { tools } = await cliente.listTools();
console.log(`${tools.length} herramientas: ${tools.map((t) => t.name).join(", ")}`);
if (tools.length !== LLAMADAS.length) fallos++;
let primerAbierto: string | undefined;
for (const [nombre, argsFijos] of LLAMADAS) {
  const args = nombre === "simulate_sale" && destino && modo !== "http" && primerAbierto ? { isin: primerAbierto } : argsFijos;
  const t = performance.now();
  const r = (await cliente.callTool({ name: nombre, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  const texto = r.content[0]?.text ?? "";
  const ok = !r.isError && texto.startsWith("{");
  if (!ok) fallos++;
  if (ok && nombre === "get_positions") primerAbierto = JSON.parse(texto).datos.posiciones[0]?.isin;
  console.log(`${ok ? "ok   " : "FALLO"} ${nombre} (${Math.round(performance.now() - t)} ms) ${texto.slice(0, 110).replace(/\s+/g, " ")}`);
}
await cliente.close();

if (modo === "http") {
  const g = await fetch(destino);
  console.log(`GET /mcp → ${g.status}`);
  if (g.status !== 405) fallos++;
}
console.log(fallos ? `${fallos} fallos` : "todo bien");
process.exit(fallos ? 1 : 0);
