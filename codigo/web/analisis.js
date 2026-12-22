// Motor de análisis: PCM -> densidad espectral -> curva por bandas de fracción de octava.
// Sin DOM: lo usan la interfaz y las pruebas (node pruebas.mjs).

(() => {
const F_MIN = 20, F_MAX = 20000, PUNTOS_POR_OCTAVA = 96;
const PISO = 1e-20; // -200 dB: evita log(0) en silencio digital

// Frecuencias del eje: espaciado logarítmico, de 20 Hz a 20 kHz.
const FRECUENCIAS = (() => {
  const n = Math.round(Math.log2(F_MAX / F_MIN) * PUNTOS_POR_OCTAVA);
  return Float64Array.from({ length: n + 1 }, (_, i) => F_MIN * Math.pow(F_MAX / F_MIN, i / n));
})();

// FFT compleja en el lugar, radix 4 (con una etapa radix 2 si hace falta). Los factores de cada
// etapa van contiguos en memoria: es lo que la hace rápida en tamaños grandes.
function crearFFT(n) {
  const bits = Math.log2(n), inv = new Uint32Array(n), etapas = [];
  for (let i = 0; i < n; i++) inv[i] = (inv[i >> 1] >> 1) | ((i & 1) << (bits - 1));
  for (let q = bits % 2 ? 2 : 1; q < n; q *= 4) {
    const w = new Float64Array(q * 6);
    for (let k = 0; k < q; k++)
      for (let m = 1; m <= 3; m++) {
        const g = (-2 * Math.PI * k * m) / (4 * q);
        w[k * 6 + (m - 1) * 2] = Math.cos(g);
        w[k * 6 + (m - 1) * 2 + 1] = Math.sin(g);
      }
    etapas.push([q, w]);
  }
  const etapa = (re, im, q, w) => {
    for (let ini = 0; ini < n; ini += 4 * q) {
      for (let k = 0, a = ini, t = 0; k < q; k++, a++, t += 6) {
        // En orden de bits invertidos, el segundo cuarto lleva w^2 y el tercero w^1.
        const b = a + q, c = b + q, d = c + q;
        const br = re[b] * w[t + 2] - im[b] * w[t + 3], bi = re[b] * w[t + 3] + im[b] * w[t + 2];
        const cr = re[c] * w[t] - im[c] * w[t + 1], ci = re[c] * w[t + 1] + im[c] * w[t];
        const dr = re[d] * w[t + 4] - im[d] * w[t + 5], di = re[d] * w[t + 5] + im[d] * w[t + 4];
        const s0r = re[a] + br, s0i = im[a] + bi, s1r = re[a] - br, s1i = im[a] - bi;
        const s2r = cr + dr, s2i = ci + di, s3r = cr - dr, s3i = ci - di;
        re[a] = s0r + s2r; im[a] = s0i + s2i;
        re[b] = s1r + s3i; im[b] = s1i - s3r;
        re[c] = s0r - s2r; im[c] = s0i - s2i;
        re[d] = s1r - s3i; im[d] = s1i + s3r;
      }
    }
  };
  return (re, im) => {
    for (let i = 0; i < n; i++) {
      const j = inv[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    if (bits % 2)
      for (let a = 0; a < n; a += 2) {
        const r = re[a + 1], s = im[a + 1];
        re[a + 1] = re[a] - r; im[a + 1] = im[a] - s;
        re[a] += r; im[a] += s;
      }
    for (const [q, w] of etapas) etapa(re, im, q, w);
  };
}

// Potencia por bin de un cuadro ya cargado en re/im (izquierdo en la parte real, derecho en la
// imaginaria: una sola FFT para ambos). escala deja la suma de bins = potencia media del cuadro.
function separar(re, im, N, escala, pIzq, pDer) {
  const medio = N / 2;
  for (let k = 0; k <= medio; k++) {
    const m = k ? N - k : 0, e = k === 0 || k === medio ? escala : 2 * escala;
    const ar = re[k] + re[m], ai = im[k] - im[m];
    pIzq[k] = (ar * ar + ai * ai) * e;
    if (pDer) {
      const br = im[k] + im[m], bi = re[m] - re[k];
      pDer[k] = (br * br + bi * bi) * e;
    }
  }
}

function crearCuadro(N) {
  const fft = crearFFT(N), re = new Float64Array(N), im = new Float64Array(N);
  const ventana = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const energia = ventana.reduce((s, v) => s + v * v, 0);
  const pIzq = new Float64Array(N / 2 + 1), pDer = new Float64Array(N / 2 + 1);
  // Analiza N muestras desde pos. Fuera del audio hay ceros; "cobertura" es la fracción de
  // energía de la ventana que cae dentro, para poder compensar los bordes.
  return (izq, der, pos) => {
    const largo = izq.length;
    if (pos >= 0 && pos + N <= largo) { // caso normal, sin bordes
      for (let i = 0; i < N; i++) re[i] = izq[pos + i] * ventana[i];
      if (der) for (let i = 0; i < N; i++) im[i] = der[pos + i] * ventana[i];
      else im.fill(0);
      fft(re, im);
      separar(re, im, N, 1 / (4 * energia * N), pIzq, der ? pDer : null);
      return { izq: pIzq, der: der ? pDer : null, cobertura: 1 };
    }
    let dentroE = 0;
    for (let i = 0; i < N; i++) {
      const j = pos + i, w = ventana[i], dentro = j >= 0 && j < largo;
      re[i] = dentro ? izq[j] * w : 0;
      im[i] = dentro && der ? der[j] * w : 0;
      if (dentro) dentroE += w * w;
    }
    fft(re, im);
    separar(re, im, N, 1 / (4 * energia * N), pIzq, der ? pDer : null);
    return { izq: pIzq, der: der ? pDer : null, cobertura: dentroE / energia };
  };
}

// Bandas logarítmicas fijas para guardar la evolución en el tiempo sin guardar cada bin.
const BANDA_MIN = F_MIN / Math.SQRT2, OCTAVAS = Math.log2(F_MAX / F_MIN) + 1;
function crearBandas(porOctava, fs, N) {
  const n = Math.ceil(OCTAVAS * porOctava), ancho = fs / N, medio = N / 2;
  const bin = new Int32Array(n + 1), frac = new Float64Array(n + 1), acum = new Float64Array(medio + 2);
  for (let b = 0; b <= n; b++) {
    const x = Math.min((BANDA_MIN * Math.pow(2, b / porOctava)) / ancho + 0.5, medio + 1);
    bin[b] = Math.min(Math.floor(x), medio);
    frac[b] = x - bin[b];
  }
  return {
    n,
    sumarEn(p, destino, desde) {
      for (let k = 0; k <= medio; k++) acum[k + 1] = acum[k] + p[k];
      let previo = acum[bin[0]] + frac[0] * p[bin[0]];
      for (let b = 0; b < n; b++) {
        const v = acum[bin[b + 1]] + frac[b + 1] * p[bin[b + 1]];
        destino[desde + b] += Math.max(v - previo, 0);
        previo = v;
      }
    },
  };
}
const centroBanda = (b, porOctava) => BANDA_MIN * Math.pow(2, (b + 0.5) / porOctava);

const potencia2 = (x) => Math.pow(2, Math.round(Math.log2(x)));
const LENTAS = 48, RAPIDAS = 24, MAX_COLUMNAS = 12000, BLOQUE_ONDA = 256;

// Recorre el audio con ventana Hann y 75 % de solape. Los bordes se rellenan con ceros para que
// toda muestra pese igual: así también son exactos los impulsos y los barridos cortos.
function recorrer(izq, der, N, alCuadro, alAvanzar) {
  const salto = N / 4, cuadro = crearCuadro(N), inicio = salto - N;
  const total = Math.ceil((izq.length - inicio) / salto);
  for (let m = 0; m < total; m++) {
    alCuadro(cuadro(izq, der, inicio + m * salto), m);
    if (alAvanzar && m % 64 === 0) alAvanzar(m / total);
  }
}

// El análisis son dos pasadas independientes, para poder correrlas en hilos paralelos (hilo.js).
// Pasada lenta, ventana de ~0,7 s:
//  izq, der   potencia media por bin (Welch): la curva promedio
//  lentos     cuadro a cuadro en 1/48 de octava: para los máximos
function pasadaLenta(izq, der, fs, alAvanzar) {
  const largo = izq.length;
  const N = potencia2(fs * 0.7), medio = N / 2, salto = N / 4;
  const pIzq = new Float64Array(medio + 1), pDer = der ? new Float64Array(medio + 1) : null;
  const bl = crearBandas(LENTAS, fs, N), nl = Math.ceil((largo + N - salto) / salto);
  const lentos = { n: bl.n, cuadros: nl, cobertura: new Float32Array(nl), izq: new Float32Array(nl * bl.n), der: der && new Float32Array(nl * bl.n) };
  recorrer(izq, der, N, (c, m) => {
    for (let k = 0; k <= medio; k++) pIzq[k] += c.izq[k];
    bl.sumarEn(c.izq, lentos.izq, m * bl.n);
    if (der) {
      for (let k = 0; k <= medio; k++) pDer[k] += c.der[k];
      bl.sumarEn(c.der, lentos.der, m * bl.n);
    }
    lentos.cobertura[m] = c.cobertura;
  }, alAvanzar);
  for (const p of [pIzq, pDer]) if (p) for (let k = 0; k <= medio; k++) p[k] *= salto / largo;
  return { N, izq: pIzq, der: pDer, lentos };
}

// Pasada rápida, ventana de ~85 ms:
//  rapidos    en 1/24 de octava: nivel en el tiempo, espectrograma y LUFS
//  onda       mínimo y máximo cada 256 muestras: dibujo de la forma de onda
function pasadaRapida(izq, der, fs, alAvanzar) {
  const largo = izq.length;
  const Nr = potencia2(fs * 0.085), sr = Nr / 4, br = crearBandas(RAPIDAS, fs, Nr);
  const cuadros = Math.ceil((largo + Nr - sr) / sr), junta = Math.max(2, Math.ceil(cuadros / MAX_COLUMNAS));
  const col = Math.ceil(cuadros / junta), cob = new Float64Array(col);
  const rapidos = {
    n: br.n, columnas: col, dt: (junta * sr) / fs, t0: (((junta - 1) / 2 - 1) * sr) / fs,
    izq: new Float32Array(col * br.n), der: der && new Float32Array(col * br.n),
  };
  recorrer(izq, der, Nr, (c, m) => {
    const i = Math.floor(m / junta);
    br.sumarEn(c.izq, rapidos.izq, i * br.n);
    if (der) br.sumarEn(c.der, rapidos.der, i * br.n);
    cob[i] += c.cobertura;
  }, alAvanzar);
  for (const p of [rapidos.izq, rapidos.der])
    if (p) for (let i = 0; i < col; i++) for (let b = 0; b < br.n; b++) p[i * br.n + b] /= Math.max(cob[i], 1e-6);

  let pico = 0, suma = 0;
  const bloques = Math.ceil(largo / BLOQUE_ONDA), min = new Float32Array(bloques), max = new Float32Array(bloques);
  for (const c of der ? [izq, der] : [izq]) {
    for (let i = 0; i < largo; i++) {
      const v = c[i], b = (i / BLOQUE_ONDA) | 0;
      if (v < min[b]) min[b] = v;
      if (v > max[b]) max[b] = v;
      suma += v * v;
    }
  }
  for (let b = 0; b < bloques; b++) pico = Math.max(pico, -min[b], max[b]);
  return {
    rapidos, onda: { min, max },
    pico: 20 * Math.log10(Math.max(pico, 1e-10)),
    rms: aDB(suma / (largo * (der ? 2 : 1))),
  };
}

// correr(pasada, izq, der, fs) permite repartir las pasadas en hilos; sin él, van una tras otra.
async function analizar([izq, der = null], fs, correr = (pasada, ...datos) => PASADAS[pasada](...datos)) {
  if (!izq.length) throw new Error("El audio está vacío");
  const [lenta, rapida] = await Promise.all([correr("lenta", izq, der, fs), correr("rapida", izq, der, fs)]);
  const a = { fs, duracion: izq.length / fs, ...lenta, ...rapida };
  a.lufs = sonoridad(a);
  return a;
}
const PASADAS = { lenta: pasadaLenta, rapida: pasadaRapida };

// Espectro de un instante (ventana de ~0,34 s centrada en t), con la forma que espera curva().
const cuadrosInstante = new Map();
function espectroEn(canales, fs, t) {
  const N = potencia2(fs * 0.34);
  if (!cuadrosInstante.has(N)) cuadrosInstante.set(N, crearCuadro(N));
  const c = cuadrosInstante.get(N)(canales[0], canales[1] || null, Math.round(t * fs) - N / 2);
  const k = c.cobertura > 1e-6 ? 1 / c.cobertura : 0;
  return { fs, N, izq: c.izq.map((v) => v * k), der: c.der && c.der.map((v) => v * k) };
}

// 0 dBFS = seno a escala completa (potencia 1/2).
const aDB = (potencia) => 10 * Math.log10(Math.max(potencia * 2, PISO));

function potenciaCanal(a, canal) {
  if (!a.der || canal === "izq") return a.izq;
  if (canal === "der") return a.der;
  return a.izq.map((v, k) => (v + a.der[k]) / 2);
}

// Integral de p hasta un índice fraccionario x.
function integral(p, desde = 0, n = p.length) {
  const acum = new Float64Array(n + 1);
  for (let k = 0; k < n; k++) acum[k + 1] = acum[k] + p[desde + k];
  return (x) => {
    const y = Math.min(Math.max(x, 0), n), k = Math.floor(y);
    return acum[k] + (k < n ? (y - k) * p[desde + k] : 0);
  };
}

// ---------- Ponderaciones, en dB ----------
const PONDERACIONES = {
  Z: () => 0,
  A: (f) => { // IEC 61672
    const g = f * f, r = (12194 ** 2 * g * g) / ((g + 20.6 ** 2) * Math.sqrt((g + 107.7 ** 2) * (g + 737.9 ** 2)) * (g + 12194 ** 2));
    return 20 * Math.log10(r) + 2;
  },
  C: (f) => { const g = f * f; return 20 * Math.log10((12194 ** 2 * g) / ((g + 20.6 ** 2) * (g + 12194 ** 2))) + 0.06; },
  K: (f) => { // ITU-R BS.1770: respuesta exacta de sus dos filtros a 48 kHz
    const w = (2 * Math.PI * Math.min(f, 23990)) / 48000;
    const mod = (x, y, z) => Math.hypot(x + y * Math.cos(w) + z * Math.cos(2 * w), y * Math.sin(w) + z * Math.sin(2 * w));
    return 20 * Math.log10(
      (mod(1.53512485958697, -2.69169618940638, 1.19839281085285) / mod(1, -1.69065929318241, 0.73248077421585)) *
      (mod(1, -2, 1) / mod(1, -1.99004745483398, 0.99007225036621)));
  },
};

// opciones: canal "ambos"|"izq"|"der"; fraccion n (banda de 1/n de octava);
// escala "rosa" (nivel por banda) | "blanco" (densidad por Hz); ponderacion Z|A|C|K.
// Devuelve dB por cada frecuencia, NaN donde el archivo no llega.
function curva(a, { canal = "ambos", fraccion = 6, escala = "rosa", ponderacion = "Z" } = {}, frecuencias = FRECUENCIAS) {
  const ancho = a.fs / a.N, nyquist = a.fs / 2;
  const hasta = integral(potenciaCanal(a, canal)); // el bin k ocupa de k-1/2 a k+1/2
  const lado = Math.pow(2, 1 / (2 * fraccion)), pond = PONDERACIONES[ponderacion];
  return Float64Array.from(frecuencias, (f) => {
    if (f >= nyquist) return NaN;
    const f1 = f / lado, f2 = Math.min(f * lado, nyquist);
    const banda = Math.max(hasta(f2 / ancho + 0.5) - hasta(f1 / ancho + 0.5), 0);
    return aDB(escala === "blanco" ? banda / (f2 - f1) : banda) + pond(f);
  });
}

// Lo mismo, pero con el momento más fuerte de cada banda en vez del promedio (detalle: 1/48).
function curvaMaxima(a, { canal = "ambos", fraccion = 6, escala = "rosa", ponderacion = "Z" } = {}, frecuencias = FRECUENCIAS) {
  const L = a.lentos, nyquist = a.fs / 2, p = potenciaCanal(L, canal), pond = PONDERACIONES[ponderacion];
  const medio = LENTAS / (2 * Math.min(fraccion, LENTAS)), lado = Math.pow(2, medio / LENTAS);
  const nf = frecuencias.length, mejor = new Float64Array(nf), acum = new Float64Array(L.n + 2);
  // Bordes de cada banda como índice entero y fracción, calculados una sola vez.
  const borde = (signo) => {
    const k = new Int32Array(nf), r = new Float64Array(nf);
    for (let i = 0; i < nf; i++) {
      const x = Math.min(Math.max(Math.log2(frecuencias[i] / BANDA_MIN) * LENTAS + signo * medio, 0), L.n);
      k[i] = Math.floor(x); r[i] = x - k[i];
    }
    return [k, r];
  };
  const [k1, r1] = borde(-1), [k2, r2] = borde(1);
  const minimo = 0.5 * L.cobertura.reduce((m, v) => Math.max(m, v), 0); // descarta cuadros casi vacíos del borde
  for (let c = 0; c < L.cuadros; c++) {
    if (L.cobertura[c] < minimo) continue;
    for (let b = 0, j = c * L.n; b < L.n; b++) acum[b + 1] = acum[b] + p[j + b];
    acum[L.n + 1] = acum[L.n];
    const k = 1 / L.cobertura[c];
    for (let i = 0; i < nf; i++) {
      const a1 = acum[k1[i]], a2 = acum[k2[i]];
      const v = (a2 + r2[i] * (acum[k2[i] + 1] - a2) - a1 - r1[i] * (acum[k1[i] + 1] - a1)) * k;
      if (v > mejor[i]) mejor[i] = v;
    }
  }
  return mejor.map((v, i) => {
    const f = frecuencias[i];
    if (f >= nyquist) return NaN;
    return aDB(escala === "blanco" ? v / (Math.min(f * lado, nyquist) - f / lado) : v) + pond(f);
  });
}

// Nivel total del audio entre 20 Hz y 20 kHz, en dB: lo que resta "igualar volumen".
function nivelTotal(a, canal = "ambos") {
  const hasta = integral(potenciaCanal(a, canal)), ancho = a.fs / a.N;
  return aDB(hasta(F_MAX / ancho + 0.5) - hasta(F_MIN / ancho + 0.5));
}

// ---------- En el tiempo ----------
// Potencia por columna sumando las bandas entre desde y hasta (Hz), ya ponderadas.
function potenciaTiempo(a, { canal = "ambos", ponderacion = "Z", desde = F_MIN, hasta = F_MAX } = {}) {
  const R = a.rapidos, x1 = Math.log2(desde / BANDA_MIN) * RAPIDAS, x2 = Math.log2(hasta / BANDA_MIN) * RAPIDAS;
  const peso = Float64Array.from({ length: R.n }, (_, b) =>
    Math.max(0, Math.min(b + 1, x2) - Math.max(b, x1)) * Math.pow(10, PONDERACIONES[ponderacion](centroBanda(b, RAPIDAS)) / 10));
  const kI = !R.der || canal === "izq" ? 1 : canal === "der" ? 0 : 0.5, kD = R.der ? 1 - kI : 0;
  const s = new Float64Array(R.columnas);
  for (let i = 0, j = 0; i < R.columnas; i++)
    for (let b = 0; b < R.n; b++, j++) if (peso[b]) s[i] += peso[b] * (kI * R.izq[j] + (kD ? kD * R.der[j] : 0));
  return s;
}

const tiempoColumna = (a, i) => a.rapidos.t0 + i * a.rapidos.dt;

// Nivel en dB a lo largo del audio, con media móvil de "promedio" segundos.
function nivelTiempo(a, opciones = {}) {
  const p = potenciaTiempo(a, opciones), R = a.rapidos, n = p.length;
  const acum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) acum[i + 1] = acum[i] + p[i];
  const medio = Math.max(1, Math.round((opciones.promedio || 0.125) / R.dt)) / 2, t = [], y = [];
  for (let i = 0; i < n; i++) {
    const ti = tiempoColumna(a, i);
    if (ti < 0 || ti > a.duracion) continue;
    const i1 = Math.max(0, Math.ceil(i + 0.5 - medio)), i2 = Math.min(n, Math.max(i1 + 1, Math.floor(i + 0.5 + medio)));
    t.push(ti); y.push(aDB((acum[i2] - acum[i1]) / (i2 - i1)));
  }
  return { t, y };
}

// Sonoridad integrada (LUFS) con las dos compuertas de BS.1770. Un mono cuenta como un canal.
function sonoridad(a) {
  const o = { ponderacion: "K", desde: BANDA_MIN, hasta: BANDA_MIN * Math.pow(2, OCTAVAS) };
  const p = potenciaTiempo(a, o), canales = a.der ? 2 : 1, R = a.rapidos;
  const n = Math.max(1, Math.round(0.4 / R.dt)), dB = (v) => -0.691 + 10 * Math.log10(Math.max(v, PISO));
  const dentro = [...p].filter((_, i) => tiempoColumna(a, i) >= 0 && tiempoColumna(a, i) <= a.duracion).map((v) => v * canales);
  const media = (x) => x.reduce((s, v) => s + v, 0) / x.length;
  let bloques = [];
  for (let i = 0; i + n <= dentro.length; i++) bloques.push(media(dentro.slice(i, i + n)));
  if (!bloques.length && dentro.length) bloques = [media(dentro)];
  bloques = bloques.filter((v) => dB(v) > -70);
  if (!bloques.length) return -Infinity;
  const umbral = dB(media(bloques)) - 10;
  return dB(media(bloques.filter((v) => dB(v) > umbral)));
}

const mayor = (y) => y.reduce((m, v) => (v > m ? v : m), -Infinity);

// Respuesta de un sistema: grabación menos original. Se omite donde el original no tiene
// energía (80 dB bajo su máximo), porque ahí el cociente sería ruido.
function diferencia(medida, referencia, igualar, frecuencias = FRECUENCIAS, maximo = mayor(referencia)) {
  const d = medida.map((v, i) => (referencia[i] > maximo - 80 ? v - referencia[i] : NaN));
  if (!igualar) return d;
  // 0 dB = mediana entre 200 Hz y 5 kHz; la mediana no se mueve por un pico o un hueco.
  let zona = [...d].filter((v, i) => v === v && frecuencias[i] >= 200 && frecuencias[i] <= 5000);
  if (!zona.length) zona = [...d].filter((v) => v === v);
  if (!zona.length) return d;
  zona.sort((x, y) => x - y);
  const centro = zona[zona.length >> 1];
  return d.map((v) => v - centro);
}

// HE-AAC declara la mitad de su frecuencia real; tomarla tal cual borraría los agudos.
const realAAC = (fs) => (fs <= 24000 ? fs * 2 : fs);

// Frecuencia de muestreo original leída del encabezado; null si no se reconoce.
// Hace falta porque el decodificador del sistema convierte todo a la frecuencia que se le pida.
function leerFrecuencia(buffer) {
  const b = new Uint8Array(buffer), v = new DataView(buffer);
  const texto = (i, n) => (i + n <= b.length ? String.fromCharCode(...b.subarray(i, i + n)) : "");
  try {
    if (texto(0, 4) === "RIFF" && texto(8, 4) === "WAVE") {
      for (let i = 12; i + 16 <= b.length; ) {
        if (texto(i, 4) === "fmt ") return v.getUint32(i + 12, true);
        const t = v.getUint32(i + 4, true);
        i += 8 + t + (t & 1);
      }
      return null;
    }
    if (texto(0, 4) === "OggS") {
      const cab = texto(0, Math.min(300, b.length));
      if (cab.includes("OpusHead")) return 48000;
      const j = cab.indexOf("\x01vorbis");
      return j >= 0 ? v.getUint32(j + 12, true) : null;
    }
    if (texto(4, 4) === "ftyp") {
      for (let i = 8; i + 32 < b.length; i++) // entrada 'mp4a' de la tabla stsd
        if (b[i] === 0x6d && b[i + 1] === 0x70 && b[i + 2] === 0x34 && b[i + 3] === 0x61) {
          const fs = v.getUint16(i + 28);
          if (fs >= 8000 && v.getUint16(i + 30) === 0) return realAAC(fs);
        }
      return null;
    }
    let i = 0;
    if (texto(0, 3) === "ID3") i = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]);
    if (texto(i, 4) === "fLaC") return (b[i + 18] << 12) | (b[i + 19] << 4) | (b[i + 20] >> 4);
    for (const fin = Math.min(b.length - 4, i + 65536); i < fin; i++) {
      if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) continue;
      const version = (b[i + 1] >> 3) & 3, capa = (b[i + 1] >> 1) & 3, idx = (b[i + 2] >> 2) & 3;
      if (capa === 0 && (b[i + 1] & 0xf0) === 0xf0) // AAC en ADTS
        return realAAC([96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000][(b[i + 2] >> 2) & 15]) || null;
      if (version === 1 || capa === 0 || idx === 3 || b[i + 2] >> 4 === 15) continue;
      return [44100, 48000, 32000][idx] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    }
  } catch { /* encabezado cortado: se trata como desconocido */ }
  return null;
}

