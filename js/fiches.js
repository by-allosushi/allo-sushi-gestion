/* Allo Sushi Gestion — rubrique « Fiches techniques & food cost ».
   Pour chaque plat de la carte du logiciel (pos_carte/carte) : ingrédients et quantités → coût, food cost %, marge.
   Prix des ingrédients : dernier achat dans Dépenses (automatique) ou prix saisi à la main.
   Données : ft_fiches/{idPlat} = { nom, lignes:[{ ing, q, u }], note, maj, par }
             ft_config/reglages = { objectif (% food cost visé, réglé par le gérant), prix:{ <ingrédient normalisé>:{ pu, u, maj } } }
   Accès : administrateur et droit « fiches ». Préfixe : ft_ */
const FT = { started:false, carte:null, fiches:{}, cfg:{}, prix:{}, onglet:'plats', sel:null, cat:'', err:'', ventes:null };

function ft_start(){
  if(FT.started){ ft_render(); return; }
  FT.started = true;
  db.collection('pos_carte').doc('carte').onSnapshot(s=>{ FT.carte = s.exists ? s.data() : { cats:[], arts:[] }; ft_render(); }, e=>{ FT.err = 'Carte : ' + (e.code || e.message); ft_render(); });
  db.collection('ft_fiches').onSnapshot(s=>{ FT.fiches = {}; s.docs.forEach(d=>{ FT.fiches[d.id] = d.data(); }); ft_render(); }, e=>{ FT.err = 'Fiches : ' + (e.code || e.message); ft_render(); });
  db.collection('ft_config').doc('reglages').onSnapshot(s=>{ FT.cfg = s.exists ? s.data() : {}; ft_render(); }, ()=>{});
  op_prixAchats().then(m=>{ FT.prix = m; ft_render(); });
}
const ft_arts = ()=>((FT.carte && FT.carte.arts) || []).filter(a=>!a.supprime && a.actif !== false);
const ft_cats = ()=>((FT.carte && FT.carte.cats) || []);
const ft_ingredients = ()=>{ const s = new Set(); Object.values(FT.prix).forEach(p=>s.add(p.nom)); (typeof dp_cfg !== 'undefined' ? (dp_cfg.ingredients || []) : []).forEach(i=>s.add(i.n || i)); Object.values(FT.fiches).forEach(f=>(f.lignes || []).forEach(l=>s.add(l.ing))); return [...s].filter(Boolean).sort((a, b)=>a.localeCompare(b, 'fr')); };

/* prix d'un ingrédient par unité de base : prix à la main (réglages) sinon dernier achat */
function ft_pu(ing){
  const k = op_norm(ing), m = (FT.cfg.prix || {})[k];
  if(m && m.pu > 0) return { pu:m.pu, u:m.u, src:'main' };
  const a = FT.prix[k]; return a ? { pu:a.pu, u:a.u, src:'achat', date:a.date } : null;
}
/* coût d'une fiche ; manque = ingrédients sans prix ou d'unité incompatible */
function ft_cout(f){
  let cout = 0; const manque = [];
  for(const l of (f && f.lignes) || []){
    const q = op_num(l.q); if(!q) continue;
    const [bu, fx] = op_base(l.u), p = ft_pu(l.ing);
    if(!p || p.u !== bu){ manque.push(l.ing); continue; }
    cout += q * fx * p.pu;
  }
  return { cout, manque };
}
const ft_objectif = ()=>Number(FT.cfg.objectif) || 0;
function ft_couleur(pct){ const o = ft_objectif(); if(!o || pct == null) return ''; return pct <= o ? 'color:var(--moss)' : pct <= o + 5 ? 'color:var(--amber)' : 'color:var(--rust)'; }

function ft_onglet(o){ FT.onglet = o; FT.sel = null; ft_render(); }
function ft_render(){
  const el = document.getElementById('ft-body'); if(!el || activeModule !== 'fiches') return;
  let h = op_onglets([['plats', '📋 Fiches des plats'], ['ingredients', '🥬 Prix des ingrédients'], ['conso', '📉 Consommation théorique'], ...(op_isAdmin() ? [['reglages', '⚙️ Réglages']] : [])], FT.onglet, 'ft_onglet');
  if(FT.err) h += `<div class="ticket" style="color:var(--rust)">${esc(FT.err)}</div>`;
  if(OP_PRIX.err) h += `<div class="ticket stat-label">${esc(OP_PRIX.err)} Saisissez les prix dans « Prix des ingrédients ».</div>`;
  if(!FT.carte) h += '<div class="ticket">Chargement de la carte…</div>';
  else if(FT.onglet === 'plats') h += ft_vPlats();
  else if(FT.onglet === 'ingredients') h += ft_vIng();
  else if(FT.onglet === 'conso') h += ft_vConso();
  else h += ft_vRegl();
  el.innerHTML = h;
}

