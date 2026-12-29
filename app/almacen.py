# -*- coding: utf-8 -*-
"""
almacen.py  ·  Guarda y valida la cartera
=========================================
Todo lo que se escribe en mis_datos/cartera.json pasa por aquí: se comprueba
que tiene sentido y, antes de cada cambio, se guarda una copia automática.
"""

import datetime as dt
import json
import os
import re
import unicodedata

from .motor import TIPOS, FUENTES, num_es, aplicar_movimientos

COPIAS_MAX = 20
TIPOS_MOV = {"compra": "Compra", "venta": "Venta", "entrega": "Entrega entrante",
             "dividendo": "Dividendo o cupón",
             "comision": "Comisión", "interes": "Intereses", "impuesto": "Impuesto",
             "deposito": "Depósito", "retirada": "Retirada", "transferencia": "Transferencia",
             "traspaso": "Traspaso", "saldo": "Saldo", "cambio_divisa": "Cambio de divisa",
             "apertura": "Apertura", "split": "Split (ajuste de unidades)"}
# Tipos que pueden anotarse sin producto (movimientos de una cuenta de efectivo).
MOV_SIN_PRODUCTO = ("deposito", "retirada", "transferencia", "traspaso", "saldo",
                    "cambio_divisa", "apertura", "interes", "impuesto", "comision")
SOLO_SALDO = ("efectivo", "deuda")   # tipos que se siguen solo con saldos anotados
TIPOS_CUENTA = {"efectivo": "Efectivo", "banco": "Banco", "broker": "Bróker",
                "fondo": "Fondo / gestión", "pension": "Plan de pensiones",
                "cripto": "Cripto", "otro": "Otro"}
PROPIETARIOS_BASE = [{"id": "david", "nombre": "David"},
                     {"id": "gina", "nombre": "Gina"},
                     {"id": "compartido", "nombre": "Compartido"}]

CARTERA_VACIA = {
    "version": 2, "titular": "Mi patrimonio",
    "propietarios": [dict(p) for p in PROPIETARIOS_BASE],
    "cuentas": [],
    "productos": [], "movimientos": [], "valoraciones": [],
    "comparador": [{"id": "real", "nombre": "Mi cartera real", "real": True}],
    "hitos": [10000, 25000, 50000, 100000, 250000, 500000, 1000000],
    "objetivo": {"activo": True, "importe": 100000, "etiqueta": "Próximo objetivo"},
}


class ErrorValidacion(Exception):
    def __init__(self, errores):
        super().__init__("; ".join(errores))
        self.errores = errores# ---------------------------------------------------------------- disco
def protege(ruta):
    """Permisos 600: solo el dueño del archivo puede leer o escribir los datos
    de la cartera. En Windows no aplica, y si no puede, tampoco pasa nada."""
    try:
        os.chmod(ruta, 0o600)
    except OSError:
        pass


def carga(ruta):
    with open(ruta, "r", encoding="utf-8") as f:
        return json.load(f)


def guarda(ruta, cfg):
    """Copia de seguridad automática de lo que había y escritura atómica de lo nuevo."""
    carpeta = os.path.dirname(ruta)
    copias = os.path.join(carpeta, "copias")
    if os.path.exists(ruta):
        os.makedirs(copias, exist_ok=True)
        sello = dt.datetime.now().strftime("%Y%m%d_%H%M%S_%f")
        with open(ruta, "rb") as f, open(os.path.join(copias, f"auto_{sello}.json"), "wb") as g:
            g.write(f.read())
        viejas = sorted(n for n in os.listdir(copias) if n.startswith("auto_"))
        for n in viejas[:-COPIAS_MAX]:
            os.remove(os.path.join(copias, n))
        for n in viejas:
            protege(os.path.join(copias, n))
    tmp = ruta + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=1)
    os.replace(tmp, ruta)
    protege(ruta)


# ---------------------------------------------------------------- ayudas

def fmt_fecha(iso):
    return f"{iso[8:10]}/{iso[5:7]}/{iso[:4]}"


def fmt_num(x):
    """12345.6 -> '12.345,6' (hasta 4 decimales, sin ceros de sobra)."""
    t = f"{x:,.4f}".rstrip("0").rstrip(".")
    return t.replace(",", "X").replace(".", ",").replace("X", ".")


