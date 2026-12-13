/* Allo Sushi Gestion — prix d'achat des ingrédients (partagé entre les rubriques, administrateur seulement)
   Source unique : les achats enregistrés dans Dépenses (en cours + archivés par jour), quel que soit « Payé par ».
   Prix d'un ingrédient = moyenne pondérée de ses achats des 30 derniers jours ; à défaut, son dernier achat des 90 derniers jours.
   Utilisé par le SOP Stock (écarts en dinars). */

let px_achats = null, px_busy = false, px_cbs = [];

function px_norm(x){ return String(x || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
function px_unit(u){ u = px_norm(u); if(u === 'kg') return ['p', 1000]; if(u === 'g') return ['p', 1]; if(u === 'l') return ['v', 1000]; if(u === 'cl') return ['v', 10]; if(u === 'ml') return ['v', 1]; return ['u', 1]; }
function px_day(n){ const d = new Date(); d.setDate(d.getDate() - n); return toLocalISO(d); }

/* charge les achats une fois par session (admin) ; cb appelé quand les prix sont prêts */
async function px_load(cb){
  if(!(session && session.isAdmin)) return;
  if(px_achats){ return; }
  if(cb) px_cbs.push(cb);
  if(px_busy) return; px_busy = true;
  const from = px_day(90), L = [], seen = {};
  const add = (m)=>{
    if(!m || m.type !== 'Achat' || !(Number(m.quantite) > 0) || !(Number(m.montant) > 0) || String(m.date || '') < from) return;
    const sig = [px_norm(m.articleNom), m.date, m.heure, m.quantite, m.montant, m.unite].join('|'); if(seen[sig]) return; seen[sig] = 1; L.push(m);
  };
  try{
    const s = await db.collection('depenses_mouvements').where('date', '>=', from).get(); s.docs.forEach(d=>add(d.data()));
    const a = await db.collection('depenses_archives').where('date', '>=', from).get();
    a.docs.forEach(d=>{ if(String(d.id).indexOf('achats_') === 0) ((d.data() || {}).items || []).forEach(add); });
  }catch(e){ console.warn('[prix] lecture des achats impossible', e); }
  px_achats = L; px_busy = false;
  const cbs = px_cbs; px_cbs = []; cbs.forEach(f=>{ try{ f(); }catch(e){} });
}

/* prix d'un ingrédient en DA par gramme (poids seulement) ; null si inconnu */
function px_parGramme(nom){
  if(!px_achats) return null;
  const key = px_norm(nom), d30 = px_day(30);
  const M = px_achats.filter(m=>px_norm(m.articleNom) === key && px_unit(m.unite)[0] === 'p').sort((a, b)=>String(a.date).localeCompare(String(b.date)));
  if(!M.length) return null;
  const R = M.filter(m=>m.date >= d30), S = R.length ? R : [M[M.length - 1]];
  let g = 0, mt = 0; S.forEach(m=>{ g += Number(m.quantite) * px_unit(m.unite)[1]; mt += Number(m.montant); });
  return g > 0 ? mt / g : null;
}
