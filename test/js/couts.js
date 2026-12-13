/* Allo Sushi Gestion — rubrique Coûts (prix de référence, valeur de la réserve ; ensuite écarts en DA, food cost, marges)
   Réservée à l'administrateur et aux comptes ayant l'autorisation « Coûts ».
   Données : collection « couts », protégée par sa propre règle de sécurité (les cuisiniers ne la lisent pas).
   - couts/prix : { produits:{ <clé>:{ hist:{ <AAAA-MM-JJ>:{ pu, at, by } } } } }   pu = prix en DA par kg, valable à partir de la date
   Lectures : couts/prix (en direct), achats de Dépenses des 30 derniers jours et réserve SOP Stock (à l'ouverture et sur « Actualiser »). */

const co_col = db.collection('couts');
const CO_RES = [   // produits de la réserve SOP Stock (a = code de la réserve dans mise_en_place/ss_res)
  { k:'saumon',   a:'s', n:'Saumon (filets)' },
  { k:'crevette', a:'c', n:'Crevette L2' },
  { k:'gamba',    a:'g', n:'Gamba' },
];
const CO_POULET_MOTS = ['escalope', 'poulet'];
const CO_JOURS = 30;

let co_started = false, co_prix = {}, co_prixReady = false, co_achats = null, co_res = null, co_loadErr = '', co_busy = false;
let co_form = null;   // { k, d, pu } : saisie d'un nouveau prix en cours

