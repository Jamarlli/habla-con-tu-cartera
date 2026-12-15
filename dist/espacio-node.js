/** La carpeta de trabajo del usuario en su ordenador: lo que carga con load_files y load_positions. */
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { cargarCarpeta, leerExcel, leerPdf } from "./carga-node.js";
import { Cartera } from "./tools.js";
import { ficheroCaptura } from "./core/capturas.js";
/** El catálogo del repo más el `catalogo.json` de la carpeta de datos, si lo hay. */
export function catalogoDe(raiz, dir) {
    const base = JSON.parse(readFileSync(join(raiz, "data", "catalogo.json"), "utf8"));
    const extra = join(dir, "catalogo.json");
    return { ...base, ...(existsSync(extra) ? JSON.parse(readFileSync(extra, "utf8")) : {}) };
}
/** Un espacio en el que no se puede cargar nada (arranque con --datos o --ejemplo). */
export function espacioFijo(motivo) {
    const no = async () => {
        throw new Error(motivo);
    };
    return { soloLectura: motivo, cargarFicheros: no, guardarCaptura: no, cargarEjemplo: no, borrar: no };
}
const MANIFIESTO = "espacio.json";
const esExcel = (f) => /^\.xlsx?$/i.test(extname(f));
const esPdf = (f) => /^\.pdf$/i.test(extname(f));
export class EspacioCarpeta {
    dir;
    raiz;
    soloLectura = null;
    propia;
    ejemplo = null;
    constructor(dir, raiz) {
        this.dir = dir;
        this.raiz = raiz;
    }
    static async abrir(dir, raiz) {
        const e = new EspacioCarpeta(dir, raiz);
        e.propia = await e.construir(await cargarCarpeta(dir, true));
        return e;
    }
    cartera() {
        return this.ejemplo ?? this.propia;
    }
    async construir(datos) {
        return new Cartera(datos, catalogoDe(this.raiz, this.dir));
    }
    /** Ficheros que copió el servidor (rutas relativas a la carpeta). */
    async copiados() {
        const t = await readFile(join(this.dir, MANIFIESTO), "utf8").catch(() => null);
        return t ? JSON.parse(t).ficheros : [];
    }
    async apuntar(ficheros) {
        await this.escribir(MANIFIESTO, JSON.stringify({ ficheros: [...new Set(ficheros)].sort() }, null, 1));
    }
    /** Escribe primero a un temporal y luego lo renombra, para no dejar un fichero a medias. */
    async escribir(rel, contenido) {
        const destino = join(this.dir, rel);
        await mkdir(join(destino, ".."), { recursive: true });
        await writeFile(destino + ".tmp", contenido);
        await rename(destino + ".tmp", destino);
    }
    async cargarFicheros(rutas, reemplazar) {
        for (const r of rutas) {
            if (!esExcel(r) && !esPdf(r))
                throw new Error(`${basename(r)}: solo se cargan Excel (.xlsx, .xls) y PDF.`);
            if (!existsSync(r))
                throw new Error(`No existe ${r}. Pide al cliente la ruta completa del fichero en este ordenador.`);
        }
        const excels = rutas.filter(esExcel);
        if (excels.length > 1)
            throw new Error("Solo puede haber un Excel de movimientos: carga uno.");
        const actual = await cargarCarpeta(this.dir, true);
        const viejo = actual.movimientos?.fichero;
        if (excels.length && viejo && !reemplazar)
            throw new Error(`Ya hay un Excel de movimientos (${viejo}). Para sustituirlo, vuelve a llamar con reemplazar: true.`);
        const copiados = await this.copiados();
        if (excels.length && viejo && !copiados.includes(viejo))
            throw new Error(`${viejo} no lo cargó el servidor: el cliente debe quitarlo a mano de ${this.dir}.`);
        // Se construye la cartera nueva antes de tocar la carpeta: si algo falla, no cambia nada.
        const nuevos = rutas.map((r) => ({ origen: r, rel: basename(r), buf: readFileSync(r) }));
        const datos = { ...actual, documentos: actual.documentos.filter((d) => !nuevos.some((n) => n.rel === d.fichero)) };
        for (const n of nuevos) {
            if (esExcel(n.rel))
                Object.assign(datos, leerExcel(n.buf, n.rel));
            else
                datos.documentos.push(await leerPdf(n.buf, n.rel));
        }
        const cartera = await this.construir(datos);
        await mkdir(this.dir, { recursive: true });
        for (const n of nuevos) {
            await copyFile(n.origen, join(this.dir, n.rel + ".tmp"));
            await rename(join(this.dir, n.rel + ".tmp"), join(this.dir, n.rel));
        }
        if (excels.length && viejo && viejo !== nuevos.find((n) => esExcel(n.rel)).rel)
            await rm(join(this.dir, viejo), { force: true });
        await this.apuntar([...copiados.filter((f) => f !== viejo || !excels.length), ...nuevos.map((n) => n.rel)]);
        this.propia = cartera;
        this.ejemplo = null;
        return nuevos.map((n) => n.rel);
    }
    async guardarCaptura(c) {
        if (this.ejemplo)
            throw new Error("Está cargado el ejemplo: llama a clear_data para volver a los datos del cliente y luego carga la captura.");
        const rel = ficheroCaptura(c.cuenta);
        const actual = await cargarCarpeta(this.dir, true);
        const otras = (actual.capturas ?? []).filter((x) => x.cuenta.toLowerCase() !== c.cuenta.toLowerCase());
        const cartera = await this.construir({ ...actual, capturas: [...otras, c] });
        // la misma cuenta con otras mayúsculas: se quita el fichero anterior
        const previos = (await readdir(join(this.dir, "capturas")).catch(() => [])).filter((f) => `capturas/${f}`.toLowerCase() === rel.toLowerCase());
        await this.escribir(rel, JSON.stringify(c, null, 1));
        for (const f of previos)
            if (`capturas/${f}` !== rel)
                await rm(join(this.dir, "capturas", f), { force: true });
        await this.apuntar([...(await this.copiados()).filter((f) => f.toLowerCase() !== rel.toLowerCase()), rel]);
        this.propia = cartera;
        return previos.length > 0;
    }
    async cargarEjemplo() {
        const dir = join(this.raiz, "data", "reto");
        this.ejemplo = new Cartera(await cargarCarpeta(dir), catalogoDe(this.raiz, dir));
    }
    async borrar() {
        if (this.ejemplo) {
            this.ejemplo = null;
            return "Quitado el ejemplo: vuelves a tus datos. No se ha borrado nada del disco; para borrarlos, llama otra vez a clear_data.";
        }
        const copiados = await this.copiados();
        for (const f of copiados)
            await rm(join(this.dir, f), { force: true });
        await rm(join(this.dir, MANIFIESTO), { force: true });
        this.propia = await this.construir(await cargarCarpeta(this.dir, true));
        return copiados.length
            ? `Borrados ${copiados.length === 1 ? "1 fichero" : `${copiados.length} ficheros`} de ${this.dir}: ${copiados.join(", ")}. La caché de precios se conserva.`
            : "No había nada cargado.";
    }
}
