/* Allo Sushi Gestion — rubrique Coûts
   Rôle : transformer en dinars ce que le SOP Stock compte en grammes (prix des ingrédients, valeur de la réserve ;
   ensuite pertes en DA, coût par plat, marge brute). Réservée à l'administrateur et au droit « Coûts ».
   Principe de présentation : chaque bloc répond à UNE question écrite en clair, et n'affiche que la réponse.
   Source des prix : uniquement les achats enregistrés dans Dépenses (quantité + montant), aucune saisie en double.
     prix d'un ingrédient = moyenne pondérée de ses achats des 30 derniers jours ; à défaut, son dernier achat (90 jours).
   Lectures : liste des ingrédients de Dépenses, achats des 90 derniers jours, réserve SOP Stock (à l'ouverture / « Actualiser »). */

const CO_RES = [   // produits de la réserve SOP Stock : code dans mise_en_place/ss_res → mot pour retrouver l'ingrédient
  { a:'s', n:'Saumon', mot:'saumon' },
  { a:'c', n:'Crevette', mot:'crevette' },
  { a:'g', n:'Gamba', mot:'gamba' },
];

let co_started = false, co_ings = null, co_achats = null, co_res = null, co_err = '', co_busy = false;

function co_n(x){ const n = Number(String(x == null ? '' : x).replace(/[\s ]/g, '').replace(',', '.')); return isNaN(n) ? 0 : n; }
function co_da(n){ return Math.round(n).toLocaleString('fr-FR') + ' DA'; }
function co_norm(x){ return String(x || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
function co_addDays(d, n){ const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return toLocalISO(x); }
/* unité → [famille, facteur vers l'unité de base] : poids en g, volume en ml, pièces */
function co_u(u){ u = co_norm(u); if(u === 'kg') return ['p', 1000]; if(u === 'g') return ['p', 1]; if(u === 'l') return ['v', 1000]; if(u === 'cl') return ['v', 10]; if(u === 'ml') return ['v', 1]; return ['u', 1]; }
const CO_PAR = { p:'le kg', v:'le litre', u:'l’unité' }, CO_BASE = { p:1000, v:1000, u:1 };

function co_start(){ if(co_started) return; co_started = true; co_load(); }

async function co_load(){
  if(co_busy) return; co_busy = true; co_err = ''; co_render();
  try{
    const cfg = await db.collection('depenses_config').doc('boutons').get();
    co_ings = ((cfg.exists && cfg.data().ingredients) || []).filter(i=>i && i.n && !i.off);
    const s = await db.collection('depenses_mouvements').where('date', '>=', co_addDays(todayISO(), -90)).get();
    co_achats = s.docs.map(d=>d.data()).filter(m=>m && m.type === 'Achat' && co_n(m.quantite) > 0 && co_n(m.montant) > 0);
    const r = await db.collection('mise_en_place').doc('ss_res').get();
    co_res = r.exists ? (r.data() || {}) : {};
  }catch(e){ co_err = 'Lecture impossible (' + (e && e.code || e) + '). Touchez « Actualiser ».'; }
  co_busy = false; co_render();
}

/* prix d'un article (nom tel qu'écrit dans Dépenses) : { pu par unité de base, fam } ou null */
function co_prix(nom){
  const key = co_norm(nom); if(!key || !co_achats) return null;
  const L = co_achats.filter(m=>co_norm(m.articleNom) === key).map(m=>{ const [fam, f] = co_u(m.unite); return { fam, q:co_n(m.quantite) * f, mt:co_n(m.montant), d:String(m.date || '') }; });
  if(!L.length) return null;
  L.sort((a, b)=>a.d.localeCompare(b.d));
  const fam = L[L.length - 1].fam, M = L.filter(x=>x.fam === fam), d30 = co_addDays(todayISO(), -30);
  const R = M.filter(x=>x.d >= d30), S = R.length ? R : [M[M.length - 1]];
  const q = S.reduce((a, x)=>a + x.q, 0), mt = S.reduce((a, x)=>a + x.mt, 0);
  return q > 0 ? { pu:mt / q, fam } : null;
}

/* valeur de ce que la réserve a envoyé au restaurant depuis le 1er du mois */
function co_reserveMois(){
  const from = todayISO().slice(0, 8) + '01', ev = (co_res && co_res.ev) || {};
  let val = 0; const sansPrix = [];
  CO_RES.forEach(p=>{
    const ing = (co_ings || []).find(i=>co_norm(i.n).indexOf(p.mot) >= 0), pr = ing ? co_prix(ing.n) : null;
    let g = 0;
    Object.keys(ev).forEach(id=>{ const e = ev[id]; if(!e || e.del || e.t !== 'out' || (e.a || 'c') !== p.a || String(e.d || '') < from) return; g += e.qv !== undefined && e.qv !== null ? co_n(e.qv) : co_n(e.q); });
    if(g > 0){ if(pr && pr.fam === 'p') val += g * pr.pu; else sansPrix.push(p.n); }
  });
  return { val, sansPrix };
}

function co_render(){
  const el = document.getElementById('co-body'); if(!el) return;
  const card = 'background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin-bottom:14px;';
  const q = 'font-size:16px;font-weight:600;margin:0 0 10px;';
  const line = 'display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:9px 0;font-size:15px;';
  if(co_ings === null && !co_err){ el.innerHTML = `<div style="${card}color:var(--ink-muted)">Chargement…</div>`; return; }
  let h = '';
  if(co_err) h += `<div style="${card}border-color:var(--rust);color:var(--rust)">${esc(co_err)}</div>`;

  /* Question 1 */
  h += `<div style="${card}"><div style="${q}">Combien me coûte chaque ingrédient ?</div>`;
  (co_ings || []).forEach((i, k)=>{
    const p = co_prix(i.n);
    h += `<div style="${line}${k ? 'border-top:1px solid var(--line);' : ''}"><span>${esc(i.n)}</span>`
      + (p ? `<span style="font-weight:600">${co_da(p.pu * CO_BASE[p.fam])} <span style="font-weight:400;color:var(--ink-muted);font-size:13px">${CO_PAR[p.fam]}</span></span>`
           : `<span style="color:var(--ink-muted);font-size:13px">pas encore d’achat</span>`) + `</div>`;
  });
  if(co_ings && !co_ings.length) h += `<div style="color:var(--ink-muted)">Aucun ingrédient dans Dépenses.</div>`;
  h += `</div>`;

  /* Question 2 */
  const R = co_reserveMois();
  h += `<div style="${card}"><div style="${q}">Combien vaut ce que la réserve a envoyé au restaurant ce mois-ci ?</div>`
    + `<div style="font-size:30px;font-weight:700">${co_res === null ? '…' : co_da(R.val)}</div>`
    + (R.sansPrix.length ? `<div style="color:var(--amber);font-size:13px;margin-top:6px">Non compté, faute d’achat dans Dépenses : ${esc(R.sansPrix.join(', '))}</div>` : '')
    + `</div>`;

  h += `<div style="text-align:center"><button class="btn ghost" style="font-size:12px" onclick="co_load()" ${co_busy ? 'disabled' : ''}>${co_busy ? 'Actualisation…' : '↻ Actualiser'}</button></div>`;
  el.innerHTML = h;
}
