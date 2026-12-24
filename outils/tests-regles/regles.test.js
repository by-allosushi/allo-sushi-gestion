'use strict';
/* Tests des règles Firestore (../../firestore.rules) sur l'émulateur Firebase de cet ordinateur.
   Aucune donnée réelle n'est lue ni écrite : projet « demo-allo-sushi », effacé à chaque test.
   Lancer : npm install puis npm test (dans outils/tests-regles ; Java 21 nécessaire pour l'émulateur).

   ERP lot 0 — contrôle demandé : avec un compte d'essai qui a seulement le droit Dépenses, une avance notée dans
   Dépenses arrive toujours dans la paie ; ce compte ne peut ni lire ni modifier un taux, un pointage ou une clôture. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, query, where, writeBatch, serverTimestamp } = require('firebase/firestore');

let env;
const COMPTES = {
  // uid Firebase : [utilisateur de l'application, fiche app_users]
  'uid-admin': ['gerant', { isAdmin:true, permissions:{} }],
  'uid-dep':   ['essai-depenses', { isAdmin:false, permissions:{ depenses:true } }],
  'uid-pt':    ['essai-pointage', { isAdmin:false, permissions:{ pointage:true } }],
  'uid-sop':   ['essai-cuisine', { isAdmin:false, permissions:{ sopstock:true } }],
};
const AVANCE = { kind:'avance', code:3, date:'2026-12-18', amount:5000, note:'Avance caisse', source:'depenses', mouvId:'m1', creePar:'Essai', creeLe:'2026-12-18T10:00:00.000Z' };

const db = (uid)=>env.authenticatedContext(uid).firestore();

test.before(async ()=>{
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085').split(':');
  env = await initializeTestEnvironment({
    projectId:'demo-allo-sushi',
    firestore:{ host, port:Number(port), rules:fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8') },
  });
});
test.after(async ()=>{ if(env) await env.cleanup(); });
test.beforeEach(async ()=>{
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx)=>{
    const f = ctx.firestore();
    for(const [uid, [userId, fiche]] of Object.entries(COMPTES)){
      await setDoc(doc(f, 'roles', uid), { userId });
      await setDoc(doc(f, 'app_users', userId), fiche);
    }
    await setDoc(doc(f, 'pointage_config', 'employes'), { emp:{ 3:{ name:'Karim', poste:'Wok' } } });
    await setDoc(doc(f, 'pointage_salaires', 'employes'), { emp:{ 3:{ taux:1200, mode:'heure' } } });
    await setDoc(doc(f, 'pointage_events', '2026-12'), { ev:{ a1:{ c:3, t:'2026-12-18T09:00', y:0 } } });
    await setDoc(doc(f, 'pointage_clotures', 'c1'), { from:'2026-12-06', to:'2026-12-12', code:3 });
    await setDoc(doc(f, 'pointage_entries', 'manuelle1'), { kind:'heures', code:3, date:'2026-12-17', hours:8, source:'pointage' });
    await setDoc(doc(f, 'pointage_entries', 'avance-pointage'), { kind:'avance', code:3, date:'2026-12-16', amount:2000, source:'pointage' });
  });
});

/* Effacement tracé, exactement comme l'application (sup_del dans js/connexion.js) */
function effacementTrace(f, userId, col, id, avant){
  const b = writeBatch(f), j = doc(collection(f, 'suppressions'));
  b.set(j, { col, doc:id, avant, par:userId, qui:'Essai', le:serverTimestamp() });
  b.set(doc(f, 'suppressions_dernier', col + '~' + id), { ref:j.id, le:serverTimestamp() });
  b.delete(doc(f, col, id));
  return b.commit();
}

/* ---------- Ce que le droit Dépenses garde ---------- */

test('Dépenses seul : lit les noms des employés (pointage_config)', async ()=>{
  const s = await assertSucceeds(getDoc(doc(db('uid-dep'), 'pointage_config', 'employes')));
  assert.strictEqual(s.data().emp[3].name, 'Karim');
});

test('Dépenses seul : une avance notée dans Dépenses arrive dans la paie', async ()=>{
  const dep = db('uid-dep');
  // le mouvement de Dépenses (avance sur salaire) et sa copie dans le Pointage, comme av_sync dans js/depenses.js
  await assertSucceeds(setDoc(doc(dep, 'depenses_mouvements', 'm1'), { type:'Charge', estAvanceSalaire:true, employeNom:'Karim', montant:5000, date:'2026-12-18' }));
  await assertSucceeds(setDoc(doc(dep, 'pointage_entries', 'avc_m1'), AVANCE));
  // la paie (droit Pointage) et le gérant la voient
  const vuePaie = await assertSucceeds(getDocs(collection(db('uid-pt'), 'pointage_entries')));
  assert.ok(vuePaie.docs.some(d=>d.id === 'avc_m1' && d.data().amount === 5000));
  await assertSucceeds(getDoc(doc(db('uid-admin'), 'pointage_entries', 'avc_m1')));
});

