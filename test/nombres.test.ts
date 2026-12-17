import { beforeAll, describe, expect, it } from "vitest";
import { cartera, carteraReto, excel, llamar } from "./ayuda.js";
import { parecido } from "../src/core/catalogo.js";
import type { Cartera } from "../src/tools.js";

// cartera del reto
const US = "IE0032620787", FID = "IE00BYX5NX33", EUR = "IE0007987708", CARM = "FR0010149120", SEMI = "IE00BMC38736", ORO = "DE000A0S9GB0", BONOS = "IE0007472115";
// cartera de un revisor: un ETF MSCI World, Apple, un fondo global de Vanguard y uno de emergentes de Vanguard traspasado entero al global
const W = "IE00B4L5Y983", AAPL = "US0378331005", GLOBAL = "IE00B03HD191", EM = "IE0031786696";
const NW = "iShares Core MSCI World UCITS ETF USD (Acc) (Xetra: EUNL)", NEM = "Vanguard Emerging Markets Stock Index Fund EUR Acc", NG = "Vanguard Global Stock Index Fund EUR Acc";
const revisor = () =>
  cartera(
    excel([
      ["2025-02-03", "Ingreso", "", "Aportación inicial", "", "", "EUR", 30000, 0, 0],
      ["2025-02-04", "Compra", W, NW, 100, 107.195, "EUR", 10719.5, 3, 0],
      ["2025-02-04", "Compra", AAPL, "Apple Inc.", 20, 225, "EUR", 4500, 5, 0],
      ["2025-02-07", "Compra", EM, NEM, 27.524918, 217.9843, "EUR", 6000, 0, 0],
      ["2025-09-12", "Traspaso salida", EM, NEM, 27.524918, 233.8039, "EUR", 6435.43, 0, 0],
      ["2025-09-19", "Traspaso entrada", GLOBAL, NG, 120.376162, 53.461, "EUR", 6435.43, 0, 0],
    ]),
  );

// cartera de fondos indexados que no están en el catálogo: sin ficha, todo sale del nombre
const AW = "LU0996182563", AEM = "LU0996177134", VBOND = "IE00B42W3S00", VJAP = "IE0007201266", VPAC = "IE0007286036", AEU = "LU0389811885";
const IDW = "IE00BD0NCM55", IBE = "ES0144580Y14", MSFT = "US5949181045", MM = "LU0128495834", HC = "IE00BYZK4776", GOLD = "IE00B4ND3602";
const SP = "IE00B5BMR087", VDW = "IE00BKX55T58", VEM = "IE00B3VVMM84", XW = "LU0274208692", IEG = "IE00B4WXJJ64", VEG = "IE00BZ163G84";
const sinFicha = () => {
  const compra = (isin: string, n: string) => ["2025-02-04", "Compra", isin, n, 10, 500, "EUR", 5000, 0, 0];
  return cartera(
    excel([
      ["2025-02-01", "Ingreso", "", "Aportación", "", "", "EUR", 100000, 0, 0],
      compra(AW, "Amundi Index MSCI World AE-C"),
      compra(AEM, "Amundi Index MSCI Emerging Markets AE-C"),
      compra(VBOND, "Vanguard Global Bond Index Fund EUR Hedged Acc"),
      compra(VJAP, "Vanguard Japan Stock Index Fund EUR Acc"),
      compra(VPAC, "Vanguard Pacific ex-Japan Stock Index Fund EUR Acc"),
      compra(AEU, "Amundi Index MSCI Europe AE-C"),
      compra(IDW, "iShares Developed World Index Fund (IE) D Acc EUR"),
      compra(IBE, "Iberdrola"),
      compra(MSFT, "Microsoft Corp"),
      compra(MM, "Amundi Money Market Fund Short Term EUR"),
      compra(HC, "iShares Healthcare Innovation UCITS ETF"),
      compra(GOLD, "iShares Physical Gold ETC"),
      compra(SP, "iShares Core S&P 500 UCITS ETF"),
      ["2025-06-04", "Venta", SP, "iShares Core S&P 500 UCITS ETF", 10, 500, "EUR", 5000, 0, 0],
      compra(VDW, "Vanguard FTSE Developed World UCITS ETF"),
      compra(VEM, "Vanguard FTSE Emerging Markets UCITS ETF"),
      compra(XW, "Xtrackers MSCI World Swap UCITS ETF 1C"),
      compra(IEG, "iShares Core Euro Government Bond UCITS ETF"),
      compra(VEG, "Vanguard EUR Eurozone Government Bond UCITS ETF"),
    ]),
  );
};

