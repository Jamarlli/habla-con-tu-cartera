/** Evolución diaria de la cartera con precios de mercado (F2) y qué pasó después de cada decisión (F3). */
import { DIAS_TRASPASO, EPS, patrimonio, valorEnCurso, type Estado } from "./core/ledger.js";
import { redondear2 } from "./core/movimientos.js";
import { aMercado, type AMercado } from "./core/rentabilidad.js";
import { SinPrecios, claseDe, ultimaHasta, type Clase, type Instrumento, type Operacion, type Precios, type Serie } from "./precios/index.js";
import type { Cartera } from "./tools.js";

const dia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const masDias = (f: string, n: number) => dia(Date.parse(f) + n * 86400_000);
const eur = (x: number) => Math.round(x * 100) / 100;
const pct = (x: number | null) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 10000) / 100);
const suma = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const fmtFecha = (f: string) => `${f.slice(8, 10)}-${f.slice(5, 7)}-${f.slice(0, 4)}`;
/** 1234.5 → «1.234,50» */
export const fmtEur = (x: number) => {
  const [e, d] = Math.abs(x).toFixed(2).split(".");
  return `${x < 0 ? "-" : ""}${e.replace(/\B(?=(\d{3})+$)/g, ".")},${d}`;
};
const esHabil = (f: string) => {
  const d = new Date(f + "T00:00:00Z").getUTCDay();
  return d !== 0 && d !== 6;
};

/** Fecha + n meses; si ese día no existe (31 de abril), el último del mes. */
export function masMeses(f: string, n: number): string {
  const [y, m, d] = f.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const yy = Math.floor(total / 12);
  const mm = (total % 12) + 1;
  const ultimo = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  return `${yy}-${String(mm).padStart(2, "0")}-${String(Math.min(d, ultimo)).padStart(2, "0")}`;
}

export function instrumento(c: Cartera, isin: string): Instrumento {
  const f = c.ficha(isin);
  return { isin, clase: claseDe(c.tipo(isin)), mercado: f?.mercado ?? c.deCaptura.get(isin)?.mercado, ticker: f?.ticker, vanguard: f?.vanguard };
}

export const NOMBRE_CLASE: Record<Clase, string> = { fondo: "fondo", etf: "ETF", etc: "ETC", accion: "acción" };

/** Sin ficha ni tipo no se sabe si es fondo, ETF o acción: se prueban las tres. */
export function clasesDe(c: Cartera, isin: string): Clase[] {
  const t = c.tipo(isin);
  return t ? [claseDe(t)] : ["fondo", "etf", "accion"];
}

/** Precios de las operaciones del Excel (no de las capturas), para comprobar la fuente. */
export function operaciones(c: Cartera, isin: string): Operacion[] {
  return c.movs
    .filter((m) => m.isin === isin && !m.origen && m.precio !== null && m.precio > 0 && ["Compra", "Venta", "Traspaso salida", "Traspaso entrada"].includes(m.tipo))
    .map((m) => ({ fecha: m.fecha, precio: m.precio!, divisa: m.divisa }));
}

export interface Mercado {
  series: Map<string, Serie>;
  fechas: Map<string, string[]>;
  errores: Map<string, string>;
  /** Los de `errores` porque alguna fuente no ha respondido. */
  sinRespuesta: Set<string>;
}

/**
 * Series de mercado de varios productos a la vez (lo que falle queda en `errores`). Con `plazoMs`, no se espera más:
 * lo que no ha llegado queda sin precio y se sigue pidiendo aparte (llena la caché y apunta las fuentes caídas para la próxima).
 */
export async function mercado(c: Cartera, precios: Precios, isins: string[], desde: string, hasta: string, plazoMs?: number): Promise<Mercado> {
  const m: Mercado = { series: new Map(), fechas: new Map(), errores: new Map(), sinRespuesta: new Set() };
  let cortado = false;
  const listos = new Set<string>();
  const todos = Promise.all(
    isins.map(async (isin) => {
      let sinRespuesta = false;
      const sinTipo = !c.tipo(isin);
      for (const clase of clasesDe(c, isin))
        try {
          const s = await precios.serie({ ...instrumento(c, isin), clase }, desde, hasta, operaciones(c, isin));
          // fuera del catálogo, el tipo es el de la búsqueda que ha encontrado el precio (Morningstar separa fondos, ETF y acciones)
          if (sinTipo) c.deMercado.set(isin, NOMBRE_CLASE[clase]);
          if (cortado) return;
          m.series.set(isin, s);
          m.fechas.set(isin, s.puntos.map((p) => p.fecha));
          m.errores.delete(isin);
          m.sinRespuesta.delete(isin);
          break;
        } catch (e) {
          if (cortado) return;
          // si alguna fuente no respondió, ese es el motivo que se da (vale la pena volver a intentarlo)
          const sr = e instanceof SinPrecios && e.sinRespuesta;
          if (!sinRespuesta || sr) m.errores.set(isin, (e as Error).message);
          if (sr) m.sinRespuesta.add(isin);
          sinRespuesta ||= sr;
        }
      listos.add(isin);
    }),
  );
  if (plazoMs === undefined) await todos;
  else {
    let t: ReturnType<typeof setTimeout> | undefined;
    const llega = await Promise.race([todos.then(() => true), new Promise<false>((r) => (t = setTimeout(() => r(false), plazoMs)))]);
    clearTimeout(t);
    if (!llega) {
      cortado = true;
      precios.segundoPlano?.(todos);
      for (const isin of isins)
        if (!listos.has(isin)) {
          m.errores.set(isin, `Las fuentes no han dado el precio de ${isin} en ${plazoMs / 1000} s: puede ser un fallo pasajero o que vayan lentas.`);
          m.sinRespuesta.add(isin);
        }
    }
  }
  return m;
}

/** Último precio de mercado en o antes de `f` (en euros), o null. */
export function precioEn(m: Mercado, isin: string, f: string): { fecha: string; precio: number } | null {
  const fs = m.fechas.get(isin);
  if (!fs) return null;
  const k = ultimaHasta(fs, f);
  if (!k) return null;
  const p = m.series.get(isin)!.puntos[fs.indexOf(k)];
  return { fecha: k, precio: p.precio_eur };
}

