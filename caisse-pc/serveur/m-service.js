'use strict';
/* Service : ouverture (fond de caisse, check-list, températures, matériel), message du jour, journal des actions,
   tiroir sans vente, sorties de caisse, clôture avec comptage des billets, mode formation. */
const { err, nowISO, entier, txt, idTemps, money } = require('./outils');
const { BILLETS, CAISSES } = require('./constantes');

const { totalBillets } = require('./m-caisses');

module.exports = {
  /* Historique des actions sensibles (61) : qui, quoi, quand, avec l'accord de qui */
  action(moi, quoi, extra){
    const a = Object.assign({ le:nowISO(), jour:this.jourCourant(), par:moi ? moi.nom : 'Caisse', parId:moi ? moi.id : '', quoi:txt(quoi, 300) }, extra || {});
    if(moi && moi.formation) a.formation = true;
    this.s.set('actions', idTemps('a'), a);
    return a;
  },
  actions(moi, x){
    this.exiger(moi, 'journal');
    x = x || {};
    let l = this.s.liste('actions');
    if(x.jour) l = l.filter(a=>a.jour === x.jour);
    if(x.qui) l = l.filter(a=>a.parId === x.qui || a.accord === x.qui);
    return l.sort((a, b)=>b.le.localeCompare(a.le)).slice(0, 500);
  },

  /* Message du jour (53) : affiché à chaque employé à sa première connexion de la journée */
  messageDuJour(moi, x){
    this.exiger(moi, 'reglages');
    const t = txt(x.texte, 500);
    this.majCfg(c=>{ c.messageJour = t ? { texte:t, le:nowISO(), par:moi.nom, jour:this.jourCourant() } : null; }, moi);
    return { ok:true };
  },

  /* Ouverture du service (50, 54, 55) */
  etatService(){
    const jour = this.jourCourant();
    const j = this.s.get('jours', jour) || {};
    // lot 3 : une ouverture (fond de caisse) par tiroir ; « ouverture » garde la dernière, comme avant
    const ouvertures = {}; for(const [k, o] of Object.entries(this.ouverturesDuJour(jour))) ouvertures[k] = { le:o.le, par:o.par };
    const comptes = {}; for(const [k, c] of Object.entries(this.comptesDuJour(jour))) comptes[k] = { le:c.le, par:c.par, enAttente:!!c.enAttente };
    return { jour, ouverture:j.ouverture || null, ouvertures, comptes, reprise:this.reprise };
  },
  ouvrirService(moi, x){
    this.exiger(moi, 'encaisser');
    const jour = this.jourCourant();
    const j = this.s.get('jours', jour) || { jour };
    const caisse = CAISSES[x.caisse] ? x.caisse : this.exigerCaisse(moi);   // lot 3 : le fond est compté dans le tiroir de cette caisse
    this.exigerTiroirNonCompte(caisse);
    const cfg = this.cfg();
    const billets = {}; for(const v of BILLETS) billets[v] = Math.max(0, entier((x.billets || {})[v]));
    const fond = x.fond != null && !x.billets ? Math.max(0, entier(x.fond)) : totalBillets(billets);
    const checklist = (cfg.checklist || []).map((t, i)=>({ t, ok:!!(x.checklist || [])[i] }));
    const temperatures = (cfg.frigos || []).map((f, i)=>{
      const v = (x.temperatures || [])[i];
      const val = v === '' || v == null ? null : Number(v);
      return { nom:f.nom, min:f.min, max:f.max, val, alerte:val != null && (val < f.min || val > f.max) };
    });
    const ouverture = { le:nowISO(), par:moi.nom, caisse, fond, billets, checklist, temperatures, materiel:Array.isArray(x.materiel) ? x.materiel.slice(0, 20) : [],
      manque:checklist.filter(c=>!c.ok).map(c=>c.t), alertes:temperatures.filter(t=>t.alerte).map(t=>t.nom + ' : ' + t.val + ' °C') };
    const ouvertures = Object.assign({}, this.ouverturesDuJour(jour));
    if(ouvertures[caisse]) ouverture.avant = ouvertures[caisse];   // ouverture refaite : on garde la première
    ouvertures[caisse] = ouverture;
    this.s.set('jours', jour, Object.assign({}, j, { ouverture, ouvertures }));
    this.action(moi, 'Ouverture du service — ' + CAISSES[caisse] + ' — fond de caisse ' + money(fond) + (ouverture.alertes.length ? ' — ALERTE ' + ouverture.alertes.join(', ') : ''), { type:'ouverture', montant:fond, caisse });
    this.diffuser('service', this.etatService());
    return this.etatService();
  },

  /* Tiroir ouvert sans vente (62) : toujours avec une raison, compté dans le rapport */
  tiroirSansVente(moi, x){
    this.exiger(moi, 'tiroir');
    const motif = txt(x.motif, 120); if(!motif) err('Raison obligatoire');
    const caisse = this.exigerCaisse(moi);   // lot 3 : c'est le tiroir de cette caisse qui s'ouvre, noté au rapport de ce tiroir
    this.action(moi, 'Tiroir ouvert sans vente (' + CAISSES[caisse] + ') : ' + motif, { type:'tiroir', caisse });
    this.imprimer('tiroir', { caisse });
    return { ok:true, caisse };
  },
  /* Argent sorti de la caisse — lot 8 : on choisit d'abord ce que c'est.
     remise → remise d'argent (en transit jusqu'à la confirmation du destinataire) ; avance → avance sur salaire (lot 7) ;
     achat ou dépense → sortie avec son origine « tiroir » ; autre → motif et accord d'un responsable.
     Toujours : mouvement du registre de l'argent, et jamais plus que les espèces attendues du tiroir. */
  sortieCaisse(moi, x){
    x = x || {};
    this.exiger(moi, 'encaisser');
    const type = x.type || 'autre';
    if(type === 'remise') return this.remettreArgent(moi, Object.assign({}, x, { de:'tiroir' }));
    if(type === 'avance') return this.avanceCaisse(moi, x);
    if(type === 'achat' || type === 'depense') return this.sortieArgent(moi, Object.assign({}, x, { origine:'tiroir' }));
    if(type !== 'autre') err('Choisissez ce que c\'est : remise, achat ou dépense, avance sur salaire, autre');
    const montant = entier(x.montant); if(montant <= 0) err('Montant vide');
    const motif = txt(x.motif, 120); if(!motif) err('Raison obligatoire');
    // lot 7 : une avance sur salaire passe par « Avance sur salaire » (employé choisi dans la liste, notée sur sa fiche)
    if(/avance\s*(sur\s*)?(salaire|paie)|acompte/i.test(motif)) err('Pour une avance sur salaire, utilisez « Avance sur salaire » : l\'employé est choisi dans la liste');
    const caisse = this.exigerCaisse(moi);   // lot 3 : l'argent sort du tiroir de cette caisse
    this.exigerTiroirNonCompte(caisse);
    this.exigerEspeces(caisse, montant);
    const resp = this.exigerOuAccord(moi, 'annulerCmd', x.accord);   // un responsable valide la sortie d'argent
    const accord = resp ? resp.nom : '';
    const { s } = this.sortieTiroir(moi, caisse, montant, { sortie:{ motif, accord, type:'autre' }, mouvement:{ type:'autre', vers:'exterieur', motif, accord } });
    if(moi.formation) return s;
    this.action(moi, 'Sortie de caisse ' + money(montant) + ' (' + CAISSES[caisse] + ') : ' + motif, { type:'sortie', montant, accord, caisse });
    return s;
  },

  /* Clôture (14) — lot 3 : chaque tiroir est compté à l'aveugle avant (comptage obligatoire, écart justifié et signalé au gérant) ;
     les tables encore ouvertes passent sur la journée suivante (« reportée ») ; la journée clôturée est ensuite verrouillée.
     Rapport envoyé sur Firebase (31). */
  cloturer(moi, x){
    if(typeof x === 'string' || x == null) x = { jour:x, forcer:arguments[2] };
    this.exiger(moi, 'rapport');
    const jour = x.jour || this.jourCourant();
    if(this.verrouille(jour)) err('Journée déjà clôturée');
    // les billets envoyés avec la clôture = comptage du tiroir de cette caisse (s'il n'est pas déjà fait)
    if(x.billets || x.vide){
      const k = CAISSES[x.caisse] ? x.caisse : this.exigerCaisse(moi);
      const deja = this.compteDuJour(jour, k);
      if(!deja || deja.enAttente){
        const r = this.compterTiroir(moi, { jour, caisse:k, billets:x.billets, vide:x.vide, justification:x.justification || x.commentaire, garde:x.garde });
        if(r.justifier) return Object.assign({ jour, justifier:true }, r);
      }
    }
    const R = this.rapport(jour);
    if(R.aCompter.length) err('Comptage obligatoire avant la clôture : ' + R.aCompter.map(k=>{ const c = R.caisses[k].compte; return 'tiroir de la ' + CAISSES[k] + (c && c.enAttente ? ' (justification de l\'écart)' : ' (à compter)'); }).join(', '));
    if(R.ouvertes.length && !x.forcer) err('Il reste ' + R.ouvertes.length + ' commande(s) ouverte(s) : encaissez-les, ou confirmez la clôture pour les reporter sur la journée suivante');
    const j = this.s.get('jours', jour) || { jour };
    const comptes = this.comptesDuJour(jour);
    const L = Object.values(comptes);
    // compte de la journée = total des tiroirs (même forme qu'avant le lot 3)
    const billets = {}; for(const v of BILLETS) billets[v] = L.reduce((s, c)=>s + entier((c.billets || {})[v]), 0);
    const compte = L.length ? { billets, total:L.reduce((s, c)=>s + c.total, 0), attendu:L.reduce((s, c)=>s + c.attendu, 0), ecart:L.reduce((s, c)=>s + c.ecart, 0),
      garde:L.reduce((s, c)=>s + entier(c.garde), 0), commentaire:L.map(c=>c.justification || c.commentaire).filter(Boolean).join(' — '),
      par:[...new Set(L.map(c=>c.par))].join(', '), parId:L.length === 1 || L.every(c=>c.parId === L[0].parId) ? L[0].parId : '', comptesPar:L.map(c=>c.parId) } : null;
    // le mode formation ne laisse aucune trace dans les chiffres
    for(const c of this.s.liste('cmd').filter(c=>c.jour === jour && c.formation)) this.s.del('cmd', c.id);
    // lot 5 : plats « prêt tout de suite » restés invendus → perte « commande annulée », comptée dans cette journée
    this.pertesPretsDeSuite(moi, jour);
    this.s.set('jours', jour, Object.assign({}, j, { jour, clotureLe:nowISO(), cloturePar:moi.nom, compte, comptes }));
    // lot 3 : tables encore ouvertes rattachées à la journée suivante, jamais comptées ici
    const reportees = this.reporterOuvertes(moi, jour);
    const R2 = this.rapport(jour);
    R2.compte = compte;
    this.s.set('jours', jour, Object.assign({}, this.s.get('jours', jour), { z:R2 }));
    this.versSync('pos_jours', jour, R2);
    this.action(moi, 'Clôture de la journée ' + jour + ' — CA ' + money(R2.ca) + (compte ? ' — écart caisse ' + money(compte.ecart) : '') + (reportees.length ? ' — ' + reportees.length + ' commande(s) reportée(s)' : ''), { type:'cloture', montant:R2.ca });
    try{ this.s.copieDuJour(jour); }catch(e){ console.error('Copie du jour impossible', e.message); }
    // lot 1 : le journal des actions n'est plus jamais effacé (historique gardé pour toujours)
    // lot 2 : comptage à l'aveugle — le Z imprimé à côté du tiroir et le rapport rendu à celui qui a compté n'ont ni l'attendu ni l'écart
    const pourLui = this.rapportPour(moi, jour);
    this.imprimer('z', { R:pourLui });
    this.diffuser('jour', { jour:this.jourCourant() });
    this.diffuser('service', this.etatService());
    return pourLui;
  },

  /* Mode formation (32) : tout marche, rien ne compte (pas de cuisine, pas de chiffres, pas d'envoi Firebase) */
  formation(moi, x){
    const st = this.s.get('staff', moi.id);
    if(moi.role !== 'admin' && !x.staff) err('Seul le gérant règle le mode formation', 403);
    const cible = x.staff ? this.s.get('staff', x.staff) : st;
    if(!cible) err('Employé inconnu');
    if(x.staff && moi.role !== 'admin') err('Seul le gérant règle le mode formation', 403);
    this.s.set('staff', cible.id, Object.assign({}, cible, { formation:!!x.actif }));
    this.action(moi, 'Mode formation ' + (x.actif ? 'activé' : 'arrêté') + ' pour ' + cible.nom);
    if(!x.actif) for(const c of this.s.liste('cmd').filter(c=>c.formation && c.creePar === cible.id)){ this.s.del('cmd', c.id); this.diffuser('cmdSupprimee', { id:c.id }); }
    return this.moiPublic(this.s.get('staff', cible.id));
  }
};
module.exports.totalBillets = totalBillets;
