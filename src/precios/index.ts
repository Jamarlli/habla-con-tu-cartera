/**
 * Precios de mercado: para cada producto, una cadena de fuentes de la más oficial a la menos.
 * Cada serie se comprueba con los precios de las operaciones del Excel; se queda la primera que cuadra.
 */
import { Red, SinRespuesta, type Fetch } from "./red.js";
import { Cache, type Almacen } from "./cache.js";
import * as F from "./fuentes.js";
import type { Bruto, FichaMs, NombreFuente, Punto } from "./fuentes.js";

export type Clase = "fondo" | "etf" | "etc" | "accion";
export type Marca = "oficial" | "gestora" | "no_oficial" | "ultima_operacion";

export interface Instrumento {
  isin: string;
  clase: Clase;
  mercado?: string; // MIC: XETR, XMAD…
  ticker?: string;
  vanguard?: string; // portId
}

/** Precio de una operación del Excel, para comprobar la fuente. */
export interface Operacion {
  fecha: string;
  precio: number;
  divisa: string;
}

export interface Tramo {
  desde: string;
  hasta: string;
  fuente: string;
  oficial: boolean;
  marca: Marca;
}

export interface Serie {
  isin: string;
  mercado: string | null;
  divisa_origen: string;
  fuente: string;
  web: string;
  oficial: boolean;
  marca: Marca;
  tramos: Tramo[];
  puntos: { fecha: string; precio_eur: number; precio_origen?: number; min?: number; max?: number }[];
  comprobacion: { operaciones: number; cuadran: number; peor_desviacion_pct: number | null; detalle: string } | null;
  avisos: string[];
}

/** MIC → sufijo de Yahoo, prefijo de Boursorama y divisa. */
export const MERCADOS: Record<string, { yahoo: string; boursorama?: string; divisa: string; nombre: string }> = {
  XETR: { yahoo: ".DE", boursorama: "1z", divisa: "EUR", nombre: "Xetra" },
  XMAD: { yahoo: ".MC", divisa: "EUR", nombre: "Bolsa de Madrid" },
  XPAR: { yahoo: ".PA", boursorama: "1r", divisa: "EUR", nombre: "Euronext París" },
  XAMS: { yahoo: ".AS", divisa: "EUR", nombre: "Euronext Ámsterdam" },
  XBRU: { yahoo: ".BR", divisa: "EUR", nombre: "Euronext Bruselas" },
  XLIS: { yahoo: ".LS", divisa: "EUR", nombre: "Euronext Lisboa" },
  XMIL: { yahoo: ".MI", divisa: "EUR", nombre: "Borsa Italiana" },
  XLON: { yahoo: ".L", boursorama: "1u", divisa: "GBP", nombre: "Bolsa de Londres" },
  XSWX: { yahoo: ".SW", divisa: "CHF", nombre: "SIX Suiza" },
  XNAS: { yahoo: "", divisa: "USD", nombre: "Nasdaq" },
  XNYS: { yahoo: "", divisa: "USD", nombre: "NYSE" },
};
const EURONEXT = new Set(["XPAR", "XAMS", "XBRU", "XLIS"]);
const POR_PAIS: Record<string, string> = { ES: "XMAD", FR: "XPAR", NL: "XAMS", IT: "XMIL", BE: "XBRU", PT: "XLIS", GB: "XLON", DE: "XETR", US: "XNAS", CH: "XSWX" };

const dia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const masDias = (f: string, n: number) => dia(Date.parse(f) + n * 86400_000);

/** Mercado de un cotizado sin mercado conocido: ETF/ETC europeos en euros → Xetra; acciones, por el país del ISIN. */
export function mercadoPorDefecto(i: Instrumento, divisaOps: string | null): { mic: string; supuesto: boolean } | null {
  if (i.clase === "fondo") return null;
  if (i.mercado) return { mic: i.mercado, supuesto: false };
  const pais = i.isin.slice(0, 2);
  if ((i.clase === "etf" || i.clase === "etc") && ["IE", "LU", "DE", "FR"].includes(pais) && (divisaOps ?? "EUR") === "EUR") return { mic: "XETR", supuesto: true };
  const mic = POR_PAIS[pais];
  return mic ? { mic, supuesto: true } : null;
}

