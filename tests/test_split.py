# -*- coding: utf-8 -*-
"""
test_split.py  ·  Splits (acciones corporativas)
=================================================
Un split no es una compra ni una venta: cambia el número de unidades y su precio
sin mover dinero. Se registra como un movimiento «split» con un factor (unidades
nuevas ÷ viejas) que ajusta FÍSICAMENTE los movimientos anteriores del producto.
Aquí se prueba la validación, el ajuste (y su inverso al borrar), que el FIFO y
las series/TWR/TIR/fiscal no cambian de resultado, y la cache de precios.
"""
import copy
import datetime as dt
import json
import os

import pytest

from app import almacen, fiscal, irpf, motor
from app import servidor as s


# ---------------------------------------------------------------- utilidades

def _cfg_ses():
    """Cartera con SES (961 unidades en 4 compras) y un producto manual y otro
    con precio pero sin movimientos."""
    return {
        "titular": "Prueba",
        "productos": [
            {"id": "ses", "nombre": "SES AI Corporation", "corto": "SES", "tipo": "accion",
             "fuente": "yahoo", "codigo": "SES", "moneda": "EUR", "slot": 1},
            {"id": "piso", "nombre": "Piso", "corto": "Piso", "tipo": "otro",
             "fuente": "manual", "clase": "Inmuebles", "slot": 2},
            {"id": "oro", "nombre": "Oro", "corto": "Oro", "tipo": "accion",
             "fuente": "yahoo", "codigo": "ORO", "moneda": "EUR", "slot": 3},
        ],
        "cuentas": [],
        "movimientos": [
            {"id": "m1", "fecha": "2025-08-18", "producto": "ses", "tipo": "compra",
             "unidades": 500, "importe": 479.67},
            {"id": "m2", "fecha": "2025-08-18", "producto": "ses", "tipo": "comision",
             "unidades": 0, "importe": 10.25},
            {"id": "m3", "fecha": "2025-08-20", "producto": "ses", "tipo": "compra",
             "unidades": 185, "importe": 171.30},
            {"id": "m4", "fecha": "2025-08-22", "producto": "ses", "tipo": "compra",
             "unidades": 164, "importe": 148.19},
            {"id": "m5", "fecha": "2025-11-18", "producto": "ses", "tipo": "compra",
             "unidades": 112, "importe": 178.77},
        ],
        "valoraciones": [],
    }


def _split(cfg, **extra):
    d = {"tipo": "split", "producto": "ses", "fecha": "2026-12-29", "factor": 0.05}
    d.update(extra)
    return almacen.guarda_movimiento(cfg, d)


def _por_id(cfg):
    return {m["id"]: m for m in cfg["movimientos"]}


# ---------------------------------------------------------------- ajuste

def test_split_1_por_20_ajusta_unidades_y_conserva_importes():
    cfg = _cfg_ses()
    antes = {m["id"]: (m["unidades"], m["importe"], m.get("comision")) for m in cfg["movimientos"]}
    mov = _split(cfg, factor="0,05")

    # El marcador: sin dinero, sin cuenta, con su factor y su nota automática.
    assert mov["tipo"] == "split"
    assert mov["producto"] == "ses"
    assert mov["factor"] == pytest.approx(0.05)
    assert mov["unidades"] == 0 and mov["importe"] == 0
    assert mov["nota"] == "1 × 20"
    assert "cuenta" not in mov and "comision" not in mov and "propietario" not in mov

    m = _por_id(cfg)
    assert m["m1"]["unidades"] == pytest.approx(25.0)       # 500 × 0,05
    assert m["m3"]["unidades"] == pytest.approx(9.25)       # 185 × 0,05
    assert m["m4"]["unidades"] == pytest.approx(8.2)        # 164 × 0,05
    assert m["m5"]["unidades"] == pytest.approx(5.6)        # 112 × 0,05
    for mid in ("m1", "m3", "m4", "m5", "m2"):
        assert m[mid]["importe"] == antes[mid][1]           # importe intacto
        assert m[mid].get("comision") == antes[mid][2]
    assert m["m2"]["unidades"] == 0                         # la comisión suelta no se toca
    assert m["m2"]["importe"] == 10.25

    assert almacen.unidades_a(cfg, "ses", "2026-12-29") == pytest.approx(48.05)
    assert almacen.aportado_de(cfg, "ses") == pytest.approx(977.93)


