'use strict';
/* Prise de commande, ticket, choix et suppléments, encaissement, appel client / livraison. */

const cmdCourante = ()=>S.cmds[S.cmdId];
const ICONES = ['🍣', '🍱', '🍤', '🍜', '🥟', '🍔', '🍹', '🥤', '🍡', '🐟', '🥢', '🍙'];
const GRAD = ['g1', 'g2', 'g3', 'g4', 'g5', 'g6'];
const icone = (a)=>{ const c = S.carte.cats.find(x=>x.id === a.cat) || {}; if(c.icone) return c.icone; const i = S.carte.cats.indexOf(c); return ICONES[(i < 0 ? 0 : i) % ICONES.length]; };
const grad = (a)=>GRAD[Math.max(0, S.carte.cats.findIndex(x=>x.id === a.cat)) % GRAD.length];
const ALLERG_MOTS = { poisson:['poisson', 'saumon', 'thon', 'سمك', 'fish'], crustaces:['crevette', 'crustac', 'gamba', 'surimi', 'جمبري', 'shrimp'], gluten:['gluten', 'blé', 'ble', 'قمح'], soja:['soja', 'soy', 'صويا'],
  sesame:['sésame', 'sesame', 'سمسم'], lait:['lait', 'lactose', 'fromage', 'حليب'], oeuf:['oeuf', 'œuf', 'بيض', 'egg'], arachide:['arachide', 'cacahu', 'فول سوداني', 'peanut'], fruitsCoque:['noix', 'amande', 'noisette', 'nut'], moutarde:['moutarde'], celeri:['céleri', 'celeri'] };
/* Allergènes d'un plat qui touchent l'allergie notée pour le client */
function conflitAllergie(a, allergie){
  if(!allergie || !a || !(a.allergenes || []).length) return [];
  const t = allergie.toLowerCase();
  return a.allergenes.filter(k=>(ALLERG_MOTS[k] || [k]).some(m=>t.includes(m)) || t.includes(String((S.ref.ALLERGENES || {})[k] || '').toLowerCase()));
}
const hhActif = (a)=>{
  const d = new Date(), m = d.getHours() * 60 + d.getMinutes();
  for(const h of S.cfg.happyHours || []){
    if(!h.actif || !(h.pct > 0)) continue;
    if(h.jours && h.jours.length && !h.jours.includes(d.getDay())) continue;
    const [a1, b1] = (h.debut || '0:0').split(':').map(Number), [a2, b2] = (h.fin || '0:0').split(':').map(Number);
    const x = a1 * 60 + b1, y = a2 * 60 + b2;
    if(!(x <= y ? m >= x && m < y : m >= x || m < y)) continue;
    if(a && (h.cats || []).length && !h.cats.includes(a.cat) && !(h.arts || []).includes(a.id)) continue;
    return h;
  }
  return null;
};
const pjActif = ()=>{ const p = S.cfg.platDuJour; return p && p.jour === S.service.jour ? p : null; };
function prixAffiche(a){
  const pj = pjActif(); if(pj && pj.art === a.id && pj.prix) return { prix:pj.prix, promo:T('Plat du jour') };
  const h = hhActif(a); if(h) return { prix:Math.round(a.prix * (100 - h.pct) / 100), promo:'-' + h.pct + '%' };
  return { prix:a.prix, promo:'' };
}
const photoArt = (a)=>a.photo ? '<img src="photos/' + encodeURIComponent(a.id) + '.jpg?v=' + a.photo + '" alt="" loading="lazy">' : icone(a);

