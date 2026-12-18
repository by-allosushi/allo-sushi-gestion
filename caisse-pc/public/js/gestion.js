'use strict';
/* Réglages du gérant : restaurant, carte, salle, QR, personnel, imprimantes, livraison, promos, fidélité, sauvegarde, historique… */

/* lot 2 : chaque onglet demande son propre droit (l'ancien droit « Gestion » est découpé) ; « Qui voit quoi » : gérant seul */
const ONGLETS = [
  ['resto', '🎨', 'Restaurant et tickets', 'reglages'], ['message', '📢', 'Message du jour', 'reglages'], ['carte', '🍣', 'Carte et prix', 'carte'], ['salle', '🪑', 'Plan de salle', 'reglages'], ['qr', '📱', 'QR et tablettes', 'reglages'],
  ['postes', '🔥', 'Postes cuisine', 'reglages'], ['imprimantes', '🖨', 'Imprimantes', 'reglages'], ['livraison', '🛵', 'Zones et livreurs', 'reglages'],
  ['promos', '🏷', 'Promos et happy hour', 'carte'], ['fidelite', '⭐', 'Fidélité et objectifs', 'reglages'], ['enligne', '📥', 'Commandes des clients', 'reglages'], ['service', '✅', 'Check-list, frigos, emballages', 'reglages'],
  ['synchro', '☁️', 'Internet / Firebase', 'reglages'], ['sauvegarde', '💾', 'Sauvegarde', 'sauvegardes'], ['historique', '🕘', 'Historique des actions', 'journal'], ['systeme', '🖥', 'État du système', 'reglages'],
  ['lecture', '👁', 'Qui voit quoi', 'gerant']
];
const ongletsPermis = ()=>ONGLETS.filter(([, , , d])=>d === 'gerant' ? estGerant() : droit(d));
VUES.gestion = {
  ic:'⚙️', t:'Réglages', montre:()=>ongletsPermis().length > 0,
  rendre(){
    const permis = ongletsPermis();
    const o = S.ui.onglet = permis.some(x=>x[0] === S.ui.onglet) ? S.ui.onglet : (permis[0] || [])[0];
    let corps = '';
    try{ corps = (G[o] || (()=>''))(); }catch(e){ console.error(e); corps = '<div class="vide">' + esc(e.message) + '</div>'; }
    return '<div class="reg"><div class="menu bloc" style="padding:6px">' + permis.map(([k, ic, t])=>'<div class="mreg ' + (k === o ? 'on' : '') + '" data-a="gOnglet" data-v="' + k + '">' + ic + ' ' + T(t) + '</div>').join('') + '</div>' +
      '<div class="corps" data-scroll="g-' + o + '">' + corps + '</div></div>';
  }
};
A.gOnglet = (v)=>{ S.ui = { onglet:v }; rendre(); };
const G = {};
const champ = (id, lbl, val, opts)=>{ opts = opts || {}; return '<div><label class="l">' + lbl + '</label>' + (opts.select ? '<select id="' + id + '"' + (opts.c ? ' data-c="' + opts.c + '"' : '') + '>' + opts.select.map(([v, t])=>'<option value="' + attr(v) + '" ' + (String(v) === String(val) ? 'selected' : '') + '>' + esc(t) + '</option>').join('') + '</select>'
  : '<input id="' + id + '" value="' + attr(val == null ? '' : val) + '"' + (opts.type ? ' type="' + opts.type + '"' : '') + (opts.ph ? ' placeholder="' + attr(opts.ph) + '"' : '') + (opts.dir ? ' dir="' + opts.dir + '"' : '') + (opts.i ? ' data-i="' + opts.i + '"' : '') + '>') + '</div>'; };
const v = (id)=>{ const e = document.getElementById(id); return e ? (e.type === 'checkbox' ? e.checked : e.value) : undefined; };
const chk = (id, lbl, val)=>'<label class="ligne-chk"><input type="checkbox" id="' + id + '" ' + (val ? 'checked' : '') + '><span>' + lbl + '</span></label>';
async function sauverCfg(corps, msg){ const r = await act('gestion/cfg', corps, msg || T('Enregistré')); if(r && r.resto) S.cfg = r; rendre(); return r; }

/* ---------- restaurant, tickets, logo ---------- */
G.resto = ()=>{
  const r = S.cfg.resto || {};
  return '<div class="bloc"><p class="titre">' + T('Restaurant') + '</p><div class="form2">' + champ('r-nom', T('Nom'), r.nom) + champ('r-tel', T('Téléphone'), r.tel) + '</div>' + champ('r-adr', T('Adresse'), r.adresse) +
    '<div class="form2">' + champ('r-pied', T('Bas du ticket (français)'), r.pied) + champ('r-piedar', T('Bas du ticket (arabe)'), r.pied_ar, { dir:'rtl' }) + '</div>' +
    '<div class="form3">' + champ('r-nif', 'NIF', r.nif) + champ('r-rc', 'RC', r.rc) + champ('r-ai', 'AI', r.ai) + '</div>' + champ('r-nis', 'NIS', r.nis) + '</div>' +
    '<div class="bloc"><p class="titre">' + T('Logo (écrans, tickets en image, tablettes clients)') + '</p><div class="flex"><img src="' + attr((S.cfg.theme || {}).logo || 'logo.png') + '" style="width:90px;height:90px;border-radius:14px;background:#fff;object-fit:contain"><label class="btn c">📷 ' + T('Changer le logo') + '<input type="file" accept="image/*" hidden data-c="gLogo"></label>' + ((S.cfg.theme || {}).logo ? '<button class="btn c" data-a="gLogoRetirer">' + T('Logo par défaut') + '</button>' : '') + '</div></div>' +
    '<div class="bloc"><p class="titre">' + T('Tickets et caisse') + '</p><div class="form3">' + champ('r-tl', T('Langue du ticket client'), S.cfg.ticketLangue, { select:[['fr', 'Français'], ['ar', 'العربية'], ['fr+ar', 'Français + العربية']] }) +
    champ('r-coup', T('Changement de journée à (heure)'), S.cfg.coupureHeure, { type:'number' }) + champ('r-rmax', T('Remise maximale sans accord (%)'), S.cfg.remiseMax, { type:'number' }) + '</div>' +
    chk('r-tauto', T('Imprimer le ticket à chaque paiement'), S.cfg.ticketAuto) + chk('r-tiroir', T('Ouvrir le tiroir à chaque paiement en espèces'), S.cfg.tiroirAuto) + chk('r-retard', T('Son d\'alerte quand un bon est en retard'), S.cfg.alerteRetard !== false) +
    '<p class="mut">' + T('Le ticket en arabe s\'imprime en image (version Windows) : l\'imprimante doit le permettre.') + '</p></div>' +
    '<div class="flex" style="justify-content:flex-end"><button class="btn r g" data-a="gResto">' + T('Enregistrer') + '</button></div>';
};
Object.assign(A, {
  async gResto(){
    await sauverCfg({ resto:{ nom:v('r-nom'), tel:v('r-tel'), adresse:v('r-adr'), pied:v('r-pied'), pied_ar:v('r-piedar'), nif:v('r-nif'), rc:v('r-rc'), ai:v('r-ai'), nis:v('r-nis') },
      ticketLangue:v('r-tl'), coupureHeure:num(v('r-coup')), remiseMax:num(v('r-rmax')), ticketAuto:v('r-tauto'), tiroirAuto:v('r-tiroir'), alerteRetard:v('r-retard') });
  },
  async gLogo(_, el){ const f = el.files[0]; if(!f) return; const d = await reduirePhoto(f, 400); await sauverCfg({ theme:{ logo:d } }, T('Logo changé')); },
  async gLogoRetirer(){ await sauverCfg({ theme:{ logo:'' } }); }
});

/* ---------- message du jour (53) ---------- */
G.message = ()=>{
  const m = S.cfg.messageJour;
  return '<div class="bloc"><p class="titre">📢 ' + T('Message du jour') + '</p><p class="mut">' + T('Chaque employé le voit à sa première connexion de la journée (ex. : « Ce soir : pousser la Box Crispy · saumon livré à 18 h »).') + '</p>' +
    '<textarea id="mj" rows="4">' + esc(m && m.jour === S.service.jour ? m.texte : '') + '</textarea><div class="flex" style="margin-top:10px;justify-content:flex-end"><button class="btn c" data-a="gMessage" data-v="vide">' + T('Effacer') + '</button><button class="btn r" data-a="gMessage">' + T('Publier') + '</button></div></div>';
};
A.gMessage = async (x)=>{ if(await act('gestion/message', { texte:x === 'vide' ? '' : v('mj') }, T('Message publié'))){ await recharger(true); } };

