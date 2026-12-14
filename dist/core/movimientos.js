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
const OBLIGATORIAS = ["fecha", "tipo", "importe"];
/** ¿Es esta fila la cabecera de una hoja de movimientos? Basta con fecha y tipo; el importe puede faltar y calcularse. */
export function esCabecera(celdas) {
    const n = new Set(celdas.map((c) => normalizar(String(c ?? ""))));
    return ["fecha", "tipo"].every((k) => SINONIMOS[k].some((s) => n.has(s)));
}
const TIPO_POR_TEXTO = {
    ingreso: "Ingreso",
    aportacion: "Ingreso",
    deposito: "Ingreso",
    retirada: "Retirada",
    reintegro: "Retirada",
    compra: "Compra",
    suscripcion: "Compra",
    venta: "Venta",
    reembolso: "Venta",
    "traspaso salida": "Traspaso salida",
    "traspaso de salida": "Traspaso salida",
    "traspaso entrada": "Traspaso entrada",
    "traspaso de entrada": "Traspaso entrada",
};
export function tipoDesdeTexto(s) {
    return TIPO_POR_TEXTO[normalizar(s)] ?? null;
}
export function redondear2(x) {
    // ROUND de Excel: mitad hacia fuera del cero. El 1e-9 corrige 2419.865 → 2419.8649999…
    const s = Math.sign(x);
    return (s * Math.round(Math.abs(x) * 100 + 1e-9)) / 100;
}
function aNumero(v) {
    if (v === null || v === undefined || v === "")
        return null;
    if (typeof v === "number")
        return Number.isFinite(v) ? v : null;
    let s = String(v).trim().replace(/[€\s]/g, "");
    if (s === "")
        return null;
    // 1.234,56 → 1234.56 ; 1234,56 → 1234.56 ; 1234.56 se queda
    if (s.includes(","))
        s = s.replace(/\./g, "").replace(",", ".");
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
}
function pad(n) {
    return String(n).padStart(2, "0");
}
/** Fecha de Excel (número de serie), Date, ISO o dd/mm/aaaa → aaaa-mm-dd. */
export function aFecha(v) {
    if (v === null || v === undefined || v === "")
        return null;
    if (typeof v === "number") {
        const ms = Math.round((v - 25569) * 86400000);
        const d = new Date(ms);
        return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    }
    if (v instanceof Date) {
        return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
    }
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m)
        return `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (m)
        return `${m[3]}-${pad(+m[2])}-${pad(+m[1])}`;
    return null;
}
/**
 * Convierte las filas de la hoja (objetos cabecera → valor) en movimientos.
 * `filaCabecera` es el número de fila de la cabecera en la hoja (normalmente 1).
 */
export function leerMovimientos(filas, filaCabecera = 1) {
    const avisos = [];
    const cabeceras = new Set();
    for (const f of filas)
        for (const k of Object.keys(f))
            cabeceras.add(k);
    const columnas = {};
    for (const [logica, nombres] of Object.entries(SINONIMOS)) {
        for (const nombre of nombres) {
            const encontrada = [...cabeceras].find((c) => normalizar(c) === nombre);
            if (encontrada) {
                columnas[logica] = encontrada;
                break;
            }
        }
    }
    const faltan = OBLIGATORIAS.filter((c) => !columnas[c]);
    if (faltan.length) {
        throw new Error(`La hoja de movimientos no tiene las columnas obligatorias: ${faltan.join(", ")}. Cabeceras encontradas: ${[...cabeceras].join(", ")}`);
    }
    const movimientos = [];
    filas.forEach((f, i) => {
        const fila = filaCabecera + 1 + i;
        const val = (c) => (columnas[c] ? f[columnas[c]] : undefined);
        const tipoTxt = String(val("tipo") ?? "").trim();
        const fechaTxt = val("fecha");
        if (!tipoTxt && (fechaTxt === undefined || fechaTxt === ""))
            return; // fila vacía
        const tipo = tipoDesdeTexto(tipoTxt);
        if (!tipo) {
            avisos.push(`Fila ${fila}: tipo de movimiento desconocido «${tipoTxt}»; se ignora. Tipos válidos: ${TIPOS.join(", ")}.`);
            return;
        }
        const fecha = aFecha(fechaTxt);
        if (!fecha) {
            avisos.push(`Fila ${fila}: fecha no válida «${String(fechaTxt)}»; se ignora.`);
            return;
        }
        const participaciones = aNumero(val("participaciones"));
        const precio = aNumero(val("precio"));
        let importe = aNumero(val("importe"));
        if (importe === null && participaciones !== null && precio !== null) {
            importe = redondear2(participaciones * precio);
        }
        if (importe === null) {
            avisos.push(`Fila ${fila}: sin importe y sin participaciones × precio para calcularlo; se ignora.`);
            return;
        }
        const isinTxt = String(val("isin") ?? "").trim().toUpperCase();
        const isin = isinTxt || null;
        const necesitaIsin = tipo !== "Ingreso" && tipo !== "Retirada";
        if (necesitaIsin && !isin) {
            avisos.push(`Fila ${fila}: ${tipo} sin ISIN; se ignora.`);
            return;
        }
        if (necesitaIsin && (participaciones === null || participaciones <= 0)) {
            avisos.push(`Fila ${fila}: ${tipo} sin participaciones válidas; se ignora.`);
            return;
        }
        movimientos.push({
            fila,
            fecha,
            tipo,
            isin,
            producto: String(val("producto") ?? "").trim(),
            participaciones,
            precio,
            divisa: String(val("divisa") ?? "EUR").trim().toUpperCase() || "EUR",
            importe: Math.abs(importe),
            comision: Math.abs(aNumero(val("comision")) ?? 0),
            retencion: Math.abs(aNumero(val("retencion")) ?? 0),
            saldoHoja: aNumero(val("saldo")),
        });
    });
    // Orden estable por (fecha, fila)
    movimientos.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.fila - b.fila));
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
