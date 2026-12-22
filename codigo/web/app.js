// Carga de audios, lista, controles y exportación.
const MAX_AUDIOS = 8, EN_PARALELO = 2;
const TERCIOS = [20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600,
  2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000];
let siguienteId = 1;
let audioElegido = ""; // el que la persona eligió para el espectrograma; si no, el primero de la lista

function avisar(texto) {
  $("aviso").textContent = texto;
  $("aviso").hidden = !texto;
}

// ---------- Carga ----------
async function decodificar(datos) {
  const original = Analisis.leerFrecuencia(datos);
  for (const fs of new Set([original || 48000, 48000])) {
    let ctx;
    try { ctx = new OfflineAudioContext(1, 1, fs); } catch { continue; } // frecuencia fuera de lo admitido
    return ctx.decodeAudioData(datos);
  }
}

function enHilo(pasada, datos, alAvanzar, hilos) {
  return new Promise((ok, mal) => {
    const hilo = new Worker("hilo.js");
    hilos.push(hilo);
    hilo.onerror = (e) => { hilo.terminate(); mal(new Error(e.message)); };
    hilo.onmessage = ({ data }) => {
      if (data.listo) { hilo.terminate(); ok(data.listo); } else alAvanzar(data.avance);
    };
    hilo.postMessage({ pasada, datos });
  });
}

const espera = [];
let activos = 0;
function siguiente() {
  while (activos < EN_PARALELO && espera.length) {
    activos++;
    const [audio, archivo] = espera.shift();
    procesar(audio, archivo).finally(() => { activos--; siguiente(); });
  }
}

function nuevoAudio(nombre) {
  const usados = new Set(audios.map((a) => a.color));
  const color = [1, 2, 3, 4, 5, 6, 7, 8].find((c) => !usados.has(c));
  const audio = { id: siguienteId++, nombre, color, estado: "En espera", suena: !audios.some((a) => a.suena), hilos: [] };
  audios.push(audio);
  return audio;
}

function agregar(archivos) {
  avisar("");
  for (const archivo of archivos) {
    if (audios.length >= MAX_AUDIOS) {
      avisar(`Se pueden comparar hasta ${MAX_AUDIOS} audios. Quita alguno para agregar "${archivo.name}".`);
      break;
    }
    espera.push([nuevoAudio(archivo.name), archivo]);
  }
  refrescar();
  siguiente();
}

async function procesar(audio, archivo) {
  if (!audios.includes(audio)) return; // lo quitaron mientras esperaba
  try {
    audio.estado = "Leyendo";
    pintarLista();
    audio.buffer = await decodificar(await archivo.arrayBuffer());
    if (audios.includes(audio)) await analizarAudio(audio);
  } catch (e) {
    console.error(e);
    if (!audios.includes(audio)) return;
    quitar(audio);
    const previo = $("aviso").hidden ? "" : $("aviso").textContent + "\n";
    avisar(`${previo}No se pudo leer "${audio.nombre}". Puede estar dañado o en un formato no compatible; prueba con WAV, MP3, FLAC, OGG o M4A.`);
  }
}

// Analiza un audio que ya tiene su buffer y lo muestra.
async function analizarAudio(audio) {
  const avance = { lenta: 0, rapida: 0 };
  const analisis = await Analisis.analizar(canalesDe(audio), audio.buffer.sampleRate, (pasada, izq, der, fs) =>
    enHilo(pasada, [izq, der, fs], (p) => {
      avance[pasada] = p;
      audio.estado = `Analizando ${Math.round((avance.lenta + avance.rapida) * 50)} %`;
      const celda = document.querySelector(`[data-estado="${audio.id}"]`);
      if (celda) celda.textContent = audio.estado;
    }, audio.hilos));
  if (!audios.includes(audio)) return;
  audio.analisis = analisis;
  if (rep.sonando) arrancarFuente(audio, rep.ctx.currentTime, Math.max(rep.ctx.currentTime - rep.inicio, 0));
  refrescar();
}

function quitar(audio) {
  audio.hilos.forEach((h) => h.terminate());
  soltarFuente(audio);
  audios = audios.filter((a) => a !== audio);
  if (!audios.some((a) => a.suena) && audios.length) audios[0].suena = true;
  if (rep.sonando) { if (marcados().length) ajustarNiveles(); else pausar(); }
  rep.pos = Math.min(rep.pos, duracionTotal());
  zoom.t = null;
  refrescar();
}

