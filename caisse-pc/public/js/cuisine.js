'use strict';
/* Écrans cuisine (KDS), passe, appels (serveur, client à table, commandes arrivées). */

const posteCuisine = ()=>S.ui.poste || ls.get('poste', '') || S.moi.poste || ((S.cfg.postes || [])[0] || {}).id;
/* Les bons d'un poste : une commande + un envoi = un bon */
function bonsPoste(poste){
  const out = [];
  for(const c of Object.values(S.cmds)){
    if(c.statut === 'annulee') continue;
    const parEnvoi = {};
    for(const l of c.lignes){
      if(l.statut !== 'envoye') continue;
      l.parts.forEach((p, pi)=>{
        if(p.poste !== poste) return;
        const k = l.envoi || 1;
        (parEnvoi[k] || (parEnvoi[k] = { c, envoi:k, items:[], le:l.envoyeLe })).items.push({ l, p, pi });
      });
    }
    for(const b of Object.values(parEnvoi)){
      const restants = b.items.filter(x=>x.p.statut === 'attente' || x.p.statut === 'encours');
      b.fini = !restants.length;
      b.dernierPret = Math.max(0, ...b.items.map(x=>Date.parse(x.p.pretLe) || 0));
      b.cuisinier = (restants[0] || b.items[0]).p.cuisinier || '';
      b.cuisinierNom = (restants[0] || b.items[0]).p.cuisinierNom || '';
      b.refaire = b.items.some(x=>x.p.refaire && (x.p.statut === 'attente' || x.p.statut === 'encours'));
      b.encours = restants.some(x=>x.p.statut === 'encours');
      // lot 4 : heure de lancement calculée par le serveur (départ décalé) ; le bon se range dans cet ordre
      b.lancerA = Math.min(...(restants.length ? restants : b.items).map(x=>Date.parse(x.p.lancerA || x.l.envoyeLe) || Date.parse(b.le)));
      b.rang = rangCanal(c.type);
      b.depart = new Date(Math.max(Date.parse(b.le), b.lancerA || 0)).toISOString();   // le minuteur du poste compte depuis le lancement prévu
      if(!b.fini || Date.now() - b.dernierPret < 90000) out.push(b);
    }
  }
  // lot 4 : d'abord les bons à faire, rangés par heure de lancement, puis priorité du canal, puis heure d'envoi
  return out.sort((a, b)=>(a.fini - b.fini) || (a.lancerA - b.lancerA) || (a.rang - b.rang) || a.le.localeCompare(b.le));
}
/* lot 4 : priorité par canal réglée par le gérant (départ : salle, puis emporter, puis livraison) */
function rangCanal(type){ const p = ((S.cfg.delais || {}).priorite) || ['salle', 'emporter', 'livraison']; const r = p.indexOf(type); return r < 0 ? 9 : r; }
/* lot 4 : couleur du bon selon le canal (salle, emporter, livraison, commande en ligne), en plus de la couleur du minuteur */
function canalBon(c){ return c.source === 'site' ? 'enligne' : c.type; }
/* Départ décalé (42, lot 4) : l'heure de lancement de chaque plat vient du serveur (heure cible − temps du plat) */
function lancerA(x){ const t = Date.parse(x.p.lancerA || ''); return t && t - Date.now() > 60000 ? t : 0; }

