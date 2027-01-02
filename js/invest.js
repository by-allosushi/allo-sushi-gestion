/* Allo Sushi Gestion — Carnet « Investissement » : géré à part, sans effet sur les soldes personnels.
   Documents ajoutés dans dettes_perso :
   - kind:'inv_nom' { nom }                                          un investisseur
   - kind:'inv_fonds' { type:'versement'|'sortie'|'reinjection'|'correction', montant, devise, date, note }   fonds de réserve :
     versement = entrée venant de l'activité ; sortie = dépense payée par le fonds ; reinjection = remis dans le projet (au nom de personne).
     Un prélèvement diminue la mise de l'investisseur ; il sort du fonds sauf si fonds:false.
   - kind:'inv'     { personne, sens:±1, montant, devise, date, note } +1 contribution, −1 prélèvement
   - kind:'inv_avance' { personne, sens:±1, montant, devise:'DZD', date, note }   +1 achat payé de sa poche, −1 remboursement :
     une dette envers lui, sans effet sur le reste investi, les parts ni le fonds de réserve.
   Les anciens mouvements « invest » / « retour » saisis dans Mon argent sont repris ici. */
const inv = { step:'main', sens:1, f:{}, filtre:'', voir:0, histoFonds:false, histoAv:false, nom:'', error:'', busy:false, noms:[] };