// ---------- Escalas del eje de frecuencia ----------
// Cada una lleva Hz a una posición (y vuelta). Solo cambian cómo se reparte el eje.
const ESCALAS = {
  log: { de: Math.log2, a: (u) => Math.pow(2, u) },
  lineal: { de: (f) => f, a: (u) => u },
  mel: { de: (f) => 2595 * Math.log10(1 + f / 700), a: (u) => 700 * (Math.pow(10, u / 2595) - 1) },
  bark: { de: (f) => (26.81 * f) / (1960 + f) - 0.53, a: (u) => (1960 * (u + 0.53)) / (26.28 - u) }, // Traunmüller
  erb: { de: (f) => 21.4 * Math.log10(1 + 0.00437 * f), a: (u) => (Math.pow(10, u / 21.4) - 1) / 0.00437 },
};

globalThis.Analisis = {
  crearFFT, integral, sonoridad, PASADAS, mayor, potenciaCanal, centroBanda,
  ESCALAS, PONDERACIONES, RAPIDAS, BANDA_MIN, BLOQUE_ONDA, curvaMaxima, nivelTotal, nivelTiempo, espectroEn, tiempoColumna,
  FRECUENCIAS, F_MIN, F_MAX, analizar, curva, diferencia, leerFrecuencia, aDB };
})();