/* ---------- carte (1, 5, 12, 41, 42, 52, 56, 65) ---------- */
G.carte = ()=>{
  const ui = S.ui; ui.catG = ui.catG || (S.carte.cats[0] || {}).id;
  const pj = pjActif();
  const cats = S.carte.cats.map(c=>'<span class="cat ' + (c.id === ui.catG ? 'on' : '') + '" data-a="gCat" data-v="' + c.id + '">' + esc(c.nom) + ' <span class="mut">' + S.carte.arts.filter(a=>a.cat === c.id && !a.supprime).length + '</span></span>').join('');
  const arts = S.carte.arts.filter(a=>a.cat === ui.catG && !a.supprime).map(a=>'<div class="carte-ligne"><div class="ph ' + grad(a) + '">' + (a.photo ? '<img src="photos/' + a.id + '.jpg?v=' + a.photo + '">' : icone(a)) + '</div><div class="f1"><b>' + esc(a.nom) + '</b>' + (a.nom_ar ? ' <span class="mut" dir="rtl">' + esc(a.nom_ar) + '</span>' : '') +
    '<div class="mut">' + esc(nomPoste(posteArt(a))) + (a.options && a.options.length ? ' · ' + a.options.length + ' ' + T('options') : '') + (a.formule && a.formule.length ? ' · ' + T('formule') : '') + ((a.allergenes || []).length ? ' · ⚠ ' + a.allergenes.map(k=>T(S.ref.ALLERGENES[k])).join(', ') : '') + (a.actif === false ? ' · <span class="tag r">' + T('masqué') + '</span>' : '') + (a.epuise ? ' · <span class="tag r">' + T('épuisé') + '</span>' : '') + (pj && pj.art === a.id ? ' · <span class="tag vi">' + T('plat du jour') + '</span>' : '') + '</div></div>' +
    '<b>' + money(a.prix) + '</b><label class="btn c sm" title="' + attr(T('Photo')) + '">📷<input type="file" accept="image/*" capture="environment" hidden data-c="gPhoto" data-v="' + a.id + '"></label><button class="btn c sm" data-a="gArt" data-v="' + a.id + '">✎</button></div>').join('');
  return '<div class="bloc"><div class="lig"><p class="titre" style="margin:0">' + T('Catégories') + '</p><div class="flex"><button class="btn c sm" data-a="gCatEdit" data-v="' + (ui.catG || '') + '">✎ ' + T('Modifier') + '</button><button class="btn c sm" data-a="gCatEdit">+ ' + T('Catégorie') + '</button></div></div><div class="cats" style="margin-top:8px">' + cats + '</div></div>' +
    '<div class="bloc"><div class="lig"><p class="titre" style="margin:0">' + T('Plats') + '</p><div class="flex"><button class="btn c sm" data-a="gPlatJour">⭐ ' + T('Plat du jour') + '</button><button class="btn r sm" data-a="gArt">+ ' + T('Plat') + '</button></div></div>' + (arts || '<div class="vide">' + T('Aucun plat') + '</div>') + '</div>';
};
Object.assign(A, {
  gCat(id){ S.ui.catG = id; rendre(); },
  gCatEdit(id){
    const c = S.carte.cats.find(x=>x.id === id) || { nom:'', poste:'', ordre:(S.carte.cats.length + 1) * 10 };
    const embs = S.cfg.emballages || [];
    ouvrir(entete(c.id ? T('Catégorie') : T('Nouvelle catégorie')) + '<div class="mb"><div class="form3">' + champ('gc-nom', T('Nom'), c.nom) + champ('gc-ar', T('Nom en arabe'), c.nom_ar, { dir:'rtl' }) + champ('gc-en', T('Nom en anglais'), c.nom_en) + '</div>' +
      '<div class="form3">' + champ('gc-poste', T('Poste cuisine'), c.poste, { select:[['', '—']].concat((S.cfg.postes || []).map(p=>[p.id, p.nom])) }) + champ('gc-ordre', T('Ordre'), c.ordre, { type:'number' }) + champ('gc-ic', T('Icône (emoji)'), c.icone, { ph:'🍣' }) + '</div>' +
      chk('gc-boisson', T('Ce sont des boissons (pour « Proposer une boisson ? »)'), c.boisson) +
      (embs.length ? '<p class="titre" style="margin-top:10px">' + T('Emballages par plat (emporter / livraison)') + '</p><div class="form3">' + embs.map(e=>champ('gc-emb-' + e.id, esc(e.nom), ((c.emb || []).find(x=>x.id === e.id) || {}).q || '', { type:'number' })).join('') + '</div>' : '') + '</div>' +
      '<div class="mf">' + (c.id ? '<button class="btn c" data-a="gCatSuppr" data-v="' + c.id + '">🗑</button>' : '') + '<button class="btn r g f1" data-a="gCatOk" data-v="' + (c.id || '') + '">' + T('Enregistrer') + '</button></div>');
  },
  async gCatOk(id){
    const emb = (S.cfg.emballages || []).map(e=>({ id:e.id, q:Number(v('gc-emb-' + e.id)) || 0 })).filter(e=>e.q);
    const r = await act('gestion/cat', { id:id || undefined, nom:v('gc-nom'), nom_ar:v('gc-ar'), nom_en:v('gc-en'), poste:v('gc-poste'), ordre:num(v('gc-ordre')), icone:v('gc-ic'), boisson:v('gc-boisson'), emb }, T('Enregistré'));
    if(r){ fermer(); S.ui.catG = r.id || S.ui.catG; }
  },
  async gCatSuppr(id){ if(await confirmer(T('Supprimer cette catégorie ?'), T('Supprimer'), true) && await act('gestion/cat', { id, supprimer:true })){ fermer(); S.ui.catG = null; } },
  async gPhoto(_, el){ const f = el.files[0]; if(!f) return; const d = await reduirePhoto(f, 700); await act('gestion/photo', { id:el.dataset.v, image:d }, T('Photo enregistrée')); },
  async gPlatJour(){
    const pj = pjActif();
    const arts = S.carte.arts.filter(a=>!a.supprime && a.actif !== false);
    ouvrir(entete('⭐ ' + T('Plat du jour')) + '<div class="mb">' + champ('pj-art', T('Plat'), pj ? pj.art : '', { select:[['', '— ' + T('aucun') + ' —']].concat(arts.map(a=>[a.id, a.nom + ' (' + nb(a.prix) + ')'])) }) + champ('pj-prix', T('Prix du jour (vide = prix normal)'), pj ? pj.prix : '', { type:'number' }) + '</div>' +
      '<div class="mf"><button class="btn r g f1" data-a="gPlatJourOk">' + T('Enregistrer') + '</button></div>');
  },
  async gPlatJourOk(){ const a = v('pj-art'); if(await sauverCfg({ platDuJour:a ? { art:a, prix:num(v('pj-prix')) || (artDe(a) || {}).prix } : null })) fermer(); },
  gArt(id){ ficheArt(id); }
});
function ficheArt(id){
  const a0 = id ? JSON.parse(JSON.stringify(artDe(id))) : { nom:'', cat:S.ui.catG, prix:0, options:[], formule:[], allergenes:[], ordre:(S.carte.arts.filter(x=>x.cat === S.ui.catG).length + 1) * 10, enLigne:true };
  const ui = { a:a0 };
  const dessin = ()=>{
    const a = ui.a;
    const opts = (a.options || []).map((g, gi)=>'<div class="bloc" style="margin-top:8px"><div class="form3">' + champ('go-t-' + gi, T('Titre du choix'), g.titre, { ph:T('Sauce, cuisson, portion…') }) + '<div>' + chk('go-m-' + gi, T('plusieurs'), g.multi) + '</div><div>' + chk('go-o-' + gi, T('obligatoire'), g.oblig) + '</div></div>' +
      (g.choix || []).map((c, ci)=>'<div class="flex" style="margin-top:4px"><input id="go-c-' + gi + '-' + ci + '" value="' + attr(c.n) + '" placeholder="' + attr(T('Choix')) + '"><input id="go-ca-' + gi + '-' + ci + '" value="' + attr(c.n_ar || '') + '" placeholder="عربي" dir="rtl"><input id="go-s-' + gi + '-' + ci + '" type="number" style="width:100px" value="' + (c.sup || 0) + '" title="' + attr(T('Supplément DA')) + '"></div>').join('') +
      '<div class="flex" style="margin-top:6px"><button class="btn c sm" data-a="gaChoix" data-v="o|' + gi + '">+ ' + T('choix') + '</button><button class="btn c sm" data-a="gaRetirer" data-v="o|' + gi + '">🗑 ' + T('ce groupe') + '</button></div></div>').join('');
    const form = (a.formule || []).map((g, gi)=>'<div class="bloc" style="margin-top:8px">' + champ('gf-t-' + gi, T('Élément de la formule'), g.titre, { ph:T('Plat au choix, boisson…') }) +
      (g.choix || []).map((c, ci)=>'<div class="flex" style="margin-top:4px"><input id="gf-c-' + gi + '-' + ci + '" value="' + attr(c.n) + '"><select id="gf-p-' + gi + '-' + ci + '" style="width:140px">' + [['', T('rien à préparer')]].concat((S.cfg.postes || []).map(p=>[p.id, p.nom])).map(([k, t])=>'<option value="' + k + '" ' + (c.poste === k ? 'selected' : '') + '>' + esc(t) + '</option>').join('') + '</select></div>').join('') +
      '<div class="flex" style="margin-top:6px"><button class="btn c sm" data-a="gaChoix" data-v="f|' + gi + '">+ ' + T('choix') + '</button><button class="btn c sm" data-a="gaRetirer" data-v="f|' + gi + '">🗑</button></div></div>').join('');
    const embs = S.cfg.emballages || [];
    return entete(a.id ? T('Plat') : T('Nouveau plat')) + '<div class="mb"><div class="form3">' + champ('ga-nom', T('Nom'), a.nom) + champ('ga-ar', T('Nom en arabe'), a.nom_ar, { dir:'rtl' }) + champ('ga-en', T('Nom en anglais'), a.nom_en) + '</div>' +
      '<div class="form3">' + champ('ga-prix', T('Prix (DA)'), a.prix, { type:'number' }) + champ('ga-cat', T('Catégorie'), a.cat, { select:S.carte.cats.map(c=>[c.id, c.nom]) }) + champ('ga-poste', T('Poste (vide = celui de la catégorie)'), a.poste || '', { select:[['', '—']].concat((S.cfg.postes || []).map(p=>[p.id, p.nom])) }) + '</div>' +
      '<div class="form3">' + champ('ga-prep', T('Temps de préparation (min)'), a.prep || '', { type:'number' }) + champ('ga-ordre', T('Ordre'), a.ordre, { type:'number' }) + champ('ga-stock', T('Portions restantes (vide = illimité)'), a.stock == null ? '' : a.stock, { type:'number' }) + '</div>' +
      champ('ga-desc', T('Description (tablette / site)'), a.desc) +
      '<p class="titre" style="margin-top:12px">⚠ ' + T('Allergènes') + '</p><div class="cats">' + Object.entries(S.ref.ALLERGENES).map(([k, t])=>'<span class="cat ' + ((a.allergenes || []).includes(k) ? 'on' : '') + '" data-a="gaAllerg" data-v="' + k + '">' + T(t) + '</span>').join('') + '</div>' +
      '<div class="form3" style="margin-top:6px"><div>' + chk('ga-actif', T('En vente'), a.actif !== false) + '</div><div>' + chk('ga-enligne', T('Visible pour les clients (tablette, QR, site)'), a.enLigne !== false) + '</div><div>' + chk('ga-fav', T('⭐ En haut de la liste'), a.favori) + '</div></div>' +
      (embs.length ? '<p class="titre" style="margin-top:10px">' + T('Emballages (vide = ceux de la catégorie)') + '</p><div class="form3">' + embs.map(e=>champ('ga-emb-' + e.id, esc(e.nom), ((a.emb || []).find(x=>x.id === e.id) || {}).q || '', { type:'number' })).join('') + '</div>' : '') +
      '<p class="titre" style="margin-top:14px">' + T('Suppléments et choix (sauce, demi-portion…)') + '</p>' + opts + '<button class="btn c sm" style="margin-top:6px" data-a="gaGroupe" data-v="o">+ ' + T('Groupe de choix') + '</button>' +
      '<p class="titre" style="margin-top:14px">' + T('Formule (box, menu : ce qui part en cuisine)') + '</p>' + form + '<button class="btn c sm" style="margin-top:6px" data-a="gaGroupe" data-v="f">+ ' + T('Élément de formule') + '</button></div>' +
      '<div class="mf">' + (a.id ? '<button class="btn c" data-a="gaSuppr">🗑</button>' : '') + '<button class="btn r g f1" data-a="gaOk">' + T('Enregistrer') + '</button></div>';
  };
  const lire = ()=>{
    const a = ui.a;
    Object.assign(a, { nom:v('ga-nom'), nom_ar:v('ga-ar'), nom_en:v('ga-en'), prix:num(v('ga-prix')), cat:v('ga-cat'), poste:v('ga-poste'), prep:num(v('ga-prep')), ordre:num(v('ga-ordre')),
      stock:v('ga-stock') === '' ? null : num(v('ga-stock')), desc:v('ga-desc'), actif:v('ga-actif'), enLigne:v('ga-enligne'), favori:v('ga-fav'),
      emb:(S.cfg.emballages || []).map(e=>({ id:e.id, q:Number(v('ga-emb-' + e.id)) || 0 })).filter(e=>e.q) });
    (a.options || []).forEach((g, gi)=>{ g.titre = v('go-t-' + gi); g.multi = v('go-m-' + gi); g.oblig = v('go-o-' + gi); g.choix.forEach((c, ci)=>{ c.n = v('go-c-' + gi + '-' + ci); c.n_ar = v('go-ca-' + gi + '-' + ci); c.sup = num(v('go-s-' + gi + '-' + ci)); }); });
    (a.formule || []).forEach((g, gi)=>{ g.titre = v('gf-t-' + gi); g.choix.forEach((c, ci)=>{ c.n = v('gf-c-' + gi + '-' + ci); c.poste = v('gf-p-' + gi + '-' + ci); }); });
  };
  const m = ouvrir(dessin(), 'large'); m.ga = ui; m.lire = lire; m.redessiner = ()=>{ lire(); majModale(dessin(), m); };
}
const mGa = ()=>PILE.find(x=>x.ga);
Object.assign(A, {
  gaAllerg(k){ const m = mGa(); m.lire(); const l = m.ga.a.allergenes || (m.ga.a.allergenes = []); const i = l.indexOf(k); if(i >= 0) l.splice(i, 1); else l.push(k); m.redessiner(); },
  gaGroupe(t){ const m = mGa(); m.lire(); if(t === 'o') (m.ga.a.options || (m.ga.a.options = [])).push({ titre:'', multi:false, oblig:false, choix:[{ n:'', sup:0 }, { n:'', sup:0 }] }); else (m.ga.a.formule || (m.ga.a.formule = [])).push({ titre:'', choix:[{ n:'', poste:'' }] }); m.redessiner(); },
  gaChoix(x){ const m = mGa(); m.lire(); const [t, gi] = x.split('|'); (t === 'o' ? m.ga.a.options : m.ga.a.formule)[Number(gi)].choix.push(t === 'o' ? { n:'', sup:0 } : { n:'', poste:'' }); m.redessiner(); },
  gaRetirer(x){ const m = mGa(); m.lire(); const [t, gi] = x.split('|'); (t === 'o' ? m.ga.a.options : m.ga.a.formule).splice(Number(gi), 1); m.redessiner(); },
  async gaOk(){ const m = mGa(); m.lire(); const r = await act('gestion/art', m.ga.a, T('Plat enregistré')); if(r && r.id) fermer(); },
  async gaSuppr(){ const m = mGa(); if(await confirmer(T('Retirer ce plat de la carte ?'), T('Retirer'), true) && await act('gestion/art', { id:m.ga.a.id, supprimer:true })) fermer(); }
});