/** No hay precios de un producto. `sinRespuesta`: alguna fuente no ha respondido (puede ir bien si se vuelve a intentar). */
export class SinPrecios extends Error {
  constructor(
    mensaje: string,
    public sinRespuesta: boolean,
  ) {
    super(mensaje);
  }
}

const NOMBRE_CLASE: Record<Clase, string> = { fondo: "fondo", etf: "ETF", etc: "ETC", accion: "acción" };

interface Candidata {
  fuente: NombreFuente;
  id: string;
  pedir: (d: string, h: string) => Promise<Bruto>;
}

export interface OpcionesPrecios {
  fetch: Fetch;
  almacen?: Almacen | null;
  /** Una caché ya creada (para compartir la memoria entre peticiones del Worker). */
  cache?: Cache;
  ahora?: () => number;
  /** Límite de peticiones por consulta (en el Worker hay unas 50 subpeticiones por petición). */
  maxPeticiones?: number;
  plazoMs?: number;
  /** Fuentes que no se usan aquí (p. ej. las que no responden desde Cloudflare). */
  sin?: NombreFuente[];
  /** Qué fuentes no han respondido hace poco (para compartirlo entre peticiones del Worker). */
  caidas?: Map<string, number>;
  /** Para lo que se sigue pidiendo después de responder (en el Worker, waitUntil). */
  segundoPlano?: (p: Promise<unknown>) => void;
}

export class Precios {
  red: Red;
  cache: Cache;
  segundoPlano?: (p: Promise<unknown>) => void;
  ahora: () => number;
  private fichasMs = new Map<string, Promise<FichaMs | null>>();
  private sin: Set<NombreFuente>;
  /** Búsquedas en Morningstar que fallaron por la red (no porque no exista). */
  private msSinRespuesta = new Set<string>();

  constructor(o: OpcionesPrecios) {
    this.red = new Red(o.fetch, { maxPeticiones: o.maxPeticiones, plazoMs: o.plazoMs, caidas: o.caidas });
    this.cache = o.cache ?? new Cache(o.almacen ?? null);
    this.ahora = o.ahora ?? Date.now;
    this.sin = new Set(o.sin ?? []);
    this.segundoPlano = o.segundoPlano;
  }

  /** Hoy en Madrid, no en UTC. */
  hoy(): string {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(this.ahora());
  }

  /**
   * Si la sesión de hoy ya cerró (hora de Madrid, con 15 min de margen): Xetra, Euronext y las demás europeas a las 17:30,
   * Londres a las 18:30 y EE. UU. a las 22:00. Los fondos van por valor liquidativo, que solo se publica cerrado.
   */
  cerradoHoy(clase: Clase, mic: string | null): boolean {
    if (clase === "fondo") return true;
    const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(this.ahora()).split(":").map(Number);
    const cierre = !mic || mic === "XNAS" || mic === "XNYS" ? 22 * 60 + 15 : mic === "XLON" ? 18 * 60 + 45 : 17 * 60 + 45;
    return h * 60 + m >= cierre;
  }

  /** Si la última búsqueda de este ISIN en Morningstar falló por la red (no porque no exista). */
  msNoResponde(isin: string): boolean {
    return [...this.msSinRespuesta].some((k) => k.startsWith(`${isin}:`));
  }

  /** Ficha de Morningstar (SecId, universo, ticker) de un ISIN, buscada una vez y guardada. */
  fichaMs(isin: string, clase: Clase, mic: string | null): Promise<FichaMs | null> {
    const k = `${isin}:${clase}:${mic ?? ""}`;
    if (!this.fichasMs.has(k)) {
      this.fichasMs.set(
        k,
        (async () => {
          const guardada = await this.cache.dato(`ms-ficha:${k}`);
          if (guardada) return JSON.parse(guardada) as FichaMs;
          const pre = clase === "accion" ? "E0EXG$" : "ETEXG$";
          // en EE. UU. el ISIN no dice si cotiza en el Nasdaq o en la Bolsa de Nueva York: se prueban las dos
          const usa = mic === "XNAS" || mic === "XNYS" ? [mic, mic === "XNAS" ? "XNYS" : "XNAS"] : null;
          const universos = clase === "fondo" ? ["FOESP$$ALL"] : mic ? (usa ?? [mic]).map((x) => pre + x) : [clase === "accion" ? "E0WWE$$ALL" : "ETALL$$ALL"];
          for (const u of universos) {
            const filas = await F.morningstarBuscar(this.red, isin, u).catch(() => {
              this.fichasMs.delete(k); // un fallo de red no se recuerda: se vuelve a buscar la próxima vez
              this.msSinRespuesta.add(k);
              return [];
            });
            if (filas.length) this.msSinRespuesta.delete(k);
            const f = filas.find((x) => x.isin === isin);
            if (f) {
              await this.cache.guardarDato(`ms-ficha:${k}`, JSON.stringify(f));
              return f;
            }
          }
          return null;
        })(),
      );
    }
    return this.fichasMs.get(k)!;
  }

