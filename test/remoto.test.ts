// La versión web con datos propios: subir lo leído, conectar el enlace personal por MCP, guardar una captura y borrar.
import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { cargarCarpeta } from "../src/carga-node.js";
import { AVISO_LISTA, EspacioRemoto, guardar, leer, leerVersion, type KV } from "../src/remoto.js";
import type { Captura } from "../src/core/capturas.js";
import worker from "../src/worker.js";
import { instruccionesWeb } from "../src/servidor.js";
import { INSTRUCCIONES } from "../src/tools.js";

// Con `espera`, cada operación tarda un poco al azar, como el almacén de verdad: así se ven las escrituras que se pisan.
// `lista`: "lenta" si list solo ve las claves de cuando se llamó a publicar() (en el de verdad tarda hasta un minuto), "falla" si da error
// (el límite diario). `porSegundo`: como el de verdad, una segunda escritura a la misma clave en el mismo segundo falla.
function almacen(espera = 0, o: { lista?: "lenta" | "falla"; porSegundo?: boolean } = {}): KV & { datos: Map<string, string>; ops: string[]; publicar(): void } {
  const datos = new Map<string, string>();
  const ops: string[] = [];
  const escrita = new Map<string, number>();
  let visibles: string[] = [];
  const pausa = () => (espera ? new Promise((r) => setTimeout(r, Math.random() * espera)) : Promise.resolve());
  return {
    datos,
    ops,
    publicar: () => void (visibles = [...datos.keys()]),
    get: async (k) => (ops.push(`get ${k}`), await pausa(), datos.get(k) ?? null),
    put: async (k, v) => {
      ops.push(`put ${k}`);
      if (o.porSegundo && Date.now() - (escrita.get(k) ?? -Infinity) < 1000) throw new Error("429 Too Many Requests");
      escrita.set(k, Date.now());
      await pausa();
      datos.set(k, v);
    },
    delete: async (k) => (ops.push(`delete ${k}`), await pausa(), void datos.delete(k)),
    list: async ({ prefix }) => {
      ops.push(`list ${prefix}`);
      await pausa();
      if (o.lista === "falla") throw new Error("KV list() limit exceeded for the day.");
      const ks = o.lista === "lenta" ? visibles.filter((k) => datos.has(k)) : [...datos.keys()];
      return { keys: ks.filter((k) => k.startsWith(prefix)).sort().map((name) => ({ name })), list_complete: true };
    },
  };
}
const texto = (r: unknown) => (r as { content: { text: string }[] }).content[0].text;

async function conectar(env: { PRECIOS: KV }, url: string) {
  const fetchWorker = (u: string | URL | Request, i?: RequestInit) => worker.fetch(new Request(u, i), env as never);
  const c = new Client({ name: "prueba", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(url), { fetch: fetchWorker as typeof fetch }));
  return c;
}

describe("datos cifrados de un enlace", () => {
  it("solo se leen con el enlace, y la clave no se guarda", async () => {
    const kv = almacen();
    const token = await guardar(kv, { cuenta: null, documentos: [{ fichero: "a.pdf", paginas: ["hola Lucía"] }] });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const guardado = [...kv.datos.values()].join("");
    expect(guardado).not.toContain("Lucía");
    expect(guardado).not.toContain(token);
    expect((await leer(kv, token))?.documentos[0].paginas[0]).toBe("hola Lucía");
    const otro = (token.startsWith("A") ? "B" : "A") + token.slice(1);
    expect(await leer(kv, otro)).toBeNull();
    const v = await leerVersion(kv, token);
    expect((await leerVersion(kv, token, v!.version))!.datos).toBeNull(); // misma versión: no se descifra
  });
});

