'use strict';
/* Lot 8 (E6-A) : un seul registre de l'argent, tenu par le serveur de la caisse.
   - Comptes d'argent : Caisse 1, Caisse 2 (tiroirs), fonds du responsable, avances confiées, argent en transit, compte bancaire, compte CCP,
     compte du gérant. Chaque mouvement va « de → vers », daté, avec auteur, motif, accord et photo si besoin (collection « argent »).
   - Les soldes sont calculés par le serveur ; aucune ligne n'est jamais effacée ni modifiée ; une erreur se corrige par une opération
     inverse, avec motif et accord du gérant (G1.3). Firebase ne reçoit qu'une copie, en lecture seule (pos_tresorerie).
   - Remise d'argent : celui qui donne saisit le montant et le destinataire ; l'argent est « en transit » ; seul le destinataire confirme,
     avec son PIN, en comptant à l'aveugle ; un écart demande une justification et part en alerte au gérant. L'épouse du gérant confirme
     avec son propre compte (rôle sans droit de caisse) : remise comptée comme remise au gérant. Enveloppe confiée au livreur : seul le
     gérant confirme à la réception.
   - Compte du gérant : retraits (argent du restaurant arrivé chez lui) et apports (argent de sa poche) ; jamais comptés comme charge
     ni comme vente ; son solde dit ce que le restaurant doit au gérant (décision E6 §14.1).
   - Origine obligatoire pour toute sortie d'argent : tiroir, fonds du responsable, avance confiée, banque, CCP, poche du gérant.
     « Poche du gérant » crée l'apport ; « tiroir » crée la sortie d'espèces du tiroir (refusée si plus grande que les espèces attendues).
   - Avance confiée à l'acheteur : fonds temporaire (remis, tickets avec photo, monnaie rendue, fermé à zéro) ; alerte au gérant
     si elle n'est pas fermée dans le délai réglé (décision E6 §14.3). */
const { err, nowISO, entier, txt, money, idTemps } = require('./outils');
const { CAISSES, COMPTES, ORIGINES, TYPES_ARGENT } = require('./constantes');

const RESPONSABLES = ['responsable', 'admin'];
const CHARGES = ['depense', 'achat', 'fournisseur', 'salaire'];   // ce qui coûte au restaurant (les retraits et apports du gérant n'en sont jamais)
const PHOTO_MAX = 400 * 1024;
const cleDe = (x)=>String((x || {}).cle || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);

