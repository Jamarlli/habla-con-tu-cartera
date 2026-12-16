import { TIPOS } from "./types.js";
export function normalizar(s) {
    return s
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}
/** Columna lógica → nombres de cabecera aceptados (ya normalizados). */
const SINONIMOS = {
    fecha: ["fecha", "fecha operacion", "fecha valor", "date"],
    tipo: ["tipo", "tipo operacion", "operacion", "tipo de operacion", "tipo de movimiento", "movimiento", "type"],
    isin: ["isin", "codigo isin", "symbol"], // «symbol» (Trade Republic) solo vale si trae un ISIN
    producto: ["producto", "nombre", "instrumento", "fondo", "descripcion", "concepto", "product", "name"],
    participaciones: ["participaciones", "titulos", "unidades", "acciones", "cantidad", "shares", "units", "quantity"],
    precio: ["precio", "valor liquidativo", "vl", "precio unitario", "price"],
    divisa: ["divisa", "moneda", "currency", "ccy"],
    importe: ["importe", "importe bruto", "efectivo", "amount"],
    comision: ["comision", "comisiones", "gastos", "fee", "fees"],
    retencion: ["retencion irpf", "retencion", "retenciones", "irpf", "withholding", "tax"],
    saldo: ["saldo efectivo", "saldo", "saldo cuenta", "balance"],
};
/**
 * Si una cabecera no coincide exacta, se busca un sinónimo como palabras sueltas dentro de ella
 * («Fecha de operación», «Nº de participaciones», «Importe comisión»). Cuando caben dos columnas,
 * gana la primera de esta lista: «Importe comisión» es la comisión y «Saldo efectivo», el saldo.
 */
