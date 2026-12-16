import { describe, expect, it } from "vitest";
import { repasar } from "../src/core/ledger.js";
import type { Movimiento } from "../src/core/types.js";

const mov = (fila: number, fecha: string, tipo: Movimiento["tipo"], hoja: number | undefined, x: Partial<Movimiento> = {}): Movimiento => ({
  fila,
  fecha,
  tipo,
  isin: null,
  producto: "",
  participaciones: null,
  precio: null,
  divisa: "EUR",
  importe: 0,
  comision: 0,
  retencion: 0,
  saldoHoja: null,
  ...(hoja ? { hoja } : {}),
  ...x,
});
const apple = (participaciones: number, precio: number) => ({ isin: "US0378331005", producto: "Apple", participaciones, precio, importe: participaciones * precio });

describe("varios brókers", () => {
  // Bróker A compra 10 a 100 en enero; bróker B compra 10 a 200 en febrero y vende 10 a 300 en marzo.
  const movs = [
    mov(2, "2026-01-10", "Ingreso", undefined, { importe: 1000 }),
    mov(3, "2026-01-11", "Compra", undefined, apple(10, 100)),
    mov(2, "2026-02-10", "Ingreso", 1, { importe: 2000 }),
    mov(3, "2026-02-11", "Compra", 1, apple(10, 200)),
    mov(4, "2026-03-10", "Venta", 1, apple(10, 300)),
  ];

  it("una venta saca primero las participaciones más antiguas, aunque estén en otro bróker", () => {
    const { estado } = repasar(movs);
    expect(estado.ventas).toHaveLength(1);
    expect(estado.ventas[0].coste).toBe(1000);
    expect(estado.ventas[0].ganancia).toBe(2000);
    // quedan las de febrero, a 200
    expect(estado.lotes.get("US0378331005")).toMatchObject([{ fechaCompra: "2026-02-11", participaciones: 10, coste: 2000 }]);
    // el efectivo sigue siendo de cada cuenta: 0 en A y 3000 en B
    expect(estado.efectivo).toBe(3000);
  });

  it("a una fecha intermedia solo aplica lo anterior de todos los ficheros", () => {
    const { estado } = repasar(movs, "2026-02-28");
    expect(estado.ventas).toHaveLength(0);
    expect(estado.lotes.get("US0378331005")?.map((l) => l.participaciones)).toEqual([10, 10]);
    expect(estado.efectivo).toBe(0);
  });
});
