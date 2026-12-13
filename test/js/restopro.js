/* Allo Sushi Gestion — rubrique CA Resto Pro (repris tel quel de index.html) */
/* ==================== MODULE CA RESTO PRO — chiffre d'affaires synchronisé depuis le PC du restaurant ====================
   Source : collection Firestore « restopro_jours » (un document par jour, id = AAAA-MM-JJ) alimentée par sync_restopro.ps1.
   Règles : CA = somme des tickets FERMÉS (BLOCAGE = 'F'), montant APRÈS remises (champ TTC de Resto Pro).
            Tickets non fermés = tous les autres, comptés à part. Remises listées avec leur numéro de ticket. */
const rp_col = db.collection('restopro_jours');
const rp_metaRef = db.collection('restopro_meta').doc('synchro');
const rp_demandeRef = db.collection('restopro_meta').doc('demande');
let rp_from = '', rp_to = '', rp_preset = 'today';
let rp_days = [], rp_meta = null, rp_err = '', rp_loading = false, rp_tok = 0, rp_timer = null, rp_ready = false;
const RP_LIGNES_DEPUIS = '2026-10-31'; // le détail des tickets n'est enregistré qu'à partir de cette date (même valeur que dans sync_restopro.ps1)
let rp_openTk = null, rp_allMax = 40;
let rp_prodQ = '', rp_prodMax = 15, rp_prod = null;   // ventes par plat : recherche, nombre affiché, résultat calculé
let rp_lastReq = 0, rp_pending = false, rp_noReply = false, rp_reqAt = 0, rp_unsub = null, rp_lastSynced = '', rp_metaSeen = false;

const RP_PRESETS = [
  { k:'today',     l:"Aujourd'hui" },
  { k:'yesterday', l:'Hier' },
  { k:'7d',        l:'7 derniers jours' },
  { k:'month',     l:'Ce mois' },
  { k:'lastmonth', l:'Mois dernier' }
];

function rp_pad(n){ return String(n).padStart(2,'0'); }
function rp_iso(d){ return d.getFullYear()+'-'+rp_pad(d.getMonth()+1)+'-'+rp_pad(d.getDate()); }
function rp_fmtDate(iso){ const p=String(iso||'').split('-'); return p.length===3 ? p[2]+'/'+p[1]+'/'+p[0] : String(iso||''); }
function rp_money(n){ return Number(n||0).toLocaleString('fr-FR',{maximumFractionDigits:2}) + ' DA'; }

function rp_range(k){
  const now = new Date(), t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if(k==='yesterday'){ const y=new Date(t); y.setDate(y.getDate()-1); return [rp_iso(y), rp_iso(y)]; }
  if(k==='7d'){ const s=new Date(t); s.setDate(s.getDate()-6); return [rp_iso(s), rp_iso(t)]; }
  if(k==='month'){ return [rp_iso(new Date(t.getFullYear(), t.getMonth(), 1)), rp_iso(t)]; }
  if(k==='lastmonth'){ return [rp_iso(new Date(t.getFullYear(), t.getMonth()-1, 1)), rp_iso(new Date(t.getFullYear(), t.getMonth(), 0))]; }
  return [rp_iso(t), rp_iso(t)];
}

function rp_renderPresets(){
  const el = document.getElementById('rp-presets');
  if(!el) return;
  el.innerHTML = RP_PRESETS.map(p =>
    `<button type="button" class="filter-chip ${rp_preset===p.k?'active':''}" onclick="rp_setPreset('${p.k}')">${esc(p.l)}</button>`
  ).join('');
}

function rp_setPreset(k){
  const r = rp_range(k);
  rp_from = r[0]; rp_to = r[1]; rp_preset = k;
  document.getElementById('rp-from').value = rp_from;
  document.getElementById('rp-to').value = rp_to;
  rp_renderPresets();
  rp_load();
}

