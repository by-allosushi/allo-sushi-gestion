'use strict';
/* Listes de référence de la caisse (noms en français ; l'écran traduit). */
const POSTES_DEFAUT = [
  { id:'sushi', nom:'Sushi', nom_ar:'سوشي', delai:15 },
  { id:'wok',   nom:'Wok',   nom_ar:'ووك',  delai:10 },
  { id:'bar',   nom:'Bar',   nom_ar:'بار',  delai:3 }
];
const MODES = { especes:'Espèces', tpe:'TPE (CIB / Edahabia)', baridimob:'BaridiMob', credit:'Crédit client', bon:'Bon cadeau' };
const TYPES = { salle:'Sur place', emporter:'À emporter', livraison:'Livraison' };
const NATURES = { normal:'Normale', personnel:'Repas personnel', offert:'Offert client', degustation:'Dégustation' };
const SOURCES = { caisse:'Caisse', tablette:'Tablette à table', qr:'QR de la table', site:'Site internet', telephone:'Téléphone' };
const ALLERGENES = { poisson:'Poisson', crustaces:'Crustacés', gluten:'Gluten', soja:'Soja', sesame:'Sésame', lait:'Lait', oeuf:'Œuf', arachide:'Arachide', fruitsCoque:'Fruits à coque', moutarde:'Moutarde', celeri:'Céleri' };

/* Droits : valeurs par défaut selon le rôle ; le gérant peut les changer par personne */
const DROITS = {
  commande:     'Prendre des commandes',
  encaisser:    'Encaisser',
  remise:       'Faire une remise (jusqu\'à la limite)',
  offrir:       'Offrir un plat / repas personnel',
  annulerEnvoye:'Annuler un plat déjà envoyé en cuisine',
  annulerCmd:   'Annuler une commande entière',
  rapport:      'Clôture et rapport de la journée',
  tiroir:       'Ouvrir le tiroir sans vente',
  cuisine:      'Écrans cuisine',
  passeur:      'Passeur : cocher les plats au passe, sortir les commandes',   // lot 5 : séparé du droit « Cuisine »
  livraison:    'Livraisons et livreurs',
  fraisLivraison:'Offrir ou changer les frais de livraison (avec motif)',   // lot 6 : responsable ou gérant, jamais le caissier seul (décision E2 §11.1)
  reservations: 'Réservations et liste d\'attente',
  tableau:      'Tableau du service (chiffres selon « Ce qu\'il voit »)',
  epuise:       'Marquer un plat épuisé',
  // lot 2 : l'ancien droit « Gestion » est découpé en cinq droits séparés
  carte:        'Carte et prix (plats, promotions, happy hour, plat du jour)',
  personnel:    'Personnel et droits',
  reglages:     'Réglages (restaurant, salle, imprimantes, livraison, commandes en ligne…)',
  sauvegardes:  'Sauvegardes',
  journal:      'Rapports et journal des actions'
};
/* Lot 2 : droits qu'un rôle ne peut jamais recevoir, même donnés par le gérant (« paie » = droit de gestion « Pointage et paie ») */
const DROITS_INTERDITS = { responsable:['carte', 'personnel'], caissier:['fraisLivraison'], serveur:['fraisLivraison'], cuisine:['fraisLivraison'], epouse:Object.keys(DROITS) };   // lot 6 : frais de livraison changés par un responsable ou le gérant seulement
const GEST_INTERDITS = { responsable:['pointage'] };
/* Lot 2 : autorisations de lecture. Chaque information est un bloc donné ou retiré par le gérant, par rôle et par employé.
   Le serveur n'envoie jamais à un appareil un bloc qui n'est pas donné. */
const LECTURE = {
  chiffre:     'Chiffre du jour',
  nbCmd:       'Nombre de commandes',
  ticketMoyen: 'Ticket moyen',
  paiements:   'Paiements par moyen',
  especes:     'Espèces attendues',
  fondSorties: 'Fond et sorties',
  pourboires:  'Pourboires',
  remises:     'Remises, offerts, annulations en DA',
  pertesNb:    'Pertes en nombre',
  pertesDA:    'Pertes en DA',
  attente:     'Temps d\'attente et retards',
  passe:       'Attente au passe et temps par cuisinier',
  avis:        'Avis',
  objectif:    'Objectif du jour en %',
  joursPasses: 'Jours passés',
  benefice:    'Bénéfice',
  tresorerie:  'Trésorerie',
  clients:     'Fiches clients complètes',
  export:      'Export'
};
/* Valeurs de départ (le gérant voit tout, toujours) : responsables = chiffres d'exploitation sans aucun montant en DA ;
   caissier = ses commandes et le comptage de son tiroir ; toute l'équipe = objectif du jour en % (jamais le montant) */