/**
 * Lo que tiene que dar cada frase: un ISIN (es ese, sin empate), varios (encajan igual: se pregunta al cliente)
 * o null (no es ningún producto de la cartera).
 */
type Esperado = string | string[] | null;
const RETO: [string, Esperado][] = [
  // castellano
  ["el de semiconductores", SEMI], ["el de chips", SEMI], ["el tecnológico", SEMI], ["semis", SEMI],
  ["el oro", ORO], ["Xetra Gold", ORO],
  ["el americano", US], ["el de EE. UU.", US], ["el S&P", US], ["el S&P 500", US], ["la bolsa americana", US], ["el fondo de Vanguard del S&P 500", US],
  ["el de bolsa mundial", FID], ["el mundial", FID], ["el global", FID], ["el MSCI World", FID], ["el de Fidelity", FID],
  ["el europeo", EUR], ["el de bolsa europea", EUR], ["el Vanguard europeo", EUR],
  ["los bonos", BONOS], ["el de renta fija", BONOS], ["el de bonos del estado", BONOS], ["la deuda pública", BONOS],
  ["el conservador", CARM], ["el Carmignac", CARM], ["el de corto plazo", CARM], ["el de gestión activa", CARM],
  ["el de la zona euro", [BONOS, CARM]], ["el ETF de oro", ORO],
  ["el de deuda pública europea", BONOS], ["bonos del Estado europeos", BONOS], ["los bonos europeos", BONOS], ["el Euro Stoxx", null], ["el Eurostoxx", null],
  ["renta variable", [US, FID, EUR, SEMI]], ["acciones", [US, FID, EUR, SEMI]],
  ["el de emergentes", null], ["el de Japón", null], ["el asiático", null], ["el monetario", null], ["la plata", null],
  ["Apple", null], ["Tesla", null], ["iShares Core MSCI World", null], ["All World", null], ["Vanguard Emerging Markets", null],
  // inglés
  ["the semiconductor ETF", SEMI], ["my chip fund", SEMI],
  ["the gold one", ORO], ["my gold", ORO],
  ["the American fund", US], ["the S&P 500 fund", US], ["my US stocks", US],
  ["the world fund", FID], ["the global equity fund", FID],
  ["the European fund", EUR], ["european equities", EUR],
  ["government bonds", BONOS], ["the bond fund", BONOS], ["the European government bond fund", BONOS], ["the Euro Stoxx fund", null],
  ["the emerging markets fund", null], ["the Japan fund", null], ["money market", null],
  // «shares» de un fondo son participaciones, no acciones
  ["my bond fund shares", BONOS], ["how many shares of the bond fund do I have", BONOS], ["my shares of the gold ETC", ORO], ["the gold ETF", ORO],
  ["the eurozone fund", [BONOS, CARM]], ["the euro area fund", [BONOS, CARM]],
  // francés
  ["le fonds de semi-conducteurs", SEMI],
  ["le fonds d'or", ORO], ["l'or", ORO],
  ["le fonds américain", US], ["les actions américaines", US],
  ["le fonds mondial", FID], ["le fonds monde", FID],
  ["le fonds européen", EUR], ["les actions européennes", EUR],
  ["les obligations d'État", BONOS], ["le fonds obligataire", BONOS],
  ["les marchés émergents", null], ["le fonds japonais", null], ["le fonds monétaire", null],
  ["le fonds de la zone euro", [BONOS, CARM]],
];

