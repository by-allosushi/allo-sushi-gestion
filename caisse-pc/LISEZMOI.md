# Caisse maison Allo Sushi

Caisse qui tourne **sur le PC Windows du restaurant**, sans internet. Les tablettes et téléphones s'y connectent par le Wi-Fi du resto.
Quand internet est là, les rapports Z et les commandes partent tout seuls vers l'application de gestion (rubrique « Caisse maison »).

## Installer (une fois, avec internet)

1. Sur le PC du resto, télécharger le dossier du programme (GitHub › Code › Download ZIP) et le dézipper.
2. Ouvrir `caisse-pc\windows`, clic droit sur `installer-caisse.ps1` › **Exécuter avec PowerShell**, accepter la question de Windows.
3. Le script copie le programme dans `C:\AlloSushi\caisse`, télécharge Node.js, ouvre le pare-feu (port 8080),
   règle le démarrage automatique et crée le raccourci **Caisse Allo Sushi** sur le bureau.
4. La caisse s'ouvre dans le navigateur : créer le compte administrateur (nom + code PIN).

Pour mettre à jour plus tard : retélécharger le dossier et relancer `installer-caisse.ps1`. **Les données ne sont jamais effacées.**

## Premiers réglages (Gestion)

| Onglet | À faire |
|---|---|
| Personnel | Créer chaque employé avec son code PIN (4 à 6 chiffres) et son rôle : caissier, serveur, cuisine |
| Imprimantes | Adresse IP de la Xprinter (page d'autotest : maintenir FEED à l'allumage), port 9100, cocher les rôles, « Imprimer un test » |
| Réglages et tables | Nombre de tables, frais de livraison, remise maximum sans accord, bons papier par poste |
| Carte | Reprise de Resto Pro (73 articles). Vérifier les prix et le poste (Sushi / Wok / Bar) de chaque catégorie |
| Internet / Firebase | Compte du programme du PC (le même que la synchro Resto Pro), cocher « Envoi activé » |

## Sur les tablettes et téléphones

Ouvrir l'adresse affichée dans Gestion › État du système (ex. `http://192.168.1.20:8080`), puis « Ajouter à l'écran d'accueil ».
Conseil : réserver une adresse IP fixe pour le PC dans la box (sinon l'adresse peut changer).

- **Commandes** : plan de salle, à emporter, livraison (client retrouvé par son téléphone).
- **Cuisine** : choisir le poste (Sushi, Wok ou Bar) une fois ; l'écran reste sur ce poste. Toucher un plat = prêt.
- **Passe** : chaque commande avec un voyant par poste ; « Servie / Remise au livreur » ferme le suivi.
- **Rapport Z** : chiffres du jour, contrôle des remises, annulations et offerts ; « Clôturer la journée » imprime le Z.

## Coupures

- **Internet coupé** : rien ne change au resto. Les envois vers Firebase attendent et partent au retour.
- **Courant coupé** : chaque action est écrite sur le disque tout de suite. Au redémarrage du PC, la caisse se relance
  seule et retrouve toutes les commandes. Un onduleur (PC + box Wi-Fi + imprimante) reste fortement conseillé.
- **Imprimante éteinte** : les bons attendent et sortent dès qu'elle revient (voyant 🖨 orange en haut de l'écran).

## Pour le développeur

- `serveur/` : Node.js sans aucune dépendance. `index.js` (HTTP + flux en direct), `metier.js` (règles), `stockage.js`
  (journal + photo, résistant aux coupures), `impression.js` + `bons.js` (ESC/POS), `synchro.js` (Firestore REST).
- `public/` : l'application des écrans (HTML/CSS/JS sans outil de construction).
- Données : `donnees/etat.json` + `donnees/journal.jsonl`, copies datées dans `donnees/copies/` à chaque clôture.
- Tests : `npm test` (dans `caisse-pc`). Lancer en local : `npm start` puis http://localhost:8080
  (`CAISSE_PORT` et `CAISSE_DONNEES` pour changer le port et le dossier des données).