def numero(valor, etiqueta, errores, obligatorio=True, minimo=None, mayor_que=None):
    """Acepta 1234.5, "1.234,56" o "1234,5". Devuelve float o None."""
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        if obligatorio:
            errores.append(f"Falta {etiqueta}.")
        return None
    if isinstance(valor, (int, float)):
        x = float(valor)
    else:
        t = valor.strip().replace("€", "").replace("%", "").replace(" ", "")
        if not re.fullmatch(r"-?[\d.,]+", t):
            errores.append(f"{etiqueta.capitalize()} no es un número: «{valor}».")
            return None
        x = num_es(t)
    if minimo is not None and x < minimo:
        errores.append(f"{etiqueta.capitalize()} no puede ser menor que {minimo:g}.")
    if mayor_que is not None and x <= mayor_que:
        errores.append(f"{etiqueta.capitalize()} tiene que ser mayor que {mayor_que:g}.")
    return x


def fecha(valor, errores):
    try:
        f = dt.date.fromisoformat(str(valor or "")[:10])
    except ValueError:
        errores.append("Falta la fecha o no es válida.")
        return None
    if f > dt.date.today():
        errores.append(f"La fecha {fmt_fecha(f.isoformat())} es futura.")
    elif f.year < 1950:
        errores.append(f"La fecha {fmt_fecha(f.isoformat())} parece un error.")
    return f.isoformat()


def slug(texto, existentes):
    base = unicodedata.normalize("NFKD", texto or "producto").encode("ascii", "ignore").decode()
    base = re.sub(r"[^a-z0-9]+", "_", base.lower()).strip("_")[:30] or "producto"
    cand, i = base, 2
    while cand in existentes:
        cand, i = f"{base}_{i}", i + 1
    return cand


def siguiente_id(lista, prefijo):
    nums = [int(x["id"][1:]) for x in lista if re.fullmatch(prefijo + r"\d+", str(x.get("id", "")))]
    return f"{prefijo}{max(nums, default=0) + 1}"


def producto(cfg, pid):
    return next((p for p in cfg.get("productos", []) if p["id"] == pid), None)


def cuenta(cfg, cid):
    return next((c for c in cfg.get("cuentas", []) if c["id"] == cid), None)


def propietarios(cfg):
    lista = cfg.get("propietarios")
    if not lista:
        cfg["propietarios"] = [dict(p) for p in PROPIETARIOS_BASE]
        lista = cfg["propietarios"]
    return lista


def propietario_de(cfg, pid):
    """Id del propietario de un producto; por defecto, el primero."""
    p = producto(cfg, pid)
    if p and p.get("propietario"):
        return p["propietario"]
    return propietarios(cfg)[0]["id"]


def texto(v, maximo=200):
    return str(v).strip()[:maximo] if v is not None else ""


# ---------------------------------------------------------------- productos

CAMPOS_TEXTO = ("nombre", "corto", "identificador", "codigo", "entidad", "clase", "gestora",
                "tipoDetalle", "respaldo", "respaldoMoneda", "vivo", "papel",
                "propietario", "cuenta", "urlFuente")


