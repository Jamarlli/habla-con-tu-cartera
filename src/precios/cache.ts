/** Caché de series: en memoria y, debajo, un almacén (ficheros en local, KV en el Worker). */
import { SinDatos, type Bruto } from "./fuentes.js";

export interface Almacen {
  leer(clave: string): Promise<string | null>;
  escribir(clave: string, valor: string): Promise<void>;
}

export interface Entrada extends Bruto {
  desde: string; // tramo pedido y cubierto
  hasta: string;
  pedido: number; // cuándo se pidió (ms)
}

const DOCE_HORAS = 12 * 3600_000;
const porFecha = (a: { fecha: string }, b: { fecha: string }) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0);
const dia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const menosDias = (f: string, n: number) => dia(Date.parse(f) - n * 86400_000);

const UNA_HORA = 3600_000;
const laborable = (f: string) => new Date(Date.parse(f)).getUTCDay() % 6 !== 0;
const laborableAntes = (f: string) => {
  let d = menosDias(f, 1);
  while (!laborable(d)) d = menosDias(d, 1);
  return d;
};

/**
 * Falta solo el precio del último día laborable hasta ayer (el de hoy nunca está completo):
 * se vuelve a pedir cada hora, durante como mucho 36 h desde que acaba ese día. Un fondo semanal,
 * una serie que se acabó o un hueco de más de un día no se piden cada hora.
 */
function esperaUnDia(e: Entrada, ahora: number): boolean {
  const ultimo = e.puntos.at(-1)?.fecha;
  if (!ultimo) return false;
  const ayer = menosDias(dia(ahora), 1);
  let d = e.hasta < ayer ? e.hasta : ayer;
  while (!laborable(d)) d = menosDias(d, 1);
  return ultimo === laborableAntes(d) && ahora < Date.parse(d) + 86400_000 + 36 * UNA_HORA;
}

/** Hasta qué fecha se da por cerrado un tramo: lo de los últimos 5 días antes de pedirlo puede cambiar (un VL que llega tarde). */
export function cerradoHasta(e: Entrada, ahora: number): string {
  const plazo = esperaUnDia(e, ahora) ? UNA_HORA : DOCE_HORAS;
  const limite = ahora - e.pedido > plazo ? menosDias(dia(e.pedido), 5) : e.hasta;
  return e.hasta < limite ? e.hasta : limite;
}

export class Cache {
  private memoria = new Map<string, Entrada>();
  private datos = new Map<string, string>();
  constructor(private almacen: Almacen | null = null) {}

  async leer(clave: string): Promise<Entrada | null> {
    const m = this.memoria.get(clave);
    if (m) return m;
    const t = await this.almacen?.leer(clave).catch(() => null);
    if (!t) return null;
    try {
      const e = JSON.parse(t) as Entrada;
      this.memoria.set(clave, e);
      return e;
    } catch {
      return null;
    }
  }

  /** Un dato suelto (p. ej. la ficha de Morningstar de un ISIN). */
  async dato(clave: string): Promise<string | null> {
    const m = this.datos.get(clave);
    if (m !== undefined) return m;
    const t = (await this.almacen?.leer(clave).catch(() => null)) ?? null;
    if (t !== null) this.datos.set(clave, t);
    return t;
  }

  async guardarDato(clave: string, valor: string) {
    this.datos.set(clave, valor);
    await this.almacen?.escribir(clave, valor).catch(() => undefined);
  }

  async escribir(clave: string, e: Entrada) {
    this.memoria.set(clave, e);
    await this.almacen?.escribir(clave, JSON.stringify(e)).catch(() => undefined);
  }

  /**
   * La serie de [desde, hasta]: lo que ya está en caché más lo que falte por delante o por detrás.
   * `pedir` descarga un tramo; los puntos nuevos sustituyen a los viejos en las mismas fechas.
   */
  async tramo(clave: string, desde: string, hasta: string, ahora: number, pedir: (d: string, h: string) => Promise<Bruto>): Promise<Bruto> {
    const e = await this.leer(clave);
    if (!e) {
      const b = await pedir(desde, hasta);
      b.puntos.sort(porFecha);
      await this.escribir(clave, { ...b, desde, hasta, pedido: ahora });
      return b;
    }
    // Un trozo corto puede caer en días sin cotización y la fuente lo da como error: se sigue con lo que hay.
    // Si la fuente no tiene datos en el trozo, se apunta como pedido y vacío (no se vuelve a pedir).
    // Un fallo de red en un trozo corto (puede caer en días sin sesión) se ignora; en uno largo es un error.
    const trozo = (d: string, h: string): Promise<Bruto | null> =>
      pedir(d, h).catch((err) => {
        if (err instanceof SinDatos) return { divisa: e.divisa, puntos: [] };
        if (Date.parse(h) - Date.parse(d) <= 7 * 86400_000) return null;
        throw err;
      });
    const piezas: Bruto[] = [];
    let { desde: d0, hasta: h0, pedido } = e;
    if (desde < e.desde) {
      const b = await trozo(desde, menosDias(e.desde, 1));
      if (b) {
        piezas.push(b);
        d0 = desde;
      }
    }
    const cerrado = cerradoHasta(e, ahora);
    if (hasta > cerrado) {
      const b = await trozo(cerrado, hasta);
      if (b) {
        piezas.push(b);
        h0 = hasta > e.hasta ? hasta : e.hasta;
        if (hasta >= e.hasta) pedido = ahora;
      }
    }
    if (!piezas.length) return e;
    const enFecha = new Map(e.puntos.map((p) => [p.fecha, p]));
    for (const b of piezas) for (const p of b.puntos) enFecha.set(p.fecha, p);
    const puntos = [...enFecha.values()].sort(porFecha);
    const nueva: Entrada = { divisa: e.divisa, puntos, desde: d0, hasta: h0, pedido };
    await this.escribir(clave, nueva);
    return nueva;
  }
}
