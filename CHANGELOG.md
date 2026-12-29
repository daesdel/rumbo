# Changelog

Todas las versiones de Rumbo, con su fecha y un resumen de lo que cambia.

## Cómo se versiona

- Formato **`V<mayor>.<menor>`**, con **dos dígitos** en la menor: `V1.00`, `V1.01`, …, `V1.99`, `V2.00`.
- **Cambio grande** → sube la mayor (`V1.xx` → `V2.00`).
- **Cambio pequeño** → sube la menor (`V1.00` → `V1.01`).
- El número vive **solo** en [`app/VERSION`](app/VERSION) (una línea, p. ej. `1.00`). El backend lo
  expone ya formateado como `V1.00` y el navegador solo lo pinta: no hay que
  cambiarlo en dos sitios.
- Para publicar una versión: editar `app/VERSION`, añadir aquí la entrada y hacer
  commit + push + despliegue.

---

## V2.06 — 29 de diciembre de 2026

**Splits (acciones corporativas): nuevo movimiento «Split (ajuste de unidades)».**

- **Tipo `split`** en Mis datos → Movimientos (la píldora sale sola de `tiposMov`; también está en
  «Anotar movimiento» de la ficha de un producto). Campos: producto, fecha y **factor** (unidades
  nuevas ÷ viejas: 1×20 → 0,05; 2×1 → 2; admite coma decimal). Sin cuenta, importe, impuesto,
  comisión ni propietario: no mueve dinero.
- **Validación** (`almacen.py`): producto obligatorio y con precio (los valorados a mano se
  rechazan con un mensaje claro); factor > 0 y ≠ 1; fecha válida y no futura; no se admite un
  segundo split del mismo producto el mismo día; los splits no se editan (se borran y se vuelven
  a anotar). Nota automática «1 × 20» / «2 × 1» si no se escribe.
- **Ajuste físico** al guardar: a los movimientos del producto con fecha **estrictamente anterior**
  al split y tipo compra/venta/entrega con unidades > 0 se les multiplica `unidades` por el factor
  (8 decimales, admite fracciones). `importe`, `comision`, `impuestos`, `importeOriginal` y
  `tipoCambio` quedan intactos. El split se guarda como marcador
  `{tipo:"split", fecha, producto, factor, unidades:0, importe:0, nota}`.
- **Motor**: sin cambios de lógica en FIFO/series/TIR/TWR; `ORDEN_TIPO["split"] = 15` y el
  marcador no genera evento ni flujo. Las unidades ya ajustadas hacen que `aportaciones`, `duenos`,
  `unidades_a`, el precio medio y el aportado salgan solos.
- **Borrar split**: botón «Borrar split» en la lista (en lugar de Editar/Replicar/Borrar); aplica
  1/factor a los movimientos que el split ajustó de verdad y quita el marcador. El marcador guarda
  sus ids en `ajustados` (los splits sin esa lista, por ejemplo hechos a mano, usan la regla por
  fechas). Así una compra anterior añadida después del split no se estropea al borrarlo.
- **Cache de precios**: al guardar o borrar un split se borran los ficheros de cache del producto
  (Yahoo `SES.json`; `MS_…` y `.F` de Morningstar; `CG_…` de CoinGecko; respaldo) —las divisas no—
  para que el recálculo inmediato (`recalcula("faltan")`) re-descargue todo el histórico, que Yahoo
  ya entrega ajustado por el split.
- **UI** (`editor.js`): con Split se ocultan unidades, moneda, importe, impuesto, comisión, país,
  cuenta, contrapartida, propietario y vínculo; aparece el campo **Factor** («1×20 → 0,05 ·
  2×1 → 2»). **Vista previa** en vivo («Se ajustarán 4 movimientos anteriores: 961 → 48,05
  unidades · precio medio 1,0176 → 20,3523 € · importe aportado 977,93 € (no cambia)») y
  confirmación antes de guardar. El split sale en la lista con su tipo, sin unidades, importe ni
  precio, con su nota y solo con «Borrar split».
- **Avisos**: al guardar, cuántos movimientos anteriores se han ajustado (o que no había ninguno);
  al borrar, cuántos se han deshecho. Si luego se anota/edita una compra, venta o entrega anterior a
  un split ya registrado, se avisa de que no queda ajustada y de cómo arreglarlo: borrar el split y
  volver a registrarlo (como «Borrar split» solo deshace lo que ajustó, la compra nueva no se toca y
  el nuevo split sí la ajusta). **Limitación conocida** documentada en la ayuda del formulario.
- **Fiscal**: sin cambios; la regla de 2 meses solo mira `compra`, así que el split no dispara nada
  y el GPP/FIFO no cambia. **CSV/IRPF** (`irpf.py`): etiqueta «Split (ajuste de unidades)»; no es
  evento fiscal (importe 0). **Marcador en la gráfica de la ficha**: no incluido (cosmético, para
  después).
- **Tests**: `tests/test_split.py` (19 nuevos): ajuste 1:20 y 2:1, solo anteriores, validaciones,
  borrado inverso (también con una compra anterior añadida después), FIFO con venta previa (mismo
  resultado), serie/TWR/TIR equivalentes a la cartera sin ajustar, serie continua sin salto ×20,
  regla de 2 meses y GPP iguales, etiquetas, cache por fuente y API (cache borrada antes de
  recalcular, avisos y errores 400). **366 tests.**

---

## V2.05 — 28 de diciembre de 2026

**Comparación «¿Y si lo hubieras metido todo en un indexado?»: Total | Invertido.**

- **Toggle en la tarjeta** (fila «Comparar con: [Total] [Invertido]» debajo de la cabecera,
  `#segComparaAlcance`), recordado en localStorage **`patrimonio.compAlcance`**; por defecto
  **Total** (el comportamiento de siempre).
- **Motor**: el bloque de comparación sale a `_compara(serie, flujos, aportado)` y se construyen
  **dos**: `D.comparacion` (como antes, `serie_total` con la caja) y **`D.comparacionInvertida`**
  (con `serie_inv` y los flujos de la parte invertida: solo `productos`, sin cuentas de efectivo
  ni deudas; mismas referencias y `piezas`).
- **JS**: `comparacionFiltrada()` usa la variante según el toggle; con filtros (propietario/moneda)
  y «Invertido» toma solo `crudos(D.productos)` (sin `otrosActivos` ni `pasivos`); `apConv`
  (la línea «Tu dinero puesto» y «Has puesto de tu bolsillo») también solo productos; la siembra
  por rango (p. ej. 1A) usa el capital de la parte invertida del día anterior al inicio.
  Leyenda «Tu parte invertida», textos y `#compNota` adaptados:
  - Total → «se compara con todo tu patrimonio (productos, cuentas de efectivo y lo que valoras a mano)…»
  - Invertido → «solo la parte invertida (productos; sin cuentas de efectivo ni deudas), el mismo
    perímetro que el TWR».
  - En los dos: «El TWR de arriba es siempre de la parte invertida. Si comparas en «Total», el
    hueco incluye el efecto de la caja.»
- **No cambia nada más**: TWR anual, «El mes», «Periodo», hero/KPIs de Patrimonio y «Componentes
  de la cartera» (la caja sigue).
- Test nuevo: `test_comparacion_invertida_usa_solo_la_parte_invertida`.

### Verificación (datos de hoy, 28-dic)

- **Total**: Todo −12.971 € vs MSCI World (S&P 500 −12.7xx) · 1A S&P 500 −11.390,11 €.
- **Invertido**: Todo MSCI World −5.513,38 € · 1A S&P 500 −6.369,94 €; «Tú tienes hoy» 46.463,97 €
  (TIR 8,7 %) y «Has puesto de tu bolsillo» 40.712,41 € (solo productos).
- Siembra 1A Invertido: capital inicial = 34.393,19 € (valor de la parte invertida el 27-dic-2025),
  no 65.494,95 € del Total.
- Filtro David + Invertido: 41.530,64 € = solo sus productos ✓ (Total 68.982,90 €).
- TWR (El mes, Periodo, anual 2026 +5,7 %) y hero (73.917,57 €) idénticos con ambos toggles.
- Recargar conserva el toggle (`patrimonio.compAlcance` = `inv`). Móvil 390: `scrollWidth` 390.
- 0 errores de consola · 347 tests.

---

## V2.04 — 28 de diciembre de 2026

**«Mes actual» (Patrimonio) ya coincide con «El mes» y «Periodo».**

- **El arranque del mes** estaba en el cierre del **día 1** (`inicioVentana`: `idxHasta(…-01)`),
  cuando «El mes» (motor, `resumen_mensual`: `ant = primer día − 1`) y «Periodo» arrancan en el
  cierre del **último día del mes anterior**. Se perdía el movimiento del día 1: el 28-dic el
  recuadro daba +519,55 € y «El mes» +759,18 € (la diferencia, +239,63 €, era el 1-dic).
  Ahora `inicioVentana("mes")` usa `idxHasta(día 1) − 1` (si no hay día anterior, «sin datos»).
- **El % de los 4 recuadros** (Última sesión · 7 días · 30 días · Mes actual) es ahora la
  **rentabilidad de la cartera (TWR)**: `idxCartera()[fin] / idxCartera()[inicio] − 1`, la misma
  cifra que «El mes» y «Periodo» (antes era el % simple `dif / valor inicial`, que incluye las
  aportaciones: 1,04 % en vez de 0,83 %). Con filtros usa el índice filtrado de `idxCartera()`.
  El `€` sigue siendo el cambio del patrimonio (incluye lo aportado), como en «El mes».
- Comprobado con los datos de producción del 28-dic: recuadros −19,84 € / −0,04 % · +498,32 € /
  +1,09 % · +1.073,60 € / +1,56 % · **+759,18 € / +0,83 %** = «El mes» = «Periodo» 1→28.

### Verificación

- **346 tests** · `node --check` OK · **0 errores de consola** · móvil 390: `scrollWidth` 390.
- «Mes actual» del 30-nov al 28-dic, +759,18 € y +0,83 %; «El mes» y «Periodo» 1→28, idénticos
  (de 73.176,41 € a 73.935,59 €). Con filtro David: +702,84 € / +0,80 % (TWR filtrado).

---

## V2.03 — 26 de diciembre de 2026

**Productos sin posición (tanda 3 de 3).**

- **Los productos de «Mis datos» que no están en cartera salen en Productos**:
  `D.sinPosicion` (lista nueva del motor) con los que no tienen compras, no tienen saldo
  anotado o no tienen precio. Forma de producto pero sin posición (participaciones 0, valor 0,
  aportado `null`, serie a nulos, aportaciones/eventos/ventas/flujos vacíos, realizado… 0,
  peso 0) y **sí** `navSerie`, `nav`, `navFecha`, `ventanas` y `desde` (primer dato de precio).
  - **AMD** (acción de Yahoo sin compras) sale con su serie de precios entera; los **7 efectivos
    sin saldo** salen con «Sin serie de precios».
  - Ya no se emite el aviso «no tiene compras anotadas, lo dejo fuera».
  - `TODOS()` **no se toca**: Patrimonio, KPIs y «Componentes de la cartera» siguen igual
    (mismos 51 componentes y los mismos totales).
  - Test nuevo: `test_producto_sin_compras_va_a_sin_posicion_y_no_cambia_el_panel`.
- **Etiquetas** en la lista de Productos: **«sin posición»** (nunca comprado) y **«vendido»**
  (los 10 que tuvieron posición y se vendieron del todo; antes no llevaban ninguna).
- **Ficha de un producto sin posición**: fuera «Tu posición» (Aportado / Valor hoy / Plusvalía /
  TIR) y los campos Participaciones, Precio medio, Peso y Primera aportación; se queda «El
  precio, lo tuvieras o no» + ventanas; gráfica **forzada a VL** (sin conmutador Mi posición |
  VL); MACD igual; «Aportaciones a este producto» → «Sin aportaciones: este producto no está en
  cartera».
- **Filtro en Productos**: «Todos» / «Con posición», recordado en `localStorage`
  (`productos.filtro`); por defecto «Todos». «Con posición» esconde los sin posición y los
  vendidos.
- **Manual sin serie**: mensaje «Sin serie de precios…» en vez de «Sin datos en este rango».

### Verificación

- **346 tests** · `node --check` OK · **0 errores de consola**.
- Productos: 69 chips · 8 «sin posición» · 10 «vendido» · «Con posición» → 51 y 0 etiquetas;
  recargar mantiene el filtro.
- AMD: gráfica + MACD (12, 26, 9) · VL, sin «Tu posición», sin `#segSerie`, campos Tipo / Precio
  / Fuente, ventanas del precio, «Sin aportaciones…».
- REVOLUT_USD: «Sin serie de precios…». Bitcoin: todo como antes (Tu posición + conmutador +
  aportaciones).
- Patrimonio intacto: 51 chips y 73.957,66 €.
- Móvil 390: `scrollWidth` 390, sin errores.

---

## V2.02 — 26 de diciembre de 2026

**Tablas (tanda 2 de 3).**

- **Rendimiento · la tabla de años sigue a la gráfica**: `#tablaAnual` recorta las columnas
  con el mismo `i0` que la gráfica (cabecera, celdas de cada producto con su «desde», `*` de
  años parciales y la fila «Tu cartera»). 5A → 5 columnas · 1A → 1 · Todo → todos los años con
  datos. La nota lo dice.
- **Rango anual**: se añaden **1 año, 2 años y 3 años** a las barras anuales (1, 2, 3, 5, 10 y
  Todo) y el valor por defecto de `rangoAnual` pasa a **1A** (como el resto).
