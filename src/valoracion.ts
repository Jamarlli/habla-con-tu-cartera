/** get_positions y get_performance a precios de mercado: los mismos cierres que get_value_history. */
import { z } from "zod";
import { historia, mercado, precioEn, type Mercado } from "./historia.js";
import type { AMercado } from "./core/rentabilidad.js";
import type { Resultado } from "./core/types.js";
import { HERRAMIENTAS, ejecutar, finPeriodo } from "./tools.js";
import type { Contexto } from "./tools-v2.js";

const dia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const masDias = (f: string, n: number) => dia(Date.parse(f) + n * 86400_000);

/** Las herramientas de tools.ts que valoran con precios de mercado cuando el servidor los tiene. */
export const VALORADAS = new Set(["get_positions", "get_performance"]);

function aMercado(m: Mercado, tope: string, twr?: number | null): AMercado {
  return {
    tope,
    twr,
    precio: (isin, f) => {
      const p = precioEn(m, isin, f);
      const s = m.series.get(isin);
      return p && s ? { precio: p.precio, fecha: p.fecha, fuente: `${s.fuente} (${s.web})`, oficial: s.oficial } : null;
    },
    fuentes: [...m.series.values()].map((s) => ({ fichero: `${s.fuente} (${s.web})` })),
  };
}

/** Como `ejecutar`, pero antes busca los cierres de mercado que necesita la herramienta (hasta ayer: el de hoy aún no es un cierre). */
export async function ejecutarValorada(ctx: Contexto, nombre: string, args: unknown): Promise<Resultado<unknown>> {
  const c = ctx.cartera();
  const h = HERRAMIENTAS.find((x) => x.nombre === nombre);
  if (!ctx.precios || !h || !c.movs.length) return ejecutar(c, nombre, args);
  const a = z.object(h.esquema).parse(args ?? {}) as { fecha?: string; desde?: string; hasta?: string };
  const p = ctx.precios;
  p.red.reiniciar();
  const tope = masDias(p.hoy(), -1);
  // un periodo imposible da su error antes de pedir precios
  const fin = nombre === "get_performance" ? finPeriodo(c, a.desde, a.hasta, tope).h : null;
  let m: AMercado;
  try {
    if (fin) {
      const hi = await historia(c, p, a.desde && a.desde > c.primera ? a.desde : c.primera, fin);
      const ult = hi.diarios.at(-1);
      // como get_value_history: si a algún producto le falta el cierre algún día, no hay TWR de mercado
      const completo = !hi.mercado.errores.size && !hi.diarios.some((d) => d.sin_mercado?.length);
      m = aMercado(hi.mercado, tope, ult && completo ? ult.indice_twr / 100 - 1 : null);
    } else {
      const pedida: string = a.fecha ?? c.corte;
      const f = pedida > tope ? tope : pedida;
      m = aMercado(await mercado(c, p, [...c.estado(pedida).lotes.keys()], masDias(f, -31), f), tope);
    }
  } catch (e) {
    const r = ejecutar(c, nombre, args);
    return { ...r, avisos: [...r.avisos, `No se han podido pedir los precios de mercado (${(e as Error).message}): se valora con el precio de la última operación.`] };
  }
  return ejecutar(c, nombre, args, m);
}
