// Lo que falló con ficheros de bancos de verdad: hojas que no empiezan en la fila 1, extractos de solo efectivo y el CSV de Trade Republic.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as XLSX from "xlsx";
import { leerExcel as leer } from "../src/carga-node.js";
import { EspacioCarpeta } from "../src/espacio-node.js";
import { ejecutarV2, type Contexto } from "../src/tools-v2.js";
import { ejecutar } from "../src/tools.js";
import { Precios } from "../src/precios/index.js";
import { CAB, cartera, datosReto } from "./ayuda.js";
import { Biblioteca, clasificar, fechaPortada } from "../src/core/documentos.js";

const RAIZ = resolve(".");
const PDF = join(RAIZ, "data", "reto", "Informes de estrategia", "04_Orvenza_Comite_Inversiones_18nov2026.pdf");
const sinRed = new Precios({ fetch: async () => new Response("", { status: 404 }) });
let dir: string;
let ctx: Contexto & { espacio: EspacioCarpeta };

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "carga-"));
  const espacio = await EspacioCarpeta.abrir(join(dir, "datos"), RAIZ);
  ctx = { cartera: () => espacio.cartera(), precios: sinRed, espacio };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// con los documentos vacíos, como los datos de una carpeta
const leerExcel = (buf: Buffer, f: string) => ({ ...leer(buf, f), documentos: [] });

const libro = (filas: unknown[][], origen?: string) => {
  const wb = XLSX.utils.book_new();
  const ws = origen ? XLSX.utils.sheet_add_aoa(XLSX.utils.aoa_to_sheet([]), filas, { origin: origen }) : XLSX.utils.aoa_to_sheet(filas);
  if (origen) {
    // como los bancos: el rango de la hoja empieza donde empiezan los datos
    const r = XLSX.utils.decode_range(ws["!ref"]!);
    r.s.r = XLSX.utils.decode_cell(origen).r;
    ws["!ref"] = XLSX.utils.encode_range(r);
  }
  XLSX.utils.book_append_sheet(wb, ws, "Movimientos");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
};

describe("hoja que no empieza en la fila 1", () => {
  it("la cabecera se encuentra aunque el rango de la hoja empiece más abajo", () => {
    const filas = [["Movimientos"], ["Titular", "Cliente de prueba"], ["Saldo", 100], [], CAB, ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 100, 0, 0]];
    const buf = libro(filas, "A4");
    const ws = XLSX.read(buf, { type: "buffer" }).Sheets.Movimientos;
    expect(XLSX.utils.decode_range(ws["!ref"]!).s.r).toBe(3); // si no, la prueba no prueba nada
    const d = leerExcel(buf, "x.xlsx");
    expect(d.movimientos.filaCabecera).toBe(8);
    const c = cartera(d);
    expect(c.movs).toHaveLength(1);
    expect(c.movs[0]).toMatchObject({ tipo: "Ingreso", importe: 100, fila: 9 });
  });
});

