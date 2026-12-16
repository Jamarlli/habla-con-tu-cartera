import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Cartera, HERRAMIENTAS } from "./tools.js";
import { HERRAMIENTAS_V2, type Contexto } from "./tools-v2.js";
import { crearServidor } from "./servidor.js";
import { Precios } from "./precios/index.js";
import { Cache } from "./precios/cache.js";
import datos from "./generated/datos.json" with { type: "json" };
import catalogo from "../data/catalogo.json" with { type: "json" };
import type { Datos } from "./core/types.js";
import type { Catalogo } from "./core/catalogo.js";
import { pagina } from "./pagina.js";
import { EspacioRemoto, borrar, esEnlace, guardar, leerVersion, type KV as Almacen } from "./remoto.js";
import { ejecutar } from "./tools.js";

// Se construye al cargar el módulo (unos 40 ms), no dentro de una petición: el plan gratuito da ~10 ms de CPU por petición.
const cartera = new Cartera(datos as unknown as Datos, catalogo as Catalogo);

interface Env {
  /** Caché de precios y, con el prefijo «usuario:», los datos cifrados que suben los usuarios. */
  PRECIOS?: Almacen;
}

// La caché en memoria se comparte entre peticiones de la misma instancia; los límites (40 subpeticiones de las ~50 del plan
// gratuito, el plazo y las promesas en curso) son de cada petición, así que Precios es nuevo en cada una.
let cache: Cache | null = null;
function precios(env: Env): Precios {
  const kv = env.PRECIOS;
  cache ??= new Cache(kv ? { leer: (k: string) => kv.get(k), escribir: (k: string, v: string) => kv.put(k, v, { expirationTtl: 30 * 86400 }) } : null);
  return new Precios({ fetch: (u, i) => fetch(u, i), cache, maxPeticiones: 40 });
}

// Las carteras de los enlaces personales ya montadas en esta instancia (descifrar y montar cuesta CPU), con su versión.
// En cada petición se mira el almacén: si los datos se borraron o cambiaron desde otra instancia, se nota.
const personales = new Map<string, { version: string; cartera: Cartera }>();
function recordar(token: string, x: { version: string; cartera: Cartera } | null) {
  personales.delete(token);
  if (!x) return;
  personales.set(token, x);
  if (personales.size > 20) personales.delete(personales.keys().next().value!);
}
const montar = (d: Datos) => new Cartera(d, catalogo as Catalogo);

async function contextoPersonal(env: Env, token: string, origen: string): Promise<Contexto | null> {
  const kv = env.PRECIOS!;
  const r = await leerVersion(kv, token, personales.get(token)?.version);
  if (!r) {
    recordar(token, null);
    return null;
  }
  if (r.datos) recordar(token, { version: r.version, cartera: montar(r.datos) });
  let actual = personales.get(token)!.cartera;
  // tras guardar una captura, la cartera nueva vale para esta petición; la próxima la vuelve a leer con su versión
  const espacio = new EspacioRemoto(kv, token, `${origen}/subir`, (d) => {
    actual = d ? montar(d) : montar({ cuenta: null, documentos: [] });
    recordar(token, null);
  });
  return { cartera: () => actual, precios: precios(env), espacio, subir: `${origen}/subir` };
}

async function mcp(request: Request, ctx: Contexto): Promise<Response> {
  if (request.method !== "POST") {
    return conCors(new Response("Este servidor MCP no tiene sesiones: usa POST.", { status: 405, headers: { Allow: "POST, OPTIONS" } }));
  }
  const server = crearServidor(ctx);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return conCors(await transport.handleRequest(request));
  } finally {
    void server.close();
  }
}

/** Lo que manda la página de subida: lo leído de los ficheros en el navegador. Se comprueba montando la cartera. */
async function subir(request: Request, env: Env, origen: string): Promise<Response> {
  if (!env.PRECIOS) return Response.json({ error: "Este servidor no tiene dónde guardar datos." }, { status: 503 });
  const texto = await request.text();
  if (texto.length > 8_000_000) return Response.json({ error: "Demasiados datos: sube menos PDF o más pequeños." }, { status: 413 });
  let datos: Datos;
  let c: Cartera;
  try {
    const d = JSON.parse(texto) as Datos;
    const hoja = (h: unknown) => !!h && typeof (h as { fichero?: unknown }).fichero === "string" && Array.isArray((h as { filas?: unknown }).filas);
    const bien =
      d && Array.isArray(d.documentos) && d.documentos.every((x) => typeof x?.fichero === "string" && Array.isArray(x.paginas) && x.paginas.every((p) => typeof p === "string")) &&
      (d.movimientos === undefined || hoja(d.movimientos)) && (d.otrosMovimientos === undefined || (Array.isArray(d.otrosMovimientos) && d.otrosMovimientos.every(hoja)));
    if (!bien) throw new Error("Los datos no tienen la forma esperada.");
    if (!d.movimientos) throw new Error("Hace falta al menos un Excel o CSV de movimientos.");
    datos = { movimientos: d.movimientos, otrosMovimientos: d.otrosMovimientos, documentos: d.documentos, cuenta: d.cuenta ?? null };
    c = new Cartera(datos, catalogo as Catalogo);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
  const token = await guardar(env.PRECIOS, datos);
  const r = ejecutar(c, "get_overview", {});
  return Response.json({ enlace: `${origen}/c/${token}/mcp`, borrar: `${origen}/c/${token}/borrar`, resumen: r.datos, avisos: r.avisos });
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
    if (url.pathname === "/mcp") return mcp(request, { cartera: () => cartera, precios: precios(env), espacio: null, subir: `${url.origin}/subir` });
    if (url.pathname === "/api/subir" && request.method === "POST") return subir(request, env, url.origin);
    const personal = url.pathname.match(/^\/c\/([^/]+)\/(mcp|borrar)$/);
    if (personal && esEnlace(personal[1]) && env.PRECIOS) {
      const token = personal[1];
      if (personal[2] === "borrar") {
        if (request.method !== "POST") return new Response("Usa POST.", { status: 405 });
        await borrar(env.PRECIOS, token);
        recordar(token, null);
        return Response.json({ borrado: true });
      }
      const ctx = await contextoPersonal(env, token, url.origin);
      if (!ctx) return conCors(new Response(`Este enlace ya no tiene datos (se borran a los 7 días). Vuelve a subirlos en ${url.origin}/subir.`, { status: 404 }));
      return mcp(request, ctx);
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(pagina(url.origin, [...HERRAMIENTAS, ...HERRAMIENTAS_V2], cartera), { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    if (url.pathname === "/salud") return Response.json({ ok: true, movimientos: cartera.movs.length });
    return new Response("No encontrado", { status: 404 });
  },
};
