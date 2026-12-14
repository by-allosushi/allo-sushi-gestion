/* Allo Sushi Gestion — rubrique Caisse (repris tel quel de index.html) */
/* ==================== MODULE CAISSE ==================== */
const ca_caisseCol = db.collection('caisse_sessions');


function ca_setSyncLabel(text){
  const el = document.getElementById('sync-label');
  if(el) el.textContent = text;
}


/* ---------------- Helpers ---------------- */
function ca_fmtMoney(n){
  if(n===null||n===undefined||isNaN(n)) return '0 DA';
  return Number(n).toLocaleString('fr-FR',{maximumFractionDigits:2}) + ' DA';
}
function ca_parseNum(v){
  if(v===null||v===undefined||v==='') return 0;
  const n = Number(String(v).replace(',','.'));
  return isNaN(n) ? 0 : n;
}

/* ---------------- État ---------------- */
let ca_allSessions = {};
let ca_currentTab = 'caisse';
let ca_workingDate = todayISO();
let ca_session = ca_blankSession(ca_workingDate);
let ca_draft = { sorties:{ montant:'', motif:'virement', note:'' }, entrees:{ montant:'', note:'' } };   // champs de saisie (vidés après chaque ajout)
let ca_hist = null;        // 'sorties' | 'entrees' : fenêtre d'historique ouverte
let ca_histEdit = null;    // ligne en cours de modification dans l'historique
let ca_erpLive = false;    // true : le total ERP suit Resto Pro même pour une clôture déjà enregistrée
let ca_rp = { date:null, unsub:null, loaded:false, exists:false, ca:0, nClosed:0, nOpen:0 };   // CA Resto Pro du jour affiché

const CA_SORTIE_MOTIFS = [
  {value:'virement', label:'Virement', calcType:'virement'},
  {value:'nonregle', label:'Commande non réglée', calcType:'nonregle'},
  {value:'retrait', label:'Retrait de caisse', calcType:'retrait'}
];
const CA_SORTIE_COURT = { virement:'Virement', nonregle:'Non réglé', retrait:'Retrait' };   // libellés courts pour la liste déroulante de la grille
function ca_sortieCalcType(motif){ const m = CA_SORTIE_MOTIFS.find(x=>x.value===motif); return m ? m.calcType : 'retrait'; }
function ca_sumSortiesByType(sorties, calcType){ return (sorties||[]).filter(l=>ca_sortieCalcType(l.motif)===calcType).reduce((s,l)=>s+ca_parseNum(l.montant),0); }

/* ---------------- Calculs ---------------- */
function ca_sumLines(lines){ return (lines||[]).reduce((s,l)=>s+ca_parseNum(l.montant),0); }
function ca_totalEntreesDiverses(s){ return ca_sumLines(s.entrees); }
function ca_partEspecesErp(s){ return ca_parseNum(s.totalVentesErp) - ca_sumSortiesByType(s.sorties,'virement') - ca_sumSortiesByType(s.sorties,'nonregle'); }
function ca_montantDisponible(s){ return ca_parseNum(s.debutCaisse) + ca_totalEntreesDiverses(s) + ca_partEspecesErp(s); }
function ca_totalRetraits(s){ return ca_sumSortiesByType(s.sorties,'retrait'); }
function ca_montantTheorique(s){ return ca_montantDisponible(s) - ca_totalRetraits(s); }
function ca_ecart(s){
  if(s.montantCompte===undefined || s.montantCompte===null || s.montantCompte==='') return null;
  return ca_parseNum(s.montantCompte) - ca_montantTheorique(s);
}
function ca_montantPourLendemain(s){
  if(s.montantCompte!==undefined && s.montantCompte!==null && s.montantCompte!==''){
    return ca_parseNum(s.montantCompte);
  }
  return ca_montantTheorique(s);
}

function ca_normalizeSession(s, date){
  // migration : anciennes données en listes séparées -> liste unique "sorties"
  let sorties = Array.isArray(s.sorties) ? s.sorties : null;
  if(!sorties){
    sorties = [
      ...(Array.isArray(s.virements) ? s.virements.map(l=>({...l, motif:'virement'})) : []),
      ...(Array.isArray(s.enAttente) ? s.enAttente.map(l=>({...l, motif:'nonregle'})) : []),
      ...(Array.isArray(s.retraitsGerant) ? s.retraitsGerant.map(l=>({...l, motif:'retrait'})) : []),
      ...(Array.isArray(s.retraitsDivers) ? s.retraitsDivers.map(l=>({...l, motif:'retrait'})) : []),
    ];
  }
  return {
    date: date,
    debutCaisse: s.debutCaisse!==undefined ? s.debutCaisse : '',
    debutCaisseAuto: !!s.debutCaisseAuto,
    debutCaisseManuel: !!s.debutCaisseManuel,
    entrees: Array.isArray(s.entrees) ? s.entrees : [],
    totalVentesErp: s.totalVentesErp!==undefined ? s.totalVentesErp : '',
    sorties: sorties,
    montantCompte: s.montantCompte!==undefined ? s.montantCompte : '',
    noteValidation: s.noteValidation!==undefined ? s.noteValidation : '',
    debutValidations: Array.isArray(s.debutValidations) ? s.debutValidations : [],
    debutManuel: s.debutManuel || null,
    restant: s.restant || null,
    restants: Array.isArray(s.restants) ? s.restants : [],
    restantCorrige: s.restantCorrige || null,
    autoClos: !!s.autoClos,
    enregistreParEn: s.enregistreParEn,
    enregistreLe: s.enregistreLe,
  };
}
function ca_blankSession(date){
  const prev = ca_allSessions[prevDateStr(date)];
  const base = { date, entrees: [], totalVentesErp: '', sorties: [], montantCompte: '', noteValidation: '', debutValidations: [], debutManuel: null, restant: null, restants: [] };
  if(prev){
    return { ...base, debutCaisse: ca_montantPourLendemain(prev), debutCaisseAuto: true };
  }
  return { ...base, debutCaisse: '', debutCaisseAuto: false };
}
function ca_prevSessionFor(date){
  const exact = ca_allSessions[prevDateStr(date)];
  if(exact) return { date: prevDateStr(date), s: exact };
  const ds = Object.keys(ca_allSessions).filter(d=>d < date).sort();
  return ds.length ? { date: ds[ds.length-1], s: ca_allSessions[ds[ds.length-1]] } : null;
}
/* Début de caisse effectif : report de la clôture précédente, sauf montant différent validé (admin) */
function ca_nz(v){ return !(v === undefined || v === null || String(v).trim() === ''); }
function ca_debutEff(date){
  const ex = ca_allSessions[date], sess = (ca_session && ca_session.date === date) ? ca_session : null;
  const ov = (sess && sess.debutManuel) || (ex && ex.debutManuel) || null;
  const prev = ca_prevSessionFor(date);
  const base = prev ? { prevDate:prev.date, prevVal:ca_montantPourLendemain(prev.s) } : { prevDate:null, prevVal:null };
  if(ov && ca_nz(ov.montant)) return { ...base, val:ca_parseNum(ov.montant), src:'manuel', ov };
  if(ex && ex.enregistreLe && ca_nz(ex.debutCaisse)) return { ...base, val:ca_parseNum(ex.debutCaisse), src:'saisi' };
  if(prev) return { ...base, val:base.prevVal, src:'report' };
  if(sess && ca_nz(sess.debutCaisse)) return { ...base, val:ca_parseNum(sess.debutCaisse), src:'saisi' };
  if(ex && ca_nz(ex.debutCaisse)) return { ...base, val:ca_parseNum(ex.debutCaisse), src:'saisi' };
  return { ...base, val:0, src:'aucun', none:true };
}
function ca_applyDebut(){
  const e = ca_debutEff(ca_session.date);
  if(!e.none && e.src !== 'saisi') ca_session.debutCaisse = String(e.val);
  return e;
}
let ca_dEdit = false, ca_dEditVal = '';
async function ca_debutAdminSet(){
  const raw = String(ca_dEditVal).trim(); if(raw === ''){ alert('Saisis le montant du début de caisse.'); return; }
  const m = ca_parseNum(raw), iso = new Date().toISOString(), e = ca_debutEff(ca_session.date);
  const same = e.prevVal !== null && Math.abs(m - e.prevVal) < 0.005;
  try{
    const out = await ca_limTx(c=>({ ...c, debutManuel: same ? null : { montant:m, par:currentUser, at:iso, source:'admin' }, debutCaisse:String(m) }));
    ca_session.debutManuel = out.debutManuel || null; ca_session.debutCaisse = String(m); ca_dEdit = false; ca_dEditVal = '';
  }catch(err){ console.error(err); alert('Erreur : début non enregistré (' + (err.message || err) + ').'); }
  ca_render();
}
async function ca_debutRevert(){
  const e = ca_debutEff(ca_session.date); if(e.prevVal === null) return;
  try{
    const out = await ca_limTx(c=>({ ...c, debutManuel:null, debutCaisse:String(e.prevVal) }));
    ca_session.debutManuel = null; ca_session.debutCaisse = String(e.prevVal); ca_dEdit = false;
  }catch(err){ console.error(err); alert('Erreur : ' + (err.message || err)); }
  ca_render();
}
async function ca_debutDecide(id, ok){
  try{
    const iso = new Date().toISOString();
    const out = await ca_limTx(c=>{
      const list = Array.isArray(c.debutValidations) ? c.debutValidations : [], v = list.find(x=>x.id === id);
      if(!v || v.statut !== 'attente') throw new Error('proposition déjà traitée ou introuvable');
      const r = { ...c, debutValidations:list.map(x=>x.id === id ? { ...x, statut:ok ? 'valide' : 'refuse', decidePar:currentUser, decideLe:iso } : x) };
      if(ok && v.premier !== false){ r.debutManuel = { montant:Number(v.montant), par:v.par, vid:v.id, at:iso, source:'employe', validePar:currentUser }; r.debutCaisse = String(v.montant); }
      return r;
    });
    ca_session.debutValidations = out.debutValidations; ca_session.debutManuel = out.debutManuel || null;
    if(ok) ca_session.debutCaisse = String(out.debutCaisse);
  }catch(err){ console.error(err); alert('Impossible : ' + (err.message || err)); }
  ca_render();
}
function ca_refreshDebut(){ ca_applyDebut(); ca_render(); }
function ca_loadSessionForDate(date){
  ca_workingDate = date;
  const existing = ca_allSessions[date];
  ca_session = existing ? ca_normalizeSession(existing, date) : ca_blankSession(date);
  ca_hist = null; ca_histEdit = null; ca_erpLive = false; ca_dEditVal = '';
  ca_draft = { sorties:{ montant:'', motif:'virement', note:'' }, entrees:{ montant:'', note:'' } };
  ca_render();
}

/* ---------------- Firestore sync ---------------- */
/* Les écoutes Caisse et Retraits ne démarrent que pour un utilisateur qui a le droit de la Caisse (ou un administrateur) :
   un cuisinier ou un employé sans accès ne lit plus rien ici. Démarrage : à la connexion (applySession) ou à l'ouverture du module. */
/* ---------- Retraits de caisse → entrées « Caisse » à confirmer (Dépenses) ---------- */
let ca_retraitDocs = {}, ca_retraitReady = false;
let ca_syncStarted = false;
function ca_startSync(){
  if(ca_syncStarted) return;
  if(!(typeof hasAccess === 'function' && hasAccess('caisse'))) return;
  ca_syncStarted = true;
ca_caisseCol.onSnapshot((snap)=>{
  const next = {};
  snap.forEach(doc=>{ next[doc.id] = doc.data(); });
  ca_allSessions = next;
  { const srv = next[ca_workingDate];   // lignes / validations saisies entre-temps par un employé à accès limité : ne pas les écraser à l'enregistrement de la clôture
    if(srv && ca_session && ca_session.date === ca_workingDate){
      (Array.isArray(srv.sorties) ? srv.sorties : []).forEach(l=>{ if(l && l.par && !(ca_session.sorties || []).some(x=>x.id === l.id)){ if(!Array.isArray(ca_session.sorties)) ca_session.sorties = []; ca_session.sorties.push(l); } });
      (Array.isArray(srv.entrees) ? srv.entrees : []).forEach(l=>{ if(l && l.par && !(ca_session.entrees || []).some(x=>x.id === l.id)){ if(!Array.isArray(ca_session.entrees)) ca_session.entrees = []; ca_session.entrees.push(l); } });
      if(Array.isArray(srv.debutValidations)) ca_session.debutValidations = srv.debutValidations;
      if(Array.isArray(srv.restants)){ if(JSON.stringify(ca_session.restants || []) !== JSON.stringify(srv.restants)) ca_session.restants = srv.restants; }
      ca_session.debutManuel = srv.debutManuel || null;
      if(JSON.stringify(ca_session.restantCorrige || null) !== JSON.stringify(srv.restantCorrige || null)){ ca_session.restantCorrige = srv.restantCorrige || null; if(srv.montantCompte !== undefined) ca_session.montantCompte = srv.montantCompte; }
      { const a = JSON.stringify(ca_session.restant || null), b = JSON.stringify(srv.restant || null);   // montant restant saisi / validé par un employé ou par l'admin
        if(a !== b){ ca_session.restant = srv.restant || null; if(srv.restant && srv.restant.statut === 'valide') ca_session.montantCompte = srv.montantCompte !== undefined ? srv.montantCompte : ''; } }
    } }
  ca_applyDebut();
  ca_setSyncLabel('✓ Synchronisé');
  ca_render();
}, (err)=>{
  console.error(err);
  ca_setSyncLabel('⚠ Hors ligne / erreur de connexion');
});
try{
  db.collection('depenses_mouvements').where('source','==','caisse').onSnapshot((snap)=>{
    const o = {}; snap.forEach(d=>{ o[d.id] = { id:d.id, ...d.data() }; });
    ca_retraitDocs = o; ca_retraitReady = true;
  }, (err)=>console.warn('Retraits caisse', err));
}catch(e){ console.warn(e); }
}

