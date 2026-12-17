// get_exposure y check_profile con una red falsa de Morningstar.
import { describe, expect, it } from "vitest";
import { cubiertaEur } from "../src/exposicion.js";
import { perfilDe, tablaModelo } from "../src/perfil.js";
import { Precios } from "../src/precios/index.js";
import { Cache } from "../src/precios/cache.js";
import { ejecutarV2, type Contexto } from "../src/tools-v2.js";
import type { Cartera } from "../src/tools.js";
import { nombrePais } from "../src/core/paises.js";
import { carteraReto, cartera, excel, llamar as llamarSinRed } from "./ayuda.js";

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
// gastos corrientes menores que la comisión de gestión (como el Carmignac Sécurité en Morningstar)
Object.assign((FICHAS[FONDO3] as any[])[0], { OngoingCharge: 1.05, ManagementFee: 1.11 });
// sectores de la renta variable de FONDO2
(FICHAS[FONDO2] as any[])[0].Portfolios[0].GlobalStockSectorBreakdown = [
  { SalePosition: "S", BreakdownValues: [{ Type: "309", Value: 100 }] },
  { SalePosition: "N", BreakdownValues: [{ Type: "311", Value: 60 }, { Type: "206", Value: 40 }] },
];

// bonos emergentes en dólares: países de los emisores, pero sus mayores bonos están todos en USD
const BONOS_USD = "IE00TEST0004";
// bonos emergentes en moneda local: sus mayores bonos, en varias monedas
const BONOS_LOCAL = "LU00TEST0005";
const holding = (moneda: string, peso: number, tipo = "BT") => ({ DetailHoldingTypeId: tipo, LocalCurrencyCode: moneda, CurrencyId: moneda, Weighting: peso });
FICHAS[BONOS_USD] = portfolio([["3", 98], ["7", 2]], [], [["MEX", 50], ["TUR", 50]]);
Object.assign((FICHAS[BONOS_USD] as any[])[0], { Name: "Bonos EM $ Bond USD Dist", Currency: { Id: "USD" } });
(FICHAS[BONOS_USD] as any[])[0].Portfolios[0].PortfolioHoldings = [holding("USD", 1.2), holding("USD", 0.8, "B"), holding("EUR", 5, "E")];
FICHAS[BONOS_LOCAL] = portfolio([["3", 100]], [], [["BRA", 60], ["ZAF", 40]]);
(FICHAS[BONOS_LOCAL] as any[])[0].Portfolios[0].PortfolioHoldings = [holding("BRL", 3), holding("ZAR", 2)];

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
    expect(r1.datos.completo).toBe(false);
    expect(r1.datos.faltan_por_consultar).toEqual(["Fondo Francia"]);
    expect(r1.avisos[0]).toMatch(/^Reparto incompleto/);
    const r2 = await llamar(ctx(c, nueva()), "get_exposure", { por: "pais" });
    expect(r2.datos.completo).toBe(true);
    expect(reparto(r2)["Sin datos"]).toBeUndefined();
    expect(reparto(r2).Francia).toBe(16.67);
  });

  it("la composición se guarda: la segunda llamada no vuelve a pedir la ficha", async () => {
    const c = sintetica();
    const n = { n: 0 };
    // solo las fichas: get_exposure también pide los cierres de mercado, que esta red falsa no tiene
    const base = redFalsa();
    const p = new Precios({ fetch: async (url: string) => (/security_details|screener/.test(url) && n.n++, base(url)), ahora });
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
    // el oro no trae gastos: el coste de los fondos es parcial y no hay total
    expect(r.datos.coste_anual_fondos_parcial_eur).toBe(2);
    expect(r.datos.coste_anual_fondos_eur).toBeUndefined();
    expect(r.datos.total_anual_eur).toBeUndefined();
    expect(r.datos.sin_gastos).toEqual(["Xetra-Gold"]);
    expect(r.avisos[0]).toMatch(/parcial: no incluye Xetra-Gold/);
    expect(r.avisos.join(" ")).toMatch(/acciones no tienen gastos corrientes: Apple/);
    expect(fondo.consultado_el).toBe("2026-12-16");
    expect(fondo.ficha).toMatch(/^https:\/\/www\.morningstar\.es\//);
  });

  it("get_fund_fees: coste de los fondos, comisiones de la cuenta del último año y el total, en cifras separadas", async () => {
    const c = cartera(
      excel([
        ["2025-06-01", "Ingreso", "", "Aportación", "", "", "EUR", 2000, 0, 0],
        ["2025-06-02", "Compra", FONDO2, "Fondo Japón", 5, 100, "EUR", 500, 4, 0], // hace más de un año: no cuenta
        ["2026-01-02", "Compra", FONDO, "Fondo Global EUR Hedged", 10, 100, "EUR", 1000, 3, 0],
        ["2026-03-01", "Gasto", "", "Custodia", "", "", "EUR", 1.5, 0, 0],
      ]),
    );
    const r = await llamar(ctx(c, new Precios({ fetch: redFalsa(), ahora })), "get_fund_fees", {});
    // 1000 × 0,20 % + 500 × 0,07 % = 2 + 0,35
    expect(r.datos.coste_anual_fondos_eur).toBe(2.35);
    expect(r.datos.comisiones_cuenta_ultimo_anio).toEqual({ desde: "2025-03-02", hasta: "2026-03-01", importe_eur: 8.5 });
    const c2 = cartera(
      excel([
        ["2025-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 2000, 0, 0],
        ["2025-01-02", "Compra", FONDO2, "Fondo Japón", 5, 100, "EUR", 500, 4, 0],
        ["2026-01-02", "Compra", FONDO, "Fondo Global EUR Hedged", 10, 100, "EUR", 1000, 3, 0],
        ["2026-03-01", "Gasto", "", "Custodia", "", "", "EUR", 1.5, 0, 0],
      ]),
    );
    const r2 = await llamar(ctx(c2, new Precios({ fetch: redFalsa(), ahora })), "get_fund_fees", {});
    expect(r2.datos.comisiones_cuenta_ultimo_anio.importe_eur).toBe(4.5); // la compra de 2025-01-02 queda fuera
    expect(r2.datos.total_anual_eur).toBe(6.85);
    expect(r2.avisos.join(" ")).toMatch(/no sumes tú/);
  });

  it("get_fund_fees avisa si los gastos corrientes son menores que la comisión de gestión", async () => {
    const vacia = cartera({ documentos: [] } as any);
    const r = await llamar(ctx(vacia, new Precios({ fetch: redFalsa(), ahora })), "get_fund_fees", { isines: [FONDO3] });
    expect(r.datos.productos[0]).toMatchObject({ gastos_corrientes_pct: 1.05, comision_gestion_pct: 1.11, revisar: expect.stringMatching(/KID/) });
    expect(r.avisos.join(" ")).toMatch(/\(1\.05 %\) menores que su comisión de gestión \(1\.11 %\)/);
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

  it("por sector: los sectores de la renta variable de cada fondo, ponderados por valor; lo demás por su clase", async () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 700, 0, 0],
        ["2026-01-02", "Compra", FONDO2, "Fondo Japón", 2, 100, "EUR", 200, 0, 0],
        ["2026-01-02", "Compra", FONDO, "Fondo Global EUR Hedged", 3, 100, "EUR", 300, 0, 0],
        ["2026-01-02", "Compra", ACCION, "Apple Inc", 1, 100, "EUR", 100, 0, 0],
      ]),
    );
    const r = await llamar(ctx(c, new Precios({ fetch: redFalsa(), ahora })), "get_exposure", { por: "sector" });
    // FONDO2: 200 × 60 % tecnología, 200 × 40 % salud; FONDO: 300 × 60 % RV sin sectores en la ficha, 300 × 40 % RF
    expect(reparto(r)).toEqual({ Tecnología: 17.14, "Renta variable sin sector": 25.71, Salud: 11.43, "Renta fija": 17.14, "Acciones sueltas (sector sin consultar)": 14.29, Liquidez: 14.29 });
    expect(r.datos.por_producto.find((x: any) => x.isin === FONDO2).sectores).toEqual([
      { sector: "Tecnología", peso_pct: 60 },
      { sector: "Salud", peso_pct: 40 },
    ]);
    expect(r.avisos.join(" ")).toMatch(/Sectores de Morningstar/);
    expect(r.avisos.join(" ")).toMatch(/acciones sueltas/i);
  });

  it("por divisa: la renta fija va por la moneda de sus bonos si se sabe; si no, por el país del emisor y con aviso", async () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 2000, 0, 0],
        ["2026-01-02", "Compra", BONOS_USD, "Bonos EM $", 10, 100, "EUR", 1000, 0, 0],
        ["2026-01-02", "Compra", BONOS_LOCAL, "Bonos EM moneda local", 10, 100, "EUR", 1000, 0, 0],
      ]),
    );
    const r = await llamar(ctx(c, new Precios({ fetch: redFalsa(), ahora })), "get_exposure", { por: "divisa" });
    // BONOS_USD: 98 % RF en USD y su 2 % de liquidez en la divisa del fondo (USD); BONOS_LOCAL: 60 % Brasil y 40 % Sudáfrica
    expect(reparto(r)).toEqual({ USD: 50, BRL: 30, ZAR: 20 });
    const usd = r.datos.por_producto.find((x: any) => x.isin === BONOS_USD);
    expect(usd.divisa_renta_fija).toMatch(/^USD: sus mayores bonos \(2 % del fondo\)/);
    expect(r.datos.por_producto.find((x: any) => x.isin === BONOS_LOCAL).divisa_renta_fija).toMatch(/^aproximada por el país del emisor/);
    expect(r.avisos.join(" ")).toMatch(/Aproximación: de Bonos EM moneda local/);
    // por país siguen los emisores
    expect(reparto(await llamar(ctx(c, new Precios({ fetch: redFalsa(), ahora })), "get_exposure", { por: "pais" }))).toMatchObject({ México: 24.5, Turquía: 24.5 });
  });

  it("países en castellano, domicilio de Morningstar y fecha anterior a la cartera", async () => {
    expect(nombrePais("DOM")).toBe("República Dominicana");
    expect(nombrePais("AGO")).toBe("Angola");
    const r = await llamar(ctx(sintetica(), new Precios({ fetch: redFalsa(), ahora })), "get_exposure", { por: "pais", fecha: "2025-06-01" });
    expect(r.avisos.join(" ")).toMatch(/El 01-06-2025 la cartera aún no existía \(empieza el 01-01-2026\)/);
    expect(r.avisos.join(" ")).toMatch(/domicilio/);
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

  it("perfiles parecidos: se usa el más cercano y se avisa", async () => {
    const c = await carteraReto();
    for (const [dado, perfil] of [
      ["muy conservador", "conservador"],
      ["Moderada", "moderado"],
      ["prudente", "conservador"],
      ["balanced", "equilibrado"],
      ["arriesgado", "agresivo"],
    ]) {
      const r = await llamar(ctx(c, null), "check_profile", { perfil: dado });
      expect(r.datos.perfil).toBe(perfil);
      expect(r.avisos.join(" ")).toContain(`Se usa el perfil «${perfil}» para «${dado}»`);
    }
    const exacto = await llamar(ctx(c, null), "check_profile", { perfil: "Dinámico" });
    expect(exacto.avisos.join(" ")).not.toMatch(/Se usa el perfil/);
  });

  it("con una fecha anterior a la cartera modelo da su fecha y avisa", async () => {
    const c = await carteraReto();
    const r = await llamar(ctx(c, new Precios({ fetch: redFalsa(), ahora })), "check_profile", { fecha: "2026-03-31" });
    expect(r.datos.cartera_modelo.fecha).toBe("2026-11-18");
    expect(r.avisos.join(" ")).toMatch(/La cartera modelo es del 18-11-2026, posterior a la fecha de las posiciones \(31-03-2026\)/);
    const hoy = await llamar(ctx(c, new Precios({ fetch: redFalsa(), ahora })), "check_profile", {});
    expect(hoy.avisos.join(" ")).not.toMatch(/La cartera modelo es del/);
  });

  it("con el reto: perfil de la hoja Cuenta, modelo de la página 5 y la desviación", async () => {
    const c = await carteraReto();
    const r = await llamar(ctx(c, new Precios({ fetch: redFalsa(), ahora })), "check_profile", {});
    expect(r.datos.perfil).toBe("moderado");
    expect(r.datos.cartera_modelo).toMatchObject({ documento: "04_Orvenza_Comite_Inversiones_18nov2026", pagina: 5, liquidez_pct: 6, renta_fija_pct: 62, renta_variable_pct: 25, otros_pct: 7 });
    // la red falsa no conoce los fondos del reto: todo sin datos, salvo el efectivo
    expect(r.datos.reparto_real.sin_datos_pct).toBeGreaterThan(90);
    // sin la composición de más de un 10 % no hay desviación: saldría inventada (hasta con el signo cambiado)
    expect(r.datos.desviacion).toBeNull();
    expect(r.avisos.join(" ")).toMatch(/no se da la desviación con el modelo/);
    expect(r.fuentes).toContainEqual(expect.objectContaining({ documento: "04_Orvenza_Comite_Inversiones_18nov2026", pagina: 5 }));
    expect(r.datos.preguntas.length).toBeGreaterThan(3);
  });

  it("riesgo medio ponderado por valor, con el efectivo como 1", async () => {
    const c = sintetica([["Perfil de riesgo (test de idoneidad)", "Agresivo"]]);
    const r = await llamar(ctx(c, new Precios({ fetch: redFalsa(), ahora })), "check_profile", {});
    expect(r.datos.perfil).toBe("agresivo");
    // fondo 1000 y oro 500 con SRRI 5; efectivo 200 como 1; Apple sin SRRI, fuera
    expect(r.datos.srri_medio).toBe(Math.round(((5 * 1500 + 200) / 1700) * 10) / 10);
    // la cifra principal, con el SRI del KID (4 en la red falsa)
    expect(r.datos.sri_medio).toBe(Math.round(((4 * 1500 + 200) / 1700) * 10) / 10);
    expect(r.datos.sri_cubre_pct).toBe(85);
    expect(r.avisos.join(" ")).toMatch(/sri_medio, con el SRI del documento de datos fundamentales/);
    expect(r.avisos.join(" ")).toMatch(/el efectivo de las cuentas cuenta como 1/);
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

describe("get_allocation", () => {
  it("con fondos fuera del catálogo avisa y manda a get_exposure; la región es la etiqueta del fondo", () => {
    const c = cartera(
      excel([
        ["2026-01-01", "Ingreso", "", "Aportación", "", "", "EUR", 1000, 0, 0],
        ["2026-01-02", "Compra", FONDO, "Fondo Global EUR Hedged", 9, 100, "EUR", 900, 0, 0],
      ]),
    );
    const clase = llamarSinRed(c, "get_allocation", { por: "clase" });
    expect(clase.avisos.join(" ")).toMatch(/El 90 % del patrimonio no está en el catálogo \(«sin clasificar»\): para su reparto, usa get_exposure por clase/);
    const region = llamarSinRed(c, "get_allocation", { por: "region" });
    expect(region.avisos.join(" ")).toMatch(/get_exposure por país o grupo/);
    expect(region.avisos.join(" ")).toMatch(/La región es la etiqueta del fondo/);
  });
});

describe("productos fuera del catálogo y fuentes caídas", () => {
  // la red falsa con el sector de Apple en el buscador de acciones
  const conSector = (sector: string | null) => {
    const base = redFalsa();
    return async (url: string) => {
      const u = new URL(url);
      if (u.pathname.endsWith("/security/screener") && u.searchParams.get("term") === ACCION && u.searchParams.get("universeIds") === "E0WWE$$ALL")
        return new Response(JSON.stringify({ rows: [{ SecId: "0P000000GY", Name: "Apple Inc", Isin: ACCION, SectorName: sector }] }));
      return base(url);
    };
  };
  const caida = async () => {
    throw new Error("sin red");
  };

  it("por sector, cada acción suelta en el suyo; si no se sabe, el aviso dice que no se estime", async () => {
    const r = await llamar(ctx(sintetica(), new Precios({ fetch: conSector("Tecnología"), ahora })), "get_exposure", { por: "sector" });
    expect(reparto(r).Tecnología).toBe(15); // Apple, 300 de 2000
    expect(reparto(r)["Acciones sueltas (sector sin consultar)"]).toBeUndefined();
    const sin = await llamar(ctx(sintetica(), new Precios({ fetch: conSector(null), ahora })), "get_exposure", { por: "sector" });
    expect(reparto(sin)["Acciones sueltas (sector sin consultar)"]).toBe(15);
    expect(sin.avisos.join(" ")).toMatch(/no se ha podido saber el sector de Apple Inc.*No lo estimes por tu cuenta/i);
  });

  it("sin red: get_exposure no se da por completo y check_profile no da desviación", async () => {
    const c = sintetica([["Perfil de riesgo (test de idoneidad)", "Decidido"]]);
    const r = await llamar(ctx(c, new Precios({ fetch: caida, ahora })), "get_exposure", { por: "pais" });
    expect(r.datos.completo).toBe(false);
    expect(r.avisos.join(" ")).toMatch(/no han respondido.*Vuelve a intentarlo/);
    const reto = await carteraReto();
    const p = await llamar(ctx(reto, new Precios({ fetch: caida, ahora })), "check_profile", {});
    expect(p.datos.completo).toBe(false);
    expect(p.datos.desviacion).toBeNull();
    expect(p.datos.reparto_real.sin_datos_pct).toBeGreaterThan(10);
  });

  it("check_profile asimila «Decidido» a dinámico y lo dice; si no lo reconoce, dice los que valen", async () => {
    const r = await llamar(ctx(sintetica([["Perfil de riesgo (test de idoneidad)", "Decidido"]]), new Precios({ fetch: redFalsa(), ahora })), "check_profile", {});
    expect(r.datos.perfil).toBe("dinamico");
    expect(r.avisos.join(" ")).toMatch(/perfil «dinamico» para «Decidido»/);
    const raro = await llamar(ctx(sintetica([["Perfil de riesgo (test de idoneidad)", "Nivel 4"]]), new Precios({ fetch: redFalsa(), ahora })), "check_profile", {});
    expect(raro.datos.perfil).toBeNull();
    expect(raro.avisos.join(" ")).toMatch(/conservador, moderado, equilibrado, dinámico o agresivo/);
  });

  it("get_fund_fees: un 0 % en la ficha (ETC de oro) cuenta como sin dato, no como gratis", async () => {
    const base = redFalsa();
    const cero = async (url: string) => {
      if (new URL(url).pathname.endsWith(`security_details/MS${ORO}`)) {
        const f = structuredClone(FICHAS[ORO]) as any[];
        f[0].OngoingCharge = 0;
        return new Response(JSON.stringify(f));
      }
      return base(url);
    };
    const r = await llamar(ctx(sintetica(), new Precios({ fetch: cero, ahora })), "get_fund_fees", {});
    const oro = r.datos.productos.find((x: any) => x.isin === ORO);
    expect(oro.gastos_corrientes_pct).toBeNull();
    expect(oro.sin_datos).toMatch(/0 %/);
    expect(r.datos.sin_gastos).toEqual(["Xetra-Gold"]);
    expect(r.datos.total_anual_eur).toBeUndefined();
  });
});