def test_split_solo_ajusta_los_movimientos_estrictamente_anteriores():
    cfg = _cfg_ses()
    cfg["movimientos"] += [
        {"id": "m6", "fecha": "2026-12-29", "producto": "ses", "tipo": "compra",
         "unidades": 40, "importe": 285.0},
        {"id": "m7", "fecha": "2027-01-15", "producto": "ses", "tipo": "compra",
         "unidades": 10, "importe": 70.0},
    ]
    _split(cfg)
    m = _por_id(cfg)
    assert m["m1"]["unidades"] == pytest.approx(25.0)       # anterior: sí
    assert m["m6"]["unidades"] == 40                        # mismo día: no
    assert m["m7"]["unidades"] == 10                        # posterior: tampoco


def test_split_hacia_adelante_factor_2_duplica_las_unidades():
    cfg = _cfg_ses()
    cfg["movimientos"] = [
        {"id": "a1", "fecha": "2025-01-02", "producto": "oro", "tipo": "compra",
         "unidades": 10, "importe": 100.0}]
    mov = _split(cfg, producto="oro", factor=2)
    assert mov["factor"] == 2 and mov["nota"] == "2 × 1"
    assert cfg["movimientos"][0]["unidades"] == pytest.approx(20.0)
    assert cfg["movimientos"][0]["importe"] == 100.0
    almacen.borra_movimiento(cfg, mov["id"])
    assert cfg["movimientos"][0]["unidades"] == pytest.approx(10.0)


def test_split_mete_su_nota_si_el_usuario_no_la_escribe():
    cfg = _cfg_ses()
    mov = _split(cfg, nota="  contrasplit  ")
    assert mov["nota"] == "contrasplit"
    cfg2 = _cfg_ses()
    assert _split(cfg2)["nota"] == "1 × 20"


# ---------------------------------------------------------------- validación

def test_split_valida_el_factor():
    for factor, espera in ((0, "mayor que 0"), (1, "no puede ser 1"),
                           (-0.5, "mayor que 0"), ("", "Falta el factor"),
                           ("no sé", "no es un número")):
        cfg = _cfg_ses()
        with pytest.raises(almacen.ErrorValidacion) as ex:
            _split(cfg, factor=factor)
        assert any(espera in e for e in ex.value.errores), (factor, ex.value.errores)
    # nada se ha tocado
    assert _por_id(cfg)["m1"]["unidades"] == 500


def test_split_valida_producto_manual_fecha_y_duplicado():
    cfg = _cfg_ses()
    with pytest.raises(almacen.ErrorValidacion) as ex:
        almacen.guarda_movimiento(cfg, {"tipo": "split", "producto": "",
                                        "fecha": "2026-12-29", "factor": 0.05})
    assert any("Elige el producto del split" in e for e in ex.value.errores)

    with pytest.raises(almacen.ErrorValidacion) as ex:
        _split(cfg, producto="piso")
    assert any("a mano" in e for e in ex.value.errores)
    with pytest.raises(almacen.ErrorValidacion) as ex:
        _split(cfg, producto="no_existe")
    assert any("Elige el producto" in e for e in ex.value.errores)

    for f in ("2026-02-31", "29/12/2026", ""):
        with pytest.raises(almacen.ErrorValidacion) as ex:
            _split(cfg, fecha=f)
        assert any("fecha" in e.lower() for e in ex.value.errores)
    manana = (dt.date.today() + dt.timedelta(days=1)).isoformat()
    with pytest.raises(almacen.ErrorValidacion) as ex:
        _split(cfg, fecha=manana)
    assert any("futura" in e for e in ex.value.errores)

    _split(cfg)
    with pytest.raises(almacen.ErrorValidacion) as ex:
        _split(cfg)
    assert any("Ya hay un split" in e for e in ex.value.errores)
    # otro producto el mismo día sí puede
    assert _split(cfg, producto="oro")["tipo"] == "split"


