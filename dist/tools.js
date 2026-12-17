import { z } from "zod";
import { ExtractoEfectivo, aFecha, combinarDegiro, isinValido, leerMovimientos, normalizar, redondear2, tipoDesdeTexto } from "./core/movimientos.js";
import { DIAS_TRASPASO, EPS, MARGEN_TRASPASO, diasEntre, efectoEnEfectivo, patrimonio, posiciones, repasar, valorEnCurso } from "./core/ledger.js";
import { aMercado, rentabilidad } from "./core/rentabilidad.js";
import { Biblioteca, ampliar, ausentes, enIngles, tokens } from "./core/documentos.js";
import { coherencia } from "./core/coherencia.js";
import { parecido, tipoPorNombre, zonasDe } from "./core/catalogo.js";
import { movimientosDeCapturas, totalesCaptura } from "./core/capturas.js";
import { asignarRecompras, compensarAños, cuotaAhorro, esCotizado, perdidaNoComputable, SUPUESTOS_IRPF, ventanaRecompra } from "./core/fiscal.js";
import { TIPOS } from "./core/types.js";
/** Primera fila de los demás ficheros de movimientos (por encima de las de las capturas). */
export const FILA_OTRO = 10_000_000;
const eur = redondear2;
const pct = (x) => (x === null ? null : Math.round(x * 10000) / 100);
const q6 = (x) => Math.round(x * 1e6) / 1e6;
const fmt = (f) => f.split("-").reverse().join("-");
export const REGLAS = "Reglas: toda cifra sobre la cartera tiene que salir de una herramienta: antes de sumar, restar o calcular, busca la herramienta que la da (pide el dato, no lo calcules entre cifras de dos herramientas). " +
    'Si aun así das una cifra o un dato que no sale de ninguna herramienta (una cuenta tuya, algo de internet o de lo que sabes), dilo en la misma frase: "esto lo he calculado yo", "según [web], no de tus datos", "es conocimiento general". ' +
    "Di siempre la fecha de los precios, de qué fuente salen y si es oficial. Todas valoran cada producto con su cierre de mercado de esa fecha o el anterior (si no lo hay, con el de su última operación, y lo dicen). Si una dice completo: false o que las fuentes no responden, dilo y vuelve a llamar; no lo estimes tú. " +
    "Si ninguna herramienta da un dato de la cartera, di que no lo tienes. " +
    "No des consejo personal de comprar o vender: explica lo que dicen los informes del banco, citando documento y página, y remite a su asesor.";
export const INSTRUCCIONES = `Eres el asistente de un cliente que quiere entender su cartera de inversión.
Tienes herramientas que leen sus movimientos (Excel o CSV) y los informes del banco (PDF) y calculan todo de forma determinista.
Empieza llamando a get_overview: te dice qué datos hay, de qué fecha son y qué avisos hay (por ejemplo, documentos que no son de este cliente).
Si no hay datos, pide al cliente sus ficheros (la ruta del Excel o CSV de movimientos y de los PDF en su ordenador, para load_files: un fichero adjunto al chat no llega al servidor; si no sabe la ruta, find_files los busca en Descargas, Escritorio y Documentos) o una captura de sus posiciones (léela, enséñale lo que has leído y, cuando lo confirme, llama a load_positions). Para probar sin datos propios, load_example.
Si el cliente tiene un certificado o extracto de posiciones (ISIN, participaciones y valor a una fecha), léelo, enséñale lo leído y, cuando lo confirme, cárgalo con load_positions (para lo que vale hoy, get_positions con la fecha de hoy, como abajo). No calcules valores con tus propios scripts.
Para saber en qué países, zonas (UE, zona euro, OTAN, emergentes…), divisas o sectores (tecnología, salud…) está invertido, get_exposure; para comparar su cartera con su perfil de riesgo y con la cartera modelo del banco, y para las preguntas que conviene hacerle, check_profile. Para lo que cobra cada fondo (gastos corrientes) y lo que paga al año en comisiones (fondos y cuenta, con el total), get_fund_fees.
Para la evolución en el tiempo, una sola llamada a get_value_history; para el precio de un producto en cualquier fecha, get_price_history; para saber si una compra, venta o traspaso salió bien, evaluate_decisions. Para el peor momento, resumen.caida_maxima de get_value_history (el mínimo es solo el valor más bajo en euros); para compararla con un índice, get_value_history con comparar_con («MSCI World», «S&P 500»…), diciendo que el índice se mide con un ETF que lo replica. Si precios_de_mercado no es «todos», dilo y no des rentabilidades ni ganancias de esa respuesta.
Para «qué rentabilidad llevo», rentabilidad_twr_pct de get_performance con hasta = hoy (sin hasta, la da a la fecha de los datos); para «cuánto ha rendido mi dinero», su TIR (que_cifra_dar lo explica). Di siempre hasta qué fecha es.
Si pregunta cuánto pagaría a Hacienda o cuánto le quedaría si vende, simulate_sale (con isin «todo» para toda la cartera): da la retención y una cuota de IRPF orientativa con sus supuestos; dilos. Si trae si_no_se_sabe_el_tipo, pregunta al cliente si el producto es un fondo o cotiza (ETF, ETC o acción) y da la cifra de esa hipótesis. Para lo ya vendido en un año, get_realized_gains con anio. Si traen compensado_de_anios_anteriores, pendiente_de_compensar o pérdidas de recompra que se integran, dilo con esas cifras; no lo calcules tú.
Si preguntan cuánto vale la cartera ahora o cuánto ha ganado con cada producto, get_positions con la fecha de hoy: valora las posiciones de la fecha de los datos al último cierre; di la fecha de los datos y la de los precios. Si dices cuánto ha cambiado desde la fecha de los datos, da resumen.a_fecha_de_los_datos.cambio_hasta_el_final_eur de get_value_history; no restes tú.
Si pregunta por una sola cuenta o bróker, get_value_history con cuenta (los nombres están en nombres_de_cuenta de get_overview).
Para un producto que el cliente nombra de forma coloquial («el de semiconductores», «el oro», «el de EE. UU.», «the gold one»), en cualquier idioma, usa resolve_instrument; si un candidato trae no_coincide, pregunta al cliente antes de darlo por ese producto. Si search_documents avisa de que ninguna página contiene una palabra, di que los informes no tratan eso.
Si un aviso empieza por «ATENCIÓN, valoración incompleta», no des el patrimonio ni la rentabilidad como el total de la cartera: di que faltan movimientos en otra divisa.
${REGLAS}
Responde en el idioma del cliente, claro y breve, con las cifras redondeadas como las da la herramienta y diciendo de dónde salen.`;
export class Cartera {
    movs;
    /** Avisos sobre los movimientos (filas ignoradas, números ambiguos, otra divisa…): van con todas las herramientas. */
    avisosDatos;
    cuenta;
    bib;
    cat;
    /** Fecha del último y del primer movimiento («» si la cartera está vacía). */
    corte;
    primera;
    /** El Excel de movimientos («» si no hay). */
    fichero;
    /** Los demás ficheros de movimientos (el k-ésimo, con sus filas desde FILA_OTRO × k). */
    otros = [];
    /** Fichero de cada fila que no es del Excel (las de las capturas). */
    origenDeFila = new Map();
    /** Tipo y bolsa que dio la captura, para lo que no está en el catálogo. */
    deCaptura = new Map();
    /** Tipo que da la fuente de precios o la ficha de Morningstar (fondo, ETF, acción), para lo que no está en el catálogo. */
    deMercado = new Map();
    /** Qué productos vienen de una captura, con su ganancia anterior. */
    avisosCapturas = [];
    final;
    /** Con soloCuenta: el nombre de la cuenta elegida. */
    nombreCuenta;
    datos;
    productosVistos;
    _coherencias = null;
    /** Se calculan la primera vez que hacen falta: en el Worker cada petición tiene poco tiempo de CPU. */
    get coherencias() {
        return (this._coherencias ??= this.bib.info
            .filter((d) => d.clase === "informe_cartera")
            .map((d) => coherencia(d.id, this.bib.textoDe(d.id), this.productosVistos)));
    }
    get avisosCarga() {
        return [...this.avisosDatos, ...this.coherencias.filter((c) => c.veredicto !== "coherente").map((c) => c.explicacion), ...this.bib.avisos];
    }
    /** comoSecundario: la hoja principal se trata como un fichero de los «otros» (sin saldo por fila y con su nombre en los avisos). */
    constructor(datos, cat, opciones = {}) {
        datos = combinarDegiro(datos);
        this.datos = datos;
        let lectura = { movimientos: [], avisos: [] };
        try {
            if (datos.movimientos)
                lectura = leerMovimientos(datos.movimientos.filas, datos.movimientos.filaCabecera, datos.movimientos.formato, datos.movimientos.fechas);
            if (Array.isArray(datos.movimientos?.avisos))
                lectura.avisos.unshift(...datos.movimientos.avisos.map(String));
            if (opciones.comoSecundario)
                lectura.movimientos = lectura.movimientos.map((m) => ({ ...m, saldoHoja: null }));
        }
        catch (e) {
            if (e instanceof ExtractoEfectivo)
                throw new Error(`${datos.movimientos.fichero} ${e.message}`);
            throw e;
        }
        if (datos.movimientos && !lectura.movimientos.length)
            throw new Error(`${datos.movimientos.fichero}: ${datos.movimientos.filas.length ? "no tiene ningún movimiento válido" : "solo tiene la cabecera, sin ningún movimiento"}.`);
        if (Array.isArray(datos.avisos))
            lectura.avisos.push(...datos.avisos.map(String));
        // Los demás ficheros de movimientos: sus filas van a partir de FILA_OTRO × k, y cada uno lleva su efectivo.
        this.otros = (datos.otrosMovimientos ?? []).map((h) => h.fichero);
        if (this.otros.length || opciones.comoSecundario)
            lectura.avisos = lectura.avisos.map((a) => `${datos.movimientos.fichero}: ${a}`);
        (datos.otrosMovimientos ?? []).forEach((h, i) => {
            let l;
            try {
                l = leerMovimientos(h.filas, h.filaCabecera, h.formato, h.fechas);
                if (Array.isArray(h.avisos))
                    l.avisos.unshift(...h.avisos.map(String));
            }
            catch (e) {
                if (e instanceof ExtractoEfectivo)
                    throw new Error(`${h.fichero} ${e.message}`);
                throw e;
            }
            if (!l.movimientos.length)
                throw new Error(`${h.fichero}: ${h.filas.length ? "no tiene ningún movimiento válido" : "solo tiene la cabecera, sin ningún movimiento"}.`);
            const k = i + 1;
            lectura.movimientos.push(...l.movimientos.map((m) => ({ ...m, fila: m.fila + FILA_OTRO * k, hoja: k, saldoHoja: null })));
            lectura.avisos.push(...l.avisos.map((a) => `${h.fichero}: ${a}`));
        });
        const deCapturas = movimientosDeCapturas(datos.capturas ?? []);
        for (const m of deCapturas)
            this.origenDeFila.set(m.fila, m.origen);
        for (const k of datos.capturas ?? []) {
            if (Array.isArray(k.avisos))
                lectura.avisos.push(...k.avisos.map((a) => `Captura de ${k.cuenta} del ${k.fecha}: ${a}`));
            for (const p of k.posiciones) {
                this.deCaptura.set(p.isin, { tipo: p.tipo && { fondo: "fondo", etf: "ETF", etc: "ETC", accion: "acción" }[p.tipo], mercado: p.mercado });
                this.avisosCapturas.push(`${p.producto} (${p.isin}) viene de la captura de ${k.cuenta} del ${k.fecha}: su coste es su valor ese día (${p.valor_eur} €), no el coste fiscal real, así que la ganancia y la retención de una venta no son las fiscales.` +
                    (p.ganancia_previa_eur !== null ? ` La ganancia anterior a la captura, que no se cuenta aquí, era de ${Math.round(p.ganancia_previa_eur * 100) / 100} €.` : ""));
            }
        }
        // las del Excel van primero en un mismo día (las capturas son lo que había al acabar ese día)
        this.movs = [...lectura.movimientos, ...deCapturas].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : Number(!!a.origen) - Number(!!b.origen)));
        this.fichero = datos.movimientos?.fichero ?? "";
        this.cuenta = datos.cuenta;
        this.cat = cat;
        this.primera = this.movs[0]?.fecha ?? "";
        this.corte = this.movs[this.movs.length - 1]?.fecha ?? "";
        const r = repasar(this.movs);
        this.final = r.estado;
        this.avisosDatos = [...new Set([...lectura.avisos, ...r.avisos.map((a) => (opciones.comoSecundario ? `${this.fichero}: ${a}` : this.citarFilas(a))), ...this.traspasosEntreFicheros()])];
        this.bib = new Biblioteca(datos.documentos, datos.manifiesto);
        this.productosVistos = [...this.final.productos].map(([isin, nombre]) => ({ isin, nombre }));
    }
    /** Las capturas guardadas, tal como se cargaron. */
    capturas() {
        return this.datos.capturas ?? [];
    }
    /** Los nombres que valen para elegir una cuenta: el de cada captura y el de cada fichero de movimientos (sin carpeta, con extensión). */
    nombresDeCuenta() {
        return this.partes().map((p) => p.nombre);
    }
    partes() {
        const d = this.datos;
        const sinCarpeta = (f) => f.split(/[\\/]/).pop();
        const solo = { otrosMovimientos: [], capturas: [], documentos: [], manifiesto: undefined };
        return [
            ...(d.capturas ?? []).map((k) => ({ nombre: k.cuenta, fichero: false, datos: { ...d, ...solo, movimientos: undefined, cuenta: null, capturas: [k] } })),
            ...(d.movimientos ? [{ nombre: sinCarpeta(d.movimientos.fichero), fichero: true, datos: { ...d, ...solo } }] : []),
            ...(d.otrosMovimientos ?? []).map((h) => ({ nombre: sinCarpeta(h.fichero), fichero: true, secundario: true, datos: { ...d, ...solo, movimientos: h, cuenta: null } })),
        ];
    }
    /**
     * La misma cartera con solo una cuenta (una captura o un fichero de movimientos) y sin documentos.
     * Se busca por niveles y manda el primero con alguna coincidencia: el nombre tal cual; sin tildes ni mayúsculas; el de un fichero sin extensión; sin espacios ni signos.
     */
    soloCuenta(nombre) {
        const partes = this.partes();
        const sinExt = (f) => f.replace(/\.[^.]+$/, "");
        const junto = (x) => normalizar(x).replace(/ /g, "");
        const n = normalizar(nombre);
        const niveles = [
            (p) => p.nombre === nombre.trim(), // «Banco X» y «Banco-X» son dos cuentas
            (p) => normalizar(p.nombre) === n,
            (p) => p.fichero && normalizar(sinExt(p.nombre)) === n,
            (p) => junto(p.nombre) === junto(nombre) || (p.fichero && junto(sinExt(p.nombre)) === junto(nombre)),
        ];
        for (const nivel of niveles) {
            const ps = partes.filter(nivel);
            if (ps.length > 1)
                throw new Error(`«${nombre}» puede ser varias cuentas: ${ps.map((p) => p.nombre).join(", ")}. Usa el nombre exacto.`);
            if (ps.length === 1) {
                const c = new Cartera(ps[0].datos, this.cat, { comoSecundario: ps[0].secundario });
                c.nombreCuenta = ps[0].nombre;
                return c;
            }
        }
        throw new Error(`No hay ninguna cuenta «${nombre}». Las que hay: ${partes.map((p) => p.nombre).join(", ")}.`);
    }
    ficha(isin) {
        return this.cat[isin] ?? null;
    }
    /** Un dato de la hoja «Cuenta» por cualquiera de sus nombres («Titular», «Cliente»…), sin mirar mayúsculas ni tildes. */
    campo(...nombres) {
        const k = Object.keys(this.cuenta ?? {}).find((x) => nombres.some((n) => normalizar(x).includes(n)));
        return k ? this.cuenta[k] : null;
    }
    /** Tipo de producto: el del catálogo, la captura o la fuente de precios; si no, el que se deduce del nombre. */
    tipo(isin) {
        return this.ficha(isin)?.tipo ?? this.deCaptura.get(isin)?.tipo ?? this.deMercado.get(isin) ?? tipoPorNombre(this.final.productos.get(isin) ?? isin);
    }
    estado(fecha) {
        // después del corte también se repasa: un traspaso en curso se da por ido pasado el plazo
        return !fecha || fecha === this.corte ? this.final : repasar(this.movs, fecha).estado;
    }
    /** Documentos donde se busca por defecto: estrategia + informes de cartera coherentes. */
    documentosPorDefecto() {
        const coherentes = new Set(this.coherencias.filter((c) => c.veredicto === "coherente").map((c) => c.documento));
        return this.bib.info.filter((d) => d.clase === "estrategia" || coherentes.has(d.id)).map((d) => d.id);
    }
    /** Los traspasos se emparejan dentro de cada fichero: uno de un bróker a otro no se empareja, y se avisa. */
    traspasosEntreFicheros() {
        const ts = this.movs.filter((m) => !m.origen && (m.tipo === "Traspaso salida" || m.tipo === "Traspaso entrada"));
        const out = [];
        const cita = (m) => `fila ${this.filaReal(m.fila).fila} de ${this.filaReal(m.fila).fichero} (${m.fecha})`;
        for (const s of ts.filter((m) => m.tipo === "Traspaso salida")) {
            const e = ts.find((x) => x.tipo === "Traspaso entrada" &&
                (x.hoja ?? 0) !== (s.hoja ?? 0) &&
                Math.abs(diasEntre(s.fecha, x.fecha)) <= DIAS_TRASPASO &&
                (x.isin === s.isin || Math.abs(x.importe - s.importe) <= MARGEN_TRASPASO * s.importe));
            if (e)
                out.push(`La salida de traspaso (${cita(s)}) y la entrada (${cita(e)}) parecen el mismo traspaso entre dos brókers. Cada fichero se cuenta aparte: salen como una retirada y una aportación nueva, y el coste de lo traspasado es su valor de entrada, no el original.`);
        }
        return out;
    }
    avisoDocumento(id) {
        const c = this.coherencias.find((x) => x.documento === id);
        return c && c.veredicto !== "coherente" ? c.explicacion : null;
    }
    /** Fichero y fila real de una fila (las de los otros ficheros de movimientos van desplazadas). */
    filaReal(fila) {
        const k = Math.floor(fila / FILA_OTRO);
        return k && this.otros[k - 1] ? { fichero: this.otros[k - 1], fila: fila % FILA_OTRO } : { fichero: this.origenDeFila.get(fila) ?? this.fichero, fila };
    }
    /** En un aviso, «fila 10000004» pasa a «fila 4 de otro.csv». */
    citarFilas(t) {
        return this.otros.length ? t.replace(/\b\d{8,}\b/g, (n) => {
            const r = this.filaReal(Number(n));
            return `${r.fila} de ${r.fichero}`;
        }) : t;
    }
    fuenteExcel(filas) {
        return filas ? { fichero: this.fichero, filas } : { fichero: this.fichero };
    }
    avisoPrecios(e, a) {
        const ps = posiciones(e);
        if (!ps.length)
            return [];
        const fechas = ps.map((p) => p.fechaPrecio).filter((f) => !!f).sort();
        const out = [];
        if (fechas.length) {
            const cuando = fechas[0] === fechas[fechas.length - 1] ? `del ${fmt(fechas[0])}` : `entre el ${fmt(fechas[0])} y el ${fmt(fechas[fechas.length - 1])}`;
            out.push(`${SIN_CIERRES} cada producto se valora con el precio de su última operación (${cuando}), no con su cierre de mercado. Dilo al dar valores.${e.hasta && e.hasta < this.corte ? "" : " Para lo que vale hoy, get_positions con la fecha de hoy; si dices cuánto ha cambiado desde la fecha de los datos, da a_fecha_de_los_datos.cambio_hasta_el_final_eur de get_value_history, no restes tú."}`);
        }
        for (const p of ps) {
            if (p.fechaPrecio) {
                const n = diasEntre(p.fechaPrecio, a);
                if (n > 30)
                    out.push(`El precio de ${p.producto} es de hace ${n} días respecto al ${fmt(a)} (${fmt(p.fechaPrecio)}).`);
            }
            else
                out.push(`${p.producto} no tiene ningún precio en los movimientos: no se puede valorar.`);
        }
        return out;
    }
}
const SIN_CIERRES = "Sin precios de mercado:";
export function res(datos, fuentes, a_fecha, avisos = []) {
    return { datos, fuentes: [...new Map(fuentes.map((f) => [JSON.stringify(f), f])).values()], a_fecha, avisos: [...new Set(avisos)] };
}
export const fecha = z
    .string()
    .describe("Fecha en formato aaaa-mm-dd (también vale dd/mm/aaaa)")
    .transform((s, ctx) => {
    const f = aFecha(s);
    if (!f) {
        ctx.addIssue({ code: "custom", message: `Fecha no válida: «${s}». Usa aaaa-mm-dd.` });
        return z.NEVER;
    }
    return f;
});
/** Aviso si el periodo pedido pasa de la fecha de los datos (o empieza antes): lo que no sale no es 0, es que no se sabe. */
function finDeDatos(c, desde, hasta) {
    const out = [];
    if ((hasta && hasta > c.corte) || (desde && desde > c.corte))
        out.push(`Los datos llegan hasta el ${fmt(c.corte)}; no se conocen movimientos posteriores: lo que no aparece después de esa fecha no es 0, es que no se sabe.`);
    if ((desde && desde < c.primera) || (hasta && hasta < c.primera))
        out.push(`Los datos empiezan el ${fmt(c.primera)}; no se conocen movimientos anteriores.`);
    return out;
}
function resolver(c, texto) {
    const candidatos = [...c.final.productos].map(([isin, nombre]) => {
        const f = c.ficha(isin);
        const abierta = c.final.lotes.has(isin);
        const tipo = c.tipo(isin);
        const { puntuacion, no_coincide, otra_marca, solo_marca, encaja } = parecido(texto, isin, nombre, f, tipo);
        return { isin, nombre, abierta, puntuacion: Math.round(puntuacion * 100) / 100, tipo, clase: f?.clase ?? null, ...(encaja ? { encaja } : {}), no_coincide, otra_marca, solo_marca };
    });
    // a igual puntuación, primero lo que sigue en la cartera
    return candidatos.sort((a, b) => b.puntuacion - a.puntuacion || +b.abierta - +a.abierta);
}
/** Por qué una búsqueda en los informes no da nada: no hay informes del banco, el único es de otro cliente, o lo dice otro documento. */
function avisoSinPasajes(c, consulta, documento) {
    if (!c.bib.info.length)
        return "No hay ningún informe PDF cargado. Si el cliente quiere saber qué dice su banco, pídele los PDF.";
    if (documento && c.bib.doc(documento)?.sin_texto)
        return `«${documento}» no tiene texto (parece escaneado): no se puede leer, no es que no lo diga.`;
    if (documento) {
        const otros = c.bib.buscar(consulta, { documentos: c.documentosPorDefecto(), max: 3 });
        if (otros.length)
            return `«${documento}» no dice nada sobre «${consulta}», pero otros informes sí: ${otros.map((p) => `${p.documento}, p. ${p.pagina}`).join("; ")}. Busca sin documento para verlos.`;
    }
    else if (!c.documentosPorDefecto().length) {
        const ajenos = c.coherencias.filter((x) => x.veredicto === "de_otro_cliente").map((x) => `«${x.documento}»`);
        return ajenos.length === c.bib.info.length
            ? `El único informe cargado (${ajenos.join(", ")}) es de otro cliente y no se usa. No hay informes de estrategia del banco: pídeselos al cliente.`
            : `No hay informes de estrategia del banco cargados (solo ${c.bib.info.map((d) => `«${d.id}»`).join(", ")}). Pídeselos al cliente.`;
    }
    return `Los informes no dicen nada sobre «${consulta}». Dilo así; no lo completes con conocimiento propio.`;
}
/** Los informes hablan de citas «próximas» desde su fecha: si ya ha pasado tiempo, se avisa. */
function avisoAntiguedad(c, pasajes, hoy = new Date().toISOString().slice(0, 10)) {
    const fechas = [...new Set(pasajes.filter((p) => /pr[oó]xim|esta semana|mañana|\bhoy\b/i.test(p.texto)).map((p) => c.bib.doc(p.documento)?.fecha).filter((f) => !!f))].sort();
    const dias = fechas.length ? diasEntre(fechas[0], hoy) : 0;
    return dias > 7
        ? [`Estos informes son del ${fechas.map(fmt).join(", ")} (hace ${dias} días): lo que llaman «próximo», «esta semana» u «hoy» es respecto a esa fecha y puede haber pasado ya. Dilo al citarlo.`]
        : [];
}
/** ISIN de un producto que el cliente ha tenido, a partir de su ISIN o de cómo lo nombra. */
export function idProducto(c, texto) {
    const t = texto.trim().toUpperCase();
    if (c.final.productos.has(t))
        return t;
    const cands = resolver(c, texto).filter((x) => x.puntuacion >= 0.5);
    if (!cands.length)
        throw new Error(`«${texto}» no es ningún producto que haya tenido esta cartera. Si es otro producto, pasa su ISIN: get_price_history da el precio de cualquier ISIN.`);
    if (cands[0].no_coincide.length)
        throw new Error(`«${texto}» no coincide del todo con ${cands[0].nombre} (no tiene «${cands[0].no_coincide.join(" ")}»): puede ser otro producto. Si es ese, pasa su ISIN (${cands[0].isin}).`);
    const empatados = cands.filter((x) => x.puntuacion === cands[0].puntuacion);
    if (empatados.length > 1) {
        throw new Error(`«${texto}» puede ser varios productos: ${empatados.map((x) => `${x.nombre} (${x.isin}${x.abierta ? "" : ", ya cerrado"})`).join("; ")}. Pregunta al cliente cuál, o pasa el ISIN.`);
    }
    return cands[0].isin;
}
const reglaCache = new WeakMap();
const mismaRecompra = (a, b) => !!b &&
    Math.abs(a.no_computable - b.no_computable) < 0.005 &&
    a.integraciones.length === b.integraciones.length &&
    a.integraciones.every((x, k) => x.fecha === b.integraciones[k].fecha && x.filaOrigen === b.integraciones[k].filaOrigen && Math.abs(x.participaciones - b.integraciones[k].participaciones) < 1e-9);
