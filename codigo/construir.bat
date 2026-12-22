@echo off
rem Vuelve a crear "Analizador de Audio.exe" despues de cambiar el codigo.
setlocal
cd /d "%~dp0"
set "PY=%USERPROFILE%\Desktop\Try\Python312\python.exe"
if not exist "%PY%" set "PY=python"
set "VENV=%LOCALAPPDATA%\Temp\analizador-audio-venv"
if defined ANALIZADOR_VENV set "VENV=%ANALIZADOR_VENV%"
if not exist "%VENV%\Scripts\python.exe" "%PY%" -m venv "%VENV%" || goto error
"%VENV%\Scripts\python.exe" -m pip install -q --disable-pip-version-check pywebview==6.2.1 pyinstaller==6.22.3 || goto error
"%VENV%\Scripts\python.exe" -m PyInstaller --noconfirm --clean --log-level WARN --onefile --windowed ^
  --name "Analizador de Audio" --icon "%~dp0icono.ico" --add-data "%~dp0web;web" ^
  --exclude-module numpy --exclude-module PIL --exclude-module tkinter ^
  --distpath "%~dp0.." --workpath "%TEMP%\analizador-audio-build" --specpath "%TEMP%\analizador-audio-build" analizador.py || goto error
echo Listo.
exit /b 0
:error
echo No se pudo construir. Si el programa esta abierto, cierralo y prueba de nuevo.
exit /b 1
