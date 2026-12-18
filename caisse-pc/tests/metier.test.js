'use strict';
/* Tests des règles de la caisse : node --test caisse-pc/tests */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stockage } = require('../serveur/stockage');
const { Metier } = require('../serveur/metier');

function nouveau(){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-test-'));
  const imprimes = [];
  const s = new Stockage(dir);
  const M = new Metier(s, { imprimer:(q, d)=>imprimes.push([q, d]), versSync:()=>{} });
  M.premierAdmin('Gérant', '1234');
  const admin = s.liste('staff')[0];
  M.enregistrerStaff(admin, { nom:'Nabil', role:'caissier', pin:'4444' });
  M.enregistrerStaff(admin, { nom:'Amina', role:'serveur', pin:'3333' });
  M.enregistrerStaff(admin, { nom:'Karim', role:'cuisine', pin:'2222' });
  const par = (n)=>s.liste('staff').find(x=>x.nom === n);
  return { dir, s, M, admin, caissier:par('Nabil'), serveur:par('Amina'), cuisine:par('Karim'), imprimes };
}

test('la carte de Resto Pro est chargée au premier démarrage', ()=>{
  const { M } = nouveau();
  const c = M.carte();
  assert.ok(c.arts.length >= 70);
  assert.ok(c.arts.find(a=>a.nom === 'Box Express 1600' && a.prix === 1600 && a.formule.length === 2));
});

test('commande complète : formule envoyée aux bons postes, cuisine, passe, paiement', ()=>{
  const { M, serveur, cuisine, caissier, imprimes } = nouveau();
  let c = M.creerCmd(serveur, { type:'salle', table:'4', couverts:2 });
  c = M.ajouterLignes(serveur, c.id, [{ art:'a-box-express-1600', choix:[0, 0] }, { art:'a-mojito-classic', qte:2 }, { art:'a-mojito-classic' }]);
  assert.strictEqual(c.lignes.length, 2, 'même plat simple regroupé');
  assert.strictEqual(c.lignes[1].qte, 3);
  assert.deepStrictEqual(c.lignes[0].parts.map(p=>p.poste), ['wok', 'sushi']);
  assert.strictEqual(c.total, 1600 + 900);
  c = M.envoyer(serveur, c.id);
  assert.strictEqual(imprimes.filter(i=>i[0] === 'cuisine').length, 1);
  assert.throws(()=>M.payer(serveur, { id:c.id, mode:'especes' }), /droit/);
  c = M.statutParts(cuisine, { id:c.id, poste:'sushi', statut:'pret' });
  assert.strictEqual(c.lignes[0].parts[1].statut, 'pret');
  // lot 5 : le cuisinier remplace le passeur avec son PIN ; il coche, puis sort
  M.cocher(cuisine, { id:c.id, accord:{ staff:cuisine.id, pin:'2222' } });
  c = M.sortie(cuisine, { id:c.id, accord:{ staff:cuisine.id, pin:'2222' } });
  assert.ok(c.lignes.every(l=>l.parts.every(p=>p.statut === 'servi')));
  c = M.payer(caissier, { id:c.id, mode:'especes', montant:1000, recu:1000 });
  assert.strictEqual(c.statut, 'ouverte');
  c = M.payer(caissier, { id:c.id, mode:'tpe' });
  assert.strictEqual(c.statut, 'payee');
  const R = M.rapport();
  assert.strictEqual(R.ca, 2500); assert.strictEqual(R.parMode.especes, 1000); assert.strictEqual(R.parMode.tpe, 1500);
});

test('remise : limite du caissier, accord du gérant au-delà', ()=>{
  const { M, caissier, admin } = nouveau();
  let c = M.creerCmd(caissier, { type:'emporter' });
  c = M.ajouterLignes(caissier, c.id, [{ art:'a-box-duo-hot-et-roll-3000', choix:[0, 0, 0, 0, 0, 0] }]);
  c = M.remise(caissier, { id:c.id, type:'pct', val:10, motif:'fidèle' });
  assert.strictEqual(c.total, 2700);
  assert.throws(()=>M.remise(caissier, { id:c.id, type:'pct', val:20, motif:'ami' }), /ACCORD/);
  assert.throws(()=>M.remise(caissier, { id:c.id, type:'pct', val:20, motif:'ami', accord:{ staff:admin.id, pin:'0000' } }), /incorrect/);
  c = M.remise(caissier, { id:c.id, type:'pct', val:20, motif:'ami', accord:{ staff:admin.id, pin:'1234' } });
  assert.strictEqual(c.total, 2400); assert.strictEqual(c.remise.accord, 'Gérant');
});

