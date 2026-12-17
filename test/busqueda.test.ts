import { beforeAll, describe, expect, it } from "vitest";
import { carteraReto, llamar } from "./ayuda.js";
import type { Cartera } from "../src/tools.js";

let c: Cartera;
beforeAll(async () => {
  c = await carteraReto();
});

const resolver = (t: string) => llamar(c, "resolve_instrument", { texto: t });
const isins = (t: string) => (resolver(t).datos.candidatos ?? []).map((x: any) => x.isin);

describe("identificar productos", () => {
  it("un producto de otra gestora no es el de la cartera aunque siga el mismo índice", () => {
    for (const t of ["iShares Core MSCI World", "Xtrackers MSCI World", "Amundi S&P 500", "SPDR S&P 500", "Invesco S&P 500", "Lyxor MSCI World", "Amundi MSCI Europe"]) {
      const r = resolver(t);
      expect(r.datos.no_encontrado, t).toBe(true);
      expect(r.avisos.join(" "), t).toMatch(/Ningún producto de la cartera es de .*: es otro producto/);
    }
    // y las herramientas que buscan por nombre no devuelven el fondo equivocado
    expect(() => llamar(c, "get_transactions", { isin: "iShares Core MSCI World" })).toThrow(/no es ningún producto/);
    expect(() => llamar(c, "simulate_sale", { isin: "Amundi S&P 500" })).toThrow(/no es ningún producto/);
  });

  it("una palabra que el producto no tiene («Patrimoine» frente a «Sécurité») no da el 0,95", () => {
    const r = resolver("Carmignac Patrimoine");
    expect(r.datos.no_encontrado).toBe(true);
    expect(r.avisos.join(" ")).toMatch(/no tiene «patrimoine»/);
    expect(() => llamar(c, "get_transactions", { isin: "Carmignac Patrimoine" })).toThrow(/no es ningún producto/);
    // si se parece bastante, sale con aviso y no se toma por ese en otras herramientas
    const v = resolver("MSCI World Value");
    expect(v.datos.candidatos[0].no_coincide).toEqual(["value"]);
    expect(v.avisos.join(" ")).toMatch(/puede ser otro producto/);
    expect(() => llamar(c, "get_transactions", { isin: "MSCI World Value" })).toThrow(/puede ser otro producto/);
  });

  it("los nombres propios siguen valiendo", () => {
    expect(isins("MSCI World")).toEqual(["IE00BYX5NX33"]);
    expect(isins("S&P 500")[0]).toBe("IE0032620787");
    expect(isins("Fidelity")).toEqual(["IE00BYX5NX33"]);
    expect(isins("carmignac")).toEqual(["FR0010149120"]);
    expect(isins("cuánto tengo en el de semiconductores")).toEqual(["IE00BMC38736"]);
    expect(isins("todo el Vanguard U.S. 500")[0]).toBe("IE0032620787");
    expect(llamar(c, "get_transactions", { isin: "el fondo de Vanguard de bolsa europea" }).datos.movimientos.every((m: any) => m.isin === "IE0007987708")).toBe(true);
  });

  it("región, clase y tipo dichos de palabra salen de la ficha", () => {
    for (const t of ["el de EEUU", "USA", "americano", "el de Estados Unidos", "fondo de EE.UU."]) expect(isins(t), t).toEqual(["IE0032620787"]);
    // renta variable: los cuatro de renta variable y ninguno de renta fija
    const rv = ["IE0032620787", "IE00BYX5NX33", "IE0007987708", "IE00BMC38736"];
    for (const t of ["renta variable", "acciones", "bolsa"]) expect(isins(t).sort(), t).toEqual([...rv].sort());
    expect(isins("gestión activa")).toEqual(["FR0010149120"]);
    expect(isins("el indexado")).not.toContain("FR0010149120");
    expect(isins("el indexado")).toContain("IE0007472115");
    expect(isins("semis")).toEqual(["IE00BMC38736"]);
    // la renta fija sigue saliendo primero con su alias
    expect(isins("los bonos")[0]).toBe("IE0007472115");
  });

  it("«letra» no se parece a «Xetra»", () => {
    const r = resolver("letra del tesoro");
    expect(r.datos.no_encontrado).toBe(true);
    expect(r.datos.relacionados_por_tema).toEqual([]);
  });
});
