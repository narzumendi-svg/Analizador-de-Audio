// Señales cuyo resultado se conoce de antemano.  Uso: node pruebas.mjs [texto para filtrar]
import assert from "node:assert/strict";
import "./web/analisis.js";
import "./web/bode.js";
import "./web/comparar.js";
const { crearFFT, FRECUENCIAS: F, analizar, curva, curvaMaxima, nivelTotal, nivelTiempo, espectroEn, diferencia, leerFrecuencia, ESCALAS, PONDERACIONES, bode, curvasBode, desenrollar, remuestrear, parecido, disenarEQ, filtroMinimo, filtrar, ecualizar, wav, interpolar } = globalThis.Analisis;

const FS = 48000;
const cerca = (a, b, tol, que) => assert.ok(Math.abs(a - b) <= tol, `${que}: ${a} (esperado ${b} ±${tol})`);
const en = (c, f) => c[F.reduce((m, v, i) => (Math.abs(v - f) < Math.abs(F[m] - f) ? i : m), 0)];
const rango = (c, a, b) => [...c].filter((_, i) => F[i] >= a && F[i] <= b);
const seno = (f, amp, s, fs = FS) => Float32Array.from({ length: s * fs }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / fs));
// Con fundido: un seno cortado en seco trae un clic real, que aparece en el resto del espectro.
const senoSuave = (f, amp, s, fs = FS) => seno(f, amp, s, fs).map((v, i, x) => { const t = Math.min(i, x.length - 1 - i) / (0.25 * fs); return t < 1 ? v * (0.5 - 0.5 * Math.cos(Math.PI * t)) : v; });
let semilla = 1;
const azar = () => ((semilla = (semilla * 48271) % 2147483647) / 2147483647) * 2 - 1;
const ruido = (s) => Float32Array.from({ length: s * FS }, () => 0.3 * azar());
// Filtro pasabajos RBJ de 2º orden, con su respuesta teórica exacta.
function pasabajos(f0, Q) {
  const w = (2 * Math.PI * f0) / FS, al = Math.sin(w) / (2 * Q), c = Math.cos(w), a0 = 1 + al;
  const b = [(1 - c) / 2 / a0, (1 - c) / a0, (1 - c) / 2 / a0], a = [1, (-2 * c) / a0, (1 - al) / a0];
  const mod = (k, x) => Math.hypot(k[0] + k[1] * Math.cos(x) + k[2] * Math.cos(2 * x), k[1] * Math.sin(x) + k[2] * Math.sin(2 * x));
  return {
    filtrar: (x) => { let x1 = 0, x2 = 0, y1 = 0, y2 = 0; return x.map((v) => { const y = b[0] * v + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; return y; }); },
    fase: (f) => { const x = (2 * Math.PI * f) / FS, g = (k) => Math.atan2(-(k[1] * Math.sin(x) + k[2] * Math.sin(2 * x)), k[0] + k[1] * Math.cos(x) + k[2] * Math.cos(2 * x)); return ((g(b) - g(a)) * 180) / Math.PI; },
    teoria: (f) => 20 * Math.log10(mod(b, (2 * Math.PI * f) / FS) / mod(a, (2 * Math.PI * f) / FS)),
  };
}

const distancia = (a, b) => { const d = a - b; return d - 360 * Math.round(d / 360); };
const faseEn = (b, f) => curvasBode(b, { fraccion: 24 }, [f]).fase[0], dbEn = (b, f) => curvasBode(b, { fraccion: 24 }, [f]).db[0];
// 1,5 grados más lo que gira la fase con 3 microsegundos de error en el retardo.
const tolFase = (f) => 1.5 + 360 * f * 3e-6;
function verBode(b, h, retardo, polaridad, ganancia) {
  assert.equal(b.polaridad, polaridad);
  cerca(b.retardo * 1e6, retardo * 1e6, 3, "retardo us");
  for (const f of [40, 200, 700, 1000, 1500, 3000, 6000]) {
    cerca(dbEn(b, f), h.teoria(f) + ganancia, 0.3, "dB en " + f);
    cerca(distancia(faseEn(b, f), h.fase(f)), 0, tolFase(f), "fase en " + f);
  }
}