def guarda_producto(cfg, datos):
    """Crea o actualiza un producto. Devuelve (producto, cambió_la_fuente)."""
    errores = []
    nuevo = {k: texto(datos.get(k), 400 if k == "papel" else 200) for k in CAMPOS_TEXTO}
    if not nuevo["nombre"]:
        errores.append("Ponle un nombre al producto.")
    tipo = datos.get("tipo")
    if tipo not in TIPOS:
        errores.append("Elige de qué tipo es el producto.")
    fuente = "manual" if tipo in SOLO_SALDO else datos.get("fuente") or "manual"
    if fuente not in FUENTES:
        errores.append("Elige de dónde sale el precio.")
    if fuente != "manual" and not nuevo["codigo"]:
        errores.append(f"Falta el código del producto en {FUENTES.get(fuente, fuente)}. "
                       "Búscalo con el buscador o elige «a mano».")
    moneda = texto(datos.get("moneda")) or "EUR"
    moneda = moneda if moneda in ("GBp", "GBX") else moneda.upper()
    if not re.fullmatch(r"[A-Z]{3}|GBp|GBX", moneda):
        errores.append(f"La moneda «{moneda}» no es válida: usa un código de tres letras, como EUR o USD.")
    ter = numero(datos.get("ter"), "la comisión anual", errores, obligatorio=False, minimo=0)
    riesgo = numero(datos.get("riesgo"), "el nivel de riesgo", errores, obligatorio=False, minimo=1)
    if riesgo is not None and riesgo > 7:
        errores.append("El nivel de riesgo va de 1 a 7.")
    if nuevo.get("cuenta") and not cuenta(cfg, nuevo["cuenta"]):
        errores.append("La cuenta que quieres vincular no existe.")
    if errores:
        raise ErrorValidacion(errores)

    nuevo.update(tipo=tipo, fuente=fuente, moneda=moneda,
                 largoPlazo=bool(datos.get("largoPlazo", True)),
                 slot=int(datos["slot"]) if str(datos.get("slot") or "").isdigit() else None,
                 ter=ter / 100 if ter is not None else None,
                 riesgo=int(riesgo) if riesgo is not None else None)
    if fuente == "manual":
        nuevo.update(codigo="", respaldo="", respaldoMoneda="")
    nuevo["corto"] = nuevo["corto"] or nuevo["nombre"][:24]

    existente = producto(cfg, datos.get("id")) if datos.get("id") else None
    if existente:
        cambio = (existente.get("fuente"), existente.get("codigo")) != (fuente, nuevo["codigo"])
        destino = existente
        if nuevo["slot"] is None:
            nuevo.pop("slot")   # si no se dice color, se queda el que tenía
    else:
        cambio = fuente != "manual"
        destino = {"id": slug(nuevo["corto"], {p["id"] for p in cfg["productos"]})}
        if nuevo["slot"] is None:
            # Sin color elegido (por ejemplo, al importar): el que menos se use.
            usos = [sum(1 for p in cfg["productos"] if p.get("slot") == s) for s in range(1, 13)]
            nuevo["slot"] = usos.index(min(usos)) + 1
        cfg["productos"].append(destino)
    # Se conservan los campos que el formulario no toca (la exposición del índice,
    # la URL de la fuente, el propietario…): lo que no viene en el envío no se borra.
    # El país y «cotizado» no son del producto: son decisiones fiscales y viven en
    # `cartera.json → fiscal` (así el bloque entero se guarda y se borra de una vez).
    fisc = cfg.setdefault("fiscal", {})
    if "pais" in datos:
        pp = re.sub(r"[^A-Za-z]", "", str(datos.get("pais") or "")).upper()[:2]
        if len(pp) == 2:
            fisc.setdefault("paises", {})[destino["id"]] = pp
        else:
            fisc.get("paises", {}).pop(destino["id"], None)
    if "cotizado" in datos:
        fisc.setdefault("cotizado", {})[destino["id"]] = bool(datos.get("cotizado"))
    ausentes = {k for k in CAMPOS_TEXTO if k not in datos}
    for k, v in nuevo.items():
        if v in ("", None):
            if k in ausentes:
                continue
            destino.pop(k, None)
        else:
            destino[k] = v
    return destino, cambio


def reparte_colores(cfg, orden=None):
    """Un color distinto para cada producto (los primeros de 'orden', los más grandes,
    se quedan los colores más fáciles de distinguir). Con más de 12, se repiten."""
    ids = [p["id"] for p in cfg["productos"]]
    orden = [i for i in (orden or []) if i in ids] + [i for i in ids if i not in (orden or [])]
    for n, pid in enumerate(orden):
        producto(cfg, pid)["slot"] = n % 12 + 1


def guarda_cuenta(cfg, datos):
    """Crea o actualiza una cuenta (efectivo, banco, bróker...)."""
    errores = []
    nombre = texto(datos.get("nombre"))
    if not nombre:
        errores.append("Ponle un nombre a la cuenta.")
    moneda = (texto(datos.get("moneda")) or "EUR").upper()
    if not re.fullmatch(r"[A-Z]{3}", moneda):
        errores.append(f"La moneda «{moneda}» no es válida: usa un código de tres letras, como EUR o USD.")
    tipo = texto(datos.get("tipo")) or "efectivo"
    if tipo not in TIPOS_CUENTA:
        errores.append("Elige de qué tipo es la cuenta.")
    prop = texto(datos.get("propietario"))
    if prop and prop not in {p["id"] for p in propietarios(cfg)}:
        errores.append("Ese propietario no existe.")
    if errores:
        raise ErrorValidacion(errores)
    existente = cuenta(cfg, datos.get("id")) if datos.get("id") else None
    nuevo = {"nombre": nombre, "tipo": tipo, "moneda": moneda,
             "entidad": texto(datos.get("entidad"))}
    if prop:
        nuevo["propietario"] = prop
    # Invariante del modelo cuentas/valores: una CUENTA es un contenedor de dinero
    # y su dinero vive en su producto de efectivo vinculado (1:1), que es donde se
    # anota y donde sube. Sin él la cuenta existe pero su saldo no aparece en ningún
    # sitio, que era justo el problema de REVOLUT_EUR y otras. Al crearla (y al
    # actualizar una que no lo tuviera) se le hace su producto.
    if existente:
        existente.update(nuevo)
        crea_producto_efectivo(cfg, existente["id"])
        return existente
    destino = {"id": slug(nombre, {c["id"] for c in cfg.get("cuentas", [])})}
    destino.update(nuevo)
    cfg.setdefault("cuentas", []).append(destino)
    crea_producto_efectivo(cfg, destino["id"])
    return destino


