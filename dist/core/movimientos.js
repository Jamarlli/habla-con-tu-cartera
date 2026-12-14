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
    tipo: ["tipo", "tipo operacion", "operacion", "tipo de operacion", "type"],
    isin: ["isin", "codigo isin"],
    producto: ["producto", "nombre", "instrumento", "fondo", "descripcion", "concepto", "product"],
    participaciones: ["participaciones", "titulos", "unidades", "acciones", "cantidad", "shares", "units"],
    precio: ["precio", "valor liquidativo", "vl", "precio unitario", "price"],
    divisa: ["divisa", "moneda", "currency"],
    importe: ["importe", "importe bruto", "efectivo", "amount"],
    comision: ["comision", "comisiones", "gastos", "fee", "fees"],
    retencion: ["retencion irpf", "retencion", "retenciones", "irpf", "withholding"],
    saldo: ["saldo efectivo", "saldo", "saldo cuenta", "balance"],
};
/**
 * Si una cabecera no coincide exacta, se busca un sinónimo como palabras sueltas dentro de ella
 * («Fecha de operación», «Nº de participaciones», «Importe comisión»). Cuando caben dos columnas,
 * gana la primera de esta lista: «Importe comisión» es la comisión y «Saldo efectivo», el saldo.
 */
const PRIORIDAD = ["saldo", "comision", "retencion", "isin", "fecha", "tipo", "participaciones", "precio", "divisa", "producto", "importe"];
/** Cabeceras que contienen un sinónimo pero no son esa columna. */
const NO_ES = { importe: /\b(movimiento|saldo)\b/, tipo: /\bcambio\b/ };
/** Columna lógica a la que corresponde una cabecera, o null. */
function columnaDe(cabecera, exacta) {
    const n = normalizar(cabecera);
    if (!n)
        return null;
    for (const logica of PRIORIDAD) {
        if (NO_ES[logica]?.test(n))
            continue;
        if (SINONIMOS[logica].some((s) => (exacta ? n === s : ` ${n} `.includes(` ${s} `))))
            return logica;
    }
    return null;
}
/** ¿Es esta fila la cabecera de una hoja de movimientos? Basta con fecha y tipo; el importe puede faltar y calcularse. */
export function esCabecera(celdas) {
    const cols = new Set(celdas.map((c) => columnaDe(String(c ?? ""), true) ?? columnaDe(String(c ?? ""), false)));
    return cols.has("fecha") && cols.has("tipo");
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
};
export function tipoDesdeTexto(s) {
    return TIPO_POR_TEXTO[normalizar(s)] ?? null;
}
export function redondear2(x) {
    // ROUND de Excel: mitad hacia fuera del cero. El 1e-9 corrige 2419.865 → 2419.8649999…
    const s = Math.sign(x);
    return (s * Math.round(Math.abs(x) * 100 + 1e-9)) / 100;
}
/**
 * Número de una celda. Acepta 1.234,56 (español), 1,234.56 (inglés), 1234,56, signo menos «−» y (500) como negativo.
 * Con un solo punto y tres decimales («1.234») no se sabe: se lee como miles, que es lo español, y se avisa.
 */
