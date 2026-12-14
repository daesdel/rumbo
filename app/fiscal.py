# -*- coding: utf-8 -*-
"""
fiscal.py · La parte fiscal de la cartera
==========================================
El bloque `fiscal` de cartera.json (las decisiones del usuario) y lo que produce:
las pérdidas que se compensan cada año, las que quedan pendientes y las ventas con
pérdida que la regla de los 2 meses deja bloqueadas.

NO toca el FIFO del motor: el coste y el resultado de cada venta son los que ya
calcula motor.py. Aquí solo se decide qué se puede compensar y se avisa.
"""

import calendar
import datetime as dt
import re

# Tipos que se cotizan (dos meses de regla); el resto de valores, un año; la cripto
# no entra en la regla de los 2 meses.
COTIZADO_POR_DEFECTO = ("accion", "etf")
SIN_REGLA = ("cripto", "commodity")

ISO2 = re.compile(r"^[A-Z]{2}$")


def pais_sugerido(p):
    """País del emisor deducido del ISIN (sus dos primeras letras) o del ticker."""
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
    if (p.get("tipo") or "") in SIN_REGLA:
        return ""
    return "US"


def _es_isin(s):
    """Un ISIN: dos letras del país, nueve alfanuméricos y un dígito."""
    return bool(re.fullmatch(r"[A-Z]{2}[A-Z0-9]{9}[0-9]", (s or "").upper()))


SUFIJO_PAIS = {"PA": "FR", "DE": "DE", "F": "DE", "MI": "IT", "MC": "ES", "L": "GB",
               "MU": "DE", "HA": "DE", "AS": "NL", "BR": "BE", "SW": "CH", "VX": "CH",
               "LS": "PT"}

# Para la retención de los intereses (un movimiento sin producto) se sugiere el país
# del bróker de la cuenta. Es solo una sugerencia: se puede sobrescribir por movimiento.
PAIS_BROKER = {"Trade Republic": "DE", "MyInvestor": "ES", "ING": "ES"}


def _pais(v):
    s = str(v or "").strip().upper()
    return s[:2] if len(s) >= 2 else ""


def bloque(cfg):
    """El bloque `fiscal` normalizado. Lo que se puso en V1.36 en `producto.pais` y
    `movimiento.paisRetencion` se recoge aquí (si ya no está en el bloque)."""
    f = cfg.get("fiscal") if isinstance(cfg.get("fiscal"), dict) else {}
    comp = []
    for c in (f.get("compensaciones") or []):
        if not isinstance(c, dict):
            continue
        try:
            ej, orig, imp = int(c.get("ejercicio")), int(c.get("origen")), float(c.get("importe") or 0)
        except (TypeError, ValueError):
            continue
        if imp > 0 and orig < ej:
            comp.append({"ejercicio": ej, "origen": orig, "importe": round(imp, 2)})
    comp.sort(key=lambda c: (c["ejercicio"], c["origen"]))
    paises = {str(k): _pais(v) for k, v in (f.get("paises") or {}).items() if _pais(v)}
    ret = {str(k): _pais(v) for k, v in (f.get("retencionPais") or {}).items() if _pais(v)}
    cot = {str(k): bool(v) for k, v in (f.get("cotizado") or {}).items() if v is not None}
    for p in cfg.get("productos", []):
        if p.get("pais") and p["id"] not in paises:
            paises[p["id"]] = _pais(p["pais"])
    for m in cfg.get("movimientos", []):
        if m.get("paisRetencion") and m["id"] not in ret:
            paises_ = _pais(m["paisRetencion"])
            if paises_:
                ret[m["id"]] = paises_
    return {"compensaciones": comp, "paises": paises, "cotizado": cot, "retencionPais": ret}


def cotizado_de(p, b):
    """¿Se cotiza? True/False, o None si no tiene sentido (cripto)."""
    if not p:
        return False
    if (p.get("tipo") or "") in SIN_REGLA:
        return None
    if p["id"] in b["cotizado"]:
        return b["cotizado"][p["id"]]
    return (p.get("tipo") or "") in COTIZADO_POR_DEFECTO