function rp_dateInput(){
  let f = document.getElementById('rp-from').value, t = document.getElementById('rp-to').value;
  if(!f && !t) return;
  if(!f) f = t;
  if(!t) t = f;
  if(f > t){ const x = f; f = t; t = x; }
  rp_from = f; rp_to = t; rp_preset = '';
  document.getElementById('rp-from').value = f;
  document.getElementById('rp-to').value = t;
  rp_renderPresets();
  rp_load();
}

/* Demande au PC du restaurant de synchroniser maintenant (le PC surveille ce document environ toutes les 45 s).
   Appelée à l'ouverture de l'application, à l'ouverture de l'onglet et au clic sur « Actualiser ». */
function rp_requestSync(force){
  /* Le PC envoie tout seul toutes les minutes (10h-23h59) : plus de demande automatique à l'ouverture, seulement sur clic « Actualiser ». */
  if(!force) return;
  const now = Date.now();
  rp_lastReq = now; rp_reqAt = now; rp_pending = true; rp_noReply = false;
  rp_demandeRef.set({ at: new Date().toISOString(), by: (typeof currentUser !== 'undefined' && currentUser) ? currentUser : '' })
    .catch(e=>{ rp_pending = false; console.warn('Demande de synchro Resto Pro impossible :', e); if(document.getElementById('rp-sync')) rp_render(); });
  if(document.getElementById('rp-sync')) rp_render();
  /* Sans réponse du PC au bout de 3 minutes : on le signale (PC éteint, sans internet, ou écoute arrêtée). */
  const mine = now;
  setTimeout(()=>{ if(rp_pending && rp_reqAt === mine){ rp_pending = false; rp_noReply = true; if(document.getElementById('rp-sync')) rp_render(); } }, 180000);
}

/* Écoute le « signal de vie » du PC : met à jour le message « dernière synchro » et retire l'attente. Les chiffres, eux, arrivent en direct (écoute de la période). */
function rp_watchMeta(){
  if(rp_unsub) return;
  rp_unsub = rp_metaRef.onSnapshot(snap=>{
    const m = snap.exists ? snap.data() : null;
    const synced = (m && m.syncedAt) ? m.syncedAt : '';
    const changed = synced && synced !== rp_lastSynced && rp_metaSeen;
    rp_lastSynced = synced; rp_metaSeen = true; rp_meta = m;
    if(changed){ rp_pending = false; rp_noReply = false; }
    if(document.getElementById('rp-sync')) rp_render();
  }, e=>console.warn('Écoute synchro Resto Pro :', e));
}

function rp_refreshClick(){ rp_requestSync(true); }

function rp_start(){
  rp_watchMeta();
  if(!rp_ready){ rp_ready = true; rp_setPreset('today'); }
  else if(!rp_unsubDays) rp_load(true);
  rp_requestSync();
  /* Simple mise à jour de l'affichage « dernière synchro : il y a X min » : aucune lecture Firestore. */
  if(!rp_timer) rp_timer = setInterval(()=>{ if(activeModule === 'restopro') rp_render(); }, 60000);
}

/* Écoute EN DIRECT de la période choisie : Firestore lit chaque jour une seule fois à l'ouverture,
   puis ne relit que les jours qui changent réellement (au lieu de tout recharger à intervalle régulier). */
let rp_unsubDays = null;
function rp_load(silent){
  if(!rp_from || !rp_to) return;
  if(rp_unsubDays){ try{ rp_unsubDays(); }catch(e){} rp_unsubDays = null; }
  const tok = ++rp_tok;
  if(!silent){ rp_openTk = null; rp_loading = true; rp_render(); }
  const FP = firebase.firestore.FieldPath.documentId();
  rp_unsubDays = rp_col.where(FP, '>=', rp_from).where(FP, '<=', rp_to).onSnapshot(snap=>{
    if(tok !== rp_tok) return;
    rp_days = snap.docs.map(d => Object.assign({ id:d.id }, d.data())).sort((a,b)=> a.id < b.id ? -1 : 1);
    rp_err = ''; rp_loading = false;
    rp_render();
  }, e=>{
    if(tok !== rp_tok) return;
    rp_err = (e && e.message) ? e.message : String(e);
    rp_loading = false;
    rp_render();
  });
}

