# Allo Sushi - Caisse maison : installation sur le PC Windows du restaurant
# Clic droit sur ce fichier > "Exécuter avec PowerShell" (une seule fois, avec internet).
# Ce que fait ce script :
#   1. copie le programme dans C:\AlloSushi\caisse (les données de caisse restent dans C:\AlloSushi\caisse\donnees) ;
#   2. télécharge Node.js (le moteur du programme) dans ce dossier, sans rien installer d'autre sur le PC ;
#   3. autorise les tablettes à se connecter (pare-feu Windows, port 8080) ;
#   4. lance la caisse automatiquement à chaque démarrage du PC ;
#   5. met un raccourci "Caisse Allo Sushi" sur le bureau.
# Relancer ce script plus tard = mise à jour du programme (les données ne sont jamais effacées).

$ErrorActionPreference = 'Stop'
$cible = 'C:\AlloSushi\caisse'
$source = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$port = 8080

# Droits administrateur (nécessaires pour le pare-feu)
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Write-Host 'Relance avec les droits administrateur...'
  Start-Process powershell -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$($MyInvocation.MyCommand.Path)`""
  exit
}

Write-Host ''
Write-Host '=== Installation de la caisse Allo Sushi ===' -ForegroundColor Cyan

# 1. Copie du programme (sans toucher aux données)
New-Item -ItemType Directory -Force -Path $cible | Out-Null
foreach ($d in @('serveur', 'public', 'windows')) {
  New-Item -ItemType Directory -Force -Path (Join-Path $cible $d) | Out-Null
  Copy-Item -Path (Join-Path $source "$d\*") -Destination (Join-Path $cible $d) -Recurse -Force
}
Copy-Item -Path (Join-Path $source 'LISEZMOI.md') -Destination $cible -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path (Join-Path $cible 'donnees') | Out-Null
Write-Host '1/5 Programme copié dans' $cible

# 2. Node.js portable (version LTS la plus récente)
$nodeExe = Join-Path $cible 'node\node.exe'
if (-not (Test-Path $nodeExe)) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $index = Invoke-RestMethod 'https://nodejs.org/dist/index.json'
  $v = ($index | Where-Object { $_.lts -and ($_.files -contains 'win-x64-zip') } | Select-Object -First 1).version
  $zip = Join-Path $env:TEMP "node-$v-win-x64.zip"
  Write-Host "2/5 Téléchargement de Node.js $v ..."
  Invoke-WebRequest "https://nodejs.org/dist/$v/node-$v-win-x64.zip" -OutFile $zip
  Expand-Archive -Path $zip -DestinationPath (Join-Path $cible 'node-tmp') -Force
  Move-Item -Path (Join-Path $cible "node-tmp\node-$v-win-x64") -Destination (Join-Path $cible 'node') -Force
  Remove-Item (Join-Path $cible 'node-tmp') -Recurse -Force
  Remove-Item $zip -Force
} else { Write-Host '2/5 Node.js déjà présent' }

# 3. Pare-feu : les tablettes du Wi-Fi peuvent joindre la caisse
if (-not (Get-NetFirewallRule -DisplayName 'Caisse Allo Sushi' -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName 'Caisse Allo Sushi' -Direction Inbound -Protocol TCP -LocalPort $port -Action Allow -Profile Any | Out-Null
}
Write-Host '3/5 Pare-feu ouvert sur le port' $port

# 4. Démarrage automatique (tâche planifiée à l'ouverture de session, fenêtre réduite)
$bat = Join-Path $cible 'windows\demarrer-caisse.bat'
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c start `"Caisse Allo Sushi`" /min `"$bat`""
$trigger = New-ScheduledTaskTrigger -AtLogOn
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Days 0)
Register-ScheduledTask -TaskName 'Caisse Allo Sushi' -Action $action -Trigger $trigger -Settings $settings -RunLevel Limited -Force | Out-Null
Write-Host '4/5 Démarrage automatique réglé'

# 5. Raccourci sur le bureau : ouvre la caisse dans le navigateur (et la lance si besoin)
$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Caisse Allo Sushi.lnk'))
$lnk.TargetPath = Join-Path $cible 'windows\ouvrir-caisse.bat'
$lnk.WorkingDirectory = $cible
$lnk.IconLocation = 'shell32.dll,43'
$lnk.Save()
Write-Host '5/5 Raccourci "Caisse Allo Sushi" créé sur le bureau'

# Arrêter une ancienne version qui tourne, puis lancer la nouvelle
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*AlloSushi\caisse*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Start-Sleep -Seconds 1
Start-Process 'cmd.exe' -ArgumentList "/c start `"Caisse Allo Sushi`" /min `"$bat`""
Start-Sleep -Seconds 3
Start-Process (Join-Path $cible 'windows\ouvrir-caisse.bat')

$ips = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' }).IPAddress
Write-Host ''
Write-Host 'Installation terminée.' -ForegroundColor Green
Write-Host 'Sur les tablettes et téléphones (même Wi-Fi), ouvrez :' -ForegroundColor Green
foreach ($ip in $ips) { Write-Host "   http://${ip}:$port" -ForegroundColor Yellow }
Write-Host ''
Read-Host 'Appuyez sur Entrée pour fermer'
