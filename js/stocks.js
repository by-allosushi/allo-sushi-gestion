/* Allo Sushi Gestion — rubrique « Stock » : articles, lieux de stockage, stock par lieu, transferts, sorties, pertes, inventaires.
   Données Firestore :
   - st_config/reglages = { familles:[{ id, nom, sous:[noms] }], lieux:[{ id, nom, diminue:'sorties'|'ventes'|'inventaire', transfertPar:[idEmployé], inventairePar:[idEmployé], frequence:'jour'|'semaine'|'mois' }] }
   - st_articles/{id}   = { nom, code, unite, famille, sousFamille, uAchat, conv, seuils:{ <lieu>:min }, prix (DA par unité de stock), fournisseur, actif, note, maj, par }
   - st_stock/{idArticle} = { q:{ <lieu>:quantité }, maj }   (tenu à jour dans le même envoi que chaque mouvement, par incrément : marche hors ligne)
   - st_mouvements/{id} = { date, art, lieu, q (+ entrée / − sortie, unité de stock), type:'reception'|'transfert'|'sortie'|'perte'|'inventaire'|'vente', vers, ref, note, pu, par, le }
   - st_inventaires/{id} = { date, lieu, lignes:[{ art, theo, compte, ecart }], valeurEcart, par, le }
   - st_ventes/{date_lieu} = { date, lieu, lignes:[{ art, q }], par, le }   (sortie automatique d'après les ventes de la caisse × fiches techniques)
   Accès : administrateur et droit « stocks » ; réglages et articles : administrateur ou droit « achats ». Préfixe : sk_ */
const SK = { started:false, cfg:{ familles:[], lieux:[] }, arts:[], stock:{}, mouv:[], onglet:'stock', lieu:'', fam:'', q:'', err:'' };
const SK_LIEUX_DEFAUT = [{ id:'cuisine', nom:'Cuisine', diminue:'ventes', transfertPar:[], inventairePar:[], frequence:'jour' },
  { id:'magasin', nom:'Magasin du resto', diminue:'sorties', transfertPar:[], inventairePar:[], frequence:'jour' },
  { id:'reserve', nom:'Réserve (chez le gérant)', diminue:'sorties', transfertPar:[], inventairePar:[], frequence:'jour' }];
const SK_DIMINUE = { sorties:'Par les sorties saisies + l\'inventaire', ventes:'Par les ventes (fiches techniques) + les pertes saisies', inventaire:'À l\'inventaire (l\'écart compte comme consommation)' };
const SK_TYPES = { reception:'Réception', transfert:'Transfert', sortie:'Sortie', perte:'Perte', inventaire:'Inventaire', vente:'Ventes (fiches)' };
const sk_lieux = ()=>(SK.cfg.lieux && SK.cfg.lieux.length) ? SK.cfg.lieux : SK_LIEUX_DEFAUT;
const sk_lieuNom = (id)=>(sk_lieux().find(l=>l.id === id) || { nom:id || '—' }).nom;
const sk_art = (id)=>SK.arts.find(a=>a.id === id);
const sk_q = (art, lieu)=>Number(((SK.stock[art] || {}).q || {})[lieu]) || 0;
const sk_peutRegl = ()=>op_isAdmin() || !!(session && session.permissions && session.permissions.achats);
const sk_fmt = (q, u)=>(Math.round(q * 1000) / 1000).toLocaleString('fr-FR') + ' ' + (u || '');
/* est-ce que la personne connectée est autorisée pour ce lieu (liste vide = le gérant seul, choix du 16/12) */
function sk_autorise(liste){
  if(op_isAdmin()) return true;
  if(!liste || !liste.length) return false;
  const eq = OP.equipe || [], nom = op_norm(session && session.displayName), u = session && session.username;
  return liste.some(id=>{ const e = eq.find(x=>x.id === id); return e && ((e.compte && e.compte === u) || op_norm(e.nom) === nom || (e.empCode && String(e.empCode) === String(session.empCode))); });
}

