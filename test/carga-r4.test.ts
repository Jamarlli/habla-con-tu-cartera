// Errores y avisos de carga: varios ficheros con fallos, retención en origen en euros, ISIN mal en una captura,
// Degiro con la cabecera antigua y solo con el Estado de cuenta, ventas de más, fechas ambiguas y el ejemplo puesto.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { leerExcel } from "../src/carga-node.js";
import { EspacioCarpeta } from "../src/espacio-node.js";
import { ejecutarV2, type Contexto } from "../src/tools-v2.js";
import { ejecutar } from "../src/tools.js";
import { Precios } from "../src/precios/index.js";
import { cartera, llamar } from "./ayuda.js";
import type { Datos } from "../src/core/types.js";

const RAIZ = resolve(".");
const sinRed = new Precios({ fetch: async () => new Response("", { status: 404 }) });
const csv = (texto: string, fichero = "movs.csv") => leerExcel(Buffer.from(texto, "utf8"), fichero);
const datos = (l: ReturnType<typeof csv>): Datos => ({ movimientos: l.movimientos, cuenta: null, documentos: [] });
const avisos = (c: ReturnType<typeof cartera>) => c.avisosCarga.join("\n");

let dir: string;
let ctx: Contexto & { espacio: EspacioCarpeta };
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "carga-r4-"));
  const espacio = await EspacioCarpeta.abrir(join(dir, "datos"), RAIZ);
  ctx = { cartera: () => espacio.cartera(), precios: sinRed, espacio };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const BUENO = "Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Importe\n10/01/2026;Ingreso;;;;;1000\n12/01/2026;Compra;IE00B4L5Y983;iShares Core MSCI World;5;100;500\n";

describe("load_files con varios ficheros y alguno roto", () => {
  it("dice todos los que fallan, con un motivo claro, y cuáles se pueden cargar", async () => {
    const f = (n: string, c: string | Buffer) => (writeFileSync(join(dir, n), c), join(dir, n));
    const roto = f("roto.xlsx", Buffer.from("PK\u0003\u0004 esto no es un zip de verdad"));
    const bueno = f("bueno.csv", BUENO);
    const vacio = f("vacio.csv", "");
    const cabecera = f("cabecera.csv", "Fecha;Tipo;ISIN;Importe\n");
    const err = await ejecutarV2(ctx, "load_files", { rutas: [roto, bueno, vacio, cabecera] }).catch((e: Error) => e.message);
    expect(err).toMatch(/No se ha cargado ningún fichero porque 3 no se pueden leer/);
    expect(err).toMatch(/roto\.xlsx: no es un Excel válido: está dañado, protegido con contraseña/);
    expect(err).toMatch(/vacio\.csv: está vacío/);
    expect(err).toMatch(/cabecera\.csv: solo tiene la cabecera, sin ningún movimiento/);
    expect(err).toContain(`vuelve a llamar solo con «${bueno}»`);
    expect(err).not.toMatch(/ZIP|zip/);
    expect(ctx.cartera().movs).toHaveLength(0); // no cambia nada
    await ejecutarV2(ctx, "load_files", { rutas: [bueno] });
    expect(ctx.cartera().movs).toHaveLength(2);
  });
});

