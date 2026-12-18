# Caisse maison Allo Sushi (version 2)

Caisse du restaurant qui marche **sans internet** : toutes les données sont sur le PC de la caisse.
Les tablettes, téléphones, écrans cuisine et l'écran TV s'y connectent par le Wi-Fi du resto.
Quand internet revient, le rapport et les ventes partent vers l'application de gestion (Firebase).

## Installer

Les fichiers à installer sont dans les **Releases** du dépôt GitHub (fabriqués automatiquement à chaque modification) :

| Appareil | Fichier |
|---|---|
| PC Windows 10/11 (64 bits) | `Allo-Sushi-Caisse-Setup-<version>-x64.exe` |
| Tablette / téléphone Android | `Allo-Sushi-Caisse-<version>.apk` |

**PC** : ouvrir le Setup, suivre les étapes. Si Windows affiche « Windows a protégé votre ordinateur » : « Informations complémentaires » › « Exécuter quand même ».
Au premier lancement, choisir :
- **Caisse principale** : le PC de la caisse. Il garde les données (`C:\AlloSushi\caisse\donnees`), démarre avec Windows,
  et continue de tourner près de l'horloge quand on ferme la fenêtre. Une seule par restaurant.
- **Poste secondaire** : un autre PC, qui ouvre la caisse principale trouvée sur le réseau.

L'installateur ouvre le pare-feu (port 8080), arrête l'ancienne caisse (version 1) et **reprend ses données**. Les données ne sont jamais effacées à la désinstallation.

**Android** : copier l'APK sur l'appareil, l'ouvrir, autoriser l'installation. L'application trouve la caisse sur le Wi-Fi
(ou on tape l'adresse affichée dans le menu de son nom, sur la caisse). L'écran reste allumé.

## Premiers réglages (menu « Réglages », gérant)

1. **Personnel et droits** : un employé = un nom, un rôle, une langue (français, arabe, anglais), un code provisoire.
2. **Carte et prix** : photos, options et suppléments, formules, allergènes, temps de préparation, emballages.
3. **Plan de salle** : glisser les tables. **QR et tablettes** : imprimer les QR des tables.
4. **Imprimantes** : une par poste (Sushi, Wok, Bar) + caisse ; « Bons en arabe » imprime en image.
5. **Internet / Firebase** : compte de la caisse (créé dans l'application de gestion, Utilisateurs).
6. **Temps d'attente** : le temps de préparation de chaque plat (Carte) sert à l'heure annoncée au client ; le délai du poste ne sert que si le plat n'en a pas. Le délai de trajet de chaque zone (Livraison) s'ajoute pour une livraison. Priorité par canal et alerte de retard au gérant : Réglages › Postes (gérant seul).

Le code du gérant ne peut pas être **000000** (ancien code d'essai) : une caisse qui l'a encore demande au gérant de choisir un nouveau code dès sa prochaine connexion. Il se change aussi à tout moment (menu de son nom › « Changer mon code »).

## Adresses utiles (sur le Wi-Fi du resto)

- `http://<adresse-de-la-caisse>:8080` : la caisse (personnel)
- `/tv` : écran TV des commandes prêtes · `/ecran` : écran tourné vers le client · `/t/<code>` : QR d'une table

## Pour le développeur

- `serveur/` : Node.js sans dépendance (`node serveur/index.js`, variables `CAISSE_PORT`, `CAISSE_DONNEES`). Moteur : `metier.js` + `m-*.js`.
- `public/` : écrans (JS classique, `js/*.js`), traductions `js/i18n.js` (`node outils/i18n-cles.js` liste ce qui manque).
- `bureau/` : programme Windows (Electron, `npm start` ; installateur NSIS par electron-builder).
- `android/` : application Android (Capacitor ; le projet Android est créé à la fabrication).
- Tests : `npm test`. Fabrication : `.github/workflows/caisse-installateurs.yml`.
