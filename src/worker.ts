import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Cartera, HERRAMIENTAS } from "./tools.js";
import { HERRAMIENTAS_V2, type Contexto } from "./tools-v2.js";
import { crearServidor } from "./servidor.js";
import { Precios } from "./precios/index.js";
import datos from "./generated/datos.json" with { type: "json" };
import catalogo from "../data/catalogo.json" with { type: "json" };
import type { Datos } from "./core/types.js";
import type { Catalogo } from "./core/catalogo.js";
import { pagina } from "./pagina.js";

// Se construye al cargar el módulo (unos 40 ms), no dentro de una petición: el plan gratuito da ~10 ms de CPU por petición.
const cartera = new Cartera(datos as unknown as Datos, catalogo as Catalogo);

interface KV {
  get(k: string): Promise<string | null>;
  put(k: string, v: string, o?: { expirationTtl?: number }): Promise<void>;
}
interface Env {
  PRECIOS?: KV;
}

// Uno por instancia, para que la caché en memoria dure entre peticiones. Con ~50 subpeticiones por petición en el plan gratuito, 40 para las fuentes.
let ctx: Contexto | null = null;
function contexto(env: Env): Contexto {
  const kv = env.PRECIOS;
  const almacen = kv ? { leer: (k: string) => kv.get(k), escribir: (k: string, v: string) => kv.put(k, v, { expirationTtl: 30 * 86400 }) } : null;
  return (ctx ??= { cartera: () => cartera, precios: new Precios({ fetch: (u, i) => fetch(u, i), almacen, maxPeticiones: 40 }), espacio: null });
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version",
};

function conCors(r: Response): Response {
  const h = new Headers(r.headers);
  for (const [k, v] of Object.entries(CORS)) h.set(k, v);
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === "/mcp") {
      if (request.method !== "POST") {
        return conCors(new Response("Este servidor MCP no tiene sesiones: usa POST.", { status: 405, headers: { Allow: "POST, OPTIONS" } }));
      }
      const server = crearServidor(contexto(env));
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      await server.connect(transport);
      try {
        return conCors(await transport.handleRequest(request));
      } finally {
        void server.close();
      }
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(pagina(url.origin, [...HERRAMIENTAS, ...HERRAMIENTAS_V2], cartera), { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    if (url.pathname === "/salud") return Response.json({ ok: true, movimientos: cartera.movs.length });
    return new Response("No encontrado", { status: 404 });
  },
};
