// get_exposure y check_profile con una red falsa de Morningstar.
import { describe, expect, it } from "vitest";
import { cubiertaEur } from "../src/exposicion.js";
import { perfilDe, tablaModelo } from "../src/perfil.js";
import { Precios } from "../src/precios/index.js";
import { Cache } from "../src/precios/cache.js";
import { ejecutarV2, type Contexto } from "../src/tools-v2.js";
import type { Cartera } from "../src/tools.js";
import { carteraReto, cartera, excel } from "./ayuda.js";

const FONDO = "IE00TEST0001"; // 60 % RV (EE. UU. y Alemania a medias), 40 % RF (España), cubierto a euros
const FONDO2 = "LU00TEST0002"; // 100 % RV Japón
const FONDO3 = "LU00TEST0003"; // 100 % RF Francia
const ORO = "DE000A0S9GB0"; // Xetra-Gold (ETC en el catálogo): Morningstar sin países
const ACCION = "US0378331005";

const portfolio = (clases: [string, number][], rv: [string, number][], rf: [string, number][]) => [
  {
    Name: "x",
    Currency: { Id: "EUR" },
    CollectedSRRI: { Rank: 5 },
    KID: { SRI: 4 },
    Portfolios: [
      {
        Date: "2026-11-30T00:00:00",
        AssetAllocations: [
          { Type: "MorningStarDefault", SalePosition: "S", BreakdownValues: [{ Type: "1", Value: 999 }] },
          { Type: "MorningStarDefault", SalePosition: "N", BreakdownValues: clases.map(([Type, Value]) => ({ Type, Value })) },
        ],
        CountryExposure: [
          { Type: "Equity", SalePosition: "N", BreakdownValues: rv.map(([Type, Value]) => ({ Type, Value })) },
          { Type: "Bond", SalePosition: "N", BreakdownValues: rf.map(([Type, Value]) => ({ Type, Value })) },
        ],
      },
    ],
  },
];

const FICHAS: Record<string, unknown> = {
  [FONDO]: portfolio([["1", 60], ["3", 40]], [["USA", 50], ["DEU", 50]], [["ESP", 100]]),
  [FONDO2]: portfolio([["1", 100]], [["JPN", 100]], []),
  [FONDO3]: portfolio([["3", 100]], [], [["FRA", 100]]),
  [ORO]: portfolio([["8", 100]], [], []),
};

Object.assign((FICHAS[FONDO] as any[])[0], { OngoingCharge: "0.20", ManagementFee: 0.15 });
Object.assign((FICHAS[FONDO2] as any[])[0], { TotalExpenseRatio: 0.07 });

function redFalsa(contador = { n: 0 }) {
  return async (url: string) => {
    contador.n++;
    const u = new URL(url);
    if (u.pathname.endsWith("/security/screener")) {
      const isin = u.searchParams.get("term")!;
      const accion = isin === ACCION && u.searchParams.get("universeIds") === "E0WWE$$ALL";
      if (accion) return new Response(JSON.stringify({ rows: [{ SecId: "0P000000GY", Name: "Apple Inc", Isin: isin }] }));
      const rows = FICHAS[isin] ? [{ SecId: `MS${isin}`, Name: isin === FONDO ? "Fondo Global EUR Hedged" : isin, Isin: isin }] : [];
      return new Response(JSON.stringify({ rows }));
    }
    const m = u.pathname.match(/security_details\/MS(\w+)$/);
    if (m) return new Response(JSON.stringify(FICHAS[m[1]] ?? []));
    return new Response("", { status: 404 });
  };
}

const ahora = () => Date.parse("2026-12-16T12:00:00Z");
const ctx = (c: Cartera, p: Precios | null): Contexto => ({ cartera: () => c, precios: p, espacio: null });
const llamar = async (cx: Contexto, n: string, a: unknown = {}) => (await ejecutarV2(cx, n, a)) as any;

// 1000 € en FONDO, 500 € en oro, 300 € en Apple y 200 € de efectivo
const sintetica = (cuenta?: unknown[][], apple = 300) =>
  cartera(
    excel(
      [
        ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 1700 + apple, 0, 0],
        ["2026-01-02", "Compra", FONDO, "Fondo Global EUR Hedged", 10, 100, "EUR", 1000, 0, 0],
        ["2026-01-02", "Compra", ORO, "Xetra-Gold", 5, 100, "EUR", 500, 0, 0],
        ["2026-01-02", "Compra", ACCION, "Apple Inc", apple / 100, 100, "EUR", apple, 0, 0],
      ],
      undefined,
      cuenta,
    ),
  );