function ca_retraitId(date, lineId){ return 'caisse_' + date + '_' + lineId; }
function ca_lineLocked(key, id){
  if(key !== 'sorties') return false;
  const d = ca_retraitDocs[ca_retraitId(ca_session.date, id)];
  if(d && d.statut === 'confirme'){
    alert('Ce retrait a déjà été confirmé comme reçu par le gérant (rubrique Dépenses). Il ne peut plus être modifié ni supprimé ici.');
    return true;
  }
  return false;
}
// Appelé à chaque enregistrement de la journée : crée / met à jour / retire les entrées EN ATTENTE.
function ca_syncNow(){
  if(!ca_retraitReady){ ca_setSyncLabel('⚠ Retrait non transmis à Dépenses (accès à « depenses_mouvements » impossible)'); return; }
  ca_syncRetraits(ca_session).catch(e=>{ console.warn('Sync retraits', e); ca_setSyncLabel('⚠ Retrait non transmis à Dépenses'); });
}
async function ca_syncRetraits(sess){
  if(!ca_retraitReady) return;                 // base des retraits pas encore lue : on ne touche à rien
  const date = sess.date, col = db.collection('depenses_mouvements');
  const wanted = (sess.sorties || []).filter(l=>l.motif === 'retrait' && ca_parseNum(l.montant) > 0 && !/soufyane|sofiane/i.test(String(l.note || '')));   // seuls les retraits de Sidahmed partent dans Dépenses
  const keep = new Set(), batch = db.batch(), dels = [];
  let ops = 0, report = null, reportLoaded = false;
  for(const l of wanted){
    const id = ca_retraitId(date, l.id); keep.add(id);
    const ex = ca_retraitDocs[id], m = ca_parseNum(l.montant);
    if(ex && (ex.statut === 'confirme' || ex.statut === 'annule')) continue;
    if(ex && Number(ex.montantCaisse) === m) continue;
    if(!ex){
      if(!reportLoaded){ const r = await col.doc('report_solde').get(); report = r.exists ? r.data() : null; reportLoaded = true; }
      if(report && report.date >= date){ console.warn('Période déjà supprimée dans Dépenses : retrait non recréé', date); continue; }
    }
    const base = ex ? { ...ex } : { id, type:'AppointCaisse', libelle:'Caisse', concept:'Caisse', bouton:'Retrait caisse', source:'caisse', caisseDate:date, caisseLineId:l.id, date, remisPar:(l.par || null), creePar:currentUser, creeLe:new Date().toISOString() };
    batch.set(col.doc(id), { ...base, statut:'attente', montantCaisse:m, montant:m }); ops++;
  }
  Object.values(ca_retraitDocs).forEach(d=>{
    if(d.caisseDate === date && d.statut === 'attente' && !keep.has(d.id)) dels.push(col.doc(d.id));
  });
  if(ops) await batch.commit();
  for(const r of dels) await sup_del(r);   // suppression notée dans l'historique des suppressions
}

