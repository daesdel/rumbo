# -*- coding: utf-8 -*-
"""Fiscalidad: bloque fiscal, arrastre de pérdidas (con compensaciones a mano),
regla de 2 meses (solo aviso) y validaciones."""
import pytest

from app import fiscal


def cfg_base():
    return {
        "productos": [
            {"id": "t", "nombre": "Tesla", "corto": "Tesla", "tipo": "accion", "codigo": "TSLA"},
            {"id": "f", "nombre": "Fondo", "corto": "Fondo", "tipo": "fondo", "codigo": ""},
            {"id": "b", "nombre": "Bitcoin", "corto": "Bitcoin", "tipo": "cripto", "codigo": "bitcoin"},
            {"id": "e", "nombre": "Efectivo", "corto": "Efectivo", "tipo": "efectivo"},
        ],
        "movimientos": [
            {"id": "m1", "fecha": "2025-01-10", "tipo": "compra", "producto": "t", "unidades": 1},
            {"id": "m2", "fecha": "2025-07-10", "tipo": "venta", "producto": "t", "unidades": 1},
            {"id": "m3", "fecha": "2024-01-20", "tipo": "compra", "producto": "f", "unidades": 10},
            {"id": "m4", "fecha": "2025-08-20", "tipo": "venta", "producto": "f", "unidades": 10},
        ],
    }


def calc_base():
    return {"productos": [
        {"id": "t", "ventas": [{"id": "m2", "fecha": "2025-07-10", "unidades": 1,
                                "cobrado": 100, "coste": 120, "resultado": -20}]},
        {"id": "f", "ventas": [{"id": "m4", "fecha": "2025-08-20", "unidades": 10,
                                "cobrado": 100, "coste": 150, "resultado": -50}]},
    ], "rentas": {"eur": {
        "dividendos": {"porAnio": [{"anio": 2025, "total": 100}]},
        "intereses": {"porAnio": [{"anio": 2025, "total": 50}]},
        "impuestos": {"porAnio": [{"anio": 2025, "total": 10}]},
    }}}


def test_bloque_normaliza_y_migra():
    cfg = cfg_base()
    cfg["productos"][0]["pais"] = "us"
    cfg["movimientos"][0]["paisRetencion"] = "fr"
    cfg["fiscal"] = {"compensaciones": [{"ejercicio": 2025, "origen": 2022, "importe": 10}],
                     "cotizado": {"b": False}}
    b = fiscal.bloque(cfg)
    assert b["paises"]["t"] == "US"          # del producto (V1.36), en mayúsculas
    assert b["retencionPais"]["m1"] == "FR"  # del movimiento
    assert b["cotizado"]["b"] is False
    assert b["compensaciones"] == [{"ejercicio": 2025, "origen": 2022, "importe": 10}]


def test_pais_y_cotizado():
    b = {"paises": {}, "cotizado": {}, "retencionPais": {}, "compensaciones": []}
    t = {"id": "t", "tipo": "accion", "codigo": "TSLA", "identificador": ""}
    assert fiscal.pais_sugerido(t) == "US"
    assert fiscal.pais_sugerido({"identificador": "IE00BYX5MD61"}) == "IE"
    assert fiscal.pais_de(t, None, b) == ("US", "sugerido")
    b["paises"]["t"] = "DE"
    assert fiscal.pais_de(t, None, b) == ("DE", "producto")
    b["retencionPais"]["m1"] = "FR"
    assert fiscal.pais_de(t, {"id": "m1"}, b) == ("FR", "movimiento")
    assert fiscal.cotizado_de(t, b) is True
    assert fiscal.cotizado_de({"tipo": "fondo", "id": "f"}, b) is False
    assert fiscal.cotizado_de({"tipo": "cripto", "id": "b"}, b) is None
    b["cotizado"]["t"] = False
    assert fiscal.cotizado_de(t, b) is False


def test_bloqueadas_dos_meses_y_un_ano():
    cfg = cfg_base()
    calc = calc_base()
    b = fiscal.bloque(cfg)
    bl = fiscal.bloqueadas(cfg, calc, b)
    # Tesla: compra en enero y venta en julio (6 meses) → fuera de los 2 meses
    # Fondo: compra en enero de 2024 y venta en agosto de 2025 (19 meses) → fuera del año
    assert bl == []
    cfg["movimientos"].append({"id": "m5", "fecha": "2025-07-05", "tipo": "compra",
                               "producto": "t", "unidades": 0.5})
    bl = fiscal.bloqueadas(cfg, calc, b)
    assert len(bl) == 1
    assert bl[0]["producto"] == "t" and bl[0]["venta_id"] == "m2"
    assert bl[0]["recompra_fecha"] == "2025-07-05" and bl[0]["meses"] == 2


