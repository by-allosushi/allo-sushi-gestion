/* Allo Sushi Gestion — Carnet « Investissement » : géré à part, sans effet sur les soldes personnels.
   Documents ajoutés dans dettes_perso :
   - kind:'inv_nom' { nom }                                          un investisseur
   - kind:'inv_fonds' { type:'versement'|'reinjection', montant, devise, date, note }   fonds de réserve :
     versement = bénéfices du projet laissés de côté ; reinjection = remis dans le projet (au nom de personne).
     Un prélèvement avec fonds:true sort du fonds et diminue la mise de l'investisseur.
   - kind:'inv'     { personne, sens:±1, montant, devise, date, note } +1 contribution, −1 prélèvement
   Les anciens mouvements « invest » / « retour » saisis dans Mon argent sont repris ici. */
const inv = { step:'main', sens:1, f:{}, filtre:'', nom:'', error:'', busy:false, noms:[] };

function inv_lignes(){
  const anciens = dt_mvts.filter(m=>m.type === 'invest' || m.type === 'retour').map(m=>({ ...m, sens:m.type === 'invest' ? 1 : -1, ancien:true }));
  return dt_invs.concat(anciens).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')) || String(b.creeLe||'').localeCompare(String(a.creeLe||'')));
}
function inv_noms(){
  const vus = new Map();
  dt_invNoms.map(d=>d.nom).concat(inv_lignes().map(l=>l.personne))
    .forEach(n=>{ const k = dt_norm(n); if(k && !vus.has(k)) vus.set(k, String(n).trim()); });
  return Array.from(vus.values()).sort((a,b)=>a.localeCompare(b));
}
function inv_total(lignes, dv, sens){ return lignes.filter(l=>l.devise === dv && l.sens === sens).reduce((s,l)=>s + (Number(l.montant) || 0), 0); }
const inv_net = (n, dv)=>(n < -0.005 ? '− ' : '') + dt_fmt(n, dv);
// parts en % des contributions, dont la somme fait toujours 100
function inv_parts(valeurs){
  const total = valeurs.reduce((s,v)=>s + v, 0); if(!total) return valeurs.map(()=>0);
  const brut = valeurs.map(v=>v * 100 / total), parts = brut.map(Math.floor);
  brut.map((v,i)=>[v - parts[i], i]).sort((a,b)=>b[0] - a[0]).slice(0, 100 - parts.reduce((s,v)=>s + v, 0)).forEach(x=>parts[x[1]]++);
  return parts;
}

const INV_FONDS = { versement:'Bénéfice mis en réserve', reinjection:'Réinjection dans le projet' };
// solde du fonds de réserve
function inv_fonds(dv){
  const somme = (l)=>l.filter(x=>x.devise === dv).reduce((s,x)=>s + (Number(x.montant) || 0), 0);
  return somme(dt_fonds.filter(x=>x.type === 'versement')) - somme(dt_fonds.filter(x=>x.type === 'reinjection')) - somme(dt_invs.filter(x=>x.sens < 0 && x.fonds));
}
const inv_reinjecte = (dv)=>dt_fonds.filter(x=>x.type === 'reinjection' && x.devise === dv).reduce((s,x)=>s + (Number(x.montant) || 0), 0);
const inv_liste = (fn)=>MA_DEV.map(dv=>[dv, fn(dv)]).filter(x=>x[0] === 'DZD' || Math.abs(x[1]) > 0.005).map(x=>inv_net(x[1], x[0])).join(' · ');
function inv_fondsHtml(){
  const b = (type, txt, c, bg)=>`<button type="button" onclick="inv_openFonds('${type}')" style="min-height:52px;border-radius:10px;border:1.5px solid ${c};background:${bg};color:${c};font-weight:700;font-size:14px;cursor:pointer;">${txt}</button>`;
  const reinj = MA_DEV.some(dv=>inv_reinjecte(dv));
  return `<div class="ticket" style="border-color:#FBBF24;"><div class="section-label" style="margin-bottom:4px;">Fonds de réserve</div>
    <div class="mono" style="font-size:22px;font-weight:700;color:#FBBF24;">${inv_liste(inv_fonds)}</div>
    ${reinj ? `<div class="pt-muted">Déjà réinjecté dans le projet : ${inv_liste(inv_reinjecte)}</div>` : ''}
    <div class="grid" style="grid-template-columns:1fr 1fr;margin-top:10px;">${b('versement','+ Alimenter','#22C55E','#0F2A1A')}${b('reinjection','↻ Réinjecter','#60A5FA','#13233F')}</div></div>`;
}
function inv_openFonds(type){
  inv.fondsType = type;
  inv.f = { montant:'', devise:'DZD', date:todayISO(), note:'' };
  inv_go('fonds');
}

