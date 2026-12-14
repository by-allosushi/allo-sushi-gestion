@echo off
rem Allo Sushi - ouvre l'ecran de caisse ; lance d'abord le serveur s'il ne tourne pas.
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing http://localhost:8080/api/ping -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  start "Caisse Allo Sushi" /min "%~dp0demarrer-caisse.bat"
  timeout /t 3 /nobreak >nul
)
start "" http://localhost:8080