describe("extracto de solo efectivo", () => {
  // la forma del Excel de movimientos de una cartera automatizada: el fondo va en «Movimiento» y no hay ISIN ni participaciones
  const extracto = () =>
    libro(
      [
        ["Movimientos"],
        ["Fecha Operación", "Fecha Valor", "Movimiento", "", "Importe", "Saldo"],
        ["15/09/2026", "15/09/2026", "Aportacion a mi cartera", "", 250, 250],
        ["16/09/2026", "16/09/2026", "VANGUARD US 500 STOCK INDEX I", "", -100, 150],
        ["16/09/2026", "16/09/2026", "FIDELITY MSCI EUROPE INDEX P A", "", -50, 100],
        ["16/09/2026", "16/09/2026", "ISHARES EMERGING MARKETS INDEX", "", -40, 60],
      ],
      "A3",
    );

  it("da un error que dice qué es y qué hacer, con el nombre del fichero", () => {
    expect(() => cartera(leerExcel(extracto(), "Movimientos_MyInvestor.xlsx"))).toThrow(/^Movimientos_MyInvestor\.xlsx es un extracto de efectivo.*load_positions/);
  });

  it("load_files con él no cambia nada, y solo con los PDF sí carga", async () => {
    const x = join(dir, "Movimientos_MyInvestor.xlsx");
    writeFileSync(x, extracto());
    await expect(ejecutarV2(ctx, "load_files", { rutas: [x, PDF] })).rejects.toThrow(/extracto de efectivo/);
    expect(readdirSync(dir)).not.toContain("datos"); // nada copiado
    await ejecutarV2(ctx, "load_files", { rutas: [PDF] });
    const o = ejecutar(ctx.cartera(), "get_overview", {}) as any;
    expect(o.datos.movimientos).toBe(0);
    expect(o.datos.documentos).toHaveLength(1);
    expect(JSON.stringify(o)).toMatch(/load_positions/);
  });

  it("también con más aportaciones que fondos (un solo fondo con aportaciones mensuales)", () => {
    const buf = libro([
      ["Fecha Operación", "Movimiento", "Importe"],
      ["15/09/2026", "Aportacion a mi cartera", 250],
      ["15/10/2026", "Aportacion a mi cartera", 250],
      ["16/10/2026", "VANGUARD US 500 STOCK INDEX I", -400],
    ]);
    expect(() => cartera(leerExcel(buf, "x.xlsx"))).toThrow(/extracto de efectivo/);
  });

  it("una hoja de solo efectivo con tipos conocidos sigue valiendo", () => {
    const buf = libro([
      ["Fecha", "Movimiento", "Importe"],
      ["2026-01-01", "Ingreso", 100],
      ["2026-02-01", "Retirada", 30],
    ]);
    expect(cartera(leerExcel(buf, "x.xlsx")).movs).toHaveLength(2);
  });
});

