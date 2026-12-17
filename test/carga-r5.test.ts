// Fechas ambiguas (03/02/2026): día/mes salvo que el cliente diga otra cosa o la hora vaya con AM/PM; cómo corregirlas
// en local (load_files con fechas) y en la web (la página de subida). Y las hojas de un Excel con las cabeceras escritas distinto.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as XLSX from "xlsx";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { leerExcel } from "../src/carga-node.js";
import { EspacioCarpeta, abrirFija } from "../src/espacio-node.js";
import { HERRAMIENTAS_V2, ejecutarV2, type Contexto } from "../src/tools-v2.js";
import { ejecutar } from "../src/tools.js";
import { Precios } from "../src/precios/index.js";
import type { KV } from "../src/remoto.js";
import worker from "../src/worker.js";
import { cartera, llamar } from "./ayuda.js";
import type { Datos } from "../src/core/types.js";

const RAIZ = resolve(".");
const sinRed = new Precios({ fetch: async () => new Response("", { status: 404 }) });
const csv = (texto: string, fichero = "movs.csv") => leerExcel(Buffer.from(texto, "utf8"), fichero);
const datos = (l: ReturnType<typeof csv>): Datos => ({ movimientos: l.movimientos, cuenta: null, documentos: [] });
const avisos = (c: ReturnType<typeof cartera>) => c.avisosCarga.join("\n");

// aportaciones periódicas el día 2, 5 y 3: ninguna fecha pasa del 12
const INGLES =
  "Date,Type,Symbol,Description,Quantity,Price,Currency,Amount\n02/01/2026,Deposit,,Cash,,,EUR,1000.00\n05/01/2026,Buy,IE00B4L5Y983,iShares,5,100.00,EUR,-500.00\n03/02/2026,Buy,IE00B4L5Y983,iShares,2,105.00,EUR,-210.00\n";

describe("fechas ambiguas", () => {
  it("con cabeceras en inglés se leen día/mes, y el aviso da un ejemplo y dice cómo cargarlas al revés", () => {
    const c = cartera(datos(csv(INGLES, "etoro.csv")));
    expect(c.movs.map((m) => m.fecha)).toEqual(["2026-01-02", "2026-01-05", "2026-02-03"]);
    expect(c.corte).toBe("2026-02-03");
    expect(avisos(c)).toMatch(/Se leen como día\/mes\/año: «02\/01\/2026» es el 2 de enero \(al revés sería el 1 de febrero\)/);
    expect(avisos(c)).toMatch(/volver a cargar solo ese fichero con load_files y fechas: 'mes\/dia'\./);
  });

  it("con la hora en AM/PM se leen mes/día, y el aviso dice cómo cargarlas día/mes", () => {
    const c = cartera(datos(csv(INGLES.replace(/(\d\d\/\d\d\/2026),/g, "$1 3:04 PM,"), "us.csv")));
    expect(c.movs.map((m) => m.fecha)).toEqual(["2026-02-01", "2026-03-02", "2026-05-01"]);
    expect(avisos(c)).toMatch(/Como la hora va con AM\/PM, a la americana, se leen como mes\/día\/año: «02\/01\/2026» es el 1 de febrero/);
    expect(avisos(c)).toMatch(/fechas: 'dia\/mes'\./);
  });

  it("el orden que da el cliente manda en las ambiguas, y no en las que no lo son", () => {
    const l = csv(INGLES, "etoro.csv");
    const c = cartera(datos({ ...l, movimientos: { ...l.movimientos, fechas: "mes/dia" } }));
    expect(c.movs.map((m) => m.fecha)).toEqual(["2026-02-01", "2026-03-02", "2026-05-01"]);
    expect(avisos(c)).toMatch(/se leen como mes\/día\/año, como se indicó al cargarla: «02\/01\/2026» es el 1 de febrero/);
    expect(avisos(c)).not.toMatch(/ambiguas/);
    const n = csv(INGLES.replace("03/02/2026", "25/02/2026"));
    const d = cartera(datos({ ...n, movimientos: { ...n.movimientos, fechas: "mes/dia" } }));
    expect(d.movs.map((m) => m.fecha)).toEqual(["2026-01-02", "2026-01-05", "2026-02-25"]);
    expect(avisos(d)).toMatch(/Se indicó leer las fechas como mes\/día, pero «25\/02\/2026» solo puede ser día\/mes: se leen como día\/mes\/año/);
  });
});

