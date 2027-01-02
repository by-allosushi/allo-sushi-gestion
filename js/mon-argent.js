/* Allo Sushi Gestion — Carnet « Mon argent » : Solde, Dettes, Prêts (privé, compte soufyane).
   Documents de dettes_perso :
   - kind:'avoir'  { nom, devise, montant, maj }   un endroit (CCP, RedotPay, Paysera, espèces…) et son solde
   - kind:'mvt'    { type, sens:±1, personne, montant, devise, compteId, compteNom, effet, date, note }
                   effet:false = le solde n'a pas été touché
   - sans kind     anciennes lignes de dettes / emprunts, toujours comptées */
const MA_TYPES = {
  emprunte:  { sens:+1, nom:'Dette' },
  rembourse: { sens:-1, nom:'Remboursement' },
  prete:     { sens:-1, nom:'Prêt' },
  recu:      { sens:+1, nom:'Remboursement reçu' },
  autre_in:  { sens:+1, nom:'Entrée' },
  autre_out: { sens:-1, nom:'Sortie' },
  invest:    { sens:-1, nom:'Investissement' },          // anciens, repris dans la rubrique Investissement
  retour:    { sens:+1, nom:'Retour d’investissement' }
};
const MA_DEV = ['DZD','EUR'];
const MA_LIEUX = ['CCP','RedotPay','Paysera','Espèces'];
const MA_VUES = {
  dettes:{ ouvre:'emprunte', paye:'rembourse', anciens:'dette',   bouton:'+ Nouvelle dette',         total:'Je dois',    c:'var(--rust)',         ouSaisie:'Où va l’argent reçu ?',  ouPaye:'D’où sort l’argent ?' },
  prets: { ouvre:'prete',    paye:'recu',      anciens:'emprunt', bouton:'+ Nouveau prêt',   action:'On me rembourse',    total:'On me doit', c:'#22C55E', ouSaisie:'D’où sort l’argent ?',   ouPaye:'Où va l’argent reçu ?' }
};
let carnet_onglet = 'argent';
const ma = { vue:'solde', step:'main', type:null, f:{}, compte:'', error:'', busy:false, noms:[] };

