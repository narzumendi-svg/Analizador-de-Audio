// Función de transferencia entre un original y su grabación: magnitud, fase y coherencia.
// Sin DOM; corre en un hilo (hilo.js) y en las pruebas. Usa crearFFT e integral de analisis.js.
(() => {
const { crearFFT, integral } = Analisis;
const potenciaSobre = (n) => 2 ** Math.ceil(Math.log2(Math.max(n, 2)));
const mezclar = (canales) => (canales.length === 1 ? canales[0] : canales[0].map((v, i) => (v + canales[1][i]) / 2));

// Cambio de frecuencia de muestreo con un filtro sinc enventanado (Blackman, 64 coeficientes).
function remuestrear(x, de, a) {
  if (de === a) return x;
  const razon = de / a, corte = Math.min(1, a / de) * 0.97, medio = Math.ceil(32 / Math.min(1, a / de)), FASES = 512;
  const ancho = 2 * medio, tabla = new Float64Array((FASES + 1) * ancho);
  for (let p = 0; p <= FASES; p++)
    for (let k = 0; k < ancho; k++) {
      const t = k - medio + 1 - p / FASES, z = Math.PI * corte * t, w = (Math.PI * t) / medio;
      if (Math.abs(t) < medio) tabla[p * ancho + k] = corte * (t === 0 ? 1 : Math.sin(z) / z) * (0.42 + 0.5 * Math.cos(w) + 0.08 * Math.cos(2 * w));
    }
  const y = new Float32Array(Math.floor(x.length / razon));
  for (let i = 0; i < y.length; i++) {
    const pos = i * razon, base = Math.floor(pos), q = (pos - base) * FASES, p = Math.floor(q), r = q - p;
    let s = 0;
    for (let k = 0, j = base - medio + 1, a0 = p * ancho, a1 = a0 + ancho; k < ancho; k++, j++)
      if (j >= 0 && j < x.length) s += x[j] * (tabla[a0 + k] + r * (tabla[a1 + k] - tabla[a0 + k]));
    y[i] = s;
  }
  return y;
}

// Retardo grueso en muestras: el máximo de la respuesta al impulso estimada con los primeros 30 s.
function retardoGrueso(x, y, fs) {
  const lx = Math.min(x.length, 30 * fs), ly = Math.min(y.length, 30 * fs), n = potenciaSobre(lx + ly);
  const re = new Float64Array(n), im = new Float64Array(n);
  re.set(x.subarray(0, lx)); im.set(y.subarray(0, ly));
  const fft = crearFFT(n);
  fft(re, im);
  // x va en la parte real e y en la imaginaria; se separan y queda Y·X* / (|X|² + eps).
  const cr = new Float64Array(n), ci = new Float64Array(n), pot = new Float64Array(n / 2 + 1);
  let media = 0;
  for (let k = 0; k <= n / 2; k++) {
    const m = k ? n - k : 0;
    const xr = (re[k] + re[m]) / 2, xi = (im[k] - im[m]) / 2, yr = (im[k] + im[m]) / 2, yi = (re[m] - re[k]) / 2;
    cr[k] = yr * xr + yi * xi; ci[k] = yi * xr - yr * xi;
    pot[k] = xr * xr + xi * xi; media += pot[k];
  }
  const eps = (0.01 * media) / (n / 2) + 1e-30;
  for (let k = 0; k <= n / 2; k++) {
    cr[k] /= pot[k] + eps; ci[k] /= -(pot[k] + eps); // conjugado: la FFT hace de inversa
    if (k && k < n / 2) { cr[n - k] = cr[k]; ci[n - k] = -ci[k]; }
  }
  fft(cr, ci);
  let mejor = 0;
  for (let i = 1; i < n; i++) if (Math.abs(cr[i]) > Math.abs(cr[mejor])) mejor = i;
  return mejor > n / 2 ? mejor - n : mejor;
}

// Fase mínima (radianes) que corresponde a una magnitud, por el método del cepstro.
// Sobre el último dato confiable se prolonga la caída con la pendiente de su última octava: un
// parlante sigue cayendo más allá de lo que alcanza el archivo, y esa parte también atrasa la fase.
function faseMinima(hr, hi, fiable, N, tope) {
  const medio = N / 2, M = 8 * N, log = new Float64Array(M / 2 + 1);
  let valido = -1, ultimo = -1, racha = 0;
  for (let k = 1; k <= Math.min(medio, tope); k++) {
    if (fiable[k]) {
      log[k] = 0.5 * Math.log(hr[k] * hr[k] + hi[k] * hi[k] + 1e-30);
      if (valido < 0) log.fill(log[k], 0, k);
      valido = k;
      if (++racha >= k / 16) ultimo = k; // un bin suelto entre ruido no cuenta como dato
    } else { racha = 0; if (valido >= 0) log[k] = log[valido]; }
  }
  if (ultimo < 0) return null;
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let k = Math.max(1, ultimo >> 1); k <= ultimo; k++) {
    const x = Math.log(k / ultimo), w = 1 / k; // peso 1/k: cada fracción de octava cuenta igual
    n += w; sx += w * x; sy += w * log[k]; sxx += w * x * x; sxy += w * x * log[k];
  }
  const den = n * sxx - sx * sx, pendiente = den > 0 ? Math.min(0, Math.max(-8, (n * sxy - sx * sy) / den)) : 0; // -8: 48 dB por octava
  const nivel = (sy - pendiente * sx) / n;
  for (let k = ultimo + 1; k <= M / 2; k++) log[k] = nivel + pendiente * Math.log(k / ultimo);

  const fft = crearFFT(M), re = new Float64Array(M), im = new Float64Array(M);
  for (let k = 0; k <= M / 2; k++) { re[k] = log[k]; if (k && k < M / 2) re[M - k] = log[k]; }
  fft(re, im); // cepstro real (par): se dobla la mitad causal y se anula la otra
  for (let q = 0; q < M; q++) { re[q] = (q === 0 || q === M / 2 ? re[q] : q < M / 2 ? 2 * re[q] : 0) / M; im[q] = 0; }
  fft(re, im);
  return im.slice(0, medio + 1);
}

// Retardo fino. Un parlante atrasa la fase por dos motivos: el viaje del sonido y su propio filtro.
// El segundo es la fase mínima de su magnitud; lo que sobra es el viaje, y eso se quita.
// peso: cuánto cuenta cada bin. fiable: bins de magnitud conocida, aunque sea muy baja.
function retardoFino(hr, hi, peso, fiable, N, tope) {
  const medio = N / 2, minima = faseMinima(hr, hi, fiable, N, tope), fft = crearFFT(N);
  if (!minima) return { muestras: 0, polaridad: 1 };
  const er = new Float64Array(N), ei = new Float64Array(N), exceso = new Float64Array(medio + 1);
  for (let k = 0; k <= medio; k++) {
    exceso[k] = Math.atan2(hi[k], hr[k]) - minima[k];
    er[k] = peso[k] * Math.cos(exceso[k]); ei[k] = -peso[k] * Math.sin(exceso[k]);
    if (k && k < medio) { er[N - k] = er[k]; ei[N - k] = -ei[k]; }
  }
  fft(er, ei);
  let n = 0;
  for (let i = 1; i < N; i++) if (Math.abs(er[i]) > Math.abs(er[n])) n = i;
  const polaridad = er[n] < 0 ? -1 : 1;
  if (n > medio) n -= N;
  // Afina a fracción de muestra maximizando la misma suma entre muestras.
  const suma = (t) => { let s = 0; for (let k = 0; k <= medio; k++) if (peso[k]) s += peso[k] * Math.cos(exceso[k] + (2 * Math.PI * k * t) / N); return s * polaridad; };
  let a = n - 1, b = n + 1;
  for (let i = 0; i < 22; i++) {
    const p = a + (b - a) * 0.382, q = a + (b - a) * 0.618;
    if (suma(p) > suma(q)) b = q; else a = p;
  }
  return { muestras: (a + b) / 2, polaridad };
}

// xs: canales del original, o null si "ys" es ya una respuesta al impulso.
// Devuelve H por bin sin el retardo, con el peso (energía del original) y la coherencia de cada bin.
function bode(xs, fsx, ys, fsy, alAvanzar) {
  let fs, N, medio, hr, hi, sxx, coh, grueso;
  if (!xs) {
    fs = fsy;
    const y = mezclar(ys);
    let pico = 0;
    for (let i = 1; i < y.length; i++) if (Math.abs(y[i]) > Math.abs(y[pico])) pico = i;
    N = Math.min(Math.max(potenciaSobre(y.length), potenciaSobre(fs * 0.5)), 2 ** 19); medio = N / 2;
    const re = new Float64Array(N), im = new Float64Array(N), antes = Math.min(pico, medio);
    for (let i = pico - antes; i < y.length && i - pico < N - antes; i++) re[(i - pico + N) % N] = y[i];
    crearFFT(N)(re, im);
    hr = re.slice(0, medio + 1); hi = im.slice(0, medio + 1);
    sxx = new Float64Array(medio + 1).fill(1); coh = new Float64Array(medio + 1).fill(1);
    grueso = pico;
  } else {
    fs = Math.max(fsx, fsy);
    xs = xs.map((x) => remuestrear(x, fsx, fs)); ys = ys.map((y) => remuestrear(y, fsy, fs));
    grueso = retardoGrueso(mezclar(xs), mezclar(ys), fs);
    if (alAvanzar) alAvanzar(0.3);
    N = 2 ** Math.round(Math.log2(fs * 0.7)); medio = N / 2;
    const fft = crearFFT(N), v = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    const ar = new Float64Array(N), ai = new Float64Array(N), br = new Float64Array(N), bi = new Float64Array(N);
    const pares = Math.max(xs.length, ys.length), syy = new Float64Array(medio + 1);
    sxx = new Float64Array(medio + 1); hr = new Float64Array(medio + 1); hi = new Float64Array(medio + 1);
    const x0 = xs[0], x1 = xs[1] || (pares > 1 ? xs[0] : null), y0 = ys[0], y1 = ys[1] || (pares > 1 ? ys[0] : null);
    const largo = x0.length;
    let turno = 0;
    // Solo el tramo que ambos comparten: lo que falte en uno no es respuesta del equipo.
    const desde = Math.max(-medio, -grueso - medio), fin = Math.min(largo, y0.length - grueso);
    for (let pos = desde; pos + medio < fin || pos === desde; pos += medio) {
      for (let i = 0; i < N; i++) {
        const j = pos + i, m = j + grueso, dx = j >= 0 && j < largo, dy = m >= 0 && m < y0.length;
        ar[i] = dx ? x0[j] * v[i] : 0; ai[i] = dx && x1 ? x1[j] * v[i] : 0;
        br[i] = dy ? y0[m] * v[i] : 0; bi[i] = dy && y1 ? y1[m] * v[i] : 0;
      }
      fft(ar, ai); fft(br, bi);
      for (let k = 0; k <= medio; k++) {
        const m = k ? N - k : 0;
        let xr = ar[k] + ar[m], xi = ai[k] - ai[m], yr = br[k] + br[m], yi = bi[k] - bi[m];
        sxx[k] += xr * xr + xi * xi; syy[k] += yr * yr + yi * yi; hr[k] += yr * xr + yi * xi; hi[k] += yi * xr - yr * xi;
        if (pares > 1) {
          xr = ai[k] + ai[m]; xi = ar[m] - ar[k]; yr = bi[k] + bi[m]; yi = br[m] - br[k];
          sxx[k] += xr * xr + xi * xi; syy[k] += yr * yr + yi * yi; hr[k] += yr * xr + yi * xi; hi[k] += yi * xr - yr * xi;
        }
      }
      if (alAvanzar && turno++ % 32 === 0) alAvanzar(0.3 + (0.7 * (pos - desde)) / (fin - desde));
    }
    coh = sxx.map((s, k) => { const d = s * syy[k]; return d > 0 ? (hr[k] * hr[k] + hi[k] * hi[k]) / d : 0; });
    for (let k = 0; k <= medio; k++) { const d = sxx[k] > 0 ? 1 / sxx[k] : 0; hr[k] *= d; hi[k] *= d; }
  }

  const nyquist = Math.min(fsx || fs, fsy) / 2, bins = N / fs;
  let maxH = 0, maxX = 0;
  for (let k = Math.ceil(20 * bins); k <= medio && k / bins < nyquist; k++) {
    maxX = Math.max(maxX, sxx[k]);
    if (coh[k] > 0.5) maxH = Math.max(maxH, hr[k] ** 2 + hi[k] ** 2);
  }
  // Para el retardo cuentan los bins audibles, con señal y confiables.
  const peso = coh.map((c, k) => {
    const f = k / bins;
    return f < 20 || f > Math.min(20000, nyquist * 0.95) || sxx[k] < maxX * 1e-9 || hr[k] ** 2 + hi[k] ** 2 < maxH * 1e-4 ? 0 : c * c;
  });
  const fiable = coh.map((c, k) => (c > 0.5 && k / bins < nyquist && sxx[k] > maxX * 1e-9 ? 1 : 0));
  const fino = retardoFino(hr, hi, peso, fiable, N, Math.floor(Math.min(20000, nyquist * 0.9) * bins)); // más arriba manda el filtro del conversor
  for (let k = 0; k <= medio; k++) {
    const g = (2 * Math.PI * k * fino.muestras) / N, c = Math.cos(g), s = Math.sin(g), r = hr[k];
    hr[k] = r * c - hi[k] * s; hi[k] = r * s + hi[k] * c;
  }
  return {
    fs, N, nyquist, maxX, re: Float32Array.from(hr), im: Float32Array.from(hi), sxx, coh: Float32Array.from(coh),
    retardo: (grueso + fino.muestras) / fs, polaridad: fino.polaridad,
  };
}

// Curvas suavizadas en 1/n de octava: dB, fase en grados (±180) y coherencia. NaN donde no hay dato
// confiable. ajuste: segundos de retardo adicionales que se quitan.
const COHERENCIA_MINIMA = 0.3;
function curvasBode(h, { fraccion = 6, ajuste = 0 } = {}, frecuencias) {
  const { re, im, sxx, coh } = h, bins = h.N / h.fs, lado = 2 ** (1 / (2 * fraccion));
  const suma = (f) => integral(Float64Array.from(sxx, (s, k) => s * f(k)));
  const sx = integral(sxx), sr = suma((k) => re[k]), si = suma((k) => im[k]), sm = suma((k) => re[k] ** 2 + im[k] ** 2), sc = suma((k) => coh[k]);
  const n = frecuencias.length, db = new Float64Array(n).fill(NaN), fase = new Float64Array(n).fill(NaN), c = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const f = frecuencias[i];
    if (f >= h.nyquist * 0.98) continue;
    const a = (f / lado) * bins + 0.5, b = Math.min(f * lado, h.nyquist) * bins + 0.5, d = (g) => g(b) - g(a), e = d(sx);
    if (!(e > h.maxX * (b - a) * 1e-9)) continue; // el original no tiene energía aquí
    c[i] = d(sc) / e;
    db[i] = 10 * Math.log10(Math.max(d(sm) / e, 1e-20));
    if (c[i] < COHERENCIA_MINIMA) continue;
    const g = (Math.atan2(d(si), d(sr)) * 180) / Math.PI + 360 * f * ajuste;
    fase[i] = g - 360 * Math.round(g / 360);
  }
  return { db, fase, coherencia: c };
}

// Quita los saltos de 360° partiendo desde 1 kHz hacia ambos lados.
function desenrollar(fase, frecuencias) {
  const r = Float64Array.from(fase), centro = Math.max(0, frecuencias.findIndex((f) => f >= 1000));
  for (const paso of [1, -1]) {
    let previo = NaN;
    for (let i = centro; i >= 0 && i < r.length; i += paso) {
      if (r[i] !== r[i]) continue;
      if (previo === previo) r[i] -= 360 * Math.round((r[i] - previo) / 360);
      previo = r[i];
    }
  }
  return r;
}

Object.assign(Analisis, { bode, curvasBode, desenrollar, remuestrear });
Analisis.PASADAS.bode = bode;
})();