/* ===================== VUE COMMANDE ===================== */
VUES.cmd = {
  nav:'salle', montre:()=>droit('commande') || droit('encaisser'),
  rendre(){
    const c = cmdCourante();
    if(!c){ S.vue = S.moi.role === 'caissier' ? 'comptoir' : 'salle'; return VUES[S.vue].rendre(); }
    this.nav = c.type === 'salle' ? 'salle' : 'comptoir';
    if(droit('encaisser')) majEcranClient(c);
    if(estTel() && S.ui.panier) return ticketHtml(c, true);
    return catalogue(c) + (estTel() ? '' : ticketHtml(c));
  },
  chaqueMinute(){ rendreBientot(); }
};
function catalogue(c){
  const ui = S.ui; ui.cat = ui.cat || 'top';
  const rech = (ui.rech || '').trim().toLowerCase();
  const arts = S.carte.arts.filter(a=>a.actif !== false && !a.supprime);
  let liste;
  if(rech) liste = arts.filter(a=>[a.nom, a.nom_ar, a.nom_en].some(n=>n && n.toLowerCase().includes(rech)));
  else if(ui.cat === 'top'){
    const ids = new Set(S.top || []);
    const pj = pjActif();
    liste = arts.filter(a=>ids.has(a.id) || a.favori || (pj && pj.art === a.id)).sort((a, b)=>(pj && b.id === pj.art) - (pj && a.id === pj.art) || (S.top.indexOf(a.id) + 1 || 99) - (S.top.indexOf(b.id) + 1 || 99));
    if(!liste.length) liste = arts.slice(0, 16);
  }
  else liste = arts.filter(a=>a.cat === ui.cat);
  const qteDans = {}; for(const l of c.lignes) if(l.statut !== 'annule') qteDans[l.art] = (qteDans[l.art] || 0) + l.qte;
  const pj = pjActif();
  const plats = liste.map(a=>{
    const p = prixAffiche(a), conf = conflitAllergie(a, c.allergie);
    const ep = a.epuise || (S.cfg.pauses || {})[posteArt(a)];
    return '<div class="plat ' + (ep ? 'ep' : '') + '" data-ep="' + attr(a.epuise ? T('ÉPUISÉ') : T('POSTE SATURÉ')) + '" data-a="art" data-v="' + a.id + '"><div class="ph ' + (a.photo ? 'aph' : grad(a)) + '">' + photoArt(a) + '</div>' +
      ((S.top || []).includes(a.id) || a.favori ? '<span class="fav">⭐</span>' : '') +
      (pj && pj.art === a.id ? '<span class="hh" style="background:var(--violet)">' + T('Plat du jour') + '</span>' : p.promo ? '<span class="hh">' + esc(p.promo) + '</span>' : '') +
      (qteDans[a.id] ? '<span class="qt">' + qteDans[a.id] + '</span>' : '') +
      (conf.length ? '<span class="al">⚠ ' + esc(conf.map(k=>T(S.ref.ALLERGENES[k])).join(', ')) + '</span>' : '') +
      '<div class="nm">' + esc(nomL(a)) + (a.stock != null && !a.epuise ? ' <span class="tag o">' + T('reste') + ' ' + a.stock + '</span>' : '') + '</div>' +
      '<div class="px">' + (p.prix !== a.prix ? '<s style="color:#999;font-weight:500">' + nb(a.prix) + '</s> ' : '') + money(p.prix) + '</div></div>';
  }).join('');
  const cats = '<div class="cats" style="flex-wrap:' + (estTel() ? 'nowrap;overflow-x:auto' : 'wrap') + '"><span class="cat ' + (ui.cat === 'top' && !rech ? 'on' : '') + '" data-a="catSel" data-v="top">⭐ ' + T('Top') + '</span>' +
    S.carte.cats.filter(k=>arts.some(a=>a.cat === k.id)).map(k=>'<span class="cat ' + (ui.cat === k.id && !rech ? 'on' : '') + '" data-a="catSel" data-v="' + k.id + '">' + esc(nomL(k)) + '</span>').join('') + '</div>';
  const hh = hhActif(null);
  const bandeauHH = hh ? '<div class="alerte o" style="margin:0">🍹 ' + esc(hh.nom || 'Happy hour') + ' : −' + hh.pct + ' % ' + T('jusqu\'à') + ' ' + esc(hh.fin) + '</div>' : '';
  const nbPanier = c.lignes.filter(l=>l.statut !== 'annule').reduce((s, l)=>s + l.qte, 0);
  const resume = estTel() ? '<div class="resume-tel" data-a="panier"><div class="f1"><b>' + titreCmd(c) + ' · ' + nbPanier + ' ' + T('article(s)') + '</b>' + (c.allergie ? '<div style="font-size:12px;color:#FDE68A">⚠ ' + esc(c.allergie) + '</div>' : '') + '</div><b style="font-size:18px">' + money(c.total) + '</b><button class="btn r">' + T('Voir') + ' ›</button></div>' : '';
  return '<div class="col" style="flex:1;min-width:0"><div class="flex"><button class="btn c" data-a="retourSalle">‹</button><input id="rech" placeholder="🔍 ' + attr(T('Rechercher un plat')) + '" value="' + attr(ui.rech || '') + '" data-i="rechercher" autocomplete="off"></div>' +
    cats + bandeauHH + '<div class="plats" data-scroll="plats">' + (plats || '<div class="vide">' + T('Aucun plat') + '</div>') + '</div>' + resume + '</div>';
}
function ligneHtml(c, l){
  const enAttente = l.statut === 'brouillon';
  const s = [];
  if(l.choixTxt && l.choixTxt.length) s.push('↳ ' + l.choixTxt.map(esc).join(' · '));
  else if(l.parts.length > 1) s.push('↳ ' + l.parts.map(p=>esc(p.n)).join(' · '));
  for(const o of l.opts || []) s.push('<span class="tag b">+ ' + esc(LANGUE === 'ar' && o.n_ar ? o.n_ar : o.n) + (o.sup ? ' ' + nb(o.sup) : '') + '</span>');
  if(l.note) s.push('<span class="tag j">✎ ' + esc(l.note) + '</span>');
  if(l.promo) s.push('<span class="tag o">' + esc(T(l.promo)) + '</span>');
  if(l.tenir) s.push('<span class="tag vi">⏸ ' + T('Suite') + '</span>');
  if(l.auto) s.push('<span class="tag vi">⏰ ' + T('programmé') + '</span>');
  if(l.aValider) s.push('<span class="tag b">📥 ' + T('à valider') + '</span>');
  if(l.offert) s.push('<span class="tag v">🎁 ' + T('offert') + '</span>');
  if(l.statut === 'envoye'){
    const parts = l.parts.map(p=>{
      const ok = p.statut === 'pret' || p.statut === 'servi';
      return '<span class="tag ' + (p.statut === 'servi' ? 'b' : ok ? 'v' : 'o') + '">' + esc(nomPoste(p.poste)) + ' ' + (p.statut === 'servi' ? T('servi') : ok ? '✓ ' + T('prêt') : hhmm(l.envoyeLe)) + '</span>';
    });
    s.push(parts.join(' '));
  }
  if(l.statut === 'annule') s.push('<span class="tag r">' + T('annulé') + ' : ' + esc(l.annule.motif) + '</span>');
  return '<div class="lg ' + (l.statut === 'envoye' ? 'env' : '') + '" data-a="ligne" data-v="' + l.id + '" style="' + (l.statut === 'annule' ? 'text-decoration:line-through;opacity:.5' : '') + '"><div class="a"><span class="q">' + l.qte + '×</span><span class="n">' + esc(nomL(l)) + '</span><span class="p num">' + (l.offert ? '<s>' + nb(l.prix * l.qte) + '</s>' : nb(l.prix * l.qte)) + '</span></div>' +
    (s.length ? '<div class="s">' + s.join(' ') + '</div>' : '') + '</div>';
}
function ticketHtml(c, plein){
  const cl = c.client;
  const fiche = [];
  if(cl && (cl.nom || cl.tel)) fiche.push('👤 ' + esc(cl.nom || cl.tel) + (cl.entreprise ? ' · 🏢 ' + esc(cl.entreprise) : ''));
  if(c.allergie) fiche.push('<b>⚠ ' + T('allergie') + ' ' + esc(c.allergie) + '</b>');
  if(cl && cl.anniv) fiche.push('🎂 ' + T('anniversaire'));
  if(cl && cl.notes) fiche.push('📝 ' + esc(cl.notes));
  if(c.note) fiche.push('🗒 ' + esc(c.note));
  if(c.type === 'livraison' && cl && cl.adresse) fiche.push('📍 ' + esc(cl.adresse));
  const brouillon = c.lignes.filter(l=>l.statut === 'brouillon' && !l.tenir && !l.aValider);
  const tenus = c.lignes.filter(l=>l.statut === 'brouillon' && l.tenir);
  const aVal = aValiderCmd(c);
  const boisson = c.lignes.some(l=>l.statut !== 'annule' && (l.parts.some(p=>p.poste === 'bar') || (S.carte.cats.find(k=>k.id === l.cat) || {}).boisson));
  const lignes = c.lignes.slice().sort((a, b)=>(a.statut === 'brouillon') - (b.statut === 'brouillon')).map(l=>ligneHtml(c, l)).join('');
  const rem = c.remise ? '<div class="lig mut"><span>' + esc(c.remise.motif) + (c.remise.type === 'pct' ? ' (' + c.remise.val + ' %)' : '') + '</span><span>−' + money(remiseVal(c)) + '</span></div>' : '';
  const frais = c.type === 'livraison' ? '<div class="lig mut"><span>' + T('Livraison') + (c.zone ? ' ' + esc(((S.cfg.zones || []).find(z=>z.id === c.zone) || {}).nom || '') : '') + '</span><span>' + money(c.fraisLivraison) + '</span></div>' : '';
  const paye = c.paye ? '<div class="lig mut"><span>' + T('Déjà payé') + '</span><span>' + money(c.paye) + '</span></div>' : '';
  const nature = c.nature && c.nature !== 'normal' ? '<div class="alerte vi">' + esc(T(S.ref.NATURES[c.nature])) + ' · ' + esc(c.natureMotif || '') + '</div>' : '';
  // lot 4 : heure promise (figée), nouveau délai éventuel, retard
  const dern = c.delais && c.delais.length ? c.delais[c.delais.length - 1] : null;
  const promesse = c.promis ? (c.type === 'livraison' ? T('Promise chez le client à') : T('Promise à')) + ' ' + hhmm(c.promis.heure) + (dern ? ' · ' + T('nouveau délai') + ' ' + hhmm(dern.heure) : '') : '';
  const info = c.type !== 'salle' && (c.pretPour || c.programmee || c.promis) ? '<div class="alerte ' + (c.retard ? 'r clig' : 'b') + '">⏱ ' + (c.programmee ? T('Programmée pour') + ' ' + hhmm(c.programmee) + (promesse ? ' · ' : '') : '') + (promesse || (!c.programmee ? T('Prête vers') + ' ' + hhmm(c.pretPour) : '')) + (c.retard ? ' · ⏰ ' + T('en retard') : '') + (c.type === 'livraison' && c.livreur ? ' · 🛵 ' + esc(c.livreur) : '') + (c.paieAvec ? ' · ' + T('paie avec') + ' ' + money(c.paieAvec) : '') +
    (c.promis && c.statut !== 'annulee' ? ' <button class="btn c sm" data-a="nouveauDelai">⏱ ' + T('Nouveau délai') + '</button>' : '') + '</div>'
    : c.type === 'salle' && c.retard ? '<div class="alerte r clig">⏰ ' + T('En retard sur l\'heure promise') + ' (' + hhmm(c.promis.heure) + ')</div>' : '';
  const ferme = c.statut !== 'ouverte' && c.statut !== 'a_valider';
  let boutons;
  if(ferme) boutons = '<div class="alerte v" style="text-align:center">' + (c.statut === 'payee' ? '✓ ' + T('Payée') : T('Annulée')) + '</div><div class="flex" style="margin-top:8px">' +
    (c.statut === 'payee' ? '<button class="btn c g f1" data-a="imprimerCmd" data-v="ticket">🧾 ' + T('Ticket') + '</button>' + (c.type !== 'salle' && !c.sortie && droit('cuisine') ? '<button class="btn v g f1" data-a="remettre">✓ ' + T('Remise au client') + '</button>' : '') : '') + '<button class="btn c g" data-a="plusCmd">⋯</button></div>';
  else if(aVal) boutons = '<div class="flex"><button class="btn c g" data-a="refuserClient" data-v="' + c.id + '">✕ ' + T('Refuser') + '</button><button class="btn v g f1" data-a="validerClient" data-v="' + c.id + '">✓ ' + T('Valider et envoyer') + '</button></div>';
  else boutons = '<div class="flex">' +
    (brouillon.length ? '<button class="btn n g f1" data-a="envoyer">🔥 ' + T('Envoyer') + ' (' + brouillon.reduce((s, l)=>s + l.qte, 0) + ')</button>' : tenus.length ? '<button class="btn vi g f1" data-a="envoyerSuite">▶ ' + T('Envoyer la suite') + '</button>' : '') +
    (droit('encaisser') ? '<button class="btn r g f1" data-a="payer"' + (c.lignes.length ? '' : ' disabled') + '>💳 ' + T('Encaisser') + '</button>' : '<button class="btn c g" data-a="imprimerCmd" data-v="addition">🧾 ' + T('Addition') + '</button>') +
    '<button class="btn c g" data-a="plusCmd" title="' + attr(T('Plus')) + '">⋯</button></div>';
  const sugg = !ferme && c.lignes.length && !boisson && c.type === 'salle' ? '<div class="alerte b" data-a="catBoissons" style="cursor:pointer">🍹 ' + T('Proposer une boisson ?') + '</div>' : '';
  return '<div class="ticket"' + (plein ? ' style="flex:1;width:auto"' : '') + '><div class="tt"><div class="lig"><b style="font-size:18px">' + (plein ? '<span data-a="panier" style="cursor:pointer">‹ </span>' : '') + titreCmd(c) + (c.couverts ? ' · ' + c.couverts + ' ' + T('pers.') : '') + '</b><span class="tag" style="background:#333;color:#fff">#' + c.num + '</span></div>' +
    (c.serveur ? '<div style="font-size:12px;color:#aaa;margin-top:2px">' + esc(c.serveur) + ' · ' + hhmm(c.creeLe) + (c.source && c.source !== 'caisse' ? ' · ' + esc(T((S.ref.SOURCES || {})[c.source] || '')) : '') + '</div>' : '') +
    '<div class="client-bandeau" data-a="ficheClientCmd">' + (fiche.length ? fiche.join(' · ') : '👤 ' + T('Client, allergie, note…')) + '</div></div>' +
    '<div class="lignes" data-scroll="ticket">' + (lignes || '<div class="vide">' + T('Touchez un plat pour l\'ajouter') + '</div>') + sugg + '</div>' +
    '<div class="tot">' + info + nature + rem + frais + paye + '<div class="lig"><b>' + (c.paye ? T('Reste') : T('Total')) + '</b><span class="big num">' + money(c.total - (c.paye || 0)) + '</span></div><div style="margin-top:10px">' + boutons + '</div></div></div>';
}
const remiseVal = (c)=>{ if(!c.remise) return 0; if(c.valRemise != null) return c.valRemise;   // lot 6 : calculée par le serveur (règle de cumul)
 const st = c.lignes.filter(l=>l.statut !== 'annule' && !l.offert).reduce((s, l)=>s + l.prix * l.qte, 0); return Math.min(st, c.remise.type === 'pct' ? Math.round(st * c.remise.val / 100) : c.remise.val); };

/* Écran tourné vers le client (16) */
let dernierEcran = '';
function majEcranClient(c, merci){
  const k = (c ? c.id + c.maj : '') + (merci ? 'm' : '');
  if(k === dernierEcran) return; dernierEcran = k;
  api('ecran/maj', { poste:posteEcran(), cmd:c ? c.id : null, merci:merci || null }).catch(()=>{});
}

