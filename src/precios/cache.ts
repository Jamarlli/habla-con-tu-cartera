/** Caché de series: en memoria y, debajo, un almacén (ficheros en local, KV en el Worker). */
import type { Bruto } from "./fuentes.js";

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
const dia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const menosDias = (f: string, n: number) => dia(Date.parse(f) - n * 86400_000);

/** Hasta qué fecha se da por cerrado un tramo: lo de los últimos 5 días antes de pedirlo puede cambiar (un VL que llega tarde). */
export function cerradoHasta(e: Entrada, ahora: number): string {
  const limite = ahora - e.pedido > DOCE_HORAS ? menosDias(dia(e.pedido), 5) : e.hasta;
  return e.hasta < limite ? e.hasta : limite;
}

export class Cache {
  private memoria = new Map<string, Entrada>();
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
    return (await this.almacen?.leer(clave).catch(() => null)) ?? null;
  }

  async guardarDato(clave: string, valor: string) {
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
      await this.escribir(clave, { ...b, desde, hasta, pedido: ahora });
      return b;
    }
    const piezas: Bruto[] = [];
    let { desde: d0, hasta: h0, pedido } = e;
    if (desde < e.desde) {
      piezas.push(await pedir(desde, menosDias(e.desde, 1)));
      d0 = desde;
    }
    const cerrado = cerradoHasta(e, ahora);
    if (hasta > cerrado) {
      piezas.push(await pedir(cerrado, hasta));
      h0 = hasta > e.hasta ? hasta : e.hasta;
      if (hasta >= e.hasta) pedido = ahora;
    }
    if (!piezas.length) return e;
    const porFecha = new Map(e.puntos.map((p) => [p.fecha, p]));
    for (const b of piezas) for (const p of b.puntos) porFecha.set(p.fecha, p);
    const puntos = [...porFecha.values()].sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
    const nueva: Entrada = { divisa: e.divisa, puntos, desde: d0, hasta: h0, pedido };
    await this.escribir(clave, nueva);
    return nueva;
  }
}
