// Parecido entre dos audios y ecualización de uno para que suene como el otro.
// Sin DOM; corre en un hilo (hilo.js) y en las pruebas.
(() => {
const { crearFFT, curva, FRECUENCIAS } = Analisis;
const mediana = (v) => { const o = [...v].sort((a, b) => a - b); return o.length ? o[o.length >> 1] : NaN; };

// ---------- Parecido ----------
// Se compara la forma de las dos curvas (en 1/3 de octava, de 40 Hz a 16 kHz), sin importar el volumen.
// Cada zona vale 100 si difiere 1 dB o menos, que casi no se oye, y baja en línea recta hasta 0 a los
// 10 dB. El parecido es el promedio, con cada octava pesando lo mismo.
const PARECIDO = { desde: 40, hasta: 16000, perfecto: 1, nulo: 10, fondo: 50 };
const ZONAS = Float64Array.from({ length: 105 }, (_, i) => PARECIDO.desde * 2 ** (i / 12)).filter((f) => f <= PARECIDO.hasta);

function parecido(modelo, a, canal = "ambos") {
  const o = { canal, fraccion: 3 }, m = curva(modelo, o, ZONAS), y = curva(a, o, ZONAS);
  const maxM = Analisis.mayor(m), maxY = Analisis.mayor(y);
  // Fuera quedan las zonas donde ninguno tiene sonido: comparar ruido de fondo no dice nada.
  const usa = [...ZONAS.keys()].filter((i) => m[i] === m[i] && y[i] === y[i] && (m[i] > maxM - PARECIDO.fondo || y[i] > maxY - PARECIDO.fondo));
  if (!usa.length || maxM < -150 || maxY < -150) return { porcentaje: 0, medio: NaN, peor: null };
  const dif = usa.map((i) => y[i] - m[i]), centro = mediana(dif);
  let puntos = 0, medio = 0, peor = 0;
  dif.forEach((d, j) => {
    const e = Math.abs(d - centro);
    puntos += Math.min(1, Math.max(0, (PARECIDO.nulo - e) / (PARECIDO.nulo - PARECIDO.perfecto)));
    medio += e;
    if (e > Math.abs(dif[peor] - centro)) peor = j;
  });
  return { porcentaje: (100 * puntos) / usa.length, medio: medio / usa.length, peor: { f: ZONAS[usa[peor]], db: dif[peor] - centro } };
}

// ---------- Ecualización ----------
const EQ = { realce: 18, corte: 24, desde: 40, hasta: 18000, suavidad: 1 / 6 };

// Ganancia en dB para cada frecuencia de FRECUENCIAS: la diferencia entre ambas curvas, suavizada.
// Sin suavizar, la medida sube unos puntos pero el filtro persigue las notas que se tocaron en cada
// audio (saltos de 12 dB entre bandas vecinas) y suena artificial.
function disenarEQ(modelo, a, canal = "ambos") {
  const tope = Math.min(EQ.hasta, modelo.fs * 0.45, a.fs * 0.45), o = { canal, fraccion: 3 };
  const meta = curva(modelo, o), actual = curva(a, o), g = new Float64Array(FRECUENCIAS.length);
  const util = [...FRECUENCIAS.keys()].filter((i) => FRECUENCIAS[i] >= EQ.desde && FRECUENCIAS[i] <= tope);
  const falta = util.map((i) => meta[i] - actual[i]), centro = mediana(falta);
  const s = EQ.suavidad / Math.log2(FRECUENCIAS[1] / FRECUENCIAS[0]), radio = Math.ceil(3 * s);
  util.forEach((i, j) => {
    let suma = 0, peso = 0;
    for (let m = Math.max(0, j - radio); m <= Math.min(util.length - 1, j + radio); m++) {
      const w = Math.exp(-0.5 * ((m - j) / s) ** 2);
      suma += w * falta[m]; peso += w;
    }
    g[i] = Math.min(EQ.realce, Math.max(-EQ.corte, suma / peso - centro));
  });
  const a0 = util[0], a1 = util[util.length - 1]; // fuera del rango útil se mantiene el valor del borde...
  for (let i = 0; i < a0; i++) g[i] = Math.min(g[a0], 0); // ...pero bajo 40 Hz nunca se realza: ahí hay zumbido
  for (let i = a1 + 1; i < g.length; i++) g[i] = g[a1];
  return g;
}

// Valor de g (definida sobre FRECUENCIAS, logarítmica) en una frecuencia cualquiera.
function interpolar(g, f) {
  const n = g.length - 1, x = Math.min(Math.max((Math.log(Math.max(f, 1e-9) / FRECUENCIAS[0]) / Math.log(FRECUENCIAS[n] / FRECUENCIAS[0])) * n, 0), n);
  const i = Math.min(Math.floor(x), n - 1);
  return g[i] + (x - i) * (g[i + 1] - g[i]);
}

// Filtro FIR de fase mínima: como un ecualizador analógico, no agrega ecos antes de cada ataque.
function filtroMinimo(g, fs) {
  const largo = 2 ** Math.round(Math.log2(fs * 0.2)), M = largo * 8, re = new Float64Array(M), im = new Float64Array(M), fft = crearFFT(M);
  for (let k = 0; k <= M / 2; k++) { re[k] = (interpolar(g, (k * fs) / M) * Math.LN10) / 20; if (k && k < M / 2) re[M - k] = re[k]; }
  fft(re, im);
  for (let q = 0; q < M; q++) { re[q] = (q === 0 || q === M / 2 ? re[q] : q < M / 2 ? 2 * re[q] : 0) / M; im[q] = 0; }
  fft(re, im);
  for (let k = 0; k < M; k++) { const e = Math.exp(re[k]); re[k] = e * Math.cos(im[k]); im[k] = -e * Math.sin(im[k]); }
  fft(re, im);
  return Float64Array.from({ length: largo }, (_, i) => (re[i] / M) * (i < largo / 2 ? 1 : 0.5 + 0.5 * Math.cos((2 * Math.PI * (i - largo / 2)) / largo)));
}

// Convolución por bloques. Izquierdo y derecho viajan juntos como parte real e imaginaria.
function filtrar(canales, h, alAvanzar) {
  const [x, y] = canales, largo = x.length, N = h.length * 4, bloque = N - h.length + 1, fft = crearFFT(N);
  const hr = new Float64Array(N), hi = new Float64Array(N), re = new Float64Array(N), im = new Float64Array(N);
  hr.set(h); fft(hr, hi);
  const sal = canales.map(() => new Float32Array(largo));
  for (let pos = 0, v = 0; pos < largo; pos += bloque, v++) {
    re.fill(0); im.fill(0);
    re.set(x.subarray(pos, pos + bloque)); if (y) im.set(y.subarray(pos, pos + bloque));
    fft(re, im);
    for (let k = 0; k < N; k++) { const r = re[k] * hr[k] - im[k] * hi[k], i = re[k] * hi[k] + im[k] * hr[k]; re[k] = r; im[k] = -i; }
    fft(re, im); // con la entrada conjugada, la FFT hace de inversa
    for (let i = 0; i < N && pos + i < largo; i++) { sal[0][pos + i] += re[i] / N; if (y) sal[1][pos + i] -= im[i] / N; }
    if (alAvanzar && v % 16 === 0) alAvanzar(pos / largo);
  }
  return sal;
}

// Ecualiza y deja el volumen (LUFS) del modelo, sin que ningún pico pase de -1 dBFS.
function ecualizar(canales, fs, g, lufsMeta, alAvanzar) {
  const sal = filtrar(canales.slice(0, 2), filtroMinimo(g, fs), alAvanzar);
  let pico = 0;
  for (const c of sal) for (let i = 0; i < c.length; i++) pico = Math.max(pico, Math.abs(c[i]));
  const r = Analisis.PASADAS.rapida(sal[0], sal[1] || null, fs), lufs = Analisis.sonoridad({ ...r, der: sal[1] || null, duracion: sal[0].length / fs });
  const deseado = Number.isFinite(lufs) && Number.isFinite(lufsMeta) ? lufsMeta - lufs : 0, tope = -1 - 20 * Math.log10(Math.max(pico, 1e-9));
  const volumen = Math.min(deseado, tope), k = 10 ** (volumen / 20);
  for (const c of sal) for (let i = 0; i < c.length; i++) c[i] *= k;
  return { canales: sal, volumen, falto: deseado - volumen };
}

// WAV de 24 bits. Devuelve partes para un Blob.
function wav(canales, fs) {
  const n = canales.length, datos = canales[0].length * n * 3, cab = new DataView(new ArrayBuffer(44));
  const texto = (i, t) => [...t].forEach((c, j) => cab.setUint8(i + j, c.charCodeAt(0)));
  texto(0, "RIFF"); cab.setUint32(4, 36 + datos + (datos & 1), true); texto(8, "WAVEfmt "); cab.setUint32(16, 16, true); cab.setUint16(20, 1, true);
  cab.setUint16(22, n, true); cab.setUint32(24, fs, true); cab.setUint32(28, fs * n * 3, true); cab.setUint16(32, n * 3, true); cab.setUint16(34, 24, true);
  texto(36, "data"); cab.setUint32(40, datos, true);
  const b = new Uint8Array(datos + (datos & 1));
  for (let i = 0, j = 0; i < canales[0].length; i++)
    for (let c = 0; c < n; c++, j += 3) {
      const v = Math.round(Math.min(1, Math.max(-1, canales[c][i])) * 8388607);
      b[j] = v; b[j + 1] = v >> 8; b[j + 2] = v >> 16;
    }
  return [new Uint8Array(cab.buffer), b];
}

Object.assign(Analisis, { PARECIDO, parecido, disenarEQ, filtroMinimo, filtrar, ecualizar, wav, interpolar });
Analisis.PASADAS.ecualizar = ecualizar;
})();