def test_un_split_no_se_edita_y_no_se_convierte_en_otro_movimiento():
    cfg = _cfg_ses()
    mov = _split(cfg)
    with pytest.raises(almacen.ErrorValidacion) as ex:
        almacen.guarda_movimiento(cfg, {"id": mov["id"], "tipo": "split", "producto": "ses",
                                        "fecha": "2026-12-29", "factor": 0.1})
    assert any("no se edita" in e for e in ex.value.errores)
    with pytest.raises(almacen.ErrorValidacion) as ex:
        almacen.guarda_movimiento(cfg, {"id": mov["id"], "tipo": "compra", "producto": "ses",
                                        "fecha": "2026-12-29", "unidades": 1, "importe": 7.0})
    assert any("no se edita" in e for e in ex.value.errores)
    # el movimiento original tampoco se puede «transformar» en split con su id
    with pytest.raises(almacen.ErrorValidacion) as ex:
        almacen.guarda_movimiento(cfg, {"id": "m1", "tipo": "split", "producto": "ses",
                                        "fecha": "2026-12-29", "factor": 0.05})
    assert any("no se edita" in e for e in ex.value.errores)
    assert _por_id(cfg)["m1"]["unidades"] == pytest.approx(25.0)   # el ajuste sigue igual


def test_split_sin_movimientos_anteriores_se_anota_igual():
    cfg = _cfg_ses()
    cfg["movimientos"].append({"id": "o1", "fecha": "2026-12-29", "producto": "oro",
                               "tipo": "compra", "unidades": 10, "importe": 100.0})
    mov = _split(cfg, producto="oro")
    assert mov["tipo"] == "split" and mov["unidades"] == 0
    # la compra del mismo día no se ajusta; el marcador queda
    assert _por_id(cfg)["o1"]["unidades"] == 10
    assert sum(1 for m in cfg["movimientos"] if m["tipo"] == "split") == 1


def test_borrar_split_deshace_el_ajuste_y_quita_el_marcador():
    cfg = _cfg_ses()
    original = {m["id"]: m["unidades"] for m in cfg["movimientos"]}
    mov = _split(cfg)
    almacen.borra_movimiento(cfg, mov["id"])
    assert all(m["id"] != mov["id"] for m in cfg["movimientos"])
    assert {m["id"]: m["unidades"] for m in cfg["movimientos"]} == pytest.approx(original)
    assert almacen.unidades_a(cfg, "ses", "2026-12-29") == pytest.approx(961.0)


def test_borrar_split_no_toca_una_compra_anterior_anadida_despues():
    """Limitación conocida: una compra con fecha anterior al split añadida DESPUÉS
    no se ajusta. «Borrar split» solo deshace lo que el split ajustó de verdad, así
    que esa compra no se estropea; al volver a registrar el split, sí queda ajustada."""
    cfg = _cfg_ses()
    mov = _split(cfg)
    nueva = almacen.guarda_movimiento(cfg, {
        "tipo": "compra", "producto": "ses", "fecha": "2025-09-01",
        "unidades": 100, "importe": 50.0})
    assert nueva["unidades"] == 100                      # el split ya no la ajustó
    assert set(mov["ajustados"]) == {"m1", "m3", "m4", "m5"}

    almacen.borra_movimiento(cfg, mov["id"])
    m = _por_id(cfg)
    for mid, u in (("m1", 500.0), ("m3", 185.0), ("m4", 164.0), ("m5", 112.0)):
        assert m[mid]["unidades"] == pytest.approx(u)    # se deshace lo que sí se ajustó
    assert m[nueva["id"]]["unidades"] == pytest.approx(100.0)   # esta no se toca

    # La mitigación documentada: volver a registrar el split ajusta también la compra.
    mov2 = _split(cfg)
    assert nueva["id"] in mov2["ajustados"]
    m = _por_id(cfg)
    assert m["m1"]["unidades"] == pytest.approx(25.0)
    assert m[nueva["id"]]["unidades"] == pytest.approx(5.0)
    assert almacen.unidades_a(cfg, "ses", "2026-12-29") == pytest.approx(53.05)