const PRIORIDAD = ["saldo", "comision", "retencion", "isin", "fecha", "tipo", "participaciones", "precio", "divisa", "producto", "importe"];
/** Cabeceras que contienen un sinónimo pero no son esa columna. */
const NO_ES = {
    importe: /\b(movimiento|saldo|divisa|moneda|cambio)\b/,
    // «Importe en divisa» o «Efectivo en divisa» no; «Divisa importe» sí
    divisa: /^(importe|precio|efectivo|valor|contravalor|saldo)\b|\b(cambio|bruto|neto)\b|\ben (divisa|moneda)\b/,
    tipo: /\b(cambio|activo|producto|instrumento|fondo|valor|cuenta|account|interes|efectivo|importe|divisa|moneda)\b/,
    saldo: /\b(participaciones|titulos|acciones|unidades)\b/,
    participaciones: /\bsaldo\b/,
};
/** Si no hay otra columna de importe, vale la que va en divisa («Importe en divisa», «Importe en moneda de la cuenta»). */
const NO_ES_ULTIMO_RECURSO = { ...NO_ES, importe: /\b(movimiento|saldo|cambio)\b/ };
/** Columna lógica a la que corresponde una cabecera, o null. */
function columnaDe(cabecera, exacta, noEs = NO_ES) {
    const n = normalizar(cabecera);
    if (!n)
        return null;
    for (const logica of PRIORIDAD) {
        if (noEs[logica]?.test(n))
            continue;
        if (SINONIMOS[logica].some((s) => (exacta ? n === s : ` ${n} `.includes(` ${s} `))))
            return logica;
    }
    return null;
}
/** ¿Es esta fila la cabecera de una hoja de movimientos? Fecha, tipo y alguna cifra (importe, participaciones o precio). */
export function esCabecera(celdas) {
    if (esDegiro(Array.from(celdas, (c) => String(c ?? ""))))
        return true;
    const cols = new Set(celdas.map((c) => columnaDe(String(c ?? ""), true) ?? columnaDe(String(c ?? ""), false) ?? columnaDe(String(c ?? ""), false, NO_ES_ULTIMO_RECURSO)));
    return cols.has("fecha") && cols.has("tipo") && (cols.has("importe") || cols.has("participaciones") || cols.has("precio"));
}
const TIPO_POR_TEXTO = {
    ingreso: "Ingreso",
    aportacion: "Ingreso",
    deposito: "Ingreso",
    "transferencia recibida": "Ingreso",
    retirada: "Retirada",
    reintegro: "Retirada",
    "transferencia emitida": "Retirada",
    compra: "Compra",
    suscripcion: "Compra",
    venta: "Venta",
    reembolso: "Venta",
    "traspaso salida": "Traspaso salida",
    "traspaso de salida": "Traspaso salida",
    "traspaso entrada": "Traspaso entrada",
    "traspaso de entrada": "Traspaso entrada",
    dividendo: "Dividendo",
    dividendos: "Dividendo",
    cupon: "Dividendo",
    interes: "Dividendo",
    intereses: "Dividendo",
    gasto: "Gasto",
    gastos: "Gasto",
    comision: "Gasto",
    "comision de custodia": "Gasto",
    custodia: "Gasto",
    referral: "Dividendo", // bono de invitación (Trade Republic): un rendimiento, no dinero aportado
};
/** Si no coincide exacto, por palabras: «Suscripción fondos», «Ingreso por transferencia», «Buy», «Reembolso por traspaso». */
const TIPO_POR_PALABRAS = [
    [/\b(intereses|interes) (deudores?|de descubierto|de demora|negativos?)\b|\b(debit|overdraft|negative) interest\b/, "Gasto"],
    [/^(impuestos?|tasa)\b.*\b(transacciones|itf|timbre|actos)\b|\bstamp duty\b|\bftt\b/, "Gasto"],
    [/^(cargo (por |de )?)?(retencion|retenciones|withholding|irpf|impuestos?)\b/, "Retención"],
    // Trade Republic: TRANSFER_INSTANT_INBOUND, TRANSFER_OUTBOUND… (dinero, no valores)
    [/^transfer( instant)? inbound$/, "Ingreso"],
    [/^transfer( instant)? outbound$/, "Retirada"],
    [/\btraspaso\b.*\b(salida|reembolso|emitido|origen)\b|\b(reembolso|venta)\b.*\btraspaso\b|\btransfer out\b/, "Traspaso salida"],
    [/\btraspaso\b.*\b(entrada|suscripcion|recibido|destino)\b|\b(suscripcion|compra)\b.*\btraspaso\b|\btransfer in\b/, "Traspaso entrada"],
    [/\b(dividendos?|cupon(es)?|intereses|interes|dividend|dividends|coupon|interest)\b/, "Dividendo"],
    [/\b(custodia|comision|comisiones|gastos?|fee|fees|charge)\b/, "Gasto"],
    [/\b(ingreso|aportacion|deposito|transferencia recibida|deposit|contribution)\b/, "Ingreso"],
    [/\b(retirada|reintegro|transferencia emitida|withdrawal|withdraw)\b/, "Retirada"],
    [/\b(venta|reembolso|sell|sale)\b/, "Venta"],
    [/\b(compra|suscripcion|buy|purchase)\b/, "Compra"],
];
/** «Devolución de comisiones», «Abono de gastos»: un gasto en negativo (dinero que vuelve). */
export function esDevolucion(s) {
    return /\b(devolucion|abono|bonificacion|reembolso|retrocesion|refund)( de)?( la| las| los)? (comision|comisiones|gastos?|custodia|irpf|retencion|retenciones|impuestos?)\b|\b(fee|fees|commission|custody|tax) (refund|rebate)\b/.test(normalizar(s));
}
export function tipoDesdeTexto(s) {
    const n = normalizar(s);
    if (esDevolucion(s))
        return /\b(irpf|retencion|retenciones|impuestos?|tax)\b/.test(n) ? "Retención" : "Gasto";
    return TIPO_POR_TEXTO[n] ?? TIPO_POR_PALABRAS.find(([re]) => re.test(n))?.[1] ?? null;
}
export function redondear2(x) {
    // ROUND de Excel: mitad hacia fuera del cero. El 1e-9 corrige 2419.865 → 2419.8649999…
    const s = Math.sign(x);
    return (s * Math.round(Math.abs(x) * 100 + 1e-9)) / 100;
}
export function aNumero(v, aviso, formato = null) {
    if (v === null || v === undefined || v === "")
        return null;
    if (typeof v === "number")
        return Number.isFinite(v) ? v : null;
    const original = String(v).trim();
    let s = original.replace(/\b(EUR|USD|GBP|CHF|euros?)\b/gi, "").replace(/[€$£\s ]/g, "").replace(/[−–]/g, "-");
    let signo = 1;
    if (/^\(.*\)$/.test(s)) {
        signo = -1;
        s = s.slice(1, -1);
    }
    if (s === "")
        return null;
    const comas = (s.match(/,/g) ?? []).length;
    const puntos = (s.match(/\./g) ?? []).length;
    if (comas && puntos) {
        // el último separador es el decimal
        s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
    }
    else if (comas > 1) {
        s = s.replace(/,/g, "");
    }
    else if (comas) {
        // «1,500»: en una hoja en inglés es mil quinientos; si no, coma decimal
        if (formato === "en" && /^-?\d{1,3},\d{3}$/.test(s))
            s = s.replace(",", "");
        else {
            if (formato === null && /^-?[1-9]\d{0,2},\d{3}$/.test(s))
                aviso?.(`«${original}» se lee como ${s.replace(",", ".")} (coma decimal); si eran miles, corrígelo en el Excel.`);
            s = s.replace(",", ".");
        }
    }
    else if (puntos > 1) {
        s = s.replace(/\./g, "");
    }
    else if (/^-?[1-9]\d{0,2}\.\d{3}$/.test(s) && formato !== "en") {
        // «1.234»: en una hoja en español son miles («0.500» siempre es decimal)
        s = s.replace(".", "");
        if (formato === null)
            aviso?.(`«${original}» se lee como ${s} (punto de miles); si era un decimal, corrígelo en el Excel.`);
    }
    const n = Number(s);
    return Number.isFinite(n) ? signo * n : null;
}
/** La otra lectura posible de un número ambiguo en texto («1.234» → 1,234; «1,500» → 1500), o null si no lo es. */
function otraLectura(v, formato) {
    if (typeof v !== "string")
        return null;
    const s = v.trim().replace(/\b(EUR|USD|GBP|CHF|euros?)\b/gi, "").replace(/[€$£\s ]/g, "").replace(/[−–]/g, "-").replace(/^\((.*)\)$/, "-$1");
    if (/^-?[1-9]\d{0,2}\.\d{3}$/.test(s) && formato !== "en")
        return Number(s);
    if (/^-?[1-9]\d{0,2},\d{3}$/.test(s) && formato === null)
        return Number(s.replace(",", ""));
    return null;
}
function pad(n) {
    return String(n).padStart(2, "0");
}
function iso(a, m, d) {
    const t = new Date(Date.UTC(a, m - 1, d));
    if (t.getUTCFullYear() !== a || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d)
        return null; // 31/02, 2026-01-99…
    return `${a}-${pad(m)}-${pad(d)}`;
}
/** Fecha de Excel (número de serie), Date, ISO, aaaa/mm/dd o dd/mm/aaaa (también dd/mm/aa y con hora detrás) → aaaa-mm-dd. */
const MESES = {
    ene: 1, jan: 1, feb: 2, mar: 3, abr: 4, apr: 4, may: 5, jun: 6, jul: 7, ago: 8, aug: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12, dec: 12,
};
/** `mdy`: la hoja escribe las fechas a la americana (mes/día/año). */
export function aFecha(v, mdy = false) {
    if (v === null || v === undefined || v === "")
        return null;
    if (typeof v === "number") {
        if (!Number.isFinite(v) || v < 1 || v > 2958465)
            return null;
        const d = new Date(Math.round((v - 25569) * 86400000));
        return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    }
    if (v instanceof Date) {
        return Number.isNaN(v.getTime()) ? null : `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
    }
    const s = String(v).trim();
    const hora = String.raw `(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$`;
    let m = s.match(new RegExp(String.raw `^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})` + hora));
    if (m)
        return iso(+m[1], +m[2], +m[3]);
    m = s.match(new RegExp(String.raw `^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})` + hora));
    if (m) {
        const a = m[3].length === 2 ? 2000 + +m[3] : +m[3];
        return mdy ? iso(a, +m[1], +m[2]) : iso(a, +m[2], +m[1]);
    }
    // 15-mar-2025, 15 mar 2025
    m = normalizar(s).match(/^(\d{1,2}) ([a-z]{3})[a-z]* (\d{4}|\d{2})\b/);
    if (m && MESES[m[2]])
        return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], MESES[m[2]], +m[1]);
    return null;
}
/** Clave interna con la fila real de la hoja (la pone el lector del Excel; las filas en blanco no cuentan). */
export const FILA = "__fila";
/**
 * Convierte las filas de la hoja (objetos cabecera → valor) en movimientos.
 * `filaCabecera` es el número de fila de la cabecera en la hoja (normalmente 1).
 */
/**
 * «Transacciones» de Degiro: sin columna de tipo; el signo de «Número» dice si es compra o venta.
 * Cabecera (ES): Fecha, Hora, Producto, ISIN, Bolsa de referencia, Centro de ejecución, Número, Precio, , Valor local, , Valor EUR, Tipo de cambio, Comisión AutoFX, Costes de transacción y/o externos EUR, Total EUR, ID Orden.
 */
const DEGIRO = {
    numero: ["numero", "number", "quantity", "aantal", "anzahl", "quantita", "quantite"],
    valor: ["valor eur", "value eur", "waarde eur", "wert eur", "valore eur", "valeur eur"],
    costes: /^(costes|transaction|transactiekosten|transaktionskosten|costi|frais)\b/,
    autofx: /\bautofx\b/,
};
const columnaDegiro = (cabeceras, ok) => cabeceras.find((c) => ok(normalizar(c)));
export function esDegiro(cabeceras) {
    return (!!columnaDegiro(cabeceras, (n) => n === "isin") &&
        !!columnaDegiro(cabeceras, (n) => DEGIRO.numero.includes(n)) &&
        !!columnaDegiro(cabeceras, (n) => DEGIRO.valor.includes(n)) &&
        !cabeceras.some((c) => columnaDe(c, true) === "tipo"));
}
/** Las filas de Degiro, con las columnas de una hoja de movimientos normal (importes en euros). */
function deDegiro(filas, cabeceras) {
    const col = (ok) => columnaDegiro(cabeceras, ok);
    const [fecha, producto, isin, numero, valor, costes, autofx] = [
        col((n) => n === "fecha" || n === "date" || n === "datum" || n === "data"),
        col((n) => ["producto", "product", "produkt", "prodotto", "produit"].includes(n)),
        col((n) => n === "isin"),
        col((n) => DEGIRO.numero.includes(n)),
        col((n) => DEGIRO.valor.includes(n)),
        col((n) => DEGIRO.costes.test(n)),
        col((n) => DEGIRO.autofx.test(n)),
    ];
    const n = (v) => Math.abs(aNumero(v) ?? 0);
    return filas.map((f) => {
        const q = aNumero(numero && f[numero]) ?? 0;
        const importe = n(valor && f[valor]);
        return {
            [FILA]: f[FILA],
            Fecha: fecha ? f[fecha] : null,
            Tipo: q < 0 ? "Venta" : q > 0 ? "Compra" : "",
            ISIN: isin ? f[isin] : null,
            Producto: producto ? f[producto] : null,
            Participaciones: Math.abs(q),
            Precio: q ? importe / Math.abs(q) : null,
            Divisa: "EUR",
            Importe: importe,
            Comisión: n(costes && f[costes]) + n(autofx && f[autofx]),
        };
    });
}
/** El fichero es un extracto de solo efectivo: no sirve para calcular la cartera. */
export class ExtractoEfectivo extends Error {
}
const ES_ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
/** `formatoDado`: el formato de los números si se sabe por el fichero (un CSV con comas va con punto decimal). */
export function leerMovimientos(filas, filaCabecera = 1, formatoDado) {
    const avisos = [];
    let cabeceras = [];
    for (const f of filas)
        for (const k of Object.keys(f))
            if (k !== FILA && !cabeceras.includes(k))
                cabeceras.push(k);
    if (esDegiro(cabeceras)) {
        filas = deDegiro(filas, cabeceras);
        cabeceras = ["Fecha", "Tipo", "ISIN", "Producto", "Participaciones", "Precio", "Divisa", "Importe", "Comisión"];
        avisos.push("Fichero de transacciones de Degiro: el precio es el de cada operación en euros (valor en EUR ÷ número). No trae ingresos, retiradas ni dividendos, que están en el «Estado de cuenta».");
    }
    const columnas = {};
    for (const [exacta, noEs] of [[true, NO_ES], [false, NO_ES], [false, NO_ES_ULTIMO_RECURSO]]) {
        for (const c of cabeceras) {
            if (Object.values(columnas).includes(c))
                continue;
            const logica = columnaDe(c, exacta, noEs);
            if (logica && !columnas[logica])
                columnas[logica] = c;
        }
    }
    const faltan = ["fecha", "tipo"].filter((c) => !columnas[c]);
    if (!columnas.importe && !(columnas.participaciones && columnas.precio))
        faltan.push("importe (o participaciones y precio)");
    if (faltan.length) {
        throw new Error(`La hoja de movimientos no tiene las columnas obligatorias: ${faltan.join(", ")}. Cabeceras encontradas: ${cabeceras.join(", ")}`);
    }
    if (!columnas.isin)
        avisos.push("La hoja no tiene columna ISIN: cada producto se identifica por su nombre.");
    // una columna «symbol» puede traer tickers: lo que no tiene forma de ISIN se trata como vacío
    const isinDeFila = (f) => {
        const t = String((columnas.isin && f[columnas.isin]) ?? "").trim().toUpperCase();
        return normalizar(columnas.isin ?? "") === "symbol" && !ES_ISIN.test(t) ? "" : t;
    };
    // El formato se decide una vez por hoja, mirando todas sus celdas de texto.
    const textos = (cols) => filas.flatMap((f) => cols.map((c) => (columnas[c] ? f[columnas[c]] : null))).filter((x) => typeof x === "string");
    const numeros = textos(["importe", "participaciones", "precio", "comision", "retencion", "saldo"]);
    const en = numeros.filter((t) => /\d,\d{3}\.\d|^\D*-?\d+\.\d{1,2}\D*$/.test(t)).length;
    const es = numeros.filter((t) => /\d\.\d{3},\d|^\D*-?\d+,\d{1,2}\D*$/.test(t)).length;
    // lo que dicen las celdas manda; el formato del fichero (un CSV con comas) solo si las celdas no lo dicen
    const formato = (en > es ? "en" : es > en ? "es" : null) ?? formatoDado ?? null;
    if (formato === "en" && !formatoDado)
        avisos.push("Los números de la hoja vienen en formato inglés (1,234.56): se leen así.");
    const fechasTexto = textos(["fecha"]).map((t) => t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/)).filter((m) => !!m);
    const mdy = fechasTexto.some((m) => +m[2] > 12 && +m[1] <= 12) && !fechasTexto.some((m) => +m[1] > 12);
    if (mdy)
        avisos.push("Las fechas de la hoja van a la americana (mes/día/año): se leen así.");
    // Nombre del producto → ISIN, para las filas que traen el nombre pero no el ISIN.
    const isinDe = new Map();
    for (const f of filas) {
        const i = isinDeFila(f);
        const n = String((columnas.producto && f[columnas.producto]) ?? "").trim();
        if (i && n && !isinDe.has(n))
            isinDe.set(n, i);
    }
    // Hoja con signo: la mayoría de las salidas de dinero (compras, retiradas, gastos) en negativo.
    // Entonces un gasto en positivo es dinero que vuelve.
    let negativas = 0;
    let positivas = 0;
    for (const f of filas) {
        const txt = String((columnas.tipo && f[columnas.tipo]) ?? "");
        const t = tipoDesdeTexto(txt);
        if (!(t === "Compra" || t === "Retirada" || t === "Retención" || (t === "Gasto" && !esDevolucion(txt))))
            continue;
        const x = aNumero(columnas.importe ? f[columnas.importe] : null, undefined, formato) ?? 0;
        if (x < 0)
            negativas++;
        else if (x > 0)
            positivas++;
    }
    const conSigno = negativas > positivas;
    const movimientos = [];
    // para reconocer un extracto de solo efectivo: filas con fecha e importe, con tipo reconocido o no
    let conTipo = 0;
    let sinTipo = 0;
    let comoProducto = 0; // filas sin tipo cuyo texto es el nombre de un fondo («VANGUARD US 500 STOCK INDEX I»)
    const bonos = [];
    const estado = cabeceras.find((c) => ["status", "estado", "estado de la orden"].includes(normalizar(c)));
    const anuladas = [];
    filas.forEach((f, i) => {
        const fila = typeof f[FILA] === "number" ? f[FILA] : filaCabecera + 1 + i;
        const val = (c) => (columnas[c] ? f[columnas[c]] : undefined);
        const avisosFila = [];
        let col = "";
        const num = (c) => {
            col = c;
            return aNumero(val(c), (t) => avisosFila.push({ col, t: `Fila ${fila}: ${t}` }), formato);
        };
        const tipoTxt = String(val("tipo") ?? "").trim();
        const fechaTxt = val("fecha");
        if (!tipoTxt && (fechaTxt === undefined || fechaTxt === null || fechaTxt === ""))
            return; // fila vacía
        // una orden cancelada o rechazada (columna «status» de Scalable, «Estado»…) no es un movimiento
        if (estado && /\b(cancel\w*|rechazad\w*|rejected|anulad\w*|expired|caducad\w*|failed|fallid\w*)\b/.test(normalizar(String(f[estado] ?? "")))) {
            anuladas.push(fila);
            return;
        }
        let tipo = tipoDesdeTexto(tipoTxt);
        if (!tipo && normalizar(tipoTxt) === "traspaso") {
            // «Traspaso» a secas: el signo de las participaciones (o del importe) dice si sale o entra
            const signo = Math.sign(num("participaciones") ?? 0) || Math.sign(num("importe") ?? 0);
            if (signo)
                tipo = signo < 0 ? "Traspaso salida" : "Traspaso entrada";
        }
        const sinValores = !isinDeFila(f) && aNumero(val("participaciones"), undefined, formato) === null && !/\bde (valores|titulos|acciones|participaciones)\b/.test(normalizar(tipoTxt));
        if (!tipo && sinValores && /^(transferencia|transfer|bank transfer|movimiento de efectivo|efectivo)\b/.test(normalizar(tipoTxt))) {
            // «Transferencia», «Transferencia SEPA»: de dinero, no de valores. Si no dice si entra o sale, lo dice el signo.
            const n = normalizar(tipoTxt);
            if (/\b(enviada|enviado|emitida|saliente|realizada|ordenada|outgoing|sent)\b/.test(n))
                tipo = "Retirada";
            else if (/\b(recibida|recibido|entrante|incoming|received)\b/.test(n))
                tipo = "Ingreso";
            else {
                const signo = Math.sign(num("importe") ?? 0);
                if (signo)
                    tipo = signo < 0 ? "Retirada" : "Ingreso";
            }
        }
        const cuenta = aFecha(fechaTxt, mdy) !== null && aNumero(val("importe"), undefined, formato) !== null;
        if (cuenta) {
            if (tipo)
                conTipo++;
            else
                sinTipo++;
            if (!tipo && /\b(index|fund|fondo|sicav|etf|stock|bond|equity)\b/.test(normalizar(tipoTxt)))
                comoProducto++;
        }
        if (!tipo) {
            avisos.push(`Fila ${fila}: tipo de movimiento desconocido «${tipoTxt}»; se ignora, así que su dinero no entra en las cuentas y el efectivo puede no cuadrar. Tipos válidos: ${TIPOS.join(", ")}.`);
            return;
        }
        const fecha = aFecha(fechaTxt, mdy);
        if (!fecha) {
            avisos.push(`Fila ${fila}: fecha no válida «${String(fechaTxt)}»; se ignora.`);
            return;
        }
        const partTxt = num("participaciones");
        let participaciones = partTxt === null ? null : Math.abs(partTxt); // hay bancos que ponen las ventas en negativo
        let precio = num("precio");
        let importe = num("importe");
        const importeConSigno = conSigno && importe !== null; // el signo viene de la hoja, no de un cálculo
        let comision = Math.abs(num("comision") ?? 0);
        // Un número ambiguo («48.123») se decide con la propia fila: participaciones × precio ≈ importe.
        // Solo si alguna combinación cuadra (±2 %); si no, se queda la lectura de la hoja con su aviso.
        const qAlt = otraLectura(val("participaciones"), formato);
        const pAlt = otraLectura(val("precio"), formato);
        const iAlt = otraLectura(val("importe"), formato);
        if (importe !== null && participaciones !== null && precio !== null && (qAlt !== null || pAlt !== null || iAlt !== null)) {
            const qs = [participaciones, ...(qAlt === null ? [] : [Math.abs(qAlt)])];
            const ps = [Math.abs(precio), ...(pAlt === null ? [] : [Math.abs(pAlt)])];
            const is = [Math.abs(importe), ...(iAlt === null ? [] : [Math.abs(iAlt)])];
            const error = ([q, p, i]) => (i ? Math.abs(q * p - i) / i : Infinity);
            const cuadran = qs.flatMap((q) => ps.flatMap((p) => is.map((i) => [q, p, i]))).filter((x) => error(x) <= 0.02);
            // si cuadra una sola lectura, se toma y sobra el aviso; si cuadran varias («1.000 × 10 = 10.000»), sigue siendo dudoso
            if (cuadran.length === 1) {
                [participaciones, precio] = cuadran[0];
                importe = Math.sign(importe) * cuadran[0][2];
                for (let k = avisosFila.length - 1; k >= 0; k--)
                    if (["participaciones", "precio", "importe"].includes(avisosFila[k].col))
                        avisosFila.splice(k, 1);
            }
        }
        if (importe === null && participaciones !== null && precio !== null) {
            importe = redondear2(participaciones * Math.abs(precio));
        }
        if (importe === null && tipo === "Gasto" && comision) {
            importe = comision; // un gasto con la cifra en la columna de comisión
            comision = 0;
        }
        let retencion = Math.abs(num("retencion") ?? 0);
        if (tipo === "Retención") {
            // en una fila de retención la cifra es el importe; si va solo en su columna, se toma de ahí (y no se cuenta dos veces)
            if (!importe && retencion)
                importe = retencion;
            retencion = 0;
        }
        if (importe === null) {
            avisos.push(`Fila ${fila}: sin importe y sin participaciones × precio para calcularlo; se ignora.`);
            return;
        }
        // «Liquidación de intereses» en negativo: se paga, no se cobra. Un dividendo en negativo es una anulación: resta.
        let anulacion = false;
        if (tipo === "Dividendo" && importe < 0) {
            if (/\b(interes|intereses|interest)\b/.test(normalizar(tipoTxt)))
                tipo = "Gasto";
            else
                anulacion = true;
        }
        const devolucion = (tipo === "Gasto" || tipo === "Retención") && (esDevolucion(tipoTxt) || (importeConSigno && importe > 0));
        let estimadas = false;
        if (participaciones === null && precio && ["Compra", "Venta", "Traspaso salida", "Traspaso entrada"].includes(tipo)) {
            participaciones = Math.round((Math.abs(importe) / Math.abs(precio)) * 1e6) / 1e6; // importe / precio
            estimadas = true;
            avisos.push(`Fila ${fila}: sin participaciones; se calculan como importe / precio (${participaciones}).`);
        }
        avisos.push(...avisosFila.map((a) => a.t));
        const producto = String(val("producto") ?? "").trim();
        const isinTxt = isinDeFila(f);
        const necesitaIsin = ["Compra", "Venta", "Traspaso salida", "Traspaso entrada"].includes(tipo);
        const isin = isinTxt || (producto && (necesitaIsin || tipo === "Dividendo") ? (isinDe.get(producto) ?? (necesitaIsin ? producto : null)) : null);
        if (necesitaIsin && !isinTxt && isin && columnas.isin) {
            avisos.push(`Fila ${fila}: ${tipo} sin ISIN; se identifica el producto por su nombre («${producto}»).`);
        }
        if (necesitaIsin && !isin) {
            avisos.push(`Fila ${fila}: ${tipo} sin ISIN; se ignora.`);
            return;
        }
        if (necesitaIsin && (participaciones === null || participaciones === 0)) {
            avisos.push(`Fila ${fila}: ${tipo} sin participaciones válidas; se ignora.`);
            return;
        }
        if (normalizar(tipoTxt) === "referral")
            bonos.push(fila);
        movimientos.push({
            fila,
            fecha,
            tipo,
            isin,
            producto,
            participaciones,
            precio: precio === null ? null : Math.abs(precio),
            divisa: divisa(val("divisa")),
            importe: devolucion || anulacion ? -Math.abs(importe) : Math.abs(importe),
            comision,
            retencion,
            saldoHoja: num("saldo"),
            ...(estimadas ? { estimadas } : {}),
        });
    });
    if (!columnas.isin && !columnas.participaciones && (sinTipo > conTipo || comoProducto > 0))
        throw new ExtractoEfectivo("es un extracto de efectivo: sus movimientos son nombres de fondos o conceptos con su importe, sin ISIN ni participaciones, así que no sirve para calcular la cartera. Carga los PDF sin este fichero y, si tienes un certificado o extracto de posiciones (ISIN, participaciones y valor), pasa sus posiciones con load_positions. Si es de MyInvestor, el fichero de operaciones de fondos con ISIN se descarga del portal de Inversis, que custodia sus fondos (inversis.com/cbmyinvestor, con el mismo usuario → Inversiones → Fondos → Operaciones y consultas → Consultar operaciones, desde la fecha de apertura): ese sí se puede cargar con load_files.");
    if (anuladas.length)
        avisos.push(`Filas ${anuladas.join(", ")}: órdenes canceladas o rechazadas; no cuentan.`);
    if (bonos.length)
        avisos.push(`Filas ${bonos.join(", ")}: REFERRAL se ha contado como rendimiento (bono de invitación), no como dinero aportado.`);
    // Hoja de lo más reciente a lo más antiguo (por mayoría de filas, por si alguna va suelta):
    // dentro de un mismo día, la fila de abajo es la anterior.
    const porFila = [...movimientos].sort((a, b) => a.fila - b.fila);
    let bajan = 0;
    let suben = 0;
    porFila.forEach((m, i) => {
        if (i && m.fecha < porFila[i - 1].fecha)
            bajan++;
        if (i && m.fecha > porFila[i - 1].fecha)
            suben++;
    });
    const descendente = bajan > suben;
    const s = descendente ? -1 : 1;
    movimientos.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : s * (a.fila - b.fila)));
    return { movimientos, avisos, columnas };
}
function divisa(v) {
    const t = String(v ?? "").trim();
    if (!t || /^(€|eur|euros?)$/i.test(t))
        return "EUR";
    return t.toUpperCase();
}
/** Hoja «Cuenta» como filas [clave, valor] → objeto. */
export function leerCuenta(filas) {
    const out = {};
    for (const f of filas) {
        if (!f || f.length < 2)
            continue;
        const k = String(f[0] ?? "").trim();
        let v = f[1];
        if (!k || v === null || v === undefined || v === "")
            continue;
        if (typeof v === "number" && /fecha/i.test(k))
            v = aFecha(v);
        out[k] = String(v).trim();
    }
    return out;
}
