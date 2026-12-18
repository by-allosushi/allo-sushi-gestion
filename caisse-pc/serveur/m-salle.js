'use strict';
/* Salle : plan dessiné (2), regrouper des tables (38), transfert (39), réservations (30), liste d'attente (63). */
const { err, nowISO, entier, txt, idTemps, telPropre, isoLocal } = require('./outils');

const FORMES = ['carre', 'rond', 'long'];

module.exports = {
  tablesListe(){ return ((this.cfg().salle || {}).tables || []); },
  enregistrerSalle(moi, x){
    this.exiger(moi, 'reglages');
    const zones = (x.zones || []).map(z=>({ id:txt(z.id, 20) || 'z' + Date.now().toString(36), nom:txt(z.nom, 30) })).filter(z=>z.nom);
    if(!zones.length) zones.push({ id:'salle', nom:'Salle' });
    const vus = new Set(), renommes = {};
    const tables = (x.tables || []).map(t=>{
      const nom = txt(t.nom, 12); if(!nom) err('Chaque table doit avoir un nom (numéro)');
      if(vus.has(nom)) err('Deux tables portent le même nom : ' + nom); vus.add(nom);
      const ancien = t.nouvelle ? '' : txt(t.ancien != null ? t.ancien : t.id, 12);
      if(ancien && ancien !== nom) renommes[ancien] = nom;
      return { id:nom, nom, zone:zones.some(z=>z.id === t.zone) ? t.zone : zones[0].id, x:Math.max(0, entier(t.x)), y:Math.max(0, entier(t.y)),
        l:Math.min(400, Math.max(50, entier(t.l) || 100)), h:Math.min(400, Math.max(50, entier(t.h) || 90)), forme:FORMES.includes(t.forme) ? t.forme : 'carre', places:Math.max(1, entier(t.places) || 4) };
    });
    const ouvertes = this.s.liste('cmd').filter(c=>(c.statut === 'ouverte' || c.statut === 'a_valider') && c.type === 'salle');
    const nouveauNom = (t)=>renommes[t] || t;
    for(const c of ouvertes) for(const t of c.tables || [c.table]) if(!vus.has(nouveauNom(t))) err('La table ' + t + ' a une commande ouverte : on ne peut pas la retirer maintenant');
    for(const c of ouvertes){
      const avant = JSON.stringify([c.table, c.tables]);
      c.table = nouveauNom(c.table); if(c.tables) c.tables = c.tables.map(nouveauNom);
      if(JSON.stringify([c.table, c.tables]) !== avant){ this.trace(c, moi, 'Table renommée : ' + c.table); this.sauver(c); }
    }
    this.majCfg(c=>{ c.salle = { zones, tables }; c.nbTables = tables.length; }, moi);
    this.action(moi, 'Plan de salle modifié (' + tables.length + ' tables)');
    return this.cfgPour(moi);
  },

  /* Plusieurs tables collées pour un grand groupe : une seule commande « 5+6+7 », une addition. Défait quand la commande est payée. */
  regrouper(moi, x){
    this.exiger(moi, 'commande');
    const tables = [...new Set((x.tables || []).map(t=>txt(t, 12)).filter(Boolean))];
    if(tables.length < 2) err('Choisissez au moins deux tables');
    const connues = new Set(this.tablesListe().map(t=>t.id));
    for(const t of tables) if(!connues.has(t)) err('Table inconnue : ' + t);
    const cmds = [...new Set(tables.map(t=>this.cmdOuverteSurTable(t)).filter(Boolean))];
    if(cmds.some(c=>c.paiements.length)) err('Une des tables a déjà un paiement : encaissez-la d\'abord');
    let c;
    if(!cmds.length) c = this.creerCmd(moi, { type:'salle', table:tables[0], couverts:x.couverts });
    else {
      cmds.sort((a, b)=>b.lignes.length - a.lignes.length);
      c = cmds[0];
      for(const o of cmds.slice(1)){
        for(const t of o.tables || [o.table]) if(!tables.includes(t)) tables.push(t);
        this.fusionner(moi, { de:o.id, vers:c.id });
        const o2 = this.s.get('cmd', o.id);
        if(o2 && o2.statut === 'ouverte'){ o2.statut = 'annulee'; o2.annule = { par:moi.nom, motif:'Regroupée avec n°' + c.num }; o2.fusionneeDans = c.id; this.sauver(o2); }
      }
      c = this.cmd(c.id);
      for(const t of c.tables || [c.table]) if(!tables.includes(t)) tables.unshift(t);
    }
    tables.sort((a, b)=>a.localeCompare(b, 'fr', { numeric:true }));
    c.tables = tables; c.table = tables.join('+');
    if(x.couverts) c.couverts = entier(x.couverts);
    this.trace(c, moi, 'Tables regroupées : ' + c.table);
    return this.sauver(c);
  },
  degrouper(moi, x){
    this.exiger(moi, 'commande');
    const c = this.cmd(x.id); this.ouverte(c);
    const garder = txt(x.garder, 12) || (c.tables || [])[0];
    if(!(c.tables || []).includes(garder)) err('Table inconnue');
    c.tables = [garder]; c.table = garder;
    this.trace(c, moi, 'Tables séparées : la commande reste sur la table ' + garder);
    return this.sauver(c);
  },
  /* Transfert (39) : toute la commande vers une table libre (ou vers un autre serveur) */
  transferer(moi, x){
    this.exiger(moi, 'commande');
    const c = this.cmd(x.id); this.ouverte(c);
    if(x.table){
      const t = txt(x.table, 12);
      const autre = this.cmdOuverteSurTable(t, c.id);
      if(autre){
        if(!x.fusionner) err('La table ' + t + ' est occupée. Pour mettre les deux ensemble, utilisez « Regrouper ».');
        return this.fusionner(moi, { de:c.id, vers:autre.id });
      }
      const avant = c.table;
      c.type = 'salle'; c.tables = [t]; c.table = t;
      this.trace(c, moi, 'Transfert table ' + (avant || '-') + ' → ' + t);
    }
    if(x.serveur){ const s = this.s.get('staff', x.serveur) || err('Serveur inconnu'); this.trace(c, moi, 'Serveur ' + c.serveur + ' → ' + s.nom); c.serveur = s.nom; c.serveurId = s.id; }
    return this.sauver(c);
  },

  /* ---------------- Réservations (30) ---------------- */
  resas(x){
    x = x || {};
    const du = x.du || this.jourCourant(), au = x.au || du;
    return this.s.liste('resas').filter(r=>r.jour >= du && r.jour <= au).sort((a, b)=>(a.jour + a.heure).localeCompare(b.jour + b.heure));
  },
  enregistrerResa(moi, x){
    if(moi) this.exiger(moi, 'reservations');
    const id = x.id || idTemps('r');
    const old = this.s.get('resas', id) || {};
    if(!/^\d{4}-\d{2}-\d{2}$/.test(x.jour || '')) err('Date de réservation manquante');
    if(!/^\d{1,2}:\d{2}$/.test(x.heure || '')) err('Heure de réservation manquante');
    const nom = txt(x.nom, 60); if(!nom) err('Nom obligatoire');
    const r = Object.assign({}, old, { id, jour:x.jour, heure:x.heure.padStart(5, '0'), nom, tel:telPropre(x.tel), pers:Math.max(1, entier(x.pers) || 2),
      table:txt(x.table, 40), note:txt(x.note, 200), statut:old.statut || 'prevue', source:old.source || (moi ? 'telephone' : 'site'),
      creeLe:old.creeLe || nowISO(), creePar:old.creePar || (moi ? moi.nom : 'Site') });
    this.s.set('resas', id, r);
    if(r.tel) this.clientDe({ tel:r.tel, nom:r.nom });
    this.diffuser('resas', this.resas());
    return r;
  },
  statutResa(moi, x){
    this.exiger(moi, 'reservations');
    const r = this.s.get('resas', x.id) || err('Réservation introuvable');
    const statut = ['prevue', 'arrivee', 'annulee', 'absente', 'confirmee'].includes(x.statut) ? x.statut : err('Statut inconnu');
    const v = Object.assign({}, r, { statut, majLe:nowISO(), majPar:moi.nom });
    let cmd = null;
    if(statut === 'arrivee'){
      const tables = (x.table || r.table || '').split('+').map(t=>t.trim()).filter(Boolean);
      if(!tables.length) err('Choisissez la table');
      if(tables.length > 1) cmd = this.regrouper(moi, { tables, couverts:r.pers });
      else cmd = this.creerCmd(moi, { type:'salle', table:tables[0], couverts:r.pers, client:r.tel ? { tel:r.tel, nom:r.nom } : null });
      v.cmd = cmd.id; v.table = cmd.table;
      if(r.note){ cmd.note = (cmd.note ? cmd.note + ' — ' : '') + r.note; this.sauver(cmd); }
    }
    this.s.set('resas', r.id, v);
    this.diffuser('resas', this.resas());
    return { resa:v, cmd };
  },

  /* ---------------- Liste d'attente (63) ---------------- */
  attente(){ return this.s.liste('attente').filter(a=>a.statut === 'attend').sort((a, b)=>a.le.localeCompare(b.le)); },
  ajouterAttente(moi, x){
    this.exiger(moi, 'reservations');
    const nom = txt(x.nom, 60); if(!nom) err('Nom obligatoire');
    const a = { id:idTemps('w'), nom, tel:telPropre(x.tel), pers:Math.max(1, entier(x.pers) || 2), note:txt(x.note, 120), le:nowISO(), par:moi.nom, statut:'attend' };
    this.s.set('attente', a.id, a);
    this.diffuser('attente', this.attente());
    return a;
  },
  sortirAttente(moi, x){
    this.exiger(moi, 'reservations');
    const a = this.s.get('attente', x.id) || err('Introuvable');
    let cmd = null;
    if(x.table){
      const tables = String(x.table).split('+').map(t=>t.trim()).filter(Boolean);
      cmd = tables.length > 1 ? this.regrouper(moi, { tables, couverts:a.pers }) : this.creerCmd(moi, { type:'salle', table:tables[0], couverts:a.pers, client:a.tel ? { tel:a.tel, nom:a.nom } : null });
    }
    this.s.set('attente', a.id, Object.assign({}, a, { statut:x.table ? 'placee' : 'partie', sortiLe:nowISO(), attenteMin:Math.round((Date.now() - Date.parse(a.le)) / 60000), table:cmd ? cmd.table : '' }));
    this.diffuser('attente', this.attente());
    return { cmd };
  },
  /* Nettoyage : réservations passées non honorées */
  jourResa(d){ return isoLocal(d || new Date()); }
};
