'use strict';
/* Cuisine : répartition des bons au cuisinier le moins chargé (37), réaffectation, bon à refaire (43),
   pause d'un poste saturé (58), appel du serveur quand c'est prêt (17), commandes programmées. */
const { err, nowISO, entier, txt, idTemps } = require('./outils');

const PRESENCE_MS = 90000;

module.exports = {
  /* L'écran cuisine signale toutes les 30 s qui est devant quel poste */
  presenceCuisine(moi, x){
    this.exiger(moi, 'cuisine');
    if(x.actif === false){ delete this.presence[moi.id]; }
    else this.presence[moi.id] = { poste:txt(x.poste, 20), vu:Date.now(), nom:moi.nom };
    return { presents:this.cuisiniersPresents() };
  },
  cuisiniersPresents(poste){
    const out = [];
    for(const [id, p] of Object.entries(this.presence)){
      if(Date.now() - p.vu > PRESENCE_MS){ delete this.presence[id]; continue; }
      if(!poste || p.poste === poste) out.push({ id, nom:p.nom, poste:p.poste, charge:this.chargeCuisinier(id) });
    }
    return out;
  },
  partsActives(){
    const out = [];
    for(const c of this.cmdsActives()) for(const l of c.lignes) if(l.statut === 'envoye') l.parts.forEach((p, pi)=>{ if(p.statut === 'attente' || p.statut === 'encours') out.push({ c, l, p, pi }); });
    return out;
  },
  chargeCuisinier(id){ return this.partsActives().filter(x=>x.p.cuisinier === id).reduce((s, x)=>s + x.l.qte, 0); },
  chargePoste(poste){ return this.partsActives().filter(x=>x.p.poste === poste).reduce((s, x)=>s + x.l.qte, 0); },
  /* Un bon = une commande + un envoi + un poste : il va en entier au cuisinier présent le moins chargé */
  repartir(c, lignes){
    const postes = new Set(); lignes.forEach(l=>l.parts.forEach(p=>p.poste && postes.add(p.poste)));
    for(const poste of postes){
      const pres = this.cuisiniersPresents(poste);
      if(!pres.length) continue;
      pres.sort((a, b)=>a.charge - b.charge || a.nom.localeCompare(b.nom));
      const qui = pres[0];
      for(const l of lignes) for(const p of l.parts) if(p.poste === poste){ p.cuisinier = qui.id; p.cuisinierNom = qui.nom; }
    }
  },
  reaffecter(moi, x){
    this.exiger(moi, 'cuisine');
    const c = this.cmd(x.id);
    let st = null;
    if(x.cuisinier){ st = this.s.get('staff', x.cuisinier) || err('Cuisinier inconnu'); }
    let n = 0;
    for(const l of c.lignes) if(l.statut === 'envoye' && (!x.envoi || l.envoi === x.envoi)) for(const p of l.parts){
      if(p.poste !== x.poste || p.statut === 'pret' || p.statut === 'servi') continue;
      p.cuisinier = st ? st.id : ''; p.cuisinierNom = st ? st.nom : ''; n++;
    }
    if(!n) err('Rien à passer');
    this.trace(c, moi, 'Bon ' + x.poste + ' passé à ' + (st ? st.nom : 'tout le poste'));
    return this.sauver(c);
  },
  /* Bon à refaire (43) : le plat repart en préparation, la perte est notée avec sa raison */
  refaire(moi, x){
    this.exiger(moi, 'cuisine');
    const c = this.cmd(x.id); this.exigerModifiable(c);   // lot 3 : la perte d'une journée clôturée ne bouge plus
    const l = c.lignes.find(y=>y.id === x.lid) || err('Plat introuvable');
    if(l.statut !== 'envoye') err('Ce plat n\'est pas en cuisine');
    const motif = txt(x.motif, 120); if(!motif) err('Raison obligatoire (brûlé, tombé, erreur…)');
    const idx = x.pi != null ? [entier(x.pi)] : l.parts.map((_, i)=>i);
    for(const i of idx){
      const p = l.parts[i]; if(!p) continue;
      p.refaits = (p.refaits || []).concat([{ le:nowISO(), par:moi.nom, motif }]);
      p.statut = 'attente'; p.pretLe = null; p.lanceLe = null; p.serviLe = null; p.refaire = true; p.lancerA = nowISO();
      p.coche = null; p.pretPasseur = false; p.oubliDe = null;   // lot 5 : le plat quitte le passe   // lot 4 : un plat à refaire se lance tout de suite
    }
    c.sortie = null;
    this.trace(c, moi, 'À refaire : ' + l.qte + ' x ' + l.nom + ' (' + motif + ')');
    this.action(moi, 'Plat à refaire (perte) : ' + l.qte + ' x ' + l.nom + ' (n°' + c.num + ') — ' + motif, { type:'perte', montant:l.prix * l.qte, cmd:c.id });
    this.sauver(c);
    this.imprimer('refaire', { cmd:c, ligne:l, parts:idx });
    return c;
  },
  /* Poste saturé (58) : délai rallongé partout et commandes en ligne de ce poste suspendues */
  pauses(){
    const out = {};
    for(const p of this.s.liste('pauses')) if(Date.parse(p.jusqu) > Date.now()) out[p.poste] = p;
    return out;
  },
  pausePoste(moi, x){
    this.exiger(moi, 'cuisine');
    const poste = txt(x.poste, 20); if(!poste) err('Poste manquant');
    const minutes = Math.min(120, Math.max(0, entier(x.minutes)));
    if(!minutes) this.s.del('pauses', poste);
    else this.s.set('pauses', poste, { poste, minutes, jusqu:new Date(Date.now() + minutes * 60000).toISOString(), par:moi.nom, le:nowISO() });
    this.action(moi, minutes ? 'Poste ' + poste + ' saturé : +' + minutes + ' min' : 'Poste ' + poste + ' de nouveau normal');
    this.diffuser('cfg', (m)=>this.cfgPour(m));
    if(this.syncEnLigne) this.syncEnLigne();
    return this.pauses();
  },
  /* Appel du serveur (17) — lot 5 (décision E4 §13.2) : automatique quand le passeur a tout coché, et non dès que les cuisiniers ont fini ;
     ou à la main depuis la passe */
  verifierPret(c){
    if(c.sortie || !this.toutCoche(c)) return;
    if(!(c.appel && c.appel.envoi === c.envois)) this.appelServeur(null, { id:c.id, auto:true });
  },
  appelServeur(moi, x){
    if(moi && !this.droitsDe(moi).passeur) this.exiger(moi, 'cuisine');
    const c = this.cmd(x.id);
    c.appel = { le:nowISO(), par:moi ? moi.nom : 'Cuisine', envoi:c.envois };
    this.sauver(c);
    this.diffuser('appel', { id:c.id, num:c.num, table:c.table, type:c.type, serveurId:c.serveurId || '', serveur:c.serveur || '', par:c.appel.par, client:c.client && c.client.nom || '' });
    return c;
  },
  /* Toutes les 30 s : commandes programmées à lancer, réservations à rappeler */
  tic(){
    // lot 4 : retards par rapport à l'heure promise, temps d'attente annoncé à jour sur les caisses et tablettes
    try{ this.verifierRetards(); this.diffuserDelais(); }catch(e){ console.error('Délais', e.message); }
    try{ this.verifierAvancesConfiees(); }catch(e){ console.error('Avances confiées', e.message); }   // lot 8 : alerte si pas fermée dans le délai
    for(const c of this.s.liste('cmd')){
      if(c.statut !== 'ouverte' || !c.programmee) continue;
      if(!c.lignes.some(l=>l.statut === 'brouillon' && l.auto)) continue;
      if(Date.parse(c.programmee) - Date.now() <= this.delaiPrep(c) * 60000){
        try{
          for(const l of c.lignes) if(l.auto) l.tenir = false;
          this.envoyer(null, c.id, { maintenant:true, lignes:c.lignes.filter(l=>l.auto).map(l=>l.id) });
        }catch(e){ console.error('Envoi programmé', e.message); }
      }
    }
  }
};