/* ---------- plan de salle (2) : glisser les tables ---------- */
G.salle = ()=>{
  const ui = S.ui;
  if(!ui.plan) ui.plan = JSON.parse(JSON.stringify(S.cfg.salle || { zones:[], tables:[] }));
  const p = ui.plan, sel = ui.selT;
  const cases = p.tables.map((t, i)=>'<div class="tb libre' + (t.forme === 'rond' ? ' rond' : '') + (sel === i ? ' sel' : '') + '" data-i-t="' + i + '" style="left:' + (t.x / PLAN_L * 100) + '%;top:' + (t.y / PLAN_H * 100) + '%;width:' + (t.l / PLAN_L * 100) + '%;height:' + (t.h / PLAN_H * 100) + '%">' + esc(t.nom) + '<small>' + t.places + ' ' + T('pl.') + '</small><span class="poignee"></span></div>').join('');
  const t = sel != null ? p.tables[sel] : null;
  const fiche = t ? '<div class="bloc" style="border:2px solid var(--bleu)"><p class="titre">' + T('Table') + ' ' + esc(t.nom) + '</p><div class="form3">' + champ('gt-nom', T('Nom / numéro'), t.nom, { i:'gsNom' }) + champ('gt-pl', T('Places'), t.places, { type:'number', i:'gsPlaces' }) + champ('gt-zone', T('Salle / zone'), t.zone, { select:p.zones.map(z=>[z.id, z.nom]), c:'gsZoneT' }) + '</div>' +
      '<div class="flex" style="margin-top:8px">' + ['carre', 'rond', 'long'].map(f=>'<span class="cat ' + (t.forme === f ? 'on' : '') + '" data-a="gsForme" data-v="' + f + '">' + T({ carre:'Carrée', rond:'Ronde', long:'Longue' }[f]) + '</span>').join('') + '<span class="f1"></span><button class="btn c sm" data-a="gsDupliquer">⧉ ' + T('Copier') + '</button><button class="btn c sm" data-a="gsSuppr">🗑</button><button class="btn n sm" data-a="gsAppliquer">OK</button></div>' +
      '<p class="mut" style="margin:6px 0 0">' + T('N\'oubliez pas « Enregistrer » en haut pour garder les changements.') + '</p></div>' : '';
  const zonesEd = ui.zonesEd ? '<div class="bloc" style="border:2px solid var(--bleu)"><p class="titre">' + T('Salles / zones') + '</p>' + p.zones.map((z, i)=>'<div class="flex" style="margin-bottom:6px"><input class="f1" value="' + attr(z.nom) + '" data-i="gsZoneNom" data-v="' + i + '"><span class="mut">' + p.tables.filter(x=>x.zone === z.id).length + ' ' + T('tables') + '</span><button class="btn c sm" data-a="gsZoneSuppr" data-v="' + i + '">🗑</button></div>').join('') +
      '<div class="flex"><button class="btn c sm" data-a="gsZoneAjout">+ ' + T('Salle / zone') + '</button><span class="f1"></span><button class="btn n sm" data-a="gsZones">OK</button></div></div>' : '';
  return '<div class="bloc"><div class="lig wrap"><p class="titre" style="margin:0">' + T('Plan de salle : glissez les tables, tirez le rond bleu pour la taille') + '</p><div class="flex"><button class="btn c sm" data-a="gsAjout">+ ' + T('Table') + '</button><button class="btn c sm" data-a="gsZones">' + T('Salles / zones') + '</button><button class="btn c sm" data-a="gsAnnuler">↺</button><button class="btn r sm" data-a="gsPlanOk">' + T('Enregistrer') + '</button></div></div></div>' + zonesEd + fiche +
    (t ? '' : '<p class="mut">' + T('Touchez une table pour la renommer ou la modifier.') + '</p>') +
    '<div class="plan edit" id="plan-edit" style="min-height:420px;aspect-ratio:' + PLAN_L + '/' + PLAN_H + ';flex:none">' + cases + '</div>';
};
VUES.gestion.apres = ()=>{
  const plan = $('#plan-edit'); if(!plan) return;
  let drag = null;
  const pos = (e)=>{ const r = plan.getBoundingClientRect(); const p = e.touches ? e.touches[0] : e; return { x:(p.clientX - r.left) / r.width * PLAN_L, y:(p.clientY - r.top) / r.height * PLAN_H }; };
  const debut = (e)=>{
    const el = e.target.closest('[data-i-t]'); if(!el) return;
    const i = Number(el.dataset.iT), t = S.ui.plan.tables[i], p = pos(e);
    drag = { i, el, taille:e.target.classList.contains('poignee'), dx:p.x - t.x, dy:p.y - t.y, bouge:false };
    e.preventDefault();
  };
  const bouge = (e)=>{
    if(!drag) return; const t = S.ui.plan.tables[drag.i], p = pos(e); drag.bouge = true;
    const g = (n)=>Math.round(n / 10) * 10;
    if(drag.taille){ t.l = Math.max(50, g(p.x - t.x)); t.h = Math.max(50, g(p.y - t.y)); drag.el.style.width = (t.l / PLAN_L * 100) + '%'; drag.el.style.height = (t.h / PLAN_H * 100) + '%'; }
    else { t.x = Math.max(0, Math.min(PLAN_L - t.l, g(p.x - drag.dx))); t.y = Math.max(0, Math.min(PLAN_H - t.h, g(p.y - drag.dy))); drag.el.style.left = (t.x / PLAN_L * 100) + '%'; drag.el.style.top = (t.y / PLAN_H * 100) + '%'; }
    e.preventDefault();
  };
  const fin = ()=>{ if(!drag) return; const d = drag; drag = null; if(!d.bouge){ S.ui.selT = d.i; rendre(); } };
  plan.addEventListener('mousedown', debut); plan.addEventListener('touchstart', debut, { passive:false });
  plan.addEventListener('mousemove', bouge); plan.addEventListener('touchmove', bouge, { passive:false });
  plan.addEventListener('mouseup', fin); plan.addEventListener('touchend', fin); plan.addEventListener('mouseleave', fin);
};
Object.assign(A, {
  gsAjout(){ const p = S.ui.plan; const n = String(p.tables.reduce((m, t)=>Math.max(m, num(t.nom)), 0) + 1); p.tables.push({ id:n, nom:n, nouvelle:true, zone:(p.zones[0] || {}).id || 'salle', x:20, y:20, l:110, h:90, forme:'carre', places:4 }); S.ui.selT = p.tables.length - 1; rendre(); },
  gsForme(f){ const t = S.ui.plan.tables[S.ui.selT]; t.forme = f; if(f === 'long'){ t.l = Math.max(t.l, 220); } if(f === 'rond'){ t.h = t.l = Math.max(t.l, t.h); } rendre(); },
  gsNom(x){ const t = S.ui.plan.tables[S.ui.selT]; if(t){ if(t.ancien == null) t.ancien = t.id; t.nom = x.trim(); } },
  gsPlaces(x){ const t = S.ui.plan.tables[S.ui.selT]; if(t) t.places = num(x) || 4; },
  gsZoneT(x){ const t = S.ui.plan.tables[S.ui.selT]; if(t){ t.zone = x; rendre(); } },
  gsAppliquer(){ const t = S.ui.plan.tables[S.ui.selT]; if(t && !t.nom){ toast(T('Chaque table doit avoir un nom (numéro)'), true); return; } S.ui.selT = null; rendre(); },
  gsZoneNom(x, el){ const z = S.ui.plan.zones[Number(el.dataset.v)]; if(z) z.nom = x; },
  gsZoneAjout(){ S.ui.plan.zones.push({ id:'z' + Date.now().toString(36), nom:T('Nouvelle salle') }); rendre(); },
  gsZoneSuppr(i){ const p = S.ui.plan, z = p.zones[Number(i)]; if(p.zones.length < 2) return toast(T('Il faut au moins une salle'), true); p.zones.splice(Number(i), 1); p.tables.forEach(t=>{ if(t.zone === z.id) t.zone = p.zones[0].id; }); rendre(); },
  gsDupliquer(){ A.gsAppliquer(); const p = S.ui.plan, t = p.tables[p.tables.length - 1]; const n = String(p.tables.reduce((m, x)=>Math.max(m, num(x.nom)), 0) + 1); const c = Object.assign({}, t, { id:n, nom:n, nouvelle:true, ancien:undefined, x:Math.min(PLAN_L - t.l, t.x + t.l + 20) }); p.tables.push(c); S.ui.selT = p.tables.length - 1; rendre(); },
  gsSuppr(){ S.ui.plan.tables.splice(S.ui.selT, 1); S.ui.selT = null; rendre(); },
  gsAnnuler(){ S.ui.plan = null; S.ui.selT = null; rendre(); },
  gsZones(){ S.ui.zonesEd = !S.ui.zonesEd; S.ui.selT = null; rendre(); },
  async gsPlanOk(){ const r = await act('gestion/salle', S.ui.plan, T('Plan enregistré')); if(r && r.salle){ S.cfg = r; S.ui.plan = null; S.ui.selT = null; S.ui.zonesEd = false; rendre(); } }
});

/* ---------- QR des tables (34) et tablettes à table (33) ---------- */
G.qr = ()=>{
  const ui = S.ui;
  if(!ui.qrs){ api('gestion/qr', {}).then(l=>{ ui.qrs = l; rendre(); }).catch(e=>toast(e.message, true)); return '<div class="vide">' + T('Chargement…') + '</div>'; }
  const base = ((S.etat || {}).adresses || [location.hostname]).map(a=>'http://' + a + ':' + ((S.etat || {}).port || location.port))[0];
  return '<div class="bloc"><p class="titre">' + T('QR code sur chaque table') + '</p><p class="mut">' + T('Le client scanne avec son téléphone, connecté au Wi-Fi du resto, et commande depuis sa table. Imprimez et collez chaque QR sur sa table.') + '</p>' +
    '<div class="flex"><button class="btn r" data-a="qrImprimer">🖨 ' + T('Imprimer tous les QR') + '</button><span class="mut">' + T('Adresse') + ' : ' + esc(base) + '</span></div></div>' +
    '<div class="qrs">' + ui.qrs.map(q=>'<div class="bloc"><div>' + qrSvg(base + '/t/' + q.code) + '</div><b>' + T('Table') + ' ' + esc(q.nom) + '</b><div><button class="btn c sm" data-a="qrRefaire" data-v="' + attr(q.table) + '">↻ ' + T('Nouveau code') + '</button></div></div>').join('') + '</div>' +
    '<div class="bloc"><p class="titre">📱 ' + T('Tablette posée sur une table') + '</p><p class="mut">' + T('Sur la tablette : connectez-vous, menu de votre nom › « Tablette client », choisissez la table. Pour en sortir, un employé tape son code.') + '</p></div>';
};
function qrSvg(texte){
  try{ const q = qrcode(0, 'M'); q.addData(texte); q.make(); return q.createSvgTag({ cellSize:4, margin:2, scalable:true }); }catch(e){ return '<div class="mut">QR ?</div>'; }
}
Object.assign(A, {
  async qrRefaire(t){ if(!await confirmer(T('L\'ancien QR de cette table ne marchera plus. Continuer ?'))) return; S.ui.qrs = await api('gestion/qr', { refaire:true, table:t }); rendre(); },
  qrImprimer(){
    const base = ((S.etat || {}).adresses || [location.hostname]).map(a=>'http://' + a + ':' + ((S.etat || {}).port || location.port))[0];
    imprimerPage('<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:20px;font-family:Arial;color:#000">' + S.ui.qrs.map(q=>'<div style="border:2px solid #000;border-radius:16px;padding:14px;text-align:center;break-inside:avoid"><b style="font-size:20px">' + esc(S.cfg.resto.nom) + '</b><div style="width:200px;margin:8px auto">' + qrSvg(base + '/t/' + q.code) + '</div><div style="font-size:26px;font-weight:900">' + T('Table') + ' ' + esc(q.nom) + '</div><div>Scannez pour commander · امسح للطلب</div><div style="font-size:12px">Wi-Fi du restaurant</div></div>').join('') + '</div>');
  }
});

