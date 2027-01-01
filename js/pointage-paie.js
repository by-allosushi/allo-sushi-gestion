/* Allo Sushi Gestion — rubrique Pointage et paie (repris tel quel de index.html) */
/* ==================== MODULE POINTAGE & PAIE ==================== */
/* Données Firestore :
   - pointage_events        : 1 document par mois  { ev: { <id>: { c: code, t: ISO, y: 0|1 } } }
   - pointage_config/employes : { emp: { <code>: { name, poste, actif, autoPresent, extra } } }  (lu aussi par la cuisine)
   - pointage_salaires/employes : { emp: { <code>: { payMode, rate, transport:{enabled,amount}, dp, congeHours, congeRate } }, dpRate }
   - pointage_entries       : primes, jours off, avances, sessions manuelles, corrections résolues */
const pt_eventsCol = db.collection('pointage_events');
const pt_configRef = db.collection('pointage_config').doc('employes');
const pt_entriesCol = db.collection('pointage_entries');
/* pointage_salaires/employes : { emp:{ <code>:{ payMode, rate, transport, dp, congeHours, congeRate } }, dpRate, copieLe }
   Boîte réservée aux salaires (lisible seulement par l'admin et les droits Pointage / Dépenses), séparée des noms
   que la cuisine doit pouvoir lire. Étape 2 : l'application lit et écrit les salaires ici ; pointage_config/employes
   ne garde que nom, poste, actif, présence, extra. Si une ancienne version de l'application y réécrit un salaire,
   l'admin le ramène automatiquement ici (voir pt_salMove). */
const pt_salRef = db.collection('pointage_salaires').doc('employes');
const PT_SAL_KEYS = ['payMode', 'rate', 'transport', 'dp', 'congeHours', 'congeRate'];
/* pointage_config/ignores : { k:{<clé pointage>:true}, c:{<code>:true} } — pointages / employés écartés volontairement :
   un nouvel import du fichier du pointeur (qui contient tout l'historique) ne les fait pas revenir. */
const pt_ignoreRef = db.collection('pointage_config').doc('ignores');
/* pointage_config/groupes : { groups: [[code,...], ...] } — employés qui se relaient sur un même poste, pour repérer
   quand la sortie de l'un dépasse l'entrée de l'autre (heure supplémentaire non voulue). */
const pt_groupsRef = db.collection('pointage_config').doc('groupes');
/* pointage_config/chevauchements_ignores : { k:{<clé chevauchement>:true} } — chevauchements examinés et volontairement gardés tels quels. */
const pt_overlapIgnoreRef = db.collection('pointage_config').doc('chevauchements_ignores');
/* pointage_config/anomalies_ignorees : { k:{<clé anomalie>:true}, before:'AAAA-MM-JJ'|null } — anomalies écartées de la liste
   (une par une, ou toutes celles datées avant une date). Les pointages eux-mêmes ne sont jamais modifiés. */
const pt_anIgnRef = db.collection('pointage_config').doc('anomalies_ignorees');
/* pointage_clotures : un document par période de paie clôturée (figée)
   { from, to, createdAt, createdBy, rows:{ <code employé>:{ name, hours, rate, mode, workedDays, baseWage, transportTotal,
     bonusesTotal, subTotal, leavesTotal, advancesTotal, net, paid } } }   (rows est une table, pas un tableau : Firestore) */
const pt_cloturesCol = db.collection('pointage_clotures');
const PT_DEFAULT_NAMES = {5:'Mejdoub',8:'Fatima',10:'Kadi',15:'Sidahmed',16:'Marwa',17:'Meriem',18:'Hamid',19:'Nabil',20:'Ali'};
const PT_SUGGESTED_NAMES = ['Mejdoub','Ali','Kadi','Nabil','Meriem','Marwa','Hamid','Nacira']; // suggestions seulement : la saisie reste libre
const PT_DEFAULT_GROUPS = [[5,20],[10,19],[16,17,18]]; // Mejdoub/Ali · Kadi/Nabil · Marwa/Meriem/Hamid

let pt_events = [];          // [{id, code, dt(ISO), type}]
let pt_emp = {};             // { code: {...} }
let pt_entries = [];         // [{id, kind, code, date, amount, hours, note, ...}]
let pt_ign = { k:{}, c:{} };
let pt_groups = [];           // [[code,...], ...]
let pt_groupsSeeded = false;
let pt_ovIgn = {};
let pt_anIgn = { k:{}, before:null };
let pt_clotures = [];
let pt_eventsVersion = 0, pt_computeCache = null; // mémoire du calcul sessions/anomalies, invalidée quand les pointages changent
let pt_ready = { events:false, cfg:false, sal:false, entries:false, ign:false, groups:false, ovIgn:false, anIgn:false, clot:false };
let pt_started = false, pt_error = '', pt_loadStartedAt = null;
let pt_tab = 'employes', pt_sel = null, pt_openFix = null, pt_anomList = [];
let pt_ovList = [], pt_ovOpen = null;
let pt_filter = { from:null, to:null };
let pt_showClosed = false; // false : les jours clôturés sont masqués des listes de travail (anomalies, pointages…)
let pt_idn = 0;

