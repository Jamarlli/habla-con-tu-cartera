import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { HERRAMIENTAS, INSTRUCCIONES, ejecutar } from "./tools.js";
import { HERRAMIENTAS_V2, ejecutarV2, type Contexto } from "./tools-v2.js";
import { VALORADAS, ejecutarValorada } from "./valoracion.js";
import type { Resultado } from "./core/types.js";

export const NOMBRE = "habla-con-tu-cartera";
export const VERSION = "0.2.0";

async function responder(f: () => Resultado<unknown> | Promise<Resultado<unknown>>) {
  try {
    return { content: [{ type: "text" as const, text: JSON.stringify(await f(), null, 1) }] };
  } catch (err) {
    return { isError: true, content: [{ type: "text" as const, text: `Error: ${(err as Error).message}` }] };
  }
}

/** Un servidor MCP con las 18 herramientas. La cartera se pide en cada llamada: las de carga la cambian. */
export function crearServidor(ctx: Contexto): McpServer {
  const server = new McpServer({ name: NOMBRE, version: VERSION }, { instructions: INSTRUCCIONES });
  for (const h of HERRAMIENTAS)
    server.registerTool(
      h.nombre,
      { title: h.titulo, description: h.descripcion, inputSchema: h.esquema, annotations: { readOnlyHint: true, openWorldHint: false } },
      (args: unknown) => responder(() => (VALORADAS.has(h.nombre) ? ejecutarValorada(ctx, h.nombre, args) : ejecutar(ctx.cartera(), h.nombre, args))),
    );
  for (const h of HERRAMIENTAS_V2)
    server.registerTool(h.nombre, { title: h.titulo, description: h.descripcion, inputSchema: h.esquema, annotations: h.anotaciones }, (args: unknown) =>
      responder(() => ejecutarV2(ctx, h.nombre, args)),
    );
  return server;
}
