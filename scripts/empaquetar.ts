// Lee data/reto (Excel y PDF) y escribe src/generated/datos.json para el Worker, que no tiene disco.
import { mkdirSync, writeFileSync } from "node:fs";
import { cargarCarpeta } from "../src/carga-node.js";

const dir = process.argv[2] ?? "data/reto";
const datos = await cargarCarpeta(dir);
mkdirSync("src/generated", { recursive: true });
writeFileSync("src/generated/datos.json", JSON.stringify(datos));
console.log(`src/generated/datos.json: ${datos.movimientos!.filas.length} filas, ${datos.documentos.length} PDF`);
