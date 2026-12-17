/** Cuota orientativa del IRPF sobre la base del ahorro y regla de recompra de valores homogéneos (art. 33.5 f y g LIRPF). */

/** Escala del ahorro (estatal + autonómica, art. 66 y 76 LIRPF) desde 2025, tras la Ley 7/2024: hasta cada tope, el tipo. */
export const ESCALA_AHORRO: [number, number][] = [
  [6000, 0.19],
  [50000, 0.21],
  [200000, 0.23],
  [300000, 0.27],
  [Infinity, 0.3],
];

export const SUPUESTOS_IRPF =
  "Cuota orientativa con la escala del ahorro desde 2025 (19 % hasta 6.000 €, 21 % hasta 50.000 €, 23 % hasta 200.000 €, 27 % hasta 300.000 € y 30 % por encima; art. 66 y 76 LIRPF). " +
  "Supone que no hay otras rentas del ahorro fuera de estos datos (otras cuentas, intereses, alquileres de capital), ni pérdidas de años anteriores a estos datos por compensar, ni mínimo personal que caiga en la base del ahorro. " +
  "La base es el saldo de ganancias y pérdidas de las ventas que computan más los dividendos (rendimientos del capital mobiliario), compensados entre sí con el límite del 25 %; lo que quede negativo de un año de los datos se compensa en los 4 siguientes (art. 49 LIRPF). La pérdida que no computa por recompra se integra el año en que se venden las participaciones recompradas (art. 33.5 LIRPF). Los traspasos entre fondos no tributan. Para la declaración, que lo confirme su asesor.";

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Cuota de la escala del ahorro sobre una base. */
export function cuotaAhorro(base: number): number {
  let cuota = 0;
  let desde = 0;
  for (const [tope, tipo] of ESCALA_AHORRO) {
    if (base <= desde) break;
    cuota += (Math.min(base, tope) - desde) * tipo;
    desde = tope;
  }
  return cuota;
}

/** Base del ahorro: ganancias y pérdidas patrimoniales por un lado y dividendos por otro, con la compensación del 25 % (art. 49 LIRPF). */
export function baseAhorro(ganancias: number, dividendos: number) {
  let gp = ganancias;
  let rcm = dividendos;
  if (gp < 0 && rcm > 0) {
    const c = Math.min(-gp, 0.25 * rcm);
    gp += c;
    rcm -= c;
  } else if (rcm < 0 && gp > 0) {
    const c = Math.min(-rcm, 0.25 * gp);
    rcm += c;
    gp -= c;
  }
  return { base: Math.max(0, gp) + Math.max(0, rcm), perdidas_para_los_4_años_siguientes: Math.min(0, gp) + Math.min(0, rcm) };
}

/** Cuota, retenciones y lo que quedaría por pagar (positivo) o por devolver (negativo). */
export function irpfAhorro(ganancias: number, dividendos: number, retenciones: number) {
  const b = baseAhorro(ganancias, dividendos);
  const cuota = cuotaAhorro(b.base);
  return {
    base_del_ahorro_eur: r2(b.base),
    cuota_irpf_orientativa_eur: r2(cuota),
    retenciones_eur: r2(retenciones),
    diferencia_a_pagar_en_la_renta_eur: r2(r2(cuota) - r2(retenciones)),
    ...(b.perdidas_para_los_4_años_siguientes < 0 ? { perdidas_a_compensar_en_los_4_anios_siguientes_eur: r2(b.perdidas_para_los_4_años_siguientes) } : {}),
  };
}

/** Cotizado (ETF, ETC, acción: 2 meses) o no (fondo: 1 año); null si no se sabe el tipo. */
export function esCotizado(tipo: string | null): boolean | null {
  const t = (tipo ?? "").toLowerCase();
  if (t.startsWith("fondo")) return false;
  if (/^(etf|etc|etn|accion|acción)/.test(t)) return true;
  return null;
}

function masMeses(f: string, n: number): string {
  const [y, m, d] = f.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const yy = Math.floor(total / 12);
  const mm = (total % 12) + 1;
  const ultimo = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  return `${yy}-${String(mm).padStart(2, "0")}-${String(Math.min(d, ultimo)).padStart(2, "0")}`;
}

/** Ventana de la regla: de `meses` antes a `meses` después de la venta. */
export function ventanaRecompra(fecha: string, cotizado: boolean) {
  const meses = cotizado ? 2 : 12;
  return { desde: masMeses(fecha, -meses), hasta: masMeses(fecha, meses), plazo: cotizado ? "2 meses" : "1 año" };
}

/**
 * Parte de una pérdida que no computa: la proporción de participaciones vendidas que tienen homogéneas compradas
 * en la ventana y que siguen en cartera (`quedan`: lotes que siguen tras la venta y al final de los datos).
 */
export function perdidaNoComputable(perdida: number, vendidas: number, fecha: string, cotizado: boolean, quedan: { fechaCompra: string; participaciones: number }[]) {
  const v = ventanaRecompra(fecha, cotizado);
  const homogeneas = quedan.filter((l) => l.fechaCompra >= v.desde && l.fechaCompra <= v.hasta && l.fechaCompra !== "").reduce((s, l) => s + l.participaciones, 0);
  const parte = perdida < 0 && vendidas > 0 ? Math.min(1, homogeneas / vendidas) : 0;
  return { no_computable: parte > 0 ? perdida * parte : 0, homogeneas, ventana: v };
}

interface Porcion {
  fechaCompra: string;
  filaOrigen: number;
  participaciones: number;
}