module.exports = {
  /* ---------- réglages : responsable qui tient le fonds, délai des avances confiées ---------- */
  cfgTresorerie(){ return Object.assign({ responsable:'', delaiAvanceH:24 }, (this.cfg() || {}).tresorerie || {}); },
  reglerTresorerie(moi, x){
    this.exigerGerant(moi, 'réglages de la trésorerie');
    x = x || {};
    const avant = this.cfgTresorerie();
    const apres = Object.assign({}, avant);
    if(x.responsable !== undefined){
      const st = x.responsable && this.s.get('staff', String(x.responsable));
      if(x.responsable && (!st || st.actif === false || !RESPONSABLES.includes(st.role) || st.role === 'admin')) err('Le fonds de roulement est gardé par un employé au rôle « Responsable »');
      apres.responsable = st ? st.id : '';
    }
    if(x.delaiAvanceH !== undefined){ const d = entier(x.delaiAvanceH); if(d < 1 || d > 24 * 30) err('Délai entre 1 heure et 30 jours'); apres.delaiAvanceH = d; }
    this.majCfg(c=>{ c.tresorerie = apres; }, moi);   // journalisé avant / après par ecrireCfg (lot 1)
    return apres;
  },
  responsableFonds(){ const id = this.cfgTresorerie().responsable; const st = id && this.s.get('staff', id); return st && st.actif !== false ? st : null; },
  gerantStaff(){ return this.s.liste('staff').find(s=>s.role === 'admin' && s.actif !== false) || null; },
  nomCompte(k){
    if(COMPTES[k]) return COMPTES[k];
    const a = String(k).startsWith('avc-') && this.s.get('avancesConfiees', k.slice(4));
    return a ? 'Avance confiée à ' + a.nom : k;
  },

  /* ---------- le registre : une seule fonction écrit les mouvements ---------- */
  mouvementsArgent(){ return this.s.liste('argent').filter(m=>!m.formation); },
  ecrireMouvement(moi, m){
    const montant = entier(m.montant);
    if(montant <= 0) err('Montant vide');
    if(!m.de || !m.vers || m.de === m.vers) err('Mouvement d\'argent incomplet : d\'où et vers où');
    const v = Object.assign({ le:nowISO(), jour:this.jourCourant(), par:moi ? moi.nom : 'Caisse', parId:moi ? moi.id : '' }, m, { montant });
    for(const k of Object.keys(v)) if(v[k] === undefined || v[k] === '') delete v[k];
    if(!v.id) v.id = idTemps('m');
    if(moi && moi.formation) return Object.assign(v, { formation:true });   // mode formation : rien ne compte
    if(this.s.get('argent', v.id)) err('Mouvement déjà enregistré');   // jamais réécrit
    this.s.set('argent', v.id, v);
    this.action(moi || null, 'Argent : ' + money(montant) + ' — ' + this.nomCompte(v.de) + ' → ' + this.nomCompte(v.vers) + ' (' + (TYPES_ARGENT[v.type] || v.type) + ')' + (v.motif ? ' : ' + v.motif : ''),
      { type:'argent', montant, de:v.de, vers:v.vers, mouvement:v.id, accord:v.accord || '' });
    this.syncTresorerie();
    return v;
  },
  /* soldes calculés par le serveur : entrées − sorties de chaque compte, sur tous les mouvements jamais enregistrés */
  soldesArgent(){
    const S = {};
    for(const m of this.mouvementsArgent()){ S[m.de] = (S[m.de] || 0) - m.montant; S[m.vers] = (S[m.vers] || 0) + m.montant; }
    return S;
  },
  soldeCompte(k){ return this.soldesArgent()[k] || 0; },
  /* ce que le restaurant doit au gérant : apports (sortis de sa poche) − retraits (arrivés chez lui) */
  doitAuGerant(){ return -this.soldeCompte('gerant'); },

  /* ---------- espèces du tiroir : une sortie plus grande que les espèces attendues est refusée ---------- */
  exigerEspeces(caisse, montant){
    const t = this.tiroirs(this.jourCourant())[caisse] || { attendu:0 };
    if(montant > t.attendu) err('Sortie refusée : il n\'y a pas assez d\'espèces dans le tiroir de la ' + CAISSES[caisse] + ' pour sortir ' + money(montant));
  },
  /* sortie d'espèces d'un tiroir : sortie de caisse (déduite des espèces attendues) + mouvement du registre */
  sortieTiroir(moi, caisse, montant, info){
    this.exigerTiroirNonCompte(caisse);
    this.exigerEspeces(caisse, montant);
    const jour = this.jourCourant(), le = nowISO();
    const s = Object.assign({ id:idTemps('s'), jour, le, montant, par:moi.nom, caisse }, info.sortie);
    const m = this.ecrireMouvement(moi, Object.assign({ de:caisse, montant, caisse, sortie:s.id }, info.mouvement));
    if(m.formation) return { s, m };
    s.mouvement = m.id;
    this.s.set('sorties', s.id, s);
    this.imprimer('tiroir', { caisse });
    return { s, m };
  },

  /* ---------- origine de l'argent ---------- */
  /* renvoie le compte d'où part l'argent et contrôle qui peut s'en servir */
  compteOrigine(moi, x, montant){
    const o = x.origine;
    if(!ORIGINES[o]) err('Origine de l\'argent obligatoire : tiroir, fonds du responsable, avance confiée, banque, CCP ou poche du gérant');
    if(o === 'tiroir') return this.exigerCaisse(moi);
    if(o === 'fonds'){
      const r = this.responsableFonds();
      if(moi.role !== 'admin' && !(r && r.id === moi.id)) err('Seul le responsable qui garde le fonds (ou le gérant) le dépense', 403);
      return 'fonds';
    }
    if(o === 'avance'){
      const a = this.s.get('avancesConfiees', txt(x.avance, 40)) || err('Avance confiée introuvable');
      if(a.statut !== 'ouverte') err('Cette avance est déjà fermée');
      if(moi.role !== 'admin' && a.acheteurId !== moi.id) err('Seul l\'acheteur à qui l\'avance est confiée (ou le gérant) la dépense', 403);
      if(montant > this.soldeCompte(a.compte)) err('Plus que ce qui reste sur l\'avance confiée à ' + a.nom);
      return a.compte;
    }
    this.exigerGerant(moi, ORIGINES[o]);   // banque, CCP, poche du gérant : le gérant seul
    return o;
  },
  photoPropre(p){
    if(!p) return '';
    const s = String(p);
    if(!/^data:image\/(jpeg|png|webp);base64,/.test(s)) err('Photo illisible');
    if(s.length > PHOTO_MAX) err('Photo trop lourde');
    const id = idTemps('ph');
    this.s.set('photos', id, { id, data:s, le:nowISO() });
    return id;
  },

  /* ---------- sortie d'argent avec son origine (dépense, réception comptant, paiement fournisseur, avance, salaire, dépôt) ---------- */
  sortieArgent(moi, x){
    x = x || {};
    const type = x.type;
    if(!['depense', 'achat', 'fournisseur', 'avance', 'salaire', 'depot'].includes(type)) err('Choisissez ce que c\'est : dépense, achat, paiement fournisseur, avance, salaire ou dépôt');
    const cle = cleDe(x), id = cle ? 'm-' + cle : idTemps('m');
    const deja = cle && this.s.get('argent', id);
    if(deja) return Object.assign({ deja:true }, deja);
    const montant = entier(x.montant); if(montant <= 0) err('Montant vide');
    // avance sur salaire prise dans le tiroir : le chemin du lot 7 (employé de la liste, accord, notée sur sa fiche)
    if(type === 'avance' && x.origine === 'tiroir') return this.avanceCaisse(moi, x);
    const de = this.compteOrigine(moi, x, montant);
    const motif = txt(x.motif, 120);
    const m = { id, cle, type, montant, motif, origine:x.origine, vers:'exterieur', fournisseur:txt(x.fournisseur, 80), categorie:txt(x.categorie, 40) };
    if(de === 'gerant') m.apport = true;   // poche du gérant : apport, ajouté à ce que le restaurant lui doit
    let st = null, resp = null;
    if(type === 'avance' || type === 'salaire'){
      st = x.staffId && this.s.get('staff', String(x.staffId));
      if(!st || st.actif === false) err('Employé introuvable dans la liste');
      m.staffId = st.id; m.nom = st.nom;
    }
    if(type === 'depot'){
      m.vers = ['banque', 'ccp'].includes(x.vers) ? x.vers : 'banque';
      if(!['C1', 'C2', 'fonds', 'gerant'].includes(de)) err('Un dépôt part du tiroir, du fonds ou de la poche du gérant');
    }
    if(['depense', 'achat', 'fournisseur'].includes(type) && !motif && !m.fournisseur) err('Écrivez ce qui a été payé (motif ou fournisseur)');
    // accord d'un responsable ou du gérant : sortie du tiroir, ou avance sur salaire
    if(CAISSES[de] || type === 'avance'){
      const soiMeme = (p)=>st && p.id === st.id && p.role !== 'admin';
      if(RESPONSABLES.includes(moi.role) && !soiMeme(moi)) resp = moi;
      else {
        if(!x.accord || !x.accord.staff) err('ACCORD:responsable', 403);
        resp = this.verifierPin(x.accord.staff, x.accord.pin);
        if(!RESPONSABLES.includes(resp.role) || soiMeme(resp)) err('Cette sortie doit être accordée par un responsable ou le gérant', 403);
      }
      m.accord = resp.nom; m.accordId = resp.id;
    }
    const photo = this.photoPropre(x.photo); if(photo) m.photo = photo;
    let r;
    if(CAISSES[de]){
      r = this.sortieTiroir(moi, de, montant, { mouvement:m, sortie:{ type, motif:(TYPES_ARGENT[type] || type) + (m.nom ? ' — ' + m.nom : '') + (m.fournisseur ? ' — ' + m.fournisseur : '') + (motif ? ' : ' + motif : ''), accord:m.accord || '' } }).m;
    } else r = this.ecrireMouvement(moi, Object.assign({ de }, m));
    // avance prise ailleurs que dans le tiroir : notée aussi sur la fiche de l'employé (lot 7), déduite de la paie au lot 22
    if(type === 'avance' && !r.formation) this.s.set('avances', 'av-' + r.id, { id:'av-' + r.id, cle, jour:r.jour, le:r.le, staffId:st.id, nom:st.nom, empCode:(st.gest || {}).empCode || '',
      montant, origine:x.origine, motif, par:moi.nom, parId:moi.id, accord:resp.nom, accordId:resp.id, mouvement:r.id });
    return r;
  },

  /* ---------- compte du gérant : retrait (vers lui) et apport (de sa poche) ---------- */
  retraitGerant(moi, x){
    this.exigerGerant(moi, 'retrait du gérant');
    x = x || {};
    const de = ['banque', 'ccp', 'fonds'].includes(x.de) ? x.de : err('Le gérant retire de la banque, du CCP ou du fonds ; l\'argent d\'un tiroir passe par une remise');
    return this.ecrireMouvement(moi, { id:cleDe(x) ? 'm-' + cleDe(x) : undefined, type:'retraitGerant', de, vers:'gerant', montant:x.montant, motif:txt(x.motif, 120) });
  },
  apportGerant(moi, x){
    this.exigerGerant(moi, 'apport du gérant');
    x = x || {};
    const vers = ['fonds', 'banque', 'ccp', 'C1', 'C2'].includes(x.vers) ? x.vers : err('Apport vers le fonds, la banque, le CCP ou un tiroir');
    if(CAISSES[vers]) this.exigerTiroirNonCompte(vers);
    return this.ecrireMouvement(moi, { id:cleDe(x) ? 'm-' + cleDe(x) : undefined, type:'apportGerant', de:'gerant', vers, montant:x.montant, motif:txt(x.motif, 120), apport:true });
  },
  /* solde de départ d'un compte (banque, CCP, fonds) : une seule fois par compte, par le gérant */
  soldeDepart(moi, x){
    this.exigerGerant(moi, 'solde de départ');
    x = x || {};
    const k = ['fonds', 'banque', 'ccp', 'gerant'].includes(x.compte) ? x.compte : err('Compte inconnu');
    if(this.mouvementsArgent().some(m=>m.type === 'depart' && (m.vers === k || m.de === k))) err('Le solde de départ de ce compte est déjà noté : une erreur se corrige par une opération inverse');
    // compte du gérant : un montant positif = ce que le restaurant lui doit déjà
    return k === 'gerant' ? this.ecrireMouvement(moi, { type:'depart', de:'gerant', vers:'depart', montant:x.montant, motif:txt(x.motif, 120) || 'Ce que le restaurant doit au gérant au départ' })
      : this.ecrireMouvement(moi, { type:'depart', de:'depart', vers:k, montant:x.montant, motif:txt(x.motif, 120) || 'Solde de départ' });
  },

  /* ---------- remise d'argent entre personnes ---------- */
  remettreArgent(moi, x){
    x = x || {};
    const cle = cleDe(x), id = cle ? 'r-' + cle : idTemps('r');
    const deja = cle && this.s.get('remises', id);
    if(deja) return { id:deja.id, deja:true, statut:deja.statut };
    const montant = entier(x.montant); if(montant <= 0) err('Montant vide');
    const vers = x.vers === 'gerant' ? 'gerant' : x.vers === 'responsable' ? 'responsable' : err('Choisissez à qui l\'argent est remis : responsable ou gérant');
    const dest = vers === 'gerant' ? this.gerantStaff() : this.responsableFonds();
    if(!dest) err(vers === 'gerant' ? 'Aucun gérant' : 'Le gérant n\'a pas désigné le responsable qui garde le fonds (Trésorerie › Réglages)');
    if(dest.id === moi.id) err('On ne se remet pas de l\'argent à soi-même');
    const livreur = txt(x.livreur, 60);
    if(livreur && vers !== 'gerant') err('Une enveloppe confiée au livreur va au gérant');
    let de = x.de === 'fonds' ? 'fonds' : 'tiroir';
    const r = { id, cle, statut:'transit', vers, destinataireId:dest.id, destinataire:dest.nom, montant, motif:txt(x.motif, 120), livreur, le:nowISO(), jour:this.jourCourant(), par:moi.nom, parId:moi.id };
    const mvt = { type:'remise', vers:'transit', montant, motif:'Remise à ' + dest.nom + (livreur ? ' par le livreur ' + livreur : '') + (r.motif ? ' : ' + r.motif : ''), remise:id };
    let m;
    if(de === 'tiroir'){
      this.exiger(moi, 'encaisser');
      const caisse = this.exigerCaisse(moi);
      r.de = caisse;
      m = this.sortieTiroir(moi, caisse, montant, { mouvement:mvt, sortie:{ type:'remise', remise:id, motif:'Remise à ' + dest.nom + (livreur ? ' (enveloppe confiée au livreur ' + livreur + ')' : '') } }).m;
    } else {
      const resp = this.responsableFonds();
      if(!(resp && resp.id === moi.id) && moi.role !== 'admin') err('Seul le responsable qui garde le fonds remet l\'argent du fonds', 403);
      r.de = 'fonds';
      m = this.ecrireMouvement(moi, Object.assign({ de:'fonds' }, mvt));
    }
    if(m.formation) return Object.assign(r, { formation:true });
    r.mouvement = m.id;
    this.s.set('remises', id, r);
    this.diffuser('remise', (u)=>this.peutConfirmer(u, r) ? { id } : null);
    this.syncTresorerie();
    return { id, statut:'transit', destinataire:dest.nom };
  },
  /* qui peut confirmer : le destinataire seul ; pour le gérant, aussi son épouse (sauf l'enveloppe du livreur : le gérant seul) */
  peutConfirmer(u, r){
    if(!u || r.statut !== 'transit') return false;
    if(u.id === r.destinataireId) return true;
    return r.vers === 'gerant' && !r.livreur && u.role === 'epouse' && u.actif !== false;
  },
  /* confirmation par le PIN de celui qui reçoit, qui compte à l'aveugle (il ne voit pas le montant donné) */
  confirmerRemise(moi, x){
    x = x || {};
    const r = this.s.get('remises', txt(x.id, 40)) || err('Remise introuvable');
    if(r.statut !== 'transit') err('Remise déjà confirmée');
    const qui = this.verifierPin(x.staff || (moi && moi.id), x.pin);
    if(!this.peutConfirmer(qui, r)) err(r.livreur ? 'L\'enveloppe confiée au livreur est confirmée par le gérant seul' : 'Seul ' + r.destinataire + (r.vers === 'gerant' ? ' (ou son épouse)' : '') + ' peut confirmer cette remise', 403);
    let recu = r.recu;
    if(recu == null){
      if(x.montant === undefined || x.montant === null || x.montant === '') err('Comptez l\'argent reçu');
      recu = Math.max(0, entier(x.montant));
    } else if(x.montant != null && x.montant !== '' && entier(x.montant) !== recu) err('Le montant reçu est déjà noté : il faut seulement la justification de l\'écart');
    const ecart = recu - r.montant;
    const justification = txt(x.justification, 300);
    if(ecart !== 0 && !justification){
      // le comptage est gardé ; on demande seulement la justification, sans dire l'écart
      this.s.set('remises', r.id, Object.assign({}, r, { recu, recuPar:qui.nom, recuParId:qui.id, recuLe:nowISO() }));
      return { id:r.id, justifier:true };
    }
    const compte = r.vers === 'gerant' ? 'gerant' : 'fonds';
    const fini = Object.assign({}, r, { statut:'recue', recu, ecart, justification, recuPar:qui.nom, recuParId:qui.id, recuLe:r.recuLe || nowISO(), confirmeLe:nowISO() });
    if(recu > 0) this.ecrireMouvement(qui, { type:r.vers === 'gerant' ? 'retraitGerant' : 'remise', de:'transit', vers:compte, montant:Math.min(recu, r.montant), motif:'Remise reçue par ' + qui.nom + (r.vers === 'gerant' && qui.role === 'epouse' ? ' (pour le gérant)' : ''), remise:r.id });
    if(ecart < 0) this.ecrireMouvement(qui, { type:'ecart', de:'transit', vers:'ecarts', montant:-ecart, motif:'Manque à la remise : ' + justification, remise:r.id });
    if(ecart > 0) this.ecrireMouvement(qui, { type:'ecart', de:'ecarts', vers:compte, montant:ecart, motif:'Surplus à la remise : ' + justification, remise:r.id });
    this.s.set('remises', r.id, fini);
    if(ecart !== 0) this.alerter('remise', 'Écart sur une remise d\'argent : ' + money(r.montant) + ' donnés par ' + r.par + ', ' + money(recu) + ' reçus par ' + qui.nom + ' (' + (ecart > 0 ? '+' : '') + money(ecart) + ') — « ' + justification + ' »',
      { remise:r.id, ecart, donne:r.montant, recu, par:r.par, recuPar:qui.nom, justification });
    this.syncTresorerie();
    return { id:r.id, fait:true };
  },
  /* remises qu'un employé doit confirmer (sans le montant : il compte à l'aveugle) */
  remisesAConfirmer(moi){
    return this.s.liste('remises').filter(r=>this.peutConfirmer(moi, r)).sort((a, b)=>a.le.localeCompare(b.le))
      .map(r=>({ id:r.id, le:r.le, par:r.par, de:CAISSES[r.de] || this.nomCompte(r.de), livreur:r.livreur || '', motif:r.motif || '', pour:r.destinataire, justifier:r.recu != null }));
  },

  /* ---------- avance confiée à l'acheteur : fonds temporaire fermé à zéro ---------- */
  confierAvance(moi, x){
    x = x || {};
    if(!RESPONSABLES.includes(moi.role)) err('Une avance est confiée par un responsable ou le gérant', 403);
    const cle = cleDe(x), id = cle ? 'ac-' + cle : idTemps('ac');
    const deja = cle && this.s.get('avancesConfiees', id);
    if(deja) return Object.assign({ deja:true }, deja);
    const st = x.acheteur && this.s.get('staff', String(x.acheteur));
    if(!st || st.actif === false) err('Acheteur introuvable dans la liste');
    const montant = entier(x.montant); if(montant <= 0) err('Montant vide');
    if(x.origine === 'avance') err('Une avance confiée ne part pas d\'une autre avance');
    const de = this.compteOrigine(moi, x, montant);
    const delai = this.cfgTresorerie().delaiAvanceH;
    const a = { id, cle, compte:'avc-' + id, acheteurId:st.id, nom:st.nom, remis:montant, origine:x.origine, motif:txt(x.motif, 120), statut:'ouverte',
      le:nowISO(), jour:this.jourCourant(), par:moi.nom, parId:moi.id, limite:new Date(Date.now() + delai * 3600000).toISOString() };
    const mvt = { type:'avanceConfiee', vers:a.compte, montant, motif:'Avance confiée à ' + st.nom + (a.motif ? ' : ' + a.motif : ''), avanceConfiee:id, accord:moi.nom };
    if(moi.formation) return Object.assign(a, { formation:true });
    this.s.set('avancesConfiees', id, a);   // écrite d'abord : le nom du compte est connu pour le journal
    if(CAISSES[de]) this.sortieTiroir(moi, de, montant, { mouvement:mvt, sortie:{ type:'avanceConfiee', motif:'Avance confiée à ' + st.nom, accord:moi.nom } });
    else this.ecrireMouvement(moi, Object.assign({ de, apport:de === 'gerant' || undefined }, mvt));
    return a;
  },
  /* un ticket payé avec l'avance : photo obligatoire */
  ticketAvance(moi, x){
    x = x || {};
    const a = this.s.get('avancesConfiees', txt(x.id, 40)) || err('Avance confiée introuvable');
    const cle = cleDe(x), id = cle ? 'm-' + cle : idTemps('m');
    if(cle && this.s.get('argent', id)) return Object.assign({ deja:true }, this.s.get('argent', id));
    if(!x.photo) err('Photo du ticket obligatoire');
    const montant = entier(x.montant); if(montant <= 0) err('Montant vide');
    this.compteOrigine(moi, { origine:'avance', avance:a.id }, montant);
    const motif = txt(x.motif, 120), fournisseur = txt(x.fournisseur, 80);
    if(!motif && !fournisseur) err('Écrivez ce qui a été acheté');
    return this.ecrireMouvement(moi, { id, cle, type:'achat', de:a.compte, vers:'exterieur', montant, motif, fournisseur, photo:this.photoPropre(x.photo), avanceConfiee:a.id });
  },
  /* monnaie rendue : notée par celui qui la reçoit (tiroir de sa caisse, fonds, gérant) ; l'avance se ferme quand elle tombe à zéro */
  rendreMonnaie(moi, x){
    x = x || {};
    const a = this.s.get('avancesConfiees', txt(x.id, 40)) || err('Avance confiée introuvable');
    if(a.statut !== 'ouverte') err('Cette avance est déjà fermée');
    const montant = entier(x.montant); if(montant <= 0) err('Montant vide');
    const reste = this.soldeCompte(a.compte);
    if(montant > reste) err('Plus que ce qui reste sur l\'avance');
    if(moi.id === a.acheteurId && moi.role !== 'admin') err('La monnaie est notée par celui qui la reçoit, pas par l\'acheteur', 403);
    let vers;
    if(x.vers === 'fonds'){ const r = this.responsableFonds(); if(moi.role !== 'admin' && !(r && r.id === moi.id)) err('Seul le responsable qui garde le fonds reçoit dans le fonds', 403); vers = 'fonds'; }
    else if(x.vers === 'gerant'){ this.exigerGerant(moi, 'monnaie rendue au gérant'); vers = 'gerant'; }
    else { this.exiger(moi, 'encaisser'); vers = this.exigerCaisse(moi); this.exigerTiroirNonCompte(vers); }
    const m = this.ecrireMouvement(moi, { type:'monnaie', de:a.compte, vers, montant, motif:'Monnaie rendue par ' + a.nom, avanceConfiee:a.id });
    if(!m.formation && this.soldeCompte(a.compte) === 0) this.fermerAvanceConfiee(moi, a.id);
    return { mouvement:m, reste:this.soldeCompte(a.compte), statut:(this.s.get('avancesConfiees', a.id) || {}).statut };
  },
  fermerAvanceConfiee(moi, id, justification){
    const a = this.s.get('avancesConfiees', id);
    const reste = this.soldeCompte(a.compte);
    if(reste !== 0){
      // reste non rendu : le gérant seul ferme, avec une justification ; le manque est noté en écart et signalé
      this.exigerGerant(moi, 'fermer une avance qui n\'est pas à zéro');
      if(!justification) err('Il reste ' + money(reste) + ' sur l\'avance : justification obligatoire');
      this.ecrireMouvement(moi, { type:'ecart', de:a.compte, vers:'ecarts', montant:reste, motif:'Avance de ' + a.nom + ' fermée avec un manque : ' + justification, avanceConfiee:a.id });
      this.alerter('avance', 'Avance confiée à ' + a.nom + ' fermée avec ' + money(reste) + ' non rendus — « ' + justification + ' »', { avanceConfiee:a.id, manque:reste });
    }
    this.s.set('avancesConfiees', a.id, Object.assign({}, a, { statut:'fermee', fermeeLe:nowISO(), fermeePar:moi ? moi.nom : 'Caisse', justification:justification || '' }));
    this.action(moi || null, 'Avance confiée à ' + a.nom + ' fermée' + (reste ? ' (manque ' + money(reste) + ')' : ' (à zéro)'), { type:'argent', avanceConfiee:a.id });
    this.syncTresorerie();
    return { ok:true };
  },
  fermerAvance(moi, x){ return this.fermerAvanceConfiee(moi, (this.s.get('avancesConfiees', txt((x || {}).id, 40)) || err('Avance confiée introuvable')).id, txt((x || {}).justification, 300)); },
  /* alerte au gérant : avance pas fermée dans le délai réglé (appelé chaque 30 s par le serveur) */
  verifierAvancesConfiees(){
    const maintenant = Date.now();
    for(const a of this.s.liste('avancesConfiees')){
      if(a.statut !== 'ouverte' || a.alerteLe || Date.parse(a.limite) > maintenant) continue;
      this.s.set('avancesConfiees', a.id, Object.assign({}, a, { alerteLe:nowISO() }));
      this.alerter('avance', 'Avance confiée à ' + a.nom + ' (' + money(a.remis) + ' le ' + a.jour.split('-').reverse().join('/') + ') pas fermée dans le délai : il reste ' + money(this.soldeCompte(a.compte)), { avanceConfiee:a.id });
    }
  },
  mesAvancesConfiees(moi){
    return this.s.liste('avancesConfiees').filter(a=>a.statut === 'ouverte' && a.acheteurId === moi.id)
      .map(a=>({ id:a.id, le:a.le, par:a.par, remis:a.remis, reste:this.soldeCompte(a.compte), limite:a.limite,
        tickets:this.mouvementsArgent().filter(m=>m.de === a.compte && m.type === 'achat').map(m=>({ le:m.le, montant:m.montant, motif:m.motif, fournisseur:m.fournisseur || '' })) }));
  },

  /* ---------- correction : opération inverse, motif et accord du gérant ; l'original n'est jamais touché ---------- */
  corrigerMouvement(moi, x){
    x = x || {};
    const g = this.exigerGerantOuAccord(moi, x.accord);
    const m = this.s.get('argent', txt(x.id, 60)) || err('Mouvement introuvable');
    const motif = txt(x.motif, 200); if(!motif) err('Motif obligatoire');
    if(m.inverseDe) err('Une correction ne se corrige pas : refaites le bon mouvement');
    if(this.mouvementsArgent().some(y=>y.inverseDe === m.id)) err('Ce mouvement est déjà corrigé');
    if(m.remise && (this.s.get('remises', m.remise) || {}).statut === 'transit') err('Remise encore en transit : elle doit d\'abord être confirmée par celui qui la reçoit');
    for(const k of [m.de, m.vers]) if(CAISSES[k]) this.exigerTiroirNonCompte(k);   // l'argent revient (ou repart) du tiroir aujourd'hui
    const inv = this.ecrireMouvement(moi, { type:'correction', de:m.vers, vers:m.de, montant:m.montant, motif:'Correction de « ' + (TYPES_ARGENT[m.type] || m.type) + ' ' + money(m.montant) + ' » : ' + motif,
      inverseDe:m.id, accord:(g || moi).nom, accordId:(g || moi).id, caisse:CAISSES[m.de] ? m.de : CAISSES[m.vers] ? m.vers : undefined });
    if(CAISSES[m.vers] && !inv.formation){   // l'argent ressort d'un tiroir : sortie déduite des espèces attendues
      const s = { id:idTemps('s'), jour:inv.jour, le:inv.le, montant:m.montant, motif:inv.motif, par:moi.nom, accord:inv.accord, caisse:m.vers, type:'correction', mouvement:inv.id };
      this.s.set('sorties', s.id, s);
    }
    return inv;
  },

  /* ---------- lecture (bloc « Trésorerie » : le gérant par défaut) ---------- */
  tresorerie(moi, x){
    this.exigerLecture(moi, 'tresorerie');
    x = x || {};
    const soldes = this.soldesArgent(), jour = this.jourCourant(), T = this.tiroirs(jour);
    const comptes = ['fonds', 'banque', 'ccp'].map(k=>({ id:k, nom:COMPTES[k], solde:soldes[k] || 0 }));
    const tiroirs = Object.entries(T).map(([k, t])=>({ id:k, nom:CAISSES[k], attendu:t.attendu, compte:!!t.compte }));
    const transit = this.s.liste('remises').filter(r=>r.statut === 'transit').map(r=>({ id:r.id, le:r.le, montant:r.montant, de:CAISSES[r.de] || this.nomCompte(r.de), par:r.par, pour:r.destinataire, livreur:r.livreur || '', recuNote:r.recu != null }));
    const avances = this.s.liste('avancesConfiees').filter(a=>a.statut === 'ouverte').map(a=>({ id:a.id, nom:a.nom, remis:a.remis, reste:soldes[a.compte] || 0, le:a.le, limite:a.limite, enRetard:Date.parse(a.limite) < Date.now() }));
    let l = this.mouvementsArgent();
    if(x.du) l = l.filter(m=>m.jour >= x.du);
    if(x.au) l = l.filter(m=>m.jour <= x.au);
    if(x.compte) l = l.filter(m=>m.de === x.compte || m.vers === x.compte);
    const corriges = new Set(this.mouvementsArgent().filter(m=>m.inverseDe).map(m=>m.inverseDe));
    const mouvements = l.sort((a, b)=>b.le.localeCompare(a.le)).slice(0, 500).map(m=>Object.assign({}, m, { deNom:this.nomCompte(m.de), versNom:this.nomCompte(m.vers), corrige:corriges.has(m.id) }));
    return { comptes, tiroirs, transit, enTransit:soldes.transit || 0, doitAuGerant:this.doitAuGerant(), avances, ecarts:soldes.ecarts || 0, mouvements,
      reglages:Object.assign({}, this.cfgTresorerie(), { responsableNom:(this.responsableFonds() || {}).nom || '' }) };
  },
  /* charges d'une période : seules les dépenses, achats, paiements fournisseurs et salaires ; jamais les retraits ni les apports du gérant */
  chargesPeriode(du, au){
    const par = {}; let total = 0;
    for(const m of this.mouvementsArgent()){
      if(m.vers !== 'exterieur' || !CHARGES.includes(m.type) || (du && m.jour < du) || (au && m.jour > au)) continue;
      par[m.type] = (par[m.type] || 0) + m.montant; total += m.montant;
    }
    // une correction annule la charge corrigée
    for(const m of this.mouvementsArgent()){
      if(m.type !== 'correction' || m.de !== 'exterieur' || (du && m.jour < du) || (au && m.jour > au)) continue;
      const o = this.s.get('argent', m.inverseDe); if(!o || !CHARGES.includes(o.type)) continue;
      par[o.type] = (par[o.type] || 0) - m.montant; total -= m.montant;
    }
    return { total, par };
  },
  chargesPour(moi, x){ this.exigerLecture(moi, 'tresorerie'); return this.chargesPeriode((x || {}).du, (x || {}).au); },
  /* ce qui attend l'employé : remises à confirmer, avances qui lui sont confiées */
  monArgent(moi){
    const r = this.responsableFonds();
    return { remises:this.remisesAConfirmer(moi), avances:this.mesAvancesConfiees(moi), tientFonds:!!(r && r.id === moi.id) };
  },
  resumeArgent(st){ return { remises:this.remisesAConfirmer(st).length, avances:this.s.liste('avancesConfiees').filter(a=>a.statut === 'ouverte' && a.acheteurId === st.id).length }; },
  photo(moi, x){ this.exigerLecture(moi, 'tresorerie'); const p = this.s.get('photos', txt((x || {}).id, 40)) || err('Photo introuvable'); return { data:p.data }; },

  /* ---------- copie Firebase en lecture seule (consultation sur le téléphone du gérant) ---------- */
  syncTresorerie(){
    const soldes = this.soldesArgent();
    this.versSync('pos_tresorerie', 'etat', {
      maj:nowISO(),
      comptes:Object.fromEntries(['fonds', 'banque', 'ccp', 'transit', 'ecarts'].map(k=>[k, soldes[k] || 0])),
      doitAuGerant:this.doitAuGerant(),
      transit:this.s.liste('remises').filter(r=>r.statut === 'transit').map(r=>({ le:r.le, montant:r.montant, par:r.par, pour:r.destinataire, livreur:r.livreur || '' })),
      avances:this.s.liste('avancesConfiees').filter(a=>a.statut === 'ouverte').map(a=>({ nom:a.nom, remis:a.remis, reste:soldes[a.compte] || 0, limite:a.limite })),
      derniers:this.mouvementsArgent().sort((a, b)=>b.le.localeCompare(a.le)).slice(0, 100).map(m=>({ le:m.le, montant:m.montant, de:this.nomCompte(m.de), vers:this.nomCompte(m.vers), type:TYPES_ARGENT[m.type] || m.type, motif:m.motif || '', par:m.par, accord:m.accord || '' }))
    });
  }
};
