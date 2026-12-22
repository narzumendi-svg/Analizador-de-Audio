"""Ventana del analizador: muestra web/index.html y le da acceso a guardar archivos."""
import base64
import os
import sys

import webview

BASE = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
INICIALES = [os.path.abspath(a) for a in sys.argv[1:] if os.path.isfile(a)]


class Api:
    def iniciales(self):
        return [os.path.basename(a) for a in INICIALES]

    def leer(self, i):
        with open(INICIALES[i], "rb") as f:
            return base64.b64encode(f.read()).decode("ascii")

    # Guardar en tres pasos. Se escribe en un archivo provisorio que reemplaza al definitivo al final:
    # si algo falla a medio camino, lo que hubiera antes queda intacto.
    def guardar_abrir(self, nombre):
        """Pregunta dónde guardar. True si se puede escribir, None si se cancela, o un mensaje de error."""
        ext = os.path.splitext(nombre)[1]
        tipo = {".png": "Imagen PNG (*.png)", ".csv": "Datos CSV (*.csv)", ".wav": "Audio WAV (*.wav)"}[ext]
        ruta = webview.windows[0].create_file_dialog(
            webview.FileDialog.SAVE, save_filename=nombre, file_types=(tipo,))
        if not ruta:
            return None
        ruta = ruta if isinstance(ruta, str) else ruta[0]
        if not ruta.lower().endswith(ext):
            ruta += ext
        self._ruta = ruta
        try:
            self._archivo = open(ruta + ".parcial", "wb")
        except OSError as e:
            return self._fallo(e)
        return True

    def guardar_parte(self, datos):
        try:
            self._archivo.write(base64.b64decode(datos))
        except OSError as e:
            return self._fallo(e)
        return None

    def guardar_cerrar(self):
        try:
            self._archivo.close()
            os.replace(self._ruta + ".parcial", self._ruta)
        except OSError as e:
            return self._fallo(e)
        return None

    def _fallo(self, e):
        try:
            self._archivo.close()
            os.remove(self._ruta + ".parcial")
        except (OSError, AttributeError):
            pass
        return f"No se pudo guardar en {self._ruta}: {e.strerror}. ¿Está abierto en otro programa o falta espacio?"


if __name__ == "__main__":
    webview.create_window(
        "Analizador de audio", os.path.join(BASE, "web", "index.html"),
        js_api=Api(), width=1180, height=720, min_size=(760, 600), maximized=True)
    webview.start()
