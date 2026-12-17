// Ficheros de brókers reales que se cargaban mal: splits, planes de ahorro, otra divisa, varias hojas, Degiro, retenciones, ISIN mal.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as XLSX from "xlsx";
import { cargarCarpeta, leerExcel, leerPdf } from "../src/carga-node.js";
import { isinValido } from "../src/core/movimientos.js";
import { EspacioCarpeta } from "../src/espacio-node.js";
import { ejecutarV2, type Contexto } from "../src/tools-v2.js";
import { Precios } from "../src/precios/index.js";
import { cartera, llamar } from "./ayuda.js";
import type { Datos } from "../src/core/types.js";

const csv = (texto: string, fichero = "movs.csv") => leerExcel(Buffer.from(texto, "utf8"), fichero);
const datos = (...ls: ReturnType<typeof csv>[]): Datos => ({
  movimientos: ls[0].movimientos,
  ...(ls.length > 1 ? { otrosMovimientos: ls.slice(1).map((l) => l.movimientos) } : {}),
  cuenta: null,
  documentos: [],
});
const avisos = (c: ReturnType<typeof cartera>) => c.avisosCarga.join("\n");
const pos = (c: ReturnType<typeof cartera>) => llamar(c, "get_positions").datos;

describe("splits y contrasplits", () => {
  it("un desdoblamiento 4x1 multiplica las participaciones y no cambia el coste", () => {
    const c = cartera(
      datos(
        csv(`Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Importe
01/02/2026;Ingreso;;;;;6.000,00
02/02/2026;Compra;DE0007164600;SAP SE;10;400,00;4.000,00
01/06/2026;Desdoblamiento 4x1;DE0007164600;SAP SE;30;;0,00
10/07/2026;Compra;DE0007164600;SAP SE;10;105,00;1.050,00`),
      ),
    );
    const p = pos(c);
    expect(p.posiciones[0]).toMatchObject({ participaciones: 50, coste_fifo_eur: 5050, valor_eur: 5250, plusvalia_latente_eur: 200 });
    expect(p.efectivo_eur).toBe(950);
    expect(avisos(c)).toMatch(/Fila 4: «Desdoblamiento 4x1».*las 10 participaciones que había pasan a 40 y el coste no cambia/);
  });

  it("un contrasplit sin proporción en el texto la saca de las participaciones que quedan", () => {
    const c = cartera(
      datos(
        csv(`Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Importe
01/02/2026;Ingreso;;;;;2.000,00
02/02/2026;Compra;US0378331005;Apple;100;10,00;1.000,00
01/06/2026;Reverse split;US0378331005;Apple;10;;0,00`),
      ),
    );
    expect(pos(c).posiciones[0]).toMatchObject({ participaciones: 10, coste_fifo_eur: 1000, precio: 100 });
    expect(avisos(c)).toMatch(/contrasplit \(participaciones que quedan/);
  });

  it("un tipo desconocido que mueve participaciones avisa de que las del producto pueden estar mal", () => {
    const c = cartera(
      datos(
        csv(`Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Importe
01/02/2026;Ingreso;;;;;2.000,00
02/02/2026;Compra;US0378331005;Apple;10;100,00;1.000,00
01/06/2026;Canje;US0378331005;Apple;5;;0,00`),
      ),
    );
    expect(avisos(c)).toMatch(/las de Apple \(US0378331005\) pueden estar mal: no te fíes de su valor ni de su rentabilidad/);
  });

  const enDosFilas = (a: string, b: string) => `Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Importe
01/02/2026;Ingreso;;;;;6.000,00
02/02/2026;Compra;DE0007164600;SAP SE;10;400,00;4.000,00
01/06/2026;Split;DE0007164600;SAP SE;${a};;0,00
01/06/2026;Split;DE0007164600;SAP SE;${b};;0,00`;
  it.each([
    ["−10 y luego +40", "-10", "40"],
    ["+40 y luego −10", "40", "-10"],
  ])("un split en dos filas (%s) es uno solo, de 40 nuevas por 10 viejas", (_, a, b) => {
    const c = cartera(datos(csv(enDosFilas(a, b))));
    expect(pos(c).posiciones[0]).toMatchObject({ participaciones: 40, coste_fifo_eur: 4000, precio: 100 });
    expect(avisos(c)).toMatch(/Filas 4 y 5: «Split» de SAP SE \(DE0007164600\): desdoblamiento \(una fila quita las 10 participaciones viejas y otra pone 40 nuevas\); las 10 participaciones que había pasan a 40/);
    expect(avisos(c)).not.toMatch(/no se sabe la proporción/);
  });

  it("un contrasplit en dos filas (−100 y +10) deja 10", () => {
    const c = cartera(datos(csv(enDosFilas("-100", "10").replace(";10;400,00;4.000,00", ";100;40,00;4.000,00"))));
    expect(pos(c).posiciones[0]).toMatchObject({ participaciones: 10, coste_fifo_eur: 4000, precio: 400 });
    expect(avisos(c)).toMatch(/Filas 4 y 5: «Split».*contrasplit.*las 100 participaciones que había pasan a 10/);
  });

  it("con la hoja de lo más reciente a lo más antiguo, los splits se aplican en orden de fechas", () => {
    const c = cartera(
      datos(
        csv(`Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Importe
01/09/2026;Split;DE0007164600;SAP SE;40;;0,00
01/06/2026;Split;DE0007164600;SAP SE;10;;0,00
02/02/2026;Compra;DE0007164600;SAP SE;10;400,00;4.000,00
01/02/2026;Ingreso;;;;;6.000,00`),
      ),
    );
    // 10 → 20 (se añaden 10) → 60 (se añaden 40)
    expect(pos(c).posiciones[0]).toMatchObject({ participaciones: 60, coste_fifo_eur: 4000 });
    const a = avisos(c);
    expect(a).toMatch(/Fila 3: «Split».*las 10 participaciones que había pasan a 20/);
    expect(a).toMatch(/Fila 2: «Split».*las 20 participaciones que había pasan a 60/);
    expect(a.indexOf("Fila 3: «Split»")).toBeLessThan(a.indexOf("Fila 2: «Split»"));
  });
});

describe("planes de ahorro, repartos e intereses", () => {
  it("Savings plan es una compra; Distribution, un dividendo; Interest, un rendimiento", () => {
    const c = cartera(
      datos(
        csv(`date;time;status;reference;description;assetType;type;isin;shares;price;amount;fee;tax;currency
2026-02-02;10:00:00;Executed;R1;;Cash;Deposit;;;;1000,00;0,00;0,00;EUR
2026-02-03;10:00:00;Executed;R2;iShares Core MSCI World;Security;Savings plan;IE00B4L5Y983;4,000000;100,00;-400,00;0,00;0,00;EUR
2026-03-03;10:00:00;Executed;R3;iShares Core MSCI World;Security;Savings plan;IE00B4L5Y983;3,960396;101,00;-400,00;0,00;0,00;EUR
2026-06-15;10:00:00;Executed;R5;iShares Core MSCI World;Security;Distribution;IE00B4L5Y983;;;2,50;0,00;0,66;EUR
2026-06-30;10:00:00;Executed;R6;;Cash;Interest;;;;1,20;0,00;0,00;EUR`),
      ),
    );
    const p = pos(c);
    expect(p.posiciones[0]).toMatchObject({ producto: "iShares Core MSCI World", participaciones: 7.960396, coste_fifo_eur: 800 });
    expect(p.efectivo_eur).toBe(203.04); // 1000 − 800 + 2,50 − 0,66 + 1,20
    const t = llamar(c, "get_overview").datos.totales_desde_el_inicio;
    expect(t).toMatchObject({ aportaciones_eur: 1000, dividendos_eur: 3.7, retenciones_eur: 0.66 });
  });

  it("reconoce Sparplan, Plan de inversión, Ausschüttung y Zinsen", () => {
    const c = cartera(
      datos(
        csv(`Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Importe
01/02/2026;Ingreso;;;;;1.000,00
02/02/2026;Sparplan;IE00B4L5Y983;iShares;1;100,00;100,00
03/02/2026;Plan de inversión;IE00B4L5Y983;iShares;1;100,00;100,00
04/02/2026;Ausschüttung;IE00B4L5Y983;iShares;;;1,00
05/02/2026;Zinsen;;;;;0,50`),
      ),
    );
    expect(pos(c).posiciones[0].participaciones).toBe(2);
    expect(llamar(c, "get_overview").datos.totales_desde_el_inicio).toMatchObject({ aportaciones_eur: 1000, dividendos_eur: 1.5 });
  });
});

describe("otra divisa", () => {
  const ibkr = `Date,Type,Symbol,Description,Quantity,Price,Currency,Amount,FX Rate,Commission
03/02/2026,Deposit,,Cash deposit,,,EUR,10000.00,1,
03/03/2026,Buy,US5949181045,Microsoft Corp,10,400.00,USD,-4000.00,0.92,-1.00
04/10/2026,Buy,US0378331005,Apple Inc,10,180.00,USD,-1800.00,0.92,-1.00
09/15/2026,Sell,US0378331005,Apple Inc,4,220.00,USD,880.00,0.90,-1.00`;

  it("con columna de tipo de cambio, pasa los movimientos a euros", () => {
    const c = cartera(datos(csv(ibkr)));
    const p = pos(c);
    expect(p.posiciones.map((x: any) => [x.isin, x.participaciones, x.coste_fifo_eur])).toEqual([
      ["US5949181045", 10, 3680.92], // 4000 × 0,92 + 1 × 0,92
      ["US0378331005", 6, 994.15], // (1800 × 0,92 + 0,92) × 6/10
    ]);
    // 10000 − 3680,92 − 1656,92 + (792 − 0,90)
    expect(p.efectivo_eur).toBe(5453.26);
    expect(avisos(c)).toMatch(/se pasan a euros con el tipo de cambio de la columna «FX Rate».*1 USD = 0,92 €/);
  });

  it("un tipo de cambio dado al revés (1 € = x USD) se entiende igual", () => {
    const c = cartera(datos(csv(ibkr.replace(/,0\.92,/g, ",1.086957,").replace(/,0\.90,/g, ",1.111111,"))));
    expect(pos(c).efectivo_eur).toBeCloseTo(5453.26, 1);
    expect(avisos(c)).not.toMatch(/no se ha podido comprobar el sentido/);
  });

  it("con una divisa sin cambio de referencia, avisa de que no ha podido comprobar el sentido del tipo de cambio", () => {
    const c = cartera(
      datos(
        csv(`Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Divisa;Importe;Tipo de cambio
01/02/2026;Ingreso;;;;;EUR;6.000,00;
02/02/2026;Compra;IL0010824113;Check Point;10;400,00;ILS;4.000,00;0,25`),
      ),
    );
    expect(pos(c).posiciones[0].coste_fifo_eur).toBe(1000); // 4.000 ILS × 0,25
    expect(avisos(c)).toMatch(/Filas 3: en ILS, una divisa sin cambio de referencia, así que no se ha podido comprobar el sentido del tipo de cambio: se toma como euros por 1 ILS \(1 ILS = 0,25 €\)/);
  });

  it("con el importe en euros de la fila, usa ese importe", () => {
    const c = cartera(
      datos(
        csv(`Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Divisa;Importe;Contravalor EUR
01/02/2026;Ingreso;;;;;EUR;1.000,00;1.000,00
02/02/2026;Compra;US0378331005;Apple;2;200,00;USD;400,00;370,00`),
      ),
    );
    expect(pos(c).posiciones[0]).toMatchObject({ coste_fifo_eur: 370, precio: 185 });
  });

  it("sin tipo de cambio avisa fuerte de que la valoración está incompleta", () => {
    const c = cartera(
      datos(
        csv(`Date,Type,Symbol,Description,Quantity,Price,Currency,Amount
03/02/2026,Deposit,,Cash deposit,,,EUR,10000.00
03/03/2026,Buy,US5949181045,Microsoft Corp,10,400.00,USD,-4000.00`),
      ),
    );
    expect(llamar(c, "get_positions").avisos.join(" ")).toMatch(/ATENCIÓN, valoración incompleta.*no los des como el total de la cartera/);
  });
});

describe("Excel con varias hojas de movimientos", () => {
  const libro = (hojas: [string, unknown[][]][]) => {
    const wb = XLSX.utils.book_new();
    for (const [n, filas] of hojas) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filas), n);
    return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  };
  const CAB = ["Fecha", "Tipo", "ISIN", "Producto", "Participaciones", "Precio", "Importe"];

  it("lee todas las hojas con las mismas columnas como una sola cuenta", () => {
    const buf = libro([
      ["2025", [CAB, ["2025-01-02", "Ingreso", "", "", "", "", 5000], ["2025-01-03", "Compra", "IE00B4L5Y983", "iShares", 10, 100, 1000]]],
      ["2026", [CAB, ["2026-01-02", "Ingreso", "", "", "", "", 4000], ["2026-03-01", "Venta", "IE00B4L5Y983", "iShares", 5, 120, 600]]],
    ]);
    const c = cartera({ ...leerExcel(buf, "anual.xlsx"), documentos: [] });
    const p = pos(c);
    expect(p.totales.patrimonio_eur).toBe(9200); // efectivo 9000 − 1000 + 600 y 5 participaciones a 120 (último precio)
    expect(p.posiciones[0].participaciones).toBe(5);
    expect(avisos(c)).toMatch(/«2026» se lee con «2025» como la misma cuenta; sus filas se citan como 1\.000\.000 \+ su fila/);
  });

  it("avisa de una hoja de movimientos con otras columnas que no se lee", () => {
    const buf = libro([
      ["Fondos", [CAB, ["2026-01-02", "Ingreso", "", "", "", "", 5000]]],
      ["Acciones", [["Fecha", "Tipo", "ISIN", "Importe", "Comisión"], ["2026-01-03", "Compra", "US0378331005", 100, 1]]],
    ]);
    const c = cartera({ ...leerExcel(buf, "dos.xlsx"), documentos: [] });
    expect(avisos(c)).toMatch(/La hoja «Acciones» también parece de movimientos.*NO se lee/);
  });

  const ingreso = ["2026-01-02", "Ingreso", "", "", "", "", 5000];
  const enero = ["2026-01-03", "Compra", "IE00BYX5NX33", "Fidelity MSCI World", 100, 10, 1000];
  const marzo = ["2026-03-03", "Compra", "IE00BYX5NX33", "Fidelity MSCI World", 100, 11, 1100];

  it("una hoja contenida entera en otra (todo el año y aparte marzo) no se lee: no cuenta dos veces", () => {
    const buf = libro([
      ["Movimientos", [CAB, ingreso, enero, marzo]],
      ["Marzo", [CAB, marzo]],
    ]);
    const c = cartera({ ...leerExcel(buf, "libro.xlsx"), documentos: [] });
    expect(pos(c).posiciones[0]).toMatchObject({ participaciones: 200, coste_fifo_eur: 2100 });
    expect(pos(c).efectivo_eur).toBe(2900);
    expect(avisos(c)).toMatch(/La hoja «Marzo» repite filas que ya están en «Movimientos» \(su única fila: misma fecha, tipo, ISIN, participaciones e importe\) y no se lee/);
    expect(avisos(c)).not.toMatch(/«Marzo» se lee con «Movimientos»/);
  });

  it("de una hoja que repite parte de otra solo se leen las filas nuevas, y se dice cuáles se han quitado", () => {
    const abril = ["2026-04-03", "Compra", "IE00BYX5NX33", "Fidelity MSCI World", 100, 12, 1200];
    const buf = libro([
      ["Movimientos", [CAB, ingreso, enero, marzo]],
      ["Marzo-abril", [CAB, marzo, abril]],
    ]);
    const c = cartera({ ...leerExcel(buf, "libro.xlsx"), documentos: [] });
    expect(pos(c).posiciones[0]).toMatchObject({ participaciones: 300, coste_fifo_eur: 3300 });
    expect(avisos(c)).toMatch(/«Marzo-abril» se lee con «Movimientos» como la misma cuenta/);
    expect(avisos(c)).toMatch(/De la hoja «Marzo-abril» se ha quitado 1 fila que repetía una de «Movimientos» \(misma fecha, tipo, ISIN, participaciones e importe\), para no contarla dos veces: su fila 2\./);
  });

  it("dentro de una misma hoja no se quita nada, y de otra hoja solo tantas repetidas como había", () => {
    const buf = libro([
      ["2026", [CAB, ingreso, marzo, marzo]],
      ["Copia", [CAB, marzo, marzo, marzo]],
    ]);
    const c = cartera({ ...leerExcel(buf, "libro.xlsx"), documentos: [] });
    // dos compras iguales el mismo día en «2026»; «Copia» tiene una más
    expect(pos(c).posiciones[0]).toMatchObject({ participaciones: 300, coste_fifo_eur: 3300 });
    expect(avisos(c)).toMatch(/De la hoja «Copia» se han quitado 2 filas que repetían una de «2026».*sus filas 2, 3\./);
  });
});