def pais_de(p, m, b):
    """(país, origen) de la retención: el del movimiento, el del producto o el sugerido."""
    if m and m.get("id") in b["retencionPais"]:
        return b["retencionPais"][m["id"]], "movimiento"
    if p and p.get("id") in b["paises"]:
        return b["paises"][p["id"]], "producto"
    sug = pais_sugerido(p)
    if sug:
        return sug, "sugerido"
    return "", ""


def anios(cfg, calc):
    """Por año: GPP (las ventas), dividendos, intereses y retenciones."""
    datos = {}
    for p in (calc or {}).get("productos", []):
        for v in (p.get("ventas") or []):
            y = str(v.get("fecha") or "")[:4]
            if not y.isdigit():
                continue
            d = datos.setdefault(y, {"gpp": 0.0, "ventas": [], "div": 0.0, "inte": 0.0, "ret": 0.0})
            d["gpp"] = round(d["gpp"] + float(v.get("resultado") or 0), 2)
            d["ventas"].append({
                "id": v.get("id"), "fecha": v.get("fecha"), "producto": p.get("id"),
                "producto_nombre": p.get("corto") or p.get("nombre"),
                "unidades": v.get("unidades"), "cobrado": v.get("cobrado"),
                "coste": v.get("coste"), "resultado": v.get("resultado"),
            })
    r = ((calc or {}).get("rentas") or {}).get("eur") or {}
    for k, campo in (("dividendos", "div"), ("intereses", "inte"), ("impuestos", "ret")):
        for x in ((r.get(k) or {}).get("porAnio") or []):
            y = str(x.get("anio"))
            if not y.isdigit():
                continue
            d = datos.setdefault(y, {"gpp": 0.0, "ventas": [], "div": 0.0, "inte": 0.0, "ret": 0.0})
            d[campo] = round(float(x.get("total") or 0), 2)
    return datos


def _fecha(s):
    try:
        return dt.date.fromisoformat(str(s)[:10])
    except (ValueError, TypeError):
        return None


def _mas_meses(f, n):
    y = f.year + (f.month - 1 + n) // 12
    m = (f.month - 1 + n) % 12 + 1
    return dt.date(y, m, min(f.day, calendar.monthrange(y, m)[1]))


def bloqueadas(cfg, calc, b):
    """Ventas con pérdida que la regla de los 2 meses (o 1 año, si no cotiza) deja
    bloqueadas, porque se recompró el mismo producto cerca. Solo aviso: el FIFO no
    se toca."""
    prods = {p["id"]: p for p in cfg.get("productos", [])}
    compras = {}
    for m in cfg.get("movimientos", []):
        if m.get("tipo") == "compra" and m.get("producto"):
            compras.setdefault(m["producto"], []).append(m)
    out = []
    for p in (calc or {}).get("productos", []):
        prod = prods.get(p.get("id"))
        if not prod or (prod.get("tipo") or "") in SIN_REGLA:
            continue
        cot = cotizado_de(prod, b)
        meses = 2 if cot else 12
        for v in (p.get("ventas") or []):
            if float(v.get("resultado") or 0) >= 0:
                continue
            fv = _fecha(v.get("fecha"))
            if not fv:
                continue
            d0, d1 = _mas_meses(fv, -meses), _mas_meses(fv, meses)
            cerca = [m for m in compras.get(p["id"], [])
                     if _fecha(m.get("fecha")) and d0 <= _fecha(m.get("fecha")) <= d1]
            if not cerca:
                continue
            cerca.sort(key=lambda m: m["fecha"])
            m0 = cerca[0]
            out.append({
                "venta_id": v.get("id"), "producto": p.get("id"),
                "producto_nombre": p.get("corto") or p.get("nombre"),
                "fecha": v.get("fecha"), "resultado": round(float(v["resultado"]), 2),
                "recompra_fecha": m0["fecha"], "recompra_unidades": m0.get("unidades"),
                "meses": meses, "cotizado": bool(cot),
            })
    out.sort(key=lambda x: (x["fecha"], x["producto"]))
    return out