/* ---------- personnel et droits (4, 60, 32) ---------- */
G.personnel = ()=>{
  const ui = S.ui;
  if(!ui.staffL){ api('gestion/staff-liste', {}).then(l=>{ ui.staffL = l; rendre(); }).catch(e=>toast(e.message, true)); return '<div class="vide">' + T('Chargement…') + '</div>'; }
  return '<div class="bloc"><div class="lig"><p class="titre" style="margin:0">' + T('Personnel') + '</p><button class="btn r sm" data-a="gStaff">+ ' + T('Employé') + '</button></div><table><tr><th>' + T('Nom') + '</th><th>' + T('Rôle') + '</th><th class="masque-tel">' + T('Langue') + '</th><th class="masque-tel">' + T('Dernière connexion') + '</th><th></th></tr>' +
    ui.staffL.sort((a, b)=>(b.actif - a.actif) || a.nom.localeCompare(b.nom)).map(s=>'<tr style="' + (s.actif ? '' : 'opacity:.5') + '"><td><b>' + esc(s.nom) + '</b>' + (s.formation ? ' <span class="tag vi">🎓</span>' : '') + (s.pinProvisoire ? ' <span class="tag o">' + T('code provisoire') + '</span>' : '') + '</td><td>' + roleNom(s.role) + (s.poste ? ' · ' + esc(nomPoste(s.poste)) : '') + '</td><td class="masque-tel">' + esc((S.ref.LANGUES || {})[s.langue] || s.langue) + '</td><td class="masque-tel mut">' + (s.vuLe ? jourFr(s.vuLe.slice(0, 10)) + ' ' + hhmm(s.vuLe) : '—') + '</td><td class="d"><button class="btn c sm" data-a="gStaff" data-v="' + s.id + '">✎</button></td></tr>').join('') + '</table></div>';
};
const GEST_DROITS_UI = [['sopstock', '📦 SOP Stock'], ['depenses', '🧾 Dépenses'], ['pointage', '⏱️ Pointage et paie'], ['paie', '💵 Ma fiche de paie'], ['restopro', '📡 Tableau à distance'], ['achats', '🛒 Achats'], ['stocks', '📦 Stock par lieu'], ['planning', '🗓️ Modifier le planning'], ['haccp', '🧼 HACCP'], ['fiches', '📋 Fiches techniques']];
A.gStaff = (id)=>{
  const s0 = id ? JSON.parse(JSON.stringify(S.ui.staffL.find(x=>x.id === id))) : { nom:'', role:'serveur', langue:'fr', actif:true, droits:{} };
  const ui = { s:s0 };
  const dessin = ()=>{
    const s = ui.s, base = (S.ref.DROITS_ROLES || {})[s.role] || [];
    return entete(s.id ? '👥 ' + esc(s.nom) : T('Nouvel employé')) + '<div class="mb"><div class="grille" style="grid-template-columns:' + (estTel() ? '1fr' : '1fr 1fr') + '"><div>' +
      champ('gs-nom', T('Nom'), s.nom) + champ('gs-tel', T('Téléphone'), s.tel) +
      '<label class="l">' + T('Rôle') + '</label><div class="cats">' + Object.entries(S.ref.ROLES).map(([k])=>'<span class="cat ' + (s.role === k ? 'on' : '') + '" data-a="gsRole" data-v="' + k + '">' + roleNom(k) + '</span>').join('') + '</div>' +
      (s.role === 'cuisine' || s.role === 'responsable' ? '<label class="l">' + T('Poste cuisine') + '</label><div class="cats">' + [['', '—']].concat((S.cfg.postes || []).map(p=>[p.id, p.nom])).map(([k, t])=>'<span class="cat ' + ((s.poste || '') === k ? 'on' : '') + '" data-a="gsPoste" data-v="' + k + '">' + esc(t) + '</span>').join('') + '</div>' : '') +
      champ('gs-pin', s.id ? T('Nouveau code PIN (laisser vide = inchangé)') : T('Code PIN provisoire (4 à 6 chiffres)'), '', { type:'password', ph:'••••' }) +
      '<p class="mut">' + T('Un code donné ici est provisoire : l\'employé choisit le sien à sa prochaine connexion.') + '</p>' +
      chk('gs-actif', T('Actif (peut se connecter)'), s.actif !== false) + chk('gs-form', '🎓 ' + T('En formation (rien ne compte, rien ne part en cuisine)'), s.formation) + '</div>' +
      '<div><label class="l">' + T('Langue de l\'application') + '</label><div class="choix">' + Object.entries(S.ref.LANGUES).map(([k, t])=>'<div class="ch ' + (s.langue === k ? 'on' : '') + '" data-a="gsLangue" data-v="' + k + '">' + esc(t) + '</div>').join('') + '</div>' +
      '<p class="mut" style="margin-top:6px">' + T('Choisie ici par le gérant : quand l\'employé se connecte, tout s\'affiche dans cette langue.') + '</p>' +
      (s.role !== 'admin' ? '<p class="titre" style="margin-top:12px">' + T('Droits') + '</p>' + Object.entries(S.ref.DROITS).map(([k, t])=>{ const interdit = ((S.ref.DROITS_INTERDITS || {})[s.role] || []).includes(k); const val = !interdit && (s.droits && s.droits[k] != null ? s.droits[k] : base.includes(k)); return '<label class="ligne-chk"' + (interdit ? ' style="opacity:.55"' : '') + '><input type="checkbox" data-c="gsDroit" data-v="' + k + '" ' + (val ? 'checked' : '') + (interdit ? ' disabled' : '') + '><span class="f1">' + esc(T(t)) + '</span>' + (interdit ? '<span class="tag">' + T('jamais pour ce rôle') + '</span>' : s.droits && s.droits[k] != null && s.droits[k] !== base.includes(k) ? '<span class="tag o">' + T('modifié') + '</span>' : '') + '</label>'; }).join('') +
        champ('gs-rmax', T('Remise maximale (%) — vide = réglage général'), s.remiseMax == null ? '' : s.remiseMax, { type:'number' }) + (estGerant() ? blocLectureEmploye(s) : '') : '<p class="mut">' + T('Le gérant a tous les droits.') + '</p>') +
      '<p class="titre" style="margin-top:12px">' + T('Gestion (Stock, RH, Finances)') + '</p>' +
      (s.role !== 'admin' ? GEST_DROITS_UI.map(([k, t])=>{ const interdit = ((S.ref.GEST_INTERDITS || {})[s.role] || []).includes(k); return '<label class="ligne-chk"' + (interdit ? ' style="opacity:.55"' : '') + '><input type="checkbox" id="gs-g-' + k + '" ' + ((s.gest || {})[k] && !interdit ? 'checked' : '') + (interdit ? ' disabled' : '') + '><span class="f1">' + esc(T(t)) + '</span>' + (interdit ? '<span class="tag">' + T('jamais pour ce rôle') + '</span>' : '') + '</label>'; }).join('') : '') +
      champ('gs-emp', T('Code pointeuse (n° de l\'employé)'), (s.gest || {}).empCode || '', { type:'number' }) +
      '<p class="mut">' + T('Sert pour sa fiche de paie et ses accès SOP Stock.') + '</p>' +
      champ('gs-compte', T('Compte de gestion sur son téléphone (nom d\'utilisateur)'), (s.gest || {}).compte || '', { ph:'ex. : mejdoub' }) + '</div></div></div>' +
      '<div class="mf"><button class="btn r g f1" data-a="gsOk">' + T('Enregistrer') + '</button></div>';
  };
  const lire = ()=>{ const s = ui.s; s.gest = Object.assign({}, s.gest || {}); for(const [k] of GEST_DROITS_UI){ const c = v('gs-g-' + k); if(c !== undefined) s.gest[k] = c; } { const e = v('gs-emp'); if(e !== undefined) s.gest.empCode = e; } { const c = v('gs-compte'); if(c !== undefined) s.gest.compte = c; } s.nom = v('gs-nom'); s.tel = v('gs-tel'); s.actif = v('gs-actif'); s.formation = v('gs-form'); s.pinTape = v('gs-pin'); const r = v('gs-rmax'); if(r !== undefined) s.remiseMax = r === '' ? null : num(r); };
  const m = ouvrir(dessin(), 'large'); m.gs = ui; m.redessiner = ()=>{ lire(); majModale(dessin(), m); const p = $('#gs-pin'); if(p && ui.s.pinTape) p.value = ui.s.pinTape; }; m.lire = lire;
};
const mGs = ()=>PILE.find(x=>x.gs);
/* lot 2 : ce que voit cet employé (gérant seul) ; sans réglage ici, il voit ce que prévoit son rôle */
function blocLectureEmploye(s){
  const base = (S.cfg.lectureRoles || {})[s.role] || [];
  return '<p class="titre" style="margin-top:12px">👁 ' + T('Ce qu\'il voit') + '</p><p class="mut">' + T('Sans réglage ici, il voit ce que prévoit son rôle (Réglages › Qui voit quoi).') + '</p>' +
    Object.entries(S.ref.LECTURE || {}).map(([k, t])=>{ const val = s.lecture && s.lecture[k] != null ? s.lecture[k] : base.includes(k); return '<label class="ligne-chk"><input type="checkbox" data-c="gsLecture" data-v="' + k + '" ' + (val ? 'checked' : '') + '><span class="f1">' + esc(T(t)) + '</span>' + (s.lecture && s.lecture[k] != null && s.lecture[k] !== base.includes(k) ? '<span class="tag o">' + T('modifié') + '</span>' : '') + '</label>'; }).join('') +
    '<p class="mut">' + T('Règle fixe : celui qui compte un tiroir ne voit jamais le montant attendu de ce comptage.') + '</p>';
}
Object.assign(A, {
  gsRole(k){ const m = mGs(); m.ga = null; m.gs.s.role = k; m.gs.s.droits = {}; m.gs.s.lecture = {}; m.redessiner(); },
  gsLecture(val, el){ const m = mGs(); const s = m.gs.s; const base = ((S.cfg.lectureRoles || {})[s.role] || []).includes(el.dataset.v); s.lecture = s.lecture || {}; if(val === base) delete s.lecture[el.dataset.v]; else s.lecture[el.dataset.v] = val; m.redessiner(); },
  gsPoste(k){ const m = mGs(); m.gs.s.poste = k; m.redessiner(); },
  gsLangue(k){ const m = mGs(); m.gs.s.langue = k; m.redessiner(); },
  gsDroit(val, el){ const m = mGs(); const s = m.gs.s; const base = ((S.ref.DROITS_ROLES || {})[s.role] || []).includes(el.dataset.v); s.droits = s.droits || {}; if(val === base) delete s.droits[el.dataset.v]; else s.droits[el.dataset.v] = val; },
  async gsOk(){
    const m = mGs(); m.lire(); const s = m.gs.s;
    const r = await act('gestion/staff', { id:s.id, nom:s.nom, tel:s.tel, role:s.role, poste:s.poste || '', langue:s.langue, actif:s.actif, formation:s.formation, droits:s.droits, gest:s.gest || {}, remiseMax:s.remiseMax, pin:s.pinTape || undefined, lecture:estGerant() ? (s.lecture || {}) : undefined }, T('Employé enregistré'));
    if(r){ fermer(); S.ui.staffL = null; S.ui.rhL = null; if(s.id === S.moi.id) await recharger(true); rendre(); }
  }
});

/* ---------- lot 2 : qui voit quoi (gérant seul) ---------- */
const ROLES_LECTURE = ['responsable', 'caissier', 'serveur', 'cuisine'];
G.lecture = ()=>{
  const ui = S.ui; ui.lr = ui.lr || JSON.parse(JSON.stringify(S.cfg.lectureRoles || {}));
  const L = S.ref.LECTURE || {};
  return '<div class="bloc"><p class="titre">👁 ' + T('Qui voit quoi') + '</p><p class="mut">' + T('Cochez, pour chaque rôle, les informations que ses employés peuvent voir. Le serveur de la caisse n\'envoie jamais à un appareil une information non cochée. Pour un employé en particulier : RH › Accès › son nom › « Ce qu\'il voit ».') + '</p>' +
    '<div class="scroll"><table><tr><th>' + T('Information') + '</th><th class="d">' + T('Gérant') + '</th>' + ROLES_LECTURE.map(r=>'<th class="d">' + roleNom(r) + '</th>').join('') + '</tr>' +
    Object.entries(L).map(([b, t])=>'<tr><td>' + esc(T(t)) + '</td><td class="d">✓</td>' + ROLES_LECTURE.map(r=>'<td class="d"><input type="checkbox" data-c="glBloc" data-v="' + r + '|' + b + '" ' + ((ui.lr[r] || []).includes(b) ? 'checked' : '') + ' style="width:20px;height:20px"></td>').join('') + '</tr>').join('') + '</table></div>' +
    '<p class="mut">' + T('Règle fixe : celui qui compte un tiroir ne voit jamais le montant attendu de ce comptage.') + ' ' + T('Le gérant voit tout.') + ' ' + T('Chaque changement est noté dans l\'historique des actions (avant / après).') + '</p>' +
    '<div class="flex" style="justify-content:flex-end"><button class="btn c" data-a="glDefaut">' + T('Valeurs de départ') + '</button><button class="btn r g" data-a="glOk">' + T('Enregistrer') + '</button></div></div>';
};
Object.assign(A, {
  glBloc(val, el){ const [r, b] = el.dataset.v.split('|'); const l = S.ui.lr[r] = (S.ui.lr[r] || []).filter(x=>x !== b); if(val) l.push(b); },
  async glOk(){ const r = await sauverCfg({ lectureRoles:S.ui.lr }, T('Enregistré')); if(r) S.ui.lr = null; rendre(); },
  async glDefaut(){ if(!await confirmer(T('Remettre les valeurs de départ pour tous les rôles ?'))) return; S.ui.lr = JSON.parse(JSON.stringify(S.ref.LECTURE_ROLES || {})); rendre(); }
});