def borra_producto(cfg, pid):
    """Borra el producto con sus movimientos y valores anotados."""
    if not producto(cfg, pid):
        raise ErrorValidacion(["Ese producto ya no existe."])
    cfg["productos"] = [p for p in cfg["productos"] if p["id"] != pid]
    cfg["movimientos"] = [m for m in cfg.get("movimientos", []) if m.get("producto") != pid]
    cfg["valoraciones"] = [v for v in cfg.get("valoraciones", []) if v.get("producto") != pid]
    for c in cfg.get("comparador", []):
        if c.get("pesos"):
            c["pesos"].pop(pid, None)
    cfg["comparador"] = [c for c in cfg.get("comparador", []) if c.get("real") or c.get("pesos")]
    fisc = cfg.get("fiscal") or {}
    for k in ("paises", "cotizado"):
        (fisc.get(k) or {}).pop(pid, None)
    for m in [m for m in cfg.get("movimientos", []) if m.get("producto") == pid]:
        (fisc.get("retencionPais") or {}).pop(m.get("id"), None)


# ---------------------------------------------------------------- movimientos

def unidades_a(cfg, pid, fecha_iso, excluir=None):
    """Unidades que tenías de un producto al final de ese día."""
    total = 0.0
    for m in cfg.get("movimientos", []):
        if m.get("producto") != pid or m.get("id") == excluir or m["fecha"] > fecha_iso:
            continue
        u = float(m.get("unidades") or 0)
        t = m.get("tipo")
        total += (u if t in ("compra", "entrega") else -u if t == "venta" else 0)
    return total


def aportado_de(cfg, pid, excluir=None):
    """Lo que tienes invertido en un producto que se sigue con movimientos, ya con
    las escisiones aplicadas (el coste que otras entregas le han restado).
    Devuelve None cuando viene de los valores anotados a mano y no se puede comprobar."""
    p = producto(cfg, pid)
    if not p or p.get("tipo") in SOLO_SALDO:
        return None
    movs = [m for m in cfg.get("movimientos", [])
            if m.get("producto") == pid and m.get("id") != excluir]
    for m in cfg.get("movimientos", []):
        # Otras entregas que le descuentan coste (escisión). La que se está
        # editando se excluye con «excluir».
        if m.get("tipo") == "entrega" and m.get("id") != excluir \
                and m.get("productoOrigen") == pid and float(m.get("importe") or 0) > 0:
            movs.append({"tipo": "reclasifica", "fecha": m["fecha"],
                         "importe": -float(m["importe"])})
    ap = round(sum(d for _, _, d in aplicar_movimientos(p, movs)["eventos"]), 2)
    if ap <= 0 and p.get("fuente") == "manual" and not any(
            m.get("tipo") in ("compra", "venta", "entrega") for m in movs):
        return None                      # su aportado viene de los valores anotados
    return ap


def nota_split(factor):
    """«1 × 20» para un 1 por 20 (factor 0,05) y «2 × 1» para un 2 por 1 (factor 2)."""
    factor = float(factor)
    if factor < 1:
        return "1 × " + fmt_num(1.0 / factor)
    return fmt_num(factor) + " × 1"


def movimientos_afectados_split(cfg, mov):
    """Movimientos que un split ajusta (o deshace al borrarlo): los anteriores a su
    fecha, del mismo producto, que llevan unidades (compra, venta o entrega).

    Si el marcador guarda la lista `ajustados` (los ids que se ajustaron de verdad),
    manda esa lista: así una compra anterior añadida DESPUÉS del split no se estropea
    al borrarlo (no la ajustó nadie y no se le aplica el inverso). Los marcadores sin
    esa lista (hechos a mano o por una versión anterior) usan la regla por fechas."""
    if not mov or mov.get("tipo") != "split":
        return []
    ids = mov.get("ajustados")
    if isinstance(ids, list):
        dentro = set(ids)
        return [m for m in cfg.get("movimientos", []) if m.get("id") in dentro]
    f = mov.get("fecha") or ""
    return [m for m in cfg.get("movimientos", [])
            if m.get("id") != mov.get("id") and m.get("producto") == mov.get("producto")
            and (m.get("fecha") or "") < f
            and m.get("tipo") in ("compra", "venta", "entrega")
            and float(m.get("unidades") or 0) > 0]


