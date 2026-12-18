'use strict';
/* Lot 2 : qui voit quoi.
   - Autorisations de lecture par blocs (constantes.LECTURE), réglées par le gérant par rôle (cfg.lectureRoles) et par employé (staff.lecture).
   - Tout passe par le serveur : un bloc non donné n'est jamais envoyé à l'appareil (rapport, tableau, commandes, réglages, fiches clients).
   - Règle fixe, non réglable : celui qui compte un tiroir ne voit jamais le montant attendu de ce comptage (ni l'écart qui le révèle). */
const { err, nowISO } = require('./outils');
const { LECTURE, LECTURE_ROLES, DROITS_INTERDITS, GEST_INTERDITS, DROITS, ROLES } = require('./constantes');

const copie = (o)=>JSON.parse(JSON.stringify(o));
const sansValeur = (l)=>(l || []).map(x=>{ const y = Object.assign({}, x); delete y.valeur; return y; });

module.exports = {
  /* ---------- autorisations de lecture ---------- */
  lectureRoles(){
    const c = (this.cfg() || {}).lectureRoles || {};
    const out = {};
    for(const r of Object.keys(LECTURE_ROLES)) out[r] = Array.isArray(c[r]) ? c[r].filter(b=>LECTURE[b]) : LECTURE_ROLES[r].slice();
    return out;
  },
  lectureDe(st){
    const d = {};
    if(!st) return d;
    if(st.role === 'admin'){ for(const b of Object.keys(LECTURE)) d[b] = true; return d; }   // le gérant voit tout, toujours
    const base = this.lectureRoles()[st.role] || [];
    for(const b of Object.keys(LECTURE)) d[b] = base.includes(b);
    for(const [b, v] of Object.entries(st.lecture || {})) if(LECTURE[b]) d[b] = !!v;
    return d;
  },
  voit(st, bloc){ return !!this.lectureDe(st)[bloc]; },
  exigerLecture(st, bloc){ if(!this.voit(st, bloc)) err('Information non autorisée : ' + (LECTURE[bloc] || bloc) + ' (réglage du gérant)', 403); },
  exigerGerant(st, quoi){ if(!st || st.role !== 'admin') err('Réservé au gérant' + (quoi ? ' : ' + quoi : ''), 403); },
  /* accord du gérant tapé sur place (son code) quand l'employé n'est pas le gérant */
  exigerGerantOuAccord(st, accord){
    if(st && st.role === 'admin') return null;
    if(!accord || !accord.staff) err('ACCORD:gerant', 403);
    const g = this.verifierPin(accord.staff, accord.pin);
    if(g.role !== 'admin') err('Seul le gérant peut donner cet accord', 403);
    return g;
  },
  /* lecture propre envoyée par l'écran du gérant : seulement les blocs connus, en vrai / faux */
  lecturePropre(l){ const o = {}; for(const [b, v] of Object.entries(l || {})) if(LECTURE[b]) o[b] = !!v; return o; },
  /* droits interdits pour un rôle (le responsable ne reçoit jamais carte et prix, personnel, ni paie) */
  verifierInterdits(role, droits, gest){
    const qui = role === 'responsable' ? 'Un responsable' : 'Le rôle « ' + ((ROLES[role] || {}).nom || role) + ' »';
    for(const k of DROITS_INTERDITS[role] || []) if(droits && droits[k]) err(qui + ' ne peut jamais recevoir le droit « ' + DROITS[k] + ' »', 403);
    for(const k of GEST_INTERDITS[role] || []) if(gest && gest[k]) err('Un responsable ne peut jamais recevoir le droit « Pointage et paie »', 403);
  },

  /* droits de gestion d'un employé, sans ceux que son rôle ne peut jamais avoir */
  gestEffectif(st){ const g = Object.assign({}, st.gest || {}); for(const k of GEST_INTERDITS[st.role] || []) g[k] = false; return g; },

  /* ---------- migration : l'ancien droit « Gestion » devient les cinq nouveaux droits ---------- */
  migrerDroitsLot2(){
    if(this.s.get('meta', 'lot2Droits')) return;
    for(const st0 of this.s.liste('staff')){
      let st = st0;
      // un responsable perd « Pointage et paie » s'il l'avait
      if((GEST_INTERDITS[st.role] || []).some(k=>(st.gest || {})[k])){
        st = Object.assign({}, st, { gest:this.gestEffectif(st) }); this.s.set('staff', st.id, st);
        this.action(null, 'Droit « Pointage et paie » retiré à ' + st.nom + ' : jamais pour un responsable (lot 2)', { type:'droits' });
      }
      if(!st.droits || st.droits.gestion === undefined) continue;
      const d = Object.assign({}, st.droits), g = d.gestion; delete d.gestion;
      for(const k of ['carte', 'personnel', 'reglages', 'sauvegardes', 'journal']) if(!(DROITS_INTERDITS[st.role] || []).includes(k)) d[k] = !!g;
      this.s.set('staff', st.id, Object.assign({}, st, { droits:d }));
      if(g) this.action(null, 'Droit « Gestion » de ' + st.nom + ' découpé en droits séparés (lot 2)', { type:'droits', avant:'gestion', apres:JSON.stringify(d) });
    }
    this.s.set('meta', 'lot2Droits', { le:nowISO() });
  },

  /* ---------- rapport et tableau filtrés selon les blocs donnés ---------- */
  rapportPour(moi, jour){
    const R = copie(this.rapport(jour));
    const L = this.lectureDe(moi), ok = (b)=>!!L[b];
    // lot 3 : celui qui a compté un tiroir ce jour-là ne reçoit aucun attendu ni écart (ni ce qui permettrait de les recalculer)
    const compteur = ((R.cloture && R.cloture.compte && (R.cloture.compte.parId === moi.id || (R.cloture.compte.comptesPar || []).includes(moi.id)))
      || Object.values(R.caisses || {}).some(t=>t.compte && t.compte.parId === moi.id)) && !(moi.role === 'admin' && R.cloture);   // le gérant revoit tout une fois la journée close
    if(!ok('chiffre')){
      delete R.ca; delete R.parHeure; delete R.livraison; delete R.credit; delete R.reglementsCredit; delete R.ventesBons; delete R.objectif;
      for(const t of Object.values(R.parType || {})) delete t.ca;
      for(const t of Object.values(R.parServeur || {})) delete t.ca;
      for(const t of Object.values(R.parSource || {})) delete t.ca;
      for(const t of Object.values(R.parLivreur || {})){ delete t.montant; delete t.frais; }
      for(const o of R.ouvertes || []) delete o.total;
    }
    if(!ok('nbCmd')){
      delete R.nbCmd; delete R.couverts; delete R.annuleesCmd;
      for(const o of [R.parType, R.parServeur, R.parSource, R.parLivreur]) for(const t of Object.values(o || {})){ delete t.nb; delete t.couverts; }
    }
    for(const k of ['parType', 'parServeur', 'parSource', 'parLivreur']) if(R[k] && Object.values(R[k]).every(t=>!Object.keys(t).length)) delete R[k];
    if(!ok('attente')) delete R.refusDelai;   // lot 4 : commandes refusées pour délai (bloc « Temps d'attente et retards »)
    if(!ok('ticketMoyen')) delete R.ticketMoyen;
    if(!ok('paiements')){ delete R.parMode; delete R.parModeReglements; delete R.parModeBons; delete R.encaissementsEnCours; }
    if(!ok('especes') || compteur) delete R.especesAttendues;
    if(R.cloture && R.cloture.compte){
      const c = R.cloture.compte;
      if(!ok('especes') || compteur){ delete c.attendu; delete c.ecart; }
      if(!ok('especes') && !compteur){ delete c.total; delete c.billets; }
    }
    if(!ok('fondSorties')){ delete R.fond; delete R.sorties; delete R.totSorties; if(R.ouverture){ delete R.ouverture.fond; delete R.ouverture.billets; delete R.ouverture.avant; } }
    if(!ok('pourboires')){ delete R.pourboires; delete R.pourboiresParServeur; delete R.pourboiresParMode; delete R.pourboiresEspeces; }
    // lot 3 : détail tiroir par tiroir, chaque montant selon son bloc ; le compteur ne garde que ce qu'il a compté lui-même
    const vueCompte = (c)=>{
      if(!c) return c;
      if(!ok('especes') || compteur){ delete c.attendu; delete c.ecart; }
      if(!ok('especes') && c.parId !== moi.id){ delete c.total; delete c.billets; delete c.garde; }
      return c;
    };
    for(const t of Object.values(R.caisses || {})){
      if(!ok('especes') || compteur) delete t.attendu;
      if(!ok('fondSorties') || compteur){ delete t.fond; delete t.sorties; }
      if(!ok('paiements') || compteur){ delete t.especes; delete t.reglements; delete t.bons; }
      if(!ok('pourboires') || compteur) delete t.pourboires;
      vueCompte(t.compte);
    }
    if(R.cloture) for(const c of Object.values(R.cloture.comptes || {})) vueCompte(c);
    if(compteur){ for(const k of ['parMode', 'parModeReglements', 'parModeBons', 'pourboiresParMode']) if(R[k]) delete R[k].especes; delete R.pourboiresEspeces; delete R.fond; delete R.totSorties; delete R.sorties; if(R.ouverture){ delete R.ouverture.fond; delete R.ouverture.billets; delete R.ouverture.avant; } }
    if(!ok('remises')){
      delete R.totRemises; delete R.totAnnul; delete R.totOfferts; delete R.totNatures;
      R.remises = sansValeur(R.remises); R.annulations = sansValeur(R.annulations); R.offerts = sansValeur(R.offerts);
      delete R.totFraisModifies; R.fraisModifies = (R.fraisModifies || []).map(f=>({ num:f.num, motif:f.motif, par:f.par, accord:f.accord }));   // lot 6 : sans montant
      for(const n of Object.values(R.natures || {})){ delete n.valeur; n.details = sansValeur(n.details); }
    }
    if(!ok('pertesNb') && !ok('pertesDA')) delete R.pertes;
    else if(!ok('pertesDA')) R.pertes = sansValeur(R.pertes);
    if(!ok('pertesDA')) delete R.totPertes;
    // lot 5 : plats « prêt tout de suite » — nombres avec « pertes en nombre », montants avec « remises… en DA »
    if(R.pretsDeSuite){ if(!ok('pertesNb') && !ok('pertesDA')) delete R.pretsDeSuite; else if(!ok('remises') || !ok('pertesDA')) for(const e of Object.values(R.pretsDeSuite)) delete e.valeur; }
    if(!ok('passe')) delete R.oublis;   // lot 5 : oublis de « prêt » par cuisinier (bloc « attente au passe et temps par cuisinier »)
    if(!ok('attente')) delete R.tempsPrep;
    if(!ok('avis')) delete R.avis;
    if(R.cloture && R.cloture.compte) R.compte = R.cloture.compte;   // même forme que le rapport figé de la clôture
    R.lecture = L;   // l'écran sait ce qu'il a le droit d'afficher
    return R;
  },
  /* ---------- commandes : un employé sans « Chiffre du jour » ne reçoit que les commandes en cours et les siennes ---------- */
  cmdEnCours(c){ return c.statut === 'ouverte' || c.statut === 'a_valider' || (c.statut === 'payee' && !c.sortie && c.lignes.some(l=>l.statut === 'envoye')); },
  cmdASoi(moi, c){ return !!moi && (c.creePar === moi.id || c.serveurId === moi.id || c.encaisseParId === moi.id || (c.paiements || []).some(p=>p.parId === moi.id)); },
  cmdVisible(moi, c){ return !!moi && (this.voit(moi, 'chiffre') || this.cmdEnCours(c) || this.cmdASoi(moi, c)); },
  cmdsPour(moi){ return this.cmdsActives().filter(c=>this.cmdVisible(moi, c)); },
  cmdPour(moi, id){ const c = this.cmd(id); if(!this.cmdVisible(moi, c)) err('Commande non autorisée', 403); return c; },
  historiquePour(moi, jour){
    if(jour !== this.jourCourant()) this.exigerLecture(moi, 'joursPasses');
    return this.historique(jour).filter(c=>this.cmdVisible(moi, c));
  },
  joursPour(moi){ return this.voit(moi, 'joursPasses') ? this.joursConnus() : [this.jourCourant()]; },

  /* ---------- fiches clients ---------- */
  /* Les employés voient seulement ce qui sert à la commande ; dépenses, points, ardoise, historique et anniversaire : bloc « Fiches clients complètes »
     (gérant). Pour l'ardoise, le caissier voit seulement si le client peut payer à l'ardoise et combien il lui reste. */
  clientVue(moi, cl){
    if(!cl) return cl;
    if(this.voit(moi, 'clients')) return cl;
    const cr = cl.credit || { plafond:0, solde:0 };
    const f = this.cfg().fidelite || {};
    const v = { tel:cl.tel, nom:cl.nom || '', adresse:cl.adresse || '', allergie:cl.allergie || '', notes:cl.notes || '', zone:cl.zone || '',
      ardoise:{ autorisee:cr.plafond > 0, reste:Math.max(0, cr.plafond - (cr.solde || 0)) },
      recompense:!!(f.actif && (cl.points || 0) >= (f.seuil || Infinity)), limite:true };
    if(cl.entreprise) v.entreprise = cl.entreprise;   // nom, NIF… : utiles pour la facture
    if(cl.habitude) v.habitude = cl.habitude;         // « comme d'habitude » : utile à la commande
    if(cl.derniere && cl.derniere.length) v.derniereDispo = true;   // bouton « refaire la dernière », sans montrer l'historique
    return v;
  },

  /* ---------- réglages envoyés à un appareil ---------- */
  cfgPour(moi){
    const c = this.cfgPublic();
    if(!moi || !this.voit(moi, 'chiffre')) delete c.objectifs;   // le montant de l'objectif n'est jamais envoyé à l'équipe (le % seulement)
    if(!moi || moi.role !== 'admin') delete c.lectureRoles;
    else c.lectureRoles = this.lectureRoles();
    return c;
  },
  /* ce qu'il faut pour enregistrer chaque réglage */
  exigerPourCfg(moi, x){
    const besoins = new Set();
    for(const k of Object.keys(x || {})){
      if(x[k] === undefined) continue;
      if(k === 'happyHours' || k === 'platDuJour') besoins.add('carte');
      else if(k === 'dossierSauvegarde' || k === 'usbAuto') besoins.add('sauvegardes');
      else if(k === 'lectureRoles'){ this.exigerGerant(moi, 'qui voit quoi'); }
      else if(k === 'delais'){ this.exigerGerant(moi, 'priorité par canal et alerte de retard'); }   // lot 4
      else if(k === 'cumulPromos'){ this.exigerGerant(moi, 'cumul des promotions'); }   // lot 6 : règle G3, réglage du gérant seul
      else if(k === 'tresorerie'){ this.exigerGerant(moi, 'réglages de la trésorerie'); }   // lot 8
      else if(k === 'seuilEcart'){ this.exigerGerant(moi, 'seuil d\'écart de caisse'); }   // lot 3
      else if(k === 'objectifs'){ besoins.add('reglages'); this.exigerLecture(moi, 'chiffre'); }
      else besoins.add('reglages');
    }
    for(const d of besoins) this.exiger(moi, d);
  },
  enregistrerLectureRoles(moi, x){
    this.exigerGerant(moi, 'qui voit quoi');
    const out = {};
    for(const r of Object.keys(LECTURE_ROLES)) out[r] = [...new Set(((x || {})[r] || []).filter(b=>LECTURE[b]))];
    return out;
  }
};