test('annulation après envoi : motif + accord, comptée dans le rapport', ()=>{
  const { M, caissier, admin, imprimes } = nouveau();
  let c = M.creerCmd(caissier, { type:'salle', table:'1' });
  c = M.ajouterLignes(caissier, c.id, [{ art:'a-4-crispy-chicken' }, { art:'a-nouille-boeuf' }]);
  c = M.envoyer(caissier, c.id);
  const lid = c.lignes[0].id;
  assert.throws(()=>M.annulerLigne(caissier, { id:c.id, lid, motif:'' }), /Raison/);
  assert.throws(()=>M.annulerLigne(caissier, { id:c.id, lid, motif:'erreur' }), /ACCORD/);
  c = M.annulerLigne(caissier, { id:c.id, lid, motif:'erreur', accord:{ staff:admin.id, pin:'1234' } });
  assert.strictEqual(c.total, 1400);
  assert.ok(imprimes.some(i=>i[0] === 'annulation'));
  M.payer(caissier, { id:c.id, mode:'baridimob' });
  const R = M.rapport();
  assert.strictEqual(R.annulations.length, 1); assert.strictEqual(R.totAnnul, 800);
});

test('livraison : client retrouvé par son téléphone, frais ajoutés', ()=>{
  const { M, caissier } = nouveau();
  let c = M.creerCmd(caissier, { type:'livraison', client:{ tel:'0550 12 34 56', nom:'Meriem', adresse:'Cité 500 logts' } });
  c = M.ajouterLignes(caissier, c.id, [{ art:'a-nouille-chicken' }]);
  assert.strictEqual(c.total, 1100 + 200);
  assert.strictEqual(M.chercherClients('055012')[0].adresse, 'Cité 500 logts');
});

test('crédit client : plafond, paiement sur compte puis remboursement', ()=>{
  const { M, caissier, admin } = nouveau();
  M.enregistrerClient(admin, { tel:'0661000000', nom:'Ali', plafond:3000 });
  let c = M.creerCmd(caissier, { type:'emporter', client:{ tel:'0661000000' } });
  c = M.ajouterLignes(caissier, c.id, [{ art:'a-box-express-1600', choix:[0, 1] }]);
  M.envoyer(caissier, c.id);
  c = M.payer(caissier, { id:c.id, mode:'credit' });
  assert.strictEqual(c.statut, 'payee');
  let cl = M.s.get('clients', '0661000000'); assert.strictEqual(cl.credit.solde, 1600);
  cl = M.rembourserCredit(caissier, { tel:'0661000000', montant:1000, mode:'especes' });
  // lot 2 : le caissier voit seulement si le client peut payer à l'ardoise et combien il lui reste
  assert.strictEqual(cl.credit, undefined); assert.deepStrictEqual(cl.ardoise, { autorisee:true, reste:2400 });
  assert.strictEqual(M.s.get('clients', '0661000000').credit.solde, 600);
  const R = M.rapport();
  assert.strictEqual(R.credit, 1600); assert.strictEqual(R.reglementsCredit, 1000); assert.strictEqual(R.especesAttendues, 1000);
});

test('repas du personnel : 0 DA, compté à part', ()=>{
  const { M, caissier, admin } = nouveau();
  let c = M.creerCmd(caissier, { type:'emporter' });
  c = M.ajouterLignes(caissier, c.id, [{ art:'a-nouille-chicken' }]);
  const karim = M.s.liste('staff').find(x=>x.nom === 'Karim');   // lot 6 : l'employé est choisi dans la liste (identifiant)
  c = M.majCmd(caissier, { id:c.id, nature:'personnel', motif:'repas Karim', pour:karim.id, accord:{ staff:admin.id, pin:'1234' } });
  assert.strictEqual(c.naturePourId, karim.id);
  assert.strictEqual(c.total, 0);
  M.envoyer(caissier, c.id);
  c = M.payer(caissier, { id:c.id, mode:'especes' });
  assert.strictEqual(c.statut, 'payee');
  const R = M.rapport();
  assert.strictEqual(R.ca, 0); assert.strictEqual(R.natures.personnel.valeur, 1100);
});

