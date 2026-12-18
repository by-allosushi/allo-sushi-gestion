'use strict';
/* Salle (plan, regrouper, transfert), comptoir (emporter, livraison, commandes des clients), réservations et liste d'attente. */

const PLAN_L = 1100, PLAN_H = 640;   // taille logique du plan (le même dans l'éditeur)
const cmdsOuvertes = ()=>Object.values(S.cmds).filter(c=>c.statut === 'ouverte' || c.statut === 'a_valider');
const cmdDeTable = (t)=>cmdsOuvertes().find(c=>c.type === 'salle' && (c.tables || [c.table]).includes(t));
const delaiPoste = (p)=>((S.cfg.postes || []).find(x=>x.id === p) || { delai:15 }).delai;
/* Retard cuisine : un plat envoyé, pas prêt, au-delà du délai du poste */
function retardCmd(c){
  let max = 0;
  for(const l of c.lignes) if(l.statut === 'envoye') for(const p of l.parts) if(p.statut === 'attente' || p.statut === 'encours'){
    const m = minDepuis(l.envoyeLe) - delaiPoste(p.poste); if(m > max) max = m;
  }
  return max;
}
function etatCuisineCmd(c){
  const env = c.lignes.filter(l=>l.statut === 'envoye');
  if(!env.length) return c.lignes.some(l=>l.statut === 'brouillon') ? 'panier' : 'vide';
  if(c.sortie && env.every(l=>l.parts.every(p=>p.statut === 'servi'))) return 'servi';
  if(env.every(l=>l.parts.every(p=>p.statut === 'pret' || p.statut === 'servi'))) return 'pret';
  return 'cuisine';
}
const ETAT_TAG = { panier:['j', 'Pas envoyé'], vide:['', 'Vide'], cuisine:['o', 'En cuisine'], pret:['v', 'Prêt'], servi:['b', 'Servi'] };
const tagEtat = (c)=>{ const e = ETAT_TAG[etatCuisineCmd(c)]; return '<span class="tag ' + e[0] + '">' + T(e[1]) + '</span>'; };
const resaProche = (t)=>(S.resas || []).find(r=>r.statut !== 'arrivee' && r.statut !== 'annulee' && r.statut !== 'absente' && (r.table || '').split('+').includes(t) && (()=>{ const [h, m] = r.heure.split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); const diff = (d - Date.now()) / 60000; return diff > -30 && diff < 90; })());
const nomTable = (t)=>{ const x = ((S.cfg.salle || {}).tables || []).find(v=>v.id === t); return x ? x.nom : t; };
const titreCmd = (c)=>c.type === 'salle' ? T('Table') + ' ' + esc(c.table) : (c.type === 'livraison' ? '🛵 ' : '🛍 ') + '#' + c.num + (c.client && c.client.nom ? ' · ' + esc(c.client.nom) : '');
const aValiderCmd = (c)=>c.statut === 'a_valider' || c.lignes.some(l=>l.aValider);

