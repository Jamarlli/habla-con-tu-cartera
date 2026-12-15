// La carpeta de trabajo (load_files, load_positions, load_example, clear_data), sobre una carpeta temporal.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { EspacioCarpeta } from "../src/espacio-node.js";
import { ejecutarV2, type Contexto } from "../src/tools-v2.js";
import { ejecutar } from "../src/tools.js";
import { Precios } from "../src/precios/index.js";

const RAIZ = resolve(".");
const EXCEL = join(RAIZ, "data", "reto", "Movimientos de la cartera.xlsx");
const sinRed = new Precios({ fetch: async () => new Response("", { status: 404 }) });
let dir: string;
let ctx: Contexto & { espacio: EspacioCarpeta };

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "espacio-"));
  const espacio = await EspacioCarpeta.abrir(join(dir, "datos"), RAIZ);
  ctx = { cartera: () => espacio.cartera(), precios: sinRed, espacio };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const captura = (cuenta: string, isin = "ES0113900J37") => ({
  cuenta,
  fecha: "2026-11-30",
  posiciones: [{ isin, nombre: "Banco Santander", participaciones: 100, valor_eur: 1100, ganancia_eur: 100 }],
  efectivo_eur: 50,
  total_eur: 1150,
});

describe("carpeta de trabajo", () => {
  it("arranca vacía y las herramientas de cálculo piden datos", () => {
    expect(ctx.cartera().movs).toHaveLength(0);
    expect(() => ejecutar(ctx.cartera(), "get_positions", {})).toThrow(/No hay movimientos cargados/);
    expect(ejecutar(ctx.cartera(), "get_overview", {}).datos).toMatchObject({ movimientos: 0 });
  });

  it("load_files copia el Excel; otro Excel pide reemplazar", async () => {
    const r = (await ejecutarV2(ctx, "load_files", { rutas: [EXCEL] })) as any;
    expect(r.datos.cargados).toEqual(["Movimientos de la cartera.xlsx"]);
    expect(ctx.cartera().movs.length).toBe(77);
    await expect(ejecutarV2(ctx, "load_files", { rutas: [EXCEL] })).rejects.toThrow(/reemplazar: true/);
    await ejecutarV2(ctx, "load_files", { rutas: [EXCEL], reemplazar: true });
    expect(ctx.cartera().movs.length).toBe(77);
  });

  it("si un fichero no vale, no cambia nada", async () => {
    const malo = join(dir, "notas.txt");
    writeFileSync(malo, "hola");
    await expect(ejecutarV2(ctx, "load_files", { rutas: [EXCEL, malo] })).rejects.toThrow(/solo se cargan/);
    expect(existsSync(join(dir, "datos", "Movimientos de la cartera.xlsx"))).toBe(false);
    await expect(ejecutarV2(ctx, "load_files", { rutas: [join(dir, "no-existe.xlsx")] })).rejects.toThrow(/No existe/);
  });

  it("el ejemplo va en memoria: clear_data lo quita sin tocar el disco, y otra vez borra lo cargado", async () => {
    await ejecutarV2(ctx, "load_files", { rutas: [EXCEL] });
    writeFileSync(join(dir, "datos", "mio.txt"), "no es del servidor");
    await ejecutarV2(ctx, "load_example", {});
    expect(ctx.cartera().bib.info.length).toBeGreaterThan(0);
    await expect(ejecutarV2(ctx, "load_positions", captura("Banco"))).rejects.toThrow(/ejemplo/);
    const r1 = (await ejecutarV2(ctx, "clear_data", { confirmar: true })) as any;
    expect(r1.datos.hecho).toMatch(/vuelves a tus datos/);
    expect(ctx.cartera().movs.length).toBe(77);
    await ejecutarV2(ctx, "clear_data", { confirmar: true });
    expect(ctx.cartera().movs.length).toBe(0);
    expect(existsSync(join(dir, "datos", "Movimientos de la cartera.xlsx"))).toBe(false);
    expect(existsSync(join(dir, "datos", "mio.txt"))).toBe(true); // nunca borra lo que no copió
  });

  it("clear_data pide confirmación", async () => {
    await expect(ejecutarV2(ctx, "clear_data", {})).rejects.toThrow();
  });
});

describe("capturas (load_positions)", () => {
  it("cada posición entra a su valor del día y cuenta como aportación", async () => {
    const r = (await ejecutarV2(ctx, "load_positions", captura("MyInvestor"))) as any;
    expect(r.datos.guardada).toBe("capturas/MyInvestor.json");
    const p = ejecutar(ctx.cartera(), "get_positions", {}).datos as any;
    expect(p.posiciones[0]).toMatchObject({ isin: "ES0113900J37", valor_eur: 1100 });
    expect(p.efectivo_eur).toBe(50);
    const o = ejecutar(ctx.cartera(), "get_overview", {}).datos as any;
    expect(o.totales_desde_el_inicio.aportaciones_eur).toBe(1150);
  });

  it("una captura nueva de la misma cuenta sustituye a la anterior", async () => {
    await ejecutarV2(ctx, "load_positions", captura("MyInvestor"));
    const r = (await ejecutarV2(ctx, "load_positions", { ...captura("myinvestor"), posiciones: [{ ...captura("x").posiciones[0], valor_eur: 1200, ganancia_eur: undefined }], total_eur: 1250 })) as any;
    expect(r.avisos.join(" ")).toMatch(/Sustituye/);
    expect((ejecutar(ctx.cartera(), "get_positions", {}).datos as any).posiciones[0].valor_eur).toBe(1200);
  });

  it("comprueba el total y que un producto no esté en dos sitios", async () => {
    await expect(ejecutarV2(ctx, "load_positions", { ...captura("A"), total_eur: 2000 })).rejects.toThrow(/suman/);
    await ejecutarV2(ctx, "load_files", { rutas: [EXCEL] });
    await expect(ejecutarV2(ctx, "load_positions", captura("A", "IE00BYX5NX33"))).rejects.toThrow(/ya está en el Excel/);
    await ejecutarV2(ctx, "load_positions", captura("A"));
    await expect(ejecutarV2(ctx, "load_positions", captura("B"))).rejects.toThrow(/ya está en otra captura/);
  });

  it("valor = invertido + ganancia, o pide revisar la captura", async () => {
    const mala = { ...captura("A"), posiciones: [{ ...captura("A").posiciones[0], coste_eur: 900, ganancia_eur: 100 }] };
    await expect(ejecutarV2(ctx, "load_positions", mala)).rejects.toThrow(/Revisa la captura/);
  });
});
