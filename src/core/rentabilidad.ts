import type { Movimiento } from "./types.js";
import { diasEntre, patrimonio, repasar, type Estado } from "./ledger.js";

/** Cierre de mercado de un producto (el último en o antes de una fecha). */
export interface PrecioMercado {
  precio: number;
  fecha: string;
  fuente: string;
  oficial: boolean;
}

/** Precios de mercado para valorar a cualquier fecha; lo que no tenga, con el precio de su última operación. */
export interface AMercado {
  precio(isin: string, f: string): PrecioMercado | null;
  /** Último día con cierres que se puede pedir (ayer). */
  tope: string;
  /** TWR del periodo de get_performance, el mismo que da get_value_history. */
  twr?: number | null;
  /** De dónde salen los precios, para las fuentes de la respuesta. */
  fuentes?: { fichero: string }[];
  /** Productos sin cierre porque alguna fuente no ha respondido (puede ir bien si se vuelve a llamar). */
  sinRespuesta?: Set<string>;
}

/** El estado con cada producto a su cierre de mercado en `f` (si lo hay). */
export function aMercado(e: Estado, f: string, m?: AMercado): Estado {
  if (!m) return e;
  const precios = new Map(e.precios);
  for (const isin of e.lotes.keys()) {
    const p = m.precio(isin, f);
    if (p) precios.set(isin, { precio: p.precio, fecha: p.fecha, fila: 0 });
  }
  return { ...e, precios };
}


export interface Rentabilidad {
  desde: string;
  hasta: string;
  dias: number;
  patrimonioInicial: number;
  patrimonioFinal: number;
  aportaciones: number;
  retiradas: number;
  retenciones: number;
  ganancia: number; // antes de retenciones
  rentabilidadSimple: number | null; // ganancia / (patrimonio inicial + aportaciones)
  rentabilidadSobreNeto: number | null; // ganancia / (patrimonio inicial + aportaciones − retiradas)
  tir: number | null; // anual, si el periodo es de un año o más
  rentabilidadPeriodo: number | null; // equivalente de la TIR en el periodo
  metodo: string;
  avisos: string[];
}

/** Valor actual neto de flujos (importe, fecha) a la tasa r por cada `base` días. */
function van(flujos: [number, string][], r: number, base: number): number {
  const t0 = flujos[0][1];
  return flujos.reduce((acc, [x, f]) => acc + x / Math.pow(1 + r, diasEntre(t0, f) / base), 0);
}

/**
 * TIR por bisección: tasa por cada `base` días (365 = anual; los días del periodo = tasa del periodo).
 * Devuelve null si no hay cambio de signo en [-0.99, 100].
 */
export function xirr(flujos: [number, string][], base = 365): number | null {
  // Todo el mismo día: no hay tiempo con el que medir una tasa.
  if (flujos.every(([, f]) => f === flujos[0][1])) return null;
  let lo = -0.99;
  let hi = 100;
  let flo = van(flujos, lo, base);
  const fhi = van(flujos, hi, base);
  if (!Number.isFinite(flo) || !Number.isFinite(fhi) || flo * fhi > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fm = van(flujos, mid, base);
    if (Math.abs(fm) < 1e-9) return mid;
    if (flo * fm < 0) hi = mid;
    else {
      lo = mid;
      flo = fm;
    }
  }
  return (lo + hi) / 2;
}

function diaAnterior(f: string): string {
  const d = new Date(Date.parse(f + "T00:00:00Z") - 86400000);
  return d.toISOString().slice(0, 10);
}

/**
 * Rentabilidad entre `desde` (exclusive: se toma el patrimonio al cierre del día anterior) y `hasta` (inclusive).
 * Sin `desde`, empieza antes del primer movimiento (patrimonio inicial 0).
 */
