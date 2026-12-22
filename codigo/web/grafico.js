// El gráfico principal y sus tres vistas: frecuencia (f), nivel en el tiempo (t) y espectrograma (e).
const { FRECUENCIAS, F_MIN, F_MAX, ESCALAS, PONDERACIONES, curva, curvaMaxima, diferencia, nivelTotal, nivelTiempo, espectroEn } = Analisis;
const PUNTOS = 900;

let vista = null;      // lo que se dibuja: { tipo, series, ejeX, ejeY, ... }
let base = null;       // lo que no depende del zoom ni del instante: rango vertical y ajustes de nivel
let cursor = null;     // { x, y } del puntero sobre el gráfico, en píxeles

// ---------- Opciones ----------
const opciones = () => ({
  canal: $("canal").value, fraccion: +$("fraccion").value, escala: $("escala").value,
  ponderacion: referencia() && vistaActual() === "f" ? "Z" : $("ponderacion").value, // en un cociente se cancela
});
const rango = () => $("rango").value.split("-").map(Number);
const ejeFrecuencia = () => {
  const e = ESCALAS[$("ejeF").value], [a, b] = rango();
  return crearEje("f", [a, b], (e.de(F_MAX) - e.de(F_MIN)) / 200, e);
};

// Del dB calculado a la unidad del eje de nivel.
function unidadNivel(relativo) {
  const tipo = $("ejeN").value, k = relativo ? 1 : 100;
  if (tipo === "db") return { db: true, de: (v) => v, texto: (v, cs) => signo(v, cs) + " dB" };
  const div = tipo === "amplitud" ? 20 : 10;
  return {
    db: false, de: (v) => k * Math.pow(10, v / div),
    texto: (v) => (relativo ? "×" : "") + (v >= 100 ? num(v, 0) : v >= 1 ? num(v, 2) : String(+v.toPrecision(3)).replace(".", ",")) + (relativo ? "" : " %"),
  };
}

// ---------- Datos ----------
function medir(audio, frecuencias, o = opciones(), medicion = $("medicion").value) {
  if (medicion === "maximo") return curvaMaxima(audio.analisis, o, frecuencias);
  if (medicion === "promedio") return curva(audio.analisis, o, frecuencias);
  const t = posicion();
  if (t > audio.analisis.duracion) return new Float64Array(frecuencias.length).fill(NaN);
  return curva(espectroEn(canalesDe(audio), audio.analisis.fs, t), o, frecuencias);
}

// Curvas de la vista de frecuencia, en dB y con los ajustes de nivel ya aplicados.
function curvasFrecuencia(frecuencias, o = opciones(), medicion) {
  const ref = referencia();
  const yRef = ref && medir(ref, frecuencias, o, medicion);
  return listos().filter((a) => a !== ref).map((audio) => {
    let y = medir(audio, frecuencias, o, medicion);
    if (ref) y = diferencia(y, yRef, false, frecuencias, base.maximoRef);
    const ajuste = base.ajuste.get(audio);
    return { audio, y: ajuste ? y.map((v) => v - ajuste) : y };
  });
}

function limites(listas) {
  let min = Infinity, max = -Infinity;
  for (const y of listas) for (const v of y) if (v === v) { if (v < min) min = v; if (v > max) max = v; }
  return [min, max];
}

function rangoVertical([min, max], unidad, fondo, conCero) {
  if (min === Infinity) [min, max] = conCero ? [-20, 20] : [-80, 0];
  if (!unidad.db) {
    const tope = unidad.de(max), paso = paso125(tope || 1, 6);
    return [0, Math.ceil((tope * 1.02) / paso) * paso || 1];
  }
  if (conCero) { max = acotar(max, 6, 60); min = acotar(min, -60, -6); }
  else min = Math.max(min, max - fondo); // el fondo (cortes de MP3, silencio) no debe aplastar la curva
  if (max - min < 12) { const c = (max + min) / 2; max = c + 6; min = c - 6; }
  const paso = max - min > 45 ? 10 : 5;
  return [Math.floor(min / paso) * paso, Math.ceil((max + 1) / paso) * paso];
}