function regla(c) {
    const cot = (isin) => esCotizado(c.tipo(isin));
    const clave = [...new Set(c.final.ventas.map((v) => v.isin))].map((i) => `${i}:${cot(i)}`).join();
    const x = reglaCache.get(c);
    if (x?.clave === clave)
        return x;
    // cada producto se asigna aparte: con un tipo supuesto en los que no lo tienen, los demás salen igual
    const si = (cotiza) => asignarRecompras(c.final.ventas, c.final.lotes, (i) => cot(i) ?? cotiza);
    const [si_cotiza, si_es_fondo] = [si(true), si(false)];
    const iguales = new Set(c.final.ventas.filter((v) => cot(v.isin) === null).map((v) => v.isin));
    for (const [v, a] of si_cotiza)
        if (!mismaRecompra(a, si_es_fondo.get(v)))
            iguales.delete(v.isin);
    const r = new Map([...si_cotiza].filter(([v]) => cot(v.isin) !== null || iguales.has(v.isin)));
    const y = { clave, r, si_cotiza, si_es_fondo, iguales };
    reglaCache.set(c, y);
    return y;
}
const recomprasDe = (c) => regla(c).r;
/**
 * Productos sin tipo conocido en los que el tipo importa para la regla de recompra: con los datos da distinto, o el año
 * después de la venta pasa de la fecha de los datos. Un ISIN no válido no se puede buscar.
 */