describe("la web con datos propios", () => {
  it("sube, conecta el enlace, guarda una captura y borra", async () => {
    const env = { PRECIOS: almacen() };
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 })); // sin red: load_positions busca precios de mercado
    const datos = await cargarCarpeta("data/reto");
    const r = await worker.fetch(new Request("https://x.dev/api/subir", { method: "POST", body: JSON.stringify(datos) }), env as never);
    expect(r.status).toBe(200);
    const j = (await r.json()) as { enlace: string; borrar: string; resumen: { movimientos: number } };
    expect(j.resumen.movimientos).toBe(77);
    expect(j.enlace).toMatch(/^https:\/\/x\.dev\/c\/[A-Za-z0-9_-]{43}\/mcp$/);

    const c = await conectar(env, j.enlace);
    const p = JSON.parse(((await c.callTool({ name: "get_positions", arguments: {} })).content as { text: string }[])[0].text);
    expect(p.datos.posiciones.length).toBeGreaterThan(0);
    // en la web no se ofrecen las herramientas que leen el ordenador del cliente
    const nombres = (await c.listTools()).tools.map((t) => t.name);
    expect(nombres).toContain("load_positions");
    for (const n of ["find_files", "load_files", "load_example"]) expect(nombres).not.toContain(n);
    const cap = await c.callTool({
      name: "load_positions",
      arguments: { cuenta: "Otra", fecha: "2026-11-30", posiciones: [{ isin: "ES0113900J37", nombre: "Banco Santander", participaciones: 100, valor_eur: 1100 }] },
    });
    expect(cap.isError).toBeFalsy();
    // dónde se guarda de verdad: en su enlace, no en un fichero
    expect(JSON.parse(texto(cap)).datos.guardada).toContain("en el enlace personal del cliente, cifrada");
    // otra conexión (otra instancia) ve la captura
    const c2 = await conectar(env, j.enlace);
    expect(JSON.stringify((await c2.callTool({ name: "get_positions", arguments: {} })).content)).toContain("ES0113900J37");

    // un enlace inventado no borra nada ni gasta escrituras
    let borrados = 0;
    const borrarDe = env.PRECIOS.delete;
    env.PRECIOS.delete = async (k) => {
      borrados++;
      await borrarDe(k);
    };
    const token = j.enlace.split("/")[4];
    const inventado = j.borrar.replace(token, (token.startsWith("A") ? "B" : "A") + token.slice(1));
    expect((await worker.fetch(new Request(inventado, { method: "POST" }), env as never)).status).toBe(404);
    expect(borrados).toBe(0);
    expect((await worker.fetch(new Request(j.borrar, { method: "POST" }), env as never)).status).toBe(200);
    expect(borrados).toBe(3); // los datos, el marcador de capturas y la captura, cada uno en su clave
    // la caché de precios es de todos; los datos del enlace, no
    expect([...env.PRECIOS.datos.keys()].filter((k) => k.startsWith("usuario:"))).toEqual([]);
    vi.unstubAllGlobals();
    // borrado: sigue hablando MCP y la herramienta dice qué ha pasado y dónde volver a subirlos
    const c3 = await conectar(env, j.enlace);
    expect((await c3.listTools()).tools.length).toBeGreaterThan(10);
    const ido = await c3.callTool({ name: "get_overview", arguments: {} });
    expect(ido.isError).toBe(true);
    expect(texto(ido)).toContain("se borran a los 7 días sin usarlos");
    expect(texto(ido)).toContain("https://x.dev/subir");
    await c3.close();
    await c.close();
    await c2.close();
  });

  it("rechaza lo que no es una cartera, sin guardar nada", async () => {
    const env = { PRECIOS: almacen() };
    const datos = await cargarCarpeta("data/reto");
    const mal = [
      "no es json",
      JSON.stringify({ documentos: [{ fichero: 1, paginas: [] }] }),
      JSON.stringify({ documentos: "x", movimientos: {} }),
      JSON.stringify({ ...datos, cuenta: 5 }),
      JSON.stringify({ ...datos, movimientos: { ...datos.movimientos, filaCabecera: "x" } }),
    ];
    for (const cuerpo of mal) {
      const r = await worker.fetch(new Request("https://x.dev/api/subir", { method: "POST", body: cuerpo }), env as never);
      expect(r.status).toBe(400);
    }
    // un envío por trozos, sin Content-Length, que pasa del límite
    const trozo = new Uint8Array(1_000_000).fill(32);
    const cuerpo = new ReadableStream({
      start(c) {
        for (let i = 0; i < 9; i++) c.enqueue(trozo);
        c.close();
      },
    });
    const grande = await worker.fetch(new Request("https://x.dev/api/subir", { method: "POST", body: cuerpo, duplex: "half" } as RequestInit), env as never);
    expect(grande.status).toBe(413);
    expect(env.PRECIOS.datos.size).toBe(0);
    expect((await worker.fetch(new Request("https://x.dev/c/corto/mcp", { method: "POST" }), env as never)).status).toBe(404);
  });
});

