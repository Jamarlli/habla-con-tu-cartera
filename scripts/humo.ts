// Prueba de humo del MCP con el cliente oficial: lista las herramientas y las llama todas.
//   node --import tsx scripts/humo.ts stdio                    (vacío, sobre una carpeta de trabajo temporal: carga, borra…)
//   node --import tsx scripts/humo.ts stdio [carpeta-de-datos]  (datos fijos: las de carga deben dar error)
//   node --import tsx scripts/humo.ts http http://localhost:8787/mcp
//   HUMO_BIN=ruta/mcp-stdio.js para probar un binario instalado.
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SOLO_LOCAL } from "../src/servidor.js";

const [modo, destino] = process.argv.slice(2);
const vacio = modo !== "http" && !destino;
const tmp = mkdtempSync(join(tmpdir(), "humo-cartera-"));
const reto = join(tmp, "reto");
cpSync(join("data", "reto"), reto, { recursive: true });

type Llamada = [nombre: string, args: Record<string, unknown>, espera?: "error" | "vacio"];
const ONCE: Llamada[] = [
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
const PRECIOS: Llamada[] = [
  ["get_value_history", { desde: "2026-04-01", hasta: "2026-06-30" }],
  ["evaluate_decisions", { desde: "2026-04-01", hasta: "2026-06-30", fecha_final: "2026-09-30" }],
];
const CAPTURA = {
  cuenta: "Prueba",
  fecha: "2026-11-30",
  posiciones: [{ isin: "IE00BYX5NX33", nombre: "Fidelity MSCI World", participaciones: 100, valor_eur: 1400 }],
  efectivo_eur: 100,
  total_eur: 1500,
};
const CARGA: Llamada[] = [
  ["load_files", { rutas: [join(reto, "Movimientos de la cartera.xlsx")] }],
  ["load_positions", CAPTURA],
  ["load_example", {}],
  ["clear_data", { confirmar: true }],
];
// composición de los fondos en Morningstar y perfil frente a la cartera modelo del banco
const NUEVAS: Llamada[] = [
  ["get_exposure", { por: "grupo" }],
  ["check_profile", {}],
  ["get_fund_fees", {}],
];
const PRECIO: Llamada = ["get_price_history", { producto: "DE000A0S9GB0", desde: "2026-01-01", hasta: "2026-03-31" }];

const LLAMADAS: Llamada[] = vacio
  ? [
      ["get_overview", {}],
      ["get_positions", {}, "error"],
      ["check_profile", {}],
      PRECIO,
      ["load_example", {}],
      ...ONCE,
      ...PRECIOS,
      ...NUEVAS,
      ["clear_data", { confirmar: true }],
      ["load_files", { rutas: [join(reto, "Movimientos de la cartera.xlsx")] }],
      ["get_positions", {}],
      ["clear_data", { confirmar: true }],
      ["get_positions", {}, "error"],
      ["load_positions", CAPTURA],
      ["get_positions", {}],
      ["clear_data", { confirmar: true }],
    ]
  : [...ONCE, PRECIO, ...PRECIOS, ...NUEVAS, ...CARGA.filter(([n]) => modo !== "http" || !SOLO_LOCAL.has(n)).map(([n, a]): Llamada => [n, a, "error"])];

async function conectar(): Promise<Client> {
  const cliente = new Client({ name: "humo", version: "1.0.0" });
  if (modo === "http") {
    await cliente.connect(new StreamableHTTPClientTransport(new URL(destino)));
  } else {
    const entrada = process.env.HUMO_BIN ? [process.env.HUMO_BIN] : ["--import", "tsx", "src/mcp-stdio.ts"];
    const args = [...entrada, ...(destino ? ["--datos", destino] : [])];
    const env = { ...(process.env as Record<string, string>), HABLA_CARTERA_DIR: join(tmp, "espacio"), HABLA_CARTERA_CACHE: join(tmp, "cache") };
    await cliente.connect(new StdioClientTransport({ command: process.execPath, args, env, stderr: "inherit" }));
  }
  return cliente;
}

let fallos = 0;
const cliente = await conectar();
const { tools } = await cliente.listTools();
console.log(`${tools.length} herramientas: ${tools.map((t) => t.name).join(", ")}`);
// en la web no se ofrecen las que leen el ordenador del cliente
if (tools.length !== (modo === "http" ? 22 - SOLO_LOCAL.size : 22)) fallos++;
let primerAbierto: string | undefined;
let conDatos = !vacio;
for (const [nombre, argsFijos, espera] of LLAMADAS) {
  const args = nombre === "simulate_sale" && destino && modo !== "http" && primerAbierto ? { isin: primerAbierto } : argsFijos;
  const t = performance.now();
  const r = (await cliente.callTool({ name: nombre, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  const texto = r.content[0]?.text ?? "";
  let ok = espera === "error" ? !!r.isError && texto.startsWith("Error: ") : !r.isError && texto.startsWith("{");
  if (ok && !espera && nombre === "get_positions") primerAbierto = JSON.parse(texto).datos.posiciones[0]?.isin;
  // las de precios dicen de qué fuente sale cada serie y si es oficial
  if (ok && !espera && nombre === "get_price_history") ok = ["gestora", "oficial", "no_oficial"].includes(JSON.parse(texto).datos.marca);
  if (ok && !espera && PRECIOS.some(([n]) => n === nombre)) ok = Object.values(JSON.parse(texto).datos.precios as Record<string, { marca?: string }>).every((p) => !!p.marca);
  if (ok && !espera && nombre === "get_exposure") ok = JSON.parse(texto).datos.reparto.some((x: { grupo: string; peso_pct: number }) => x.grupo === "EE. UU." && x.peso_pct > 0);
  // con el reto, la cartera modelo de la página 5; sin datos, el reparto real vacío
  if (ok && !espera && nombre === "get_fund_fees") ok = JSON.parse(texto).datos.productos.some((x: { gastos_corrientes_pct: number | null }) => typeof x.gastos_corrientes_pct === "number");
  if (ok && !espera && nombre === "check_profile") {
    const d = JSON.parse(texto).datos;
    ok = d.preguntas.length > 0 && (conDatos ? typeof d.srri_medio === "number" || typeof d.srri_cubre_pct === "number" : d.reparto_real === null) && (!conDatos || (modo !== "http" && !!destino && !/reto/.test(destino)) || d.cartera_modelo?.pagina === 5);
  }
  if (nombre === "load_example" && ok) conDatos = true;
  if (nombre === "clear_data" && ok) conDatos = false;
  if (!ok) fallos++;
  console.log(`${ok ? "ok   " : "FALLO"} ${nombre}${espera === "error" ? " (debe dar error)" : ""} (${Math.round(performance.now() - t)} ms) ${texto.slice(0, 110).replace(/\s+/g, " ")}`);
}
await cliente.close();

if (modo === "http") {
  const g = await fetch(destino);
  console.log(`GET /mcp → ${g.status}`);
  if (g.status !== 405) fallos++;
}
rmSync(tmp, { recursive: true, force: true });
console.log(fallos ? `${fallos} fallos` : "todo bien");
process.exit(fallos ? 1 : 0);