export function tiposQueFaltan(c) {
    const { iguales } = regla(c);
    const ventas = c.final.ventas.filter((v) => v.ganancia < 0 && esCotizado(c.tipo(v.isin)) === null && (!iguales.has(v.isin) || ventanaRecompra(v.fecha, false).hasta > c.corte));
    return [...new Set(ventas.map((v) => v.isin))].filter((i) => !/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(i) || isinValido(i));
}
const qTxt = (x) => String(q6(x)).replace(".", ",");
/** Parte de la pérdida de una venta de los datos que no computa por recompra y cuándo se integra (art. 33.5 f y g LIRPF). */
function recompraHecha(c, v) {
    const nada = { no_computable: 0, nota: null };
    if (v.ganancia >= 0)
        return nada;
    const cot = esCotizado(c.tipo(v.isin));
    const g = regla(c);
    const [w2, w12] = [ventanaRecompra(v.fecha, true), ventanaRecompra(v.fecha, false)];
    // las compras después de los datos también cuentan, si queda pérdida que computa
    const despues = (noComputable) => {
        if (noComputable <= v.ganancia + 0.005)
            return null;
        if (cot !== null) {
            const w = cot ? w2 : w12;
            return w.hasta > c.corte ? `si compró participaciones del mismo producto hasta el ${fmt(w.hasta)} (${w.plazo} antes o después, art. 33.5.${cot ? "f" : "g"} LIRPF; los datos llegan hasta el ${fmt(c.corte)}), esa parte de la pérdida tampoco computa.` : null;
        }
        if (w12.hasta <= c.corte)
            return null;
        const hasta = w2.hasta > c.corte ? `hasta el ${fmt(w2.hasta)} si cotiza (2 meses, art. 33.5.f LIRPF) o hasta el ${fmt(w12.hasta)} si es un fondo (1 año, art. 33.5.g)` : `hasta el ${fmt(w12.hasta)}, si es un fondo (1 año, art. 33.5.g LIRPF)`;
        return `si compró participaciones del mismo producto después del ${fmt(c.corte)}, donde acaban los datos, ${hasta}, esa parte de la pérdida tampoco computa.`;
    };
    if (cot === null && !g.iguales.has(v.isin)) {
        // sin tipo y con los datos da distinto: la pérdida computa entera; se dice con las dos cifras
        const [a, b] = [g.si_cotiza.get(v)?.no_computable ?? 0, g.si_es_fondo.get(v)?.no_computable ?? 0];
        const parte = (x, w) => {
            const plazo = w === w2 ? "los 2 meses" : "el año";
            return x > -0.005 ? `con los datos computa entera (no hay recompras en ${plazo} antes${w.hasta > c.corte ? ` ni después hasta el ${fmt(c.corte)}, donde acaban` : " o después"})` : `no computarían ${fmtEur(-x)} € (hay recompras en ${plazo} antes o después)`;
        };
        const d = despues(Math.max(a, b));
        return {
            ...nada,
            segun_el_tipo: { si_cotiza_eur: eur(a), si_es_fondo_eur: eur(b) },
            nota: `${v.producto}: no se sabe si cotiza (ETF, acción) o es un fondo, y eso cambia la regla de recompra de valores homogéneos (art. 33.5 f y g LIRPF): de la pérdida del ${fmt(v.fecha)}, si cotiza, ${parte(a, w2)}; si es un fondo, ${parte(b, w12)}. Aquí se cuenta entera, también en fiscal_por_anio; según lo que sea, la base y la cuota cambian: no las recalcules tú.${d ? ` Además, ${d}` : ""} Pregunta al cliente qué es y da la cifra de perdida_no_computable_segun_el_tipo que toque.`,
        };
    }
    const r = g.r.get(v);
    if (!r)
        return nada;
    const ley = `${r.ventana.plazo} antes o después, art. 33.5.${cot ? "f" : "g"} LIRPF`;
    // sin tipo, pero con los datos da lo mismo con las dos reglas
    const entre = cot === null
        ? `compradas entre el ${fmt(r.ventana.desde)} y el ${fmt(r.ventana.hasta)} (2 meses antes o después; no se sabe si cotiza o es un fondo, pero con el año de los fondos sale lo mismo, art. 33.5 f y g LIRPF)`
        : `compradas entre el ${fmt(r.ventana.desde)} y el ${fmt(r.ventana.hasta)} (${ley})`;
    const partes = [];
    const grupos = new Map();
    for (const i of r.integraciones) {
        const g = grupos.get(i.fecha) ?? grupos.set(i.fecha, { q: 0, imp: 0 }).get(i.fecha);
        g.q += i.participaciones;
        g.imp += i.importe;
    }
    const enCartera = grupos.get(null);
    if (enCartera)
        partes.push(`${fmtEur(-enCartera.imp)} € de la pérdida del ${fmt(v.fecha)} no computan en la renta: hay ${qTxt(enCartera.q)} participaciones del mismo producto ${entre} que siguen en cartera; esa pérdida se integrará cuando se vendan.`);
    for (const [f, g] of grupos)
        if (f !== null)
            partes.push(`${fmtEur(-g.imp)} € de la pérdida del ${fmt(v.fecha)} no computan ${f.slice(0, 4) === v.fecha.slice(0, 4) ? "en esa venta" : `en ${v.fecha.slice(0, 4)}`}: hay ${qTxt(g.q)} participaciones del mismo producto ${entre}, vendidas el ${fmt(f)}; esa pérdida se integra en ${f.slice(0, 4)}.`);
    const d = despues(r.no_computable);
    if (d)
        partes.push(partes.length ? d[0].toUpperCase() + d.slice(1) : d);
    return { no_computable: r.no_computable, nota: partes.length ? `${v.producto}: ${partes.join(" ")}` : null };
}
/** Pérdida simulada que no computa por recompra (la venta aún no se ha hecho: las compras futuras también cuentan). */
function recompraSimulada(c, v, quedan) {
    if (v.ganancia >= 0)
        return { no_computable: 0, nota: null };
    const cot = esCotizado(c.tipo(v.isin));
    if (cot === null)
        return { no_computable: 0, nota: `${v.producto}: no se sabe si cotiza (ETF, acción) o es un fondo, así que no se ha aplicado la regla de recompra de valores homogéneos (art. 33.5 f y g LIRPF).` };
    const r = perdidaNoComputable(v.ganancia, v.participaciones, v.fecha, cot, quedan);
    const ley = `${r.ventana.plazo} antes o después, art. 33.5.${cot ? "f" : "g"} LIRPF`;
    const partes = [];
    if (r.no_computable < 0)
        partes.push(`${v.producto}: ${fmtEur(-r.no_computable)} € de la pérdida no computan en la renta: hay ${qTxt(r.homogeneas)} participaciones del mismo producto compradas entre el ${fmt(r.ventana.desde)} y el ${fmt(r.ventana.hasta)} (${ley}) que siguen en cartera; esa pérdida se integrará cuando se vendan.`);
    if (r.no_computable > v.ganancia + 0.005)
        partes.push(`${partes.length ? "Si" : `${v.producto}: si`} compra participaciones del mismo producto hasta el ${fmt(r.ventana.hasta)} (${ley}), esa parte de la pérdida tampoco computará.`);
    return { no_computable: r.no_computable, nota: partes.join(" ") || null };
}
const fmtEur = (x) => eur(x).toFixed(2).replace(".", ",");
/** Años con rentas del ahorro en los datos: ventas, dividendos o retenciones. */
function añosFiscales(c) {
    return [...new Set([...c.final.ventas.map((v) => v.fecha), ...c.movs.filter((m) => m.tipo === "Dividendo" || m.tipo === "Retención").map((m) => m.fecha)].map((f) => f.slice(0, 4)))].sort();
}
/** Lo realizado en un año: ventas, pérdidas por recompra (las que no computan y las que se integran), dividendos y retenciones. */
function rentasDelAño(c, año) {
    const ventas = c.final.ventas.filter((v) => v.fecha.startsWith(año) && v.fecha <= c.corte);
    const rec = recomprasDe(c);
    const nc = ventas.reduce((s, v) => s + (rec.get(v)?.no_computable ?? 0), 0);
    let integradas = 0;
    for (const r of rec.values())
        for (const i of r.integraciones)
            if (i.fecha?.startsWith(año))
                integradas += i.importe;
    const g = ventas.reduce((s, v) => s + v.ganancia, 0);
    const enAño = c.movs.filter((m) => m.divisa === "EUR" && m.fecha.startsWith(año));
    const divs = enAño.filter((m) => m.tipo === "Dividendo");
    // retenciones: las de ventas y dividendos y las que vienen en fila aparte (tipo «Retención», como en Degiro)
    const ret = ventas.reduce((s, v) => s + v.retencion, 0) + divs.reduce((s, m) => s + m.retencion, 0) + enAño.filter((m) => m.tipo === "Retención").reduce((s, m) => s + m.importe, 0);
    return { g, nc, integradas, dividendos: divs.reduce((s, m) => s + m.importe, 0), ret };
}
/**
 * Base, cuota orientativa y retenciones de un año, con lo realizado en los datos (y, si se da, una venta simulada),
 * compensando los saldos negativos de los años anteriores de los datos (art. 49 LIRPF).
 */