- **Columna fija** al hacer scroll horizontal, en todas las tablas dentro de `.tablaEnv`
  (CSS común): la primera columna se queda pegada a la izquierda, con fondo opaco, hover y
  fila destacada respetados, separador y `z-index` para quedar por encima. Variante
  **`.fija-2`** cuando la 1ª columna es la fecha y la que identifica es la 2ª: **`#tablaMov`**
  («Todas las aportaciones») y la tabla de **Movimientos** de Mis datos fijan **Producto**.
  Las previsualizaciones de importación CSV (empiezan por «#») llevan `.sin-fija`: sin columna
  fija.
- Probado con scroll táctil (CDP `synthesizeScrollGesture`): en móvil la columna fija se mantiene.

### Verificación

- **345 tests** · `node --check` OK · **0 errores de consola**.
- Tabla anual: 1 año → 1 columna · 2 → 2 · 3 → 3 · 5 → 5 · 10 → 9 · Todo → 9 (2018–2026).
- Sticky: `#tablaAnual` (th y td a x=184, env 183) · `#tablaMov` y Movimientos (Producto a
  x=31, env 30) · previa CSV con `sin-fija` (left: auto, td static).
- Scroll táctil horizontal en `#tablaMov`: scrollLeft 0 → 222 y la columna fija sigue en x=31.

---

## V2.01 — 26 de diciembre de 2026

**Layout + quick wins (tanda 1 de 3).**

- **Gráfica encima de la lista**:
  - **Patrimonio**: la gráfica «Evolución del patrimonio» va justo debajo de la cabecera (rango y vista) y
    la lista de componentes (`#filtros`) debajo de ella.
  - **Productos**: la gráfica (con su barra de rango) sube arriba de los campos de la ficha (tipo, ISIN,
    entidad, cuenta, TER…); el selector de productos se queda arriba.
  - **Periodo**: la gráfica «Tu dinero y el patrimonio en el periodo» antes de la tabla «Qué ha hecho
    cada componente».
  - **Mes** y **Rendimiento**: ya iban así; sin cambios.
- **Rangos que se recuerdan**: los cinco rangos se guardan en `localStorage` (`patrimonio.rango`,
  `rangoFondo`, `rangoAnual`, `rangoCompara`, `rangoComp`) y se leen al cargar; si no hay nada o no vale,
  **1A** (el de barras anuales, que no tiene 1A, sigue de «Todo»). Se quitó `reiniciaZoom()`: ya no se
  reinician al cambiar de pestaña. Test actualizado (`test_los_rangos_de_los_graficos_se_recuerdan`).
- **Selección de productos en Patrimonio**: «Ver todo» pasa a **«Seleccionar todas»**, nuevo **«Quitar
  todas»**, y se puede ocultar el último (antes no). Con 0 visibles: mensaje en la gráfica
  («No hay productos seleccionados…») y hero en 0,00 € con «Vista filtrada · de X totales · ver todo».
- **Arreglo extra (venía de antes)**: la página se ensanchaba a ~7.000 px (con barra horizontal también en
  escritorio) por el selector de «Todas las aportaciones» (61 botones en una fila) y las barras de rango.
  Ahora `.segm` salta de línea y `#segTabla` se desplaza dentro de su fila: 390 y 1600 sin solape.

### Verificación

- **345 tests** · `node --check` OK · **0 errores de consola** (escritorio y móvil).
- Orden: Patrimonio gráfica y 798 < filtros 1128 · Productos gráfica 764 < ficha 1135 · Periodo gráfica
  631 < tabla 983 · Mes gráfica 631 < tabla 983 · Rendimiento gráfica 269 < tabla 630.
- Rango: primera visita **1A** → 3M → recargar → **3M**; ficha 3M, comparador 6M, anual 5 años y comp
  3M tras recargar. Zoom funcionando (1M cambia el gráfico).
- «Quitar todas» → 61 filtros apagados, mensaje y hero 0,00 €; «Seleccionar todas» → 61/61.
- Móvil 390×844: `scrollWidth` 390 en las cinco pestañas (antes 7.041).

---

## V2.00 — 14 de diciembre de 2026

**Fiscalidad, cerrada.** Tres sesiones —S1 lectura, S2 decisiones manuales y S3 este cierre—
dejan la sección completa: de leer los datos a un **resumen anual orientativo** con su
exportación. El FIFO del motor sigue sin tocarse.

### S3 (este cierre)

- **Resumen anual** (sección arriba de la pestaña), con las **casillas orientativas**: ganancias
  y pérdidas (beneficio, pérdida, neto, bloqueada por 2 meses, compensable), dividendos e
  intereses brutos, total RCM, compensaciones aplicadas, **base del ahorro**, retenciones
  (total, **España vs extranjero** y por país) y las pérdidas pendientes con su caducidad.
- **Exportar resumen fiscal** → `GET /api/exportar-fiscal?anio=…&sep=;|,`: CSV con el resumen
  (una fila por concepto: ejercicio, concepto, importe, caduca, nota), con `;` y coma decimal
  para Excel o `,` y punto para el CSV estándar, **UTF-8 con BOM** (como el de V1.36), más
  la fila de aviso.
- **Nota**: «Esto es orientativo. No es una declaración oficial…», sin número de casilla
  (cambian cada año).
- `/api/fiscal` añade `resumen` por año (lo que se ve en pantalla y lo que se exporta).

### Lo que ya venía de S1 y S2

- **S1**: pestaña Fiscalidad con GPP FIFO por año, RCM bruto y retenciones por año, arrastre de
  pérdidas (25 % del RCM, 4 años) y retenciones por país con el origen del dato.
- **S2**: bloque `fiscal` en `cartera.json` (compensaciones manuales, país y «cotizado» por
  producto, país de retención por movimiento), `POST /api/fiscal` con validación en servidor y
  el aviso de la **regla de 2 meses** (sin tocar el FIFO).

### Verificación

- **345 tests** · `node --check` OK · 0 errores de consola.
- 2026: GPP 78,70 € · RCM 1.039,68 € · retenciones 190,49 € (España 3,05 · extranjero 187,44) ·
  base 1.118,38 €. 2025: GPP compensable −90,85 € (la pérdida de 0,13 € bloqueada) · RCM
  455,79 € · retenciones 76,74 € (España 2,83 · extranjero 57,45 · otras 16,46) · base 364,94 €.
- CSV descargado desde la UI en los dos separadores; BOM comprobado.

---

## V1.39 — 14 de diciembre de 2026

**Fiscalidad · sesión 2 de 3 (decisiones manuales).** El bloque `fiscal` de `cartera.json`,
los ajustes que el usuario manda y que sobreviven a los recálculos. Sigue **sin tocar el
FIFO** del motor: la regla de los 2 meses solo avisa.

- **Bloque `fiscal`** en `cartera.json`: `compensaciones` (a mano), `paises` (país por
  producto), `cotizado` (por producto) y `retencionPais` (país por movimiento). Se guarda
  desde la UI; la web y el CSV lo leen de ahí.
- **`/api/fiscal`**: GET devuelve la fiscalidad con las decisiones aplicadas; POST guarda el
  bloque y lo **valida** (años con datos, origen antes que destino y a 4 años como mucho,
  importe > 0, país de dos letras, producto/movimiento que exista). No recalcula: la
  fiscalidad no cambia nada del panel.
- **Compensaciones manuales**: elegir año de origen, año de destino e importe. Se aplican
  **antes** que el arrastre automático (que usa el 25 % del RCM y los 4 años). Límites
  comprobados: 25 % de los rendimientos del año de destino y la pérdida pendiente del año
  de origen.
- **País de retención**: en la ficha del producto y en la tabla de ajustes (fiscalidad); y
  en el movimiento. La columna **origen del dato** pasa a ser **movimiento · producto ·
  sugerido** (ISIN/ticker o el bróker de la cuenta). Retenciones por país calculadas desde
  los movimientos.
- **Cotizado** (casilla en la ficha y en ajustes): si cotiza, regla de **2 meses**; si no,
  **1 año**; cripto y materias primas, **no hay regla**.
- **Regla de 2 meses (aviso)**: las ventas con pérdida con recompra del mismo producto
  dentro del plazo salen marcadas como **bloqueadas** con la recompra (unidades y fecha) y
  no se compensan; el FIFO y el resultado de la venta no se tocan.
- `irpf.py` (el CSV de la renta) lee ahora el país del bloque fiscal.

### Verificación

- **342 tests** (nuevo `tests/test_fiscal.py`, 10) · `node --check` OK · **0 errores de
  consola** en la pestaña.
- Producción (copia): 2025 con **1 pérdida bloqueada** (Amundi S&P 500 Swap, recompra del
  10-feb) → GPP compensable −90,85 € (la pérdida de 90,98 menos 0,13 bloqueada).
- Compensación a mano probada en una copia con pérdida pendiente: 30 € de 2025 en 2026
  rechazada («el máximo es 19,58 €»); 10 € → 2026 compensa 19,58 € (10 a mano + 9,58
  automática contra el GPP) y la pérdida queda a cero.
- País COSTCO → GB: sus 15,80 € de retención pasan a **GB · producto**. Tesla marcado
  «no cotizado»: su venta de −119,33 € pasa a bloqueada (recompra a 6 meses, plazo de 1 año).
- El bloque queda en `cartera.json`:
  `{"compensaciones":[{"ejercicio":2026,"origen":2025,"importe":10.0}],"paises":{},
  "cotizado":{},"retencionPais":{}}`.

---

## V1.38 — 14 de diciembre de 2026

**Fiscalidad · sesión 1 de 3 (lectura).** Pestaña nueva, entre Rendimiento y Cuentas, que
explica lo fiscal del año sin tocar el modelo de datos ni el motor: todo sale de lo que ya
tiene el panel.

- **Selector de año** (2026, 2025, 2020 — los que tienen algo), por defecto el actual.
- **Ganancias y pérdidas patrimoniales del año**: las ventas con el coste **FIFO** de
  `ventas[]` (fecha, producto, unidades, cobrado, coste, resultado) y su total.
- **Rendimientos del capital mobiliario**: dividendos y **intereses brutos** por año
  (`rentas.eur.*.porAnio`), total y retenciones del año.
- **Resumen**: GPP, RCM, retenciones y **base del ahorro** tras compensar.
- **Compensación de pérdidas con la regla del IRPF**: la pérdida del año contra el **25 % del
  RCM** de ese año y, lo que sobre, contra los GPP positivos de los **4 años** siguientes (del
  más antiguo al más nuevo) y el 25 % de su RCM; caduca a los 4 años. Tabla año a año con GPP,
  RCM, límite del 25 %, compensado, pérdida nueva y pendiente.
- **Pérdidas pendientes**: años anteriores que quedan por compensar (con la fecha en que
  caducan).
- **Retenciones**: por tipo (acumulado: dividendos, intereses, otras, sueltas) y **por país**,
  deducido del ISIN/ticker o del bróker, con la columna **origen del dato** («sugerido»).

Sin decisiones manuales, sin aviso de regla de 2 meses y sin casillas: eso va en S2 y S3.

### Verificación

- **332 tests** · `node --check` OK · **0 errores de consola** en la pestaña.
- Datos reales: **2026** → GPP +78,70 €, RCM 1.039,68 € (424,63 + 615,05), retenciones 190,49 €,
  base 1.118,38 €. **2025** → GPP −90,98 €, RCM 455,79 €, retenciones 76,74 €; la pérdida se
  compensa ese mismo año contra el 25 % del RCM (límite 113,95 €, compensado 90,98 €) → base
  364,81 €. **2020** → GPP +0,57 €. **Sin pérdidas pendientes** hoy.
- Retenciones por país (sugerido): DE 150,45 € · FR 47,83 € · US 46,61 € · ES 5,88 €; por tipo:
  intereses 151,31 € · dividendos 99,46 € · otras 13,74 € · sueltas 2,72 €.

---

## V1.37 — 14 de diciembre de 2026

Dos arreglos pequeños de la lista de pendientes; el resto se comprobó y no había que tocar
nada.

- **«¿?» en la columna Producto**: un movimiento sin producto (interés, transferencia, retirada)
  muestra **«—»** en vez de «¿?». Era `nombre(p)` devolviendo «¿?» cuando no había producto.
- **`tipo_cambio` en el CSV**: de 6 decimales a **4** (`0,9707`, no `0,970724`).

### Comprobado, sin cambios

- **Marcadores de venta y dividendo**: ya estaban. El motor emite `p["eventos"]` para **compra,
  venta y dividendo** (208 / 86 / 14 en los datos reales) y la gráfica pinta triángulo hacia
  arriba (compra), triángulo hacia abajo (venta) y rombo (dividendo). Verificado en la página
  contando las formas del SVG (p. ej. Tesla 3 compras + 1 venta; ACCOR 2 + 2 dividendos;
  Costco 1 + 5 dividendos).
- **ISIN del Amundi S&P 500 MyInvestor**: ya estaba guardado, **LU0996177720** (Amundi S&P 500
  Screened INDEX IE Acc, confirmado con la ficha del fondo y Morningstar). No hay que añadirlo.
- **`revolut_fondo_monetario_2`** no es el duplicado: es el **producto de efectivo** de la cuenta
  (754 movimientos → 2.081,38 USD; su serie automática coincide al céntimo). El duplicado es el
  **producto de fondo** `revolut_fondo_monetario`, con 358 valores manuales idénticos a la serie
  del efectivo. Se propone borrar ese (desde la UI).
- **3,81 USD de FREEDOM DOLAR**: sigue. El libro da 77,38 USD al 08/12 y el bróker 81,19.

### Verificación

- **332 tests** verdes (nuevo: tipo de cambio con 4 decimales) · `node --check` OK ·
  **0 errores de consola** · la tabla de movimientos ya no muestra ningún «¿?» (contado: 0).

---

## V1.36 — 14 de diciembre de 2026

**Exportación CSV para la declaración de la renta.** Un botón en Mis datos → Movimientos que
descarga los movimientos con todo lo que hace falta para el IRPF.

- **`/api/exportar-csv`** con filtros: **ejercicio** (un año natural, o todos), **propietario**,
  **cuenta** y **producto**. Una fila por movimiento.
- **Columnas**: fecha, tipo, producto, id_producto, identificador (ISIN o ticker), cuenta,
  contrapartida, broker, propietario, unidades, importe_bruto, impuesto, comision, total_neto,
  coste_fifo, resultado (de las ventas), moneda, importe_original, tipo_cambio,
  pais_retencion, pais_retencion_origen y nota.
- **`;` con coma decimal y BOM** (Excel en español) por defecto, y un **interruptor** para el
  **CSV estándar** (`,`, punto decimal, fechas ISO) que abre bien en pandas o Google Sheets.
- **Ventas**: el coste FIFO y el resultado salen ahora en el CSV. Para poder casarlos, las
  `ventas` del motor llevan el **id del movimiento** (y, si es un cálculo viejo sin id, se
  emparejan por fecha y unidades).
- **País**: campos nuevos **`pais`** en el producto (formulario de producto) y
  **`paisRetencion`** en el movimiento (formulario de movimiento). La columna `pais_retencion`
  toma el del movimiento, si no el del producto y, si no hay, el que se deduce del ISIN o del
  ticker — y `pais_retencion_origen` dice cuál de los tres es (`movimiento` / `producto` /
  `sugerido`), o queda vacío si no se sabe. Solo se rellena si hubo retención.

### Verificación

- **331 tests** verdes (nuevos tests de la exportación: cabecera, separador, BOM, ejercicio,
  propietario, cuenta, producto, coste FIFO, país, escapado de la nota y endpoint) ·
  `node --check` OK · **0 errores de consola**.
- Desde la UI (Playwright): ejercicio 2025 → **899 filas**; todos → **1328**; David → 1273;
  Trade Republic → 57. Fechas `02/01/2025` y neto `55,90` con `;`; con `,`, `2025-01-02` y
  `55.90`.
- País: ACCOR con `pais = FR` → `FR/producto`; una retención de Vylor marcada `US` →
  `US/movimiento`; el resto, `sugerido` (US / FR / DE / ES).

---

## V1.35 — 14 de diciembre de 2026

**«Ocultar importes» ya oculta TODO, también la pestaña Cuentas.** El HTML exportado con esa
opción enseñaba las cifras de Cuentas: efectivo, inversión, totales por broker, saldos de las
cuentas y el valor de los productos. Era un fallo de seguridad: quien compartiera el HTML
creyendo que no se ven los importes, los veía.

### Las dos mitades del fallo

1. **La presentación**: desde V1.28 la pestaña Cuentas usa sus propios formateadores
   (`enEur`, `enNativa`, `enSuMoneda`) y la tabla de cuentas de Patrimonio uno propio (`nato`),
   que escribían el número sin pasar por el «•••» de `G`. Ahora `G` expone `oculto()` y los
   cuatro lo respetan.
2. **Los datos**: `CAMPOS_DINERO` —la lista de campos que se multiplican por un factor al azar
   antes de meterlos en la página— no tenía `saldo` ni `saldoEur`, así que las cuentas iban con
   su cifra real en el `window.DATOS`. Tampoco `dividendos`, `intereses` ni `impuestos` de
   `total`, los totales de `rentas`, ni `unidades`, `cobrado`, `coste`, `resultado`,
   `impuestosPagados`, `comisiones`, `nav`, `valorNat`, `precioActual`, `precioRef` y `btcRef`.
   Todo eso se anonimiza ya.

### Verificación

- **319 tests** verdes · `node --check` OK.
- HTML **normal**: importes visibles en las seis pestañas (694 / 73 / 198 / 210 / 217 / 5).
- HTML **con «ocultar importes»**: **0 importes visibles** en las seis pestañas; «•••» en su
  lugar (707 / 93 / 179 / 211 / 218 / 6) y las proporciones (los `%`) siguen a la vista, como
  estaba previsto.
- En los datos: `saldo` de Trade Republic pasa de 24.892,86 (normal) a 57.185,39 (oculto, ×k);
  el patrimonio, de 74.348,75 a 170.798,47; los dividendos, de 595,35 a 1.367,67. Los importes
  reales **no aparecen** en el HTML oculto.
- 0 errores de consola de la app (los del exportado son el `fetch` a `api/me`, que no existe en
  un `file://`, y el precio en vivo de CoinGecko, que es externo).

---

## V1.34 — 13 de diciembre de 2026

**La comparación con los índices ya depende del periodo.** Las cuatro cifras eran siempre las
mismas porque usaban el último punto de la serie completa: el selector solo recortaba la línea
del gráfico.

- **Siembra del periodo**: para el rango elegido se toma el **capital al cierre del día anterior**
  (`V0`) y se simula el índice con él más **las aportaciones del periodo** en sus fechas. Es la
  pregunta útil: *«si al empezar el periodo lo hubiera pasado todo al índice y siguiera con las
  mismas aportaciones, ¿cuánto tendría hoy?»*.
- **Las cifras que cambian**: «Con el X tendrías», «Has puesto de tu bolsillo» (neto del periodo)
  y el veredicto. **«Tú tienes hoy» no cambia** —es el valor de hoy— y ahora lo dice debajo:
  «valor actual de tu cartera (no depende del periodo)»; las otras dos llevan «en el periodo
  elegido».
- **«Todo» sigue dando exactamente lo de antes**: con todo el historial `V0 = 0` y se usan los
  valores del propio motor (su simulación va con flujos sin redondear). Comprobado A/B contra el
  código anterior: mismo importe **y mismo porcentaje**.
- **Gráfico**: la línea «Con el X» es la serie sembrada del periodo, la misma que la tarjeta.
- **Sin datos suficientes**: si el rango pedido es más largo que el historial, se usa lo que hay y
  se avisa («3A es más largo que tu historial: solo hay datos desde …»); si no hay precios de esa
  referencia para el periodo, «—» y «Sin datos para este periodo».
- **Periodo por defecto: 1A solo en esta tarjeta** (`rangoCompara`). El zoom de Patrimonio
  (`#segRango`) y el resto de la app siguen en «Todo».

### Arreglo de paso

`comparacionFiltrada` reconstruía las referencias **sin `piezas`** (los precios de cada ETF), así
que con un filtro de propietario la comparación por periodo no podía simularse y salía «—».
Ahora las referencias filtradas llevan sus piezas.

### Verificación

- **319 tests** verdes · `node --check` OK · **0 errores de consola**.
- **1A** (por defecto): 74.392,47 € / 83.224,08 € / 10.039,10 € / +8.831,61 € (+11,9 %).
- **6M**: 78.899,45 € / 1.925,10 € / +4.506,98 €. **1M**: 75.600,01 € / 509,44 € / +1.207,54 €.
- **Todo**: 74.392,47 € / 83.350,51 € / 66.983,37 € / +8.958,04 € (+12,0 %) = idéntico al código
  anterior (A/B con `git stash`).
- **Índices** (1A): S&P 500 82.990,30 € · 60/40 79.372,95 € · Sin riesgo 75.117,17 €.
- **Propietario**: Gina 5.327,22 € + David 77.896,86 € = **83.224,08 €** = Total.
- **Moneda**: en $ 80.181,58 / 89.700,45 / 11.666,77 / +11,9 %.
- **Historial corto** (copia recortada a jun-2025): con 3A sale la nota del recorte.

---

## V1.33 — 11 de diciembre de 2026

**La pestaña Cuentas ya no pierde dinero de las cuentas con más de un producto de efectivo.**
El patrimonio decía 74.510,50 € y la tabla de Cuentas sumaba 1.829,82 € menos.

- **La causa**: `efectivoDeCuenta` buscaba la entrada de `otrosActivos` por `id`
  (`x.id || x.cuenta`), pero en `otrosActivos` el `id` puede ser el del **producto**
  (`revolut_fondo_monetario_2`) y la cuenta es la del campo `cuenta`
  (`revolut_fondo_monetario_dolar`). Esa entrada no casaba con ninguna cuenta y su dinero se
  caía de la tabla **por los dos lados**: no entraba como efectivo de la cuenta (no la
  encontraba) ni como producto (los de tipo `efectivo` se saltan a propósito).
- **El fix**: casar por **cuenta** y **sumar todas** sus entradas (una cuenta puede tener varios
  productos de efectivo).
- **Ninguna entrada se queda fuera**: las de `otrosActivos` cuya cuenta no existe van al grupo
  **«Sin cuenta»**, así que el pie cuadra con el patrimonio **por construcción**.
- El motor no se toca: el patrimonio ya las contaba bien.

### Verificación

- **319 tests** verdes · `node --check` OK · **0 errores de consola**.
- **Hero = pie de Cuentas**: 74.336,37 € = 74.336,37 € (antes faltaban 1.829,82 €).
- `REVOLUT FONDO MONETARIO DÓLAR` (cuenta, USD) aparece con **2.081,38 USD** y su efectivo
  entra en el grupo de Revolut (1.828,68 €).
- Con un producto de efectivo de prueba y cuenta inexistente: grupo **«Sin cuenta» 500,00 €**
  y **pie = hero** (74.836,37 = 74.836,37).
- Filtro **USD**: el pie va en USD y no queda ningún «€».

### Nota

El otro problema de la sesión (**FREEDOM DOLAR en 83,19 USD** tras el cambio de divisa) **no era
código**: la anotación manual del 10/12 es del **mismo día** del cambio y el motor respeta el
saldo anotado a mano («el saldo real del banco manda»). Se corrige desde la UI editando esa
anotación a 0,00 USD o borrándola.

---

## V1.32 — 10 de diciembre de 2026

**El saldo de una cuenta es el mismo en todas las vistas.** FREEDOM DOLAR mostraba **83,19 USD**
en Mis datos y en su ficha, pero **89,51 USD** en la pestaña Cuentas.

- **La causa**: la fila de la cuenta pasaba `c.saldo` —que ya viene en su moneda— por
  `enNativa()`, que convierte de euros a dólares. Resultado: **83,19 × 1,075963 = 89,51**.
  Lo introduje en V1.28 al cambiar `G.fmtEur` por `enNativa` para arreglar el símbolo: con las
  cuentas en dólares a cero no se notó (0 × 1,076 = 0).
- **El fix**: `enSuMoneda(v, mon)`, que escribe el valor **tal cual** con su moneda, y la fila
  de la cuenta lo usa. `enNativa` se queda para los **productos**, cuyo valor sí llega en euros
  y hay que convertir.
- **Sin tocar** el motor, los totales, `saldoEur` ni los datos: no hay migración.

### Verificación

- **319 tests** verdes · `node --check` OK · **0 errores de consola**.
- **FREEDOM DOLAR**: 83,19 USD en las tres vistas (Mis datos → Cuentas, pestaña Cuentas y ficha,
  «anotado el 10/12/2026»).
- **FREEDOM EURO**: 48,50 € en las tres.
- **REVOLUT_DOLARES**: 0,00 USD · **REVOLUT_USD**: sin saldo (no tiene valoración).
- **Freedom**: efectivo 125,82 € · inversión 8.833,09 € · **total 8.958,91 €**.
- **Pie de la tabla = patrimonio** (72.621,23 €, el mismo que el hero).
- Las 17 cuentas revisadas una a una en la pestaña: cada una en su moneda.

---

## V1.31 — 10 de diciembre de 2026

**La moneda de una cuenta o producto sale de él, no de un euro escrito a mano.** Al anotar el
saldo de una cuenta en dólares (FREEDOM DOLAR) el campo decía «€», y en «Saldos y valores» su
valor se veía como «77,38 €». El dato era correcto —dólares nativos, 77,38 USD— pero la
presentación decía otra cosa.

- **`sufijoMoneda(p)` y `valorConMoneda(v, p)`**: la moneda del producto (que para una cuenta de
  efectivo es la de la cuenta). Nada de modelo, ni migración, ni cálculo.
- **`formValor`** (modal «Anotar saldo»): el campo y el «aportado» llevan el sufijo de la
  moneda. `0,00 $` en FREEDOM DOLAR, `0,00 €` en REVOLUT_EUROS.
- **`vistaSaldos`** (Saldos y valores): el valor y el «aportado» se escriben con la moneda en
  claro y **dos decimales**: `77,38 USD`, `-0,00 €`.
- **`todosValores`** («Anotar todos de una vez»): el sufijo de cada campo y el texto
  «Último: …» con su moneda.
- El `eur()` genérico **no se toca**: sigue siendo el formateador de referencia en euros.

### Verificación

- **319 tests** verdes · `node --check` OK · **0 errores de consola**.
- FREEDOM DOLAR (USD): modal **`$`** · Saldos y valores **`77,38 USD`** · Anotar todos **`$`** con
  «Último: 77,38 USD».
- REVOLUT_EUROS (EUR), regresión: modal **`€`** · Saldos y valores **`-0,00 €`** · Anotar todos
  **`€`**.
- La **ficha** de FREEDOM DOLAR sigue en USD (`Saldo: 77,38 USD`): no se ha tocado.

### Nota

El desvío de 3,81 USD de esa cuenta **no es de cálculo ni de moneda**: el libro cuadra con la
última valoración automática y la diferencia está en los datos (el dividendo de Costco del
07/12 o el cambio de divisa del 03/12). Se corrige con el extracto del bróker, en la UI.

---

## V1.30 — 8 de diciembre de 2026

**Los totales de la pestaña Cuentas van en la moneda del filtro.** En V1.28 se dejaron siempre
en euros para poder sumar monedas distintas, pero al filtrar por **USD** las filas salían en
dólares y el resumen en euros: parecía un error de símbolo o que el filtro no se respetaba.

- **Filtro Global → EUR** (hay que sumar monedas distintas). **EUR → EUR. USD → USD.**
- Se aplica a **todo lo que suma**: la tabla resumen por broker (Efectivo, Inversión, Total),
  la **cabecera del grupo** («Revolut · 3 cuentas → 12.429,87 USD»), el **subtotal de
  inversión** («Inversión · 8 productos → 12.429,87 USD») y el **pie** de la tabla.
- Con el filtro USD **no queda ni un «€»** en el resumen ni en los subtotales.
- Las **filas individuales** de cuentas y productos siguen en su moneda nativa (no se tocan).
- La nota al pie dice en qué moneda van los totales y por qué con «Global» es en euros.

### Verificación

- **319 tests** verdes · `node --check` OK · **0 errores de consola**.
- **Global**: pie 27.912,24 € / 45.329,23 € / 73.241,47 € — todo en € (21 símbolos, 0 USD).
- **EUR**: pie 27.841,55 € / 27.019,18 € / 54.860,73 € — todo en €.
- **USD**: pie **76,81 USD / 19.895,74 USD / 19.972,55 USD**; cabecera «Revolut · 3 cuentas →
  **12.429,87 USD**»; subtotal «Inversión · 8 productos → **12.429,87 USD**»; **0 «€»** en el
  resumen y en el detalle.

---

## V1.29 — 8 de diciembre de 2026

**Los movimientos se anotan con el importe bruto**, como viene en el extracto del bróker, y la
app calcula el neto. Antes había que restar comisiones e impuestos de cabeza.

### Formulario

- **«Importe total (bruto)»** más **Impuesto** y **Comisión** por separado. El impuesto ya se
  pide también en compras y ventas (una compra puede llevar sellos o Tobin; una venta,
  retención).
- **Cálculo a la vista** mientras escribes, con el signo de cada tipo:
  `100 € + 5 € comisión + 1 € impuesto = **106 €** neto` (compra) ·
  `100 € − 5 € comisión − 1 € impuesto = **94 €** neto` (venta, dividendo, interés).
- **Se sigue guardando el NETO** en `importe`, que es lo que mueve el saldo de la cuenta, y
  `impuestos` y `comision` aparte. **El motor no cambia**: sigue calculando con el neto.
- **Al editar**, el campo muestra el **bruto** deducido del neto guardado (y de las
  comisiones/impuestos), así que abrir y guardar no altera nada.
- El «precio por unidad» del pie usa el neto, como antes.

### Tabla de movimientos

- Columnas nuevas: **Importe (bruto) | Impuesto | Comisión | Total (neto)**. La antigua
  «Importe original» pasa a llamarse **«Original (neto)»**.
- Los movimientos viejos se ven bien: el bruto se deduce del neto guardado. En los que no
  tienen bruto (depósito, retirada, transferencia, cambio de divisa, comisión, impuesto,
  traspaso) se enseña «—».

### Verificación

- **319 tests** verdes · `node --check` OK · **0 errores de consola**.
- Compra 100 + 5 + 1 → guardado **106** · Venta 100 − 5 − 1 → **94** · Dividendo 10 − 2 → **8**
  · Interés 10 − 2 → **8**.
- **1329 filas** de la tabla revisadas: **0 descuadres** entre bruto, impuesto, comisión y neto.
  629 sin bruto, todas de tipos que no lo tienen.

---

## V1.28 — 7 de diciembre de 2026

**La pestaña Cuentas enseña cada cosa en su moneda.** Antes todas las cuentas salían en euros y
el interruptor €/$ solo cambiaba el símbolo sin convertir nada.

- **Fuera el interruptor €/$ en esta pestaña** (oculto también su rótulo «Cantidades en»): cada
  cuenta tiene su moneda y no hay «vista en dólares» que elegir.
- **El filtro de moneda (Global / EUR / USD) se queda**: filtra **qué** se enseña, no cómo.
- **Cada cuenta, en su moneda nativa**: `2000,00 €` o `76,50 USD`. Sale de `D.cuentas[].saldo`,
  que ya viene en la divisa de la cuenta.
- **Cada producto, en la suya**: `2740,89 USD` o `2153,06 €`. Se convierte con el **tipo de
  cambio del día** (`D.fxSerie`), no con `fxEn()` —que devuelve 1 cuando la vista está en
  euros— porque aquí hace falta el cambio de verdad.
- **Los totales, siempre en EUR**: el resumen por broker, el subtotal de inversión de cada
  entidad y el pie. Hay que sumar cuentas de monedas distintas, y el total sigue cuadrando con
  el patrimonio. Un broker puede mezclar: Freedom tiene COSTCO en USD y AIRBUS en EUR, y cada
  fila va en la suya.
- El filtro de propietario sigue igual (exacto, «compartido» no entra al elegir una persona).

### Verificación

- **319 tests** verdes · `node --check` OK · **0 errores de consola**.
- Interruptor €/$ oculto en Cuentas y **visible** en el resto de pestañas; filtro de moneda
  visible.
- `REVOLUT_DOLARES` → **0,00 USD** · `REVOLUT_EUR` → **2000,00 €** · Microsoft → **2740,89 USD**
  (= 2.524,09 € × 1,085894) · Amundi IBEX35 → **2153,06 €**.
- Subtotal de inversión del grupo: **en EUR**. Pie de la tabla = patrimonio del hero.
- Filtro **EUR**: 5 entidades, 54.920,65 €. Filtro **USD**: Revolut y Freedom, 18.683,07 €.
  **David 68.735,62 + Gina 4.868,10 = 73.603,72 €** = el total.

---

## V1.27 — 5 de diciembre de 2026

**La pestaña Cuentas enseña también la inversión de cada entidad.** Al elegir un broker ya no
se ven solo sus cuentas de efectivo: debajo aparecen sus productos, con su valor y su peso.

- Cabecera del grupo con el total de la entidad, sus cuentas y una fila
  **«Inversión · N productos»** con el subtotal.
- Cada producto: **nombre · tipo · valor · % de la entidad**, ordenados de mayor a menor.
- **«Abrir ficha»** en cada producto lleva a su ficha en Productos.
- **Nota en la cabecera**: *«lo que suma es lo asignado a cada cuenta: si un producto está en
  otra cuenta, no aparece aquí»*. Es la explicación exacta de lo que pasó con Trade Republic:
  el VINCI de Gina y el Bitcoin de David están en Revolut, así que **no** suman en TR.
- Los productos **sin entidad** siguen yendo a su grupo «Sin cuenta», para que la suma de todas
  las entidades siga cuadrando con el patrimonio.

### Verificación

- **319 tests** verdes · `node --check` OK · **0 errores de consola**.
- Con las dos posiciones nuevas **añadidas en la copia local** (VINCI TR 3,78 u / Bitcoin TR
  0,0055 BTC): Trade Republic pasa a **6 productos**, subtotal **5.136,48 €** y total de la
  entidad 31.336,07 €. El VINCI de Gina y el Bitcoin de Revolut **no aparecen** en TR.
- Clic en un producto → pestaña Productos con su ficha abierta.
- **Total de todas las entidades = patrimonio del hero** (73.601,48 € en la copia de prueba).

### Nota

El efectivo de una entidad se calcula con sus movimientos: añadir una compra antigua **baja el
efectivo** de la cuenta por ese importe (el total de la entidad no cambia, el dinero pasa de
efectivo a inversión). Si el saldo ya estaba cuadrado con el banco, hay que **volver a anotarlo**
después.

---

## V1.26 — 5 de diciembre de 2026

**Que las cifras se expliquen.** Desglose de la plusvalía materializada, rentabilidad del
periodo medida como toca, y la gráfica del producto con más control y los mandos al lado.

### Desglose de la «plusvalía ya materializada»

- Botón **«ver desglose»** junto a la cifra: las **ventas una a una** (fecha, unidades,
  cobrado, **coste FIFO** y resultado), más dividendos, intereses e impuestos.
- **Las comisiones se enseñan pero no suman**: ya van dentro del importe de cada compra y
  venta, así que restarlas otra vez rompería la identidad con la cifra. La nota del modal lo
  dice.
- El motor guarda ahora el detalle (`p["ventas"]`) y las comisiones (`p["comisiones"]`).
- Tesla: una venta del 21-jul-2025, cobrado 294,15 €, coste FIFO 413,48 € →
  **−119,33 € = el total** ✓.

### Periodo: la rentabilidad, medida bien

- Se acabó el «97,13 %» de 2025: ahora se muestra el **TWR de la ventana** (el índice de la
  cartera), que es **−2,53 %**, la misma cifra que «Rendimiento → año natural».
- La tarjeta «Lo puso el mercado» sigue dando la **ganancia en euros** (3.318,97 €), sin
  porcentaje.
- Con filtros puestos se avisa de que el índice es el de la cartera completa.
- La cifra anterior (`mercado / inicio`) dividía lo ganado por el capital **del 1 de enero**,
  no por el que estuvo trabajando: con 56.557 € aportados en el año daba un disparate.

### Nota en Rendimiento

Explica qué es el TWR y que en Periodo se ve la misma cifra, con la ganancia absoluta aparte.

### La gráfica del producto

- **Los selectores (ventanas y «Mi posición / VL») están ahora encima del gráfico**, no en la
  cabecera del producto: al cambiarlos se ve el efecto sin bajar la vista.
- **Nuevas ventanas 2A, 3A y 5A**, y **«Rango»** con dos fechas (desde/hasta).
- El rango a medida **recorta la serie que ya hay**: no inventa puntos. Un rango con fin de
  semana enseña solo los días con dato (el eje saltó el 4-nov, que no tiene precio).
- **Tooltip en cada ventana** con su fecha de partida y el valor de ese día:
  «1A: desde el 5 dic 2025, 547,78 €». Es lo que explica que 1A baje mientras 6M sube: cada
  ventana compara con un día distinto.

### Verificación

- **319 tests** verdes · `node --check` OK · **0 errores de consola** · las 8 pestañas pintan
  sus gráficas.
- Desglose de Tesla = **−119,33 €** (venta 21-jul-2025: 294,15 − 413,48).
- Periodo 2025: TWR **−2,53 %** (en la copia local −2,75 %, y `rentabilidadAnual` coincide
  exactamente con el TWR en los dos conjuntos).
- 2A/3A/5A pintan; el eje se adapta (de «dic 21» a «dic 26» en 5A).
- Rango 1–8 nov 2026: eje 1, 2, 3, 5, 6, 7, 8 (sin el 4, que no tiene dato).

---

## V1.25 — 4 de diciembre de 2026

**Pestaña «Cuentas»: cuánto tienes en cada broker, de un vistazo.**

Nueva pestaña principal entre Rendimiento y Mis datos. Arriba, el reparto por entidad;
debajo, las cuentas agrupadas.

### Resumen por broker

| Entidad | Efectivo | Inversión | Total | Cuentas |
|---|---|---|---|---|
| Trade Republic | 26.886,09 € | 4.471,93 € | **31.358,02 €** | 1 |
| Revolut | 0,00 € | 21.219,30 € | **21.219,30 €** | 7 |
| … | | | | |

- Ordenado por total, con la fila de **Total** al pie.
- **El efectivo sale de `D.otrosActivos`** (el motor lo separa de `D.productos`) y la
  **inversión** de `D.productos`, agrupada por la `entidad` que el producto hereda de su
  cuenta. **El vínculo producto → broker es por la cuenta.**
- Los productos **sin cuenta** van a su propio grupo, para que no se pierda nada.
- **Cuadre verificado**: efectivo (28.259,89) + inversión (45.207,33) = **73.467,22 €**, que es
  exactamente el patrimonio del hero.

### Cuentas agrupadas

- Una **cabecera por entidad** con su número de cuentas y su total, y debajo sus cuentas con
  **Nombre · Tipo · Moneda · Saldo · Propietario · Abrir ficha**.
- **Clic en una entidad** (en el resumen o en la cabecera) → se queda solo con ese broker;
  segundo clic, o «Ver todas», lo quita.
- **«Abrir ficha»** → `irA("datos")` + `Editor.verCuenta(id)`: la misma ficha de
  Mis datos → Cuentas, sin duplicar código.
- **Filtros de propietario y moneda** con el mismo criterio que el resto de la app
  (`cuentasFiltradas()`: exactos, «compartido» no entra al filtrar por una persona). La nota
  al pie lo dice.

### Verificación

- **319 tests** verdes · `node --check` OK · **0 errores de consola**.
- **El total cuadra al céntimo con el patrimonio** (73.467,22 = 73.467,22).
- Clic en el resumen → 1 grupo y 1 fila; segundo clic → 6 grupos; clic en la cabecera de
  Revolut → 7 filas.
- «Abrir ficha» de TRADE REPUBLIC → pestaña Mis datos con `h2` TRADE REPUBLIC.
- **David** 68.605,09 + **Gina** 4.862,14 = 73.467,23 (un céntimo de redondeo). **USD**:
  18.329,08 (solo las cuentas y productos en dólares, con el efectivo negativo de FREEDOM
  DOLAR).

---

## V1.24 — 4 de diciembre de 2026

**La columna «Saldo» llega también a Mis datos → Movimientos**, pero solo cuando tiene
sentido: con **una cuenta** elegida en el filtro. Ahí hay una moneda y un saldo; con «todas las
cuentas» se mezclarían monedas y la columna se oculta.

### Regla

- **Filtro con una cuenta** → columna «Saldo» al final (justo antes de los botones).
- **Filtro en «todas las cuentas»** → la columna **no aparece** y la tabla queda como estaba.
- **Cambio en tiempo real**: al elegir una cuenta la columna sale, al volver a «todas»
  desaparece. Sin recargar (el `onchange` del filtro ya repintaba).

### El cálculo

El mismo de la ficha de cuenta, ahora en un único sitio (`saldosDeCuenta`) que usan las dos
vistas: **anclado a la valoración del día** y repartido hacia atrás, de modo que **el último
movimiento de cada día queda igual que el saldo de la cuenta ese día**.

**Decisión sobre el filtro de producto**: el saldo se calcula con **todos** los movimientos de
la cuenta, **no** solo con los del producto filtrado. El saldo es una propiedad de la cuenta,
no del producto: si se calculara con el subconjunto, arrancaría de cero en cada producto y
diría una cifra falsa. La nota al pie de la tabla lo explica.

### Verificación

- **319 tests** verdes · `node --check` OK · **0 errores de consola**.
- **TRADE REPUBLIC**: intereses 44,67 → **26.886,09 EUR** (01/12), 46,08 → **26.841,42**
  (01/11), dividendo 3,16 → 26.795,34 (15/10). **Idénticos a la ficha de la cuenta.**
- **REVOLUT_EUROS**: depósito 200 → **200**, compra 200 → **0** (en ese orden), retirada 1,53 →
  **0**, dividendo 1,53 → 1,53.
- **Filtro a «todas»** → la columna desaparece. **Otra cuenta** → sus valores.
  **Cuenta + producto** (TRADE + VINCI) → la columna sigue, con el saldo de la cuenta.
- **Producto sin movimientos en esa cuenta** → mensaje, sin errores.

---

## V1.23 — 4 de diciembre de 2026

**Las cuentas enseñan cómo queda el saldo después de cada movimiento**, para poder cuadrar
contra el extracto del banco sin hacer cuentas a mano.

### Columna «Saldo» en la ficha de cuenta

- Sitúa el saldo de la cuenta **después de cada movimiento**, a la derecha del «Dinero» que ya
  había.
- **Anclado a la valoración del día**: para cada día con movimientos, se parte del saldo de la
  serie (`fin − suma de los efectos del día`) y se reparte hacia atrás. Así **el último
  movimiento del día queda exactamente igual que el saldo de la tabla de arriba**, sin
  necesidad de saber con cuánto empezó la cuenta y sin pisar los saldos anotados a mano.
- Dentro de un día manda **el orden en que se anotaron** (el depósito antes de la compra que lo
  gasta). Invertirlo daba compras anteriores al dinero que las paga.
- Solo en la ficha de cuenta: en la lista general de Mis datos se mezclan monedas y un saldo
  por fila sería ambiguo.

### Bug de fondo que salió al hacerlo: el cambio de divisa no movía dinero

`EFECTO` (el mapa del editor que dice qué signo tiene cada tipo de movimiento) **no tenía
`cambio_divisa`**, así que un cambio de divisa salía como **«—»** en la columna «Dinero» de la
ficha —en las **dos** cuentas— y no movía el saldo de ninguna. Venía de V1.14: la lista de
movimientos nunca lo contó.

- Se añade `cambio_divisa: [-1, 1]` a `EFECTO`.
- Y `importeEn` aprende a elegir el importe correcto: **`importeSalida`** en la moneda que sale y
  **`importeEntrada`** en la que entra, sin convertir (convertir el de la otra cuenta daría una
  cifra que no se movió).

### Verificación

- **319 tests** verdes · `node --check` OK · **0 errores de consola**.
- Cuenta inventada para la prueba: **depósito 100 € → saldo 100** · **retirada 50 € → 50** ·
  **interés 10 € → 60** = la valoración de ese día.
- **FREEDOM EURO** (valoración 03/12 = 862,41): venta +403,66 → 463,66 · transferencia
  +104,63 → 568,29 · tres cambios de divisa +95 / +95 / +104,12 → **862,41** = la valoración.
  02/12: retirada −50 → 50 · intereses +10 → **60** = la valoración.
- **FREEDOM DOLAR** (valoración 03/12 = −313,17 USD): transferencia −113,17 → 0 · cambios
  −100 / −100 / −113,17 → **−313,17** = la valoración. El saldo negativo es real y coincide
  con el aviso de la cartera.
- **El último movimiento de cada día coincide con la valoración de ese día en los cuatro días
  comprobados.**

---

## V1.22 — 4 de diciembre de 2026

**Las dos tarjetas de Periodo llevan a su detalle.** «Lo pusiste tú» y «Lo que puso el
mercado» ya no son cifras opacas: al pulsarlas se abre el desglose.

### «Lo pusiste tú» → las aportaciones, una a una

Tabla con **fecha, producto, cuenta, propietario e importe**, y el total al pie, que sale
**exactamente** igual que la tarjeta:

- Productos: una fila por flujo real (`p.flujos`), con `importe = −v`.
- Cuentas de efectivo: una fila por salto de `serieAportado`, para que también aparezcan los
  ingresos en cuenta (la tarjeta los suma).
- Se ven los **negativos** (una venta resta): en la ventana de 7 días aparece `AIRBUS SE ·
  −403,66 €` y el total sigue cuadrando.

### «Lo puso el mercado» → quién puso qué

Tabla **producto | contribución € | % del total**, ordenada de mayor a menor, con el **% sobre
el total** de la revaloración («de cada 100 € de ganancia, cuánto pone cada uno»):

- El total del pie es **exactamente** el de la tarjeta.
- Si el total es 0, el % sale «—» (no se divide por cero).
- Los **porcentajes negativos son normales**: con un total de −1.601,97 €, el producto que más
  subió (+272,90 €) pesa un **−17,04 %**.

### Detalles

- Las tarjetas son ahora `<button>` con `cursor:pointer`, foco visible y `aria-label`.
- **Modal propio `#modalPeriodo`**, no el `#modal` de Mis datos: compartirlo era pedir un
  choque al cambiar de pestaña. Se cierra con la ✕, con un clic fuera o con Escape.
- **Se recalcula al pulsar**, con el rango y la lista de ese momento: sigue el **periodo**, el
  **propietario** y la **moneda** que estés mirando.
- **Sin datos** → «Sin datos en este periodo.», no una tabla vacía.

### Verificación

- **319 tests** verdes · `node --check` OK · **0 errores de consola**.
- Total período → tarjetas 426,39 / −1.601,97 y los modales dan **426,39** y **−1.601,97**.
- **David**: 172,62 / −1.449,22 → modales idénticos. **Gina**: 253,77 / −152,75 → idénticos.
- **Moneda en USD**: −400,16 / −1.057,30 → modal −1.057,30. **En EUR**: 826,55 / −544,67 →
  modal −544,67.
- **Ventana de 7 días**: aportaciones 6,82 € (3 filas) y mercado +269,93 € (con el total
  cuadrando).
- **Un solo día sin aportaciones**: «Sin datos en este periodo.»

---

## V1.21 — 4 de diciembre de 2026

**Las pastillas del hero llevan a algún sitio y los avisos dejan de ocupar el fondo.**

### Pastillas accionables

- **La del activo en vivo** y **la rotatoria** ahora son pulsables: al hacer clic se abre la
  **ficha de ese producto** (se va a Productos con él seleccionado), igual que si lo pulsaras
  en la lista. `cursor: pointer`, `aria-label` y `title` con el nombre.
- El `onclick` **se vuelve a asignar en cada repintado** (la rotatoria cambia cada 7 s y
  reescribe el HTML): si se asignara una sola vez, el clic dejaría de funcionar al primer
  cambio.
- Si el producto ya no está en la cartera, el clic **no hace nada** y el `title` lo dice.

### Los avisos, a una campana en el header

- **🔔 con contador** junto a «Actualizar precios» / «Tema» / «Modo vídeo». El número va en el
  color de aviso; sin avisos, la campana **se oculta**.
- **Panel plegable** debajo de la cabecera, **cerrado por defecto** (0 px de alto). Al pulsar
  la campana se abre con la lista completa, con las mismas tarjetas de siempre.
- **Persistente**: si lo dejas abierto y cambias de pestaña, sigue abierto. Es contexto, no un
  modal.
- **Accesible desde cualquier pestaña** (el bloque `#avisos` ya vivía fuera de los paneles: se
  ha movido entero, con su `pintaComun()` y su CSS, así que los avisos siguen siendo los
  mismos y desaparecen solos cuando se resuelven).
- El fondo de la vista queda limpio: solo el pie.

### De paso: la etiqueta del «vivo» mentía

La pastilla decía **«Bitcoin en vivo»** pero el activo con cotización en vivo es **PAX Gold**
(`D.vivo.productoId`). Ahora la etiqueta sale del producto real —«PAX Gold en vivo»— y el clic
abre **su** ficha, no la de otro.

### Verificación

- **319 tests** verdes · `node --check` OK · **0 errores de consola**.
- Clic en la pastilla del vivo → pestaña **Productos** con **PAX Gold** seleccionado.
- Clic en la rotatoria → ficha del producto que se estaba viendo (`PLAN2040 ING`); a los 7 s
  rota a `bitcoin` y el clic abre **ese**.
- Campana con **10**, panel **oculto (0 px)** al inicio; al pulsar, **527 px** con las 10
  tarjetas; se mantiene abierto al pasar a El mes y a Rendimiento; al cerrar, **0 px**.

---

## V1.20 — 3 de diciembre de 2026

**El MACD se explica solo: el histograma se documenta en el tooltip y los cruces de la señal
se marcan con una C o una V.**

- **C y V en el panel del MACD**: **C** (verde) cuando la línea MACD cruza **por encima** de
  la señal —el histograma pasa de ≤0 a >0, impulso alcista— y **V** (roja) cuando cruza **por
  debajo** —histograma de ≥0 a <0, impulso bajista—. Se dibujan en el punto del cruce, sobre
  la línea.
- **Se marcan todos los cruces** (sin filtro). En un año de un producto volátil salen ~36; si
  molestan, el filtro siguiente sería «solo cruces por encima de cero para C y por debajo
  para V», que descarta el ruido del mercado lateral.
- **Los cruces se calculan sobre la serie completa y se recortan a la ventana**, igual que el
  MACD: el mismo cruce no aparece ni desaparece según el zoom.
- **El tooltip explica el histograma**: «Histograma: MACD − Señal. Verde = impulso alcista,
  rojo = bajista.» Y avisa de lo importante: **«El MACD es rezagado: en un mercado lateral da
  señales falsas.»**

### Cómo se lee (para la ayuda)

- **Histograma = MACD − Señal.** Barras verdes: el MACD va por encima de la señal → impulso
  alcista. Rojas: por debajo → impulso bajista.
- **Barras que crecen** = aceleración del movimiento; **que se encogen** = frenazo, aunque el
  signo siga igual.
- **Cruzar el cero** (C o V) es un posible cambio de tendencia, no una orden: llega tarde por
  construcción y en un mercado lateral se cruza continuamente. Se combina con otras señales.

### Verificación

- **319 tests** verdes · `node --check` OK · 0 errores de consola.
- Navegador: 1A con **18 C y 18 V**, «Todo» con **29 C y 28 V**; zoom recorta; tooltip con la
  nota del histograma; **MACD del mismo día sigue siendo idéntico** entre ventana y serie
  completa.

---

## V1.19 — 3 de diciembre de 2026

**La gráfica de un producto se parece a la de Portfolio Performance, en versión Rumbo.**

### MACD (12, 26, 9) en un panel debajo del precio

- **`G.macd()`**: EMAs de 12 y 26, señal de 9 e histograma. Los primeros **26 puntos** son
  `null` (la EMA lenta no se ha asentado) y otros 9 para la señal: la gráfica lo pinta como
  **hueco**, no como 0.
- **Dos paneles en el mismo SVG**, compartiendo eje X: el dinero no se gasta en sincronizar
  dos elementos. El panel inferior tiene **su escala**, **línea de cero**, **histograma**
  (verde/rojo desde el cero) y las dos líneas (MACD y señal). Etiqueta
  **«MACD (12, 26, 9) · valor»** (o `· VL` con el interruptor).
- **Escala simétrica** alrededor de 0: con una escala normal el cero se pegaba al borde y el
  indicador se veía aplastado.
- **El MACD se calcula sobre la serie completa y luego se recorta** con el zoom. Si se
  calculara sobre la ventana, el MACD de un día cambiaría según la ventana que estés
  mirando. Verificado: MACD del mismo día en 1M y en Todo → **idéntico**.
- **Barras solo si caben** (`iw/n ≥ 1,2`): con «Todo» eran 6.909 barras de 0,17 px,
  invisibles y caras.
- **Crosshair y tooltip** recorren los dos paneles; el tooltip muestra MACD, señal e
  histograma de esa fecha.
- `cfg.indicador` es **opcional**: si no viene, `lineaConEventos` se comporta exactamente como
  antes y las otras ocho gráficas no se enteran.

### Marcadores de compras, ventas y dividendos

- **`motor.py` emite `p["eventos"]`** con `{fecha, tipo, importe}` de las compras, ventas y
  dividendos de cada producto (45 de 48 lo traen).
- En la gráfica: **triángulo verde hacia arriba** (compra), **triángulo rojo hacia abajo**
  (venta) y **rombo** (dividendo). Los círculos de aportaciones se mantienen como respaldo si
  el motor no trae eventos.
- **Tooltip** al pasar: fecha, valor y el movimiento — «Compra: 976,00 €», «Dividendo:
  13,34 €», «Venta: 403,66 €». Sin importes al lado: Rumbo es más compacto que PP.
- Con zoom, los marcadores **se recortan a la ventana** (1M muestra los del mes).

### De paso

- **Test del formato de versión**: exigía `Vx.yy` en dos comprobaciones y V1.18.1 las
  incumplía. Ahora admite un tercer número (`V1.19`, `V1.18.1`).

### Verificación

- **319 tests** verdes.
- Navegador: Airbus (compra + dividendo + venta) con **las tres formas**; tooltip en cada
  una; 1M deja solo el marcador del mes; **0 errores de consola**; las otras pestañas pintan
  sus gráficas igual (Patrimonio 5 SVG, El mes 6, Rendimiento 8).
- **`p["eventos"]`** en 45 de 48 productos, con ventas y dividendos reales.

### Pendiente

- **Líneas de trimestre** (T1 2026, T2 2026…): no entraron en esta sesión.

---

## V1.18.1 — 3 de diciembre de 2026

**No se podía guardar un cambio de divisa escrito con coma decimal.** El formulario mostraba
`113,17` y al guardar respondía «falta el importe que sale», aunque el campo estuviera lleno.

### Qué pasaba

El mapeo `importe → importeSalida` existía, pero convertía con `Number("113,17")`, que da
**`NaN`**; en JSON un `NaN` viaja como **`null`** y el servidor lo veía vacío. Quien escribía
`113.17` con punto no lo notaba; **quien escribía con coma —lo normal en la app— se quedaba
sin poder guardar**.

- Ahora hay un `aNumero()` que aguanta la coma española (y los miles: `1.234,56` → 1234.56).
  Se usa para `importeSalida`, `importeEntrada` **y `tipoCambio`**, que además se guardaba
  como texto (`'0,92'`) en vez de número.
- **`undefined` en el pie del formulario**: `AYUDA_IMPORTE` no tenía entrada para
  `cambio_divisa` y el `textContent` imprimía `undefined`. Ahora hay respaldo (`|| ""`) y un
  texto propio para el tipo: qué es un cambio de divisa y que manda el tipo que pongas tú.

### Verificación

- **319 tests** verdes · `node --check` OK.
- Navegador con **comas** (`113,17` y `0,92`): sin `undefined`, ayuda correcta, resumen
  `113,17 USD × 0.92 = 104,12 EUR`, guardado con `importeSalida: 113.17`,
  `importeEntrada: 104.12`, `tipoCambio: 0.92` (números) y **sin error**.

---

## V1.18 — 3 de diciembre de 2026

**Dos bugs del cambio de divisa, los dos con la misma raíz: la app se fiaba de lo que el
formulario mandara en vez de saber resolverlo.**

### Bug A — una transferencia entre monedas distintas perdía el tipo de cambio

Al mover dinero entre dos cuentas de **moneda diferente**, el formulario lo trataba como una
`transferencia` normal: **no ofrecía el tipo de cambio** y el servidor aplicaba el **oficial
del día** en silencio. El extracto del bróker nunca cuadraba.

- Ahora, si origen y destino están en **monedas distintas**, aparece el bloque del cambio
  (tipo, importe entrante y comisión) **también en una transferencia**, con una nota
  explicando qué se va a usar si se deja el tipo vacío.
- Al guardar, ese traspaso se guarda como **`cambio_divisa`**, que es lo que de verdad es,
  con los dos importes y **el tipo que puso el usuario**. Si se deja vacío, se usa el oficial.

### Bug B — `importeEntrada` era obligatorio y no había quién lo calculara

Con el tipo `cambio_divisa`, si el importe entrante llegaba vacío —lo borraste, o el
autocompletado no llegó a dispararse— el servidor respondía «falta el importe que entra» y no
había salida sin inventarse un número.

- **Ahora es opcional.** Si no llega, se calcula en el servidor:
  **`(salida − comisión en origen) × tipo − comisión en destino`**, con la comisión en la
  moneda donde se cobró (la fórmula que ya se acordó).
- Si llega, **se respeta tal cual** (el bróker redondea y aplica su spread).
- El campo **sigue visible y editable**, precargado con el cálculo, y **al editar un
  movimiento se rellena con el importe guardado**.
- La regla de fondo: **el servidor no se fía de que el formulario rellene un campo**. Si el
  dato falta, lo sabe resolver.

### Detalle

- El resumen en vivo ahora pone **paréntesis** cuando la comisión va en la moneda que sale:
  `(100 USD − 2 USD) × 0,95 = 93,10 EUR`. Antes se leía como `100 − 2 × 0,95`, que es otra
  cosa.

### Verificación

- **319 tests** (3 nuevos): sin importe entrante se calcula; con comisión en origen
  (2 USD, 0,95) → **93,10**; con comisión en destino (1 EUR, 0,95) → **94,00**.
- **Navegador**: los siete campos visibles; vaciar el campo a mano y guardar **no da error**
  y el servidor guarda el calculado; el resumen sigue mostrando la cuenta con el campo vacío.

---

## V1.17 — 19 de noviembre de 2026

**Se enciende el control de accesos en producción.** Hasta ahora el código estaba desplegado
pero dormido: sin `PATRIMONIO_ROL_OBLIGATORIO`, una petición sin cabecera caía a admin.

- **`PATRIMONIO_ROL_OBLIGATORIO: "1"`** en `docker-compose.yaml`, junto a
  `PATRIMONIO_ORIGENES`. Va en el repo y no en un `.env` suelto del servidor: así el
  despliegue es reproducible y la variable queda documentada.
- A partir de ahora, si `Remote-Role` **no llega**, la app entra en **solo lectura** (y las
  escrituras devuelven **403**). Si Pangolin cambiara o alguien montara otro proxy, el control
  **no se apaga en silencio**: se cierra.
- **En local no se pone**: sin Pangolin no hay cabecera y no se podría escribir nada.

---

## V1.16 — 19 de noviembre de 2026

**Fallo de seguridad: un usuario de solo lectura veía botones de escritura.** El backend los
bloqueaba con 403, pero verlos es una invitación al desastre — sobre todo «Empezar de
nuevo…», que borra la cartera entera.

### Qué pasaba

El CSS de V1.15 ocultaba las celdas `.acc` (las acciones de cada fila) y unos pocos botones
suelto. Pero **cinco acciones de escritura no viven en una celda `.acc`** y se colaban:

| Acción | Dónde | Qué hace |
|---|---|---|
| `reiniciar` | cabecera de **todas** las secciones de Mis datos | **«Empezar de nuevo…»: borra la cartera entera** |
| `repartirColores` | Productos | reparte colores entre productos (escribe) |
| `cargarPlantilla` | Saldos y valores | importa una plantilla de saldos (escribe) |
| `fuenteDet` | Saldos y valores | abre los ajustes de una fuente (puede cambiarla) |
| `imOrigen` | Importar | abre el asistente de importación |

### Arreglo

Se ocultan por `data-acc`, **estén donde estén**, además de la lista blanca de lectura que ya
había. El viewer conserva: abrir ficha, ver movimientos, ver anotaciones, exportar y descargar
una copia.

**El CSS sigue siendo cosmético**: el candado es el 403 del servidor. Ocultar es para no
tentar; bloquear es lo que protege.

### Auditoría (con `Remote-Role: Member`)

Recorridas las seis secciones de Mis datos contando botones visibles con acción de escritura:

- **Member: 0** botones de escritura visibles.
- **Editor: 4.185** (todo como antes).

Única lectura que un viewer no ve en «Cuentas»: ninguna — «Abrir ficha» y «Movimientos»
siguen ahí y la ficha abre.

### Activación en producción

Con la cabecera ya confirmada (`daesdel` → `Admin`, `daesdelopenclaw` → `Member`), se define
**`PATRIMONIO_ROL_OBLIGATORIO=1`** en el compose: a partir de ahí, si la cabecera no llega, la
app entra en **solo lectura** en vez de caer a admin. **Fallo cerrado.**

---

## V1.15 — 19 de noviembre de 2026

**Control de accesos por rol con Pangolin.** La app deja de ser de todos: quien entra por
`rumbo.daesdel.es` tiene un rol, y el rol decide qué puede tocar.

- **Pangolin (SSO de plataforma) inyecta `Remote-Role`**; la app lo traduce a tres niveles:
  **Admin → admin**, **Editor → editor**, **Member → viewer**. Se compara **sin distinguir
  mayúsculas**.
- **Jerarquía `viewer < editor < admin`** con el decorador `requiere_rol(minimo)`.
- **Se protegen las 21 rutas que mutan datos de una vez**, recorriendo el `url_map`: es un
  único sitio que revisar y **ninguna ruta nueva se queda fuera**. Se saltan las **tres
  previsualizaciones**, que son POST pero no escriben.
- **`GET /api/me`** devuelve rol, usuario, email, nombre y si puede escribir. La usa el
  frontend para esconder lo que no toca.
- **Fallo cerrado en producción**: sin cabecera, `PATRIMONIO_ROL_OBLIGATORIO=1` hace que la
  petición se rechace con 403. Si Pangolin dejara de mandar la cabecera, el control **no se
  apaga en silencio** — un candado, no un adorno.
- **En local, sin cabecera, se es admin**: así los tests y el trabajo desde el portátil no
  necesitan simular nada.
- **Un rol desconocido cae en `viewer`**: si Pangolin cambia un nombre, lo peor que pasa es
  que a alguien no le salga un botón, no que escriba sin permiso.
- **El viewer conserva lo de leer**: abrir la ficha de una cuenta, ver sus movimientos,
  anotaciones, exportar y descargar una copia. Se le esconden editar, borrar, importar CSV,
  cambio de divisa y recalcular saldo.
- **El CSS es cosmético**: el candado está en el servidor. Un viewer que llame a una ruta de
  escritura recibe **403**.

### Verificación

- **314 tests** (8 nuevos): `/api/me` sin cabecera y con cada rol, Member → 403 al escribir,
  Editor y Admin → 200, cabecera en mayúsculas o minúsculas, rol desconocido → viewer,
  producción sin cabecera → 403, y las previsualizaciones siguen valiendo para un viewer.
- **Navegador**: con `Member` la fila de una cuenta muestra **solo «Abrir ficha» y
  «Movimientos»**, y la ficha abre; con `Editor`, los cuatro botones (`Abrir ficha`,
  `Movimientos`, `Importar CSV`, `Editar`). 0 errores de consola.

### Pendiente de confirmar

La cabecera se asume `Remote-Role` con valores `Admin`/`Editor`/`Member` según la
[documentación de Pangolin](https://docs.pangolin.net/manage/access-control/forwarded-headers).
El código tolera mayúsculas y cae en `viewer` si el valor no se reconoce, pero **hay que
verlo con el SSO real** una vez Pangolin quede solo con SSO de Plataforma (hoy el 401 de
`rumbo.daesdel.es` es de Pangolin: tiene Autenticación Básica y PIN activos, que no inyectan
`Remote-*`).

---

## V1.14 — 6 de noviembre de 2026

**Cambio de divisa entre dos cuentas.** Un solo movimiento que saca dinero de una cuenta en
su moneda y lo mete en otra en la suya, con el tipo de cambio del bróker.

- **Cuarta opción real del formulario de movimientos**: `cambio_divisa` ya no es un zombi.
  Estaba en `TIPOS_MOV` pero **no** en `EFECTO_EFECTIVO`, así que no movía nada.
- **Dos importes, uno por lado**: `importeSalida`/`monedaSalida` y
  `importeEntrada`/`monedaEntrada`, más `tipoCambio`, `comision` y `comisionMoneda`
  (`origen`/`destino`). El `importe` de siempre sigue en **EUR**, con el cambio **oficial**
  del día, porque es lo que alimenta patrimonio, plusvalía y XIRR.
- **El rate del bróker manda**: `tipoCambio` es el de la operación (con su spread), no se
  pisa con el oficial. `_importe_en_eur()` lo respeta.
- **Importe entrante editable**, precargado por fórmula
  (`(salida − comisión en origen) × tipo`), porque el bróker redondea. El formulario enseña
  «Calculado / Real» cuando no coinciden.
- **La comisión se pasa a euros con el cambio de SU moneda** (`comisionMoneda`), no la de
  salida: `comisionEur = comisión × tc_eur(monedaComision, fecha)`.
- **Las dos cuentas se rehacen enteras** al guardar y al borrar (`_rehace_cuentas`), no solo
  el día: es la lección de V1.10.
- **Validaciones**: importes y tipo > 0, cuenta destino obligatoria, y **rechazo si las dos
  cuentas están en la misma moneda** («usa una Transferencia»).
- No suma al aportado: mover dinero entre cuentas propias no es aportar.

### El bug que costó tres sesiones

La comisión en moneda destino salía mal (0,89 € en vez de 1,00 €). No había error de
compilación, ni de test, ni de consola: el código «parecía bien». Era un **nombre mal
escrito**: se leía `datos.get("monedaComision")` cuando la clave es **`comisionMoneda`** — las
mismas dos palabras en otro orden. `mc` quedaba vacío, no entraba en la rama «destino» y la
comisión se convertía con el cambio de la moneda de salida.

Lo cazó un `print(datos.keys())`: la clave **llegaba bien** (`'comisionMoneda': 'destino'`) y
aun así `mc` salía vacío. **Con dos campos que son las mismas palabras en distinto orden, el
nombre se escribe mal y no falla nada.**

### Verificación

- **306 tests** (10 nuevos): dos cuentas en su moneda, rate del bróker respetado, importe en
  EUR al cambio del día, comisión en cada lado, EUR→EUR rechazado, importe entrante editado,
  aportado intacto, borrado reversible y regresión de transferencia.
- **Navegador**: campos visibles, resumen en vivo («100 USD − 2 USD × 0.9234 = 90,49 EUR»),
  «Calculado 90,49 / Real 95», guardado con `tipoCambio` 0,9234 e `importeEntrada` 95,
  saldos **USD 7,90 → −92,10** y **EUR 0 → +95,00**, y **tras borrar vuelven exactamente**.
  Regresiones V1.13: producto → `tesla_inc`/`revolut_usd`/`compra`; cuenta →
  vacío/`revolut_gina_euros`/`deposito`. **0 errores de consola.**

---

## V1.13 — 6 de noviembre de 2026

**Arreglado: una retirada anotada desde la ficha de una cuenta se guardaba en otra cuenta
(y con un producto encima).**

### Qué pasaba

Al abrir **«+ Movimiento»** desde la ficha de una cuenta, el formulario `formMovimiento`
rellenaba **siempre** el campo `producto`:

```js
producto: productoId || (E.filtro !== "todos" ? E.filtro : cotizables[0].id)
```

Y la cuenta por defecto era `m.cuenta || prod(m.producto).cuenta`: si `m.cuenta` llegaba
vacío, **la cuenta salía del producto**, no de la ficha desde la que habías entrado. De ahí
el síntoma: una retirada en **FREEDOM DOLAR** se grababa con el producto
`REVOLUT FONDO MONETARIO` y la cuenta `REVOLUT EURO` — las del primer producto cotizable (o
el que tuvieras filtrado).

No era un selector que no se reiniciaba: era que **nunca se dejaba de rellenar el producto**
en un formulario que, en ese caso, es dinero de la cuenta y no de un producto.

### Qué hace ahora

- Abierto desde una cuenta: **`producto` va vacío** y la cuenta es la de la ficha.
- El tipo por defecto pasa a **`deposito`** (una `compra` sin producto no se puede guardar).

### Auditoría de los datos de producción (copia del 28-oct)

15 movimientos con `producto` **y** tipo de cuenta, y **todos son `comision` o `impuesto`**:
comisiones de compra e impuestos de venta que crea el importador de Portfolio Performance,
que **pertenecen a su producto** y son correctos. **No hay ninguna `retirada` ni ningún
`deposito` con producto: no hay corrupción que reparar.**

---

## V1.12 — 3 de noviembre de 2026

**Tanda 3b: la TIR anualizada entra en el gráfico de patrimonio.** Con esto queda cerrado
el bloque de Tanda 3 (gráficas de métricas en Patrimonio).

- Cuarta opción del selector: **Patrimonio / Revalorización / Dinero ganado / TIR
  anualizada**.
- **Serie temporal**: un XIRR en cada fecha, con los flujos **acumulados** hasta ese día
  (no filtrados por la ventana: si se filtraran, el último mes no tendría TIR, solo 4
  flujos y sin cambio de signo).
- **`null` donde no hay TIR** (antes de la primera aportación, o sin cambio de signo): el
  gráfico lo dibuja como **hueco**, no como una línea a 0. Son el 53 % de los puntos, así
  que la línea arranca donde empieza a haber TIR.
- **Solo la ventana visible**: 1M calcula 31 puntos y «Todo» 6.909. (En un primer intento se
  calculaba el histórico entero en cada zoom; corregido.)
- **Eje en %** con `formatoY`/`formatoValor` propios. Los **negativos se ven**: un periodo de
  pérdidas se lee con −5 % y +10 % en el mismo eje.
- **Memo** por `(ventana, propietario, moneda, ids de productos visibles)`, tope de **10
  entradas** (se vacía al pasarse). Sin persistencia.
- La **nota** muestra la TIR del **último punto** (la TIR actual), no la del inicio de la
  ventana: la evolución ya se ve en el gráfico.
- Los 4 recuadros de la Tanda 2 no se tocan, y «Patrimonio» sigue **idéntico** (sha del
  gráfico verificado).

### Medición que justificó el diseño

301 flujos de caja (no 1.254: esos son movimientos), una XIRR completa en **0,4 ms**, y el
histórico entero (6.909 puntos) en **120 ms**. De ahí que se descartara la TIR mensual con
interpolación: no hacía falta.

---

## V1.11 — 3 de noviembre de 2026

**Tanda 3a: el gráfico de evolución del patrimonio deja de enseñar solo el patrimonio.**
En **Patrimonio → Total** hay un selector nuevo con tres métricas; las ventanas del zoom
(1M/3M/6M/YTD/1A/Todo), el propietario y la moneda valen para las tres.

- **Patrimonio**: lo de siempre, **idéntico**. Mismo `desdeCero` (con zoom, el eje se ajusta
  a lo que se ve), mismo overlay «Aportado».
- **Revalorización**: cuánto ha cambiado el patrimonio **desde el inicio del periodo que
  estás viendo**: `serie[i] − serie[i₀]`, con `i₀` el primer día de la ventana del zoom.
  Empieza en **0** y termina en **+X €** (o −X). La nota dice «Variación: +X € (+Y %)».
  - El **%** va contra el valor con el que arranca la ventana. Mirando **«Todo»** ese valor
    es 0 (la cartera empezó de nada) y un % sobre 0 no significa nada, así que ahí se mide
    **sobre lo aportado** y se dice: «(+1398,4 % sobre lo aportado)».
  - Los valores **negativos se ven**: el eje baja de 0 (una caída del −20 % en 1M se lee tal
    cual), porque con estas métricas el cero es una referencia, no el suelo.
- **Dinero ganado**: `serie − serieAportado`, patrimonio menos lo aportado hasta ese día.
  Empieza en 0 el día de la primera aportación y sube o baja con el mercado. Nota: «Dinero
  ganado: +X €».

Detalles:

- El selector **solo aparece en la vista «Total»**: en «Por producto», «Tu dinero vs
  mercado» y «Reparto %» no es patrimonio y no pinta nada. Con «Patrimonio» elegida, el
  gráfico es el de antes (el sha de la captura coincide).
- **No se recuerda entre sesiones**: al recargar vuelve a «Patrimonio», como los demás
  filtros.
- **Los 4 recuadros de variación de la Tanda 2 no se tocan**: siguen mostrando patrimonio
  siempre, elija la métrica que elija.
- Sin backend ni cálculos nuevos: las tres series salen de `m.serie` y `m.serieAportado`,
  que `metricas()` ya devuelve. No hay coste de rendimiento.
- **La TIR anualizada por punto queda para V1.12 (3b)**: necesita un XIRR en cada fecha
  (~6.890 puntos), su propia caché y su validación numérica.

---

## V1.10 — 28 de octubre de 2026

**Arreglado el saldo de las cuentas.** Con dos importaciones que se solapaban, el saldo
podía quedarse con un déficit que no existía (en una cuenta real llegó a marcar
**−800,69 €** cuando lo correcto era **0,00 €**).

### Qué pasaba

`_refresca_cuenta()` arreglaba **un solo día**, y lo hacía **heredando el valor del día
anterior**: `valor = valor_previo + neto_del_día`. Cuando el día netea 0 —una compra y un
depósito del mismo importe— el resultado es *una copia del valor anterior*, así que un
valor equivocado **se quedaba pegado para siempre**. Al importar primero las compras y
después los depósitos (o al revés), cada importación refrescaba los días con **su** neto y
la última en pasar mandaba. No había nada que rehiciera la serie completa.

### Qué hace ahora

- **`rehacer_saldo_cuenta()`**: borra las valoraciones **calculadas** (`auto`) de la cuenta
  y las **rehace desde el primer movimiento, en orden y empezando en 0**. También **rellena
  los huecos**: días con movimientos que no tenían valoración.
- **Los saldos anotados a mano no se tocan nunca**: son **anclas**. Donde hay uno, la serie
  se fija a él y no se pinta nada encima; y los días **anteriores** a un saldo a mano
  tampoco se pintan, porque ese saldo ya recoge ese dinero (la misma regla de siempre).
- **Se recalcula entero al final de cada importación** que mueva efectivo: la de una
  **cuenta**, la de un **producto con cuenta** y la de **Portfolio Performance**. Así dos
  importaciones seguidas ya no pueden pisarse.
- **Botón «↻ Recalcular saldo»** en la ficha de la cuenta, para arreglar las que ya
  quedaron mal sin tocar nada a mano. Pide confirmación y dice cuántos días ha reescrito.

### Sobre los datos reales

Sobre la cartera de producción, el recálculo deja la cuenta afectada en **0,00 €**, con el
**13,57 €** que sí estaba dentro entre junio y octubre, y **rellena los 6 días** que se
habían quedado sin valoración. Para aplicarlo en producción: **Mis datos → Cuentas →
REVOLUT GINA EUROS → ↻ Recalcular saldo**.

---

## V1.09 — 28 de octubre de 2026

**Importar movimientos CSV en una cuenta.** Lo mismo que ya se hacía con un producto,
pero para llenar de golpe una cuenta con depósitos, retiradas, intereses, comisiones e
impuestos (por ejemplo **REVOLUT GINA EUROS**).

- **Mis datos → Cuentas**: cada fila tiene **«Importar CSV»**, junto a Abrir ficha,
  Movimientos y Editar. Abre **el mismo modal** de siempre, con la moneda de la cuenta
  y su plantilla.
- **Tipos que se aceptan**: `deposito`, `retirada`, `interes`, `comision`, `impuesto`.
  - `deposito` e `interes` **suman** al saldo; `retirada`, `comision` e `impuesto`
    **restan**.
  - **Compra y venta se rechazan** con un mensaje que manda al sitio correcto: «Las
    compras/ventas son movimientos de producto, no de cuenta. Importa este CSV desde la
    ficha del producto.»
  - **Transferencia y cambio de divisa también se rechazan**: necesitan su cuenta de
    contrapartida y el CSV no la trae, así que se dice en vez de inventarla.
  - Cualquier otro tipo (`dividendo`, `traspaso`, `entrega`, `saldo`…) se rechaza
    indicando cuáles valen.
  - Una fila con **`unidades`** se rechaza: una cuenta no tiene unidades.
- **Solo modo «Añadir»**, sin «Sustituir». En una cuenta los movimientos vienen de varios
  sitios (extracto, dividendos cobrados, traspasos) y el saldo puede vivir en una
  **valoración aparte**, así que un borrado en bloque se llevaría por delante cosas que
  el CSV no trae y dejaría el saldo mintiendo. El modal lo explica en vez de ofrecerlo.
- **Plantilla propia de cuenta** («Descargar plantilla CSV»): depósito, interés y retirada
  de ejemplo, en vez de compra y dividendo.
- **Solo toca esa cuenta**: el resto de cuentas y todos los productos quedan igual.

### Detalle

- Rutas nuevas: `POST /api/cuentas/<id>/movimientos/csv/previsualizar` y
  `.../importar`. Las de producto **no se tocan**.
- El trabajo de anotar y refrescar el efectivo se extrajo a `_anota_filas()`, que ahora
  comparten productos y cuentas; la variante de cuenta solo añade las reglas de tipos y
  la ausencia de `producto` en el movimiento.
- Un movimiento de cuenta se guarda con **`cuenta`** y **sin `producto`** (el producto de
  efectivo es solo para el saldo, no para los movimientos).
- La plantilla acepta `?para=cuenta`; sin el parámetro sigue siendo la de producto.
- `app/importar.py` sigue **sin tocar**.

---

## V1.08 — 28 de octubre de 2026

**La importación de movimientos por CSV deja de ser un callejón sin salida.** Cinco cosas,
todas alrededor del mismo botón «Importar movimientos (CSV)».

### a) Se llega desde más sitios

- **Al crear un producto**: interruptor «Cargar sus movimientos desde un CSV». Al guardar,
  el producto se crea y **se abre la importación ya apuntando a él** (era el paso natural:
  el alta ya encadenaba al primer movimiento; ahora también al CSV). Si marcas el CSV y no
  has elegido cuenta, se avisa **antes** de crear nada.
- **En Mis datos → Productos**, cada fila tiene **«Importar CSV»** junto a Editar. Abre el
  **mismo modal** (no hay dos): el de la ficha del producto.

### b) El parser de fechas deja de ser rígido

Antes solo valía `AAAA-MM-DD`. Ahora:

- **ISO con hora** (`2026-10-05 00:00:00`, `2026-10-05T00:00:00`), **DD/MM/AAAA**,
  **MM/DD/AAAA**, **DD-MM-AAAA**, con barras, guiones o puntos, y año primero o al final.
- **El propio fichero delata el orden** cuando puede: una fila con el día (o el mes) por
  encima de 12 decide por todas. Solo si no lo delata se resuelve fila a fila.
- **Si queda ambiguo** (`10/05/2026`) se lee como **DD/MM** y sale un **aviso ámbar** en la
  previsualización diciendo cuántas filas y en qué líneas, sugiriendo el selector.
- El error de una fila ahora dice **qué formatos valen**, no solo que está mal.
- En modo **«Sustituir»** con una fila inválida se enseña **el motivo real de la fila** (antes
  salía el mensaje genérico del guard).

### c) Selector de formato de fecha, y el CSV de Portfolio Performance tal cual

- Desplegable **«Formato de fecha»**: `Auto (detectar)` · `DD/MM/AAAA` · `MM/DD/AAAA` ·
  `AAAA-MM-DD (ISO)`. Si eliges uno, **manda sobre la inferencia** del fichero y la
  previsualización se recalcula. Con «ISO» se rechazan las fechas a la española.
- **Se acepta el export de Portfolio Performance sin adaptarlo**: separador `;`, trece
  columnas, `Fecha`/`Tipo`/`Activo`/`Títulos`/`Comisiones`/`Impuestos`/`Valor neto de
  transacción`/`Nota`. Se **reutiliza el importador global** (`importar.leer_portfolio` y su
  tabla de **26 tipos**), sin duplicar el mapeo y **sin tocar `app/importar.py`**.
- **Filtra por producto**: de un export con varios activos entran solo las filas del
  producto abierto. Si no hay ninguna, lo dice **y enumera qué trae el fichero**.

### d) FIX: las fechas del CSV de PP ya no se adivinan

El flujo de PP **no consultaba** el selector (delegaba en `importar.lee_fecha`, que ante una
fecha no ISO **suponía día primero**). Así, un `3/12/2026` reescrito por Excel se volvía el
3 de diciembre y daba un **falso «fecha futura»**, y cambiar el selector no lo arreglaba
porque no se leía nunca.

- En un CSV de PP las fechas **tienen que ser ISO**: si alguna no lo es, esa fila se reporta
  con su motivo y **no se adivina el orden**.
- Con un CSV de PP el selector de formato aparece **deshabilitado** (con explicación) y
  cambiarlo **no re-lee** el fichero.
- El aviso de «fecha futura» **solo sale si la fecha es futura de verdad**.

### e) FIX: el selector de destino ya no esconde el producto actual

Al elegir a qué producto corresponden los movimientos de un CSV de PP, la lista **excluía el
producto abierto** — justo el caso normal, porque PP y la app suelen llamar distinto al
mismo fondo.

- El selector muestra **todos los productos**, **incluido el actual**.
- Si el producto elegido **no tiene cuenta de efectivo**, se pide en el mismo modal con un
  selector de cuentas, y **la asignación se guarda junto con los movimientos** en la misma
  operación (atómica). Sin cuenta **no se importa nada**.
- Al forzar un destino se pide **doble confirmación**: «Vas a importar los movimientos de
  «PLAN 2050 ING» en «Naranja 2040 PP». ¿Continuar?».

### Detalle

- `app/movcsv.py` sigue sin conocer la app: solo lee y valida. La aplicación de los
  movimientos sigue en `servidor._aplica_movs_csv()`.
- Rutas: las mismas de V1.04, con `formato`, `productoDestino` y `cuentaDestino` nuevos en el
  cuerpo de la petición.
- `app/importar.py` **sin tocar**: se importa y se llama, nunca se modifica.

---

## V1.06 — 23 de octubre de 2026

**Cuatro recuadros de variación del patrimonio en la vista Patrimonio, con su gráfica
vinculada.** Arriba a la derecha, al lado de la cifra grande y debajo de los filtros.

- **Cuatro ventanas**: **Última sesión** (no «24h»: un lunes serían 72 horas), **7 días**,
  **30 días** y **Mes actual** (desde el día 1; el día 1 marca 0).
- Cada recuadro enseña **variación en euros y en porcentaje**, con signo, en verde si
  sube, rojo si baja y **gris con `0,00 €`** si no cambia. El porcentaje sale `—` cuando
  la base es 0 y no se puede dividir.
- **Gráfica debajo**, con la evolución del periodo del recuadro elegido. **Activo por
  defecto: 30 días**, que es la ventana más equilibrada.
- El recuadro activo se distingue con **borde y fondo** (y `aria-pressed`).
- **Respeta los filtros**: propietario (Total / David / Gina / Compartido) y los **dos**
  selectores de moneda — el que **filtra** productos (Global / EUR / USD) y el que
  **convierte** la visualización (€ / $).
- **Sin datos suficientes** (por ejemplo una cartera de tres días con «30 días»
  seleccionado): el recuadro enseña **`—`** y la gráfica «Sin datos suficientes para este
  periodo». No se inventa un cero.
- **Responsive**: en fila en escritorio, **2×2 en móvil** (375 px); si la columna derecha
  no cabe (menos de 1180 px) el bloque baja debajo de la cifra grande.

### Detalle

- Los recuadros **no calculan patrimonio**: leen `m.serie`, la misma serie que dibuja el
  gráfico grande, que ya viene filtrada por propietario y convertida a la divisa de
  visualización **con el cambio de cada día** (`convSerie` → `fxEn(i)` desde `D.fxSerie`).
  Solo se restan dos puntos, indexando **por fecha natural** en `D.fechas`.
- **Gráfica pequeña nueva, no reutilizada**: acoplar el zoom del gráfico grande al
  recuadro habría cambiado su comportamiento. Cada uno tiene su estado (`estado.varRango`
  frente a `estado.rango`), así que tocar uno no toca el otro.
- Se dibuja con el motor del proyecto (`graficos.js`, `G.lineaConEventos`), sin
  dependencias nuevas.
- **Cero desplazamiento** de lo que ya había: el bloque va en la columna derecha del hero,
  en espacio que estaba vacío, y la gráfica se ajustó a **110 px** para no hacer crecer
  esa fila (medido: los KPIs quedan en la misma `y` con el bloque y sin él).
- **Ojo con los dos selectores de moneda**: `Global/EUR/USD` **filtra qué productos
  entran**; `€/$` **convierte la visualización**. Los recuadros obedecen a los dos.

### Por qué en dólares el signo puede cambiar (comprobado, no es un fallo)

En la ventana de 30 días del 23-sep al 23-oct-2026: la cartera ganó **+1.000,36 €
(+1,42 %)**, pero el euro cayó **−2,17 %** frente al dólar, así que en dólares el
resultado es **−636,17 $ (−0,79 %)**: `(1 + 0,0142) × (1 − 0,0217) ≈ 0,992`. La serie se
convierte **punto a punto con el cambio de su día**, no con el de hoy; si se convirtiera
con el de hoy saldría +1.120,35 $, con el mismo signo que en euros. Un movimiento
concreto (un dividendo, una compra) sí lleva el cambio de su fecha.

---

## V1.05 — 23 de octubre de 2026

**Selector de moneda al importar movimientos de un producto desde CSV.** Hasta ahora
esos importes entraban siempre como euros, así que un extracto en dólares se anotaba mal.

- **Desplegable «Moneda de los movimientos»** en el modal de importación, junto al
  selector de archivo. Trae las mismas monedas que el formulario de movimientos
  (EUR, USD, GBP, CHF, JPY, SEK, NOK, DKK, PLN, CZK, CAD, AUD).
- **Por defecto propone la moneda de la cuenta del producto** (si el producto está en una
  cuenta en dólares, USD; si es en euros, EUR), y si no, la del producto o EUR.
- Cada movimiento se guarda con **`monedaOriginal`, `importeOriginal` y `tipoCambio`**,
  igual que al anotarlo a mano o al importar de Portfolio Performance; el `importe` en
  euros se calcula **con el cambio del día del movimiento**.
- **La previsualización enseña los importes en la moneda elegida** —la columna pasa a
  «Importe (USD)» y el resumen avisa de que son dólares— y **se vuelve a calcular si
  cambias la moneda** después de subir el archivo.
- **Si no hay cambio del día, no se importa a ciegas**: esa fila se reporta con
  «No encuentro el cambio de USD a euros del …» y en «Sustituir» no se borra nada.
- Una moneda con un código que no son tres letras da un **error claro** y no entra nada.
- **Sin regresión con EUR**: con euros seleccionados los movimientos quedan exactamente
  como en V1.04 (sin campos de moneda original), y los movimientos que ya existieran no
  se tocan.
- Al **sustituir cambiando de moneda** no hay mezcla: los anteriores se borran y los
  nuevos entran en la moneda nueva. Sigue afectando **solo a ese producto**.

### Detalle

- No hay matemáticas nuevas: se reutiliza `_importe_en_eur()` (y su `_tc_eur()`), que es
  la misma ruta que usa el formulario manual y la importación de PP. La moneda viaja en
  la petición y `_aplica_movs_csv()` la pasa a cada movimiento.
- `app/movcsv.py` **no cambia**: el formato del CSV sigue sin columna de moneda; la elige
  el usuario en el modal.
- El modal pasa a usar el ancho grande (860 px): la tabla de la previsualización lleva
  seis columnas y la de «Nota» se cortaba.
- `guarda_movimiento()` redondea los campos extra a 4 decimales (comportamiento previo),
  así que `tipoCambio` se guarda como `0,8828`; el `importe` en euros se calcula con la
  precisión completa del cambio.

---

## V1.04 — 22 de octubre de 2026

**Cargar movimientos desde un CSV para UN producto concreto.** Para cuando el bróker
te da un extracto de un fondo suelto y no quieres pasar por el importador global de
Portfolio Performance.

- **Botón «Importar movimientos (CSV)»** en la ficha del producto (pestaña **Productos**),
  junto a «+ Anotar movimiento». Abre un modal con la estética de los demás.
- **Formato**: `fecha,tipo,unidades,importe,comision,impuestos,nota`, con la fecha en
  AAAA-MM-DD, los números con **punto o coma** decimal, y **cabecera obligatoria**.
  Los tipos son los de siempre y se aceptan con tildes o con su etiqueta
  («Interés», «Dividendo o cupón»).
- **Botón «Descargar plantilla CSV»** con la cabecera y dos filas de ejemplo.
- **Previsualización antes de tocar nada**: «X movimientos válidos · Y con error», la
  tabla de los que entrarán y, por cada fila mala, su número de línea y el motivo
  (fecha inválida, tipo desconocido, importe ilegible…). El ensayo se hace sobre una
  **copia** de la cartera, así que las reglas son exactamente las de la importación real.
- **Dos modos** (radios):
  - **Añadir a los movimientos existentes** (por defecto).
  - **Sustituir los movimientos existentes**, con confirmación que dice cuántos va a
    borrar: «Esto borrará N movimientos del producto «X» y los reemplazará por los del
    CSV. ¿Continuar?».
- **Solo se toca ESE producto**: los movimientos de los demás no se leen ni se escriben.
  El aislamiento está verificado con un producto testigo.
- El tratamiento del dinero es **el mismo que al anotar a mano**: compra → resta de su
  cuenta de efectivo, dividendo → suma, etc. (se reutiliza `guarda_movimiento` +
  `refresca_efectivo`, sin tocar el importador de PP). Al sustituir, los días que se
  quedan sin movimientos pierden su saldo automático, y los que cambian se rehacen.
- **Todo o nada**: la operación va dentro de `cambia()`, que **no guarda si algo falla**;
  y si en modo «Sustituir» ninguna fila es válida, se deja la cartera como estaba.
  `almacen.guarda` escribe atómico y con copia de seguridad.
- Si el producto **no tiene cuenta de efectivo** o la que apunta ya no existe, se avisa
  y **no se crea nada automáticamente**.

### Detalle

- Nuevo `app/movcsv.py`: solo lee y valida texto (no conoce la app ni toca la cartera).
  La aplicación vive en `servidor._aplica_movs_csv()`, junto a `refresca_efectivo`.
- Rutas nuevas: `GET /api/movimientos/plantilla.csv`,
  `POST /api/productos/<id>/movimientos/csv/previsualizar` y `.../importar`.
- La previsualización contesta **200 con `ok:false`** cuando el CSV tiene problemas:
  es un informe, no una orden, así el navegador no lo apunta como error de red.

### Nota sobre los «errores» de consola

Al cargar la pestaña Patrimonio, la consola del navegador muestra **dos errores CORS de
`api.coingecko.com`** (el precio «en vivo» del Bitcoin). Son **preexistentes** a esta
versión: están en `app/web/app.js` desde antes y **no** los introduce esta función. En la
pestaña Productos, y usando la importación de CSV, la consola queda **limpia**.

---

## V1.03 — 15 de octubre de 2026

**Buscador en la pestaña superior «Productos»** (la de los **chips de colores**, junto a
Patrimonio / El mes / Periodo). En V1.02 el buscador se añadió a la tabla de
**Mis datos → Productos**; esta es la otra vista, que aún no lo tenía.

- **Campo encima de la fila de chips**, en el flujo normal (`position:static`): empuja
  los chips hacia abajo, no flota.
- **Filtra en vivo** al escribir, sin repintar: solo oculta chips, así no se pierde el
  foco ni la selección.
- Busca por **nombre, nombre corto, código/ticker, ISIN y entidad**. En local:
  «Trade Republic» → 5 de 50 · «500.PA» → 1 de 50 · «amundi» → 4 de 50.
- **Sin mayúsculas ni tildes** y espacios colapsados.
- **Contador «X de Y productos»** solo con filtro activo.
- **Limpiar** con la **×** o con **Escape**. **Reset al salir de la pestaña.**
- **La selección se mantiene al filtrar**: si el chip elegido sigue visible, sigue
  marcado; si el filtro lo oculta, **sigue seleccionado internamente** (su ficha se
  mantiene abajo) y **no se auto-selecciona** el único resultado visible.

> El contador cuenta los **chips** visibles («de 50»), no los productos de
> `cartera.json` (60): los chips salen de `TODOS()` = `D.productos` + `otrosActivos` +
> `pasivos`, y el panel no incluye los productos de efectivo de cada cuenta —esos se
> ven como *cuentas*—. Es el comportamiento previo del panel.

### Arreglos internos

- **Alineado el `norm` de `editor.js` con el de `app.js`**: eran la misma función escrita
  de dos formas, y la de `editor.js` empezaba por el arranque del escapador. No fallaba
  hoy (en `editor.js` no hay ningún `&amp;`), pero era una mina latente para
  `test_web_escape.py`, que usa `re.S` y busca ese arranque seguido de cualquier `&amp;`
  del fichero. Ahora las dos son idénticas y ninguna dispara la guarda.

---

## V1.02 — 15 de octubre de 2026

**Buscador en la pestaña Productos**: encontrar un producto sin recorrer la lista
entera (60 productos hoy).

- **Campo de búsqueda encima de la tabla**, en el flujo normal: empuja las filas hacia
  abajo, no flota por encima.
- **Filtra en vivo mientras se escribe**, sin pulsar Enter. No vuelve a pintar la tabla
  (solo oculta filas), así no se pierde el foco ni el cursor.
- Busca **a la vez** por **nombre, nombre corto, código/ticker, ISIN (identificador) y
  entidad (banco o bróker)**, sin selector de campo. Buscar «Trade Republic» encuentra
  sus 5 productos; «MyInvestor», sus 12.
- **Sin distinguir mayúsculas ni tildes** («AMUNDI» = «amundi»; «dolar» encuentra
  «DÓLAR»), y con los espacios de más colapsados.
- **Contador «X de Y productos»** cuando hay filtro activo; sin filtro no se muestra nada.
- **Limpiar** con la **×** del campo o con **Escape**.
- **Reset al salir de Productos**: al volver, la lista completa.
- **Sin auto-selección**: si el filtro deja un solo producto, no se selecciona solo.
- **Etiqueta de entidad** visible bajo cada nombre (junto al ISIN, cuando lo tiene).
- La búsqueda es **ortogonal al filtro de propietario** (David/Gina/Compartido): ese es
  un filtro del panel de Patrimonio y sigue igual.

### Detalle interno

- `buscaDe(p)` construye el texto indexado con `p.nombre` **y** `p.corto` por separado:
  `nombre(p)` devuelve el corto cuando existe, así que el nombre largo —donde suele estar
  la tilde— se perdía y la búsqueda sin tildes no lo encontraba.
- `tr[hidden]{display:none}`: en las filas de una tabla, el atributo `hidden` no basta
  porque `display:table-row` lo pisa.

---

## V1.01 — 14 de octubre de 2026

**Fase 3**: vincular un producto a Yahoo/Morningstar **desde la propia vista previa**
de la importación de Portfolio Performance, antes de confirmar.

### Importación PP — vincular precios en la vista previa

- Cada producto de «Productos nuevos que se crean» tiene un botón **«Buscar precio»**.
- Al pulsarlo se abre **el mismo buscador** que usa el modal de producto (mismo campo
  «IE00BYX5NX33, AAPL, bitcoin, oro…», mismo botón «Buscar», mismas tarjetas de
  resultado y mismos mensajes).
- **El panel flota** sobre las filas de abajo, así no descuadra la tabla de la vista previa.
- Al elegir un resultado, ese producto queda **vinculado** en la vista previa (la fila
  muestra `✓ Yahoo Finance · 500.PA`), con un botón **«Quitar vínculo»** para deshacerlo.
- Al confirmar, los productos vinculados **nacen ya con ese código y esa fuente**, y se
  les **descarga el precio** con la lógica que ya existía (`recalcula(descargar="faltan")`).
- Se toma el **nombre canónico** del resultado, y el nombre original del CSV **no se
  pierde**: queda en la descripción (`papel`) del producto, que es editable.
- El nombre canónico pasa por el **deduplicado por familia**, así que si en la cartera ya
  hay un producto con ese nombre se reutiliza en vez de crear un duplicado.
- Los productos que no se vinculan **conservan el comportamiento anterior**: el código del
  CSV si lo trae, o el del catálogo (el plan Naranja 2040 sigue con `0P00008571.F`).
- Los vínculos se envían tanto al **recálculo de la vista previa** (para que los totales
  reflejen que ese producto ya cotiza) como a la **confirmación**.
- Los vínculos, los tipos de cuenta y las exclusiones llegan como parámetros: `aplicar()`
  **sigue sin modificar el plan**, así que recalcular la vista previa da siempre el mismo
  resultado.

### Refactor interno

- El buscador, que estaba incrustado en `formProducto()`, se extrae a **`montaBuscador()`**,
  reutilizable desde el modal y desde la vista previa. Dentro del contenedor se busca por
  **clases** (`.bq`, `.bBuscar`, `.bRes`) en vez de por ids: el modal y la vista previa
  pueden estar a la vez en el DOM y los ids chocarían. **El modal se comporta igual**
  (mismos mensajes, mismas tarjetas, mismo relleno del formulario y misma ficha de
  Morningstar).

---

## V1.00 — 13 de octubre de 2026

Primera versión con control de versiones. Recoge todo lo construido hasta aquí.

### Base del proyecto

- Panel de patrimonio (Flask + JavaScript sin frameworks) con cuentas, productos,
  movimientos, valoraciones, panel de rendimiento, editor de datos y modo demo.
- **Blindaje del servidor local**: validación de `Host` (anti DNS rebinding) y de
  `Origin`/`Referer` en las escrituras (anti CSRF).
- **Escapado HTML unificado** en el navegador: un solo `escapar` y ~20 puntos de
  riesgo corregidos (XSS).
- **Suite de tests** de Python (`pytest`), aislada de `mis_datos`.
- **Docker + despliegue** en LXC detrás de Pangolin, con volumen de datos propio.

### Cartera y cálculos

- Modelo **cuentas vs. productos**: la cuenta guarda el dinero, el producto el activo.
- INVARIANTE: cada cuenta tiene su producto de efectivo 1:1.
- **Saldos frente a movimientos**: las cuentas de efectivo y deuda se siguen por
  saldos anotados; el resto, por movimientos.
- Métricas de **rentabilidad, TIR, plusvalía latente y realizado**, dividendos,
  intereses, impuestos y comisiones.
- **Rendimiento en dólares**: comparación con el S&P 500 y el MSCI World en su divisa.

### Importación

- **Importación de MyInvestor** (plantilla y pegado de texto).
- **Importación de Portfolio Performance**: cuentas, compras, ventas, dividendos,
  intereses, impuestos, comisiones, depósitos, retiradas y transferencias.
  - Tipos de PP que antes se descartaban en silencio, incluidos los **traspasos** y
    la **entrega entrante** (escisión).
  - **Catálogo de códigos** de los ETF y acciones que sí cotizan, más el código
    **Morningstar** cuando viene en el nombre del activo.
  - **Deduplicado de cuentas y productos** al reimportar.

### Importación: Fase 1 — una cuenta del CSV que en realidad es un producto

- En la vista previa se puede **cambiar el tipo** de cada cuenta detectada.
- Si se marca como `pensión`, `fondo`, `ETF`, `acción`, `cripto`, `bono` o
  `inmueble`, esa cuenta se convierte en **producto** y la cuenta pasa a ser su
  **monedero** de efectivo.
- El **plan de pensiones** se enlaza solo con Yahoo Finance (**`0P00008571.F`**) y
  se descarga su valor liquidativo desde la primera importación.
- **Emparejado de aportaciones**: cada compra que dejaría la cuenta en negativo
  recibe el ingreso que faltaba (PP a veces apunta el depósito días después), así
  que la cuenta no queda nunca en negativo y cierra en **0 €**. Se avisa en la
  vista previa de cuántos ingresos se han añadido.
- El plan de pensiones solo acumula **compras de participaciones**; no se le cuelan
  ingresos sueltos.

### Importación: Fase 2 — excluir cuentas y productos

- **Casilla «Importar»** en cada cuenta y cada producto de la vista previa, marcada
  por defecto, con un contador («X de Y cuentas se importarán»).
- Al desmarcar, **ni la entidad ni sus movimientos se importan**. La vista previa se
  **recalcula en el servidor** para ver el impacto real en los totales.
- **Cascada**: los productos que dependen de una cuenta excluida se excluyen solos
  (y se vuelven a marcar si se recupera la cuenta).
- ⚠️ **Excluir es «no lo importes ahora», nunca «bórralo»**: al reimportar con
  entidades excluidas se **conservan** sus movimientos ya importados, en vez de
  borrarlos con el barrido de la importación.

### Versionado y créditos

- **Versión visible** en la cabecera (bajo «Rumbo») y en la pestaña Ayuda.
- `CHANGELOG.md` (este fichero) y sistema de versiones descrito arriba.
- **Limpieza de las menciones comerciales** al creador original: fuera el crédito
  del pie, la tarjeta flotante de suscripción y el botón «Suscribirme».
- En la pestaña Ayuda queda una **mención de origen**: Rumbo es una adaptación de
  la herramienta original creada por **Dani Dominguez Quant**, con enlace a su
  canal como agradecimiento (sin llamada a la acción).
- Los enlaces de GitHub apuntan ya al **repositorio propio**
  ([daesdel/rumbo](https://github.com/daesdel/rumbo)), y se mantiene el enlace al
  **proyecto original** ([danidm98/rumbo](https://github.com/danidm98/rumbo)).
