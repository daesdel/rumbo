# -*- coding: utf-8 -*-
"""Exportación de movimientos para la declaración de la renta (CSV)."""
import csv
import io
import os

import pytest

from app import almacen, irpf
from app import servidor as s

CFG = {
    "propietarios": [{"id": "david", "nombre": "David"}, {"id": "gina", "nombre": "Gina"}],
    "cuentas": [
        {"id": "cta", "nombre": "Cuenta de David", "tipo": "broker", "moneda": "EUR",
         "entidad": "Broker X", "propietario": "david"},
        {"id": "cta2", "nombre": "Cuenta de Gina", "tipo": "broker", "moneda": "EUR",
         "entidad": "Broker Y", "propietario": "gina"},
    ],
    "productos": [
        {"id": "p1", "nombre": "ACME", "corto": "ACME", "cuenta": "cta", "propietario": "david",
         "moneda": "EUR", "tipo": "accion", "fuente": "yahoo", "codigo": "ACME"},
        {"id": "p2", "nombre": "TOTAL", "corto": "TOTAL", "cuenta": "cta2", "propietario": "gina",
         "moneda": "EUR", "tipo": "accion", "fuente": "yahoo", "codigo": "TTE.PA",
         "pais": "FR"},
    ],
    "movimientos": [
        {"id": "m1", "fecha": "2025-03-01", "tipo": "compra", "producto": "p1", "cuenta": "cta",
         "unidades": 10, "importe": 106.0, "impuestos": 1.0, "comision": 5.0,
         "nota": "uno; con \"comillas\""},
        {"id": "m2", "fecha": "2025-06-10", "tipo": "dividendo", "producto": "p1", "cuenta": "cta",
         "importe": 8.0, "impuestos": 2.0},
        {"id": "m3", "fecha": "2026-01-15", "tipo": "venta", "producto": "p1", "cuenta": "cta",
         "unidades": 4, "importe": 40.0},
        {"id": "m4", "fecha": "2026-02-01", "tipo": "deposito", "cuenta": "cta", "importe": 100.0},
        {"id": "m5", "fecha": "2025-07-01", "tipo": "dividendo", "producto": "p2", "cuenta": "cta2",
         "importe": 12.0, "impuestos": 0.0, "paisRetencion": "ES"},
        {"id": "m6", "fecha": "2025-08-01", "tipo": "dividendo", "producto": "p2", "cuenta": "cta2",
         "importe": 10.0, "impuestos": 1.0},
    ],
}
CALC = {"productos": [
    {"id": "p1", "ventas": [{"id": "m3", "fecha": "2026-01-15", "unidades": 4,
                             "cobrado": 40.0, "coste": 38.5, "resultado": 1.5}]},
]}


def lee(texto, sep=";"):
    return list(csv.DictReader(io.StringIO(texto.lstrip("\ufeff")), delimiter=sep))


def test_cabecera_y_separador_excel():
    txt = irpf.csv_texto(CFG, CALC, sep=";")
    lineas = txt.splitlines()
    assert lineas[0] == ";".join(irpf.CABECERA)
    assert len(lineas) == 1 + len(CFG["movimientos"])
    # coma decimal y fecha a la española
    r = lee(txt)[0]
    assert r["fecha"] == "01/03/2025"
    assert r["importe_bruto"] == "100,00"      # compra: neto 106 − 1 − 5
    assert r["total_neto"] == "106,00"
    assert r["impuesto"] == "1,00"
    assert r["comision"] == "5,00"


def test_separador_estandar():
    txt = irpf.csv_texto(CFG, CALC, sep=",")
    r = lee(txt, sep=",")[0]
    assert r["fecha"] == "2025-03-01"
    assert r["importe_bruto"] == "100.00"
    assert txt.splitlines()[0].startswith("fecha,tipo,producto")


def test_el_bom_va_en_la_respuesta():
    cfg = dict(CFG)
    ruta = os.path.join(s.DATOS, "cartera.json")
    calc = os.path.join(s.DATOS, "calculado_propio.json")
    almacen.guarda(ruta, cfg)
    with open(calc, "w", encoding="utf-8") as f:
        f.write('{"productos": []}')
    previo = s.modo
    s.modo = lambda: "propio"
    try:
        cl = s.app.test_client()
        respuesta = cl.get("/api/exportar-csv", query_string={"sep": ";"})
        assert respuesta.status_code == 200
        assert respuesta.get_data()[:3] == b"\xef\xbb\xbf"
        assert "movimientos.csv" in respuesta.headers["Content-Disposition"]
    finally:
        s.modo = previo
        os.remove(ruta)
        os.remove(calc)


