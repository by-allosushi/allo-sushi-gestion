'use strict';
/* Lot 3 : clôtures fiables et deux tiroirs (E3-A).
   - Identité des caisses : chaque appareil est déclaré par le gérant « Caisse 1 », « Caisse 2 » ou aucune ; chaque paiement, sortie,
     ouverture sans vente, remboursement d'ardoise et vente de bon note la caisse ; le tiroir qui s'ouvre est celui de la caisse qui encaisse.
     Tant qu'aucun appareil n'est déclaré, il n'y a qu'un tiroir (Caisse 1), comme avant.
   - Espèces attendues calculées par tiroir (dictionnaire I-22) ; pourboire compté seulement s'il est donné en espèces.
   - Comptage à l'aveugle obligatoire, tiroir par tiroir (I-23) : dès le seuil d'écart (1 DA au départ, réglable), justification
     obligatoire et alerte au gérant. Un comptage enregistré ne se refait pas.
   - Journée clôturée verrouillée ; les tables encore ouvertes passent sur la journée suivante, marquées « reportée ». */
const { err, nowISO, entier, txt, money, idTemps } = require('./outils');
const { BILLETS, CAISSES } = require('./constantes');

const totalBillets = (b)=>BILLETS.reduce((s, v)=>s + v * Math.max(0, entier((b || {})[v])), 0);
const billetsPropres = (b)=>{ const o = {}; for(const v of BILLETS) o[v] = Math.max(0, entier((b || {})[v])); return o; };

