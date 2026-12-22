// Diagrama de Bode: magnitud arriba y fase abajo, sobre el mismo eje de frecuencia.
// Formato de las hojas de datos de Celestion: 20 Hz a 20 kHz logarítmico, una línea por cada paso de la
// década, 5 dB por división en una ventana de 55 dB y la proporción de IEC 60263 (25 dB = una década).
const BODE = { ventana: 55, division: 5, dBporDecada: 25, marcas: [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000] };
const { curvasBode, desenrollar } = Analisis;

const resultadosBode = new Map(); // "original|grabación|canal" -> { h } | { avance } | { error }

const originalBode = () => listos().find((a) => String(a.id) === $("refBode").value);
const hayModoBode = () => $("refBode").value === "impulso" || !!originalBode();
const medidosBode = () => (hayModoBode() ? listos().filter((a) => a !== originalBode()) : []);
const claveBode = (audio) => [originalBode()?.id ?? "impulso", audio.id, $("canal").value].join("|");

function canalesElegidos(audio) {
  const c = canalesDe(audio), canal = $("canal").value;
  return c.length < 2 || canal === "ambos" ? c : [c[canal === "izq" ? 0 : 1]];
}

function avisoBode() {
  if (!hayModoBode()) return "Elige el original en la lista de arriba";
  const espera = medidosBode().map((a) => resultadosBode.get(claveBode(a)));
  if (!espera.length) return "Agrega la grabación que quieres medir";
  if (espera.every((r) => r?.error)) return "No se pudo calcular la respuesta";
  return "Calculando magnitud y fase";
}

// Lanza en hilos lo que falte calcular y guarda los resultados para no repetirlos.
function calcularBode() {
  const vivos = new Set(audios.map((a) => String(a.id)).concat("impulso"));
  for (const clave of resultadosBode.keys()) if (!clave.split("|").slice(0, 2).every((id) => vivos.has(id))) resultadosBode.delete(clave);
  const ref = originalBode();
  for (const audio of medidosBode()) {
    const clave = claveBode(audio);
    if (resultadosBode.has(clave)) continue;
    const r = { };
    resultadosBode.set(clave, r);
    enHilo("bode", [ref ? canalesElegidos(ref) : null, ref ? ref.analisis.fs : null, canalesElegidos(audio), audio.analisis.fs], () => {}, audio.hilos)
      .then((h) => { r.h = h; }, (e) => { console.error(e); r.error = true; })
      .finally(() => { if (vistaActual() === "b") refrescar(); });
  }
}

const opcionesBode = () => ({ fraccion: +$("fraccion").value, ajuste: (parseFloat($("ajusteBode").value) || 0) / 1000 });

function mediana(valores) {
  const v = [...valores].filter((x) => x === x).sort((a, b) => a - b);
  return v.length ? v[v.length >> 1] : NaN;
}

function prepararBode() {
  calcularBode();
  const nivel = $("nivelBode").value, sensibilidad = parseFloat($("sensibilidad").value) || 0;
  base.relativo = nivel === "relativo"; // decide el signo + de las marcas
  base.unidad = { db: true, de: (v) => v, texto: (v, cs) => signo(v, cs) + " dB" };
  const o = opcionesBode();
  let max = -Infinity;
  base.series = medidosBode().map((audio) => ({ audio, h: resultadosBode.get(claveBode(audio))?.h })).filter((s) => s.h).map(({ audio, h }) => {
    const c = curvasBode(h, o, FRECUENCIAS);
    // Nivel medio: mediana entre 200 Hz y 5 kHz; si ahí no hay datos, de todo lo medido.
    let centro = mediana(c.db.filter((_, i) => FRECUENCIAS[i] >= 200 && FRECUENCIAS[i] <= 5000));
    if (centro !== centro) centro = mediana(c.db);
    const suma = nivel === "ganancia" ? 0 : (nivel === "spl" ? sensibilidad : 0) - centro;
    max = Math.max(max, Analisis.mayor(c.db.map((v) => (v === v ? v : -Infinity))) + suma);
    return { audio, h, suma, rango: rangoUtil(c.db, centro), coherencia: mediana(c.coherencia) };
  });
  if (max === -Infinity) max = 10;
  const tope = Math.ceil((max + 1) / BODE.division) * BODE.division;
  base.rangoY = [tope - BODE.ventana, tope];
}