/* ---------- postes cuisine et bons papier ---------- */
G.postes = ()=>'<div class="bloc"><p class="titre">' + T('Postes de cuisine') + '</p><table><tr><th>' + T('Code') + '</th><th>' + T('Nom') + '</th><th>' + T('Nom en arabe') + '</th><th>' + T('Délai normal (min)') + '</th><th>' + T('Bon papier') + '</th></tr>' +
  (S.cfg.postes || []).map((p, i)=>'<tr><td><b>' + esc(p.id) + '</b></td><td><input id="gp-n-' + i + '" value="' + attr(p.nom) + '"></td><td><input id="gp-a-' + i + '" dir="rtl" value="' + attr(p.nom_ar || '') + '"></td><td><input id="gp-d-' + i + '" type="number" value="' + p.delai + '"></td><td><input type="checkbox" id="gp-b-' + i + '" ' + ((S.cfg.bonsPapier || {})[p.id] ? 'checked' : '') + '></td></tr>').join('') + '</table>' +
  '<p class="mut">' + T('Le délai sert aux couleurs des écrans cuisine (vert, orange, rouge). Pour l\'heure annoncée au client, la caisse prend le temps de préparation de chaque plat (Carte) ; le délai du poste sert seulement quand le plat n\'en a pas. « Bon papier » : imprimer aussi un bon pour ce poste.') + '</p>' +
  '<div class="flex" style="justify-content:flex-end"><button class="btn c" data-a="gpAjout">+ ' + T('Poste') + '</button><button class="btn r" data-a="gpOk">' + T('Enregistrer') + '</button></div></div>' + G.delaisGerant();
/* lot 4 : priorité par canal et alerte de retard au gérant (réglages du gérant seul) */
G.delaisGerant = ()=>{
  if(S.moi.role !== 'admin') return '';
  const d = Object.assign({ priorite:['salle', 'emporter', 'livraison'], seuilGerant:15, oublisAlerte:2 }, S.cfg.delais || {});
  const p = S.ui.prio || (S.ui.prio = d.priorite.slice());
  const nom = { salle:'🍽 ' + T('Sur place'), emporter:'🛍 ' + T('À emporter'), livraison:'🛵 ' + T('Livraison') };
  return '<div class="bloc"><p class="titre">⏱ ' + T('Temps d\'attente : priorité par canal') + '</p>' +
    '<p class="mut">' + T('Ordre dans lequel la cuisine sert les canaux quand il y a de l\'attente. Il compte dans l\'heure annoncée au client et dans l\'ordre des bons sur les écrans cuisine.') + '</p>' +
    p.map((k, i)=>'<div class="lig" style="padding:4px 0"><span><b>' + (i + 1) + '.</b> ' + nom[k] + '</span><span>' + (i ? '<button class="btn c sm" data-a="prioMonter" data-v="' + i + '">▲</button>' : '') + '</span></div>').join('') +
    '<div style="margin-top:10px"><label class="l">' + T('Alerte au gérant quand une commande dépasse l\'heure promise de (minutes)') + '</label><input id="gd-seuil" type="number" min="1" value="' + d.seuilGerant + '"></div>' +
    '<div style="margin-top:10px"><label class="l">' + T('Alerte au responsable quand un cuisinier oublie « prêt » plus de (fois par jour)') + '</label><input id="gd-oublis" type="number" min="0" value="' + d.oublisAlerte + '"></div>' +   // lot 5
    '<div class="flex" style="justify-content:flex-end;margin-top:8px"><button class="btn r" data-a="delaisOk">' + T('Enregistrer') + '</button></div></div>';
};
Object.assign(A, {
  async gpAjout(){ const id = await demanderTexte(T('Code du poste (sans espace)'), { placeholder:'dessert' }); if(!id) return; const p = (S.cfg.postes || []).concat([{ id:id.toLowerCase().replace(/\W+/g, ''), nom:id, delai:10 }]); await sauverCfg({ postes:p }); },
  prioMonter(i){ i = Number(i); const p = S.ui.prio; [p[i - 1], p[i]] = [p[i], p[i - 1]]; rendre(); },
  async delaisOk(){ const r = await sauverCfg({ delais:{ priorite:S.ui.prio, seuilGerant:num(v('gd-seuil')), oublisAlerte:num(v('gd-oublis')) } }, T('Enregistré')); if(r) S.ui.prio = null; rendre(); },
  async gpOk(){ const bp = {}; const p = (S.cfg.postes || []).map((x, i)=>{ bp[x.id] = v('gp-b-' + i); return { id:x.id, nom:v('gp-n-' + i), nom_ar:v('gp-a-' + i), delai:num(v('gp-d-' + i)) }; }); await sauverCfg({ postes:p, bonsPapier:bp }); }
});

/* ---------- imprimantes ---------- */
G.imprimantes = ()=>{
  const e = (S.etat || {}).impression || {};
  const roles = [['caisse', T('Caisse (tickets, Z)')], ['caisse-salle', T('Caisse 1 : tickets et tiroir')], ['caisse-comptoir', T('Caisse 2 : tickets et tiroir')]].concat((S.cfg.postes || []).map(p=>[p.id, p.nom]));
  const l = (S.cfg.imprimantes || []).map((i, k)=>{ const st = (e.etat || {})[i.id]; return '<div class="bloc"><div class="lig"><b>🖨 ' + esc(i.nom) + '</b>' + (st ? '<span class="tag ' + (st.ok ? 'v' : 'r') + '">' + (st.ok ? '✓ OK' : esc(st.err)) + '</span>' : '') + '</div>' +
    '<div class="form3">' + champ('gi-nom-' + k, T('Nom'), i.nom) + champ('gi-type-' + k, T('Branchement'), i.type, { select:[['reseau', T('Réseau (câble / Wi-Fi)')], ['windows', T('USB (imprimante Windows)')]] }) + champ('gi-larg-' + k, T('Largeur'), i.largeur, { select:[[48, '80 mm'], [42, '80 mm (police B)'], [32, '58 mm']] }) + '</div>' +
    '<div class="form3">' + champ('gi-ip-' + k, T('Adresse IP'), i.ip, { ph:'192.168.1.61' }) + champ('gi-port-' + k, T('Port'), i.port || 9100, { type:'number' }) + champ('gi-win-' + k, T('Nom dans Windows'), i.nomWindows, { ph:'XP-80C' }) + '</div>' +
    '<p class="titre" style="margin-top:8px">' + T('Imprime pour') + '</p><div class="cats">' + roles.map(([r, t])=>'<label class="cat"><input type="checkbox" id="gi-r-' + k + '-' + r + '" ' + ((i.roles || []).includes(r) ? 'checked' : '') + ' style="width:16px;height:16px;vertical-align:middle"> ' + esc(t) + '</label>').join('') + '</div>' +
    chk('gi-ar-' + k, T('Bons en arabe (imprimés en image)'), i.arabe) +
    '<div class="flex" style="margin-top:8px"><button class="btn c sm" data-a="giTest" data-v="' + i.id + '">' + T('Imprimer un test') + '</button><button class="btn c sm" data-a="giVerif" data-v="' + i.id + '">' + T('Vérifier') + '</button><span class="f1"></span><button class="btn c sm" data-a="giSuppr" data-v="' + k + '">🗑</button></div></div>'; }).join('');
  const file = (e.file || []);
  return '<div class="lig"><p class="mut">' + T('Les bons non imprimés (imprimante éteinte) sont gardés et réessayés toutes les 5 secondes.') + '</p><div class="flex"><button class="btn c" data-a="giWindows">' + T('Imprimantes Windows') + '</button><button class="btn c" data-a="giAjout">+ ' + T('Imprimante') + '</button><button class="btn r" data-a="giOk">' + T('Enregistrer') + '</button></div></div>' + l +
    (file.length ? '<div class="bloc"><p class="titre">' + T('En attente d\'impression') + '</p>' + file.map(j=>'<div class="lig"><span>' + esc(j.titre) + ' · ' + esc(j.err) + ' (' + j.essais + ')</span><button class="btn c sm" data-a="giAnnulerJob" data-v="' + j.id + '">✕</button></div>').join('') + '</div>' : '');
};
const lireImps = ()=>(S.cfg.imprimantes || []).map((i, k)=>({ id:i.id, nom:v('gi-nom-' + k), type:v('gi-type-' + k), largeur:num(v('gi-larg-' + k)), ip:v('gi-ip-' + k), port:num(v('gi-port-' + k)), nomWindows:v('gi-win-' + k),
  roles:[['caisse'], ['caisse-salle'], ['caisse-comptoir']].concat((S.cfg.postes || []).map(p=>[p.id])).map(([r])=>r).filter(r=>v('gi-r-' + k + '-' + r)), arabe:v('gi-ar-' + k) }));
Object.assign(A, {
  async giAjout(){ await sauverCfg({ imprimantes:lireImps().concat([{ nom:T('Nouvelle imprimante'), type:'reseau', ip:'', port:9100, largeur:48, roles:[] }]) }); },
  async giSuppr(k){ if(!await confirmer(T('Retirer cette imprimante ?'), T('Retirer'), true)) return; const l = lireImps(); l.splice(Number(k), 1); await sauverCfg({ imprimantes:l }); },
  async giOk(){ await sauverCfg({ imprimantes:lireImps() }); },
  async giTest(id){ await A.giOk(); await act('gestion/test-imprimante', { id }, T('Test envoyé')); },
  async giVerif(id){ try{ const r = await api('gestion/verifier-imprimante', { id }); toast(r.ok ? '✓ ' + T('L\'imprimante répond') : '✕ ' + T(r.err), !r.ok); }catch(e){ toast(e.message, true); } },
  async giWindows(){ try{ const l = await api('gestion/imprimantes-windows', {}); ouvrir(entete(T('Imprimantes installées dans Windows')) + '<div class="mb">' + (l.length ? l.map(n=>'<div class="carte-ligne"><b class="f1">' + esc(n) + '</b></div>').join('') : '<div class="mut">' + T('Aucune (ou ce n\'est pas un PC Windows)') + '</div>') + '</div>'); }catch(e){ toast(e.message, true); } },
  async giAnnulerJob(id){ await act('gestion/annuler-impression', { id }); }
});

/* ---------- zones et livreurs (7) ---------- */
G.livraison = ()=>'<div class="bloc"><p class="titre">' + T('Zones de livraison') + '</p><table><tr><th>' + T('Zone') + '</th><th>' + T('Prix (DA)') + '</th><th>' + T('Temps de trajet (min)') + '</th><th></th></tr>' +
  (S.cfg.zones || []).map((z, i)=>'<tr><td><input id="gz-n-' + i + '" value="' + attr(z.nom) + '"></td><td><input id="gz-p-' + i + '" type="number" value="' + z.prix + '"></td><td><input id="gz-d-' + i + '" type="number" value="' + (z.delai || '') + '"></td><td><button class="btn c sm" data-a="gzSuppr" data-v="' + i + '">🗑</button></td></tr>').join('') + '</table>' +
  champ('gz-def', T('Frais de livraison sans zone'), S.cfg.fraisLivraison, { type:'number' }) +
  '<div class="flex" style="margin-top:8px;justify-content:flex-end"><button class="btn c" data-a="gzAjout">+ ' + T('Zone') + '</button><button class="btn r" data-a="gzOk">' + T('Enregistrer') + '</button></div></div>' +
  '<div class="bloc"><div class="lig"><p class="titre" style="margin:0">' + T('Livreurs') + '</p><button class="btn c sm" data-a="livreurNouveau">+ ' + T('Livreur') + '</button></div>' + (S.livreurs || []).map(l=>'<div class="carte-ligne"><b class="f1">🛵 ' + esc(l.nom) + '</b><span class="mut">' + esc(l.tel) + (l.parCourse ? ' · ' + money(l.parCourse) + ' / ' + T('course') : '') + '</span><button class="btn c sm" data-a="glvLien" data-v="' + l.id + '">📱 ' + T('Application') + '</button><button class="btn c sm" data-a="glvCourse" data-v="' + l.id + '">' + T('Prix de la course') + '</button><button class="btn c sm" data-a="glvRetirer" data-v="' + l.id + '">' + T('Retirer') + '</button></div>').join('') +
  '<div class="mut" style="margin-top:6px">' + T('Chaque livreur a son lien personnel : sur son téléphone il voit ses livraisons du jour, appelle le client, ouvre l\'adresse sur la carte et marque « livré ». Il faut internet sur le PC de la caisse.') + '</div></div>';
