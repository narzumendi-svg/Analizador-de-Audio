// Estado y utilidades que comparten el gráfico, el reproductor y la aplicación.
const $ = (id) => document.getElementById(id);

let audios = [];       // { id, nombre, color (1..8), estado, buffer (AudioBuffer), analisis, suena }
// Tramo visible de cada eje; null = todo. "t" lo comparten el gráfico y las ondas.
const zoom = { f: null, t: null, y: null, onda: 1 };

const listos = () => audios.filter((a) => a.analisis);
const canalesDe = (a) => Array.from({ length: Math.min(a.buffer.numberOfChannels, 2) }, (_, c) => a.buffer.getChannelData(c));
const duracionTotal = () => listos().reduce((m, a) => Math.max(m, a.analisis.duracion), 0);
const referencia = () => listos().find((a) => String(a.id) === $("referencia").value);
// El audio que hace de original en la vista actual, si hay uno.
const referenciaVisible = () => ({ f: referencia, b: originalBode })[vistaActual()]?.();
const vistaActual = () => document.querySelector("[name=vista]:checked").value;

const num = (v, d = 1) => v.toLocaleString("es-CL", { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: false });
const hz = (f) => (f >= 1000 ? num(f / 1000, f >= 10000 ? 1 : 2) + " kHz" : num(f, f < 100 ? 1 : 0) + " Hz");
const signo = (v, conSigno) => (v < -190 ? "−∞" : (conSigno && v > 0.05 ? "+" : "") + num(v).replace("-", "−"));
// 75,3 s -> "1:15,3"
function reloj(s, d = 1) {
  const k = 10 ** d, total = Math.round(s * k), m = Math.floor(total / (60 * k)), r = (total - m * 60 * k) / k;
  return `${m}:${num(r, d).padStart(d ? 3 + d : 2, "0")}`;
}
const css = (nombre) => getComputedStyle(document.documentElement).getPropertyValue(nombre).trim();
const el = (tipo, clase, texto) => {
  const e = document.createElement(tipo);
  if (clase) e.className = clase;
  if (texto !== undefined) e.textContent = texto;
  return e;
};
const acotar = (v, a, b) => Math.min(Math.max(v, a), b);

// Junta varios pedidos de redibujo en uno por cuadro de pantalla.
function porCuadro(f) {
  let pedido = 0;
  return () => { pedido ||= requestAnimationFrame(() => { pedido = 0; f(); }); };
}

function prepararLienzo(lienzo) {
  const w = lienzo.clientWidth, h = lienzo.clientHeight, dpr = devicePixelRatio || 1;
  lienzo.width = Math.round(w * dpr); lienzo.height = Math.round(h * dpr);
  const c = lienzo.getContext("2d");
  c.scale(dpr, dpr);
  return { c, w, h, dpr };
}

// ---------- Ejes ----------
// Un eje: clave en "zoom", escala (de/a), base = todo lo que se puede ver, ver = lo visible.
const LINEAL = Analisis.ESCALAS.lineal;
const crearEje = (clave, base, minimo, escala = LINEAL) => ({ clave, base, minimo, ...escala, ver: zoom[clave] || base });
const ejeTiempo = () => crearEje("t", [0, duracionTotal() || 1], 0.02);

// Posición de un valor en el eje, 0 a 1 dentro de lo visible, y su inversa.
const aFraccion = (e, v) => (e.de(v) - e.de(e.ver[0])) / (e.de(e.ver[1]) - e.de(e.ver[0]));
const deFraccion = (e, p) => e.a(e.de(e.ver[0]) + p * (e.de(e.ver[1]) - e.de(e.ver[0])));

function fijarTramo(e, u0, ancho) {
  const b0 = e.de(e.base[0]), b1 = e.de(e.base[1]);
  if (ancho >= (b1 - b0) * 0.999) { zoom[e.clave] = null; return; }
  u0 = acotar(u0, b0, b1 - ancho);
  zoom[e.clave] = [e.a(u0), e.a(u0 + ancho)];
}
// Acerca (factor < 1) o aleja dejando quieto el punto p (0 a 1).
function acercar(e, p, factor) {
  const u0 = e.de(e.ver[0]), ancho = e.de(e.ver[1]) - u0;
  const nuevo = Math.max(ancho * factor, e.minimo);
  fijarTramo(e, u0 + p * (ancho - nuevo), nuevo);
}
function mover(e, delta, desde = e.ver) {
  const u0 = e.de(desde[0]), ancho = e.de(desde[1]) - u0;
  fijarTramo(e, u0 + delta * ancho, ancho);
}

