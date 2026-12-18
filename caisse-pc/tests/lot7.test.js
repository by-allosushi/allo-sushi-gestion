'use strict';
/* Lot 7 : un seul employé, avances rattachées (E7-A 1 à 3).
   Essais E7 : deux employés nommés « Ali » → l'avance va au bon ; changer le nom complet ne retire aucune avance ;
   une avance enregistrée deux fois (double clic) n'est comptée qu'une fois ; rien n'est écrit dans les données de l'ancienne application. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stockage } = require('../serveur/stockage');
const { Metier } = require('../serveur/metier');

function nouveau(){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-lot7-'));
  const s = new Stockage(dir);
  const envois = [];
  const M = new Metier(s, { imprimer:()=>{}, versSync:(col, id, v)=>envois.push({ col, id, v }), diffuser:()=>{} });
  M.premierAdmin('Gérant', '2468');
  const admin = s.liste('staff').find(x=>x.role === 'admin');
  const cree = (nom, role, pin, extra)=>s.get('staff', M.enregistrerStaff(admin, Object.assign({ nom, role, pin }, extra || {})).id);
  const resp = cree('Yacine', 'responsable', '5555'), caissier = cree('Nabil', 'caissier', '4444');
  const ali1 = cree('Ali', 'serveur', '3333', { gest:{ empCode:'12' } }), ali2 = cree('Ali', 'cuisine', '6666', { gest:{ empCode:'13' } });
  M.ouvrirService(caissier, { billets:{ 1000:10 } });
  return { s, M, admin, resp, caissier, ali1, ali2, envois };
}
const accord = (st, pin)=>({ staff:st.id, pin });
// collections Firebase de l'ancienne application (Pointage, paie, Dépenses, dossiers) : la caisse v2 n'y écrit jamais
const ANCIENNES = /^(pointage_|paie_|depenses_|rh_dossiers$|pl_|app_users$)/;

test('lot 7 (essai E7) : deux employés nommés « Ali » → l\'avance va au bon, par son identifiant', ()=>{
  const { M, caissier, resp, ali1, ali2 } = nouveau();
  const a = M.avanceCaisse(caissier, { staffId:ali2.id, montant:2000, cle:'k1', accord:accord(resp, '5555') });
  assert.strictEqual(a.staffId, ali2.id);
  assert.strictEqual(a.empCode, '13');
  assert.strictEqual(a.origine, 'tiroir');
  assert.strictEqual(a.accord, 'Yacine');
  assert.strictEqual(M.avancesDe(M.s.liste('staff').find(x=>x.role === 'admin'), { staffId:ali2.id }).total, 2000);
  assert.strictEqual(M.avancesDe(M.s.liste('staff').find(x=>x.role === 'admin'), { staffId:ali1.id }).total, 0, 'l\'autre Ali n\'a rien');
  // sortie du tiroir, déduite des espèces attendues et visible au rapport
  const sortie = M.s.liste('sorties').find(x=>x.avance === a.id);
  assert.ok(sortie && sortie.montant === 2000 && sortie.type === 'avance' && sortie.staffId === ali2.id && sortie.caisse === 'C1');
  assert.strictEqual(M.rapport().totSorties, 2000);
  // journalisée avec l'accord
  const j = M.s.liste('actions').find(x=>x.type === 'avance');
  assert.ok(j && j.accord === 'Yacine' && j.staff === ali2.id && j.montant === 2000);
});

test('lot 7 : changer le nom complet de l\'employé ne retire aucune avance', ()=>{
  const { M, admin, resp, ali2 } = nouveau();
  M.avanceCaisse(resp, { staffId:ali2.id, montant:1500, cle:'n1' });
  M.enregistrerStaff(admin, { id:ali2.id, nom:'Ali Benali', role:'cuisine', fiche:{ prenom:'Ali', nomFamille:'Benali' } });
  const r = M.avancesDe(admin, { staffId:ali2.id });
  assert.strictEqual(r.total, 1500);
  assert.strictEqual(r.liste[0].staffId, ali2.id);
});

test('lot 7 (essai E7) : une avance envoyée deux fois (double clic) n\'est comptée qu\'une fois', ()=>{
  const { M, admin, caissier, resp, ali1 } = nouveau();
  const x = { staffId:ali1.id, montant:3000, cle:'double-clic', accord:accord(resp, '5555') };
  const a = M.avanceCaisse(caissier, x), b = M.avanceCaisse(caissier, x);
  assert.strictEqual(b.deja, true);
  assert.strictEqual(a.id, b.id);
  assert.strictEqual(M.avancesDe(admin, { staffId:ali1.id }).total, 3000);
  assert.strictEqual(M.s.liste('sorties').filter(s=>s.type === 'avance').length, 1, 'une seule sortie du tiroir');
  assert.strictEqual(M.rapport().totSorties, 3000);
});

test('lot 7 : avance refusée sans employé de la liste, sans montant, ou sans accord d\'un responsable', ()=>{
  const { M, admin, caissier, resp, ali1, ali2 } = nouveau();
  assert.throws(()=>M.avanceCaisse(caissier, { staffId:'inconnu', montant:1000, accord:accord(resp, '5555') }), /introuvable dans la liste/);
  assert.throws(()=>M.avanceCaisse(caissier, { nom:'Ali', montant:1000, accord:accord(resp, '5555') }), /introuvable dans la liste/, 'jamais par le nom');
  assert.throws(()=>M.avanceCaisse(caissier, { staffId:ali1.id, montant:0, accord:accord(resp, '5555') }), /Montant vide/);
  assert.throws(()=>M.avanceCaisse(caissier, { staffId:ali1.id, montant:1000 }), /ACCORD:responsable/);
  assert.throws(()=>M.avanceCaisse(caissier, { staffId:ali1.id, montant:1000, accord:accord(caissier, '4444') }), /responsable ou le gérant/);
  // employé archivé : plus dans la liste
  M.enregistrerStaff(admin, { id:ali2.id, nom:'Ali', role:'cuisine', actif:false });
  assert.throws(()=>M.avanceCaisse(resp, { staffId:ali2.id, montant:1000 }), /introuvable dans la liste/);
  // un responsable ne s'accorde pas une avance à lui-même
  assert.throws(()=>M.avanceCaisse(resp, { staffId:resp.id, montant:1000 }), /ACCORD:responsable/);
  assert.ok(M.avanceCaisse(resp, { staffId:resp.id, montant:1000, accord:accord(admin, '2468') }));
  assert.strictEqual(M.s.liste('avances').length, 1);
  // une sortie de caisse « avance salaire » tapée à la main est renvoyée vers « Avance sur salaire »
  assert.throws(()=>M.sortieCaisse(caissier, { montant:1000, motif:'Avance salaire Ali', accord:accord(resp, '5555') }), /Avance sur salaire/);
  assert.ok(M.sortieCaisse(caissier, { montant:500, motif:'Achat urgent', accord:accord(resp, '5555') }));
});

test('lot 7 : le code pointeuse est unique et jamais réutilisé', ()=>{
  const { M, admin, ali1, ali2 } = nouveau();
  assert.throws(()=>M.enregistrerStaff(admin, { nom:'Sami', role:'serveur', pin:'7777', gest:{ empCode:'12' } }), /déjà donné à Ali/);
  // Ali (12) change de code : 12 lui reste réservé
  M.enregistrerStaff(admin, { id:ali1.id, nom:'Ali', role:'serveur', gest:{ empCode:'20' } });
  assert.throws(()=>M.enregistrerStaff(admin, { nom:'Sami', role:'serveur', pin:'7777', gest:{ empCode:'12' } }), /jamais réutilisé/);
  assert.ok(M.s.liste('actions').some(a=>/Code pointeuse de Ali : 12 → 20/.test(a.quoi)));
  // Ali (13) archivé : son code n'est pas redonné
  M.enregistrerStaff(admin, { id:ali2.id, nom:'Ali', role:'cuisine', actif:false });
  assert.throws(()=>M.enregistrerStaff(admin, { nom:'Sami', role:'serveur', pin:'7777', gest:{ empCode:'13' } }), /archivé/);
  // un code neuf passe ; garder son propre code passe
  assert.ok(M.enregistrerStaff(admin, { nom:'Sami', role:'serveur', pin:'7777', gest:{ empCode:'30' } }).id);
  assert.ok(M.enregistrerStaff(admin, { id:ali1.id, nom:'Ali A.', role:'serveur', gest:{ empCode:'20' } }).id);
});

test('lot 7 (essai E7) : rien n\'est écrit dans les données de l\'ancienne application', ()=>{
  const { M, admin, caissier, resp, ali1, envois } = nouveau();
  M.avanceCaisse(caissier, { staffId:ali1.id, montant:2000, cle:'f1', accord:accord(resp, '5555') });
  M.enregistrerStaff(admin, { id:ali1.id, nom:'Ali Kaci', role:'serveur', gest:{ empCode:'21' } });
  const vers = envois.filter(e=>ANCIENNES.test(e.col)).map(e=>e.col);
  assert.deepStrictEqual(vers, [], 'aucun envoi vers Pointage, paie, Dépenses ou dossiers de l\'ancienne application');
  // l'écran de la fiche (public/js/rh.js) ne garde aucune écriture dans pointage_salaires / pointage_config
  const rh = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'rh.js'), 'utf8');
  assert.ok(!/collection\('pointage_[a-z]+'\)[^;]*\.(set|add|update)\(/.test(rh), 'aucune écriture vers Pointage depuis la fiche');
});
