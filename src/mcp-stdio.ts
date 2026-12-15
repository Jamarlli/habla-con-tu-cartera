#!/usr/bin/env node
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { cargarCarpeta } from "./carga-node.js";
import { Cartera } from "./tools.js";
import { crearServidor } from "./servidor.js";
import { EspacioCarpeta, catalogoDe, espacioFijo } from "./espacio-node.js";
import { Precios } from "./precios/index.js";
import { almacenCarpeta } from "./precios/carpeta-node.js";
import type { Contexto } from "./tools-v2.js";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const CASA = join(homedir(), ".habla-con-tu-cartera");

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
  const fija = argumento("--datos") ?? (process.argv.includes("--ejemplo") ? join(RAIZ, "data", "reto") : undefined);
  const precios = new Precios({ fetch, almacen: almacenCarpeta(resolve(process.env.HABLA_CARTERA_CACHE || join(CASA, "cache"))) });
  let ctx: Contexto;
  let dir: string;
  if (fija) {
    dir = resolve(fija);
    const cartera = new Cartera(await cargarCarpeta(dir), catalogoDe(RAIZ, dir));
    ctx = { cartera: () => cartera, precios, espacio: espacioFijo("El servidor se arrancó con datos fijos (--datos o --ejemplo): no se puede cargar ni borrar nada.") };
  } else {
    dir = resolve(process.env.HABLA_CARTERA_DIR || join(CASA, "datos"));
    const espacio = await EspacioCarpeta.abrir(dir, RAIZ);
    ctx = { cartera: () => espacio.cartera(), precios, espacio };
  }
  await crearServidor(ctx).connect(new StdioServerTransport());
  const c = ctx.cartera();
  console.error(`habla-con-tu-cartera: ${c.movs.length} movimientos y ${c.bib.info.length} documentos de ${dir}`);
}

main().catch((err) => {
  console.error(`habla-con-tu-cartera: ${(err as Error).message}`);
  process.exit(1);
});
