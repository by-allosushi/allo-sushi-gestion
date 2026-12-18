# Allo Sushi — Gestion

Application web de gestion du restaurant Allo Sushi (caisse, dépenses, pointage, paie, stock cuisine, chiffre d'affaires Resto Pro).
En ligne : https://by-allosushi.github.io/allo-sushi-gestion/ (GitHub Pages). Données : Firebase Firestore (projet `allo-sushi-project`).

## Organisation des fichiers

| Fichier | Contenu |
|---|---|
| `index.html` | Les écrans (HTML) et le numéro de version `APP_VERSION` |
| `css/style.css` | L'apparence (couleurs, mise en page) |
| `img/guide/` | Les photos du guide SOP Stock |
| `js/socle.js` | Démarrage Firebase, compteur de lectures, mise à jour automatique des téléphones |
| `js/connexion.js` | Connexion (Firebase Authentication), autorisations, accueil, Utilisateurs, sauvegarde, outils communs |
| `js/caisse.js` | Rubrique Caisse |
| `js/pointage-paie.js` | Rubrique Pointage et paie |
| `js/fiche-paie.js` | Rubrique Ma fiche de paie (vue employé) |
| `js/carnet.js` | Rubrique Carnet (privé) |
| `js/restopro.js` | Rubrique CA Resto Pro |
| `js/depenses.js` | Rubrique Dépenses et archivage automatique |
| `js/cuisine-stock.js` | Saisie des cuisiniers, SOP Stock, magasinier, inventaire |
| `js/caisse-maison.js` | Rubrique Caisse maison (rapports Z envoyés par la caisse du PC) |
| `caisse-pc/` | **Caisse maison** : programme du PC du restaurant (hors ligne), voir `caisse-pc/LISEZMOI.md` |
| `firestore.rules` | Règles de sécurité Firestore (copie de ce qui est publié dans la console Firebase) |

Les fichiers `js/` sont chargés dans cet ordre par `index.html`. Ce sont des scripts classiques (pas d'outil de construction) :
une fonction utilisée au chargement doit être définie dans un fichier chargé avant.

## Version de test

Supprimée le 14/12/2026 à la demande du gérant (dossier `test/`). Le code de « Ma carte » et du coût d'un plat reste dans l'historique Git
(dernier commit avec `test/` : voir `git log -- test/js/carte.js`). Les outils `outils/maj-test.py` et `outils/env-test.js` permettent de la refaire.

## Règles de travail

1. **À chaque mise en ligne, changer `APP_VERSION` dans `index.html`** et la même valeur dans tous les `?v=` des balises
   `<link>` / `<script>` et des images : c'est ce qui fait recharger les téléphones des employés avec les nouveaux fichiers.
2. Faire une sauvegarde avant toute modification importante (bouton « 💾 Télécharger une sauvegarde » dans Utilisateurs).
3. Tester avant de publier ; une modification à la fois, avec un titre clair.
4. Les règles Firestore se modifient dans la console Firebase, puis on met à jour la copie `firestore.rules` ici.

## Sécurité

- Connexion : comptes Firebase Authentication (adresse fabriquée à partir du nom d'utilisateur, `nom@allo-sushi.app`).
  Aucun mot de passe n'est stocké dans la base.
- `roles/{uid}` relie un compte Firebase à un utilisateur de l'application ; l'administrateur gère les comptes.
- Le programme du PC du restaurant (synchronisation Resto Pro) a son propre compte `synchro-pc`, limité aux collections
  `restopro_jours` et `restopro_meta`.
- Chaque employé ne lit que sa propre fiche de paie ; le Carnet est réservé au compte `soufyane`.
- Salaires : `pointage_salaires/employes` (taux, mode de paie, transport, primes, congé), lisible seulement par l'admin
  et le droit Pointage. `pointage_config/employes` garde les noms et postes, lus aussi par la cuisine et par Dépenses.
- Droit Dépenses (depuis le 18/12/2026) : dans le Pointage, il lit seulement les noms des employés et écrit seulement
  les avances venant de Dépenses (`pointage_entries` de kind « avance », source « depenses », montant positif) ;
  ni taux, ni pointages, ni clôtures. Tests des règles : `outils/tests-regles` (`npm install` puis `npm test`, émulateur local).
  Si une ancienne version de l'application réécrit un salaire dans `pointage_config`, l'admin le ramène automatiquement
  dans `pointage_salaires` (fonction `pt_salMove`).