test('Dépenses seul : corrige puis efface sa propre avance (effacement tracé)', async ()=>{
  const dep = db('uid-dep');
  await assertSucceeds(setDoc(doc(dep, 'pointage_entries', 'avc_m1'), AVANCE));
  await assertSucceeds(setDoc(doc(dep, 'pointage_entries', 'avc_m1'), Object.assign({}, AVANCE, { amount:4500, modifieLe:'2026-12-18T11:00:00.000Z' })));
  const avant = (await assertSucceeds(getDoc(doc(dep, 'pointage_entries', 'avc_m1')))).data();
  await assertSucceeds(effacementTrace(dep, 'essai-depenses', 'pointage_entries', 'avc_m1', avant));
});

/* ---------- Ce que le droit Dépenses perd ---------- */

test('Dépenses seul : ne lit ni ne modifie un taux (pointage_salaires)', async ()=>{
  const dep = db('uid-dep');
  await assertFails(getDoc(doc(dep, 'pointage_salaires', 'employes')));
  await assertFails(getDocs(collection(dep, 'pointage_salaires')));
  await assertFails(setDoc(doc(dep, 'pointage_salaires', 'employes'), { emp:{ 3:{ taux:9999 } } }, { merge:true }));
  await assertFails(updateDoc(doc(dep, 'pointage_salaires', 'employes'), { 'emp.3.taux':9999 }));
  await assertFails(effacementTrace(dep, 'essai-depenses', 'pointage_salaires', 'employes', null));
});

test('Dépenses seul : ne lit ni ne modifie un pointage (pointage_events, heures)', async ()=>{
  const dep = db('uid-dep');
  await assertFails(getDoc(doc(dep, 'pointage_events', '2026-12')));
  await assertFails(getDocs(collection(dep, 'pointage_events')));
  await assertFails(setDoc(doc(dep, 'pointage_events', '2026-12'), { ev:{ a2:{ c:3, t:'2026-12-18T23:00', y:1 } } }, { merge:true }));
  await assertFails(deleteDoc(doc(dep, 'pointage_events', '2026-12')));
  // les heures saisies dans le Pointage
  await assertFails(getDoc(doc(dep, 'pointage_entries', 'manuelle1')));
  await assertFails(setDoc(doc(dep, 'pointage_entries', 'manuelle1'), { kind:'heures', code:3, date:'2026-12-17', hours:12, source:'pointage' }));
  await assertFails(setDoc(doc(dep, 'pointage_entries', 'nouvelle'), { kind:'heures', code:3, date:'2026-12-18', hours:10, source:'depenses' }));
});

test('Dépenses seul : ne lit ni ne modifie une clôture (pointage_clotures)', async ()=>{
  const dep = db('uid-dep');
  await assertFails(getDoc(doc(dep, 'pointage_clotures', 'c1')));
  await assertFails(getDocs(collection(dep, 'pointage_clotures')));
  await assertFails(setDoc(doc(dep, 'pointage_clotures', 'c2'), { from:'2026-12-13', to:'2026-12-19', code:3 }));
  await assertFails(updateDoc(doc(dep, 'pointage_clotures', 'c1'), { to:'2026-12-01' }));
  await assertFails(effacementTrace(dep, 'essai-depenses', 'pointage_clotures', 'c1', null));
});

test('Dépenses seul : ne modifie plus la liste des employés', async ()=>{
  const dep = db('uid-dep');
  await assertFails(setDoc(doc(dep, 'pointage_config', 'employes'), { emp:{ 3:{ name:'Autre' } } }, { merge:true }));
  await assertFails(effacementTrace(dep, 'essai-depenses', 'pointage_config', 'employes', null));
});

