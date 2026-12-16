/* Allo Sushi Gestion — rubrique « Tableau à distance » (ancien nom : Caisse maison) : chiffres du jour en direct + rapports Z envoyés par la caisse du PC du restaurant.
   Données Firestore (écrites par le programme caisse-pc, compte du PC) :
   - pos_jours/{AAAA-MM-JJ} : rapport Z de la journée (CA, paiements, canaux, serveurs, remises, annulations…)
   - pos_commandes/{id}     : chaque commande payée ou annulée (détail)
   - pos_meta/caisse        : signal de vie de la caisse (vuLe, envois en attente)
   Accès : administrateur et droit « CA Resto Pro ». Préfixe : cm_ */
const CM = { jours:[], cmds:[], unsubCmd:null, meta:null, sel:null, err:'', unsub:null, unsubMeta:null, started:false };
const CM_MODES = { especes:'Espèces', tpe:'TPE (CIB / Edahabia)', baridimob:'BaridiMob', credit:'Crédit client' };
const CM_TYPES = { salle:'Sur place', emporter:'À emporter', livraison:'Livraison' };
const cm_money = (n)=>Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/\s/g, ' ') + ' DA';
const cm_date = (j)=>{ const p = String(j || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : (j || ''); };

function cm_start(){
  if(CM.started){ cm_render(); return; }
  CM.started = true;
  const d = new Date(); d.setDate(d.getDate() - 45);
  const depuis = d.toISOString().slice(0, 10);
  CM.unsub = db.collection('pos_jours').where(firebase.firestore.FieldPath.documentId(), '>=', depuis).onSnapshot(s=>{
    CM.jours = s.docs.map(x=>Object.assign({ jour:x.id }, x.data())).sort((a, b)=>b.jour.localeCompare(a.jour));
    CM.err = ''; cm_render();
  }, e=>{ CM.err = (e && e.code) === 'permission-denied' ? 'Accès refusé (règles Firebase de la caisse maison pas encore publiées ?)' : String(e && e.message || e); cm_render(); });
  // commandes payées / annulées des 2 derniers jours (journée en cours, avant le rapport Z)
  const d2 = new Date(); d2.setDate(d2.getDate() - 1);
  const hier = d2.getFullYear() + '-' + String(d2.getMonth() + 1).padStart(2, '0') + '-' + String(d2.getDate()).padStart(2, '0');
  CM.unsubCmd = db.collection('pos_commandes').where('jour', '>=', hier).onSnapshot(s=>{
    CM.cmds = s.docs.map(x=>x.data()).filter(c=>c && !c.formation); cm_render();
  }, e=>console.warn('Tableau à distance :', e));
  CM.unsubMeta = db.collection('pos_meta').doc('caisse').onSnapshot(s=>{ CM.meta = s.exists ? s.data() : null; cm_render(); }, ()=>{});
}

function cm_sel(j){ CM.sel = CM.sel === j ? null : j; cm_render(); }

function cm_render(){
  const el = document.getElementById('cm-body'); if(!el) return;
  let h = '';
  const vu = CM.meta && CM.meta.vuLe ? new Date(CM.meta.vuLe) : null;
  const min = vu ? Math.round((Date.now() - vu.getTime()) / 60000) : null;
  h += `<div class="ticket"><div class="section-label">Caisse du restaurant</div><div>${vu
    ? (min <= 5 ? '🟢 La caisse a envoyé ses données il y a ' + min + ' min.' : '🟠 Dernier envoi de la caisse il y a ' + (min < 120 ? min + ' min' : Math.round(min / 60) + ' h') + ' (PC éteint ou sans internet ?).')
    : 'Aucun envoi reçu de la caisse maison pour l\'instant.'}${CM.meta && CM.meta.enAttente ? ' ' + CM.meta.enAttente + ' envoi(s) en attente.' : ''}</div>
    <div class="stat-label" style="margin-top:6px;">Chaque commande encaissée arrive ici dès que la caisse a internet ; le rapport complet arrive à la clôture (Z).</div></div>`;
  h += cm_direct();
  if(CM.err) h += `<div class="ticket" style="color:var(--red,#B91C1C)">${esc(CM.err)}</div>`;
  if(!CM.jours.length && !CM.err) h += '<div class="ticket">Aucun rapport Z reçu sur les 45 derniers jours.</div>';
  for(const R of CM.jours){
    const ouvert = CM.sel === R.jour;
    h += `<div class="ticket" style="cursor:pointer" onclick="cm_sel('${R.jour}')"><div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline">
      <b>${cm_date(R.jour)}</b><span><b>${cm_money(R.ca)}</b> · ${R.nbCmd || 0} cmd · ticket moyen ${cm_money(R.ticketMoyen)}</span></div>`;
    if(ouvert){
      const ligne = (a, b)=>`<div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px dashed #E5E7EB"><span>${a}</span><span>${b}</span></div>`;
      h += '<div style="margin-top:10px" onclick="event.stopPropagation()">';
      h += '<div class="section-label">Paiements</div>' + Object.entries(R.parMode || {}).map(([k, v])=>ligne(esc(CM_MODES[k] || k), cm_money(v))).join('');
      if(R.reglementsCredit) h += ligne('Remboursements crédits clients', cm_money(R.reglementsCredit));
      h += ligne('<b>Espèces attendues</b>', '<b>' + cm_money(R.especesAttendues) + '</b>');
      h += '<div class="section-label" style="margin-top:10px">Canaux</div>' + Object.entries(R.parType || {}).map(([k, v])=>ligne(esc(CM_TYPES[k] || k) + ' (' + v.nb + ')', cm_money(v.ca))).join('');
      h += '<div class="section-label" style="margin-top:10px">Serveurs / caissiers</div>' + Object.entries(R.parServeur || {}).map(([k, v])=>ligne(esc(k) + ' (' + v.nb + ')', cm_money(v.ca))).join('');
      h += '<div class="section-label" style="margin-top:10px">Contrôle</div>' + ligne('Remises (' + (R.remises || []).length + ')', cm_money(R.totRemises)) + ligne('Annulations (' + (R.annulations || []).length + ')', cm_money(R.totAnnul))
        + ligne('Plats offerts (' + (R.offerts || []).length + ')', cm_money(R.totOfferts)) + ligne('Repas personnel / offerts / dégustation', cm_money(R.totNatures));
      for(const r of R.remises || []) h += `<div class="stat-label">Remise n°${r.num} : ${cm_money(r.valeur)} par ${esc(r.par)}${r.accord ? ' (accord ' + esc(r.accord) + ')' : ''} — ${esc(r.motif)}</div>`;
      for(const a of R.annulations || []) h += `<div class="stat-label">Annulation n°${a.num} : ${a.qte}× ${esc(a.nom)} par ${esc(a.par)}${a.accord ? ' (accord ' + esc(a.accord) + ')' : ''} — ${esc(a.motif)}${a.perte ? ' [perte]' : ''}</div>`;
      if((R.topPlats || []).length) h += '<div class="section-label" style="margin-top:10px">Top plats</div>' + R.topPlats.slice(0, 5).map(p=>ligne(esc(p.nom), p.qte)).join('');
      if(R.cloture) h += `<div class="stat-label" style="margin-top:8px">Clôturé par ${esc(R.cloture.par)}.</div>`;
      h += '</div>';
    }
    h += '</div>';
  }
  el.innerHTML = h;
}

// Journée en cours (pas encore clôturée) calculée à partir des commandes envoyées par la caisse
function cm_direct(){
  const fermes = new Set(CM.jours.map(R=>R.jour));
  const jours = [...new Set(CM.cmds.map(c=>c.jour))].filter(j=>j && !fermes.has(j)).sort().reverse();
  if(!jours.length) return '<div class="ticket"><div class="section-label">En direct</div><div class="stat-label">Aucune commande encaissée depuis la dernière clôture.</div></div>';
  const J = jours[0], cmds = CM.cmds.filter(c=>c.jour === J);
  const pay = cmds.filter(c=>c.statut === 'payee' && (!c.nature || c.nature === 'normal'));
  const ca = pay.reduce((s, c)=>s + (Number(c.total) || 0), 0);
  const modes = {}, types = {};
  for(const c of pay){
    for(const p of c.paiements || []) modes[p.mode] = (modes[p.mode] || 0) + (Number(p.montant) || 0);
    const t = types[c.type] || (types[c.type] = { nb:0, ca:0 }); t.nb++; t.ca += Number(c.total) || 0;
  }
  const ligne = (a, b)=>`<div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px dashed #E5E7EB"><span>${a}</span><span>${b}</span></div>`;
  let h = `<div class="ticket"><div class="section-label">En direct · journée du ${cm_date(J)} (pas encore clôturée)</div>
    <div style="display:flex;gap:18px;flex-wrap:wrap;margin:6px 0 10px"><div><div class="stat-label">Chiffre d'affaires</div><b style="font-size:1.4em">${cm_money(ca)}</b></div>
    <div><div class="stat-label">Commandes</div><b style="font-size:1.4em">${pay.length}</b></div>
    <div><div class="stat-label">Ticket moyen</div><b style="font-size:1.4em">${cm_money(pay.length ? ca / pay.length : 0)}</b></div></div>`;
  h += Object.entries(modes).map(([k, v])=>ligne(esc(CM_MODES[k] || k), cm_money(v))).join('');
  h += Object.entries(types).map(([k, v])=>ligne(esc(CM_TYPES[k] || k) + ' (' + v.nb + ')', cm_money(v.ca))).join('');
  const ann = cmds.filter(c=>c.statut === 'annulee').length;
  if(ann) h += ligne('Commandes annulées', ann);
  h += '<div class="stat-label" style="margin-top:6px">Les commandes encore ouvertes (pas payées) ne sont pas comptées.</div></div>';
  return h;
}