/** Los cierres de `m` como los usa el motor (get_positions, get_performance…). */
export function cierres(m: Mercado, tope: string, twr?: number | null): AMercado {
  return {
    tope,
    twr,
    precio: (isin, f) => {
      const p = precioEn(m, isin, f);
      const s = m.series.get(isin);
      return p && s ? { precio: p.precio, fecha: p.fecha, fuente: `${s.fuente} (${s.web})`, oficial: s.oficial } : null;
    },
    fuentes: [...m.series.values()].map((s) => ({ fichero: `${s.fuente} (${s.web})` })),
    sinRespuesta: m.sinRespuesta,
  };
}

/** Los cierres con que se valoran las posiciones de `pedida`: el último en o antes de esa fecha (como mucho, ayer). Todas las herramientas usan este. */
export async function cierresA(c: Cartera, p: Precios, pedida: string, plazoMs?: number): Promise<AMercado> {
  const tope = masDias(p.hoy(), -1);
  const f = pedida > tope ? tope : pedida;
  return cierres(await mercado(c, p, [...c.estado(pedida).lotes.keys()], masDias(f, -31), f, plazoMs), tope);
}

function resumenFuentes(c: Cartera, m: Mercado) {
  const out: Record<string, unknown> = {};
  for (const [isin, s] of m.series) {
    out[isin] = { producto: c.final.productos.get(isin) ?? isin, fuente: s.fuente, web: s.web, oficial: s.oficial, marca: s.marca, tramos: s.tramos, comprobacion: s.comprobacion, avisos: s.avisos };
  }
  for (const [isin, e] of m.errores) {
    out[isin] = { producto: c.final.productos.get(isin) ?? isin, marca: "ultima_operacion", motivo: e };
  }
  return out;
}

interface Foto {
  q: Map<string, number>;
  precioHoja: Map<string, number>;
  fechaHoja: Map<string, string>;
  efectivo: number;
  enCurso: number;
  aportado: number;
  entra: number; // aportaciones − retiradas − retenciones acumuladas (lo que el cliente ha metido neto)
  aportaciones: number;
  retiradas: number;
  retenciones: number;
}

function foto(e: Estado): Foto {
  const q = new Map<string, number>();
  for (const [isin, l] of e.lotes) {
    const n = suma(l.map((x) => x.participaciones));
    if (n > EPS) q.set(isin, n);
  }
  return {
    q,
    precioHoja: new Map([...e.precios].map(([k, v]) => [k, v.precio])),
    fechaHoja: new Map([...e.precios].map(([k, v]) => [k, v.fecha])),
    efectivo: e.efectivo,
    enCurso: suma(e.enTransito.map(valorEnCurso)),
    entra: e.aportaciones - e.retiradas - e.retenciones,
    aportaciones: e.aportaciones,
    retiradas: e.retiradas,
    retenciones: e.retenciones,
    aportado: e.aportaciones - e.retiradas, // como get_performance, sin las retenciones
  };
}

export interface PuntoValor {
  fecha: string;
  valor_eur: number;
  invertido_eur: number;
  efectivo_eur: number;
  traspasos_en_curso_eur: number;
  aportado_neto_eur: number;
  ganancia_eur: number;
  indice_twr: number;
  sin_mercado?: string[];
}

export interface Historia {
  desde: string;
  hasta: string;
  /** Valor al cierre del día anterior a `desde`. */
  inicial: number;
  /** Cierre desde el que cuenta el TWR: el día anterior a `desde` o, si la cartera empieza más tarde, el cierre en que empieza a tener valor. */
  baseTwr: string;
  /** Días del periodo, como get_performance y el oráculo (ver historia). */
  dias: number;
  diarios: PuntoValor[];
  mercado: Mercado;
  avisos: string[];
  /** Flujos del periodo, los mismos que usa la ganancia (entra = aportaciones − retiradas − retenciones). */
  flujos: { aportaciones: number; retiradas: number; retenciones: number };
  /** Lo que entró con cada captura en el periodo (ya está dentro de las aportaciones). */
  capturas: { cuenta: string; fecha: string; importe: number }[];
  /** Lo que vale cada posición en `hasta`, con el mismo precio que el valor final. */
  posiciones: { isin: string; producto: string; participaciones: number; precio_eur: number; fecha_precio: string | null; precio_de: "mercado" | "ultima_operacion"; valor_eur: number }[];
  /** La fecha más antigua del último precio de mercado de los productos que hay en `hasta`. */
  preciosAFecha: string | null;
  /** Si `hasta` es posterior a la fecha de los datos: lo que valía entonces y cuánto ha cambiado sin contar el dinero que entra o sale. */
  aFechaDeLosDatos?: {
    fecha: string;
    valor_eur: number;
    precios: string;
    flujos_desde_esa_fecha_eur: number;
    cambio_hasta_el_final_eur: number;
    cambio_hasta_el_final_pct: number | null;
  };
}

/**
 * Valor de la cartera cada día hábil de [desde, hasta] con precios de mercado.
 * Participaciones, efectivo y traspasos en curso salen del motor (repasar) en cada fecha en que algo cambia.
 */