# ---------------------------------------------------------------- FIFO

def test_fifo_con_venta_previa_da_el_mismo_resultado_tras_el_split():
    cfg = _cfg_ses()
    cfg["movimientos"] = [
        {"id": "m1", "fecha": "2025-01-02", "producto": "ses", "tipo": "compra",
         "unidades": 100, "importe": 1000.0, "comision": 5.0},
        {"id": "m2", "fecha": "2025-03-03", "producto": "ses", "tipo": "venta",
         "unidades": 40, "importe": 600.0},
        {"id": "m3", "fecha": "2025-06-02", "producto": "ses", "tipo": "compra",
         "unidades": 50, "importe": 700.0},
        {"id": "m4", "fecha": "2025-06-02", "producto": "ses", "tipo": "dividendo",
         "unidades": 0, "importe": 30.0},
    ]
    antes = motor.aplicar_movimientos({"corto": "SES"}, copy.deepcopy(cfg["movimientos"]))
    _split(cfg)
    despues = motor.aplicar_movimientos({"corto": "SES"}, cfg["movimientos"])

    # La plusvalía realizada, el coste de lo vendido y los flujos de caja no cambian.
    assert despues["realizado"] == pytest.approx(antes["realizado"])
    assert [v["coste"] for v in despues["ventas"]] == pytest.approx(
        [v["coste"] for v in antes["ventas"]])
    assert [v["resultado"] for v in despues["ventas"]] == pytest.approx(
        [v["resultado"] for v in antes["ventas"]])
    assert [v for _, v in despues["flujos"]] == pytest.approx([v for _, v in antes["flujos"]])
    # Las unidades vendidas sí se ajustan (40 → 2): es la misma venta económica.
    assert despues["ventas"][0]["unidades"] == pytest.approx(2.0)
    assert antes["ventas"][0]["unidades"] == pytest.approx(40.0)
    # Los eventos (fecha, unidades, coste): unidades × factor; coste igual.
    assert [e[0] for e in despues["eventos"]] == [e[0] for e in antes["eventos"]]
    assert [e[1] for e in despues["eventos"]] == pytest.approx(
        [e[1] * 0.05 for e in antes["eventos"]])
    assert [e[2] for e in despues["eventos"]] == pytest.approx([e[2] for e in antes["eventos"]])
    # El marcador no genera evento ni flujo.
    assert len(despues["eventos"]) == len(antes["eventos"])
    assert len(despues["flujos"]) == len(antes["flujos"])


# ---------------------------------------------------------------- serie, TWR, TIR

def _cartera_con_precios(ajustada):
    """Cartera con SES cuyos precios en cache están en la escala antigua (sin
    ajustar) o en la nueva (×20, como los da Yahoo tras el split). Mismos
    movimientos en unidades antiguas en ambos casos."""
    k = 20.0 if ajustada else 1.0
    cfg = {
        "titular": "Prueba",
        "productos": [{"id": "ses", "nombre": "SES AI Corporation", "corto": "SES",
                       "tipo": "accion", "fuente": "yahoo", "codigo": "SES",
                       "moneda": "EUR", "slot": 1}],
        "cuentas": [], "valoraciones": [],
        "movimientos": [
            {"id": "m1", "fecha": "2025-01-02", "producto": "ses", "tipo": "compra",
             "unidades": 100, "importe": 50.0},
            {"id": "m2", "fecha": "2025-03-03", "producto": "ses", "tipo": "compra",
             "unidades": 50, "importe": 20.0},
        ],
    }
    serie = {"2025-01-02": 0.50 * k, "2025-03-03": 0.40 * k,
             "2026-12-24": 0.35 * k, "2026-12-28": 0.356 * k}
    return cfg, serie