const reparto = (r: any) => Object.fromEntries(r.datos.reparto.map((x: any) => [x.grupo, x.peso_pct]));

describe("get_exposure", () => {
  it("reparte cada fondo por países en proporción a sus partes, el oro sin país y la acción por su ISIN", async () => {
    const c = sintetica();
    const p = new Precios({ fetch: redFalsa(), ahora });
    const pais = await llamar(ctx(c, p), "get_exposure", { por: "pais" });
    expect(pais.datos.patrimonio_eur).toBe(2000);
    // USA: 1000 × 0,6 × 0,5 + 300 (Apple) = 600 → 30 %
    expect(reparto(pais)).toEqual({ "Estados Unidos": 30, Alemania: 15, España: 20, "Sin país (oro/materias primas)": 25, "Efectivo de las cuentas": 10 });
    expect(pais.datos.invertido_eur).toBe(1800);
    expect(pais.datos.reparto.find((x: any) => x.iso3 === "USA").peso_sobre_lo_invertido_pct).toBe(33.33);
    const grupos = await llamar(ctx(c, p), "get_exposure", { por: "grupo" });
    expect(grupos.datos.reparto.find((x: any) => x.grupo === "Unión Europea (27)").paises.map((x: any) => x.iso3)).toEqual(["ESP", "DEU"]);
    const fondo = pais.datos.por_producto.find((x: any) => x.isin === FONDO);
    expect(fondo.principales).toEqual([
      { pais: "España", iso3: "ESP", peso_pct: 40 },
      { pais: "Estados Unidos", iso3: "USA", peso_pct: 30 },
      { pais: "Alemania", iso3: "DEU", peso_pct: 30 },
    ]);
    expect(fondo.divisa_cubierta).toBe("EUR");
    expect(fondo.clases).toEqual({ "Renta variable": 60, "Renta fija": 40 });
    expect(fondo.composicion_fecha).toBe("2026-11-30");
    expect(pais.avisos.join(" ")).toMatch(/última publicada/);

    const grupo = reparto(await llamar(ctx(c, p), "get_exposure", { por: "grupo" }));
    expect(grupo["EE. UU."]).toBe(30);
    expect(grupo["Fuera de EE. UU."]).toBe(35);
    expect(grupo["Zona euro (21)"]).toBe(35);
    expect(grupo["OTAN (32)"]).toBe(65);
    expect(grupo["Emergentes (MSCI)"]).toBeUndefined(); // a 0 € no sale

    // el fondo cubierto cuenta entero en euros; el oro, en dólares
    expect(reparto(await llamar(ctx(c, p), "get_exposure", { por: "divisa" }))).toEqual({ EUR: 60, USD: 40 });
    expect(reparto(await llamar(ctx(c, p), "get_exposure", { por: "clase" }))).toEqual({ "Renta variable": 45, "Renta fija": 20, Otros: 25, Liquidez: 10 });
  });

  it("en el Worker pide como mucho 2 fichas nuevas por llamada, y la siguiente sigue por donde se quedó", async () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 600, 0, 0],
        ["2026-01-02", "Compra", FONDO, "Fondo Global EUR Hedged", 3, 100, "EUR", 300, 0, 0],
        ["2026-01-02", "Compra", FONDO2, "Fondo Japón", 2, 100, "EUR", 200, 0, 0],
        ["2026-01-02", "Compra", FONDO3, "Fondo Francia", 1, 100, "EUR", 100, 0, 0],
      ]),
    );
    const cache = new Cache();
    const nueva = () => new Precios({ fetch: redFalsa(), ahora, cache, maxPeticiones: 40 });
    const r1 = await llamar(ctx(c, nueva()), "get_exposure", { por: "pais" });
    expect(reparto(r1)["Sin datos"]).toBe(16.67); // el que menos pesa
    expect(r1.datos.por_producto.find((x: any) => x.isin === FONDO3).sin_datos).toMatch(/no se ha podido/);
    expect(r1.avisos.join(" ")).toMatch(/Vuelve a preguntar/);
    const r2 = await llamar(ctx(c, nueva()), "get_exposure", { por: "pais" });
    expect(reparto(r2)["Sin datos"]).toBeUndefined();
    expect(reparto(r2).Francia).toBe(16.67);
  });

  it("la composición se guarda: la segunda llamada no vuelve a pedir la ficha", async () => {
    const c = sintetica();
    const n = { n: 0 };
    const p = new Precios({ fetch: redFalsa(n), ahora });
    await llamar(ctx(c, p), "get_exposure", {});
    const antes = n.n;
    await llamar(ctx(c, p), "get_exposure", {});
    expect(n.n).toBe(antes);
  });

  it("un fondo que no está en Morningstar va a «Sin datos», no al país de su ISIN", async () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 100, 0, 0],
        ["2026-01-02", "Compra", "IE00B18GC888", "Vanguard Global Bond Index Inv EUR H", 1, 100, "EUR", 100, 0, 0],
      ]),
    );
    const r = await llamar(ctx(c, new Precios({ fetch: redFalsa(), ahora })), "get_exposure", { por: "pais" });
    expect(reparto(r)).toEqual({ "Sin datos": 100 });
    expect(r.datos.por_producto[0].sin_datos).toMatch(/no se ha encontrado/);
  });

  it("get_fund_fees: gastos de los fondos de la cartera y su coste al año", async () => {
    const r = await llamar(ctx(sintetica(), new Precios({ fetch: redFalsa(), ahora })), "get_fund_fees", {});
    const fondo = r.datos.productos.find((x: any) => x.isin === FONDO);
    expect(fondo).toMatchObject({ gastos_corrientes_pct: 0.2, comision_gestion_pct: 0.15, valor_eur: 1000, coste_anual_eur: 2 });
    expect(r.datos.productos.find((x: any) => x.isin === ORO).gastos_corrientes_pct).toBeNull();
    expect(r.datos.productos.some((x: any) => x.isin === ACCION)).toBe(false);
    expect(r.datos.coste_anual_total_eur).toBe(2);
    expect(r.avisos.join(" ")).toMatch(/acciones no tienen gastos corrientes: Apple/);
  });

  it("get_fund_fees con ISIN, sin datos cargados: el TER si no hay gastos corrientes, y lo que no está", async () => {
    const vacia = cartera({ documentos: [] } as any);
    const r = await llamar(ctx(vacia, new Precios({ fetch: redFalsa(), ahora })), "get_fund_fees", { isines: [FONDO2, "XS0000000001"] });
    expect(r.datos.productos[0]).toMatchObject({ isin: FONDO2, gastos_corrientes_pct: 0.07 });
    expect(r.datos.productos[1].sin_datos).toMatch(/no se ha encontrado/);
    await expect(ejecutarV2(ctx(vacia, new Precios({ fetch: redFalsa(), ahora })), "get_fund_fees", {})).rejects.toThrow(/isines/);
  });

  it("get_fund_fees con ISIN respeta en el Worker el tope de 2 fichas nuevas por llamada", async () => {
    const vacia = cartera({ documentos: [] } as any);
    const cache = new Cache();
    const nueva = () => new Precios({ fetch: redFalsa(), ahora, cache, maxPeticiones: 40 });
    const isines = [FONDO, FONDO2, FONDO3];
    const r1 = await llamar(ctx(vacia, nueva()), "get_fund_fees", { isines });
    const sinPedir = (r: any) => r.datos.productos.filter((x: any) => /vuelve a preguntar/.test(x.sin_datos ?? "")).map((x: any) => x.isin);
    expect(sinPedir(r1)).toEqual([FONDO3]);
    const r2 = await llamar(ctx(vacia, nueva()), "get_fund_fees", { isines });
    expect(sinPedir(r2)).toEqual([]);
  });

  it("sin movimientos pide datos", async () => {
    const vacia = cartera({ documentos: [] } as any);
    await expect(ejecutarV2(ctx(vacia, new Precios({ fetch: redFalsa(), ahora })), "get_exposure", {})).rejects.toThrow();
  });
});

