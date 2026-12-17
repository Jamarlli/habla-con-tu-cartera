/** Peticiones a las fuentes: como mucho 4 a la vez, 8 s cada una (o el plazo de su fuente) y un plazo total por llamada a herramienta. */

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export const NAVEGADOR = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
};

/** Cuánto se recuerda que una fuente no responde: mientras, no se la vuelve a esperar. */
export const CAIDA_MS = 2 * 60_000;
/** Una petición sin respuesta en al menos este tiempo deja la fuente por caída (aunque la corte el plazo de la consulta). */
const ESPERA_CAIDA_MS = 3_000;

/** La fuente no ha respondido (red caída, tiempo agotado, bloqueo o error del servidor): puede ir bien si se vuelve a intentar. */
export class SinRespuesta extends Error {}

export class Red {
  private activas = 0;
  private cola: (() => void)[] = [];
  private limite: number;
  private plazo: number;
  /** Servidor → hasta cuándo se da por caído. Solo dice qué fuentes públicas no responden: se puede compartir entre clientes. */
  private caidas: Map<string, number>;
  peticiones = 0;
  /** Peticiones de esta consulta que se han quedado sin respuesta. */
  sinRespuesta = 0;

  constructor(
    private f: Fetch,
    private opciones: { maxPeticiones?: number; plazoMs?: number; porPeticionMs?: number; aLaVez?: number; caidas?: Map<string, number> } = {},
    private inicio = Date.now(),
  ) {
    this.limite = opciones.aLaVez ?? 4;
    this.plazo = opciones.plazoMs ?? 25_000;
    this.caidas = opciones.caidas ?? new Map();
  }

  /** Un plazo nuevo (se llama al empezar cada herramienta); `plazoMs`, si esta herramienta tiene uno más corto. */
  reiniciar(plazoMs?: number) {
    this.inicio = Date.now();
    this.peticiones = 0;
    this.sinRespuesta = 0;
    this.plazo = plazoMs ?? this.opciones.plazoMs ?? 25_000;
  }

  /** Peticiones que quedan en esta consulta (Infinity sin tope). */
  quedan(): number {
    return (this.opciones.maxPeticiones ?? Infinity) - this.peticiones;
  }

  /** Con tope de peticiones (el Worker). */
  get conTope(): boolean {
    return this.opciones.maxPeticiones !== undefined;
  }

  quedaTiempo(): boolean {
    return Date.now() - this.inicio < this.plazo;
  }

  private caida(servidor: string): boolean {
    const hasta = this.caidas.get(servidor);
    if (hasta !== undefined && hasta <= Date.now()) this.caidas.delete(servidor);
    return hasta !== undefined && hasta > Date.now();
  }

  private fallo(motivo: string) {
    this.sinRespuesta++;
    return new SinRespuesta(motivo);
  }

  /** Antes de pedir (y otra vez tras esperar turno): ni sin tiempo ni a una fuente que acaba de fallar. */
  private comprobar(servidor: string) {
    if (!this.quedaTiempo()) throw this.fallo("se acabó el tiempo de esta consulta");
    if (this.caida(servidor)) throw this.fallo("no respondía hace un momento y no se la vuelve a esperar hasta dentro de un par de minutos");
  }

  private async turno() {
    if (this.activas < this.limite) {
      this.activas++;
      return;
    }
    await new Promise<void>((r) => this.cola.push(r));
    this.activas++;
  }

  private soltar() {
    this.activas--;
    this.cola.shift()?.();
  }

  async texto(url: string, init: RequestInit = {}, plazoMs?: number): Promise<string> {
    const servidor = new URL(url).host;
    this.comprobar(servidor);
    if (this.opciones.maxPeticiones !== undefined && this.peticiones >= this.opciones.maxPeticiones) throw new SinRespuesta("demasiadas peticiones en una consulta");
    this.peticiones++;
    await this.turno();
    let t: ReturnType<typeof setTimeout> | undefined;
    try {
      this.comprobar(servidor);
      // el plazo de la fuente, sin pasar del que le queda a la consulta
      const espera = Math.min(plazoMs ?? Infinity, this.opciones.porPeticionMs ?? 8_000, this.inicio + this.plazo - Date.now());
      const ctl = new AbortController();
      t = setTimeout(() => ctl.abort(), espera);
      const r = await this.f(url, { ...init, headers: { ...NAVEGADOR, ...(init.headers as Record<string, string>) }, signal: ctl.signal }).catch((e) => {
        if (!ctl.signal.aborted) throw this.fallo(`sin conexión (${(e as Error).message})`);
        if (espera < ESPERA_CAIDA_MS) throw this.fallo("se acabó el tiempo de esta consulta");
        // se recuerda: las demás consultas de estos minutos no vuelven a esperarla
        this.caidas.set(servidor, Date.now() + CAIDA_MS);
        throw this.fallo("no responde a tiempo");
      });
      // 404 y parecidos: la fuente responde que no lo tiene; 403, 429 y 5xx: no ha respondido bien
      if (!r.ok) throw r.status === 403 || r.status === 429 || r.status >= 500 ? this.fallo(`HTTP ${r.status}`) : new Error(`HTTP ${r.status}`);
      return await r.text();
    } finally {
      clearTimeout(t);
      this.soltar();
    }
  }

  async json<T = any>(url: string, init: RequestInit = {}, plazoMs?: number): Promise<T> {
    return JSON.parse(await this.texto(url, init, plazoMs)) as T;
  }
}
