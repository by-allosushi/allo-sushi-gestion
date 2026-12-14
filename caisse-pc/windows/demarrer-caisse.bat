@echo off
rem Allo Sushi - Caisse maison : lance le serveur de caisse et le relance tout seul s'il s'arrete.
title Caisse Allo Sushi - NE PAS FERMER pendant le service
chcp 65001 >nul
cd /d "%~dp0.."
set NODE=node\node.exe
if not exist "%NODE%" set NODE=node
:boucle
"%NODE%" serveur\index.js
echo.
echo La caisse s'est arretee. Redemarrage dans 3 secondes...
timeout /t 3 /nobreak >nul
goto boucle
