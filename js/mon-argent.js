/* Allo Sushi Gestion — Carnet « Mon argent » : entrées et sorties (privé, compte soufyane).
   Documents ajoutés dans dettes_perso : kind:'mvt'
     { type, sens:±1, personne, montant, devise, compteId, compteNom, effet, date, note }
   Le disponible reste celui des endroits existants (kind:'avoir') : un mouvement met à jour le solde de son compte
   (avec une ligne d'historique), sauf montant déjà passé ou argent de l'oncle (effet:false).
   Les anciennes lignes de dettes / emprunts (sans kind) restent comptées dans « je dois » / « on me doit ». */

const MA_INV = 'Investissement Allo Sushi', MA_PRETS = 'Prêts et emprunts', MA_PERSO = 'Personnel';
const MA_ONCLE = 'Mon oncle', MA_MOI = 'Moi';
const MA_VIOLET = ['#A78BFA','#221B36'], MA_JAUNE = ['#FBBF24','#2A2410'], MA_BLEU = ['#60A5FA','#13233F'], MA_GRIS = ['#A8A29E','#242220'];
const MA_TYPES = {
  retour:    { sens:+1, nom:'Retour d’investissement', act:MA_INV,   qui:'associe',  c:MA_VIOLET, ic:'↩', aide:'Je récupère une partie de ma mise' },
  emprunte:  { sens:+1, nom:'J’emprunte',              act:MA_PRETS, qui:'personne', c:['#F87171','#2A0F13'], ic:'+', aide:'Je reçois, je devrai rendre' },
  recu:      { sens:+1, nom:'On me rembourse',         act:MA_PRETS, qui:'personne', c:MA_BLEU,   ic:'✓', aide:'On me rend mon prêt' },
  autre_in:  { sens:+1, nom:'Autre entrée',            act:MA_PERSO, qui:'',         c:MA_GRIS,   ic:'…', aide:'Tout le reste' },
  invest:    { sens:-1, nom:'Investissement',          act:MA_INV,   qui:'associe',  c:MA_VIOLET, ic:'▲', aide:'Je mets de l’argent dans Allo Sushi' },
  prete:     { sens:-1, nom:'Je prête',                act:MA_PRETS, qui:'personne', c:MA_BLEU,   ic:'→', aide:'On devra me le rendre' },
  rembourse: { sens:-1, nom:'Je rembourse',            act:MA_PRETS, qui:'personne', c:MA_JAUNE,  ic:'✓', aide:'Je rends ce que je dois' },
  autre_out: { sens:-1, nom:'Autre sortie',            act:MA_PERSO, qui:'',         c:MA_GRIS,   ic:'…', aide:'Tout le reste' }
};
const MA_DEV = ['DZD','EUR'];
const ma = { step:'main', dir:1, type:null, f:{}, fWho:'', fAct:'', error:'', busy:false, noms:[] };

