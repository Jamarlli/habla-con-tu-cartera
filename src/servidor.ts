import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Cartera, INSTRUCCIONES, registrar } from "./tools.js";

export const NOMBRE = "habla-con-tu-cartera";
export const VERSION = "0.1.0";

/** Un servidor MCP nuevo sobre una cartera ya cargada (barato: la cartera se reutiliza). */
export function crearServidor(cartera: Cartera): McpServer {
  const server = new McpServer({ name: NOMBRE, version: VERSION }, { instructions: INSTRUCCIONES });
  registrar(server, cartera);
  return server;
}
