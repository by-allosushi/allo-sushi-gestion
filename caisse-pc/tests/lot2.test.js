'use strict';
/* Lot 2 : « Gestion » découpé en droits séparés, autorisations de lecture par blocs (par rôle et par employé), contrôlées par le serveur ;
   fiches clients et ardoise réservées au gérant ; comptage à l'aveugle. Essais E9 n° 1 et 2, E8 (lu dans le code). */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stockage } = require('../serveur/stockage');
const { Metier } = require('../serveur/metier');

function nouveau(){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-lot2-'));
  const s = new Stockage(dir);
  const imprimes = [], diffus = [];
  const M = new Metier(s, { imprimer:(q, d)=>imprimes.push([q, d]), versSync:()=>{}, diffuser:(t, d)=>diffus.push([t, d]) });
  M.premierAdmin('Gérant', '2468');
  const admin = s.liste('staff').find(x=>x.role === 'admin');
  const cree = (nom, role, pin)=>s.get('staff', M.enregistrerStaff(admin, { nom, role, pin }).id);
  const resp = cree('Yacine', 'responsable', '5555'), caissier = cree('Nabil', 'caissier', '4444'), caissier2 = cree('Amine', 'caissier', '4343'), serveur = cree('Sara', 'serveur', '3333');
  const frais = (st)=>s.get('staff', st.id);
  return { dir, s, M, admin, resp, caissier, caissier2, serveur, imprimes, diffus, frais };
}
const unPlat = (M)=>M.s.liste('arts').find(a=>!(a.options || []).some(g=>g.oblig) && !(a.formule || []).length && a.prix > 0);
function vente(M, qui, encaisse){
  const c = M.ajouterLignes(qui, M.creerCmd(qui, { type:'emporter' }).id, [{ art:unPlat(M).id }]);
  const g = M.s.liste('staff').find(x=>x.role === 'admin');
  M.envoyer(qui, c.id); M.cocher(g, { id:c.id }); M.sortie(g, { id:c.id });   // lot 5 : le passeur coche avant la sortie
  return M.payer(encaisse || qui, { id:c.id, mode:'especes' });
}
/* toutes les clés qui portent un montant en DA dans le rapport, le tableau et la prévision */
const CLES_DA = ['ca', 'ticketMoyen', 'parMode', 'parModeReglements', 'parModeBons', 'especesAttendues', 'fond', 'totSorties', 'sorties', 'pourboires', 'pourboiresParServeur',
  'totRemises', 'totAnnul', 'totOfferts', 'totNatures', 'totPertes', 'valeur', 'montant', 'frais', 'livraison', 'credit', 'reglementsCredit', 'ventesBons', 'objectif', 'montantOuvert', 'parHeure', 'attendu', 'ecart', 'total'];
function montants(o, chemin, out){
  out = out || []; chemin = chemin || '';
  if(o && typeof o === 'object') for(const [k, v] of Object.entries(o)){
    if(k === 'lecture') continue;   // la liste des blocs autorisés (vrai / faux), pas un chiffre
    if(CLES_DA.includes(k) && v != null && v !== 0 && !(typeof v === 'object' && !Object.keys(v).length)) out.push(chemin + k);
    montants(v, chemin + k + '.', out);
  }
  return out;
}

test('lot 2 : « Gestion » est découpé en cinq droits ; un responsable ne reçoit jamais carte et prix, personnel ni paie', ()=>{
  const { M, admin, resp, caissier, frais } = nouveau();
  assert.strictEqual(M.droitsDe(frais(resp)).gestion, undefined);
  for(const d of ['carte', 'personnel', 'reglages', 'sauvegardes', 'journal']) assert.strictEqual(M.droitsDe(admin)[d], true, 'le gérant a ' + d);
  const base = { id:resp.id, nom:resp.nom, role:'responsable' };
  assert.throws(()=>M.enregistrerStaff(admin, Object.assign({}, base, { droits:{ carte:true } })), /jamais recevoir le droit « Carte et prix/);
  assert.throws(()=>M.enregistrerStaff(admin, Object.assign({}, base, { droits:{ personnel:true } })), /jamais recevoir le droit « Personnel et droits/);
  assert.throws(()=>M.enregistrerStaff(admin, Object.assign({}, base, { gest:{ pointage:true } })), /jamais recevoir le droit « Pointage et paie/);
  // même écrit directement dans ses données, le droit reste refusé
  M.s.set('staff', resp.id, Object.assign({}, frais(resp), { droits:{ carte:true, personnel:true } }));
  assert.strictEqual(M.droitsDe(frais(resp)).carte, false); assert.strictEqual(M.droitsDe(frais(resp)).personnel, false);
  // un responsable avec « Réglages » ne touche ni à la carte ni au personnel
  M.enregistrerStaff(admin, Object.assign({}, base, { droits:{ reglages:true } }));
  const r = frais(resp);
  M.enregistrerCfg(r, { fraisLivraison:250 });
  assert.throws(()=>M.enregistrerCfg(r, { happyHours:[] }), /Carte et prix/);
  assert.throws(()=>M.enregistrerArt(r, Object.assign({}, unPlat(M), { prix:1 })), /Carte et prix/);
  assert.throws(()=>M.enregistrerStaff(r, { id:caissier.id, nom:'Nabil 2', role:'caissier' }), /Personnel et droits/);
  assert.throws(()=>M.actions(r, {}), /Rapports et journal/);
  // un caissier à qui le gérant donne « Carte et prix » peut changer un prix, mais pas les réglages
  M.enregistrerStaff(admin, { id:caissier.id, nom:caissier.nom, role:'caissier', droits:{ carte:true } });
  M.enregistrerArt(frais(caissier), Object.assign({}, unPlat(M), { prix:999 }));
  assert.throws(()=>M.enregistrerCfg(frais(caissier), { fraisLivraison:0 }), /Réglages/);
});

