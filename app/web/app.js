/* ============================================================
   app.js  ·  Dashboard de patrimonio
   ============================================================ */
(function () {
  "use strict";

  let D = window.DATOS;
  const $ = s => document.querySelector(s);
  const raiz = document.documentElement;
  const esc = window.escapar;   // escapado unificado (está en graficos.js)

  const recuerda = {
    lee(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    guarda(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* da igual */ } },
  };

  /** Para buscar: sin mayúsculas, sin tildes («accion» encuentra «Acción») y con
      los espacios de más colapsados.
      El orden de la expresión es a propósito: test_web_escape.py vigila el arranque
      del escapador, y una comparación con null por delante lo confundiría. */
  function norm(s) {
    return (s == null ? "" : String(s)).toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ").trim();
  }

  // ?tab=rendimiento&tema=claro abre directamente esa pestaña con ese tema.
  const qs = new URLSearchParams(location.search);
  if (qs.get("tab")) recuerda.guarda("patrimonio.tab", qs.get("tab"));
  if (qs.get("tema")) recuerda.guarda("patrimonio.tema", qs.get("tema"));

  // El tema (claro u oscuro) se aplica siempre, también con la cartera vacía.
  const temaGuardado = recuerda.lee("patrimonio.tema");
  if (temaGuardado) raiz.dataset.tema = temaGuardado;
  const cambiaTema = () => {
    raiz.dataset.tema = raiz.dataset.tema === "claro" ? "oscuro" : "claro";
    recuerda.guarda("patrimonio.tema", raiz.dataset.tema);
  };

  if (!D) {
    $("#btnTema").onclick = cambiaTema;
    // Cartera vacía: solo se enseña «Mis datos», para empezar a meter productos.
    document.body.classList.add("sinDatos");
    document.querySelectorAll("#tabs button").forEach(b =>
      b.setAttribute("aria-selected", String(b.dataset.tab === "datos")));
    document.querySelectorAll(".panel").forEach(p => { p.hidden = p.id !== "tab-datos"; });
    document.querySelectorAll(".aviso-legal, #bannerDemo").forEach(el => { el.hidden = true; });
    document.querySelectorAll("#tabs button").forEach(b => {
      b.onclick = () => {
        document.querySelectorAll("#tabs button").forEach(x => x.setAttribute("aria-selected", String(x === b)));
        document.querySelectorAll(".panel").forEach(p => { p.hidden = p.id !== "tab-" + b.dataset.tab; });
      };
    });
    return;
  }

  const estado = {
    tab: "patrimonio",
    rango: "1a",                    // y se recuerda (ver «rangos guardados» más abajo)
    varRango: "30",                 // ventana activa del bloque de variación (30 días)
    rangoFondo: "1a",
    rangoAnual: "1a",               // y se recuerda
    rangoCompara: "1a",
    anioFiscal: null,             // año elegido en Fiscalidad (por defecto, el actual)
    rangoComp: "1a",
    vista: "apilado",
    metrica: "patrimonio",          // qué se dibuja en la vista «Total»
    dist: "clase",
    fondo: null,
    buscaFondos: "",
    // Productos: «todos» (incluye los que no están en cartera y los vendidos) o «con»
    // (solo los que tienen posición). Se recuerda, como los demás filtros.
    filtroFondos: recuerda.lee("productos.filtro") === "con" ? "con" : "todos",
    serieDetalle: "posicion",
    mes: (D.resumenMensual || []).length - 1,
    anual: "mia",
    tablaFiltro: "todos",
    ordenTabla: { col: "fecha", desc: true },
    btcVivo: null,
    compRef: recuerda.lee("patrimonio.compRef") || "mundo",
    // «Comparar con»: todo el patrimonio («total», con la caja) o solo la parte
    // invertida («inv», los mismos productos que el índice TWR). Se recuerda.
    compAlcance: recuerda.lee("patrimonio.compAlcance") === "inv" ? "inv" : "total",
    ocultos: new Set(),
    // Filtros globales del panel: [Total · David · Gina · Compartido] × [Global · EUR · USD]
    prop: recuerda.lee("patrimonio.prop") || "total",
    mon: recuerda.lee("patrimonio.mon") || "global",
    // Moneda en la que se MUESTRAN las cifras (los datos se convierten al pintar).
    vis: recuerda.lee("patrimonio.vis") === "USD" ? "USD" : "EUR",
    // Periodo de la pestaña «Periodo»: últimos X días, año Y o dos fechas.
    periodo: recuerda.lee("patrimonio.periodo") || "u30",
    perDesde: recuerda.lee("patrimonio.perDesde") || "",
    perHasta: recuerda.lee("patrimonio.perHasta") || "",
  };
  G.setMoneda(estado.vis);

  /* ----------------------------------------------------------------
     Moneda de visualización: todo se puede ver en euros (por defecto)
     o en dólares. Cada cifra se convierte con el cambio del día al que
     pertenece: lo de HOY con el cambio de hoy y lo que pasó en UN DÍA
     (aportes, flujos) con el cambio de ese día. Así una compra en dólares
     vista en euros muestra los euros que costó y los que vale hoy (con el
     riesgo de cambio), y vista en dólares devuelve sus dólares exactos.
     Al revés también: una compra en euros vista en dólares enseña lo que
     ha ganado o perdido el cambio.
     ---------------------------------------------------------------- */
  const enUSD = () => estado.vis === "USD";
  const red2 = v => Math.round(v * 100) / 100;
  let convUSD = new WeakMap();          // conversión cacheada por producto
  let mapaIdx = null, mapaMeses = null; // fecha -> índice, mes -> último índice
  const reiniciaConv = () => { convUSD = new WeakMap(); mapaIdx = null; mapaMeses = null; };
  function idxFecha(f) {
    if (!mapaIdx) { mapaIdx = new Map(); D.fechas.forEach((x, i) => mapaIdx.set(x, i)); }
    const i = mapaIdx.get(f);
    return i === undefined ? -1 : i;
  }
  function ultimoIdxMes(ym) {
    if (!mapaMeses) { mapaMeses = new Map(); D.fechas.forEach((x, i) => mapaMeses.set(x.slice(0, 7), i)); }
    const i = mapaMeses.get(ym);
    return i === undefined ? D.fechas.length - 1 : i;
  }
  /** Dólares por euro en el día i, con el cambio actual de respaldo.
      La serie del motor viene del par USDEUR (euros por dólar, el mismo que usa para
      pasar dólares a euros): aquí se usa su recíproco exacto, así la ida y la vuelta
      de cada importe cuadran al céntimo. fx.EURUSD es ese mismo cambio de hoy. */
  function fxEn(i) {
    if (!enUSD()) return 1;
    const s = D.fxSerie || [];
    let t = null;
    if (i >= 0) for (let k = Math.min(i, s.length - 1); k >= 0; k--) { if (s[k] != null) { t = s[k]; break; } }
    if (t == null) for (let k = 0; k < s.length; k++) { if (s[k] != null) { t = s[k]; break; } }
    if (t == null) t = (D.fx && D.fx.EURUSD) || null;
    return t || 1;
  }
  const fxHoy = () => fxEn(D.fechas.length - 1);
  const convAhora = v => (v == null || !enUSD()) ? v : red2(v * fxHoy());
  /** Dólares por euro del día en que ocurrió algo (aportes y flujos). */
  function fxFecha(f) {
    const i = idxFecha(f);
    return fxEn(i >= 0 ? i : (f < D.fechas[0] ? 0 : D.fechas.length - 1));
  }
  /** Ver la cartera en otra divisa es una REEXPRESIÓN de toda la historia en esa
      moneda: cada valor se convierte con el cambio de SU día y cada aporte con el
      cambio del día en que se hizo. Así las cifras de las dos monedas cuadran: una
      compra en dólares vale hoy los mismos dólares en la vista en dólares, y en la
      vista en euros muestra los euros que costó y los que vale (riesgo de cambio). */
  function convSerie(arr) {
    if (!arr || !enUSD()) return arr;
    return arr.map((v, i) => v == null ? null : red2(v * fxEn(i)));
  }
  /** El aportado es una suma de flujos: se convierte por INCREMENTOS (cada nuevo
      aporte con el cambio de su día), no multiplicando el total entero, o el dinero
      «metido» cambiaría de valor cada día sin que entre ni salga nada. */
  function convApSerie(arr) {
    if (!arr || !enUSD()) return arr;
    let ant = null, acc = null;
    return arr.map((v, i) => {
      if (v == null) return null;
      acc = ant == null ? red2(v * fxEn(i)) : red2(acc + (v - ant) * fxEn(i));
      ant = v;
      return acc;
    });
  }
  /** Factor para convertir un total de flujos (realizado, dividendos…): el cambio
      medio de los flujos del producto ponderado por su importe. Así un producto en
      dólares sigue enseñando sus dólares en la vista en dólares, y en euros pasa
      por los euros que valían esos flujos cuando ocurrieron. */
  function factorFlujos(p) {
    if (!enUSD()) return 1;
    let num = 0, den = 0;
    (p.flujos || []).forEach(([f, v]) => {
      const a = Math.abs(v || 0);
      if (a) { num += a * fxFecha(f); den += a; }
    });
    return den ? num / den : fxHoy();
  }

  /** Copia del producto con sus cifras en la moneda de visualización (cacheada).
      Criterio único: lo que vale HOY (valor, precio) con el cambio de hoy; lo que
      pasó EN UN DÍA (aportes, flujos) con el cambio de ese día. */
  function baseConv(p) {
    if (!enUSD() || p._conv) return p;      // idempotente: no convertir dos veces
    let c = convUSD.get(p);
    if (c) return c;
    c = Object.assign({}, p, { _conv: true });
    c.valor = convAhora(p.valor);
    ["precioActual", "nav"].forEach(k => { if (p[k] != null) c[k] = convAhora(p[k]); });
    const kf = factorFlujos(p);
    ["realizado", "dividendos", "intereses", "impuestosPagados"]
      .forEach(k => { if (p[k] != null) c[k] = red2(p[k] * kf); });
    if (p.serie) c.serie = convSerie(p.serie);
    if (p.navSerie) c.navSerie = convSerie(p.navSerie);   // valor liquidativo, sin unidades
    if (p.serieAportado) c.serieAportado = convApSerie(p.serieAportado);
    // El aportado sale de su curva ya convertida: así cada aporte va con el cambio
    // del día en que se hizo (un depósito en dólares sigue siendo los dólares que
    // metiste) y la rentabilidad en USD incluye el efecto del cambio, como la de EUR.
    c.aportado = p.aportado;
    if (p.aportado != null) {
      const ap = c.serieAportado ? c.serieAportado.reduce((a, v) => (v == null ? a : v), null) : null;
      c.aportado = ap != null ? ap : convAhora(p.aportado);
      if (p.precioMedio != null && p.titulos) c.precioMedio = c.aportado / p.titulos;
      else if (p.precioMedio != null) c.precioMedio = convAhora(p.precioMedio);
    }
    // Un flujo (compra, venta, dividendo…) se convierte con el cambio de su día.
    if (p.flujos) c.flujos = p.flujos.map(([f, v]) => [f, red2(v * fxFecha(f))]);
    if (p.aportaciones) c.aportaciones = p.aportaciones.map(a => Object.assign({}, a, {
      importe: a.importe != null ? red2(a.importe * fxFecha(a.fecha)) : null,
      valor: a.valor != null ? convAhora(a.valor) : null,
    }));
    if (p.tramos) {
      const t = Object.assign({}, p.tramos);
      ["p33", "p67", "min", "max", "mediana"].forEach(k => { if (t[k] != null) t[k] = convAhora(t[k]); });
      c.tramos = t;
    }
    convUSD.set(p, c);
    return c;
  }

  /* ----------------------------------------------------------------
     Secciones que el motor calcula con TODA la cartera (rentabilidad anual,
     comparador de riesgo, «¿y si lo hubieras metido en un indexado?» y
     comisiones). Aquí se vuelven a montar con los filtros puestos, para que
     al elegir propietario, divisa u ocultar componentes cambien también ellas.
     Sin filtros se usan los datos tal cual los mandó el motor.
     ---------------------------------------------------------------- */
  /** Los datos en crudo (sin convertir a la divisa de vista) ya filtrados. */
  function crudos(lista) {
    const out = [];
    lista.forEach(p => {
      if (!pasaMoneda(p)) return;
      const f = factorDe(p);
      if (f <= 1e-9) return;
      if (estado.ocultos.has(p.id)) return;
      out.push(f === 1 ? p : escala(p, f));
    });
    return out;
  }
  const r4 = v => (v == null ? null : Math.round(v * 10000) / 10000);
  const r2 = v => (v == null ? null : Math.round(v * 100) / 100);

  /** Índice encadenado (base 100), limpio del efecto de cuándo entra el dinero.
      Espejo exacto de motor.indice_twr(): antes del primer día con datos no existe
      (null), para que la serie no arranque años antes de que hubiera cartera. */
  function indiceTWR(valores, flujos) {
    const out = [];
    let ant = null, nivel = 100;
    for (let i = 0; i < valores.length; i++) {
      const v = valores[i];
      const f = i < flujos.length ? flujos[i] : 0;
      if (v == null) { out.push(ant == null ? null : nivel); continue; }
      if (ant == null || ant <= 1) { if (f > 0) nivel *= Math.max(v / f, 0.05); }
      else nivel *= 1 + Math.max((v - f) / ant - 1, -0.95);
      out.push(nivel);
      ant = v;
    }
    return out;
  }

  /** Índice de TU cartera con los filtros y la divisa de vista puestos (sin filtros y
      en euros, el del motor). En dólares se vuelve a montar aquí con cada valor
      convertido por el cambio de SU día: así la rentabilidad y el riesgo son los de
      verdad en dólares, no los de euros con otro símbolo. */
  function idxCartera() {
    if (!filtrando() && !enUSD()) {
      const real = (D.comparador || []).find(x => x.real);
      return real && real.indice ? real.indice : null;
    }
    const n = D.fechas.length;
    const lista = crudos(D.productos)
      .filter(p => p.origen === "csv" || p.origen === "ordenes")
      .map(p => enUSD() ? baseConv(p) : p);
    if (!lista.length) return null;
    const serie = new Array(n).fill(null), fl = new Array(n).fill(0);
    let hay = false;
    lista.forEach(p => {
      const s = p.serie || [];
      for (let i = 0; i < n; i++) if (s[i] != null) { serie[i] = (serie[i] || 0) + s[i]; hay = true; }
      (p.flujos || []).forEach(([f, v]) => { const i = idxFecha(f); if (i >= 0) fl[i] -= v; });
    });
    return hay ? indiceTWR(serie, fl) : null;
  }

  /** «Comprar y mantener» con pesos fijos, base 100 (espejo de motor.indice_pesos()).
      Con la divisa de vista puesta, cada valor liquidativo va con el cambio de su día. */
  function indicePesos(pesos) {
    const n = D.fechas.length;
    const tot = Object.values(pesos).reduce((a, b) => a + b, 0);
    if (!tot) return null;
    const todos = TODOS();
    const navs = {};
    for (const pid of Object.keys(pesos)) {
      const p = todos.find(x => x.id === pid);
      if (!p || !p.navSerie) return null;
      navs[pid] = p.navSerie;
    }
    let i0 = -1;
    for (let i = 0; i < n && i0 < 0; i++) {
      if (Object.keys(navs).every(k => navs[k][i])) i0 = i;
    }
    if (i0 < 0) return null;
    const out = new Array(n).fill(null), ult = {};
    Object.keys(navs).forEach(k => { ult[k] = navs[k][i0]; });
    for (let i = i0; i < n; i++) {
      let s = 0;
      for (const [k, peso] of Object.entries(pesos)) {
        const v = navs[k][i] || ult[k];
        ult[k] = v;
        s += (peso / tot) * v / navs[k][i0];
      }
      out[i] = Math.round(s * 100 * 10000) / 10000;
    }
    return out;
  }

  /** Índice TWR de un producto (espejo de motor: idx_prod). */
  function indiceProducto(p) {
    const n = D.fechas.length;
    const fl = new Array(n).fill(0);
    (p.flujos || []).forEach(([f, v]) => { const i = idxFecha(f); if (i >= 0) fl[i] -= v; });
    return indiceTWR(p.serie || [], fl);
  }

  /** Rentabilidad por año de cada producto, recalculada con la divisa de vista
      (espejo de motor.rentabilidadAnual.porProducto). */
  function rentAnualProductos(lista, anos) {
    const f = D.fechas, n = f.length;
    const porProducto = {}, desde = {};
    lista.forEach(p => {
      const s = p.serie || [];
      const i0 = s.findIndex(v => v != null);
      const ix = indiceProducto(p);
      porProducto[p.id] = [];
      desde[p.id] = [];
      anos.forEach(ano => {
        let ini = -1, fin = -1;
        for (let i = 0; i < n; i++) if (f[i].slice(0, 4) === ano) { if (ini < 0) ini = i; fin = i; }
        const finV = (fin >= 0 && i0 >= 0) ? ix[fin] : null;
        if (fin < 0 || i0 < 0 || i0 > fin || finV == null) {
          porProducto[p.id].push(null); desde[p.id].push(null); return;
        }
        const baseAno = ini - 1;
        const empiezaAqui = baseAno < 0 || i0 > baseAno;
        let b = 100;
        if (!empiezaAqui) {
          b = null;
          for (let k = baseAno; k >= 0; k--) if (ix[k] != null) { b = ix[k]; break; }
          if (b == null) b = 100;
        }
        porProducto[p.id].push(b ? r4(finV / b - 1) : null);
        desde[p.id].push(empiezaAqui ? f[i0] : null);
      });
    });
    return { porProducto, desde };
  }

  /** Rentabilidad por año natural de un índice (espejo de rentabilidadAnual.cartera). */
  function rentAnualDe(idx, anos) {
    if (!idx) return null;
    const f = D.fechas;
    // Base: el último nivel del índice antes de ese año; si la cartera empezó ese año
    // (antes no existía), 100, que es donde arranca el índice.
    const baseDe = ini => {
      for (let k = ini - 1; k >= 0; k--) if (idx[k] != null) return idx[k];
      return 100;
    };
    return anos.map(ano => {
      let ini = -1, fin = -1;
      for (let i = 0; i < f.length; i++) if (f[i].slice(0, 4) === ano) { if (ini < 0) ini = i; fin = i; }
      if (fin < 0 || idx[fin] == null) return null;
      const b = baseDe(ini);
      return b ? r4(idx[fin] / b - 1) : null;
    });
  }

  /** Riesgo y rentabilidad de un índice (espejo de motor.metricas_indice). */
  function metricasIndice(idx, rf) {
    if (!idx) return null;
    const pts = [];
    idx.forEach((v, i) => { if (v) pts.push(i); });
    if (pts.length < 30) return null;
    const i0 = pts[0], i1 = pts[pts.length - 1];
    const dias = (Date.parse(D.fechas[i1]) - Date.parse(D.fechas[i0])) / 864e5;
    const anos = dias / 365.25;
    const rent = idx[i1] / idx[i0] - 1;
    const cagr = anos > 0.15 ? Math.pow(idx[i1] / idx[i0], 1 / anos) - 1 : null;
    const rs = [];
    let ant = null;
    for (let i = i0; i <= i1; i++) {
      const wd = new Date(D.fechas[i] + "T00:00:00Z").getUTCDay();
      if (wd === 0 || wd === 6 || !idx[i]) continue;
      if (ant) rs.push(idx[i] / ant - 1);
      ant = idx[i];
    }
    let vol = null;
    if (rs.length > 20) {
      const mu = rs.reduce((a, b) => a + b, 0) / rs.length;
      vol = Math.sqrt(rs.reduce((a, b) => a + (b - mu) * (b - mu), 0) / (rs.length - 1)) * Math.sqrt(252);
    }
    let pico = 0, dd = 0;
    for (let i = i0; i <= i1; i++) {
      if (!idx[i]) continue;
      pico = Math.max(pico, idx[i]);
      dd = Math.min(dd, idx[i] / pico - 1);
    }
    return {
      rentTotal: r4(rent), cagr: r4(cagr), vol: r4(vol),
      sharpe: cagr != null && vol && rf != null ? r4((cagr - rf) / vol) : null,
      maxDD: r4(dd), desde: D.fechas[i0], hasta: D.fechas[i1],
    };
  }

  /* ---------------------------------------------- ¿y si lo hubieras metido en un indexado? */
  /** El comparador del motor, recalculado con los filtros puestos. */
  function comparacionFiltrada() {
    const inv = estado.compAlcance === "inv";
    const base = inv ? D.comparacionInvertida : D.comparacion;
    if (!base || !base.referencias || !base.referencias.length) return base;
    if (!filtrando()) return base;
    const n = D.fechas.length;
    // Igual que el motor: lo visible y las entradas y salidas de dinero (los cambios
    // de la curva de aportado). Con «Invertido», solo los productos: ni cuentas de
    // efectivo (D.otrosActivos) ni deudas (D.pasivos).
    const conAp = inv ? crudos(D.productos)
                      : crudos(D.productos).concat(crudos(D.otrosActivos || []));
    const tuya = new Array(n).fill(0), ap = new Array(n).fill(0);
    (inv ? conAp : conAp.concat(crudos(D.pasivos || []))).forEach(p => {
      const s = p.serie || [];
      for (let i = 0; i < n; i++) if (s[i] != null) tuya[i] += s[i];
    });
    conAp.forEach(p => {
      const a = p.serieAportado || [];
      for (let i = 0; i < n; i++) if (a[i] != null) ap[i] += a[i];
    });
    const flujo = new Array(n).fill(0);
    let hayFlujo = false;
    for (let i = 1; i < n; i++) {
      const dif = (ap[i] || 0) - (ap[i - 1] || 0);
      if (Math.abs(dif) >= 0.005) { flujo[i] = dif; hayFlujo = true; }
    }
    if (!hayFlujo) return null;
    let i0 = -1;
    for (let i = 0; i < n; i++) {
      tuya[i] = r2(tuya[i]);
      if (i0 < 0 && (tuya[i] || flujo[i])) i0 = i;
    }
    if (i0 < 0) return null;
    const aportado = [];
    for (let i = 0; i < n; i++) aportado.push(i >= i0 ? r2(ap[i]) : null);
    const flujosC = [];
    for (let i = 0; i < n; i++) if (flujo[i]) flujosC.push({ t: Date.parse(D.fechas[i]), v: -flujo[i] });
    const cierre = Date.parse(D.fechaExtracto);
    const refs = [];
    base.referencias.forEach(r => {
      const piezas = r.piezas;
      if (!piezas) { refs.push(r); return; }       // cálculo viejo guardado: nos quedamos con el suyo
      const primeros = piezas.map(p => p.precios.find(v => v) || null);
      if (primeros.some(v => v == null)) return;
      const unidades = piezas.map(() => 0);
      const serie = [];
      let antes = false;
      for (let i = 0; i < n; i++) {
        const prHoy = piezas.map((p, k) => p.precios[i] || primeros[k]);
        if (flujo[i]) {
          antes = antes || piezas.some((p, k) => p.precios[i] == null);
          for (let k = 0; k < piezas.length; k++) unidades[k] += flujo[i] * piezas[k].peso / prHoy[k];
        }
        const val = piezas.reduce((a, p, k) => a + unidades[k] * prHoy[k], 0);
        serie.push(i >= i0 ? r2(val) : null);
      }
      const final = serie[n - 1];
      refs.push({
        id: r.id, nombre: r.nombre, detalle: r.detalle, serie, valor: final,
        tir: xirr(flujosC.concat([{ t: cierre, v: final }])),
        // Los precios de cada pieza viajan también aquí: sin ellos no se puede
        // sembrar la comparación de un periodo cuando hay filtros puestos.
        piezas: piezas,
        aviso: antes ? "Tienes aportaciones anteriores a los precios de esta referencia: " +
                       "para esas se usa su primer precio conocido." : null,
      });
    });
    if (!refs.length) return null;
    return {
      desde: D.fechas[i0], tuya: tuya.map((v, i) => i >= i0 ? v : null), aportado,
      tuValor: tuya[n - 1],
      tuTir: xirr(flujosC.concat([{ t: cierre, v: tuya[n - 1] }])),
      referencias: refs,
    };
  }

  function pintaComparacion() {
    const sec = $("#seccionComparar");
    const inv = estado.compAlcance === "inv";
    // «Comparar con: Total | Invertido»: solo afecta a esta comparación (su serie,
    // sus flujos y su siembra). El TWR, El mes y Periodo no lo miran.
    pintaSegm($("#segComparaAlcance"),
      [{ id: "total", et: "Total" }, { id: "inv", et: "Invertido" }],
      estado.compAlcance, id => {
        estado.compAlcance = id;
        recuerda.guarda("patrimonio.compAlcance", id);
        pintaComparacion();
      });
    const C = comparacionFiltrada();
    if (!sec) return;
    if (!C || !C.referencias.length) {
      // Sin el campo, los datos los calculó una versión anterior de la app (que sigue abierta).
      $("#compTitular").innerHTML = !C && filtrando()
        ? '<p class="vacio">Con estos filtros no queda ninguna compra anotada, así que no hay nada que comparar. Quita el filtro de arriba para ver la comparación completa.</p>'
        : "comparacion" in D
        ? '<p class="vacio">Aparecerá cuando tengas compras anotadas.</p>'
        : '<p class="vacio">Cierra la ventana negra de la app y vuelve a abrirla para calcular esta sección.</p>';
      $("#compRef").innerHTML = "";
      $("#grafComparacion").innerHTML = "";
      return;
    }
    if (!C.referencias.some(r => r.id === estado.compRef)) estado.compRef = C.referencias[0].id;
    const r = C.referencias.find(x => x.id === estado.compRef);
    const segm = $("#compRef");
    segm.innerHTML = "";
    C.referencias.forEach(x => {
      const b = document.createElement("button");
      b.textContent = x.nombre;
      b.setAttribute("aria-pressed", String(x.id === r.id));
      b.onclick = () => { estado.compRef = x.id; recuerda.guarda("patrimonio.compRef", x.id); pintaComparacion(); };
      segm.appendChild(b);
    });
    const dif = C.tuValor - r.valor;
    const pct = r.valor ? dif / r.valor : 0;
    const igual = Math.abs(pct) < 0.005;
    const nom = esc(r.nombre);   // nombre de la referencia (puede ser tuyo)
    // Las tres series y las cajas se pasan a la moneda de visualización. El
    // aportado se arma con las curvas de cada componente (igual que en la pestaña
    // Patrimonio): si se convirtiera la curva ya sumada del motor, cada aporte no
    // iría con el cambio de su día y las cifras no cuadrarían entre pestañas.
    const nAp = D.fechas.length;
    const curvaAp = new Array(nAp).fill(null);
    (inv ? crudos(D.productos)
         : crudos(D.productos).concat(crudos(D.otrosActivos || []))).forEach(p => {
      const s = p.serieAportado;
      // Sin coste registrado (una posición vendida del todo) se queda fuera, igual
      // que en la pestaña Patrimonio: así el aportado cuadra entre las dos.
      if (!s || p.aportado == null) return;
      for (let i = 0; i < nAp; i++) if (s[i] != null) curvaAp[i] = (curvaAp[i] || 0) + s[i];
    });
    const apConv = convApSerie(curvaAp);
    // ---- El periodo manda: la comparación se hace «como si al empezar el periodo
    // hubieras pasado TODO al índice y siguieras con las mismas aportaciones». ----
    const nTodo = D.fechas.length;
    const [i0p, i1p] = ventanaDe(estado.rangoCompara);
    const esTodo = estado.rangoCompara === "todo";
    const apDe = i => i >= 0 && i < apConv.length && apConv[i] != null ? apConv[i] : 0;
    const flujoDe = i => {
      const a = C.aportado || [];
      return (a[i] || 0) - (i > 0 ? (a[i - 1] || 0) : 0);
    };
    // Capital inicial: el valor al cierre del día anterior al periodo. Con «Todo»
    // no hay día anterior y vale 0: así salen exactamente las cifras de siempre.
    const capitalIni = i0p > 0 ? (C.tuya[i0p - 1] || 0) : 0;
    // Serie sembrada del índice para el periodo (null si no hay precios).
    let seriePeriodo = null;
    if (r.piezas && r.piezas.length && i1p >= i0p) {
      const piezas = r.piezas;
      const primeros = piezas.map(pz => pz.precios.find(v => v) || null);
      if (!primeros.some(v => v == null)) {
        const iBase = Math.max(0, i0p - 1);
        const prBase = piezas.map((pz, k) => pz.precios[iBase] || primeros[k]);
        const unidades = piezas.map((pz, k) => capitalIni > 0 ? capitalIni * pz.peso / prBase[k] : 0);
        const serie = new Array(nTodo).fill(null);
        for (let i = i0p; i < nTodo; i++) {
          const prHoy = piezas.map((pz, k) => pz.precios[i] || prBase[k] || primeros[k]);
          const f = flujoDe(i);
          if (Math.abs(f) >= 0.005) piezas.forEach((pz, k) => { unidades[k] += f * pz.peso / prHoy[k]; });
          serie[i] = r2(unidades.reduce((a, u, k) => a + u * prHoy[k], 0));
        }
        seriePeriodo = serie;
      }
    }
    // Con «Todo» se usan TAL CUAL los valores del motor: su simulación se hizo con
    // los flujos sin redondear y reconstruirla aquí daría céntimos de diferencia.
    // Para el resto de periodos la siembra es la única forma de empezar «desde el
    // principio del periodo», y ahí sí vale la reconstrucción.
    const refPeriodo = esTodo ? r.valor : (seriePeriodo ? seriePeriodo[i1p] : r.valor);
    const apHoy = apDe(i1p) - apDe(i0p - 1);          //aportado NETO del periodo
    const tuV = convAhora(C.tuValor), refV = convAhora(refPeriodo);
    // En dólares la TIR se recalcula: cada entrada de dinero con el cambio de su día
    // y el valor final con el de hoy. En euros vale la del motor (o la del filtro).
    const flujosTIR = (() => {
      if (!enUSD()) return null;
      const ap = C.aportado || [];
      const fl = [];
      for (let i = 0; i < ap.length; i++) {
        const dA = (ap[i] || 0) - (i > 0 ? (ap[i - 1] || 0) : 0);
        if (Math.abs(dA) >= 0.005) fl.push({ t: Date.parse(D.fechas[i]), v: -red2(dA * fxEn(i)) });
      }
      return fl;
    })();
    const tirDe = (base, fin) => {
      if (!flujosTIR || !flujosTIR.length) return base;
      const t = xirr(flujosTIR.concat([{ t: Date.parse(D.fechaExtracto), v: red2(fin * fxHoy()) }]));
      return t != null ? t : base;
    };
    const difM = tuV - refV;
    // Los dos porcentajes del texto original, con el mismo denominador que tenían:
    // «por delante» va sobre lo que daría el índice; «tendrías más», sobre lo que
    // tienes tú. Cambiarlos movería las cifras de «Todo», que deben ser idénticas.
    const pctRef = refV ? difM / refV : 0;
    const pctTu = tuV ? -difM / tuV : 0;
    const veredicto = !esTodo && !seriePeriodo ? "Sin datos para este periodo."
      : igual ? `Vas prácticamente igual que el ${nom}${esTodo ? "" : " en este periodo"}.`
      : difM > 0 ? `Vas ${G.fmtEur(Math.abs(difM))} por delante del ${nom}${esTodo ? "" : " en este periodo"} (${G.fmtPctSigno(pctRef, 1)}).`
      : `Con el ${nom} tendrías ${G.fmtEur(Math.abs(difM))} más${esTodo ? "" : " en este periodo"} (${G.fmtPctSigno(pctTu, 1)}).`;
    const caja = (et, v, extra, cls = "") => `<div class="compCaja ${cls}"><span>${et}</span><b>${v}</b>${extra ? `<small>${extra}</small>` : ""}</div>`;
    const etqPeriodo = esTodo ? "en todo el periodo" : "en el periodo elegido";
    $("#compTitular").innerHTML =
      caja("Tú tienes hoy", G.fmtEur(tuV),
           esTodo ? `TIR ${G.fmtPctSigno(tirDe(C.tuTir, C.tuValor), 1)} · ${inv ? "valor actual de tu parte invertida" : "valor actual de tu cartera"}`
                  : `${inv ? "valor actual de tu parte invertida" : "valor actual de tu cartera"} (no depende del periodo)`) +
      caja(`Con el ${nom} tendrías`, (!esTodo && !seriePeriodo) ? "—" : G.fmtEur(refV),
           esTodo ? `TIR ${G.fmtPctSigno(tirDe(r.tir, r.valor), 1)} · ${etqPeriodo}`
                  : `${etqPeriodo}: ${inv ? "con todo lo invertido" : "con todo tu dinero"} en el ${nom}`) +
      caja("Has puesto de tu bolsillo", G.fmtEur(apHoy), `compras menos ventas · ${etqPeriodo}`) +
      caja("Veredicto", veredicto, "", "veredicto");
    const i0c = i0p;
    G.multiLinea($("#grafComparacion"), {
      fechas: D.fechas.slice(i0c), alto: 300,
      series: [
        { nombre: inv ? "Tu parte invertida" : "Tu cartera", valores: convSerie(C.tuya).slice(i0c), color: G.css("--s1"), destacado: true },
        { nombre: "Con el " + r.nombre, valores: convSerie(esTodo ? r.serie : (seriePeriodo || r.serie)).slice(i0c), color: G.css("--s2") },
        { nombre: "Tu dinero puesto", valores: apConv.slice(i0c), color: G.css("--tinta3") },
      ],
      formatoY: v => G.fmtEurCorto(v),
      formatoValor: v => G.fmtEur(v, 0),
      desdeCero: estado.rangoCompara === "todo",
    });
    const ley = (c, t) => `<span class="leyItem"><i style="background:${G.css(c)}"></i>${esc(t)}</span>`;
    $("#compNota").innerHTML = `<span class="leyComp">${ley("--s1", inv ? "Tu parte invertida" : "Tu cartera")}${ley("--s2", "Con el " + r.nombre)}${ley("--tinta3", "Tu dinero puesto")}</span>
      ${esc(r.detalle)} ${inv
        ? "Se compara con <b>solo la parte invertida</b> (productos; sin cuentas de efectivo ni deudas)"
        : "Se compara con <b>todo tu patrimonio</b> (productos, cuentas de efectivo y lo que valoras a mano)"},
      con las entradas y salidas de dinero que has anotado, desde el ${G.fmtFecha(C.desde)}:
      ${inv ? "el mismo perimetro que el TWR" : "las cifras cuadran con las de la pestaña Patrimonio"}. Sin impuestos ni comisiones de compra.
      <br><b>El TWR de arriba es siempre de la parte invertida. Si comparas en «Total», el hueco incluye el efecto de la caja.</b>
      ${filtrando() ? "<br><b>Con los filtros de arriba aplicados</b>: solo entran los componentes que estás viendo." : ""}
      ${(() => {
        const rangoSel = RANGOS.find(x => x.id === estado.rangoCompara);
        const diasP = rangoSel && rangoSel.dias;
        if (diasP && i0p === 0 && (nTodo - 1 - diasP) < 0) {
          return `<br><b>${esc(rangoSel.et)} es más largo que tu historial:</b> solo hay datos desde el ` +
                 `${G.fmtFecha(D.fechas[0])}, así que la comparación va de ahí en adelante.`;
        }
        if (!esTodo && !seriePeriodo) {
          return "<br><b>Sin datos para este periodo:</b> no hay precios de esta referencia para esas fechas.";
        }
        return "";
      })()}
      ${r.aviso ? "<br>" + esc(r.aviso) : ""}`;
  }

  /* ---------------------------------------------- Fiscalidad */
  // La vista fiscal sale de lo que ya tiene el panel: las ventas FIFO de cada producto
  // (ventas[]) y las rentas por año (dividendos, intereses y retenciones). Todavía no
  // hay modelo nuevo: las decisiones manuales (qué pérdida se compensa, país de la
  // retención, regla de los 2 meses) llegan en las sesiones siguientes.
  const PAIS_TICKER = { PA: "FR", DE: "DE", F: "DE", MI: "IT", MC: "ES", L: "GB",
                        MU: "DE", HA: "DE", AS: "NL", BR: "BE", SW: "CH", VX: "CH", LS: "PT" };
  const PAIS_BROKER = { "Trade Republic": "DE", "MyInvestor": "ES", "ING": "ES" };

  /** País del emisor deducido del ISIN o del ticker (lo mismo que el CSV de la renta). */
  function paisSugeridoFiscal(p) {
    const id = String((p && p.identificador) || "").toUpperCase();
    if (/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(id)) return id.slice(0, 2);
    const cod = String((p && p.codigo) || "").trim();
    if (!cod) return "";
    if (cod.includes(".")) return PAIS_TICKER[cod.split(".").pop().toUpperCase()] || "";
    const t = (p && p.tipo) || "";
    return (t === "cripto" || t === "commodity") ? "" : "US";
  }

  /** Lo que hace falta por año: GPP (ventas), dividendos, intereses y retenciones. */
  function datosFiscales() {
    const anios = {};
    const F = y => (anios[String(y)] = anios[String(y)] || { gpp: 0, ventas: [], div: 0, inte: 0, ret: 0 });
    (D.productos || []).forEach(p => (p.ventas || []).forEach(v => {
      const y = String(v.fecha || "").slice(0, 4);
      if (!y) return;
      const f = F(y);
      f.gpp = r2(f.gpp + (Number(v.resultado) || 0));
      f.ventas.push({ fecha: v.fecha, producto: p, unidades: Number(v.unidades) || 0,
                      cobrado: Number(v.cobrado) || 0, coste: Number(v.coste) || 0,
                      resultado: Number(v.resultado) || 0 });
    }));
    const r = ((D.rentas || {}).eur) || {};
    const por = k => ((r[k] && r[k].porAnio) || []);
    por("dividendos").forEach(x => { F(x.anio).div = Number(x.total) || 0; });
    por("intereses").forEach(x => { F(x.anio).inte = Number(x.total) || 0; });
    por("impuestos").forEach(x => { F(x.anio).ret = Number(x.total) || 0; });
    return anios;
  }

  /** Arrastre de pérdidas con la regla del IRPF (los 4 años y el 25 % del RCM):
      un saldo negativo de GPP se compensa primero con el 25 % de los rendimientos de
      ese año; lo que quede, con los GPP positivos de los 4 años siguientes (del más
      antiguo al más nuevo) y, si sobra, con el 25 % de su RCM. Pasados 4 años caduca. */
  function arrastreFiscal(anios) {
    const claves = Object.keys(anios).map(Number).sort((a, b) => a - b);
    const pend = [];
    const paso = {};
    claves.forEach(y => {
      const f = anios[String(y)];
      const rcm = r2(f.div + f.inte);
      for (let i = pend.length - 1; i >= 0; i--) if (y - pend[i].anio > 4) pend.splice(i, 1);
      const capRcm = r2(0.25 * Math.max(rcm, 0));
      let compGpp = 0, compRcm = 0, nueva = 0;
      if (f.gpp > 0) {
        for (const p of pend) {
          const u = Math.min(p.queda, r2(f.gpp - compGpp));
          if (u <= 0.004) break;
          p.queda = r2(p.queda - u); compGpp = r2(compGpp + u);
        }
        if (compRcm < capRcm) {
          for (const p of pend) {
            if (p.queda <= 0.004) continue;
            const u = Math.min(p.queda, r2(capRcm - compRcm));
            if (u <= 0.004) break;
            p.queda = r2(p.queda - u); compRcm = r2(compRcm + u);
          }
        }
      } else if (f.gpp < 0) {
        nueva = r2(-f.gpp);
        if (capRcm > 0) {
          const u = Math.min(nueva, capRcm);
          nueva = r2(nueva - u); compRcm = u;
        }
        if (nueva > 0.004) pend.push({ anio: y, original: nueva, queda: nueva });
      }
      for (let i = pend.length - 1; i >= 0; i--) if (pend[i].queda <= 0.004) pend.splice(i, 1);
      paso[y] = { gpp: f.gpp, rcm, ret: f.ret, capRcm, compGpp, compRcm, nueva,
                  pend: pend.map(p => ({ anio: p.anio, original: p.original, queda: p.queda })) };
    });
    return { claves, paso, pend };
  }

  /** La Fiscalidad con las decisiones del usuario: la calcula el servidor con el bloque
      `fiscal` de cartera.json (compensaciones a mano, país de la retención, cotizado y
      aviso de la regla de 2 meses). Si no hay servidor (copia estática) se pinta la de
      S1, con el cálculo automático y sin ajustes. */
  async function pintaFiscalidad() {
    const cont = $("#fiscalPanel");
    if (!cont) return;
    let F = null;
    try {
      const r = await fetch("api/fiscal?_=" + Date.now());
      if (r.ok) F = await r.json();
    } catch (e) { F = null; }
    if (!F || !F.ok) { pintaFiscalidadLocal(); return; }
    const claves = (F.claves || []).map(Number);
    const actual = Number(String(D.fechaExtracto || "").slice(0, 4)) || claves[claves.length - 1] || 0;
    const lista = claves.slice();
    if (!lista.includes(actual)) lista.push(actual);
    lista.sort((a, b) => b - a);
    let y = Number(estado.anioFiscal);
    if (!lista.includes(y)) y = actual;
    estado.anioFiscal = y;
    const anio = F.anios[String(y)] || { gpp: 0, ventas: [], div: 0, inte: 0, ret: 0 };
    const paso = F.paso[String(y)] || { gpp: anio.gpp || 0, rcm: 0, capRcm: 0, compGpp: 0,
      compRcm: 0, nueva: 0, pend: [], manual: [], bloqueada: 0 };
    const rcm = r2((anio.div || 0) + (anio.inte || 0));
    const base = r2((Math.max(paso.gpp, 0) - paso.compGpp) + (rcm - paso.compRcm));
    const bloqueadas = F.bloqueadas || [];
    const porVenta = {};
    bloqueadas.forEach(b => { porVenta[b.venta_id] = b; });
    const caja = (et, v, extra) => `<div class="compCaja"><span>${et}</span><b>${v}</b>` +
      (extra ? `<small>${extra}</small>` : "") + `</div>`;
    const secc = (tit, sub, cuerpo) => `<section class="tarjeta"><header><h2>${tit}</h2>` +
      `<span class="subt">${sub}</span></header>${cuerpo}</section>`;
    const tabla = (cab, filas, pie) => `<div class="tablaEnv"><table class="dt"><thead><tr>${cab}</tr></thead>` +
      `<tbody>${filas}</tbody>${pie || ""}</table></div>`;
    const gpp = (v) => `<span class="${v < 0 ? "neg" : ""}">${G.fmtEurSigno(v)}</span>`;

    // GPP del año, con el estado de cada venta
    const ventas = (anio.ventas || []).slice().sort((a, b) =>
      a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0);
    const gppTab = tabla(
      `<th>Fecha</th><th style="text-align:left">Producto</th><th>Unidades</th><th>Cobrado</th>` +
      `<th>Coste FIFO</th><th>Resultado</th><th style="text-align:left">Estado</th>`,
      ventas.map(v => {
        const b = porVenta[v.id];
        const estado = v.resultado >= 0 ? "—"
          : (b ? `<span class="neg" title="Regla de 2 meses: recompraste el mismo producto cerca">bloqueada</span>`
               : `<span class="subt">compensable</span>`);
        return `<tr><td>${G.fmtFecha(v.fecha)}</td>` +
          `<td style="text-align:left">${esc(v.producto_nombre || "")}</td>` +
          `<td>${G.nfNum.format(v.unidades)}</td><td>${G.fmtEur(v.cobrado)}</td><td>${G.fmtEur(v.coste)}</td>` +
          `<td>${gpp(v.resultado)}</td><td style="text-align:left">${estado}</td></tr>`;
      }).join(""),
      `<tfoot><tr><td colspan="5" style="text-align:left"><b>Total ganancias y pérdidas patrimoniales</b></td>` +
      `<td><b>${gpp(paso.gpp)}</b></td>` +
      `<td style="text-align:left">${paso.bloqueada
        ? `<span class="subt">sin ${G.fmtEur(paso.bloqueada)} bloqueada</span>` : ""}</td></tr></tfoot>`);

    const rcmTab = tabla(`<th style="text-align:left">Concepto</th><th>Importe</th>`,
      `<tr><td style="text-align:left">Dividendos brutos</td><td>${G.fmtEur(anio.div || 0)}</td></tr>` +
      `<tr><td style="text-align:left">Intereses brutos</td><td>${G.fmtEur(anio.inte || 0)}</td></tr>` +
      `<tr><td style="text-align:left"><b>Total rendimientos del capital mobiliario</b></td><td><b>${G.fmtEur(rcm)}</b></td></tr>` +
      `<tr><td style="text-align:left">Retenciones del año</td><td>${G.fmtEur(anio.ret || 0)}</td></tr>`);

    const compTab = tabla(
      `<th>Año</th><th>GPP</th><th>RCM</th><th>Límite 25 %</th><th>Compensado</th>` +
      `<th>Pérdida nueva</th><th>Pendiente de años anteriores</th>`,
      claves.map(a => {
        const p = F.paso[a];
        const pend = (p.pend || []).reduce((x, q) => x + q.queda, 0);
        const manual = (p.manual || []).reduce((x, q) => x + q.importe, 0);
        return `<tr${a === y ? ' class="act"' : ""}><td>${a}</td>` +
          `<td>${gpp(p.gpp)}${p.bloqueada ? ` <span class="subt">(−${G.fmtEur(p.bloqueada)} bloqueada)</span>` : ""}</td>` +
          `<td>${G.fmtEur(p.rcm)}</td><td>${G.fmtEur(p.capRcm)}</td>` +
          `<td>${G.fmtEur(r2(p.compGpp + p.compRcm))}` +
          `${manual ? ` <span class="subt">(a mano ${G.fmtEur(manual)})</span>` : ""}</td>` +
          `<td>${p.nueva ? G.fmtEur(p.nueva) : "—"}</td>` +
          `<td>${pend ? G.fmtEur(pend) : "—"}</td></tr>`;
      }).join(""));

    const pendientes = F.pendientes || [];
    const pendTab = pendientes.length
      ? tabla(`<th>Año de origen</th><th>Pérdida</th><th>Compensada</th><th>Pendiente</th><th>Se puede usar hasta</th>`,
          pendientes.map(p => `<tr><td>${p.anio}</td><td>${G.fmtEur(p.original)}</td>` +
            `<td>${G.fmtEur(r2(p.original - p.queda))}</td><td><b>${G.fmtEur(p.queda)}</b></td>` +
            `<td>${Number(p.anio) + 4}</td></tr>`).join(""))
      : `<p class="subt">No hay pérdidas pendientes de años anteriores.</p>`;

    // Resumen anual (casillas orientativas de la declaración): lo que se ve arriba.
    const res = (F.resumen || {})[String(y)] || null;
    const menos = v => (Math.abs(v || 0) > 0.004 ? "−" + G.fmtEur(Math.abs(v)) : G.fmtEur(0));
    const filaR = (txt, v, cls) => `<tr${cls ? ` class="${cls}"` : ""}><td style="text-align:left">${txt}</td>` +
      `<td>${v}</td></tr>`;
    const resTab = res ? tabla(`<th style="text-align:left">Concepto</th><th>Importe</th>`,
      filaR("Ganancias patrimoniales (ventas con beneficio)", G.fmtEur(res.ganancias)) +
      filaR("Pérdidas patrimoniales (ventas con pérdida)", gpp(res.perdidas)) +
      filaR("<b>Resultado neto de ganancias y pérdidas patrimoniales</b>", `<b>${gpp(res.gpp)}</b>`) +
      (res.bloqueada ? filaR("Pérdida bloqueada por la regla de 2 meses (no compensa)",
        menos(res.bloqueada), "sub") : "") +
      filaR("<b>Ganancias y pérdidas patrimoniales compensables</b>", `<b>${gpp(res.gppCompensable)}</b>`) +
      filaR("Dividendos brutos", G.fmtEur(res.dividendos)) +
      filaR("Intereses brutos", G.fmtEur(res.intereses)) +
      filaR("<b>Total rendimientos del capital mobiliario</b>", `<b>${G.fmtEur(res.rcm)}</b>`) +
      filaR("Compensación de pérdidas de años anteriores (GPP)", menos(res.compGpp)) +
      filaR("Compensación contra el 25 % del RCM", menos(res.compRcm)) +
      filaR("<b>Base del ahorro</b>", `<b>${G.fmtEur(res.base)}</b>`) +
      filaR("Retenciones del año", G.fmtEur(res.retenciones)) +
      filaR("· España (sugerido)", G.fmtEur(res.retEspana), "det") +
      filaR("· Extranjero (sugerido)", G.fmtEur(res.retExtranjero), "det") +
      (Math.abs(res.retDemas || 0) > 0.004
        ? filaR("· Otras / sin país", G.fmtEur(res.retDemas), "det") : "") +
      ((res.pendientes || []).length
        ? res.pendientes.map(p => filaR(`Pérdida pendiente de ${p.anio} (se puede usar hasta ${Number(p.anio) + 4})`,
            G.fmtEur(p.queda), "det")).join("")
        : filaR("Pérdidas pendientes de años anteriores", "—", "det"))
    ) : `<p class="subt">Sin datos fiscales para ${y}.</p>`;
    const seccionResumen = `<section class="tarjeta" id="fisResumen">
        <header><h2>Resumen anual · ${y}</h2>
          <span class="subt">Casillas orientativas para la declaración de la renta</span>
          <span class="sp"></span>
          <label class="subt" for="fisSep">Separador
            <select id="fisSep"><option value=";">; Excel</option><option value=",">, estándar</option></select></label>
          <button class="btn" id="fisExport" title="Descargar el resumen en CSV">Exportar resumen fiscal</button>
        </header>
        ${resTab}
        <p class="nota" style="margin-top:10px"><b>Esto es orientativo.</b> No es una declaración oficial:
          consulta con un asesor fiscal para la declaración real. Sin número de casilla (cambian cada año).</p>
      </section>`;

    // comps a mano
    const comps = (F.fiscal && F.fiscal.compensaciones) || [];
    const aniosConPerdida = claves.filter(a => (F.paso[a].gpp || 0) < 0);
    const compsTab = comps.length
      ? tabla(`<th>Origen</th><th>Ejercicio</th><th>Importe</th><th></th>`,
          comps.map((c, i) => `<tr><td>${c.origen}</td><td>${c.ejercicio}</td><td>${G.fmtEur(c.importe)}</td>` +
            `<td><button class="btn mini" data-fis-quita="${i}" title="Quitar esta compensación">Quitar</button></td></tr>`).join(""))
      : `<p class="subt">Sin compensaciones a mano: manda el arrastre automático.</p>`;
    const formComp = `<div class="fisForm">
        <label>Año de origen <select id="fisCompOrigen">${aniosConPerdida.map(a =>
          `<option value="${a}">${a}</option>`).join("")}</select></label>
        <label>Año de destino <select id="fisCompEjercicio">${claves.map(a =>
          `<option value="${a}">${a}</option>`).join("")}</select></label>
        <label>Importe <input id="fisCompImporte" inputmode="decimal" placeholder="0,00"></label>
        <button class="btn" id="fisCompAnadir">Añadir compensación</button>
      </div>
      <p class="subt">La compensación a mano se aplica antes que la automática. No puede pasar del 25 % de los
      rendimientos del año de destino ni de la pérdida pendiente del año de origen: el servidor lo comprueba.</p>`;

    // productos: país y cotizado
    const prods = F.productos || [];
    const prodTab = tabla(`<th style="text-align:left">Producto</th><th>País (anotado)</th><th>Se deduce</th>` +
      `<th>Cotizado (2 meses)</th><th></th>`,
      prods.map(p => `<tr><td style="text-align:left">${esc(p.nombre)}</td>` +
        `<td><input class="fisPais" data-pid="${esc(p.id)}" size="3" maxlength="2" value="${esc(p.anotado || "")}" ` +
        `placeholder="${esc(p.sugerido || "")}" aria-label="País de ${esc(p.nombre)}"></td>` +
        `<td><span class="subt">${p.anotado ? "anotado" : (p.sugerido ? "sugerido: " + esc(p.sugerido) : "—")}</span></td>` +
        `<td>${p.sin_regla ? `<span class="subt">no aplica</span>` :
          `<input type="checkbox" class="fisCot" ${p.cotizado ? "checked" : ""} aria-label="Cotizado ${esc(p.nombre)}">`}</td>` +
        `<td><button class="btn mini" data-fis-guarda="${esc(p.id)}">Guardar</button></td></tr>`).join(""));

    // ventas con pérdida de todos los años y su estado
    const perdidas = [];
    claves.forEach(a => (F.anios[a].ventas || []).forEach(v => {
      if (v.resultado < 0) perdidas.push(Object.assign({ anio: a }, v));
    }));
    perdidas.sort((a, b) => a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0);
    const perdTab = perdidas.length
      ? tabla(`<th>Año</th><th>Fecha</th><th style="text-align:left">Producto</th><th>Resultado</th>` +
          `<th style="text-align:left">Estado</th>`,
          perdidas.map(v => {
            const b = porVenta[v.id];
            return `<tr><td>${v.anio}</td><td>${G.fmtFecha(v.fecha)}</td>` +
              `<td style="text-align:left">${esc(v.producto_nombre || "")}</td><td>${gpp(v.resultado)}</td>` +
              `<td style="text-align:left">${b
                ? `<span class="neg">bloqueada por regla de 2 meses</span> <span class="subt">(recompra de ` +
                  `${G.nfNum.format(b.recompra_unidades)} uds el ${G.fmtFecha(b.recompra_fecha)})</span>`
                : `<span class="subt">compensable</span>`}</td></tr>`;
          }).join(""))
      : `<p class="subt">No hay ventas con pérdida.</p>`;

    // retenciones por país (con el origen del dato) y por tipo (acumulado)
    const retPais = tabla(`<th style="text-align:left">País</th><th style="text-align:left">Origen del dato</th>` +
      `<th>Retención</th><th>N</th>`,
      (F.retencionesPais || []).map(x => `<tr><td style="text-align:left">${esc(x.pais)}</td>` +
        `<td style="text-align:left" class="subt">${esc(x.origen)}</td>` +
        `<td>${G.fmtEur(x.total)}</td><td>${x.n}</td></tr>`).join(""));
    const r = ((D.rentas || {}).eur) || {};
    const tipoTab = tabla(`<th style="text-align:left">Tipo de retención (acumulado)</th><th>Importe</th><th>N</th>`,
      ((r.impuestos || {}).desglose || []).map(x =>
        `<tr><td style="text-align:left">${esc(x.nombre)}</td><td>${G.fmtEur(x.total)}</td><td>${x.n}</td></tr>`).join(""));

    cont.innerHTML = `
      <section class="tarjeta">
        <header><h2>Fiscalidad</h2>
          <span class="subt">Para la declaración de la renta: ganancias y pérdidas, rendimientos y retenciones</span>
          <span class="sp"></span>
          <div class="segm" id="segFiscalAnio">${lista.map(a =>
            `<button data-anio="${a}" aria-pressed="${a === y}">${a}</button>`).join("")}</div>
        </header>
        <p class="nota">Herramienta informativa: no es asesoramiento fiscal. Las ganancias y pérdidas salen de tus
          ventas con FIFO (el criterio de Hacienda); los rendimientos, en bruto; las retenciones, las anotadas.</p>
        <div class="compTitular">
          ${caja("Ganancias y pérdidas", G.fmtEurSigno(paso.gpp), "ventas con FIFO, compensables")}
          ${caja("Rendimientos (brutos)", G.fmtEur(rcm), "dividendos + intereses")}
          ${caja("Retenciones", G.fmtEur(anio.ret || 0), "las del año")}
          ${caja("Base del ahorro", G.fmtEur(base), "tras compensar")}
        </div>
      </section>
      ${seccionResumen}
      ${secc(`Ganancias y pérdidas patrimoniales · ${y}`, "Ventas, con el coste FIFO",
             ventas.length ? gppTab : `<p class="subt">Sin ventas en ${y}.</p>`)}
      ${secc(`Rendimientos del capital mobiliario · ${y}`, "En bruto, antes de retenciones", rcmTab)}
      ${secc("Compensación de pérdidas", "La regla del IRPF: 25 % del RCM y 4 años", compTab +
        `<p class="subt" style="margin-top:10px">Un saldo negativo se compensa primero con el 25 % de los rendimientos
         de ese año; lo que sobre, con los GPP positivos de los 4 años siguientes (del más antiguo al más nuevo) y con
         el 25 % de su RCM. Pasados 4 años caduca. La pérdida bloqueada por la regla de los 2 meses no se compensa.</p>`)}
      ${secc("Pérdidas pendientes", "Años anteriores que quedan por compensar", pendTab)}
      ${secc("Retenciones", "Por país (con el origen del dato) y por tipo (acumulado)",
        `<div class="rejillaDos"><div>${retPais}</div><div>${tipoTab}</div></div>
         <p class="subt" style="margin-top:10px">El país sale del movimiento, del producto, del ISIN/ticker o del bróker de la cuenta (sugerido).
         Las retenciones por país son acumuladas y solo las de dividendos e intereses.</p>`)}
      <section class="tarjeta" id="fisAjustes">
        <header><h2>Ajustes fiscales</h2>
          <span class="subt">Tus decisiones; se guardan en cartera.json y sobreviven a los recálculos</span></header>
        <p class="neg" id="fisMsg" hidden></p>
        <h3 class="fisH">Compensaciones a mano</h3>
        ${compsTab}
        ${formComp}
        <details class="fisDet"><summary>País y cotizado por producto · ${prods.length}</summary>
          ${prodTab}
        </details>
        <h3 class="fisH">Ventas con pérdida y su estado</h3>
        ${perdTab}
      </section>
    `;
    const msg = s => { const m = cont.querySelector("#fisMsg"); if (m) { m.textContent = s; m.hidden = !s; } };
    cont.querySelectorAll("#segFiscalAnio button").forEach(b => {
      b.onclick = () => { estado.anioFiscal = b.dataset.anio; pintaFiscalidad(); };
    });
    cont.querySelectorAll("[data-fis-quita]").forEach(b => { b.onclick = async () => {
      const i = Number(b.dataset.fisQuita);
      const nuevo = Object.assign({}, F.fiscal, {
        compensaciones: (F.fiscal.compensaciones || []).filter((_, j) => j !== i) });
      try { await fiscalGuarda(nuevo); pintaFiscalidad(); } catch (e) { msg(e.message); }
    }; });
    const bExp = cont.querySelector("#fisExport");
    if (bExp) bExp.onclick = () => {
      const sp = (cont.querySelector("#fisSep") || { value: ";" }).value;
      location.href = "api/exportar-fiscal?anio=" + encodeURIComponent(y) + "&sep=" + encodeURIComponent(sp);
    };
    const bAdd = cont.querySelector("#fisCompAnadir");
    if (bAdd) bAdd.onclick = async () => {
      const origen = Number(cont.querySelector("#fisCompOrigen").value);
      const ejercicio = Number(cont.querySelector("#fisCompEjercicio").value);
      const importe = Number(String(cont.querySelector("#fisCompImporte").value || "").replace(/\./g, "").replace(",", "."));
      if (!(importe > 0)) { msg("Pon un importe mayor que cero."); return; }
      const nuevo = Object.assign({}, F.fiscal, {
        compensaciones: (F.fiscal.compensaciones || []).concat([{ origen, ejercicio, importe }]) });
      try { await fiscalGuarda(nuevo); pintaFiscalidad(); } catch (e) { msg(e.message); }
    };
    cont.querySelectorAll("[data-fis-guarda]").forEach(b => { b.onclick = async () => {
      const pid = b.dataset.fisGuarda;
      const fila = b.closest("tr");
      const pais = (fila.querySelector(".fisPais").value || "").trim().toUpperCase();
      const chk = fila.querySelector(".fisCot");
      const f = Object.assign({}, F.fiscal);
      f.paises = Object.assign({}, F.fiscal.paises || {});
      if (pais) f.paises[pid] = pais; else delete f.paises[pid];
      if (chk) { f.cotizado = Object.assign({}, F.fiscal.cotizado || {}); f.cotizado[pid] = chk.checked; }
      try { await fiscalGuarda(f); pintaFiscalidad(); } catch (e) { msg(e.message); }
    }; });
  }

  /** Manda el bloque fiscal entero; el servidor lo valida y lo guarda. */
  async function fiscalGuarda(bloque) {
    const r = await fetch("api/fiscal", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fiscal: bloque }) });
    let j = {};
    try { j = await r.json(); } catch (e) { /* respuesta vacía */ }
    if (!r.ok || j.ok === false) {
      throw new Error((j.errores || ["No he podido guardar los ajustes fiscales."]).join(" "));
    }
    return j.fiscal;
  }

  /** Copia sin servidor (la web exportada): el cálculo automático de S1, sin los
      ajustes (esos viven en cartera.json y solo los lee el servidor). */
  function pintaFiscalidadLocal() {
    const cont = $("#fiscalPanel");
    if (!cont) return;
    const porAnio = datosFiscales();
    const A = arrastreFiscal(porAnio);
    const actual = Number(String(D.fechaExtracto || "").slice(0, 4)) || A.claves[A.claves.length - 1] || 0;
    const lista = A.claves.slice();
    if (!lista.includes(actual)) lista.push(actual);
    lista.sort((a, b) => b - a);
    let y = Number(estado.anioFiscal);
    if (!lista.includes(y)) y = actual;
    estado.anioFiscal = y;
    const f = porAnio[String(y)] || { gpp: 0, ventas: [], div: 0, inte: 0, ret: 0 };
    const s = A.paso[y] || { gpp: f.gpp, compGpp: 0, compRcm: 0, capRcm: 0 };
    const rcm = r2(f.div + f.inte);
    const base = r2((Math.max(f.gpp, 0) - s.compGpp) + (rcm - s.compRcm));
    const caja = (et, v, extra) => `<div class="compCaja"><span>${et}</span><b>${v}</b>` +
      (extra ? `<small>${extra}</small>` : "") + `</div>`;
    const secc = (tit, sub, cuerpo) => `<section class="tarjeta"><header><h2>${tit}</h2>` +
      `<span class="subt">${sub}</span></header>${cuerpo}</section>`;
    const tabla = (cab, filas, pie) => `<div class="tablaEnv"><table class="dt"><thead><tr>${cab}</tr></thead>` +
      `<tbody>${filas}</tbody>${pie || ""}</table></div>`;

    const ventas = f.ventas.slice().sort((a, b) => a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0);
    const gppTab = tabla(
      `<th>Fecha</th><th style="text-align:left">Producto</th><th>Unidades</th><th>Cobrado</th>` +
      `<th>Coste FIFO</th><th>Resultado</th>`,
      ventas.map(v => `<tr><td>${G.fmtFecha(v.fecha)}</td>` +
        `<td style="text-align:left">${esc(v.producto.corto || v.producto.nombre)}</td>` +
        `<td>${G.nfNum.format(v.unidades)}</td><td>${G.fmtEur(v.cobrado)}</td><td>${G.fmtEur(v.coste)}</td>` +
        `<td class="${v.resultado < 0 ? "neg" : ""}">${G.fmtEurSigno(v.resultado)}</td></tr>`).join(""),
      `<tfoot><tr><td colspan="5" style="text-align:left"><b>Total ganancias y pérdidas patrimoniales</b></td>` +
      `<td><b class="${f.gpp < 0 ? "neg" : ""}">${G.fmtEurSigno(f.gpp)}</b></td></tr></tfoot>`);

    const rcmTab = tabla(`<th style="text-align:left">Concepto</th><th>Importe</th>`,
      `<tr><td style="text-align:left">Dividendos brutos</td><td>${G.fmtEur(f.div)}</td></tr>` +
      `<tr><td style="text-align:left">Intereses brutos</td><td>${G.fmtEur(f.inte)}</td></tr>` +
      `<tr><td style="text-align:left"><b>Total rendimientos del capital mobiliario</b></td><td><b>${G.fmtEur(rcm)}</b></td></tr>` +
      `<tr><td style="text-align:left">Retenciones del año</td><td>${G.fmtEur(f.ret)}</td></tr>`);

    const compTab = tabla(
      `<th>Año</th><th>GPP</th><th>RCM</th><th>Límite 25 %</th><th>Compensado</th>` +
      `<th>Pérdida nueva</th><th>Pendiente de años anteriores</th>`,
      A.claves.map(a => {
        const p = A.paso[a];
        const pend = p.pend.reduce((x, q) => x + q.queda, 0);
        return `<tr${a === y ? ' class="act"' : ""}><td>${a}</td>` +
          `<td class="${p.gpp < 0 ? "neg" : ""}">${G.fmtEurSigno(p.gpp)}</td>` +
          `<td>${G.fmtEur(p.rcm)}</td><td>${G.fmtEur(p.capRcm)}</td>` +
          `<td>${G.fmtEur(r2(p.compGpp + p.compRcm))}${p.compRcm && !p.compGpp ? " <span class='subt'>(25 % del RCM)</span>" : ""}</td>` +
          `<td>${p.nueva ? G.fmtEur(p.nueva) : "—"}</td>` +
          `<td>${pend ? G.fmtEur(pend) : "—"}</td></tr>`;
      }).join(""));

    const pendTab = A.pend.length
      ? tabla(`<th>Año de origen</th><th>Pérdida</th><th>Compensada</th><th>Pendiente</th>` +
          `<th>Se puede usar hasta</th>`,
          A.pend.map(p => `<tr><td>${p.anio}</td><td>${G.fmtEur(p.original)}</td>` +
            `<td>${G.fmtEur(r2(p.original - p.queda))}</td><td><b>${G.fmtEur(p.queda)}</b></td>` +
            `<td>${p.anio + 4}</td></tr>`).join(""))
      : `<p class="subt">No hay pérdidas pendientes de años anteriores.</p>`;

    // Retenciones por país: se deduce del ISIN/ticker (producto) o del bróker (cuenta).
    const r = ((D.rentas || {}).eur) || {};
    const paises = {};
    ["dividendos", "intereses"].forEach(k => {
      ((r[k] || {}).desglose || []).forEach(x => {
        const ret = Number(x.retencion) || 0;
        if (ret <= 0) return;
        const prod = (D.productos || []).find(p => p.id === x.clave);
        const cta = (D.cuentas || []).find(c => c.id === x.clave);
        const pais = prod ? paisSugeridoFiscal(prod)
          : (cta ? (PAIS_BROKER[cta.entidad] || "") : "");
        const cl = pais || "—";
        const o = (paises[cl] = paises[cl] || { total: 0, n: 0,
          origen: prod ? "sugerido (ISIN/ticker)" : (cta ? "sugerido (bróker)" : "") });
        o.total = r2(o.total + ret); o.n += 1;
      });
    });
    const paisTab = tabla(`<th style="text-align:left">País</th><th>Retención (acumulada)</th>` +
      `<th>N</th><th style="text-align:left">Origen del dato</th>`,
      Object.keys(paises).sort((a, b) => paises[b].total - paises[a].total).map(k =>
        `<tr><td style="text-align:left">${esc(k)}</td><td>${G.fmtEur(paises[k].total)}</td>` +
        `<td>${paises[k].n}</td><td style="text-align:left" class="subt">${esc(paises[k].origen)}</td></tr>`).join(""));
    const tipoTab = tabla(`<th style="text-align:left">Tipo de retención (acumulado)</th><th>Importe</th><th>N</th>`,
      ((r.impuestos || {}).desglose || []).map(x =>
        `<tr><td style="text-align:left">${esc(x.nombre)}</td><td>${G.fmtEur(x.total)}</td><td>${x.n}</td></tr>`).join(""));

    cont.innerHTML = `
      <section class="tarjeta">
        <header><h2>Fiscalidad</h2>
          <span class="subt">Para la declaración de la renta: ganancias y pérdidas, rendimientos y retenciones</span>
          <span class="sp"></span>
          <div class="segm" id="segFiscalAnio">${lista.map(a =>
            `<button data-anio="${a}" aria-pressed="${a === y}">${a}</button>`).join("")}</div>
        </header>
        <p class="nota">Herramienta informativa: no es asesoramiento fiscal. Las ganancias y pérdidas salen de tus
          ventas con FIFO (el criterio de Hacienda); los rendimientos, en bruto; las retenciones, las anotadas.</p>
        <div class="compTitular">
          ${caja("Ganancias y pérdidas", G.fmtEurSigno(f.gpp), "ventas con FIFO")}
          ${caja("Rendimientos (brutos)", G.fmtEur(rcm), "dividendos + intereses")}
          ${caja("Retenciones", G.fmtEur(f.ret), "las del año")}
          ${caja("Base del ahorro", G.fmtEur(base), "tras compensar")}
        </div>
      </section>
      ${secc(`Ganancias y pérdidas patrimoniales · ${y}`, "Ventas, con el coste FIFO",
             ventas.length ? gppTab : `<p class="subt">Sin ventas en ${y}.</p>`)}
      ${secc(`Rendimientos del capital mobiliario · ${y}`, "En bruto, antes de retenciones", rcmTab)}
      ${secc("Compensación de pérdidas", "La regla del IRPF: 25 % del RCM y 4 años", compTab +
        `<p class="subt" style="margin-top:10px">Un saldo negativo se compensa primero con el 25 % de los rendimientos
         de ese año; lo que sobre, con los GPP positivos de los 4 años siguientes (del más antiguo al más nuevo) y con
         el 25 % de su RCM. Pasados 4 años caduca. Sin marcar nada a mano: es la regla general.</p>`)}
      ${secc("Pérdidas pendientes", "Años anteriores que quedan por compensar", pendTab)}
      ${secc("Retenciones", "Por tipo y por país (el país, deducido)",
        `<div class="rejillaDos"><div>${tipoTab}</div><div>${paisTab}</div></div>
         <p class="subt" style="margin-top:10px">El país se deduce del ISIN/ticker del producto o del bróker de la cuenta;
         no es un dato anotado. Las retenciones por país son acumuladas (no por año) y solo las de dividendos e intereses.</p>`)}
    `;
    cont.querySelectorAll("#segFiscalAnio button").forEach(b => {
      b.onclick = () => { estado.anioFiscal = b.dataset.anio; pintaFiscalidad(); };
    });
  }

  /* ---------------------------------------------- tema y colores */
  function temaOscuro() { return raiz.dataset.tema !== "claro"; }
  function color(p) {
    const c = p.slotColor || p.color || ["#2a78d6", "#3987e5"];
    const v = temaOscuro() ? c[1] : c[0];
    // Solo se admite un color hex: lo que venga de datos a mano no se cuela en el CSS.
    return typeof v === "string" && /^#[0-9a-fA-F]{3,8}$/.test(v)
      ? v : (temaOscuro() ? "#3987e5" : "#2a78d6");
  }
  function hex2rgb(h) {
    h = String(h).replace("#", "");
    if (h.length === 3) h = h.split("").map(c => c + c).join("");
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function mezcla(a, b, t) {
    const A = hex2rgb(a), B = hex2rgb(b);
    return "#" + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, "0")).join("");
  }
  /** Tres tonos del propio color del producto: pequeña, habitual, extraordinaria. */
  function tonos(base) {
    return temaOscuro()
      ? [mezcla(base, "#1a1a19", 0.52), base, mezcla(base, "#ffffff", 0.42)]
      : [mezcla(base, "#fcfcfb", 0.58), base, mezcla(base, "#000000", 0.32)];
  }

  const TODOS_CRUDOS = () => D.productos.concat(D.otrosActivos || [], D.pasivos || []).map(baseConv);

  /* ----------------------------------------------------------------
     Filtros globales: propietario (Total/David/Gina/Compartido) y
     divisa (Global/EUR/USD). TODOS() es la única puerta de entrada a los
     datos del panel: lo que salga de aquí es lo que ve cada widget, así que
     al pulsar un botón cambian KPIs, gráficos y tablas de golpe.
     Si un producto es de dos personas, se muestra la parte que toca.
     ---------------------------------------------------------------- */
  const filtrosActivos = () => estado.prop !== "total" || estado.mon !== "global";
  function factorDe(p) {
    if (estado.prop === "total") return 1;
    const d = p.duenos || {};
    if (d[estado.prop]) return d[estado.prop];
    return p.propietario === estado.prop ? 1 : 0;
  }
  function pasaMoneda(p) {
    if (estado.mon === "global") return true;
    return (p.moneda || "EUR").toUpperCase() === estado.mon;
  }
  function escala(p, f) {
    const c = Object.assign({}, p, { _f: f });
    const m = v => (v == null ? null : v * f);
    c.valor = m(p.valor || 0);
    ["aportado", "realizado", "dividendos", "intereses", "impuestosPagados",
      "participaciones", "titulos"].forEach(k => { if (p[k] != null) c[k] = m(p[k]); });
    if (p.serie) c.serie = p.serie.map(m);
    if (p.serieAportado) c.serieAportado = p.serieAportado.map(m);
    if (p.flujos) c.flujos = p.flujos.map(([f1, v]) => [f1, m(v)]);
    if (p.aportaciones) c.aportaciones = p.aportaciones.map(a =>
      Object.assign({}, a, { importe: m(a.importe), valor: m(a.valor) }));
    if (p.tramos) {
      const t = Object.assign({}, p.tramos);
      ["p33", "p67", "min", "max", "mediana"].forEach(k => { if (t[k] != null) t[k] = m(t[k]); });
      c.tramos = t;
    }
    return c;
  }
  const TODOS = () => {
    const out = [];
    TODOS_CRUDOS().forEach(p => {
      if (!pasaMoneda(p)) return;
      const f = factorDe(p);
      if (f <= 1e-9) return;
      const b = baseConv(p);
      out.push(f === 1 ? Object.assign({}, b, { _f: 1 }) : escala(b, f));
    });
    const peso = out.reduce((a, p) => a + (p.valor || 0), 0);
    out.forEach(p => { p.peso = peso ? (p.valor || 0) / peso : 0; });   // reparto dentro del filtro
    return out;
  };
  const visibles = () => TODOS().filter(p => !estado.ocultos.has(p.id));
  /* Productos de «Mis datos» que no están en la cartera (sin compras, sin saldo o sin
     precio): se ven SOLO en la pestaña Productos, para poder mirar su precio y su MACD.
     No entran en TODOS(): Patrimonio, KPIs y «Componentes de la cartera» no cambian. */
  const SIN_POSICION = () => {
    const out = [];
    (D.sinPosicion || []).forEach(p => {
      if (!pasaMoneda(p)) return;
      const f = factorDe(p);
      if (f <= 1e-9) return;
      const b = baseConv(p);
      out.push(f === 1 ? Object.assign({}, b, { _f: 1 }) : escala(b, f));
    });
    return out;
  };
  const FONDOS = () => TODOS().concat(SIN_POSICION());
  const filtrando = () => estado.ocultos.size > 0 || filtrosActivos();
  const buscaProd = id => TODOS().find(p => p.id === id);
  // En un atributo hace falta escapar también las comillas: el nombre de una
  // entidad viene de los datos y podría llevarlas.
  const escAttr = s => esc(s == null ? "" : s).replace(/"/g, "&quot;");
  const nombrePropietario = id => {
    const pr = (D.propietarios || []).find(x => x.id === id);
    return pr ? pr.nombre : (id ? id.charAt(0).toUpperCase() + id.slice(1) : "—");
  };
  const cuentasFiltradas = () => (D.cuentas || []).filter(c =>
    (estado.mon === "global" || String(c.moneda || "EUR").toUpperCase() === estado.mon) &&
    (estado.prop === "total" || c.propietario === estado.prop));

  /* ---------------------------------------------- precio en vivo */
  function precioVivo() {
    const v = D.vivo;
    if (!v || !estado.btcVivo) return null;
    return { id: v.productoId, titulos: v.titulos, precio: v.precioRef * (estado.btcVivo / v.btcRef) };
  }
  function valorDe(p) {
    const pv = precioVivo();
    if (pv && p.id === pv.id) return convAhora(pv.titulos * pv.precio);
    return p.valor || 0;
  }

  /** Plusvalía calculada con el mismo valor que se enseña (en vivo si lo hay),
      para que valor, plusvalía y porcentaje siempre sumen entre sí. */
  function plusvaliaDe(p) {
    if (p.aportado == null || !(p.aportado > 0)) return null;
    const eur = valorDe(p) - p.aportado;
    return { eur, pct: eur / p.aportado };
  }

  /* ---------------------------------------------- TIR (XIRR) */
  function xirr(flujos) {
    const f = flujos.filter(x => x.v);
    if (f.length < 2) return null;
    if (!(f.some(x => x.v < 0) && f.some(x => x.v > 0))) return null;
    const t0 = Math.min.apply(null, f.map(x => x.t));
    const ANO = 365 * 24 * 3600 * 1000;
    const van = tasa => {
      let s = 0;
      const base = 1 + tasa;
      if (base <= 1e-9) return Infinity;
      for (const x of f) s += x.v / Math.pow(base, (x.t - t0) / ANO);
      return s;
    };
    let lo = -0.9999, hi = 10, vlo = van(lo), vhi = van(hi);
    if (!isFinite(vlo) || !isFinite(vhi) || vlo * vhi > 0) return null;
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2, vm = van(mid);
      if (Math.abs(vm) < 1e-7) return mid;
      if (vlo * vm <= 0) hi = mid; else { lo = mid; vlo = vm; }
    }
    return (lo + hi) / 2;
  }

  /* ----------------------------------------------------------------
     Métricas de un conjunto de componentes. Se recalcula todo aquí
     para que, al apagar series, cada cifra del panel siga cuadrando.
     ---------------------------------------------------------------- */
  function metricas(lista) {
    const n = D.fechas.length;
    const serie = new Array(n).fill(0);
    const serieAp = new Array(n).fill(0);
    let valor = 0, aportado = 0, valorConCoste = 0, valorTir = 0, nAp = 0;
    const flujos = [];

    lista.forEach(p => {
      const s = p.serie || [], sa = p.serieAportado || [];
      for (let i = 0; i < n; i++) {
        if (s[i] != null) serie[i] += s[i];
        if (sa[i] != null) serieAp[i] += sa[i];
      }
      valor += valorDe(p);
      // Puede ser negativo (una cuenta cuyo saldo procede de dividendos ya
      // reinvertidos): el efectivo tiene que contar aunque sea así, o el
      // patrimonio no cuadra con aportado + ganancia.
      if (p.aportado != null) {
        aportado += p.aportado;
        valorConCoste += valorDe(p);
        nAp += (p.aportaciones || []).filter(a => a.importe).length;
      }
      // La TIR usa todo el dinero que entró y salió (compras, ventas, dividendos y
      // comisiones), y solo el valor de los productos que tienen esos movimientos.
      if (p.flujos && p.flujos.length) {
        p.flujos.forEach(([f, v]) => flujos.push({ t: Date.parse(f), v }));
        valorTir += valorDe(p);
      }
    });

    const plusvalia = aportado ? valorConCoste - aportado : null;
    const tir = flujos.length
      ? xirr(flujos.concat([{ t: Date.parse(D.fechaExtracto), v: valorTir }]))
      : null;

    const am = D.aportacionesMensuales;
    const ids = new Set(lista.map(p => p.id));
    const porMes = am.meses.map((_, i) => Object.keys(am.porProducto)
      .reduce((a, id) => a + (ids.has(id) ? (am.porProducto[id][i] || 0) : 0), 0))
      .map((v, i) => enUSD() ? red2(v * fxEn(ultimoIdxMes(am.meses[i]))) : v);  // en la divisa de vista
    const mesesConAp = am.meses.filter((m, i) => porMes[i] > 0);
    const ult12 = porMes.slice(-12);
    const ritmo = ult12.length ? ult12.reduce((a, b) => a + b, 0) / ult12.length : 0;

    let racha = 0;
    if (mesesConAp.length) {
      const set = new Set(mesesConAp);
      const ult = mesesConAp[mesesConAp.length - 1].split("-");
      let y = +ult[0], mo = +ult[1];
      while (set.has(y + "-" + String(mo).padStart(2, "0"))) {
        racha++; mo--; if (mo === 0) { mo = 12; y--; }
      }
    }

    let pico = 0, caida = 0, caidaFecha = null;
    for (let i = 0; i < n; i++) {
      pico = Math.max(pico, serie[i]);
      if (pico > 0) {
        const c = serie[i] / pico - 1;
        if (c < caida) { caida = c; caidaFecha = D.fechas[i]; }
      }
    }

    return {
      valor, aportado, valorConCoste, plusvalia,
      rentabilidad: aportado ? plusvalia / aportado : null,
      tir, numAportaciones: nAp, ritmo, racha, caida, caidaFecha,
      serie, serieAportado: serieAp, flujos,
    };
  }

  function agrupa(lista, campo) {
    const acc = new Map();
    lista.forEach(p => {
      const k = p[campo] || "Otros";
      const g = acc.get(k) || { nombre: k, valor: 0, color: color(p) };
      g.valor += valorDe(p);
      acc.set(k, g);
    });
    return [...acc.values()].filter(g => g.valor > 0).sort((a, b) => b.valor - a.valor);
  }

  /* ---------------------------------------------- rango temporal (zoom) */
  const RANGOS = [
    { id: "1m", et: "1M", dias: 30 }, { id: "3m", et: "3M", dias: 91 },
    { id: "6m", et: "6M", dias: 182 }, { id: "ytd", et: "YTD", dias: null },
    { id: "1a", et: "1A", dias: 365 }, { id: "2a", et: "2A", dias: 731 },
    { id: "3a", et: "3A", dias: 1096 }, { id: "5a", et: "5A", dias: 1826 },
    { id: "pers", et: "Rango", dias: null }, { id: "todo", et: "Todo", dias: null },
  ];
  // Para las barras por año natural el zoom se mide en años, no en días.
  const RANGOS_ANOS = [
    { id: "1a", et: "1 año", anos: 1 }, { id: "2a", et: "2 años", anos: 2 },
    { id: "3a", et: "3 años", anos: 3 }, { id: "5a", et: "5 años", anos: 5 },
    { id: "10a", et: "10 años", anos: 10 }, { id: "todo", et: "Todo", anos: 0 },
  ];
  /** La ventana de un rango: [primer índice, último índice] dentro de D.fechas.
      Los puntos NO se inventan: se recortan los días que ya hay (fines de semana y
      festivos no existen en la serie, y no aparecen al elegir un rango). */
  function ventanaDe(rangoId) {
    const n = D.fechas.length;
    const r = RANGOS.find(x => x.id === rangoId);
    if (!r || r.id === "todo") return [0, n - 1];
    if (r.id === "ytd") {
      const ini = D.fechaExtracto.slice(0, 4) + "-01-01";
      const i = D.fechas.findIndex(f => f >= ini);
      return [i < 0 ? 0 : i, n - 1];
    }
    if (r.id === "pers") {
      const d = estado.rangoDesde || D.fechas[0], h = estado.rangoHasta || D.fechas[n - 1];
      let i0 = D.fechas.findIndex(f => f >= d);
      if (i0 < 0) i0 = 0;
      let i1 = n - 1;
      for (let i = n - 1; i >= 0; i--) if (D.fechas[i] <= h) { i1 = i; break; }
      return [Math.min(i0, i1), i1];
    }
    return [Math.max(0, n - 1 - r.dias), n - 1];
  }
  const desdeIdxDe = rangoId => ventanaDe(rangoId)[0];
  const hastaIdxDe = rangoId => ventanaDe(rangoId)[1];
  const desdeIdx = () => desdeIdxDe(estado.rango);
  const corta = arr => (arr || []).slice(desdeIdx());
  /** El zoom es cosa de cada gráfico: `cortaDe` es el de un rango concreto. */
  const cortaDe = (arr, rangoId) => {
    const [i0, i1] = ventanaDe(rangoId);
    return (arr || []).slice(i0, i1 + 1);
  };
  /** Cuántos años enseña el gráfico de barras anuales (0 = todos). */
  const anosDeRango = rangoId => (RANGOS_ANOS.find(x => x.id === rangoId) || {}).anos || 0;
  /** El rango de cada gráfico es preferencia del usuario: se recuerda entre visitas
      en localStorage. Si no hay nada guardado (o no vale), el de por defecto: 1A. */
  function rangoRecordado(clave, opciones, porDefecto) {
    const v = recuerda.lee(clave);
    return opciones.some(x => x.id === v) ? v : porDefecto;
  }
  estado.rango = rangoRecordado("patrimonio.rango", RANGOS, "1a");
  estado.rangoFondo = rangoRecordado("rangoFondo", RANGOS, "1a");
  estado.rangoAnual = rangoRecordado("rangoAnual", RANGOS_ANOS, "1a");
  estado.rangoCompara = rangoRecordado("rangoCompara", RANGOS, "1a");
  estado.rangoComp = rangoRecordado("rangoComp", RANGOS, "1a");

  function pintaSegm(cont, opciones, activo, alPulsar) {
    if (!cont) return;
    cont.innerHTML = "";
    opciones.forEach(o => {
      const b = document.createElement("button");
      b.textContent = o.et;
      if (o.id) b.dataset.id = o.id;
      b.setAttribute("aria-pressed", String(o.id === activo));
      b.onclick = () => alPulsar(o.id);
      cont.appendChild(b);
    });
  }

  /* ---------------------------------------------- filtros globales del panel */
  const MONEDAS = [{ id: "global", et: "Global" }, { id: "EUR", et: "EUR" }, { id: "USD", et: "USD" }];
  function cambiaFiltro(campo, valor) {
    estado[campo] = valor;
    recuerda.guarda("patrimonio." + (campo === "prop" ? "prop" : "mon"), valor);
    estado.ocultos = new Set();       // un filtro nuevo empieza con todo incluido
    estado.tablaFiltro = "todos";
    pintar();
  }
  function pintaFiltrosGlobal() {
    const cont = $("#filtrosGlobal");
    if (!cont) return;
    // Los filtros son de la cartera (propietario y moneda): en Fiscalidad no pintan
    // nada, porque los importes fiscales son todos en euros y por su cuenta.
    cont.hidden = !D || estado.tab === "datos" || estado.tab === "ayuda" || estado.tab === "fiscalidad";
    if (cont.hidden) return;
    const props = [{ id: "total", et: "Total" }]
      .concat((D.propietarios || []).map(p => ({ id: p.id, et: p.nombre })));
    if (!props.some(p => p.id === estado.prop)) estado.prop = "total";
    pintaSegm($("#segProp"), props, estado.prop, id => cambiaFiltro("prop", id));
    pintaSegm($("#segMon"), MONEDAS, estado.mon, id => cambiaFiltro("mon", id));
    // En «Cuentas» cada cuenta y cada producto se enseñan en SU moneda, y los totales
    // en EUR: el interruptor €/$ no pinta nada ahí.
    const vis = $("#segVis"), visEtq = $("#visEtq");
    if (vis) vis.hidden = estado.tab === "cuentas";
    if (visEtq) visEtq.hidden = estado.tab === "cuentas";
    pintaSegm($("#segVis"), [{ id: "EUR", et: "€ Euros" }, { id: "USD", et: "$ Dólares" }], estado.vis, id => {
      if (id === estado.vis) return;
      estado.vis = id;
      recuerda.guarda("patrimonio.vis", id);
      G.setMoneda(id);
      reiniciaConv();
      pintar();
    });
    const n = TODOS().length;
    const et = (props.find(p => p.id === estado.prop) || {}).et || "Total";
    const mo = (MONEDAS.find(m => m.id === estado.mon) || {}).et || "Global";
    $("#filtrosGlobalNota").textContent = filtrosActivos()
      ? `${et} · ${mo}: ${n} ${n === 1 ? "componente" : "componentes"}` : "";
  }

  /* ================================================================
     PESTAÑA 1 · PATRIMONIO
     ================================================================ */
  const idsCorto = () => TODOS().filter(p => p.largoPlazo === false).map(p => p.id);

  function pintaFiltros() {
    const cont = $("#filtros");
    cont.innerHTML = "";
    TODOS().forEach(p => {
      const on = !estado.ocultos.has(p.id);
      const b = document.createElement("button");
      b.className = "filtro";
      b.style.setProperty("--c", color(p));
      b.setAttribute("aria-pressed", String(on));
      b.title = on ? "Quitar del gráfico y de las métricas" : "Volver a incluirlo";
      b.innerHTML = `<i></i>${esc(p.corto || p.nombre)}<span class="im">${G.fmtEurCorto(valorDe(p))}</span>`;
      b.onclick = () => {
        if (on) estado.ocultos.add(p.id);
        else estado.ocultos.delete(p.id);
        pintaPatrimonio();
      };
      cont.appendChild(b);
    });
    const sep = document.createElement("span");
    sep.className = "filtroSep";
    cont.appendChild(sep);

    const cortos = idsCorto();
    const esLargo = cortos.length > 0 && cortos.length === estado.ocultos.size &&
      cortos.every(id => estado.ocultos.has(id));
    const todosOcultos = TODOS().length > 0 && TODOS().every(p => estado.ocultos.has(p.id));
    [
      { id: "todo", et: "Seleccionar todas", act: estado.ocultos.size === 0,
        fn: () => estado.ocultos.clear(),
        ayuda: "Vuelve a mostrar todos los componentes" },
      { id: "nada", et: "Quitar todas", act: todosOcultos,
        fn: () => { estado.ocultos = new Set(TODOS().map(p => p.id)); },
        ayuda: "Deja el gráfico sin componentes (puedes volver con «Seleccionar todas»)" },
      { id: "largo", et: "Solo largo plazo", act: esLargo,
        fn: () => { estado.ocultos = new Set(cortos); },
        ayuda: "Deja fuera el colchón y el efectivo: solo lo que tienes invertido a largo plazo" },
    ].forEach(pr => {
      if (pr.id === "largo" && !cortos.length) return;
      const b = document.createElement("button");
      b.className = "filtro preset";
      b.setAttribute("aria-pressed", String(pr.act));
      b.textContent = pr.et;
      b.title = pr.ayuda;
      b.onclick = () => { pr.fn(); pintaPatrimonio(); };
      cont.appendChild(b);
    });
  }

  /** Cambio del día de un producto (datos en crudo): el último valorado contra
      el cierre anterior de la última sesión que cambió. La serie rellena los
      días sin cotización repitiendo el último precio, así que el "cierre
      anterior" es el último valor distinto del actual; si todo el tramo es
      igual, no hay cambio. Con precio en vivo (bitcoin) se mide desde ese
      mismo cierre. El importe sale en la divisa de vista y escalado al
      propietario. */
  function cambioDia(p, valorActual) {
    const n = D.fechas.length;
    const s = p.serie || [];
    if (s.length < n || n < 2) return null;
    const act = valorActual != null ? valorActual : s[n - 1];
    if (act == null) return null;
    let base = null;
    for (let i = n - 2; i >= 0 && i >= n - 90; i--) {
      if (s[i] == null) continue;
      if (base == null) base = s[i];
      if (s[i] !== act) { base = s[i]; break; }
    }
    const f = factorDe(p);
    if (base == null || f <= 1e-9) return null;
    return { eur: convAhora((act - base) * f), pct: base ? (act - base) / base : null };
  }

  /** Abre la ficha de un producto: se va a Productos con él seleccionado.
      Si el producto ya no está en la cartera, no hace nada (lo dice su title). */
  function abreFicha(id) {
    if (!id) return;
    if (!(D.productos || []).some(p => p.id === id)) return;
    estado.fondo = id;
    estado.buscaFondos = "";
    irA("fondos");
  }

  /** Los componentes visibles con cambio de día que puede enseñar el ticker. */
  function candidatosTicker() {
    const out = [];
    (D.productos || []).forEach(p => {
      if (!pasaMoneda(p) || estado.ocultos.has(p.id)) return;
      const c = cambioDia(p);
      if (c && c.pct != null) out.push({ p, c });
    });
    return out;
  }

  /** El activo que toca del ticker rotatorio (uno cada X segundos). */
  function pintaTicker() {
    const cont = $("#tickerActivo");
    if (!cont) return;
    const lista = candidatosTicker();
    if (!lista.length) { cont.innerHTML = ""; cont.hidden = true; return; }
    cont.hidden = false;
    const { p, c } = lista[((estado.tick || 0) % lista.length + lista.length) % lista.length];
    const cl = c.eur >= 0 ? "pos" : "neg";
    const nm = p.corto || p.nombre;
    cont.innerHTML = `<span class="latido"></span>${esc(nm)}
      <span class="${cl}">${G.fmtEurSigno(c.eur)} · ${G.fmtPctSigno(c.pct, 2)}</span>`;
    // Pulsable: abre la ficha del que se esté viendo en ese momento. Se vuelve a
    // asignar en cada tick porque el innerHTML se reescribe cada 7 s.
    cont.dataset.id = p.id;
    cont.style.cursor = "pointer";
    cont.setAttribute("aria-label", `Abrir la ficha de ${nm}`);
    cont.title = `Última sesión de ${nm}: ${G.fmtEurSigno(c.eur)} (${G.fmtPctSigno(c.pct, 2)}). `
      + "Pulsa para abrir su ficha.";
    cont.onclick = () => abreFicha(p.id);
  }

  function pintaHero(mVis, mTodo) {
    const filtro = filtrando();
    const m = filtro ? mVis : mTodo;
    $("#heroEtq").textContent = filtro ? "Vista filtrada" : "Patrimonio neto";
    $("#heroCifra").textContent = G.fmtEur(m.valor);

    const partes = [];
    if (m.plusvalia !== null) {
      const cl = m.plusvalia >= 0 ? "pos" : "neg";
      partes.push(`<span class="${cl} fuerte">${G.fmtEurSigno(m.plusvalia)}</span>
        <span class="${cl}">(${G.fmtPctSigno(m.rentabilidad)})</span> sobre lo aportado`);
    }
    if (m.tir !== null) partes.push(`TIR anualizada <span class="fuerte">${G.fmtPctSigno(m.tir)}</span>`);

    const pv = precioVivo();
    if (pv) {
      const p = D.productos.find(x => x.id === pv.id);
      const c = p && !estado.ocultos.has(p.id) && pasaMoneda(p)
        ? cambioDia(p, pv.titulos * pv.precio) : null;
      if (c && c.pct != null) {
        // El nombre sale del producto que de verdad tiene cotización en vivo: la
        // etiqueta estaba fija en «Bitcoin» aunque el activo fuera otro (PAX Gold).
        partes.push(`<span class="pill vivo" id="pillBtc"><span class="latido"></span>${esc(p.corto || p.nombre)} en vivo
          <span class="${c.eur >= 0 ? "pos" : "neg"}">${G.fmtEurSigno(c.eur)} · ${G.fmtPctSigno(c.pct, 2)}</span></span>`);
      }
    } else if (D.vivo) {
      partes.push(`<span class="pill">Cotización a cierre del ${G.fmtFechaCorta(D.fechaExtracto)}</span>`);
    }
    // El ticker que va recorriendo todos los activos, junto al bitcoin.
    if (candidatosTicker().length)
      partes.push('<span class="pill vivo" id="tickerActivo"></span>');
    if (filtro) {
      partes.push(`<button class="pill reset" id="btnReset" title="Volver a mostrarlo todo">
        de ${G.fmtEur(mTodo.valor)} totales · ver todo</button>`);
    }
    $("#heroSub").innerHTML = partes.join('<span style="color:var(--tinta3)">·</span>');
    // La pastilla de Bitcoin también abre su ficha. Se re-asigna aquí porque
    // heroSub se vuelve a escribir cada vez que se pinta el hero.
    const btc = $("#pillBtc");
    if (btc && pv) {
      const existe = (D.productos || []).some(x => x.id === pv.id);
      btc.dataset.id = pv.id;
      btc.style.cursor = existe ? "pointer" : "default";
      const prodVivo = (D.productos || []).find(x => x.id === pv.id);
      const nmBtc = prodVivo ? (prodVivo.corto || prodVivo.nombre) : "el activo en vivo";
      btc.setAttribute("aria-label", existe ? `Abrir la ficha de ${nmBtc}`
                                            : `${nmBtc} ya no está en la cartera`);
      btc.title = existe ? `${nmBtc}: pulsa para abrir su ficha`
                         : `${nmBtc} ya no está en la cartera`;
      if (existe) btc.onclick = () => abreFicha(pv.id);
    }
    pintaTicker();
    const reset = $("#btnReset");
    if (reset) reset.onclick = () => { estado.ocultos.clear(); pintaPatrimonio(); };

    if (filtro) { $("#progEnv").hidden = true; return; }

    // Progreso medido desde cero, que es como se lee de forma natural.
    const propio = (D.objetivo && D.objetivo.activo) ? D.objetivo.importe : null;
    const siguienteHito = (D.total.hitos.find(h => h.importe > m.valor) || {}).importe;
    const sig = (propio && propio > m.valor) ? propio : siguienteHito;
    if (!sig) { $("#progEnv").hidden = true; return; }
    const pct = Math.max(0, Math.min(1, m.valor / sig));
    $("#progEnv").hidden = false;
    $("#progRelleno").style.width = (pct * 100).toFixed(1) + "%";
    $("#progIzq").innerHTML =
      `<b style="color:var(--tinta)">${G.fmtPct(pct, 1)}</b> del camino hacia ${G.fmtEurCorto(sig)}`;
    $("#progDer").textContent = "Faltan " + G.fmtEur(sig - m.valor, 0);
  }

  function pintaKPIs(m) {
    const kpis = [
      { e: "Aportado", v: G.fmtEur(m.aportado), n: `${m.numAportaciones} aportaciones` },
      {
        e: "Ganancia total", v: G.fmtEurSigno(m.plusvalia),
        n: m.rentabilidad != null ? G.fmtPctSigno(m.rentabilidad) + " sobre lo aportado" : "sin coste registrado",
        cl: m.plusvalia >= 0 ? "pos" : "neg"
      },
      { e: "TIR anualizada", v: G.fmtPctSigno(m.tir), n: "rentabilidad real del dinero", cl: m.tir >= 0 ? "pos" : "neg" },
      { e: "Ritmo mensual", v: G.fmtEur(m.ritmo), n: "media de los últimos 12 meses" },
      { e: "Racha", v: m.racha + (m.racha === 1 ? " mes" : " meses"), n: "aportando sin fallar" },
      { e: "Peor caída", v: G.fmtPctSigno(m.caida), n: m.caidaFecha ? "del patrimonio, el " + G.fmtFecha(m.caidaFecha) : "", cl: "neg" },
    ];
    $("#kpis").innerHTML = kpis.map(k =>
      `<div class="kpi"><div class="e">${k.e}</div>
       <div class="v ${k.cl || ""}">${k.v}</div><div class="n">${k.n}</div></div>`).join("");
    $("#kpisNota").textContent = filtrando()
      ? `Métricas de los ${visibles().length} componentes activos, no del patrimonio completo.` : "";
  }

  /** Las métricas del gráfico de «Total». Todas salen de series que ya están
      calculadas: no hay ningún cálculo pesado aquí.

      - `patrimonio`: el valor de la cartera cada día (lo de siempre).
      - `revalorizacion`: cuánto ha cambiado el patrimonio **desde el inicio del
        periodo que se está viendo**, así que empieza en 0 y termina en +X € (o -X).
        Es la que hace útil el zoom: con 1M se ve lo ganado este mes.
      - `ganado`: patrimonio menos lo aportado hasta ese día.

      Devuelve `{ serie, pct }`, con `pct` la variación en % cuando tiene sentido. */
  /* La TIR por punto es lo único caro del gráfico (120 ms en «Todo», 5-90 ms en
     el resto). Se guarda por (ventana, propietario, moneda, productos visibles):
     volver a una ventana ya vista cuesta 0. Al pasar de 10 entradas se vacía:
     sin persistencia y sin invalidación a mano. */
  const tirMemo = new Map();
  const TIR_MEMO_MAX = 10;

  /** TIR anualizada en cada fecha, en % (número), con los flujos ACUMULADOS hasta
      ese día. `null` donde no hay TIR que calcular (antes de la primera
      aportación, o sin cambio de signo): el gráfico lo dibuja como hueco. */
  function serieTir(m, lista) {
    const clave = [estado.rango, estado.prop, enUSD() ? "usd" : "eur",
                   lista.map(p => p.id).join(",")].join("|");
    const guardada = tirMemo.get(clave);
    if (guardada) return guardada;
    const fl = (m.flujos || []).slice().sort((a, b) => a.t - b.t);
    const serie = new Array(D.fechas.length).fill(null);
    let j = 0;
    // Solo los puntos de la ventana visible: los de antes no se dibujan y
    // calcularlos sería pagar el histórico entero en cada zoom (120 ms siempre).
    const i0 = desdeIdx();
    for (let i = i0; i < D.fechas.length; i++) {
      const t = Date.parse(D.fechas[i]);
      while (j < fl.length && fl[j].t <= t) j++;
      if (!j) continue;                       // todavía no ha entrado dinero
      const tasa = xirr(fl.slice(0, j).concat([{ t, v: m.serie[i] || 0 }]));
      serie[i] = tasa == null ? null : tasa * 100;
    }
    if (tirMemo.size >= TIR_MEMO_MAX) tirMemo.clear();
    tirMemo.set(clave, serie);
    return serie;
  }

  function serieDeMetrica(m, i0, lista) {
    const n = D.fechas.length;
    if (estado.metrica === "revalorizacion") {
      const base = m.serie[i0];
      const serie = m.serie.map((v, i) => (v == null ? 0 : v - (base || 0)));
      // El % va contra el valor con el que arranca la ventana. Mirando «Todo» ese
      // valor es 0 (la cartera empezó de nada) y un % sobre 0 no significa nada:
      // ahí se mide sobre lo aportado, que es lo que sí se puede comparar.
      const fin = m.serie[n - 1] || 0;
      if (base) return { serie, pct: (fin / base - 1) * 100, sobre: null };
      const ap = m.serieAportado[n - 1] || 0;
      return { serie, pct: ap ? (fin / ap - 1) * 100 : null, sobre: "sobre lo aportado" };
    }
    if (estado.metrica === "tir") {
      return { serie: serieTir(m, lista), pct: null, sobre: null, pctEje: true };
    }
    if (estado.metrica === "ganado") {
      const serie = m.serie.map((v, i) => (v == null ? 0 : v - (m.serieAportado[i] || 0)));
      return { serie, pct: null };
    }
    return { serie: m.serie, pct: null, sobre: null };
  }

  function pintaPrincipal(m) {
    const fechas = corta(D.fechas);
    const prods = visibles().filter(p => (p.serie || []).some(v => v));
    const cont = $("#grafPrincipal");
    let nota = "";

    // Sin componentes (botón «Quitar todas» o todos desmarcados a mano): en vez de
    // un gráfico plano en cero, un mensaje.
    if (!visibles().length) {
      cont.innerHTML = '<p class="vacio">No hay productos seleccionados. Marca alguno en la lista de '
        + 'abajo o pulsa «Seleccionar todas».</p>';
      $("#evolNota").textContent = "";
      return;
    }

    if (estado.vista === "total") {
      const i0 = desdeIdx();
      const { serie, pct, sobre, pctEje } = serieDeMetrica(m, i0, prods);
      const esPatri = estado.metrica === "patrimonio";
      G.lineaConEventos(cont, {
        fechas, valores: corta(serie), color: G.css("--s1"), alto: 330,
        overlay: esPatri
          ? { nombre: "Aportado", valores: corta(m.serieAportado) }
          : undefined,
        // Con el zoom puesto el eje se ajusta a lo que se ve: desde cero, un mes
        // o un año salen como una raya plana arriba y no se distingue nada.
        // Con revalorización o dinero ganado el cero es una referencia, no el
        // suelo: hay que poder ver los números negativos.
        desdeCero: esPatri && estado.rango === "todo",
        formatoY: pctEje ? (v => Math.round(v) + " %") : undefined,
        formatoValor: pctEje ? (v => G.fmtPctSigno(v / 100, 1)) : undefined,
      });
      if (estado.metrica === "revalorizacion") {
        const fin = serie[D.fechas.length - 1];
        nota = `Variación: ${G.fmtEurSigno(fin)}` +
               (pct == null ? "" : ` (${G.fmtPctSigno(pct, 1)}${sobre ? " " + sobre : ""})`);
      } else if (estado.metrica === "tir") {
        const con = serie.filter(v => v != null);
        nota = con.length
          ? `TIR anualizada: ${G.fmtPctSigno(con[con.length - 1] / 100, 1)}`
          : "Sin TIR en el periodo: hacen falta una aportación y un valor.";
      } else if (estado.metrica === "ganado") {
        nota = `Dinero ganado: ${G.fmtEurSigno(serie[D.fechas.length - 1])}`;
      }
    } else if (estado.vista === "dinero") {
      // Lo que pusiste tú contra lo que ha puesto el mercado.
      const tuyo = m.serie.map((v, i) => Math.min(m.serieAportado[i], v));
      const mercado = m.serie.map((v, i) => Math.max(0, v - m.serieAportado[i]));
      const bajoCoste = m.serie.some((v, i) => v > 0 && v < m.serieAportado[i] - 0.01);
      G.areaApilada(cont, {
        fechas, alto: 330,
        series: [
          { nombre: "Lo que pusiste tú", color: G.css("--tinta3"), valores: corta(tuyo) },
          { nombre: "Lo que puso el mercado", color: G.css("--s3"), valores: corta(mercado) },
        ],
      });
      nota = bajoCoste
        ? "Hubo días por debajo de lo aportado: ahí la banda verde desaparece."
        : "La banda verde es rentabilidad, no dinero tuyo.";
    } else if (estado.vista === "reparto") {
      const series = prods.map(p => ({ id: p.id, nombre: p.corto || p.nombre, color: color(p), valores: corta(p.serie) }));
      const tot = fechas.map((_, i) => series.reduce((a, s) => a + (s.valores[i] || 0), 0));
      series.forEach(s => { s.valores = s.valores.map((v, i) => tot[i] ? (v || 0) / tot[i] * 100 : 0); });
      G.areaApilada(cont, {
        fechas, series, alto: 330, maxForzado: 100,
        formatoY: v => Math.round(v) + " %",
        formatoValor: v => v.toFixed(1) + " %",
      });
    } else {
      G.areaApilada(cont, {
        fechas, alto: 330,
        series: prods.map(p => ({ id: p.id, nombre: p.corto || p.nombre, color: color(p), valores: corta(p.serie) })),
        overlay: { nombre: "Aportado", valores: corta(m.serieAportado) },
      });
      const tardios = visibles().filter(p => p.desde && p.desde > D.fechas[0] && p.aportado == null);
      if (tardios.length) {
        nota = tardios.map(p => p.corto).join(", ") + (tardios.length > 1 ? " entran" : " entra") +
          " en el seguimiento el " + G.fmtFecha(tardios[0].desde);
      }
    }
    $("#evolNota").textContent = nota;
  }

  /** Vendido del todo (0 participaciones): ya no forma parte del patrimonio, así
      que no sale en «Componentes de la cartera». Su histórico no se toca (sigue en
      el gráfico y en las métricas) y su ficha sigue en la pestaña Productos. */
  const vendido = p => p.participaciones != null && Math.abs(p.participaciones) < 1e-9;

  function pintaChips() {
    const cont = $("#chips");
    cont.innerHTML = "";
    TODOS().forEach(p => {
      if (vendido(p)) return;
      const oculto = estado.ocultos.has(p.id);
      const b = document.createElement("button");
      b.className = "chip" + (oculto ? " apagado" : "");
      b.style.setProperty("--c", color(p));
      const plTarjeta = plusvaliaDe(p);
      const rent = plTarjeta ? plTarjeta.pct : null;
      b.innerHTML = `<span class="barra"></span>
        <div class="nm"><i></i>${esc(p.corto || p.nombre)}</div>
        <div class="vl">${G.fmtEur(valorDe(p))}</div>
        <div class="pi"><span>${oculto ? "fuera del gráfico" : G.fmtPct(p.peso, 1) + " del total"}</span>
          <span class="${rent == null ? "" : rent >= 0 ? "pos" : "neg"}">${rent == null ? "—" : G.fmtPctSigno(rent, 1)}</span></div>
        <div class="sp"></div>`;
      b.onclick = () => { estado.fondo = p.id; irA("fondos"); };
      cont.appendChild(b);
      G.mini(b.querySelector(".sp"), corta(p.serie), color(p));
    });
  }

  function pintaCuentas() {
    const sec = $("#seccionCuentas");
    if (!sec) return;
    const cuentas = cuentasFiltradas();
    sec.hidden = !cuentas.length;
    if (!cuentas.length) return;
    const filas = cuentas.slice().sort((a, b) => (b.saldoEur || 0) - (a.saldoEur || 0));
    const props = {};
    (D.propietarios || []).forEach(p => { props[p.id] = p.nombre; });
    const nom = c => props[c.propietario] || c.propietario || "Compartido";
    const enEur = c => (c.saldoEur == null ? null : convAhora(c.saldoEur));
    const suma = filas.reduce((a, c) => a + (enEur(c) || 0), 0);
    const nat = estado.mon !== "global";
    const nato = v => (G.oculto && G.oculto()) ? "•••" : Number(v == null ? 0 : v).toLocaleString("es-ES",
      { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    // Lo anotado el mismo día del último saldo a mano: no está sumado en él (manda
    // el banco), pero tampoco se esconde. Puede ser negativo (una retirada).
    const pendiente = c => {
      const p = c.pendiente;
      if (!p) return "";
      const t = `${G.fmtFecha(p.fecha)} · ${p.importe >= 0 ? "+" : ""}${nato(p.importe)} ${c.moneda} anotados ese día`;
      return `<div class="subt" title="Tu saldo de ese día está anotado a mano y es el real de tu banco: estos movimientos NO están sumados en él (casi siempre ya los incluye, pero si anotaste un saldo anterior, súbelo en «Saldos y valores»).">${esc(t)}</div>`;
    };
    $("#tablaCuentas").innerHTML =
      `<thead><tr><th>Cuenta</th><th>Entidad</th><th>Propietario</th><th>Moneda</th>
        <th>Saldo</th>${nat ? "" : `<th>En ${enUSD() ? "dólares" : "euros"}</th>`}</tr></thead>
       <tbody>${filas.map(c => `<tr>
        <td><a class="cuentaLink" data-cuenta="${esc(c.id)}" href="?tab=datos&amp;vista=cuentas&amp;cuenta=${encodeURIComponent(c.id)}"
          title="Abrir la ficha de esta cuenta en «Mis datos → Cuentas»">${esc(c.nombre)}</a></td>
        <td class="subt">${esc(c.entidad || "")}</td>
        <td>${esc(nom(c))}</td>
        <td class="subt">${esc(c.moneda)}</td>
        <td>${c.saldo == null
          ? `<span class="subt" title="Todavía no tiene ningún saldo anotado: apunta un movimiento de dinero en esa cuenta o anota su saldo en «Saldos y valores».">—</span>`
          : `<span class="${c.saldo < 0 ? "neg" : ""}"${c.saldo < 0
              ? ' title="Saldo negativo: en esta cuenta has apuntado más dinero del que tiene. Mira si te falta anotar un saldo o si algún movimiento salió en realidad de otra cuenta."'
              : ""}>${nato(c.saldo)} ${esc(c.moneda)}</span>`}${pendiente(c)}</td>
        ${nat ? "" : `<td class="${enEur(c) != null && enEur(c) < 0 ? "neg" : ""}">${enEur(c) == null ? "—" : G.fmtEur(enEur(c))}</td>`}
      </tr>`).join("")}</tbody>
       <tfoot><tr><td colspan="4">${filas.length} ${filas.length === 1 ? "cuenta" : "cuentas"}</td>
        <td></td>${nat ? "" : `<td>${G.fmtEur(suma)}</td>`}</tr></tfoot>`;
    // Cada cuenta es localizable: su fila abre su ficha en «Mis datos → Cuentas».
    $("#tablaCuentas").querySelectorAll("a[data-cuenta]").forEach(a => {
      a.onclick = e => {
        e.preventDefault();
        if (window.Editor && window.Editor.verCuenta) window.Editor.verCuenta(a.dataset.cuenta);
        irA("datos");
      };
    });
  }

  function pintaDistribucion() {
    const lista = visibles();
    const datos = estado.dist === "producto"
      ? lista.filter(p => valorDe(p) > 0)
        .map(p => ({ nombre: p.corto || p.nombre, valor: valorDe(p), color: color(p), id: p.id }))
        .sort((a, b) => b.valor - a.valor)
      : agrupa(lista, estado.dist);
    const total = datos.reduce((a, x) => a + x.valor, 0);
    G.donut($("#grafDonut"), {
      datos, alto: 236, tituloCentro: filtrando() ? "Filtrado" : "Total",
      valorCentro: G.fmtEurCorto(total),
      onClick: d => { if (d.id) { estado.fondo = d.id; irA("fondos"); } }
    });
    $("#leyendaDist").innerHTML = datos.map(d =>
      `<tr><td><i style="background:${d.color}"></i>${esc(d.nombre)}</td>
       <td>${G.fmtEur(d.valor)}</td><td>${G.fmtPct(d.valor / total, 1)}</td></tr>`).join("");
  }

  function pintaBarras() {
    const am = D.aportacionesMensuales;
    const desde = D.fechas[desdeIdx()].slice(0, 7);
    const idx = am.meses.findIndex(m => m >= desde);
    const i0 = idx < 0 ? am.meses.length : idx;
    const meses = am.meses.slice(i0);
    const series = visibles()
      .filter(p => (am.porProducto[p.id] || []).some(v => v))
      .map(p => ({ nombre: p.corto || p.nombre, color: color(p),
                   valores: am.porProducto[p.id].slice(i0).map((v, i) => enUSD()
                     ? red2(v * (p._f || 1) * fxEn(ultimoIdxMes(meses[i])))
                     : v * (p._f || 1)) }));
    G.barrasApiladas($("#grafBarras"), { categorias: meses, alto: 236, series });
    const suma = meses.reduce((a, _, i) => a + series.reduce((b, s) => b + (s.valores[i] || 0), 0), 0);
    $("#notaAport").textContent = meses.length
      ? `${G.fmtEur(suma)} en ${meses.length} ${meses.length === 1 ? "mes" : "meses"}` : "";
  }

  function pintaHitos(mVista) {
    // En la web con importes ocultos no hay hitos (delatarían cifras).
    $("#hitos").closest("section").hidden = !D.total.hitos.length;
    const serie = mVista.serie || [];
    $("#hitos").innerHTML = D.total.hitos.map(h => {
      const imp = convAhora(h.importe);          // hitos en la moneda de visualización
      // El objetivo está en euros: cada día se cruza con lo que vale ese día en la
      // moneda de vista, para que el cambio de hoy no descuadre el cruce.
      const i = serie.findIndex((v, j) => v != null
        && v >= (enUSD() ? red2(h.importe * fxEn(j)) : imp));
      const fecha = i >= 0 ? D.fechas[i] : null;
      const hecho = !!fecha;
      return `<div class="hito ${hecho ? "hecho" : ""}">
        <div class="im">${G.fmtEurCorto(imp)}</div>
        <div class="fe">${hecho ? "✓ " + G.fmtFecha(fecha) : "faltan " + G.fmtEurCorto(imp - mVista.valor)}</div>
      </div>`;
    }).join("");
  }

  function pintaProyeccion() {
    const anos = +$("#rAnos").value, rent = +$("#rRent").value / 100;
    const apor = convAhora(+$("#rApor").value);
    $("#vAnos").textContent = anos;
    $("#vRent").textContent = $("#rRent").value.replace(".", ",") + " %";
    $("#vApor").textContent = G.fmtEur(apor);

    const m = metricas(visibles());
    const rm = rent / 12, n = anos * 12;
    const fechas = [], valores = [], aportado = [];
    const base = new Date(D.fechaExtracto);
    let v = m.valor, ap = m.aportado;
    for (let i = 0; i <= n; i++) {
      const f = new Date(base.getFullYear(), base.getMonth() + i, 1);
      fechas.push(f.toISOString().slice(0, 10));
      valores.push(Math.round(v));
      aportado.push(Math.round(ap));
      v = v * (1 + rm) + apor;
      ap += apor;
    }
    G.lineaConEventos($("#grafProy"), {
      fechas, valores, color: G.css("--s3"), alto: 250,
      overlay: { nombre: "Habré aportado", valores: aportado },
    });
    const fin = valores[valores.length - 1], apFin = aportado[aportado.length - 1];
    $("#proyResumen").innerHTML =
      `Partiendo de ${G.fmtEur(m.valor, 0)}${filtrando() ? " (vista filtrada)" : ""},
       en <b class="fuerte">${anos} años</b> tendrías <b class="fuerte">${G.fmtEur(fin, 0)}</b>
       <span style="color:var(--tinta3)">·</span> habrías aportado ${G.fmtEur(apFin, 0)}
       <span style="color:var(--tinta3)">·</span> el mercado pondría
       <span class="pos fuerte">${G.fmtEur(fin - apFin, 0)}</span>`;
  }

  function pintaTabla() {
    if (estado.tablaFiltro !== "todos" &&
        !visibles().some(p => p.id === estado.tablaFiltro)) estado.tablaFiltro = "todos";
    const filas = [];
    visibles().forEach(p => (p.aportaciones || []).forEach(a => {
      if (!a.importe) return;
      filas.push({
        fecha: a.fecha, producto: p.corto || p.nombre, color: color(p), id: p.id,
        importe: a.importe, valor: a.valor,
        pl: a.valor != null ? a.valor - a.importe : null,
        rent: a.valor != null && a.importe ? (a.valor - a.importe) / a.importe : null,
      });
    }));
    const f = estado.tablaFiltro === "todos" ? filas : filas.filter(x => x.id === estado.tablaFiltro);
    const o = estado.ordenTabla;
    f.sort((a, b) => {
      const va = a[o.col], vb = b[o.col];
      const c = va == null ? -1 : vb == null ? 1 : va > vb ? 1 : va < vb ? -1 : 0;
      return o.desc ? -c : c;
    });
    const cols = [["fecha", "Fecha"], ["producto", "Producto"], ["importe", "Aportado"],
    ["valor", "Vale hoy"], ["pl", "Plusvalía"], ["rent", "Rentabilidad"]];
    $("#tablaMov").innerHTML =
      `<thead><tr>${cols.map(c => `<th class="orden" data-c="${c[0]}">${c[1]}${o.col === c[0] ? (o.desc ? " ↓" : " ↑") : ""}</th>`).join("")}</tr></thead>
       <tbody>${f.map(r => `<tr>
        <td>${G.fmtFecha(r.fecha)}</td>
        <td><i class="pt" style="background:${r.color}"></i>${esc(r.producto)}</td>
        <td>${G.fmtEur(r.importe)}</td>
        <td>${r.valor != null ? G.fmtEur(r.valor) : "—"}</td>
        <td class="${r.pl >= 0 ? "pos" : "neg"}">${r.pl != null ? G.fmtEurSigno(r.pl) : "—"}</td>
        <td class="${r.rent >= 0 ? "pos" : "neg"}">${r.rent != null ? G.fmtPctSigno(r.rent, 1) : "—"}</td>
      </tr>`).join("")}</tbody>`;
    $("#tablaMov").querySelectorAll("th.orden").forEach(th => {
      th.onclick = () => {
        const c = th.dataset.c;
        estado.ordenTabla = { col: c, desc: o.col === c ? !o.desc : true };
        pintaTabla();
      };
    });
    $("#notaTabla").textContent =
      `${f.length} movimientos · ${G.fmtEur(f.reduce((a, r) => a + r.importe, 0))}`;
  }

  function pintaPatrimonio() {
    const mTodo = metricas(TODOS_CRUDOS());          // todo, sin ningún filtro
    const mVis = filtrando() ? metricas(visibles()) : metricas(TODOS());
    pintaFiltros();
    pintaHero(mVis, mTodo);
    pintaKPIs(mVis);
    pintaVariaciones(mVis);
    pintaPrincipal(mVis);
    pintaChips();
    pintaCuentas();
    pintaDistribucion();
    pintaBarras();
    pintaHitos(mVis);
    pintaProyeccion();
    pintaTabla();
    pintaSegm($("#segRango"), RANGOS, estado.rango, id => {
      estado.rango = id; recuerda.guarda("patrimonio.rango", id); pintaPatrimonio();
    });
    const segMet = $("#segMetrica");
    if (segMet) {
      // Las métricas solo tienen sentido sobre el patrimonio: en «Por producto»,
      // «Tu dinero vs mercado» y «Reparto %» el selector no pinta nada.
      segMet.hidden = estado.vista !== "total";
      if (!segMet.hidden) {
        pintaSegm(segMet, [
          { id: "patrimonio", et: "Patrimonio" },
          { id: "revalorizacion", et: "Revalorización" },
          { id: "ganado", et: "Dinero ganado" },
          { id: "tir", et: "TIR anualizada" },
        ], estado.metrica, id => { estado.metrica = id; pintaPatrimonio(); });
      }
    }
    pintaSegm($("#segVista"), [
      { id: "apilado", et: "Por producto" }, { id: "total", et: "Total" },
      { id: "dinero", et: "Tu dinero vs mercado" }, { id: "reparto", et: "Reparto %" }
    ], estado.vista, id => { estado.vista = id; pintaPatrimonio(); });
    pintaSegm($("#segDist"), [
      { id: "clase", et: "Activo" }, { id: "producto", et: "Producto" },
      { id: "entidad", et: "Entidad" }, { id: "tipo", et: "Tipo" }
    ], estado.dist, id => { estado.dist = id; pintaDistribucion(); });
    pintaSegm($("#segTabla"), [{ id: "todos", et: "Todos" }].concat(
      visibles().filter(p => (p.aportaciones || []).some(a => a.importe))
        .map(p => ({ id: p.id, et: p.corto || p.nombre }))),
      estado.tablaFiltro, id => { estado.tablaFiltro = id; pintaTabla(); });
  }

  /* ----------------------------------------------------------------
     Variación del patrimonio por ventanas (bloque a la derecha del hero)
     ----------------------------------------------------------------
     Los cuatro recuadros leen SIEMPRE de la serie del motor (`m.serie`), la misma
     que dibuja el gráfico grande, que ya viene filtrada por propietario y
     convertida a la moneda elegida. Aquí sólo se restan dos puntos de esa serie:
     ningún cálculo de patrimonio se rehace por nuestra cuenta. */
  const VAR_RANGOS = [
    { id: "sesion", et: "Última sesión" },
    { id: "7", et: "7 días", dias: 7 },
    { id: "30", et: "30 días", dias: 30 },
    { id: "mes", et: "Mes actual" },
  ];

  /** La fecha `iso` menos `n` días naturales. */
  const restaDias = (iso, n) =>
    new Date(Date.parse(iso + "T00:00:00Z") - n * 86400000).toISOString().slice(0, 10);

  /** Último índice de `D.fechas` con fecha <= `iso` (búsqueda binaria; -1 si no hay). */
  function idxHasta(iso) {
    let lo = 0, hi = D.fechas.length - 1, r = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (D.fechas[mid] <= iso) { r = mid; lo = mid + 1; } else { hi = mid - 1; }
    }
    return r;
  }

  /** Índice donde arranca la ventana de `r`. `null` si no hay histórico suficiente;
      `n-1` es una ventana de un solo día (variación 0: el caso «es día 1»). */
  function inicioVentana(r) {
    const n = D.fechas.length;
    if (n < 2) return null;
    const ultima = D.fechas[n - 1];
    if (r.id === "sesion") return n - 2;
    // El mes arranca en el CIERRE del último día del mes anterior (30-nov para
    // diciembre), no en el del día 1: así coincide con «El mes» y con «Periodo»
    // (el motor usa ant = primer día del mes - 1 en resumen_mensual).
    const i = r.id === "mes" ? idxHasta(ultima.slice(0, 8) + "01") - 1
                             : idxHasta(restaDias(ultima, r.dias));
    if (i < 0 || i > n - 1) return null;
    return i;                       // i === n-1 -> mismo día: variación 0, no «sin datos»
  }

  /** {sinDatos} o {i0, dif, pct, desde, hasta} para una ventana.
      `dif` es el cambio del patrimonio (incluye lo aportado). `pct` es la RENTABILIDAD
      de la cartera (TWR, índice encadenado, sin las aportaciones) entre esos dos días:
      la misma cifra que muestran «El mes» y «Periodo» para la misma ventana. `ic` es ese
      índice (idxCartera()); se pasa ya calculado para no rehacerlo en cada recuadro. */
  function datosVar(r, m, ic) {
    const n = D.fechas.length;
    const i0 = inicioVentana(r);
    if (i0 === null || !m || !m.serie) return { sinDatos: true };
    const fin = m.serie[n - 1], ini = m.serie[i0];
    if (fin == null || ini == null) return { sinDatos: true };
    const dif = fin - ini;
    const pct = (ic && ic[i0] != null && ic[n - 1] != null) ? ic[n - 1] / ic[i0] - 1 : null;
    return { sinDatos: false, i0, dif, pct,
             desde: D.fechas[i0], hasta: D.fechas[n - 1] };
  }

  /** Un recuadro. El color lo pone la clase (`sube`/`baja`), no el texto. */
  function cajaVar(r, m, ic) {
    const d = datosVar(r, m, ic);
    const clases = ["varBox"];
    if (estado.varRango === r.id) clases.push("activo");
    if (!d.sinDatos) {
      if (d.dif > 0.005) clases.push("sube");
      else if (d.dif < -0.005) clases.push("baja");
    }
    // Un cero exacto se enseña sin signo («0,00 €», no «+0,00 €»).
    const cero = !d.sinDatos && Math.abs(d.dif) < 0.005;
    const eurTxt = d.sinDatos ? "—" : (cero ? G.fmtEur(0) : G.fmtEurSigno(d.dif));
    const pctTxt = d.sinDatos ? "" : (d.pct == null ? "—" : G.fmtPctSigno(d.pct, 2));
    const titulo = d.sinDatos
      ? `${r.et}: todavía no hay histórico suficiente para este periodo`
      : `${r.et}: del ${d.desde} al ${d.hasta}`;
    return `<button type="button" class="${clases.join(" ")}" data-var="${r.id}"
      title="${esc(titulo)}" aria-pressed="${estado.varRango === r.id}">
      <span class="vEtq">${esc(r.et)}</span>
      <span class="vEur">${eurTxt}</span>
      <span class="vPct">${pctTxt}</span></button>`;
  }

  /** El gráfico del periodo elegido (mismo motor de dibujo que el gráfico grande). */
  function pintaVarGraf(m) {
    const cont = $("#varGraf");
    if (!cont) return;
    const r = VAR_RANGOS.find(x => x.id === estado.varRango) || VAR_RANGOS[2];
    const i0 = inicioVentana(r);
    if (i0 === null || !m || !m.serie || D.fechas.length < 2) {
      cont.innerHTML = '<p class="vacio">Sin datos suficientes para este periodo.</p>';
      return;
    }
    G.lineaConEventos(cont, {
      fechas: D.fechas.slice(i0), valores: m.serie.slice(i0),
      color: G.css("--s1"), alto: 110, desdeCero: false,
    });
  }

  let mVar = null;                  // la última métrica filtrada, para repintar sin recalcular
  function pintaVariaciones(m) {
    if (m) mVar = m;
    const cont = $("#varBoxes");
    if (!cont || !mVar || !D.fechas || !D.fechas.length) return;
    const ic = idxCartera();
    cont.innerHTML = VAR_RANGOS.map(r => cajaVar(r, mVar, ic)).join("");
    cont.querySelectorAll("[data-var]").forEach(b => {
      b.onclick = () => { estado.varRango = b.dataset.var; pintaVariaciones(); };
    });
    pintaVarGraf(mVar);
  }

  /* ================================================================
     PESTAÑA 2 · EL MES
     ================================================================ */
  function pintaMes() {
    const rm = D.resumenMensual || [];
    if (!rm.length) { $("#mesCifra").textContent = "—"; return; }
    if (estado.mes == null || estado.mes < 0 || estado.mes >= rm.length) estado.mes = rm.length - 1;
    const r = rm[estado.mes];
    // Cifras del mes en la moneda de visualización: «al empezar» va con el cambio
    // del primer día del mes y «al cerrar» (y lo aportado dentro del mes) con el
    // del último, para que el riesgo de cambio entre en la cifra como en el resto.
    const iIniMes = D.fechas.findIndex(x => x.slice(0, 7) === r.mes);
    const iFinMes = ultimoIdxMes(r.mes);
    const cvI = v => (v == null || !enUSD()) ? v : red2(v * fxEn(iIniMes));
    const cvF = v => (v == null || !enUSD()) ? v : red2(v * fxEn(iFinMes));

    // Con los filtros globales encima, las cifras de este mes se vuelven a sumar.
    const filas = visibles().map(p => {
      const d = r.porProducto[p.id];
      if (!d) return null;
      const f = p._f || 1;
      const ini = cvI(d.inicio * f), ap = cvF(d.aportado * f),
            fin = cvF(d.fin * f), nue = cvF((d.nuevo || 0) * f);
      // El mercado es lo que sobra: así «de A a B» cuadra con aportado + mercado
      // también cuando cada cifra lleva el cambio de su propio día.
      return { p, d: { inicio: ini, aportado: ap, fin, nuevo: nue,
                       mercado: fin - ini - ap - nue } };
    }).filter(Boolean);
    const T = filtrando()
      ? filas.reduce((a, x) => ({ inicio: a.inicio + x.d.inicio, aportado: a.aportado + x.d.aportado,
          mercado: a.mercado + x.d.mercado, fin: a.fin + x.d.fin, nuevo: a.nuevo + (x.d.nuevo || 0) }),
          { inicio: 0, aportado: 0, mercado: 0, fin: 0, nuevo: 0 })
      : { inicio: cvI(r.inicio), aportado: cvF(r.aportado), fin: cvF(r.fin),
          mercado: cvF(r.fin) - cvI(r.inicio) - cvF(r.aportado) - cvF(r.nuevo),
          nuevo: cvF(r.nuevo) };
    // La rentabilidad del mes se calcula con la misma fórmula que el motor (índice
    // encadenado, limpio de cuándo entra el dinero) pero sobre las cifras de la
    // vista: así el porcentaje en euros y en dólares es el mismo tipo de número y
    // en euros sin filtros sale el del motor.
    const rentMes = (() => {
      // Igual que el motor: índice encadenado de los productos con cotización
      // (que no cuente cuándo metiste el dinero), pero con las cifras de la vista.
      const lista = visibles().filter(p => p.origen === "csv" || p.origen === "ordenes");
      const n = D.fechas.length;
      const serie = new Array(n).fill(null), fl = new Array(n).fill(0);
      let hay = false;
      lista.forEach(p => {
        const s = p.serie || [];
        for (let i = 0; i < n; i++) if (s[i] != null) { serie[i] = (serie[i] || 0) + s[i]; hay = true; }
        (p.flujos || []).forEach(([f, v]) => { const i = idxFecha(f); if (i >= 0) fl[i] -= v; });
      });
      const idx = hay ? indiceTWR(serie, fl) : null;
      const b = idx && iIniMes > 0 ? idx[iIniMes - 1] : (idx ? 100 : null);
      const v = (b && idx[iFinMes] != null) ? idx[iFinMes] / b - 1 : null;
      if (v != null) return v;
      return (!filtrando() && !enUSD()) ? r.rentabilidad
                                        : (T.inicio > 0 ? T.mercado / T.inicio : null);
    })();
    const Tm = T;

    const sel = $("#mesSel");
    if (sel.options.length !== rm.length) {
      sel.innerHTML = rm.map((x, i) => `<option value="${i}">${G.fmtMes(x.mes)}</option>`).join("");
    }
    sel.value = String(estado.mes);
    $("#mesPrev").disabled = estado.mes === 0;
    $("#mesNext").disabled = estado.mes === rm.length - 1;

    const cambio = Tm.fin - Tm.inicio;
    // El titular es el cambio REAL: lo que aportaste mas lo que hizo el mercado.
    // Incorporar una cuenta al panel mueve el saldo pero no es dinero ganado,
    // asi que va aparte y no infla la cifra grande.
    const real = Tm.aportado + Tm.mercado;
    const ultimo = estado.mes === rm.length - 1;
    $("#mesEtq").textContent = ultimo ? "Cambio en lo que va de mes" : "Cambio del mes";
    $("#mesCifra").textContent = G.fmtEurSigno(real);
    $("#mesCifra").className = "hCifra " + (real >= 0 ? "pos" : "neg");
    $("#mesNota").textContent = ultimo
      ? "Mes en curso, con datos hasta el " + G.fmtFecha(D.fechaExtracto) : "";
    const trozos = [`De <span class="fuerte">${G.fmtEur(Tm.inicio)}</span> a <span class="fuerte">${G.fmtEur(Tm.fin)}</span>`];
    if (rentMes != null) {
      trozos.push(`rentabilidad de la cartera
        <span class="${rentMes >= 0 ? "pos" : "neg"} fuerte">${G.fmtPctSigno(rentMes)}</span>`);
    }
    if (T.nuevo) {
      trozos.push(`<span class="pill">de la diferencia, ${G.fmtEur(Tm.nuevo)} son cuentas que entran al panel</span>`);
    }
    $("#mesSub").innerHTML = trozos.join('<span style="color:var(--tinta3)">·</span>');

    const tarjetas = [
      { e: "Lo pusiste tú", v: G.fmtEur(Tm.aportado), n: "aportaciones del mes", c: G.css("--s1") },
      {
        e: "Lo puso el mercado", v: G.fmtEurSigno(Tm.mercado), n: "revalorización, sin tocar nada",
        c: G.css("--s3"), cl: Tm.mercado >= 0 ? "pos" : "neg"
      },
    ];
    if (Tm.nuevo) tarjetas.push({
      e: "Nuevo en el panel", v: G.fmtEur(Tm.nuevo),
      n: "no es dinero nuevo: es que empiezas a seguirlo", c: G.css("--s7")
    });
    $("#mesTarjetas").innerHTML = tarjetas.map(t =>
      `<div class="mesT" style="--c:${t.c}"><span class="barra"></span>
        <div class="e">${t.e}</div><div class="v ${t.cl || ""}">${t.v}</div><div class="n">${t.n}</div></div>`).join("");

    // tabla por componente (filas ya calculadas arriba, con los filtros aplicados)
    const hayNuevo = filas.some(x => x.d.nuevo);
    const colNuevo = hayNuevo ? "<th>Entra al panel</th>" : "";
    $("#mesTabla").innerHTML =
      `<thead><tr><th>Componente</th><th>Al empezar</th><th>Aportaste</th>
        <th>Mercado</th>${colNuevo}<th>Al cerrar</th><th>Variación</th></tr></thead>
       <tbody>${filas.map(({ p, d }) => {
        const var_ = d.fin - d.inicio;
        return `<tr>
          <td><i class="pt" style="background:${color(p)}"></i>${esc(p.corto || p.nombre)}</td>
          <td>${G.fmtEur(d.inicio)}</td>
          <td>${d.aportado ? G.fmtEur(d.aportado) : "—"}</td>
          <td class="${d.mercado >= 0 ? "pos" : "neg"}">${G.fmtEurSigno(d.mercado)}</td>
          ${hayNuevo ? `<td>${d.nuevo ? G.fmtEur(d.nuevo) : "—"}</td>` : ""}
          <td>${G.fmtEur(d.fin)}</td>
          <td class="${var_ >= 0 ? "pos" : "neg"}">${G.fmtEurSigno(var_)}</td></tr>`;
      }).join("")}</tbody>
       <tfoot><tr><td>Total</td><td>${G.fmtEur(Tm.inicio)}</td><td>${G.fmtEur(Tm.aportado)}</td>
        <td class="${Tm.mercado >= 0 ? "pos" : "neg"}">${G.fmtEurSigno(Tm.mercado)}</td>
        ${hayNuevo ? `<td>${G.fmtEur(Tm.nuevo)}</td>` : ""}
        <td>${G.fmtEur(Tm.fin)}</td>
        <td class="${cambio >= 0 ? "pos" : "neg"}">${G.fmtEurSigno(cambio)}</td></tr></tfoot>`;
    $("#mesTablaNota").textContent = Tm.nuevo
      ? `Incluye ${G.fmtEur(Tm.nuevo)} que entran al seguimiento este mes.` : "";

    // El gráfico del mes enseña SOLO el mes que estás viendo: aquí no tiene
    // sentido arrastrar todo el histórico (para eso está la pestaña Patrimonio).
    const i0Mes = Math.max(0, iIniMes);
    const mMes = metricas(visibles());
    G.lineaConEventos($("#grafMesDia"), {
      fechas: D.fechas.slice(i0Mes, iFinMes + 1),
      valores: mMes.serie.slice(i0Mes, iFinMes + 1),
      color: G.css("--s1"), alto: 260, desdeCero: false,
      overlay: { nombre: "Aportado", valores: mMes.serieAportado.slice(i0Mes, iFinMes + 1) },
    });

    // histórico de esfuerzo vs mercado (con los filtros, mes a mes)
    const mesDe = x => {
      const iIni = D.fechas.findIndex(s => s.slice(0, 7) === x.mes);
      const iFin = ultimoIdxMes(x.mes);
      const cI = v => (v == null || !enUSD()) ? v || 0 : red2(v * fxEn(iIni));
      const cF = v => (v == null || !enUSD()) ? v || 0 : red2(v * fxEn(iFin));
      if (!filtrando()) {
        const ini = cI(x.inicio), fin = cF(x.fin), ap = cF(x.aportado), nue = cF(x.nuevo);
        return { mes: x.mes, aportado: ap, mercado: fin - ini - ap - nue };
      }
      let ini = 0, ap = 0, fin = 0, nue = 0;
      visibles().forEach(p => {
        const d = (x.porProducto || {})[p.id];
        if (d) { const f = p._f || 1;
          ini += d.inicio * f; ap += d.aportado * f; fin += d.fin * f; nue += (d.nuevo || 0) * f; }
      });
      return { mes: x.mes, aportado: cF(ap), mercado: cF(fin) - cI(ini) - cF(ap) - cF(nue) };
    };
    // ...y la comparativa mes a mes también se ancla al mes que estás viendo:
    // los 18 meses que acaban en él, no los 18 últimos del histórico.
    const desdeMes = Math.max(0, estado.mes - 17);
    const ult = rm.slice(desdeMes, estado.mes + 1).map(mesDe);
    if ($("#mesHistNota")) {
      $("#mesHistNota").textContent = ult.length > 1
        ? `De ${G.fmtMes(ult[0].mes)} a ${G.fmtMes(ult[ult.length - 1].mes)}: lo que aportaste tú y, encima, lo que puso o quitó el mercado.`
        : "Lo que aportaste tú, y encima lo que puso o quitó el mercado.";
    }
    G.barrasAgrupadas($("#grafMesHist"), {
      categorias: ult.map(x => x.mes), alto: 250,
      formatoCat: G.fmtMes,
      series: [
        { nombre: "Lo pusiste tú", color: G.css("--s1"), valores: ult.map(x => x.aportado) },
        { nombre: "Lo puso el mercado", color: G.css("--s3"), valores: ult.map(x => x.mercado) },
      ],
    });
  }

  /* ================================================================
     PESTAÑA 2b · PERIODO — rango libre (últimos X, año Y o dos fechas)
     ================================================================ */
  const UDIAS = { u7: 7, u15: 15, u30: 30, u90: 90, u180: 180, u365: 365 };
  const sumaISO = (iso, dias) => {
    // En UTC: así «hoy menos 14 días» no se desfasa un día con toISOString.
    const t = new Date(iso + "T00:00:00Z");
    t.setUTCDate(t.getUTCDate() + dias);
    return t.toISOString().slice(0, 10);
  };
  /** Fechas (desde/hasta) del periodo elegido. */
  function rangoPeriodo() {
    const hoy = D.fechaExtracto;
    const v = estado.periodo;
    if (v === "pers") return { desde: estado.perDesde || D.fechas[0], hasta: estado.perHasta || hoy };
    if (v === "ytd") return { desde: hoy.slice(0, 4) + "-01-01", hasta: hoy };
    if (v[0] === "a" && v.length === 5) return { desde: v.slice(1) + "-01-01", hasta: v.slice(1) + "-12-31" };
    const dias = UDIAS[v] || 30;
    return { desde: sumaISO(hoy, -(dias - 1)), hasta: hoy };
  }
  /** iAntes = último día ANTES del periodo (−1 si empieza desde el principio),
      iFin = último día dentro del periodo. */
  function indicesPeriodo() {
    const f = D.fechas;
    const { desde, hasta } = rangoPeriodo();
    const h = hasta < D.fechaExtracto ? hasta : D.fechaExtracto;
    let iFin = -1;
    for (let i = f.length - 1; i >= 0; i--) { if (f[i] <= h) { iFin = i; break; } }
    let iAntes = -1;
    for (let i = f.length - 1; i >= 0; i--) { if (f[i] < desde) { iAntes = i; break; } }
    return { desde, hasta: h, iAntes, iFin };
  }
  /** Aportado de un componente dentro del rango (iAntes, iFin]. Espejo exacto
      del resumen_mensual del motor: el efectivo por su curva de aportado (saldo
      menos rendimiento); el resto por sus flujos (compras suman, ventas y
      dividendos cobrados restan). En dólares cada flujo va con el cambio de su día. */
  function aportadoRango(p, iAntes, iFin) {
    if (p.tipoClave === "efectivo") {
      const sa = p.serieAportado || [];
      const a1 = sa[iFin], a0 = iAntes >= 0 ? sa[iAntes] : null;
      if (a1 == null) return 0;
      return a1 - (a0 == null ? 0 : a0);
    }
    let ap = 0;
    (p.flujos || []).forEach(([f, v]) => {
      const i = idxFecha(f);
      if (i > iAntes && i <= iFin) ap += -v;
    });
    return ap;
  }
  /** Resumen de un rango para una lista de componentes. */
  function resumenRango(lista, iAntes, iFin) {
    const filas = [];
    let inicio = 0, fin = 0, aportado = 0, nuevo = 0;
    lista.forEach(p => {
      const s = p.serie || [];
      const pv0 = iAntes >= 0 ? (s[iAntes] || 0) : 0;
      const pv1 = s[iFin] || 0;
      const ap = aportadoRango(p, iAntes, iFin);
      const estrena = (iAntes < 0 || s[iAntes] == null) && s[iFin] != null;
      const pnuevo = (estrena && p.aportado == null) ? pv1 : 0;
      if (!(pv1 || pv0 || ap)) return;
      inicio += pv0; fin += pv1; aportado += ap; nuevo += pnuevo;
      filas.push({ p, inicio: pv0, fin: pv1, aportado: ap, nuevo: pnuevo,
                   mercado: pv1 - pv0 - ap - pnuevo });
    });
    return { filas, inicio, fin, aportado, nuevo, mercado: fin - inicio - aportado - nuevo };
  }

  const nombreCuenta = id => {
    const c = (D.cuentas || []).find(x => x.id === id);
    return c ? (c.nombre || c.id) : (id || "—");
  };
  const nombreProp = id => {
    const pr = (D.propietarios || []).find(x => x.id === id);
    if (pr) return pr.nombre;
    return id ? id.charAt(0).toUpperCase() + id.slice(1) : "—";
  };

  /** Las aportaciones una a una del periodo, para el detalle de «Lo pusiste tú».
      Misma aritmética que `aportadoRango`: flujos en los productos y saltos de
      `serieAportado` en las cuentas de efectivo, para que el total cuadre. */
  function filasAportado(lista, iAntes, iFin) {
    const out = [];
    lista.forEach(p => {
      const nm = p.corto || p.nombre;
      const base = { producto: nm, cuenta: p.cuenta, propietario: p.propietario };
      if (p.tipoClave === "efectivo") {
        const sa = p.serieAportado || [];
        if (sa[iFin] == null) return;                 // igual que aportadoRango: 0
        for (let i = Math.max(0, iAntes + 1); i <= iFin; i++) {
          const a1 = sa[i];
          if (a1 == null) continue;
          const a0 = i > 0 && sa[i - 1] != null ? sa[i - 1] : 0;
          const d = a1 - a0;
          if (Math.abs(d) < 0.005) continue;
          out.push({ ...base, fecha: D.fechas[i], importe: d });
        }
      } else {
        (p.flujos || []).forEach(([f, v]) => {
          const i = idxFecha(f);
          if (i > iAntes && i <= iFin) out.push({ ...base, fecha: f, importe: -v });
        });
      }
    });
    out.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
    return out;
  }

  function abreModalPeriodo(titulo, sub, tabla) {
    const d = $("#modalPeriodo");
    if (!d) return;
    $("#mpTitulo").textContent = titulo;
    $("#mpSub").innerHTML = sub;
    $("#mpTabla").innerHTML = tabla;
    if (!d.open) d.showModal();
  }
  function cierraModalPeriodo() {
    const d = $("#modalPeriodo");
    if (d && d.open) d.close();
  }
  const SIN_DATOS = `<tbody><tr><td colspan="9" class="vacio">Sin datos en este periodo.</td></tr></tbody>`;

  /** Detalle de «Lo pusiste tú»: fecha, producto, cuenta, propietario e importe. */
  function detalleAportado(T, lista, iAntes, iFin) {
    const filas = filasAportado(lista, iAntes, iFin);
    const total = filas.reduce((s, f) => s + f.importe, 0);
    if (!filas.length) {
      return abreModalPeriodo("Lo que pusiste tú", "Aportaciones en el periodo", SIN_DATOS);
    }
    abreModalPeriodo("Lo que pusiste tú",
      `${filas.length} ${filas.length === 1 ? "movimiento" : "movimientos"} · `
      + `total <b>${G.fmtEur(total)}</b>`,
      `<thead><tr><th>Fecha</th><th>Producto</th><th>Cuenta</th><th>Propietario</th>
        <th style="text-align:right">Importe</th></tr></thead><tbody>
       ${filas.map(f => `<tr>
          <td>${G.fmtFecha(f.fecha)}</td>
          <td>${esc(f.producto)}</td>
          <td>${esc(nombreCuenta(f.cuenta))}</td>
          <td>${esc(nombreProp(f.propietario))}</td>
          <td style="text-align:right" class="${f.importe >= 0 ? "pos" : "neg"}">${G.fmtEurSigno(f.importe)}</td>
        </tr>`).join("")}
       </tbody><tfoot><tr><td colspan="4"><b>Total</b></td>
         <td style="text-align:right"><b>${G.fmtEur(total)}</b></td></tr></tfoot>`);
  }

  /** Detalle de «Lo puso el mercado»: contribución de cada producto al resultado. */
  function detalleMercado(T) {
    const filas = T.filas.filter(f => Math.abs(f.mercado) > 0.005)
      .sort((a, b) => b.mercado - a.mercado);
    if (!filas.length) {
      return abreModalPeriodo("Lo que puso el mercado", "Revalorización en el periodo", SIN_DATOS);
    }
    const tot = T.mercado;
    const pct = v => (Math.abs(tot) < 0.005 ? "—" : G.fmtPctSigno(v / tot));
    abreModalPeriodo("Lo que puso el mercado",
      `Revalorización de <b>${G.fmtEurSigno(tot)}</b> · de cada 100 € de ganancia, cuánto pone cada uno`,
      `<thead><tr><th>Producto</th><th style="text-align:right">Contribución</th>
        <th style="text-align:right">% del total</th></tr></thead><tbody>
       ${filas.map(f => `<tr>
          <td><i class="pt" style="background:${color(f.p)}"></i>${esc(f.p.corto || f.p.nombre)}</td>
          <td style="text-align:right" class="${f.mercado >= 0 ? "pos" : "neg"}">${G.fmtEurSigno(f.mercado)}</td>
          <td style="text-align:right" class="${f.mercado >= 0 ? "pos" : "neg"}">${pct(f.mercado)}</td>
        </tr>`).join("")}
       </tbody><tfoot><tr><td><b>Total</b></td>
         <td style="text-align:right" class="${tot >= 0 ? "pos" : "neg"}"><b>${G.fmtEurSigno(tot)}</b></td>
         <td style="text-align:right"><b>${Math.abs(tot) < 0.005 ? "—" : "100 %"}</b></td></tr></tfoot>`);
  }

  function pintaPeriodo() {
    const sel = $("#perSel");
    if (!sel) return;
    if (!sel.options.length) {          // opciones: se construyen una vez
      const anos = [];
      for (let y = +D.fechaExtracto.slice(0, 4); y >= +D.fechas[0].slice(0, 4); y--) anos.push(y);
      sel.innerHTML = [
        '<optgroup label="Últimos días, semanas o meses">',
        '<option value="u7">Últimos 7 días (1 semana)</option>',
        '<option value="u15">Últimos 15 días</option>',
        '<option value="u30">Últimos 30 días (1 mes)</option>',
        '<option value="u90">Últimos 3 meses</option>',
        '<option value="u180">Últimos 6 meses</option>',
        '<option value="u365">Últimos 12 meses</option>',
        '</optgroup><optgroup label="Años completos">',
        '<option value="ytd">Lo que va del año</option>',
        ...anos.map(y => `<option value="a${y}">Año ${y} completo</option>`),
        '</optgroup><optgroup label="Dos fechas">',
        '<option value="pers">Del… al… (elegir fechas)</option>',
        '</optgroup>',
      ].join("");
    }
    if (![...sel.options].some(o => o.value === estado.periodo)) estado.periodo = "u30";
    sel.value = estado.periodo;
    sel.onchange = () => {
      estado.periodo = sel.value;
      recuerda.guarda("patrimonio.periodo", sel.value);
      if (sel.value === "pers" && !estado.perDesde) {
        estado.perDesde = sumaISO(D.fechaExtracto, -29);
        estado.perHasta = D.fechaExtracto;
      }
      pintaPeriodo();
    };
    const pers = estado.periodo === "pers";
    $("#perFechas").hidden = !pers;
    const dEl = $("#perDesde"), hEl = $("#perHasta");
    dEl.min = hEl.min = D.fechas[0];
    dEl.max = hEl.max = D.fechaExtracto;
    if (pers) {
      if (estado.perDesde > estado.perHasta) estado.perHasta = estado.perDesde;
      dEl.value = estado.perDesde;
      hEl.value = estado.perHasta;
      dEl.onchange = () => {
        estado.perDesde = dEl.value || D.fechas[0];
        if (estado.perDesde > estado.perHasta) { estado.perHasta = estado.perDesde; hEl.value = estado.perHasta; }
        recuerda.guarda("patrimonio.perDesde", estado.perDesde);
        recuerda.guarda("patrimonio.perHasta", estado.perHasta);
        pintaPeriodo();
      };
      hEl.onchange = () => {
        estado.perHasta = hEl.value || D.fechaExtracto;
        if (estado.perHasta < estado.perDesde) { estado.perDesde = estado.perHasta; dEl.value = estado.perDesde; }
        recuerda.guarda("patrimonio.perDesde", estado.perDesde);
        recuerda.guarda("patrimonio.perHasta", estado.perHasta);
        pintaPeriodo();
      };
    }
    pintaPeriodoCifras();
  }

  function pintaPeriodoCifras() {
    const { desde, hasta, iAntes, iFin } = indicesPeriodo();
    const vacio = iFin < 0 || iFin <= iAntes;
    $("#perNota").textContent = vacio ? "" : `${G.fmtFecha(desde)} – ${G.fmtFecha(hasta)}`;
    if (vacio) {
      $("#perCifra").textContent = "—";
      $("#perCifra").className = "hCifra";
      $("#perEtq").textContent = "Cambio del periodo";
      $("#perSub").textContent = desde > hasta
        ? "La fecha de inicio es posterior a la de fin."
        : "No hay datos en ese periodo.";
      $("#perTarjetas").innerHTML = "";
      $("#perTabla").innerHTML = "";
      $("#perTablaNota").textContent = "";
      $("#grafPeriodo").innerHTML = "";
      return;
    }
    const lista = visibles();
    const T = resumenRango(lista, iAntes, iFin);
    const cambio = T.fin - T.inicio;
    // La rentabilidad del periodo se mide con el ÍNDICE de la cartera (TWR): el
    // rendimiento del dinero while estuvo invertido. Antes era mercado/inicio, que
    // con aportaciones grandes da disparates (2025: 3.319 € ganados sobre un capital
    // inicial de 3.417 € = «97 %» cuando la cartera rindió −2,53 %).
    const ic = D.indiceCartera || [];
    const twr = (iAntes >= 0 && ic[iAntes] && ic[iFin]) ? ic[iFin] / ic[iAntes] - 1 : null;
    // El titular es el cambio REAL (lo aportado más lo que hizo el mercado),
    // igual que en «El mes»: lo que entra al panel no infla la cifra.
    const real = T.aportado + T.mercado;
    const enCurso = hasta >= D.fechaExtracto;
    $("#perEtq").textContent = enCurso ? "Cambio desde el inicio hasta hoy" : "Cambio del periodo";
    $("#perCifra").textContent = G.fmtEurSigno(real);
    $("#perCifra").className = "hCifra " + (real >= 0 ? "pos" : "neg");

    const trozos = [`De <span class="fuerte">${G.fmtEur(T.inicio)}</span> a <span class="fuerte">${G.fmtEur(T.fin)}</span>`];
    if (twr != null) trozos.push(`rentabilidad de la cartera
      <span class="${twr >= 0 ? "pos" : "neg"} fuerte">${G.fmtPctSigno(twr)}</span>${
        filtrando() ? " <span class=\"subt\">(cartera completa: con filtros, el índice es el de toda la cartera)</span>" : ""
      }`);
    if (T.nuevo) trozos.push(`<span class="pill">de la diferencia, ${G.fmtEur(T.nuevo)} son cuentas que entran al panel</span>`);
    $("#perSub").innerHTML = trozos.join('<span style="color:var(--tinta3)">·</span>');

    const tarjetas = [
      { e: "Lo pusiste tú", v: G.fmtEur(T.aportado), n: "aportaciones en el periodo",
        c: G.css("--s1"), det: "aporta" },
      { e: "Lo puso el mercado", v: G.fmtEurSigno(T.mercado), n: "revalorización, sin tocar nada",
        c: G.css("--s3"), cl: T.mercado >= 0 ? "pos" : "neg", det: "mercado" },
    ];
    if (T.nuevo) tarjetas.push({
      e: "Nuevo en el panel", v: G.fmtEur(T.nuevo),
      n: "no es dinero nuevo: es que empiezas a seguirlo", c: G.css("--s7"),
    });
    $("#perTarjetas").innerHTML = tarjetas.map(t => t.det
      ? `<button class="mesT" data-det="${t.det}" style="--c:${t.c}"
           aria-label="${esc(t.e)}: ver el detalle del periodo">
           <span class="barra"></span>
           <div class="e">${t.e}</div><div class="v ${t.cl || ""}">${t.v}</div>
           <div class="n">${t.n} · <u>ver detalle</u></div></button>`
      : `<div class="mesT" style="--c:${t.c}"><span class="barra"></span>
         <div class="e">${t.e}</div><div class="v ${t.cl || ""}">${t.v}</div><div class="n">${t.n}</div></div>`
    ).join("");
    // El detalle se calcula al pulsar, con el rango y la lista de ESE momento: así
    // sigue el periodo, el propietario y la moneda que estés mirando.
    $("#perTarjetas").querySelectorAll("button.mesT").forEach(b => {
      b.onclick = () => {
        const { iAntes: ia, iFin: ifi } = indicesPeriodo();
        if (b.dataset.det === "aporta") detalleAportado(T, lista, ia, ifi);
        else detalleMercado(T);
      };
    });

    const hayNuevo = T.filas.some(x => x.nuevo);
    const colNuevo = hayNuevo ? "<th>Entra al panel</th>" : "";
    $("#perTabla").innerHTML =
      `<thead><tr><th>Componente</th><th>Al empezar</th><th>Aportaste</th>
        <th>Mercado</th>${colNuevo}<th>Al cerrar</th><th>Variación</th></tr></thead>
       <tbody>${T.filas.map(f => {
        const var_ = f.fin - f.inicio;
        return `<tr>
          <td><i class="pt" style="background:${color(f.p)}"></i>${esc(f.p.corto || f.p.nombre)}</td>
          <td>${G.fmtEur(f.inicio)}</td>
          <td>${f.aportado ? G.fmtEur(f.aportado) : "—"}</td>
          <td class="${f.mercado >= 0 ? "pos" : "neg"}">${G.fmtEurSigno(f.mercado)}</td>
          ${hayNuevo ? `<td>${f.nuevo ? G.fmtEur(f.nuevo) : "—"}</td>` : ""}
          <td>${G.fmtEur(f.fin)}</td>
          <td class="${var_ >= 0 ? "pos" : "neg"}">${G.fmtEurSigno(var_)}</td></tr>`;
       }).join("")}</tbody>
       <tfoot><tr><td>Total</td><td>${G.fmtEur(T.inicio)}</td><td>${G.fmtEur(T.aportado)}</td>
        <td class="${T.mercado >= 0 ? "pos" : "neg"}">${G.fmtEurSigno(T.mercado)}</td>
        ${hayNuevo ? `<td>${G.fmtEur(T.nuevo)}</td>` : ""}
        <td>${G.fmtEur(T.fin)}</td>
        <td class="${cambio >= 0 ? "pos" : "neg"}">${G.fmtEurSigno(cambio)}</td></tr></tfoot>`;
    $("#perTablaNota").textContent = T.nuevo
      ? `Incluye ${G.fmtEur(T.nuevo)} que entran al seguimiento en este periodo.` : "";

    const i0 = iAntes + 1;
    const m = metricas(lista);
    G.lineaConEventos($("#grafPeriodo"), {
      fechas: D.fechas.slice(i0, iFin + 1),
      valores: m.serie.slice(i0, iFin + 1),
      color: G.css("--s1"), alto: 260, desdeCero: false,
      overlay: { nombre: "Aportado", valores: m.serieAportado.slice(i0, iFin + 1) },
    });
  }

  /* ================================================================
     PESTAÑA 3 · FONDOS
     ================================================================ */
  function pintaFondos() {
    const todos = FONDOS();
    const lista = estado.filtroFondos === "con"
      ? todos.filter(p => !p.sinPosicion && !vendido(p)) : todos;
    pintaSegm($("#segFiltroFondos"),
      [{ id: "todos", et: "Todos" }, { id: "con", et: "Con posición" }],
      estado.filtroFondos, id => {
        estado.filtroFondos = id;
        recuerda.guarda("productos.filtro", id);
        pintaFondos();
      });
    if (!lista.length) {
      $("#selFondo").innerHTML = "";
      $("#fondoFicha").innerHTML = `<header><h2>Nada bajo estos filtros</h2></header>
        <p class="vacio">Ningún componente coincide con el propietario o la divisa elegidos.
        Cambia el filtro de arriba para verlos.</p>`;
      $("#fondoExpo").hidden = true;
      $("#fondoTabla").innerHTML = "";
      if ($("#buscaFondos")) $("#buscaFondos").hidden = true;
      return;
    }
    if (!estado.fondo || !lista.some(x => x.id === estado.fondo)) estado.fondo = lista[0].id;
    const p = lista.find(x => x.id === estado.fondo);

    const barra = $("#buscaFondos");
    if (barra) barra.hidden = false;
    $("#selFondo").innerHTML = "";
    lista.forEach(x => {
      const b = document.createElement("button");
      b.style.setProperty("--c", color(x));
      b.setAttribute("aria-pressed", String(x.id === estado.fondo));
      b.dataset.busca = buscaDeFondo(x);
      b.innerHTML = `<i></i>${esc(x.corto || x.nombre)}${etiquetaPosicion(x)}`;
      b.onclick = () => { estado.fondo = x.id; pintaFondos(); };
      $("#selFondo").appendChild(b);
    });
    conectaBuscaFondos();

    pintaFichaFondo(p);
    pintaExposicion(p);
    pintaTablaFondo(p);
  }

  /** Etiqueta de la posición de un producto en la lista de Productos: «sin posición»
      (está en Mis datos pero nunca se compró) o «vendido» (tuvo posición y se vendió del
      todo). Los que tienen posición van sin etiqueta. */
  function etiquetaPosicion(p) {
    if (p.sinPosicion) return ' <span class="etqPos">sin posición</span>';
    if (vendido(p)) return ' <span class="etqPos vend">vendido</span>';
    return "";
  }

  /** Todo por lo que se puede encontrar un producto en el buscador de chips: nombre,
      nombre corto, código/ticker, ISIN y entidad (banco o bróker). */
  function buscaDeFondo(p) {
    return norm([p.nombre, p.corto, p.codigo, p.isin, p.entidad].filter(Boolean).join(" "));
  }

  /** Filtra los chips EN VIVO mientras se escribe. No vuelve a pintar: solo oculta
      chips, así no se pierde el foco ni el producto seleccionado (`estado.fondo`). */
  function conectaBuscaFondos() {
    const barra = $("#buscaFondos");
    if (!barra) return;
    const entrada = barra.querySelector(".buscaFondosInput");
    const boton = barra.querySelector(".limpiar");
    const cuenta = barra.querySelector(".cuenta");
    const chips = [...$("#selFondo").querySelectorAll("button")];
    const aplica = () => {
      const q = norm(entrada.value);
      let dentro = 0;
      chips.forEach(c => {
        const si = !q || (c.dataset.busca || "").includes(q);
        c.hidden = !si;
        if (si) dentro++;
      });
      boton.hidden = !entrada.value;
      cuenta.textContent = q ? `${dentro} de ${chips.length} productos` : "";
      estado.buscaFondos = entrada.value;
    };
    entrada.oninput = aplica;
    entrada.onkeydown = e => {
      if (e.key === "Escape") { entrada.value = ""; aplica(); }
    };
    boton.onclick = () => { entrada.value = ""; aplica(); entrada.focus(); };
    entrada.value = estado.buscaFondos;
    aplica();
  }

  /** De dónde sale la «plusvalía ya materializada»: las ventas una a una (con su
      coste FIFO) más dividendos, intereses e impuestos. Las comisiones no suman
      aparte porque ya van dentro del importe de cada compra y venta: se enseñan
      como dato para que se vean, sin romper la suma. */
  function abreDesgloseRealizado(p) {
    const ventas = p.ventas || [];
    const div = p.dividendos || 0, int_ = p.intereses || 0, imp = p.impuestosPagados || 0;
    const com = p.comisiones || 0;
    const total = ventas.reduce((s, v) => s + v.resultado, 0) + div + int_ - imp;
    const fila = (et, fecha, cobrado, coste, res) => `<tr>
        <td style="text-align:left">${et}</td>
        <td>${fecha || "—"}</td>
        <td>${cobrado == null ? "—" : G.fmtEur(cobrado)}</td>
        <td>${coste == null ? "—" : G.fmtEur(coste)}</td>
        <td class="${res >= 0 ? "pos" : "neg"}">${G.fmtEurSigno(res)}</td></tr>`;
    const cuerpo = ventas.length ? ventas.map(v => fila(
      `Venta de ${G.nfNum.format(v.unidades)} u.`, G.fmtFecha(v.fecha), v.cobrado, v.coste, v.resultado)).join("")
      : `<tr><td colspan="5" class="subt">Sin ventas: lo que tienes sigue sin vender.</td></tr>`;
    abreModalPeriodo("Plusvalía ya materializada",
      `Lo que ya has cobrado y lo que te costó. Total ${G.fmtEurSigno(total)}.`
      + ` Las comisiones (${G.fmtEur(com)}) ya van dentro de cada importe, por eso no suman aparte.`,
      `<thead><tr><th style="text-align:left">Concepto</th><th>Fecha</th>
        <th>Cobrado</th><th>Coste FIFO</th><th>Resultado</th></tr></thead>
       <tbody>${cuerpo}
        ${div ? fila("Dividendos cobrados", null, div, null, div) : ""}
        ${int_ ? fila("Intereses cobrados", null, int_, null, int_) : ""}
        ${imp ? fila("Impuestos pagados", null, null, null, -imp) : ""}
       </tbody><tfoot><tr><td colspan="4"><b>Total</b></td>
         <td class="${total >= 0 ? "pos" : "neg"}"><b>${G.fmtEurSigno(total)}</b></td></tr></tfoot>`);
  }

  function pintaFichaFondo(p) {
    const sec = $("#fondoFicha");
    const sinPos = !!p.sinPosicion;      // está en Mis datos pero nunca se compró
    sec.style.setProperty("--c", color(p));
    // El 4º elemento de cada campo: «solo si hay posición» (para ocultarlo en los sin posición).
    const campos = [
      ["Tipo", p.tipo], ["ISIN", p.isin], ["Índice que replica", p.indice],
      ["Comisión anual (TER)", p.ter != null ? G.fmtPct(p.ter, 2) : null],
      ["Entidad", p.entidad], ["Gestora", p.gestora],
      // La cuenta vinculada: es la que cobra o ingresa sus movimientos (y de la que
      // se hereda al pulsar «+ Anotar movimiento»), así que tiene que verse aquí.
      ["Cuenta", p.cuentaNombre],
      ["Política", p.politica], ["Mercado", p.mercado],
      [p.origen ? "Primera aportación" : "Primer dato anotado", p.desde ? G.fmtFecha(p.desde) : null, null, true],
      [p.etqUnidades || "Participaciones",
        p.titulos != null ? G.nfNum.format(p.titulos)
          : p.participaciones != null ? G.nfNum.format(p.participaciones) : null, null, true],
      ["Precio medio de compra", p.precioMedio != null ? G.fmtEur(p.precioMedio) : null, null, true],
      [p.etqPrecio || "Valor liquidativo",
        p.nav != null ? G.fmtEur(p.nav) + (p.navFecha ? " · cierre del " + G.fmtFechaCorta(p.navFecha) : "") : null],
      ["Fuente del precio", p.fuenteTexto || p.fuentePrecio],
      ["Plusvalía ya materializada", p.realizado ? G.fmtEur(p.realizado) : null,
        p.realizado ? ' <button class="btn mini" data-acc="desgloseRealizado">ver desglose</button>' : null, true],
      ["Peso en el patrimonio", p.peso != null ? G.fmtPct(p.peso, 1) : null, null, true],
    ].filter(c => c[0] && c[1] && !(sinPos && c[3]));

    const hayVL = !!(p.navSerie && p.navSerie.some(v => v));
    const etqVL = p.etqPrecio || "Valor liquidativo";
    const pocos = !sinPos && (p.serie || []).filter(v => v != null).length < 5;
    const puedeAct = p.fuente !== "manual" || !!p.urlFuente;
    // El formulario de movimientos no lista las cuentas de efectivo ni las deudas
    // (esas se anotan como saldo), así que ahí no tiene sentido el botón.
    const puedeMov = !["efectivo", "deuda"].includes(p.tipoClave);

    sec.innerHTML = `
      <header>
        <h2><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${color(p)};margin-right:9px"></span>${esc(p.nombre)}</h2>${etiquetaPosicion(p)}
        ${puedeMov ? '<button class="btn prim" id="btnMovFicha" title="Abre el formulario de siempre con este producto ya elegido">+ Anotar movimiento</button>' : ""}
        ${puedeMov ? '<button class="btn" id="btnMovCsv" title="Carga los movimientos de este producto desde un CSV, sin tocar los de los demás">Importar movimientos (CSV)</button>' : ""}
        ${puedeAct ? '<button class="btn" id="btnActPrecio" title="Baja solo el precio de este producto, sin tocar los demás">↻ Actualizar precio</button>' : ""}
      </header>
      ${pocos ? '<p class="subt" style="margin:0 0 12px">Solo hay un valor anotado, así que aún no hay curva. Anota más en «Mis datos → Saldos y valores».</p>' : ""}
      <div class="barraGraf">
        <div class="segm" id="segRangoFondo"></div>
        ${hayVL && !sinPos ? '<div class="segm" id="segSerie"></div>' : ""}
        <span class="rangoFechas" id="rangoGraf" ${estado.rangoFondo === "pers" ? "" : "hidden"}>
          <input type="date" id="grafDesde" aria-label="Desde" value="${escAttr(estado.rangoDesde || D.fechas[0])}"
                 min="${escAttr(D.fechas[0])}" max="${escAttr(D.fechaExtracto)}">
          <span class="subt">→</span>
          <input type="date" id="grafHasta" aria-label="Hasta" value="${escAttr(estado.rangoHasta || D.fechaExtracto)}"
                 min="${escAttr(D.fechas[0])}" max="${escAttr(D.fechaExtracto)}">
        </span>
      </div>
      <div class="envGraf" id="grafFondo"></div>
      <div class="tramos" id="tramosLey"></div>
      ${p.papel ? `<div class="papel">${esc(p.papel)}</div>` : ""}
      ${p.indiceDetalle ? `<p style="color:var(--tinta2);font-size:13.5px;margin:0 0 16px">${esc(p.indiceDetalle)}</p>` : ""}
      <div class="ficha">${campos.map(c => `<div><dt>${esc(c[0])}</dt><dd>${esc(c[1])}${c[2] || ""}</dd></div>`).join("")}</div>
      <div id="ventanas"></div>`;

    // Movimiento rápido de este producto: el mismo formulario de «Mis datos»
    // (aquí el módulo del editor puede no haber cargado todavía, así que se mira
    // en el momento de pulsar).
    const bMov = $("#btnMovFicha");
    if (bMov) bMov.onclick = () => {
      if (window.Editor && window.Editor.movimiento) window.Editor.movimiento(p.id);
    };

    // Movimientos de ESTE producto desde un CSV. El modal vive en editor.js (es el
    // que tiene el patrón de modales); aquí solo se abre con el producto ya elegido.
    const bDes = $("#fondoFicha [data-acc=\"desgloseRealizado\"]");
    if (bDes) bDes.onclick = () => abreDesgloseRealizado(p);

    const bCsv = $("#btnMovCsv");
    if (bCsv) bCsv.onclick = () => {
      if (window.Editor && window.Editor.movimientosCsv) window.Editor.movimientosCsv(p.id);
    };

    // Precio de UN solo producto: lo baja y repinta el panel sin tocar los demás.
    const bAct = $("#btnActPrecio");
    if (bAct) bAct.onclick = async () => {
      bAct.disabled = true;
      bAct.textContent = "↻ Actualizando…";
      try {
        const r = await fetch(`api/productos/${encodeURIComponent(p.id)}/actualizar`, { method: "POST" });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || j.ok === false)
          throw new Error((j.errores || []).join("\n") || "No he podido bajar el precio.");
        bAct.textContent = "✓ Precio actualizado";
        if (!(await window.__refrescaDatos())) pintaFondos();
      } catch (e) {
        bAct.disabled = false;
        bAct.textContent = "↻ Actualizar precio";
        alert(e.message || "No he podido bajar el precio de este producto. ¿Tienes conexión a internet?");
      }
    };

    // "Al cierre" es la cifra comparable con MyInvestor, que fuera de horario
    // se queda en el último cierre. "En vivo" sigue al bitcoin a cualquier hora.
    const vivoAqui = !!(precioVivo() && precioVivo().id === p.id);
    const plCierre = p.aportado > 0 ? { eur: p.valor - p.aportado, pct: (p.valor - p.aportado) / p.aportado } : null;
    const res = [
      ["Aportado", p.aportado != null ? G.fmtEur(p.aportado) : "—"],
      [vivoAqui ? "Valor al cierre" : "Valor hoy", G.fmtEur(p.valor)],
      [vivoAqui ? "Plusvalía al cierre" : "Plusvalía",
        plCierre ? `${G.fmtEurSigno(plCierre.eur)} · ${G.fmtPctSigno(plCierre.pct, 2)}` : "—"],
    ];
    if (vivoAqui) {
      const plv = plusvaliaDe(p);
      res.push(["En vivo ahora", `${G.fmtEur(valorDe(p))} · ${G.fmtPctSigno(plv.pct, 2)}`]);
    }
    res.push(["TIR", p.tir != null ? G.fmtPctSigno(p.tir) : "—"]);
    // Una escisión deja dos activos que nacieron del mismo dinero: aquí se ven
    // juntos, para que la caída mecánica del original no parezca una pérdida.
    const rel = (p.relacionados || []).map(id => D.productos.find(x => x.id === id)).filter(Boolean);
    if (rel.length) {
      const crudo = D.productos.find(x => x.id === p.id);
      const juntos = [crudo].concat(rel).filter(Boolean);
      let val = 0, ap = 0, hayAp = false;
      juntos.forEach(x => {
        const f = factorDe(x);
        if (f <= 1e-9) return;
        const xc = baseConv(x);   // aportado con el cambio del día de cada aporte
        val += (xc.valor || 0) * f;
        if (xc.aportado != null) { ap += xc.aportado * f; hayAp = true; }
      });
      const rent = hayAp && ap > 0 ? (val - ap) / ap : null;
      const nmRel = rel.map(x => x.corto || x.nombre).join(" y ");
      res.push([`Juntos con ${nmRel}`,
        `${G.fmtEur(val)} · ${rent == null ? "sin coste registrado" : G.fmtPctSigno(rent, 1)}`]);
    }
    // Tu posición y el comportamiento del producto van en filas separadas:
    // el "1 año" del bitcoin es del precio, no de tu dinero.
    let html = sinPos ? "" : `<div class="ventanas"><span class="grupoEtq">Tu posición</span>` +
      res.map(r => `<div class="ventana"><div class="e">${r[0]}</div><div class="v">${r[1]}</div></div>`).join("") +
      `</div>`;
    if (p.ventanas) {
      const et = { "1m": "1 mes", "3m": "3 meses", "6m": "6 meses", ytd: "En el año", "1a": "1 año" };
      const celdas = ["1m", "3m", "6m", "ytd", "1a"].filter(k => p.ventanas[k] != null)
        .map(k => `<div class="ventana"><div class="e">${et[k]}</div>
          <div class="v ${p.ventanas[k] >= 0 ? "pos" : "neg"}">${G.fmtPctSigno(p.ventanas[k], 1)}</div></div>`).join("");
      if (celdas) {
        html += `<div class="ventanas"><span class="grupoEtq">${p.etqVentanas || "El precio"}, lo tuvieras o no</span>${celdas}</div>`;
      }
    }
    $("#ventanas").innerHTML = html;

    // Zoom propio de esta ficha: se puede mirar el producto en un periodo concreto
    // sin que eso cambie el gráfico de la pestaña Patrimonio.
    pintaSegm($("#segRangoFondo"), RANGOS, estado.rangoFondo,
      id => { estado.rangoFondo = id; recuerda.guarda("rangoFondo", id); pintaFichaFondo(p); });
    if (hayVL && !sinPos) {
      pintaSegm($("#segSerie"),
        [{ id: "posicion", et: "Mi posición" }, { id: "vl", et: etqVL }],
        estado.serieDetalle, id => { estado.serieDetalle = id; pintaFichaFondo(p); });
    }
    // Rango a medida: dos fechas que recortan la serie que ya hay.
    const dG = $("#grafDesde"), hG = $("#grafHasta");
    if (dG) dG.onchange = () => { estado.rangoDesde = dG.value || D.fechas[0]; pintaFichaFondo(p); };
    if (hG) hG.onchange = () => { estado.rangoHasta = hG.value || D.fechaExtracto; pintaFichaFondo(p); };
    // Tooltip de cada ventana: contra qué fecha compara. Es lo que explica que «1A»
    // baje mientras «6M» sube: cada una parte de un día distinto.
    const verVL = hayVL && (sinPos || estado.serieDetalle === "vl");
    const serieTip = verVL ? (p.navSerie || []) : (p.serie || []);
    document.querySelectorAll("#segRangoFondo button").forEach(b => {
      const id = b.dataset.id;
      const [i0] = ventanaDe(id);
      const f0 = D.fechas[i0];
      const v0 = serieTip[i0];
      b.title = v0 == null ? `${b.textContent}: desde el ${G.fmtFecha(f0)}`
        : `${b.textContent}: desde el ${G.fmtFecha(f0)}, ${G.fmtEur(v0)}`;
    });

    const paleta = tonos(color(p));
    const rangoFondo = estado.rangoFondo;
    const fechas = cortaDe(D.fechas, rangoFondo);
    // Si el motor trae los movimientos (compra/venta/dividendo), se pintan con su
    // forma. Si no, se sigue con los círculos de aportaciones de siempre.
    const COLOR_EV = { compra: G.css("--pos"), venta: G.css("--neg"), dividendo: G.css("--s3") };
    const eventosMov = (p.eventos || []).map(e => ({
      fecha: e.fecha, forma: e.tipo, color: COLOR_EV[e.tipo] || G.css("--s1"), r: 5,
      texto: `${e.tipo[0].toUpperCase()}${e.tipo.slice(1)}: ${G.fmtEur(e.importe)}`,
    }));
    const eventos = eventosMov.length ? eventosMov
      : (p.aportaciones || []).filter(a => a.importe).map(a => {
      const niv = a.nivel == null ? 1 : a.nivel;
      return {
        fecha: a.fecha, color: paleta[niv], aro: niv === 2, r: 5, forma: "compra",
        texto: `${["Aportación pequeña", "Aportación habitual", "Aportación extraordinaria"][niv]}: ${G.fmtEur(a.importe)}`,
      };
    });
    // El MACD se calcula sobre la serie COMPLETA y luego se recorta con el zoom: así
    // el valor de un día no cambia según la ventana que estés mirando (si se
    // calculara sobre la ventana, el MACD de 1M no cuadraría con el de 3M).
    const serieMacd = verVL ? (p.navSerie || []) : (p.serie || []);
    const mm = G.macd(serieMacd, 12, 26, 9);
    const i0Macd = desdeIdxDe(rangoFondo), i1Macd = hastaIdxDe(rangoFondo);
    const corte = a => (a || []).slice(i0Macd, i1Macd + 1);
    // Cruces de MACD sobre la señal: C cuando el histograma pasa de ≤0 a >0 (impulso
    // alcista) y V al revés. Se calculan sobre la serie completa y se filtran por la
    // ventana, como el propio MACD: un cruce es el mismo mire por donde mire.
    const cruces = [];
    for (let i = 1; i < mm.hist.length; i++) {
      const a = mm.hist[i - 1], c = mm.hist[i];
      if (a == null || c == null) continue;
      if (a <= 0 && c > 0) cruces.push({ i, tipo: "C", valor: mm.macd[i] });
      else if (a >= 0 && c < 0) cruces.push({ i, tipo: "V", valor: mm.macd[i] });
    }
    const indicador = serieMacd.length
      ? { nombre: "MACD (12, 26, 9) · " + (verVL ? "VL" : "valor"),
          cruces: cruces.filter(c => c.i >= i0Macd && c.i <= i1Macd)
            .map(c => ({ i: c.i - i0Macd, tipo: c.tipo, valor: c.valor })),
          series: [
            { nombre: "MACD", valores: corte(mm.macd), color: G.css("--s1") },
            { nombre: "Señal", valores: corte(mm.senal), color: G.css("--s3") },
            { nombre: "Histograma", tipo: "barras", valores: corte(mm.hist),
              pos: G.css("--pos"), neg: G.css("--neg") },
          ] }
      : null;
    if (sinPos && !hayVL) {
      // Manual sin precio (o efectivo sin saldo): no hay serie que dibujar.
      $("#grafFondo").innerHTML = '<p class="vacio">Sin serie de precios: este producto es manual y '
        + 'todavía no tiene ningún valor anotado. Anótalo en «Mis datos → Saldos y valores».</p>';
    } else G.lineaConEventos($("#grafFondo"), {
      fechas,
      indicador,
      valores: cortaDe(verVL ? p.navSerie : p.serie, rangoFondo),
      color: color(p), alto: 340, eventos, desdeCero: !verVL,
      overlay: verVL ? null : ((p.serieAportado || []).some(v => v)
        ? { nombre: "Aportado", valores: cortaDe(p.serieAportado, rangoFondo) } : null),
      formatoY: verVL ? (v => G.fmtEur(v, v > 500 ? 0 : 2)) : null,
      referencia: (verVL && p.precioMedio)
        ? { valor: p.precioMedio, etiqueta: "tu precio medio · " + G.fmtEur(p.precioMedio) } : null,
    });

    // leyenda de los tramos, con los importes reales de este producto
    const t = p.tramos;
    if (t && eventos.length) {
      const cuenta = [0, 0, 0];
      (p.aportaciones || []).forEach(a => { if (a.nivel != null) cuenta[a.nivel]++; });
      const medio = t.p33 != null && t.p67 != null
        ? (t.p33 === t.p67 ? G.fmtEur(t.p33, 0) : `${G.fmtEur(t.p33, 0)} – ${G.fmtEur(t.p67, 0)}`)
        : "";
      const et = t.p33 == null
        ? [["Aportaciones", ""]]
        : [["Pequeña", "menos de " + G.fmtEur(t.p33, 0)],
           ["Habitual", medio],
           ["Extraordinaria", "más de " + G.fmtEur(t.p67, 0)]];
      $("#tramosLey").innerHTML =
        `<span style="color:var(--tinta3)">Tamaño de cada aportación, medido con tu propio historial en este producto:</span>` +
        et.map((e, i) => `<span><i class="${i === 2 ? "aro" : ""}" style="background:${paleta[i]};color:${paleta[i]}"></i>
          ${e[0]} <span style="color:var(--tinta3)">${e[1]}${cuenta[i] ? " · " + cuenta[i] : ""}</span></span>`).join("");
    } else $("#tramosLey").innerHTML = "";
  }

  function pintaExposicion(p) {
    const sec = $("#fondoExpo");
    const e = p.exposicion;
    if (!e) { sec.hidden = true; return; }
    sec.hidden = false;
    const meses = (Date.parse(D.fechaExtracto) - Date.parse(e.actualizado)) / (30.44 * 864e5);
    const viejo = meses > 6;
    sec.innerHTML = `
      <header>
        <h2>Qué hay dentro</h2>
        <div class="sep"></div>
        <span class="expoNota ${viejo ? "viejo" : ""}">${viejo ? "⚠ " : ""}Datos a ${G.fmtFecha(e.actualizado)}${viejo ? " · conviene refrescarlos" : ""}</span>
      </header>
      <p class="subt" style="margin:0 0 18px">${e.constituyentes ? e.constituyentes.toLocaleString("es-ES") + " empresas. " : ""}${esc(e.fuente)}. Datos del índice a la fecha indicada.</p>
      <div class="expo">
        <div><h3>Por país</h3><div class="envGraf" id="expoPaises"></div></div>
        <div><h3>Por sector</h3><div class="envGraf" id="expoSectores"></div></div>
      </div>
      ${e.top10 ? `<h3 style="font-size:12px;text-transform:uppercase;letter-spacing:.07em;color:var(--tinta3);margin:24px 0 10px">
        Las 10 mayores posiciones · ${e.top10.reduce((a, x) => a + x[1], 0).toFixed(1)} % del fondo</h3>
        <div class="tablaEnv"><table class="dt"><tbody>${e.top10.map(x =>
          `<tr><td>${esc(x[0])}</td><td>${x[1].toLocaleString("es-ES", { minimumFractionDigits: 2 })} %</td></tr>`).join("")}</tbody></table></div>` : ""}`;
    G.barrasHorizontales($("#expoPaises"), { datos: e.paises, color: color(p) });
    G.barrasHorizontales($("#expoSectores"), { datos: e.sectores, color: color(p) });
  }

  function pintaTablaFondo(p) {
    const sec = $("#fondoTabla");
    const filas = (p.aportaciones || []).filter(a => a.importe).slice().reverse();
    if (!filas.length) {
      sec.innerHTML = `<header><h2>Aportaciones</h2></header>
        <p class="vacio">${p.sinPosicion
          ? "Sin aportaciones: este producto no está en cartera (está en «Mis datos» y nunca se ha comprado)."
          : "Este componente no tiene aportaciones registradas: solo anotas su valor."}</p>`;
      return;
    }
    const esFondo = p.tipoClave === "fondo" || p.tipoClave === "pension";
    const paleta = tonos(color(p));
    const hoy = new Date(D.fechaExtracto);
    const cab = ["Fecha", "Aportado", p.etqUnidades || "Participaciones",
      esFondo ? "VL de compra" : "Precio de compra", "Vale hoy", "Plusvalía", "Rent.", "Días"];
    sec.innerHTML = `<header><h2>Aportaciones a este producto</h2>
        <span class="subt">${filas.length} en total · ${G.fmtEur(p.aportado, 0)}</span></header>
      <div class="tablaEnv alto"><table class="dt">
        <thead><tr>${cab.map(c => `<th>${c}</th>`).join("")}</tr></thead>
        <tbody>${filas.map(a => {
          const pl = a.valor != null ? a.valor - a.importe : null;
          const rt = pl != null && a.importe ? pl / a.importe : null;
          const dias = Math.round((hoy - new Date(a.fecha)) / 864e5);
          const niv = a.nivel == null ? 1 : a.nivel;
          return `<tr><td>${G.fmtFecha(a.fecha)}</td>
            <td><i class="pt" style="background:${paleta[niv]}"></i>${G.fmtEur(a.importe)}</td>
            <td>${G.nfNum.format(a.participaciones || 0)}</td>
            <td>${a.precio != null ? G.fmtEur(a.precio) : "—"}</td>
            <td>${a.valor != null ? G.fmtEur(a.valor) : "—"}</td>
            <td class="${pl >= 0 ? "pos" : "neg"}">${pl != null ? G.fmtEurSigno(pl) : "—"}</td>
            <td class="${rt >= 0 ? "pos" : "neg"}">${rt != null ? G.fmtPctSigno(rt, 1) : "—"}</td>
            <td>${dias}</td></tr>`;
        }).join("")}</tbody></table></div>`;
  }

  /* ================================================================
     PESTAÑA 4 · RENDIMIENTO
     ================================================================ */
  /* ---------------------------------------------- rentas: comisiones, impuestos, dividendos e intereses */
  // Todo lo que se paga y se cobra, con el histórico real, el año en curso y su
  // previsión de cierre, el desglose por mes y el promedio anual. Los números los
  // manda ya calculados el motor (`D.rentas`, sin precios de por medio): aquí solo se pintan.
  const MESES_CORTO = ["ene", "feb", "mar", "abr", "may", "jun",
                       "jul", "ago", "sep", "oct", "nov", "dic"];

  function pintaRentas() {
    const cont = $("#rentas");
    if (!cont) return;
    const r = D.rentas && (enUSD() ? D.rentas.usd : D.rentas.eur);
    if (!r) { cont.innerHTML = ""; return; }
    const fmt = v => G.fmtEur(v == null ? 0 : v);
    const fmtNeg = v => v ? "−" + G.fmtEur(Math.abs(v)) : "—";

    const kpis = b => `<div class="kpis" style="margin:16px 0 4px">
      <div class="kpi"><div class="e">Histórico</div><div class="v">${fmt(b.historico.total)}</div>
        <div class="n">${b.historico.n} ${b.historico.n === 1 ? "movimiento" : "movimientos"}${
          b.historico.desde ? ` · ${G.fmtFechaCorta(b.historico.desde)} → ${G.fmtFechaCorta(b.historico.hasta)}` : ""}</div></div>
      <div class="kpi"><div class="e">Año ${b.anio.anio} · en curso</div><div class="v">${fmt(b.anio.anotado)}</div>
        <div class="n">previsión de cierre: <b>${fmt(b.anio.proyeccion)}</b> · ${b.anio.n} movs</div></div>
      <div class="kpi"><div class="e">Promedio anual</div><div class="v">${b.promedioAnual == null ? "—" : fmt(b.promedioAnual)}</div>
        <div class="n">${b.aniosCompletos ? `${b.aniosCompletos} ${b.aniosCompletos === 1 ? "año completo" : "años completos"}` : "aún sin años completos"}</div></div>
    </div>`;

    const matriz = b => {
      const porMes = {};
      b.porMes.forEach(x => { porMes[x.mes] = x.total; });
      const filas = b.porAnio.map(y => {
        const celdas = MESES_CORTO.map((_, i) => {
          const v = porMes[`${y.anio}-${String(i + 1).padStart(2, "0")}`];
          return `<td class="${v ? "" : "subt"}">${v ? G.fmtEur(v) : "—"}</td>`;
        }).join("");
        return `<tr><td>${y.anio}${y.enCurso ? ' <span class="subt">·</span>' : ""}</td>${celdas}
          <td><b>${G.fmtEur(y.total)}</b></td></tr>`;
      }).join("");
      return `<div class="tablaEnv"><table class="dt mini"><thead><tr><th>Año</th>${
        MESES_CORTO.map(m => `<th>${m}</th>`).join("")}<th>Total</th></tr></thead><tbody>${filas}</tbody></table></div>`;
    };

    const detalleSimple = b => `<div class="tablaEnv"><table class="dt"><thead><tr>
        <th>Origen</th><th>Total</th><th>Veces</th></tr></thead><tbody>${
        b.desglose.map(d => `<tr><td>${esc(d.nombre)}</td><td>${fmt(d.total)}</td>
          <td class="subt">${d.n}</td></tr>`).join("")}</tbody></table></div>`;

    const celdaRet = d => `<td class="${d.retencion ? "neg" : "subt"}">${fmtNeg(d.retencion)}</td>`;
    const detalleDividendos = b => `<div class="tablaEnv"><table class="dt"><thead><tr>
        <th>De quién</th><th>Cuenta</th><th>Bruto</th><th>Retención</th><th>Neto</th>
        <th>Pagos</th><th>Último</th></tr></thead><tbody>${
        b.desglose.map(d => `<tr><td>${esc(d.nombre)}</td>
          <td class="subt">${esc(d.cuenta || "—")}</td><td>${fmt(d.bruto)}</td>${celdaRet(d)}
          <td>${fmt(d.neto)}</td><td class="subt">${d.n}</td>
          <td class="subt">${d.ultimo ? G.fmtFechaCorta(d.ultimo) : "—"}</td></tr>`).join("")}</tbody></table></div>`;

    const detalleIntereses = b => `<div class="tablaEnv"><table class="dt"><thead><tr>
        <th>Cuenta</th><th>Bruto</th><th>Retención</th><th>Neto</th><th>Cobros</th>
        <th>Último</th></tr></thead><tbody>${
        b.desglose.map(d => `<tr><td>${esc(d.nombre)}</td><td>${fmt(d.bruto)}</td>${celdaRet(d)}
          <td>${fmt(d.neto)}</td><td class="subt">${d.n}</td>
          <td class="subt">${d.ultimo ? G.fmtFechaCorta(d.ultimo) : "—"}</td></tr>`).join("")}</tbody></table></div>`;

    const tarjeta = (titulo, subt, b, detalle) => `<section class="tarjeta">
      <header><h2>${titulo}</h2><span class="subt">${subt}</span></header>
      ${kpis(b)}${matriz(b)}
      <div class="filaTabla" style="margin:18px 0 8px"><span class="subt">Desglose</span></div>
      ${detalle(b)}</section>`;

    cont.innerHTML =
      tarjeta("Comisiones pagadas",
        "Lo que has pagado de verdad: compras, ventas, dividendos, intereses y comisiones sueltas.",
        r.comisiones, detalleSimple)
      + tarjeta("Impuestos pagados",
        "Retenciones de dividendos e intereses, y los impuestos que hayas anotado sueltos.",
        r.impuestos, detalleSimple)
      + tarjeta("Dividendos", "Lo cobrado, con su retención y la cuenta que lo recibe.",
        r.dividendos, detalleDividendos)
      + tarjeta("Intereses", "Lo que te ha rendido el dinero de tus cuentas, con su retención.",
        r.intereses, detalleIntereses)
      + `<p class="subt" style="margin-top:22px">La previsión de cierre del año en curso es lo
         mayor entre lo ya anotado este año y tu promedio anual de los años completos. Estas
         secciones son de toda la cartera${filtrando() ? " (los filtros de arriba no se les aplican)" : ""}.</p>`;
  }

  function pintaRendimiento() {
    // Zoom de cada gráfico de la pestaña: cada uno el suyo y ninguno se recuerda.
    pintaSegm($("#segRangoAnual"), RANGOS_ANOS, estado.rangoAnual,
      id => { estado.rangoAnual = id; recuerda.guarda("rangoAnual", id); pintaRendimiento(); });
    pintaSegm($("#segRangoCompara"), RANGOS, estado.rangoCompara,
      id => { estado.rangoCompara = id; recuerda.guarda("rangoCompara", id); pintaRendimiento(); });
    pintaSegm($("#segRangoComp"), RANGOS, estado.rangoComp,
      id => { estado.rangoComp = id; recuerda.guarda("rangoComp", id); pintaRendimiento(); });
    const ra = D.rentabilidadAnual;
    if (ra && ra.anos.length) {
      // Con filtros encima o viendo en dólares, la rentabilidad de TU cartera se
      // recalcula aquí: en dólares cada valor va con el cambio de SU día.
      const idx = idxCartera();
      const cartera = (filtrando() || enUSD()) ? rentAnualDe(idx, ra.anos) : ra.cartera;
      // El zoom de este gráfico cuenta años: la tabla de abajo sigue con todos.
      const anos = anosDeRango(estado.rangoAnual);
      // Y los años anteriores a la primera compra no tienen nada que enseñar: el
      // gráfico arranca donde arranca la cartera, sin huecos vacíos a la izquierda.
      const primerDato = Math.max(0, (cartera || []).findIndex(v => v != null));
      const i0 = Math.max(anos ? Math.max(0, ra.anos.length - anos) : 0, primerDato);
      const anosVis = ra.anos.slice(i0);      // los años que se ven: los de la gráfica y la tabla
      const queAnos = i0 ? ` Enseña los últimos ${ra.anos.length - i0} años.` : "";
      if (cartera) {
        G.barrasSimples($("#grafAnual"), {
          categorias: ra.anos.slice(i0).map((a, i) => a + (ra.parcial[i0 + i] ? " *" : "")),
          valores: cartera.slice(i0), alto: 240,
          color: G.css("--s1"),
          colores: cartera.slice(i0).map(v => v >= 0 ? G.css("--s1") : G.css("--s2")),
        });
        $("#notaAnual").textContent = `${filtrando() ? "Tu cartera con los filtros puestos" : "Tu cartera completa"},
          limpia del efecto de cuándo metiste el dinero.${queAnos} * año incompleto.`.replace(/\s+/g, " ");
      } else {
        $("#grafAnual").innerHTML = "";
        $("#notaAnual").textContent =
          "Con estos filtros no queda ningún producto con cotización, así que no hay rentabilidad anual que calcular.";
      }

      // Solo TU rentabilidad, por producto y año.
      $("#notaTablaAnual").textContent =
        "Tu rentabilidad en cada producto y año, desde el precio real al que compraste y con comisiones. "
        + "En un año completo coincide con la rentabilidad publicada del producto; el primer año cuenta desde tu primera compra. "
        + `Se ven los mismos años que la gráfica (${anosVis.length === 1 ? "1 año" : anosVis.length + " años"}), según el rango de arriba.`;
      const verProducto = false;
      // En dólares la tabla por producto también se recalcula (cambio de cada día);
      // en euros y sin filtros vale la del motor.
      let tabla = ra.porProducto, desde = ra.desde || {};
      if (enUSD()) {
        const calc = rentAnualProductos(visibles().filter(p => ra.porProducto[p.id]), ra.anos);
        tabla = calc.porProducto;
        desde = calc.desde;
      }
      const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
      const corto = iso => { const q = iso.split("-"); return `${+q[2]} ${MES[+q[1] - 1]}`; };
      const celda = (v, d) => v == null
        ? `<td class="subt">${verProducto ? "—" : "aún no lo tenías"}</td>`
        : `<td class="${v >= 0 ? "pos" : "neg"}">${G.fmtPctSigno(v, 1)}` +
          `${d ? `<span class="subt" style="font-weight:400"> · desde ${corto(d)}</span>` : ""}</td>`;
      const prods = visibles().filter(p => tabla[p.id]);
      // La tabla enseña los MISMOS años que la gráfica (i0): en 1A, una columna; en 5A, cinco.
      $("#tablaAnual").innerHTML =
        `<thead><tr><th>Producto</th>${anosVis.map((a, i) =>
          `<th>${a}${ra.parcial[i0 + i] ? " *" : ""}</th>`).join("")}</tr></thead>
         <tbody>${prods.map(p => `<tr>
           <td><i class="pt" style="background:${color(p)}"></i>${esc(p.corto)}</td>
           ${tabla[p.id].slice(i0).map((v, i) => celda(v, (desde[p.id] || [])[i0 + i])).join("")}
         </tr>`).join("")}</tbody>` +
        (verProducto || !cartera ? "" : `<tfoot><tr><td>${filtrando() ? "Tu cartera (filtro)" : "Tu cartera"}</td>${cartera.slice(i0).map(v =>
          `<td class="${v == null ? "" : v >= 0 ? "pos" : "neg"}">${G.fmtPctSigno(v, 1)}</td>`).join("")}</tr></tfoot>`);
    }

    pintaComparacion();

    const comp = (() => {
      const base = D.comparador || [];
      const real = base.find(x => x.real);
      // Con filtros (propietario/ocultos) o viendo en dólares, las métricas se
      // recalculan aquí: las del motor son de toda la cartera y en euros.
      if ((!filtrando() && !enUSD()) || !real) return base;
      // El tipo sin riesgo del motor (para el Sharpe): si no viene, se deduce
      // de cualquier alternativa que lo tenga calculado.
      let rf = real.rf != null ? real.rf : null;
      if (rf == null) {
        const conS = base.find(x => x.metricas && x.metricas.sharpe != null && x.metricas.vol);
        if (conS) rf = conS.metricas.cagr - conS.metricas.sharpe * conS.metricas.vol;
      }
      // En dólares el tipo sin riesgo también se reexpresa: el CAGR del monetario en
      // la divisa de vista, no el de euros.
      if (enUSD() && rf != null) {
        const mon = TODOS().find(x => x.navSerie &&
          /monetari/i.test([x.tipo, x.clase, x.nombre].join(" ")));
        if (mon) {
          const mm = metricasIndice(indicePesos({ [mon.id]: 1 }), null);
          if (mm) rf = mm.cagr;
        }
      }
      const idx = idxCartera();
      const met = metricasIndice(idx, rf);
      if (!met) return base.filter(x => !x.real);   // sin datos: la cartera real se queda fuera
      return base.map(x => {
        if (x.real) {
          return Object.assign({}, x, {
            indice: idx.map(v => v == null ? null : Math.round(v * 100) / 100), metricas: met });
        }
        // Las alternativas con pesos también se rehacen (en la divisa de vista).
        if (x.pesos) {
          const ix = indicePesos(x.pesos);
          const m = ix ? metricasIndice(ix, rf) : null;
          if (ix && m) {
            return Object.assign({}, x, {
              indice: ix.map(v => v == null ? null : Math.round(v * 100) / 100), metricas: m });
          }
        }
        return x;
      });
    })();
    const detalles = $("#compDetalles");
    // Los detalles solo se dibujan al abrirlos: un SVG dentro de algo cerrado no tiene ancho.
    if (detalles && !detalles.dataset.conectado) {
      detalles.dataset.conectado = "1";
      detalles.addEventListener("toggle", () => { if (detalles.open) pintaRendimiento(); });
    }
    if (comp.length && (!detalles || detalles.open)) {
      const met0 = comp[0].metricas;
      const paleta = [G.css("--s1"), G.css("--s2"), G.css("--s3"), G.css("--s4"), G.css("--s5"), G.css("--s7"), G.css("--s6")];
      const series = comp.map((c, i) => ({
        nombre: c.nombre, valores: c.indice, destacado: c.real,
        color: c.real ? G.css("--tinta") : paleta[(i + 1) % paleta.length],
      }));
      // Con el zoom puesto, la base 100 se recalcula en el primer día que se ve:
      // al mirar solo seis meses, si no, todas las curvas salen aplastadas arriba.
      let iComp = desdeIdxDe(estado.rangoComp), fechaBase = met0.desde, sComp;
      const primeraConDato = arr => {
        for (let k = iComp; k < arr.length; k++) if (arr[k] != null) return k;
        return -1;
      };
      const jBase = primeraConDato(series[0].valores || []);
      if (jBase >= 0) {
        iComp = jBase;
        fechaBase = D.fechas[jBase];
        sComp = series.map(s => {
          const vals = s.valores || [];
          const base = vals[jBase];
          // Se recorta Y se re-basa a la vez: si solo se recortaran las fechas,
          // las curvas seguirían empezando en el primer día del histórico.
          return Object.assign({}, s, {
            valores: vals.slice(jBase).map(v => (v == null || !base) ? null : v / base * 100),
          });
        });
      } else {
        sComp = series.map(s => Object.assign({}, s, { valores: (s.valores || []).slice(iComp) }));
      }
      G.multiLinea($("#grafComparador"), {
        fechas: D.fechas.slice(iComp), series: sComp, alto: 320,
        formatoY: v => Math.round(v),
        formatoValor: v => v.toFixed(1),
      });
      $("#notaComparador").textContent =
        `Base 100 desde el ${G.fmtFecha(fechaBase)}. Las alternativas son comprar y mantener con pesos fijos.`;
      $("#tablaComparador").innerHTML =
        `<thead><tr><th>Cartera</th><th>Rentabilidad</th><th>Anualizada</th>
          <th>Volatilidad</th><th>Sharpe</th><th>Máx. caída</th></tr></thead>
         <tbody>${comp.map((c, i) => {
          const m = c.metricas;
          return `<tr class="${c.real ? "destacada" : ""}">
            <td><i class="pt" style="background:${series[i].color}"></i>${esc(c.nombre)}</td>
            <td class="${m.rentTotal >= 0 ? "pos" : "neg"}">${G.fmtPctSigno(m.rentTotal, 1)}</td>
            <td class="${m.cagr >= 0 ? "pos" : "neg"}">${G.fmtPctSigno(m.cagr, 1)}</td>
            <td>${G.fmtPct(m.vol, 1)}</td>
            <td>${m.sharpe == null ? "—" : m.sharpe.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td class="neg">${G.fmtPct(m.maxDD, 1)}</td></tr>`;
        }).join("")}</tbody>`;
      $("#notaRiesgo").innerHTML =
        `<b>Cómo leerlo.</b> La volatilidad mide cuánto se mueve la cartera; el Sharpe, cuánta rentabilidad
         sacas por cada unidad de ese meneo (más alto, mejor). El tipo sin riesgo sale de tu fondo
         monetario, si tienes uno. Ojo: son solo
         ${((Date.parse(met0.hasta) - Date.parse(met0.desde)) / 3.1536e10).toFixed(1)} años de datos,
         así que valen para comparar entre ellas, no como pronóstico. Tu cartera real cambia de pesos
         con el tiempo y cada producto solo cuenta desde que lo compraste; las alternativas son
         hipotéticas y llevan sus pesos fijos desde el primer día.`;
    } else if (!detalles || detalles.open) {
      $("#grafComparador").innerHTML = "";
      $("#tablaComparador").innerHTML = "";
      $("#notaComparador").textContent = "";
      $("#notaRiesgo").innerHTML = "";
    }

    const c = D.comisiones;
    const lineas = !c ? [] : (filtrando()
      ? crudos(D.productos).filter(p => p.ter && p.valor).map(p => ({
          id: p.id, nombre: p.corto, ter: p.ter, valor: p.valor,
          anual: Math.round(p.valor * p.ter * 100) / 100, color: p.slotColor }))
      : c.lineas);
    if (lineas.length) {
      // Importes en la moneda de visualización (convAhora es 1× en euros).
      const anualNat = lineas.reduce((a, l) => a + l.anual, 0);
      const baseNat = lineas.reduce((a, l) => a + l.valor, 0);
      const anual = convAhora(anualNat), base = convAhora(baseNat);
      const ponderado = baseNat ? anualNat / baseNat : 0;
      $("#notaComisiones").textContent =
        `${G.fmtEur(anual)} al año · ${G.fmtPct(ponderado, 3)} de lo invertido${filtrando() ? " (vista filtrada)" : ""}`;
      $("#tablaComisiones").innerHTML =
        `<thead><tr><th>Producto</th><th>Comisión</th><th>Sobre</th><th>Al año</th><th>Al mes</th></tr></thead>
         <tbody>${lineas.map(l => `<tr>
            <td><i class="pt" style="background:${temaOscuro() ? l.color[1] : l.color[0]}"></i>${esc(l.nombre)}</td>
            <td>${G.fmtPct(l.ter, 2)}</td><td>${G.fmtEur(convAhora(l.valor))}</td>
            <td>${G.fmtEur(convAhora(l.anual))}</td><td>${G.fmtEur(convAhora(l.anual / 12))}</td></tr>`).join("")}</tbody>
         <tfoot><tr><td>Total</td><td>${G.fmtPct(ponderado, 3)}</td>
           <td>${G.fmtEur(base)}</td><td>${G.fmtEur(anual)}</td>
           <td>${G.fmtEur(convAhora(anualNat / 12))}</td></tr></tfoot>`;
    } else if (c && c.lineas.length) {
      $("#tablaComisiones").innerHTML = "";
      $("#notaComisiones").textContent = "Con estos filtros no queda ningún producto con comisión.";
    }

    pintaRentas();
  }

  /* ---------------------------------------------- avisos y pie */
  function pintaComun() {
    const avisos = D.avisos || [];
    $("#avisos").innerHTML = avisos
      .map(a => `<div class="av"><span>⚠</span><span>${esc(a)}</span></div>`).join("");
    // La campana solo aparece si hay algo que contar; el panel arranca cerrado y
    // se queda como lo dejes al cambiar de pestaña (es contexto, no un modal).
    const campana = $("#btnAvisos");
    if (campana) {
      const n = avisos.length;
      campana.hidden = n === 0;
      campana.setAttribute("aria-label", n === 1 ? "1 aviso" : n + " avisos");
      campana.title = n ? `${n} ${n === 1 ? "aviso" : "avisos"} de la cartera` : "Sin avisos";
      const num = $("#avisosN");
      if (num) { num.textContent = n || ""; num.classList.toggle("hay", n > 0); }
      const panel = $("#panelAvisos");
      if (panel && n === 0) { panel.hidden = true; campana.setAttribute("aria-expanded", "false"); }
      campana.onclick = () => {
        if (!panel) return;
        panel.hidden = !panel.hidden;
        campana.setAttribute("aria-expanded", String(!panel.hidden));
      };
    }
    const pa = D.preciosActualizados;
    const fuentes = [...new Set(D.productos.map(p => p.fuentePrecio).filter(Boolean))];
    $("#pie").innerHTML =
      `${pa ? `Precios actualizados el ${G.fmtFecha(pa.slice(0, 10))} a las ${pa.slice(11, 16)}` : "Precios sin actualizar"} ·
       datos valorados a ${G.fmtFecha(D.fechaExtracto)} ·
       ${D.total.diasInvertido} días invertido.<br>
       Fuentes de precios: ${esc(fuentes.join(", ") || "ninguna")}. En la pestaña Productos verás la de cada uno.<br>
       <b>Aviso:</b> herramienta informativa. No es asesoramiento financiero ni una recomendación de compra o venta.
       Los precios vienen de servicios públicos gratuitos y pueden tener errores o retrasos: no se garantiza su exactitud.`;
    if ($("#bannerDemo")) $("#bannerDemo").hidden = D.modo !== "demo";
    const K = window.CANAL;
    if (K) document.querySelectorAll(".enlaceCanal").forEach(el => { el.href = K.canal; });
  }

  /* ---------------------------------------------- bitcoin en vivo */
  async function traeBtc() {
    const coin = D.vivo.coin || "bitcoin";
    const fuentes = [
      [`https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(coin)}&vs_currencies=eur`, j => j[coin] && j[coin].eur],
    ];
    if (coin === "bitcoin") fuentes.push(["https://api.binance.com/api/v3/ticker/price?symbol=BTCEUR", j => parseFloat(j.price)]);
    for (const [url, extrae] of fuentes) {
      try {
        const r = await fetch(url, { cache: "no-store" });
        if (!r.ok) continue;
        const v = extrae(await r.json());
        if (v && isFinite(v)) return v;
      } catch (e) { /* probamos la siguiente */ }
    }
    return null;
  }
  async function actualizaVivo() {
    if (!D.vivo) return;
    const v = await traeBtc();
    if (!v) return;
    estado.btcVivo = v;
    pintarTab();
  }

  /* ---------------------------------------------- pestañas */
  function irA(tab) {
    // Si has cambiado datos en «Mis datos», el panel se recarga con las cifras nuevas.
    if (window.EDITOR_SUCIO && tab !== "datos") {
      recuerda.guarda("patrimonio.tab", tab);
      location.reload();
      return;
    }
    estado.tab = tab;
    // Al salir de «Productos» se limpia la búsqueda de chips: al volver, todos.
    if (tab !== "fondos") estado.buscaFondos = "";
    document.querySelectorAll("#tabs button").forEach(b =>
      b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
    document.querySelectorAll(".panel").forEach(p => { p.hidden = p.id !== "tab-" + tab; });
    recuerda.guarda("patrimonio.tab", tab);
    pintarTab();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function pintarTab() {
    // Cada pestaña se dibuja al mostrarse: un SVG dentro de un panel oculto
    // no tiene ancho, y saldria del tamano equivocado.
    pintaFiltrosGlobal();
    if (estado.tab === "patrimonio") pintaPatrimonio();
    else if (estado.tab === "mes") pintaMes();
    else if (estado.tab === "periodo") pintaPeriodo();
    else if (estado.tab === "fondos") pintaFondos();
    else if (estado.tab === "rendimiento") pintaRendimiento();
    else if (estado.tab === "fiscalidad") pintaFiscalidad();
    else if (estado.tab === "cuentas") pintaCuentas();
    else if (estado.tab === "datos" && window.Editor) window.Editor.mostrar();
  }
  /** La pestaña Cuentas: resumen por broker arriba y las cuentas agrupadas por
      entidad debajo. El vínculo producto → broker es por la cuenta: la cuenta es
      la que sabe de qué entidad es. */
  function pintaCuentas() {
    const cont = $("#cuentasPanel");
    if (!cont) return;
    const cuentas = cuentasFiltradas();
    const porId = {};
    cuentas.forEach(c => { porId[c.id] = c; });
    const prods = visibles();
    // El efectivo NO está en D.productos: el motor lo saca aparte en D.otrosActivos
    // (un «producto» por cuenta con saldo). Es justo lo que suma el patrimonio, así
    // que se usa esta fuente y no otra, para que las cuentas cuadren al céntimo.
    const efectivoDeCuenta = cid => {
      // Una cuenta puede tener MÁS DE UN producto de efectivo, y el `id` de la entrada
      // de `otrosActivos` puede ser el de un PRODUCTO, no el de la cuenta (el enlace
      // bueno es `cuenta`). Se casa por cuenta y se suman todas sus entradas; buscar
      // solo por `id` dejaba fuera el dinero de esas cuentas y el pie no cuadraba.
      const entradas = (D.otrosActivos || []).filter(o => (o.cuenta || o.id) === cid);
      if (!entradas.length) return null;
      return entradas.reduce((s, o) => s + (Number(o.valor) || 0), 0);   // en euros
    };
    const valorEditado = v => v == null ? 0 : v;
    // Los totales de esta pestaña van SIEMPRE en EUR (hay que sumar monedas distintas),
    // así que no se usa `valorDe` (que convierte si el interruptor global está en $).
    const nf2 = new Intl.NumberFormat("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    // En la web exportada con «ocultar importes» no se enseña ninguna cantidad.
    const ocultoAhora = () => !!(G.oculto && G.oculto());
    const enEur = v => ocultoAhora() ? "•••" : nf2.format(v == null ? 0 : v) + " €";
    // La moneda del resumen es la del FILTRO: con «Global» hay que sumar monedas
    // distintas, así que va en EUR; con «USD» todo lo que se ve está en dólares y
    // enseñar euros debajo parecía un error de símbolo.
    const monResumen = estado.mon === "USD" ? "USD" : "EUR";
    const enRes = v => enNativa(v, monResumen);
    // Dólares por euro, en crudo: `fxEn()` devuelve 1 cuando la vista está en euros
    // (ahí se usa para no convertir), y aquí hace falta el cambio de verdad.
    const fxUsd = (() => {
      const s = D.fxSerie || [];
      for (let k = s.length - 1; k >= 0; k--) if (s[k] != null) return s[k];
      return (D.fx && D.fx.EURUSD) || 1;
    })();
    // Lo que se enseña en cada fila va en la moneda de la cuenta o del producto.
    const enNativa = (v, mon) => {
      if (ocultoAhora()) return "•••";
      const m = (mon || "EUR").toUpperCase();
      if (m === "EUR") return nf2.format(v == null ? 0 : v) + " €";
      const n = m === "USD" ? (v == null ? 0 : v) * fxUsd : v;
      return nf2.format(n == null ? 0 : n) + " " + m;
    };
    /** Un valor que YA viene en su moneda: se escribe tal cual, sin convertir.
        Es el caso del saldo de una cuenta (`c.saldo` es nativo). `enNativa` es para
        lo que llega en euros y hay que pasar a la moneda de la fila: si se le da un
        saldo nativo lo convierte dos veces (83,19 USD → 89,51 USD). */
    const enSuMoneda = (v, mon) => {
      if (ocultoAhora()) return "•••";
      const m = (mon || "EUR").toUpperCase();
      return nf2.format(v == null ? 0 : v) + " " + (m === "EUR" ? "€" : m);
    };
    const valorEur = p => {
      const pv = precioVivo();
      if (pv && p.id === pv.id) return pv.titulos * pv.precio;   // EUR
      return p.valor || 0;
    };

    // ---- agrupar ----
    const grupos = new Map();   // entidad -> { efectivo, inversion, cuentas: [], productos: [], sueltos: [] }
    const grupo = ent => {
      if (!grupos.has(ent)) grupos.set(ent, { efectivo: 0, inversion: 0, cuentas: [], productos: [], sueltos: [] });
      return grupos.get(ent);
    };
    cuentas.forEach(c => {
      const g = grupo(c.entidad || "Sin entidad");
      const v = efectivoDeCuenta(c.id);
      g.cuentas.push({ c, saldo: v });
      g.efectivo += valorEditado(v);
    });
    prods.forEach(p => {
      if (p.tipoClave === "efectivo") return;      // el efectivo ya está en su cuenta
      // `p.entidad` es la de su cuenta: lo pone el motor al vincularlos.
      const ent = p.entidad || (p.cuenta && porId[p.cuenta] ? (porId[p.cuenta].entidad || "Sin entidad") : null);
      if (ent) {
        const g = grupo(ent);
        g.productos.push(p);
        g.inversion += valorEditado(valorEur(p));
      } else grupo("Sin cuenta").sueltos.push(p);
    });
    // Ninguna entrada de `otrosActivos` se puede quedar fuera: si su cuenta no existe
    // (o no trae), va a «Sin cuenta» para que la suma siga cuadrando con el patrimonio.
    const idsTodas = new Set((D.cuentas || []).map(c => c.id));
    let efectivoSinCuenta = 0;
    (D.otrosActivos || []).forEach(o => {
      if (!idsTodas.has(o.cuenta || o.id)) efectivoSinCuenta += Number(o.valor) || 0;
    });
    if (efectivoSinCuenta) grupo("Sin cuenta").efectivo += efectivoSinCuenta;
    const sinCuenta = (grupo("Sin cuenta").sueltos || []).reduce((s, p) => s + valorEditado(valorEur(p)), 0);
    const filas = [...grupos.entries()]
      .map(([ent, g]) => ({ ent, ...g, total: g.efectivo + g.inversion + g.sueltos.reduce((s, p) => s + valorEditado(valorEur(p)), 0) }))
      .filter(f => f.total !== 0 || f.cuentas.length)
      .sort((a, b) => b.total - a.total);
    const total = filas.reduce((s, f) => s + f.total, 0);

    const filtro = estado.filtroEntidad || null;
    const marca = f => filtro === f.ent ? " act" : "";
    const clicEnt = f => `data-ent="${escAttr(f.ent)}"`;

    const resumen = `<section class="tarjeta"><header><h2>Por dónde tienes el dinero</h2>
        <span class="subt">Efectivo y lo que está invertido en cada entidad. Pulsa una para ver solo sus cuentas.</span></header>
      <div class="tablaEnv"><table class="dt resumenBroker"><thead><tr>
        <th style="text-align:left">Entidad</th><th>Efectivo</th><th>Inversión</th>
        <th>Total</th><th>Cuentas</th></tr></thead><tbody>
        ${filas.map(f => `<tr class="${marca(f).trim()}" ${clicEnt(f)}>
          <td style="text-align:left" class="nom">${filtro === f.ent ? "● " : ""}${esc(f.ent)}</td>
          <td>${enRes(f.efectivo)}</td>
          <td>${enRes(f.inversion + f.sueltos.reduce((s, p) => s + valorEditado(valorEur(p)), 0))}</td>
          <td><b>${enRes(f.total)}</b></td>
          <td>${f.cuentas.length || "—"}</td></tr>`).join("")}
      </tbody><tfoot><tr><td style="text-align:left"><b>Total</b></td>
        <td>${enRes(filas.reduce((s, f) => s + f.efectivo, 0))}</td>
        <td>${enRes(filas.reduce((s, f) => s + f.inversion + f.sueltos.reduce((s2, p) => s2 + valorEditado(valorEur(p)), 0), 0))}</td>
        <td><b>${enRes(total)}</b></td>
        <td>${filas.reduce((s, f) => s + f.cuentas.length, 0)}</td></tr></tfoot></table></div>
      <p class="nota" style="margin-top:10px">Efectivo + inversión de todos los brokers = el patrimonio que ves en
      «Patrimonio». Los totales van en <b>${monResumen === "USD" ? "dólares" : "euros"}</b>, la moneda del filtro${
        monResumen === "EUR" ? " (con «Global» hay que sumar monedas distintas)" : ""}; cada fila, en la suya.
      Las cuentas y los productos responden a los filtros de propietario y moneda de arriba
      (con una persona elegida, «compartido» no entra, igual que en Mis datos).</p></section>`;

    const visiblesFilas = filtro ? filas.filter(f => f.ent === filtro) : filas;
    const detalle = `<section class="tarjeta"><header><h2>Cuentas por entidad</h2>
        ${filtro ? `<button class="btn" id="btnQuitarEnt">Ver todas</button>` : ""}
        <span class="subt">Pulsa una entidad para ver sus cuentas y sus productos. Lo que suma es lo
          <b>asignado a cada cuenta</b>: si un producto está en otra cuenta, no aparece aquí.</span></header>
      ${visiblesFilas.length ? `<div class="tablaEnv"><table class="dt"><thead><tr>
        <th style="text-align:left">Cuenta</th><th style="text-align:left">Tipo</th>
        <th>Moneda</th><th>Saldo</th><th style="text-align:left">Propietario</th><th></th>
      </tr></thead><tbody>
      ${visiblesFilas.map(f => `<tr class="gEnt" data-ent="${escAttr(f.ent)}"><td colspan="5">
            <span class="flecha">${filtro === f.ent ? "▾" : "▸"}</span><span class="nom">${esc(f.ent)}</span>
            <span class="cuentaMini"> · ${f.cuentas.length} ${f.cuentas.length === 1 ? "cuenta" : "cuentas"}${
              f.sueltos.length ? ` · ${f.sueltos.length} producto${f.sueltos.length === 1 ? "" : "s"} sin cuenta` : ""}</span>
          </td><td style="text-align:right"><b>${enRes(f.total)}</b></td></tr>
          ${f.cuentas.map(({ c, saldo }) => `<tr>
            <td style="text-align:left">${esc(c.nombre)}</td>
            <td style="text-align:left" class="subt">${esc(c.tipo || "")}</td>
            <td class="subt">${esc((c.moneda || "EUR").toUpperCase())}</td>
            <td class="${c.saldo == null ? "subt" : c.saldo < 0 ? "neg" : ""}">${c.saldo == null
              ? "sin saldo" : enSuMoneda(c.saldo, c.moneda)}</td>
            <td style="text-align:left" class="subt">${esc(nombrePropietario(c.propietario))}</td>
            <td class="acc"><button data-acc="fichaCuenta" data-id="${escAttr(c.id)}">Abrir ficha</button></td>
          </tr>`).join("")}
          ${(f.productos || []).length ? `<tr class="subEnt"><td colspan="6" style="text-align:left">
              <span class="subt">Inversión · ${f.productos.length} ${f.productos.length === 1 ? "producto" : "productos"}</span>
              <span style="float:right"><b>${enRes(f.productos.reduce((s, p) => s + valorEditado(valorEur(p)), 0))}</b></span></td></tr>
            ${f.productos.slice().sort((a, b) => valorEur(b) - valorEur(a)).map(p => {
              const v = valorEditado(valorEur(p));
              const pct = f.total ? v / f.total : 0;
              return `<tr class="filaProd">
                <td style="text-align:left"><i class="pt" style="background:${color(p)}"></i>${esc(p.corto || p.nombre)}</td>
                <td style="text-align:left" class="subt">${esc(p.tipo || p.tipoClave || "")}</td>
                <td class="subt">—</td><td>${enNativa(v, p.moneda)}</td>
                <td class="subt">${G.fmtPct(pct, 1)} de la entidad</td>
                <td class="acc"><button data-acc="fichaProducto" data-id="${escAttr(p.id)}">Abrir ficha</button></td>
              </tr>`;
            }).join("")}` : ""}
          ${f.sueltos.map(p => `<tr><td style="text-align:left" class="subt">· ${esc(p.corto || p.nombre)}</td>
            <td style="text-align:left" class="subt">producto sin cuenta</td><td class="subt">—</td>
            <td>${G.fmtEur(valorDe(p))}</td><td class="subt">${esc(nombrePropietario(p.propietario))}</td>
            <td class="acc"></td></tr>`).join("")}`).join("")}
      </tbody></table></div>` : '<p class="subt">No hay cuentas con estos filtros.</p>'}</section>`;

    cont.innerHTML = resumen + detalle;
    // clic en una entidad: filtra; segundo clic, quita el filtro
    const alterna = ent => { estado.filtroEntidad = estado.filtroEntidad === ent ? null : ent; pintaCuentas(); };
    cont.querySelectorAll("[data-ent]").forEach(el => {
      el.onclick = e => {
        if (e.target.closest('[data-acc="fichaCuenta"]')) return;
        alterna(el.dataset.ent);
      };
    });
    const quitar = $("#btnQuitarEnt");
    if (quitar) quitar.onclick = () => { estado.filtroEntidad = null; pintaCuentas(); };
    cont.querySelectorAll('[data-acc="fichaProducto"]').forEach(b => {
      b.onclick = e => {
        e.stopPropagation();
        abreFicha(b.dataset.id);      // Productos, con ese producto abierto
      };
    });
    cont.querySelectorAll('[data-acc="fichaCuenta"]').forEach(b => {
      b.onclick = e => {
        e.stopPropagation();
        const id = b.dataset.id;
        irA("datos");
        if (window.Editor) window.Editor.verCuenta(id);
      };
    });
  }

  function pintar() { pintaComun(); pintarTab(); }

  /** Vuelve a leer datos.js y repinta el panel sin recargar la página: así el
      panel va saliendo mientras aún se están descargando los precios. */
  window.__refrescaDatos = async () => {
    try {
      const txt = await (await fetch("datos.js?_=" + Date.now())).text();
      const i = txt.indexOf("{"), j = txt.lastIndexOf("}");
      if (i < 0 || j < i) return null;
      const nuevo = JSON.parse(txt.slice(i, j + 1));
      if (!nuevo || !nuevo.fechas || !nuevo.fechas.length) return null;
      D = nuevo;
      window.DATOS = nuevo;
      reiniciaConv();
      pintar();
      return nuevo.generado || null;
    } catch (e) {
      console.warn("No he podido refrescar el panel en vivo:", e);
      return null;
    }
  };

  /* ---------------------------------------------- arranque */
  document.title = "Rumbo · " + (D.titular || "Mi patrimonio");
  $("#marcaTexto").textContent = D.titular || "Mi patrimonio";
  if ($("#versionApp")) $("#versionApp").textContent = window.VERSION || "";
  $("#metaFecha").textContent = "Datos a " + G.fmtFecha(D.fechaExtracto);

  $("#btnTema").onclick = () => { cambiaTema(); pintar(); };
  if ($("#btnPrecios")) $("#btnPrecios").onclick = async () => {
    const b = $("#btnPrecios");
    b.disabled = true;
    const pinta = pct => {
      const p = Math.max(0, Math.min(100, Math.round(pct)));
      b.classList.add("actualizando");
      b.style.setProperty("--pct", p + "%");
      b.textContent = `↻ Actualizando… ${p} %`;
    };
    const vuelve = () => {
      b.classList.remove("actualizando");
      b.style.removeProperty("--pct");
      b.disabled = false;
      b.textContent = "↻ Actualizar precios";
    };
    pinta(0);
    try {
      const j = await (await fetch("api/actualizar", { method: "POST" })).json();
      if (!j.ok) throw new Error((j.errores || []).join(" ") || j.error || "No he podido empezar.");
    } catch (e) {
      vuelve();
      alert(e.message || "No he podido actualizar los precios. ¿Tienes conexión a internet?");
      return;
    }
    // Barra verde de 0 a 100 % y panel que se va actualizando al llegar los datos.
    let visto = null, parado = 0, reiniciado = false;
    const tic = setInterval(async () => {
      let j = null;
      try {
        j = await (await fetch("api/actualizar/progreso?_=" + Date.now())).json();
      } catch (e) { return; }
      const pr = j.progreso || {};
      pinta(pr.pct || 0);
      if (pr.error) {
        clearInterval(tic); vuelve();
        alert("No he podido actualizar los precios: " + pr.error);
        return;
      }
      if (pr.errores && pr.errores.length) b.title = pr.errores.join("\n");
      if (j.generado && j.generado !== visto) {
        visto = j.generado;
        await window.__refrescaDatos();       // el panel sale en vivo, sin esperar
      }
      parado = pr.activa ? 0 : parado + 1;
      if (parado >= 2 && !reiniciado) {
        reiniciado = true;
        clearInterval(tic);
        pinta(100);
        b.textContent = "✓ Precios actualizados";
        // Última recarga: así las secciones pesadas (histórico, comparador) quedan al día.
        setTimeout(() => location.reload(), 700);
      }
    }, 1000);
  };
  if (location.protocol === "file:" && $("#btnPrecios")) $("#btnPrecios").hidden = true;
  $("#btnVideo").onclick = () => {
    document.body.classList.toggle("video");
    $("#btnVideo").classList.toggle("act");
    setTimeout(pintarTab, 60);
  };
  document.querySelectorAll("#tabs button").forEach(b => { b.onclick = () => irA(b.dataset.tab); });
  const mp = $("#modalPeriodo");
  if (mp) {
    $("#mpCierra").onclick = cierraModalPeriodo;
    // Clic fuera (en el backdrop) cierra, como en el resto de diálogos.
    mp.addEventListener("click", e => { if (e.target === mp) cierraModalPeriodo(); });
  }
  $("#mesSel").onchange = e => { estado.mes = +e.target.value; pintaMes(); };
  $("#mesPrev").onclick = () => { estado.mes = Math.max(0, estado.mes - 1); pintaMes(); };
  $("#mesNext").onclick = () => { estado.mes = Math.min(D.resumenMensual.length - 1, estado.mes + 1); pintaMes(); };
  ["rAnos", "rRent", "rApor"].forEach(id => $("#" + id).addEventListener("input", pintaProyeccion));
  $("#rApor").value = Math.min(3000, Math.max(0, Math.round((D.total.ritmoMensual || 500) / 50) * 50));

  document.addEventListener("keydown", e => {
    // Solo se ignoran los atajos mientras escribes en un campo. Si el guardia
    // fuese "el foco esta en el body", dejarian de funcionar en cuanto pulsas
    // cualquier boton, que es justo cuando los quieres.
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    if (e.key === "Escape" && filtrando()) {
      estado.ocultos.clear(); estado.prop = "total"; estado.mon = "global";
      recuerda.guarda("patrimonio.prop", "total"); recuerda.guarda("patrimonio.mon", "global");
      pintar();
    }
    if (e.key === "v" && !e.metaKey && !e.ctrlKey) $("#btnVideo").click();
    if (e.key === "l" && !e.metaKey && !e.ctrlKey && estado.tab === "patrimonio") {
      estado.ocultos = estado.ocultos.size ? new Set() : new Set(idsCorto());
      pintaPatrimonio();
    }
    const n = "123456".indexOf(e.key);
    const tab = ["patrimonio", "mes", "fondos", "rendimiento", "datos", "ayuda"][n];
    if (n >= 0 && document.getElementById("tab-" + tab)) irA(tab);
  });

  let t = null;
  window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(pintarTab, 140); });

  const tabGuardada = recuerda.lee("patrimonio.tab");
  if (tabGuardada && document.getElementById("tab-" + tabGuardada)) {
    estado.tab = tabGuardada;
    document.querySelectorAll("#tabs button").forEach(b =>
      b.setAttribute("aria-selected", String(b.dataset.tab === estado.tab)));
    document.querySelectorAll(".panel").forEach(p => { p.hidden = p.id !== "tab-" + estado.tab; });
  }

  try {
    pintar();
  } catch (e) {
    console.error(e);
    document.querySelector(".env").insertAdjacentHTML("afterbegin",
      '<div class="av" style="margin:20px 0"><span>⚠</span><span><b>Algo ha fallado al pintar el panel.</b> ' +
      esc(String(e && e.message || e)) + '<br>Cierra la app y vuelve a abrirla con «Iniciar»; si sigue igual, pulsa F12 y mira la consola del navegador.</span></div>');
  }
  // ?ir=seccionComparar pone esa sección la primera de su pestaña (para capturas y enlaces).
  const irA_ = qs.get("ir") && document.getElementById(qs.get("ir"));
  if (irA_) {
    irA_.parentNode.prepend(irA_);
    irA_.style.marginTop = "24px";
    pintarTab();
  }
  actualizaVivo();
  setInterval(actualizaVivo, 60000);          // el precio en vivo, cada minuto
  setInterval(() => {                          // el ticker pasa a otro activo cada 7 s
    estado.tick = (estado.tick || 0) + 1;
    pintaTicker();
  }, 7000);
  // Si los precios cambian detrás (una actualización en marcha, o desde otra
  // pestaña), el panel se refresca solo. Nunca mientras escribes en «Mis datos».
  let vigente = null;
  setInterval(async () => {
    if (location.protocol === "file:" || window.EDITOR_SUCIO || estado.tab === "datos") return;
    try {
      const j = await (await fetch("api/datos/vigente?_=" + Date.now())).json();
      if (!j || !j.vigente) return;
      if (vigente === null) { vigente = j.vigente; return; }
      if (j.vigente !== vigente) { vigente = j.vigente; await window.__refrescaDatos(); }
    } catch (e) { /* sin servidor detrás (archivo suelto): no pasa nada */ }
  }, 120000);
})();

/* ---------------------------------------------------------- control de accesos
   Pangolin pone el rol en la cabecera `Remote-Role`, y el servidor lo traduce a
   admin / editor / viewer. Si es de solo lectura, se esconde lo que escribe; el
   servidor lo vuelve a comprobar de todas formas (el CSS no es un candado). */
(async () => {
  try {
    const r = await fetch("api/me", { headers: { Accept: "application/json" } });
    if (!r.ok) return;
    const j = await r.json();
    window.ROL = j.rol;
    if (j.rol && !j.puedeEscribir) document.documentElement.classList.add("solo-lectura");
  } catch (e) { /* sin /api/me, la app se comporta como siempre */ }
})();