describe("Degiro: Estado de cuenta (Account.csv) y Transacciones", () => {
  const cuentaEs = `Fecha,Hora,Fecha valor,Producto,ISIN,Descripción,Tipo,Variación,,Saldo,,ID Orden
20-06-2026,12:00,20-06-2026,,,Comisión de conectividad con el mercado 2026 (Euronext Amsterdam - EAM),,EUR,"-2,50",EUR,"1003,75",
16-06-2026,08:10,15-06-2026,VANGUARD FTSE ALL-WORLD UCITS ETF,IE00B3RBWM25,Retención del dividendo,,EUR,"-0,75",EUR,"1006,25",
16-06-2026,08:10,15-06-2026,VANGUARD FTSE ALL-WORLD UCITS ETF,IE00B3RBWM25,Dividendo,,EUR,"5,00",EUR,"1007,00",
10-03-2026,09:05,10-03-2026,VANGUARD FTSE ALL-WORLD UCITS ETF,IE00B3RBWM25,"Costes de transacción y/o externos de DEGIRO",,EUR,"-1,00",EUR,"1002,00",o-2
10-03-2026,09:05,10-03-2026,VANGUARD FTSE ALL-WORLD UCITS ETF,IE00B3RBWM25,"Compra 10 VANGUARD FTSE ALL-WORLD UCITS ETF@100 EUR (IE00B3RBWM25)",,EUR,"-1000,00",EUR,"1003,00",o-2
05-02-2026,09:05,05-02-2026,VANGUARD FTSE ALL-WORLD UCITS ETF,IE00B3RBWM25,"Costes de transacción y/o externos de DEGIRO",,EUR,"-1,00",EUR,"2003,00",o-1
05-02-2026,09:05,05-02-2026,VANGUARD FTSE ALL-WORLD UCITS ETF,IE00B3RBWM25,"Compra 20 VANGUARD FTSE ALL-WORLD UCITS ETF@99,8 EUR (IE00B3RBWM25)",,EUR,"-1996,00",EUR,"2004,00",o-1
03-02-2026,10:00,03-02-2026,,,Transferir desde su Cuenta de Efectivo en flatexDEGIRO Bank: 4000 EUR,,EUR,"4000,00",EUR,"4000,00",
02-02-2026,10:00,02-02-2026,,,Ingreso,,EUR,"4000,00",EUR,"0,00",`;
  const cuentaEn = `Date,Time,Value date,Product,ISIN,Description,FX,Change,,Balance,,Order Id
16-06-2026,08:10,15-06-2026,VANGUARD FTSE ALL-WORLD,IE00B3RBWM25,Dividend Tax,,EUR,-0.75,EUR,1004.25,
16-06-2026,08:10,15-06-2026,VANGUARD FTSE ALL-WORLD,IE00B3RBWM25,Dividend,,EUR,5.00,EUR,1005.00,
10-03-2026,09:05,10-03-2026,VANGUARD FTSE ALL-WORLD,IE00B3RBWM25,DEGIRO Transaction and/or third party fees,,EUR,-1.00,EUR,1000.00,o-2
10-03-2026,09:05,10-03-2026,VANGUARD FTSE ALL-WORLD,IE00B3RBWM25,Buy 10 VANGUARD FTSE ALL-WORLD@100 EUR (IE00B3RBWM25),,EUR,-1000.00,EUR,1001.00,o-2
03-03-2026,10:00,03-03-2026,,,Withdrawal,,EUR,-999.00,EUR,2001.00,
02-02-2026,10:00,02-02-2026,,,Deposit,,EUR,3000.00,EUR,3000.00,`;
  const trans = `Fecha,Hora,Producto,ISIN,Bolsa de referencia,Centro de ejecución,Número,Precio,,Valor local,,Valor EUR,Tipo de cambio,Comisión AutoFX,Costes de transacción y/o externos EUR,Total EUR,ID Orden
10-03-2026,09:05,VANGUARD FTSE ALL-WORLD UCITS ETF,IE00B3RBWM25,EAM,XAMS,10,"100,0000",EUR,"-1000,00",EUR,"-1000,00",,"0,00","-1,00","-1001,00",o-2
05-02-2026,09:05,VANGUARD FTSE ALL-WORLD UCITS ETF,IE00B3RBWM25,EAM,XAMS,20,"99,8000",EUR,"-1996,00",EUR,"-1996,00",,"0,00","-1,00","-1997,00",o-1`;
  // 4000 − 1997 − 1001 + 5 − 0,75 − 2,50
  const efectivo = 1003.75;

  it("el Estado de cuenta solo da ingresos, compras, dividendos, retenciones y costes", () => {
    const c = cartera(datos(csv(cuentaEs, "Account.csv")));
    const p = pos(c);
    expect(p.posiciones[0]).toMatchObject({ isin: "IE00B3RBWM25", participaciones: 30 });
    expect(p.efectivo_eur).toBe(efectivo);
    expect(llamar(c, "get_overview").datos.totales_desde_el_inicio).toMatchObject({ aportaciones_eur: 4000, dividendos_eur: 5, retenciones_eur: 0.75, comisiones_eur: 4.5 });
    expect(avisos(c)).toMatch(/1 filas son cambios de divisa o traspasos internos/);
  });

  it("también en inglés, con retiradas", () => {
    const c = cartera(datos(csv(cuentaEn, "Account.csv")));
    const p = pos(c);
    expect(p.posiciones[0].participaciones).toBe(10);
    expect(p.efectivo_eur).toBe(1004.25); // 3000 − 999 − 1000 − 1 + 5 − 0,75
    expect(llamar(c, "get_overview").datos.totales_desde_el_inicio).toMatchObject({ aportaciones_eur: 3000, retiradas_eur: 999 });
  });

  it("con Transacciones a la vez, se juntan sin contar dos veces las compras ni sus costes", () => {
    const c = cartera(datos(csv(cuentaEs, "Account.csv"), csv(trans, "Transactions.csv")));
    const p = pos(c);
    expect(p.posiciones[0]).toMatchObject({ participaciones: 30, coste_fifo_eur: 2998 });
    expect(p.efectivo_eur).toBe(efectivo);
    expect(c.nombresDeCuenta()).toEqual(["Transactions.csv"]);
    const t = llamar(c, "get_overview").datos.totales_desde_el_inicio;
    expect(t).toMatchObject({ aportaciones_eur: 4000, comisiones_eur: 4.5, dividendos_eur: 5 });
    expect(avisos(c)).toMatch(/4 filas de compras, ventas o sus costes de transacción se omiten porque ya están en el fichero de transacciones/);
  });
});