/* ---------- données ---------- */
function ma_noms(){
  const vus = new Map();
  dt_dettes.map(d=>d.personne)
    .concat(dt_mvts.filter(m=>MA_TYPES[m.type] && MA_TYPES[m.type].qui === 'personne').map(m=>m.personne))
    .forEach(n=>{ const k = dt_norm(n); if(k && !vus.has(k)) vus.set(k, String(n).trim()); });
  return Array.from(vus.values()).sort((a,b)=>a.localeCompare(b));
}
// toutes les lignes du journal : mouvements + anciennes lignes dette / emprunt
function ma_lignes(){
  const mv = dt_mvts.filter(m=>MA_TYPES[m.type]).map(m=>({ ...m, titre:MA_TYPES[m.type].nom, act:MA_TYPES[m.type].act }));
  const old = dt_dettes.map(d=>({ id:d.id, ancienneLigne:true, type:d.type, titre:d.type === 'dette' ? 'Je dois (saisi avant)' : 'On me doit (saisi avant)',
    act:MA_PRETS, personne:d.personne, montant:d.montant, devise:d.devise, date:d.date, note:d.note, creeLe:d.creeLe }));
  return mv.concat(old).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')) || String(b.creeLe||'').localeCompare(String(a.creeLe||'')));
}
const ma_somme = (lignes, devise, types)=>lignes.filter(l=>l.devise === devise && types.includes(l.type)).reduce((s,l)=>s + (Number(l.montant) || 0), 0);
// je dois / on me doit, sur les lignes données
function ma_jeDois(l, dv){ return ma_somme(l, dv, ['dette','emprunte']) - ma_somme(l, dv, ['rembourse']); }
function ma_onMeDoit(l, dv){ return ma_somme(l, dv, ['emprunt','prete']) - ma_somme(l, dv, ['recu']); }
// investissement d'un associé
function ma_asso(l, nom, dv){
  const mine = l.filter(x=>x.personne === nom);
  const apport = ma_somme(mine, dv, ['invest']), retrait = ma_somme(mine, dv, ['retour']);
  return { apport, retrait, reste:apport - retrait };
}
const ma_signe = (n, dv)=>(n < -0.005 ? '− ' : '+ ') + dt_fmt(n, dv);
// n'affiche les euros que s'il y en a
function ma_parDevise(fn){
  const out = MA_DEV.map(dv=>[dv, fn(dv)]).filter(x=>x[0] === 'DZD' || Math.abs(x[1]) > 0.005);
  return out.map(x=>dt_fmt(x[1], x[0])).join(' · ');
}
function ma_verdict(lignes){
  const who = ma.fWho, act = ma.fAct;
  const inv = (nom)=>'à récupérer ' + ma_parDevise(dv=>ma_asso(lignes, nom, dv).reste);
  if(who === MA_MOI || who === MA_ONCLE) return inv(who);
  if(who){
    const parts = [];
    MA_DEV.forEach(dv=>{ const n = ma_onMeDoit(lignes, dv) - ma_jeDois(lignes, dv); if(n > 0.005) parts.push('me doit ' + dt_fmt(n, dv)); if(n < -0.005) parts.push('je lui dois ' + dt_fmt(n, dv)); });
    return parts.join(' · ') || 'soldé';
  }
  if(act === MA_INV) return inv(MA_MOI);
  if(act === MA_PRETS) return 'on me doit ' + ma_parDevise(dv=>ma_onMeDoit(lignes, dv)) + ' / je dois ' + ma_parDevise(dv=>ma_jeDois(lignes, dv));
  const t = dt_avoirTotals();
  if(!act) return MA_DEV.filter(dv=>dv === 'DZD' || t[dv]).map(dv=>(t[dv] < 0 ? '− ' : '') + dt_fmt(t[dv], dv)).join(' · ');
  return MA_DEV.map(dv=>[dv, dt_mvts.filter(m=>m.devise === dv && MA_TYPES[m.type] && MA_TYPES[m.type].act === act).reduce((s,m)=>s + m.sens * m.montant, 0)])
    .filter(x=>x[0] === 'DZD' || x[1]).map(x=>ma_signe(x[1], x[0])).join(' · ');
}