const LECTURE_ROLES = {
  responsable:['nbCmd', 'pertesNb', 'attente', 'passe', 'avis', 'objectif'],
  caissier:['objectif'],
  serveur:['objectif'],
  cuisine:['objectif'],
  epouse:[]
};
const ROLES = {
  admin:      { nom:'Gérant (administrateur)', droits:Object.keys(DROITS) },
  responsable:{ nom:'Responsable', droits:['commande', 'encaisser', 'remise', 'offrir', 'annulerEnvoye', 'annulerCmd', 'rapport', 'tiroir', 'cuisine', 'passeur', 'livraison', 'fraisLivraison', 'reservations', 'tableau', 'epuise'] },
  caissier:   { nom:'Caissier',    droits:['commande', 'encaisser', 'remise', 'rapport', 'tiroir', 'cuisine', 'livraison', 'reservations', 'epuise'] },
  serveur:    { nom:'Serveur',     droits:['commande', 'reservations'] },
  cuisine:    { nom:'Cuisinier',   droits:['cuisine', 'epuise'] },
  // lot 8 : l'épouse du gérant confirme avec son propre compte l'argent qu'elle reçoit pour lui ; aucun droit de caisse (décision E3 §12.2)
  epouse:     { nom:'Épouse du gérant (reçoit l\'argent pour lui)', droits:[] }
};
const LANGUES = { fr:'Français', ar:'العربية', en:'English' };
const BILLETS = [2000, 1000, 500, 200, 100, 50, 20, 10, 5];
/* Lot 3 : les deux caisses, chacune avec son tiroir. Caisse 1 = salle (caisse principale), Caisse 2 = emporter, livraison, téléphone (SP4 §2).
   Imprimante qui ouvre le tiroir : rôle « caisse-salle » pour la Caisse 1, « caisse-comptoir » pour la Caisse 2. */
const CAISSES = { C1:'Caisse 1', C2:'Caisse 2' };
/* Lot 8 : registre de l'argent. Comptes, origines possibles d'une sortie d'argent, types de mouvements. */
const COMPTES = { C1:'Caisse 1 (tiroir)', C2:'Caisse 2 (tiroir)', fonds:'Fonds du responsable', transit:'Argent en transit', banque:'Compte bancaire', ccp:'Compte CCP',
  gerant:'Compte du gérant', exterieur:'Sorti du restaurant (dépenses, fournisseurs, salaires)', ecarts:'Écarts', depart:'Soldes de départ' };
const ORIGINES = { tiroir:'Tiroir de la caisse', fonds:'Fonds du responsable', avance:'Avance confiée', banque:'Banque', ccp:'CCP', gerant:'Poche du gérant' };
const TYPES_ARGENT = { remise:'Remise d\'argent', retraitGerant:'Retrait du gérant', apportGerant:'Apport du gérant', depense:'Dépense', achat:'Achat payé comptant',
  fournisseur:'Paiement fournisseur', avance:'Avance sur salaire', salaire:'Salaire', depot:'Dépôt à la banque', avanceConfiee:'Avance confiée à l\'acheteur',
  monnaie:'Monnaie rendue', ecart:'Écart', depart:'Solde de départ', correction:'Correction (opération inverse)', autre:'Autre sortie' };
const ROLE_IMPRIMANTE_CAISSE = { C1:'caisse-salle', C2:'caisse-comptoir' };

module.exports = { POSTES_DEFAUT, MODES, TYPES, NATURES, SOURCES, ALLERGENES, DROITS, ROLES, LANGUES, BILLETS, DROITS_INTERDITS, GEST_INTERDITS, LECTURE, LECTURE_ROLES, CAISSES, ROLE_IMPRIMANTE_CAISSE, COMPTES, ORIGINES, TYPES_ARGENT };