describe("retenciones, ISIN y nombres", () => {
  it("dos columnas de retención se suman y la de origen se da aparte", () => {
    const c = cartera(
      datos(
        csv(`Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Importe;Retención en origen;Retención IRPF
01/02/2026;Ingreso;;;;;1.000,00;;
02/02/2026;Compra;US0378331005;Apple Inc;2;200,00;400,00;;
15/05/2026;Dividendo;US0378331005;Apple Inc;;;10,00;1,50;1,62`),
      ),
    );
    expect(pos(c).efectivo_eur).toBe(606.88); // 1000 − 400 + 10 − 1,50 − 1,62
    expect(avisos(c)).toMatch(/La retención en origen \(columna «Retención en origen»\) suma 1,5 € \(filas 4\).*doble imposición/);
  });

  it("comprueba el dígito de control del ISIN", () => {
    expect(isinValido("IE00B4L5Y983")).toBe(true);
    expect(isinValido("US0378331005")).toBe(true);
    expect(isinValido("IE00B4L5Y984")).toBe(false);
    const c = cartera(
      datos(
        csv(`Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Importe
01/02/2026;Ingreso;;;;;1.000,00
02/02/2026;Compra;IE00B4L5Y984;iShares;1;100,00;100,00`),
      ),
    );
    expect(avisos(c)).toMatch(/El ISIN «IE00B4L5Y984» \(iShares\) no es válido.*corrija/);
  });

  it("la columna «Valor» es el nombre del producto", () => {
    const c = cartera(
      datos(
        csv(`Fecha;Tipo;ISIN;Valor;Títulos;Precio;Importe
01/02/2026;Ingreso;;;;;1.000,00
02/02/2026;Compra;IE00B4L5Y983;iShares Core MSCI World;1;100,00;100,00`),
      ),
    );
    expect(pos(c).posiciones[0].producto).toBe("iShares Core MSCI World");
  });

  it("una venta sin compra previa avisa de que puede faltar historia o ser un corto", () => {
    const c = cartera(
      datos(
        csv(`Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Importe
01/02/2026;Venta;IE00B4L5Y983;iShares;1;100,00;100,00`),
      ),
    );
    expect(avisos(c)).toMatch(/Puede faltar historia .* o ser una venta en corto/);
  });
});