test('lot 2 : l\'ancien droit « Gestion » d\'un employé est remplacé au démarrage, sans jamais donner carte ni personnel à un responsable', ()=>{
  const { dir, s, M, resp, caissier } = nouveau();
  s.set('staff', resp.id, Object.assign({}, s.get('staff', resp.id), { droits:{ gestion:true }, gest:{ pointage:true, paie:true } }));
  s.set('staff', caissier.id, Object.assign({}, s.get('staff', caissier.id), { droits:{ gestion:true, tiroir:false } }));
  s.del('meta', 'lot2Droits'); s.fermer && s.fermer();
  const s2 = new Stockage(dir), M2 = new Metier(s2, { imprimer:()=>{}, versSync:()=>{}, diffuser:()=>{} });
  const dr = M2.droitsDe(s2.get('staff', resp.id)), dc = M2.droitsDe(s2.get('staff', caissier.id));
  assert.strictEqual(dr.reglages, true); assert.strictEqual(dr.carte, false); assert.strictEqual(dr.personnel, false);
  assert.strictEqual(dc.carte, true); assert.strictEqual(dc.personnel, true); assert.strictEqual(dc.tiroir, false);
  assert.ok(s2.liste('actions').some(a=>/Droit « Gestion » de Yacine découpé/.test(a.quoi)));
  assert.strictEqual(s2.get('staff', resp.id).gest.pointage, false, 'le responsable perd « Pointage et paie »');
  assert.strictEqual(s2.get('staff', resp.id).gest.paie, true, 'il garde « Ma fiche de paie »');
  assert.strictEqual(M2.moiPublic(s2.get('staff', resp.id)).gest.pointage, false);
});

test('lot 2 (essai E9 n° 1) : un responsable avec ses droits par défaut ne reçoit aucun montant', ()=>{
  const { M, admin, resp, caissier, frais } = nouveau();
  const obj = {}; for(let j = 0; j < 7; j++) obj[j] = 50000;
  M.enregistrerCfg(admin, { objectifs:obj });
  M.ouvrirService(caissier, { billets:{ 1000:5 } });
  const c = vente(M, caissier);
  M.remise(admin, { id:M.creerCmd(caissier, { type:'emporter' }).id, type:'pct', val:5, motif:'x' });
  const r = frais(resp);
  const t = M.tableau(r);
  assert.deepStrictEqual(montants(t), [], 'tableau du responsable');
  assert.deepStrictEqual(montants(M.rapportPour(r)), [], 'rapport du responsable');
  assert.deepStrictEqual(montants(M.previsionPour(r)), [], 'prévision');
  assert.strictEqual(M.cfgPour(r).objectifs, undefined, 'le montant de l\'objectif n\'est pas envoyé');
  assert.strictEqual(t.pct, Math.round(c.total * 100 / 50000), 'il voit l\'objectif en %');
  assert.strictEqual(t.R.nbCmd, 1, 'il voit le nombre de commandes');
  // le gérant, lui, voit tout
  assert.strictEqual(M.tableau(admin).R.ca, c.total);
  assert.strictEqual(M.cfgPour(admin).objectifs[1], 50000);
});