// Se rehace al cambiar opciones o audios, no con el zoom ni al reproducir: así el eje no salta.
function prepararBase() {
  const tipo = vistaActual(), ref = tipo === "f" ? referencia() : null, igualar = $("igualar").checked && tipo !== "e";
  const o = opciones(), [desde, hasta] = rango();
  base = { tipo, ref, igualar, ajuste: new Map(), maximoRef: undefined, relativo: !!ref || igualar };
  const unidad = (base.unidad = unidadNivel(base.relativo));

  if (tipo === "b") prepararBode();
  else if (tipo === "f") {
    if (ref) base.maximoRef = Analisis.mayor(medir(ref, FRECUENCIAS, o, $("medicion").value === "instante" ? "maximo" : undefined));
    if (igualar)
      for (const a of listos()) {
        if (!ref) { base.ajuste.set(a, nivelTotal(a.analisis, o.canal)); continue; }
        // El ajuste sale siempre del promedio, para que no baile al mirar instantes.
        const m = curva(a.analisis, o), r = curva(ref.analisis, o), d = diferencia(m, r, false), e = diferencia(m, r, true);
        const i = d.findIndex((v) => v === v);
        base.ajuste.set(a, i < 0 ? 0 : d[i] - e[i]);
      }
    const visibles = FRECUENCIAS.filter((f) => f >= desde && f <= hasta), instante = $("medicion").value === "instante";
    const lim = ref && instante ? [-30, 30] : limites(curvasFrecuencia(visibles, o, instante ? "maximo" : undefined).map((s) => s.y));
    base.rangoY = rangoVertical(lim, unidad, 90, !!ref);
  } else if (tipo === "t") {
    base.series = listos().map((audio) => {
      // Con el rango completo se parte más abajo: la ventana corta reparte los 20 Hz hacia ambos lados.
      const { t, y } = nivelTiempo(audio.analisis, { ...o, desde: desde === F_MIN ? Analisis.BANDA_MIN : desde, hasta, promedio: +$("promedio").value });
      const medio = igualar ? 10 * Math.log10(y.reduce((s, v) => s + 10 ** (v / 10), 0) / y.length) : 0;
      return { audio, t, y: y.map((v) => unidad.de(v - medio)), db: y.map((v) => v - medio) };
    });
    base.rangoY = rangoVertical(limites(base.series.map((s) => s.db)), unidad, 70, false);
  } else {
    base.audio = listos().find((a) => String(a.id) === $("elegido").value);
    if (base.audio) {
      const R = base.audio.analisis.rapidos, porOctava = Analisis.RAPIDAS, p = Analisis.potenciaCanal(R, o.canal);
      const suma = Float64Array.from({ length: R.n }, (_, b) => {
        const f = Analisis.centroBanda(b, porOctava), lado = 2 ** (0.5 / porOctava);
        return 3.0103 + PONDERACIONES[o.ponderacion](f) - (o.escala === "blanco" ? 10 * Math.log10(f * (lado - 1 / lado)) : 0);
      });
      let max = -Infinity;
      for (let i = 0, j = 0; i < R.columnas; i++) for (let b = 0; b < R.n; b++, j++) {
        const v = p[j] > 1e-20 ? 10 * Math.log10(p[j]) + suma[b] : -200;
        if (v > max) max = v;
      }
      base.p = p; base.suma = suma;
      base.color = [Math.ceil(max / 5) * 5 - 80, Math.ceil(max / 5) * 5];
      base.imagen = null;
    }
  }
}