test('Dépenses seul : pas d\'autre ligne de paie que ses avances', async ()=>{
  const dep = db('uid-dep');
  // ne lit pas la liste des lignes de paie, même filtrée sur les avances
  await assertFails(getDocs(collection(dep, 'pointage_entries')));
  await assertFails(getDocs(query(collection(dep, 'pointage_entries'), where('kind', '==', 'avance'))));
  // une avance saisie dans le Pointage : ni lue, ni modifiée, ni effacée
  await assertFails(getDoc(doc(dep, 'pointage_entries', 'avance-pointage')));
  await assertFails(setDoc(doc(dep, 'pointage_entries', 'avance-pointage'), { kind:'avance', code:3, date:'2026-12-16', amount:1, source:'depenses' }));
  await assertFails(effacementTrace(dep, 'essai-depenses', 'pointage_entries', 'avance-pointage', null));
  // pas de prime, de prêt ou d'avance d'une autre source
  await assertFails(setDoc(doc(dep, 'pointage_entries', 'x1'), { kind:'prime', code:3, date:'2026-12-18', amount:3000, source:'depenses' }));
  await assertFails(setDoc(doc(dep, 'pointage_entries', 'x2'), Object.assign({}, AVANCE, { source:'pointage' })));
  // une « avance » négative augmenterait la paie : refusée
  await assertFails(setDoc(doc(dep, 'pointage_entries', 'x3'), Object.assign({}, AVANCE, { amount:-5000 })));
  await assertFails(setDoc(doc(dep, 'pointage_entries', 'x4'), Object.assign({}, AVANCE, { amount:'5000' })));
  // sa propre avance ne peut pas devenir une autre ligne de paie
  await assertSucceeds(setDoc(doc(dep, 'pointage_entries', 'avc_m1'), AVANCE));
  await assertFails(setDoc(doc(dep, 'pointage_entries', 'avc_m1'), Object.assign({}, AVANCE, { kind:'heures', hours:10 })));
  await assertFails(updateDoc(doc(dep, 'pointage_entries', 'avc_m1'), { source:'pointage' }));
});

/* ---------- Rien ne change pour les autres ---------- */

test('Droit Pointage : garde tout le Pointage', async ()=>{
  const pt = db('uid-pt');
  await assertSucceeds(getDoc(doc(pt, 'pointage_salaires', 'employes')));
  await assertSucceeds(setDoc(doc(pt, 'pointage_salaires', 'employes'), { emp:{ 3:{ taux:1300 } } }, { merge:true }));
  await assertSucceeds(getDocs(collection(pt, 'pointage_events')));
  await assertSucceeds(setDoc(doc(pt, 'pointage_events', '2026-12'), { ev:{ a2:{ c:3, t:'2026-12-18T23:00', y:1 } } }, { merge:true }));
  await assertSucceeds(getDocs(collection(pt, 'pointage_clotures')));
  await assertSucceeds(setDoc(doc(pt, 'pointage_clotures', 'c2'), { from:'2026-12-13', to:'2026-12-19', code:3 }));
  await assertSucceeds(setDoc(doc(pt, 'pointage_config', 'employes'), { emp:{ 4:{ name:'Sara' } } }, { merge:true }));
  await assertSucceeds(setDoc(doc(pt, 'pointage_entries', 'manuelle2'), { kind:'heures', code:3, date:'2026-12-18', hours:8, source:'pointage' }));
  const avant = (await getDoc(doc(pt, 'pointage_entries', 'manuelle1'))).data();
  await assertSucceeds(effacementTrace(pt, 'essai-pointage', 'pointage_entries', 'manuelle1', avant));
});

test('Gérant (administrateur) : garde tout', async ()=>{
  const a = db('uid-admin');
  await assertSucceeds(getDoc(doc(a, 'pointage_salaires', 'employes')));
  await assertSucceeds(getDocs(collection(a, 'pointage_entries')));
  await assertSucceeds(getDocs(collection(a, 'pointage_events')));
  await assertSucceeds(getDocs(collection(a, 'pointage_clotures')));
  await assertSucceeds(setDoc(doc(a, 'pointage_entries', 'avc_m9'), AVANCE));
  await assertSucceeds(deleteDoc(doc(a, 'pointage_clotures', 'c1')));
});

test('SOP Stock : lit toujours les noms, rien d\'autre du Pointage', async ()=>{
  const sop = db('uid-sop');
  await assertSucceeds(getDoc(doc(sop, 'pointage_config', 'employes')));
  await assertFails(getDoc(doc(sop, 'pointage_salaires', 'employes')));
  await assertFails(setDoc(doc(sop, 'pointage_entries', 'avc_m1'), AVANCE));
});

/* ---------- Nettoyage du 19/12/2026 : plus de règles pour l'ancienne caisse ni les rubriques supprimées ---------- */