function fiscalDelAño(c, año, simulada) {
    const años = [...new Set([...añosFiscales(c).filter((a) => a < año), año])].sort();
    const filas = años.map((a) => {
        const r = rentasDelAño(c, a);
        const sim = a === año && simulada ? simulada.ganancia - simulada.no_computable + simulada.integrada : 0;
        return { anio: Number(a), gp: r.g - r.nc + r.integradas + sim, rcm: r.dividendos, r };
    });
    const k = compensarAños(filas).at(-1);
    const { r, gp, rcm } = filas.at(-1);
    const notas = [];
    const clase = (t) => (t === "gp" ? "pérdidas patrimoniales" : "rendimientos negativos");
    if (k.compensado_en_el_año > 0.005)
        notas.push(`En ${año}, ${fmtEur(k.compensado_en_el_año)} € de ${gp < 0 ? "pérdidas patrimoniales se compensan con los dividendos" : "rendimientos negativos se compensan con las ganancias"} del año (hasta el 25 %, art. 49 LIRPF).`);
    for (const p of k.compensado)
        notas.push(`En ${año} se compensan ${fmtEur(p.compensado)} € de ${clase(p.tipo)} de ${p.anio} que quedaban pendientes (art. 49 LIRPF).`);
    for (const p of k.caducadas)
        notas.push(`De ${p.anio} quedaron ${fmtEur(-p.importe)} € de ${clase(p.tipo)} sin compensar: el plazo de 4 años acabó en ${p.anio + 4}.`);
    // cada nota dice a qué momento se refiere: el final de un año pasado, la fecha de los datos o la venta simulada
    const cuando = simulada ? "Con esta venta quedarían" : año < c.corte.slice(0, 4) ? `Al acabar ${año} quedaban` : `Con los datos hasta el ${fmt(c.corte)} quedan`;
    for (const p of k.pendientes)
        notas.push(`${cuando} ${fmtEur(-p.importe)} € de ${clase(p.tipo)} de ${p.anio} por compensar hasta ${p.anio + 4} (art. 49 LIRPF).`);
    // lo que está en otra divisa sin tipo de cambio no entra en la cuenta
    const fuera = c.movs.filter((m) => m.divisa !== "EUR" && m.fecha.startsWith(año) && m.fecha <= c.corte && (m.tipo === "Dividendo" || m.tipo === "Venta" || m.tipo === "Retención"));
    if (fuera.length)
        notas.push(`En ${año} no entran en la base ni en las retenciones: ${fuera.map((m) => `${m.tipo.toLowerCase()} de ${m.importe} ${m.divisa}${m.retencion ? ` (retención ${m.retencion} ${m.divisa})` : ""} del ${fmt(m.fecha)} (fila ${m.fila})`).join("; ")}, en otra divisa sin tipo de cambio. La cuota real será otra; para incluirlos, el fichero necesita el tipo de cambio o el importe en euros.`);
    if (`${año}-12-31` > c.corte)
        notas.push(`Los datos llegan hasta el ${fmt(c.corte)}; no se conocen movimientos posteriores: si en ${año} hay más ventas o dividendos, la cuota cambia.`);
    const cuota = eur(cuotaAhorro(k.base));
    const ret = eur(r.ret + (simulada?.retencion ?? 0));
    return {
        anio: Number(año),
        ventas_ganancia_neta_eur: eur(r.g),
        ventas_perdida_no_computable_eur: eur(r.nc),
        ...(Math.abs(r.integradas) > 0.005 ? { perdidas_de_recompra_que_se_integran_eur: eur(r.integradas) } : {}),
        ...(simulada ? { venta_simulada_ganancia_computable_eur: eur(simulada.ganancia - simulada.no_computable + simulada.integrada) } : {}),
        ganancias_computables_eur: eur(gp),
        dividendos_eur: eur(rcm),
        ...(k.compensado_en_el_año > 0.005 ? { compensado_entre_ganancias_y_dividendos_eur: eur(k.compensado_en_el_año) } : {}),
        ...(k.compensado.length ? { compensado_de_anios_anteriores: k.compensado.map((p) => ({ anio: p.anio, de: clase(p.tipo), importe_eur: eur(p.compensado) })) } : {}),
        base_del_ahorro_eur: eur(k.base),
        cuota_irpf_orientativa_eur: cuota,
        retenciones_eur: ret,
        diferencia_a_pagar_en_la_renta_eur: eur(cuota - ret),
        ...(k.pendientes.length ? { pendiente_de_compensar: k.pendientes.map((p) => ({ anio: p.anio, de: clase(p.tipo), importe_eur: eur(p.importe), hasta_anio: p.anio + 4 })) } : {}),
        ...(k.caducadas.length ? { caducado_sin_compensar: k.caducadas.map((p) => ({ anio: p.anio, de: clase(p.tipo), importe_eur: eur(p.importe), plazo_hasta_anio: p.anio + 4 })) } : {}),
        ...(fuera.length ? { fuera_del_calculo_por_divisa: fuera.map((m) => ({ fila: m.fila, fecha: m.fecha, tipo: m.tipo, importe: m.importe, retencion: m.retencion, divisa: m.divisa })) } : {}),
        notas,
    };
}
function simularVenta(c, p, q, px, fiscal, fechaVenta) {
    const avisos = [];
    const precio = px.precio;
    const tipo = (c.tipo(p.isin) ?? "").toLowerCase();
    if (px.origen === "indicado")
        avisos.push(`Estimación con el precio que se ha indicado (${precio}), no con una cotización real.`);
    else if (px.origen === "mercado")
        avisos.push(`Valorado al último cierre de mercado (${precio} € del ${fmt(px.fecha)}, de ${px.fuente}${px.oficial ? ", fuente oficial" : ""}); ${tipo.startsWith("fondo") ? "un fondo se vende al valor liquidativo del día de la orden, que aún no se conoce" : "con el precio real del momento de la venta la cifra cambiará"}.`);
    else {
        avisos.push(`Sin precio de mercado: estimación con el precio de su última operación (${precio} del ${fmt(px.fecha)}); con el precio real del día de la venta la cifra cambiará.`);
        const antiguedad = diasEntre(px.fecha, fechaVenta);
        if (antiguedad > 30)
            avisos.push(`Ese precio es de hace ${antiguedad} días respecto al ${fmt(fechaVenta)}: la estimación puede estar lejos de la realidad.`);
    }
    // FIFO sobre una copia de los lotes
    const lotes = [...p.lotes].sort((a, b) => (a.fechaCompra < b.fechaCompra ? -1 : a.fechaCompra > b.fechaCompra ? 1 : a.filaOrigen - b.filaOrigen));
    const salen = [];
    const quedan = [];
    let quedanPorVender = q;
    let coste = 0;
    const vendidas = new Map();
    for (const l of lotes) {
        const t = Math.min(Math.max(quedanPorVender, 0), l.participaciones);
        if (l.participaciones - t > EPS)
            quedan.push({ fechaCompra: l.fechaCompra, participaciones: l.participaciones - t });
        if (t <= EPS)
            continue;
        const cl = (l.coste * t) / l.participaciones;
        salen.push({ fecha_compra: l.fechaCompra, participaciones: q6(t), coste_eur: eur(cl), heredado_de_traspaso: l.filaTraspaso !== undefined });
        coste += cl;
        quedanPorVender -= t;
        vendidas.set(l.filaOrigen, (vendidas.get(l.filaOrigen) ?? 0) + t);
    }
    // pérdidas de ventas anteriores que no computaron por recompra: se integran al vender esas homogéneas
    let integrada = 0;
    for (const [v, r] of recomprasDe(c))
        for (const i of r.integraciones) {
            const t = v.isin === p.isin && i.fecha === null ? Math.min(vendidas.get(i.filaOrigen) ?? 0, i.participaciones) : 0;
            if (t <= EPS)
                continue;
            vendidas.set(i.filaOrigen, vendidas.get(i.filaOrigen) - t);
            integrada += (i.importe * t) / i.participaciones;
        }
    if (integrada < -0.005)
        avisos.push(`Al vender se integrarían ${fmtEur(-integrada)} € de pérdidas de ventas anteriores que no computaron por recompra de valores homogéneos (art. 33.5 LIRPF): restan en la renta de ${fechaVenta.slice(0, 4)} (ver irpf_orientativo).`);
    const importe = eur(q * precio);
    // comisión: la de la última operación de este producto en el Excel
    const ultima = [...c.movs].reverse().find((m) => m.isin === p.isin && m.divisa === "EUR" && (m.tipo === "Compra" || m.tipo === "Venta"));
    const comision = ultima?.comision ?? 0;
    if (comision)
        avisos.push(`Comisión estimada de ${eur(comision)} €, la de su última operación con este producto; la real depende de las tarifas de la cuenta.`);
    const ganancia = importe - comision - coste;
    let tasa = null;
    if (tipo.startsWith("fondo")) {
        const t = retencionFondos(fiscal);
        tasa = t ?? 0.19;
        if (t === null)
            avisos.push("La cuenta no dice el porcentaje de retención de los fondos; se usa el 19 % general.");
    }
    else if (esCotizado(tipo)) {
        tasa = 0;
        if (ganancia > 0)
            avisos.push("En ETF, ETC y acciones no hay retención al vender, pero la ganancia tributa igual en la renta (ver irpf_orientativo).");
    }
    else {
        avisos.push("No se sabe si es un fondo (retiene al vender) o cotiza (ETF, ETC o acción: no retiene, pero tributa): las dos cifras van en si_no_se_sabe_el_tipo. Pregúntale al cliente qué es y da la que toque; no lo calcules tú.");
    }
    const retencion = tasa === null ? null : Math.max(0, ganancia) * tasa;
    const tasaFondo = retencionFondos(fiscal) ?? 0.19;
    const hipotesis = (t) => ({ retencion_pct: pct(t), retencion_estimada_eur: eur(Math.max(0, ganancia) * t), efectivo_que_recibiria_eur: eur(importe - comision - Math.max(0, ganancia) * t) });
    const rc = recompraSimulada(c, { ...p, fecha: fechaVenta, participaciones: q, ganancia }, quedan);
    if (rc.nota)
        avisos.push(rc.nota);
    return {
        avisos,
        noComputable: rc.no_computable,
        integrada,
        datos: {
            isin: p.isin,
            producto: p.producto,
            tipo: c.tipo(p.isin) ?? "sin clasificar",
            participaciones_vendidas: q6(q),
            participaciones_que_quedarian: q6(p.participaciones - q),
            precio,
            precio_supuesto: px.origen === "indicado",
            fecha_precio: px.fecha,
            precio_de: px.origen === "indicado" ? "indicado" : px.origen === "mercado" ? `cierre de mercado (${px.fuente}${px.oficial ? ", oficial" : ""})` : "última operación del Excel (sin precio de mercado)",
            importe_bruto_eur: eur(importe),
            comision_eur: eur(comision),
            coste_fifo_eur: eur(coste),
            ganancia_estimada_eur: eur(ganancia),
            perdida_no_computable_estimada_eur: eur(rc.no_computable),
            ...(integrada < -0.005 ? { perdida_de_recompra_que_se_integraria_eur: eur(integrada) } : {}),
            retencion_pct: tasa === null ? null : pct(tasa),
            retencion_estimada_eur: retencion === null ? null : eur(retencion),
            efectivo_que_recibiria_eur: retencion === null ? null : eur(importe - comision - retencion),
            ...(tasa === null ? { si_no_se_sabe_el_tipo: { si_es_fondo: hipotesis(tasaFondo), si_cotiza: hipotesis(0) } } : {}),
            lotes_que_salen: salen,
            regla_fiscal_de_la_cuenta: fiscal || null,
        },
    };
}
/** De dónde sale el precio de una posición: cierre de mercado o última operación del Excel. */
function origenPrecio(c, e, isin, f, m) {
    const pm = m?.precio(isin, f);
    if (pm)
        return { precio_de: "mercado", fuente: pm.fuente, precio_oficial: pm.oficial };
    const fila = e.precios.get(isin)?.fila;
    return { precio_de: "ultima_operacion", fuente: fila ? `${c.filaReal(fila).fichero}, fila ${c.filaReal(fila).fila}` : c.fichero || null };
}
/** Avisos de precio con mercado: solo de lo que no tiene cierre y va con el de su última operación. */
function avisoMercado(c, e, f, m, dondeVer = "fecha_precio y fuente en cada posición") {
    const sin = posiciones(e).filter((p) => !m.precio(p.isin, f));
    const con = posiciones(e).length - sin.length;
    const out = [];
    if (con)
        out.push(`Valorado con el cierre de mercado de cada producto en el ${fmt(f)} o el último anterior (${dondeVer}). Di la fecha y la fuente, y si es oficial.`);
    if (sin.length) {
        out.push(`Sin precio de mercado para ${sin.map((p) => p.producto).join(", ")}: se valora con el precio de su última operación (precio_de: ultima_operacion). Dilo al dar su valor.`);
        out.push(...c.avisoPrecios({ ...e, lotes: new Map([...e.lotes].filter(([isin]) => sin.some((p) => p.isin === isin))) }, f).filter((x) => !x.startsWith(SIN_CIERRES)));
    }
    return out;
}
/** Avisos de con qué precios está valorado el estado `e` en `f`: cierres de mercado si los hay, si no la última operación. */
export function avisosValor(c, e, f, m, dondeVer = "el precio de cada producto, en get_positions con esa fecha") {
    return m ? avisoMercado(c, e, f, m, dondeVer) : c.avisoPrecios(e, f);
}
/** Fin del periodo de get_performance: sin mercado, hasta la fecha de los datos; con mercado, hasta el último cierre. */
export function finPeriodo(c, desde, hasta, topeMercado) {
    const avisos = [];
    const tope = topeMercado && topeMercado > c.corte ? topeMercado : c.corte;
    if (desde && hasta && desde > hasta)
        throw new Error(`La fecha inicial (${fmt(desde)}) es posterior a la final (${fmt(hasta)}).`);
    if (!topeMercado && desde && desde > c.corte)
        throw new Error(`Los datos llegan hasta el ${fmt(c.corte)} y aquí no hay precios de mercado: no se puede calcular un periodo que empieza el ${fmt(desde)}. Para la evolución desde esa fecha, get_value_history.`);
    let h = hasta ?? (desde && desde > c.corte ? tope : c.corte);
    if (h > tope) {
        avisos.push(topeMercado ? `No hay cierres de mercado posteriores al ${fmt(tope)}: se calcula hasta esa fecha.` : `Los datos llegan hasta el ${fmt(c.corte)}; se calcula hasta esa fecha.`);
        h = tope;
    }
    if (desde && desde > h)
        throw new Error(`No hay movimientos ni cierres de mercado desde el ${fmt(desde)}: los últimos son del ${fmt(h)}.`);
    if (h > c.corte)
        avisos.push(`Los movimientos llegan hasta el ${fmt(c.corte)}: no se conocen compras, ventas ni aportaciones posteriores. Desde ese día se supone que la cartera no cambió y se valora con los cierres de mercado hasta el ${fmt(h)}.`);
    return { h, avisos };
}
function filaPosicion(p, total, c, e, m, f) {
    const heredados = p.lotes.filter((l) => l.filaTraspaso !== undefined);
    const ventas = e.ventas.filter((v) => v.isin === p.isin);
    const dividendos = c.movs
        .filter((m) => m.tipo === "Dividendo" && m.isin === p.isin && m.divisa === "EUR" && (!e.hasta || m.fecha <= e.hasta))
        .reduce((s, m) => s + m.importe, 0);
    return {
        isin: p.isin,
        producto: p.producto,
        tipo: c.tipo(p.isin) ?? "sin clasificar",
        participaciones: q6(p.participaciones),
        coste_fifo_eur: eur(p.coste),
        coste_medio_por_participacion_eur: p.participaciones > EPS ? Math.round((p.coste / p.participaciones) * 10000) / 10000 : null,
        precio: p.precio,
        fecha_precio: p.fechaPrecio,
        ...(p.precio === null ? {} : origenPrecio(c, e, p.isin, f ?? e.hasta ?? c.corte, m)),
        valor_eur: p.valor === null ? null : eur(p.valor),
        // de las cifras ya redondeadas, para que cuadre con lo que se ve (2419,87 − 2419,87 = 0, no −0,01)
        plusvalia_latente_eur: p.valor === null ? null : eur(eur(p.valor) - eur(p.coste)),
        plusvalia_latente_pct: p.plusvalia === null || p.coste <= 0 ? null : pct(p.plusvalia / p.coste),
        peso_pct: p.valor === null || total <= 0 ? null : pct(p.valor / total),
        compra_mas_antigua: p.lotes.reduce((m, l) => (l.fechaCompra < m ? l.fechaCompra : m), p.lotes[0]?.fechaCompra ?? ""),
        coste_heredado_de_traspasos_eur: heredados.length ? eur(heredados.reduce((s, l) => s + l.coste, 0)) : 0,
        ganancia_realizada_en_ventas_previas_eur: ventas.length ? eur(ventas.reduce((s, v) => s + v.ganancia, 0)) : 0,
        dividendos_cobrados_eur: eur(dividendos),
        ganancia_total_en_este_producto_eur: p.plusvalia === null ? null : eur(p.plusvalia + ventas.reduce((s, v) => s + v.ganancia, 0) + dividendos),
    };
}
export const HERRAMIENTAS = [
    {
        nombre: "get_overview",
        titulo: "Resumen de la cartera y de los datos",
        descripcion: "Llámala primero. Devuelve el titular y su perfil (si el Excel lo trae), las reglas de la cuenta (comisiones, fiscalidad, precios), las fechas de los datos, los productos (abiertos y cerrados), los totales desde el inicio (aportado, retirado, aportado neto, comisiones, retenciones, ganancia realizada), los documentos cargados con su tipo y fecha, y los avisos de coherencia (por ejemplo, un informe PDF que es de otro cliente). " +
            REGLAS,
        esquema: {},
        ejecutar: (c, _a, m) => {
            const documentos = c.bib.info.map((d) => ({
                id: d.id,
                tipo: d.sin_texto ? "PDF sin texto (escaneado): no se puede leer" : { estrategia: "informe de estrategia del banco", informe_cartera: "informe de cartera", cliente: "documento del cliente (certificado, extracto, ficha de un fondo…)", otro: "PDF que no parece del banco" }[d.clase],
                titulo: d.titulo,
                fecha: d.fecha,
                paginas: d.paginas,
                coherencia: c.coherencias.find((x) => x.documento === d.id)?.veredicto ?? null,
            }));
            if (!c.movs.length)
                return res({ movimientos: 0, documentos, que_hacer: SIN_DATOS }, c.bib.info.map((d) => ({ fichero: d.fichero, documento: d.id })), null, c.bib.avisos);
            const e = aMercado(c.final, c.corte, m);
            const pat = patrimonio(e);
            return res({
                titular: c.campo("titular", "cliente"),
                cuenta: c.cuenta ?? "El Excel no trae hoja de datos de la cuenta.",
                primer_movimiento: c.primera,
                fecha_corte: c.corte,
                movimientos: c.movs.length,
                ...(c.otros.length ? { ficheros_de_movimientos: [c.fichero, ...c.otros] } : {}),
                nombres_de_cuenta: c.nombresDeCuenta(),
                patrimonio_a_fecha_corte_eur: eur(pat.total),
                totales_desde_el_inicio: {
                    aportaciones_eur: eur(c.final.aportaciones),
                    de_ellas_no_en_efectivo_eur: eur(c.final.aportacionesEspecie.reduce((s, a) => s + a.importe, 0)),
                    retiradas_eur: eur(c.final.retiradas),
                    de_ellas_traspasos_a_otra_entidad_eur: eur(c.final.retiradasEspecie.reduce((s, a) => s + a.importe, 0)),
                    aportado_neto_eur: eur(c.final.aportaciones - c.final.retiradas),
                    comisiones_eur: eur(c.final.comisiones),
                    retenciones_eur: eur(c.final.retenciones),
                    dividendos_eur: eur(c.final.dividendos),
                    ganancia_realizada_en_ventas_eur: eur(c.final.ventas.reduce((s, v) => s + v.ganancia, 0)),
                },
                productos_abiertos: [...c.final.lotes.keys()].map((isin) => ({ isin, producto: c.final.productos.get(isin) })),
                productos_cerrados: [...c.final.productos].filter(([isin]) => !c.final.lotes.has(isin)).map(([isin, producto]) => ({ isin, producto })),
                documentos,
                cotizaciones_actuales: `${m ? "El patrimonio está valorado con el cierre de mercado de cada producto en la fecha de los datos o el último anterior (el de su última operación si no tiene cierre: ver avisos), como get_positions." : "El patrimonio está valorado con el precio de la última operación de cada producto, sin precios de mercado."} Para lo que vale hoy, get_positions con la fecha de hoy.`,
            }, [c.fuenteExcel(), ...c.bib.info.map((d) => ({ fichero: d.fichero, documento: d.id })), ...(m?.fuentes ?? [])], c.corte, [...c.avisosCarga, ...avisosValor(c, e, c.corte, m, "el precio de cada producto, en get_positions")]);
        },
    },
    {
        nombre: "resolve_instrument",
        titulo: "Identificar un producto",
        descripcion: "Convierte cómo nombra el cliente un producto («el de semiconductores», «el oro», «el S&P», un ISIN) en el ISIN de su cartera. Devuelve hasta 3 candidatos con puntuación (0-1) y si la posición está abierta o cerrada; si lo nombra por su clase o región («el de bolsa mundial»), encaja dice qué cumple cada uno. Si nada se parece, devuelve no_encontrado: entonces di que ese producto no está en su cartera.",
        esquema: { texto: z.string().min(1).describe("Cómo lo ha dicho el cliente") },
        ejecutar: (c, { texto }) => {
            const cands = resolver(c, texto);
            // hasta 3, y los empatados con el tercero («renta variable» puede ser cuatro fondos)
            const buenos = cands.filter((x) => x.puntuacion >= 0.5).filter((x, i, xs) => i < 3 || x.puntuacion === xs[2].puntuacion);
            const marcas = [...new Set(cands.flatMap((x) => x.otra_marca))].filter((m) => cands.every((x) => x.otra_marca.includes(m)));
            const fuera = ({ no_coincide, otra_marca, solo_marca, ...x }) => (no_coincide.length ? { ...x, no_coincide } : x);
            if (!buenos.length) {
                const parecidos = cands.filter((x) => x.puntuacion >= 0.3).slice(0, 3);
                // compartir solo la gestora no es compartir tema
                const relacionados = parecidos.filter((x) => !x.solo_marca);
                const avisos = [`«${texto}» no coincide con ningún producto que haya tenido esta cartera.`];
                const tal = (m) => texto.match(new RegExp(`\\b${m}\\b`, "i"))?.[0] ?? m;
                if (marcas.length)
                    avisos.push(`Ningún producto de la cartera es de ${marcas.map(tal).join(" ni de ")}: es otro producto.`);
                for (const x of parecidos.filter((x) => x.no_coincide.length && !x.otra_marca.length))
                    avisos.push(`${x.solo_marca ? `Solo coincide ${x.solo_marca} con` : "El nombre no coincide con"} ${x.nombre} (no tiene «${x.no_coincide.join(" ")}»): puede ser otro producto.`);
                if (relacionados.length) {
                    avisos.push(`No es el nombre de ningún producto, pero se relaciona por tema (región, sector…) con: ${relacionados.map((x) => x.nombre).join("; ")}. Para saber cuánto pesa en la cartera, usa get_allocation.`);
                }
                return res({
                    no_encontrado: true,
                    texto,
                    relacionados_por_tema: relacionados.map(({ isin, nombre, abierta }) => ({ isin, nombre, abierta })),
                    productos_de_la_cartera: cands.map(({ isin, nombre, abierta }) => ({ isin, nombre, abierta })),
                }, [c.fuenteExcel()], c.corte, avisos);
            }
            const avisos = [];
            const empate = buenos.filter((x) => x.puntuacion === buenos[0].puntuacion);
            if (empate.length > 1)
                avisos.push(`«${texto}» encaja igual con ${empate.length} productos (${empate.map((x) => x.nombre).join("; ")}): si habla de uno, pregúntale cuál antes de dar cifras${empate[0].encaja ? "; si habla de todos juntos, el total está en get_allocation o get_exposure" : ""}.`);
            for (const x of buenos.filter((x) => !x.abierta))
                avisos.push(`${x.nombre} ya no está en la cartera (abierta=false: se vendió o se traspasó entero); su resultado está en get_realized_gains.`);
            for (const x of buenos.filter((x) => x.no_coincide.length))
                avisos.push(`El nombre no coincide del todo con ${x.nombre} (no tiene «${x.no_coincide.join(" ")}»): puede ser otro producto. Pregunta al cliente antes de darlo por ese.`);
            return res({ candidatos: buenos.map(fuera) }, [c.fuenteExcel()], c.corte, avisos);
        },
    },
    {
        nombre: "get_positions",
        titulo: "Posiciones",
        descripcion: "Posiciones en una fecha (por defecto, la de los datos): participaciones, coste FIFO, precio (cierre de mercado de ese día o el anterior; si no hay, el de la última operación: ver precio_de, fecha_precio y fuente), valor, plusvalía latente, ganancia total por producto y peso; más efectivo, traspasos en curso y totales. " +
            "Con fecha = hoy: las posiciones de la fecha de los datos al último cierre («¿cuánto he ganado con cada fondo a día de hoy?»). Con capturas, sus totales tal como se leyeron. " +
            REGLAS,
        esquema: { fecha: fecha.optional() },
        ejecutar: (c, { fecha: f }, m) => {
            const a = f ?? c.corte;
            // fecha de los precios: con mercado, la pedida (como mucho, el último cierre)
            const v = m && a > m.tope ? m.tope : a;
            const avisos = [];
            if (a < c.primera)
                avisos.push(`El ${fmt(a)} la cartera aún no existía (empieza el ${fmt(c.primera)}).`);
            if (a > c.corte)
                avisos.push(m
                    ? `Los movimientos llegan hasta el ${fmt(c.corte)}: no se conocen compras, ventas ni aportaciones posteriores. Se dan las posiciones de esa fecha valoradas con el cierre de mercado del ${fmt(v)} o el último anterior.`
                    : `Los datos llegan hasta el ${fmt(c.corte)}; no hay movimientos ni precios posteriores, así que se dan las cifras de esa fecha.`);
            const e = aMercado(c.estado(a), v, m);
            const pat = patrimonio(e);
            const ps = posiciones(e);
            // los totales de cada captura, como se leyeron: no se revalora nada
            const capturas = c
                .capturas()
                .filter((k) => k.fecha <= a)
                .map((k) => {
                const { comparada_con_efectivo, con_ganancia, ...t } = totalesCaptura(k);
                return { cuenta: k.cuenta, fecha: k.fecha, ...t };
            });
            return res({
                posiciones: ps.map((p) => filaPosicion(p, pat.total, c, e, m, v)),
                traspasos_en_curso: e.enTransito.map((t) => {
                    const llega = c.final.traspasos.find((x) => x.filaSalida === t.filaSalida);
                    return {
                        de: t.productoOrigen,
                        salida: t.fechaSalida,
                        valor_en_curso_eur: eur(valorEnCurso(t)),
                        // el coste fiscal viaja con el traspaso: se hereda en el destino
                        coste_fifo_eur: eur(t.coste * t.pendiente),
                        destino: llega?.productoDestino ?? "aún no ha llegado en los datos",
                        ...(llega?.fechaEntrada ? { llega: llega.fechaEntrada } : {}),
                        peso_pct: pat.total > 0 ? pct(valorEnCurso(t) / pat.total) : null,
                    };
                }),
                efectivo_eur: eur(pat.efectivo),
                efectivo_peso_pct: pat.total > 0 ? pct(pat.efectivo / pat.total) : null,
                totales: {
                    valor_invertido_eur: eur(pat.invertido),
                    coste_fifo_eur: eur(ps.reduce((s, p) => s + p.coste, 0) + e.enTransito.reduce((s, t) => s + t.coste * t.pendiente, 0)),
                    ...(e.enTransito.length ? { de_ello_en_traspasos_en_curso_eur: eur(e.enTransito.reduce((s, t) => s + t.coste * t.pendiente, 0)) } : {}),
                    // valor invertido menos el coste de lo que tiene precio, ya redondeados: la misma cifra que get_performance
                    plusvalia_latente_eur: eur(eur(pat.invertido) - eur(ps.filter((p) => p.valor !== null).reduce((s, p) => s + p.coste, 0))),
                    efectivo_eur: eur(pat.efectivo),
                    traspasos_en_curso_eur: eur(pat.enTransito),
                    patrimonio_eur: eur(pat.total),
                },
                posiciones_cerradas: [...e.productos].filter(([isin]) => !e.lotes.has(isin)).map(([isin, producto]) => ({ isin, producto })),
                ...(capturas.length ? { capturas } : {}),
            }, [c.fuenteExcel(), ...(m?.fuentes ?? [])], m ? v : e.hasta && e.hasta < c.corte ? a : c.corte, [...avisos, ...(m ? avisoMercado(c, e, v, m) : c.avisoPrecios(e, a > c.corte ? c.corte : a))]);
        },
    },
    {
        nombre: "get_transactions",
        titulo: "Movimientos",
        descripcion: `Lista de movimientos filtrada por fechas, tipo (${TIPOS.join(", ")}) o ISIN (usa antes resolve_instrument si el cliente lo nombra de palabra), con totales por tipo ya calculados. Con tipo «Gasto» o «Comisión», suma también las comisiones de las compras y ventas. Cada fila lleva su número de fila del Excel para citarla.`,
        esquema: {
            desde: fecha.optional(),
            hasta: fecha.optional(),
            tipo: z.string().optional().describe(`Uno de: ${TIPOS.join(", ")}`),
            isin: z.string().optional().describe("ISIN o nombre del producto"),
            limite: z.number().int().min(1).max(500).default(50),
        },
        ejecutar: (c, { desde, hasta, tipo, isin, limite }) => {
            const avisos = [];
            const traspasos = tipo ? /^traspasos?$/.test(normalizar(tipo)) : false;
            const t = tipo && !traspasos ? tipoDesdeTexto(tipo) : null;
            if (tipo && !traspasos && !t)
                throw new Error(`Tipo desconocido «${tipo}». Usa uno de: ${TIPOS.join(", ")}.`);
            const id = isin ? idProducto(c, isin) : null;
            const filtradas = c.movs.filter((m) => (!desde || m.fecha >= desde) && (!hasta || m.fecha <= hasta) && (!t || m.tipo === t) && (!traspasos || m.tipo.startsWith("Traspaso")) && (!id || m.isin === id));
            const enEur = filtradas.filter((m) => m.divisa === "EUR");
            if (enEur.length < filtradas.length) {
                avisos.push(`${filtradas.length - enEur.length} movimientos están en otra divisa: se listan con su divisa pero no entran en los totales.`);
            }
            const totales = {};
            for (const m of enEur) {
                const k = m.tipo;
                totales[k] ??= { movimientos: 0, importe_eur: 0, comisiones_eur: 0, retenciones_eur: 0 };
                totales[k].movimientos++;
                totales[k].importe_eur += m.importe;
                totales[k].comisiones_eur += m.comision;
                totales[k].retenciones_eur += m.retencion;
                if (id && m.participaciones)
                    totales[k].participaciones = (totales[k].participaciones ?? 0) + m.participaciones;
            }
            for (const k of Object.keys(totales)) {
                totales[k].importe_eur = eur(totales[k].importe_eur);
                totales[k].comisiones_eur = eur(totales[k].comisiones_eur);
                totales[k].retenciones_eur = eur(totales[k].retenciones_eur);
                if (totales[k].participaciones !== undefined)
                    totales[k].participaciones = q6(totales[k].participaciones);
            }
            if (filtradas.length > limite)
                avisos.push(`Hay ${filtradas.length} movimientos; se muestran los ${limite} primeros. Los totales sí incluyen todos.`);
            if (!filtradas.length)
                avisos.push("Ningún movimiento cumple esos filtros.");
            avisos.push(...finDeDatos(c, desde, hasta));
            // las comisiones suelen ir dentro de las compras y ventas, no como filas de «Gasto»
            const conComision = t === "Gasto" ? c.movs.filter((m) => m.tipo !== "Gasto" && m.comision && m.divisa === "EUR" && (!desde || m.fecha >= desde) && (!hasta || m.fecha <= hasta) && (!id || m.isin === id)) : [];
            const comisionesOperaciones = eur(conComision.reduce((s, m) => s + m.comision, 0));
            if (conComision.length)
                avisos.push(`Además de los gastos sueltos, hay ${comisionesOperaciones} € de comisiones dentro de ${conComision.length} compras y ventas del periodo (comisiones_de_compraventa_eur); comisiones_totales_eur suma las dos cosas.`);
            return res({
                total_movimientos: filtradas.length,
                totales_por_tipo: totales,
                ...(t === "Gasto" ? { comisiones_de_compraventa_eur: comisionesOperaciones, operaciones_con_comision: conComision.length } : {}),
                comisiones_totales_eur: eur(enEur.reduce((s, m) => s + m.comision + (m.tipo === "Gasto" ? m.importe : 0), 0) + comisionesOperaciones),
                retenciones_totales_eur: eur(enEur.reduce((s, m) => s + m.retencion + (m.tipo === "Retención" ? m.importe : 0), 0)),
                movimientos: filtradas.slice(0, limite).map((m) => ({
                    fila: m.fila,
                    fecha: m.fecha,
                    tipo: m.tipo,
                    isin: m.isin,
                    producto: m.producto,
                    participaciones: m.participaciones,
                    precio: m.precio,
                    divisa: m.divisa,
                    importe: m.importe,
                    comision: m.comision,
                    retencion: m.retencion,
                    efecto_en_efectivo: eur(efectoEnEfectivo(m)),
                })),
            }, [c.fuenteExcel(filtradas.slice(0, limite).map((m) => m.fila))], hasta && hasta < c.corte ? hasta : c.corte, avisos);
        },
    },
    {
        nombre: "get_cash_flows",
        titulo: "Aportaciones, retiradas y efectivo",
        descripcion: "Dinero que el cliente ha metido (aportaciones) y sacado (retiradas) por mes o por año, el neto, y el saldo de efectivo al cierre de cada periodo (después de compras y ventas). Incluye totales acumulados. Si el periodo pasa de la fecha de los datos, lo avisa: después no hay datos, no 0.",
        esquema: {
            agrupar: z.enum(["mes", "anio", "año"]).default("mes"),
            desde: fecha.optional(),
            hasta: fecha.optional(),
        },
        ejecutar: (c, { agrupar, desde, hasta }) => {
            const clave = (f) => (agrupar === "mes" ? f.slice(0, 7) : f.slice(0, 4));
            const movs = c.movs.filter((m) => m.divisa === "EUR" && (!desde || m.fecha >= desde) && (!hasta || m.fecha <= hasta));
            const enRango = (a) => (!desde || a.fecha >= desde) && (!hasta || a.fecha <= hasta);
            const especie = c.final.aportacionesEspecie.filter(enRango);
            const salidas = c.final.retiradasEspecie.filter(enRango);
            // también los meses en que solo hubo un traspaso que entra o se da por ido
            const periodos = [...new Set([...movs, ...especie, ...salidas].map((m) => clave(m.fecha)))].sort();
            const filas = periodos.map((p) => {
                const enP = movs.filter((m) => clave(m.fecha) === p);
                const ap = enP.filter((m) => m.tipo === "Ingreso" || m.tipo === "Efectivo inicial").reduce((s, m) => s + m.importe, 0);
                const re = enP.filter((m) => m.tipo === "Retirada").reduce((s, m) => s + m.importe, 0);
                const ultimo = [...enP, ...especie, ...salidas].map((m) => m.fecha).filter((f) => clave(f) === p).sort().pop();
                const fila = { periodo: p, aportaciones_eur: eur(ap), retiradas_eur: eur(re), neto_eur: eur(ap - re), saldo_efectivo_al_cierre_eur: eur(c.estado(ultimo).efectivo) };
                const esp = especie.filter((a) => clave(a.fecha) === p).reduce((s, a) => s + a.importe, 0);
                if (esp)
                    fila.aportaciones_en_especie_eur = eur(esp);
                const sal = salidas.filter((a) => clave(a.fecha) === p).reduce((s, a) => s + a.importe, 0);
                if (sal)
                    fila.traspasos_a_otra_entidad_eur = eur(sal);
                return fila;
            });
            const ap = movs.filter((m) => m.tipo === "Ingreso" || m.tipo === "Efectivo inicial").reduce((s, m) => s + m.importe, 0);
            const re = movs.filter((m) => m.tipo === "Retirada").reduce((s, m) => s + m.importe, 0);
            const totales = { aportaciones_eur: eur(ap), retiradas_eur: eur(re), neto_eur: eur(ap - re) };
            const avisos = [];
            if (especie.length) {
                totales.aportaciones_en_especie_eur = eur(especie.reduce((s, a) => s + a.importe, 0));
                const motivos = [...new Set(especie.map((a) => a.motivo))].join("; ");
                avisos.push(`Hay valor que entra en la cartera sin pasar por la cuenta de efectivo (aportaciones_en_especie_eur), aparte de las aportaciones en efectivo. Motivo: ${motivos}.`);
            }
            if (salidas.length) {
                totales.traspasos_a_otra_entidad_eur = eur(salidas.reduce((s, a) => s + a.importe, 0));
                avisos.push("Hay traspasos que salen sin volver a entrar en la cartera: se tratan como retiradas en especie (traspasos_a_otra_entidad_eur), aparte de las retiradas en efectivo.");
            }
            avisos.push(...finDeDatos(c, desde, hasta));
            return res({ periodos: filas, totales }, [c.fuenteExcel(movs.filter((m) => m.tipo === "Ingreso" || m.tipo === "Retirada").map((m) => m.fila))], hasta && hasta < c.corte ? hasta : c.corte, avisos);
        },
    },
    {
        nombre: "get_realized_gains",
        titulo: "Ganancias y pérdidas realizadas",
        descripcion: "Resultado de las ventas (coste fiscal FIFO, ganancia o pérdida, retención aplicada, y la pérdida que no computa por recompra de valores homogéneos) y, aparte, de los traspasos entre fondos, que no tributan y conservan el coste (plusvalía diferida). No sumes las dos cosas. Por año (fiscal_por_anio): base del ahorro computable (ventas y dividendos, con las pérdidas que se integran por recompra y las de años anteriores de los datos compensadas, art. 49 LIRPF), cuota de IRPF orientativa, retenciones y lo que quedaría por pagar o devolver en la renta, con sus supuestos. pendiente_de_compensar_al_final: las pérdidas que quedan por compensar con los datos hasta su fecha, por año de origen y hasta cuándo, y las que caducaron sin compensar. Opcionalmente, de un año concreto.",
        esquema: {
            anio: z.coerce.number().int().min(1990).max(2100).optional().describe("Año, p. ej. 2026"),
            isin: z.string().optional().describe("ISIN o nombre de un producto, para ver solo sus ventas y traspasos"),
        },
        ejecutar: (c, { anio: año, isin }) => {
            const enAño = (f) => !año || f.startsWith(String(año));
            const id = isin ? idProducto(c, isin) : null;
            const ventas = c.final.ventas.filter((v) => enAño(v.fecha) && (!id || v.isin === id));
            const traspasos = c.final.traspasos.filter((t) => enAño(t.fechaSalida) && (!id || t.isinOrigen === id || t.isinesDestino.includes(id)));
            const g = ventas.reduce((s, v) => s + v.ganancia, 0);
            const avisos = [];
            const sinDatos = !!año && (String(año) > c.corte.slice(0, 4) || String(año) < c.primera.slice(0, 4));
            if (!ventas.length && !traspasos.length)
                avisos.push(año ? (sinDatos ? `No hay ventas ni traspasos de ${año} en los datos.` : `No hubo ventas ni traspasos en ${año}.`) : "No hay ventas ni traspasos.");
            const fiscal = c.campo("fiscal", "impuesto");
            const recompras = new Map(ventas.map((v) => [v, recompraHecha(c, v)]));
            for (const r of recompras.values())
                if (r.nota)
                    avisos.push(r.nota);
            const nc = [...recompras.values()].reduce((s, r) => s + r.no_computable, 0);
            if (año && String(año) < c.primera.slice(0, 4))
                avisos.push(`Los datos empiezan el ${fmt(c.primera)}; no se conocen movimientos anteriores.`);
            const años = id || sinDatos ? [] : año ? [String(año)] : añosFiscales(c);
            const fiscalPorAño = años.map((a) => fiscalDelAño(c, a));
            for (const f of fiscalPorAño)
                avisos.push(...f.notas);
            // lo que queda por compensar tras el último año de los datos, aunque se pregunte por otro
            const fin = c.corte.slice(0, 4);
            const alFinal = id ? null : (fiscalDelAño(c, fin).pendiente_de_compensar ?? []);
            // lo que caducó sin compensar, con el año de los datos en que se dice (si ese año está en la respuesta, su nota ya lo dice)
            const caducado = id ? [] : [...new Set([...añosFiscales(c), fin])].flatMap((a) => (fiscalDelAño(c, a).caducado_sin_compensar ?? []).map((p) => ({ ...p, en: a })));
            for (const p of caducado)
                if (!años.includes(p.en))
                    avisos.push(`De ${p.anio} quedaron ${fmtEur(-p.importe_eur)} € de ${p.de} sin compensar: el plazo de 4 años acabó en ${p.plazo_hasta_anio} (pendiente_de_compensar_al_final).`);
            if (alFinal?.length) {
                if (!años.includes(c.corte.slice(0, 4)))
                    for (const p of alFinal)
                        avisos.push(`Con los datos hasta el ${fmt(c.corte)} quedan ${fmtEur(-p.importe_eur)} € de ${p.de} de ${p.anio} por compensar hasta ${p.hasta_anio} (pendiente_de_compensar_al_final).`);
            }
            else if (alFinal && añosFiscales(c).some((a) => fiscalDelAño(c, a).pendiente_de_compensar))
                avisos.push(`Con los datos hasta el ${fmt(c.corte)} no queda nada por compensar${caducado.length ? ": lo que quedaba y no se compensó, caducó" : ""} (pendiente_de_compensar_al_final).`);
            if (año && `${año}-12-31` > c.corte && !fiscalPorAño.length)
                avisos.push(`Los datos llegan hasta el ${fmt(c.corte)}; no se conocen movimientos posteriores.`);
            return res({
                ventas: ventas.map((v) => ({
                    fila: v.fila,
                    fecha: v.fecha,
                    isin: v.isin,
                    producto: v.producto,
                    tipo: c.tipo(v.isin) ?? "sin clasificar",
                    participaciones: q6(v.participaciones),
                    importe_eur: eur(v.importe),
                    comision_eur: eur(v.comision),
                    coste_fifo_eur: eur(v.coste),
                    ganancia_eur: eur(v.ganancia),
                    ganancia_pct: v.coste > 0 ? pct(v.ganancia / v.coste) : null,
                    retencion_eur: eur(v.retencion),
                    perdida_no_computable_eur: eur(recompras.get(v).no_computable),
                    ...(recompras.get(v).segun_el_tipo ? { perdida_no_computable_segun_el_tipo: recompras.get(v).segun_el_tipo } : {}),
                    lotes_consumidos: v.lotes.map((l) => ({ fecha_compra: l.fechaCompra, participaciones: q6(l.participaciones), coste_eur: eur(l.coste) })),
                })),
                traspasos: traspasos.map((t) => ({
                    fila_salida: t.filaSalida,
                    fila_entrada: t.filaEntrada,
                    fecha: t.fechaSalida,
                    de: t.productoOrigen,
                    a: t.productoDestino,
                    valor_salida_eur: eur(t.valorSalida),
                    ...(t.fraccionConocida < 1 - EPS
                        ? {
                            valor_salida_de_lo_que_esta_en_la_hoja_eur: eur(t.valorSalida * t.fraccionConocida),
                            nota: "Parte de lo traspasado se compró antes de lo que cubre la hoja: coste y plusvalía son solo de la parte que está en la hoja.",
                        }
                        : {}),
                    coste_heredado_eur: eur(t.coste),
                    plusvalia_diferida_eur: eur(t.plusvaliaDiferida),
                    tributa: false,
                    lotes_heredados: t.lotes.map((l) => ({ fecha_compra: l.fechaCompra, coste_eur: eur(l.coste) })),
                })),
                totales: {
                    ventas_ganancia_neta_eur: eur(g),
                    ventas_perdida_no_computable_eur: eur(nc),
                    ventas_ganancia_computable_eur: eur(g - nc),
                    ventas_con_ganancia_eur: eur(ventas.filter((v) => v.ganancia > 0).reduce((s, v) => s + v.ganancia, 0)),
                    ventas_con_perdida_eur: eur(ventas.filter((v) => v.ganancia < 0).reduce((s, v) => s + v.ganancia, 0)),
                    retenciones_eur: eur(ventas.reduce((s, v) => s + v.retencion, 0)),
                    traspasos_plusvalia_diferida_eur: eur(traspasos.reduce((s, t) => s + t.plusvaliaDiferida, 0)),
                },
                fiscal_por_anio: id ? null : fiscalPorAño.map(({ notas, ...f }) => f),
                ...(alFinal ? { pendiente_de_compensar_al_final: { con_los_datos_hasta: c.corte, total_eur: eur(alFinal.reduce((s, p) => s + p.importe_eur, 0)), por_anio_de_origen: alFinal, ...(caducado.length ? { caducado_sin_compensar: caducado.map(({ en, ...p }) => p) } : {}) } } : {}),
                ...(id ? { nota_fiscal_por_anio: "Con un solo producto no se da la cuota del año: pide get_realized_gains sin isin." } : fiscalPorAño.length ? { supuestos_irpf: SUPUESTOS_IRPF } : {}),
                nota_fiscal: fiscal
                    ? `Según la cuenta: ${fiscal} Las ventas generan ganancia o pérdida patrimonial; los traspasos no. Para la declaración, que lo confirme su asesor.`
                    : "La cuenta no trae reglas fiscales; no se puede decir más que el resultado contable FIFO.",
            }, [c.fuenteExcel([...ventas.map((v) => v.fila), ...traspasos.map((t) => t.filaSalida)])], c.corte, avisos);
        },
    },
    {
        nombre: "get_performance",
        titulo: "Rentabilidad",
        descripcion: "Cuánto ha ganado entre dos fechas (por defecto, del inicio a la fecha de los datos), valorando cada fecha al cierre de mercado (si no hay, al precio de la última operación): ganancia en euros, rentabilidad simple, TWR (comparable con fondos e índices; ganancia y TWR, las de get_value_history) y TIR (lo que ha rendido su dinero; anual si dura un año o más). " +
            "hasta puede pasar de la fecha de los datos (hasta el último cierre, p. ej. hoy). que_cifra_dar dice qué cifra dar a cada pregunta. " +
            REGLAS,
        esquema: { desde: fecha.optional(), hasta: fecha.optional() },
        ejecutar: (c, { desde, hasta }, m) => {
            const { h, avisos } = finPeriodo(c, desde, hasta, m?.tope ?? null);
            const r = rentabilidad(c.movs, desde ?? null, h, m);
            const efin = aMercado(c.estado(h), h, m);
            // con los términos redondeados, como get_value_history: la misma cifra al céntimo
            const ganancia = eur(eur(r.patrimonioFinal) - eur(r.patrimonioInicial) - eur(r.aportaciones) + eur(r.retiradas) + eur(r.retenciones));
            const pfin = patrimonio(efin);
            let desglose = null;
            if (r.patrimonioInicial === 0) {
                const conPrecio = posiciones(efin).filter((p) => p.valor !== null);
                const latente = eur(conPrecio.reduce((s, p) => s + p.valor, 0)) - eur(conPrecio.reduce((s, p) => s + p.coste, 0));
                const realizada = efin.ventas.filter((v) => v.fecha >= r.desde).reduce((s, v) => s + v.ganancia, 0);
                desglose = {
                    plusvalia_latente_eur: eur(latente),
                    ganancia_realizada_en_ventas_eur: eur(realizada),
                    resto_eur: eur(ganancia - eur(latente) - eur(realizada)),
                    nota: "La ganancia es la suma de lo que aún no se ha vendido (latente) y lo ya vendido (realizada); el resto son dividendos, gastos, redondeos y diferencias de traspasos.",
                };
            }
            return res({
                desde: r.desde,
                hasta: r.hasta,
                dias: r.dias,
                patrimonio_inicial_eur: eur(r.patrimonioInicial),
                // como valor_inicial_a_fecha de get_value_history: el cierre del día anterior al inicio
                patrimonio_inicial_a_fecha: new Date(Date.parse(r.desde) - 86400_000).toISOString().slice(0, 10),
                patrimonio_final_eur: eur(r.patrimonioFinal),
                patrimonio_final_desglose: { invertido_eur: eur(pfin.invertido), efectivo_eur: eur(pfin.efectivo), traspasos_en_curso_eur: eur(pfin.enTransito) },
                aportaciones_eur: eur(r.aportaciones),
                retiradas_eur: eur(r.retiradas),
                retenciones_eur: eur(r.retenciones),
                ganancia_eur: ganancia,
                ganancia_desglose: desglose,
                rentabilidad_simple_sobre_aportado_pct: pct(r.rentabilidadSimple),
                rentabilidad_simple_sobre_aportado_neto_pct: pct(r.rentabilidadSobreNeto),
                tir_periodo_pct: pct(r.rentabilidadPeriodo),
                tir_anual_pct: pct(r.tir),
                rentabilidad_twr_pct: m?.twr == null ? null : pct(m.twr),
                que_cifra_dar: "«¿Qué rentabilidad llevo?»: rentabilidad_twr_pct (no depende de cuándo entró o salió dinero; es la comparable con fondos e índices). «¿Cuánto ha rendido mi dinero?»: tir_anual_pct, o tir_periodo_pct si el periodo dura menos de un año. «¿Cuánto he ganado?»: ganancia_eur." +
                    (m?.twr == null ? " Aquí no hay TWR (sin precios de mercado): está en get_value_history." : ""),
                metodo: r.metodo,
            }, [c.fuenteExcel(), ...(m?.fuentes ?? [])], r.hasta, [...avisos, ...r.avisos, ...(m ? avisoMercado(c, efin, h, m, "las fuentes, en fuentes; el precio de cada producto, en get_positions con esa fecha") : c.avisoPrecios(c.estado(h), h))]);
        },
    },
    {
        nombre: "get_allocation",
        titulo: "Reparto de la cartera",
        descripcion: "Reparto del patrimonio por tipo de producto, clase de activo, región o instrumento, en euros y en %, con el efectivo como categoría propia. La clase y la región son la etiqueta de cada fondo en el catálogo (todo el fondo en una clase y una región, con el enlace a su ficha); lo que no está en el catálogo sale como «sin clasificar». Para lo que tienen dentro los fondos (países, divisas, clases o sectores), get_exposure.",
        esquema: { por: z.enum(["tipo", "clase", "region", "instrumento"]).default("clase"), fecha: fecha.optional() },
        ejecutar: (c, { por, fecha: f }, m) => {
            const a = f && f < c.corte ? f : c.corte;
            const avisos = [];
            if (f && f < c.primera)
                avisos.push(`El ${fmt(f)} la cartera aún no existía (empieza el ${fmt(c.primera)}).`);
            if (f && f > c.corte)
                avisos.push(`Los datos llegan hasta el ${fmt(c.corte)}; se da el reparto de esa fecha.`);
            const e = aMercado(c.estado(a), a, m);
            const pat = patrimonio(e);
            const grupos = new Map();
            const fuentes = [c.fuenteExcel(), ...(m?.fuentes ?? [])];
            for (const p of posiciones(e)) {
                const fi = c.ficha(p.isin);
                const k = por === "instrumento" ? p.producto : por === "tipo" ? (c.tipo(p.isin) ?? "sin clasificar") : (fi?.[por] ?? "sin clasificar");
                grupos.set(k, (grupos.get(k) ?? 0) + (p.valor ?? 0));
                if (fi?.fuente)
                    fuentes.push({ fichero: fi.fuente });
            }
            if (pat.enTransito > 0)
                grupos.set("Traspaso en curso", pat.enTransito);
            grupos.set("Efectivo", pat.efectivo);
            const sinClasificar = grupos.get("sin clasificar") ?? 0;
            if ((por === "clase" || por === "region") && sinClasificar > 0.005 && pat.total > 0)
                avisos.push(`El ${pct(sinClasificar / pat.total)} % del patrimonio no está en el catálogo («sin clasificar»): para su reparto, usa get_exposure por ${por === "clase" ? "clase" : "país o grupo"}, que lo saca de la cartera publicada de cada fondo.`);
            if (por === "region")
                avisos.push("La región es la etiqueta del fondo (p. ej. «EE. UU.» para un fondo del S&P 500), no lo que tiene dentro: para los países por dentro de los fondos, get_exposure por país o grupo. Las dos cifras no tienen por qué coincidir.");
            if (por === "clase")
                avisos.push("Aquí cada fondo cuenta entero en su clase (un fondo de renta variable con un 2 % de liquidez, todo en renta variable). get_exposure por clase lo reparte por lo que tiene dentro, así que sus cifras pueden diferir un poco.");
            return res({
                por,
                patrimonio_eur: eur(pat.total),
                reparto: [...grupos]
                    .filter(([grupo, v]) => grupo !== "Efectivo" || Math.abs(v) > 0.005 || pat.total === 0)
                    .sort((x, y) => y[1] - x[1])
                    .map(([grupo, v]) => ({ grupo, valor_eur: eur(v), peso_pct: pat.total > 0 ? pct(v / pat.total) : null })),
            }, fuentes, a, [...avisos, ...avisosValor(c, e, a, m)]);
        },
    },
    {
        nombre: "search_documents",
        titulo: "Buscar en los informes",
        descripcion: "Busca en los informes PDF y devuelve pasajes literales con documento, página y fecha, para citarlos. Sin `documento`, busca en los informes de estrategia del banco (y en el informe de cartera solo si es de este cliente). Para buscar en un documento concreto, pasa su id (lo da get_overview). Cita siempre documento y página.",
        esquema: {
            consulta: z.string().min(2).describe("Palabras a buscar, en castellano"),
            documento: z.string().optional().describe("id del documento (de get_overview)"),
            max: z.number().int().min(1).max(10).default(5),
        },
        ejecutar: (c, { consulta, documento, max }) => {
            const avisos = [];
            let docs;
            if (documento) {
                const d = c.bib.doc(documento);
                if (!d)
                    throw new Error(`No hay ningún documento «${documento}». Documentos: ${c.bib.info.map((x) => x.id).join(", ")}`);
                docs = [d.id];
                const av = c.avisoDocumento(d.id);
                if (av)
                    avisos.push(av);
            }
            else
                docs = c.documentosPorDefecto();
            const pasajes = c.bib.buscar(consulta, { documentos: docs, max });
            if (enIngles(consulta))
                avisos.push("Los informes están en castellano: repite la búsqueda con las palabras en castellano.");
            else if (!pasajes.length)
                avisos.push(avisoSinPasajes(c, consulta, documento));
            else {
                // lo que no sale en ninguna página de los informes buscados: los pasajes solo comparten otras palabras
                const faltan = ausentes(consulta, docs.flatMap((d) => c.bib.textoDe(d)).map((texto) => ({ texto })));
                if (faltan.length)
                    avisos.push(`Ninguna página de los informes contiene «${faltan.join("», «")}» (ni un sinónimo): estos pasajes salen por las otras palabras de la búsqueda. Si la pregunta es justo sobre eso, di que los informes no lo tratan; no lo completes con conocimiento propio.`);
            }
            avisos.push(...avisoAntiguedad(c, pasajes));
            const info = new Map(c.bib.info.map((d) => [d.id, d]));
            return res({
                pasajes: pasajes.map((p) => ({
                    documento: p.documento,
                    titulo: info.get(p.documento)?.titulo,
                    fecha_documento: info.get(p.documento)?.fecha ?? null,
                    pagina: p.pagina,
                    ...c.bib.contexto(p),
                    puntuacion: p.puntuacion,
                })),
            }, pasajes.map((p) => ({ fichero: info.get(p.documento).fichero, documento: p.documento, pagina: p.pagina })), null, avisos);
        },
    },
    {
        nombre: "simulate_sale",
        titulo: "Simular una venta",
        descripcion: "Simula vender ahora un producto (participaciones o importe; sin ellos, todo) o toda la cartera (isin «todo»): lotes FIFO, ganancia, retención y cuota de IRPF orientativa del año con lo ya realizado (irpf_orientativo, con sus supuestos). Valora al último cierre de mercado (fecha_precio, precio_de) o, sin él, a la última operación; con precio, a ese precio. Avisa si una pérdida no computa por recompra. Es una estimación. " +
            REGLAS,
        esquema: {
            isin: z.string().min(1).describe("ISIN o nombre del producto, o «todo» para vender toda la cartera"),
            participaciones: z.number().min(0).optional(),
            importe_eur: z.number().min(0).optional().describe("Importe bruto a vender, en euros"),
            precio: z.number().min(0).optional().describe("Precio supuesto de venta por participación; si no se da, el último cierre de mercado"),
        },
        ejecutar: (c, args) => simularVentas(c, args, null, null),
    },
    {
        nombre: "get_bank_view",
        titulo: "Qué opina el banco de un producto o tema",
        descripcion: "Junta lo que dicen los informes de estrategia del banco sobre un producto de la cartera (por su clase de activo, región y sector) o sobre un tema, con pasajes citados (documento y página), y la posición del cliente en ese producto. No es una recomendación: resume lo que dice el banco, cítalo y remite al asesor para decidir.",
        esquema: {
            isin: z.string().optional().describe("ISIN o nombre del producto"),
            tema: z.string().optional().describe("Tema libre, p. ej. «renta fija», «Europa», «dólar»"),
        },
        ejecutar: (c, { isin, tema }, m) => {
            if (!isin && !tema)
                throw new Error("Indica un producto (isin) o un tema.");
            const avisos = ["Esto es lo que dicen los informes del banco, no una recomendación personal. Si el cliente pregunta si comprar o vender, explica lo que dice el banco con cita y remítelo a su asesor."];
            let producto = null;
            let consultas = [];
            let generales = [];
            if (isin) {
                const cands = resolver(c, isin);
                if (!cands.length || cands[0].puntuacion < 0.5) {
                    avisos.push(`«${isin}» no está en la cartera del cliente; se busca como tema en los informes.`);
                    consultas.push(isin);
                }
                else {
                    producto = { isin: cands[0].isin, nombre: cands[0].nombre };
                    const empatados = cands.filter((x) => x.puntuacion === cands[0].puntuacion);
                    if (empatados.length > 1)
                        avisos.push(`«${isin}» puede ser varios productos (${empatados.map((x) => `${x.nombre}, ${x.isin}`).join("; ")}); se ha tomado ${producto.nombre}. Si el cliente se refería a otro, vuelve a llamar con su ISIN.`);
                    const f = c.ficha(producto.isin);
                    // primero lo que define el producto (sector y palabras clave); clase y región, solo si con eso no hay bastante
                    consultas = f
                        ? // sin repetir sinónimos: «IA» e «inteligencia artificial» son la misma búsqueda
                            [...new Map([f.sector, ...f.palabras_clave].filter((x) => !!x).map((x) => [[...new Set(tokens(ampliar(x)))].sort().join(" "), x])).values()]
                        : producto.nombre.split(/\s+/).filter((w) => w.length > 3);
                    generales = f ? [f.clase, f.region?.replace(/\(.*?\)/g, "").trim()].filter((x) => !!x && x !== "Sin región") : [];
                    if (!f)
                        avisos.push(`${producto.nombre} no tiene ficha en el catálogo: se busca por las palabras de su nombre.`);
                }
            }
            if (tema)
                consultas.unshift(tema);
            const docs = c.documentosPorDefecto();
            // Cada página puntúa por cuántas de las búsquedas la encuentran y por su puntuación relativa en cada una.
            const vistos = new Map();
            const sector = isin && producto ? c.ficha(producto.isin)?.sector : null;
            const juntar = (qs, base) => {
                for (const q of qs) {
                    // el sector es lo que más define el producto
                    const peso = q === sector ? 2 * base : base;
                    const ps = c.bib.buscar(q, { documentos: docs, max: 6 });
                    for (const p of ps) {
                        const k = `${p.documento}#${p.pagina}`;
                        const prev = vistos.get(k);
                        const nota = peso * (1 + p.puntuacion / ps[0].puntuacion);
                        if (!prev)
                            vistos.set(k, { p, nota });
                        else
                            vistos.set(k, { p: prev.p.texto.length >= p.texto.length ? prev.p : p, nota: prev.nota + nota });
                    }
                }
            };
            juntar(consultas, 1);
            if (vistos.size < 3) {
                juntar(generales, 0.5);
                consultas.push(...generales);
            }
            const pasajes = [...vistos.values()].sort((a, b) => b.nota - a.nota).slice(0, 6).map((x) => x.p);
            // las frases donde el banco decide algo sobre su sector («Sale · Semiconductores… Recogemos beneficios»)
            const termino = sector;
            const decisiones = termino ? c.bib.decisiones(termino, docs) : [];
            // y sobre su región o su índice («EE. UU. INFRAPONDERAR», «Entra · S&P 500 equiponderado»), sin las de otra clase de activo
            const clase = producto ? normalizar(c.ficha(producto.isin)?.clase ?? (/\b(bonds?|bonos?|renta fija)\b/i.test(producto.nombre) ? "renta fija" : "")) : "";
            const otraClase = clase.startsWith("renta variable")
                ? /\b(tips|bonos?|deuda|renta fija|rf|treasury|bund|credito|duracion|gobiernos?)\b/
                : clase.startsWith("renta fija")
                    ? /\b(rv|renta variable|bolsas?|acciones)\b/
                    : null;
            const deZona = producto
                ? [...new Map(zonasDe(c.ficha(producto.isin), producto.nombre).flatMap((z) => c.bib.decisiones(z, docs)).map((p) => [p.id, p])).values()]
                    .filter((p) => !decisiones.some((d) => d.id === p.id) && !(otraClase && otraClase.test(normalizar(p.texto.split("\n")[0]))))
                : [];
            if (tema && enIngles(tema))
                avisos.push("Los informes están en castellano: repite el tema en castellano.");
            else if (!pasajes.length && !decisiones.length && !deZona.length)
                avisos.push(avisoSinPasajes(c, consultas.join(", ")));
            avisos.push(...avisoAntiguedad(c, [...pasajes, ...decisiones, ...deZona]));
            const info = new Map(c.bib.info.map((d) => [d.id, d]));
            let posicion = null;
            if (producto) {
                // como get_positions a la fecha de los datos
                const e = aMercado(c.final, c.corte, m);
                const pat = patrimonio(e);
                const p = posiciones(e).find((x) => x.isin === producto.isin);
                posicion = p ? filaPosicion(p, pat.total, c, e, m, c.corte) : { isin: producto.isin, producto: producto.nombre, abierta: false, nota: "El cliente ya no tiene este producto." };
                if (p)
                    avisos.push(...avisosValor(c, { ...e, lotes: new Map([[p.isin, e.lotes.get(p.isin)]]) }, c.corte, m, "fecha_precio y fuente en posicion_del_cliente"));
            }
            return res({
                producto,
                ficha: producto ? c.ficha(producto.isin) : null,
                busquedas: consultas,
                posicion_del_cliente: posicion,
                ...(termino ? { decisiones_del_banco_sobre_su_sector: decisiones.map((p) => ({ documento: p.documento, fecha_documento: info.get(p.documento)?.fecha ?? null, pagina: p.pagina, ...c.bib.contexto(p) })) } : {}),
                ...(producto ? { decisiones_del_banco_sobre_su_region_o_indice: deZona.map((p) => ({ documento: p.documento, fecha_documento: info.get(p.documento)?.fecha ?? null, pagina: p.pagina, ...c.bib.contexto(p) })) } : {}),
                pasajes: pasajes.map((p) => ({
                    documento: p.documento,
                    titulo: info.get(p.documento)?.titulo,
                    fecha_documento: info.get(p.documento)?.fecha ?? null,
                    pagina: p.pagina,
                    ...c.bib.contexto(p),
                })),
            }, [...pasajes, ...decisiones, ...deZona].map((p) => ({ fichero: info.get(p.documento).fichero, documento: p.documento, pagina: p.pagina })), c.corte, avisos);
        },
    },
];
/** simulate_sale se registra desde tools-v2 (con precios de mercado); esta, sin red, queda para ejecutar(). */
export const SIMULAR_VENTA = HERRAMIENTAS.splice(HERRAMIENTAS.findIndex((h) => h.nombre === "simulate_sale"), 1)[0];
/** «todo», «toda mi cartera», «vender todo»… */
export function esTodo(texto) {
    const n = normalizar(texto);
    return /^((vender|vendo|venta de) )?(todo|toda|todos|todas)( (mi|mis|la|las|los) (cartera|posiciones|productos|fondos))?( entera| completa)?$|^(all|everything)$|^(toda )?(mi |la )?cartera( entera| completa)?$/.test(n);
}
/**
 * simulate_sale. `mercado`: último cierre de mercado de cada producto (lo pide tools-v2); sin él, el precio de la
 * última operación. `hoy`: fecha de la venta simulada (sin ella, la de los datos).
 */