function rp_compute(){
  const perDay = [], open = [], rem = [], all = [];
  let cNb=0, cCa=0, oNb=0, oCa=0, rSum=0, rAll=0;
  rp_days.forEach(day=>{
    let a=0, b=0, c=0, d=0, r=0;
    (day.tickets || []).forEach(t=>{
      const ttc = Number(t.ttc)||0, rm = Number(t.rem)||0;
      const closed = String(t.blo||'').toUpperCase() === 'F';
      const row = Object.assign({ date:day.id, dayLignes:!!day.lignes }, t);
      all.push(row);
      if(closed){ a++; b += ttc; r += rm; }
      else { c++; d += ttc; open.push(row); }
      if(rm > 0){ rem.push(row); rAll += rm; }
    });
    perDay.push({ date:day.id, cNb:a, cCa:b, oNb:c, oCa:d, rSum:r });
    cNb+=a; cCa+=b; oNb+=c; oCa+=d; rSum+=r;
  });
  const recent = (x,y)=> (y.date+' '+(y.h||'')).localeCompare(x.date+' '+(x.h||''));
  open.sort(recent); rem.sort(recent); all.sort(recent);
  return { perDay, open, rem, all, cNb, cCa, oNb, oCa, rSum, rAll, avg: cNb ? cCa/cNb : 0, prod: rp_products() };
}

/* ---- Ventes par plat : cumul des quantités vendues sur la période (tickets fermés ET non fermés) ---- */
function rp_normName(n){ return String(n || '').replace(/\s+/g, ' ').trim().toLowerCase(); }
function rp_products(){
  const map = {}; let daysNoDetail = 0, daysDetail = 0;
  rp_days.forEach(day=>{
    if(!day.lignes) { if((day.tickets || []).length) daysNoDetail++; } else daysDetail++;
    (day.tickets || []).forEach(t=>{
      const closed = String(t.blo || '').toUpperCase() === 'F';
      (Array.isArray(t.l) ? t.l : []).forEach(l=>{
        if(l.p && String(l.p) !== String(l.i)) return;            // commentaire attaché à un article, pas un plat
        const k = rp_normName(l.n); if(!k) return;
        const q = Number(l.q) || 0, m = Number(l.m) || 0;
        const o = map[k] || (map[k] = { name:String(l.n).replace(/\s+/g, ' ').trim(), q:0, m:0, qOpen:0, qFree:0 });
        o.q += q; o.m += m;
        if(!closed) o.qOpen += q;
        if(!(m > 0)) o.qFree += q;                                  // inclus dans une formule (prix 0)
      });
    });
  });
  const list = Object.keys(map).map(k=>map[k]).sort((a,b)=> b.q - a.q || a.name.localeCompare(b.name));
  return { list, daysNoDetail, daysDetail };
}
function rp_prodSearch(v){ rp_prodQ = v; rp_prodMax = 15; rp_renderProd(); }
function rp_prodMore(){ rp_prodMax += 25; rp_renderProd(); }
function rp_renderProd(){
  const box = document.getElementById('rp-prod-list'); if(!box || !rp_prod) return;
  const q = rp_normName(rp_prodQ);
  const all = rp_prod.list, list = q ? all.filter(x=>rp_normName(x.name).indexOf(q) >= 0) : all;
  const totQ = list.reduce((s,x)=>s + x.q, 0), totM = list.reduce((s,x)=>s + x.m, 0);
  if(!all.length){
    box.innerHTML = `<div class="stat-label" style="padding:8px 2px;">${rp_prod.daysNoDetail ? 'Le détail des plats n’est enregistré qu’à partir du ' + rp_fmtDate(RP_LIGNES_DEPUIS) + '.' : 'Aucun article sur cette période.'}</div>`;
    return;
  }
  let h = `<div class="stat-label" style="padding:2px 2px 8px;">${q ? '<b>' + list.length + '</b> plat' + (list.length>1?'s':'') + ' trouvé' + (list.length>1?'s':'') + ' · ' : ''}<b>${rp_qty(totQ).replace(' ×','')}</b> article${totQ>1?'s':''} vendu${totQ>1?'s':''} · ${rp_money(totM)}</div>`;
  if(!list.length) h += `<div class="stat-label" style="padding:8px 2px;">Aucun plat ne correspond à « ${esc(rp_prodQ)} ».</div>`;
  list.slice(0, rp_prodMax).forEach(x=>{
    const sub = [x.qOpen > 0 ? 'dont ' + rp_qty(x.qOpen).replace(' ×','') + ' en cours' : '', x.qFree > 0 ? 'dont ' + rp_qty(x.qFree).replace(' ×','') + ' inclus (formule)' : ''].filter(Boolean).join(' · ');
    h += `<div class="rp-pl"><span class="q mono">${rp_qty(x.q)}</span><span class="nm">${esc(x.name)}${sub ? '<small>' + sub + '</small>' : ''}</span><span class="mono">${x.m > 0 ? rp_money(x.m) : '—'}</span></div>`;
  });
  if(list.length > rp_prodMax) h += `<div style="text-align:center;margin:8px 0;"><button class="btn ghost small" onclick="rp_prodMore()">Afficher plus (${list.length - rp_prodMax} restants)</button></div>`;
  box.innerHTML = h;
}