describe("errores de carga claros", () => {
  let dir: string;
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "carga-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("dicen el fichero y el motivo", async () => {
    expect(() => leerExcel(Buffer.alloc(0), "vacio.csv")).toThrow(/^vacio\.csv: está vacío/);
    expect(() => csv("Fecha;Tipo;ISIN;Importe\n", "cabecera.csv")).toThrow(/^cabecera\.csv: solo tiene la cabecera/);
    expect(() => csv("hola;adiós\n1;2\n", "raro.csv")).toThrow(/^raro\.csv: no tiene cabeceras de movimientos/);
    await expect(leerPdf(Buffer.from("no soy un pdf"), "roto.pdf")).rejects.toThrow(/^roto\.pdf: el PDF está dañado/);
  });

  it("con una carpeta de datos, un fichero ilegible sale como aviso y no tumba lo demás", async () => {
    writeFileSync(join(dir, "a.csv"), "Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Importe\n01/02/2026;Ingreso;;;;;1.000,00\n");
    writeFileSync(join(dir, "b.csv"), "");
    writeFileSync(join(dir, "c.pdf"), "roto");
    const c = cartera(await cargarCarpeta(dir));
    const o = llamar(c, "get_overview");
    expect(o.datos.patrimonio_a_fecha_corte_eur).toBe(1000);
    expect(o.avisos.join("\n")).toMatch(/No se ha podido leer b\.csv: está vacío/);
    expect(o.avisos.join("\n")).toMatch(/No se ha podido leer c\.pdf: el PDF está dañado/);
  });
});