def _guarda_split(cfg, datos):
    """Anota un split: cambia el número de unidades de los movimientos anteriores y
    deja un marcador. No mueve dinero (ni cuenta, ni importe, ni comisión).

    El ajuste es FÍSICO: las unidades se multiplican por el factor y los importes no
    se tocan. Así el FIFO, las series, el precio medio y el aportado salen solos, sin
    tocar su lógica. El factor es unidades nuevas ÷ viejas (1 por 20 → 0,05)."""
    errores = []
    if datos.get("id"):
        errores.append("Un split no se edita: bórralo y vuelve a anotarlo.")
    p = producto(cfg, datos.get("producto")) if datos.get("producto") else None
    if not p:
        errores.append("Elige el producto del split.")
    elif (p.get("tipo") in SOLO_SALDO or p.get("fuente") == "manual"
          or not p.get("codigo")):
        errores.append(f"«{p.get('corto') or p['nombre']}» se valora a mano (por saldo, no por "
                       "unidades × precio): no admite split.")
    f = fecha(datos.get("fecha"), errores)
    factor = numero(datos.get("factor"), "el factor del split", errores,
                    obligatorio=True, mayor_que=0)
    if factor is not None and factor == 1:
        errores.append("El factor del split no puede ser 1: un split cambia el número de unidades "
                       "(1 por 20 → 0,05; 2 por 1 → 2).")
    if p and f:
        if any(m.get("tipo") == "split" and m.get("producto") == p["id"]
               and m.get("fecha") == f for m in cfg.get("movimientos", [])):
            errores.append(f"Ya hay un split de «{p.get('corto') or p['nombre']}» anotado el "
                           f"{fmt_fecha(f)}: no se puede anotar dos veces el mismo día.")
    if errores:
        raise ErrorValidacion(errores)

    ajustados = []
    for m in cfg.get("movimientos", []):
        if (m.get("producto") == p["id"] and (m.get("fecha") or "") < f
                and m.get("tipo") in ("compra", "venta", "entrega")
                and float(m.get("unidades") or 0) > 0):
            # Misma precisión que al guardar cualquier movimiento (8 decimales); no se
            # redondea a unidades enteras: la app admite fracciones.
            m["unidades"] = round(float(m["unidades"]) * factor, 8)
            ajustados.append(m.get("id"))
    mov = {"id": siguiente_id(cfg.setdefault("movimientos", []), "m"),
           "fecha": f, "tipo": "split", "producto": p["id"], "factor": factor,
           "unidades": 0.0, "importe": 0.0}
    nota = texto(datos.get("nota")) or nota_split(factor)
    if nota:
        mov["nota"] = nota
    if ajustados:
        # Qué movimientos se ajustaron, para que «Borrar split» deshaga exactamente
        # eso y no toque una compra anterior añadida después del split.
        mov["ajustados"] = ajustados
    cfg["movimientos"].append(mov)
    cfg["movimientos"].sort(key=lambda m: m["fecha"])
    return mov


