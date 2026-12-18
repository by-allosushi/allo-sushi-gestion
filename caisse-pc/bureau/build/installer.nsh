; Allo Sushi Gestion (ex Allo Sushi Caisse) : réglages Windows faits pendant l'installation (en administrateur)
!macro customInstall
  ; Pare-feu : les tablettes, téléphones et écrans cuisine doivent joindre la caisse (port 8080)
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Caisse Allo Sushi"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Caisse Allo Sushi" dir=in action=allow protocol=TCP localport=8080 profile=any'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Caisse Allo Sushi" dir=in action=allow program="$INSTDIR\Allo Sushi Gestion.exe" profile=any'
  ; Ancienne caisse (version 1, lancée par une tâche planifiée) : arrêtée et retirée. Ses données sont reprises telles quelles.
  nsExec::Exec 'schtasks /End /TN "Caisse Allo Sushi"'
  nsExec::Exec 'schtasks /Delete /TN "Caisse Allo Sushi" /F'
  ; Dossier des données (le même pour tous les comptes Windows du PC)
  CreateDirectory "C:\AlloSushi\caisse\donnees"
  nsExec::Exec 'icacls "C:\AlloSushi\caisse" /grant *S-1-5-32-545:(OI)(CI)M /T /C /Q'
!macroend

!macro customUnInstall
  ; Les données (C:\AlloSushi\caisse\donnees) ne sont JAMAIS effacées à la désinstallation.
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Caisse Allo Sushi"'
!macroend