describe("carpeta de trabajo: capturas, ejemplo y borrado", () => {
  const RAIZ = resolve(".");
  let dir: string;
  let ctx: Contexto;
  const hoy = "2026-12-17";
  // la red falsa da un precio de 100 € para cualquier producto en Morningstar
  const conPrecio = (precio: number) =>
    new Precios({
      ahora: () => new Date(`${hoy}T12:00:00Z`),
      fetch: async (u: any) => {
        const url = String(u);
        if (url.includes("screener")) return new Response(JSON.stringify({ rows: [{ SecId: "X", Name: "Fondo", Isin: "IE00B4L5Y983", Universe: "FO" }] }));
        if (url.includes("timeseries_price")) return new Response(JSON.stringify({ TimeSeries: { Security: [{ HistoryDetail: [{ EndDate: "2026-11-27", Value: String(precio) }] }] } }));
        return new Response("", { status: 404 });
      },
    } as any);
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "espacio-carga-"));
    mkdirSync(join(dir, "fuera"));
    const espacio = await EspacioCarpeta.abrir(join(dir, "datos"), RAIZ);
    ctx = { cartera: () => espacio.cartera(), precios: conPrecio(100), espacio } as any;
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const captura = (extra: object = {}) => ({
    cuenta: "Banco",
    fecha: "2026-11-30",
    posiciones: [{ isin: "IE00B4L5Y983", nombre: "iShares Core MSCI World", participaciones: 100, valor_eur: 1000 }],
    ...extra,
  });

  it("unas participaciones que no cuadran por más de un 50 % repiten el aviso mientras la captura siga guardada", async () => {
    const r = await ejecutarV2(ctx, "load_positions", captura());
    expect(r.avisos.join(" ")).toMatch(/valen 10\.000,00 €, y la captura dice 1\.000,00 €/);
    const p = llamar(ctx.cartera(), "get_positions");
    expect(p.avisos.join(" ")).toMatch(/Captura de Banco del 2026-11-30: .*valen 10\.000,00 €/);
  });

  it("una captura con fecha futura es un error y un ISIN mal, un aviso", async () => {
    await expect(ejecutarV2(ctx, "load_positions", captura({ fecha: "2027-01-10" }))).rejects.toThrow(/posterior a hoy/);
    const r = await ejecutarV2(ctx, "load_positions", captura({ posiciones: [{ isin: "IE00B4L5Y984", participaciones: 10, valor_eur: 1000 }] }));
    expect(r.avisos.join(" ")).toMatch(/El ISIN «IE00B4L5Y984» no es válido/);
  });

  it("por nombre: distingue que la búsqueda no responda de no encontrarlo, y mira antes el catálogo", async () => {
    ctx.precios = new Precios({ fetch: async () => { throw new Error("sin conexión"); } } as any);
    await expect(ejecutarV2(ctx, "load_positions", captura({ posiciones: [{ nombre: "Producto que no está en el catálogo", valor_eur: 1000, participaciones: 1 }] }))).rejects.toThrow(/no responde.*No es que no exista/);
    const r = await ejecutarV2(ctx, "load_positions", captura({ posiciones: [{ nombre: "Vanguard U.S. 500 Stock Index", valor_eur: 1000, participaciones: 1 }] }));
    expect((r.datos as any).posiciones[0].isin).toBe("IE0032620787"); // Vanguard U.S. 500 Stock Index Fund - Investor EUR Acc, del catálogo
  });

  it("load_files con el ejemplo puesto avisa de que lo quita, y clear_data dice qué borraría", async () => {
    await ejecutarV2(ctx, "load_example", {});
    const f = join(dir, "fuera", "movs.csv");
    writeFileSync(f, "Fecha;Tipo;ISIN;Producto;Participaciones;Precio;Importe\n01/02/2026;Ingreso;;;;;1.000,00\n");
    const r = await ejecutarV2(ctx, "load_files", { rutas: [f] });
    expect(r.avisos[0]).toMatch(/Estaba puesta la cartera de ejemplo: se ha quitado/);
    const q = await ejecutarV2(ctx, "clear_data", { confirmar: false });
    expect((q.datos as any).se_borraria).toMatch(/Se borrarían de .*movs\.csv/);
    expect(ctx.cartera().movs).toHaveLength(1);
  });
});