/* ---------- utilitaires ---------- */
function pt_e(v){ return esc(v==null ? '' : String(v)); }
function pt_fmtMoney(n){ return Math.round(Number(n)||0).toLocaleString('fr-FR') + ' DA'; }
function pt_fmtH(h){ const m = Math.round((Number(h) || 0) * 60), a = Math.abs(m); return (m < 0 ? '−' : '') + String(Math.floor(a / 60)).padStart(2, '0') + ':' + String(a % 60).padStart(2, '0'); } // heures décimales → hh:mm (affichage seulement)
function pt_parseHours(v){ const t = String(v == null ? '' : v).trim().toLowerCase().replace(/\s/g, ''); let m = t.match(/^(\d+)[:h](\d{1,2})$/); if(m) return Number(m[1]) + Number(m[2]) / 60; m = t.match(/^(\d+)h$/); if(m) return Number(m[1]); return pt_num(t); } // accepte 8:30, 8h30, 8,5
function pt_hhmm(d){ return String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0'); }
function pt_dm(d){ return String(d.getDate()).padStart(2,'0') + '/' + String(d.getMonth()+1).padStart(2,'0'); }
function pt_fmtDT(d){ return pt_dm(d) + ' ' + pt_hhmm(d); }
function pt_day(d){ return toLocalISO(d); }
function pt_newId(){ pt_idn++; return Date.now().toString(36) + Math.random().toString(36).slice(2,7) + pt_idn.toString(36); }
function pt_inRange(dk){
  if(pt_filter.from && dk < pt_filter.from) return false;
  if(pt_filter.to && dk > pt_filter.to) return false;
  return true;
}
function pt_download(filename, blobParts, type){
  const blob = new Blob(blobParts, { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href), 1000);
}

/* ---------- employés ---------- */
function pt_codes(){
  const s = new Set(pt_events.map(e=>e.code));
  Object.keys(pt_emp).forEach(k=>s.add(Number(k)));
  return Array.from(s).filter(c=>!isNaN(c)).sort((a,b)=>a-b);
}
function pt_isActive(c){ const e = pt_emp[c]; return !(e && e.actif === false); }
function pt_activeCodes(){ return pt_codes().filter(pt_isActive); }
function pt_name(c){ const e=pt_emp[c]; if(e && e.name) return e.name; if(PT_DEFAULT_NAMES[c]) return PT_DEFAULT_NAMES[c]; return 'Code ' + c + ' (à identifier)'; }
function pt_poste(c){ return (pt_emp[c] && pt_emp[c].poste) || ''; }
function pt_label(c){ const p=pt_poste(c), dp = (typeof pt_departDate === 'function') ? pt_departDate(c) : ''; return pt_name(c) + (p ? ' — ' + p : '') + (dp ? ' — sorti le ' + dp.slice(8) + '/' + dp.slice(5, 7) : ''); }
function pt_rate(c){ return Number(pt_emp[c] && pt_emp[c].rate) || 0; }
function pt_mode(c){ return (pt_emp[c] && pt_emp[c].payMode) === 'daily' ? 'daily' : 'hourly'; }
function pt_transport(c){ const t=(pt_emp[c] && pt_emp[c].transport) || {}; return { enabled:!!t.enabled, amount:Number(t.amount)||0 }; }

/* ---------- écoute Firestore (démarrée à la première ouverture du module) ---------- */
/* Firestore interdit les tableaux imbriqués (un array direct dans un array) : les groupes sont donc
   stockés comme un tableau d'objets { codes:[...] } plutôt qu'un tableau de tableaux. */
function pt_groupsToDoc(groups){ return { groups: (groups || []).map(g=>({ codes: g || [] })) }; }
function pt_groupsFromDoc(data){ return ((data && data.groups) || []).map(g=>Array.isArray(g) ? g : ((g && g.codes) || [])); }
let pt_renderQueued = false;
// plusieurs écoutes Firestore répondent presque en même temps au chargement : on ne redessine qu'une fois
function pt_scheduleRender(){ if(pt_renderQueued) return; pt_renderQueued = true; Promise.resolve().then(()=>{ pt_renderQueued = false; pt_render(); if(activeModule === 'paie' && typeof pa_render === 'function') pa_render(); if(activeModule === 'users' && typeof uu_render === 'function'){ uu_render(); uu_fillNewEmp(); } }); }
let pa_vues = {};
/* ---------- salaires : lecture fusionnée et déplacement vers la boîte réservée ---------- */
let pt_cfgData = {}, pt_salData = {};                       // contenus reçus des deux documents
let pt_cfgRaw = null, pt_salMoveBusy = false, pt_salMoveOff = false, pt_salMoveCount = 0;
function pt_mergeEmp(){ // nom/poste depuis pointage_config, salaires depuis pointage_salaires ; un salaire encore présent dans
  // pointage_config (écrit par une ancienne version) est le plus récent : il l'emporte en attendant d'être déplacé
  const base = pt_cfgData.emp || {}, sal = pt_salData.emp || {}, out = {};
  new Set([...Object.keys(base), ...Object.keys(sal)]).forEach(c=>{ out[c] = Object.assign({}, sal[c] || {}, base[c] || {}); });
  pt_emp = out;
  const d1 = Number(pt_cfgData.dpRate), d2 = Number(pt_salData.dpRate);
  pt_dpRateV = d1 > 0 ? d1 : (d2 > 0 ? d2 : 200);
}
function pt_salSplit(patch){ // sépare un changement : champs salaire d'un côté, le reste de l'autre
  const sal = {}, rest = {};
  Object.keys(patch || {}).forEach(k=>{ (PT_SAL_KEYS.includes(k) ? sal : rest)[k] = patch[k]; });
  return { sal, rest };
}
async function pt_salMove(){ // admin : déplace en une seule opération les salaires restés dans pointage_config
  if(pt_salMoveOff || pt_salMoveBusy || !(session && session.isAdmin) || pt_cfgRaw === null || !pt_ready.sal) return;
  const src = pt_cfgRaw.emp || {}, put = {}, del = {}; let n = 0;
  Object.keys(src).forEach(c=>{ const e = src[c] || {}; PT_SAL_KEYS.forEach(k=>{ if(e[k] !== undefined){ (put[c] = put[c] || {})[k] = e[k]; (del[c] = del[c] || {})[k] = PT_DEL(); n++; } }); });
  const hasDp = pt_cfgRaw.dpRate !== undefined;
  if(!n && !hasDp) return;
  if(++pt_salMoveCount > 20){ pt_salMoveOff = true; console.warn('Déplacement des salaires : arrêté (trop de tentatives).'); return; }
  pt_salMoveBusy = true;
  try{
    const batch = db.batch(), salPart = { emp:put, deplaceLe:new Date().toISOString() }, cfgPart = { emp:del };
    if(hasDp){ salPart.dpRate = pt_cfgRaw.dpRate; cfgPart.dpRate = PT_DEL(); }
    batch.set(pt_salRef, salPart, { merge:true });   // d'abord la copie…
    batch.set(pt_configRef, cfgPart, { merge:true }); // …et le retrait, dans la même opération (tout ou rien)
    await batch.commit();
    pt_cfgRaw = null;   // on attend la nouvelle version confirmée par le serveur avant tout autre déplacement
  }catch(e){ pt_salMoveOff = true; console.warn('Déplacement des salaires impossible :', e); }
  finally{ pt_salMoveBusy = false; }
}
function pt_salMoveStart(){
  if(!(session && session.isAdmin)) return;
  // uniquement d'après les données confirmées par le serveur (pas le cache de l'appareil)
  pt_configRef.onSnapshot({ includeMetadataChanges:true }, (doc)=>{ if(doc.metadata.fromCache || doc.metadata.hasPendingWrites || !doc.exists) return; pt_cfgRaw = doc.data() || {}; pt_salMove(); }, (e)=>{ pt_salMoveOff = true; console.warn(e); });
}
function pt_start(){
  if(pt_started) return;
  pt_started = true;
  if(session && session.isAdmin){ // suivi des consultations de fiche de paie (admin uniquement)
    pa_pubLoad();
    db.collection('paie_vues').onSnapshot((snap)=>{ const o = {}; snap.forEach(d=>{ o[d.id] = d.data() || {}; }); pa_vues = o; pt_scheduleRender(); }, (err)=>console.error(err));
    pt_salMoveStart();
  }
  if(typeof li_start === 'function') li_start();   // liaison avec la caisse
  pt_loadStartedAt = Date.now();
  setTimeout(()=>{ if(activeModule === 'pointage') pt_render(); }, 5000); // force un nouvel essai d'affichage même si aucune donnée n'est jamais arrivée
  try{ const raw = localStorage.getItem('pt-period'); if(raw) pt_filter = JSON.parse(raw); }catch(e){}
  try{ pt_showClosed = localStorage.getItem('pt-show-closed') === '1'; }catch(e){}
  const onErr = (err)=>{ console.error(err); pt_error = (err && err.message) || 'Lecture impossible'; pt_render(); if(typeof pa_render === 'function') pa_render(); };
  pt_eventsCol.onSnapshot((snap)=>{
    const list = [];
    snap.forEach(d=>{
      const ev = (d.data() || {}).ev || {};
      for(const id in ev){ const e = ev[id]; if(e) list.push({ id, code:Number(e.c), dt:e.t, type:Number(e.y) }); }
    });
    pt_events = list; pt_eventsVersion++; pt_ready.events = true; pt_scheduleRender();
  }, onErr);
  pt_configRef.onSnapshot((doc)=>{
    const data = doc.exists ? (doc.data() || {}) : {};
    pt_cfgData = data; pt_mergeEmp(); pt_ready.cfg = true; pt_scheduleRender();
  }, onErr);
  pt_salRef.onSnapshot((doc)=>{
    pt_salData = doc.exists ? (doc.data() || {}) : {}; pt_mergeEmp(); pt_ready.sal = true; pt_scheduleRender(); pt_salMove();
  }, onErr);
  pt_ignoreRef.onSnapshot((doc)=>{
    const d = doc.exists ? (doc.data() || {}) : {};
    pt_ign = { k:d.k || {}, c:d.c || {} }; pt_ready.ign = true; pt_scheduleRender();
  }, onErr);
  pt_groupsRef.onSnapshot((doc)=>{
    if(doc.exists){ pt_groups = pt_groupsFromDoc(doc.data() || {}); }
    else if(!pt_groupsSeeded){ pt_groupsSeeded = true; pt_groups = PT_DEFAULT_GROUPS; pt_groupsRef.set(pt_groupsToDoc(PT_DEFAULT_GROUPS)).catch(()=>{}); }
    pt_ready.groups = true; pt_scheduleRender();
  }, onErr);
  pt_overlapIgnoreRef.onSnapshot((doc)=>{
    const d = doc.exists ? (doc.data() || {}) : {};
    pt_ovIgn = d.k || {}; pt_ready.ovIgn = true; pt_scheduleRender();
  }, onErr);
  pt_anIgnRef.onSnapshot((doc)=>{
    const d = doc.exists ? (doc.data() || {}) : {};
    pt_anIgn = { k:d.k || {}, before:d.before || null }; pt_ready.anIgn = true; pt_scheduleRender();
  }, onErr);
  pt_cloturesCol.onSnapshot((snap)=>{
    const list = []; snap.forEach(d=>list.push({ id:d.id, ...d.data() }));
    pt_clotures = list; pt_ready.clot = true; pt_scheduleRender(); av_schedule();
  }, onErr);
  pt_entriesCol.onSnapshot((snap)=>{
    const list = [];
    snap.forEach(d=>list.push({ id:d.id, ...d.data() }));
    pt_entries = list; pt_ready.entries = true; pt_scheduleRender(); av_schedule();
  }, onErr);
}

/* ---------- écritures Firestore ---------- */
const PT_DEL = ()=>firebase.firestore.FieldValue.delete();
async function pt_commit(ops){
  if(!(session && session.isAdmin)){   // hors administrateur : chaque suppression est notée dans l'historique des suppressions
    const dels = ops.filter(op=>op.t==='del'); ops = ops.filter(op=>op.t!=='del');
    if(dels.length){ await pt_commit(ops); for(const op of dels) await sup_del(op.ref); return; }
  }
  for(let i=0; i<ops.length; i+=400){
    const batch = db.batch();
    ops.slice(i, i+400).forEach(op=>{
      if(op.t==='set') batch.set(op.ref, op.data, { merge:true });
      else if(op.t==='del') batch.delete(op.ref);
    });
    await batch.commit();
  }
}
function pt_monthRef(mk){ return pt_eventsCol.doc(mk); }
function pt_evKey(code, iso, type){ return code + '_' + String(iso).slice(0,16).replace(/\D/g, '') + '_' + type; }
function pt_ignoreOp(evs){ const k = {}; evs.forEach(e=>{ k[pt_evKey(e.code, e.dt, e.type)] = true; }); return { t:'set', ref:pt_ignoreRef, data:{ k } }; }
function pt_isIgnored(code, iso, type){ return !!(pt_ign.c[code] || pt_ign.k[pt_evKey(code, iso, type)]); }
async function pt_addEvents(list){ // [{code, iso, type}]
  const byMonth = {};
  list.forEach(e=>{ const mk = e.iso.slice(0,7); (byMonth[mk] = byMonth[mk] || {})[pt_newId()] = { c:e.code, t:e.iso, y:e.type }; });
  await pt_commit(Object.keys(byMonth).map(mk=>({ t:'set', ref:pt_monthRef(mk), data:{ ev:byMonth[mk] } })));
}
async function pt_updateEvent(id, patch){
  const e = pt_events.find(x=>x.id===id); if(!e) return;
  const n = { ...e, ...patch };
  const oldMk = e.dt.slice(0,7), newMk = n.dt.slice(0,7);
  const ops = [];
  if(pt_evKey(e.code, e.dt, e.type) !== pt_evKey(n.code, n.dt, n.type)) ops.push(pt_ignoreOp([e])); // l'ancien pointage ne reviendra pas à l'import
  if(oldMk !== newMk) ops.push({ t:'set', ref:pt_monthRef(oldMk), data:{ ev:{ [id]:PT_DEL() } } });
  ops.push({ t:'set', ref:pt_monthRef(newMk), data:{ ev:{ [id]:{ c:n.code, t:n.dt, y:n.type } } } });
  await pt_commit(ops);
}
async function pt_deleteEvents(ids, opts){
  const byMonth = {}, gone = [];
  ids.forEach(id=>{ const e = pt_events.find(x=>x.id===id); if(e){ gone.push(e); const mk = e.dt.slice(0,7); (byMonth[mk] = byMonth[mk] || {})[id] = PT_DEL(); } });
  const ops = Object.keys(byMonth).map(mk=>({ t:'set', ref:pt_monthRef(mk), data:{ ev:byMonth[mk] } }));
  if(gone.length && !(opts && opts.noIgnore)) ops.push(pt_ignoreOp(gone)); // supprimé volontairement : ne reviendra pas à l'import
  await pt_commit(ops);
}
function pt_setEmp(code, patch){ // salaires → pointage_salaires (et retrait d'un éventuel reste dans pointage_config) ; le reste → pointage_config
  const p = pt_salSplit(patch), batch = db.batch();
  if(Object.keys(p.sal).length){
    const del = {}; Object.keys(p.sal).forEach(k=>{ del[k] = PT_DEL(); });
    batch.set(pt_salRef, { emp:{ [code]: p.sal } }, { merge:true });
    batch.set(pt_configRef, { emp:{ [code]: del } }, { merge:true });
  }
  if(Object.keys(p.rest).length) batch.set(pt_configRef, { emp:{ [code]: p.rest } }, { merge:true });
  return batch.commit();
}
function pt_addEntryDoc(data){ return pt_entriesCol.add({ ...data, creePar: (typeof currentUser!=='undefined' ? currentUser : ''), creeLe: new Date().toISOString() }); }

/* ---------- import ZKBio ---------- */
function pt_parseRaw(text){
  // Formats acceptés :
  //  1) export ZKBio       : code <TAB> jj/mm/aaaa hh:mm        <TAB> 0|1
  //  2) fichier brut appareil : code <TAB> aaaa-mm-jj hh:mm:ss  <TAB> vérif <TAB> statut <TAB> ...
  //     statut : 0 Entrée · 1 Sortie · 2 Sortie pause · 3 Entrée pause · 4 Entrée heures sup. · 5 Sortie heures sup.
  const STATUS = { 0:0, 1:1, 2:1, 3:0, 4:0, 5:1 };
  const lines = text.split(/\r?\n/);
  const out = [];
  for (const raw of lines){
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split("\t").length >= 3 ? line.split("\t") : line.split(/\s{2,}|,|;/);
    if (parts.length < 3) continue;
    const code = parseInt(parts[0], 10);
    if (isNaN(code)) continue; // ligne d'en-tête ou déchet
    const dtStr = parts[1].trim();
    let dt = null, type = NaN;
    let m = dtStr.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (m){ // fichier brut de l'appareil : le statut est en 4e colonne
      dt = new Date(+m[1], +m[2]-1, +m[3], +m[4], +m[5], 0);
      const st = parseInt((parts.length >= 4 ? parts[3] : parts[2]).trim(), 10);
      type = (st in STATUS) ? STATUS[st] : NaN;
    } else {
      m = dtStr.match(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/);
      if (m){
        dt = new Date(+m[3], +m[2]-1, +m[1], +m[4], +m[5], 0);
        type = parseInt(parts[2].trim(), 10);
      }
    }
    if (!dt || isNaN(dt.getTime()) || (type !== 0 && type !== 1)) continue;
    out.push({ code, iso: dt.toISOString(), type }); // secondes ignorées : deux pointages dans la même minute n'en font qu'un
  }
  return out;
}
/* ---------- import ZKBio ---------- */
function pt_status(msg, cls){
  const el = document.getElementById('pt-import-status');
  if(el){ el.textContent = msg; el.style.color = cls==='err' ? 'var(--rust)' : 'var(--moss)'; }
}
async function pt_importFile(){
  const inp = document.getElementById('pt-file');
  const f = inp && inp.files && inp.files[0];
  if(!f){ pt_status('Choisis un fichier d’abord.', 'err'); return; }
  if(!(pt_ready.events && pt_ready.ign && pt_ready.groups)){ pt_status('Données en cours de chargement, réessaie dans un instant.', 'err'); return; }
  const parsed = pt_parseRaw(await f.text());
  if(!parsed.length){ pt_status('Aucune ligne de pointage reconnue. Formats acceptés : export ZKBio (code ⇥ jj/mm/aaaa hh:mm ⇥ 0/1) ou fichier brut du pointeur (code ⇥ aaaa-mm-jj hh:mm:ss ⇥ … ⇥ statut).', 'err'); return; }
  const seen = new Set(pt_events.map(e=>e.code + '|' + e.dt + '|' + e.type));
  const fresh = []; let skipped = 0, closedSkipped = 0;
  parsed.forEach(p=>{ if(pt_dayClosed(pt_day(new Date(p.iso)), p.code)){ closedSkipped++; return; } const k = p.code + '|' + p.iso + '|' + p.type; if(seen.has(k)) return; seen.add(k); if(pt_isIgnored(p.code, p.iso, p.type)){ skipped++; return; } fresh.push(p); });
  try{
    if(fresh.length) await pt_addEvents(fresh);
    inp.value = '';
    const ts = parsed.map(x=>x.iso).sort();
    pt_status(fresh.length + ' nouveau(x) pointage(s) ajouté(s) (' + (parsed.length - fresh.length - skipped - closedSkipped) + ' déjà connus ou en double, ignorés).' + (closedSkipped ? ' ' + closedSkipped + ' ignoré(s) car dans une période clôturée.' : '') + (skipped ? ' ' + skipped + ' écarté(s) car supprimés ou modifiés par toi.' : '') + ' Période du fichier : ' + fmtDateShort(toLocalISO(new Date(ts[0]))) + ' → ' + fmtDateShort(toLocalISO(new Date(ts[ts.length-1]))) + '.', 'ok');
  }catch(e){ console.error(e); pt_status('Erreur d’enregistrement : ' + (e.message || e), 'err'); }
}

/* ---------- filtre de période ---------- */
function pt_setFilter(from, to){
  pt_filter = { from: from || null, to: to || null };
  try{ localStorage.setItem('pt-period', JSON.stringify(pt_filter)); }catch(e){}
  pt_render();
}
function pt_periodInput(){ pt_setFilter(document.getElementById('pt-from').value, document.getElementById('pt-to').value); }
function pt_renderPeriod(){
  const f = document.getElementById('pt-from'), t = document.getElementById('pt-to'), s = document.getElementById('pt-period-status');
  if(!f) return;
  // ne jamais réécrire un champ que la personne est en train de saisir (sinon une frappe en cours est effacée
  // au prochain rafraîchissement, par ex. déclenché par une mise à jour Firestore en arrière-plan)
  if(document.activeElement !== f) f.value = pt_filter.from || '';
  if(document.activeElement !== t) t.value = pt_filter.to || '';
  s.textContent = (!pt_filter.from && !pt_filter.to) ? 'Toutes les périodes affichées.'
    : 'Filtré du ' + (pt_filter.from ? fmtDateShort(pt_filter.from) : '…') + ' au ' + (pt_filter.to ? fmtDateShort(pt_filter.to) : '…') + '.';
  const chk = document.getElementById('pt-showclosed'), hint = document.getElementById('pt-closed-hint');
  if(chk) chk.checked = pt_showClosed;
  if(hint){
    const nCl = pt_clotures.length;
    hint.textContent = nCl ? '(' + nCl + ' clôture' + (nCl > 1 ? 's' : '') + ')' : '';
  }
}
function pt_toggleShowClosed(v){
  pt_showClosed = !!v;
  try{ localStorage.setItem('pt-show-closed', v ? '1' : '0'); }catch(e){}
  pt_render(true);
}

/* ---------- appariement entrées/sorties ---------- */
function pt_compute(){
  if(pt_computeCache && pt_computeCache.v === pt_eventsVersion) return pt_computeCache.r;
  const r = pt_computeRaw();
  pt_computeCache = { v:pt_eventsVersion, r };
  return r;
}
function pt_computeRaw(src){
  const byCode = {};
  (src || pt_events).forEach(e=>{ (byCode[e.code] = byCode[e.code] || []).push({ dt:new Date(e.dt), type:e.type }); });
  const sessions = [], anomalies = [];
  Object.keys(byCode).forEach(k=>{
    const code = Number(k);
    const evs = byCode[k].sort((a,b)=>a.dt - b.dt || a.type - b.type);
    let open = null;
    for(const ev of evs){
      if(ev.type === 0){
        if(open === null) open = ev.dt;
        else { anomalies.push({ code, dt:open, type:'Entrée', reason:'Sortie manquante (nouvelle entrée avant clôture)' }); open = ev.dt; }
      } else if(open !== null){
        const start = open, end = ev.dt, hours = (end - start) / 3600000;
        if(hours > 15){
          anomalies.push({ code, dt:start, type:'Entrée', reason:'Sortie manquante (écart trop long avec le pointage suivant)' });
          const b2 = new Date(end); if(end.getHours() < 6) b2.setDate(b2.getDate() - 1);
          anomalies.push({ code, dt:end, type:'Sortie', reason:'Entrée manquante (jour rattaché ' + pt_dm(b2) + ')' });
        } else {
          sessions.push({ code, date:new Date(start.getFullYear(), start.getMonth(), start.getDate()), start, end, hours });
        }
        open = null;
      } else {
        const b = new Date(ev.dt); if(ev.dt.getHours() < 6) b.setDate(b.getDate() - 1);
        anomalies.push({ code, dt:ev.dt, type:'Sortie', reason:'Entrée manquante (jour rattaché ' + pt_dm(b) + ')' });
      }
    }
    if(open !== null) anomalies.push({ code, dt:open, type:'Entrée', reason:'Sortie manquante (fin de période)' });
  });
  sessions.sort((a,b)=>a.date - b.date || a.code - b.code);
  anomalies.sort((a,b)=>a.dt - b.dt || a.code - b.code);
  return { sessions, anomalies };
}
function pt_anomKey(a){ return a.code + '|' + a.dt.toISOString() + '|' + a.type; }
function pt_anomIgnKey(a){ return a.code + '_' + a.dt.toISOString().slice(0,16).replace(/\D/g,'') + '_' + (a.type === 'Entrée' ? 0 : 1); }
function pt_anomIgnored(a){ return !!pt_anIgn.k[pt_anomIgnKey(a)] || !!(pt_anIgn.before && pt_day(a.dt) < pt_anIgn.before); }
function pt_eventsNear(code, dt){
  const from = dt.getTime() - 12*3600000, to = dt.getTime() + 12*3600000;
  return pt_events.filter(e=>e.code === code && new Date(e.dt).getTime() >= from && new Date(e.dt).getTime() <= to)
    .sort((a,b)=>new Date(a.dt) - new Date(b.dt));
}

/* ---------- chevauchements de poste (deux collègues qui se relaient) ---------- */
function pt_overlapKey(codeA, codeB, aEndIso, bStartIso){ return codeA + '_' + codeB + '_' + String(aEndIso).slice(0,16) + '_' + String(bStartIso).slice(0,16); }
function pt_computeOverlaps(sessions, all){
  const codes = pt_activeCodes();
  const out = [];
  pt_groups.forEach((group, gi)=>{
    const members = (group || []).filter(c=>codes.includes(c));
    for(let i=0; i<members.length; i++){
      for(let j=i+1; j<members.length; j++){
        const x = members[i], y = members[j];
        const sx = sessions.filter(s=>s.code === x), sy = sessions.filter(s=>s.code === y);
        sx.forEach(A=>{
          sy.forEach(B=>{
            const overlapStart = A.start > B.start ? A.start : B.start;
            const overlapEnd = A.end < B.end ? A.end : B.end;
            if(overlapEnd.getTime() <= overlapStart.getTime()) return; // pas de chevauchement réel
            const hours = (overlapEnd - overlapStart) / 3600000;
            const earlyIsX = A.start <= B.start; // celui arrivé en premier = parti trop tard ; l'autre = arrivé pendant qu'il était encore là
            const codeA = earlyIsX ? x : y, codeB = earlyIsX ? y : x;
            const aEnd = earlyIsX ? A.end : B.end, bStart = earlyIsX ? B.start : A.start;
            const day = pt_day(earlyIsX ? A.date : B.date);
            if(!all && !pt_inRange(day)) return;
            const key = pt_overlapKey(codeA, codeB, aEnd.toISOString(), bStart.toISOString());
            if(pt_ovIgn[key]) return;
            out.push({ key, groupIndex:gi, codeA, codeB, day, aEnd, bStart, hours });
          });
        });
      }
    }
  });
  out.sort((p,q)=>p.aEnd - q.aEnd);
  return out;
}

/* ---------- paie ---------- */
function pt_entriesOf(kind, code){
  return pt_entries.filter(e=>e.kind === kind && e.code === code && pt_inRange(e.date))
    .map(e=>({ id:e.id, date:e.date, amount:Number(e.amount)||0, note:e.note || '', src:'local', av:e.source === 'depenses' || e.source === 'caisse', lien:e.source === 'caisse' }));
}

/* ---------- double poste : périodes où un employé du groupe est seul, prime à validation ---------- */
let pt_dpRateV = 200, pt_dpList = [];
const pt_dpRate = ()=>pt_dpRateV;
function pt_dpOn(c){ const e = pt_emp[c] || {}; if(e.dp !== undefined) return !!e.dp; return /^(marwa|meriem|hamid)$/i.test(String(pt_name(c)).trim()); }
function pt_dpCodes(){ return pt_codes().filter(c=>pt_isActive(c) && pt_dpOn(c)); }
const pt_toMin = (v)=>{ const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim()); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const pt_minHM = (d)=>d.getHours() * 60 + d.getMinutes();
function pt_dpDetect(sessions){   // { jour : { code : [{ from:Date, to:Date }] } } : moments où un seul employé du groupe est présent
  const grp = pt_dpCodes(), byDay = {}, out = {};
  (sessions || []).filter(x=>grp.includes(x.code) && x.end > x.start).forEach(x=>{ const d = pt_day(x.date); (byDay[d] = byDay[d] || []).push(x); });
  Object.keys(byDay).forEach(day=>{
    const ss = byDay[day], pts = Array.from(new Set(ss.reduce((a, x)=>a.concat([+x.start, +x.end]), []))).sort((a, b)=>a - b);
    for(let i = 0; i < pts.length - 1; i++){
      const a = pts[i], b = pts[i + 1], who = Array.from(new Set(ss.filter(x=>+x.start <= a && +x.end >= b).map(x=>x.code)));
      if(who.length !== 1 || b - a < 60000) continue;
      const o = out[day] = out[day] || {}, L = o[who[0]] = o[who[0]] || [], last = L[L.length - 1];
      if(last && +last.to === a) last.to = new Date(b); else L.push({ from:new Date(a), to:new Date(b) });
    }
  });
  return out;
}
function pt_dpValid(c){ return pt_entries.filter(e=>e.kind === 'prime' && e.dp && e.code === c && pt_inRange(e.date)).sort((a, b)=>String(a.date).localeCompare(String(b.date)) || String(a.dpFrom).localeCompare(String(b.dpFrom))); }
const pt_dpDayLab = (iso)=>{ const d = new Date(iso + 'T12:00:00'), w = d.toLocaleDateString('fr-FR', { weekday:'long' }); return w.charAt(0).toUpperCase() + w.slice(1) + ' ' + pt_dm(d); };
const pt_dpDur = (m)=>Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0');
let pt_dpEd = '';
function pt_dpSkips(c){ return pt_entries.filter(e=>e.kind === 'dpskip' && e.code === c && pt_inRange(e.date)); }
function pt_dpHtml(c, sessions){
  const det = pt_dpDetect(sessions), rate = pt_dpRate(), valid = pt_dpValid(c), skips = pt_dpSkips(c), pend = [], names = pt_dpCodes().map(x=>pt_name(x));
  Object.keys(det).sort().forEach(day=>(det[day][c] || []).forEach(x=>{
    const a = pt_minHM(x.from), b = pt_minHM(x.to), hit = (v, f, t)=>v.date === day && pt_toMin(v[f]) < b && pt_toMin(v[t]) > a;
    if(!valid.some(v=>hit(v, 'dpFrom', 'dpTo')) && !skips.some(v=>hit(v, 'dpFrom', 'dpTo'))) pend.push({ day, from:pt_hhmm(x.from), to:pt_hhmm(x.to) });
  }));
  pt_dpList = pend;
  const amt = (f, t)=>{ const a = pt_toMin(f), b = pt_toMin(t); return a === null || b === null || b <= a ? 0 : Math.round((b - a) * rate / 60); };
  const inputs = (id, f, t)=>`seul(e) de <input type="time" id="pt-dp-f-${id}" class="pt-draft" value="${pt_e(f)}" onchange="pt_dpCalc('${id}')"> à <input type="time" id="pt-dp-t-${id}" class="pt-draft" value="${pt_e(t)}" onchange="pt_dpCalc('${id}')"> · <span id="pt-dp-a-${id}">${pt_fmtMoney(amt(f, t))}</span>`;
  const pRows = pend.map((r, i)=>{
    const ed = pt_dpEd === 'n|' + i, lock = pt_dayClosed(r.day, c) ? ' <span class="pt-badge pt-b-prime">🔒 Clôturé</span>' : '';
    const btns = ed ? `<button class="btn small b-add" onclick="pt_dpValidate(${i})">Valider</button><button class="btn ghost small" onclick="pt_dpEdSet('')">Annuler</button>`
      : `<button class="btn small b-add" onclick="pt_dpValidate(${i})">Valider</button><button class="btn ghost small" onclick="pt_dpEdSet('n|${i}')">Corriger</button><button class="btn ghost small t-del" onclick="pt_dpSkip(${i})">Supprimer</button>`;
    return `<div class="pt-an" style="align-items:center;gap:8px;flex-wrap:wrap"><div style="flex:1;min-width:200px"><b>${pt_e(pt_dpDayLab(r.day))}</b>${lock}<div class="pt-an-reason">${ed ? inputs('n' + i, r.from, r.to) : 'seul(e) de ' + pt_e(r.from) + ' à ' + pt_e(r.to) + ' · ' + pt_fmtMoney(amt(r.from, r.to))}</div></div><div style="display:flex;gap:6px;flex-wrap:wrap">${btns}</div></div>`;
  }).join('');
  const vRows = valid.map(v=>{
    const a = pt_toMin(v.dpFrom), b = pt_toMin(v.dpTo), stale = !((det[v.date] || {})[c] || []).some(x=>pt_minHM(x.from) < b && pt_minHM(x.to) > a), ed = pt_dpEd === 'v|' + v.id;
    const btns = ed ? `<button class="btn small b-add" onclick="pt_dpSave('${v.id}')">Enregistrer</button><button class="btn ghost small" onclick="pt_dpEdSet('')">Annuler</button>`
      : `<button class="btn ghost small" onclick="pt_dpEdSet('v|${v.id}')">Corriger</button><button class="btn ghost small t-del" onclick="pt_dpUndo('${v.id}')">Annuler la validation</button>`;
    return `<div class="pt-an" style="align-items:center;gap:8px;flex-wrap:wrap"><div style="flex:1;min-width:200px"><b>${pt_e(pt_dpDayLab(v.date))}</b> <span class="pt-badge pt-b-off">✓ Validée</span><div class="pt-an-reason">${ed ? inputs('v' + v.id, v.dpFrom, v.dpTo) : 'de ' + pt_e(v.dpFrom) + ' jusqu’à ' + pt_e(v.dpTo) + ' · ' + pt_fmtMoney(v.amount)}${stale && !ed ? ' · <span style="color:var(--rust)">pointage modifié depuis la validation</span>' : ''}</div></div><div style="display:flex;gap:6px;flex-wrap:wrap">${btns}</div></div>`;
  }).join('');
  const nMin = pend.reduce((t, r)=>t + Math.max(0, pt_toMin(r.to) - pt_toMin(r.from)), 0), vMin = valid.reduce((t, v)=>t + Math.max(0, pt_toMin(v.dpTo) - pt_toMin(v.dpFrom)), 0), vAmt = valid.reduce((t, v)=>t + (Number(v.amount) || 0), 0);
  const skipLine = skips.length ? `<div class="pt-muted" style="margin-top:6px;">${skips.length} période${skips.length > 1 ? 's' : ''} supprimée${skips.length > 1 ? 's' : ''} · <a href="#" class="pt-link" onclick="pt_dpRestore();return false;">Restaurer</a></div>` : '';
  return `<div class="pt-muted" style="margin-bottom:8px;">A travaillé en double poste : seul(e) présent(e) parmi ${pt_e(names.join(', ') || '—')}. Prime ${pt_fmtMoney(rate)} par heure, ajoutée à la paie (Primes) quand tu valides.</div>
    ${pRows || ''}${vRows || ''}${!pRows && !vRows ? '<div class="pt-muted">Aucune période seul(e) à traiter sur la période.</div>' : ''}
    <div class="pt-muted" style="margin-top:8px;">À traiter : ${pend.length} · ${pt_dpDur(nMin)} · Validé : ${valid.length} · ${pt_dpDur(vMin)} · ${pt_fmtMoney(vAmt)}</div>${skipLine}`;
}
function pt_dpEdSet(k){ pt_dpEd = k; pt_render(true); }
function pt_dpCalc(id){ const f = document.getElementById('pt-dp-f-' + id), t = document.getElementById('pt-dp-t-' + id), o = document.getElementById('pt-dp-a-' + id); if(!f || !t || !o) return; const a = pt_toMin(f.value), b = pt_toMin(t.value); o.textContent = pt_fmtMoney(a === null || b === null || b <= a ? 0 : (b - a) * pt_dpRate() / 60); }
function pt_dpRead(id){
  const f = document.getElementById('pt-dp-f-' + id), t = document.getElementById('pt-dp-t-' + id); if(!f || !t) return null;
  const a = pt_toMin(f.value), b = pt_toMin(t.value);
  if(a === null || b === null){ alert('Indique l’heure de début et l’heure de fin.'); return false; }
  if(b <= a){ alert('L’heure de fin doit être après l’heure de début.'); return false; }
  return { f:f.value, t:t.value, amount:Math.round((b - a) * pt_dpRate() / 60) };
}
async function pt_dpValidate(i){
  const r = pt_dpList[i]; if(!r || pt_sel === null) return;
  let v = pt_dpRead('n' + i); if(v === false) return; if(v === null) v = { f:r.from, t:r.to, amount:Math.round((pt_toMin(r.to) - pt_toMin(r.from)) * pt_dpRate() / 60) };
  if(pt_guardDay(r.day, 'Cette prime', pt_sel)) return;
  pt_dpEd = '';
  try{ await pt_addEntryDoc({ kind:'prime', code:pt_sel, date:r.day, amount:v.amount, note:'Travaille double poste de ' + v.f + ' jusqu’à ' + v.t, dp:true, dpFrom:v.f, dpTo:v.t }); }catch(e){ console.error(e); alert('Erreur d’enregistrement : ' + (e.message || e)); }
}
async function pt_dpSave(id){
  const en = pt_entries.find(x=>x.id === id); if(!en) return;
  const v = pt_dpRead('v' + id); if(!v) return;
  if(pt_guardDay(en.date, 'Cette correction', en.code)) return;
  pt_dpEd = '';
  try{ await pt_entriesCol.doc(id).update({ amount:v.amount, note:'Travaille double poste de ' + v.f + ' jusqu’à ' + v.t, dpFrom:v.f, dpTo:v.t }); }catch(e){ console.error(e); alert('Erreur d’enregistrement : ' + (e.message || e)); }
}
async function pt_dpSkip(i){
  const r = pt_dpList[i]; if(!r || pt_sel === null) return;
  if(pt_guardDay(r.day, 'Cette suppression', pt_sel)) return;
  try{ await pt_addEntryDoc({ kind:'dpskip', code:pt_sel, date:r.day, dpFrom:r.from, dpTo:r.to, amount:0 }); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
async function pt_dpRestore(){
  const list = pt_dpSkips(pt_sel).filter(e=>!pt_dayClosed(e.date, e.code)); if(!list.length){ alert('Ces périodes sont dans un jour clôturé : rouvre-le d’abord.'); return; }
  try{ await Promise.all(list.map(e=>sup_del(pt_entriesCol.doc(e.id)))); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
async function pt_dpUndo(id){
  const en = pt_entries.find(x=>x.id === id); if(!en) return;
  if(pt_guardDay(en.date, 'Cette annulation', en.code)) return;
  if(confirm('Annuler la validation du ' + fmtDateShort(en.date) + ' (' + pt_fmtMoney(en.amount) + ') ? La prime sera retirée de la paie.')) pt_delEntry(id);
}
function pt_dpSetRate(v){ const n = pt_num(v); if(!(n > 0)){ alert('Indique un tarif en DA par heure.'); pt_render(true); return; } (()=>{ const b = db.batch(); b.set(pt_salRef, { dpRate:n }, { merge:true }); b.set(pt_configRef, { dpRate:PT_DEL() }, { merge:true }); return b.commit(); })().catch(e=>alert('Erreur : ' + (e.message || e))); }
/* ---------- verrou des jours clôturés ---------- */
function pt_addDays(iso, n){ const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return toLocalISO(d); }
function pt_dayDiff(a, b){ return Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000); }
function pt_weekRange(iso){ const d = new Date(iso + 'T12:00:00'), dow = (d.getDay() + 6) % 7; const from = pt_addDays(iso, -dow); return { from, to:pt_addDays(from, 6) }; } // lundi → dimanche
function pt_isoWeek(iso){ const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7)); const w1 = new Date(d.getFullYear(), 0, 4); return 1 + Math.round(((d - w1) / 86400000 - 3 + ((w1.getDay() + 6) % 7)) / 7); }
function pt_mergeRanges(list){
  const r = list.filter(c=>c && c.from && c.to).map(c=>({ from:c.from, to:c.to })).sort((a,b)=>a.from.localeCompare(b.from));
  const out = [];
  r.forEach(x=>{ const last = out[out.length - 1]; if(last && x.from <= pt_addDays(last.to, 1)){ if(x.to > last.to) last.to = x.to; } else out.push({ from:x.from, to:x.to }); });
  return out;
}
/* Une clôture sans « code » verrouille tous les employés ; une clôture avec « code » verrouille seulement cet employé. */
const pt_isGlobalCl = (c)=>c.code === undefined || c.code === null || c.code === '';
let pt_lockMemo = { ref:null, map:{} };
function pt_lockRanges(code){
  if(pt_lockMemo.ref !== pt_clotures) pt_lockMemo = { ref:pt_clotures, map:{} };
  const k = (code === undefined || code === null) ? '*' : String(code);
  if(!pt_lockMemo.map[k]) pt_lockMemo.map[k] = pt_mergeRanges(pt_clotures.filter(c=>pt_isGlobalCl(c) || (k !== '*' && String(c.code) === k)));
  return pt_lockMemo.map[k];
}
function pt_dayClosed(day, code){ if(!day) return false; return pt_lockRanges(code).some(r=>day >= r.from && day <= r.to); }
// nombre de jours de [from,to] couverts par une liste de clôtures (par défaut : toutes celles qui concernent l'employé)
function pt_coveredDays(from, to, list, code){
  let n = 0;
  (list ? pt_mergeRanges(list) : pt_lockRanges(code)).forEach(r=>{ const a = r.from > from ? r.from : from, b = r.to < to ? r.to : to; if(a <= b) n += pt_dayDiff(a, b) + 1; });
  return n;
}
function pt_guardDay(day, what, code){
  if(day && pt_dayClosed(day, code)){ alert((what || 'Cette modification') + ' concerne un jour clôturé (' + fmtDateShort(day) + ').\nRouvre-le d’abord dans l’onglet Clôtures (ou, pour un employé, dans sa section Paie).'); return true; }
  return false;
}
function pt_withFilter(from, to, fn){ const keep = pt_filter; pt_filter = { from, to }; try{ return fn(); } finally { pt_filter = keep; } }

/* ---------- clôture de période (paie figée) ---------- */
function pt_closureFor(from, to, code){
  const same = pt_clotures.filter(c=>c.from === from && c.to === to);
  return (code !== undefined && code !== null ? same.find(c=>String(c.code) === String(code)) : null) || same.find(pt_isGlobalCl) || null;
}
function pt_currentClosure(code){ return (pt_filter.from && pt_filter.to) ? pt_closureFor(pt_filter.from, pt_filter.to, code) : null; }
function pt_frozenRow(code){ const c = pt_currentClosure(code); return (c && c.rows && c.rows[code]) || null; }
// paie à afficher : chiffres figés si la période affichée est exactement une période clôturée, sinon calcul en direct
function pt_displayPayroll(code, sessions){
  const live = pt_payroll(code, sessions), f = pt_frozenRow(code);
  if(!f) return live;
  return { ...live, totalHours:f.hours, rate:f.rate, mode:f.mode, workedDays:f.workedDays, baseWage:f.baseWage, transportTotal:f.transportTotal,
           bonusesTotal:f.bonusesTotal, subTotal:f.subTotal, leavesTotal:f.leavesTotal, advancesTotal:f.advancesTotal, loanTotal:Number(f.loanTotal) || 0, reportIn:Number(f.reportIn) || 0,
           solde:(f.solde !== undefined ? f.solde : f.net), reportOut:Number(f.reportOut) || 0, paidAmt:(f.paidAmt !== undefined ? Number(f.paidAmt) : f.net), net:f.net, frozen:true, paid:!!f.paid };
}
// vrai si les données actuelles ne correspondent plus à ce qui a été figé
function pt_closureStale(sessions){
  const c = pt_currentClosure(); if(!c) return false;
  return pt_codes().some(code=>{
    const f = c.rows && c.rows[code], l = pt_payroll(code, sessions);
    if(!f) return l.totalHours > 0.005 || Math.round(l.net) !== 0;
    return Math.round(l.net) !== Math.round(f.net) || Math.abs(l.totalHours - f.hours) > 0.005;
  });
}
/* Net à payer : arrondi vers le haut au multiple de 10 DA (1182,3 → 1190). La petite différence est offerte : elle n'est pas reportée. */
function pt_ceil10(x){ x = Math.round((Number(x) || 0) * 100) / 100; return x <= 0 ? 0 : Math.ceil(x / 10 - 1e-9) * 10; }
/* Solde de la période : toujours arrondi au multiple de 10 DA supérieur, dans les deux sens (1182,3 → 1190 ; −152,4 → −150). */
function pt_roundSolde(x){ x = Math.round((Number(x) || 0) * 100) / 100; return (Math.ceil(x / 10 - 1e-9) * 10) || 0; }
function pt_netOf(solde){ return solde > 0 ? pt_ceil10(solde) : 0; }
function pt_reportOf(solde, paid){
  solde = Math.round((Number(solde) || 0) * 100) / 100; paid = Math.max(0, Number(paid) || 0);
  if(solde > 0 && paid >= solde - 1e-9 && paid <= pt_netOf(solde) + 1e-9) return 0;   // versé = solde ou net arrondi : rien à reporter
  return Math.round((solde - paid) * 100) / 100 || 0;
}
/* Présence automatique (employé qui ne pointe pas, ex. Sidahmed) : présent tous les jours à partir du 24/10/2026, sauf absences saisies (kind 'absent').
   Les jours à venir ne sont pas comptés. Avant le 24/10, les jours restent ceux du pointage. */
const PT_AUTO_START = '2026-10-24';
function pt_isAuto(code){ const e = pt_emp[code] || {}; return e.autoPresent !== undefined ? !!e.autoPresent : (Number(code) === 15 || /sidahmed|sid ahmed/i.test(String(pt_name(code) || ''))); }
function pt_autoDays(code){
  if(!pt_isAuto(code)) return [];
  const today = todayISO();
  let from = pt_filter.from || PT_AUTO_START, to = pt_filter.to || today;
  if(from < PT_AUTO_START) from = PT_AUTO_START;
  if(to > today) to = today;
  const abs = new Set(pt_entries.filter(e=>e.kind === 'absent' && e.code === code).map(e=>e.date)), out = [];
  for(let d = from; d <= to && out.length < 400; d = pt_addDays(d, 1)) if(!abs.has(d)) out.push(d);
  return out;
}
/* ---- départ (démission / fin de contrat) : document pointage_entries/depart_<code> { kind:'depart', code, date, from, congeFixed, note, by, savedAt } ---- */
function pt_departOf(code){ return pt_entries.find(e=>e.kind === 'depart' && String(e.code) === String(code)) || null; }
function pt_departDate(code){ const d = pt_departOf(code); return d && d.date ? d.date : ''; }
function pt_baseOf(code, sessions){
  const dep = pt_departDate(code);
  const mySess = sessions.filter(s=>s.code === code && (!dep || pt_day(s.date) <= dep));
  const myManual = pt_entries.filter(e=>e.kind === 'manual' && e.code === code && pt_inRange(e.date) && (!dep || e.date <= dep));
  const totalHours = mySess.reduce((s,x)=>s+x.hours, 0) + myManual.reduce((s,x)=>s+(Number(x.hours)||0), 0);
  const rate = pt_rate(code), mode = pt_mode(code);
  let dset = new Set([...mySess.map(s=>pt_day(s.date)), ...myManual.map(m=>m.date)]);
  if(pt_isAuto(code)){ dset = new Set([...dset].filter(d=>d < PT_AUTO_START)); pt_autoDays(code).forEach(d=>{ if(!dep || d <= dep) dset.add(d); }); }
  const workedDays = dset.size;
  const baseWage = mode === 'daily' ? workedDays * rate : totalHours * rate;
  return { totalHours, rate, mode, workedDays, baseWage };
}
/* ---- prêts : emprunts { kind:'pret', code, date, amount, note } ; remboursements { kind:'pretrembt', code, date, amount, note, mode:'salaire'|'direct' }.
   Un seul solde cumulé par employé : total emprunté − total remboursé. Un remboursement « sur salaire » est déduit de la paie de la période qui contient sa date. ---- */
function pt_loansOf(code){ return pt_entries.filter(e=>e.kind === 'pret' && String(e.code) === String(code)); }
function pt_repaysOf(code){ return pt_entries.filter(e=>e.kind === 'pretrembt' && String(e.code) === String(code)); }
function pt_loanDues(code){
  return pt_repaysOf(code).filter(r=>r.mode !== 'direct' && r.date && pt_inRange(r.date)).map(r=>({ id:r.id, date:r.date, amount:Number(r.amount) || 0, note:r.note || 'Prêt' }));
}
function pt_loanBalance(code, asOf){
  const ok = (e)=>!asOf || !e.date || e.date <= asOf, sum = (a)=>a.filter(ok).reduce((t, e)=>t + (Number(e.amount) || 0), 0);
  const rs = pt_repaysOf(code), lent = sum(pt_loansOf(code)), sal = sum(rs.filter(r=>r.mode !== 'direct')), dir = sum(rs.filter(r=>r.mode === 'direct'));
  const r2 = (n)=>Math.round(n * 100) / 100;
  return { lent:r2(lent), sal:r2(sal), dir:r2(dir), repaid:r2(sal + dir), due:r2(lent - sal - dir) };
}
/* ---- report : solde d'une période clôturée (semaine / période) non versé (+) ou à récupérer (−), repris sur la suivante ---- */
function pt_validationFor(code, from, to){ return pt_entries.find(e=>e.kind === 'valid' && e.code === code && e.from === from && e.to === to) || null; }
function pt_reportIn(code, from){
  if(!from) return 0;
  { const dep = pt_departOf(code); if(dep && dep.date && from > dep.date) return 0; }   // employé sorti : aucun report vers les périodes postérieures à sa sortie (son solde de tout compte est calculé à part)
  let best = null, val = 0;
  pt_clotures.forEach(c=>{
    if((c.kind !== 'week' && c.kind !== 'period') || !c.from || !c.to || c.to >= from || !c.rows || !c.rows[code]) return;
    if(!best || c.to > best.to || (c.to === best.to && c.from > best.from)) best = c;
  });
  let bestTo = best ? best.to : '';
  if(best) val = Number(best.rows[code].reportOut) || 0;
  pt_entries.forEach(v=>{   // une validation plus récente (non clôturée) prend le relais
    if(v.kind !== 'valid' || v.code !== code || !v.to || v.to >= from) return;
    if(v.to > bestTo){ bestTo = v.to; val = Number(v.reportOut) || 0; }
  });
  return val; // + : on doit à l'employé · − : il nous doit
}
function pt_payroll(code, sessions){
  const b = pt_baseOf(code, sessions);
  const tr = pt_transport(code);
  const transportTotal = tr.enabled ? b.workedDays * tr.amount : 0;
  const bonuses = pt_entriesOf('prime', code), leaves = pt_entriesOf('off', code);
  const advances = pt_entriesOf('avance', code), loans = pt_loanDues(code), absences = pt_entriesOf('absent', code);
  const sum = (arr)=>arr.reduce((s,x)=>s+x.amount, 0);
  const bonusesTotal = sum(bonuses), leavesTotal = sum(leaves), advancesTotal = sum(advances), loanTotal = sum(loans);
  const subTotal = b.baseWage + transportTotal + bonusesTotal;
  const reportIn = pt_reportIn(code, pt_filter.from);
  const solde = pt_roundSolde(subTotal + leavesTotal - advancesTotal - loanTotal + reportIn); // arrondi au multiple de 10 supérieur ; peut être négatif
  const net = pt_netOf(solde), v = pt_validationFor(code, pt_filter.from, pt_filter.to);
  const paidAmt = v ? Math.max(0, Number(v.paidAmt) || 0) : net, reportOut = pt_reportOf(solde, paidAmt); // report = solde − versé (versé par défaut : tout le solde positif)
  return { ...b, transport:tr, transportTotal, bonuses, leaves, advances, loans, absences, bonusesTotal, leavesTotal, advancesTotal, loanTotal, subTotal, reportIn, solde, net, paidAmt, reportOut, validated:v };
}
/* ---- congé : 1/12 du salaire de base (heures × taux, sans transport ni primes) de la période de calcul ; perçu = « Jours off » payés ---- */
/* Congé : calcul depuis le 24/10/2026 (date fixe). Congé de la période = arrondi↑10 de (1/12 × salaire de base) ;
   salaire de base = heures × taux (ou jours × taux journalier). Total = solde initial + congé de la période ; reste = total − congés versés.
   Le Jour Off n'entre pas dans le congé. Solde initial : doc congeopen_<code> ; versements : kind 'congepaid'. */
const PT_CONGE_START = '2026-10-24';
function pt_congeOpen(code){ const d = pt_entries.find(e=>e.kind === 'congeopen' && e.code === code); return d ? (Number(d.amount) || 0) : 0; }
/* mode de calcul du congé, au choix par employé : 'twelfth' (1/12 du salaire perçu, arrondi) ou 'jours' (2,5 jours par mois travaillé × 250 DA × 8 h) */
const PT_CONGE_JOUR = 250 * 8, PT_CONGE_JOURS_MOIS = 2.5;
function pt_congeMode(code){ const d = pt_entries.find(e=>e.kind === 'congemode' && e.code === code); return d && (d.mode === 'jours' || d.mode === 'twelfth') ? d.mode : 'min'; }
async function pt_congeSaveMode(code, mode){
  try{ await pt_entriesCol.doc('congemode_' + code).set({ kind:'congemode', code, mode:(mode === 'jours' || mode === 'twelfth') ? mode : 'min', savedAt:new Date().toISOString() }, { merge:true }); pt_toast('Mode de calcul du congé enregistré.'); }
  catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
function pt_congePaidList(code){ return pt_entries.filter(e=>e.kind === 'congepaid' && e.code === code).sort((a,b)=>String(b.date).localeCompare(String(a.date))); }
/* Employé payé au jour (paie forfaitaire) : son congé n'est pas calculé sur son taux journalier mais, pour chaque jour travaillé, sur 8 h × 250 DA (1/12 × 8 h × 250 DA = 166,67 DA par jour). Modifiable via congeHours / congeRate de la fiche employé. */
function pt_congeForfait(code){
  if(pt_mode(code) !== 'daily') return null;
  const e = pt_emp[code] || {}, h = Number(e.congeHours) > 0 ? Number(e.congeHours) : 8, r = Number(e.congeRate) > 0 ? Number(e.congeRate) : 250;
  return { hours:h, rate:r };
}
/* Congé : 3 modes — 'min' (défaut : le plus petit des deux montants), 'twelfth' (1/12 du salaire perçu, arrondi), 'jours' (2,5 jours par 30 jours travaillés),
   1 jour = taux horaire × 8 h). Départ : le calcul s'arrête à la date de sortie ; un montant connu (congeFixed) remplace le calcul. */
function pt_congeJourValue(code){ const fo = pt_congeForfait(code); if(fo) return fo.hours * fo.rate; if(pt_isAuto(code)) return PT_CONGE_JOUR; /* Sidahmed (présent tous les jours) : 1 jour = 250 DA × 8 h */ const r = pt_rate(code); return r > 0 ? r * 8 : PT_CONGE_JOUR; }
function pt_conge(code, asOf){
  const dep = pt_departOf(code); let to = asOf || todayISO(); if(dep && dep.date && to > dep.date) to = dep.date;
  const from = PT_CONGE_START, forfait = pt_congeForfait(code); let workedDays = 0;
  const base = to < from ? 0 : pt_withFilter(from, to, ()=>{ const b = pt_baseOf(code, pt_compute().sessions.filter(s=>pt_inRange(pt_day(s.date)))); workedDays = b.workedDays; return b.baseWage; /* salaire réellement perçu (jours × taux journalier, ou heures × taux) */ });
  const mode = pt_congeMode(code), days = workedDays / 30 * PT_CONGE_JOURS_MOIS, jourVal = pt_congeJourValue(code);
  const amtTwelfth = pt_ceil10(base / 12), amtJours = pt_ceil10(days * jourVal);
  let computed = mode === 'jours' ? amtJours : mode === 'twelfth' ? amtTwelfth : Math.min(amtJours, amtTwelfth);
  const fixed = dep && dep.congeFixed !== undefined && dep.congeFixed !== null && dep.congeFixed !== '' ? Number(dep.congeFixed) : null;
  if(fixed !== null && !isNaN(fixed)) computed = fixed; const open = pt_congeOpen(code);
  const taken = pt_congePaidList(code).filter(e=>e.date <= to).reduce((t,e)=>t + (Number(e.amount) || 0), 0);
  const total = Math.round((open + computed) * 100) / 100;
  return { mode, workedDays, days, jourVal, amtTwelfth, amtJours, fixed:(fixed !== null && !isNaN(fixed)) ? fixed : null, from, to, base, computed, open, total, taken, left:Math.round((total - taken) * 100) / 100 };
}
/* solde de tout compte d'un employé sorti : paie de la dernière période jusqu'à la date de sortie + congé restant à verser */
function pt_departDefaultFrom(code, date){
  let best = ''; pt_clotures.forEach(c=>{ if((c.kind === 'week' || c.kind === 'period') && c.to && c.to < date && c.rows && c.rows[code] && c.to > best) best = c.to; });
  if(best){ const d = new Date(best + 'T12:00:00'); d.setDate(d.getDate() + 1); return ck_ymd(d); }
  return date.slice(0, 8) + '01';
}
function pt_departSolde(code){
  const d = pt_departOf(code); if(!d || !d.date) return null; const from = d.from || pt_departDefaultFrom(code, d.date);
  const q = pt_withFilter(from, d.date, ()=>pt_payroll(code, pt_compute().sessions.filter(s=>pt_inRange(pt_day(s.date)))));
  const k = pt_conge(code), lb = pt_loanBalance(code, d.date);
  const sal = d.salVal !== undefined && d.salVal !== null ? Number(d.salVal) : q.solde, cg = d.cgVal !== undefined && d.cgVal !== null ? Number(d.cgVal) : k.left;
  return { from, q, k, sal, cg, salOk:!!d.salOk, cgOk:!!d.cgOk, loanDue:Math.max(0, lb.due), total:Math.round((sal + cg) * 100) / 100 };
}
async function pt_departSave(code){
  const g = (id)=>{ const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  const date = g('pt-dp-date'); if(!date){ alert('Choisis la date de sortie.'); return; }
  const from = g('pt-dp-from') || pt_departDefaultFrom(code, date); if(from > date){ alert('Le début du calcul est après la date de sortie.'); return; }
  const rawC = g('pt-dp-conge'); let congeFixed = null;
  if(rawC !== ''){ congeFixed = Number(rawC.replace(',', '.')); if(isNaN(congeFixed) || congeFixed < 0){ alert('Montant du congé non valide.'); return; } }
  if(!confirm('Enregistrer la sortie de ' + pt_name(code) + ' au ' + fmtDateShort(date) + ' ? Plus aucune heure ni aucun congé ne sera compté après cette date.')) return;
  try{ await pt_entriesCol.doc('depart_' + code).set({ kind:'depart', code, date, from, congeFixed, note:g('pt-dp-note'), by:(typeof currentUser !== 'undefined' ? currentUser : ''), savedAt:new Date().toISOString() }); pt_toast('Sortie enregistrée.'); }
  catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
function pt_dpEdit(zone){ const w = document.getElementById('pt-dpz-' + zone); if(w){ w.style.display = w.style.display === 'none' ? '' : 'none'; const i = document.getElementById('pt-dpv-' + zone); if(i) i.focus(); } }
async function pt_dpZoneSave(code, zone){
  const S = pt_departSolde(code); if(!S) return; const el = document.getElementById('pt-dpv-' + zone), w = document.getElementById('pt-dpz-' + zone), shown = w && w.style.display !== 'none';
  const n = shown && el ? Number(String(el.value).replace(/\s/g, '').replace(',', '.')) : (zone === 'sal' ? S.sal : S.cg);
  if(isNaN(n)){ alert('Montant non valide.'); return; }
  const lab = zone === 'sal' ? 'le salaire restant' : 'le congé';
  if(!confirm('Valider ' + lab + ' de ' + pt_name(code) + ' : ' + pt_money2(n) + ' ?')) return;
  const who = (typeof currentUser !== 'undefined' ? currentUser : ''), at = new Date().toISOString(), data = zone === 'sal' ? { salVal:n, salOk:true, salBy:who, salAt:at } : { cgVal:n, cgOk:true, cgBy:who, cgAt:at };
  try{ await pt_entriesCol.doc('depart_' + code).set(data, { merge:true }); pt_toast('Validé.'); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
/* Valider et solder : verse le congé (Reste à verser → 0), valide le salaire restant et clôture la paie de l'employé jusqu'à la date de sortie */
async function pt_departSettle(code){
  const d = pt_departOf(code), S = pt_departSolde(code); if(!d || !S) return;
  if(!S.salOk || !S.cgOk){ alert('Valide d’abord le salaire restant ① et le congé ②.'); return; }
  if(d.soldeOk){ alert('Le solde de tout compte est déjà soldé.'); return; }
  const from = S.from, to = d.date, who = (typeof currentUser !== 'undefined' ? currentUser : ''), now = new Date().toISOString();
  if(pt_closureFor(from, to, code)){ alert('La période ' + fmtDateShort(from) + ' → ' + fmtDateShort(to) + ' est déjà clôturée pour cet employé. Rouvre-la d’abord (Clôtures).'); return; }
  if(!confirm('Valider et solder ' + pt_name(code) + ' ?\n\n• Salaire restant : ' + pt_money2(S.sal) + ' (paie clôturée du ' + fmtDateShort(from) + ' au ' + fmtDateShort(to) + ')\n• Congé : ' + pt_money2(S.cg) + ' (marqué comme versé, reste à verser = 0)\n• Total : ' + pt_money2(S.total))) return;
  try{
    const q = pt_withFilter(from, to, ()=>pt_payroll(code, pt_compute().sessions.filter(s=>pt_inRange(pt_day(s.date)))));
    const paid = Math.max(0, S.sal), out = 0; /* employé sorti : plus de report sur une période suivante (un salaire négatif est compensé par le congé) */
    await pt_entriesCol.doc('val_' + code + '_' + from + '_' + to).set({ kind:'valid', code, from, to, solde:Math.round(q.solde * 100) / 100, paidAmt:paid, reportOut:out, validatedAt:now, validatedBy:who });
    await pt_entriesCol.add({ kind:'congepaid', code, date:to, amount:S.cg, note:'Solde de tout compte', creePar:who, creeLe:now });
    await pt_entriesCol.doc('depart_' + code).set({ soldeOk:true, soldeBy:who, soldeAt:now, congeFixed:Math.round((S.cg + S.k.taken - S.k.open) * 100) / 100 }, { merge:true });
  }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); return; }
  await pt_closeRange(from, to, 'period', code);
  await new Promise(r=>setTimeout(r, 800));
  if(pt_closureFor(from, to, code)){ pt_sel = code; pt_selAll = false; pt_setFilter(from, to); pt_toast('Paie clôturée du ' + fmtDateShort(from) + ' au ' + fmtDateShort(to) + '.'); }
  else alert('Le congé est soldé, mais la paie n’a pas été clôturée (confirmation annulée ?). Clique de nouveau sur « Clôturer » pour la période ' + fmtDateShort(from) + ' → ' + fmtDateShort(to) + '.');
}
async function pt_departUndo(code){
  if(!confirm('Annuler la sortie de ' + pt_name(code) + ' ? Ses heures et son congé seront de nouveau comptés.')) return;
  try{ await sup_del(pt_entriesCol.doc('depart_' + code)); pt_toast('Sortie annulée.'); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
function pt_departHtml(code){
  const d = pt_departOf(code), S = d ? pt_departSolde(code) : null, today = todayISO();
  const zone = (zk, title, sub, val, ok, by)=>`<div style="border:2px solid ${ok ? 'var(--moss)' : 'var(--line)'};border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:6px;min-height:190px;">
      <div class="section-label" style="margin:0;">${title}</div>
      <div style="font-size:1.5em;font-weight:800;">${pt_money2(val)}</div>
      <div class="pt-muted" style="font-size:12px;flex:1;">${sub}</div>
      <div style="font-size:12px;font-weight:600;color:${ok ? 'var(--moss)' : 'var(--amber)'};">${ok ? '✓ validé' + (by ? ' · ' + pt_e(by) : '') : 'à valider'}</div>
      <div id="pt-dpz-${zk}" style="display:none;"><input type="text" inputmode="decimal" id="pt-dpv-${zk}" class="ft-in" style="width:100%;" value="${pt_e(Math.round(val * 100) / 100)}"></div>
      <div class="actions-row" style="margin:0;"><button class="btn ghost small" onclick="pt_dpEdit('${zk}')">✎ Corriger</button><button class="btn small t-save" onclick="pt_dpZoneSave(${code}, '${zk}')">✓ Valider</button></div></div>`;
  const sum = S ? `<div class="pt-muted" style="margin-bottom:8px;">✓ Sortie enregistrée le <b>${fmtDateShort(d.date)}</b> par ${pt_e(d.by || '')} (${pt_e(String(d.savedAt || '').slice(0, 16).replace('T', ' '))})${d.note ? ' — ' + pt_e(d.note) : ''}. Plus aucune heure ni congé compté après cette date.</div>
    <div class="section-label" style="margin:8px 0;">Solde de tout compte</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;align-items:stretch;">
      ${zone('sal', '① Salaire restant', 'Net à payer + report, du ' + fmtDateShort(S.from) + ' au ' + fmtDateShort(d.date) + (S.sal !== S.q.solde ? ' · calculé : ' + pt_money2(S.q.solde) : ''), S.sal, S.salOk, d.salBy)}
      ${zone('cg', '② Congé', 'Reste à verser (solde initial + congé − déjà versé)' + (S.cg !== S.k.left ? ' · calculé : ' + pt_money2(S.k.left) : ''), S.cg, S.cgOk, d.cgBy)}
      <div style="border:2px solid ${S.salOk && S.cgOk ? 'var(--moss)' : 'var(--line)'};border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:6px;min-height:190px;background:rgba(255,255,255,.03);">
        <div class="section-label" style="margin:0;">③ Total (① + ②)</div>
        <div style="font-size:1.5em;font-weight:800;">${pt_money2(S.total)}</div>
        <div class="pt-muted" style="font-size:12px;flex:1;">Somme du salaire restant et du congé</div>
        <div style="font-size:12px;font-weight:600;color:${S.salOk && S.cgOk ? 'var(--moss)' : 'var(--amber)'};">${S.salOk && S.cgOk ? '✓ définitif' : 'provisoire : valide ① et ②'}</div>
      </div></div>
    <div class="actions-row" style="margin-top:10px;">${d.soldeOk ? `<span style="font-weight:700;color:var(--moss);">✓ Soldé le ${fmtDateShort(String(d.soldeAt || '').slice(0, 10))} par ${pt_e(d.soldeBy || '')} — congé versé, paie clôturée.</span>` : `<button class="btn t-save" style="width:100%;height:46px;" ${S.salOk && S.cgOk ? '' : 'disabled'} onclick="pt_departSettle(${code})">✓ Valider et solder</button>`}</div>${d.soldeOk ? '' : '<div class="pt-muted" style="margin-top:4px;">Disponible quand ① et ② sont validés. Marque le congé comme versé (Reste à verser = 0) et clôture la paie jusqu’à la date de sortie.</div>'}
    ${S.loanDue > 0.004 ? `<div class="pt-muted" style="margin-top:8px;color:var(--rust);">⚠ Prêt restant dû par l’employé : ${pt_fmtMoney(S.loanDue)} (non déduit automatiquement, hors remboursements sur salaire de la période).</div>` : ''}
    <div class="actions-row"><button class="btn ghost small t-del" onclick="pt_departUndo(${code})">Annuler la sortie</button></div>` : '<div class="pt-muted" style="margin-bottom:8px;">Employé en poste. Enregistre ici sa démission ou fin de contrat : le calcul s’arrête à la date de sortie et le solde de tout compte est calculé.</div>';
  const dt = d ? d.date : today;
  return sum + `<div class="pt-row" style="margin-top:10px;flex-wrap:wrap;"><div class="field"><label>Date de sortie</label><input type="date" id="pt-dp-date" value="${pt_e(dt)}"></div><div class="field"><label>Début du calcul de la dernière paie</label><input type="date" id="pt-dp-from" value="${pt_e((d && d.from) || '')}"></div><div class="field"><label>Congé : montant connu (DA, facultatif)</label><input type="text" inputmode="decimal" id="pt-dp-conge" class="pt-w90" value="${pt_e(d && d.congeFixed !== null && d.congeFixed !== undefined ? d.congeFixed : '')}" placeholder="auto"></div><div class="field"><label>Note</label><input type="text" id="pt-dp-note" value="${pt_e((d && d.note) || '')}" placeholder="Démission…"></div></div>
    <div class="pt-muted">Début vide = après la dernière clôture de l’employé, sinon le 1er du mois de sortie. Montant du congé vide = calcul automatique (mode choisi dans « Congé »).</div>
    <div class="actions-row"><button class="btn small t-save" onclick="pt_departSave(${code})">${d ? 'Modifier la sortie' : 'Enregistrer la démission'}</button></div>`;
}

/* ==================== ANCIENNES CORRECTIONS AUTOMATIQUES (annulation seulement) ==================== */
/* La correction automatique a été retirée de l'application. Si des corrections avaient déjà été appliquées avant (documents
   kind:'autofix' de pointage_entries), l'onglet « Corrections passées » permet de les annuler. Sans trace, l'onglet n'apparaît pas. */
async function pt_autoUndo(ids){
  const list = ids.map(id=>pt_entries.find(e=>e.id === id)).filter(l=>l && l.kind === 'autofix' && !l.undone);
  if(!list.length) return;
  const ops = [], now = new Date().toISOString();
  const mset = (iso, id, val)=>({ t:'set', ref:pt_monthRef(iso.slice(0,7)), data:{ ev:{ [id]:val } } });
  const ign = (c, iso, y)=>({ t:'set', ref:pt_ignoreRef, data:{ k:{ [pt_evKey(c, iso, y)]:PT_DEL() } } });
  let skipped = 0;
  list.forEach(l=>{
    if(l.type === 'del'){
      ops.push(mset(l.ev.t, l.ev.id, { c:l.ev.c, t:l.ev.t, y:l.ev.y })); ops.push(ign(l.ev.c, l.ev.t, l.ev.y));
    } else if(l.type === 'flip'){
      if(pt_events.some(e=>e.id === l.ev.id)){ ops.push(mset(l.ev.t, l.ev.id, { c:l.ev.c, t:l.ev.t, y:l.ev.y })); ops.push(ign(l.ev.c, l.ev.t, l.ev.y)); } else skipped++;
    } else if(l.type === 'add'){
      ops.push(mset(l.ev.t, l.ev.id, PT_DEL()));
    } else if(l.type === 'time'){
      (l.changes || []).forEach(ch=>{
        const cur = pt_events.find(e=>e.id === ch.id); if(!cur){ skipped++; return; }
        if(cur.dt.slice(0,7) !== ch.fromT.slice(0,7)) ops.push(mset(cur.dt, ch.id, PT_DEL()));
        ops.push(mset(ch.fromT, ch.id, { c:ch.c, t:ch.fromT, y:ch.y })); ops.push(ign(ch.c, ch.fromT, ch.y));
      });
    }
    ops.push({ t:'set', ref:pt_entriesCol.doc(l.id), data:{ undone:true, undoneAt:now } });
  });
  try{ await pt_commit(ops); pt_toast(list.length + ' correction' + (list.length > 1 ? 's' : '') + ' annulée' + (list.length > 1 ? 's' : '') + (skipped ? ' (' + skipped + ' pointage' + (skipped > 1 ? 's' : '') + ' déjà modifié' + (skipped > 1 ? 's' : '') + ' depuis)' : '') + '.'); }
  catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
function pt_autoUndoRun(runId){
  const ids = pt_entries.filter(e=>e.kind === 'autofix' && e.runId === runId && !e.undone).map(e=>e.id);
  if(!ids.length) return;
  if(confirm('Annuler les ' + ids.length + ' correction(s) de ce passage ?\nLes pointages reviennent à leur état d’origine, et ces corrections ne seront pas refaites automatiquement.')) pt_autoUndo(ids);
}
const PT_AUTO_RULES = { dup:['Doublon','pt-b-prime'], rebond:['Rebond','pt-b-prime'], tiny:['Parasite','pt-b-prime'], flip:['Type inversé','pt-b-prime'], add:['Estimé','pt-b-off'], ovl:['Chevauchement','pt-b-prime'] };
function pt_autoLogs(){ return pt_entries.filter(e=>e.kind === 'autofix' && !e.rejected).sort((a,b)=>String(b.at || '').localeCompare(String(a.at || ''))); }
function pt_hasAutoLogs(){ return pt_autoLogs().some(l=>!l.undone); }
function pt_tabJournal(){
  const logs = pt_autoLogs().slice(0, 400);
  if(!logs.length) return pt_empty('Aucune ancienne correction automatique.');
  const runs = []; const map = {};
  logs.forEach(l=>{ const r = l.runId || l.at || ''; if(!map[r]){ map[r] = { runId:r, items:[] }; runs.push(map[r]); } map[r].items.push(l); });
  const when = (l)=>{ const t = l.ev ? l.ev.t : (l.changes && l.changes[0] ? l.changes[0].fromT : null); return t ? pt_fmtDT(new Date(t)) : ''; };
  return `<div class="ticket"><div class="pt-muted">La correction automatique n’existe plus. Ces corrections avaient été appliquées avant son retrait : tu peux les annuler pour retrouver les pointages d’origine.</div></div>` + runs.map(r=>{
    const d = new Date(r.runId), left = r.items.filter(x=>!x.undone).length;
    const head = isNaN(d.getTime()) ? 'Passage' : 'Passage du ' + fmtDateShort(pt_day(d)) + ' à ' + pt_hhmm(d);
    const rows = r.items.sort((a,b)=>String(a.text).localeCompare(String(b.text))).map(l=>{
      const rule = PT_AUTO_RULES[l.rule] || [l.rule || '', 'pt-b-off'];
      return `<tr${l.undone ? ' class="pt-manual"' : ''}><td>${when(l)}</td><td>${pt_e(pt_name(l.code))}</td><td><span class="pt-badge ${rule[1]}">${pt_e(rule[0])}</span></td><td style="white-space:normal;min-width:220px;">${pt_e(l.text)}</td>
        <td>${l.undone ? '<span class="pt-muted">annulée</span>' : `<button class="btn ghost small b-neutral t-cancel" onclick="pt_autoUndo(['${l.id}'])">Annuler</button>`}</td></tr>`;
    }).join('');
    return `<div class="ticket"><div class="row-between" style="margin-bottom:10px;"><div style="font-weight:700;">${head} <span class="pt-muted">— ${r.items.length} correction${r.items.length>1?'s':''}</span></div>
      ${left ? `<button class="btn ghost small b-neutral t-cancel" onclick="pt_autoUndoRun('${r.runId}')">Tout annuler</button>` : ''}</div>
      <div class="pt-scroll"><table class="pt-table"><thead><tr><th>Pointage</th><th>Employé</th><th>Règle</th><th>Correction</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
  }).join('');
}

/* ==================== rendu ==================== */
function pt_num(v){ const n = Number(String(v==null?'':v).replace(/[\s\u00a0]/g,'').replace(',','.')); return isNaN(n) ? 0 : n; }
function pt_toast(msg){
  let t = document.getElementById('pt-toast');
  if(!t){ t = document.createElement('div'); t.id = 'pt-toast'; t.className = 'pt-toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(pt_toast._t); pt_toast._t = setTimeout(()=>t.classList.remove('show'), 2600);
}
function pt_saveInputs(body){
  const saved = {};
  body.querySelectorAll('.pt-draft').forEach(el=>{ if(el.id) saved[el.id] = el.value; });
  const a = document.activeElement; let focus = null;
  if(a && a.id && body.contains(a)){
    focus = { id:a.id };
    if(typeof a.selectionStart === 'number'){ try{ focus.s = a.selectionStart; focus.e = a.selectionEnd; }catch(e){} }
  }
  return { saved, focus };
}
function pt_restoreInputs(st, withValues){
  if(withValues) for(const id in st.saved){ const el = document.getElementById(id); if(el && el.value !== st.saved[id]) el.value = st.saved[id]; }
  if(st.focus){
    const el = document.getElementById(st.focus.id);
    if(el){ el.focus(); if(st.focus.s != null && el.setSelectionRange){ try{ el.setSelectionRange(st.focus.s, st.focus.e); }catch(e){} } }
  }
}
let pt_open = { pointages:true, dp:true, prets:false, conge:false, clotures:false, manual:false, anomEmp:false, paie:false }; // sections repliables de l'onglet Employés
function pt_toggleSec(key){ pt_open[key] = !pt_open[key]; pt_render(true); }
function pt_accordion(key, title, innerHtml){
  const open = !!pt_open[key];
  return `<div class="ticket">
    <div class="row-between" style="cursor:pointer;" onclick="pt_toggleSec('${key}')">
      <div style="font-weight:700;">${pt_e(title)}</div>
      <span class="pt-chevron">${open ? '▾' : '▸'}</span>
    </div>
    ${open ? `<div style="margin-top:12px;">${innerHtml}</div>` : ''}
  </div>`;
}
function pt_setTab(t){ pt_tab = t; pt_openFix = null; pt_render(true); window.scrollTo({ top:0 }); }
let pt_selAll = false;
function pt_selEmp(v){ if(v === 'all'){ pt_selAll = true; } else { pt_selAll = false; pt_sel = Number(v); } pt_render(true); }
function pt_isAdmin(){ return !!(session && session.isAdmin); }
function pt_renderTabs(nAnom){
  // Réglages (taux, salaires) : réservé aux administrateurs
  const tabs = [['employes','Employés'],['comparaison','Comparaison'],['journal','Corrections passées'],['reglages','Réglages']]
    .filter(t=>(pt_isAdmin() || t[0] === 'employes') && (t[0] !== 'journal' || pt_hasAutoLogs()));
  document.getElementById('pointage-tabs').innerHTML = tabs.map(([id,l])=>
    `<button class="${pt_tab===id?'active':''}" onclick="pt_setTab('${id}')">${l}${id==='employes' && nAnom ? ` <span class="count-pill">${nAnom}</span>` : ''}</button>`).join('');
}
function pt_render(fresh){
  if(activeModule !== 'pointage') return;
  const body = document.getElementById('pt-body'); if(!body) return;
  if(!pt_isAdmin() && pt_tab !== 'employes') pt_tab = 'employes';
  if(!['employes','comparaison','journal','reglages'].includes(pt_tab)) pt_tab = 'employes';
  if(pt_tab === 'journal' && !pt_hasAutoLogs()) pt_tab = 'employes';
  pt_renderPeriod();
  if(pt_error){ pt_renderTabs(0); body.innerHTML = `<div class="alert-banner"><b>Erreur de chargement</b>${pt_e(pt_error)}</div>`; return; }
  if(!Object.keys(pt_ready).every(k=>pt_ready[k])){
    pt_renderTabs(0);
    const elapsed = pt_loadStartedAt ? (Date.now() - pt_loadStartedAt) : 0;
    if(elapsed > 4500){
      const labels = { events:'Pointages', cfg:'Réglages employés', entries:'Primes / jours off / avances', ign:'Historique des suppressions', groups:'Groupes de poste', ovIgn:'Chevauchements ignorés', anIgn:'Anomalies ignorées', clot:'Périodes clôturées' };
      const missing = Object.keys(pt_ready).filter(k=>!pt_ready[k]).map(k=>labels[k] || k);
      body.innerHTML = `<div class="alert-banner"><b>Le chargement prend plus de temps que prévu</b>Ça reste bloqué sur : ${missing.join(', ')}.<br>Ouvre la console du navigateur (touche F12 → onglet « Console ») pour voir le message d'erreur exact, et vérifie que les règles Firestore autorisent la collections <code>pointage_config</code> (documents « groupes », « chevauchements_ignores » et « anomalies_ignorees ») et <code>pointage_clotures</code>.<br><button class="btn small t-cancel" style="margin-top:10px;" onclick="location.reload()">Réessayer</button></div>`;
    } else {
      body.innerHTML = '<div class="empty-state">Chargement…</div>';
    }
    return;
  }
  const st = pt_saveInputs(body);
  const all = pt_compute();
  const sessions = all.sessions.filter(s=>pt_inRange(pt_day(s.date)));
  const anomsPeriod = all.anomalies.filter(a=>pt_inRange(pt_day(a.dt)) && (pt_showClosed || !pt_dayClosed(pt_day(a.dt), a.code)));
  const anoms = anomsPeriod.filter(a=>!pt_anomIgnored(a));
  const nIgnored = anomsPeriod.length - anoms.length;
  const overlaps = pt_computeOverlaps(sessions).filter(o=>pt_showClosed || !pt_dayClosed(o.day, o.codeA));
  const allCodes = pt_codes(), cl0 = (()=>{ try{ return pt_currentClosure(); }catch(e){ return null; } })();
  const codes = allCodes.filter(c=>pt_isActive(c) || !!(cl0 && cl0.rows && cl0.rows[c]));   // un employé désactivé reste visible dans une période déjà clôturée où il figure
  if(pt_sel === null || !codes.includes(pt_sel)) pt_sel = codes.length ? codes[0] : null;
  pt_renderTabs(anoms.length + overlaps.length);
  let html;
  if(pt_tab === 'employes') html = pt_tabEmployes(codes, sessions, anoms, overlaps);
  else if(pt_tab === 'comparaison') html = pt_tabComparaison(codes, sessions, all.anomalies.filter(a=>pt_inRange(pt_day(a.dt)) && !pt_anomIgnored(a)));
  else if(pt_tab === 'journal') html = pt_tabJournal();
  else html = pt_tabReglages(allCodes);
  body.innerHTML = html;
  pt_restoreInputs(st, !fresh);
}
function pt_empty(msg){ return `<div class="ticket"><div class="empty-state">${msg}</div></div>`; }
function pt_empSelect(codes){
  return `<div class="field" style="margin-bottom:12px;"><label>Employé</label><select id="pt-sel" onchange="pt_selEmp(this.value)"><option value="all" ${pt_selAll?'selected':''}>👥 Tous les employés</option>${
    codes.map(x=>`<option value="${x}" ${x===pt_sel&&!pt_selAll?'selected':''}>${pt_e(pt_label(x))} (code ${x})</option>`).join('')}</select></div>`;
}

/* ---------- onglet Anomalies ---------- */
function pt_anomRow(i){
  const a = pt_anomList[i], open = pt_openFix === pt_anomKey(a);
  let h = `<div class="pt-an"><div><b>${pt_fmtDT(a.dt)}</b> · ${a.type}<div class="pt-an-reason">${pt_e(a.reason)}</div></div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;"><button class="btn ghost small t-edit" onclick="pt_toggleFix(${i})">${open ? 'Annuler' : 'Corriger'}</button></div></div>`;
  if(!open) return h;
  const corrType = a.type === 'Entrée' ? 1 : 0;
  h += `<div class="pt-fix"><div class="pt-muted" style="margin-bottom:6px;">Ajouter le pointage manquant (${corrType===0?'Entrée':'Sortie'}) :</div>
    <div class="pt-row"><input type="date" id="pt-fix-date" class="pt-draft pt-auto" value="${pt_day(a.dt)}"><input type="time" id="pt-fix-time" class="pt-draft pt-auto" value="${pt_hhmm(a.dt)}"><button class="btn small t-save" onclick="pt_saveFix(${i})">Enregistrer</button></div>`;
  const near = pt_eventsNear(a.code, a.dt);
  if(near.length > 1){
    h += `<div class="pt-muted" style="margin:14px 0 4px;">Ou compare les pointages de ${pt_e(pt_name(a.code))} autour de ce moment — utile si c’est un doublon à supprimer :</div>
      <div class="pt-scroll"><table class="pt-table"><thead><tr><th>Date / heure</th><th>Type</th><th></th></tr></thead><tbody>${
      near.map(ev=>{
        const d = new Date(ev.dt), isThis = d.getTime() === a.dt.getTime() && (ev.type === 0 ? 'Entrée' : 'Sortie') === a.type;
        return `<tr><td>${pt_fmtDT(d)}${isThis ? ' ⚠️' : ''}</td><td>${ev.type===0?'Entrée':'Sortie'}</td><td><button class="btn ghost small t-del" onclick="pt_delEventConfirm('${ev.id}')">Supprimer</button></td></tr>`;
      }).join('')}</tbody></table></div>`;
  }
  return h + `</div>`;
}
function pt_ovRows(overlaps){
  return overlaps.map((o,i)=>{
    const open = pt_ovOpen === o.key;
    let h = `<div class="pt-an"><div><b>${pt_dm(new Date(o.day + 'T00:00:00'))}</b> — ${pt_e(pt_name(o.codeA))} sorti à ${pt_hhmm(o.aEnd)} · ${pt_e(pt_name(o.codeB))} entré à ${pt_hhmm(o.bStart)}
        <div class="pt-an-reason">Chevauchement de poste : écart de ${pt_fmtH(o.hours)} (hh:mm) en trop, à vérifier</div></div>
      <button class="btn ghost small b-neutral t-view" onclick="pt_ovToggle(${i})">${open ? 'Fermer' : 'Comparer'}</button></div>`;
    if(open){
      h += `<div class="pt-fix">
        <div class="pt-muted" style="margin-bottom:8px;">${pt_e(pt_name(o.codeA))} : sortie à ${pt_hhmm(o.aEnd)} — ${pt_e(pt_name(o.codeB))} : entrée à ${pt_hhmm(o.bStart)}. Retiens une heure commune pour les deux, ou garde les deux pointages tels quels (tu peux aussi modifier ou supprimer un pointage dans la liste ci-dessous).</div>
        <div class="pt-row">
          <input type="time" id="pt-ov-time-${i}" class="pt-draft pt-auto" value="${pt_hhmm(o.bStart)}">
          <button class="btn small t-save" onclick="pt_ovAlign(${i})">Retenir cette heure pour les deux</button>
          <button class="btn ghost small b-neutral t-cancel" onclick="pt_ovKeep(${i})">Garder les deux tels quels</button>
        </div>
      </div>`;
    }
    return h;
  }).join('');
}
function pt_ovToggle(i){
  const o = pt_ovList[i]; if(!o) return;
  pt_ovOpen = (pt_ovOpen === o.key) ? null : o.key;
  pt_render(true);
}
async function pt_ovKeep(i){
  const o = pt_ovList[i]; if(!o) return;
  try{ await pt_overlapIgnoreRef.set({ k:{ [o.key]:true } }, { merge:true }); pt_ovOpen = null; pt_toast('Gardé tel quel.'); }
  catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
async function pt_ovAlign(i){
  const o = pt_ovList[i]; if(!o) return;
  const t = document.getElementById('pt-ov-time-' + i).value;
  if(!t){ alert('Indique une heure.'); return; }
  if(pt_guardDay(o.day, 'Cet alignement', o.codeA) || pt_guardDay(o.day, 'Cet alignement', o.codeB)) return;
  const evA = pt_events.find(e=>e.code === o.codeA && e.type === 1 && new Date(e.dt).getTime() === o.aEnd.getTime());
  const evB = pt_events.find(e=>e.code === o.codeB && e.type === 0 && new Date(e.dt).getTime() === o.bStart.getTime());
  if(!evA || !evB){ pt_toast('Ce pointage a déjà changé, actualisation…'); pt_render(true); return; }
  const iso = new Date(o.day + 'T' + t + ':00').toISOString();
  try{
    pt_ovOpen = null;
    await Promise.all([ pt_updateEvent(evA.id, { dt:iso }), pt_updateEvent(evB.id, { dt:iso }) ]);
    pt_toast('Pointages alignés à ' + t + '.');
  }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
function pt_toggleFix(i){
  const a = pt_anomList[i]; if(!a) return;
  const k = pt_anomKey(a);
  pt_openFix = (pt_openFix === k) ? null : k;
  pt_render(true);
}
async function pt_saveFix(i){
  const a = pt_anomList[i]; if(!a) return;
  const d = document.getElementById('pt-fix-date').value, t = document.getElementById('pt-fix-time').value;
  if(!d || !t){ alert('Date et heure requises.'); return; }
  if(pt_guardDay(d, 'Cette correction', a.code) || pt_guardDay(pt_day(a.dt), 'Cette correction', a.code)) return;
  try{
    pt_openFix = null;
    await Promise.all([
      pt_addEvents([{ code:a.code, iso:new Date(d + 'T' + t + ':00').toISOString(), type: a.type === 'Entrée' ? 1 : 0 }]),
      pt_addEntryDoc({ kind:'resolved', code:a.code, dt:a.dt.toISOString(), type:a.type, reason:a.reason, resolvedAt:new Date().toISOString() })
    ]);
    pt_render(true);
  }catch(e){ console.error(e); alert('Erreur d’enregistrement : ' + (e.message || e)); }
}
async function pt_delEventConfirm(id){
  const e = pt_events.find(x=>x.id === id); if(!e) return;
  if(pt_guardDay(pt_day(new Date(e.dt)), 'Cette suppression', e.code)) return;
  if(!confirm('Supprimer ce pointage (' + pt_fmtDT(new Date(e.dt)) + ', ' + (e.type===0?'Entrée':'Sortie') + ') ?')) return;
  pt_openFix = null;
  try{ await pt_deleteEvents([id]); pt_render(true); }catch(err){ console.error(err); alert('Erreur : ' + (err.message || err)); }
}
async function pt_delEntry(id){ try{ await sup_del(pt_entriesCol.doc(id)); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); } }
async function pt_delEntryConfirm(id, what){ const en = pt_entries.find(x=>x.id === id); if(en && pt_guardDay(en.date, 'Cette suppression', en.code)) return; if(confirm('Supprimer ' + what + ' ?')) pt_delEntry(id); }
/* ---------- onglet Clôtures ---------- */
let pt_clPay = null;
function pt_clPayToggle(id){ pt_clPay = pt_clPay === id ? null : id; pt_render(true); }
async function pt_payEdit(id, code, value){
  const c = pt_clotures.find(x=>x.id === id); if(!c || !c.rows || !c.rows[code]) return;
  const row = c.rows[code], solde = Number(row.solde !== undefined ? row.solde : row.net) || 0, paid = Math.max(0, pt_num(value)), out = pt_reportOf(solde, paid), old = Number(row.reportOut) || 0;
  const later = pt_clotures.some(x=>(x.kind === 'week' || x.kind === 'period') && x.from > c.to && x.rows && x.rows[code]);
  if(later && Math.abs(out - old) > 0.004){ alert('Une période plus récente est déjà clôturée : son report ne peut plus changer.\nPour verser cette somme maintenant, enregistre plutôt une « Avance » (motif : règlement) dans la période en cours : elle sera déduite du solde reporté.'); pt_render(true); return; }
  try{ await pt_cloturesCol.doc(id).set({ rows:{ [code]:{ paidAmt:paid, reportOut:out, paid: paid + 0.004 >= Math.max(0, solde) } } }, { merge:true }); pt_toast('Versement enregistré.'); }
  catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
function pt_payRows(c){
  if(pt_clPay !== c.id) return '';
  const rows = Object.keys(c.rows || {}).filter(k=>{ const r = c.rows[k]; return (Number(r.net) || 0) || (Number(r.solde) || 0) || (Number(r.reportOut) || 0) || (Number(r.reportIn) || 0); }).map(k=>{
    const r = c.rows[k], solde = Number(r.solde !== undefined ? r.solde : r.net) || 0, paid = r.paidAmt !== undefined ? Number(r.paidAmt) : (Number(r.net) || 0), out = Number(r.reportOut) || 0;
    const rp = out > 0.004 ? '<span style="color:var(--moss);">+' + pt_fmtMoney(out) + ' (on lui doit)</span>' : out < -0.004 ? '<span style="color:var(--rust);">−' + pt_fmtMoney(-out) + ' (il nous doit)</span>' : '—';
    return `<tr><td>${pt_e(r.name || ('code ' + k))}</td><td>${pt_money2(solde)}</td><td><input type="text" inputmode="decimal" class="pt-w90" value="${pt_e(Math.round(paid * 100) / 100)}" onchange="pt_payEdit('${c.id}',${k},this.value)"></td><td>${rp}</td></tr>`;
  }).join('');
  return `<tr><td colspan="6"><div class="pt-muted" style="margin-bottom:6px;">Solde = ce qui est dû à l’employé pour la période (report précédent inclus). Saisis le montant réellement versé : la différence est reportée automatiquement sur la période suivante (en vert : on lui doit encore · en rouge : il nous doit). Pour solder plus tard, enregistre une Avance dans la période en cours ou reviens modifier le versé ici tant que la période suivante n’est pas clôturée.</div><div class="pt-scroll"><table class="pt-table"><thead><tr><th>Employé</th><th>Solde</th><th>Versé (DA)</th><th>Report</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="pt-muted">Aucun solde.</td></tr>'}</tbody></table></div></td></tr>`;
}
let pt_clMonth = null;
const PT_DOW = ['Dim','Lun','Mar','Mer','Jeu','Ven','Sam'];
let pt_clFrom = null, pt_clTo = null, pt_clOpenG = {}; // filtre de date propre à la liste des clôtures (null = suit la période affichée)
function pt_clSetRange(){
  const f = document.getElementById('pt-cl-from'), t = document.getElementById('pt-cl-to');
  pt_clFrom = (f && f.value) || null; pt_clTo = (t && t.value) || null; pt_render(true);
}
function pt_clResetRange(){ pt_clFrom = null; pt_clTo = null; pt_render(true); }
function pt_clGrpToggle(key, def){ pt_clOpenG[key] = !(pt_clOpenG[key] !== undefined ? pt_clOpenG[key] : def); pt_render(true); }
let pt_clScope = 'emp';
function pt_clSetScope(v){ pt_clScope = v === 'all' ? 'all' : 'emp'; pt_render(true); }
function pt_cloturesSection(){
  const sel = pt_selAll ? null : pt_sel;
  const has = pt_filter.from && pt_filter.to;
  const cur = has ? pt_currentClosure(sel === null ? undefined : sel) : null;
  const allCl = has ? pt_closureFor(pt_filter.from, pt_filter.to) : null;
  let head;
  if(!has) head = '<div class="pt-muted">Renseigne les dates Du / Au (en haut) : la clôture porte sur la période affichée.</div>';
  else {
    const state = allCl ? '🔒 clôturée pour tous les employés' : cur ? '🔒 clôturée pour ' + pt_e(pt_name(sel)) : 'non clôturée';
    head = `<div class="pt-muted" style="margin-bottom:8px;">Période affichée : ${pt_e(pt_rangeLabel(pt_filter.from, pt_filter.to))} — ${state}.</div>
      <div class="actions-row">
        ${sel !== null && !cur && !allCl ? `<button class="btn small t-close" onclick="pt_closeEmployee()">Clôturer ${pt_e(pt_name(sel))}</button>` : ''}
        ${!allCl ? `<button class="btn small t-close" onclick="pt_closePeriod()">Clôturer tous les employés</button>` : ''}
        ${cur && !allCl ? `<button class="btn ghost small b-reopen t-reopen" onclick="pt_reopenPeriod(${sel})">Rouvrir ${pt_e(pt_name(sel))}</button>` : ''}
        ${allCl ? `<button class="btn ghost small b-reopen t-reopen" onclick="pt_reopenRange('${allCl.id}')">Rouvrir pour tous</button>` : ''}
      </div>
      <div class="pt-muted" style="margin-top:6px;">Clôturer fige la paie et verrouille les jours : ils ne sont plus réimportés ni modifiables et disparaissent des listes de travail (interrupteur « Afficher aussi les jours clôturés » en haut). Les semaines vont du lundi au dimanche.</div>`;
  }
  const scope = (sel === null) ? 'all' : pt_clScope;
  let list = pt_clotures.slice();
  if(scope === 'emp' && sel !== null) list = list.filter(c=>pt_isGlobalCl(c) || String(c.code) === String(sel));
  const custom = pt_clFrom !== null || pt_clTo !== null, rf = pt_clFrom || pt_filter.from || '', rt = pt_clTo || pt_filter.to || '';
  if(rf && rt) list = list.filter(c=>(c.from || '') <= rt && (c.to || '') >= rf);
  list.sort((a,b)=>(b.from || '').localeCompare(a.from || '') || (b.to || '').localeCompare(a.to || ''));
  const rows = list.map(c=>{
    const r = Object.keys(c.rows || {}).map(k=>c.rows[k]), nPaid = r.filter(x=>x.paid).length;
    return `<tr><td>${PT_KIND_LABEL[c.kind] || 'Période'}</td><td>${pt_e(pt_rangeLabel(c.from, c.to))}</td><td>${pt_isGlobalCl(c) ? 'Tous' : pt_e(pt_name(c.code))}</td><td>${fmtDateShort(String(c.createdAt || '').slice(0,10))}</td><td>${nPaid} / ${r.length} <button class="btn ghost small t-view" onclick="pt_clPayToggle('${c.id}')">${pt_clPay === c.id ? 'Masquer' : 'Versements'}</button></td><td>${c.mailedAt ? '<span class="pt-muted">✉️ ' + fmtDateShort(String(c.mailedAt).slice(0,10)) + '</span> ' : ''}<button class="btn ghost small t-mail" onclick="pt_mailClosure('${c.id}')">${c.mailedAt ? 'Renvoyer' : 'Envoyer'}</button></td><td><button class="btn ghost small b-reopen t-reopen" onclick="pt_reopenRange('${c.id}')">Rouvrir</button></td></tr>${pt_payRows(c)}`;
  }).join('');
  const filter = sel !== null ? `<div class="field" style="max-width:260px;margin:10px 0;"><label>Afficher</label><select id="pt-cl-scope" onchange="pt_clSetScope(this.value)"><option value="emp" ${scope === 'emp' ? 'selected' : ''}>Clôtures de ${pt_e(pt_name(sel))}</option><option value="all" ${scope === 'all' ? 'selected' : ''}>Toutes les clôtures</option></select></div>` : '';
  const groups = []; list.forEach(c=>{ const k = c.from + '|' + c.to; let g = groups.find(x=>x.k === k); if(!g){ g = { k, from:c.from, to:c.to, items:[] }; groups.push(g); } g.items.push(c); });
  const cards = groups.map((g, gi)=>{
    const open = pt_clOpenG[g.k] !== undefined ? pt_clOpenG[g.k] : gi === 0;
    let emps = 0, paid = 0, mails = 0;
    g.items.forEach(c=>{ const r = Object.keys(c.rows || {}).map(k=>c.rows[k]); emps += r.length; paid += r.filter(x=>x.paid).length; if(c.mailedAt) mails++; });
    const lines = open ? g.items.map(c=>{
      const r = Object.keys(c.rows || {}).map(k=>c.rows[k]), nP = r.filter(x=>x.paid).length, all = r.length > 0 && nP === r.length;
      const badge = r.length > 1 ? `<span class="pt-badge ${all ? 'pt-b-prime' : 'pt-b-off'}">${nP} / ${r.length} payés</span>` : `<span class="pt-badge ${all ? 'pt-b-prime' : 'pt-b-off'}">${all ? 'Payé' : 'Non payé'}</span>`;
      return `<div style="padding:9px 0;border-top:1px solid var(--line);"><div class="row-between"><b>${pt_isGlobalCl(c) ? 'Tous les employés' : pt_e(pt_name(c.code))}</b>${badge}</div>
        <div class="pt-muted" style="margin-top:2px;">Créée le ${fmtDateShort(String(c.createdAt || '').slice(0,10))}${c.mailedAt ? ' · ✉️ envoyé le ' + fmtDateShort(String(c.mailedAt).slice(0,10)) : ''}</div>
        <div class="pt-row" style="margin-top:7px;"><button class="btn ghost small t-view" onclick="pt_clPayToggle('${c.id}')">${pt_clPay === c.id ? 'Masquer' : 'Versements'}</button>
          <button class="btn ghost small t-mail" onclick="pt_mailClosure('${c.id}')">${c.mailedAt ? 'Renvoyer' : 'Envoyer'}</button>
          <button class="btn ghost small t-reopen" onclick="pt_reopenRange('${c.id}')">Rouvrir</button></div>
        ${pt_clPay === c.id ? `<div class="pt-scroll"><table class="pt-table"><tbody>${pt_payRows(c)}</tbody></table></div>` : ''}</div>`; }).join('') : '';
    return `<div class="ticket" style="margin:8px 0 0;"><div class="row-between" style="cursor:pointer;" onclick="pt_clGrpToggle('${g.k}', ${gi === 0})"><div><div style="font-weight:700;">Semaine du ${pt_e(pt_rangeLabel(g.from, g.to)).replace(/^du /, '')}</div><div class="pt-muted">${emps} employé${emps > 1 ? 's' : ''} · ${paid} / ${emps} payé${paid > 1 ? 's' : ''} · ${mails ? mails + ' mail' + (mails > 1 ? 's envoyés' : ' envoyé') : 'aucun mail'}</div></div><span class="pt-chevron">${open ? '▾' : '▸'}</span></div>${lines}</div>`;
  }).join('');
  const range = `<div class="pt-row" style="margin:10px 0 4px;"><div class="field"><label>Clôtures du</label><input type="date" id="pt-cl-from" value="${pt_e(rf)}" onchange="pt_clSetRange()"></div><div class="field"><label>au</label><input type="date" id="pt-cl-to" value="${pt_e(rt)}" onchange="pt_clSetRange()"></div>${custom ? '<button class="btn ghost small t-cancel" onclick="pt_clResetRange()">Période affichée</button>' : ''}</div>
    <div class="pt-muted" style="margin-bottom:4px;">${rf && rt ? list.length + ' clôture' + (list.length > 1 ? 's' : '') + ' du ' + pt_e(fmtDateShort(rf)) + ' au ' + pt_e(fmtDateShort(rt)) + (custom ? '' : ' (période affichée)') : 'Toutes les clôtures (renseigne les dates Du / Au pour filtrer).'}</div>`;
  return `${head}${range}${filter}
    ${list.length ? `<div class="pt-cl-cards">${cards}</div><div class="pt-scroll pt-cl-table" style="margin-top:8px;"><table class="pt-table"><thead><tr><th>Type</th><th>Période</th><th>Employé</th><th>Créée le</th><th>Payé</th><th>Mail</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<div class="pt-muted" style="margin-top:8px;">Aucune clôture enregistrée.</div>'}`;
}

/* ---------- onglet Paie ---------- */
function pt_formRow(k, label){
  const enter = `onkeydown="if(event.key==='Enter')pt_addEntry('${k}')"`;
  return `<div class="pt-form">
    <div class="pt-form-title"><label>${label}</label></div>
    <input type="text" inputmode="decimal" id="pt-f-${k}-amt" class="pt-draft" placeholder="Montant (DA)" ${enter}>
    <input type="text" id="pt-f-${k}-note" class="pt-draft" placeholder="Motif" ${enter}>
    <button class="btn small b-add t-add" onclick="pt_addEntry('${k}')">Ajouter</button>
  </div>`;
}
function pt_absenceRow(){
  return `<div class="pt-form"><div class="pt-form-title"><label>Absence</label></div>
    <input type="text" id="pt-f-absent-note" class="pt-draft" style="grid-column:span 2;" placeholder="Motif (jour non travaillé)" onkeydown="if(event.key==='Enter')pt_addAbsence()">
    <button class="btn small t-add" onclick="pt_addAbsence()">Ajouter</button></div>`;
}
async function pt_addAbsence(){
  if(pt_sel === null || !pt_isAuto(pt_sel)) return;
  const dEl = document.getElementById('pt-f-date'), nEl = document.getElementById('pt-f-absent-note'), date = (dEl && dEl.value) || todayISO();
  if(date < PT_AUTO_START){ alert('Avant le ' + fmtDateShort(PT_AUTO_START) + ', les jours suivent le pointage : une absence n’a pas d’effet.'); return; }
  if(pt_guardDay(date, 'Cette absence', pt_sel)) return;
  if(pt_entries.some(e=>e.kind === 'absent' && e.code === pt_sel && e.date === date)){ alert('Une absence est déjà enregistrée le ' + fmtDateShort(date) + '.'); return; }
  const note = nEl ? nEl.value.trim() : ''; if(nEl) nEl.value = '';
  try{ await pt_addEntryDoc({ kind:'absent', code:pt_sel, date, amount:0, note }); pt_toast('Absence enregistrée.'); }catch(e){ console.error(e); alert('Erreur d’enregistrement : ' + (e.message || e)); }
}
async function pt_addEntry(kind){
  if(pt_sel === null) return;
  const dEl = document.getElementById('pt-f-date'), nEl = document.getElementById('pt-f-' + kind + '-note'), aEl = document.getElementById('pt-f-' + kind + '-amt');
  const raw = aEl.value.trim();
  if(!raw){ alert('Indique au moins le montant.'); return; }
  const data = { kind, code:pt_sel, date:dEl.value || todayISO(), amount:pt_num(raw), note:nEl.value.trim() };
  if(pt_guardDay(data.date, 'Cette entrée', pt_sel)) return;
  if(kind === 'avance'){
    const wk = pt_weekRange(data.date);
    const sol = pt_withFilter(wk.from, wk.to, ()=>pt_payroll(pt_sel, pt_compute().sessions.filter(s=>pt_inRange(pt_day(s.date)))).solde);
    if(sol - data.amount < 0 && !confirm('Cette avance dépasse le solde de la semaine du ' + fmtDateShort(wk.from) + ' au ' + fmtDateShort(wk.to) + '.\nSolde actuel : ' + pt_fmtMoney(sol) + ' — après l’avance : −' + pt_fmtMoney(data.amount - sol) + '.\nLe déficit sera reporté sur la semaine suivante.\n\nEnregistrer quand même ?')) return;
  }
  aEl.value = ''; nEl.value = '';
  try{ await pt_addEntryDoc(data); }catch(e){ console.error(e); alert('Erreur d’enregistrement : ' + (e.message || e)); }
}
function pt_histRows(p){
  return [
    ...p.bonuses.map(x=>({ ...x, cat:'Prime', cls:'pt-b-prime', sign:1 })),
    ...p.leaves.map(x=>({ ...x, cat:'Jour Off', cls:'pt-b-off', sign:1 })),
    ...p.advances.map(x=>({ ...x, cat:'Avance', cls:'pt-b-avance', sign:-1 })),
    ...(p.absences || []).map(x=>({ ...x, cat:'Absence', cls:'pt-b-avance', sign:0 }))
  ].sort((a,b)=>(b.date||'').localeCompare(a.date||''));
}
const pt_r2 = (x)=>Math.round((Number(x) || 0) * 100) / 100;
/* Une clôture = une plage de dates { from, to, kind:'day'|'week'|'month'|'period', rows } : les jours qu'elle couvre sont verrouillés
   (plus d'import, ni de correction automatique, ni de modification à la main) et la paie de la plage est figée.
   Les plages peuvent se recouper (ex. une semaine, puis le mois qui la contient). Rouvrir une clôture ne rouvre pas les jours
   qu'une autre clôture couvre encore. */
const PT_KIND_LABEL = { day:'Jour', week:'Semaine', month:'Mois', period:'Période' };
function pt_closureRows(from, to, only){
  return pt_withFilter(from, to, ()=>{
    const sessions = pt_compute().sessions.filter(s=>pt_inRange(pt_day(s.date)));
    const rows = {};
    (only !== undefined && only !== null ? [Number(only)] : pt_codes()).forEach(code=>{
      const p = pt_payroll(code, sessions);
      if(!pt_isActive(code) && !(p.totalHours > 0.005 || Math.round(p.net) !== 0)) return;   // employé désactivé sans activité sur la période
      rows[code] = { name:pt_name(code), hours:pt_r2(p.totalHours), rate:p.rate, mode:p.mode, workedDays:p.workedDays, baseWage:pt_r2(p.baseWage),
        transportTotal:pt_r2(p.transportTotal), bonusesTotal:pt_r2(p.bonusesTotal), subTotal:pt_r2(p.subTotal), leavesTotal:pt_r2(p.leavesTotal),
        advancesTotal:pt_r2(p.advancesTotal), loanTotal:pt_r2(p.loanTotal), reportIn:pt_r2(p.reportIn), solde:pt_r2(p.solde), paidAmt:pt_r2(p.paidAmt), reportOut:pt_r2(p.reportOut),
        net:pt_r2(p.net), paid: p.net <= 0 }; // rien à verser => déjà « payé »
    });
    return rows;
  });
}
function pt_rangeLabel(from, to){ return from === to ? 'le ' + fmtDateShort(from) : 'du ' + fmtDateShort(from) + ' au ' + fmtDateShort(to); }
async function pt_closeRange(from, to, kind, code){
  const one = (code !== undefined && code !== null);
  if(!from || !to){ alert('Renseigne les dates Du et Au avant de clôturer.'); return; }
  if(from > to){ alert('La date de début est après la date de fin.'); return; }
  if(pt_closureFor(from, to, one ? code : undefined)){ alert(one ? 'Cette période est déjà clôturée pour ' + pt_name(code) + '.' : 'Cette période est déjà clôturée.'); return; }
  const total = pt_dayDiff(from, to) + 1, already = pt_coveredDays(from, to, undefined, one ? code : undefined);
  const anom = pt_compute().anomalies.filter(a=>{ const d = pt_day(a.dt); return (!one || a.code === code) && d >= from && d <= to && !pt_anomIgnored(a) && !pt_dayClosed(d, a.code); }).length;
  const concerns = (c)=>pt_isGlobalCl(c) || !one || String(c.code) === String(code);
  let msg = 'Clôturer ' + pt_rangeLabel(from, to) + (one ? ' pour ' + pt_name(code) : '') + ' ?\n' + (one ? 'La paie de cet employé sera figée et ses jours ne pourront plus être modifiés ni réimportés (tu pourras les rouvrir).' : 'La paie de chaque employé sera figée et ces jours ne pourront plus être modifiés ni réimportés (tu pourras les rouvrir).');
  if(anom) msg += '\n\n⚠️ ' + anom + ' anomalie' + (anom > 1 ? 's' : '') + ' non traitée' + (anom > 1 ? 's' : '') + ' sur cette période.';
  if(to >= todayISO()) msg += '\n\n⚠️ La période n’est pas terminée : des pointages peuvent encore arriver.';
  if(already) msg += '\n\n' + (already >= total ? 'Tous les jours sont déjà verrouillés par d’autres clôtures : celle-ci fige seulement la paie de cette période.' : already + ' jour' + (already > 1 ? 's' : '') + ' déjà clôturé' + (already > 1 ? 's' : '') + '.');
  if(kind === 'week' || kind === 'period' || !kind){
    const chain = (c)=>(c.kind === 'week' || c.kind === 'period') && c.from && c.to && concerns(c) && (!one || (c.rows && c.rows[code]));
    if(pt_clotures.some(c=>chain(c) && c.from > to)) msg += '\n\n⚠️ Des clôtures plus récentes existent déjà : leur report ne sera pas recalculé.';
    let prev = null; pt_clotures.forEach(c=>{ if(chain(c) && c.to < from && (!prev || c.to > prev.to)) prev = c; });
    if(prev && pt_addDays(prev.to, 1) < from && Object.keys(prev.rows || {}).some(k=>(!one || Number(k) === code) && (Number(prev.rows[k].reportOut) || 0) !== 0)) msg += '\n\n⚠️ Des jours non clôturés séparent la dernière période clôturée (jusqu’au ' + fmtDateShort(prev.to) + ') de celle-ci, et un solde y est à reporter.';
  }
  { const pre = pt_closureRows(from, to, one ? code : undefined), unval = Object.keys(pre).filter(k=>!pt_validationFor(Number(k), from, to) && ((Number(pre[k].solde) || 0) !== 0 || (Number(pre[k].net) || 0) > 0));
    if(unval.length) msg += '\n\n⚠️ ' + (one ? 'Cet employé n’est pas validé' : unval.length + ' employé' + (unval.length > 1 ? 's' : '') + ' non validé' + (unval.length > 1 ? 's' : '') + ' (' + unval.map(k=>pre[k].name).join(', ') + ')') + ' : le versé sera le solde positif en entier. Tu peux d’abord valider' + (one ? '' : ' chaque employé') + ' dans la section Paie.'; }
  if(!confirm(msg)) return;
  const doc = { from, to, kind:kind || 'period', createdAt:new Date().toISOString(), createdBy:currentUser, rows:pt_closureRows(from, to, one ? code : undefined) };
  if(one) doc.code = code;
  let ref;
  try{ ref = await pt_cloturesCol.add(doc); pt_toast('Clôturé.'); }
  catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); return; }
  // envoi automatique du récapitulatif : semaines et périodes (pas les jours ni les mois), jusqu'à 16 jours pour rester sous la limite d'EmailJS.
  // Par employé : le mail part une seule fois, quand tous les employés actifs de la période sont clôturés.
  const cfg = pt_mailCfg();
  if((doc.kind === 'week' || doc.kind === 'period') && cfg.auto && cfg.publicKey){
    let mailDoc = doc;
    if(one){
      const sibs = pt_clotures.filter(c=>c.from === from && c.to === to).concat([{ ...doc, id:ref && ref.id }]);
      if(sibs.some(c=>c.mailedAt)) return;
      const all = pt_closureRows(from, to), active = Object.keys(all).filter(k=>{ const r = all[k]; return r.hours > 0 || r.net > 0 || r.solde !== 0 || r.leavesTotal || r.advancesTotal; });
      if(!active.every(k=>sibs.some(c=>pt_isGlobalCl(c) || String(c.code) === String(k)))) return;
      mailDoc = { from, to, kind:doc.kind, createdAt:doc.createdAt, rows:Object.assign({}, ...sibs.map(c=>c.rows || {})) };
    }
    if(total > 16) pt_toast('Clôturé. Période trop longue pour l’envoi automatique du mail : utilise « Envoyer » dans la liste des clôtures.');
    else {
      try{ await pt_mailClosureSend(mailDoc, ref && ref.id); }
      catch(e){ console.error(e); alert('La période est clôturée, mais le mail n’a pas pu être envoyé :\n' + (e.message || e) + '\n\nTu pourras le renvoyer depuis la liste « Clôtures enregistrées ».'); }
    }
  }
}
async function pt_reopenRange(id){
  const c = pt_clotures.find(x=>x.id === id); if(!c) return;
  const keep = pt_coveredDays(c.from, c.to, pt_clotures.filter(x=>x.id !== id && (pt_isGlobalCl(x) || (!pt_isGlobalCl(c) && String(x.code) === String(c.code)))));
  let msg = 'Rouvrir ' + pt_rangeLabel(c.from, c.to) + (pt_isGlobalCl(c) ? '' : ' pour ' + pt_name(c.code)) + ' ?\nLes cases « Payé » de cette clôture seront perdues et la paie sera de nouveau calculée en direct.';
  if(keep) msg += '\n\n' + keep + ' jour' + (keep > 1 ? 's' : '') + ' reste' + (keep > 1 ? 'nt' : '') + ' verrouillé' + (keep > 1 ? 's' : '') + ' par d’autres clôtures (semaine, mois…) : rouvre-les aussi si besoin.';
  if(!confirm(msg)) return;
  try{ await sup_del(pt_cloturesCol.doc(id)); pt_toast('Rouvert.'); }
  catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
/* ---------- récapitulatif par mail (EmailJS) ---------- */
/* Envoi depuis le navigateur vers l'API EmailJS : { service_id, template_id, user_id (clé publique), template_params:{ semaine, tableau_html } }.
   Le modèle EmailJS contient seulement {{{tableau_html}}} ; l'adresse de réception est écrite dans le modèle lui-même.
   Réglages stockés dans pointage_entries/mailcfg (aucune règle Firestore à ajouter). */
function pt_mailCfg(){
  const c = pt_entries.find(e=>e.kind === 'mailcfg') || {};
  const t = (v, d)=>(typeof v === 'string' && v.trim()) ? v.trim() : d;
  return { auto: c.auto !== false, serviceId: t(c.serviceId, 'service_p5hjqyl'), templateId: t(c.templateId, 'template_cxkmgk3'), publicKey: t(c.publicKey, 'pD6IrRlZE71MXv6bO') };
}
function pt_mailSet(field, value){
  const v = typeof value === 'boolean' ? value : String(value || '').trim();
  return pt_entriesCol.doc('mailcfg').set({ kind:'mailcfg', [field]: v }, { merge:true }).then(()=>{ pt_toast('Réglage enregistré.'); pt_render(true); }).catch(e=>alert('Erreur : ' + (e.message || e)));
}
async function pt_mailSend(params){
  const cfg = pt_mailCfg();
  if(!cfg.publicKey) throw new Error('La clé publique EmailJS n’est pas renseignée (onglet Clôtures → Récapitulatif par mail).');
  const r = await fetch('https://api.emailjs.com/api/v1.0/email/send', { method:'POST', headers:{ 'Content-Type':'application/json' },
    body:JSON.stringify({ service_id:cfg.serviceId, template_id:cfg.templateId, user_id:cfg.publicKey, template_params:params }) });
  if(!r.ok){ let t = ''; try{ t = await r.text(); }catch(e){} throw new Error('EmailJS a refusé l’envoi (' + r.status + ') ' + t); }
}
const PT_TD = (v, right, bold)=>'<td' + (right ? ' align="right"' : '') + '>' + (bold ? '<b>' + v + '</b>' : v) + '</td>';
function pt_recapHtml(from, to, closure, only){
  return pt_withFilter(from, to, ()=>{
    const sessions = pt_compute().sessions.filter(s=>pt_inRange(pt_day(s.date)));
    const money = (n)=>n ? pt_fmtMoney(n) : '';
    const dayLabel = (d)=>PT_DOW[new Date(d + 'T12:00:00').getDay()] + ' ' + pt_dm(new Date(d + 'T12:00:00'));
    const emps = [];
    pt_codes().filter(code=>(only === undefined || String(code) === String(only)) && (!closure || pt_isGlobalCl(closure) || String(closure.code) === String(code))).forEach(code=>{
      const p = pt_payroll(code, sessions), fz = closure && closure.rows && closure.rows[code];
      const tot = fz ? { hours:fz.hours, transport:fz.transportTotal, bonuses:fz.bonusesTotal, leaves:fz.leavesTotal, advances:fz.advancesTotal, loans:Number(fz.loanTotal) || 0, report:Number(fz.reportIn) || 0, carry:Number(fz.reportOut) || 0, net:fz.net }
                     : { hours:p.totalHours, transport:p.transportTotal, bonuses:p.bonusesTotal, leaves:p.leavesTotal, advances:p.advancesTotal, loans:p.loanTotal, report:p.reportIn, carry:p.reportOut, net:p.net };
      const days = {}, get = (d)=>(days[d] = days[d] || { sess:[], manual:[], prime:0, off:0, avance:0, pret:0 });
      sessions.filter(s=>s.code === code).forEach(s=>get(pt_day(s.date)).sess.push(s));
      pt_entries.filter(e=>e.kind === 'manual' && e.code === code && pt_inRange(e.date)).forEach(m=>get(m.date).manual.push(m));
      p.bonuses.forEach(x=>{ get(x.date).prime += x.amount; }); p.leaves.forEach(x=>{ get(x.date).off += x.amount; }); p.advances.forEach(x=>{ get(x.date).avance += x.amount; }); p.loans.forEach(x=>{ get(x.date).pret += x.amount; });
      pt_autoDays(code).forEach(d=>{ get(d).auto = true; }); (p.absences || []).forEach(a=>{ get(a.date).absent = true; });
      if(!Object.keys(days).length && !tot.net && !tot.carry) return;
      emps.push({ code, name:pt_e(pt_name(code)), rate:p.rate, mode:p.mode, tr:p.transport, days, tot });
    });
    const G = { hours:0, transport:0, bonuses:0, leaves:0, advances:0, loans:0, report:0, carry:0, net:0 };
    let body = '';
    emps.forEach(e=>{
      const price = pt_fmtMoney(e.rate) + (e.mode === 'daily' ? '/j' : '/h');
      Object.keys(e.days).sort().forEach(d=>{
        const x = e.days[d];
        const lines = x.sess.map(s=>({ a:pt_hhmm(s.start), b:pt_hhmm(s.end) + (pt_day(s.end) !== pt_day(s.start) ? ' (+1)' : ''), h:s.hours }))
          .concat(x.manual.map(m=>({ a:'Manuel', b:'Manuel', h:Number(m.hours) || 0 })));
        if(!lines.length) lines.push(x.auto ? { a:'Présent', b:'', h:0 } : x.absent ? { a:'Absent', b:'', h:0 } : { a:'', b:'', h:0 });
        lines.forEach((l, i)=>{
          const first = i === 0, worked = x.sess.length + x.manual.length > 0 || !!x.auto;
          body += '<tr>' + PT_TD(dayLabel(d)) + PT_TD(e.name) + PT_TD(l.a) + PT_TD(l.b) + PT_TD(l.h ? pt_fmtH(l.h) : '', true) + PT_TD(first ? price : '', true)
            + PT_TD(first && worked && e.tr.enabled ? pt_fmtMoney(e.tr.amount) : '', true) + PT_TD(first ? money(x.prime) : '', true) + PT_TD(first ? money(x.off) : '', true)
            + PT_TD(first && x.avance ? '−' + pt_fmtMoney(x.avance) : '', true) + PT_TD(first && x.pret ? '−' + pt_fmtMoney(x.pret) : '', true) + '<td></td><td></td></tr>';
        });
      });
      const t = e.tot;
      body += '<tr bgcolor="#e8efe8">' + PT_TD('TOTAL', false, true) + PT_TD(e.name, false, true) + '<td></td><td></td>' + PT_TD(pt_fmtH(t.hours), true, true) + PT_TD(price, true, true)
        + PT_TD(money(t.transport), true, true) + PT_TD(money(t.bonuses), true, true) + PT_TD(money(t.leaves), true, true) + PT_TD(t.advances ? '−' + pt_fmtMoney(t.advances) : '', true, true) + PT_TD(t.loans ? '−' + pt_fmtMoney(t.loans) : '', true, true) + PT_TD(t.report ? (t.report < 0 ? '−' : '+') + pt_fmtMoney(Math.abs(t.report)) : '', true, true) + PT_TD(pt_fmtMoney(t.net), true, true) + '</tr>';
      Object.keys(G).forEach(k=>{ G[k] += Number(t[k]) || 0; });
    });
    if(!emps.length) body = '<tr><td colspan="13">Aucune activité sur cette période.</td></tr>';
    else body += '<tr bgcolor="#cfe0cf">' + PT_TD('TOTAL GÉNÉRAL', false, true) + '<td></td><td></td><td></td>' + PT_TD(pt_fmtH(G.hours), true, true) + '<td></td>'
      + PT_TD(money(G.transport), true, true) + PT_TD(money(G.bonuses), true, true) + PT_TD(money(G.leaves), true, true) + PT_TD(G.advances ? '−' + pt_fmtMoney(G.advances) : '', true, true) + PT_TD(G.loans ? '−' + pt_fmtMoney(G.loans) : '', true, true) + PT_TD(G.report ? (G.report < 0 ? '−' : '+') + pt_fmtMoney(Math.abs(G.report)) : '', true, true) + PT_TD(pt_fmtMoney(G.net), true, true) + '</tr>';
    const carryNeg = emps.filter(e=>e.tot.carry < -0.004).map(e=>e.name + ' : −' + pt_fmtMoney(-e.tot.carry)), carryPos = emps.filter(e=>e.tot.carry > 0.004).map(e=>e.name + ' : +' + pt_fmtMoney(e.tot.carry));
    const carryHtml = (carryNeg.length ? '<p style="color:#b3261e;font-size:12px;"><b>Solde négatif reporté sur la période suivante</b> (à récupérer) — ' + carryNeg.join(' · ') + '</p>' : '') + (carryPos.length ? '<p style="color:#1b6e3c;font-size:12px;"><b>Reste dû aux employés, reporté sur la période suivante</b> — ' + carryPos.join(' · ') + '</p>' : '');
    const soldes = emps.map(e=>{ const k = pt_conge(e.code, to); const loans = Math.max(0, pt_loanBalance(e.code, to).due); return { name:e.name, k, loans }; }).filter(x=>x.k.total || x.k.taken || x.loans);
    const soldesHtml = soldes.length ? '<p style="margin-bottom:4px;"><b>Soldes au ' + fmtDateShort(to) + '</b></p><table border="1" cellpadding="5" cellspacing="0" style="border-collapse:collapse;font-size:12px;border-color:#bbb;"><tr bgcolor="#2d4a35" style="color:#fff;"><th align="left">Employé</th><th>Congé de la période</th><th>Congé versé</th><th>Reste à verser</th><th>Prêt : reste dû</th></tr>'
      + soldes.map(x=>'<tr>' + PT_TD(x.name) + PT_TD(pt_fmtMoney(x.k.total), true) + PT_TD(pt_fmtMoney(x.k.taken), true) + PT_TD((x.k.left < 0 ? '−' : '') + pt_fmtMoney(Math.abs(x.k.left)), true) + PT_TD(x.loans ? pt_fmtMoney(x.loans) : '', true) + '</tr>').join('') + '</table>' : '';
    const html = '<div style="font-family:Arial,sans-serif;font-size:13px;color:#222;">'
      + '<p>Récapitulatif ' + pt_e(pt_rangeLabel(from, to)) + (closure && closure.createdAt ? ' — clôturé le ' + fmtDateShort(String(closure.createdAt).slice(0,10)) : (only !== undefined ? ' — situation au ' + fmtDateShort(todayISO()) + ', période non clôturée (chiffres du moment)' : '')) + '.</p>'
      + '<table border="1" cellpadding="5" cellspacing="0" style="border-collapse:collapse;font-size:12px;border-color:#bbb;"><tr bgcolor="#2d4a35" style="color:#fff;"><th align="left">Date</th><th align="left">Employé</th><th>Entrée</th><th>Sortie</th><th>Heures (hh:mm)</th><th>Prix unitaire</th><th>Transport</th><th>Prime</th><th>Jour off</th><th>Avance</th><th>Prêt</th><th>Report</th><th>Total</th></tr>'
      + body + '</table>' + carryHtml + '<p style="color:#666;font-size:11px;">Total = base + transport + primes + jours off (congé) − avances − prêt − report précédent.</p>' + soldesHtml + '</div>';
    return { html, totals:G, count:emps.length };
  });
}
async function pt_mailClosureSend(c, id){
  const r = pt_recapHtml(c.from, c.to, c);
  if(r.html.length > 48000) throw new Error('Le récapitulatif est trop volumineux pour un seul envoi (' + Math.round(r.html.length / 1000) + ' Ko, limite EmailJS gratuite : 50 Ko). Envoie une période plus courte.');
  const wk = pt_weekRange(c.from), isWeek = c.kind === 'week' || (wk.from === c.from && wk.to === c.to);
  const label = (isWeek ? 'Semaine ' + pt_isoWeek(c.from) + ' · ' : '') + pt_dm(new Date(c.from + 'T12:00:00')) + ' → ' + fmtDateShort(c.to);
  await pt_mailSend({ semaine:label, tableau_html:r.html });
  if(id) pt_cloturesCol.doc(id).set({ mailedAt:new Date().toISOString() }, { merge:true }).catch(()=>{});
  pt_toast('Récapitulatif envoyé par mail.');
}
async function pt_mailEmployee(){
  if(pt_sel === null || pt_selAll) return;
  const code = pt_sel, from = pt_filter.from, to = pt_filter.to;
  if(!from || !to){ alert('Renseigne les dates Du / Au (en haut) : la situation est envoyée pour la période affichée.'); return; }
  try{
    const cl = pt_closureFor(from, to, code), r = pt_recapHtml(from, to, cl || null, code);
    if(r.html.length > 48000) throw new Error('Le récapitulatif est trop volumineux pour un seul envoi (' + Math.round(r.html.length / 1000) + ' Ko, limite EmailJS gratuite : 50 Ko). Choisis une période plus courte.');
    await pt_mailSend({ semaine:'Situation de ' + pt_name(code) + ' · ' + pt_dm(new Date(from + 'T12:00:00')) + ' → ' + fmtDateShort(to), tableau_html:r.html });
    pt_toast('Situation de ' + pt_name(code) + ' envoyée par mail.');
  }catch(e){ console.error(e); alert('Envoi impossible : ' + (e.message || e)); }
}
async function pt_mailClosure(id){
  const c = pt_clotures.find(x=>x.id === id); if(!c) return;
  try{ await pt_mailClosureSend(c, id); }catch(e){ console.error(e); alert('Envoi impossible : ' + (e.message || e)); }
}
async function pt_mailTest(){
  try{ await pt_mailSend({ semaine:'TEST', tableau_html:'<p style="font-family:Arial,sans-serif;">Ceci est un mail de test envoyé par l’application Allo Sushi. Si tu le lis, l’envoi des récapitulatifs fonctionne ✅</p>' }); pt_toast('Mail de test envoyé — vérifie ta boîte de réception.'); }
  catch(e){ console.error(e); alert('Envoi impossible : ' + (e.message || e)); }
}
function pt_mailCfgCard(){
  const c = pt_mailCfg();
  return `<div class="ticket"><div class="section-label">Récapitulatif par mail (EmailJS) ${c.publicKey ? '<span class="pt-badge pt-b-prime">configuré</span>' : '<span class="pt-badge pt-b-off">clé publique manquante</span>'}</div>
    <div class="pt-muted">Quand tu clôtures une semaine ou une période (16 jours maximum), un tableau (date, employé, entrée, sortie, prix unitaire, transport, primes, jours off, avances, total) est envoyé par mail à l’adresse indiquée dans le modèle EmailJS. Tu peux aussi renvoyer le récapitulatif de n’importe quelle clôture depuis la liste ci-dessous.</div>
    <div class="grid grid-2" style="margin-top:10px;">
      <div class="field"><label>Service ID</label><input type="text" value="${pt_e(c.serviceId)}" onchange="pt_mailSet('serviceId', this.value)"></div>
      <div class="field"><label>Template ID</label><input type="text" value="${pt_e(c.templateId)}" onchange="pt_mailSet('templateId', this.value)"></div>
    </div>
    <div class="field" style="margin-top:8px;"><label>Public Key</label><input type="text" value="${pt_e(c.publicKey)}" placeholder="Colle ici la clé publique EmailJS" onchange="pt_mailSet('publicKey', this.value)"></div>
    <div class="perm-row" style="margin-top:8px;"><span>Envoyer automatiquement quand je clôture une semaine ou une période</span><label class="switch"><input type="checkbox" ${c.auto ? 'checked' : ''} onchange="pt_mailSet('auto', this.checked)"><span class="slider"></span></label></div>
    <div class="pt-row" style="margin-top:10px;"><button class="btn small b-neutral t-mail" onclick="pt_mailTest()">Envoyer un mail de test</button></div>
  </div>`;
}
function pt_closePeriod(){ return pt_closeRange(pt_filter.from, pt_filter.to, 'period'); }
function pt_reopenPeriod(code){ const c = pt_currentClosure(code); if(c) return pt_reopenRange(c.id); }
function pt_closeEmployee(){
  if(pt_sel === null) return;
  const wk = pt_filter.from ? pt_weekRange(pt_filter.from) : null;
  return pt_closeRange(pt_filter.from, pt_filter.to, (wk && wk.from === pt_filter.from && wk.to === pt_filter.to) ? 'week' : 'period', pt_sel);
}
async function pt_togglePaid(code, checked){
  const c = pt_currentClosure(); if(!c) return;
  try{ await pt_cloturesCol.doc(c.id).set({ rows:{ [code]:{ paid:!!checked } } }, { merge:true }); }
  catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
function pt_closureBar(sessions){
  const c = pt_currentClosure();
  if(!pt_filter.from || !pt_filter.to) return `<div class="pt-muted" style="margin-bottom:10px;">Renseigne les dates Du / Au (en haut) pour pouvoir clôturer une période de paie.</div>`;
  if(!c) return `<div class="pt-row" style="margin-bottom:10px;"><button class="btn small t-close" onclick="pt_closePeriod()">Clôturer cette période</button><span class="pt-muted">Fige la paie de chaque employé du ${fmtDateShort(pt_filter.from)} au ${fmtDateShort(pt_filter.to)}.</span></div>`;
  const rows = Object.keys(c.rows || {}).map(k=>c.rows[k]);
  const nPaid = rows.filter(r=>r.paid).length;
  const stale = pt_closureStale(sessions);
  return `<div class="pt-row" style="margin-bottom:10px;"><span class="pt-badge pt-b-prime">Clôturée</span><span class="pt-muted">le ${fmtDateShort(String(c.createdAt || '').slice(0,10))} · payé : ${nPaid} / ${rows.length}</span><button class="btn ghost small b-reopen t-reopen" onclick="pt_reopenPeriod()">Rouvrir</button></div>
    ${stale ? `<div class="alert-banner" style="margin-bottom:10px;"><b>Les données ont changé depuis la clôture</b>Un pointage, une prime ou une avance de cette période a été modifié après coup. Les chiffres ci-dessous sont ceux figés à la clôture ; rouvre la période pour recalculer.</div>` : ''}`;
}
function pt_paieTotals(codes, sessions){
  const qs = codes.map(x=>pt_displayPayroll(x, sessions));
  const S = (k)=>qs.reduce((s,q)=>s + (Number(q[k]) || 0), 0);
  return { hours:S('totalHours'), base:S('baseWage'), transport:S('transportTotal'), bonuses:S('bonusesTotal'), sub:S('subTotal'), leaves:S('leavesTotal'), advances:S('advancesTotal'), loans:S('loanTotal'), report:S('reportIn'), carry:S('reportOut'), net:S('net') };
}
const pt_negHtml = (n)=>n < 0 ? '<span style="color:var(--rust);">−' + pt_fmtMoney(-n) + '</span>' : '';
const pt_carryHtml = (n)=>n < 0 ? '<div style="color:var(--rust);font-size:10.5px;font-weight:400;">report −' + pt_fmtMoney(-n) + '</div>' : '';
/* ---------- prêts ---------- */
async function pt_loanAdd(code){
  code = Number(code);
  const g = (id)=>document.getElementById(id), date = g('pt-ln-date').value || todayISO(), raw = g('pt-ln-amt').value.trim(), note = g('pt-ln-note').value.trim();
  if(!raw){ alert('Indique le montant du prêt.'); return; }
  const amt = pt_num(raw); if(!(amt > 0)){ alert('Le montant doit être positif.'); return; }
  g('pt-ln-amt').value = ''; g('pt-ln-note').value = '';
  try{ await pt_addEntryDoc({ kind:'pret', code, date, amount:amt, note }); pt_toast('Prêt enregistré.'); }
  catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
function pt_closuresCovering(day, code){
  return pt_clotures.filter(c=>day >= c.from && day <= c.to && (pt_isGlobalCl(c) || String(c.code) === String(code)));
}
async function pt_repayAdd(code){
  code = Number(code);
  const g = (id)=>document.getElementById(id), date = g('pt-rb-date').value || todayISO(), raw = g('pt-rb-amt').value.trim(), note = g('pt-rb-note').value.trim();
  const mode = g('pt-rb-mode').value === 'direct' ? 'direct' : 'salaire';
  if(!raw){ alert('Indique le montant remboursé.'); return; }
  const amt = pt_num(raw); if(!(amt > 0)){ alert('Le montant doit être positif.'); return; }
  if(mode === 'salaire' && pt_dayClosed(date, code)){
    const cls = pt_closuresCovering(date, code), glob = cls.some(pt_isGlobalCl);
    const msg = 'Cette semaine est clôturée pour ' + pt_name(code) + ' (' + cls.map(c=>pt_rangeLabel(c.from, c.to)).join(' ; ') + ').\n'
      + 'Pour déduire ce remboursement de son salaire, il faut la rouvrir (les cases « Payé » de la clôture seront perdues, la paie sera recalculée en direct).'
      + (glob ? '\n\n⚠ Une de ces clôtures concerne TOUS les employés : la rouvrir la rouvre pour tout le monde.' : '')
      + '\n\nRouvrir maintenant et enregistrer le remboursement ?';
    if(!confirm(msg)) return;
    try{ for(const c of cls) await sup_del(pt_cloturesCol.doc(c.id)); }
    catch(e){ console.error(e); alert('Erreur à la réouverture : ' + (e.message || e)); return; }
  }
  g('pt-rb-amt').value = ''; g('pt-rb-note').value = '';
  try{ await pt_addEntryDoc({ kind:'pretrembt', code, date, amount:amt, note, mode }); pt_toast('Remboursement enregistré.'); }
  catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
async function pt_loanDel(id){
  if(!confirm('Supprimer ce prêt ?')) return;
  try{ await sup_del(pt_entriesCol.doc(id)); pt_toast('Prêt supprimé.'); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
async function pt_repayDel(id){
  const r = pt_entries.find(x=>x.id === id); if(!r) return;
  if(r.mode !== 'direct' && pt_guardDay(r.date, 'Cette suppression', r.code)) return;
  if(!confirm('Supprimer ce remboursement de ' + pt_fmtMoney(r.amount) + ' ?')) return;
  try{ await sup_del(pt_entriesCol.doc(id)); pt_toast('Remboursement supprimé.'); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
function pt_pretsHtml(code){
  const b = pt_loanBalance(code), card = (cls, l, n)=>`<div class="pt-card ${cls}"><div class="l">${l}</div><div class="n">${n}</div></div>`;
  const loans = pt_loansOf(code).sort((a,b2)=>String(b2.date || '').localeCompare(String(a.date || '')));
  const reps = pt_repaysOf(code).sort((a,b2)=>String(b2.date || '').localeCompare(String(a.date || '')));
  const lrows = loans.map(l=>`<tr><td>${fmtDateShort(l.date)}</td><td>${pt_e(l.note || '')}</td><td>${pt_fmtMoney(l.amount)}</td><td><button class="btn ghost small t-del" onclick="pt_loanDel('${l.id}')">Supprimer</button></td></tr>`).join('');
  const rrows = reps.map(r=>{ const lock = r.mode !== 'direct' && pt_dayClosed(r.date, code);
    return `<tr><td>${fmtDateShort(r.date)}${lock ? ' 🔒' : ''}</td><td>${pt_e(r.note || '')}</td><td>${r.mode === 'direct' ? 'Direct' : 'Salaire'}</td><td>${pt_fmtMoney(r.amount)}</td><td><button class="btn ghost small t-del" onclick="pt_repayDel('${r.id}')">Supprimer</button></td></tr>`; }).join('');
  const state = b.lent > 0 || b.repaid > 0 ? (b.due <= 0.004 ? '<span class="pt-badge pt-b-prime">Tout remboursé</span>' : '') : '';
  return `<div class="pt-muted">Plusieurs prêts possibles. Les remboursements se cumulent sur un seul solde. « Sur salaire » : déduit de la paie de la semaine qui contient la date ; « Versement direct » : sans effet sur la paie.</div>
    <div class="pt-cards" style="margin-top:10px;">${card('c-days', 'Total emprunté', pt_fmtMoney(b.lent))}${card('c-transport', 'Total remboursé', pt_fmtMoney(b.repaid))}${card(b.due > 0.004 ? 'c-loan' : 'c-transport', 'Reste dû', b.due > 0.004 ? pt_fmtMoney(b.due) : (b.due < -0.004 ? pt_money2(b.due) : '0'))}</div>
    <div class="pt-muted">Remboursé : ${pt_fmtMoney(b.sal)} sur salaire · ${pt_fmtMoney(b.dir)} en versement direct ${state}</div>
    <h2 class="section" style="margin-top:16px;">Prêts accordés</h2>
    <div class="pt-row"><input type="date" id="pt-ln-date" class="pt-draft pt-auto" value="${todayISO()}"><input type="text" inputmode="decimal" id="pt-ln-amt" class="pt-draft pt-w90" placeholder="Montant (DA)"><input type="text" id="pt-ln-note" class="pt-draft pt-grow" placeholder="Motif"><button class="btn small b-add t-add" onclick="pt_loanAdd(${code})">Ajouter le prêt</button></div>
    <div class="pt-scroll" style="margin-top:8px;"><table class="pt-table"><thead><tr><th>Date d’emprunt</th><th>Motif</th><th>Montant</th><th></th></tr></thead><tbody>${lrows || '<tr><td colspan="4" class="pt-muted">Aucun prêt.</td></tr>'}</tbody></table></div>
    <h2 class="section" style="margin-top:16px;">Remboursements</h2>
    <div class="pt-row"><input type="date" id="pt-rb-date" class="pt-draft pt-auto" value="${todayISO()}"><input type="text" inputmode="decimal" id="pt-rb-amt" class="pt-draft pt-w90" placeholder="Montant (DA)"><select id="pt-rb-mode" class="pt-draft pt-auto"><option value="salaire">Sur salaire</option><option value="direct">Versement direct</option></select><input type="text" id="pt-rb-note" class="pt-draft pt-grow" placeholder="Motif"><button class="btn small b-add t-add" onclick="pt_repayAdd(${code})">Ajouter le remboursement</button></div>
    <div class="pt-scroll" style="margin-top:8px;"><table class="pt-table"><thead><tr><th>Date</th><th>Motif</th><th>Mode</th><th>Montant</th><th></th></tr></thead><tbody>${rrows || '<tr><td colspan="5" class="pt-muted">Aucun remboursement.</td></tr>'}</tbody></table></div>`;
}
function pt_pretsAllHtml(codes){
  let L = 0, R = 0, D = 0;
  const rows = codes.map(c=>{ const b = pt_loanBalance(c); if(!b.lent && !b.repaid) return ''; L += b.lent; R += b.repaid; D += b.due;
    return `<tr><td>${pt_e(pt_label(c))}</td><td>${pt_fmtMoney(b.lent)}</td><td>${pt_fmtMoney(b.repaid)}</td><td>${b.due <= 0.004 && b.due >= -0.004 ? 'Tout remboursé' : pt_money2(b.due)}</td></tr>`; }).join('');
  return `<div class="pt-scroll"><table class="pt-table"><thead><tr><th>Employé</th><th>Total prêté</th><th>Total remboursé</th><th>Reste dû</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="pt-muted">Aucun prêt.</td></tr>'}${rows ? `<tr class="pt-total"><td>TOTAL</td><td>${pt_fmtMoney(L)}</td><td>${pt_fmtMoney(R)}</td><td>${pt_money2(D)}</td></tr>` : ''}</tbody></table></div>`;
}
/* ---------- congé : 1/12 du salaire de base ---------- */
const pt_money2 = (n)=>(n < -0.004 ? '<span style="color:var(--rust);">−' + pt_fmtMoney(-n) + '</span>' : pt_fmtMoney(n));
async function pt_congeSaveOpen(code){
  const el = document.getElementById('pt-co-open'); if(!el) return;
  try{ await pt_entriesCol.doc('congeopen_' + code).set({ kind:'congeopen', code, amount:pt_num(el.value), savedAt:new Date().toISOString() }, { merge:true }); pt_toast('Solde initial de congé enregistré.'); }
  catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
async function pt_congePayAdd(code){
  const g = (i)=>document.getElementById(i), d = g('pt-cp-date').value || todayISO(), raw = g('pt-cp-amt').value.trim();
  if(!raw){ alert('Indique le montant versé.'); return; }
  const amt = pt_num(raw); if(!(amt > 0)){ alert('Le montant doit être positif.'); return; }
  const note = g('pt-cp-note').value.trim(); g('pt-cp-amt').value = ''; g('pt-cp-note').value = '';
  try{ await pt_addEntryDoc({ kind:'congepaid', code, date:d, amount:amt, note }); pt_toast('Versement de congé enregistré.'); }
  catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
async function pt_congePayDel(id){
  if(!confirm('Supprimer ce versement de congé ?')) return;
  try{ await sup_del(pt_entriesCol.doc(id)); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
function pt_congeEmpHtml(code){
  const k = pt_conge(code), list = pt_congePaidList(code);
  const card = (cls, l, n)=>`<div class="pt-card ${cls}"><div class="l">${l}</div><div class="n">${n}</div></div>`;
  const mode = pt_mode(code) === 'daily';
  const fo = pt_congeForfait(code);
  const rows = list.map(e=>`<tr><td>${fmtDateShort(e.date)}</td><td>${pt_e(e.note || '')}</td><td>${pt_fmtMoney(e.amount)}</td><td><button class="btn ghost small t-del" onclick="pt_congePayDel('${e.id}')">Supprimer</button></td></tr>`).join('');
  return `<div class="pt-muted">Période de calcul : du <b>${fmtDateShort(k.from)}</b> au <b>${fmtDateShort(k.to)}</b> (aujourd’hui). Congé = 1/12 × ${mode ? 'jours travaillés × taux journalier' : 'heures travaillées × taux'}, arrondi vers le haut au multiple de 10 DA. Le Jour Off n’est pas compté.</div>
    <div class="pt-row" style="margin-top:10px;"><div class="field"><label>Solde initial de congé (DA)</label><input type="text" inputmode="decimal" id="pt-co-open" class="pt-w90" value="${pt_e(k.open || '')}" placeholder="0"></div><button class="btn small t-save" onclick="pt_congeSaveOpen(${code})">Enregistrer</button></div>
    <div class="pt-muted" style="margin:4px 0 8px;">À saisir une fois (tu peux le modifier). Mets un montant négatif si l’employé te doit déjà du congé.</div>
    <div class="pt-cards">${card('c-hours', 'Solde initial', pt_money2(k.open))}${(()=>{ const small = k.amtJours < k.amtTwelfth ? 'jours' : 'twelfth', eff = k.mode === 'min' ? small : k.mode, pick = (m, l, amt)=>`<div class="pt-card c-base" style="cursor:pointer;${eff === m && k.fixed === null ? 'outline:3px solid var(--moss);outline-offset:-2px;' : 'opacity:.75;'}" onclick="pt_congeSaveMode(${code}, '${m}')"><div class="l">${l}</div><div class="n">${pt_fmtMoney(amt)}</div><div class="pa-dt" style="font-size:11px;">${eff === m && k.fixed === null ? '✓ retenu' + (k.mode === 'min' ? ' (le plus petit)' : '') : 'cliquer pour choisir'}</div></div>`; return pick('twelfth', 'Congé calculé (1/12, arrondi)', k.amtTwelfth) + pick('jours', 'Congé calculé (2,5 j / 30 j)', k.amtJours); })()}${card('c-days', 'Congé de toute la période', pt_money2(k.total))}${card('c-bonus', 'Congé versé', pt_fmtMoney(k.taken))}${card(k.left < 0 ? 'c-adv' : 'c-transport', 'Reste à verser', pt_money2(k.left))}</div>
    ${k.mode !== 'min' && k.fixed === null ? `<div class="actions-row" style="margin:4px 0;"><button class="btn ghost small" onclick="pt_congeSaveMode(${code}, 'min')">↺ Revenir au choix automatique (le plus petit)</button></div>` : ''}
    <div class="pt-muted"><b>Mode 1/12</b> : salaire de base perçu ${pt_fmtMoney(k.base)} ÷ 12 = ${(k.base / 12).toLocaleString('fr-FR', { maximumFractionDigits:2 })} DA → arrondi <b>${pt_fmtMoney(k.amtTwelfth)}</b>.<br><b>Mode jours</b> : ${k.workedDays} jour(s) travaillé(s) depuis le ${fmtDateShort(k.from)} ÷ 30 × 2,5 = ${(k.days).toLocaleString('fr-FR', { maximumFractionDigits:2 })} jours × ${pt_fmtMoney(k.jourVal)} (jour = taux horaire × 8 h) = <b>${pt_fmtMoney(k.amtJours)}</b>.<br>${k.fixed !== null ? 'Montant connu saisi dans « Démission » : <b>' + pt_fmtMoney(k.fixed) + '</b> (remplace le calcul).' : 'Retenu : <b>' + pt_fmtMoney(k.computed) + '</b>' + (k.mode === 'min' ? ' (le plus petit des deux ; c’est ce montant que l’employé voit)' : '') + '.'} Total = solde initial + congé calculé.</div>
    <h2 class="section" style="margin-top:16px;">Congés versés</h2>
    <div class="pt-row"><input type="date" id="pt-cp-date" class="pt-draft pt-auto" value="${todayISO()}"><input type="text" inputmode="decimal" id="pt-cp-amt" class="pt-draft pt-w90" placeholder="Montant (DA)"><input type="text" id="pt-cp-note" class="pt-draft pt-grow" placeholder="Motif"><button class="btn small b-add t-add" onclick="pt_congePayAdd(${code})">Ajouter</button></div>
    <div class="pt-scroll" style="margin-top:8px;"><table class="pt-table"><thead><tr><th>Date</th><th>Motif</th><th>Montant</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="pt-muted">Aucun congé versé.</td></tr>'}${list.length ? `<tr class="pt-total"><td colspan="2">Total versé</td><td>${pt_fmtMoney(k.taken)}</td><td></td></tr>` : ''}</tbody></table></div>`;
}
function pt_congesHtml(codes){
  const ks = codes.map(c=>({ c, k:pt_conge(c) })), T = ks.reduce((t,x)=>({ open:t.open + x.k.open, computed:t.computed + x.k.computed, total:t.total + x.k.total, taken:t.taken + x.k.taken, left:t.left + x.k.left }), { open:0, computed:0, total:0, taken:0, left:0 });
  return `<div class="pt-muted">Congé depuis le ${fmtDateShort(PT_CONGE_START)} jusqu’à aujourd’hui. Choisis un employé pour saisir son solde initial et ses versements.</div>
    <div class="pt-scroll" style="margin-top:8px;"><table class="pt-table"><thead><tr><th>Employé</th><th>Solde initial</th><th>Congé calculé</th><th>Congé de la période</th><th>Congé versé</th><th>Reste à verser</th></tr></thead><tbody>${
      ks.map(x=>`<tr><td>${pt_e(pt_label(x.c))}</td><td>${pt_money2(x.k.open)}</td><td>${pt_fmtMoney(x.k.computed)}</td><td>${pt_money2(x.k.total)}</td><td>${pt_fmtMoney(x.k.taken)}</td><td><b>${pt_money2(x.k.left)}</b></td></tr>`).join('')}
      <tr class="pt-total"><td>TOTAL</td><td>${pt_money2(T.open)}</td><td>${pt_fmtMoney(T.computed)}</td><td>${pt_money2(T.total)}</td><td>${pt_fmtMoney(T.taken)}</td><td>${pt_money2(T.left)}</td></tr></tbody></table></div>`;
}
async function pt_validate(){
  if(pt_sel === null) return;
  if(!pt_filter.from || !pt_filter.to){ alert('Renseigne les dates Du / Au (en haut) : la validation porte sur la période affichée.'); return; }
  if(pt_currentClosure(pt_sel)){ alert('Cette période est clôturée pour cet employé. Modifie le versé dans Clôtures › Versements, ou rouvre la période.'); return; }
  const el = document.getElementById('pt-vs-amt'); if(!el) return;
  const sessions = pt_periodSessions(), q = pt_payroll(pt_sel, sessions), paid = Math.max(0, pt_num(el.value));
  const out = pt_reportOf(q.solde, paid);
  const id = 'val_' + pt_sel + '_' + pt_filter.from + '_' + pt_filter.to;
  try{ await pt_entriesCol.doc(id).set({ kind:'valid', code:pt_sel, from:pt_filter.from, to:pt_filter.to, solde:Math.round(q.solde * 100) / 100, paidAmt:paid, reportOut:out, validatedAt:new Date().toISOString(), validatedBy:(typeof currentUser !== 'undefined' ? currentUser : '') }); pt_toast('Validé : ' + pt_name(pt_sel) + '.'); }
  catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
async function pt_unvalidate(){
  const v = pt_validationFor(pt_sel, pt_filter.from, pt_filter.to); if(!v) return;
  if(pt_currentClosure(pt_sel)){ alert('Cette période est clôturée pour cet employé : rouvre-la d’abord.'); return; }
  try{ await sup_del(pt_entriesCol.doc(v.id)); pt_toast('Validation annulée.'); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
function pt_vsPreview(solde){
  const el = document.getElementById('pt-vs-amt'), out = document.getElementById('pt-vs-rep'); if(!el || !out) return;
  const paid = Math.max(0, pt_num(el.value)), r = pt_reportOf(solde, paid);
  out.innerHTML = r > 0.004 ? '<span style="color:var(--moss);">Reste dû reporté sur la semaine suivante : +' + pt_fmtMoney(r) + '</span>' : r < -0.004 ? '<span style="color:var(--rust);">Solde négatif reporté sur la semaine suivante : −' + pt_fmtMoney(-r) + '</span>' : 'Rien à reporter.';
}
function pt_versementHtml(p, sessions){
  const cl = pt_currentClosure(pt_sel), v = p.validated, solde = p.solde;
  const paid = v ? Number(v.paidAmt) || 0 : pt_netOf(solde), dep = pt_departOf(pt_sel), r = (dep && v && v.reportOut !== undefined && String(v.validatedBy || '') !== '' && dep.soldeOk) ? Number(v.reportOut) || 0 : pt_reportOf(solde, paid);
  const rep = (dep && dep.soldeOk && Math.abs(r) < 0.004) ? '<span style="color:var(--moss);">Employé sorti : solde de tout compte réglé, rien à reporter.</span>' : r > 0.004 ? '<span style="color:var(--moss);">Reste dû reporté sur la semaine suivante : +' + pt_fmtMoney(r) + '</span>' : r < -0.004 ? '<span style="color:var(--rust);">Solde négatif reporté sur la semaine suivante : −' + pt_fmtMoney(-r) + '</span>' : 'Rien à reporter.';
  const stale = v && !cl && Math.abs(pt_roundSolde(v.solde) - solde) > 0.5;
  const status = cl ? '<span class="pt-badge pt-b-off">🔒 Période clôturée</span>' : v ? '<span class="pt-badge pt-b-prime">✓ Validé le ' + fmtDateShort(String(v.validatedAt || '').slice(0,10)) + '</span>' : '<span class="pt-muted">Non validé</span>';
  return `<h2 class="section" style="margin-top:20px;">Versement de la période</h2>
    <div class="pt-muted" style="margin-bottom:8px;">${status}${stale ? ' · <span style="color:var(--rust);">⚠️ les chiffres ont changé depuis la validation (solde validé : ' + pt_fmtMoney(v.solde) + ') — valide à nouveau</span>' : ''}</div>
    <div class="pt-row"><div class="field"><label>Solde de la période</label><div style="font-family:'IBM Plex Mono',monospace;font-weight:700;padding:8px 0;">${pt_money2(solde)}</div></div>
      <div class="field"><label>Montant versé (DA)</label><input type="text" inputmode="decimal" id="pt-vs-amt" class="pt-draft pt-w90" value="${pt_e(Math.round(paid * 100) / 100)}" ${cl ? 'disabled' : ''} oninput="pt_vsPreview(${solde})"></div></div>
    <div class="pt-muted" id="pt-vs-rep" style="margin:8px 0;">${rep}</div>
    <div class="pt-muted" style="margin-bottom:8px;">Solde négatif : il est reporté tel quel. Solde positif : la différence entre le solde et le versé est reportée sur la semaine suivante. « Clôturer cet employé » fige sa paie et verrouille ses jours, sans toucher aux autres employés.</div>
    <div class="actions-row">
      ${cl ? `<button class="btn ghost small b-reopen t-reopen" onclick="pt_reopenPeriod(${pt_sel})">Rouvrir la période</button>` : `<button class="btn small b-valid t-valid" onclick="pt_validate()">${v ? 'Valider à nouveau' : 'Valider'}</button>${v ? `<button class="btn ghost small b-neutral t-cancel" onclick="pt_unvalidate()">Annuler la validation</button>` : ''}<button class="btn small t-close" onclick="pt_closeEmployee()">Clôturer cet employé</button>`}
      <button class="btn ghost small t-mail" onclick="pt_mailEmployee()">✉️ Envoyer sa situation par mail</button>
    </div>`;
}
function pt_paieSection(c, sessions, codes){
  const p = pt_displayPayroll(c, sessions);
  const live = p.frozen ? pt_payroll(c, sessions) : null;
  const lockLine = p.frozen ? `<div class="pt-muted" style="margin-bottom:8px;">🔒 Période clôturée — chiffres figés · versé : ${pt_fmtMoney(p.paidAmt)} · ${p.paid ? 'Payé ✓' : 'À payer'}${Math.round(live.net) !== Math.round(p.net) ? ` · <span style="color:var(--rust);">⚠️ données modifiées depuis (net actuel : ${pt_fmtMoney(live.net)})</span>` : ''}</div>` : '';
  const rows = pt_histRows(p);
  const hist = rows.length ? rows.map(r=>`<tr>
      <td>${fmtDateShort(r.date)}</td>
      <td><span class="pt-badge ${r.cls}">${r.av ? 'Avance caisse' : r.cat}</span></td>
      <td>${pt_e(r.note)}</td>
      <td class="${r.sign<0?'pt-minus':'pt-plus'}">${r.sign === 0 ? '1 jour' : (r.sign<0?'−':'+') + pt_fmtMoney(r.amount)}</td>
      <td>${r.lien ? `<button class="btn ghost small" onclick="li_modifier('${r.id}')">Corriger</button> <button class="btn ghost small t-del" onclick="li_annuler('${r.id}')">Annuler</button>` : r.av ? '<span class="pt-muted" style="font-size:11px;">via Dépenses</span>' : `<button class="btn ghost small t-del" onclick="pt_delEntryConfirm('${r.id}','cette entrée')">Supprimer</button>`}</td></tr>`).join('')
    : `<tr><td colspan="5" class="pt-muted">Aucune entrée sur cette période.</td></tr>`;
  const avWarn = (!(session && session.isAdmin === false) && rows.some(r=>r.av) && Number(p.solde) < -0.004) ? `<div class="pt-muted" style="color:var(--rust);margin-bottom:6px;">⚠ Les avances dépassent le solde de la période (solde : ${pt_fmtMoney(p.solde)}). Le déficit est reporté.</div>` : '';
  const rateLine = `Taux : ${pt_fmtMoney(p.rate)}${p.mode==='daily'?' / jour':' / heure'} · ${p.transport.enabled ? 'Transport : ' + pt_fmtMoney(p.transport.amount) + ' / jour' : 'Transport désactivé'} · <a href="#" class="pt-link" onclick="pt_setTab('reglages');return false;">Modifier dans Réglages</a>`;
  const repLine = (p.reportIn || p.reportOut) ? `<div class="pt-muted" style="margin-bottom:8px;">${[p.reportIn > 0.004 ? '<span style="color:var(--moss);">Report précédent : +' + pt_fmtMoney(p.reportIn) + ' (non versé, repris dans cette paie)</span>' : p.reportIn < -0.004 ? '<span style="color:var(--rust);">Report précédent : −' + pt_fmtMoney(-p.reportIn) + ' (déduit de cette paie)</span>' : '', p.reportOut > 0.004 ? '<span style="color:var(--moss);">Reste dû reporté : +' + pt_fmtMoney(p.reportOut) + '</span>' : p.reportOut < -0.004 ? '<span style="color:var(--rust);">Solde négatif reporté : −' + pt_fmtMoney(-p.reportOut) + '</span>' : ''].filter(Boolean).join(' · ')}</div>` : '';
  return `${lockLine}${repLine}${avWarn}
    <div class="pt-muted">${rateLine}</div>${pt_isAuto(c) ? `<div class="pt-muted" style="margin-top:4px;">Présent tous les jours depuis le ${fmtDateShort(PT_AUTO_START)}, sans pointage : <b>${p.workedDays} jour${p.workedDays > 1 ? 's' : ''}</b> sur la période${(p.absences || []).length ? ' · ' + p.absences.length + ' absence' + (p.absences.length > 1 ? 's' : '') : ''}. Marque un jour d’absence ci-dessous pour qu’il ne soit ni payé ni compté pour le congé.</div>` : ''}
    <div class="pt-row" style="margin-top:10px;"><div class="field"><label>Date</label><input type="date" id="pt-f-date" class="pt-draft pt-auto" value="${todayISO()}"></div></div>
    ${pt_formRow('prime','Primes')}${pt_formRow('off','Jour Off')}${pt_formRow('avance','Avance')}${pt_isAuto(c) ? pt_absenceRow() : ''}
    <h2 class="section" style="margin-top:20px;">Historique</h2>
    <div class="pt-scroll"><table class="pt-table"><thead><tr><th>Date</th><th>Catégorie</th><th>Motif</th><th>Montant</th><th></th></tr></thead><tbody>${hist}</tbody></table></div>
    ${pt_versementHtml(p, sessions)}`;
}

/* ---------- onglet Employés (fusion Par employé + Paie, en sections repliables) ---------- */
function pt_pointagesSection(c, sessions, myAn, myOv){
  myAn = myAn || []; myOv = myOv || [];
  const openDay = (dk)=>pt_showClosed || !pt_dayClosed(dk, c);
  const mySessAll = sessions.filter(s=>s.code === c);
  const mySess = mySessAll.filter(s=>openDay(pt_day(s.date)));
  const myManualAll = pt_entries.filter(e=>e.kind === 'manual' && e.code === c && pt_inRange(e.date));
  const myManual = myManualAll.filter(m=>openDay(m.date));
  const hiddenDays = new Set([...mySessAll.filter(s=>!openDay(pt_day(s.date))).map(s=>pt_day(s.date)), ...myManualAll.filter(m=>!openDay(m.date)).map(m=>m.date)]).size;
  const lines = [
    ...mySess.map(s=>({ ts:s.start.getTime(), hours:s.hours, html:`<tr><td>${fmtDateShort(pt_day(s.date))}</td><td>${pt_fmtDT(s.start)}</td><td>${pt_fmtDT(s.end)}</td><td>${pt_fmtH(s.hours)}</td><td></td></tr>` })),
    ...myManual.map(m=>({ ts:new Date(m.date + 'T00:00:00').getTime(), hours:Number(m.hours)||0, html:`<tr class="pt-manual"><td>${fmtDateShort(m.date)}</td><td colspan="2">Session manuelle${m.note ? ' — ' + pt_e(m.note) : ''}</td><td>${pt_fmtH(m.hours)}</td><td><button class="btn ghost small t-del" onclick="pt_delEntryConfirm('${m.id}','cette session manuelle')">Supprimer</button></td></tr>` }))
  ].sort((a,b)=>a.ts - b.ts);
  const total = lines.reduce((s,x)=>s + x.hours, 0);
  const rawEvs = pt_events.filter(e=>e.code === c && pt_inRange(pt_day(new Date(e.dt))) && openDay(pt_day(new Date(e.dt)))).sort((a,b)=>new Date(b.dt) - new Date(a.dt));
  const manualRows = myManual.slice().sort((a,b)=>b.date.localeCompare(a.date));
  const hiddenNote = hiddenDays ? `<div class="pt-muted" style="margin-bottom:8px;">🔒 ${hiddenDays} jour${hiddenDays>1?'s':''} clôturé${hiddenDays>1?'s':''} masqué${hiddenDays>1?'s':''} dans cette liste (le total ci-dessous les exclut ; la paie, elle, les compte). <a href="#" class="pt-link" onclick="pt_toggleShowClosed(true);return false;">Afficher</a></div>` : '';
  const nProb = myAn.length + myOv.length, isOpen = pt_open.rawEvs !== undefined ? pt_open.rawEvs : nProb > 0;
  const sub = (key, title, inner)=>`<div style="margin-top:12px;border-top:1px solid var(--line);padding-top:8px;"><div class="row-between" style="cursor:pointer;" onclick="pt_toggleRaw(${nProb > 0})"><div style="font-weight:600;font-size:13px;">${title}</div><span class="pt-chevron">${isOpen ? '▾' : '▸'}</span></div>${isOpen ? '<div style="margin-top:8px;">' + inner + '</div>' : ''}</div>`;
  const probTitle = nProb ? ' (' + [myAn.length ? myAn.length + ' manque' + (myAn.length > 1 ? 's' : '') : '', myOv.length ? myOv.length + ' chevauchement' + (myOv.length > 1 ? 's' : '') : ''].filter(Boolean).join(', ') + ')' : ' (' + rawEvs.length + ')';
  const probBlock = nProb ? `<div class="pt-muted" style="margin-bottom:6px;font-weight:600;">À régler</div>${myAn.map((a,i)=>pt_anomRow(i)).join('')}${myOv.length ? pt_ovRows(myOv) : ''}<div class="pt-muted" style="margin:10px 0 6px;font-weight:600;">Tous les pointages de la période</div>` : '';
  const rawTable = probBlock + `<div class="pt-scroll"><table class="pt-table"><thead><tr><th>Date</th><th>Heure</th><th>Type</th><th></th></tr></thead><tbody>${
      rawEvs.length ? rawEvs.map(ev=>{ const d = new Date(ev.dt); return `<tr>
        <td><input type="date" id="pt-ev-d-${ev.id}" class="pt-draft pt-auto" value="${pt_day(d)}"></td>
        <td><input type="time" id="pt-ev-t-${ev.id}" class="pt-draft pt-auto" value="${pt_hhmm(d)}"></td>
        <td><select id="pt-ev-y-${ev.id}" class="pt-draft pt-auto"><option value="0" ${ev.type===0?'selected':''}>Entrée</option><option value="1" ${ev.type===1?'selected':''}>Sortie</option></select></td>
        <td><button class="btn ghost small t-save" onclick="pt_saveEventRow('${ev.id}')">Enregistrer</button> <button class="btn ghost small t-del" onclick="pt_delEventConfirm('${ev.id}')">Supprimer</button></td></tr>`; }).join('')
      : `<tr><td colspan="4" class="pt-muted">Aucun pointage sur cette période.</td></tr>`}</tbody></table></div>`;
  const manualBlock = `<div class="pt-muted" style="margin-bottom:8px;">Heures ajoutées sans pointage (pointage irrécupérable, ou employé géré sans pointage).</div>
    <div class="pt-row">
      <input type="date" id="pt-m-date" class="pt-draft pt-auto"><input type="text" inputmode="text" id="pt-m-hours" class="pt-draft pt-w90" placeholder="ex. 8:30">
      <input type="text" id="pt-m-note" class="pt-draft pt-grow" placeholder="Note (optionnel)"><button class="btn small b-add t-add" onclick="pt_addManual()">Ajouter</button>
    </div>
    ${manualRows.length ? `<div class="pt-scroll" style="margin-top:10px;"><table class="pt-table"><thead><tr><th>Date</th><th>Heures (hh:mm)</th><th>Note</th><th></th></tr></thead><tbody>${
      manualRows.map(m=>`<tr><td>${fmtDateShort(m.date)}</td><td>${pt_fmtH(m.hours)}</td><td>${pt_e(m.note)}</td><td><button class="btn ghost small t-del" onclick="pt_delEntryConfirm('${m.id}','cette session manuelle')">Supprimer</button></td></tr>`).join('')}</tbody></table></div>` : ''}`;
  return `${hiddenNote}
    <div class="pt-scroll"><table class="pt-table"><thead><tr><th>Date</th><th>Entrée</th><th>Sortie</th><th>Durée (hh:mm)</th><th></th></tr></thead><tbody>${
      lines.length ? lines.map(l=>l.html).join('') + `<tr class="pt-total"><td colspan="3">Total</td><td>${pt_fmtH(total)}</td><td></td></tr>` : `<tr><td colspan="5" class="pt-muted">Aucune session sur cette période.</td></tr>`}</tbody></table></div>
    <div class="pt-muted" style="margin-top:12px;font-weight:600;">Ajouter un pointage</div>
    <div class="pt-row" style="margin-top:4px;">
      <select id="pt-ne-emp" class="pt-draft pt-auto">${pt_codes().filter(x=>pt_isActive(x) || x===c).map(x=>`<option value="${x}" ${x===c?'selected':''}>${pt_e(pt_label(x))}</option>`).join('')}</select>
      <input type="date" id="pt-ne-date" class="pt-draft pt-auto"><input type="time" id="pt-ne-time" class="pt-draft pt-auto">
      <select id="pt-ne-type" class="pt-draft pt-auto"><option value="0">Entrée</option><option value="1">Sortie</option></select>
      <button class="btn small b-add t-add" onclick="pt_addEventUI()">Ajouter</button>
    </div>
    ${sub('rawEvs', 'Modifier / supprimer un pointage' + probTitle, rawTable)}`;
}
function pt_empCards(q, isAdmin){
  const card = (cls, l, n)=>`<div class="pt-card ${cls}"><div class="l">${l}</div><div class="n">${n}</div></div>`;
  let h = '<div class="pt-cards">' + card('c-hours', 'Heures (hh:mm)', pt_fmtH(q.totalHours)) + card('c-days', 'Jours travaillés', q.workedDays);
  if(isAdmin){
    h += card('c-base', 'Salaire de base', pt_fmtMoney(q.baseWage)) + card('c-transport', 'Transport', pt_fmtMoney(q.transportTotal)) + card('c-bonus', 'Primes &amp; bonus', pt_fmtMoney(q.bonusesTotal)) + card('c-adv', 'Avances', pt_fmtMoney(q.advancesTotal));
    if(q.leavesTotal) h += card('c-off', 'Jours off', pt_fmtMoney(q.leavesTotal));
    if(q.loanTotal) h += card('c-loan', 'Prêt', pt_fmtMoney(q.loanTotal));
    const ri = Number(q.reportIn) || 0;   // dû de la semaine / période précédente, repris dans cette paie
    h += card(ri < -0.004 ? 'c-adv' : 'c-bonus', 'Dû semaine précédente', ri > 0.004 ? '+' + pt_fmtMoney(ri) : ri < -0.004 ? '−' + pt_fmtMoney(-ri) : pt_fmtMoney(0));
  }
  h += '</div>';
  if(isAdmin) h += `<div class="grid grid-2"><div class="result-box prelim"><div class="label">Sous-total<br><span style="font-weight:400;font-size:11px;">base + transport + primes</span></div><div class="value">${pt_fmtMoney(q.subTotal)}</div></div><div class="result-box final"><div class="label">Net à payer${q.reportOut < -0.004 ? '<br><span style="font-weight:400;font-size:11px;color:var(--rust);">report −' + pt_fmtMoney(-q.reportOut) + '</span>' : q.reportOut > 0.004 ? '<br><span style="font-weight:400;font-size:11px;color:var(--moss);">reste dû +' + pt_fmtMoney(q.reportOut) + '</span>' : ''}</div><div class="value">${pt_fmtMoney(q.net)}</div></div></div>`;
  return h;
}
function pt_toggleRaw(auto){ pt_open.rawEvs = !(pt_open.rawEvs !== undefined ? pt_open.rawEvs : auto); pt_render(true); }
function pt_tabEmployes(codes, sessions, anoms, overlaps){
  overlaps = overlaps || [];
  if(!codes.length) return pt_empty('Aucune donnée pour l’instant.');
  const isAdmin = pt_isAdmin();
  let html = li_box();
  if(pt_selAll){
    const qs = codes.map(x=>pt_displayPayroll(x, sessions)), S = (k)=>qs.reduce((t,q)=>t + (Number(q[k]) || 0), 0);
    const tot = { totalHours:S('totalHours'), workedDays:S('workedDays'), baseWage:S('baseWage'), transportTotal:S('transportTotal'), bonusesTotal:S('bonusesTotal'), advancesTotal:S('advancesTotal'), leavesTotal:S('leavesTotal'), loanTotal:S('loanTotal'), subTotal:S('subTotal'), reportIn:S('reportIn'), reportOut:S('reportOut'), net:S('net') };
    const vuesBox = isAdmin ? `<div class="ticket"><div class="section-label">Consultation des fiches de paie</div>${codes.map(x=>`<div style="padding:6px 0;border-bottom:1px solid var(--line,#2a2a2a);"><b>${pt_e(pt_label(x))}</b>${pa_vueLine(x)}</div>`).join('')}</div>` : '';
    return html + (isAdmin ? pa_pubBox() : '') + vuesBox + `<div class="ticket">${pt_empSelect(codes)}${pt_empCards(tot, isAdmin)}<div class="pt-muted">Totaux de tous les employés sur la période affichée. Choisis un employé pour voir ses pointages et sa paie.</div></div>`
      + (() => { const probs = codes.map(x=>({ x, a:anoms.filter(a=>a.code === x).length, o:overlaps.filter(o=>o.codeA === x || o.codeB === x).length })).filter(r=>r.a || r.o);
          return probs.length ? `<div class="ticket"><div class="section-label">À régler</div>${probs.map(r=>`<div class="pt-an"><div><b>${pt_e(pt_label(r.x))}</b><div class="pt-an-reason">${[r.a ? r.a + ' entrée(s)/sortie(s) manquante(s)' : '', r.o ? r.o + ' chevauchement(s)' : ''].filter(Boolean).join(' · ')}</div></div><button class="btn ghost small b-neutral t-view" onclick="pt_selEmp('${r.x}')">Ouvrir</button></div>`).join('')}</div>` : ''; })()
      + (isAdmin ? pt_accordion('prets', 'Prêts — tous les employés', pt_pretsAllHtml(codes)) + pt_accordion('clotures', 'Clôtures', pt_cloturesSection()) + pt_accordion('conge', 'Congé — tous les employés', pt_congesHtml(codes)) : '');
  }
  const c = pt_sel, p = pt_displayPayroll(c, sessions);
  const myAn = anoms.filter(a=>a.code === c), myOv = overlaps.filter(o=>o.codeA === c || o.codeB === c);
  pt_anomList = myAn; pt_ovList = myOv;
  html += `<div class="ticket">
    ${pt_empSelect(codes)}
    ${pt_empCards(p, isAdmin)}
    ${isAdmin ? `<div class="pt-muted" style="margin-top:8px;">Fiche de paie · ${pa_vueLine(c)}</div>` : ''}
  </div>`;
  html += pt_accordion('pointages', 'Pointages de l’employé', pt_pointagesSection(c, sessions, myAn, myOv));
  if(isAdmin && pt_dpOn(c)) html += pt_accordion('dp', 'Double poste', pt_dpHtml(c, sessions));
  if(isAdmin) html += pt_accordion('paie', 'Paie', pt_paieSection(c, sessions, codes));
  if(isAdmin) html += pt_accordion('prets', 'Prêts', pt_pretsHtml(c));
  if(isAdmin) html += pt_accordion('clotures', 'Clôtures', pt_cloturesSection());
  if(isAdmin) html += pt_accordion('conge', 'Congé', pt_congeEmpHtml(c));
  if(isAdmin) html += pt_accordion('depart', 'Démission / fin de contrat', pt_departHtml(c));
  return html;
}
async function pt_addEventUI(){
  const d = document.getElementById('pt-ne-date').value, t = document.getElementById('pt-ne-time').value, y = Number(document.getElementById('pt-ne-type').value);
  if(!d || !t){ alert('Choisis une date et une heure.'); return; }
  const empEl = document.getElementById('pt-ne-emp'), emp = empEl && empEl.value !== '' ? Number(empEl.value) : pt_sel;
  if(pt_guardDay(d, 'Ce pointage', emp)) return;
  document.getElementById('pt-ne-date').value = ''; document.getElementById('pt-ne-time').value = '';
  try{ await pt_addEvents([{ code:emp, iso:new Date(d + 'T' + t + ':00').toISOString(), type:y }]); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
async function pt_saveEventRow(id){
  const d = document.getElementById('pt-ev-d-' + id).value, t = document.getElementById('pt-ev-t-' + id).value, y = Number(document.getElementById('pt-ev-y-' + id).value);
  if(!d || !t){ alert('Date et heure requises.'); return; }
  const cur = pt_events.find(x=>x.id === id);
  if(pt_guardDay(d, 'Cette modification', cur && cur.code) || (cur && pt_guardDay(pt_day(new Date(cur.dt)), 'Cette modification', cur.code))) return;
  try{ await pt_updateEvent(id, { dt:new Date(d + 'T' + t + ':00').toISOString(), type:y }); pt_toast('Pointage modifié.'); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
async function pt_addManual(){
  const d = document.getElementById('pt-m-date').value, h = document.getElementById('pt-m-hours').value.trim(), n = document.getElementById('pt-m-note').value.trim();
  if(!d || !h){ alert('Date et nombre d’heures requis.'); return; }
  if(pt_guardDay(d, 'Cette session', pt_sel)) return;
  const hrs = pt_parseHours(h);
  if(!(hrs > 0)){ alert('Indique les heures au format 8:30 (ou 8h30, ou 8,5).'); return; }
  document.getElementById('pt-m-date').value = ''; document.getElementById('pt-m-hours').value = ''; document.getElementById('pt-m-note').value = '';
  try{ await pt_addEntryDoc({ kind:'manual', code:pt_sel, date:d, hours:hrs, note:n }); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}

/* ---------- onglet Réglages ---------- */
function pt_tabReglages(codes){
  const isAdmin = !!(session && session.isAdmin);
  const mailCard = isAdmin ? pt_mailCfgCard() : '';
  let suggestion = 1; while(codes.includes(suggestion)) suggestion++;
  const inactiveCodes = codes.filter(c=>!pt_isActive(c));
  const inactiveHtml = inactiveCodes.length ? `<h2 class="section">Désactivés <span class="pt-muted" style="text-transform:none;font-weight:400;letter-spacing:0;">— cachés des listes, historique conservé</span></h2>` + inactiveCodes.map(c=>`<div class="ticket"><div class="row-between"><div><div style="font-weight:700;">${pt_e(pt_name(c))}</div><div class="pt-muted">Code ${c}${(pt_emp[c] || {}).poste ? ' · ' + pt_e(pt_emp[c].poste) : ''}</div></div><button class="btn small t-add" onclick="pt_setActive(${c},true)">Réactiver</button></div></div>`).join('') : '';
  const cards = codes.filter(pt_isActive).map(c=>{
    const e = pt_emp[c] || {}, tr = pt_transport(c);
    return `<div class="ticket">
      <div class="row-between"><div style="font-weight:700;font-family:'Manrope',sans-serif;">Code ${c}</div>${isAdmin ? `<button class="btn small t-del" onclick="pt_deleteEmployee(${c})">🗑️ Supprimer</button>` : ''}</div>
      <div class="grid grid-2" style="margin-top:10px;">
        <div class="field"><label>Nom</label><input type="text" list="pt-names" value="${pt_e(e.name || PT_DEFAULT_NAMES[c] || '')}" placeholder="Nom de l’employé" onchange="pt_setField(${c},'name',this.value)"></div>
        <div class="field"><label>Poste</label><input type="text" value="${pt_e(e.poste || '')}" placeholder="Cuisinier, Serveur…" onchange="pt_setField(${c},'poste',this.value)"></div>
        <div class="field"><label>Mode de salaire</label><select onchange="pt_setField(${c},'payMode',this.value)"><option value="hourly" ${pt_mode(c)==='hourly'?'selected':''}>DA / heure</option><option value="daily" ${pt_mode(c)==='daily'?'selected':''}>DA / jour travaillé</option></select></div>
        <div class="field"><label>Présence</label><select onchange="pt_setEmp(${c},{autoPresent:this.value==='1'})"><option value="0" ${pt_isAuto(c)?'':'selected'}>Selon le pointage</option><option value="1" ${pt_isAuto(c)?'selected':''}>Présent tous les jours (sans pointage)</option></select></div>
        <div class="field"><label>Taux (DA)</label><input type="text" inputmode="decimal" value="${pt_rate(c) || ''}" placeholder="0" onchange="pt_setRate(${c},this.value)"></div>
      </div>
      <div class="perm-row" style="margin-top:8px;"><span>Employé actif</span><label class="switch"><input type="checkbox" checked onchange="pt_setActive(${c},false)"><span class="slider"></span></label></div>
      <div class="perm-row" style="margin-top:8px;"><span>Prime double poste (quand seul(e) présent(e))</span><label class="switch"><input type="checkbox" ${pt_dpOn(c)?'checked':''} onchange="pt_setEmp(${c},{dp:this.checked})"><span class="slider"></span></label></div>
      <div class="perm-row" style="margin-top:8px;"><span>Prime de transport par jour travaillé</span><label class="switch"><input type="checkbox" ${tr.enabled?'checked':''} onchange="pt_setTransport(${c},{enabled:this.checked})"><span class="slider"></span></label></div>
      ${tr.enabled ? `<div class="field" style="margin-top:8px;max-width:220px;"><label>Montant / jour (DA)</label><input type="text" inputmode="decimal" value="${tr.amount || ''}" placeholder="0" onchange="pt_setTransport(${c},{amount:pt_num(this.value)})"></div>` : ''}
    </div>`;
  }).join('');
  return `<datalist id="pt-names">${PT_SUGGESTED_NAMES.map(n=>`<option value="${pt_e(n)}"></option>`).join('')}</datalist>
  <div class="ticket">
    <div class="section-label">Importer un export ZKBio</div>
    <div class="pt-row">
      <input type="file" id="pt-file" accept=".dat,.txt,.csv" class="pt-filein">
      <button class="btn small b-neutral t-io" onclick="pt_importFile()">Importer</button>
    </div>
    <div class="pt-muted" id="pt-import-status" style="margin-top:6px;"></div>
  </div>
  <div class="ticket"><div class="section-label">Ajouter un employé</div>
    <div class="pt-muted" style="margin-bottom:8px;">Pour quelqu’un géré sans pointeur, ou dont tu saisis toujours le pointage à la main : choisis un numéro de code libre.</div>
    <div class="pt-row"><input type="text" inputmode="numeric" id="pt-new-code" class="pt-draft pt-w90" value="${suggestion}"><button class="btn small b-add t-add" onclick="pt_addEmployee()">Ajouter</button></div>
  </div>
  ${isAdmin ? `<div class="ticket"><div class="section-label">Double poste</div><div class="field" style="max-width:220px;"><label>Prime par heure (DA)</label><input type="text" inputmode="decimal" value="${pt_dpRate()}" onchange="pt_dpSetRate(this.value)"></div><div class="pt-muted" style="margin-top:6px;">Prime pour les heures où l’employé est le seul présent parmi les employés cochés ci-dessous. Elle ne s’applique qu’au double poste.</div></div>` : ''}
  <h2 class="section">Employés</h2>
  ${cards || pt_empty('Importe un export ZKBio ou ajoute un employé ci-dessus.')}
  ${inactiveHtml}
  ${isAdmin ? pt_groupsSection(codes.filter(pt_isActive)) : ''}
  ${mailCard}
  ${li_carte()}
  <div class="ticket"><div class="section-label">Données</div>
    <div class="actions-row" style="margin-top:0;"><button class="btn small b-neutral t-io" onclick="pt_exportExcel()">Exporter en Excel (sauvegarde complète)</button></div>
    <div class="pt-muted" style="margin-top:6px;">Un fichier .xlsx avec toutes les données (réglages, pointages, sessions, anomalies, historique de paie) et le résumé de paie de la période affichée.</div>
    ${isAdmin && (Object.keys(pt_ign.k).length || Object.keys(pt_ign.c).length) ? `<div class="section-label" style="margin-top:18px;">Écartés à l’import</div>
    <div class="pt-muted">${Object.keys(pt_ign.k).length} pointage(s) supprimé(s) ou modifié(s) et ${Object.keys(pt_ign.c).length} employé(s) supprimé(s) : un nouvel import du fichier du pointeur ne les fait pas revenir.</div>
    <div class="actions-row"><button class="btn ghost small b-neutral t-cancel" onclick="pt_forgetIgnored()">Oublier ces suppressions (le prochain import les ramènera)</button></div>` : ''}
    ${isAdmin ? `<div class="section-label" style="margin-top:18px;">Reprendre les données de l’outil local</div>
    <div class="pt-muted" style="margin-bottom:8px;">Dans l’outil de pointage local : Réglages → « Exporter pour Firebase (.json) ». Puis choisis ce fichier ici. Peut être relancé sans créer de doublons.</div>
    <div class="pt-row"><input type="file" id="pt-mig-file" accept=".json,application/json" class="pt-filein"><button class="btn small b-neutral t-io" onclick="pt_importLocalJson()">Importer</button></div>
    <div class="actions-row" style="margin-top:18px;"><button class="btn small t-del" onclick="pt_resetEvents()">Réinitialiser tous les pointages</button></div>` : ''}
  </div>`;
}
function pt_groupsSection(codes){
  const rows = pt_groups.map((g, gi)=>{
    const chips = (g || []).map(c=>`<span class="pt-badge pt-b-prime">${pt_e(pt_name(c))} <a href="#" onclick="pt_grpRemove(${gi},${c});return false;" style="color:var(--rust);text-decoration:none;">✕</a></span>`).join(' ');
    const avail = codes.filter(c=>!(g || []).includes(c));
    const addRow = avail.length ? `<select id="pt-grp-add-${gi}" style="width:auto;display:inline-block;"><option value="">+ ajouter…</option>${avail.map(c=>`<option value="${c}">${pt_e(pt_name(c))}</option>`).join('')}</select> <button class="btn ghost small b-add t-add" onclick="pt_grpAdd(${gi})">Ajouter</button>` : '';
    return `<div class="ticket">
      <div class="row-between"><div>${chips || '<span class="pt-muted">Vide</span>'}</div><button class="btn ghost small t-del" onclick="pt_grpDelete(${gi})">Supprimer le groupe</button></div>
      <div style="margin-top:10px;">${addRow}</div>
    </div>`;
  }).join('');
  return `<h2 class="section">Groupes de poste <span class="pt-muted" style="text-transform:none;font-weight:400;letter-spacing:0;">— pour repérer un dépassement quand deux ou plusieurs collègues se relaient</span></h2>
    ${rows || pt_empty('Aucun groupe.')}
    <div class="ticket"><button class="btn ghost small b-neutral t-add" onclick="pt_grpNew()">+ Nouveau groupe</button></div>`;
}
async function pt_grpSave(){ try{ await pt_groupsRef.set(pt_groupsToDoc(pt_groups)); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); } }
function pt_grpNew(){ pt_groups = pt_groups.concat([[]]); pt_grpSave(); pt_render(true); }
function pt_grpDelete(gi){ if(!confirm('Supprimer ce groupe ?')) return; pt_groups = pt_groups.filter((_,i)=>i !== gi); pt_grpSave(); pt_render(true); }
function pt_grpRemove(gi, c){ pt_groups[gi] = (pt_groups[gi] || []).filter(x=>x !== c); pt_grpSave(); pt_render(true); }
function pt_grpAdd(gi){
  const sel = document.getElementById('pt-grp-add-' + gi); const c = parseInt(sel.value, 10);
  if(isNaN(c)) return;
  pt_groups[gi] = (pt_groups[gi] || []).concat([c]); pt_grpSave(); pt_render(true);
}
async function pt_setActive(c, on){
  if(!on){
    const lines = [];
    try{
      const q = pt_payroll(c, pt_compute().sessions.filter(s=>pt_inRange(pt_day(s.date))));
      if(Math.abs(Number(q.solde) || 0) > 0.5) lines.push('Solde de la période affichée : ' + pt_fmtMoney(q.solde));
      const lb = pt_loanBalance(c); if(lb.due > 0.5) lines.push('Prêt non remboursé : ' + pt_fmtMoney(lb.due));
    }catch(e){ console.warn(e); }
    if(lines.length && !confirm(pt_name(c) + ' a encore :\n• ' + lines.join('\n• ') + '\n\nDésactiver quand même ? Rien n’est supprimé.')) { pt_render(true); return; }
  }
  try{ await pt_setEmp(c, { actif:!!on }); if(!on && pt_sel === c) pt_sel = null; pt_render(true); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); pt_render(true); }
}
function pt_setField(c, field, v){ pt_setEmp(c, { [field]: (field === 'payMode' ? v : String(v).trim()) }).catch(e=>alert('Erreur : ' + (e.message || e))); }
function pt_setRate(c, v){ pt_setEmp(c, { rate: pt_num(v) }).catch(e=>alert('Erreur : ' + (e.message || e))); }
function pt_setTransport(c, patch){ pt_setEmp(c, { transport: patch }).then(()=>pt_render(true)).catch(e=>alert('Erreur : ' + (e.message || e))); }
async function pt_addEmployee(){
  const c = parseInt(document.getElementById('pt-new-code').value, 10);
  if(isNaN(c)){ alert('Indique un numéro de code.'); return; }
  if(pt_codes().includes(c)){ alert('Ce code existe déjà.'); return; }
  try{ await pt_ignoreRef.set({ c:{ [c]:PT_DEL() } }, { merge:true }); await pt_setEmp(c, { extra:true }); pt_sel = c; pt_toast('Employé ajouté (code ' + c + ').'); }catch(e){ alert('Erreur : ' + (e.message || e)); }
}
async function pt_deleteEmployee(c){
  if(!(session && session.isAdmin)) return;
  if(!confirm('Supprimer définitivement ' + pt_label(c) + ' (code ' + c + ') ? Tout son historique (pointages, primes, jours off, avances saisies ici, sessions manuelles) sera effacé. Cette action est irréversible.')) return;
  try{
    const ids = pt_events.filter(e=>e.code === c).map(e=>e.id);
    const ops = pt_entries.filter(e=>e.code === c).map(e=>({ t:'del', ref:pt_entriesCol.doc(e.id) }));
    ops.push({ t:'set', ref:pt_configRef, data:{ emp:{ [c]:PT_DEL() } } });
    ops.push({ t:'set', ref:pt_salRef, data:{ emp:{ [c]:PT_DEL() } } });
    ops.push({ t:'set', ref:pt_ignoreRef, data:{ c:{ [c]:true } } }); // employé supprimé : ses pointages ne reviendront pas à l'import
    pt_groups = pt_groups.map(g=>(g || []).filter(x=>x !== c));
    await Promise.all([ ids.length ? pt_deleteEvents(ids, { noIgnore:true }) : null, pt_commit(ops), pt_grpSave() ]);
  }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
async function pt_forgetIgnored(){
  if(!(session && session.isAdmin)) return;
  if(!confirm('Au prochain import, les pointages et employés supprimés ou modifiés reviendront depuis le fichier. Continuer ?')) return;
  try{ await pt_ignoreRef.set({ k:{}, c:{} }); pt_toast('Suppressions oubliées.'); }catch(e){ alert('Erreur : ' + (e.message || e)); }
}
async function pt_resetEvents(){
  if(!(session && session.isAdmin)) return;
  if(!confirm('Supprimer définitivement TOUS les pointages importés ? Cette action est irréversible.')) return;
  const months = Array.from(new Set(pt_events.map(e=>e.dt.slice(0,7))));
  try{ await pt_commit(months.map(mk=>({ t:'del', ref:pt_monthRef(mk) }))); await pt_ignoreRef.set({ k:{}, c:{} }); pt_toast('Pointages supprimés.'); }catch(e){ alert('Erreur : ' + (e.message || e)); }
}

/* ---------- reprise des données de l'outil local (.json) ---------- */
async function pt_importLocalJson(){
  if(!(session && session.isAdmin)) return;
  const f = document.getElementById('pt-mig-file').files[0];
  if(!f){ alert('Choisis d’abord le fichier .json exporté depuis l’outil local.'); return; }
  let data;
  try{ data = JSON.parse(await f.text()); }catch(e){ alert('Fichier JSON invalide.'); return; }
  if(!data || !Array.isArray(data.events)){ alert('Ce fichier ne ressemble pas à une sauvegarde de l’outil de pointage local.'); return; }

  const locIgn = { k:(data.ignored && data.ignored.k) || {}, c:(data.ignored && data.ignored.c) || {} };
  const isIgn = (code, iso, type)=>!!(pt_ign.c[code] || locIgn.c[code] || pt_ign.k[pt_evKey(code, iso, type)] || locIgn.k[pt_evKey(code, iso, type)]);
  const seen = new Set(pt_events.map(e=>e.code + '|' + e.dt + '|' + e.type)), fresh = [];
  data.events.forEach(e=>{
    const ev = Array.isArray(e) ? { code:e[0], dt:e[1], type:e[2] } : e;
    const d = new Date(ev && ev.dt); if(!ev || isNaN(d.getTime()) || isNaN(Number(ev.code))) return; // ligne illisible : ignorée
    const iso = d.toISOString(), k = Number(ev.code) + '|' + iso + '|' + Number(ev.type);
    if(!seen.has(k)){ seen.add(k); if(!isIgn(Number(ev.code), iso, Number(ev.type))) fresh.push({ code:Number(ev.code), iso, type:Number(ev.type) }); }
  });
  const extra = (data.extraCodes || []).map(String);
  const codeKeys = new Set([...Object.keys(data.names||{}), ...Object.keys(data.rates||{}), ...Object.keys(data.payMode||{}), ...Object.keys(data.transport||{}), ...Object.keys(data.postes||{}), ...extra]);
  const emp = {};
  codeKeys.forEach(k=>{
    const o = {};
    if(data.names && data.names[k]) o.name = data.names[k];
    if(data.postes && data.postes[k]) o.poste = data.postes[k];
    if(data.rates && data.rates[k]) o.rate = Number(data.rates[k]) || 0;
    if(data.payMode && data.payMode[k]) o.payMode = data.payMode[k];
    if(data.transport && data.transport[k]) o.transport = { enabled:!!data.transport[k].enabled, amount:Number(data.transport[k].amount) || 0 };
    if(extra.includes(k)) o.extra = true;
    if(Object.keys(o).length && !(pt_ign.c[k] || locIgn.c[k])) emp[k] = o;
  });
  const entryOps = [];
  const put = (id, doc)=>entryOps.push({ t:'set', ref:pt_entriesCol.doc('imp_' + id), data:doc });
  const money = (map, kind)=>Object.keys(map || {}).forEach(code=>(map[code] || []).forEach(x=>put(x.id, { kind, code:Number(code), date:x.date || todayISO(), amount:Number(x.amount) || 0, note:x.note || '' })));
  money(data.bonuses, 'prime'); money(data.leaves, 'off'); money(data.advances, 'avance');
  (data.manual || []).forEach(m=>put(m.id, { kind:'manual', code:Number(m.code), date:m.date || todayISO(), hours:Number(m.hours) || 0, note:m.note || '' }));
  (data.resolvedAnomalies || []).forEach(r=>put(r.id, { kind:'resolved', code:Number(r.code), dt:r.dt || r.resolvedAt || new Date().toISOString(), type:r.type || '', reason:r.reason || '', resolvedAt:r.resolvedAt || new Date().toISOString() }));

  const msg = 'Reprendre : ' + fresh.length + ' nouveau(x) pointage(s), ' + Object.keys(emp).length + ' employé(s) (réglages), ' + entryOps.length + ' entrée(s) (primes, jours off, avances, sessions manuelles) ?\nTu peux relancer cet import sans créer de doublons.';
  if(!confirm(msg)) return;
  try{
    if(Object.keys(locIgn.k).length || Object.keys(locIgn.c).length) await pt_ignoreRef.set({ k:locIgn.k, c:locIgn.c }, { merge:true });
    if(fresh.length) await pt_addEvents(fresh);
    if(Object.keys(emp).length){
      const base = {}, sal = {};
      Object.keys(emp).forEach(k=>{ const p = pt_salSplit(emp[k]); if(Object.keys(p.rest).length) base[k] = p.rest; if(Object.keys(p.sal).length) sal[k] = p.sal; });
      if(Object.keys(sal).length) await pt_salRef.set({ emp:sal }, { merge:true });
      if(Object.keys(base).length) await pt_configRef.set({ emp:base }, { merge:true });
    }
    if(entryOps.length) await pt_commit(entryOps);
    document.getElementById('pt-mig-file').value = '';
    pt_toast('Import terminé.');
  }catch(e){ console.error(e); alert('Erreur pendant l’import : ' + (e.message || e)); }
}

/* ---------- exports ---------- */
function pt_periodSessions(){ return pt_compute().sessions.filter(s=>pt_inRange(pt_day(s.date))); }
function pt_exportExcel(){
  if(typeof XLSX === 'undefined'){ alert('La bibliothèque Excel n’est pas chargée (connexion ?).'); return; }
  const all = pt_compute(), codes = pt_codes(), fs = all.sessions.filter(s=>pt_inRange(pt_day(s.date)));
  const wb = XLSX.utils.book_new();
  const add = (name, header, rows)=>XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header].concat(rows)), name);
  add('Resume paie', ['Code','Nom','Poste','Heures','Mode','Taux','Jours travailles','Salaire base','Transport','Primes','Sous-total','Jours off','Avances','Pret','Report precedent','Net a payer','Report suivant'],
    codes.map(c=>{ const p = pt_displayPayroll(c, fs); return [c, pt_name(c), pt_poste(c), +p.totalHours.toFixed(2), p.mode === 'daily' ? 'Jour' : 'Heure', p.rate, p.workedDays, +p.baseWage.toFixed(2), +p.transportTotal.toFixed(2), +p.bonusesTotal.toFixed(2), +p.subTotal.toFixed(2), +p.leavesTotal.toFixed(2), +p.advancesTotal.toFixed(2), +(p.loanTotal || 0).toFixed(2), +(p.reportIn || 0).toFixed(2), +p.net.toFixed(2), +(p.reportOut || 0).toFixed(2)]; })
      .concat([(()=>{ const T = pt_paieTotals(codes, fs); return ['', 'TOTAL', '', +T.hours.toFixed(2), '', '', '', +T.base.toFixed(2), +T.transport.toFixed(2), +T.bonuses.toFixed(2), +T.sub.toFixed(2), +T.leaves.toFixed(2), +T.advances.toFixed(2), +T.loans.toFixed(2), +T.report.toFixed(2), +T.net.toFixed(2), +T.carry.toFixed(2)]; })()]));
  add('Conges', ['Code','Nom','Du','Au','Salaire base','Solde initial','Conge calcule','Conge de la periode','Conge verse','Reste a verser'], codes.map(c=>{ const k = pt_conge(c); return [c, pt_name(c), k.from, k.to, +k.base.toFixed(2), +k.open.toFixed(2), +k.computed.toFixed(2), +k.total.toFixed(2), +k.taken.toFixed(2), +k.left.toFixed(2)]; }));
  add('Conges verses', ['Code','Nom','Date','Montant','Motif'], pt_entries.filter(e=>e.kind === 'congepaid').sort((a,b)=>String(a.date).localeCompare(String(b.date))).map(e=>[e.code, pt_name(e.code), e.date, Number(e.amount) || 0, e.note || '']));
  const prets = []; pt_entries.filter(e=>e.kind === 'pret').forEach(l=>prets.push([l.code, pt_name(l.code), 'Emprunt', l.date, Number(l.amount) || 0, '', l.note || '']));
  pt_entries.filter(e=>e.kind === 'pretrembt').forEach(r=>prets.push([r.code, pt_name(r.code), 'Remboursement', r.date, -(Number(r.amount) || 0), r.mode === 'direct' ? 'Versement direct' : 'Sur salaire', r.note || '']));
  prets.sort((a,b)=>String(a[3]).localeCompare(String(b[3])));
  add('Prets', ['Code','Nom','Operation','Date','Montant','Mode','Motif'], prets);
  add('Prets soldes', ['Code','Nom','Total emprunte','Rembourse sur salaire','Rembourse direct','Reste du'], codes.map(c=>{ const b = pt_loanBalance(c); return [c, pt_name(c), b.lent, b.sal, b.dir, b.due]; }).filter(r=>r[2] || r[3] || r[4]));
  const hist = [];
  codes.forEach(c=>{
    pt_entries.filter(e=>e.code === c && ['prime','off','avance'].includes(e.kind)).forEach(e=>hist.push([c, pt_name(c), e.kind === 'prime' ? 'Prime' : e.kind === 'off' ? 'Jour Off' : 'Avance', e.date, e.note || '', e.kind === 'avance' ? -(Number(e.amount)||0) : (Number(e.amount)||0)]));
  });
  hist.sort((a,b)=>String(a[3]).localeCompare(String(b[3])));
  add('Historique', ['Code','Nom','Categorie','Date','Motif','Montant'], hist);
  add('Sessions', ['Code','Nom','Date','Entree','Sortie','Duree h'], all.sessions.map(s=>[s.code, pt_name(s.code), pt_day(s.date), pt_fmtDT(s.start), pt_fmtDT(s.end), +s.hours.toFixed(2)]));
  add('Sessions manuelles', ['Code','Nom','Date','Heures','Note'], pt_entries.filter(e=>e.kind === 'manual').sort((a,b)=>String(a.date).localeCompare(String(b.date))).map(m=>[m.code, pt_name(m.code), m.date, Number(m.hours)||0, m.note || '']));
  add('Pointages bruts', ['Code','Nom','Date heure','Type'], pt_events.slice().sort((a,b)=>new Date(a.dt) - new Date(b.dt)).map(e=>[e.code, pt_name(e.code), pt_fmtDT(new Date(e.dt)), e.type === 0 ? 'Entree' : 'Sortie']));
  add('Anomalies', ['Code','Nom','Date heure','Type','Motif'], all.anomalies.map(a=>[a.code, pt_name(a.code), pt_fmtDT(a.dt), a.type, a.reason]));
  add('Corrections', ['Code','Nom','Anomalie d\'origine','Motif','Corrige le'], pt_entries.filter(e=>e.kind === 'resolved').map(r=>[r.code, pt_name(r.code), pt_fmtDT(new Date(r.dt)), r.reason, String(r.resolvedAt || '').slice(0,10)]));
  add('Reglages', ['Code','Nom','Poste','Mode','Taux','Transport actif','Montant transport'], codes.map(c=>{ const t = pt_transport(c); return [c, pt_name(c), pt_poste(c), pt_mode(c) === 'daily' ? 'DA/jour' : 'DA/heure', pt_rate(c), t.enabled ? 'Oui' : 'Non', t.amount]; }));
  XLSX.writeFile(wb, 'pointage_allo_sushi_' + todayISO() + '.xlsx');
}