def arrastre(datos, comps, bloqueadas_=None):
    """El arrastre de pérdidas con la regla del IRPF y las compensaciones a mano.

    - La pérdida del año se compensa contra el 25 % de los rendimientos de ese año.
    - Lo que quede, contra los GPP positivos de los 4 años siguientes (del más antiguo
      al más nuevo) y contra el 25 % de su RCM. Pasados 4 años caduca.
    - Las compensaciones manuales se aplican primero, contra el 25 % del RCM del año
      de destino y sin pasar de la pérdida pendiente del año de origen.
    - La parte de la pérdida bloqueada por la regla de los 2 meses no se compensa.
    """
    claves = sorted(datos, key=int)
    pend = []
    paso = {}
    aplicadas = []
    bloq_por_anio = {}
    for x in (bloqueadas_ or []):
        y = str(x.get("fecha"))[:4]
        bloq_por_anio[y] = round(bloq_por_anio.get(y, 0.0) + float(x.get("resultado") or 0), 2)
    for y in claves:
        d = datos[y]
        gpp_bruta = round(d["gpp"], 2)
        bloq = bloq_por_anio.get(y, 0.0)        # negativa
        gpp = round(gpp_bruta - bloq, 2)        # la pérdida bloqueada no se compensa
        rcm = round(d["div"] + d["inte"], 2)
        pend = [p for p in pend if int(y) - int(p["anio"]) <= 4]
        cap = round(0.25 * max(rcm, 0.0), 2)
        comp_gpp = comp_rcm = 0.0
        manual = []
        for c in [c for c in comps if str(c["ejercicio"]) == y]:
            p = next((q for q in pend if str(q["anio"]) == str(c["origen"])), None)
            if not p:
                aplicadas.append({"ejercicio": int(y), "origen": c["origen"],
                                  "pedido": c["importe"], "aplicado": 0.0, "tope": 0.0})
                continue
            tope = round(min(p["queda"], round(cap - comp_rcm, 2)), 2)
            u = round(min(pedido := c["importe"], tope), 2) if tope > 0.004 else 0.0
            if u > 0.004:
                p["queda"] = round(p["queda"] - u, 2)
                comp_rcm = round(comp_rcm + u, 2)
                manual.append({"origen": c["origen"], "importe": u})
            aplicadas.append({"ejercicio": int(y), "origen": c["origen"],
                              "pedido": pedido, "aplicado": u, "tope": max(tope, 0.0)})
        if gpp > 0:
            for p in pend:
                u = round(min(p["queda"], round(gpp - comp_gpp, 2)), 2)
                if u <= 0.004:
                    break
                p["queda"] = round(p["queda"] - u, 2)
                comp_gpp = round(comp_gpp + u, 2)
            if comp_rcm < cap:
                for p in pend:
                    if p["queda"] <= 0.004:
                        continue
                    u = round(min(p["queda"], round(cap - comp_rcm, 2)), 2)
                    if u <= 0.004:
                        break
                    p["queda"] = round(p["queda"] - u, 2)
                    comp_rcm = round(comp_rcm + u, 2)
        elif gpp < 0:
            nueva = round(-gpp, 2)
            if cap > 0 and comp_rcm < cap:
                u = round(min(nueva, round(cap - comp_rcm, 2)), 2)
                nueva = round(nueva - u, 2)
                comp_rcm = round(comp_rcm + u, 2)
            if nueva > 0.004:
                pend.append({"anio": int(y), "original": nueva, "queda": nueva})
        nueva_final = nueva if gpp < -0.004 else 0.0
        pend = [p for p in pend if p["queda"] > 0.004]
        paso[y] = {
            "gpp": gpp, "gppBruta": gpp_bruta, "bloqueada": round(abs(min(bloq, 0.0)), 2),
            "rcm": rcm, "ret": round(d["ret"], 2), "capRcm": cap,
            "compGpp": comp_gpp, "compRcm": comp_rcm, "manual": manual,
            "nueva": round(nueva_final, 2),
            "pend": [dict(p) for p in pend],
        }
    return {"claves": claves, "paso": paso, "pendientes": [dict(p) for p in pend],
            "aplicadas": aplicadas}


