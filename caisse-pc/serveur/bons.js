'use strict';
/* Allo Sushi — Caisse maison : mise en page des bons imprimés (cuisine, addition, ticket client, rapport Z). */
const { Bon } = require('./impression');
const { money, heure, MODES, TYPES, NATURES } = require('./metier');

const dt = (iso)=>{ const d = new Date(iso); return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear() + ' ' + heure(iso); };
const jourFr = (j)=>{ const p = String(j || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : j; };
const qui = (c)=>c.type === 'salle' ? 'TABLE ' + c.table : (c.type === 'livraison' ? 'LIVRAISON' : 'A EMPORTER');
const prixNet = (s)=>money(s).replace(' DA', '');

/* Bon cuisine d'un poste : seulement les plats de ce poste, en gros caractères */
function bonCuisine(cfg, imp, c, lignes, envoi, poste){
  const b = new Bon(imp.largeur);
  const P = (cfg.postes || []).find(p=>p.id === poste);
  b.align('c').taille(2, 2).gras(true).ln(qui(c)).taille(1, 1);
  b.ln((P ? P.nom.toUpperCase() : poste) + '  -  N° ' + c.num + (envoi > 1 ? '  (suite ' + envoi + ')' : ''));
  b.gras(false).ln(heure(new Date().toISOString()) + '  ' + (c.serveur || '') + (c.couverts ? '  ' + c.couverts + ' couv.' : ''));
  b.align('l').trait('=');
  let n = 0;
  for(const l of lignes){
    const parts = l.parts.filter(p=>p.poste === poste);
    if(!parts.length) continue;
    n++;
    b.taille(1, 2).gras(true);
    if(parts.length === 1 && parts[0].n === l.nom) b.bloc(l.qte + ' x ' + l.nom, imp.largeur);
    else { b.bloc(l.qte + ' x ' + l.nom, imp.largeur); b.gras(false); for(const p of parts) b.bloc('   > ' + p.n, imp.largeur); }
    b.taille(1, 1).gras(false);
    for(const o of l.opts || []) b.ln('   + ' + o.n);
    if(l.note) b.gras(true).bloc('   !! ' + l.note, imp.largeur).gras(false);
  }
  if(!n) return null;
  if(c.note) b.trait().gras(true).bloc('NOTE : ' + c.note).gras(false);
  b.trait('=').avance(3).couper();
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
  if(rem) b.lr('Remise' + (c.remise.type === 'pct' ? ' ' + c.remise.val + ' %' : ''), '-' + money(rem));
  if(c.type === 'livraison' && c.fraisLivraison) b.lr('Livraison', money(c.fraisLivraison));
  if(c.nature && c.nature !== 'normal') b.ln(NATURES[c.nature].toUpperCase());
  b.taille(1, 2).gras(true).lr('TOTAL', money(M.total(c))).taille(1, 1).gras(false);
  if(paye){
    for(const p of c.paiements){
      b.lr(MODES[p.mode] || p.mode, money(p.montant));
      if(p.recu != null) b.lr('  Reçu ' + money(p.recu), 'Rendu ' + money(p.rendu));
    }
  } else if(c.paiements.length){
    const deja = c.paiements.reduce((s, p)=>s + p.montant, 0);
    b.lr('Déjà payé', money(deja)).gras(true).lr('RESTE A PAYER', money(M.total(c) - deja)).gras(false);
  }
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
  b.gras(true).lr('CHIFFRE D\'AFFAIRES', money(R.ca)).gras(false);
  b.lr('Commandes', String(R.nbCmd)); b.lr('Ticket moyen', money(R.ticketMoyen));
  if(R.couverts) b.lr('Couverts', String(R.couverts));
  b.trait().ln('PAR MOYEN DE PAIEMENT');
  for(const [k, v] of Object.entries(R.parMode)) b.lr('  ' + (MODES[k] || k), money(v));
  if(R.reglementsCredit) b.lr('  Remb. crédits clients', money(R.reglementsCredit));
  b.gras(true).lr('Espèces attendues', money(R.especesAttendues)).gras(false);
  b.trait().ln('PAR CANAL');
  for(const [k, v] of Object.entries(R.parType)) b.lr('  ' + (TYPES[k] || k) + ' (' + v.nb + ')', money(v.ca));
  if(R.livraison) b.lr('  dont frais de livraison', money(R.livraison));
  b.trait().ln('PAR SERVEUR / CAISSIER');
  for(const [k, v] of Object.entries(R.parServeur)) b.lr('  ' + k + ' (' + v.nb + ')', money(v.ca));
  b.trait().ln('CONTROLE');
  b.lr('  Remises (' + R.remises.length + ')', money(R.totRemises));
  b.lr('  Annulations (' + R.annulations.length + ')', money(R.totAnnul));
  b.lr('  Plats offerts (' + R.offerts.length + ')', money(R.totOfferts));
  for(const [k, v] of Object.entries(R.natures)) b.lr('  ' + (NATURES[k] || k) + ' (' + v.nb + ')', money(v.valeur));
  if(R.annuleesCmd) b.lr('  Commandes annulées', String(R.annuleesCmd));
  for(const r of R.remises) b.bloc('   - N°' + r.num + ' ' + money(r.valeur) + ' ' + r.par + (r.accord ? ' (ok ' + r.accord + ')' : '') + ' : ' + r.motif);
  for(const a of R.annulations) b.bloc('   - N°' + a.num + ' ' + a.qte + 'x ' + a.nom + ' ' + a.par + ' : ' + a.motif + (a.perte ? ' [perte]' : ''));
  if(Object.keys(R.tempsPrep).length){
    b.trait().ln('TEMPS DE PREPARATION');
    for(const [k, t] of Object.entries(R.tempsPrep)) b.lr('  ' + (((cfg.postes || []).find(p=>p.id === k) || {}).nom || k) + ' : moy. ' + String(t.moyenne).replace('.', ',') + ' min', t.retards + ' retard(s)');
  }
  if(R.topPlats.length){ b.trait().ln('TOP PLATS'); for(const p of R.topPlats.slice(0, 5)) b.lr('  ' + p.nom, String(p.qte)); }
  if(R.ouvertes.length){ b.trait().gras(true).ln('ATTENTION : ' + R.ouvertes.length + ' commande(s) encore ouverte(s)').gras(false); }
  b.trait().avance(4).couper();
  return b.buffer();
}

function test(imp){
  const b = new Bon(imp.largeur);
  b.align('c').taille(2, 2).gras(true).ln('TEST').taille(1, 1).gras(false).ln(imp.nom || 'Imprimante').ln(imp.type === 'windows' ? 'Windows : ' + imp.nomWindows : imp.ip + ':' + imp.port);
  b.ln('Accents : é è à ç ù ô €').ln(new Date().toLocaleString('fr-FR')).align('l').trait().lr('Gauche', 'Droite').avance(3).couper();
  return b.buffer();
}

module.exports = { bonCuisine, bonAnnulation, ticket, bonPart, rapportZ, test };