const SIN_FICHA: [string, Esperado][] = [
  // una palabra de rasgo que el producto no dice no se descuenta: el monetario de Amundi no es «el Amundi mundial»
  ["el Amundi mundial", AW], ["el iShares de oro", GOLD], ["el ETF de emergentes", VEM], ["the emerging markets ETF", VEM],
  ["el Vanguard japonés", VJAP], ["el ETF americano", SP], ["el Amundi europeo", AEU], ["el Amundi de emergentes", AEM],
  ["el ETF de oro", GOLD], ["the gold ETF", GOLD], ["my shares of the gold ETC", GOLD], ["el ETC", GOLD], ["my Microsoft shares", MSFT],
  ["el Vanguard de la zona euro", VEG], ["Vanguard Eurozone Government Bond", VEG], ["iShares Euro Government Bond", IEG],
  // por rasgos, sacados del nombre
  ["el de bolsa mundial", [AW, IDW, VDW, XW]], ["el de emergentes", [AEM, VEM]], ["les marchés émergents", [AEM, VEM]],
  ["el de Japón", VJAP], ["le fonds japonais", VJAP], ["el asiático", VPAC], ["the Pacific fund", VPAC], ["el europeo", AEU],
  ["el de la zona euro", [IEG, VEG]], ["the eurozone fund", [IEG, VEG]], ["le fonds de la zone euro", [IEG, VEG]], ["the euro area fund", [IEG, VEG]],
  ["el de bonos", [VBOND, IEG, VEG]],
  ["my bond fund shares", [VBOND, IEG, VEG]], ["el monetario", MM], ["le fonds monétaire", MM], ["money market", MM],
  ["el oro", GOLD], ["le fonds d'or", GOLD], ["el de salud", HC], ["the healthcare ETF", HC], ["las acciones americanas", SP],
  ["la plata", null], ["el de China", null],
];

const REVISOR: [string, Esperado][] = [
  // castellano
  ["el de bolsa mundial", [W, GLOBAL]], ["el mundial", [W, GLOBAL]], ["el global", [W, GLOBAL]], ["bolsa global", [W, GLOBAL]],
  ["el MSCI World", W], ["el ETF", W], ["el iShares", W], ["el EUNL", W],
  ["el Vanguard global", GLOBAL], ["el fondo global de Vanguard", GLOBAL], ["el fondo de bolsa global de Vanguard", GLOBAL],
  ["el de emergentes", EM], ["el fondo de emergentes", EM], ["el de Vanguard de emergentes", EM], ["mercados emergentes", EM],
  ["el de Apple", AAPL], ["mis acciones de Apple", AAPL], ["la acción americana", AAPL], ["la de EE. UU.", AAPL],
  ["el Vanguard", [GLOBAL, EM]], ["el indexado", [W, GLOBAL, EM]], ["renta variable", [W, AAPL, GLOBAL, EM]],
  ["el de Japón", null], ["el fondo de Vanguard de Japón", null], ["el oro", null], ["los bonos", null], ["el de bolsa europea", null],
  ["el S&P 500", null], ["el de Fidelity", null], ["el monetario", null], ["el de China", null],
  // inglés
  ["the world fund", [W, GLOBAL]], ["my global equity fund", [W, GLOBAL]],
  ["the emerging markets fund", EM], ["the Vanguard global fund", GLOBAL], ["the iShares ETF", W],
  ["the Apple shares", AAPL], ["the apple one", AAPL], ["my US stock", AAPL],
  ["the gold one", null], ["the semiconductor ETF", null], ["the bond fund", null], ["the European fund", null],
  // francés
  ["le fonds monde", [W, GLOBAL]], ["le fonds mondial", [W, GLOBAL]],
  ["le fonds des marchés émergents", EM], ["mes actions Apple", AAPL], ["l'ETF MSCI World", W], ["le fonds Vanguard global", GLOBAL],
  ["le fonds d'or", null], ["les obligations", null], ["le fonds japonais", null],
];