export function rentabilidad(todos: Movimiento[], desde: string | null, hasta: string, m?: AMercado): Rentabilidad {
  const avisos: string[] = [];
  const movs = todos.filter((m) => m.divisa === "EUR");
  const primera = movs[0]?.fecha;
  if (!primera) throw new Error("No hay movimientos.");
  const inicio = desde && desde > primera ? desde : primera;
  if (desde && desde < primera) avisos.push(`La cartera empieza el ${primera}; se calcula desde esa fecha.`);
  if (inicio > hasta) throw new Error(`La fecha inicial (${inicio}) es posterior a la final (${hasta}).`);
  const corteInicial = diaAnterior(inicio);
  // Antes del primer movimiento el patrimonio es 0, salvo que la hoja traiga un saldo inicial de efectivo.
  const pIni = patrimonio(aMercado(repasar(todos, corteInicial).estado, corteInicial, m)).total;
  const fin = repasar(todos, hasta).estado;
  const pFin = patrimonio(aMercado(fin, hasta, m)).total;
  // Con patrimonio al empezar, el periodo arranca al cierre del día anterior (así un año natural son 365 días).
  // Sin patrimonio al empezar, desde el primer movimiento del periodo: los meses con la cuenta vacía no cuentan.
  const primeroEnPeriodo = movs.find((m) => m.fecha >= inicio && m.fecha <= hasta)?.fecha ?? inicio;
  const t0 = pIni !== 0 ? corteInicial : primeroEnPeriodo;
  if (pIni === 0 && primeroEnPeriodo > inicio) {
    avisos.push(`La cartera estaba vacía hasta el ${primeroEnPeriodo}: la TIR se mide desde ese día.`);
  }

  const enPeriodo = movs.filter((m) => m.divisa === "EUR" && m.fecha >= inicio && m.fecha <= hasta);
  const especie = fin.aportacionesEspecie.filter((a) => a.fecha >= inicio);
  const aportaciones =
    enPeriodo.filter((m) => m.tipo === "Ingreso" || m.tipo === "Efectivo inicial").reduce((a, m) => a + m.importe, 0) + especie.reduce((a, x) => a + x.importe, 0);
  const salidas = fin.retiradasEspecie.filter((a) => a.fecha >= inicio);
  const retiradas =
    enPeriodo.filter((m) => m.tipo === "Retirada").reduce((a, m) => a + m.importe, 0) + salidas.reduce((a, x) => a + x.importe, 0);
  const retenciones =
    enPeriodo.filter((m) => m.tipo === "Venta" || m.tipo === "Dividendo").reduce((a, m) => a + m.retencion, 0) +
    enPeriodo.filter((m) => m.tipo === "Retención").reduce((a, m) => a + m.importe, 0);
  const ganancia = pFin - pIni - (aportaciones - retiradas) + retenciones;

  const base = pIni + aportaciones;
  const rentabilidadSimple = base > 0 ? ganancia / base : null;
  const neto = pIni + aportaciones - retiradas;
  const rentabilidadSobreNeto = neto > 0 ? ganancia / neto : null;
  if (rentabilidadSimple === null) avisos.push("No se puede calcular la rentabilidad simple: no hay capital inicial ni aportaciones en el periodo.");

  // Flujos desde el punto de vista del inversor
  const flujos: [number, string][] = [];
  if (pIni > 0) flujos.push([-pIni, t0]);
  for (const m of enPeriodo) {
    if (m.tipo === "Ingreso" || m.tipo === "Efectivo inicial") flujos.push([-m.importe, m.fecha]);
    if (m.tipo === "Retirada") flujos.push([m.importe, m.fecha]);
    if ((m.tipo === "Venta" || m.tipo === "Dividendo") && m.retencion > 0) flujos.push([m.retencion, m.fecha]); // la retención es del inversor
    if (m.tipo === "Retención") flujos.push([m.importe, m.fecha]);
  }
  for (const a of especie) flujos.push([-a.importe, a.fecha]);
  for (const a of salidas) flujos.push([a.importe, a.fecha]);
  flujos.push([pFin, hasta]);
  flujos.sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  const dias = diasEntre(t0, hasta);
  // Se resuelve directamente la tasa del periodo (estable aunque el periodo sea corto) y de ahí la anual.
  const rentabilidadPeriodo = flujos.length >= 2 && dias > 0 ? xirr(flujos, dias) : null;
  if (rentabilidadPeriodo === null) avisos.push("La TIR no se puede calcular con estos flujos.");
  const anual = dias >= 365;
  const r = rentabilidadPeriodo === null ? null : Math.pow(1 + rentabilidadPeriodo, 365 / dias) - 1;
  if (!anual && r !== null) {
    avisos.push(`El periodo es de ${dias} días (menos de un año): se da la rentabilidad del periodo, no la anualizada, para no exagerarla.`);
  }

  const metodo =
    "Ganancia = patrimonio final − patrimonio inicial − (aportaciones − retiradas) + retenciones (son impuesto adelantado, no pérdida). " +
    (m
      ? "Patrimonio = posiciones valoradas con el cierre de mercado de cada fecha (el último publicado en o antes de ella; si no hay, el precio de su última operación) + efectivo + traspasos en curso. "
      : "Patrimonio = posiciones valoradas con el último precio de operación conocido + efectivo + traspasos en curso. ") +
    "Rentabilidad simple = ganancia / (patrimonio inicial + aportaciones); también sobre lo aportado neto de retiradas. " +
    "Los traspasos que llegan de otra entidad cuentan como aportación a su valor. " +
    "TIR = tasa interna de rentabilidad de los flujos del inversor (aportaciones, retiradas y valor final), base 365 días; pondera por el dinero y el tiempo que estuvo invertido.";

  return {
    desde: inicio,
    hasta,
    dias,
    patrimonioInicial: pIni,
    patrimonioFinal: pFin,
    aportaciones,
    retiradas,
    retenciones,
    ganancia,
    rentabilidadSimple,
    rentabilidadSobreNeto,
    tir: anual ? r : null,
    rentabilidadPeriodo,
    metodo,
    avisos,
  };
}
