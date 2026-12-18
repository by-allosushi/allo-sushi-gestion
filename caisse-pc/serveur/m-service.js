'use strict';
/* Service : ouverture (fond de caisse, check-list, températures, matériel), message du jour, journal des actions,
   tiroir sans vente, sorties de caisse, clôture avec comptage des billets, mode formation. */
const { err, nowISO, entier, txt, idTemps, money } = require('./outils');
const { BILLETS } = require('./constantes');

const totalBillets = (b)=>BILLETS.reduce((s, v)=>s + v * Math.max(0, entier((b || {})[v])), 0);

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
    return { jour, ouverture:j.ouverture || null, reprise:this.reprise };
  },
  ouvrirService(moi, x){
    this.exiger(moi, 'encaisser');
    const jour = this.jourCourant();
    const j = this.s.get('jours', jour) || { jour };
    const cfg = this.cfg();
    const billets = {}; for(const v of BILLETS) billets[v] = Math.max(0, entier((x.billets || {})[v]));
    const fond = x.fond != null && !x.billets ? Math.max(0, entier(x.fond)) : totalBillets(billets);
    const checklist = (cfg.checklist || []).map((t, i)=>({ t, ok:!!(x.checklist || [])[i] }));
    const temperatures = (cfg.frigos || []).map((f, i)=>{
      const v = (x.temperatures || [])[i];
      const val = v === '' || v == null ? null : Number(v);
      return { nom:f.nom, min:f.min, max:f.max, val, alerte:val != null && (val < f.min || val > f.max) };
    });
    const ouverture = { le:nowISO(), par:moi.nom, fond, billets, checklist, temperatures, materiel:Array.isArray(x.materiel) ? x.materiel.slice(0, 20) : [],
      manque:checklist.filter(c=>!c.ok).map(c=>c.t), alertes:temperatures.filter(t=>t.alerte).map(t=>t.nom + ' : ' + t.val + ' °C') };
    if(j.ouverture) ouverture.avant = j.ouverture;   // ouverture refaite : on garde la première
    this.s.set('jours', jour, Object.assign({}, j, { ouverture }));
    this.action(moi, 'Ouverture du service — fond de caisse ' + money(fond) + (ouverture.alertes.length ? ' — ALERTE ' + ouverture.alertes.join(', ') : ''), { type:'ouverture', montant:fond });
    this.diffuser('service', this.etatService());
    return this.etatService();
  },

  /* Tiroir ouvert sans vente (62) : toujours avec une raison, compté dans le rapport */
  tiroirSansVente(moi, x){
    this.exiger(moi, 'tiroir');
    const motif = txt(x.motif, 120); if(!motif) err('Raison obligatoire');
    this.action(moi, 'Tiroir ouvert sans vente : ' + motif, { type:'tiroir' });
    this.imprimer('tiroir', {});
    return { ok:true };
  },
  /* Argent sorti de la caisse (achat urgent, avance…) : déduit des espèces attendues */
  sortieCaisse(moi, x){
    this.exiger(moi, 'encaisser');
    const montant = entier(x.montant); if(montant <= 0) err('Montant vide');
    const motif = txt(x.motif, 120); if(!motif) err('Raison obligatoire');
    const resp = this.exigerOuAccord(moi, 'annulerCmd', x.accord);   // un responsable valide la sortie d'argent
    const s = { id:idTemps('s'), jour:this.jourCourant(), le:nowISO(), montant, motif, par:moi.nom, accord:resp ? resp.nom : '' };
    if(moi.formation) return s;
    this.s.set('sorties', s.id, s);
    this.action(moi, 'Sortie de caisse ' + money(montant) + ' : ' + motif, { type:'sortie', montant, accord:s.accord });
    this.imprimer('tiroir', {});
    return s;
  },

  /* Clôture (14) : comptage des billets, écart avec les espèces attendues, rapport envoyé sur Firebase (31) */
  cloturer(moi, x){
    if(typeof x === 'string' || x == null) x = { jour:x, forcer:arguments[2] };
    this.exiger(moi, 'rapport');
    const jour = x.jour || this.jourCourant();
    const R = this.rapport(jour);
    if(R.ouvertes.length && !x.forcer) err('Il reste ' + R.ouvertes.length + ' commande(s) ouverte(s) : encaissez-les ou annulez-les');
    if(R.cloture) err('Journée déjà clôturée');
    const j = this.s.get('jours', jour) || { jour };
    let compte = null;
    if(x.billets){
      const billets = {}; for(const v of BILLETS) billets[v] = Math.max(0, entier(x.billets[v]));
      const total = totalBillets(billets);
      compte = { billets, total, attendu:R.especesAttendues, ecart:total - R.especesAttendues, garde:Math.max(0, entier(x.garde)), commentaire:txt(x.commentaire, 200), par:moi.nom, parId:moi.id };
    }
    // le mode formation ne laisse aucune trace dans les chiffres
    for(const c of this.s.liste('cmd').filter(c=>c.jour === jour && c.formation)) this.s.del('cmd', c.id);
    this.s.set('jours', jour, Object.assign({}, j, { jour, clotureLe:nowISO(), cloturePar:moi.nom, compte }));
    const R2 = this.rapport(jour);
    R2.compte = compte;
    this.s.set('jours', jour, Object.assign({}, this.s.get('jours', jour), { z:R2 }));
    this.versSync('pos_jours', jour, R2);
    this.action(moi, 'Clôture de la journée ' + jour + ' — CA ' + money(R2.ca) + (compte ? ' — écart caisse ' + money(compte.ecart) : ''), { type:'cloture', montant:R2.ca });
    try{ this.s.copieDuJour(jour); }catch(e){ console.error('Copie du jour impossible', e.message); }
    // lot 1 : le journal des actions n'est plus jamais effacé (historique gardé pour toujours)
    // lot 2 : comptage à l'aveugle — le Z imprimé à côté du tiroir et le rapport rendu à celui qui a compté n'ont ni l'attendu ni l'écart
    const pourLui = this.rapportPour(moi, jour);
    this.imprimer('z', { R:pourLui });
    this.diffuser('jour', { jour:this.jourCourant() });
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
