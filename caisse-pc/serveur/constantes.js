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
  cuisine:      'Écrans cuisine et passe',
  livraison:    'Livraisons et livreurs',
  reservations: 'Réservations et liste d\'attente',
  tableau:      'Tableau du service avec les montants',
  epuise:       'Marquer un plat épuisé',
  gestion:      'Gestion (carte, salle, personnel, réglages)'
};
const ROLES = {
  admin:      { nom:'Gérant (administrateur)', droits:Object.keys(DROITS) },
  responsable:{ nom:'Responsable', droits:['commande', 'encaisser', 'remise', 'offrir', 'annulerEnvoye', 'annulerCmd', 'rapport', 'tiroir', 'cuisine', 'livraison', 'reservations', 'tableau', 'epuise'] },
  caissier:   { nom:'Caissier',    droits:['commande', 'encaisser', 'remise', 'rapport', 'tiroir', 'cuisine', 'livraison', 'reservations', 'epuise'] },
  serveur:    { nom:'Serveur',     droits:['commande', 'reservations'] },
  cuisine:    { nom:'Cuisinier',   droits:['cuisine', 'epuise'] }
};
const LANGUES = { fr:'Français', ar:'العربية', en:'English' };
const BILLETS = [2000, 1000, 500, 200, 100, 50, 20, 10, 5];

module.exports = { POSTES_DEFAUT, MODES, TYPES, NATURES, SOURCES, ALLERGENES, DROITS, ROLES, LANGUES, BILLETS };
