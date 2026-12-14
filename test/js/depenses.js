/* Allo Sushi Gestion — rubrique Dépenses (et archivage automatique) (repris tel quel de index.html) */
/* ==================== OUTILS PARTAGÉS (ex-module Fiches techniques, supprimé) ==================== */
/* quantité saisie : « 1,5 », « 1/2 », « 1 1/2 » → nombre ; vide → null */
/* ==================== MODULE DÉPENSES & POINTAGE (gérant) — repris de l'ancienne application ====================
   Onglets : Mouvements, Vérification, Historique (admin), Avances salaire (admin). Données : depenses_mouvements, depenses_pointages,
   depenses_verifications, depenses_journal, depenses_clotures (aucune clôture n'est créée depuis cette version : l'onglet est retiré). */
const dp_mouvCol = db.collection('depenses_mouvements');
const dp_pointagesCol = db.collection('depenses_pointages');
const dp_verificationsCol = db.collection('depenses_verifications');
const dp_cloturesCol = db.collection('depenses_clotures');
const dp_journalCol = db.collection('depenses_journal');

const EMPLOYES_PAR_SERVICE = {
  'Cuisinier': ['Mejdoub','Ali','Kadi','Faiza','Nabil','Fatah'],
  'Bar': ['Meriem','Marwa'],
  'Service': ['Rahma','Hamid','Raouf'],
  'Caisse': ['Racha','Hadil'],
  'Ménage': ['Nacira','Fatima'],
};
const EMPLOYES_TOUS = Object.values(EMPLOYES_PAR_SERVICE).flat();

const DP_TYPES = [
  { id:'AppointCaisse', label:'Appoint caisse → gérant', shortLabel:'Appoint caisse', color:'var(--moss)', bg:'var(--moss-bg)', sign:+1 },
  { id:'AppointDivers', label:'Appoint divers', shortLabel:'Appoint divers', color:'var(--cons)', bg:'var(--cons-bg)', sign:+1 },
  { id:'AppointMoi', label:'Appoint moi → gérant', shortLabel:'Appoint moi', color:'var(--bar)', bg:'var(--bar-bg)', sign:+1 },
  { id:'Recette', label:'Recette encaissée', shortLabel:'Recette', color:'var(--forest)', bg:'var(--moss-bg)', sign:+1 },
  { id:'Charge', label:'Charge / Divers', shortLabel:'Charge', color:'var(--rust)', bg:'var(--rust-bg)', sign:-1 },
  { id:'Achat', label:'Achat', shortLabel:'Achat', color:'var(--amber)', bg:'var(--amber-bg)', sign:-1 },
  { id:'Report', label:'Report de solde', shortLabel:'Report', color:'var(--ink-muted)', bg:'var(--moss-bg)', sign:+1 },
  { id:'Retrait', label:'Retrait gérant → moi', shortLabel:'Retrait', color:'var(--wrap)', bg:'var(--wrap-bg)', sign:-1 },
];
// Types autorisés à la SAISIE d'un nouveau mouvement pour les utilisateurs non-admin.
const DP_TYPES_NON_ADMIN = ['AppointCaisse', 'AppointDivers', 'Charge', 'Achat'];
// "Retrait" n'est plus proposé à la création pour PERSONNE (admin compris) : à enregistrer
// désormais comme une Charge avec un commentaire. On garde sa définition dans DP_TYPES
// uniquement pour continuer à afficher correctement les mouvements "Retrait" déjà enregistrés.
function dp_typeMeta(id){
  if(id==='Appoint') id = 'AppointCaisse'; // compatibilité avec d'anciens mouvements déjà enregistrés
  return DP_TYPES.find(t=>t.id===id) || DP_TYPES[0];
}
/* « Payé par » (achats saisis par l'administrateur) : 'caisse' (défaut) | 'moi' (le gérant, de sa poche) | 'virement'.
   Un achat hors caisse compte pour les prix et le stock, mais ne change PAS le solde de la caisse Dépenses. */
const DP_PAYE = { caisse:'Caisse Dépenses', moi:'Moi', virement:'Virement' };
function dp_horsCaisse(m){ return !!(m && m.type === 'Achat' && m.payePar && m.payePar !== 'caisse'); }
function dp_sign(m){ return dp_horsCaisse(m) ? 0 : dp_typeMeta(m.type).sign; }

/* ---------------- Calcul de période (jour / semaine / mois / personnalisé) ---------------- */
function dp_startOfWeek(dateStr){
  const d = new Date(dateStr+'T00:00:00');
  const day = d.getDay();
  const diff = (day===0?-6:1-day); // lundi = premier jour
  d.setDate(d.getDate()+diff);
  return toLocalISO(d);
}
function dp_endOfWeek(dateStr){
  const d = new Date(dp_startOfWeek(dateStr)+'T00:00:00');
  d.setDate(d.getDate()+6);
  return toLocalISO(d);
}
function dp_startOfMonth(dateStr){
  const d = new Date(dateStr+'T00:00:00');
  return toLocalISO(new Date(d.getFullYear(), d.getMonth(), 1));
}
function dp_endOfMonth(dateStr){
  const d = new Date(dateStr+'T00:00:00');
  return toLocalISO(new Date(d.getFullYear(), d.getMonth()+1, 0));
}
function dp_getPeriodRange(){
  if(dp_dashPeriod==='jour') return [dp_dashDate, dp_dashDate];
  if(dp_dashPeriod==='semaine') return [dp_startOfWeek(dp_dashDate), dp_endOfWeek(dp_dashDate)];
  if(dp_dashPeriod==='mois') return [dp_startOfMonth(dp_dashDate), dp_endOfMonth(dp_dashDate)];
  return [dp_dashCustomStart||dp_dashDate, dp_dashCustomEnd||dp_dashDate];
}
function dp_periodLabel(){
  const [start,end] = dp_getPeriodRange();
  if(start===end) return fmtDateShort(start);
  return `${fmtDateShort(start)} → ${fmtDateShort(end)}`;
}

let dp_mouvements = [], dp_mouvReady = false;
let dp_listMax = 50, dp_period = 'jour', dp_jPeriod = 'jour';
function dp_setPeriod(x){ dp_period = x; dp_listMax = 50; dp_render(); }
let dp_pending = [];          // retraits de caisse en attente de confirmation (hors solde)
let dp_pendVals = {};
let dp_purge = null, dp_purgeFile = null, dp_purgeBusy = false;
const DP_REPORT_ID = 'report_solde';
const DP_PURGE_MAIL = 'allo.sushi.27@gmail.com';
const DP_PURGE_PROTECT_DAYS = 0;
let dp_pointages = [];
let dp_currentTab = 'mouvements';
let dp_typeFilter = 'Tous';
function dp_typeMatch(m){
  if(dp_typeFilter === 'Tous') return true;
  if(dp_typeFilter === 'avance') return !!m.estAvanceSalaire;
  return (dp_typeMeta(m.type).sign > 0 ? 'in' : 'out') === dp_typeFilter;
}
let dp_dateFilterStart = '';
let dp_dateFilterEnd = '';
let dp_searchTerm = '';
let dp_showMouvForm = false;
let dp_formType = 'Achat';
let dp_showPointageForm = false;
let dp_pointageChecks = {};
let dp_workingDate = todayISO();
let dp_draft = [];
let dp_dashPeriod = 'jour';
let dp_dashDate = todayISO();
let dp_dashCustomStart = todayISO();
let dp_dashCustomEnd = todayISO();
let dp_achatCalcMode = 'prix';
let dp_editingMouvId = null;
let dp_editPrefill = null;
let dp_avanceNomFilter = 'Tous';
let dp_avanceDateStart = '';
let dp_avanceDateEnd = '';
let dp_clotures = [];
let dp_clotureStart = '';
let dp_clotureEnd = '';
let dp_journal = [];
let dp_histSub = 'verifications';
let dp_journalFilter = 'tous';
let dp_journalStart = '';
let dp_journalEnd = '';
let dp_verifications = [];
let dp_verificationResult = null;
let dp_verificationBusy = false;

/* ---------- Avances sur salaire : Dépenses → Pointage ----------
   Chaque avance saisie dans Dépenses (type Charge, « avance sur salaire ») crée automatiquement une entrée « avance » dans
   pointage_entries (id avc_<id du mouvement>, source:'depenses'), déduite de la paie de l’employé. Modifier ou supprimer l’avance
   dans Dépenses met l’entrée à jour. Les jours clôturés dans le Pointage ne sont jamais touchés. Les avances existantes sont reprises
   une seule fois (même id) ; une avance identique déjà saisie à la main dans le Pointage n’est pas recopiée. */
let av_t = null, av_busy = false, av_failed = false;
function av_schedule(){ if(av_failed) return; clearTimeout(av_t); av_t = setTimeout(()=>{ av_sync().catch(e=>{ av_failed = true; console.warn('Synchro avances', e); }); }, 1200); }
async function av_sync(){
  if(av_busy || av_failed || !session || !pt_ready.entries || !pt_ready.clot || !dp_mouvReady) return;
  av_busy = true;
  try{
    const byName = {}; pt_codes().forEach(c=>{ byName[String(pt_name(c)).trim().toLowerCase()] = c; });
    const wanted = {};
    dp_mouvements.forEach(m=>{
      if(m.type !== 'Charge' || !m.estAvanceSalaire) return;
      const amount = Math.round((Number(m.montant) || 0) * 100) / 100, code = byName[String(m.employeNom || '').trim().toLowerCase()];
      if(code === undefined || !(amount > 0) || !m.date) return;
      wanted['avc_' + m.id] = { id:'avc_' + m.id, mouvId:m.id, code, date:m.date, amount };
    });
    const existing = {}; pt_entries.forEach(e=>{ if(e.source === 'depenses' && e.kind === 'avance') existing[e.id] = e; });
    const batch = db.batch(), dels = []; let ops = 0;
    Object.keys(wanted).forEach(id=>{
      const w = wanted[id], ex = existing[id];
      if(!ex){
        if(pt_dayClosed(w.date, w.code)) return;
        if(pt_entries.some(e=>e.kind === 'avance' && e.source !== 'depenses' && Number(e.code) === w.code && e.date === w.date && Math.abs((Number(e.amount) || 0) - w.amount) < 0.005)) return;
        batch.set(pt_entriesCol.doc(id), { kind:'avance', code:w.code, date:w.date, amount:w.amount, note:'Avance caisse', source:'depenses', mouvId:w.mouvId, creePar:(typeof currentUser !== 'undefined' ? currentUser : ''), creeLe:new Date().toISOString() }); ops++;
      } else if(Number(ex.code) !== w.code || ex.date !== w.date || Math.abs((Number(ex.amount) || 0) - w.amount) > 0.004){
        if(pt_dayClosed(ex.date, ex.code) || pt_dayClosed(w.date, w.code)) return;
        const { id:_i, ...rest } = ex; batch.set(pt_entriesCol.doc(id), { ...rest, code:w.code, date:w.date, amount:w.amount, modifieLe:new Date().toISOString() }); ops++;
      }
    });
    Object.keys(existing).forEach(id=>{
      if(wanted[id]) return;
      const ex = existing[id]; if(pt_dayClosed(ex.date, ex.code)) return;
      if(ex.archivee) return;   // avance dont le mouvement a été archivé dans Dépenses : on la garde
      { const rp = dp_mouvements.find(m=>m.id === DP_REPORT_ID); if(rp && ex.date && ex.date <= (rp.date || '')) return; }   // période déjà reportée (archivage ou suppression de période)
      dels.push(pt_entriesCol.doc(id));
    });
    if(ops) await batch.commit();
    for(const r of dels) await sup_del(r);   // suppression notée dans l'historique des suppressions
  } finally { av_busy = false; }
}
const dp_watchMouv = ()=>dp_mouvCol.onSnapshot((snap)=>{
  dp_mouvements = []; dp_pending = [];
  snap.forEach(doc=>{ const o = { id: doc.id, ...doc.data() }; if(o.statut === 'annule') return; (o.statut === 'attente' ? dp_pending : dp_mouvements).push(o); });
  dp_verificationResult = null; dp_mouvReady = true;
  dp_render(); av_schedule(); dp_archAuto();
}, (err)=>console.error(err));
const dp_watchPointages = ()=>dp_pointagesCol.onSnapshot((snap)=>{
  dp_pointages = [];
  snap.forEach(doc=>dp_pointages.push({ id: doc.id, ...doc.data() }));
  dp_render();
}, (err)=>console.error(err));
let dp_verificationsUnsub = null;
function dp_startVerificationListener(){
  if(dp_verificationsUnsub) return;
  if(!(session && session.isAdmin)) return;
  dp_verificationsUnsub = dp_verificationsCol.onSnapshot((snap)=>{
    dp_verifications = [];
    snap.forEach(doc=>dp_verifications.push({ id: doc.id, ...doc.data() }));
    dp_render();
  }, (err)=>console.error(err));
}
let dp_journalUnsub = null;
function dp_startJournalListener(){
  if(dp_journalUnsub) return;
  if(!(session && session.isAdmin)) return;
  dp_journalUnsub = dp_journalCol.onSnapshot((snap)=>{
    dp_journal = [];
    snap.forEach(doc=>dp_journal.push({ id: doc.id, ...doc.data() }));
    dp_render();
  }, (err)=>console.error(err));
}
const dp_watchClotures = ()=>dp_cloturesCol.onSnapshot((snap)=>{
  dp_clotures = [];
  snap.forEach(doc=>dp_clotures.push({ id: doc.id, ...doc.data() }));
  dp_render();
}, (err)=>console.error(err));

// Renvoie la clôture active couvrant une date donnée (mode simple : une seule date)
// ou couvrant exactement une plage donnée (mode : deux dates, pour l'affichage du badge).
function dp_closureFor(dateOrStart, end){
  if(end===undefined){
    return dp_clotures.find(c => c.statut==='clos' && dateOrStart>=c.dateDebut && dateOrStart<=c.dateFin) || null;
  }
  return dp_clotures.find(c => c.statut==='clos' && c.dateDebut===dateOrStart && c.dateFin===end) || null;
}

function dp_computeSolde(mouvements){
  return mouvements.reduce((s,m)=> s + dp_sign(m) * (Number(m.montant)||0), 0);
}

function dp_canSee(key){
  if(session && session.isAdmin) return true;
  return !!(session && session.permissions && session.permissions[key] !== false);
}
function dp_canVerify(){
  if(session && session.isAdmin) return true;
  return !!(session && session.permissions && session.permissions.verification !== false && session.permissions.depenses !== false);
}
function dp_canSeeVerificationHistory(){
  return !!(session && session.isAdmin);
}
const DP_SNAP_FIELDS = {
  type:'Type', date:'Date', montant:'Montant', articleNom:'Article', quantite:'Quantité', unite:'Unité',
  fournisseur:'Fournisseur', libelle:'Motif', estAvanceSalaire:'Avance salaire', employeNom:'Employé', payePar:'Payé par'
};
function dp_snap(m){
  const o = {};
  Object.keys(DP_SNAP_FIELDS).forEach(k=>{ if(m && m[k]!==undefined && m[k]!==null) o[k] = m[k]; });
  return o;
}
async function dp_logJournal(action, mouvId, avant, apres){
  try{
    const ref = dp_journalCol.doc();
    const ref0 = apres || avant || {};
    await ref.set({
      id: ref.id, action, mouvId,
      par: currentUser || '', le: new Date().toISOString(),
      dateMouvement: ref0.date || '',
      avant: avant ? dp_snap(avant) : null,
      apres: apres ? dp_snap(apres) : null
    });
  }catch(e){
    console.warn('Journal non enregistré', e);
    const el = document.getElementById('sync-label');
    if(el) el.textContent = '⚠ Journal non enregistré';
  }
}
function dp_fmtSnapVal(k,v){
  if(k==='montant') return dp_fmtMoney(v);
  if(k==='date') return fmtDateShort(v);
  if(k==='estAvanceSalaire') return v ? 'Oui' : 'Non';
  if(k==='quantite') return dp_fmtNum(v);
  return (v===undefined||v===null||v==='') ? '—' : String(v);
}
function dp_achatDetail(m){ return esc(m.articleNom||'') + (Number(m.quantite) > 0 ? ' · ' + dp_fmtNum(m.quantite) + (m.unite ? ' ' + esc(m.unite) : '') : '') + (m.note ? ' · ' + esc(m.note) : '') + (dp_horsCaisse(m) ? ` · <span style="color:var(--ink-muted);">${m.payePar === 'moi' ? 'payé par moi' : 'payé par virement'} (hors caisse)</span>` : ''); }
function dp_snapDetail(o){
  if(!o) return '';
  return o.type==='Achat' ? dp_achatDetail(o) : (esc(o.libelle||'') + (o.estAvanceSalaire?` · 👤 Avance : ${esc(o.employeNom)}`:''));
}
function dp_snapLine(o){
  if(!o) return '';
  const meta = dp_typeMeta(o.type);
  return `<div style="display:flex;justify-content:space-between;gap:10px;align-items:center;">
    <div style="font-weight:500;font-size:12.5px;"><span class="chip" style="color:${meta.color};background:${meta.bg};margin-right:5px;">${esc(o.type)}</span>${dp_snapDetail(o)}</div>
    <div class="mono" style="font-weight:600;color:${meta.color};white-space:nowrap;">${meta.sign>0?'+':'−'}${dp_fmtMoney(o.montant)}</div>
  </div>
  <div class="sub" style="font-size:11px;color:var(--ink-muted);margin-top:2px;">Mouvement du ${fmtDateShort(o.date)}</div>`;
}

function dp_fmtTime(iso){
  if(!iso) return '';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});
}
function dp_fmtDateTime(iso){
  if(!iso) return '—';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? esc(iso) : d.toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'medium'});
}
async function dp_saveVerification(realAmount){
  if(!dp_canVerify()) { alert('Vous n’avez pas l’autorisation de vérifier la caisse.'); return null; }
  if(realAmount==null || !isFinite(realAmount)){ alert('Saisissez un solde réel valide.'); return null; }
  const now = new Date().toISOString();
  const soldeTheorique = dp_computeSolde(dp_mouvements);
  const ecart = realAmount - soldeTheorique;
  const docRef = dp_verificationsCol.doc();
  const verification = {
    id: docRef.id,
    soldeReel: realAmount,
    soldeTheorique: soldeTheorique,
    ecart: ecart,
    date: now.slice(0,10),
    dateHeure: now,
    verifiePar: currentUser,
    creeLe: now
  };
  // Une nouvelle vérification utilise un nouvel ID Firestore : aucune vérification précédente n'est écrasée.
  await docRef.set(verification);
  return verification;
}
async function dp_verifierSolde(){
  if(dp_verificationBusy) return;
  const el = document.getElementById('dp-solde-reel-verification');
  const raw = el ? el.value : '';
  const real = raw==='' ? null : dp_parseNum(raw);
  if(real==null || !isFinite(real)){ alert('Veuillez saisir le solde réel compté avant de cliquer sur Vérification.'); return; }
  dp_verificationBusy = true;
  try{
    const v = await dp_saveVerification(real);
    if(v) dp_verificationResult = v;
    dp_render();
  }catch(e){
    console.error(e);
    alert('Erreur lors de la vérification : '+e.message);
  }finally{ dp_verificationBusy = false; }
}
function dp_renderVerificationBox(){
  if(!dp_canVerify() || !dp_canSee('soldeReel')) return '';
  const isAdmin = !!(session && session.isAdmin);
  const v = dp_verificationResult;
  const soldeTheorique = dp_computeSolde(dp_mouvements);
  const helper = isAdmin
    ? 'Vous pouvez consulter le solde théorique, saisir le solde réellement compté, puis lancer la vérification.'
    : 'Saisir le solde réellement compté, puis lancer la vérification.';
  const theoreticalBox = isAdmin ? `<div class="result-box final" style="margin-top:10px;">
      <div class="label">Solde théorique</div><div class="value">${dp_fmtMoney(soldeTheorique)}</div>
    </div>` : '';
  const displayedEcart = v && dp_canSee('ecart') ? `<div class="result-box ${Math.abs(Number(v.ecart))<0.01?'final':'prelim'}" style="margin:0;flex:1;min-width:220px;">
      <div class="label">Écart constaté</div><div class="value">${v.ecart>0?'+':''}${dp_fmtMoney(v.ecart)}</div>
    </div>` : '';
  return `<div class="ticket" style="padding:16px;margin-bottom:14px;border-color:var(--forest);">
    <div style="font-size:13px;font-weight:700;margin-bottom:5px;color:var(--forest);">🔎 Vérification du solde</div>
    <div style="font-size:11.5px;color:var(--ink-muted);margin-bottom:12px;">${helper}</div>
    ${theoreticalBox}
    <div class="field" style="margin-top:${isAdmin?'12px':'0'};"><label>Solde réel compté</label><input id="dp-solde-reel-verification" type="text" inputmode="decimal" placeholder="Ex. 25 000" value="${v ? esc(String(v.soldeReel)) : ''}" /></div>
    <div style="display:flex;gap:8px;margin-top:12px;align-items:center;flex-wrap:wrap;">
      <button class="btn" type="button" onclick="dp_verifierSolde()">✓ Vérification</button>
      ${displayedEcart}
    </div>
    ${v ? `<div style="font-size:10.5px;color:var(--ink-muted);margin-top:8px;">Dernière vérification : ${dp_fmtDateTime(v.dateHeure)}${v.verifiePar?' · par '+esc(v.verifiePar):''}</div>` : ''}
  </div>`;
}
function dp_renderVerificationHistory(){
  if(!dp_canSeeVerificationHistory()) return '';
  const rows = dp_verifications.slice().sort((a,b)=>(a.dateHeure||a.creeLe||'')<(b.dateHeure||b.creeLe||'')?1:-1).map(v=>`
    <div class="ticket" style="padding:12px 14px;">
      <div class="row-between">
        <div>
          <div style="font-size:13px;font-weight:700;">${dp_fmtDateTime(v.dateHeure||v.creeLe)}</div>
          <div style="font-size:11.5px;color:var(--ink-muted);">${v.verifiePar?'Vérifié par '+esc(v.verifiePar):'Utilisateur non renseigné'}</div>
        </div>
        <span class="mono" style="font-weight:700;color:${Number(v.ecart)<0?'var(--rust)':'var(--moss)'};">${v.ecart>0?'+':''}${dp_fmtMoney(v.ecart)}</span>
      </div>
      <div class="grid grid-3" style="margin-top:10px;">
        <div class="field"><label>Solde réel</label><div class="result-box final" style="margin:0;"><div class="value">${dp_fmtMoney(v.soldeReel)}</div></div></div>
        <div class="field"><label>Solde théorique</label><div class="result-box final" style="margin:0;"><div class="value">${dp_fmtMoney(v.soldeTheorique)}</div></div></div>
        <div class="field"><label>Écart</label><div class="result-box ${Math.abs(Number(v.ecart))<0.01?'final':'prelim'}" style="margin:0;"><div class="value">${v.ecart>0?'+':''}${dp_fmtMoney(v.ecart)}</div></div></div>
      </div>
    </div>`).join('');
  return `<div class="ticket" style="border-color:var(--forest);background:var(--surface);">
    <div style="font-size:13px;font-weight:700;color:var(--forest);">📋 Historique complet des vérifications</div>
    <div style="font-size:11.5px;color:var(--ink-muted);margin-top:4px;">Chaque clic sur « Vérification » crée une nouvelle entrée. Les vérifications précédentes ne sont pas remplacées.</div>
  </div>${rows || `<p style="font-size:12.5px;color:var(--ink-muted);">Aucune vérification enregistrée.</p>`}`;
}