/* ===================== SALLE ===================== */
VUES.salle = {
  ic:'🪑', t:'Salle', tc:'Tables', montre:()=>droit('commande'),
  badge:()=>cmdsOuvertes().filter(c=>c.type === 'salle' && (c.additionDemandee || aValiderCmd(c))).length,
  rendre(){
    const ui = S.ui, zones = (S.cfg.salle || {}).zones || [], tables = (S.cfg.salle || {}).tables || [];
    const filtre = ui.zone || 'tout';
    const vis = tables.filter(t=>filtre === 'tout' || (filtre === 'miennes' ? (cmdDeTable(t.id) || {}).serveurId === S.moi.id : t.zone === filtre));
    const groupe = ui.regrouper ? (ui.sel || []) : [];
    const cases = vis.map(t=>{
      const c = cmdDeTable(t.id), r = !c && resaProche(t.id);
      let cls = 'libre', l1 = '', l2 = '';
      if(c){
        const ret = retardCmd(c);
        cls = ret > 0 ? 'ret' : c.additionDemandee ? 'add' : 'enc';
        l1 = (c.couverts ? c.couverts + ' ' + T('pers') + ' · ' : '') + minDepuis(c.creeLe) + ' min';
        l2 = ret > 0 ? '⚠ ' + T('cuisine') + ' +' + ret + ' min' : c.additionDemandee ? T('Addition') : (c.total ? nb(c.total) + ' ' + T('DA') : '');
        if((c.tables || []).length > 1) cls += ' grp';
        if(c.serveurId === S.moi.id) cls += ' mien';
      } else if(r){ cls = 'res'; l1 = T('Résa') + ' ' + r.heure; l2 = esc(r.nom) + ' ×' + r.pers; }
      if(groupe.includes(t.id)) cls += ' sel';
      const st = 'left:' + (t.x / PLAN_L * 100) + '%;top:' + (t.y / PLAN_H * 100) + '%;width:' + (t.l / PLAN_L * 100) + '%;height:' + (t.h / PLAN_H * 100) + '%';
      return '<div class="tb ' + cls + (t.forme === 'rond' ? ' rond' : '') + '" style="' + st + '" data-a="table" data-v="' + attr(t.id) + '">' + (/^\d/.test(t.nom) ? 'T' : '') + esc(t.nom) +
        (l1 ? '<small>' + l1 + '</small>' : '') + (l2 ? '<small style="font-size:13px;font-weight:800">' + l2 + '</small>' : '') + (c && aValiderCmd(c) ? '<span class="badge">📥</span>' : '') + '</div>';
    }).join('');
    const zonesLbl = zones.map(z=>{ const ts = tables.filter(t=>t.zone === z.id); if(!ts.length || filtre !== 'tout') return ''; const x = Math.min(...ts.map(t=>t.x)), y = Math.min(...ts.map(t=>t.y)); return '<span class="zone" style="left:' + (x / PLAN_L * 100) + '%;top:' + Math.max(0, (y - 34) / PLAN_H * 100) + '%">' + esc(z.nom) + '</span>'; }).join('');
    const barre = '<div class="lig" style="flex-wrap:wrap;gap:8px"><div class="cats"><span class="cat ' + (filtre === 'tout' ? 'on' : '') + '" data-a="zone" data-v="tout">' + T('Tout') + '</span>' +
      zones.filter(z=>tables.some(t=>t.zone === z.id)).map(z=>'<span class="cat ' + (filtre === z.id ? 'on' : '') + '" data-a="zone" data-v="' + attr(z.id) + '">' + esc(z.nom) + '</span>').join('') +
      (S.moi.role === 'serveur' ? '<span class="cat ' + (filtre === 'miennes' ? 'on' : '') + '" data-a="zone" data-v="miennes">' + T('Mes tables') + '</span>' : '') + '</div>' +
      '<div class="flex">' + (ui.regrouper ? '<span class="mut">' + T('Touchez les tables à coller') + ' (' + groupe.length + ')</span><button class="btn c" data-a="regrouperAnnuler">✕</button><button class="btn r" data-a="regrouperOk">🔗 ' + T('Regrouper') + '</button>'
        : '<button class="btn c" data-a="regrouper">🔗 <span class="masque-tel">' + T('Regrouper') + '</span></button>' +
          (droit('encaisser') || droit('livraison') ? '<button class="btn n" data-a="nouvelle" data-v="emporter">🛍 <span class="masque-tel">' + T('Emporter') + '</span></button><button class="btn n" data-a="nouvelle" data-v="livraison">🛵 <span class="masque-tel">' + T('Livraison') + '</span></button>' : '')) + '</div></div>';
    const plan = '<div class="plan">' + zonesLbl + cases + (vis.length ? '' : '<div class="vide">' + T('Aucune table ici') + '</div>') + '</div>';
    const leg = '<div class="leg masque-tel"><span><i style="background:#fff;border:2px dashed #C4C4CC"></i>' + T('Libre') + '</span><span><i style="background:var(--rouge)"></i>' + T('En cours') + '</span><span><i style="background:var(--orange)"></i>' + T('Addition') + '</span><span><i style="background:var(--violet)"></i>' + T('Réservée') + '</span><span><i style="background:#111;outline:2px solid var(--rouge)"></i>' + T('Retard cuisine') + '</span><span>📥 ' + T('Commande du client à valider') + '</span></div>';
    return '<div class="col" style="flex:1">' + barre + plan + leg + '</div>' + coteSalle();
  }
};
function coteSalle(){
  const out = [];
  // alertes
  const al = [];
  for(const c of cmdsOuvertes()){
    const r = retardCmd(c);
    if(r > 0) al.push('<div class="alerte r" data-a="ouvrirCmd" data-v="' + c.id + '">⚠ ' + titreCmd(c) + ' : ' + T('cuisine en retard') + ' (+' + r + ' min)</div>');
    if(c.additionDemandee) al.push('<div class="alerte o" data-a="ouvrirCmd" data-v="' + c.id + '">🧾 ' + titreCmd(c) + ' ' + T('demande l\'addition') + '</div>');
    if(aValiderCmd(c)) al.push('<div class="alerte b" data-a="ouvrirCmd" data-v="' + c.id + '">📥 ' + titreCmd(c) + ' : ' + T('commande du client à valider') + '</div>');
  }
  for(const p of Object.values(S.cfg.pauses || {})) al.push('<div class="alerte j">⏸ ' + esc(nomPoste(p.poste)) + ' ' + T('saturé') + ' : +' + p.minutes + ' min (' + T('jusqu\'à') + ' ' + hhmm(p.jusqu) + ')</div>');
  if(al.length) out.push('<div class="bloc"><p class="titre">' + T('Alertes') + '</p>' + al.join('') + '</div>');
  // réservations
  if(droit('reservations')){
    const rs = (S.resas || []).filter(r=>r.statut !== 'annulee' && r.statut !== 'arrivee' && r.statut !== 'absente');
    out.push('<div class="bloc"><p class="titre">' + T('Réservations du jour') + ' <span class="tag vi">' + rs.length + '</span></p>' +
      (rs.length ? rs.map(r=>'<div class="lig" style="padding:6px 0;border-bottom:1px solid var(--bord);cursor:pointer" data-a="resaFiche" data-v="' + r.id + '"><b>' + r.heure + '</b><span class="f1" style="margin:0 8px">' + esc(r.nom) + ' · ' + r.pers + ' ' + T('pers') + '</span><span class="tag ' + (r.table ? 'vi' : 'o') + '">' + (r.table ? 'T' + esc(r.table) : T('à placer')) + '</span></div>').join('') : '<div class="mut">' + T('Aucune') + '</div>') +
      '<button class="btn c p" style="margin-top:8px" data-a="resaNouvelle">+ ' + T('Réservation') + '</button></div>');
    out.push('<div class="bloc"><p class="titre">' + T('Liste d\'attente') + ' <span class="tag o">' + (S.attente || []).length + '</span></p>' +
      (S.attente || []).map(w=>'<div class="lig" style="padding:5px 0;cursor:pointer" data-a="attenteFiche" data-v="' + w.id + '"><span>' + esc(w.nom) + ' · ' + w.pers + ' ' + T('pers') + '</span><span class="mut">' + minDepuis(w.le) + ' min</span></div>').join('') +
      '<button class="btn c p" style="margin-top:8px" data-a="attenteNouvelle">+ ' + T('Ajouter') + '</button></div>');
  }
  // emporter / livraison
  const ex = cmdsOuvertes().concat(Object.values(S.cmds).filter(c=>c.statut === 'payee' && !c.sortie && c.lignes.some(l=>l.statut === 'envoye'))).filter(c=>c.type !== 'salle');
  if(ex.length) out.push('<div class="bloc"><p class="titre">' + T('À emporter et livraison') + '</p><div class="liste-cmd">' + ex.sort((a, b)=>a.num - b.num).map(c=>'<div class="lig" data-a="ouvrirCmd" data-v="' + c.id + '"><span>' + titreCmd(c) + '</span>' + (c.statut === 'payee' ? '<span class="tag v">' + T('Payé') + '</span>' : '') + tagEtat(c) + '</div>').join('') + '</div></div>');
  return '<div class="col masque-tel scroll" data-scroll="cote" style="width:' + (innerWidth <= 1300 ? 280 : 320) + 'px;flex:none">' + out.join('') + '</div>';
}