VUES.cuisine = {
  ic:'🔥', t:'Cuisine', kds:true, montre:()=>droit('cuisine') && ['cuisine', 'responsable', 'admin'].includes(S.moi.role),
  titreKds(){ return nomPoste(posteCuisine()).toUpperCase(); },
  enTete(){ return VUES.cuisine.ongletsPostes(); },
  ongletsPostes(){
    return '<div class="cats" style="margin-left:10px">' + (S.cfg.postes || []).map(p=>{ const n = bonsPoste(p.id).filter(b=>!b.fini).length; return '<span class="cat ' + (p.id === posteCuisine() ? 'on' : '') + '" data-a="posteKds" data-v="' + p.id + '">' + esc(nomPoste(p.id)) + (n ? ' ' + n : '') + '</span>'; }).join('') + '</div>';
  },
  rendre(){
    const poste = posteCuisine();
    presenceKds(poste);
    const tous = bonsPoste(poste);
    const presents = S.ui.presents || [];
    const filtre = S.ui.filtre || (presents.length > 1 ? 'miens' : 'tous');
    const bons = filtre === 'miens' && presents.length > 1 ? tous.filter(b=>!b.cuisinier || b.cuisinier === S.moi.id || b.fini) : tous;
    const P = (S.cfg.postes || []).find(p=>p.id === poste) || { delai:15 };
    const pause = (S.cfg.pauses || {})[poste];
    const barre = '<div class="lig wrap" style="color:#fff">' + '' +
      '<div class="flex">' + (presents.length > 1 ? '<span class="cat ' + (filtre === 'miens' ? 'on' : '') + '" data-a="filtreKds" data-v="miens">👨‍🍳 ' + T('Mes bons') + '</span><span class="cat ' + (filtre === 'tous' ? 'on' : '') + '" data-a="filtreKds" data-v="tous">' + T('Tout le poste') + ' (' + presents.map(p=>esc(p.nom)).join(', ') + ')</span>' : '') +
      '<span class="cat ' + (ls.get('voix', true) ? 'on' : '') + '" data-a="voixKds">🗣 ' + T('Voix') + '</span>' +
      '<span class="cat ' + (ls.get('grandKds', false) ? 'on' : '') + '" data-a="grandKds">A+</span>' +
      '<span class="cat ' + (pause ? 'on' : '') + '" data-a="pauseKds">⏸ ' + (pause ? T('Saturé') + ' +' + pause.minutes + ' min' : T('Saturé ?')) + '</span>' +
      '<span class="cat" data-a="epuisesKds">🚫 ' + T('Épuisés') + '</span></div></div>';
    const html = bons.map(b=>{
      const c = b.c, age = minDepuis(b.depart);
      const cls = (b.fini ? 'ok' : b.refaire ? 'ref' : age > P.delai || c.retard ? 'ret' : b.encours ? 'encours' : age > P.delai * 0.6 ? 'mid' : 'ok') + ' canal-' + canalBon(c) + (!b.fini && c.retard ? ' clig' : '');
      const titre = c.type === 'salle' ? T('Table') + ' ' + esc(c.table) : (c.type === 'livraison' ? '🛵 ' : '🛍 ') + '#' + c.num;
      const items = b.items.map(x=>{
        const fait = x.p.statut === 'pret' || x.p.statut === 'servi';
        const ld = !fait && x.p.statut === 'attente' ? lancerA(x) : 0;
        const opts = (x.l.opts || []).map(o=>'+ ' + esc(LANGUE === 'ar' && o.n_ar ? o.n_ar : o.n)).join(' · ');
        return '<div class="it ' + (fait ? 'fait' : '') + '" data-a="partKds" data-v="' + c.id + '|' + x.l.id + '|' + x.pi + '"><span class="q">' + x.l.qte + '×</span><span class="f1">' + esc(LANGUE === 'ar' && x.l.nom_ar && x.p.n === x.l.nom ? x.l.nom_ar : x.p.n) +
          (x.p.refaire ? ' <span class="tag vi">🔁 ' + T('à refaire') + '</span>' : '') + (ld ? '<span class="lance">⏳ ' + T('lancer à') + ' ' + hhmm(new Date(ld).toISOString()) + '</span>' : '') + '</span></div>' +
          (opts ? '<div class="nt">' + opts + '</div>' : '') + (x.l.note ? '<div class="nt">✎ ' + esc(x.l.note) + '</div>' : '') +
          (x.p.refaire && x.p.refaits ? '<div class="nt" style="color:#c4b5fd">' + esc(x.p.refaits[x.p.refaits.length - 1].motif) + '</div>' : '');
      }).join('');
      const canal = { salle:'🍽 ' + T('Sur place'), emporter:'🛍 ' + T('À emporter'), livraison:'🛵 ' + T('Livraison'), enligne:'🌐 ' + T('En ligne') }[canalBon(c)] || '';
      return '<div class="bon ' + cls + '"><div class="canal">' + canal + (c.retard && !b.fini ? ' · ⏰ ' + T('EN RETARD') : '') + '</div><div class="bh"><span>' + titre + (b.envoi > 1 ? ' · ' + T('suite') + ' ' + b.envoi : '') + '<small>' + esc(c.serveur || T((S.ref.SOURCES || {})[c.source] || '')) + (c.couverts ? ' · ' + c.couverts + ' ' + T('pers') : '') + '</small></span><span class="num" data-chrono="' + b.le + '">⏱ ' + mmss(b.le) + '</span></div>' +
        '<div class="bb">' + (c.allergie ? '<div class="al">⚠ ' + T('ALLERGIE') + ' : ' + esc(c.allergie) + '</div>' : '') + items + (c.suite ? '<div class="nt" style="color:#a5b4fc">⏸ ' + T('Suite à venir') + ' : ' + esc(c.suite) + '</div>' : '') + (c.note ? '<div class="nt">🗒 ' + esc(c.note) + '</div>' : '') + '</div>' +
        (presents.length > 1 || b.cuisinierNom ? '<div class="qui"><span>👨‍🍳 ' + esc(b.cuisinierNom || T('personne')) + '</span>' + (!b.fini && presents.length > 1 ? '<button class="btn sm" style="background:#2E2E35;color:#fff" data-a="passerBon" data-v="' + c.id + '|' + b.envoi + '">⇄ ' + T('Passer') + '</button>' : '') + '</div>' : '') +
        '<div class="bf">' + (b.fini ? '<button class="btn" style="background:#2E2E35;color:#fff" data-a="bonRetour" data-v="' + c.id + '|' + b.envoi + '">↩ ' + T('Pas prêt') + '</button>'
          : (b.encours ? '' : '<button class="btn b" data-a="bonEncours" data-v="' + c.id + '|' + b.envoi + '">▶ ' + T('En cours') + '</button>') + '<button class="btn v" data-a="bonPret" data-v="' + c.id + '|' + b.envoi + '">✓ ' + T('Prêt') + '</button>') + '</div></div>';
    }).join('');
    return '<div class="col" style="flex:1;min-width:0">' + barre + bandeauxKds(poste) + '<div class="bons" data-scroll="kds">' + (html || '<div class="vide" style="grid-column:1/-1">✓ ' + T('Rien en attente') + '</div>') + '</div></div>';
  },
  apres(){ document.body.classList.toggle('grand', !!ls.get('grandKds', false)); },
  chaqueSeconde(){
    $$('[data-chrono]').forEach(el=>{ el.textContent = '⏱ ' + mmss(el.dataset.chrono); });
    // alerte de retard : un son quand un bon passe au rouge
    const P = (S.cfg.postes || []).find(p=>p.id === posteCuisine()) || { delai:15 };
    for(const b of bonsPoste(posteCuisine())){
      if(b.fini) continue;
      const k = b.c.id + '|' + b.envoi;
      if((minDepuis(b.depart) > P.delai || b.c.retard) && !RETARDS.has(k)){ RETARDS.add(k); if(S.cfg.alerteRetard !== false){ son('retard'); rendreBientot(); } }
    }
  }
};
const RETARDS = new Set();
/* lot 5 : annulation ou modification après envoi — bandeau rouge sur le poste jusqu'au « vu » du cuisinier */
const titreAlerte = (a)=>a.canal === 'salle' ? T('Table') + ' ' + esc(a.table) : '#' + a.num;
function bandeauxKds(poste){
  const l = (S.alertesCuisine || []).filter(a=>a.postes.includes(poste) && !(a.vus || {})[poste]);
  return l.map(a=>'<div class="clig" style="background:#DC2626;color:#fff;border-radius:10px;padding:12px 16px;margin:6px 0;display:flex;align-items:center;gap:12px;font-size:22px;font-weight:800">' +
    '<span style="flex:1">⛔ ' + titreAlerte(a) + ' — ' + esc(a.texte) + '<small style="display:block;font-size:14px;font-weight:600;opacity:.9">' + hhmm(a.le) + ' · ' + esc(a.par) + '</small></span>' +
    '<button class="btn" style="background:#fff;color:#DC2626;font-size:20px;font-weight:800;padding:10px 22px" data-a="vuAlerteKds" data-v="' + a.id + '">👁 ' + T('Vu') + '</button></div>').join('');
}
let presenceT = 0;
function presenceKds(poste){
  if(Date.now() - presenceT < 25000 && S.ui.presencePoste === poste) return;
  presenceT = Date.now(); S.ui.presencePoste = poste;
  api('cuisine/presence', { poste }).then(r=>{ const avant = JSON.stringify(S.ui.presents || []); S.ui.presents = r.presents.filter(p=>p.poste === poste); if(JSON.stringify(S.ui.presents) !== avant) rendreBientot(); }).catch(()=>{});
}
setInterval(()=>{ if(S.moi && S.vue === 'cuisine'){ presenceT = 0; presenceKds(posteCuisine()); } }, 30000);

