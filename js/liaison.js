/* Allo Sushi Gestion — liaison avec la caisse du restaurant (24/12/2026, demande du gérant) */
/* La caisse (programme du PC, sa propre base) dépose et lit ici avec un compte réservé, sans accès aux noms, salaires ni pointages.
   - lien_caisse/caisse    : { actif, depuis, le }   écrit par la caisse : le bouton du gérant est dans la caisse
   - lien_avances/<id>     : { code, date, montant, annulee, le }   écrit par la caisse ; corrigée ou annulée : même id
   - lien_caisse/gestion   : { jours:{ date:total }, avances:{ id:{ etat, montant } }, anomalies, maj }   écrit ici, lu par la caisse
   - lien_caisse/decisions : { k:{ id:{ montant, corrige? } } }   avances non comptées, ou effacées ici (elles ne reviennent jamais)
   Règle du gérant (24/12/2026) : la caisse crée l'avance ; ensuite elle se corrige et s'annule SEULEMENT ici, et la caisse suit.
   Une ligne déjà arrivée n'est donc plus jamais réécrite par la caisse. Jour clôturé : jamais touché, l'avance va dans « à régler ». */
const li_col = db.collection('lien_caisse'), li_avCol = db.collection('lien_avances');
const LI_JOURS = 120;
let li_docs = null, li_avs = null, li_started = false, li_busy = false, li_t = null, li_list = [];
const li_srv = { events:false, cfg:false, sal:false, entries:false, clot:false, docs:false, avs:false };   // données confirmées par le serveur (jamais d'envoi depuis la mémoire de l'appareil)
const li_r2 = (n)=>Math.round((Number(n) || 0) * 100) / 100;

function li_start(){
  if(li_started || !session || !(session.isAdmin || (session.permissions || {}).pointage)) return;
  li_started = true;
  const opt = { includeMetadataChanges:true }, ko = (e)=>console.warn('Liaison caisse :', e && (e.code || e.message));
  const suivre = (ref, k, f)=>ref.onSnapshot(opt, (s)=>{ li_srv[k] = !s.metadata.fromCache; if(f) f(s); li_schedule(); }, (e)=>{ li_srv[k] = false; ko(e); });
  suivre(li_col, 'docs', (s)=>{ const o = {}; s.forEach(d=>{ o[d.id] = d.data() || {}; }); li_docs = o; });
  suivre(li_avCol.where('date', '>=', pt_addDays(todayISO(), -LI_JOURS)), 'avs', (s)=>{ li_avs = s.docs.map(d=>({ id:d.id, ...d.data() })); });
  suivre(pt_eventsCol, 'events'); suivre(pt_configRef, 'cfg'); suivre(pt_salRef, 'sal'); suivre(pt_entriesCol, 'entries'); suivre(pt_cloturesCol, 'clot');
}
function li_schedule(){ clearTimeout(li_t); li_t = setTimeout(()=>{ li_sync().catch(e=>console.warn('Liaison caisse :', e && (e.code || e.message))); }, 2500); }
const li_actif = ()=>!!(li_docs && li_docs.caisse && li_docs.caisse.actif && li_docs.caisse.depuis);
const li_pret = ()=>Object.keys(li_srv).every(k=>li_srv[k]) && Object.keys(pt_ready).every(k=>pt_ready[k]);

