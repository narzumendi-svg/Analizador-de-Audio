// Bajo el gráfico de frecuencia: porcentaje de parecido con el audio modelo, aprobación y ecualización.
let ecualizando = null; // { audio, avance } mientras corre un filtro

function pintarComparacion() {
  const zona = $("comparacion"), lista = listos(), modelo = referencia();
  zona.hidden = vistaActual() !== "f" || lista.length < 2;
  if (zona.hidden) return;
  $("umbralCampo").hidden = !modelo;
  $("tituloComparacion").textContent = modelo ? `Parecido con ${modelo.nombre}` : "Parecido entre audios";
  if (!modelo) {
    $("tablaComparacion").replaceChildren(el("p", "", "Elige el audio modelo en “Comparar contra” para ver qué porcentaje se le parecen los demás y poder ecualizarlos."));
    return;
  }
  const umbral = acotar(parseFloat($("umbral").value) || 0, 0, 100), canal = $("canal").value;
  const tabla = el("table"), thead = el("thead"), cabeza = el("tr"), cuerpo = el("tbody");
  cabeza.append(el("th", "", "Audio"), el("th", "n", "Parecido"), el("th", "", "Resultado"), el("th", "n", "Diferencia media"), el("th", "", "Donde más se aleja"), el("th"));
  for (const audio of lista.filter((a) => a !== modelo)) {
    const p = Analisis.parecido(modelo.analisis, audio.analisis, canal), aprobado = p.porcentaje >= umbral;
    const tr = el("tr"), nombre = el("td"), trazo = el("i", "trazo"), resultado = el("td", aprobado ? "aprobado" : "rechazado"), accion = el("td");
    trazo.style.background = `var(--s${audio.color})`;
    nombre.title = audio.nombre;
    nombre.append(trazo, audio.nombre);
    resultado.append(el("i", "", aprobado ? "✓" : "✕"), aprobado ? "Aprobado" : "No aprobado");
    const b = el("button", "", ecualizando?.audio === audio ? `Ecualizando ${Math.round(ecualizando.avance * 100)} %` : "Ecualizar como el modelo");
    b.disabled = !!ecualizando || !p.peor;
    if (ecualizando?.audio === audio) b.id = "avanceEQ";
    b.onclick = () => ecualizarComo(modelo, audio, canal);
    accion.append(b);
    // Se redondea hacia abajo: nunca muestra el umbral a un audio que no lo alcanzó.
    tr.append(nombre, el("td", "n porcentaje", `${num(Math.floor(p.porcentaje * 10) / 10)} %`), resultado,
      el("td", "n", p.peor ? `${num(p.medio)} dB` : "sin datos"),
      el("td", "", p.peor ? `${hz(p.peor.f)}: ${num(Math.abs(p.peor.db))} dB ${p.peor.db > 0 ? "de más" : "de menos"}` : ""), accion);
    cuerpo.append(tr);
  }
  thead.append(cabeza); tabla.append(thead, cuerpo);
  $("tablaComparacion").replaceChildren(tabla);
}

function nombreEcualizado(nombre) {
  const raiz = nombre.replace(/(\.(wav|mp3|mpeg|mpga|flac|ogg|oga|opus|m4a|aac|mp4|webm))+$/i, "") + " (ecualizado";
  let n = 1, r = raiz + ").wav";
  while (audios.some((a) => a.nombre === r)) r = `${raiz} ${++n}).wav`;
  return r;
}

async function ecualizarComo(modelo, audio, canal) {
  if (audios.length >= MAX_AUDIOS) { avisar(`Se pueden tener hasta ${MAX_AUDIOS} audios. Quita alguno para agregar el ecualizado.`); return; }
  avisar("");
  ecualizando = { audio, avance: 0 };
  pintarComparacion();
  try {
    const g = Analisis.disenarEQ(modelo.analisis, audio.analisis, canal), fs = audio.analisis.fs;
    const r = await enHilo("ecualizar", [canalesDe(audio), fs, g, modelo.analisis.lufs], (p) => {
      ecualizando.avance = p;
      if ($("avanceEQ")) $("avanceEQ").textContent = `Ecualizando ${Math.round(p * 100)} %`;
    }, []);
    const buffer = new AudioBuffer({ length: r.canales[0].length, numberOfChannels: r.canales.length, sampleRate: fs });
    r.canales.forEach((c, i) => buffer.copyToChannel(c, i));
    const nuevo = nuevoAudio(nombreEcualizado(audio.nombre));
    nuevo.generado = true;
    nuevo.buffer = buffer;
    ecualizando = null;
    refrescar();
    await analizarAudio(nuevo);
  } catch (e) {
    console.error(e);
    avisar(`No se pudo ecualizar "${audio.nombre}". Puede que falte memoria: quita otros audios y prueba de nuevo.`);
  } finally {
    ecualizando = null;
    refrescar();
  }
}

const guardarWav = (audio) => guardar(audio.nombre, new Blob(Analisis.wav(canalesDe(audio), audio.analisis.fs), { type: "audio/wav" }));

$("umbral").oninput = pintarComparacion;