describe("CSV de Trade Republic", () => {
  const CABECERA =
    '"datetime","date","account_type","category","type","asset_class","name","symbol","shares","price","amount","fee","tax","currency","original_amount","original_currency","fx_rate","description","transaction_id","counterparty_name","counterparty_iban","payment_reference","mcc_code"';
  const fila = (d: string, cat: string, tipo: string, clase: string, nombre: string, symbol: string, shares: string, precio: string, importe: string, fee: string, tax: string) =>
    [`${d}T10:00:00.000Z`, d, "DEFAULT", cat, tipo, clase, nombre, symbol, shares, precio, importe, fee, tax, "EUR", "", "", "", `${tipo} ${nombre}`, "id", "", "", "", ""].map((x) => `"${x}"`).join(",");
  const CSV = [
    CABECERA,
    fila("2026-08-25", "CASH", "TRANSFER_INSTANT_INBOUND", "", "Cliente de prueba", "", "", "", "100.000000", "", ""),
    fila("2026-08-26", "TRADING", "BUY", "STOCK", "Société Générale", "FR0000130809", "0.0034070000", "293.5500000000", "-1.00", "-1.00", ""),
    fila("2026-08-26", "TRADING", "BUY", "STOCK", "Tesla", "US88160R1014", "0.0271670000", "298.1000000000", "-8.10", "", ""),
    fila("2026-08-26", "CASH", "REFERRAL", "", "", "", "", "", "10.000000", "", "-1.90"),
    fila("2026-10-01", "CASH", "INTEREST_PAYMENT", "", "", "", "", "", "0.770000", "", "-0.15"),
  ].join("\n");

  it("se lee con sus tipos, comisiones, impuestos y acentos", () => {
    const d = leerExcel(Buffer.from("﻿" + CSV, "utf8"), "transactions.csv");
    expect(d.movimientos.formato).toBe("en");
    const c = cartera(d);
    expect(c.movs.map((m) => m.tipo)).toEqual(["Ingreso", "Compra", "Compra", "Dividendo", "Dividendo"]);
    const p = ejecutar(c, "get_positions", {}) as any;
    const part = Object.fromEntries(p.datos.posiciones.map((x: any) => [x.isin, x.participaciones]));
    expect(part).toEqual({ FR0000130809: 0.003407, US88160R1014: 0.027167 });
    expect(p.datos.posiciones.find((x: any) => x.isin === "FR0000130809").producto).toBe("Société Générale");
    // 100 − (1 + 1) − 8,10 + 10 − 1,90 + 0,77 − 0,15
    expect(p.datos.efectivo_eur).toBe(98.62);
    expect(c.avisosDatos.join(" ")).toMatch(/REFERRAL se ha contado como rendimiento/);
    const f = ejecutar(c, "get_cash_flows", {}) as any;
    expect(f.datos.totales.aportaciones_eur).toBe(100);
    expect(c.movs.reduce((s, m) => s + m.retencion, 0)).toBeCloseTo(2.05, 6);
  });

  it("un ticker en «symbol» no se toma por ISIN", () => {
    const csv = [CABECERA, fila("2026-08-25", "CASH", "TRANSFER_INSTANT_INBOUND", "", "", "", "", "", "50.00", "", ""), fila("2026-08-26", "TRADING", "BUY", "STOCK", "Tesla", "TSLA", "0.1", "100.0", "-10.00", "", "")].join("\n");
    const c = cartera(leerExcel(Buffer.from(csv, "utf8"), "t.csv"));
    expect(c.movs.find((m) => m.tipo === "Compra")!.isin).toBe("Tesla");
  });

  it("un CSV en Windows-1252 conserva los acentos", () => {
    const csv = "Fecha;Tipo;Importe\n2026-01-01;Aportación;100\n";
    const buf = Buffer.from([...csv].map((ch) => ch.charCodeAt(0))); // latin1, como Windows-1252 en estos caracteres
    expect(cartera(leerExcel(buf, "banco.csv")).movs.map((m) => m.tipo)).toEqual(["Ingreso"]);
  });

  it("un CSV con comas y números españoles entre comillas se lee por sus celdas", () => {
    const csv = 'Fecha,Tipo,ISIN,Producto,Participaciones,Precio,Importe\n2026-01-01,Aportación,,,,,"1.000,00"\n2026-01-02,Compra,IE00B4L5Y983,Fondo,"12,345","81,00","1.000,00"\n';
    const compra = cartera(leerExcel(Buffer.from(csv, "utf8"), "banco.csv")).movs.find((m) => m.tipo === "Compra")!;
    expect(compra.participaciones).toBeCloseTo(12.345, 6);
    expect(compra.importe).toBe(1000);
  });

  it("un CSV con punto y coma y un título con comas antes de la cabecera se lee en formato español", () => {
    const csv = "Movimientos, cuenta X, a 16/12/2026\nFecha;Tipo;ISIN;Producto;Participaciones;Importe\n2026-01-01;Aportación;;;;1.500\n";
    expect(cartera(leerExcel(Buffer.from(csv, "utf8"), "banco.csv")).movs[0].importe).toBe(1500);
  });

  it("una cuenta de efectivo con «renta» en un concepto no se toma por extracto de fondos", () => {
    const d = leerExcel(libro([["Fecha", "Movimiento", "Importe"], ["2026-01-01", "Ingreso", 100], ["2026-01-02", "Retirada", -20], ["2026-01-03", "Ingreso", 50], ["2026-01-04", "Pago renta alquiler", -30]]), "cuenta.xlsx");
    expect(cartera(d).movs.length).toBeGreaterThan(0);
  });

  it("load_files acepta el CSV", async () => {
    const x = join(dir, "transactions.csv");
    writeFileSync(x, CSV);
    await ejecutarV2(ctx, "load_files", { rutas: [x] });
    expect(ctx.cartera().movs).toHaveLength(5);
  });
});