function ft_vPlats(){
  const arts = ft_arts().filter(a=>!FT.cat || a.cat === FT.cat), o = ft_objectif();
  let tot = 0, nb = 0, sans = 0;
  const rows = arts.map(a=>{
    const f = FT.fiches[a.id], c = f ? ft_cout(f) : null, prix = Number(a.prix) || 0;
    const pct = c && prix && !c.manque.length ? c.cout * 100 / prix : null;   // incomplet : pas de % (ce serait trompeur)
    if(!f || !(f.lignes || []).length) sans++; else if(pct != null){ tot += pct; nb++; }
    return { a, f, c, prix, pct };
  }).sort((x, y)=>(y.pct == null ? -1 : y.pct) - (x.pct == null ? -1 : x.pct));
  let h = `<div class="ticket"><div style="display:flex;gap:18px;flex-wrap:wrap">
    <div><div class="stat-label">Plats sans fiche</div><b style="font-size:1.3em">${sans} / ${arts.length}</b></div>
    <div><div class="stat-label">Food cost moyen</div><b style="font-size:1.3em;${ft_couleur(nb ? tot / nb : null)}">${nb ? (tot / nb).toFixed(1) + ' %' : '—'}</b></div>
    <div><div class="stat-label">Objectif</div><b style="font-size:1.3em">${o ? o + ' %' : 'à régler'}</b></div></div>
    <div style="margin-top:10px"><select onchange="FT.cat=this.value;ft_render()"><option value="">Toutes les catégories</option>${ft_cats().map(c=>`<option value="${esc(c.id)}" ${FT.cat === c.id ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}</select></div></div>`;
  h += '<div class="ticket" style="padding:0;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:13.5px"><tr style="text-align:left;color:var(--ink-muted)"><th style="padding:8px">Plat</th><th>Prix</th><th>Coût</th><th>Food cost</th><th>Marge</th></tr>';
  for(const r of rows){
    const fait = r.f && (r.f.lignes || []).length;
    h += `<tr style="border-top:1px solid var(--line);cursor:pointer" onclick="ft_editer('${esc(r.a.id)}')"><td style="padding:8px"><b>${esc(r.a.nom)}</b>${fait ? '' : ' <span class="stat-label" style="color:var(--amber)">· pas de fiche</span>'}${r.c && r.c.manque.length ? ' <span class="stat-label" style="color:var(--amber)">· prix manquant : ' + esc(r.c.manque.join(', ')) + '</span>' : ''}</td>
      <td>${op_money(r.prix)}</td><td>${fait ? op_money(r.c.cout) : '—'}</td><td style="${ft_couleur(r.pct)}"><b>${fait && r.pct != null ? r.pct.toFixed(1) + ' %' : fait ? '<span class="stat-label">incomplet</span>' : '—'}</b></td><td>${fait ? op_money(r.prix - r.c.cout) : '—'}</td></tr>`;
  }
  return h + '</table></div>';
}

/* édition d'une fiche */
function ft_editer(id){
  const a = ft_arts().find(x=>x.id === id); if(!a) return;
  const f = JSON.parse(JSON.stringify(FT.fiches[id] || { lignes:[] }));
  if(!f.lignes.length) f.lignes.push({ ing:'', q:'', u:'g' });
  FT.edit = { id, nom:a.nom, prix:Number(a.prix) || 0, f };
  ft_dessinerEdit();
}
function ft_dessinerEdit(){
  const E = FT.edit, c = ft_cout(E.f), pct = E.prix && !c.manque.length ? c.cout * 100 / E.prix : null;
  const unites = ['g', 'kg', 'ml', 'cl', 'L', 'pièce'];
  let h = `<div class="section-label">Fiche technique</div><h3 style="margin:0 0 4px">${esc(E.nom)}</h3><div class="stat-label">Prix de vente ${op_money(E.prix)} · pour 1 portion</div>
    <datalist id="ft-ings">${ft_ingredients().map(n=>`<option value="${esc(n)}">`).join('')}</datalist><div style="margin-top:10px">`;
  E.f.lignes.forEach((l, i)=>{
    const p = l.ing ? ft_pu(l.ing) : null, [bu, fx] = op_base(l.u), q = op_num(l.q);
    const val = p && q && p.u === bu ? q * fx * p.pu : null;
    h += `<div style="display:grid;grid-template-columns:1fr 80px 80px 90px 30px;gap:6px;align-items:center;margin-bottom:6px">
      <input list="ft-ings" value="${esc(l.ing)}" placeholder="Ingrédient" onchange="FT.edit.f.lignes[${i}].ing=this.value;ft_dessinerEdit()">
      <input value="${esc(l.q)}" inputmode="decimal" placeholder="Qté" onchange="FT.edit.f.lignes[${i}].q=this.value;ft_dessinerEdit()">
      <select onchange="FT.edit.f.lignes[${i}].u=this.value;ft_dessinerEdit()">${unites.map(u=>`<option ${u === l.u ? 'selected' : ''}>${u}</option>`).join('')}</select>
      <span class="stat-label" style="text-align:right">${val != null ? op_money(val) : (l.ing ? (p ? 'unité ≠ achat (' + p.u + ')' : 'sans prix') : '')}</span>
      <button class="btn ghost small" onclick="FT.edit.f.lignes.splice(${i},1);ft_dessinerEdit()">✕</button></div>`;
  });
  h += `<button class="btn ghost small" onclick="FT.edit.f.lignes.push({ing:'',q:'',u:'g'});ft_dessinerEdit()">+ Ingrédient</button></div>
    ${op_champ('ft-note', 'Note (préparation, dressage)', E.f.note, { zone:2 })}
    <div style="margin:8px 0">${op_ligne('Coût de la portion', op_money(c.cout), true)}${op_ligne('Food cost', pct != null ? '<span style="' + ft_couleur(pct) + '">' + pct.toFixed(1) + ' %</span>' : '—')}${op_ligne('Marge', op_money(E.prix - c.cout))}</div>
    ${c.manque.length ? `<div class="stat-label" style="color:var(--amber)">Sans prix (ou unité différente de l'achat) : ${esc(c.manque.join(', '))}. Réglez-les dans « Prix des ingrédients ».</div>` : ''}
    <div style="display:flex;gap:8px;margin-top:12px"><button class="btn" onclick="ft_enregistrer()">Enregistrer</button><button class="btn ghost" onclick="op_fermer()">Fermer</button></div>`;
  const m = document.getElementById('op-modal');
  if(m) m.firstChild.innerHTML = h; else op_modal(h);
}
async function ft_enregistrer(){
  const E = FT.edit; E.f.note = op_val('ft-note');
  const lignes = E.f.lignes.filter(l=>String(l.ing).trim() && op_num(l.q)).map(l=>({ ing:String(l.ing).trim(), q:op_num(l.q), u:l.u }));
  try{ await db.collection('ft_fiches').doc(E.id).set({ nom:E.nom, lignes, note:E.f.note || '', maj:new Date().toISOString(), par:op_qui() }); op_fermer(); }
  catch(e){ alert('Échec : ' + (e.code || e.message)); }
}

/* prix des ingrédients : dernier achat (auto) ou prix à la main */
function ft_vIng(){
  const ings = ft_ingredients();
  let h = '<div class="ticket"><div class="stat-label">Prix par gramme, millilitre ou pièce. Le dernier achat noté dans Dépenses est pris automatiquement ; vous pouvez saisir un prix à la main (il passe avant).</div></div>';
  h += '<div class="ticket" style="padding:0;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:13.5px"><tr style="text-align:left;color:var(--ink-muted)"><th style="padding:8px">Ingrédient</th><th>Dernier achat</th><th>Prix à la main</th><th></th></tr>';
  for(const n of ings){
    const k = op_norm(n), a = FT.prix[k], m = (FT.cfg.prix || {})[k];
    const aff = (p, u)=>p >= 1 ? p.toFixed(2) + ' DA/' + u : (p * 1000).toFixed(1) + ' DA/' + (u === 'g' ? 'kg' : u === 'ml' ? 'L' : '1000 ' + u);
    h += `<tr style="border-top:1px solid var(--line)"><td style="padding:8px"><b>${esc(n)}</b></td><td>${a ? aff(a.pu, a.u) + ' <span class="stat-label">(' + op_date(a.date) + ')</span>' : '—'}</td><td>${m && m.pu > 0 ? aff(m.pu, m.u) : '—'}</td>
      <td>${op_isAdmin() ? `<button class="btn ghost small" onclick="ft_prixMain('${esc(k)}','${esc(n).replace(/'/g, '&#39;')}')">✎</button>` : ''}</td></tr>`;
  }
  return h + '</table></div>';
}
function ft_prixMain(k, nom){
  const m = (FT.cfg.prix || {})[k] || {};
  op_modal(`<div class="section-label">Prix à la main</div><h3 style="margin:0 0 10px">${esc(nom)}</h3>
    ${op_champ('ft-pm-prix', 'Prix (DA)', m.saisi || '', { type:'number' })}${op_champ('ft-pm-u', 'Pour', m.pour || 'kg', { liste:[['kg', '1 kg'], ['g', '1 g'], ['L', '1 litre'], ['pièce', '1 pièce']] })}
    <div class="stat-label">Laissez vide pour revenir au dernier achat.</div>
    <div style="display:flex;gap:8px;margin-top:12px"><button class="btn" onclick="ft_prixMainOk('${esc(k)}')">Enregistrer</button><button class="btn ghost" onclick="op_fermer()">Annuler</button></div>`);
}
async function ft_prixMainOk(k){
  const p = op_num(op_val('ft-pm-prix')), pour = op_val('ft-pm-u'), [bu, fx] = op_base(pour);
  const v = p > 0 ? { pu:p / fx, u:bu, saisi:p, pour, maj:new Date().toISOString(), par:op_qui() } : firebase.firestore.FieldValue.delete();
  try{ await db.collection('ft_config').doc('reglages').set({ prix:{ [k]:v } }, { merge:true }); op_fermer(); }catch(e){ alert('Échec : ' + (e.code || e.message)); }
}

/* consommation théorique : ventes de la période (commandes de la caisse) × fiches */
async function ft_calcConso(){
  const du = op_val('ft-du'), au = op_val('ft-au'); if(!du || !au) return;
  FT.ventes = { du, au, charge:true }; ft_render();
  try{
    const s = await db.collection('pos_commandes').where('jour', '>=', du).where('jour', '<=', au).get();
    const qte = {};
    s.docs.forEach(d=>{ const c = d.data(); if(c.statut !== 'payee' || c.formation) return; (c.lignes || []).forEach(l=>{ if(l.statut === 'annule') return; qte[l.art] = (qte[l.art] || 0) + (Number(l.qte) || 0); }); });
    FT.ventes = { du, au, qte, nbCmd:s.size };
  }catch(e){ FT.ventes = { du, au, err:(e.code || e.message) }; }
  ft_render();
}
function ft_vConso(){
  const V = FT.ventes || {}, d = new Date(); d.setDate(d.getDate() - 6);
  let h = `<div class="ticket"><div class="stat-label">Ce qui aurait dû être consommé d'après les ventes de la caisse et les fiches techniques. À comparer avec vos achats et votre inventaire.</div>
    <div class="grid grid-2" style="margin-top:8px">${op_champ('ft-du', 'Du', V.du || toLocalISO(d), { type:'date' })}${op_champ('ft-au', 'Au', V.au || op_today(), { type:'date' })}</div><button class="btn" onclick="ft_calcConso()">Calculer</button></div>`;
  if(V.charge) return h + '<div class="ticket">Calcul…</div>';
  if(V.err) return h + `<div class="ticket" style="color:var(--rust)">${esc(V.err)}</div>`;
  if(!V.qte) return h;
  const besoin = {}, sansFiche = [];
  for(const [art, q] of Object.entries(V.qte)){
    const f = FT.fiches[art]; if(!f || !(f.lignes || []).length){ const a = ft_arts().find(x=>x.id === art); sansFiche.push((a ? a.nom : art) + ' ×' + q); continue; }
    for(const l of f.lignes){ const [bu, fx] = op_base(l.u), k = l.ing + '|' + bu; besoin[k] = (besoin[k] || 0) + q * op_num(l.q) * fx; }
  }
  h += `<div class="ticket"><div class="section-label">${V.nbCmd} commandes · ${op_date(V.du)} → ${op_date(V.au)}</div>`;
  let tot = 0;
  for(const [k, q] of Object.entries(besoin).sort()){
    const [ing, bu] = k.split('|'), p = ft_pu(ing), val = p && p.u === bu ? q * p.pu : null; if(val) tot += val;
    const aff = bu === 'g' && q >= 1000 ? (q / 1000).toFixed(2) + ' kg' : bu === 'ml' && q >= 1000 ? (q / 1000).toFixed(2) + ' L' : Math.round(q) + ' ' + bu;
    h += op_ligne(esc(ing), aff + (val ? ' · ' + op_money(val) : ''));
  }
  h += op_ligne('Coût matière théorique', op_money(tot), true) + '</div>';
  if(sansFiche.length) h += `<div class="ticket stat-label" style="color:var(--amber)">Vendus sans fiche technique (non comptés) : ${esc(sansFiche.join(', '))}</div>`;
  return h;
}

function ft_vRegl(){
  return `<div class="ticket">${op_champ('ft-obj', 'Objectif de food cost (%)', FT.cfg.objectif || '', { type:'number', ph:'ex. 30' })}
    <div class="stat-label">Les plats au-dessus s'affichent en orange (jusqu'à +5 points) puis en rouge.</div>
    <button class="btn" style="margin-top:10px" onclick="ft_reglOk()">Enregistrer</button></div>`;
}
async function ft_reglOk(){
  const o = op_num(op_val('ft-obj'));
  try{ await db.collection('ft_config').doc('reglages').set({ objectif:o || null }, { merge:true }); alert('Enregistré'); }catch(e){ alert('Échec : ' + (e.code || e.message)); }
}
