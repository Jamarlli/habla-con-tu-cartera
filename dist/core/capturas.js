/** Primera fila de las capturas: así nunca chocan con las del Excel. */
export const FILA_CAPTURA = 100000;
export const ficheroCaptura = (cuenta) => `capturas/${cuenta}.json`;
/** Movimientos de las capturas: cada posición entra a su valor el día de la captura, y el efectivo, como efectivo. */
export function movimientosDeCapturas(capturas) {
    const out = [];
    [...capturas]
        .sort((a, b) => a.cuenta.localeCompare(b.cuenta))
        .forEach((c, k) => {
        const base = FILA_CAPTURA * (k + 1);
        const origen = ficheroCaptura(c.cuenta);
        const comun = { divisa: "EUR", comision: 0, retencion: 0, saldoHoja: null, origen };
        c.posiciones.forEach((p, i) => out.push({ ...comun, fila: base + i + 1, fecha: c.fecha, tipo: "Posición inicial", isin: p.isin, producto: p.producto, participaciones: p.participaciones, precio: p.precio, importe: p.valor_eur, ...(p.fecha_precio < c.fecha ? { fechaPrecio: p.fecha_precio } : {}) }));
        if (c.efectivo_eur)
            out.push({ ...comun, fila: base, fecha: c.fecha, tipo: "Efectivo inicial", isin: null, producto: "", participaciones: null, precio: null, importe: c.efectivo_eur });
    });
    return out;
}