describe("tipo de cada PDF", () => {
  const doc = (texto: string) => ({ fichero: "x.pdf", paginas: [texto] });
  it("un certificado, un extracto o la ficha de un fondo del cliente no son informes de estrategia", () => {
    expect(clasificar(doc("Certificado de posiciones. Titular: …"))).toBe("cliente");
    expect(clasificar(doc("Detalle del fondo. Valor liquidativo 7,21. Participaciones 60"))).toBe("cliente");
    expect(clasificar(doc("Extracto de cuenta. Fecha Concepto Importe Saldo"))).toBe("cliente");
    expect(clasificar(doc("Certificado de posiciones. Titular: … Santander Estrategia Moderada, participaciones 12"))).toBe("cliente");
    expect(clasificar(doc("Ficha del fondo. Estrategia de inversión. Valor liquidativo 7,21. Participaciones en circulación"))).toBe("cliente");
    expect(clasificar(doc("Informe mensual de mercados: el saldo comercial de EE. UU. empeora"))).toBe("estrategia");
    expect(clasificar(doc("Estrategia de inversión: perspectivas 2027"))).toBe("estrategia");
    expect(clasificar(doc("Comentario semanal de mercados"))).toBe("estrategia");
  });
  // ES91 2100 0418 4502 0005 1332 es el IBAN de ejemplo de la documentación (dígito de control válido)
  it("un extracto de cuenta con IBAN es del cliente, aunque solo diga «saldo»", () => {
    const extracto =
      "16 Dic 2026\nFecha Concepto Más datos Importe Saldo\nSin operaciones a extractar de los 2 últimos años\nSaldo disponible\nES91 2100 0418 4502 0005 1332\n+ 1.234,56 €";
    expect(clasificar(doc(extracto))).toBe("cliente");
    expect(fechaPortada(extracto)).toBe("2026-12-16");
    expect(clasificar(doc("Movimientos ES91 2100 0418 4502 0005 1332 2026"))).toBe("cliente");
    expect(clasificar(doc("Movimientos ES91\u00a02100\u00a00418\u00a04502\u00a00005\u00a01332"))).toBe("cliente");
    expect(clasificar(doc("Movimientos de la cuenta ES9121000418450200051332"))).toBe("cliente");
    expect(clasificar(doc("Movimientos ES91 2100 0418 4502 0005 1332Titular"))).toBe("cliente");
  });
  it("lo que parece un IBAN y no cumple el dígito de control no cuenta", () => {
    expect(clasificar(doc("Movimientos ES00 0000 0000 0000 0000 0000"))).toBe("estrategia");
    expect(clasificar(doc("Crecimiento del PIB\nUE27 2023 2024 2025 2026"))).toBe("estrategia");
    expect(clasificar(doc("Previsiones\nFY25 2024 2025 2026 2027"))).toBe("estrategia");
    expect(clasificar(doc("Saldo LU099618256312345"))).toBe("estrategia");
  });
  it("los ISIN de un informe de mercado no cuentan como IBAN", () => {
    expect(clasificar(doc("Estrategia: IE0032620787 LU0996182563 MSCI ACWI"))).toBe("estrategia");
    expect(clasificar(doc("Estrategia. LU0996182563 2024 2025 2026"))).toBe("estrategia");
  });
  it("fecha de portada: manda la primera, y el mes corto tiene que acabar ahí", () => {
    expect(fechaPortada("16 dic. 2026")).toBe("2026-12-16");
    expect(fechaPortada("Madrid, 16-dic-2026. Datos a 27/10/2026")).toBe("2026-12-16");
    expect(fechaPortada("Datos a 27/10/2026, informe del 18 de noviembre de 2026")).toBe("2026-10-27");
    expect(fechaPortada("16 mart 2026")).toBeNull();
  });
  it("los PDF del reto no cambian de tipo ni de fecha", async () => {
    const d = await datosReto();
    const b = new Biblioteca(d.documentos, d.manifiesto);
    // sacado con el código de antes de añadir el IBAN y el mes corto
    expect(Object.fromEntries(b.info.map((i) => [i.id, [i.clase, i.fecha]]))).toEqual({
      "Informe de la cartera": ["informe_cartera", "2026-10-27"],
      "01_Orvenza_Perspectivas_2027": ["estrategia", "2026-11-18"],
      "02_Orvenza_Coordenadas_noviembre_2026": ["estrategia", "2026-11-18"],
      "03_Orvenza_Nota_Renta_Fija_noviembre_2026": ["estrategia", "2026-11-18"],
      "04_Orvenza_Comite_Inversiones_18nov2026": ["estrategia", "2026-11-18"],
      "05_Orvenza_Pulso_Semanal_18nov2026": ["estrategia", "2026-11-18"],
      "06_Orvenza_Calendario_eventos_y_riesgos": ["estrategia", "2026-11-18"],
    });
  });
});

