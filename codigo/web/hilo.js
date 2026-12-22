// Corre un cálculo pesado fuera del hilo de la ventana.
importScripts("analisis.js", "bode.js", "comparar.js");
onmessage = ({ data: { pasada, datos } }) => {
  postMessage({ listo: Analisis.PASADAS[pasada](...datos, (avance) => postMessage({ avance })) });
};
