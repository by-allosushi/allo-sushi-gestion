'use strict';
/* Liaison avec la caisse : vrais fichiers js/pointage-paie.js et js/liaison.js, base imitée en mémoire. Lancer : node --test outils/tests-liaison/ */
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const J = path.join(__dirname, '../../js/');
function app(){
  const docs = new Map(), ec = [], snapDoc = (p)=>({ id:p.split('/').pop(), exists:docs.has(p), data:()=>docs.get(p) && JSON.parse(JSON.stringify(docs.get(p))), metadata:{ fromCache:false } });
  const fusion = (a, b)=>{ for(const k in b) a[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) ? fusion(a[k] && typeof a[k] === 'object' ? a[k] : {}, b[k]) : b[k]; return a; };
  const tous = ()=>ec.forEach(f=>f());
  const ref = (p)=>({ path:p, id:p.split('/').pop(), parent:{ id:p.split('/')[0] }, async get(){ return snapDoc(p); }, async set(v, o){ docs.set(p, o && o.merge ? fusion(docs.get(p) || {}, v) : JSON.parse(JSON.stringify(v))); tous(); }, async delete(){ docs.delete(p); tous(); },
    onSnapshot(...a){ const f = a.find(x=>typeof x === 'function'), g = ()=>f(snapDoc(p)); ec.push(g); g(); } });
  let n = 0;
  const col = (c, filtre)=>({ doc:(id)=>ref(c + '/' + (id || 'auto' + (++n))), add(v){ return ref(c + '/auto' + (++n)).set(v); }, where:(k, op, v)=>col(c, (d)=>op === '>=' ? d[k] >= v : d[k] === v),
    onSnapshot(...a){ const f = a.find(x=>typeof x === 'function'), g = ()=>{ const l = [...docs.keys()].filter(p=>p.startsWith(c + '/') && (!filtre || filtre(docs.get(p)))).map(snapDoc); f({ docs:l, forEach:(h)=>l.forEach(h), metadata:{ fromCache:false } }); }; ec.push(g); g(); } });
  const iso = (d)=>d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const X = { console, db:{ collection:(c)=>col(c) }, session:{ isAdmin:true, username:'gerant' }, currentUser:'Gérant', activeModule:'', localStorage:{ getItem:()=>null, setItem(){} }, document:{ getElementById:()=>null }, confirm:()=>true, alert:(t)=>{ throw new Error(t); },
    setTimeout:()=>0, clearTimeout(){}, toLocalISO:iso, todayISO:()=>'2026-12-24', fmtDateShort:(d)=>d.split('-').reverse().join('/'), esc:(s)=>String(s), av_schedule(){}, pa_pubLoad(){}, sup_del:(r)=>r.delete(), firebase:{ firestore:{ FieldValue:{ delete:()=>null } } } };
  vm.createContext(X);
  for(const f of ['pointage-paie.js', 'liaison.js']) vm.runInContext(fs.readFileSync(J + f, 'utf8'), X, { filename:f });
  vm.runInContext('pt_toast = function(){}', X);
  const met = (p, v)=>{ docs.set(p, v); tous(); };
  met('pointage_config/employes', { emp:{ 5:{ name:'Mejdoub' }, 20:{ name:'Ali' } } }); met('pointage_config/groupes', { groups:[] });
  met('pointage_salaires/employes', { emp:{ 5:{ rate:250, transport:{ enabled:true, amount:200 } }, 20:{ payMode:'daily', rate:2400 } } });
  met('pointage_entries/m5', { kind:'congemode', code:5, mode:'twelfth' });
  const ev = (id, c, j, a, b)=>({ [id + 'a']:{ c, t:j + 'T' + a, y:0 }, [id + 'b']:{ c, t:j + 'T' + b, y:1 } });
  met('pointage_events/2026-12', { ev:Object.assign(ev('x', 5, '2026-12-17', '10:00', '18:00'), ev('y', 5, '2026-12-23', '10:00', '20:00'), ev('z', 20, '2026-12-23', '10:00', '18:00')) });
  met('lien_caisse/caisse', { actif:true, depuis:'2026-12-14' });
  X.pt_start();
  const lire = (s)=>vm.runInContext(s, X);
  return { X, docs, met, lire, ev, sync:()=>lire('li_sync()'), paie:(c, a, b)=>lire(`pt_withFilter('${a}','${b}',()=>pt_payroll(${c}, pt_compute().sessions.filter(s=>pt_inRange(pt_day(s.date)))))`), g:()=>docs.get('lien_caisse/gestion'), avance:(id, montant, date, annulee)=>met('lien_avances/' + id, { code:5, date, montant, annulee:!!annulee }) };
}
test('avance : créée une fois ; corrigée puis annulée ICI, la caisse est prévenue et ne la recrée jamais', async ()=>{
  const A = app(), P = ()=>A.paie(5, '2026-12-21', '2026-12-27').advancesTotal; A.avance('a1', 2000, '2026-12-23'); await A.sync(); await A.sync();
  assert.strictEqual(P(), 2000); assert.deepStrictEqual(A.g().avances.a1, { etat:'recue', montant:2000 });
  A.X.prompt = ()=>'1500'; await A.lire("li_modifier('avk_a1')"); await A.sync(); await A.sync(); assert.strictEqual(P(), 1500); assert.deepStrictEqual(A.g().avances.a1, { etat:'corrigee', montant:1500 });
  await A.lire("li_annuler('avk_a1')"); await A.sync(); await A.sync(); assert.strictEqual(P(), 0); assert.ok(!A.docs.has('pointage_entries/avk_a1')); assert.deepStrictEqual(A.g().avances.a1, { etat:'corrigee', montant:0 });
});
test('semaine clôturée : ni correction, ni ajout tout seul ; le gérant compte l\'avance sur la semaine en cours, ou ne change rien', async ()=>{
  const A = app(); A.avance('a1', 2000, '2026-12-17'); await A.sync();
  A.met('pointage_clotures/c', { kind:'week', from:'2026-12-14', to:'2026-12-20', rows:{ 5:{ rate:250, mode:'hourly', workedDays:1, transportTotal:200, reportOut:0 } } });
  A.X.alert = ()=>{}; A.X.prompt = ()=>'10'; await A.lire("li_modifier('avk_a1')"); await A.lire("li_annuler('avk_a1')"); assert.strictEqual(A.docs.get('pointage_entries/avk_a1').amount, 2000);
  A.avance('a2', 700, '2026-12-18'); await A.sync(); assert.deepStrictEqual(A.g().avances.a2, { etat:'cloturee', montant:0 }); await A.lire("li_compter('a2')"); await A.lire("li_compter('a2')"); await A.sync();
  assert.strictEqual(A.paie(5, '2026-12-21', '2026-12-27').advancesTotal, 700); assert.strictEqual(A.paie(5, '2026-12-14', '2026-12-20').advancesTotal, 2000); assert.deepStrictEqual(A.g().avances.a2, { etat:'recue', montant:700 });
  A.avance('a3', 300, '2026-12-18'); await A.sync(); await A.lire("li_ignorer('a3')"); await A.sync(); assert.strictEqual(A.g().avances.a3.etat, 'ignoree');
});
test('déjà notée à la main, ou code inconnu : signalée, jamais ajoutée seule', async ()=>{
  const A = app(); A.met('pointage_entries/main', { kind:'avance', code:5, date:'2026-12-23', amount:900, source:'depenses' }); A.avance('a1', 900, '2026-12-23'); A.met('lien_avances/a2', { code:77, date:'2026-12-23', montant:100, annulee:false }); await A.sync();
  assert.strictEqual(A.g().avances.a1.etat, 'double'); assert.strictEqual(A.g().avances.a2.etat, 'code'); assert.strictEqual(A.paie(5, '2026-12-21', '2026-12-27').advancesTotal, 900);
  await A.lire("li_compter('a1')"); await A.sync(); assert.strictEqual(A.paie(5, '2026-12-21', '2026-12-27').advancesTotal, 1800); assert.strictEqual(A.g().avances.a1.etat, 'recue');
});
test('salaires : total par jour sans nom ; une correction remplace ; taux figé à la clôture ; avances ignorées ; écrit seulement si changé', async ()=>{
  const A = app(); await A.sync(); const C20 = Math.min(2400 / 12, 2.5 / 30 * 2000);
  assert.strictEqual(A.g().jours['2026-12-23'], Math.round(2500 + 200 + 2500 / 12 + 2400 + C20)); assert.strictEqual(A.g().jours['2026-12-17'], Math.round(2000 + 200 + 2000 / 12)); assert.strictEqual(A.g().jours['2026-12-22'], 0);
  assert.ok(!/Mejdoub|Ali/.test(JSON.stringify(A.g()))); const maj = A.g().maj; await new Promise(r=>setTimeout(r, 5)); A.avance('a1', 300, '2026-12-23'); await A.sync();
  assert.strictEqual(A.g().jours['2026-12-23'], Math.round(2500 + 200 + 2500 / 12 + 2400 + C20)); const m2 = A.g().maj; assert.notStrictEqual(m2, maj); await new Promise(r=>setTimeout(r, 5)); await A.sync(); assert.strictEqual(A.g().maj, m2);
  A.met('pointage_events/2026-12', { ev:Object.assign(A.ev('x', 5, '2026-12-17', '10:00', '14:00'), A.ev('z', 20, '2026-12-23', '10:00', '18:00')) }); await A.sync();
  assert.strictEqual(A.g().jours['2026-12-17'], Math.round(1000 + 200 + 1000 / 12)); assert.strictEqual(A.g().jours['2026-12-23'], Math.round(2400 + C20));
  A.met('pointage_clotures/c', { kind:'week', from:'2026-12-14', to:'2026-12-20', rows:{ 5:{ rate:250, mode:'hourly', workedDays:1, transportTotal:200 } } }); A.met('pointage_salaires/employes', { emp:{ 5:{ rate:400 }, 20:{ payMode:'daily', rate:2400 } } }); await A.sync();
  assert.strictEqual(A.g().jours['2026-12-17'], Math.round(1000 + 200 + 1000 / 12));
});
test('désactivée : rien n\'est écrit ; réactivée : tout est rattrapé', async ()=>{
  const A = app(); A.met('lien_caisse/caisse', { actif:false, depuis:'2026-12-14' }); A.avance('a1', 2000, '2026-12-23'); await A.sync(); assert.ok(!A.g()); assert.ok(!A.docs.has('pointage_entries/avk_a1'));
  A.met('lien_caisse/caisse', { actif:true, depuis:'2026-12-14' }); await A.sync(); assert.strictEqual(A.docs.get('pointage_entries/avk_a1').amount, 2000); assert.ok(A.g().jours['2026-12-23']);
});