// ---------- Lista y tabla ----------
function pintarLista() {
  $("lista").hidden = !audios.length;
  const ref = referenciaVisible();
  $("filas").replaceChildren(...audios.map((audio) => {
    const tr = el("tr"), nombre = el("td"), trazo = el("i", "trazo"), a = audio.analisis;
    trazo.style.background = audio === ref ? "var(--tinta2)" : `var(--s${audio.color})`;
    nombre.title = audio.nombre;
    nombre.append(trazo, audio.nombre);
    if (audio === ref) nombre.append(el("span", "marca", " (referencia)"));
    tr.append(nombre);
    if (a) {
      const canales = audio.buffer.numberOfChannels;
      tr.append(
        el("td", "n", a.duracion < 10 ? num(a.duracion, 2) + " s" : reloj(a.duracion, 0)),
        el("td", "n", num(a.fs / 1000, a.fs % 1000 ? (a.fs % 100 ? 3 : 1) : 0) + " kHz"),
        el("td", "", canales === 1 ? "Mono" : canales === 2 ? "Estéreo" : `${canales} (usa 2)`),
        el("td", "n", signo(a.pico) + " dBFS"), el("td", "n", signo(a.rms) + " dBFS"), el("td", "n", signo(a.lufs) + " LUFS"));
    } else {
      const td = el("td", "", audio.estado);
      td.colSpan = 6; td.dataset.estado = audio.id;
      tr.append(td);
    }
    const td = el("td"), b = el("button", "", "Quitar");
    b.setAttribute("aria-label", "Quitar " + audio.nombre);
    b.onclick = () => quitar(audio);
    if (audio.generado && a) {
      const g = el("button", "", "Guardar WAV");
      g.setAttribute("aria-label", "Guardar " + audio.nombre);
      g.onclick = () => guardarWav(audio);
      td.append(g, " ");
    }
    td.append(b); tr.append(td);
    return tr;
  }));
}

function pintarTercios() {
  $("detalle").hidden = vistaActual() !== "f";
  if (!$("detalle").open || $("detalle").hidden) return;
  const series = curvasFrecuencia(TERCIOS, { ...opciones(), fraccion: 3 }), tabla = el("table"), cabeza = el("tr"), cuerpo = el("tbody");
  cabeza.append(el("th", "n", "Hz"), ...series.map((s) => { const th = el("th", "n", s.audio.nombre); th.title = s.audio.nombre; return th; }));
  TERCIOS.forEach((f, i) => {
    const tr = el("tr");
    tr.append(el("td", "n", num(f, f % 1 ? 1 : 0)), ...series.map((s) =>
      el("td", "n", s.y[i] === s.y[i] ? base.unidad.texto(base.unidad.de(s.y[i]), !!base.ref) : "sin datos")));
    cuerpo.append(tr);
  });
  const thead = el("thead"); thead.append(cabeza); tabla.append(thead, cuerpo);
  $("tercios").replaceChildren(tabla);
}

function opcionesDeAudio(select, primera, elegido = select.value) {
  select.replaceChildren(...primera, ...listos().map((a) => new Option(a.nombre, a.id)));
  if ([...select.options].some((o) => o.value === elegido)) select.value = elegido;
}

function refrescar() {
  const tipo = vistaActual();
  opcionesDeAudio($("referencia"), [$("referencia").options[0]]);
  opcionesDeAudio($("elegido"), [], audioElegido);
  opcionesDeAudio($("refBode"), [...$("refBode").options].slice(0, 2));
  for (const e of document.querySelectorAll("[data-vistas]")) e.hidden = !e.dataset.vistas.includes(tipo);
  $("campoSensibilidad").hidden = tipo !== "b" || $("nivelBode").value !== "spl";
  $("zona").classList.toggle("alta", tipo === "b");
  $("zona").classList.toggle("llena", $("proporcion").value === "ventana");
  $("escala").disabled = $("ponderacion").disabled = tipo === "f" && !!referencia(); // en un cociente se cancelan
  prepararBase();
  pintarGrafico();
  const hay = vista.series.length > 0;
  $("png").disabled = $("csv").disabled = !hay;
  for (const b of $("zoomGrafico").querySelectorAll("button")) b.disabled = !hay;
  $("vacio").hidden = hay;
  $("vacio").firstElementChild.textContent = tipo === "b" && listos().length ? avisoBode()
    : tipo === "f" && referencia() ? "Agrega la grabación que quieres comparar"
    : audios.length ? "Analizando" : "Arrastra aquí uno o varios audios";
  $("vacio").lastElementChild.hidden = audios.length > 0;
  pintarDatosBode();
  pintarComparacion();
  pintarLista(); pintarTercios(); pintarReproductor();
}

