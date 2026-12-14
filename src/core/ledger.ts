import type { Movimiento } from "./types.js";

/** Por debajo de esto, unas participaciones cuentan como cero (restos de coma flotante). */
export const EPS = 1e-6;
/** Días naturales máximos entre la salida y la entrada de un traspaso. */
export const DIAS_TRASPASO = 31;

export interface Lote {
  isin: string;
  fechaCompra: string;
  participaciones: number;
  coste: number;
  filaOrigen: number; // fila de la compra original
  filaTraspaso?: number; // fila de la entrada, si el lote llegó por traspaso
}

export interface Consumo {
  fechaCompra: string;
  participaciones: number;
  coste: number;
  filaOrigen: number;
}

export interface Venta {
  fila: number;
  fecha: string;
  isin: string;
  producto: string;
  participaciones: number;
  importe: number;
  comision: number;
  retencion: number;
  coste: number;
  ganancia: number; // importe − comisión − coste (antes de retención)
  lotes: Consumo[];
}

export interface Traspaso {
  filaSalida: number;
  filaEntrada: number | null;
  fechaSalida: string;
  fechaEntrada: string | null;
  isinOrigen: string;
  productoOrigen: string;
  isinDestino: string | null;
  productoDestino: string | null;
  participacionesSalida: number;
  participacionesEntrada: number | null;
  valorSalida: number;
  coste: number;
  plusvaliaDiferida: number; // valor de salida − coste heredado; no tributa
  lotes: Consumo[];
  /** Parte de lo traspasado que estaba en el Excel (menos de 1 si el fondo se compró antes de lo que cubre la hoja). */
  fraccionConocida: number;
}

export interface Precio {
  precio: number;
  fecha: string;
  fila: number;
}

export interface Estado {
  hasta: string | null;
  lotes: Map<string, Lote[]>;
  efectivo: number;
  aportaciones: number;
  retiradas: number;
  comisiones: number;
  retenciones: number;
  dividendos: number;
  /** Traspasos de entrada desde otra entidad (o de participaciones que la hoja no tenía): dinero que entra en especie. */
  aportacionesEspecie: { fila: number; fecha: string; importe: number; motivo: string }[];
  /** Traspasos de salida sin entrada pasado el plazo: el valor se fue a otra entidad (retirada en especie). */
  retiradasEspecie: { fila: number; fecha: string; importe: number }[];
  ventas: Venta[];
  traspasos: Traspaso[];
  enTransito: Traspaso[];
  precios: Map<string, Precio>;
  productos: Map<string, string>;
  filasAplicadas: number;
}

export interface Repaso {
  estado: Estado;
  avisos: string[];
}

function diasEntre(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
}

/** Diferencia máxima de importe entre la salida y la entrada de un mismo traspaso (el valor se mueve unos días). */
export const MARGEN_TRASPASO = 0.15;
/** Días que la entrada puede ir fechada antes que la salida (fecha valor distinta). */
const DIAS_ANTES = 3;

/** Empareja cada salida de traspaso con la entrada libre de importe más parecido, de DIAS_ANTES antes a DIAS_TRASPASO después. */
export function emparejarTraspasos(movs: Movimiento[]): { pareja: Map<number, number>; avisos: string[] } {
  const pareja = new Map<number, number>(); // fila salida → fila entrada (y al revés)
  const avisos: string[] = [];
  movs.forEach((m) => {
    if (m.tipo !== "Traspaso salida") return;
    // también las del mismo día que vengan antes en la hoja
    const candidatas = movs.filter(
      (e) =>
        e.tipo === "Traspaso entrada" &&
        e.isin !== m.isin &&
        !pareja.has(e.fila) &&
        diasEntre(m.fecha, e.fecha) >= -DIAS_ANTES &&
        diasEntre(m.fecha, e.fecha) <= DIAS_TRASPASO &&
        Math.abs(e.importe - m.importe) <= MARGEN_TRASPASO * m.importe,
    );
    // La de importe más parecido (el valor se mueve unos días); a igualdad, la primera.
    const elegida = candidatas.reduce<Movimiento | undefined>(
      (mejor, e) => (!mejor || Math.abs(e.importe - m.importe) < Math.abs(mejor.importe - m.importe) ? e : mejor),
      undefined,
    );
    if (elegida) {
      pareja.set(m.fila, elegida.fila);
      pareja.set(elegida.fila, m.fila);
      return;
    }
    avisos.push(
      `Fila ${m.fila}: traspaso de salida de ${m.producto} (${m.fecha}) sin entrada de importe parecido en los ${DIAS_TRASPASO} días siguientes; mientras, cuenta como traspaso en curso y, pasado ese plazo, como traspaso a otra entidad (retirada en especie).`,
    );
  });
  for (const m of movs) {
    if (m.tipo === "Traspaso entrada" && !pareja.has(m.fila)) {
      avisos.push(
        `Fila ${m.fila}: traspaso de entrada en ${m.producto} sin salida de origen en la hoja; se trata como un traspaso desde otra entidad: cuenta como aportación (en especie) a su valor, no como ganancia.`,
      );
    }
  }
  return { pareja, avisos };
}

