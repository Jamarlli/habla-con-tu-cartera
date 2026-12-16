import type { Movimiento } from "./types.js";

/** Lo que había en una cuenta el día de una captura de pantalla, ya con ISIN y participaciones. */
export interface Captura {
  cuenta: string;
  fecha: string;
  posiciones: {
    isin: string;
    producto: string;
    participaciones: number;
    precio: number; // precio por participación con el que se valora (de la captura o de mercado)
    fecha_precio: string;
    valor_eur: number;
    ganancia_previa_eur: number | null; // la que enseñaba la captura; no entra en los cálculos
    participaciones_estimadas: boolean;
    tipo?: "fondo" | "etf" | "etc" | "accion"; // si se sabe (de la captura o de la fuente que dio el precio)
    mercado?: string; // MIC de la bolsa, si la captura lo dice
  }[];
  efectivo_eur: number | null;
  total_eur: number | null;
}

/** Primera fila de las capturas: así nunca chocan con las del Excel. */
export const FILA_CAPTURA = 100000;

export const ficheroCaptura = (cuenta: string) => `capturas/${cuenta}.json`;

/** Movimientos de las capturas: cada posición entra a su valor el día de la captura, y el efectivo, como efectivo. */
export function movimientosDeCapturas(capturas: Captura[]): Movimiento[] {
  const out: Movimiento[] = [];
  [...capturas]
    .sort((a, b) => a.cuenta.localeCompare(b.cuenta))
    .forEach((c, k) => {
      const base = FILA_CAPTURA * (k + 1);
      const origen = ficheroCaptura(c.cuenta);
      const comun = { divisa: "EUR", comision: 0, retencion: 0, saldoHoja: null, origen };
      c.posiciones.forEach((p, i) =>
        out.push({ ...comun, fila: base + i + 1, fecha: c.fecha, tipo: "Posición inicial", isin: p.isin, producto: p.producto, participaciones: p.participaciones, precio: p.precio, importe: p.valor_eur, ...(p.fecha_precio < c.fecha ? { fechaPrecio: p.fecha_precio } : {}) }),
      );
      if (c.efectivo_eur) out.push({ ...comun, fila: base, fecha: c.fecha, tipo: "Efectivo inicial", isin: null, producto: "", participaciones: null, precio: null, importe: c.efectivo_eur });
    });
  return out;
}
