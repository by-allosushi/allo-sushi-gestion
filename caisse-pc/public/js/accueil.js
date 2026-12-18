'use strict';
/* 🏠 Accueil : la fenêtre principale de chaque employé.
   Une vue globale de TOUTES les rubriques que le gérant lui a attribuées (caisse + gestion : paie, stock, HACCP…).
   Sur un appareil dédié (caisse, écran cuisine, passe), le logiciel s'ouvre directement sur l'écran de travail ;
   le bouton 🏠 ramène toujours ici. */

const DESC_VUES = {
  tableau:'Chiffres du service en direct', salle:'Plan de salle et commandes à table', comptoir:'À emporter, téléphone et livraison',
  passe:'Plats prêts à servir', bons:'Revenir à un bon en cours', cuisine:'Écran cuisine (KDS)', resas:'Réservations et liste d\'attente',
  clients:'Fichier clients, crédit et fidélité', tresorerie:'Argent : remises à confirmer, avances, trésorerie', cloture:'Fond de caisse, comptage et Z', gestion:'Carte, salle, imprimantes, réglages',
  gestionWeb:'Relier la gestion à cet appareil'
};
const DESC_G = {
  sopstock:'Inventaire et fiches de service cuisine', fiches:'Recettes et coût des plats', stocks:'Stock et inventaire par lieu', achats:'Fournisseurs, bons de commande, réceptions',
  rhEmployes:'Fiches des employés', rhAcces:'Codes et droits d\'accès', pointage:'Pointage et calcul de la paie', planning:'Horaires de la semaine', paie:'Mes fiches de paie',
  users:'Comptes des téléphones', haccp:'Températures, DLC, entretien', depenses:'Dépenses du jour', caissemaison:'Chiffres du jour à distance', rentab:'Rentabilité du mois', dettes:'Carnet privé'
};
/* Usage de l'appareil (réglé une fois par le gérant) : la page qui s'ouvre après la connexion */
const USAGES = [
  ['perso', '🏠', 'Accueil (téléphone, PC du bureau)', 'accueil'],
  ['caisse-salle', '🪑', 'Caisse du service à table', 'salle'],
  ['caisse-comptoir', '🛍', 'Caisse emporter et livraison', 'comptoir'],
  ['kds', '🔥', 'Écran cuisine (KDS)', 'cuisine'],
  ['passe', '🔔', 'Écran de la passe', 'passe']
];
const usageAppareil = ()=>ls.get('usageAppareil', 'perso');
/* page d'ouverture : celle de l'appareil si l'employé y a droit, sinon l'accueil */
/* lot 3 : bloc « Tiroir-caisse de cet appareil » (gérant) */
function blocCaisseAppareil(){
  const k = S.moi.caisseAppareil || '';
  const imps = S.cfg.imprimantes || [], role = { C1:'caisse-salle', C2:'caisse-comptoir' }[k];
  const sansImp = k && !imps.some(i=>(i.roles || []).includes(role));
  return '<label class="l" style="margin-top:14px">🗄 ' + T('Tiroir-caisse de cet appareil') + '</label><div class="cats">' +
    [['', T('Pas une caisse')], ['C1', nomCaisse('C1')], ['C2', nomCaisse('C2')]].map(([v, t])=>'<span class="cat ' + (v === k ? 'on' : '') + '" data-a="caisseAppareil" data-v="' + v + '">' + esc(t) + '</span>').join('') + '</div>' +
    '<p class="mut">' + T('Chaque paiement, sortie d\'espèces et ouverture du tiroir est noté sur la caisse de l\'appareil, et c\'est son tiroir qui s\'ouvre. Chaque tiroir est compté à part à la clôture. Tant qu\'aucun appareil n\'est déclaré, il n\'y a qu\'un tiroir.') + '</p>' +
    (sansImp ? '<div class="alerte o">⚠ ' + T('Aucune imprimante n\'ouvre le tiroir de la {c} : Réglages › Imprimantes, cochez « {r} » sur l\'imprimante reliée à ce tiroir.', { c:nomCaisse(k), r:T(k === 'C1' ? 'Caisse 1 : tickets et tiroir' : 'Caisse 2 : tickets et tiroir') }) + '</div>' : '');
}
function vueDepart(){
  const u = USAGES.find(x=>x[0] === usageAppareil()) || USAGES[0];
  const v = u[3];
  return v !== 'accueil' && VUES[v] && (!VUES[v].montre || VUES[v].montre()) ? v : 'accueil';
}

