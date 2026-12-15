# Notes du projet Allo sushi (point de reprise)

Mis à jour le 15/12/2026. Ce fichier résume où en est le programme de gestion, pour pouvoir reprendre le travail plus tard sans tout réexpliquer.

## 1. L'objectif

- Allo sushi : restaurant de sushi à Mostaganem (Algérie), sur place, à emporter et livraison, 8 à 12 employés, monnaie DA.
- But : un programme **tout-en-un** pour gérer le resto : caisse maison (commande, encaissement, envoi en cuisine), stock par fiches techniques, fournisseurs, coûts, personnel, SOP, HACCP, réservations, livraisons, puis commande en ligne (site + QR).
- **Échéance décidée le 14/12/2026 : tout le code livré avant le 31/12/2026.**
- Le programme est en ligne sur GitHub Pages (`by-allosushi.github.io/allo-sushi-gestion`), avec les données dans Firebase Firestore (projet `allo-sushi-project`, plan Blaze).

## 2. Ce qui a été fait

### Application de gestion (en ligne)
Rubriques en service : Caisse, Dépenses, Pointage et paie (ZKBio), Ma fiche de paie, CA Resto Pro (synchro PC), SOP Stock cuisine + magasinier, Carnet privé, Utilisateurs, et maintenant Caisse maison.

### Travaux récents (14/12/2026)
| PR | Ce qui a changé |
|----|-----------------|
| #27, #28 | Connexion et démarrage plus rapides. |
| #29 | **Sécurité corrigée en ligne** : droits SOP Stock réservés au gérant, suppressions (Caisse, Dépenses, Pointage) tracées dans « suppressions » et visibles dans Utilisateurs, journal des dépenses en ajout seul pour les non-admins. Version de test (`/test`) retirée du site. Règles Firebase publiées. |
| #30 | **Codes PIN retirés de SOP Stock** : chaque cuisinier a son propre compte. |
| #31 | **Caisse maison v1** fusionnée (dossier `caisse-pc/`), règles Firebase `pos_*` publiées. |

### Caisse maison v1 (PR #31)
- Tourne sur le PC Windows du resto, **même sans internet** ; tablettes et téléphones s'y connectent par le Wi-Fi.
- Commandes par caisse et serveurs (salle, emporter, livraison), écrans cuisine Sushi / Wok / Bar, écran passe.
- Encaissement : espèces, TPE, BaridiMob, crédit client, partage d'addition.
- Remises, annulations, offerts, repas du personnel avec motif et accord d'un responsable.
- Rapport Z, impression réseau ESC/POS sur la Xprinter (file d'attente si l'imprimante est éteinte).
- Résiste aux coupures de courant, envoie les données à Firebase quand internet revient.
- 11 tests automatiques OK (`cd caisse-pc && npm test`).

### Autres
- Sauvegarde automatique quotidienne de Firestore active depuis le 14/12/2026.

## 3. Décisions prises

- **Resto Pro garde l'encaissement** pendant l'essai. La caisse maison tourne en parallèle ; on bascule seulement après un essai côte à côte réussi.
- **Routage cuisine** : crispy, rolls, box et **burgers → poste Sushi** ; nems, gyoza, nouilles → poste Wok ; boissons → Bar. (Dans la carte actuelle les burgers sont encore sur Wok : à corriger.)
- Coupures internet fréquentes : la caisse fonctionne en local sur le PC du resto.
- Codes PIN de SOP Stock supprimés (comptes individuels à la place).
- Version de test supprimée du site ; son code (dont « Ma carte » et le coût d'un plat) reste dans l'historique Git, avant le commit `2795863`.
- Rien ne doit être installé sur le portable de travail du gérant : l'installation se fait sur le PC du resto (celui de Resto Pro).

## 4. Fichiers importants

| Fichier / dossier | Rôle |
|-------------------|------|
| `index.html`, `css/style.css` | Application de gestion (page unique). |
| `js/socle.js`, `js/connexion.js` | Base commune et connexion des utilisateurs. |
| `js/caisse.js`, `js/depenses.js`, `js/pointage-paie.js`, `js/fiche-paie.js`, `js/restopro.js`, `js/cuisine-stock.js`, `js/carnet.js` | Une rubrique par fichier. |
| `js/caisse-maison.js` | Rubrique « Caisse maison » (rapports Z envoyés par le PC). |
| `firestore.rules` | Règles de sécurité Firebase (à republier après chaque changement). |
| `sauvegarde.html` | Page de sauvegarde des données. |
| `caisse-pc/` | Programme de caisse du PC : `serveur/` (logique, stockage, impression, synchro), `public/` (écrans), `tests/`, `windows/installer-caisse.ps1` (installation), `LISEZMOI.md`. |
| `caisse-pc/serveur/carte-initiale.json` | Carte de départ reprise de Resto Pro. |

## 5. Ce qui reste à faire

### En attente du gérant
- Donner l'**adresse IP de la Xprinter XP-A260M**.
- **Installer la caisse sur le PC du resto** : AnyDesk + Claude Remote Control sur ce PC.
- **Ouvrir SOP Stock** pour vérifier que tout marche après le retrait des PIN.
- Réponses encore manquantes : livreurs, paiement, licence Resto Pro.

### Programme (avant le 31/12/2026)
- Corriger le poste des burgers (Sushi) dans la carte de la caisse.
- Essai sur la vraie imprimante et le PC du resto, puis essai côte à côte avec Resto Pro.
- Reprendre « Ma carte » + coût d'un plat / food cost depuis l'historique Git.
- Stock complet avec seuils, fournisseurs, bons de commande / réception.
- Tableau de rentabilité mensuel, planning prévisionnel.
- SOP, HACCP (avec entretien du matériel), réservations de table, suivi du crédit client.
- En dernier si le temps le permet : QR, site, app livreurs, fidélité.

### Plus tard (janvier ou selon le gérant)
- Nouvelle carte après Ramadan, zones de livraison, nom de domaine, achats (tablettes, onduleur).

## 6. Problèmes en cours

- La caisse maison **n'a pas encore été testée** sur la vraie Xprinter ni sur le PC du resto.
- Les **modifications** (pas les suppressions) ne sont pas encore tracées.
- **Aucune restauration de sauvegarde testée** pour l'instant.
- Coupures de courant fréquentes et **pas d'onduleur**.
- Les postes cuisine de la carte initiale ont été devinés : à faire confirmer par le gérant.

## Liens utiles
- Plan du programme : https://claude.ai/artifact/QezFRinxs8yqLjMYWzDiPn
- Plan final : https://claude.ai/artifact/BBunP2fyL5Gj4KZEc3qMp6
- Questionnaire rempli : https://claude.ai/artifact/6TB5Gni3Vxigc9M1BCfR8i
- Analyse complète : https://claude.ai/artifact/MHuCuvz8kQo8waXbyPTMiw