/* ---------- données ---------- */
function ma_parDevise(fn){ // n'affiche les euros que s'il y en a
  const out = MA_DEV.map(dv=>[dv, fn(dv)]).filter(x=>x[0] === 'DZD' || Math.abs(x[1]) > 0.005);
  return out.map(x=>(x[1] < -0.005 ? '− ' : '') + dt_fmt(x[1], x[0])).join(' · ');
}
function ma_tri(l){ return l.sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')) || String(b.creeLe||'').localeCompare(String(a.creeLe||''))); }
// lignes de la rubrique Dettes ou Prêts
function ma_lignes(vue){
  const v = MA_VUES[vue];
  return ma_tri(dt_mvts.filter(m=>m.type === v.ouvre || m.type === v.paye)
    .concat(dt_dettes.filter(d=>d.type === v.anciens).map(d=>({ ...d, ancienneLigne:true }))));
}
function ma_reste(lignes, vue, dv){
  return lignes.filter(l=>l.devise === dv).reduce((s,l)=>s + (l.type === MA_VUES[vue].paye ? -1 : 1) * (Number(l.montant) || 0), 0);
}
function ma_personnes(lignes){
  const vus = new Map();
  lignes.forEach(l=>{ const k = dt_norm(l.personne); if(k && !vus.has(k)) vus.set(k, String(l.personne).trim()); });
  return Array.from(vus.values()).sort((a,b)=>a.localeCompare(b));
}
function ma_resteDe(vue, nom, dv){ return ma_reste(ma_lignes(vue).filter(x=>dt_norm(x.personne) === dt_norm(nom)), vue, dv); }
function ma_noms(){ return ma_personnes(ma_lignes('dettes').concat(ma_lignes('prets'))); }
function ma_comptes(dv){ return dt_avoirs.filter(a=>a.devise === dv).sort((a,b)=>String(a.nom).localeCompare(String(b.nom))); }

/* ---------- affichage ---------- */
const ma_btn = (txt, clic, c, bg)=>`<button type="button" onclick="${clic}" style="min-height:52px;width:100%;border-radius:10px;border:1.5px solid ${c};background:${bg};color:${c === bg ? '#fff' : c};font-weight:700;font-size:15px;cursor:pointer;">${txt}</button>`;
function ma_ligneHtml(l, titre, color, signe){
  const sub = [fmtDateShort(l.date), l.effet ? l.compteNom : '', l.note].filter(Boolean).join(' · ');
  return `<div class="movement-row"><div><div>${dt_e(titre)}</div><div class="sub">${dt_e(sub)}</div></div>
    <div style="display:flex;align-items:center;gap:6px;"><b class="mono" style="color:${color};white-space:nowrap;">${signe}${dt_fmt(l.montant, l.devise)}</b>
    <button class="x-btn" aria-label="Supprimer" onclick="ma_delete('${l.id}')">✕</button></div></div>`;
}
const ma_rembBtn = (vue)=>vue === 'dettes'
  ? ma_btn('✓ Remboursement', "ma_open('rembourse')", '#22C55E', '#0F2A1A')
  : ma_btn('✓ Remboursement', "ma_open('recu')", '#F87171', '#2A0F13');
// bilan : solde physique + ce qu'on me doit − ce que je dois = solde final
function ma_bilanHtml(){
  const physique = dt_avoirTotals(), dettes = ma_lignes('dettes'), prets = ma_lignes('prets');
  const montant = (n, dv)=>(n < -0.005 ? '− ' : '') + dt_fmt(n, dv);
  const ligne = (nom, val, color)=>`<div class="row-between" style="gap:8px;padding:8px 0;border-top:1px solid var(--line);font-size:15px;"><span>${nom}</span><b class="mono" style="color:${color};white-space:nowrap;">${val}</b></div>`;
  return MA_DEV.map(dv=>{
    const p = physique[dv] || 0, r = ma_reste(prets, 'prets', dv), d = ma_reste(dettes, 'dettes', dv);
    if(dv !== 'DZD' && !p && !r && !d) return '';
    const final = p + r - d;
    return `<div class="ticket" style="border-color:#60A5FA;"><div class="section-label" style="margin-bottom:4px;">Bilan en ${dv === 'DZD' ? 'dinars' : 'euros'}</div>
      ${ligne('Solde physique', montant(p, dv), '#FBBF24')}${ligne('+ Prêts (on me doit)', montant(r, dv), '#22C55E')}${ligne('− Dettes (je dois)', montant(d, dv), '#F87171')}
      <div style="border-top:2px solid #60A5FA;padding-top:8px;"><div class="section-label" style="margin-bottom:4px;">Solde final</div><div class="mono" style="font-size:24px;font-weight:700;color:#60A5FA;">${montant(final, dv)}</div></div></div>`;
  }).join('');
}
function ma_soldeHtml(){
  const t = dt_avoirTotals();
  const bloc = (dv, titre, color)=>`<div class="ticket"><div class="section-label" style="margin-bottom:4px;">${titre}</div>
    <div class="mono" style="font-size:24px;font-weight:700;color:${color};margin-bottom:6px;">${t[dv] < 0 ? '− ' : ''}${dt_fmt(t[dv], dv)}</div>
    ${ma_comptes(dv).map(a=>`<button type="button" onclick="ma_compteVoir('${a.id}')" class="row-between" style="width:100%;gap:8px;min-height:48px;background:none;border:0;border-top:1px solid var(--line);color:var(--ink);font-size:15px;cursor:pointer;padding:0;"><span>${dt_e(a.nom)}</span><b class="mono" style="white-space:nowrap;">${a.montant < 0 ? '− ' : ''}${dt_fmt(a.montant, dv)} ›</b></button>`).join('') || '<div class="pt-muted">Aucun endroit.</div>'}</div>`;
  return bloc('DZD','Solde physique en dinars','#FBBF24') + bloc('EUR','Solde physique en euros','#FBBF24') +
    ma_bilanHtml() +
    ma_btn('+ Ajouter un endroit (CCP, RedotPay, Paysera…)', 'ma_lieuOuvrir()', '#FBBF24', '#2A2410');
}
function ma_compteHtml(a){
  const hist = ma_tri(dt_mvts.filter(m=>m.effet && m.compteId === a.id));
  return `<button class="btn ghost small" onclick="ma_go('main')">‹ Retour</button>
    <div class="ticket" style="margin-top:10px;"><div class="section-label" style="margin-bottom:4px;">${dt_e(a.nom)}</div><div class="mono" style="font-size:24px;font-weight:700;">${a.montant < 0 ? '− ' : ''}${dt_fmt(a.montant, a.devise)}</div></div>
    <div class="grid" style="grid-template-columns:1fr 1fr;margin-bottom:8px;">${ma_btn('↓ Entrée', "ma_open('autre_in')", '#22C55E', '#0F2A1A')}${ma_btn('↑ Sortie', "ma_open('autre_out')", '#F87171', '#2A0F13')}</div>
    <div style="margin-bottom:12px;"><button class="btn ghost small jaune" style="width:100%;justify-content:center;min-height:44px;" onclick="ma_corriger()">Corriger le solde</button></div>
    ${hist.map(m=>ma_ligneHtml(m, MA_TYPES[m.type].nom + (m.personne ? ' · ' + m.personne : ''), m.sens > 0 ? 'var(--moss)' : 'var(--rust)', m.sens > 0 ? '+ ' : '− ')).join('') || '<div class="empty-state">Aucun mouvement.</div>'}
    <div style="text-align:center;margin-top:14px;"><button class="btn ghost small" onclick="ma_lieuSupprimer()">Supprimer cet endroit</button></div>`;
}
function ma_suiviHtml(vue){
  const v = MA_VUES[vue], lignes = ma_lignes(vue); ma.noms = ma_personnes(lignes);
  const cartes = ma.noms.map((n,i)=>{
    const l = lignes.filter(x=>dt_norm(x.personne) === dt_norm(n));
    const solde = MA_DEV.every(dv=>Math.abs(ma_reste(l, vue, dv)) < 0.005);
    return `<div class="ticket"><div class="row-between" style="gap:8px;"><b style="font-size:16px;">${dt_e(n)}</b><b class="mono" style="color:${solde ? 'var(--ink-muted)' : v.c};text-align:right;">${solde ? 'Soldé' : 'Reste ' + MA_DEV.map(dv=>[dv, ma_reste(l, vue, dv)]).filter(x=>Math.abs(x[1]) > 0.005).map(x=>(x[1] < 0 ? '− ' : '') + dt_fmt(x[1], x[0])).join(' · ')}</b></div>
      ${l.map(x=>x.type === v.paye ? ma_ligneHtml(x, MA_TYPES[x.type].nom, vue === 'dettes' ? 'var(--moss)' : 'var(--rust)', '− ') : ma_ligneHtml(x, MA_TYPES[v.ouvre].nom, v.c, '')).join('')}
</div>`;
  }).join('');
  return `<div class="ticket" style="border-color:${v.c};"><div class="section-label" style="margin-bottom:4px;">${v.total}</div><div class="mono" style="font-size:22px;font-weight:700;color:${v.c};">${ma_parDevise(dv=>ma_reste(lignes, vue, dv))}</div></div>
    <div class="grid" style="grid-template-columns:1fr 1fr;margin-bottom:12px;">${ma_btn(v.bouton, `ma_open('${v.ouvre}')`, vue === 'dettes' ? '#F87171' : '#22C55E', vue === 'dettes' ? '#2A0F13' : '#0F2A1A')}${ma_rembBtn(vue)}</div>
    ${cartes || '<div class="empty-state">Rien pour l’instant.</div>'}`;
}
// conversion des euros en dinars, au taux choisi par l'utilisateur
function ma_tauxHtml(position){
  const e = position('EUR');
  const detail = !dt_taux ? '<div class="pt-muted">Saisis ton taux pour tout voir en dinars.</div>'
    : `<div class="pt-muted">En dinars ${dt_fmt(position('DZD'), 'DZD')} ${e < 0 ? '−' : '+'} ${dt_fmt(e, 'EUR')} × ${dt_fmtNum(dt_taux)} = ${e < 0 ? '− ' : ''}${dt_fmt(e * dt_taux, 'DZD')}</div>`;
  return `${detail}<div class="section-label" style="margin:10px 0 4px;">Mon taux : 1 € = combien de DA ?</div>
    <div style="display:flex;gap:8px;"><input type="text" inputmode="decimal" id="ma-taux" class="pt-draft" style="flex:1;min-width:0;" placeholder="Taux" value="${dt_taux ? String(dt_taux).replace('.', ',') : ''}"><button class="btn small bleu" onclick="ma_tauxSave()">Appliquer</button></div>`;
}
async function ma_tauxSave(){
  const el = document.getElementById('ma-taux'), taux = dt_num(el.value);
  if(!(taux > 0)){ alert('Saisis un taux supérieur à zéro.'); return; }
  dt_taux = taux; el.blur(); document.getElementById('dt-body').innerHTML = ''; dt_render();
  try{ await dt_dettesCol.doc('taux_eur').set({ kind:'taux', taux, creePar:currentUser, creeLe:new Date().toISOString() }); pt_toast('Taux enregistré.'); }
  catch(e){ console.error(e); alert('Taux non enregistré : ' + (e.message || e)); }
}

// synthèse de tout : liquide, dettes, prêts, position, et l'investissement à part
function ma_recapHtml(){
  const dispo = dt_avoirTotals(), dettes = ma_lignes('dettes'), prets = ma_lignes('prets'), invest = inv_lignes();
  const montant = (n, dv)=>(n < -0.005 ? '− ' : '') + dt_fmt(n, dv);
  const liste = (x)=>MA_DEV.map(dv=>[dv, x(dv)]).filter(v=>Math.abs(v[1]) > 0.005).map(v=>montant(v[1], v[0])).join(' · ');
  const ligne = (nom, val, color, gras)=>`<div class="row-between" style="gap:8px;padding:7px 0;border-top:1px solid var(--line);font-size:14px;${gras ? 'font-weight:700;' : ''}"><span>${dt_e(nom)}</span><span class="mono" style="color:${color};text-align:right;">${val}</span></div>`;
  const bloc = (titre, color, total, detail, vide)=>`<div class="ticket" style="border-color:${color};"><div class="section-label" style="margin-bottom:4px;">${titre}</div>
    <div class="mono" style="font-size:21px;font-weight:700;color:${color};margin-bottom:6px;">${total}</div>${detail || `<div class="pt-muted">${vide}</div>`}</div>`;
  const parPersonne = (lignes, vue, color)=>ma_personnes(lignes).map(n=>{
    const l = lignes.filter(x=>dt_norm(x.personne) === dt_norm(n)), v = liste(dv=>ma_reste(l, vue, dv));
    return v ? ligne(n, v, color) : '';
  }).join('');
  // achats avancés par les investisseurs : des dettes, en dinars
  const avances = (dv)=>dv === 'DZD' ? inv_avanceReste() : 0;
  const parAvance = inv_avanceNoms().filter(n=>inv_avanceReste(n)).map(n=>ligne(n + ' (achats avancés)', montant(inv_avanceReste(n), 'DZD'), '#F87171')).join('');
  const resteInv = (l, dv)=>inv_total(l, dv, 1) - inv_total(l, dv, -1);
  const noms = inv_noms(), moi = inv_moi(); inv.noms = noms;
  const mien = invest.filter(x=>dt_norm(x.personne) === dt_norm(moi));
  const parts = (dv)=>[dispo[dv] || 0, ma_reste(prets, 'prets', dv), ma_reste(dettes, 'dettes', dv) + avances(dv), moi ? resteInv(mien, dv) : 0];
  const position = (dv)=>{ const [d, p, q, i] = parts(dv); return d + p - q + i; };
  const calcul = MA_DEV.filter(dv=>dv === 'DZD' || parts(dv).some(Boolean)).map(dv=>{
    const [d, p, q, i] = parts(dv);
    return `<div class="section-label" style="margin:8px 0 0;">En ${dv === 'DZD' ? 'dinars' : 'euros'}</div>` +
      ligne('Disponible', montant(d, dv), 'var(--ink)') + ligne('+ Prêts', montant(p, dv), '#22C55E') + ligne('− Dettes', montant(q, dv), '#F87171') + ligne('+ Mon investissement', montant(i, dv), '#60A5FA');
  }).join('');
  const choixMoi = noms.length ? `<div class="pt-muted" style="margin-top:10px;">${moi ? 'Dans les investisseurs, je suis :' : '<b style="color:#FBBF24;">Choisis ton nom pour compter ton investissement :</b>'}</div>
    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">${noms.map((n,i)=>`<button type="button" class="filter-chip ${moi === n ? 'active' : ''}" style="font-size:14px;min-height:38px;" onclick="inv_choisirMoi(${i})">${dt_e(n)}</button>`).join('')}</div>` : '';
  return bloc('Liquide disponible', '#FBBF24', ma_parDevise(dv=>dispo[dv] || 0),
      MA_DEV.map(dv=>ma_comptes(dv).map(a=>ligne(a.nom, montant(a.montant, dv), 'var(--ink)')).join('')).join(''), 'Aucun endroit.') +
    bloc('Mes dettes (je dois)', '#F87171', ma_parDevise(dv=>ma_reste(dettes, 'dettes', dv) + avances(dv)), parPersonne(dettes, 'dettes', '#F87171') + parAvance, 'Aucune dette.') +
    bloc('Mes prêts (on me doit)', '#22C55E', ma_parDevise(dv=>ma_reste(prets, 'prets', dv)), parPersonne(prets, 'prets', '#22C55E'), 'Aucun prêt.') +
    bloc('Investissement (reste investi)', '#60A5FA', ma_parDevise(dv=>resteInv(invest, dv) - inv_fonds(dv)),
      (dt_fonds.length || MA_DEV.some(dv=>inv_fonds(dv)) ? ligne('Fonds de réserve', inv_liste(inv_fonds), '#FBBF24', true) : '') +
      noms.map(n=>{ const l = invest.filter(x=>dt_norm(x.personne) === dt_norm(n)), v = liste(dv=>resteInv(l, dv)); return ligne(n, v || '0 DA', 'var(--ink)'); }).join(''), 'Aucun investisseur.') +
    bloc('Ma position, investissement compris', '#60A5FA', dt_taux ? montant(position('DZD') + position('EUR') * dt_taux, 'DZD') : ma_parDevise(position), ma_tauxHtml(position) + calcul + choixMoi, '');
}
const ma_devises = ()=>`<div class="grid" style="grid-template-columns:1fr 1fr;margin:10px 0;">${MA_DEV.map(dv=>`<button type="button" class="btn bleu ${ma.f.devise === dv ? '' : 'ghost'}" style="justify-content:center;min-height:44px;" aria-pressed="${ma.f.devise === dv}" onclick="ma_devise('${dv}')">${dv === 'DZD' ? 'Dinars (DA)' : 'Euros (€)'}</button>`).join('')}</div>`;
const ma_champ = (champ, label, attrs)=>`<div class="field" style="margin-top:10px;"><label>${label}</label><input id="ma-${champ}" class="pt-draft" ${attrs} value="${dt_e(ma.f[champ])}" oninput="ma.f.${champ}=this.value"></div>`;
const ma_cadre = (titre, contenu, bouton, clic, teinte = '')=>`<button class="btn ghost small" onclick="ma_go('${ma.compte ? 'compte' : 'main'}')">‹ Annuler</button>
  <div style="font-size:19px;font-weight:800;margin:10px 0;">${titre}</div><div class="ticket">${contenu}
  ${ma.error ? `<div role="alert" style="color:var(--rust);font-size:13px;margin-top:10px;">${dt_e(ma.error)}</div>` : ''}
  <button class="btn ${teinte}" style="width:100%;justify-content:center;min-height:52px;font-size:16px;margin-top:12px;" ${ma.busy ? 'disabled' : ''} onclick="${clic}">${bouton}</button></div>`;
const ma_montantHtml = (label)=>ma_champ('montant', label, 'type="text" inputmode="decimal" placeholder="0" style="font-size:24px;min-height:56px;"');
function ma_formHtml(){
  const f = ma.f, vue = ['emprunte','rembourse'].includes(ma.type) ? 'dettes' : ['prete','recu'].includes(ma.type) ? 'prets' : '';
  let html = '';
  if(vue && ma.type === MA_VUES[vue].paye){
    const lignes = ma_lignes(vue);
    ma.noms = ma_personnes(lignes).filter(n=>MA_DEV.some(dv=>ma_resteDe(vue, n, dv) > 0.005));
    if(!ma.noms.length) return `<button class="btn ghost small" onclick="ma_go('main')">‹ Retour</button><div class="empty-state">${vue === 'dettes' ? 'Aucune dette à rembourser.' : 'Aucun prêt à rembourser.'}</div>`;
    html += `<div class="section-label">${vue === 'dettes' ? 'Je rembourse à' : 'Me rembourse'}</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">${ma.noms.map((n,i)=>`<button type="button" class="filter-chip ${f.personne === n ? 'active' : ''}" style="font-size:14px;min-height:44px;" onclick="ma_choisir(${i})">${dt_e(n)} · ${MA_DEV.filter(dv=>ma_resteDe(vue, n, dv) > 0.005).map(dv=>dt_fmt(ma_resteDe(vue, n, dv), dv)).join(' + ')}</button>`).join('')}</div>`;
  }else if(vue){
    ma.noms = ma_noms();
    html += `<div class="section-label">Personne</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">${ma.noms.map((n,i)=>`<button type="button" class="filter-chip ${f.personne === n ? 'active' : ''}" style="font-size:14px;min-height:38px;" onclick="ma_nom(${i})">${dt_e(n)}</button>`).join('')}</div>
      <input type="text" id="ma-nom" class="pt-draft" placeholder="+ Nouveau nom" value="${ma.noms.includes(f.personne) ? '' : dt_e(f.personne)}" oninput="ma.f.personne=this.value">`;
  }
  html += ma_montantHtml('Montant');
  if(!ma.compte) html += ma_devises();
  if(vue) html += `<div class="field"><label>${ma.type === MA_VUES[vue].ouvre ? MA_VUES[vue].ouSaisie : MA_VUES[vue].ouPaye}</label><select id="ma-compte" onchange="ma.f.compteId=this.value">
      ${ma_comptes(f.devise).map(a=>`<option value="${a.id}" ${f.compteId === a.id ? 'selected' : ''}>${dt_e(a.nom)}</option>`).join('')}
      <option value="" ${f.compteId ? '' : 'selected'}>Aucun : mon solde physique ne change pas</option></select></div>`;
  html += ma_champ('date', 'Date', 'type="date"') + ma_champ('note', 'Note (facultatif)', 'type="text"');
  const titres = { emprunte:'Nouvelle dette', rembourse:'Je rembourse', prete:'Nouveau prêt', recu:'On me rembourse', autre_in:'Entrée', autre_out:'Sortie' };
  return ma_cadre(titres[ma.type], html, 'Valider', 'ma_save()', ['emprunte','recu','autre_out'].includes(ma.type) ? 'rouge' : '');
}
function ma_lieuHtml(){
  const html = `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">${MA_LIEUX.map(n=>`<button type="button" class="filter-chip ${ma.f.nom === n ? 'active' : ''}" style="font-size:14px;min-height:38px;" onclick="ma.f.nom='${n}';dt_render()">${n}</button>`).join('')}</div>` +
    ma_champ('nom', 'Nom de l’endroit', 'type="text" placeholder="CCP, RedotPay, Paysera…"') + ma_devises() + ma_montantHtml('Solde actuel');
  return ma_cadre('Nouvel endroit', html, 'Ajouter', 'ma_lieuSave()', 'jaune');
}
function dt_render(){
  if(activeModule !== 'dettes') return;
  const body = document.getElementById('dt-body'); if(!body) return;
  if(!dt_ready){ body.innerHTML = '<div class="empty-state">Chargement…</div>'; return; }
  const st = pt_saveInputs(body);
  const onglet = (actif, txt, clic, teinte = 'bleu')=>`<button type="button" class="btn onglet ${actif ? '' : 'ghost'} ${teinte}" style="justify-content:center;min-height:44px;" aria-pressed="${actif}" onclick="${clic}">${txt}</button>`;
  const haut = `<div class="grid" style="grid-template-columns:1fr 1.3fr 1fr;gap:6px;margin-bottom:8px;">${onglet(carnet_onglet === 'argent', 'Mon argent', "carnet_voir('argent')")}${onglet(carnet_onglet === 'invest', 'Investissement', "carnet_voir('invest')")}${onglet(carnet_onglet === 'recap', 'Récap', "carnet_voir('recap')")}</div>`;
  const vues = `<div class="grid" style="grid-template-columns:1fr 1fr 1fr;margin-bottom:12px;">${onglet(ma.vue === 'solde', 'Solde', "ma_vue('solde')", 'jaune')}${onglet(ma.vue === 'dettes', 'Dettes', "ma_vue('dettes')", 'rouge')}${onglet(ma.vue === 'prets', 'Prêts', "ma_vue('prets')", 'vert')}</div>`;
  const compte = dt_avoirs.find(a=>a.id === ma.compte);
  if(carnet_onglet === 'invest') body.innerHTML = inv.step === 'avance' ? inv_avanceFormHtml() : inv.step !== 'main' ? inv_formHtml() : haut + inv_mainHtml();
  else if(carnet_onglet === 'recap') body.innerHTML = haut + ma_recapHtml();
  else if(ma.step === 'form') body.innerHTML = ma_formHtml();
  else if(ma.step === 'lieu') body.innerHTML = ma_lieuHtml();
  else if(ma.step === 'corriger' && compte) body.innerHTML = ma_cadre('Corriger le solde : ' + dt_e(compte.nom), ma_montantHtml('Solde réel aujourd’hui'), 'Enregistrer', 'ma_corrigerSave()', 'jaune');
  else if(ma.step === 'compte' && compte) body.innerHTML = ma_compteHtml(compte);
  else body.innerHTML = haut + vues + (ma.vue === 'solde' ? ma_soldeHtml() : ma_suiviHtml(ma.vue));
  pt_restoreInputs(st, true);
}

/* ---------- actions ---------- */
function ma_go(step){ ma.step = step; if(step === 'main') ma.compte = ''; ma.error = ''; document.getElementById('dt-body').innerHTML = ''; dt_render(); }
function carnet_voir(v){ carnet_onglet = v; inv.step = 'main'; ma_go('main'); }
function ma_vue(v){ ma.vue = v; ma_go('main'); }
function ma_compteVoir(id){ ma.compte = id; ma_go('compte'); }
function ma_open(type, preset){
  ma.type = type;
  const a = dt_avoirs.find(x=>x.id === ma.compte), devise = (preset && preset.devise) || (a ? a.devise : 'DZD');
  const premier = a || ma_comptes(devise)[0];
  ma.f = { personne:'', montant:'', devise, compteId:premier ? premier.id : '', date:todayISO(), note:'', ...preset };
  ma_go('form');
}
function ma_devise(dv){ ma.f.devise = dv; const c = ma_comptes(dv)[0]; ma.f.compteId = c ? c.id : ''; dt_render(); }
function ma_choisir(i){
  const vue = ma.type === 'rembourse' ? 'dettes' : 'prets', n = ma.noms[i];
  ma.f.personne = n;
  ma_devise(MA_DEV.find(dv=>ma_resteDe(vue, n, dv) > 0.005) || ma.f.devise);
}
function ma_nom(i){ ma.f.personne = ma.noms[i]; const el = document.getElementById('ma-nom'); if(el) el.value = ''; dt_render(); }
function ma_echec(msg){ ma.error = msg; dt_render(); }
const ma_histo = (batch, avoirId, ancien, montant)=>batch.set(dt_dettesCol.doc(), { kind:'avoir_histo', avoirId, date:todayISO(), ancien, montant, creePar:currentUser, creeLe:new Date().toISOString() });
async function ma_ecrire(batch, suite, message){
  ma.busy = true; const retour = ma.step; ma.step = suite; ma.error = '';
  document.getElementById('dt-body').innerHTML = '';
  try{ const p = batch.commit(); dt_render(); await p; pt_toast(message); }
  catch(e){ console.error(e); ma.step = retour; ma.error = 'Non enregistré : ' + (e.message || e); }
  ma.busy = false; dt_render();
}
function ma_lieuOuvrir(){ ma.f = { nom:'', montant:'', devise:'DZD' }; ma_go('lieu'); }
async function ma_lieuSave(){
  if(ma.busy) return;
  const nom = String(ma.f.nom || '').trim(), devise = ma.f.devise;
  if(!nom) return ma_echec('Saisis le nom de l’endroit.');
  if(ma_comptes(devise).some(a=>dt_norm(a.nom) === dt_norm(nom))) return ma_echec('Cet endroit existe déjà.');
  const batch = db.batch(), r = dt_dettesCol.doc(), montant = dt_num(ma.f.montant);
  batch.set(r, { kind:'avoir', nom, devise, montant, maj:todayISO(), creePar:currentUser, creeLe:new Date().toISOString() });
  ma_histo(batch, r.id, null, montant);
  await ma_ecrire(batch, 'main', 'Endroit ajouté.');
}
function ma_corriger(){ const a = dt_avoirs.find(x=>x.id === ma.compte); ma.f = { montant:String(a.montant) }; ma_go('corriger'); }
async function ma_corrigerSave(){
  const a = dt_avoirs.find(x=>x.id === ma.compte); if(!a || ma.busy) return;
  if(!/\d/.test(String(ma.f.montant))) return ma_echec('Saisis le solde.');
  const batch = db.batch(), montant = dt_num(ma.f.montant);
  batch.update(dt_dettesCol.doc(a.id), { montant, maj:todayISO() });
  ma_histo(batch, a.id, Number(a.montant) || 0, montant);
  await ma_ecrire(batch, 'compte', 'Solde corrigé.');
}
async function ma_lieuSupprimer(){
  const a = dt_avoirs.find(x=>x.id === ma.compte); if(!a) return;
  if(!confirm('Supprimer « ' + a.nom + ' » (' + dt_fmt(a.montant, a.devise) + ') ? Son solde ne sera plus compté.')) return;
  try{ const p = dt_dettesCol.doc(a.id).delete(); ma_go('main'); await p; }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
async function ma_save(){
  if(ma.busy) return;
  const t = MA_TYPES[ma.type], f = ma.f, montant = dt_num(f.montant);
  if(!(montant > 0)) return ma_echec('Saisis un montant.');
  const avecNom = !['autre_in','autre_out'].includes(ma.type);
  let personne = avecNom ? String(f.personne || '').trim() : '';
  if(avecNom && !personne) return ma_echec('Saisis le nom.');
  if(avecNom) personne = ma_noms().find(n=>dt_norm(n) === dt_norm(personne)) || personne;
  const vue = Object.keys(MA_VUES).find(k=>MA_VUES[k].paye === ma.type);
  if(vue){
    const reste = ma_reste(ma_lignes(vue).filter(x=>dt_norm(x.personne) === dt_norm(personne)), vue, f.devise);
    if(montant > reste + 0.005 && !confirm('Le reste est de ' + (reste < 0 ? '− ' : '') + dt_fmt(reste, f.devise) + '. Enregistrer ' + dt_fmt(montant, f.devise) + ' quand même ?')) return;
  }
  const compte = dt_avoirs.find(a=>a.id === f.compteId && a.devise === f.devise) || null;
  const solde = compte ? Number(compte.montant) || 0 : 0;
  if(compte && t.sens < 0 && montant > solde && !confirm(compte.nom + ' ne contient que ' + dt_fmt(solde, f.devise) + '. Enregistrer quand même ?')) return;
  const batch = db.batch();
  if(compte){
    const apres = Math.round((solde + t.sens * montant) * 100) / 100;
    batch.update(dt_dettesCol.doc(compte.id), { montant:apres, maj:todayISO() });
    ma_histo(batch, compte.id, solde, apres);
  }
  batch.set(dt_dettesCol.doc(), { kind:'mvt', type:ma.type, sens:t.sens, personne, montant, devise:f.devise, compteId:compte ? compte.id : '', compteNom:compte ? compte.nom : '', effet:!!compte,
    date:f.date || todayISO(), note:String(f.note || '').trim(), creePar:currentUser, creeLe:new Date().toISOString() });
  await ma_ecrire(batch, ma.compte ? 'compte' : 'main', 'Enregistré.');
}
async function ma_delete(id){
  const m = dt_mvts.find(x=>x.id === id), ancienne = !m && dt_dettes.find(x=>x.id === id);
  if(!m && !ancienne) return;
  const x = m || ancienne;
  if(!confirm('Supprimer cette ligne de ' + dt_fmt(x.montant, x.devise) + ' ?' + (m && m.effet ? '\nLe solde du compte sera corrigé.' : ''))) return;
  const batch = db.batch();
  batch.delete(dt_dettesCol.doc(id));
  const compte = m && m.effet ? dt_avoirs.find(a=>a.id === m.compteId) : null;
  if(compte){
    const avant = Number(compte.montant) || 0, apres = Math.round((avant - m.sens * m.montant) * 100) / 100;
    batch.update(dt_dettesCol.doc(compte.id), { montant:apres, maj:todayISO() });
    ma_histo(batch, compte.id, avant, apres);
  }
  try{ await batch.commit(); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
