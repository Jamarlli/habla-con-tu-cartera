// La carpeta de trabajo (find_files, load_files, load_positions, load_example, clear_data), sobre una carpeta temporal.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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

  it("find_files lista los Excel, CSV y PDF recientes de Descargas, Escritorio y Documentos", async () => {
    const casa = join(dir, "casa");
    mkdirSync(join(casa, "Downloads", "sub"), { recursive: true });
    mkdirSync(join(casa, "OneDrive", "Escritorio"), { recursive: true });
    writeFileSync(join(casa, "Downloads", "movimientos.xlsx"), "x");
    writeFileSync(join(casa, "Downloads", "foto.png"), "x");
    writeFileSync(join(casa, "Downloads", "sub", "dentro.csv"), "x");
    writeFileSync(join(casa, "OneDrive", "Escritorio", "extracto.pdf"), "x");
    const f = await ctx.espacio.buscarFicheros(90, casa);
    expect(f.map((x) => x.ruta).sort()).toEqual([join(casa, "Downloads", "movimientos.xlsx"), join(casa, "OneDrive", "Escritorio", "extracto.pdf")]);
    expect(await ctx.espacio.buscarFicheros(1, join(dir, "no-existe"))).toEqual([]);
  });

  it("load_files copia el Excel; el mismo extracto con otro nombre pide reemplazar", async () => {
    const r = (await ejecutarV2(ctx, "load_files", { rutas: [EXCEL] })) as any;
    expect(r.datos.cargados).toEqual(["Movimientos de la cartera.xlsx"]);
    expect(ctx.cartera().movs.length).toBe(77);
    await ejecutarV2(ctx, "load_files", { rutas: [EXCEL] }); // el mismo fichero: se sustituye
    expect(ctx.cartera().movs.length).toBe(77);
    const copia = join(dir, "movimientos-nuevos.xlsx");
    copyFileSync(EXCEL, copia);
    await expect(ejecutarV2(ctx, "load_files", { rutas: [copia] })).rejects.toThrow(/reemplazar: true/);
    await ejecutarV2(ctx, "load_files", { rutas: [copia], reemplazar: true });
    expect(ctx.cartera().movs.length).toBe(77);
    expect(readdirSync(join(dir, "datos"))).not.toContain("Movimientos de la cartera.xlsx");
  });

  it("un fichero de movimientos por bróker: se suman, cada uno con su efectivo, y se cita su fila", async () => {
    const otro = join(dir, "otro-broker.csv");
    writeFileSync(otro, "Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Divisa;Importe;Comisión;Retención IRPF\n2026-10-01;Ingreso;;Ingreso;;;EUR;500;0;0\n2026-10-02;Compra;US0378331005;Apple;2;200;EUR;400;1;0\n2026-10-03;Compra;US0378331005;Apple;0.25;200;EUR;50;0;0\n");
    await ejecutarV2(ctx, "load_files", { rutas: [EXCEL] });
    const antes = (ejecutar(ctx.cartera(), "get_positions", {}).datos as any).efectivo_eur;
    await ejecutarV2(ctx, "load_files", { rutas: [otro] });
    expect(ctx.cartera().movs.length).toBe(80);
    const p = ejecutar(ctx.cartera(), "get_positions", {}) as any;
    expect(p.datos.efectivo_eur).toBeCloseTo(antes + 49, 2);
    expect(p.datos.posiciones.some((x: any) => x.isin === "US0378331005")).toBe(true);
    const t = ejecutar(ctx.cartera(), "get_transactions", { isin: "US0378331005" }) as any;
    expect(JSON.stringify(t.datos)).toContain("3 de otro-broker.csv");
    expect(t.fuentes).toContainEqual({ fichero: "otro-broker.csv", filas: [3, 4] });
    const o = ejecutar(ctx.cartera(), "get_overview", {}).datos as any;
    expect(o.ficheros_de_movimientos).toEqual(["Movimientos de la cartera.xlsx", "otro-broker.csv"]);
    // al volver a abrir la carpeta sale lo mismo
    const e2 = await EspacioCarpeta.abrir(join(dir, "datos"), RAIZ);
    expect(e2.cartera().movs.length).toBe(80);
    // un extracto más reciente del segundo bróker sustituye solo al suyo
    const nuevo = join(dir, "otro-broker-dic.csv");
    writeFileSync(nuevo, readFileSync(otro, "utf8") + "2026-12-01;Ingreso;;Ingreso;;;EUR;100;0;0\n");
    await expect(ejecutarV2(ctx, "load_files", { rutas: [nuevo] })).rejects.toThrow(/otro-broker\.csv.*reemplazar: true/);
    await ejecutarV2(ctx, "load_files", { rutas: [nuevo], reemplazar: true });
    expect(ctx.cartera().movs.length).toBe(81);
    expect(readdirSync(join(dir, "datos"))).toEqual(expect.arrayContaining(["Movimientos de la cartera.xlsx", "otro-broker-dic.csv"]));
    expect(readdirSync(join(dir, "datos"))).not.toContain("otro-broker.csv");
    // reemplazar sin nada que sustituir es un error, no un borrado
    const tercero = join(dir, "tercero.csv");
    writeFileSync(tercero, "Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Divisa;Importe;Comisión;Retención IRPF\n2026-11-01;Ingreso;;Ingreso;;;EUR;10;0;0\n");
    await expect(ejecutarV2(ctx, "load_files", { rutas: [tercero], reemplazar: true })).rejects.toThrow(/otro bróker/);
    // dos copias del mismo extracto en la misma llamada
    const copia = join(dir, "tercero (1).csv");
    copyFileSync(nuevo, copia);
    const otra = join(dir, "otro-broker-dic (1).csv");
    copyFileSync(nuevo, otra);
    await expect(ejecutarV2(ctx, "load_files", { rutas: [otra, copia], reemplazar: true })).rejects.toThrow(/mismo extracto.*carga solo uno/);
  });

  it("dos brókers con las mismas transferencias mensuales no parecen el mismo extracto", async () => {
    const cab = "Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Divisa;Importe;Comisión;Retención IRPF\n";
    const ingresos = Array.from({ length: 10 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}-01;Ingreso;;Ingreso;;;EUR;100;0;0\n`).join("");
    const tr = join(dir, "trade-republic.csv");
    const sc = join(dir, "scalable.csv");
    writeFileSync(tr, cab + ingresos + "2026-10-02;Compra;IE00B4L5Y983;Fondo A;5;100;EUR;500;0;0\n");
    writeFileSync(sc, cab + ingresos + "2026-10-02;Compra;IE00B5BMR087;Fondo B;5;100;EUR;500;0;0\n");
    await ejecutarV2(ctx, "load_files", { rutas: [tr] });
    await ejecutarV2(ctx, "load_files", { rutas: [sc] });
    expect(ctx.cartera().movs.length).toBe(22);
  });

  it("avisa de un traspaso de un bróker a otro", async () => {
    const cab = "Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Divisa;Importe;Comisión;Retención IRPF\n";
    const a = join(dir, "a.csv");
    const b = join(dir, "b.csv");
    writeFileSync(a, cab + "2026-01-02;Ingreso;;Ingreso;;;EUR;1000;0;0\n2026-01-03;Compra;IE00B4L5Y983;Fondo;10;100;EUR;1000;0;0\n2026-06-01;Traspaso salida;IE00B4L5Y983;Fondo;10;120;EUR;1200;0;0\n");
    writeFileSync(b, cab + "2026-06-04;Traspaso entrada;IE00B4L5Y983;Fondo;10;120;EUR;1200;0;0\n");
    await ejecutarV2(ctx, "load_files", { rutas: [a, b] });
    const o = ejecutar(ctx.cartera(), "get_overview", {}) as any;
    expect(o.avisos.join(" ")).toMatch(/fila 4 de a\.csv \(2026-06-01\).*fila 2 de b\.csv \(2026-06-04\).*mismo traspaso entre dos brókers/);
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

describe("valor de una sola cuenta (get_value_history con cuenta)", () => {
  const CSV = "Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Divisa;Importe;Comisión;Retención IRPF\n2026-10-01;Ingreso;;Ingreso;;;EUR;500;0;0\n2026-10-02;Compra;US0378331005;Apple;2;200;EUR;400;1;0\n2026-10-04;Dividendo;US0378331005;Apple;;;USD;3;0;0\n";
  const valor = async (args: Record<string, unknown>) => (await ejecutarV2(ctx, "get_value_history", { hasta: "2026-12-16", solo_resumen: true, ...args })) as any;

  it("con dos capturas, cada una da lo suyo y la parte no trae fuentes ni avisos de la otra", async () => {
    await ejecutarV2(ctx, "load_positions", captura("MyInvestor"));
    await ejecutarV2(ctx, "load_positions", { ...captura("Banco X", "IE00BYX5NX33"), posiciones: [{ isin: "IE00BYX5NX33", nombre: "Fondo X", participaciones: 10, valor_eur: 300 }], efectivo_eur: 20, total_eur: 320 });
    const todo = await valor({});
    const mi = await valor({ cuenta: "my investor" });
    expect(mi.datos.resumen.valor_final_eur).toBe(1150);
    expect(todo.datos.resumen.valor_final_eur).toBe(1470);
    expect(mi.fuentes.map((f: any) => f.fichero)).not.toContain("capturas/Banco X.json");
    expect(mi.fuentes.map((f: any) => f.fichero)).toContain("capturas/MyInvestor.json");
    expect(mi.avisos.join(" ")).not.toMatch(/Fondo X|IE00BYX5NX33/);
    expect(mi.avisos[0]).toMatch(/^Solo la cuenta MyInvestor, con datos hasta el 30-11-2026/);
    await expect(valor({ cuenta: "BBVA" })).rejects.toThrow(/No hay ninguna cuenta «BBVA». Las que hay: MyInvestor, Banco X/);
    expect((ejecutar(ctx.cartera(), "get_overview", {}).datos as any).nombres_de_cuenta).toEqual(["MyInvestor", "Banco X"]);
  });

  it("con un Excel y un CSV de otro bróker, cada cuenta da lo suyo y las dos suman el total", async () => {
    const otro = join(dir, "otro-broker.csv");
    writeFileSync(otro, CSV);
    await ejecutarV2(ctx, "load_files", { rutas: [EXCEL, otro] });
    const total = (await valor({})).datos.resumen.valor_final_eur;
    const excel = await valor({ cuenta: "Movimientos de la cartera" });
    const csv = await valor({ cuenta: "otro-broker.csv" });
    expect(Math.abs(excel.datos.resumen.valor_final_eur + csv.datos.resumen.valor_final_eur - total)).toBeLessThanOrEqual(0.02);
    expect(csv.fuentes.map((f: any) => f.fichero)).toEqual(expect.arrayContaining(["otro-broker.csv"]));
    expect(csv.fuentes.map((f: any) => f.fichero)).not.toContain("Movimientos de la cartera.xlsx");
    const deFilas = csv.avisos.filter((a: string) => /fila/i.test(a));
    for (const a of deFilas) expect(a.startsWith("otro-broker.csv: ")).toBe(true);
    expect(excel.datos.resumen.a_fecha_de_los_datos.fecha).toBe("2026-10-30");
    expect(csv.datos.resumen.a_fecha_de_los_datos.fecha).toBe("2026-10-04");
  });

  it("una captura y un fichero que se llaman igual se eligen por su nombre exacto", async () => {
    const otro = join(dir, "MyInvestor.csv");
    writeFileSync(otro, CSV);
    await ejecutarV2(ctx, "load_files", { rutas: [otro] });
    await ejecutarV2(ctx, "load_positions", captura("MyInvestor"));
    expect((ejecutar(ctx.cartera(), "get_overview", {}).datos as any).nombres_de_cuenta).toEqual(["MyInvestor", "MyInvestor.csv"]);
    expect((await valor({ cuenta: "myinvestor" })).datos.resumen.valor_final_eur).toBe(1150);
    expect((await valor({ cuenta: "myinvestor.csv" })).fuentes.map((f: any) => f.fichero)).toContain("MyInvestor.csv");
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

  it("un precio de un día anterior a la captura se guarda con su fecha", async () => {
    const c = captura("MyInvestor");
    await ejecutarV2(ctx, "load_positions", { ...c, posiciones: [{ ...c.posiciones[0], fecha_precio: "2026-11-27" }] });
    const p = ejecutar(ctx.cartera(), "get_positions", {}).datos as any;
    expect(p.posiciones[0].fecha_precio).toBe("2026-11-27");
    await expect(ejecutarV2(ctx, "load_positions", { ...c, posiciones: [{ ...c.posiciones[0], fecha_precio: "2026-12-01" }] })).rejects.toThrow(/posterior/);
  });

  it("una captura nueva de la misma cuenta sustituye a la anterior", async () => {
    await ejecutarV2(ctx, "load_positions", captura("MyInvestor"));
    const r = (await ejecutarV2(ctx, "load_positions", { ...captura("myinvestor"), posiciones: [{ ...captura("x").posiciones[0], valor_eur: 1200, ganancia_eur: undefined }], total_eur: 1250 })) as any;
    expect(r.avisos.join(" ")).toMatch(/Sustituye/);
    expect((ejecutar(ctx.cartera(), "get_positions", {}).datos as any).posiciones[0].valor_eur).toBe(1200);
  });

  it("comprueba el total y que un producto no esté en dos sitios", async () => {
    await expect(ejecutarV2(ctx, "load_positions", { ...captura("A"), total_eur: 2000 })).rejects.toThrow(/suman/);
    // un certificado da el total sin el efectivo: también vale
    await ejecutarV2(ctx, "load_positions", { ...captura("A"), total_eur: 1100 });
    await ejecutarV2(ctx, "clear_data", { confirmar: true });
    await ejecutarV2(ctx, "load_files", { rutas: [EXCEL] });
    await expect(ejecutarV2(ctx, "load_positions", captura("A", "IE00BYX5NX33"))).rejects.toThrow(/ya está en el Excel/);
    await ejecutarV2(ctx, "load_positions", captura("A"));
    await expect(ejecutarV2(ctx, "load_positions", captura("B"))).rejects.toThrow(/ya está en otra captura/);
  });

  it("cambiar solo las mayúsculas no borra el fichero del disco", async () => {
    await ejecutarV2(ctx, "load_positions", captura("MyInvestor"));
    await ejecutarV2(ctx, "load_positions", captura("myinvestor"));
    const [a, b] = [join(dir, "a"), join(dir, "b")];
    mkdirSync(a);
    mkdirSync(b);
    copyFileSync(EXCEL, join(a, "Movs.xlsx"));
    copyFileSync(EXCEL, join(b, "movs.xlsx"));
    await ejecutarV2(ctx, "clear_data", { confirmar: true });
    await ejecutarV2(ctx, "load_files", { rutas: [join(a, "Movs.xlsx")] });
    await ejecutarV2(ctx, "load_files", { rutas: [join(b, "movs.xlsx")], reemplazar: true });
    const otra = await EspacioCarpeta.abrir(join(dir, "datos"), RAIZ);
    expect(otra.cartera().movs.length).toBeGreaterThan(0);
    expect(readdirSync(join(dir, "datos")).filter((f) => f.toLowerCase() === "movs.xlsx")).toHaveLength(1);
  });

  // otro fichero con el mismo nombre; si es el mismo, byte a byte, se vuelve a leer sin copiarlo (carga-r5)
  it("no sobrescribe un fichero que puso el cliente", async () => {
    mkdirSync(join(dir, "datos"), { recursive: true });
    const pdf = join(RAIZ, "data", "reto", "Informe de la cartera.pdf");
    copyFileSync(join(RAIZ, "data", "reto", "Informes de estrategia", readdirSync(join(RAIZ, "data", "reto", "Informes de estrategia"))[0]), join(dir, "datos", "Informe de la cartera.pdf"));
    await expect(ejecutarV2(ctx, "load_files", { rutas: [pdf] })).rejects.toThrow(/no se sobrescribe/);
  });

  it("un producto de una captura no puede llegar luego en el Excel", async () => {
    await ejecutarV2(ctx, "load_positions", captura("A", "IE00BYX5NX33"));
    await expect(ejecutarV2(ctx, "load_files", { rutas: [EXCEL] })).rejects.toThrow(/ya está en una captura/);
  });

  it("con capturas: avisa del coste, el efectivo es aportación y el Excel cuadra su saldo", async () => {
    await ejecutarV2(ctx, "load_positions", captura("A"));
    const s = ejecutar(ctx.cartera(), "simulate_sale", { isin: "ES0113900J37", participaciones: 10 }) as any;
    expect(s.avisos.join(" ")).toMatch(/no el coste fiscal/);
    const f = ejecutar(ctx.cartera(), "get_cash_flows", {}).datos as any;
    expect(f.totales).toMatchObject({ aportaciones_eur: 50, aportaciones_en_especie_eur: 1100 });
    await ejecutarV2(ctx, "clear_data", { confirmar: true });
    await ejecutarV2(ctx, "load_positions", { ...captura("A"), fecha: "2026-06-01", efectivo_eur: 500, total_eur: 1600 });
    await ejecutarV2(ctx, "load_files", { rutas: [EXCEL] });
    expect(ejecutar(ctx.cartera(), "get_overview", {}).avisos.join(" ")).not.toMatch(/no coincide/);
  });

  it("el tipo de una captura se guarda y sirve para buscar sus precios", async () => {
    ctx.precios = new Precios({
      fetch: async (url) => {
        const u = new URL(String(url));
        if (u.pathname.includes("/screener"))
          return new Response(u.searchParams.get("universeIds")!.startsWith("FO") ? JSON.stringify({ rows: [{ SecId: "MSX", Name: "Global Stock", Isin: "IE00B03HCZ61", Universe: "FOESP$$ALL" }] }) : JSON.stringify({ rows: [] }));
        if (u.pathname.includes("timeseries_price")) return new Response(JSON.stringify({ TimeSeries: { Security: [{ HistoryDetail: [{ EndDate: "2026-10-01", Value: "50" }, { EndDate: "2026-10-30", Value: "51" }] }] } }));
        return new Response("", { status: 404 });
      },
    });
    await ejecutarV2(ctx, "load_positions", { cuenta: "Banco", fecha: "2026-11-30", posiciones: [{ isin: "IE00B03HCZ61", nombre: "Global Stock", tipo: "fondo", participaciones: 60, valor_eur: 3000 }] });
    expect(ctx.cartera().tipo("IE00B03HCZ61")).toBe("fondo");
    const r = (await ejecutarV2(ctx, "get_price_history", { producto: "IE00B03HCZ61", desde: "2026-10-01", hasta: "2026-10-30" })) as any;
    expect(r.datos.fuente).toBe("Morningstar");
  });

  it("avisa si participaciones × precio de mercado no cuadra con el valor de la captura", async () => {
    ctx.precios = new Precios({
      fetch: async (url) => {
        const u = new URL(String(url));
        if (u.pathname.includes("/screener"))
          return new Response(u.searchParams.get("universeIds")!.startsWith("FO") ? JSON.stringify({ rows: [{ SecId: "MSX", Name: "Global Stock", Isin: "IE00B03HCZ61", Universe: "FOESP$$ALL" }] }) : JSON.stringify({ rows: [] }));
        if (u.pathname.includes("timeseries_price")) return new Response(JSON.stringify({ TimeSeries: { Security: [{ HistoryDetail: [{ EndDate: "2026-11-27", Value: "51" }, { EndDate: "2026-12-04", Value: "52" }] }] } }));
        return new Response("", { status: 404 });
      },
    });
    const pos = (participaciones: number) => ({ cuenta: "Banco", fecha: "2026-11-30", posiciones: [{ isin: "IE00B03HCZ61", nombre: "Global Stock", tipo: "fondo", participaciones, valor_eur: 3000 }] });
    const mal = (await ejecutarV2(ctx, "load_positions", pos(600))) as any;
    expect(mal.avisos.join(" ")).toMatch(/600 participaciones al precio del 27-11-2026 de Morningstar \(51 €\) valen 30\.600,00 €, y la captura dice 3\.000,00 € \(\+920 %\)/);
    const bien = (await ejecutarV2(ctx, "load_positions", pos(60))) as any;
    expect(bien.avisos.join(" ")).not.toMatch(/Comprueba con el cliente las participaciones/);
    // el resumen da lo que vale cada posición, con el mismo precio que el valor final
    const r = (await ejecutarV2(ctx, "get_value_history", { hasta: "2026-12-04", solo_resumen: true })) as any;
    expect(r.datos.resumen.posiciones).toEqual([{ isin: "IE00B03HCZ61", producto: "Global Stock", participaciones: 60, precio_eur: 52, fecha_precio: "2026-12-04", precio_de: "mercado", valor_eur: 3120 }]);
    expect(r.datos.resumen.valor_final_eur).toBe(3120);
  });

  it("sin precio de mercado, la posición del resumen va con el de su última operación", async () => {
    const l = (await ejecutarV2(ctx, "load_positions", captura("A"))) as any;
    expect(l.avisos.join(" ")).toMatch(/No se han podido comparar con el precio de mercado del día de la captura .* las participaciones de: Banco Santander\./);
    const r = (await ejecutarV2(ctx, "get_value_history", { hasta: "2026-12-04", solo_resumen: true })) as any;
    expect(r.datos.resumen.posiciones).toEqual([{ isin: "ES0113900J37", producto: "Banco Santander", participaciones: 100, precio_eur: 11, fecha_precio: "2026-11-30", precio_de: "ultima_operacion", valor_eur: 1100 }]);
    expect(r.datos.resumen).toMatchObject({ efectivo_eur: 50, traspasos_en_curso_eur: 0, valor_final_eur: 1150 });
  });

  it("sin ninguna fuente de precios, get_price_history da el de la última operación", async () => {
    await ejecutarV2(ctx, "load_files", { rutas: [EXCEL] });
    const r = (await ejecutarV2(ctx, "get_price_history", { producto: "IE00BYX5NX33" })) as any;
    expect(r.datos.marca).toBe("ultima_operacion");
    expect(r.avisos.join(" ")).toMatch(/última operación/);
  });

  it("get_value_history funciona con una captura de hoy", async () => {
    const hoy = sinRed.hoy();
    await ejecutarV2(ctx, "load_positions", { ...captura("A"), fecha: hoy });
    const r = (await ejecutarV2(ctx, "get_value_history", {})) as any;
    expect(r.datos.resumen.valor_final_eur).toBe(1150);
  });

  it("valor = invertido + ganancia, o pide revisar la captura", async () => {
    const mala = { ...captura("A"), posiciones: [{ ...captura("A").posiciones[0], coste_eur: 900, ganancia_eur: 100 }] };
    await expect(ejecutarV2(ctx, "load_positions", mala)).rejects.toThrow(/Revisa la captura/);
  });
});

describe("totales de una captura (load_positions y get_positions)", () => {
  // certificado inventado: 6 posiciones que valen 480 €, 25 € de efectivo y un total impreso con 3 céntimos de redondeo
  const ganancias = [-4.2, 2.35, -7.8, 1.15, -3.05, -0.4];
  const valores = [100, 90, 80, 70, 60, 80];
  const certificado = {
    cuenta: "Banco Y",
    fecha: "2026-12-01",
    posiciones: valores.map((v, i) => ({ isin: `ES000000000${i}`, nombre: `Fondo ${i}`, participaciones: 10, valor_eur: v, ganancia_eur: ganancias[i] })),
    efectivo_eur: 25,
    total_eur: 505.03,
  };

  it("da la suma, la ganancia previa y la diferencia con el total impreso", async () => {
    const r = (await ejecutarV2(ctx, "load_positions", certificado)) as any;
    expect(r.datos.totales).toEqual({
      suma_posiciones_eur: 480,
      efectivo_eur: 25,
      suma_con_efectivo_eur: 505,
      total_impreso_eur: 505.03,
      diferencia_con_impreso_eur: 0.03,
      ganancia_previa_eur: -11.95,
      coste_previo_eur: 491.95,
      ganancia_previa_pct: -2.43,
    });
    expect(r.avisos).toContain("El total impreso es 505,03 € y la suma con efectivo es 505,00 €: diferencia de 0,03 €, probablemente de redondeo del documento. Da el total impreso.");
    const conMilesimas = (await ejecutarV2(ctx, "load_positions", { ...certificado, total_eur: 505.004 })) as any;
    expect(conMilesimas.datos.totales.total_impreso_eur).toBe(505);
    // 504,996 y 505,004 son 505,00 y 505,00: sin diferencia ni aviso que diga dos cifras iguales
    const una = { ...certificado, posiciones: [{ ...certificado.posiciones[0], valor_eur: 504.996 }], efectivo_eur: undefined, total_eur: 505.004 };
    const r2 = (await ejecutarV2(ctx, "load_positions", una)) as any;
    expect(r2.datos.totales).toMatchObject({ suma_posiciones_eur: 505, total_impreso_eur: 505, diferencia_con_impreso_eur: 0 });
    expect(r2.avisos.join(" ")).not.toMatch(/total impreso/);
  });

  it("get_positions trae los totales de las capturas hasta la fecha pedida", async () => {
    await ejecutarV2(ctx, "load_positions", certificado);
    const p = ejecutar(ctx.cartera(), "get_positions", {}).datos as any;
    expect(p.capturas).toEqual([
      expect.objectContaining({ cuenta: "Banco Y", fecha: "2026-12-01", suma_posiciones_eur: 480, total_impreso_eur: 505.03, ganancia_previa_eur: -11.95, ganancia_previa_pct: -2.43 }),
    ]);
    expect((ejecutar(ctx.cartera(), "get_positions", { fecha: "2026-11-30" }).datos as any).capturas).toBeUndefined();
  });

  it("sin ganancias da null, y si solo las traen algunas, lo avisa", async () => {
    const sin = { ...certificado, posiciones: certificado.posiciones.map(({ ganancia_eur, ...x }) => x), total_eur: undefined };
    const r = (await ejecutarV2(ctx, "load_positions", sin)) as any;
    expect(r.datos.totales).toMatchObject({ total_impreso_eur: null, diferencia_con_impreso_eur: null, ganancia_previa_eur: null, coste_previo_eur: null, ganancia_previa_pct: null });
    expect(r.avisos.join(" ")).not.toMatch(/ganancia previa/);
    const algunas = { ...sin, posiciones: [...sin.posiciones.slice(0, 4), ...certificado.posiciones.slice(4)] };
    const r2 = (await ejecutarV2(ctx, "load_positions", algunas)) as any;
    expect(r2.datos.totales.ganancia_previa_eur).toBe(-3.45);
    expect(r2.avisos).toContain("La ganancia previa es la de 2 de 6 posiciones: las demás no la traen.");
  });

  it("el coste previo de una posición que trae coste y no ganancia no se desvía un céntimo", async () => {
    const dos = { ...certificado, efectivo_eur: undefined, total_eur: undefined, posiciones: [
      { isin: "ES0000000000", nombre: "Fondo 0", participaciones: 10, valor_eur: 1000.333, coste_eur: 950 },
      { isin: "ES0000000001", nombre: "Fondo 1", participaciones: 10, valor_eur: 3000.004, ganancia_eur: 120.5 },
    ] };
    const r = (await ejecutarV2(ctx, "load_positions", dos)) as any;
    expect(r.datos.totales.coste_previo_eur).toBe(3829.5);
  });

  it("dos cuentas que solo se distinguen por un guion se piden con su nombre", async () => {
    await ejecutarV2(ctx, "load_positions", certificado);
    await ejecutarV2(ctx, "load_positions", { ...certificado, cuenta: "Banco-Y", posiciones: certificado.posiciones.map((x, i) => ({ ...x, isin: `ES00000000${i}9` })), total_eur: undefined });
    expect(ctx.cartera().soloCuenta("Banco-Y").nombreCuenta).toBe("Banco-Y");
    expect(ctx.cartera().soloCuenta("Banco Y").nombreCuenta).toBe("Banco Y");
    expect(() => ctx.cartera().soloCuenta("banco y")).toThrow(/puede ser varias cuentas/);
  });
});