export async function historia(c: Cartera, precios: Precios, desde: string, hasta: string): Promise<Historia> {
  const avisos: string[] = [];
  const base = masDias(desde, -1); // como get_performance: el patrimonio al cierre del día anterior
  // fechas en que cambia algo: movimientos, traspasos que se dan por idos y el día base
  const cambios = new Set<string>([base]);
  for (const m of c.movs) if (m.fecha >= desde && m.fecha <= hasta) cambios.add(m.fecha);
  for (const r of c.final.retiradasEspecie) if (r.fecha >= desde && r.fecha <= hasta) cambios.add(r.fecha);
  for (const t of c.final.enTransito) {
    const f = masDias(t.fechaSalida, DIAS_TRASPASO + 1);
    if (f >= desde && f <= hasta) cambios.add(f);
  }
  const fechasCambio = [...cambios].sort();
  const fotos = new Map(fechasCambio.map((f) => [f, foto(c.estado(f))]));

  const isins = [...new Set([...fotos.values()].flatMap((f) => [...f.q.keys()]))];
  const m = await mercado(c, precios, isins, masDias(desde, -10), hasta);
  for (const [isin, e] of m.errores) avisos.push(`${c.final.productos.get(isin) ?? isin}: ${e} Se valora con el precio de su última operación.`);

  const dias: string[] = [];
  for (let f = desde; f <= hasta; f = masDias(f, 1)) if (esHabil(f) || f === hasta) dias.push(f);

  const valorar = (f: string, fo: Foto) => {
    let invertido = 0;
    const sin: string[] = [];
    for (const [isin, q] of fo.q) {
      const p = precioEn(m, isin, f);
      if (p) invertido += q * p.precio;
      else {
        invertido += q * (fo.precioHoja.get(isin) ?? 0);
        sin.push(isin);
      }
    }
    return { invertido, sin, total: invertido + fo.efectivo + fo.enCurso };
  };

  const f0 = fotos.get(base)!;
  const v0 = valorar(base, f0).total;
  let vPrev = v0;
  let entraPrev = f0.entra;
  let indice = 100;
  // si al principio no vale nada, el TWR empieza el día en que entra el dinero: desde ese cierre si ese día no se mueve
  // (una captura valorada al cierre, o efectivo) y, si se mueve, desde el cierre anterior
  let baseTwr = base;
  let empezado = v0 > EPS;
  let fPrev = base;
  const diarios: PuntoValor[] = [];
  for (const f of dias) {
    const fo = fotos.get(ultimaHasta(fechasCambio, f)!)!;
    const v = valorar(f, fo);
    const flujo = fo.entra - entraPrev; // lo que entró (o salió) desde el día anterior, fines de semana incluidos
    if (vPrev + flujo > EPS) {
      if (!empezado) {
        empezado = true;
        baseTwr = Math.abs(v.total - (vPrev + flujo)) < 0.01 ? f : fPrev;
      }
      indice *= v.total / (vPrev + flujo);
    }
    fPrev = f;
    diarios.push({
      fecha: f,
      valor_eur: eur(v.total),
      invertido_eur: eur(v.invertido),
      efectivo_eur: eur(fo.efectivo),
      traspasos_en_curso_eur: eur(fo.enCurso),
      aportado_neto_eur: eur(fo.aportado - f0.aportado),
      ganancia_eur: eur(v.total - v0 - (fo.entra - f0.entra)),
      indice_twr: Math.round(indice * 100) / 100,
      ...(v.sin.length ? { sin_mercado: v.sin } : {}),
    });
    vPrev = v.total;
    entraPrev = fo.entra;
  }
  if (hasta > c.corte && c.corte) avisos.push(`Los movimientos llegan hasta el ${c.corte}: a partir de ahí se supone que la cartera no cambió (mismas participaciones y efectivo).`);

  const fin = fotos.get(ultimaHasta(fechasCambio, hasta)!)!;
  const flujos = { aportaciones: fin.aportaciones - f0.aportaciones, retiradas: fin.retiradas - f0.retiradas, retenciones: fin.retenciones - f0.retenciones };

  const porCaptura = new Map<string, { cuenta: string; fecha: string; importe: number }>();
  for (const x of c.movs)
    if (x.origen && x.fecha >= desde && x.fecha <= hasta && (x.tipo === "Posición inicial" || x.tipo === "Efectivo inicial")) {
      const k = `${x.origen}|${x.fecha}`;
      const y = porCaptura.get(k) ?? { cuenta: x.origen.replace(/^capturas\//, "").replace(/\.json$/, ""), fecha: x.fecha, importe: 0 };
      y.importe += x.importe;
      porCaptura.set(k, y);
    }

  const posiciones: Historia["posiciones"] = [...fin.q]
    .map(([isin, q]) => {
      const p = precioEn(m, isin, hasta);
      const precio = p ? p.precio : fin.precioHoja.get(isin) ?? 0;
      return {
        isin,
        producto: c.final.productos.get(isin) ?? isin,
        participaciones: Math.round(q * 1e6) / 1e6,
        precio_eur: Math.round(precio * 1e6) / 1e6,
        fecha_precio: p?.fecha ?? fin.fechaHoja.get(isin) ?? null,
        precio_de: p ? ("mercado" as const) : ("ultima_operacion" as const),
        valor_eur: eur(q * precio),
      };
    })
    .sort((a, b) => b.valor_eur - a.valor_eur);

  // fecha real de los precios: el último precio de mercado hasta `hasta` de cada producto que hay ese día
  const ultimos = [...fin.q.keys()].map((isin) => ({ isin, p: precioEn(m, isin, hasta) })).filter((x) => x.p);
  const fechas = [...new Set(ultimos.map((x) => x.p!.fecha))].sort().reverse();
  const preciosAFecha = fechas.at(-1) ?? null;
  if (fechas.length > 1) {
    const nombre = (isin: string) => c.final.productos.get(isin) ?? isin;
    const partes = fechas.map((f, i) => {
      const de = ultimos.filter((x) => x.p!.fecha === f);
      return `el ${fmtFecha(f)} (${i === 0 ? `${de.length} producto${de.length === 1 ? "" : "s"}` : de.map((x) => nombre(x.isin)).join(", ")})`;
    });
    avisos.push(`Precios hasta ${partes.slice(0, -1).join(", ")} y ${partes.at(-1)}.`);
  }

  let aFechaDeLosDatos: Historia["aFechaDeLosDatos"];
  const ult = diarios.at(-1);
  if (c.corte && hasta > c.corte && ult) {
    // con los mismos cierres que get_positions en esa fecha
    const am = await cierresA(c, precios, c.corte).catch(() => undefined);
    const sinCierre = [...c.final.lotes.keys()].filter((isin) => !am?.precio(isin, c.corte)).map((isin) => c.final.productos.get(isin) ?? isin);
    const valor = redondear2(patrimonio(aMercado(c.final, c.corte, am)).total);
    const flujosDesde = redondear2(fin.entra - foto(c.final).entra);
    const cambio = redondear2(ult.valor_eur - valor - flujosDesde);
    aFechaDeLosDatos = {
      fecha: c.corte,
      valor_eur: valor,
      precios: `el cierre de mercado de cada producto en esa fecha o el último anterior${sinCierre.length ? ` (sin cierre, al precio de su última operación: ${sinCierre.join(", ")})` : ""}; es el patrimonio_eur de get_positions sin fecha`,
      flujos_desde_esa_fecha_eur: flujosDesde,
      cambio_hasta_el_final_eur: cambio,
      cambio_hasta_el_final_pct: valor ? Math.round((cambio / valor) * 10000) / 100 : null,
    };
    avisos.push(
      (sinCierre.length
        ? `El cambio desde la fecha de los datos junta lo que se ha movido el mercado y, en ${sinCierre.join(", ")}, el paso del precio de su última operación al de mercado.`
        : "El cambio desde la fecha de los datos es lo que se ha movido el mercado.") +
        (flujosDesde ? " No cuenta el dinero que ha entrado o salido después (flujos_desde_esa_fecha_eur)." : ""),
    );
  }
  // días del periodo, como get_performance: desde el cierre anterior a `desde` o, si la cartera empieza vacía, desde su primer movimiento,
  // hasta `hasta` sin pasar del último cierre (ayer); un fin de semana cuenta, así un año natural son 365 días
  const ini = Math.abs(v0) > EPS ? base : (c.movs.find((x) => x.fecha >= desde && x.fecha <= hasta)?.fecha ?? desde);
  const ayer = masDias(precios.hoy(), -1);
  const nDias = Math.max(0, Math.round((Date.parse(hasta < ayer ? hasta : ayer) - Date.parse(ini)) / 86400_000));
  return { desde, hasta, inicial: eur(v0), baseTwr, dias: nDias, diarios, mercado: m, avisos, flujos, capturas: [...porCaptura.values()], posiciones, preciosAFecha, aFechaDeLosDatos };
}

export type Frecuencia = "diaria" | "semanal" | "mensual";

/**
 * Si hay más de `max` puntos: el último día hábil de cada semana y, si aún son muchos, de cada mes. Siempre el último.
 * Con `pedida`, esa frecuencia sin mirar cuántos salen.
 */
export function muestrear<T extends { fecha: string }>(ps: T[], max = 400, pedida?: Frecuencia): { puntos: T[]; frecuencia: Frecuencia } {
  if (pedida === "diaria" || (!pedida && ps.length <= max)) return { puntos: ps, frecuencia: "diaria" };
  const ultimoDe = (clave: (f: string) => string) => ps.filter((p, i) => i === ps.length - 1 || clave(ps[i + 1].fecha) !== clave(p.fecha));
  const semana = (f: string) => {
    const d = new Date(f + "T00:00:00Z");
    return dia(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400_000); // lunes de su semana
  };
  const sem = ultimoDe(semana);
  if (pedida === "semanal" || (!pedida && sem.length <= max)) return { puntos: sem, frecuencia: "semanal" };
  return { puntos: ultimoDe((f) => f.slice(0, 7)), frecuencia: "mensual" };
}

/**
 * La ganancia con los términos redondeados, para que la cuenta escrita cuadre al céntimo:
 * valor final − valor inicial − aportado + retirado + retenciones.
 */
function desglose(h: Historia, valorFinal: number, conMercado: boolean) {
  const aportaciones = redondear2(h.flujos.aportaciones);
  const retiradas = redondear2(h.flujos.retiradas);
  const retenciones = redondear2(h.flujos.retenciones);
  const ganancia = redondear2(valorFinal - h.inicial - aportaciones + retiradas + retenciones);
  let explicacion = conMercado
    ? `${fmtEur(valorFinal)} (valor final) − ${fmtEur(h.inicial)} (valor inicial, al cierre del ${fmtFecha(masDias(h.desde, -1))}) − ${fmtEur(aportaciones)} (aportado) + ${fmtEur(retiradas)} (retirado) + ${fmtEur(retenciones)} (retenciones) = ${fmtEur(ganancia)}`
    : "Sin precios de mercado de todos los productos: no se calcula la ganancia del periodo.";
  if (conMercado) for (const k of h.capturas) explicacion += `. De lo aportado, ${fmtEur(redondear2(k.importe))} € entraron con la captura de ${k.cuenta} del ${fmtFecha(k.fecha)}`;
  return { ganancia_en_el_periodo_eur: conMercado ? ganancia : null, aportaciones_eur: aportaciones, retiradas_eur: retiradas, retenciones_eur: retenciones, explicacion };
}

/** Mayor caída del índice TWR desde un máximo anterior (el peor momento sin contar aportaciones ni retiradas). */
export function caidaMaxima(base: { fecha: string; indice_twr: number; valor_eur: number }, ds: PuntoValor[]) {
  let pico = base;
  let peor: { pico: typeof base; valle: typeof base; pct: number } | null = null;
  for (const p of ds) {
    if (p.indice_twr > pico.indice_twr) pico = p;
    const x = p.indice_twr / pico.indice_twr - 1;
    if (x < 0 && (!peor || x < peor.pct)) peor = { pico, valle: p, pct: x };
  }
  if (!peor) return { caida_pct: 0, nota: "El índice TWR no ha bajado de ningún máximo anterior en el periodo." };
  const { pico: a, valle: b } = peor;
  const vuelta = ds.find((p) => p.fecha > b.fecha && p.indice_twr >= a.indice_twr);
  const punto = (p: typeof base) => ({ fecha: p.fecha, indice_twr: p.indice_twr, valor_eur: p.valor_eur });
  return {
    caida_pct: pct(peor.pct),
    pico: punto(a),
    valle: punto(b),
    recuperada: !!vuelta,
    fecha_recuperacion: vuelta?.fecha ?? null,
    nota: "Del índice TWR (valle ÷ pico − 1), sin contar aportaciones ni retiradas; valor_eur es lo que valía la cartera esos días.",
  };
}

/** Rentabilidad de un índice (con su ETF) o de un producto en el mismo periodo que el TWR de la cartera, y la diferencia. */
export async function compararCon(c: Cartera, precios: Precios, texto: string, base: string, hasta: string, twrPct: number | null) {
  const ref = indiceDe(texto);
  if (!ref) throw new Error(`No sé con qué comparar «${texto}»: da el ISIN de un fondo o ETF, o uno de estos índices: ${INDICES.map((i) => i.indice).join(", ")}.`);
  let serie: Serie | null = null;
  let motivo = "";
  for (const clase of ref.etf ? (["etf"] as Clase[]) : clasesDe(c, ref.isin))
    try {
      serie = await precios.serie({ ...instrumento(c, ref.isin), clase, ...(ref.etf ? { mercado: "XETR" } : {}) }, masDias(base, -10), hasta);
      break;
    } catch (e) {
      motivo = (e as Error).message;
    }
  const con = ref.etf ? `${ref.indice}, medido con el ${ref.etf} (${ref.isin}), un ETF que replica el índice y reinvierte los dividendos: no es el índice en sí` : `${c.final.productos.get(ref.isin) ?? ref.isin} (${ref.isin})`;
  const fs = serie?.puntos.map((p) => p.fecha) ?? [];
  const a = ultimaHasta(fs, base);
  const b = ultimaHasta(fs, hasta);
  if (!serie || !a || !b) return { comparacion: { con, isin: ref.isin, rentabilidad_pct: null, diferencia_puntos: null, motivo: serie ? `No hay precio de ${ref.isin} al cierre del ${fmtFecha(base)}.` : motivo }, serie };
  const pa = serie.puntos[fs.indexOf(a)].precio_eur;
  const pb = serie.puntos[fs.indexOf(b)].precio_eur;
  const r = pct(pb / pa - 1)!;
  return {
    comparacion: {
      con,
      isin: ref.isin,
      precio_inicial: { fecha: a, precio_eur: pa },
      precio_final: { fecha: b, precio_eur: pb },
      rentabilidad_pct: r,
      rentabilidad_cartera_twr_pct: twrPct,
      diferencia_puntos: twrPct === null ? null : Math.round((twrPct - r) * 100) / 100,
      fuente: serie.fuente,
      oficial: serie.oficial,
      nota: `Mismo periodo que el TWR de la cartera (del cierre del ${fmtFecha(base)} al ${fmtFecha(hasta)}). rentabilidad_pct = precio_final ÷ precio_inicial − 1, en euros; diferencia_puntos = TWR de la cartera − esa rentabilidad (positiva: la cartera lo ha hecho mejor).`,
    },
    serie,
  };
}

/** Índices que se pueden pedir por su nombre, cada uno con un ETF de acumulación que lo replica (cotiza en Xetra). */
export const INDICES: { claves: string[]; indice: string; isin: string; etf: string }[] = [
  { claves: ["msci world", "world"], indice: "MSCI World", isin: "IE00B4L5Y983", etf: "iShares Core MSCI World UCITS ETF (Acc)" },
  { claves: ["s&p 500", "s&p500", "sp500", "sp 500", "s and p 500"], indice: "S&P 500", isin: "IE00B5BMR087", etf: "iShares Core S&P 500 UCITS ETF (Acc)" },
  { claves: ["euro stoxx 50", "eurostoxx 50", "eurostoxx50", "euro stoxx"], indice: "EURO STOXX 50", isin: "IE00B53L3W79", etf: "iShares Core EURO STOXX 50 UCITS ETF (Acc)" },
  { claves: ["nasdaq 100", "nasdaq100", "nasdaq"], indice: "Nasdaq 100", isin: "IE00B53SZB19", etf: "iShares Nasdaq 100 UCITS ETF (Acc)" },
  { claves: ["msci acwi", "acwi"], indice: "MSCI ACWI", isin: "IE00B44Z5B48", etf: "SPDR MSCI ACWI UCITS ETF (Acc)" },
  { claves: ["ftse all-world", "ftse all world", "all-world", "all world"], indice: "FTSE All-World", isin: "IE00BK5BQT80", etf: "Vanguard FTSE All-World UCITS ETF (Acc)" },
  { claves: ["msci emerging markets", "emergentes", "msci em", "emerging markets"], indice: "MSCI Emerging Markets IMI", isin: "IE00BKM4GZ66", etf: "iShares Core MSCI EM IMI UCITS ETF (Acc)" },
];

/** «MSCI World» → su ETF; un ISIN → ese producto; si no, null. */
export function indiceDe(texto: string): { isin: string; indice: string | null; etf: string | null } | null {
  const t = texto.trim().toLowerCase().replace(/\s+/g, " ");
  const isin = texto.trim().toUpperCase();
  if (/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)) {
    const x = INDICES.find((i) => i.isin === isin);
    return { isin, indice: x?.indice ?? null, etf: x?.etf ?? null };
  }
  const x = INDICES.find((i) => i.claves.some((k) => t === k || t === `el ${k}` || t === `índice ${k}` || t === `indice ${k}`));
  return x ? { isin: x.isin, indice: x.indice, etf: x.etf } : null;
}

/** Por defecto la serie es corta (hasta 60 puntos) para que quepa en el contexto de cualquier asistente. */
export const TOPE_DIARIOS = 400;
export const TOPE_EVENTOS = 200;

export function valorHistorico(c: Cartera, h: Historia, pedida?: Frecuencia, soloResumen = false) {
  const avisos: string[] = [];
  const muestra = muestrear(h.diarios, 60, pedida);
  const { frecuencia } = muestra;
  let { puntos } = muestra;
  if (puntos.length > TOPE_DIARIOS && !soloResumen) {
    avisos.push(`La serie diaria tiene ${puntos.length} puntos: solo van los ${TOPE_DIARIOS} últimos (desde el ${fmtFecha(puntos[puntos.length - TOPE_DIARIOS].fecha)}). Para ver el resto, acorta el periodo con desde y hasta, o pide frecuencia semanal o mensual. El resumen es del periodo entero.`);
    puntos = puntos.slice(-TOPE_DIARIOS);
  }
  const ds = h.diarios;
  // máximo y mínimo, solo en días con cotización (no en festivos ni fines de semana, que repiten el día anterior)
  const cotiza = new Set([...h.mercado.fechas.values()].flat());
  const conCotizacion = ds.filter((p) => cotiza.has(p.fecha));
  const dm = conCotizacion.length ? conCotizacion : ds;
  const max = dm.reduce((a, p) => (p.valor_eur > a.valor_eur ? p : a), dm[0]);
  const min = dm.reduce((a, p) => (p.valor_eur < a.valor_eur ? p : a), dm[0]);
  const ult = ds[ds.length - 1];
  // ¿son de mercado todos los precios? Si falta alguno, ni TWR ni máximo, mínimo, caída o ganancia del periodo
  const sinMercado = new Set([...h.mercado.errores.keys(), ...ds.flatMap((p) => p.sin_mercado ?? [])]);
  const preciosDeMercado = !sinMercado.size ? "todos" : h.mercado.series.size ? "parte" : "ninguno";
  const conMercado = preciosDeMercado === "todos";
  if (!conMercado) {
    const nombres = [...sinMercado].map((i) => c.final.productos.get(i) ?? i).join(", ");
    avisos.unshift(
      `Faltan precios de mercado (${preciosDeMercado === "ninguno" ? "de todos los productos" : `de ${nombres}`}): ${preciosDeMercado === "ninguno" ? "se valoran" : "se valoran esos"} con el precio de su última operación, y no se dan la rentabilidad (TWR), el máximo, el mínimo, la caída máxima ni la ganancia del periodo. Dilo así y vuelve a intentarlo más tarde.`,
    );
  }
  const base = masDias(h.desde, -1);
  const dias = h.dias;
  const twr = ult ? ult.indice_twr / 100 - 1 : null;
  const todos = c.movs
    // la entrada de un traspaso ya sale con su salida; la que viene de otra entidad sí se muestra
    .filter((m) => m.fecha >= h.desde && m.fecha <= h.hasta && m.divisa === "EUR" && !(m.tipo === "Traspaso entrada" && c.final.traspasos.some((t) => t.destinos.some((d) => d.fila === m.fila))));
  if (todos.length > TOPE_EVENTOS && !soloResumen) avisos.push(`Hay ${todos.length} movimientos en el periodo: en eventos van los ${TOPE_EVENTOS} más recientes. Para los anteriores, acorta el periodo o usa get_transactions.`);
  const eventos = todos
    .slice(-TOPE_EVENTOS)
    .map((m) => {
      const t = m.tipo === "Traspaso salida" ? c.final.traspasos.find((x) => x.filaSalida === m.fila) : null;
      return {
        fecha: m.fecha,
        tipo: m.tipo === "Traspaso salida" ? "Traspaso" : m.tipo,
        producto: t ? `${m.producto} → ${t.productoDestino ?? "en curso"}` : m.producto || null,
        importe_eur: eur(m.importe),
      };
    });
  return {
    desde: h.desde,
    hasta: h.hasta,
    frecuencia,
    precios_de_mercado: preciosDeMercado,
    resumen: ult
      ? {
          valor_inicial_eur: h.inicial,
          valor_inicial_a_fecha: base,
          valor_final_eur: ult.valor_eur,
          posiciones: h.posiciones,
          efectivo_eur: ult.efectivo_eur,
          traspasos_en_curso_eur: ult.traspasos_en_curso_eur,
          aportado_neto_en_el_periodo_eur: ult.aportado_neto_eur,
          ...desglose(h, ult.valor_eur, conMercado),
          rentabilidad_twr_pct: conMercado ? pct(twr) : null,
          // anualizada solo con un año o más: con menos, extrapolar engaña
          rentabilidad_twr_anual_pct: conMercado && dias >= 365 ? pct(Math.pow(1 + twr!, 365 / dias) - 1) : null,
          dias_del_periodo: dias,
          maximo: conMercado ? { fecha: max.fecha, valor_eur: max.valor_eur } : null,
          minimo: conMercado ? { fecha: min.fecha, valor_eur: min.valor_eur, nota: "Solo el valor más bajo en euros (depende del dinero que había); el peor momento es caida_maxima." } : null,
          caida_maxima: conMercado ? caidaMaxima({ fecha: base, indice_twr: 100, valor_eur: h.inicial }, ds) : null,
          precios_a_fecha: h.preciosAFecha,
          ...(h.aFechaDeLosDatos ? { a_fecha_de_los_datos: conMercado ? h.aFechaDeLosDatos : { ...h.aFechaDeLosDatos, cambio_hasta_el_final_eur: null, cambio_hasta_el_final_pct: null } } : {}),
        }
      : null,
    puntos,
    precios: resumenFuentes(c, h.mercado),
    eventos,
    avisos,
  };
}

/** Tope de la respuesta con la serie (JSON con sangría de 1, como la envía el servidor): cabe holgada en los 25.000 tokens de salida de Claude Code. */
export const TOPE_CARACTERES = 45_000;

/**
 * Si la serie no cabe: primero fuera los movimientos (están en get_transactions) y, si aún no cabe, solo los puntos más recientes.
 * Añade a `avisos` lo que se ha quitado (y quita el aviso del tope de 400 puntos, que ya no vale).
 */
export function recortarATamano<T extends { puntos: { fecha: string }[]; eventos?: unknown[] }>(datos: T, avisos: string[], tope = TOPE_CARACTERES): T {
  const largo = (x: unknown) => JSON.stringify(x, null, 1).length;
  if (largo(datos) <= tope) return datos;
  let out = datos;
  if (datos.eventos?.length) {
    const { eventos, ...resto } = datos;
    out = resto as T;
    let movs = eventos.length;
    for (let i = avisos.length - 1; i >= 0; i--) if (avisos[i].startsWith(`Hay `) && avisos[i].includes(`en eventos van`)) movs = Number(avisos.splice(i, 1)[0].match(/^Hay (\d+)/)![1]);
    avisos.push(`Para que la respuesta no sea demasiado larga, no van los ${movs} movimientos del periodo (eventos): pídelos con get_transactions.`);
  }
  const n = out.puntos.length;
  const total = largo(out);
  if (total > tope && n > 1) {
    const porPunto = largo(out.puntos) / n;
    const k = Math.max(1, Math.min(n - 1, Math.floor((tope - (total - largo(out.puntos))) / porPunto)));
    const puntos = out.puntos.slice(-k);
    // si ya se había quedado en 400, la serie entera es la que decía ese aviso
    let todos = n;
    for (let i = avisos.length - 1; i >= 0; i--) if (avisos[i].startsWith(`La serie diaria tiene `)) todos = Number(avisos.splice(i, 1)[0].match(/^La serie diaria tiene (\d+)/)![1]);
    avisos.push(
      `La serie tiene ${todos} puntos y no cabe entera en la respuesta: solo van los ${k} últimos (desde el ${fmtFecha(puntos[0].fecha)}). Para ver el resto, acorta el periodo con desde y hasta, o pide frecuencia semanal o mensual. El resumen es del periodo entero.`,
    );
    out = { ...out, puntos };
  }
  return out;
}

export type Veredicto = "a favor" | "en contra" | "neutro" | "sin juzgar";
const UMBRAL = 0.02;
const HORIZONTES = [1, 3, 6, 12];

/** Qué pasó después de cada decisión: compras, ventas, traspasos y retiradas. */
export async function evaluarDecisiones(
  c: Cartera,
  precios: Precios,
  o: { desde?: string; hasta?: string; producto?: string; tipos?: string[]; fecha_final?: string },
) {
  const avisos: string[] = [];
  // una fecha final futura no tiene precios: se compara con el último cierre, y se dice
  const futura = o.fecha_final && o.fecha_final > precios.hoy() ? o.fecha_final : null;
  if (futura) o = { ...o, fecha_final: undefined };
  const tipos = new Set(o.tipos?.length ? o.tipos : ["compra", "venta", "traspaso", "retirada"]);
  if (o.producto) tipos.delete("retirada");
  const dentro = (f: string) => (!o.desde || f >= o.desde) && (!o.hasta || f <= o.hasta) && (!o.fecha_final || f <= o.fecha_final);
  const delProducto = (...isins: (string | null)[]) => !o.producto || isins.includes(o.producto);

  type D = { fecha: string; tipo: string; isins: string[]; hacer: () => Record<string, unknown> };
  const ds: D[] = [];
  const hoy = precios.hoy();
  const finalPedido = o.fecha_final ?? masDias(hoy, -1);

  for (const mv of c.movs) {
    if (mv.origen || !mv.isin || mv.divisa !== "EUR" || !dentro(mv.fecha)) continue; // como el motor: solo lo que está en euros
    const precio = mv.precio && mv.precio > 0 ? mv.precio : mv.participaciones ? Math.round((mv.importe / mv.participaciones) * 1e6) / 1e6 : null;
    if (mv.tipo === "Compra" && tipos.has("compra") && delProducto(mv.isin)) ds.push({ fecha: mv.fecha, tipo: "compra", isins: [mv.isin], hacer: () => compraOVenta(mv.fecha, "compra", mv.isin!, mv.producto, mv.participaciones!, mv.importe + mv.comision, precio, [mv.fila]) });
  }
  for (const v of c.final.ventas) {
    if (tipos.has("venta") && dentro(v.fecha) && delProducto(v.isin)) ds.push({ fecha: v.fecha, tipo: "venta", isins: [v.isin], hacer: () => compraOVenta(v.fecha, "venta", v.isin, v.producto, v.participaciones, v.importe - v.comision, Math.round((v.importe / v.participaciones) * 1e6) / 1e6 || null, [v.fila], { ganancia_de_la_venta_eur: eur(v.ganancia) }) });
  }
  for (const t of c.final.traspasos) {
    if (tipos.has("traspaso") && dentro(t.fechaSalida) && delProducto(t.isinOrigen, ...t.isinesDestino)) ds.push({ fecha: t.fechaSalida, tipo: "traspaso", isins: [t.isinOrigen, ...t.isinesDestino], hacer: () => traspaso(t) });
  }
  const retiradas = tipos.has("retirada") ? c.movs.filter((mv) => mv.tipo === "Retirada" && mv.divisa === "EUR" && !mv.origen && dentro(mv.fecha)) : [];
  for (const r of retiradas) ds.push({ fecha: r.fecha, tipo: "retirada", isins: [], hacer: () => retirada(r.fecha, r.importe, r.fila) });

  ds.sort((a, b) => a.fecha.localeCompare(b.fecha));
  const TOPE = 100;
  const elegidas = ds.length > TOPE ? ds.slice(-TOPE) : ds;
  if (ds.length > TOPE) avisos.push(`Hay ${ds.length} decisiones; se muestran las ${TOPE} más recientes. Filtra por fechas, producto o tipo para ver las demás.`);
  if (!elegidas.length) return { datos: { decisiones: [], resumen: null }, avisos: ["No hay decisiones con esos filtros."], filas: [] as number[], precios: {} };

  const isins = [...new Set(elegidas.flatMap((d) => d.isins))];
  const primera = elegidas[0].fecha;
  const m = await mercado(c, precios, isins, masDias(primera, -31), finalPedido);
  const ultimas = [...m.series.values()].map((s) => s.puntos[s.puntos.length - 1]?.fecha).filter(Boolean).sort();
  const fechaFinal = o.fecha_final ?? ultimas[ultimas.length - 1] ?? finalPedido;
  if (futura) avisos.push(`La fecha_final pedida (${fmtFecha(futura)}) es futura: se compara con el último cierre disponible, el ${fmtFecha(fechaFinal)}.`);
  let hist: Historia | null = null;
  if (retiradas.length && elegidas.some((d) => d.tipo === "retirada")) hist = await historia(c, precios, masDias(primera, -7), fechaFinal); // con margen: la retirada puede caer en fin de semana

  const filas: number[] = [];
  const P = (isin: string, f: string) => precioEn(m, isin, f);
  // en los horizontes no vale un precio viejo: si la serie se acabó antes, no se sabe
  const Pfresco = (isin: string, f: string) => {
    const p = P(isin, f);
    return p && masDias(p.fecha, 7) >= f ? p : null;
  };
  const veredicto = (x: number | null, buenoSiSube: boolean): Veredicto => (x === null ? "sin juzgar" : x > UMBRAL ? (buenoSiSube ? "a favor" : "en contra") : x < -UMBRAL ? (buenoSiSube ? "en contra" : "a favor") : "neutro");
  const horizontes = (f: string, medir: (h: string) => number | null) =>
    Object.fromEntries(HORIZONTES.map((n) => {
      const h = masMeses(f, n);
      return [`${n}m`, h > fechaFinal ? null : pct(medir(h))];
    }));
  const rango = (isin: string, f: string) => {
    const s = m.series.get(isin);
    if (!s) return null;
    const [a, b] = [masDias(f, -30), masDias(f, 30)];
    const ps = s.puntos.filter((p) => p.fecha >= a && p.fecha <= b && p.fecha <= fechaFinal);
    if (!ps.length) return null;
    const lo = ps.reduce((a, p) => (p.precio_eur < a.precio_eur ? p : a));
    const hi = ps.reduce((a, p) => (p.precio_eur > a.precio_eur ? p : a));
    return { minimo: { fecha: lo.fecha, precio_eur: lo.precio_eur }, maximo: { fecha: hi.fecha, precio_eur: hi.precio_eur } };
  };
  const sinMercado = (isin: string) => `Sin precios de mercado de ${c.final.productos.get(isin) ?? isin}${m.errores.has(isin) ? ` (${m.errores.get(isin)})` : ""}.`;

  function compraOVenta(fecha: string, tipo: "compra" | "venta", isin: string, producto: string, q: number, importe: number, precio: number | null, fs: number[], extra = {}) {
    filas.push(...fs);
    const fin = P(isin, fechaFinal);
    const base = { fecha, tipo, isin, producto, participaciones: Math.round(q * 1e6) / 1e6, importe_eur: eur(importe), precio_operacion: precio, ...extra };
    if (!fin || !precio) return { ...base, veredicto: "sin juzgar" as Veredicto, motivo: sinMercado(isin) };
    const valorFinal = q * fin.precio;
    const dif = valorFinal / importe - 1;
    return {
      ...base,
      fecha_final: fin.fecha,
      precio_final_eur: fin.precio,
      valor_final_de_esas_participaciones_eur: eur(valorFinal),
      diferencia_pct: pct(dif),
      veredicto: veredicto(dif, tipo === "compra"),
      motivo:
        tipo === "compra"
          ? `Lo comprado por ${eur(importe)} € valdría ${eur(valorFinal)} € el ${fin.fecha}.`
          : `Lo vendido por ${eur(importe)} € valdría ${eur(valorFinal)} € el ${fin.fecha} si no se hubiera vendido.`,
      precio_despues_pct: horizontes(fecha, (h) => {
        const p = Pfresco(isin, h);
        return p ? p.precio / precio - 1 : null;
      }),
      rango_30_dias: rango(isin, fecha),
    };
  }

  function traspaso(t: (typeof c.final.traspasos)[number]) {
    filas.push(t.filaSalida, ...t.destinos.map((d) => d.fila));
    const base = { fecha: t.fechaSalida, tipo: "traspaso", isin: t.isinOrigen, producto: `${t.productoOrigen} → ${t.productoDestino ?? "en curso"}`, importe_eur: eur(t.valorSalida) };
    if (!t.destinos.length || t.pendiente > EPS) return { ...base, veredicto: "sin juzgar" as Veredicto, motivo: "El traspaso no ha llegado entero a su destino (en curso o a otra entidad)." };
    const desdeF = t.destinos.map((d) => d.fecha).sort().pop()!;
    if (desdeF > finalPedido) return { ...base, veredicto: "sin juzgar" as Veredicto, motivo: `El ${finalPedido} el traspaso aún no había llegado a su destino (llegó el ${desdeF}).` };
    const relacion = (f: string, Q = P) => {
      const po = Q(t.isinOrigen, f);
      const pd = t.destinos.map((d) => ({ d, p: Q(d.isin, f) }));
      if (!po || pd.some((x) => !x.p)) return null;
      return suma(pd.map((x) => x.d.participaciones * x.p!.precio)) / (t.participacionesSalida * po.precio);
    };
    const r = relacion(fechaFinal);
    const faltan = [t.isinOrigen, ...t.isinesDestino].filter((i) => !m.series.has(i));
    if (r === null) return { ...base, veredicto: "sin juzgar" as Veredicto, motivo: faltan.map(sinMercado).join(" ") || "Faltan precios en esas fechas." };
    return {
      ...base,
      fecha_final: fechaFinal,
      diferencia_pct: pct(r - 1),
      veredicto: veredicto(r - 1, true),
      motivo: `El ${fechaFinal}, lo que llegó al destino vale un ${pct(Math.abs(r - 1))} % ${r >= 1 ? "más" : "menos"} que lo que valdrían las participaciones que salieron si se hubieran quedado.`,
      despues_pct: horizontes(desdeF, (h) => {
        const x = relacion(h, Pfresco);
        return x === null ? null : x - 1;
      }),
    };
  }

  function retirada(fecha: string, importe: number, fila: number) {
    filas.push(fila);
    const base = { fecha, tipo: "retirada", importe_eur: eur(importe) };
    const ds2 = hist?.diarios ?? [];
    const finMercado = [...(hist?.mercado.series.values() ?? [])].map((s) => s.puntos[s.puntos.length - 1]?.fecha).filter(Boolean).sort()[0];
    const fs2 = ds2.map((d) => d.fecha);
    const idx = (f: string) => {
      const k = ultimaHasta(fs2, f);
      return k ? ds2[fs2.indexOf(k)] : null;
    };
    // el dinero sale al empezar el día: se mide desde el cierre anterior, caiga en el día que caiga
    const a = idx(masDias(fecha, -1));
    const b = idx(fechaFinal);
    if (!a || !b) return { ...base, veredicto: "sin juzgar" as Veredicto, motivo: "No hay serie de la cartera en esas fechas." };
    if (ds2.some((d) => d.fecha >= a.fecha && d.sin_mercado?.length)) return { ...base, veredicto: "sin juzgar" as Veredicto, motivo: "Algún producto de la cartera no tiene precios de mercado en ese tramo." };
    const r = b.indice_twr / a.indice_twr - 1;
    return {
      ...base,
      fecha_final: b.fecha,
      rentabilidad_de_la_cartera_despues_pct: pct(r),
      veredicto: veredicto(r, false),
      motivo: `Desde la retirada, la cartera rindió un ${pct(r)} % (TWR): ese dinero, dentro, ${r >= 0 ? "habría ganado" : "habría perdido"} unos ${eur(Math.abs(importe * r))} €.`,
      despues_pct: horizontes(fecha, (h) => {
        const x = idx(h);
        // si los precios de algún producto se acabaron antes, no se sabe
        return x && (!finMercado || h <= masDias(finMercado, 7)) ? x.indice_twr / a.indice_twr - 1 : null;
      }),
    };
  }

  const decisiones = elegidas.map((d) => d.hacer());
  const cuenta = (v: Veredicto) => decisiones.filter((d) => d.veredicto === v).length;
  if (hist) avisos.push(...hist.avisos);
  avisos.push(
    `Se juzga con lo que pasó después (hasta el ${fechaFinal}), no con lo que se sabía al decidir. «a favor» y «en contra» usan un margen de ±${UMBRAL * 100} %. No es un consejo de inversión.`,
  );
  return {
    datos: {
      fecha_final: fechaFinal,
      resumen: { decisiones: decisiones.length, a_favor: cuenta("a favor"), en_contra: cuenta("en contra"), neutro: cuenta("neutro"), sin_juzgar: cuenta("sin juzgar") },
      decisiones,
    },
    avisos,
    filas,
    // las retiradas se juzgan con toda la cartera: también se citan esas series
    precios: { ...(hist ? resumenFuentes(c, hist.mercado) : {}), ...resumenFuentes(c, m) },
  };
}
