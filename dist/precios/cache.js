/** Caché de series: en memoria y, debajo, un almacén (ficheros en local, KV en el Worker). */
import { SinDatos } from "./fuentes.js";
const DOCE_HORAS = 12 * 3600_000;
const porFecha = (a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0);
const dia = (ms) => new Date(ms).toISOString().slice(0, 10);
const menosDias = (f, n) => dia(Date.parse(f) - n * 86400_000);
const UNA_HORA = 3600_000;
const laborable = (f) => new Date(Date.parse(f)).getUTCDay() % 6 !== 0;
const laborableAntes = (f) => {
    let d = menosDias(f, 1);
    while (!laborable(d))
        d = menosDias(d, 1);
    return d;
};
/**
 * Falta solo el precio del último día laborable hasta ayer (el de hoy nunca está completo):
 * se vuelve a pedir cada hora, durante como mucho 36 h desde que acaba ese día. Un fondo semanal,
 * una serie que se acabó o un hueco de más de un día no se piden cada hora.
 */
function esperaUnDia(e, ahora) {
    const ultimo = e.puntos.at(-1)?.fecha;
    if (!ultimo)
        return false;
    const ayer = menosDias(dia(ahora), 1);
    let d = e.hasta < ayer ? e.hasta : ayer;
    while (!laborable(d))
        d = menosDias(d, 1);
    return ultimo === laborableAntes(d) && ahora < Date.parse(d) + 86400_000 + 36 * UNA_HORA;
}
/** Hasta qué fecha se da por cerrado un tramo: lo de los últimos 5 días antes de pedirlo puede cambiar (un VL que llega tarde). */
export function cerradoHasta(e, ahora) {
    const plazo = esperaUnDia(e, ahora) ? UNA_HORA : DOCE_HORAS;
    const limite = ahora - e.pedido > plazo ? menosDias(dia(e.pedido), 5) : e.hasta;
    return e.hasta < limite ? e.hasta : limite;
}
export class Cache {
    almacen;
    memoria = new Map();
    datos = new Map();
    constructor(almacen = null) {
        this.almacen = almacen;
    }
    async leer(clave) {
        const m = this.memoria.get(clave);
        if (m)
            return m;
        const t = await this.almacen?.leer(clave).catch(() => null);
        if (!t)
            return null;
        try {
            const e = JSON.parse(t);
            this.memoria.set(clave, e);
            return e;
        }
        catch {
            return null;
        }
    }
    /** Un dato suelto (p. ej. la ficha de Morningstar de un ISIN). */
    async dato(clave) {
        const m = this.datos.get(clave);
        if (m !== undefined)
            return m;
        const t = (await this.almacen?.leer(clave).catch(() => null)) ?? null;
        if (t !== null)
            this.datos.set(clave, t);
        return t;
    }
    async guardarDato(clave, valor) {
        this.datos.set(clave, valor);
        await this.almacen?.escribir(clave, valor).catch(() => undefined);
    }
    async escribir(clave, e) {
        this.memoria.set(clave, e);
        await this.almacen?.escribir(clave, JSON.stringify(e)).catch(() => undefined);
    }
    /**
     * La serie de [desde, hasta]: lo que ya está en caché más lo que falte por delante o por detrás.
     * `pedir` descarga un tramo; los puntos nuevos sustituyen a los viejos en las mismas fechas.
     */
    async tramo(clave, desde, hasta, ahora, pedir) {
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
        const trozo = (d, h) => pedir(d, h).catch((err) => {
            if (err instanceof SinDatos)
                return { divisa: e.divisa, puntos: [] };
            if (Date.parse(h) - Date.parse(d) <= 7 * 86400_000)
                return null;
            throw err;
        });
        const piezas = [];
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
                if (hasta >= e.hasta)
                    pedido = ahora;
            }
        }
        if (!piezas.length)
            return e;
        const enFecha = new Map(e.puntos.map((p) => [p.fecha, p]));
        for (const b of piezas)
            for (const p of b.puntos)
                enFecha.set(p.fecha, p);
        const puntos = [...enFecha.values()].sort(porFecha);
        const nueva = { divisa: e.divisa, puntos, desde: d0, hasta: h0, pedido };
        await this.escribir(clave, nueva);
        return nueva;
    }
}