function sk_start(){ op_equipe(sk_render); sk_donnees(); sk_render(); }
/* écoute des données du stock (partagées avec la rubrique Achats) */
const sk_re = ()=>{ sk_render(); if(typeof ac_render === 'function') ac_render(); };
function sk_donnees(){
  if(SK.started) return;
  SK.started = true;
  const sk_render = sk_re;
  const er = (e)=>{ SK.err = (e && e.code) === 'permission-denied' ? 'Accès refusé (droit Stock)' : String(e && e.message || e); sk_render(); };
  db.collection('st_config').doc('reglages').onSnapshot(s=>{ SK.cfg = Object.assign({ familles:[], lieux:[] }, s.exists ? s.data() : {}); sk_render(); }, er);
  db.collection('st_articles').onSnapshot(s=>{ SK.arts = s.docs.map(d=>Object.assign({ id:d.id }, d.data())).sort((a, b)=>a.nom.localeCompare(b.nom, 'fr')); sk_render(); }, er);
  db.collection('st_stock').onSnapshot(s=>{ SK.stock = {}; s.docs.forEach(d=>{ SK.stock[d.id] = d.data(); }); sk_render(); }, er);
  const d = new Date(); d.setDate(d.getDate() - 30);
  db.collection('st_mouvements').where('date', '>=', toLocalISO(d)).onSnapshot(s=>{ SK.mouv = s.docs.map(x=>Object.assign({ id:x.id }, x.data())).sort((a, b)=>String(b.le).localeCompare(String(a.le))); sk_render(); }, er);
}
function sk_onglet(o){ SK.onglet = o; sk_render(); }
function sk_render(){
  const el = document.getElementById('sk-body'); if(!el || activeModule !== 'stocks') return;
  let h = op_onglets([['stock', '📦 Stock'], ['mouv', '🔁 Mouvements'], ['inv', '📋 Inventaire'], ['articles', '🏷️ Articles'], ...(op_isAdmin() ? [['reglages', '⚙️ Lieux et familles']] : [])], SK.onglet, 'sk_onglet');
  if(SK.err) h += `<div class="ticket" style="color:var(--rust)">${esc(SK.err)}</div>`;
  h += SK.onglet === 'stock' ? sk_vStock() : SK.onglet === 'mouv' ? sk_vMouv() : SK.onglet === 'inv' ? sk_vInv() : SK.onglet === 'articles' ? sk_vArts() : sk_vRegl();
  el.innerHTML = h;
}
const sk_filtre = ()=>SK.arts.filter(a=>a.actif !== false && (!SK.fam || a.famille === SK.fam) && (!SK.q || op_norm(a.nom + ' ' + (a.code || '')).includes(op_norm(SK.q))));
const sk_barreFiltre = ()=>`<div class="ticket" style="display:flex;gap:8px;flex-wrap:wrap"><input placeholder="🔎 Rechercher" value="${esc(SK.q)}" oninput="SK.q=this.value;clearTimeout(SK.t);SK.t=setTimeout(sk_render,300)" style="flex:1;min-width:160px">
  <select onchange="SK.fam=this.value;sk_render()"><option value="">Toutes les familles</option>${(SK.cfg.familles || []).map(f=>`<option value="${esc(f.nom)}" ${SK.fam === f.nom ? 'selected' : ''}>${esc(f.nom)}</option>`).join('')}</select></div>`;

/* ---------- stock par lieu ---------- */
function sk_vStock(){
  const L = sk_lieux(), arts = sk_filtre();
  const sous = arts.filter(a=>L.some(l=>{ const m = Number((a.seuils || {})[l.id]); return m > 0 && sk_q(a.id, l.id) < m; }));
  let h = '';
  if(sous.length) h += '<div class="ticket" style="border-color:var(--amber)"><div class="section-label" style="color:var(--amber)">⚠️ Sous le seuil</div>' + sous.map(a=>L.filter(l=>{ const m = Number((a.seuils || {})[l.id]); return m > 0 && sk_q(a.id, l.id) < m; }).map(l=>op_ligne(esc(a.nom) + ' · ' + esc(l.nom), sk_fmt(sk_q(a.id, l.id), a.unite) + ' / min ' + sk_fmt(a.seuils[l.id], a.unite))).join('')).join('') + '</div>';
  h += sk_barreFiltre();
  h += `<div class="ticket" style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn small" onclick="sk_mouvForm('transfert')">🔁 Transfert</button><button class="btn small ghost" onclick="sk_mouvForm('sortie')">➖ Sortie</button><button class="btn small rust" onclick="sk_mouvForm('perte')">🗑️ Perte</button></div>`;
  let val = 0;
  h += '<div class="ticket" style="padding:0;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:13px"><tr style="color:var(--ink-muted);text-align:right"><th style="padding:8px;text-align:left">Article</th>' + L.map(l=>`<th>${esc(l.nom)}</th>`).join('') + '<th style="padding-right:8px">Total</th></tr>';
  for(const a of arts){
    const t = L.reduce((s, l)=>s + sk_q(a.id, l.id), 0); val += t * (Number(a.prix) || 0);
    h += `<tr style="border-top:1px solid var(--line);text-align:right"><td style="padding:7px 8px;text-align:left"><b>${esc(a.nom)}</b><div class="stat-label">${esc([a.famille, a.sousFamille].filter(Boolean).join(' › '))}</div></td>` +
      L.map(l=>{ const q = sk_q(a.id, l.id), m = Number((a.seuils || {})[l.id]); return `<td style="${m > 0 && q < m ? 'color:var(--amber);font-weight:700' : q < 0 ? 'color:var(--rust)' : ''}">${q ? sk_fmt(q, '') : '<span class="stat-label">0</span>'}</td>`; }).join('') + `<td style="padding-right:8px"><b>${sk_fmt(t, a.unite)}</b></td></tr>`;
  }
  if(!arts.length) h += `<tr><td style="padding:8px" colspan="${L.length + 2}">Aucun article. Créez-les dans 🏷️ Articles.</td></tr>`;
  return h + `</table></div><div class="ticket">${op_ligne('Valeur du stock (au dernier prix d\'achat)', op_money(val), true)}</div>`;
}