/* ---------- affichage ---------- */
function ma_partsHtml(lignes){
  return MA_DEV.map(dv=>{
    const a = ma_asso(lignes, MA_MOI, dv), b = ma_asso(lignes, MA_ONCLE, dv), total = a.apport + b.apport;
    if(!total && !a.retrait && !b.retrait) return '';
    const pa = total ? Math.round(a.apport / total * 100) : 0;
    const col = (titre, x, pct)=>`<div><b>${titre}${total ? ' · ' + pct + ' %' : ''}</b><br>Apporté ${dt_fmt(x.apport, dv)}<br>Récupéré ${dt_fmt(x.retrait, dv)}<br><b>Reste ${x.reste < 0 ? '− ' : ''}${dt_fmt(x.reste, dv)}</b></div>`;
    const ecart = a.reste - b.reste;
    return `<div class="ticket"><div class="section-label">Part de chacun (${dt_unit(dv)})</div>
      <div class="grid" style="grid-template-columns:1fr 1fr;font-size:13px;line-height:1.7;">${col('Toi', a, pa)}${col('Ton oncle', b, 100 - pa)}</div>
      ${Math.abs(ecart) > 0.005 ? `<div class="pt-muted" style="margin-top:8px;">Écart : ${ecart > 0 ? 'tu as' : 'ton oncle a'} ${dt_fmt(ecart, dv)} de plus à récupérer.</div>` : ''}</div>`;
  }).join('');
}
function ma_mainHtml(){
  const t = dt_avoirTotals(), toutes = ma_lignes(), noms = ma_noms();
  const lignes = toutes.filter(l=>(!ma.fWho || dt_norm(l.personne) === dt_norm(ma.fWho)) && (!ma.fAct || l.act === ma.fAct));
  const flux = (sens)=>ma_parDevise(dv=>lignes.filter(l=>l.sens === sens && l.devise === dv && !(!l.effet && (l.type === 'emprunte' || l.type === 'prete')) && (ma.fWho === MA_ONCLE || l.personne !== MA_ONCLE)).reduce((s,l)=>s + l.montant, 0));
  const big = (dv, label, color)=>`<div class="ticket" style="margin:0;"><div class="section-label" style="margin-bottom:4px;">${label}</div><div class="mono" style="font-size:19px;font-weight:700;color:${color};">${t[dv] < 0 ? '− ' : ''}${dt_fmt(t[dv], dv)}</div></div>`;
  const gros = (sens, txt, c, bg)=>`<button type="button" onclick="ma_pick(${sens})" style="height:58px;border-radius:10px;border:1.5px solid ${c};background:${bg};color:${c};font-weight:700;font-size:15px;cursor:pointer;">${txt}</button>`;
  const du = (label, fn, color)=>`<div class="ticket" style="margin:0;border-color:${color};"><div class="section-label" style="margin-bottom:4px;">${label}</div><div class="mono" style="font-size:16px;font-weight:700;color:${color};">${ma_parDevise(dv=>fn(toutes, dv))}</div></div>`;
  const direct = (type, txt, c, bg, fg)=>`<button type="button" onclick="ma_open('${type}')" style="height:58px;border-radius:10px;border:1.5px solid ${c};background:${bg};color:${fg};font-weight:700;font-size:15px;cursor:pointer;">${txt}</button>`;
  const opt = (v, txt, cur)=>`<option value="${dt_e(v)}" ${cur === v ? 'selected' : ''}>${dt_e(txt)}</option>`;
  ma.noms = noms;
  const rows = lignes.map(l=>{
    const oncle = l.personne === MA_ONCLE;
    const dette = l.type === 'emprunte' || l.type === 'dette', creance = l.type === 'prete' || l.type === 'emprunt';
    const color = dette ? 'var(--rust)' : creance ? 'var(--forest-light)' : oncle ? 'var(--ink-muted)' : l.sens > 0 ? 'var(--moss)' : 'var(--rust)';
    const sub = [fmtDateShort(l.date), l.ancienneLigne ? '' : (l.effet ? l.compteNom : 'solde inchangé'), l.note].filter(Boolean).join(' · ');
    return `<div class="movement-row"><div><div>${dt_e(l.titre)}${l.personne && l.personne !== MA_MOI ? ' · ' + dt_e(l.personne) : ''}</div><div class="sub">${dt_e(sub)}</div></div>
      <div style="display:flex;align-items:center;gap:6px;"><b class="mono" style="color:${color};white-space:nowrap;">${dette || creance ? '' : l.sens > 0 ? '+ ' : '− '}${dt_fmt(l.montant, l.devise)}</b>
      ${l.ancienneLigne ? '' : `<button class="x-btn" aria-label="Supprimer" onclick="ma_delete('${l.id}')">✕</button>`}</div></div>`;
  }).join('');
  return `<div class="grid" style="grid-template-columns:1fr 1fr;margin-bottom:12px;">${big('DZD','Dinars','var(--ink)')}${big('EUR','Euros','var(--forest-light)')}</div>
    <div class="grid" style="grid-template-columns:1fr 1fr;margin-bottom:12px;">${du('Je dois', ma_jeDois, 'var(--rust)')}${du('On me doit', ma_onMeDoit, 'var(--forest-light)')}</div>
    <div class="grid" style="grid-template-columns:1fr 1fr;margin-bottom:12px;">${gros(1,'↓ Entrée','#22C55E','#0F2A1A')}${gros(-1,'↑ Sortie','#F87171','#2A0F13')}${direct('emprunte','Dette · je dois','#DC2626','#DC2626','#FFFFFF')}${direct('prete','Prêt · on me doit','#2563EB','#2563EB','#FFFFFF')}</div>
    <div class="ticket">
      <div class="section-label">Soldes et mouvements</div>
      <div class="grid" style="grid-template-columns:1fr 1fr;">
        <div class="field"><label>Par personne</label><select id="ma-fwho" onchange="ma_filter('fWho', this.value)">${opt('','Tous',ma.fWho)}${[MA_MOI, MA_ONCLE].concat(noms).map(n=>opt(n,n,ma.fWho)).join('')}</select></div>
        <div class="field"><label>Par activité</label><select id="ma-fact" onchange="ma_filter('fAct', this.value)">${opt('','Toutes',ma.fAct)}${[MA_INV, MA_PRETS, MA_PERSO].map(n=>opt(n,n,ma.fAct)).join('')}</select></div>
      </div>
      <div style="background:var(--paper);border-radius:8px;padding:10px;margin-top:10px;font-size:13.5px;line-height:1.8;">
        <div class="row-between"><span class="pt-muted">Entrées</span><b style="color:var(--moss);">${flux(1)}</b></div>
        <div class="row-between"><span class="pt-muted">Sorties</span><b style="color:var(--rust);">${flux(-1)}</b></div>
        <div class="row-between" style="border-top:1px solid var(--line);gap:8px;"><b>${ma.fWho || ma.fAct ? 'Solde du filtre' : 'Disponible'}</b><b style="text-align:right;">${ma_verdict(lignes)}</b></div>
      </div>
    </div>
    ${ma.fAct === MA_INV ? ma_partsHtml(toutes) : ''}
    ${rows || '<div class="empty-state">Aucun mouvement.</div>'}
    <div style="text-align:center;margin-top:14px;"><button class="btn ghost small" onclick="ma_go('gestion')">⚙ Mes comptes et anciennes lignes</button></div>`;
}
function ma_pickHtml(){
  const c = ma.dir > 0 ? ['#22C55E','#0F2A1A','↓ Entrée : quel type ?'] : ['#F87171','#2A0F13','↑ Sortie : quel type ?'];
  return `<button class="btn ghost small" onclick="ma_go('main')">‹ Retour</button>
    <div style="font-size:19px;font-weight:800;border-radius:10px;padding:12px 14px;margin:10px 0;background:${c[1]};color:${c[0]};border:1.5px solid ${c[0]};">${c[2]}</div>` +
    Object.keys(MA_TYPES).filter(k=>MA_TYPES[k].sens === ma.dir).map(k=>{
      const t = MA_TYPES[k];
      return `<button type="button" onclick="ma_open('${k}')" style="display:flex;align-items:center;gap:14px;width:100%;text-align:left;min-height:82px;padding:12px 14px;margin-bottom:10px;border-radius:12px;border:2px solid ${t.c[0]};background:${t.c[1]};cursor:pointer;">
        <span aria-hidden="true" style="flex:none;width:46px;height:46px;border-radius:12px;background:${t.c[0]};color:#0B0F0D;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:800;">${t.ic}</span>
        <span><span style="display:block;font-size:17px;font-weight:800;color:${t.c[0]};">${t.nom}</span><span style="display:block;font-size:13px;color:var(--ink);margin-top:3px;">${t.aide}</span></span></button>`;
    }).join('');
}
function ma_comptes(dv){ return dt_avoirs.filter(a=>a.devise === dv); }
function ma_formHtml(){
  const t = MA_TYPES[ma.type], f = ma.f, comptes = ma_comptes(f.devise);
  const choix = (champ, val, txt)=>`<button type="button" class="btn ${f[champ] === val ? '' : 'ghost'}" style="justify-content:center;min-height:44px;" aria-pressed="${f[champ] === val}" onclick="ma_set('${champ}','${val}')">${txt}</button>`;
  const argent = (val, txt)=>`<button type="button" class="btn ${f.ancien === val ? '' : 'ghost'}" style="justify-content:center;min-height:44px;" aria-pressed="${f.ancien === val}" onclick="ma.f.ancien=${val};dt_render()">${txt}</button>`;
  ma.noms = ma_noms();
  let qui = '';
  if(t.qui === 'associe') qui = `<div class="section-label">Associé</div><div class="grid" style="grid-template-columns:1fr 1fr;margin-bottom:12px;">${choix('personne', MA_MOI, 'Moi')}${choix('personne', MA_ONCLE, 'Mon oncle')}</div>`;
  if(t.qui === 'personne') qui = `<div class="section-label">Personne</div>
    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">${ma.noms.map((n,i)=>`<button type="button" class="filter-chip ${f.personne === n ? 'active' : ''}" style="font-size:14px;min-height:38px;" onclick="ma_nom(${i})">${dt_e(n)}</button>`).join('')}</div>
    <input type="text" id="ma-nom" class="pt-draft" style="margin-bottom:12px;" placeholder="+ Nouveau nom" value="${ma.noms.includes(f.personne) ? '' : dt_e(f.personne)}" oninput="ma.f.personne=this.value">`;
  return `<button class="btn ghost small" onclick="ma_go('main')">‹ Annuler</button>
    <div style="font-size:19px;font-weight:800;color:${t.c[0]};margin:10px 0;">${t.nom}</div>
    <div class="ticket">
      ${qui}
      <div class="field"><label>Montant</label><input type="text" inputmode="decimal" id="ma-montant" class="pt-draft" style="font-size:24px;min-height:56px;" placeholder="0" value="${dt_e(f.montant)}" oninput="ma.f.montant=this.value"></div>
      <div class="grid" style="grid-template-columns:1fr 1fr;margin:10px 0;">${choix('devise','DZD','Dinars (DA)')}${choix('devise','EUR','Euros (€)')}</div>
      <div class="field"><label>Compte</label><select id="ma-compte" onchange="ma.f.compteId=this.value">${comptes.map(a=>`<option value="${a.id}" ${f.compteId === a.id ? 'selected' : ''}>${dt_e(a.nom)}</option>`).join('') || '<option value="">Espèces (nouveau)</option>'}</select></div>
      <div class="field" style="margin-top:10px;"><label>Date</label><input type="date" id="ma-date" class="pt-draft" value="${f.date}" onchange="ma.f.date=this.value"></div>
      <div class="field" style="margin-top:10px;"><label>Note (facultatif)</label><input type="text" id="ma-note" class="pt-draft" value="${dt_e(f.note)}" oninput="ma.f.note=this.value"></div>
      ${ma.type === 'emprunte' || ma.type === 'prete'
        ? `<div class="section-label" style="margin-top:12px;">Mon solde</div><div class="grid" style="grid-template-columns:1fr 1fr;">${argent(false, ma.type === 'emprunte' ? 'J’ai reçu l’argent' : 'J’ai donné l’argent')}${argent(true, 'Ne pas changer')}</div>`
        : `<label style="display:flex;gap:10px;align-items:center;margin-top:12px;font-size:13px;"><input type="checkbox" style="width:22px;height:22px;flex:none;" ${f.ancien ? 'checked' : ''} onchange="ma.f.ancien=this.checked"> Ancien montant : ne pas changer mon solde</label>`}
      ${ma.error ? `<div role="alert" style="color:var(--rust);font-size:13px;margin-top:10px;">${dt_e(ma.error)}</div>` : ''}
      <button class="btn" style="width:100%;justify-content:center;min-height:52px;font-size:16px;margin-top:12px;" ${ma.busy ? 'disabled' : ''} onclick="ma_save()">Valider</button>
    </div>`;
}
function dt_render(){
  if(activeModule !== 'dettes') return;
  const body = document.getElementById('dt-body'); if(!body) return;
  if(!dt_ready){ body.innerHTML = '<div class="empty-state">Chargement…</div>'; return; }
  if(ma.step === 'gestion'){ dt_renderGestion(); return; }
  const st = pt_saveInputs(body);
  // les champs du formulaire sont gardés dans ma.f : on ne restaure que le curseur
  body.innerHTML = ma.step === 'pick' ? ma_pickHtml() : ma.step === 'form' ? ma_formHtml() : ma_mainHtml();
  if(ma.step === 'form') pt_restoreInputs(st, true);
}