  /** Cadena de fuentes de un instrumento, de la más oficial a la menos. */
  private async cadena(i: Instrumento, mic: string | null): Promise<Candidata[]> {
    const c: Candidata[] = [];
    const hoy = this.hoy();
    // Nasdaq mira en Yahoo los desdoblamientos: la misma consulta a Yahoo se hace una vez (si no responde, tampoco se espera dos veces)
    const yh = new Map<string, Promise<Bruto>>();
    const yahoo = (s: string, d: string, h: string) => {
      const k = `${s}:${d}:${h}`;
      if (!yh.has(k)) yh.set(k, F.yahoo(this.red, s, d, h));
      return yh.get(k)!;
    };
    const ms = async () => {
      const f = await this.fichaMs(i.isin, i.clase, mic);
      if (f) c.push({ fuente: "morningstar", id: `${f.secId}:${f.universo}`, pedir: (d, h) => F.morningstar(this.red, f, i.clase === "fondo", d, h) });
      return f;
    };
    if (i.clase === "fondo") {
      if (i.vanguard) c.push({ fuente: "vanguard", id: i.vanguard, pedir: (d, h) => F.vanguard(this.red, i.vanguard!, d, h) });
      await ms();
    } else if (mic) {
      const m = MERCADOS[mic];
      const fms = i.ticker ? null : await this.fichaMs(i.isin, i.clase, mic);
      const ticker = i.ticker ?? fms?.ticker ?? null;
      if (mic === "XMAD" && i.clase === "accion") c.push({ fuente: "bme", id: i.isin, pedir: (d, h) => F.bme(this.red, i.isin, d, h) });
      if (EURONEXT.has(mic)) c.push({ fuente: "euronext", id: `${i.isin}-${mic}`, pedir: (d, h) => F.euronext(this.red, i.isin, mic, d, h) });
      if ((mic === "XNAS" || mic === "XNYS") && ticker)
        c.push({
          fuente: "nasdaq",
          id: ticker,
          // Nasdaq viene ajustado por desdoblamientos y no dice cuáles: si Yahoo ve uno en el tramo, se salta
          pedir: async (d, h) => {
            const y = await yahoo(ticker, d, h).catch((e) => {
              if (e instanceof SinRespuesta) throw e;
              return null;
            });
            if (!y) throw new Error("sin Yahoo no se sabe si hay desdoblamientos, y Nasdaq da los precios ajustados");
            if (y.desdoblamientos?.some((s) => s >= d)) throw new Error("hay un desdoblamiento en el tramo y Nasdaq da los precios ajustados");
            return F.nasdaq(this.red, ticker, i.clase === "accion" ? "stocks" : "etf", d, h);
          },
        });
      if (m && ticker) c.push({ fuente: "yahoo", id: ticker + m.yahoo, pedir: (d, h) => yahoo(ticker + m.yahoo, d, h) });
      if (m?.boursorama && ticker) c.push({ fuente: "boursorama", id: m.boursorama + ticker, pedir: (d, h) => F.boursorama(this.red, m.boursorama + ticker, m.divisa, d, h, hoy) });
      await ms();
    } else await ms(); // sin mercado conocido, Morningstar busca en todas las bolsas
    return c.filter((x) => !this.sin.has(x.fuente));
  }

  private cambios = new Map<string, Promise<Map<string, number>>>();
  private cambiosFallidos = new Map<string, number>();