function comprobar(c: Cartera, t: string, e: Esperado) {
  const r = llamar(c, "resolve_instrument", { texto: t });
  if (e === null) {
    expect(r.datos.no_encontrado, `${t}: ${JSON.stringify(r.datos.candidatos)}`).toBe(true);
    // lo que solo comparte la gestora, la bolsa o «ETF» no es «relacionado por tema»
    return;
  }
  const cs = r.datos.candidatos;
  expect(cs, `${t}: ${JSON.stringify(r.datos)}`).toBeDefined();
  const primeros = cs.filter((x: any) => x.puntuacion === cs[0].puntuacion).map((x: any) => x.isin);
  if (typeof e === "string") {
    expect(primeros, t).toEqual([e]);
    expect(cs[0].no_coincide, t).toBeUndefined();
    return;
  }
  expect([...primeros].sort(), t).toEqual([...e].sort());
  // empate explicado: se dice que encajan igual, y en una búsqueda por rasgos, qué cumple cada uno
  expect(r.avisos.join(" "), t).toMatch(new RegExp(`encaja igual con ${e.length} productos`));
  // primero los que siguen en la cartera
  const abiertas = cs.slice(0, e.length).map((x: any) => x.abierta);
  expect(abiertas, t).toEqual([...abiertas].sort((a: boolean, b: boolean) => +b - +a));
}

describe("nombres coloquiales en castellano, inglés y francés", () => {
  let reto: Cartera;
  beforeAll(async () => {
    reto = await carteraReto();
  });

  it.each(RETO)("cartera del reto: «%s»", (t, e) => comprobar(reto, t, e));
  it.each(REVISOR)("cartera con un MSCI World, un global y un emergentes cerrado: «%s»", (t, e) => comprobar(revisor(), t, e));
  it.each(SIN_FICHA)("cartera de productos sin ficha en el catálogo: «%s»", (t, e) => comprobar(sinFicha(), t, e));

  it("las herramientas que aceptan un nombre trabajan con el producto bueno", () => {
    const c = sinFicha();
    expect(llamar(c, "get_transactions", { isin: "el iShares de oro" }).datos.movimientos.map((m: any) => m.isin)).toEqual([GOLD]);
    expect(llamar(c, "simulate_sale", { isin: "el Amundi mundial", participaciones: 1 }).datos.isin).toBe(AW);
  });
});