describe("cobertura a euros", () => {
  it("reconoce los nombres cubiertos y no confunde «Class H» ni otra divisa", () => {
    expect(cubiertaEur("Vanguard U.S. Govt Bd Idx € H Acc")).toBe(true);
    expect(cubiertaEur("iShares Core S&P 500 EUR Hedged")).toBe(true);
    expect(cubiertaEur("Fondo RF cubierto EUR")).toBe(true);
    expect(cubiertaEur("Amundi MSCI World EUR-H Acc")).toBe(true);
    expect(cubiertaEur("Fondo Class H EUR")).toBe(false);
    expect(cubiertaEur("iShares MSCI Europe USD Hedged")).toBe(false);
    expect(cubiertaEur("Fondo Global (EUR) USD Hedged")).toBe(false);
    expect(cubiertaEur("Vanguard US 500 Stock Index Inv EUR Acc")).toBe(false);
  });
});

// el texto de la página 5 del documento 04 del reto, tal como lo lee el servidor
const PAGINA5 =
  "Distribución por clase de activo (% de la cartera)\nConservador\nModerado\n12\n6\n73\nLiquidez Renta fija Renta variable Alternativos Oro\nPerfil Liquidez Renta fija Renta variable Alternativos Oro\nConservador 12 % -3 73 % +3 10 % 3 % 2 %\nModerado 6 % -3 62 % +3 25 % 5 % 2 %\nEquilibrado 4 % -3 46 % +3 40 % 7 % 3 %\nDinámico 3 % -2 26 % +2 60 % 8 % 3 %\nAgresivo 2 % -1 11 % +1 77 % 7 % 3 %\nFuente: Comité de Estrategia de Inversión de Orvenza.";

