/** Peticiones a las fuentes: como mucho 4 a la vez, 8 s cada una y un plazo total por llamada a herramienta. */

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export const NAVEGADOR = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
};

export class Red {
  private activas = 0;
  private cola: (() => void)[] = [];
  private limite: number;
  peticiones = 0;

  constructor(
    private f: Fetch,
    private opciones: { maxPeticiones?: number; plazoMs?: number; porPeticionMs?: number; aLaVez?: number } = {},
    private inicio = Date.now(),
  ) {
    this.limite = opciones.aLaVez ?? 4;
  }

  /** Un plazo nuevo (se llama al empezar cada herramienta). */
  reiniciar() {
    this.inicio = Date.now();
    this.peticiones = 0;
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
    return Date.now() - this.inicio < (this.opciones.plazoMs ?? 25_000);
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

  async texto(url: string, init: RequestInit = {}): Promise<string> {
    if (!this.quedaTiempo()) throw new Error("se acabó el tiempo de esta consulta");
    if (this.opciones.maxPeticiones !== undefined && this.peticiones >= this.opciones.maxPeticiones) throw new Error("demasiadas peticiones en una consulta");
    this.peticiones++;
    await this.turno();
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), this.opciones.porPeticionMs ?? 8_000);
    try {
      const r = await this.f(url, { ...init, headers: { ...NAVEGADOR, ...(init.headers as Record<string, string>) }, signal: ctl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } finally {
      clearTimeout(t);
      this.soltar();
    }
  }

  async json<T = any>(url: string, init: RequestInit = {}): Promise<T> {
    return JSON.parse(await this.texto(url, init)) as T;
  }
}
