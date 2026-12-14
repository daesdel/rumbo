# -*- coding: utf-8 -*-
"""
irpf.py  ·  Los movimientos para la declaración de la renta (CSV)
==================================================================
Un CSV con una fila por movimiento: lo que se necesita para el IRPF (importe
bruto, impuesto, comisión, neto, unidades y el resultado FIFO de las ventas).

El país de la retención se da si se sabe: primero el que se haya anotado en el
movimiento (`paisRetencion`), luego el del producto (`pais`) y, si no hay
ninguno, el que se deduce del ISIN o del ticker. La columna `pais_retencion_origen`
dice de dónde sale: `movimiento`, `producto` o `sugerido`. Si no se sabe, va vacío.
"""

import csv
import io
import re

# Etiquetas de tipo de movimiento tal y como se leen en el extracto.
TIPOS = {
    "compra": "Compra", "venta": "Venta", "dividendo": "Dividendo o cupón",
    "interes": "Interés", "comision": "Comisión", "impuesto": "Impuesto",
    "deposito": "Depósito", "retirada": "Retirada", "transferencia": "Transferencia",
    "traspaso": "Traspaso", "cambio_divisa": "Cambio de divisa",
    "entrega": "Entrega (escisión)", "reclasifica": "Reclasificación", "saldo": "Saldo",
}

# Tipos cuyo importe guardado es el NETO de una operación con impuestos y comisión.
CON_BRUTO = ("compra", "venta", "dividendo", "interes", "entrega")

# Sufijo del ticker → país (los mercados europeos; sin sufijo = EE. UU. en acciones).
SUFIJO_PAIS = {"PA": "FR", "DE": "DE", "F": "DE", "MI": "IT", "MC": "ES", "L": "GB",
               "MU": "DE", "HA": "DE", "AS": "NL", "BR": "BE", "SW": "CH", "VX": "CH",
               "LS": "PT"}

CABECERA = ("fecha", "tipo", "producto", "id_producto", "identificador", "cuenta",
            "contrapartida", "broker", "propietario", "unidades", "importe_bruto",
            "impuesto", "comision", "total_neto", "coste_fifo", "resultado", "moneda",
            "importe_original", "tipo_cambio", "pais_retencion", "pais_retencion_origen",
            "nota")


def _es_isin(s):
    """Un ISIN: dos letras del país, nueve alfanuméricos y un dígito."""
    return bool(re.fullmatch(r"[A-Z]{2}[A-Z0-9]{9}[0-9]", (s or "").upper()))


def pais_sugerido(p):
    """El país que se puede deducir del ISIN (sus dos primeras letras) o del ticker."""
    if not p:
        return ""
    ident = (p.get("identificador") or "").upper()
    if _es_isin(ident):
        return ident[:2]
    cod = (p.get("codigo") or "").strip()
    if not cod:
        return ""
    if "." in cod:
        return SUFIJO_PAIS.get(cod.rsplit(".", 1)[-1].upper(), "")
    # Sin sufijo: los tickers sueltos son de EE. UU. (MSFT, COSTCO, ACN…); una cripto
    # no tiene país de retención.
    if (p.get("tipo") or "") in ("cripto", "commodity"):
        return ""
    return "US"


def pais_retencion(mov, p):
    """(país, de dónde sale) para la retención de un movimiento.
    Solo tiene sentido si le retuvieron algo."""
    if not (float(mov.get("impuestos") or 0) > 0):
        return "", ""
    propio = (mov.get("paisRetencion") or "").strip().upper()
    if propio:
        return propio[:2], "movimiento"
    del_prod = ((p or {}).get("pais") or "").strip().upper()
    if del_prod:
        return del_prod[:2], "producto"
    sug = pais_sugerido(p)
    if sug:
        return sug, "sugerido"
    return "", ""


def bruto_de(mov):
    """El importe bruto (lo que dice la operación) a partir del neto guardado."""
    imp = float(mov.get("importe") or 0)
    if mov.get("tipo") not in CON_BRUTO:
        return imp
    extra = float(mov.get("impuestos") or 0) + float(mov.get("comision") or 0)
    return imp - extra if mov.get("tipo") == "compra" else imp + extra


def _num(v, sep, dec=2):
    """Número tal y como lo espera el destino: coma en el CSV de Excel, punto en el estándar."""
    if v is None or v == "":
        return ""
    x = float(v)
    s = f"{x:.{dec}f}"
    if s == "-0.00" or s == "-0.0":
        s = s[1:]
    return s.replace(".", ",") if sep == ";" else s


def _unid(v, sep):
    if v is None or v == "":
        return ""
    s = f"{float(v):.8f}".rstrip("0").rstrip(".")
    return (s or "0").replace(".", ",") if sep == ";" else (s or "0")