/* ---------------- Onglet Historique (2 natures) ---------------- */
function dp_setHistSub(v){ dp_histSub = v; dp_render(); }
function dp_renderHistoriqueTab(){
  if(!dp_canSeeVerificationHistory()) return '';
  const chip = (id,label)=>`<button class="filter-chip ${dp_histSub===id?'active':''}" style="${dp_histSub===id?'background:var(--forest);border-color:var(--forest);color:#fff;':''}" onclick="dp_setHistSub('${id}')">${label}</button>`;
  const sub = `<div class="filter-row" style="margin-bottom:12px;">${chip('verifications','🔎 Vérifications')}${chip('mouvements','🧾 Mouvements')}</div>`;
  return sub + (dp_histSub==='mouvements' ? dp_renderJournalMouvements() : dp_renderVerificationHistory());
}
const DP_EDIT_DAYS = 3;
function dp_editLimit(){ const d = new Date(); d.setDate(d.getDate() - DP_EDIT_DAYS); return dp_isoLocal(d); }
function dp_tooOld(m){ return !(session && session.isAdmin) && (m.date || '') < dp_editLimit(); }
const DP_TOOOLD_MSG = 'Ce mouvement date de plus de ' + DP_EDIT_DAYS + ' jours : il ne peut plus être modifié ni supprimé. Contacte l’administratrice.';
function dp_dayOf(iso){
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : toLocalISO(d);
}
function dp_buildJournalItems(){
  const items = [];
  // 1) Saisies en retard : jour de saisie postérieur à la date du mouvement (calculé sur les mouvements enregistrés)
  dp_mouvements.forEach(m=>{
    if(!m.creeLe || !m.date) return;
    const jourSaisie = dp_dayOf(m.creeLe);
    if(!jourSaisie || jourSaisie <= m.date) return;
    const retard = Math.round((new Date(jourSaisie+'T00:00:00') - new Date(m.date+'T00:00:00'))/86400000);
    items.push({ kind:'retard', at:m.creeLe, par:m.creePar||'', mouv:m, retard, jourSaisie });
  });
  // 2) Modifications et suppressions (journal)
  dp_journal.forEach(j=>{
    items.push({ kind:j.action, at:j.le, par:j.par||'', j });
  });
  items.sort((a,b)=> (a.at<b.at?1:-1));
  return items;
}
let dp_jp = null, dp_jpFile = null, dp_jpBusy = false;
const dp_jpDeletable = (items)=>items.filter(i=>(i.kind === 'modification' || i.kind === 'suppression') && i.j && i.j.id);
function dp_jpBuildFile(entries, du, au){
  if(typeof XLSX === 'undefined') throw new Error('Le module Excel n’est pas disponible. Vérifie ta connexion puis réessaie.');
  const lab = { modification:'Modification', suppression:'Suppression' };
  const rows = entries.slice().sort((a,b)=>(a.le||'').localeCompare(b.le||'')).map(j=>{
    const av = j.avant || {}, ap = j.apres || {}, ref = ap.type ? ap : av;
    return { 'Date/heure': j.le || '', 'Action': lab[j.action] || j.action || '', 'Par': j.par || '', 'Date du mouvement': j.dateMouvement || ref.date || '', 'Type': ref.type || '',
      'Désignation / Motif': ref.articleNom || ref.libelle || '', 'Quantité': ref.quantite ?? '', 'Unité': ref.unite || '', 'Montant avant (DA)': av.montant ?? '', 'Montant après (DA)': ap.montant ?? '',
      'Avant (JSON)': JSON.stringify(av), 'Après (JSON)': JSON.stringify(ap), 'ID journal': j.id || '', 'ID mouvement': j.mouvId || '' };
  });
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ 'Information':'Aucune entrée.' }]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Historique');
  const buf = XLSX.write(wb, { type:'array', bookType:'xlsx' });
  return new File([buf], `historique_depenses_du_${du}_au_${au}.xlsx`, { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
function dp_jpRange(entries){ const d = entries.map(j=>dp_dayOf(j.le)).filter(Boolean).sort(); return { du:d[0] || '', au:d[d.length - 1] || '' }; }
function dp_jpDownload(){ if(!dp_jpFile) return; const url = URL.createObjectURL(dp_jpFile), a = document.createElement('a'); a.href = url; a.download = dp_jpFile.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url), 5000); }
async function dp_jpShare(){
  if(!dp_jpFile || !dp_jp) return;
  try{ if(navigator.clipboard) await navigator.clipboard.writeText(DP_PURGE_MAIL); dp_jp.copied = true; }catch(e){ dp_jp.copied = false; }
  if(navigator.canShare && navigator.canShare({ files:[dp_jpFile] })){
    try{ await navigator.share({ files:[dp_jpFile], title:'Allo Sushi — historique des dépenses du ' + dp_jp.du + ' au ' + dp_jp.au, text:'Historique des mouvements (sauvegarde avant suppression).' }); dp_jp.how = 'share'; }
    catch(e){ if(!e || e.name !== 'AbortError') console.warn(e); dp_jp.how = 'cancel'; }
  }else{ dp_jpDownload(); dp_jp.how = 'download'; }
  dp_render();
}
async function dp_jpOpen(){
  if(!(session && session.isAdmin)){ alert('Réservé à l’administratrice.'); return; }
  const ids = (dp_jpIds || []).slice(); if(!ids.length){ alert('Aucune entrée à supprimer sur cette période.'); return; }
  const entries = dp_journal.filter(j=>ids.includes(j.id)), r = dp_jpRange(entries);
  try{ dp_jpFile = dp_jpBuildFile(entries, r.du, r.au); }catch(e){ alert(e.message); return; }
  dp_jp = { ids:entries.map(j=>j.id), nb:entries.length, du:r.du, au:r.au };
  await dp_jpShare();
}
function dp_jpClose(){ dp_jp = null; dp_jpFile = null; dp_render(); }
async function dp_jpApply(){
  if(dp_jpBusy || !dp_jp || !(session && session.isAdmin)) return;
  if(!currentUser){ askUserName(false); if(!currentUser) return; }
  const still = dp_journal.filter(j=>dp_jp.ids.includes(j.id));
  if(still.length !== dp_jp.nb){ alert('L’historique a changé depuis l’export. Recommence pour générer un fichier à jour.'); dp_jpClose(); return; }
  if(!confirm(`Tu confirmes que le mail avec le fichier est bien envoyé ?\n\n${dp_jp.nb} entrée(s) de l’historique (du ${fmtDateShort(dp_jp.du)} au ${fmtDateShort(dp_jp.au)}) seront supprimées.`)) return;
  dp_jpBusy = true; dp_render();
  try{
    for(let i = 0; i < dp_jp.ids.length; i += 400){ const b = db.batch(); dp_jp.ids.slice(i, i + 400).forEach(id=>b.delete(dp_journalCol.doc(id))); await b.commit(); }
    const ref = dp_journalCol.doc(), now = new Date().toISOString();
    await ref.set({ id:ref.id, action:'purge_journal', mouvId:'', par:currentUser, le:now, nb:dp_jp.nb, du:dp_jp.du, au:dp_jp.au, dateMouvement:'', avant:null, apres:null });
    dp_jp = null; dp_jpFile = null; alert('Historique supprimé.');
  }catch(e){ console.error(e); alert('Erreur pendant la suppression : ' + e.message); }
  finally{ dp_jpBusy = false; dp_render(); }
}
let dp_jpIds = [];
function dp_jpBox(items){
  if(!(session && session.isAdmin)) return '';
  if(dp_jp){
    const how = dp_jp.how === 'share' ? 'La feuille de partage a été ouverte.' : dp_jp.how === 'download' ? 'Le fichier a été téléchargé (le partage direct n’est pas disponible sur cet appareil).' : 'Le partage a été annulé.';
    return `<div class="ticket" style="padding:14px 16px;border-color:var(--rust);">
      <div style="font-size:13px;font-weight:700;color:var(--rust);margin-bottom:6px;">🗑️ Supprimer l’historique du ${fmtDateShort(dp_jp.du)} au ${fmtDateShort(dp_jp.au)}</div>
      <div style="font-size:13px;line-height:1.5;">${how}<br>${dp_jp.copied ? '✓ L’adresse <b>' + DP_PURGE_MAIL + '</b> est copiée : choisis Gmail, colle-la et envoie.' : 'Envoie le fichier à <b>' + DP_PURGE_MAIL + '</b>.'}<br>
      <span style="color:var(--ink-muted);">Rien n’est supprimé tant que tu ne confirmes pas ci-dessous. ${dp_jp.nb} entrée(s) seront supprimées ; une ligne « Historique supprimé » gardera la trace.</span></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
        <button class="btn ghost small" onclick="dp_jpShare()">📤 Partager à nouveau</button>
        <button class="btn ghost small" onclick="dp_jpDownload()">⬇️ Télécharger le fichier</button>
        <button class="btn small" style="background:var(--rust);border-color:var(--rust);" onclick="dp_jpApply()" ${dp_jpBusy ? 'disabled' : ''}>✓ Mail envoyé — supprimer l’historique</button>
        <button class="btn ghost small" onclick="dp_jpClose()">Annuler</button>
      </div></div>`;
  }
  const n = dp_jpDeletable(items).length;
  return `<div style="margin:0 0 10px;"><button class="btn ghost small" style="color:var(--rust);" ${n ? '' : 'disabled'} onclick="dp_jpOpen()">🗑️ Supprimer l’historique de la période (${n})</button></div>`;
}
function dp_renderJournalMouvements(){
  const all = dp_buildJournalItems();
  const counts = {
    tous: all.length,
    retard: all.filter(i=>i.kind==='retard').length,
    modification: all.filter(i=>i.kind==='modification').length,
    suppression: all.filter(i=>i.kind==='suppression').length
  };
  let items = all;
  { const t = todayISO(); let a = t, b = t;
    const manual = dp_journalStart || dp_journalEnd;
    if(manual){ a = dp_journalStart || '0000-00-00'; b = dp_journalEnd || '9999-12-31'; }
    else if(dp_jPeriod === 'hier'){ const d = new Date(); d.setDate(d.getDate()-1); a = b = dp_isoLocal(d); }
    else if(dp_jPeriod === 'semaine'){ a = dp_startOfWeek(t); }
    items = items.filter(i=>{ const d = dp_dayOf(i.at); return d >= a && d <= b; }); }

  const fchip = (id,label,color)=>`<button class="filter-chip ${dp_journalFilter===id?'active':''}" style="${dp_journalFilter===id?`background:${color};border-color:${color};color:#fff;`:''}" onclick="dp_journalFilter='${id}';dp_render()">${label} (${counts[id]})</button>`;
  const header = `<div class="ticket" style="border-color:var(--forest);background:var(--surface);">
    <div style="font-size:13px;font-weight:700;color:var(--forest);">🧾 Historique des mouvements</div>
    <div style="display:flex;align-items:end;gap:10px;flex-wrap:wrap;margin-top:10px;">
      <div class="field" style="flex:1;min-width:130px;margin:0;"><label>Du</label><input type="date" value="${dp_journalStart}" onchange="dp_journalStart=this.value;dp_render()" /></div>
      <div class="field" style="flex:1;min-width:130px;margin:0;"><label>Au</label><input type="date" value="${dp_journalEnd}" onchange="dp_journalEnd=this.value;dp_render()" /></div>
      ${(dp_journalStart||dp_journalEnd)?`<button class="btn ghost small" onclick="dp_journalStart='';dp_journalEnd='';dp_render()">✕ Effacer</button>`:''}
    </div>
    ${(dp_journalStart||dp_journalEnd) ? '' : `<div class="filter-row" style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:10px 0 0;">${[['jour','Aujourd’hui'],['hier','Hier'],['semaine','Semaine']].map(([id,l])=>`<button class="filter-chip ${dp_jPeriod===id?'active':''}" style="${dp_jPeriod===id?'background:var(--forest);border-color:var(--forest);color:#fff;':''}" onclick="dp_jPeriod='${id}';dp_render()">${l}</button>`).join('')}</div>`}
  </div>`;

  dp_jpIds = dp_jpDeletable(items).map(i=>i.j.id);
  const rows = items.map(i=>{
    const quand = `${dp_fmtDateTime(i.at)}`;
    const par = i.par ? ` · par ${esc(i.par)}` : '';
    if(i.kind==='retard'){
      const m = i.mouv;
      return `<div class="ticket" style="padding:12px 14px;border-left:4px solid var(--amber);">
        <div class="row-between"><div style="font-size:12.5px;font-weight:700;color:var(--amber);">⏰ Saisie en retard · ${i.retard} jour${i.retard>1?'s':''}</div></div>
        <div class="sub" style="font-size:11.5px;color:var(--ink-muted);margin:2px 0 8px;">Saisi le ${fmtDateShort(i.jourSaisie)} à ${dp_fmtTime(m.creeLe)}${par}</div>
        ${dp_snapLine(m)}
      </div>`;
    }
    const j = i.j;
    if(i.kind==='purge_journal'){
      return `<div class="ticket" style="padding:12px 14px;border-left:4px solid var(--ink-muted);">
        <div style="font-size:12.5px;font-weight:700;color:var(--ink-muted);">🧹 Historique supprimé</div>
        <div class="sub" style="font-size:11.5px;color:var(--ink-muted);margin:2px 0 0;">${quand}${par} · ${j.nb||0} entrée(s) du ${j.du ? fmtDateShort(j.du) : '—'} au ${j.au ? fmtDateShort(j.au) : '—'}</div>
      </div>`;
    }
    if(i.kind==='modification'){
      const keys = Object.keys(DP_SNAP_FIELDS).filter(k=> JSON.stringify((j.avant||{})[k]) !== JSON.stringify((j.apres||{})[k]));
      const diff = keys.length
        ? keys.map(k=>`<div style="font-size:12px;margin-top:3px;"><b>${DP_SNAP_FIELDS[k]}</b> : <span style="color:var(--rust);text-decoration:line-through;">${esc(dp_fmtSnapVal(k,(j.avant||{})[k]))}</span> → <span style="color:var(--moss);font-weight:600;">${esc(dp_fmtSnapVal(k,(j.apres||{})[k]))}</span></div>`).join('')
        : `<div style="font-size:12px;color:var(--ink-muted);margin-top:3px;">Aucun champ principal modifié.</div>`;
      return `<div class="ticket" style="padding:12px 14px;border-left:4px solid var(--bar);">
        <div style="font-size:12.5px;font-weight:700;color:var(--bar);">✏️ Modification</div>
        <div class="sub" style="font-size:11.5px;color:var(--ink-muted);margin:2px 0 8px;">${quand}${par}</div>
        ${dp_snapLine(j.apres)}
        <div style="margin-top:6px;">${diff}</div>
      </div>`;
    }
    return `<div class="ticket" style="padding:12px 14px;border-left:4px solid var(--rust);">
      <div style="font-size:12.5px;font-weight:700;color:var(--rust);">🗑️ Suppression</div>
      <div class="sub" style="font-size:11.5px;color:var(--ink-muted);margin:2px 0 8px;">${quand}${par}</div>
      ${dp_snapLine(j.avant)}
    </div>`;
  }).join('');

  return header + dp_jpBox(items) + (rows || `<p style="font-size:12.5px;color:var(--ink-muted);">Aucune activité${(dp_journalStart||dp_journalEnd) ? ' sur cette période' : ' ' + ({jour:'aujourd’hui',hier:'hier',semaine:'cette semaine'})[dp_jPeriod]}.</p>`);
}

/* ==================== ARCHIVAGE AUTOMATIQUE DES DÉPENSES ====================
   Tous les N jours (10 par défaut, réglable), à l'ouverture de Dépenses par l'administratrice, les mouvements plus vieux que
   « jours de détail » (10 par défaut, réglable) sont archivés : 1) fichier Excel créé, 2) envoyé par mail (script Google, réponse attendue),
   3) copié dans la base (depenses_archives), 4) copie des achats par jour (pour la Cuisine), résumé par mois, avances du Pointage protégées,
   5) SEULEMENT ensuite : suppression par lots + « Report de solde » (le solde théorique ne change pas). Échec = rien n'est supprimé + bandeau « Réessayer maintenant ». */
const DP_ARCH_COL = db.collection('depenses_archives');
let dp_arch = { loaded:false, loading:false, cfg:{ freq:10, keep:10, mailUrl:'', mailKey:'' }, res:{ mois:{}, until:'', lastRun:'', runs:[] }, busy:false, step:'', err:'', info:'', open:false, setup:false, copied:false, testMsg:'', testOk:null };
const dp_rnd = (n)=>Math.round((Number(n) || 0) * 100) / 100;
const dp_sleep = (ms)=>new Promise(r=>setTimeout(r, ms));
async function dp_archLoad(){
  if(!(session && session.isAdmin) || dp_arch.loaded || dp_arch.loading) return;
  dp_arch.loading = true;
  try{
    const [a, b] = await Promise.all([DP_ARCH_COL.doc('reglages').get(), DP_ARCH_COL.doc('resume').get()]);
    const c = a.exists ? (a.data() || {}) : {}, r = b.exists ? (b.data() || {}) : {};
    dp_arch.cfg = { freq:Math.max(1, Number(c.freq) || 10), keep:Math.max(1, Number(c.keep) || 10), mailUrl:c.mailUrl || '', mailKey:c.mailKey || '' };
    dp_arch.res = { mois:r.mois || {}, until:r.until || '', lastRun:r.lastRun || '', runs:r.runs || [] };
    if(!dp_arch.cfg.mailKey){ dp_arch.cfg.mailKey = Array.from(crypto.getRandomValues(new Uint8Array(12))).map(x=>x.toString(36).padStart(2, '0')).join(''); DP_ARCH_COL.doc('reglages').set({ mailKey:dp_arch.cfg.mailKey }, { merge:true }).catch(()=>{}); }
    dp_arch.loaded = true;
  }catch(e){ console.warn('Archivage', e); dp_arch.err = 'Lecture des réglages d’archivage impossible : ' + (e.message || e); }
  dp_arch.loading = false; dp_render(); dp_archAuto();
}
function dp_archSetCfg(k, v){
  if(k === 'freq' || k === 'keep'){ v = Math.round(Number(v) || 0); if(v < 1) v = 10; }
  dp_arch.cfg[k] = v; if(k === 'mailUrl') dp_arch.testMsg = '';
  DP_ARCH_COL.doc('reglages').set({ [k]:v }, { merge:true }).catch(e=>alert('Erreur d’enregistrement : ' + (e.message || e)));
  dp_render();
}
function dp_archScript(){
  return [
    "const CLE = '" + dp_arch.cfg.mailKey + "';",
    "const DEST = '" + DP_PURGE_MAIL + "';",
    "function doPost(e){",
    "  try{",
    "    const d = JSON.parse(e.postData.contents);",
    "    if(d.key !== CLE) return sortie({ ok:false, err:'cle' });",
    "    const opt = {};",
    "    if(d.b64) opt.attachments = [Utilities.newBlob(Utilities.base64Decode(d.b64), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', d.filename || 'archive.xlsx')];",
    "    MailApp.sendEmail(DEST, d.subject || 'Allo Sushi', d.text || '', opt);",
    "    return sortie({ ok:true });",
    "  }catch(err){ return sortie({ ok:false, err:String(err) }); }",
    "}",
    "function doGet(){ return sortie({ ok:true, info:'Allo Sushi archivage' }); }",
    "function sortie(o){ return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }"
  ].join('\n');
}
async function dp_archCopy(){ try{ await navigator.clipboard.writeText(dp_archScript()); dp_arch.copied = true; }catch(e){ dp_arch.copied = false; alert('Copie impossible : sélectionne le texte du script et copie-le à la main.'); } dp_render(); }
async function dp_archMail(payload){
  const url = dp_arch.cfg.mailUrl; if(!url) throw new Error('L’adresse du script Google n’est pas renseignée.');
  const ctl = new AbortController(), t = setTimeout(()=>ctl.abort(), 60000);
  let r;
  try{ r = await fetch(url, { method:'POST', headers:{ 'Content-Type':'text/plain;charset=utf-8' }, body:JSON.stringify({ key:dp_arch.cfg.mailKey, ...payload }), signal:ctl.signal }); }
  catch(e){ throw new Error('Le script Google ne répond pas (' + ((e && e.message) || e) + ').'); }
  finally{ clearTimeout(t); }
  let j = null; try{ j = await r.json(); }catch(e){}
  if(!j || !j.ok) throw new Error('Envoi du mail non confirmé' + (j && j.err ? ' (' + j.err + ')' : '') + '.');
  return true;
}
async function dp_archTest(){
  if(dp_arch.busy) return;
  dp_arch.testMsg = 'Test en cours…'; dp_arch.testOk = null; dp_render();
  try{ await dp_archMail({ subject:'Allo Sushi — test du script', text:'Le script Google fonctionne : les archives seront envoyées à cette adresse.' }); dp_arch.testMsg = 'Mail de test envoyé : vérifie la boîte ' + DP_PURGE_MAIL + '.'; dp_arch.testOk = true; }
  catch(e){ dp_arch.testMsg = e.message; dp_arch.testOk = false; }
  dp_render();
}
async function dp_archB64(file){ const u = new Uint8Array(await file.arrayBuffer()); let s = ''; for(let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); }
function dp_archPlan(){
  const d0 = new Date(); d0.setDate(d0.getDate() - dp_arch.cfg.keep); let au = dp_isoLocal(d0);
  const pend = dp_pending.map(x=>x.date || '').filter(Boolean).sort()[0];   // un retrait de caisse en attente bloque l'archivage à partir de sa date
  if(pend){ const d = new Date(pend + 'T00:00:00'); d.setDate(d.getDate() - 1); const lim = dp_isoLocal(d); if(lim < au) au = lim; }
  const rows = dp_mouvements.filter(m=>(m.date || '') && m.date <= au), dels = rows.filter(m=>m.id !== DP_REPORT_ID);
  if(!dels.length) return { none:true, au };
  return { au, du:dels.map(m=>m.date).sort()[0], rows, dels, nb:dels.length, net:dp_rnd(dp_computeSolde(dels)) };
}
function dp_archDue(){
  const A = dp_arch; if(!A.loaded || A.busy || A.err || !A.cfg.mailUrl || !A.res.lastRun) return false;   // 1er archivage : toujours lancé à la main
  return Math.round((new Date(todayISO() + 'T00:00:00') - new Date(A.res.lastRun + 'T00:00:00')) / 86400000) >= A.cfg.freq;
}
function dp_archAuto(){
  if(!(session && session.isAdmin) || !dp_mouvReady || activeModule !== 'depenses' || !dp_archDue()) return;
  if(dp_archPlan().none) return;
  dp_archRun(false, true);
}
async function dp_archPt(){   // le Pointage doit être lu et les avances de Dépenses doivent y être recopiées AVANT toute suppression
  const ready = ()=>Object.keys(pt_ready).every(k=>pt_ready[k]);
  if(typeof pt_start === 'function') pt_start();
  for(let i = 0; i < 80 && !ready(); i++) await dp_sleep(500);
  if(!ready()) throw new Error('Le Pointage n’a pas pu être lu : les avances ne sont pas protégées, rien n’est supprimé.');
  for(let i = 0; i < 40 && av_busy; i++) await dp_sleep(250);
  await av_sync();
  for(let i = 0; i < 40 && av_busy; i++) await dp_sleep(250);
}
async function dp_archRun(manual, skipConfirm){
  const A = dp_arch; if(A.busy) return;
  if(!(session && session.isAdmin)){ alert('Réservé à l’administratrice.'); return; }
  if(!currentUser){ askUserName(false); if(!currentUser) return; }
  if(!A.cfg.mailUrl){ A.err = 'L’envoi du mail n’est pas encore configuré (ouvre « Réglages de l’archivage »).'; dp_render(); return; }
  const plan = dp_archPlan();
  if(plan.none){ A.err = ''; A.info = 'Rien à archiver pour le moment (jusqu’au ' + fmtDateShort(plan.au) + ').'; dp_render(); return; }
  if(manual && !skipConfirm && !confirm(`${plan.nb} mouvement(s) du ${fmtDateShort(plan.du)} au ${fmtDateShort(plan.au)} vont être archivés : fichier envoyé par mail et copié dans la base, puis remplacés par un Report de solde de ${dp_fmtMoney(plan.net)}.\n\nLe solde théorique ne change pas. Continuer ?`)) return;
  A.busy = true; A.err = ''; A.info = ''; A.step = 'Préparation…'; dp_render();
  const lockRef = DP_ARCH_COL.doc('verrou'); let locked = false;
  try{
    await db.runTransaction(async tx=>{ const s = await tx.get(lockRef), d = s.exists ? (s.data() || {}) : {}; if(d.at && Date.now() - Number(d.at) < 900000) throw new Error('Un archivage est déjà en cours sur un autre appareil. Réessaie dans quelques minutes.'); tx.set(lockRef, { at:Date.now(), par:currentUser }); });
    locked = true;
    const now = new Date().toISOString(), FV = firebase.firestore.FieldValue;
    A.step = 'Création du fichier…'; dp_render();
    const file = dp_purgeBuildFile({ rows:plan.rows, du:plan.du, au:plan.au }), b64 = await dp_archB64(file);
    A.step = 'Envoi du mail…'; dp_render();
    await dp_archMail({ subject:'Allo Sushi — archive des dépenses du ' + plan.du + ' au ' + plan.au, text:'Sauvegarde ' + (manual ? 'manuelle' : 'automatique') + ' : ' + plan.nb + ' mouvement(s) du ' + plan.du + ' au ' + plan.au + '. Solde archivé : ' + plan.net + ' DA. Archive faite par ' + currentUser + '.', filename:file.name, b64 });
    A.step = 'Copie dans la base de données…'; dp_render();
    const tag = plan.au + '_' + Date.now(), CH = 600000, n = Math.ceil(b64.length / CH);
    for(let i = 0; i < n; i++) await DP_ARCH_COL.doc('fichier_' + tag + '_' + i).set({ kind:'fichier', du:plan.du, au:plan.au, name:file.name, i, n, b64:b64.slice(i * CH, (i + 1) * CH), at:now, par:currentUser });
    const byDay = {};   // achats par jour : la Cuisine continue de les lire pour le suivi du stock
    plan.dels.forEach(m=>{ if(m.type !== 'Achat') return; (byDay[m.date] = byDay[m.date] || []).push({ type:'Achat', articleNom:m.articleNom || '', quantite:Number(m.quantite) || 0, unite:m.unite || '', heure:m.heure || '', montant:Number(m.montant) || 0, fournisseur:m.fournisseur || '', date:m.date }); });
    const days = Object.keys(byDay);
    for(let i = 0; i < days.length; i += 400){ const b = db.batch(); days.slice(i, i + 400).forEach(d=>b.set(DP_ARCH_COL.doc('achats_' + d), { date:d, items:FV.arrayUnion(...byDay[d]) }, { merge:true })); await b.commit(); }
    const avs = plan.dels.filter(m=>m.type === 'Charge' && m.estAvanceSalaire);
    if(avs.length){
      A.step = 'Avances du Pointage…'; dp_render();
      await dp_archPt();
      const snaps = await Promise.all(avs.map(m=>pt_entriesCol.doc('avc_' + m.id).get())), b = db.batch(); let k = 0;
      snaps.forEach(s=>{ if(s.exists){ b.set(s.ref, { archivee:true, archiveeLe:now }, { merge:true }); k++; } });
      if(k) await b.commit();
    }
    A.step = 'Report de solde…'; dp_render();
    const old = dp_mouvements.find(m=>m.id === DP_REPORT_ID);
    let run = old ? (Number(old.montant) || 0) : 0;
    const run0 = { le:now, par:currentUser, du:plan.du, au:plan.au, nb:plan.nb, net:plan.net, auto:!manual };
    const purges = ((old && old.purges) || []).concat([run0]), repDate = (old && old.date && old.date > plan.au) ? old.date : plan.au;
    const dels = plan.dels.slice().sort((a, b)=>(a.date || '').localeCompare(b.date || ''));
    for(let i = 0; i < dels.length; i += 300){
      const lot = dels.slice(i, i + 300), batch = db.batch(), mois = {};
      lot.forEach(m=>{
        batch.delete(dp_mouvCol.doc(m.id));
        const sg = dp_typeMeta(m.type).sign, v = Number(m.montant) || 0; run += dp_sign(m) * v;
        const k = String(m.date).slice(0, 7), o = mois[k] = mois[k] || { dep:0, rec:0, av:0, n:0 };
        o.n++; if(sg > 0) o.rec += v; else if(m.estAvanceSalaire) o.av += v; else o.dep += v;
      });
      run = dp_rnd(run);
      batch.set(dp_mouvCol.doc(DP_REPORT_ID), { id:DP_REPORT_ID, type:'Report', date:repDate, montant:run, libelle:'Report de solde', creePar:(old && old.creePar) || currentUser, creeLe:(old && old.creeLe) || now, modifiePar:currentUser, modifieLe:now, purges });
      const mm = {}; Object.keys(mois).forEach(k=>{ const o = mois[k]; mm[k] = { dep:FV.increment(dp_rnd(o.dep)), rec:FV.increment(dp_rnd(o.rec)), av:FV.increment(dp_rnd(o.av)), n:FV.increment(o.n) }; });
      const last = i + 300 >= dels.length;
      batch.set(DP_ARCH_COL.doc('resume'), { mois:mm, ...(last ? { until:plan.au, lastRun:todayISO(), runs:FV.arrayUnion(run0) } : {}) }, { merge:true });
      await batch.commit();
    }
    const r = await DP_ARCH_COL.doc('resume').get(), rd = r.exists ? (r.data() || {}) : {};
    A.res = { mois:rd.mois || {}, until:rd.until || '', lastRun:rd.lastRun || '', runs:rd.runs || [] };
    A.err = ''; A.info = 'Archivé jusqu’au ' + fmtDateShort(plan.au) + ' (' + plan.nb + ' mouvements).';
  }catch(e){ console.error(e); A.err = (e && e.message) || String(e); }
  finally{ if(locked) { try{ await lockRef.set({ at:0 }); }catch(e){} } A.busy = false; A.step = ''; dp_render(); }
}
function dp_archBox(){
  if(!(session && session.isAdmin)) return '';
  const A = dp_arch; if(!A.loaded && !A.err) return '';
  const monthName = (k)=>new Date(k + '-01T12:00:00').toLocaleDateString('fr-FR', { month:'long', year:'numeric' });
  const banner = A.err ? `<div class="ticket" style="padding:12px 14px;border-color:var(--rust);background:var(--rust-bg);">
    <div style="font-size:13px;font-weight:700;color:var(--rust);margin-bottom:4px;">⚠️ Archivage non terminé</div>
    <div style="font-size:12.5px;line-height:1.5;margin-bottom:8px;">${esc(A.err)}<br><span style="color:var(--ink-muted);">Rien n’a été supprimé tant que l’archivage n’est pas réussi.</span></div>
    <button class="btn small" style="background:var(--rust);border-color:var(--rust);" onclick="dp_archRun(true, true)" ${A.busy ? 'disabled' : ''}>🔄 Réessayer maintenant</button></div>` : '';
  if(!A.loaded) return banner;
  const ms = Object.keys(A.res.mois || {}).sort().reverse();
  let next = '';
  if(A.res.lastRun){ const d = new Date(A.res.lastRun + 'T12:00:00'); d.setDate(d.getDate() + A.cfg.freq); next = dp_isoLocal(d); }
  const status = A.busy ? `⏳ ${esc(A.step || 'En cours…')}` : (!A.cfg.mailUrl ? '⚠️ L’envoi du mail n’est pas encore configuré : ouvre les réglages ci-dessous.' : (A.res.lastRun ? `Dernier archivage : ${fmtDateShort(A.res.lastRun)} · archivé jusqu’au ${A.res.until ? fmtDateShort(A.res.until) : '—'} · prochain : à partir du ${fmtDateShort(next)}` : 'Aucun archivage fait pour l’instant : lance le premier à la main (ensuite, ce sera automatique).'));
  const months = A.open ? (ms.length ? `<div style="margin-top:8px;">${ms.map(k=>{ const o = A.res.mois[k] || {}, net = dp_rnd((o.rec || 0) - (o.dep || 0) - (o.av || 0)); return `<div style="padding:6px 0;border-top:1px solid var(--line);font-size:12.5px;"><div style="font-weight:700;text-transform:capitalize;">${monthName(k)} <span style="font-weight:400;color:var(--ink-muted);">· ${o.n || 0} mouvement(s)</span></div><div class="row-between"><span>Total dépensé</span><span class="mono">${dp_fmtMoney(o.dep || 0)}</span></div><div class="row-between"><span>Total reçu</span><span class="mono">${dp_fmtMoney(o.rec || 0)}</span></div><div class="row-between"><span>Total avances</span><span class="mono">${dp_fmtMoney(o.av || 0)}</span></div><div class="row-between" style="font-weight:700;"><span>Net</span><span class="mono">${dp_fmtMoney(net)}</span></div></div>`; }).join('')}</div>` : `<div style="font-size:12.5px;color:var(--ink-muted);margin-top:8px;">Aucun mois archivé pour l’instant.</div>`) : '';
  const setup = A.setup ? `<div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--line);">
    <div style="display:flex;gap:10px;flex-wrap:wrap;">
      <div class="field" style="flex:1;min-width:120px;margin:0 0 8px;"><label>Archiver tous les (jours)</label><input type="number" min="1" value="${A.cfg.freq}" onchange="dp_archSetCfg('freq', this.value)" /></div>
      <div class="field" style="flex:1;min-width:120px;margin:0 0 8px;"><label>Jours de détail gardés</label><input type="number" min="1" value="${A.cfg.keep}" onchange="dp_archSetCfg('keep', this.value)" /></div>
    </div>
    <div style="font-size:13px;font-weight:700;margin:6px 0;">Envoi du mail (script Google), 4 étapes</div>
    <div style="font-size:12.5px;line-height:1.6;">
      <b>1.</b> Ouvre <b>script.google.com</b> avec le compte <b>${DP_PURGE_MAIL}</b> et clique « Nouveau projet ».<br>
      <b>2.</b> Efface tout le code, colle le script ci-dessous (bouton « Copier le script »), puis enregistre (💾).<br>
      <b>3.</b> Clique « Déployer » › « Nouveau déploiement » › roue ⚙️ › « Application Web ». Mets <b>Exécuter en tant que : Moi</b> et <b>Qui a accès : Tout le monde</b>, puis « Déployer » et « Autoriser l’accès » (compte › Paramètres avancés › Accéder au projet › Autoriser).<br>
      <b>4.</b> Copie l’« URL de l’application Web » (elle finit par <b>/exec</b>), colle-la ci-dessous, puis clique « Envoyer un test ».
    </div>
    <pre style="font-size:11px;line-height:1.4;background:var(--paper-2, #f4f1ea);border:1px solid var(--line);border-radius:8px;padding:10px;margin:8px 0;white-space:pre-wrap;word-break:break-all;user-select:all;">${esc(dp_archScript())}</pre>
    <button class="btn ghost small" onclick="dp_archCopy()">${A.copied ? '✓ Script copié' : '📋 Copier le script'}</button>
    <div class="field" style="margin:10px 0 8px;"><label>URL de l’application Web (…/exec)</label><input type="text" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(A.cfg.mailUrl)}" onchange="dp_archSetCfg('mailUrl', this.value.trim())" /></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;"><button class="btn small" onclick="dp_archTest()" ${(!A.cfg.mailUrl || A.busy) ? 'disabled' : ''}>✉️ Envoyer un test</button>${A.testMsg ? `<span style="font-size:12.5px;color:${A.testOk === false ? 'var(--rust)' : 'var(--forest)'};">${esc(A.testMsg)}</span>` : ''}</div>
  </div>` : '';
  return banner + `<div class="ticket" style="padding:12px 14px;">
    <div class="row-between" style="margin-bottom:6px;"><div style="font-size:13px;font-weight:700;">📦 Archivage automatique des dépenses</div>
      <div style="display:flex;gap:6px;"><button class="btn ghost small" onclick="dp_arch.open=!dp_arch.open;dp_render()">${A.open ? 'Masquer' : 'Mois archivés'}</button><button class="btn ghost small" onclick="dp_arch.setup=!dp_arch.setup;dp_render()">⚙️ Réglages</button></div></div>
    <div style="font-size:12.5px;line-height:1.5;color:var(--ink-muted);">${status}${A.info && !A.busy ? '<br><span style="color:var(--forest);">' + esc(A.info) + '</span>' : ''}</div>
    <div style="margin-top:8px;"><button class="btn small" onclick="dp_archRun(true)" ${(A.busy || !A.cfg.mailUrl) ? 'disabled' : ''}>📦 Archiver maintenant</button></div>
    ${months}${setup}
  </div>`;
}
/* Avances archivées : la copie reste dans le Pointage (pointage_entries, archivee:true) ; on peut la corriger ou la supprimer ici (le solde de Dépenses ne bouge pas). */
let dp_archAv = { list:null, loading:false };
function dp_archAvLoad(force){
  if(dp_archAv.loading || (dp_archAv.list && !force)) return;
  dp_archAv.loading = true;
  pt_entriesCol.where('archivee', '==', true).get().then(sn=>{ dp_archAv.list = sn.docs.map(d=>({ id:d.id, ...d.data() })).filter(e=>e.kind === 'avance'); })
    .catch(e=>{ console.warn(e); dp_archAv.list = []; }).then(()=>{ dp_archAv.loading = false; dp_render(); });
}
function dp_archAvName(code){ const e = dp_ptEmp[code] || dp_ptEmp[String(code)]; return (e && e.name) || (typeof PT_DEFAULT_NAMES !== 'undefined' && PT_DEFAULT_NAMES[code]) || ('Code ' + code); }
function dp_archAvHtml(){
  if(!(session && session.isAdmin)) return '';
  dp_archAvLoad();
  let L = (dp_archAv.list || []).slice().sort((a, b)=>String(b.date || '').localeCompare(String(a.date || '')));
  if(dp_avanceNomFilter !== 'Tous') L = L.filter(e=>dp_archAvName(e.code) === dp_avanceNomFilter);
  if(dp_avanceDateStart) L = L.filter(e=>e.date >= dp_avanceDateStart);
  if(dp_avanceDateEnd) L = L.filter(e=>e.date <= dp_avanceDateEnd);
  if(!L.length) return '';
  const tot = L.reduce((s, e)=>s + (Number(e.amount) || 0), 0);
  return `<h2 class="section">Avances archivées</h2><div class="ticket" style="padding:12px 14px;">
    <div class="row-between" style="margin-bottom:6px;font-size:12.5px;color:var(--ink-muted);"><span>Gardées dans le Pointage · le solde de Dépenses ne change pas</span><span class="mono" style="font-weight:700;color:var(--rust);">${dp_fmtMoney(tot)}</span></div>
    ${L.map(e=>`<div class="movement-row" style="padding:6px 0;"><div><div style="font-weight:500;">👤 ${esc(dp_archAvName(e.code))}</div><div class="sub" style="margin:0;">${fmtDateShort(e.date)} · archivée</div></div>
      <div style="display:flex;align-items:center;gap:6px;"><div class="mono" style="font-weight:600;color:var(--rust);">${dp_fmtMoney(e.amount)}</div>
      <button class="x-btn" style="color:var(--forest);font-size:13px;" onclick="dp_archAvEdit('${e.id}')">✏️</button><button class="x-btn" onclick="dp_archAvDel('${e.id}')">✕</button></div></div>`).join('')}
  </div>`;
}
async function dp_archAvEdit(id){
  const e = (dp_archAv.list || []).find(x=>x.id === id); if(!e) return;
  const v = prompt('Nouveau montant de l’avance (DA) :', String(e.amount || '')); if(v === null) return;
  const n = dp_parseNum(v); if(!(n > 0)){ alert('Montant invalide.'); return; }
  try{ await pt_entriesCol.doc(id).set({ amount:n, modifieLe:new Date().toISOString(), modifiePar:currentUser || '' }, { merge:true }); e.amount = n; dp_render(); }catch(err){ alert('Erreur : ' + (err.message || err)); }
}
async function dp_archAvDel(id){
  if(!confirm('Supprimer cette avance archivée ? Elle sera retirée de la paie du Pointage (le solde de Dépenses ne change pas).')) return;
  try{ await sup_del(pt_entriesCol.doc(id)); dp_archAv.list = (dp_archAv.list || []).filter(x=>x.id !== id); dp_render(); }catch(err){ alert('Erreur : ' + (err.message || err)); }
}
async function dp_deleteMouvement(id){
  const m = dp_mouvements.find(x=>x.id===id);
  if(m && m.type==='Report'){ alert('Pour supprimer le « Report de solde », utilise le bouton « Supprimer le report » sur sa ligne (administratrice).'); return; }
  if(m && m.source==='caisse' && !(session && session.isAdmin)){ alert('Cette entrée vient de la Caisse (retrait confirmé) : seule l’administratrice peut la supprimer.'); return; }
  if(m && dp_tooOld(m)){ alert(DP_TOOOLD_MSG); return; }
  if(m){
    const closure = dp_closureFor(m.date);
    if(closure){ alert(`Cette période (${fmtDateShort(closure.dateDebut)} → ${fmtDateShort(closure.dateFin)}) est clôturée. Réouvrez-la dans l'onglet Clôtures pour modifier.`); return; }
  }
  if(!confirm('Supprimer ce mouvement ?')) return;
  await sup_del(dp_mouvCol.doc(id));
  if(m) await dp_logJournal('suppression', id, m, null);
}
function dp_render(){
  if(dp_skipGrab) dp_skipGrab = false; else dp_grabForm();
  const active = document.activeElement;
  const activeId = (active && active.id) ? active.id : null;
  let selStart=null, selEnd=null;
  if(active && typeof active.selectionStart === 'number'){ selStart = active.selectionStart; selEnd = active.selectionEnd; }

  const isAdmin = session && session.isAdmin;
  if(dp_currentTab==='tableau' || dp_currentTab==='pointage' || dp_currentTab==='clotures') dp_currentTab = 'mouvements';
  if(dp_currentTab==='verification' && !dp_canVerify()) dp_currentTab = 'mouvements';
  if(dp_currentTab==='historique') dp_currentTab = dp_canSeeVerificationHistory() ? 'verification' : 'mouvements';
  if(dp_currentTab==='avances' || (!isAdmin && dp_currentTab==='clotures')) dp_currentTab = 'mouvements';
  if(dp_currentTab==='prix' && !isAdmin) dp_currentTab = 'mouvements';

  dp_renderTabs();
  const main = document.getElementById('depenses-main');
  if(dp_currentTab==='mouvements') main.innerHTML = dp_renderMouvementsTab();
  else if(dp_currentTab==='verification') main.innerHTML = dp_renderVerificationBox() + (dp_canSeeVerificationHistory() ? '<h2 class="section">Historique</h2>' + dp_renderHistoriqueTab() : '');
  else if(dp_currentTab==='historique') main.innerHTML = dp_renderHistoriqueTab();
  else if(dp_currentTab==='clotures') main.innerHTML = dp_renderCloturesTab();
  else if(dp_currentTab==='prix') main.innerHTML = dp_renderPrixTab();
  else main.innerHTML = dp_renderMouvementsTab();

  if(activeId){
    const el = document.getElementById(activeId);
    if(el){ el.focus(); if(selStart!=null && el.setSelectionRange){ try{ el.setSelectionRange(selStart, selEnd); }catch(e){} } }
  }
}
function dp_setTab(t){ dp_currentTab = t; dp_render(); }
function dp_renderTabs(){
  const isAdmin = session && session.isAdmin;
  const tabs = isAdmin
    ? [ {id:'mouvements', label:'Mouvements'}, {id:'verification', label:'🔎 Vérification'}, {id:'prix', label:'💲 Prix d’achat'} ]
    : [ {id:'mouvements', label:'Mouvements'}, {id:'verification', label:'🔎 Vérification'} ];
  document.getElementById('depenses-tabs').innerHTML = tabs.map(t=>`
    <button class="${dp_currentTab===t.id?'active':''}" onclick="dp_setTab('${t.id}')">${esc(t.label)}</button>
  `).join('');
}