describe("la web sin Excel, a la vez y con el enlace caducado", () => {
  const subirVacio = async (env: { PRECIOS: KV }) => {
    const r = await worker.fetch(new Request("https://x.dev/api/subir", { method: "POST", body: JSON.stringify({ cuenta: null, documentos: [] }) }), env as never);
    expect(r.status).toBe(200);
    return ((await r.json()) as { enlace: string; resumen: { movimientos: number } });
  };
  const captura = (cuenta: string, isin: string) => ({
    name: "load_positions",
    arguments: { cuenta, fecha: "2026-11-30", posiciones: [{ isin, participaciones: 10, valor_eur: 1000 }] },
  });

  it("con solo una captura se crea el enlace, y cuatro capturas guardadas a la vez están todas", async () => {
    const env = { PRECIOS: almacen(8, { porSegundo: true }) };
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    const j = await subirVacio(env);
    expect(j.resumen.movimientos).toBe(0);
    expect(j.enlace).toMatch(/^https:\/\/x\.dev\/c\/[A-Za-z0-9_-]{43}\/mcp$/);
    const c = await conectar(env, j.enlace);
    // sin datos, no manda a load_files ni find_files (en la web no están), sino a la página o a una captura
    const vacio = texto(await c.callTool({ name: "get_overview", arguments: {} }));
    expect(vacio).not.toMatch(/load_files|find_files|load_example/);
    expect(vacio).toContain("https://x.dev/subir");
    expect(vacio).toContain("load_positions");
    const isins = { MyInvestor: "ES0113900J37", Openbank: "ES0144580Y14", Degiro: "ES0178430E18", Revolut: "US0378331005" };
    // cada una en su conexión, como cuatro peticiones a la vez
    const rs = await Promise.all(Object.entries(isins).map(async ([cuenta, isin]) => (await conectar(env, j.enlace)).callTool(captura(cuenta, isin))));
    for (const r of rs) expect(r.isError, texto(r)).toBeFalsy();
    const fin = JSON.parse(texto(await (await conectar(env, j.enlace)).callTool({ name: "get_positions", arguments: {} })));
    expect(fin.datos.posiciones.map((p: { isin: string }) => p.isin).sort()).toEqual(Object.values(isins).sort());
    // otra de la misma cuenta la sustituye, sin tocar las demás
    const otra = await c.callTool(captura("myinvestor", "ES0113211835"));
    expect(texto(otra)).toContain("Sustituye a la captura anterior");
    const fin2 = JSON.parse(texto(await (await conectar(env, j.enlace)).callTool({ name: "get_positions", arguments: {} })));
    expect(fin2.datos.posiciones.map((p: { isin: string }) => p.isin).sort()).toEqual(["ES0113211835", "ES0144580Y14", "ES0178430E18", "US0378331005"]);
    vi.unstubAllGlobals();
  });

  it("el conector general avisa de que es el ejemplo y manda a crear el enlace, también con solo una captura", async () => {
    const env = { PRECIOS: almacen() };
    const c = await conectar(env, "https://x.dev/mcp");
    expect(c.getInstructions()).toContain("cartera de ejemplo del servidor");
    expect(c.getInstructions()).not.toMatch(/load_files|find_files|load_example/);
    const nombres = (await c.listTools()).tools.map((t) => t.name);
    for (const n of ["find_files", "load_files", "load_example"]) expect(nombres).not.toContain(n);
    const o = JSON.parse(texto(await c.callTool({ name: "get_overview", arguments: {} })));
    expect(o.avisos[0]).toContain("Es la cartera de ejemplo del servidor público");
    const cap = await c.callTool(captura("MyInvestor", "ES0113900J37"));
    expect(cap.isError).toBe(true);
    expect(texto(cap)).toContain("https://x.dev/subir");
    expect(texto(cap)).toContain("sin ninguno si solo tiene una captura");
  });

  it("caducado: initialize y tools/list sin tocar el almacén; cada herramienta dice que se borraron", async () => {
    const env = { PRECIOS: almacen() };
    const j = await subirVacio(env);
    for (const k of [...env.PRECIOS.datos.keys()]) env.PRECIOS.datos.delete(k); // como si hubieran pasado 7 días
    env.PRECIOS.ops.length = 0;
    const c = await conectar(env, j.enlace);
    expect((await c.listTools()).tools.length).toBeGreaterThan(10);
    expect(c.getInstructions()).toContain("https://x.dev/subir");
    expect(env.PRECIOS.ops).toEqual([]);
    for (const [name, args] of [["get_positions", {}], ["get_value_history", { solo_resumen: true }], ["load_positions", captura("X", "ES0113900J37").arguments]] as const) {
      const r = await c.callTool({ name, arguments: args });
      expect(r.isError).toBe(true);
      expect(texto(r)).toContain("se borran a los 7 días sin usarlos");
      expect(texto(r)).toContain("https://x.dev/subir");
    }
  });

  it("el plazo de 7 días se renueva con el uso, como mucho una vez al día", async () => {
    const env = { PRECIOS: almacen() };
    const j = await subirVacio(env);
    const [id] = [...env.PRECIOS.datos.keys()];
    const g = JSON.parse(env.PRECIOS.datos.get(id)!);
    expect(Date.now() - g.t).toBeLessThan(60_000);
    env.PRECIOS.datos.set(id, JSON.stringify({ ...g, t: Date.now() - 2 * 86400_000 }));
    const c = await conectar(env, j.enlace);
    env.PRECIOS.ops.length = 0;
    await c.callTool({ name: "get_overview", arguments: {} });
    expect(env.PRECIOS.ops).toContain(`put ${id}`);
    const g2 = JSON.parse(env.PRECIOS.datos.get(id)!);
    expect(g2.iv).toBe(g.iv); // los mismos datos, sin volver a cifrar
    expect(Date.now() - g2.t).toBeLessThan(60_000);
    env.PRECIOS.ops.length = 0;
    await c.callTool({ name: "get_overview", arguments: {} });
    expect(env.PRECIOS.ops.filter((o) => o.startsWith("put"))).toEqual([]);
  });
});

