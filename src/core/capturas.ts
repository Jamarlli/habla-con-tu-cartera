import { redondear2 } from "./movimientos.js";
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
  /** Avisos que se repiten mientras siga guardada (participaciones que no cuadran con el mercado por más de un 50 %). */
  avisos?: string[];
}

/** Totales de una captura: se suma sin redondear y se redondea al final. La diferencia con el total impreso es con la suma que más se acerca (con o sin efectivo). */
export function totalesCaptura(c: Captura) {
  const suma = c.posiciones.reduce((s, x) => s + x.valor_eur, 0);
  const conEfectivo = suma + (c.efectivo_eur ?? 0);
  const conGanancia = c.posiciones.filter((x) => x.ganancia_previa_eur !== null);
  const ganancia = conGanancia.length ? conGanancia.reduce((s, x) => s + x.ganancia_previa_eur!, 0) : null;
  const coste = conGanancia.length ? conGanancia.reduce((s, x) => s + x.valor_eur - x.ganancia_previa_eur!, 0) : null;
  const t = c.total_eur;
  const cercana = t === null ? null : Math.abs(conEfectivo - t) <= Math.abs(suma - t) ? conEfectivo : suma;
  return {
    suma_posiciones_eur: redondear2(suma),
    efectivo_eur: c.efectivo_eur === null ? null : redondear2(c.efectivo_eur),
    suma_con_efectivo_eur: redondear2(conEfectivo),
    total_impreso_eur: t === null ? null : redondear2(t),
    // con las cifras ya redondeadas, para que el aviso cuadre con lo que enseña
    diferencia_con_impreso_eur: t === null || cercana === null ? null : redondear2(redondear2(t) - redondear2(cercana)),
    ganancia_previa_eur: ganancia === null ? null : redondear2(ganancia),
    coste_previo_eur: coste === null ? null : redondear2(coste),
    ganancia_previa_pct: ganancia === null || !coste ? null : redondear2((ganancia / coste) * 100),
    // para el aviso: qué suma se comparó con el total impreso, y cuántas posiciones traían ganancia
    comparada_con_efectivo: cercana !== null && cercana !== suma,
    con_ganancia: conGanancia.length,
  };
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
