'use strict';
/* Ouverture du service, tableau en direct, clôture, clients à crédit / entreprises / factures. */

/* ===================== OUVERTURE DU SERVICE (50, 54, 55) ===================== */
async function ouvrirService(){
  const cfg = S.cfg;
  let materiel = null;
  const ui = { billets:{}, checklist:(cfg.checklist || []).map(()=>false), temperatures:(cfg.frigos || []).map(()=>'') };
  const dessin = ()=>{
    const fond = (S.ref.BILLETS || []).reduce((s, b)=>s + b * num(ui.billets[b]), 0);
    return entete('☀️ ' + T('Ouverture du service') + (S.moi.caisse ? ' · ' + esc(nomCaisse(S.moi.caisse)) : ''), jourFr(S.service.jour) + ' · ' + esc(S.moi.nom)) + '<div class="mb"><div class="grille" style="grid-template-columns:' + (estTel() ? '1fr' : '1fr 1fr') + '">' +
      '<div><p class="titre">1. ' + T('Matériel') + '</p>' + (materiel ? materiel.map(x=>'<div class="lig" style="padding:5px 0;border-bottom:1px solid var(--bord)"><span>' + esc(T(x.quoi)) + '</span><span class="tag ' + (x.ok ? 'v' : x.info ? 'o' : 'r') + '">' + (x.valeur != null ? x.valeur : x.ok ? '✓ OK' : esc(T(x.err))) + '</span></div>').join('') : '<div class="mut">' + T('Vérification…') + '</div>') +
      '<p class="titre" style="margin-top:14px">2. ' + T('Check-list') + '</p>' + (cfg.checklist || []).map((t, i)=>'<label class="ligne-chk"><input type="checkbox" data-c="ouvChk" data-v="' + i + '" ' + (ui.checklist[i] ? 'checked' : '') + '><span>' + esc(T(t)) + '</span></label>').join('') +
      '<p class="titre" style="margin-top:14px">3. ' + T('Températures') + ' (°C)</p>' + (cfg.frigos || []).map((f, i)=>{ const v = ui.temperatures[i], hors = v !== '' && (Number(v) < f.min || Number(v) > f.max); return '<div class="lig" style="padding:4px 0"><span class="f1">' + esc(f.nom) + ' <span class="mut">(' + f.min + ' → ' + f.max + ')</span></span><input type="number" step="0.5" style="width:90px;' + (hors ? 'border-color:var(--rouge);color:var(--rouge)' : '') + '" value="' + v + '" data-c="ouvTemp" data-v="' + i + '"></div>'; }).join('') + '</div>' +
      '<div><p class="titre">4. ' + T('Fond de caisse (comptez les billets)') + (S.moi.caisse && !S.moi.unTiroir ? ' — ' + T('tiroir de la') + ' ' + esc(nomCaisse(S.moi.caisse)) : '') + '</p><table>' + (S.ref.BILLETS || []).map(b=>'<tr><td>' + nb(b) + ' ' + T('DA') + '</td><td class="d"><input type="number" min="0" style="width:80px" value="' + (ui.billets[b] || '') + '" data-c="ouvBillet" data-v="' + b + '"></td><td class="d">' + money(b * num(ui.billets[b])) + '</td></tr>').join('') + '</table>' +
      '<div class="lig" style="margin-top:8px"><b>' + T('Fond de caisse') + '</b><b class="gros">' + money(fond) + '</b></div></div></div></div>' +
      '<div class="mf"><button class="btn c g" data-a="fermer">' + T('Plus tard') + '</button><button class="btn r g f1" data-a="ouvOk">☀️ ' + T('Ouvrir le service') + '</button></div>';
  };
  const m = ouvrir(dessin(), 'large'); m.ouv = ui; m.redessiner = ()=>majModale(dessin(), m);
  try{ materiel = await api('service/materiel'); }catch(e){ materiel = [{ quoi:'Vérification', ok:false, err:e.message }]; }
  if(PILE.includes(m)) m.redessiner();
}
Object.assign(A, {
  ouvChk(v, el){ const m = PILE.find(x=>x.ouv); m.ouv.checklist[Number(el.dataset.v)] = v; },
  ouvTemp(v, el){ const m = PILE.find(x=>x.ouv); m.ouv.temperatures[Number(el.dataset.v)] = v; m.redessiner(); },
  ouvBillet(v, el){ const m = PILE.find(x=>x.ouv); m.ouv.billets[el.dataset.v] = v; m.redessiner(); },
  async ouvOk(){
    const m = PILE.find(x=>x.ouv), u = m.ouv;
    if(u.checklist.some(x=>!x) && !await confirmer(T('Des points de la check-list ne sont pas cochés. Ouvrir quand même ?'))) return;
    const r = await act('service/ouvrir', { billets:u.billets, checklist:u.checklist, temperatures:u.temperatures });
    if(r){ S.service = r; fermerTout(); toast(T('Bon service !')); if(r.ouverture.alertes.length) toast('⚠ ' + r.ouverture.alertes.join(', '), true); }
  }
});

