/* Allo Sushi Gestion — rubrique Ma fiche de paie (repris tel quel de index.html) */
/* ==================== MODULE « MA FICHE DE PAIE » — vue personnelle d’un employé (lecture seule) ==================== */
/* Semaine affichée : du samedi au vendredi, remplacée par la suivante le dimanche (le samedi on voit encore la semaine qui vient de finir).
   Chiffres = ceux de la vue Pointage pour la même période. Sous chaque rubrique : date de la dernière modification. */
function pa_weekRange(){
  // La semaine de paie va du samedi au vendredi, mais la fiche ne bascule que le dimanche : on se repère sur la veille.
  const ref = pt_addDays(todayISO(), -1), d = new Date(ref + 'T12:00:00'), off = (d.getDay() + 1) % 7; // samedi = 0
  const from = pt_addDays(ref, -off);
  return { from, to:pt_addDays(from, 6) };
}
function pa_stamp(e){ // { t, time } à partir d’une saisie : heure d’enregistrement si connue, sinon la date saisie
  if(!e) return null;
  const iso = e.creeLe || e.savedAt || e.validatedAt;
  if(iso){ const t = Date.parse(iso); if(!isNaN(t)) return { t, time:true }; }
  if(e.date){ const t = Date.parse(e.date + 'T00:00:00'); if(!isNaN(t)) return { t, time:false }; }
  return null;
}
function pa_max(list){ let b = null; list.forEach(x=>{ if(x && (!b || x.t > b.t)) b = x; }); return b; }
function pa_fmt(st){
  if(!st) return '—';
  const d = new Date(st.t), ds = d.toLocaleDateString('fr-FR', { day:'numeric', month:'short' });
  return st.time ? ds + ' ' + pt_hhmm(d) : ds;
}
function pa_data(code){
  const wk = pa_weekRange();
  return pt_withFilter(wk.from, wk.to, ()=>{
    const all = pt_compute().sessions.filter(s=>s.code === code);
    const sessions = all.filter(s=>pt_inRange(pt_day(s.date)));
    const q = pt_displayPayroll(code, sessions);
    const ent = (kinds)=>pt_entries.filter(e=>kinds.includes(e.kind) && String(e.code) === String(code) && pt_inRange(e.date)).map(pa_stamp);
    const manual = ent(['manual']);
    const pointage = pa_max([ ...sessions.map(s=>({ t:s.end.getTime(), time:true })), ...manual,
      ...(pt_isAuto(code) ? pt_autoDays(code).slice(-1).map(d=>({ t:Date.parse(d + 'T00:00:00'), time:false })) : []) ]);
    const primes = pa_max(ent(['prime'])), avances = pa_max(ent(['avance']));
    const prets = pa_max(pt_repaysOf(code).filter(r=>r.mode !== 'direct' && r.date && pt_inRange(r.date)).map(pa_stamp));
    const autres = pa_max(ent(['off', 'absent']));
    const cg = pt_conge(code);
    const stCongeVerse = pa_max(pt_congePaidList(code).map(pa_stamp));
    const sinceConge = pa_max(all.filter(s=>pt_day(s.date) >= PT_CONGE_START).map(s=>({ t:s.end.getTime(), time:true })));
    const stOpen = pa_stamp(pt_entries.find(e=>e.kind === 'congeopen' && e.code === code));
    const sous = pa_max([pointage, primes]);
    const valid = pa_stamp(pt_validationFor(code, wk.from, wk.to));
    return { wk, q, cg, d:{
      transport:pointage, primes, avances, prets, congeVerse:stCongeVerse,
      reste:pa_max([stCongeVerse, sinceConge, stOpen]),
      sous, net:pa_max([pointage, primes, avances, prets, autres, valid])
    } };
  });
}
function pa_logVue(code, weekKey){
  if(!session || session.isAdmin) return;
  const k = 'pa-vue-' + code + '-' + weekKey, now = Date.now();
  try{ if(now - Number(localStorage.getItem(k) || 0) < 600000) return; localStorage.setItem(k, String(now)); }catch(e){}
  const inc = firebase.firestore.FieldValue.increment(1), iso = new Date(now).toISOString();
  db.collection('paie_vues').doc(String(code)).set({ code, user:currentUser, last:iso, n:inc, v:{ [weekKey]:{ last:iso, n:inc } } }, { merge:true }).catch(e=>console.error(e));
}
function pa_vueLine(code){
  const o = pa_vues[String(code)], wk = pt_filter && pt_filter.from;
  const f = (iso)=>{ const d = new Date(iso); return d.toLocaleDateString('fr-FR', { weekday:'short', day:'numeric', month:'short' }) + ' ' + pt_hhmm(d); };
  const st = 'display:block;font-size:11px;font-weight:400;color:var(--muted,#8a8a8a);margin-top:2px;';
  if(!o || !o.last) return `<span style="${st}">👁 jamais consultée</span>`;
  const w = o.v && wk && o.v[wk];
  if(w && w.last) return `<span style="${st}">👁 vue ${w.n}× · dernière : ${f(w.last)}</span>`;
  return `<span style="${st}">👁 pas vue cette semaine · dernière : ${f(o.last)}</span>`;
}
/* Fiche de paie employé : l'administratrice PUBLIE les fiches (bouton « Mettre à jour les fiches de paie » dans le Pointage).
   Chaque employé lit seulement sa fiche publiée (1 document : paie_fiches/<code>), gardée dans son téléphone jusqu'à la prochaine mise à jour.
   Les comptes administrateur et ceux qui ont le droit Pointage gardent le calcul en direct. */