export function aNumero(v, aviso) {
    if (v === null || v === undefined || v === "")
        return null;
    if (typeof v === "number")
        return Number.isFinite(v) ? v : null;
    const original = String(v).trim();
    let s = original.replace(/[€$\s ]/g, "").replace(/[−–]/g, "-");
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
    else if (comas) {
        s = comas > 1 ? s.replace(/,/g, "") : s.replace(",", ".");
    }
    else if (puntos > 1) {
        s = s.replace(/\./g, "");
    }
    else if (/^-?\d{1,3}\.\d{3}$/.test(s)) {
        s = s.replace(".", "");
        aviso?.(`«${original}» se lee como ${s} (punto de miles); si era un decimal, corrígelo en el Excel.`);
    }
    const n = Number(s);
    return Number.isFinite(n) ? signo * n : null;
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
export function aFecha(v) {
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
    if (m)
        return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
    return null;
}
/** Clave interna con la fila real de la hoja (la pone el lector del Excel; las filas en blanco no cuentan). */
export const FILA = "__fila";
/**
 * Convierte las filas de la hoja (objetos cabecera → valor) en movimientos.
 * `filaCabecera` es el número de fila de la cabecera en la hoja (normalmente 1).
 */
export function leerMovimientos(filas, filaCabecera = 1) {
    const avisos = [];
    const cabeceras = [];
    for (const f of filas)
        for (const k of Object.keys(f))
            if (k !== FILA && !cabeceras.includes(k))
                cabeceras.push(k);
    const columnas = {};
    for (const exacta of [true, false]) {
        for (const c of cabeceras) {
            if (Object.values(columnas).includes(c))
                continue;
            const logica = columnaDe(c, exacta);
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
    const movimientos = [];
    filas.forEach((f, i) => {
        const fila = typeof f[FILA] === "number" ? f[FILA] : filaCabecera + 1 + i;
        const val = (c) => (columnas[c] ? f[columnas[c]] : undefined);
        const num = (c) => aNumero(val(c), (t) => avisos.push(`Fila ${fila}: ${t}`));
        const tipoTxt = String(val("tipo") ?? "").trim();
        const fechaTxt = val("fecha");
        if (!tipoTxt && (fechaTxt === undefined || fechaTxt === null || fechaTxt === ""))
            return; // fila vacía
        const tipo = tipoDesdeTexto(tipoTxt);
        if (!tipo) {
            avisos.push(`Fila ${fila}: tipo de movimiento desconocido «${tipoTxt}»; se ignora, así que su dinero no entra en las cuentas y el efectivo puede no cuadrar. Tipos válidos: ${TIPOS.join(", ")}.`);
            return;
        }
        const fecha = aFecha(fechaTxt);
        if (!fecha) {
            avisos.push(`Fila ${fila}: fecha no válida «${String(fechaTxt)}»; se ignora.`);
            return;
        }
        const partTxt = num("participaciones");
        const participaciones = partTxt === null ? null : Math.abs(partTxt); // hay bancos que ponen las ventas en negativo
        const precio = num("precio");
        let importe = num("importe");
        if (importe === null && participaciones !== null && precio !== null) {
            importe = redondear2(participaciones * Math.abs(precio));
        }
        if (importe === null) {
            avisos.push(`Fila ${fila}: sin importe y sin participaciones × precio para calcularlo; se ignora.`);
            return;
        }
        const producto = String(val("producto") ?? "").trim();
        const isinTxt = String(val("isin") ?? "").trim().toUpperCase();
        const necesitaIsin = ["Compra", "Venta", "Traspaso salida", "Traspaso entrada"].includes(tipo);
        const isin = isinTxt || (!columnas.isin && producto && (necesitaIsin || tipo === "Dividendo") ? producto : null);
        if (necesitaIsin && !isin) {
            avisos.push(`Fila ${fila}: ${tipo} sin ISIN; se ignora.`);
            return;
        }
        if (necesitaIsin && (participaciones === null || participaciones === 0)) {
            avisos.push(`Fila ${fila}: ${tipo} sin participaciones válidas; se ignora.`);
            return;
        }
        movimientos.push({
            fila,
            fecha,
            tipo,
            isin,
            producto,
            participaciones,
            precio: precio === null ? null : Math.abs(precio),
            divisa: String(val("divisa") ?? "EUR").trim().toUpperCase() || "EUR",
            importe: Math.abs(importe),
            comision: Math.abs(num("comision") ?? 0),
            retencion: Math.abs(num("retencion") ?? 0),
            saldoHoja: num("saldo"),
        });
    });
    // Hoja de lo más reciente a lo más antiguo: dentro de un mismo día, la fila de abajo es la anterior.
    const porFila = [...movimientos].sort((a, b) => a.fila - b.fila);
    const descendente = porFila.length > 1 &&
        porFila[0].fecha > porFila[porFila.length - 1].fecha &&
        porFila.every((m, i) => i === 0 || m.fecha <= porFila[i - 1].fecha);
    const s = descendente ? -1 : 1;
    movimientos.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : s * (a.fila - b.fila)));
    return { movimientos, avisos, columnas };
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
