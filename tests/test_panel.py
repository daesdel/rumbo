# -*- coding: utf-8 -*-
"""
test_panel.py  ·  El pegamento entre el HTML y el JS
====================================================
El panel es HTML + JS sin compilación: si un id deja de existir (o se escribe
distinto en un sitio y en otro), el gráfico simplemente no sale y no hay test
que lo cace. Aquí se comprueba esa unión: cada `$("#algo")` del JS tiene que
existir como id en el HTML o crearse en una plantilla del propio JS.
"""
import os
import re

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(RAIZ, "app", "web")
JS = ["app.js", "editor.js", "graficos.js", "canal.js"]


def _lee(nombre):
    with open(os.path.join(WEB, nombre), "r", encoding="utf-8") as f:
        return f.read()


def _ids_usados(fuente):
    """Ids que el JS busca de verdad: $(«#id»), sin construcciones dinámicas."""
    return set(re.findall(r"""\$\(\s*["']#([A-Za-z0-9_-]+)["']\s*\)""", fuente))


def _ids_declarados(fuente):
    """Ids que existen: en el HTML o dentro de las plantillas del JS."""
    return set(re.findall(r"""\bid=["']([A-Za-z0-9_-]+)["']""", fuente))


def test_todos_los_ids_que_usa_el_js_existen():
    declarados = _ids_declarados(_lee("index.html"))
    usados = set()
    for n in JS:
        fuente = _lee(n)
        declarados |= _ids_declarados(fuente)      # los que crea el propio JS
        usados |= _ids_usados(fuente)
    faltan = sorted(usados - declarados)
    assert not faltan, "El JS busca ids que no existen en ninguna parte: " + ", ".join(faltan)


def test_los_graficos_de_cada_pestana_tienen_su_sitio():
    """Los contenedores de los gráficos y los mandos de zoom tienen que existir:
    en el HTML fijo o en la plantilla que los crea (la ficha de un producto se
    monta desde el JS)."""
    en_html = ["grafPrincipal", "segRango", "grafMesDia", "grafMesHist",
               "grafPeriodo", "grafAnual", "segRangoAnual", "grafComparacion",
               "segRangoCompara", "grafComparador", "segRangoComp"]
    en_plantilla = ["grafFondo", "segRangoFondo"]
    html = _lee("index.html")
    fuente_js = "\n".join(_lee(n) for n in JS)
    for ident in en_html:
        assert f'id="{ident}"' in html, f"falta #{ident} en index.html"
    for ident in en_plantilla:
        assert f'id="{ident}"' in fuente_js, f"falta #{ident} en la plantilla del JS"


def test_los_rangos_de_los_graficos_se_recuerdan():
    """Desde V2.01 el rango de cada gráfico es preferencia del usuario: se guarda en
    localStorage (patrimonio.rango y, sin prefijo, rangoFondo, rangoAnual, rangoCompara
    y rangoComp) y se lee al arrancar. Si no hay nada guardado vale 1A (las barras
    anuales, que no tienen «1A», se quedan en Todo). El zoom ya no se reinicia al
    cambiar de sección."""
    app = _lee("app.js")
    for k in ["patrimonio.rango", "rangoFondo", "rangoAnual", "rangoCompara", "rangoComp"]:
        assert f'"{k}"' in app, f"falta la clave de localStorage {k}"
    assert "function rangoRecordado(" in app, "falta el lector de rangos guardados"
    assert 'rangoRecordado("patrimonio.rango", RANGOS, "1a")' in app
    assert "function reiniciaZoom()" not in app, \
        "el zoom ya no se reinicia al cambiar de sección: los rangos se recuerdan"
    assert "reiniciaZoom()" not in app