Object.assign(A, {
  async vuAlerteKds(id){ const r = await act('cuisine/vu', { id, poste:posteCuisine() }); if(r && Array.isArray(r)){ S.alertesCuisine = r; rendre(); } },
  posteKds(p){ S.ui.poste = p; ls.set('poste', p); presenceT = 0; rendre(); },
  filtreKds(v){ S.ui.filtre = v; rendre(); },
  voixKds(){ ls.set('voix', !ls.get('voix', true)); if(ls.get('voix', true)) parler(T('Voix activée')); rendre(); },
  grandKds(){ ls.set('grandKds', !ls.get('grandKds', false)); rendre(); },
  async partKds(v){
    const [id, lid, pi] = v.split('|'); const c = S.cmds[id]; const l = c.lignes.find(x=>x.id === lid); const p = l.parts[Number(pi)];
    await act('cuisine/statut', { id, lid, pi:Number(pi), statut:p.statut === 'pret' ? 'attente' : 'pret' });
  },
  async bonPret(v){ const [id, envoi] = v.split('|'); if(await act('cuisine/statut', { id, envoi:Number(envoi), poste:posteCuisine(), statut:'pret' })) son('ok'); },
  async bonEncours(v){ const [id, envoi] = v.split('|'); await act('cuisine/statut', { id, envoi:Number(envoi), poste:posteCuisine(), statut:'encours' }); },
  async bonRetour(v){ const [id, envoi] = v.split('|'); await act('cuisine/statut', { id, envoi:Number(envoi), poste:posteCuisine(), statut:'attente' }); },
  passerBon(v){
    const [id, envoi] = v.split('|');
    const pres = S.ui.presents || [];
    ouvrir(entete('⇄ ' + T('Passer le bon à')) + '<div class="mb"><div class="choix">' + pres.map(p=>'<div class="ch" data-a="passerA" data-v="' + id + '|' + envoi + '|' + p.id + '">👨‍🍳 ' + esc(p.nom) + ' <span>' + p.charge + ' ' + T('plats') + '</span></div>').join('') + '<div class="ch" data-a="passerA" data-v="' + id + '|' + envoi + '|">' + T('Tout le poste') + '</div></div></div>');
  },
  async passerA(v){ const [id, envoi, qui] = v.split('|'); if(await act('cuisine/reaffecter', { id, envoi:Number(envoi), poste:posteCuisine(), cuisinier:qui }, T('Bon passé'))) fermer(); },
  async pauseKds(){
    const p = (S.cfg.pauses || {})[posteCuisine()];
    if(p){ await act('cuisine/pause', { poste:posteCuisine(), minutes:0 }, T('Poste de nouveau normal')); return; }
    const m = await demanderTexte(T('Poste saturé : rallonger le délai de combien ?'), { type:'number', rapides:['10', '15', '20', '30'], ok:T('Prévenir la salle') });
    if(m) await act('cuisine/pause', { poste:posteCuisine(), minutes:num(m) }, T('La salle et les clients sont prévenus'));
  },
  epuisesKds(){ fenetreEpuises(posteCuisine()); }
});
/* Plats épuisés (12) et portions restantes (52) */
function fenetreEpuises(poste){
  const arts = S.carte.arts.filter(a=>!a.supprime && a.actif !== false && (!poste || posteArt(a) === poste || (a.formule || []).some(g=>g.choix.some(ch=>ch.poste === poste))));
  const dessin = ()=>entete('🚫 ' + T('Plats épuisés') + (poste ? ' · ' + esc(nomPoste(poste)) : ''), T('Touchez pour épuiser / remettre. « Reste » : le plat s\'épuise tout seul à zéro.')) +
    '<div class="mb"><input placeholder="🔍 ' + attr(T('Rechercher')) + '" data-i="filtreEpuises" id="ep-rech"><div id="ep-liste">' + arts.map(a=>{ const x = artDe(a.id) || a; return '<div class="carte-ligne" data-nom="' + attr((x.nom + ' ' + (x.nom_ar || '')).toLowerCase()) + '"><span class="f1"><b>' + esc(nomL(x)) + '</b></span>' +
      '<input type="number" min="0" style="width:90px" placeholder="' + attr(T('Reste')) + '" value="' + (x.stock == null ? '' : x.stock) + '" data-c="stockArt" data-v="' + x.id + '">' +
      '<button class="btn ' + (x.epuise ? 'r' : 'c') + ' sm" data-a="basculeEpuise" data-v="' + x.id + '">' + (x.epuise ? T('Épuisé') : T('Disponible')) + '</button></div>'; }).join('') + '</div></div>';
  const m = ouvrir(dessin(), 'large'); m.maj = null; m.redessiner = ()=>majModale(dessin(), m);
}
Object.assign(A, {
  filtreEpuises(v){ v = v.toLowerCase(); $$('#ep-liste .carte-ligne').forEach(el=>{ el.style.display = el.dataset.nom.includes(v) ? '' : 'none'; }); },
  async basculeEpuise(id){ const a = artDe(id); if(await act('carte/epuise', { id, val:!a.epuise })){ setTimeout(()=>{ const m = PILE[PILE.length - 1]; const r = ($('#ep-rech') || {}).value; m.redessiner(); if(r){ $('#ep-rech').value = r; A.filtreEpuises(r); } }, 150); } },
  async stockArt(v, el){ await act('carte/stock', { id:el.dataset.v, stock:v === '' ? null : num(v) }, T('C\'est noté')); }
});