def _construir(tmp_path, cfg, serie):
    (tmp_path / "cache").mkdir(parents=True, exist_ok=True)
    (tmp_path / "cache" / "SES.json").write_text(json.dumps(serie), encoding="utf-8")
    return motor.construir(cfg, str(tmp_path), descargar=False)


def test_split_reproduce_la_cartera_sin_ajustar(tmp_path):
    """Con el histórico ya ajustado por Yahoo ×20 y el split registrado, la serie,
    el valor, la TIR y el TWR salen IGUALES que con la cartera antigua (precios sin
    ajustar y unidades sin tocar). Es la prueba de que el split no cambia la
    economía de la cartera, solo su expresión (unidades y precio)."""
    base, serie_base = _cartera_con_precios(ajustada=False)
    D0 = _construir(tmp_path / "antigua", base, serie_base)

    ajustada, serie_adj = _cartera_con_precios(ajustada=True)
    _split(ajustada)
    D1 = _construir(tmp_path / "nueva", ajustada, serie_adj)

    p0 = next(x for x in D0["productos"] if x["id"] == "ses")
    p1 = next(x for x in D1["productos"] if x["id"] == "ses")

    # Las unidades y el precio cambian; el valor, lo aportado y la ganancia, no.
    assert p0["participaciones"] == pytest.approx(150.0)
    assert p1["participaciones"] == pytest.approx(7.5)
    assert p0["precioMedio"] == pytest.approx(70.0 / 150.0, abs=1e-4)
    assert p1["precioMedio"] == pytest.approx(70.0 / 7.5, abs=1e-4)     # ×20
    for campo in ("valor", "aportado", "plusvalia", "rentabilidad", "tir",
                  "realizado", "comisiones", "dividendos"):
        assert p1[campo] == pytest.approx(p0[campo], abs=1e-4), campo
    assert p1["valor"] == pytest.approx(7.5 * 7.12)
    assert p1["aportado"] == pytest.approx(70.0)

    # La serie de valor es idéntica día a día (sin salto en la fecha del split).
    s0, s1 = p0["serie"], p1["serie"]
    assert len(s0) == len(s1)
    for a, b in zip(s0, s1):
        if a is None:
            assert b is None
        else:
            assert b == pytest.approx(a, abs=0.011)
    # Y el día antes del split no hay ningún salto ×20: 7,5 × 7,00 = 52,50 €.
    f = D1["fechas"]
    i28 = f.index("2026-12-28")
    assert s1[i28] == pytest.approx(53.4, abs=0.011)
    assert s1[i28 - 1] == pytest.approx(52.5, abs=0.011)
    assert s1[i28] / s1[i28 - 1] < 1.1

    # TWR anual e índice de la cartera: iguales.
    for a, b in zip(D0["rentabilidadAnual"]["cartera"], D1["rentabilidadAnual"]["cartera"]):
        if a is None:
            assert b is None
        else:
            assert b == pytest.approx(a, abs=1e-6)
    assert D1["indiceCartera"][-1] == pytest.approx(D0["indiceCartera"][-1], abs=1e-6)
    # Ventanas de rentabilidad del subyacente (las del precio, ya ajustado): no cambian.
    if p0.get("ventanas") and p1.get("ventanas"):
        for k in p0["ventanas"]:
            assert p1["ventanas"][k] == pytest.approx(p0["ventanas"][k], abs=1e-4)