  /** Unidades de `divisa` por euro, por fecha (BCE). */
  cambio(divisa: string, desde: string, hasta: string): Promise<Map<string, number>> {
    const k = `${divisa}:${desde}:${hasta}`;
    const fallo = this.cambiosFallidos.get(k);
    if (fallo !== undefined && Date.now() - fallo >= 60_000) {
      this.cambios.delete(k);
      this.cambiosFallidos.delete(k);
    }
    if (!this.cambios.has(k)) {
      this.cambios.set(
        k,
        this.cache
          .tramo(`bce:${divisa}`, desde, hasta, this.ahora(), async (d, h) => {
            const m = await F.bce(this.red, divisa, d, h);
            return { divisa, puntos: [...m].map(([fecha, cierre]) => ({ fecha, cierre })) };
          })
          .then((b) => new Map(b.puntos.map((p) => [p.fecha, p.cierre])))
          .catch((e) => {
            // un fallo de red no se queda guardado, pero durante un minuto no se vuelve a esperar al BCE (cada fuente en dólares lo pediría otra vez)
            this.cambiosFallidos.set(k, Date.now());
            throw e instanceof SinRespuesta ? new SinRespuesta(`el cambio ${divisa}/EUR del BCE ${e.message}`) : e;
          }),
      );
    }
    return this.cambios.get(k)!;
  }

  /** Pasa una serie a euros con el cambio del BCE de cada día (o el último anterior). */
  private async aEur(b: Bruto, desde: string, hasta: string): Promise<{ fecha: string; eur: number; origen: number; min?: number; max?: number }[]> {
    if (b.divisa === "EUR") return b.puntos.map((p) => ({ fecha: p.fecha, eur: p.cierre, origen: p.cierre, min: p.min, max: p.max }));
    const tc = await this.cambio(b.divisa, masDias(desde, -10), hasta);
    const fechas = [...tc.keys()].sort();
    const out = [];
    for (const p of b.puntos) {
      const f = ultimaHasta(fechas, p.fecha);
      if (!f) continue;
      const r = tc.get(f)!;
      out.push({ fecha: p.fecha, eur: p.cierre / r, origen: p.cierre, min: p.min === undefined ? undefined : p.min / r, max: p.max === undefined ? undefined : p.max / r });
    }
    return out;
  }