describe("Transacciones de Degiro", () => {
  const CSV_DEGIRO =
    'Fecha,Hora,Producto,ISIN,Bolsa de referencia,Centro de ejecución,Número,Precio,,Valor local,,Valor EUR,Tipo de cambio,Comisión AutoFX,Costes de transacción y/o externos EUR,Total EUR,ID Orden\n' +
    '02-06-2026,15:30,VANGUARD FTSE ALL-WORLD UCITS ETF,IE00BK5BQT80,XET,XETA,-4,"130,00",EUR,"520,00",EUR,"520,00",,"0,00","-1,00","519,00",def\n' +
    '15-03-2026,10:02,VANGUARD FTSE ALL-WORLD UCITS ETF,IE00BK5BQT80,XET,XETA,10,"120,50",EUR,"-1205,00",EUR,"-1205,00",,"0,00","-1,00","-1206,00",abc\n';
  it("el signo del número dice compra o venta; el dinero viene de fuera", async () => {
    const x = join(dir, "Transactions.csv");
    writeFileSync(x, CSV_DEGIRO);
    await ejecutarV2(ctx, "load_files", { rutas: [x] });
    const movs = ctx.cartera().movs;
    expect(movs.map((m) => [m.fecha, m.tipo, m.participaciones, m.importe, m.comision])).toEqual([
      ["2026-03-15", "Compra", 10, 1205, 1],
      ["2026-06-02", "Venta", 4, 520, 1],
    ]);
    const p = ejecutar(ctx.cartera(), "get_positions", {}).datos as any;
    expect(p.posiciones[0]).toMatchObject({ isin: "IE00BK5BQT80", participaciones: 6 });
    const o = ejecutar(ctx.cartera(), "get_overview", {}).datos as any;
    expect(o.totales_desde_el_inicio.aportaciones_eur).toBe(1206);
  });
});

describe("CSV de Scalable y Lightyear", () => {
  it("Scalable: las órdenes canceladas no cuentan", async () => {
    const x = join(dir, "scalable.csv");
    writeFileSync(
      x,
      "date;time;status;reference;description;assetType;type;isin;shares;price;amount;fee;tax;currency\n" +
        "2026-05-02;10:00:00;Executed;R1;Deposit;Cash;Deposit;;;;1000,00;0,00;0,00;EUR\n" +
        "2026-05-03;10:00:00;Executed;R2;iShares Core MSCI World;Security;Buy;IE00B4L5Y983;10;95,00;-950,00;-0,99;0,00;EUR\n" +
        "2026-05-04;10:00:00;Cancelled;R3;iShares Core MSCI World;Security;Buy;IE00B4L5Y983;5;95,00;-475,00;0,00;0,00;EUR\n",
    );
    const r = (await ejecutarV2(ctx, "load_files", { rutas: [x] })) as any;
    expect(ctx.cartera().movs.map((m) => m.tipo)).toEqual(["Ingreso", "Compra"]);
    expect(JSON.stringify(r)).toMatch(/canceladas o rechazadas/);
  });

  it("Lightyear: Quantity y CCY", async () => {
    const x = join(dir, "lightyear.csv");
    writeFileSync(
      x,
      "Date,Reference,Ticker,ISIN,Type,Quantity,CCY,Price/share,Gross Amount,FX Rate,Fee,Net Amt.,Tax Amt.\n" +
        "02/05/2026 10:00:00,D-1,,,Deposit,,EUR,,500.00,,0,500.00,\n" +
        "03/05/2026 10:00:00,OR-1,VWCE,IE00BK5BQT80,Buy,3.000000000,EUR,130.00,390.00,,1.00,391.00,\n",
    );
    await ejecutarV2(ctx, "load_files", { rutas: [x] });
    const movs = ctx.cartera().movs;
    expect(movs.map((m) => [m.tipo, m.participaciones, m.divisa])).toEqual([
      ["Ingreso", null, "EUR"],
      ["Compra", 3, "EUR"],
    ]);
  });
});

