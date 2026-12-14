"""Oráculo: recalcula las cifras del reto con Python, por su cuenta, y las deja en test/fixtures/esperado-reto.json.

Se ejecuta a mano (python -I test/oraculo.py) cuando cambian los datos; vitest solo lee el JSON.
"""
import json
import sys
from collections import defaultdict
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

import openpyxl

RAIZ = Path(__file__).resolve().parent.parent
XLSX = RAIZ / "data" / "reto" / "Movimientos de la cartera.xlsx"
SALIDA = RAIZ / "test" / "fixtures" / "esperado-reto.json"
EPS = Decimal("0.000001")


def d(x):
    return Decimal(str(x)) if x is not None else Decimal(0)


def cent(x):
    return float(Decimal(x).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def leer():
    ws = openpyxl.load_workbook(XLSX, data_only=True)["Movimientos"]
    cab = [c.value for c in ws[1]]
    filas = []
    for n, fila in enumerate(ws.iter_rows(min_row=2, values_only=True), start=2):
        r = dict(zip(cab, fila))
        if not r["Tipo"]:
            continue
        r["n"] = n
        r["Fecha"] = r["Fecha"].date()
        filas.append(r)
    filas.sort(key=lambda r: (r["Fecha"], r["n"]))
    return filas


def repasar(filas, hasta=None):
    lotes = defaultdict(list)  # isin -> [[fecha, q, coste]]
    efectivo = Decimal(0)
    aport = retir = Decimal(0)
    ventas, traspasos, transito = [], [], None
    precios = {}
    for r in filas:
        if hasta and r["Fecha"] > hasta:
            break
        t, isin = r["Tipo"], r["ISIN"]
        q, imp, com, ret = d(r["Participaciones"]), d(r["Importe"]), d(r["Comisión"]), d(r["Retención IRPF"])
        if isin and r["Precio"]:
            precios[isin] = (d(r["Precio"]), r["Fecha"])
        if t == "Ingreso":
            efectivo += imp
            aport += imp
        elif t == "Retirada":
            efectivo -= imp
            retir += imp
        elif t == "Compra":
            efectivo -= imp + com
            lotes[isin].append([r["Fecha"], q, imp + com])
        elif t in ("Venta", "Traspaso salida"):
            resto, coste, consumidos = q, Decimal(0), []
            cola = sorted(lotes[isin], key=lambda l: l[0])
            while resto > EPS and cola:
                l = cola[0]
                toma = min(l[1], resto)
                c = l[2] if l[1] - toma <= EPS else l[2] * toma / l[1]
                consumidos.append([l[0], toma, c])
                l[1] -= toma
                l[2] -= c
                resto -= toma
                coste += c
                if l[1] <= EPS:
                    cola.pop(0)
            lotes[isin] = cola
            if t == "Venta":
                efectivo += imp - com - ret
                ventas.append({"fecha": r["Fecha"].isoformat(), "isin": isin, "ganancia": cent(imp - com - coste), "coste": cent(coste)})
            else:
                transito = {"consumidos": consumidos, "q": q, "valor": imp, "coste": coste, "fecha": r["Fecha"]}
                traspasos.append({"fecha": r["Fecha"].isoformat(), "coste": cent(coste), "plusvalia_diferida": cent(imp - coste)})
        elif t == "Traspaso entrada":
            for f0, q0, c0 in transito["consumidos"]:
                lotes[isin].append([f0, q * q0 / transito["q"], c0])
            transito = None
    posiciones = {}
    for isin, ls in lotes.items():
        qt = sum(l[1] for l in ls)
        if qt <= EPS:
            continue
        coste = sum(l[2] for l in ls)
        precio, fp = precios[isin]
        posiciones[isin] = {
            "participaciones": float(qt),
            "coste": cent(coste),
            "valor": cent(qt * precio),
            "fecha_precio": fp.isoformat(),
            "lotes": [{"fecha_compra": l[0].isoformat(), "coste": cent(l[2])} for l in sorted(ls, key=lambda l: l[0])],
        }
    invertido = sum(d(qt["participaciones"]) * precios[i][0] for i, qt in posiciones.items())
    en_transito = transito["valor"] if transito else Decimal(0)
    return {
        "posiciones": posiciones,
        "efectivo": cent(efectivo),
        "aportaciones": cent(aport),
        "retiradas": cent(retir),
        "ventas": ventas,
        "traspasos": traspasos,
        "en_transito": cent(en_transito),
        "patrimonio": cent(invertido + efectivo + en_transito),
    }


def xirr(flujos):
    t0 = flujos[0][1]

    def van(r):
        return sum(x / (1 + r) ** ((f - t0).days / 365) for x, f in flujos)

    lo, hi = -0.99, 10.0
    for _ in range(300):
        mid = (lo + hi) / 2
        if van(lo) * van(mid) <= 0:
            hi = mid
        else:
            lo = mid
    return (lo + hi) / 2


def main():
    filas = leer()
    corte = max(r["Fecha"] for r in filas)
    total = repasar(filas)
    flujos = [(-float(d(r["Importe"])), r["Fecha"]) for r in filas if r["Tipo"] == "Ingreso"]
    flujos += [(float(d(r["Importe"])), r["Fecha"]) for r in filas if r["Tipo"] == "Retirada"]
    flujos.append((total["patrimonio"], corte))
    flujos.sort(key=lambda x: x[1])
    r = xirr(flujos)
    dias = (corte - filas[0]["Fecha"]).days
    salida = {
        "corte": corte.isoformat(),
        "total": total,
        "ganancia": cent(d(total["patrimonio"]) - d(total["aportaciones"]) + d(total["retiradas"])),
        "rentabilidad_periodo": round((1 + r) ** (dias / 365) - 1, 6),
        "dias": dias,
        "a_2026_04_16": repasar(filas, date(2026, 4, 16)),
        "a_2026_08_31": repasar(filas, date(2026, 8, 31)),
    }
    SALIDA.parent.mkdir(parents=True, exist_ok=True)
    SALIDA.write_text(json.dumps(salida, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({k: salida[k] for k in ("corte", "ganancia", "rentabilidad_periodo", "dias")}), file=sys.stderr)


if __name__ == "__main__":
    main()
