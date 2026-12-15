/** Las herramientas que usan la red (precios de mercado) o cambian los datos cargados. */
import { z } from "zod";
import { conAvisos, ejecutar, exigirMovimientos, fecha, idProducto, res } from "./tools.js";
import { clasesDe, evaluarDecisiones, historia, instrumento, muestrear, operaciones, valorHistorico } from "./historia.js";
import { FUENTES } from "./precios/fuentes.js";
import { morningstarBuscar } from "./precios/fuentes.js";
import { ficheroCaptura } from "./core/capturas.js";
const dia = (ms) => new Date(ms).toISOString().slice(0, 10);
const masDias = (f, n) => dia(Date.parse(f) + n * 86400_000);
const pct = (x) => Math.round(x * 10000) / 100;
const AVISO_FUENTES = "Precios de fuentes públicas (gestoras, bolsas, Morningstar, Yahoo, Boursorama; cambio del BCE), para uso personal y no comercial: di siempre de qué fuente sale cada precio y si es oficial.";
function precios(ctx) {
    if (!ctx.precios)
        throw new Error("Este servidor no tiene acceso a precios de mercado.");
    ctx.precios.red.reiniciar();
    return ctx.precios;
}
function espacio(ctx) {
    if (!ctx.espacio)
        throw new Error("Este servidor no guarda datos: en la versión web solo están los datos de ejemplo. Para usar tus datos, instala el servidor en tu ordenador (ver README).");
    if (ctx.espacio.soloLectura)
        throw new Error(ctx.espacio.soloLectura);
    return ctx.espacio;
}
function resumenSerie(s) {
    const ps = s.puntos;
    const lo = ps.reduce((a, p) => (p.precio_eur < a.precio_eur ? p : a));
    const hi = ps.reduce((a, p) => (p.precio_eur > a.precio_eur ? p : a));
    return {
        primero: { fecha: ps[0].fecha, precio_eur: ps[0].precio_eur },
        ultimo: { fecha: ps[ps.length - 1].fecha, precio_eur: ps[ps.length - 1].precio_eur },
        variacion_pct: pct(ps[ps.length - 1].precio_eur / ps[0].precio_eur - 1),
        minimo: { fecha: lo.fecha, precio_eur: lo.precio_eur },
        maximo: { fecha: hi.fecha, precio_eur: hi.precio_eur },
    };
}
const fuenteWeb = (s) => ({ fichero: `${s.fuente} (${s.web})` });
/** Busca un producto por nombre en Morningstar: ISIN únicos cuyo nombre tiene todas las palabras dadas. */
async function buscarPorNombre(p, nombre) {
    const palabras = nombre.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    const out = new Map();
    for (const [u, clase] of [["FOESP$$ALL", "fondo"], ["ETALL$$ALL", "etf"], ["E0WWE$$ALL", "accion"]]) {
        const filas = await morningstarBuscar(p.red, nombre, u).catch(() => []);
        for (const f of filas) {
            const n = f.nombre.toLowerCase();
            if (f.isin && palabras.every((w) => n.includes(w)) && !out.has(f.isin))
                out.set(f.isin, { isin: f.isin, nombre: f.nombre, clase });
        }
    }
    return [...out.values()];
}
const posicion = z.object({
    isin: z.string().optional().describe("ISIN (12 caracteres). Si la captura lo enseña, pásalo siempre."),
    nombre: z.string().optional().describe("Nombre del producto tal como sale en la captura."),
    participaciones: z.number().positive().optional(),
    valor_eur: z.number().positive().describe("Valor de la posición en euros en la captura."),
    ganancia_eur: z.number().optional().describe("Ganancia o pérdida que enseña la captura (negativa si pierde)."),
    coste_eur: z.number().optional().describe("Importe invertido que enseña la captura."),
    mercado: z.string().optional().describe("Bolsa (MIC, p. ej. XETR, XMAD) si es un ETF o una acción y la captura lo dice."),
    tipo: z.enum(["fondo", "etf", "etc", "accion"]).optional(),
});
export const HERRAMIENTAS_V2 = [
    {
        nombre: "get_price_history",
        titulo: "Precios históricos de un producto",
        descripcion: "Serie de precios de cierre diarios de un producto (de la cartera o cualquier otro, por ISIN), en euros, de la fuente más oficial disponible: la gestora o la bolsa, y si no, Morningstar, Yahoo o Boursorama. Si el producto está en la cartera, la serie se comprueba con los precios de sus operaciones. Dice la fuente, si es oficial, y el máximo, el mínimo y la variación. Por defecto, desde la primera operación (o el último año) hasta ayer.",
        esquema: {
            producto: z.string().describe("ISIN, o cómo llama el cliente a un producto de su cartera."),
            desde: fecha.optional(),
            hasta: fecha.optional(),
            mercado: z.string().optional().describe("Bolsa (MIC: XETR, XMAD, XPAR, XNAS…) para un ETF o acción que cotiza en varias."),
            tipo: z.enum(["fondo", "etf", "etc", "accion"]).optional().describe("Solo para un ISIN que no está en la cartera, si se sabe."),
        },
        anotaciones: { readOnlyHint: true, openWorldHint: true },
        conDatos: false,
        ejecutar: async (ctx, { producto, desde, hasta, mercado, tipo }) => {
            const p = precios(ctx);
            const c = ctx.cartera();
            const t = producto.trim().toUpperCase();
            const isin = c.movs.length && !/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(t) ? idProducto(c, producto) : t;
            if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin))
                throw new Error(`«${producto}» no es un ISIN ni un producto de la cartera.`);
            const enCartera = c.final.productos.has(isin);
            const ops = enCartera ? operaciones(c, isin) : [];
            const h = hasta ?? masDias(p.hoy(), -1);
            const d = desde ?? (ops.length ? ops.map((o) => o.fecha).sort()[0] : masDias(h, -365));
            if (d > h)
                throw new Error(`La fecha de inicio (${d}) es posterior a la de fin (${h}).`);
            const base = instrumento(c, isin);
            const clases = tipo ? [tipo] : clasesDe(c, isin);
            let s = null;
            const errores = [];
            for (const clase of clases) {
                try {
                    s = await p.serie({ ...base, clase, mercado: mercado?.toUpperCase() ?? base.mercado }, d, h, ops);
                    break;
                }
                catch (e) {
                    errores.push(e.message);
                }
            }
            const ultima = c.final.precios.get(isin);
            if (!s && enCartera && ultima)
                // sin ninguna fuente, el precio de la última operación, dicho así
                return res({ isin, producto: c.final.productos.get(isin) ?? null, fuente: c.origenDeFila.get(ultima.fila) ?? "Excel de movimientos", oficial: false, marca: "ultima_operacion", puntos: [{ fecha: ultima.fecha, precio_eur: ultima.precio }] }, [c.fuenteExcel([ultima.fila])], ultima.fecha, [`No hay precios de mercado (${errores[errores.length - 1] ?? "ninguna fuente responde"}): solo el de la última operación.`]);
            if (!s)
                throw new Error(errores[errores.length - 1] ?? `No hay precios de ${isin}.`);
            if (!s.puntos.length)
                throw new Error(`${s.fuente} no tiene precios de ${isin} entre el ${d} y el ${h}.`);
            const { puntos, frecuencia } = muestrear(s.puntos);
            return res({
                isin,
                producto: c.final.productos.get(isin) ?? c.ficha(isin)?.nombre ?? null,
                fuente: s.fuente,
                oficial: s.oficial,
                marca: s.marca,
                tramos: s.tramos,
                mercado: s.mercado,
                divisa_origen: s.divisa_origen,
                comprobacion_con_operaciones: s.comprobacion,
                resumen: resumenSerie(s),
                frecuencia,
                puntos,
            }, [fuenteWeb(s), ...(enCartera && c.fichero ? [c.fuenteExcel()] : [])], s.puntos[s.puntos.length - 1].fecha, [...s.avisos, AVISO_FUENTES]);
        },
    },
    {
        nombre: "get_value_history",
        titulo: "Evolución diaria del valor de la cartera",
        descripcion: "La serie entera en una llamada: valor de la cartera cada día hábil con precios de mercado, lo invertido, el efectivo, lo aportado neto, la ganancia y un índice de rentabilidad (TWR, base 100) que no se mueve con las aportaciones. Con el máximo, el mínimo y los movimientos del periodo. Por defecto, desde el primer movimiento hasta ayer; si hay más de 400 días, semanal o mensual. Úsala para gráficos y para «cuánto valía en tal fecha».",
        esquema: { desde: fecha.optional(), hasta: fecha.optional() },
        anotaciones: { readOnlyHint: true, openWorldHint: true },
        conDatos: true,
        ejecutar: async (ctx, { desde, hasta }) => {
            const p = precios(ctx);
            const c = ctx.cartera();
            const d = desde && desde > c.primera ? desde : c.primera;
            // una cartera que empieza hoy (una captura de hoy) llega hasta hoy
            const h = hasta ?? (masDias(p.hoy(), -1) < d ? d : masDias(p.hoy(), -1));
            if (d > h)
                throw new Error(`La fecha de inicio (${d}) es posterior a la de fin (${h}).`);
            const hi = await historia(c, p, d, h);
            const datos = valorHistorico(c, hi);
            return res(datos, [c.fuenteExcel(), ...[...hi.mercado.series.values()].map(fuenteWeb)], h, [...hi.avisos, AVISO_FUENTES]);
        },
    },
    {
        nombre: "evaluate_decisions",
        titulo: "¿Qué pasó después de cada decisión?",
        descripcion: "Para cada compra, venta, traspaso o retirada: cuánto valdría hoy (o en fecha_final) lo comprado, lo vendido o lo traspasado, si eso fue a favor o en contra (margen ±2 %), qué hizo el precio a 1, 3, 6 y 12 meses, y el mínimo y el máximo de ±30 días. Con precios de mercado. Se juzga con lo que pasó después, no con lo que se sabía; no es un consejo.",
        esquema: {
            desde: fecha.optional().describe("Solo decisiones desde esta fecha."),
            hasta: fecha.optional().describe("Solo decisiones hasta esta fecha."),
            producto: z.string().optional().describe("ISIN o cómo lo llama el cliente."),
            tipos: z.array(z.enum(["compra", "venta", "traspaso", "retirada"])).optional(),
            fecha_final: fecha.optional().describe("Fecha con la que se compara (por defecto, el último precio disponible)."),
        },
        anotaciones: { readOnlyHint: true, openWorldHint: true },
        conDatos: true,
        ejecutar: async (ctx, o) => {
            const p = precios(ctx);
            const c = ctx.cartera();
            const r = await evaluarDecisiones(c, p, { ...o, producto: o.producto ? idProducto(c, o.producto) : undefined });
            return res({ ...r.datos, precios: r.precios }, [c.fuenteExcel([...new Set(r.filas)].sort((a, b) => a - b)), ...Object.values(r.precios).filter((x) => x.fuente).map((x) => ({ fichero: `${x.fuente} (${x.web})` }))], r.datos.fecha_final ?? null, [...r.avisos, AVISO_FUENTES]);
        },
    },
    {
        nombre: "load_files",
        titulo: "Cargar ficheros del cliente",
        descripcion: "Copia a la carpeta de trabajo el Excel de movimientos y los PDF del banco que indique el cliente, por su ruta en este ordenador (un fichero adjunto al chat no llega al servidor: pide la ruta, p. ej. C:\\Users\\…\\Descargas\\movimientos.xlsx). Solo .xlsx, .xls y .pdf. Con reemplazar: true sustituye el Excel anterior (conserva PDF y capturas). Si algo falla, no cambia nada. Devuelve el resumen de la cartera.",
        esquema: {
            rutas: z.array(z.string()).min(1).describe("Rutas completas de los ficheros."),
            reemplazar: z.boolean().default(false).describe("true para sustituir el Excel que ya hay."),
        },
        anotaciones: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
        conDatos: false,
        ejecutar: async (ctx, { rutas, reemplazar }) => {
            const copiados = await espacio(ctx).cargarFicheros(rutas, reemplazar);
            const r = ejecutar(ctx.cartera(), "get_overview", {});
            return { ...r, datos: { cargados: copiados, resumen: r.datos } };
        },
    },
    {
        nombre: "load_positions",
        titulo: "Cargar posiciones de una captura",
        descripcion: "Guarda lo que había en una cuenta en una fecha, leído de una captura de pantalla del banco o del bróker: por cada producto, su ISIN (o nombre), su valor en euros y, si se ven, participaciones, ganancia o importe invertido; y el efectivo. Cada posición entra a su valor de ese día: la rentabilidad se cuenta desde la captura, y la ganancia anterior se guarda aparte. Una captura nueva de la misma cuenta sustituye a la anterior. Antes de llamarla, enseña al cliente lo que has leído y que lo confirme.",
        esquema: {
            cuenta: z.string().describe("Nombre de la cuenta o entidad (p. ej. «MyInvestor»)."),
            fecha: fecha.describe("Fecha de la captura."),
            posiciones: z.array(posicion).min(1),
            efectivo_eur: z.number().min(0).optional(),
            total_eur: z.number().positive().optional().describe("Total que enseña la captura, para comprobar."),
        },
        anotaciones: { readOnlyHint: false, openWorldHint: true, destructiveHint: true },
        conDatos: false,
        ejecutar: async (ctx, a) => {
            const esp = espacio(ctx);
            const p = precios(ctx);
            const c = ctx.cartera();
            const cuenta = String(a.cuenta).trim();
            if (!/^[\p{L}\p{N} _-]{1,40}$/u.test(cuenta))
                throw new Error("El nombre de la cuenta solo puede llevar letras, números, espacios, «_» y «-» (hasta 40).");
            const avisos = [];
            const enExcel = new Set(c.movs.filter((m) => !m.origen && m.isin).map((m) => m.isin));
            const deOtras = new Map(c.movs.filter((m) => m.origen && m.origen.toLowerCase() !== ficheroCaptura(cuenta).toLowerCase() && m.isin).map((m) => [m.isin, m.origen]));
            const posiciones = [];
            for (const x of a.posiciones) {
                let isin = x.isin?.trim().toUpperCase();
                let nombre = x.nombre ?? "";
                let clase = x.tipo;
                if (!isin) {
                    if (!x.nombre)
                        throw new Error("Cada posición necesita su ISIN o su nombre.");
                    const cands = await buscarPorNombre(p, x.nombre);
                    if (cands.length !== 1)
                        throw new Error(cands.length
                            ? `«${x.nombre}» puede ser varios productos: ${cands.slice(0, 8).map((k) => `${k.nombre} (${k.isin})`).join("; ")}. Pide al cliente el ISIN.`
                            : `No encuentro «${x.nombre}». Pide al cliente el ISIN.`);
                    [isin, nombre, clase] = [cands[0].isin, cands[0].nombre, cands[0].clase];
                }
                if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin))
                    throw new Error(`«${isin}» no es un ISIN válido.`);
                if (enExcel.has(isin))
                    throw new Error(`${isin} ya está en el Excel de movimientos: un producto no puede venir a la vez del Excel y de una captura.`);
                if (deOtras.has(isin))
                    throw new Error(`${isin} ya está en otra captura (${deOtras.get(isin)}).`);
                if (posiciones.some((y) => y.isin === isin))
                    throw new Error(`${isin} sale dos veces en la captura.`);
                if (x.coste_eur !== undefined && x.ganancia_eur !== undefined && Math.abs(x.valor_eur - x.coste_eur - x.ganancia_eur) > 1)
                    throw new Error(`${nombre || isin}: valor (${x.valor_eur}) ≠ invertido (${x.coste_eur}) + ganancia (${x.ganancia_eur}). Revisa la captura.`);
                let q = x.participaciones;
                let precio;
                let fechaPrecio = a.fecha;
                if (q)
                    precio = x.valor_eur / q;
                else {
                    const ins = instrumento(c, isin);
                    const clases = clase ? [clase] : clasesDe(c, isin);
                    let s = null;
                    let error = "";
                    for (const k of clases) {
                        s = await p.serie({ ...ins, clase: k, mercado: x.mercado?.toUpperCase() ?? ins.mercado }, masDias(a.fecha, -7), a.fecha).catch((e) => ((error = e.message), null));
                        if (s?.puntos.length) {
                            if (!c.tipo(isin))
                                clase = k;
                            break;
                        }
                    }
                    if (!s)
                        throw new Error(error);
                    const ult = s.puntos[s.puntos.length - 1];
                    if (!ult)
                        throw new Error(`No hay precio de ${nombre || isin} en la semana anterior al ${a.fecha}: pide las participaciones.`);
                    q = x.valor_eur / ult.precio_eur;
                    precio = ult.precio_eur;
                    fechaPrecio = ult.fecha;
                    if (!nombre)
                        nombre = c.ficha(isin)?.nombre ?? "";
                    avisos.push(`${nombre || isin}: participaciones estimadas (${Math.round(q * 1e4) / 1e4}) con el precio del ${ult.fecha} de ${s.fuente}.`);
                }
                posiciones.push({
                    isin,
                    producto: nombre || c.ficha(isin)?.nombre || isin,
                    participaciones: q,
                    precio,
                    fecha_precio: fechaPrecio,
                    valor_eur: x.valor_eur,
                    ganancia_previa_eur: x.ganancia_eur ?? (x.coste_eur !== undefined ? Math.round((x.valor_eur - x.coste_eur) * 100) / 100 : null),
                    participaciones_estimadas: !x.participaciones,
                    ...(clase ? { tipo: clase } : {}),
                    ...(x.mercado ? { mercado: x.mercado.toUpperCase() } : {}),
                });
            }
            const suma = posiciones.reduce((s, x) => s + x.valor_eur, 0) + (a.efectivo_eur ?? 0);
            if (a.total_eur !== undefined && Math.abs(suma - a.total_eur) > 1)
                throw new Error(`Las posiciones y el efectivo suman ${Math.round(suma * 100) / 100} €, y el total de la captura es ${a.total_eur} €. Revisa que no falte nada.`);
            const sustituye = await esp.guardarCaptura({ cuenta, fecha: a.fecha, posiciones, efectivo_eur: a.efectivo_eur ?? null, total_eur: a.total_eur ?? null });
            if (sustituye)
                avisos.push(`Sustituye a la captura anterior de ${cuenta}.`);
            avisos.push("La rentabilidad de estas posiciones se cuenta desde la captura. Su coste es su valor en la captura, no el coste fiscal real: una venta simulada no da la ganancia fiscal.");
            const r = ejecutar(ctx.cartera(), "get_overview", {});
            return { ...r, datos: { guardada: ficheroCaptura(cuenta), posiciones, resumen: r.datos }, avisos: [...avisos, ...r.avisos] };
        },
    },
    {
        nombre: "load_example",
        titulo: "Cargar la cartera de ejemplo",
        descripcion: "Carga en memoria la cartera de ejemplo (una clienta ficticia con su Excel y los informes del banco) para probar el servidor. No toca los datos guardados del cliente; clear_data vuelve a ellos.",
        esquema: {},
        anotaciones: { readOnlyHint: false, openWorldHint: false },
        conDatos: false,
        ejecutar: async (ctx) => {
            await espacio(ctx).cargarEjemplo();
            const r = ejecutar(ctx.cartera(), "get_overview", {});
            return { ...r, avisos: ["Es la cartera de ejemplo, no la del cliente.", ...r.avisos] };
        },
    },
    {
        nombre: "clear_data",
        titulo: "Borrar los datos cargados",
        descripcion: "Con el ejemplo cargado, lo quita y vuelve a los datos guardados del cliente. Si no, borra de la carpeta de trabajo lo que cargó el servidor (Excel, PDF y capturas). Pide confirmación al cliente antes.",
        esquema: { confirmar: z.literal(true).describe("true, tras confirmarlo con el cliente.") },
        anotaciones: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
        conDatos: false,
        ejecutar: async (ctx) => {
            const msg = await espacio(ctx).borrar();
            return res({ hecho: msg }, [], null, []);
        },
    },
];
export async function ejecutarV2(ctx, nombre, args) {
    const h = HERRAMIENTAS_V2.find((x) => x.nombre === nombre);
    if (!h)
        throw new Error(`Herramienta desconocida: ${nombre}`);
    const parsed = z.object(h.esquema).parse(args ?? {});
    const c = ctx.cartera();
    if (h.conDatos)
        exigirMovimientos(c, nombre, parsed);
    const r = await h.ejecutar(ctx, parsed);
    return conAvisos(ctx.cartera(), nombre, r);
}
export { FUENTES };
