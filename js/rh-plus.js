/* Allo Sushi Gestion — RH : « Planning » (horaires de la semaine) et « Dossiers du personnel » (fiche administrative).
   L'équipe vient de la liste unique des employés du logiciel (pos_staff/equipe).
   Données : pl_semaines/{lundi AAAA-MM-JJ} = { cases:{ <idEmployé>:{ 0..6:<code> } }, note, maj, par }
             pl_config/reglages = { creneaux:[{ c, nom, h }] }
             rh_dossiers/{idEmployé} = { nomComplet, naissance, adresse, tel, cni, nss, entree, contrat, finContrat, salaire, urgence, notes, pieces:{ <clé>:bool }, maj, par }
   Accès : planning = lecture pour tous les comptes, écriture administrateur ou droit « planning » ; dossiers = administrateur seul.
   Préfixes : pl_, rh_ */
const PL = { started:false, lundi:null, sem:{}, cfg:{}, un:null, err:'' };
const PL_DEFAUT = [{ c:'M', nom:'Matin', h:'' }, { c:'S', nom:'Soir', h:'' }, { c:'J', nom:'Journée', h:'' }, { c:'R', nom:'Repos', h:'' }];
const PL_JOURS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
const pl_creneaux = ()=>(PL.cfg.creneaux && PL.cfg.creneaux.length) ? PL.cfg.creneaux : PL_DEFAUT;
const pl_peut = ()=>op_isAdmin() || !!(session && session.permissions && session.permissions.planning);
function pl_lundiDe(d){ const x = new Date(d); const k = x.getDay(); x.setDate(x.getDate() + (k === 0 ? -6 : 1 - k)); return toLocalISO(x); }
function pl_start(){
  op_equipe(pl_render);
  if(!PL.started){ PL.started = true; PL.lundi = pl_lundiDe(new Date()); db.collection('pl_config').doc('reglages').onSnapshot(s=>{ PL.cfg = s.exists ? s.data() : {}; pl_render(); }, ()=>{}); }
  pl_ecouter();
}
function pl_ecouter(){
  if(PL.un) PL.un();
  PL.un = db.collection('pl_semaines').doc(PL.lundi).onSnapshot(s=>{ PL.sem = s.exists ? s.data() : {}; PL.err = ''; pl_render(); }, e=>{ PL.err = e.code || e.message; pl_render(); });
}
function pl_semaine(n){ const d = new Date(PL.lundi + 'T00:00:00'); d.setDate(d.getDate() + 7 * n); PL.lundi = toLocalISO(d); pl_ecouter(); pl_render(); }
function pl_render(){
  const el = document.getElementById('pl-body'); if(!el || activeModule !== 'planning') return;
  const eq = (OP.equipe || []).slice().sort((a, b)=>(a.role || '').localeCompare(b.role || '') || a.nom.localeCompare(b.nom)), C = pl_creneaux(), cases = PL.sem.cases || {}, peut = pl_peut();
  const jours = PL_JOURS.map((j, i)=>{ const d = new Date(PL.lundi + 'T00:00:00'); d.setDate(d.getDate() + i); return j + ' ' + d.getDate(); });
  let h = `<div class="ticket" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><button class="btn ghost small" onclick="pl_semaine(-1)">◀</button><b>Semaine du ${op_date(PL.lundi)}</b><button class="btn ghost small" onclick="pl_semaine(1)">▶</button></div>`;
  if(PL.err) h += `<div class="ticket" style="color:var(--rust)">${esc(PL.err)}</div>`;
  if(!eq.length) return el.innerHTML = h + '<div class="ticket">La liste des employés arrive du logiciel de caisse (Réglages › Personnel) dès qu\'il est connecté à internet.</div>';
  h += '<div class="ticket" style="padding:0;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:13px;text-align:center"><tr style="color:var(--ink-muted)"><th style="padding:8px;text-align:left">Employé</th>' + jours.map(j=>`<th>${j}</th>`).join('') + '</tr>';
  const parJour = Array(7).fill(0);
  for(const e of eq){
    h += `<tr style="border-top:1px solid var(--line)"><td style="padding:6px 8px;text-align:left;white-space:nowrap"><b>${esc(e.nom)}</b><div class="stat-label">${esc(OP_ROLES[e.role] || e.role || '')}${e.poste ? ' · ' + esc(e.poste) : ''}</div></td>`;
    for(let i = 0; i < 7; i++){
      const v = (cases[e.id] || {})[i] || '', cr = C.find(x=>x.c === v); if(v && v !== 'R') parJour[i]++;
      const coul = !v ? '' : v === 'R' ? 'background:var(--wrap-bg);color:var(--ink-muted)' : 'background:var(--moss-bg);color:var(--moss)';
      h += peut ? `<td style="padding:3px"><select style="width:100%;min-width:58px;padding:4px;${coul}" onchange="pl_set('${esc(e.id)}',${i},this.value)"><option value=""></option>${C.map(x=>`<option value="${esc(x.c)}" ${x.c === v ? 'selected' : ''}>${esc(x.c)}</option>`).join('')}</select></td>`
        : `<td style="padding:6px;${coul}" title="${esc(cr ? cr.nom + ' ' + cr.h : '')}">${esc(v)}</td>`;
    }
    h += '</tr>';
  }
  h += '<tr style="border-top:2px solid var(--line);color:var(--ink-muted)"><td style="padding:6px 8px;text-align:left">Présents</td>' + parJour.map(n=>`<td><b>${n}</b></td>`).join('') + '</tr></table></div>';
  h += '<div class="ticket stat-label">' + C.map(x=>`<b>${esc(x.c)}</b> = ${esc(x.nom)}${x.h ? ' (' + esc(x.h) + ')' : ''}`).join(' · ') + '</div>';
  if(peut) h += `<div class="ticket" style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn ghost small" onclick="pl_copier()">📋 Copier la semaine précédente</button><button class="btn ghost small" onclick="pl_partager()">📤 Envoyer sur WhatsApp</button>${op_isAdmin() ? '<button class="btn ghost small" onclick="pl_regl()">⚙️ Créneaux</button>' : ''}</div>`;
  el.innerHTML = h;
}
async function pl_set(id, i, v){
  try{ await db.collection('pl_semaines').doc(PL.lundi).set({ cases:{ [id]:{ [i]:v } }, maj:new Date().toISOString(), par:op_qui() }, { merge:true }); }catch(e){ alert('Échec : ' + (e.code || e.message)); }
}
async function pl_copier(){
  const d = new Date(PL.lundi + 'T00:00:00'); d.setDate(d.getDate() - 7);
  try{ const s = await db.collection('pl_semaines').doc(toLocalISO(d)).get(); if(!s.exists){ alert('Rien la semaine précédente.'); return; }
    if(Object.keys(PL.sem.cases || {}).length && !confirm('Remplacer le planning de cette semaine ?')) return;
    await db.collection('pl_semaines').doc(PL.lundi).set({ cases:s.data().cases || {}, maj:new Date().toISOString(), par:op_qui() }); }catch(e){ alert('Échec : ' + (e.code || e.message)); }
}
function pl_partager(){
  const C = pl_creneaux(), cases = PL.sem.cases || {};
  let t = '*Planning Allo Sushi — semaine du ' + op_date(PL.lundi) + '*\n';
  for(const e of OP.equipe || []){ const c = cases[e.id] || {}; t += '\n' + e.nom + ' : ' + PL_JOURS.map((j, i)=>j + ' ' + (c[i] || '—')).join(', '); }
  t += '\n\n' + C.map(x=>x.c + ' = ' + x.nom + (x.h ? ' ' + x.h : '')).join(' · ');
  window.open('https://wa.me/?text=' + encodeURIComponent(t), '_blank');
}
function pl_regl(){
  PL.edit = JSON.parse(JSON.stringify(pl_creneaux()));
  const dess = ()=>`<div class="section-label">Créneaux du planning</div>${PL.edit.map((x, i)=>`<div style="display:grid;grid-template-columns:60px 1fr 1fr 34px;gap:6px;margin-bottom:6px"><input value="${esc(x.c)}" maxlength="3" onchange="PL.edit[${i}].c=this.value.trim().toUpperCase()"><input value="${esc(x.nom)}" onchange="PL.edit[${i}].nom=this.value"><input value="${esc(x.h)}" placeholder="horaires" onchange="PL.edit[${i}].h=this.value"><button class="btn ghost small" onclick="PL.edit.splice(${i},1);pl_reglD()">✕</button></div>`).join('')}
    <button class="btn ghost small" onclick="PL.edit.push({c:'',nom:'',h:''});pl_reglD()">+ Créneau</button><div style="display:flex;gap:8px;margin-top:12px"><button class="btn" onclick="pl_reglOk()">Enregistrer</button><button class="btn ghost" onclick="op_fermer()">Annuler</button></div>`;
  PL.reglD = ()=>{ const m = document.getElementById('op-modal'); if(m) m.firstChild.innerHTML = dess(); else op_modal(dess()); };
  PL.reglD();
}
function pl_reglD(){ PL.reglD(); }
async function pl_reglOk(){ try{ await db.collection('pl_config').doc('reglages').set({ creneaux:PL.edit.filter(x=>x.c && x.nom) }); op_fermer(); }catch(e){ alert('Échec : ' + (e.code || e.message)); } }