Object.assign(A, {
  retourSalle(){ const c = cmdCourante(); S.vue = c && c.type !== 'salle' && droit('encaisser') ? 'comptoir' : 'salle'; S.cmdId = null; S.ui = {}; majEcranClient(null); rendre(); },
  catSel(v){ S.ui.cat = v; S.ui.rech = ''; rendre(); const p = $('.plats'); if(p) p.scrollTop = 0; },
  catBoissons(){ const k = S.carte.cats.find(x=>x.boisson) || S.carte.cats.find(x=>x.poste === 'bar'); if(k){ S.ui.cat = k.id; S.ui.panier = false; rendre(); } },
  rechercher(v){ S.ui.rech = v; rendreBientot(); },
  panier(){ S.ui.panier = !S.ui.panier; rendre(); },
  async art(id){
    const a = artDe(id), c = cmdCourante(); if(!a || !c) return;
    if(a.epuise) return toast(T('{p} est épuisé', { p:nomL(a) }), true);
    if((S.cfg.pauses || {})[posteArt(a)] && !await confirmer(T('Le poste {p} est saturé (+{m} min). Ajouter quand même ?', { p:nomPoste(posteArt(a)), m:S.cfg.pauses[posteArt(a)].minutes }))) return;
    const conf = conflitAllergie(a, c.allergie);
    if(conf.length && !await confirmer('⚠ ' + T('Le client est allergique ({x}). Ce plat contient : {y}. Ajouter quand même ?', { x:esc(c.allergie), y:conf.map(k=>T(S.ref.ALLERGENES[k])).join(', ') }), T('Ajouter quand même'), true)) return;
    const choix = (a.formule || []).some(g=>g.choix.length > 1) || (a.options || []).length;
    if(choix) return fenetreArticle(a);
    const r = await act('cmd/ajouter', { id:c.id, items:[{ art:id, qte:1 }] });
    if(r) son('ok');
  },
  ligne(lid){ const c = cmdCourante(); const l = c && c.lignes.find(x=>x.id === lid); if(l) fenetreLigne(c, l); },
  async envoyer(){
    const c = cmdCourante();
    // lot 4 : commande téléphone ou comptoir (emporter, livraison) : l'heure prévue est annoncée avant validation ; le client accepte ou renonce
    if(c.type !== 'salle' && !c.promis && !c.programmee && !c.envois){
      const choix = await annoncerDelai(c);
      if(choix === 'refuse'){ if(await act('delai/refuser', { id:c.id }, T('Commande gardée : refusée par le client pour délai'))){ S.cmdId = null; rendre(); } return; }
      if(choix !== 'accepte') return;
      if(!await act('delai/accepter', { id:c.id })) return;
    }
    const r = await act('cmd/envoyer', { id:c.id }, c.programmee ? T('Programmée : partira toute seule à l\'heure') : T('Envoyé en cuisine'));
    if(r && S.moi.role === 'serveur' && c.type === 'salle'){ S.vue = 'salle'; S.cmdId = null; S.ui = {}; rendre(); }
  },
  async nouveauDelai(){
    const c = cmdCourante(); if(!c) return;
    const m = await demanderTexte(T('Nouveau délai annoncé au client (minutes à partir de maintenant)'), { type:'number', rapides:['10', '15', '20', '30', '45'], sous:c.promis ? T('Heure promise d\'origine') + ' : ' + hhmm(c.promis.heure) + ' ' + T('(elle reste enregistrée)') : '' });
    if(!m) return;
    const motif = await demanderTexte(T('Raison du nouveau délai'), { rapides:['Rush', 'Poste saturé', 'Livreur en retard', 'Demande du client'] });
    if(motif == null) return;
    await act('delai/nouveau', { id:c.id, minutes:num(m), motif }, T('Nouveau délai enregistré'));
  },
  async envoyerSuite(){ await act('cmd/envoyer', { id:S.cmdId, suite:true }, T('Suite envoyée en cuisine')); },
  async imprimerCmd(quoi){ await act('cmd/imprimer', { id:S.cmdId, quoi }, quoi === 'addition' ? T('Addition imprimée') : T('Impression lancée')); },
  async remettre(){ await act('cuisine/sortie', { id:S.cmdId }, T('Remise au client')); },
  ficheClientCmd(){ ficheClientCmd(cmdCourante()); }
});

/* ---------- choix, suppléments, notes ---------- */
function fenetreArticle(a, ligne){
  const ui = { art:a.id, qte:1, choix:(a.formule || []).map(()=>0), opts:(a.options || []).map(()=>[]), note:'', tenir:false };
  const dessin = ()=>{
    const p = prixAffiche(a);
    let sup = 0; (a.options || []).forEach((g, gi)=>ui.opts[gi].forEach(ci=>{ sup += g.choix[ci].sup || 0; }));
    const formule = (a.formule || []).map((g, gi)=>g.choix.length < 2 ? '' : '<p class="titre" style="margin-top:12px">' + esc(g.titre || T('Au choix')) + '</p><div class="choix">' +
      g.choix.map((ch, ci)=>'<div class="ch ' + (ui.choix[gi] === ci ? 'on' : '') + '" data-a="artChoix" data-v="' + gi + '|' + ci + '">' + esc(ch.n) + (ui.choix[gi] === ci ? ' ✓' : '') + '</div>').join('') + '</div>').join('');
    const options = (a.options || []).map((g, gi)=>'<p class="titre" style="margin-top:12px">' + esc(LANGUE === 'ar' && g.titre_ar ? g.titre_ar : g.titre) + (g.oblig ? ' <span class="tag r">' + T('obligatoire') + '</span>' : '') + (g.multi ? ' <span class="mut">' + T('plusieurs possibles') + '</span>' : '') + '</p><div class="choix">' +
      g.choix.map((ch, ci)=>'<div class="ch ' + (ui.opts[gi].includes(ci) ? 'on' : '') + '" data-a="artOpt" data-v="' + gi + '|' + ci + '">' + esc(LANGUE === 'ar' && ch.n_ar ? ch.n_ar : ch.n) + (ch.sup ? ' <span>' + (ch.sup > 0 ? '+' : '') + nb(ch.sup) + '</span>' : '') + '</div>').join('') + '</div>').join('');
    const notes = '<p class="titre" style="margin-top:12px">' + T('Note pour la cuisine') + '</p><div class="cats">' + (S.cfg.notesRapides || []).map(n=>'<span class="cat ' + (ui.note.split(' · ').includes(n) ? 'on' : '') + '" data-a="artNote" data-v="' + attr(n) + '">' + esc(T(n)) + '</span>').join('') + '</div>' +
      '<input id="art-note" style="margin-top:8px" placeholder="' + attr(T('Autre note…')) + '" value="' + attr(ui.note) + '">';
    const al = (a.allergenes || []).length ? '<div class="alerte r">⚠ ' + T('Contient') + ' : ' + a.allergenes.map(k=>esc(T(S.ref.ALLERGENES[k]))).join(', ') + '</div>' : '';
    return '<div class="mh"><div class="lig"><h2>' + esc(nomL(a)) + '</h2><b style="color:var(--rouge);font-size:20px">' + money(p.prix) + '</b></div>' + (a.desc ? '<div class="mut">' + esc(a.desc) + '</div>' : '') + '</div>' +
      '<div class="mb">' + al + formule + options + notes +
      '<label class="ligne-chk" style="margin-top:10px"><input type="checkbox" data-c="artTenir" ' + (ui.tenir ? 'checked' : '') + '><span>⏸ ' + T('À envoyer plus tard (suite : plat, dessert…)') + '</span></label></div>' +
      '<div class="mf"><div class="flex" style="font-size:22px;font-weight:800"><span class="btn c" data-a="artQte" data-v="-1">−</span>' + ui.qte + '<span class="btn c" data-a="artQte" data-v="1">+</span></div><button class="btn r g f1" data-a="artAjouter">' + T('Ajouter') + ' · ' + money((p.prix + sup) * ui.qte) + '</button></div>';
  };
  const m = ouvrir(dessin(), '', {});
  m.art = ui; m.redessiner = ()=>{ ui.note = ($('#art-note') || {}).value || ui.note; majModale(dessin(), m); };
}
Object.assign(A, {
  artChoix(v){ const m = PILE[PILE.length - 1], [g, c] = v.split('|').map(Number); m.art.choix[g] = c; m.redessiner(); },
  artOpt(v){
    const m = PILE[PILE.length - 1], [gi, ci] = v.split('|').map(Number), a = artDe(m.art.art), g = a.options[gi], l = m.art.opts[gi];
    const i = l.indexOf(ci); if(i >= 0) l.splice(i, 1); else if(g.multi) l.push(ci); else m.art.opts[gi] = [ci];
    m.redessiner();
  },
  artNote(n){ const m = PILE[PILE.length - 1], inp = $('#art-note'); const l = inp.value ? inp.value.split(' · ').filter(Boolean) : []; const i = l.indexOf(n); if(i >= 0) l.splice(i, 1); else l.push(n); inp.value = l.join(' · '); m.redessiner(); },
  artTenir(v){ PILE[PILE.length - 1].art.tenir = v; },
  artQte(d){ const m = PILE[PILE.length - 1]; m.art.qte = Math.max(1, m.art.qte + Number(d)); m.redessiner(); },
  async artAjouter(){
    const m = PILE[PILE.length - 1], u = m.art; u.note = ($('#art-note') || {}).value || '';
    const r = await act('cmd/ajouter', { id:S.cmdId, items:[{ art:u.art, qte:u.qte, opts:u.opts, choix:u.choix, note:u.note, tenir:u.tenir }] });
    if(r){ fermer(); son('ok'); }
  }
});

