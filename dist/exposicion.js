/** Composición de cada producto (clase de activo, países, divisa) según su última cartera publicada en Morningstar. */
import { patrimonio, posiciones, valorEnCurso } from "./core/ledger.js";
import { SIN_DATOS, SIN_PAIS, divisaPais, paisDeIsin } from "./core/paises.js";
import { morningstarCartera, SinDatos } from "./precios/fuentes.js";
import { claseDe } from "./precios/index.js";
export const SIN_PAIS_ORO = "Sin país (oro/materias primas)";
/** Cubierto a euros: «hedged», «hdg», «cubierto», o «EUR H» / «EUR-H», y el nombre dice EUR o €. No vale «Class H» ni «USD Hedged». */
export function cubiertaEur(...nombres) {
    return nombres.some((n) => !!n && /(\b(hedged|hdg|cubiert[oa])\b|(€|\bEUR)[ -]H\b)/i.test(n) && /(\bEUR\b|€)/i.test(n) && !/\b(USD|GBP|CHF|JPY)[ -](hedged|hdg|H)\b/i.test(n));
}
const sumar = (m, k, v) => v && m.set(k, (m.get(k) ?? 0) + v);
const unico = (k) => new Map([[k, 1]]);
const urlMs = (secId, etf) => `https://www.morningstar.es/es/${etf ? "etf" : "funds"}/snapshot/snapshot.aspx?id=${secId}`;
/** Hay cartera si Morningstar da reparto por clases y no es todo «otros» sin países. */
function conCartera(m) {
    if (!m?.clases)
        return false;
    const { rv, rf, liquidez, otros } = m.clases;
    return !(rv + rf + liquidez < 1 && otros > 0 && !m.paises.rv.length && !m.paises.rf.length);
}
/** La cartera publicada de un producto, de la caché o de Morningstar (null: no la hay; "tope": no se pidió). */
async function cartaMs(p, isin, clase, pedido) {
    if (p.red.quedan() < 5)
        return "tope";
    const f = await p.fichaMs(isin, clase, null);
    if (!f)
        return { m: null, url: null };
    const url = urlMs(f.secId, clase !== "fondo");
    const hoy = p.hoy();
    const clave = `ms-cartera2:${f.secId}:${hoy.slice(0, 7)}`;
    const guardada = await p.cache.dato(clave);
    if (guardada) {
        const g = JSON.parse(guardada);
        if (!g.sin)
            return { m: g, url };
        if (g.hasta >= hoy)
            return { m: null, url };
    }
    // en el Worker cada ficha nueva cuesta unos 17 ms de CPU: como mucho 2 por llamada
    if (p.red.quedan() < 5 || (p.red.conTope && pedido.nuevos >= 2))
        return "tope";
    pedido.nuevos++;
    try {
        // con o sin cartera publicada: el SRRI sirve igual
        const m = await morningstarCartera(p.red, f.secId);
        await p.cache.guardarDato(clave, JSON.stringify(m));
        return { m, url };
    }
    catch (e) {
        if (!(e instanceof SinDatos)) {
            pedido.errores.push(isin);
            return { m: null, url };
        }
    }
    // sin ficha: se vuelve a mirar dentro de una semana
    const hasta = new Date(Date.parse(hoy) + 7 * 86400_000).toISOString().slice(0, 10);
    await p.cache.guardarDato(clave, JSON.stringify({ sin: true, hasta }));
    return { m: null, url };
}
/** La ficha de un fondo o ETF cualquiera, esté o no en la cartera (null: Morningstar no lo tiene). */
/** `pedido` se comparte entre los productos de una misma llamada (el tope del Worker es por llamada). */
export async function fichaFondo(p, isin, pedido) {
    for (const clase of ["fondo", "etf"]) {
        const r = await cartaMs(p, isin, clase, pedido);
        if (r === "tope")
            return r;
        if (r.url)
            return { m: r.m, url: r.url, error: pedido.errores.includes(isin) };
    }
    return null;
}
function deCartera(base, m, avisos) {
    const { rv, rf, liquidez, otros } = m.clases;
    const total = rv + rf + liquidez + otros;
    const fr = { rv: rv / total, rf: rf / total, liquidez: liquidez / total, otros: otros / total };
    const clases = new Map();
    sumar(clases, "Renta variable", fr.rv);
    sumar(clases, "Renta fija", fr.rf);
    sumar(clases, "Liquidez", fr.liquidez);
    sumar(clases, "Otros", fr.otros);
    const paises = new Map();
    for (const [parte, lista] of [
        ["rv", m.paises.rv],
        ["rf", m.paises.rf],
    ]) {
        if (!fr[parte])
            continue;
        const s = lista.reduce((a, [, v]) => a + v, 0);
        if (s < 1) {
            sumar(paises, SIN_PAIS, fr[parte]);
            avisos.push(`${base.producto}: Morningstar no da los países de su ${parte === "rv" ? "renta variable" : "renta fija"}; va a «${SIN_PAIS}».`);
        }
        else
            for (const [iso3, v] of lista)
                sumar(paises, iso3, (fr[parte] * v) / s);
    }
    sumar(paises, SIN_PAIS, fr.liquidez + fr.otros);
    const divisas = new Map();
    if (base.cubierta)
        divisas.set("EUR", 1);
    else
        for (const [k, v] of paises)
            sumar(divisas, k === SIN_PAIS ? "Sin asignar" : (divisaPais(k) ?? "Otras"), v);
    return { ...base, clases, paises, divisas };
}
/** Composición de todo el patrimonio en una fecha: cada posición, el efectivo y los traspasos en curso. */
export async function composiciones(c, p, fecha) {
    const a = fecha && fecha < c.corte ? fecha : c.corte;
    const e = c.estado(a);
    const pat = patrimonio(e);
    const avisos = [];
    const pedido = { nuevos: 0, tope: [], errores: [] };
    const filas = [];
    const ps = posiciones(e)
        .filter((x) => (x.valor ?? 0) !== 0)
        .sort((x, y) => (y.valor ?? 0) - (x.valor ?? 0));
    // uno a uno, de más a menos valor: si se acaban las peticiones, lo que queda es lo que menos pesa
    for (const x of ps) {
        const tipo = c.tipo(x.isin);
        const clase = claseDe(tipo);
        const ficha = c.ficha(x.isin);
        const base = { isin: x.isin, producto: x.producto, valor: x.valor, cubierta: false, fecha: null, fuente: null, srri: null, sri: null, gastos: null, gestion: null, sinDatos: null };
        const accion = () => {
            const iso3 = paisDeIsin(x.isin);
            filas.push({ ...base, clases: unico("Renta variable"), paises: unico(iso3 ?? SIN_PAIS), divisas: unico((iso3 && divisaPais(iso3)) || "Sin asignar") });
        };
        if (tipo && clase === "accion") {
            accion();
            continue;
        }
        // sin tipo conocido puede ser un fondo, un ETF o una acción: se busca como fondo y como ETF
        let r = { m: null, url: null };
        for (const cl of tipo ? [clase] : ["fondo", "etf"]) {
            r = await cartaMs(p, x.isin, cl, pedido).catch(() => {
                pedido.errores.push(x.isin);
                return { m: null, url: null };
            });
            if (r === "tope" || r.url)
                break;
        }
        // ni fondo ni ETF: solo es una acción si Morningstar la tiene como tal; si no, sin datos (un fondo no encontrado no es una acción)
        if (!tipo && r !== "tope" && !r.url) {
            if (p.red.quedan() < 5)
                r = "tope";
            else if (await p.fichaMs(x.isin, "accion", null).catch(() => null)) {
                accion();
                continue;
            }
        }
        if (r === "tope") {
            pedido.tope.push(x.producto);
            filas.push({ ...base, clases: unico(SIN_DATOS), paises: unico(SIN_DATOS), divisas: unico(SIN_DATOS), sinDatos: "no se ha podido pedir en esta consulta" });
            continue;
        }
        const conIndicador = { ...base, fuente: r.url, fecha: r.m?.fecha ?? null, srri: r.m?.srri ?? null, sri: r.m?.sri ?? null, gastos: r.m?.gastos ?? null, gestion: r.m?.gestion ?? null, cubierta: cubiertaEur(x.producto, ficha?.nombre, r.m?.nombre) };
        if (conCartera(r.m))
            filas.push(deCartera(conIndicador, r.m, avisos));
        else if (clase === "etc" || ficha?.clase === "materia prima")
            filas.push({ ...conIndicador, clases: unico("Otros"), paises: unico(SIN_PAIS_ORO), divisas: unico(conIndicador.cubierta ? "EUR" : "USD") });
        else
            filas.push({
                ...conIndicador,
                clases: unico(SIN_DATOS),
                paises: unico(SIN_DATOS),
                divisas: unico(SIN_DATOS),
                sinDatos: pedido.errores.includes(x.isin) ? "Morningstar no ha respondido" : r.url ? "Morningstar no publica su cartera" : "no se ha encontrado en Morningstar (o no ha respondido)",
            });
    }
    if (e.efectivo)
        filas.push({ isin: null, producto: "Efectivo", valor: e.efectivo, clases: unico("Liquidez"), paises: unico(SIN_PAIS), divisas: unico("EUR"), cubierta: false, fecha: null, fuente: null, srri: null, sri: null, gastos: null, gestion: null, sinDatos: null });
    const transito = e.enTransito.reduce((s, t) => s + valorEnCurso(t), 0);
    if (transito)
        filas.push({ isin: null, producto: "Traspaso en curso", valor: transito, clases: unico(SIN_DATOS), paises: unico(SIN_DATOS), divisas: unico(SIN_DATOS), cubierta: false, fecha: null, fuente: null, srri: null, sri: null, gastos: null, gestion: null, sinDatos: "traspaso en curso" });
    if (pedido.tope.length)
        avisos.push(`Sin composición en esta consulta (van a «${SIN_DATOS}»): ${pedido.tope.join("; ")}. Vuelve a preguntar: la composición se va guardando y la siguiente consulta sigue por donde se quedó.`);
    if (pedido.errores.length)
        avisos.push(`Morningstar no ha respondido para ${pedido.errores.join(", ")}: va a «${SIN_DATOS}».`);
    return { fecha: a, patrimonio: pat.total, filas, avisos };
}