def test_filtro_de_ejercicio():
    filas = irpf.filas(CFG, CALC, anio="2025")
    assert {f["fecha"] for f in filas} == {"2025-03-01", "2025-06-10", "2025-07-01", "2025-08-01"}
    assert all(f["fecha"].startswith("2025") for f in filas)


def test_filtros_de_propietario_cuenta_y_producto():
    assert {f["propietario"] for f in irpf.filas(CFG, CALC, propietario="gina")} == {"Gina"}
    assert {f["producto"] for f in irpf.filas(CFG, CALC, producto="p2")} == {"TOTAL"}
    assert {f["cuenta"] for f in irpf.filas(CFG, CALC, cuenta="cta")} == {"Cuenta de David"}


def test_venta_con_coste_fifo_y_resultado():
    filas = irpf.filas(CFG, CALC)
    v = next(f for f in filas if f["id_producto"] == "p1" and f["tipo"] == "Venta")
    assert v["coste_fifo"] == 38.5
    assert v["resultado"] == 1.5
    assert v["importe_bruto"] == 40.0     # venta: neto 40 (sin comisiones)


def test_pais_de_retencion():
    filas = {f["id_producto"]: f for f in irpf.filas(CFG, CALC, anio="2025")
             if f["tipo"].startswith("Dividendo")}
    # p1: sin país en el producto → se sugiere por el ticker (sin sufijo = US)
    assert filas["p1"]["pais_retencion"] == "US"
    assert filas["p1"]["pais_retencion_origen"] == "sugerido"
    # p2: país en el producto (FR)
    assert filas["p2"]["pais_retencion"] == "FR"
    assert filas["p2"]["pais_retencion_origen"] == "producto"


def test_el_pais_del_movimiento_manda():
    cfg = dict(CFG)
    movs = [dict(m) for m in CFG["movimientos"]]
    movs[1]["paisRetencion"] = "es"       # en el dividendo de p1
    cfg["movimientos"] = movs
    f = next(x for x in irpf.filas(cfg, CALC, anio="2025") if x["id_producto"] == "p1"
             and x["tipo"].startswith("Dividendo"))
    assert f["pais_retencion"] == "ES"
    assert f["pais_retencion_origen"] == "movimiento"


def test_sin_impuestos_no_hay_pais():
    f = next(x for x in irpf.filas(CFG, CALC, anio="2025") if x["id_producto"] == "p2"
             and x["tipo"].startswith("Dividendo") and x["impuesto"] == 0)
    assert f["pais_retencion"] == ""
    assert f["pais_retencion_origen"] == ""


def test_nota_con_el_separador_se_entrecomilla():
    txt = irpf.csv_texto(CFG, CALC, sep=";")
    r = lee(txt)[0]
    assert r["nota"] == 'uno; con "comillas"'
    assert '"uno; con ""comillas"""' in txt


def test_isin_y_sufijos():
    assert irpf.pais_sugerido({"identificador": "IE00BYX5MD61"}) == "IE"
    assert irpf.pais_sugerido({"codigo": "AC.PA"}) == "FR"
    assert irpf.pais_sugerido({"codigo": "MSFT", "tipo": "accion"}) == "US"
    assert irpf.pais_sugerido({"codigo": "bitcoin", "tipo": "cripto"}) == ""


def test_tipo_de_cambio_con_cuatro_decimales():
    cfg = {"propietarios": [], "cuentas": [], "productos": [], "movimientos": [
        {"id": "m1", "fecha": "2025-01-02", "tipo": "compra", "unidades": 1, "importe": 100,
         "monedaOriginal": "USD", "importeOriginal": 108.3, "tipoCambio": 0.923456}]}
    txt = irpf.csv_texto(cfg, {}, sep=";")
    assert lee(txt)[0]["tipo_cambio"] == "0,9235"
    txt2 = irpf.csv_texto(cfg, {}, sep=",")
    assert lee(txt2, sep=",")[0]["tipo_cambio"] == "0.9235"