function armarVista() {
  if (base.tipo === "b") { armarBode(); return; }
  const { tipo, ref, igualar, unidad } = base, pond = $("ponderacion").value, suave = $("fraccion").selectedOptions[0].textContent;
  const ponderado = pond !== "Z" && !ref ? `, ponderación ${pond}` : "";
  const nombreRango = $("rango").value === "20-20000" ? "" : `, solo ${$("rango").selectedOptions[0].textContent.toLowerCase().replace("hz", "Hz").replace("khz", "kHz")}`;
  const cero = unidad.db ? (base.relativo ? "0 dB" : "0 dBFS") : base.relativo ? "1" : "100 %"; // valor de referencia del eje
  const sufijo = ponderado ? ` (${pond})` : "";
  vista = { tipo, unidad, conSigno: !!ref, ejeY: base.rangoY && crearEje("y", base.rangoY, (base.rangoY[1] - base.rangoY[0]) / 50) };
  if (tipo === "f") {
    const e = (vista.ejeX = ejeFrecuencia());
    vista.x = Float64Array.from({ length: PUNTOS }, (_, i) => deFraccion(e, i / (PUNTOS - 1)));
    vista.series = curvasFrecuencia(vista.x).map(({ audio, y }) => ({ audio, x: vista.x, y: unidad.db ? y : y.map(unidad.de) }));
    vista.titulo = ref ? `Respuesta en frecuencia respecto de ${ref.nombre}` : "Espectro del audio";
    const medicion = { promedio: "Promedio de todo el audio", maximo: "Máximo de cada banda", instante: `Instante ${reloj(posicion())}` }[$("medicion").value];
    const densidad = $("escala").value === "blanco" && !ref;
    vista.subtitulo = `${medicion}, suavizado ${suave}${ponderado}. ` +
      (ref ? (igualar ? `${cero} = mediana entre 200 Hz y 5 kHz.` : "Incluye la diferencia de volumen.")
        : igualar ? `${cero} = volumen total de cada audio.` : `${cero} = tono a escala completa.`);
    vista.nombreY = unidad.db ? (ref ? "dB" : igualar ? "dB relativos" : densidad ? "dBFS/Hz" : "dBFS") + sufijo
      : (base.relativo ? "veces" : "% de la escala completa") + (densidad ? ($("ejeN").value === "amplitud" ? " por √Hz" : " por Hz") : "") + sufijo;
  } else if (tipo === "t") {
    vista.ejeX = ejeTiempo();
    vista.series = base.series.map(({ audio, t, y }) => ({ audio, x: t, y }));
    vista.titulo = "Nivel en el tiempo";
    vista.subtitulo = `Nivel RMS promediado cada ${$("promedio").selectedOptions[0].textContent.replace(/ \(.*/, "")}${nombreRango}${ponderado}. ${cero} = ${igualar ? "nivel medio de cada audio" : "tono a escala completa"}.`;
    vista.nombreY = (unidad.db ? (igualar ? "dB relativos" : "dBFS") : igualar ? "veces" : "% de la escala completa") + sufijo;
  } else {
    vista.ejeX = ejeTiempo();
    vista.ejeY = ejeFrecuencia();
    vista.series = base.audio ? [{ audio: base.audio }] : [];
    vista.titulo = base.audio ? `Espectrograma de ${base.audio.nombre}` : "Espectrograma";
    vista.subtitulo = `Nivel de cada frecuencia a lo largo del tiempo, en bandas de 1/24 de octava${ponderado}.`;
    vista.nombreY = "Hz";
    vista.nombreColor = ($("escala").value === "blanco" ? "dBFS/Hz" : "dBFS") + sufijo;
  }
}

// ---------- Dibujo (el mismo para la pantalla y para la imagen exportada) ----------
function caja(w, h, arriba = 0) {
  if (vista?.tipo === "b") return cajaBode(w, h, arriba);
  return { x0: 52, x1: w - 16, y0: arriba + 22, y1: h - 40 };
}

