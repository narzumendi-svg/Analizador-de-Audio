// Reproductor: todos los audios corren juntos y sincronizados; los no marcados van en silencio.
// Así se puede marcar y desmarcar mientras suena para comparar en el mismo punto.
const ALTO_PISTA = 36, ALTO_REGLA = 18;

const rep = {
  ctx: null, maestro: null,
  fuentes: new Map(),  // audio -> { fuente, ganancia }
  sonando: false,
  pos: 0,              // posición en segundos cuando no suena
  inicio: 0,           // momento de ctx en que la posición era 0
  reanudar: false,     // se está moviendo la barra y hay que seguir al soltarla
};

const marcados = () => listos().filter((a) => a.suena);
const finReproduccion = () => marcados().reduce((m, a) => Math.max(m, a.analisis.duracion), 0);

function posicion() {
  if (!rep.sonando) return rep.pos;
  // outputLatency: lo que tarda en salir por el parlante; con Bluetooth se nota.
  return Math.max(rep.pos, rep.ctx.currentTime - (rep.ctx.outputLatency || 0) - rep.inicio);
}

const nivelDe = (audio) => (audio.suena ? 1 / marcados().length : 0); // repartido: la suma nunca satura

function ajustarNiveles() {
  for (const [audio, { ganancia }] of rep.fuentes) ganancia.gain.setTargetAtTime(nivelDe(audio), rep.ctx.currentTime, 0.01);
}

function arrancarFuente(audio, cuando, pos) {
  if (pos >= audio.analisis.duracion) return;
  const fuente = rep.ctx.createBufferSource(), ganancia = rep.ctx.createGain();
  fuente.buffer = audio.buffer;
  ganancia.gain.value = nivelDe(audio);
  fuente.connect(ganancia).connect(rep.maestro);
  fuente.start(cuando, pos);
  rep.fuentes.set(audio, { fuente, ganancia });
}

function soltarFuente(audio) {
  const f = rep.fuentes.get(audio);
  if (!f) return;
  f.fuente.stop(); f.ganancia.disconnect();
  rep.fuentes.delete(audio);
}

async function reproducir() {
  if (!marcados().length || rep.sonando) return;
  if (!rep.ctx) {
    rep.ctx = new AudioContext();
    rep.maestro = rep.ctx.createGain();
    rep.maestro.connect(rep.ctx.destination);
    fijarVolumen();
  }
  await rep.ctx.resume();
  if (rep.sonando) return;
  if (rep.pos >= finReproduccion() - 0.02) rep.pos = 0;
  const cuando = rep.ctx.currentTime + 0.03;
  rep.inicio = cuando - rep.pos;
  for (const a of listos()) arrancarFuente(a, cuando, rep.pos);
  rep.sonando = true;
  pintarMandos();
  requestAnimationFrame(avanzar);
}

function pausar() {
  if (!rep.sonando) return;
  rep.pos = Math.min(posicion(), duracionTotal());
  rep.sonando = false;
  for (const a of [...rep.fuentes.keys()]) soltarFuente(a);
  pintarMandos();
  actualizarPosicion();
}

// Mueve la posición; si sonaba, sigue sonando desde ahí.
function irA(t) {
  const seguir = rep.sonando;
  pausar();
  rep.pos = acotar(t, 0, duracionTotal());
  actualizarPosicion();
  if (seguir) reproducir();
}
// Mientras se arrastra no suena; al soltar, continúa.
function arrastrarA(t) {
  rep.reanudar ||= rep.sonando;
  irAEnSilencio(t);
}
function irAEnSilencio(t) { pausar(); rep.pos = acotar(t, 0, duracionTotal()); actualizarPosicion(); }
function soltarArrastre() { if (rep.reanudar) { rep.reanudar = false; reproducir(); } }

function avanzar() {
  if (!rep.sonando) return;
  if (posicion() >= finReproduccion()) {
    const repetir = $("repetir").checked;
    pausar();
    rep.pos = 0;
    actualizarPosicion();
    if (repetir) reproducir();
    return;
  }
  // Con zoom, la vista sigue a la reproducción como dando vuelta la página.
  const e = ejeTiempo(), p = aFraccion(e, posicion());
  if (zoom.t && (p > 1 || p < 0)) { mover(e, p); repintarOndas(); if ("te".includes(vistaActual())) repintar(); }
  actualizarPosicion();
  requestAnimationFrame(avanzar);
}

function actualizarPosicion() {
  const t = posicion(), total = duracionTotal();
  $("barra").value = t;
  $("barra").setAttribute("aria-valuetext", reloj(t));
  $("reloj").textContent = `${reloj(t)} / ${reloj(total)}`;
  const p = aFraccion(ejeTiempo(), t), cabezal = $("cabezalOndas");
  cabezal.hidden = p < 0 || p > 1;
  cabezal.style.transform = `translateX(${p * $("ondas").clientWidth - 1}px)`;
  if (vistaActual() === "f" && $("medicion").value === "instante") repintar();
  moverCabezal();
}

function fijarVolumen() {
  if (rep.maestro) rep.maestro.gain.setTargetAtTime($("volumen").value ** 2, rep.ctx.currentTime, 0.01);
}

// ---------- Pantalla ----------
function pintarMandos() {
  $("tocar").textContent = rep.sonando ? "Pausar" : "Reproducir";
  $("tocar").disabled = !marcados().length;
}