/* ---------- une ligne du ticket ---------- */
function fenetreLigne(c, l){
  const br = l.statut === 'brouillon';
  let h = entete(l.qte + ' × ' + esc(nomL(l)), money(l.prix) + ' ' + T('l\'unité') + (l.ajoutePar ? ' · ' + esc(l.ajoutePar) : ''));
  h += '<div class="mb">';
  if(br){
    h += '<div class="flex" style="justify-content:center;font-size:26px;font-weight:900;margin:6px 0 14px"><button class="btn c g" data-a="lQte" data-v="' + (l.qte - 1) + '">−</button><span style="min-width:50px;text-align:center">' + l.qte + '</span><button class="btn c g" data-a="lQte" data-v="' + (l.qte + 1) + '">+</button></div>' +
      '<p class="titre">' + T('Note pour la cuisine') + '</p><div class="cats">' + (S.cfg.notesRapides || []).map(n=>'<span class="cat" data-a="lNoteRapide" data-v="' + attr(n) + '">' + esc(T(n)) + '</span>').join('') + '</div><input id="l-note" style="margin-top:8px" value="' + attr(l.note || '') + '">' +
      '<label class="ligne-chk"><input type="checkbox" id="l-tenir" ' + (l.tenir ? 'checked' : '') + '><span>⏸ ' + T('À envoyer plus tard (suite)') + '</span></label>';
  } else if(l.statut === 'envoye'){
    h += '<div class="mut">' + T('Envoyé') + ' ' + hhmm(l.envoyeLe) + ' ' + T('par') + ' ' + esc(l.envoyePar || '') + '</div>' + l.parts.map(p=>'<div class="lig" style="padding:6px 0;border-bottom:1px solid var(--bord)"><span>' + esc(p.n) + ' · ' + esc(nomPoste(p.poste)) + (p.cuisinierNom ? ' · 👨‍🍳 ' + esc(p.cuisinierNom) : '') + '</span><span class="tag">' + esc(T({ attente:'en attente', encours:'en préparation', pret:'prêt', servi:'servi' }[p.statut])) + '</span></div>').join('') +
      '<p class="mut" style="margin-top:10px">' + T('Pour annuler un plat déjà envoyé, il faut une raison (et l\'accord d\'un responsable si vous n\'avez pas le droit).') + '</p>';
  }
  h += '</div><div class="mf" style="flex-wrap:wrap">';
  if(br) h += '<button class="btn c" data-a="lQte" data-v="0">🗑 ' + T('Retirer') + '</button><button class="btn n g f1" data-a="lEnregistrer">' + T('Enregistrer') + '</button>';
  else if(l.statut === 'envoye' && c.statut === 'ouverte') h += '<button class="btn c" data-a="lAnnuler">✕ ' + T('Annuler le plat') + '</button><button class="btn c" data-a="lOffrir">🎁 ' + (l.offert ? T('Ne plus offrir') : T('Offrir')) + '</button>' +
    (droit('cuisine') ? '<button class="btn c" data-a="lRefaire">🔁 ' + T('À refaire') + '</button>' : '') + '<button class="btn n g f1" data-a="fermer">OK</button>';
  else h += '<button class="btn n g f1" data-a="fermer">OK</button>';
  h += '</div>';
  const m = ouvrir(h); m.lid = l.id;
}
Object.assign(A, {
  async lQte(q){ const m = PILE[PILE.length - 1]; q = Number(q); const r = await act('cmd/ligne', { id:S.cmdId, lid:m.lid, qte:q, supprimer:q <= 0 }); if(r){ fermer(); if(q > 0) A.ligne(m.lid); } },
  lNoteRapide(n){ const i = $('#l-note'); const l = i.value ? i.value.split(' · ') : []; if(!l.includes(n)) l.push(n); i.value = l.join(' · '); },
  async lEnregistrer(){ const m = PILE[PILE.length - 1]; const r = await act('cmd/ligne', { id:S.cmdId, lid:m.lid, note:$('#l-note').value, tenir:$('#l-tenir').checked }); if(r) fermer(); },
  async lAnnuler(){
    const m = PILE[PILE.length - 1], l = cmdCourante().lignes.find(x=>x.id === m.lid);
    const motif = await demanderTexte(T('Pourquoi annuler ?'), { rapides:['Erreur de saisie', 'Client a changé d\'avis', 'Trop d\'attente', 'Plat raté', 'Épuisé'] }); if(!motif) return;
    if(await act('cmd/annuler-ligne', { id:S.cmdId, lid:m.lid, motif }, T('Plat annulé'), { quoi:l.qte + '× ' + l.nom })) fermerTout();
  },
  async lOffrir(){
    const m = PILE[PILE.length - 1], l = cmdCourante().lignes.find(x=>x.id === m.lid);
    if(l.offert){ if(await act('cmd/offrir', { id:S.cmdId, lid:m.lid, annuler:true })) fermerTout(); return; }
    const motif = await demanderTexte(T('Pourquoi offrir ?'), { rapides:['Client fidèle', 'Anniversaire', 'Erreur cuisine', 'Attente trop longue', 'Geste commercial'] }); if(!motif) return;
    if(await act('cmd/offrir', { id:S.cmdId, lid:m.lid, motif }, T('Plat offert'), { quoi:l.qte + '× ' + l.nom })) fermerTout();
  },
  async lRefaire(){
    const m = PILE[PILE.length - 1];
    const motif = await demanderTexte(T('Pourquoi refaire ?'), { rapides:['Retour client', 'Tombé', 'Brûlé', 'Erreur de préparation', 'Trop salé'] }); if(!motif) return;
    if(await act('cuisine/refaire', { id:S.cmdId, lid:m.lid, motif }, T('Renvoyé en cuisine'))) fermerTout();
  }
});