function dibujar(c, w, h, arriba = 0, dpr = 1) {
  if (vista.tipo === "b") return dibujarBode(c, w, h, arriba);
  const k = caja(w, h, arriba), { ejeX, ejeY, tipo } = vista, ancho = k.x1 - k.x0, alto = k.y1 - k.y0;
  const X = (v) => k.x0 + aFraccion(ejeX, v) * ancho, Y = (v) => k.y1 - aFraccion(ejeY, v) * alto;
  const nitido = (v) => Math.round(v) + 0.5;
  const linea = (xa, ya, xb, yb, color) => {
    c.strokeStyle = color; c.lineWidth = 1; c.beginPath(); c.moveTo(xa, ya); c.lineTo(xb, yb); c.stroke();
  };
  const rejilla = tipo !== "e";
  if (tipo === "e" && base.audio) c.drawImage(imagenEspectrograma(Math.round(ancho * dpr), Math.round(alto * dpr)), k.x0, k.y0, ancho, alto);

  c.font = '12px system-ui, "Segoe UI", sans-serif';
  c.fillStyle = css("--tinta2");
  c.textAlign = "right"; c.textBaseline = "middle";
  let marcasY;
  if (tipo === "e") marcasY = marcasFrecuencia(ejeY, alto, 20);
  else {
    const paso = paso125(ejeY.ver[1] - ejeY.ver[0], Math.max(2, Math.min(alto / 24, 10)));
    marcasY = marcasLineales(ejeY.ver, paso).map((v) => [v, (vista.conSigno && vista.unidad.db && v > 0 ? "+" : "") + num(v, decimales(paso)).replace("-", "−")]);
  }
  const uno = vista.unidad.db ? 0 : 1;
  for (const [v, texto] of marcasY) {
    if (rejilla) linea(k.x0, nitido(Y(v)), k.x1, nitido(Y(v)), css(vista.conSigno && v === uno ? "--tinta2" : "--rejilla"));
    else linea(k.x0 - 4, nitido(Y(v)), k.x0, nitido(Y(v)), css("--eje"));
    c.fillText(texto, k.x0 - 8, Y(v));
  }
  c.textAlign = "left"; c.textBaseline = "alphabetic";
  c.fillText(vista.nombreY, 4, k.y0 - 11);

  c.textBaseline = "top";
  const marcasX = tipo === "f" ? marcasFrecuencia(ejeX, ancho, 40) : marcasTiempo(ejeX.ver, ancho);
  for (const [v, texto] of marcasX) {
    const x = X(v), m = c.measureText(texto).width / 2;
    if (rejilla) linea(nitido(x), k.y0, nitido(x), k.y1, css("--rejilla"));
    else linea(nitido(x), k.y1, nitido(x), k.y1 + 4, css("--eje"));
    c.textAlign = "center";
    c.fillText(texto, Math.min(x, w - m - 2), k.y1 + 7);
  }
  linea(k.x0, nitido(k.y1), k.x1, nitido(k.y1), css("--eje"));
  c.textAlign = "center";
  c.fillText(tipo === "f" ? "Frecuencia (Hz)" : "Tiempo (min:s)", (k.x0 + k.x1) / 2, k.y1 + 23);

  if (tipo === "e") { if (base.audio) leyendaColor(c, k); return k; }
  c.save();
  c.beginPath(); c.rect(k.x0, k.y0, ancho, alto); c.clip();
  c.lineWidth = 2; c.lineJoin = c.lineCap = "round";
  for (const { audio, x, y } of vista.series) {
    c.strokeStyle = css("--s" + audio.color);
    c.beginPath();
    let abierto = false;
    // Solo lo visible, más un punto a cada lado para que la línea llegue al borde.
    const i0 = Math.max(0, primero(x, ejeX.ver[0]) - 1), i1 = Math.min(x.length, primero(x, ejeX.ver[1]) + 2);
    for (let i = i0; i < i1; i++) {
      if (y[i] !== y[i]) { abierto = false; continue; }
      if (abierto) c.lineTo(X(x[i]), Y(y[i])); else c.moveTo(X(x[i]), Y(y[i]));
      abierto = true;
    }
    c.stroke();
  }
  c.restore();
  return k;
}

// Primer índice con x[i] >= v (x creciente).
function primero(x, v) {
  let a = 0, b = x.length;
  while (a < b) { const m = (a + b) >> 1; if (x[m] < v) a = m + 1; else b = m; }
  return a;
}