test('lot 2 (essai E9 n° 2) : un caissier ne lit ni le chiffre du jour ni un jour passé ; il reçoit ses commandes seulement', ()=>{
  const { M, caissier, caissier2, admin, diffus, frais } = nouveau();
  const a = vente(M, caissier), b = vente(M, caissier2);
  const R = M.rapportPour(frais(caissier));
  assert.strictEqual(R.ca, undefined); assert.strictEqual(R.parMode, undefined); assert.strictEqual(R.nbCmd, undefined);
  assert.deepStrictEqual(montants(R), []);
  assert.throws(()=>M.historiquePour(frais(caissier), '2020-01-01'), /Jours passés/);
  assert.deepStrictEqual(M.joursPour(frais(caissier)), [M.jourCourant()]);
  const ids = M.cmdsPour(frais(caissier)).map(c=>c.id);
  assert.ok(ids.includes(a.id), 'sa commande'); assert.ok(!ids.includes(b.id), 'pas celle de son collègue');
  assert.deepStrictEqual(M.historiquePour(frais(caissier), M.jourCourant()).map(c=>c.id), [a.id]);
  assert.throws(()=>M.cmdPour(frais(caissier), b.id), /non autorisée/);
  // en direct : la commande payée du collègue n'est pas envoyée à son appareil, elle l'est à celui du gérant
  const dernier = (type, id)=>diffus.filter(([t, d])=>t === type && typeof d === 'function').map(([, f])=>f).filter(f=>{ const x = f(admin); return x && x.id === id; }).pop();
  const envoi = dernier('cmd', b.id);
  assert.strictEqual(envoi(frais(caissier)), null); assert.strictEqual(envoi(admin).id, b.id);
  assert.deepStrictEqual(diffus.filter(([t])=>t === 'cmdSupprimee').map(([, f])=>typeof f === 'function' ? f(frais(caissier)) : f).filter(Boolean).pop(), { id:b.id });
  // une commande en cours reste visible de tous (cuisine, salle)
  const enCours = M.creerCmd(caissier2, { type:'emporter' });
  assert.ok(M.cmdsPour(frais(caissier)).some(c=>c.id === enCours.id));
});

test('lot 2 : le gérant règle ce que voit chaque rôle et chaque employé, chaque changement est journalisé', ()=>{
  const { M, admin, resp, caissier, frais } = nouveau();
  vente(M, caissier);
  // par employé
  M.enregistrerStaff(admin, { id:resp.id, nom:resp.nom, role:'responsable', lecture:{ chiffre:true } });
  assert.strictEqual(typeof M.rapportPour(frais(resp)).ca, 'number');
  const a = M.s.liste('actions').find(x=>x.type === 'lecture');
  assert.ok(/Ce que voit Yacine : \+Chiffre du jour/.test(a.quoi)); assert.strictEqual(JSON.parse(a.avant).chiffre, false); assert.strictEqual(JSON.parse(a.apres).chiffre, true);
  // par rôle
  M.enregistrerCfg(admin, { lectureRoles:{ caissier:['objectif', 'nbCmd'] } });
  assert.strictEqual(M.rapportPour(frais(caissier)).nbCmd, 1);
  const r = M.s.liste('actions').find(x=>x.type === 'reglage' && x.cle === 'lectureRoles');
  assert.ok(r && /nbCmd/.test(r.apres), 'changement par rôle journalisé avec avant / après');
  // personne d'autre que le gérant ne règle ce que voient les autres
  M.enregistrerStaff(admin, { id:caissier.id, nom:caissier.nom, role:'caissier', droits:{ reglages:true, personnel:true } });
  assert.throws(()=>M.enregistrerCfg(frais(caissier), { lectureRoles:{ caissier:['chiffre'] } }), /Réservé au gérant/);
  assert.throws(()=>M.enregistrerStaff(frais(caissier), { id:caissier.id, nom:caissier.nom, role:'caissier', lecture:{ chiffre:true } }), /Seul le gérant règle ce que voit/);
  assert.strictEqual(M.cfgPour(frais(caissier)).lectureRoles, undefined);
  // le gérant ne peut pas se retirer un bloc : il voit tout
  assert.strictEqual(Object.values(M.lectureDe(admin)).every(Boolean), true);
});

