/* Allo Sushi Gestion — rubrique « Achats » : fournisseurs, bons de commande, réceptions (factures), paiements et dettes fournisseurs.
   Données Firestore :
   - st_fournisseurs/{id} = { nom, tel, adresse, produits, mode:'comptant'|'terme', delai (jours), note, actif }
   - st_bc/{id}           = { num, date, four, lignes:[{ art, q, u }], statut:'envoye'|'recu'|'annule', note, par, le }
   - st_receptions/{id}   = { date, four, facture, sansFacture, bc, lieu, lignes:[{ art, q, u, qs (unité de stock), pu (par u), total }], total, mode, echeance, par, le }
     → chaque ligne entre dans le stock du lieu (st_mouvements type 'reception' + st_stock), et le prix de l'article (st_articles.prix) prend le dernier prix.
   - st_paiements/{id}    = { date, four, montant, mode:'especes'|'cheque'|'virement'|'baridimob', ref, reception, note, par, le }
   Solde dû à un fournisseur = réceptions − paiements. Une réception « comptant » crée son paiement tout de suite.
   Accès : administrateur et droit « achats ». Préfixe : ac_ (utilise SK et sk_ecrireMouv de stocks.js) */
const AC = { started:false, four:[], bc:[], rec:[], pay:[], onglet:'rec', err:'' };
const AC_MODES_PAY = { especes:'Espèces', cheque:'Chèque', virement:'Virement', baridimob:'BaridiMob' };
const ac_four = (id)=>AC.four.find(f=>f.id === id) || { nom:'—' };
const ac_solde = (id)=>AC.rec.filter(r=>r.four === id && r.statut !== 'annule').reduce((s, r)=>s + (Number(r.total) || 0), 0) - AC.pay.filter(p=>p.four === id && p.statut !== 'annule').reduce((s, p)=>s + (Number(p.montant) || 0), 0);

function ac_start(){
  sk_donnees();
  if(AC.started){ ac_render(); return; }
  AC.started = true;
  const er = (e)=>{ AC.err = (e && e.code) === 'permission-denied' ? 'Accès refusé (droit Achats)' : String(e && e.message || e); ac_render(); };
  const tri = (s)=>s.docs.map(d=>Object.assign({ id:d.id }, d.data())).sort((a, b)=>String(b.date || '').localeCompare(String(a.date || '')) || String(b.le || '').localeCompare(String(a.le || '')));
  db.collection('st_fournisseurs').onSnapshot(s=>{ AC.four = s.docs.map(d=>Object.assign({ id:d.id }, d.data())).sort((a, b)=>a.nom.localeCompare(b.nom, 'fr')); ac_render(); }, er);
  db.collection('st_bc').onSnapshot(s=>{ AC.bc = tri(s); ac_render(); }, er);
  db.collection('st_receptions').onSnapshot(s=>{ AC.rec = tri(s); ac_render(); }, er);
  db.collection('st_paiements').onSnapshot(s=>{ AC.pay = tri(s); ac_render(); }, er);
}
function ac_onglet(o){ AC.onglet = o; ac_render(); }
function ac_render(){
  const el = document.getElementById('ac-body'); if(!el || activeModule !== 'achats') return;
  let h = op_onglets([['rec', '📥 Réceptions'], ['bc', '📝 Bons de commande'], ['four', '🚚 Fournisseurs'], ['pay', '💳 Paiements']], AC.onglet, 'ac_onglet');
  if(AC.err) h += `<div class="ticket" style="color:var(--rust)">${esc(AC.err)}</div>`;
  h += AC.onglet === 'rec' ? ac_vRec() : AC.onglet === 'bc' ? ac_vBC() : AC.onglet === 'four' ? ac_vFour() : ac_vPay();
  el.innerHTML = h;
}
const ac_table = (tetes, lignes, vide)=>'<div class="ticket" style="padding:0;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:13px"><tr style="color:var(--ink-muted);text-align:left">' + tetes.map((t, i)=>`<th style="padding:8px;${/^>/.test(t) ? 'text-align:right' : ''}">${t.replace(/^>/, '')}</th>`).join('') + '</tr>' +
  (lignes.length ? lignes.join('') : `<tr><td style="padding:8px" colspan="${tetes.length}">${vide}</td></tr>`) + '</table></div>';
