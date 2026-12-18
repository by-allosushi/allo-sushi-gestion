'use strict';
/* Allo Sushi — Caisse maison : mise en page des bons imprimés (cuisine, addition, ticket client, rapport Z). */
const { Bon } = require('./impression');
const { money, heure } = require('./outils');
const { MODES, TYPES, NATURES } = require('./constantes');

const dt = (iso)=>{ const d = new Date(iso); return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear() + ' ' + heure(iso); };
const jourFr = (j)=>{ const p = String(j || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : j; };
const qui = (c)=>c.type === 'salle' ? 'TABLE ' + c.table : (c.type === 'livraison' ? 'LIVRAISON' : 'A EMPORTER');
const prixNet = (s)=>money(s).replace(' DA', '');

/* Bon cuisine d'un poste : seulement les plats de ce poste, fait pour être lu de loin.
   Poste en bandeau noir, table en très gros, quantités en blanc sur noir, notes en gras,
   allergie en bandeau, doubles traits ; pas de prix. */
const CANAL = { salle:'SUR PLACE', emporter:'A EMPORTER', livraison:'LIVRAISON' };
function grosTitre(c){ return c.type === 'salle' ? 'TABLE ' + c.table : '#' + c.num; }
function bonCuisine(cfg, imp, c, lignes, envoi, poste){
  const L = imp.largeur || 48;
  const P = (cfg.postes || []).find(p=>p.id === poste);
  const items = [];
  for(const l of lignes){ const parts = l.parts.filter(p=>p.poste === poste); if(parts.length) items.push({ l, parts }); }
  if(!items.length) return null;
  const b = new Bon(L);
  b.align('c').gras(true).ln(((cfg.resto || {}).nom || 'Allo Sushi').toUpperCase() + '  -  ' + (CANAL[c.type] || '')).gras(false);
  b.bandeau(P ? P.nom.toUpperCase() : String(poste).toUpperCase(), 2, 2);
  b.align('c').taille(3, 3).gras(true).ln(grosTitre(c)).taille(1, 1);
  if(envoi > 1) b.inverse(true).ln('  SUITE ' + envoi + '  ').inverse(false);
  b.align('l').gras(true).lr(heure(new Date().toISOString()), c.serveur ? 'Serveur : ' + c.serveur : '').gras(false);
  const d2 = c.type === 'salle' ? (c.couverts ? c.couverts + ' pers.' : '') : ((c.client && c.client.nom) || '');
  b.lr('Commande #' + c.num, d2);
  if(c.type === 'livraison' && c.pretPour) b.lr('', 'Prête pour ' + heure(c.pretPour));
  b.trait('=');
  items.forEach(({ l, parts }, i)=>{
    if(i) b.ln('- '.repeat(Math.floor(L / 2)));
    const q = ' ' + l.qte + ' ';
    const larg = Math.floor(L / 2) - q.length - 1;
    const morceaux = require('./impression').couperTexte(l.nom, larg);
    b.taille(2, 2).gras(true).inverse(true).txt(q).inverse(false).ln(' ' + morceaux[0]);
    for(const m of morceaux.slice(1)) b.ln(' '.repeat(q.length + 1) + m);
    b.taille(1, 1);
    const retrait = (t, pre)=>{ require('./impression').couper(t, L - 7).forEach((m, k)=>b.ln((k ? '       ' : '     ' + pre + ' ') + m)); };
    if(!(parts.length === 1 && parts[0].n === l.nom)) { b.gras(false); for(const p of parts) retrait(p.n, '-'); }
    b.gras(true);
    for(const o of l.opts || []) retrait(o.n, '+');
    if(l.note){ b.taille(1, 2); retrait(l.note, '>'); b.taille(1, 1); }
    b.gras(false);
  });
  b.trait('=');
  const allergie = (c.client && c.client.allergie) || c.allergie;
  if(allergie){ b.bandeau('ALLERGIE : ' + allergie, 1, 2); }
  if(c.note) b.gras(true).bloc('NOTE : ' + c.note, L).gras(false);
  if(c.suite) b.align('c').gras(true).ln('-- Suite à venir : ' + c.suite + ' --').gras(false);
  b.align('c').ln('bon n° ' + c.num + (envoi > 1 ? '-' + envoi : '')).avance(3).couper();
  return b.buffer();
}

function bonAnnulation(cfg, imp, c, lignes, poste){
  const b = new Bon(imp.largeur);
  b.align('c').taille(2, 2).gras(true).ln('*** ANNULE ***').taille(1, 1).ln(qui(c) + '  -  N° ' + c.num).gras(false).align('l').trait();
  let n = 0;
  for(const l of lignes){
    const parts = l.parts.filter(p=>p.poste === poste); if(!parts.length) continue; n++;
    b.taille(1, 2).gras(true).bloc(l.qte + ' x ' + l.nom).taille(1, 1).gras(false);
    if(l.annule && l.annule.motif) b.bloc('   Motif : ' + l.annule.motif);
  }
  if(!n) return null;
  b.trait().avance(3).couper();
  return b.buffer();
}

function entete(b, cfg){
  const r = cfg.resto || {};
  b.align('c').taille(2, 2).gras(true).ln(r.nom || 'Allo Sushi').taille(1, 1).gras(false);
  if(r.adresse) b.bloc(r.adresse);
  if(r.tel) b.ln('Tel : ' + r.tel);
  b.align('l').trait();
}

function lignesPrix(b, c){
  for(const l of c.lignes){
    if(l.statut === 'annule') continue;
    b.lr(l.qte + ' x ' + l.nom, l.offert ? 'OFFERT' : prixNet(l.prix * l.qte));
    for(const o of l.opts || []) if(o.sup) b.ln('    + ' + o.n + ' (' + prixNet(o.sup) + ')');
  }
}

/* Addition (avant paiement) ou ticket client (après paiement) */
function ticket(cfg, imp, c, M, paye){
  const b = new Bon(imp.largeur);
  entete(b, cfg);
  b.gras(true).lr((paye ? 'TICKET N° ' : 'ADDITION N° ') + c.num, qui(c)).gras(false);
  b.lr(dt(paye && c.payeLe ? c.payeLe : new Date().toISOString()), c.serveur || '');
  if(c.client && (c.client.nom || c.client.tel)) b.bloc('Client : ' + [c.client.nom, c.client.tel].filter(Boolean).join(' - '));
  if(c.type === 'livraison' && c.client && c.client.adresse) b.bloc('Adresse : ' + c.client.adresse);
  b.trait();
  lignesPrix(b, c);
  b.trait();
  const st = M.sousTotal(c), rem = M.valeurRemise(c);
  if(rem || c.fraisLivraison) b.lr('Sous-total', money(st));
  if(rem) b.lr((c.remise.code ? 'Code ' + c.remise.code : c.remise.points ? 'Fidélité' : 'Remise') + (c.remise.type === 'pct' ? ' ' + c.remise.val + ' %' : ''), '-' + money(rem));
  if(c.type === 'livraison' && c.fraisLivraison) b.lr('Livraison', money(c.fraisLivraison));
  if(c.nature && c.nature !== 'normal') b.ln(NATURES[c.nature].toUpperCase());
  b.taille(1, 2).gras(true).lr('TOTAL', money(M.total(c))).taille(1, 1).gras(false);
  if(paye){
    for(const p of c.paiements){
      b.lr((MODES[p.mode] || p.mode) + (p.bon ? ' ' + p.bon : ''), money(p.montant));
      if(p.pourboire) b.lr('  Pourboire', money(p.pourboire));
      if(p.recu != null) b.lr('  Reçu ' + money(p.recu), 'Rendu ' + money(p.rendu));
    }
    if(c.pointsGagnes) b.ln('Points fidélité gagnés : ' + c.pointsGagnes);
  } else if(c.paiements.length){
    const deja = c.paiements.reduce((s, p)=>s + p.montant, 0);
    b.lr('Déjà payé', money(deja)).gras(true).lr('RESTE A PAYER', money(M.total(c) - deja)).gras(false);
  }
  if(!paye && c.type === 'livraison'){
    b.trait();
    if(c.client && c.client.tel) b.gras(true).ln('Tel client : ' + c.client.tel).gras(false);
    if(c.paieAvec) b.lr('Le client paie avec', money(c.paieAvec)).gras(true).lr('MONNAIE A RENDRE', money(c.paieAvec - M.total(c))).gras(false);
    if(c.livreur) b.ln('Livreur : ' + c.livreur);
  }
  if(c.facture) b.ln('Facture n° ' + c.facture);
  b.trait();
  if(cfg.resto && cfg.resto.pied) b.align('c').bloc(cfg.resto.pied).align('l');
  b.avance(4).couper();
  return b.buffer();
}

/* Partage en parts égales : un petit bon par personne */
function bonPart(cfg, imp, c, i, n, montant){
  const b = new Bon(imp.largeur);
  entete(b, cfg);
  b.gras(true).lr('ADDITION N° ' + c.num, qui(c)).gras(false);
  b.lr('Part ' + i + ' / ' + n, money(montant));
  b.trait().avance(3).couper();
  return b.buffer();
}

function rapportZ(cfg, imp, R){
  const b = new Bon(imp.largeur);
  entete(b, cfg);
  b.align('c').taille(2, 2).gras(true).ln('RAPPORT Z').taille(1, 1).ln('Journée du ' + jourFr(R.jour)).gras(false);
  if(R.cloture) b.ln('Clôturé ' + dt(R.cloture.le) + ' par ' + R.cloture.par);
  b.align('l').trait();
  // lot 2 : le Z est imprimé avec ce que la personne a le droit de voir (une ligne absente du rapport n'est pas imprimée)
  const da = (v)=>v == null ? '' : money(v), nbS = (v)=>v == null ? '' : ' (' + v + ')';
  if(R.ca != null) b.gras(true).lr('CHIFFRE D\'AFFAIRES', money(R.ca)).gras(false);
  if(R.nbCmd != null) b.lr('Commandes', String(R.nbCmd));
  if(R.ticketMoyen != null) b.lr('Ticket moyen', money(R.ticketMoyen));
  if(R.couverts) b.lr('Couverts', String(R.couverts));
  if(R.parMode){ b.trait().ln('PAR MOYEN DE PAIEMENT'); for(const [k, v] of Object.entries(R.parMode)) b.lr('  ' + (MODES[k] || k), money(v)); }
  if(R.reglementsCredit) b.lr('  Remb. crédits clients', money(R.reglementsCredit));
  if(R.parType){ b.trait().ln('PAR CANAL'); for(const [k, v] of Object.entries(R.parType)) b.lr('  ' + (TYPES[k] || k) + nbS(v.nb), da(v.ca)); }
  if(R.livraison) b.lr('  dont frais de livraison', money(R.livraison));
  if(R.parServeur){ b.trait().ln('PAR SERVEUR / CAISSIER'); for(const [k, v] of Object.entries(R.parServeur)) b.lr('  ' + k + nbS(v.nb), da(v.ca)); }
  b.trait().ln('CONTROLE');
  b.lr('  Remises (' + R.remises.length + ')', da(R.totRemises));
  b.lr('  Annulations (' + R.annulations.length + ')', da(R.totAnnul));
  b.lr('  Plats offerts (' + R.offerts.length + ')', da(R.totOfferts));
  for(const [k, v] of Object.entries(R.natures)) b.lr('  ' + (NATURES[k] || k) + ' (' + v.nb + ')', da(v.valeur));
  if((R.fraisModifies || []).length) b.lr('  Frais livraison offerts/changes (' + R.fraisModifies.length + ')', da(R.totFraisModifies));   // lot 6
  if(R.annuleesCmd) b.lr('  Commandes annulées', String(R.annuleesCmd));
  for(const r of R.remises) b.bloc('   - N°' + r.num + (r.valeur != null ? ' ' + money(r.valeur) : '') + ' ' + r.par + (r.accord ? ' (ok ' + r.accord + ')' : '') + ' : ' + r.motif);
  for(const f of R.fraisModifies || []) b.bloc('   - Livraison N°' + f.num + (f.tarif != null ? ' ' + money(f.tarif) + ' -> ' + money(f.frais) : '') + ' ' + f.par + (f.accord ? ' (ok ' + f.accord + ')' : '') + ' : ' + f.motif);
  for(const a of R.annulations) b.bloc('   - N°' + a.num + ' ' + a.qte + 'x ' + a.nom + ' ' + a.par + ' : ' + a.motif + (a.perte ? ' [perte]' : ''));
  if(Object.keys(R.tempsPrep || {}).length){
    b.trait().ln('TEMPS DE PREPARATION');
    for(const [k, t] of Object.entries(R.tempsPrep)) b.lr('  ' + (((cfg.postes || []).find(p=>p.id === k) || {}).nom || k) + ' : moy. ' + String(t.moyenne).replace('.', ',') + ' min', t.retards + ' retard(s)');
  }
  if(R.topPlats.length){ b.trait().ln('TOP PLATS'); for(const p of R.topPlats.slice(0, 5)) b.lr('  ' + p.nom, String(p.qte)); }
  if(R.pourboires){ b.trait().lr('POURBOIRES (hors CA)', money(R.pourboires)); for(const [k, v] of Object.entries(R.pourboiresParServeur)) b.lr('  ' + k, money(v)); }
  if(R.ventesBons) b.lr('Bons cadeaux vendus (hors CA)', money(R.ventesBons));
  if(Object.keys(R.parLivreur || {}).length){ b.trait().ln('LIVREURS'); for(const [k, v] of Object.entries(R.parLivreur)) b.lr('  ' + k + (v.nb != null ? ' (' + v.nb + ' courses)' : ''), da(v.montant)); }
  if((R.emballages || []).length){ b.trait().ln('EMBALLAGES SORTIS'); for(const e of R.emballages) b.lr('  ' + e.nom, String(e.q)); }
  if((R.pertes || []).length){ b.trait().lr('PLATS REFAITS (' + R.pertes.length + ')', da(R.totPertes)); for(const p of R.pertes) b.bloc('   - N°' + p.num + ' ' + p.nom + ' : ' + p.motif); }
  if(R.avis && R.avis.n) b.trait().lr('AVIS CLIENTS (' + R.avis.n + ')', String(R.avis.moyenne).replace('.', ',') + ' / 5');
  b.trait().ln('CAISSE');
  if(R.fond != null) b.lr('  Fond de caisse', money(R.fond || 0));
  if(R.totSorties){ b.lr('  Sorties (' + R.sorties.length + ')', '-' + money(R.totSorties)); for(const x of R.sorties) b.bloc('   - ' + money(x.montant) + ' ' + x.motif + ' (' + x.par + ')'); }
  if(R.tiroirs) b.lr('  Tiroir ouvert sans vente', R.tiroirs + ' fois');
  if(R.especesAttendues != null) b.gras(true).lr('  Espèces attendues', money(R.especesAttendues)).gras(false);
  if(R.compte){ if(R.compte.total != null) b.lr('  Espèces comptées', money(R.compte.total)); if(R.compte.ecart != null) b.gras(true).lr('  ECART', (R.compte.ecart > 0 ? '+' : '') + money(R.compte.ecart)).gras(false); if(R.compte.commentaire) b.bloc('  ' + R.compte.commentaire); }
  // lot 3 : chaque tiroir à part (fond, espèces attendues, compté, écart et sa justification), selon ce que la personne a le droit de voir
  const tir = Object.entries(R.caisses || {});
  if(tir.length > 1) for(const [, t] of tir){
    b.trait().gras(true).ln('TIROIR ' + String(t.nom || '').toUpperCase()).gras(false);
    if(t.fond != null) b.lr('  Fond de caisse', money(t.fond));
    if(t.especes != null) b.lr('  Ventes en espèces', money(t.especes));
    if(t.pourboires) b.lr('  Pourboires en espèces', money(t.pourboires));
    if(t.sorties) b.lr('  Sorties (' + t.nbSorties + ')', '-' + money(t.sorties));
    if(t.tiroirs) b.lr('  Ouvert sans vente', t.tiroirs + ' fois');
    if(t.attendu != null) b.gras(true).lr('  Espèces attendues', money(t.attendu)).gras(false);
    const c = t.compte;
    if(c){ if(c.total != null) b.lr('  Compté (' + c.par + ')', money(c.total)); if(c.ecart != null) b.gras(true).lr('  ECART', (c.ecart > 0 ? '+' : '') + money(c.ecart)).gras(false); if(c.justification) b.bloc('  Justification : ' + c.justification); }
  }
  if(R.pourboires && R.pourboiresEspeces != null && R.pourboiresEspeces !== R.pourboires) b.lr('  dont pourboires en espèces', money(R.pourboiresEspeces));
  if((R.reportees || []).length){ b.trait().ln('REPORTEES SUR LE ' + jourFr(R.reportees[0].vers) + ' (' + R.reportees.length + ')'); for(const o of R.reportees) b.bloc('   - ' + (o.table ? 'Table ' + o.table + ' ' : '') + 'N°' + o.numAvant + ' -> N°' + o.num); }
  if(R.ouvertes.length){ b.trait().gras(true).ln('ATTENTION : ' + R.ouvertes.length + ' commande(s) encore ouverte(s)').gras(false); }
  b.trait().avance(4).couper();
  return b.buffer();
}

/* Plat à refaire : bon bien visible pour le poste */
function bonRefaire(cfg, imp, c, l, poste){
  const parts = l.parts.filter(p=>p.poste === poste); if(!parts.length) return null;
  const b = new Bon(imp.largeur || 48);
  b.bandeau('A REFAIRE', 2, 2);
  b.align('c').taille(3, 3).gras(true).ln(grosTitre(c)).taille(1, 1);
  b.align('l').lr(heure(new Date().toISOString()), 'Commande #' + c.num).trait('=');
  b.taille(2, 2).gras(true).inverse(true).txt(' ' + l.qte + ' ').inverse(false).ln(' ' + l.nom).taille(1, 1);
  for(const o of l.opts || []) b.ln('     + ' + o.n);
  if(l.note) b.gras(true).bloc('     > ' + l.note).gras(false);
  const r = (parts[0].refaits || []).slice(-1)[0];
  if(r) b.trait().bloc('Raison : ' + r.motif + ' (' + r.par + ')');
  b.trait('=').avance(3).couper();
  return b.buffer();
}

/* Bon cadeau imprimé pour le client */
function bonCadeau(cfg, imp, bon){
  const b = new Bon(imp.largeur || 48);
  entete(b, cfg);
  b.bandeau('BON CADEAU', 2, 2);
  b.align('c').taille(2, 2).gras(true).ln(money(bon.montant)).taille(1, 1).gras(false);
  if(bon.pour) b.ln('Pour : ' + bon.pour);
  if(bon.de) b.ln('De la part de : ' + bon.de);
  b.ln('').taille(2, 1).gras(true).ln(bon.code).taille(1, 1).gras(false);
  b.ln('Émis le ' + dt(bon.le) + (bon.fin ? '  -  valable jusqu\'au ' + jourFr(bon.fin) : ''));
  b.ln('À présenter en caisse').align('l').trait().avance(4).couper();
  return b.buffer();
}

/* Version HTML des bons (imprimée en image par la version Windows : permet l'arabe) */
const echap = (s)=>String(s == null ? '' : s).replace(/[&<>"]/g, c=>({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]));
const CSS_PAPIER = 'body{margin:0;background:#fff;color:#000;font:600 22px/1.25 "Segoe UI",Tahoma,Arial,sans-serif;width:WIDTHpx}' +
  '.c{text-align:center}.inv{background:#000;color:#fff;text-align:center;font-weight:900;padding:6px 0;font-size:34px}' +
  '.xx{font-size:64px;font-weight:900;text-align:center;line-height:1.05}.lr{display:flex;justify-content:space-between;gap:10px}' +
  '.eq{border-top:5px double #000;margin:8px 0}.tr{border-top:2px dashed #000;margin:6px 0}.l{display:flex;gap:10px;align-items:flex-start;font-size:32px;font-weight:800;margin:6px 0}.l>span:not(.q),.n{unicode-bidi:plaintext}' +
  '.q{background:#000;color:#fff;min-width:52px;text-align:center;border-radius:4px}.s{margin-inline-start:64px;font-size:24px}.al{border:4px solid #000;text-align:center;font-weight:900;padding:6px;font-size:28px}' +
  '.big{font-size:34px;font-weight:900}.ar{direction:rtl;font-family:Tahoma,"Segoe UI",Arial,sans-serif}';
function pageHtml(corps, largeurPx, rtl){ return '<!DOCTYPE html><html' + (rtl ? ' dir="rtl"' : '') + '><head><meta charset="utf-8"><style>' + CSS_PAPIER.replace('WIDTH', largeurPx) + '</style></head><body>' + corps + '</body></html>'; }

function bonCuisineHtml(cfg, c, lignes, envoi, poste, langue){
  const ar = langue === 'ar';
  const P = (cfg.postes || []).find(p=>p.id === poste) || { nom:poste };
  const items = [];
  for(const l of lignes){ const parts = l.parts.filter(p=>p.poste === poste); if(parts.length) items.push({ l, parts }); }
  if(!items.length) return null;
  const T = ar ? { table:'طاولة', suite:'تتمة', serveur:'النادل', allergie:'حساسية', note:'ملاحظة', canal:{ salle:'في المطعم', emporter:'سفري', livraison:'توصيل' } }
               : { table:'TABLE', suite:'SUITE', serveur:'Serveur', allergie:'ALLERGIE', note:'NOTE', canal:CANAL };
  let h = '<div class="c">' + echap((cfg.resto || {}).nom || 'Allo Sushi') + ' — ' + echap(T.canal[c.type] || '') + '</div>';
  h += '<div class="inv">' + echap(ar ? (P.nom_ar || P.nom) : String(P.nom).toUpperCase()) + '</div>';
  h += '<div class="xx">' + (c.type === 'salle' ? T.table + ' ' + echap(c.table) : '#' + c.num) + '</div>';
  if(envoi > 1) h += '<div class="inv" style="font-size:24px">' + T.suite + ' ' + envoi + '</div>';
  h += '<div class="lr"><span>' + heure(new Date().toISOString()) + '</span><span>' + (c.serveur ? T.serveur + ' : ' + echap(c.serveur) : '') + '</span></div>';
  h += '<div class="lr"><span>#' + c.num + '</span><span>' + (c.couverts ? c.couverts + (ar ? ' أشخاص' : ' pers.') : '') + '</span></div><div class="eq"></div>';
  items.forEach(({ l, parts }, i)=>{
    if(i) h += '<div class="tr"></div>';
    h += '<div class="l"><span class="q">' + l.qte + '</span><span>' + echap(ar && l.nom_ar ? l.nom_ar : l.nom) + '</span></div>';
    if(!(parts.length === 1 && parts[0].n === l.nom)) for(const p of parts) h += '<div class="s">– ' + echap(p.n) + '</div>';
    for(const o of l.opts || []) h += '<div class="s">+ ' + echap(ar && o.n_ar ? o.n_ar : o.n) + '</div>';
    if(l.note) h += '<div class="s big">▶ ' + echap(l.note) + '</div>';
  });
  h += '<div class="eq"></div>';
  if(c.allergie) h += '<div class="al">⚠ ' + T.allergie + ' : ' + echap(c.allergie) + '</div>';
  if(c.note) h += '<div><b>' + T.note + ' :</b> ' + echap(c.note) + '</div>';
  if(c.suite) h += '<div class="c">— ' + (ar ? 'تتمة لاحقا' : 'Suite à venir') + ' : ' + echap(c.suite) + ' —</div>';
  return { html:h, rtl:ar };
}

function ticketHtml(cfg, c, M, paye, langue){
  const ar = langue === 'ar', duo = langue === 'fr+ar';
  const r = cfg.resto || {};
  const L = (fr, a)=>ar ? a : duo ? fr + ' / ' + a : fr;
  let h = '';
  if((cfg.theme || {}).logo) h += '<div class="c"><img src="' + cfg.theme.logo + '" style="max-width:220px;max-height:160px"></div>';
  h += '<div class="c big">' + echap(r.nom || 'Allo Sushi') + '</div>';
  if(r.adresse) h += '<div class="c">' + echap(r.adresse) + '</div>';
  if(r.tel) h += '<div class="c">' + echap(r.tel) + '</div>';
  h += '<div class="tr"></div><div class="lr big"><span>' + (paye ? L('TICKET', 'وصل') : L('ADDITION', 'الحساب')) + ' #' + c.num + '</span><span>' +
    (c.type === 'salle' ? L('Table', 'طاولة') + ' ' + echap(c.table) : c.type === 'livraison' ? L('Livraison', 'توصيل') : L('À emporter', 'سفري')) + '</span></div>';
  h += '<div class="lr"><span>' + dt(paye && c.payeLe ? c.payeLe : new Date().toISOString()) + '</span><span>' + echap(c.serveur || '') + '</span></div><div class="tr"></div>';
  for(const l of c.lignes){
    if(l.statut === 'annule') continue;
    const nom = ar && l.nom_ar ? l.nom_ar : duo && l.nom_ar ? l.nom + '<br><span class="ar">' + echap(l.nom_ar) + '</span>' : echap(l.nom);
    h += '<div class="lr"><span>' + l.qte + ' × ' + (ar || !duo ? echap(ar && l.nom_ar ? l.nom_ar : l.nom) : nom) + '</span><span>' + (l.offert ? L('OFFERT', 'مجاني') : prixNet(l.prix * l.qte)) + '</span></div>';
  }
  h += '<div class="tr"></div>';
  const rem = M.valeurRemise(c);
  if(rem) h += '<div class="lr"><span>' + L('Remise', 'تخفيض') + '</span><span>-' + money(rem) + '</span></div>';
  if(c.type === 'livraison' && c.fraisLivraison) h += '<div class="lr"><span>' + L('Livraison', 'التوصيل') + '</span><span>' + money(c.fraisLivraison) + '</span></div>';
  h += '<div class="lr big"><span>' + L('TOTAL', 'المجموع') + '</span><span>' + money(M.total(c)) + '</span></div>';
  if(paye) for(const p of c.paiements){
    h += '<div class="lr"><span>' + echap(MODES[p.mode] || p.mode) + '</span><span>' + money(p.montant) + '</span></div>';
    if(p.recu != null) h += '<div class="lr"><span>' + L('Reçu', 'المستلم') + ' ' + money(p.recu) + '</span><span>' + L('Rendu', 'الباقي') + ' ' + money(p.rendu) + '</span></div>';
  }
  h += '<div class="tr"></div>';
  if(r.pied && !ar) h += '<div class="c">' + echap(r.pied) + '</div>';
  if(r.pied_ar && (ar || duo)) h += '<div class="c ar">' + echap(r.pied_ar) + '</div>';
  return { html:h, rtl:ar };
}

function test(imp){
  const b = new Bon(imp.largeur);
  b.align('c').taille(2, 2).gras(true).ln('TEST').taille(1, 1).gras(false).ln(imp.nom || 'Imprimante').ln(imp.type === 'windows' ? 'Windows : ' + imp.nomWindows : imp.ip + ':' + imp.port);
  b.ln('Accents : é è à ç ù ô €').ln(new Date().toLocaleString('fr-FR')).align('l').trait().lr('Gauche', 'Droite').avance(3).couper();
  return b.buffer();
}

module.exports = { grosTitre, bonCuisine, bonAnnulation, ticket, bonPart, rapportZ, test, bonRefaire, bonCadeau, bonCuisineHtml, ticketHtml, pageHtml };
