import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Cartera, HERRAMIENTAS } from "./tools.js";
import { HERRAMIENTAS_V2, type Contexto } from "./tools-v2.js";
import { crearServidor, fechasWeb } from "./servidor.js";
import { Precios } from "./precios/index.js";
import { Cache } from "./precios/cache.js";
import datos from "./generated/datos.json" with { type: "json" };
import catalogo from "../data/catalogo.json" with { type: "json" };
import type { Datos } from "./core/types.js";
import type { Catalogo } from "./core/catalogo.js";
import { pagina } from "./pagina.js";
import { EspacioRemoto, borrar, caducado, esEnlace, guardar, leerVersion, type KV as Almacen } from "./remoto.js";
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
// Qué fuentes públicas no han respondido hace poco: no es de ningún cliente, así que también se comparte.
const caidas = new Map<string, number>();
/** Lo que get_overview sigue pidiendo tras responder (si no llegó a tiempo) se termina con waitUntil: llena la caché y apunta las fuentes caídas. */
type Ejecucion = { waitUntil(p: Promise<unknown>): void };
function precios(env: Env, ec?: Ejecucion): Precios {
  const kv = env.PRECIOS;
  cache ??= new Cache(kv ? { leer: (k: string) => kv.get(k), escribir: (k: string, v: string) => kv.put(k, v, { expirationTtl: 30 * 86400 }) } : null);
  return new Precios({ fetch: (u, i) => fetch(u, i), cache, maxPeticiones: 40, caidas, segundoPlano: ec && ((p) => ec.waitUntil(p)) });
}

// Los datos de los enlaces personales ya descifrados en esta instancia, con su versión y su cartera si ya se montó.
// En cada petición se mira el almacén: si los datos se borraron o cambiaron desde otra instancia, se nota.
interface Personal {
  version: string;
  datos: Datos;
  cartera?: Cartera;
}
const personales = new Map<string, Personal>();
function recordar(token: string, x: Personal | null) {
  personales.delete(token);
  if (!x) return;
  personales.set(token, x);
  if (personales.size > 4) personales.delete(personales.keys().next().value!);
}
const montar = (d: Datos) => new Cartera(d, catalogo as Catalogo);

/** Si la petición llama a una herramienta (initialize, tools/list y los avisos no necesitan los datos). */
async function esLlamada(request: Request): Promise<boolean> {
  if (request.method !== "POST") return false;
  try {
    const j = JSON.parse(await request.clone().text()) as unknown;
    return (Array.isArray(j) ? j : [j]).some((m) => (m as { method?: unknown } | null)?.method === "tools/call");
  } catch {
    return true;
  }
}

/** Sin datos (caducados o borrados): el servidor sigue hablando MCP y cada herramienta dice qué ha pasado. */
const sinDatos = (subir: string): Contexto => ({
  cartera: () => {
    throw new Error(caducado(subir));
  },
  precios: null,
  espacio: null,
  subir,
});

async function contextoPersonal(env: Env, token: string, origen: string, llamada: boolean, ec?: Ejecucion): Promise<Contexto> {
  const kv = env.PRECIOS!;
  const subir = `${origen}/subir`;
  if (!llamada) return sinDatos(subir);
  // se guarda antes de esperar: otra petición de esta instancia puede cambiar `personales` entre medias
  let p = personales.get(token);
  const r = await leerVersion(kv, token, p?.version);
  if (!r) {
    recordar(token, null);
    return sinDatos(subir);
  }
  if (r.datos || !p) recordar(token, (p = { version: r.version, datos: r.datos! }));
  const mio = p;
  // la cartera se monta solo si una herramienta la pide (initialize o tools/list no la necesitan)
  let actual: Cartera | null = null;
  // tras guardar una captura, la cartera nueva vale para esta petición; la próxima la vuelve a leer con su versión
  const espacio = new EspacioRemoto(kv, token, subir, (d) => {
    actual = d ? montar(d) : montar({ cuenta: null, documentos: [] });
    recordar(token, null);
  });
  return { cartera: () => (actual ??= mio.cartera ??= montar(mio.datos)), precios: precios(env, ec), espacio, subir, aviso: r.aviso };
}

async function mcp(request: Request, ctx: Contexto, ejemplo = false): Promise<Response> {
  if (request.method !== "POST") {
    return conCors(new Response("Este servidor MCP no tiene sesiones: usa POST.", { status: 405, headers: { Allow: "POST, OPTIONS" } }));
  }
  const server = crearServidor(ctx, ejemplo);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return conCors(await transport.handleRequest(request));
  } finally {
    void server.close();
  }
}

const MAX_SUBIDA = 8_000_000;
// Un freno por instancia (no es un límite global): cada subida es una escritura en el almacén, que en el plan gratuito son pocas al día.
const subidas = new Map<string, number[]>();
function demasiadas(ip: string): boolean {
  const ahora = Date.now();
  const t = (subidas.get(ip) ?? []).filter((x) => ahora - x < 3600_000);
  t.push(ahora);
  subidas.delete(ip);
  subidas.set(ip, t);
  if (subidas.size > 1000) subidas.delete(subidas.keys().next().value!);
  return t.length > 20;
}