/* ===================== PASSE (17, 66) — lot 5 : le passeur coche chaque plat à son arrivée au passe ===================== */
const aSortir = (c)=>c.lignes.filter(l=>l.statut === 'envoye').flatMap(l=>l.parts.map((p, pi)=>({ l, p, pi }))).filter(x=>x.p.statut !== 'servi');
const toutCoche = (c)=>{ const l = aSortir(c); return l.length > 0 && l.every(x=>x.p.coche); };
VUES.passe = {
  ic:'🔔', t:'Prêts', montre:()=>droit('passeur') || droit('commande') || (droit('cuisine') && S.moi.role !== 'cuisine'),
  badge:()=>Object.values(S.cmds).filter(c=>etatCuisineCmd(c) === 'pret' && !c.sortie && (S.moi.role !== 'serveur' || c.serveurId === S.moi.id)).length,
  rendre(){
    let l = Object.values(S.cmds).filter(c=>c.statut !== 'annulee' && !c.sortie && c.lignes.some(x=>x.statut === 'envoye'));
    if(S.moi.role === 'serveur') l.sort((a, b)=>(b.serveurId === S.moi.id) - (a.serveurId === S.moi.id));
    l.sort((a, b)=>(!!b.retard - !!a.retard) || toutCoche(b) - toutCoche(a) || (etatCuisineCmd(b) === 'pret') - (etatCuisineCmd(a) === 'pret') || a.creeLe.localeCompare(b.creeLe));
    const nbRetard = l.filter(c=>c.retard).length;
    const passeur = droit('passeur') || droit('cuisine') || droit('commande');   // sans le droit « Passeur », le serveur demande le PIN du remplaçant
    const cartes = l.map(c=>{
      const pret = etatCuisineCmd(c) === 'pret', coche = toutCoche(c);
      const retard = !!c.retard;   // lot 4 : heure promise dépassée
      const items = aSortir(c);
      const lignes = items.map(x=>{
        const etat = x.p.coche ? '<span class="tag v">☑ ' + esc(x.p.coche.par) + ' ' + hhmm(x.p.coche.le) + '</span>' : x.p.statut === 'pret' ? '<span class="tag b">' + T('prêt, à cocher') + '</span>' : '<span class="tag o">⏳ ' + esc(nomPoste(x.p.poste)) + '</span>';
        return '<div class="lig" style="padding:6px 0;border-bottom:1px solid var(--bord);cursor:' + (passeur ? 'pointer' : 'default') + (x.p.coche ? ';opacity:.6' : '') + '"' + (passeur ? ' data-a="cocherPart" data-v="' + c.id + '|' + x.l.id + '|' + x.pi + '"' : '') + '>' +
          '<span style="font-size:17px">' + (x.p.coche ? '☑' : '☐') + ' <b>' + x.l.qte + '×</b> ' + esc(LANGUE === 'ar' && x.l.nom_ar && x.p.n === x.l.nom ? x.l.nom_ar : x.p.n) + (x.p.pretPasseur ? ' <small class="mut">(' + T('prêt posé par le passeur') + ')</small>' : '') + '</span>' + etat + '</div>';
      }).join('');
      const reste = items.filter(x=>!x.p.coche).length;
      const peut = droit('passeur') || droit('cuisine') || c.serveurId === S.moi.id || droit('encaisser');
      const boutons = coche && peut ? '<div class="flex">' + ((droit('passeur') || droit('cuisine')) && c.type === 'salle' ? '<button class="btn b f1" data-a="appelerServeur" data-v="' + c.id + '">📣 ' + esc(c.serveur || T('Serveur')) + '</button>' : '') +
          (c.type === 'livraison' && droit('livraison') ? '<button class="btn n f1" data-a="ouvrirCmd" data-v="' + c.id + '">🛵 ' + T('Livreur') + '</button>' : '<button class="btn v f1" data-a="servi" data-v="' + c.id + '">✓ ' + (c.type === 'salle' ? T('Servi') : T('Remis')) + '</button>') + '</div>'
        : passeur ? '<div class="flex"><button class="btn c f1" data-a="toutCocher" data-v="' + c.id + '">☑ ' + T('Tout cocher') + ' (' + reste + ')</button></div><div class="mut" style="margin-top:4px">' + T('« Servi / Remis » quand tous les plats sont cochés au passe') + '</div>' : '';
      return '<div class="bloc' + (retard ? ' clig' : '') + '" style="border:2px solid ' + (retard ? 'var(--rouge, #DC2626)' : coche ? 'var(--vert)' : pret ? '#2563EB' : 'var(--bord)') + '"><div class="lig"><b style="font-size:20px;cursor:pointer" data-a="ouvrirCmd" data-v="' + c.id + '">' + titreCmd(c) + '</b><span class="tag ' + (retard ? 'r' : coche ? 'v' : pret ? 'b' : 'o') + '">' + (retard ? '⏰ ' + T('en retard') : coche ? T('tout coché') : pret ? T('tout prêt') : T('en cuisine')) + '</span></div>' +
        '<div class="mut">' + esc(c.serveur || '') + (c.promis ? ' · ' + T('promise à') + ' ' + hhmm(c.promis.heure) : '') + (c.appel ? ' · 📣 ' + T('appelé') + ' ' + hhmm(c.appel.le) : '') + '</div>' +
        (c.allergie ? '<div class="tag r" style="margin-top:6px">⚠ ' + esc(c.allergie) + '</div>' : '') + '<div style="margin:8px 0">' + lignes + '</div>' + boutons + '</div>';
    }).join('');
    const alertes = (S.alertesCuisine || []).map(a=>'<div class="alerte r" style="font-size:16px;font-weight:700">⛔ ' + titreAlerte(a) + ' — ' + esc(a.texte) + ' <small>(' + hhmm(a.le) + ' · ' + T('pas encore vu par') + ' ' + a.postes.filter(p=>!(a.vus || {})[p]).map(p=>esc(nomPoste(p))).join(', ') + ')</small></div>').join('');
    return '<div class="col scroll" style="flex:1" data-scroll="passe">' + alertes + (nbRetard ? '<div class="alerte r clig" style="font-size:17px;font-weight:800">⏰ ' + T('{n} commande(s) en retard sur l\'heure promise', { n:nbRetard }) + '</div>' : '') + '<div class="lig"><h2 style="margin:0">🔔 ' + T('Prêts') + '</h2><button class="btn c masque-tel" data-a="ouvrirTV">📺 ' + T('Écran TV') + '</button></div>' +
      '<div class="grille" style="grid-template-columns:repeat(' + (estTel() ? 1 : 3) + ',1fr)">' + (cartes || '<div class="vide" style="grid-column:1/-1">' + T('Rien à servir pour le moment') + '</div>') + '</div></div>';
  },
  chaqueMinute(){ rendreBientot(); }
};
Object.assign(A, {
  async appelerServeur(id){ await act('cuisine/appel', { id }, T('Serveur prévenu')); },
  async cocherPart(v){
    const [id, lid, pi] = v.split('|'); const c = S.cmds[id]; const l = c && c.lignes.find(x=>x.id === lid); const p = l && l.parts[Number(pi)];
    if(!p) return;
    await act('passe/cocher', { id, lid, pi:Number(pi), annuler:!!p.coche }, null, { quoi:titreCmd(c) });
  },
  async toutCocher(id){ const c = S.cmds[id]; if(await act('passe/cocher', { id }, null, { quoi:titreCmd(c) })) son('ok'); },
  async servi(id){ const c = S.cmds[id]; if(c.statut === 'ouverte' || c.statut === 'payee'){ await act('cuisine/sortie', { id }, c.type === 'salle' ? T('Servi') : T('Remis au client'), { quoi:titreCmd(c) }); } }
});