/* ---------- mouvements : transfert, sortie, perte ---------- */
function sk_mouvForm(type){
  const L = sk_lieux(), lieux = L.filter(l=>type !== 'transfert' || sk_autorise(l.transfertPar));
  if(!lieux.length){ alert('Les transferts sont faits par le gérant (ou les personnes désignées dans les réglages du lieu).'); return; }
  SK.mf = { type, lignes:[{ art:'', q:'' }] };
  const dess = ()=>`<div class="section-label">${type === 'transfert' ? '🔁 Transfert entre lieux' : type === 'perte' ? '🗑️ Perte (jeté, abîmé, périmé)' : '➖ Sortie (consommation)'}</div>
    <div class="grid grid-2">${op_champ('sk-de', type === 'transfert' ? 'De' : 'Lieu', SK.mf.de || lieux[0].id, { liste:lieux.map(l=>[l.id, l.nom]) })}${type === 'transfert' ? op_champ('sk-vers', 'Vers', SK.mf.vers || (L.find(l=>l.id !== (SK.mf.de || lieux[0].id)) || L[0]).id, { liste:L.map(l=>[l.id, l.nom]) }) : op_champ('sk-date', 'Date', SK.mf.date || op_today(), { type:'date' })}</div>
    <datalist id="sk-arts">${SK.arts.filter(a=>a.actif !== false).map(a=>`<option value="${esc(a.nom)}">`).join('')}</datalist>
    ${SK.mf.lignes.map((l, i)=>{ const a = SK.arts.find(x=>x.nom === l.art); return `<div style="display:grid;grid-template-columns:1fr 110px 34px;gap:6px;margin-bottom:6px;align-items:center"><input list="sk-arts" placeholder="Article" value="${esc(l.art)}" onchange="SK.mf.lignes[${i}].art=this.value;sk_mfD()"><input inputmode="decimal" placeholder="Qté${a ? ' (' + esc(a.unite) + ')' : ''}" value="${esc(l.q)}" onchange="SK.mf.lignes[${i}].q=this.value"><button class="btn ghost small" onclick="SK.mf.lignes.splice(${i},1);sk_mfD()">✕</button></div>`; }).join('')}
    <button class="btn ghost small" onclick="SK.mf.lignes.push({art:'',q:''});sk_mfD()">+ Article</button>
    ${op_champ('sk-note', type === 'perte' ? 'Raison de la perte (obligatoire)' : 'Note', SK.mf.note || '')}
    <div style="display:flex;gap:8px;margin-top:8px"><button class="btn" onclick="sk_mouvOk()">Enregistrer</button><button class="btn ghost" onclick="op_fermer()">Annuler</button></div>`;
  SK.mfDess = dess; op_modal(dess());
}
function sk_mfD(){ const keep = { de:op_val('sk-de'), vers:op_val('sk-vers'), date:op_val('sk-date'), note:op_val('sk-note') }; Object.assign(SK.mf, keep); document.getElementById('op-modal').firstChild.innerHTML = SK.mfDess(); }
async function sk_mouvOk(){
  const t = SK.mf.type, de = op_val('sk-de'), vers = op_val('sk-vers'), date = op_val('sk-date') || op_today(), note = op_val('sk-note').trim();
  if(t === 'transfert' && de === vers){ alert('Choisissez deux lieux différents.'); return; }
  if(t === 'perte' && !note){ alert('Notez la raison de la perte.'); return; }
  const L = SK.mf.lignes.filter(l=>l.art || l.q).map(l=>({ a:SK.arts.find(x=>x.nom === l.art), q:op_num(l.q) }));
  if(!L.length || L.some(x=>!x.a || !(x.q > 0))){ alert('Chaque ligne : un article de la liste et une quantité.'); return; }
  const lignes = [];
  for(const x of L){
    if(t === 'transfert'){ lignes.push({ art:x.a.id, lieu:de, q:-x.q, vers }); lignes.push({ art:x.a.id, lieu:vers, q:x.q, de }); }
    else lignes.push({ art:x.a.id, lieu:de, q:-x.q });
  }
  try{ await sk_ecrireMouv(lignes, { type:t, date, note }); op_fermer(); }catch(e){ alert('Échec : ' + (e.code || e.message)); }
}
/* écrit des mouvements + met à jour st_stock dans le même envoi (incréments : marche hors ligne, sans conflit) */
async function sk_ecrireMouv(lignes, o){
  const FV = firebase.firestore.FieldValue, now = new Date().toISOString(), qui = op_qui();
  for(let i = 0; i < lignes.length; i += 200){
    const b = db.batch();
    for(const l of lignes.slice(i, i + 200)){
      const a = sk_art(l.art);
      b.set(db.collection('st_mouvements').doc(), Object.assign({ date:o.date || op_today(), art:l.art, lieu:l.lieu, q:l.q, type:o.type, note:o.note || '', ref:o.ref || '', pu:l.pu != null ? l.pu : (a && Number(a.prix)) || 0, par:qui, le:now }, l.vers ? { vers:l.vers } : {}, l.de ? { de:l.de } : {}));
      b.set(db.collection('st_stock').doc(l.art), { q:{ [l.lieu]:FV.increment(l.q) }, maj:now }, { merge:true });
    }
    await b.commit();
  }
}
function sk_vMouv(){
  const M = SK.mouv.filter(m=>!SK.lieu || m.lieu === SK.lieu).slice(0, 200);
  let h = `<div class="ticket" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><select onchange="SK.lieu=this.value;sk_render()"><option value="">Tous les lieux</option>${sk_lieux().map(l=>`<option value="${esc(l.id)}" ${SK.lieu === l.id ? 'selected' : ''}>${esc(l.nom)}</option>`).join('')}</select><span class="stat-label">30 derniers jours</span>
    <button class="btn small" onclick="sk_mouvForm('transfert')">🔁 Transfert</button><button class="btn small ghost" onclick="sk_mouvForm('sortie')">➖ Sortie</button><button class="btn small rust" onclick="sk_mouvForm('perte')">🗑️ Perte</button><button class="btn small ghost" onclick="sk_ventesForm()">🍣 Sortir les ventes du jour</button></div>`;
  h += '<div class="ticket" style="padding:0;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:13px"><tr style="color:var(--ink-muted);text-align:left"><th style="padding:8px">Date</th><th>Type</th><th>Article</th><th>Lieu</th><th style="text-align:right">Qté</th><th>Par</th></tr>';
  for(const m of M){ const a = sk_art(m.art) || { nom:m.art, unite:'' };
    h += `<tr style="border-top:1px solid var(--line)"><td style="padding:6px 8px">${op_date(m.date)}</td><td>${esc(SK_TYPES[m.type] || m.type)}</td><td>${esc(a.nom)}${m.note ? '<div class="stat-label">' + esc(m.note) + '</div>' : ''}</td><td>${esc(sk_lieuNom(m.lieu))}${m.vers ? ' → ' + esc(sk_lieuNom(m.vers)) : ''}</td><td style="text-align:right;color:${m.q < 0 ? 'var(--rust)' : 'var(--moss)'}">${m.q > 0 ? '+' : ''}${sk_fmt(m.q, a.unite)}</td><td>${esc(m.par)}</td></tr>`; }
  return h + (M.length ? '' : '<tr><td style="padding:8px" colspan="6">Aucun mouvement.</td></tr>') + '</table></div>';
}
/* sortie automatique des ventes d'un jour pour un lieu « diminue par les ventes » : ventes de la caisse × fiches techniques */
function sk_ventesForm(){
  const L = sk_lieux().filter(l=>l.diminue === 'ventes');
  if(!L.length){ alert('Aucun lieu n\'est réglé pour diminuer par les ventes (⚙️ Lieux et familles).'); return; }
  const h = new Date(); h.setDate(h.getDate() - 1);
  op_modal(`<div class="section-label">Sortir les ventes d'un jour</div><div class="stat-label">Calculé avec les fiches techniques. À faire une fois par jour et par lieu, après la clôture.</div>
    <div class="grid grid-2">${op_champ('sk-vj', 'Jour', toLocalISO(h), { type:'date' })}${op_champ('sk-vl', 'Lieu', L[0].id, { liste:L.map(l=>[l.id, l.nom]) })}</div>
    <div style="display:flex;gap:8px"><button class="btn" onclick="sk_ventesOk()">Calculer et sortir</button><button class="btn ghost" onclick="op_fermer()">Annuler</button></div><div id="sk-vres"></div>`);
}
async function sk_ventesOk(){
  const j = op_val('sk-vj'), lieu = op_val('sk-vl'), out = document.getElementById('sk-vres'), id = j + '_' + lieu;
  try{
    if((await db.collection('st_ventes').doc(id).get()).exists){ out.innerHTML = '<div class="stat-label" style="color:var(--amber)">Déjà fait pour ce jour et ce lieu.</div>'; return; }
    const [cs, fs] = await Promise.all([db.collection('pos_commandes').where('jour', '==', j).get(), db.collection('ft_fiches').get()]);
    const F = {}; fs.docs.forEach(d=>{ F[d.id] = d.data(); });
    const besoin = {}, sansArt = new Set(), sansFiche = new Set();
    cs.docs.forEach(d=>{ const c = d.data(); if(c.statut !== 'payee' || c.formation) return; (c.lignes || []).forEach(l=>{ if(l.statut === 'annule') return; const f = F[l.art]; if(!f || !(f.lignes || []).length){ sansFiche.add(l.nom); return; }
      f.lignes.forEach(x=>{ const a = SK.arts.find(y=>op_norm(y.nom) === op_norm(x.ing)); if(!a){ sansArt.add(x.ing); return; }
        const [bu, fx] = op_base(x.u), [ba, fa] = op_base(a.unite); if(bu !== ba){ sansArt.add(x.ing + ' (unité)'); return; }
        besoin[a.id] = (besoin[a.id] || 0) + (Number(l.qte) || 0) * Number(x.q) * fx / fa; }); }); });
    const lignes = Object.entries(besoin).map(([art, q])=>({ art, lieu, q:-Math.round(q * 1000) / 1000 }));
    if(!lignes.length){ out.innerHTML = '<div class="stat-label">Rien à sortir (pas de ventes avec fiche ce jour-là).</div>'; return; }
    await sk_ecrireMouv(lignes, { type:'vente', date:j, ref:id, note:'Ventes du ' + op_date(j) });
    await db.collection('st_ventes').doc(id).set({ date:j, lieu, lignes:lignes.map(l=>({ art:l.art, q:l.q })), par:op_qui(), le:new Date().toISOString() });
    out.innerHTML = `<div style="color:var(--moss);margin-top:8px">✅ ${lignes.length} articles sortis.</div>` + (sansArt.size ? `<div class="stat-label" style="color:var(--amber)">Ingrédients des fiches sans article de stock du même nom : ${esc([...sansArt].join(', '))}</div>` : '') + (sansFiche.size ? `<div class="stat-label">Plats vendus sans fiche : ${esc([...sansFiche].join(', '))}</div>` : '');
  }catch(e){ out.innerHTML = '<div style="color:var(--rust)">Échec : ' + esc(e.code || e.message) + '</div>'; }
}