describe("load_files con fechas", () => {
  let dir: string;
  let ctx: Contexto & { espacio: EspacioCarpeta };
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "carga-r5-"));
    const espacio = await EspacioCarpeta.abrir(join(dir, "datos"), RAIZ);
    ctx = { cartera: () => espacio.cartera(), precios: sinRed, espacio };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("vuelve a cargar el fichero en el otro orden, lo recuerda al reabrir la carpeta y sin él vuelve a día/mes", async () => {
    const ruta = join(dir, "etoro.csv");
    writeFileSync(ruta, INGLES);
    await ejecutarV2(ctx, "load_files", { rutas: [ruta] });
    expect(ctx.cartera().corte).toBe("2026-02-03");
    const r = await ejecutarV2(ctx, "load_files", { rutas: [ruta], fechas: "mes/dia" });
    expect((r.datos as any).resumen.fecha_corte).toBe("2026-05-01");
    expect(ctx.cartera().movs.map((m) => m.fecha)).toEqual(["2026-02-01", "2026-03-02", "2026-05-01"]);
    const reabierto = await EspacioCarpeta.abrir(join(dir, "datos"), RAIZ);
    expect(reabierto.cartera().corte).toBe("2026-05-01");
    expect(ejecutar(reabierto.cartera(), "get_overview", {}).avisos.join("\n")).toMatch(/como se indicó al cargarla/);
    await ejecutarV2(ctx, "load_files", { rutas: [ruta] });
    expect(ctx.cartera().corte).toBe("2026-02-03");
    expect((await EspacioCarpeta.abrir(join(dir, "datos"), RAIZ)).cartera().corte).toBe("2026-02-03");
  });

  it("un orden que no es dia/mes ni mes/dia no se acepta", async () => {
    const ruta = join(dir, "etoro.csv");
    writeFileSync(ruta, INGLES);
    await expect(ejecutarV2(ctx, "load_files", { rutas: [ruta], fechas: "dd/mm" })).rejects.toThrow(/fechas/);
  });
});

describe("fechas ambiguas en la web", () => {
  const kv = (): KV => {
    const m = new Map<string, string>();
    return {
      get: async (k) => m.get(k) ?? null,
      put: async (k, v) => void m.set(k, v),
      delete: async (k) => void m.delete(k),
      list: async ({ prefix }) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
    };
  };
  const subir = async (env: { PRECIOS: KV }, d: Datos) => {
    const r = await worker.fetch(new Request("https://x.dev/api/subir", { method: "POST", body: JSON.stringify(d) }), env as never);
    return (await r.json()) as { enlace: string; resumen: { fecha_corte: string }; avisos: string[]; error?: string };
  };

  it("el aviso manda a subir otra vez eligiendo el orden, no a load_files; y la subida con el orden elegido lo respeta", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    const env = { PRECIOS: kv() };
    const l = csv(INGLES, "etoro.csv");
    const j = await subir(env, datos(l));
    expect(j.resumen.fecha_corte).toBe("2026-02-03");
    const aviso = j.avisos.find((a) => /ambiguas/.test(a))!;
    expect(aviso).toMatch(/volver a subir los ficheros en https:\/\/x\.dev\/subir eligiendo «mes\/día» en «Orden de las fechas»/);
    expect(aviso).not.toMatch(/load_files/);
    // por MCP, lo mismo
    const c = new Client({ name: "prueba", version: "1" });
    await c.connect(new StreamableHTTPClientTransport(new URL(j.enlace), { fetch: ((u: string | URL | Request, i?: RequestInit) => worker.fetch(new Request(u, i), env as never)) as typeof fetch }));
    const o = ((await c.callTool({ name: "get_overview", arguments: {} })).content as { text: string }[])[0].text;
    expect(o).toMatch(/eligiendo «mes\/día» en «Orden de las fechas»/);
    expect(o).not.toMatch(/load_files y fechas/);
    const k = await subir(env, datos({ ...l, movimientos: { ...l.movimientos, fechas: "mes/dia" } }));
    expect(k.resumen.fecha_corte).toBe("2026-05-01");
    expect((await subir(env, datos({ ...l, movimientos: { ...l.movimientos, fechas: "m/d" as never } }))).error).toMatch(/forma esperada/);
    vi.unstubAllGlobals();
  });
});

describe("Excel con varias hojas de movimientos", () => {
  it("las hojas con las cabeceras en mayúsculas o sin tildes se leen con la primera, sin perder ni descartar filas", () => {
    const wb = XLSX.utils.book_new();
    const fila = (f: string, p: number) => [f, "Compra", "IE00B4L5Y983", "iShares", 5, p, 5 * p];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Fecha", "Tipo", "ISIN", "Producto", "Participaciones", "Precio", "Importe", "Comisión"], ["10/01/2024", "Ingreso", "", "", "", "", 3000], fila("15/01/2024", 100)]), "2024");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["FECHA", "TIPO", "ISIN", "PRODUCTO", "PARTICIPACIONES", "PRECIO", "IMPORTE", "COMISION"], fila("15/02/2025", 110)]), "2025");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["fecha", "tipo", "isin", "producto", "participaciones", "precio", "importe", "comisión"], fila("15/03/2026", 120)]), "2026");
    const l = leerExcel(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }), "multi.xlsx");
    const c = cartera(datos(l));
    expect(c.movs.map((m) => `${m.fecha} ${m.tipo} ${m.importe}`)).toEqual(["2024-01-10 Ingreso 3000", "2024-01-15 Compra 500", "2025-02-15 Compra 550", "2026-03-15 Compra 600"]);
    expect(avisos(c)).not.toMatch(/repite filas|no se lee/);
    expect(llamar(c, "get_positions").datos.posiciones[0].participaciones).toBe(15);
  });
});