describe("check_profile", () => {
  it("lee la tabla de carteras modelo: solo los números con %, en el orden de la cabecera", () => {
    const t = tablaModelo(PAGINA5)!;
    expect(t.columnas).toEqual(["Liquidez", "Renta fija", "Renta variable", "Alternativos", "Oro"]);
    expect(t.filas.get("moderado")).toEqual([6, 62, 25, 5, 2]);
    expect(t.filas.get("dinamico")).toEqual([3, 26, 60, 8, 3]);
    expect(t.filas.size).toBe(5);
  });

  it("reconoce el perfil en un texto", () => {
    expect(perfilDe("Moderado (test de idoneidad)")).toBe("moderado");
    expect(perfilDe("DINÁMICO")).toBe("dinamico");
    expect(perfilDe("Prudente")).toBeNull();
  });

  it("con el reto: perfil de la hoja Cuenta, modelo de la página 5 y la desviación", async () => {
    const c = await carteraReto();
    const r = await llamar(ctx(c, new Precios({ fetch: redFalsa(), ahora })), "check_profile", {});
    expect(r.datos.perfil).toBe("moderado");
    expect(r.datos.cartera_modelo).toMatchObject({ documento: "04_Orvenza_Comite_Inversiones_18nov2026", pagina: 5, liquidez_pct: 6, renta_fija_pct: 62, renta_variable_pct: 25, otros_pct: 7 });
    // la red falsa no conoce los fondos del reto: todo sin datos, salvo el efectivo
    expect(r.datos.reparto_real.sin_datos_pct).toBeGreaterThan(90);
    expect(r.datos.desviacion.liquidez_puntos).toBeCloseTo(r.datos.reparto_real.liquidez_pct - 6, 2);
    expect(r.fuentes).toContainEqual(expect.objectContaining({ documento: "04_Orvenza_Comite_Inversiones_18nov2026", pagina: 5 }));
    expect(r.datos.preguntas.length).toBeGreaterThan(3);
  });

  it("riesgo medio ponderado por valor, con el efectivo como 1", async () => {
    const c = sintetica([["Perfil de riesgo (test de idoneidad)", "Agresivo"]]);
    const r = await llamar(ctx(c, new Precios({ fetch: redFalsa(), ahora })), "check_profile", {});
    expect(r.datos.perfil).toBe("agresivo");
    // fondo 1000 y oro 500 con SRRI 5; efectivo 200 como 1; Apple sin SRRI, fuera
    expect(r.datos.srri_medio).toBe(Math.round(((5 * 1500 + 200) / 1700) * 10) / 10);
    expect(r.datos.sin_indicador.map((x: any) => x.isin)).toEqual([ACCION]);
    expect(r.datos.srri_cubre_pct).toBe(85);
    expect(r.datos.cartera_modelo).toBeNull();
    expect(r.avisos.join(" ")).toMatch(/no traen una cartera modelo/);
  });

  it("sin riesgo medio si más de un 20 % del patrimonio no tiene SRRI", async () => {
    const r = await llamar(ctx(sintetica(undefined, 1000), new Precios({ fetch: redFalsa(), ahora })), "check_profile", {});
    expect(r.datos.srri_medio).toBeNull();
    expect(r.avisos.join(" ")).toMatch(/No se da el riesgo medio/);
  });

  it("un perfil desconocido da error; sin datos devuelve el modelo y las preguntas", async () => {
    const c = await carteraReto();
    await expect(ejecutarV2(ctx(c, null), "check_profile", { perfil: "temerario" })).rejects.toThrow(/conservador, moderado/);
    const r = await llamar(ctx(c, null), "check_profile", { perfil: "dinámico" });
    expect(r.datos.reparto_real).toBeNull();
    expect(r.datos.cartera_modelo.renta_variable_pct).toBe(60);
    const vacia = cartera({ documentos: [] } as any);
    const v = await llamar(ctx(vacia, null), "check_profile", {});
    expect(v.datos.reparto_real).toBeNull();
    expect(v.datos.preguntas.length).toBeGreaterThan(3);
  });
});