/* ---------- inventaire ---------- */
function sk_vInv(){
  const L = sk_lieux().filter(l=>sk_autorise(l.inventairePar));
  if(!L.length) return '<div class="ticket">Vous n\'êtes pas désigné pour faire l\'inventaire.</div>';
  const lieu = SK.invLieu && L.some(l=>l.id === SK.invLieu) ? SK.invLieu : L[0].id; SK.invLieu = lieu;
  const l = L.find(x=>x.id === lieu), arts = sk_filtre();
  SK.inv = SK.inv && SK.inv.lieu === lieu ? SK.inv : { lieu, c:{} };
  let h = `<div class="ticket" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><select onchange="SK.invLieu=this.value;sk_render()">${L.map(x=>`<option value="${esc(x.id)}" ${x.id === lieu ? 'selected' : ''}>${esc(x.nom)}</option>`).join('')}</select>
    <span class="stat-label">Inventaire ${({ jour:'chaque jour', semaine:'chaque semaine', mois:'chaque mois' })[l.frequence] || ''} · ${esc(SK_DIMINUE[l.diminue] || '')}</span></div>` + sk_barreFiltre();
  h += '<div class="ticket" style="padding:0;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:13px"><tr style="color:var(--ink-muted);text-align:right"><th style="padding:8px;text-align:left">Article</th><th>Théorique</th><th>Compté</th><th style="padding-right:8px">Écart</th></tr>';
  for(const a of arts){
    const th = sk_q(a.id, lieu), c = SK.inv.c[a.id], e = c != null && c !== '' ? op_num(c) - th : null;
    h += `<tr style="border-top:1px solid var(--line);text-align:right"><td style="padding:6px 8px;text-align:left"><b>${esc(a.nom)}</b> <span class="stat-label">${esc(a.unite)}</span></td><td>${sk_fmt(th, '')}</td>
      <td><input inputmode="decimal" style="width:90px;text-align:right" value="${esc(c == null ? '' : c)}" onchange="SK.inv.c['${a.id}']=this.value;sk_render()"></td><td style="padding-right:8px;${e ? (e < 0 ? 'color:var(--rust)' : 'color:var(--moss)') : ''}">${e == null ? '' : (e > 0 ? '+' : '') + sk_fmt(e, '')}</td></tr>`;
  }
  h += '</table></div><div class="ticket"><div class="stat-label">Seuls les articles comptés sont enregistrés. Le stock du lieu prend la valeur comptée.</div><button class="btn" style="margin-top:8px" onclick="sk_invOk()">Valider l\'inventaire</button></div>';
  const hist = SK.invHist; if(!hist){ SK.invHist = []; db.collection('st_inventaires').orderBy('le', 'desc').limit(10).get().then(s=>{ SK.invHist = s.docs.map(d=>d.data()); sk_render(); }).catch(()=>{}); }
  else if(hist.length) h += '<div class="ticket"><div class="section-label">Derniers inventaires</div>' + hist.map(i=>op_ligne(op_date(i.date) + ' · ' + esc(sk_lieuNom(i.lieu)) + ' · ' + esc(i.par), (i.lignes || []).length + ' articles · écart ' + op_money(i.valeurEcart || 0))).join('') + '</div>';
  return h;
}
async function sk_invOk(){
  const lieu = SK.inv.lieu, ent = Object.entries(SK.inv.c).filter(([, v])=>v !== '' && op_num(v) != null);
  if(!ent.length){ alert('Aucun article compté.'); return; }
  if(!confirm('Valider l\'inventaire de ' + ent.length + ' article(s) pour « ' + sk_lieuNom(lieu) + ' » ?')) return;
  const lignes = [], mv = []; let val = 0;
  for(const [art, v] of ent){ const th = sk_q(art, lieu), c = op_num(v), e = Math.round((c - th) * 1000) / 1000, a = sk_art(art); lignes.push({ art, theo:th, compte:c, ecart:e }); val += e * ((a && Number(a.prix)) || 0); if(e) mv.push({ art, lieu, q:e }); }
  try{
    const ref = db.collection('st_inventaires').doc();
    if(mv.length) await sk_ecrireMouv(mv, { type:'inventaire', ref:ref.id, note:'Inventaire' });
    await ref.set({ date:op_today(), lieu, lignes, valeurEcart:Math.round(val), par:op_qui(), le:new Date().toISOString() });
    SK.inv = null; SK.invHist = null; alert('Inventaire enregistré.'); sk_render();
  }catch(e){ alert('Échec : ' + (e.code || e.message)); }
}