// lequel des investisseurs est moi : choisi dans le Récap, sinon « Moi » ou « Soufyane » s'il existe
function inv_moi(){
  const noms = inv_noms(), k = dt_norm(dt_invMoi);
  return noms.find(n=>dt_norm(n) === k) || noms.find(n=>['moi','soufyane'].includes(dt_norm(n))) || '';
}
async function inv_choisirMoi(i){
  const nom = inv.noms[i]; dt_invMoi = nom; dt_render();
  try{ await dt_dettesCol.doc('inv_moi').set({ kind:'inv_moi', nom, creePar:currentUser, creeLe:new Date().toISOString() }); }
  catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}

/* ---------- affichage ---------- */
function inv_recapHtml(lignes, noms){
  return MA_DEV.map(dv=>{
    if(!lignes.some(l=>l.devise === dv)) return '';
    const de = noms.map(n=>lignes.filter(l=>dt_norm(l.personne) === dt_norm(n)));
    const parts = inv_parts(de.map(l=>inv_total(l, dv, 1)));
    const tr = (nom, l, part, gras)=>{
      const a = inv_total(l, dv, 1), p = inv_total(l, dv, -1);
      return `<tr${gras ? ' style="font-weight:700;"' : ''}><td style="font-weight:700;">${dt_e(nom)}<div class="pt-muted">${part} %</div></td>
        <td style="color:var(--moss);">${dt_fmtNum(a)}</td><td style="color:var(--rust);">${dt_fmtNum(p)}</td><td style="font-weight:700;">${a - p < -0.005 ? '−' : ''}${dt_fmtNum(a - p)}</td></tr>`;
    };
    return `<div class="ticket"><div class="section-label">Récapitulatif (${dt_unit(dv)})</div>
      <div class="pt-scroll inv-recap"><style>.inv-recap th,.inv-recap td{padding-left:3px;padding-right:3px;}.inv-recap th{font-size:9px;letter-spacing:0;}</style><table class="pt-table" style="width:100%;font-size:12px;letter-spacing:0;"><thead><tr><th></th><th>Contributions</th><th>Prélèvements</th><th>Reste</th></tr></thead><tbody>
      ${noms.map((n,i)=>de[i].some(l=>l.devise === dv) ? tr(n, de[i], parts[i]) : '').join('')}${tr('Total', lignes, 100, true)}</tbody></table></div></div>`;
  }).join('');
}
function inv_moisHtml(lignes){
  const mois = Array.from(new Set(lignes.map(l=>String(l.date || '').slice(0,7)))).sort().reverse();
  if(!mois.length) return '';
  return `<div class="ticket"><div class="section-label">Par mois</div>${mois.map(m=>{
    const l = lignes.filter(x=>String(x.date || '').slice(0,7) === m);
    const titre = m ? new Date(m + '-01T12:00:00').toLocaleDateString('fr-FR', { month:'long', year:'numeric' }) : 'Sans date';
    return `<div class="row-between" style="gap:8px;padding:6px 0;border-top:1px solid var(--line);font-size:13px;"><b>${titre}</b><div style="text-align:right;">
      <div style="color:var(--moss);">+ ${ma_parDevise(dv=>inv_total(l, dv, 1))}</div><div style="color:var(--rust);">− ${ma_parDevise(dv=>inv_total(l, dv, -1))}</div></div></div>`;
  }).join('')}</div>`;
}
function inv_mainHtml(){
  const toutes = inv_lignes(), noms = inv_noms(); inv.noms = noms;
  const lignes = toutes.filter(l=>!inv.filtre || dt_norm(l.personne) === dt_norm(inv.filtre));
  const gros = (sens, txt, c, bg)=>`<button type="button" onclick="inv_open(${sens})" style="height:58px;border-radius:10px;border:1.5px solid ${c};background:${bg};color:${c};font-weight:700;font-size:15px;cursor:pointer;">${txt}</button>`;
  const journal = lignes.concat(inv.filtre ? [] : dt_fonds).sort((x,y)=>String(y.date||'').localeCompare(String(x.date||'')) || String(y.creeLe||'').localeCompare(String(x.creeLe||'')));
  const rows = journal.map(l=>{
    const fonds = !!INV_FONDS[l.type], plus = fonds ? l.type === 'versement' : l.sens > 0, reinj = l.type === 'reinjection';
    const color = reinj ? '#60A5FA' : plus ? 'var(--moss)' : 'var(--rust)';
    const titre = INV_FONDS[l.type] || (l.sens > 0 ? 'Contribution · ' : 'Prélèvement · ') + l.personne;
    const sub = [fmtDateShort(l.date), !fonds && l.sens < 0 && !l.fonds ? 'hors fonds' : '', l.note].filter(Boolean).join(' · ');
    return `<div class="movement-row"><div><div>${dt_e(titre)}</div><div class="sub">${dt_e(sub)}</div></div>
    <div style="display:flex;align-items:center;gap:6px;"><b class="mono" style="color:${color};white-space:nowrap;">${reinj ? '↻ ' : plus ? '+ ' : '− '}${dt_fmt(l.montant, l.devise)}</b>
    <button class="x-btn" aria-label="Supprimer" onclick="inv_delete('${l.id}')">✕</button></div></div>`;
  }).join('');
  return `<div class="ticket"><div class="section-label" style="margin-bottom:4px;">Reste investi (contributions − prélèvements)</div>
      <div class="mono" style="font-size:19px;font-weight:700;color:#60A5FA;">${MA_DEV.map(dv=>[dv, inv_total(toutes, dv, 1) - inv_total(toutes, dv, -1)]).filter(x=>x[0] === 'DZD' || Math.abs(x[1]) > 0.005).map(x=>inv_net(x[1], x[0])).join(' · ')}</div></div>
    <div class="grid" style="grid-template-columns:1fr 1fr;margin-bottom:12px;">${gros(1,'+ Contribution','#22C55E','#0F2A1A')}${gros(-1,'− Prélèvement','#F87171','#2A0F13')}</div>
    ${inv_fondsHtml()}
    <div class="ticket"><div class="section-label">Investisseurs</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">${noms.map((n,i)=>`<button type="button" class="filter-chip ${inv.filtre === n ? 'active' : ''}" style="font-size:14px;min-height:38px;" onclick="inv_filtrer(${i})">${dt_e(n)}</button>`).join('') || '<span class="pt-muted">Ajoute d’abord les noms.</span>'}</div>
      <div style="display:flex;gap:8px;"><input type="text" id="inv-nom" class="pt-draft" style="flex:1;min-width:0;" placeholder="Nom d’un investisseur" value="${dt_e(inv.nom)}" oninput="inv.nom=this.value"><button class="btn small bleu" onclick="inv_addNom()">Ajouter</button></div>
      ${inv.filtre ? `<div class="pt-muted" style="margin-top:8px;">Historique de ${dt_e(inv.filtre)}. Touche à nouveau son nom pour tout voir.</div>` : ''}
    </div>
    ${inv_recapHtml(toutes, noms)}
    ${inv_moisHtml(lignes)}
    ${rows || '<div class="empty-state">Aucun mouvement.</div>'}`;
}
function inv_formHtml(){
  const f = inv.f, fonds = inv.step === 'fonds'; inv.noms = inv_noms();
  const c = fonds ? (inv.fondsType === 'versement' ? ['#22C55E','+ Alimenter le fonds'] : ['#60A5FA','↻ Réinjecter dans le projet'])
    : inv.sens > 0 ? ['#22C55E','+ Contribution'] : ['#F87171','− Prélèvement'];
  const dev = (v, txt)=>`<button type="button" class="btn bleu ${f.devise === v ? '' : 'ghost'}" style="justify-content:center;min-height:44px;" aria-pressed="${f.devise === v}" onclick="inv.f.devise='${v}';dt_render()">${txt}</button>`;
  return `<button class="btn ghost small" onclick="inv_go('main')">‹ Annuler</button>
    <div style="font-size:19px;font-weight:800;color:${c[0]};margin:10px 0;">${c[1]}</div>
    <div class="ticket">
      ${fonds ? '' : `<div class="section-label">Investisseur</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">${inv.noms.map((n,i)=>`<button type="button" class="filter-chip ${f.personne === n ? 'active' : ''}" style="font-size:14px;min-height:38px;" onclick="inv.f.personne=inv.noms[${i}];dt_render()">${dt_e(n)}</button>`).join('')}</div>`}
      <div class="field"><label>Montant</label><input type="text" inputmode="decimal" id="inv-montant" class="pt-draft" style="font-size:24px;min-height:56px;" placeholder="0" value="${dt_e(f.montant)}" oninput="inv.f.montant=this.value"></div>
      <div class="grid" style="grid-template-columns:1fr 1fr;margin:10px 0;">${dev('DZD','Dinars (DA)')}${dev('EUR','Euros (€)')}</div>
      <div class="field"><label>Date</label><input type="date" id="inv-date" class="pt-draft" value="${f.date}" onchange="inv.f.date=this.value"></div>
      <div class="field" style="margin-top:10px;"><label>Note (facultatif)</label><input type="text" id="inv-note" class="pt-draft" value="${dt_e(f.note)}" oninput="inv.f.note=this.value"></div>
      ${!fonds && inv.sens < 0 ? `<label style="display:flex;gap:10px;align-items:center;margin-top:12px;font-size:13px;"><input type="checkbox" style="width:22px;height:22px;flex:none;" ${f.ancien ? 'checked' : ''} onchange="inv.f.ancien=this.checked"> Ancien prélèvement : ne pas toucher au fonds</label>` : ''}
      ${inv.error ? `<div role="alert" style="color:var(--rust);font-size:13px;margin-top:10px;">${dt_e(inv.error)}</div>` : ''}
      <button class="btn ${inv.sens < 0 ? 'rouge' : ''}" style="width:100%;justify-content:center;min-height:52px;font-size:16px;margin-top:12px;" ${inv.busy ? 'disabled' : ''} onclick="${fonds ? 'inv_saveFonds()' : 'inv_save()'}">Valider</button>
    </div>`;
}

/* ---------- actions ---------- */
function inv_go(step){ inv.step = step; inv.error = ''; document.getElementById('dt-body').innerHTML = ''; dt_render(); }
function inv_filtrer(i){ inv.filtre = inv.filtre === inv.noms[i] ? '' : inv.noms[i]; dt_render(); }
function inv_open(sens){
  const noms = inv_noms();
  if(!noms.length){ alert('Ajoute d’abord le nom d’un investisseur.'); return; }
  inv.sens = sens;
  inv.f = { personne:inv.filtre || (noms.length === 1 ? noms[0] : ''), montant:'', devise:'DZD', date:todayISO(), note:'' };
  inv_go('form');
}
async function inv_addNom(){
  const nom = String(inv.nom || '').trim(); if(!nom) return;
  if(inv_noms().some(n=>dt_norm(n) === dt_norm(nom))){ alert('Ce nom existe déjà.'); return; }
  inv.nom = '';
  const el = document.getElementById('inv-nom'); if(el) el.value = '';
  try{ await dt_dettesCol.doc().set({ kind:'inv_nom', nom, creePar:currentUser, creeLe:new Date().toISOString() }); }
  catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
  dt_render();
}
async function inv_save(){
  if(inv.busy) return;
  const f = inv.f, montant = dt_num(f.montant);
  const echec = (msg)=>{ inv.error = msg; dt_render(); };
  if(!f.personne) return echec('Choisis l’investisseur.');
  if(!(montant > 0)) return echec('Saisis un montant.');
  const duFonds = inv.sens < 0 && !f.ancien;
  if(duFonds && montant > inv_fonds(f.devise) + 0.005 && !confirm('Le fonds de réserve ne contient que ' + inv_net(inv_fonds(f.devise), f.devise) + '. Enregistrer quand même ?')) return;
  inv.busy = true; inv.step = 'main';
  document.getElementById('dt-body').innerHTML = '';
  try{
    const p = dt_dettesCol.doc().set({ kind:'inv', personne:f.personne, sens:inv.sens, montant, devise:f.devise, fonds:duFonds, date:f.date || todayISO(), note:String(f.note || '').trim(), creePar:currentUser, creeLe:new Date().toISOString() });
    dt_render(); await p; pt_toast('Mouvement enregistré.');
  }catch(e){ console.error(e); inv.step = 'form'; inv.error = 'Non enregistré : ' + (e.message || e); }
  inv.busy = false; dt_render();
}
async function inv_saveFonds(){
  if(inv.busy) return;
  const f = inv.f, montant = dt_num(f.montant);
  const echec = (msg)=>{ inv.error = msg; dt_render(); };
  if(!(montant > 0)) return echec('Saisis un montant.');
  if(inv.fondsType === 'reinjection' && montant > inv_fonds(f.devise) + 0.005 && !confirm('Le fonds de réserve ne contient que ' + inv_net(inv_fonds(f.devise), f.devise) + '. Enregistrer quand même ?')) return;
  inv.busy = true; inv.step = 'main';
  document.getElementById('dt-body').innerHTML = '';
  try{
    const p = dt_dettesCol.doc().set({ kind:'inv_fonds', type:inv.fondsType, montant, devise:f.devise, date:f.date || todayISO(), note:String(f.note || '').trim(), creePar:currentUser, creeLe:new Date().toISOString() });
    dt_render(); await p; pt_toast('Mouvement enregistré.');
  }catch(e){ console.error(e); inv.step = 'fonds'; inv.error = 'Non enregistré : ' + (e.message || e); }
  inv.busy = false; dt_render();
}
async function inv_delete(id){
  const r = dt_fonds.find(x=>x.id === id);
  if(r){
    if(!confirm('Supprimer « ' + INV_FONDS[r.type] + ' » de ' + dt_fmt(r.montant, r.devise) + ' ?')) return;
    try{ await dt_dettesCol.doc(id).delete(); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
    return;
  }
  const l = inv_lignes().find(x=>x.id === id); if(!l) return;
  if(l.ancien) return ma_delete(id);   // saisi dans Mon argent : le solde du compte est corrigé si besoin
  if(!confirm('Supprimer ' + (l.sens > 0 ? 'la contribution' : 'le prélèvement') + ' de ' + dt_fmt(l.montant, l.devise) + ' (' + l.personne + ') ?')) return;
  try{ await dt_dettesCol.doc(id).delete(); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