function inv_lignes(){
  const anciens = dt_mvts.filter(m=>m.type === 'invest' || m.type === 'retour').map(m=>({ ...m, sens:m.type === 'invest' ? 1 : -1, ancien:true }));
  return dt_invs.concat(anciens).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')) || String(b.creeLe||'').localeCompare(String(a.creeLe||'')));
}
function inv_noms(){
  const vus = new Map();
  dt_invNoms.map(d=>d.nom).concat(inv_lignes().map(l=>l.personne), dt_avances.map(l=>l.personne))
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

const INV_FONDS = { versement:'Entrée de l’activité', sortie:'Sortie du fonds', reinjection:'Réinjection dans le projet', correction:'Correction du solde' };
// solde du fonds de réserve
function inv_fonds(dv){
  const somme = (l)=>l.filter(x=>x.devise === dv).reduce((s,x)=>s + (Number(x.montant) || 0), 0);
  return somme(dt_fonds.filter(x=>x.type === 'versement' || x.type === 'correction')) - somme(dt_fonds.filter(x=>x.type === 'reinjection' || x.type === 'sortie')) - somme(inv_lignes().filter(x=>x.sens < 0 && x.fonds !== false));
}
const inv_reinjecte = (dv)=>dt_fonds.filter(x=>x.type === 'reinjection' && x.devise === dv).reduce((s,x)=>s + (Number(x.montant) || 0), 0);
const inv_liste = (fn)=>MA_DEV.map(dv=>[dv, fn(dv)]).filter(x=>x[0] === 'DZD' || Math.abs(x[1]) > 0.005).map(x=>inv_net(x[1], x[0])).join(' · ');
function inv_fondsHtml(){
  const b = (type, txt, c, bg)=>`<button type="button" onclick="inv_openFonds('${type}')" style="min-height:52px;border-radius:10px;border:1.5px solid ${c};background:${bg};color:${c};font-weight:700;font-size:14px;cursor:pointer;">${txt}</button>`;
  return `<div class="ticket" style="border-color:#FBBF24;"><div class="section-label" style="margin-bottom:4px;">Fonds de réserve</div>
    <div class="mono" style="font-size:22px;font-weight:700;color:#FBBF24;">${inv_liste(inv_fonds)}</div>
    <div class="grid" style="grid-template-columns:1fr 1fr;margin-top:10px;">${b('versement','+ Entrée','#22C55E','#0F2A1A')}${b('sortie','− Sortie','#F87171','#2A0F13')}</div>
  </div>`;
}
function inv_openFonds(type){
  inv.fondsType = type;
  inv.f = { montant:'', devise:'DZD', date:todayISO(), note:'' };
  inv_go('fonds');
}

/* ---------- achats avancés : payés par un investisseur de sa poche, à lui rembourser ---------- */
const inv_avanceReste = (nom)=>Math.round(dt_avances.filter(x=>!nom || dt_norm(x.personne) === dt_norm(nom)).reduce((s,x)=>s + x.sens * (Number(x.montant) || 0), 0) * 100) / 100;
const inv_avanceNoms = ()=>inv_noms().filter(n=>dt_avances.some(x=>dt_norm(x.personne) === dt_norm(n)));
function inv_avanceLigne(l){
  const achat = l.sens > 0;
  return `<div class="movement-row"><div><div>${dt_e((achat ? 'Achat' : 'Remboursement') + ' · ' + l.personne)}</div><div class="sub">${dt_e([fmtDateShort(l.date), l.note].filter(Boolean).join(' · '))}</div></div>
    <div style="display:flex;align-items:center;gap:6px;"><b class="mono" style="color:${achat ? 'var(--rust)' : 'var(--moss)'};white-space:nowrap;">${achat ? '+ ' : '− '}${dt_fmt(l.montant, 'DZD')}</b>
    <button class="x-btn" aria-label="Supprimer" onclick="inv_delete('${l.id}')">✕</button></div></div>`;
}
function inv_avancesHtml(){
  const b = (sens, txt, c, bg)=>`<button type="button" onclick="inv_openAvance(${sens})" style="min-height:52px;border-radius:10px;border:1.5px solid ${c};background:${bg};color:${c};font-weight:700;font-size:14px;cursor:pointer;">${txt}</button>`;
  const parNom = inv_avanceNoms().filter(n=>inv_avanceReste(n)).map(n=>`<div class="row-between" style="gap:8px;padding:6px 0;border-top:1px solid var(--line);font-size:14px;"><span>${dt_e(n)}</span><b class="mono">${inv_net(inv_avanceReste(n), 'DZD')}</b></div>`).join('');
  const histo = dt_avances.slice().sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')) || String(b.creeLe||'').localeCompare(String(a.creeLe||'')));
  return `<div class="ticket" style="border-color:#F87171;"><div class="section-label" style="margin-bottom:4px;">Achats avancés : à rembourser</div>
    <div class="mono" style="font-size:22px;font-weight:700;color:#F87171;margin-bottom:6px;">${inv_net(inv_avanceReste(), 'DZD')}</div>${parNom}
    <div class="grid" style="grid-template-columns:1fr 1fr;margin-top:10px;">${b(1,'+ Achat','#F87171','#2A0F13')}${b(-1,'✓ Remboursement','#22C55E','#0F2A1A')}</div>
    ${histo.length ? `<button type="button" class="btn ghost small" style="width:100%;justify-content:center;min-height:44px;margin-top:10px;" aria-expanded="${inv.histoAv}" onclick="inv.histoAv=!inv.histoAv;dt_render()">${inv.histoAv ? 'Masquer' : 'Voir'} l’historique des achats</button>` : ''}
    ${inv.histoAv ? histo.map(inv_avanceLigne).join('') : ''}
  </div>`;
}
// les noms proposés : tous les investisseurs pour un achat, seulement ceux à qui l'on doit pour un remboursement
const inv_avanceChoix = (sens)=>inv_noms().filter(n=>sens > 0 || inv_avanceReste(n) > 0.005);
function inv_openAvance(sens){
  const noms = inv_avanceChoix(sens);
  if(!noms.length){ alert(sens > 0 ? 'Ajoute d’abord le nom d’un investisseur.' : 'Aucun achat à rembourser.'); return; }
  inv.sens = sens;
  inv.f = { personne:noms.includes(inv.filtre) ? inv.filtre : (noms.length === 1 ? noms[0] : ''), montant:'', devise:'DZD', date:todayISO(), note:'' };
  inv_go('avance');
}
function inv_avanceFormHtml(){
  const f = inv.f, achat = inv.sens > 0; inv.noms = inv_avanceChoix(inv.sens);
  return `<button class="btn ghost small" onclick="inv_go('main')">‹ Annuler</button>
    <div style="font-size:19px;font-weight:800;color:${achat ? '#F87171' : '#22C55E'};margin:10px 0;">${achat ? '+ Achat avancé' : '✓ Remboursement d’achats'}</div>
    <div class="ticket"><div class="section-label">${achat ? 'Qui a payé ?' : 'Je rembourse à'}</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">${inv.noms.map((n,i)=>`<button type="button" class="filter-chip ${f.personne === n ? 'active' : ''}" style="font-size:14px;min-height:44px;" onclick="inv.f.personne=inv.noms[${i}];dt_render()">${dt_e(n)}${achat ? '' : ' · ' + dt_fmt(inv_avanceReste(n), 'DZD')}</button>`).join('')}</div>
      <div class="field"><label>Montant (DA)</label><input type="text" inputmode="decimal" id="inv-montant" class="pt-draft" style="font-size:24px;min-height:56px;" placeholder="0" value="${dt_e(f.montant)}" oninput="inv.f.montant=this.value"></div>
      <div class="field" style="margin-top:10px;"><label>Date</label><input type="date" id="inv-date" class="pt-draft" value="${f.date}" onchange="inv.f.date=this.value"></div>
      ${achat ? `<div class="field" style="margin-top:10px;"><label>Description de l’achat</label><input type="text" id="inv-note" class="pt-draft" placeholder="Saumon, légumes…" value="${dt_e(f.note)}" oninput="inv.f.note=this.value"></div>` : ''}
      ${inv.error ? `<div role="alert" style="color:var(--rust);font-size:13px;margin-top:10px;">${dt_e(inv.error)}</div>` : ''}
      <button class="btn ${achat ? 'rouge' : ''}" style="width:100%;justify-content:center;min-height:52px;font-size:16px;margin-top:12px;" ${inv.busy ? 'disabled' : ''} onclick="inv_saveAvance()">Valider</button>
    </div>`;
}
async function inv_saveAvance(){
  if(inv.busy) return;
  const f = inv.f, montant = dt_num(f.montant);
  const echec = (msg)=>{ inv.error = msg; dt_render(); };
  if(!f.personne) return echec('Choisis la personne.');
  if(!(montant > 0)) return echec('Saisis un montant.');
  const reste = inv_avanceReste(f.personne);
  if(inv.sens < 0 && montant > reste + 0.005 && !confirm('Le reste à rembourser est de ' + inv_net(reste, 'DZD') + '. Enregistrer quand même ?')) return;
  inv.busy = true; inv.step = 'main';
  document.getElementById('dt-body').innerHTML = '';
  try{
    const p = dt_dettesCol.doc().set({ kind:'inv_avance', personne:f.personne, sens:inv.sens, montant, devise:'DZD', date:f.date || todayISO(), note:String(f.note || '').trim(), creePar:currentUser, creeLe:new Date().toISOString() });
    dt_render(); await p; pt_toast(inv.sens > 0 ? 'Achat enregistré.' : 'Remboursement enregistré.');
  }catch(e){ console.error(e); inv.step = 'avance'; inv.error = 'Non enregistré : ' + (e.message || e); }
  inv.busy = false; dt_render();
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
function inv_mainHtml(){
  const toutes = inv_lignes(), noms = inv_noms(); inv.noms = noms;
  const lignes = toutes.filter(l=>!inv.filtre || dt_norm(l.personne) === dt_norm(inv.filtre));
  const gros = (sens, txt, c, bg)=>`<button type="button" onclick="inv_open(${sens})" style="height:58px;border-radius:10px;border:1.5px solid ${c};background:${bg};color:${c};font-weight:700;font-size:15px;cursor:pointer;">${txt}</button>`;
  const ligneHtml = (l)=>{
    const fonds = !!INV_FONDS[l.type], plus = fonds ? l.type === 'versement' || (l.type === 'correction' && l.montant > 0) : l.sens > 0, reinj = l.type === 'reinjection';
    const color = reinj ? '#60A5FA' : plus ? 'var(--moss)' : 'var(--rust)';
    const titre = INV_FONDS[l.type] || (l.sens > 0 ? 'Contribution' : 'Prélèvement') + (inv.filtre ? '' : ' · ' + l.personne) + (l.sens < 0 && l.fonds === false ? ' (hors fonds)' : '');
    return `<div class="movement-row"><div><div>${dt_e(titre)}</div><div class="sub">${dt_e([fmtDateShort(l.date), l.note].filter(Boolean).join(' · '))}</div></div>
    <div style="display:flex;align-items:center;gap:6px;"><b class="mono" style="color:${color};white-space:nowrap;">${reinj ? '↻ ' : plus ? '+ ' : '− '}${dt_fmt(l.montant, l.devise)}</b>
    <button class="x-btn" aria-label="Supprimer" onclick="inv_delete('${l.id}')">✕</button></div></div>`;
  };
  const sous = (v, txt, teinte)=>`<button type="button" class="btn onglet ${teinte} ${inv.voir === v ? '' : 'ghost'}" style="justify-content:center;min-height:42px;" aria-pressed="${inv.voir === v}" onclick="inv.voir=${v};dt_render()">${txt}</button>`;
  // historique d'un investisseur : seulement après avoir touché son nom
  const historique = !inv.filtre ? '' : `<div class="section-label">Historique de ${dt_e(inv.filtre)}</div>
    <div class="grid" style="grid-template-columns:1fr 1fr 1fr;gap:6px;margin-bottom:10px;">${sous(0,'Tout','bleu')}${sous(1,'Entrées','vert')}${sous(-1,'Sorties','rouge')}</div>
    <div style="margin-bottom:12px;">${lignes.filter(l=>!inv.voir || l.sens === inv.voir).map(ligneHtml).join('') || '<div class="empty-state">Aucun mouvement.</div>'}</div>`;
  const duFonds = dt_fonds.concat(inv_lignes().filter(l=>l.sens < 0 && l.fonds !== false));
  const histoFonds = !duFonds.length ? '' : `<button type="button" class="btn ghost small" style="width:100%;justify-content:center;min-height:44px;margin-bottom:10px;" aria-expanded="${inv.histoFonds}" onclick="inv.histoFonds=!inv.histoFonds;dt_render()">${inv.histoFonds ? 'Masquer' : 'Voir'} l’historique du fonds</button>
    ${inv.histoFonds ? duFonds.sort((x,y)=>String(y.date||'').localeCompare(String(x.date||'')) || String(y.creeLe||'').localeCompare(String(x.creeLe||''))).map(ligneHtml).join('') : ''}`;
  return `<div class="ticket"><div class="section-label" style="margin-bottom:4px;">Reste investi (contributions − prélèvements − fonds de réserve)</div>
      <div class="mono" style="font-size:19px;font-weight:700;color:#60A5FA;">${MA_DEV.map(dv=>[dv, inv_total(toutes, dv, 1) - inv_total(toutes, dv, -1) - inv_fonds(dv)]).filter(x=>x[0] === 'DZD' || Math.abs(x[1]) > 0.005).map(x=>inv_net(x[1], x[0])).join(' · ')}</div></div>
    <div class="grid" style="grid-template-columns:1fr 1fr;margin-bottom:12px;">${gros(1,'+ Contribution','#22C55E','#0F2A1A')}${gros(-1,'− Prélèvement','#F87171','#2A0F13')}</div>
    ${inv_fondsHtml()}
    ${histoFonds}
    ${inv_avancesHtml()}
    <div class="ticket"><div class="section-label">Investisseurs</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">${noms.map((n,i)=>`<button type="button" class="filter-chip ${inv.filtre === n ? 'active' : ''}" style="font-size:14px;min-height:38px;" onclick="inv_filtrer(${i})">${dt_e(n)}</button>`).join('') || '<span class="pt-muted">Ajoute d’abord les noms.</span>'}</div>
      <div style="display:flex;gap:8px;"><input type="text" id="inv-nom" class="pt-draft" style="flex:1;min-width:0;" placeholder="Nom d’un investisseur" value="${dt_e(inv.nom)}" oninput="inv.nom=this.value"><button class="btn small bleu" onclick="inv_addNom()">Ajouter</button></div>
      <div class="pt-muted" style="margin-top:8px;">Touche un nom pour ${inv.filtre ? 'changer d’historique ou le masquer' : 'voir son historique'}.</div>
    </div>
    ${historique}
    ${inv_recapHtml(toutes, noms)}`;
}
function inv_formHtml(){
  const f = inv.f, fonds = inv.step === 'fonds'; inv.noms = inv_noms();
  const corr = fonds && inv.fondsType === 'correction';
  const c = corr ? ['#FBBF24','Corriger le solde du fonds'] : fonds ? (inv.fondsType === 'versement' ? ['#22C55E','+ Entrée dans le fonds'] : inv.fondsType !== 'versement' ? ['#F87171','− Sortie du fonds'] : ['#60A5FA','↻ Réinjecter dans le projet'])
    : inv.sens > 0 ? ['#22C55E','+ Contribution'] : ['#F87171','− Prélèvement'];
  const dev = (v, txt)=>`<button type="button" class="btn bleu ${f.devise === v ? '' : 'ghost'}" style="justify-content:center;min-height:44px;" aria-pressed="${f.devise === v}" onclick="inv.f.devise='${v}';dt_render()">${txt}</button>`;
  return `<button class="btn ghost small" onclick="inv_go('main')">‹ Annuler</button>
    <div style="font-size:19px;font-weight:800;color:${c[0]};margin:10px 0;">${c[1]}</div>
    <div class="ticket">
      ${fonds ? '' : `<div class="section-label">Investisseur</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">${inv.noms.map((n,i)=>`<button type="button" class="filter-chip ${f.personne === n ? 'active' : ''}" style="font-size:14px;min-height:38px;" onclick="inv.f.personne=inv.noms[${i}];dt_render()">${dt_e(n)}</button>`).join('')}</div>`}
      ${!fonds && inv.sens < 0 ? `<div class="section-label">D’où vient l’argent ?</div><div class="grid" style="grid-template-columns:1fr 1fr;margin-bottom:12px;">${[[true,'Du fonds de réserve'],[false,'Hors fonds']].map(x=>`<button type="button" class="btn bleu ${f.duFonds === x[0] ? '' : 'ghost'}" style="justify-content:center;min-height:48px;" aria-pressed="${f.duFonds === x[0]}" onclick="inv.f.duFonds=${x[0]};dt_render()">${x[1]}</button>`).join('')}</div>` : ''}
      <div class="field"><label>${corr ? 'Solde réel du fonds aujourd’hui' : 'Montant'}</label><input type="text" inputmode="decimal" id="inv-montant" class="pt-draft" style="font-size:24px;min-height:56px;" placeholder="0" value="${dt_e(f.montant)}" oninput="inv.f.montant=this.value"></div>
      <div class="grid" style="grid-template-columns:1fr 1fr;margin:10px 0;">${dev('DZD','Dinars (DA)')}${dev('EUR','Euros (€)')}</div>
      <div class="field"><label>Date</label><input type="date" id="inv-date" class="pt-draft" value="${f.date}" onchange="inv.f.date=this.value"></div>
      <div class="field" style="margin-top:10px;"><label>Note (facultatif)</label><input type="text" id="inv-note" class="pt-draft" value="${dt_e(f.note)}" oninput="inv.f.note=this.value"></div>
      ${inv.error ? `<div role="alert" style="color:var(--rust);font-size:13px;margin-top:10px;">${dt_e(inv.error)}</div>` : ''}
      <button class="btn ${(inv.step === 'fonds' ? ['sortie','reinjection'].includes(inv.fondsType) : inv.sens < 0) ? 'rouge' : ''}" style="width:100%;justify-content:center;min-height:52px;font-size:16px;margin-top:12px;" ${inv.busy ? 'disabled' : ''} onclick="${fonds ? 'inv_saveFonds()' : 'inv_save()'}">Valider</button>
    </div>`;
}

/* ---------- actions ---------- */
function inv_go(step){ inv.step = step; inv.error = ''; document.getElementById('dt-body').innerHTML = ''; dt_render(); }
function inv_filtrer(i){ inv.filtre = inv.filtre === inv.noms[i] ? '' : inv.noms[i]; inv.voir = 0; dt_render(); }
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
  if(inv.sens < 0 && typeof f.duFonds !== 'boolean') return echec('Choisis : du fonds de réserve ou hors fonds.');
  const duFonds = inv.sens < 0 && f.duFonds;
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
  const corr = inv.fondsType === 'correction';
  if(corr ? !/\d/.test(String(f.montant)) : !(montant > 0)) return echec('Saisis un montant.');
  // une correction enregistre l'écart entre le solde réel et le solde calculé
  const valeur = corr ? Math.round((montant - inv_fonds(f.devise)) * 100) / 100 : montant;
  if(corr && !valeur) return echec('Le fonds affiche déjà ce solde.');
  if((inv.fondsType === 'reinjection' || inv.fondsType === 'sortie') && montant > inv_fonds(f.devise) + 0.005 && !confirm('Le fonds de réserve ne contient que ' + inv_net(inv_fonds(f.devise), f.devise) + '. Enregistrer quand même ?')) return;
  inv.busy = true; inv.step = 'main';
  document.getElementById('dt-body').innerHTML = '';
  try{
    const p = dt_dettesCol.doc().set({ kind:'inv_fonds', type:inv.fondsType, montant:valeur, devise:f.devise, date:f.date || todayISO(), note:String(f.note || '').trim(), creePar:currentUser, creeLe:new Date().toISOString() });
    dt_render(); await p; pt_toast('Mouvement enregistré.');
  }catch(e){ console.error(e); inv.step = 'fonds'; inv.error = 'Non enregistré : ' + (e.message || e); }
  inv.busy = false; dt_render();
}
async function inv_delete(id){
  const av = dt_avances.find(x=>x.id === id);
  if(av){
    if(!confirm('Supprimer ' + (av.sens > 0 ? 'l’achat' : 'le remboursement') + ' de ' + dt_fmt(av.montant, 'DZD') + ' (' + av.personne + ') ?')) return;
    try{ await dt_dettesCol.doc(id).delete(); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
    return;
  }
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