const ac_td = (v, droite)=>`<td style="padding:7px 8px;${droite ? 'text-align:right' : ''}">${v}</td>`;

/* ---------- formulaire à lignes d'articles (bon de commande et réception) ---------- */
/* prix proposé = dernier prix connu de l'article, dans l'unité choisie (modifiable) */
function ac_prixDefaut(l){ const a = SK.arts.find(x=>x.nom === l.art); if(!a || !a.prix) return ''; const u = l.u || a.unite; return String(Math.round(a.prix * (u === a.unite ? 1 : (Number(a.conv) || 1)) * 100) / 100); }
function ac_unitesArt(a){ return a ? [a.unite].concat(a.uAchat && a.conv ? [a.uAchat] : []) : ['']; }
function ac_lignesHtml(prix){
  return `<datalist id="ac-arts">${SK.arts.filter(a=>a.actif !== false).map(a=>`<option value="${esc(a.nom)}">`).join('')}</datalist>` +
    AC.f.lignes.map((l, i)=>{ const a = SK.arts.find(x=>x.nom === l.art), us = ac_unitesArt(a); const tot = (op_num(l.q) || 0) * (op_num(l.pu) || 0);
      return `<div style="display:grid;grid-template-columns:1fr 70px 120px ${prix ? '100px 90px ' : ''}34px;gap:6px;margin-bottom:6px;align-items:center">
      <input list="ac-arts" placeholder="Article" value="${esc(l.art)}" onchange="AC.f.lignes[${i}].art=this.value;AC.f.lignes[${i}].u='';AC.f.lignes[${i}].pu=ac_prixDefaut(AC.f.lignes[${i}]);ac_fD()">
      <input inputmode="decimal" placeholder="Qté" value="${esc(l.q)}" onchange="AC.f.lignes[${i}].q=this.value;ac_fD()">
      <select onchange="AC.f.lignes[${i}].u=this.value;AC.f.lignes[${i}].pu=ac_prixDefaut(AC.f.lignes[${i}]);ac_fD()">${us.map(u=>`<option ${l.u === u ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select>
      ${prix ? `<input inputmode="decimal" placeholder="Prix / unité" value="${esc(l.pu)}" onchange="AC.f.lignes[${i}].pu=this.value;ac_fD()"><span style="text-align:right">${tot ? op_money(tot) : ''}</span>` : ''}
      <button class="btn ghost small" onclick="AC.f.lignes.splice(${i},1);ac_fD()">✕</button></div>`; }).join('') +
    `<button class="btn ghost small" onclick="AC.f.lignes.push({art:'',q:'',u:'',pu:''});ac_fD()">+ Article</button> <span class="stat-label">Article absent de la liste ? Créez-le dans Stock › Articles.</span>`;
}
function ac_fGarde(){ (AC.f.champs || []).forEach(k=>{ const v = op_val('acf-' + k); if(v !== '') AC.f[k] = v; else if(document.getElementById('acf-' + k)) AC.f[k] = v; }); }
function ac_fD(){ ac_fGarde(); document.getElementById('op-modal').firstChild.innerHTML = AC.fDess(); }
function ac_lignesLues(prix){
  const L = [];
  for(const l of AC.f.lignes){
    if(!l.art && !l.q) continue;
    const a = SK.arts.find(x=>x.nom === l.art), q = op_num(l.q), u = l.u || (a && a.unite), pu = op_num(l.pu);
    if(!a || !(q > 0)) throw new Error('Chaque ligne : un article de la liste et une quantité.');
    if(prix && !(pu >= 0 && l.pu !== '')) throw new Error('Prix manquant pour « ' + a.nom + ' ».');
    const qs = u === a.unite ? q : q * (Number(a.conv) || 1);
    L.push(Object.assign({ art:a.id, q, u, qs }, prix ? { pu, total:Math.round(q * pu * 100) / 100 } : {}));
  }
  if(!L.length) throw new Error('Ajoutez au moins un article.');
  return L;
}
const ac_listeFour = ()=>[['', '— choisir —']].concat(AC.four.filter(f=>f.actif !== false).map(f=>[f.id, f.nom]));

/* ---------- réceptions ---------- */
function ac_vRec(){
  const att = AC.bc.filter(b=>b.statut === 'envoye');
  let h = '<div class="ticket" style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" onclick="ac_recForm()">+ Nouvelle réception</button>' + att.map(b=>`<button class="btn small ghost" onclick="ac_recForm('${b.id}')">📝 Recevoir BC n°${esc(b.num)} · ${esc(ac_four(b.four).nom)}</button>`).join('') + '</div>';
  const mois = op_today().slice(0, 7), duMois = AC.rec.filter(r=>String(r.date).startsWith(mois) && r.statut !== 'annule');
  h += `<div class="ticket">${op_ligne('Achats reçus ce mois-ci (' + duMois.length + ')', op_money(duMois.reduce((s, r)=>s + (Number(r.total) || 0), 0)), true)}${op_ligne('Reste à payer aux fournisseurs', op_money(AC.four.reduce((s, f)=>s + Math.max(0, ac_solde(f.id)), 0)))}</div>`;
  return h + ac_table(['Date', 'Fournisseur', 'Facture', 'Lieu', 'Mode', '>Total'], AC.rec.slice(0, 150).map(r=>`<tr style="border-top:1px solid var(--line);cursor:pointer;${r.statut === 'annule' ? 'opacity:.45;text-decoration:line-through' : ''}" onclick="ac_recVoir('${r.id}')">` +
    ac_td(op_date(r.date)) + ac_td(esc(ac_four(r.four).nom)) + ac_td(r.sansFacture ? '<span class="stat-label">sans facture</span>' : esc(r.facture || '')) + ac_td(esc(sk_lieuNom(r.lieu))) + ac_td(r.mode === 'terme' ? 'À terme' + (r.echeance ? ' · ' + op_date(r.echeance) : '') : 'Comptant') + ac_td('<b>' + op_money(r.total) + '</b>', 1) + '</tr>'), 'Aucune réception.');
}
function ac_recForm(bcId){
  if(!SK.arts.length){ alert('Créez d\'abord vos articles (Stock › Articles).'); return; }
  const bc = bcId ? AC.bc.find(b=>b.id === bcId) : null, f = bc ? ac_four(bc.four) : null;
  AC.f = { bc:bcId || '', four:bc ? bc.four : '', date:op_today(), lieu:sk_lieux()[0].id, facture:'', sansFacture:false, mode:f && f.mode === 'terme' ? 'terme' : 'comptant', echeance:'', payMode:'especes',
    champs:['four', 'date', 'lieu', 'facture', 'mode', 'echeance', 'payMode'],
    lignes:bc ? bc.lignes.map(l=>{ const a = sk_art(l.art) || { nom:'' }; return { art:a.nom, q:String(l.q), u:l.u, pu:ac_prixDefaut({ art:a.nom, u:l.u }) }; }) : [{ art:'', q:'', u:'', pu:'' }] };
  AC.fDess = ()=>{ const F = AC.f, tot = F.lignes.reduce((s, l)=>s + (op_num(l.q) || 0) * (op_num(l.pu) || 0), 0);
    return `<div class="section-label">📥 Réception${bc ? ' du bon n°' + esc(bc.num) : ''}</div>
    <div class="grid grid-2">${op_champ('acf-four', 'Fournisseur', F.four, { liste:ac_listeFour() })}${op_champ('acf-date', 'Date', F.date, { type:'date' })}
    ${op_champ('acf-facture', 'N° de facture / bon de livraison', F.facture)}${op_champ('acf-lieu', 'Entre dans le stock de', F.lieu, { liste:sk_lieux().map(l=>[l.id, l.nom]) })}</div>
    <label style="display:flex;gap:8px;align-items:center;margin-bottom:8px"><input type="checkbox" ${F.sansFacture ? 'checked' : ''} onchange="AC.f.sansFacture=this.checked"> Pas de facture</label>
    ${ac_lignesHtml(true)}
    <div style="font-size:18px;text-align:right;margin:10px 0"><b>Total : ${op_money(tot)}</b></div>
    <div class="grid grid-2">${op_champ('acf-mode', 'Paiement', F.mode, { liste:[['comptant', 'Comptant (payé maintenant)'], ['terme', 'À terme (dette fournisseur)']] })}${F.mode === 'terme' ? op_champ('acf-echeance', 'À payer avant le', F.echeance, { type:'date' }) : op_champ('acf-payMode', 'Payé par', F.payMode, { liste:Object.entries(AC_MODES_PAY) })}</div>
    <div style="display:flex;gap:8px;margin-top:8px"><button class="btn" onclick="ac_recOk()">Enregistrer la réception</button><button class="btn ghost" onclick="op_fermer()">Annuler</button></div>`; };
  op_modal(AC.fDess());
  document.getElementById('op-modal').addEventListener('change', (e)=>{ if(e.target.id === 'acf-mode') ac_fD(); });
}
async function ac_recOk(){
  ac_fGarde(); const F = AC.f;
  if(!F.four){ alert('Choisissez le fournisseur.'); return; }
  if(!F.facture && !F.sansFacture){ alert('Notez le n° de facture ou cochez « Pas de facture ».'); return; }
  let L; try{ L = ac_lignesLues(true); }catch(e){ alert(e.message); return; }
  const total = Math.round(L.reduce((s, l)=>s + l.total, 0)), now = new Date().toISOString(), qui = op_qui();
  try{
    const ref = db.collection('st_receptions').doc();
    await sk_ecrireMouv(L.map(l=>({ art:l.art, lieu:F.lieu, q:l.qs, pu:l.qs ? l.total / l.qs : 0 })), { type:'reception', date:F.date, ref:ref.id, note:ac_four(F.four).nom + (F.facture ? ' · fact. ' + F.facture : '') });
    const b = db.batch();
    b.set(ref, { date:F.date, four:F.four, facture:F.facture, sansFacture:!!F.sansFacture, bc:F.bc, lieu:F.lieu, lignes:L, total, mode:F.mode, echeance:F.mode === 'terme' ? F.echeance : '', par:qui, le:now });
    if(F.mode === 'comptant') b.set(db.collection('st_paiements').doc(), { date:F.date, four:F.four, montant:total, mode:F.payMode || 'especes', reception:ref.id, ref:F.facture, note:'Réception comptant', par:qui, le:now });
    for(const l of L) if(l.qs) b.set(db.collection('st_articles').doc(l.art), { prix:Math.round(l.total / l.qs * 1000) / 1000, prixLe:F.date, fournisseur:F.four }, { merge:true });
    if(F.bc) b.set(db.collection('st_bc').doc(F.bc), { statut:'recu', reception:ref.id }, { merge:true });
    await b.commit(); op_fermer();
  }catch(e){ alert('Échec : ' + (e.code || e.message)); }
}
function ac_recVoir(id){
  const r = AC.rec.find(x=>x.id === id); if(!r) return;
  op_modal(`<div class="section-label">Réception du ${op_date(r.date)} · ${esc(ac_four(r.four).nom)}</div>
    ${op_ligne('Facture', r.sansFacture ? 'sans facture' : esc(r.facture))}${op_ligne('Lieu', esc(sk_lieuNom(r.lieu)))}${op_ligne('Paiement', r.mode === 'terme' ? 'À terme' + (r.echeance ? ', avant le ' + op_date(r.echeance) : '') : 'Comptant')}${op_ligne('Saisi par', esc(r.par) + ' · ' + esc(String(r.le).slice(0, 16).replace('T', ' ')))}
    <div style="margin:10px 0">${(r.lignes || []).map(l=>{ const a = sk_art(l.art) || { nom:l.art }; return op_ligne(esc(a.nom) + ' · ' + sk_fmt(l.q, l.u) + ' × ' + op_money(l.pu), op_money(l.total)); }).join('')}${op_ligne('Total', op_money(r.total), true)}</div>
    ${r.statut === 'annule' ? '<div style="color:var(--rust)">Annulée' + (r.annulePar ? ' par ' + esc(r.annulePar) : '') + '</div>' : op_isAdmin() ? `<button class="btn rust small" onclick="ac_recAnnuler('${id}')">Annuler cette réception (retire le stock)</button>` : ''}
    <button class="btn ghost" style="margin-left:6px" onclick="op_fermer()">Fermer</button>`);
}
async function ac_recAnnuler(id){
  const r = AC.rec.find(x=>x.id === id); if(!r || !confirm('Annuler cette réception ? Les quantités sont retirées du stock et son paiement comptant est annulé.')) return;
  try{
    await sk_ecrireMouv((r.lignes || []).map(l=>({ art:l.art, lieu:r.lieu, q:-l.qs })), { type:'reception', ref:id, note:'Annulation réception' });
    const b = db.batch(), now = new Date().toISOString();
    b.set(db.collection('st_receptions').doc(id), { statut:'annule', annulePar:op_qui(), annuleLe:now }, { merge:true });
    AC.pay.filter(p=>p.reception === id).forEach(p=>b.set(db.collection('st_paiements').doc(p.id), { statut:'annule', annulePar:op_qui(), annuleLe:now }, { merge:true }));
    await b.commit(); op_fermer();
  }catch(e){ alert('Échec : ' + (e.code || e.message)); }
}

/* ---------- bons de commande ---------- */
function ac_vBC(){
  const st = { envoye:'⏳ En attente', recu:'✅ Reçu', annule:'✖ Annulé' };
  return '<div class="ticket"><button class="btn" onclick="ac_bcForm()">+ Nouveau bon de commande</button></div>' +
    ac_table(['N°', 'Date', 'Fournisseur', 'Articles', 'État'], AC.bc.slice(0, 150).map(b=>`<tr style="border-top:1px solid var(--line);cursor:pointer" onclick="ac_bcVoir('${b.id}')">` + ac_td('<b>' + esc(b.num) + '</b>') + ac_td(op_date(b.date)) + ac_td(esc(ac_four(b.four).nom)) + ac_td((b.lignes || []).length) + ac_td(st[b.statut] || b.statut) + '</tr>'), 'Aucun bon de commande.');
}
function ac_bcForm(){
  if(!SK.arts.length){ alert('Créez d\'abord vos articles (Stock › Articles).'); return; }
  AC.f = { four:'', date:op_today(), note:'', champs:['four', 'date', 'note'], lignes:[{ art:'', q:'', u:'' }] };
  AC.fDess = ()=>`<div class="section-label">📝 Bon de commande</div><div class="grid grid-2">${op_champ('acf-four', 'Fournisseur', AC.f.four, { liste:ac_listeFour() })}${op_champ('acf-date', 'Date', AC.f.date, { type:'date' })}</div>
    ${ac_lignesHtml(false)}${op_champ('acf-note', 'Note pour le fournisseur', AC.f.note)}
    <div style="display:flex;gap:8px;margin-top:8px"><button class="btn" onclick="ac_bcOk()">Enregistrer</button><button class="btn ghost" onclick="op_fermer()">Annuler</button></div>`;
  op_modal(AC.fDess());
}
async function ac_bcOk(){
  ac_fGarde(); if(!AC.f.four){ alert('Choisissez le fournisseur.'); return; }
  let L; try{ L = ac_lignesLues(false); }catch(e){ alert(e.message); return; }
  const num = String(AC.bc.reduce((m, b)=>Math.max(m, parseInt(b.num, 10) || 0), 0) + 1);
  try{ const ref = await db.collection('st_bc').add({ num, date:AC.f.date, four:AC.f.four, lignes:L.map(l=>({ art:l.art, q:l.q, u:l.u })), note:AC.f.note, statut:'envoye', par:op_qui(), le:new Date().toISOString() }); op_fermer(); ac_bcVoir(ref.id); }
  catch(e){ alert('Échec : ' + (e.code || e.message)); }
}
function ac_bcTexte(b){
  return 'Allo Sushi · Bon de commande n°' + b.num + ' du ' + op_date(b.date) + '\n' + (b.lignes || []).map(l=>'- ' + ((sk_art(l.art) || {}).nom || l.art) + ' : ' + sk_fmt(l.q, l.u)).join('\n') + (b.note ? '\n' + b.note : '') + '\nMerci';
}
function ac_bcVoir(id){
  const b = AC.bc.find(x=>x.id === id); if(!b){ setTimeout(()=>{ if(AC.bc.find(x=>x.id === id)) ac_bcVoir(id); }, 600); return; }
  const f = ac_four(b.four), tel = String(f.tel || '').replace(/\D/g, '').replace(/^0/, '213');
  op_modal(`<div class="section-label">Bon de commande n°${esc(b.num)} · ${esc(f.nom)}</div><pre style="white-space:pre-wrap;font-family:inherit;background:var(--paper-dim,rgba(0,0,0,.05));padding:10px;border-radius:10px">${esc(ac_bcTexte(b))}</pre>
    <div style="display:flex;gap:8px;flex-wrap:wrap">${b.statut === 'envoye' ? `<a class="btn" target="_blank" rel="noopener" href="https://wa.me/${tel}?text=${encodeURIComponent(ac_bcTexte(b))}">📲 Envoyer par WhatsApp</a><button class="btn ghost" onclick="op_fermer();ac_recForm('${id}')">📥 Recevoir</button><button class="btn ghost small" onclick="ac_bcAnnuler('${id}')">Annuler le bon</button>` : ''}<button class="btn ghost" onclick="op_fermer()">Fermer</button></div>
    ${tel ? '' : '<div class="stat-label">Ajoutez le téléphone du fournisseur pour l\'envoi WhatsApp direct.</div>'}`);
}
async function ac_bcAnnuler(id){ if(!confirm('Annuler ce bon de commande ?')) return; try{ await db.collection('st_bc').doc(id).set({ statut:'annule', annulePar:op_qui() }, { merge:true }); op_fermer(); }catch(e){ alert('Échec : ' + (e.code || e.message)); } }

/* ---------- fournisseurs ---------- */
function ac_vFour(){
  return '<div class="ticket"><button class="btn" onclick="ac_fourForm()">+ Nouveau fournisseur</button></div>' +
    ac_table(['Fournisseur', 'Téléphone', 'Paiement', '>Reste à payer'], AC.four.map(f=>{ const s = ac_solde(f.id);
      return `<tr style="border-top:1px solid var(--line);cursor:pointer;${f.actif === false ? 'opacity:.5' : ''}" onclick="ac_fourForm('${f.id}')">` + ac_td('<b>' + esc(f.nom) + '</b>' + (f.produits ? '<div class="stat-label">' + esc(f.produits) + '</div>' : '')) + ac_td(esc(f.tel || '')) + ac_td(f.mode === 'terme' ? 'À terme' + (f.delai ? ' (' + f.delai + ' j)' : '') : 'Comptant') + ac_td(s > 0 ? '<b style="color:var(--rust)">' + op_money(s) + '</b>' : op_money(s), 1) + '</tr>'; }), 'Aucun fournisseur.');
}
function ac_fourForm(id){
  const f = id ? ac_four(id) : { nom:'', mode:'comptant', actif:true };
  const recs = id ? AC.rec.filter(r=>r.four === id && r.statut !== 'annule').slice(0, 8) : [];
  op_modal(`<div class="section-label">${id ? 'Fournisseur' : 'Nouveau fournisseur'}</div><div class="grid grid-2">${op_champ('af-nom', 'Nom', f.nom)}${op_champ('af-tel', 'Téléphone (WhatsApp)', f.tel || '', { type:'tel' })}
    ${op_champ('af-mode', 'Paiement habituel', f.mode, { liste:[['comptant', 'Comptant'], ['terme', 'À terme']] })}${op_champ('af-delai', 'Délai de paiement (jours)', f.delai || '', { type:'number' })}</div>
    ${op_champ('af-produits', 'Ce qu\'il fournit', f.produits || '', { ph:'ex. poisson, légumes, emballages' })}${op_champ('af-adr', 'Adresse', f.adresse || '')}${op_champ('af-note', 'Note', f.note || '')}
    <label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" id="af-actif" ${f.actif !== false ? 'checked' : ''}> Fournisseur actif</label>
    ${id ? `<div class="section-label" style="margin-top:8px">Reste à payer : ${op_money(ac_solde(id))}</div>${recs.map(r=>op_ligne(op_date(r.date) + ' · ' + esc(r.facture || 'sans facture'), op_money(r.total))).join('')}` : ''}
    <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button class="btn" onclick="ac_fourOk('${id || ''}')">Enregistrer</button>${id ? `<button class="btn ghost" onclick="op_fermer();ac_payForm('${id}')">💳 Payer</button>` : ''}<button class="btn ghost" onclick="op_fermer()">Annuler</button></div>`);
}
async function ac_fourOk(id){
  const nom = op_val('af-nom').trim(); if(!nom){ alert('Nom ?'); return; }
  const v = { nom, tel:op_val('af-tel'), mode:op_val('af-mode'), delai:op_num(op_val('af-delai')), produits:op_val('af-produits'), adresse:op_val('af-adr'), note:op_val('af-note'), actif:!!op_val('af-actif'), maj:new Date().toISOString(), par:op_qui() };
  try{ await (id ? db.collection('st_fournisseurs').doc(id).set(v, { merge:true }) : db.collection('st_fournisseurs').add(v)); op_fermer(); }catch(e){ alert('Échec : ' + (e.code || e.message)); }
}

/* ---------- paiements ---------- */
function ac_vPay(){
  const dus = AC.four.map(f=>({ f, s:ac_solde(f.id) })).filter(x=>x.s > 0);
  const echus = AC.rec.filter(r=>r.mode === 'terme' && r.statut !== 'annule' && r.echeance && r.echeance <= op_today() && ac_solde(r.four) > 0);
  let h = '<div class="ticket"><button class="btn" onclick="ac_payForm()">+ Paiement à un fournisseur</button></div>';
  if(echus.length) h += '<div class="ticket" style="border-color:var(--rust)"><div class="section-label" style="color:var(--rust)">⚠️ Échéances dépassées</div>' + echus.map(r=>op_ligne(esc(ac_four(r.four).nom) + ' · fact. ' + esc(r.facture || '—') + ' · ' + op_date(r.echeance), op_money(r.total))).join('') + '</div>';
  h += '<div class="ticket"><div class="section-label">Reste à payer</div>' + (dus.length ? dus.map(x=>op_ligne(`<a href="#" style="color:inherit" onclick="ac_payForm('${x.f.id}');return false">${esc(x.f.nom)} ›</a>`, op_money(x.s))).join('') + op_ligne('Total', op_money(dus.reduce((s, x)=>s + x.s, 0)), true) : '<span class="stat-label">Rien à payer.</span>') + '</div>';
  return h + ac_table(['Date', 'Fournisseur', 'Mode', 'Note', '>Montant'], AC.pay.slice(0, 150).map(p=>`<tr style="border-top:1px solid var(--line);${p.statut === 'annule' ? 'opacity:.45;text-decoration:line-through' : ''}">` + ac_td(op_date(p.date)) + ac_td(esc(ac_four(p.four).nom)) + ac_td(esc(AC_MODES_PAY[p.mode] || p.mode)) + ac_td(esc(p.note || p.ref || '')) + ac_td(op_money(p.montant), 1) + '</tr>'), 'Aucun paiement.');
}
function ac_payForm(four){
  op_modal(`<div class="section-label">💳 Paiement fournisseur</div><div class="grid grid-2">${op_champ('ap-four', 'Fournisseur', four || '', { liste:ac_listeFour() })}${op_champ('ap-date', 'Date', op_today(), { type:'date' })}
    ${op_champ('ap-mont', 'Montant (DA)', four ? Math.max(0, Math.round(ac_solde(four))) || '' : '', { type:'number' })}${op_champ('ap-mode', 'Mode', 'especes', { liste:Object.entries(AC_MODES_PAY) })}</div>
    ${op_champ('ap-ref', 'Référence (n° chèque, facture…)', '')}<div class="stat-label" id="ap-solde"></div>
    <div style="display:flex;gap:8px;margin-top:8px"><button class="btn" onclick="ac_payOk()">Enregistrer</button><button class="btn ghost" onclick="op_fermer()">Annuler</button></div>`);
  const maj = ()=>{ const f = op_val('ap-four'); document.getElementById('ap-solde').textContent = f ? 'Reste à payer : ' + op_money(ac_solde(f)) : ''; };
  document.getElementById('ap-four').onchange = maj; maj();
}
async function ac_payOk(){
  const four = op_val('ap-four'), m = op_num(op_val('ap-mont'));
  if(!four || !(m > 0)){ alert('Fournisseur et montant ?'); return; }
  try{ await db.collection('st_paiements').add({ date:op_val('ap-date'), four, montant:m, mode:op_val('ap-mode'), ref:op_val('ap-ref'), note:'', par:op_qui(), le:new Date().toISOString() }); op_fermer(); }catch(e){ alert('Échec : ' + (e.code || e.message)); }
}