def guarda_movimiento(cfg, datos):
    errores = []
    tipo = datos.get("tipo")
    if tipo not in TIPOS_MOV:
        errores.append("Elige el tipo de movimiento: " + ", ".join(TIPOS_MOV) + ".")
    if tipo == "split":
        return _guarda_split(cfg, datos)
    if datos.get("id"):
        previo_split = next((m for m in cfg.get("movimientos", [])
                             if m.get("id") == datos.get("id")), None)
        if previo_split and previo_split.get("tipo") == "split":
            raise ErrorValidacion(["Un split no se edita: bórralo y vuelve a anotarlo."])
    p = producto(cfg, datos.get("producto")) if datos.get("producto") else None
    cid = texto(datos.get("cuenta"))
    if cid and not cuenta(cfg, cid):
        cid = ""
    cp = texto(datos.get("contrapartida"))
    if cp and not cuenta(cfg, cp):
        cp = ""
    if cp and cp == cid:
        errores.append("La cuenta contrapartida tiene que ser distinta de la cuenta.")
    if not p:
        if not cid:
            errores.append("Elige el producto (o la cuenta, si es un movimiento de efectivo).")
    elif p.get("tipo") in SOLO_SALDO and not cid:
        errores.append(f"«{p.get('corto') or p['nombre']}» se sigue con saldos, no con movimientos: "
                       "anótalo en «Saldos y valores».")
    f = fecha(datos.get("fecha"), errores)
    # En una entrega entrante (escisión) el importe es el coste asignado a los
    # títulos nuevos: puede ser 0 si la entrega ha sido gratis.
    es_entrega = tipo == "entrega"
    importe = numero(datos.get("importe"), "el importe", errores,
                     obligatorio=not es_entrega,
                     mayor_que=0 if not es_entrega else None,
                     minimo=0 if es_entrega else None)
    if es_entrega and importe is None and not errores:
        importe = 0.0
    cotiza = bool(p and p.get("fuente") != "manual")
    unidades = 0.0
    if tipo == "compra":
        unidades = numero(datos.get("unidades"), "cuántas unidades compraste", errores,
                          obligatorio=cotiza, mayor_que=0 if cotiza else None) or 0.0
    elif tipo == "venta":
        unidades = numero(datos.get("unidades"), "cuántas unidades vendiste", errores,
                          obligatorio=cotiza, minimo=0) or 0.0
    elif es_entrega:
        unidades = numero(datos.get("unidades"), "cuántas unidades entran", errores,
                          obligatorio=True, mayor_que=0) or 0.0
    elif datos.get("unidades") not in (None, ""):
        unidades = numero(datos.get("unidades"), "las unidades", errores,
                          obligatorio=False) or 0.0
    # De dónde sale el coste de la entrega: de otro activo (escisión) o es nuevo.
    origen = texto(datos.get("productoOrigen"))
    if origen and es_entrega and not errores:
        if not producto(cfg, origen):
            errores.append("El producto del que sale el coste de la entrega no existe.")
        elif p and origen == p["id"]:
            errores.append("El producto de origen tiene que ser distinto del que recibe la entrega.")
        elif importe and importe > 0:
            ap = aportado_de(cfg, origen, excluir=datos.get("id"))
            if ap is not None and importe > ap + 0.01:
                o = producto(cfg, origen)
                errores.append(
                    f"El coste de la entrega ({fmt_num(importe)} €) es mayor que lo que tienes "
                    f"invertido en «{o.get('corto') or o['nombre']}» ({fmt_num(max(ap, 0))} €): "
                    "no se le puede restar más de lo que hay. Baja el precio unitario o deja "
                    "el origen vacío para que el coste sea nuevo.")
    elif origen and not es_entrega:
        origen = ""
    comision = numero(datos.get("comision"), "la comisión", errores, obligatorio=False, minimo=0)
    if comision and importe and comision >= importe:
        errores.append("La comisión no puede ser mayor que el importe total.")
    # Lo que retuvieron por impuestos (retención de un dividendo, del interés…).
    # Va aparte del importe: el importe ya es lo que LLEGA a tu cuenta, y de este
    # campo se sirve el motor para contar la rentabilidad bruta y lo pagado.
    impuestos = numero(datos.get("impuestos"), "los impuestos", errores, obligatorio=False, minimo=0)
    if not errores and tipo == "venta" and cotiza and unidades:
        tenias = unidades_a(cfg, p["id"], f, excluir=datos.get("id"))
        if unidades > tenias + 1e-6:
            errores.append(f"El {fmt_fecha(f)} solo tenías {fmt_num(tenias)} unidades de "
                           f"«{p.get('corto') or p['nombre']}» y estás vendiendo {fmt_num(unidades)}.")
    # Cambio de divisa: dos importes (el que sale y el que entra), cada uno en la
    # moneda de su cuenta, y las cuentas tienen que estar en monedas distintas.
    if tipo == "cambio_divisa":
        sal = numero(datos.get("importeSalida"), "el importe que sale", errores,
                     obligatorio=True, mayor_que=0)
        # Opcional: si no llega, el servidor lo calcula con el tipo de cambio.
        ent = numero(datos.get("importeEntrada"), "el importe que entra", errores,
                     obligatorio=False, minimo=0)
        if ent is not None and ent <= 0:
            errores.append("El importe que entra tiene que ser mayor que 0.")
        numero(datos.get("tipoCambio"), "el tipo de cambio", errores,
               obligatorio=True, mayor_que=0)
        if not cp:
            errores.append("Un cambio de divisa necesita su cuenta de destino "
                           "(la cuenta de contrapartida).")
        elif cid:
            m1 = (cuenta(cfg, cid) or {}).get("moneda", "EUR").upper()
            m2 = (cuenta(cfg, cp) or {}).get("moneda", "EUR").upper()
            if m1 == m2:
                errores.append("Las dos cuentas están en " + m1 + ": para mover dinero "
                               "entre cuentas de la misma moneda usa una Transferencia.")
    if errores:
        raise ErrorValidacion(errores)

    # Checkbox del formulario: vincula el producto con la cuenta elegida para que
    # las próximas compras, ventas y dividendos la anoten solos.
    if p and cid and datos.get("vincular"):
        p["cuenta"] = cid

    mov = {"fecha": f, "tipo": tipo, "unidades": round(unidades, 8),
           "importe": round(importe, 2)}
    if p and not (p.get("tipo") in SOLO_SALDO and cid):
        mov["producto"] = p["id"]
    if cid:
        mov["cuenta"] = cid
    for k in CAMPOS_MOV_EXTRA:
        if k in ("cuenta", "producto", "contrapartida", "impuestos"):
            continue
        v = origen if k == "productoOrigen" else datos.get(k)
        if v not in (None, ""):
            mov[k] = round(v, 4) if isinstance(v, float) else v
    if cp:
        mov["contrapartida"] = cp
    if comision:
        mov["comision"] = round(comision, 2)
    if impuestos:
        mov["impuestos"] = round(impuestos, 2)
    if texto(datos.get("nota")):
        mov["nota"] = texto(datos.get("nota"))
    lista = cfg.setdefault("movimientos", [])
    existente = next((m for m in lista if m.get("id") == datos.get("id")), None) if datos.get("id") else None
    if existente:
        previo = dict(existente)
        existente.clear()
        existente.update(id=datos["id"], **mov)
        if "paisRetencion" in datos:
            fisc = cfg.setdefault("fiscal", {})
            pp = re.sub(r"[^A-Za-z]", "", str(datos.get("paisRetencion") or "")).upper()[:2]
            if len(pp) == 2:
                fisc.setdefault("retencionPais", {})[datos["id"]] = pp
            else:
                fisc.get("retencionPais", {}).pop(datos["id"], None)
        # Lo que el formulario no vuelve a mandar (contrapartida, origen…) se
        # conserva: editar un movimiento no debe borrar los datos que vinieron de
        # la importación. Pero si manda la moneda (aunque sea vacía, para dejar el
        # movimiento en euros), manda él: no se recupera lo anterior.
        for k in ("contrapartida", "importeOriginal", "monedaOriginal", "tipoCambio",
                  "impuestos", "origen", "fuente", "urlFuente", "propietario",
                  "productoOrigen"):
            if k not in existente and k not in datos and previo.get(k) not in (None, ""):
                existente[k] = previo[k]
        # Si cambia el importe en euros y el formulario no ha vuelto a mandar la
        # moneda, se actualiza el original para que la columna «importe original»
        # siga siendo coherente. Si la manda, su conversión ya la ha hecho el servidor.
        tc = previo.get("tipoCambio")
        if tc and mov.get("importe") is not None and "monedaOriginal" not in datos:
            existente["importeOriginal"] = round(mov["importe"] / tc, 2)
        return existente
    mov = {"id": siguiente_id(lista, "m"), **mov}
    lista.append(mov)
    lista.sort(key=lambda m: m["fecha"])
    if "paisRetencion" in datos:
        fisc = cfg.setdefault("fiscal", {})
        pp = re.sub(r"[^A-Za-z]", "", str(datos.get("paisRetencion") or "")).upper()[:2]
        if len(pp) == 2:
            fisc.setdefault("retencionPais", {})[mov["id"]] = pp
        else:
            fisc.get("retencionPais", {}).pop(mov["id"], None)
    return mov