let pa_fiche = null, pa_loading = false, pa_fetchedAt = 0, pa_err = '';
function pa_live(){ return !!(session && (session.isAdmin || (session.permissions && session.permissions.pointage))); }
function pa_cacheKey(){ return 'pa-fiche-' + (session ? session.username : ''); }
function pa_fetch(force){
  if(pa_live() || !session || session.empCode === null || session.empCode === undefined) return;
  if(!pa_fiche){ try{ const raw = localStorage.getItem(pa_cacheKey()), c = raw ? JSON.parse(raw) : null; if(c && String(c.code) === String(session.empCode)) pa_fiche = c; }catch(e){} }
  if(pa_loading) return;
  if(!force && pa_fetchedAt && Date.now() - pa_fetchedAt < 1800000) return;   // une lecture d'un seul document, au plus toutes les 30 min
  pa_loading = true;
  db.collection('paie_fiches').doc(String(session.empCode)).get().then(s=>{
    pa_fetchedAt = Date.now(); pa_err = '';
    if(s.exists){ pa_fiche = s.data() || null; try{ localStorage.setItem(pa_cacheKey(), JSON.stringify(pa_fiche)); }catch(e){} }
  }).catch(e=>{ console.warn(e); pa_err = (e && e.message) || 'Lecture impossible'; }).then(()=>{ pa_loading = false; pa_render(); });
}
function pa_snapOf(code){   // les chiffres de la fiche d'un employé, tels que l'administratrice les voit
  const r = pa_data(code), q = r.q, n = (x)=>{ x = Number(x); return isFinite(x) ? x : 0; };
  const lb = pt_loanBalance(code), resteDu = (lb.lent > 0.004 || Math.abs(lb.due) > 0.004) ? 'Reste dû : ' + (lb.due < -0.004 ? pt_money2(lb.due) : pt_fmtMoney(Math.max(0, lb.due))) : '';
  const d = {}; Object.keys(r.d).forEach(k=>{ const x = r.d[k]; d[k] = x ? { t:Number(x.t) || 0, time:!!x.time } : null; });
  return { code, wk:{ from:r.wk.from, to:r.wk.to }, who:pt_label(code), tr:!!pt_transport(code).enabled, resteDu,
    q:{ transportTotal:n(q.transportTotal), bonusesTotal:n(q.bonusesTotal), advancesTotal:n(q.advancesTotal), loanTotal:n(q.loanTotal), subTotal:n(q.subTotal), net:n(q.net), reportOut:n(q.reportOut) },
    cg:{ taken:n(r.cg && r.cg.taken), left:n(r.cg && r.cg.left) }, d };
}
function pa_html(F){
  const q = F.q, d = F.d || {}, cg = F.cg || {};
  const card = (cls, l, n, st, extra)=>`<div class="pt-card ${cls}"><div class="l">${l}</div><div class="n">${n}</div><div class="pa-dt">🕒 ${pa_fmt(st)}</div>${extra ? `<div class="pa-dt" style="font-weight:600;">${extra}</div>` : ''}</div>`;
  const dl = (iso)=>new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { weekday:'long', day:'numeric', month:'short' });
  const yr = F.wk.to.slice(0, 4);
  const rep = q.reportOut < -0.004 ? `<br><span style="font-weight:400;font-size:11px;color:var(--rust);">report −${pt_fmtMoney(-q.reportOut)}</span>` : q.reportOut > 0.004 ? `<br><span style="font-weight:400;font-size:11px;color:var(--moss);">reste dû +${pt_fmtMoney(q.reportOut)}</span>` : '';
  let pub = '';
  if(F.at){
    const t = new Date(F.at), old = F.wk.from !== pa_weekRange().from;
    pub = `<div class="pt-muted" style="margin-top:10px;">Fiche mise à jour le ${t.toLocaleDateString('fr-FR', { day:'numeric', month:'long' })} à ${pt_hhmm(t)}.${old ? ' <span style="color:var(--rust);">Une nouvelle semaine a commencé : elle apparaîtra à la prochaine mise à jour.</span>' : ''}</div>`;
  }
  return `<div class="ticket">
    <div class="section-label">Ma fiche de paie</div>
    <div class="pa-who">${pt_e(F.who)}</div>
    <div class="pa-week">Semaine du ${dl(F.wk.from)} au ${dl(F.wk.to)} ${yr}</div>
    <div class="pt-cards">${F.tr ? card('c-transport','Transport',pt_fmtMoney(q.transportTotal),d.transport) : ''}${card('c-bonus','Primes &amp; bonus',pt_fmtMoney(q.bonusesTotal),d.primes)}${card('c-adv','Avances',pt_fmtMoney(q.advancesTotal),d.avances)}${card('c-loan','Prêt',pt_fmtMoney(q.loanTotal),d.prets,F.resteDu)}${card('c-bonus','Congé versé',pt_fmtMoney(cg.taken),d.congeVerse)}${card('c-transport','Reste à verser',pt_money2(cg.left),d.reste)}</div>
    <div class="grid grid-2"><div class="result-box prelim"><div class="label">Sous-total<br><span style="font-weight:400;font-size:11px;">base + transport + primes</span><div class="pa-dt">🕒 ${pa_fmt(d.sous)}</div></div><div class="value">${pt_fmtMoney(q.subTotal)}</div></div><div class="result-box final"><div class="label">Net à payer${rep}<div class="pa-dt">🕒 ${pa_fmt(d.net)}</div></div><div class="value">${pt_fmtMoney(q.net)}</div></div></div>
    <div class="pt-muted" style="margin-top:10px;">🕒 = date de la dernière modification de la rubrique.</div>${pub}
  </div>`;
}
function pa_render(){
  if(activeModule !== 'paie') return;
  const body = document.getElementById('pa-body'); if(!body) return;
  if(!session || session.empCode === null || session.empCode === undefined){
    body.innerHTML = `<div class="ticket"><div class="empty-state">Ton compte n’est pas encore relié à un employé. Demande à l’administrateur de le relier dans « Utilisateurs ».</div></div>`; return;
  }
  const code = session.empCode;
  if(pa_live()){
    if(pt_error){ body.innerHTML = `<div class="alert-banner"><b>Erreur de chargement</b>${pt_e(pt_error)}</div>`; return; }
    if(!Object.keys(pt_ready).every(k=>pt_ready[k])){ body.innerHTML = '<div class="empty-state">Chargement…</div>'; return; }
    const F = pa_snapOf(code); body.innerHTML = pa_html(F); pa_logVue(code, F.wk.from); return;
  }
  if(!pa_fiche){
    body.innerHTML = pa_loading ? '<div class="empty-state">Chargement…</div>' : pa_err ? `<div class="alert-banner"><b>Erreur de chargement</b>${pt_e(pa_err)}</div>` : `<div class="ticket"><div class="empty-state">Ta fiche n’a pas encore été publiée par l’administrateur.</div></div>`;
    return;
  }
  body.innerHTML = pa_html(pa_fiche); pa_logVue(code, pa_fiche.wk.from);
}
setInterval(()=>{ if(activeModule === 'paie'){ pa_fetch(); pa_render(); } }, 300000); // rappel d’une lecture au plus toutes les 30 min ; bascule d’écran si la semaine change