describe("fechas ambiguas: más casos", () => {
  it("la hora «p. m.» de las configuraciones en español no hace leer mes/día", () => {
    const c = cartera(
      datos(csv("Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Importe\n02/01/2026 03:04:05 p. m.;Ingreso;;;;;1000\n05/01/2026 10:00:00 a. m.;Compra;IE00B4L5Y983;iShares;5;100;500\n03/02/2026 04:00:00 p. m.;Compra;IE00B4L5Y983;iShares;2;105;210\n")),
    );
    expect(c.movs.map((m) => m.fecha)).toEqual(["2026-01-02", "2026-01-05", "2026-02-03"]);
    expect(avisos(c)).toMatch(/ambiguas.*Se leen como día\/mes\/año/);
  });

  it("el orden dado a los ficheros de Degiro se conserva al juntar el Estado de cuenta y las Transacciones", () => {
    const cuentaDg = `Fecha,Hora,Fecha valor,Producto,ISIN,Descripción,Tipo,Variación,,Saldo,,ID Orden
10-03-2026,09:05,10-03-2026,VANGUARD FTSE ALL-WORLD UCITS ETF,IE00B3RBWM25,"Compra 10 VANGUARD FTSE ALL-WORLD UCITS ETF@100 EUR (IE00B3RBWM25)",,EUR,"-1000,00",EUR,"1000,00",o-1
01-02-2026,10:00,01-02-2026,,,Ingreso,,EUR,"2000,00",EUR,"2000,00",`;
    const transDg = `Fecha,Hora,Producto,ISIN,Bolsa de referencia,Centro de ejecución,Número,Precio,,Valor local,,Valor EUR,Tipo de cambio,Comisión AutoFX,Costes de transacción y/o externos EUR,Total EUR,ID Orden
10-03-2026,09:05,VANGUARD FTSE ALL-WORLD UCITS ETF,IE00B3RBWM25,EAM,XAMS,10,"100,0000",EUR,"-1000,00",EUR,"-1000,00",,"0,00","0,00","-1000,00",o-1`;
    const [a, t] = [csv(cuentaDg, "Account.csv"), csv(transDg, "Transactions.csv")];
    const c = cartera({ movimientos: { ...a.movimientos, fechas: "mes/dia" }, otrosMovimientos: [{ ...t.movimientos, fechas: "mes/dia" }], cuenta: null, documentos: [] });
    expect(c.movs.map((m) => m.fecha)).toEqual(["2026-01-02", "2026-10-03"]);
    expect(avisos(c)).toMatch(/como se indicó al cargarla/);
    expect(avisos(c)).not.toMatch(/load_files/);
  });

  it("la descripción de fechas en load_files dice que sin él la hora con AM/PM se lee mes/día", () => {
    const h = HERRAMIENTAS_V2.find((x) => x.nombre === "load_files")!;
    expect((h.esquema.fechas as { description?: string }).description).toMatch(/sin él se leen día\/mes \(mes\/día si la hora va con AM\/PM\)/);
  });
});

describe("fechas ambiguas con datos fijos (--datos)", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "carga-r5-fija-"));
    writeFileSync(join(dir, "etoro.csv"), INGLES);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("load_files con fechas lee al revés, en memoria, un fichero de la carpeta; sin fechas sigue sin cargar nada", async () => {
    const ctx: Contexto = { ...(await abrirFija(dir, RAIZ, "Datos fijos.")), precios: sinRed };
    expect(ejecutar(ctx.cartera(), "get_overview", {}).avisos.join("\n")).toMatch(/load_files y fechas: 'mes\/dia'/);
    const r = await ejecutarV2(ctx, "load_files", { rutas: [join(dir, "etoro.csv")], fechas: "mes/dia" });
    expect((r.datos as any).resumen.fecha_corte).toBe("2026-05-01");
    expect(r.avisos.join("\n")).toMatch(/datos fijos: no se ha copiado nada/);
    expect(ctx.cartera().movs.map((m) => m.fecha)).toEqual(["2026-02-01", "2026-03-02", "2026-05-01"]);
    expect(readdirSync(dir)).toEqual(["etoro.csv"]);
    await expect(ejecutarV2(ctx, "load_files", { rutas: [join(dir, "etoro.csv")] })).rejects.toThrow(/Datos fijos/);
    await expect(ejecutarV2(ctx, "load_files", { rutas: [join(dir, "otro.csv")], fechas: "dia/mes" })).rejects.toThrow(/de la carpeta: etoro\.csv/);
    expect(ctx.cartera().corte).toBe("2026-05-01");
  });
});