def test_la_serie_no_tiene_salto_en_la_fecha_del_split(tmp_path):
    """Antes de registrar el split, la cache ya ajustada ×20 hace que 961 unidades
    valgan ×20; al registrarlo, el valor vuelve a ser el de siempre y la serie
    queda continua (sin escalón en el día del split)."""
    cfg, serie = _cartera_con_precios(ajustada=True)
    D0 = _construir(tmp_path / "rota", cfg, serie)
    _split(cfg)
    D1 = _construir(tmp_path / "arreglada", cfg, serie)
    p0 = next(x for x in D0["productos"] if x["id"] == "ses")
    p1 = next(x for x in D1["productos"] if x["id"] == "ses")
    assert p0["valor"] == pytest.approx(p1["valor"] * 20.0)      # el fallo que arregla
    assert p1["participaciones"] == pytest.approx(p0["participaciones"] * 0.05)
    assert p1["aportado"] == pytest.approx(p0["aportado"])       # 70 € los dos
    i28 = D1["fechas"].index("2026-12-28")
    assert p1["serie"][i28] == pytest.approx(53.4, abs=0.011)
    assert p1["serie"][i28 - 1] == pytest.approx(52.5, abs=0.011)


# ---------------------------------------------------------------- fiscal

def test_el_split_no_dispara_la_regla_de_dos_meses_ni_cambia_el_gpp(tmp_path):
    cfg = {
        "titular": "Prueba",
        "productos": [{"id": "ses", "nombre": "SES AI Corporation", "corto": "SES",
                       "tipo": "accion", "fuente": "yahoo", "codigo": "SES",
                       "moneda": "EUR", "slot": 1}],
        "cuentas": [], "valoraciones": [],
        "movimientos": [
            {"id": "m1", "fecha": "2025-01-02", "producto": "ses", "tipo": "compra",
             "unidades": 10, "importe": 1000.0},
            # venta con pérdida: 5 unidades compradas a 100 cada una, cobradas a 60
            {"id": "m2", "fecha": "2025-02-04", "producto": "ses", "tipo": "venta",
             "unidades": 5, "importe": 300.0},
            # recompra dentro de los 2 meses: la pérdida queda bloqueada
            {"id": "m3", "fecha": "2025-02-20", "producto": "ses", "tipo": "compra",
             "unidades": 2, "importe": 80.0},
        ],
    }
    serie = {"2025-01-02": 120.0, "2025-02-04": 50.0, "2025-02-20": 40.0,
             "2026-12-28": 5.0}
    D0 = _construir(tmp_path / "antes", copy.deepcopy(cfg), serie)
    f0 = fiscal.resumen(cfg, D0)

    _split(cfg, fecha="2025-03-01", factor=0.1)       # 1 por 10
    D1 = _construir(tmp_path / "despues", cfg, serie)
    f1 = fiscal.resumen(cfg, D1)

    # La regla de los 2 meses solo mira compras: el split no añade ni quita bloqueos.
    assert len(f0["bloqueadas"]) == len(f1["bloqueadas"]) == 1
    for a, b in zip(f0["bloqueadas"], f1["bloqueadas"]):
        for campo in ("venta_id", "producto", "fecha", "resultado", "meses", "cotizado"):
            assert a[campo] == b[campo], campo
        assert a["recompra_fecha"] == b["recompra_fecha"]
    # La recompra se expresa en las unidades nuevas, pero es la misma compra.
    assert f1["bloqueadas"][0]["recompra_unidades"] == pytest.approx(
        f0["bloqueadas"][0]["recompra_unidades"] * 0.1)
    # Ganancias/pérdidas y resumen anual: idénticos.
    assert f1["resumen"] == f0["resumen"]
    assert f1["resumen"]["2025"]["gpp"] == f0["resumen"]["2025"]["gpp"] == pytest.approx(-200.0)
    assert f1["resumen"]["2025"]["bloqueada"] == f0["resumen"]["2025"]["bloqueada"]

    # FIFO: el resultado de la venta no cambia al ajustar unidades y coste.
    v0 = next(x for x in D0["productos"] if x["id"] == "ses")["ventas"][0]
    v1 = next(x for x in D1["productos"] if x["id"] == "ses")["ventas"][0]
    assert v1["resultado"] == pytest.approx(v0["resultado"])
    assert v1["coste"] == pytest.approx(v0["coste"])
    assert v1["unidades"] == pytest.approx(v0["unidades"] * 0.1)