describe("avisos de carga", () => {
  it("la retención en origen se pasa a euros con el tipo de cambio de la fila", () => {
    const c = cartera(
      datos(
        csv(
          "Fecha operación;Tipo de operación;ISIN;Nombre del valor;Títulos;Precio;Divisa;Importe bruto;Comisión;Retención origen;Retención destino;Tipo de cambio\n" +
            "10/01/2026;Ingreso;;;;;EUR;5000,00;0;0;0;1\n12/01/2026;Compra;US5949181045;MICROSOFT CORP;10;400,00;USD;4000,00;5,00;0;0;0,92\n" +
            "12/03/2026;Dividendo;US5949181045;MICROSOFT CORP;;;USD;8,30;0;1,25;1,35;0,92\n",
        ),
      ),
    );
    expect(avisos(c)).toMatch(/La retención en origen \(columna «Retención origen»\) suma 1,15 € \(filas 4\)/);
  });

  it("Degiro: la cabecera antigua de Transactions.csv (Valor y su divisa en la columna de detrás) se reconoce", () => {
    const l = csv(
      "Fecha,Hora,Producto,ISIN,Bolsa de referencia,Centro de ejecución,Número,Precio,,Valor local,,Valor,,Tipo de cambio,Costes de transacción y/o externos,,Total,,ID Orden\n" +
        '05-01-2026,09:05,VANGUARD FTSE ALL-WORLD,IE00B3RBWM25,EAM,XAMS,20,"120,00",EUR,"-2400,00",EUR,"-2400,00",EUR,,"-1,00",EUR,"-2401,00",EUR,aaa1\n' +
        '02-03-2026,15:40,APPLE INC.,US0378331005,NDQ,XNAS,5,"200,00",USD,"-1000,00",USD,"-920,00",EUR,"1,0870","-1,00",EUR,"-921,00",EUR,aaa2\n',
      "Transactions.csv",
    );
    const t = llamar(cartera(datos(l)), "get_transactions").datos as any;
    const compras = t.movimientos ?? t.transacciones ?? t;
    expect(JSON.stringify(compras)).toMatch(/920/);
    expect(JSON.stringify(compras)).toMatch(/2400/);
  });

  it("Degiro: un CSV que parece de transacciones pero sin columna de valor da un mensaje claro, sin hablar de Excel", () => {
    expect(() => csv("Fecha,Producto,ISIN,Número,Precio,ID Orden\n05-01-2026,X,IE00B3RBWM25,20,120,aaa1\n", "Transactions.csv")).toThrow(
      /^Transactions\.csv: parece un fichero de transacciones de DEGIRO con un formato que no reconozco/,
    );
    expect(() => csv("Fecha,Producto,ISIN,Número,Precio,ID Orden\n05-01-2026,X,IE00B3RBWM25,20,120,aaa1\n", "Transactions.csv")).not.toThrow(/Excel|Sheet1/);
  });

  it("Degiro: solo con el Estado de cuenta, los costes con el ID de orden de una operación son su comisión", () => {
    const c = cartera(
      datos(
        csv(
          "Fecha,Hora,Fecha valor,Producto,ISIN,Descripción,Tipo,Variación,,Saldo,,ID Orden\n" +
            '01-06-2026,10:00,01-06-2026,VANGUARD,IE00B3RBWM25,"Venta 5 VANGUARD@130 EUR (IE00B3RBWM25)",,EUR,"650,00",EUR,"649,00",aaa3\n' +
            '01-06-2026,10:00,01-06-2026,VANGUARD,IE00B3RBWM25,Costes de transacción y/o externos de DEGIRO,,EUR,"-1,00",EUR,"-1,00",aaa3\n' +
            '05-01-2026,09:05,05-01-2026,VANGUARD,IE00B3RBWM25,Costes de transacción y/o externos de DEGIRO,,EUR,"-1,00",EUR,"-1,00",aaa1\n' +
            '05-01-2026,09:05,05-01-2026,VANGUARD,IE00B3RBWM25,"Compra 20 VANGUARD@120 EUR (IE00B3RBWM25)",,EUR,"-2400,00",EUR,"-2401,00",aaa1\n' +
            '02-01-2026,09:00,02-01-2026,,,Ingreso,,EUR,"3000,00",EUR,"3000,00",\n',
          "Account.csv",
        ),
      ),
    );
    const v = (llamar(c, "get_realized_gains").datos as any).ventas[0];
    expect(v).toMatchObject({ comision_eur: 1, coste_fifo_eur: 600.25, ganancia_eur: 48.75 });
    expect(avisos(c)).toMatch(/se cuentan como su comisión/);
  });

  it("una venta de más participaciones dice la aportación no en efectivo que suman las que faltan", () => {
    const c = cartera(datos(csv("Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Importe\n10/01/2026;Ingreso;;;;;3000\n12/01/2026;Compra;IE00B4L5Y983;iShares;20;100;2000\n12/03/2026;Venta;IE00B4L5Y983;iShares;25;104,92;2623\n")));
    const todos = llamar(c, "get_overview").avisos.join("\n");
    expect(todos).toMatch(/las 5 que faltan se cuentan como aportación no en efectivo de 524,60 €/);
  });

  // las cabeceras en inglés no deciden: los brókers europeos (eToro, Lightyear, Trading 212…) las usan y escriben día/mes
  it("fechas ambiguas: también con cabeceras en inglés se leen día/mes y se avisa con un ejemplo", () => {
    const en = cartera(datos(csv("Date,Type,Symbol,Description,Quantity,Price,Currency,Amount\n03/02/2026,Deposit,,Cash,,,EUR,1000.00\n04/10/2026,Buy,IE00B4L5Y983,iShares,5,100.00,EUR,-500.00\n", "ibkr.csv")));
    expect(en.movs.map((m) => m.fecha)).toEqual(["2026-02-03", "2026-10-04"]);
    expect(avisos(en)).toMatch(/fechas de la hoja son ambiguas.*Se leen como día\/mes\/año: «03\/02\/2026» es el 3 de febrero \(al revés sería el 2 de marzo\)/);
    const es = cartera(datos(csv("Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Importe\n03/02/2026;Ingreso;;;;;1000\n04/10/2026;Compra;IE00B4L5Y983;iShares;5;100;500\n")));
    expect(es.movs.map((m) => m.fecha)).toEqual(["2026-02-03", "2026-10-04"]);
    expect(avisos(es)).toMatch(/Se leen como día\/mes\/año: «03\/02\/2026» es el 3 de febrero/);
  });
});

describe("avisos que se repiten mientras siguen los datos", () => {
  it("el ISIN con el dígito de control mal se guarda con la captura y sale en get_overview y get_positions", async () => {
    await ejecutarV2(ctx, "load_positions", {
      cuenta: "MyInvestor",
      fecha: "2026-11-30",
      posiciones: [{ isin: "IE00B4L5Y984", nombre: "iShares Core MSCI World", participaciones: 10, valor_eur: 1100 }],
      efectivo_eur: 250,
    });
    for (const t of ["get_overview", "get_positions"]) expect(ejecutar(ctx.cartera(), t, {}).avisos.join("\n")).toMatch(/Captura de MyInvestor del 2026-11-30: .*IE00B4L5Y984/);
    const reabierto = await EspacioCarpeta.abrir(join(dir, "datos"), RAIZ);
    expect(ejecutar(reabierto.cartera(), "get_overview", {}).avisos.join("\n")).toMatch(/IE00B4L5Y984/);
  });

  it("tras load_example, get_overview sigue diciendo que es la cartera de ejemplo hasta clear_data", async () => {
    const r = (await ejecutarV2(ctx, "load_example", {})) as any;
    expect(r.avisos.filter((a: string) => a.startsWith("Es la cartera de ejemplo"))).toHaveLength(1);
    expect(ejecutar(ctx.cartera(), "get_overview", {}).avisos.join("\n")).toMatch(/Es la cartera de ejemplo/);
    await ejecutarV2(ctx, "clear_data", { confirmar: true });
    expect(ejecutar(ctx.cartera(), "get_overview", {}).avisos.join("\n")).not.toMatch(/Es la cartera de ejemplo/);
  });
});