test('clôture : refusée s\'il reste une commande ouverte, puis les commandes vont au lendemain', ()=>{
  const { M, caissier } = nouveau();
  const j = M.jourCourant();
  let c = M.creerCmd(caissier, { type:'salle', table:'2' });
  M.ajouterLignes(caissier, c.id, [{ art:'a-eau-50-cl' }]); M.envoyer(caissier, c.id);
  assert.throws(()=>M.cloturer(caissier, j), /Comptage obligatoire/);   // lot 3 : le tiroir est compté avant
  M.payer(caissier, { id:c.id, mode:'especes', montant:20 });
  const reste = M.resteAPayer(M.cmd(c.id));
  M.compterTiroir(caissier, { billets:{ 20:1 } });
  assert.throws(()=>M.cloturer(caissier, j), /ouverte/);
  assert.throws(()=>M.payer(caissier, { id:c.id, mode:'especes' }), /déjà compté/);   // tiroir compté : plus d'espèces dedans
  M.payer(caissier, { id:c.id, mode:'tpe', montant:reste });
  const R = M.cloturer(caissier, j);
  assert.ok(R.cloture);
  const c2 = M.creerCmd(caissier, { type:'emporter' });
  assert.notStrictEqual(c2.jour, j);
  assert.strictEqual(c2.num, 1);
});

test('coupure de courant : tout est relu depuis le journal, ligne coupée ignorée', ()=>{
  const { dir, M, caissier } = nouveau();
  let c = M.creerCmd(caissier, { type:'salle', table:'7' });
  M.ajouterLignes(caissier, c.id, [{ art:'a-8-dragon-roll' }]);
  fs.appendFileSync(path.join(dir, 'journal.jsonl'), '{"t":"set","c":"cmd","id":"x","v":{"coup');   // écriture interrompue
  const s2 = new Stockage(dir);
  const c2 = s2.get('cmd', c.id);
  assert.strictEqual(c2.lignes[0].nom, '8 Dragon Roll');
  assert.strictEqual(s2.get('cmd', 'x'), null);
  s2.compacter();
  const s3 = new Stockage(dir);
  assert.strictEqual(s3.get('cmd', c.id).lignes.length, 1);
});

test('PIN : 5 erreurs bloquent 30 s ; deux employés ne peuvent pas avoir le même code', ()=>{
  const { M, admin, caissier } = nouveau();
  for(let i = 0; i < 5; i++) assert.throws(()=>M.connexion(caissier.id, '0000'), /incorrect/);
  assert.throws(()=>M.connexion(caissier.id, '4444'), /Trop d'essais/);
  assert.throws(()=>M.enregistrerStaff(admin, { nom:'Test', role:'serveur', pin:'3333' }), /déjà pris/);
});

test('envoi Firebase : file gardée sans internet, vidée au retour', async ()=>{
  const { Synchro, versFs } = require('../serveur/synchro');
  assert.deepStrictEqual(versFs({ a:1, b:'x', c:[1.5, null], d:true }).mapValue.fields.c, { arrayValue:{ values:[{ doubleValue:1.5 }, { nullValue:null }] } });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-sync-'));
  const s = new Stockage(dir);
  const cfg = { sync:{ actif:true, email:'pc@x', motdepasse:'m', projet:'p' } };
  const appels = []; let enLigne = false;
  global.fetch = async (url, o)=>{
    if(!enLigne) throw new Error('fetch failed');
    appels.push(url);
    if(url.includes('signInWithPassword')) return { ok:true, json:async()=>({ idToken:'T', refreshToken:'R', expiresIn:'3600' }) };
    return { ok:true, text:async()=>'', json:async()=>({}) };
  };
  const sy = new Synchro(s, ()=>cfg);
  sy.ajouter('pos_commandes', 'c1', { total:1000 });
  sy.ajouter('pos_commandes', 'c1', { total:1200 });
  await sy.tour();
  assert.strictEqual(sy.etat.enLigne, false); assert.strictEqual(Object.keys(s.col('sortie')).length, 1);
  enLigne = true; await sy.tour();
  assert.strictEqual(sy.etat.enLigne, true); assert.strictEqual(Object.keys(s.col('sortie')).length, 0);
  assert.ok(appels.some(u=>u.endsWith('documents/pos_commandes/c1')));
  assert.ok(appels.some(u=>u.endsWith('documents/pos_meta/caisse')));
});