// Frecuencias entre las que la respuesta no baja más de 10 dB del nivel medio, desde 1 kHz (o el máximo).
function rangoUtil(db, centro) {
  let i = FRECUENCIAS.findIndex((f) => f >= 1000);
  if (!(db[i] > centro - 10)) i = db.reduce((m, v, k) => (v > (db[m] === db[m] ? db[m] : -Infinity) ? k : m), 0);
  let a = i, b = i;
  while (a > 0 && !(db[a - 1] < centro - 10) && db[a - 1] === db[a - 1]) a--;
  while (b < db.length - 1 && !(db[b + 1] < centro - 10) && db[b + 1] === db[b + 1]) b++;
  return [a, b];
}

function armarBode() {
  const nivel = $("nivelBode").value, ref = originalBode(), o = opcionesBode(), continua = $("faseBode").value === "continua";
  const ejeX = crearEje("f", [F_MIN, F_MAX], (Math.log2(F_MAX) - Math.log2(F_MIN)) / 200, ESCALAS.log);
  const x = Float64Array.from({ length: PUNTOS }, (_, i) => deFraccion(ejeX, i / (PUNTOS - 1)));
  const series = base.series.map((s) => {
    const c = curvasBode(s.h, o, x);
    return { ...s, x, y: c.db.map((v) => v + s.suma), fase: continua ? desenrollar(c.fase, x) : c.fase, coherencia: c.coherencia };
  });
  let faseY = [-180, 180];
  if (continua && series.length) {
    const [a, b] = limites(series.map((s) => s.fase));
    if (a < b) faseY = [Math.min(Math.floor(a / 90) * 90, -90), Math.max(Math.ceil(b / 90) * 90, 90)];
  }
  vista = {
    tipo: "b", series, x, ejeX, unidad: base.unidad, conSigno: base.relativo,
    ejeY: crearEje("y", base.rangoY, BODE.ventana / 50), ejeFase: { ...LINEAL, ver: faseY },
    titulo: ref ? "Diagrama de Bode respecto de " + ref.nombre : "Diagrama de Bode",
    subtitulo: "Suavizado " + $("fraccion").selectedOptions[0].textContent + ". " +
      { relativo: "0 dB = mediana entre 200 Hz y 5 kHz.", ganancia: ref ? "0 dB = igual nivel que el original." : "0 dB = impulso de amplitud 1.",
        spl: "Nivel situado con la sensibilidad que indicaste: " + num(parseFloat($("sensibilidad").value) || 0) + " dB." }[nivel],
    nombreY: nivel === "spl" ? "dB SPL" : "dB",
  };
}

// Dos recuadros apilados. En proporción estándar el ancho sale del alto: 3 décadas = 75 dB.
function cajaBode(w, h, arriba) {
  const izq = 52, der = 16, sup = arriba + 22, inf = h - 40, entre = 34, total = inf - sup - entre;
  let alto = total * 0.68, ancho = w - izq - der;
  if ($("proporcion").value === "norma") {
    const razon = (Math.log10(F_MAX / F_MIN) * BODE.dBporDecada) / BODE.ventana;
    if (alto * razon > ancho) alto = ancho / razon; else ancho = alto * razon;
  }
  const x0 = izq + (w - izq - der - ancho) / 2, x1 = x0 + ancho, y1 = sup + alto, f0 = y1 + entre;
  return { x0, x1, y0: sup, y1, fase: { y0: f0, y1: Math.min(inf, f0 + Math.max(total - alto, 0)) } };
}