const LIEN_LIVREUR = 'https://by-allosushi.github.io/allo-sushi-gestion/livreur.html#';
const lireZones = ()=>(S.cfg.zones || []).map((z, i)=>({ id:z.id, nom:v('gz-n-' + i), prix:num(v('gz-p-' + i)), delai:num(v('gz-d-' + i)) }));
Object.assign(A, {
  async gzAjout(){ await sauverCfg({ zones:lireZones().concat([{ nom:T('Nouvelle zone'), prix:200 }]) }); },
  async gzSuppr(i){ const z = lireZones(); z.splice(Number(i), 1); await sauverCfg({ zones:z }); },
  async gzOk(){ await sauverCfg({ zones:lireZones(), fraisLivraison:num(v('gz-def')) }); },
  async glvLien(id, nouveau){
    try{
      if(nouveau){ if(!await confirmer(T('L\'ancien lien ne marchera plus. Continuer ?'))) return; const l = (S.livreurs || []).find(x=>x.id === id); await api('livreurs/enregistrer', Object.assign({}, l, { nouveauLien:true })); fermer(); }
      const r = await api('livreurs/lien', { id }), url = LIEN_LIVREUR + r.jeton;
      let tel = String(r.tel || '').replace(/\D/g, ''); if(tel.startsWith('0')) tel = '213' + tel.slice(1);
      const msg = T('Bonjour {n}, voici ton application de livraison Allo Sushi. Ouvre ce lien et ajoute-le sur l\'écran d\'accueil :', { n:r.nom }) + ' ' + url;
      ouvrir(entete('📱 ' + T('Application du livreur') + ' · ' + esc(r.nom), T('Lien personnel : ne le donnez qu\'à ce livreur')) + '<div class="mb"><input readonly value="' + attr(url) + '" onclick="this.select()" style="width:100%">' +
        '<div class="flex" style="margin-top:10px;gap:8px;flex-wrap:wrap">' + (tel ? '<a class="btn v" target="_blank" href="https://wa.me/' + tel + '?text=' + encodeURIComponent(msg) + '">📲 ' + T('Envoyer par WhatsApp') + '</a>' : '') +
        '<button class="btn c" data-a="glvCopier" data-v="' + attr(url) + '">📋 ' + T('Copier') + '</button><button class="btn c" data-a="glvNouveau" data-v="' + id + '">🔄 ' + T('Nouveau lien (téléphone perdu)') + '</button></div></div>');
    }catch(e){ toast(e.message, true); }
  },
  glvNouveau(id){ A.glvLien(id, true); },
  glvCopier(u){ try{ navigator.clipboard.writeText(u); toast(T('Copié')); }catch(e){} },
  async glvCourse(id){
    const l = (S.livreurs || []).find(x=>x.id === id); if(!l) return;
    const v = await demanderTexte(T('Prix payé au livreur par course (DA)'), { placeholder:'200', type:'number', valeur:String(l.parCourse || '') }); if(v == null) return;
    await act('livreurs/enregistrer', Object.assign({}, l, { parCourse:num(v) }), T('Enregistré'));
  },
  async glvRetirer(id){ const l = (S.livreurs || []).find(x=>x.id === id); if(await confirmer(T('Retirer {n} ?', { n:esc(l.nom) }))) await act('livreurs/enregistrer', Object.assign({}, l, { actif:false })); }
});

/* ---------- promos, happy hour, bons cadeaux (23, 24) ---------- */
G.promos = ()=>{
  const ui = S.ui;
  if(!ui.promos){ api('promos/liste', {}).then(l=>{ ui.promos = l; rendre(); }).catch(()=>{}); api('bons/liste', {}).then(l=>{ ui.bons = l; rendre(); }).catch(()=>{}); ui.promos = []; }
  const J = ['D', 'L', 'Ma', 'Me', 'J', 'V', 'S'];
  // lot 6 (G3) : cumul avec une promotion (happy hour, plat du jour) — réglage du gérant seul ; par défaut, pas de cumul
  const cu = S.cfg.cumulPromos || {};
  const cumul = S.moi.role === 'admin' ? '<div class="bloc"><p class="titre">🔗 ' + T('Cumul des promotions') + '</p><p class="mut">' + T('Par défaut, un plat déjà en promotion (happy hour, plat du jour) ne reçoit pas en plus une remise de la commande : elle porte seulement sur les autres plats. Cochez pour autoriser le cumul.') + '</p>' +
    chk('gcu-code', T('Code promo cumulable avec une promotion'), !!cu.code) + chk('gcu-manuelle', T('Remise manuelle cumulable avec une promotion'), !!cu.manuelle) + chk('gcu-points', T('Points de fidélité cumulables avec une promotion'), !!cu.points) +
    '<div class="flex" style="margin-top:8px;justify-content:flex-end"><button class="btn r" data-a="gcuOk">' + T('Enregistrer') + '</button></div></div>' : '';
  return cumul + '<div class="bloc"><p class="titre">🍹 ' + T('Happy hour et menus à heure fixe') + '</p>' + (S.cfg.happyHours || []).map((h, i)=>'<div class="bloc" style="margin-top:8px"><div class="form3">' + champ('gh-n-' + i, T('Nom'), h.nom) + champ('gh-d-' + i, T('De'), h.debut, { type:'time' }) + champ('gh-f-' + i, T('À'), h.fin, { type:'time' }) + '</div>' +
    '<div class="form3">' + champ('gh-p-' + i, T('Réduction (%)'), h.pct, { type:'number' }) + '<div><label class="l">' + T('Jours (vide = tous)') + '</label><div class="cats">' + J.map((j, d)=>'<label class="cat"><input type="checkbox" id="gh-j-' + i + '-' + d + '" ' + ((h.jours || []).includes(d) ? 'checked' : '') + ' style="width:14px;height:14px"> ' + T(j) + '</label>').join('') + '</div></div><div>' + chk('gh-a-' + i, T('Actif'), h.actif !== false) + '</div></div>' +
    '<label class="l">' + T('Catégories concernées (vide = toute la carte)') + '</label><div class="cats">' + S.carte.cats.map(c=>'<label class="cat"><input type="checkbox" id="gh-c-' + i + '-' + c.id + '" ' + ((h.cats || []).includes(c.id) ? 'checked' : '') + ' style="width:14px;height:14px"> ' + esc(c.nom) + '</label>').join('') + '</div>' +
    '<button class="btn c sm" style="margin-top:6px" data-a="ghSuppr" data-v="' + i + '">🗑</button></div>').join('') +
    '<div class="flex" style="margin-top:8px;justify-content:flex-end"><button class="btn c" data-a="ghAjout">+ ' + T('Happy hour') + '</button><button class="btn r" data-a="ghOk">' + T('Enregistrer') + '</button></div></div>' +
    '<div class="bloc"><div class="lig"><p class="titre" style="margin:0">🏷 ' + T('Codes promo') + '</p><button class="btn c sm" data-a="gpromo">+ ' + T('Code') + '</button></div><table><tr><th>' + T('Code') + '</th><th>' + T('Réduction') + '</th><th>' + T('Valable') + '</th><th>' + T('Utilisé') + '</th><th></th></tr>' +
    (ui.promos || []).map(p=>'<tr><td><b>' + esc(p.code) + '</b><div class="mut">' + esc(p.nom || '') + '</div></td><td>' + (p.type === 'pct' ? p.val + ' %' : money(p.val)) + '</td><td class="mut">' + (p.debut ? jourFr(p.debut) : '…') + ' → ' + (p.fin ? jourFr(p.fin) : '…') + '</td><td>' + (p.utilise || 0) + (p.max ? ' / ' + p.max : '') + '</td><td><button class="btn c sm" data-a="gpromo" data-v="' + attr(p.code) + '">✎</button></td></tr>').join('') + '</table></div>' +
    '<div class="bloc"><p class="titre">🎁 ' + T('Bons cadeaux vendus') + '</p><table><tr><th>' + T('Code') + '</th><th>' + T('Pour') + '</th><th class="d">' + T('Montant') + '</th><th class="d">' + T('Reste') + '</th></tr>' + (ui.bons || []).slice(0, 50).map(b=>'<tr><td><b>' + esc(b.code) + '</b></td><td>' + esc(b.pour || '') + '</td><td class="d">' + money(b.montant) + '</td><td class="d">' + money(b.solde) + '</td></tr>').join('') + '</table></div>';
};
const lireHH = ()=>(S.cfg.happyHours || []).map((h, i)=>({ id:h.id, nom:v('gh-n-' + i), debut:v('gh-d-' + i), fin:v('gh-f-' + i), pct:num(v('gh-p-' + i)), actif:v('gh-a-' + i),
  jours:[0, 1, 2, 3, 4, 5, 6].filter(d=>v('gh-j-' + i + '-' + d)), cats:S.carte.cats.map(c=>c.id).filter(c=>v('gh-c-' + i + '-' + c)) }));
Object.assign(A, {
  async ghAjout(){ await sauverCfg({ happyHours:lireHH().concat([{ nom:'Happy hour', debut:'17:00', fin:'19:00', pct:20, actif:false }]) }); },
  async ghSuppr(i){ const l = lireHH(); l.splice(Number(i), 1); await sauverCfg({ happyHours:l }); },
  async ghOk(){ await sauverCfg({ happyHours:lireHH() }); },
  async gcuOk(){ await sauverCfg({ cumulPromos:{ code:!!v('gcu-code'), manuelle:!!v('gcu-manuelle'), points:!!v('gcu-points') } }); },   // lot 6
  gpromo(code){
    const p = (S.ui.promos || []).find(x=>x.code === code) || { code:'', type:'pct', val:10, actif:true };
    ouvrir(entete('🏷 ' + T('Code promo')) + '<div class="mb"><div class="form3">' + champ('gpr-code', T('Code'), p.code) + champ('gpr-type', T('Type'), p.type, { select:[['pct', '%'], ['montant', T('DA')]] }) + champ('gpr-val', T('Valeur'), p.val, { type:'number' }) + '</div>' +
      '<div class="form3">' + champ('gpr-deb', T('À partir du'), p.debut, { type:'date' }) + champ('gpr-fin', T('Jusqu\'au'), p.fin, { type:'date' }) + champ('gpr-max', T('Nombre d\'utilisations (0 = illimité)'), p.max || 0, { type:'number' }) + '</div>' +
      '<div class="form2">' + champ('gpr-mini', T('Commande minimum (DA)'), p.mini || 0, { type:'number' }) + champ('gpr-nom', T('Nom (ex. Instagram décembre)'), p.nom) + '</div>' + chk('gpr-actif', T('Actif'), p.actif !== false) + '</div>' +
      '<div class="mf">' + (p.code ? '<button class="btn c" data-a="gpromoSuppr" data-v="' + attr(p.code) + '">🗑</button>' : '') + '<button class="btn r g f1" data-a="gpromoOk">' + T('Enregistrer') + '</button></div>');
  },
  async gpromoOk(){ const r = await act('promos/enregistrer', { code:v('gpr-code'), type:v('gpr-type'), val:num(v('gpr-val')), debut:v('gpr-deb'), fin:v('gpr-fin'), max:num(v('gpr-max')), mini:num(v('gpr-mini')), nom:v('gpr-nom'), actif:v('gpr-actif') }, T('Enregistré')); if(r){ S.ui.promos = r; fermer(); rendre(); } },
  async gpromoSuppr(code){ const r = await act('promos/enregistrer', { code, val:1, supprimer:true }); if(r){ S.ui.promos = r; fermer(); rendre(); } }
});