def resumen(cfg, calc):
    """Todo lo que pinta la pestaña Fiscalidad, ya con las decisiones del usuario."""
    b = bloque(cfg)
    datos = anios(cfg, calc)
    bloq = bloqueadas(cfg, calc, b)
    arr = arrastre(datos, b["compensaciones"], bloq)
    prods = {p["id"]: p for p in cfg.get("productos", [])}
    for y in datos.values():
        for v in y["ventas"]:
            v["bloqueada"] = any(x["venta_id"] == v["id"] for x in bloq if v["id"])
    # los productos con su país y si cotizan (para la tabla de ajustes)
    filas_prod = []
    for p in (cfg.get("productos") or []):
        if (p.get("tipo") or "") in ("efectivo", "efectivo_cuenta"):
            continue
        pais, origen = pais_de(p, None, b)
        filas_prod.append({
            "id": p["id"], "nombre": p.get("corto") or p.get("nombre"),
            "tipo": p.get("tipo"), "pais": pais, "pais_origen": origen,
            "anotado": b["paises"].get(p["id"], ""), "sugerido": pais_sugerido(p),
            "cotizado": cotizado_de(p, b), "sin_regla": (p.get("tipo") or "") in SIN_REGLA,
        })
    # retenciones por país, mirando cada movimiento con retención
    ret_pais = {}
    ret_pais_anio = {}
    cuentas = {c["id"]: c for c in (cfg.get("cuentas") or [])}
    for m in (cfg.get("movimientos") or []):
        try:
            imp = float(m.get("impuestos") or 0)
        except (TypeError, ValueError):
            continue
        if imp <= 0 or m.get("tipo") not in ("dividendo", "interes"):
            continue
        p = prods.get(m.get("producto"))
        if p:
            pais, origen = pais_de(p, m, b)
        else:                              # intereses: el país, del bróker (sugerido)
            if m.get("id") in b["retencionPais"]:
                pais, origen = b["retencionPais"][m["id"]], "movimiento"
            else:
                pais = PAIS_BROKER.get((cuentas.get(m.get("cuenta")) or {}).get("entidad", ""), "")
                origen = "sugerido" if pais else ""
        k = (pais or "—", origen or "sin dato")
        ret_pais[k] = ret_pais.get(k, {"total": 0.0, "n": 0})
        ret_pais[k]["total"] = round(ret_pais[k]["total"] + imp, 2)
        ret_pais[k]["n"] += 1
        ya = str(m.get("fecha") or "")[:4]
        if ya.isdigit():
            ra = ret_pais_anio.setdefault(ya, {})
            ra[pais or "—"] = round(ra.get(pais or "—", 0.0) + imp, 2)

    # El resumen por año con las casillas orientativas de la declaración.
    resumen_anio = {}
    for y in arr["claves"]:
        d, p = datos[y], arr["paso"][y]
        gan = round(sum(float(v.get("resultado") or 0) for v in d["ventas"]
                        if float(v.get("resultado") or 0) > 0), 2)
        per = round(sum(float(v.get("resultado") or 0) for v in d["ventas"]
                        if float(v.get("resultado") or 0) < 0), 2)
        rp = ret_pais_anio.get(y, {})
        esp = round(sum(v for k, v in rp.items() if k == "ES"), 2)
        ext = round(sum(v for k, v in rp.items() if k not in ("ES", "—")), 2)
        demas = round(d["ret"] - esp - ext, 2)     # otras retenciones / impuestos sueltos
        resumen_anio[y] = {
            "ganancias": gan, "perdidas": per, "gpp": round(d["gpp"], 2),
            "bloqueada": p["bloqueada"], "gppCompensable": p["gpp"],
            "dividendos": round(d["div"], 2), "intereses": round(d["inte"], 2),
            "rcm": p["rcm"], "compGpp": p["compGpp"], "compRcm": p["compRcm"],
            "base": round(max(p["gpp"], 0.0) - p["compGpp"] + p["rcm"] - p["compRcm"], 2),
            "retenciones": round(d["ret"], 2), "retEspana": esp, "retExtranjero": ext,
            "retDemas": demas, "retPorPais": rp, "pendientes": p["pend"],
        }
    return {
        "ok": True, "fiscal": b, "anios": datos, "paso": arr["paso"],
        "claves": arr["claves"], "pendientes": arr["pendientes"],
        "aplicadas": arr["aplicadas"], "bloqueadas": bloq, "resumen": resumen_anio,
        "productos": filas_prod,
        "retencionesPais": [{"pais": k[0], "origen": k[1],
                             **v} for k, v in sorted(ret_pais.items(), key=lambda x: -x[1]["total"])],
    }