function ordenarLotes(l: Lote[]) {
  l.sort((a, b) => (a.fechaCompra < b.fechaCompra ? -1 : a.fechaCompra > b.fechaCompra ? 1 : a.filaOrigen - b.filaOrigen));
}

function consumir(lotes: Lote[], q: number): { consumos: Consumo[]; falta: number } {
  const consumos: Consumo[] = [];
  let resto = q;
  while (resto > EPS && lotes.length) {
    const l = lotes[0];
    const toma = Math.min(l.participaciones, resto);
    const coste = l.participaciones - toma <= EPS ? l.coste : (l.coste * toma) / l.participaciones;
    consumos.push({ fechaCompra: l.fechaCompra, participaciones: toma, coste, filaOrigen: l.filaOrigen });
    l.participaciones -= toma;
    l.coste -= coste;
    resto -= toma;
    if (l.participaciones <= EPS) lotes.shift();
  }
  return { consumos, falta: resto > EPS ? resto : 0 };
}

const suma = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Regla de la columna «Movimiento efectivo» de la hoja. */
export function efectoEnEfectivo(m: Movimiento): number {
  switch (m.tipo) {
    case "Ingreso":
      return m.importe;
    case "Retirada":
      return -m.importe;
    case "Compra":
      return -(m.importe + m.comision);
    case "Venta":
    case "Dividendo":
      return m.importe - m.comision - m.retencion;
    case "Gasto":
      return -(m.importe + m.comision);
    case "Retención":
      return -m.importe;
    default:
      return 0;
  }
}

/**
 * Reproduce los movimientos en orden hasta la fecha `hasta` (incluida).
 * Los movimientos deben venir ordenados por (fecha, fila), como los devuelve leerMovimientos.
 */