/* ---------- menu ⋯ de la commande ---------- */
A.plusCmd = ()=>{
  const c = cmdCourante(); if(!c) return;
  const ouverte = c.statut === 'ouverte';
  const b = (a, v, t, cls)=>'<button class="btn ' + (cls || 'c') + ' g" data-a="' + a + '"' + (v != null ? ' data-v="' + attr(v) + '"' : '') + '>' + t + '</button>';
  const items = [];
  if(ouverte){
    items.push(b('ficheClientCmd', null, '👤 ' + T('Client / allergie / note')));
    if(c.type === 'salle'){ items.push(b('transfert', null, '↔ ' + T('Changer de table'))); items.push(b('regrouperAvec', null, '🔗 ' + T('Ajouter une table'))); if((c.tables || []).length > 1) items.push(b('degrouper', null, '✂ ' + T('Séparer les tables'))); items.push(b('changerServeur', null, '🧑 ' + T('Changer de serveur'))); }
    if(c.type === 'livraison') items.push(b('livraisonReglages', null, '🛵 ' + T('Zone, livreur, monnaie')));
    if(c.type !== 'salle') items.push(b('programmer', null, '⏰ ' + T('Programmer l\'heure')));
    items.push(b('typeCmd', null, '🔁 ' + T('Sur place / emporter / livraison')));
    items.push(b('remise', null, '− ' + T('Remise')));
    items.push(b('codePromo', null, '🏷 ' + T('Code promo')));
    items.push(b('nature', null, '🎁 ' + T('Offrir / repas du personnel')));
    items.push(b('imprimerCmd', 'addition', '🧾 ' + T('Imprimer l\'addition')));
    items.push(b('imprimerCmd', 'cuisine', '🖨 ' + T('Réimprimer les bons cuisine')));
    if(c.client && c.client.tel) items.push(b('habitude', null, '⭐ ' + T('Enregistrer comme « habituelle »')));
    items.push(b('annulerCmd', null, '🗑 ' + T('Annuler la commande'), 'r'));
  } else if(c.statut === 'payee'){
    items.push(b('imprimerCmd', 'ticket', '🧾 ' + T('Réimprimer le ticket')));
    if(droit('encaisser')) items.push(b('facture', null, '🏢 ' + T('Facture (NIF / RC)')));
    if(droit('encaisser')) items.push(b('annulerPaiements', null, '↩ ' + T('Annuler le paiement'), 'r'));
  }
  items.push(b('historiqueCmd', null, '🕘 ' + T('Historique')));
  ouvrir(entete(titreCmd(c) + ' · #' + c.num) + '<div class="mb"><div class="grille" style="grid-template-columns:1fr 1fr">' + items.join('') + '</div></div>');
};
Object.assign(A, {
  async transfert(){
    const c = cmdCourante();
    const t = await demanderTexte(T('Vers quelle table ?'), { placeholder:'5', rapides:((S.cfg.salle || {}).tables || []).filter(x=>!cmdDeTable(x.id)).slice(0, 14).map(x=>x.nom) }); if(!t) return;
    const tb = ((S.cfg.salle || {}).tables || []).find(x=>x.nom === t || x.id === t);
    let r = await act('cmd/transferer', { id:c.id, table:tb ? tb.id : t }, T('Commande déplacée'));
    if(!r && cmdDeTable(tb ? tb.id : t) && await confirmer(T('Cette table est occupée. Mettre les deux commandes ensemble ?'))) r = await act('cmd/transferer', { id:c.id, table:tb ? tb.id : t, fusionner:true });
    if(r){ fermerTout(); if(r.id !== c.id) S.cmdId = r.id; rendre(); }
  },
  async regrouperAvec(){
    const c = cmdCourante();
    const t = await demanderTexte(T('Quelles tables ajouter ?'), { placeholder:'6+7' }); if(!t) return;
    const r = await act('cmd/regrouper', { tables:(c.tables || [c.table]).concat(t.split(/[+, ]+/).filter(Boolean)) }, T('Tables regroupées'));
    if(r && r.id){ fermerTout(); S.cmdId = r.id; rendre(); }
  },
  async degrouper(){ if(await act('cmd/degrouper', { id:S.cmdId }, T('Tables séparées'))) fermerTout(); },
  async changerServeur(){
    const l = S.staff.filter(s=>['serveur', 'caissier', 'responsable', 'admin'].includes(s.role));
    ouvrir(entete(T('Serveur de la commande')) + '<div class="mb"><div class="choix">' + l.map(s=>'<div class="ch" data-a="serveurChoisi" data-v="' + s.id + '">' + esc(s.nom) + '</div>').join('') + '</div></div>');
  },
  async serveurChoisi(id){ if(await act('cmd/transferer', { id:S.cmdId, serveur:id }, T('C\'est noté'))) fermerTout(); },
  async typeCmd(){
    ouvrir(entete(T('Type de commande')) + '<div class="mb"><div class="choix">' + Object.entries(S.ref.TYPES).map(([k, v])=>'<div class="ch" data-a="typeChoisi" data-v="' + k + '">' + esc(T(v)) + '</div>').join('') + '</div></div>');
  },
  async typeChoisi(t){
    let table;
    if(t === 'salle'){ table = await demanderTexte(T('Quelle table ?'), { placeholder:'5' }); if(!table) return; }
    if(await act('cmd/maj', { id:S.cmdId, type:t, table }, T('C\'est noté'))) fermerTout();
  },
  async programmer(){
    const h = await demanderTexte(T('Pour quelle heure ?'), { type:'time', placeholder:'20:30' }); if(h == null) return;
    const d = new Date(); const [hh, mm] = h.split(':').map(Number); d.setHours(hh, mm, 0, 0); if(d < Date.now()) d.setDate(d.getDate() + 1);
    if(await act('cmd/maj', { id:S.cmdId, programmee:h ? d.toISOString() : null }, T('Commande programmée'))) fermerTout();
  },
  async remise(){
    const c = cmdCourante();
    const ui = { type:'pct', val:'' };
    const dessin = ()=>entete('− ' + T('Remise'), T('Votre limite') + ' : ' + S.moi.remiseMax + ' % · ' + T('au-delà, un responsable valide')) + '<div class="mb"><div class="cats"><span class="cat ' + (ui.type === 'pct' ? 'on' : '') + '" data-a="remType" data-v="pct">%</span><span class="cat ' + (ui.type === 'montant' ? 'on' : '') + '" data-a="remType" data-v="montant">' + T('DA') + '</span>' +
      (ui.type === 'pct' ? [5, 10, 15, 20, 50].map(p=>'<span class="cat" data-a="remVal" data-v="' + p + '">' + p + ' %</span>').join('') : '') + '</div><input id="rem-val" type="number" style="margin-top:10px" placeholder="' + (ui.type === 'pct' ? '10' : '500') + '" value="' + ui.val + '" autofocus>' +
      '<p class="titre" style="margin-top:12px">' + T('Raison') + '</p><div class="cats">' + ['Client fidèle', 'Erreur cuisine', 'Attente trop longue', 'Plat raté', 'Ami du gérant'].map(r=>'<span class="cat" data-a="remRaison" data-v="' + attr(r) + '">' + T(r) + '</span>').join('') + '</div><input id="rem-motif" style="margin-top:8px" placeholder="' + attr(T('Raison')) + '"></div>' +
      '<div class="mf">' + (c.remise ? '<button class="btn c g" data-a="remRetirer">' + T('Retirer la remise') + '</button>' : '') + '<button class="btn r g f1" data-a="remOk">' + T('Appliquer') + '</button></div>';
    const m = ouvrir(dessin()); m.rem = ui; m.redessiner = ()=>{ ui.val = ($('#rem-val') || {}).value || ''; majModale(dessin(), m); };
  },
  remType(v){ const m = PILE[PILE.length - 1]; m.rem.type = v; m.redessiner(); },
  remVal(v){ $('#rem-val').value = v; },
  remRaison(v){ $('#rem-motif').value = T(v); },
  async remRetirer(){ if(await act('cmd/remise', { id:S.cmdId, retirer:true }, T('Remise retirée'))) fermerTout(); },
  async remOk(){
    const m = PILE[PILE.length - 1];
    const val = num($('#rem-val').value), motif = $('#rem-motif').value;
    if(await act('cmd/remise', { id:S.cmdId, type:m.rem.type, val, motif }, T('Remise appliquée'), { quoi:(m.rem.type === 'pct' ? val + ' %' : moneyTxt(val)) })) fermerTout();
  },
  async codePromo(){ const code = await demanderTexte(T('Code promo'), { placeholder:'NOEL10' }); if(code && await act('cmd/code', { id:S.cmdId, code }, T('Code appliqué'))) fermerTout(); },
  async nature(){
    const c = cmdCourante();
    ouvrir(entete('🎁 ' + T('Toute la commande')) + '<div class="mb"><div class="choix">' + Object.entries(S.ref.NATURES).map(([k, v])=>'<div class="ch ' + (c.nature === k ? 'on' : '') + '" data-a="natureChoisie" data-v="' + k + '">' + esc(T(v)) + '</div>').join('') + '</div><p class="mut" style="margin-top:10px">' + T('La commande passe à 0 DA et est comptée à part dans le rapport (avec la raison et qui a donné l\'accord).') + '</p></div>');
  },
  async natureChoisie(k){
    let motif = '', pour = '';
    if(k !== 'normal'){
      if(k === 'personnel'){ pour = await choisirEmploye(T('Repas de qui ?')); if(!pour) return; }   // lot 6 : employé choisi dans la liste (identifiant)
      motif = await demanderTexte(T('Raison'), { rapides:k === 'personnel' ? ['Repas du service'] : ['Client fidèle', 'Geste commercial', 'Erreur grave', 'Dégustation nouveau plat'] }); if(!motif) return;
    }
    // lot 6 : jusqu'à deux accords (« Offrir » d'un responsable, puis le gérant au-delà de la limite de repas du personnel)
    const corps = { id:S.cmdId, nature:k, motif, pour };
    for(let i = 0; i < 3; i++){
      try{ const r = await api('cmd/maj', corps, { sansAccord:true }); if(r && r.lignes) majCmd(r); toast(T('C\'est noté')); fermerTout(); return; }
      catch(e){
        const m = /^ACCORD:(\w+)$/.exec(e.code || '');
        if(!m){ if(e.message !== 'Annulé') toast(e.message, true); return; }
        const acc = await demanderAccord(m[1], m[1] === 'gerant' ? T('Repas du personnel au-delà de la limite') : '');
        if(!acc) return;
        if(m[1] === 'gerant' && corps.accord) corps.accordGerant = acc; else corps.accord = acc;
      }
    }
  },
  async habitude(){ if(await act('cmd/habitude', { id:S.cmdId }, T('Enregistrée : « comme d\'habitude » la prochaine fois'))) fermerTout(); },
  async annulerCmd(){
    const c = cmdCourante();
    const envoye = c.lignes.some(l=>l.statut === 'envoye');
    let motif = '';
    if(envoye){ motif = await demanderTexte(T('Pourquoi annuler toute la commande ?'), { rapides:['Client parti', 'Erreur de commande', 'Client injoignable', 'Fausse commande'] }); if(!motif) return; }
    else if(!await confirmer(T('Annuler cette commande ?'), T('Annuler la commande'), true)) return;
    const r = await act('cmd/annuler', { id:c.id, motif }, T('Commande annulée'), { quoi:'#' + c.num });
    if(r){ fermerTout(); A.retourSalle(); }
  },
  async annulerPaiements(){
    const c = cmdCourante();
    for(const p of c.paiements.slice().reverse()){ const r = await act('cmd/annuler-paiement', { id:c.id, pid:p.id }, null, { quoi:moneyTxt(p.montant) }); if(!r) return; }
    toast(T('Paiement annulé : la commande est rouverte')); fermerTout();
  },
  async facture(){
    const c = cmdCourante();
    const cl = c.client && c.client.tel ? await api('clients/get', { tel:c.client.tel }).catch(()=>null) : null;
    let ent = cl && cl.entreprise;
    if(!ent){
      const nom = await demanderTexte(T('Raison sociale de l\'entreprise'), { placeholder:'SARL …' }); if(!nom) return;
      const nif = await demanderTexte('NIF', { placeholder:'0000…' }); if(nif == null) return;
      const rc = await demanderTexte('RC', { placeholder:'00/00-…' }); if(rc == null) return;
      ent = { nom, nif, rc };
    }
    const f = await act('cmd/facture', { cmd:c.id, entreprise:ent });
    if(f && f.num){ fermerTout(); imprimerFacture(f); }
  },
  historiqueCmd(){
    const c = cmdCourante();
    ouvrir(entete('🕘 ' + T('Historique') + ' #' + c.num) + '<div class="mb"><table>' + (c.historique || []).slice().reverse().map(h=>'<tr><td class="mut">' + hhmm(h.le) + '</td><td>' + esc(h.par) + '</td><td>' + esc(h.quoi) + '</td></tr>').join('') + '</table></div>');
  },
  async livraisonReglages(){   // lot 6 : changer les frais demande l'accord d'un responsable (affiché sous le champ)
    const c = cmdCourante();
    const zones = S.cfg.zones || [];
    ouvrir(entete('🛵 ' + T('Livraison') + ' #' + c.num) + '<div class="mb">' +
      (zones.length ? '<p class="titre">' + T('Zone') + '</p><div class="cats">' + zones.map(z=>'<span class="cat ' + (c.zone === z.id ? 'on' : '') + '" data-a="zoneCmd" data-v="' + z.id + '">' + esc(z.nom) + ' · ' + nb(z.prix) + '</span>').join('') + '</div>' : '') +
      '<label class="l">' + T('Frais de livraison') + '</label><input id="lv-frais" type="number" value="' + (c.fraisLivraison || 0) + '">' +
      (c.fraisModif ? '<div class="mut">' + T('Tarif') + ' ' + money(c.fraisModif.tarif) + ' · ' + esc(c.fraisModif.motif) + ' · ok ' + esc(c.fraisModif.accord) + '</div>' : '<div class="mut">' + T('Offrir ou changer les frais : accord d\'un responsable et raison obligatoires') + '</div>') +
      '<label class="l">' + T('Le client paiera avec (pour préparer la monnaie)') + '</label><input id="lv-avec" type="number" placeholder="2000" value="' + (c.paieAvec || '') + '">' +
      '<p class="titre" style="margin-top:12px">' + T('Livreur') + '</p><div class="cats">' + (S.livreurs || []).map(l=>'<span class="cat ' + (c.livreurId === l.id ? 'on' : '') + '" data-a="livreurCmd" data-v="' + l.id + '">🛵 ' + esc(l.nom) + '</span>').join('') + '</div></div>' +
      '<div class="mf"><button class="btn n g f1" data-a="livraisonOk">' + T('Enregistrer') + '</button></div>');
  },
  async zoneCmd(z){ if(await act('cmd/maj', { id:S.cmdId, zone:z })){ fermer(); A.livraisonReglages(); } },
  async livraisonOk(){
    const c = cmdCourante(), frais = num($('#lv-frais').value), corps = { id:S.cmdId, paieAvec:num($('#lv-avec').value) };
    // lot 6 : frais offerts ou changés = accord d'un responsable et motif obligatoire (décision E2 §11.1)
    if(frais !== (c.fraisLivraison || 0)){
      const motif = await demanderTexte(T('Pourquoi changer les frais de livraison ?'), { rapides:['Client fidèle', 'Retard de livraison', 'Geste commercial', 'Erreur de zone'] }); if(!motif) return;
      Object.assign(corps, { fraisLivraison:frais, motifFrais:motif });
    }
    if(await act('cmd/maj', corps, T('C\'est noté'), { quoi:corps.fraisLivraison != null ? T('Frais de livraison') + ' ' + moneyTxt(frais) : '' })) fermerTout();
  },
  livreurCmd(id){
    const c = cmdCourante(), frais = c.fraisLivraison || 0, cmdSeule = Math.max(0, (c.total || 0) - frais);
    ouvrir(entete('🛵 ' + T('Le livreur part maintenant avec la commande #{n} ?', { n:c.num })) + '<div class="mb"><p>' + T('Qui paie la commande ?') + '</p>' +
      '<button class="btn c g p" style="width:100%;margin-bottom:8px;text-align:left;display:block;white-space:normal;height:auto;padding:12px" data-a="livreurPart" data-v="' + id + '|caisse"><b>💵 ' + T('Il rend tout à la caisse') + '</b><div class="mut">' + T('Il encaisse le client et rapporte') + ' ' + money(c.total || 0) + '</div></button>' +
      '<button class="btn c g p" style="width:100%;text-align:left;display:block;white-space:normal;height:auto;padding:12px" data-a="livreurPart" data-v="' + id + '|avance"><b>🤝 ' + T('Il paie la commande maintenant') + ' (' + money(cmdSeule) + ')</b><div class="mut">' + T('Il garde ensuite ce que paie le client, livraison comprise') + '</div></button></div>');
  },
  async livreurPart(v){
    const [id, mode] = String(v).split('|'), c = cmdCourante();
    if(await act('cmd/depart', { id:c.id, livreur:id, avance:mode === 'avance' }, T('Bonne route !'))) fermerTout();
  }
});

