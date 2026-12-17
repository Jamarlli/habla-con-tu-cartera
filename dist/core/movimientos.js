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
    producto: ["producto", "nombre", "instrumento", "fondo", "descripcion", "concepto", "product", "name", "description", "valor", "nombre del valor"],
    participaciones: ["participaciones", "titulos", "unidades", "acciones", "cantidad", "shares", "units", "quantity"],
    precio: ["precio", "valor liquidativo", "vl", "precio unitario", "price"],
    divisa: ["divisa", "moneda", "currency", "ccy"],
    importe: ["importe", "importe bruto", "efectivo", "amount"],
    comision: ["comision", "comisiones", "gastos", "fee", "fees", "commission", "commissions"],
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
    // «Valor» o «Nombre del valor» (ING) es el producto; «Valor EUR», «Importe valor»… no
    producto: /^(?!(valor|nombre del valor)$).*\bvalor\b/,
};
/** Columnas que solo se reconocen por su nombre exacto: el tipo de cambio y el importe ya en euros de una fila en otra divisa. */
const CAMBIO = ["fx rate", "fx", "fxrate", "fx rate to base", "fxratetobase", "exchange rate", "tipo de cambio", "tipo cambio", "cambio", "wechselkurs", "tasa de cambio"];
const IMPORTE_EUR = ["valor eur", "importe eur", "importe en eur", "importe en euros", "contravalor", "contravalor eur", "contravalor en euros", "valor en euros", "amount eur", "value eur", "amount in eur", "betrag eur"];
/** Euros que vale aproximadamente una unidad de cada divisa: solo para saber si un tipo de cambio va en un sentido o en el otro. */
const EUR_POR_UNIDAD = {
    USD: 0.9, GBP: 1.17, CHF: 1.05, JPY: 0.006, CAD: 0.65, AUD: 0.6, NZD: 0.55, SEK: 0.088, NOK: 0.085, DKK: 0.134, HKD: 0.115, CNY: 0.125, PLN: 0.23, CZK: 0.04, HUF: 0.0025, MXN: 0.05, BRL: 0.17, SGD: 0.68, ZAR: 0.05, TRY: 0.025,
};
/** Euros por unidad de la divisa según un tipo de cambio que puede venir como «1 USD = x €» o como «1 € = x USD». */
function eurosPorUnidad(divisa, tc) {
    const ref = EUR_POR_UNIDAD[divisa];
    if (!ref)
        return tc;
    return Math.abs(Math.log(tc / ref)) <= Math.abs(Math.log(1 / tc / ref)) ? tc : 1 / tc;
}
/** Dígito de control de un ISIN (ISO 6166): las letras pasan a números (A = 10…) y se aplica Luhn. */
export function isinValido(isin) {
    if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin))
        return false;
    const digitos = isin.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
    let suma = 0;
    for (let i = 0; i < digitos.length; i++) {
        let d = +digitos[digitos.length - 1 - i];
        if (i % 2 === 1) {
            d *= 2;
            if (d > 9)
                d -= 9;
        }
        suma += d;
    }
    return suma % 10 === 0;
}
/** Aviso para un ISIN con forma de ISIN pero con el dígito de control mal. */
export const avisoIsin = (isin, producto) => `El ISIN «${isin}»${producto && producto !== isin ? ` (${producto})` : ""} no es válido: su dígito de control no cuadra. Pide al cliente que lo revise y lo corrija; mientras, ese producto no se puede buscar ni valorar a precio de mercado.`;
/** «Desdoblamiento 4x1», «Split», «Reverse split», «Contrasplit»…: cambian las participaciones, no el coste. */
const SPLIT = /\b(desdoblamiento|split|splits|stock split|aktiensplit|contrasplit|contra split|agrupamiento|agrupacion|reagrupacion|reverse)\b/;
const CONTRASPLIT = /\b(contrasplit|contra split|reverse|agrupamiento|agrupacion|reagrupacion|consolidacion)\b/;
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
/** Columna lógica (fecha, tipo, importe…) → cabecera de la hoja que la lleva. */
export function columnasDe(cabeceras) {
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
    return columnas;
}
/** ¿Es esta fila la cabecera de una hoja de movimientos? Fecha, tipo y alguna cifra (importe, participaciones o precio). */
export function esCabecera(celdas) {
    const textos = Array.from(celdas, (c) => String(c ?? ""));
    if (esDegiro(textos) || esDegiroCuenta(textos))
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
    // planes de ahorro o de inversión periódicos (Scalable, Trade Republic…): cada ejecución es una compra
    [/\b(savings plan|sparplan\w*|plan(es)? de (inversion|ahorro))\b/, "Compra"],
    // reparto de un fondo o ETF e intereses del efectivo: rendimientos, no dinero aportado
    [/\b(distribution|ausschuttung|zinsen)\b/, "Dividendo"],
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
    const hora = String.raw `(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s?[AaPp]\.?\s?[Mm]\.?)?(?:Z|[+-]\d{2}:?\d{2})?)?$`;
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
// Cabecera antigua: «Valor» (en euros, la divisa del bróker) con su divisa en la columna sin nombre de detrás, sin «Valor EUR»
const VALOR_ANTIGUO = ["valor", "value", "waarde", "wert", "valore", "valeur"];
const sinNombre = (c) => c !== undefined && (!c.trim() || c.startsWith("__EMPTY"));
const columnaValor = (cabeceras) => columnaDegiro(cabeceras, (n) => DEGIRO.valor.includes(n)) ?? cabeceras.find((c, i) => VALOR_ANTIGUO.includes(normalizar(c)) && sinNombre(cabeceras[i + 1]));
/** ¿Parece de Degiro (ISIN, número e ID de orden) aunque no se reconozcan sus columnas? */
export const pareceDegiro = (cabeceras) => !!columnaDegiro(cabeceras, (n) => n === "isin") && !!columnaDegiro(cabeceras, (n) => DEGIRO.numero.includes(n)) && !!columnaDegiro(cabeceras, (n) => CUENTA_DEGIRO.orden.includes(n));
export function esDegiro(cabeceras) {
    return (!!columnaDegiro(cabeceras, (n) => n === "isin") &&
        !!columnaDegiro(cabeceras, (n) => DEGIRO.numero.includes(n)) &&
        !!columnaValor(cabeceras) &&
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
        columnaValor(cabeceras),
        col((n) => DEGIRO.costes.test(n)),
        col((n) => DEGIRO.autofx.test(n)),
    ];
    const n = (v) => Math.abs(aNumero(v) ?? 0);
    // en la cabecera antigua la divisa del valor va en la columna de detrás (casi siempre EUR); si no, se convierte con «Tipo de cambio»
    const colDivisa = valor && !DEGIRO.valor.includes(normalizar(valor)) ? cabeceras[cabeceras.indexOf(valor) + 1] : undefined;
    const cambio = col((n) => ["tipo de cambio", "exchange rate", "wisselkoers", "wechselkurs", "tasso di cambio", "taux de change"].includes(n));
    return filas.map((f) => {
        const q = aNumero(numero && f[numero]) ?? 0;
        const importe = n(valor && f[valor]);
        const div = String((colDivisa && f[colDivisa]) ?? "").trim().toUpperCase() || "EUR";
        return {
            [FILA]: f[FILA],
            Fecha: fecha ? f[fecha] : null,
            Tipo: q < 0 ? "Venta" : q > 0 ? "Compra" : "",
            ISIN: isin ? f[isin] : null,
            Producto: producto ? f[producto] : null,
            Participaciones: Math.abs(q),
            Precio: q ? importe / Math.abs(q) : null,
            Divisa: div,
            Importe: importe,
            Comisión: n(costes && f[costes]) + n(autofx && f[autofx]),
            ...(div !== "EUR" && cambio ? { "Tipo de cambio": f[cambio] } : {}),
        };
    });
}
/**
 * «Estado de cuenta» de Degiro (Account.csv). Cabecera (ES): Fecha, Hora, Fecha valor, Producto, ISIN, Descripción, Tipo, Variación, , Saldo, , ID Orden
 * (EN: Date, Time, Value date, Product, ISIN, Description, FX, Change, , Balance, , Order Id; NL: Datum, Tijd, Valutadatum, Product, ISIN, Omschrijving, FX, Mutatie, , Saldo, , Order Id).
 * «Variación» es la divisa y la columna sin nombre de detrás, la cifra; «Tipo» o «FX», el tipo de cambio. La descripción dice qué es:
 * «Compra 8 Vanguard…@13,93 EUR (IE…)», «Ingreso», «Dividendo», «Retención del dividendo», «Costes de transacción…».
 */
const CUENTA_DEGIRO = {
    descripcion: ["descripcion", "description", "omschrijving", "beschreibung", "descrizione"],
    variacion: ["variacion", "change", "mutatie", "anderung", "variazione", "mouvement"],
    orden: ["id orden", "order id", "orderid", "id de orden", "auftragsnummer", "id ordine"],
    saldo: ["saldo", "balance", "kontostand"],
};
const CAB_NORMAL = ["Fecha", "Tipo", "ISIN", "Producto", "Participaciones", "Precio", "Divisa", "Importe", "Tipo de cambio", "Comisión"];
export function esDegiroCuenta(cabeceras) {
    const n = cabeceras.map(normalizar);
    return ["descripcion", "variacion", "orden", "saldo"].every((k) => n.some((c) => CUENTA_DEGIRO[k].includes(c)));
}
/** Las filas del Estado de cuenta de Degiro como las de una hoja normal. `sinOperaciones`: sin compras, ventas ni sus costes (van en Transactions.csv). */
function deDegiroCuenta(filas, cabeceras, sinOperaciones) {
    const col = (ok) => cabeceras.find((c) => ok(normalizar(c)));
    const fecha = col((n) => ["fecha", "date", "datum", "data"].includes(n));
    const producto = col((n) => ["producto", "product", "produkt", "prodotto", "produit"].includes(n));
    const isin = col((n) => n === "isin");
    const descripcion = col((n) => CUENTA_DEGIRO.descripcion.includes(n));
    const variacion = col((n) => CUENTA_DEGIRO.variacion.includes(n));
    const cifra = variacion ? cabeceras[cabeceras.indexOf(variacion) + 1] : undefined;
    const fx = col((n) => n === "tipo" || n === "fx");
    const orden = col((n) => CUENTA_DEGIRO.orden.includes(n));
    let internas = 0;
    let operaciones = 0;
    const out = [];
    // los costes de transacción con el ID de orden de una compra o venta son su comisión (entran en su coste o en su ganancia)
    const ops = new Map();
    const costes = [];
    for (const f of filas) {
        const d = String((descripcion && f[descripcion]) ?? "").trim();
        const n = normalizar(d);
        if (!d && !(fecha && f[fecha]))
            continue;
        const importe = aNumero(cifra && f[cifra]);
        const fila = {
            [FILA]: f[FILA],
            Fecha: fecha ? f[fecha] : null,
            Tipo: d,
            ISIN: isin ? f[isin] : null,
            Producto: producto ? f[producto] : null,
            Divisa: variacion ? f[variacion] : null,
            Importe: importe,
            "Tipo de cambio": fx ? f[fx] : null,
        };
        // cambios de divisa, traspasos con la cuenta de efectivo de flatexDEGIRO Bank, fondos monetarios: dinero que no entra ni sale
        if (/\bcambio de divisa\b|^fx (credit|debit|withdrawal|deposit)\b|\bvaluta (creditering|debitering)\b|\bcurrency (conversion|exchange)\b|\bcash sweep\b|\b(transferir|transfer|overboeking) (desde|a|from|to|van|naar)\b.*\b(cuenta|account|rekening)\b|\b(mercado monetario|money market|geldmarktfonds)\b|\breserv/.test(n)) {
            internas++;
            continue;
        }
        const op = d.match(/^(compra|venta|buy|sell|koop|verkoop|kauf|verkauf|achat|vente)\s+([\d.,]+)\s+.*?@\s*([\d.,]+)\s*([A-Z]{3})?/i);
        const coste = /\b(costes de transaccion|transaction (and or third party )?fees?|transactiekosten|transaktionskosten)\b/.test(n);
        if (sinOperaciones && (op || (coste && orden && f[orden]))) {
            operaciones++;
            continue;
        }
        if (op) {
            fila.Tipo = /^(compra|buy|koop|kauf|achat)$/i.test(op[1]) ? "Compra" : "Venta";
            fila.Participaciones = aNumero(op[2].replace(/\.(?=\d{3}\b)/g, ""));
            fila.Precio = aNumero(op[3]);
            if (orden && f[orden])
                ops.set(String(f[orden]).trim(), fila);
        }
        else if (coste && orden && f[orden]) {
            fila.Tipo = "Gasto";
            costes.push({ fila, orden: String(f[orden]).trim() });
        }
        else if (coste || /\b(conectividad|connection fee|aansluitingskosten|stamp duty|externe kosten|costes externos|external costs)\b/.test(n))
            fila.Tipo = "Gasto";
        else if (/\b(retencion|dividend tax|dividendbelasting|quellensteuer|withholding)\b/.test(n))
            fila.Tipo = "Retención";
        else if (/^(dividendo|dividend|fondsuitkering|distribution|ausschuttung)\b/.test(n))
            fila.Tipo = "Dividendo";
        else if (/^(intereses|interes|interest|rente|zinsen)\b/.test(n))
            fila.Tipo = "Dividendo";
        else if (/\b(ingreso|deposito|deposit|storting|einzahlung)\b/.test(n) && !/\bterugstorting\b/.test(n))
            fila.Tipo = "Ingreso";
        else if (/\b(retirada|withdrawal|terugstorting|auszahlung)\b/.test(n))
            fila.Tipo = "Retirada";
        out.push(fila);
    }
    const juntados = [];
    for (const c of costes) {
        const o = ops.get(c.orden);
        if (!o || String(o.Divisa ?? "") !== String(c.fila.Divisa ?? ""))
            continue;
        o["Comisión"] = Math.abs(Number(o["Comisión"] ?? 0)) + Math.abs(Number(c.fila.Importe ?? 0));
        juntados.push(c.fila[FILA]);
        out.splice(out.indexOf(c.fila), 1);
    }
    const avisos = [
        "Estado de cuenta de Degiro: ingresos, retiradas, dividendos, retenciones y costes salen de la descripción de cada fila" +
            (sinOperaciones ? "." : "; las compras y ventas, también de la descripción (número y precio), con su importe."),
    ];
    if (internas)
        avisos.push(`Estado de cuenta de Degiro: ${internas} filas son cambios de divisa o traspasos internos (con la cuenta de efectivo de flatexDEGIRO Bank o el fondo monetario): no entran ni sacan dinero de la cartera y se omiten.`);
    if (juntados.length)
        avisos.push(`Estado de cuenta de Degiro: los costes de transacción de las filas ${juntados.join(", ")} tienen el ID de orden de una compra o venta y se cuentan como su comisión (en su coste o en su ganancia), no como un gasto aparte.`);
    if (operaciones)
        avisos.push(`Estado de cuenta de Degiro: ${operaciones} filas de compras, ventas o sus costes de transacción se omiten porque ya están en el fichero de transacciones.`);
    return { filas: out, avisos };
}
/** Filas de un fichero que se junta con otro en una sola cuenta: se citan a partir de este número. */
export const FILA_JUNTA = 1_000_000; // por encima de las de las capturas (FILA_CAPTURA × k) y por debajo de FILA_OTRO
/**
 * El Estado de cuenta y las Transacciones de Degiro de la misma cuenta, cargados a la vez, se juntan en una sola hoja:
 * de Transacciones, las compras y ventas (con sus costes); del Estado de cuenta, lo demás. Así nada cuenta dos veces.
 */
export function combinarDegiro(datos) {
    const hojas = [datos.movimientos, ...(datos.otrosMovimientos ?? [])].filter((h) => !!h);
    const cabs = (h) => [...new Set(h.filas.flatMap((f) => Object.keys(f).filter((k) => k !== FILA)))];
    const cuenta = hojas.find((h) => esDegiroCuenta(cabs(h)));
    const trans = hojas.find((h) => esDegiro(cabs(h)));
    if (!cuenta || !trans)
        return datos;
    const deCuenta = deDegiroCuenta(cuenta.filas, cabs(cuenta), true);
    const junta = {
        fichero: trans.fichero,
        hoja: trans.hoja,
        filaCabecera: trans.filaCabecera,
        // el orden de las fechas que dio el cliente para cualquiera de los dos
        ...((trans.fechas ?? cuenta.fechas) ? { fechas: trans.fechas ?? cuenta.fechas } : {}),
        filas: [
            ...deDegiro(trans.filas, cabs(trans)),
            ...deCuenta.filas.map((f) => ({ ...f, [FILA]: FILA_JUNTA + Number(f[FILA] ?? 0) })),
        ],
        avisos: [
            ...(trans.avisos ?? []),
            ...(cuenta.avisos ?? []),
            `${trans.fichero} y ${cuenta.fichero} son de la misma cuenta de Degiro y se juntan: las compras y ventas (con sus costes) salen de ${trans.fichero} y lo demás de ${cuenta.fichero}, cuyas filas se citan como ${FILA_JUNTA.toLocaleString("es-ES")} + su fila (la fila ${FILA_JUNTA + 5} es su fila 5).`,
            ...deCuenta.avisos,
        ],
    };
    const resto = hojas.filter((h) => h !== cuenta && h !== trans);
    const nuevas = [junta, ...resto];
    return { ...datos, movimientos: nuevas[0], otrosMovimientos: nuevas.length > 1 ? nuevas.slice(1) : undefined };
}
/** El fichero es un extracto de solo efectivo: no sirve para calcular la cartera. */
export class ExtractoEfectivo extends Error {
}
const ES_ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
/** Qué hacer si las fechas ambiguas van al revés (en la web, servidor.ts lo cambia por la página de subida). */
export const corregirFechas = (orden) => `hay que volver a cargar solo ese fichero con load_files y fechas: '${orden}'.`;
/**
 * `formatoDado`: el formato de los números si se sabe por el fichero (un CSV con comas va con punto decimal).
 * `fechasDadas`: el orden de día y mes que dio el cliente, para cuando las fechas son ambiguas.
 */
export function leerMovimientos(filas, filaCabecera = 1, formatoDado, fechasDadas) {
    const avisos = [];
    let cabeceras = [];
    for (const f of filas)
        for (const k of Object.keys(f))
            if (k !== FILA && !cabeceras.includes(k))
                cabeceras.push(k);
    if (esDegiro(cabeceras)) {
        filas = deDegiro(filas, cabeceras);
        cabeceras = ["Fecha", "Tipo", "ISIN", "Producto", "Participaciones", "Precio", "Divisa", "Importe", "Comisión", "Tipo de cambio"];
        avisos.push("Fichero de transacciones de Degiro: el precio es el de cada operación en euros (valor en EUR ÷ número). No trae ingresos, retiradas ni dividendos, que están en el «Estado de cuenta» (Account.csv): cárgalo también y se combinan sin contar dos veces las compras.");
    }
    else if (esDegiroCuenta(cabeceras)) {
        const d = deDegiroCuenta(filas, cabeceras, false);
        filas = d.filas;
        cabeceras = [...CAB_NORMAL];
        avisos.push(...d.avisos);
    }
    const columnas = columnasDe(cabeceras);
    const libres = () => cabeceras.filter((c) => !Object.values(columnas).includes(c));
    const colCambio = libres().find((c) => CAMBIO.includes(normalizar(c)));
    const colEur = libres().find((c) => IMPORTE_EUR.includes(normalizar(c)));
    // una segunda columna de retención («Retención en origen» y «Retención IRPF»): se suman; la de origen se da aparte
    const otrasRetenciones = libres().filter((c) => columnaDe(c, false) === "retencion");
    const esOrigen = (c) => /\b(origen|extranjero|extranjera|foreign|source|quellensteuer)\b/.test(normalizar(c));
    const colOrigen = [columnas.retencion, ...otrasRetenciones].find((c) => c && esOrigen(c));
    let totalOrigen = 0;
    const filasOrigen = [];
    const convertidas = [];
    const splits = [];
    const isinesMal = new Map();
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
    // Si ninguna fecha pasa del 12 en el día ni en el mes, valen las dos lecturas: se toma día/mes (la de los bancos y brókers
    // europeos, también con cabeceras en inglés), salvo que el cliente diga otra cosa o la hora vaya con AM/PM, a la americana
    const ejemplo = fechasTexto.find((m) => m[1] !== m[2]);
    const ambiguas = !!ejemplo && !fechasTexto.some((m) => +m[1] > 12 || +m[2] > 12);
    // «3:04 PM», no «3:04 p. m.», que es la hora de las configuraciones en español, con las fechas día/mes
    const ampm = textos(["fecha"]).some((t) => /\d:\d{2}(:\d{2})?\s?[ap]m$/i.test(t.trim()));
    const mdy = ambiguas ? (fechasDadas ? fechasDadas === "mes/dia" : ampm) : fechasTexto.some((m) => +m[2] > 12 && +m[1] <= 12) && !fechasTexto.some((m) => +m[1] > 12);
    const enLetra = (m, md) => {
        const [d, mes] = md ? [+m[2], +m[1]] : [+m[1], +m[2]];
        return `el ${d} de ${["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"][mes - 1]}`;
    };
    const orden = (md) => (md ? "mes/día/año" : "día/mes/año");
    if (ambiguas && fechasDadas)
        avisos.push(`Las fechas de la hoja se leen como ${orden(mdy)}, como se indicó al cargarla: «${ejemplo[0]}» es ${enLetra(ejemplo, mdy)}.`);
    else if (ambiguas) {
        avisos.push(`Las fechas de la hoja son ambiguas: ninguna pasa del 12, así que pueden ser día/mes o mes/día. ${mdy ? "Como la hora va con AM/PM, a la americana, se leen" : "Se leen"} como ${orden(mdy)}: «${ejemplo[0]}» es ${enLetra(ejemplo, mdy)} (al revés sería ${enLetra(ejemplo, !mdy)}). ` +
            `Pregunta al cliente si su banco o bróker las escribe así: si es al revés, las fechas y lo que depende de ellas salen mal y ${corregirFechas(mdy ? "dia/mes" : "mes/dia")}`);
    }
    else {
        if (mdy)
            avisos.push("Las fechas de la hoja van a la americana (mes/día/año): se leen así.");
        const decide = fechasTexto.find((m) => +m[mdy ? 2 : 1] > 12);
        if (fechasDadas && decide && mdy !== (fechasDadas === "mes/dia"))
            avisos.push(`Se indicó leer las fechas como ${fechasDadas === "mes/dia" ? "mes/día" : "día/mes"}, pero «${decide[0]}» solo puede ser ${mdy ? "mes/día" : "día/mes"}: se leen como ${orden(mdy)}.`);
    }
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
        if (SPLIT.test(normalizar(tipoTxt))) {
            const producto = String(val("producto") ?? "").trim();
            splits.push({ fila, fecha: aFecha(fechaTxt, mdy), isin: isinDeFila(f) || isinDe.get(producto) || producto, producto, texto: tipoTxt, q: num("participaciones") });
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
            const isinFila = isinDeFila(f);
            const conParticipaciones = isinFila && aNumero(val("participaciones"), undefined, formato);
            const nombre = String(val("producto") ?? "").trim();
            avisos.push(`Fila ${fila}: tipo de movimiento desconocido «${tipoTxt}»; se ignora, así que su dinero no entra en las cuentas y el efectivo puede no cuadrar.` +
                (conParticipaciones ? ` Como mueve participaciones, las de ${nombre ? `${nombre} (${isinFila})` : isinFila} pueden estar mal: no te fíes de su valor ni de su rentabilidad.` : "") +
                ` Tipos válidos: ${TIPOS.join(", ")}.`);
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
        for (const c of otrasRetenciones)
            retencion += Math.abs(aNumero(f[c], undefined, formato) ?? 0);
        // la retención en origen va en la divisa de la fila: se suma más abajo, ya en euros
        let origen = colOrigen && tipo !== "Retención" ? Math.abs(aNumero(f[colOrigen], undefined, formato) ?? 0) : 0;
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
        if (isin && ES_ISIN.test(isin) && !isinValido(isin) && !isinesMal.has(isin))
            isinesMal.set(isin, producto);
        // en otra divisa: a euros con el importe en euros de la fila o con su tipo de cambio
        let div = divisa(val("divisa"));
        if (div !== "EUR") {
            const eur = colEur ? aNumero(f[colEur], undefined, formato) : null;
            const tc = colCambio ? Math.abs(aNumero(f[colCambio], undefined, formato) ?? 0) : 0;
            const factor = eur !== null && importe ? Math.abs(eur) / Math.abs(importe) : tc ? eurosPorUnidad(div, tc) : null;
            if (factor) {
                convertidas.push({ fila, divisa: div, eurPorUnidad: factor, ...(!(eur !== null && importe) && !EUR_POR_UNIDAD[div] ? { sinComprobar: true } : {}) });
                importe = redondear2(importe * factor);
                if (precio !== null)
                    precio *= factor;
                comision = redondear2(comision * factor);
                retencion = redondear2(retencion * factor);
                origen *= factor;
                div = "EUR";
            }
        }
        if (origen && div === "EUR") {
            totalOrigen += origen;
            filasOrigen.push(fila);
        }
        movimientos.push({
            fila,
            fecha,
            tipo,
            isin,
            producto,
            participaciones,
            precio: precio === null ? null : Math.abs(precio),
            divisa: div,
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
    // Un split en dos filas del mismo producto y día (una quita las viejas y otra pone las nuevas) es uno solo, de proporción nuevas / viejas.
    for (const a of [...splits]) {
        const mismo = splits.filter((b) => b.isin === a.isin && b.fecha === a.fecha);
        const sale = mismo.find((b) => b.q !== null && b.q < 0);
        const entra = mismo.find((b) => b.q !== null && b.q > 0);
        if (mismo.length !== 2 || !sale || !entra || a !== sale)
            continue;
        splits.splice(splits.indexOf(entra), 1);
        sale.par = { fila: entra.fila, quitadas: -sale.q, puestas: entra.q };
    }
    // en orden de fechas, aunque la hoja vaya de lo más reciente a lo más antiguo: cada uno parte de las participaciones que dejó el anterior
    const cuando = (x) => x.fecha ?? "9999";
    splits.sort((a, b) => (cuando(a) < cuando(b) ? -1 : cuando(a) > cuando(b) ? 1 : s * (a.fila - b.fila)));
    for (const sp of splits)
        avisos.push(aplicarSplit(sp, movimientos));
    if (convertidas.length) {
        const col = colEur ? `el importe en euros de la columna «${colEur}»` : `el tipo de cambio de la columna «${colCambio}»`;
        const ej = convertidas[0];
        avisos.push(`Filas ${convertidas.map((c) => c.fila).join(", ")}: en otra divisa; se pasan a euros con ${col} de cada fila (fila ${ej.fila}: 1 ${ej.divisa} = ${ej.eurPorUnidad.toLocaleString("es-ES", { maximumFractionDigits: 6 })} €), también el precio, la comisión y la retención.`);
        const dudosas = convertidas.filter((c) => c.sinComprobar);
        if (dudosas.length)
            avisos.push(`Filas ${dudosas.map((c) => c.fila).join(", ")}: en ${[...new Set(dudosas.map((c) => c.divisa))].join(", ")}, una divisa sin cambio de referencia, así que no se ha podido comprobar el sentido del tipo de cambio: se toma como euros por 1 ${dudosas[0].divisa} (1 ${dudosas[0].divisa} = ${dudosas[0].eurPorUnidad.toLocaleString("es-ES", { maximumFractionDigits: 6 })} €). Si en el fichero es al revés (1 € = x ${dudosas[0].divisa}), los importes en euros de esas filas están mal.`);
    }
    if (colOrigen && totalOrigen)
        avisos.push(`La retención de cada fila suma las columnas ${[columnas.retencion, ...otrasRetenciones].map((c) => `«${c}»`).join(" y ")}. La retención en origen (columna «${colOrigen}») suma ${redondear2(totalOrigen).toLocaleString("es-ES")} € (filas ${filasOrigen.join(", ")}): es la que cuenta para la deducción por doble imposición internacional.`);
    else if (otrasRetenciones.length)
        avisos.push(`La retención de cada fila suma las columnas ${[columnas.retencion, ...otrasRetenciones].map((c) => `«${c}»`).join(" y ")}.`);
    for (const [isin, producto] of isinesMal)
        avisos.push(avisoIsin(isin, producto));
    return { movimientos, avisos, columnas };
}
/** Participaciones de un producto antes de una fecha, según los movimientos de la hoja. */
function participacionesAntes(movs, isin, fecha) {
    let q = 0;
    for (const m of movs) {
        if (m.isin !== isin || m.fecha >= fecha || !m.participaciones)
            continue;
        if (m.tipo === "Compra" || m.tipo === "Traspaso entrada")
            q += m.participaciones;
        if (m.tipo === "Venta" || m.tipo === "Traspaso salida")
            q -= m.participaciones;
    }
    return q;
}
/**
 * Un desdoblamiento (o contrasplit) multiplica las participaciones que había por la proporción y divide su precio:
 * el coste no cambia. La proporción sale del texto («4x1», «1:10») o, si no la dice, de la columna de participaciones.
 */
function aplicarSplit(sp, movs) {
    const quien = sp.producto && sp.producto !== sp.isin ? `${sp.producto} (${sp.isin})` : sp.isin;
    const mal = sp.par ? `Filas ${Math.min(sp.fila, sp.par.fila)} y ${Math.max(sp.fila, sp.par.fila)}: «${sp.texto}»` : `Fila ${sp.fila}: «${sp.texto}»`;
    const noFiarse = `las participaciones de ${quien || "ese producto"} pueden estar mal: no te fíes de su valor ni de su rentabilidad.`;
    if (!sp.fecha || !sp.isin)
        return `${mal} no tiene fecha o producto válidos y no se aplica; ${noFiarse}`;
    const h = participacionesAntes(movs, sp.isin, sp.fecha);
    if (h <= EPS_SPLIT)
        return `${mal}: no había participaciones de ${quien} antes de esa fecha y no se aplica; ${noFiarse}`;
    const n = normalizar(sp.texto);
    const contra = CONTRASPLIT.test(n);
    const m = sp.texto.match(/(\d+(?:[.,]\d+)?)\s*(?:x|×|:|\/|por|for)\s*(\d+(?:[.,]\d+)?)/i);
    let r = null;
    let como = "";
    if (m) {
        const [a, b] = [Number(m[1].replace(",", ".")), Number(m[2].replace(",", "."))];
        if (a > 0 && b > 0 && a !== b) {
            r = contra ? Math.min(a, b) / Math.max(a, b) : Math.max(a, b) / Math.min(a, b);
            como = `proporción ${m[1]}${m[0].includes(":") ? ":" : "x"}${m[2]} del texto`;
        }
    }
    if (r === null && sp.par) {
        r = sp.par.puestas / sp.par.quitadas;
        como = `una fila quita las ${sp.par.quitadas.toLocaleString("es-ES")} participaciones viejas y otra pone ${sp.par.puestas.toLocaleString("es-ES")} nuevas`;
    }
    else if (r === null && sp.q) {
        // participaciones negativas: las que se quitan; en un contrasplit en positivo, las que quedan; si no, las que se añaden
        r = sp.q < 0 ? (h + sp.q) / h : contra ? sp.q / h : (h + sp.q) / h;
        como = sp.q < 0 ? "participaciones que se quitan, de su columna" : contra ? "participaciones que quedan, de su columna" : "participaciones que se añaden, de su columna";
    }
    if (r === null || !(r > 0) || Math.abs(r - 1) < 1e-9)
        return `${mal}: no se sabe la proporción (ni en el texto ni en la columna de participaciones) y no se aplica; ${noFiarse}`;
    for (const x of movs) {
        if (x.isin !== sp.isin || x.fecha >= sp.fecha)
            continue;
        if (x.participaciones !== null)
            x.participaciones = Math.round(x.participaciones * r * 1e6) / 1e6;
        if (x.precio !== null)
            x.precio /= r;
    }
    const fmt = (x) => x.toLocaleString("es-ES", { maximumFractionDigits: 6 });
    return `${mal} de ${quien}: ${contra || r < 1 ? "contrasplit" : "desdoblamiento"} (${como}); las ${fmt(h)} participaciones que había pasan a ${fmt(Math.round(h * r * 1e6) / 1e6)} y el coste no cambia. En las filas anteriores de ese producto, las participaciones se multiplican por ${fmt(r)} y el precio se divide entre ${fmt(r)}.`;
}
const EPS_SPLIT = 1e-6;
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