// ---------- Espectrograma ----------
// Un solo tono; lo más débil se funde con el fondo, en claro y en oscuro.
function paletaColor() {
  const oscuro = matchMedia("(prefers-color-scheme: dark)").matches;
  const tonos = oscuro
    ? ["#191919", "#0e3d7e", "#1b64be", "#338ced", "#84b9f3", "#cce3fd"]
    : ["#ffffff", "#cce3fd", "#84b9f3", "#338ced", "#1b64be", "#0e3d7e"];
  const rgb = tonos.map((t) => [1, 3, 5].map((i) => parseInt(t.slice(i, i + 2), 16)));
  return Array.from({ length: 256 }, (_, i) => {
    const x = (i / 255) * (rgb.length - 1), k = Math.min(Math.floor(x), rgb.length - 2);
    return rgb[k].map((v, j) => Math.round(v + (x - k) * (rgb[k + 1][j] - v)));
  });
}

const nivelColor = (columna, banda) => {
  const v = base.p[columna * base.audio.analisis.rapidos.n + banda];
  return v > 1e-20 ? 10 * Math.log10(v) + base.suma[banda] : -200;
};

function imagenEspectrograma(w, h) {
  const { ejeX, ejeY } = vista, clave = [w, h, ...ejeX.ver, ...ejeY.ver, $("ejeF").value, css("--superficie")].join();
  if (base.imagen?.clave === clave) return base.imagen.lienzo;
  const a = base.audio.analisis, R = a.rapidos, lienzo = document.createElement("canvas"), color = paletaColor();
  lienzo.width = w; lienzo.height = h;
  const c = lienzo.getContext("2d"), img = c.createImageData(w, h), [min, max] = base.color;
  const banda = Int32Array.from({ length: h }, (_, y) => {
    const f = deFraccion(ejeY, 1 - (y + 0.5) / h);
    return f >= a.fs / 2 ? -1 : acotar(Math.floor(Math.log2(f / Analisis.BANDA_MIN) * Analisis.RAPIDAS), 0, R.n - 1);
  });
  const col = (p) => (deFraccion(ejeX, p) - R.t0) / R.dt + 0.5;
  for (let x = 0; x < w; x++) {
    if (deFraccion(ejeX, x / w) >= a.duracion) break;
    // Si varias columnas caen en un píxel se muestra la más fuerte: un golpe breve no desaparece.
    const c0 = acotar(Math.floor(col(x / w)), 0, R.columnas - 1), c1 = acotar(Math.floor(col((x + 1) / w)), c0 + 1, R.columnas);
    let previa = -2, rgb;
    for (let y = 0; y < h; y++) {
      const b = banda[y];
      if (b < 0) continue;
      if (b !== previa) {
        let v = -200;
        for (let i = c0; i < c1; i++) v = Math.max(v, nivelColor(i, b));
        rgb = color[Math.round(acotar((v - min) / (max - min), 0, 1) * 255)];
        previa = b;
      }
      const j = (y * w + x) * 4;
      img.data[j] = rgb[0]; img.data[j + 1] = rgb[1]; img.data[j + 2] = rgb[2]; img.data[j + 3] = 255;
    }
  }
  c.putImageData(img, 0, 0);
  base.imagen = { clave, lienzo };
  return lienzo;
}

function leyendaColor(c, k) {
  const w = 140, x = k.x1 - w - 34, y = k.y0 - 17, color = paletaColor();
  const g = c.createLinearGradient(x, 0, x + w, 0);
  color.forEach((v, i) => i % 15 === 0 && g.addColorStop(i / 255, `rgb(${v})`));
  c.fillStyle = g; c.fillRect(x, y, w, 8);
  c.strokeStyle = css("--eje"); c.lineWidth = 1; c.strokeRect(x - 0.5, y - 0.5, w + 1, 9);
  c.fillStyle = css("--tinta2"); c.textBaseline = "middle";
  c.textAlign = "right"; c.fillText(`${vista.nombreColor}  ${String(base.color[0]).replace("-", "−")}`, x - 6, y + 4);
  c.textAlign = "left"; c.fillText(String(base.color[1]).replace("-", "−"), x + w + 6, y + 4);
}

