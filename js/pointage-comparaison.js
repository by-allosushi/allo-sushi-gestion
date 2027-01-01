/* Allo Sushi Gestion — Pointage, onglet « Comparaison » (administrateur) : heures d'entrée et de sortie
   côte à côte entre les employés d'un même groupe de poste. Lecture seule : aucune donnée n'est écrite. */
let pt_cmpSel = null;   // noms affichés (codes), gardés sur cet appareil
try{ pt_cmpSel = JSON.parse(localStorage.getItem('pt-cmp-noms')); }catch(e){}
function pt_cmpChoisir(liste){
  pt_cmpSel = liste;
  try{ localStorage.setItem('pt-cmp-noms', JSON.stringify(liste)); }catch(e){}
  pt_render(true);
}
const pt_cmpBasculer = (c)=>pt_cmpChoisir(pt_cmpSel.includes(c) ? pt_cmpSel.filter(x=>x !== c) : pt_cmpSel.concat(c));
// { code : { jour : { sessions:[{start,end,hours}], oublis:[{type,heure}] } } } pour les membres du groupe
function pt_cmpDonnees(membres, sessions, anoms){
  const out = {};
  const caseDe = (code, jour)=>{ const e = out[code] = out[code] || {}; return e[jour] = e[jour] || { sessions:[], oublis:[] }; };
  sessions.filter(s=>membres.includes(s.code)).forEach(s=>caseDe(s.code, pt_day(s.date)).sessions.push(s));
  anoms.filter(a=>membres.includes(a.code)).forEach(a=>{
    const d = new Date(a.dt); if(a.type === 'Sortie' && d.getHours() < 6) d.setDate(d.getDate() - 1);
    caseDe(a.code, pt_day(d)).oublis.push({ type:a.type, heure:pt_hhmm(a.dt) });
  });
  return out;
}
function pt_cmpCase(c){
  if(!c) return '<span class="pt-muted">—</span>';
  const e = (t)=>`<span style="color:var(--moss);">${t}</span>`, s = (t)=>`<span style="color:var(--rust);">${t}</span>`, q = '<span style="color:#FBBF24;">⚠ ?</span>';
  return c.sessions.map(x=>`<div style="line-height:1.5;">${e(pt_hhmm(x.start))}<br>${s(pt_hhmm(x.end))}</div>`).concat(
    c.oublis.map(o=>`<div style="line-height:1.5;">${o.type === 'Entrée' ? e(o.heure) + '<br>' + q : q + '<br>' + s(o.heure)}</div>`)).join('');
}
function pt_tabComparaison(codes, sessions, anoms){
  const groupes = pt_groups.map(g=>(g || []).filter(c=>codes.includes(c))).filter(g=>g.length > 1);
  if(!Array.isArray(pt_cmpSel)) pt_cmpSel = (groupes[0] || codes).slice();
  const membres = codes.filter(c=>pt_cmpSel.includes(c)), data = pt_cmpDonnees(membres, sessions, anoms);
  const jours = Array.from(new Set(membres.reduce((a,c)=>a.concat(Object.keys(data[c] || {})), []))).sort().reverse();
  const puce = (actif, texte, clic)=>`<button type="button" class="filter-chip ${actif ? 'active' : ''}" style="min-height:40px;font-size:14px;" aria-pressed="${actif}" onclick="${clic}">${texte}</button>`;
  const rangee = (l)=>`<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">${l}</div>`;
  // raccourcis par groupe (seulement s'il y en a plusieurs), puis un bouton par nom
  const raccourcis = groupes.length > 1 ? `<div class="section-label">Groupes</div>` + rangee(groupes.map(g=>puce(g.length === membres.length && g.every(c=>membres.includes(c)), g.map(c=>pt_e(pt_name(c))).join(' · '), `pt_cmpChoisir(${JSON.stringify(g)})`)).join('')) : '';
  const choix = raccourcis + `<div class="section-label">Noms affichés</div>` + rangee(codes.map(c=>puce(membres.includes(c), pt_e(pt_name(c)), `pt_cmpBasculer(${c})`)).join(''));
  if(!membres.length) return choix + pt_empty('Touche au moins un nom.');
  const entete = (titre)=>`<thead><tr><th>${titre}</th>${membres.map(c=>`<th>${pt_e(pt_name(c))}</th>`).join('')}</tr></thead>`;
  const dateLab = (j)=>{ const d = new Date(j + 'T12:00:00'); return d.toLocaleDateString('fr-FR', { weekday:'short' }) + ' ' + pt_dm(d); };
  const detail = `<div class="ticket"><div class="section-label">Jour par jour (entrée en vert, sortie en rouge)</div>${jours.length ? `<div class="pt-scroll"><table class="pt-table" style="letter-spacing:0;">${entete('Jour')}<tbody>
    ${jours.map(j=>`<tr><td style="font-weight:700;position:sticky;left:0;background:var(--paper);">${dateLab(j)}</td>${membres.map(c=>`<td>${pt_cmpCase((data[c] || {})[j])}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>` : '<div class="empty-state">Aucun pointage sur la période affichée.</div>'}</div>`;
  return choix + detail;
}