/* ---------- fidélité (25) et objectifs (45) ---------- */
G.fidelite = ()=>{
  const f = S.cfg.fidelite || {}, o = S.cfg.objectifs || {};
  const J = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
  return '<div class="bloc"><p class="titre">⭐ ' + T('Fidélité') + '</p>' + chk('gf-actif', T('Activer les points fidélité'), f.actif) + '<div class="form3">' + champ('gf-da', T('1 point tous les … DA'), f.daParPoint, { type:'number' }) + champ('gf-seuil', T('Points pour une récompense'), f.seuil, { type:'number' }) + champ('gf-val', T('Récompense (DA de remise)'), f.valeur, { type:'number' }) + '</div>' +
    '<p class="mut">' + T('Exemple : 1 point / 100 DA, 100 points = 500 DA de remise. Les points se gagnent avec le numéro de téléphone du client.') + '</p></div>' +
    (voit('chiffre') ? '<div class="bloc"><p class="titre">🎯 ' + T('Objectif de chiffre par jour') + '</p><p class="mut">' + T('L\'équipe ne voit que le pourcentage atteint, jamais le montant.') + '</p><div class="form3">' + J.map((j, d)=>champ('go-' + d, T(j), o[d] || '', { type:'number', ph:'DA' })).join('') + '</div></div>' : '') +
    '<div class="flex" style="justify-content:flex-end"><button class="btn r g" data-a="gFidOk">' + T('Enregistrer') + '</button></div>';
};
A.gFidOk = async ()=>{ const o = {}; for(let d = 0; d < 7; d++) o[d] = num(v('go-' + d)); await sauverCfg(Object.assign({ fidelite:{ actif:v('gf-actif'), daParPoint:num(v('gf-da')), seuil:num(v('gf-seuil')), valeur:num(v('gf-val')) } }, voit('chiffre') ? { objectifs:o } : {})); };

/* ---------- commandes des clients (36, 59) ---------- */
G.enligne = ()=>{
  const e = S.cfg.enligne || {};
  const sel = (k)=>champ('ge-' + k, T({ tablette:'Tablette posée sur la table', qr:'QR code de la table', site:'Site internet' }[k]), e[k], { select:[['direct', T('Envoi direct en cuisine')], ['validation', T('Validation par le serveur / la caisse')], ['appel', T('Appel de confirmation au client')]] });
  return '<div class="bloc"><p class="titre">📥 ' + T('Quand un client commande lui-même') + '</p><div class="form3">' + sel('tablette') + sel('qr') + sel('site') + '</div>' +
    champ('ge-msg', T('Message quand les commandes sont arrêtées'), e.messageFerme) +
    '<div class="lig" style="margin-top:12px"><span>' + (e.ouvert !== false ? '🟢 ' + T('Les clients peuvent commander') : '🔴 ' + T('Commandes clients arrêtées')) + '</span><button class="btn ' + (e.ouvert !== false ? 'c' : 'v') + '" data-a="arretEnLigne">' + (e.ouvert !== false ? T('Arrêter en 1 clic') : T('Rouvrir')) + '</button></div>' +
    '<div class="flex" style="justify-content:flex-end;margin-top:10px"><button class="btn r" data-a="geOk">' + T('Enregistrer') + '</button></div></div>' +
    '<div class="bloc"><p class="titre">🌐 ' + T('Site internet') + '</p><p class="mut">' + T('Les commandes du site arrivent par Firebase quand il y a internet (réglage « Internet / Firebase »). Le site lit la carte et l\'état (ouvert, épuisés) envoyés par la caisse.') + '</p></div>';
};
A.geOk = async ()=>{ await sauverCfg({ enligne:{ tablette:v('ge-tablette'), qr:v('ge-qr'), site:v('ge-site'), messageFerme:v('ge-msg') } }); };

/* ---------- check-list, frigos, emballages, notes rapides (54, 55, 11) ---------- */
G.service = ()=>'<div class="bloc"><p class="titre">✅ ' + T('Check-list d\'ouverture (une ligne par point)') + '</p><textarea id="gsv-chk" rows="6">' + esc((S.cfg.checklist || []).join('\n')) + '</textarea></div>' +
  '<div class="bloc"><p class="titre">🌡 ' + T('Frigos et congélateurs') + '</p><table><tr><th>' + T('Nom') + '</th><th>Min °C</th><th>Max °C</th></tr>' + (S.cfg.frigos || []).concat([{ nom:'', min:0, max:4 }]).map((f, i)=>'<tr><td><input id="gsv-fn-' + i + '" value="' + attr(f.nom) + '" placeholder="' + attr(T('Nouveau')) + '"></td><td><input id="gsv-fmin-' + i + '" type="number" value="' + f.min + '"></td><td><input id="gsv-fmax-' + i + '" type="number" value="' + f.max + '"></td></tr>').join('') + '</table></div>' +
  '<div class="bloc"><p class="titre">📦 ' + T('Emballages suivis (un par ligne)') + '</p><textarea id="gsv-emb" rows="5">' + esc((S.cfg.emballages || []).map(e=>e.nom).join('\n')) + '</textarea><p class="mut">' + T('Ensuite, dans la carte, indiquez combien chaque plat en utilise.') + '</p></div>' +
  '<div class="bloc"><p class="titre">✎ ' + T('Notes rapides pour la cuisine (une par ligne)') + '</p><textarea id="gsv-notes" rows="5">' + esc((S.cfg.notesRapides || []).join('\n')) + '</textarea></div>' +
  '<div class="flex" style="justify-content:flex-end"><button class="btn r g" data-a="gsvOk">' + T('Enregistrer') + '</button></div>';
A.gsvOk = async ()=>{
  const lignes = (id)=>v(id).split('\n').map(x=>x.trim()).filter(Boolean);
  const frigos = (S.cfg.frigos || []).concat([{}]).map((f, i)=>({ nom:v('gsv-fn-' + i), min:Number(v('gsv-fmin-' + i)), max:Number(v('gsv-fmax-' + i)) })).filter(f=>f.nom);
  const anc = S.cfg.emballages || [];
  const emballages = lignes('gsv-emb').map(nom=>{ const e = anc.find(x=>x.nom === nom); return { id:e ? e.id : nom.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 16) || 'e' + Date.now(), nom }; });
  await sauverCfg({ checklist:lignes('gsv-chk'), frigos, emballages, notesRapides:lignes('gsv-notes') });
};

/* ---------- internet / Firebase (31) ---------- */
G.synchro = ()=>{
  const s = S.cfg.sync || {}, e = (S.etat || {}).sync || {};
  return '<div class="bloc"><p class="titre">☁️ ' + T('Envoi vers l\'application de gestion (Firebase)') + '</p>' + chk('gsy-actif', T('Envoyer les ventes, le rapport et l\'état de la caisse'), s.actif) +
    '<div class="form2">' + champ('gsy-email', T('Compte de la caisse (e-mail)'), s.email, { ph:'caisse-pc@…' }) + champ('gsy-mdp', T('Mot de passe') + (s.aMotdepasse ? ' (' + T('déjà enregistré') + ')' : ''), '', { type:'password' }) + '</div>' +
    '<div class="form2">' + champ('gsy-projet', T('Projet Firebase'), s.projet || 'allo-sushi-project') + champ('gsy-key', T('Clé API (vide = celle du site)'), s.apiKey) + '</div>' +
    '<p class="mut">' + T('Ce compte se crée dans l\'application de gestion : Utilisateurs › « Compte de la caisse maison (PC) ».') + '</p>' +
    '<div class="lig" style="margin-top:10px"><span>' + (e.enLigne === true ? '🟢 ' + T('Connecté') + ' · ' + hhmm(e.dernier) : e.enLigne === false ? '🔴 ' + esc(e.err || T('Hors ligne')) : '—') + ' · ' + (e.enAttente || 0) + ' ' + T('en attente') + '</span><div class="flex"><button class="btn c" data-a="gsySync">↻ ' + T('Envoyer maintenant') + '</button><button class="btn r" data-a="gsyOk">' + T('Enregistrer') + '</button></div></div></div>';
};
Object.assign(A, {
  async gsyOk(){ const corps = { actif:v('gsy-actif'), email:v('gsy-email'), projet:v('gsy-projet'), apiKey:v('gsy-key') }; if(v('gsy-mdp')) corps.motdepasse = v('gsy-mdp'); await sauverCfg({ sync:corps }); },
  async gsySync(){ await act('gestion/sync-maintenant', {}, T('Envoi lancé')); }
});

/* ---------- sauvegarde (18, 13) ---------- */
G.sauvegarde = ()=>{
  const ui = S.ui;
  if(!ui.usb){ ui.usb = []; api('gestion/usb', {}).then(l=>{ ui.usb = l; ui.usbLu = true; rendre(); }).catch(e=>toast(e.message, true)); }
  return '<div class="bloc" style="margin-bottom:10px"><p class="titre">💽 ' + T('Copie automatique sur l\'autre partition du disque') + '</p><p class="mut">' + T('Toutes les heures et à chaque clôture, une copie complète des données (avec photos) est faite dans ce dossier. 30 jours gardés.') + '</p>' +
    champ('sv-dos', T('Dossier'), S.cfg.dossierSauvegarde || '', { ph:'D:\\AlloSushi-sauvegardes' }) +
    '<div class="flex" style="margin-top:8px"><button class="btn c sm" data-a="svDos">' + T('Enregistrer') + '</button>' + (S.cfg.dossierSauvegarde ? '<button class="btn c sm" data-a="svMaintenant">💾 ' + T('Copier maintenant') + '</button>' : '') + '</div></div>' +
    '<div class="bloc"><p class="titre">💾 ' + T('Copie sur clé USB') + '</p><p class="mut">' + T('Une copie complète en un clic, à garder chez vous. Les 30 dernières sont gardées sur la clé.') + '</p>' +
    (ui.usb.length ? ui.usb.map(d=>'<div class="carte-ligne"><b class="f1">' + esc(d.lettre) + ' ' + esc(d.nom) + '</b><span class="mut">' + Math.round(d.libre / 1e9) + ' Go ' + T('libres') + '</span><button class="btn n" data-a="usbCopier" data-v="' + attr(d.lettre) + '">💾 ' + T('Copier maintenant') + '</button></div>' +
      (d.sauvegardes || []).slice(0, 5).map(s=>'<div class="carte-ligne" style="padding-left:20px"><span class="f1 mut">' + esc(s.nom) + '</span><button class="btn c sm" data-a="usbRestaurer" data-v="' + attr(s.dossier) + '">↺ ' + T('Restaurer') + '</button></div>').join('')).join('') : '<div class="mut">' + (ui.usbLu ? T('Aucune clé USB branchée') : T('Recherche…')) + '</div>') +
    '<div class="flex" style="margin-top:8px"><button class="btn c" data-a="usbRelire">↻ ' + T('Chercher la clé') + '</button></div>' + chk('usb-auto', T('Copier automatiquement à chaque clôture si une clé est branchée'), S.cfg.usbAuto) + '<button class="btn c sm" data-a="usbAuto">' + T('Enregistrer') + '</button></div>' +
    '<div class="bloc"><p class="titre">🛡 ' + T('Coupure de courant') + '</p><p class="mut">' + T('Chaque action est écrite sur le disque tout de suite. Au retour du courant, la caisse rouvre où elle en était, sans rien perdre. Une copie de chaque journée est gardée 30 jours dans le dossier des données.') + '</p>' +
    '<button class="btn c" data-a="telechargerSauvegarde">⬇ ' + T('Télécharger une copie (fichier)') + '</button></div>';
};
Object.assign(A, {
  usbRelire(){ S.ui.usb = null; rendre(); },
  async usbCopier(l){ const r = await act('gestion/usb-copier', { lettre:l }); if(r && r.dossier){ toast(T('Copie faite') + ' : ' + r.dossier); S.ui.usb = null; rendre(); } },
  async usbAuto(){ await sauverCfg({ usbAuto:v('usb-auto') }); },
  async svDos(){ await sauverCfg({ dossierSauvegarde:v('sv-dos') }); },
  async svMaintenant(){ const r = await act('gestion/copie-maintenant', {}, T('Copie faite')); if(r) toast(T('Copie faite') + ' : ' + r.dossier); },
  async usbRestaurer(dossier){
    if(!await confirmer(T('Remplacer TOUTES les données de la caisse par cette sauvegarde ? (les données actuelles sont gardées à côté)'), T('Restaurer'), true)) return;
    const pin = await demanderTexte(T('Votre code PIN pour confirmer'), { type:'password' }); if(!pin) return;
    if(await act('gestion/restaurer', { dossier, pin }, T('Données restaurées'))) setTimeout(()=>location.reload(), 800);
  },
  async telechargerSauvegarde(){
    const d = await api('gestion/sauvegarde', {});
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(d)], { type:'application/json' })); a.download = 'caisse-allosushi-' + aujourdhui() + '.json'; a.click();
  }
});

