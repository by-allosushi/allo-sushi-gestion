'use strict';
/* Clients : livreurs (7), « comme d'habitude » et dernière commande (19, 49), fidélité (25), codes promo et bons cadeaux (24),
   factures entreprise NIF/RC et facture du mois (48, 49), avis (44). */
const crypto = require('crypto');
const { err, nowISO, entier, txt, idTemps, telPropre, money } = require('./outils');

const codeAleatoire = (n)=>{ const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; for(const b of crypto.randomBytes(n || 8)) s += A[b % A.length]; return s; };

module.exports = {
  /* ---------------- Livreurs ---------------- */
  livreurs(){ return this.s.liste('livreurs').filter(l=>l.actif !== false).map(l=>{ const v = Object.assign({}, l); delete v.jeton; return v; }).sort((a, b)=>a.nom.localeCompare(b.nom, 'fr')); },
  lienLivreur(moi, id){ this.exiger(moi, 'livraison'); const l = this.s.get('livreurs', id) || err('Livreur inconnu'); if(!l.jeton) err('Ce livreur est retiré'); this.syncLivreur(id); return { jeton:l.jeton, nom:l.nom, tel:l.tel }; },
  enregistrerLivreur(moi, x){
    this.exiger(moi, 'livraison');
    const id = x.id || idTemps('lv');
    const nom = txt(x.nom, 40); if(!nom) err('Nom obligatoire');
    const old = this.s.get('livreurs', id) || {};
    const v = Object.assign({}, old, { id, nom, tel:telPropre(x.tel), actif:x.actif !== false, parCourse:Math.max(0, entier(x.parCourse != null ? x.parCourse : old.parCourse)) });
    // lien personnel de l'application du livreur : un code secret ; « nouveau lien » rend l'ancien inutilisable
    if(!v.jeton || x.nouveauLien || v.actif === false){
      if(old.jeton) this.versSync('pos_livreurs', old.jeton, { revoque:true, courses:[], maj:nowISO() });
      v.jeton = v.actif === false ? '' : codeAleatoire(24);
    }
    this.s.set('livreurs', id, v);
    this.diffuser('livreurs', this.livreurs());
    this.syncLivreur(id);
    const r = Object.assign({}, v); delete r.jeton; return r;
  },
  /* Ce que voit le livreur sur son téléphone (pos_livreurs/{code secret}) : ses livraisons du jour */
  syncLivreur(id){
    const lv = this.s.get('livreurs', id); if(!lv || !lv.jeton || lv.actif === false) return;
    const jour = this.jourCourant(), zones = this.cfg().zones || [];
    const courses = this.s.liste('cmd').filter(c=>c.livreurId === id && c.type === 'livraison' && !c.formation && c.statut !== 'annulee' && c.jour === jour && c.sortie)
      .sort((a, b)=>String(a.sortie.le).localeCompare(String(b.sortie.le)))
      .map(c=>{ const cl = c.client || {}, z = zones.find(x=>x.id === c.zone);
        return { id:c.id, num:c.num, nom:cl.nom || '', tel:cl.tel || '', adresse:cl.adresse || '', zone:z ? z.nom : '', note:c.note || '', allergie:c.allergie || '',
          total:c.total || 0, avance:c.avanceLivreur ? c.avanceLivreur.montant : 0, dejaPaye:c.statut === 'payee' ? c.total : (c.paye || 0), payee:c.statut === 'payee', depart:c.sortie.le,
          livre:c.livre ? { le:c.livre.le, encaisse:c.livre.encaisse, mode:c.livre.mode } : null,
          articles:c.lignes.filter(l=>l.statut !== 'annule' && l.statut !== 'brouillon').map(l=>l.qte + ' ' + l.nom).join(', ').slice(0, 400) }; });
    this.versSyncBrut('pos_livreurs', lv.jeton, { nom:lv.nom, jour, parCourse:lv.parCourse || 0, courses, resto:(this.cfg().resto || {}).nom || 'Allo Sushi', maj:nowISO() });
  },
  /* Message envoyé par l'application du livreur (pos_livreur_evt) : « livré » + montant encaissé ; la caisse valide le paiement à son retour */
  evtLivreur(d){
    const lv = this.s.liste('livreurs').find(l=>l.jeton && l.jeton === d.jeton);
    if(!lv) return null;
    const c = this.s.get('cmd', String(d.cmd || ''));
    if(!c || c.livreurId !== lv.id) return null;
    if(d.quoi === 'livre'){
      c.livre = { le:nowISO(), encaisse:Math.max(0, entier(d.encaisse)), mode:['especes', 'baridimob', 'tpe'].includes(d.mode) ? d.mode : 'especes', note:txt(d.note, 200) };
      this.trace(c, { nom:lv.nom }, 'Livrée (téléphone du livreur) · encaissé ' + money(c.livre.encaisse));
    } else if(d.quoi === 'probleme'){
      c.probleme = { le:nowISO(), note:txt(d.note, 200) };
      this.trace(c, { nom:lv.nom }, '⚠ Problème signalé par le livreur : ' + c.probleme.note);
      this.diffuser('alerte', { texte:'🛵 ' + lv.nom + ' · n°' + c.num + ' : ' + c.probleme.note });
    } else return null;
    this.sauver(c);
    return c;
  },
  /* Départ du livreur : il prend la commande ; il encaissera le client (paiement noté à son retour ou tout de suite) */
  departLivraison(moi, x){
    this.exiger(moi, 'livraison');
    const c = this.cmd(x.id); this.exigerModifiable(c);   // lot 3 : pas sur une journée clôturée
    if(c.type !== 'livraison') err('Ce n\'est pas une livraison');
    const lv = this.s.get('livreurs', x.livreur) || err('Choisissez le livreur');
    // lot 5 : remise au livreur refusée tant que le passeur n'a pas coché chaque plat ; l'heure « prêt » n'est jamais remplie ici
    if(!c.sortie) this.exigerToutCoche(c);
    c.livreur = lv.nom; c.livreurId = lv.id; c.departLe = nowISO();
    // le livreur a payé la commande (sans la livraison) en partant : il garde ensuite tout ce que paie le client
    c.avanceLivreur = x.avance ? { montant:Math.max(0, this.total(c) - entier(c.fraisLivraison)), le:nowISO() } : null;
    const le = nowISO();
    for(const l of c.lignes) if(l.statut === 'envoye') for(const p of l.parts){ if(p.statut !== 'servi'){ p.statut = 'servi'; p.serviLe = le; } }
    c.sortie = c.sortie || { le, par:moi.nom, parId:moi.id, envoi:c.envois }; c.appel = null;
    this.trace(c, moi, 'Départ avec ' + lv.nom);
    this.sauver(c);
    return c;
  },

  /* ---------------- Refaire une commande connue ---------------- */
  ajouterDepuisClient(moi, x){
    this.exiger(moi, 'commande');
    const cl = this.s.get('clients', telPropre(x.tel)) || err('Client inconnu');
    const liste = x.quoi === 'habitude' ? cl.habitude : cl.derniere;
    if(!liste || !liste.length) err(x.quoi === 'habitude' ? 'Pas de commande habituelle enregistrée' : 'Pas de commande précédente');
    const ok = [], manque = [];
    for(const it of liste){
      const a = this.s.get('arts', it.art);
      if(!a || a.supprime || a.actif === false || a.epuise || (a.options || []).some(g=>g.oblig) || (a.formule || []).length) manque.push(it.nom || (a && a.nom) || '?');
      else ok.push({ art:a.id, qte:it.qte, note:it.note });
    }
    const c = ok.length ? this.ajouterLignes(moi, x.id, ok) : this.cmd(x.id);
    return { cmd:c, manque };
  },
  enregistrerHabitude(moi, x){
    this.exiger(moi, 'commande');
    const c = this.cmd(x.id);
    if(!c.client || !c.client.tel) err('Indiquez d\'abord le client');
    const habitude = c.lignes.filter(l=>l.statut !== 'annule').map(l=>({ art:l.art, qte:l.qte, note:l.note }));
    return this.enregistrerClient(moi, Object.assign({}, this.s.get('clients', c.client.tel), { habitude, plafond:undefined, entreprise:undefined }));
  },

  /* ---------------- Fidélité (25) ---------------- */
  utiliserPoints(moi, x){
    this.exiger(moi, 'encaisser');
    const f = this.cfg().fidelite || {};
    if(!f.actif) err('La fidélité n\'est pas activée');
    const c = this.cmd(x.id); this.ouverte(c);
    if(!c.client || !c.client.tel) err('Pas de client sur cette commande');
    const cl = this.s.get('clients', c.client.tel) || err('Client inconnu');
    if((cl.points || 0) < f.seuil) err(this.voit(moi, 'clients') ? 'Pas assez de points (' + (cl.points || 0) + ' / ' + f.seuil + ')' : 'Pas assez de points pour une récompense');
    if(c.remise) err('Il y a déjà une remise sur cette commande');
    this.baseRemise(c, 'points');   // lot 6 (G3) : refusé avant de retirer les points si tout est déjà en promotion
    this.s.set('clients', cl.tel, Object.assign({}, cl, { points:(cl.points || 0) - f.seuil }));
    return this.remise(moi, { id:c.id, type:'montant', val:f.valeur, motif:'Fidélité (' + f.seuil + ' points)', systeme:true, points:f.seuil });
  },
  rendrePoints(c){
    if(!c.remise || !c.remise.points || !c.client || !c.client.tel) return;
    const cl = this.s.get('clients', c.client.tel);
    if(cl) this.s.set('clients', cl.tel, Object.assign({}, cl, { points:(cl.points || 0) + c.remise.points }));
  },

  /* ---------------- Codes promo (24) ---------------- */
  promos(){ return this.s.liste('promos').sort((a, b)=>a.code.localeCompare(b.code)); },
  enregistrerPromo(moi, x){
    this.exiger(moi, 'carte');
    const code = txt(x.code, 20).toUpperCase().replace(/\s/g, ''); if(!code) err('Code obligatoire');
    const old = this.s.get('promos', code) || { utilise:0 };
    const v = Object.assign({}, old, { code, type:x.type === 'montant' ? 'montant' : 'pct', val:Math.max(1, entier(x.val)), debut:txt(x.debut, 10), fin:txt(x.fin, 10),
      max:Math.max(0, entier(x.max)), mini:Math.max(0, entier(x.mini)), actif:x.actif !== false, nom:txt(x.nom, 60) });
    if(v.type === 'pct' && v.val > 100) err('Plus de 100 %');
    // lot 6 : création, modification et suppression d'un code promo écrites au journal (avant / après)
    const exist = this.s.get('promos', code);
    if(x.supprimer){ if(exist) this.journalCarte(moi, 'Code promo supprimé : ' + code, exist, null, { cle:'promo' }); }
    else if(!exist) this.journalCarte(moi, 'Code promo créé : ' + code, null, v, { cle:'promo' });
    else if(JSON.stringify(Object.assign({}, exist, { utilise:0 })) !== JSON.stringify(Object.assign({}, v, { utilise:0 }))) this.journalCarte(moi, 'Code promo modifié : ' + code, exist, v, { cle:'promo' });
    if(x.supprimer) this.s.del('promos', code); else this.s.set('promos', code, v);
    return this.promos();
  },
  appliquerCode(moi, x){
    this.exiger(moi, 'commande');
    const c = this.cmd(x.id); this.ouverte(c);
    const code = txt(x.code, 20).toUpperCase().replace(/\s/g, '');
    const p = this.s.get('promos', code);
    if(!p || !p.actif) err('Code inconnu ou arrêté');
    const j = this.jourCourant();
    if(p.debut && j < p.debut) err('Ce code n\'est valable qu\'à partir du ' + p.debut);
    if(p.fin && j > p.fin) err('Ce code a expiré le ' + p.fin);
    if(p.max && p.utilise >= p.max) err('Ce code a déjà été utilisé le nombre de fois prévu');
    if(c.remise) err('Il y a déjà une remise sur cette commande');
    const br = this.baseRemise(c, 'code');   // lot 6 (G3) : sans cumul, le code ne porte pas sur les plats déjà en promotion
    if(p.mini && br.base < p.mini) err('Ce code demande au moins ' + money(p.mini) + ' de commande' + (br.cumul ? '' : ' (hors plats déjà en promotion)'));
    this.s.set('promos', code, Object.assign({}, p, { utilise:(p.utilise || 0) + 1 }));
    return this.remise(moi, { id:c.id, type:p.type, val:p.val, motif:'Code ' + code + (p.nom ? ' (' + p.nom + ')' : ''), systeme:true, code });
  },

  /* ---------------- Bons cadeaux (24) ---------------- */
  bons(){ return this.s.liste('bons').sort((a, b)=>b.le.localeCompare(a.le)); },
  vendreBon(moi, x){
    this.exiger(moi, 'encaisser');
    const montant = entier(x.montant); if(montant < 100) err('Montant trop petit');
    const mode = ['especes', 'tpe', 'baridimob'].includes(x.mode) ? x.mode : 'especes';
    let code; do code = codeAleatoire(8); while(this.s.get('bons', code));
    const b = { code, montant, solde:montant, le:nowISO(), par:moi.nom, pour:txt(x.pour, 60), de:txt(x.de, 60), fin:txt(x.fin, 10), mouvements:[] };
    if(moi.formation) return b;
    const caisse = mode === 'especes' ? this.exigerCaisse(moi) : this.caisseDe(moi);   // lot 3 : dans le tiroir de la caisse qui encaisse
    if(mode === 'especes') this.exigerTiroirNonCompte(caisse);
    this.s.set('bons', code, b);
    this.s.set('ventesBons', code, { code, jour:this.jourCourant(), montant, mode, par:moi.nom, le:b.le, caisse });
    this.action(moi, 'Bon cadeau vendu ' + money(montant) + ' (' + code + ')', { montant });
    this.imprimer('bonCadeau', { bon:b });
    if(mode === 'especes' && this.cfg().tiroirAuto) this.imprimer('tiroir', { caisse });
    return b;
  },
  verifierBon(code){
    const b = this.s.get('bons', txt(code, 20).toUpperCase().replace(/\s/g, ''));
    if(!b) err('Bon inconnu');
    return b;
  },
  utiliserBon(moi, code, montant, c){
    const b = this.verifierBon(code);
    if(b.fin && this.jourCourant() > b.fin) err('Ce bon a expiré le ' + b.fin);
    if(b.solde < montant) err('Il ne reste que ' + money(b.solde) + ' sur ce bon');
    if(c.formation) return;
    this.s.set('bons', b.code, Object.assign({}, b, { solde:b.solde - montant, mouvements:(b.mouvements || []).concat([{ le:nowISO(), montant:-montant, cmd:c.id, num:c.num }]) }));
  },
  rendreBon(code, montant){
    const b = this.s.get('bons', code); if(!b) return;
    this.s.set('bons', code, Object.assign({}, b, { solde:b.solde + montant, mouvements:(b.mouvements || []).concat([{ le:nowISO(), montant }]) }));
  },

  /* ---------------- Factures (48, 49) ---------------- */
  /* Facture d'une commande, ou du mois pour un client (ce qu'il a pris à crédit, ou tout) ; numérotée dans l'année */
  emettreFacture(moi, x){
    this.exiger(moi, 'encaisser');
    let cmds, cl = null;
    if(x.cmd){
      const c = this.cmd(x.cmd); if(c.statut !== 'payee') err('La commande doit être encaissée');
      cmds = [c];
      if(c.client && c.client.tel) cl = this.s.get('clients', c.client.tel);
      if(c.facture){ const f = this.s.get('factures', c.facture); if(f) return f; }
    } else {
      cl = this.s.get('clients', telPropre(x.tel)) || err('Client inconnu');
      if(!/^\d{4}-\d{2}$/.test(x.mois || '')) err('Mois manquant');
      cmds = this.s.liste('cmd').filter(c=>c.statut === 'payee' && !c.formation && c.client && c.client.tel === cl.tel && c.jour.startsWith(x.mois) && (!x.creditSeul || c.paiements.some(p=>p.mode === 'credit')))
        .sort((a, b)=>a.creeLe.localeCompare(b.creeLe));
      if(!cmds.length) err('Aucune commande ce mois-ci pour ce client');
    }
    const ent = (cl && cl.entreprise) || (x.entreprise && x.entreprise.nom ? x.entreprise : null);
    const an = new Date().getFullYear();
    const k = this.s.get('compteurs', 'factures-' + an) || { n:0 };
    const num = an + '-' + String(k.n + 1).padStart(4, '0');
    this.s.set('compteurs', 'factures-' + an, { n:k.n + 1 });
    const lignes = [];
    for(const c of cmds) for(const l of c.lignes) if(l.statut !== 'annule' && !l.offert) lignes.push({ jour:c.jour, num:c.num, nom:l.nom, qte:l.qte, pu:l.prix, total:l.prix * l.qte });
    const remises = cmds.reduce((s, c)=>s + this.valeurRemise(c), 0);
    const livraison = cmds.reduce((s, c)=>s + (c.type === 'livraison' ? entier(c.fraisLivraison) : 0), 0);
    const total = cmds.reduce((s, c)=>s + this.total(c), 0);
    const f = { id:num, num, le:nowISO(), par:moi.nom, mois:x.mois || '', cmds:cmds.map(c=>c.id), client:cl ? { tel:cl.tel, nom:cl.nom, adresse:cl.adresse } : null,
      entreprise:ent ? { nom:txt(ent.nom, 80), nif:txt(ent.nif, 30), rc:txt(ent.rc, 30), ai:txt(ent.ai, 30), nis:txt(ent.nis, 30), adresse:txt(ent.adresse, 200) } : null,
      lignes, remises, livraison, total, resto:this.cfg().resto };
    this.s.set('factures', num, f);
    if(x.cmd){ const c = cmds[0]; c.facture = num; this.sauver(c); }
    this.action(moi, 'Facture ' + num + ' ' + money(total) + (ent ? ' — ' + ent.nom : ''), { montant:total });
    return f;
  },
  factures(x){
    return this.s.liste('factures').filter(f=>!x || !x.tel || (f.client && f.client.tel === x.tel)).sort((a, b)=>b.le.localeCompare(a.le)).slice(0, 200);
  },

  /* ---------------- CRM par WhatsApp : groupes de clients et messages préparés (envoi un par un via WhatsApp) ---------------- */
  crmReglages(){
    return Object.assign({ perduJours:45, nouveauJours:14, pauseJours:30,
      modeles:{ anniv:'Bonjour {nom} 🎂 Toute l\'équipe Allo Sushi vous souhaite un joyeux anniversaire ! Pour l\'occasion : {offre}.',
        perdu:'Bonjour {nom}, vous nous manquez chez Allo Sushi 🍣 Revenez nous voir : {offre}.',
        nouveau:'Bonjour {nom}, merci pour votre première commande chez Allo Sushi 🙏 Pour la prochaine : {offre}.',
        fidele:'Bonjour {nom}, merci pour votre fidélité ⭐ Vous avez {points} points. Un cadeau pour vous : {offre}.',
        tous:'Bonjour {nom}, du nouveau chez Allo Sushi 🍣 {offre}' },
      offre:'' }, this.cfg().crm || {});
  },
  crmEnregistrerReglages(moi, x){
    this.exigerLecture(moi, 'clients');   // lot 2 : listes avec dépenses et points = fiches clients complètes
    const r = this.crmReglages(), m = {};
    for(const k of Object.keys(r.modeles)) m[k] = txt((x.modeles || {})[k] != null ? x.modeles[k] : r.modeles[k], 500);
    this.majCfg(c=>{ c.crm = { perduJours:Math.max(7, entier(x.perduJours) || r.perduJours), nouveauJours:Math.max(1, entier(x.nouveauJours) || r.nouveauJours),
      pauseJours:Math.max(0, entier(x.pauseJours != null ? x.pauseJours : r.pauseJours)), modeles:m, offre:txt(x.offre != null ? x.offre : r.offre, 200) }; }, moi);
    return this.crmReglages();
  },
  crmListes(moi, x){
    this.exigerLecture(moi, 'clients');   // lot 2 : listes avec dépenses et points = fiches clients complètes
    const r = this.crmReglages(), now = Date.now(), J = 86400000, jours = (iso)=>iso ? Math.floor((now - Date.parse(iso)) / J) : 9999;
    const d = new Date(), mmjj = (t)=>String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
    const prochains = []; for(let i = 0; i < 8; i++) prochains.push(mmjj(new Date(d.getTime() + i * J)));
    const tous = this.s.liste('clients').filter(c=>c.tel && /^(0|\+?213)?[5-7]\d{8}$/.test(c.tel) && !c.stopPub);
    const pause = (c)=>c.crmLe && jours(c.crmLe) < r.pauseJours;
    const court = (c)=>({ tel:c.tel, nom:c.nom || '', nb:c.nb || 0, total:c.totalDepense || 0, points:c.points || 0, derniere:c.derniereLe || '', jours:jours(c.derniereLe), naissance:c.naissance || '', crmLe:c.crmLe || '', crmQuoi:c.crmQuoi || '', pause:pause(c) });
    const L = {
      anniv:tous.filter(c=>c.naissance && prochains.includes(c.naissance)).map(court).sort((a, b)=>prochains.indexOf(a.naissance) - prochains.indexOf(b.naissance)),
      perdu:tous.filter(c=>(c.nb || 0) >= 2 && jours(c.derniereLe) >= r.perduJours).map(court).sort((a, b)=>b.total - a.total),
      nouveau:tous.filter(c=>(c.nb || 0) === 1 && jours(c.derniereLe) >= r.nouveauJours && jours(c.derniereLe) < r.perduJours * 2).map(court).sort((a, b)=>a.jours - b.jours),
      fidele:tous.filter(c=>(c.nb || 0) >= 5).map(court).sort((a, b)=>b.nb - a.nb).slice(0, 100),
      tous:tous.map(court).sort((a, b)=>a.jours - b.jours)
    };
    return { reglages:r, listes:L, sansWhatsapp:this.s.liste('clients').filter(c=>c.stopPub).length };
  },
  /* noté quand le message est ouvert dans WhatsApp : évite d'écrire deux fois au même client (pause) */
  crmEnvoye(moi, x){
    this.exigerLecture(moi, 'clients');   // lot 2 : listes avec dépenses et points = fiches clients complètes
    const tel = telPropre(x.tel), c = this.s.get('clients', tel) || err('Client inconnu');
    this.s.set('clients', tel, Object.assign({}, c, { crmLe:nowISO(), crmQuoi:txt(x.quoi, 20), crmPar:moi.nom }));
    return { ok:true };
  },
  crmStop(moi, x){
    this.exigerLecture(moi, 'clients');   // lot 2 : listes avec dépenses et points = fiches clients complètes
    const tel = telPropre(x.tel), c = this.s.get('clients', tel) || err('Client inconnu');
    this.s.set('clients', tel, Object.assign({}, c, { stopPub:!!x.stop }));
    return { ok:true };
  },

  /* ---------------- Avis du client (44) ---------------- */
  donnerAvis(cmdId, x){
    const c = this.cmd(cmdId);
    const note = Math.min(5, Math.max(1, entier(x.note)));
    c.avis = { note, mot:txt(x.mot, 300), le:nowISO() };
    this.sauver(c);
    this.diffuser('avis', (m)=>this.voit(m, 'avis') ? { id:c.id, num:c.num, table:c.table, note, mot:c.avis.mot } : null);
    return { ok:true };
  }
};