/* ---------- avances : ce qu'il faut faire pour chacune ---------- */
function li_plan(){
  const dec = ((li_docs.decisions || {}).k) || {}, codes = pt_codes();
  return (li_avs || []).map(a=>{
    const code = Number(a.code), veut = a.annulee ? 0 : li_r2(a.montant), lignes = pt_entries.filter(e=>e.kind === 'avance' && e.lienId === a.id);
    const main = lignes.find(e=>e.id === 'avk_' + a.id), compte = li_r2(lignes.reduce((t, e)=>t + (Number(e.amount) || 0), 0)), ecart = li_r2(veut - compte);
    const o = { a, code, veut, compte, ecart, main, faire:'', etat:'recue' };
    // arrivée une fois : cette application décide ; la caisse reçoit le montant retenu
    if(!a.annulee && ((dec[a.id] || {}).corrige || main)) return Object.assign(o, { etat:ecart ? 'corrigee' : 'recue' });
    const bonCode = !main || Number(main.code) === code;
    if(!ecart && bonCode) return o;
    if(!veut && !compte && !main) return o;
    if(dec[a.id] && li_r2(dec[a.id].montant) === veut) return Object.assign(o, { etat:'ignoree' });   // le gérant a choisi de ne pas la compter
    if(!codes.includes(code)) return Object.assign(o, { etat:'code' });
    if(pt_dayClosed(a.date, code) || (main && pt_dayClosed(main.date, main.code))) return Object.assign(o, { etat:(ecart ? 'cloturee' : 'recue') });
    if(!main && veut && pt_entries.some(e=>e.kind === 'avance' && !e.lienId && Number(e.code) === code && e.date === a.date && Math.abs((Number(e.amount) || 0) - veut) < 0.005)) return Object.assign(o, { etat:'double' });
    const reste = li_r2((main ? Number(main.amount) || 0 : 0) + ecart);
    return Object.assign(o, { faire:reste ? 'ecrire' : 'effacer', reste });
  });
}
const li_ligne = (o, montant, date, note)=>({ kind:'avance', code:o.code, date, amount:montant, note, source:'caisse', lienId:o.a.id, creePar:(typeof currentUser !== 'undefined' ? currentUser : ''), creeLe:new Date().toISOString() });

/* ---------- coût des salaires de chaque jour, tous employés ensemble ----------
   base + transport + primes + jours off + congé acquis ce jour-là. Les avances et les prêts ne sont pas un coût : jamais comptés.
   Jour d'une période clôturée : le taux figé à la clôture ; sinon le taux actuel. */
function li_jours(du, au){
  const S = pt_compute().sessions, parJour = {}, out = {}, codes = pt_codes();
  S.forEach(s=>{ const d = pt_day(s.date); if(d >= du && d <= au) (parJour[d] = parJour[d] || []).push(s); });
  for(let d = du; d <= au; d = pt_addDays(d, 1)) out[d] = pt_withFilter(d, d, ()=>{
    let t = 0;
    codes.forEach(c=>{
      const b = pt_baseOf(c, parJour[d] || []), tr = pt_transport(c), dep = pt_departDate(c);
      const cl = pt_clotures.find(x=>x.from <= d && x.to >= d && x.rows && x.rows[c] && Number(x.rows[c].workedDays) > 0), f = cl && cl.rows[c];
      const base = f ? ((f.mode === 'daily') ? b.workedDays : b.totalHours) * (Number(f.rate) || 0) : b.baseWage;
      const trj = f ? (Number(f.transportTotal) || 0) / Number(f.workedDays) : (tr.enabled ? tr.amount : 0);
      const plus = pt_entriesOf('prime', c).concat(pt_entriesOf('off', c)).reduce((s, x)=>s + x.amount, 0);
      let conge = 0;
      if(b.workedDays && d >= PT_CONGE_START && (!dep || d <= dep)){ const m = pt_congeMode(c), x = base / 12, y = b.workedDays * PT_CONGE_JOURS_MOIS / 30 * pt_congeJourValue(c); conge = m === 'jours' ? y : m === 'twelfth' ? x : Math.min(x, y); }
      t += base + b.workedDays * trj + plus + conge;
    });
    return Math.round(t);
  });
  return out;
}

async function li_sync(){
  if(li_busy || !li_actif() || !li_pret()) return;
  li_busy = true;
  try{
    let plan = li_plan(); const faire = plan.filter(o=>o.faire);
    for(const o of faire){
      const ref = pt_entriesCol.doc('avk_' + o.a.id);
      if(o.faire === 'effacer'){ if(o.main) await sup_del(ref); }
      else if(o.main){ const { id:_i, ...rest } = o.main; await ref.set({ ...rest, code:o.code, date:o.a.date, amount:o.reste, modifieLe:new Date().toISOString() }); }
      else await ref.set(li_ligne(o, o.reste, o.a.date, 'Avance caisse'));
    }
    if(faire.length) plan = li_plan();   // relu après écriture : la caisse reçoit le montant vraiment compté
    li_list = plan.filter(o=>['cloturee', 'double', 'code'].includes(o.etat));
    const auj = todayISO(), lim = pt_addDays(auj, -LI_JOURS), dep = li_docs.caisse.depuis, du = dep > lim ? dep : lim, av = li_docs.gestion || {}, jours = {};
    Object.keys(av.jours || {}).forEach(j=>{ if(j < du && j >= dep) jours[j] = av.jours[j]; });   // plus ancien que 120 jours : gardé tel quel
    Object.assign(jours, li_jours(du, auj));
    const avances = {}; plan.slice().sort((x, y)=>x.a.id < y.a.id ? -1 : 1).forEach(o=>{ avances[o.a.id] = { etat:o.etat, montant:o.compte }; });
    const anomalies = pt_compute().anomalies.filter(a=>!pt_anomIgnored(a) && pt_day(a.dt) >= du && pt_day(a.dt) < auj).length;
    const tri = (o)=>JSON.stringify(Object.keys(o || {}).sort().map(k=>[k, typeof o[k] === 'object' ? [o[k].etat, o[k].montant] : o[k]]));
    if(tri(jours) !== tri(av.jours) || tri(avances) !== tri(av.avances) || anomalies !== (av.anomalies || 0)) await li_col.doc('gestion').set({ jours, avances, anomalies, maj:new Date().toISOString() });
    if(activeModule === 'pointage') pt_scheduleRender();
  } finally { li_busy = false; }
}

