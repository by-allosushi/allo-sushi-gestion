'use strict';
/* Lot 1 : journal jamais effacé, changements de réglages et de droits journalisés, mot de passe Firebase hors des données,
   actions sensibles réservées au gérant. node --test caisse-pc/tests */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stockage } = require('../serveur/stockage');
const { Metier } = require('../serveur/metier');

function nouveau(dir){
  dir = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-lot1-'));
  const s = new Stockage(dir);
  const M = new Metier(s, { imprimer:()=>{}, versSync:()=>{}, diffuser:()=>{} });
  if(M.aucunAdmin()) M.premierAdmin('Gérant', '2468');
  const admin = s.liste('staff').find(x=>x.role === 'admin');
  const par = (n)=>s.liste('staff').find(x=>x.nom === n);
  if(!par('Yacine')) M.enregistrerStaff(admin, { nom:'Yacine', role:'responsable', pin:'5555' });
  if(!par('Nabil')) M.enregistrerStaff(admin, { nom:'Nabil', role:'caissier', pin:'4444' });
  return { dir, s, M, admin, resp:par('Yacine'), caissier:par('Nabil'), par };
}
const actions = (s, filtre)=>s.liste('actions').filter(a=>filtre.test(a.quoi));

test('lot 1 : le journal des actions n\'est plus effacé à la clôture, même après 6 mois', ()=>{
  const { s, M, caissier } = nouveau();
  s.set('actions', 'vieille', { le:new Date(Date.now() - 400 * 86400000).toISOString(), jour:'2025-11-01', par:'X', quoi:'Action ancienne' });
  M.ouvrirService(caissier, { billets:{ 1000:1 } });
  M.cloturer(caissier, { billets:{ 1000:1 } });
  assert.ok(s.get('actions', 'vieille'), 'l\'action de plus d\'un an est toujours là');
});

test('lot 1 : un réglage changé est noté au journal avec la valeur avant et après', ()=>{
  const { s, M, admin } = nouveau();
  M.enregistrerCfg(admin, { fraisLivraison:300 });
  M.enregistrerCfg(admin, { fraisLivraison:0 });
  const a = actions(s, /Réglage modifié : fraisLivraison/).sort((x, y)=>x.le.localeCompare(y.le)).pop();
  assert.strictEqual(a.avant, '300'); assert.strictEqual(a.apres, '0'); assert.strictEqual(a.par, 'Gérant');
  M.messageDuJour(admin, { texte:'Inventaire demain' });
  assert.ok(actions(s, /Réglage modifié : messageJour/).length, 'le message du jour est aussi tracé');
});

test('lot 1 : archivage, réactivation, droits et plafond de remise sont journalisés', ()=>{
  const { s, M, admin, caissier } = nouveau();
  const base = { id:caissier.id, nom:caissier.nom, role:'caissier' };
  M.enregistrerStaff(admin, Object.assign({}, base, { actif:false }));
  M.enregistrerStaff(admin, Object.assign({}, base, { actif:true }));
  M.enregistrerStaff(admin, Object.assign({}, base, { droits:{ offrir:true } }));
  M.enregistrerStaff(admin, Object.assign({}, base, { droits:{ offrir:true }, remiseMax:20 }));
  assert.strictEqual(actions(s, /Employé archivé/).length, 1);
  assert.strictEqual(actions(s, /Employé réactivé/).length, 1);
  const d = actions(s, /Droits de Nabil modifiés/)[0];
  assert.ok(d && /\+Offrir/.test(d.quoi), 'le droit ajouté est nommé');
  assert.ok(actions(s, /Plafond de remise de Nabil : réglage général → 20 %/).length);
});