/* ---------- actions ---------- */
function ma_go(step){ ma.step = step; ma.error = ''; document.getElementById('dt-body').innerHTML = ''; dt_render(); }
function ma_pick(sens){ ma.dir = sens; ma_go('pick'); }
function ma_open(type){
  ma.type = type;
  const premier = ma_comptes('DZD')[0];
  ma.f = { personne:MA_TYPES[type].qui === 'associe' ? MA_MOI : '', montant:'', devise:'DZD', compteId:premier ? premier.id : '', date:todayISO(), note:'', ancien:false };
  ma_go('form');
}
function ma_set(champ, val){
  ma.f[champ] = val;
  if(champ === 'devise'){ const c = ma_comptes(val)[0]; ma.f.compteId = c ? c.id : ''; }
  dt_render();
}
function ma_nom(i){ ma.f.personne = ma.noms[i]; const el = document.getElementById('ma-nom'); if(el) el.value = ''; dt_render(); }
function ma_filter(champ, val){ ma[champ] = val; dt_render(); }

async function ma_save(){
  if(ma.busy) return;
  const t = MA_TYPES[ma.type], f = ma.f, montant = dt_num(f.montant);
  const echec = (msg)=>{ ma.error = msg; dt_render(); };
  if(!(montant > 0)) return echec('Saisis un montant.');
  let personne = t.qui ? String(f.personne || '').trim() : '';
  if(t.qui && !personne) return echec('Saisis le nom.');
  if(t.qui === 'personne') personne = ma_noms().find(n=>dt_norm(n) === dt_norm(personne)) || personne;
  const effet = !f.ancien && personne !== MA_ONCLE;
  let compte = effet ? (dt_avoirs.find(a=>a.id === f.compteId && a.devise === f.devise) || ma_comptes(f.devise)[0]) : null;
  const solde = compte ? Number(compte.montant) || 0 : 0;
  if(effet && t.sens < 0 && montant > solde && !confirm('Le compte ne contient que ' + dt_fmt(solde, f.devise) + '. Enregistrer quand même ?')) return;

  const now = new Date().toISOString(), date = f.date || todayISO(), batch = db.batch();
  let compteId = compte ? compte.id : '', compteNom = compte ? compte.nom : '';
  if(effet){
    const apres = Math.round((solde + t.sens * montant) * 100) / 100;
    if(compte) batch.update(dt_dettesCol.doc(compteId), { montant:apres, maj:todayISO() });
    else{
      const r = dt_dettesCol.doc(); compteId = r.id; compteNom = 'Espèces';
      batch.set(r, { kind:'avoir', nom:compteNom, devise:f.devise, montant:apres, maj:todayISO(), creePar:currentUser, creeLe:now });
    }
    batch.set(dt_dettesCol.doc(), { kind:'avoir_histo', avoirId:compteId, date:todayISO(), ancien:compte ? solde : null, montant:apres, creePar:currentUser, creeLe:now });
  }
  batch.set(dt_dettesCol.doc(), { kind:'mvt', type:ma.type, sens:t.sens, personne, montant, devise:f.devise, compteId, compteNom, effet, date, note:String(f.note || '').trim(), creePar:currentUser, creeLe:now });

  ma.busy = true; ma.step = 'main'; ma.fWho = ''; ma.fAct = '';
  document.getElementById('dt-body').innerHTML = '';
  try{ const p = batch.commit(); dt_render(); await p; pt_toast('Mouvement enregistré.'); }
  catch(e){ console.error(e); ma.step = 'form'; ma.error = 'Non enregistré : ' + (e.message || e); }
  ma.busy = false; dt_render();
}

async function ma_delete(id){
  const m = dt_mvts.find(x=>x.id === id); if(!m) return;
  if(!confirm('Supprimer « ' + MA_TYPES[m.type].nom + ' » de ' + dt_fmt(m.montant, m.devise) + ' ?' + (m.effet ? '\nLe solde du compte sera corrigé.' : ''))) return;
  const batch = db.batch();
  batch.delete(dt_dettesCol.doc(id));
  const compte = m.effet ? dt_avoirs.find(a=>a.id === m.compteId) : null;
  if(compte){
    const avant = Number(compte.montant) || 0, apres = Math.round((avant - m.sens * m.montant) * 100) / 100;
    batch.update(dt_dettesCol.doc(compte.id), { montant:apres, maj:todayISO() });
    batch.set(dt_dettesCol.doc(), { kind:'avoir_histo', avoirId:compte.id, date:todayISO(), ancien:avant, montant:apres, creePar:currentUser, creeLe:new Date().toISOString() });
  }
  try{ await batch.commit(); }catch(e){ console.error(e); alert('Erreur : ' + (e.message || e)); }
}