describe("list del almacén: solo con capturas, poco, y sin tumbar nada si falla o va con retraso", () => {
  const subirVacio = async (env: { PRECIOS: KV }) => {
    const r = await worker.fetch(new Request("https://x.dev/api/subir", { method: "POST", body: JSON.stringify({ cuenta: null, documentos: [] }) }), env as never);
    return ((await r.json()) as { enlace: string }).enlace;
  };
  const captura = (cuenta: string, isin: string) => ({
    name: "load_positions",
    arguments: { cuenta, fecha: "2026-11-30", posiciones: [{ isin, participaciones: 10, valor_eur: 1000 }] },
  });
  const isins = async (c: Client) => JSON.parse(texto(await c.callTool({ name: "get_positions", arguments: {} }))).datos.posiciones.map((p: { isin: string }) => p.isin).sort();
  const lists = (kv: { ops: string[] }) => kv.ops.filter((o) => o.startsWith("list")).length;
  // otra instancia del Worker: sin nada en memoria
  const otraInstancia = async () => {
    vi.resetModules();
    return (await import("../src/worker.js")).default;
  };

  it("sin capturas no se lista nunca; con capturas, como mucho un list cada unos segundos por enlace", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    const env = { PRECIOS: almacen() };
    const enlace = await subirVacio(env);
    const c = await conectar(env, enlace);
    for (let i = 0; i < 5; i++) await c.callTool({ name: "get_overview", arguments: {} });
    expect(lists(env.PRECIOS)).toBe(0);
    expect((await c.callTool(captura("MyInvestor", "ES0113900J37"))).isError).toBeFalsy();
    env.PRECIOS.ops.length = 0;
    for (let i = 0; i < 5; i++) expect(await isins(c)).toEqual(["ES0113900J37"]);
    expect(lists(env.PRECIOS)).toBeLessThanOrEqual(1);
    vi.unstubAllGlobals();
  });

  it("list con retraso: la captura recién guardada sale ya en la siguiente llamada de esta instancia", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    const env = { PRECIOS: almacen(0, { lista: "lenta" }) };
    const enlace = await subirVacio(env);
    const c = await conectar(env, enlace);
    expect((await c.callTool(captura("MyInvestor", "ES0113900J37"))).isError).toBeFalsy();
    expect((await c.callTool(captura("Openbank", "ES0144580Y14"))).isError).toBeFalsy();
    expect(await isins(await conectar(env, enlace))).toEqual(["ES0113900J37", "ES0144580Y14"]); // list aún no las ve
    vi.unstubAllGlobals();
  });

  it("list falla (límite del día): las herramientas responden con lo que se sabe y lo avisan; guardar sigue funcionando", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    const kv = almacen();
    const env = { PRECIOS: kv as KV };
    const enlace = await subirVacio(env);
    expect((await (await conectar(env, enlace)).callTool(captura("MyInvestor", "ES0113900J37"))).isError).toBeFalsy();
    // en otra instancia, que no tiene nada en memoria, list empieza a fallar
    const w2 = await otraInstancia();
    env.PRECIOS = { ...kv, list: async () => Promise.reject(new Error("KV list() limit exceeded for the day.")) };
    const fetch2 = (u: string | URL | Request, i?: RequestInit) => w2.fetch(new Request(u, i), env as never);
    const c = new Client({ name: "prueba", version: "1" });
    await c.connect(new StreamableHTTPClientTransport(new URL(enlace), { fetch: fetch2 as typeof fetch }));
    const r = await c.callTool({ name: "get_overview", arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(texto(r)).avisos[0]).toBe(AVISO_LISTA);
    // la que guarda esta instancia sí la conoce, aunque no pueda listar
    expect((await c.callTool(captura("Openbank", "ES0144580Y14"))).isError).toBeFalsy();
    const p = await c.callTool({ name: "get_positions", arguments: {} });
    expect(JSON.parse(texto(p)).datos.posiciones.map((x: { isin: string }) => x.isin)).toEqual(["ES0144580Y14"]);
    expect(JSON.parse(texto(p)).avisos).toContain(AVISO_LISTA);
    // cuando vuelve list, salen las dos y sin aviso
    env.PRECIOS = kv;
    await new Promise((r) => setTimeout(r, 0));
    vi.resetModules();
    expect(await isins(await conectar(env, enlace))).toEqual(["ES0113900J37", "ES0144580Y14"]);
    vi.unstubAllGlobals();
  });
});