CAMPOS_MOV_EXTRA = ("cuenta", "contrapartida", "propietario", "importeOriginal",
                    "importeSalida", "monedaSalida", "importeEntrada", "monedaEntrada",
                    "comisionMoneda",
                    "monedaOriginal", "tipoCambio", "impuestos", "origen", "fuente", "urlFuente",
                    "productoOrigen", "factor")


def producto_efectivo_de(cfg, cid):
    """El producto de efectivo cuyo valor ES el saldo de una cuenta (los que se
    anotan a mano en «Saldos y valores»). None si esa cuenta no lleva saldo."""
    if not cid:
        return None
    return next((p for p in cfg.get("productos", [])
                 if p.get("tipo") == "efectivo" and p.get("cuenta") == cid), None)


def crea_producto_efectivo(cfg, cid):
    """Crea (si todavía no existe) el producto de efectivo donde se guarda el saldo
    de una cuenta. Sin él el dinero de la cuenta no aparece en ningún sitio ni puede
    subir: es lo que hace que una cuenta sea visible y que sus movimientos se reflejen.
    Devuelve el producto, o None si la cuenta no existe."""
    existente = producto_efectivo_de(cfg, cid)
    if existente:
        return existente
    c = cuenta(cfg, cid)
    if not c:
        return None
    nombre = c.get("nombre") or cid
    prod, _ = guarda_producto(cfg, {
        "nombre": nombre, "corto": nombre[:24], "tipo": "efectivo", "fuente": "manual",
        "moneda": c.get("moneda") or "EUR", "cuenta": cid,
        "entidad": c.get("entidad") or "", "propietario": c.get("propietario") or "",
        "largoPlazo": True})
    return prod