function dibujarBode(c, w, h, arriba) {
  const k = cajaBode(w, h, arriba), { ejeX, ejeY, ejeFase } = vista, ancho = k.x1 - k.x0;
  const X = (f) => k.x0 + aFraccion(ejeX, f) * ancho, nitido = (v) => Math.round(v) + 0.5;
  const linea = (xa, ya, xb, yb, color) => { c.strokeStyle = color; c.lineWidth = 1; c.beginPath(); c.moveTo(xa, ya); c.lineTo(xb, yb); c.stroke(); };
  const visible = (f) => f >= ejeX.ver[0] * 0.9999 && f <= ejeX.ver[1] * 1.0001;
  const marcas = zoom.f ? marcasFrecuencia(ejeX, ancho, 40) : BODE.marcas.map((f) => [f, f >= 1000 ? f / 1000 + "k" : String(f)]);
  const verticales = new Set(marcas.map(([f]) => f));
  for (const d of [10, 100, 1000, 10000]) for (let m = 1; m < 10; m++) if (visible(d * m)) verticales.add(d * m);

  c.font = '12px system-ui, "Segoe UI", sans-serif';
  const altoY = k.y1 - k.y0, pasoY = zoom.y ? paso125(ejeY.ver[1] - ejeY.ver[0], Math.max(2, altoY / 36)) : BODE.division;
  const [f0, f1] = ejeFase.ver, altoF = k.fase.y1 - k.fase.y0;
  const pasoF = [45, 90, 180, 360, 720, 1440, 3600, 7200].find((p) => ((f1 - f0) / p) * 18 <= altoF) || 14400;
  const paneles = [
    { y0: k.y0, y1: k.y1, eje: ejeY, clave: "y", nombre: vista.nombreY, cero: base.relativo,
      marcas: marcasLineales(ejeY.ver, pasoY).map((v) => [v, (vista.conSigno && v > 0 ? "+" : "") + num(v, decimales(pasoY)).replace("-", "−")]) },
    { y0: k.fase.y0, y1: k.fase.y1, eje: ejeFase, clave: "fase", nombre: "Fase (grados)", cero: true,
      marcas: marcasLineales(ejeFase.ver, pasoF).map((v) => [v, (v > 0 ? "+" : "") + String(v).replace("-", "−") + "°"]) },
  ];
  for (const p of paneles) {
    const Y = (v) => p.y1 - aFraccion(p.eje, v) * (p.y1 - p.y0);
    for (const f of verticales) linea(nitido(X(f)), p.y0, nitido(X(f)), p.y1, css([100, 1000, 10000].includes(f) ? "--eje" : "--rejilla"));
    c.fillStyle = css("--tinta2"); c.textAlign = "right"; c.textBaseline = "middle";
    for (const [v, texto] of p.marcas) {
      linea(k.x0, nitido(Y(v)), k.x1, nitido(Y(v)), css(p.cero && v === 0 ? "--tinta2" : "--rejilla"));
      c.fillText(texto, k.x0 - 8, Y(v));
    }
    c.textAlign = "left"; c.textBaseline = "alphabetic";
    c.fillText(p.nombre, k.x0 - 44, p.y0 - 11);
    c.strokeStyle = css("--eje"); c.strokeRect(nitido(k.x0), nitido(p.y0), Math.round(ancho), Math.round(p.y1 - p.y0));

    c.save();
    c.beginPath(); c.rect(k.x0, p.y0, ancho, p.y1 - p.y0); c.clip();
    c.lineWidth = 2; c.lineJoin = c.lineCap = "round";
    for (const s of vista.series) {
      const y = s[p.clave];
      c.strokeStyle = css("--s" + s.audio.color);
      c.beginPath();
      for (let i = 0; i < y.length; i++) {
        if (y[i] !== y[i]) continue;
        // Los saltos de ±180° no se unen: son el mismo ángulo, no una caída.
        const sigue = i > 0 && y[i - 1] === y[i - 1] && !(p.clave === "fase" && Math.abs(y[i] - y[i - 1]) > 180);
        if (sigue) c.lineTo(X(s.x[i]), Y(y[i])); else c.moveTo(X(s.x[i]), Y(y[i]));
      }
      c.stroke();
    }
    c.restore();
  }
  c.fillStyle = css("--tinta2"); c.textBaseline = "top"; c.textAlign = "center";
  for (const [f, texto] of marcas) c.fillText(texto, Math.min(X(f), w - c.measureText(texto).width / 2 - 2), k.fase.y1 + 7);
  c.fillText("Frecuencia (Hz)", (k.x0 + k.x1) / 2, k.fase.y1 + 23);
  return k;
}