describe("renovar el plazo no pisa una captura nueva", () => {
  const cap = (cuenta: string, isin: string): Captura => ({
    cuenta,
    fecha: "2026-11-30",
    posiciones: [{ isin, producto: isin, participaciones: 1, precio: 1, fecha_precio: "2026-11-30", valor_eur: 1, ganancia_previa_eur: null, participaciones_estimadas: false }],
    efectivo_eur: null,
    total_eur: null,
  });

  it("una captura de la misma cuenta guardada entre la lectura y la renovación de la vieja se queda", async () => {
    const kv = almacen();
    const token = await guardar(kv, { cuenta: null, documentos: [] });
    const esp = new EspacioRemoto(kv, token, "https://x.dev/subir", () => {});
    await esp.guardarCaptura(cap("MyInvestor", "ES0113900J37"));
    const [vieja] = [...kv.datos.keys()].filter((k) => k.includes(":captura:"));
    // la vieja se usó por última vez hace dos días: toca renovarla
    kv.datos.set(vieja, JSON.stringify({ ...JSON.parse(kv.datos.get(vieja)!), t: Date.now() - 2 * 86400_000 }));
    // justo después de leer la vieja (antes de renovarla), otra petición guarda una nueva de la misma cuenta
    const get = kv.get;
    let una = true;
    kv.get = async (k) => {
      const v = await get(k);
      if (k === vieja && una) {
        una = false;
        await new Promise((r) => setTimeout(r, 2)); // otra marca de tiempo para la nueva
        await new EspacioRemoto({ ...kv, get }, token, "https://x.dev/subir", () => {}).guardarCaptura(cap("myinvestor", "ES0144580Y14"));
      }
      return v;
    };
    kv.ops.length = 0;
    await leerVersion(kv, token);
    expect(kv.ops).toContain(`put ${vieja}`); // la vieja se ha renovado...
    kv.get = get;
    const d = await leer(kv, token);
    expect(d!.capturas!.map((c) => c.posiciones[0].isin)).toEqual(["ES0144580Y14"]); // ...y la nueva sigue mandando
  });

  it("un enlace de antes del marcador, con su captura en la clave de antes, la sigue viendo y pasa a usar el marcador", async () => {
    const kv = almacen();
    const token = await guardar(kv, { cuenta: null, documentos: [] });
    await new EspacioRemoto(kv, token, "https://x.dev/subir", () => {}).guardarCaptura(cap("MyInvestor", "ES0113900J37"));
    const id = [...kv.datos.keys()].find((k) => k.split(":").length === 2)!;
    // como lo dejaba la versión anterior: principal sin «m», captura sin sello y sin marcador
    const { m, ...principal } = JSON.parse(kv.datos.get(id)!);
    expect(m).toBe(1);
    kv.datos.set(id, JSON.stringify(principal));
    kv.datos.delete(`${id}:hay-capturas`);
    const k = [...kv.datos.keys()].find((x) => x.includes(":captura:"))!;
    const antes = k.split(":").slice(0, 4).join(":");
    kv.datos.set(antes, kv.datos.get(k)!);
    kv.datos.delete(k);
    vi.resetModules();
    const r = await import("../src/remoto.js");
    expect((await r.leer(kv, token))!.capturas!.map((c) => c.cuenta)).toEqual(["MyInvestor"]);
    expect(kv.datos.has(`${id}:hay-capturas`)).toBe(true);
    expect(JSON.parse(kv.datos.get(id)!).m).toBe(1);
    // una nueva de la misma cuenta manda sobre la de la clave de antes
    await new r.EspacioRemoto(kv, token, "https://x.dev/subir", () => {}).guardarCaptura(cap("MyInvestor", "ES0144580Y14"));
    expect((await r.leer(kv, token))!.capturas!.map((c) => c.posiciones[0].isin)).toEqual(["ES0144580Y14"]);
  });
});

describe("instrucciones de la web", () => {
  it("son las de siempre con solo la línea de qué hacer sin datos cambiada", () => {
    for (const ejemplo of [true, false]) {
      const web = instruccionesWeb("https://x.dev/subir", ejemplo).split("\n");
      const local = INSTRUCCIONES.split("\n");
      expect(web.length).toBe(local.length);
      expect(web.filter((l, i) => l !== local[i]).length).toBe(1);
      expect(web.join("\n")).not.toMatch(/load_files|find_files|load_example/);
      expect(web.join("\n")).toContain("https://x.dev/subir");
    }
  });
});