/* ---------------- Accès limité « saisie du soir » : début de caisse, sorties (ajout seulement), retenu pour demain ---------------- */
function ca_isLimited(){ return !!(session && !session.isAdmin && session.permissions && session.permissions.caisseLim && !session.permissions.caisse); }
let ca_lim = { dalt:false, debut:'', note:'', sortie:'', rest:'', rnote:'', busy:false, type:'retrait', dest:'', cmt:'', dFirst:null, dConf:false, editV:null, eVal:'', eNote:'', editS:null, eMont:'', eDest:'', eCmt:'' };
let ca_mv = { k:'', montant:'', note:'' };   // bloc « Mouvements de la caisse » (admin + employé)
const CA_MV = [['sidahmed','Sidahmed','r'],['soufyane','Soufyane','r'],['virement','Virement','o'],['nonregle','Non payée','o'],['entree','Entrée diverse','g']];
function ca_mvHtml(){
  const d = ca_mv;
  return `<div class="mv-row">${CA_MV.map(([k,l,c])=>`<button type="button" class="mv-${c}${d.k===k?' on':''}" onclick="ca_mvKind('${k}')">${l}</button>`).join('')}</div>
    <div class="mv-in"><input id="mv-m" class="cg-in" type="text" inputmode="decimal" placeholder="Montant" value="${esc(d.montant)}" oninput="ca_mv.montant=this.value" onkeydown="if(event.key==='Enter')ca_mvAdd()"><input id="mv-n" class="cg-in" type="text" style="font-family:'Inter',sans-serif;" placeholder="Note, remarque ou motif (facultatif)" value="${esc(d.note)}" oninput="ca_mv.note=this.value" onkeydown="if(event.key==='Enter')ca_mvAdd()"><button class="cg-plus" title="Ajouter" onclick="ca_mvAdd()">+</button></div>`;
}
function ca_mvKind(k){ ca_mv.k = k; ca_render(); }
async function ca_mvAdd(){
  const d = ca_mv, m = ca_parseNum(d.montant);
  if(!d.k){ alert('Choisis le type de mouvement.'); return; }
  if(!(m > 0)){ alert('Saisis le montant.'); return; }
  const note = String(d.note || '').trim();
  const line = { id:uid(), montant:String(d.montant).trim().replace(',', '.'), heure:ca_nowHM(), at:new Date().toISOString() };
  let key;
  if(d.k === 'entree'){ key = 'entrees'; line.libelle = note; }
  else {
    key = 'sorties';
    if(d.k === 'sidahmed' || d.k === 'soufyane'){ line.motif = 'retrait'; line.note = d.k === 'sidahmed' ? 'Sidahmed' : 'Soufyane'; if(note) line.remarque = note; }
    else { line.motif = d.k; line.note = note; }
  }
  if(ca_isLimited()){
    if(ca_lim.busy) return;
    if(!currentUser){ askUserName(false); if(!currentUser) return; }
    line.par = currentUser; ca_lim.busy = true;
    try{
      const out = await ca_limTx(c=>({ ...c, [key]:[...(Array.isArray(c[key]) ? c[key] : []), line] }));
      ca_session[key] = out[key]; ca_mv.montant = ''; ca_mv.note = '';
      if(line.motif === 'retrait'){ try{ if(ca_retraitReady) await ca_syncRetraits({ ...out, date:ca_session.date }); }catch(e){ console.warn('Sync retraits', e); } }
    }catch(e){ console.error(e); alert('Erreur : mouvement non enregistré (' + (e.message || e) + '). Réessaie.'); }
    ca_lim.busy = false; ca_render(); return;
  }
  if(!Array.isArray(ca_session[key])) ca_session[key] = [];
  ca_session[key].push(line);
  ca_mv.montant = ''; ca_mv.note = '';
  if(line.motif === 'retrait') ca_syncNow();
  ca_render();
  const el = document.getElementById('mv-m'); if(el) el.focus();
}
const CA_EDIT_MS = 3600000;   // délai de modification / suppression par l'employé : 1 h
function ca_inWindow(at){ const t = Date.parse(at || ''); return !isNaN(t) && (Date.now() - t) <= CA_EDIT_MS && (Date.now() - t) >= -60000; }
function ca_canEditV(v){ const d = ca_allSessions[ca_session.date]; return !!(v && v.par === currentUser && ca_inWindow(v.saisieLe || v.at) && (!v.statut || v.statut === 'attente') && !(d && d.enregistreLe && !d.autoClos)); }
function ca_canEditS(l){
  if(!(l && l.par === currentUser && ca_inWindow(l.at))) return false;
  const d = ca_retraitDocs[ca_retraitId(ca_session.date, l.id)];
  return !(d && (d.statut === 'confirme' || d.statut === 'annule'));
}
async function ca_limTx(mutate){
  const date = ca_session.date, ref = ca_caisseCol.doc(date);
  return db.runTransaction(async (tx)=>{
    const snap = await tx.get(ref);
    const cur = snap.exists ? snap.data() : { date, debutCaisse:ca_session.debutCaisse, entrees:[], totalVentesErp:ca_session.totalVentesErp || '', sorties:[], montantCompte:'', noteValidation:'', debutValidations:[], restant:null, restants:[] };
    const out = mutate({ ...cur });
    if(String(out.totalVentesErp === undefined || out.totalVentesErp === null ? '' : out.totalVentesErp).trim() === '' && String(ca_session.totalVentesErp || '').trim() !== '') out.totalVentesErp = ca_session.totalVentesErp;
    if(String(out.debutCaisse === undefined || out.debutCaisse === null ? '' : out.debutCaisse).trim() === '' && String(ca_session.debutCaisse || '').trim() !== '') out.debutCaisse = ca_session.debutCaisse;
    tx.set(ref, out); return out;
  });
}
async function ca_limReprendre(){   // « Je reprends X DA » : un seul geste, sans recomptage
  const dbt = ca_limDebut(); if(dbt.none) return;
  ca_lim.debut = String(dbt.val); await ca_limValidateDebut();
}
async function ca_limValidateDebut(){
  if(ca_lim.busy) return;
  if(!currentUser){ askUserName(false); if(!currentUser) return; }
  const raw = String(ca_lim.debut).trim(); if(raw === ''){ alert('Saisis le montant que tu comptes dans la caisse.'); return; }
  const dbt = ca_limDebut(); if(dbt.closed){ alert('La clôture du jour est enregistrée : le début est verrouillé.'); return; }
  const m = ca_parseNum(raw), attendu = dbt.val, ecart = dbt.none ? 0 : Math.round((m - attendu) * 100) / 100;
  if(!dbt.dayNone) ca_session.debutCaisse = String(dbt.dayVal);
  const v = { id:uid(), par:currentUser, heure:ca_nowHM(), at:new Date().toISOString(), montant:m, attendu, ecart, theo:Math.round(ca_montantTheorique(ca_session) * 100) / 100, premier:!(ca_session.debutValidations || []).some(x=>x.par !== currentUser && !x.tardive) && !ca_restantsList(ca_session).length, note:'' };
  ca_lim.busy = true;
  try{
    const out = await ca_limTx(c=>{ const o = { ...c, debutValidations:[...(Array.isArray(c.debutValidations) ? c.debutValidations : []), v] }; if(c.autoClos){ delete o.enregistreLe; delete o.enregistreParEn; o.autoClos = false; } return o; });
    if(out.autoClos === false){ ca_session.enregistreLe = undefined; ca_session.enregistreParEn = undefined; ca_session.autoClos = false; }
    ca_session.debutValidations = out.debutValidations; ca_lim.debut = ''; ca_lim.note = ''; ca_lim.dFirst = null; ca_lim.dConf = false; ca_lim.dalt = false;
  }catch(e){ console.error(e); alert('Erreur : validation non enregistrée (' + (e.message || e) + '). Réessaie.'); }
  ca_lim.busy = false; ca_render();
}
function ca_limEditV(id){ const v = (ca_session.debutValidations || []).find(x=>x.id === id); if(!v) return; ca_lim.editV = id; ca_lim.eVal = String(v.montant); ca_lim.eNote = v.note || ''; ca_render(); }
function ca_limCancelV(){ ca_lim.editV = null; ca_render(); }
async function ca_limSaveV(id){
  if(ca_lim.busy) return;
  const v0 = (ca_session.debutValidations || []).find(x=>x.id === id); if(!v0) return;
  const raw = String(ca_lim.eVal).trim(); if(raw === ''){ alert('Saisis le montant.'); return; }
  const m = ca_parseNum(raw), attendu = ca_parseNum(v0.attendu), ecart = Math.round((m - attendu) * 100) / 100, diff = Math.abs(ecart) > 0.004, note = String(ca_lim.eNote || '').trim();
  ca_lim.busy = true;
  try{
    const out = await ca_limTx(c=>{
      const list = Array.isArray(c.debutValidations) ? c.debutValidations : [], cur = list.find(x=>x.id === id);
      if(!ca_canEditV(cur)) throw new Error('délai d’1 h dépassé ou ligne introuvable');
      return { ...c, debutValidations:list.map(x=>{ if(x.id !== id) return x; const y = { ...x, montant:m, ecart, modifieLe:new Date().toISOString() }; delete y.statut; return y; }) };
    });
    ca_session.debutValidations = out.debutValidations; ca_lim.editV = null;
  }catch(e){ console.error(e); alert('Modification impossible : ' + (e.message || e)); }
  ca_lim.busy = false; ca_render();
}
async function ca_limDelV(id){
  if(ca_lim.busy) return;
  if(!confirm('Supprimer cette validation du début de caisse ?')) return;
  ca_lim.busy = true;
  try{
    const out = await ca_limTx(c=>{
      const list = Array.isArray(c.debutValidations) ? c.debutValidations : [], cur = list.find(x=>x.id === id);
      if(!ca_canEditV(cur)) throw new Error('délai d’1 h dépassé ou ligne introuvable');
      return { ...c, debutValidations:list.filter(x=>x.id !== id) };
    });
    ca_session.debutValidations = out.debutValidations; ca_lim.editV = null;
  }catch(e){ console.error(e); alert('Suppression impossible : ' + (e.message || e)); }
  ca_lim.busy = false; ca_render();
}
function ca_limFind(id){ for(const key of ['sorties','entrees']){ const l = (ca_session[key] || []).find(x=>x.id === id); if(l) return { key, l }; } return null; }
function ca_limEditS(id){ const f = ca_limFind(id); if(!f) return; const l = f.l, isR = f.key === 'sorties' && l.motif === 'retrait'; ca_lim.editS = id; ca_lim.eMont = String(l.montant); ca_lim.eDest = isR ? (l.note || '') : ''; ca_lim.eCmt = isR ? (l.remarque || '') : f.key === 'entrees' ? (l.libelle || '') : (l.note || ''); ca_render(); }
function ca_limCancelS(){ ca_lim.editS = null; ca_render(); }
function ca_limEDest(d){ ca_lim.eDest = d; ca_render(); }
async function ca_limSaveS(id){
  if(ca_lim.busy) return;
  const f = ca_limFind(id); if(!f) return;
  const m = ca_parseNum(ca_lim.eMont); if(!(m > 0)){ alert('Saisis le montant.'); return; }
  const key = f.key, isR = key === 'sorties' && f.l.motif === 'retrait', cmt = String(ca_lim.eCmt || '').trim();
  if(isR && !ca_lim.eDest){ alert('Choisis Sidahmed ou Soufyane.'); return; }
  const montant = String(ca_lim.eMont).trim().replace(',', '.');
  const patch = isR ? { note:ca_lim.eDest, remarque:cmt } : key === 'entrees' ? { libelle:cmt } : { note:cmt };
  ca_lim.busy = true;
  try{
    const out = await ca_limTx(c=>{
      const list = Array.isArray(c[key]) ? c[key] : [], cur = list.find(x=>x.id === id);
      if(!ca_canEditS(cur)) throw new Error('délai d’1 h dépassé, ligne déjà confirmée ou introuvable');
      return { ...c, [key]:list.map(x=>x.id === id ? { ...x, montant, ...patch, modifieLe:new Date().toISOString() } : x) };
    });
    ca_session[key] = out[key]; ca_lim.editS = null;
    if(key === 'sorties'){ try{ if(ca_retraitReady) await ca_syncRetraits({ ...out, date:ca_session.date }); }catch(e){ console.warn('Sync retraits', e); } }
  }catch(e){ console.error(e); alert('Modification impossible : ' + (e.message || e)); }
  ca_lim.busy = false; ca_render();
}
async function ca_limDelS(id){
  if(ca_lim.busy) return;
  const f = ca_limFind(id); if(!f) return;
  if(!confirm('Supprimer ce mouvement ?')) return;
  const key = f.key;
  ca_lim.busy = true;
  try{
    const out = await ca_limTx(c=>{
      const list = Array.isArray(c[key]) ? c[key] : [], cur = list.find(x=>x.id === id);
      if(!ca_canEditS(cur)) throw new Error('délai d’1 h dépassé, ligne déjà confirmée ou introuvable');
      return { ...c, [key]:list.filter(x=>x.id !== id) };
    });
    ca_session[key] = out[key]; ca_lim.editS = null;
    if(key === 'sorties'){ try{ if(ca_retraitReady) await ca_syncRetraits({ ...out, date:ca_session.date }); }catch(e){ console.warn('Sync retraits', e); } }
  }catch(e){ console.error(e); alert('Suppression impossible : ' + (e.message || e)); }
  ca_lim.busy = false; ca_render();
}
/* Début de caisse attendu (accès limité) : calculé à l'affichage, jamais « 0 » par défaut */
function ca_limDebut(){
  const e = ca_debutEff(ca_session.date), closed = !!(ca_allSessions[ca_session.date] && ca_allSessions[ca_session.date].enregistreLe && !ca_allSessions[ca_session.date].autoClos);
  const base = { dayVal:e.val, dayNone:!!e.none, closed };
  const rs = ca_restantsList(ca_session).filter(r=>r.statut !== 'refuse');
  const dvs = (ca_session.debutValidations || []).filter(x=>!x.tardive).sort(ca_cmpAt), P = dvs.length ? dvs[dvs.length - 1] : null;   // poste le plus récent
  const fromR = (r)=>({ ...base, val:ca_parseNum(r.montant), src:null, from:{ par:r.par || '', heure:r.heure || '' }, manuel:false, none:false });
  if(P){
    const rP = rs.find(r=>r.vid === P.id);
    if(rP) return fromR(rP);   // le début = le reste de l'employé précédent
    if(P.par !== currentUser){   // le dernier poste n'est pas clôturé : on estime ce qui doit être en caisse
      const s2 = e.none ? ca_session : { ...ca_session, debutCaisse:String(e.val) };
      return { ...base, val:Math.round(ca_montantTheorique(s2) * 100) / 100, src:null, from:null, est:P.par || '', manuel:false, none:false };
    }
  }
  if(rs.length) return fromR(rs[rs.length - 1]);
  return { ...base, val:e.val, src:(e.src === 'report' ? e.prevDate : null), from:null, manuel:e.src === 'manuel', none:!!e.none };
}
function ca_cmpAt(a, b){ return String(a.at || '').localeCompare(String(b.at || '')); }
function ca_restantsList(s){   // toutes les fins de session de la journée (une par employé), de la plus ancienne à la plus récente
  const a = Array.isArray(s.restants) ? s.restants : [];
  if(a.length) return a.slice().sort(ca_cmpAt);
  return s.restant ? [{ ...s.restant, id:s.restant.id || 'legacy' }] : [];
}
function ca_myPoste(){   // mon dernier début de caisse validé aujourd'hui
  const l = (ca_session.debutValidations || []).filter(v=>v.par === currentUser && !v.tardive).sort(ca_cmpAt);
  return l.length ? l[l.length - 1] : null;
}
function ca_myRestant(){   // ma fin de session pour ce poste
  const v = ca_myPoste(), vid = v ? v.id : null;
  const l = ca_restantsList(ca_session).filter(r=>r.par === currentUser && (r.vid || null) === vid);
  return l.length ? l[l.length - 1] : null;
}
function ca_repris(){   // un autre employé a déjà repris la caisse après moi : son début vaut clôture de mon poste
  const v = ca_myPoste(); if(!v || ca_myRestant()) return null;
  return (ca_session.debutValidations || []).filter(x=>!x.tardive && x.par !== currentUser && String(x.at || '') > String(v.at || '')).sort(ca_cmpAt)[0] || null;
}
function ca_unclosedOthers(){   // postes d'autres employés dont la fin de caisse n'a pas été validée
  const rs = ca_restantsList(ca_session), last = {};
  (ca_session.debutValidations || []).slice().sort(ca_cmpAt).forEach(v=>{ if(!v.tardive) last[v.par || ''] = v; });
  return Object.values(last).filter(v=>v.par !== currentUser && v.statut !== 'refuse' && !rs.some(r=>r.vid === v.id));
}
/* Montant attendu à la fin de MON poste : ce que j'ai trouvé au début + ce qui s'est passé depuis (ventes en espèces, sorties) */
function ca_restantAttendu(){
  const t0 = ca_montantTheorique(ca_session), v = ca_myPoste(), rnd = (x)=>Math.round(x * 100) / 100, okT = (x)=>x !== undefined && x !== null && !isNaN(Number(x));
  if(v && okT(v.theo)){
    const base = v.statut === 'refuse' ? ca_parseNum(v.attendu) : ca_parseNum(v.montant);
    return rnd(base + t0 - Number(v.theo));
  }
  return rnd(t0);
}
function ca_ecartBand(att, m){   // bandeau d'état de l'écart (vert : correct ou toléré, rouge : écart à vérifier)
  const ec = Math.round((m - att) * 100) / 100, a = Math.abs(ec), diff = a > 0.004, bad = diff, col = !diff ? 'var(--moss)' : ec > 0 ? 'var(--amber)' : 'var(--rust)', bg = !diff ? 'var(--moss-bg)' : ec > 0 ? 'var(--amber-bg)' : 'var(--rust-bg)';   // en trop : orange, en moins : rouge
  const txt = !diff ? '✓ Caisse correcte — aucun écart' : (bad ? '⚠ Écart de ' : '✓ Écart de ') + ca_fmtMoney(a) + (ec < 0 ? ' en moins' : ' en trop');
  return `<div style="border-left:3px solid ${col};background:${bg};border-radius:0;padding:9px 12px;"><div style="font-weight:700;font-size:14px;color:${col};">${txt}</div><div style="font-size:11.5px;color:var(--ink-muted);margin-top:2px;">Attendu ${ca_fmtMoney(att)} · compté ${ca_fmtMoney(m)}</div></div>`;
}
async function ca_limSubmitRestant(){
  if(ca_lim.busy) return;
  if(!currentUser){ askUserName(false); if(!currentUser) return; }
  const raw = String(ca_lim.rest).trim(); if(raw === ''){ alert('Saisis le montant qui reste dans la caisse.'); return; }
  if(ca_repris()){ alert('Un autre employé a déjà repris la caisse : son début vaut clôture de ton poste.'); return; }
  const m = ca_parseNum(raw), v = ca_myPoste(), prev = ca_myRestant();
  const attendu = ca_restantAttendu(), ecart = Math.round((m - attendu) * 100) / 100, note = String(ca_lim.rnote || '').trim(), at = new Date().toISOString(), heure = ca_nowHM();
  const r = { id:(prev && prev.id && prev.id !== 'legacy') ? prev.id : uid(), vid:v ? v.id : null, par:currentUser, heure, at, montant:m, attendu, ecart, note, statut:'valide', auto:true };
  ca_lim.busy = true;
  try{
    const out = await ca_limTx(c=>{
      let list = Array.isArray(c.restants) ? c.restants.slice() : [];
      if(!list.length && c.restant) list = [{ ...c.restant, id:c.restant.id || 'legacy' }];
      list = list.filter(x=>x.id !== r.id); list.push(r);
      const last = list.slice().sort(ca_cmpAt).pop();
      const o = { ...c, restants:list, restant:last, ...(last.id === r.id ? { montantCompte:String(m), restantCorrige:null } : {}) };
      if(!c.enregistreLe || c.autoClos){ o.enregistreLe = at; o.enregistreParEn = currentUser; o.autoClos = true; }
      return o;
    });
    ca_session.restants = out.restants; ca_session.restant = out.restant; if(out.restant && out.restant.id === r.id){ ca_session.montantCompte = String(m); ca_session.restantCorrige = null; }
    if(out.autoClos){ ca_session.enregistreLe = out.enregistreLe; ca_session.enregistreParEn = out.enregistreParEn; ca_session.autoClos = true; }
    ca_lim.rest = ''; ca_lim.rnote = '';
  }catch(e){ console.error(e); alert('Erreur : montant non enregistré (' + (e.message || e) + '). Réessaie.'); }
  ca_lim.busy = false; ca_render();
}
async function ca_restantDecide(id, ok){
  const r = ca_restantsList(ca_session).find(x=>x.id === id); if(!r || r.statut !== 'attente') return;
  if(!ok && !confirm('Refuser ce montant ? L’employé devra recompter et renvoyer.')) return;
  const nr = { ...r, statut:ok ? 'valide' : 'refuse', decidePar:currentUser || '', decideLe:ca_nowHM() };
  try{
    const out = await ca_limTx(c=>{
      let list = Array.isArray(c.restants) ? c.restants.slice() : [];
      if(!list.length && c.restant) list = [{ ...c.restant, id:c.restant.id || 'legacy' }];
      list = list.map(x=>x.id === id ? nr : x);
      const last = list.slice().sort(ca_cmpAt).pop();
      return { ...c, restants:list, restant:last, ...(ok && last && last.id === id ? { montantCompte:String(r.montant) } : {}) };
    });
    ca_session.restants = out.restants; ca_session.restant = out.restant; if(ok && out.restant && out.restant.id === id) ca_session.montantCompte = String(r.montant);
  }catch(e){ console.error(e); alert('Erreur : décision non enregistrée (' + (e.message || e) + ').'); }
  ca_render();
}
function ca_restantStatusHtml(r){
  if(!r) return '';
  const ec = Number(r.ecart) || 0, ecs = Math.abs(ec) > 0.004 ? ' (écart ' + (ec > 0 ? '+' : '') + ca_fmtMoney(ec) + ')' : '';
  if(r.statut === 'valide') return '';   // le bandeau vert « Caisse correcte » suffit
  if(false) return `<div class="cg-sub"><span style="color:var(--moss);">✓</span> Validé${r.decidePar ? ' par ' + esc(r.decidePar) : ''} à ${esc(r.decideLe || r.heure || '')} : ${ca_fmtMoney(r.montant)}${ecs}</div>`;
  if(r.statut === 'refuse') return `<div style="border-left:3px solid var(--rust);background:var(--rust-bg);padding:8px 12px;font-size:12.5px;color:var(--rust);">✕ Refusé par ${esc(r.decidePar || 'l’admin')} : ${ca_fmtMoney(r.montant)}${ecs}. Recompte et renvoie.</div>`;
  return `<div style="border-left:3px solid var(--amber);background:var(--amber-bg);padding:8px 12px;font-size:12.5px;color:var(--amber);">⏳ En attente de validation de l’admin : ${ca_fmtMoney(r.montant)}${ecs}</div>`;
}
/* Admin : passations de la journée (qui a tenu la caisse, de quand à quand) + fins de session à valider */
async function ca_debutDelete(id){   // admin : supprime une saisie tardive de début de caisse
  if(!ca_isAdminNow()) return;
  const v = (ca_session.debutValidations || []).find(x=>x.id === id); if(!v || !v.tardive) return;
  if(!confirm('Supprimer la saisie de début de ' + (v.par || '') + ' (' + ca_fmtMoney(v.montant) + ', ' + (v.heure || '') + ') ?')) return;
  try{
    const out = await ca_limTx(c=>({ ...c, debutValidations:(Array.isArray(c.debutValidations) ? c.debutValidations : []).filter(x=>x.id !== id) }));
    ca_session.debutValidations = out.debutValidations;
  }catch(e){ console.error(e); alert('Erreur : suppression impossible (' + (e.message || e) + ').'); }
  ca_render();
}
function ca_isAdminNow(){ return !!(session && session.isAdmin); }
async function ca_restantDelete(id){   // admin : supprime une fin de session (ex. saisie tardive erronée)
  if(!ca_isAdminNow()) return;
  const r = ca_restantsList(ca_session).find(x=>x.id === id); if(!r) return;
  if(!confirm('Supprimer la clôture de ' + (r.par || '') + ' (' + ca_fmtMoney(r.montant) + ', ' + (r.heure || '') + ') ?\nLe début de la personne suivante sera recalculé.')) return;
  try{
    const out = await ca_limTx(c=>{
      let list = Array.isArray(c.restants) ? c.restants.slice() : [];
      if(!list.length && c.restant) list = [{ ...c.restant, id:c.restant.id || 'legacy' }];
      list = list.filter(x=>x.id !== id);
      const lastAny = list.slice().sort(ca_cmpAt).pop() || null, lastOk = list.filter(x=>x.statut === 'valide').sort(ca_cmpAt).pop() || null;
      const mc = (r.statut === 'valide' && String(c.montantCompte) === String(r.montant)) ? (lastOk ? String(lastOk.montant) : '') : c.montantCompte;
      return { ...c, restants:list, restant:lastAny, montantCompte:mc };
    });
    ca_session.restants = out.restants; ca_session.restant = out.restant || null; ca_session.montantCompte = out.montantCompte !== undefined ? out.montantCompte : '';
  }catch(e){ console.error(e); alert('Erreur : suppression impossible (' + (e.message || e) + ').'); }
  ca_render();
}
async function ca_rouvrirJournee(){   // admin : rouvre une journée clôturée (les saisies sont conservées)
  if(!ca_isAdminNow()) return;
  const date = ca_session.date, ex = ca_allSessions[date]; if(!(ex && ex.enregistreLe)) return;
  if(!confirm('Rouvrir la journée du ' + fmtDateShort(date) + ' ?\nLes saisies sont conservées. Les employés pourront à nouveau valider leur début. Tu pourras clôturer de nouveau ensuite.')) return;
  try{
    await ca_limTx(c=>{ const o = { ...c }; delete o.enregistreLe; delete o.enregistreParEn; o.autoClos = false; return o; });
    ca_session.enregistreLe = undefined; ca_session.enregistreParEn = undefined; ca_session.autoClos = false;
  }catch(e){ console.error(e); alert('Erreur : la journée n’a pas été rouverte (' + (e.message || e) + ').'); }
  ca_render();
}
let ca_ctlMenu = false;
function ca_ctlToggle(){ ca_ctlMenu = !ca_ctlMenu; ca_render(); }
function ca_ctlPending(){ return (ca_session.debutValidations || []).filter(v=>v.statut === 'attente').length + ca_restantsList(ca_session).filter(r=>r.statut === 'attente').length; }
async function ca_toutValider(){   // admin : valide en une fois toutes les saisies en attente
  if(!ca_isAdminNow()) return;
  const iso = new Date().toISOString(), hm = ca_nowHM();
  try{
    const out = await ca_limTx(c=>{
      const dv = (Array.isArray(c.debutValidations) ? c.debutValidations : []).map(v=>v.statut === 'attente' ? { ...v, statut:'valide', decidePar:currentUser || '', decideLe:iso } : v);
      let list = Array.isArray(c.restants) ? c.restants.slice() : [];
      if(!list.length && c.restant) list = [{ ...c.restant, id:c.restant.id || 'legacy' }];
      list = list.map(r=>r.statut === 'attente' ? { ...r, statut:'valide', decidePar:currentUser || '', decideLe:hm } : r);
      const last = list.slice().sort(ca_cmpAt).pop() || null;
      return { ...c, debutValidations:dv, restants:list, restant:last, ...(last && last.statut === 'valide' ? { montantCompte:String(last.montant) } : {}) };
    });
    ca_session.debutValidations = out.debutValidations; ca_session.restants = out.restants; ca_session.restant = out.restant || null;
    if(out.restant && out.restant.statut === 'valide') ca_session.montantCompte = String(out.restant.montant);
  }catch(e){ console.error(e); alert('Erreur : validation impossible (' + (e.message || e) + ').'); }
  ca_render();
}
/* Admin : contrôle de la journée = qui a tenu la caisse, de quand à quand, avec les écarts, validé en un clic */
function ca_passationsCard(){
  const dvs = (ca_session.debutValidations || []).slice().sort(ca_cmpAt), rs = ca_restantsList(ca_session), closed = !!(ca_allSessions[ca_session.date] && ca_allSessions[ca_session.date].enregistreLe), adm = ca_isAdminNow();
  if(!dvs.length && !rs.length && !closed) return '';
  const M = ca_fmtMoney, mono = "font-family:'JetBrains Mono',monospace;";
  const ecTxt = (e)=>{ const a = Math.abs(e); return a < 0.005 ? '<span style="color:var(--moss);">Aucun écart</span>' : '<span style="color:var(' + (e > 0 ? '--amber' : '--rust') + ');">Écart de ' + M(a) + (e < 0 ? ' en moins' : ' en trop') + '</span>'; };
  const sg = (e)=>(e > 0 ? '+' : '') + M(e);
  const lastOpen = dvs.filter(v=>!v.tardive).pop(), used = new Set();
  const line = '<div style="border-top:1px solid var(--line,#2a312d);padding:7px 0;">';
  const rows = dvs.map(v=>{
    if(v.tardive){
      const pr = rs.filter(x=>x.par !== v.par && x.statut !== 'refuse' && String(x.at || '') < String(v.at || '')).pop(), df = pr ? Math.round((ca_parseNum(v.montant) - ca_parseNum(pr.montant)) * 100) / 100 : 0;
      return `${line}<div style="display:flex;justify-content:space-between;gap:8px;font-size:13px;"><span><b>${esc(v.par || '')}</b> · ${esc(v.heure || '')} <span class="cg-sub">(début saisi en retard à ${esc(v.saisieHeure || '')})</span></span><b style="${mono}">${M(v.montant)}</b></div><div class="cg-sub">${pr ? 'Reste de ' + esc(pr.par || '') + ' : ' + M(pr.montant) + (Math.abs(df) > 0.004 ? ' · <span style="color:var(--rust);">écart de passation ' + sg(df) + '</span>' : ' · identique') : 'Trace pour contrôle'}${v.statut === 'attente' ? ' ⏳' : v.statut === 'refuse' ? ' ✕' : ''}</div></div>`;
    }
    const r = rs.find(x=>x.vid === v.id); if(r) used.add(r.id);
    const nx = r ? null : dvs.find(x=>!x.tardive && x.par !== v.par && String(x.at || '') > String(v.at || ''));   // pas de clôture saisie : le début de l'employé suivant vaut clôture
    const t0 = Date.parse(v.at || '') || 0, t1 = r ? (Date.parse(r.at || '') || Infinity) : nx ? (Date.parse(nx.at || '') || Infinity) : Infinity;
    const rem = (ca_session.sorties || []).filter(l=>{ const lt = Date.parse(l.at || '') || 0; return l.motif === 'retrait' && l.par === v.par && lt >= t0 - 1000 && lt <= t1 + 1000; }).reduce((s,l)=>s + ca_parseNum(l.montant), 0);
    const de = Number(v.ecart) || 0, dTxt = Math.abs(de) > 0.004 ? ' · début : ' + sg(de) : '';
    const right = r ? `<b style="${mono}">${M(r.montant)}</b>` : nx ? `<b style="${mono}">${M(nx.montant)}</b>` : (lastOpen && lastOpen.id === v.id ? '<span style="color:var(--amber);">en cours</span>' : '<span style="color:var(--amber);">⚠ fin non validée</span>');
    const sub = r
      ? (r.attendu === null || r.attendu === undefined ? '<span style="color:var(--amber);">À vérifier (saisie tardive)</span>' : ecTxt(Number(r.ecart) || 0)) + (r.statut === 'attente' ? ' ⏳' : r.statut === 'refuse' ? ' ✕' : '') + ' · remise ' + M(rem) + dTxt
      : 'A repris ' + M(v.montant) + (Math.abs(de) > 0.004 ? ' (écart au début ' + sg(de) + ')' : '') + (nx ? ' · reste repris par ' + esc(nx.par || '') : '') + (rem > 0 ? ' · remise ' + M(rem) : '');
    return `${line}<div style="display:flex;justify-content:space-between;gap:8px;font-size:13px;"><span><b>${esc(v.par || '')}</b> · ${esc(v.heure || '')} → ${r ? esc(r.heure || '') + (r.tardive ? ' <span class="cg-sub">(saisie tardive à ' + esc(r.saisieHeure || '') + ')</span>' : '') : nx ? esc(nx.heure || '') + ' <span class="cg-sub">(repris par ' + esc(nx.par || '') + ')</span>' : ''}</span>${right}</div><div class="cg-sub">${sub}${r && r.note ? ' · « ' + esc(r.note) + ' »' : ''}</div></div>`;
  });
  rs.filter(r=>!used.has(r.id)).forEach(r=>{ rows.push(`${line}<div style="display:flex;justify-content:space-between;gap:8px;font-size:13px;"><span><b>${esc(r.par || '')}</b> · fin ${esc(r.heure || '')}</span><b style="${mono}">${M(r.montant)}</b></div><div class="cg-sub">${r.attendu === null || r.attendu === undefined ? 'À vérifier (saisie tardive)' : ecTxt(Number(r.ecart) || 0)}${r.statut === 'attente' ? ' ⏳' : r.statut === 'refuse' ? ' ✕' : ''}</div></div>`); });
  const pend = ca_ctlPending();
  const menu = (adm && ca_ctlMenu) ? `<div style="border:1px solid var(--line,#2a312d);border-radius:10px;padding:8px;display:flex;flex-direction:column;gap:6px;">
    ${rs.map(r=>`<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:12.5px;"><span>${esc(r.par || '')} · fin ${esc(r.heure || '')}</span><span style="display:flex;gap:6px;">${r.statut === 'attente' ? `<button class="btn ghost small" onclick="ca_restantDecide('${r.id}',false)">Refuser</button>` : ''}<button class="btn ghost small" style="color:var(--rust);" onclick="ca_restantDelete('${r.id}')">Supprimer</button></span></div>`).join('')}
    ${dvs.filter(v=>v.tardive).map(v=>`<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:12.5px;"><span>${esc(v.par || '')} · début ${esc(v.heure || '')}</span><span style="display:flex;gap:6px;">${v.statut === 'attente' ? `<button class="btn ghost small" onclick="ca_debutDecide('${v.id}',false)">Refuser</button>` : ''}<button class="btn ghost small" style="color:var(--rust);" onclick="ca_debutDelete('${v.id}')">Supprimer</button></span></div>`).join('')}
    ${closed ? `<button class="btn ghost" style="height:38px;" onclick="ca_rouvrirJournee()">🔓 Rouvrir la journée</button>` : ''}
    ${!rs.length && !dvs.some(v=>v.tardive) && !closed ? '<div class="cg-sub">Rien à modifier.</div>' : ''}
  </div>` : '';
  return `<div class="cg-card" style="margin-bottom:10px;">
    <div style="display:flex;justify-content:space-between;align-items:center;"><div class="cg-t">🔁 Contrôle de la journée</div>${adm ? '<a href="#" style="font-size:22px;line-height:1;color:var(--ink-muted);padding:0 6px;" aria-label="Menu" onclick="ca_ctlToggle();return false;">⋯</a>' : ''}</div>
    ${rows.length ? rows.join('') : '<div class="cg-sub">Aucune passation pour cette journée.</div>'}
    ${menu}
    ${adm ? (pend ? `<button class="btn t-add" style="width:100%;height:42px;" onclick="ca_toutValider()">✓ Tout valider</button>` : (rows.length ? '<div class="cg-sub" style="color:var(--moss);">✓ Tout est validé</div>' : '')) : ''}
  </div>`;
}
function ca_restantAdminCard_ctl(){ return ca_passationsCard(); }
function ca_renderLimited(){
  const today = todayISO();
  if(ca_workingDate !== today){ ca_workingDate = today; const ex = ca_allSessions[today]; ca_session = ex ? ca_normalizeSession(ex, today) : ca_blankSession(today); ca_hist = null; ca_histEdit = null; }
  ca_ensureRpWatch();
  if(ca_rp.loaded && ca_rp.exists) ca_session.totalVentesErp = ca_rp.ca;   // l'employé ne voit pas les ventes, mais le calcul les suit en direct
  const dbt = ca_limDebut(); if(!dbt.dayNone) ca_session.debutCaisse = String(dbt.dayVal);
  const attendu = dbt.val, raw = String(ca_lim.debut).trim(), m = ca_parseNum(raw);
  const mine = (ca_session.debutValidations || []).filter(v=>v.par === currentUser), unc = ca_unclosedOthers(), mySorties = (ca_session.sorties || []).filter(l=>l.par === currentUser);
  const needNote = ca_lim.dConf && raw !== '' && ca_lim.dFirst !== null && m === ca_lim.dFirst;
  const recount = ca_lim.dFirst !== null && !needNote;
  return `
    <div class="ticket" style="padding:10px 12px;"><div class="cg-t">Caisse du jour</div><b>${fmtDateShort(ca_session.date)}</b> <span class="cg-sub">· journée en cours</span></div>
    ${(()=>{
      const pv = ca_myPoste(), active = !!pv && !ca_myRestant() && !ca_repris(), box = (lab, val)=>`<div style="border:1px solid var(--line,#2a312d);background:var(--paper);border-radius:10px;padding:8px 11px;"><div class="cg-sub">${lab}</div><div style="font-size:24px;font-weight:800;color:var(--ink);font-family:'JetBrains Mono',monospace;">${ca_fmtMoney(val)}</div></div>`;
      if(active && ca_lim.editV === pv.id){
        return `<div class="cg-card" style="margin-bottom:10px;"><div class="cg-t">💵 Début de caisse</div>
          <div style="border:1px solid var(--forest);border-radius:10px;padding:8px;display:flex;flex-direction:column;gap:6px;"><div class="cg-sub">Modifier le début de ${esc(pv.heure || '')}</div>
            <input class="cg-in" type="text" inputmode="decimal" value="${esc(ca_lim.eVal)}" oninput="ca_lim.eVal=this.value;ca_render()">
            <div style="display:flex;gap:8px;"><button class="btn t-add" style="flex:1;height:40px;" onclick="ca_limSaveV('${pv.id}')">Enregistrer</button><button class="btn ghost" style="flex:1;height:40px;" onclick="ca_limCancelV()">Annuler</button></div></div>
        </div>`;
      }
      if(active){   // début enregistré : une simple coche, plus aucun message
        const can = ca_canEditV(pv);
        return `<div class="cg-card" style="margin-bottom:10px;"><div class="cg-t" style="display:flex;justify-content:space-between;align-items:center;"><span>💵 Début de caisse</span><span style="display:flex;align-items:center;gap:12px;">${can ? `<a href="#" aria-label="Modifier" style="color:var(--ink-muted);text-decoration:none;font-size:15px;" onclick="ca_limEditV('${pv.id}');return false;">✎</a><a href="#" aria-label="Supprimer" style="color:var(--ink-muted);text-decoration:none;font-size:15px;" onclick="ca_limDelV('${pv.id}');return false;">🗑</a>` : ''}<span style="color:var(--moss);font-size:16px;">✓</span></span></div>
          ${box(esc(pv.heure || ''), ca_parseNum(pv.montant))}
        </div>`;
      }
      const src = dbt.from ? esc(dbt.from.par) + ' a laissé à ' + esc(dbt.from.heure) : dbt.est !== undefined ? 'Estimé (clôture de ' + esc(dbt.est) + ' non validée)' : dbt.src ? 'Clôture du ' + fmtDateShort(dbt.src) : 'Montant attendu';
      return `<div class="cg-card" style="margin-bottom:10px;"><div class="cg-t">💵 Début de caisse</div>
      ${dbt.none ? '<div class="cg-sub">Aucune clôture trouvée : saisis ce que tu comptes.</div>' : `<div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;align-items:stretch;">
        <button class="btn t-save" style="min-height:52px;" onclick="ca_limReprendre()">✓ Je reprends</button>
        <div style="border:1px solid var(--line,#2a312d);background:var(--paper);border-radius:8px;padding:6px 12px;display:flex;flex-direction:column;justify-content:center;"><div class="cg-sub">${src}</div><div style="font-size:20px;font-weight:800;color:var(--ink);font-family:'JetBrains Mono',monospace;">${ca_fmtMoney(attendu)}</div></div>
      </div>`}
      <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;align-items:stretch;">
        <button class="btn t-del" style="min-height:52px;" onclick="ca_limValidateDebut()">Le montant est différent</button>
        <input id="lim-debut" class="cg-in" type="text" inputmode="decimal" placeholder="Montant que tu comptes" value="${esc(ca_lim.debut)}" oninput="ca_lim.debut=this.value" onkeydown="if(event.key==='Enter')ca_limValidateDebut()">
      </div>
    </div>`;
    })()}
    <div class="cg-card" style="margin-bottom:10px;">
      <div class="cg-t">⇅ Mouvements de la caisse</div>
      ${ca_mvHtml()}
      ${(()=>{
        const mine = [...(ca_session.sorties || []).filter(l=>l.par === currentUser).map(l=>({ l, key:'sorties' })), ...(ca_session.entrees || []).filter(l=>l.par === currentUser).map(l=>({ l, key:'entrees' }))].sort((x,y)=>String(x.l.at || '').localeCompare(String(y.l.at || '')));
        if(!mine.length) return '';
        return `<div>${mine.map(({ l, key })=>{
          const isE = key === 'entrees', isR = !isE && l.motif === 'retrait';
          const lab = isE ? 'Entrée diverse' : l.motif === 'virement' ? 'Virement' : l.motif === 'nonregle' ? 'Non payée' : 'Remise → ' + esc(l.note || '');
          const col = isE ? 'var(--moss)' : isR ? 'var(--rust)' : 'var(--amber)';
          const txt = isE ? (l.libelle || '') : isR ? (l.remarque || '') : (l.note || '');
          if(ca_lim.editS === l.id){
            return `<div style="border:1px solid var(--forest);border-radius:10px;padding:8px;display:flex;flex-direction:column;gap:6px;margin-top:6px;"><div class="cg-sub">Modifier : ${lab}</div>
              ${isR ? `<div class="cl-dest">${['Sidahmed','Soufyane'].map(n=>`<button type="button" class="${ca_lim.eDest===n?'on':''}" onclick="ca_limEDest('${n}')">${n}</button>`).join('')}</div>` : ''}
              <input class="cg-in" type="text" inputmode="decimal" value="${esc(ca_lim.eMont)}" oninput="ca_lim.eMont=this.value">
              <input class="cg-in" type="text" style="font-family:'Inter',sans-serif;" placeholder="Note, remarque ou motif (facultatif)" value="${esc(ca_lim.eCmt)}" oninput="ca_lim.eCmt=this.value">
              <div style="display:flex;gap:8px;"><button class="btn t-add" style="flex:1;height:40px;" onclick="ca_limSaveS('${l.id}')">Enregistrer</button><button class="btn ghost" style="flex:1;height:40px;" onclick="ca_limCancelS()">Annuler</button></div></div>`;
          }
          const can = ca_canEditS(l);
          return `<div class="cl-ln"><div style="color:${col};">${lab}<small>${esc(l.heure || '')}${l.par ? ' · ' + esc(l.par) : ''}${txt ? ' · ' + esc(txt) : ''}</small>${can ? `<span style="display:flex;gap:8px;margin-top:4px;"><button class="btn ghost small" onclick="ca_limEditS('${l.id}')">✎ Modifier</button><button class="btn ghost small" style="color:var(--rust);" onclick="ca_limDelS('${l.id}')">🗑 Supprimer</button></span>` : ''}</div><b class="mono" style="color:${col};">${ca_fmtMoney(ca_parseNum(l.montant))}</b></div>`;
        }).join('')}</div><div class="cg-sub" style="font-size:10.5px;">Tes lignes sont modifiables pendant 1 h après leur saisie.</div>`;
      })()}
    </div>
    ${(()=>{
      const myR = ca_myRestant(), rep = ca_repris(), att = ca_restantAttendu(), rr = String(ca_lim.rest).trim(), rm = ca_parseNum(rr), rec = rr === '' ? null : Math.round((rm - att) * 100) / 100;
      if(rep) return '';   // un autre employé a repris la caisse : son début vaut clôture de ce poste
      if(myR && myR.statut !== 'refuse'){   // poste terminé : il ne reste que le bandeau d'état (un refus de l'admin rouvre la saisie)
        const sans = myR.tardive || myR.attendu === null || myR.attendu === undefined || myR.ecart === null || myR.ecart === undefined;
        return `<div class="cg-card" style="margin-bottom:10px;">
      <div class="cg-t">🧮 Montant restant en caisse</div>
      ${sans ? (myR.statut === 'valide' ? ca_ecartBand(myR.montant, myR.montant) : '') : ca_ecartBand(myR.attendu, myR.montant)}${ca_restantStatusHtml(myR)}
    </div>`;
      }
      return `<div class="cg-card" style="margin-bottom:10px;">
      <div class="cg-t">🧮 Montant restant en caisse</div>
      <input id="lim-rest" class="cg-in" type="text" inputmode="decimal" placeholder="Montant que tu comptes" value="${esc(ca_lim.rest)}" oninput="ca_lim.rest=this.value;ca_render()">
      ${rec !== null ? ca_ecartBand(att, rm) : ''}
      <input id="lim-rnote" class="cg-in" type="text" style="font-family:'Inter',sans-serif;" placeholder="Commentaire (facultatif)" value="${esc(ca_lim.rnote)}" oninput="ca_lim.rnote=this.value">
      ${myR ? ca_restantStatusHtml(myR) : ''}
    </div>
    <button class="btn t-close" style="width:100%;height:48px;margin-top:2px;" onclick="ca_limSubmitRestant()">Terminer mon poste</button>`; })()}`;
}

async function ca_saveSession(){
  if(!currentUser){ askUserName(false); if(!currentUser) return; }
  try{
    ca_setSyncLabel('Enregistrement…');
    const { debutCaisseAuto, debutCaisseManuel, ...cleanSession } = ca_session;
    const saved = { ...cleanSession, autoClos:false, enregistreParEn: currentUser, enregistreLe: new Date().toISOString() };
    await ca_caisseCol.doc(ca_session.date).set(saved);
    try{ await ca_syncRetraits(saved); }catch(e){ console.warn('Sync retraits', e); }
    ca_allSessions = { ...ca_allSessions, [ca_session.date]: saved };
    ca_setSyncLabel('✓ Synchronisé');
    ca_render();
    alert('Clôture du '+fmtDateShort(ca_session.date)+' enregistrée.');
  }catch(e){
    console.warn(e);
    ca_setSyncLabel('⚠ Échec de la sauvegarde');
    alert('⚠ Échec de la sauvegarde de la clôture. Réessaie.');
  }
}
async function ca_deleteSession(date){
  if(Object.values(ca_retraitDocs).some(d=>d.caisseDate===date && d.statut==='confirme')){ alert('Cette journée contient un retrait déjà confirmé comme reçu par le gérant (Dépenses) : elle ne peut pas être supprimée.'); return; }
  if(!confirm('Supprimer définitivement la clôture du '+fmtDateShort(date)+' ?')) return;
  try{ await sup_del(ca_caisseCol.doc(date)); }catch(e){ console.warn(e); }
}

/* ---------------- Render ---------------- */
function ca_render(){
  const active = document.activeElement;
  const activeId = (active && active.id) ? active.id : null;
  let selStart=null, selEnd=null;
  if(active && typeof active.selectionStart === 'number'){
    selStart = active.selectionStart; selEnd = active.selectionEnd;
  }
  const scrollY = window.scrollY;
  ca_renderTabs();
  const main = document.getElementById('caisse-main');
  if(ca_isLimited()) main.innerHTML = ca_renderLimited();
  else if(ca_currentTab==='caisse') main.innerHTML = ca_renderCaisseTab();
  else main.innerHTML = ca_renderHistoriqueTab();
  if(activeId){
    const el = document.getElementById(activeId);
    if(el){
      el.focus();
      if(selStart!=null && el.setSelectionRange){
        try{ el.setSelectionRange(selStart, selEnd); }catch(e){}
      }
    }
  }
  window.scrollTo(0, scrollY);
}
function ca_setTab(t){ ca_currentTab = t; ca_render(); }

function ca_renderTabs(){
  const tabs = [
    {id:'caisse', label:'Caisse du jour'},
    {id:'historique', label:'Historique'},
  ];
  if(ca_isLimited()){ document.getElementById('caisse-tabs').innerHTML = ''; return; }
  document.getElementById('caisse-tabs').innerHTML = tabs.map(t=>`
    <button class="${ca_currentTab===t.id?'active':''}" onclick="ca_setTab('${t.id}')">${esc(t.label)}</button>
  `).join('');
}

function ca_renderStatusBanner(existing, ecart){
  const compte = ca_session.montantCompte !== '' && ca_session.montantCompte !== undefined && ca_session.montantCompte !== null;
  let color = '#F59E0B', bg = '#2A1D08', text = 'Comptage non renseigné', icon = '⏳';
  if(compte){
    if(ecart !== null && Math.abs(ecart) < 0.01){ color='#22C55E'; bg='#0F2A1A'; text='Caisse correcte — aucun écart'; icon='✓'; }
    else { color='#F87171'; bg='#2A0F13'; text='Écart détecté — à vérifier avec le caissier'; icon='⚠'; }
  }
  const muted = compte ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.5)';
  return `
    <div class="ticket" style="background:${bg};border:1.5px solid ${color};">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="font-size:20px;color:${color};font-weight:700;">${icon}</span>
          <div>
            <div style="font-weight:700;font-size:14px;color:${color};">${text}</div>
            <div style="font-size:11.5px;color:${muted};margin-top:2px;">${fmtDateShort(ca_session.date)}${existing && existing.enregistreParEn ? ' · enregistrée par '+esc(existing.enregistreParEn) : ''}</div>
          </div>
        </div>
        ${compte && ecart!==null ? `<div style="text-align:right;"><div style="font-size:11px;color:${muted};">Écart</div><div style="font-weight:800;font-size:18px;color:${color};">${ecart>0?'+':''}${ca_fmtMoney(ecart)}</div></div>` : ''}
      </div>
    </div>`;
}

/* ---------- Saisie : brouillons, ajout, historique ---------- */
function ca_nowHM(){ const d = new Date(); return String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0'); }
let ca_histDate = null, ca_histQ = '', ca_histMenu = null;
function ca_openHist(k){ ca_hist = k; ca_histEdit = null; ca_histDate = null; ca_histQ = ''; ca_histMenu = null; ca_render(); }
function ca_histNav(d){ const cur = ca_histDate || ca_session.date, dt = new Date(cur + 'T12:00:00'); dt.setDate(dt.getDate() + d); ca_histDate = toLocalISO(dt); ca_histEdit = null; ca_histMenu = null; ca_render(); }
function ca_histSearch(v){ ca_histQ = v; ca_render(); }
function ca_histMenuToggle(id){ ca_histMenu = (ca_histMenu === id) ? null : id; ca_render(); }
function ca_closeHist(){ ca_hist = null; ca_histEdit = null; ca_render(); }
function ca_editHist(id){ ca_histEdit = (ca_histEdit === id) ? null : id; ca_histMenu = null; ca_render(); }
function ca_delHist(id){
  const key = (ca_session.sorties || []).some(l=>l.id === id) ? 'sorties' : 'entrees';
  if(ca_lineLocked(key, id)) return;
  if(!confirm('Supprimer cette ligne ?')) return;
  ca_removeLine(key, id);
}
function ca_removeLine(key, id){
  if(ca_lineLocked(key, id)) return;
  if(!Array.isArray(ca_session[key])) ca_session[key] = [];
  ca_session[key] = ca_session[key].filter(l=>l.id!==id);
  if(key === 'sorties') ca_syncNow();
  ca_render();
}
function ca_updateLine(key, id, field, value){
  if(ca_lineLocked(key, id)){ ca_render(); return; }
  if(!Array.isArray(ca_session[key])) ca_session[key] = [];
  const line = ca_session[key].find(l=>l.id===id);
  if(line) line[field] = value;
  if(key === 'sorties') ca_syncNow();
  ca_render();
}
function ca_renderHistModal(){
  if(!ca_hist) return '';
  const vd = ca_histDate || ca_session.date, isWork = (vd === ca_session.date);
  const srcSess = isWork ? ca_session : (ca_allSessions[vd] ? ca_normalizeSession(ca_allSessions[vd], vd) : null);
  const all = srcSess ? [...(srcSess.sorties || []).map(l=>({ l, key:'sorties' })), ...(srcSess.entrees || []).map(l=>({ l, key:'entrees' }))].sort((x,y)=>String(x.l.heure || '').localeCompare(String(y.l.heure || ''))) : [];
  const isR = (r)=>r.key === 'sorties' && r.l.motif === 'retrait';
  const typeOf = (r)=> r.key === 'entrees' ? 'Entrée diverse' : isR(r) ? 'Remise → ' + (r.l.note || '—') : ((CA_SORTIE_MOTIFS.find(m=>m.value===r.l.motif) || {}).label || 'Sortie');
  const fieldOf = (r)=> r.key === 'entrees' ? 'libelle' : isR(r) ? 'remarque' : 'note';
  const colOf = (r)=> r.key === 'entrees' ? 'var(--moss)' : isR(r) ? 'var(--rust)' : 'var(--amber)';
  const q = ca_histQ.trim().toLowerCase();
  const sumS = ca_sumLines(all.filter(r=>r.key === 'sorties').map(r=>r.l)), sumE = ca_sumLines(all.filter(r=>r.key === 'entrees').map(r=>r.l));
  const shown = all.filter(r=>!q || (typeOf(r) + ' ' + (r.l[fieldOf(r)] || '') + ' ' + (r.l.par || '') + ' ' + (r.l.heure || '') + ' ' + r.l.montant).toLowerCase().includes(q));
  const rowHtml = (r)=>{
    const l = r.l, k = r.key, note = (l[fieldOf(r)] || '').trim();
    if(isWork && ca_histEdit === l.id){
      return `<div class="cg-hrow edit">
        <input id="hm-${l.id}" class="cg-in" type="text" inputmode="decimal" value="${esc(l.montant)}" placeholder="Montant" oninput="ca_updateLine('${k}','${l.id}','montant',this.value)">
        ${k === 'sorties' && !isR(r) ? `<select id="ht-${l.id}" class="cg-in" onchange="ca_updateLine('sorties','${l.id}','motif',this.value)">${CA_SORTIE_MOTIFS.filter(m=>m.value !== 'retrait').map(m=>`<option value="${m.value}" ${l.motif===m.value?'selected':''}>${esc(m.label)}</option>`).join('')}</select>` : ''}
        <input id="hn-${l.id}" class="cg-in" type="text" value="${esc(l[fieldOf(r)] || '')}" placeholder="Note, remarque ou motif" oninput="ca_updateLine('${k}','${l.id}','${fieldOf(r)}',this.value)">
        <button class="cg-mini ok" onclick="ca_editHist('${l.id}')">✓ Terminé</button>
      </div>`;
    }
    return `<div class="cg-hrow">
      <div class="cg-hmain"><div style="color:${colOf(r)};">${esc(typeOf(r))}</div><small>${note ? esc(note) : '—'}${l.heure ? ' · ' + esc(l.heure) : ''}${l.par ? ' · par ' + esc(l.par) : ''}</small></div>
      <b style="color:${colOf(r)};">${ca_fmtMoney(ca_parseNum(l.montant))}</b>
      ${isWork ? (ca_histMenu === l.id
        ? `<button class="cg-mini" title="Modifier" onclick="ca_editHist('${l.id}')">✎</button><button class="cg-mini del" title="Supprimer" onclick="ca_delHist('${l.id}')">✕</button>`
        : `<button class="cg-mini" title="Actions" onclick="ca_histMenuToggle('${l.id}')">⋯</button>`) : ''}
    </div>`;
  };
  let rows = '';
  if(!shown.length){
    rows = `<p style="font-size:12.5px;color:var(--ink-muted);margin:10px 0;">${all.length ? 'Aucun résultat pour cette recherche.' : 'Aucun enregistrement pour cette date.'}</p>`;
  } else {
    const groups = {}; shown.forEach(r=>{ const t = typeOf(r); (groups[t] = groups[t] || []).push(r); });
    rows = Object.keys(groups).map(t=>`<div class="cg-gh"><span>${esc(t)} (${groups[t].length})</span><b>${ca_fmtMoney(ca_sumLines(groups[t].map(r=>r.l)))}</b></div>${groups[t].map(rowHtml).join('')}`).join('');
  }
  return `<div class="cg-overlay" onclick="ca_closeHist()"><div class="cg-sheet" onclick="event.stopPropagation()">
    <div style="display:flex;justify-content:space-between;align-items:center;font-weight:700;margin-bottom:6px;"><span>⇅ Historique — Mouvements de la caisse</span><button class="cg-mini xclose" onclick="ca_closeHist()" aria-label="Fermer">✕</button></div>
    <div class="cg-nav"><button class="cg-mini" title="Jour précédent" onclick="ca_histNav(-1)">‹</button><b>${fmtDateShort(vd)}</b><button class="cg-mini" title="Jour suivant" onclick="ca_histNav(1)">›</button></div>
    ${isWork ? '' : `<div style="font-size:11px;color:var(--ink-muted);text-align:center;margin-bottom:4px;">Consultation seule : ouvre ce jour dans « Caisse du jour » pour le modifier.</div>`}
    <div class="cg-card" style="flex-direction:row;justify-content:space-between;align-items:center;margin:8px 0;"><div><div class="cg-t">Sorties du jour</div><div class="cg-big" style="color:var(--rust);">${ca_fmtMoney(sumS)}</div></div><div style="text-align:right;"><div class="cg-t">Entrées du jour</div><div class="cg-big" style="color:var(--moss);">${ca_fmtMoney(sumE)}</div></div></div>
    <input id="hist-q" class="cg-in" type="text" placeholder="🔍 Rechercher (motif, type, montant…)" value="${esc(ca_histQ)}" oninput="ca_histSearch(this.value)" style="margin-bottom:4px;font-family:'Inter',sans-serif;">
    ${rows}
  </div></div>`;
}

/* ---------- Total ventes ERP : repris de Resto Pro (tickets fermés, après remises) ---------- */
function ca_ensureRpWatch(){
  const d = ca_workingDate;
  if(ca_rp.date === d) return;
  if(ca_rp.unsub){ try{ ca_rp.unsub(); }catch(e){} }
  const r = { date:d, unsub:null, loaded:false, exists:false, ca:0, nClosed:0, nOpen:0 };
  ca_rp = r;
  try{
    r.unsub = db.collection('restopro_jours').doc(d).onSnapshot(snap=>{
      if(ca_rp !== r) return;
      r.loaded = true; r.exists = !!snap.exists; r.ca = 0; r.nClosed = 0; r.nOpen = 0;
      if(snap.exists){
        ((snap.data() || {}).tickets || []).forEach(t=>{
          if(t.blo === 'F'){ r.ca += Number(t.ttc) || 0; r.nClosed++; } else { r.nOpen++; }
        });
        r.ca = Math.round(r.ca * 100) / 100;
      }
      ca_erpAutoSync();
      ca_render();
    }, err=>{ console.warn('Caisse / Resto Pro :', err); r.loaded = true; r.exists = false; ca_render(); });
  }catch(e){ console.warn(e); }
}
/* Total ventes ERP de la journée en cours : suit Resto Pro, mis à jour dans la clôture déjà enregistrée, avec un message si le total a changé */
let ca_erpChange = null;   // { date, from, to, heure }
let ca_erpWriting = false;
async function ca_erpAutoSync(){
  try{
    if(typeof ca_isLimited === 'function' && ca_isLimited()) return;
    const d = ca_workingDate, r = ca_rp;
    if(d !== todayISO() || !r || r.date !== d || !r.loaded || !r.exists || ca_erpWriting) return;
    const ex = ca_allSessions[d]; if(!ex) return;
    const prevRaw = (ex.totalVentesErp === undefined || ex.totalVentesErp === null) ? '' : String(ex.totalVentesErp).trim();
    const prev = ca_parseNum(prevRaw);
    if(prevRaw !== '' && Math.abs(r.ca - prev) <= 0.004) return;
    ca_erpWriting = true;
    await ca_caisseCol.doc(d).update({ totalVentesErp:r.ca });
    ca_allSessions = { ...ca_allSessions, [d]: { ...ex, totalVentesErp:r.ca } };
    ca_session.totalVentesErp = r.ca;
    if(prevRaw !== '') ca_erpChange = { date:d, from:prev, to:r.ca, heure:ca_nowHM() };
  }catch(e){ console.warn('Total ERP : mise à jour automatique impossible', e); }
  ca_erpWriting = false;
  try{ ca_render(); }catch(e){}
}
function ca_erpFixHtml(existing){   // admin, journée passée : le total Resto Pro a changé depuis l'enregistrement (ticket fermé ou corrigé après coup)
  if(!existing || !ca_isAdminNow() || ca_workingDate === todayISO()) return '';
  const r = ca_rp; if(!(r && r.loaded && r.exists && r.date === ca_workingDate)) return '';
  const cur = ca_parseNum(existing.totalVentesErp); if(Math.abs(r.ca - cur) <= 0.004) return '';
  return `<div class="ticket" style="border:1.5px solid var(--amber);background:var(--amber-bg);margin-bottom:10px;"><div style="font-weight:700;font-size:14px;color:var(--amber);">🧾 Total ventes Resto Pro à mettre à jour</div><div class="cg-sub" style="margin:4px 0 8px;">Enregistré : ${ca_fmtMoney(cur)} · Resto Pro indique maintenant : <b>${ca_fmtMoney(r.ca)}</b></div><button class="btn t-save" style="height:40px;" onclick="ca_erpApply()">Mettre à jour : ${ca_fmtMoney(r.ca)}</button></div>`;
}
async function ca_erpApply(){
  const d = ca_workingDate, r = ca_rp, ex = ca_allSessions[d]; if(!ex || !r || r.date !== d || !r.loaded || !r.exists || !ca_isAdminNow()) return;
  try{
    await ca_caisseCol.doc(d).update({ totalVentesErp:r.ca });
    ca_allSessions = { ...ca_allSessions, [d]: { ...ex, totalVentesErp:r.ca } };
    ca_session.totalVentesErp = r.ca;
  }catch(e){ console.error(e); alert('Erreur : total non mis à jour (' + (e.message || e) + ').'); }
  ca_render();
}
function ca_erpChangeOk(){ ca_erpChange = null; ca_render(); }
function ca_refreshErp(){
  ca_erpLive = true;
  if(typeof rp_requestSync === 'function'){ try{ rp_requestSync(true); }catch(e){} }
  ca_render();
}
function ca_cgCard(t, body, foot){ return `<div class="cg-card"><div class="cg-t">${t}</div><div class="cg-body">${body}</div><div class="cg-foot">${foot || ''}</div></div>`; }
function ca_erpCard(existing){
  const r = ca_rp;
  const live = !existing || ca_erpLive || ca_workingDate === todayISO();
  if(live && r.loaded && r.exists) ca_session.totalVentesErp = r.ca;
  const refreshBtn = `<button class="cg-link" onclick="ca_refreshErp()">⟳ Actualiser</button>`;
  let body;
  if(!r.loaded){
    body = `<div class="cg-val" style="color:var(--ink-muted);">…</div><div class="cg-sub">Lecture de Resto Pro</div>`;
  } else if(r.exists){
    const diff = (!live) ? Math.abs(r.ca - ca_parseNum(ca_session.totalVentesErp)) : 0;
    body = `<div class="cg-big">${ca_fmtMoney(ca_parseNum(ca_session.totalVentesErp))}</div>
      <div class="cg-sub" style="color:#93C5FD;">Resto Pro · ${r.nClosed} ticket${r.nClosed>1?'s':''} fermé${r.nClosed>1?'s':''}</div>
      ${r.nOpen ? `<div class="cg-sub" style="color:var(--amber);">⚠ ${r.nOpen} ticket${r.nOpen>1?'s':''} non fermé${r.nOpen>1?'s':''}</div>` : ''}
      ${diff > 0.5 ? `<div class="cg-sub" style="color:var(--amber);">⚠ Resto Pro indique maintenant ${ca_fmtMoney(r.ca)}</div>` : ''}
      ${(ca_erpChange && ca_erpChange.date === ca_workingDate) ? `<div style="border:1px solid var(--amber);background:var(--amber-bg);border-radius:8px;padding:8px 10px;font-size:12.5px;color:var(--amber);">⟳ Le total Resto Pro a changé depuis le dernier enregistrement : ${ca_fmtMoney(ca_erpChange.from)} → <b>${ca_fmtMoney(ca_erpChange.to)}</b> (à ${esc(ca_erpChange.heure)}). La clôture a été mise à jour automatiquement.<button class="cg-link" style="margin-left:8px;" onclick="ca_erpChangeOk()">OK</button></div>` : ''}`;
  } else {
    body = `<input id="erp-input" class="cg-in" type="text" inputmode="decimal" value="${esc(ca_session.totalVentesErp)}" placeholder="Montant" oninput="ca_session.totalVentesErp=this.value;ca_render()">
      <div class="cg-sub" style="color:var(--amber);">Pas de données Resto Pro pour ce jour</div>`;
  }
  return ca_cgCard('🧾 Total ventes ERP', body, r.loaded ? refreshBtn : '');
}


/* ---------- Admin : correction du restant, message d'écart du lendemain, liste des mouvements ---------- */
let ca_rEdit = false, ca_rEditVal = '';
async function ca_restantAdminSet(){
  const raw = String(ca_rEditVal).trim(); if(raw === ''){ alert('Saisis le montant restant en caisse.'); return; }
  const m = ca_parseNum(raw), iso = new Date().toISOString(), ok = ca_restantsList(ca_session).filter(r=>r.statut === 'valide').sort(ca_cmpAt), last = ok.length ? ok[ok.length - 1] : null;
  const same = last && Math.abs(m - ca_parseNum(last.montant)) < 0.005;
  try{
    const out = await ca_limTx(c=>({ ...c, montantCompte:String(m), restantCorrige: same || !last ? null : { montant:m, par:currentUser || '', at:iso, avant:ca_parseNum(last.montant), avantPar:last.par || '', avantHeure:last.heure || '' } }));
    ca_session.montantCompte = String(m); ca_session.restantCorrige = out.restantCorrige || null; ca_rEdit = false; ca_rEditVal = '';
  }catch(err){ console.error(err); alert('Erreur : montant non enregistré (' + (err.message || err) + ').'); }
  ca_render();
}
function ca_ecartAlerts(){   // écarts constatés les jours précédents (validés par les employés sans accord), à acquitter avec « Vu »
  const today = todayISO(), M = ca_fmtMoney, out = [];
  Object.keys(ca_allSessions).filter(d=>d < today).sort().forEach(d=>{
    ca_restantsList(ca_allSessions[d]).forEach(r=>{
      const ec = Number(r.ecart);
      if(r.auto && !r.vu && r.statut !== 'refuse' && !isNaN(ec) && Math.abs(ec) > 0.004) out.push({ d, r, ec });
    });
  });
  return out;
}
function ca_ecartAlertsHtml(){
  if(!ca_isAdminNow()) return '';
  const M = ca_fmtMoney;
  return ca_ecartAlerts().map(({ d, r, ec })=>{
    const a = Math.abs(ec), col = ec > 0 ? 'var(--amber)' : 'var(--rust)', bg = ec > 0 ? 'var(--amber-bg)' : 'var(--rust-bg)';
    return `<div class="ticket" style="border-left:3px solid ${col};background:${bg};display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;"><div><div style="font-weight:700;font-size:14px;color:${col};">⚠ Écart du ${fmtDateShort(d)} : ${M(a)} ${ec < 0 ? 'en moins' : 'en trop'}</div><div style="font-size:11.5px;color:var(--ink-muted);margin-top:2px;">Constaté par ${esc(r.par || '')} à ${esc(r.heure || '')} · attendu ${M(r.attendu)} · compté ${M(r.montant)}${r.note ? ' · « ' + esc(r.note) + ' »' : ''}</div></div><button class="btn ghost small" onclick="ca_ecartVu('${d}','${esc(String(r.id))}')">Vu</button></div>`;
  }).join('');
}
async function ca_ecartVu(date, id){
  const iso = new Date().toISOString(), mark = (x)=>String(x.id || 'legacy') === String(id) ? { ...x, vu:true, vuPar:currentUser || '', vuLe:iso } : x;
  try{
    await db.runTransaction(async (tx)=>{
      const ref = ca_caisseCol.doc(date), snap = await tx.get(ref); if(!snap.exists) return;
      const c = snap.data(), o = { ...c };
      if(Array.isArray(c.restants) && c.restants.length) o.restants = c.restants.map(mark);
      if(c.restant) o.restant = mark(c.restant);
      tx.set(ref, o);
    });
  }catch(err){ console.error(err); alert('Erreur : ' + (err.message || err)); }
}
function ca_mvListHtml(){   // admin : tous les mouvements de la journée, de tous les employés
  const M = ca_fmtMoney;
  const all = [...(ca_session.sorties || []).map(l=>({ l, e:false })), ...(ca_session.entrees || []).map(l=>({ l, e:true }))].sort((x, y)=>String(x.l.at || x.l.heure || '').localeCompare(String(y.l.at || y.l.heure || '')));
  if(!all.length) return '<div class="cg-sub">Aucun mouvement pour cette journée.</div>';
  return all.map(({ l, e })=>{
    const lab = e ? 'Entrée diverse' : l.motif === 'virement' ? 'Virement' : l.motif === 'nonregle' ? 'Non payée' : 'Remise → ' + esc(l.note || ''), col = e ? 'var(--moss)' : l.motif === 'retrait' ? 'var(--rust)' : 'var(--amber)', txt = e ? (l.libelle || l.note || '') : l.motif === 'retrait' ? (l.remarque || '') : (l.motif === 'retrait' ? '' : (l.note || ''));
    return `<div style="border-top:1px solid var(--line,#2a312d);padding:6px 0;display:flex;justify-content:space-between;gap:8px;font-size:13px;"><span style="color:${col};">${lab}<small style="display:block;color:var(--ink-muted);font-size:11.5px;">${esc(l.heure || '')}${l.par ? ' · ' + esc(l.par) : ''}${txt ? ' · ' + esc(txt) : ''}</small></span><b style="font-family:'JetBrains Mono',monospace;">${M(ca_parseNum(l.montant))}</b></div>`;
  }).join('');
}
function ca_adminDebutCard(eff, srcTxt, editUi){
  const M = ca_fmtMoney, dv = (ca_session.debutValidations || []).filter(v=>!v.tardive && v.statut !== 'refuse').slice().sort(ca_cmpAt), f1 = dv[0] || null, ov = eff.src === 'manuel' ? eff.ov : null;
  let val = null, sub = '';
  if(ov && ca_nz(ov.montant) && ov.source !== 'employe'){ val = ca_parseNum(ov.montant); sub = '✎ Corrigé par l’admin' + (f1 ? ' · l’employé avait validé ' + M(f1.montant) + ' (' + esc(f1.par || '') + ' à ' + esc(f1.heure || '') + ')' : ''); }
  else if(ov && ca_nz(ov.montant)){ val = ca_parseNum(ov.montant); sub = '✓ Validé par ' + esc(ov.par || (f1 && f1.par) || ''); }
  else if(f1){ val = ca_parseNum(f1.montant); sub = '✓ Validé par ' + esc(f1.par || '') + ' à ' + esc(f1.heure || '') + (eff.prevVal !== null && eff.prevVal !== undefined && Math.abs(val - eff.prevVal) > 0.004 ? ' · report de la veille : ' + M(eff.prevVal) : ''); }
  else if(!eff.none){ val = eff.val; sub = 'Pas encore validé par un employé · ' + srcTxt; }
  else sub = 'Aucune clôture antérieure et aucun début validé.';
  const edit = ca_dEdit ? editUi : `<div style="display:flex;gap:12px;flex-wrap:wrap;"><a href="#" style="color:var(--forest-light);" onclick="ca_dEdit=true;ca_dEditVal=${val !== null ? "String(" + val + ")" : "''"};ca_render();return false;">✎ Corriger</a>${eff.src === 'manuel' && eff.prevVal !== null ? '<a href="#" style="color:var(--forest-light);" onclick="ca_debutRevert();return false;">↩ Revenir au report de la veille</a>' : ''}</div>`;
  return `<div class="cg-card" style="grid-column:1/-1;"><div class="cg-t">💵 Début de caisse</div>${val !== null ? `<div class="cg-big">${M(val)}</div>` : ''}<div class="cg-sub">${sub}</div>${edit}</div>`;
}
function ca_adminRestantCard(){
  const M = ca_fmtMoney, ok = ca_restantsList(ca_session).filter(r=>r.statut === 'valide').sort(ca_cmpAt), last = ok.length ? ok[ok.length - 1] : null, rc = ca_session.restantCorrige, has = ca_nz(ca_session.montantCompte) || last;
  let body;
  if(!has){
    const e0 = ca_rEdit
      ? `<input id="restant-edit" class="cg-in" type="text" inputmode="decimal" value="${esc(ca_rEditVal)}" placeholder="Montant" oninput="ca_rEditVal=this.value" onkeydown="if(event.key==='Enter')ca_restantAdminSet()"><div style="display:flex;gap:8px;"><button class="btn t-save" style="flex:1;height:40px;" onclick="ca_restantAdminSet()">Enregistrer</button><button class="btn ghost" style="flex:1;height:40px;" onclick="ca_rEdit=false;ca_render()">Annuler</button></div>`
      : `<div><a href="#" style="color:var(--forest-light);" onclick="ca_rEdit=true;ca_rEditVal='';ca_render();return false;">✎ Saisir le montant restant</a></div>`;
    body = `<div class="cg-sub">Pas encore validé par un employé.</div>${e0}`;
  }
  else {
    const val = ca_nz(ca_session.montantCompte) ? ca_parseNum(ca_session.montantCompte) : ca_parseNum(last.montant);
    const sub = rc ? '✎ Corrigé par l’admin · l’employé avait validé ' + M(rc.avant) + (rc.avantPar ? ' (' + esc(rc.avantPar) + ' à ' + esc(rc.avantHeure || '') + ')' : '') : last ? '✓ Validé par ' + esc(last.par || '') + ' à ' + esc(last.heure || '') + (last.note ? ' · « ' + esc(last.note) + ' »' : '') : '';
    const edit = ca_rEdit
      ? `<input id="restant-edit" class="cg-in" type="text" inputmode="decimal" value="${esc(ca_rEditVal)}" placeholder="Montant" oninput="ca_rEditVal=this.value" onkeydown="if(event.key==='Enter')ca_restantAdminSet()"><div style="display:flex;gap:8px;"><button class="btn t-save" style="flex:1;height:40px;" onclick="ca_restantAdminSet()">Enregistrer</button><button class="btn ghost" style="flex:1;height:40px;" onclick="ca_rEdit=false;ca_render()">Annuler</button></div>`
      : `<div><a href="#" style="color:var(--forest-light);" onclick="ca_rEdit=true;ca_rEditVal=String(${val});ca_render();return false;">✎ Corriger</a></div>`;
    body = `<div class="cg-big">${M(val)}</div><div class="cg-sub">${sub}</div>${edit}`;
  }
  return `<div class="cg-card" style="grid-column:1/-1;"><div class="cg-t">🧮 Montant restant en caisse</div>${body}</div>`;
}

function ca_renderCaisseTab(){
  ca_ensureRpWatch();
  const existing = ca_allSessions[ca_workingDate];
  const ecart = ca_ecart(ca_session);
  const dS = ca_draft.sorties, dE = ca_draft.entrees;
  const eff = ca_applyDebut();
  const dv = (ca_session.debutValidations || []).map(v=>`<div class="cg-sub" style="color:var(--moss);">${v.statut === 'attente' ? '⏳' : v.statut === 'refuse' ? '✗' : '✓'} ${esc(v.par || '')} · ${esc(v.heure || '')} : ${ca_fmtMoney(v.montant)}${Math.abs(Number(v.ecart) || 0) > 0.004 ? ' <span style="color:var(--rust);">(écart ' + (v.ecart > 0 ? '+' : '') + ca_fmtMoney(v.ecart) + (v.note ? ' — ' + esc(v.note) : '') + ')</span>' : ''}${v.statut === 'valide' ? ' · validé' : v.statut === 'refuse' ? ' · refusé' : ''}</div>`).join('');
  const pend = (ca_session.debutValidations || []).filter(v=>v.statut === 'attente').map(v=>`<div style="border:1px solid var(--amber);background:var(--amber-bg);border-radius:8px;padding:8px 10px;font-size:12.5px;color:var(--amber);display:flex;flex-direction:column;gap:6px;"><div>⏳ <b>${esc(v.par || '')}</b> (${esc(v.heure || '')}) ${v.tardive ? 'a compté <b>' + ca_fmtMoney(v.montant) + '</b> à ' + esc(v.heure || '') + ' (saisie tardive à ' + esc(v.saisieHeure || '') + ')' : 'propose <b>' + ca_fmtMoney(v.montant) + '</b> au lieu de ' + ca_fmtMoney(v.attendu) + ' — écart ' + (v.ecart > 0 ? '+' : '') + ca_fmtMoney(v.ecart)}${v.note ? '<br>Commentaire : ' + esc(v.note) : ''}</div><div style="display:flex;gap:8px;"><button class="btn t-save" style="flex:1;height:38px;" onclick="ca_debutDecide('${v.id}',true)">✓ Valider</button><button class="btn ghost" style="flex:1;height:38px;color:var(--rust);" onclick="ca_debutDecide('${v.id}',false)">✗ Refuser</button></div></div>`).join('');
  const srcTxt = eff.src === 'manuel' ? `✎ Modifié${eff.ov && eff.ov.source === 'employe' ? ' (proposé par ' + esc(eff.ov.par || '') + ', validé)' : ' par l’admin'} · report de la veille : ${eff.prevVal !== null ? ca_fmtMoney(eff.prevVal) : '—'}` : eff.src === 'report' ? `↺ repris de la clôture du ${fmtDateShort(eff.prevDate)}${eff.prevDate !== prevDateStr(ca_workingDate) ? ' <span style="color:var(--amber);">(aucune clôture la veille)</span>' : ''}` : eff.src === 'saisi' ? '✎ début saisi' : '';
  const editUi = ca_dEdit
    ? `<input id="debut-edit" class="cg-in" type="text" inputmode="decimal" value="${esc(ca_dEditVal)}" placeholder="Montant" oninput="ca_dEditVal=this.value"><div style="display:flex;gap:8px;"><button class="btn t-save" style="flex:1;height:40px;" onclick="ca_debutAdminSet()">Enregistrer</button><button class="btn ghost" style="flex:1;height:40px;" onclick="ca_dEdit=false;ca_render()">Annuler</button></div>`
    : `<div style="display:flex;gap:12px;flex-wrap:wrap;"><a href="#" style="color:var(--forest-light);" onclick="ca_dEdit=true;ca_dEditVal=String(ca_session.debutCaisse||'');ca_render();return false;">✎ Modifier</a>${eff.src === 'manuel' && eff.prevVal !== null ? '<a href="#" style="color:var(--forest-light);" onclick="ca_debutRevert();return false;">↩ Revenir au report de la veille</a>' : ''}</div>`;
  const debutBody = eff.none
    ? `<input id="debut-input" class="cg-in" type="text" inputmode="decimal" value="${esc(ca_session.debutCaisse)}" placeholder="0" oninput="ca_session.debutCaisse=this.value;ca_session.debutCaisseAuto=false;ca_session.debutCaisseManuel=true;ca_render()"><div class="cg-sub" style="color:var(--amber);">Aucune clôture antérieure : à saisir</div>`
    : `<div class="cg-big">${ca_fmtMoney(eff.val)}</div><div class="cg-sub">${srcTxt}</div>${editUi}`;
  const debutFoot = `<div class="cg-sub"><a href="#" style="color:var(--forest-light);" onclick="ca_refreshDebut();return false;">↻ Actualiser</a></div>`;
  const staticSel = (t)=>`<select class="cg-in" disabled style="font-family:'Inter',sans-serif;font-size:13.5px;opacity:.7;"><option>${t}</option></select>`;
  return `
    ${ca_ecartAlertsHtml()}
    <div class="ticket">
      <div class="field">
        <label>Date de la caisse</label>
        <div style="overflow:hidden;border-radius:8px;">
          <input type="date" id="caisse-date-input" value="${ca_session.date}" onchange="ca_loadSessionForDate(this.value)" style="display:block;box-sizing:border-box;width:100%;" />
        </div>
      </div>
      ${existing ? `<div style="margin-top:8px;font-size:11.5px;color:var(--amber);">⚠ Une clôture existe déjà pour cette date. L'enregistrer à nouveau la remplacera.</div>` : ''}
    </div>

    <div class="cg-grid" style="grid-template-columns:1fr;">
      ${ca_adminDebutCard(eff, srcTxt, editUi)}

      <div class="cg-card" style="grid-column:1/-1;"><div class="cg-t">⇅ Mouvements de la caisse</div><div class="cg-body">${ca_mvListHtml()}${ca_mvHtml()}</div><div class="cg-foot"><div class="cg-act"><button class="cg-mod" onclick="ca_openHist('mv')">Historique</button></div></div></div>

      ${ca_adminRestantCard()}
    </div>

    <div style="margin:10px 0;">${ca_renderStatusBanner(existing, ecart)}</div>

    ${ca_restantAdminCard_ctl()}
    ${(ca_erpCard(existing), ca_erpFixHtml(existing))}

    <div class="actions-row" style="margin-top:6px;">
      <button class="btn b-neutral" onclick="ca_saveSession()">✓ Enregistrer la clôture du ${fmtDateShort(ca_session.date)}</button>
    </div>
    ${ca_renderHistModal()}
  `;
}

function ca_renderHistoriqueTab(){
  const dates = Object.keys(ca_allSessions).sort((a,b)=>a<b?1:-1);
  if(dates.length===0){
    return `<div class="empty-state">Aucune clôture enregistrée pour l'instant.</div>`;
  }
  return dates.map(date=>{
    const s = ca_allSessions[date];
    const theorique = ca_montantTheorique(s);
    const ecart = ca_ecart(s);
    return `<div class="hist-row" onclick="ca_setTab('caisse');ca_loadSessionForDate('${date}')">
      <div>
        <div class="d">${fmtDateShort(date)}</div>
        <div class="s">Début : ${ca_fmtMoney(s.debutCaisse)} · ERP : ${ca_fmtMoney(s.totalVentesErp)} · Virement : ${ca_fmtMoney(ca_sumSortiesByType(s.sorties,'virement'))} · Non réglé : ${ca_fmtMoney(ca_sumSortiesByType(s.sorties,'nonregle'))} · Retraits : ${ca_fmtMoney(ca_totalRetraits(s))}${ecart!==null?` · Écart : ${ecart>0?'+':''}${ca_fmtMoney(ecart)}`:''}${s.enregistreParEn?' · par '+esc(s.enregistreParEn):''}</div>
      </div>
      <div style="display:flex;align-items:center;gap:10px;">
        <div class="e">${ca_fmtMoney(theorique)}</div>
        <button class="x-btn" style="background:none;border:none;color:var(--ink-muted);font-size:15px;" onclick="event.stopPropagation();ca_deleteSession('${date}')">🗑</button>
      </div>
    </div>`;
  }).join('');
}

ca_render();