/* ===================== TABLEAU EN DIRECT (21, 15, 44, 46, 61) ===================== */
VUES.tableau = {
  ic:'📈', t:'Tableau', montre:()=>droit('tableau'),
  rendre(){
    if(!S.ui.tab || Date.now() - S.ui.tabLe > 20000){ S.ui.tabLe = Date.now(); api('tableau').then(t=>{ S.ui.tab = t; S.tableau = { pct:t.pct }; rendre(); }).catch(e=>toast(e.message, true)); if(!S.ui.tab) return '<div class="vide">' + T('Chargement…') + '</div>'; }
    if(!S.ui.actions || Date.now() - S.ui.actLe > 60000){ S.ui.actLe = Date.now(); if(droit('journal')) api('actions', { jour:S.service.jour }).then(a=>{ S.ui.actions = a; }).catch(()=>{}); }
    const t = S.ui.tab, R = t.R;
    const tp = Object.entries(R.tempsPrep || {}).map(([k, v])=>esc(nomPoste(k)) + ' ' + String(v.moyenne).replace('.', ',')).join(' · ');
    const tm = Object.values(R.tempsPrep || {}); const moy = tm.length ? Math.round(tm.reduce((s, v)=>s + v.moyenne * v.n, 0) / Math.max(1, tm.reduce((s, v)=>s + v.n, 0)) * 10) / 10 : 0;
    // lot 2 : chaque chiffre n'apparaît que si le serveur l'a envoyé (blocs donnés par le gérant)
    const a = (x)=>x != null;
    const kpi = [a(R.ca) ? [T('Chiffre du jour'), money(R.ca), R.objectif ? T('Objectif') + ' ' + money(R.objectif) + ' · ' + (t.pct || 0) + ' %' : ''] : t.pct != null ? [T('Objectif du jour'), t.pct + ' %', ''] : null,
      a(R.nbCmd) ? [T('Commandes'), R.nbCmd, Object.entries(R.parType || {}).filter(([, v])=>a(v.nb)).map(([k, v])=>v.nb + ' ' + T(S.ref.TYPES[k]).toLowerCase()).join(' · ')] : null,
      a(R.ticketMoyen) ? [T('Ticket moyen'), money(R.ticketMoyen), R.couverts ? R.couverts + ' ' + T('couverts') : ''] : null,
      R.tempsPrep ? [T('Temps cuisine moyen'), String(moy).replace('.', ',') + ' min', tp] : null].filter(Boolean);
    const heures = Object.keys(R.parHeure || {}).map(Number).sort((a, b)=>a - b);
    const maxH = Math.max(1, ...Object.values(R.parHeure || {}));
    const barres = heures.length ? '<div class="barres" style="height:150px">' + heures.map(h=>'<div style="height:' + Math.round(R.parHeure[h] / maxH * 100) + '%" title="' + nb(R.parHeure[h]) + '"><span>' + h + 'h</span></div>').join('') + '</div>' : '<div class="vide">' + T('Pas encore de ventes') + '</div>';
    const ps = R.parServeur || {}, voitCA = Object.values(ps).some(v=>a(v.ca)), voitNb = Object.values(ps).some(v=>a(v.nb)), voitPb = !!R.pourboiresParServeur;
    const serveurs = Object.entries(ps).sort((x, y)=>(y[1].ca || y[1].nb || 0) - (x[1].ca || x[1].nb || 0)).map(([n, v])=>'<tr><td>' + esc(n) + '</td>' + (voitCA ? '<td class="d">' + nb(v.ca) + '</td>' : '') + (voitNb ? '<td class="d">' + v.nb + '</td>' : '') + (voitCA && voitNb ? '<td class="d">' + (v.nb ? nb(v.ca / v.nb) : 0) + '</td>' : '') + (voitPb ? '<td class="d">' + nb(R.pourboiresParServeur[n] || 0) + '</td>' : '') + '</tr>').join('');
    const ligCtrl = (lib, l, tot)=>'<div class="lig mut"><span>' + lib + '</span><b style="color:var(--texte)">' + l + (a(tot) ? ' · ' + money(tot) : '') + '</b></div>';
    const avis = R.avis && R.avis.n ? '<span class="tag v" style="font-size:13px;padding:5px 10px">⭐ ' + T('Avis') + ' ' + String(R.avis.moyenne).replace('.', ',') + ' / 5 (' + R.avis.n + ')</span>' : '';
    const pv = t.prevision || {};
    const enc = t.enCours || {};
    return '<div class="col scroll" style="flex:1;min-width:0" data-scroll="tab"><div class="lig wrap"><h2 style="margin:0">📈 ' + T('Service en direct') + ' · ' + jourFr(R.jour) + '</h2>' + avis + '</div>' +
      (t.pct != null ? '<div class="jauge"><div style="width:' + Math.min(100, t.pct || 0) + '%"></div></div>' : '') +
      '<div class="kpi">' + kpi.map(k=>'<div class="bloc"><span class="mut">' + k[0] + '</span><b>' + k[1] + '</b><small>' + k[2] + '</small></div>').join('') + '</div>' +
      '<div class="kpi">' + [[T('Tables occupées'), enc.tables], [T('Emporter / livraison en cours'), (enc.emporter || 0) + ' / ' + (enc.livraison || 0)], a(enc.montantOuvert) ? [T('Montant encore ouvert'), money(enc.montantOuvert)] : null, [T('À valider (clients)'), enc.aValider]].filter(Boolean).map(k=>'<div class="bloc"><span class="mut">' + k[0] + '</span><b>' + k[1] + '</b></div>').join('') + '</div>' +
      // lot 3 : alertes du gérant (écarts de caisse…), jusqu'à ce qu'il les marque « vu »
      ((t.alertes || []).length ? '<div class="bloc"><p class="titre">🚨 ' + T('Alertes') + '</p>' + t.alertes.map(x=>'<div class="alerte r lig"><span>' + hhmm(x.le) + ' · ' + esc(x.texte) + '</span><button class="btn c sm" data-a="alerteVue" data-v="' + attr(x.id) + '">' + T('Vu') + '</button></div>').join('') + '</div>' : '') +
      (t.retards && t.retards.length ? '<div class="bloc"><p class="titre">⚠ ' + T('Retards cuisine') + '</p>' + t.retards.map(r=>'<div class="alerte r">' + (r.table ? T('Table') + ' ' + esc(r.table) : '#' + r.num) + ' · ' + esc(r.plat) + ' · ' + esc(nomPoste(r.poste)) + ' · ' + r.minutes + ' min</div>').join('') + '</div>' : '') +
      '<div class="grille" style="grid-template-columns:' + (estTel() ? '1fr' : '1.3fr 1fr 1fr') + '">' +
      (R.parHeure ? '<div class="bloc"><p class="titre">' + T('Ventes par heure') + '</p>' + barres + '<div style="height:18px"></div></div>' : '') +
      (R.parServeur || R.parSource ? '<div class="bloc"><p class="titre">' + T('Serveurs') + '</p><table><tr><th>' + T('Nom') + '</th>' + (voitCA ? '<th class="d">CA</th>' : '') + (voitNb ? '<th class="d">' + T('Cmd') + '</th>' : '') + (voitCA && voitNb ? '<th class="d">' + T('Moy.') + '</th>' : '') + (voitPb ? '<th class="d">' + T('Pourb.') + '</th>' : '') + '</tr>' + (serveurs || '') + '</table>' +
        '<p class="titre" style="margin-top:12px">' + T('Canaux') + '</p><table>' + Object.entries(R.parSource || {}).map(([k, v])=>'<tr><td>' + esc(T((S.ref.SOURCES || {})[k] || k)) + '</td>' + (a(v.nb) ? '<td class="d">' + v.nb + '</td>' : '') + (a(v.ca) ? '<td class="d">' + nb(v.ca) + '</td>' : '') + '</tr>').join('') + '</table></div>' : '') +
      '<div class="bloc"><p class="titre">' + T('Top plats') + '</p><table>' + R.topPlats.slice(0, 8).map(p=>'<tr><td>' + esc(p.nom) + '</td><td class="d"><b>' + p.qte + '</b></td></tr>').join('') + '</table>' +
        '<div class="sep"></div>' + ligCtrl(T('Remises'), R.remises.length, R.totRemises) + ligCtrl(T('Annulations'), R.annulations.length, R.totAnnul) +
        ((R.fraisModifies || []).length ? ligCtrl(T('Frais de livraison offerts ou changés'), R.fraisModifies.length, R.totFraisModifies) : '') +
        ligCtrl(T('Offerts / personnel'), R.offerts.length + Object.values(R.natures).reduce((s, n)=>s + n.nb, 0), a(R.totOfferts) ? R.totOfferts + R.totNatures : null) +
        (R.pertes ? ligCtrl(T('Plats refaits (pertes)'), R.pertes.length, R.totPertes) : '') + '</div></div>' +
      '<div class="grille" style="grid-template-columns:' + (estTel() ? '1fr' : '1fr 1fr') + '">' +
      '<div class="bloc"><p class="titre">🔮 ' + T('Prévision pour demain') + (pv.jour ? ' (' + jourFr(pv.jour) + ')' : '') + '</p>' + (pv.connu ? (a(pv.ca) ? '<div class="lig"><span>' + T('Chiffre attendu') + '</span><b>' + money(pv.ca) + '</b></div>' : '') + (a(pv.nb) ? '<div class="lig"><span>' + T('Commandes attendues') + '</span><b>' + pv.nb + '</b></div>' : '') + '<div class="mut" style="margin:6px 0">' + T('Moyenne des {n} mêmes jours précédents. À préparer :', { n:pv.semaines }) + '</div>' + pv.plats.map(p=>'<span class="tag" style="margin:2px">' + esc(p.nom) + ' × ' + p.qte + '</span>').join('') : '<div class="mut">' + T('Pas encore assez d\'historique') + '</div>') + '</div>' +
      (droit('journal') ? '<div class="bloc"><p class="titre">🕘 ' + T('Dernières actions') + '</p>' + ((S.ui.actions || []).slice(0, 10).map(a=>'<div style="font-size:13px;padding:3px 0;border-bottom:1px solid var(--bord)"><span class="mut">' + hhmm(a.le) + '</span> <b>' + esc(a.par) + '</b> · ' + esc(a.quoi) + (a.accord ? ' <span class="tag vi">ok ' + esc(a.accord) + '</span>' : '') + '</div>').join('') || '<div class="mut">—</div>') +
        '<button class="btn c p" style="margin-top:8px" data-a="vueGestion" data-v="historique">' + T('Tout l\'historique') + ' ›</button></div>' : '') + '</div></div>';
  },
  chaqueMinute(){ S.ui.tabLe = 0; rendreBientot(); }
};

