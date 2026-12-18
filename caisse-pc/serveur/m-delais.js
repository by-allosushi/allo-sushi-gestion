'use strict';
/* Lot 4 (E4-A, V1) : temps d'attente et départ décalé, calculés par le serveur.
   - Estimation sans plafond : pour chaque poste, travail en file ÷ cuisiniers présents (en respectant la priorité par canal)
     + pause du poste saturé + plat le plus long de la commande sur ce poste ; + trajet de la zone pour une livraison.
     Temps d'un plat = son temps de préparation dans la carte ; le délai du poste sert seulement si le plat n'en a pas.
     La quantité compte dans la file (2 plats = 2 fois le travail), pas dans le temps du plat le plus long.
   - Temps d'attente actuel (I-38) pour une commande type (un plat de chaque poste), par canal et par zone de livraison.
   - Heure promise figée à l'acceptation (I-35), jamais écrasée ; un nouveau délai est un champ à part, daté (c.delais).
   - Refus du client pour délai gardé (I-39) : commande « annulée », motif « Refusée par le client pour délai ».
   - Retard = heure promise dépassée : le bon clignote, alerte au passeur et au responsable ; alerte au gérant au-delà du seuil réglé.
   - Départ décalé : chaque plat a une heure de lancement = heure cible − son temps de préparation. */
const { err, nowISO, entier, txt, heure } = require('./outils');

const CANAUX = ['salle', 'emporter', 'livraison'];
const DELAIS_DEFAUT = ()=>({ priorite:CANAUX.slice(), seuilGerant:15, oublisAlerte:2 });   // lot 5 : alerte au responsable au-delà de 2 « prêt » oubliés par un cuisinier dans la journée
const MIN = 60000;