describe("Operaciones de fondos de Inversis (MyInvestor)", () => {
  // una tabla HTML guardada como .xls, con la cabecera en dos filas y dos columnas «Operación»
  const fila = (f: string, tipo: string, isin: string, q: string, p: string, imp: string) =>
    `<tr><td>${f}&nbsp;</td><td>${f}&nbsp;</td><td> 300000001</td><td>FONDOS EXTRANJEROS</td><td>${tipo}</td><td>${isin}</td><td>FONDO ${isin}</td><td x:num="${q}">${q}</td><td>EUR</td><td x:num="${p}">${p}</td><td x:num="${imp}">${imp}</td></tr>`;
  const HTML =
    '<html><head><meta http-equiv=Content-Type content="text/html; charset=iso-8859-1"></head><body><table border="1">' +
    '<TR><th colspan="2">Fechas</th><th rowspan="2">Operación</th><th rowspan="2">Mercado</th><th rowspan="2">Operación</th><th rowspan="2">ISIN</th><th rowspan="2">Valor</th><th rowspan="2">Títulos/NOMINAL</th><th rowspan="2">Divisa</th><th rowspan="2">Precio Neto</th><th rowspan="2">Importe neto</th></TR>' +
    "<tr><th>Operación</th><th>Liquidación</th></tr>" +
    fila("2026-01-06", "SUSCRIPCION", "IE00B03HCZ61", "4.61000000", "11.6260000", "53.71") +
    fila("2026-02-10", "REEMBOLSO", "IE00B03HCZ61", "2.00000000", "12.0000000", "24.00") +
    fila("2026-05-05", "REEMB.POR TRASPASO I", "IE00B03HCZ61", "2.61000000", "12.0000000", "31.32") +
    fila("2026-05-06", "SUSCR.POR TRASPASO I", "IE0032126645", "1.00000000", "31.3200000", "31.32") +
    "</table></body></html>";
  it("lee fechas, tipos y traspasos sin cambiar de día", async () => {
    const x = join(dir, "salida.xls");
    writeFileSync(x, Buffer.from(HTML, "latin1"));
    await ejecutarV2(ctx, "load_files", { rutas: [x] });
    expect(ctx.cartera().movs.map((m) => [m.fecha, m.tipo, m.isin, m.participaciones, m.importe])).toEqual([
      ["2026-01-06", "Compra", "IE00B03HCZ61", 4.61, 53.71],
      ["2026-02-10", "Venta", "IE00B03HCZ61", 2, 24],
      ["2026-05-05", "Traspaso salida", "IE00B03HCZ61", 2.61, 31.32],
      ["2026-05-06", "Traspaso entrada", "IE0032126645", 1, 31.32],
    ]);
    const p = ejecutar(ctx.cartera(), "get_positions", {}).datos as any;
    expect(p.posiciones.map((x: any) => x.isin)).toEqual(["IE0032126645"]);
  });
});