function lecturaBode(c, k, x, f) {
  const i = Math.round(aFraccion(vista.ejeX, f) * (PUNTOS - 1));
  return [el("div", "f", hz(f)), ...vista.series.map((s) => {
    for (const [v, eje, p] of [[s.y[i], vista.ejeY, k], [s.fase[i], vista.ejeFase, k.fase]]) {
      const q = aFraccion(eje, v);
      if (!(q >= 0 && q <= 1)) continue;
      c.beginPath(); c.arc(x, p.y1 - q * (p.y1 - p.y0), 5, 0, 7);
      c.fillStyle = css("--s" + s.audio.color); c.strokeStyle = css("--superficie"); c.lineWidth = 2;
      c.fill(); c.stroke();
    }
    const fila = el("div", "v"), trazo = el("i", "trazo");
    trazo.style.background = "var(--s" + s.audio.color + ")";
    fila.append(trazo, el("b", "", s.y[i] === s.y[i] ? vista.unidad.texto(s.y[i], vista.conSigno) : "sin datos"),
      el("b", "", s.fase[i] === s.fase[i] ? num(s.fase[i], 0).replace("-", "−") + "°" : "fase dudosa"), el("span", "", s.audio.nombre));
    return fila;
  })];
}

// Tabla bajo el gráfico: lo que hay que saber para interpretar la fase.
function pintarDatosBode() {
  const caja = $("datosBode"), hay = vistaActual() === "b" && vista.series.length > 0;
  caja.hidden = !hay;
  if (!hay) return;
  const tabla = el("table"), cabeza = el("tr"), cuerpo = el("tbody"), thead = el("thead"), ref = originalBode();
  cabeza.append(el("th", "", "Audio"), el("th", "n", "Rango a −10 dB"), el("th", "n", ref ? "Retardo quitado" : "Inicio del impulso"), el("th", "n", "Polaridad"), el("th", "n", "Coherencia"));
  for (const { audio, h, rango: [a, b], coherencia } of base.series) {
    const tr = el("tr"), nombre = el("td"), trazo = el("i", "trazo");
    trazo.style.cssText = "background:var(--s" + audio.color + ");margin-right:8px;vertical-align:middle";
    nombre.append(trazo, audio.nombre);
    tr.append(nombre,
      el("td", "n", (a === 0 ? "menos de 20 Hz" : hz(FRECUENCIAS[a])) + " a " + (b === FRECUENCIAS.length - 1 ? "más de 20 kHz" : hz(FRECUENCIAS[b]))),
      el("td", "n", num((h.retardo + opcionesBode().ajuste) * 1000, 3).replace("-", "−") + " ms"),
      el("td", "n", h.polaridad < 0 ? "Invertida" : "Normal"),
      el("td", "n", ref ? num(coherencia * 100, 0) + " %" : "no aplica"));
    cuerpo.append(tr);
  }
  thead.append(cabeza); tabla.append(thead, cuerpo);
  caja.replaceChildren(tabla);
  if (base.series.some((s) => s.coherencia < 0.7))
    caja.append(el("p", "", "Coherencia baja: la grabación tiene mucho ruido, eco de la sala, o no corresponde a este original. La curva es poco confiable."));
}
