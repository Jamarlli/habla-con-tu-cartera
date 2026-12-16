import { normalizarBusqueda } from "./documentos.js";

export type Veredicto = "coherente" | "de_otro_cliente" | "no_verificable";

export interface Coherencia {
  documento: string;
  veredicto: Veredicto;
  nombrados: string[];
  noNombrados: string[];
  explicacion: string;
}

/** Palabras del nombre que identifican el producto (las 4 primeras significativas, seguidas). */
function firma(nombre: string): string {
  const limpio = normalizarBusqueda(nombre)
    .replace(/\(.*?\)/g, " ")
    .replace(/[^a-z0-9&. ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return limpio.split(" ").slice(0, 4).join(" ");
}

/**
 * ¿El informe de cartera habla de los productos del Excel?
 * Un producto está «nombrado» si aparece su ISIN o las 4 primeras palabras de su nombre seguidas.
 */
export function coherencia(documento: string, paginas: string[], productos: { isin: string; nombre: string }[]): Coherencia {
  // mismo tratamiento que firma(): «Xetra-Gold» y «Xetra Gold» cuentan igual
  const texto = ` ${normalizarBusqueda(paginas.join("\n")).replace(/[^a-z0-9&. ]+/g, " ").replace(/\s+/g, " ")} `;
  const textoIsin = paginas.join(" ").toUpperCase();
  const nombrados: string[] = [];
  const noNombrados: string[] = [];
  for (const p of productos) {
    const f = firma(p.nombre);
    // con nombres cortos, las palabras enteras (para no confundir «oro» con «tesoro»)
    const esIsin = /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(p.isin);
    const esta = (esIsin && textoIsin.includes(p.isin)) || (f.length >= 6 && texto.includes(` ${f} `));
    (esta ? nombrados : noNombrados).push(p.nombre);
  }
  let veredicto: Veredicto;
  let explicacion: string;
  if (productos.length === 0) {
    veredicto = "no_verificable";
    explicacion = "La cartera no tiene productos con los que comparar.";
  } else if (nombrados.length === 0) {
    veredicto = "de_otro_cliente";
    explicacion = `El informe «${documento}» no menciona ninguno de los ${productos.length} productos que ha tenido esta cartera (ni por ISIN ni por nombre). Parece de otro cliente: sus cifras no deben usarse para esta cartera.`;
  } else if (nombrados.length * 2 >= productos.length) {
    veredicto = "coherente";
    explicacion = `El informe «${documento}» menciona ${nombrados.length} de ${productos.length} productos de la cartera.`;
  } else {
    veredicto = "no_verificable";
    explicacion = `El informe «${documento}» solo menciona ${nombrados.length} de ${productos.length} productos de la cartera; no se puede confirmar que sea de este cliente.`;
  }
  return { documento, veredicto, nombrados, noNombrados, explicacion };
}