/* ---- Administratrice : publier les fiches de paie ---- */
let pa_pub = { at:'', by:'', n:0, wk:'', busy:false };
function pa_pubLoad(){ db.collection('paie_fiches').doc('_meta').get().then(s=>{ if(s.exists){ const d = s.data() || {}; pa_pub.at = d.at || ''; pa_pub.by = d.by || ''; pa_pub.n = d.n || 0; pa_pub.wk = d.wk || ''; } pt_scheduleRender(); }).catch(e=>console.warn(e)); }
async function pa_publishAll(){
  if(!(session && session.isAdmin) || pa_pub.busy) return;
  if(!Object.keys(pt_ready).every(k=>pt_ready[k])){ alert('Le Pointage est encore en chargement. Réessaie dans quelques secondes.'); return; }
  pa_pub.busy = true; pt_scheduleRender();
  try{
    const now = new Date().toISOString(), docs = [];
    for(const c of pt_activeCodes()){ try{ docs.push(pa_snapOf(c)); }catch(e){ console.warn('Fiche ' + c, e); } await new Promise(r=>setTimeout(r, 0)); }
    const col = db.collection('paie_fiches'), wk = pa_weekRange().from;
    for(let i = 0; i < docs.length; i += 400){ const b = db.batch(); docs.slice(i, i + 400).forEach(F=>b.set(col.doc(String(F.code)), { ...F, at:now, by:currentUser || '' })); await b.commit(); }
    await col.doc('_meta').set({ at:now, by:currentUser || '', n:docs.length, wk });
    pa_pub.at = now; pa_pub.by = currentUser || ''; pa_pub.n = docs.length; pa_pub.wk = wk;
  }catch(e){ console.error(e); alert('Erreur pendant la mise à jour des fiches : ' + (e.message || e)); }
  finally{ pa_pub.busy = false; pt_scheduleRender(); }
}
function pa_pubBox(){
  const P = pa_pub, t = P.at ? new Date(P.at) : null;
  let when = 'Jamais publiées : les employés ne voient encore aucune fiche.', warn = '';
  if(t){
    const days = Math.floor((Date.now() - t.getTime()) / 86400000);
    when = `Dernière mise à jour : <b>${days <= 0 ? 'aujourd’hui' : days === 1 ? 'hier' : 'il y a ' + days + ' jours'}</b> (${t.toLocaleDateString('fr-FR', { day:'numeric', month:'long' })} à ${pt_hhmm(t)}${P.by ? ', par ' + pt_e(P.by) : ''}) · ${P.n} fiche(s)`;
    if(P.wk && P.wk !== pa_weekRange().from) warn = '<div style="font-size:12.5px;color:var(--rust);margin-top:6px;">⚠️ Une nouvelle semaine a commencé depuis la dernière mise à jour : pense à mettre à jour.</div>';
  }
  return `<div class="ticket"><div class="section-label">Fiches de paie des employés</div>
    <div style="font-size:12.5px;line-height:1.5;">${when}</div>${warn}
    <div style="margin-top:8px;"><button class="btn small" onclick="pa_publishAll()" ${P.busy ? 'disabled' : ''}>${P.busy ? '⏳ Mise à jour…' : '🔄 Mettre à jour les fiches de paie'}</button></div>
    <div class="pt-muted" style="margin-top:6px;">Chaque employé voit la dernière fiche publiée, gardée dans son téléphone, jusqu’à ton prochain clic.</div></div>`;
}

