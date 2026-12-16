/* Allo Sushi Gestion — outils communs aux nouvelles rubriques (fiches techniques, HACCP, planning, RH, rentabilité, achats).
   Préfixe : op_ */
const op_money = (n)=>Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/\s/g, ' ') + ' DA';
const op_num = (v)=>{ const x = parseFloat(String(v == null ? '' : v).replace(',', '.').replace(/\s/g, '')); return isNaN(x) ? null : x; };
const op_norm = (s)=>String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const op_today = ()=>toLocalISO(new Date());
const op_date = (j)=>{ const p = String(j || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : (j || ''); };
const op_qui = ()=>currentUser || (session && (session.displayName || session.username)) || '';
const op_isAdmin = ()=>!!(session && session.isAdmin);

/* Fenêtre par-dessus la page (formulaires) */
function op_modal(html){
  op_fermer();
  const d = document.createElement('div'); d.id = 'op-modal';
  d.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:200;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:24px 10px';
  d.innerHTML = '<div class="ticket" style="width:100%;max-width:620px;margin:0">' + html + '</div>';
  d.addEventListener('click', (e)=>{ if(e.target === d) op_fermer(); });
  document.body.appendChild(d);
  const f = d.querySelector('input,select,textarea'); if(f) setTimeout(()=>f.focus(), 30);
  return d;
}
function op_fermer(){ const d = document.getElementById('op-modal'); if(d) d.remove(); }
const op_val = (id)=>{ const e = document.getElementById(id); return e ? (e.type === 'checkbox' ? e.checked : e.value) : ''; };
const op_champ = (id, label, val, o)=>{ o = o || {};
  return `<div class="field" style="margin-bottom:10px"><label>${label}</label>${o.liste
    ? `<select id="${id}">${o.liste.map(([k, t])=>`<option value="${esc(k)}" ${String(k) === String(val == null ? '' : val) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`
    : o.zone ? `<textarea id="${id}" rows="${o.zone}" style="width:100%">${esc(val || '')}</textarea>`
    : `<input id="${id}" type="${o.type || 'text'}" value="${esc(val == null ? '' : val)}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ''} ${o.list ? `list="${o.list}"` : ''} style="width:100%">`}</div>`; };
const op_ligne = (a, b, fort)=>`<div style="display:flex;justify-content:space-between;gap:8px;padding:5px 0;border-bottom:1px dashed var(--line)"><span>${fort ? '<b>' + a + '</b>' : a}</span><span>${fort ? '<b>' + b + '</b>' : b}</span></div>`;
const op_onglets = (liste, actif, fn)=>'<div class="filter-row" style="margin-bottom:12px;display:flex;gap:6px;flex-wrap:wrap">' + liste.map(([k, t])=>`<button class="btn small ${k === actif ? '' : 'ghost'}" onclick="${fn}('${k}')">${t}</button>`).join('') + '</div>';

/* Équipe : liste unique des employés envoyée par le logiciel du PC (pos_staff/equipe) */
const OP = { equipe:null, equipeUn:null };
function op_equipe(cb){
  if(!OP.equipeUn) OP.equipeUn = db.collection('pos_staff').doc('equipe').onSnapshot(s=>{ OP.equipe = ((s.exists && s.data().liste) || []).filter(x=>x.actif !== false); if(cb) cb(); }, ()=>{ OP.equipe = OP.equipe || []; if(cb) cb(); });
  return OP.equipe || [];
}
const OP_ROLES = { admin:'Gérant', responsable:'Responsable', caissier:'Caissier', serveur:'Serveur', cuisine:'Cuisinier' };

/* Unités : conversion vers une unité de base (g, ml, pièce) */
const OP_UNITES = { kg:['g', 1000], g:['g', 1], l:['ml', 1000], L:['ml', 1000], cl:['ml', 10], ml:['ml', 1], piece:['pc', 1], 'pièce':['pc', 1], pc:['pc', 1], u:['pc', 1], unite:['pc', 1], 'unité':['pc', 1], boite:['boite', 1], 'boîte':['boite', 1], paquet:['paquet', 1], botte:['botte', 1] };
function op_base(u){ const k = String(u || '').trim(); return OP_UNITES[k] || OP_UNITES[k.toLowerCase()] || [k.toLowerCase() || 'pc', 1]; }

/* Prix d'achat unitaire (par unité de base) : dernier achat de chaque article dans Dépenses (120 derniers jours) */
const OP_PRIX = { map:null, at:0, err:'' };
async function op_prixAchats(force){
  if(OP_PRIX.map && !force && Date.now() - OP_PRIX.at < 5 * 60000) return OP_PRIX.map;
  const map = {};
  try{
    const d = new Date(); d.setDate(d.getDate() - 120);
    const s = await db.collection('depenses_mouvements').where('date', '>=', toLocalISO(d)).get();
    const L = s.docs.map(x=>x.data()).filter(m=>m.type === 'Achat' && m.statut !== 'annule' && m.articleNom && Number(m.quantite) > 0 && Number(m.montant) > 0)
      .sort((a, b)=>String(a.date + (a.heure || '')).localeCompare(String(b.date + (b.heure || ''))));
    for(const m of L){ const [bu, f] = op_base(m.unite); map[op_norm(m.articleNom)] = { nom:m.articleNom, pu:Number(m.montant) / (Number(m.quantite) * f), u:bu, date:m.date }; }
    OP_PRIX.err = '';
  }catch(e){ OP_PRIX.err = (e && e.code) === 'permission-denied' ? 'Prix des achats : pas d\'accès aux Dépenses.' : String(e && e.message || e); }
  OP_PRIX.map = map; OP_PRIX.at = Date.now();
  return map;
}