export function simularVentas(c, { isin, participaciones, importe_eur, precio }, mercado, hoy) {
    for (const [k, v] of Object.entries({ participaciones, importe_eur, precio }))
        if (v === 0)
            throw new Error(`${k} tiene que ser mayor que 0.`);
    const fiscal = c.campo("fiscal", "impuesto") ?? "";
    const fechaVenta = hoy && hoy > c.corte ? hoy : c.corte;
    const pie = "La retención es un pago a cuenta; lo que pague al final depende de su declaración de la renta. Para decidir, que hable con su asesor.";
    const precioDe = (p) => {
        const m = mercado?.get(p.isin);
        if (m)
            return { precio: m.precio, fecha: m.fecha, origen: "mercado", fuente: m.fuente, web: m.web, oficial: m.oficial };
        return p.precio === null ? null : { precio: p.precio, fecha: p.fechaPrecio, origen: "ultima_operacion" };
    };
    const irpf = (ganancia, noComputable, integrada, retencion) => {
        const f = fiscalDelAño(c, fechaVenta.slice(0, 4), { ganancia, no_computable: noComputable, integrada, retencion });
        const { notas, ...resto } = f;
        return { irpf: { ...resto, supuestos: SUPUESTOS_IRPF }, notas };
    };
    const fuentes = (ps) => [c.fuenteExcel(), ...[...new Set(ps.filter((x) => x?.origen === "mercado").map((x) => `${x.fuente} (${x.web})`))].map((f) => ({ fichero: f }))];
    if (esTodo(isin)) {
        const avisos = [];
        if (participaciones !== undefined || importe_eur !== undefined || precio !== undefined)
            avisos.push("Con «todo» se simula vender todas las posiciones a su último precio; se ignoran participaciones, importe_eur y precio.");
        const abiertas = posiciones(c.final).map((p) => ({ p, px: precioDe(p) }));
        const sinPrecio = abiertas.filter((x) => x.px === null);
        if (sinPrecio.length)
            avisos.push(`Sin precio conocido, no entran: ${sinPrecio.map((x) => x.p.producto).join(", ")}.`);
        const conPrecio = abiertas.filter((x) => x.px !== null);
        const ventas = conPrecio.map(({ p, px }) => simularVenta(c, p, p.participaciones, px, fiscal, fechaVenta));
        if (!ventas.length)
            throw new Error("El cliente no tiene ahora ningún producto con precio conocido.");
        const deOperacion = conPrecio.filter((x) => x.px.origen === "ultima_operacion").map((x) => x.p.producto);
        avisos.push(deOperacion.length
            ? `Cada producto, al último cierre de mercado disponible (precio, fecha_precio y precio_de), salvo ${deOperacion.join(", ")}, sin precio de mercado, al de su última operación. Con los precios reales del día de la venta las cifras cambiarán.`
            : "Cada producto, al último cierre de mercado disponible (precio, fecha_precio y precio_de); con los precios reales del día de la venta las cifras cambiarán.");
        for (const v of ventas)
            for (const a of v.avisos.slice(1))
                avisos.push(a.startsWith(`${v.datos.producto}:`) ? a : `${v.datos.producto}: ${a}`);
        const suma = (k) => eur(ventas.reduce((s, v) => s + v.datos[k], 0));
        // el bruto, del valor sin redondear, para que coincida con el valor invertido de get_positions
        const bruto = eur(conPrecio.reduce((s, x) => s + x.p.participaciones * x.px.precio, 0));
        const sinRetencion = ventas.some((v) => v.datos.retencion_estimada_eur === null);
        const retencion = sinRetencion ? null : eur(ventas.reduce((s, v) => s + v.datos.retencion_estimada_eur, 0));
        const sinTipo = ventas.filter((v) => v.datos.si_no_se_sabe_el_tipo);
        // los totales con cada hipótesis, para que nadie tenga que sumarlos a mano
        const totalSi = (h) => {
            const r = eur(ventas.reduce((s, v) => s + (v.datos.retencion_estimada_eur ?? v.datos.si_no_se_sabe_el_tipo[h].retencion_estimada_eur), 0));
            const efectivo = eur(bruto - suma("comision_eur") - r);
            return { retencion_estimada_eur: r, efectivo_que_recibiria_eur: efectivo, efectivo_total_tras_vender_eur: eur(efectivo + eur(patrimonio(c.final).efectivo)) };
        };
        if (sinRetencion)
            avisos.push(`No se sabe si ${sinTipo.map((v) => v.datos.producto).join(", ")} ${sinTipo.length > 1 ? "son fondos" : "es un fondo"} (retienen al vender) o ${sinTipo.length > 1 ? "cotizan" : "cotiza"} (ETF, ETC o acción: no retienen): los totales de retención y efectivo van en si_no_se_sabe_el_tipo, con las dos hipótesis. Pregúntale al cliente y da la que toque; no lo calcules tú.`);
        avisos.push("La ganancia total compensa ganancias y pérdidas de todos los productos; la retención se calcula producto a producto.", pie);
        const pat = patrimonio(c.final);
        if (pat.enTransito > 0)
            avisos.push(`Hay ${eur(pat.enTransito)} € en traspasos en curso: no se pueden vender hasta que lleguen al fondo de destino.`);
        const fechas = ventas.map((v) => v.datos.fecha_precio).sort();
        const ganancia = eur(bruto - suma("comision_eur") - suma("coste_fifo_eur"));
        const nc = ventas.reduce((s, v) => s + v.noComputable, 0);
        const integrada = ventas.reduce((s, v) => s + v.integrada, 0);
        const { irpf: irpf_orientativo, notas } = irpf(ganancia, nc, integrada, retencion ?? 0);
        if (sinRetencion)
            notas.push("En irpf_orientativo, la retención de los productos sin ficha se cuenta como 0.");
        return res({
            productos: ventas.map(({ datos: { lotes_que_salen, regla_fiscal_de_la_cuenta, ...d } }) => d),
            importe_bruto_eur: bruto,
            comision_eur: suma("comision_eur"),
            coste_fifo_eur: suma("coste_fifo_eur"),
            ganancia_estimada_eur: ganancia,
            perdida_no_computable_estimada_eur: eur(nc),
            ...(integrada < -0.005 ? { perdida_de_recompra_que_se_integraria_eur: eur(integrada) } : {}),
            retencion_estimada_eur: retencion,
            efectivo_que_recibiria_eur: retencion === null ? null : eur(bruto - suma("comision_eur") - retencion),
            efectivo_que_ya_tiene_eur: eur(pat.efectivo),
            efectivo_total_tras_vender_eur: retencion === null ? null : eur(eur(bruto - suma("comision_eur") - retencion) + eur(pat.efectivo)),
            ...(sinRetencion ? { si_no_se_sabe_el_tipo: { productos: sinTipo.map((v) => v.datos.isin), si_son_fondos: totalSi("si_es_fondo"), si_cotizan: totalSi("si_cotiza") } } : {}),
            irpf_orientativo,
            regla_fiscal_de_la_cuenta: fiscal || null,
        }, fuentes(conPrecio.map((x) => x.px)), fechas[fechas.length - 1], [...avisos, ...notas]);
    }
    const id = idProducto(c, isin);
    const p = posiciones(c.final).find((x) => x.isin === id);
    if (!p)
        throw new Error(`«${isin}» no es ningún producto que el cliente tenga ahora (ya lo vendió o traspasó).`);
    const px = precio !== undefined ? { precio, fecha: null, origen: "indicado" } : precioDe(p);
    if (!px)
        throw new Error(`No hay precio conocido de ${p.producto}; se puede simular indicando un precio supuesto.`);
    const avisos = [];
    if (participaciones !== undefined && importe_eur !== undefined)
        avisos.push("Se han pasado participaciones e importe: se usan las participaciones.");
    let q = participaciones ?? (importe_eur !== undefined ? importe_eur / px.precio : p.participaciones);
    if (q > p.participaciones + EPS) {
        avisos.push(`Solo tiene ${q6(p.participaciones)} participaciones; se simula vender todas.`);
        q = p.participaciones;
    }
    const v = simularVenta(c, p, q, px, fiscal, fechaVenta);
    const { irpf: irpf_orientativo, notas } = irpf(v.datos.ganancia_estimada_eur, v.noComputable, v.integrada, v.datos.retencion_estimada_eur ?? 0);
    if (v.datos.retencion_estimada_eur === null)
        notas.push("En irpf_orientativo, la retención de este producto se cuenta como 0.");
    return res({ ...v.datos, irpf_orientativo }, fuentes([px]), px.fecha ?? c.corte, [...avisos, ...v.avisos, pie, ...notas]);
}
/**
 * Porcentaje de retención de los fondos según el texto fiscal de la cuenta. Vale el % cuya palabra más cercana
 * no es de un coste (comisión, gestión, custodia) y cuyo producto más cercano es «fondo», no ETF/ETC.
 */
