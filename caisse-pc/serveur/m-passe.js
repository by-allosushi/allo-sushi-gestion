'use strict';
/* Lot 5 (E4-B) : annulations en cuisine et sortie au passe.
   1. Annulation ou modification après envoi : bandeau rouge sur le poste jusqu'au « vu » du cuisinier ; alerte sur l'écran du passeur.
      Les alertes sont gardées à part (collection « alertesCuisine ») : elles arrivent aux écrans même quand la commande entière est annulée.
   2. Plat annulé en préparation ou prêt : liste « prêt tout de suite » sur les caisses et les tablettes (collection « pretsDeSuite ») ;
      vente avec remise validée par un responsable ; repas du personnel dans la limite (quota du personnel) ;
      perte « commande annulée » seulement s'il reste invendu à la clôture.
   3. Sortie au passe : le passeur coche chaque plat à son arrivée au passe (ou le bon entier) ; « Servi / Remis » refusé tant que
      tout n'est pas coché ; l'appel du serveur part quand le passeur a tout coché (décision E4 §13.2).
   3 bis. « Prêt » oublié : le coche du passeur ferme le bon du cuisinier ; l'heure du coche devient l'heure de fin de préparation (I-30),
      marquée « prêt posé par le passeur » ; l'oubli est compté pour le cuisinier ; au-delà du nombre réglé dans la journée, alerte au responsable.
      Aucun blocage du cuisinier. Une sortie ne remplit jamais l'heure « prêt ».
   4. Droit « Passeur » séparé du droit « Cuisine » ; remplaçant (chef, responsable, employé présent) identifié par son PIN ;
      son nom sur chaque coche et chaque sortie. */
const { err, nowISO, entier, txt, idTemps, money, rid } = require('./outils');

const ROLES_REMPLACANTS = ['admin', 'responsable', 'cuisine'];