// ---------- Exportar ----------
async function guardar(nombre, blob) {
  if (window.pywebview) {
    const api = pywebview.api, inicio = await api.guardar_abrir(nombre);
    if (inicio !== true) { avisar(inicio || ""); return; } // cancelado o con error
    // En partes: un WAV largo no cabe en un solo mensaje entre la página y el programa.
    let error = null;
    for (let i = 0; i < blob.size && !error; i += 6e6) {
      const url = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob.slice(i, i + 6e6)); });
      error = await api.guardar_parte(url.slice(url.indexOf(",") + 1));
    }
    avisar(error || (await api.guardar_cerrar()) || "");
  } else { // abierto en un navegador
    const a = el("a"); a.href = URL.createObjectURL(blob); a.download = nombre; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}
const nombreExportado = () => ({ f: "respuesta en frecuencia", b: "diagrama de bode", t: "nivel en el tiempo", e: "espectrograma" })[vista.tipo];

function imagen() {
  const w = 1200, dpr = 2, lienzo = document.createElement("canvas"), c = lienzo.getContext("2d");
  const fuente = (t) => (c.font = t + ' system-ui, "Segoe UI", sans-serif');
  const recortar = (t, max) => { let r = t; while (c.measureText(r).width > max) r = r.slice(0, -2).trimEnd() + "…"; return r; };
  // Leyenda en columnas; su alto depende de cuántos audios haya.
  const leyenda = vista.tipo === "e" ? [] : vista.series;
  const porFila = 3, anchoCol = (w - 60) / porFila, filas = Math.ceil(leyenda.length / porFila);
  const arriba = 72 + filas * 20, h = (vista.tipo === "b" ? 1240 : 600) + arriba;
  lienzo.width = w * dpr; lienzo.height = h * dpr;
  c.scale(dpr, dpr);
  c.fillStyle = css("--superficie"); c.fillRect(0, 0, w, h);
  c.fillStyle = css("--tinta"); fuente("600 18px"); c.fillText(recortar(vista.titulo, w - 40), 20, 32);
  c.fillStyle = css("--tinta2"); fuente("13px"); c.fillText(recortar(vista.subtitulo, w - 40), 20, 53);
  leyenda.forEach(({ audio }, i) => {
    const x = 20 + (i % porFila) * anchoCol, y = 78 + Math.floor(i / porFila) * 20;
    c.fillStyle = css("--s" + audio.color); c.fillRect(x, y - 6, 16, 3);
    c.fillStyle = css("--tinta"); c.fillText(recortar(audio.nombre, anchoCol - 40), x + 24, y);
  });
  dibujar(c, w, h - 8, arriba, dpr);
  return new Promise((ok) => lienzo.toBlob(ok, "image/png"));
}

// Exporta el tramo visible. Punto y coma y coma decimal: así lo abre bien Excel en español.
function csv() {
  const celda = (t) => '"' + (/^[=+\-@\t]/.test(t) ? "'" : "") + t.replaceAll('"', '""') + '"';
  const valor = (v) => (v === v && v !== undefined ? (base.unidad.db ? num(v, 2) : String(+v.toPrecision(6)).replace(".", ",")) : "");
  const filas = [], [x0, x1] = vista.ejeX.ver, conNombre = (s) => `${s.audio.nombre} (${vista.nombreY})`;
  if (vista.tipo === "f") {
    filas.push(["Frecuencia (Hz)", ...vista.series.map(conNombre)].map(celda));
    vista.x.forEach((f, i) => filas.push([num(f, 2), ...vista.series.map((s) => valor(s.y[i]))]));
  } else if (vista.tipo === "b") {
    filas.push(["Frecuencia (Hz)", ...vista.series.flatMap((s) => [conNombre(s), `${s.audio.nombre} (fase, grados)`, `${s.audio.nombre} (coherencia)`])].map(celda));
    vista.x.forEach((f, i) => filas.push([num(f, 2), ...vista.series.flatMap((s) => [s.y[i], s.fase[i], s.coherencia[i]].map((v) => (v === v ? num(v, 2) : "")))]));
  } else if (vista.tipo === "t") {
    // Los audios pueden tener distinto muestreo: se usa el paso más fino como base común.
    const guia = vista.series.reduce((m, s) => (s.x[1] - s.x[0] < m ? s.x[1] - s.x[0] : m), 1);
    filas.push(["Tiempo (s)", ...vista.series.map(conNombre)].map(celda));
    for (let t = x0; t <= x1; t += guia) filas.push([num(t, 3), ...vista.series.map((s) => {
      const i = primero(s.x, t), j = i > 0 && (i >= s.x.length || t - s.x[i - 1] < s.x[i] - t) ? i - 1 : i;
      return t > s.audio.analisis.duracion ? "" : valor(s.y[j]);
    })]);
  } else {
    const R = base.audio.analisis.rapidos, porTercio = Analisis.RAPIDAS / 3, [f0, f1] = vista.ejeY.ver;
    const bandas = TERCIOS.filter((f) => f >= f0 * 0.99 && f <= f1 * 1.01 && f < base.audio.analisis.fs / 2);
    filas.push(["Tiempo (s)", ...bandas.map((f) => `${num(f, f % 1 ? 1 : 0)} Hz (${vista.nombreColor})`)].map(celda));
    for (let i = 0; i < R.columnas; i++) {
      const t = Analisis.tiempoColumna(base.audio.analisis, i);
      if (t < x0 || t > x1) continue;
      filas.push([num(t, 3), ...bandas.map((f) => {
        const b0 = Math.round(Math.log2(f / Analisis.BANDA_MIN) * Analisis.RAPIDAS - porTercio / 2);
        let suma = 0, n = 0;
        for (let b = Math.max(b0, 0); b < Math.min(b0 + porTercio, R.n); b++, n++) suma += 10 ** (nivelColor(i, b) / 10);
        if ($("escala").value === "blanco") suma /= n; // densidad: se promedia, no se suma
        return num(10 * Math.log10(Math.max(suma, 1e-20)), 2);
      })]);
    }
  }
  return new Blob(["\ufeff" + filas.map((r) => r.join(";")).join("\r\n") + "\r\n"], { type: "text/csv" });
}