/* ---------- historique des actions (61) ---------- */
G.historique = ()=>{
  const ui = S.ui; ui.hJour = ui.hJour || S.service.jour;
  if(!ui.hist || ui.histDe !== ui.hJour){ ui.histDe = ui.hJour; ui.hist = null; api('actions', { jour:ui.hJour }).then(l=>{ ui.hist = l; rendre(); }).catch(e=>toast(e.message, true)); }
  return '<div class="bloc"><div class="lig"><p class="titre" style="margin:0">🕘 ' + T('Historique des actions') + '</p><input type="date" value="' + ui.hJour + '" data-c="histJour" style="width:auto"></div>' +
    (ui.hist ? '<table><tr><th>' + T('Heure') + '</th><th>' + T('Qui') + '</th><th>' + T('Quoi') + '</th><th>' + T('Accord') + '</th><th class="d">' + T('Montant') + '</th></tr>' + ui.hist.map(a=>'<tr><td class="mut">' + hhmm(a.le) + '</td><td>' + esc(a.par) + '</td><td>' + esc(a.quoi) + (a.formation ? ' <span class="tag vi">🎓</span>' : '') + '</td><td>' + esc(a.accord || '') + '</td><td class="d">' + (a.montant ? money(a.montant) : '') + '</td></tr>').join('') + '</table>' : '<div class="vide">' + T('Chargement…') + '</div>') + '</div>';
};
A.histJour = (val)=>{ S.ui.hJour = val; rendre(); };

/* ---------- état du système ---------- */
G.systeme = ()=>{
  const e = S.etat || {};
  return '<div class="bloc"><p class="titre">🖥 ' + T('État du système') + '</p><table>' +
    '<tr><td>' + T('Version') + '</td><td><b>' + esc(e.version) + '</b></td></tr>' +
    '<tr><td>' + T('Adresse pour les tablettes') + '</td><td><b>' + (e.adresses || []).map(a=>'http://' + a + ':' + e.port).join('<br>') + '</b></td></tr>' +
    '<tr><td>' + T('Écrans connectés') + '</td><td>' + (e.appareils || 0) + ' ' + T('employés') + ' · ' + (e.ecrans || 0) + ' ' + T('écrans publics') + '</td></tr>' +
    '<tr><td>' + T('Journée en cours') + '</td><td>' + jourFr(e.jour) + '</td></tr>' +
    '<tr><td>' + T('Disque') + '</td><td>' + (e.disque ? Math.round(e.disque.libre / 1e9) + ' Go ' + T('libres') : '—') + '</td></tr>' +
    '<tr><td>' + T('Bons arabes en image') + '</td><td>' + (e.images ? '✓' : T('non (seulement dans le programme Windows)')) + '</td></tr>' +
    '<tr><td>Firebase</td><td>' + (e.sync && e.sync.actif ? (e.sync.enLigne ? '🟢' : '🔴 ' + esc(e.sync.err || '')) + ' · ' + (e.sync.enAttente || 0) + ' ' + T('en attente') : T('non activé')) + '</td></tr></table></div>';
};

/* ===================== RUBRIQUES DE GESTION (Stock, RH, Finances) =====================
   Le code de l'app de gestion est DANS le logiciel (public/gestion/, copié par outils/integrer-gestion.js) : mêmes écrans,
   mêmes données Firebase que les téléphones. */
const RUBRIQUES_G = {
  stock:{ ic:'📦', t:'Stock', onglets:[['sopstock', '📦', 'SOP Stock'], ['fiches', '📋', 'Fiches techniques'], ['stocks', '🏬', 'Stock par lieu'], ['achats', '🛒', 'Achats']] },
  rh:{ ic:'👥', t:'RH', onglets:[['rhEmployes', '👥', 'Employés'], ['rhAcces', '🔐', 'Accès'], ['pointage', '💰', 'Paie et pointage'], ['planning', '🗓️', 'Planning'], ['paie', '💵', 'Ma fiche de paie'], ['users', '🌐', 'Comptes de gestion (téléphones)']] },
  qualite:{ ic:'🧼', t:'HACCP', onglets:[['haccp', '🧼', 'HACCP']] },
  finances:{ ic:'💰', t:'Finances', onglets:[['depenses', '🧾', 'Dépenses'], ['caissemaison', '📡', 'Tableau à distance'], ['rentab', '📊', 'Rentabilité'], ['dettes', '📒', 'Carnet privé']] }
};
/* Deux façons d'entrer dans la gestion :
   1. APPAREIL relié une seule fois (par le gérant, à l'installation) : chaque employé entre ensuite avec son PIN seul,
      même sans internet ; ses droits = fiche employé › Gestion, limités aux droits du compte de l'appareil.
   2. Compte PERSONNEL relié sur l'appareil (gérant : Comptes de gestion, Carnet privé). */
window.gPerso = ()=>{ const g = S.moi ? ls.get('gperm-' + S.moi.id, null) : null; return g && !g.aucun ? g : null; };
const gApp = ()=>ls.get('gapp', null);   // compte de l'appareil : { perms } gardé après la liaison
function gPerm(){
  const p = gPerso(); if(p) return p;
  const a = gApp(); if(!a || !S.moi) return null;
  const g = S.moi.gest || {}, perms = {};
  for(const k of Object.keys(a.perms || {})) perms[k] = !!a.perms[k] && !!g[k];
  return { isAdmin:false, permissions:perms, dettes:false, appareil:true };
}
function gOngletPermis(k){
  if(typeof NATIF_G !== 'undefined' && NATIF_G[k]) return droit('personnel');   // fiche RH du logiciel : droit « Personnel et droits » (lot 2)
  const g = gPerm(); if(!g) return false;
  if(k === 'users' || k === 'dossiers' || k === 'rentab') return !!g.isAdmin;
  if(k === 'planning') return true;   // tout le monde voit le planning
  if(k === 'dettes') return !!g.dettes; if(k === 'caissemaison') k = 'restopro';
  return !!g.isAdmin || !!(g.permissions || {})[k];
}
const gOnglets = (r)=>RUBRIQUES_G[r].onglets.filter(([k])=>gOngletPermis(k));
for(const [r, def] of Object.entries(RUBRIQUES_G)){
  VUES[r] = { ic:def.ic, t:def.t, cls:'gweb', montre:()=>gOnglets(r).length > 0, rendre(){ return rendreG(r); } };
}
// appareil pas encore relié (ou gérant qui relie son compte personnel) : une rubrique pour la liaison
VUES.gestionWeb = { ic:'🔗', t:'Gestion', cls:'gweb', montre:()=>!!S.moi && ((!gApp() && !gPerso() && S.moi.role === 'admin') || S.vue === 'gestionWeb'), rendre(){ return rendreG(null); } };
const cleCadre = ()=>S.ui.gLier === 'appareil' ? 'appareil' : (S.ui.gLier === 'perso' || gPerso()) ? S.moi.id : 'appareil';
function rendreG(r){
  const ong = r ? gOnglets(r) : [];
  const o = r ? (ong.find(([k])=>k === S.ui.gOnglet) || ong[0] || [])[0] : 'home';
  S.ui.gOnglet = o;
  const barre = ong.length > 1 ? '<div class="cats" style="margin:0 0 8px">' + ong.map(([k, ic, t])=>'<span class="cat ' + (k === o ? 'on' : '') + '" data-a="gSous" data-v="' + k + '">' + ic + ' ' + T(t) + '</span>').join('') + '</div>' : '';
  const perso = cleCadre() !== 'appareil';
  const aide = r ? '' : '<div class="bloc" style="margin-bottom:8px"><b>' + T(perso ? 'Reliez votre compte de gestion' : 'Reliez cet appareil (une seule fois)') + '</b><div class="mut">' +
    T(perso ? 'Votre compte personnel : Comptes de gestion et Carnet privé.' : 'Connectez ici le compte de l\'appareil créé dans Comptes de gestion. Il faut internet cette fois seulement ; ensuite chaque employé entre avec son PIN, même hors ligne.') + '</div>' +
    (S.moi.role === 'admin' ? '<button class="btn c sm" style="margin-top:8px" data-a="gLier" data-v="' + (perso ? 'appareil' : 'perso') + '">' + T(perso ? 'Relier l\'appareil à la place' : 'Relier mon compte personnel') + '</button>' : '') + '</div>';
  if(typeof NATIF_G !== 'undefined' && NATIF_G[o]) return '<div class="col" style="flex:1;min-width:0">' + barre + '<div class="f1 scroll" data-scroll="rh-' + o + '">' + NATIF_G[o].rendre() + '</div></div>';
  return '<div class="col" style="flex:1;min-height:0;display:flex;flex-direction:column">' + (r && !gPerm() ? '' : aide) + barre + '<div id="place-gweb" style="flex:1;min-height:200px;display:flex;align-items:center;justify-content:center"><div class="mut">' + T('Chargement…') + '</div></div></div>';
}
const cadresG = {};   // 'appareil' (un seul, rechargé à chaque changement d'employé) + un par compte personnel
function cadreGestion(){
  const r = S.vue;
  const place = (RUBRIQUES_G[r] || r === 'gestionWeb') && S.moi && document.getElementById('place-gweb');
  const cle = place ? cleCadre() : null;
  for(const [id, f] of Object.entries(cadresG)) if(id !== cle) f.style.display = 'none';
  if(!place) return;
  const mod = S.ui.gOnglet || 'home';
  let f = cadresG[cle];
  if(!f || f.dataset.e !== S.moi.id){
    if(!f){ f = cadresG[cle] = document.createElement('iframe'); f.title = T('Gestion'); f.style.cssText = 'position:fixed;border:0;background:var(--fond);z-index:5'; document.body.appendChild(f); }
    f.dataset.e = S.moi.id;
    f.src = 'gestion/index.html?u=' + encodeURIComponent(cle) + '&e=' + encodeURIComponent(S.moi.id) + '&m=' + encodeURIComponent(mod);
  } else {
    // session et activeModule sont des « let » de la gestion : lus avec eval (même origine)
    try{ const w = f.contentWindow; if(w.eval('typeof session !== "undefined" && !!session && activeModule') !== mod && w.eval('!!session')) w.showModule(mod); }catch(e){}
  }
  const b = place.getBoundingClientRect();
  Object.assign(f.style, { display:'block', left:b.left + 'px', top:b.top + 'px', width:b.width + 'px', height:b.height + 'px' });
}
addEventListener('resize', ()=>cadreGestion());
/* la gestion demande qui est l'employé connecté (compte de l'appareil) */
window.gestionEmploye = (id)=>S.moi && S.moi.id === id ? { nom:S.moi.nom, gest:S.moi.gest || {} } : null;
/* appelé par la gestion quand la connexion est ouverte : on garde les droits pour afficher les bonnes rubriques */
window.gestionPrete = (app, session)=>{
  const id = String(app || '').replace(/^u-/, '');
  const avant = JSON.stringify(gPerm());
  if(id === 'appareil') ls.set('gapp', { perms:session.appareilPerms || {} });
  else {
    if(!S.moi || id !== S.moi.id) return;
    let dettes = false; try{ dettes = !!cadresG[id].contentWindow.hasDettesAccess(); }catch(e){}
    ls.set('gperm-' + id, { isAdmin:!!session.isAdmin, permissions:session.permissions || {}, dettes, nom:session.displayName || session.username });
  }
  if(avant !== JSON.stringify(gPerm())){
    if(S.vue === 'gestionWeb'){ const r = Object.keys(RUBRIQUES_G).find(x=>gOnglets(x).length); if(r){ S.vue = r; S.ui = {}; } }
    rendre();
  }
};
// à la déconnexion : les comptes personnels sont fermés ; le cadre de l'appareil est vidé (rechargé pour le prochain employé)
function oublierCadresGestion(){ for(const [id, f] of Object.entries(cadresG)){ f.remove(); delete cadresG[id]; } }
Object.assign(A, {
  gSous(v){ S.ui.gOnglet = v; rendre(); },
  gLier(v){ S.ui.gLier = v; rendre(); },
  rechargerGestion(){ oublierCadresGestion(); rendre(); }
});