/** Trozo de una pérdida diferida: se integra al vender esas homogéneas (`fecha`) o sigue diferido si están en cartera (null). */
export interface Integracion {
  fecha: string | null;
  filaOrigen: number;
  participaciones: number;
  importe: number;
}

export interface Recompra {
  no_computable: number;
  integraciones: Integracion[];
  ventana: ReturnType<typeof ventanaRecompra>;
}

/**
 * Regla de recompra sobre lo realizado: a cada venta con pérdida le asigna, por orden de compra, las homogéneas
 * compradas en la ventana que seguían en el patrimonio tras ella, y dice cuándo se transmiten (art. 33.5 LIRPF:
 * la pérdida se integra a medida que se transmiten). Cada homogénea sirve a una sola venta.
 */
export function asignarRecompras<V extends { isin: string; fecha: string; fila: number; participaciones: number; ganancia: number; lotes: Porcion[] }>(
  ventas: V[],
  finales: Map<string, Porcion[]>,
  cotizado: (isin: string) => boolean | null,
) {
  const out = new Map<V, Recompra>();
  const libres = new Map<string, (Porcion & { venta: string | null })[]>();
  const de = (isin: string) => libres.get(isin) ?? libres.set(isin, []).get(isin)!;
  for (const v of ventas) for (const l of v.lotes) de(v.isin).push({ ...l, venta: v.fecha });
  for (const [isin, ls] of finales) for (const l of ls) de(isin).push({ ...l, venta: null });
  for (const ls of libres.values()) ls.sort((a, b) => (a.fechaCompra < b.fechaCompra ? -1 : a.fechaCompra > b.fechaCompra ? 1 : a.filaOrigen - b.filaOrigen));
  const orden = [...ventas].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.fila - b.fila));
  for (const v of orden) {
    const cot = cotizado(v.isin);
    if (v.ganancia >= 0 || cot === null || v.participaciones <= 0) continue;
    const w = ventanaRecompra(v.fecha, cot);
    let falta = v.participaciones;
    const integraciones: Integracion[] = [];
    for (const p of de(v.isin)) {
      if (falta <= 1e-9) break;
      if (!p.fechaCompra || p.fechaCompra < w.desde || p.fechaCompra > w.hasta || (p.venta !== null && p.venta <= v.fecha) || p.participaciones <= 1e-9) continue;
      const t = Math.min(falta, p.participaciones);
      p.participaciones -= t;
      falta -= t;
      integraciones.push({ fecha: p.venta, filaOrigen: p.filaOrigen, participaciones: t, importe: (v.ganancia * t) / v.participaciones });
    }
    out.set(v, { no_computable: integraciones.reduce((s, i) => s + i.importe, 0), integraciones, ventana: w });
  }
  return out;
}

/** Saldo negativo pendiente de un año: de ganancias y pérdidas (gp) o de rendimientos del capital mobiliario (rcm). */
export interface Pendiente {
  anio: number;
  tipo: "gp" | "rcm";
  importe: number;
}

/**
 * Compensación de la base del ahorro año a año (art. 49 LIRPF): en cada año, el saldo negativo de ganancias y pérdidas
 * con el positivo de rendimientos hasta el 25 % (y al revés); lo que quede negativo, en los 4 años siguientes, en el
 * mismo orden: primero con el saldo positivo de su misma clase y después con el de la otra hasta el 25 %.
 */
export function compensarAños(años: { anio: number; gp: number; rcm: number }[]) {
  let pendientes: Pendiente[] = [];
  return [...años]
    .sort((a, b) => a.anio - b.anio)
    .map(({ anio, gp, rcm }) => {
      const lim = { gp: 0.25 * Math.max(0, gp), rcm: 0.25 * Math.max(0, rcm) };
      const usado = { gp: 0, rcm: 0 };
      const saldo = { gp, rcm };
      const otro = (t: "gp" | "rcm") => (t === "gp" ? "rcm" : "gp");
      let enElAño = 0;
      for (const t of ["gp", "rcm"] as const) {
        const o = otro(t);
        if (saldo[t] < 0 && saldo[o] > 0) {
          const x = Math.min(-saldo[t], saldo[o], lim[o] - usado[o]);
          saldo[t] += x;
          saldo[o] -= x;
          usado[o] += x;
          enElAño += x;
        }
      }
      const caducadas = pendientes.filter((p) => p.anio < anio - 4);
      pendientes = pendientes.filter((p) => p.anio >= anio - 4).sort((a, b) => a.anio - b.anio);
      const compensado: (Pendiente & { compensado: number })[] = [];
      for (const p of pendientes) {
        const o = otro(p.tipo);
        const x1 = Math.min(-p.importe, Math.max(0, saldo[p.tipo]));
        saldo[p.tipo] -= x1;
        p.importe += x1;
        const x2 = Math.min(-p.importe, Math.max(0, saldo[o]), Math.max(0, lim[o] - usado[o]));
        saldo[o] -= x2;
        usado[o] += x2;
        p.importe += x2;
        if (x1 + x2 > 0.005) compensado.push({ ...p, compensado: x1 + x2 });
      }
      pendientes = pendientes.filter((p) => p.importe < -0.005);
      for (const t of ["gp", "rcm"] as const) if (saldo[t] < -0.005) pendientes.push({ anio, tipo: t, importe: saldo[t] });
      return {
        anio,
        base: Math.max(0, saldo.gp) + Math.max(0, saldo.rcm),
        compensado_en_el_año: enElAño,
        compensado,
        pendientes: pendientes.map((p) => ({ ...p })),
        caducadas,
      };
    });
}