/* ===================== CLÔTURE (14, 7, 11, 31, 62) — lot 3 : chaque tiroir compté à l'aveugle, écart justifié, tables reportées ===================== */
VUES.cloture = {
  ic:'🔒', t:'Clôture', montre:()=>droit('rapport'),
  rendre(){
    const ui = S.ui;
    if(!ui.R){ api('rapport', { jour:ui.jour }).then(R=>{ ui.R = R; rendre(); }).catch(e=>toast(e.message, true)); return '<div class="vide">' + T('Chargement…') + '</div>'; }
    const R = ui.R; ui.billets = ui.billets || {};
    const compte = (S.ref.BILLETS || []).reduce((s, b)=>s + b * num(ui.billets[b]), 0);
    const ferme = !!R.cloture;
    const a = (x)=>x != null;
    const caisses = Object.entries(R.caisses || {});
    const plusieurs = caisses.length > 1;
    // tiroir à compter sur cet écran : celui de l'appareil, sinon le premier qui reste à compter
    const aCompter = R.aCompter || [];
    if(!ui.caisse || !aCompter.includes(ui.caisse)) ui.caisse = aCompter.includes(S.moi.caisse) ? S.moi.caisse : aCompter[0] || '';
    const tc = ui.caisse && (R.caisses || {})[ui.caisse];
    const enAttente = tc && tc.compte && tc.compte.enAttente;
    // lot 2 et 3 : comptage à l'aveugle — l'écran ne montre jamais l'attendu ni l'écart avant la clôture ; après, seulement si le serveur les envoie
    const tab = (S.ref.BILLETS || []).map(b=>'<tr><td>' + nb(b) + ' ' + T('DA') + '</td><td class="d"><input type="number" min="0" style="width:80px" value="' + (ui.billets[b] || '') + '" data-c="cloBillet" data-v="' + b + '"></td><td class="d">' + money(b * num(ui.billets[b])) + '</td></tr>').join('');
    const blocComptage = ferme || !ui.caisse ? '' : '<div class="bloc"><p class="titre">🙈 ' + T('Comptage du tiroir') + (plusieurs || !S.moi.unTiroir ? ' — ' + esc(nomCaisse(ui.caisse)) : '') + '</p>' +
      (aCompter.length > 1 ? '<div class="cats" style="margin-bottom:8px">' + aCompter.map(k=>'<span class="cat ' + (k === ui.caisse ? 'on' : '') + '" data-a="cloCaisse" data-v="' + k + '">' + esc(nomCaisse(k)) + '</span>').join('') + '</div>' : '') +
      (enAttente ? '<div class="alerte o">⚠ ' + T('Comptage enregistré ({m}). Il y a un écart : la justification est obligatoire avant la clôture. Le montant de l\'écart est vu par le gérant.', { m:a(tc.compte.total) ? money(tc.compte.total) : '—' }) + '</div><button class="btn r g" style="width:100%" data-a="cloJustifier">✍ ' + T('Justifier l\'écart') + '</button>'
      : '<table>' + tab + '</table><div class="lig" style="margin-top:8px"><span>' + T('Compté') + '</span><b>' + money(compte) + '</b></div>' +
        '<div class="alerte b">🙈 ' + T('Comptage à l\'aveugle : comptez les billets sans connaître le montant attendu. Un comptage validé ne se refait pas. L\'écart est vu par le gérant.') + '</div>' +
        '<div class="flex" style="justify-content:flex-end"><label class="ligne-chk" style="margin-right:auto"><input type="checkbox" id="clo-vide"> ' + T('Tiroir vide') + '</label><button class="btn r g" data-a="cloCompter">✓ ' + T('Valider le comptage') + '</button></div>') + '</div>';
    const etatTiroir = (k, t)=>{
      const c = t.compte;
      const etat = !c ? '<span class="tag o">' + T('à compter') + '</span>' : c.enAttente ? '<span class="tag r">' + T('écart à justifier') + '</span>' : '<span class="tag v">✓ ' + T('compté par') + ' ' + esc(c.par) + '</span>';
      const l = (lib, v, neg)=>a(v) && (v || lib === T('Attendu')) ? '<div class="lig mut"><span>' + lib + '</span><span>' + (neg ? '−' : '') + money(v) + '</span></div>' : '';
      return '<div class="bloc"><div class="lig"><b>🗄 ' + esc(nomCaisse(k)) + '</b>' + etat + '</div>' +
        (ferme ? l(T('Fond de caisse du matin'), t.fond) + l(T('Ventes en espèces'), t.especes) + l(T('Crédits remboursés'), t.reglements) + l(T('Bons cadeaux vendus'), t.bons) + l(T('Pourboires en espèces'), t.pourboires) + l(T('Sorties de caisse'), t.sorties, true) + l(T('Attendu'), t.attendu) : '') +
        (t.tiroirs ? '<div class="lig mut"><span>' + T('Tiroir ouvert sans vente') + '</span><b>' + t.tiroirs + ' ' + T('fois') + '</b></div>' : '') +
        (c && a(c.total) ? '<div class="lig"><span>' + T('Compté') + '</span><b>' + money(c.total) + '</b></div>' : '') +
        (c && a(c.ecart) ? '<div class="lig alerte ' + (Math.abs(c.ecart) < 1 ? 'v' : 'r') + '"><span>' + T('Écart') + '</span><b>' + money(c.ecart) + '</b></div>' : '') +
        (c && c.justification ? '<div class="mut">✍ ' + esc(c.justification) + '</div>' : '') + '</div>';
    };
    const modes = Object.entries(R.parMode || {}).map(([k, v])=>'<tr><td>' + esc(T(S.ref.MODES[k] || k)) + '</td><td class="d">' + money(v) + '</td></tr>').join('');
    const livreurs = Object.entries(R.parLivreur || {}).map(([k, v])=>'<tr><td>' + esc(k) + '</td><td class="mut">' + (a(v.nb) ? v.nb + ' ' + T('courses') : '') + '</td><td class="d">' + (a(v.montant) ? money(v.montant) : '') + '</td></tr>').join('');
    const peutClore = !ferme && !aCompter.length;
    return '<div class="col scroll" style="flex:1;min-width:0" data-scroll="clo"><div class="lig wrap"><h2 style="margin:0">🔒 ' + T('Clôture de la journée') + ' · ' + jourFr(R.jour) + '</h2><div class="flex"><button class="btn c" data-a="cloHisto">📅 ' + T('Autres jours') + '</button><button class="btn c" data-a="cloImprimer">🖨 ' + T('Imprimer le Z') + '</button></div></div>' +
      (R.ouvertes.length ? '<div class="alerte o">⚠ ' + T('Encore {n} commande(s) ouverte(s)', { n:R.ouvertes.length }) + ' : ' + R.ouvertes.map(o=>(o.table ? 'T' + esc(o.table) : '#' + o.num)).join(', ') + ' — ' + T('à la clôture, elles passent sur la journée suivante (« reportée »)') + '</div>' : '') +
      ((R.reporteesIci || []).length ? '<div class="alerte b">↪ ' + T('{n} commande(s) reportée(s) de la journée précédente', { n:R.reporteesIci.length }) + ' : ' + R.reporteesIci.map(o=>(o.table ? 'T' + esc(o.table) : '#' + o.num)).join(', ') + '</div>' : '') +
      ((R.reportees || []).length ? '<div class="alerte b">↪ ' + T('{n} commande(s) reportée(s) sur le {j}', { n:R.reportees.length, j:jourFr(R.reportees[0].vers) }) + '</div>' : '') +
      (ferme ? '<div class="alerte v">✓ ' + T('Clôturée le') + ' ' + hhmm(R.cloture.le) + ' ' + T('par') + ' ' + esc(R.cloture.par) + ' · ' + T('journée verrouillée') + '</div>' : '') +
      '<div class="grille" style="grid-template-columns:' + (estTel() ? '1fr' : '1fr 1fr 1fr') + '">' +
      '<div class="col" style="gap:10px">' + blocComptage + caisses.map(([k, t])=>etatTiroir(k, t)).join('') + '</div>' +
      '<div class="bloc"><p class="titre">' + T('Résumé') + '</p><table>' + modes + (a(R.ca) ? '<tr style="font-weight:900"><td>' + T('Total') + '</td><td class="d">' + money(R.ca) + '</td></tr>' : '') + '</table>' +
        (a(R.nbCmd) || a(R.ticketMoyen) ? '<div class="lig mut" style="margin-top:6px"><span>' + T('Commandes') + '</span><span>' + [a(R.nbCmd) ? R.nbCmd : '', a(R.ticketMoyen) ? T('ticket moyen') + ' ' + money(R.ticketMoyen) : ''].filter(Boolean).join(' · ') + '</span></div>' : '') +
        (R.encaissementsEnCours ? '<div class="lig mut"><span>' + T('Encaissé sur des commandes encore ouvertes') + '</span><span>' + money(R.encaissementsEnCours) + '</span></div>' : '') +
        (R.reglementsCredit ? '<div class="lig mut"><span>' + T('Crédits remboursés') + '</span><span>' + money(R.reglementsCredit) + '</span></div>' : '') +
        (R.ventesBons ? '<div class="lig mut"><span>' + T('Bons cadeaux vendus') + '</span><span>' + money(R.ventesBons) + '</span></div>' : '') +
        (R.pourboires ? '<div class="lig mut"><span>' + T('Pourboires (à part)') + '</span><span>' + money(R.pourboires) + (a(R.pourboiresEspeces) && R.pourboiresEspeces !== R.pourboires ? ' · ' + T('dont espèces') + ' ' + money(R.pourboiresEspeces) : '') + '</span></div>' : '') +
        (a(R.totRemises) ? '<div class="lig mut"><span>' + T('Remises / annulations / offerts') + '</span><span>' + money(R.totRemises) + ' / ' + money(R.totAnnul) + ' / ' + money(R.totOfferts + R.totNatures) + '</span></div>' : '<div class="lig mut"><span>' + T('Remises / annulations / offerts') + '</span><span>' + R.remises.length + ' / ' + R.annulations.length + ' / ' + R.offerts.length + '</span></div>') +
        ((R.fraisModifies || []).length ? '<div class="lig mut"><span>' + T('Frais de livraison offerts ou changés') + '</span><span>' + R.fraisModifies.length + (a(R.totFraisModifies) ? ' · −' + money(R.totFraisModifies) : '') + '</span></div>' +
          R.fraisModifies.map(f=>'<div class="mut" style="font-size:13px">#' + f.num + ' · ' + esc(f.motif) + ' · ' + esc(f.par) + (f.accord && f.accord !== f.par ? ' (ok ' + esc(f.accord) + ')' : '') + '</div>').join('') : '') +   // lot 6
        (ferme && a(R.especesAttendues) && plusieurs ? '<div class="lig mut"><span>' + T('Espèces attendues (tous les tiroirs)') + '</span><span>' + money(R.especesAttendues) + '</span></div>' : '') +
        (livreurs ? '<p class="titre" style="margin-top:12px">' + T('Livreurs') + '</p><table>' + livreurs + '</table>' : '') + '</div>' +
      '<div class="bloc"><p class="titre">' + T('Emballages sortis') + '</p>' + ((R.emballages || []).length ? '<table>' + R.emballages.map(e=>'<tr><td>' + esc(e.nom) + '</td><td class="d"><b>' + e.q + '</b></td></tr>').join('') + '</table>' : '<div class="mut">—</div>') +
        ((R.pertes || []).length ? '<p class="titre" style="margin-top:12px">' + T('Plats refaits') + '</p>' + R.pertes.map(p=>'<div class="mut">#' + p.num + ' ' + esc(p.nom) + ' : ' + esc(p.motif) + '</div>').join('') : '') +
        (R.epuises.length ? '<p class="titre" style="margin-top:12px">' + T('Épuisés ce soir') + '</p><div class="mut">' + R.epuises.map(esc).join(', ') + '</div>' : '') +
        '<div class="alerte b" style="margin-top:12px">📲 ' + T('À la clôture, le rapport part sur votre téléphone (appli de gestion) dès qu\'il y a internet.') + '</div></div></div>' +
      (!ferme ? '<div class="flex" style="justify-content:flex-end">' + (aCompter.length ? '<span class="mut">' + T('Comptez d\'abord : {l}', { l:aCompter.map(nomCaisse).join(', ') }) + '</span>' : '') +
        '<button class="btn r g" data-a="cloturer" ' + (peutClore ? '' : 'disabled') + '>🔒 ' + T('Clôturer et envoyer') + '</button></div>' : '') + '</div>';
  }
};
Object.assign(A, {
  async alerteVue(id){ if(await act('alertes/vu', { id })){ S.alertes = (S.alertes || []).filter(a=>a.id !== id); S.ui.tabLe = 0; rendre(); } },
  cloBillet(v, el){ S.ui.billets = S.ui.billets || {}; S.ui.billets[el.dataset.v] = v; rendre(); },
  cloCaisse(k){ S.ui.caisse = k; S.ui.billets = {}; rendre(); },
  async cloImprimer(){ await act('rapport/imprimer', { jour:S.ui.R.jour }, T('Rapport imprimé')); },
  async cloCompter(){
    const ui = S.ui, vide = !!($('#clo-vide') || {}).checked;
    const compte = (S.ref.BILLETS || []).reduce((s, b)=>s + b * num((ui.billets || {})[b]), 0);
    if(!compte && !vide) return toast(T('Comptez les billets (ou cochez « Tiroir vide »)'), true);
    if(!await confirmer(T('Valider {m} pour le tiroir de la {c} ? Un comptage validé ne se refait pas.', { m:money(compte), c:nomCaisse(ui.caisse) }), T('Valider'))) return;
    const r = await act('caisse/compter', { jour:ui.R.jour, caisse:ui.caisse, billets:ui.billets, vide });
    if(!r) return;
    ui.billets = {};
    if(r.justifier) await A.cloJustifier();
    else toast(T('Tiroir compté'));
    ui.R = null; rendre();
  },
  async cloJustifier(){
    const ui = S.ui;
    const m = await demanderTexte(T('Il y a un écart sur ce tiroir : expliquez-le'), { sous:T('Justification obligatoire. Le gérant reçoit une alerte avec le montant.'), rapides:['Erreur de rendu', 'Sortie non notée', 'Paiement mal saisi'] });
    if(!m) return;
    const r = await act('caisse/compter', { jour:ui.R.jour, caisse:ui.caisse, justification:m }, T('Justification enregistrée'));
    if(r){ ui.R = null; rendre(); }
  },
  async cloturer(){
    const R = S.ui.R, forcer = R.ouvertes.length > 0;
    if(forcer && !await confirmer(T('Il reste {n} commande(s) ouverte(s). Elles passeront sur la journée suivante, marquées « reportée ». Clôturer quand même ?', { n:R.ouvertes.length }), T('Clôturer'), true)) return;
    const r = await act('rapport/cloturer', { jour:R.jour, forcer });
    if(r && r.jour){ toast(T('Journée clôturée. Rapport imprimé et envoyé.') + (r.usb ? ' ' + T('Copie sur clé USB faite.') : '')); S.ui = { R:r, jour:r.jour }; S.vue = 'cloture'; await recharger(true); rendre(); }   // le Z de la journée close reste affiché
  },
  async cloHisto(){
    const h = await api('historique', {});
    ouvrir(entete('📅 ' + T('Jours précédents')) + '<div class="mb"><div class="cats">' + h.jours.map(j=>'<span class="cat" data-a="cloJour" data-v="' + j + '">' + jourFr(j) + '</span>').join('') + '</div></div>');
  },
  async cloJour(j){ fermer(); S.ui = { jour:j }; rendre(); }
});

