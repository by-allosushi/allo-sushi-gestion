'use strict';
/* Gérant : tableau du service en direct (21, 15), objectif du jour (45 : l'équipe ne voit que le %), prévision du lendemain (46). */
const { isoLocal } = require('./outils');

module.exports = {
  objectifPct(R){ return R.objectif ? Math.round(R.ca * 100 / R.objectif) : null; },
  /* Ce que l'équipe voit : seulement le pourcentage de l'objectif */
  objectifEquipe(){
    const R = this.rapport();
    return { pct:this.objectifPct(R) };
  },
  /* lot 2 : le tableau est filtré selon ce que l'employé a le droit de voir (blocs de lecture réglés par le gérant) */
  tableau(moi){
    const L = this.lectureDe(moi);
    const pct = L.objectif ? this.objectifPct(this.rapport()) : null;
    if(!this.droitsDe(moi).tableau) return { pct };
    const R = this.rapportPour(moi);
    const actives = this.cmdsActives().filter(c=>!c.formation);
    const postes = this.cfg().postes || [];
    const enCuisine = {}, retards = [];
    for(const c of actives) for(const l of c.lignes) if(l.statut === 'envoye') for(const p of l.parts){
      if(p.statut !== 'attente' && p.statut !== 'encours') continue;
      enCuisine[p.poste] = (enCuisine[p.poste] || 0) + l.qte;
      const P = postes.find(x=>x.id === p.poste) || { delai:15 };
      const m = (Date.now() - Date.parse(l.envoyeLe)) / 60000;
      if(m > P.delai) retards.push({ num:c.num, table:c.table, plat:l.nom, poste:p.poste, minutes:Math.round(m) });
    }
    const ouvertes = actives.filter(c=>c.statut === 'ouverte');
    const enCours = { tables:ouvertes.filter(c=>c.type === 'salle').length, emporter:ouvertes.filter(c=>c.type === 'emporter').length, livraison:ouvertes.filter(c=>c.type === 'livraison').length,
      aValider:this.aValider().length };
    if(L.chiffre) enCours.montantOuvert = ouvertes.reduce((s, c)=>s + this.total(c), 0);
    const out = { pct, R, enCours, enCuisine, presents:this.cuisiniersPresents(), prevision:this.previsionPour(moi) };
    if(L.attente) out.retards = retards.sort((a, b)=>b.minutes - a.minutes).slice(0, 20);
    // lot 4 : commandes en retard sur l'heure promise (ou le nouveau délai annoncé) et temps d'attente annoncé maintenant
    if(L.attente){
      out.retardsPromis = actives.filter(c=>c.retard && c.statut !== 'annulee').map(c=>({ id:c.id, num:c.num, table:c.table, type:c.type, promis:c.promis ? c.promis.heure : null,
        minutes:Math.max(0, Math.floor((Date.now() - Date.parse(c.retard.depuis)) / 60000)) })).sort((a, b)=>b.minutes - a.minutes);
      out.tempsAttente = this.tempsAttente();
    }
    if(moi.role === 'admin') out.alertes = this.alertesPour(moi);   // lot 3 : écarts de caisse et autres alertes du gérant
    return out;
  },
  /* prévision filtrée : le chiffre attendu demande « Chiffre du jour », le nombre de commandes « Nombre de commandes » */
  previsionPour(moi, jour){
    const p = this.prevision(jour), L = this.lectureDe(moi);
    if(!L.chiffre){ delete p.ca; delete p.objectif; }
    if(!L.nbCmd) delete p.nb;
    return p;
  },
  /* Même jour de la semaine sur les 4 dernières semaines */
  prevision(jour){
    const base = jour ? new Date(jour + 'T12:00:00') : new Date(new Date(this.jourCourant() + 'T12:00:00').getTime() + 86400000);
    const cible = isoLocal(base);
    const semaines = [];
    for(let k = 1; k <= 4; k++){
      const j = isoLocal(new Date(base.getTime() - k * 7 * 86400000));
      const R = (this.s.get('jours', j) || {}).z || (this.s.liste('cmd').some(c=>c.jour === j) ? this.rapport(j) : null);
      if(R) semaines.push({ jour:j, ca:R.ca, nb:R.nbCmd, plats:R.topPlats || [] });
    }
    if(!semaines.length) return { jour:cible, connu:false };
    const n = semaines.length;
    const plats = {};
    for(const s of semaines) for(const p of s.plats) plats[p.nom] = (plats[p.nom] || 0) + p.qte;
    return { jour:cible, connu:true, semaines:n, ca:Math.round(semaines.reduce((s, x)=>s + x.ca, 0) / n), nb:Math.round(semaines.reduce((s, x)=>s + x.nb, 0) / n),
      plats:Object.entries(plats).map(([nom, q])=>({ nom, qte:Math.round(q / n) })).sort((a, b)=>b.qte - a.qte).slice(0, 10),
      objectif:(this.cfg().objectifs || {})[base.getDay()] || 0 };
  },
  /* Plats les plus vendus ces 14 derniers jours : affichés en premier à la prise de commande */
  topVentes(){
    if(this._top && Date.now() - this._top.le < 600000) return this._top.ids;
    const limite = isoLocal(new Date(Date.now() - 14 * 86400000));
    const q = {};
    for(const c of this.s.liste('cmd')) if(c.jour >= limite && c.statut === 'payee') for(const l of c.lignes) if(l.statut === 'envoye') q[l.art] = (q[l.art] || 0) + l.qte;
    const ids = Object.entries(q).sort((a, b)=>b[1] - a[1]).slice(0, 12).map(x=>x[0]);
    this._top = { le:Date.now(), ids };
    return ids;
  }
};