// ---------- Pantalla ----------
function pintarGrafico() {
  const lienzo = $("grafico");
  if (!lienzo.clientWidth || !base) return;
  armarVista();
  $("titulo").textContent = vista.titulo;
  $("subtitulo").textContent = vista.subtitulo;
  const { c, w, h, dpr } = prepararLienzo(lienzo), k = dibujar(c, w, h, 0, dpr);
  moverCabezal();
  const globo = $("globo"), dentro = cursor && vista.series.length && cursor.x >= k.x0 - 4 && cursor.x <= k.x1 + 4;
  globo.hidden = !dentro;
  if (!dentro) return;

  const x = acotar(cursor.x, k.x0, k.x1), v = deFraccion(vista.ejeX, (x - k.x0) / (k.x1 - k.x0));
  c.strokeStyle = css("--tinta2"); c.lineWidth = 1;
  c.beginPath(); c.moveTo(Math.round(x) + 0.5, k.y0); c.lineTo(Math.round(x) + 0.5, (k.fase || k).y1); c.stroke();
  const contenido = [];
  if (vista.tipo === "b") contenido.push(...lecturaBode(c, k, x, v));
  else if (vista.tipo === "e") {
    const y = acotar(cursor.y, k.y0, k.y1), f = deFraccion(vista.ejeY, (k.y1 - y) / (k.y1 - k.y0)), a = base.audio.analisis, R = a.rapidos;
    c.beginPath(); c.moveTo(k.x0, Math.round(y) + 0.5); c.lineTo(k.x1, Math.round(y) + 0.5); c.stroke();
    const col = Math.round((v - R.t0) / R.dt), banda = Math.floor(Math.log2(f / Analisis.BANDA_MIN) * Analisis.RAPIDAS);
    const hay = v <= a.duracion && f < a.fs / 2;
    contenido.push(el("div", "f", `${reloj(v, 2)}, ${hz(f)}`), el("b", "", hay ? signo(nivelColor(acotar(col, 0, R.columnas - 1), acotar(banda, 0, R.n - 1))) + " dB" : "sin datos"));
  } else {
    const filas = vista.series.map((s) => {
      const i = acotar(primero(s.x, v), 0, s.x.length - 1), j = i > 0 && v - s.x[i - 1] < s.x[i] - v ? i - 1 : i;
      return { audio: s.audio, v: v > s.x.at(-1) + 0.1 ? NaN : s.y[j] };
    }).sort((a, b) => (b.v === b.v ? b.v : -1e9) - (a.v === a.v ? a.v : -1e9));
    const [y0, y1] = vista.ejeY.ver;
    for (const { audio, v: n } of filas) {
      if (!(n >= y0 && n <= y1)) continue;
      c.beginPath(); c.arc(x, k.y1 - aFraccion(vista.ejeY, n) * (k.y1 - k.y0), 5, 0, 7);
      c.fillStyle = css("--s" + audio.color); c.strokeStyle = css("--superficie"); c.lineWidth = 2;
      c.fill(); c.stroke();
    }
    contenido.push(el("div", "f", vista.tipo === "f" ? hz(v) : reloj(v, 2)), ...filas.map(({ audio, v: n }) => {
      const fila = el("div", "v"), trazo = el("i", "trazo");
      trazo.style.background = `var(--s${audio.color})`;
      fila.append(trazo, el("b", "", n === n ? vista.unidad.texto(n, vista.conSigno) : "sin datos"), el("span", "", audio.nombre));
      return fila;
    }));
  }
  globo.replaceChildren(...contenido);
  const ancho = globo.offsetWidth;
  globo.style.transform = `translate(${x + 14 + ancho > w ? Math.max(x - 14 - ancho, 0) : x + 14}px, ${k.y0 + 6}px)`;
}
const repintar = porCuadro(pintarGrafico);