/* ---------- articles ---------- */
function sk_vArts(){
  let h = sk_barreFiltre() + (sk_peutRegl() ? '<div class="ticket"><button class="btn" onclick="sk_artForm()">+ Nouvel article</button></div>' : '');
  h += '<div class="ticket" style="padding:0;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:13px"><tr style="color:var(--ink-muted);text-align:left"><th style="padding:8px">Article</th><th>Famille</th><th>Unité</th><th>Achat</th><th style="text-align:right;padding-right:8px">Dernier prix</th></tr>';
  for(const a of SK.arts.filter(a=>(!SK.fam || a.famille === SK.fam) && (!SK.q || op_norm(a.nom).includes(op_norm(SK.q)))))
    h += `<tr style="border-top:1px solid var(--line);cursor:pointer;${a.actif === false ? 'opacity:.5' : ''}" onclick="${sk_peutRegl() ? `sk_artForm('${a.id}')` : ''}"><td style="padding:7px 8px"><b>${esc(a.nom)}</b>${a.code ? ' <span class="stat-label">' + esc(a.code) + '</span>' : ''}</td><td>${esc([a.famille, a.sousFamille].filter(Boolean).join(' › '))}</td><td>${esc(a.unite)}</td><td>${a.uAchat ? esc(a.uAchat) + (a.conv ? ' = ' + a.conv + ' ' + esc(a.unite) : '') : '—'}</td><td style="text-align:right;padding-right:8px">${a.prix ? op_money(a.prix) + '/' + esc(a.unite) : '—'}</td></tr>`;
  return h + '</table></div>';
}
function sk_artForm(id){
  const a = id ? sk_art(id) : { nom:'', unite:'kg', actif:true, seuils:{} }, F = SK.cfg.familles || [];
  const sous = (F.find(f=>f.nom === a.famille) || { sous:[] }).sous || [];
  op_modal(`<div class="section-label">${id ? 'Article' : 'Nouvel article'}</div>
    <div class="grid grid-2">${op_champ('ka-nom', 'Nom', a.nom)}${op_champ('ka-code', 'Code (facultatif)', a.code || '')}
    ${op_champ('ka-fam', 'Famille', a.famille || '', { liste:[['', '—']].concat(F.map(f=>[f.nom, f.nom])) })}${op_champ('ka-sf', 'Sous-famille', a.sousFamille || '', { liste:[['', '—']].concat(sous.map(s=>[s, s])) })}
    ${op_champ('ka-u', 'Unité de stock', a.unite || 'kg', { liste:['kg', 'g', 'L', 'cl', 'pièce', 'boîte', 'paquet', 'botte', 'bouteille', 'carton'].map(u=>[u, u]) })}${op_champ('ka-ua', 'Unité d\'achat (facultatif)', a.uAchat || '', { ph:'ex. carton, sac de 25 kg' })}
    ${op_champ('ka-conv', 'Une unité d\'achat = combien d\'unités de stock ?', a.conv || '', { type:'number' })}${op_champ('ka-prix', 'Prix par unité de stock (DA)', a.prix || '', { type:'number' })}</div>
    <div class="section-label" style="margin-top:4px">Seuil minimum par lieu (alerte)</div><div class="grid grid-2">${sk_lieux().map(l=>op_champ('ka-s-' + l.id, l.nom, (a.seuils || {})[l.id] || '', { type:'number' })).join('')}</div>
    ${op_champ('ka-note', 'Note', a.note || '')}<label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" id="ka-actif" ${a.actif !== false ? 'checked' : ''}> Article utilisé (décocher pour le masquer)</label>
    <div style="display:flex;gap:8px;margin-top:8px"><button class="btn" onclick="sk_artOk('${id || ''}')">Enregistrer</button><button class="btn ghost" onclick="op_fermer()">Annuler</button></div>`);
  document.getElementById('ka-fam').onchange = function(){ const s = (F.find(f=>f.nom === this.value) || { sous:[] }).sous || []; document.getElementById('ka-sf').innerHTML = '<option value="">—</option>' + s.map(x=>`<option>${esc(x)}</option>`).join(''); };
}
async function sk_artOk(id){
  const nom = op_val('ka-nom').trim(); if(!nom){ alert('Nom ?'); return; }
  if(SK.arts.some(a=>a.id !== id && op_norm(a.nom) === op_norm(nom))){ alert('Un article porte déjà ce nom.'); return; }
  const seuils = {}; sk_lieux().forEach(l=>{ const v = op_num(op_val('ka-s-' + l.id)); if(v > 0) seuils[l.id] = v; });
  const v = { nom, code:op_val('ka-code'), famille:op_val('ka-fam'), sousFamille:op_val('ka-sf'), unite:op_val('ka-u'), uAchat:op_val('ka-ua'), conv:op_num(op_val('ka-conv')), prix:op_num(op_val('ka-prix')), seuils, note:op_val('ka-note'), actif:!!op_val('ka-actif'), maj:new Date().toISOString(), par:op_qui() };
  try{ await (id ? db.collection('st_articles').doc(id).set(v, { merge:true }) : db.collection('st_articles').add(v)); op_fermer(); }catch(e){ alert('Échec : ' + (e.code || e.message)); }
}

