// Los esquemas de las herramientas tienen que valer para cualquier cliente MCP (Claude, ChatGPT, Gemini…),
// no solo para el más permisivo: nada de tipos dobles, const, exclusiveMinimum, anyOf/oneOf ni $ref.
import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { crearServidor } from "../src/servidor.js";
import { Cartera } from "../src/tools.js";

const PROHIBIDO = new Set(["const", "exclusiveMinimum", "exclusiveMaximum", "anyOf", "oneOf", "allOf", "$ref", "not", "if", "patternProperties"]);

function raros(o: unknown, ruta: string, out: string[]) {
  if (!o || typeof o !== "object") return;
  for (const [k, v] of Object.entries(o)) {
    if (PROHIBIDO.has(k) || (k === "type" && Array.isArray(v))) out.push(`${ruta}.${k}`);
    if (k !== "enum" && k !== "default") raros(v, `${ruta}.${k}`, out);
  }
}

describe("compatibilidad con otros clientes", () => {
  it("ningún esquema usa construcciones que algunos clientes rechazan", async () => {
    const [a, b] = InMemoryTransport.createLinkedPair();
    const servidor = crearServidor({ cartera: () => new Cartera({ documentos: [] } as any, {}), precios: null, espacio: null });
    await servidor.connect(a);
    const c = new Client({ name: "prueba", version: "1" });
    await c.connect(b);
    const { tools } = await c.listTools();
    expect(tools.length).toBeGreaterThan(20);
    const out: string[] = [];
    for (const t of tools) {
      raros(t.inputSchema, t.name, out);
      expect(t.description!.length, t.name).toBeLessThan(1500);
    }
    expect(out).toEqual([]);
    // las que valoran a cierre de mercado piden los precios a internet
    const abierta = (n: string) => tools.find((t) => t.name === n)!.annotations?.openWorldHint;
    for (const n of ["get_overview", "get_allocation", "get_bank_view", "get_positions", "get_performance", "load_files", "load_example", "load_positions"]) expect(abierta(n), n).toBe(true);
    for (const n of ["get_transactions", "search_documents", "resolve_instrument"]) expect(abierta(n), n).toBe(false);
    await c.close();
  });

  it("una sola receta para lo que vale hoy: get_positions con la fecha de hoy", async () => {
    const { INSTRUCCIONES } = await import("../src/tools.js");
    expect(INSTRUCCIONES).not.toMatch(/vale hoy, get_value_history/);
    expect(INSTRUCCIONES.match(/get_positions con la fecha de hoy/g)).toHaveLength(2);
    // ni en las descripciones ni en los errores
    const { HERRAMIENTAS_V2 } = await import("../src/tools-v2.js");
    expect(HERRAMIENTAS_V2.find((h) => h.nombre === "get_value_history")!.descripcion).toMatch(/Para lo que vale hoy, get_positions con la fecha de hoy/);
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("src/tools-v2.ts", "utf8")).not.toMatch(/(vale hoy|vale ahora)[^.]*solo_resumen: true y sin fechas/);
  });
});