describe("búsqueda por rasgos (clase, región, tipo)", () => {
  it("«el de bolsa mundial» no da el fondo de emergentes ya cerrado: emergentes no es mundial", () => {
    const r = llamar(revisor(), "resolve_instrument", { texto: "el de bolsa mundial" });
    const cs = r.datos.candidatos;
    expect(cs.map((x: any) => x.isin)).not.toContain(EM);
    expect(cs.map((x: any) => x.encaja)).toEqual(["renta variable, global", "renta variable, global"]);
    expect(r.avisos.join(" ")).toMatch(/encaja igual con 2 productos \(iShares Core MSCI World.*; Vanguard Global Stock.*\): si habla de uno, pregúntale cuál antes de dar cifras; si habla de todos juntos, el total está en get_allocation/);
    // y las herramientas que buscan por nombre no eligen uno al azar
    expect(() => llamar(revisor(), "get_transactions", { isin: "el de bolsa mundial" })).toThrow(/puede ser varios productos/);
  });

  it("un producto cerrado se dice por su nombre, y en el empate va detrás del abierto", () => {
    const r = llamar(revisor(), "resolve_instrument", { texto: "el Vanguard" });
    expect(r.datos.candidatos.map((x: any) => [x.isin, x.abierta])).toEqual([[GLOBAL, true], [EM, false]]);
    expect(r.avisos.join(" ")).toMatch(/Vanguard Emerging Markets Stock Index Fund EUR Acc ya no está en la cartera \(abierta=false: se vendió o se traspasó entero\)/);
    expect(() => llamar(revisor(), "get_transactions", { isin: "el Vanguard" })).toThrow(/Vanguard Emerging Markets Stock Index Fund EUR Acc \(IE0031786696, ya cerrado\)/);
    const em = llamar(revisor(), "resolve_instrument", { texto: "el de emergentes" });
    expect(em.datos.candidatos.map((x: any) => x.isin)).toEqual([EM]);
    expect(em.avisos.join(" ")).toMatch(/ya no está en la cartera/);
  });

  it("gana el que cumple más rasgos; uno que dice otra cosa queda fuera", () => {
    const p = (t: string, nombre: string, tipo?: string) => parecido(t, "X", nombre, null, tipo).puntuacion;
    // todos antes que algunos: el ETF de bolsa americana cumple clase y región; el de un sector, no del todo
    expect(p("acciones americanas", "iShares Core S&P 500 UCITS ETF")).toBe(0.7);
    expect(p("acciones americanas", "iShares S&P 500 Information Technology Sector UCITS ETF")).toBeLessThan(0.7);
    expect(p("acciones americanas", "Apple Inc.")).toBeLessThan(0.7);
    expect(p("acciones americanas", "Apple Inc.")).toBeGreaterThanOrEqual(0.5);
    // lo que contradice descarta: renta fija frente a variable, emergentes frente a mundial, oro frente a plata
    expect(p("renta variable", "iShares Core Euro Government Bond UCITS ETF")).toBe(0);
    expect(p("los bonos", "iShares Core MSCI World UCITS ETF")).toBe(0);
    expect(p("el mundial", "iShares Core MSCI EM IMI UCITS ETF")).toBeLessThan(0.5);
    expect(p("el de emergentes", "Vanguard FTSE All-World UCITS ETF")).toBeLessThan(0.5);
    expect(p("la plata", "Invesco Physical Gold ETC")).toBeLessThan(0.5);
    expect(p("el oro", "iShares Gold Producers UCITS ETF")).toBeLessThan(0.5);
    expect(p("el oro", "Invesco Physical Gold ETC")).toBeGreaterThanOrEqual(0.5);
    // regiones nuevas, también dentro de otras: China está en Asia y en emergentes; Japón y España, no al revés
    expect(p("el de Japón", "Amundi MSCI Japan UCITS ETF")).toBe(0.7);
    expect(p("el de Japón", "iShares MSCI Pacific ex Japan UCITS ETF")).toBeLessThan(0.5);
    expect(p("el asiático", "iShares MSCI Pacific ex Japan UCITS ETF")).toBe(0.7);
    expect(p("el asiático", "Xtrackers MSCI China UCITS ETF")).toBe(0.6);
    expect(p("el de emergentes", "Xtrackers MSCI China UCITS ETF")).toBe(0.6);
    expect(p("el de China", "Xtrackers MSCI Emerging Markets UCITS ETF")).toBeLessThan(0.5);
    expect(p("el español", "Amundi IBEX 35 UCITS ETF")).toBe(0.7);
    expect(p("el europeo", "Amundi IBEX 35 UCITS ETF")).toBe(0.6);
    expect(p("el de España", "Amundi MSCI Europe UCITS ETF")).toBeLessThan(0.5);
    expect(p("the UK fund", "iShares Core FTSE 100 UCITS ETF (UK)")).toBe(0.7);
    expect(p("el monetario", "Amundi Euro Money Market Fund")).toBe(0.7);
    expect(p("el monetario", "Carmignac Sécurité", undefined)).toBe(0);
    expect(parecido("el de renta fija", "X", "Amundi Euro Money Market Fund", null).encaja).toBe("parte de renta fija");
    // sin ficha: «Index» en el nombre es un indexado, y un indexado de una región sin bonos ni oro, de bolsa
    expect(p("el indexado", "Amundi Index MSCI World AE-C")).toBe(0.7);
    expect(p("el de bolsa mundial", "iShares Developed World Index Fund (IE) D Acc EUR")).toBe(0.7);
  });

  it("compartir la región sí relaciona por tema; compartir solo la clase, no", async () => {
    const reto = await carteraReto();
    expect(llamar(reto, "resolve_instrument", { texto: "el ETF americano" }).datos.relacionados_por_tema.map((x: any) => x.isin)).toEqual([US]);
    expect(llamar(reto, "resolve_instrument", { texto: "las acciones de Apple" }).datos.relacionados_por_tema).toEqual([]);
  });
});