export function repasar(movsTodos: Movimiento[], hasta: string | null = null): Repaso {
  const avisos: string[] = [];
  const otrasDivisas = movsTodos.filter((m) => m.divisa !== "EUR");
  if (otrasDivisas.length) {
    avisos.push(
      `Hay ${otrasDivisas.length} movimientos en otra divisa (filas ${otrasDivisas.map((m) => m.fila).join(", ")}); se excluyen de todos los cálculos porque no se convierten divisas.`,
    );
  }
  const enEur = movsTodos.filter((m) => m.divisa === "EUR");
  const { pareja, avisos: avisosPareja } = emparejarTraspasos(enEur);
  avisos.push(...avisosPareja);
  // Si la entrada de un traspaso va en la hoja antes que su salida (mismo día), se aplica después de la salida.
  const movs = enEur.filter((m) => !(m.tipo === "Traspaso entrada" && pareja.has(m.fila)));
  for (const m of enEur) {
    if (m.tipo !== "Traspaso entrada" || !pareja.has(m.fila)) continue;
    const i = movs.findIndex((x) => x.fila === pareja.get(m.fila));
    // tras la salida y tras lo que haya entre medias hasta su fecha
    let j = i + 1;
    while (j < movs.length && (movs[j].fecha < m.fecha || (movs[j].fecha === m.fecha && enEur.indexOf(movs[j]) < enEur.indexOf(m)))) j++;
    movs.splice(j, 0, m);
  }

  const e: Estado = {
    hasta,
    lotes: new Map(),
    efectivo: 0,
    aportaciones: 0,
    retiradas: 0,
    comisiones: 0,
    retenciones: 0,
    dividendos: 0,
    aportacionesEspecie: [],
    retiradasEspecie: [],
    ventas: [],
    traspasos: [],
    enTransito: [],
    precios: new Map(),
    productos: new Map(),
    filasAplicadas: 0,
  };
  const pendientes = new Map<number, Traspaso>(); // fila salida → traspaso en curso
  const lotesDe = (isin: string) => {
    let l = e.lotes.get(isin);
    if (!l) e.lotes.set(isin, (l = []));
    return l;
  };
  // La hoja va en orden (de arriba abajo o de abajo arriba) si sus filas siguen el orden de las fechas.
  // (se mira antes de recolocar los traspasos del mismo día)
  const ordenHoja =
    enEur.every((m, i) => i === 0 || m.fila > enEur[i - 1].fila) || enEur.every((m, i) => i === 0 || m.fila < enEur[i - 1].fila);
  // Si la primera fila trae saldo y no cuadra con su movimiento, la hoja es un extracto con saldo inicial.
  if (ordenHoja && enEur[0] && enEur[0].saldoHoja !== null) {
    const inicial = enEur[0].saldoHoja - efectoEnEfectivo(enEur[0]);
    if (Math.abs(inicial) > 0.01) {
      e.efectivo = inicial;
      avisos.push(`La hoja empieza con un saldo de efectivo previo de ${inicial.toFixed(2)} €; se toma como saldo inicial (cuenta como patrimonio al empezar, no como aportación ni como ganancia).`);
    }
  }

  const sinCuentaDeEfectivo = !movs.some((m) => m.tipo === "Ingreso" || m.tipo === "Retirada") && !movs.some((m) => m.saldoHoja !== null);
  if (sinCuentaDeEfectivo && movs.some((m) => m.tipo === "Compra")) {
    avisos.push("La hoja no trae ingresos ni retiradas: se entiende que el dinero de cada compra viene de fuera de la cuenta (cuenta como aportación).");
  }
  let avisadoNegativo = false;
  for (const m of movs) {
    if (hasta && m.fecha > hasta) break;
    e.filasAplicadas++;
    // Un dividendo o un gasto no da precio ni cambia el nombre del producto.
    if (m.isin && (m.tipo === "Dividendo" || m.tipo === "Gasto")) {
      if (m.producto && !e.productos.has(m.isin)) e.productos.set(m.isin, m.producto);
    } else if (m.isin) {
      if (m.producto) e.productos.set(m.isin, m.producto);
      // Sin columna de precio vale el implícito: importe / participaciones.
      const precio = m.precio !== null && m.precio > 0 ? m.precio : m.participaciones ? m.importe / m.participaciones : null;
      if (precio !== null && precio > 0) e.precios.set(m.isin, { precio, fecha: m.fecha, fila: m.fila });
    }
    switch (m.tipo) {
      case "Ingreso":
        e.efectivo += m.importe;
        e.aportaciones += m.importe;
        break;
      case "Retirada":
        e.efectivo -= m.importe;
        e.retiradas += m.importe;
        break;
      case "Dividendo":
        e.efectivo += m.importe - m.comision - m.retencion;
        e.dividendos += m.importe;
        e.comisiones += m.comision;
        e.retenciones += m.retencion;
        break;
      case "Gasto": // importe negativo si es una devolución
        e.efectivo -= m.importe + m.comision;
        e.comisiones += m.importe + m.comision;
        break;
      case "Retención": // impuesto adelantado, en fila aparte
        e.efectivo -= m.importe;
        e.retenciones += m.importe;
        break;
      case "Compra":
        e.efectivo -= m.importe + m.comision;
        e.comisiones += m.comision;
        lotesDe(m.isin!).push({
          isin: m.isin!,
          fechaCompra: m.fecha,
          participaciones: m.participaciones!,
          coste: m.importe + m.comision,
          filaOrigen: m.fila,
        });
        ordenarLotes(lotesDe(m.isin!));
        break;
      case "Venta": {
        e.efectivo += m.importe - m.comision - m.retencion;
        e.comisiones += m.comision;
        e.retenciones += m.retencion;
        const { consumos, falta } = consumir(lotesDe(m.isin!), m.participaciones!);
        if (falta) {
          avisos.push(
            `Fila ${m.fila}: se venden ${m.participaciones} participaciones de ${m.producto} pero solo había ${m.participaciones! - falta}; la ganancia se calcula sobre las que había.`,
          );
        }
        const coste = suma(consumos.map((c) => c.coste));
        e.ventas.push({
          fila: m.fila,
          fecha: m.fecha,
          isin: m.isin!,
          producto: m.producto,
          participaciones: m.participaciones!,
          importe: m.importe,
          comision: m.comision,
          retencion: m.retencion,
          coste,
          // si se vende más de lo que había, solo cuenta la parte del importe que corresponde a lo que había
          ganancia: (m.importe - m.comision) * ((m.participaciones! - falta) / m.participaciones!) - coste,
          lotes: consumos,
        });
        // Las que no estaban en la hoja (compradas antes de lo que cubre) entran como aportación, no como ganancia.
        if (falta) {
          const importe = (m.importe - m.comision) * (falta / m.participaciones!);
          e.aportaciones += importe;
          e.aportacionesEspecie.push({ fila: m.fila, fecha: m.fecha, importe, motivo: "venta de participaciones de antes de la hoja" });
        }
        break;
      }
      case "Traspaso salida": {
        const { consumos, falta } = consumir(lotesDe(m.isin!), m.participaciones!);
        if (falta) {
          avisos.push(
            `Fila ${m.fila}: el traspaso saca ${m.participaciones} participaciones de ${m.producto} pero solo había ${m.participaciones! - falta}.`,
          );
        }
        const coste = suma(consumos.map((c) => c.coste));
        const fraccionConocida = (m.participaciones! - falta) / m.participaciones!;
        const t: Traspaso = {
          filaSalida: m.fila,
          filaEntrada: null,
          fechaSalida: m.fecha,
          fechaEntrada: null,
          isinOrigen: m.isin!,
          productoOrigen: m.producto,
          isinDestino: null,
          productoDestino: null,
          participacionesSalida: m.participaciones!,
          participacionesEntrada: null,
          valorSalida: m.importe,
          coste,
          plusvaliaDiferida: m.importe * fraccionConocida - coste,
          lotes: consumos,
          fraccionConocida,
        };
        e.traspasos.push(t);
        // Sin entrada emparejada se queda «en curso»: su valor no desaparece del patrimonio.
        pendientes.set(m.fila, t);
        break;
      }
      case "Traspaso entrada": {
        const filaSalida = pareja.get(m.fila);
        const t = filaSalida !== undefined ? pendientes.get(filaSalida) : undefined;
        const destino = lotesDe(m.isin!);
        if (!t) {
          destino.push({ isin: m.isin!, fechaCompra: m.fecha, participaciones: m.participaciones!, coste: m.importe, filaOrigen: m.fila });
          e.aportaciones += m.importe;
          e.aportacionesEspecie.push({ fila: m.fila, fecha: m.fecha, importe: m.importe, motivo: "traspaso desde otra entidad" });
        } else {
          pendientes.delete(filaSalida!);
          t.filaEntrada = m.fila;
          t.fechaEntrada = m.fecha;
          t.isinDestino = m.isin!;
          t.productoDestino = m.producto;
          t.participacionesEntrada = m.participaciones!;
          const qSalida = suma(t.lotes.map((c) => c.participaciones));
          const conocidas = m.participaciones! * t.fraccionConocida;
          for (const c of t.lotes) {
            destino.push({
              isin: m.isin!,
              fechaCompra: c.fechaCompra,
              participaciones: qSalida > 0 ? (conocidas * c.participaciones) / qSalida : 0,
              coste: c.coste,
              filaOrigen: c.filaOrigen,
              filaTraspaso: m.fila,
            });
          }
          // Lo que salió sin estar en la hoja (compras anteriores a lo que cubre) entra como aportación en especie.
          if (t.fraccionConocida < 1 - EPS) {
            const importe = m.importe * (1 - t.fraccionConocida);
            destino.push({ isin: m.isin!, fechaCompra: m.fecha, participaciones: m.participaciones! - conocidas, coste: importe, filaOrigen: m.fila, filaTraspaso: m.fila });
            e.aportaciones += importe;
            e.aportacionesEspecie.push({ fila: m.fila, fecha: m.fecha, importe, motivo: "traspaso de participaciones de antes de la hoja" });
          }
        }
        ordenarLotes(destino);
        break;
      }
    }
    if (e.efectivo < -0.01) {
      if (sinCuentaDeEfectivo) {
        // Hoja solo de operaciones: el dinero de cada compra viene de fuera.
        e.aportaciones += -e.efectivo;
        e.aportacionesEspecie.push({ fila: m.fila, fecha: m.fecha, importe: -e.efectivo, motivo: "compra pagada desde fuera de la cuenta" });
        e.efectivo = 0;
      } else if (!avisadoNegativo) {
        avisadoNegativo = true;
        avisos.push(`Fila ${m.fila}: el efectivo queda en negativo (${e.efectivo.toFixed(2)} €) el ${m.fecha}; puede faltar algún ingreso en la hoja.`);
      }
    }
    if (ordenHoja && m.saldoHoja !== null && Math.abs(m.saldoHoja - e.efectivo) > 0.01) {
      avisos.push(
        `Fila ${m.fila}: el saldo de efectivo de la hoja (${m.saldoHoja.toFixed(2)}) no coincide con el recalculado (${e.efectivo.toFixed(2)}); se usa el recalculado.`,
      );
    }
  }
  if (!ordenHoja && !hasta) {
    const ultima = movs[movs.length - 1];
    if (ultima?.saldoHoja !== null && ultima && Math.abs(ultima.saldoHoja! - e.efectivo) > 0.01) {
      avisos.push(
        `El saldo final de la hoja (${ultima.saldoHoja!.toFixed(2)}) no coincide con el recalculado (${e.efectivo.toFixed(2)}); se usa el recalculado.`,
      );
    }
  }
  // Una salida sin entrada pasado el plazo se fue a otra entidad: deja de estar «en curso» y cuenta como retirada.
  const ref = hasta ?? movs[movs.length - 1]?.fecha;
  for (const t of pendientes.values()) {
    if (ref && diasEntre(t.fechaSalida, ref) > DIAS_TRASPASO) {
      const importe = t.valorSalida * t.fraccionConocida;
      e.retiradas += importe;
      e.retiradasEspecie.push({ fila: t.filaSalida, fecha: t.fechaSalida, importe });
    } else e.enTransito.push(t);
  }
  for (const [isin, l] of e.lotes) {
    if (suma(l.map((x) => x.participaciones)) <= EPS) e.lotes.delete(isin);
  }
  return { estado: e, avisos };
}

