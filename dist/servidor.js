import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { HERRAMIENTAS, INSTRUCCIONES, ejecutar } from "./tools.js";
import { HERRAMIENTAS_V2, ejecutarV2 } from "./tools-v2.js";
export const NOMBRE = "habla-con-tu-cartera";
export const VERSION = "0.2.0";
async function responder(f) {
    try {
        return { content: [{ type: "text", text: JSON.stringify(await f(), null, 1) }] };
    }
    catch (err) {
        return { isError: true, content: [{ type: "text", text: `Error: ${err.message}` }] };
    }
}
/** Un servidor MCP con las 18 herramientas. La cartera se pide en cada llamada: las de carga la cambian. */
export function crearServidor(ctx) {
    const server = new McpServer({ name: NOMBRE, version: VERSION }, { instructions: INSTRUCCIONES });
    for (const h of HERRAMIENTAS)
        server.registerTool(h.nombre, { title: h.titulo, description: h.descripcion, inputSchema: h.esquema, annotations: { readOnlyHint: true, openWorldHint: false } }, (args) => responder(() => ejecutar(ctx.cartera(), h.nombre, args)));
    for (const h of HERRAMIENTAS_V2)
        server.registerTool(h.nombre, { title: h.titulo, description: h.descripcion, inputSchema: h.esquema, annotations: h.anotaciones }, (args) => responder(() => ejecutarV2(ctx, h.nombre, args)));
    return server;
}