test('Nettoyage : même le gérant ne lit ni n\'écrit plus les données de l\'ancienne caisse et des rubriques supprimées', async ()=>{
  const a = db('uid-admin');
  for(const c of ['pos_jours', 'pos_commandes', 'pos_carte', 'pos_meta', 'pos_staff', 'pos_tresorerie', 'pos_livreurs', 'rh_fiches',
    'st_articles', 'st_receptions', 'hc_releves', 'pl_semaines', 'rh_dossiers', 'ft_fiches']){
    await assertFails(getDoc(doc(a, c, 'x')));
    await assertFails(setDoc(doc(a, c, 'x'), { essai:true }));
  }
  const anonyme = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(anonyme, 'pos_carte', 'carte')));
  await assertFails(setDoc(doc(anonyme, 'pos_enligne', 'x'), { essai:true }));
});

test('Nettoyage : un ancien compte d\'appareil ne lit plus les fiches de paie des autres ; chacun lit toujours la sienne', async ()=>{
  await env.withSecurityRulesDisabled(async (ctx)=>{
    const f = ctx.firestore();
    await setDoc(doc(f, 'roles', 'uid-app'), { userId:'appareil-pc' });
    await setDoc(doc(f, 'app_users', 'appareil-pc'), { isAdmin:false, appareil:true, permissions:{ paie:true } });
    await setDoc(doc(f, 'roles', 'uid-emp'), { userId:'karim' });
    await setDoc(doc(f, 'app_users', 'karim'), { isAdmin:false, empCode:3, permissions:{ paie:true } });
    await setDoc(doc(f, 'paie_fiches', '3'), { net:30000 });
  });
  await assertFails(getDoc(doc(db('uid-app'), 'paie_fiches', '3')));
  await assertSucceeds(getDoc(doc(db('uid-emp'), 'paie_fiches', '3')));
});

test('Liaison caisse : le compte réservé écrit seulement ses avances et son état, et ne lit ni nom, ni salaire, ni paie', async ()=>{
  await env.withSecurityRulesDisabled(async (ctx)=>{ const f = ctx.firestore(); await setDoc(doc(f, 'roles', 'uid-lien'), { lienCaisse:true }); await setDoc(doc(f, 'lien_caisse', 'gestion'), { jours:{}, maj:'1' }); });
  const L = db('uid-lien'), A = { code:3, date:'2026-12-24', montant:2000, annulee:false, le:'x' };
  await assertSucceeds(setDoc(doc(L, 'lien_avances', 'a1'), A)); await assertSucceeds(setDoc(doc(L, 'lien_avances', 'a1'), { ...A, annulee:true }));
  await assertFails(setDoc(doc(L, 'lien_avances', 'a2'), { ...A, montant:-5 })); await assertFails(setDoc(doc(L, 'lien_avances', 'a2'), { ...A, nom:'x' })); await assertFails(deleteDoc(doc(L, 'lien_avances', 'a1')));
  await assertSucceeds(setDoc(doc(L, 'lien_caisse', 'caisse'), { actif:true, depuis:'2026-12-24', le:'x' })); await assertSucceeds(getDoc(doc(L, 'lien_caisse', 'gestion'))); await assertFails(setDoc(doc(L, 'lien_caisse', 'gestion'), { jours:{} }));
  for(const [c, d] of [['pointage_config', 'employes'], ['pointage_salaires', 'employes'], ['pointage_events', '2026-12'], ['pointage_entries', 'manuelle1'], ['pointage_clotures', 'c1'], ['app_users', 'gerant']]){ await assertFails(getDoc(doc(L, c, d))); await assertFails(setDoc(doc(L, c, d), { x:1 })); }
  await assertFails(setDoc(doc(L, 'diag_lectures', 'x'), { x:1 }));
  await assertSucceeds(setDoc(doc(db('uid-pt'), 'lien_caisse', 'gestion'), { jours:{}, maj:'2' })); await assertSucceeds(getDocs(collection(db('uid-pt'), 'lien_avances')));
  await assertFails(setDoc(doc(db('uid-pt'), 'lien_avances', 'a3'), A)); await assertFails(setDoc(doc(db('uid-admin'), 'lien_caisse', 'caisse'), { actif:true, depuis:'x', le:'x' }));
  for(const u of ['uid-dep', 'uid-sop']){ await assertFails(getDoc(doc(db(u), 'lien_caisse', 'gestion'))); await assertFails(getDocs(collection(db(u), 'lien_avances'))); }
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'lien_caisse', 'gestion')));
});