def test_no_cotizado_usa_un_ano_y_cripto_no_aplica():
    cfg = cfg_base()
    calc = calc_base()
    calc["productos"].append({"id": "b", "ventas": [{"id": "m9", "fecha": "2025-06-01",
                                                     "resultado": -30}]})
    cfg["movimientos"].append({"id": "m8", "fecha": "2025-03-01", "tipo": "compra",
                               "producto": "b", "unidades": 1})
    b = fiscal.bloque(cfg)
    assert fiscal.bloqueadas(cfg, calc, b) == []       # cripto no tiene regla
    # el fondo, no cotizado, usa 1 año: una compra a 11 meses sí lo bloquea
    cfg["movimientos"].append({"id": "m5", "fecha": "2024-09-20", "tipo": "compra",
                               "producto": "f", "unidades": 1})
    bl = fiscal.bloqueadas(cfg, calc, b)
    assert [x["producto"] for x in bl] == ["f"] and bl[0]["meses"] == 12
    b["cotizado"]["f"] = True
    assert fiscal.bloqueadas(cfg, calc, b) == []


def test_arrastre_automatico_25_por_ciento():
    datos = fiscal.anios({}, {"productos": [], "rentas": {"eur": {
        "dividendos": {"porAnio": []}, "intereses": {"porAnio": []}, "impuestos": {"porAnio": []}}}})
    datos["2025"] = {"gpp": -90.0, "ventas": [], "div": 200.0, "inte": 100.0, "ret": 0}
    datos["2026"] = {"gpp": 50.0, "ventas": [], "div": 400.0, "inte": 0.0, "ret": 0}
    arr = fiscal.arrastre(datos, [])
    # 2025: la pérdida (90) cabe en el 25 % del RCM (75) → quedan 15 de pérdida
    assert arr["paso"]["2025"]["compRcm"] == 75
    assert arr["paso"]["2025"]["nueva"] == 15
    # 2026: primero contra el GPP positivo (50), y no queda nada
    assert arr["paso"]["2026"]["compGpp"] == 15
    assert arr["pendientes"] == []
    # la pérdida bloqueada por 2 meses no entra en la compensación
    arr2 = fiscal.arrastre(datos, [], [{"fecha": "2025-05-01", "resultado": -90.0}])
    assert arr2["paso"]["2025"]["gpp"] == 0.0
    assert arr2["paso"]["2025"]["compRcm"] == 0.0
    assert arr2["pendientes"] == []


def test_perdidas_caducan_a_los_cuatro_anos():
    datos = {str(y): {"gpp": 0.0, "ventas": [], "div": 0.0, "inte": 0.0, "ret": 0.0}
             for y in range(2020, 2027)}
    datos["2020"]["gpp"] = -100.0
    datos["2024"]["gpp"] = 30.0     # año 4: aún vale
    datos["2025"]["gpp"] = 100.0    # año 5: ya caducó
    arr = fiscal.arrastre(datos, [])
    assert arr["paso"]["2020"]["nueva"] == 100.0
    assert arr["paso"]["2024"]["compGpp"] == 30.0
    assert arr["paso"]["2025"]["compGpp"] == 0.0
    assert arr["pendientes"] == []


def test_compensacion_manual_manda_sobre_el_automatico():
    datos = {"2022": {"gpp": -100.0, "ventas": [], "div": 0.0, "inte": 0.0, "ret": 0.0},
             "2025": {"gpp": -10.0, "ventas": [], "div": 400.0, "inte": 0.0, "ret": 0.0}}
    # 2022: pérdida 100, sin RCM → pendiente 100. 2025: RCM 400 (25 % = 100); la
    # pérdida propia de 2025 (10) usaría la capacidad; a mano pedimos 60 de 2022.
    arr = fiscal.arrastre(datos, [{"ejercicio": 2025, "origen": 2022, "importe": 60}])
    assert arr["paso"]["2025"]["compRcm"] == 70.0      # 60 a mano + 10 de la pérdida del año
    assert arr["paso"]["2025"]["manual"] == [{"origen": 2022, "importe": 60.0}]
    # queda la pérdida de 2022: 100 − 60 = 40
    assert [p["queda"] for p in arr["pendientes"]] == [40.0]
    # pedir más del 25 % no cabe
    a = arr["aplicadas"][0]
    assert a["pedido"] == 60 and a["aplicado"] == 60
    arr2 = fiscal.arrastre(datos, [{"ejercicio": 2025, "origen": 2022, "importe": 150}])
    a2 = arr2["aplicadas"][0]
    assert a2["aplicado"] < a2["pedido"]      # la validación lo cazaría


def test_validaciones():
    cfg, calc = cfg_base(), calc_base()
    ok = {"fiscal": {"compensaciones": [], "paises": {}, "cotizado": {}, "retencionPais": {}}}
    assert fiscal.valida(cfg, calc, ok) == []
    malos = [
        {"compensaciones": [{"ejercicio": 2025, "origen": 2025, "importe": 1}]},
        {"compensaciones": [{"ejercicio": 2025, "origen": 2019, "importe": 1}]},
        {"compensaciones": [{"ejercicio": 2025, "origen": 2022, "importe": 0}]},
        {"paises": {"t": "USA"}},
        {"paises": {"no_existe": "US"}},
        {"retencionPais": {"m1": "X"}},
        {"cotizado": {"f": "sí"}},
    ]
    for m in malos:
        e = fiscal.valida(cfg, calc, {"fiscal": m})
        assert e, m


