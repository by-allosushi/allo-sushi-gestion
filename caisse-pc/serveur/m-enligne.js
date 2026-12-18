'use strict';
/* Commandes passées par les clients : tablette posée sur la table (33), QR code de la table (34), site internet (35).
   Selon le réglage de chaque canal (36) : envoi direct en cuisine, validation par le serveur, ou appel de confirmation.
   Arrêt en 1 clic (59), suivi et avis (44), appel du serveur / addition depuis la table. */
const crypto = require('crypto');
const { err, nowISO, entier, txt, rid, telPropre } = require('./outils');

const codeQR = ()=>crypto.randomBytes(5).toString('base64url').replace(/[-_]/g, 'x').slice(0, 7);

module.exports = {
  /* ---------------- Appareils et QR des tables ---------------- */
  qrTables(moi){
    this.exiger(moi, 'reglages');
    const out = [];
    for(const t of this.tablesListe()){
      let q = this.s.liste('qr').find(x=>x.table === t.id);
      if(!q){ q = { id:codeQR(), table:t.id, le:nowISO() }; this.s.set('qr', q.id, q); }
      out.push({ table:t.id, nom:t.nom, code:q.id });
    }
    return out;
  },
  refaireQR(moi, x){
    this.exiger(moi, 'reglages');
    for(const q of this.s.liste('qr').filter(q=>q.table === x.table)) this.s.del('qr', q.id);
    return this.qrTables(moi);
  },
  /* Une tablette devient « tablette client » d'une table : le gérant (ou un responsable) l'active ; pour en sortir il faut un code. */
  activerTablette(moi, x){
    this.exiger(moi, 'commande');
    const t = this.tablesListe().find(v=>v.id === txt(x.table, 12)) || err('Table inconnue');
    const jeton = rid(18);
    this.s.set('jetonsClients', jeton, { type:'tablette', table:t.id, le:nowISO(), par:moi.nom });
    return { jeton, table:t.id };
  },
  sortirTablette(x){
    const st = this.verifierPin(x.staff, x.pin);
    if(!this.droitsDe(st).commande) err('Pas le droit', 403);
    if(x.jeton) this.s.del('jetonsClients', x.jeton);
    return { ok:true };
  },
  /* Qui commande ? { type:'tablette'|'qr', table } */
  contexteClient(x){
    if(x.jeton){ const j = this.s.get('jetonsClients', x.jeton); if(j) return { source:'tablette', table:j.table }; }
    if(x.qr){ const q = this.s.get('qr', x.qr); if(q) return { source:'qr', table:q.table }; }
    err('Cette table n\'est plus reconnue : demandez au serveur', 403);
  },

  /* Carte vue par le client : prix du moment, plats épuisés, postes en pause */
  menuClient(){
    const cfg = this.cfg();
    const pauses = this.pauses();
    const arts = this.s.liste('arts').filter(a=>!a.supprime && a.actif !== false && a.enLigne !== false && a.cat !== 'personnel').sort((a, b)=>a.ordre - b.ordre).map(a=>{
      const pm = this.prixDuMoment(a);
      const poste = this.posteDe(a);
      return { id:a.id, nom:a.nom, nom_ar:a.nom_ar, nom_en:a.nom_en, desc:a.desc || '', desc_ar:a.desc_ar || '', desc_en:a.desc_en || '', cat:a.cat, prix:pm.prix, prixCarte:a.prix, promo:pm.promo,
        epuise:!!a.epuise || !!pauses[poste], photo:a.photo || null, options:a.options || [], formule:a.formule || [], allergenes:a.allergenes || [], favori:!!a.favori };
    });
    // le client ne voit que les rubriques qui ont des plats pour lui (pas « Personnel », pas de rubrique vide)
    const avecPlats = new Set(arts.map(a=>a.cat));
    const cats = this.s.liste('cats').filter(c=>avecPlats.has(c.id)).sort((a, b)=>a.ordre - b.ordre).map(c=>({ id:c.id, nom:c.nom, nom_ar:c.nom_ar, nom_en:c.nom_en, icone:c.icone || '' }));
    return { resto:{ nom:cfg.resto.nom, tel:cfg.resto.tel, logo:(cfg.theme || {}).logo || '' }, cats, arts, ouvert:cfg.enligne.ouvert !== false, messageFerme:cfg.enligne.messageFerme };
  },

  /* Le client valide son panier depuis la table */
  commandeClient(x){
    const cfg = this.cfg();
    if(cfg.enligne.ouvert === false) err(cfg.enligne.messageFerme || 'Commandes fermées pour le moment');
    const ctx = this.contexteClient(x);
    const items = (x.items || []).slice(0, 60);
    if(!items.length) err('Panier vide');
    const mode = cfg.enligne[ctx.source] || 'validation';
    let c = this.cmdOuverteSurTable(ctx.table);
    if(!c) c = this.creerCmd(null, { type:'salle', table:ctx.table, source:ctx.source, statut:mode === 'direct' ? 'ouverte' : 'a_valider', couverts:entier(x.couverts) || null });
    const avant = new Set(c.lignes.map(l=>l.id));
    c = this.ajouterLignes(null, c.id, items.map(it=>({ art:it.art, qte:it.qte, opts:it.opts, choix:it.choix, note:it.note })), true);
    const nouv = c.lignes.filter(l=>!avant.has(l.id));
    for(const l of nouv){ l.parClient = ctx.source; if(mode !== 'direct') l.aValider = true; }
    if(x.allergie) c.allergie = txt(x.allergie, 120);
    if(x.nom && !c.client) c.client = { tel:'', nom:txt(x.nom, 40), adresse:'' };
    this.trace(c, null, 'Commande du client (' + (ctx.source === 'qr' ? 'QR' : 'tablette') + ') : ' + nouv.length + ' plat(s)');
    this.sauver(c);
    if(mode === 'direct' && c.statut === 'ouverte') this.envoyer(null, c.id, { lignes:nouv.map(l=>l.id) });
    else this.diffuser('arrivee', { id:c.id, num:c.num, table:c.table, source:ctx.source, n:nouv.length, serveurId:c.serveurId || '' });
    return this.suiviClient({ jeton:x.jeton, qr:x.qr });
  },
  suiviClient(x){
    const ctx = this.contexteClient(x);
    const c = this.cmdOuverteSurTable(ctx.table) || this.s.liste('cmd').filter(v=>v.type === 'salle' && (v.tables || [v.table]).includes(ctx.table) && v.jour === this.jourCourant())
      .sort((a, b)=>b.creeLe.localeCompare(a.creeLe))[0];
    if(!c) return { table:ctx.table, cmd:null };
    return { table:ctx.table, cmd:{ id:c.id, num:c.num, statut:c.statut, total:this.total(c), paye:c.paye, avis:c.avis || null, additionDemandee:!!c.additionDemandee,
      lignes:c.lignes.filter(l=>l.statut !== 'annule').map(l=>({ nom:l.nom, nom_ar:l.nom_ar, qte:l.qte, prix:l.prix, aValider:!!l.aValider, statut:l.statut,
        etat:l.statut === 'brouillon' ? (l.aValider ? 'attente' : 'panier') : l.parts.every(p=>p.statut === 'servi') ? 'servi' : l.parts.every(p=>p.statut === 'pret' || p.statut === 'servi') ? 'pret' : l.parts.some(p=>p.statut !== 'attente') ? 'prepa' : 'cuisine' })) } };
  },
  appelClient(x){
    const ctx = this.contexteClient(x);
    const raison = x.raison === 'addition' ? 'addition' : 'serveur';
    const c = this.cmdOuverteSurTable(ctx.table);
    if(c && raison === 'addition'){ c.additionDemandee = true; this.sauver(c); }
    this.diffuser('appelClient', { table:ctx.table, raison, serveurId:c ? c.serveurId : '', le:nowISO() });
    return { ok:true };
  },
  avisClient(x){
    const ctx = this.contexteClient(x);
    const c = this.s.liste('cmd').filter(v=>v.type === 'salle' && (v.tables || [v.table]).includes(ctx.table) && v.jour === this.jourCourant()).sort((a, b)=>b.creeLe.localeCompare(a.creeLe))[0];
    if(!c) err('Pas de commande');
    return this.donnerAvis(c.id, x);
  },

  /* Le serveur / la caisse valide (ou refuse) ce que le client a commandé */
  validerClient(moi, x){
    this.exiger(moi, 'commande');
    const c = this.cmd(x.id);
    const ids = c.lignes.filter(l=>l.aValider).map(l=>l.id);
    if(x.refuser){
      const motif = txt(x.motif, 120) || 'Refusée';
      c.lignes = c.lignes.filter(l=>!l.aValider);
      this.trace(c, moi, 'Commande du client refusée : ' + motif);
      if(c.source === 'site'){ c.statut = 'annulee'; c.annule = { par:moi.nom, motif }; c.annuleLe = nowISO(); }
      else if(!c.lignes.length && c.statut === 'a_valider'){ c.statut = 'annulee'; c.annule = { par:moi.nom, motif }; }
      else if(c.statut === 'a_valider') c.statut = 'ouverte';
      return this.sauver(c);
    }
    for(const l of c.lignes) delete l.aValider;
    if(c.statut === 'a_valider') c.statut = 'ouverte';
    if(!c.serveurId && moi.role !== 'cuisine'){ c.serveur = moi.nom; c.serveurId = moi.id; }
    if(x.confirme) c.confirmeTel = { le:nowISO(), par:moi.nom };
    this.trace(c, moi, 'Commande du client validée' + (x.confirme ? ' (client rappelé)' : ''));
    this.sauver(c);
    if(x.envoyer !== false) return this.envoyer(moi, c.id, { lignes:ids.length ? ids : undefined });
    return c;
  },
  aValider(){ return this.s.liste('cmd').filter(c=>c.statut === 'a_valider' || c.lignes.some(l=>l.aValider)); },

  /* Arrêt en 1 clic (59) */
  arretEnLigne(moi, x){
    this.exiger(moi, 'encaisser');
    this.majCfg(c=>{ c.enligne.ouvert = !!x.ouvert; if(x.message) c.enligne.messageFerme = txt(x.message, 120); }, moi);
    this.action(moi, 'Commandes clients ' + (x.ouvert ? 'rouvertes' : 'ARRÊTÉES'));
    this.syncEnLigne();
    return this.cfgPour(moi);
  },
  /* État envoyé au site internet (lu dans Firebase) */
  syncEnLigne(){
    const cfg = this.cfg();
    const pauses = this.pauses();
    this.versSync('pos_meta', 'enligne', { ouvert:cfg.enligne.ouvert !== false, message:cfg.enligne.messageFerme || '', pauses:Object.keys(pauses),
      epuises:this.s.liste('arts').filter(a=>a.epuise || pauses[this.posteDe(a)]).map(a=>a.id), maj:nowISO() });
  },

  /* ---------------- Site internet (35) : commandes déposées dans Firebase ---------------- */
  /* d = document pos_enligne : { id, type:'livraison'|'emporter'|'resa', nom, tel, adresse, zone, heure, items:[{art,qte,opts,choix,note}], note, allergie, pers, jour } */
  importerSite(d){
    if(this.s.get('siteVus', d.id)) return null;
    this.s.set('siteVus', d.id, { le:nowISO() });
    const cfg = this.cfg();
    if(d.type === 'resa'){
      const r = this.enregistrerResa(null, { jour:d.jour, heure:d.heure, nom:d.nom, tel:d.tel, pers:d.pers, note:d.note });
      this.diffuser('arrivee', { resa:r.id, source:'site', nom:r.nom });
      return { resa:r };
    }
    const type = d.type === 'emporter' ? 'emporter' : 'livraison';
    const mode = cfg.enligne.site || 'appel';
    const c = this.creerCmd(null, { type, source:'site', statut:mode === 'direct' ? 'ouverte' : 'a_valider', zone:d.zone, note:d.note, allergie:d.allergie,
      client:{ tel:telPropre(d.tel), nom:txt(d.nom, 60), adresse:txt(d.adresse, 200) } });
    c.siteId = d.id;
    if(d.heure){ try{ this.programmer(c, d.heure); }catch(e){} }
    if(d.paieAvec) c.paieAvec = entier(d.paieAvec);
    this.sauver(c);
    let ok = [], manque = [];
    for(const it of d.items || []){ try{ this.ajouterLignes(null, c.id, [it], true); ok.push(it); }catch(e){ manque.push((it.nom || it.art) + ' : ' + e.message); } }
    const c2 = this.cmd(c.id);
    for(const l of c2.lignes){ l.parClient = 'site'; if(mode !== 'direct') l.aValider = true; }
    if(manque.length) c2.note = (c2.note ? c2.note + ' — ' : '') + 'NON AJOUTÉ : ' + manque.join(' ; ');
    this.trace(c2, null, 'Commande du site internet');
    this.sauver(c2);
    if(mode === 'direct') this.envoyer(null, c2.id);
    else this.diffuser('arrivee', { id:c2.id, num:c2.num, source:'site', type, nom:d.nom, tel:d.tel, n:ok.length });
    return { cmd:c2 };
  },
  /* Le client du site suit sa commande : on renvoie l'état dans pos_enligne/{id} */
  suiviEnLigne(c){
    if(!c.siteId) return;
    const prete = c.lignes.filter(l=>l.statut === 'envoye').length && c.lignes.filter(l=>l.statut === 'envoye').every(l=>l.parts.every(p=>p.statut !== 'attente' && p.statut !== 'encours'));
    const etat = c.statut === 'annulee' ? 'refusee' : c.statut === 'a_valider' ? 'recue' : c.sortie ? (c.type === 'livraison' ? 'en_route' : 'remise') : prete ? 'prete' : c.envois ? 'en_preparation' : 'confirmee';
    if(c._etatSite === etat) return;
    c._etatSite = etat;
    this.versSyncBrut('pos_enligne_suivi', c.siteId, { etat, num:c.num, pretPour:c.pretPour || null, total:this.total(c), maj:nowISO() });
  }
};
