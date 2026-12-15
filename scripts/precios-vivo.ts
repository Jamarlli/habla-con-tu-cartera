// Prueba en vivo de las fuentes de precios (usa la red). Sale con error si algo no cuadra.
//   node --import tsx scripts/precios-vivo.ts
import { readFileSync } from "node:fs";
import { Precios, claseDe, type Instrumento, type Operacion, type Serie } from "../src/precios/index.js";
import { leerExcel } from "../src/carga-node.js";
import { leerMovimientos } from "../src/core/movimientos.js";
import type { Catalogo } from "../src/core/catalogo.js";

const cat = JSON.parse(readFileSync("data/catalogo.json", "utf8")) as Catalogo;
const { movimientos } = leerExcel(readFileSync("data/reto/Movimientos de la cartera.xlsx"), "reto");
const movs = leerMovimientos(movimientos.filas, movimientos.filaCabecera).movimientos;
const precios = new Precios({ fetch, plazoMs: 120_000 });
let fallos = 0;

const inst = (isin: string): Instrumento => {
  const f = cat[isin];
  return { isin, clase: claseDe(f?.tipo), mercado: f?.mercado, ticker: f?.ticker, vanguard: f?.vanguard };
};
const opsDe = (isin: string): Operacion[] =>
  movs.filter((m) => m.isin === isin && m.precio && m.precio > 0).map((m) => ({ fecha: m.fecha, precio: m.precio!, divisa: m.divisa }));
const en = (s: Serie, f: string) => s.puntos.find((p) => p.fecha === f)?.precio_eur;

function mira(nombre: string, ok: boolean, detalle: string) {
  if (!ok) fallos++;
  console.log(`${ok ? "PASA " : "FALLA"} ${nombre}: ${detalle}`);
}

// 1. Reto: cada producto con su fuente esperada, todas sus operaciones y un precio conocido
const RETO: [string, string, string, number][] = [
  ["IE0032620787", "Vanguard (gestora)", "2026-10-30", 81.3135],
  ["IE0007987708", "Vanguard (gestora)", "2026-10-30", 42.679],
  ["IE0007472115", "Vanguard (gestora)", "2026-10-30", 198.4062],
  ["IE00BYX5NX33", "Morningstar", "2026-10-30", 14.456],
  ["FR0010149120", "Morningstar", "2026-04-15", 1919.89],
  ["IE00BMC38736", "Yahoo Finance", "2026-10-30", 86.19],
  ["DE000A0S9GB0", "Yahoo Finance", "2026-10-15", 119.19],
];
for (const [isin, fuente, fecha, valor] of RETO) {
  try {
    const s = await precios.serie(inst(isin), "2025-11-01", "2026-11-30", opsDe(isin));
    const v = en(s, fecha);
    const c = s.comprobacion!;
    mira(isin, s.fuente === fuente && v === valor && c.cuadran === c.operaciones && c.operaciones > 0, `${s.fuente} (${s.marca}), ${fecha} = ${v} (esperado ${valor}); ${c.detalle}`);
  } catch (e) {
    mira(isin, false, (e as Error).message);
  }
}

// 2. Fuera del reto: valores conocidos de las bolsas oficiales
const BOLSA: [Instrumento, string, string, number][] = [
  [{ isin: "ES0113900J37", clase: "accion" }, "BME, Bolsa de Madrid", "2026-12-01", 10.946],
  [{ isin: "FR0000120073", clase: "accion" }, "Euronext", "2026-12-04", 194.26],
];
for (const [i, fuente, fecha, valor] of BOLSA) {
  try {
    const s = await precios.serie(i, "2026-11-01", "2026-12-10");
    mira(i.isin, s.fuente === fuente && en(s, fecha) === valor, `${s.fuente}, ${fecha} = ${en(s, fecha)} (esperado ${valor})`);
  } catch (e) {
    mira(i.isin, false, (e as Error).message);
  }
}

// 3. Divisas: NVIDIA en Nasdaq pasada a euros frente a NVIDIA en Xetra (ya en euros); Unilever en Londres (peniques) frente a Ámsterdam.
// Las bolsas cierran a horas distintas: se mira la diferencia mediana, no la peor.
async function contraste(nombre: string, a: Instrumento, b: Instrumento, tol: number) {
  try {
    const [sa, sb] = await Promise.all([precios.serie(a, "2026-10-01", "2026-11-30"), precios.serie(b, "2026-10-01", "2026-11-30")]);
    const comunes = sa.puntos.filter((p) => en(sb, p.fecha) !== undefined);
    const difs = comunes.map((p) => Math.abs(p.precio_eur / en(sb, p.fecha)! - 1)).sort((x, y) => x - y);
    const mediana = difs[Math.floor(difs.length / 2)];
    mira(nombre, comunes.length > 20 && mediana <= tol, `${sa.fuente} (${sa.divisa_origen}) frente a ${sb.fuente} (${sb.divisa_origen}): ${comunes.length} días, diferencia mediana ${(mediana * 100).toFixed(2)} %`);
  } catch (e) {
    mira(nombre, false, (e as Error).message);
  }
}
await contraste("NVIDIA USD→EUR", { isin: "US67066G1040", clase: "accion", mercado: "XNAS", ticker: "NVDA" }, { isin: "US67066G1040", clase: "accion", mercado: "XETR", ticker: "NVD" }, 0.015);
await contraste("Unilever GBp→EUR", { isin: "GB00B10RZP78", clase: "accion", mercado: "XLON", ticker: "ULVR" }, { isin: "GB00B10RZP78", clase: "accion", mercado: "XAMS", ticker: "UNA" }, 0.015);

console.log(fallos ? `\n${fallos} comprobaciones fallan.` : "\nTodo cuadra.");
process.exit(fallos ? 1 : 0);