  /**
   * Serie diaria en euros de [desde, hasta]. Con `ops` (las operaciones de este producto) se pide también lo que haga falta
   * para comprobarlas y se elige la primera fuente que cuadra.
   */
  async serie(i: Instrumento, desde: string, hasta: string, ops: Operacion[] = []): Promise<Serie> {
    const avisos: string[] = [];
    const divisaOps = ops[0]?.divisa ?? null;
    const mk = mercadoPorDefecto(i, divisaOps);
    const mic = mk?.mic ?? null;
    if (mk?.supuesto) avisos.push(`No consta en qué bolsa cotiza ${i.isin}: se ha supuesto ${MERCADOS[mic!]?.nombre ?? mic}.`);
    // el precio de hoy antes del cierre es intradía: no se mezcla con los cierres
    const hoy = this.hoy();
    const tope = this.cerradoHoy(i.clase, mic) ? hoy : masDias(hoy, -1);
    if (hasta > tope) {
      if (hasta >= hoy && tope < hoy) avisos.push(`La sesión de hoy aún no ha cerrado: el último precio de ${i.isin} es un cierre anterior, no el de ahora.`);
      hasta = tope;
      if (desde > hasta) desde = hasta;
    }
    // tramo interno: lo pedido más las operaciones (−30 días, para mínimos y máximos)
    const fechasOps = ops.map((o) => o.fecha).sort();
    const d0 = fechasOps.length && masDias(fechasOps[0], -30) < desde ? masDias(fechasOps[0], -30) : desde;
    const hOps = fechasOps.length && fechasOps[fechasOps.length - 1] > hasta ? fechasOps[fechasOps.length - 1] : hasta;
    const h0 = hOps > tope ? tope : hOps;

    const cadena = await this.cadena(i, mic);
    const probadas: { c: Candidata; pts: Awaited<ReturnType<Precios["aEur"]>>; divisa: string; comp: ReturnType<typeof comprobar> }[] = [];
    const fallos: string[] = [];
    const msCaida = this.msSinRespuesta.has(`${i.isin}:${i.clase}:${mic ?? ""}`);
    let sinRespuesta = !cadena.length && msCaida;
    // la búsqueda en Morningstar que no ha respondido cuenta como una fuente caída
    let caidas = msCaida ? 1 : 0;
    for (const c of cadena) {
      if (!this.red.quedaTiempo()) break;
      // si dos fuentes no responden, no se espera a las demás una a una: se va a Morningstar, que busca en todas las bolsas
      if (caidas >= 2 && c.fuente !== "morningstar") {
        fallos.push(`${F.FUENTES[c.fuente].nombre}: no se ha probado (otras dos fuentes no respondían)`);
        continue;
      }
      try {
        const b = await this.cache.tramo(`${c.fuente}:${c.id}`, d0, h0, this.ahora(), c.pedir);
        const pts = (await this.aEur(b, d0, h0)).filter((p) => p.fecha >= d0 && p.fecha <= h0);
        if (!pts.length) throw new Error("sin datos en esas fechas");
        const comp = comprobar(pts, ops, i.clase === "fondo");
        probadas.push({ c, pts, divisa: b.divisa, comp });
        if (comp.ok) break;
      } catch (e) {
        if (e instanceof SinRespuesta) {
          sinRespuesta = true;
          caidas++;
        }
        fallos.push(`${F.FUENTES[c.fuente].nombre}: ${(e as Error).message}`);
      }
    }
    if (!probadas.length) {
      const detalle = fallos.length ? ` (${fallos.join("; ")})` : "";
      throw new SinPrecios(
        sinRespuesta
          ? `No hay precios de mercado de ${i.isin}: las fuentes no han respondido${detalle}. Puede ser un fallo pasajero: vuelve a intentarlo en unos minutos.`
          : `No hay precios de mercado de ${i.isin}: no se encuentra en ninguna fuente como ${NOMBRE_CLASE[i.clase]}${detalle}.`,
        sinRespuesta,
      );
    }
    // la primera que cuadra; si ninguna, la de menor desviación
    const elegida = probadas.find((p) => p.comp.ok) ?? [...probadas].sort((a, b) => a.comp.peor - b.comp.peor)[0];
    // si la elegida empieza tarde, el principio sale de otra fuente que cuadre (o que no se pueda comprobar)
    // y que enlace con la elegida sin escalón
    const ini = elegida.pts.find((p) => p.fecha >= desde && p.fecha <= hasta);
    const inicio = ini?.fecha;
    const sirve = (p: (typeof probadas)[number]) => {
      const a = p.pts.filter((x) => x.fecha >= desde && x.fecha < inicio!).pop();
      return p !== elegida && (p.comp.ok || !p.comp.n) && !!a && Math.abs(ini!.eur / a.eur - 1) <= 0.05;
    };
    if (inicio && masDias(desde, 7) < inicio && !probadas.some(sirve)) {
      for (const c of cadena.filter((x) => !probadas.some((p) => p.c === x))) {
        if (!this.red.quedaTiempo()) break;
        try {
          const b = await this.cache.tramo(`${c.fuente}:${c.id}`, desde, masDias(inicio, -1), this.ahora(), c.pedir);
          const pts = (await this.aEur(b, desde, inicio)).filter((p) => p.fecha >= desde && p.fecha < inicio);
          if (pts.length) {
            const p = { c, pts, divisa: b.divisa, comp: comprobar(pts, ops, i.clase === "fondo") };
            probadas.push(p);
            if (sirve(p)) break;
          }
        } catch {
          // sigue con la siguiente
        }
      }
    }
    if (!elegida.comp.ok) avisos.push(`Ninguna fuente cuadra con todos los precios de las operaciones; se usa ${F.FUENTES[elegida.c.fuente].nombre}, la más cercana. ${elegida.comp.detalle}`);
    const meta = F.FUENTES[elegida.c.fuente];
    const tramos: Tramo[] = [];
    let puntos = elegida.pts.filter((p) => p.fecha >= desde && p.fecha <= hasta);
    const primero = puntos[0]?.fecha;
    if (primero) tramos.push({ desde: primero, hasta: puntos[puntos.length - 1].fecha, fuente: meta.nombre, oficial: meta.oficial, marca: meta.marca });
    // si la fuente no llega hasta `desde`, se completa con la que sirva
    if (primero && masDias(desde, 7) < primero) {
      const otra = probadas.find(sirve);
      if (otra) {
        const antes = otra.pts.filter((x) => x.fecha >= desde && x.fecha < primero);
        const m2 = F.FUENTES[otra.c.fuente];
        tramos.unshift({ desde: antes[0].fecha, hasta: antes[antes.length - 1].fecha, fuente: m2.nombre, oficial: m2.oficial, marca: m2.marca });
        puntos = [...antes, ...puntos];
        avisos.push(`${meta.nombre} empieza el ${primero}; lo anterior sale de ${m2.nombre}.`);
      }
    }
    if (puntos.length && masDias(desde, 7) < puntos[0].fecha) avisos.push(`No hay precios de ${i.isin} antes del ${puntos[0].fecha}.`);
    const ultimo = puntos[puntos.length - 1]?.fecha;
    if (ultimo && ultimo < masDias(hasta < this.hoy() ? hasta : masDias(this.hoy(), -1), -7)) avisos.push(`Los precios de ${i.isin} acaban el ${ultimo}: después se repite el último.`);
    for (let k = 1; k < puntos.length; k++) {
      const salto = puntos[k].eur / puntos[k - 1].eur - 1;
      if (Math.abs(salto) > 0.4) avisos.push(`Salto de ${Math.round(salto * 100)} % el ${puntos[k].fecha}: puede ser un desdoblamiento o un error de la fuente.`);
    }
    // Morningstar da los cotizados ya en euros, con su propio cambio
    const divisaMercado = mic ? MERCADOS[mic]?.divisa : undefined;
    const divisaOrigen = elegida.divisa === "EUR" && elegida.c.fuente === "morningstar" && i.clase !== "fondo" && divisaMercado && divisaMercado !== "EUR" ? divisaMercado : elegida.divisa;
    if (divisaOrigen !== elegida.divisa) avisos.push(`Cotiza en ${divisaOrigen}; Morningstar da el precio ya pasado a euros con su propio cambio (no el del BCE).`);
    else if (elegida.divisa !== "EUR") avisos.push(`Cotiza en ${elegida.divisa}; pasado a euros con el cambio de referencia del BCE de cada día.`);
    // solo en bolsas europeas, cuyos festivos comunes se conocen (los fondos y EE. UU. tienen otros)
    const huecos = i.clase !== "fondo" && mic && divisaMercado === "EUR" ? huecosDeUnDia(puntos.map((p) => p.fecha)) : [];
    if (huecos.length)
      avisos.push(`${huecos.length === 1 ? "Falta el precio de un día laborable suelto que no es festivo común" : `Faltan los precios de ${huecos.length} días laborables sueltos que no son festivos comunes`} (${huecos.slice(0, 5).join(", ")}${huecos.length > 5 ? "…" : ""}): esos días se usa el precio anterior.`);
    const r4 = (x: number) => Math.round(x * 1e6) / 1e6;
    const previas = elegida.c === cadena[0] ? [] : [...fallos, ...probadas.filter((p) => p !== elegida && !p.comp.ok).map((p) => `${F.FUENTES[p.c.fuente].nombre}: no cuadra (${p.comp.detalle})`)];
    return {
      isin: i.isin,
      mercado: mic,
      divisa_origen: divisaOrigen,
      fuente: meta.nombre,
      web: meta.web,
      oficial: tramos.every((t) => t.oficial),
      marca: meta.marca,
      tramos,
      puntos: puntos.map((p) => ({
        fecha: p.fecha,
        precio_eur: r4(p.eur),
        ...(elegida.divisa !== "EUR" ? { precio_origen: r4(p.origen) } : {}),
        ...(p.min !== undefined && p.max !== undefined ? { min: r4(p.min), max: r4(p.max) } : {}),
      })),
      comprobacion: ops.length ? { operaciones: elegida.comp.n, cuadran: elegida.comp.cuadran, peor_desviacion_pct: elegida.comp.n ? Math.round(elegida.comp.peor * 10000) / 100 : null, detalle: elegida.comp.detalle } : null,
      avisos: [...avisos, ...(previas.length ? [`Fuentes que no respondieron o no cuadraron antes: ${previas.join("; ")}.`] : [])],
    };
  }
}