/* ===================== PRÊT TOUT DE SUITE (lot 5) =====================
   Plats annulés alors qu'ils étaient en préparation ou prêts : à vendre (remise validée par un responsable) ou en repas du personnel ;
   ce qui reste invendu à la clôture devient une perte « commande annulée ». */
VUES.prets = {
  ic:'⚡', t:'Prêt tout de suite', tc:'Prêts vite', montre:()=>droit('commande'),
  badge:()=>(S.pretsDeSuite || []).length,
  rendre(){
    const l = S.pretsDeSuite || [];
    const cartes = l.map(p=>'<div class="bloc" style="border:2px solid #F59E0B"><div class="lig"><b style="font-size:19px">' + p.qte + '× ' + esc(LANGUE === 'ar' && p.nom_ar ? p.nom_ar : p.nom) + '</b><span class="tag o">' + money(p.prix * p.qte) + '</span></div>' +
      '<div class="mut">' + T('Annulé') + ' ' + hhmm(p.annuleLe) + ' · ' + (p.de.table ? T('Table') + ' ' + esc(p.de.table) : '#' + p.de.num) + (p.motif ? ' · ' + esc(p.motif) : '') + ' · ' + (p.parts.every(x=>x.pret) ? T('prêt') : T('en préparation')) + '</div>' +
      '<div class="flex" style="margin-top:8px"><button class="btn v f1" data-a="pdsVendre" data-v="' + p.id + '">🛒 ' + T('Vendre') + '</button><button class="btn c f1" data-a="pdsRepas" data-v="' + p.id + '">🍱 ' + T('Repas du personnel') + '</button></div></div>').join('');
    return '<div class="col scroll" style="flex:1" data-scroll="prets"><h2 style="margin:0">⚡ ' + T('Prêt tout de suite') + '</h2>' +
      '<p class="mut">' + T('Plats annulés alors qu\'ils étaient en préparation ou prêts. Proposez-les au client suivant ; ce qui reste invendu à la clôture est compté en perte « commande annulée ».') + '</p>' +
      '<div class="grille" style="grid-template-columns:repeat(' + (estTel() ? 1 : 3) + ',1fr)">' + (cartes || '<div class="vide" style="grid-column:1/-1">' + T('Aucun plat en attente') + '</div>') + '</div></div>';
  }
};
Object.assign(A, {
  pdsVendre(pid){
    const p = (S.pretsDeSuite || []).find(x=>x.id === pid); if(!p) return;
    const ui = { cmd:(S.ui.cmd && S.cmds[S.ui.cmd] && S.ui.cmd !== p.de.cmd) ? S.ui.cmd : '', remise:0 };
    const cmds = Object.values(S.cmds).filter(c=>c.statut === 'ouverte' && c.id !== p.de.cmd).sort((a, b)=>b.creeLe.localeCompare(a.creeLe));
    const dessin = ()=>entete('🛒 ' + T('Vendre') + ' : ' + p.qte + '× ' + esc(p.nom), T('Le plat s\'ajoute à la commande, déjà prêt ; le passeur le coche puis le sert.')) + '<div class="mb">' +
      '<p class="titre">' + T('Commande') + '</p><div class="choix">' + (cmds.length ? cmds.map(c=>'<div class="ch' + (ui.cmd === c.id ? ' on' : '') + '" data-a="pdsCmd" data-v="' + c.id + '">' + titreCmd(c) + ' <span>' + money(c.total || 0) + '</span></div>').join('') : '<div class="mut">' + T('Aucune commande ouverte : créez-la d\'abord (comptoir ou table)') + '</div>') + '</div>' +
      '<p class="titre">' + T('Remise sur ce plat (validée par un responsable)') + '</p><div class="cats">' + [0, 20, 30, 50, 100].map(r=>'<span class="cat' + (ui.remise === r ? ' on' : '') + '" data-a="pdsRemise" data-v="' + r + '">' + (r ? '−' + r + ' %' : T('Prix normal')) + '</span>').join('') + '</div>' +
      '<div class="lig" style="margin-top:10px;font-size:18px"><span>' + T('Prix') + '</span><b>' + money(Math.round(p.prix * (100 - ui.remise) / 100) * p.qte) + '</b></div>' +
      '<button class="btn v" style="width:100%;margin-top:12px" data-a="pdsVendreOk">' + T('Ajouter à la commande') + '</button></div>';
    const m = ouvrir(dessin(), ''); m.ui = ui; m.pid = pid; m.redessiner = ()=>majModale(dessin(), m);
  },
  pdsCmd(v){ const m = PILE[PILE.length - 1]; m.ui.cmd = v; m.redessiner(); },
  pdsRemise(v){ const m = PILE[PILE.length - 1]; m.ui.remise = Number(v); m.redessiner(); },
  async pdsVendreOk(){
    const m = PILE[PILE.length - 1];
    if(!m.ui.cmd) return toast(T('Choisissez la commande'), true);
    const r = await act('prets-de-suite/vendre', { pid:m.pid, id:m.ui.cmd, remise:m.ui.remise }, T('Ajouté à la commande'));
    if(r) fermer();
  },
  pdsRepas(pid){
    const p = (S.pretsDeSuite || []).find(x=>x.id === pid); if(!p) return;
    ouvrir(entete('🍱 ' + T('Repas du personnel') + ' : ' + p.qte + '× ' + esc(p.nom), T('Dans la limite des repas du personnel par jour ; au-delà, accord du gérant.')) + '<div class="mb"><div class="choix">' +
      (S.staff || []).filter(st=>st.actif !== false).map(st=>'<div class="ch" data-a="pdsRepasOk" data-v="' + pid + '|' + st.id + '">' + esc(st.nom) + ' <span>' + roleNom(st.role) + '</span></div>').join('') + '</div></div>');
  },
  async pdsRepasOk(v){ const [pid, staff] = v.split('|'); const r = await act('prets-de-suite/repas', { pid, staff }, T('C\'est noté')); if(r){ if(Array.isArray(r)) S.pretsDeSuite = r; fermer(); rendre(); } }
});

