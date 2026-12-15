import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Almacen } from "./cache.js";

/** Almacén en una carpeta: un fichero por clave. */
export function almacenCarpeta(dir: string): Almacen {
  let n = 0;
  const fichero = (k: string) => join(dir, k.replace(/[^A-Za-z0-9._-]/g, "_") + ".json");
  return {
    leer: (k) => readFile(fichero(k), "utf8").catch(() => null),
    async escribir(k, v) {
      await mkdir(dir, { recursive: true });
      const tmp = `${fichero(k)}.${process.pid}-${++n}.tmp`; // dos escrituras a la vez no comparten temporal
      await writeFile(tmp, v);
      await rename(tmp, fichero(k));
    },
  };
}
