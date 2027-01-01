@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo The .venv Python environment was not found. Open this folder in VS Code and select its Python environment.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" penguinmod_bridge.py
pause
