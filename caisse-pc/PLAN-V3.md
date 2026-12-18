# Allo Sushi Gestion — version 3 (tout ce qui manque, livré d'un bloc)

Décision du gérant (16/12/2026 13h08) : lancer les 16 points d'un bloc, site et livreurs inclus.
Une seule mise à jour fabriquée, avec son accord (« ok mise à jour ») ; d'ici là, commits avec « [skip ci] ».
Montrer chaque module (captures) avant la fabrication.

Légende : ☐ à faire · ◐ en cours · ☑ fait

## C. Technique
- ☑ 12. Clé Android fixe : secret ANDROID_DEBUG_KEYSTORE (à ajouter par le gérant ; fichier dans /mnt/project-files/cle-android/, à supprimer après)
- ☑ 13. Mise à jour automatique : PC (bureau/main.js chercherMaj, releases caisse-v*) + APK (bouton nouvelle version)
- ☐ 14. Essai de restauration de la sauvegarde Firebase (export quotidien → base de test)

## B. Interface unique
- ☑ 10. Une seule liste d'employés (fiche employé du logiciel = référence ; compte de gestion téléphone créé/relié depuis la fiche)
- ☑ 11. Style Stock / RH / Finances aligné sur le logiciel (integre.css)

## A. Modules (dans le logiciel, données locales du PC + envoi Firebase pour le web)
- ☑ 1. Fournisseurs, bons de commande (WhatsApp), réceptions (factures, comptant / à terme), paiements et dettes fournisseurs : js/achats.js (st_fournisseurs, st_bc, st_receptions, st_paiements)
- ◐ 2. Stock complet : js/stocks.js — articles (famille, sous-famille, unité d achat), lieux paramétrables (diminution, qui transfère, qui inventorie, fréquence), seuils + alertes, transferts, sorties, pertes, inventaire, sortie des ventes × fiches. Reste : épuisé auto dans la caisse
- ☑ 3. Fiches techniques + food cost (coût du plat, marge, sortie de stock à la vente)
- ☑ 4. Rentabilité du mois + analyses (CA − achats − salaires − charges)
- ☑ 5. Planning du personnel (semaine)
- ☑ 6. HACCP : températures, DLC, entretien du matériel
- ☑ 7. RH : dossier administratif de l'employé (contrat, pièces, avances)
- ☑ 8. CRM WhatsApp : caisse › Clients › 📣 Fidéliser (anniversaires 7 j, perdus, nouveaux, fidèles, tous ; message modèle {nom} {offre} {points} ; envoi un par un wa.me ; pause 30 j ; « ne veut plus de messages »)
- ☑ 9. Suivi des modifications (qui a changé quoi)

## D. En ligne
- ☐ 15. Site internet + QR (code prêt : pos_enligne ; règles à publier avec accord ; nom de domaine = gérant)
- ☑ 16. Application des livreurs : livreur.html (GitHub Pages, lien secret par livreur, FR/AR, hors ligne) ; caisse › Réglages › Livraison › 📱 Application ; pos_livreurs + pos_livreur_evt (règles à publier)