test('lot 2 : comptage à l\'aveugle — celui qui compte ne voit jamais l\'attendu, même le Z imprimé ; le gérant le voit', ()=>{
  const { M, admin, resp, caissier, imprimes, frais } = nouveau();
  M.ouvrirService(caissier, { billets:{ 1000:2 } });
  const c = vente(M, caissier);
  M.enregistrerStaff(admin, { id:caissier.id, nom:caissier.nom, role:'caissier', lecture:{ especes:true } });   // même avec le bloc « Espèces attendues »
  // lot 3 : il y a un écart, la clôture demande d'abord sa justification (sans dire le montant)
  assert.deepStrictEqual(M.cloturer(frais(caissier), { billets:{ 1000:2 } }).justifier, true);
  const R = M.cloturer(frais(caissier), { billets:{ 1000:2 }, justification:'Erreur de rendu' });
  assert.strictEqual(R.especesAttendues, undefined); assert.strictEqual(R.compte.attendu, undefined); assert.strictEqual(R.compte.ecart, undefined);
  assert.strictEqual(R.compte.total, 2000, 'il garde ce qu\'il a compté lui-même');
  const Z = imprimes.filter(([q])=>q === 'z').pop()[1].R;
  assert.strictEqual(Z.especesAttendues, undefined); assert.strictEqual(Z.compte.ecart, undefined);
  assert.strictEqual(M.rapportPour(frais(caissier), R.jour).compte.ecart, undefined, 'même en relisant le rapport');
  const G = M.rapportPour(admin, R.jour);
  assert.strictEqual(G.compte.attendu, 2000 + c.total); assert.strictEqual(G.compte.ecart, -c.total);
  assert.strictEqual(M.rapportPour(frais(resp), R.jour).compte.attendu, undefined, 'le responsable sans le bloc ne le voit pas');
  // le Z imprimé ne casse pas quand des lignes manquent
  require('../serveur/bons').rapportZ(M.cfg(), { largeur:48 }, Z);
});

test('lot 2 (E8) : un serveur qui ouvre une fiche client ne reçoit ni dépenses ni points ni ardoise', ()=>{
  const { M, admin, serveur, caissier, frais } = nouveau();
  M.enregistrerCfg(admin, { fidelite:{ actif:true, daParPoint:100, seuil:10, valeur:500 } });
  M.enregistrerClient(admin, { tel:'0661000000', nom:'Ali', adresse:'Cité 5', allergie:'Sésame', notes:'Sonner 2 fois', naissance:'03-14', plafond:5000 });
  const c = M.ajouterLignes(caissier, M.creerCmd(caissier, { type:'emporter', client:{ tel:'0661000000' } }).id, [{ art:unPlat(M).id }]);
  M.envoyer(caissier, c.id); M.payer(caissier, { id:c.id, mode:'credit' });
  const vu = M.clientVue(frais(serveur), M.s.get('clients', '0661000000'));
  for(const k of ['totalDepense', 'points', 'credit', 'mouvements', 'derniere', 'derniereLe', 'naissance', 'nb']) assert.strictEqual(vu[k], undefined, k);
  assert.strictEqual(vu.nom, 'Ali'); assert.strictEqual(vu.adresse, 'Cité 5'); assert.strictEqual(vu.allergie, 'Sésame'); assert.strictEqual(vu.notes, 'Sonner 2 fois');
  assert.deepStrictEqual(vu.ardoise, { autorisee:true, reste:5000 - c.total });
  assert.strictEqual(M.chercherClients('0661', frais(serveur))[0].points, undefined);
  assert.strictEqual(M.clientVue(admin, M.s.get('clients', '0661000000')).points >= 0, true, 'le gérant voit tout');
  assert.throws(()=>M.crmListes(frais(caissier), {}), /Fiches clients complètes/);
});

test('lot 2 : ardoise — autoriser, plafond et délai par le gérant seul ; dépassement avec l\'accord du gérant seulement', ()=>{
  const { M, admin, resp, caissier, frais } = nouveau();
  assert.throws(()=>M.enregistrerClient(frais(caissier), { tel:'0662000000', nom:'B', plafond:1000 }), /Réservé au gérant/);
  M.enregistrerStaff(admin, { id:resp.id, nom:resp.nom, role:'responsable', droits:{ reglages:true } });
  assert.throws(()=>M.enregistrerClient(frais(resp), { tel:'0662000000', nom:'B', delai:60 }), /Réservé au gérant/);
  M.enregistrerClient(admin, { tel:'0662000000', nom:'B', plafond:100, delai:45 });
  assert.deepStrictEqual(M.s.get('clients', '0662000000').credit, { plafond:100, solde:0, delai:45 });
  assert.ok(M.s.liste('actions').some(a=>a.type === 'ardoise' && /délai 30 → 45/.test(a.quoi)));
  const c = M.ajouterLignes(caissier, M.creerCmd(caissier, { type:'emporter', client:{ tel:'0662000000' } }).id, [{ art:unPlat(M).id }]);
  M.envoyer(caissier, c.id);
  assert.throws(()=>M.payer(frais(caissier), { id:c.id, mode:'credit' }), /ACCORD:gerant/);
  assert.throws(()=>M.payer(frais(caissier), { id:c.id, mode:'credit', accord:{ staff:resp.id, pin:'5555' } }), /Seul le gérant peut donner cet accord/);
  const p = M.payer(frais(caissier), { id:c.id, mode:'credit', accord:{ staff:admin.id, pin:'2468' } });
  assert.strictEqual(p.statut, 'payee');
  assert.throws(()=>M.exigerGerant(frais(caissier), 'liste des ardoises'), /Réservé au gérant/);
});
