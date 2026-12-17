/** get_positions y get_performance a precios de mercado: los mismos cierres que get_value_history. */
import { z } from "zod";
import { cierres, cierresA, historia, mercado } from "./historia.js";
import type { AMercado } from "./core/rentabilidad.js";
import type { Resultado } from "./core/types.js";
import { HERRAMIENTAS, ejecutar, finPeriodo, tiposQueFaltan, type Cartera } from "./tools.js";
import type { Precios } from "./precios/index.js";
import type { Contexto } from "./tools-v2.js";

const dia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const masDias = (f: string, n: number) => dia(Date.parse(f) + n * 86400_000);

/** Las herramientas de tools.ts que valoran con precios de mercado cuando el servidor los tiene (get_realized_gains, solo para saber el tipo). */
export const VALORADAS = new Set(["get_positions", "get_performance", "get_overview", "get_allocation", "get_bank_view", "get_realized_gains"]);

/** get_overview es la primera llamada: no espera los cierres más de esto. */
export const PLAZO_RESUMEN_MS = 5_000;

/** Si a algo de lo que se valora (`isins`) le falta el cierre porque alguna fuente no ha respondido: que se diga y que se puede volver a llamar. */
function avisoSinRespuesta(m: AMercado, isins: string[], nombre?: string): string[] {
  if (!isins.some((isin) => m.sinRespuesta?.has(isin))) return [];
  const motivo = nombre === "get_overview" ? `Alguna fuente de precios no ha respondido o va lenta (get_overview espera los cierres como mucho ${PLAZO_RESUMEN_MS / 1000} s)` : "Alguna fuente de precios no ha respondido";
  return [`${motivo}: lo que no tiene cierre se valora con el precio de su última operación (ver avisos). Suele ser pasajero: vuelve a llamar a ${nombre ?? "esta herramienta"} dentro de un par de minutos para tenerlo a mercado.`];
}

/**
 * El tipo de los productos fuera del catálogo que cambia la regla de recompra lo da la fuente de precios (como en
 * get_positions): así el resultado fiscal no depende de lo que se haya preguntado antes. Si no responde, sigue sin tipo.
 */
export async function deducirTipos(c: Cartera, p: Precios) {
  await Promise.all(
    tiposQueFaltan(c).map((isin) => {
      const f = c.final.ventas.filter((v) => v.isin === isin).at(-1)!.fecha;
      return mercado(c, p, [isin], masDias(f, -10), f);
    }),
  );
}

/** Los cierres de la fecha de los datos (o de `fecha`, si es anterior), para las herramientas que reparten el patrimonio; sin precios, el aviso. */
export async function cierresDelReparto(ctx: Contexto, fecha?: string): Promise<{ m?: AMercado; avisos: string[] }> {
  const c = ctx.cartera();
  if (!ctx.precios || !c.movs.length) return { avisos: [] };
  try {
    const f = fecha && fecha < c.corte ? fecha : c.corte;
    const m = await cierresA(c, ctx.precios, f);
    return { m, avisos: avisoSinRespuesta(m, [...c.estado(f).lotes.keys()]) };
  } catch (e) {
    return { avisos: [`No se han podido pedir los precios de mercado (${(e as Error).message}): se valora con el precio de la última operación.`] };
  }
}

/** Como `ejecutar`, pero antes busca los cierres de mercado que necesita la herramienta (hasta ayer: el de hoy aún no es un cierre). */
export async function ejecutarValorada(ctx: Contexto, nombre: string, args: unknown): Promise<Resultado<unknown>> {
  const c = ctx.cartera();
  const h = HERRAMIENTAS.find((x) => x.nombre === nombre);
  if (!ctx.precios || !h || !c.movs.length) return ejecutar(c, nombre, args);
  const a = z.object(h.esquema).parse(args ?? {}) as { fecha?: string; desde?: string; hasta?: string; isin?: string };
  // get_bank_view solo valora la posición en un producto, si aún lo tiene
  let isins: string[] | null = null;
  if (nombre === "get_bank_view") {
    const r = ejecutar(c, nombre, args) as Resultado<{ producto: { isin: string } | null; posicion_del_cliente: { abierta?: boolean } | null }>;
    const pos = r.datos.posicion_del_cliente;
    if (!pos || pos.abierta === false) return r;
    isins = [r.datos.producto!.isin];
  }
  const p = ctx.precios;
  p.red.reiniciar();
  if (nombre === "get_realized_gains") {
    await deducirTipos(c, p);
    return ejecutar(c, nombre, args);
  }
  const tope = masDias(p.hoy(), -1);
  // un periodo imposible da su error antes de pedir precios
  const fin = nombre === "get_performance" ? finPeriodo(c, a.desde, a.hasta, tope).h : null;
  let m: AMercado;
  let f: string;
  try {
    if (fin) {
      const hi = await historia(c, p, a.desde && a.desde > c.primera ? a.desde : c.primera, fin);
      const ult = hi.diarios.at(-1);
      // como get_value_history: si a algún producto le falta el cierre algún día, no hay TWR de mercado
      const completo = !hi.mercado.errores.size && !hi.diarios.some((d) => d.sin_mercado?.length);
      m = cierres(hi.mercado, tope, ult && completo ? ult.indice_twr / 100 - 1 : null);
      f = fin;
    } else {
      // get_positions puede pasar de la fecha de los datos; get_overview y get_allocation, no
      const pedida: string = nombre === "get_positions" ? (a.fecha ?? c.corte) : a.fecha && a.fecha < c.corte ? a.fecha : c.corte;
      m = await cierresA(c, p, pedida, nombre === "get_overview" ? PLAZO_RESUMEN_MS : undefined);
      f = pedida > tope ? tope : pedida;
    }
  } catch (e) {
    const r = ejecutar(c, nombre, args);
    return { ...r, avisos: [...r.avisos, `No se han podido pedir los precios de mercado (${(e as Error).message}): se valora con el precio de la última operación.`] };
  }
  const r = ejecutar(c, nombre, args, m);
  return { ...r, avisos: [...avisoSinRespuesta(m, isins ?? [...c.estado(f).lotes.keys()], nombre), ...r.avisos] };
}