/* ---------- Dossiers du personnel (administrateur) ---------- */
const RH = { started:false, dos:{}, sel:null, err:'' };
const RH_PIECES = [['cni', 'Copie de la carte d\'identité'], ['photo', 'Photos'], ['contrat', 'Contrat signé'], ['cnas', 'Affiliation CNAS'], ['casier', 'Casier judiciaire'], ['medical', 'Certificat médical'], ['rib', 'RIB / compte CCP']];
function rh_start(){
  op_equipe(rh_render);
  if(!RH.started){ RH.started = true; db.collection('rh_dossiers').onSnapshot(s=>{ RH.dos = {}; s.docs.forEach(d=>{ RH.dos[d.id] = d.data(); }); RH.err = ''; rh_render(); }, e=>{ RH.err = e.code || e.message; rh_render(); }); }
  rh_render();
}
function rh_render(){
  const el = document.getElementById('rh-body'); if(!el || activeModule !== 'dossiers') return;
  const eq = (OP.equipe || []).slice().sort((a, b)=>a.nom.localeCompare(b.nom)), J = op_today(), dans30 = toLocalISO(new Date(Date.now() + 30 * 864e5));
  let h = RH.err ? `<div class="ticket" style="color:var(--rust)">${esc(RH.err)}</div>` : '';
  const alertes = eq.map(e=>{ const d = RH.dos[e.id] || {}; return d.finContrat && d.finContrat <= dans30 ? `${esc(e.nom)} : fin de contrat le ${op_date(d.finContrat)}${d.finContrat < J ? ' (dépassée)' : ''}` : null; }).filter(Boolean);
  if(alertes.length) h += '<div class="ticket" style="color:var(--amber)"><div class="section-label">À surveiller</div>' + alertes.map(a=>'<div>⚠️ ' + a + '</div>').join('') + '</div>';
  h += '<div class="ticket" style="padding:0;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:13.5px"><tr style="text-align:left;color:var(--ink-muted)"><th style="padding:8px">Employé</th><th>Contrat</th><th>Entrée</th><th>Pièces</th></tr>';
  for(const e of eq){
    const d = RH.dos[e.id] || {}, nbP = RH_PIECES.filter(([k])=>(d.pieces || {})[k]).length;
    h += `<tr style="border-top:1px solid var(--line);cursor:pointer" onclick="rh_ouvrir('${esc(e.id)}')"><td style="padding:8px"><b>${esc(d.nomComplet || e.nom)}</b><div class="stat-label">${esc(OP_ROLES[e.role] || e.role || '')}</div></td>
      <td>${esc(d.contrat || '—')}${d.finContrat ? '<div class="stat-label">jusqu\'au ' + op_date(d.finContrat) + '</div>' : ''}</td><td>${d.entree ? op_date(d.entree) : '—'}</td><td style="${nbP < RH_PIECES.length ? 'color:var(--amber)' : 'color:var(--moss)'}">${nbP} / ${RH_PIECES.length}</td></tr>`;
  }
  if(!eq.length) h += '<tr><td style="padding:8px" colspan="4">La liste des employés arrive du logiciel de caisse dès qu\'il est connecté à internet.</td></tr>';
  el.innerHTML = h + '</table></div>';
}
function rh_ouvrir(id){
  const e = (OP.equipe || []).find(x=>x.id === id) || { nom:id }, d = RH.dos[id] || {};
  op_modal(`<div class="section-label">Dossier du personnel</div><h3 style="margin:0 0 10px">${esc(e.nom)}</h3>
    <div class="grid grid-2">${op_champ('rh-nc', 'Nom et prénom complets', d.nomComplet || '')}${op_champ('rh-nais', 'Date de naissance', d.naissance || '', { type:'date' })}
    ${op_champ('rh-tel', 'Téléphone', d.tel || e.tel || '')}${op_champ('rh-adr', 'Adresse', d.adresse || '')}
    ${op_champ('rh-cni', 'N° carte d\'identité', d.cni || '')}${op_champ('rh-nss', 'N° sécurité sociale (CNAS)', d.nss || '')}
    ${op_champ('rh-ent', 'Date d\'entrée', d.entree || '', { type:'date' })}${op_champ('rh-ct', 'Contrat', d.contrat || '', { liste:[['', '—'], ['CDI', 'CDI'], ['CDD', 'CDD'], ['Essai', 'Période d\'essai'], ['Saisonnier', 'Saisonnier'], ['Stage', 'Stage / apprenti']] })}
    ${op_champ('rh-fin', 'Fin du contrat (CDD, essai)', d.finContrat || '', { type:'date' })}${op_champ('rh-sal', 'Salaire de base (DA)', d.salaire || '', { type:'number' })}</div>
    ${op_champ('rh-urg', 'Personne à prévenir (nom, téléphone)', d.urgence || '')}
    <div class="section-label" style="margin-top:6px">Pièces du dossier</div>${RH_PIECES.map(([k, t])=>`<label style="display:flex;gap:8px;align-items:center;margin:4px 0"><input type="checkbox" id="rh-p-${k}" ${(d.pieces || {})[k] ? 'checked' : ''}> ${esc(t)}</label>`).join('')}
    ${op_champ('rh-notes', 'Notes (avertissements, formations, remarques)', d.notes || '', { zone:3 })}
    ${d.maj ? `<div class="stat-label">Modifié le ${new Date(d.maj).toLocaleString('fr-FR')} par ${esc(d.par || '')}</div>` : ''}
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn" onclick="rh_ok('${esc(id)}')">Enregistrer</button><button class="btn ghost" onclick="op_fermer()">Fermer</button></div>`);
}
async function rh_ok(id){
  const v = { nomComplet:op_val('rh-nc'), naissance:op_val('rh-nais'), tel:op_val('rh-tel'), adresse:op_val('rh-adr'), cni:op_val('rh-cni'), nss:op_val('rh-nss'), entree:op_val('rh-ent'), contrat:op_val('rh-ct'),
    finContrat:op_val('rh-fin'), salaire:op_num(op_val('rh-sal')), urgence:op_val('rh-urg'), notes:op_val('rh-notes'), pieces:RH_PIECES.reduce((o, [k])=>(o[k] = !!op_val('rh-p-' + k), o), {}), maj:new Date().toISOString(), par:op_qui() };
  try{ await db.collection('rh_dossiers').doc(id).set(v); op_fermer(); }catch(e){ alert('Échec : ' + (e.code || e.message)); }
}