VUES.accueil = {
  ic:'🏠', t:'Accueil', montre:()=>!!S.moi,
  rendre(){
    const nav = vuesNav().filter(v=>v !== 'accueil');
    const natives = nav.filter(v=>!RUBRIQUES_G[v]);
    const badge = (v)=>{ const n = VUES[v].badge ? VUES[v].badge() : 0; return n ? '<span class="tag r">' + n + '</span>' : ''; };
    const tuile = (attrs, ic, t, d, b)=>'<div class="bloc tuile" ' + attrs + '><div class="ic">' + ic + '</div><div class="f1"><b>' + esc(T(t)) + '</b> ' + (b || '') + '<div class="mut">' + esc(T(d || '')) + '</div></div></div>';
    const moi = S.moi, auj = new Date();
    const chk = (moi.checklist || []).length ? (moi.checklistFaite ? '<span class="tag v">✅ ' + T('Check-list faite') + '</span>' : '<span class="tag o" data-a="refaireChecklist" style="cursor:pointer">📋 ' + T('Check-list à faire') + '</span>') : '';
    let h = '<div class="accueil"><div class="lig" style="margin-bottom:10px"><div><h2 style="margin:0">👋 ' + T('Bonjour') + ' ' + esc(moi.nom) + '</h2><div class="mut">' + esc(roleNom(moi.role)) + (moi.poste ? ' · ' + esc(nomPoste(moi.poste) || moi.poste) : '') + ' · ' + auj.toLocaleDateString(LANGUE === 'ar' ? 'ar-DZ' : LANGUE === 'en' ? 'en-GB' : 'fr-FR', { weekday:'long', day:'numeric', month:'long' }) + '</div></div>' + chk + '</div>';
    // le travail
    if(natives.length) h += '<p class="titre">' + T('Mon travail') + '</p><div class="tuiles">' + natives.map(v=>tuile('data-a="vue" data-v="' + v + '"', VUES[v].ic, VUES[v].t, DESC_VUES[v], badge(v))).join('') + '</div>';
    // la gestion : une tuile par fonction autorisée (fiche de paie, inventaire…)
    const g = [];
    for(const r of Object.keys(RUBRIQUES_G)) if(VUES[r].montre()) for(const [k, ic, t] of gOnglets(r)) g.push(tuile('data-a="accueilG" data-v="' + r + '" data-o="' + k + '"', ic, t, DESC_G[k]));
    if(g.length) h += '<p class="titre" style="margin-top:14px">' + T('Gestion') + '</p><div class="tuiles">' + g.join('') + '</div>';
    // moi
    h += '<p class="titre" style="margin-top:14px">' + T('Moi') + '</p><div class="tuiles">' +
      ((moi.taches || []).length || (moi.checklist || []).length ? tuile('data-a="mesTaches"', '📋', 'Mes tâches', (moi.taches || []).length + ' ' + T('tâche(s)')) : '') +
      tuile('data-a="changerCode"', '🔑', 'Changer mon code', 'Code personnel, ne le donnez à personne') +
      (droit('reglages') ? tuile('data-a="usageAppareil"', '🖥', 'Cet appareil', (USAGES.find(x=>x[0] === usageAppareil()) || USAGES[0])[2]) : '') +
      tuile('data-a="deconnexion"', '⏻', 'Se déconnecter', '') + '</div></div>';
    return h;
  }
};
Object.assign(A, {
  accueilG(r, el){ fermerTout(); S.vue = r; S.ui = { gOnglet:el.dataset.o }; ls.set('vue', r); rendre(); },
  refaireChecklist(){ if(window.checklistDebut) checklistDebut(true); },
  usageAppareil(){
    const u = usageAppareil();
    ouvrir(entete('🖥 ' + T('Cet appareil'), T('Page qui s\'ouvre après la connexion, sur cet appareil seulement')) + '<div class="mb"><div class="choix" style="grid-template-columns:1fr">' +
      USAGES.map(([k, ic, t])=>'<div class="ch ' + (k === u ? 'on' : '') + '" data-a="usageChoix" data-v="' + k + '">' + ic + ' ' + esc(T(t)) + '</div>').join('') + '</div>' +
      blocCaisseAppareil() +
      (u === 'kds' ? '<label class="l" style="margin-top:10px">' + T('Poste de cet écran') + '</label><div class="cats">' + (S.cfg.postes || []).map(p=>'<span class="cat ' + (ls.get('poste', '') === p.id ? 'on' : '') + '" data-a="usagePoste" data-v="' + p.id + '">' + esc(nomPoste(p.id)) + '</span>').join('') + '</div>' : '') +
      '<p class="mut" style="margin-top:12px">' + T('Chaque employé garde ses propres droits : s\'il n\'a pas accès à cette page, il arrive sur son accueil. Le bouton 🏠 ramène toujours à l\'accueil.') + '</p>' +
      '<p class="mut">' + T('Tickets : dans Réglages › Imprimantes, cochez « Tickets du service à table » sur l\'imprimante de la caisse salle, et « Tickets emporter et livraison » sur celle de l\'autre caisse.') + '</p></div>');
  },
  usageChoix(k){ ls.set('usageAppareil', k); fermer(); toast(T('Enregistré')); A.usageAppareil(); },
  /* lot 3 : déclarer cet appareil Caisse 1, Caisse 2 ou aucune (le tiroir qui s'ouvre est celui de la caisse qui encaisse) */
  async caisseAppareil(k){
    const u = USAGES.find(x=>x[0] === usageAppareil()) || USAGES[0];
    const r = await act('appareil/caisse', { caisse:k, nom:T(u[2]) + ' · ' + (navigator.platform || '').slice(0, 20) }, T('Enregistré'));
    if(r){ fermer(); await recharger(true); A.usageAppareil(); }
  },
  usagePoste(k){ ls.set('poste', k); fermer(); toast(T('Enregistré')); A.usageAppareil(); }
});