// Parlante idealizado: pasaaltos y pasabajos físicos de 2º orden, aplicados por FFT con su fase exacta.
function parlante(fb, fa, Q) {
  const H = (f) => { // producto de (a²)/(1-a²+ja/Q) con a=f/fb y 1/(1-b²+jb/Q) con b=f/fa
    const a = f / fb, b = f / fa;
    return { m: (a * a) / Math.hypot(1 - a * a, a / Q) / Math.hypot(1 - b * b, b / Q), g: Math.PI - Math.atan2(a / Q, 1 - a * a) - Math.atan2(b / Q, 1 - b * b) };
  };
  return {
    filtrar: (x) => {
      const n = 2 ** Math.ceil(Math.log2(x.length + FS)), re = new Float64Array(n), im = new Float64Array(n), fft = crearFFT(n);
      re.set(x); fft(re, im);
      for (let k = 0; k <= n / 2; k++) {
        const { m, g } = H((k * FS) / n), c = m * Math.cos(g), s = m * Math.sin(g), r = re[k] * c - im[k] * s, i = re[k] * s + im[k] * c;
        re[k] = r; im[k] = -i; if (k && k < n / 2) { re[n - k] = r; im[n - k] = i; }
      }
      im[n / 2] = 0; fft(re, im);
      return Float32Array.from(re.subarray(0, x.length), (v) => v / n);
    },
    teoria: (f) => 20 * Math.log10(H(f).m), fase: (f) => (H(f).g * 180) / Math.PI,
  };
}

