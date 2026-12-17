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
  ["el de la zona euro", [BONOS, CARM]],
  ["renta variable", [US, FID, EUR, SEMI]], ["acciones", [US, FID, EUR, SEMI]],
  ["el de emergentes", null], ["el de Japón", null], ["el asiático", null], ["el monetario", null], ["la plata", null],
  ["Apple", null], ["Tesla", null], ["iShares Core MSCI World", null], ["All World", null], ["Vanguard Emerging Markets", null],
  // inglés
  ["the semiconductor ETF", SEMI], ["my chip fund", SEMI],
  ["the gold one", ORO], ["my gold", ORO],
  ["the American fund", US], ["the S&P 500 fund", US], ["my US stocks", US],
  ["the world fund", FID], ["the global equity fund", FID],
  ["the European fund", EUR], ["european equities", EUR],
  ["government bonds", BONOS], ["the bond fund", BONOS],
  ["the emerging markets fund", null], ["the Japan fund", null], ["money market", null],
  // francés
  ["le fonds de semi-conducteurs", SEMI],
  ["le fonds d'or", ORO], ["l'or", ORO],
  ["le fonds américain", US], ["les actions américaines", US],
  ["le fonds mondial", FID], ["le fonds monde", FID],
  ["le fonds européen", EUR], ["les actions européennes", EUR],
  ["les obligations d'État", BONOS], ["le fonds obligataire", BONOS],
  ["les marchés émergents", null], ["le fonds japonais", null], ["le fonds monétaire", null],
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
  });
});
