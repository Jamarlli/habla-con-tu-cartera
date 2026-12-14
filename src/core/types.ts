export type Tipo =
  | "Ingreso"
  | "Retirada"
  | "Compra"
  | "Venta"
  | "Traspaso salida"
  | "Traspaso entrada"
  | "Dividendo"
  | "Gasto"
  | "Retención";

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
  movimientos: { fichero: string; hoja: string; filas: Record<string, unknown>[]; filaCabecera: number };
  cuenta: Record<string, string> | null;
  documentos: DocumentoPdf[];
  manifiesto?: { informeCartera?: string[]; estrategia?: string[] };
}

export interface DocumentoPdf {
  fichero: string; // ruta relativa a la carpeta de datos
  paginas: string[]; // texto por página
}