/* ===================== APPELS ===================== */
function carteAppel(html, cls, id){
  let box = $('#appels'); if(!box){ box = document.createElement('div'); box.id = 'appels'; box.className = 'appel'; document.body.appendChild(box); }
  const el = document.createElement('div');
  el.className = 'bloc ' + (cls || '');
  el.innerHTML = html;
  el.onclick = ()=>{ el.remove(); if(id && S.cmds[id]) ouvrirCommande(id); };
  box.prepend(el);
  setTimeout(()=>el.remove(), 60000);
  while(box.children.length > 4) box.lastChild.remove();
}
window.recevoirAppel = (d)=>{
  const pourMoi = d.serveurId === S.moi.id || (!d.serveurId && droit('commande')) || (d.type !== 'salle' && droit('encaisser'));
  if(!pourMoi || S.vue === 'cuisine') return;
  const t = d.type === 'salle' ? T('Table') + ' ' + d.table : '#' + d.num + (d.client ? ' ' + d.client : '');
  carteAppel('<b>📣 ' + esc(t) + ' ' + T('prête') + '</b><div style="font-size:13px">' + T('à servir') + ' · ' + hhmm(new Date().toISOString()) + '</div>', '', d.id);
  son('appel'); vibrer(); parler(t + ' ' + T('prête'));
  rendreBientot();
};
window.recevoirAppelClient = (d)=>{
  if(!droit('commande') || S.vue === 'cuisine') return;
  if(d.serveurId && d.serveurId !== S.moi.id && S.moi.role === 'serveur') return;
  const t = T('Table') + ' ' + d.table + ' : ' + (d.raison === 'addition' ? T('demande l\'addition') : T('appelle le serveur'));
  const c = cmdDeTable(d.table);
  carteAppel('<b>🙋 ' + esc(t) + '</b>', 'o', c && c.id);
  son('appel'); vibrer(); parler(t);
};
window.recevoirArrivee = (d)=>{
  if(S.vue === 'cuisine') return;
  if(!(droit('encaisser') || (d.serveurId && d.serveurId === S.moi.id) || (!d.serveurId && S.moi.role === 'serveur' && d.table))) return;
  const t = d.resa ? T('Réservation du site') + ' : ' + d.nom : (d.table ? T('Table') + ' ' + d.table : '#' + d.num) + ' : ' + T('nouvelle commande du client') + (d.source === 'site' ? ' (' + T('site') + ')' : '');
  carteAppel('<b>📥 ' + esc(t) + '</b><div style="font-size:13px">' + (d.resa ? '' : T('à valider')) + '</div>', '', d.id);
  son('appel'); vibrer();
};
/* Nouveau bon sur l'écran cuisine : son + voix */
window.surMajCmd = (c, avant, duDirect)=>{
  if(!duDirect || S.vue !== 'cuisine') return;
  const poste = posteCuisine();
  const nouv = c.lignes.filter(l=>l.statut === 'envoye' && l.parts.some(p=>p.poste === poste && p.statut === 'attente' && (!p.cuisinier || p.cuisinier === S.moi.id || S.ui.filtre === 'tous')) &&
    !(avant && avant.lignes.some(x=>x.id === l.id && x.statut === 'envoye' && JSON.stringify(x.parts.map(p=>p.statut)) === JSON.stringify(l.parts.map(p=>p.statut)))));
  if(!nouv.length) return;
  son('bon');
  const t = (c.type === 'salle' ? T('Table') + ' ' + c.table : (c.type === 'livraison' ? T('Livraison') : T('Emporter')) + ' ' + c.num) + ' : ' + nouv.map(l=>l.qte + ' ' + (LANGUE === 'ar' && l.nom_ar ? l.nom_ar : l.nom)).join(', ');
  parler(t);
};

