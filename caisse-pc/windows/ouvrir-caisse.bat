@echo off
rem Allo Sushi - ouvre la caisse dans sa propre fenetre (mode application) ; lance d'abord le serveur s'il ne tourne pas.
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8080/api/ping -TimeoutSec 5 | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  start "Caisse Allo Sushi" /min "%~dp0demarrer-caisse.bat"
  timeout /t 3 /nobreak >nul
)
where msedge >nul 2>nul && (start "" msedge --app=http://localhost:8080 & exit /b 0)
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" --app=http://localhost:8080 & exit /b 0)
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --app=http://localhost:8080 & exit /b 0)
start "" http://localhost:8080