function co_n(x){ const n = Number(String(x == null ? '' : x).replace(/[\s ]/g, '').replace(',', '.')); return isNaN(n) ? 0 : n; }
function co_da(n){ return Math.round(n).toLocaleString('fr-FR') + ' DA'; }
function co_kg(g){ return (Math.round(g / 10) / 100).toLocaleString('fr-FR', { minimumFractionDigits:2, maximumFractionDigits:2 }) + ' kg'; }
function co_frDate(d){ const p = String(d || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : d; }
function co_addDays(d, n){ const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return toLocalISO(x); }
function co_unitF(u){ return ({ kg:1000, g:1 })[String(u || '').toLowerCase()] || null; }
function co_norm(x){ return String(x || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }

/* prix valable à une date : la dernière entrée dont la date est ≤ D */
function co_hist(k){ const h = ((co_prix.produits || {})[k] || {}).hist || {}; return Object.keys(h).filter(d=>h[d] && co_n(h[d].pu) > 0).sort().map(d=>({ d, pu:co_n(h[d].pu), by:h[d].by || '' })); }
function co_prixAu(k, D){ let p = null; co_hist(k).forEach(x=>{ if(x.d <= D) p = x; }); return p; }

function co_start(){
  if(co_started) return; co_started = true;
  co_col.doc('prix').onSnapshot(s=>{ co_prix = s.exists ? (s.data() || {}) : {}; co_prixReady = true; co_render(); }, e=>{ co_loadErr = 'Lecture des prix impossible : ' + (e && e.code || e); co_prixReady = true; co_render(); });
  co_load();
}

async function co_load(){
  if(co_busy) return; co_busy = true; co_loadErr = ''; co_render();
  try{
    const from = co_addDays(todayISO(), -CO_JOURS);
    const s = await db.collection('depenses_mouvements').where('date', '>=', from).get();
    co_achats = s.docs.map(d=>d.data()).filter(m=>m && m.type === 'Achat');
    const r = await db.collection('mise_en_place').doc('ss_res').get();
    co_res = r.exists ? (r.data() || {}) : {};
  }catch(e){ co_loadErr = 'Lecture impossible : ' + (e && e.code || e); }
  co_busy = false; co_render();
}

/* poulet : moyenne pondérée des achats des 30 derniers jours (Dépenses) */
function co_poulet(){
  const L = (co_achats || []).filter(m=>{ const a = co_norm(m.articleNom); return a && CO_POULET_MOTS.some(w=>a.indexOf(w) >= 0); }).map(m=>{
    const g = co_n(m.quantite) * (co_unitF(m.unite) || 0); return { g, mt:co_n(m.montant), d:m.date };
  }).filter(x=>x.g > 0 && x.mt > 0);
  const g = L.reduce((a, x)=>a + x.g, 0), mt = L.reduce((a, x)=>a + x.mt, 0);
  return { n:L.length, g, mt, pu:g > 0 ? mt / g * 1000 : null, last:L.map(x=>x.d).sort().pop() || '' };
}

/* livraisons de la réserve au restaurant sur les 30 derniers jours, valorisées au prix du jour de livraison */
function co_livraisons(p){
  const from = co_addDays(todayISO(), -CO_JOURS), ev = (co_res && co_res.ev) || {};
  let g = 0, val = 0, gSans = 0, n = 0;
  Object.keys(ev).forEach(id=>{
    const e = ev[id]; if(!e || e.del || e.t !== 'out' || (e.a || 'c') !== p.a || String(e.d || '') < from) return;
    const q = e.qv !== undefined && e.qv !== null ? co_n(e.qv) : co_n(e.q); if(!(q > 0)) return;
    n++; g += q; const pr = co_prixAu(p.k, e.d);
    if(pr) val += q / 1000 * pr.pu; else gSans += q;
  });
  return { n, g, val, gSans };
}

function co_render(){
  const el = document.getElementById('co-body'); if(!el) return;
  if(!co_prixReady){ el.innerHTML = '<div class="ticket" style="padding:16px;color:var(--ink-muted)">Chargement…</div>'; return; }
  const box = 'background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin-bottom:14px;';
  const row = 'display:flex;justify-content:space-between;align-items:center;gap:10px;padding:7px 0;border-top:1px solid var(--line);font-size:14px;';
  const mute = 'color:var(--ink-muted);font-size:12px;';
  let h = '';
  if(co_loadErr) h += `<div style="${box}border-color:var(--rust);color:var(--rust)">${esc(co_loadErr)}</div>`;

  /* 1. prix de référence */
  h += `<div style="${box}"><div class="section-label">Prix de référence (DA par kg)</div>`;
  const P = co_poulet();
  h += `<div style="${row}border-top:none"><div><b>Poulet escalope</b><div style="${mute}">${co_achats === null ? 'calcul en cours…' : P.n ? 'moyenne de ' + P.n + ' achat' + (P.n > 1 ? 's' : '') + ' (Dépenses, 30 derniers jours) · ' + co_kg(P.g) : 'aucun achat ces 30 derniers jours'}</div></div><div style="font-weight:600">${P.pu ? co_da(P.pu) + '/kg' : '—'}</div></div>`;
  CO_RES.forEach(p=>{
    const cur = co_prixAu(p.k, todayISO()), H = co_hist(p.k);
    h += `<div style="${row}"><div><b>${esc(p.n)}</b><div style="${mute}">${cur ? 'depuis le ' + co_frDate(cur.d) + (H.length > 1 ? ' · ' + H.length + ' prix enregistrés' : '') : 'aucun prix : saisissez le prix du stock actuel'}</div></div>`
      + `<div style="display:flex;align-items:center;gap:8px"><span style="font-weight:600;${cur ? '' : 'color:var(--amber)'}">${cur ? co_da(cur.pu) + '/kg' : 'à saisir'}</span>`
      + `<button class="btn ghost" style="padding:5px 10px;font-size:12px" onclick="co_openForm('${p.k}')">${cur ? 'Nouveau prix' : 'Saisir'}</button></div></div>`;
    if(co_form && co_form.k === p.k){
      h += `<div style="padding:10px;border:1px dashed var(--line);border-radius:8px;margin:4px 0 8px">`
        + `<div class="grid grid-2" style="gap:10px"><div class="field"><label>Prix (DA par kg)</label><input type="text" inputmode="decimal" id="co-pu" value="${esc(co_form.pu || '')}" placeholder="ex. 3000"></div>`
        + `<div class="field"><label>Valable à partir du</label><input type="date" id="co-d" value="${esc(co_form.d)}"></div></div>`
        + `<div style="${mute}margin:6px 0 8px">Pour un nouvel arrivage, mettez la date de l'arrivage. Pour le stock déjà en réserve, gardez une date ancienne (par défaut : le 1er du mois).</div>`
        + (co_form.err ? `<div style="color:var(--rust);font-size:13px;margin-bottom:8px">${esc(co_form.err)}</div>` : '')
        + `<div style="display:flex;gap:8px"><button class="btn moss" onclick="co_savePrix()">Enregistrer</button><button class="btn ghost" onclick="co_form=null;co_render()">Annuler</button></div></div>`;
    }
    if(H.length > 1 && !(co_form && co_form.k === p.k)) h += `<div style="${mute}padding:0 0 6px">Historique : ${H.slice(-4).reverse().map(x=>co_frDate(x.d) + ' → ' + co_da(x.pu)).join(' · ')}</div>`;
  });
  h += `</div>`;

  /* 2. valeur des livraisons de la réserve */
  h += `<div style="${box}"><div class="section-label">Réserve → restaurant · valeur des livraisons (30 derniers jours)</div>`;
  if(co_res === null) h += `<div style="${mute}">calcul en cours…</div>`;
  else {
    let tot = 0, anySans = false;
    CO_RES.forEach((p, i)=>{
      const L = co_livraisons(p); tot += L.val; if(L.gSans > 0) anySans = true;
      h += `<div style="${row}${i ? '' : 'border-top:none'}"><div><b>${esc(p.n)}</b><div style="${mute}">${L.n ? L.n + ' livraison' + (L.n > 1 ? 's' : '') + ' · ' + co_kg(L.g) : 'aucune livraison'}${L.gSans > 0 ? ' · <span style="color:var(--amber)">' + co_kg(L.gSans) + ' sans prix</span>' : ''}</div></div><div style="font-weight:600">${L.n ? co_da(L.val) : '—'}</div></div>`;
    });
    h += `<div style="${row}"><b>Total</b><b>${co_da(tot)}</b></div>`;
    if(anySans) h += `<div style="${mute}color:var(--amber);margin-top:6px">Une partie des livraisons n'a pas de prix à sa date : saisissez un prix valable à partir d'une date plus ancienne.</div>`;
  }
  h += `</div>`;

  h += `<div style="${mute}text-align:center;margin:6px 0 4px">À venir dans cette rubrique : écarts du SOP Stock en dinars, coût par plat (food cost), marge brute.</div>`;
  h += `<div style="text-align:center"><button class="btn ghost" style="font-size:12px" onclick="co_load()" ${co_busy ? 'disabled' : ''}>${co_busy ? 'Actualisation…' : '↻ Actualiser'}</button></div>`;
  el.innerHTML = h;
}

function co_openForm(k){ co_form = { k, d:todayISO().slice(0, 8) + '01', pu:'' }; co_render(); setTimeout(()=>{ const i = document.getElementById('co-pu'); if(i) i.focus(); }, 30); }

async function co_savePrix(){
  if(!co_form) return;
  const pu = co_n((document.getElementById('co-pu') || {}).value), d = String((document.getElementById('co-d') || {}).value || '');
  co_form.pu = (document.getElementById('co-pu') || {}).value; co_form.d = d;
  if(!(pu > 0) || pu > 100000){ co_form.err = 'Saisissez un prix en DA par kg (par exemple 3000).'; return co_render(); }
  if(!/^\d{4}-\d{2}-\d{2}$/.test(d)){ co_form.err = 'Choisissez une date.'; return co_render(); }
  const k = co_form.k;
  try{
    await co_col.doc('prix').set({ produits:{ [k]:{ hist:{ [d]:{ pu:Math.round(pu), at:new Date().toISOString(), by:(session && session.username) || '' } } } } }, { merge:true });
    co_form = null; co_render();
  }catch(e){ co_form.err = 'Enregistrement impossible : ' + (e && e.code || e); co_render(); }
}
