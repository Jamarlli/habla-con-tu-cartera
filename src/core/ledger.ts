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
  captura?: string; // cuenta de la captura de la que sale (su coste es el valor en la captura, no el fiscal)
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
  /** Todos los fondos de destino (dos si llegó repartida). */
  isinesDestino: string[];
  /** Cada entrada que le llega: fondo, participaciones, fecha y fila. */
  destinos: { isin: string; participaciones: number; fecha: string; fila: number }[];
  productoDestino: string | null;
  participacionesSalida: number;
  participacionesEntrada: number | null;
  valorSalida: number;
  coste: number;
  plusvaliaDiferida: number; // valor de salida − coste heredado; no tributa
  lotes: Consumo[];
  /** Parte de lo traspasado que estaba en el Excel (menos de 1 si el fondo se compró antes de lo que cubre la hoja). */
  fraccionConocida: number;
  /** Parte de la salida que aún no ha llegado (una salida puede llegar repartida en dos fondos). */
  pendiente: number;
}

/** Valor de un traspaso que sigue en camino. */
export const valorEnCurso = (t: Traspaso) => t.valorSalida * t.fraccionConocida * t.pendiente;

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

const sumarDias = (f: string, n: number) => new Date(Date.parse(f + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

function diasEntre(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
}

/** Diferencia máxima de importe entre la salida y la entrada de un mismo traspaso (el valor se mueve unos días). */
export const MARGEN_TRASPASO = 0.15;
/** Días que la entrada puede ir fechada antes que la salida (fecha valor distinta). */
const DIAS_ANTES = 3;

/**
 * Empareja cada salida de traspaso con su entrada, de DIAS_ANTES antes a DIAS_TRASPASO después: la entrada libre
 * de importe más parecido (±MARGEN_TRASPASO) o, si no la hay, dos entradas que juntas sumen lo mismo (un fondo
 * repartido en dos). Devuelve, para cada entrada emparejada, su salida y qué parte de ella le llega.
 */
export function emparejarTraspasos(movs: Movimiento[]): { salidaDe: Map<number, { fila: number; parte: number }>; avisos: string[] } {
  const salidaDe = new Map<number, { fila: number; parte: number }>();
  const avisos: string[] = [];
  const cerca = (x: number, m: Movimiento) => Math.abs(x - m.importe) <= MARGEN_TRASPASO * m.importe;
  const salidas = movs.filter((m) => m.tipo === "Traspaso salida");
  const candidatas = (m: Movimiento) =>
    movs.filter(
      (e) =>
        e.tipo === "Traspaso entrada" &&
        e.isin !== m.isin &&
        !salidaDe.has(e.fila) &&
        diasEntre(m.fecha, e.fecha) >= -DIAS_ANTES &&
        diasEntre(m.fecha, e.fecha) <= DIAS_TRASPASO,
    );
  // a igual importe, mejor la que llega después de la salida y, luego, la más cercana en fecha
  const dif = (m: Movimiento, es: Movimiento[]) =>
    Math.abs(suma(es.map((e) => e.importe)) - m.importe) + 1e-6 * suma(es.map((e) => (e.fecha < m.fecha ? 100 : 0) + Math.abs(diasEntre(m.fecha, e.fecha))));
  const mejor = (m: Movimiento, opciones: Movimiento[][]) =>
    opciones.filter((es) => cerca(suma(es.map((e) => e.importe)), m)).reduce<Movimiento[] | undefined>((b, es) => (!b || dif(m, es) < dif(m, b) ? es : b), undefined);
  const emparejar = (m: Movimiento, es: Movimiento[]) => {
    const total = suma(es.map((e) => e.importe));
    for (const e of es) salidaDe.set(e.fila, { fila: m.fila, parte: total > 0 ? e.importe / total : 1 / es.length });
  };
  // Primero cada salida con una sola entrada; solo después, las que queden, con dos (un fondo repartido en dos),
  // para que un reparto no se lleve la entrada de otro traspaso.
  const sinPareja: Movimiento[] = [];
  for (const m of salidas) {
    const es = mejor(m, candidatas(m).map((e) => [e]));
    if (es) emparejar(m, es);
    else sinPareja.push(m);
  }
  for (const m of sinPareja) {
    const c = candidatas(m);
    const es = mejor(m, c.flatMap((a, k) => c.slice(k + 1).filter((b) => b.isin !== a.isin).map((b) => [a, b])));
    if (es) {
      emparejar(m, es);
      continue;
    }
    avisos.push(
      `Fila ${m.fila}: traspaso de salida de ${m.producto} (${m.fecha}) sin entrada de importe parecido en los ${DIAS_TRASPASO} días siguientes; mientras, cuenta como traspaso en curso y, pasado ese plazo, como traspaso a otra entidad (retirada en especie).`,
    );
  }
  for (const m of movs) {
    if (m.tipo === "Traspaso entrada" && !salidaDe.has(m.fila)) {
      avisos.push(
        `Fila ${m.fila}: traspaso de entrada en ${m.producto} sin salida de origen en la hoja; se trata como un traspaso desde otra entidad: cuenta como aportación (en especie) a su valor, no como ganancia.`,
      );
    }
  }
  return { salidaDe, avisos };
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

/** Participaciones que salen. Si se calcularon como importe / precio, el redondeo a céntimos no debe dejar restos ni sacar de más. */
function participacionesQueSalen(m: Movimiento, hay: number): number {
  const q = m.participaciones!;
  if (!m.estimadas || !m.precio) return q;
  // medio céntimo de redondeo en el importe, o una diezmilésima de lo que hay si las compras también se calcularon
  return Math.abs(q - hay) <= Math.max(0.006 / m.precio, hay * 1e-4) + EPS ? hay : q;
}

/** Regla de la columna «Movimiento efectivo» de la hoja. */
export function efectoEnEfectivo(m: Movimiento): number {
  switch (m.tipo) {
    case "Ingreso":
    case "Efectivo inicial":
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
  const hojas = [...new Set(movsTodos.map((m) => m.hoja ?? 0))];
  if (hojas.length < 2) return repasarHoja(movsTodos, hasta);
  // Cada fichero de movimientos es una cuenta con su efectivo, pero las participaciones de un mismo valor son una sola bolsa:
  // una venta saca primero las más antiguas, estén en el bróker que estén (FIFO por contribuyente, no por cuenta).
  // Por eso los ficheros se repasan a la vez, por fecha.
  const ultima = movsTodos[movsTodos.length - 1]?.fecha ?? null;
  const lotes = new Map<string, Lote[]>();
  const hs = hojas.map((h) => prepararHoja(movsTodos.filter((m) => (m.hoja ?? 0) === h), hasta, ultima, lotes));
  const sig = hs.map(() => 0);
  for (;;) {
    let k = -1;
    hs.forEach((h, j) => {
      const m = h.movs[sig[j]];
      if (m && (k < 0 || m.fecha < hs[k].movs[sig[k]].fecha)) k = j;
    });
    if (k < 0 || (hasta && hs[k].movs[sig[k]].fecha > hasta)) break;
    hs[k].paso(hs[k].movs[sig[k]++]);
  }
  const partes = hs.map((h) => h.cerrar());
  const e = partes[0].estado;
  for (const { estado: o } of partes.slice(1)) {
    for (const [isin, p] of o.precios) if (!e.precios.has(isin) || e.precios.get(isin)!.fecha < p.fecha) e.precios.set(isin, p);
    for (const [isin, n] of o.productos) if (!e.productos.has(isin)) e.productos.set(isin, n);
    e.efectivo += o.efectivo;
    e.aportaciones += o.aportaciones;
    e.retiradas += o.retiradas;
    e.comisiones += o.comisiones;
    e.retenciones += o.retenciones;
    e.dividendos += o.dividendos;
    e.filasAplicadas += o.filasAplicadas;
    e.aportacionesEspecie.push(...o.aportacionesEspecie);
    e.retiradasEspecie.push(...o.retiradasEspecie);
    e.ventas.push(...o.ventas);
    e.traspasos.push(...o.traspasos);
    e.enTransito.push(...o.enTransito);
  }
  const porFecha = <T extends { fecha: string }>(xs: T[]) => xs.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
  porFecha(e.aportacionesEspecie);
  porFecha(e.retiradasEspecie);
  porFecha(e.ventas);
  return { estado: e, avisos: partes.flatMap((p) => p.avisos) };
}

function repasarHoja(movsTodos: Movimiento[], hasta: string | null = null): Repaso {
  const h = prepararHoja(movsTodos, hasta, null, new Map());
  for (const m of h.movs) {
    if (hasta && m.fecha > hasta) break;
    h.paso(m);
  }
  return h.cerrar();
}

/**
 * Prepara el repaso de un fichero de movimientos (con las capturas, si es el primero): `paso` aplica cada uno de `movs` en orden
 * y `cerrar` da el resultado. `lotes` puede ser compartido con otros ficheros. `ultima`: la última fecha de todos los ficheros.
 */
function prepararHoja(movsTodos: Movimiento[], hasta: string | null, ultima: string | null, lotes: Map<string, Lote[]>) {
  const avisos: string[] = [];
  const otrasDivisas = movsTodos.filter((m) => m.divisa !== "EUR");
  if (otrasDivisas.length) {
    avisos.push(
      `ATENCIÓN, valoración incompleta: hay ${otrasDivisas.length} movimientos en otra divisa sin tipo de cambio (filas ${otrasDivisas.map((m) => m.fila).join(", ")}) y se excluyen de todos los cálculos. El patrimonio, el efectivo, las posiciones y la rentabilidad no los incluyen: no los des como el total de la cartera. Para incluirlos, el fichero necesita una columna con el tipo de cambio o con el importe en euros.`,
    );
  }
  const enEur = movsTodos.filter((m) => m.divisa === "EUR");
  // Las comprobaciones de la hoja (orden, saldos, traspasos) solo miran el Excel, no las capturas.
  const hoja = enEur.filter((m) => !m.origen);
  const { salidaDe, avisos: avisosPareja } = emparejarTraspasos(hoja);
  avisos.push(...avisosPareja);
  // Si la entrada de un traspaso va en la hoja antes que su salida (mismo día), se aplica después de la salida.
  const movs = enEur.filter((m) => !(m.tipo === "Traspaso entrada" && salidaDe.has(m.fila)));
  const recolocadas = new Set<number>();
  for (const m of enEur) {
    if (m.tipo !== "Traspaso entrada" || !salidaDe.has(m.fila)) continue;
    const i = movs.findIndex((x) => x.fila === salidaDe.get(m.fila)!.fila);
    // tras la salida y tras lo que haya entre medias hasta su fecha
    let j = i + 1;
    while (j < movs.length && (movs[j].fecha < m.fecha || (movs[j].fecha === m.fecha && enEur.indexOf(movs[j]) < enEur.indexOf(m)))) j++;
    if (enEur.indexOf(m) < enEur.indexOf(movs[i])) recolocadas.add(m.fila); // iba antes que su salida: su saldo es de otro momento
    movs.splice(j, 0, m);
  }

  const e: Estado = {
    hasta,
    lotes,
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
  // Las participaciones que tiene este fichero de cada valor. Con varios ficheros los lotes son comunes (FIFO conjunto),
  // pero cada uno solo saca las que tiene: si vende más, las que faltan son de antes de lo que cubre, no de otro bróker.
  const propias = new Map<string, number>();
  const entra = (isin: string, q: number) => propias.set(isin, (propias.get(isin) ?? 0) + q);
  const sacar = (m: Movimiento) => {
    const hay = propias.get(m.isin!) ?? 0;
    const q = participacionesQueSalen(m, hay);
    const toma = q - hay <= EPS ? q : hay;
    const r = consumir(lotesDe(m.isin!), toma);
    propias.set(m.isin!, Math.max(0, hay - (toma - r.falta)));
    return { q, consumos: r.consumos, falta: q - toma + r.falta };
  };
  const lotesDe = (isin: string) => {
    let l = e.lotes.get(isin);
    if (!l) e.lotes.set(isin, (l = []));
    return l;
  };
  // La hoja va en orden (de arriba abajo o de abajo arriba) si sus filas siguen el orden de las fechas.
  // (se mira antes de recolocar los traspasos del mismo día)
  const ordenHoja =
    hoja.every((m, i) => i === 0 || m.fila > hoja[i - 1].fila) || hoja.every((m, i) => i === 0 || m.fila < hoja[i - 1].fila);
  // Si la primera fila trae saldo y no cuadra con su movimiento, la hoja es un extracto con saldo inicial.
  if (ordenHoja && hoja[0] && hoja[0].saldoHoja !== null) {
    const inicial = hoja[0].saldoHoja - efectoEnEfectivo(hoja[0]);
    if (Math.abs(inicial) > 0.01) {
      e.efectivo = inicial;
      avisos.push(`La hoja empieza con un saldo de efectivo previo de ${inicial.toFixed(2)} €; se toma como saldo inicial (cuenta como patrimonio al empezar, no como aportación ni como ganancia).`);
    }
  }

  const sinCuentaDeEfectivo = !hoja.some((m) => m.tipo === "Ingreso" || m.tipo === "Retirada") && !hoja.some((m) => m.saldoHoja !== null);
  if (sinCuentaDeEfectivo && hoja.some((m) => m.tipo === "Compra")) {
    avisos.push("La hoja no trae ingresos ni retiradas: se entiende que el dinero de cada compra viene de fuera de la cuenta (cuenta como aportación).");
  }
  let avisadoNegativo = false;
  let efectivoCapturas = 0; // el saldo de la hoja del Excel no lo incluye
  const paso = (m: Movimiento) => {
    e.filasAplicadas++;
    // Un dividendo o un gasto no da precio ni cambia el nombre del producto.
    if (m.isin && (m.tipo === "Dividendo" || m.tipo === "Gasto")) {
      if (m.producto && !e.productos.has(m.isin)) e.productos.set(m.isin, m.producto);
    } else if (m.isin) {
      if (m.producto) e.productos.set(m.isin, m.producto);
      // Sin columna de precio vale el implícito: importe / participaciones.
      const precio = m.precio !== null && m.precio > 0 ? m.precio : m.participaciones ? m.importe / m.participaciones : null;
      if (precio !== null && precio > 0) e.precios.set(m.isin, { precio, fecha: m.fechaPrecio ?? m.fecha, fila: m.fila });
    }
    switch (m.tipo) {
      // De una captura: entran a su valor, como dinero que llega de fuera (en especie), no como ganancia.
      case "Posición inicial":
        entra(m.isin!, m.participaciones!);
        lotesDe(m.isin!).push({ isin: m.isin!, fechaCompra: m.fecha, participaciones: m.participaciones!, coste: m.importe, filaOrigen: m.fila, captura: m.origen });
        ordenarLotes(lotesDe(m.isin!));
        e.aportaciones += m.importe;
        e.aportacionesEspecie.push({ fila: m.fila, fecha: m.fecha, importe: m.importe, motivo: `posición de la captura (${m.origen})` });
        break;
      case "Efectivo inicial":
        e.efectivo += m.importe;
        e.aportaciones += m.importe;
        efectivoCapturas += m.importe;
        break;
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
        entra(m.isin!, m.participaciones!);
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
        const { q, consumos, falta } = sacar(m);
        if (falta) {
          avisos.push(
            `Fila ${m.fila}: se venden ${q} participaciones de ${m.producto} pero solo había ${q - falta}; la ganancia se calcula sobre las que había y las ${falta} que faltan se cuentan como aportación no en efectivo de ${((m.importe - m.comision) * (falta / q)).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € (su parte del importe de la venta), que sale en las aportaciones. Puede faltar historia (compras de antes de lo que cubre el fichero) o ser una venta en corto: pregunta al cliente.`,
          );
        }
        const coste = suma(consumos.map((c) => c.coste));
        e.ventas.push({
          fila: m.fila,
          fecha: m.fecha,
          isin: m.isin!,
          producto: m.producto,
          participaciones: q,
          importe: m.importe,
          comision: m.comision,
          retencion: m.retencion,
          coste,
          // si se vende más de lo que había, solo cuenta la parte del importe que corresponde a lo que había
          ganancia: (m.importe - m.comision) * ((q - falta) / q) - coste,
          lotes: consumos,
        });
        // Las que no estaban en la hoja (compradas antes de lo que cubre) entran como aportación, no como ganancia.
        if (falta) {
          const importe = (m.importe - m.comision) * (falta / q);
          e.aportaciones += importe;
          e.aportacionesEspecie.push({ fila: m.fila, fecha: m.fecha, importe, motivo: "venta de participaciones de antes de la hoja" });
        }
        break;
      }
      case "Traspaso salida": {
        const { q, consumos, falta } = sacar(m);
        if (falta) {
          avisos.push(
            `Fila ${m.fila}: el traspaso saca ${q} participaciones de ${m.producto} pero solo había ${q - falta}.`,
          );
        }
        const coste = suma(consumos.map((c) => c.coste));
        const fraccionConocida = (q - falta) / q;
        const t: Traspaso = {
          filaSalida: m.fila,
          filaEntrada: null,
          fechaSalida: m.fecha,
          fechaEntrada: null,
          isinOrigen: m.isin!,
          productoOrigen: m.producto,
          isinDestino: null,
          isinesDestino: [],
          destinos: [],
          productoDestino: null,
          participacionesSalida: q,
          participacionesEntrada: null,
          valorSalida: m.importe,
          coste,
          plusvaliaDiferida: m.importe * fraccionConocida - coste,
          lotes: consumos,
          fraccionConocida,
          pendiente: 1,
        };
        e.traspasos.push(t);
        // Sin entrada emparejada se queda «en curso»: su valor no desaparece del patrimonio.
        pendientes.set(m.fila, t);
        break;
      }
      case "Traspaso entrada": {
        const de = salidaDe.get(m.fila);
        const t = de ? pendientes.get(de.fila) : undefined;
        const destino = lotesDe(m.isin!);
        entra(m.isin!, m.participaciones!);
        if (!t) {
          destino.push({ isin: m.isin!, fechaCompra: m.fecha, participaciones: m.participaciones!, coste: m.importe, filaOrigen: m.fila });
          e.aportaciones += m.importe;
          e.aportacionesEspecie.push({ fila: m.fila, fecha: m.fecha, importe: m.importe, motivo: "traspaso desde otra entidad" });
        } else {
          const parte = de!.parte;
          t.pendiente -= parte;
          if (t.pendiente <= EPS) pendientes.delete(de!.fila);
          // si llega repartida en dos fondos, se queda con la primera fila y el primer ISIN, y junta los nombres
          t.filaEntrada ??= m.fila;
          t.fechaEntrada = m.fecha;
          t.isinDestino ??= m.isin!;
          t.isinesDestino.push(m.isin!);
          t.destinos.push({ isin: m.isin!, participaciones: m.participaciones!, fecha: m.fecha, fila: m.fila });
          t.productoDestino = t.productoDestino ? `${t.productoDestino} + ${m.producto}` : m.producto;
          t.participacionesEntrada ??= m.participaciones!; // las del primer fondo de destino
          const qSalida = suma(t.lotes.map((c) => c.participaciones));
          const conocidas = m.participaciones! * t.fraccionConocida;
          for (const c of t.lotes) {
            destino.push({
              isin: m.isin!,
              fechaCompra: c.fechaCompra,
              participaciones: qSalida > 0 ? (conocidas * c.participaciones) / qSalida : 0,
              coste: c.coste * parte,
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
    if (e.efectivo - efectivoCapturas < -0.01) {
      if (sinCuentaDeEfectivo) {
        // Hoja solo de operaciones: el dinero de cada compra viene de fuera (no del efectivo de una captura).
        const falta = efectivoCapturas - e.efectivo;
        e.aportaciones += falta;
        e.aportacionesEspecie.push({ fila: m.fila, fecha: m.fecha, importe: falta, motivo: "compra pagada desde fuera de la cuenta" });
        e.efectivo = efectivoCapturas;
      } else if (!avisadoNegativo) {
        avisadoNegativo = true;
        avisos.push(`Fila ${m.fila}: el efectivo queda en negativo (${(e.efectivo - efectivoCapturas).toFixed(2)} €) el ${m.fecha}; puede faltar algún ingreso en la hoja.`);
      }
    }
    if (ordenHoja && !m.origen && m.saldoHoja !== null && !recolocadas.has(m.fila) && Math.abs(m.saldoHoja - (e.efectivo - efectivoCapturas)) > 0.01) {
      avisos.push(
        `Fila ${m.fila}: el saldo de efectivo de la hoja (${m.saldoHoja.toFixed(2)}) no coincide con el recalculado (${(e.efectivo - efectivoCapturas).toFixed(2)}); se usa el recalculado.`,
      );
    }
  };
  const cerrar = (): Repaso => {
  if (!ordenHoja && !hasta) {
    const ultima = hoja[hoja.length - 1];
    if (ultima?.saldoHoja !== null && ultima && Math.abs(ultima.saldoHoja! - (e.efectivo - efectivoCapturas)) > 0.01) {
      avisos.push(
        `El saldo final de la hoja (${ultima.saldoHoja!.toFixed(2)}) no coincide con el recalculado (${(e.efectivo - efectivoCapturas).toFixed(2)}); se usa el recalculado.`,
      );
    }
  }
  // Una salida sin entrada pasado el plazo se fue a otra entidad: deja de estar «en curso» y cuenta como retirada,
  // con fecha del día en que se da por ida (así un periodo que empieza con ella en curso la ve salir).
  const ref = hasta ?? ultima ?? enEur[enEur.length - 1]?.fecha;
  for (const t of pendientes.values()) {
    if (ref && diasEntre(t.fechaSalida, ref) > DIAS_TRASPASO) {
      const importe = valorEnCurso(t);
      e.retiradas += importe;
      e.retiradasEspecie.push({ fila: t.filaSalida, fecha: sumarDias(t.fechaSalida, DIAS_TRASPASO + 1), importe });
    } else e.enTransito.push(t);
  }
  for (const [isin, l] of e.lotes) {
    if (suma(l.map((x) => x.participaciones)) <= EPS) e.lotes.delete(isin);
  }
  return { estado: e, avisos };
  };
  return { movs, paso, cerrar };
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
  const enTransito = suma(e.enTransito.map(valorEnCurso));
  return {
    invertido,
    efectivo: e.efectivo,
    enTransito,
    total: invertido + e.efectivo + enTransito,
    sinPrecio: ps.filter((p) => p.valor === null).map((p) => p.producto),
  };
}

export { diasEntre };