describe("load_files con un fichero que el cliente dejó a mano en la carpeta", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "carga-r5-mano-"));
    mkdirSync(join(dir, "datos"));
    writeFileSync(join(dir, "datos", "etoro.csv"), INGLES);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("el mismo fichero se vuelve a leer con el orden dado, sin copiarlo ni borrarlo con clear_data; uno distinto con su nombre no se sobrescribe", async () => {
    const espacio = await EspacioCarpeta.abrir(join(dir, "datos"), RAIZ);
    const ctx: Contexto = { cartera: () => espacio.cartera(), precios: sinRed, espacio };
    expect(ctx.cartera().corte).toBe("2026-02-03");
    // la copia que sigue en Descargas, igual byte a byte
    writeFileSync(join(dir, "etoro.csv"), INGLES);
    await ejecutarV2(ctx, "load_files", { rutas: [join(dir, "etoro.csv")], fechas: "mes/dia" });
    expect(ctx.cartera().movs.map((m) => m.fecha)).toEqual(["2026-02-01", "2026-03-02", "2026-05-01"]);
    expect(llamar(ctx.cartera(), "get_positions").datos.posiciones[0].participaciones).toBe(7);
    expect((await EspacioCarpeta.abrir(join(dir, "datos"), RAIZ)).cartera().corte).toBe("2026-05-01");
    await ejecutarV2(ctx, "clear_data", { confirmar: true });
    expect(readdirSync(join(dir, "datos"))).toContain("etoro.csv");
    writeFileSync(join(dir, "etoro.csv"), INGLES.replace("2,105.00", "3,105.00"));
    await expect(ejecutarV2(ctx, "load_files", { rutas: [join(dir, "etoro.csv")], fechas: "mes/dia" })).rejects.toThrow(/que no cargó el servidor/);
  });
});

describe("la página de subida", () => {
  // un DOM mínimo: cada id es un elemento que se crea al pedirlo
  const els = new Map<string, any>();
  const el = (id: string) => {
    if (!els.has(id)) els.set(id, { id, value: "", innerHTML: "", textContent: "", classList: { add() {}, remove() {} }, oy: {} as Record<string, (e: unknown) => void>, addEventListener(t: string, f: (e: unknown) => void) { this.oy[t] = f; } });
    return els.get(id);
  };
  afterEach(() => vi.unstubAllGlobals());

  it("cada Excel o CSV lleva su orden de las fechas", async () => {
    let cuerpo: Datos | undefined;
    vi.stubGlobal("document", { getElementById: el });
    vi.stubGlobal("fetch", async (_u: string, i: RequestInit) => {
      cuerpo = JSON.parse(String(i.body));
      return Response.json({ enlace: "e", borrar: "b", resumen: {}, avisos: [] });
    });
    await import("../src/navegador/subir.js");
    const fichero = (name: string, texto: string) => ({ name, size: texto.length, arrayBuffer: async () => new TextEncoder().encode(texto).buffer });
    el("ficheros").oy.change({ target: { files: [fichero("a-etoro.csv", INGLES), fichero("b-us.csv", INGLES.replace("Amount", "Net Amount"))] } });
    el("fechas-1").value = "mes/dia";
    el("fechas-1").onchange();
    el("enviar").oy.click({});
    await vi.waitFor(() => expect(cuerpo).toBeDefined());
    expect([cuerpo!.movimientos, ...(cuerpo!.otrosMovimientos ?? [])].map((h) => `${h!.fichero} ${h!.fechas ?? "-"}`)).toEqual(["a-etoro.csv -", "b-us.csv mes/dia"]);
  });
});

describe("Excel con una hoja de movimientos que solo tiene la cabecera", () => {
  it("la hoja vacía (la del año nuevo) no impide leer las demás", () => {
    const wb = XLSX.utils.book_new();
    const cab = ["Fecha", "Tipo", "ISIN", "Producto", "Participaciones", "Precio", "Importe"];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cab]), "2027");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cab, ["10/01/2026", "Ingreso", "", "", "", "", 1000], ["15/01/2026", "Compra", "IE00B4L5Y983", "iShares", 5, 100, 500]]), "2026");
    const c = cartera(datos(leerExcel(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }), "anual.xlsx")));
    expect(c.movs.map((m) => `${m.fecha} ${m.tipo}`)).toEqual(["2026-01-10 Ingreso", "2026-01-15 Compra"]);
  });
});