function pintarReproductor() {
  const lista = listos();
  $("reproductor").hidden = !lista.length;
  if (!lista.length) return;
  $("barra").max = duracionTotal();
  $("nombres").replaceChildren(...lista.map((audio) => {
    const fila = el("label", "pista"), casilla = el("input"), trazo = el("i", "trazo");
    casilla.type = "checkbox"; casilla.checked = audio.suena;
    casilla.onchange = () => {
      audio.suena = casilla.checked;
      if (rep.sonando) { if (marcados().length) ajustarNiveles(); else pausar(); }
      pintarMandos(); repintarOndas();
    };
    trazo.style.background = audio === referenciaVisible() ? "var(--tinta2)" : `var(--s${audio.color})`;
    fila.title = audio.nombre;
    fila.append(casilla, trazo, el("span", "", audio.nombre));
    return fila;
  }));
  $("ondas").style.height = lista.length * ALTO_PISTA + ALTO_REGLA + "px";
  pintarMandos(); actualizarPosicion(); repintarOndas();
}

// Mínimo y máximo de la señal por píxel: bloques guardados de lejos, muestras reales de cerca.
function ondaVisible(audio, ver, w) {
  const a = audio.analisis, porPixel = ((ver[1] - ver[0]) * a.fs) / w, inicio = ver[0] * a.fs, r = [];
  const { min, max } = a.onda, bloque = Analisis.BLOQUE_ONDA, datos = porPixel < bloque ? canalesDe(audio) : null;
  for (let x = 0; x < w; x++) {
    const s0 = Math.floor(inicio + x * porPixel), s1 = Math.max(s0 + 1, Math.floor(inicio + (x + 1) * porPixel));
    if (s0 >= audio.buffer.length) break;
    let lo = Infinity, hi = -Infinity;
    if (datos) {
      for (const d of datos) for (let i = s0; i < s1 && i < d.length; i++) { if (d[i] < lo) lo = d[i]; if (d[i] > hi) hi = d[i]; }
    } else {
      const b1 = Math.min(min.length, Math.max(Math.floor(s0 / bloque) + 1, Math.ceil(s1 / bloque)));
      for (let b = Math.floor(s0 / bloque); b < b1; b++) { if (min[b] < lo) lo = min[b]; if (max[b] > hi) hi = max[b]; }
    }
    r.push(lo, hi);
  }
  return r;
}

const repintarOndas = porCuadro(() => {
  const lienzo = $("ondas");
  if (!lienzo.clientWidth) return;
  const { c, w, h } = prepararLienzo(lienzo), e = ejeTiempo(), lista = listos();
  c.font = '12px system-ui, "Segoe UI", sans-serif';
  c.textBaseline = "bottom"; c.textAlign = "center";
  for (const [v, texto] of marcasTiempo(e.ver, w)) {
    const x = aFraccion(e, v) * w, m = c.measureText(texto).width / 2;
    c.fillStyle = css("--rejilla"); c.fillRect(Math.round(x), 0, 1, h - ALTO_REGLA);
    c.fillStyle = css("--tinta2"); c.fillText(texto, acotar(x, m, w - m), h);
  }
  lista.forEach((audio, i) => {
    const arriba = i * ALTO_PISTA, medio = arriba + ALTO_PISTA / 2, alto = ALTO_PISTA / 2 - 3;
    c.save();
    c.beginPath(); c.rect(0, arriba + 2, w, ALTO_PISTA - 4); c.clip();
    c.fillStyle = audio.suena ? css("--s" + audio.color) : css("--eje");
    const onda = ondaVisible(audio, e.ver, Math.floor(w));
    let previo = null;
    for (let x = 0; x * 2 < onda.length; x++) {
      let lo = onda[x * 2], hi = onda[x * 2 + 1];
      if (previo) { lo = Math.min(lo, previo[1]); hi = Math.max(hi, previo[0]); } // une píxeles vecinos muy de cerca
      previo = [onda[x * 2], onda[x * 2 + 1]];
      const y0 = medio - hi * alto * zoom.onda, y1 = medio - lo * alto * zoom.onda;
      c.fillRect(x, y0, 1, Math.max(y1 - y0, 1));
    }
    c.restore();
  });
  actualizarPosicion();
});

// ---------- Eventos ----------
{
  const ondas = $("ondas");
  const ejes = () => listos().length && { x: ejeTiempo(), caja: { x0: 0, x1: ondas.clientWidth, y0: 0, y1: ondas.clientHeight } };
  const vertical = (factor) => { zoom.onda = acotar(zoom.onda / factor, 1, 200); };
  const verTodo = () => { zoom.t = null; zoom.onda = 1; };
  const cambio = () => { repintarOndas(); if ("te".includes(vistaActual())) repintar(); };
  zoomConRueda(ondas, ejes, cambio, vertical);
  botonesZoom($("zoomOndas"), ejes, cambio, verTodo, vertical);
  ondas.ondblclick = () => { verTodo(); cambio(); };

  const tiempoEn = (ev) => deFraccion(ejeTiempo(), acotar(ev.offsetX / ondas.clientWidth, 0, 1));
  ondas.onpointerdown = (ev) => { if (!ev.button) { ondas.setPointerCapture(ev.pointerId); arrastrarA(tiempoEn(ev)); } };
  ondas.onpointermove = (ev) => { if (ondas.hasPointerCapture(ev.pointerId)) arrastrarA(tiempoEn(ev)); };
  ondas.onlostpointercapture = soltarArrastre;

  $("barra").oninput = () => arrastrarA(+$("barra").value);
  $("barra").onchange = soltarArrastre;
  $("tocar").onclick = () => (rep.sonando ? pausar() : reproducir());
  $("inicio").onclick = () => irA(0);
  $("volumen").oninput = fijarVolumen;
  addEventListener("keydown", (ev) => {
    if (ev.code !== "Space" || ev.target.closest("button, select, summary, input:not([type=range])")) return;
    ev.preventDefault();
    if (listos().length) $("tocar").click();
  });
  new ResizeObserver(repintarOndas).observe($("marcoOndas"));
}