/* ---------- fiche client de la commande (allergie, note, téléphone) ---------- */
function ficheClientCmd(c){
  const cl = c.client || {};
  ouvrir(entete('👤 ' + T('Client et notes')) + '<div class="mb"><div class="form2"><div><label class="l">' + T('Téléphone') + '</label><input id="fc-tel" type="tel" value="' + attr(cl.tel || '') + '" data-i="fcTel"></div><div><label class="l">' + T('Nom') + '</label><input id="fc-nom" value="' + attr(cl.nom || '') + '"></div></div><div id="fc-sugg" class="cats" style="margin-top:6px"></div>' +
    (c.type === 'livraison' ? '<label class="l">' + T('Adresse') + '</label><input id="fc-adr" value="' + attr(cl.adresse || '') + '">' : '') +
    '<label class="l">⚠ ' + T('Allergie') + '</label><input id="fc-all" placeholder="' + attr(T('crevette, arachide…')) + '" value="' + attr(c.allergie || '') + '">' +
    '<label class="l">' + T('Note pour toute la commande') + '</label><input id="fc-note" value="' + attr(c.note || '') + '"></div>' +
    '<div class="mf"><button class="btn n g f1" data-a="fcOk">' + T('Enregistrer') + '</button></div>');
}
Object.assign(A, {
  async fcTel(v){
    const box = $('#fc-sugg') || $('#tel-sugg'); if(!box) return;
    if(v.replace(/\s/g, '').length < 3){ box.innerHTML = ''; return; }
    try{ const l = await api('clients/chercher', { q:v }); A._sugg = l; box.innerHTML = l.map(c=>'<span class="cat" data-a="fcChoisir" data-v="' + attr(c.tel) + '">' + esc(c.tel) + ' · ' + esc(c.nom || '') + '</span>').join(''); }catch(e){}
  },
  fcChoisir(tel){ const c = (A._sugg || []).find(x=>x.tel === tel); if(!c) return; $('#fc-tel').value = c.tel; $('#fc-nom').value = c.nom || ''; if($('#fc-adr')) $('#fc-adr').value = c.adresse || ''; if(c.allergie && !$('#fc-all').value) $('#fc-all').value = c.allergie; $('#fc-sugg').innerHTML = ''; },
  async fcOk(){
    const tel = $('#fc-tel').value, nom = $('#fc-nom').value;
    const r = await act('cmd/maj', { id:S.cmdId, client:tel || nom ? { tel, nom, adresse:($('#fc-adr') || {}).value || '' } : null, allergie:$('#fc-all').value, note:$('#fc-note').value }, T('C\'est noté'));
    if(r){ if(tel && $('#fc-all').value) api('clients/enregistrer', Object.assign({}, await api('clients/get', { tel }).catch(()=>({})) || {}, { tel, nom, allergie:$('#fc-all').value, plafond:undefined, entreprise:undefined, habitude:undefined })).catch(()=>{}); fermerTout(); }
  }
});

