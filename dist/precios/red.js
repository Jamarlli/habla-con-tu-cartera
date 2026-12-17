/** Peticiones a las fuentes: como mucho 4 a la vez, 8 s cada una (o el plazo de su fuente) y un plazo total por llamada a herramienta. */
export const NAVEGADOR = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36",
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
};
/** Cuánto se recuerda que una fuente no responde: mientras, no se la vuelve a esperar. */
export const CAIDA_MS = 2 * 60_000;
/** La fuente no ha respondido (red caída, tiempo agotado, bloqueo o error del servidor): puede ir bien si se vuelve a intentar. */
export class SinRespuesta extends Error {
}
export class Red {
    f;
    opciones;
    inicio;
    activas = 0;
    cola = [];
    limite;
    /** Servidor → hasta cuándo se da por caído. Solo dice qué fuentes públicas no responden: se puede compartir entre clientes. */
    caidas;
    peticiones = 0;
    constructor(f, opciones = {}, inicio = Date.now()) {
        this.f = f;
        this.opciones = opciones;
        this.inicio = inicio;
        this.limite = opciones.aLaVez ?? 4;
        this.caidas = opciones.caidas ?? new Map();
    }
    /** Un plazo nuevo (se llama al empezar cada herramienta). */
    reiniciar() {
        this.inicio = Date.now();
        this.peticiones = 0;
    }
    /** Peticiones que quedan en esta consulta (Infinity sin tope). */
    quedan() {
        return (this.opciones.maxPeticiones ?? Infinity) - this.peticiones;
    }
    /** Con tope de peticiones (el Worker). */
    get conTope() {
        return this.opciones.maxPeticiones !== undefined;
    }
    quedaTiempo() {
        return Date.now() - this.inicio < (this.opciones.plazoMs ?? 25_000);
    }
    caida(servidor) {
        const hasta = this.caidas.get(servidor);
        if (hasta !== undefined && hasta <= Date.now())
            this.caidas.delete(servidor);
        return hasta !== undefined && hasta > Date.now();
    }
    /** Antes de pedir (y otra vez tras esperar turno): ni sin tiempo ni a una fuente que acaba de fallar. */
    comprobar(servidor) {
        if (!this.quedaTiempo())
            throw new SinRespuesta("se acabó el tiempo de esta consulta");
        if (this.caida(servidor))
            throw new SinRespuesta("no respondía hace un momento y no se la vuelve a esperar hasta dentro de un par de minutos");
    }
    async turno() {
        if (this.activas < this.limite) {
            this.activas++;
            return;
        }
        await new Promise((r) => this.cola.push(r));
        this.activas++;
    }
    soltar() {
        this.activas--;
        this.cola.shift()?.();
    }
    /** Peticiones iguales en curso (p. ej. la que get_overview dejó pidiendo y la de la herramienta siguiente): se esperan una vez. */
    enCurso = new Map();
    texto(url, init = {}, plazoMs) {
        if (init.body !== undefined && typeof init.body !== "string")
            return this.pedir(url, init, plazoMs);
        const k = `${init.method ?? "GET"} ${url} ${init.body ?? ""}`;
        const ya = this.enCurso.get(k);
        if (ya)
            return ya;
        const p = this.pedir(url, init, plazoMs).finally(() => this.enCurso.delete(k));
        this.enCurso.set(k, p);
        return p;
    }
    async pedir(url, init, plazoMs) {
        const servidor = new URL(url).host;
        this.comprobar(servidor);
        if (this.opciones.maxPeticiones !== undefined && this.peticiones >= this.opciones.maxPeticiones)
            throw new SinRespuesta("demasiadas peticiones en una consulta");
        this.peticiones++;
        await this.turno();
        let t;
        try {
            this.comprobar(servidor);
            // el plazo de la fuente, sin pasar del que le queda a la consulta
            const propio = Math.min(plazoMs ?? Infinity, this.opciones.porPeticionMs ?? 8_000);
            const espera = Math.min(propio, this.inicio + (this.opciones.plazoMs ?? 25_000) - Date.now());
            const ctl = new AbortController();
            t = setTimeout(() => ctl.abort(), espera);
            // vale para la respuesta y para el cuerpo (hay servidores que mandan las cabeceras y se quedan callados)
            const cortada = (e) => {
                if (!ctl.signal.aborted)
                    throw new SinRespuesta(`sin conexión (${e.message})`);
                if (espera < propio)
                    throw new SinRespuesta("se acabó el tiempo de esta consulta");
                // agotó su propio plazo: se recuerda, y las demás consultas de estos minutos no vuelven a esperarla
                this.caidas.set(servidor, Date.now() + CAIDA_MS);
                throw new SinRespuesta("no responde a tiempo");
            };
            const r = await this.f(url, { ...init, headers: { ...NAVEGADOR, ...init.headers }, signal: ctl.signal }).catch(cortada);
            // 404 y parecidos: la fuente responde que no lo tiene; 403, 429 y 5xx: no ha respondido bien
            if (!r.ok)
                throw r.status === 403 || r.status === 429 || r.status >= 500 ? new SinRespuesta(`HTTP ${r.status}`) : new Error(`HTTP ${r.status}`);
            return await r.text().catch(cortada);
        }
        finally {
            clearTimeout(t);
            this.soltar();
        }
    }
    async json(url, init = {}, plazoMs) {
        return JSON.parse(await this.texto(url, init, plazoMs));
    }
}