const pruebas = {
  "FFT igual a la DFT por definición": () => {
    for (const n of [2, 4, 8, 16, 32, 128, 256]) {
      const x = Array.from({ length: n }, azar), y = Array.from({ length: n }, azar), re = Float64Array.from(x), im = Float64Array.from(y);
      crearFFT(n)(re, im);
      for (let k = 0; k < n; k++) {
        let r = 0, i = 0;
        for (let m = 0; m < n; m++) { const g = (-2 * Math.PI * k * m) / n; r += x[m] * Math.cos(g) - y[m] * Math.sin(g); i += x[m] * Math.sin(g) + y[m] * Math.cos(g); }
        cerca(re[k], r, 1e-9, n + " re " + k); cerca(im[k], i, 1e-9, n + " im " + k);
      }
    }
  },
  "seno a escala completa marca 0 dBFS en su frecuencia": async () => {
    for (const fs of [44100, 48000, 96000]) {
      const a = await analizar([seno(1000, 1, 3, fs)], fs), c = curva(a);
      cerca(en(c, 1000), 0, 0.1, `nivel a ${fs}`); cerca(a.rms, 0, 0.05, "rms"); cerca(a.pico, 0, 0.01, "pico");
      const suave = curva(await analizar([senoSuave(1000, 1, 3, fs)], fs));
      assert.ok(en(suave, 2000) < -120, `fuga ${en(suave, 2000)}`);
    }
  },
  "canales izquierdo y derecho no se mezclan": async () => {
    const a = await analizar([senoSuave(500, 1, 20), senoSuave(4000, 0.1, 20)], FS);
    const i = curva(a, { canal: "izq" }), d = curva(a, { canal: "der" }), m = curva(a);
    cerca(en(i, 500), 0, 0.1, "izq"); assert.ok(en(i, 4000) < -80);
    cerca(en(d, 4000), -20, 0.1, "der"); assert.ok(en(d, 500) < -80);
    cerca(en(m, 500), -3.01, 0.1, "promedio");
  },
  "ruido blanco: plano en escala blanco, +3 dB/octava en rosa": async () => {
    const a = await analizar([ruido(40)], FS);
    const b = curva(a, { escala: "blanco", fraccion: 3 }), r = curva(a, { escala: "rosa", fraccion: 3 });
    const z = rango(b, 200, 16000); assert.ok(Math.max(...z) - Math.min(...z) < 1.5);
    cerca((en(r, 12800) - en(r, 200)) / 6, 3.01, 0.2, "pendiente");
  },
  "impulso en la primera muestra: plano": async () => {
    const x = new Float32Array(4000); x[0] = 1;
    const z = rango(curva(await analizar([x], FS), { escala: "blanco" }), 20, 20000);
    assert.ok(Math.max(...z) - Math.min(...z) < 0.01);
  },
  "barrido logarítmico: plano en escala rosa": async () => {
    const T = 10, R = Math.log(1000), n = T * FS;
    const x = Float32Array.from({ length: n }, (_, i) => Math.sin(((2 * Math.PI * 20 * T) / R) * (Math.exp((i / n) * R) - 1)));
    const z = rango(curva(await analizar([x], FS)), 40, 15000);
    assert.ok(Math.max(...z) - Math.min(...z) < 1, `ondulación ${Math.max(...z) - Math.min(...z)}`);
  },
  "con referencia recupera la respuesta teórica de un filtro": async () => {
    const x = ruido(20), h = pasabajos(1000, 2);
    const d = diferencia(curva(await analizar([h.filtrar(x)], FS)), curva(await analizar([x], FS)), false);
    for (const f of [50, 200, 700, 1000, 1500, 3000, 6000]) cerca(en(d, f), h.teoria(f), 0.6, `${f} Hz`);
  },
  "referencia contra sí misma, con distinto volumen, da 0": async () => {
    const x = ruido(5), c1 = curva(await analizar([x], FS)), c2 = curva(await analizar([x.map((v) => v * 0.25)], FS));
    for (const v of diferencia(c2, c1, true)) cerca(v, 0, 0.001, "dif");
  },
  "igualar volumen quita la ganancia": async () => {
    const x = ruido(3), a = await analizar([x], FS), b = await analizar([x.map((v) => v / 10)], FS);
    const ca = curva(a), cb = curva(b), d = nivelTotal(a) - nivelTotal(b);
    cerca(d, 20, 0.001, "ganancia"); ca.forEach((v, i) => cerca(cb[i] + d, v, 0.001, "curva"));
  },
  "archivo de 16 kHz: sin datos sobre 8 kHz": async () => {
    const c = curva(await analizar([seno(1000, 1, 1, 16000)], 16000));
    assert.ok(Number.isNaN(en(c, 10000))); assert.ok(!Number.isNaN(en(c, 7000)));
  },
  "silencio y audios mínimos no rompen": async () => {
    for (const n of [1, 10, 5000]) assert.ok(curva(await analizar([new Float32Array(n)], FS)).every((v) => Number.isFinite(v)));
    await assert.rejects(analizar([new Float32Array(0)], FS));
  },
  "ponderaciones A, C y K en sus valores de norma": () => {
    for (const [w, f, v, tol] of [["A", 1000, 0, 0.05], ["A", 100, -19.1, 0.1], ["A", 10000, -2.5, 0.1], ["A", 31.5, -39.4, 0.2],
      ["C", 1000, 0, 0.05], ["C", 31.5, -3, 0.1], ["C", 8000, -3, 0.1], ["K", 997, 0.691, 0.01], ["K", 10000, 4, 0.1]])
      cerca(PONDERACIONES[w](f), v, tol, w + " " + f);
    assert.equal(PONDERACIONES.Z(50), 0);
  },
  "escalas de frecuencia: ida y vuelta, y crecientes": () => {
    for (const [n, e] of Object.entries(ESCALAS)) {
      let previo = -Infinity;
      for (const f of F) { cerca(e.a(e.de(f)) / f, 1, 1e-9, n); assert.ok(e.de(f) > previo); previo = e.de(f); }
    }
  },
  "LUFS: tono de 997 Hz a -23 dBFS estéreo = -23; mono, 3 menos": async () => {
    for (const fs of [44100, 48000, 96000]) {
      const x = seno(997, Math.pow(10, -23 / 20), 10, fs);
      cerca((await analizar([x, x], fs)).lufs, -23, 0.1, "estéreo " + fs); cerca((await analizar([x], fs)).lufs, -26.01, 0.1, "mono");
    }
  },
  "LUFS: la compuerta ignora los tramos bajos (EBU 3341, caso 3)": async () => {
    const x = Float32Array.from({ length: 80 * FS }, (_, i) => Math.pow(10, (i < 10 * FS || i >= 70 * FS ? -36 : -23) / 20) * Math.sin((2 * Math.PI * 1000 * i) / FS));
    cerca((await analizar([x, x], FS)).lufs, -23, 0.1, "integrada");
  },
  "nivel en el tiempo: escalón donde corresponde y sin caída en los bordes": async () => {
    const x = seno(1000, 1, 10).map((v, i) => (i < 4 * FS ? v : v * 0.1));
    const { t, y } = nivelTiempo(await analizar([x], FS), { promedio: 0.125 }), en = (s) => y[t.findIndex((v) => v >= s)];
    for (const [s, v] of [[0, 0], [1, 0], [3.8, 0], [4.2, -20], [9.9, -20]]) cerca(en(s), v, 0.2, s + " s");
    cerca(y.at(-1), -20, 0.3, "final");
    cerca(t.find((_, i) => y[i] < -5), 4, 0.1, "momento");
  },
  "nivel en el tiempo por rango: solo cuenta la banda pedida": async () => {
    const x = senoSuave(100, 0.5, 5), z = senoSuave(5000, 0.05, 5), a = await analizar([x.map((v, i) => v + z[i])], FS);
    const medio = (o) => { const y = nivelTiempo(a, o).y; return y[y.length >> 1]; };
    cerca(medio({ desde: 20, hasta: 250 }), -6.02, 0.1, "graves"); cerca(medio({ desde: 4000, hasta: 20000 }), -26.02, 0.1, "agudos");
    cerca(medio({ desde: 20, hasta: 250, ponderacion: "A" }), -6.02 - 19.1, 0.6, "graves en A");
  },
  "máximo: conserva un tono breve que el promedio diluye": async () => {
    const x = new Float32Array(20 * FS); x.set(senoSuave(1000, 1, 2), 9 * FS);
    const a = await analizar([x], FS), m = curvaMaxima(a), c = curva(a);
    cerca(en(m, 1000), 0, 0.1, "máximo"); assert.ok(en(c, 1000) < -9);
    const r = await analizar([ruido(5)], FS), mr = curvaMaxima(r), cr = curva(r);
    F.forEach((f, i) => assert.ok(mr[i] >= cr[i] - 0.3, "máximo bajo el promedio en " + f));
  },
  "instante: ve solo lo que suena en ese momento": async () => {
    const x = new Float32Array(6 * FS); x.set(seno(300, 1, 3)); x.set(seno(3000, 0.5, 3), 3 * FS);
    const e = (t) => curva(espectroEn([x], FS, t));
    cerca(en(e(1), 300), 0, 0.1, "300 Hz en 1 s"); assert.ok(en(e(1), 3000) < -80);
    cerca(en(e(5), 3000), -6.02, 0.1, "3 kHz en 5 s"); assert.ok(en(e(5), 300) < -80);
    cerca(nivelTotal(espectroEn([x], FS, 0)), 0, 0.5, "borde");
  },
  "Bode: magnitud, fase y retardo de un parlante conocido, a 90 ms": async () => {
    const x = ruido(12), h = parlante(60, 4000, 0.9), y = new Float32Array(x.length + 9000);
    y.set(h.filtrar(x).map((v) => v * 0.2), 4321);
    verBode(bode([x], FS, [y], FS), h, 4321 / FS, 1, -13.98);
  },
  "Bode: detecta polaridad invertida": async () => {
    const x = ruido(6), h = parlante(80, 6000, 0.7), b = bode([x], FS, [h.filtrar(x).map((v) => -v)], FS);
    assert.equal(b.polaridad, -1); cerca(b.retardo * 1e6, 0, 3, "retardo us");
    cerca(distancia(faseEn(b, 500), h.fase(500) + 180), 0, 1.5, "fase");
  },
  "Bode: con un filtro digital el retardo se corre a lo más 25 microsegundos": async () => {
    const x = ruido(6), b = bode([x], FS, [pasabajos(1000, 1.5).filtrar(x)], FS);
    cerca(b.retardo * 1e6, 0, 25, "retardo us"); cerca(dbEn(b, 1000), 20 * Math.log10(1.5), 0.2, "dB");
  },
  "Bode: grabación más corta que el original, no baja el nivel": async () => {
    const x = ruido(12), b = bode([x], FS, [x.slice(0, 7 * FS)], FS);
    for (const f of [100, 1000, 10000]) cerca(dbEn(b, f), 0, 0.05, f + " Hz");
  },
  "Bode: retardo que no es un número entero de muestras": async () => {
    const T = 4, w = (t) => (t < 0 || t > T ? 0 : Math.sin(((2 * Math.PI * 20 * T) / Math.log(1000)) * (Math.exp((t / T) * Math.log(1000)) - 1)) * Math.min(1, (T - t) * 50));
    const x = Float32Array.from({ length: 5 * FS }, (_, i) => w(i / FS)), y = Float32Array.from({ length: 5 * FS }, (_, i) => 0.5 * w((i - 100.37) / FS));
    const b = bode([x], FS, [y], FS);
    cerca(b.retardo * FS, 100.37, 0.02, "retardo");
    for (const f of [50, 500, 5000, 15000]) { cerca(faseEn(b, f), 0, 2, f + " Hz"); cerca(dbEn(b, f), -6.02, 0.1, f + " Hz"); }
  },
  "Bode: respuesta al impulso directa": async () => {
    const h = parlante(60, 4000, 0.9), d = new Float32Array(24000); d[500] = 1;
    verBode(bode(null, null, [h.filtrar(d)], FS), h, 500 / FS, 1, 0);
  },
  "Bode: la coherencia baja con ruido ajeno y la fase dudosa se omite": async () => {
    const x = ruido(10), b = bode([x], FS, [ruido(10)], FS), c = curvasBode(b, {}, F);
    assert.ok(en(c.coherencia, 1000) < 0.2); assert.ok(Number.isNaN(en(c.fase, 1000)));
    assert.ok(en(curvasBode(bode([x], FS, [x], FS), {}, F).coherencia, 1000) > 0.999);
  },
  "Bode: original y grabación con distinto muestreo": async () => {
    const T = 4, w = (t) => (t > T ? 0 : Math.sin(((2 * Math.PI * 20 * T) / Math.log(1000)) * (Math.exp((t / T) * Math.log(1000)) - 1)) * Math.min(1, (T - t) * 50));
    const de = (fs) => Float32Array.from({ length: 5 * fs }, (_, i) => w(i / fs)), b = bode([de(44100)], 44100, [de(48000)], 48000);
    cerca(b.retardo * 1e6, 0, 1, "retardo us");
    for (const f of [50, 1000, 10000, 18000]) { cerca(dbEn(b, f), 0, 0.1, f + " Hz"); cerca(faseEn(b, f), 0, tolFase(f), f + " Hz"); }
  },
  "remuestreo: un tono conserva nivel y no deja residuos": () => {
    for (const [a, c] of [[44100, 48000], [96000, 44100]]) {
      const y = remuestrear(seno(5000, 0.5, 1, a), a, c), z = seno(5000, 0.5, 1, c);
      let e = 0; for (let i = 1000; i < y.length - 1000; i++) e = Math.max(e, Math.abs(y[i] - z[i]));
      assert.ok(e < 0.001, "error " + e);
    }
  },
  "desenrollar quita los saltos de 360": () => {
    const f = [500, 800, 1000, 1200, 1500, 2000], r = desenrollar([170, -175, -150, NaN, 175, 100], f);
    assert.deepEqual([...r].map((v) => (v === v ? v : null)), [-190, -175, -150, null, -185, -260]);
  },
  "parecido: 100 con uno mismo a otro volumen, simétrico, y baja con la diferencia": async () => {
    const x = ruido(8), a = await analizar([x], FS), b = await analizar([x.map((v) => v * 0.2)], FS);
    cerca(parecido(a, b).porcentaje, 100, 0.01, "mismo");
    let previo = 100;
    for (const fa of [9000, 3000, 800]) {
      const c = await analizar([parlante(30, fa, 0.7).filtrar(x)], FS), p = parecido(a, c);
      assert.ok(p.porcentaje < previo - 3, fa + ": " + p.porcentaje); previo = p.porcentaje;
      cerca(parecido(c, a).porcentaje, p.porcentaje, 3, "simetría");
    }
    assert.equal(parecido(a, await analizar([new Float32Array(FS)], FS)).porcentaje, 0);
  },
  "parecido: 5,5 dB de más sobre 3 kHz resta la mitad de esas 2,4 octavas": async () => {
    const g = F.map((f) => (f > 3000 ? 5.5 : 0)), x = ruido(20), a = await analizar([x], FS);
    const p = parecido(a, await analizar(filtrar([x], filtroMinimo(g, FS)), FS));
    cerca(p.porcentaje, 86, 2, "parecido"); cerca(p.medio, 1.53, 0.2, "medio");
  },
  "filtro del ecualizador: cumple la curva pedida": () => {
    const g = F.map((f) => 8 * Math.sin(Math.log2(f / 20))), h = filtroMinimo(g, FS), n = 65536, re = new Float64Array(n), im = new Float64Array(n);
    re.set(h); crearFFT(n)(re, im);
    for (const f of [60, 250, 1000, 5000, 15000]) { const k = Math.round((f * n) / FS); cerca(20 * Math.log10(Math.hypot(re[k], im[k])), interpolar(g, f), 0.15, f + " Hz"); }
  },
  "filtrar: igual a la convolución directa, sin mezclar canales": () => {
    const h = Float64Array.from({ length: 64 }, azar), x = ruido(0.05), y = ruido(0.05), [a, b] = filtrar([x, y], h);
    for (const n of [0, 5, 193, 194, 1000, x.length - 1]) {
      let sa = 0, sb = 0; for (let k = 0; k < 64 && k <= n; k++) { sa += h[k] * x[n - k]; sb += h[k] * y[n - k]; }
      cerca(a[n], sa, 1e-6, "izq " + n); cerca(b[n], sb, 1e-6, "der " + n);
    }
  },
  "ecualizar: recupera el timbre del modelo, su volumen y respeta el techo": async () => {
    const mod = parlante(90, 5000, 1.1).filtrar(ruido(20)).map((v) => v * 0.3), x = parlante(150, 2500, 0.7).filtrar(ruido(15)).map((v) => v * 0.2);
    const am = await analizar([mod, mod], FS), ax = await analizar([x, x], FS), g = disenarEQ(am, ax);
    const r = ecualizar([x, x], FS, g, am.lufs), ar = await analizar(r.canales, FS);
    assert.ok(parecido(am, ax).porcentaje < 70); assert.ok(parecido(am, ar).porcentaje > 97, "quedó en " + parecido(am, ar).porcentaje);
    cerca(ar.lufs, am.lufs, 0.1, "LUFS");
    const alto = ecualizar([x, x], FS, g, 0); assert.ok((await analizar(alto.canales, FS)).pico <= -0.99); assert.ok(alto.falto > 0);
    assert.ok(Math.max(...g) <= 18 && Math.min(...g) >= -24);
  },
  "wav: 24 bits, ida y vuelta": () => {
    const [cab, b] = wav([Float32Array.of(0, 0.5, -1), Float32Array.of(1, -0.25, 0)], 44100), v = [];
    for (let j = 0; j < b.length; j += 3) v.push((((b[j] | (b[j + 1] << 8) | (b[j + 2] << 16)) << 8) >> 8) / 8388607);
    [0, 1, 0.5, -0.25, -1, 0].forEach((e, i) => cerca(v[i], e, 1e-6, "muestra " + i));
    assert.equal(leerFrecuencia(new Uint8Array([...cab, ...b]).buffer), 44100); assert.equal(b.length, 18);
  },
  "encabezado basura devuelve null": () => {
    for (const n of [0, 3, 40]) assert.equal(leerFrecuencia(new ArrayBuffer(n)), null);
  },
};

let fallas = 0;
for (const [nombre, f] of Object.entries(pruebas)) {
  if (process.argv[2] && !nombre.includes(process.argv[2])) continue;
  try { await f(); console.log("OK    " + nombre); } catch (e) { fallas++; console.log("FALLA " + nombre + "\n      " + e.message); }
}
process.exit(fallas ? 1 : 0);
