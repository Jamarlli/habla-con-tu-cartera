/** La carpeta de trabajo del usuario en su ordenador: lo que carga con load_files y load_positions. */
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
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
    return { soloLectura: motivo, cargarFicheros: no, buscarFicheros: no, guardarCaptura: no, cargarEjemplo: no, borrar: no };
}
const MANIFIESTO = "espacio.json";
const esExcel = (f) => /^\.(xlsx?|csv)$/i.test(extname(f)); // el fichero de movimientos: Excel o CSV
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
        const tmp = `${destino}.${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`; // dos escrituras a la vez no comparten temporal
        await writeFile(tmp, contenido);
        await rename(tmp, destino);
    }
    /** Excel, CSV y PDF recientes de Descargas, Escritorio y Documentos (sin entrar en subcarpetas). */
    async buscarFicheros(dias, casa = homedir()) {
        const desde = Date.now() - dias * 86_400_000;
        const sitios = ["Downloads", "Descargas", "Desktop", "Escritorio", "Documents", "Documentos"].flatMap((d) => [join(casa, d), join(casa, "OneDrive", d)]);
        const vistos = new Map();
        for (const d of sitios) {
            for (const f of await readdir(d).catch(() => [])) {
                if (!esExcel(f) && !esPdf(f))
                    continue;
                const ruta = join(d, f);
                const s = await stat(ruta).catch(() => null);
                if (s?.isFile() && s.mtimeMs >= desde)
                    vistos.set(ruta.toLowerCase(), { ruta, kb: Math.ceil(s.size / 1024), modificado: new Date(s.mtimeMs).toISOString().slice(0, 10), t: s.mtimeMs });
            }
        }
        return [...vistos.values()].sort((a, b) => b.t - a.t).slice(0, 50).map(({ t, ...x }) => x);
    }
    async cargarFicheros(rutas, reemplazar) {
        // Cada fichero se lee antes de tocar nada; si alguno falla no se carga ninguno, pero se dicen todos los que fallan y cuáles valen.
        const fallos = [];
        const leidos = new Map();
        for (const r of rutas) {
            try {
                if (!esExcel(r) && !esPdf(r))
                    throw new Error(`${basename(r)}: solo se cargan Excel (.xlsx, .xls), CSV de movimientos y PDF.`);
                if (!existsSync(r))
                    throw new Error(`No existe ${r}. Pide al cliente la ruta completa del fichero en este ordenador.`);
                const buf = readFileSync(r);
                leidos.set(r, esExcel(r) ? leerExcel(buf, basename(r)) : await leerPdf(buf, basename(r))); // sus errores ya dicen qué fichero es
            }
            catch (e) {
                fallos.push(e.message);
            }
        }
        if (fallos.length) {
            if (rutas.length === 1)
                throw new Error(fallos[0]);
            const buenos = rutas.filter((r) => leidos.has(r));
            throw new Error(`No se ha cargado ningún fichero porque ${fallos.length === 1 ? "uno no se puede leer" : `${fallos.length} no se pueden leer`}:\n${fallos.map((f) => `- ${f}`).join("\n")}\n` +
                (buenos.length ? `Los demás se pueden cargar: vuelve a llamar solo con ${buenos.map((r) => `«${r}»`).join(", ")} y pide al cliente que revise los que fallan.` : "Ninguno se puede cargar: pide al cliente que revise los ficheros."));
        }
        // Windows y macOS no distinguen mayúsculas en los nombres: se comparan en minúsculas
        const mismo = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
        const actual = await cargarCarpeta(this.dir, true);
        const hojasAntes = [actual.movimientos, ...(actual.otrosMovimientos ?? [])].filter((h) => !!h);
        const copiados = await this.copiados();
        // Se construye la cartera nueva antes de tocar la carpeta: si algo falla, no cambia nada.
        const nuevos = rutas.map((r) => ({ origen: r, rel: basename(r) }));
        if (new Set(nuevos.map((n) => n.rel.toLowerCase())).size < nuevos.length)
            throw new Error("Hay dos ficheros con el mismo nombre: cambia el nombre de uno.");
        for (const n of nuevos)
            if (existsSync(join(this.dir, n.rel)) && !copiados.some((f) => mismo(f, n.rel)))
                throw new Error(`Ya hay un ${n.rel} en ${this.dir} que no cargó el servidor: no se sobrescribe. Cambia el nombre del fichero que quieres cargar.`);
        let quitar = [];
        const fuera = (f) => nuevos.some((n) => mismo(f, n.rel)) || quitar.some((q) => mismo(f, q));
        const datos = { ...actual, documentos: actual.documentos.filter((d) => !fuera(d.fichero)) };
        const hojasNuevas = [];
        for (const n of nuevos) {
            if (esExcel(n.rel)) {
                const l = leidos.get(n.origen);
                hojasNuevas.push(l.movimientos);
                datos.cuenta ??= l.cuenta;
            }
            else
                datos.documentos.push(leidos.get(n.origen));
        }
        const montar = () => {
            // en el mismo orden que al leer la carpeta: por nombre
            const hojas = [...hojasAntes.filter((h) => !fuera(h.fichero)), ...hojasNuevas].sort((a, b) => (a.fichero < b.fichero ? -1 : a.fichero > b.fichero ? 1 : 0));
            return this.construir({ ...datos, movimientos: hojas[0], otrosMovimientos: hojas.length > 1 ? hojas.slice(1) : undefined });
        };
        let cartera = await montar();
        // un extracto del mismo bróker (el mismo o uno más reciente) repite operaciones de uno anterior; los ingresos
        // sin ISIN no cuentan: dos brókers pueden recibir la misma transferencia mensual
        const clave = (m) => `${m.fecha}|${m.tipo}|${m.isin}|${m.importe.toFixed(2)}`;
        const deFichero = (f) => cartera.movs.filter((m) => !m.origen && m.isin && cartera.filaReal(m.fila).fichero === f);
        // al menos dos operaciones iguales: un plan de ahorro del mismo ETF puede ejecutarse el mismo día en dos brókers
        const repiten = (a, b) => {
            const x = new Set(deFichero(a).map(clave));
            const y = deFichero(b).map(clave);
            const comunes = y.filter((k) => x.has(k)).length;
            return comunes >= 2 && comunes >= Math.min(x.size, y.length) / 2;
        };
        hojasNuevas.forEach((n, i) => {
            const otro = hojasNuevas.slice(i + 1).find((m) => repiten(n.fichero, m.fichero));
            if (otro)
                throw new Error(`${n.fichero} y ${otro.fichero} parecen el mismo extracto (o uno más reciente que el otro): carga solo uno.`);
        });
        const solapan = new Set();
        for (const n of hojasNuevas)
            for (const h of hojasAntes.filter((x) => !fuera(x.fichero)))
                if (repiten(n.fichero, h.fichero))
                    solapan.add(h.fichero);
        if (solapan.size && !reemplazar)
            throw new Error(`Las operaciones nuevas repiten la mayoría de las de ${[...solapan].join(", ")}: parece el mismo extracto o uno más reciente. Para sustituirlo, vuelve a llamar con reemplazar: true.`);
        if (reemplazar && hojasNuevas.length && hojasAntes.length && !solapan.size && !hojasAntes.some((h) => hojasNuevas.some((n) => mismo(n.fichero, h.fichero))))
            throw new Error("Con reemplazar: true se sustituye el extracto anterior del mismo bróker, pero ningún fichero de movimientos cargado repite estas operaciones. Si es de otro bróker, cárgalo sin reemplazar.");
        if (solapan.size) {
            quitar = [...solapan];
            for (const v of quitar)
                if (!copiados.some((f) => mismo(f, v)))
                    throw new Error(`${v} no lo cargó el servidor: el cliente debe quitarlo a mano de ${this.dir}.`);
            cartera = await montar();
        }
        const deCaptura = new Set(cartera.movs.filter((m) => m.origen && m.isin).map((m) => m.isin));
        const repetidos = [...new Set(cartera.movs.filter((m) => !m.origen && m.isin && deCaptura.has(m.isin)).map((m) => m.isin))];
        if (repetidos.length)
            throw new Error(`${repetidos.join(", ")} ya está en una captura: un producto no puede venir a la vez del Excel y de una captura. Borra los datos (clear_data) y carga primero el Excel.`);
        await mkdir(this.dir, { recursive: true });
        // si solo cambian las mayúsculas, se renombra antes de escribir para no borrar luego el fichero nuevo
        for (const n of nuevos) {
            const antes = copiados.find((f) => mismo(f, n.rel));
            if (antes && antes !== n.rel)
                await rename(join(this.dir, antes), join(this.dir, n.rel));
        }
        for (const n of nuevos) {
            await copyFile(n.origen, join(this.dir, n.rel + ".tmp"));
            await rename(join(this.dir, n.rel + ".tmp"), join(this.dir, n.rel));
        }
        for (const q of quitar)
            if (!nuevos.some((n) => mismo(n.rel, q)))
                await rm(join(this.dir, q), { force: true });
        await this.apuntar([...copiados.filter((f) => !fuera(f)), ...nuevos.map((n) => n.rel)]);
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
        // se renombran antes de escribir: en Windows el nombre viejo y el nuevo son el mismo fichero
        for (const f of previos)
            if (`capturas/${f}` !== rel)
                await rename(join(this.dir, "capturas", f), join(this.dir, rel));
        await this.escribir(rel, JSON.stringify(c, null, 1));
        await this.apuntar([...(await this.copiados()).filter((f) => f.toLowerCase() !== rel.toLowerCase()), rel]);
        this.propia = cartera;
        return previos.length > 0;
    }
    async cargarEjemplo() {
        const dir = join(this.raiz, "data", "reto");
        const datos = await cargarCarpeta(dir);
        // el aviso va con los datos: get_overview lo repite mientras el ejemplo esté puesto
        datos.avisos = ["Es la cartera de ejemplo (una clienta ficticia), no la del cliente: clear_data vuelve a sus datos.", ...(datos.avisos ?? [])];
        this.ejemplo = new Cartera(datos, catalogoDe(this.raiz, dir));
    }
    hayEjemplo() {
        return !!this.ejemplo;
    }
    async queSeBorra() {
        if (this.ejemplo)
            return "Se quitaría la cartera de ejemplo y volverías a tus datos; no se borra nada del disco.";
        const copiados = await this.copiados();
        return copiados.length ? `Se borrarían de ${this.dir}: ${copiados.join(", ")}. La caché de precios se conserva.` : "No hay nada cargado: no se borraría nada.";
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