/* ---------------- Onglet Prix d'achat (administrateur seulement) ----------------
   Une seule question : « Combien me coûte chaque ingrédient ? »
   Prix = moyenne pondérée des achats des 30 derniers jours (mouvements en cours + achats archivés par jour).
   Flèche rouge ▲ si ce prix est plus haut que la moyenne des 30 jours précédents, verte ▼ s'il est plus bas (quel que soit l'écart). */
let dp_prixArch = null, dp_prixBusy = false, dp_prixErr = '';
const dp_prixUnit = (u)=>{ u = String(u || '').trim().toLowerCase(); if(u === 'kg') return ['p', 1000]; if(u === 'g') return ['p', 1]; if(u === 'l') return ['v', 1000]; if(u === 'cl') return ['v', 10]; if(u === 'ml') return ['v', 1]; return ['u', 1]; };
const dp_prixNorm = (x)=>String(x || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function dp_prixDay(n){ const d = new Date(); d.setDate(d.getDate() - n); return toLocalISO(d); }
async function dp_prixLoad(){
  if(dp_prixBusy) return; dp_prixBusy = true; dp_prixErr = '';
  try{
    const s = await DP_ARCH_COL.where('date', '>=', dp_prixDay(60)).get(), L = [];
    s.docs.forEach(d=>{ if(String(d.id).indexOf('achats_') === 0) ((d.data() || {}).items || []).forEach(it=>L.push(it)); });
    dp_prixArch = L;
  }catch(e){ dp_prixErr = 'Lecture des achats archivés impossible (' + (e && e.code || e) + ').'; dp_prixArch = []; }
  dp_prixBusy = false; if(dp_currentTab === 'prix') dp_render();
}
function dp_prixCalc(nom){
  const key = dp_prixNorm(nom), d30 = dp_prixDay(30), d60 = dp_prixDay(60), seen = {};
  const all = dp_mouvements.concat(dp_prixArch || []).filter(m=>{
    if(!m || m.type !== 'Achat' || dp_prixNorm(m.articleNom) !== key || !(Number(m.quantite) > 0) || !(Number(m.montant) > 0) || String(m.date || '') < d60) return false;
    const sig = [m.date, m.heure, m.quantite, m.montant, m.unite].join('|'); if(seen[sig]) return false; seen[sig] = 1; return true;   // un achat archivé ET encore présent n'est compté qu'une fois
  });
  if(!all.length) return null;
  const fam = dp_prixUnit(all[all.length - 1].unite)[0];
  const moy = (from, to)=>{ let q = 0, mt = 0; all.forEach(m=>{ const [f, k] = dp_prixUnit(m.unite); if(f !== fam || m.date < from || m.date > to) return; q += Number(m.quantite) * k; mt += Number(m.montant); }); return q > 0 ? mt / q : null; };
  const cur = moy(d30, '9999'), prev = moy(d60, dp_prixDay(31));
  return cur === null ? null : { fam, pu:cur, prev };
}
function dp_renderPrixTab(){
  if(dp_prixArch === null){ dp_prixLoad(); return '<div class="ticket" style="padding:16px;color:var(--ink-muted)">Chargement…</div>'; }
  const PAR = { p:'le kg', v:'le litre', u:'l’unité' }, BASE = { p:1000, v:1000, u:1 };
  const line = 'display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:10px 0;font-size:15px;';
  const ings = (dp_cfg.ingredients || []).filter(i=>i && i.n && !i.off);
  let h = '<div class="ticket" style="padding:16px 18px">';
  h += '<div style="font-size:16px;font-weight:600;margin-bottom:8px">Combien me coûte chaque ingrédient ?</div>';
  if(dp_prixErr) h += '<div style="color:var(--rust);font-size:13px;margin-bottom:8px">' + esc(dp_prixErr) + '</div>';
  ings.forEach((i, k)=>{
    const p = dp_prixCalc(i.n);
    let right = '<span style="color:var(--ink-muted);font-size:13px">pas encore d’achat</span>';
    if(p){
      let arrow = '';
      if(p.prev !== null && p.prev > 0){
        const pct = (p.pu - p.prev) / p.prev * 100, r = Math.round(Math.abs(pct) * 10) / 10;
        if(p.pu > p.prev) arrow = '<span style="color:var(--rust);font-size:13px;margin-right:8px">▲ +' + (r < 0.1 ? '0,1' : String(r).replace('.', ',')) + ' %</span>';
        else if(p.pu < p.prev) arrow = '<span style="color:var(--moss);font-size:13px;margin-right:8px">▼ −' + (r < 0.1 ? '0,1' : String(r).replace('.', ',')) + ' %</span>';
      }
      right = '<span>' + arrow + '<b>' + Math.round(p.pu * BASE[p.fam]).toLocaleString('fr-FR') + ' DA</b> <span style="color:var(--ink-muted);font-size:13px">' + PAR[p.fam] + '</span></span>';
    }
    h += '<div style="' + line + (k ? 'border-top:1px solid var(--line);' : '') + '"><span>' + esc(i.n) + '</span>' + right + '</div>';
  });
  if(!ings.length) h += '<div style="color:var(--ink-muted)">Aucun ingrédient dans la liste.</div>';
  h += '</div>';
  return h;
}

/* ---------------- Onglet Tableau de bord ---------------- */
function dp_exportMouvementsExcel(){
  if(!(session && session.isAdmin)){ alert('Seule l’administratrice peut exporter les mouvements.'); return; }
  if(typeof XLSX==='undefined'){ alert('Le module Excel n’est pas disponible. Vérifiez votre connexion puis réessayez.'); return; }

  let rows = dp_mouvements.slice();
  if(dp_dateFilterStart) rows = rows.filter(m=>m.date>=dp_dateFilterStart);
  if(dp_dateFilterEnd) rows = rows.filter(m=>m.date<=dp_dateFilterEnd);
  rows = rows.filter(dp_typeMatch);
  if(dp_searchTerm.trim()){
    const q=dp_searchTerm.trim().toLowerCase();
    rows=rows.filter(m=>[m.libelle,m.articleNom,m.fournisseur,m.employeNom,m.creePar,m.modifiePar,m.type,m.unite].filter(Boolean).join(' ').toLowerCase().includes(q));
  }
  rows.sort((a,b)=> (a.date||'').localeCompare(b.date||'') || (a.creeLe||'').localeCompare(b.creeLe||''));

  const exportRows = rows.map(m=>{
    const sign = dp_typeMeta(m.type).sign;
    const montant = Number(m.montant)||0;
    return {
      'Date': m.date || '',
      'Heure': dp_fmtTime(m.creeLe),
      'Type': m.type || '',
      'Sens': sign>0 ? 'Entrée' : 'Sortie',
      'Désignation / Motif': m.articleNom || m.libelle || '',
      'Quantité': m.quantite ?? '',
      'Unité': m.unite || '',
      'Prix unitaire (DA)': (m.type==='Achat' && m.quantite) ? montant/Number(m.quantite) : '',
      'Montant (DA)': montant,
      'Fournisseur': m.fournisseur || '',
      'Employé': m.employeNom || '',
      'Avance salaire': m.estAvanceSalaire ? 'Oui' : 'Non',
      'Saisi par': m.creePar || '',
      'Date/heure saisie': m.creeLe || '',
      'Modifié par': m.modifiePar || '',
      'Date/heure modification': m.modifieLe || '',
      'Pointé': m.pointe ? 'Oui' : 'Non',
      'ID mouvement': m.id || ''
    };
  });

  const ws = XLSX.utils.json_to_sheet(exportRows.length ? exportRows : [{ 'Information':'Aucun mouvement pour les critères sélectionnés.' }]);
  ws['!cols']=[
    {wch:12},{wch:8},{wch:14},{wch:10},{wch:30},{wch:12},{wch:10},{wch:18},{wch:16},{wch:24},{wch:22},{wch:16},{wch:18},{wch:24},{wch:18},{wch:26},{wch:10},{wch:30}
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Mouvements');

  const filters = [];
  if(dp_dateFilterStart) filters.push('du_'+dp_dateFilterStart);
  if(dp_dateFilterEnd) filters.push('au_'+dp_dateFilterEnd);
  const suffix = filters.length ? '_'+filters.join('_') : '_tous';
  XLSX.writeFile(wb, `mouvements_depenses${suffix}.xlsx`);
}

function dp_signedAmt(m){
  if(dp_horsCaisse(m)) return dp_fmtMoney(Math.abs(Number(m.montant)||0));
  const v = dp_typeMeta(m.type).sign * (Number(m.montant)||0);
  return (v >= 0 ? '+' : '−') + dp_fmtMoney(Math.abs(Number(m.montant)||0));
}

/* ---------------- Retraits de caisse à confirmer ---------------- */
function dp_pendingBox(){
  if(!dp_pending.length) return '';
  const rows = dp_pending.slice().sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0).map(p=>{
    const val = dp_pendVals[p.id] !== undefined ? dp_pendVals[p.id] : String(p.montantCaisse != null ? p.montantCaisse : p.montant);
    return `<div class="movement-row" style="align-items:flex-end;gap:10px;flex-wrap:wrap;">
      <div style="flex:1;min-width:160px;">
        <div style="font-weight:500;"><span class="chip" style="color:var(--moss);background:var(--moss-bg);margin-right:5px;">Caisse</span>${p.remisPar ? 'Retrait à remettre par ' + esc(p.remisPar) : 'Retrait du ' + fmtDateShort(p.date)}${p.remisPar ? ' <span class="sub">· ' + fmtDateShort(p.date) + '</span>' : ''}</div>
        <div class="sub">Sorti de la caisse : <b>${dp_fmtMoney(p.montantCaisse != null ? p.montantCaisse : p.montant)}</b>${p.creePar ? ' · par ' + esc(p.creePar) : ''}</div>
      </div>
      <div style="display:flex;gap:8px;align-items:flex-end;">
        <div class="field" style="margin:0;width:120px;"><label>Montant reçu</label><input type="text" inputmode="decimal" value="${esc(val)}" oninput="dp_pendVals['${p.id}']=this.value" /></div>
        <button class="btn small" onclick="dp_confirmRetrait('${p.id}')">✓ Reçu</button>
        ${session && session.isAdmin ? `<button class="btn ghost small" style="color:var(--rust);" title="Supprimer cette entrée en attente (la ligne reste en Caisse)" onclick="dp_cancelRetrait('${p.id}')">🗑️</button>` : ''}
      </div>
    </div>`;
  }).join('');
  return `<div class="ticket" style="padding:14px 16px;border-color:var(--moss);">
    <div style="font-size:13px;font-weight:700;color:var(--moss);margin-bottom:4px;">💵 Retraits à confirmer (${dp_pending.length})</div>
    <div style="font-size:12px;color:var(--ink-muted);margin-bottom:8px;">Ces montants ne comptent dans le solde théorique qu’une fois confirmés. Si le montant reçu est différent, modifie-le avant de valider.</div>
    ${rows}
  </div>`;
}
async function dp_cancelRetrait(id){
  if(!(session && session.isAdmin)) return;
  const p = dp_pending.find(x=>x.id === id); if(!p) return;
  if(!confirm('Supprimer ce retrait en attente (' + dp_fmtMoney(p.montantCaisse != null ? p.montantCaisse : p.montant) + ' du ' + fmtDateShort(p.date) + ') ?\nLa ligne reste enregistrée dans la Caisse, mais elle ne sera plus proposée au gérant.')) return;
  try{ await dp_mouvCol.doc(id).set({ statut:'annule', annuleePar:currentUser || '', annuleLe:new Date().toISOString() }, { merge:true }); delete dp_pendVals[id]; }
  catch(e){ console.error(e); alert('Erreur : ' + e.message); }
}
async function dp_confirmRetrait(id){
  const p = dp_pending.find(x=>x.id === id); if(!p) return;
  if(!currentUser){ askUserName(false); if(!currentUser) return; }
  const raw = dp_pendVals[id] !== undefined ? dp_pendVals[id] : String(p.montantCaisse != null ? p.montantCaisse : p.montant);
  const v = dp_parseNum(raw);
  if(!(v > 0)){ alert('Saisis le montant réellement reçu.'); return; }
  const caisse = Number(p.montantCaisse != null ? p.montantCaisse : p.montant);
  const ecart = Math.round((v - caisse) * 100) / 100;
  if(ecart !== 0 && !confirm(`Le montant reçu (${dp_fmtMoney(v)}) est différent du retrait en caisse (${dp_fmtMoney(caisse)}).\nÉcart : ${ecart > 0 ? '+' : '−'}${dp_fmtMoney(Math.abs(ecart))}.\nConfirmer quand même ?`)) return;
  const upd = { statut:'confirme', montant:v, montantRecu:v, ecart, confirmePar:currentUser, confirmeLe:new Date().toISOString() };
  try{
    await dp_mouvCol.doc(id).set(upd, { merge:true });
    delete dp_pendVals[id];
  }catch(e){ console.error(e); alert('Erreur lors de la confirmation : ' + e.message); }
}

/* ---------------- Supprimer une période (avec Report de solde) ---------------- */
function dp_isoLocal(d){ return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); }
function dp_purgeLimit(){ const d = new Date(); d.setDate(d.getDate() - DP_PURGE_PROTECT_DAYS); return dp_isoLocal(d); }
function dp_purgeOpen(){
  if(!(session && session.isAdmin)){ alert('Réservé à l’administratrice.'); return; }
  dp_purge = { step:'pick', au:'' }; dp_purgeFile = null; dp_render();
}
function dp_purgeClose(){ dp_purge = null; dp_purgeFile = null; dp_render(); }
function dp_purgeCheck(){
  const p = dp_purge || {}, all = dp_mouvements;
  const dates = all.map(m=>m.date).filter(Boolean).sort();
  if(!dates.length) return { err:'Aucun mouvement à supprimer.' };
  const du = dates[0], au = p.au, lim = dp_purgeLimit();
  if(!au) return { err:'Choisis la date « Au ».' };
  if(au < du) return { err:'La date « Au » doit être après la date « Du ».' };
  if(au > lim) return { err: DP_PURGE_PROTECT_DAYS > 0 ? `Protection : les ${DP_PURGE_PROTECT_DAYS} derniers jours ne peuvent pas être supprimés (date maximale : ${fmtDateShort(lim)}).` : 'La date « Au » ne peut pas dépasser aujourd’hui.' };
  const rows = all.filter(m=>(m.date||'') <= au);
  const dels = rows.filter(m=>m.id !== DP_REPORT_ID);
  if(!dels.length) return { err:'Aucun mouvement à supprimer sur cette période.' };
  if(dp_pending.some(x=>(x.date||'') <= au)) return { err:'Des retraits de caisse sont encore à confirmer sur cette période. Confirme-les d’abord.' };
  return { du, au, rows, dels, nb:dels.length, net:Math.round(dp_computeSolde(rows) * 100) / 100 };
}
function dp_purgeBox(){
  if(!dp_purge || !(session && session.isAdmin)) return '';
  const p = dp_purge, chk = dp_purgeCheck();
  const dates = dp_mouvements.map(m=>m.date).filter(Boolean).sort();
  const du = dates[0] || '';
  if(p.step === 'confirm'){
    if(p.kind === 'report'){
      const how0 = p.how === 'share' ? 'La feuille de partage a été ouverte.' : p.how === 'download' ? 'Le fichier a été téléchargé (le partage direct n’est pas disponible sur cet appareil).' : 'Le partage a été annulé.';
      return `<div class="ticket" style="padding:14px 16px;border-color:var(--rust);">
      <div style="font-size:13px;font-weight:700;color:var(--rust);margin-bottom:6px;">🗑️ Supprimer le Report de solde</div>
      <div style="font-size:13px;line-height:1.5;">${how0}<br>
      ${p.copied ? '✓ L’adresse <b>' + DP_PURGE_MAIL + '</b> est copiée : choisis Gmail, colle-la et envoie.' : 'Envoie le fichier à <b>' + DP_PURGE_MAIL + '</b>.'}<br>
      <span style="color:var(--rust);font-weight:600;">Attention : le solde théorique ${p.net >= 0 ? 'baissera' : 'augmentera'} de ${dp_fmtMoney(Math.abs(p.net))}.</span><br>
      <span style="color:var(--ink-muted);">Rien n’est supprimé tant que tu ne confirmes pas ci-dessous.</span></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
        <button class="btn ghost small" onclick="dp_purgeShare()">📤 Partager à nouveau</button>
        <button class="btn ghost small" onclick="dp_purgeDownload()">⬇️ Télécharger le fichier</button>
        <button class="btn small" style="background:var(--rust);border-color:var(--rust);" onclick="dp_reportApply()" ${dp_purgeBusy ? 'disabled' : ''}>✓ Mail envoyé — supprimer le report</button>
        <button class="btn ghost small" onclick="dp_purgeClose()">Annuler</button>
      </div>
    </div>`;
    }
    const how = p.how === 'share' ? 'La feuille de partage a été ouverte.' : p.how === 'download' ? 'Le fichier a été téléchargé (le partage direct n’est pas disponible sur cet appareil).' : 'Le partage a été annulé.';
    return `<div class="ticket" style="padding:14px 16px;border-color:var(--rust);">
      <div style="font-size:13px;font-weight:700;color:var(--rust);margin-bottom:6px;">🗑️ Supprimer du ${fmtDateShort(p.du)} au ${fmtDateShort(p.au)}</div>
      <div style="font-size:13px;line-height:1.5;">${how}<br>
      ${p.copied ? '✓ L’adresse <b>' + DP_PURGE_MAIL + '</b> est copiée : choisis Gmail, colle-la et envoie.' : 'Envoie le fichier à <b>' + DP_PURGE_MAIL + '</b>.'}<br>
      <span style="color:var(--ink-muted);">Rien n’est supprimé tant que tu ne confirmes pas ci-dessous. ${p.nb} mouvement(s) seront remplacés par un « Report de solde » de <b>${dp_fmtMoney(p.net)}</b> (solde théorique inchangé).</span></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
        <button class="btn ghost small" onclick="dp_purgeShare()">📤 Partager à nouveau</button>
        <button class="btn ghost small" onclick="dp_purgeDownload()">⬇️ Télécharger le fichier</button>
        <button class="btn small" style="background:var(--rust);border-color:var(--rust);" onclick="dp_purgeApply()" ${dp_purgeBusy ? 'disabled' : ''}>✓ Mail envoyé — supprimer la période</button>
        <button class="btn ghost small" onclick="dp_purgeClose()">Annuler</button>
      </div>
    </div>`;
  }
  const lim = dp_purgeLimit();
  return `<div class="ticket" style="padding:14px 16px;border-color:var(--rust);">
    <div style="font-size:13px;font-weight:700;color:var(--rust);margin-bottom:8px;">🗑️ Supprimer une période (le solde théorique ne change pas)</div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;">
      <div class="field" style="margin:0;flex:1;min-width:130px;"><label>Du (plus ancienne date)</label><input type="text" value="${du ? fmtDateShort(du) : '—'}" disabled /></div>
      <div class="field" style="margin:0;flex:1;min-width:130px;"><label>Au</label><input type="date" max="${lim}" value="${p.au || ''}" onchange="dp_purge.au=this.value;dp_render()" /></div>
    </div>
    <div style="font-size:12.5px;margin:10px 0;color:${chk.err ? 'var(--ink-muted)' : 'var(--forest)'};">${chk.err ? esc(chk.err) : `${chk.nb} mouvement(s) seront remplacés par un seul « Report de solde » de <b>${dp_fmtMoney(chk.net)}</b>.`}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button class="btn small" style="background:var(--rust);border-color:var(--rust);" onclick="dp_purgeGo()">🗑️ Supprimer</button>
      <button class="btn ghost small" onclick="dp_purgeClose()">Annuler</button>
    </div>
  </div>`;
}
function dp_purgeBuildFile(chk){
  if(typeof XLSX === 'undefined') throw new Error('Le module Excel n’est pas disponible. Vérifie ta connexion puis réessaie.');
  const rows = chk.rows.slice().sort((a,b)=> (a.date||'').localeCompare(b.date||'') || (a.creeLe||'').localeCompare(b.creeLe||''));
  const out = rows.map(m=>{
    const sign = dp_typeMeta(m.type).sign, montant = Number(m.montant)||0;
    return {
      'Date': m.date || '', 'Heure': dp_fmtTime(m.creeLe), 'Type': m.type || '', 'Sens': sign>0 ? 'Entrée' : 'Sortie',
      'Désignation / Motif': m.articleNom || m.libelle || '', 'Quantité': m.quantite ?? '', 'Unité': m.unite || '',
      'Prix unitaire (DA)': (m.type==='Achat' && m.quantite) ? montant/Number(m.quantite) : '', 'Montant (DA)': montant,
      'Fournisseur': m.fournisseur || '', 'Employé': m.employeNom || '', 'Avance salaire': m.estAvanceSalaire ? 'Oui' : 'Non',
      'Saisi par': m.creePar || '', 'Date/heure saisie': m.creeLe || '', 'Modifié par': m.modifiePar || '', 'Date/heure modification': m.modifieLe || '',
      'Pointé': m.pointe ? 'Oui' : 'Non', 'ID mouvement': m.id || ''
    };
  });
  const ws = XLSX.utils.json_to_sheet(out);
  ws['!cols'] = [{wch:12},{wch:8},{wch:14},{wch:10},{wch:30},{wch:12},{wch:10},{wch:18},{wch:16},{wch:24},{wch:22},{wch:16},{wch:18},{wch:24},{wch:18},{wch:26},{wch:10},{wch:30}];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Mouvements');
  const buf = XLSX.write(wb, { type:'array', bookType:'xlsx' });
  const name = `mouvements_depenses_du_${chk.du}_au_${chk.au}.xlsx`;
  return new File([buf], name, { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
function dp_purgeDownload(){
  if(!dp_purgeFile) return;
  const url = URL.createObjectURL(dp_purgeFile), a = document.createElement('a');
  a.href = url; a.download = dp_purgeFile.name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 5000);
}
async function dp_purgeShare(){
  if(!dp_purgeFile) return;
  try{ if(navigator.clipboard) await navigator.clipboard.writeText(DP_PURGE_MAIL); dp_purge.copied = true; }catch(e){ dp_purge.copied = false; }
  if(navigator.canShare && navigator.canShare({ files:[dp_purgeFile] })){
    try{ await navigator.share({ files:[dp_purgeFile], title:'Allo Sushi — dépenses du ' + dp_purge.du + ' au ' + dp_purge.au, text:'Historique des dépenses (sauvegarde avant suppression).' }); dp_purge.how = 'share'; }
    catch(e){ if(!e || e.name !== 'AbortError') console.warn(e); dp_purge.how = 'cancel'; }
  }else{ dp_purgeDownload(); dp_purge.how = 'download'; }
  dp_render();
}
async function dp_purgeGo(){
  if(!(session && session.isAdmin)) return;
  const chk = dp_purgeCheck();
  if(chk.err){ alert(chk.err); return; }
  try{ dp_purgeFile = dp_purgeBuildFile(chk); }catch(e){ alert(e.message); return; }
  dp_purge.step = 'confirm'; dp_purge.du = chk.du; dp_purge.au = chk.au; dp_purge.nb = chk.nb; dp_purge.net = chk.net;
  await dp_purgeShare();
}
async function dp_reportOpen(){
  if(!(session && session.isAdmin)){ alert('Réservé à l’administratrice.'); return; }
  const r = dp_mouvements.find(m=>m.id === DP_REPORT_ID); if(!r){ alert('Aucun Report de solde à supprimer.'); return; }
  const net = Math.round(dp_typeMeta('Report').sign * (Number(r.montant)||0) * 100) / 100;
  try{ dp_purgeFile = dp_purgeBuildFile({ rows:[r], du:r.date || '', au:r.date || '' }); }catch(e){ alert(e.message); return; }
  dp_purge = { step:'confirm', kind:'report', du:r.date || '', au:r.date || '', nb:1, net };
  await dp_purgeShare();
}
async function dp_reportApply(){
  if(dp_purgeBusy || !dp_purge || dp_purge.kind !== 'report') return;
  if(!(session && session.isAdmin)) return;
  if(!currentUser){ askUserName(false); if(!currentUser) return; }
  const r = dp_mouvements.find(m=>m.id === DP_REPORT_ID);
  if(!r){ alert('Le Report de solde n’existe plus.'); dp_purgeClose(); return; }
  const net = Math.round(dp_typeMeta('Report').sign * (Number(r.montant)||0) * 100) / 100;
  if(Math.abs(net - dp_purge.net) > 0.005){ alert('Le Report a changé depuis l’export. Recommence pour générer un fichier à jour.'); dp_purgeClose(); return; }
  if(!confirm(`Tu confirmes que le mail avec le fichier est bien envoyé ?\n\nLe Report de solde (${dp_fmtMoney(r.montant)}) sera supprimé : le solde théorique ${net >= 0 ? 'baissera' : 'augmentera'} de ${dp_fmtMoney(Math.abs(net))}.`)) return;
  dp_purgeBusy = true; dp_render();
  try{
    await sup_del(dp_mouvCol.doc(DP_REPORT_ID));
    await dp_logJournal('suppression', DP_REPORT_ID, r, null);
    dp_purge = null; dp_purgeFile = null;
    alert('Report de solde supprimé.');
  }catch(e){ console.error(e); alert('Erreur pendant la suppression : ' + e.message); }
  finally{ dp_purgeBusy = false; dp_render(); }
}
async function dp_purgeApply(){
  if(dp_purgeBusy || !dp_purge) return;
  if(!currentUser){ askUserName(false); if(!currentUser) return; }
  const chk = dp_purgeCheck();
  if(chk.err){ alert(chk.err); return; }
  if(chk.nb !== dp_purge.nb || Math.abs(chk.net - dp_purge.net) > 0.005 || chk.au !== dp_purge.au){
    alert('Les mouvements ont changé depuis l’export. Recommence la suppression pour générer un fichier à jour.'); dp_purgeClose(); return;
  }
  if(!confirm(`Tu confirmes que le mail avec le fichier est bien envoyé ?\n\n${chk.nb} mouvement(s) du ${fmtDateShort(chk.du)} au ${fmtDateShort(chk.au)} seront supprimés et remplacés par un Report de solde de ${dp_fmtMoney(chk.net)}.`)) return;
  dp_purgeBusy = true; dp_render();
  try{
    const old = dp_mouvements.find(m=>m.id === DP_REPORT_ID), now = new Date().toISOString();
    let run = old ? (Number(old.montant)||0) : 0;
    const purges = ((old && old.purges) || []).concat([{ le:now, par:currentUser, du:chk.du, au:chk.au, nb:chk.nb, net:chk.net }]);
    for(let i = 0; i < chk.dels.length; i += 400){
      const batch = db.batch();
      chk.dels.slice(i, i + 400).forEach(m=>{ batch.delete(dp_mouvCol.doc(m.id)); run += dp_sign(m) * (Number(m.montant)||0); });
      run = Math.round(run * 100) / 100;
      // Chaque lot supprime ET met le report à jour : le solde théorique reste juste à tout moment.
      batch.set(dp_mouvCol.doc(DP_REPORT_ID), {
        id:DP_REPORT_ID, type:'Report', date:chk.au, montant:run, libelle:'Report de solde',
        creePar:(old && old.creePar) || currentUser, creeLe:(old && old.creeLe) || now, modifiePar:currentUser, modifieLe:now, purges
      });
      await batch.commit();
    }
    dp_purge = null; dp_purgeFile = null;
    alert('Période supprimée. Le solde théorique est inchangé.');
  }catch(e){ console.error(e); alert('Erreur pendant la suppression : ' + e.message + '\nLe solde reste correct ; vérifie puis recommence si besoin.'); }
  finally{ dp_purgeBusy = false; dp_render(); }
}

function dp_renderMouvementsTab(){
  const isAdmin = session && session.isAdmin;
  let filtered = dp_mouvements.filter(dp_typeMatch);
  if(isAdmin && dp_dateFilterStart) filtered = filtered.filter(m=>m.date>=dp_dateFilterStart);
  if(isAdmin && dp_dateFilterEnd) filtered = filtered.filter(m=>m.date<=dp_dateFilterEnd);
  if(dp_searchTerm.trim()){
    const q = dp_searchTerm.trim().toLowerCase();
    filtered = filtered.filter(m=>{
      const hay = [m.libelle, m.articleNom, m.fournisseur, m.employeNom, m.creePar, m.type].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }
  const manualRange = isAdmin && (dp_dateFilterStart || dp_dateFilterEnd);
  if(!manualRange && !dp_searchTerm.trim() && dp_period !== 'tous'){
    const t = todayISO(); let a = t, b = t;
    if(dp_period === 'hier'){ const d = new Date(); d.setDate(d.getDate()-1); a = b = dp_isoLocal(d); }
    else if(dp_period === 'semaine'){ a = dp_startOfWeek(t); }
    filtered = filtered.filter(m=>(m.date||'') >= a && (m.date||'') <= b);
  }
  const sorted = filtered.slice().sort((a,b)=> a.date<b.date?1: a.date>b.date?-1: (a.creeLe<b.creeLe?1:-1));

  // Le solde théorique tient compte UNIQUEMENT du filtre par date (indépendamment du type/recherche),
  // conformément à la demande : seules les entrées/sorties des dates sélectionnées comptent.
  // Réservé à l'admin (le filtre par date lui-même est admin-only).
  let soldeBox = '';
  if(isAdmin){
    const hasDateFilterForSolde = !!(dp_dateFilterStart || dp_dateFilterEnd);
    let mouvementsPourSolde = dp_mouvements;
    if(dp_dateFilterStart) mouvementsPourSolde = mouvementsPourSolde.filter(m=>m.date>=dp_dateFilterStart);
    if(dp_dateFilterEnd) mouvementsPourSolde = mouvementsPourSolde.filter(m=>m.date<=dp_dateFilterEnd);
    const solde = dp_computeSolde(mouvementsPourSolde);
    const closureForRange = (dp_dateFilterStart && dp_dateFilterEnd) ? dp_closureFor(dp_dateFilterStart, dp_dateFilterEnd) : null;
    const ecarts = mouvementsPourSolde.filter(m=>m.source==='caisse' && Number(m.ecart)).sort((a,b)=>(b.confirmeLe||b.creeLe||'').localeCompare(a.confirmeLe||a.creeLe||'')).slice(0,5);
    const ecartsHtml = ecarts.map(m=>{
      const t = m.confirmeLe ? new Date(m.confirmeLe) : null, hm = t && !isNaN(t) ? t.toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).replace(',','') : fmtDateShort(m.date);
      return `<div style="flex:0 0 100%;display:flex;justify-content:space-between;align-items:center;margin-top:6px;color:var(--rust);font-size:10px;"><span>Écart Caisse (${hm})</span><span class="mono" style="font-weight:600;">${m.ecart>0?'+':'−'}${dp_fmtMoney(Math.abs(m.ecart))}</span></div>`;
    }).join('');
    const sc = solde>=0 ? 'var(--forest-light)' : 'var(--rust)', sb = solde>=0 ? 'rgba(59,130,246,.12)' : 'var(--rust-bg)', sl = solde>=0 ? 'var(--forest)' : 'var(--rust)';
    soldeBox = `<div class="result-box" style="margin-bottom:14px;flex-wrap:wrap;background:${sb};border:1.5px solid ${sl};">
      <div class="label" style="font-size:14px;color:${sc};">${hasDateFilterForSolde ? `Solde théorique — ${dp_dateFilterStart?fmtDateShort(dp_dateFilterStart):'…'} → ${dp_dateFilterEnd?fmtDateShort(dp_dateFilterEnd):'…'}` : 'Solde théorique enregistré'}</div>
      <div class="value" style="color:${sc};">${dp_fmtMoney(solde)}</div>
      ${closureForRange ? `<div style="font-size:11px;color:var(--forest);margin-top:4px;">🔒 Période clôturée le ${fmtDateShort(closureForRange.clotureLe.slice(0,10))} par ${esc(closureForRange.clotureParEn)}</div>` : ''}
      ${ecartsHtml}
    </div>`;
  }

  const addBar = dp_renderAddBar();

  const form = dp_formKind ? dp_renderMouvForm() : '';

  const draftBox = dp_draft.length>0 ? `
    <div class="ticket" style="padding:14px 16px;border-color:var(--amber);">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <div style="font-size:13px;font-weight:700;color:var(--amber);">📝 Brouillon du ${fmtDateShort(dp_workingDate)} — ${dp_draft.length} mouvement(s) non enregistré(s)</div>
      </div>
      ${dp_draft.map(m=>{
        const meta = dp_typeMeta(m.type);
        const detail = m.type==='Achat' ? dp_achatDetail(m) : (esc(m.libelle||'') + (m.estAvanceSalaire?` · 👤 Avance : ${esc(m.employeNom)}`:''));
        return `<div class="movement-row">
          <div>
            <div style="font-weight:500;"><span class="chip" style="color:${meta.color};background:${meta.bg};margin-right:5px;">${esc(m.type)}</span>${detail}</div>
            <div class="sub">${fmtDateShort(m.date)}<br>🕐 ${dp_fmtTime(m.creeLe)}</div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <div class="mono" style="font-weight:600;color:${meta.color};">${dp_signedAmt(m)}</div>
            <button class="x-btn" onclick="dp_removeFromDraft('${m.id}')">✕</button>
          </div>
        </div>`;
      }).join('')}
      <div style="font-size:12.5px;color:var(--ink-muted);margin:8px 0 10px;">Effet sur le solde : ${dp_computeSolde(dp_draft)>=0?'+':''}${dp_fmtMoney(dp_computeSolde(dp_draft))}</div>
      <button class="btn" onclick="dp_saveDraftDay()">✓ Valider la journée (${dp_draft.length} mouvement(s))</button>
    </div>
  ` : '';

  const hasDateFilter = dp_dateFilterStart || dp_dateFilterEnd;
  let dateFilterSummary = '';
  if(dp_dateFilterStart && dp_dateFilterEnd) dateFilterSummary = `du ${fmtDateShort(dp_dateFilterStart)} au ${fmtDateShort(dp_dateFilterEnd)}`;
  else if(dp_dateFilterStart) dateFilterSummary = `à partir du ${fmtDateShort(dp_dateFilterStart)}`;
  else if(dp_dateFilterEnd) dateFilterSummary = `jusqu'au ${fmtDateShort(dp_dateFilterEnd)}`;

  const filterChips = `${dp_importBox()}<h2 class="section">Mouvements déjà enregistrés</h2>
    <div class="ticket" style="padding:10px 14px;margin-bottom:10px;">
      <div class="search-wrap" style="${isAdmin?'margin-bottom:10px;':''}"><span class="icon">🔎</span><input type="text" id="dp-search" placeholder="Rechercher (motif, fournisseur, article, employé, saisi par…)" value="${esc(dp_searchTerm)}" oninput="dp_searchTerm=this.value;dp_render()" /></div>
      ${isAdmin ? `<div style="display:flex;align-items:end;gap:10px;flex-wrap:wrap;">
        <div class="field" style="flex:1;min-width:130px;margin:0;"><label>Du</label><input type="date" id="dp-date-filter-start" value="${dp_dateFilterStart}" onchange="dp_dateFilterStart=this.value;dp_render()" /></div>
        <div class="field" style="flex:1;min-width:130px;margin:0;"><label>Au</label><input type="date" id="dp-date-filter-end" value="${dp_dateFilterEnd}" onchange="dp_dateFilterEnd=this.value;dp_render()" /></div>
        <button class="btn small" style="white-space:nowrap;" onclick="dp_exportMouvementsExcel()">📊 Télécharger Excel</button>
        <button class="btn ghost small" style="white-space:nowrap;" onclick="document.getElementById('dp-imp-file').click()">📥 Importer Excel</button>
        <button class="btn ghost small" style="white-space:nowrap;color:var(--rust);" onclick="dp_purgeOpen()">🗑️ Supprimer une période</button>
        <input type="file" id="dp-imp-file" accept=".xlsx,.xls" style="display:none;" onchange="dp_importFile(this.files[0]); this.value='';" />
        ${(hasDateFilter||dp_searchTerm) ? `<button class="btn ghost small" onclick="dp_dateFilterStart='';dp_dateFilterEnd='';dp_searchTerm='';dp_render()">✕ Effacer</button>` : ''}
      </div>` : ''}
    </div>
    ${((isAdmin&&hasDateFilter)||dp_searchTerm) ? `<div style="font-size:12px;color:var(--forest);margin-bottom:8px;">${isAdmin?dateFilterSummary:''}${isAdmin&&dateFilterSummary&&dp_searchTerm?' · ':''}${dp_searchTerm?`recherche « ${esc(dp_searchTerm)} »`:''} — ${sorted.length} mouvement(s)</div>` : ''}
    <div class="filter-row" style="margin-bottom:6px;display:grid;grid-template-columns:repeat(4,1fr);gap:6px;">${(manualRange || dp_searchTerm.trim()) ? '' : [['jour','Aujourd’hui'],['hier','Hier'],['semaine','Semaine'],['tous','Tous']].map(([id,l])=>`<button class="filter-chip ${dp_period===id?'active':''}" style="${dp_period===id?'background:var(--forest);border-color:var(--forest);color:#fff;':''}" onclick="dp_setPeriod('${id}')">${l}</button>`).join('')}</div>
    <div class="filter-row" style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;">
    <button class="filter-chip ${dp_typeFilter==='out'?'active':''}" style="${dp_typeFilter==='out'?'background:var(--rust);border-color:var(--rust);color:#fff;':''}" onclick="dp_typeFilter='out';dp_render()">↑ Sortie</button>
    <button class="filter-chip ${dp_typeFilter==='in'?'active':''}" style="${dp_typeFilter==='in'?'background:var(--moss);border-color:var(--moss);color:#fff;':''}" onclick="dp_typeFilter='in';dp_render()">↓ Entrée</button>
    <button class="filter-chip ${dp_typeFilter==='avance'?'active':''}" style="${dp_typeFilter==='avance'?'background:var(--amber);border-color:var(--amber);color:#000;':''}" onclick="dp_typeFilter='avance';dp_render()">👤 Avance</button>
    <button class="filter-chip ${dp_typeFilter==='Tous'?'active':''}" style="${dp_typeFilter==='Tous'?'background:var(--forest);border-color:var(--forest);color:#fff;':''}" onclick="dp_typeFilter='Tous';dp_render()">Tous</button>
  </div>`;

  const shown = sorted.slice(0, dp_listMax);
  const list = sorted.length===0 ? `<p style="font-size:13px;color:var(--ink-muted);">Aucun mouvement${(!manualRange && !dp_searchTerm.trim() && dp_period!=='tous') ? ' ' + ({jour:'aujourd’hui',hier:'hier',semaine:'cette semaine'})[dp_period] : ''}.</p>` :
    shown.map(m=>{
      const meta = dp_typeMeta(m.type);
      const detail = m.type==='Achat' ? dp_achatDetail(m) : (esc(m.libelle||'') + (m.estAvanceSalaire?` · 👤 Avance : ${esc(m.employeNom)}`:'') + (m.source==='caisse'&&m.ecart?` · <span style="color:var(--rust);">écart Caisse ${m.ecart>0?'+':'−'}${dp_fmtMoney(Math.abs(m.ecart))}</span>`:'') + (m.type==='Report'&&m.purges?` · jusqu’au ${fmtDateShort(m.date)}`:''));
      return `<div class="movement-row">
        <div>
          <div style="font-weight:500;"><span class="chip" style="color:${meta.color};background:${meta.bg};margin-right:5px;">${esc(m.type)}</span>${detail}</div>
          <div class="sub">${fmtDateShort(m.date)}<br>${m.creeLe && dp_fmtTime(m.creeLe)?'🕐 '+dp_fmtTime(m.creeLe):''}${m.creePar?(m.creeLe && dp_fmtTime(m.creeLe)?' · ':'')+'par '+esc(m.creePar):''}${m.modifiePar?' · modifié par '+esc(m.modifiePar):''}${m.pointe?' · ✓ pointé':''}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <div class="mono" style="font-weight:600;color:${meta.color};">${dp_signedAmt(m)}</div>
          ${m.type!=='Report' && !dp_tooOld(m) && !(m.source==='caisse' && !(session && session.isAdmin)) ? `<button class="x-btn" style="color:var(--forest);font-size:13px;" onclick="dp_openEditMouv('${m.id}')">✏️</button>` : ''}
          ${m.type==='Report' ? ((session && session.isAdmin) ? `<button class="btn ghost small" style="color:var(--rust);white-space:nowrap;" onclick="dp_reportOpen()">🗑️ Supprimer le report</button>` : '') : ''}${m.type!=='Report' && !dp_tooOld(m) ? `<button class="x-btn" onclick="dp_deleteMouvement('${m.id}')">✕</button>` : (dp_tooOld(m) ? '<span title="Modification impossible après 3 jours" style="font-size:13px;opacity:.6;">🔒</span>' : '')}
        </div>
      </div>`;
    }).join('');

  if(dp_typeFilter === 'avance') return dp_pendingBox() + soldeBox + addBar + form + draftBox + dp_purgeBox() + dp_archBox() + dp_renderAvancesTab() + dp_archAvHtml();
  const more = sorted.length > dp_listMax ? `<button class="btn ghost" style="width:100%;margin-top:10px;" onclick="dp_listMax+=100;dp_render()">Afficher plus (${sorted.length - dp_listMax} restants)</button>` : '';
  return dp_pendingBox() + soldeBox + addBar + form + draftBox + dp_purgeBox() + dp_archBox() + filterChips + list + more;
}

/* ---------------- Boutons Entrée / Sortie / Avance et formulaires ----------------
   Configuration (administrateur, ⚙️) dans depenses_config/boutons : concepts d'entrée, boutons de sortie, ingrédients, livreurs.
   Chaque mouvement garde la structure existante (type, libelle, montant, articleNom…) : les anciens mouvements restent valables. */
const dp_cfgRef = db.collection('depenses_config').doc('boutons');
const DP_UNITES = ['kg','g','L','cl','unité','pièce','boîte','carton','sachet','bouteille','botte','paquet'];
const DP_MODELES = [
  { id:'achat', label:'Ingrédient (quantité et prix)' },
  { id:'livraison', label:'Livraison (liste de noms)' },
  { id:'autre', label:'Note + montant' },
  { id:'liste', label:'Liste déroulante + champs au choix' },
  { id:'simple', label:'Montant seul' },
];
const DP_BOUTONS_BASE = [
  { id:'ingredients', n:'Ingrédients', m:'achat' },
  { id:'livraison', n:'Livraison / Taxi', m:'livraison' },
  { id:'autres', n:'Autres sorties', m:'autre' },
];
function dp_cfgDefaults(){
  return {
    concepts: [{ id:'caisse', n:'Caisse' }, { id:'huile', n:'Huile usée' }],
    boutons: DP_BOUTONS_BASE.map(b=>Object.assign({}, b)),
    ingredients: [['Viande','kg'],['Légumes','kg'],['Huile','L'],['Crevette','kg'],['Fromage','kg'],['Salade','kg'],['Saumon','kg'],['Citron','kg'],['Farine','kg'],['Gingembre','kg']].map(a=>({ id:'i_' + a[0].toLowerCase().replace(/[^a-z]/g,''), n:a[0], u:a[1] })),
    livreurs: [{ id:'taxi', n:'Taxi' }, { id:'livreur', n:'Livreur' }],
  };
}
let dp_cfg = dp_cfgDefaults(), dp_cfgErr = '';
let dp_formKind = null;      // 'entree' | 'sortie' | 'avance' : formulaire ouvert
let dp_sortieBtn = null;     // id du bouton de sortie choisi
let dp_cfgPanel = null;      // liste en cours de réglage : 'concepts' | 'ingredients' | 'livreurs' | 'boutons'
let dp_fv = {}, dp_skipGrab = false;   // valeurs saisies, conservées quand l'écran est redessiné
let dp_ptEmp = {};           // employés de la rubrique Pointage (documents pointage_config/employes)
const DP_FIELDS = ['dp-paye','dp-concept','dp-montant','dp-ing','dp-unite','dp-qty','dp-pu','dp-tot','dp-livreur','dp-note','dp-employe','dp-heure','dp-rep-0','dp-rep-1','dp-rep-d'];
function dp_grabForm(){ DP_FIELDS.forEach(id=>{ const el = document.getElementById(id); if(el) dp_fv[id] = el.value; }); }
function dp_fvReset(){ dp_fv = {}; dp_skipGrab = true; }
function dp_cfgFix(){
  DP_BOUTONS_BASE.forEach(b=>{ if(!dp_cfg.boutons.some(x=>x.id === b.id)) dp_cfg.boutons.push(Object.assign({}, b)); });
}
const dp_watchCfg = ()=>dp_cfgRef.onSnapshot((doc)=>{
  if(doc.exists){ const d = doc.data() || {}; ['concepts','boutons','ingredients','livreurs'].forEach(k=>{ if(Array.isArray(d[k])) dp_cfg[k] = d[k]; }); if(Array.isArray(d.ordre)) dp_cfg.ordre = d.ordre; }
  dp_cfgFix(); dp_cfgErr = ''; dp_render();
}, (err)=>{ console.warn(err); dp_cfgErr = (err && err.message) || 'Lecture impossible'; });
const dp_watchPtEmp = ()=>pt_configRef.onSnapshot((doc)=>{ dp_ptEmp = doc.exists ? ((doc.data() || {}).emp || {}) : {}; }, (err)=>console.warn(err));
async function dp_cfgSave(){
  try{ await dp_cfgRef.set(dp_cfg); dp_cfgErr = ''; }
  catch(e){ console.error(e); dp_cfgErr = e.message || 'Écriture impossible'; alert('Réglage non enregistré : ' + dp_cfgErr + '\nVérifie que les règles Firestore autorisent la collection « depenses_config ».'); }
}
function dp_L(kind){
  if(String(kind).startsWith('items:')){ const b = (dp_cfg.boutons || []).find(x=>x.id === kind.slice(6)); if(!b) return []; if(!Array.isArray(b.items)) b.items = []; return b.items; }
  return dp_cfg[kind] || (dp_cfg[kind] = []);
}
function dp_vis(kind){ return dp_L(kind).filter(x=>!x.off); }
const DP_CHAMPS_DEF = { unite:true, qte:true, pu:true, note:false };
function dp_champs(btn){ return Object.assign({}, DP_CHAMPS_DEF, (btn && btn.champs) || {}); }
function dp_unitOf(btn, name){ const it = (btn && btn.m === 'liste' ? dp_L('items:' + btn.id) : dp_cfg.ingredients).find(x=>x.n === name); return it && it.u; }
function dp_employeesList(extra){
  const set = new Set();
  Object.keys(dp_ptEmp).forEach(c=>{ if((dp_ptEmp[c] || {}).actif === false) return; const n = String((dp_ptEmp[c] || {}).name || '').trim(); if(n) set.add(n); });
  Object.keys(PT_DEFAULT_NAMES).forEach(c=>{ if((dp_ptEmp[c] || {}).actif === false) return; if(!dp_ptEmp[c] || !(dp_ptEmp[c] || {}).name) set.add(PT_DEFAULT_NAMES[c]); });
  if(extra) set.add(extra);
  return Array.from(set).sort((a, b)=>a.localeCompare(b, 'fr'));
}
function dp_curBtn(){ const v = dp_vis('boutons'); return v.find(b=>b.id === dp_sortieBtn) || v[0] || DP_BOUTONS_BASE[2]; }

/* --- gestion des listes (⚙️, administrateur) --- */
function dp_cfgOpen(kind){ dp_grabForm(); dp_cfgPanel = (dp_cfgPanel === kind) ? null : kind; dp_render(); }
function dp_cfgAdd(kind){
  const nEl = document.getElementById('dp-cfg-new'), n = nEl ? nEl.value.trim() : '';
  if(!n){ if(nEl) nEl.focus(); return; }
  if(dp_L(kind).some(x=>String(x.n).toLowerCase() === n.toLowerCase())){ alert('« ' + n + ' » existe déjà dans la liste.'); return; }
  const it = { id: uid(), n };
  if(kind === 'ingredients' || String(kind).startsWith('items:')){ const u = document.getElementById('dp-cfg-new-u'); if(u) it.u = u.value; else if(kind === 'ingredients') it.u = 'kg'; }
  if(kind === 'boutons'){ const m = document.getElementById('dp-cfg-new-m'); it.m = m ? m.value : 'simple'; if(it.m === 'liste'){ it.items = []; it.champs = Object.assign({}, DP_CHAMPS_DEF); } }
  dp_grabForm(); dp_L(kind).push(it);
  if(kind === 'boutons' && it.m === 'liste'){ dp_sortieBtn = it.id; dp_cfgPanel = 'items:' + it.id; dp_fvReset(); }
  dp_cfgSave(); dp_render();
  const el = document.getElementById('dp-cfg-new'); if(el) el.focus();
}
async function dp_cfgRename(kind, id, v){
  const it = dp_L(kind).find(x=>x.id === id); v = String(v).trim();
  if(!it || !v || v === it.n){ dp_render(); return; }
  const old = it.n, all = dp_mouvements.concat(dp_pending), changes = [];
  all.forEach(m=>{
    const u = {};
    if(kind === 'ingredients' && m.type === 'Achat' && m.articleNom === old) u.articleNom = v;
    else if(String(kind).startsWith('items:') && m.type === 'Achat' && m.articleNom === old && m.bouton === ((dp_cfg.boutons.find(x=>x.id === kind.slice(6)) || {}).n)) u.articleNom = v;
    else if(kind === 'concepts' && m.concept === old){ u.concept = v; if(m.libelle === old) u.libelle = v; }
    else if(kind === 'livreurs' && m.livreur === old){ u.livreur = v; u.libelle = String(m.libelle || '').replace('Livraison — ' + old, 'Livraison — ' + v); }
    else if(kind === 'boutons' && m.bouton === old){ u.bouton = v; if(m.libelle === old) u.libelle = v; else if(String(m.libelle || '').startsWith(old + ' : ')) u.libelle = v + String(m.libelle).slice(old.length); }
    if(Object.keys(u).length) changes.push({ m, u });
  });
  if(changes.length && !confirm('Renommer « ' + old + ' » en « ' + v + ' » ?\n' + changes.length + ' ancien(s) mouvement(s) seront mis à jour avec le nouveau nom.')){ dp_render(); return; }
  it.n = v;
  try{
    for(let k = 0; k < changes.length; k += 400){
      const batch = db.batch();
      changes.slice(k, k + 400).forEach(c=>{ batch.set(dp_mouvCol.doc(c.m.id), Object.assign({}, c.m, c.u)); });
      await batch.commit();
    }
  }catch(e){ console.error(e); alert('Mise à jour des anciens mouvements incomplète : ' + e.message); }
  await dp_cfgSave(); dp_render();
}
function dp_cfgToggle(kind, id){ const it = dp_L(kind).find(x=>x.id === id); if(!it) return; it.off = !it.off; dp_grabForm(); dp_cfgSave(); dp_render(); }
function dp_cfgDelete(kind, id){
  const it = dp_L(kind).find(x=>x.id === id); if(!it) return;
  if(!confirm('Supprimer « ' + it.n + ' » de la liste ?\nLes anciens mouvements gardent leur nom.')) return;
  { const arr = dp_L(kind), ix = arr.findIndex(x=>x.id === id); if(ix >= 0) arr.splice(ix, 1); }
  if(kind === 'ingredients' && dp_fv['dp-ing'] === it.n) delete dp_fv['dp-ing'];
  dp_grabForm(); dp_cfgSave(); dp_render();
}
function dp_cfgMove(kind, id, dir){
  const a = dp_L(kind), i = a.findIndex(x=>x.id === id), j = i + dir; if(i < 0 || j < 0 || j >= a.length) return;
  const t = a[i]; a[i] = a[j]; a[j] = t; dp_grabForm(); dp_cfgSave(); dp_render();
}
function dp_cfgTrack(id, on){ const it = dp_cfg.ingredients.find(x=>x.id === id); if(!it) return; it.track = !!on; dp_cfgSave(); }
function dp_cfgUnit(id, v){
  let it = dp_cfg.ingredients.find(x=>x.id === id);
  if(!it) dp_cfg.boutons.some(b=>(it = (b.items || []).find(x=>x.id === id)));
  if(it){ it.u = v; dp_cfgSave(); }
}
function dp_cfgChamp(btnId, key, on){ const b = dp_cfg.boutons.find(x=>x.id === btnId); if(!b) return; b.champs = Object.assign({}, DP_CHAMPS_DEF, b.champs || {}); b.champs[key] = !!on; dp_grabForm(); dp_cfgSave(); dp_render(); }
function dp_cfgGoList(id){ dp_grabForm(); dp_sortieBtn = id; dp_cfgPanel = 'items:' + id; dp_fvReset(); dp_render(); }
function dp_cfgPanelHtml(kind){
  const isItems = String(kind).startsWith('items:'), ownerBtn = isItems ? dp_cfg.boutons.find(x=>x.id === kind.slice(6)) : null;
  const TITRES = { concepts:'Concepts d’entrée', ingredients:'Ingrédients', livreurs:'Livraison / Taxi : noms', boutons:'Boutons de sortie' };
  const titre = isItems ? 'Liste « ' + (ownerBtn ? ownerBtn.n : '') + ' »' : TITRES[kind];
  const champsHtml = (isItems && ownerBtn) ? (()=>{ const ch = dp_champs(ownerBtn); return `<div style="margin:6px 0 4px;padding:8px;border:1px solid var(--line);border-radius:8px;"><div style="font-size:12px;font-weight:600;margin-bottom:6px;">Informations à saisir pour ce bouton</div><div style="display:flex;flex-wrap:wrap;gap:10px 16px;font-size:12.5px;">${[['unite','Unité de mesure'],['qte','Quantité'],['pu','Prix unitaire'],['note','Note (optionnel)']].map(([k,l])=>`<label style="display:flex;align-items:center;gap:5px;cursor:pointer;"><input type="checkbox" ${ch[k] ? 'checked' : ''} onchange="dp_cfgChamp('${ownerBtn.id}','${k}',this.checked)" /> ${l}</label>`).join('')}</div><div style="font-size:11px;color:var(--ink-muted);margin-top:6px;">Le prix total est toujours demandé. Le prix unitaire n’est proposé qu’avec la quantité.</div></div>`; })() : '';
  const unitSel = (id, cur, attrs)=>`<select class="ft-in" style="width:auto;padding:6px;" ${attrs}>${DP_UNITES.concat(DP_UNITES.includes(cur) || !cur ? [] : [cur]).map(u=>`<option value="${esc(u)}" ${u === cur ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select>`;
  const rows = dp_L(kind).map((it, i)=>`<div style="display:flex;align-items:center;gap:6px;padding:6px 0;border-top:1px solid var(--line);flex-wrap:wrap;${it.off ? 'opacity:.5;' : ''}">
      <input type="text" class="ft-in" style="flex:1 1 100%;min-width:0;padding:6px 8px;" value="${esc(it.n)}" onchange="dp_cfgRename('${kind}','${it.id}',this.value)" />
      ${(kind === 'ingredients' || (isItems && ownerBtn && dp_champs(ownerBtn).unite)) ? unitSel(it.id, it.u || (isItems ? 'unité' : 'kg'), `onchange="dp_cfgUnit('${it.id}',this.value)"`) : ''}
      ${kind === 'ingredients' ? `<label style="font-size:12px;white-space:nowrap;display:flex;align-items:center;gap:4px;"><input type="checkbox" ${it.track ? 'checked' : ''} onchange="dp_cfgTrack('${it.id}',this.checked)"> 🎯 Suivre dans le contrôle</label>` : ''}
      ${kind === 'boutons' ? (it.m === 'liste' ? `<button type="button" class="btn ghost small" onclick="dp_cfgGoList('${it.id}')">Liste &amp; champs</button>` : `<span style="font-size:11px;color:var(--ink-muted);white-space:nowrap;">${esc((DP_MODELES.find(m=>m.id === it.m) || {}).label || '')}</span>`) : ''}
      <button type="button" class="btn ghost small" ${i === 0 ? 'disabled' : ''} onclick="dp_cfgMove('${kind}','${it.id}',-1)">▲</button>
      <button type="button" class="btn ghost small" ${i === dp_L(kind).length - 1 ? 'disabled' : ''} onclick="dp_cfgMove('${kind}','${it.id}',1)">▼</button>
      <button type="button" class="btn ghost small" onclick="dp_cfgToggle('${kind}','${it.id}')">${it.off ? 'Afficher' : 'Masquer'}</button>
      ${(kind === 'boutons' && DP_BOUTONS_BASE.some(b=>b.id === it.id)) ? '' : `<button type="button" class="btn ghost small" style="color:var(--rust);" title="Supprimer" onclick="dp_cfgDelete('${kind}','${it.id}')">🗑️</button>`}
    </div>`).join('');
  return `<div class="ticket" style="padding:12px;border-color:var(--forest);margin:8px 0;">
    <div class="row-between"><b style="font-size:13px;">⚙️ ${titre}</b><button type="button" class="btn ghost small" onclick="dp_cfgOpen('${kind}')">Fermer</button></div>
    <div style="font-size:11.5px;color:var(--ink-muted);margin:4px 0;">Modifier le nom met à jour les anciens mouvements. « Masquer » (réaffichable) et 🗑️ (définitif) les laissent inchangés, avec leur ancien nom.</div>
    ${champsHtml}
    ${rows}
    <div style="display:flex;align-items:center;gap:6px;margin-top:8px;">
      <input type="text" id="dp-cfg-new" class="ft-in" style="flex:1;min-width:0;padding:6px 8px;" placeholder="Ajouter…" onkeydown="if(event.key==='Enter'){ event.preventDefault(); dp_cfgAdd('${kind}'); }" />
      ${(kind === 'ingredients' || (isItems && ownerBtn && dp_champs(ownerBtn).unite)) ? unitSel('', isItems ? 'unité' : 'kg', 'id="dp-cfg-new-u"') : ''}
      ${kind === 'boutons' ? `<select id="dp-cfg-new-m" class="ft-in" style="width:auto;padding:6px;">${DP_MODELES.map(m=>`<option value="${m.id}">${esc(m.label)}</option>`).join('')}</select>` : ''}
      <button type="button" class="btn small" onclick="dp_cfgAdd('${kind}')">Ajouter</button>
    </div>
    ${dp_cfgErr ? `<div style="color:var(--rust);font-size:12px;margin-top:6px;">⚠ ${esc(dp_cfgErr)}</div>` : ''}
  </div>`;
}

/* --- barre des trois boutons --- */
let dp_orderMode = false;
function dp_kindOrder(){ const base = ['entree','sortie','avance']; const o = (dp_cfg.ordre || []).filter(x=>base.includes(x)); base.forEach(x=>{ if(!o.includes(x)) o.push(x); }); return o; }
function dp_toggleOrder(){ dp_orderMode = !dp_orderMode; dp_render(); }
async function dp_moveKind(k, dir){
  const o = dp_kindOrder(), i = o.indexOf(k), j = i + dir;
  if(j < 0 || j >= o.length) return;
  [o[i], o[j]] = [o[j], o[i]]; dp_cfg.ordre = o; dp_render(); await dp_cfgSave();
}
function dp_renderAddBar(){
  const isAdm = session && session.isAdmin;
  const ALL = { entree:['entree','↓ Entrée','Appoint, recette','var(--moss)','var(--moss-bg)'], sortie:['sortie','↑ Sortie','Ingrédients, livraison…','var(--rust)','var(--rust-bg)'], avance:['avance','👤 Avance','Sur salaire','var(--amber)','var(--amber-bg)'] };
  const K = dp_kindOrder().map(x=>ALL[x]);
  const tiles = K.map((k,idx)=>{
    const on = dp_formKind === k[0];
    if(dp_orderMode) return `<div style="height:58px;box-sizing:border-box;padding:6px;border-radius:10px;border:2px dashed var(--line);text-align:center;background:var(--surface);display:flex;flex-direction:column;justify-content:center;">
      <div style="font-weight:700;font-size:14px;color:${k[3]};">${k[1]}</div>
      <div style="display:flex;justify-content:center;gap:8px;margin-top:6px;"><button type="button" class="btn ghost small" ${idx===0?'disabled':''} onclick="dp_moveKind('${k[0]}',-1)">◀</button><button type="button" class="btn ghost small" ${idx===K.length-1?'disabled':''} onclick="dp_moveKind('${k[0]}',1)">▶</button></div></div>`;
    return `<button type="button" ${dp_editingMouvId ? 'disabled' : ''} onclick="dp_openKind('${k[0]}')" style="height:58px;padding:6px;border-radius:10px;border:1.5px solid ${k[3]};background:${k[4]};color:${k[3]};text-align:center;cursor:pointer;display:flex;flex-direction:column;justify-content:center;align-items:center;${on ? 'box-shadow:0 0 0 2px ' + k[3] + ';' : ''}">
      <div style="font-weight:700;font-size:14px;">${k[1]}</div><div style="font-size:10.5px;opacity:.8;margin-top:2px;">${k[2]}</div></button>`;
  }).join('');
  return `<div class="grid" style="grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:${isAdm ? '4px' : '12px'};">${tiles}</div>`
    + (isAdm ? `<div style="text-align:center;margin-bottom:10px;"><button type="button" class="btn ghost small" style="font-size:11px;padding:2px 10px;" onclick="dp_toggleOrder()">${dp_orderMode ? '✓ Terminé' : '↔ Ordre des boutons'}</button></div>` : '');
}
function dp_openKind(k){
  if(dp_editingMouvId) return;
  dp_grabForm();
  if(dp_formKind === k){ dp_formKind = null; dp_cfgPanel = null; }
  else { dp_typeFilter = ({ entree:'in', sortie:'out', avance:'avance' })[k] || 'Tous'; dp_listMax = 50; dp_formKind = k; dp_cfgPanel = null; if(k === 'sortie' && !dp_sortieBtn) dp_sortieBtn = dp_curBtn().id; }
  dp_fvReset(); dp_render();
}
function dp_pickBtn(id){ dp_grabForm(); dp_sortieBtn = id; dp_fvReset(); dp_cfgPanel = null; dp_render(); }
function dp_closeForm(){ dp_formKind = null; dp_cfgPanel = null; dp_editingMouvId = null; dp_editPrefill = null; dp_fvReset(); dp_render(); }

function dp_openEditMouv(id){
  const m = dp_mouvements.find(x=>x.id === id);
  if(!m) return;
  if(m.source==='caisse' && !(session && session.isAdmin)){ alert('Cette entrée vient de la Caisse (retrait confirmé) : seule l’administratrice peut la modifier.'); return; }
  if(m.type==='Report'){ alert('Le « Report de solde » n’est pas modifiable.'); return; }
  if(dp_tooOld(m)){ alert(DP_TOOOLD_MSG); return; }
  const closure = dp_closureFor(m.date);
  if(closure){ alert(`Cette période (${fmtDateShort(closure.dateDebut)} → ${fmtDateShort(closure.dateFin)}) est clôturée. Réouvrez-la dans l'onglet Clôtures pour modifier.`); return; }
  dp_editingMouvId = id; dp_editPrefill = m; dp_workingDate = m.date; dp_cfgPanel = null;
  const sign = dp_typeMeta(m.type).sign, fv = {};
  if(m.type === 'Achat'){
    dp_formKind = 'sortie'; dp_sortieBtn = (dp_cfg.boutons.find(b=>b.m === 'liste' && b.n === m.bouton) || dp_cfg.boutons.find(b=>b.m === 'achat') || {}).id;
    const q = Number(m.quantite) || 0, tot = Number(m.montant) || 0;
    fv['dp-paye'] = m.payePar || 'caisse';
    Object.assign(fv, { 'dp-ing':m.articleNom || '', 'dp-unite':m.unite || '', 'dp-qty':q ? String(q) : '', 'dp-tot':String(tot), 'dp-pu':q ? String(Math.round(tot / q * 100) / 100) : '', 'dp-note':m.note || '', 'dp-rep-0':(m.rep && m.rep[((dp_cfg.ingredients.find(i=>i.n === m.articleNom) || {}).kit || [])[0] && dp_cfg.ingredients.find(i=>i.n === m.articleNom).kit[0].id] !== undefined) ? String(m.rep[dp_cfg.ingredients.find(i=>i.n === m.articleNom).kit[0].id]) : '', 'dp-rep-1':(m.rep && ((dp_cfg.ingredients.find(i=>i.n === m.articleNom) || {}).kit || [])[1] && m.rep[dp_cfg.ingredients.find(i=>i.n === m.articleNom).kit[1].id] !== undefined) ? String(m.rep[dp_cfg.ingredients.find(i=>i.n === m.articleNom).kit[1].id]) : '', 'dp-rep-d':(m.dechet !== undefined && m.dechet !== null) ? String(m.dechet) : '', 'dp-heure':m.heure || (m.creeLe ? (()=>{ const d = new Date(m.creeLe); return isNaN(d) ? '' : String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); })() : '') });
  } else if(m.estAvanceSalaire){
    dp_formKind = 'avance'; Object.assign(fv, { 'dp-employe':m.employeNom || '', 'dp-montant':String(m.montant) });
  } else if(sign > 0){
    dp_formKind = 'entree'; Object.assign(fv, { 'dp-concept':m.concept || m.libelle || '', 'dp-montant':String(m.montant) });
  } else {
    dp_formKind = 'sortie';
    if(m.livreur){ dp_sortieBtn = (dp_cfg.boutons.find(b=>b.m === 'livraison') || {}).id; Object.assign(fv, { 'dp-livreur':m.livreur, 'dp-montant':String(m.montant), 'dp-note':m.note || '' }); }
    else { dp_sortieBtn = (dp_cfg.boutons.find(b=>b.m === 'autre') || {}).id; Object.assign(fv, { 'dp-note':m.libelle || '', 'dp-montant':String(m.montant) }); }
  }
  dp_fv = fv; dp_skipGrab = true;
  dp_render();
  const el = document.getElementById('dp-form'); if(el) el.scrollIntoView({ behavior:'smooth', block:'center' });
}
function dp_cancelEditMouv(){ dp_closeForm(); }

/* --- calcul prix unitaire / total (ingrédients) --- */
function dp_r2(x){ return String(Math.round(x * 100) / 100); }
function dp_achSet(id, v){ const el = document.getElementById(id); if(el) el.value = v; }
function dp_nowHM(){ const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
function dp_achVal(id){ const el = document.getElementById(id); return el ? el.value.trim() : ''; }
function dp_achQty(){ if(typeof dp_repCalc === "function") dp_repCalc();
  const q = dp_parseNum(dp_achVal('dp-qty')), pu = dp_achVal('dp-pu'), tot = dp_achVal('dp-tot'), hint = document.getElementById('dp-ach-hint');
  if(pu && tot){ dp_achSet('dp-pu', ''); dp_achSet('dp-tot', ''); if(hint) hint.textContent = 'Quantité modifiée : saisis à nouveau le prix unitaire ou le total.'; return; }
  if(hint) hint.textContent = '';
  if(q > 0 && pu) dp_achSet('dp-tot', dp_r2(q * dp_parseNum(pu)));
  else if(q > 0 && tot) dp_achSet('dp-pu', dp_r2(dp_parseNum(tot) / q));
}
function dp_achPu(){ const q = dp_parseNum(dp_achVal('dp-qty')), pu = dp_achVal('dp-pu'); dp_achSet('dp-tot', (q > 0 && pu) ? dp_r2(q * dp_parseNum(pu)) : ''); }
function dp_achTot(){ const q = dp_parseNum(dp_achVal('dp-qty')), tot = dp_achVal('dp-tot'); dp_achSet('dp-pu', (q > 0 && tot) ? dp_r2(dp_parseNum(tot) / q) : ''); }
function dp_repHtml(name){
  const it = (dp_cfg.ingredients || []).find(i=>i.n === name); if(!it || !it.track || !Array.isArray(it.kit) || it.kit.length < 2) return '';
  const inp = (id, lab)=>`<div class="field"><label>${lab}</label><input type="text" inputmode="decimal" id="${id}" placeholder="—" oninput="dp_repCalc()" value="${esc(dp_fv[id] || '')}" /></div>`;
  return `<div style="font-size:12px;color:var(--ink-muted);margin-top:10px;">Répartition de l’achat <i>(facultatif : si tu remplis un champ, remplis les trois — 0 autorisé)</i></div><div class="grid grid-2" style="margin-top:4px;">${inp('dp-rep-0', esc(it.kit[0].n))}${inp('dp-rep-1', esc(it.kit[1].n))}${inp('dp-rep-d', 'Déchet')}</div><div id="dp-rep-diff" style="font-size:12px;margin-top:4px;"></div>`;
}
function dp_repCalc(){
  const g = id=>{ const el = document.getElementById(id); return el ? el.value.trim() : ''; }, out = document.getElementById('dp-rep-diff'); if(!out) return;
  const a = g('dp-rep-0'), b = g('dp-rep-1'), d = g('dp-rep-d');
  if(!a && !b && !d){ out.textContent = ''; return; }
  const qty = dp_parseNum(dp_achVal('dp-qty')) || 0, sum = (dp_parseNum(a) || 0) + (dp_parseNum(b) || 0) + (dp_parseNum(d) || 0), diff = Math.round((qty - sum) * 1000) / 1000;
  const u = (document.getElementById('dp-unite') || {}).value || '';
  out.style.color = diff < -1e-6 ? 'var(--rust)' : 'var(--ink-muted)';
  out.textContent = diff < -1e-6 ? `La somme dépasse l’achat de ${String(-diff).replace('.', ',')} ${u}.` : `Perte pesée : ${String(diff).replace('.', ',')} ${u}`;
}
function dp_ingPick(name){ const un = dp_unitOf(dp_curBtn(), name); const u = document.getElementById('dp-unite'); if(un && u && Array.from(u.options).some(o=>o.value === un)) u.value = un; if(dp_curBtn().m === 'achat'){ dp_grabForm(); const box = document.getElementById('dp-rep-box'); if(box) box.innerHTML = dp_repHtml(name); } }

/* --- formulaire --- */
function dp_selHtml(id, opts, cur, attrs){
  const list = opts.slice(); if(cur && !list.includes(cur)) list.push(cur);
  return `<select id="${id}" class="ft-in" ${attrs || ''}><option value="">— Choisir —</option>${list.map(o=>`<option value="${esc(o)}" ${o === cur ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
}
function dp_gear(kind){ return (session && session.isAdmin) ? `<button type="button" class="btn ghost small" style="flex-shrink:0;" title="Régler la liste" onclick="dp_cfgOpen('${kind}')">⚙️</button>` : ''; }
/* Choix « Payé par » : affiché seulement à l'administrateur, dans les formulaires d'achat */
function dp_payeHtml(){
  if(!(session && session.isAdmin)) return '';
  const cur = dp_fv['dp-paye'] || 'caisse';
  const b = (k)=>`<button type="button" onclick="dp_setPaye('${k}')" style="flex:1;padding:9px 4px;border-radius:8px;font-size:13px;cursor:pointer;border:1px solid ${cur === k ? 'var(--forest)' : 'var(--line)'};background:${cur === k ? 'rgba(59,130,246,.15)' : 'var(--surface)'};color:${cur === k ? 'var(--forest-light)' : 'var(--ink)'};font-weight:${cur === k ? '600' : '400'}">${DP_PAYE[k]}</button>`;
  return `<div class="field" style="margin-top:10px;"><label>Payé par</label><input type="hidden" id="dp-paye" value="${esc(cur)}"><div style="display:flex;gap:6px;">${b('caisse')}${b('moi')}${b('virement')}</div>`
    + (cur !== 'caisse' ? `<div style="font-size:12px;color:var(--ink-muted);margin-top:5px;">Ne change pas le solde de la caisse Dépenses.</div>` : '') + `</div>`;
}
function dp_setPaye(k){ if(!DP_PAYE[k]) return; dp_grabForm(); dp_fv['dp-paye'] = k; dp_skipGrab = true; dp_render(); }
function dp_renderMouvForm(){
  const E = dp_editPrefill || {}, isEditing = !!dp_editingMouvId, isAdmin = session && session.isAdmin, fv = dp_fv, V = id=>esc(fv[id] || '');
  const fld = (label, inner, style)=>`<div class="field" style="${style || ''}"><label>${label}</label>${inner}</div>`;
  const workingDateClosure = dp_closureFor(dp_workingDate);
  let body = '';
  if(dp_formKind === 'entree'){
    body = `<div style="display:flex;align-items:flex-end;gap:8px;">${fld('Concept', dp_selHtml('dp-concept', dp_vis('concepts').map(c=>c.n), fv['dp-concept']), 'flex:1;margin:0;')}${dp_gear('concepts')}</div>
      ${dp_cfgPanel === 'concepts' ? dp_cfgPanelHtml('concepts') : ''}
      ${fld('Montant (DA)', `<input type="text" inputmode="decimal" id="dp-montant" placeholder="0" value="${V('dp-montant')}" />`, 'margin-top:10px;')}`;
  } else if(dp_formKind === 'avance'){
    body = `${fld('Employé', dp_selHtml('dp-employe', dp_employeesList(fv['dp-employe']), fv['dp-employe']))}
      ${fld('Montant (DA)', `<input type="text" inputmode="decimal" id="dp-montant" placeholder="0" value="${V('dp-montant')}" />`, 'margin-top:10px;')}
      <div style="font-size:11.5px;color:var(--ink-muted);margin-top:6px;">La liste des employés vient de la rubrique Pointage.</div>`;
  } else {
    const btns = dp_vis('boutons'), cur = dp_curBtn();
    const bar = `<div class="filter-row" style="margin:0 0 12px;align-items:center;">${btns.map(b=>`<button type="button" class="filter-chip ${cur.id === b.id ? 'active' : ''}" style="${cur.id === b.id ? 'background:var(--rust);border-color:var(--rust);color:#fff;' : ''}" ${isEditing ? 'disabled' : ''} onclick="dp_pickBtn('${b.id}')">${esc(b.n)}</button>`).join('')}${isAdmin && !isEditing ? `<button type="button" class="btn ghost small" title="Régler les boutons" onclick="dp_cfgOpen('boutons')">⚙️</button>` : ''}</div>${dp_cfgPanel === 'boutons' ? dp_cfgPanelHtml('boutons') : ''}`;
    let inner = '';
    if(cur.m === 'achat'){
      const ingOpts = dp_vis('ingredients').map(i=>i.n), unites = DP_UNITES.slice(); if(fv['dp-unite'] && !unites.includes(fv['dp-unite'])) unites.push(fv['dp-unite']);
      const unit0 = fv['dp-unite'] || ((dp_cfg.ingredients.find(i=>i.n === fv['dp-ing']) || {}).u) || 'kg';
      inner = `<div style="display:flex;align-items:flex-end;gap:8px;">${fld('Ingrédient', dp_selHtml('dp-ing', ingOpts, fv['dp-ing'], 'onchange="dp_ingPick(this.value)"'), 'flex:1;margin:0;')}${dp_gear('ingredients')}</div>
        ${dp_cfgPanel === 'ingredients' ? dp_cfgPanelHtml('ingredients') : ''}
        <div class="grid grid-2" style="margin-top:10px;">
          ${fld('Unité', `<select id="dp-unite" class="ft-in">${unites.map(u=>`<option value="${esc(u)}" ${u === unit0 ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select>`)}
          ${fld('Quantité', `<input type="text" inputmode="decimal" id="dp-qty" placeholder="0" value="${V('dp-qty')}" oninput="dp_achQty()" />`)}
          ${fld('Prix unitaire (DA)', `<input type="text" inputmode="decimal" id="dp-pu" placeholder="0" value="${V('dp-pu')}" oninput="dp_achPu()" />`)}
          ${fld('Total (DA)', `<input type="text" inputmode="decimal" id="dp-tot" placeholder="0" value="${V('dp-tot')}" oninput="dp_achTot()" />`)}
          ${fld('Heure d’achat', `<input type="time" id="dp-heure" value="${esc(fv['dp-heure'] || dp_nowHM())}" />`)}
        </div>${dp_payeHtml()}<div id="dp-rep-box">${dp_repHtml(fv['dp-ing'] || ingOpts[0])}</div><div id="dp-ach-hint" style="font-size:12px;color:var(--amber);margin-top:6px;"></div>`;
    } else if(cur.m === 'liste'){
      const ch = dp_champs(cur), kid = 'items:' + cur.id, unites = DP_UNITES.slice(); if(fv['dp-unite'] && !unites.includes(fv['dp-unite'])) unites.push(fv['dp-unite']);
      const unit0 = fv['dp-unite'] || dp_unitOf(cur, fv['dp-ing']) || 'unité', withPu = ch.qte && ch.pu;
      inner = `<div style="display:flex;align-items:flex-end;gap:8px;">${fld(esc(cur.n), dp_selHtml('dp-ing', dp_vis(kid).map(i=>i.n), fv['dp-ing'], 'onchange="dp_ingPick(this.value)"'), 'flex:1;margin:0;')}${dp_gear(kid)}</div>
        ${dp_cfgPanel === kid ? dp_cfgPanelHtml(kid) : ''}
        <div class="grid grid-2" style="margin-top:10px;">
          ${ch.unite ? fld('Unité', `<select id="dp-unite" class="ft-in">${unites.map(u=>`<option value="${esc(u)}" ${u === unit0 ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select>`) : ''}
          ${ch.qte ? fld('Quantité', `<input type="text" inputmode="decimal" id="dp-qty" placeholder="0" value="${V('dp-qty')}" oninput="dp_achQty()" />`) : ''}
          ${withPu ? fld('Prix unitaire (DA)', `<input type="text" inputmode="decimal" id="dp-pu" placeholder="0" value="${V('dp-pu')}" oninput="dp_achPu()" />`) : ''}
          ${fld(withPu ? 'Total (DA)' : 'Prix total (DA)', `<input type="text" inputmode="decimal" id="dp-tot" placeholder="0" value="${V('dp-tot')}" ${withPu ? 'oninput="dp_achTot()"' : ''} />`)}
        </div>
        ${ch.note ? fld('Note (optionnel)', `<input type="text" id="dp-note" value="${V('dp-note')}" />`, 'margin-top:10px;') : ''}
        ${dp_payeHtml()}
        <div id="dp-ach-hint" style="font-size:12px;color:var(--amber);margin-top:6px;"></div>`;
    } else if(cur.m === 'livraison'){
      inner = `<div style="display:flex;align-items:flex-end;gap:8px;">${fld('Livreur / Taxi', dp_selHtml('dp-livreur', dp_vis('livreurs').map(l=>l.n), fv['dp-livreur']), 'flex:1;margin:0;')}${dp_gear('livreurs')}</div>
        ${dp_cfgPanel === 'livreurs' ? dp_cfgPanelHtml('livreurs') : ''}
        ${fld('Montant (DA)', `<input type="text" inputmode="decimal" id="dp-montant" placeholder="0" value="${V('dp-montant')}" />`, 'margin-top:10px;')}
        ${fld('Note (optionnel)', `<input type="text" id="dp-note" value="${V('dp-note')}" />`, 'margin-top:10px;')}`;
    } else if(cur.m === 'autre'){
      inner = `${fld('Nature de la sortie (obligatoire)', `<input type="text" id="dp-note" placeholder="Ex. Loyer, carburant, réparation…" value="${V('dp-note')}" />`)}
        ${fld('Prix total (DA)', `<input type="text" inputmode="decimal" id="dp-montant" placeholder="0" value="${V('dp-montant')}" />`, 'margin-top:10px;')}`;
    } else {
      inner = fld('Montant (DA)', `<input type="text" inputmode="decimal" id="dp-montant" placeholder="0" value="${V('dp-montant')}" />`);
    }
    body = bar + inner;
  }
  const accent = dp_formKind === 'entree' ? 'var(--moss)' : dp_formKind === 'avance' ? 'var(--amber)' : 'var(--rust)';
  return `<div class="ticket" id="dp-form" style="padding:18px;border-color:${accent};">
    ${isEditing ? `<div style="font-size:12.5px;font-weight:700;color:var(--forest);margin-bottom:10px;">✏️ Modification du mouvement du ${fmtDateShort(E.date)}</div>` : ''}
    <div class="field"><label>Date</label><input type="date" id="dp-working-date" value="${dp_workingDate}" onchange="dp_workingDate=this.value;dp_render()" /></div>
    ${workingDateClosure ? `<div style="margin:8px 0;font-size:12px;color:var(--rust);">🔒 Cette date fait partie d'une période clôturée (${fmtDateShort(workingDateClosure.dateDebut)} → ${fmtDateShort(workingDateClosure.dateFin)}). Réouvrez-la dans l'onglet Clôtures pour ajouter ou modifier un mouvement.</div>` : ''}
    <div style="margin-top:12px;">${body}</div>
    <div style="display:flex;align-items:center;gap:12px;margin-top:14px;">
      ${isEditing ? `
        <button class="btn" onclick="dp_submitMouv()">✓ Enregistrer les modifications</button>
        <button class="btn ghost" onclick="dp_cancelEditMouv()">Annuler la modification</button>
      ` : `
        <button onclick="dp_submitMouv()" title="Ajouter cette saisie et passer à la suivante" style="width:52px;height:52px;flex-shrink:0;border-radius:50%;border:none;background:var(--forest);color:#fff;font-size:26px;font-weight:700;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;">+</button>
        <div style="font-size:11.5px;color:var(--ink-muted);flex:1;">Ajoutez cette saisie, puis enchaînez la suivante.</div>
        <button class="btn ghost small" onclick="dp_closeForm()">Fermer</button>
      `}
    </div>
  </div>`;
}

async function dp_submitMouv(){
  if(!currentUser){ askUserName(false); if(!currentUser) return; }
  const date = dp_workingDate, closure = dp_closureFor(date);
  if(closure){ alert(`La date sélectionnée (${fmtDateShort(date)}) fait partie d'une période clôturée (${fmtDateShort(closure.dateDebut)} → ${fmtDateShort(closure.dateFin)}). Réouvrez-la dans l'onglet Clôtures pour modifier.`); return; }
  const E = dp_editPrefill || {}, V = dp_achVal, montantOf = ()=>dp_parseNum(V('dp-montant'));
  let base;
  if(dp_formKind === 'entree'){
    const concept = V('dp-concept'), montant = montantOf();
    if(!concept){ alert('Choisis un concept dans la liste.'); return; }
    if(!(montant > 0)){ alert('Merci de renseigner un montant.'); return; }
    const type = (E.type && dp_typeMeta(E.type).sign > 0 && (E.libelle || '') === concept) ? E.type : (concept.toLowerCase() === 'caisse' ? 'AppointCaisse' : 'AppointDivers');
    base = { type, libelle:concept, concept, montant, estAvanceSalaire:false, employeNom:'' };
  } else if(dp_formKind === 'avance'){
    const nom = V('dp-employe'), montant = montantOf();
    if(!nom){ alert("Choisis l'employé dans la liste."); return; }
    if(!(montant > 0)){ alert('Merci de renseigner un montant.'); return; }
    base = { type:'Charge', libelle:'Avance sur salaire', montant, estAvanceSalaire:true, employeNom:nom, bouton:'Avance' };
  } else {
    const btn = dp_curBtn();
    if(btn.m === 'achat'){
      const ing = V('dp-ing'), unite = V('dp-unite'), qty = dp_parseNum(V('dp-qty')), tot = dp_parseNum(V('dp-tot')) || (qty * dp_parseNum(V('dp-pu')));
      if(!ing){ alert('Choisis un ingrédient dans la liste.'); return; }
      if(!(qty > 0)){ alert('Merci de renseigner une quantité.'); return; }
      if(!(tot > 0)){ alert('Merci de renseigner le prix unitaire ou le total.'); return; }
      const itI = (dp_cfg.ingredients || []).find(i=>i.n === ing), kit = itI && itI.track && Array.isArray(itI.kit) && itI.kit.length >= 2 ? itI.kit.slice(0, 2) : [], repo = {}; let dech = null, perteP = null;
      if(kit.length){
        const raw = [V('dp-rep-0'), V('dp-rep-1'), V('dp-rep-d')].map(x=>String(x).trim());
        if(raw.some(x=>x !== '')){
          if(raw.some(x=>x === '')){ alert('Répartition : remplis les trois champs (Sushi, Chaud, Déchet), avec 0 si besoin, ou laisse-les tous vides.'); return; }
          const vals = raw.map(x=>dp_parseNum(x)); if(vals.some(v=>isNaN(v) || v < 0)){ alert('Répartition : valeurs invalides.'); return; }
          const sumR = vals[0] + vals[1] + vals[2];
          if(sumR > qty + 1e-6){ alert('La somme Sushi + Chaud + Déchet dépasse la quantité achetée.'); return; }
          repo[kit[0].id] = vals[0]; repo[kit[1].id] = vals[1]; dech = vals[2]; perteP = Math.round((qty - sumR) * 1000) / 1000;
        }
      }
      base = { type:'Achat', articleNom:ing, quantite:qty, unite, fournisseur:E.fournisseur || '', montant:Math.round(tot * 100) / 100, bouton:btn.n, heure:V('dp-heure') || dp_nowHM(), rep:Object.keys(repo).length ? repo : null, dechet:dech, perteP:perteP };
      if(session && session.isAdmin) base.payePar = DP_PAYE[V('dp-paye')] ? V('dp-paye') : 'caisse';
    } else if(btn.m === 'liste'){
      const ch = dp_champs(btn), ing = V('dp-ing'), unite = ch.unite ? V('dp-unite') : '', qty = ch.qte ? dp_parseNum(V('dp-qty')) : 0;
      const tot = dp_parseNum(V('dp-tot')) || (ch.qte && ch.pu ? qty * dp_parseNum(V('dp-pu')) : 0), note = ch.note ? V('dp-note') : '';
      if(!ing){ alert('Choisis un élément dans la liste « ' + btn.n + ' ».'); return; }
      if(ch.qte && !(qty > 0)){ alert('Merci de renseigner une quantité.'); return; }
      if(!(tot > 0)){ alert('Merci de renseigner le prix' + (ch.qte && ch.pu ? ' unitaire ou le total.' : ' total.')); return; }
      base = { type:'Achat', articleNom:ing, quantite:qty, unite, fournisseur:E.fournisseur || '', montant:Math.round(tot * 100) / 100, bouton:btn.n, note };
      if(session && session.isAdmin) base.payePar = DP_PAYE[V('dp-paye')] ? V('dp-paye') : 'caisse';
    } else if(btn.m === 'livraison'){
      const nom = V('dp-livreur'), montant = montantOf(), note = V('dp-note');
      if(!nom){ alert('Choisis le livreur ou le taxi dans la liste.'); return; }
      if(!(montant > 0)){ alert('Merci de renseigner un montant.'); return; }
      base = { type:'Charge', libelle:'Livraison — ' + nom + (note ? ' · ' + note : ''), livreur:nom, note, montant, estAvanceSalaire:false, employeNom:'', bouton:btn.n };
    } else if(btn.m === 'autre'){
      const note = V('dp-note'), montant = montantOf();
      if(!note){ alert('La nature de la sortie est obligatoire.'); return; }
      if(!(montant > 0)){ alert('Merci de renseigner un montant.'); return; }
      base = { type:'Charge', libelle:(btn.id === 'autres' ? '' : btn.n + ' : ') + note, montant, estAvanceSalaire:false, employeNom:'', bouton:btn.n };
    } else {
      const montant = montantOf();
      if(!(montant > 0)){ alert('Merci de renseigner un montant.'); return; }
      base = { type:'Charge', libelle:btn.n, montant, estAvanceSalaire:false, employeNom:'', bouton:btn.n };
    }
  }
  if(dp_editingMouvId){
    const original = dp_mouvements.find(m=>m.id === dp_editingMouvId);
    if(original && (dp_tooOld(original) || (!(session && session.isAdmin) && date < dp_editLimit()))){ alert('Modification refusée : une modification ne peut porter que sur les ' + DP_EDIT_DAYS + ' derniers jours.'); return; }
    const mouv = Object.assign({}, original, base, { date, modifiePar:currentUser, modifieLe:new Date().toISOString() });
    await dp_mouvCol.doc(dp_editingMouvId).set(mouv);
    await dp_logJournal('modification', dp_editingMouvId, original, mouv);
    dp_closeForm();
    return;
  }
  dp_draft.push(Object.assign({ id:uid(), date, pointe:false, creePar:currentUser, creeLe:new Date().toISOString() }, base));
  dp_fvReset(); dp_render();
  const first = document.getElementById('dp-concept') || document.getElementById('dp-employe') || document.getElementById('dp-ing') || document.getElementById('dp-livreur') || document.getElementById('dp-note') || document.getElementById('dp-montant');
  if(first) first.focus();
}

function dp_removeFromDraft(id){
  dp_draft = dp_draft.filter(m=>m.id!==id);
  dp_render();
}
async function dp_saveDraftDay(){
  if(dp_draft.length===0) return;
  if(!currentUser){ askUserName(false); if(!currentUser) return; }
  const syncEl = document.getElementById('sync-label');
  try{
    if(syncEl) syncEl.textContent = 'Enregistrement…';
    const batch = db.batch();
    dp_draft.forEach(m=>{
      batch.set(dp_mouvCol.doc(m.id), m);
    });
    await batch.commit();
    const count = dp_draft.length;
    dp_draft = [];
    if(syncEl) syncEl.textContent = '✓ Synchronisé';
    alert('Journée du '+fmtDateShort(dp_workingDate)+' enregistrée ('+count+' mouvement(s)).');
    dp_render();
  }catch(e){
    console.warn(e);
    alert("Erreur d'enregistrement : "+e.message);
    if(syncEl) syncEl.textContent = '⚠ Échec de la sauvegarde';
  }
}

/* ---------------- Onglet Pointage ---------------- */
/* ---------------- Onglet Avances salaire ---------------- */
function dp_renderAvancesTab(){
  const backBtn = `<button class="btn ghost small" style="margin:4px 0 10px;" onclick="dp_typeFilter='Tous';dp_render()">← Tous les mouvements</button>`;
  let avances = dp_mouvements.filter(m=>m.type==='Charge' && m.estAvanceSalaire).sort((a,b)=>a.date<b.date?1:-1);

  const filterBar = `<div class="ticket" style="padding:12px 14px;margin-bottom:12px;">
    <div class="field" style="margin-bottom:10px;"><label>Employé</label>
      <select id="dp-avance-nom-filter" onchange="dp_avanceNomFilter=this.value;dp_render()">
        <option value="Tous" ${dp_avanceNomFilter==='Tous'?'selected':''}>Tous les employés</option>
        ${Object.keys(EMPLOYES_PAR_SERVICE).map(service=>`
          <optgroup label="${esc(service)}">
            ${EMPLOYES_PAR_SERVICE[service].map(nom=>`<option value="${esc(nom)}" ${dp_avanceNomFilter===nom?'selected':''}>${esc(nom)}</option>`).join('')}
          </optgroup>
        `).join('')}
      </select>
    </div>
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
      <div class="field" style="flex:1;min-width:130px;margin:0;"><label>Du</label><input type="date" id="dp-avance-date-start" value="${dp_avanceDateStart}" onchange="dp_avanceDateStart=this.value;dp_render()" /></div>
      <div class="field" style="flex:1;min-width:130px;margin:0;"><label>Au</label><input type="date" id="dp-avance-date-end" value="${dp_avanceDateEnd}" onchange="dp_avanceDateEnd=this.value;dp_render()" /></div>
      ${(dp_avanceNomFilter!=='Tous'||dp_avanceDateStart||dp_avanceDateEnd) ? `<button class="btn ghost small" onclick="dp_avanceNomFilter='Tous';dp_avanceDateStart='';dp_avanceDateEnd='';dp_render()">✕ Effacer</button>` : ''}
    </div>
  </div>`;

  if(dp_avanceNomFilter!=='Tous') avances = avances.filter(a=>a.employeNom===dp_avanceNomFilter);
  if(dp_avanceDateStart) avances = avances.filter(a=>a.date>=dp_avanceDateStart);
  if(dp_avanceDateEnd) avances = avances.filter(a=>a.date<=dp_avanceDateEnd);

  if(avances.length===0){
    return backBtn + filterBar + `<div class="empty-state">Aucune avance sur salaire ${(dp_avanceNomFilter!=='Tous'||dp_avanceDateStart||dp_avanceDateEnd)?'ne correspond à ces filtres':"enregistrée pour l'instant"}.<br/><span style="font-size:11.5px;">Coche "Ceci est une avance / un acompte sur salaire" en créant une Charge pour qu'elle apparaisse ici.</span></div>`;
  }
  const parEmploye = {};
  avances.forEach(a=>{
    const key = a.employeNom || '—';
    parEmploye[key] = (parEmploye[key]||0) + (Number(a.montant)||0);
  });
  const totalGeneral = avances.reduce((s,a)=>s+(Number(a.montant)||0),0);

  const summary = `<div class="ticket" style="padding:14px 16px;">
    <div style="font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.03em;color:var(--ink-muted);margin-bottom:8px;">Total par employé</div>
    ${Object.keys(parEmploye).sort().map(nom=>`
      <div class="row-between" style="padding:4px 0;font-size:13px;">
        <span>${esc(nom)}</span>
        <span class="mono" style="font-weight:600;">${dp_fmtMoney(parEmploye[nom])}</span>
      </div>
    `).join('')}
    <div class="row-between" style="padding:8px 0 0;margin-top:6px;border-top:1px solid var(--line);font-size:13px;font-weight:700;">
      <span>Total ${(dp_avanceNomFilter!=='Tous'||dp_avanceDateStart||dp_avanceDateEnd)?'(filtré)':'général'}</span>
      <span class="mono">${dp_fmtMoney(totalGeneral)}</span>
    </div>
  </div>`;

  const btnsFor = (a)=>`${!dp_tooOld(a) ? `<button class="x-btn" style="color:var(--forest);font-size:13px;" onclick="dp_openEditMouv('${a.id}')">✏️</button><button class="x-btn" onclick="dp_deleteMouvement('${a.id}')">✕</button>` : '<span title="Modification impossible après 3 jours" style="font-size:13px;opacity:.6;">🔒</span>'}`;
  const groupes = {};
  avances.forEach(a=>{ (groupes[a.employeNom || '—'] = groupes[a.employeNom || '—'] || []).push(a); });
  const list = Object.keys(groupes).sort().map(nom=>`
    <div class="ticket" style="padding:12px 14px;">
      <div class="row-between" style="margin-bottom:6px;"><div style="font-weight:700;">👤 ${esc(nom)}</div><div class="mono" style="font-weight:700;color:var(--rust);">${dp_fmtMoney(parEmploye[nom] || 0)}</div></div>
      ${groupes[nom].map(a=>`<div class="movement-row" style="padding:6px 0;">
        <div><div class="sub" style="margin:0;">${fmtDateShort(a.date)}${a.libelle && a.libelle !== 'Avance sur salaire' ? ' · ' + esc(a.libelle) : ''}${a.creePar ? ' · saisi par ' + esc(a.creePar) : ''}</div></div>
        <div style="display:flex;align-items:center;gap:6px;"><div class="mono" style="font-weight:600;color:var(--rust);">${dp_fmtMoney(a.montant)}</div>${btnsFor(a)}</div>
      </div>`).join('')}
    </div>`).join('');

  return backBtn + filterBar + `<h2 class="section">Récapitulatif des avances sur salaire</h2>` + summary +
    `<h2 class="section">Historique par employé</h2>` + list;
}

/* ---------------- Petits utilitaires locaux ---------------- */
function dp_fmtNum(n){ if(n===null||n===undefined||isNaN(n)) return '0'; return Number(n).toLocaleString('fr-FR',{maximumFractionDigits:2}); }
function dp_fmtMoney(n){ return dp_fmtNum(n)+' DA'; }
function dp_parseNum(v){ if(v===null||v===undefined||v==='') return 0; const n = Number(String(v).replace(',','.')); return isNaN(n)?0:n; }

/* ---------------- Onglet Clôtures (admin uniquement) ---------------- */
function dp_renderCloturesTab(){
  const preview = (dp_clotureStart && dp_clotureEnd && dp_clotureStart<=dp_clotureEnd)
    ? dp_computeSolde(dp_mouvements.filter(m=>m.date>=dp_clotureStart && m.date<=dp_clotureEnd))
    : null;
  const overlap = (dp_clotureStart && dp_clotureEnd) ? dp_clotures.find(c=>c.statut==='clos' && !(dp_clotureEnd<c.dateDebut || dp_clotureStart>c.dateFin)) : null;

  const form = `<div class="ticket">
    <div class="step-label"><div class="step-badge">🔒</div><div class="step-title">Clôturer une période</div></div>
    <div style="font-size:12px;color:var(--ink-muted);margin-bottom:10px;">Une fois la vérification faite avec le gérant, clôturez la période pour verrouiller les mouvements correspondants (plus aucune saisie ni modification possible sans réouverture).</div>
    <div class="grid grid-2">
      <div class="field"><label>Du</label><input type="date" id="dp-clot-start" value="${dp_clotureStart}" onchange="dp_clotureStart=this.value;dp_render()" /></div>
      <div class="field"><label>Au</label><input type="date" id="dp-clot-end" value="${dp_clotureEnd}" onchange="dp_clotureEnd=this.value;dp_render()" /></div>
    </div>
    ${preview!==null ? `<div class="result-box ${preview>=0?'final':'prelim'}" style="margin-top:12px;">
      <div class="label">Solde théorique de la période</div>
      <div class="value">${dp_fmtMoney(preview)}</div>
    </div>` : ''}
    ${overlap ? `<div style="margin-top:10px;font-size:12px;color:var(--rust);">⚠ Cette plage chevauche une période déjà clôturée (${fmtDateShort(overlap.dateDebut)} → ${fmtDateShort(overlap.dateFin)}). Réouvrez-la d'abord si besoin.</div>` : ''}
    <button class="btn moss" style="margin-top:12px;" ${(!dp_clotureStart||!dp_clotureEnd||dp_clotureStart>dp_clotureEnd||overlap)?'disabled':''} onclick="dp_creerCloture()">🔒 Clôturer cette période</button>
  </div>`;

  const list = dp_clotures.slice().sort((a,b)=> a.dateDebut<b.dateDebut?1:-1).map(c=>{
    const isClosed = c.statut==='clos';
    return `<div class="ticket" style="${isClosed?'border-color:var(--forest);':'border-color:var(--amber);'}">
      <div class="row-between">
        <div>
          <div style="font-weight:700;font-size:13.5px;">${fmtDateShort(c.dateDebut)} → ${fmtDateShort(c.dateFin)}</div>
          <div style="font-size:11.5px;color:var(--ink-muted);margin-top:2px;">
            ${isClosed ? `🔒 Clôturée par ${esc(c.clotureParEn)} le ${fmtDateShort(c.clotureLe.slice(0,10))}` : `🔓 Réouverte par ${esc(c.reouverteParEn||'')} le ${fmtDateShort((c.reouverteLe||'').slice(0,10))}`}
          </div>
        </div>
        <div class="mono" style="font-weight:700;color:${isClosed?'var(--moss)':'var(--amber)'};">${dp_fmtMoney(c.soldeTheorique)}</div>
      </div>
      <div style="margin-top:10px;display:flex;gap:8px;">
        ${isClosed
          ? `<button class="btn ghost small" onclick="dp_reouvrirCloture('${c.id}')">🔓 Réouvrir</button>`
          : `<button class="btn moss small" onclick="dp_recloturer('${c.id}')">🔒 Reclôturer</button>`}
      </div>
    </div>`;
  }).join('') || `<div class="empty-state">Aucune clôture enregistrée pour l'instant.</div>`;

  return form + `<h2 class="section">Historique des clôtures</h2>` + list;
}

async function dp_creerCloture(){
  if(!dp_clotureStart || !dp_clotureEnd || dp_clotureStart>dp_clotureEnd) return;
  const overlap = dp_clotures.find(c=>c.statut==='clos' && !(dp_clotureEnd<c.dateDebut || dp_clotureStart>c.dateFin));
  if(overlap){ alert('Cette plage chevauche une période déjà clôturée.'); return; }
  const solde = dp_computeSolde(dp_mouvements.filter(m=>m.date>=dp_clotureStart && m.date<=dp_clotureEnd));
  if(!confirm(`Clôturer la période du ${fmtDateShort(dp_clotureStart)} au ${fmtDateShort(dp_clotureEnd)} avec un solde théorique de ${dp_fmtMoney(solde)} ?\n\nLes mouvements de cette période ne pourront plus être ajoutés, modifiés ni supprimés tant que la clôture n'est pas réouverte.`)) return;
  await dp_cloturesCol.doc(uid()).set({
    dateDebut: dp_clotureStart, dateFin: dp_clotureEnd, soldeTheorique: solde,
    statut: 'clos', clotureParEn: currentUser, clotureLe: new Date().toISOString(),
  });
  dp_clotureStart = ''; dp_clotureEnd = '';
  dp_render();
}
async function dp_reouvrirCloture(id){
  if(!confirm("Réouvrir cette période ? Les mouvements redeviendront modifiables jusqu'à une nouvelle clôture.")) return;
  await dp_cloturesCol.doc(id).set({ statut:'reouvert', reouverteParEn: currentUser, reouverteLe: new Date().toISOString() }, { merge:true });
}
async function dp_recloturer(id){
  const c = dp_clotures.find(x=>x.id===id);
  if(!c) return;
  const solde = dp_computeSolde(dp_mouvements.filter(m=>m.date>=c.dateDebut && m.date<=c.dateFin));
  if(!confirm(`Reclôturer la période du ${fmtDateShort(c.dateDebut)} au ${fmtDateShort(c.dateFin)} avec un solde théorique de ${dp_fmtMoney(solde)} ?`)) return;
  await dp_cloturesCol.doc(id).set({ statut:'clos', soldeTheorique: solde, clotureParEn: currentUser, clotureLe: new Date().toISOString() }, { merge:true });
}

/* ---------- import d'un fichier Excel de l'ancienne application (administrateur, une seule fois) ----------
   Lit le fichier « mouvements_depenses_….xlsx » (onglet Mouvements), l'ID du mouvement sert d'identifiant du document :
   relancer l'import ne crée pas de doublon. Rien n'est écrit avant la confirmation. */
let dp_imp = null; // { name, rows:[mouvement], bad:[{ligne, motif}], fresh:[…], known:n }
function dp_impDate(v){
  if(v instanceof Date && !isNaN(v)) return toLocalISO(v);
  if(typeof v === 'number' && typeof XLSX !== 'undefined'){ const p = XLSX.SSF.parse_date_code(v); if(p) return p.y + '-' + String(p.m).padStart(2,'0') + '-' + String(p.d).padStart(2,'0'); }
  const t = String(v == null ? '' : v).trim(); const m = t.match(/^(\d{4})-(\d{2})-(\d{2})/); if(m) return m[1] + '-' + m[2] + '-' + m[3];
  const f = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return f ? f[3] + '-' + f[2].padStart(2,'0') + '-' + f[1].padStart(2,'0') : '';
}
function dp_impNum(v){ if(v === '' || v == null) return null; const n = Number(String(v).replace(/\s/g,'').replace(',','.')); return isNaN(n) ? null : n; }
async function dp_importFile(file){
  if(!file) return;
  if(!(session && session.isAdmin)){ alert('Réservé à l’administratrice.'); return; }
  if(typeof XLSX === 'undefined'){ alert('Le module Excel n’est pas disponible. Vérifie ta connexion puis réessaie.'); return; }
  try{
    const wb = XLSX.read(await file.arrayBuffer(), { type:'array' });
    const ws = wb.Sheets['Mouvements'] || wb.Sheets[wb.SheetNames[0]];
    const raw = XLSX.utils.sheet_to_json(ws, { defval:'' });
    const types = DP_TYPES.map(t=>t.id), rows = [], bad = [];
    if(!raw.length || !('ID mouvement' in raw[0]) || !('Type' in raw[0]) || !('Montant (DA)' in raw[0])){ alert('Ce fichier n’a pas le format attendu (colonnes « ID mouvement », « Type », « Montant (DA) »). Utilise le fichier téléchargé avec « 📊 Télécharger Excel » dans l’ancienne application.'); return; }
    raw.forEach((r, i)=>{
      const ligne = i + 2, id = String(r['ID mouvement'] || '').trim(), type = String(r['Type'] || '').trim(), date = dp_impDate(r['Date']), montant = dp_impNum(r['Montant (DA)']);
      if(!id) return bad.push({ ligne, motif:'pas d’identifiant' });
      if(!types.includes(type)) return bad.push({ ligne, motif:'type inconnu « ' + type + ' »' });
      if(!date) return bad.push({ ligne, motif:'date illisible' });
      if(montant === null) return bad.push({ ligne, motif:'montant illisible' });
      const des = String(r['Désignation / Motif'] || '').trim(), qte = dp_impNum(r['Quantité']);
      const creeLe = String(r['Date/heure saisie'] || '').trim() || (date + 'T' + (String(r['Heure'] || '12:00').trim() || '12:00') + ':00');
      const m = { id, type, date, montant };
      if(type === 'Achat'){ m.articleNom = des; m.quantite = qte === null ? 0 : qte; m.unite = String(r['Unité'] || '').trim(); m.fournisseur = String(r['Fournisseur'] || '').trim(); }
      else { m.libelle = des; m.estAvanceSalaire = String(r['Avance salaire']).trim() === 'Oui'; m.employeNom = String(r['Employé'] || '').trim(); }
      m.pointe = String(r['Pointé']).trim() === 'Oui';
      m.creePar = String(r['Saisi par'] || '').trim(); m.creeLe = creeLe;
      const mp = String(r['Modifié par'] || '').trim(); if(mp){ m.modifiePar = mp; m.modifieLe = String(r['Date/heure modification'] || '').trim(); }
      m.importeLe = new Date().toISOString();
      rows.push(m);
    });
    const known = new Set(dp_mouvements.map(x=>x.id));
    dp_imp = { name:file.name, rows, bad, fresh:rows.filter(m=>!known.has(m.id)), known:rows.filter(m=>known.has(m.id)).length, busy:false };
  }catch(e){ console.error(e); alert('Lecture impossible : ' + (e.message || e)); dp_imp = null; }
  dp_render();
}
function dp_importCancel(){ dp_imp = null; dp_render(); }
async function dp_importConfirm(){
  if(!dp_imp || dp_imp.busy || !(session && session.isAdmin)) return;
  const list = dp_imp.fresh; if(!list.length){ dp_imp = null; dp_render(); return; }
  if(!confirm('Importer ' + list.length + ' mouvement(s) dans la base ?')) return;
  dp_imp.busy = true; dp_render();
  try{
    for(let i = 0; i < list.length; i += 400){
      const b = db.batch(); list.slice(i, i + 400).forEach(m=>b.set(dp_mouvCol.doc(m.id), m)); await b.commit();
    }
    const n = list.length; dp_imp = null; dp_render(); alert(n + ' mouvement(s) importé(s).');
  }catch(e){ console.error(e); if(dp_imp) dp_imp.busy = false; dp_render(); alert('Erreur pendant l’import : ' + (e.message || e) + '\nRelance l’import : les mouvements déjà écrits seront ignorés.'); }
}
function dp_importBox(){
  if(!(session && session.isAdmin)) return '';
  if(!dp_imp) return '';
  const r = dp_imp.rows, ds = r.map(m=>m.date).sort(), cnt = {};
  dp_imp.fresh.forEach(m=>{ cnt[m.type] = (cnt[m.type] || 0) + 1; });
  const types = Object.keys(cnt).map(t=>dp_typeMeta(t).shortLabel + ' : ' + cnt[t]).join(' · ');
  return `<div class="ticket" style="border-color:var(--forest);"><div class="section-label">Import du fichier ${esc(dp_imp.name)}</div>
    <div style="font-size:13px;line-height:1.6;"><b>${r.length}</b> ligne(s) lue(s)${ds.length ? ', du ' + esc(fmtDateShort(ds[0])) + ' au ' + esc(fmtDateShort(ds[ds.length - 1])) : ''}<br>
    <b style="color:var(--moss);">${dp_imp.fresh.length}</b> nouveau(x) à importer${types ? ' <span style="color:var(--ink-muted);">(' + esc(types) + ')</span>' : ''}<br>
    <b>${dp_imp.known}</b> déjà présent(s) — ignoré(s)${dp_imp.bad.length ? `<br><b style="color:var(--rust);">${dp_imp.bad.length}</b> ligne(s) rejetée(s) : ${esc(dp_imp.bad.slice(0, 5).map(x=>'ligne ' + x.ligne + ' (' + x.motif + ')').join(', '))}${dp_imp.bad.length > 5 ? '…' : ''}` : ''}</div>
    <div style="display:flex;gap:8px;margin-top:10px;"><button class="btn moss" ${dp_imp.fresh.length && !dp_imp.busy ? '' : 'disabled'} onclick="dp_importConfirm()">${dp_imp.busy ? 'Import en cours…' : '✓ Importer ' + dp_imp.fresh.length + ' mouvement(s)'}</button><button class="btn ghost" ${dp_imp.busy ? 'disabled' : ''} onclick="dp_importCancel()">Annuler</button></div></div>`;
}

let dp_started = false;
function dp_start(){
  if(dp_started) return; dp_started = true;
  dp_watchMouv(); dp_watchPointages(); dp_watchClotures(); dp_watchCfg(); dp_watchPtEmp();
  dp_startVerificationListener(); dp_startJournalListener();   // historique (administratrice) : vérifications + journal des mouvements
  dp_archLoad();   // archivage automatique (administratrice seulement)
}