/* ---------- à régler : le choix reste au gérant ---------- */
function li_box(){
  if(!pt_isAdmin() || !li_actif() || !li_pret()) return '';
  const l = li_plan().filter(o=>['cloturee', 'double', 'code'].includes(o.etat)); if(!l.length) return '';
  return `<div class="ticket" style="border-color:var(--amber)"><div class="section-label">Avances de la caisse à régler</div>${l.map(o=>{
    const id = pt_e(o.a.id), nom = o.etat === 'code' ? 'Code ' + o.code : pt_label(o.code);
    const quoi = o.etat === 'code' ? 'Ce code pointeuse n’existe pas ici : corrige-le dans la fiche de l’employé, dans la caisse.'
      : o.etat === 'double' ? 'La même avance (même jour, même montant) est déjà notée ici.'
      : 'Semaine déjà clôturée. ' + (o.ecart > 0 ? 'Il manque ' + pt_fmtMoney(o.ecart) + ' à déduire.' : 'Il y a ' + pt_fmtMoney(-o.ecart) + ' déduits en trop.');
    return `<div class="pt-an"><div><b>${pt_e(nom)}</b> · ${fmtDateShort(o.a.date)} · ${pt_fmtMoney(o.a.montant)}${o.a.annulee ? ' (annulée)' : ''}<div class="pt-an-reason">${pt_e(quoi)}</div>${o.etat === 'code' ? '' : `<div class="actions-row"><button class="btn small" onclick="li_compter('${id}')">${o.etat === 'double' ? 'Ajouter quand même' : 'Corriger sur la semaine en cours'}</button><button class="btn ghost small" onclick="li_ignorer('${id}')">${o.etat === 'double' ? 'C’est la même, ne pas ajouter' : 'Ne rien changer'}</button></div>`}</div></div>`; }).join('')}</div>`;
}
async function li_compter(id){
  const o = li_plan().find(x=>x.a.id === id); if(!o || !['cloturee', 'double'].includes(o.etat)) return;
  const auj = todayISO();
  if(o.etat === 'cloturee' && pt_guardDay(auj, 'Cette correction', o.code)) return;
  if(o.etat === 'cloturee' && !confirm((o.ecart > 0 ? 'Déduire ' + pt_fmtMoney(o.ecart) : 'Rendre ' + pt_fmtMoney(-o.ecart)) + ' à ' + pt_name(o.code) + ' sur la semaine en cours ?\nLa semaine clôturée ne change pas.')) return;
  // numéro fixe (avance + montant voulu) : deux appuis ne comptent qu'une fois
  const ref = pt_entriesCol.doc(o.etat === 'double' ? 'avk_' + id : 'avk_' + id + '_c' + pt_entries.filter(e=>e.lienId === id).length);
  try{ await ref.set(li_ligne(o, o.ecart, o.etat === 'double' ? o.a.date : auj, o.etat === 'double' ? 'Avance caisse' : 'Correction avance caisse du ' + fmtDateShort(o.a.date))); pt_toast('Enregistré.'); }
  catch(e){ alert('Erreur : ' + (e.message || e)); }
}
/* ---------- corriger ou annuler une avance venue de la caisse (seul endroit où cela se fait) ---------- */
async function li_modifier(idLigne){
  const e = pt_entries.find(x=>x.id === idLigne); if(!e || !e.lienId || pt_guardDay(e.date, 'Cette correction', e.code)) return;
  const v = prompt('Bon montant de l’avance (DA) :', String(e.amount || '')); if(v === null) return;
  const n = li_r2(pt_num(v)); if(!(n > 0)) return alert('Écris un montant plus grand que 0. Pour annuler l’avance, utilise « Annuler ».');
  if(n === li_r2(e.amount)) return;
  try{ await pt_entriesCol.doc(e.id).set({ amount:n, avantCorrection:e.avantCorrection || e.amount, modifieLe:new Date().toISOString(), modifiePar:currentUser }, { merge:true }); pt_toast('Avance corrigée. La caisse sera prévenue.'); }catch(x){ alert('Erreur : ' + (x.message || x)); }
}
async function li_annuler(idLigne){
  const e = pt_entries.find(x=>x.id === idLigne); if(!e || !e.lienId || pt_guardDay(e.date, 'Cette annulation', e.code)) return;
  if(!confirm('Annuler cette avance de ' + pt_fmtMoney(e.amount) + ' ?\nElle ne sera plus déduite de la paie, et la caisse sera prévenue.')) return;
  try{ await li_col.doc('decisions').set({ k:{ [e.lienId]:{ montant:0, corrige:true, par:currentUser, le:new Date().toISOString() } } }, { merge:true }); await sup_del(pt_entriesCol.doc(e.id)); pt_toast('Avance annulée. La caisse sera prévenue.'); }catch(x){ alert('Erreur : ' + (x.message || x)); }
}
async function li_ignorer(id){
  const o = li_plan().find(x=>x.a.id === id); if(!o) return;
  try{ await li_col.doc('decisions').set({ k:{ [id]:{ montant:o.veut, par:currentUser, le:new Date().toISOString() } } }, { merge:true }); }catch(e){ alert('Erreur : ' + (e.message || e)); }
}

