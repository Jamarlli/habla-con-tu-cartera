/** Las herramientas que usan la red (precios de mercado) o cambian los datos cargados. */
import { z } from "zod";
import { avisosValor, conAvisos, exigirMovimientos, fecha, idProducto, res } from "./tools.js";
import { cierresDelReparto, deducirTipos, ejecutarValorada } from "./valoracion.js";
import { clasesDe, compararCon, evaluarDecisiones, fmtEur, historia, instrumento, muestrear, operaciones, recortarATamano, valorHistorico } from "./historia.js";
import { SIMULAR_VENTA, esTodo, simularVentas } from "./tools.js";
import { mercado, precioEn } from "./historia.js";
import { FUENTES } from "./precios/fuentes.js";
import { morningstarBuscar } from "./precios/fuentes.js";
import { SinPrecios } from "./precios/index.js";
import { ficheroCaptura, totalesCaptura } from "./core/capturas.js";
import { avisoIsin, isinValido, normalizar } from "./core/movimientos.js";
import { GRUPOS, SIN_DATOS, nombrePais } from "./core/paises.js";
import { PREGUNTAS, carteraModelo, perfilParecido } from "./perfil.js";
import { ACCIONES_SIN_SECTOR, composiciones, fichaFondo } from "./exposicion.js";
const dia = (ms) => new Date(ms).toISOString().slice(0, 10);
const masDias = (f, n) => dia(Date.parse(f) + n * 86400_000);
const pct = (x) => Math.round(x * 10000) / 100;
const eur = (x) => Math.round(x * 100) / 100;
const AVISO_FUENTES = "Precios de fuentes públicas (gestoras, bolsas, Morningstar, Yahoo, Boursorama; cambio del BCE), para uso personal y no comercial: di siempre de qué fuente sale cada precio y si es oficial.";
function precios(ctx) {
    if (!ctx.precios)
        throw new Error("Este servidor no tiene acceso a precios de mercado.");
    ctx.precios.red.reiniciar();
    return ctx.precios;
}
function espacio(ctx) {
    if (!ctx.espacio)
        throw new Error(ctx.subir
            ? `Este conector solo tiene la cartera de ejemplo y no guarda nada. Para usar los datos del cliente, que cree su enlace personal en ${ctx.subir} (con sus ficheros, o sin ninguno si solo tiene una captura), lo añada como conector y te lo pida allí.`
            : "Este servidor no guarda datos: en la versión web solo están los datos de ejemplo. Para usar tus datos, instala el servidor en tu ordenador (ver README).");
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
/** Palabras de un nombre comercial, sin signos («U.S.» → «us»). */
const palabrasDe = (s) => normalizar(s.replace(/\b([a-z])\.(?=[a-z]\.)/gi, "$1").replace(/\b([a-z])\.(?=\s|$)/gi, "$1")).split(" ").filter((w) => w.length > 1);
/** Palabras que un nombre comercial lleva o no según dónde salga: no hace falta que coincidan. */
const RELLENO = new Set(["fund", "fondo", "fi", "eur", "euro", "acc", "accumulation", "acumulacion", "inc", "dis", "class", "clase", "the", "de", "del", "la", "el", "index", "indice", "ucits", "etf", "investor", "inv", "shares", "share"]);
/**
 * Busca un producto por nombre: primero en el catálogo y, si no, en Morningstar. ISIN únicos cuyo nombre tiene todas las palabras dadas
 * (si no sale ninguno, sin las de relleno como «Fund», «EUR» o «Acc»). Si Morningstar no responde, lo dice: no es lo mismo que no encontrarlo.
 */
async function buscarPorNombre(p, nombre, cat = {}) {
    const todas = palabrasDe(nombre);
    const clave = todas.filter((w) => !RELLENO.has(w));
    const tiene = (n, ws) => {
        const ps = new Set(palabrasDe(n));
        return ws.every((w) => ps.has(w));
    };
    const elegir = (xs) => {
        const estrictos = xs.filter((x) => tiene(x.nombre, todas));
        return estrictos.length || !clave.length ? estrictos : xs.filter((x) => tiene(x.nombre, clave));
    };
    const claseDe = (t) => (t === "ETF" ? "etf" : t === "ETC" ? "etc" : /acci/i.test(t ?? "") ? "accion" : "fondo");
    const enCatalogo = elegir(Object.entries(cat).map(([isin, f]) => ({ isin, nombre: f.nombre, clase: claseDe(f.tipo) })));
    if (enCatalogo.length)
        return enCatalogo;
    const out = new Map();
    const errores = [];
    for (const [u, clase] of [["FOESP$$ALL", "fondo"], ["ETALL$$ALL", "etf"], ["E0WWE$$ALL", "accion"]]) {
        const filas = await morningstarBuscar(p.red, clave.length ? clave.join(" ") : nombre, u).catch((e) => (errores.push(e.message), []));
        for (const f of filas)
            if (f.isin && !out.has(f.isin))
                out.set(f.isin, { isin: f.isin, nombre: f.nombre, clase });
    }
    if (errores.length === 3)
        throw new Error(`No puedo buscar «${nombre}» por nombre ahora: la búsqueda de Morningstar no responde (${errores[0]}). No es que no exista: pide al cliente el ISIN o vuelve a intentarlo.`);
    return elegir([...out.values()]);
}
const posicion = z.object({
    isin: z.string().optional().describe("ISIN (12 caracteres). Si la captura lo enseña, pásalo siempre."),
    nombre: z.string().optional().describe("Nombre del producto tal como sale en la captura."),
    participaciones: z.number().min(0).optional(),
    valor_eur: z.number().min(0).describe("Valor de la posición en euros en la captura, como número (1.234,56 € → 1234.56)."),
    ganancia_eur: z.number().optional().describe("Ganancia o pérdida que enseña la captura (negativa si pierde)."),
    coste_eur: z.number().optional().describe("Importe invertido que enseña la captura."),
    mercado: z.string().optional().describe("Bolsa (MIC, p. ej. XETR, XMAD) si es un ETF o una acción y la captura lo dice."),
    tipo: z.enum(["fondo", "etf", "etc", "accion"]).optional(),
    fecha_precio: fecha.optional().describe("Fecha del precio de esta posición si el documento la da y es anterior a la de la captura (p. ej. un fondo valorado a un día antes)."),
});
const EFECTIVO = "Efectivo de las cuentas";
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
            const hoy = p.hoy();
            const avisosFecha = hasta && hasta > hoy ? [`La fecha final pedida (${hasta}) es futura: llega hasta hoy, con el último cierre publicado.`] : [];
            const h = hasta ? (hasta > hoy ? hoy : hasta) : masDias(hoy, -1);
            const d = desde ?? (ops.length ? ops.map((o) => o.fecha).sort()[0] : masDias(h, -365));
            if (d > h)
                throw new Error(`La fecha de inicio (${d}) es posterior a la de fin (${h}).`);
            const base = instrumento(c, isin);
            // con un tipo dado que no es el suyo (un ETF pedido como fondo), se prueban también los otros
            const clases = tipo ? [tipo, ...["fondo", "etf", "accion"].filter((x) => x !== tipo)] : clasesDe(c, isin);
            let s = null;
            let clase = null;
            const errores = [];
            let sinRespuesta = null;
            for (const k of clases) {
                try {
                    s = await p.serie({ ...base, clase: k, mercado: mercado?.toUpperCase() ?? base.mercado }, d, h, ops);
                    clase = k;
                    break;
                }
                catch (e) {
                    errores.push(e.message);
                    if (e instanceof SinPrecios && e.sinRespuesta) {
                        sinRespuesta ??= e.message;
                        if (tipo)
                            break; // no ha respondido: probar otro tipo no aclara nada
                    }
                }
            }
            if (sinRespuesta)
                errores.push(sinRespuesta); // el motivo que se da: vale la pena volver a intentarlo
            if (s && tipo && clase !== tipo)
                avisosFecha.push(`No se encuentra como ${tipo}; sale como ${clase}.`);
            const ultima = c.final.precios.get(isin);
            if (!s && enCartera && ultima)
                // sin ninguna fuente, el precio de la última operación, dicho así
                return res({ isin, producto: c.final.productos.get(isin) ?? null, fuente: c.origenDeFila.get(ultima.fila) ?? "Excel de movimientos", oficial: false, marca: "ultima_operacion", puntos: [{ fecha: ultima.fecha, precio_eur: ultima.precio }] }, [c.fuenteExcel([ultima.fila])], ultima.fecha, [`No hay precios de mercado (${errores[errores.length - 1] ?? "ninguna fuente responde"}): solo el de la última operación.`]);
            if (!s)
                throw new Error(errores[errores.length - 1] ?? `No hay precios de ${isin}.`);
            if (!s.puntos.length)
                throw new Error(`${s.fuente} no tiene precios de ${isin} entre el ${d} y el ${h}.`);
            const { puntos, frecuencia } = muestrear(s.puntos);
            const nombre = c.final.productos.get(isin) ?? c.ficha(isin)?.nombre ?? (await p.fichaMs(isin, clase, s.mercado).catch(() => null))?.nombre ?? null;
            const esEtc = clase === "etc" || base.clase === "etc" || /\bETC\b/i.test(nombre ?? "");
            return res({
                isin,
                producto: nombre,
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
            }, [fuenteWeb(s), ...(enCartera && c.fichero ? [c.fuenteExcel()] : [])], s.puntos[s.puntos.length - 1].fecha, [...avisosFecha, ...s.avisos, ...(esEtc ? ["Es el precio de una participación del ETC (cada una equivale a una cantidad fija del metal), no el de una onza."] : []), AVISO_FUENTES]);
        },
    },
    {
        nombre: "get_value_history",
        titulo: "Evolución del valor de la cartera",
        descripcion: "La serie entera en una llamada, con precios de mercado: valor de la cartera, lo invertido, el efectivo, lo aportado neto, la ganancia y un índice de rentabilidad (TWR, base 100) que no se mueve con las aportaciones. Con el máximo, el mínimo (solo el valor más bajo), la caída máxima del TWR (el peor momento), la rentabilidad anual si el periodo dura un año o más y los movimientos. Por defecto, desde el primer movimiento hasta ayer (cada producto con su último precio publicado; la fecha de cada fuente va en precios), con un punto por día hasta 60 días y, si son más, uno por semana o por mes (el máximo y el mínimo salen igual de los diarios). Para gráficos y evolución, la serie. Para lo que vale hoy, get_positions con la fecha de hoy. Para lo que valía un día concreto, hasta = ese día y solo_resumen: true: la cifra es resumen.valor_final_eur. El resumen trae también la fecha real de los precios (precios_a_fecha), el desglose de la ganancia con la cuenta escrita (explicacion) y, si el periodo pasa de la fecha de los datos, lo que valía entonces y cuánto ha cambiado desde ese día (a_fecha_de_los_datos). Para lo que vale un solo producto, resumen.posiciones: participaciones, precio, fecha del precio y valor de cada uno al final del periodo (redondeados uno a uno: con efectivo_eur y traspasos_en_curso_eur suman el valor final, salvo algún céntimo). Da esas cifras, no las calcules.",
        esquema: {
            desde: fecha.optional(),
            hasta: fecha.optional(),
            frecuencia: z.enum(["diaria", "semanal", "mensual"]).optional().describe("Solo si hace falta otra: por defecto se elige para que la serie sea corta."),
            solo_resumen: z.boolean().optional().describe("true: solo el resumen (valor final, valor de cada posición, ganancia, rentabilidad, máximo y mínimo), sin la serie ni los movimientos."),
            cuenta: z.string().optional().describe("Si pregunta por una sola cuenta o bróker: su nombre, tal como sale en nombres_de_cuenta de get_overview. Sin cuenta, toda la cartera."),
            comparar_con: z
                .string()
                .optional()
                .describe("Para compararla con un índice: «MSCI World», «S&P 500», «Euro Stoxx 50», «Nasdaq 100», «MSCI ACWI», «FTSE All-World» o «emergentes» (se mide con un ETF que lo replica), o el ISIN de un fondo o ETF. Da su rentabilidad en el mismo periodo y la diferencia con el TWR de la cartera."),
        },
        anotaciones: { readOnlyHint: true, openWorldHint: true },
        conDatos: true,
        ejecutar: async (ctx, { desde, hasta, frecuencia, solo_resumen, comparar_con }) => {
            const p = precios(ctx);
            // con cuenta, ejecutarV2 ya da la cartera de esa cuenta sola
            const c = ctx.cartera();
            const d = desde && desde > c.primera ? desde : c.primera;
            const hoy = p.hoy();
            const dmy = (x) => x.split("-").reverse().join("-");
            if (desde && desde > hoy)
                throw new Error(`La fecha de inicio pedida (${dmy(desde)}) es futura (hoy es ${dmy(hoy)}): todavía no hay precios de ese periodo. Para lo que vale ahora, get_positions con la fecha de hoy.`);
            if (hasta && hasta < c.primera) {
                const captura = c.movs.some((m) => m.fecha === c.primera && m.origen && (m.tipo === "Posición inicial" || m.tipo === "Efectivo inicial"));
                throw new Error(`La cartera empieza el ${dmy(c.primera)}${captura ? " (captura)" : " (primer movimiento)"}: no hay datos del periodo pedido, que acaba el ${dmy(hasta)}.`);
            }
            // como get_positions y get_performance, hasta ayer (el de hoy aún no es un cierre), siempre igual; una cartera que empieza hoy (una captura de hoy) llega hasta hoy
            const ayer = masDias(hoy, -1);
            const h = hasta && hasta < ayer ? hasta : ayer < d ? d : ayer;
            const futura = hasta && hasta > h ? [`La fecha final pedida (${hasta}) es ${hasta > hoy ? "futura" : "la de hoy"}: llega hasta el ${h}, el último día con cierres, como get_positions y get_performance (la fecha de cada precio va en precios_a_fecha).`] : [];
            if (d > h)
                throw new Error(`La fecha de inicio (${d}) es posterior a la de fin (${h}).`);
            const hi = await historia(c, p, d, h);
            const { puntos, eventos, frecuencia: f, avisos: avisosSerie, ...resumen } = valorHistorico(c, hi, frecuencia, solo_resumen === true);
            const cmp = comparar_con ? await compararCon(c, p, comparar_con, hi.baseTwr, h, resumen.resumen?.rentabilidad_twr_pct ?? null) : null;
            const conCmp = cmp ? { ...resumen, comparacion: cmp.comparacion } : resumen;
            const datos = solo_resumen === true ? conCmp : recortarATamano({ ...conCmp, frecuencia: f, puntos, eventos }, avisosSerie);
            const soloCuenta = c.nombreCuenta
                ? [`Solo la cuenta ${c.nombreCuenta}, con datos hasta el ${c.corte.split("-").reverse().join("-")}. Un traspaso desde o hacia otra cuenta sale aquí como retirada o aportación, y un producto que también está en otra cuenta, si no tiene precio de mercado, se valora con el de su última operación en esta.`]
                : [];
            return res(datos, [c.fuenteExcel(), ...[...hi.mercado.series.values()].map(fuenteWeb), ...(cmp?.serie ? [fuenteWeb(cmp.serie)] : [])], h, [...soloCuenta, ...futura, ...avisosSerie, ...hi.avisos, AVISO_FUENTES]);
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
        nombre: "get_exposure",
        titulo: "Exposición por país, grupo de países, divisa, clase de activo o sector",
        descripcion: "Cuánto del patrimonio está en cada país (por dentro de los fondos), en cada grupo de países (EE. UU., fuera de EE. UU., Unión Europea, zona euro, OTAN, G7, Asia-Pacífico, emergentes…), en cada divisa, en cada clase de activo (renta variable, renta fija, liquidez, otros) o en cada sector de su renta variable (tecnología, salud, servicios financieros…), en euros y en % del patrimonio. Sale de la última cartera publicada de cada fondo en Morningstar; una acción cuenta en el país de su ISIN. Con el detalle por producto (países o sectores principales, clases, si está cubierto a euros) y el enlace a cada ficha.",
        esquema: {
            por: z.enum(["pais", "grupo", "divisa", "clase", "sector"]).default("pais"),
            fecha: fecha.optional().describe("Fecha de las posiciones (por defecto, la última de los datos)."),
        },
        anotaciones: { readOnlyHint: true, openWorldHint: true },
        conDatos: true,
        ejecutar: async (ctx, { por, fecha: f }) => {
            const p = precios(ctx);
            const c = ctx.cartera();
            // los mismos cierres de mercado que get_positions
            const v = await cierresDelReparto(ctx, f);
            const k = await composiciones(c, p, f, v.m);
            const total = k.patrimonio;
            const peso = (v) => (total > 0 ? pct(v / total) : null);
            // sin el efectivo de las cuentas (que no está en ningún país ni divisa de inversión)
            const esEfectivo = (x) => !x.isin && x.producto === "Efectivo";
            const efectivo = por === "pais" || por === "grupo" ? k.filas.filter(esEfectivo).reduce((s, x) => s + x.valor, 0) : 0;
            const invertido = total - efectivo;
            const pesoInv = (v) => (efectivo > 0 && invertido > 0 ? { peso_sobre_lo_invertido_pct: pct(v / invertido) } : {});
            const grupos = new Map();
            for (const x of k.filas) {
                if (efectivo > 0 && esEfectivo(x)) {
                    grupos.set(EFECTIVO, x.valor); // aparte del «sin país» de los fondos
                    continue;
                }
                const m = por === "clase" ? x.clases : por === "divisa" ? x.divisas : por === "sector" ? x.sectores : x.paises;
                for (const [g, fr] of m)
                    grupos.set(g, (grupos.get(g) ?? 0) + fr * x.valor);
            }
            let reparto;
            if (por === "grupo") {
                const conPais = [...grupos].filter(([g]) => /^[A-Z]{3}$/.test(g));
                reparto = GRUPOS.map((gr) => {
                    const dentro = conPais.filter(([g]) => (gr.paises ? gr.paises.has(g) : g !== "USA")).sort((a, b) => b[1] - a[1]);
                    const v = dentro.reduce((s, [, x]) => s + x, 0);
                    // los países del grupo que hay en la cartera, para pintarlo en un mapa
                    return { grupo: gr.nombre, valor_eur: eur(v), peso_pct: peso(v), ...pesoInv(v), paises: dentro.map(([g, x]) => ({ iso3: g, pais: nombrePais(g), valor_eur: eur(x) })).filter((x) => x.valor_eur >= 0.01) };
                });
                for (const [g, v] of grupos)
                    if (!/^[A-Z]{3}$/.test(g))
                        reparto.push({ grupo: g, valor_eur: eur(v), peso_pct: peso(v), ...(g !== EFECTIVO ? pesoInv(v) : {}) });
            }
            else
                reparto = [...grupos]
                    .sort((x, y) => y[1] - x[1])
                    .map(([g, v]) => (por === "pais" && /^[A-Z]{3}$/.test(g) ? { grupo: nombrePais(g), iso3: g, valor_eur: eur(v), peso_pct: peso(v), ...pesoInv(v) } : { grupo: g, valor_eur: eur(v), peso_pct: peso(v), ...(g !== EFECTIVO ? pesoInv(v) : {}) }));
            reparto = reparto.filter((r) => Math.abs(r.valor_eur) >= 0.005);
            const rfAprox = k.filas.filter((x) => x.divisaRf?.startsWith("aproximada")).map((x) => x.producto);
            const avisos = [
                ...(k.faltan.length ? [`Reparto incompleto: faltan por consultar ${k.faltan.join("; ")} (van a «${SIN_DATOS}»). No des estas cifras como definitivas: vuelve a llamar.`] : []),
                "La composición de cada fondo es la última publicada (fecha en por_producto), no la de la fecha de las posiciones.",
                ...(por === "pais" || por === "grupo" ? ["Los países son los de Morningstar: cada empresa cuenta en el país de su domicilio (no en el del índice) y cada bono, en el de su emisor."] : []),
                ...(por === "divisa"
                    ? [
                        "La renta variable cuenta en la divisa del país de cada empresa. La renta fija, en la moneda de sus bonos cuando se sabe (divisa_renta_fija en por_producto). La liquidez de cada fondo, en la divisa del fondo. Un fondo cubierto a euros cuenta entero en euros.",
                        ...(rfAprox.length ? [`Aproximación: de ${rfAprox.join("; ")} no se sabe la moneda de sus bonos; su renta fija cuenta en la divisa del país del emisor, que puede no ser la del bono (un bono en dólares de México cuenta en pesos). Para la cifra exacta, su ficha.`] : []),
                    ]
                    : []),
                ...(por === "sector"
                    ? [
                        "Sectores de Morningstar: los de la renta variable de los fondos (ponderados por valor y por la parte de renta variable de cada uno) y el de cada acción suelta; la renta fija, la liquidez y lo demás van por su clase. Fecha de cada cartera en por_producto.",
                        ...(k.sinSector.length
                            ? [`No se ha podido saber el sector de ${k.sinSector.join("; ")} (va a «${ACCIONES_SIN_SECTOR}»): la cifra de cada sector no incluye estas acciones. No lo estimes por tu cuenta; vuelve a llamar más tarde.`]
                            : []),
                    ]
                    : []),
                ...(por === "grupo" ? ["Los grupos se solapan (un país está en varios): sus % no suman 100. «Fuera de EE. UU.» es todo lo que tiene país y no es EE. UU. Cada grupo trae sus países con valor (iso3), para un mapa."] : []),
                ...(efectivo > 0 ? [`El efectivo de las cuentas va en su propia fila («${EFECTIVO}»); peso_pct es sobre todo el patrimonio y peso_sobre_lo_invertido_pct, sin ese efectivo.`] : []),
                ...k.avisos,
                ...v.avisos,
                ...avisosValor(c, c.estado(k.fecha), k.fecha, v.m),
            ];
            const urls = [...new Set(k.filas.map((x) => x.fuente).filter((u) => !!u))];
            return res({
                por,
                fecha_posiciones: k.fecha,
                patrimonio_eur: eur(total),
                ...(efectivo > 0 ? { efectivo_eur: eur(efectivo), invertido_eur: eur(invertido) } : {}),
                completo: k.faltan.length === 0,
                ...(k.faltan.length ? { faltan_por_consultar: k.faltan } : {}),
                reparto,
                por_producto: k.filas
                    .filter((x) => x.isin)
                    .map((x) => ({
                    isin: x.isin,
                    producto: x.producto,
                    valor_eur: eur(x.valor),
                    peso_pct: peso(x.valor),
                    composicion_fecha: x.fecha,
                    ficha: x.fuente,
                    divisa_cubierta: x.cubierta ? "EUR" : null,
                    clases: Object.fromEntries([...x.clases].map(([g, fr]) => [g, pct(fr)]).filter(([, v]) => v !== 0)),
                    principales: [...x.paises]
                        .sort((a, b) => b[1] - a[1])
                        .slice(0, 5)
                        .map(([g, fr]) => ({ pais: /^[A-Z]{3}$/.test(g) ? nombrePais(g) : g, iso3: /^[A-Z]{3}$/.test(g) ? g : null, peso_pct: pct(fr) })),
                    ...(por === "divisa" && x.divisaRf && !x.cubierta ? { divisa_renta_fija: x.divisaRf } : {}),
                    ...(por === "sector"
                        ? {
                            sectores: [...x.sectores]
                                .sort((a, b) => b[1] - a[1])
                                .slice(0, 5)
                                .map(([g, fr]) => ({ sector: g, peso_pct: pct(fr) })),
                        }
                        : {}),
                    ...(x.sinDatos ? { sin_datos: x.sinDatos } : {}),
                })),
            }, [c.fuenteExcel(), ...urls.map((u) => ({ fichero: `Morningstar (${u})` }))], k.fecha, avisos);
        },
    },
    {
        nombre: "check_profile",
        titulo: "Perfil de riesgo frente a lo que tiene",
        descripcion: "Compara la cartera con el perfil de riesgo del cliente (el de su test de idoneidad en los datos, o el que se pase) y con la cartera modelo que el banco publica para ese perfil en sus informes (documento y página): reparto real por clase de activo, el del modelo, la diferencia en puntos y el riesgo medio de lo que tiene, ponderado por valor (sri_medio, con el SRI de 1 a 7 del documento de datos fundamentales o KID, el vigente; srri_medio, con el SRRI antiguo, aparte). Devuelve también una lista de preguntas para revisar el perfil con el cliente. No es un consejo.",
        esquema: {
            perfil: z.string().optional().describe("conservador, moderado, equilibrado, dinámico o agresivo (uno parecido, como «prudente» o «muy conservador», se lleva al más cercano y se avisa). Por defecto, el de los datos del cliente."),
            fecha: fecha.optional().describe("Fecha de las posiciones (por defecto, la última de los datos)."),
        },
        anotaciones: { readOnlyHint: true, openWorldHint: true },
        conDatos: false,
        ejecutar: async (ctx, { perfil: dado, fecha: f }) => {
            const c = ctx.cartera();
            const avisos = [];
            let perfil = null;
            const usado = (texto, p) => {
                if (!p.exacto)
                    avisos.push(`Se usa el perfil «${p.perfil}» para «${texto}»: el banco solo tiene conservador, moderado, equilibrado, dinámico y agresivo. Confírmalo con el cliente.`);
                return p.perfil;
            };
            if (dado) {
                const p = perfilParecido(dado);
                if (!p)
                    throw new Error(`«${dado}» no es un perfil conocido. Perfiles: conservador, moderado, equilibrado, dinámico, agresivo (valen parecidos como prudente, decidido o arriesgado).`);
                perfil = usado(dado, p);
            }
            else {
                const t = c.campo("perfil");
                const p = perfilParecido(t);
                if (p)
                    perfil = usado(t, p);
                else
                    avisos.push(t ? `El perfil de los datos («${t}») no es uno de los conocidos (conservador, moderado, equilibrado, dinámico o agresivo, o uno parecido como prudente, decidido o arriesgado): pregúntale al cliente a cuál se parece y pásalo con el argumento perfil.` : "Los datos no dicen el perfil de riesgo del cliente: pregúntaselo y pásalo con el argumento perfil.");
            }
            const modelo = carteraModelo(c);
            const fila = perfil ? modelo?.filas.get(perfil) : undefined;
            if (!modelo)
                avisos.push("Los informes del banco cargados no traen una cartera modelo por perfil.");
            else if (perfil && !fila)
                avisos.push(`La cartera modelo del banco no tiene fila para el perfil ${perfil}: se dan todas.`);
            const redondo = (r) => ({ liquidez_pct: r.liquidez, renta_fija_pct: r.renta_fija, renta_variable_pct: r.renta_variable, otros_pct: r.otros });
            const cartera_modelo = modelo
                ? {
                    documento: modelo.documento,
                    titulo: modelo.titulo,
                    pagina: modelo.pagina,
                    fecha: modelo.fecha,
                    columnas_originales: modelo.columnas_originales,
                    ...(fila
                        ? { perfil, valores_originales: fila.originales, ...redondo(fila.reparto) }
                        : { por_perfil: Object.fromEntries([...modelo.filas].map(([p, x]) => [p, { valores_originales: x.originales, ...redondo(x.reparto) }])) }),
                }
                : null;
            let reparto_real = null;
            let desviacion = null;
            let srri_medio = null;
            let srri_cubre_pct = null;
            let sri_medio = null;
            let sri_cubre_pct = null;
            let indicadores = [];
            let sin_indicador = [];
            const fuentes = [];
            let a_fecha = null;
            let k_faltan = [];
            if (!c.movs.length)
                avisos.push("No hay posiciones cargadas: no se puede comparar el reparto real.");
            else if (!ctx.precios)
                avisos.push("Este servidor no tiene acceso a Morningstar: no se puede calcular el reparto real.");
            else {
                const v = await cierresDelReparto(ctx, f);
                const k = await composiciones(c, precios(ctx), f, v.m);
                a_fecha = k.fecha;
                k_faltan = k.faltan;
                avisos.push(...k.avisos, "La composición de cada fondo es la última publicada en Morningstar, no la de la fecha de las posiciones.", ...v.avisos, ...avisosValor(c, c.estado(k.fecha), k.fecha, v.m));
                fuentes.push(c.fuenteExcel(), ...[...new Set(k.filas.map((x) => x.fuente).filter((u) => !!u))].map((u) => ({ fichero: `Morningstar (${u})` })));
                const total = k.patrimonio;
                const peso = (v) => (total > 0 ? pct(v / total) : null);
                const clase = (n) => k.filas.reduce((s, x) => s + (x.clases.get(n) ?? 0) * x.valor, 0);
                const real = { liquidez: clase("Liquidez"), renta_fija: clase("Renta fija"), renta_variable: clase("Renta variable"), otros: clase("Otros") };
                const sinDatos = clase(SIN_DATOS);
                reparto_real = {
                    patrimonio_eur: eur(total),
                    liquidez_pct: peso(real.liquidez),
                    renta_fija_pct: peso(real.renta_fija),
                    renta_variable_pct: peso(real.renta_variable),
                    otros_pct: peso(real.otros),
                    ...(Math.abs(sinDatos) >= 0.005 ? { sin_datos_pct: peso(sinDatos) } : {}),
                };
                // sin la composición de más de un 10 % del patrimonio, la diferencia con el modelo podría salir hasta con el signo cambiado
                const sinDatosMucho = total > 0 && sinDatos / total > 0.1;
                if (sinDatosMucho)
                    avisos.push(`El ${peso(sinDatos)} % del patrimonio no tiene composición («sin_datos_pct»): no se da la desviación con el modelo (desviacion: null). No la calcules por tu cuenta${k.faltan.length ? ": vuelve a llamar más tarde" : ""}.`);
                else if (sinDatos >= 0.005)
                    avisos.push("Parte del patrimonio no tiene composición («sin_datos_pct»): la comparación con el modelo es aproximada.");
                if (fila && total > 0 && !sinDatosMucho)
                    desviacion = Object.fromEntries(["liquidez", "renta_fija", "renta_variable", "otros"].map((n) => [`${n}_puntos`, Math.round((pct(real[n] / total) - fila.reparto[n]) * 100) / 100]));
                const productos = k.filas.filter((x) => !!x.isin);
                indicadores = productos.filter((x) => x.srri !== null).map((x) => ({ isin: x.isin, producto: x.producto, srri: x.srri, sri: x.sri, peso_pct: peso(x.valor) }));
                sin_indicador = productos.filter((x) => x.srri === null).map((x) => ({ isin: x.isin, producto: x.producto, peso_pct: peso(x.valor) }));
                const efectivo = k.filas.find((x) => x.producto === "Efectivo" && !x.isin)?.valor ?? 0;
                // SRI del KID: media ponderada por valor, el efectivo (positivo) como 1; sin ella si más de un 20 % no lo tiene
                const conSri = productos.filter((x) => x.sri !== null).map((x) => [x.sri, x.valor]);
                if (conSri.length && efectivo > 0)
                    conSri.push([1, efectivo]);
                const pesosSri = conSri.reduce((s, [, v]) => s + v, 0);
                const sinSri = productos.filter((x) => x.sri === null);
                if (pesosSri > 0 && total > 0 && sinSri.reduce((s, x) => s + x.valor, 0) / total <= 0.2) {
                    sri_medio = Math.round((conSri.reduce((s, [r, v]) => s + r * v, 0) / pesosSri) * 10) / 10;
                    sri_cubre_pct = peso(pesosSri);
                    if (sinSri.length)
                        avisos.push(`Sin SRI (fuera de sri_medio): ${sinSri.map((x) => x.producto).join("; ")}.`);
                }
                else if (pesosSri > 0)
                    avisos.push(`No se da sri_medio: el ${peso(sinSri.reduce((s, x) => s + x.valor, 0))} % del patrimonio no tiene SRI.`);
                // SRRI: igual
                const con = productos.filter((x) => x.srri !== null).map((x) => [x.srri, x.valor]);
                if (con.length && efectivo > 0)
                    con.push([1, efectivo]);
                const pesos = con.reduce((s, [, v]) => s + v, 0);
                srri_medio = pesos > 0 ? Math.round((con.reduce((s, [r, v]) => s + r * v, 0) / pesos) * 10) / 10 : null;
                srri_cubre_pct = srri_medio === null ? null : peso(pesos);
                const fuera = productos.filter((x) => x.srri === null).reduce((s, x) => s + x.valor, 0);
                if (srri_medio !== null && total > 0 && fuera / total > 0.2) {
                    avisos.push(`No se da el riesgo medio: el ${peso(fuera)} % del patrimonio no tiene SRRI (las acciones no lo tienen) y la media saldría más baja de lo que es.`);
                    srri_medio = null;
                }
                else if (sin_indicador.length)
                    avisos.push(`Sin SRRI (Morningstar no lo publica o no se ha consultado en esta llamada; fuera de la media): ${sin_indicador.map((x) => x.producto).join("; ")}.`);
            }
            if (modelo)
                fuentes.push({ fichero: modelo.fichero, documento: modelo.documento, pagina: modelo.pagina });
            // solo con una fecha pedida: la de los datos suele ser algo anterior al último informe
            const fechaPedida = f ? (a_fecha ?? f) : null;
            if (modelo?.fecha && fechaPedida && fechaPedida < modelo.fecha)
                avisos.push(`La cartera modelo es del ${modelo.fecha.split("-").reverse().join("-")}, posterior a la fecha de las posiciones (${fechaPedida.split("-").reverse().join("-")}): entonces el banco podía recomendar otro reparto.`);
            if (!a_fecha && f && c.primera && f < c.primera)
                avisos.push(`El ${f.split("-").reverse().join("-")} la cartera aún no existía (empieza el ${c.primera.split("-").reverse().join("-")}).`);
            if (k_faltan.length)
                avisos.unshift(`Comparación incompleta: faltan por consultar ${k_faltan.join("; ")}. Vuelve a llamar antes de dar el reparto o el riesgo medio como definitivos.`);
            avisos.push("Riesgo medio (1 = menos riesgo, 7 = más): la cifra principal es sri_medio, con el SRI del documento de datos fundamentales (KID PRIIPs), el indicador vigente; srri_medio usa el SRRI del antiguo KIID y se da aparte. Los dos salen de Morningstar, ponderados por valor, y el efectivo de las cuentas cuenta como 1.", "No es un consejo: la cartera modelo es la del banco para cada perfil; para decidir, el cliente debe hablar con su asesor.");
            return res({ perfil, sri_medio, sri_cubre_pct, srri_medio, srri_cubre_pct, ...(k_faltan.length ? { completo: false, faltan_por_consultar: k_faltan } : {}), indicadores, sin_indicador, reparto_real, cartera_modelo, desviacion, preguntas: PREGUNTAS }, fuentes, a_fecha, avisos);
        },
    },
    {
        nombre: "get_fund_fees",
        titulo: "Gastos de los fondos",
        descripcion: "Gastos corrientes de cada fondo y ETF (el % anual que el fondo descuenta de su valor liquidativo, también llamado TER) y su comisión de gestión, según su ficha en Morningstar (con enlace y día de consulta). Sin isines, los de la cartera del cliente, con lo que le cuestan al año en euros con el valor de cada uno y, aparte, las comisiones y gastos de la cuenta pagados en el último año (de los movimientos), con el total de las dos: para «¿cuánto pago de comisiones al año?». Con isines, los de esos productos, estén o no en la cartera (por ejemplo, para comparar con otro fondo).",
        esquema: {
            isines: z.array(z.string()).min(1).max(10).optional().describe("ISIN de fondos o ETF. Por defecto, los de la cartera."),
            fecha: fecha.optional().describe("Fecha de las posiciones (por defecto, la última de los datos)."),
        },
        anotaciones: { readOnlyHint: true, openWorldHint: true },
        conDatos: false,
        ejecutar: async (ctx, { isines, fecha: f }) => {
            const p = precios(ctx);
            const avisos = [];
            const urls = new Set();
            // un 0 % en la ficha no es «gratis»: un ETC de oro cobra su custodia de otra forma; cuenta como sin dato
            const CERO = "Morningstar da 0 % de gastos: puede cobrar de otra forma (por ejemplo, una custodia, como los ETC de oro); míralo en su documento de datos fundamentales";
            const ceros = [];
            const fila = (isin, producto, m0, url, valor) => {
                if (url)
                    urls.add(url);
                if (m0?.gastos === 0)
                    ceros.push(producto ?? isin);
                const m = m0 && { ...m0, gastos: m0.gastos === 0 ? null : m0.gastos };
                const raro = m?.gastos != null && m.gestion != null && m.gastos < m.gestion;
                if (raro)
                    avisos.push(`${producto ?? isin}: Morningstar da unos gastos corrientes (${m.gastos} %) menores que su comisión de gestión (${m.gestion} %), lo que no puede ser: uno de los dos datos está desfasado. Di los dos y que se compruebe en el KID vigente (en su ficha).`);
                return {
                    isin,
                    producto,
                    gastos_corrientes_pct: m?.gastos ?? null,
                    comision_gestion_pct: m?.gestion ?? null,
                    ...(raro ? { revisar: "gastos corrientes menores que la comisión de gestión: comprobar en el KID" } : {}),
                    ...(valor !== undefined ? { valor_eur: eur(valor), coste_anual_eur: m?.gastos != null ? eur((valor * m.gastos) / 100) : null } : {}),
                    ficha: url,
                    consultado_el: m?.consultado ?? null,
                };
            };
            let productos = [];
            let a_fecha = null;
            let totales = {};
            if (isines) {
                const pedido = { nuevos: 0, tope: [], errores: [] };
                for (const i of isines) {
                    const isin = i.trim().toUpperCase();
                    const r = await fichaFondo(p, isin, pedido);
                    if (r === "tope")
                        productos.push({ isin, sin_datos: "no se ha podido pedir en esta consulta: vuelve a preguntar" });
                    else if (!r)
                        productos.push({ isin, sin_datos: "no se ha encontrado en Morningstar como fondo ni como ETF (o no ha respondido)" });
                    else if (!r.m)
                        productos.push({ ...fila(isin, null, null, r.url), sin_datos: r.error ? "Morningstar no ha respondido" : "Morningstar no da su ficha o no trae los gastos" });
                    else
                        productos.push({ ...fila(isin, r.m.nombre, r.m, r.url), ...(r.m.gastos === null ? { sin_datos: "Morningstar no trae los gastos" } : r.m.gastos === 0 ? { sin_datos: CERO } : {}) });
                }
            }
            else {
                const c = ctx.cartera();
                if (!c.movs.length)
                    throw new Error("No hay datos cargados: pasa los ISIN de los fondos (isines) o carga primero los datos del cliente.");
                const v = await cierresDelReparto(ctx, f);
                const k = await composiciones(c, p, f, v.m);
                a_fecha = k.fecha;
                avisos.push(...v.avisos, ...avisosValor(c, c.estado(k.fecha), k.fecha, v.m));
                if (k.avisos.some((a) => /^(Sin composición en esta consulta|Morningstar no ha respondido)/.test(a)))
                    avisos.push("Algún fondo no se ha podido consultar en esta llamada (mira «sin_datos»): vuelve a preguntar, lo ya consultado se guarda.");
                // las acciones no tienen gastos corrientes; el efectivo, tampoco
                const fondos = k.filas.filter((x) => !!x.isin && (!!x.fuente || !!x.sinDatos || x.clases.has("Otros")));
                const acciones = k.filas.filter((x) => x.isin && !fondos.includes(x)).map((x) => x.producto);
                if (acciones.length)
                    avisos.push(`Las acciones no tienen gastos corrientes: ${acciones.join("; ")}.`);
                productos = fondos.map((x) => ({
                    ...fila(x.isin, x.producto, x, x.fuente, x.valor),
                    ...(x.gastos === null ? { sin_datos: x.sinDatos && !/no publica su cartera/.test(x.sinDatos) ? x.sinDatos : "Morningstar no trae los gastos" } : x.gastos === 0 ? { sin_datos: CERO } : {}),
                }));
                const con = fondos.filter((x) => x.gastos !== null && x.gastos !== 0);
                const coste = con.length ? eur(con.reduce((s, x) => s + (x.valor * x.gastos) / 100, 0)) : null;
                // comisiones de compra y venta, custodia y otros gastos de la cuenta en el último año, del libro de movimientos
                const desde = masDias(k.fecha, -365);
                const cuenta = eur(c.estado(k.fecha).comisiones - (desde < c.primera ? 0 : c.estado(desde).comisiones));
                const completo = con.length === fondos.length;
                totales = {
                    ...(completo ? { coste_anual_fondos_eur: coste } : { coste_anual_fondos_parcial_eur: coste, sin_gastos: fondos.filter((x) => !con.includes(x)).map((x) => x.producto) }),
                    comisiones_cuenta_ultimo_anio: { desde: masDias(desde, 1), hasta: k.fecha, importe_eur: cuenta },
                    ...(completo && coste !== null ? { total_anual_eur: eur(coste + cuenta) } : {}),
                };
                if (!completo)
                    avisos.unshift(`Coste de los fondos parcial: no incluye ${fondos.filter((x) => !con.includes(x)).map((x) => x.producto).join("; ")} (sin gastos: mira «sin_datos»), y no hay total. No lo des como el total.${k.faltan.length ? " Vuelve a llamar: faltan fondos por consultar y lo consultado se guarda." : ""}`);
                avisos.push("El coste en euros de los fondos es una estimación: el % de gastos de hoy por el valor de cada fondo a la fecha de las posiciones.", "comisiones_cuenta_ultimo_anio son las comisiones de compra y venta y los gastos de la cuenta (custodia…) pagados en los 365 días hasta la fecha de las posiciones, según los movimientos. total_anual_eur suma las dos cifras: da las dos y el total, no sumes tú.");
                if (c.primera > desde)
                    avisos.push(`Los movimientos empiezan el ${c.primera.split("-").reverse().join("-")}: las comisiones de la cuenta cubren menos de un año.`);
            }
            if (ceros.length)
                avisos.push(`Morningstar da 0 % de gastos a ${ceros.join("; ")}: cuenta como sin dato (gastos_corrientes_pct: null), porque puede cobrar de otra forma (por ejemplo, una custodia, como los ETC de oro); míralo en su documento de datos fundamentales.`);
            avisos.push("Los gastos corrientes ya están descontados del valor liquidativo: no se cobran aparte. Morningstar no fecha el dato: consultado_el es el día en que se pidió; la cifra oficial es la del KID vigente (enlace a la ficha en «ficha»).", isines
                ? "No incluye lo que cobre el banco o el bróker (custodia, compra y venta) ni las comisiones de suscripción o reembolso."
                : "No incluye las comisiones de suscripción o reembolso de los fondos.");
            return res({ productos, ...totales }, [...urls].map((u) => ({ fichero: `Morningstar (${u})` })), a_fecha, avisos);
        },
    },
    {
        nombre: "find_files",
        titulo: "Buscar los ficheros del banco en el ordenador",
        descripcion: "Si el cliente no sabe la ruta de sus ficheros, lista los Excel, CSV y PDF de sus carpetas Descargas, Escritorio y Documentos cambiados en los últimos días (solo nombre, tamaño y fecha; no los abre). Enséñale los que parezcan del banco o del bróker y, cuando diga cuáles, cárgalos con load_files.",
        esquema: { dias: z.number().int().min(1).max(3650).default(90).describe("Cuántos días hacia atrás.") },
        anotaciones: { readOnlyHint: true, openWorldHint: false },
        conDatos: false,
        ejecutar: async (ctx, { dias }) => {
            const ficheros = await espacio(ctx).buscarFicheros(dias);
            return res({ ficheros }, [], null, ficheros.length ? [] : [`No hay Excel, CSV ni PDF de los últimos ${dias} días en Descargas, Escritorio ni Documentos: pide al cliente la ruta.`]);
        },
    },
    {
        nombre: "load_files",
        titulo: "Cargar ficheros del cliente",
        descripcion: "Copia a la carpeta de trabajo el Excel de movimientos y los PDF del banco que indique el cliente, por su ruta en este ordenador (un fichero adjunto al chat no llega al servidor: pide la ruta, p. ej. C:\\Users\\…\\Descargas\\movimientos.xlsx). Solo .xlsx, .xls, .csv (movimientos) y .pdf. Puede haber un fichero de movimientos por cada banco o bróker (p. ej. Trade Republic y Degiro): se suman, cada uno con su efectivo. Un extracto más reciente del mismo bróker repite movimientos del anterior: para sustituirlo, reemplazar: true (quita solo ese; los de otros brókers, los PDF y las capturas se quedan). Si algo falla, no cambia nada. Devuelve el resumen de la cartera.",
        esquema: {
            rutas: z.array(z.string()).min(1).describe("Rutas completas de los ficheros."),
            reemplazar: z.boolean().default(false).describe("true para sustituir el extracto anterior del mismo bróker."),
            fechas: z
                .enum(["dia/mes", "mes/dia"])
                .optional()
                .describe("Solo si un aviso dice que las fechas del fichero son ambiguas (03/02/2026) y el cliente dice que van al revés de como se han leído: el orden de día y mes. Vale para los ficheros de esta llamada; sin él se leen día/mes (mes/día si la hora va con AM/PM)."),
        },
        anotaciones: { readOnlyHint: false, openWorldHint: true, destructiveHint: true },
        conDatos: false,
        ejecutar: async (ctx, { rutas, reemplazar, fechas }) => {
            // con datos fijos solo se puede cambiar el orden de las fechas, en memoria
            const fijo = !!fechas && !!ctx.espacio?.soloLectura;
            const esp = fijo ? ctx.espacio : espacio(ctx);
            const conEjemplo = esp.hayEjemplo?.() ?? false;
            const copiados = await esp.cargarFicheros(rutas, reemplazar, fechas);
            const r = await ejecutarValorada(ctx, "get_overview", {});
            const avisos = conEjemplo ? ["Estaba puesta la cartera de ejemplo: se ha quitado y ahora se ven los datos del cliente."] : [];
            if (fijo)
                avisos.push("El servidor tiene datos fijos: no se ha copiado nada y este orden de las fechas vale hasta que se cierre el servidor.");
            return { ...r, datos: { cargados: copiados, resumen: r.datos }, avisos: [...avisos, ...r.avisos] };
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
            total_eur: z.number().min(0).optional().describe("Copia el total impreso en el documento o la captura (con o sin el efectivo). Si no trae ninguno, no lo pongas. Nunca lo sumes tú: si lo sumas, la comprobación no sirve."),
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
            const avisosIsin = []; // se guardan con la captura y salen mientras siga guardada
            const enExcel = new Set(c.movs.filter((m) => !m.origen && m.isin).map((m) => m.isin));
            const deOtras = new Map(c.movs.filter((m) => m.origen && m.origen.toLowerCase() !== ficheroCaptura(cuenta).toLowerCase() && m.isin).map((m) => [m.isin, m.origen]));
            const posiciones = [];
            const efectivo = a.efectivo_eur;
            // último precio de mercado de la semana que acaba en f
            const ultimoPrecio = async (isin, nombre, clase, mercado, f) => {
                const ins = instrumento(c, isin);
                let s = null;
                let error = "";
                let deClase;
                for (const k of clase ? [clase] : clasesDe(c, isin)) {
                    s = await p.serie({ ...ins, clase: k, mercado: mercado ?? ins.mercado }, masDias(f, -7), f).catch((e) => ((error = e.message), null));
                    if (s?.puntos.length) {
                        deClase = k;
                        break;
                    }
                }
                if (!s)
                    throw new Error(error);
                const ult = s.puntos[s.puntos.length - 1];
                if (!ult)
                    throw new Error(`No hay precio de ${nombre} en la semana anterior al ${f}: pide las participaciones.`);
                return { ult, fuente: s.fuente, clase: deClase };
            };
            // las participaciones leídas se comparan con el mercado al final: en la web, las estimaciones van antes en el tope de peticiones
            const comprobar = [];
            const total = a.total_eur;
            if (total === 0)
                throw new Error("total_eur tiene que ser mayor que 0.");
            if (a.fecha > p.hoy())
                throw new Error(`La fecha de la captura (${a.fecha}) es posterior a hoy (${p.hoy()}): revisa la fecha.`);
            for (const x of a.posiciones) {
                if (x.valor_eur === 0 || x.participaciones === 0)
                    throw new Error(`${x.nombre ?? x.isin}: el valor y las participaciones tienen que ser mayores que 0.`);
                let isin = x.isin?.trim().toUpperCase();
                let nombre = x.nombre ?? "";
                let clase = x.tipo;
                if (!isin) {
                    if (!x.nombre)
                        throw new Error("Cada posición necesita su ISIN o su nombre.");
                    const cands = await buscarPorNombre(p, x.nombre, c.cat);
                    if (cands.length !== 1)
                        throw new Error(cands.length
                            ? `«${x.nombre}» puede ser varios productos: ${cands.slice(0, 8).map((k) => `${k.nombre} (${k.isin})`).join("; ")}. Pide al cliente el ISIN.`
                            : `No encuentro «${x.nombre}». Pide al cliente el ISIN.`);
                    [isin, nombre, clase] = [cands[0].isin, cands[0].nombre, cands[0].clase];
                }
                if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin))
                    throw new Error(`«${isin}» no es un ISIN válido.`);
                if (!isinValido(isin))
                    avisosIsin.push(avisoIsin(isin, nombre));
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
                if (x.fecha_precio && x.fecha_precio > a.fecha)
                    throw new Error(`${nombre || isin}: la fecha del precio (${x.fecha_precio}) es posterior a la de la captura (${a.fecha}).`);
                let fechaPrecio = x.fecha_precio ?? a.fecha;
                if (q) {
                    precio = x.valor_eur / q;
                    comprobar.push({ isin, nombre: nombre || c.ficha(isin)?.nombre || isin, clase, mercado: x.mercado?.toUpperCase(), fecha: fechaPrecio, q, valor: x.valor_eur });
                }
                else {
                    const m = await ultimoPrecio(isin, nombre || isin, clase, x.mercado?.toUpperCase(), fechaPrecio);
                    if (!c.tipo(isin) && m.clase)
                        clase = m.clase;
                    q = x.valor_eur / m.ult.precio_eur;
                    precio = m.ult.precio_eur;
                    fechaPrecio = m.ult.fecha;
                    if (!nombre)
                        nombre = c.ficha(isin)?.nombre ?? "";
                    avisos.push(`${nombre || isin}: participaciones estimadas (${Math.round(q * 1e4) / 1e4}) con el precio del ${m.ult.fecha} de ${m.fuente}.`);
                }
                posiciones.push({
                    isin,
                    producto: nombre || c.ficha(isin)?.nombre || isin,
                    participaciones: q,
                    precio,
                    fecha_precio: fechaPrecio,
                    valor_eur: x.valor_eur,
                    // con la precisión de lo leído (no a céntimos): el coste previo de los totales es valor − ganancia
                    ganancia_previa_eur: x.ganancia_eur ?? (x.coste_eur !== undefined ? Number((x.valor_eur - x.coste_eur).toFixed(6)) : null),
                    participaciones_estimadas: !x.participaciones,
                    ...(clase ? { tipo: clase } : {}),
                    ...(x.mercado ? { mercado: x.mercado.toUpperCase() } : {}),
                });
            }
            const invertido = posiciones.reduce((s, x) => s + x.valor_eur, 0);
            const suma = invertido + (efectivo ?? 0);
            // el total de la captura puede ser con o sin el efectivo (un certificado de posiciones suele darlo sin él)
            if (total !== undefined && Math.abs(suma - total) > 1 && Math.abs(invertido - total) > 1)
                throw new Error(`Las posiciones y el efectivo suman ${Math.round(suma * 100) / 100} €, y el total de la captura es ${total} €. Revisa que no falte nada.`);
            // unas participaciones mal leídas dan luego un valor de mercado disparatado: se comparan con el precio de mercado, todas a la vez
            const num = (x, d) => {
                const [e, f] = String(Math.round(x * 10 ** d) / 10 ** d).split(".");
                return e.replace(/\B(?=(\d{3})+$)/g, ".") + (f ? `,${f}` : "");
            };
            const sinComprobar = [];
            const avisosGuardados = [...avisosIsin];
            avisos.push(...avisosIsin);
            const deMercado = await Promise.all(comprobar.map((k) => ultimoPrecio(k.isin, k.nombre, k.clase, k.mercado, k.fecha).catch(() => null)));
            comprobar.forEach((k, i) => {
                const m = deMercado[i];
                if (!m)
                    return void sinComprobar.push(k.nombre);
                const v = k.q * m.ult.precio_eur;
                const dif = v / k.valor - 1;
                if (Math.abs(dif) > 0.05) {
                    const aviso = `${k.nombre}: ${num(k.q, 6)} participaciones al precio del ${m.ult.fecha.split("-").reverse().join("-")} de ${m.fuente} (${num(m.ult.precio_eur, 4)} €) valen ${fmtEur(v)} €, y la captura dice ${fmtEur(k.valor)} € (${dif > 0 ? "+" : ""}${num(dif * 100, 1)} %). Comprueba con el cliente las participaciones: si están mal, el valor de mercado y la rentabilidad saldrán mal.`;
                    avisos.push(aviso);
                    // si no cuadran por mucho, el aviso se guarda con la captura y sale mientras siga guardada
                    if (Math.abs(dif) > 0.5)
                        avisosGuardados.push(aviso);
                }
            });
            if (sinComprobar.length)
                avisos.push(`No se han podido comparar con el precio de mercado del día de la captura (la fuente no lo dio o no dio tiempo a pedirlo) las participaciones de: ${sinComprobar.join(", ")}.`);
            const captura = { cuenta, fecha: a.fecha, posiciones, efectivo_eur: efectivo ?? null, total_eur: total ?? null, ...(avisosGuardados.length ? { avisos: avisosGuardados } : {}) };
            const { comparada_con_efectivo, con_ganancia, ...totales } = totalesCaptura(captura);
            const d = totales.diferencia_con_impreso_eur;
            if (d)
                avisos.push(`El total impreso es ${fmtEur(totales.total_impreso_eur)} € y la suma ${comparada_con_efectivo ? "con efectivo" : "de las posiciones"} es ${fmtEur(comparada_con_efectivo ? totales.suma_con_efectivo_eur : totales.suma_posiciones_eur)} €: diferencia de ${fmtEur(d)} €, probablemente de redondeo del documento. Da el total impreso.`);
            if (con_ganancia && con_ganancia < posiciones.length)
                avisos.push(`La ganancia previa es la de ${con_ganancia} de ${posiciones.length} posiciones: las demás no la traen.`);
            const sustituye = await esp.guardarCaptura(captura);
            if (sustituye)
                avisos.push(`Sustituye a la captura anterior de ${cuenta}.`);
            avisos.push("La rentabilidad de estas posiciones se cuenta desde la captura. Su coste es su valor en la captura, no el coste fiscal real: una venta simulada no da la ganancia fiscal.");
            const r = await ejecutarValorada(ctx, "get_overview", {});
            return { ...r, datos: { guardada: esp.dondeCaptura?.() ?? ficheroCaptura(cuenta), posiciones, totales, resumen: r.datos }, avisos: [...avisos, ...r.avisos] };
        },
    },
    {
        nombre: "load_example",
        titulo: "Cargar la cartera de ejemplo",
        descripcion: "Carga en memoria la cartera de ejemplo (una clienta ficticia con su Excel y los informes del banco) para probar el servidor. No toca los datos guardados del cliente; clear_data vuelve a ellos.",
        esquema: {},
        anotaciones: { readOnlyHint: false, openWorldHint: true },
        conDatos: false,
        ejecutar: async (ctx) => {
            await espacio(ctx).cargarEjemplo();
            const r = await ejecutarValorada(ctx, "get_overview", {});
            return r.avisos.some((x) => x.startsWith("Es la cartera de ejemplo")) ? r : { ...r, avisos: ["Es la cartera de ejemplo, no la del cliente.", ...r.avisos] };
        },
    },
    {
        nombre: "clear_data",
        titulo: "Borrar los datos cargados",
        descripcion: "Con el ejemplo cargado, lo quita y vuelve a los datos guardados del cliente. Si no, borra de la carpeta de trabajo lo que cargó el servidor (Excel, PDF y capturas). Llama primero con confirmar: false para saber qué se borraría, díselo al cliente y, si lo confirma, llama con confirmar: true.",
        esquema: { confirmar: z.boolean().describe("true, tras confirmarlo con el cliente.") },
        anotaciones: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
        conDatos: false,
        ejecutar: async (ctx, { confirmar }) => {
            if (confirmar !== true) {
                const que = await espacio(ctx).queSeBorra?.();
                if (que === undefined)
                    throw new Error("Pide confirmación al cliente y vuelve a llamar con confirmar: true.");
                return res({ hecho: "Nada todavía.", se_borraria: que }, [], null, ["No se ha borrado nada: cuéntale al cliente qué se borraría y, si lo confirma, llama con confirmar: true."]);
            }
            const msg = await espacio(ctx).borrar();
            return res({ hecho: msg }, [], null, []);
        },
    },
    {
        nombre: SIMULAR_VENTA.nombre,
        titulo: SIMULAR_VENTA.titulo,
        descripcion: SIMULAR_VENTA.descripcion,
        esquema: SIMULAR_VENTA.esquema,
        anotaciones: { readOnlyHint: true, openWorldHint: true },
        conDatos: true,
        ejecutar: async (ctx, a) => {
            const c = ctx.cartera();
            // el último cierre de mercado de lo que se vende; sin red o sin fuente, el de la última operación (con aviso)
            if (!ctx.precios)
                return simularVentas(c, a, null, null);
            const p = precios(ctx);
            const ayer = masDias(p.hoy(), -1);
            let isins = [];
            if (esTodo(a.isin))
                isins = [...c.final.lotes.keys()];
            else if (a.precio === undefined) {
                try {
                    isins = [idProducto(c, a.isin)];
                }
                catch {
                    // simularVentas da el error
                }
            }
            // y el tipo de lo ya vendido que cambia la regla de recompra (la del IRPF orientativo)
            const [m] = await Promise.all([mercado(c, p, isins, masDias(ayer, -20), ayer), deducirTipos(c, p)]);
            const cierres = new Map();
            for (const isin of isins) {
                const x = precioEn(m, isin, ayer);
                const s = m.series.get(isin);
                if (x && s)
                    cierres.set(isin, { ...x, fuente: s.fuente, web: s.web, oficial: s.oficial });
            }
            const r = simularVentas(c, a, cierres, p.hoy());
            return isins.length ? { ...r, avisos: [...r.avisos, AVISO_FUENTES] } : r;
        },
    },
];
/** Esquema con el que se valida cada herramienta. simulate_sale rechaza argumentos desconocidos: con «importe» en vez de importe_eur vendería todo. */
export function esquemaDe(h) {
    if (h.nombre !== SIMULAR_VENTA.nombre)
        return z.object(h.esquema);
    return z.strictObject(h.esquema, {
        error: (iss) => (iss.code === "unrecognized_keys" ? `Argumento desconocido: ${iss.keys.join(", ")}. Los válidos son ${Object.keys(h.esquema).join(", ")}.` : undefined),
    });
}
export async function ejecutarV2(ctx, nombre, args) {
    const h = HERRAMIENTAS_V2.find((x) => x.nombre === nombre);
    if (!h)
        throw new Error(`Herramienta desconocida: ${nombre}`);
    const parsed = esquemaDe(h).parse(args ?? {});
    const c = ctx.cartera();
    if (h.conDatos)
        exigirMovimientos(c, nombre, parsed);
    // una sola cuenta: la herramienta y los avisos ven solo esa parte (fuentes y avisos de las otras no entran)
    const cuenta = nombre === "get_value_history" && typeof parsed.cuenta === "string" ? c.soloCuenta(parsed.cuenta) : null;
    const r = await h.ejecutar(cuenta ? Object.create(ctx, { cartera: { value: () => cuenta } }) : ctx, parsed);
    return conAvisos(cuenta ?? ctx.cartera(), nombre, r);
}
export { FUENTES };
