import type { Captura } from "./capturas.js";

export type Tipo =
  | "Ingreso"
  | "Retirada"
  | "Compra"
  | "Venta"
  | "Traspaso salida"
  | "Traspaso entrada"
  | "Dividendo"
  | "Gasto"
  | "Retención"
  // solo de las capturas (nunca de un Excel): lo que había en una cuenta el día de la captura
  | "Posición inicial"
  | "Efectivo inicial";

export const TIPOS: Tipo[] = ["Ingreso", "Retirada", "Compra", "Venta", "Traspaso salida", "Traspaso entrada", "Dividendo", "Gasto", "Retención"];

/** Una fila de la hoja de movimientos, ya normalizada. Fechas en ISO (aaaa-mm-dd). */
export interface Movimiento {
  fila: number; // fila de la hoja (1 = cabecera)
  fecha: string;
  tipo: Tipo;
  isin: string | null;
  producto: string;
  participaciones: number | null;
  precio: number | null;
  divisa: string;
  importe: number;
  comision: number;
  retencion: number;
  saldoHoja: number | null; // columna «Saldo efectivo», si viene
  estimadas?: boolean; // participaciones calculadas como importe / precio (con el importe redondeado a céntimos)
  origen?: string; // fichero del que sale si no es el Excel (p. ej. capturas/MyInvestor.json)
  fechaPrecio?: string; // de una captura: la fecha del precio, si es anterior a la de la captura
  hoja?: number; // de un segundo (tercer…) fichero de movimientos: su número (1, 2…); cada fichero lleva su propio efectivo
}

export interface Fuente {
  fichero: string;
  filas?: number[];
  documento?: string;
  pagina?: number;
}

/** Lo que devuelve cada herramienta. */
export interface Resultado<T> {
  datos: T;
  fuentes: Fuente[];
  a_fecha: string | null;
  avisos: string[];
}

/** Datos ya leídos de una carpeta: es lo que se empaqueta para el Worker. */
export interface Datos {
  /** Puede faltar si la cartera sale solo de capturas (o aún no hay nada cargado). */
  /** `formato`: el de los números, si lo dice el fichero (un CSV con comas va con punto decimal). */
  movimientos?: Hoja;
  /** Más ficheros de movimientos (otro banco u otro bróker). */
  otrosMovimientos?: Hoja[];
  capturas?: Captura[];
  cuenta: Record<string, string> | null;
  documentos: DocumentoPdf[];
  manifiesto?: { informeCartera?: string[]; estrategia?: string[] };
  /** Ficheros de la carpeta que no se han podido leer, con el motivo. */
  avisos?: string[];
}

export type OrdenFechas = "dia/mes" | "mes/dia";

export interface Hoja {
  fichero: string;
  hoja: string;
  filas: Record<string, unknown>[];
  filaCabecera: number;
  formato?: "es" | "en";
  /** Orden de día y mes que dio el cliente para las fechas ambiguas (03/02/2026). */
  fechas?: OrdenFechas;
  /** Avisos de la lectura del fichero (otras hojas que se juntan, ficheros que se combinan…). */
  avisos?: string[];
}

export interface DocumentoPdf {
  fichero: string; // ruta relativa a la carpeta de datos
  paginas: string[]; // texto por página
}