test('lot 1 : seul le gérant refait un code, change un rôle ou des droits', ()=>{
  const { M, admin, resp, caissier } = nouveau();
  // lot 2 : « Gestion » n'existe plus et un responsable ne peut jamais recevoir « Personnel et droits » ;
  // on donne donc « Personnel et droits » au caissier pour vérifier que les règles du lot 1 tiennent toujours
  M.enregistrerStaff(admin, { id:caissier.id, nom:caissier.nom, role:'caissier', droits:{ personnel:true } });
  const r = M.s.get('staff', caissier.id);
  const base = { id:resp.id, nom:resp.nom, role:'responsable' };
  assert.throws(()=>M.enregistrerStaff(r, Object.assign({}, base, { pin:'7777' })), /Seul le gérant peut refaire le code/);
  assert.throws(()=>M.enregistrerStaff(r, Object.assign({}, base, { role:'caissier' })), /Seul le gérant peut changer le rôle/);
  assert.throws(()=>M.enregistrerStaff(r, Object.assign({}, base, { droits:{ tiroir:false } })), /Seul le gérant peut changer les droits/);
  // un changement sans toucher aux droits reste possible (ex. téléphone)
  M.enregistrerStaff(r, Object.assign({}, base, { tel:'0550000000' }));
  // un nouvel employé créé par le responsable a seulement les droits de son rôle
  const { id } = M.enregistrerStaff(r, { nom:'Sara', role:'serveur', pin:'8888', droits:{ personnel:true, encaisser:true } });
  const sara = M.s.get('staff', id);
  assert.strictEqual(M.droitsDe(sara).personnel, false); assert.strictEqual(M.droitsDe(sara).encaisser, false);
  // le gérant, lui, peut tout faire
  M.enregistrerStaff(admin, Object.assign({}, base, { pin:'7777', droits:{ tableau:true } }));
});

test('lot 1 : le mot de passe Firebase n\'est jamais dans les données, les sauvegardes ni les copies', ()=>{
  const { dir, s, M, admin } = nouveau();
  M.enregistrerCfg(admin, { sync:{ actif:true, email:'pc@allo', motdepasse:'SECRET-123', projet:'p' } });
  assert.strictEqual(M.cfg().sync.motdepasse, undefined, 'pas dans les réglages');
  assert.strictEqual(M.cfgPublic().sync.aMotdepasse, true, 'l\'écran sait qu\'il est enregistré');
  assert.strictEqual(M.secrets.get('syncMotdepasse'), 'SECRET-123', 'gardé à part');
  s.copieDuJour('2026-12-18'); s.compacter();
  for(const f of ['etat.json', 'journal.jsonl', path.join('copies', 'etat-2026-12-18.json')])
    assert.ok(!fs.readFileSync(path.join(dir, f), 'utf8').includes('SECRET-123'), f + ' ne contient pas le mot de passe');
  assert.ok(!JSON.stringify(s.data).includes('SECRET-123'), 'pas dans ce que renvoie la sauvegarde');
  assert.ok(actions(s, /Mot de passe Firebase de la caisse changé/).length, 'changement noté, sans le mot de passe');
  assert.ok(!JSON.stringify(s.liste('actions')).includes('SECRET-123'), 'le journal ne contient pas le mot de passe');
});

test('lot 1 : une ancienne installation est nettoyée au démarrage (données, journal, copies du jour)', ()=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-lot1-vieux-'));
  const s0 = new Stockage(dir);
  const M0 = new Metier(s0, { imprimer:()=>{}, versSync:()=>{} });
  M0.premierAdmin('Gérant', '2468');
  const c = JSON.parse(JSON.stringify(M0.cfg())); c.sync = { actif:true, email:'pc@allo', motdepasse:'ANCIEN-456', projet:'p' };
  s0.set('cfg', 'general', c);           // comme une ancienne version : mot de passe en clair dans les données
  s0.copieDuJour('2026-12-17');
  s0.fermer && s0.fermer();
  const { s, M } = nouveau(dir);          // redémarrage avec la nouvelle version
  assert.strictEqual(M.secrets.get('syncMotdepasse'), 'ANCIEN-456');
  for(const f of ['etat.json', 'journal.jsonl', path.join('copies', 'etat-2026-12-17.json')])
    assert.ok(!fs.readFileSync(path.join(dir, f), 'utf8').includes('ANCIEN-456'), f + ' nettoyé');
  assert.ok(!JSON.stringify(s.data).includes('ANCIEN-456'));
});