function rp_syncHtml(){
  const m = rp_meta;
  const btn = `<button type="button" class="btn ghost small" onclick="rp_refreshClick()">↻ Actualiser</button>`;
  if(rp_pending){
    return `<div class="row-between" style="margin-top:12px;gap:8px;">
      <span style="font-size:12px;color:var(--forest-light);">⏳ Mise à jour demandée au PC du restaurant… (moins d’une minute)</span>${btn}</div>`;
  }
  let ago = '';
  if(m && m.syncedAt){
    const ts = new Date(m.syncedAt).getTime();
    if(isNaN(ts)){ ago = esc(m.syncedAt); }
    else {
      const mins = Math.max(0, Math.round((Date.now() - ts)/60000));
      ago = mins < 1 ? 'à l’instant' : mins < 60 ? `il y a ${mins} min` : mins < 1440 ? `il y a ${Math.floor(mins/60)} h ${rp_pad(mins%60)}` : `le ${rp_fmtDate(String(m.syncedAt).slice(0,10))}`;
    }
  }
  let txt, col = 'var(--ink-muted)', stale = false;
  if(m && m.syncedAt){ const t0 = new Date(m.syncedAt).getTime(), hr = new Date().getHours(); if(!isNaN(t0) && hr >= 10 && (Date.now() - t0) > 180000) stale = true; }
  if(rp_noReply || stale){
    col = 'var(--rust)';
    txt = (rp_noReply ? '⚠ Le PC du restaurant n’a pas répondu' : '⚠ Le PC du restaurant n’envoie plus ses chiffres') + ' (éteint, sans internet ou programme arrêté ?).' + (ago ? ' Chiffres de la dernière synchro : ' + ago + '.' : '');
  } else if(!ago){
    col = 'var(--amber)'; txt = 'Aucune synchronisation reçue du PC du restaurant pour l’instant.';
  } else {
    txt = 'Dernière synchro : ' + ago;
    if(ago === 'à l’instant' || /^il y a \d+ min$/.test(ago)) col = 'var(--moss)';
  }
  return `<div class="row-between" style="margin-top:12px;gap:8px;"><span style="font-size:12px;color:${col};">${txt}</span>${btn}</div>`;
}

