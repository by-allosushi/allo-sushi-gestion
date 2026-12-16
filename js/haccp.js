/* Allo Sushi Gestion — rubrique « HACCP » : températures des frigos, DLC des produits, entretien du matériel.
   Données : hc_config/reglages = { equip:[{ id, nom, min, max }], taches:[{ id, nom, jours }] } (administrateur)
             hc_releves/{id}   = { date, moment:'matin'|'soir', equip, t, ok, par, le, action }
             hc_dlc/{id}       = { produit, lieu, prepLe, dlc, statut:'ok'|'utilise'|'jete', par, le, fin, finPar }
             hc_entretien/{id} = { tache, date, par, le, note }
   Accès : administrateur et droit « haccp ». Préfixe : hc_ */
const HC = { started:false, cfg:{ equip:[], taches:[] }, releves:[], dlc:[], ent:[], onglet:'jour', err:'' };
function hc_start(){
  if(HC.started){ hc_render(); return; }
  HC.started = true;
  const d = new Date(); d.setDate(d.getDate() - 30); const depuis = toLocalISO(d);
  const er = (e)=>{ HC.err = (e && e.code) === 'permission-denied' ? 'Accès refusé (droit HACCP)' : String(e && e.message || e); hc_render(); };
  db.collection('hc_config').doc('reglages').onSnapshot(s=>{ HC.cfg = Object.assign({ equip:[], taches:[] }, s.exists ? s.data() : {}); hc_render(); }, er);
  db.collection('hc_releves').where('date', '>=', depuis).onSnapshot(s=>{ HC.releves = s.docs.map(x=>Object.assign({ id:x.id }, x.data())); hc_render(); }, er);
  db.collection('hc_dlc').where('statut', '==', 'ok').onSnapshot(s=>{ HC.dlc = s.docs.map(x=>Object.assign({ id:x.id }, x.data())); hc_render(); }, er);
  db.collection('hc_entretien').where('date', '>=', toLocalISO(new Date(Date.now() - 400 * 864e5))).onSnapshot(s=>{ HC.ent = s.docs.map(x=>Object.assign({ id:x.id }, x.data())); hc_render(); }, er);
}
const hc_moment = ()=>new Date().getHours() < 16 ? 'matin' : 'soir';
function hc_onglet(o){ HC.onglet = o; hc_render(); }
function hc_render(){
  const el = document.getElementById('hc-body'); if(!el || activeModule !== 'haccp') return;
  let h = op_onglets([['jour', '✅ Aujourd\'hui'], ['temp', '🌡️ Températures'], ['dlc', '📅 DLC'], ['entretien', '🔧 Entretien'], ...(op_isAdmin() ? [['reglages', '⚙️ Réglages']] : [])], HC.onglet, 'hc_onglet');
  if(HC.err) h += `<div class="ticket" style="color:var(--rust)">${esc(HC.err)}</div>`;
  h += HC.onglet === 'jour' ? hc_vJour() : HC.onglet === 'temp' ? hc_vTemp() : HC.onglet === 'dlc' ? hc_vDlc() : HC.onglet === 'entretien' ? hc_vEnt() : hc_vRegl();
  el.innerHTML = h;
}
/* ce qui reste à faire aujourd'hui */
function hc_aFaire(){
  const J = op_today(), m = hc_moment(), out = [];
  for(const e of HC.cfg.equip || []) if(!HC.releves.some(r=>r.date === J && r.moment === m && r.equip === e.id)) out.push({ t:'temp', txt:'Relever la température : ' + e.nom + ' (' + m + ')', e });
  for(const x of HC.dlc){ if(x.dlc <= J) out.push({ t:'dlc', txt:(x.dlc < J ? 'DLC DÉPASSÉE : ' : 'DLC aujourd\'hui : ') + x.produit + (x.lieu ? ' (' + x.lieu + ')' : ''), x }); }
  for(const t of HC.cfg.taches || []){ const p = hc_prochain(t); if(p <= J) out.push({ t:'ent', txt:'Entretien à faire : ' + t.nom + (p < J ? ' (en retard depuis le ' + op_date(p) + ')' : ''), tache:t }); }
  return out;
}
function hc_vJour(){
  const L = hc_aFaire();
  if(!(HC.cfg.equip || []).length && !(HC.cfg.taches || []).length) return '<div class="ticket">Le gérant doit d\'abord lister les frigos et les entretiens dans ⚙️ Réglages.</div>';
  return '<div class="ticket"><div class="section-label">À faire aujourd\'hui</div>' + (L.length ? L.map(x=>`<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 0;border-bottom:1px dashed var(--line)"><span style="${x.t === 'dlc' && x.x.dlc < op_today() ? 'color:var(--rust);font-weight:700' : ''}">${esc(x.txt)}</span>${
    x.t === 'temp' ? `<button class="btn small" onclick="hc_releve('${esc(x.e.id)}')">Relever</button>` : x.t === 'dlc' ? `<button class="btn small rust" onclick="hc_dlcFin('${x.x.id}','jete')">Jeté</button>` : `<button class="btn small" onclick="hc_fait('${esc(x.tache.id)}')">Fait</button>`}</div>`).join('') : '<div style="color:var(--moss)">✅ Tout est fait.</div>') + '</div>';
}
/* températures */
function hc_releve(eid){
  const e = (HC.cfg.equip || []).find(x=>x.id === eid); if(!e) return;
  op_modal(`<div class="section-label">Relevé de température</div><h3 style="margin:0 0 6px">${esc(e.nom)}</h3><div class="stat-label">Plage correcte : ${e.min} à ${e.max} °C</div>
    ${op_champ('hc-t', 'Température (°C)', '', { type:'number' })}${op_champ('hc-act', 'Si hors plage : action faite', '', { ph:'ex. porte refermée, produits déplacés' })}
    <div style="display:flex;gap:8px"><button class="btn" onclick="hc_releveOk('${esc(eid)}')">Enregistrer</button><button class="btn ghost" onclick="op_fermer()">Annuler</button></div>`);
}
async function hc_releveOk(eid){
  const e = (HC.cfg.equip || []).find(x=>x.id === eid), t = op_num(op_val('hc-t')); if(t == null){ alert('Température ?'); return; }
  const ok = t >= Number(e.min) && t <= Number(e.max), act = op_val('hc-act');
  if(!ok && !act){ alert('Température hors plage : notez l\'action faite.'); return; }
  try{ await db.collection('hc_releves').add({ date:op_today(), moment:hc_moment(), equip:eid, t, ok, action:act, par:op_qui(), le:new Date().toISOString() }); op_fermer(); }catch(x){ alert('Échec : ' + (x.code || x.message)); }
}
function hc_vTemp(){
  const jours = [...new Set(HC.releves.map(r=>r.date))].sort().reverse().slice(0, 14), E = HC.cfg.equip || [];
  let h = '<div class="ticket" style="padding:0;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:13px"><tr style="color:var(--ink-muted);text-align:left"><th style="padding:8px">Jour</th>' + E.map(e=>`<th>${esc(e.nom)}<div class="stat-label">${e.min} à ${e.max} °C</div></th>`).join('') + '</tr>';
  for(const j of jours){
    h += `<tr style="border-top:1px solid var(--line)"><td style="padding:8px">${op_date(j)}</td>` + E.map(e=>`<td>${['matin', 'soir'].map(m=>{ const r = HC.releves.find(x=>x.date === j && x.moment === m && x.equip === e.id); return r ? `<span style="${r.ok ? '' : 'color:var(--rust);font-weight:700'}" title="${esc(r.par + (r.action ? ' · ' + r.action : ''))}">${m === 'matin' ? 'M' : 'S'} ${r.t}°</span>` : `<span class="stat-label">${m === 'matin' ? 'M' : 'S'} —</span>`; }).join(' · ')}</td>`).join('') + '</tr>';
  }
  return h + '</table></div>' + (E.length ? '<div class="ticket">' + E.map(e=>`<button class="btn small ghost" style="margin:3px" onclick="hc_releve('${esc(e.id)}')">🌡️ ${esc(e.nom)}</button>`).join('') + '</div>' : '');
}
/* DLC */
function hc_vDlc(){
  const J = op_today(), L = HC.dlc.slice().sort((a, b)=>a.dlc.localeCompare(b.dlc));
  let h = '<div class="ticket"><button class="btn" onclick="hc_dlcNouveau()">+ Produit avec DLC</button> <span class="stat-label">Produit ouvert, préparé ou décongelé : notez sa date limite.</span></div><div class="ticket">';
  h += L.length ? L.map(x=>`<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;padding:7px 0;border-bottom:1px dashed var(--line)"><span><b style="${x.dlc < J ? 'color:var(--rust)' : x.dlc === J ? 'color:var(--amber)' : ''}">${esc(x.produit)}</b> <span class="stat-label">${esc(x.lieu || '')} · préparé le ${op_date(x.prepLe)} · par ${esc(x.par)}</span></span>
    <span style="white-space:nowrap"><b>${op_date(x.dlc)}</b> <button class="btn small ghost" onclick="hc_dlcFin('${x.id}','utilise')">Utilisé</button> <button class="btn small rust" onclick="hc_dlcFin('${x.id}','jete')">Jeté</button></span></div>`).join('') : '<div class="stat-label">Aucun produit en cours.</div>';
  return h + '</div>';
}
function hc_dlcNouveau(){
  const d = new Date(); d.setDate(d.getDate() + 2);
  op_modal(`<div class="section-label">Nouveau produit avec DLC</div>${op_champ('hc-p', 'Produit', '', { ph:'ex. sauce spicy, saumon décongelé' })}${op_champ('hc-l', 'Lieu', 'Cuisine', { liste:[['Cuisine', 'Cuisine'], ['Bar', 'Bar'], ['Réserve', 'Réserve'], ['Magasin', 'Magasin']] })}
    <div class="grid grid-2">${op_champ('hc-pr', 'Préparé / ouvert le', op_today(), { type:'date' })}${op_champ('hc-d', 'À consommer avant le', toLocalISO(d), { type:'date' })}</div>
    <div style="display:flex;gap:8px"><button class="btn" onclick="hc_dlcOk()">Enregistrer</button><button class="btn ghost" onclick="op_fermer()">Annuler</button></div>`);
}
async function hc_dlcOk(){
  const p = op_val('hc-p').trim(), dlc = op_val('hc-d'); if(!p || !dlc){ alert('Produit et date limite.'); return; }
  try{ await db.collection('hc_dlc').add({ produit:p, lieu:op_val('hc-l'), prepLe:op_val('hc-pr'), dlc, statut:'ok', par:op_qui(), le:new Date().toISOString() }); op_fermer(); }catch(x){ alert('Échec : ' + (x.code || x.message)); }
}
async function hc_dlcFin(id, st){ try{ await db.collection('hc_dlc').doc(id).set({ statut:st, fin:new Date().toISOString(), finPar:op_qui() }, { merge:true }); }catch(x){ alert('Échec : ' + (x.code || x.message)); } }
/* entretien */
function hc_dernier(t){ return HC.ent.filter(e=>e.tache === t.id).map(e=>e.date).sort().pop() || null; }
function hc_prochain(t){ const d = hc_dernier(t); if(!d) return op_today(); const x = new Date(d + 'T00:00:00'); x.setDate(x.getDate() + (Number(t.jours) || 7)); return toLocalISO(x); }
function hc_vEnt(){
  const J = op_today(), T = HC.cfg.taches || [];
  let h = '<div class="ticket">' + (T.length ? T.map(t=>{ const p = hc_prochain(t), d = hc_dernier(t);
    return `<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;padding:7px 0;border-bottom:1px dashed var(--line)"><span><b>${esc(t.nom)}</b> <span class="stat-label">tous les ${t.jours} j · dernier : ${d ? op_date(d) : 'jamais'}</span></span>
      <span style="white-space:nowrap;${p < J ? 'color:var(--rust)' : p === J ? 'color:var(--amber)' : ''}">prochain : ${op_date(p)} <button class="btn small" onclick="hc_fait('${esc(t.id)}')">Fait</button></span></div>`; }).join('') : '<div class="stat-label">Aucun entretien prévu (⚙️ Réglages).</div>') + '</div>';
  const hist = HC.ent.slice().sort((a, b)=>b.date.localeCompare(a.date)).slice(0, 30);
  if(hist.length) h += '<div class="ticket"><div class="section-label">Derniers entretiens</div>' + hist.map(e=>{ const t = T.find(x=>x.id === e.tache); return op_ligne(op_date(e.date) + ' · ' + esc(t ? t.nom : e.tache), esc(e.par) + (e.note ? ' · ' + esc(e.note) : '')); }).join('') + '</div>';
  return h;
}
function hc_fait(tid){
  const t = (HC.cfg.taches || []).find(x=>x.id === tid); if(!t) return;
  op_modal(`<div class="section-label">Entretien fait</div><h3 style="margin:0 0 8px">${esc(t.nom)}</h3>${op_champ('hc-ed', 'Date', op_today(), { type:'date' })}${op_champ('hc-en', 'Remarque', '', { ph:'facultatif' })}
    <div style="display:flex;gap:8px"><button class="btn" onclick="hc_faitOk('${esc(tid)}')">Enregistrer</button><button class="btn ghost" onclick="op_fermer()">Annuler</button></div>`);
}
async function hc_faitOk(tid){ try{ await db.collection('hc_entretien').add({ tache:tid, date:op_val('hc-ed') || op_today(), note:op_val('hc-en'), par:op_qui(), le:new Date().toISOString() }); op_fermer(); }catch(x){ alert('Échec : ' + (x.code || x.message)); } }
/* réglages (administrateur) : frigos et tâches */
function hc_vRegl(){
  const E = HC.cfg.equip || [], T = HC.cfg.taches || [];
  return `<div class="ticket"><div class="section-label">Frigos, congélateurs, vitrines</div>${E.map((e, i)=>`<div style="display:grid;grid-template-columns:1fr 80px 80px 34px;gap:6px;margin-bottom:6px"><input value="${esc(e.nom)}" onchange="HC.cfg.equip[${i}].nom=this.value"><input value="${e.min}" inputmode="decimal" onchange="HC.cfg.equip[${i}].min=op_num(this.value)" title="min °C"><input value="${e.max}" inputmode="decimal" onchange="HC.cfg.equip[${i}].max=op_num(this.value)" title="max °C"><button class="btn ghost small" onclick="HC.cfg.equip.splice(${i},1);hc_render()">✕</button></div>`).join('')}
    <div class="stat-label">Nom · température min · max (°C)</div><button class="btn ghost small" style="margin-top:6px" onclick="HC.cfg.equip.push({id:uid(),nom:'',min:0,max:4});hc_render()">+ Frigo</button></div>
    <div class="ticket"><div class="section-label">Entretiens à faire régulièrement</div>${T.map((t, i)=>`<div style="display:grid;grid-template-columns:1fr 90px 34px;gap:6px;margin-bottom:6px"><input value="${esc(t.nom)}" onchange="HC.cfg.taches[${i}].nom=this.value"><input value="${t.jours}" inputmode="numeric" onchange="HC.cfg.taches[${i}].jours=op_num(this.value)" title="tous les … jours"><button class="btn ghost small" onclick="HC.cfg.taches.splice(${i},1);hc_render()">✕</button></div>`).join('')}
    <div class="stat-label">Tâche · tous les … jours</div><button class="btn ghost small" style="margin-top:6px" onclick="HC.cfg.taches.push({id:uid(),nom:'',jours:7});hc_render()">+ Entretien</button></div>
    <button class="btn" onclick="hc_reglOk()">Enregistrer les réglages</button>`;
}
async function hc_reglOk(){
  const equip = (HC.cfg.equip || []).filter(e=>String(e.nom).trim()), taches = (HC.cfg.taches || []).filter(t=>String(t.nom).trim() && Number(t.jours) > 0);
  try{ await db.collection('hc_config').doc('reglages').set({ equip, taches, maj:new Date().toISOString(), par:op_qui() }); alert('Enregistré'); }catch(x){ alert('Échec : ' + (x.code || x.message)); }
}
