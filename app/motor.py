#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
motor.py  ·  Los calculos del dashboard de patrimonio
=====================================================
Lee la cartera (productos, movimientos y valores anotados a mano), descarga los
precios de Morningstar, Yahoo Finance y CoinGecko y calcula todo lo que pinta el
panel: series diarias, aportado, plusvalias, TIR, rentabilidad por ano...

Lo llama el servidor (servidor.py); no hace falta ejecutarlo a mano.
"""

import json
import math
import os
import re
import sys
import urllib.parse
import urllib.request
import datetime as dt
from collections import defaultdict

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

CACHE = "cache"      # lo fija construir() dentro de la carpeta de datos
SIN_RED = False      # True: recalcula solo con los precios guardados
SOLO_FALTAN = False  # True: descarga solo las series que no estan en la cache
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"}

# Paleta validada para daltonismo. Slot -> (modo claro, modo oscuro).
PALETA = {
    1: ("#2a78d6", "#3987e5"),   # azul
    2: ("#eb6834", "#d95926"),   # naranja
    3: ("#1baf7a", "#199e70"),   # aqua
    4: ("#eda100", "#c98500"),   # amarillo
    5: ("#e87ba4", "#d55181"),   # magenta
    6: ("#008300", "#008300"),   # verde
    7: ("#4a3aa7", "#9085e9"),   # violeta
    8: ("#e34948", "#e66767"),   # rojo
    9: ("#0e8fb0", "#2bb0d1"),   # cian
    10: ("#9a6a3a", "#c08a55"),  # marrón
    11: ("#5d6b8a", "#93a1c2"),  # gris azulado
    12: ("#7c9a00", "#9cc21a"),  # oliva
}

AVISOS = []
# Progreso de «Actualizar precios»: lo lee el servidor y lo pinta el panel (0-100 %).
PROGRESO = {"activo": False, "total": 0, "hecho": 0, "pct": 0, "texto": "", "errores": []}


def aviso(txt):
    AVISOS.append(txt)
    print("  [!] " + txt)


# ---------------------------------------------------------------- utilidades

def hoy():
    return dt.date.today()


def d(s):
    return dt.date.fromisoformat(s)


def rango_fechas(desde, hasta):
    out, x = [], desde
    while x <= hasta:
        out.append(x)
        x += dt.timedelta(days=1)
    return out


def num_es(txt):
    """Convierte '1.399,89' o '3352,6' o '13.25' en float."""
    t = (txt or "").strip().replace(" ", "").replace(" ", "").replace("€", "")
    if not t:
        return 0.0
    if "," in t and "." in t:
        t = t.replace(".", "").replace(",", ".")
    elif "," in t:
        t = t.replace(",", ".")
    elif re.fullmatch(r"-?\d{1,3}(\.\d{3})+", t):
        t = t.replace(".", "")        # "1.000" en castellano es mil, no uno
    try:
        return float(t)
    except ValueError:
        return 0.0


def r2(x):
    return None if x is None else round(float(x), 2)


def r4(x):
    return None if x is None else round(float(x), 4)


def num_txt(x, dec=2):
    """26797.18 → «26.797,18»: una cantidad de dinero en un texto para la persona
    (formato castellano y el menos tipográfico de la app). `num_es` es lo contrario:
    texto → número."""
    s = f"{abs(float(x)):,.{dec}f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return ("−" if float(x) < 0 else "") + s


# ---------------------------------------------------------------- Yahoo

def _cache_es_diaria(serie):
    """False si la cache guardada esta demasiado dispersa (mensual o semanal).

    Yahoo agrega a mensual los rangos largos de divisas: un punto por mes no
    sirve para convertir un importe de mediados de mes, asi que en ese caso
    merece la pena volver a descargar en vez de quedarse con la cache.
    """
    if not serie or len(serie) < 40:
        return False
    claves = sorted(serie)
    anos = max(1.0, (dt.date.fromisoformat(claves[-1]) - dt.date.fromisoformat(claves[0])).days / 365.25)
    return len(serie) / anos >= 60


def descargar_serie(simbolo, anos=None):
    """Devuelve {fecha_iso: cierre} descargando de Yahoo, con cache en disco."""
    os.makedirs(CACHE, exist_ok=True)
    ruta = os.path.join(CACHE, re.sub(r"[^A-Za-z0-9._-]", "_", simbolo) + ".json")
    previo = lee_cache(ruta)
    if SIN_RED or (SOLO_FALTAN and previo and _cache_es_diaria(previo)):
        return previo
    if previo and cache_al_dia(ruta, previo):
        return previo          # ya tiene el cierre de hoy: no hay nada nuevo que bajar

    def pide(params):
        url = ("https://query1.finance.yahoo.com/v8/finance/chart/"
               f"{urllib.parse.quote(simbolo)}?" + urllib.parse.urlencode(params))
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8", "replace"))

    try:
        bruto = pide({"range": f"{anos}y" if anos else "max", "interval": "1d"})
        res = bruto["chart"]["result"][0]
        if res["meta"].get("dataGranularity") != "1d":
            # Con range=muchos anyos Yahoo devuelve la serie mensual (1mo) de las
            # divisas: un punto por mes. Se vuelve a pedir acotando el periodo,
            # que si trae sesiones diarias.
            fin = int(dt.datetime.now().timestamp()) + 86400
            bruto = pide({"period1": fin - int((anos or 30) * 366 * 86400),
                          "period2": fin, "interval": "1d"})
            res = bruto["chart"]["result"][0]
        cierres = res["indicators"]["quote"][0].get("close", [])
        nuevo = {}
        for ts, c in zip(res.get("timestamp", []), cierres):
            if c is not None:
                nuevo[dt.date.fromtimestamp(ts).isoformat()] = float(c)
        if nuevo:
            previo.update(nuevo)
            with open(ruta, "w", encoding="utf-8") as f:
                json.dump(previo, f)
            print(f"  OK  {simbolo:16s} {len(nuevo):5d} sesiones  "
                  f"ultimo {sorted(nuevo)[-1]} = {nuevo[sorted(nuevo)[-1]]:.4f}")
        else:
            aviso(f"{simbolo}: Yahoo no devolvio cotizaciones, uso la cache.")
    except Exception as e:
        if previo:
            aviso(f"{simbolo}: sin conexion ({type(e).__name__}), uso la cache guardada.")
        else:
            aviso(f"{simbolo}: sin conexion y sin cache ({type(e).__name__}).")
    return previo


def descargar_morningstar(secid, universo="]2]0]FOESP$$ALL", anos=30):
    """Serie diaria de valores liquidativos de Morningstar, con cache en disco."""
    os.makedirs(CACHE, exist_ok=True)
    ruta = os.path.join(CACHE, "MS_" + re.sub(r"[^A-Za-z0-9]", "_", secid) + ".json")
    previo = lee_cache(ruta)
    if SIN_RED or (SOLO_FALTAN and previo):
        return mover_fin_de_semana(previo)
    if previo and cache_al_dia(ruta, previo):
        return mover_fin_de_semana(previo)
    hoy_ = dt.date.today()
    q = {"currencyId": "EUR", "idtype": "Morningstar", "frequency": "daily",
         "startDate": (hoy_ - dt.timedelta(days=365 * anos)).isoformat(),
         "endDate": hoy_.isoformat(), "outputType": "COMPACTJSON", "id": secid + universo}
    url = ("https://lt.morningstar.com/api/rest.svc/timeseries_price/t92wz0sj7c?"
           + urllib.parse.urlencode(q, safe="]$"))
    try:
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=30) as resp:
            datos = json.loads(resp.read().decode("utf-8", "replace"))
        nuevo = {dt.datetime.fromtimestamp(x[0] / 1000, dt.timezone.utc).date().isoformat(): float(x[1])
                 for x in datos if x and len(x) > 1 and x[1] is not None}
        if nuevo:
            previo.update(nuevo)
            with open(ruta, "w", encoding="utf-8") as f:
                json.dump(previo, f)
            print(f"  OK  Morningstar {secid:12s} {len(nuevo):5d} VL  "
                  f"ultimo {max(nuevo)} = {nuevo[max(nuevo)]:.4f}")
        else:
            aviso(f"Morningstar {secid}: sin datos, uso la cache.")
    except Exception as e:
        if previo:
            aviso(f"Morningstar {secid}: sin conexion ({type(e).__name__}), uso la cache guardada.")
        else:
            aviso(f"Morningstar {secid}: no disponible ({type(e).__name__}); solo Yahoo.")
    return mover_fin_de_semana(previo)


def mover_fin_de_semana(serie):
    # Lleva al viernes los datos fechados en sabado o domingo, si ese viernes no
    # tiene dato. El monetario aparece en Morningstar con el VL del viernes
    # fechado en domingo, y asi no casaba con las compras hechas en viernes.
    out = {k: v for k, v in serie.items() if dt.date.fromisoformat(k).weekday() < 5}
    for k in sorted(serie):
        d = dt.date.fromisoformat(k)
        if d.weekday() >= 5:
            out.setdefault((d - dt.timedelta(days=d.weekday() - 4)).isoformat(), serie[k])
    return out


def combinar_vl(ms, yahoo, nombre=""):
    """
    Une Morningstar y Yahoo. Yahoo se salta dias (el 31 de diciembre, por ejemplo)
    y va un dia por detras; Morningstar redondea a tres decimales. Donde coinciden
    se queda el dato de Yahoo, que es mas preciso; donde discrepan manda Morningstar;
    los huecos de una los cubre la otra.
    """
    out, discrepan, cubiertos = {}, 0, 0
    for f in set(ms) | set(yahoo):
        m, y = ms.get(f), yahoo.get(f)
        if m and y:
            if abs(m - y) <= 0.0006:
                out[f] = y
            else:
                out[f] = m
                discrepan += 1
        elif m:
            out[f] = m
            cubiertos += 1
        else:
            out[f] = y
    print(f"  ..  {nombre}: {len(out)} VL, {cubiertos} huecos de Yahoo cubiertos por Morningstar"
          + (f", {discrepan} discrepancias resueltas a favor de Morningstar" if discrepan else ""))
    return out


def rellenar(serie, eje):
    """Proyecta {fecha: valor} sobre el eje diario arrastrando el ultimo valor."""
    claves = sorted(serie)
    if not claves:
        return [None] * len(eje)
    out, i, ultimo = [], 0, None
    for f in eje:
        fi = f.isoformat()
        while i < len(claves) and claves[i] <= fi:
            ultimo = serie[claves[i]]
            i += 1
        out.append(ultimo)
    return out


def valor_en(serie, fecha, margen=10):
    """Ultimo valor conocido en o antes de 'fecha'."""
    f = fecha if isinstance(fecha, dt.date) else d(fecha)
    for i in range(margen + 1):
        k = (f - dt.timedelta(days=i)).isoformat()
        if k in serie:
            return serie[k]
    return None


def fecha_en(serie, fecha, margen=10):
    """Fecha del ultimo dato disponible en o antes de 'fecha'."""
    f = fecha if isinstance(fecha, dt.date) else d(fecha)
    for i in range(margen + 1):
        k = (f - dt.timedelta(days=i)).isoformat()
        if k in serie:
            return k
    return None


def a_euros(serie, serie_fx):
    """Convierte cada cierre con el cambio de su mismo dia (o el ultimo anterior)."""
    if serie_fx is None:
        return dict(serie)
    out = {}
    for k, v in serie.items():
        x = valor_en(serie_fx, k, margen=5)
        if x:
            out[k] = v * x
    return out


def ventanas_precio(nav, n, fecha_extracto, eje_iso):
    """Rentabilidad del PRECIO (no de tu dinero) en 1m, 3m, 6m, ytd y 1a."""
    out = {}
    ult = next((v for v in reversed(nav) if v), None)
    for k, dias in (("1m", 30), ("3m", 91), ("6m", 182), ("1a", 365)):
        i = n - 1 - dias
        base = next((nav[j] for j in range(max(i, 0), n) if nav[j]), None) if i >= 0 else None
        out[k] = r4(ult / base - 1) if (base and ult) else None
    ini_ano = f"{fecha_extracto.year}-01-01"
    iy = next((i for i, f in enumerate(eje_iso) if f >= ini_ano), None)
    base = next((nav[j] for j in range(iy, n) if nav[j]), None) if iy is not None else None
    out["ytd"] = r4(ult / base - 1) if (base and ult) else None
    return out


def lee_cache(ruta):
    if os.path.exists(ruta):
        try:
            with open(ruta, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return {}


def guarda_cache(ruta, serie):
    with open(ruta, "w", encoding="utf-8") as f:
        json.dump(serie, f)


def simbolo_fx(moneda):
    """Par de Yahoo para pasar una moneda a euros, y factor previo (peniques -> libras)."""
    m = (moneda or "EUR").strip()
    if m in ("GBp", "GBX"):
        return "GBPEUR=X", 0.01
    m = m.upper()
    if m == "EUR":
        return None, 1.0
    return f"{m}EUR=X", 1.0


def en_euros(serie, moneda, series):
    """Convierte una serie en 'moneda' a euros con el cambio de cada dia."""
    sim, factor = simbolo_fx(moneda)
    if sim:
        fx = series.get(sim) or {}
        if not fx:
            if serie:
                aviso(f"No tengo el cambio {sim}: no puedo pasar a euros los precios en {moneda}.")
            return {}
        serie = a_euros(serie, fx)
    return {k: v * factor for k, v in serie.items()} if factor != 1 else dict(serie)


_COTIZACIONES = {}


def precio_eur(p, series, tolerancia=0.03):
    """
    Precio diario en euros de un producto, ya limpio, segun su fuente.

    Si el producto tiene una linea de respaldo (p["respaldo"], de Yahoo), se contrasta
    dia a dia con ella. Hace falta porque Yahoo a veces trae historicos basura: la
    linea de Euronext Paris del ETP de bitcoin tiene el precio congelado en 7,465 EUR
    durante todo 2024 y 2025. Donde las dos lineas no coinciden, manda el respaldo.
    """
    if p["id"] in _COTIZACIONES:
        return _COTIZACIONES[p["id"]]

    if p.get("fuente") == "yahoo":
        principal = en_euros(series.get(p.get("codigo"), {}), p.get("moneda"), series)
    elif p.get("fuente") in ("morningstar", "coingecko"):
        principal = dict(series.get(clave_serie(p), {}))
    else:
        principal = {}
    respaldo = (en_euros(series.get(p["respaldo"], {}), p.get("respaldoMoneda"), series)
                if p.get("respaldo") else {})
    if not respaldo:
        _COTIZACIONES[p["id"]] = principal
        return principal

    out, sustituidos, ultimo = {}, 0, None
    for f in sorted(set(principal) | set(respaldo)):
        pr, rs = principal.get(f), respaldo.get(f)
        if pr and rs:
            if abs(pr / rs - 1) <= tolerancia:
                v = pr
            else:
                v, sustituidos = rs, sustituidos + 1
        elif rs:
            v = rs
        else:
            # Solo hay principal ese dia: se acepta si no pega un salto absurdo.
            if ultimo and abs(pr / ultimo - 1) > 0.15:
                sustituidos += 1
                continue
            v = pr
        out[f] = v
        ultimo = v
    if sustituidos:
        print(f"  ..  {p.get('corto')}: {sustituidos} cierres de {p.get('codigo')} no cuadraban "
              f"y se han sustituido por {p['respaldo']}")
    _COTIZACIONES[p["id"]] = out
    return out


# ---------------------------------------------------------------- TIR (XIRR)

def xirr(flujos):
    """flujos = [(fecha, importe)]. Negativo = aportacion, positivo = valor."""
    flujos = [(f, float(v)) for f, v in flujos if v]
    if len(flujos) < 2:
        return None
    if not (any(v < 0 for _, v in flujos) and any(v > 0 for _, v in flujos)):
        return None
    f0 = min(f for f, _ in flujos)

    def van(tasa):
        s = 0.0
        for f, v in flujos:
            t = (f - f0).days / 365.0
            base = 1.0 + tasa
            if base <= 1e-9:
                return float("inf")
            s += v / (base ** t)
        return s

    lo, hi = -0.9999, 10.0
    try:
        vlo, vhi = van(lo), van(hi)
    except Exception:
        return None
    if not (math.isfinite(vlo) and math.isfinite(vhi)) or vlo * vhi > 0:
        return None
    for _ in range(200):
        mid = (lo + hi) / 2
        vm = van(mid)
        if abs(vm) < 1e-7:
            return mid
        if vlo * vm <= 0:
            hi, vhi = mid, vm
        else:
            lo, vlo = mid, vm
    return (lo + hi) / 2


# ---------------------------------------------------------------- CoinGecko

def descargar_coingecko(coin, dias=365):
    """Serie diaria en euros de CoinGecko, con cache en disco. La API gratuita da un ano."""
    os.makedirs(CACHE, exist_ok=True)
    ruta = os.path.join(CACHE, "CG_" + re.sub(r"[^A-Za-z0-9._-]", "_", coin) + ".json")
    previo = lee_cache(ruta)
    if SIN_RED or (SOLO_FALTAN and previo):
        return previo
    if previo and cache_al_dia(ruta, previo):
        return previo          # ya está al día: no hay nada nuevo que bajar
    url = (f"https://api.coingecko.com/api/v3/coins/{urllib.parse.quote(coin)}/market_chart"
           f"?vs_currency=eur&days={dias}&interval=daily")
    try:
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=30) as resp:
            datos = json.loads(resp.read().decode("utf-8", "replace"))
        nuevo = {dt.datetime.fromtimestamp(ts / 1000, dt.timezone.utc).date().isoformat(): float(v)
                 for ts, v in datos.get("prices", []) if v is not None}
        if nuevo:
            previo.update(nuevo)
            guarda_cache(ruta, previo)
            print(f"  OK  CoinGecko {coin:14s} {len(nuevo):5d} dias  "
                  f"ultimo {max(nuevo)} = {nuevo[max(nuevo)]:.2f}")
        else:
            aviso(f"CoinGecko {coin}: sin datos, uso los precios guardados.")
    except Exception as e:
        aviso(f"CoinGecko {coin}: no responde ({type(e).__name__}), uso los precios guardados."
              if previo else f"CoinGecko {coin}: no responde y no tengo precios guardados.")
    return previo


# ---------------------------------------------------------------- modelo

TIPOS = {
    "fondo": "Fondo de inversión", "etf": "ETF", "accion": "Acción", "cripto": "Criptomoneda",
    "commodity": "Materia prima", "bono": "Bono", "pension": "Plan de pensiones",
    "efectivo": "Cuenta / efectivo", "inmueble": "Inmueble", "deuda": "Deuda / préstamo",
    "otro": "Otro",
}
CLASE_DEFECTO = {
    "fondo": "Fondos", "etf": "Renta variable", "accion": "Renta variable",
    "cripto": "Criptoactivos", "commodity": "Materias primas", "bono": "Renta fija",
    "pension": "Jubilación", "efectivo": "Efectivo", "inmueble": "Inmuebles",
    "deuda": "Deudas", "otro": "Otros",
}
FUENTES = {"morningstar": "Morningstar", "yahoo": "Yahoo Finance",
           "coingecko": "CoinGecko", "manual": "Valor anotado a mano"}
ORDEN_TIPO = {"apertura": 0, "deposito": 1, "compra": 2, "comision": 3, "interes": 4,
              "impuesto": 5, "dividendo": 6, "venta": 7, "retirada": 8,
              "transferencia": 9, "traspaso": 10, "cambio_divisa": 11, "saldo": 12,
              "entrega": 13, "reclasifica": 14, "split": 15}

# Carteras de referencia para «¿y si lo hubieras metido en un indexado?». Son ETF
# reales que cotizan en euros; las piezas son (ticker de Yahoo, peso).
REFERENCIAS = {
    "mundo": {"nombre": "MSCI World",
              "detalle": "ETF iShares Core MSCI World (IWDA), en euros: unas 1.400 empresas de 23 países desarrollados.",
              "piezas": [("IWDA.AS", 1.0)]},
    "sp500": {"nombre": "S&P 500",
              "detalle": "ETF iShares Core S&P 500 (SXR8), en euros: las 500 mayores empresas de EE. UU.",
              "piezas": [("SXR8.DE", 1.0)]},
    "6040": {"nombre": "Cartera 60/40",
             "detalle": "60 % MSCI World (IWDA) y 40 % bonos globales cubiertos a euros (EUNA), sin rebalancear.",
             "piezas": [("IWDA.AS", 0.6), ("EUNA.DE", 0.4)]},
    "sinriesgo": {"nombre": "Sin riesgo",
                  "detalle": "ETF monetario del euro (XEON): lo que da el dinero aparcado, sin sustos.",
                  "piezas": [("XEON.DE", 1.0)]},
}
# Cómo se llama el precio y las unidades de cada tipo de producto en el panel:
# (precio, unidades, "... lo tuvieras o no").
ETIQUETAS = {
    "fondo": ("Valor liquidativo", "Participaciones", "El valor liquidativo del fondo"),
    "pension": ("Valor liquidativo", "Participaciones", "El valor liquidativo del plan"),
    "etf": ("Precio del ETF", "Participaciones", "El precio del ETF"),
    "accion": ("Precio de la acción", "Acciones", "El precio de la acción"),
    "cripto": ("Precio", "Unidades", "El precio de la criptomoneda"),
    "commodity": ("Precio por unidad", "Unidades", "El precio"),
    "bono": ("Precio del bono", "Títulos", "El precio del bono"),
}


def clave_serie(p):
    return {"morningstar": "MS:", "coingecko": "CG:"}.get(p.get("fuente"), "") + (p.get("codigo") or "")


def aplicar_movimientos(p, movs):
    """
    Recorre los movimientos de un producto por fecha. Las ventas descuentan el coste
    por FIFO (primero lo mas antiguo), como hace Hacienda: el coste de lo vendido sale
    de "aportado" y la diferencia con lo cobrado es plusvalia realizada.

    Devuelve eventos (fecha, +-unidades, +-aportado) para las series diarias y flujos
    (fecha, importe) para la TIR, en negativo lo que sale de tu cuenta.
    """
    lotes, eventos, flujos, vendidas, ventas = [], [], [], set(), []
    realizado = comisiones = impuestos_tot = dividendos = intereses = 0.0
    for m in sorted(movs, key=lambda x: (x["fecha"], ORDEN_TIPO.get(x.get("tipo"), 9))):
        f, t = m["fecha"], m.get("tipo")
        u, imp = float(m.get("unidades") or 0), float(m.get("importe") or 0)
        ret = float(m.get("impuestos") or 0)
        com = float(m.get("comision") or 0)
        # La comisión y la retención que traiga CUALQUIER movimiento del producto
        # cuentan, sea del tipo que sea: antes solo se miraban en compras, ventas,
        # dividendos e intereses, así que una comisión o una retención anotada en otro
        # tipo se perdía sin que nadie la echara de menos.
        comisiones += com
        impuestos_tot += ret
        if t == "compra":
            lotes.append([u, imp, id(m)])
            eventos.append((f, u, imp))
            flujos.append((f, -imp))
        elif t == "venta":
            quedan, coste = u, 0.0
            while quedan > 1e-9 and lotes:
                lu, lc, ref = lotes[0]
                toma = min(lu, quedan)
                parte = lc * toma / lu if lu else 0.0
                coste += parte
                quedan -= toma
                vendidas.add(ref)
                lotes[0] = [lu - toma, lc - parte, ref]
                if lotes[0][0] <= 1e-9:
                    lotes.pop(0)
            if quedan > 1e-6:
                aviso(f"{p['corto']}: el {f} vendes más unidades de las que tienes. Revisa sus movimientos.")
            realizado += imp - coste
            # El detalle de la venta, para poder enseñar de dónde sale la cifra.
            ventas.append({"id": m.get("id"), "fecha": f, "unidades": round(u - quedan, 6),
                           "cobrado": round(imp, 2), "coste": round(coste, 2),
                           "resultado": round(imp - coste, 2)})
            eventos.append((f, -(u - quedan), -coste))
            flujos.append((f, imp))
        elif t == "dividendo":
            # El neto cobrado más la retención = dividendo bruto; el dinero que
            # entra en la cuenta es solo el neto.
            bruto = imp + ret + com
            realizado += bruto
            dividendos += bruto
            flujos.append((f, imp))
        elif t == "interes":
            # Igual que el dividendo: lo anotado es lo NETO que llegó a la cuenta
            # y lo que rindió (bruto) es neto + retención + comisión.
            bruto = imp + ret + com
            realizado += bruto
            intereses += bruto
            flujos.append((f, imp))
        elif t == "impuesto":
            realizado -= imp
            flujos.append((f, -imp))
            impuestos_tot += imp
        elif t == "comision":
            realizado -= imp
            comisiones += imp
            flujos.append((f, -imp))
        elif t == "entrega":
            # Escisión (spin-off): entran títulos nuevos sin que salga dinero de
            # tu bolsillo. El coste asignado (importe total) sube su aportado; si
            # la entrega es gratis, entra con 0 y no toca el aportado.
            eventos.append((f, u, imp))
        elif t == "reclasifica":
            # Solo mueve coste de un producto a otro (la mitad de una escisión):
            # ni unidades ni dinero en el bolsillo. Lo genera el motor a partir
            # de la entrega, no lo anota el usuario.
            eventos.append((f, 0.0, imp))
        # deposito, retirada, transferencia, traspaso... son movimientos de una
        # cuenta: su saldo se calcula aparte (motor.saldos_cuentas).
    return {"eventos": eventos, "flujos": flujos, "realizado": realizado, "ventas": ventas,
            "comisiones": comisiones, "impuestos": impuestos_tot,
            "dividendos": dividendos, "intereses": intereses, "vendidas": vendidas}


# Etiquetas de los desgloses de la pestaña Rendimiento (comisiones, impuestos,
# dividendos e intereses) para no duplicarlas en el JS.
ETQ_COMISION = {"compra": "Compras", "venta": "Ventas", "dividendo": "Dividendos",
                "interes": "Intereses", "comision": "Comisiones sueltas"}
ETQ_RETENCION = {"dividendo": "Retención de dividendos", "interes": "Retención de intereses",
                 "impuesto": "Impuestos sueltos"}
MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun",
                "jul", "ago", "sep", "oct", "nov", "dic"]


def resumen_rentas(cfg, hasta, fx=None):
    """Comisiones, impuestos, dividendos e intereses: histórico real (por año y por
    mes), año en curso con su previsión, promedio anual y desglose.

    Se calcula SOLO con los movimientos, sin mirar precios ni depender de la red: el
    mismo número sale en cualquier vista y se puede probar sin conexión. `hasta` es la
    fecha de los datos (YYYY-MM-DD) y decide qué año está en curso; la previsión de
    cierre es lo mayor entre lo ya anotado este año y el promedio de los años completos
    (así un dividendo de enero no multiplica por doce).

    `fx` (opcional) es una función fecha → dólares por euro: cada movimiento se
    reexpresa con el cambio de SU día, como en el resto del panel. Sin ella, en euros.
    """
    hasta = hasta or ""
    anio_actual = int(hasta[:4]) if len(hasta) >= 4 else dt.date.today().year
    cuentas = {c.get("id"): (c.get("nombre") or c.get("id")) for c in cfg.get("cuentas", [])}
    productos = {p.get("id"): p for p in cfg.get("productos", [])}

    def nombre_prod(pid):
        p = productos.get(pid) or {}
        return p.get("corto") or p.get("nombre") or "(sin producto)"

    def nuevo():
        return {"total": 0.0, "n": 0, "porAnio": defaultdict(float),
                "nAnio": defaultdict(int), "porMes": defaultdict(float),
                "desde": None, "hasta": None}

    acc = {k: nuevo() for k in ("comisiones", "impuestos", "dividendos", "intereses")}
    com_tipo, ret_tipo = defaultdict(float), defaultdict(float)
    com_n, ret_n = defaultdict(int), defaultdict(int)
    div_prod, int_cuenta = {}, {}

    def apunta(concepto, f, importe):
        a = acc[concepto]
        a["total"] += importe
        a["n"] += 1
        a["porAnio"][f[:4]] += importe
        a["nAnio"][f[:4]] += 1
        a["porMes"][f[:7]] += importe
        if a["desde"] is None or f < a["desde"]:
            a["desde"] = f
        if a["hasta"] is None or f > a["hasta"]:
            a["hasta"] = f

    def detalle(almacen, k, **campos):
        d = almacen.setdefault(k, dict(campos, clave=k, n=0, ultimo=None,
                                       bruto=0.0, retencion=0.0, comision=0.0, neto=0.0))
        return d

    for m in cfg.get("movimientos", []):
        f = m.get("fecha") or ""
        if not f:
            continue
        t = m.get("tipo")
        # `fx` reexpresa cada movimiento con el cambio de SU día (dólares por euro);
        # sin ella, todo queda en euros.
        k = fx(f) if fx else 1.0
        imp = float(m.get("importe") or 0) * k
        ret = float(m.get("impuestos") or 0) * k
        com = float(m.get("comision") or 0) * k
        pid = m.get("producto")
        cid = m.get("cuenta") or (productos.get(pid) or {}).get("cuenta") or ""
        # Comisiones: el campo «comisión» de CUALQUIER movimiento más el importe de los
        # que son de tipo «comisión» (los sueltos: custodia, etc.).
        c_tot = com + (imp if t == "comision" else 0.0)
        if c_tot:
            apunta("comisiones", f, c_tot)
            etq = ETQ_COMISION.get(t, "Otras comisiones")
            com_tipo[etq] += c_tot
            com_n[etq] += 1
        # Impuestos: el campo «impuestos» de CUALQUIER movimiento más el importe de los
        # de tipo «impuesto».
        i_tot = ret + (imp if t == "impuesto" else 0.0)
        if i_tot:
            apunta("impuestos", f, i_tot)
            etq = ETQ_RETENCION.get(t, "Otras retenciones")
            ret_tipo[etq] += i_tot
            ret_n[etq] += 1
        if t == "dividendo":
            bruto = imp + ret + com
            apunta("dividendos", f, bruto)
            k = pid or ("cuenta:" + (cid or "?"))
            d = detalle(div_prod, k,
                        nombre=nombre_prod(pid) if pid else "Sin producto",
                        cuenta=cuentas.get(cid, "") if cid else "")
            d["bruto"] += bruto
            d["retencion"] += ret
            d["comision"] += com
            d["neto"] += imp
            d["n"] += 1
            if d["ultimo"] is None or f > d["ultimo"]:
                d["ultimo"] = f
        elif t == "interes":
            bruto = imp + ret + com
            apunta("intereses", f, bruto)
            k = cid or pid or "?"
            d = detalle(int_cuenta, k,
                        nombre=cuentas.get(cid) or ("(sin cuenta)" if not pid else nombre_prod(pid)))
            d["bruto"] += bruto
            d["retencion"] += ret
            d["comision"] += com
            d["neto"] += imp
            d["n"] += 1
            if d["ultimo"] is None or f > d["ultimo"]:
                d["ultimo"] = f

    def red(x):
        return round(x, 2) if x is not None else None

    def bloque(a, desglose):
        anios = sorted(int(x) for x in a["porAnio"])
        completos = [y for y in anios if y < anio_actual]
        real = a["porAnio"].get(str(anio_actual), 0.0)
        prom = (sum(a["porAnio"][str(y)] for y in completos) / len(completos)
                if completos else None)
        # Previsión de cierre: lo mayor entre lo ya anotado este año y la media de los
        # años completos. Con la media de un solo año raro se nota poco, pero no inventa
        # cifras raras a principio de año (un dividendo de enero no se multiplica por 12).
        proy = real if prom is None else max(real, prom)
        return {
            "historico": {"total": red(a["total"]), "n": a["n"],
                          "desde": a["desde"], "hasta": a["hasta"]},
            "porAnio": [{"anio": y, "total": red(a["porAnio"][str(y)]), "n": a["nAnio"][str(y)],
                         "enCurso": y == anio_actual} for y in anios],
            "porMes": [{"mes": k, "total": red(v)} for k, v in sorted(a["porMes"].items())],
            "promedioAnual": red(prom),
            "aniosCompletos": len(completos),
            "anio": {"anio": anio_actual, "anotado": red(real),
                     "n": a["nAnio"].get(str(anio_actual), 0), "proyeccion": red(proy),
                     "porMes": [{"mes": i + 1,
                                 "total": red(a["porMes"].get(f"{anio_actual}-{i + 1:02d}", 0.0))}
                                for i in range(12)]},
            "desglose": desglose,
        }

    def por_nombre(acc_tot, acc_n):
        return [{"nombre": k, "total": red(v), "n": acc_n[k]}
                for k, v in sorted(acc_tot.items(), key=lambda x: -x[1])]

    def por_bruto(almacen):
        out = []
        for d in sorted(almacen.values(), key=lambda x: -x["bruto"]):
            out.append({"nombre": d["nombre"], "cuenta": d.get("cuenta", ""), "clave": d["clave"],
                        "bruto": red(d["bruto"]), "retencion": red(d["retencion"]),
                        "comision": red(d["comision"]), "neto": red(d["neto"]),
                        "n": d["n"], "ultimo": d["ultimo"]})
        return out

    return {
        "anioActual": anio_actual,
        "hasta": hasta,
        "meses": list(MESES_CORTOS),
        "comisiones": bloque(acc["comisiones"], por_nombre(com_tipo, com_n)),
        "impuestos": bloque(acc["impuestos"], por_nombre(ret_tipo, ret_n)),
        "dividendos": bloque(acc["dividendos"], por_bruto(div_prod)),
        "intereses": bloque(acc["intereses"], por_bruto(int_cuenta)),
    }


def _pinta_pct():
    """% de avance del PROGRESO: solo puede crecer, para que la barra no dé marcha atrás."""
    t = max(int(PROGRESO.get("total") or 1), 1)
    nuevo = min(99, int(100 * (PROGRESO.get("hecho") or 0) / t))
    PROGRESO["pct"] = max(PROGRESO.get("pct") or 0, nuevo)


def cache_al_dia(ruta, serie):
    """True si esa serie no merece la pena volver a bajarse: ya tiene el cierre de
    hoy (y el archivo se escribió hace poco) o es fin de semana y el último cierre
    es el del viernes. Así una segunda actualización del día sale al instante."""
    if not serie:
        return False
    try:
        escrito = dt.datetime.fromtimestamp(os.path.getmtime(ruta))
    except OSError:
        return False
    ult, hoy_ = max(serie), hoy()
    if hoy_.weekday() >= 5:                     # sábado o domingo: no habrá sesión nueva
        return ult >= (hoy_ - dt.timedelta(days=hoy_.weekday() - 4)).isoformat()
    return ult >= hoy_.isoformat() and (dt.datetime.now() - escrito) <= dt.timedelta(hours=1)


def cache_de_producto(p, carpeta=None):
    """Ficheros de cache de precios que usa un producto (los mismos nombres que
    descarga_series). No incluye las series de cambio de divisa: ésas no las toca
    un split."""
    carpeta = CACHE if carpeta is None else carpeta
    p = p or {}
    f, cod = p.get("fuente"), p.get("codigo")
    nombres = []
    if cod and f == "yahoo":
        nombres.append(re.sub(r"[^A-Za-z0-9._-]", "_", cod))
    elif cod and f == "morningstar":
        nombres.append("MS_" + re.sub(r"[^A-Za-z0-9]", "_", cod))
        if cod.startswith("0P"):
            nombres.append(re.sub(r"[^A-Za-z0-9._-]", "_", cod + ".F"))
    elif cod and f == "coingecko":
        nombres.append("CG_" + re.sub(r"[^A-Za-z0-9._-]", "_", cod))
    if p.get("respaldo"):
        nombres.append(re.sub(r"[^A-Za-z0-9._-]", "_", p["respaldo"]))
    if p.get("vivo"):
        nombres.append("CG_" + re.sub(r"[^A-Za-z0-9._-]", "_", p["vivo"]))
    return [os.path.join(carpeta, n + ".json") for n in dict.fromkeys(nombres)]


def olvida_cache_producto(p, carpeta=None):
    """Borra la cache de precios de un producto para que el próximo recálculo la
    vuelva a descargar. Hace falta tras un split: Yahoo reescribe todo el histórico
    con los precios ya ajustados, pero una cache diaria no se refrescaría."""
    quitadas = []
    for ruta in cache_de_producto(p, carpeta):
        try:
            os.remove(ruta)
            quitadas.append(ruta)
        except FileNotFoundError:
            pass
    return quitadas


def descarga_series(productos_cfg, series=None, avance=0, total=None, contar=True):
    """Descarga (o lee de la cache) las series que necesitan esos productos.
    Devuelve el diccionario de series que usa precio_eur().
    avance/total: descargas ya hechas y descargas globales, para que el contador
    de PROGRESO siga contando cuando se baja en tramos (desde el servidor).
    contar=False: estas consultas no cuentan para el progreso (las que hace el
    propio recálculo, para que la barra no se reinicie a cero cada vez)."""
    series = {} if series is None else series
    cuenta = bool(contar and PROGRESO.get("activo"))
    if cuenta:
        PROGRESO["total"] = max(total or (avance + _prev_descargas(productos_cfg)), 1)
        PROGRESO["hecho"] = min(avance, PROGRESO["total"])
        _pinta_pct()

    def pide(clave, fn, *args):
        if clave and clave not in series:
            if cuenta:
                PROGRESO["hecho"] += 1
                PROGRESO["texto"] = clave
                _pinta_pct()
            series[clave] = fn(*args)

    def pide_fx(moneda):
        sim = simbolo_fx(moneda)[0]
        pide(sim, descargar_serie, sim)

    for p in productos_cfg:
        f, cod = p.get("fuente"), p.get("codigo")
        if cod and f == "yahoo":
            pide(cod, descargar_serie, cod)
            pide_fx(p.get("moneda"))
        elif cod and f == "morningstar" and "MS:" + cod not in series:
            if cuenta:
                PROGRESO["hecho"] += 1
                PROGRESO["texto"] = cod
                _pinta_pct()
            ms = descargar_morningstar(cod)
            # Los codigos 0P... de Morningstar existen tambien en Yahoo con ".F": sirven
            # para cubrir huecos y, donde coinciden, dan un decimal mas.
            yh = descargar_serie(cod + ".F") if cod.startswith("0P") else {}
            series["MS:" + cod] = combinar_vl(ms, yh, p.get("corto", cod)) if ms else yh
        elif cod and f == "coingecko":
            pide("CG:" + cod, descargar_coingecko, cod)
        if p.get("respaldo"):
            pide(p["respaldo"], descargar_serie, p["respaldo"])
            pide_fx(p.get("respaldoMoneda"))
        if p.get("vivo"):
            pide("CG:" + p["vivo"], descargar_coingecko, p["vivo"])
    return series


def _prev_descargas(productos_cfg):
    """Cuántas consultas hará descarga_series(), para el contador de progreso."""
    n = 0
    for p in productos_cfg:
        f, cod = p.get("fuente"), p.get("codigo")
        if cod and f == "yahoo":
            n += 1 + (1 if simbolo_fx(p.get("moneda"))[0] else 0)
        elif cod and f == "morningstar":
            n += 1 + (1 if cod.startswith("0P") else 0)
        elif cod and f == "coingecko":
            n += 1
        if p.get("respaldo"):
            n += 1 + (1 if simbolo_fx(p.get("respaldoMoneda"))[0] else 0)
        if p.get("vivo"):
            n += 1
    return n


def serie_producto(p, carpeta, fresca=False):
    """Precio diario en euros de un producto suelto. Usa los precios guardados en la
    cache (descargando solo lo que falte) o, con fresca=True, los baja de nuevo."""
    global CACHE, SIN_RED, SOLO_FALTAN
    CACHE, SIN_RED, SOLO_FALTAN = os.path.join(carpeta, "cache"), False, not fresca
    _COTIZACIONES.pop(p.get("id"), None)
    p = dict(p, id=p.get("id") or "_suelto")
    s = precio_eur(p, descarga_series([p]))
    _COTIZACIONES.pop(p["id"], None)
    return s


def serie_cambio(moneda, carpeta):
    """Cambio diario de 'moneda' a euros ({} si es EUR), con cache."""
    global CACHE, SIN_RED, SOLO_FALTAN
    CACHE, SIN_RED, SOLO_FALTAN = os.path.join(carpeta, "cache"), False, True
    sim = simbolo_fx(moneda)[0]
    return descargar_serie(sim) if sim else {}


# --------------------------------------------- efectivo de las cuentas
# Qué movimientos mueven el dinero de una cuenta y con qué signo, según la cuenta
# que se mire: `cuenta` (la principal del movimiento) y `contrapartida` (la otra
# cuenta implicada). El saldo de una cuenta se recalcula con ellos, y el panel usa
# la misma regla para enseñar lo que queda sin reflejar en un saldo anotado a mano.
EFECTO_EFECTIVO = {"dividendo": (1, 0), "interes": (1, 0), "deposito": (1, -1),
                   "retirada": (-1, 1), "transferencia": (-1, 1), "traspaso": (-1, 1),
                   # Comisiones sueltas e impuestos pagados: dinero que SALE de la
                   # cuenta. (Compra y venta no van aquí: su dinero lo mueve una
                   # sola cuenta, ver EFECTO_COMPRA_VENTA.)
                   "comision": (-1, 0), "impuesto": (-1, 0),
                   # Cambio de divisa: sale de una cuenta y entra en otra distinta.
                   "cambio_divisa": (-1, 1)}
# Compra y venta: el dinero entra o sale de UNA sola cuenta. Si hay contrapartida
# es esa la que paga o cobra (así lo importa Portfolio Performance: en una compra
# la contrapartida es la cuenta corriente que desembolsa y «cuenta» es donde
# guardas el activo); si no la hay, la propia cuenta (el formulario del producto
# y su vínculo: «de qué cuenta sale el dinero»).
EFECTO_COMPRA_VENTA = {"compra": -1, "venta": 1}


def efecto_de(mov, cid):
    """+1 si el dinero entra en la cuenta `cid`, −1 si sale, 0 si no la toca."""
    if not cid:
        return 0
    t = mov.get("tipo")
    if t in EFECTO_COMPRA_VENTA:
        pagador = mov.get("contrapartida") or mov.get("cuenta")
        return EFECTO_COMPRA_VENTA[t] if pagador == cid else 0
    sc, cp = EFECTO_EFECTIVO.get(t, (0, 0))
    if mov.get("cuenta") == cid:
        return sc
    if mov.get("contrapartida") == cid:
        return cp
    return 0


def importe_en_cuenta(mov, mon, tc=None):
    """El importe de un movimiento expresado en la moneda `mon` de su cuenta (ahí
    vive el saldo). `tc` es una función fecha → euros por unidad de `mon`; si hace
    falta un cambio y no lo hay, devuelve None: no se inventa ninguna cifra.

    CONTRATO: la rama de `cambio_divisa` va PRIMERO y devuelve siempre. Lleva dos
    importes y se elige por la moneda de la cuenta. Si alguien la moviera debajo del
    atajo de `monedaOriginal`, la cuenta destino recibiría el importe de la de
    origen (dólares en una cuenta de euros) y el saldo saldría mal sin avisar.
    """
    # Un cambio de divisa lleva DOS importes, cada uno en su moneda: el que sale y
    # el que entra. No se convierten con el cambio del día, los pone el usuario (son
    # el extracto). Se elige por la moneda de la cuenta, que es lo que llega aquí.
    if mov.get("tipo") == "cambio_divisa":
        m = (mon or "").upper()
        if m and m == (mov.get("monedaSalida") or "").upper() and mov.get("importeSalida") is not None:
            return float(mov["importeSalida"])
        if m and m == (mov.get("monedaEntrada") or "").upper() and mov.get("importeEntrada") is not None:
            return float(mov["importeEntrada"])
        return None
    eur = mov.get("importe")
    if eur is None:
        return None
    if (mov.get("monedaOriginal") or "EUR").upper() == mon and mov.get("importeOriginal") is not None:
        return float(mov["importeOriginal"])        # anotado en la moneda de la cuenta
    if mon == "EUR":
        return float(eur)                           # el importe guardado ya está en euros
    t = tc(str(mov.get("fecha") or "")) if tc else None
    return round(float(eur) / t, 6) if t else None


# ---------------------------------------------------------------- construccion

def construir(cfg, carpeta, descargar=True):
    """
    Calcula todo lo que pinta el panel a partir de la cartera (productos, movimientos
    y valoraciones) y devuelve el diccionario DATOS. Con descargar=False no sale a
    internet: recalcula con los precios guardados en la cache. Con descargar="faltan"
    solo descarga los precios de productos nuevos.
    """
    global CACHE, SIN_RED, SOLO_FALTAN
    CACHE = os.path.join(carpeta, "cache")
    SIN_RED = not descargar
    SOLO_FALTAN = descargar == "faltan"
    AVISOS.clear()
    _COTIZACIONES.clear()

    productos_cfg = [dict(p) for p in cfg.get("productos", [])]
    for p in productos_cfg:
        p.setdefault("fuente", "manual")
        p.setdefault("corto", (p.get("nombre") or p["id"])[:24])

    print("\n=== 1. Precios ===" if descargar is True else "\n=== 1. Precios guardados ===")
    series = descarga_series(productos_cfg, contar=False)
    if cfg.get("movimientos"):
        # UN solo par para los dólares: USDEUR=X (euros por dólar). Es el que usa todo
        # el motor para pasar importes en dólares a euros, y el que el panel invierte
        # para volver a dólares: con EURUSD=X aparte eran dos series de Yahoo distintas
        # y la ida y la vuelta no cuadraban (céntimos de diferencia).
        sims = {s for r in REFERENCIAS.values() for s, _ in r["piezas"]} | {"USDEUR=X"}
        for sim in sims:
            if sim not in series:
                series[sim] = descargar_serie(sim)
        # Y el cambio de las monedas de las cuentas/productos (una cuenta en dólares
        # tiene que entrar en el panel en euros, con el cambio de cada día).
        monedas = {(p.get("moneda") or "EUR").upper() for p in productos_cfg}
        monedas |= {(c.get("moneda") or "EUR").upper() for c in cfg.get("cuentas", [])}
        for mon in monedas - {"EUR"}:
            sim = simbolo_fx(mon)[0]
            if sim and sim not in series:
                series[sim] = descargar_serie(sim)

    movs_por, vals_por = defaultdict(list), defaultdict(list)
    for m in cfg.get("movimientos", []):
        movs_por[m.get("producto")].append(m)
    for v in cfg.get("valoraciones", []):
        vals_por[v.get("producto")].append(v)

    # Escisiones (spin-offs): el coste que la entrega asigna al producto nuevo se
    # le resta al producto de origen, para que ni el aportado total ni la plusvalía
    # se muevan (nada de pérdida falsa). Es un movimiento sintético: se genera aquí
    # y no se guarda, así que si editas la entrega se rehace solo. Y los dos
    # productos quedan relacionados, para poder ver su rentabilidad combinada.
    relacionados = defaultdict(list)
    for m in [x for x in cfg.get("movimientos", []) if x.get("tipo") == "entrega"]:
        nuevo_id, origen_id = m.get("producto"), m.get("productoOrigen")
        if not nuevo_id or not origen_id or nuevo_id == origen_id:
            continue
        relacionados[nuevo_id].append(origen_id)
        relacionados[origen_id].append(nuevo_id)
        c = float(m.get("importe") or 0)
        if c > 0:
            movs_por[origen_id].append({"tipo": "reclasifica", "fecha": m["fecha"],
                                        "producto": origen_id, "importe": -c})

    # Fecha de valoracion: el ultimo precio o valor anotado que haya, sin pasar de hoy.
    ultimas = [v["fecha"] for v in cfg.get("valoraciones", [])]
    for p in productos_cfg:
        s = precio_eur(p, series) if p["fuente"] != "manual" else {}
        if s and movs_por.get(p["id"]):
            ultimas.append(max(s))
    fecha_extracto = min(d(max(ultimas)), hoy()) if ultimas else hoy()
    print(f"  Datos valorados a {fecha_extracto}")

    # ---- primera pasada: movimientos, precio actual y fechas ----
    productos, otros, pasivos, primera = [], [], [], None
    sin_posicion = []        # productos de «Mis datos» sin cartera: solo se ven en Productos

    def a_sin_posicion(p):
        """Un producto de «Mis datos» que no está en la cartera (sin compras, sin valores
        anotados o sin precio). Va a D.sinPosicion con forma de producto pero sin posición:
        así se puede ver su precio y su MACD en la pestaña Productos."""
        p["sinPosicion"] = True
        p["participaciones"] = 0
        p["valor"] = 0.0
        p["aportado"] = None
        p["plusvalia"] = 0.0
        p["rentabilidad"] = 0.0
        p["tir"] = 0.0
        p["realizado"] = 0.0
        p["dividendos"] = 0.0
        p["intereses"] = 0.0
        p["impuestosPagados"] = 0.0
        p["comisiones"] = 0.0
        p["ventas"] = []
        p["eventos"] = []
        p["flujos"] = []
        p["aportaciones"] = []
        p["tramos"] = None
        p["ventanas"] = None
        sin_posicion.append(p)

    for p in productos_cfg:
        if relacionados.get(p["id"]):
            p["relacionados"] = sorted(set(relacionados[p["id"]]))
        clave = p.get("tipo") if p.get("tipo") in TIPOS else "otro"
        p["tipoClave"] = clave
        p["tipo"] = p.get("tipoDetalle") or TIPOS[clave]
        p.setdefault("clase", CLASE_DEFECTO[clave])
        p["fuentePrecio"] = FUENTES.get(p["fuente"], p["fuente"])
        etq = ETIQUETAS.get(clave, ("Precio", "Unidades", "El precio"))
        if "ETP" in (p.get("tipoDetalle") or "").upper():
            etq = ("Precio del ETP", "Títulos", "El precio del ETP")
        p["etqPrecio"], p["etqUnidades"], p["etqVentanas"] = etq
        p["fuenteTexto"] = " · ".join(x for x in (
            p["fuentePrecio"], p.get("codigo"),
            f"convertido de {p.get('moneda')}" if p["fuente"] == "yahoo" and
            (p.get("moneda") or "EUR").upper() != "EUR" else None) if x)
        p["aportaciones"] = []
        movs = movs_por.get(p["id"], [])
        snaps = [[v["fecha"], float(v["valor"]), v.get("aportado")]
                 for v in sorted(vals_por.get(p["id"], []), key=lambda v: v["fecha"])]
        fechas_p = [m["fecha"] for m in movs] + [s[0] for s in snaps]

        if clave in ("efectivo", "deuda"):
            if not snaps:
                a_sin_posicion(p)
                continue
            p["snapshots"] = snaps
            (otros if clave == "efectivo" else pasivos).append(p)
            primera = d(snaps[0][0]) if primera is None else min(primera, d(snaps[0][0]))
            continue

        mv = aplicar_movimientos(p, movs)
        p["realizado"] = round(mv["realizado"], 2)
        p["ventas"] = mv["ventas"]
        p["dividendos"] = round(mv["dividendos"], 2)
        p["intereses"] = round(mv["intereses"], 2)
        p["impuestosPagados"] = round(mv["impuestos"], 2)
        # Para el desglose: las comisiones NO se restan aparte (ya van dentro del
        # importe de cada compra y venta), así que se enseñan como dato, no como sumando.
        p["comisiones"] = round(mv["comisiones"], 2)
        p["_mv"] = mv
        cotiza = p["fuente"] != "manual"
        serie = precio_eur(p, series) if cotiza else {}
        if cotiza and not serie:
            if snaps:
                aviso(f"{p['corto']}: no encuentro su precio en {p['fuentePrecio']}; "
                      "uso los valores que has anotado a mano.")
                cotiza = False
            else:
                aviso(f"{p['corto']}: no encuentro su precio en {p['fuentePrecio']}. "
                      "Comprueba el identificador o mete su valor a mano.")
                a_sin_posicion(p)
                continue

        if cotiza:
            if not mv["eventos"]:
                # Sin compras: no está en la cartera, pero su precio se ve en Productos.
                p["_precio"] = serie
                a_sin_posicion(p)
                continue
            # El panel distingue fondos (valor liquidativo) del resto (cotizacion).
            p["origen"] = "csv" if clave in ("fondo", "pension") else "ordenes"
            nav_hoy = valor_en(serie, fecha_extracto, margen=3650) or 0.0
            p["nav"] = nav_hoy
            p["navFecha"] = fecha_en(serie, fecha_extracto, 3650)
            if p["navFecha"] and (fecha_extracto - d(p["navFecha"])).days > 7:
                aviso(f"{p['corto']}: el último precio que tengo es del {p['navFecha']}.")
            for m in sorted(movs, key=lambda x: x["fecha"]):
                if m.get("tipo") != "compra":
                    continue
                u, imp = float(m.get("unidades") or 0), float(m.get("importe") or 0)
                com = float(m.get("comision") or 0)
                p["aportaciones"].append({
                    "fecha": m["fecha"], "importe": round(imp, 2),
                    "participaciones": round(u, 6), "precio": r4((imp - com) / u) if u else None,
                    "comision": com, "tipoOrden": m.get("nota") or None,
                    # De una compra ya vendida (toda o en parte) no se enseña "cuánto vale hoy".
                    "valor": None if id(m) in mv["vendidas"] else round(u * nav_hoy, 2),
                })
        else:
            p["origen"] = "manual"
            if not snaps:
                a_sin_posicion(p)
                continue
            p["snapshots"] = snaps
            for m in movs:
                if m.get("tipo") == "compra":
                    p["aportaciones"].append({"fecha": m["fecha"], "importe": round(float(m.get("importe") or 0), 2)})

        # Marcadores de la gráfica: compras, ventas y dividendos con su fecha y su
        # importe. La gráfica los pinta como triángulos (compra hacia arriba, venta
        # hacia abajo) y rombos (dividendo). Se filtran con el zoom en el frontend
        # porque solo se dibujan si su fecha está en la ventana.
        p["eventos"] = [
            {"fecha": m["fecha"], "tipo": m["tipo"],
             "importe": round(float(m.get("importe") or 0), 2)}
            for m in sorted(movs, key=lambda x: x["fecha"])
            if m.get("tipo") in ("compra", "venta", "dividendo")
        ]

        pf = d(min(fechas_p))
        primera = pf if primera is None else min(primera, pf)
        productos.append(p)

    # ---- propietario y moneda de cada componente (los filtros del panel) ----
    props_cfg = cfg.get("propietarios") or []
    defecto_prop = "compartido"   # lo que no tenga propietario asignado es de la familia
    prop_de_cuenta = {c["id"]: (c.get("propietario") or "") for c in cfg.get("cuentas", [])}

    def _dueño_de(m):
        return (m.get("propietario") or prop_de_cuenta.get(m.get("cuenta") or "", "") or "")

    for p in productos + otros + pasivos + sin_posicion:
        p.setdefault("propietario", "")
        p.setdefault("cuenta", "")
        if not p.get("propietario"):
            p["propietario"] = defecto_prop
        p["duenos"] = {p["propietario"]: 1.0}
    for p in productos:
        # Quién es dueño de cada producto: las unidades compradas por propietario
        # (Tesla, por ejemplo, se compra desde cuentas de David y de Gina).
        acc = defaultdict(float)
        for m in movs_por.get(p["id"], []):
            if m.get("tipo") in ("compra", "venta"):
                acc[_dueño_de(m) or defecto_prop] += (1 if m.get("tipo") == "compra" else -1) * \
                    float(m.get("unidades") or 0)
        acc = {k: v for k, v in acc.items() if v > 1e-9}
        if not acc:
            acc = {p["propietario"]: 1.0}
        total_u = sum(acc.values())
        p["duenos"] = {k: v / total_u for k, v in acc.items()}
        p["propietario"] = max(p["duenos"], key=p["duenos"].get)
        cta = next((c for c in cfg.get("cuentas", []) if c["id"] == p.get("cuenta")), None)
        p["cuentaNombre"] = cta["nombre"] if cta else ""
    for p in otros + pasivos + sin_posicion:
        p["duenos"] = {p["propietario"]: 1.0}
        cta = next((c for c in cfg.get("cuentas", []) if c["id"] == p.get("cuenta")), None)
        p["cuentaNombre"] = cta["nombre"] if cta else ""

    if not (productos or otros or pasivos):
        print("\nLa cartera está vacía: todavía no hay nada que calcular.")
        return None

    if primera is None or primera > fecha_extracto:
        primera = fecha_extracto
    eje = rango_fechas(primera, fecha_extracto)
    eje_iso = [f.isoformat() for f in eje]
    n = len(eje)
    print(f"\n=== 2. Serie diaria: {eje_iso[0]} -> {eje_iso[-1]} ({n} dias) ===")

    # ---- productos de «Mis datos» sin cartera: solo su serie de precio ----
    for p in sin_posicion:
        p["serie"] = [None] * n
        p["serieAportado"] = [None] * n
        p["slotColor"] = PALETA.get(p.get("slot", 1), PALETA[1])
        if p.get("_precio"):
            p["navSerie"] = [r4(v) for v in rellenar(p["_precio"], eje)]
            p["nav"] = valor_en(p["_precio"], fecha_extracto, margen=3650)
            p["navFecha"] = fecha_en(p["_precio"], fecha_extracto, 3650)
            p["ventanas"] = ventanas_precio(p["navSerie"], n, fecha_extracto, eje_iso)
            p["desde"] = next((f for f, v in zip(eje_iso, p["navSerie"]) if v), None)
        else:
            p["navSerie"] = None
            p["nav"] = None
            p["navFecha"] = None
            p["desde"] = None

    # ---- segunda pasada: series de valor diarias ----
    for p in productos:
        origen = p.get("origen", "manual")
        p["slotColor"] = PALETA.get(p.get("slot", 1), PALETA[1])

        if origen in ("csv", "ordenes"):
            nav_diario = rellenar(precio_eur(p, series), eje)
            part_acum, ap_acum = [0.0] * n, [0.0] * n
            idx = {f: i for i, f in enumerate(eje_iso)}
            for f, du, dap in p["_mv"]["eventos"]:
                i = idx.get(f)
                if i is None:
                    i = 0 if f < eje_iso[0] else n - 1
                part_acum[i] += du
                ap_acum[i] += dap
            for i in range(1, n):
                part_acum[i] += part_acum[i - 1]
                ap_acum[i] += ap_acum[i - 1]

            ultimo = None
            serie_valor = []
            for i in range(n):
                nv = nav_diario[i] or ultimo
                ultimo = nv or ultimo
                serie_valor.append(round(part_acum[i] * nv, 2) if nv else None)

            # Antes de la primera aportacion el producto no existia: en vez de
            # una linea plana en cero, no dibujamos nada.
            i0 = next((i for i, v in enumerate(part_acum) if v > 1e-9), 0)
            serie_ap = [round(x, 2) for x in ap_acum]
            for i in range(i0):
                serie_valor[i] = None
                serie_ap[i] = None
            p["serie"] = serie_valor
            p["serieAportado"] = serie_ap
            p["navSerie"] = [r4(v) for v in nav_diario]
            p["participaciones"] = round(part_acum[-1], 6)
            p["valor"] = serie_valor[-1] or 0.0
            p["aportado"] = round(ap_acum[-1], 2)
            p["desde"] = min(e[0] for e in p["_mv"]["eventos"])
            if origen == "ordenes":
                p["titulos"] = round(part_acum[-1], 4)
                p["precioMedio"] = r4(p["aportado"] / part_acum[-1]) if part_acum[-1] else None
                p["precioActual"] = r4(p["nav"])

        else:  # manual: interpola entre snapshots
            snaps = [(d(s[0]), float(s[1]), (s[2] if len(s) > 2 else None))
                     for s in p["snapshots"]]
            serie, serie_ap = [], []
            for f in eje:
                if f < snaps[0][0]:
                    serie.append(None)
                    serie_ap.append(None)
                    continue
                v = ap = None
                for j in range(len(snaps)):
                    if j == len(snaps) - 1 or f <= snaps[j + 1][0]:
                        if j == len(snaps) - 1 or f == snaps[j][0]:
                            v, ap = snaps[j][1], snaps[j][2]
                        else:
                            f0, v0, a0 = snaps[j]
                            f1, v1, a1 = snaps[j + 1]
                            t = (f - f0).days / max((f1 - f0).days, 1)
                            v = v0 + (v1 - v0) * t
                            ap = (a0 + (a1 - a0) * t) if (a0 is not None and a1 is not None) else a0
                        break
                serie.append(r2(v))
                serie_ap.append(r2(ap))
            p["serie"] = serie
            p["serieAportado"] = serie_ap
            p["navSerie"] = None
            p["valor"] = snaps[-1][1]
            p["aportado"] = snaps[-1][2]
            p["desde"] = snaps[0][0].isoformat()
            # Si tiene aportaciones anotadas como movimientos, el aportado sale de ahi.
            eventos = p["_mv"]["eventos"]
            if eventos:
                acum, serie_ap = 0.0, []
                pend = sorted(eventos)
                for f in eje_iso:
                    while pend and pend[0][0] <= f:
                        acum += pend.pop(0)[2]
                    serie_ap.append(r2(acum))
                p["serieAportado"] = serie_ap
                p["aportado"] = round(acum + sum(e[2] for e in pend), 2)
                p["desde"] = min(p["desde"], min(e[0] for e in eventos))
            for f, v, a in snaps:
                p["aportaciones"].append({"fecha": f.isoformat(), "importe": None,
                                          "valor": v, "tipo": "snapshot"})

    # ---- metricas por producto ----
    print("\n=== 4. Metricas ===")
    flujos_globales, valor_conocido, valor_tir = [], 0.0, 0.0

    for p in productos:
        val, ap = p.get("valor") or 0.0, p.get("aportado")
        p["valor"] = round(val, 2)
        flujos = [(d(f), v) for f, v in p["_mv"]["flujos"]]
        p["flujos"] = [[f, round(v, 2)] for f, v in p["_mv"]["flujos"]]   # para la TIR del panel
        if flujos:
            flujos_globales.extend(flujos)
            valor_tir += val
        if ap is not None and ap > 0:
            p["aportado"] = round(ap, 2)
            p["plusvalia"] = round(val - ap, 2)
            p["rentabilidad"] = r4((val - ap) / ap)
            p["tir"] = r4(xirr(flujos + [(fecha_extracto, val)])) if flujos else None
            valor_conocido += val
        else:
            p["aportado"] = None
            p["plusvalia"] = None
            p["rentabilidad"] = None
            p["tir"] = None

        # rendimiento del subyacente en varias ventanas
        if p.get("navSerie"):
            p["ventanas"] = ventanas_precio(p["navSerie"], n, fecha_extracto, eje_iso)

        etq = p["corto"]
        rr = f"{p['rentabilidad']*100:+6.2f}%" if p.get("rentabilidad") is not None else "    n/d"
        tt = f"{p['tir']*100:+6.2f}%" if p.get("tir") is not None else "    n/d"
        print(f"  {etq:22s} valor {p['valor']:10,.2f}  aportado "
              f"{(p['aportado'] or 0):10,.2f}  rent {rr}  TIR {tt}")

    # ---- totales ----

    # Lo que cada cuenta RINDE (intereses, dividendos, comisiones e impuestos de la
    # propia cuenta). Su «aportado» es el saldo menos eso: lo que rendió no es
    # dinero de tu bolsillo. Así el efectivo cuenta como dinero metido y el
    # patrimonio cuadra con aportado + ganancia, igual que en Portfolio Performance.
    RENDIMIENTO = {"interes": 1, "dividendo": 1, "comision": -1, "impuesto": -1}
    movs_cuenta, rend_cuenta = defaultdict(list), defaultdict(list)
    for m in cfg.get("movimientos", []):
        for key in {m.get("cuenta"), m.get("contrapartida")} - {None, ""}:
            movs_cuenta[key].append(m)
        sgn = RENDIMIENTO.get(m.get("tipo"))
        if sgn and m.get("cuenta") and m.get("importe"):
            rend_cuenta[m["cuenta"]].append((m["fecha"], sgn * float(m["importe"])))

    def suma_manual(lista, signo):
        total = 0.0
        series_extra = []
        for it in lista:
            snaps = sorted(it.get("snapshots", []), key=lambda s: s[0])
            if not snaps:
                continue
            # El saldo está guardado en la moneda de la cuenta: al panel entra en euros.
            mon = (it.get("moneda") or "EUR").upper()
            fx = series.get(simbolo_fx(mon)[0]) if mon != "EUR" else None
            if mon != "EUR" and not fx and not series.get("EURUSD=X"):
                aviso(f"{it.get('corto') or it.get('nombre')}: no tengo el cambio a "
                      f"euros de {mon}; su saldo se muestra sin convertir.")

            def a_eur(fecha, v, _mon=mon, _fx=fx):
                if _mon == "EUR":
                    return v
                x = valor_en(_fx or {}, fecha, 5)
                if x:
                    return v * x
                inv = valor_en(series.get("EURUSD=X") or {}, fecha, 5)
                return v / inv if inv else v

            sn = [[f, a_eur(f, v), a] for f, v, a in snaps]
            nativo = float(snaps[-1][1])
            total += signo * float(sn[-1][1])
            serie, j = [], -1
            for f in eje:
                while j + 1 < len(sn) and d(sn[j + 1][0]) <= f:
                    j += 1
                v = float(sn[j][1]) if j >= 0 else None
                serie.append(r2(signo * v) if v is not None else None)
            # Aportado de una cuenta = saldo − lo que ha rendido, día a día.
            serie_ap, aportado = [None] * len(eje), None
            if it.get("tipoClave") == "efectivo":
                # Sin movimientos no hay rendimiento que separar: todo el saldo
                # cuenta como dinero metido. El aportado puede salir negativo
                # (dividendos acumulados mayores que el saldo) y también cuadra:
                # ese dinero ya está en los productos que compraste con él.
                pend = sorted(rend_cuenta.get(it.get("cuenta"), [])) \
                    if movs_cuenta.get(it.get("cuenta")) else []
                acum, k = 0.0, 0
                for i, f in enumerate(eje_iso):
                    while k < len(pend) and pend[k][0] <= f:
                        acum += pend[k][1]
                        k += 1
                    if serie[i] is not None:
                        serie_ap[i] = r2(serie[i] - acum)
                aportado = serie_ap[-1]
            valor_ult = round(signo * float(sn[-1][1]), 2)
            series_extra.append({**it, "serie": serie,
                                 "serieAportado": serie_ap,
                                 "aportaciones": [],
                                 "valor": valor_ult,
                                 "valorNat": round(nativo, 2),
                                 "aportado": aportado,
                                 "plusvalia": round(valor_ult - aportado, 2) if aportado is not None else None,
                                 "rentabilidad": r4((valor_ult - aportado) / aportado)
                                 if aportado and aportado > 0 else None,
                                 "tir": None,
                                 "desde": snaps[0][0],
                                 "slotColor": PALETA.get(it.get("slot", 8), PALETA[8])})
        return total, series_extra

    tot_otros, ser_otros = suma_manual(otros, 1)
    tot_pasivos, ser_pasivos = suma_manual(pasivos, -1)

    # Las cuentas con saldo y movimientos también aportan: sin esto el patrimonio
    # (que sí incluye el efectivo) no cuadra con aportado + ganancia.
    con_aporte = productos + ser_otros
    for p in ser_otros:
        if p.get("aportado") is not None:
            valor_conocido += p["valor"]

    serie_total, serie_ap_total = [], []
    for i in range(n):
        s = sum((p["serie"][i] or 0) for p in productos)
        for e in ser_otros + ser_pasivos:
            s += e["serie"][i] or 0
        serie_total.append(round(s, 2))
        serie_ap_total.append(round(sum((p["serieAportado"][i] or 0) for p in con_aporte), 2))

    patrimonio = round(serie_total[-1], 2)
    aportado_total = round(sum(p["aportado"] or 0 for p in con_aporte), 2)
    plusvalia_total = round(valor_conocido - aportado_total, 2)
    flujos_globales.append((fecha_extracto, valor_tir))
    tir_total = r4(xirr(flujos_globales))
    realizado_total = round(sum(p.get("realizado") or 0 for p in productos), 2)
    dividendos_total = round(sum(p.get("dividendos") or 0 for p in productos), 2)
    # Intereses, dividendos, impuestos y comisiones anotados en una CUENTA y no en
    # un producto (así los apunta Portfolio Performance: los de Trade Republic,
    # MyInvestor, el monetario de Revolut…). Sin esto los KPI no cuadran con PP.
    intereses_cuenta = dividendos_cuenta = impuestos_cuenta = comisiones_cuenta = 0.0
    for m in cfg.get("movimientos", []):
        if m.get("producto"):
            continue                  # esos ya están contados en su producto
        t, imp = m.get("tipo"), float(m.get("importe") or 0)
        ret = float(m.get("impuestos") or 0)
        com = float(m.get("comision") or 0)
        # Como en los productos: la comisión y la retención de CUALQUIER movimiento de
        # la cuenta cuentan, no solo las de intereses y dividendos.
        comisiones_cuenta += com
        impuestos_cuenta += ret
        if t in ("interes", "dividendo"):
            # El importe es lo neto que entró en la cuenta; lo bruto (lo que
            # rindió) suma también la retención y la comisión que le quitaron.
            bruto = imp + ret + com
            if t == "interes":
                intereses_cuenta += bruto
            else:
                dividendos_cuenta += bruto
        elif t == "impuesto":
            impuestos_cuenta += imp
        elif t == "comision":
            comisiones_cuenta += imp
    intereses_total = round(sum(p.get("intereses") or 0 for p in productos) + intereses_cuenta, 2)
    dividendos_total = round(dividendos_total + dividendos_cuenta, 2)
    impuestos_total = round(sum(p.get("impuestosPagados") or 0 for p in productos) + impuestos_cuenta, 2)

    for p in productos + ser_otros + ser_pasivos + sin_posicion:
        p["peso"] = r4(p["valor"] / patrimonio) if patrimonio else 0

    # agregados
    def agrupar(campo):
        acc = defaultdict(float)
        slot = {}
        for p in productos:
            k = p.get(campo) or "Otros"
            acc[k] += p["valor"]
            slot.setdefault(k, p.get("slot", 8))
        for e in ser_otros:
            k = e.get(campo) or "Otros"
            acc[k] += e["valor"]
            slot.setdefault(k, e.get("slot", 8))
        return [{"nombre": k, "valor": round(v, 2),
                 "peso": r4(v / patrimonio) if patrimonio else 0,
                 "color": PALETA.get(slot[k], PALETA[8])}
                for k, v in sorted(acc.items(), key=lambda x: -x[1])]

    # aportaciones mensuales
    meses = sorted({a["fecha"][:7] for p in productos for a in p["aportaciones"]
                    if a.get("importe")})
    por_producto = {}
    for p in productos:
        acc = defaultdict(float)
        for a in p["aportaciones"]:
            if a.get("importe"):
                acc[a["fecha"][:7]] += a["importe"]
        por_producto[p["id"]] = [round(acc.get(m, 0), 2) for m in meses]
    total_mes = [round(sum(por_producto[p["id"]][i] for p in productos), 2)
                 for i in range(len(meses))]

    # hitos
    hitos = []
    for h in cfg.get("hitos", []):
        idx = next((i for i, v in enumerate(serie_total) if v >= h), None)
        hitos.append({"importe": h, "fecha": eje_iso[idx] if idx is not None else None})

    # racha y ritmo
    racha = 0
    if meses:
        ref = dt.date(int(meses[-1][:4]), int(meses[-1][5:7]), 1)
        vistos = set(meses)
        while True:
            k = f"{ref.year:04d}-{ref.month:02d}"
            if k in vistos:
                racha += 1
                ref = (ref.replace(day=1) - dt.timedelta(days=1)).replace(day=1)
            else:
                break
    ult12 = total_mes[-12:] if len(total_mes) >= 12 else total_mes
    ritmo = round(sum(ult12) / max(len(ult12), 1), 2)

    # maxima caida del patrimonio
    pico, dd_max, dd_fecha = 0.0, 0.0, None
    for i, v in enumerate(serie_total):
        pico = max(pico, v)
        if pico > 0:
            caida = v / pico - 1
            if caida < dd_max:
                dd_max, dd_fecha = caida, eje_iso[i]


    # ================================================================
    #  Analitica ampliada: tramos de aportacion, precio medio,
    #  comisiones, rentabilidad por ano, resumen mensual y comparador.
    # ================================================================
    todos_p = productos + ser_otros + ser_pasivos
    inv = [p for p in productos if p.get("origen") in ("csv", "ordenes")]
    idx_fecha = {f: i for i, f in enumerate(eje_iso)}

    # --- tramos de aportacion, con la estadistica de CADA producto ---
    for p in productos:
        imp = sorted(x["importe"] for x in p["aportaciones"] if x.get("importe"))
        if not imp:
            continue
        q1 = imp[len(imp) // 3] if len(imp) >= 6 else None
        q2 = imp[2 * len(imp) // 3] if len(imp) >= 6 else None
        p["tramos"] = {"p33": r2(q1), "p67": r2(q2), "min": r2(imp[0]),
                       "max": r2(imp[-1]), "mediana": r2(imp[len(imp) // 2]),
                       "n": len(imp)}
        for x in p["aportaciones"]:
            if x.get("importe") is None:
                continue
            if q1 is None:
                x["nivel"] = 1
            else:
                # El tramo alto es ESTRICTAMENTE mayor que el p67. Si no, cuando
                # repites mucho un mismo importe (tus 900 EUR al World) ese importe
                # se cuela en "extraordinaria" y el tramo normal se queda vacio.
                x["nivel"] = 0 if x["importe"] < q1 else (2 if x["importe"] > q2 else 1)
        if p.get("origen") == "csv" and p.get("participaciones"):
            p["precioMedio"] = r4(p["aportado"] / p["participaciones"])

    # --- comisiones ---
    lineas_com, base_com = [], 0.0
    for p in productos:
        if p.get("ter") and p.get("valor"):
            lineas_com.append({"id": p["id"], "nombre": p["corto"], "ter": p["ter"],
                               "valor": p["valor"], "anual": r2(p["valor"] * p["ter"]),
                               "color": p["slotColor"]})
            base_com += p["valor"]
    total_com = round(sum(c["anual"] for c in lineas_com), 2)
    pagadas = round(sum(p["_mv"]["comisiones"] for p in productos) + comisiones_cuenta, 2)
    comisiones = {"lineas": lineas_com, "anual": total_com,
                  "base": round(base_com, 2),
                  "terPonderado": r4(total_com / base_com) if base_com else None,
                  "compraventaPagada": pagadas}

    # --- flujos diarios ---
    flujo_prod = {p["id"]: [0.0] * n for p in productos}
    flujo_inv = [0.0] * n
    ids_inv = {p["id"] for p in inv}
    for p in productos:
        # Dinero que entra en el producto: compras y comisiones suman; ventas y
        # dividendos cobrados restan (es dinero que sale de la cartera).
        for f, v in p["_mv"]["flujos"]:
            i = idx_fecha.get(f)
            if i is None:
                continue
            flujo_prod[p["id"]][i] -= v
            if p["id"] in ids_inv:
                flujo_inv[i] -= v

    # La serie de lo que sí cotiza. Los días sin ningún dato van en None, no en 0:
    # una cartera que aún no existe no «pierde» nada, y con 0.0 el índice encadenado
    # se hundía un 95 % al día (de ahí las barras de −95 % de 2007, 2008 y 2015 y
    # unas métricas de riesgo sin sentido).
    serie_inv = [None] * n
    for p in inv:
        for i in range(n):
            v = p["serie"][i]
            if v is not None:
                serie_inv[i] = (serie_inv[i] or 0.0) + v

    def indice_twr(valores, flujos):
        """
        Rentabilidad encadenada, limpia del efecto de cuando entra el dinero.
        El dia que empieza la posicion cuenta la diferencia entre lo que pagaste
        (comisiones incluidas) y el cierre de ese dia.

        Antes del primer dia con datos el indice no existe (None): asi la serie y las
        metricas empiezan cuando empieza la cartera, no en la primera fecha de precios.
        """
        out, ant, nivel = [], None, 100.0
        for i in range(len(valores)):
            v = valores[i]
            f = flujos[i] if i < len(flujos) else 0.0
            if v is None:
                out.append(None if ant is None else nivel)
                continue
            if ant is None or ant <= 1:
                if f > 0:
                    nivel *= max(v / f, 0.05)
            else:
                nivel *= 1.0 + max((v - f) / ant - 1.0, -0.95)
            out.append(nivel)
            ant = v
        return out

    idx_cartera = indice_twr(serie_inv, flujo_inv)

    def base_ano_de(idx, ini):
        """Nivel del índice al cerrar el año anterior. Si aún no existía (la cartera
        empieza ese año), la base es 100, que es donde arranca el índice."""
        for k in range(ini - 1, -1, -1):
            if idx[k] is not None:
                return idx[k]
        return 100.0

    def indice_pesos(pesos):
        """Compra y mantener con pesos fijos, base 100."""
        tot = sum(pesos.values())
        if not tot:
            return None
        navs = {}
        for pid in pesos:
            p = next((x for x in productos if x["id"] == pid), None)
            if not p or not p.get("navSerie"):
                return None
            navs[pid] = p["navSerie"]
        i0 = next((i for i in range(n) if all(navs[k][i] for k in navs)), None)
        if i0 is None:
            return None
        out = [None] * n
        ult = {k: navs[k][i0] for k in navs}
        for i in range(i0, n):
            s = 0.0
            for k, peso in pesos.items():
                v = navs[k][i] or ult[k]
                ult[k] = v
                s += (peso / tot) * v / navs[k][i0]
            out[i] = round(s * 100, 4)
        return out

    def metricas_indice(idx, rf=None):
        pts = [i for i, v in enumerate(idx) if v]
        if len(pts) < 30:
            return None
        i0, i1 = pts[0], pts[-1]
        anos = (d(eje_iso[i1]) - d(eje_iso[i0])).days / 365.25
        rent = idx[i1] / idx[i0] - 1
        cagr = (idx[i1] / idx[i0]) ** (1 / anos) - 1 if anos > 0.15 else None
        rs, ant = [], None
        for i in range(i0, i1 + 1):
            if d(eje_iso[i]).weekday() >= 5 or not idx[i]:
                continue
            if ant:
                rs.append(idx[i] / ant - 1)
            ant = idx[i]
        vol = None
        if len(rs) > 20:
            mu = sum(rs) / len(rs)
            vol = math.sqrt(sum((x - mu) ** 2 for x in rs) / (len(rs) - 1)) * math.sqrt(252)
        pico, dd, ddf = 0.0, 0.0, None
        for i in range(i0, i1 + 1):
            if not idx[i]:
                continue
            pico = max(pico, idx[i])
            c = idx[i] / pico - 1
            if c < dd:
                dd, ddf = c, eje_iso[i]
        return {"rentTotal": r4(rent), "cagr": r4(cagr), "vol": r4(vol),
                "sharpe": r4((cagr - rf) / vol) if (cagr is not None and vol and rf is not None) else None,
                "maxDD": r4(dd), "maxDDFecha": ddf, "desde": eje_iso[i0], "hasta": eje_iso[i1]}

    # El tipo sin riesgo sale de tu propio fondo monetario, si tienes uno, no de una
    # tabla externa. Sin monetario, el comparador no calcula el ratio de Sharpe.
    sin_riesgo = next((p["id"] for p in productos if p.get("navSerie") and "monetari" in
                       " ".join(str(p.get(k, "")) for k in ("tipo", "clase", "nombre")).lower()), None)
    idx_mon = indice_pesos({sin_riesgo: 1}) if sin_riesgo else None
    m_mon = metricas_indice(idx_mon) if idx_mon else None
    rf = m_mon["cagr"] if m_mon else None

    comparador = []
    for c in cfg.get("comparador", []):
        idx = idx_cartera if c.get("real") else indice_pesos(c.get("pesos", {}))
        if not idx:
            aviso("Comparador: no puedo construir '%s'." % c.get("nombre"))
            continue
        met = metricas_indice(idx, rf)
        if not met:
            continue
        comparador.append({"id": c["id"], "nombre": c["nombre"], "real": bool(c.get("real")),
                           "pesos": c.get("pesos"), "indice": [r2(v) for v in idx],
                           "metricas": met,
                           # El tipo sin riesgo, para que el panel pueda recalcular
                           # las métricas de «Tu cartera» con los filtros puestos.
                           "rf": r4(rf)})

    # --- rentabilidad por ano natural ---
    # TU rentabilidad en cada producto y ano: la de tu posicion, encadenada desde el
    # precio real que pagaste (con comisiones) y sin que cuente cuando metiste cada
    # euro. En un ano completo coincide con la publicada del fondo; el primer ano
    # cuenta desde tu primera compra.
    idx_prod = {p["id"]: indice_twr(p["serie"], flujo_prod[p["id"]]) for p in inv}
    anos_nat = sorted({f[:4] for f in eje_iso})
    rent_anual = {"anos": anos_nat, "cartera": [], "parcial": [],
                  "porProducto": {p["id"]: [] for p in inv},
                  "desde": {p["id"]: [] for p in inv}}
    primer_dia = {p["id"]: next((i for i, v in enumerate(p["serie"]) if v is not None), None)
                  for p in inv}
    for ano in anos_nat:
        ini = next(i for i, f in enumerate(eje_iso) if f[:4] == ano)
        fin = max(i for i, f in enumerate(eje_iso) if f[:4] == ano)
        base_ano = ini - 1 if ini > 0 else None
        fin_c = idx_cartera[fin]
        b = base_ano_de(idx_cartera, ini) if fin_c is not None else None
        rent_anual["cartera"].append(r4(fin_c / b - 1) if (fin_c is not None and b) else None)
        rent_anual["parcial"].append(ano in (anos_nat[0], anos_nat[-1]))
        for p in inv:
            i0 = primer_dia[p["id"]]
            ix = idx_prod[p["id"]]
            fin_p = ix[fin] if i0 is not None else None
            if i0 is None or i0 > fin or fin_p is None:
                rent_anual["porProducto"][p["id"]].append(None)
                rent_anual["desde"][p["id"]].append(None)
                continue
            empieza_aqui = base_ano is None or i0 > base_ano
            bb = 100.0 if empieza_aqui else (ix[base_ano] or base_ano_de(ix, ini))
            rent_anual["porProducto"][p["id"]].append(r4(fin_p / bb - 1) if bb else None)
            rent_anual["desde"][p["id"]].append(eje_iso[i0] if empieza_aqui else None)

    # --- resumen mes a mes ---
    meses_nat = sorted({f[:7] for f in eje_iso})
    resumen_mensual = []
    for mes in meses_nat:
        idxs = [i for i, f in enumerate(eje_iso) if f[:7] == mes]
        i_ini, i_fin, ant = idxs[0], idxs[-1], idxs[0] - 1

        def suma(i):
            return sum((p["serie"][i] or 0) for p in todos_p) if i >= 0 else 0.0

        v0, v1 = suma(ant), suma(i_fin)
        ap = 0.0
        nuevos, detalle = 0.0, {}
        for p in todos_p:
            s = p["serie"]
            pv0 = (s[ant] or 0) if ant >= 0 else 0.0
            pv1 = s[i_fin] or 0.0
            fp = flujo_prod.get(p["id"])
            pap = sum(fp[i] for i in idxs) if fp else 0.0
            if p.get("tipoClave") == "efectivo":
                # Una cuenta no tiene «flujos» de producto: lo que metes o sacas
                # de ella se ve en su curva de aportado (saldo − rendimiento).
                sa = p.get("serieAportado") or []
                a0 = sa[ant] if ant >= 0 and sa[ant] is not None else 0.0
                a1 = sa[i_fin] if sa[i_fin] is not None else a0
                pap = a1 - a0
            ap += pap
            # Un producto sin coste registrado (efectivo, pensiones) que aparece
            # a mitad de mes no es "el mercado subiendo": es que entra al panel.
            estrena = (ant < 0 or s[ant] is None) and s[i_fin] is not None
            pnuevo = pv1 if (estrena and p.get("aportado") is None) else 0.0
            nuevos += pnuevo
            if pv1 or pv0 or pap:
                detalle[p["id"]] = {"inicio": r2(pv0), "fin": r2(pv1), "aportado": r2(pap),
                                    "nuevo": r2(pnuevo), "mercado": r2(pv1 - pv0 - pap - pnuevo)}
        b = idx_cartera[ant] if ant >= 0 else idx_cartera[i_ini]
        resumen_mensual.append({
            "mes": mes, "inicio": r2(v0), "fin": r2(v1), "aportado": r2(ap),
            "nuevo": r2(nuevos), "mercado": r2(v1 - v0 - ap - nuevos),
            "rentabilidad": r4(idx_cartera[i_fin] / b - 1) if b else None,
            "porProducto": detalle,
        })

    # ---- ¿y si lo hubieras metido todo en un indexado? ----
    # Se compara con TODO tu patrimonio (productos, cuentas de efectivo y lo que
    # valoras a mano) y con las entradas y salidas de dinero de tu bolsillo: son
    # los cambios de la curva de aportado total, que solo se mueve cuando entra o
    # sale dinero (los intereses, dividendos y subidas no la tocan). Así las cifras
    # de esta sección cuadran con las de la pestaña Patrimonio.
    flujo_total = [0.0] * n
    for i in range(1, n):
        dif = (serie_ap_total[i] or 0) - (serie_ap_total[i - 1] or 0)
        if abs(dif) >= 0.005:
            flujo_total[i] = dif

    def _compara(serie_val, flujos_dia, serie_ap):
        """«¿Y si lo hubieras metido todo en un indexado?» para una serie de valor y sus
        flujos diarios (dinero que entra, en positivo): mismas fechas, mismo dinero.
        Devuelve el bloque `comparacion` (o None si no hay nada que comparar)."""
        if not any(flujos_dia):
            return None
        # serie_inv lleva None los días anteriores a la primera inversión (serie_total no).
        tuya = [round(v, 2) if v is not None else None for v in serie_val]
        i0 = next((i for i in range(n) if flujos_dia[i] or tuya[i]), None)
        if i0 is None or tuya[-1] is None:
            return None
        aportado_c = [round(serie_ap[i], 2) if i >= i0 else None for i in range(n)]
        flujos_c = [(d(eje_iso[i]), -flujos_dia[i]) for i in range(n) if flujos_dia[i]]

        refs = []
        for rid, ref in REFERENCIAS.items():
            precios = [rellenar(series.get(sim, {}), eje) for sim, _ in ref["piezas"]]
            primeros = [next((v for v in pr if v), None) for pr in precios]
            if not all(primeros):
                continue
            unidades, serie_r, antes = [0.0] * len(precios), [], False
            for i in range(n):
                pr_hoy = [precios[k][i] or primeros[k] for k in range(len(precios))]
                if flujos_dia[i]:
                    antes = antes or any(precios[k][i] is None for k in range(len(precios)))
                    for k, (_, peso) in enumerate(ref["piezas"]):
                        unidades[k] += flujos_dia[i] * peso / pr_hoy[k]
                valor_r = sum(unidades[k] * pr_hoy[k] for k in range(len(precios)))
                serie_r.append(round(valor_r, 2) if i >= i0 else None)
            refs.append({"id": rid, "nombre": ref["nombre"], "detalle": ref["detalle"],
                         "serie": serie_r, "valor": serie_r[-1],
                         "tir": r4(xirr(flujos_c + [(fecha_extracto, serie_r[-1])])),
                         # Los precios crudos de cada pieza: el panel los usa para
                         # volver a montar esta comparación CON los filtros puestos.
                         "piezas": [{"sim": sim, "peso": peso, "precios": precios[k]}
                                    for k, (sim, peso) in enumerate(ref["piezas"])],
                         "aviso": ("Tienes aportaciones anteriores a los precios de esta referencia: "
                                   "para esas se usa su primer precio conocido.") if antes else None})
        if not refs:
            return None
        return {"desde": eje_iso[i0], "tuya": [v if i >= i0 else None for i, v in enumerate(tuya)],
                "aportado": aportado_c, "tuValor": tuya[-1],
                "tuTir": r4(xirr(flujos_c + [(fecha_extracto, tuya[-1])])),
                "referencias": refs}

    # La comparación de siempre: TODO el patrimonio (productos, efectivo y deudas).
    comparacion = _compara(serie_total, flujo_total, serie_ap_total)
    # La misma comparación solo con la PARTE INVERTIDA (los mismos productos que el
    # índice TWR: sin cuentas de efectivo ni deudas). Es la que cuadra con el TWR.
    serie_ap_inv = [round(sum((p["serieAportado"][i] or 0) for p in productos), 2)
                    for i in range(n)]
    flujo_invertido = [0.0] * n
    for i in range(1, n):
        dif = (serie_ap_inv[i] or 0) - (serie_ap_inv[i - 1] or 0)
        if abs(dif) >= 0.005:
            flujo_invertido[i] = dif
    comparacion_invertida = _compara(serie_inv, flujo_invertido, serie_ap_inv)

    # ---- datos para el ticker en vivo ----
    # Una cripto (o un ETP que la replica, con "vivo": id de CoinGecko) se mueve
    # minuto a minuto en el panel en proporcion al precio de la cripto.
    prod_v = next((p for p in productos if p.get("participaciones") and
                   (p.get("vivo") or p.get("fuente") == "coingecko")), None)
    vivo = None
    if prod_v:
        coin = prod_v.get("vivo") or prod_v.get("codigo")
        ref = valor_en(series.get("CG:" + coin, {}), prod_v.get("navFecha") or fecha_extracto)
        if ref:
            vivo = {"productoId": prod_v["id"], "coin": coin, "titulos": prod_v["participaciones"],
                    "precioRef": r4(prod_v["nav"]), "btcRef": r2(ref),
                    "fechaRef": prod_v.get("navFecha") or fecha_extracto.isoformat()}

    # ---- cuentas, propietarios y cambio actual (para los filtros del panel) ----
    saldos_por_cuenta = {e.get("cuenta"): e for e in ser_otros}
    # El producto de efectivo de cada cuenta y los movimientos que la tocan, para
    # enseñar junto al saldo lo anotado ese día que ese saldo NO recoge.
    efectivo_por_cuenta = {p.get("cuenta"): p for p in cfg.get("productos", [])
                           if p.get("tipo") == "efectivo" and p.get("cuenta")}
    movs_cuentas = defaultdict(list)
    for m in cfg.get("movimientos", []):
        for cid in {m.get("cuenta"), m.get("contrapartida")} - {None, ""}:
            movs_cuentas[cid].append(m)

    def pendiente_de(c, mon):
        """Lo anotado el mismo día del último saldo de la cuenta ANOTADO A MANO:
        ese dinero no está sumado en ese saldo (manda el real del banco) y no
        puede quedarse sin verse. None si no hay nada que enseñar."""
        p = efectivo_por_cuenta.get(c["id"])
        if not p:
            return None
        vals = sorted(vals_por.get(p["id"], []), key=lambda v: v["fecha"])
        if not vals or vals[-1].get("auto"):
            return None                      # un saldo calculado ya los recoge
        f = vals[-1]["fecha"]
        movs = [m for m in movs_cuentas.get(c["id"], [])
                if m.get("fecha") == f and efecto_de(m, c["id"])]
        if not movs:
            return None
        tc = (lambda x: valor_en(series.get(f"{mon}EUR=X") or {}, x, 7)) if mon != "EUR" else None
        total, vale = 0.0, True
        for m in movs:
            x = importe_en_cuenta(m, mon, tc)
            if x is None:
                vale = False
                break
            total += efecto_de(m, c["id"]) * x
        if not vale or abs(total) < 0.005:
            return None
        return {"fecha": f, "importe": round(total, 2),
                "saldo": round(float(vals[-1]["valor"]), 2)}

    cuentas_out = []
    for c in cfg.get("cuentas", []):
        e = saldos_por_cuenta.get(c["id"])
        mon = (c.get("moneda") or "EUR").upper()
        # Sin saldo anotado no se inventa ninguno: se enseña «—». Un 0,00 diría que
        # la cuenta está vacía cuando solo falta haber anotado su saldo.
        saldo = None
        if e:
            saldo = float(e.get("valorNat") if e.get("valorNat") is not None
                          else e.get("valor") or 0)
        if mon == "EUR":
            eur = saldo
        else:
            t = valor_en(series.get(f"{mon}EUR=X") or {}, fecha_extracto, 7)
            eur = saldo * t if (saldo is not None and t) else None
        # ¿El saldo lo ha calculado la app con los movimientos o lo has anotado tú?
        # El panel lo usa para redactar el aviso de saldo negativo con la verdad.
        p_ef = efectivo_por_cuenta.get(c["id"])
        vals_cta = (sorted(vals_por.get(p_ef["id"], []), key=lambda v: v["fecha"])
                    if p_ef else [])
        cuentas_out.append({**c, "moneda": mon,
                            "propietario": c.get("propietario") or defecto_prop,
                            "saldo": round(saldo, 2) if saldo is not None else None,
                            "saldoEur": round(eur, 2) if eur is not None else None,
                            "saldoAuto": bool(vals_cta and vals_cta[-1].get("auto")),
                            "pendiente": pendiente_de(c, mon)})
    # Un saldo negativo casi siempre es un apunte mal puesto (el dinero salió de OTRA
    # cuenta, como pasó con una compra heredada de la cuenta del producto) o un saldo
    # que falta. Con el modelo ancla + libro la app puede crear sola ese saldo al
    # anotar un movimiento, así que no puede quedarse callada.
    for c in cuentas_out:
        s = c.get("saldo")
        if s is None or s > -0.005:
            continue
        aviso(f"{c.get('nombre') or c['id']}: su saldo "
              f"{'calculado' if c.get('saldoAuto') else 'anotado a mano'} es "
              f"{num_txt(s)} {c['moneda']}. ¿Te falta anotar un saldo o el movimiento "
              "salió de otra cuenta?")
    # Cambio de hoy y serie diaria salen del MISMO par que usa el motor para pasar
    # dólares a euros: USDEUR=X (euros por dólar). El panel vuelve a dólares con el
    # recíproco exacto de esa misma serie (dólares por euro), así que ida y vuelta
    # cuadran al céntimo. El recíproco se guarda con más decimales que antes a
    # propósito: redondearlo a 4 dejaba otra vez céntimos de error en importes altos.
    usdeur_dia = series.get("USDEUR=X") or {}
    if not usdeur_dia:
        # Carteras antiguas con la cache en EURUSD: se invierte, para seguir teniendo
        # UN solo origen. Solo pasa si el par nuevo no está disponible en ningún sitio.
        viejo = series.get("EURUSD=X")
        if viejo is None:
            viejo = descargar_serie("EURUSD=X")
        usdeur_dia = {k: 1.0 / v for k, v in (viejo or {}).items() if v}
    usdeur_hoy = valor_en(usdeur_dia, fecha_extracto, 7)
    fx_actual = {"USDEUR": round(usdeur_hoy, 6) if usdeur_hoy else None,
                 "EURUSD": round(1 / usdeur_hoy, 6) if usdeur_hoy else None}

    # Serie diaria del cambio (dólares por euro) alineada con el eje de fechas.
    # El panel la usa para poder mostrar todas las cifras en dólares con el
    # cambio de CADA DÍA: es lo que hace que una inversión comprada en dólares
    # rinda distinto vista en euros (con el riesgo de cambio) que en dólares.
    fx_serie, cambio_ultimo = [], None
    for f in eje_iso:
        t = valor_en(usdeur_dia, d(f), 7) if usdeur_dia else None
        if t:
            cambio_ultimo = t
        fx_serie.append(round(1 / cambio_ultimo, 8) if cambio_ultimo else None)
    cambio_primero = next((x for x in fx_serie if x), None)
    if cambio_primero:
        for i, x in enumerate(fx_serie):
            if x is None:
                fx_serie[i] = cambio_primero
            else:
                break

    # El mismo cambio (dólares por euro del día) que usa el panel para reexpresar la
    # cartera, aquí para las secciones de rentas cuando se miran en dólares: cada
    # movimiento con el cambio de su día, no con el de hoy.
    def fx_rentas(fecha_iso):
        if not usdeur_dia:
            return 1.0
        v = valor_en(usdeur_dia, fecha_iso, 10)
        if not v:
            v = next((usdeur_dia[k] for k in sorted(usdeur_dia) if usdeur_dia[k]), None)
        return (1.0 / v) if v else 1.0

    datos = {
        "generado": dt.datetime.now().replace(microsecond=0).isoformat(),
        "titular": cfg.get("titular", "Mi patrimonio"),
        "moneda": cfg.get("moneda", "EUR"),
        "propietarios": props_cfg or [{"id": "david", "nombre": "David"},
                                      {"id": "gina", "nombre": "Gina"},
                                      {"id": "compartido", "nombre": "Compartido"}],
        "cuentas": cuentas_out,
        "fx": fx_actual,
        "fxSerie": fx_serie,
        "fechaExtracto": fecha_extracto.isoformat(),
        "fechas": eje_iso,
        "productos": productos,
        "sinPosicion": sin_posicion,
        "otrosActivos": ser_otros,
        "pasivos": ser_pasivos,
        "total": {
            "patrimonio": patrimonio,
            "aportado": aportado_total,
            "valorConCoste": round(valor_conocido, 2),
            "plusvalia": plusvalia_total,
            "rentabilidad": r4(plusvalia_total / aportado_total) if aportado_total else None,
            "tir": tir_total,
            "realizado": realizado_total,
            "dividendos": dividendos_total,
            "intereses": intereses_total,
            "impuestos": impuestos_total,
            "serie": serie_total,
            "serieAportado": serie_ap_total,
            "porClase": agrupar("clase"),
            "porEntidad": agrupar("entidad"),
            "porTipo": agrupar("tipo"),
            "hitos": hitos,
            "racha": racha,
            "ritmoMensual": ritmo,
            "numAportaciones": sum(1 for p in productos for a in p["aportaciones"]
                                   if a.get("importe")),
            "diasInvertido": (fecha_extracto - primera).days,
            "caidaMaxima": r4(dd_max),
            "caidaMaximaFecha": dd_fecha,
        },
        "aportacionesMensuales": {"meses": meses, "porProducto": por_producto,
                                  "total": total_mes},
        "objetivo": cfg.get("objetivo"),
        "comisiones": comisiones,
        "rentas": {"eur": resumen_rentas(cfg, fecha_extracto.isoformat()),
                   "usd": resumen_rentas(cfg, fecha_extracto.isoformat(), fx=fx_rentas)},
        "rentabilidadAnual": rent_anual,
        "resumenMensual": resumen_mensual,
        "comparador": comparador,
        "comparacion": comparacion,
        "comparacionInvertida": comparacion_invertida,
        "indiceCartera": [r2(v) for v in idx_cartera],
        "vivo": vivo,
        "avisos": AVISOS,
    }

    for p in productos + otros + pasivos + ser_otros + ser_pasivos + sin_posicion:
        for k in [k for k in p if k.startswith("_")]:
            p.pop(k)

    # historico: un resumen por cada fecha calculada, para no perder el rastro
    hist_ruta = os.path.join(carpeta, "historico.json")
    hist = lee_cache(hist_ruta) or []
    hist = [h for h in hist if h.get("fecha") != fecha_extracto.isoformat()]
    hist.append({"fecha": fecha_extracto.isoformat(), "patrimonio": patrimonio,
                 "aportado": aportado_total, "plusvalia": plusvalia_total,
                 "porProducto": {p["id"]: p["valor"] for p in productos}})
    hist.sort(key=lambda h: h["fecha"])
    with open(hist_ruta, "w", encoding="utf-8") as f:
        json.dump(hist, f, ensure_ascii=False, indent=1)
    try:
        os.chmod(hist_ruta, 0o600)   # el historial de tu patrimonio: solo para ti
    except OSError:
        pass

    print()
    print("=" * 62)
    print(f"  PATRIMONIO NETO      {patrimonio:14,.2f} EUR")
    print(f"  Aportado             {aportado_total:14,.2f} EUR")
    print(f"  Plusvalia latente    {plusvalia_total:14,.2f} EUR  "
          f"({(plusvalia_total/aportado_total*100 if aportado_total else 0):+.2f}%)")
    if tir_total is not None:
        print(f"  TIR anualizada       {tir_total*100:13.2f} %")
    print("=" * 62)
    return datos
