/* Allo Sushi Gestion — rubrique « Rentabilité » (gérant) : résultat du mois et comparaison des 6 derniers mois.
   Sources : CA = rapports Z du logiciel (pos_jours) ; achats = Achats › Réceptions + achats de Dépenses ; charges = Dépenses (hors avances sur salaire, comptées dans les salaires) ;
   salaires = clôtures de paie du Pointage (pointage_clotures, semaines terminées dans le mois : salaire + primes + congés + transport).
   Préfixe : rb_ */
const RB = { mois:null, data:null, charge:false, err:'' };
const rb_moisDe = (d)=>d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
const RB_MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const rb_nom = (m)=>{ const [a, b] = m.split('-'); return RB_MOIS[Number(b) - 1] + ' ' + a; };
function rb_start(){ if(!RB.mois) RB.mois = rb_moisDe(new Date()); if(!RB.data && !RB.charge) rb_charger(); rb_render(); }
async function rb_charger(){
  RB.charge = true; RB.err = ''; rb_render();
  const [a, m] = RB.mois.split('-').map(Number), debut = new Date(a, m - 6, 1), fin = new Date(a, m, 0);
  const du = toLocalISO(debut), au = toLocalISO(fin), mois = [];
  for(let i = 0; i < 6; i++) mois.push(rb_moisDe(new Date(a, m - 6 + i, 1)));
  const D = {}; mois.forEach(x=>{ D[x] = { ca:0, jours:0, cmd:0, achats:0, charges:0, salaires:0, detCh:{}, detAch:{} }; });
  try{
    const [pj, dp, pc, rc, cf] = await Promise.all([
      db.collection('pos_jours').where(firebase.firestore.FieldPath.documentId(), '>=', du).where(firebase.firestore.FieldPath.documentId(), '<=', au).get(),
      db.collection('depenses_mouvements').where('date', '>=', du).where('date', '<=', au).get(),
      db.collection('pointage_clotures').where('to', '>=', du).where('to', '<=', au).get(),
      db.collection('st_receptions').where('date', '>=', du).where('date', '<=', au).get().catch(()=>({ docs:[] })),
      db.collection('st_config').doc('reglages').get().catch(()=>null)
    ]);
    // tant que les Achats ne sont pas « en service » (réglage du Stock), les achats viennent de Dépenses ; ensuite des réceptions seulement
    const achatsActifs = !!(cf && cf.exists && cf.data().achatsActifs); RB.source = achatsActifs ? 'Achats › Réceptions' : 'Dépenses';
    if(achatsActifs) rc.docs.forEach(d=>{ const r = d.data(), x = D[String(r.date).slice(0, 7)]; if(!x || r.statut === 'annule') return;   // achats saisis dans Achats › Réceptions
      for(const l of r.lignes || []){ const a = (typeof sk_art === 'function' && sk_art(l.art)) || {}, k = a.famille || a.nom || 'Réceptions', v = Number(l.total) || 0; x.achats += v; x.detAch[k] = (x.detAch[k] || 0) + v; } });
    pj.docs.forEach(d=>{ const x = D[d.id.slice(0, 7)]; if(!x) return; const r = d.data(); x.ca += Number(r.ca) || 0; x.cmd += Number(r.nbCmd) || 0; x.jours++; });
    dp.docs.forEach(d=>{ const r = d.data(), x = D[String(r.date).slice(0, 7)]; if(!x || r.statut === 'annule' || r.estAvanceSalaire) return;
      const v = Number(r.montant) || 0;
      if(r.type === 'Achat'){ if(achatsActifs) return; x.achats += v; const k = r.bouton || r.articleNom || 'Achat'; x.detAch[k] = (x.detAch[k] || 0) + v; }
      else if(r.type === 'Charge'){ x.charges += v; const k = r.bouton || r.libelle || 'Charge'; x.detCh[k] = (x.detCh[k] || 0) + v; } });
    pc.docs.forEach(d=>{ const c = d.data(), x = D[String(c.to).slice(0, 7)]; if(!x || c.kind !== 'period') return;
      for(const r of Object.values(c.rows || {})) x.salaires += (Number(r.subTotal) || 0) + (Number(r.transportTotal) || 0) + (Number(r.leavesTotal) || 0); });
    RB.data = { mois, D };
  }catch(e){ RB.err = (e && e.code) === 'permission-denied' ? 'Réservé au gérant.' : String(e && e.message || e); }
  RB.charge = false; rb_render();
}
function rb_changer(v){ RB.mois = v; RB.data = null; rb_charger(); }
function rb_render(){
  const el = document.getElementById('rb-body'); if(!el || activeModule !== 'rentab') return;
  let h = `<div class="ticket" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b>Mois</b><input type="month" value="${RB.mois}" onchange="rb_changer(this.value)"><button class="btn ghost small" onclick="RB.data=null;rb_charger()">↻ Recalculer</button></div>`;
  if(RB.err) return el.innerHTML = h + `<div class="ticket" style="color:var(--rust)">${esc(RB.err)}</div>`;
  if(RB.charge || !RB.data) return el.innerHTML = h + '<div class="ticket">Calcul…</div>';
  const x = RB.data.D[RB.mois], res = x.ca - x.achats - x.charges - x.salaires, pct = (v)=>x.ca ? ' <span class="stat-label">(' + (v * 100 / x.ca).toFixed(1) + ' %)</span>' : '';
  h += `<div class="ticket"><div class="section-label">${rb_nom(RB.mois)}</div>
    ${op_ligne('Chiffre d\'affaires (' + x.jours + ' jours clôturés, ' + x.cmd + ' commandes)', op_money(x.ca), true)}
    ${op_ligne('− Achats (matières, boissons, emballages) <span class="stat-label">source : ' + esc(RB.source || 'Dépenses') + '</span>', op_money(x.achats) + pct(x.achats))}
    ${op_ligne('− Charges (loyer, énergie, livraisons, divers…)', op_money(x.charges) + pct(x.charges))}
    ${op_ligne('− Salaires (clôtures de paie du mois)', op_money(x.salaires) + pct(x.salaires))}
    <div style="display:flex;justify-content:space-between;padding:10px 0 2px;font-size:1.25em"><b>Résultat</b><b style="color:${res >= 0 ? 'var(--moss)' : 'var(--rust)'}">${op_money(res)}${x.ca ? ' · ' + (res * 100 / x.ca).toFixed(1) + ' %' : ''}</b></div>
    ${x.cmd ? `<div class="stat-label">Ticket moyen ${op_money(x.ca / x.cmd)} · coût matière réel ${x.ca ? (x.achats * 100 / x.ca).toFixed(1) + ' %' : '—'} du CA</div>` : ''}
    <div class="stat-label" style="margin-top:6px">Le CA ne compte que les journées clôturées (Z) dans le logiciel. Les avances sur salaire notées dans Dépenses sont dans les salaires, pas dans les charges.</div></div>`;
  const top = (o)=>Object.entries(o).sort((a, b)=>b[1] - a[1]).slice(0, 8).map(([k, v])=>op_ligne(esc(k), op_money(v))).join('');
  if(Object.keys(x.detCh).length || Object.keys(x.detAch).length) h += `<div class="ticket"><div class="grid grid-2"><div><div class="section-label">Principaux achats</div>${top(x.detAch) || '—'}</div><div><div class="section-label">Principales charges</div>${top(x.detCh) || '—'}</div></div></div>`;
  h += '<div class="ticket" style="padding:0;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:13px;text-align:right"><tr style="color:var(--ink-muted)"><th style="padding:8px;text-align:left">Mois</th><th>CA</th><th>Achats</th><th>Charges</th><th>Salaires</th><th style="padding-right:8px">Résultat</th></tr>';
  for(const m of RB.data.mois){ const y = RB.data.D[m], r = y.ca - y.achats - y.charges - y.salaires;
    h += `<tr style="border-top:1px solid var(--line);${m === RB.mois ? 'font-weight:700' : ''}"><td style="padding:8px;text-align:left">${rb_nom(m)}</td><td>${op_money(y.ca)}</td><td>${op_money(y.achats)}</td><td>${op_money(y.charges)}</td><td>${op_money(y.salaires)}</td><td style="padding-right:8px;color:${r >= 0 ? 'var(--moss)' : 'var(--rust)'}">${op_money(r)}</td></tr>`; }
  el.innerHTML = h + '</table></div>';
}