export interface PosicionValorada {
  isin: string;
  producto: string;
  participaciones: number;
  coste: number;
  precio: number | null;
  fechaPrecio: string | null;
  valor: number | null;
  plusvalia: number | null;
  lotes: Lote[];
}

export function posiciones(e: Estado): PosicionValorada[] {
  const out: PosicionValorada[] = [];
  for (const [isin, l] of e.lotes) {
    const q = suma(l.map((x) => x.participaciones));
    const coste = suma(l.map((x) => x.coste));
    const p = e.precios.get(isin) ?? null;
    const valor = p ? q * p.precio : null;
    out.push({
      isin,
      producto: e.productos.get(isin) ?? isin,
      participaciones: q,
      coste,
      precio: p?.precio ?? null,
      fechaPrecio: p?.fecha ?? null,
      valor,
      plusvalia: valor === null ? null : valor - coste,
      lotes: l.map((x) => ({ ...x })),
    });
  }
  return out.sort((a, b) => (b.valor ?? 0) - (a.valor ?? 0));
}

/** Patrimonio = posiciones valoradas + efectivo + traspasos en curso (a su valor de salida). */
export function patrimonio(e: Estado): { invertido: number; efectivo: number; enTransito: number; total: number; sinPrecio: string[] } {
  const ps = posiciones(e);
  const invertido = suma(ps.map((p) => p.valor ?? 0));
  const enTransito = suma(e.enTransito.map((t) => t.valorSalida * t.fraccionConocida));
  return {
    invertido,
    efectivo: e.efectivo,
    enTransito,
    total: invertido + e.efectivo + enTransito,
    sinPrecio: ps.filter((p) => p.valor === null).map((p) => p.producto),
  };
}

export { diasEntre };