def test_valida_el_limite_del_25_por_ciento():
    cfg, calc = cfg_base(), calc_base()
    # 2025: RCM 150 → 25 % = 37.5; la pérdida de 2025 (20 + 50 = 70, sin bloqueo) → 37.5 se aplican
    e = fiscal.valida(cfg, calc, {"fiscal": {"compensaciones": [
        {"ejercicio": 2025, "origen": 2022, "importe": 1}], "paises": {}, "cotizado": {},
        "retencionPais": {}}})
    assert e and "2022" in e[0]


def test_resumen_y_guarda():
    cfg, calc = cfg_base(), calc_base()
    r = fiscal.resumen(cfg, calc)
    assert r["ok"] and r["claves"] == ["2025"]
    assert r["paso"]["2025"]["compRcm"] == 37.5
    assert [x["pais"] for x in r["productos"]] == ["US", "", ""]   # Tesla, Fondo, Bitcoin (sin efectivo)
    bloque = fiscal.guarda(cfg, {"fiscal": {
        "compensaciones": [], "paises": {"t": "de"}, "cotizado": {"f": True},
        "retencionPais": {"m1": "fr"}}})
    assert bloque["paises"] == {"t": "DE"} and bloque["cotizado"] == {"f": True}
    assert "fiscal" in cfg


def test_resumen_del_anio_y_csv():
    cfg, calc = cfg_base(), calc_base()
    r = fiscal.resumen(cfg, calc)
    d = r["resumen"]["2025"]
    assert d["gpp"] == -70.0
    assert d["dividendos"] == 100.0 and d["intereses"] == 50.0 and d["rcm"] == 150.0
    assert d["compRcm"] == 37.5
    assert d["base"] == 112.5          # 150 − 37,5 (la pérdida del año, solo hasta el 25 %)
    assert d["retenciones"] == 10.0
    assert d["retEspana"] == 0.0 and d["retExtranjero"] == 0.0
    txt = fiscal.csv_resumen(cfg, calc, 2025, ";")
    lineas = txt.splitlines()
    assert lineas[0] == ";".join(fiscal.CABECERA_RESUMEN)
    assert any("Base del ahorro;112,50" in l for l in lineas)
    assert any(l.startswith("2025;Aviso;;;") and "orientativo" in l for l in lineas)
    est = fiscal.csv_resumen(cfg, calc, 2025, ",")
    assert est.splitlines()[0] == ",".join(fiscal.CABECERA_RESUMEN)
    assert any("Base del ahorro,112.50" in l for l in est.splitlines())
    assert fiscal.csv_resumen(cfg, calc, 1999, ";") == ""


def test_resumen_retencion_por_pais():
    cfg, calc = cfg_base(), calc_base()
    cfg["movimientos"] += [
        {"id": "d1", "fecha": "2025-03-01", "tipo": "dividendo", "producto": "t",
         "unidades": 0, "importe": 100, "impuestos": 15},
        {"id": "i1", "fecha": "2025-04-01", "tipo": "interes", "cuenta": "x",
         "unidades": 0, "importe": 100, "impuestos": 10},
    ]
    cfg["cuentas"] = [{"id": "x", "nombre": "Cuenta", "entidad": "Trade Republic"}]
    r = fiscal.resumen(cfg, calc)
    d = r["resumen"]["2025"]
    assert d["retPorPais"] == {"US": 15.0, "DE": 10.0}
    assert d["retEspana"] == 0.0 and d["retExtranjero"] == 25.0
    assert d["retDemas"] == round(10 - 25, 2)      # lo que no viene de los movimientos (0 − 25)


def test_endpoint_exportar_fiscal():
    import json
    import os

    from app import almacen
    from app import servidor as s

    cfg, calc = cfg_base(), calc_base()
    ruta = os.path.join(s.DATOS, "cartera.json")
    calcr = os.path.join(s.DATOS, "calculado_propio.json")
    almacen.guarda(ruta, cfg)
    with open(calcr, "w", encoding="utf-8") as f:
        json.dump(calc, f)
    previo = s.modo
    s.modo = lambda: "propio"
    try:
        cl = s.app.test_client()
        r = cl.get("/api/exportar-fiscal", query_string={"anio": "2025", "sep": ";"})
        assert r.status_code == 200
        assert r.get_data()[:3] == b"\xef\xbb\xbf"
        assert "resumen_fiscal_2025.csv" in r.headers["Content-Disposition"]
        assert "Base del ahorro" in r.get_data().decode("utf-8-sig")
        r2 = cl.get("/api/exportar-fiscal", query_string={"anio": "2025", "sep": ","})
        assert "resumen_fiscal_2025_estandar.csv" in r2.headers["Content-Disposition"]
        assert cl.get("/api/exportar-fiscal", query_string={"anio": "1999"}).status_code == 404
    finally:
        s.modo = previo
        for x in (ruta, calcr):
            os.remove(x)