/** Domingo de Pascua (algoritmo de Meeus/Butcher). */
function pascua(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

/** Festivos comunes de las bolsas europeas: 1-1, Viernes Santo, Lunes de Pascua, 1-5, 24, 25, 26 y 31-12. */
function festivoComun(f: string): boolean {
  if (["01-01", "05-01", "12-24", "12-25", "12-26", "12-31"].includes(f.slice(5))) return true;
  const p = pascua(Number(f.slice(0, 4)));
  return f === masDias(p, -2) || f === masDias(p, 1);
}

/** Días laborables sueltos (entre dos días con precio) que faltan en una serie diaria y no son festivos comunes. */
export function huecosDeUnDia(fechas: string[]): string[] {
  const out: string[] = [];
  for (let k = 1; k < fechas.length; k++) {
    const entre: string[] = [];
    for (let f = masDias(fechas[k - 1], 1); f < fechas[k] && entre.length < 3; f = masDias(f, 1)) if (new Date(f + "T00:00:00Z").getUTCDay() % 6) entre.push(f);
    if (entre.length === 1 && !festivoComun(entre[0])) out.push(entre[0]);
  }
  return out;
}

export function ultimaHasta(fechas: string[], f: string): string | null {
  let lo = 0,
    hi = fechas.length - 1,
    r: string | null = null;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (fechas[m] <= f) {
      r = fechas[m];
      lo = m + 1;
    } else hi = m - 1;
  }
  return r;
}