// ---------- Marcas de los ejes ----------
function paso125(ancho, cuantas) {
  const p = ancho / cuantas, d = 10 ** Math.floor(Math.log10(p)), r = p / d;
  return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 5 ? 5 : 10) * d;
}
function marcasLineales([a, b], paso) {
  const r = [];
  for (let i = Math.ceil(a / paso - 1e-9); i * paso <= b + paso * 1e-9; i++) r.push(+(i * paso).toPrecision(12));
  return r;
}
const decimales = (paso) => Math.max(0, -Math.floor(Math.log10(paso) + 1e-9));

function marcasTiempo(ver, pixeles) {
  const ancho = ver[1] - ver[0], cuantas = Math.max(2, pixeles / 90);
  const paso = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600].find((p) => ancho / p <= cuantas && ancho / cuantas > 0.5) || paso125(ancho, cuantas);
  return marcasLineales(ver, paso).map((v) => [v, reloj(v, decimales(paso))]);
}

// En escalas no lineales: 1-2-5 primero y luego las intermedias que quepan sin tocarse.
function marcasFrecuencia(e, pixeles, separacion) {
  const [a, b] = e.ver;
  let candidatas = [];
  if (e.de !== LINEAL.de)
    for (const serie of [[1], [2, 5], [3, 7], [4, 6, 8, 1.5]]) for (const d of [10, 100, 1000, 10000]) for (const m of serie) candidatas.push(m * d);
  candidatas = candidatas.filter((f) => f >= a * 0.9999 && f <= b * 1.0001);
  if (candidatas.length < 4) candidatas = marcasLineales(e.ver, paso125(b - a, pixeles / (separacion * 1.6)));
  const puestas = [];
  for (const f of candidatas) {
    const x = aFraccion(e, f) * pixeles;
    if (puestas.every(([, y]) => Math.abs(y - x) >= separacion)) puestas.push([f, x]);
  }
  return puestas.map(([f]) => [f, f >= 1000 ? String(+(f / 1000).toFixed(3)).replace(".", ",") + "k" : String(+f.toFixed(2)).replace(".", ",")]);
}

// Rueda, arrastre y botones, iguales para el gráfico y las ondas.
// ejes() devuelve { x, y, caja: {x0,x1,y0,y1} }; vertical(p, factor) reemplaza el zoom de y si no es un eje.
function zoomConRueda(lienzo, ejes, alCambiar, vertical) {
  lienzo.addEventListener("wheel", (ev) => {
    const e = ejes();
    if (!e) return;
    ev.preventDefault();
    const delta = ev.deltaY || ev.deltaX, factor = Math.exp(acotar(delta, -240, 240) * 0.002);
    const px = acotar((ev.offsetX - e.caja.x0) / (e.caja.x1 - e.caja.x0), 0, 1);
    const py = acotar((e.caja.y1 - ev.offsetY) / (e.caja.y1 - e.caja.y0), 0, 1);
    if (ev.shiftKey || Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) mover(e.x, delta / 800);
    else if (ev.ctrlKey) { if (vertical) vertical(factor); else acercar(e.y, py, factor); }
    else acercar(e.x, px, factor);
    alCambiar();
  }, { passive: false });
}
function botonesZoom(grupo, ejes, alCambiar, verTodo, vertical) {
  grupo.onclick = (ev) => {
    const z = ev.target.dataset.z, e = ejes();
    if (!z || !e) return;
    const factor = z.endsWith("+") ? 0.6 : 1 / 0.6;
    if (z === "todo") verTodo();
    else if (z[0] === "v") { if (vertical) vertical(factor); else acercar(e.y, 0.5, factor); }
    else {
      // El tiempo se acerca hacia donde está el reproductor, si se ve.
      const p = e.x.clave === "t" ? aFraccion(e.x, posicion()) : 0.5;
      acercar(e.x, p >= 0 && p <= 1 ? p : 0.5, factor);
    }
    alCambiar();
  };
}