# ---------------------------------------------------------------- etiquetas / cache

def test_etiquetas_del_split():
    assert almacen.TIPOS_MOV["split"] == irpf.TIPOS["split"] == "Split (ajuste de unidades)"
    assert motor.ORDEN_TIPO["split"] == 15


def test_olvida_la_cache_del_producto_y_solo_esa(tmp_path):
    nombres = ["SES.json", "MS_0P0001XF41.json", "0P0001XF41.F.json",
               "CG_bitcoin.json", "USDEUR_X.json", "otra.json"]
    for n in nombres:
        (tmp_path / n).write_text("{}", encoding="utf-8")

    p = {"fuente": "yahoo", "codigo": "SES"}
    assert [os.path.basename(x) for x in motor.cache_de_producto(p, str(tmp_path))] == ["SES.json"]
    assert motor.olvida_cache_producto(p, str(tmp_path)) == [str(tmp_path / "SES.json")]
    assert not (tmp_path / "SES.json").exists()
    assert motor.olvida_cache_producto(p, str(tmp_path)) == []          # ya no está

    pm = {"fuente": "morningstar", "codigo": "0P0001XF41"}
    assert sorted(os.path.basename(x) for x in motor.cache_de_producto(pm, str(tmp_path))) == [
        "0P0001XF41.F.json", "MS_0P0001XF41.json"]
    motor.olvida_cache_producto(pm, str(tmp_path))
    assert not (tmp_path / "MS_0P0001XF41.json").exists()
    assert not (tmp_path / "0P0001XF41.F.json").exists()

    pc = {"fuente": "coingecko", "codigo": "bitcoin"}
    motor.olvida_cache_producto(pc, str(tmp_path))
    assert not (tmp_path / "CG_bitcoin.json").exists()
    # Las divisas y las demás series no se tocan.
    assert (tmp_path / "USDEUR_X.json").exists()
    assert (tmp_path / "otra.json").exists()


# ---------------------------------------------------------------- API (servidor)

@pytest.fixture
def api_split(tmp_path, monkeypatch):
    """Servidor de pruebas con una cartera temporal y el recálculo simulado (sin
    red). Devuelve el cliente y la carpeta de datos."""
    monkeypatch.setattr(s, "DATOS", str(tmp_path))
    anterior = s.PUERTO_ACTIVO
    s.PUERTO_ACTIVO = 8765
    (tmp_path / "cache").mkdir()
    (tmp_path / "cache" / "SES.json").write_text("{}", encoding="utf-8")
    (tmp_path / "cache" / "USDEUR_X.json").write_text("{}", encoding="utf-8")
    almacen.guarda(str(tmp_path / "cartera.json"), _cfg_ses())
    visto = {}

    def fake_recalcula(descargar):
        visto["descargar"] = descargar
        visto["cache_ses"] = (tmp_path / "cache" / "SES.json").exists()
        return {"avisos": []}

    monkeypatch.setattr(s, "recalcula", fake_recalcula)
    try:
        yield s.app.test_client(), tmp_path, visto
    finally:
        s.PUERTO_ACTIVO = anterior