function rp_findTicket(date, n){
  const d = rp_days.find(x=>x.id === date);
  return d ? (d.tickets || []).map(t=>Object.assign({ date:d.id, dayLignes:!!d.lignes }, t)).find(t=>String(t.n) === String(n)) : null;
}
function rp_openTicket(date, n){ rp_openTk = { date:String(date), n:String(n) }; rp_render(); try{ window.scrollTo(0, 0); }catch(e){} }
function rp_closeTicket(){ rp_openTk = null; rp_render(); }
function rp_moreTickets(){ rp_allMax += 40; rp_render(); }
function rp_qty(q){ q = Number(q) || 0; return (Math.abs(q - Math.round(q)) < 0.005 ? String(Math.round(q)) : String(Math.round(q * 100) / 100).replace('.', ',')) + ' ×'; }
function rp_ticketView(t){
  const closed = String(t.blo || '').toUpperCase() === 'F';
  const chip = closed ? '<span class="chip" style="background:var(--moss-bg);color:var(--moss);">fermé</span>' : '<span class="chip" style="background:var(--amber-bg);color:var(--amber);">non fermé</span>';
  const meta = [rp_fmtDate(t.date) + (t.h ? ' · ' + esc(t.h) : ''), rp_ticketLabel(t), t.mode ? 'paiement : ' + esc(t.mode) : ''].filter(Boolean).join(' · ');
  let lines = Array.isArray(t.l) ? t.l.slice() : [];
  let body = '';
  if(!lines.length){
    body = `<div class="stat-label" style="padding:12px 0;border-top:1px dashed var(--line);">${t.date < RP_LIGNES_DEPUIS || !t.dayLignes ? 'Détail non disponible : les lignes des tickets ne sont enregistrées qu’à partir du ' + rp_fmtDate(RP_LIGNES_DEPUIS) + '.' : 'Aucune ligne enregistrée pour ce ticket.'}</div>`;
  } else {
    const ids = new Set(lines.map(l=>String(l.i)));
    const isNote = (l)=>l.p && String(l.p) !== String(l.i);
    const notes = {}; const orphan = [];
    lines.filter(isNote).forEach(l=>{ if(ids.has(String(l.p))) (notes[l.p] = notes[l.p] || []).push(l); else orphan.push(l); });
    const main = lines.filter(l=>!isNote(l)).concat(orphan);
    body = main.map(l=>{
      const free = !(Number(l.m) > 0);
      const nt = (notes[l.i] || []).map(x=>`<span class="note">📝 ${esc(x.n)}</span>`).join('');
      return `<div class="ln"><span class="q mono">${rp_qty(l.q)}</span><span class="nm">${esc(l.n)}${free ? '<span class="pu">inclus</span>' : (Number(l.q) !== 1 ? `<span class="pu">${rp_money(l.pu)} l’unité</span>` : '')}</span><span class="mono">${free ? '—' : rp_money(l.m)}</span><span class="env${l.e ? '' : ' none'}">🍳 Envoyé en cuisine : ${l.e ? esc(l.e) : '—'}</span>${nt}</div>`;
    }).join('');
  }
  return `<button class="rp-back" onclick="rp_closeTicket()">‹ Retour aux tickets</button>
    <div class="rp-rc"><h3>Ticket ${esc(t.n)} ${chip}</h3><div class="meta">${meta}</div>${body}
      <div class="sm"><span>Total avant remise</span><span class="mono">${rp_money(t.brut != null ? t.brut : t.ttc)}</span></div>
      <div class="sm"><span>Remise</span><span class="mono" style="color:${Number(t.rem) > 0 ? 'var(--rust)' : 'inherit'};">${Number(t.rem) > 0 ? '− ' : ''}${rp_money(t.rem)}</span></div>
      <div class="tot"><span>Total à payer</span><span class="mono">${rp_money(t.ttc)}</span></div></div>`;
}
function rp_ticketRow(t, extraHtml, right){
  return `<div class="movement-row rp-tk" onclick="rp_openTicket('${esc(t.date)}','${esc(t.n)}')"><div><div style="font-weight:600;">Ticket ${esc(t.n)} ${extraHtml}</div>
    <div class="sub">${rp_fmtDate(t.date)} ${esc(t.h||'')}${rp_ticketLabel(t) ? ' · ' + rp_ticketLabel(t) : ''}</div></div>
    <div style="display:flex;align-items:center;">${right}<span class="chev">›</span></div></div>`;
}
function rp_ticketLabel(t){
  const bits = [];
  if(t.srv) bits.push(esc(t.srv));
  if(t.tab) bits.push('table ' + esc(t.tab));
  if(String(t.emp||'') === '1') bits.push('à emporter');
  return bits.join(' · ');
}

