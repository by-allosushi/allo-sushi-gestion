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
| `firestore.rules` | Règles de sécurité Firestore (copie de ce qui est publié dans la console Firebase) |
| `firestore-test.rules` | Règles du projet de test `allo-sushi-test` : PIN cachés, niveaux SOP Stock réservés à l'admin, suppressions tracées, Ma carte |

Les fichiers `js/` sont chargés dans cet ordre par `index.html`. Ce sont des scripts classiques (pas d'outil de construction) :
une fonction utilisée au chargement doit être définie dans un fichier chargé avant.

## Version de test

Adresse : https://by-allosushi.github.io/allo-sushi-gestion/test/ (bandeau rouge « VERSION DE TEST »).

- Branchée sur le projet Firebase **allo-sushi-test** : copie **anonymisée** des données (noms remplacés par « Employé N »,
  salaires fictifs, codes PIN neutralisés ; sans Carnet ni fiches de paie). Les règles de sécurité sont les mêmes.
- Le dossier `test/` est **fabriqué**, ne jamais le modifier à la main : `python3 outils/maj-test.py [dossier_source]`
  copie l'application, remplace la configuration Firebase et ajoute `outils/env-test.js`
  (mémoire du navigateur séparée de la vraie application + bandeau rouge).
- Démarche : chaque nouveauté est d'abord publiée dans `test/`, validée par le gérant, puis seulement recopiée à la racine.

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
  et les droits Pointage / Dépenses. `pointage_config/employes` garde les noms et postes, lus aussi par la cuisine.
  Si une ancienne version de l'application réécrit un salaire dans `pointage_config`, l'admin le ramène automatiquement
  dans `pointage_salaires` (fonction `pt_salMove`).