/**
 * Compara la serie con los precios de las operaciones en euros.
 * Fondos: el valor liquidativo del día, al 0,05 % o al céntimo. Cotizados: dentro del mínimo y máximo del día
 * (o a ±3 % del cierre si la fuente no los da); solo se descarta la fuente si alguna se va más de un 5 %.
 */
export function comprobar(pts: { fecha: string; eur: number; min?: number; max?: number }[], ops: Operacion[], fondo: boolean) {
  const porFecha = new Map(pts.map((p) => [p.fecha, p]));
  const eurOps = ops.filter((o) => o.divisa === "EUR" && o.precio > 0);
  let n = 0,
    cuadran = 0,
    peor = 0;
  const malas: string[] = [];
  let sinPrecio = 0;
  for (const o of eurOps) {
    const p = porFecha.get(o.fecha);
    if (!p) {
      sinPrecio++;
      continue;
    }
    n++;
    const d = Math.abs(p.eur / o.precio - 1);
    peor = Math.max(peor, d);
    const bien = fondo
      ? d <= 0.0005 || Math.abs(p.eur - o.precio) <= 0.01
      : p.min !== undefined && p.max !== undefined
        ? o.precio >= p.min - 0.01 && o.precio <= p.max + 0.01
        : d <= 0.03;
    if (bien) cuadran++;
    else if (malas.length < 3) malas.push(`${o.fecha}: operación ${o.precio}, fuente ${Math.round(p.eur * 10000) / 10000}`);
  }
  // si ninguna operación cae en un día con precio, la fuente no se ha podido comprobar: se prueba la siguiente
  if (!n && sinPrecio) peor = 1;
  const ok = !n && sinPrecio ? false : fondo ? cuadran === n : peor <= 0.05;
  const detalle = !n
    ? "No hay operaciones en euros en fechas con precio para comprobar la fuente."
    : cuadran === n
      ? `Cuadra con las ${n} operaciones del Excel.`
      : `Cuadra con ${cuadran} de ${n} operaciones (no cuadran: ${malas.join("; ")}).`;
  const sin = sinPrecio ? ` ${sinPrecio} operaciones caen en días sin precio en esta fuente.` : "";
  return { ok, n, cuadran, peor, detalle: detalle + sin };
}

/** Clase de precio a partir del tipo del catálogo («fondo indexado», «ETF», «ETC»…). */
export function claseDe(tipo: string | null | undefined): Clase {
  const t = (tipo ?? "").toLowerCase();
  if (t.startsWith("fondo")) return "fondo";
  if (t === "etf") return "etf";
  if (t === "etc" || t === "etn") return "etc";
  return "accion";
}