/** El cuerpo, o null si pasa de `max` bytes (sin leerlo entero: un envío por trozos no trae Content-Length). */
async function leerHasta(request: Request, max: number): Promise<string | null> {
  if (!request.body) return "";
  const lector = request.body.getReader();
  const trozos: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    n += value.length;
    if (n > max) {
      void lector.cancel();
      return null;
    }
    trozos.push(value);
  }
  const todo = new Uint8Array(n);
  let i = 0;
  for (const t of trozos) {
    todo.set(t, i);
    i += t.length;
  }
  return new TextDecoder().decode(todo);
}

const esTexto = (x: unknown) => typeof x === "string";
const esHoja = (h: unknown): h is Datos["movimientos"] => {
  const x = h as Record<string, unknown> | null;
  return !!x && esTexto(x.fichero) && esTexto(x.hoja) && Array.isArray(x.filas) && x.filas.every((f) => !!f && typeof f === "object") &&
    Number.isInteger(x.filaCabecera) && (x.formato === undefined || x.formato === "es" || x.formato === "en") &&
    (x.fechas === undefined || x.fechas === "dia/mes" || x.fechas === "mes/dia");
};

/** Lo que manda la página de subida: lo leído de los ficheros en el navegador. Se comprueba montando la cartera. */
async function subir(request: Request, env: Env, origen: string): Promise<Response> {
  if (!env.PRECIOS) return Response.json({ error: "Este servidor no tiene dónde guardar datos." }, { status: 503 });
  const grande = Response.json({ error: "Demasiados datos: sube menos PDF o más pequeños." }, { status: 413 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_SUBIDA) return grande;
  if (demasiadas(request.headers.get("cf-connecting-ip") ?? "")) {
    return Response.json({ error: "Demasiadas subidas seguidas desde aquí: prueba dentro de una hora." }, { status: 429 });
  }
  const texto = await leerHasta(request, MAX_SUBIDA);
  if (texto === null) return grande;
  let datos: Datos;
  let resumen: ReturnType<typeof ejecutar>;
  try {
    const d = JSON.parse(texto) as Datos;
    const cuenta = d?.cuenta;
    const bien =
      d && Array.isArray(d.documentos) && d.documentos.every((x) => esTexto(x?.fichero) && Array.isArray(x.paginas) && x.paginas.every(esTexto)) &&
      (d.movimientos === undefined || esHoja(d.movimientos)) && (d.otrosMovimientos === undefined || (Array.isArray(d.otrosMovimientos) && d.otrosMovimientos.every(esHoja))) &&
      (cuenta === undefined || cuenta === null || (typeof cuenta === "object" && !Array.isArray(cuenta) && Object.values(cuenta).every(esTexto)));
    if (!bien) throw new Error("Los datos no tienen la forma esperada.");
    datos = { movimientos: d.movimientos, otrosMovimientos: d.otrosMovimientos, documentos: d.documentos, cuenta: cuenta ?? null };
    // antes de guardar: si algo falla, no queda nada en el almacén
    resumen = ejecutar(new Cartera(datos, catalogo as Catalogo), "get_overview", {});
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
  const token = await guardar(env.PRECIOS, datos);
  return Response.json({ enlace: `${origen}/c/${token}/mcp`, borrar: `${origen}/c/${token}/borrar`, resumen: resumen.datos, avisos: resumen.avisos.map((a) => fechasWeb(a, `${origen}/subir`)) });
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
  async fetch(request: Request, env: Env, ec?: Ejecucion): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === "/mcp") return mcp(request, { cartera: () => cartera, precios: precios(env, ec), espacio: null, subir: `${url.origin}/subir` }, true);
    if (url.pathname === "/api/subir" && request.method === "POST") return subir(request, env, url.origin);
    const personal = url.pathname.match(/^\/c\/([^/]+)\/(mcp|borrar)$/);
    if (personal && esEnlace(personal[1]) && env.PRECIOS) {
      const token = personal[1];
      if (personal[2] === "borrar") {
        if (request.method !== "POST") return new Response("Usa POST.", { status: 405 });
        const habia = await borrar(env.PRECIOS, token);
        recordar(token, null);
        return Response.json({ borrado: habia }, { status: habia ? 200 : 404 });
      }
      return mcp(request, await contextoPersonal(env, token, url.origin, await esLlamada(request), ec));
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(pagina(url.origin, [...HERRAMIENTAS, ...HERRAMIENTAS_V2], cartera), { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    if (url.pathname === "/salud") return Response.json({ ok: true, movimientos: cartera.movs.length });
    return new Response("No encontrado", { status: 404 });
  },
};