export function retencionFondos(texto) {
    const claves = [...texto.matchAll(/fondos?|\bETFs?\b|\bETCs?\b|retenci[oó]n|comisi[oó]n|gesti[oó]n|custodia/gi)].map((m) => ({
        k: normalizar(m[0]),
        ini: m.index,
        fin: m.index + m[0].length,
    }));
    const dist = (a, b) => (a.fin <= b.ini ? b.ini - a.fin : a.ini >= b.fin ? a.ini - b.fin : 0);
    let mejor = null;
    for (const m of texto.matchAll(/(\d+(?:[.,]\d+)?)\s*%/g)) {
        const pos = { ini: m.index, fin: m.index + m[0].length };
        const cercanas = [...claves].sort((a, b) => dist(a, pos) - dist(b, pos));
        if (!cercanas.length || /comision|gestion|custodia/.test(cercanas[0].k))
            continue;
        const producto = cercanas.find((x) => /fondo|etf|etc/.test(x.k));
        if (producto && !producto.k.startsWith("fondo"))
            continue;
        const d = dist(cercanas.find((x) => /fondo|retencion/.test(x.k)) ?? cercanas[0], pos);
        if (!mejor || d < mejor.d)
            mejor = { tasa: Number(m[1].replace(",", ".")) / 100, d };
    }
    return mejor?.tasa ?? null;
}
/** Las filas de las capturas se citan con su fichero, no con el del Excel. */
function separarFuentes(c, fuentes) {
    if (!c.origenDeFila.size && !c.otros.length)
        return fuentes;
    const out = [];
    for (const f of fuentes) {
        if (f.fichero !== c.fichero || f.documento) {
            out.push(f);
            continue;
        }
        if (!f.filas) {
            if (c.fichero)
                out.push(f);
            for (const o of new Set([...c.otros, ...c.origenDeFila.values()]))
                out.push({ fichero: o });
            continue;
        }
        const porFichero = new Map();
        for (const x of f.filas) {
            const r = c.filaReal(x);
            porFichero.set(r.fichero, [...(porFichero.get(r.fichero) ?? []), r.fila]);
        }
        for (const [o, filas] of porFichero)
            out.push({ fichero: o, filas });
    }
    return out;
}
/** Lo que se puede hacer sin movimientos: el resumen y buscar en los PDF. */
const SIN_MOVIMIENTOS = new Set(["get_overview", "search_documents", "get_bank_view"]);
export function exigirMovimientos(c, nombre, args) {
    if (c.movs.length)
        return;
    if (SIN_MOVIMIENTOS.has(nombre) && !(nombre === "get_bank_view" && args?.isin))
        return;
    throw new Error(`No hay movimientos cargados. ${SIN_DATOS}`);
}
export const SIN_DATOS = "Pide al cliente sus ficheros (el Excel o CSV de movimientos y los PDF del banco, con la ruta de cada uno en su ordenador; si no la sabe, find_files los busca) y cárgalos con load_files, o una captura de sus posiciones y cárgala con load_positions. Si tiene un certificado o extracto de posiciones (ISIN, participaciones y valor), léelo y, cuando el cliente lo confirme, cárgalo con load_positions; no calcules valores por tu cuenta. Para probar, load_example carga una cartera de ejemplo.";
/** Los avisos sobre los datos van con todas las herramientas (get_overview ya los trae todos). */
export function conAvisos(c, nombre, r0) {
    const r0b = CON_CAPTURAS.has(nombre) && c.avisosCapturas.length ? { ...r0, avisos: [...r0.avisos, ...c.avisosCapturas] } : r0;
    const r = { ...r0b, fuentes: separarFuentes(c, r0b.fuentes), ...(c.otros.length ? { datos: conFicheros(c, r0b.datos), avisos: r0b.avisos.map((a) => c.citarFilas(a)) } : {}) };
    if (nombre === "get_overview" || !c.avisosDatos.length)
        return r;
    const extra = c.avisosDatos.slice(0, 5);
    if (c.avisosDatos.length > 5)
        extra.push(`Y ${c.avisosDatos.length - 5} avisos más sobre los datos en get_overview.`);
    return { ...r, avisos: [...new Set([...r.avisos, ...extra])] };
}
/** Con varios ficheros de movimientos, cada «fila» de la respuesta dice de qué fichero es. */
function conFicheros(c, x, clave = "") {
    if (typeof x === "number" && clave.startsWith("fila")) {
        const r = c.filaReal(x);
        return `${r.fila} de ${r.fichero}`;
    }
    if (Array.isArray(x))
        return x.map((y) => conFicheros(c, y, clave));
    if (x && typeof x === "object")
        return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, conFicheros(c, v, k)]));
    return x;
}
const CON_CAPTURAS = new Set(["get_overview", "get_positions", "get_performance", "get_realized_gains", "simulate_sale"]);
/** Ejecuta una herramienta validando sus argumentos. */
export function ejecutar(c, nombre, args, m) {
    const h = [...HERRAMIENTAS, SIMULAR_VENTA].find((x) => x.nombre === nombre);
    if (!h)
        throw new Error(`Herramienta desconocida: ${nombre}`);
    const parsed = z.object(h.esquema).parse(args ?? {});
    exigirMovimientos(c, nombre, parsed);
    return conAvisos(c, nombre, h.ejecutar(c, parsed, m));
}
export { normalizar, EPS };