function rp_render(){
  const syncEl = document.getElementById('rp-sync');
  if(syncEl) syncEl.innerHTML = rp_syncHtml();
  const body = document.getElementById('rp-body');
  if(!body) return;

  if(rp_loading && !rp_days.length){ body.innerHTML = '<div class="empty-state">Chargement…</div>'; return; }
  if(rp_err){
    body.innerHTML = `<div class="ticket" style="border-color:var(--rust);">
      <div style="font-weight:600;">Impossible de charger les données.</div>
      <div class="stat-label" style="margin-top:6px;">${esc(rp_err)}</div></div>`;
    return;
  }
  if(!rp_days.length){
    body.innerHTML = `<div class="empty-state"><div style="font-size:30px;">📭</div>
      <div style="margin-top:8px;font-weight:600;">Aucune donnée pour cette période</div>
      <div class="stat-label" style="margin-top:6px;">Aucun ticket ce jour-là, ou la synchronisation n’a pas encore envoyé cette période.</div></div>`;
    return;
  }

  if(rp_openTk){
    const tk = rp_findTicket(rp_openTk.date, rp_openTk.n);
    if(tk){ body.innerHTML = rp_ticketView(tk); return; }
    rp_openTk = null;
  }
  const c = rp_compute();
  let h = '';

  // --- Chiffres clés ---
  h += `<div class="ticket rp-hero">
    <div class="stat-label">CA — tickets fermés (après remises)</div>
    <div class="rp-big">${rp_money(c.cCa)}</div>
    <div class="stat-label">${c.cNb} ticket${c.cNb>1?'s':''} fermé${c.cNb>1?'s':''}${c.cNb ? ' · ticket moyen ' + rp_money(c.avg) : ''}</div>
  </div>
  <div class="grid grid-2">
    <div class="stat-box"><div class="stat-label">CA tickets non fermés</div>
      <div class="rp-mid" style="color:${c.oNb?'var(--amber)':'var(--ink)'};">${rp_money(c.oCa)}</div>
      <div class="stat-label">${c.oNb} ticket${c.oNb>1?'s':''}</div></div>
    <div class="stat-box"><div class="stat-label">Remises (tickets fermés)</div>
      <div class="rp-mid" style="color:${c.rSum?'var(--rust)':'var(--ink)'};">${rp_money(c.rSum)}</div>
      <div class="stat-label">${c.rem.length} ticket${c.rem.length>1?'s':''} avec remise</div></div>
  </div>
  <div class="ticket rp-hero" style="margin-top:10px;">
    <div class="stat-label">Total des bons — fermés + non fermés</div>
    <div class="rp-big" style="font-size:26px;">${rp_money(c.cCa + c.oCa)}</div>
    <div class="stat-label"><b>${c.cNb + c.oNb}</b> bon${(c.cNb + c.oNb)>1?'s':''} : ${c.cNb} fermé${c.cNb>1?'s':''} · ${c.oNb} non fermé${c.oNb>1?'s':''}</div>
  </div>`;

  // --- Détail par jour ---
  if(c.perDay.length > 1){
    const max = Math.max.apply(null, c.perDay.map(d=>d.cCa).concat([1]));
    h += `<h2 class="section">Par jour</h2><div class="ticket" style="padding:6px 12px;">
      <div class="rp-row rp-head"><span>Jour</span><span>CA fermé</span><span>Non fermé</span><span>Remises</span></div>`;
    c.perDay.slice().reverse().forEach(d=>{
      const w = Math.round(d.cCa / max * 100);
      h += `<div class="rp-row"><span>${rp_fmtDate(d.date)}<small>${d.cNb} ticket${d.cNb>1?'s':''}</small>
          <i class="rp-bar" style="width:${w}%"></i></span>
        <span class="mono">${rp_money(d.cCa)}</span>
        <span class="mono" style="color:${d.oNb?'var(--amber)':'var(--ink-muted)'};">${d.oNb ? rp_money(d.oCa) : '—'}</span>
        <span class="mono" style="color:${d.rSum?'var(--rust)':'var(--ink-muted)'};">${d.rSum ? rp_money(d.rSum) : '—'}</span></div>`;
    });
    h += `<div class="rp-row rp-total"><span>Total</span><span class="mono">${rp_money(c.cCa)}</span>
      <span class="mono">${c.oNb ? rp_money(c.oCa) : '—'}</span><span class="mono">${c.rSum ? rp_money(c.rSum) : '—'}</span></div></div>`;
  }

  // --- Tickets non fermés ---
  h += `<h2 class="section">Tickets non fermés (${c.open.length})</h2>`;
  if(!c.open.length){
    h += `<div class="stat-label" style="padding:4px 2px 10px;">Aucun ticket non fermé sur cette période.</div>`;
  } else {
    c.open.forEach(t=>{
      h += rp_ticketRow(t, '<span class="chip" style="background:var(--amber-bg);color:var(--amber);">non fermé</span>', `<div class="mono" style="font-weight:700;">${rp_money(t.ttc)}</div>`);
    });
  }

  // --- Tous les tickets (détail au clic) ---
  h += `<h2 class="section">Tous les tickets (${c.all.length})</h2><div class="stat-label" style="padding:0 2px 8px;">Touche un ticket pour voir son contenu.</div>`;
  c.all.slice(0, rp_allMax).forEach(t=>{
    const closed = String(t.blo||'').toUpperCase() === 'F';
    const chips = (closed ? '<span class="chip" style="background:var(--moss-bg);color:var(--moss);">fermé</span>' : '<span class="chip" style="background:var(--amber-bg);color:var(--amber);">non fermé</span>')
      + (Number(t.rem) > 0 ? ' <span class="chip" style="background:var(--rust-bg);color:var(--rust);">remise</span>' : '');
    h += rp_ticketRow(t, chips, `<div class="mono" style="font-weight:700;">${rp_money(t.ttc)}</div>`);
  });
  if(c.all.length > rp_allMax) h += `<div style="text-align:center;margin:8px 0;"><button class="btn ghost small" onclick="rp_moreTickets()">Afficher plus (${c.all.length - rp_allMax} restants)</button></div>`;

  // --- Remises avec numéro de ticket ---
  h += `<h2 class="section">Remises (${c.rem.length})${c.rem.length ? ' — total ' + rp_money(c.rAll) : ''}</h2>`;
  if(!c.rem.length){
    h += `<div class="stat-label" style="padding:4px 2px 10px;">Aucune remise sur cette période.</div>`;
  } else {
    c.rem.forEach(t=>{
      const closed = String(t.blo||'').toUpperCase() === 'F';
      h += rp_ticketRow(t, closed ? '' : '<span class="chip" style="background:var(--amber-bg);color:var(--amber);">non fermé</span>', `<div style="text-align:right;"><div class="mono" style="font-weight:700;color:var(--rust);">− ${rp_money(t.rem)}</div>
        <div class="sub">ticket : ${rp_money(t.ttc)}</div></div>`);
    });
  }

  // --- Ventes par plat ---
  rp_prod = c.prod;
  h += `<h2 class="section">Ventes par plat</h2><div class="ticket" style="padding:10px 12px;">
    <input id="rp-prod-q" type="search" placeholder="Chercher un plat…" value="${esc(rp_prodQ)}" oninput="rp_prodSearch(this.value)" style="margin-bottom:8px;">
    <div id="rp-prod-list"></div>
    <div class="stat-label" style="margin-top:6px;font-size:10.5px;">Tickets fermés et non fermés. ${c.prod.daysNoDetail ? '⚠ ' + c.prod.daysNoDetail + ' jour' + (c.prod.daysNoDetail>1?'s':'') + ' de la période sans détail (disponible depuis le ' + rp_fmtDate(RP_LIGNES_DEPUIS) + ').' : ''}</div></div>`;

  h += `<div class="stat-label" style="margin-top:14px;text-align:center;">Source : Resto Pro (tickets BON1) — montants après remises, comme l’écran Statistiques.</div>`;
  body.innerHTML = h;
  rp_renderProd();
}

