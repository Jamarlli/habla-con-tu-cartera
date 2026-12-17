// La versión web con datos propios: subir lo leído, conectar el enlace personal por MCP, guardar una captura y borrar.
import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { cargarCarpeta } from "../src/carga-node.js";
import { guardar, leer, leerVersion, type KV } from "../src/remoto.js";
import worker from "../src/worker.js";

function almacen(): KV & { datos: Map<string, string> } {
  const datos = new Map<string, string>();
  return { datos, get: async (k) => datos.get(k) ?? null, put: async (k, v) => void datos.set(k, v), delete: async (k) => void datos.delete(k) };
}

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
    const f = await c.callTool({ name: "load_files", arguments: { rutas: ["C:/a.xlsx"] } });
    expect(f.isError).toBe(true);
    expect(JSON.stringify(f.content)).toContain("https://x.dev/subir");
    const cap = await c.callTool({
      name: "load_positions",
      arguments: { cuenta: "Otra", fecha: "2026-11-30", posiciones: [{ isin: "ES0113900J37", nombre: "Banco Santander", participaciones: 100, valor_eur: 1100 }] },
    });
    expect(cap.isError).toBeFalsy();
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
    expect(borrados).toBe(1);
    // la caché de precios es de todos; los datos del enlace, no
    expect([...env.PRECIOS.datos.keys()].filter((k) => k.startsWith("usuario:"))).toEqual([]);
    vi.unstubAllGlobals();
    await expect(conectar(env, j.enlace)).rejects.toThrow(/404|ya no tiene datos/);
    await c.close();
    await c2.close();
  });

  it("rechaza lo que no es una cartera, sin guardar nada", async () => {
    const env = { PRECIOS: almacen() };
    const datos = await cargarCarpeta("data/reto");
    const mal = [
      "no es json",
      JSON.stringify({ documentos: [] }),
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