/* ===================== CLIENTS (crédit, entreprises, factures, fidélité) (8, 48, 49) ===================== */
VUES.clients = {
  ic:'📒', t:'Clients', montre:()=>droit('encaisser'),
  rendre(){
    const ui = S.ui; ui.onglet = ui.onglet || (estGerant() ? 'credit' : 'chercher');   // lot 2 : la liste des ardoises est réservée au gérant
    if(!ui.liste || ui.listeDe !== ui.onglet){
      ui.listeDe = ui.onglet; ui.liste = null;
      const route = { credit:'clients/credit', entreprises:'clients/entreprises', factures:'clients/factures', crm:'crm/listes' }[ui.onglet];
      if(route) api(route, {}).then(l=>{ ui.liste = l; rendre(); }).catch(e=>toast(e.message, true));
    }
    const l = ui.liste || [];
    const onglets = '<div class="cats">' + (estGerant() ? [['credit', '📒 ' + T('Crédit')]] : []).concat([['entreprises', '🏢 ' + T('Entreprises')], ['factures', '🧾 ' + T('Factures')], ['chercher', '🔎 ' + T('Chercher un client')]]).concat(voit('clients') ? [['crm', '📣 ' + T('Fidéliser (WhatsApp)')]] : []).map(([k, t])=>'<span class="cat ' + (ui.onglet === k ? 'on' : '') + '" data-a="cliOnglet" data-v="' + k + '">' + t + '</span>').join('') + '</div>';
    let corps = '';
    if(ui.onglet === 'credit'){
      const tot = l.reduce((s, c)=>s + ((c.credit || {}).solde || 0), 0);
      corps = '<div class="lig"><span class="mut">' + T('Total dû') + ' : <b>' + money(tot) + '</b></span>' + (estGerant() ? '<button class="btn r" data-a="cliNouveau">+ ' + T('Client') + '</button>' : '') + '</div><table><tr><th>' + T('Client') + '</th><th class="masque-tel">' + T('Téléphone') + '</th><th class="d">' + T('Doit') + '</th><th class="d masque-tel">' + T('Plafond') + '</th><th></th></tr>' +
        l.sort((a, b)=>(b.credit.solde || 0) - (a.credit.solde || 0)).map(c=>{ const p = c.credit.plafond ? c.credit.solde / c.credit.plafond : 0; return '<tr><td><b>' + esc(c.nom || c.tel) + '</b>' + (p > 0.9 ? ' <span class="tag r">' + T('plafond presque atteint') + '</span>' : '') + (c.entreprise ? ' <span class="tag b">🏢</span>' : '') + '</td><td class="masque-tel">' + esc(c.tel) + '</td><td class="d"><b>' + money(c.credit.solde) + '</b></td><td class="d masque-tel">' + money(c.credit.plafond) + '</td><td class="d"><button class="btn c sm" data-a="cliFiche" data-v="' + attr(c.tel) + '">›</button></td></tr>'; }).join('') + '</table>';
    } else if(ui.onglet === 'entreprises'){
      const doit = voit('clients');
      corps = '<div class="lig"><span class="mut">' + T('Clients avec NIF / RC : facture et « comme d\'habitude »') + '</span><button class="btn r" data-a="cliNouveau" data-v="ent">+ ' + T('Entreprise') + '</button></div><table><tr><th>' + T('Entreprise') + '</th><th>NIF</th>' + (doit ? '<th class="d">' + T('Doit') + '</th>' : '') + '<th></th></tr>' +
        l.map(c=>'<tr><td><b>' + esc(c.entreprise.nom) + '</b><div class="mut">' + esc(c.nom || '') + ' · ' + esc(c.tel) + '</div></td><td>' + esc(c.entreprise.nif) + '</td>' + (doit ? '<td class="d">' + money((c.credit || {}).solde || 0) + '</td>' : '') + '<td class="d"><button class="btn c sm" data-a="cliFiche" data-v="' + attr(c.tel) + '">›</button></td></tr>').join('') + '</table>';
    } else if(ui.onglet === 'factures'){
      corps = '<table><tr><th>N°</th><th>' + T('Date') + '</th><th>' + T('Client') + '</th><th class="d">' + T('Total') + '</th><th></th></tr>' + l.map(f=>'<tr><td><b>' + esc(f.num) + '</b></td><td>' + jourFr(f.le.slice(0, 10)) + (f.mois ? ' <span class="tag">' + esc(f.mois) + '</span>' : '') + '</td><td>' + esc((f.entreprise || {}).nom || (f.client || {}).nom || '') + '</td><td class="d">' + money(f.total) + '</td><td class="d"><button class="btn c sm" data-a="facReimprimer" data-v="' + attr(f.num) + '">🖨</button></td></tr>').join('') + '</table>';
    } else if(ui.onglet === 'crm'){
      corps = rendreCrm();
    } else {
      corps = '<input placeholder="' + attr(T('Téléphone ou nom')) + '" data-i="cliCherche" id="cli-q" value="' + attr(ui.q || '') + '"><div id="cli-res">' + (ui.res || []).map(c=>'<div class="carte-ligne" style="cursor:pointer" data-a="cliFiche" data-v="' + attr(c.tel) + '"><span class="f1"><b>' + esc(c.nom || '—') + '</b> · ' + esc(c.tel) + '<div class="mut">' + (c.nb || 0) + ' ' + T('commande(s)') + (c.points ? ' · ⭐ ' + c.points : '') + '</div></span>›</div>').join('') + '</div>';
    }
    return '<div class="col" style="flex:1;min-width:0">' + onglets + '<div class="bloc f1 scroll" data-scroll="cli">' + (ui.liste === null && ui.onglet !== 'chercher' ? '<div class="vide">' + T('Chargement…') + '</div>' : corps) + '</div></div>';
  }
};
Object.assign(A, {
  cliOnglet(v){ S.ui.onglet = v; rendre(); },
  async cliCherche(v){ S.ui.q = v; clearTimeout(A._cq); A._cq = setTimeout(async ()=>{ try{ S.ui.res = await api('clients/chercher', { q:v }); rendre(); }catch(e){} }, 250); },
  cliNouveau(ent){ ficheClient({ tel:'', nom:'', credit:{ plafond:0, solde:0 }, entreprise:ent ? { nom:'' } : null }); },
  async cliFiche(tel){ try{ ficheClient(await api('clients/get', { tel })); }catch(e){ toast(e.message, true); } },
  async facReimprimer(n){ const f = await api('clients/facture', { num:n }); if(f) imprimerFacture(f); }
});
/* ---------- CRM : groupes de clients et message WhatsApp préparé, envoyé un par un ---------- */
const CRM_GROUPES = [['anniv', '🎂', 'Anniversaires (7 jours)'], ['perdu', '💤', 'Clients perdus'], ['nouveau', '🌱', 'Nouveaux clients'], ['fidele', '⭐', 'Fidèles'], ['tous', '👥', 'Tous']];
function crmTexte(modele, c, offre){
  let t = String(modele || '');
  if(!offre) t = t.replace(/\s*[:,]?\s*\{offre\}/g, '');
  return t.replace(/\{nom\}/g, c.nom || '').replace(/\{points\}/g, c.points || 0).replace(/\{offre\}/g, offre || '').replace(/\s+([.,!])/g, '$1').replace(/ {2,}/g, ' ').trim();
}
const crmWa = (tel)=>{ let t = String(tel).replace(/\D/g, ''); if(t.startsWith('0')) t = '213' + t.slice(1); else if(t.length === 9) t = '213' + t; return t; };
function rendreCrm(){
  const ui = S.ui, d = ui.liste || { listes:{}, reglages:{ modeles:{} } }, g = ui.crmG || 'anniv', L = d.listes[g] || [], r = d.reglages;
  const offre = ui.crmOffre != null ? ui.crmOffre : (r.offre || ''), modele = ui.crmModele != null ? ui.crmModele : (r.modeles[g] || '');
  const exemple = L.find(c=>!c.pause) || L[0] || { nom:'Karim', points:120 };
  const desc = { anniv:T('Anniversaire dans les 7 prochains jours'), perdu:T('Au moins 2 commandes, plus rien depuis') + ' ' + r.perduJours + ' ' + T('jours'), nouveau:T('Une seule commande, il y a plus de') + ' ' + r.nouveauJours + ' ' + T('jours'), fidele:T('5 commandes ou plus'), tous:T('Tous les clients avec un portable') }[g];
  return '<div class="cats">' + CRM_GROUPES.map(([k, ic, t])=>'<span class="cat ' + (g === k ? 'on' : '') + '" data-a="crmGroupe" data-v="' + k + '">' + ic + ' ' + T(t) + ' <b>' + ((d.listes[k] || []).length) + '</b></span>').join('') + '</div>' +
    '<div class="mut" style="margin:6px 0">' + esc(desc) + ' · ' + T('un client déjà contacté n\'est pas recontacté avant') + ' ' + r.pauseJours + ' ' + T('jours') + (d.sansWhatsapp ? ' · ' + d.sansWhatsapp + ' ' + T('client(s) ne veulent pas de messages') : '') + '</div>' +
    '<div class="form2" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr)"><div><label class="l">' + T('Message') + ' <span class="mut">{nom} {offre} {points}</span></label><textarea id="crm-modele" rows="3" style="width:100%;box-sizing:border-box" data-i="crmModele">' + esc(modele) + '</textarea></div>' +
    '<div><label class="l">' + T('Offre (remplace {offre})') + '</label><input id="crm-offre" data-i="crmOffre" placeholder="' + attr(T('ex. -10 % avec le code MERCI10')) + '" value="' + attr(offre) + '"><div class="mut" style="margin-top:6px">' + T('Aperçu') + ' : ' + esc(crmTexte(modele, exemple, offre)) + '</div>' +
    '<button class="btn c sm" style="margin-top:6px" data-a="crmGarder">💾 ' + T('Garder ce message') + '</button></div></div>' +
    '<table><tr><th>' + T('Client') + '</th><th class="d">' + T('Commandes') + '</th><th class="d masque-tel">' + T('Dépensé') + '</th><th class="masque-tel">' + T('Dernière') + '</th><th></th></tr>' +
    L.map(c=>'<tr style="' + (c.pause ? 'opacity:.5' : '') + '"><td><b>' + esc(c.nom || '—') + '</b><div class="mut">' + esc(c.tel) + (c.naissance ? ' · 🎂 ' + c.naissance.split('-').reverse().join('/') : '') + (c.crmLe ? ' · ✉ ' + jourFr(c.crmLe.slice(0, 10)) : '') + '</div></td><td class="d">' + c.nb + '</td><td class="d masque-tel">' + money(c.total) + '</td><td class="masque-tel">' + (c.derniere ? jourFr(c.derniere.slice(0, 10)) : '—') + '</td>' +
      '<td class="d" style="white-space:nowrap"><button class="btn v sm" data-a="crmEnvoyer" data-v="' + attr(c.tel) + '">📲 WhatsApp</button> <button class="btn c sm" title="' + attr(T('Ne veut plus de messages')) + '" data-a="crmStop" data-v="' + attr(c.tel) + '">🚫</button></td></tr>').join('') +
    (L.length ? '' : '<tr><td colspan="5" class="vide">' + T('Personne dans ce groupe') + '</td></tr>') + '</table>' +
    '<div class="mut" style="margin-top:8px">' + T('WhatsApp ne permet pas l\'envoi groupé automatique : chaque bouton ouvre WhatsApp avec le message prêt, il reste à appuyer sur Envoyer.') + '</div>';
}
Object.assign(A, {
  crmGroupe(v){ S.ui.crmG = v; S.ui.crmModele = null; rendre(); },
  crmModele(v){ S.ui.crmModele = v; },
  crmOffre(v){ S.ui.crmOffre = v; },
  async crmGarder(){
    const d = S.ui.liste, g = S.ui.crmG || 'anniv', m = Object.assign({}, d.reglages.modeles);
    m[g] = document.getElementById('crm-modele').value;
    try{ d.reglages = await api('crm/reglages', Object.assign({}, d.reglages, { modeles:m, offre:document.getElementById('crm-offre').value })); S.ui.crmModele = null; S.ui.crmOffre = null; toast(T('Enregistré')); rendre(); }catch(e){ toast(e.message, true); }
  },
  async crmEnvoyer(tel){
    const d = S.ui.liste, g = S.ui.crmG || 'anniv', c = (d.listes[g] || []).find(x=>x.tel === tel); if(!c) return;
    const modele = document.getElementById('crm-modele').value, offre = document.getElementById('crm-offre').value;
    window.open('https://wa.me/' + crmWa(tel) + '?text=' + encodeURIComponent(crmTexte(modele, c, offre)), '_blank');
    try{ await api('crm/envoye', { tel, quoi:g }); c.crmLe = new Date().toISOString(); c.pause = true; rendre(); }catch(e){ toast(e.message, true); }
  },
  crmStop(tel){
    confirmer(T('Ce client ne recevra plus de messages. Continuer ?'), T('Oui'), true).then(async ok=>{ if(!ok) return;
      try{ await api('crm/stop', { tel, stop:true }); S.ui.listeDe = null; rendre(); }catch(e){ toast(e.message, true); } });
  }
});
function ficheClient(c){
  // lot 2 : plafond et délai de l'ardoise : gérant seul ; dépenses, points, ardoise, historique, anniversaire : fiche complète seulement
  const e = c.entreprise || null, g = estGerant(), complet = !c.limite, ard = c.ardoise || null;
  const mv = (c.mouvements || []).slice(-40).reverse();
  ouvrir(entete('👤 ' + esc(c.nom || c.tel || T('Nouveau client'))) + '<div class="mb">' +
    '<div class="form2"><div><label class="l">' + T('Téléphone') + '</label><input id="cf-tel" value="' + attr(c.tel || '') + '" ' + (c.tel ? 'disabled' : '') + '></div><div><label class="l">' + T('Nom') + '</label><input id="cf-nom" value="' + attr(c.nom || '') + '"></div></div>' +
    '<label class="l">' + T('Adresse') + '</label><input id="cf-adr" value="' + attr(c.adresse || '') + '">' +
    '<div class="form3"><div><label class="l">⚠ ' + T('Allergie') + '</label><input id="cf-all" value="' + attr(c.allergie || '') + '"></div>' + (complet ? '<div><label class="l">🎂 ' + T('Anniversaire (JJ/MM)') + '</label><input id="cf-nai" placeholder="25/12" value="' + attr(c.naissance ? c.naissance.split('-').reverse().join('/') : '') + '"></div>' : '') +
      (g ? '<div><label class="l">' + T('Plafond ardoise (0 = pas d\'ardoise)') + '</label><input id="cf-plaf" type="number" value="' + ((c.credit || {}).plafond || 0) + '"></div><div><label class="l">' + T('Délai pour payer l\'ardoise (jours)') + '</label><input id="cf-delai" type="number" value="' + ((c.credit || {}).delai || 30) + '"></div>' : '') + '</div>' +
    '<label class="l">📝 ' + T('Notes (sonner 2 fois, sans piment…)') + '</label><input id="cf-notes" value="' + attr(c.notes || '') + '">' +
    '<label class="ligne-chk"><input type="checkbox" id="cf-ent" ' + (e ? 'checked' : '') + ' data-c="cfEnt"><span>🏢 ' + T('Entreprise (facture avec NIF / RC)') + '</span></label>' +
    '<div id="cf-entb" style="' + (e ? '' : 'display:none') + '"><div class="form2"><div><label class="l">' + T('Raison sociale') + '</label><input id="cf-en" value="' + attr((e || {}).nom || '') + '"></div><div><label class="l">' + T('Adresse du siège') + '</label><input id="cf-ea" value="' + attr((e || {}).adresse || '') + '"></div></div>' +
      '<div class="form2"><div><label class="l">NIF</label><input id="cf-nif" value="' + attr((e || {}).nif || '') + '"></div><div><label class="l">RC</label><input id="cf-rc" value="' + attr((e || {}).rc || '') + '"></div><div><label class="l">AI</label><input id="cf-ai" value="' + attr((e || {}).ai || '') + '"></div><div><label class="l">NIS</label><input id="cf-nis" value="' + attr((e || {}).nis || '') + '"></div></div></div>' +
    (c.tel && !complet ? '<div class="sep"></div><div class="lig"><span>📒 ' + T('Ardoise') + '</span><b>' + (ard && ard.autorisee ? T('Peut payer à l\'ardoise') + ' · ' + T('il lui reste') + ' ' + money(ard.reste) : T('Pas d\'ardoise')) + '</b></div>' + (c.recompense ? '<div class="mut">⭐ ' + T('Récompense fidélité disponible') + '</div>' : '') : '') +
    (c.tel && complet ? '<div class="sep"></div><div class="lig"><span>' + T('Doit') + '</span><b class="gros">' + money((c.credit || {}).solde || 0) + '</b></div><div class="mut">' + (c.nb || 0) + ' ' + T('commande(s)') + ' · ' + money(c.totalDepense || 0) + (c.points ? ' · ⭐ ' + c.points + ' ' + T('points') : '') + (c.habitude ? ' · ⭐ ' + T('commande habituelle enregistrée') : '') + '</div>' +
      (mv.length ? '<p class="titre" style="margin-top:12px">' + T('Relevé') + '</p><table>' + mv.map(m=>'<tr><td class="mut">' + jourFr((m.le || '').slice(0, 10)) + '</td><td>' + (m.montant > 0 ? T('Commande') + ' #' + (m.num || '') : T('Remboursement') + ' (' + esc(T(S.ref.MODES[m.mode] || '')) + ')') + '</td><td class="d">' + (m.montant > 0 ? '+' : '') + money(m.montant) + '</td></tr>').join('') + '</table>' : '') : '') + '</div>' +
    '<div class="mf" style="flex-wrap:wrap">' + (c.tel && ((c.credit || {}).solde || (ard && ard.autorisee)) ? '<button class="btn v" data-a="cliRembourser" data-v="' + attr(c.tel) + '">💵 ' + T('Il rembourse') + '</button>' : '') +
    (c.tel ? '<button class="btn c" data-a="cliFactureMois" data-v="' + attr(c.tel) + '">🧾 ' + T('Facture du mois') + '</button>' + (complet ? '<button class="btn c" data-a="cliReleve" data-v="' + attr(c.tel) + '">🖨 ' + T('Relevé') + '</button>' : '') : '') +
    '<button class="btn r g f1" data-a="cliEnregistrer">' + T('Enregistrer') + '</button></div>', 'large');
}
Object.assign(A, {
  cfEnt(v){ $('#cf-entb').style.display = v ? '' : 'none'; },
  async cliEnregistrer(){
    const v = (id)=>($('#cf-' + id) || {}).value || '';
    const nai = v('nai').split('/'); const naissance = nai.length === 2 ? pad2(num(nai[1])) + '-' + pad2(num(nai[0])) : '';
    const corps = { tel:v('tel'), nom:v('nom'), adresse:v('adr'), allergie:v('all'), notes:v('notes'),
      entreprise:$('#cf-ent').checked ? { nom:v('en'), adresse:v('ea'), nif:v('nif'), rc:v('rc'), ai:v('ai'), nis:v('nis') } : null };
    if($('#cf-nai')) corps.naissance = naissance;   // lot 2 : l'anniversaire n'est envoyé que par qui le voit
    if(estGerant()){ corps.plafond = num(v('plaf')); corps.delai = num(v('delai')) || 30; }
    if(await act('clients/enregistrer', corps, T('Client enregistré'))){ fermer(); S.ui.liste = null; rendre(); }
  },
  async cliRembourser(tel){
    const m = await demanderTexte(T('Montant remboursé'), { type:'number' }); if(!m) return;
    const mode = await choisirMode(['especes', 'tpe', 'baridimob']); if(!mode) return;
    if(await act('clients/rembourser', { tel, montant:num(m), mode }, T('Remboursement noté'))){ fermerTout(); S.ui.liste = null; rendre(); }
  },
  async cliFactureMois(tel){
    const d = new Date(); const def = d.getFullYear() + '-' + pad2(d.getMonth() + 1);
    const mois = await demanderTexte(T('Quel mois ? (AAAA-MM)'), { valeur:def, rapides:[def, (d.getMonth() ? d.getFullYear() : d.getFullYear() - 1) + '-' + pad2(d.getMonth() || 12)] }); if(!mois) return;
    const f = await act('cmd/facture', { tel, mois });
    if(f && f.num){ fermerTout(); imprimerFacture(f); }
  },
  async cliReleve(tel){
    const c = await api('clients/get', { tel });
    const mv = (c.mouvements || []).slice().reverse();
    imprimerPage('<div style="font:13px Arial;color:#000;padding:24px"><h1>' + esc(S.cfg.resto.nom) + '</h1><h2>' + T('Relevé de compte') + ' — ' + esc((c.entreprise || {}).nom || c.nom || c.tel) + '</h2><p>' + T('Au') + ' ' + jourFr(aujourdhui()) + ' · ' + T('Doit') + ' : <b>' + nb((c.credit || {}).solde || 0) + ' DA</b></p>' +
      '<table style="width:100%;border-collapse:collapse" border="1" cellpadding="5"><tr><th>Date</th><th>' + T('Opération') + '</th><th>' + T('Montant') + '</th></tr>' + mv.map(m=>'<tr><td>' + jourFr((m.le || '').slice(0, 10)) + '</td><td>' + (m.montant > 0 ? T('Commande') + ' #' + (m.num || '') : T('Remboursement')) + '</td><td style="text-align:right">' + nb(m.montant) + '</td></tr>').join('') + '</table></div>');
  }
});
