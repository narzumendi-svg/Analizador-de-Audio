# Analizador de audio

Programa para Windows que grafica la respuesta en frecuencia de audios, los compara y los ecualiza.

**[Descargar el .exe](https://github.com/narzumendi-svg/Analizador-de-Audio/releases)** (no requiere instalación)

Abre `Analizador de Audio.exe` y arrastra uno o varios audios a la ventana (hasta 8).
También puedes soltar los audios sobre el ícono del .exe.
Lee WAV, MP3, FLAC, OGG, Opus, M4A y AAC. Todo se procesa en tu PC; nada sale a internet.

## Las cuatro vistas

- **Frecuencia**: cuánta energía hay en cada frecuencia, de 20 Hz a 20 kHz.
- **Bode**: la respuesta de un equipo en magnitud (dB) y fase (grados). Necesita el original y la grabación.
- **Nivel en el tiempo**: cómo sube y baja el volumen a lo largo del audio. Con "Rango" ves solo graves, medios o agudos.
- **Espectrograma**: las dos cosas juntas, para un audio a la vez. Más intenso es más fuerte.

## Medir la respuesta en frecuencia de un equipo (parlante, micrófono, sala, ecualizador)

1. Reproduce un audio por el equipo y graba el resultado. Lo mejor es ruido rosa o un barrido; también sirve música variada.
2. Carga el original y la grabación.
3. En la vista Frecuencia, en "Comparar contra", elige el original. La curva es lo que el equipo agrega o quita: 0 dB es sin cambios.

La medición incluye el micrófono y la sala. El ruido de fondo aparece como nivel de más donde el original suena bajo.
Con "Instante del reproductor" la comparación solo sirve si ambos audios parten en el mismo momento.

## Diagrama de Bode

Carga el original y la grabación, abre la vista Bode y elige el original. Si tu archivo ya es una respuesta al
impulso (un IR), elige "Ninguno: es una respuesta al impulso".

El formato es el de las hojas de datos de Celestion: de 20 Hz a 20 kHz en escala logarítmica, 5 dB por división,
55 dB de alto y la proporción de la norma IEC 60263 (25 dB miden lo mismo que una década).

- **Nivel**: relativo, ganancia real, o dB SPL. Un audio no trae la presión sonora real: en dB SPL la curva se sitúa
  a la altura de la sensibilidad que escribas (la de la ficha del parlante, 1 W a 1 m).
- **Fase**: entre −180° y +180°, o continua. El programa quita solo el retardo por la distancia y muestra cuánto quitó.
  Si quieres corregirlo a mano, usa "Quitar más retardo".
- **Polaridad**: "Invertida" indica cables al revés o un equipo que invierte la señal.
- **Coherencia**: qué tan confiable es la medición. Bajo 70 % hay mucho ruido o eco. Donde baja de 30 % no se dibuja la fase.
- **Rango a −10 dB**: entre qué frecuencias la respuesta no cae más de 10 dB bajo su nivel medio.
- **Proporción**: "Llenar la ventana" hace que magnitud y fase quepan juntas en la pantalla.

Graba sin mover el micrófono, y procura que ambos audios partan con menos de 30 segundos de diferencia.
La impedancia que publican los fabricantes no se puede obtener de una grabación: requiere medir voltaje y corriente.

## Parecido entre audios y ecualización

Con dos o más audios cargados, en la vista Frecuencia elige el modelo en "Comparar contra". Bajo el gráfico aparece:

- **Parecido**: qué tanto se parece la curva de cada audio a la del modelo, entre 40 Hz y 16 kHz. No cuenta el volumen,
  ni las notas, ni la interpretación. Cada zona vale 100 % si difiere 1 dB o menos y 0 % si difiere 10 dB o más; el
  resultado es el promedio.
- **Resultado**: aprobado si alcanza el porcentaje de "Aprobar desde". Parte en 85 % y lo puedes cambiar.
- **Ecualizar como el modelo**: crea un audio nuevo con el timbre del modelo y un volumen parecido, sin saturar. El
  original no se modifica. Compáralos en el reproductor y guárdalo con "Guardar WAV", en la lista de audios.

La ecualización es suave a propósito: copia el timbre general, no cada nota. Por eso no llega a 100 %. Tampoco copia
la distorsión, la compresión ni la reverberación.

## Reproductor

- Marca los audios que quieres oír. Puedes marcar y desmarcar mientras suenan: siguen sincronizados.
- Mueve la barra, o haz clic en las ondas o en los gráficos de tiempo, para elegir el momento. La barra espaciadora reproduce y pausa.
- Con varios audios marcados, cada uno baja de volumen para que la suma no sature.
- Para ver la curva moverse con la música: vista Frecuencia, Medición, "Instante del reproductor".

## Zoom

| Gesto | En los gráficos | En las ondas |
|---|---|---|
| Rueda | acerca en horizontal | acerca el tiempo |
| Ctrl + rueda | acerca en vertical | agranda la onda |
| Shift + rueda | mueve | mueve |
| Arrastrar | mueve, si hay zoom | cambia el momento |
| Doble clic | ver todo | ver todo |

También hay botones, y el teclado sirve sobre el gráfico: flechas, `+`, `-` y `0`.
"Guardar imagen" y "Exportar CSV" usan el tramo que estás viendo.

## Opciones

- **Medición**: promedio de todo el audio, máximo alcanzado en cada banda, o el instante del reproductor.
- **Eje de frecuencia**: logarítmico (como oímos y el habitual en audio), lineal, o Mel, Bark y ERB, que imitan la percepción del oído.
- **Eje de nivel**: decibeles, o amplitud y potencia en escala lineal.
- **Ponderación**: A y C imitan la sensibilidad del oído a volumen bajo y alto; K es la que usa la medida LUFS.
- **Suavizado**: más octava, curva más lisa; menos octava, más detalle.
- **Se ve plano con**: "Ruido rosa o barrido" para música y mediciones habituales; "Ruido blanco o impulso" para respuestas al impulso.
- **Igualar volumen**: quita la diferencia de nivel entre audios para comparar solo la forma.
- **Exportar CSV**: usa punto y coma y coma decimal, para abrirlo directo en Excel en español.

En la lista, "Sonoridad" es el volumen percibido de todo el audio (LUFS integrado, norma ITU-R BS.1770).

## Audios largos

Para poder reproducirlos, los audios quedan cargados en memoria: unos 25 MB por minuto en estéreo.

## Si lo llevas a otro PC

Copia solo el .exe. Necesita Windows 10 u 11 con WebView2 (Windows 11 ya lo trae).
Como no tiene firma digital, Windows puede avisar la primera vez: "Más información" y "Ejecutar de todas formas".

## Cambiar el programa

El código está en `codigo`. `construir.bat` vuelve a crear el .exe (requiere Python 3.12) y `node pruebas.mjs` comprueba los cálculos (requiere Node).
