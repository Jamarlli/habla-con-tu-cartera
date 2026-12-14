import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { cargarCarpeta, leerExcel } from "../src/carga-node.js";
import { Cartera, ejecutar } from "../src/tools.js";
import type { Catalogo } from "../src/core/catalogo.js";
import type { Datos } from "../src/core/types.js";

export const catalogo = JSON.parse(readFileSync("data/catalogo.json", "utf8")) as Catalogo;

let reto: Promise<Datos> | null = null;
export const datosReto = () => (reto ??= cargarCarpeta("data/reto"));
export const carteraReto = async () => new Cartera(await datosReto(), catalogo);

/** Llama a una herramienta y devuelve su resultado como objeto plano. */
export const llamar = (c: Cartera, nombre: string, args: unknown = {}) => ejecutar(c, nombre, args) as any;

export const CAB = ["Fecha", "Tipo", "ISIN", "Producto", "Participaciones", "Precio", "Divisa", "Importe", "Comisión", "Retención IRPF"];

/** Crea un Excel en memoria a partir de filas (arrays) y lo lee como lo haría el MCP local. */
export function excel(filas: unknown[][], cabecera = CAB, cuenta?: unknown[][]): Datos {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cabecera, ...filas]), "Hoja1");
  if (cuenta) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(cuenta), "Cuenta");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  return { ...leerExcel(buf, "sintetico.xlsx"), documentos: [] };
}

export const cartera = (d: Datos) => new Cartera(d, catalogo);
