'use strict';
/* Lot 6 : carte — frais de livraison, cumul des promotions, repas du personnel, journal (E2-A).
   Essais : un caissier qui met les frais à 0 est refusé ; happy hour (ou plat du jour) + code promo sur le même plat
   n'est pas accepté par défaut ; un 2e repas du personnel dans le même service est refusé sans le gérant. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stockage } = require('../serveur/stockage');
const { Metier } = require('../serveur/metier');

function nouveau(){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-lot6-'));
  const s = new Stockage(dir);
  const M = new Metier(s, { imprimer:()=>{}, versSync:()=>{}, diffuser:()=>{} });
  M.premierAdmin('Gérant', '2468');
  const admin = s.liste('staff').find(x=>x.role === 'admin');
  const cree = (nom, role, pin, extra)=>s.get('staff', M.enregistrerStaff(admin, Object.assign({ nom, role, pin }, extra || {})).id);
  const resp = cree('Yacine', 'responsable', '5555'), caissier = cree('Nabil', 'caissier', '4444');
  const karim = cree('Karim', 'cuisine', '1111'), ali1 = cree('Ali', 'serveur', '3333'), ali2 = cree('Ali', 'cuisine', '6666');
  return { s, M, admin, resp, caissier, karim, ali1, ali2 };
}
const plats = (M)=>M.s.liste('arts').filter(a=>!(a.options || []).some(g=>g.oblig) && !(a.formule || []).length && a.prix >= 500 && !a.epuise);
const accord = (st, pin)=>({ staff:st.id, pin });
const actions = (M, re)=>M.s.liste('actions').filter(a=>re.test(a.quoi));

test('lot 6 (essai E2) : un caissier qui met les frais de livraison à 0 est refusé ; il faut un responsable et un motif', ()=>{
  const { M, caissier, resp } = nouveau();
  M.enregistrerCfg(M.s.liste('staff').find(x=>x.role === 'admin'), { fraisLivraison:200 });
  const c = M.creerCmd(caissier, { type:'livraison' });
  assert.strictEqual(c.fraisLivraison, 200);
  assert.throws(()=>M.majCmd(caissier, { id:c.id, fraisLivraison:0, motifFrais:'client fidèle' }), /ACCORD:fraisLivraison/);
  assert.throws(()=>M.majCmd(caissier, { id:c.id, fraisLivraison:0, accord:accord(resp, '5555') }), /Raison obligatoire/);
  assert.throws(()=>M.majCmd(caissier, { id:c.id, fraisLivraison:0, motifFrais:'x', accord:accord(caissier, '4444') }), /n'a pas ce droit/);
  assert.strictEqual(M.cmd(c.id).fraisLivraison, 200, 'rien n\'a changé');
  // un caissier ne peut jamais recevoir ce droit, même du gérant
  const admin = M.s.liste('staff').find(x=>x.role === 'admin');
  assert.throws(()=>M.enregistrerStaff(admin, { id:caissier.id, nom:'Nabil', role:'caissier', droits:{ fraisLivraison:true } }), /jamais recevoir le droit « Offrir ou changer les frais/);
  // avec le code du responsable et un motif : accepté, journalisé, compté au rapport de clôture
  const y = M.majCmd(caissier, { id:c.id, fraisLivraison:0, motifFrais:'Client fidèle', accord:accord(resp, '5555') });
  assert.strictEqual(y.fraisLivraison, 0);
  assert.deepStrictEqual([y.fraisModif.tarif, y.fraisModif.frais, y.fraisModif.accord], [200, 0, 'Yacine']);
  const a = actions(M, /Frais de livraison n°/).pop();
  assert.ok(a && a.accord === 'Yacine' && a.montant === 200 && a.type === 'fraisLivraison' && /Client fidèle/.test(a.quoi));
  M.ajouterLignes(caissier, c.id, [{ art:plats(M)[0].id }]); M.envoyer(caissier, c.id);
  M.payer(caissier, { id:c.id, mode:'tpe' });
  const R = M.rapport();
  assert.strictEqual(R.fraisModifies.length, 1);
  assert.strictEqual(R.totFraisModifies, 200);
  // le responsable lui-même n'a pas besoin d'un autre code, mais le motif reste obligatoire
  const c2 = M.creerCmd(resp, { type:'livraison' });
  assert.throws(()=>M.majCmd(resp, { id:c2.id, fraisLivraison:100 }), /Raison obligatoire/);
  assert.strictEqual(M.majCmd(resp, { id:c2.id, fraisLivraison:100, motifFrais:'Retard' }).fraisModif.accord, 'Yacine');
});

test('lot 6 : changer de zone remet le tarif de la zone ; renvoyer le même montant ne demande rien', ()=>{
  const { M, caissier, resp, admin } = nouveau();
  M.enregistrerCfg(admin, { zones:[{ id:'z1', nom:'Centre', prix:150 }, { id:'z2', nom:'Plage', prix:300 }] });
  const c = M.creerCmd(caissier, { type:'livraison', zone:'z1' });
  assert.strictEqual(c.fraisLivraison, 150);
  assert.strictEqual(M.majCmd(caissier, { id:c.id, fraisLivraison:150, paieAvec:2000 }).paieAvec, 2000, 'mêmes frais : pas d\'accord demandé');
  M.majCmd(caissier, { id:c.id, fraisLivraison:0, motifFrais:'Geste', accord:accord(resp, '5555') });
  const y = M.majCmd(caissier, { id:c.id, zone:'z2' });
  assert.strictEqual(y.fraisLivraison, 300);
  assert.strictEqual(y.fraisModif, null);
});

test('lot 6 (G3, essai E2) : plat du jour + code promo sur le même plat n\'est pas accepté par défaut', ()=>{
  const { M, admin, caissier } = nouveau();
  const [p1, p2] = plats(M);
  M.enregistrerCfg(admin, { platDuJour:{ art:p1.id, prix:p1.prix - 200 } });
  M.enregistrerPromo(admin, { code:'NOEL', type:'pct', val:10 });
  // commande avec seulement le plat du jour : code refusé, et le code n'est pas consommé
  const c = M.creerCmd(caissier, { type:'emporter' });
  M.ajouterLignes(caissier, c.id, [{ art:p1.id }]);
  assert.throws(()=>M.appliquerCode(caissier, { id:c.id, code:'NOEL' }), /Pas de cumul des promotions/);
  assert.strictEqual(M.s.get('promos', 'NOEL').utilise, 0);
  assert.throws(()=>M.remise(admin, { id:c.id, type:'pct', val:10, motif:'Ami' }), /Pas de cumul/, 'remise manuelle : même règle');
  // commande mixte : le code ne porte que sur l'autre plat
  M.ajouterLignes(caissier, c.id, [{ art:p2.id }]);
  const y = M.appliquerCode(caissier, { id:c.id, code:'NOEL' });
  assert.strictEqual(y.remise.surPromos, false);
  assert.strictEqual(y.valRemise, Math.round(p2.prix * 10 / 100));
  assert.strictEqual(y.total, (p1.prix - 200) + p2.prix - Math.round(p2.prix * 10 / 100));
  // une remise manuelle ne remplace pas en silence un code promo
  assert.throws(()=>M.remise(admin, { id:c.id, type:'pct', val:5, motif:'x' }), /retirez-le d'abord/);
});

test('lot 6 (G3) : happy hour + points de fidélité refusés par défaut, sans retirer les points ; le gérant peut autoriser le cumul', ()=>{
  const { M, admin, caissier, resp } = nouveau();
  const [p1] = plats(M);
  M.enregistrerCfg(admin, { happyHours:[{ nom:'Toute la journée', debut:'00:00', fin:'23:59', pct:20, cats:[p1.cat], actif:true }], fidelite:{ actif:true, daParPoint:100, seuil:10, valeur:300 } });
  const c = M.creerCmd(caissier, { type:'emporter', client:{ tel:'0661000001', nom:'Samir' } });
  M.s.set('clients', '0661000001', Object.assign({}, M.s.get('clients', '0661000001'), { points:50 }));
  const l = M.ajouterLignes(caissier, c.id, [{ art:p1.id }]).lignes[0];
  assert.ok(l.promo, 'le plat est en happy hour');
  assert.throws(()=>M.utiliserPoints(caissier, { id:c.id }), /Pas de cumul/);
  assert.strictEqual(M.s.get('clients', '0661000001').points, 50, 'points pas retirés');
  // le réglage du cumul est réservé au gérant
  assert.throws(()=>M.enregistrerCfg(resp, { cumulPromos:{ points:true } }), /Réservé au gérant/);
  M.enregistrerCfg(admin, { cumulPromos:{ points:true } });
  const y = M.utiliserPoints(caissier, { id:c.id });
  assert.strictEqual(y.remise.surPromos, true);
  assert.strictEqual(y.valRemise, Math.min(300, l.prix));
  assert.ok(actions(M, /Carte — réglage modifié : cumulPromos/).length, 'changement du cumul journalisé');
});

test('lot 6 : une remise déjà posée garde son calcul si le gérant change le cumul ensuite', ()=>{
  const { M, admin, caissier } = nouveau();
  const [p1, p2] = plats(M);
  M.enregistrerCfg(admin, { platDuJour:{ art:p1.id, prix:p1.prix - 100 } });
  const c = M.creerCmd(caissier, { type:'emporter' });
  M.ajouterLignes(caissier, c.id, [{ art:p1.id }, { art:p2.id }]);
  const v = M.remise(admin, { id:c.id, type:'pct', val:10, motif:'Geste' }).valRemise;
  M.enregistrerCfg(admin, { cumulPromos:{ manuelle:true } });
  assert.strictEqual(M.valeurRemise(M.cmd(c.id)), v);
});

test('lot 6 (essai E2) : 2e repas du personnel dans le même service refusé sans le gérant ; rattaché à l\'employé, pas au nom', ()=>{
  const { M, admin, caissier, resp, karim, ali1, ali2 } = nouveau();
  M.enregistrerCfg(admin, { quotaPersonnel:1 });
  const art = plats(M)[0].id;
  const repas = (qui, pour, extra)=>{ const c = M.creerCmd(qui, { type:'emporter' }); M.ajouterLignes(qui, c.id, [{ art }]); return M.majCmd(qui, Object.assign({ id:c.id, nature:'personnel', motif:'Repas du service', pour:pour && pour.id }, extra || {})); };
  assert.throws(()=>repas(resp, null), /choisissez l'employé/);
  const c1 = repas(resp, karim);
  assert.deepStrictEqual([c1.naturePour, c1.naturePourId, c1.total], ['Karim', karim.id, 0]);
  assert.throws(()=>repas(resp, karim), /ACCORD:gerant/);
  assert.throws(()=>repas(resp, karim, { accordGerant:accord(resp, '5555') }), /seul le gérant/);
  const c2 = repas(resp, karim, { accordGerant:accord(admin, '2468') });
  assert.strictEqual(c2.natureAccordGerant, 'Gérant');
  assert.ok(actions(M, /au-delà de la limite pour Karim \(2 \/ 1\)/).some(a=>a.accord === 'Gérant'));
  // le caissier (sans le droit « Offrir ») : le code du gérant tapé une fois suffit pour les deux accords
  const c3 = repas(caissier, karim, { accord:accord(admin, '2468') });
  assert.strictEqual(c3.nature, 'personnel');
  // deux employés nommés Ali : le repas de l'un ne compte pas pour l'autre
  repas(resp, ali1);
  assert.strictEqual(repas(resp, ali2).naturePourId, ali2.id);
  assert.strictEqual(M.repasDuJour(ali1), 1);
  assert.strictEqual(M.repasDuJour(ali2), 1);
});

test('lot 6 : toutes les modifications de la carte sont au journal avec avant / après', ()=>{
  const { M, admin } = nouveau();
  const cat = M.s.liste('cats')[0];
  const a = M.enregistrerArt(admin, { nom:'Roll test', cat:cat.id, prix:800, poste:'sushi' });
  assert.ok(actions(M, /plat créé — Roll test/).length);
  const base = { id:a.id, nom:'Roll test', cat:cat.id, prix:800, poste:'sushi' };
  M.enregistrerArt(admin, Object.assign({}, base, { options:[{ titre:'Pièces', choix:[{ n:'8', sup:0 }, { n:'12', sup:400 }] }] }));
  const o = actions(M, /Roll test : options et suppléments modifié/).pop();
  assert.ok(o && o.avant === '[]' && /"sup":400/.test(o.apres) && o.type === 'carte');
  M.enregistrerArt(admin, Object.assign({}, base, { poste:'wok', enLigne:false, options:M.s.get('arts', a.id).options }));
  assert.ok(actions(M, /Roll test : poste modifié/).some(x=>x.avant === 'sushi' && x.apres === 'wok'));
  assert.ok(actions(M, /Roll test : canaux/).some(x=>x.avant === 'true' && x.apres === 'false'));
  const opts = M.s.get('arts', a.id).options;
  M.enregistrerArt(admin, Object.assign({}, base, { poste:'wok', enLigne:false, options:opts, actif:false }));
  assert.ok(actions(M, /plat retiré de la vente — Roll test/).length);
  M.enregistrerArt(admin, Object.assign({}, base, { poste:'wok', enLigne:false, options:opts, actif:true }));
  assert.ok(actions(M, /plat réactivé — Roll test/).length);
  M.supprimerArt(admin, a.id);
  assert.ok(actions(M, /plat retiré \(gardé pour l'historique\) — Roll test/).length);
  M.enregistrerCfg(admin, { happyHours:[{ nom:'HH', debut:'17:00', fin:'19:00', pct:20 }] });
  assert.ok(actions(M, /Carte — réglage modifié : happyHours/).some(x=>x.avant === '[]' && /HH/.test(x.apres)));
  M.enregistrerCfg(admin, { platDuJour:{ art:plats(M)[0].id, prix:500 } });
  assert.ok(actions(M, /Carte — réglage modifié : platDuJour/).length);
  M.enregistrerPromo(admin, { code:'ETE', type:'pct', val:10 });
  M.enregistrerPromo(admin, { code:'ETE', type:'pct', val:15 });
  M.enregistrerPromo(admin, { code:'ETE', supprimer:true, val:15 });
  assert.deepStrictEqual(['créé', 'modifié', 'supprimé'].map(t=>actions(M, new RegExp('Code promo ' + t + ' : ETE')).length), [1, 1, 1]);
  assert.ok(actions(M, /Code promo modifié : ETE/)[0].avant.includes('"val":10'));
  const nCat = actions(M, /catégorie/).length;
  M.enregistrerCat(admin, Object.assign({}, cat, { poste:'bar' }));
  assert.ok(actions(M, /catégorie .* : poste modifié/).length && actions(M, /catégorie/).length > nCat);
});