module.exports = {
  reglagesDelais(){
    const d = Object.assign(DELAIS_DEFAUT(), this.cfg().delais || {});
    const p = (d.priorite || []).filter(x=>CANAUX.includes(x));
    for(const x of CANAUX) if(!p.includes(x)) p.push(x);
    d.priorite = p;
    d.seuilGerant = Math.max(1, entier(d.seuilGerant) || 15);
    d.oublisAlerte = Math.max(0, d.oublisAlerte == null ? 2 : entier(d.oublisAlerte));
    return d;
  },
  /* rang du canal : 0 = le plus prioritaire */
  rangCanal(type){ const r = this.reglagesDelais().priorite.indexOf(type); return r < 0 ? CANAUX.length : r; },
  delaiPosteMin(poste){ const P = (this.cfg().postes || []).find(x=>x.id === poste); return P ? P.delai : 10; },
  /* temps d'un plat : celui de la carte ; à défaut le délai du poste */
  tempsPlat(l, p){ return entier(l.prep) > 0 ? entier(l.prep) : this.delaiPosteMin(p.poste); },
  zoneDe(id){ return (this.cfg().zones || []).find(z=>z.id === id) || null; },
  trajetZone(id){ const z = this.zoneDe(id); return z ? Math.max(0, entier(z.delai)) : 0; },

  /* Travail en file sur un poste (minutes de cuisinier), pour une commande du canal de rang « rang ».
     Un plat déjà commencé compte toujours (son reste) ; un plat en attente d'un canal moins prioritaire ne compte pas. */
  travailFile(poste, rang, sauf){
    let t = 0;
    for(const c of this.cmdsActives()){
      if(c.id === sauf || c.formation || c.statut === 'annulee') continue;
      const rc = this.rangCanal(c.type);
      for(const l of c.lignes){
        if(l.statut !== 'envoye') continue;
        for(const p of l.parts){
          if(p.poste !== poste) continue;
          const travail = this.tempsPlat(l, p) * (l.qte || 1);
          if(p.statut === 'encours') t += Math.max(0, travail - (Date.now() - Date.parse(p.lanceLe || l.envoyeLe)) / MIN);
          else if(p.statut === 'attente' && rc <= rang) t += travail;
        }
      }
    }
    return t;
  },
  nbCuisiniers(poste){ return Math.max(1, this.cuisiniersPresents ? this.cuisiniersPresents(poste).length : 0); },

  /* Estimation d'une commande : { type, zone, lignes (plats à préparer ; vide = commande type), sauf (id de la commande), sansTrajet } */
  estimer(x){
    const type = CANAUX.includes(x.type) ? x.type : 'salle';
    const rang = this.rangCanal(type);
    const pauses = this.pauses ? this.pauses() : {};
    const plats = {};   // poste -> temps du plat le plus long de la commande sur ce poste
    const lignes = x.lignes || [];
    if(lignes.length){ for(const l of lignes) for(const p of l.parts || []) if(p.poste) plats[p.poste] = Math.max(plats[p.poste] || 0, this.tempsPlat(l, p)); }
    else for(const P of this.cfg().postes || []) plats[P.id] = P.delai;
    const parPoste = {};
    let cuisine = 0;
    for(const [poste, plat] of Object.entries(plats)){
      const file = this.travailFile(poste, rang, x.sauf), n = this.nbCuisiniers(poste);
      const pause = pauses[poste] ? pauses[poste].minutes : 0;
      const total = file / n + pause + plat;
      parPoste[poste] = { file:Math.round(file), cuisiniers:n, pause, plat, minutes:Math.ceil(total) };
      cuisine = Math.max(cuisine, total);
    }
    cuisine = Math.ceil(cuisine) || 0;
    const trajet = type === 'livraison' && !x.sansTrajet ? this.trajetZone(x.zone) : 0;
    return { minutes:cuisine + trajet, cuisine, trajet, parPoste };
  },
  /* plats d'une commande qui restent à envoyer (pour l'heure prévue avant validation) */
  lignesAEnvoyer(c){ return c.lignes.filter(l=>l.statut === 'brouillon'); },
  estimerCmd(c, lignes){
    const ls = lignes || this.lignesAEnvoyer(c);
    const e = this.estimer({ type:c.type, zone:c.zone, lignes:ls, sauf:c.id });
    // départ décalé sur tous les envois en cours : la cuisine ne peut pas être prête avant la cible déjà fixée pour cette commande
    const cibleEnCours = this.cibleEnCours(c);
    let pret = Date.now() + e.cuisine * MIN;
    if(cibleEnCours && cibleEnCours > pret){ pret = cibleEnCours; e.aligne = true; }
    if(c.programmee && Date.parse(c.programmee) > pret){ pret = Date.parse(c.programmee); e.programmee = true; }
    e.pretLe = new Date(pret).toISOString();
    e.heure = new Date(pret + e.trajet * MIN).toISOString();   // heure annoncée au client (livraison : à sa porte)
    e.minutes = Math.max(0, Math.round((pret + e.trajet * MIN - Date.now()) / MIN));
    return e;
  },
  /* cible la plus tardive des plats encore en cuisine de cette commande */
  cibleEnCours(c){
    let max = 0;
    for(const l of c.lignes) if(l.statut === 'envoye' && l.cible && l.parts.some(p=>p.statut === 'attente' || p.statut === 'encours')) max = Math.max(max, Date.parse(l.cible));
    return max;
  },

  /* I-38 : temps d'attente annoncé maintenant, par canal et par zone (commande type : un plat de chaque poste) */
  tempsAttente(){
    // en minutes (jamais un montant) : sur place, à emporter, livraison sans zone, puis livraison par zone (cuisine + trajet)
    const cuisineLivr = this.estimer({ type:'livraison', sansTrajet:true }).cuisine;
    return { le:nowISO(), minutesSalle:this.estimer({ type:'salle' }).minutes, minutesEmporter:this.estimer({ type:'emporter' }).minutes, minutesLivraison:cuisineLivr,
      zones:(this.cfg().zones || []).map(z=>({ id:z.id, nom:z.nom, minutes:cuisineLivr + Math.max(0, entier(z.delai)) })) };
  },
  diffuserDelais(){
    const t = this.tempsAttente();
    const sig = JSON.stringify([t.minutesSalle, t.minutesEmporter, t.minutesLivraison, t.zones]);
    if(sig === this._sigDelais) return t;
    this._sigDelais = sig;
    this.diffuser('delais', (m)=>m && this.droitsDe(m).commande ? t : null);
    return t;
  },

  /* Heure prévue d'une commande avant validation (téléphone, comptoir) */
  delaiCommande(moi, x){
    this.exiger(moi, 'commande');
    const c = this.cmd(x.id);
    const e = this.estimerCmd(c);
    return { id:c.id, heure:e.heure, minutes:e.minutes, cuisine:e.cuisine, trajet:e.trajet, parPoste:e.parPoste, promis:c.promis || null };
  },
  /* Le client accepte : l'heure promise est figée, une fois pour toutes */
  accepterDelai(moi, x){
    this.exiger(moi, 'commande');
    const c = this.cmd(x.id); this.ouverte(c);
    if(c.promis) return c;
    this.fixerPromesse(c, moi, this.estimerCmd(c), false);
    this.trace(c, moi, 'Le client accepte : prête à ' + heure(c.promis.heure) + ' (' + c.promis.minutes + ' min)');
    return this.sauver(c);
  },
  fixerPromesse(c, moi, e, auto){
    c.promis = { heure:e.heure, minutes:e.minutes, trajet:e.trajet, le:nowISO(), par:moi ? moi.nom : 'Client', envoi:(c.envois || 0) + (auto ? 0 : 1), auto:!!auto };
    c.pretPour = new Date(Date.parse(e.heure) - e.trajet * MIN).toISOString();
  },
  /* Le client renonce : la commande est gardée, « refusée par le client pour délai » (I-39) */
  refuserDelai(moi, x){
    this.exiger(moi, 'commande');
    const c = this.cmd(x.id); this.ouverte(c);
    if(c.lignes.some(l=>l.statut === 'envoye')) err('Des plats sont déjà en cuisine : utilisez « Annuler la commande »');
    if(c.paiements.length) err('Annulez d\'abord les paiements');
    const e = this.estimerCmd(c);
    // rien n'est parti en cuisine : ce n'est ni une annulation de plats ni une perte ; on garde seulement ce qui était demandé
    const plats = c.lignes.filter(l=>l.statut === 'brouillon').map(l=>({ nom:l.nom, qte:l.qte }));
    c.lignes = c.lignes.filter(l=>l.statut !== 'brouillon');
    c.statut = 'annulee'; c.annuleLe = nowISO();
    c.annule = { par:moi.nom, accord:'', motif:'Refusée par le client pour délai' };
    c.refusDelai = { le:nowISO(), par:moi.nom, minutes:e.minutes, heure:e.heure, canal:c.type, plats };
    this.trace(c, moi, 'Refusée par le client pour délai (' + e.minutes + ' min annoncées)');
    this.action(moi, 'Commande n°' + c.num + ' refusée par le client pour délai (' + e.minutes + ' min annoncées)', { type:'refusDelai', cmd:c.id, canal:c.type, minutes:e.minutes });
    return this.sauver(c);
  },
  /* Nouveau délai annoncé au client : champ à part, daté ; l'heure promise ne bouge pas */
  nouveauDelai(moi, x){
    this.exiger(moi, 'commande');
    const c = this.cmd(x.id);
    if(c.statut === 'annulee') err('Commande annulée');
    let h;
    if(x.heure){ h = Date.parse(x.heure); if(!isFinite(h)) err('Heure illisible'); }
    else { const m = entier(x.minutes); if(m <= 0) err('Indiquez le nouveau délai en minutes'); h = Date.now() + m * MIN; }
    const motif = txt(x.motif, 120);
    c.delais = (c.delais || []).concat([{ heure:new Date(h).toISOString(), le:nowISO(), par:moi.nom, motif }]);
    const trajet = c.promis ? c.promis.trajet || 0 : 0;
    c.pretPour = new Date(h - trajet * MIN).toISOString();
    c.retard = null;   // le retard se compte désormais par rapport au nouveau délai annoncé
    this.trace(c, moi, 'Nouveau délai annoncé : ' + heure(c.delais[c.delais.length - 1].heure) + (motif ? ' (' + motif + ')' : '') + (c.promis ? ' — heure promise d\'origine ' + heure(c.promis.heure) : ''));
    this.action(moi, 'Nouveau délai pour la commande n°' + c.num + ' : ' + heure(c.delais[c.delais.length - 1].heure) + (motif ? ' — ' + motif : ''), { type:'delai', cmd:c.id });
    return this.sauver(c);
  },
  /* heure attendue maintenant : dernier nouveau délai, sinon heure promise */
  heureAttendue(c){
    if(c.delais && c.delais.length) return Date.parse(c.delais[c.delais.length - 1].heure);
    return c.promis ? Date.parse(c.promis.heure) : null;
  },

  /* Appelé à chaque envoi en cuisine : heure cible des plats, heure de lancement de chaque plat (départ décalé), promesse si besoin */
  planifierEnvoi(c, nouv, moi){
    const e = this.estimerCmd(c, nouv);
    if(!c.promis) this.fixerPromesse(c, moi, e, true);
    const cible = Date.parse(e.pretLe);
    for(const l of nouv){
      l.cible = new Date(cible).toISOString();
      for(const p of l.parts) p.lancerA = new Date(Math.max(Date.now(), cible - this.tempsPlat(l, p) * MIN)).toISOString();
    }
    return e;
  },

  /* Toutes les 30 s : commandes en retard par rapport à l'heure promise */
  verifierRetards(){
    const seuil = this.reglagesDelais().seuilGerant;
    for(const c of this.cmdsActives()){
      if(c.formation || c.statut === 'annulee' || !c.promis) continue;
      const h = this.heureAttendue(c); if(!h) continue;
      const limite = h - (c.promis.trajet || 0) * MIN;   // livraison : la commande doit partir avant le trajet
      const enAttente = c.lignes.some(l=>l.statut === 'envoye' && (l.envoi || 1) <= Math.max(1, c.promis.envoi || 1) && l.parts.some(p=>p.statut !== 'servi'));
      if(!enAttente || Date.now() <= limite) continue;
      const minutes = Math.floor((Date.now() - limite) / MIN);
      let change = false;
      if(!c.retard){
        c.retard = { depuis:new Date(limite).toISOString(), signaleLe:nowISO() };
        this.trace(c, null, 'En retard sur l\'heure promise (' + heure(new Date(h).toISOString()) + ')');
        this.diffuser('retard', (m)=>m && (this.droitsDe(m).cuisine || m.role === 'responsable' || m.role === 'admin') ? { id:c.id, num:c.num, table:c.table, type:c.type, heure:new Date(h).toISOString() } : null);
        change = true;
      }
      if(minutes >= seuil && !c.retard.gerant){
        c.retard.gerant = nowISO();
        if(this.alerter) this.alerter('retard', 'Commande n°' + c.num + (c.table ? ' (table ' + c.table + ')' : ' (' + c.type + ')') + ' en retard de ' + minutes + ' min sur l\'heure promise ' + heure(new Date(h).toISOString()), { cmd:c.id, minutes });
        change = true;
      }
      if(change) this.sauver(c);
    }
  },
  /* réglages du gérant : priorité par canal et seuil d'alerte au gérant */
  lireReglagesDelais(x){
    const d = this.reglagesDelais();
    if(Array.isArray(x.priorite)){ const p = [...new Set(x.priorite.filter(v=>CANAUX.includes(v)))]; if(p.length !== CANAUX.length) err('Priorité : classez les trois canaux'); d.priorite = p; }
    if(x.seuilGerant != null) d.seuilGerant = Math.max(1, entier(x.seuilGerant));
    if(x.oublisAlerte != null) d.oublisAlerte = Math.max(0, entier(x.oublisAlerte));   // lot 5
    return d;
  }
};