// ---------- Eventos ----------
$("abrir").onclick = () => $("archivos").click();
$("archivos").onchange = (ev) => { agregar([...ev.target.files]); ev.target.value = ""; };
$("png").onclick = async () => guardar(nombreExportado() + ".png", await imagen());
$("csv").onclick = () => guardar(nombreExportado() + ".csv", csv());
$("vistas").onchange = () => { zoom.y = null; cursor = null; refrescar(); };
// Al comparar conviene igualar el volumen; al dejar de comparar vuelve a como estaba.
let igualarAntes = null;
$("referencia").onchange = () => {
  zoom.y = null;
  if ($("referencia").value) $("refBode").value = $("referencia").value;
  if ($("referencia").value) { igualarAntes ??= $("igualar").checked; $("igualar").checked = true; }
  else if (igualarAntes !== null) { $("igualar").checked = igualarAntes; igualarAntes = null; }
  refrescar();
};
$("rango").onchange = () => { zoom.f = zoom.y = null; refrescar(); };
for (const id of ["ejeN", "igualar", "medicion"]) $(id).onchange = () => { zoom.y = null; refrescar(); };
for (const id of ["fraccion", "canal", "escala", "ejeF", "ponderacion", "promedio"]) $(id).onchange = refrescar;
$("elegido").onchange = () => { audioElegido = $("elegido").value; refrescar(); };
$("detalle").ontoggle = pintarTercios;

for (const id of ["refBode", "nivelBode", "sensibilidad", "faseBode", "ajusteBode", "proporcion"]) $(id).onchange = () => { zoom.y = null; refrescar(); };

let arrastres = 0;
const conArchivos = (ev) => ev.dataTransfer?.types.includes("Files");
addEventListener("dragenter", (ev) => { if (conArchivos(ev)) { arrastres++; $("zona").classList.add("encima"); } });
addEventListener("dragleave", (ev) => { if (conArchivos(ev) && --arrastres <= 0) { arrastres = 0; $("zona").classList.remove("encima"); } });
addEventListener("dragover", (ev) => ev.preventDefault());
addEventListener("drop", (ev) => {
  ev.preventDefault();
  arrastres = 0; $("zona").classList.remove("encima");
  agregar([...ev.dataTransfer.files]);
});
new ResizeObserver(repintar).observe($("marco"));
matchMedia("(prefers-color-scheme: dark)").onchange = () => { repintar(); repintarOndas(); };

// Audios soltados sobre el .exe o abiertos con "Abrir con".
addEventListener("pywebviewready", async () => {
  const nombres = await pywebview.api.iniciales();
  agregar(nombres.slice(0, MAX_AUDIOS + 1).map((name, i) => ({
    name,
    arrayBuffer: async () => (await fetch("data:application/octet-stream;base64," + (await pywebview.api.leer(i)))).arrayBuffer(),
  })));
});
refrescar();