def migra_efectivo(cfg):
    """Invariante al cargar: TODA cuenta de efectivo tiene su producto de efectivo
    vinculado (1:1), creado al crear la cuenta. Las carteras hechas antes de este
    modelo se quedan sin él (10 de las 17 cuentas de producción no lo tenían) y su
    dinero no aparecía ni podía subir. Idempotente: solo crea los que faltan y no
    toca saldos ni movimientos, así que los totales no cambian.
    Devuelve la lista de productos creados."""
    creados = []
    for c in cfg.get("cuentas", []):
        if producto_efectivo_de(cfg, c.get("id")):
            continue
        p = crea_producto_efectivo(cfg, c.get("id"))
        if p:
            creados.append(p["id"])
    return creados


def borra_movimiento(cfg, mid):
    lista = cfg.get("movimientos", [])
    m = next((x for x in lista if x.get("id") == mid), None)
    if m is None:
        raise ErrorValidacion(["Ese movimiento ya no existe."])
    # Borrar un split deshace su ajuste: las unidades de los movimientos anteriores
    # se dividen por el factor y luego se quita el marcador.
    if m.get("tipo") == "split":
        try:
            factor = float(m.get("factor"))
        except (TypeError, ValueError):
            factor = 0.0
        if factor > 0 and factor != 1:
            for x in movimientos_afectados_split(cfg, m):
                x["unidades"] = round(float(x["unidades"]) / factor, 8)
    cfg["movimientos"] = [x for x in lista if x.get("id") != mid]
    ((cfg.get("fiscal") or {}).get("retencionPais") or {}).pop(mid, None)


# ---------------------------------------------------------------- valores anotados

def guarda_valoracion(cfg, datos):
    errores = []
    p = producto(cfg, datos.get("producto"))
    if not p:
        errores.append("Elige el producto.")
    f = fecha(datos.get("fecha"), errores)
    # Una cuenta puede quedar en negativo (un pago antes de que entre el dinero):
    # es un dato real y no un error de introducción.
    minimo = None if (p and p.get("tipo") in SOLO_SALDO) else 0
    valor = numero(datos.get("valor"), "el valor", errores, minimo=minimo)
    aportado = numero(datos.get("aportado"), "lo aportado", errores, obligatorio=False, minimo=0)
    if errores:
        raise ErrorValidacion(errores)
    val = {"fecha": f, "producto": p["id"], "valor": round(valor, 2)}
    if aportado is not None and p.get("tipo") not in SOLO_SALDO:
        val["aportado"] = round(aportado, 2)
    lista = cfg.setdefault("valoraciones", [])
    # Un solo valor por producto y día: si ya había uno, se sustituye.
    existente = next((v for v in lista if v.get("id") == datos.get("id")), None) if datos.get("id") else None
    existente = existente or next((v for v in lista if v["producto"] == p["id"] and v["fecha"] == f), None)
    if existente:
        vid = existente["id"]
        existente.clear()
        existente.update(id=vid, **val)
        return existente
    val = {"id": siguiente_id(lista, "v"), **val}
    lista.append(val)
    lista.sort(key=lambda v: (v["producto"], v["fecha"]))
    return val


def borra_valoracion(cfg, vid):
    antes = len(cfg.get("valoraciones", []))
    cfg["valoraciones"] = [v for v in cfg.get("valoraciones", []) if v.get("id") != vid]
    if len(cfg["valoraciones"]) == antes:
        raise ErrorValidacion(["Ese valor ya no existe."])
