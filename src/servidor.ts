import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { HERRAMIENTAS, INSTRUCCIONES, SIN_DATOS, ejecutar } from "./tools.js";
import { HERRAMIENTAS_V2, ejecutarV2, esquemaDe, type Contexto } from "./tools-v2.js";
import { VALORADAS, ejecutarValorada } from "./valoracion.js";
import { corregirFechas } from "./core/movimientos.js";
import type { Resultado } from "./core/types.js";

export const NOMBRE = "habla-con-tu-cartera";
export const VERSION = "0.2.0";

/** En la versión web el servidor no ve el ordenador del cliente ni tiene el ejemplo aparte: estas no se ofrecen. */
export const SOLO_LOCAL = new Set(["find_files", "load_files", "load_example"]);

/** Qué hacer sin datos, en la versión web: el enlace personal se crea en la página de subida. */
const sinDatosWeb = (subir: string, ejemplo: boolean) =>
  ejemplo
    ? `Este conector tiene la cartera de ejemplo del servidor (una clienta ficticia), no la del cliente: dilo así. Para usar la suya, que cree su enlace personal en ${subir} (con su Excel o CSV de movimientos y sus PDF, o sin ficheros si solo tiene una captura de sus posiciones) y lo añada como conector. Un fichero adjunto al chat no llega al servidor.`
    : `Si no hay datos, pide al cliente una captura de sus posiciones (léela, enséñale lo que has leído y, cuando lo confirme, llama a load_positions) o que suba sus ficheros (Excel o CSV de movimientos y PDF del banco) en ${subir} y conecte el enlace nuevo que le da. Un fichero adjunto al chat no llega al servidor, y el servidor no ve su ordenador.`;

/** Las instrucciones de la versión web: las mismas, con la línea de qué hacer sin datos cambiada. */
export function instruccionesWeb(subir: string, ejemplo: boolean): string {
  return INSTRUCCIONES.split("\n")
    .map((l) => (l.startsWith("Si no hay datos,") ? sinDatosWeb(subir, ejemplo) : l))
    .join("\n");
}

/** En la web no hay load_files: unas fechas leídas al revés se arreglan subiendo otra vez los ficheros con el orden elegido. */
export const fechasWeb = (t: string, subir: string) =>
  (["dia/mes", "mes/dia"] as const).reduce(
    (x, o) => x.replaceAll(corregirFechas(o), `hay que volver a subir los ficheros en ${subir} eligiendo «${o === "mes/dia" ? "mes/día" : "día/mes"}» en «Orden de las fechas» junto a ese fichero, y conectar el enlace nuevo.`),
    t,
  );

const AVISO_EJEMPLO = (subir: string) =>
  `Es la cartera de ejemplo del servidor público (una clienta ficticia), no la del cliente. Para la suya, que cree su enlace personal en ${subir} y lo añada como conector.`;

async function responder(f: () => Resultado<unknown> | Promise<Resultado<unknown>>, adaptar: (t: string) => string, aviso?: string) {
  try {
    const r = await f();
    return { content: [{ type: "text" as const, text: adaptar(JSON.stringify(aviso ? { ...r, avisos: [aviso, ...r.avisos] } : r, null, 1)) }] };
  } catch (err) {
    return { isError: true, content: [{ type: "text" as const, text: adaptar(`Error: ${(err as Error).message}`) }] };
  }
}

/**
 * Un servidor MCP con las herramientas. La cartera se pide en cada llamada: las de carga la cambian.
 * Con `ctx.subir` es la versión web; `ejemplo`, el conector general (la cartera de ejemplo).
 */
export function crearServidor(ctx: Contexto, ejemplo = false): McpServer {
  const web = ctx.subir;
  const server = new McpServer({ name: NOMBRE, version: VERSION }, { instructions: web ? instruccionesWeb(web, ejemplo) : INSTRUCCIONES });
  // lo que se dice sin datos manda a load_files y find_files, que en la web no están
  const sinDatos = web ? `Que suba sus ficheros en ${web} y conecte el enlace nuevo, o dale una captura de sus posiciones y cárgala con load_positions; no calcules valores por tu cuenta.` : "";
  const adaptar = web ? (t: string) => fechasWeb(t.replaceAll(SIN_DATOS, sinDatos), web) : (t: string) => t;
  for (const h of HERRAMIENTAS)
    server.registerTool(
      h.nombre,
      // las que valoran a mercado piden los cierres a fuentes de internet
      { title: h.titulo, description: h.descripcion, inputSchema: h.esquema, annotations: { readOnlyHint: true, openWorldHint: VALORADAS.has(h.nombre) } },
      (args: unknown) =>
        responder(async () => {
          const r = VALORADAS.has(h.nombre) ? await ejecutarValorada(ctx, h.nombre, args) : ejecutar(ctx.cartera(), h.nombre, args);
          return ejemplo && web && h.nombre === "get_overview" ? { ...r, avisos: [AVISO_EJEMPLO(web), ...r.avisos] } : r;
        }, adaptar, ctx.aviso),
    );
  for (const h of HERRAMIENTAS_V2) {
    if (web && SOLO_LOCAL.has(h.nombre)) continue;
    server.registerTool(h.nombre, { title: h.titulo, description: h.descripcion, inputSchema: esquemaDe(h), annotations: h.anotaciones }, (args: unknown) =>
      responder(() => ejecutarV2(ctx, h.nombre, args), adaptar, ctx.aviso),
    );
  }
  return server;
}