// La línea del reproductor sobre las vistas de tiempo. Es un elemento aparte: moverla no redibuja nada.
function moverCabezal() {
  const cabezal = $("cabezal");
  if (!vista || !"te".includes(vista.tipo) || !vista.series.length) { cabezal.hidden = true; return; }
  const k = caja($("grafico").clientWidth, $("grafico").clientHeight), p = aFraccion(vista.ejeX, posicion());
  cabezal.hidden = p < 0 || p > 1;
  cabezal.style.cssText = `top:${k.y0}px;height:${k.y1 - k.y0}px;transform:translateX(${k.x0 + p * (k.x1 - k.x0) - 1}px)`;
}

// ---------- Puntero y teclado ----------
{
  const lienzo = $("grafico");
  const ejes = () => vista?.series.length && { x: vista.ejeX, y: vista.ejeY, caja: caja(lienzo.clientWidth, lienzo.clientHeight) };
  const verTodo = () => { zoom.y = zoom[vista.ejeX.clave] = null; if (vista.tipo === "e") zoom.f = null; };
  const cambio = () => { repintar(); if (vista.ejeX.clave === "t") repintarOndas(); };
  zoomConRueda(lienzo, ejes, cambio);
  botonesZoom($("zoomGrafico"), ejes, cambio, verTodo);

  let agarre = null; // arrastre en curso
  lienzo.onpointerdown = (ev) => {
    const e = ejes();
    if (!e || ev.button) return;
    lienzo.setPointerCapture(ev.pointerId);
    agarre = { x: ev.offsetX, y: ev.offsetY, verX: e.x.ver, verY: e.y.ver, movio: false };
  };
  lienzo.onpointermove = (ev) => {
    const e = ejes();
    cursor = { x: ev.offsetX, y: ev.offsetY };
    if (agarre && e) {
      const dx = ev.offsetX - agarre.x, dy = ev.offsetY - agarre.y;
      agarre.movio ||= Math.hypot(dx, dy) > 4;
      if (agarre.movio) {
        cursor = null;
        if (zoom[e.x.clave]) mover(e.x, -dx / (e.caja.x1 - e.caja.x0), agarre.verX);
        if (zoom[e.y.clave]) mover(e.y, dy / (e.caja.y1 - e.caja.y0), agarre.verY);
        cambio();
      }
    }
    repintar();
  };
  lienzo.onpointerup = (ev) => {
    const e = ejes();
    if (agarre && !agarre.movio && e && e.x.clave === "t") {
      const p = (ev.offsetX - e.caja.x0) / (e.caja.x1 - e.caja.x0);
      if (p >= 0 && p <= 1) irA(deFraccion(e.x, p));
    }
    agarre = null;
  };
  lienzo.onpointercancel = () => { agarre = null; };
  lienzo.onpointerleave = lienzo.onblur = () => { cursor = null; repintar(); };
  lienzo.ondblclick = () => { if (ejes()) { verTodo(); cambio(); } };
  lienzo.onkeydown = (ev) => {
    const e = ejes();
    if (!e) return;
    const d = { ArrowRight: [8, 0], ArrowLeft: [-8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[ev.key];
    if (d) {
      cursor = cursor ? { x: acotar(cursor.x + d[0], e.caja.x0, e.caja.x1), y: acotar(cursor.y + d[1], e.caja.y0, e.caja.y1) }
        : { x: (e.caja.x0 + e.caja.x1) / 2, y: (e.caja.y0 + e.caja.y1) / 2 };
    } else if (ev.key === "+" || ev.key === "-") {
      acercar(e.x, cursor ? acotar((cursor.x - e.caja.x0) / (e.caja.x1 - e.caja.x0), 0, 1) : 0.5, ev.key === "+" ? 0.6 : 1 / 0.6);
    } else if (ev.key === "0") verTodo();
    else return;
    ev.preventDefault();
    cambio();
  };
}