def valida(cfg, calc, datos):
    """Comprueba el bloque que llega de la UI. Devuelve la lista de errores."""
    errores = []
    f = (datos or {}).get("fiscal")
    if not isinstance(f, dict):
        return ["No llega el bloque fiscal."]
    # compensaciones
    comps = f.get("compensaciones")
    if comps is not None and not isinstance(comps, list):
        errores.append("Las compensaciones tienen que ser una lista.")
        comps = []
    comps = comps or []
    anios_datos = anios(cfg, calc)
    anios_validos = set(anios_datos)
    prods = {p["id"] for p in cfg.get("productos", [])}
    movs = {m["id"] for m in cfg.get("movimientos", [])}
    for c in comps:
        if not isinstance(c, dict):
            errores.append("Una compensación no es válida.")
            continue
        try:
            ej, orig, imp = int(c.get("ejercicio")), int(c.get("origen")), float(c.get("importe") or 0)
        except (TypeError, ValueError):
            errores.append("Una compensación tiene un año o un importe que no es un número.")
            continue
        if imp <= 0:
            errores.append("El importe a compensar tiene que ser mayor que cero.")
        if orig >= ej:
            errores.append(f"El año de origen ({orig}) tiene que ser anterior al de destino ({ej}).")
        elif ej - orig > 4:
            errores.append(f"La pérdida de {orig} ya caducó en {ej}: solo se compensa en los 4 años siguientes.")
        if str(ej) not in anios_validos:
            errores.append(f"El año {ej} no tiene datos fiscales (ventas ni rendimientos).")
        if str(orig) not in anios_validos:
            errores.append(f"El año de origen {orig} no tiene datos fiscales.")
    for k in ("paises",):
        for pid, v in (f.get(k) or {}).items():
            if pid not in prods:
                errores.append(f"El producto «{pid}» no existe.")
            if v and not ISO2.match(str(v).upper()):
                errores.append(f"El país «{v}» tiene que ser un código de dos letras (ES, US, FR…).")
    for pid, v in (f.get("cotizado") or {}).items():
        if pid not in prods:
            errores.append(f"El producto «{pid}» no existe.")
        if v is not None and not isinstance(v, bool):
            errores.append(f"«cotizado» de «{pid}» tiene que ser sí o no.")
    for mid, v in (f.get("retencionPais") or {}).items():
        if mid not in movs:
            errores.append(f"El movimiento «{mid}» no existe.")
        if v and not ISO2.match(str(v).upper()):
            errores.append(f"El país «{v}» tiene que ser un código de dos letras (ES, US, FR…).")
    if errores:
        return errores
    # límites: el 25 % del RCM del año de destino y la pérdida pendiente del de origen
    b = bloque(cfg)
    b["compensaciones"] = [{"ejercicio": int(c.get("ejercicio")), "origen": int(c.get("origen")),
                            "importe": round(float(c.get("importe") or 0), 2)} for c in comps]
    b["paises"] = {str(k): _pais(v) for k, v in (f.get("paises") or {}).items() if _pais(v)}
    b["cotizado"] = {str(k): bool(v) for k, v in (f.get("cotizado") or {}).items() if v is not None}
    b["retencionPais"] = {str(k): _pais(v) for k, v in (f.get("retencionPais") or {}).items() if _pais(v)}
    bloq = bloqueadas(cfg, calc, b)
    arr = arrastre(anios_datos, b["compensaciones"], bloq)
    for a in arr["aplicadas"]:
        if a["pedido"] > a["aplicado"] + 0.005:
            paso = arr["paso"].get(str(a["ejercicio"]), {})
            errores.append(
                f"No cabe compensar {a['pedido']:.2f} € de la pérdida de {a['origen']} en {a['ejercicio']}: "
                f"el máximo es {a['tope']:.2f} € (25 % de los rendimientos de {a['ejercicio']} = "
                f"{paso.get('capRcm', 0):.2f} €, y la pérdida pendiente de ese año).")
    return errores