Object.assign(A, {
  zone(v){ S.ui.zone = v; rendre(); },
  regrouper(){ S.ui.regrouper = true; S.ui.sel = []; rendre(); },
  regrouperAnnuler(){ S.ui.regrouper = false; rendre(); },
  async regrouperOk(){
    const sel = S.ui.sel || [];
    if(sel.length < 2) return toast(T('Choisissez au moins deux tables'), true);
    const pers = await demanderTexte(T('Combien de personnes ?'), { type:'number', placeholder:'8', rapides:['6', '8', '10', '12', '15'], ok:T('Regrouper') });
    if(pers == null) return;
    const c = await act('cmd/regrouper', { tables:sel, couverts:num(pers) });
    if(c && c.id){ S.ui.regrouper = false; ouvrirCommande(c.id); }
  },
  async table(t){
    if(S.ui.regrouper){ const s = S.ui.sel || (S.ui.sel = []); const i = s.indexOf(t); if(i >= 0) s.splice(i, 1); else s.push(t); return rendre(); }
    const c = cmdDeTable(t);
    if(c) return ouvrirCommande(c.id);
    const r = resaProche(t);
    if(r && droit('reservations') && await confirmer(T('Réservation de {n} ({p} pers.) à {h}. Ce sont eux ?', { n:esc(r.nom), p:r.pers, h:r.heure }), T('Oui, ils arrivent'))){
      const x = await act('resas/statut', { id:r.id, statut:'arrivee', table:r.table });
      if(x && x.cmd) return ouvrirCommande(x.cmd.id);
      return;
    }
    const pers = await choisirCouverts(t);
    if(pers == null) return;
    const n = await act('cmd/creer', { type:'salle', table:t, couverts:pers });
    if(n && n.id) ouvrirCommande(n.id);
  },
  async nouvelle(type){
    if(type === 'livraison') return ficheTelephone();
    const n = await act('cmd/creer', { type });
    if(n && n.id) ouvrirCommande(n.id);
  },
  ouvrirCmd(id){ ouvrirCommande(id); }
});
function choisirCouverts(t){
  return new Promise((ok)=>{
    ouvrir(entete(T('Table') + ' ' + esc(nomTable(t)), T('Combien de personnes ?')) + '<div class="mb"><div class="pave" style="margin:0 auto;width:min(340px,100%)">' +
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(n=>'<div data-a="couverts" data-v="' + n + '">' + n + '</div>').join('') + '</div></div>' +
      '<div class="mf"><button class="btn c g f1" data-a="couverts" data-v="0">' + T('Passer') + '</button></div>', '', { fin:(v)=>ok(v == null ? null : v) });
  });
}
A.couverts = (v)=>fermer(Number(v));
function ouvrirCommande(id){ S.cmdId = id; S.vue = 'cmd'; S.ui = { cat:'top', rech:'' }; fermerTout(); rendre(); }

