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
  "Supone que no hay otras rentas del ahorro fuera de estos datos (otras cuentas, intereses, alquileres de capital), ni pérdidas de años anteriores por compensar, ni mínimo personal que caiga en la base del ahorro. " +
  "La base es el saldo de ganancias y pérdidas de las ventas que computan más los dividendos (rendimientos del capital mobiliario), compensados entre sí con el límite del 25 %. Los traspasos entre fondos no tributan. Para la declaración, que lo confirme su asesor.";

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