/* ===================== BONS EN CUISINE (caisse, serveur) =====================
   Liste en lecture seule des bons en attente / en préparation, tous postes, avec le détail d'un bon au toucher. */
function tousLesBons(){
  const out = [];
  for(const p of (S.cfg.postes || [])) for(const b of bonsPoste(p.id)) if(!b.fini){ b.poste = p.id; b.etat = b.encours ? 'encours' : 'attente'; out.push(b); }
  return out.sort((a, b)=>a.le.localeCompare(b.le));
}
const titreBon = (c)=>c.type === 'salle' ? T('Table') + ' ' + esc(c.table) : (c.type === 'livraison' ? '🛵 ' : '🛍 ') + '#' + c.num + (c.client && c.client.nom ? ' ' + esc(c.client.nom) : '');
const nomItem = (x)=>esc(LANGUE === 'ar' && x.l.nom_ar && x.p.n === x.l.nom ? x.l.nom_ar : x.p.n);
VUES.bons = {
  ic:'🧾', t:'Bons en cuisine', tc:'Bons', montre:()=>droit('commande') || droit('encaisser'),
  badge:()=>tousLesBons().length,
  rendre(){
    const f = S.ui.fBons || 'tous', fp = S.ui.fPoste || '';
    let l = tousLesBons();
    const nb = { tous:l.length, attente:l.filter(b=>b.etat === 'attente').length, encours:l.filter(b=>b.etat === 'encours').length, miens:l.filter(b=>b.c.serveurId === S.moi.id).length };
    if(f === 'miens') l = l.filter(b=>b.c.serveurId === S.moi.id); else if(f !== 'tous') l = l.filter(b=>b.etat === f);
    if(fp) l = l.filter(b=>b.poste === fp);
    const btn = (k, t)=>'<span class="cat ' + (f === k ? 'on' : '') + '" data-a="fBons" data-v="' + k + '">' + T(t) + ' (' + nb[k] + ')</span>';
    const postes = (S.cfg.postes || []).map(p=>'<span class="cat ' + (fp === p.id ? 'on' : '') + '" data-a="fPosteBons" data-v="' + p.id + '">' + esc(nomPoste(p.id)) + '</span>').join('');
    const cartes = l.map(b=>{
      const c = b.c, age = minDepuis(b.le), retard = age > delaiPoste(b.poste);
      const items = b.items.map(x=>'<div class="lig" style="padding:2px 0' + (x.p.statut === 'pret' || x.p.statut === 'servi' ? ';opacity:.45;text-decoration:line-through' : '') + '"><span><b>' + x.l.qte + '×</b> ' + nomItem(x) + '</span></div>').join('');
      return '<div class="bloc" style="cursor:pointer;border:2px solid ' + (retard ? 'var(--rouge)' : b.etat === 'encours' ? '#2563EB' : 'var(--bord)') + '" data-a="voirBon" data-v="' + c.id + '|' + b.envoi + '|' + b.poste + '">' +
        '<div class="lig"><b style="font-size:18px">' + titreBon(c) + (b.envoi > 1 ? ' · ' + T('suite') + ' ' + b.envoi : '') + '</b><span class="tag ' + (b.etat === 'encours' ? 'b' : 'o') + '">' + (b.etat === 'encours' ? '🔥 ' + T('en préparation') : '⏳ ' + T('en attente')) + '</span></div>' +
        '<div class="mut">' + esc(nomPoste(b.poste)) + ' · ' + T('envoyé à') + ' ' + hhmm(b.le) + ' · <b style="color:' + (retard ? 'var(--rouge)' : 'inherit') + '">' + age + ' min</b>' + (b.cuisinierNom ? ' · 👨‍🍳 ' + esc(b.cuisinierNom) : '') + '</div>' +
        (c.allergie ? '<div class="tag r" style="margin-top:6px">⚠ ' + esc(c.allergie) + '</div>' : '') + '<div style="margin-top:6px">' + items + '</div></div>';
    }).join('');
    return '<div class="col scroll" style="flex:1" data-scroll="bons"><h2 style="margin:0">🧾 ' + T('Bons en cuisine') + '</h2>' +
      '<div class="cats">' + btn('tous', 'Tous') + btn('attente', 'En attente') + btn('encours', 'En préparation') + (S.moi.role === 'serveur' ? btn('miens', 'Mes tables') : '') + '</div>' +
      ((S.cfg.postes || []).length > 1 ? '<div class="cats"><span class="cat ' + (fp ? '' : 'on') + '" data-a="fPosteBons" data-v="">' + T('Tous les postes') + '</span>' + postes + '</div>' : '') +
      '<div class="grille" style="grid-template-columns:repeat(' + (estTel() ? 1 : 3) + ',1fr)">' + (cartes || '<div class="vide" style="grid-column:1/-1">' + T('Aucun bon en attente') + '</div>') + '</div></div>';
  },
  chaqueMinute(){ rendreBientot(); }
};
Object.assign(A, {
  fBons(v){ S.ui.fBons = v; rendre(); },
  fPosteBons(v){ S.ui.fPoste = v; rendre(); },
  voirBon(v){
    const [id, envoi, poste] = v.split('|');
    const dessiner = ()=>{
      const b = bonsPoste(poste).find(x=>x.c.id === id && String(x.envoi) === envoi);
      if(!b) return entete(T('Bon')) + '<div class="mb"><div class="vide">' + T('Ce bon est prêt ou a été retiré') + '</div></div>';
      const c = b.c;
      const etat = (s)=>({ attente:'⏳ ' + T('en attente'), encours:'🔥 ' + T('en préparation'), pret:'✓ ' + T('prêt'), servi:T('servi') }[s] || s);
      const items = b.items.map(x=>{
        const opts = (x.l.opts || []).map(o=>'+ ' + esc(LANGUE === 'ar' && o.n_ar ? o.n_ar : o.n)).join(' · ');
        return '<div style="padding:8px 0;border-bottom:1px solid var(--bord)"><div class="lig"><span style="font-size:17px"><b>' + x.l.qte + '×</b> ' + nomItem(x) + '</span><span class="tag ' + (x.p.statut === 'encours' ? 'b' : x.p.statut === 'attente' ? 'o' : 'v') + '">' + etat(x.p.statut) + '</span></div>' +
          (opts ? '<div class="mut">' + opts + '</div>' : '') + (x.l.note ? '<div class="mut">✎ ' + esc(x.l.note) + '</div>' : '') + (x.p.refaire ? '<div class="mut">🔁 ' + T('à refaire') + '</div>' : '') + '</div>';
      }).join('');
      const peut = cmdAccessible(c);
      return entete('🧾 ' + titreBon(c) + (b.envoi > 1 ? ' · ' + T('suite') + ' ' + b.envoi : '')) + '<div class="mb">' +
        '<div class="mut">' + esc(nomPoste(poste)) + ' · ' + T('envoyé à') + ' ' + hhmm(b.le) + ' (' + minDepuis(b.le) + ' min)' + (c.serveur ? ' · ' + esc(c.serveur) : '') + (b.cuisinierNom ? ' · 👨‍🍳 ' + esc(b.cuisinierNom) : '') + '</div>' +
        (c.allergie ? '<div class="bloc" style="border:2px solid var(--rouge);margin-top:8px"><b>⚠ ' + T('ALLERGIE') + ' : ' + esc(c.allergie) + '</b></div>' : '') +
        '<div style="margin-top:6px">' + items + '</div>' + (c.note ? '<div class="mut" style="margin-top:8px">🗒 ' + esc(c.note) + '</div>' : '') +
        (peut ? '<button class="btn n" style="width:100%;margin-top:12px" data-a="ouvrirCmd" data-v="' + c.id + '">' + T('Ouvrir la commande') + ' ›</button>' : '') + '</div>';
    };
    ouvrir(dessiner(), '', { maj:dessiner });
  }
});
const cmdAccessible = (c)=>droit('encaisser') || c.serveurId === S.moi.id || droit('commande');