def guarda(cfg, datos):
    """Guarda el bloque validado en la cartera (ya normalizado)."""
    b = datos.get("fiscal")
    cfg["fiscal"] = {
        "compensaciones": [{"ejercicio": int(c["ejercicio"]), "origen": int(c["origen"]),
                            "importe": round(float(c["importe"]), 2)} for c in (b.get("compensaciones") or [])],
        "paises": {str(k): _pais(v) for k, v in (b.get("paises") or {}).items() if _pais(v)},
        "cotizado": {str(k): bool(v) for k, v in (b.get("cotizado") or {}).items() if v is not None},
        "retencionPais": {str(k): _pais(v) for k, v in (b.get("retencionPais") or {}).items() if _pais(v)},
    }
    # los overrides antiguos ya viven en el bloque
    for p in cfg.get("productos", []):
        p.pop("pais", None)
    for m in cfg.get("movimientos", []):
        m.pop("paisRetencion", None)
    return cfg["fiscal"]


# ------------------------------------------------------------------ el resumen en CSV

CABECERA_RESUMEN = ("ejercicio", "concepto", "importe", "caduca", "nota")

AVISO_ORIENTATIVO = ("Esto es orientativo: no es una declaración oficial. "
                     "Consulta con un asesor fiscal para la declaración real.")


def _num_csv(v, sep):
    """Número con dos decimales, coma en el CSV de Excel y punto en el estándar."""
    s = f"{float(v or 0):.2f}"
    if s in ("-0.00",):
        s = "0.00"
    return s.replace(".", ",") if sep == ";" else s


def csv_resumen(cfg, calc, anio, sep=";"):
    """El resumen anual (las casillas orientativas) en CSV, una fila por concepto."""
    import csv
    import io

    sep = "," if sep == "," else ";"
    r = resumen(cfg, calc)
    y = str(anio)
    d = (r.get("resumen") or {}).get(y)
    if not d:
        return ""
    filas = [
        ("casilla", "Ganancias patrimoniales (ventas con beneficio)", d["ganancias"]),
        ("casilla", "Pérdidas patrimoniales (ventas con pérdida)", d["perdidas"]),
        ("casilla", "Resultado neto de ganancias y pérdidas patrimoniales", d["gpp"]),
        ("detalle", "Pérdida bloqueada por la regla de 2 meses (no compensa)", -d["bloqueada"]),
        ("casilla", "Ganancias y pérdidas patrimoniales compensables", d["gppCompensable"]),
        ("casilla", "Dividendos brutos", d["dividendos"]),
        ("casilla", "Intereses brutos", d["intereses"]),
        ("casilla", "Total rendimientos del capital mobiliario", d["rcm"]),
        ("casilla", "Compensación de pérdidas de años anteriores (GPP)", d["compGpp"]),
        ("casilla", "Compensación contra el 25 % del RCM", d["compRcm"]),
        ("casilla", "Base del ahorro", d["base"]),
        ("casilla", "Retenciones del año", d["retenciones"]),
        ("detalle", "Retenciones en España (sugerido)", d["retEspana"]),
        ("detalle", "Retenciones en el extranjero (sugerido)", d["retExtranjero"]),
        ("detalle", "Otras retenciones / impuestos (sin país)", d["retDemas"]),
    ]
    for pais, imp in sorted((d.get("retPorPais") or {}).items(), key=lambda x: -x[1]):
        filas.append(("detalle", f"Retención en {pais} (sugerido)", imp))
    for p in d["pendientes"]:
        filas.append(("pendiente", f"Pérdida pendiente de {p['anio']}", -p["queda"],
                      str(int(p["anio"]) + 4)))
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=sep, lineterminator="\r\n", quoting=csv.QUOTE_MINIMAL)
    w.writerow(CABECERA_RESUMEN)
    for f in filas:
        tipo, concepto, imp = f[0], f[1], f[2]
        caduca = f[3] if len(f) > 3 else ""
        w.writerow([y, concepto, _num_csv(imp, sep), caduca, tipo])
    w.writerow([y, "Aviso", "", "", AVISO_ORIENTATIVO])
    return buf.getvalue()