/* ---------- Pointage › Réglages : code de liaison (administrateur) ---------- */
function li_carte(){
  if(!pt_isAdmin()) return '';
  const c = (li_docs || {}).caisse, g = (li_docs || {}).gestion;
  return `<div class="ticket"><div class="section-label">Liaison avec la caisse</div><div class="pt-muted" style="margin-bottom:8px;">${c ? (c.actif ? '✅ Activée depuis le ' + fmtDateShort(c.depuis) + (g && g.maj ? ' · dernier envoi ' + pt_fmtDT(new Date(g.maj)) : '') : '⏸ Désactivée dans la caisse') : 'Pas encore reliée.'}<br>La caisse envoie les avances (code pointeuse, jour, montant). L’app lui envoie le total des salaires de chaque jour, sans aucun nom. Le bouton activer / désactiver est dans la caisse : Réglages › App de gestion.</div>
    <div class="actions-row" style="margin-top:0;"><button class="btn small b-neutral" onclick="li_code(this)">${c ? 'Créer un nouveau code (l’ancien s’arrête)' : 'Créer le code de liaison'}</button></div></div>`;
}
async function li_code(btn){
  if(!pt_isAdmin() || !confirm('Créer un code de liaison pour la caisse ?\nUn ancien code ne marchera plus.')) return;
  btn.disabled = true;
  try{
    const abc = 'abcdefghjkmnpqrstuvwxyz23456789', tir = (n)=>Array.from(crypto.getRandomValues(new Uint32Array(n)), x=>abc[x % abc.length]).join('');
    const nom = tir(8), mdp = tir(24), sec = au_secondaryAuth(), cred = await sec.createUserWithEmailAndPassword('caisse-lien.' + nom + '@' + AU_MAIL_DOMAIN, mdp), uid = cred.user.uid;
    try{ await sec.signOut(); }catch(e){}
    const anciens = await rolesCol.where('lienCaisse', '==', true).get(), b = db.batch();
    anciens.forEach(d=>b.delete(d.ref)); b.set(rolesCol.doc(uid), { lienCaisse:true, creeLe:au_nowISO(), creePar:currentUser });
    await b.commit();
    prompt('Code de liaison : copie-le, puis colle-le dans la caisse du restaurant (Réglages › App de gestion).\nIl ne sera plus affiché. Ne le donne à personne.', nom + '-' + mdp);
  }catch(e){ console.error(e); alert('Échec : ' + (typeof au_errMsg === 'function' ? au_errMsg(e) : e.message)); }
  finally{ btn.disabled = false; }
}