/* ===================== COMPTOIR (caisse : emporter, livraison, commandes des clients) ===================== */
VUES.comptoir = {
  ic:'🛍', t:'Comptoir', montre:()=>droit('encaisser') || droit('livraison'),
  badge:()=>cmdsOuvertes().filter(c=>c.type !== 'salle' && aValiderCmd(c)).length + cmdsOuvertes().filter(c=>c.type === 'salle' && c.statut === 'a_valider').length,
  rendre(){
    const ouvertes = cmdsOuvertes();
    const aval = ouvertes.filter(aValiderCmd).sort((a, b)=>a.creeLe.localeCompare(b.creeLe));
    const ex = ouvertes.filter(c=>c.type !== 'salle' && !aValiderCmd(c)).sort((a, b)=>a.num - b.num);
    const partis = Object.values(S.cmds).filter(c=>c.type !== 'salle' && c.statut === 'payee' && c.jour === S.service.jour).sort((a, b)=>b.num - a.num).slice(0, 15);
    const enLigne = S.cfg.enligne || {};
    const blocCmd = (c)=>'<div class="lig" style="padding:9px 0;border-bottom:1px solid var(--bord);cursor:pointer" data-a="ouvrirCmd" data-v="' + c.id + '"><div class="f1"><b>' + titreCmd(c) + '</b><div class="mut">' +
      (c.type === 'livraison' && c.client ? esc(c.client.adresse || '') + (c.livreur ? ' · 🛵 ' + esc(c.livreur) : '') + (c.livre ? ' · ✅ ' + T('livrée') + (c.livre.encaisse ? ' (' + money(c.livre.encaisse) + ')' : '') : '') + (c.probleme && !c.livre ? ' · ⚠ ' + esc(c.probleme.note) : '') : '') + (c.programmee ? ' · ⏰ ' + hhmm(c.programmee) : c.pretPour ? ' · ' + T('prête vers') + ' ' + hhmm(c.pretPour) : '') + '</div></div>' +
      '<b class="num" style="margin:0 10px">' + money(c.total) + '</b>' + tagEtat(c) + '</div>';
    const g = '<div class="col" style="flex:1;min-width:0">' +
      '<div class="grille" style="grid-template-columns:repeat(' + (estTel() ? 2 : 5) + ',1fr)">' +
      '<button class="btn r g" data-a="nouvelle" data-v="emporter">🛍 ' + T('À emporter') + '</button>' +
      '<button class="btn v g" data-a="vue" data-v="bons">🧾 ' + T('Bons en cuisine') + (tousLesBons().length ? ' <span class="tag" style="background:#fff;color:var(--vert)">' + tousLesBons().length + '</span>' : '') + '</button>' +
      '<button class="btn n g" data-a="nouvelle" data-v="livraison">📞 ' + T('Téléphone / livraison') + '</button>' +
      '<button class="btn c g" data-a="vendreBon">🎁 ' + T('Bon cadeau') + '</button>' +
      '<button class="btn c g" data-a="plusCaisse">⋯ ' + T('Caisse') + '</button></div>' +
      (aval.length ? '<div class="bloc" style="border:2px solid var(--bleu)"><p class="titre">📥 ' + T('Commandes des clients à valider') + ' <span class="tag b">' + aval.length + '</span></p>' + aval.map(c=>
        '<div class="lig" style="padding:9px 0;border-bottom:1px solid var(--bord)"><div class="f1" data-a="ouvrirCmd" data-v="' + c.id + '" style="cursor:pointer"><b>' + titreCmd(c) + '</b> <span class="tag vi">' + esc(T((S.ref.SOURCES || {})[c.source] || c.source)) + '</span><div class="mut">' +
        c.lignes.filter(l=>l.aValider || c.statut === 'a_valider').map(l=>l.qte + '× ' + esc(nomL(l))).join(', ') + (c.client && c.client.tel ? ' · 📞 ' + esc(c.client.tel) : '') + ' · ' + minDepuis(c.creeLe) + ' min</div></div>' +
        '<button class="btn c sm" data-a="refuserClient" data-v="' + c.id + '">✕</button> <button class="btn v sm" data-a="validerClient" data-v="' + c.id + '">✓ ' + (c.source === 'site' ? T('Rappelé, valider') : T('Valider')) + '</button></div>').join('') + '</div>' : '') +
      '<div class="bloc f1 scroll" data-scroll="cpt"><p class="titre">' + T('En cours') + ' <span class="tag">' + ex.length + '</span></p>' + (ex.length ? ex.map(blocCmd).join('') : '<div class="vide">' + T('Aucune commande en cours') + '</div>') +
      (partis.length ? '<p class="titre" style="margin-top:14px">' + T('Terminées aujourd\'hui') + '</p>' + partis.map(blocCmd).join('') : '') + '</div></div>';
    const livreurs = S.livreurs || [];
    const enRoute = (lv)=>Object.values(S.cmds).filter(c=>c.livreurId === lv.id && c.sortie && c.jour === S.service.jour && (Date.now() - Date.parse(c.sortie.le)) < 3600000).length;
    const d = '<div class="col masque-tel scroll" style="width:300px;flex:none">' +
      '<div class="bloc"><p class="titre">' + T('Commandes en ligne') + '</p><div class="lig"><span>' + (enLigne.ouvert !== false ? '🟢 ' + T('Ouvertes') : '🔴 ' + T('Arrêtées')) + '</span>' +
        '<button class="btn ' + (enLigne.ouvert !== false ? 'r' : 'v') + ' sm" data-a="arretEnLigne">' + (enLigne.ouvert !== false ? T('Arrêter') : T('Rouvrir')) + '</button></div>' +
        '<div class="mut" style="margin-top:6px">' + T('Tablettes, QR des tables et site internet') + '</div></div>' +
      (droit('livraison') ? '<div class="bloc"><p class="titre">' + T('Livreurs') + '</p>' + (livreurs.length ? livreurs.map(lv=>'<div class="lig" style="padding:5px 0"><span>🛵 ' + esc(lv.nom) + '</span><span class="tag ' + (enRoute(lv) ? 'o' : 'v') + '">' + (enRoute(lv) ? enRoute(lv) + ' ' + T('en route') : T('libre')) + '</span></div>').join('') : '<div class="mut">' + T('Aucun livreur') + '</div>') +
        '<button class="btn c p" style="margin-top:8px" data-a="livreurNouveau">+ ' + T('Livreur') + '</button></div>' : '') +
      '</div>';
    return g + d;
  }
};
Object.assign(A, {
  async validerClient(id){ await act('cmd/valider-client', { id, confirme:(S.cmds[id] || {}).source === 'site' }, T('Validée et envoyée en cuisine')); },
  async refuserClient(id){ const m = await demanderTexte(T('Refuser la commande'), { rapides:['Plat épuisé', 'Client injoignable', 'Hors zone', 'Fausse commande', 'Trop de monde'] }); if(m) await act('cmd/valider-client', { id, refuser:true, motif:m }, T('Refusée')); },
  async arretEnLigne(){
    const ouvert = (S.cfg.enligne || {}).ouvert !== false;
    if(ouvert){ const m = await demanderTexte(T('Arrêter les commandes des clients'), { rapides:['Trop de commandes, réessayez dans 30 min', 'Fermé pour aujourd\'hui', 'Coupure de courant'], placeholder:T('Message montré aux clients') }); if(m == null) return; await act('enligne/arret', { ouvert:false, message:m }, T('Commandes en ligne arrêtées')); }
    else await act('enligne/arret', { ouvert:true }, T('Commandes en ligne rouvertes'));
  },
  async livreurNouveau(){
    const nom = await demanderTexte(T('Nouveau livreur'), { placeholder:T('Nom') }); if(!nom) return;
    const tel = await demanderTexte(T('Téléphone du livreur'), { placeholder:'05…', type:'tel' }); if(tel == null) return;
    await act('livreurs/enregistrer', { nom, tel }, T('Livreur ajouté'));
  },
  plusCaisse(){
    ouvrir(entete(T('Caisse')) + '<div class="mb"><div class="grille" style="grid-template-columns:1fr 1fr">' +
      (droit('tiroir') ? '<button class="btn c g" data-a="tiroirSansVente">🗄 ' + T('Ouvrir le tiroir') + '</button>' : '') +
      '<button class="btn c g" data-a="sortieCaisse">💸 ' + T('Sortie d\'argent') + '</button>' +
      (droit('encaisser') ? '<button class="btn c g" data-a="avanceSalaire">💵 ' + T('Avance sur salaire') + '</button>' : '') +
      '<button class="btn c g" data-a="vendreBon">🎁 ' + T('Vendre un bon cadeau') + '</button>' +
      '<button class="btn c g" data-a="verifierBon">🔎 ' + T('Vérifier un bon') + '</button>' +
      (droit('encaisser') ? '<button class="btn c g" data-a="refaireOuverture">☀️ ' + T('Ouverture du service') + '</button>' : '') + '</div></div>');
  },
  async tiroirSansVente(){ const m = await demanderTexte(T('Pourquoi ouvrir le tiroir ?'), { rapides:['Faire de la monnaie', 'Erreur de rendu', 'Vérification', 'Rangement'] }); if(m && await act('tiroir', { motif:m }, T('Tiroir ouvert'))) fermerTout(); },
  /* lot 8 : on choisit d'abord ce que c'est ; jamais plus que les espèces du tiroir (contrôlé par le PC de caisse) */
  async sortieCaisse(){
    const type = await choisirParmi(T('Sortie d\'argent : qu\'est-ce que c\'est ?'), [['remise', '📤 ' + T('Remise d\'argent'), T('au responsable ou au gérant')], ['achat', '🛒 ' + T('Achat ou dépense')], ['avance', '💵 ' + T('Avance sur salaire')], ['autre', '❔ ' + T('Autre')]]);
    if(!type) return;
    if(type === 'avance') return A.avanceSalaire();
    if(type === 'remise'){
      const vers = await choisirParmi(T('À qui ?'), [['responsable', '👛 ' + T('Au responsable (fonds)')], ['gerant', '👤 ' + T('Au gérant (ou à son épouse)')], ['livreur', '🛵 ' + T('Enveloppe confiée au livreur pour le gérant')]]); if(!vers) return;
      let livreur = '';
      if(vers === 'livreur'){ livreur = await demanderTexte(T('Nom du livreur'), { rapides:(S.livreurs || []).map(l=>l.nom) }); if(!livreur) return; }
      const mt = await demanderTexte(T('Montant remis'), { type:'number', placeholder:'DA' }); if(!mt || num(mt) <= 0) return;
      if(await act('caisse/sortie', { type:'remise', vers:vers === 'livreur' ? 'gerant' : vers, livreur, montant:num(mt), cle:cleUnique() }, T('Argent en transit : celui qui le reçoit confirme avec son code'))) fermerTout();
      return;
    }
    const mt = await demanderTexte(T('Montant sorti de la caisse'), { type:'number', placeholder:'DA' }); if(!mt) return;
    const m = await demanderTexte(T('Pour quoi ?'), { rapides:type === 'achat' ? ['Pain', 'Citrons', 'Gaz', 'Emballages'] : ['Livreur', 'Monnaie'] }); if(!m) return;
    if(type === 'achat'){
      const photo = await demanderPhoto(T('Photo du ticket'), true); if(photo == null) return;
      if(await act('caisse/sortie', { type:'achat', montant:num(mt), motif:m, photo, cle:cleUnique() }, T('Sortie notée'), { quoi:moneyTxt(num(mt)) })) fermerTout();
      return;
    }
    if(await act('caisse/sortie', { type:'autre', montant:num(mt), motif:m }, T('Sortie notée'), { quoi:moneyTxt(num(mt)) })) fermerTout();
  },
  /* lot 7 : avance sur salaire prise dans le tiroir — employé choisi dans la liste, accord d'un responsable, notée sur sa fiche */
  async avanceSalaire(){
    const id = await choisirEmploye('💵 ' + T('Avance sur salaire'), T('À quel employé ?')); if(!id) return;
    const st = (S.staff || []).find(x=>x.id === id) || {};
    const mt = await demanderTexte(T('Montant de l\'avance') + ' — ' + esc(st.nom || ''), { type:'number', placeholder:'DA' }); if(!mt || num(mt) <= 0) return;
    const motif = await demanderTexte(T('Remarque (facultatif)'), { rapides:['—'] }); if(motif == null) return;
    const cle = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);   // même avance renvoyée deux fois = comptée une fois
    const r = await act('caisse/avance', { staffId:id, montant:num(mt), motif:motif === '—' ? '' : motif, cle }, T('Avance notée sur la fiche de') + ' ' + (st.nom || ''), { quoi:moneyTxt(num(mt)) + ' → ' + (st.nom || '') });
    if(r) fermerTout();
  },
  async vendreBon(){
    const mt = await demanderTexte(T('Montant du bon cadeau'), { type:'number', rapides:['1000', '2000', '3000', '5000'] }); if(!mt) return;
    const pour = await demanderTexte(T('Pour qui ? (facultatif)'), { placeholder:T('Nom'), rapides:['—'] }); if(pour == null) return;
    const mode = await choisirMode(['especes', 'tpe', 'baridimob']); if(!mode) return;
    const b = await act('bons/vendre', { montant:num(mt), pour:pour === '—' ? '' : pour, mode });
    if(b && b.code){ fermerTout(); ouvrir(entete('🎁 ' + T('Bon cadeau')) + '<div class="mb" style="text-align:center"><div class="gros">' + money(b.montant) + '</div><div style="font-size:30px;font-weight:900;letter-spacing:3px;margin:10px 0">' + esc(b.code) + '</div><div class="mut">' + T('Imprimé sur la caisse') + '</div></div><div class="mf"><button class="btn n g f1" data-a="fermer">OK</button></div>'); }
  },
  async verifierBon(){
    const code = await demanderTexte(T('Code du bon cadeau'), { placeholder:'ABCD2345' }); if(!code) return;
    try{ const b = await api('bons/verifier', { code }); ouvrir(entete('🎁 ' + esc(b.code)) + '<div class="mb"><div class="lig"><span>' + T('Reste') + '</span><b class="gros">' + money(b.solde) + '</b></div><div class="mut">' + T('Montant de départ') + ' ' + money(b.montant) + ' · ' + T('émis le') + ' ' + jourFr(b.le.slice(0, 10)) + (b.fin ? ' · ' + T('jusqu\'au') + ' ' + jourFr(b.fin) : '') + '</div></div>'); }
    catch(e){ toast(e.message, true); }
  },
  refaireOuverture(){ fermerTout(); ouvrirService(); }
});
function choisirMode(modes){
  return new Promise((ok)=>{
    const ic = { especes:'💵', tpe:'💳', baridimob:'📱', credit:'📒', bon:'🎁' };
    ouvrir(entete(T('Payé comment ?')) + '<div class="mb"><div class="choix">' + modes.map(m=>'<div class="ch" style="justify-content:center;padding:16px" data-a="modeChoisi" data-v="' + m + '">' + ic[m] + ' ' + esc(T(S.ref.MODES[m])) + '</div>').join('') + '</div></div>', '', { fin:(v)=>ok(v || null) });
  });
}
A.modeChoisi = (v)=>fermer(v);