module.exports = {
  /* ---------------- 4. Passeur et remplaçant ---------------- */
  /* Celui qui coche ou qui sort : le titulaire du droit « Passeur », sinon un remplaçant qui tape son PIN (accord = { staff, pin }). */
  passeurDe(moi, accord){
    if(accord && accord.staff){
      const st = this.verifierPin(accord.staff, accord.pin);
      if(!this.peutRemplacerPasseur(st)) err(st.nom + ' ne peut pas remplacer le passeur (ni passeur, ni chef, ni responsable, ni présent aujourd\'hui)', 403);
      return st;
    }
    if(this.droitsDe(moi).passeur) return moi;
    err('ACCORD:passeur', 403);
  },
  /* remplaçant : droit « Passeur », chef (cuisinier), responsable, gérant, ou employé présent aujourd'hui (connecté à la caisse ce jour).
     La pointeuse sera reliée à la caisse au lot 22 : « présent » voudra alors dire « pointé ». */
  peutRemplacerPasseur(st){
    if(!st || st.actif === false) return false;
    if(this.droitsDe(st).passeur || ROLES_REMPLACANTS.includes(st.role)) return true;
    return !!(st.vuLe && this.jourCourant(st.vuLe) === this.jourCourant());
  },

  /* ---------------- 1. Bandeau rouge et alerte au passeur ---------------- */
  /* postes encore concernés par une ligne envoyée (plats pas encore sortis) */
  postesDe(lignes){ const p = new Set(); for(const l of lignes) for(const x of l.parts || []) if(x.poste && x.statut !== 'servi') p.add(x.poste); return [...p]; },
  signalerCuisine(c, moi, quoi, texte, postes){
    postes = (postes || []).filter(Boolean);
    if(!postes.length || c.formation) return null;
    const a = { id:idTemps('ac'), jour:c.jour || this.jourCourant(), cmd:c.id, num:c.num, table:c.table || '', canal:c.type, quoi, texte:txt(texte, 200),
      postes, le:nowISO(), par:moi ? moi.nom : 'Caisse', vus:{} };
    this.s.set('alertesCuisine', a.id, a);
    this.diffuserAlertesCuisine();
    return a;
  },
  /* alertes du jour pas encore vues par tous les postes concernés */
  alertesCuisine(){
    const j = this.jourCourant();
    return this.s.liste('alertesCuisine').filter(a=>a.jour === j && a.postes.some(p=>!a.vus[p])).sort((x, y)=>x.le.localeCompare(y.le));
  },
  alertesCuisinePour(moi){ const d = this.droitsDe(moi); return d.cuisine || d.passeur ? this.alertesCuisine() : []; },
  diffuserAlertesCuisine(){ const l = this.alertesCuisine(); this.diffuser('alertesCuisine', (m)=>{ const d = this.droitsDe(m); return d.cuisine || d.passeur ? l : null; }); },
  /* « vu » du cuisinier : le bandeau disparaît de son poste */
  alerteCuisineVue(moi, x){
    this.exiger(moi, 'cuisine');
    const a = this.s.get('alertesCuisine', txt(x.id, 40)) || err('Alerte introuvable');
    const poste = txt(x.poste, 20);
    if(!a.postes.includes(poste)) err('Cette alerte ne concerne pas ce poste');
    if(!a.vus[poste]){
      this.s.set('alertesCuisine', a.id, Object.assign({}, a, { vus:Object.assign({}, a.vus, { [poste]:{ le:nowISO(), par:moi.nom } }) }));
      const c = this.s.get('cmd', a.cmd);
      if(c){ this.trace(c, moi, 'Vu en cuisine (' + poste + ') : ' + a.texte); this.sauver(c); }
    }
    this.diffuserAlertesCuisine();
    return this.alertesCuisine();
  },

  /* ---------------- 2. Prêt tout de suite ---------------- */
  /* plat annulé alors qu'il était en préparation ou prêt (pas encore sorti) : proposé à la vente au lieu d'être compté en perte */
  ajouterPretDeSuite(c, l, moi, motif){
    if(c.formation) return null;
    const v = { id:idTemps('pd'), jour:c.jour || this.jourCourant(), art:l.art, nom:l.nom, nom_ar:l.nom_ar || '', cat:l.cat, prix:l.prix, qte:l.qte,
      parts:l.parts.map(p=>({ n:p.n, poste:p.poste, pret:p.statut === 'pret' })), de:{ cmd:c.id, num:c.num, ligne:l.id, table:c.table || '' },
      annuleLe:nowISO(), annulePar:moi ? moi.nom : '', motif:txt(motif, 120), statut:'dispo' };
    this.s.set('pretsDeSuite', v.id, v);
    return v;
  },
  pretsDeSuite(){ const j = this.jourCourant(); return this.s.liste('pretsDeSuite').filter(p=>p.jour === j && p.statut === 'dispo').sort((a, b)=>a.annuleLe.localeCompare(b.annuleLe)); },
  pretsDeSuitePour(moi){ const d = this.droitsDe(moi); return d.commande || d.encaisser ? this.pretsDeSuite() : []; },
  diffuserPretsDeSuite(){ const l = this.pretsDeSuite(); this.diffuser('pretsDeSuite', (m)=>{ const d = this.droitsDe(m); return d.commande || d.encaisser ? l : null; }); },
  pretDispo(id){
    const p = this.s.get('pretsDeSuite', txt(id, 40)) || err('Plat introuvable');
    if(p.statut !== 'dispo') err('Ce plat n\'est plus disponible (' + ({ vendu:'déjà vendu', personnel:'déjà donné en repas du personnel', perte:'compté en perte à la clôture' }[p.statut] || p.statut) + ')');
    return p;
  },
  /* Vente : le plat est ajouté à une commande ouverte, déjà prêt ; il passe ensuite par le passe (coche, sortie).
     Une remise sur ce plat doit être validée par un responsable (ou le gérant). */
  vendrePretDeSuite(moi, x){
    this.exiger(moi, 'commande');
    const p = this.pretDispo(x.pid);
    const c = this.cmd(x.id); this.ouverte(c);
    if(c.id === p.de.cmd) err('C\'est la commande d\'où vient le plat annulé : choisissez une autre commande');
    const pct = Math.max(0, Math.min(100, entier(x.remise)));
    let resp = null, motif = '';
    if(pct > 0){
      motif = txt(x.motif, 120) || 'Prêt tout de suite (plat annulé)';
      if(['responsable', 'admin'].includes(moi.role)) resp = moi;
      else {
        if(!x.accord || !x.accord.staff) err('ACCORD:responsable', 403);
        resp = this.verifierPin(x.accord.staff, x.accord.pin);
        if(!['responsable', 'admin'].includes(resp.role)) err('La remise sur un plat « prêt tout de suite » doit être validée par un responsable', 403);
      }
    }
    const prixUnit = Math.round(p.prix * (100 - pct) / 100);
    const le = nowISO();
    c.envois = (c.envois || 0) + 1;
    const l = { id:'l' + rid(4), art:p.art, nom:p.nom, nom_ar:p.nom_ar, cat:p.cat, prix:prixUnit, prixCarte:p.prix, promo:null, qte:p.qte, opts:[],
      parts:p.parts.map(x=>({ n:x.n, poste:x.poste, statut:'pret', pretLe:le, pretPar:'Prêt tout de suite', pretDeSuite:true })),
      choixTxt:[], note:'Prêt tout de suite', tenir:false, statut:'envoye', envoi:c.envois, envoyeLe:le, envoyePar:moi.nom, ajoutePar:moi.nom, ajouteLe:le,
      allergenes:(this.s.get('arts', p.art) || {}).allergenes || [], prep:0, pretDeSuite:p.id,
      remisePDS:pct ? { pct, valeur:(p.prix - prixUnit) * p.qte, motif, par:moi.nom, accord:resp ? resp.nom : '' } : null };
    c.lignes.push(l);
    c.sortie = null;
    this.trace(c, moi, 'Prêt tout de suite : ' + p.qte + ' x ' + p.nom + (pct ? ' (remise ' + pct + ' %, accord ' + resp.nom + ')' : ''));
    this.s.set('pretsDeSuite', p.id, Object.assign({}, p, { statut:'vendu', vendu:{ cmd:c.id, num:c.num, prix:prixUnit, remise:pct, par:moi.nom, accord:resp ? resp.nom : '', le } }));
    this.action(moi, 'Prêt tout de suite vendu : ' + p.qte + ' x ' + p.nom + ' → n°' + c.num + (pct ? ' — remise ' + pct + ' % (' + money((p.prix - prixUnit) * p.qte) + ')' : ''), { accord:resp ? resp.nom : '', montant:prixUnit * p.qte, cmd:c.id });
    this.sauver(c);
    this.diffuserPretsDeSuite();
    if(this.verifierPret) this.verifierPret(c);
    return c;
  },
  /* Repas du personnel : dans la limite du quota par employé et par jour (réglage « quotaPersonnel ») ; au-delà, accord du gérant */
  repasPretDeSuite(moi, x){
    this.exiger(moi, 'commande');
    const p = this.pretDispo(x.pid);
    const st = this.s.get('staff', txt(x.staff, 40));
    if(!st || st.actif === false) err('Choisissez l\'employé');
    const quota = entier(this.cfg().quotaPersonnel);
    const deja = this.repasDuJour(st);
    let g = null;
    if(deja + 1 > quota){
      if(moi.role !== 'admin'){
        if(!x.accord || !x.accord.staff) err('ACCORD:gerant', 403);
        g = this.verifierPin(x.accord.staff, x.accord.pin);
        if(g.role !== 'admin') err(st.nom + ' a déjà ' + deja + ' repas aujourd\'hui (limite ' + quota + ') : seul le gérant peut en accorder un de plus', 403);
      } else g = moi;
      this.action(moi, 'Repas du personnel au-delà de la limite pour ' + st.nom + ' (' + (deja + 1) + ' / ' + quota + ')', { accord:g.nom, type:'personnel' });
    }
    this.s.set('pretsDeSuite', p.id, Object.assign({}, p, { statut:'personnel', personnel:{ staff:st.id, nom:st.nom, par:moi.nom, accord:g ? g.nom : '', le:nowISO() } }));
    this.action(moi, 'Prêt tout de suite donné en repas du personnel : ' + p.qte + ' x ' + p.nom + ' à ' + st.nom, { montant:p.prix * p.qte, accord:g ? g.nom : '' });
    this.diffuserPretsDeSuite();
    return this.pretsDeSuite();
  },
  /* repas du personnel déjà pris dans le service par cet employé (prêts tout de suite + commandes « repas personnel »).
     Lot 6 : rattachés à l'employé par son identifiant ; le nom ne sert plus que pour les anciennes commandes.
     Le service = la journée de caisse tant que midi et soir ne sont pas séparés (lots 12 et 20). */
  repasDuJour(st, sauf){
    const j = this.jourCourant(), nom = st.nom.trim().toLowerCase();
    const pds = this.s.liste('pretsDeSuite').filter(p=>p.jour === j && p.statut === 'personnel' && p.personnel.staff === st.id).length;
    const cmds = this.s.liste('cmd').filter(c=>c.id !== sauf && c.jour === j && c.nature === 'personnel' && c.statut !== 'annulee' && !c.formation &&
      (c.naturePourId ? c.naturePourId === st.id : (c.naturePour || '').trim().toLowerCase() === nom)).length;
    return pds + cmds;
  },
  /* lot 6 (E2-A 3) : commande entière en « repas du personnel » — employé choisi dans la liste ; au-delà de la limite par employé
     et par service (réglage « quotaPersonnel »), refusé sauf accord du gérant (son code), noté au journal */
  repasCommande(moi, c, x){
    const st = this.s.get('staff', txt(x.pour, 40));
    if(!st || st.actif === false) err('Repas du personnel : choisissez l\'employé dans la liste');
    const quota = entier(this.cfg().quotaPersonnel);
    const deja = this.repasDuJour(st, c.id);
    let g = null;
    if(deja + 1 > quota){
      if(moi.role !== 'admin'){
        // le code du gérant déjà tapé pour « Offrir » suffit ; sinon on le demande à part (accordGerant)
        const acc = x.accordGerant || (x.accord && x.accord.staff && (this.s.get('staff', x.accord.staff) || {}).role === 'admin' ? x.accord : null);
        if(!acc || !acc.staff) err('ACCORD:gerant', 403);
        g = this.verifierPin(acc.staff, acc.pin);
        if(g.role !== 'admin') err(st.nom + ' a déjà ' + deja + ' repas dans ce service (limite ' + quota + ') : seul le gérant peut en accorder un de plus', 403);
      } else g = moi;
      this.action(moi, 'Repas du personnel au-delà de la limite pour ' + st.nom + ' (' + (deja + 1) + ' / ' + quota + ') — commande n°' + c.num, { accord:g.nom, type:'personnel', cmd:c.id });
    }
    c.naturePour = st.nom; c.naturePourId = st.id;
    if(g) c.natureAccordGerant = g.nom;
  },
  /* À la clôture : ce qui reste invendu devient une perte « commande annulée », comptée ce jour-là */
  pertesPretsDeSuite(moi, jour){
    const out = [];
    for(const p of this.s.liste('pretsDeSuite').filter(p=>p.jour === jour && p.statut === 'dispo')){
      const v = Object.assign({}, p, { statut:'perte', perte:{ le:nowISO(), par:moi ? moi.nom : 'Clôture', motif:'Commande annulée', valeur:p.prix * p.qte } });
      this.s.set('pretsDeSuite', p.id, v);
      this.action(moi, 'Perte « commande annulée » (invendu à la clôture) : ' + p.qte + ' x ' + p.nom + ' (n°' + p.de.num + ')', { type:'perte', montant:p.prix * p.qte, cmd:p.de.cmd });
      out.push(v);
    }
    if(out.length) this.diffuserPretsDeSuite();
    return out;
  },

  /* ---------------- 3. Coche au passe ---------------- */
  /* x : { id, lid?, pi?, envoi?, poste?, annuler?, accord? } — sans lid ni pi : tout le bon (ou toute la commande) */
  cocher(moi, x){
    const qui = this.passeurDe(moi, x.accord);
    const c = this.cmd(x.id); this.exigerModifiable(c);
    const le = nowISO();
    let n = 0; const oublis = [];
    for(const l of c.lignes){
      if(l.statut !== 'envoye') continue;
      if(x.envoi && l.envoi !== entier(x.envoi)) continue;
      if(x.lid && l.id !== x.lid) continue;
      l.parts.forEach((p, i)=>{
        if(x.pi != null && entier(x.pi) !== i) return;
        if(x.poste && p.poste !== x.poste) return;
        if(p.statut === 'servi') return;
        if(x.annuler){
          if(!p.coche) return;
          p.coche = null; n++;
          if(p.pretPasseur){ p.statut = 'attente'; p.pretLe = null; p.pretPar = null; p.pretPasseur = false; p.oubliDe = null; }   // le coche était une erreur : le plat retourne au cuisinier
          return;
        }
        if(p.coche) return;
        if(p.statut !== 'pret'){
          // 3 bis : le cuisinier a oublié « prêt » — son bon se ferme, l'heure du coche devient l'heure de fin de préparation
          p.statut = 'pret'; p.pretLe = le; p.pretPar = qui.nom; p.pretPasseur = true; p.oubliDe = p.cuisinier || '';
          oublis.push(p);
        }
        p.coche = { le, par:qui.nom, parId:qui.id };
        n++;
      });
    }
    if(!n) return c;
    const quoi = x.lid ? (c.lignes.find(l=>l.id === x.lid) || {}).nom : 'tout';
    this.trace(c, qui, (x.annuler ? 'Coche retiré au passe : ' : 'Coché au passe : ') + quoi + (qui.id !== moi.id ? ' (remplaçant du passeur, sur l\'appareil de ' + moi.nom + ')' : '') + (oublis.length ? ' — « prêt » posé par le passeur (' + oublis.length + ')' : ''));
    this.sauver(c);
    for(const p of oublis) this.compterOubli(p);
    if(!x.annuler && this.verifierPret) this.verifierPret(c);
    this.diffuserDelais();
    return c;
  },
  /* tous les plats encore au passe (pas sortis) d'une commande sont-ils cochés ? */
  toutCoche(c){
    const parts = c.lignes.filter(l=>l.statut === 'envoye').flatMap(l=>l.parts).filter(p=>p.statut !== 'servi');
    return parts.length > 0 && parts.every(p=>p.coche);
  },
  /* oublis de « prêt » d'un cuisinier dans la journée ; au-delà du nombre réglé : alerte au responsable (une fois par jour et par cuisinier) */
  oublisDuJour(cuisinierId){
    const j = this.jourCourant(); let n = 0;
    for(const c of this.s.liste('cmd')) if(c.jour === j && !c.formation) for(const l of c.lignes) for(const p of l.parts || []) if(p.pretPasseur && (p.oubliDe || '') === (cuisinierId || '')) n++;
    return n;
  },
  compterOubli(p){
    const id = p.oubliDe || '';
    const n = this.oublisDuJour(id);
    const seuil = this.reglagesDelais().oublisAlerte;
    const cle = 'oublis_' + this.jourCourant() + '_' + (id || 'aucun');
    if(n > seuil && !this.s.get('meta', cle)){
      const st = id && this.s.get('staff', id);
      this.s.set('meta', cle, { le:nowISO(), n });
      this.alerter('oublisPret', (st ? st.nom : 'Cuisinier non identifié') + ' a oublié « prêt » ' + n + ' fois aujourd\'hui (le passeur a fermé ses bons ; limite réglée : ' + seuil + ')', { pour:'responsable', cuisinier:id });
    }
    return n;
  }
};
module.exports.ROLES_REMPLACANTS = ROLES_REMPLACANTS;