module.exports = {
  /* ---------- appareils et caisses ---------- */
  appareils(){ return this.s.liste('appareils'); },
  caissesDeclarees(){ return [...new Set(this.appareils().map(a=>a.caisse).filter(k=>CAISSES[k]))].sort(); },
  /* caisse de l'appareil d'où vient la demande (le jeton de connexion garde l'identifiant de l'appareil) */
  caisseDuJeton(jeton){
    const j = jeton && this.s.get('jetons', jeton); if(!j || !j.appareilId) return '';
    const a = this.s.get('appareils', j.appareilId);
    return a && CAISSES[a.caisse] ? a.caisse : '';
  },
  appareilDuJeton(jeton){ const j = jeton && this.s.get('jetons', jeton); return j ? j.appareilId || '' : ''; },
  /* caisse utilisée pour un mouvement d'argent : celle de l'appareil ; sans aucun appareil déclaré, un seul tiroir (Caisse 1) */
  caisseDe(moi){
    if(moi && CAISSES[moi.caisse]) return moi.caisse;
    return this.caissesDeclarees().length ? '' : 'C1';
  },
  exigerCaisse(moi){
    const k = this.caisseDe(moi);
    if(!k) err('Cet appareil n\'est pas une caisse : le gérant doit le déclarer « Caisse 1 » ou « Caisse 2 » (Accueil › Cet appareil). Les espèces vont toujours dans le tiroir de la caisse qui encaisse.');
    return k;
  },
  /* Déclarer l'appareil comme Caisse 1, Caisse 2 ou aucune (gérant, droit « Réglages ») ; une caisse n'a qu'un appareil */
  declarerCaisse(moi, x){
    this.exiger(moi, 'reglages');
    const id = txt(x.appareilId, 60); if(!id) err('Appareil inconnu : reconnectez-vous sur cet appareil');
    const caisse = CAISSES[x.caisse] ? x.caisse : '';
    const avant = this.s.get('appareils', id) || { id, caisse:'' };
    if(caisse){
      if(this.compteDuJour(this.jourCourant(), caisse) && avant.caisse !== caisse) err('Le tiroir de la ' + CAISSES[caisse] + ' est déjà compté aujourd\'hui : changez l\'appareil après la clôture');
      for(const a of this.appareils()) if(a.id !== id && a.caisse === caisse){
        this.s.set('appareils', a.id, Object.assign({}, a, { caisse:'', le:nowISO(), par:moi.nom }));
        this.action(moi, CAISSES[caisse] + ' retirée de l\'appareil « ' + (a.nom || a.id) + ' »', { type:'caisse', avant:caisse, apres:'' });
      }
    }
    const v = Object.assign({}, avant, { id, nom:txt(x.nom, 60) || avant.nom || '', caisse, le:nowISO(), par:moi.nom });
    this.s.set('appareils', id, v);
    if((avant.caisse || '') !== caisse) this.action(moi, 'Appareil « ' + (v.nom || id) + ' » : ' + (CAISSES[avant.caisse] || 'aucune caisse') + ' → ' + (CAISSES[caisse] || 'aucune caisse'), { type:'caisse', avant:avant.caisse || '', apres:caisse });
    return { appareilId:id, caisse, nom:v.nom, appareils:this.appareils() };
  },

  /* ---------- alertes au gérant ---------- */
  /* gardées dans la caisse, envoyées en direct aux appareils du gérant et copiées dans Firebase (pos_meta/alertes) ;
     l'envoi sur le téléphone (notification, WhatsApp) viendra avec le lot 20 */
  alerter(type, texte, extra){
    const a = Object.assign({ id:idTemps('al'), le:nowISO(), jour:this.jourCourant(), type, texte:txt(texte, 300), vu:false }, extra || {});
    this.s.set('alertes', a.id, a);
    this.action(null, 'ALERTE au gérant : ' + a.texte, { type:'alerte', alerte:a.id });
    this.diffuser('alerteGerant', (m)=>m.role === 'admin' || (a.pour === 'responsable' && m.role === 'responsable') ? a : null);   // lot 5 : certaines alertes vont aussi aux responsables
    this.versSync('pos_meta', 'alertes', { liste:this.s.liste('alertes').sort((x, y)=>y.le.localeCompare(x.le)).slice(0, 50), maj:nowISO() });
    return a;
  },
  alertesPour(moi){
    if(!moi || !['admin', 'responsable'].includes(moi.role)) return [];
    return this.s.liste('alertes').filter(a=>!a.vu && (moi.role === 'admin' || a.pour === 'responsable')).sort((x, y)=>y.le.localeCompare(x.le)).slice(0, 50);
  },
  alerteVue(moi, x){
    const a = this.s.get('alertes', txt(x.id, 40)) || err('Alerte introuvable');
    if(!(moi && moi.role === 'responsable' && a.pour === 'responsable')) this.exigerGerant(moi, 'alertes');
    this.s.set('alertes', a.id, Object.assign({}, a, { vu:true, vuLe:nowISO() }));
    return { ok:true };
  },

  /* ---------- verrou des journées clôturées ---------- */
  verrouille(jour){ const j = jour && this.s.get('jours', jour); return !!(j && j.clotureLe); },
  exigerModifiable(c, p){
    const jp = p && (p.jour || c.jour);
    for(const j of [c.jour, jp]) if(j && this.verrouille(j))
      err('La journée du ' + j + ' est clôturée : ses commandes et ses paiements ne se modifient plus. Une correction se fait par une opération inverse sur le service en cours (motif et accord).');
  },
  /* tables encore ouvertes : rattachées à la journée en cours, marquées « reportée », jamais comptées comme vente avant d'être payées */
  reporterOuvertes(moi, jour){
    const vers = this.jourCourant();
    const out = [];
    if(vers === jour) return out;
    for(const c of this.s.liste('cmd').filter(c=>c.jour === jour && (c.statut === 'ouverte' || c.statut === 'a_valider') && !c.formation)){
      const avant = c.num;
      c.reportee = { de:jour, num:avant, le:nowISO(), par:moi ? moi.nom : 'Caisse' };
      c.jour = vers; c.num = this.prochainNum(vers);   // numéro du nouveau jour : jamais deux commandes avec le même numéro
      this.trace(c, moi || { nom:'Caisse' }, 'Reportée : journée du ' + jour + ' clôturée (n°' + avant + ' → n°' + c.num + ')');
      this.sauver(c);
      out.push({ id:c.id, num:c.num, numAvant:avant, table:c.table, type:c.type, vers });
    }
    if(out.length) this.action(moi, out.length + ' commande(s) ouverte(s) reportée(s) du ' + jour + ' au ' + vers + ' : ' + out.map(o=>(o.table ? 'table ' + o.table : 'n°' + o.numAvant)).join(', '), { type:'report' });
    return out;
  },
  /* au démarrage : une commande ouverte restée sur une journée déjà clôturée (avant le lot 3) passe sur la journée en cours */
  migrerReportsLot3(){
    const jours = new Set(this.s.liste('cmd').filter(c=>(c.statut === 'ouverte' || c.statut === 'a_valider') && this.verrouille(c.jour)).map(c=>c.jour));
    for(const j of jours) this.reporterOuvertes(null, j);
  },

  /* ---------- tiroirs : espèces attendues (I-22) et comptages (I-23) ---------- */
  ouverturesDuJour(jour){
    const j = this.s.get('jours', jour) || {};
    if(j.ouvertures) return j.ouvertures;
    return j.ouverture ? { C1:j.ouverture } : {};   // avant le lot 3 : un seul tiroir
  },
  comptesDuJour(jour){
    const j = this.s.get('jours', jour) || {};
    if(j.comptes) return j.comptes;
    return j.compte ? { C1:Object.assign({ caisse:'C1' }, j.compte) } : {};
  },
  compteDuJour(jour, k){ return this.comptesDuJour(jour)[k] || null; },
  /* mouvements d'espèces de chaque tiroir pour une journée : par la date et la caisse de chaque mouvement (avant le lot 3 : Caisse 1) */
  tiroirs(jour){
    const T = {};
    const t = (k)=>T[k] || (T[k] = { nom:CAISSES[k] || k, fond:0, especes:0, reglements:0, bons:0, pourboires:0, sorties:0, nbSorties:0, tiroirs:0, entrees:0 });
    for(const [k, o] of Object.entries(this.ouverturesDuJour(jour))) t(k).fond = entier(o.fond);
    for(const c of this.s.liste('cmd')){
      if(c.formation) continue;
      for(const p of c.paiements || []){
        if((p.jour || c.jour) !== jour) continue;
        const k = p.caisse || 'C1';
        if(p.mode === 'especes'){ t(k).especes += p.montant; t(k).pourboires += entier(p.pourboire); }
        else if(p.caisse) t(k);   // la caisse a servi (carte, BaridiMob…) même sans espèces
      }
    }
    for(const r of this.s.liste('reglements')) if(r.jour === jour && r.mode === 'especes') t(r.caisse || 'C1').reglements += r.montant;
    for(const v of this.s.liste('ventesBons')) if(v.jour === jour && v.mode === 'especes') t(v.caisse || 'C1').bons += v.montant;
    for(const s of this.s.liste('sorties')) if(s.jour === jour){ t(s.caisse || 'C1').sorties += s.montant; t(s.caisse || 'C1').nbSorties++; }
    for(const a of this.s.liste('actions')) if(a.jour === jour && a.type === 'tiroir' && !a.formation) t(a.caisse || 'C1').tiroirs++;
    // lot 8 : argent remis dans un tiroir par le registre (apport du gérant, monnaie d'une avance confiée, correction)
    for(const m of this.s.liste('argent')) if(m.jour === jour && !m.formation && CAISSES[m.vers]) t(m.vers).entrees += m.montant;
    const comptes = this.comptesDuJour(jour);
    // tiroirs à compter : ceux qui ont servi, ceux des caisses déclarées, et au moins la Caisse 1
    for(const k of this.caissesDeclarees().concat(Object.keys(comptes))) t(k);
    if(!Object.keys(T).length) t('C1');
    for(const [k, x] of Object.entries(T)){
      x.attendu = x.fond + x.especes + x.reglements + x.bons + x.pourboires + x.entrees - x.sorties;
      x.compte = comptes[k] ? Object.assign({}, comptes[k]) : null;
    }
    return Object.fromEntries(Object.entries(T).sort(([a], [b])=>a.localeCompare(b)));   // Caisse 1 puis Caisse 2
  },

  /* Comptage à l'aveugle d'un tiroir : le caissier saisit ses billets sans voir l'attendu ni l'écart.
     1er envoi : les billets. S'il y a un écart (dès le seuil réglé), le serveur garde le comptage et demande seulement une justification
     (sans dire le montant de l'écart) ; 2e envoi : la justification. Le comptage enregistré ne se refait pas. */
  compterTiroir(moi, x){
    this.exiger(moi, 'rapport');
    x = x || {};
    const jour = x.jour || this.jourCourant();
    if(this.verrouille(jour)) err('Journée déjà clôturée');
    if(jour > this.jourCourant()) err('Journée inconnue');
    const k = CAISSES[x.caisse] ? x.caisse : this.exigerCaisse(moi);
    const j = this.s.get('jours', jour) || { jour };
    const comptes = Object.assign({}, this.comptesDuJour(jour));
    let c = comptes[k];
    const justification = txt(x.justification || x.commentaire, 300);
    if(c && !c.enAttente) err('Le tiroir de la ' + CAISSES[k] + ' est déjà compté (' + money(c.total) + ' par ' + c.par + ')');
    if(!c){
      if(!x.vide && !(x.billets && Object.values(x.billets).some(v=>entier(v) > 0))) err('Comptez les billets du tiroir (pour un tiroir vide, cochez « tiroir vide »)');
      const billets = billetsPropres(x.billets);
      const total = totalBillets(billets);
      const T = this.tiroirs(jour)[k] || { attendu:0 };
      c = { caisse:k, billets, total, attendu:T.attendu, ecart:total - T.attendu, le:nowISO(), par:moi.nom, parId:moi.id, garde:Math.max(0, entier(x.garde)) };
      const seuil = this.cfg().seuilEcart != null ? this.cfg().seuilEcart : 1;
      c.aJustifier = Math.abs(c.ecart) >= Math.max(1, seuil);
      c.enAttente = c.aJustifier;
      if(!c.aJustifier && justification) c.commentaire = justification;
      comptes[k] = c;
      this.s.set('jours', jour, Object.assign({}, j, { jour, comptes }));
      this.action(moi, 'Comptage à l\'aveugle du tiroir ' + CAISSES[k] + ' : ' + money(total) + ' compté' + (c.aJustifier ? ' — écart à justifier' : ''), { type:'comptage', caisse:k, montant:total });
    }
    else if(x.billets && totalBillets(x.billets) !== c.total) err('Le comptage du tiroir de la ' + CAISSES[k] + ' est déjà enregistré : on ne recompte pas, il faut seulement la justification de l\'écart');
    if(c.enAttente && justification){
      c = Object.assign({}, c, { enAttente:false, justification, justifieLe:nowISO(), justifiePar:moi.nom });
      comptes[k] = c;
      this.s.set('jours', jour, Object.assign({}, this.s.get('jours', jour), { comptes }));
      this.action(moi, 'Écart du tiroir ' + CAISSES[k] + ' justifié : ' + justification, { type:'comptage', caisse:k });
      this.alerter('ecart', 'Écart de caisse ' + CAISSES[k] + ' le ' + jour.split('-').reverse().join('/') + ' : ' + (c.ecart > 0 ? '+' : '') + money(c.ecart) + ' (compté ' + money(c.total) + ', attendu ' + money(c.attendu) + ') par ' + c.par + ' — « ' + justification + ' »',
        { caisse:k, ecart:c.ecart, compte:c.total, attendu:c.attendu, par:c.par, justification });
    }
    this.diffuser('service', this.etatService());
    // réponse à l'aveugle : jamais l'attendu ni l'écart, seulement s'il faut une justification
    return { caisse:k, nom:CAISSES[k], total:c.total, justifier:!!c.enAttente, fait:!c.enAttente };
  },

  /* un tiroir compté est fermé pour la journée : plus aucun mouvement d'espèces dedans */
  exigerTiroirNonCompte(k){
    if(k && this.compteDuJour(this.jourCourant(), k)) err('Le tiroir de la ' + CAISSES[k] + ' est déjà compté pour la clôture : plus d\'espèces dedans aujourd\'hui (encaissez sur l\'autre caisse ou par un autre moyen)');
  },

  /* tiroirs pas encore comptés (ou dont l'écart attend sa justification) : la journée ne peut pas être clôturée */
  tiroirsACompter(jour){
    return Object.entries(this.tiroirs(jour)).filter(([, t])=>!t.compte || t.compte.enAttente).map(([k])=>k);
  }
};
module.exports.totalBillets = totalBillets;