/* ---------- réglages : lieux et familles (administrateur) ---------- */
function sk_vRegl(){
  if(!SK.re) SK.re = JSON.parse(JSON.stringify({ lieux:sk_lieux(), familles:SK.cfg.familles || [], achatsActifs:!!SK.cfg.achatsActifs }));
  const eq = OP.equipe || [], R = SK.re;
  const choixEq = (li, champ)=>`<div style="display:flex;flex-wrap:wrap;gap:4px">${eq.map(e=>`<label style="font-size:12px;border:1px solid var(--line);border-radius:12px;padding:3px 8px"><input type="checkbox" ${(R.lieux[li][champ] || []).includes(e.id) ? 'checked' : ''} onchange="sk_reTog(${li},'${champ}','${esc(e.id)}',this.checked)"> ${esc(e.nom)}</label>`).join('') || '<span class="stat-label">Liste des employés pas encore reçue du logiciel.</span>'}</div><div class="stat-label">Personne de coché = le gérant seul.</div>`;
  let h = '<div class="ticket"><div class="section-label">Lieux de stockage</div>';
  R.lieux.forEach((l, i)=>{ h += `<div style="border:1px solid var(--line);border-radius:12px;padding:10px;margin-bottom:10px"><div style="display:flex;gap:6px"><input value="${esc(l.nom)}" onchange="SK.re.lieux[${i}].nom=this.value" style="flex:1"><button class="btn ghost small" onclick="if(confirm('Retirer ce lieu ?')){SK.re.lieux.splice(${i},1);sk_render()}">✕</button></div>
    <div class="field" style="margin-top:8px"><label>Comment le stock diminue</label><select onchange="SK.re.lieux[${i}].diminue=this.value">${Object.entries(SK_DIMINUE).map(([k, t])=>`<option value="${k}" ${l.diminue === k ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
    <div class="field"><label>Inventaire</label><select onchange="SK.re.lieux[${i}].frequence=this.value">${[['jour', 'Chaque jour'], ['semaine', 'Chaque semaine'], ['mois', 'Chaque mois']].map(([k, t])=>`<option value="${k}" ${l.frequence === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
    <div class="field"><label>Qui fait les transferts depuis ce lieu</label>${choixEq(i, 'transfertPar')}</div><div class="field"><label>Qui fait l'inventaire</label>${choixEq(i, 'inventairePar')}</div></div>`; });
  h += `<button class="btn ghost small" onclick="SK.re.lieux.push({id:'l'+uid(),nom:'Nouveau lieu',diminue:'sorties',transfertPar:[],inventairePar:[],frequence:'semaine'});sk_render()">+ Lieu</button></div>`;
  h += `<div class="ticket"><div class="section-label">Achats et rentabilité</div><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" ${R.achatsActifs ? 'checked' : ''} onchange="SK.re.achatsActifs=this.checked"> Achats en service : la rentabilité compte les réceptions (Achats) et plus les achats notés dans Dépenses</label><div class="stat-label">À cocher le jour où l'on arrête de noter les achats dans Dépenses (pas de double comptage).</div></div>`;
  h += '<div class="ticket"><div class="section-label">Familles et sous-familles</div>' + R.familles.map((f, i)=>`<div style="display:grid;grid-template-columns:1fr 2fr 34px;gap:6px;margin-bottom:6px"><input value="${esc(f.nom)}" placeholder="Famille" onchange="SK.re.familles[${i}].nom=this.value"><input value="${esc((f.sous || []).join(', '))}" placeholder="Sous-familles, séparées par des virgules" onchange="SK.re.familles[${i}].sous=this.value.split(',').map(x=>x.trim()).filter(Boolean)"><button class="btn ghost small" onclick="SK.re.familles.splice(${i},1);sk_render()">✕</button></div>`).join('') +
    '<button class="btn ghost small" onclick="SK.re.familles.push({id:uid(),nom:\'\',sous:[]});sk_render()">+ Famille</button></div>';
  return h + '<div style="display:flex;gap:8px"><button class="btn" onclick="sk_reOk()">Enregistrer</button><button class="btn ghost" onclick="SK.re=null;sk_render()">Annuler les changements</button></div>';
}
function sk_reTog(i, champ, id, on){ const l = SK.re.lieux[i]; l[champ] = (l[champ] || []).filter(x=>x !== id); if(on) l[champ].push(id); }
async function sk_reOk(){
  const lieux = SK.re.lieux.filter(l=>String(l.nom).trim()), familles = SK.re.familles.filter(f=>String(f.nom).trim());
  try{ await db.collection('st_config').doc('reglages').set({ lieux, familles, achatsActifs:!!SK.re.achatsActifs, maj:new Date().toISOString(), par:op_qui() }); SK.re = null; alert('Enregistré'); sk_render(); }catch(e){ alert('Échec : ' + (e.code || e.message)); }
}