def test_api_guardar_split_invalida_cache_avisa_y_borrar_lo_deshace(api_split):
    cli, carpeta, visto = api_split
    r = cli.post("/api/movimientos", json={
        "tipo": "split", "producto": "ses", "fecha": "2026-12-29", "factor": "0,05",
        "cuenta": "", "contrapartida": "", "unidades": "", "importe": "", "moneda": "",
        "impuestos": "", "comision": "", "paisRetencion": "", "productoOrigen": "",
        "vincular": "", "propietario": "david", "nota": ""})
    assert r.status_code == 200
    j = r.get_json()
    assert j["ok"] is True
    # La cache se ha borrado ANTES de recalcular (para que se vuelva a descargar).
    assert visto["cache_ses"] is False and visto["descargar"] == "faltan"
    assert (carpeta / "cache" / "USDEUR_X.json").exists()      # la divisa no se toca
    assert any("se han ajustado 4 movimientos anteriores" in a for a in j["avisos"])
    movs = j["cartera"]["movimientos"]
    split = next(m for m in movs if m["tipo"] == "split")
    assert split["factor"] == pytest.approx(0.05) and split["nota"] == "1 × 20"
    assert "propietario" not in split and "cuenta" not in split
    assert [m["unidades"] for m in movs if m.get("id") in ("m1", "m3", "m4", "m5")] == \
        pytest.approx([25.0, 9.25, 8.2, 5.6])
    # Guardado en disco de verdad.
    disco = almacen.carga(str(carpeta / "cartera.json"))
    assert any(m["tipo"] == "split" for m in disco["movimientos"])

    # Doble split el mismo día: 400 con mensaje claro, sin tocar nada.
    r = cli.post("/api/movimientos", json={
        "tipo": "split", "producto": "ses", "fecha": "2026-12-29", "factor": 0.05})
    assert r.status_code == 400
    assert any("Ya hay un split" in e for e in r.get_json()["errores"])

    # Borrar el split: deshace el ajuste, tira la cache y avisa.
    r = cli.delete(f"/api/movimientos/{split['id']}")
    assert r.status_code == 200
    j = r.get_json()
    assert j["ok"] is True
    assert any("se ha deshecho el ajuste de 4" in a for a in j["avisos"])
    movs = j["cartera"]["movimientos"]
    assert not any(m["tipo"] == "split" for m in movs)
    assert [m["unidades"] for m in movs if m.get("id") in ("m1", "m3", "m4", "m5")] == \
        pytest.approx([500.0, 185.0, 164.0, 112.0])
    assert visto["cache_ses"] is False


def test_api_split_sin_movimientos_anteriores_avisa_y_manual_se_rechaza(api_split):
    cli, carpeta, visto = api_split
    (carpeta / "cache" / "ORO.json").write_text("{}", encoding="utf-8")
    r = cli.post("/api/movimientos", json={
        "tipo": "split", "producto": "oro", "fecha": "2026-12-29", "factor": 0.05})
    assert r.status_code == 200
    j = r.get_json()
    assert any("no hay movimientos anteriores" in a for a in j["avisos"])
    assert not (carpeta / "cache" / "ORO.json").exists()
    assert len(j["cartera"]["movimientos"]) == len(_cfg_ses()["movimientos"]) + 1

    r = cli.post("/api/movimientos", json={
        "tipo": "split", "producto": "piso", "fecha": "2026-12-29", "factor": 0.05})
    assert r.status_code == 400
    assert any("a mano" in e for e in r.get_json()["errores"])

    r = cli.post("/api/movimientos", json={
        "tipo": "split", "producto": "ses", "fecha": "2026-12-29", "factor": 1})
    assert r.status_code == 400
    assert any("no puede ser 1" in e for e in r.get_json()["errores"])


def test_api_avisa_si_anades_una_compra_anterior_a_un_split_ya_registrado(api_split):
    cli, carpeta, visto = api_split
    r = cli.post("/api/movimientos", json={
        "tipo": "split", "producto": "ses", "fecha": "2026-12-29", "factor": 0.05})
    assert r.status_code == 200
    # Una compra nueva con fecha anterior al split: no se ajusta (limitación conocida)
    # y el servidor lo dice para que se sepa cómo arreglarlo.
    r = cli.post("/api/movimientos", json={
        "tipo": "compra", "producto": "ses", "fecha": "2025-09-01",
        "unidades": 100, "importe": 50.0, "moneda": "EUR"})
    assert r.status_code == 200
    j = r.get_json()
    assert any("borra el split y vuelve a anotarlo" in a for a in j["avisos"])
    nueva = next(m for m in j["cartera"]["movimientos"]
                 if m["fecha"] == "2025-09-01" and m["tipo"] == "compra")
    assert nueva["unidades"] == 100       # tal cual, sin ajustar
