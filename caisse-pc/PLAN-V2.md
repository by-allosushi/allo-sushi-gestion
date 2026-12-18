# Caisse Allo Sushi — version 2 (plan de construction)

Décision du gérant (15/12/2026) : construire **toute** l'application d'un bloc, d'après la maquette validée
(https://claude.ai/artifact/WwVzshExMd6dHUddwTYb4P — source : `/mnt/project-files/caisse-maquettes/maquette.html`),
sans essai intermédiaire en parallèle. Qualité d'abord, pas de date imposée. Livrables installables :

1. **Windows** : `Allo Sushi Caisse Setup.exe`, installable sur n'importe quel PC Windows 10/11 (64 bits).
   Au premier lancement : « Ce PC est la caisse principale » (serveur + données locales) ou « Se connecter à la caisse du resto » (poste secondaire, trouve le serveur tout seul).
2. **Android** (tablettes et téléphones) : APK qui trouve la caisse sur le Wi-Fi et l'ouvre en plein écran (serveur, cuisine, tablette client).

## Architecture

- `serveur/` : Node.js sans dépendance (inchangé dans l'esprit) : journal + photo sur disque, SSE, ESC/POS, synchro Firestore.
- `public/` : application unique (FR/AR/EN), écrans selon le rôle de l'employé connecté.
- `bureau/` : Electron (main.js) qui lance le serveur dans le même processus, fenêtre propre, icône près de l'horloge,
  démarrage avec Windows, instance unique ; electron-builder NSIS (pare-feu ouvert par l'installateur).
- `android/` : Capacitor (page de démarrage qui cherche la caisse sur le réseau local, puis l'ouvre).
- Construction des installateurs : GitHub Actions (`.github/workflows/caisse-installateurs.yml`), publiés en Release GitHub.
- Découverte de la caisse : `GET /api/ping` sur le sous-réseau (+ adresse mémorisée).

## Options (numéros de la maquette) — état

Légende : ☐ à faire · ☑ fait

### Base
- ☑ Rôles : caissier, serveur, cuisine, responsable, admin ; menus selon le rôle
- ☑ Langue fixée dans la fiche employé (FR/AR/EN) — 4
- ☑ PIN, droits, PIN refait par le gérant — 60
- ☑ Message du jour à la connexion — 53
- ☑ Ouverture du service : matériel vérifié, check-list, fond de caisse, températures — 50, 54, 55, 14
- ☑ Mode formation — 32
- ☑ Logo, thème clair/sombre, taille du texte — 4

### Salle et commande
- ☑ Plan de salle dessiné (positions, formes, zones), couleurs d'état, temps passé — 2
- ☑ Regrouper des tables — 38 ; transfert de table — 39
- ☑ Réservations — 30 ; liste d'attente — 63
- ☑ Photos, recherche, favoris/top, catégories — 1 ; photos prises à la tablette — 65
- ☑ Choix des formules, suppléments, demi-portion, notes rapides — 5, 1
- ☑ Envoi en plusieurs temps (suite) — 40 ; commande programmée — 5
- ☑ Allergies (fiche client + allergènes des plats) — 41 ; notes client — 29 ; anniversaire — 64
- ☑ Plat du jour — 56 ; suggestion boisson — 57 ; happy hour / menu du jour — 23
- ☑ Plat épuisé partout — 12 ; épuisé automatique si stock à zéro (branché quand le stock existe) — 52

### Encaissement et clôture
- ☑ Espèces/TPE/BaridiMob/crédit, rendu de monnaie, tiroir — 6
- ☑ Partage (parts égales, par plats) ; remise/offert/repas du personnel avec accord responsable + raison — 9, 10
- ☑ Codes promo / bons cadeaux — 24 ; pourboire à part — 27 ; ticket FR/AR — 26 ; réimpression — 6
- ☑ Crédit clients avec plafond, relevé — 8 ; entreprises : facture NIF/RC, « comme d'habitude », facture mensuelle — 48, 49
- ☑ Clôture : comptage des billets, écart, tiroir sans vente — 14, 62 ; rapport sur le téléphone (Firebase) — 31
- ☑ Historique des actions — 61

### Cuisine et service
- ☑ Écrans cuisine : couleurs selon délai, son, gros texte, alerte retard — 3, 22 ; annonce vocale — 51
- ☑ Répartition des bons au cuisinier le moins chargé, réaffectation — 37
- ☑ Bon à refaire (perte) — 43 ; pause d'un poste saturé — 58 ; ordre de lancement — 42
- ☑ Passe + appel du serveur sur son téléphone — 17 ; écran TV des commandes prêtes — 66
- ☑ Bon papier cuisine/bar lisible (étape 0)

### Livraison et clients
- ☑ Fiche client par téléphone, refaire la dernière commande — 7, 19
- ☑ Zones et prix, livreurs, argent à rendre — 7 ; heure de retrait annoncée — 20 ; emballages comptés — 11
- ☑ Fidélité (points) — 25

### Commandes des clients
- ☑ Tablette à table (mode client) — 33 ; QR sur la table — 34 ; suivi + avis — 44
- ☑ Site internet (commande livraison/emporter, réservation) via Firebase — 35 ; arrêt en 1 clic — 59
- ☑ Arrivée en caisse : envoi direct / validation serveur / appel de confirmation — 36
- ☑ Écran tourné vers le client — 16

### Gérant
- ☑ Tableau en direct (CA, serveurs, temps cuisine, top plats) — 21, 15 ; objectif du jour en % pour l'équipe — 45
- ☑ Prévision du lendemain — 46 ; voyant hors ligne — 47 ; sauvegarde clé USB — 18 ; reprise après coupure — 13

### Installation
- ☑ Setup.exe (n'importe quel PC) ; poste principal / secondaire
- ☑ APK Android (tablettes, téléphones)
- ☑ Reprise des données de la version 1 (C:\AlloSushi\caisse\donnees)

Exclu : n° 28 (pointage : pointeuse ZKBio, plus tard).