/* ===================== RÉSERVATIONS ET ATTENTE ===================== */
VUES.resas = {
  ic:'📅', t:'Réservations', tc:'Résas', montre:()=>droit('reservations'),
  rendre(){
    const ui = S.ui; ui.jour = ui.jour || S.service.jour;
    if(!ui.liste || ui.listeJour !== ui.jour){ ui.listeJour = ui.jour; ui.liste = null; api('resas/liste', { du:ui.jour, au:ui.jour }).then(l=>{ ui.liste = l; rendre(); }).catch(e=>toast(e.message, true)); }
    const l = ui.jour === S.service.jour ? S.resas : (ui.liste || []);
    const demain = new Date(ui.jour + 'T12:00:00'); demain.setDate(demain.getDate() + 1);
    const hier = new Date(ui.jour + 'T12:00:00'); hier.setDate(hier.getDate() - 1);
    const iso = (d)=>d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    const st = { prevue:['vi', 'Prévue'], confirmee:['b', 'Confirmée'], arrivee:['v', 'Arrivée'], annulee:['', 'Annulée'], absente:['r', 'Pas venue'] };
    const pers = l.filter(r=>r.statut !== 'annulee' && r.statut !== 'absente').reduce((s, r)=>s + r.pers, 0);
    return '<div class="col" style="flex:1;min-width:0"><div class="lig wrap"><div class="flex"><button class="btn c" data-a="resaJour" data-v="' + iso(hier) + '">‹</button><input type="date" value="' + ui.jour + '" data-c="resaJour" style="width:auto"><button class="btn c" data-a="resaJour" data-v="' + iso(demain) + '">›</button>' +
      (ui.jour !== S.service.jour ? '<button class="btn c" data-a="resaJour" data-v="' + S.service.jour + '">' + T('Aujourd\'hui') + '</button>' : '') + '</div><span class="mut">' + l.length + ' ' + T('réservation(s)') + ' · ' + pers + ' ' + T('pers') + '</span><button class="btn r" data-a="resaNouvelle">+ ' + T('Réservation') + '</button></div>' +
      '<div class="bloc f1 scroll"><table><tr><th>' + T('Heure') + '</th><th>' + T('Nom') + '</th><th class="masque-tel">' + T('Téléphone') + '</th><th class="d">' + T('Pers.') + '</th><th>' + T('Table') + '</th><th>' + T('État') + '</th></tr>' +
      (l.length ? l.map(r=>'<tr style="cursor:pointer" data-a="resaFiche" data-v="' + r.id + '"><td><b>' + r.heure + '</b></td><td>' + esc(r.nom) + (r.note ? '<div class="mut">' + esc(r.note) + '</div>' : '') + (r.source === 'site' ? ' <span class="tag b">web</span>' : '') + '</td><td class="masque-tel">' + esc(r.tel) + '</td><td class="d">' + r.pers + '</td><td>' + (r.table ? esc(r.table) : '<span class="tag o">' + T('à placer') + '</span>') + '</td><td><span class="tag ' + st[r.statut][0] + '">' + T(st[r.statut][1]) + '</span></td></tr>').join('') : '<tr><td colspan="6" class="vide">' + T('Aucune réservation') + '</td></tr>') + '</table></div></div>' +
      '<div class="col masque-tel" style="width:300px;flex:none"><div class="bloc"><p class="titre">' + T('Liste d\'attente') + '</p>' + ((S.attente || []).length ? S.attente.map(w=>'<div class="lig" style="padding:6px 0;border-bottom:1px solid var(--bord);cursor:pointer" data-a="attenteFiche" data-v="' + w.id + '"><span>' + esc(w.nom) + ' · ' + w.pers + ' ' + T('pers') + '</span><span class="mut">' + minDepuis(w.le) + ' min</span></div>').join('') : '<div class="mut">' + T('Personne n\'attend') + '</div>') +
      '<button class="btn c p" style="margin-top:8px" data-a="attenteNouvelle">+ ' + T('Ajouter') + '</button></div></div>';
  }
};
Object.assign(A, {
  resaJour(v){ S.ui.jour = v; rendre(); },
  resaNouvelle(){ ficheResa({ jour:S.ui.jour || S.service.jour, heure:'20:00', pers:2 }); },
  resaFiche(id){ const r = (S.resas || []).concat(S.ui.liste || []).find(x=>x.id === id); if(r) ficheResa(r); },
  async resaEnregistrer(){
    const v = (id)=>($('#rs-' + id) || {}).value;
    const r = await act('resas/enregistrer', { id:v('id') || undefined, jour:v('jour'), heure:v('heure'), nom:v('nom'), tel:v('tel'), pers:num(v('pers')), table:v('table'), note:v('note') }, T('Réservation enregistrée'));
    if(r && r.id){ fermer(); S.ui.liste = null; rendre(); }
  },
  async resaStatut(v){
    const [id, statut] = v.split('|');
    let table;
    if(statut === 'arrivee'){ table = ($('#rs-table') || {}).value; if(!table){ table = await demanderTexte(T('Quelle table ?'), { placeholder:'5 ou 5+6' }); if(!table) return; } }
    const r = await act('resas/statut', { id, statut, table }, T('C\'est noté'));
    if(r){ fermerTout(); S.ui.liste = null; if(r.cmd) ouvrirCommande(r.cmd.id); else rendre(); }
  },
  async attenteNouvelle(){
    const nom = await demanderTexte(T('Nom'), { placeholder:T('Nom du client') }); if(!nom) return;
    const pers = await demanderTexte(T('Combien de personnes ?'), { type:'number', rapides:['2', '3', '4', '5', '6', '8'] }); if(!pers) return;
    await act('attente/ajouter', { nom, pers:num(pers) }, T('Ajouté à la liste d\'attente'));
  },
  attenteFiche(id){
    const w = (S.attente || []).find(x=>x.id === id); if(!w) return;
    ouvrir(entete(esc(w.nom) + ' · ' + w.pers + ' ' + T('pers'), T('Attend depuis') + ' ' + minDepuis(w.le) + ' min') + '<div class="mb"><label class="l">' + T('Table libérée') + '</label><input id="at-table" placeholder="5 ou 5+6"></div>' +
      '<div class="mf"><button class="btn c g" data-a="attenteSortir" data-v="' + id + '|">' + T('Parti') + '</button><button class="btn r g f1" data-a="attenteSortir" data-v="' + id + '|t">' + T('Installer à la table') + '</button></div>');
  },
  async attenteSortir(v){
    const [id, t] = v.split('|'); const table = t ? $('#at-table').value : '';
    if(t && !table) return toast(T('Indiquez la table'), true);
    const r = await act('attente/sortir', { id, table });
    if(r){ fermer(); if(r.cmd) ouvrirCommande(r.cmd.id); }
  }
});
function ficheResa(r){
  const id = r.id || '';
  ouvrir(entete(id ? T('Réservation') : T('Nouvelle réservation')) + '<div class="mb"><input type="hidden" id="rs-id" value="' + attr(id) + '">' +
    '<div class="form3"><div><label class="l">' + T('Date') + '</label><input id="rs-jour" type="date" value="' + attr(r.jour) + '"></div><div><label class="l">' + T('Heure') + '</label><input id="rs-heure" type="time" value="' + attr(r.heure) + '"></div><div><label class="l">' + T('Personnes') + '</label><input id="rs-pers" type="number" min="1" value="' + (r.pers || 2) + '"></div></div>' +
    '<div class="form2"><div><label class="l">' + T('Nom') + '</label><input id="rs-nom" value="' + attr(r.nom || '') + '" autofocus></div><div><label class="l">' + T('Téléphone') + '</label><input id="rs-tel" type="tel" value="' + attr(r.tel || '') + '"></div></div>' +
    '<label class="l">' + T('Table(s)') + '</label><input id="rs-table" placeholder="5 ou 5+6" value="' + attr(r.table || '') + '">' +
    '<label class="l">' + T('Note (anniversaire, chaise bébé…)') + '</label><input id="rs-note" value="' + attr(r.note || '') + '"></div>' +
    '<div class="mf" style="flex-wrap:wrap">' + (id && r.statut !== 'arrivee' ? '<button class="btn c" data-a="resaStatut" data-v="' + id + '|annulee">' + T('Annulée') + '</button><button class="btn c" data-a="resaStatut" data-v="' + id + '|absente">' + T('Pas venue') + '</button><button class="btn b" data-a="resaStatut" data-v="' + id + '|confirmee">📞 ' + T('Confirmée') + '</button><button class="btn v" data-a="resaStatut" data-v="' + id + '|arrivee">✓ ' + T('Arrivée') + '</button>' : '') +
    '<button class="btn r g f1" data-a="resaEnregistrer">' + T('Enregistrer') + '</button></div>');
}
