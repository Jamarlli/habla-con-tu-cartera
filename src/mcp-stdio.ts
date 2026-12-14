#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { cargarCarpeta } from "./carga-node.js";
import { Cartera } from "./tools.js";
import { crearServidor } from "./servidor.js";
import type { Catalogo } from "./core/catalogo.js";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));

/** Valor de `--nombre ruta` o `--nombre=ruta`; error si la opción va sin valor. */
function argumento(nombre: string): string | undefined {
  const args = process.argv.slice(2);
  const igual = args.find((a) => a.startsWith(nombre + "="));
  if (igual) return igual.slice(nombre.length + 1) || sinValor(nombre);
  const i = args.indexOf(nombre);
  if (i < 0) return undefined;
  const v = args[i + 1];
  return v && !v.startsWith("--") ? v : sinValor(nombre);
}

function sinValor(nombre: string): never {
  throw new Error(`${nombre} necesita una carpeta: ${nombre} <carpeta>`);
}

async function main() {
  const dir = resolve(argumento("--datos") ?? join(RAIZ, "data", "reto"));
  const datos = await cargarCarpeta(dir);
  // Una carpeta de datos puede traer su propio catalogo.json con más fichas.
  const extra = join(dir, "catalogo.json");
  const catalogoBase = JSON.parse(readFileSync(join(RAIZ, "data", "catalogo.json"), "utf8")) as Catalogo;
  const catalogo: Catalogo = { ...catalogoBase, ...(existsSync(extra) ? JSON.parse(readFileSync(extra, "utf8")) : {}) };
  const cartera = new Cartera(datos, catalogo);
  const server = crearServidor(cartera);
  await server.connect(new StdioServerTransport());
  console.error(`habla-con-tu-cartera: ${cartera.movs.length} movimientos y ${cartera.bib.info.length} documentos de ${dir}`);
}

main().catch((err) => {
  console.error(`habla-con-tu-cartera: ${(err as Error).message}`);
  process.exit(1);
});