def _fecha(iso, sep):
    """dd/mm/aaaa (Excel español) o AAAA-MM-DD (CSV estándar)."""
    f = (iso or "")[:10]
    if sep == ";" and len(f) == 10 and f[4] == "-":
        return f[8:10] + "/" + f[5:7] + "/" + f[0:4]
    return f


def filas(cfg, calc, anio="", propietario="", cuenta="", producto=""):
    """Las filas del CSV (dicts con las claves de CABECERA). Sin separador: eso va al pintar."""
    prods = {p["id"]: p for p in cfg.get("productos", [])}
    cuentas = {c["id"]: c for c in cfg.get("cuentas", [])}
    props = {p["id"]: p.get("nombre", p["id"]) for p in cfg.get("propietarios", [])}
    # El coste FIFO y el resultado de cada venta, por id del movimiento.
    ventas = {}
    ventas_sin_id = {}      # cálculo viejo guardado (sin id en las ventas): por fecha y unidades
    for p in (calc or {}).get("productos", []):
        for v in (p.get("ventas") or []):
            if v.get("id"):
                ventas[v["id"]] = v
            else:
                ventas_sin_id[(p.get("id"), v.get("fecha"), round(float(v.get("unidades") or 0), 6))] = v
    out = []
    for m in cfg.get("movimientos", []):
        if anio and anio not in ("todos", "todo") and (m.get("fecha") or "")[:4] != str(anio):
            continue
        p = prods.get(m.get("producto"))
        c = cuentas.get(m.get("cuenta"))
        cp = cuentas.get(m.get("contrapartida"))
        dueno = m.get("propietario") or (c or {}).get("propietario") or (p or {}).get("propietario") or ""
        if propietario and dueno != propietario:
            continue
        if cuenta and cuenta not in (m.get("cuenta"), m.get("contrapartida")):
            continue
        if producto and m.get("producto") != producto:
            continue
        v = ventas.get(m.get("id")) or ventas_sin_id.get(
            (m.get("producto"), m.get("fecha"), round(float(m.get("unidades") or 0), 6)), {})
        pais, origen_pais = pais_retencion(m, p)
        out.append({
            "fecha": m.get("fecha", ""),
            "tipo": TIPOS.get(m.get("tipo"), m.get("tipo") or ""),
            "producto": (p or {}).get("nombre", ""),
            "id_producto": (p or {}).get("id", ""),
            "identificador": ((p or {}).get("identificador") or (p or {}).get("codigo") or ""),
            "cuenta": (c or {}).get("nombre", ""),
            "contrapartida": (cp or {}).get("nombre", ""),
            "broker": (c or {}).get("entidad", ""),
            "propietario": props.get(dueno, dueno),
            "unidades": m.get("unidades"),
            "importe_bruto": bruto_de(m),
            "impuesto": m.get("impuestos") or 0,
            "comision": m.get("comision") or 0,
            "total_neto": m.get("importe") or 0,
            "coste_fifo": v.get("coste"),
            "resultado": v.get("resultado"),
            "moneda": m.get("monedaOriginal") or "EUR",
            "importe_original": m.get("importeOriginal"),
            "tipo_cambio": m.get("tipoCambio"),
            "pais_retencion": pais,
            "pais_retencion_origen": origen_pais,
            "nota": m.get("nota", ""),
        })
    out.sort(key=lambda r: (r["fecha"], r["id_producto"], r["tipo"]))
    return out


def csv_texto(cfg, calc, anio="", propietario="", cuenta="", producto="", sep=";"):
    """El CSV completo, con la cabecera. `sep` es «;» (Excel español) o «,» (estándar)."""
    sep = "," if sep == "," else ";"
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=sep, lineterminator="\r\n", quoting=csv.QUOTE_MINIMAL)
    w.writerow(CABECERA)
    for r in filas(cfg, calc, anio, propietario, cuenta, producto):
        w.writerow([
            _fecha(r["fecha"], sep), r["tipo"], r["producto"], r["id_producto"],
            r["identificador"], r["cuenta"], r["contrapartida"], r["broker"],
            r["propietario"], _unid(r["unidades"], sep),
            _num(r["importe_bruto"], sep), _num(r["impuesto"], sep), _num(r["comision"], sep),
            _num(r["total_neto"], sep), _num(r["coste_fifo"], sep), _num(r["resultado"], sep),
            r["moneda"], _num(r["importe_original"], sep), _num(r["tipo_cambio"], sep, 4),
            r["pais_retencion"], r["pais_retencion_origen"], r["nota"],
        ])
    return buf.getvalue()