/* ===================== APPEL CLIENT / LIVRAISON (7, 19, 25, 29, 49) ===================== */
function ficheTelephone(){
  const ui = { cl:null, zone:'', type:'livraison' };
  const dessin = ()=>{
    const cl = ui.cl;
    let fiche = '';
    if(cl){
      fiche = '<div class="bloc" style="margin-top:10px"><div class="lig" style="align-items:flex-start"><div><h2 style="margin:0">' + esc(cl.nom || T('Client')) + ' <span class="tag v">' + T('Client connu') + '</span></h2>' +
        '<div class="mut">📍 ' + esc(cl.adresse || '—') + '</div>' + (cl.notes ? '<div style="margin-top:6px"><span class="tag j">📝 ' + esc(cl.notes) + '</span></div>' : '') + (cl.allergie ? '<div><span class="tag r">⚠ ' + esc(cl.allergie) + '</span></div>' : '') + '</div>' +
        '<div style="text-align:end">' + (cl.limite   // lot 2 : fiche limitée (pas de dépenses, points ni dette) : seulement ce qui sert à la commande
          ? (cl.recompense ? '<div class="tag v">⭐ ' + T('Récompense fidélité disponible') + '</div>' : '') + (cl.ardoise && cl.ardoise.autorisee ? '<div class="tag o">📒 ' + T('Ardoise') + ' · ' + T('il lui reste') + ' ' + money(cl.ardoise.reste) + '</div>' : '')
          : (S.cfg.fidelite && S.cfg.fidelite.actif ? '<div style="font-size:18px;font-weight:900">⭐ ' + (cl.points || 0) + ' / ' + S.cfg.fidelite.seuil + '</div>' : '') + '<div class="mut">' + (cl.nb || 0) + ' ' + T('commande(s)') + '</div>' + (cl.credit && cl.credit.solde ? '<div class="tag o">' + T('doit') + ' ' + money(cl.credit.solde) + '</div>' : '')) + '</div></div>' +
        '<div class="flex wrap" style="margin-top:8px">' + (cl.derniere && cl.derniere.length ? '<button class="btn r" data-a="telRefaire" data-v="derniere">↻ ' + T('Refaire la dernière') + '</button><span class="mut f1">' + cl.derniere.map(l=>l.qte + '× ' + esc(l.nom)).join(', ') + '</span>' : cl.derniereDispo ? '<button class="btn r" data-a="telRefaire" data-v="derniere">↻ ' + T('Refaire la dernière') + '</button>' : '') +
        (cl.habitude && cl.habitude.length ? '<button class="btn vi" data-a="telRefaire" data-v="habitude">⭐ ' + T('Comme d\'habitude') + '</button>' : '') + '</div></div>';
    }
    const zones = S.cfg.zones || [];
    return entete('📞 ' + T('Appel client')) + '<div class="mb"><div class="cats" style="margin-bottom:8px"><span class="cat ' + (ui.type === 'livraison' ? 'on' : '') + '" data-a="telType" data-v="livraison">🛵 ' + T('Livraison') + '</span><span class="cat ' + (ui.type === 'emporter' ? 'on' : '') + '" data-a="telType" data-v="emporter">🛍 ' + T('À emporter') + '</span></div>' +
      '<input id="tel-num" type="tel" style="font-size:22px;font-weight:700;letter-spacing:1px" placeholder="📞 05 / 06 / 07…" value="' + attr(ui.tel || '') + '" data-i="telCherche" autofocus><div id="tel-sugg" class="cats" style="margin-top:6px"></div>' + fiche +
      '<div class="form2"><div><label class="l">' + T('Nom') + '</label><input id="tel-nom" value="' + attr(cl ? cl.nom || '' : ui.nom || '') + '"></div>' + (ui.type === 'livraison' ? '<div><label class="l">' + T('Adresse') + '</label><input id="tel-adr" value="' + attr(cl ? cl.adresse || '' : ui.adr || '') + '"></div>' : '<div></div>') + '</div>' +
      (ui.type === 'livraison' && zones.length ? '<p class="titre" style="margin-top:12px">' + T('Zone de livraison') + '</p><div class="cats">' + zones.map(z=>'<span class="cat ' + (ui.zone === z.id ? 'on' : '') + '" data-a="telZone" data-v="' + z.id + '">' + esc(z.nom) + ' · ' + nb(z.prix) + '</span>').join('') + '</div>' : '') + '</div>' +
      '<div class="mf"><button class="btn r g f1" data-a="telCommencer">' + T('Prendre la commande') + ' ›</button></div>';
  };
  const m = ouvrir(dessin(), 'large'); m.tel = ui;
  m.redessiner = ()=>{ ui.tel = ($('#tel-num') || {}).value || ui.tel; ui.nom = ($('#tel-nom') || {}).value; ui.adr = ($('#tel-adr') || {}).value; majModale(dessin(), m); };
}
Object.assign(A, {
  telType(v){ const m = PILE[PILE.length - 1]; m.tel.type = v; m.redessiner(); },
  telZone(v){ const m = PILE[PILE.length - 1]; m.tel.zone = v; m.redessiner(); },
  async telCherche(v){
    const m = PILE[PILE.length - 1]; const box = $('#tel-sugg');
    const t = v.replace(/[\s.\-]/g, '');
    if(t.length >= 9){ try{ const cl = await api('clients/get', { tel:t }); if(cl && cl.tel && (!m.tel.cl || m.tel.cl.tel !== cl.tel)){ m.tel.cl = cl; m.tel.zone = cl.zone || m.tel.zone; m.redessiner(); const i = $('#tel-num'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); return; } }catch(e){} }
    if(t.length < 3){ box.innerHTML = ''; return; }
    try{ const l = await api('clients/chercher', { q:t }); A._sugg = l; box.innerHTML = l.map(c=>'<span class="cat" data-a="telChoisir" data-v="' + attr(c.tel) + '">' + esc(c.tel) + ' · ' + esc(c.nom || '') + '</span>').join(''); }catch(e){}
  },
  async telChoisir(tel){ const m = PILE[PILE.length - 1]; const cl = await api('clients/get', { tel }); m.tel.cl = cl; m.tel.tel = tel; m.tel.zone = cl.zone || m.tel.zone; m.redessiner(); },
  async telCommencer(refaire){
    const m = PILE[PILE.length - 1], u = m.tel;
    const tel = $('#tel-num').value, nom = $('#tel-nom').value, adresse = ($('#tel-adr') || {}).value || '';
    if(u.type === 'livraison' && !tel) return toast(T('Le téléphone est obligatoire pour une livraison'), true);
    if(u.type === 'livraison' && (S.cfg.zones || []).length && !u.zone) return toast(T('Choisissez la zone'), true);
    const c = await act('cmd/creer', { type:u.type, client:tel || nom ? { tel, nom, adresse } : null, zone:u.zone });
    if(!c || !c.id) return;
    if(tel && u.zone) api('clients/enregistrer', Object.assign({}, u.cl || {}, { tel, nom, adresse, zone:u.zone, plafond:undefined, entreprise:undefined, habitude:undefined })).catch(()=>{});
    if(typeof refaire === 'string'){
      const r = await act('cmd/depuis-client', { id:c.id, tel, quoi:refaire });
      if(r && r.manque && r.manque.length) toast(T('Pas ajouté (épuisé ou à choisir)') + ' : ' + r.manque.join(', '), true);
    }
    ouvrirCommande(c.id);
  },
  telRefaire(v){ return A.telCommencer(v); }
});

/* ===================== ENCAISSEMENT (6, 8, 9, 10, 24, 26, 27) ===================== */
A.payer = ()=>{
  const c = cmdCourante(); if(!c) return;
  if(c.lignes.some(l=>l.statut === 'brouillon' && !l.tenir && !l.auto)) return toast(T('Des plats ne sont pas encore envoyés : envoyez-les ou retirez-les'), true);
  const ui = { mode:'especes', recu:'', pourboire:0, montant:'', parPlats:false, lignes:[], langue:S.cfg.ticketLangue || 'fr', ticket:!!S.cfg.ticketAuto, bon:'' };
  const reste = ()=>c.total - (c.paye || 0);
  const aPayer = ()=>ui.parPlats ? Math.min(reste(), c.lignes.filter(l=>ui.lignes.includes(l.id)).reduce((s, l)=>s + (l.offert ? 0 : l.prix * l.qte), 0)) : (ui.montant !== '' ? Math.min(reste(), num(ui.montant)) : reste());
  const dessin = ()=>{
    const c2 = S.cmds[c.id]; Object.assign(c, c2);
    const ap = aPayer();
    const modes = ['especes', 'tpe', 'baridimob'].concat(c.client && c.client.tel ? ['credit'] : []).concat(['bon']);
    const ic = { especes:'💵', tpe:'💳', baridimob:'📱', credit:'📒', bon:'🎁' };
    const arrondis = [...new Set([ap, Math.ceil(ap / 500) * 500, Math.ceil(ap / 1000) * 1000, 2000, 5000].filter(x=>x >= ap))].slice(0, 4);
    const recu = num(ui.recu);
    let h = '<div class="mh lig"><div><h2>' + titreCmd(c) + '</h2>' + (c.paye ? '<span class="mut">' + T('Déjà payé') + ' ' + money(c.paye) + '</span>' : '') + '</div><b style="font-size:26px;color:var(--rouge)">' + money(ap) + '</b></div><div class="mb">';
    h += '<div class="choix" style="grid-template-columns:repeat(' + (estTel() ? 2 : modes.length) + ',1fr)">' + modes.map(m=>'<div class="ch ' + (ui.mode === m ? 'on' : '') + '" style="justify-content:center;padding:14px 8px" data-a="payMode" data-v="' + m + '">' + ic[m] + ' ' + esc(T(S.ref.MODES[m]).replace(' (CIB / Edahabia)', '')) + '</div>').join('') + '</div>';
    if(ui.mode === 'especes'){
      h += '<p class="titre" style="margin-top:14px">' + T('Reçu') + '</p><div class="cats">' + arrondis.map(v=>'<span class="cat ' + (recu === v ? 'on' : '') + '" style="font-size:16px;padding:12px 16px" data-a="payRecu" data-v="' + v + '">' + nb(v) + '</span>').join('') + '<input id="pay-recu" type="number" placeholder="' + attr(T('Autre')) + '" style="width:130px" value="' + (arrondis.includes(recu) ? '' : ui.recu) + '" data-i="payRecuLibre"></div>';
      if(recu >= ap) h += '<div style="margin-top:12px;background:var(--vert-c);color:var(--vert);border-radius:12px;padding:12px 14px;display:flex;justify-content:space-between;align-items:center"><b style="font-size:17px">' + T('À rendre') + '</b><b style="font-size:30px">' + money(recu - ap - ui.pourboire) + '</b></div>';
    }
    if(ui.mode === 'credit'){
      h += '<div class="alerte o">📒 ' + esc(c.client.nom || c.client.tel) + ' · ' + T('le montant sera ajouté à son compte') + '</div>';
    }
    if(ui.mode === 'bon') h += '<label class="l">' + T('Code du bon cadeau') + '</label><input id="pay-bon" value="' + attr(ui.bon) + '" placeholder="ABCD2345">';
    if(ui.parPlats) h += '<p class="titre" style="margin-top:14px">' + T('Ce que paie cette personne') + '</p>' + c.lignes.filter(l=>l.statut !== 'annule' && !l.payee).map(l=>'<label class="ligne-chk"><input type="checkbox" data-c="payLigne" data-v="' + l.id + '" ' + (ui.lignes.includes(l.id) ? 'checked' : '') + '><span class="f1">' + l.qte + '× ' + esc(nomL(l)) + '</span><b>' + money(l.offert ? 0 : l.prix * l.qte) + '</b></label>').join('');
    h += '<div class="cats" style="margin-top:16px">' +
      '<span class="cat ' + (ui.parPlats ? 'on' : '') + '" data-a="payParPlats">👥 ' + T('Payer par plats') + '</span>' +
      '<span class="cat" data-a="payParts">➗ ' + T('Parts égales') + '</span>' +
      '<span class="cat" data-a="payMontant">✎ ' + T('Montant partiel') + '</span>' +
      '<span class="cat" data-a="remise">− ' + T('Remise') + '</span>' +
      '<span class="cat" data-a="nature">🎁 ' + T('Offert / personnel') + '</span>' +
      '<span class="cat" data-a="codePromo">🏷 ' + T('Promo') + '</span>' +
      (S.cfg.fidelite && S.cfg.fidelite.actif && c.client && c.client.tel ? '<span class="cat" data-a="payPoints">⭐ ' + T('Points fidélité') + '</span>' : '') +
      '<span class="cat ' + (ui.pourboire ? 'on' : '') + '" data-a="payPourboire">💁 ' + T('Pourboire') + (ui.pourboire ? ' ' + nb(ui.pourboire) : '') + '</span>' +
      '<span class="cat ' + (ui.ticket ? 'on' : '') + '" data-a="payTicket">🧾 ' + T('Ticket') + ' ' + { fr:'FR', ar:'ع', 'fr+ar':'FR+ع' }[ui.langue] + '</span>' + '</div>';
    if(c.remise) h += '<div class="alerte vi">− ' + esc(c.remise.motif) + ' : ' + money(remiseVal(c)) + '</div>';
    h += '</div><div class="mf"><button class="btn c g" data-a="fermer">✕</button><button class="btn v g f1" data-a="payOk">✓ ' + T('Encaisser') + ' ' + money(ap) + '</button></div>';
    return h;
  };
  const m = ouvrir(dessin(), '', { maj:()=>dessin() }); m.pay = ui; m.payDessin = dessin;
  m.redessiner = ()=>{ ui.bon = ($('#pay-bon') || {}).value || ui.bon; majModale(dessin(), m); };
};
const mPay = ()=>PILE.find(x=>x.pay);
Object.assign(A, {
  payMode(v){ const m = mPay(); m.pay.mode = v; m.redessiner(); },
  payRecu(v){ const m = mPay(); m.pay.recu = v; m.redessiner(); },
  payRecuLibre(v){ const m = mPay(); m.pay.recu = v; clearTimeout(A._pr); A._pr = setTimeout(()=>{ m.redessiner(); const i = $('#pay-recu'); if(i){ i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 500); },
  payParPlats(){ const m = mPay(); m.pay.parPlats = !m.pay.parPlats; m.pay.lignes = []; m.redessiner(); },
  payLigne(v, el){ const m = mPay(); const id = el.dataset.v; const i = m.pay.lignes.indexOf(id); if(v && i < 0) m.pay.lignes.push(id); if(!v && i >= 0) m.pay.lignes.splice(i, 1); m.redessiner(); },
  async payParts(){
    const n = await demanderTexte(T('Combien de personnes ?'), { type:'number', rapides:['2', '3', '4', '5', '6'] }); if(!n) return;
    const m = mPay(); const reste = S.cmds[S.cmdId].total - (S.cmds[S.cmdId].paye || 0);
    m.pay.montant = String(Math.ceil(reste / num(n))); m.pay.parPlats = false; m.redessiner();
    act('cmd/imprimer', { id:S.cmdId, quoi:'parts', n:num(n) }, T('{n} petits tickets imprimés', { n:num(n) }));
  },
  async payMontant(){ const v = await demanderTexte(T('Montant payé maintenant'), { type:'number' }); if(v == null) return; const m = mPay(); m.pay.montant = v; m.pay.parPlats = false; m.redessiner(); },
  async payPourboire(){ const v = await demanderTexte(T('Pourboire (à part, pas dans le chiffre)'), { type:'number', rapides:['0', '100', '200', '500'] }); if(v == null) return; const m = mPay(); m.pay.pourboire = num(v); m.redessiner(); },
  payTicket(){ const m = mPay(); const ordre = ['fr', 'ar', 'fr+ar']; if(!m.pay.ticket){ m.pay.ticket = true; } else { const i = ordre.indexOf(m.pay.langue); if(i === ordre.length - 1){ m.pay.ticket = false; m.pay.langue = 'fr'; } else m.pay.langue = ordre[i + 1]; } m.redessiner(); },
  async payPoints(){ if(await act('cmd/points', { id:S.cmdId }, T('Points utilisés'))){ const m = mPay(); m.redessiner(); } },
  async payOk(){
    const m = mPay(), u = m.pay, c = S.cmds[S.cmdId];
    u.bon = ($('#pay-bon') || {}).value || u.bon;
    const reste = c.total - (c.paye || 0);
    const montant = u.parPlats ? Math.min(reste, c.lignes.filter(l=>u.lignes.includes(l.id)).reduce((s, l)=>s + (l.offert ? 0 : l.prix * l.qte), 0)) : (u.montant !== '' ? Math.min(reste, num(u.montant)) : reste);
    if(u.parPlats && !u.lignes.length) return toast(T('Cochez les plats payés'), true);
    if(u.mode === 'especes' && u.recu && num(u.recu) < montant + u.pourboire) return toast(T('Somme reçue trop petite'), true);
    const r = await act('cmd/payer', { id:c.id, mode:u.mode, montant, recu:u.mode === 'especes' && u.recu ? num(u.recu) : null, pourboire:u.pourboire, lignes:u.parPlats ? u.lignes : null, bon:u.bon, ticket:u.ticket, langue:u.langue });
    if(!r) return;
    son('ok');
    if(r.statut === 'payee'){
      const p = r.paiements[r.paiements.length - 1];
      majEcranClient(r, { rendu:p && p.rendu, points:r.pointsGagnes || 0 });
      fermerTout();
      ouvrir(entete('✓ ' + T('Payée')) + '<div class="mb" style="text-align:center">' + (p && p.rendu ? '<div class="mut">' + T('À rendre') + '</div><div style="font-size:44px;font-weight:900;color:var(--vert)">' + money(p.rendu) + '</div>' : '<div style="font-size:40px">✓</div>') +
        (r.pointsGagnes ? '<div class="tag v" style="font-size:14px">⭐ +' + r.pointsGagnes + ' ' + T('points') + '</div>' : '') + '</div><div class="mf">' + (!u.ticket ? '<button class="btn c g" data-a="imprimerCmd" data-v="ticket">🧾 ' + T('Ticket') + '</button>' : '') + '<button class="btn n g f1" data-a="apresPaiement">OK</button></div>', '', { fin:()=>A.apresPaiement(true) });
    } else { u.montant = ''; u.lignes = []; u.parPlats = false; u.recu = ''; u.pourboire = 0; m.redessiner(); toast(T('Paiement partiel noté')); }
  },
  apresPaiement(deja){ if(deja !== true) fermer(); const c = cmdCourante(); if(c && c.statut === 'payee' && (c.type === 'salle' || c.sortie)) A.retourSalle(); }
});

/* ---------- facture A4 ---------- */
function imprimerFacture(f){
  const r = f.resto || {}, e = f.entreprise || {};
  const lignes = f.lignes.map(l=>'<tr><td>' + jourFr(l.jour) + '</td><td>#' + l.num + '</td><td>' + esc(l.nom) + '</td><td style="text-align:right">' + l.qte + '</td><td style="text-align:right">' + nb(l.pu) + '</td><td style="text-align:right">' + nb(l.total) + '</td></tr>').join('');
  imprimerPage('<div style="font:13px Arial;color:#000;padding:24px"><div style="display:flex;justify-content:space-between"><div><h1 style="margin:0">' + esc(r.nom) + '</h1>' + esc(r.adresse) + '<br>' + esc(r.tel) +
    (r.nif ? '<br>NIF ' + esc(r.nif) : '') + (r.rc ? ' · RC ' + esc(r.rc) : '') + (r.ai ? ' · AI ' + esc(r.ai) : '') + (r.nis ? ' · NIS ' + esc(r.nis) : '') + '</div><div style="text-align:right"><h2 style="margin:0">FACTURE N° ' + esc(f.num) + '</h2>' + jourFr(f.le.slice(0, 10)) + (f.mois ? '<br>Période : ' + esc(f.mois) : '') + '</div></div>' +
    '<div style="border:1px solid #000;padding:10px;margin:18px 0;width:50%;margin-left:auto"><b>' + esc(e.nom || (f.client && f.client.nom) || '') + '</b><br>' + esc(e.adresse || (f.client && f.client.adresse) || '') + (e.nif ? '<br>NIF ' + esc(e.nif) : '') + (e.rc ? '<br>RC ' + esc(e.rc) : '') + (e.ai ? ' · AI ' + esc(e.ai) : '') + (e.nis ? ' · NIS ' + esc(e.nis) : '') + '</div>' +
    '<table style="width:100%;border-collapse:collapse" border="1" cellpadding="5"><tr><th>Date</th><th>N°</th><th>Désignation</th><th>Qté</th><th>P.U. (DA)</th><th>Total (DA)</th></tr>' + lignes + '</table>' +
    '<div style="width:40%;margin-left:auto;margin-top:12px">' + (f.remises ? '<div style="display:flex;justify-content:space-between"><span>Remises</span><span>−' + nb(f.remises) + ' DA</span></div>' : '') + (f.livraison ? '<div style="display:flex;justify-content:space-between"><span>Livraison</span><span>' + nb(f.livraison) + ' DA</span></div>' : '') +
    '<div style="display:flex;justify-content:space-between;font-size:18px;font-weight:bold;border-top:2px solid #000;margin-top:6px;padding-top:6px"><span>TOTAL TTC</span><span>' + nb(f.total) + ' DA</span></div></div>' +
    '<p style="margin-top:40px">Arrêtée la présente facture à la somme de <b>' + nb(f.total) + ' dinars algériens</b>.</p></div>');
}

/* lot 4 : heure prévue avant validation (téléphone, comptoir). Le serveur calcule ; le client accepte ou renonce. */
async function annoncerDelai(c){
  let d;
  try{ d = await api('delai/commande', { id:c.id }); }catch(e){ toast(e.message, true); return null; }
  return new Promise((ok)=>{
    ouvrir(entete('⏱ ' + T('Heure prévue à annoncer au client')) +
      '<div class="mb" style="text-align:center"><div style="font-size:44px;font-weight:900">' + hhmm(d.heure) + '</div>' +
      '<div style="font-size:18px">' + T('dans {m} min', { m:d.minutes }) + (d.trajet ? ' · ' + T('dont {t} min de trajet', { t:d.trajet }) : '') + '</div>' +
      '<p class="mut">' + T('Le client accepte : cette heure est enregistrée comme heure promise et ne changera plus. Il renonce : la commande est gardée « refusée par le client pour délai ».') + '</p></div>' +
      '<div class="mf"><button class="btn c g" data-a="delaiChoix" data-v="refuse">✕ ' + T('Le client renonce') + '</button><button class="btn v g f1" data-a="delaiChoix" data-v="accepte">✓ ' + T('Le client accepte') + '</button></div>',
      '', { fin:(v)=>ok(v || null) });
  });
}
A.delaiChoix = (v)=>fermer(v);
