'use strict';
/* Allo Sushi — Caisse maison : règles du métier.
   Le cœur (personnel, carte, commandes, paiements, rapport) est ici ;
   les autres parties sont dans les fichiers m-*.js, ajoutées à la même classe :
   m-service (ouverture, clôture, journal), m-salle (plan, tables, réservations, attente),
   m-cuisine (répartition, refaire, pause, appel), m-clients (livraison, fidélité, promos, entreprises, avis),
   m-enligne (tablette, QR, site), m-stats (tableau, prévision). Le serveur HTTP ne fait qu'appeler ces fonctions. */
const path = require('path');
const fs = require('fs');
const { ErreurMetier, err, nowISO, rid, entier, txt, pad, isoLocal, heure, money, hashPin, minutesHHMM, telPropre, idTemps } = require('./outils');
const { POSTES_DEFAUT, MODES, TYPES, NATURES, SOURCES, ALLERGENES, DROITS, ROLES, LANGUES, BILLETS, DROITS_INTERDITS, LECTURE, CAISSES } = require('./constantes');
const { Secrets, retirerMotdepasse } = require('./secrets');

// Ancien code administrateur de l'installation d'essai (lot 0) : refusé à la création, à changer à la connexion
const CODE_ADMIN_ESSAI = '000000';

const CFG_DEFAUT = ()=>({
  resto:{ nom:'Allo Sushi', adresse:'Mostaganem', tel:'', pied:'Merci de votre visite !', pied_ar:'شكرا على زيارتكم', nif:'', rc:'', ai:'', nis:'' },
  theme:{ logo:'' },
  salle:null,          // plan de salle : créé au premier démarrage à partir de nbTables
  nbTables:12, tablesNoms:{}, postes:POSTES_DEFAUT, imprimantes:[], bonsPapier:{ sushi:true, wok:true, bar:true },
  fraisLivraison:200, zones:[], remiseMax:10, coupureHeure:5, ticketAuto:false, tiroirAuto:true, quotaPersonnel:1,
  ticketLangue:'fr', notesRapides:['Sans wasabi', 'Sans gingembre', 'Sauce à part', 'Bien cuit', 'Épicé', 'Pas épicé', 'Sans oignon', 'Sans sésame', 'Baguettes en plus'],
  happyHours:[], platDuJour:null, emballages:[{ id:'boite', nom:'Boîte sushi' }, { id:'bol', nom:'Bol wok' }, { id:'sac', nom:'Sac' }, { id:'gobelet', nom:'Gobelet' }],
  checklist:['Sol et tables propres', 'Riz prêt', 'Mise en place faite', 'Toilettes propres', 'Monnaie suffisante'],
  frigos:[{ nom:'Frigo sushi', min:0, max:4 }, { nom:'Frigo wok', min:0, max:4 }, { nom:'Congélateur', min:-25, max:-18 }],
  objectifs:{}, messageJour:null, alerteRetard:true,
  delais:{ priorite:['salle', 'emporter', 'livraison'], seuilGerant:15 },   // lot 4 : priorité par canal (décision E4 §13.4) et alerte au gérant au-delà de 15 min de retard
  cumulPromos:{ code:false, manuelle:false, points:false },   // lot 6 (G3) : pas de cumul par défaut avec une promotion (happy hour, plat du jour) ; le gérant l'autorise type par type
  tresorerie:{ responsable:'', delaiAvanceH:24 },   // lot 8 : responsable qui garde le fonds ; avance confiée à fermer dans les 24 h (décision E6 §14.3)
  seuilEcart:1,        // lot 3 : écart de caisse à justifier et signalé au gérant dès 1 DA (décision E3 §12.1), réglable par le gérant
  fidelite:{ actif:false, daParPoint:100, seuil:100, valeur:500 },
  enligne:{ ouvert:true, tablette:'direct', qr:'validation', site:'appel', messageFerme:'Commandes en ligne fermées pour le moment' },
  sync:{ actif:false, apiKey:'', email:'', motdepasse:'', projet:'allo-sushi-project' }
});

// lot 6 : champs de la carte suivis au journal (le prix a sa propre ligne, l'ordre d'affichage n'est pas suivi)
const CHAMPS_ART = { nom:'nom', nom_ar:'nom en arabe', nom_en:'nom en anglais', desc:'description', desc_ar:'description en arabe', desc_en:'description en anglais',
  cat:'catégorie', poste:'poste', options:'options et suppléments', formule:'formule', allergenes:'allergènes', prep:'temps de préparation', emb:'emballages',
  enLigne:'canaux (visible pour les clients)', favori:'favori', epuise:'épuisé', stock:'portions restantes' };
const CHAMPS_CAT = { nom:'nom', nom_ar:'nom en arabe', nom_en:'nom en anglais', poste:'poste', emb:'emballages', boisson:'boisson', icone:'icône' };

// Droits de l'app de gestion donnés dans la fiche employé (Stock, Dépenses, Pointage, Fiche de paie, Tableau à distance) + code pointeuse
const GEST_DROITS = ['sopstock', 'depenses', 'pointage', 'paie', 'restopro', 'achats', 'stocks', 'planning', 'haccp', 'fiches'];
/* fiche RH de l'employé (identité et informations administratives) */
const FICHE_CHAMPS = { prenom:40, nomFamille:40, naissance:10, lieuNaissance:60, adresse:200, cni:30, nss:30, embauche:10, contrat:20, finContrat:10, situation:20, urgenceNom:60, urgenceTel:20, rib:40, notes:500 };
function fichePropre(f){ const o = {}; for(const [k, n] of Object.entries(FICHE_CHAMPS)) if(f && f[k] != null && String(f[k]).trim() !== '') o[k] = txt(f[k], n); return o; }
function listePropre(l){ return (Array.isArray(l) ? l : String(l || '').split('\n')).map(t=>txt(t, 120)).filter(Boolean).slice(0, 40); }
function gestPropre(g){
  const o = {}; for(const k of GEST_DROITS) o[k] = !!(g && g[k]);
  const ec = g && g.empCode != null ? String(g.empCode).replace(/\D/g, '').slice(0, 6) : '';
  o.empCode = ec;
  o.compte = g && g.compte ? String(g.compte).trim().toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 40) : '';
  return o;
}

class Metier {
  constructor(store, opts){
    this.s = store;
    this.opts = opts || {};
    this.diffuser = this.opts.diffuser || (()=>{});
    this.imprimerBrut = this.opts.imprimer || (()=>{});
    this.versSyncBrut = this.opts.versSync || (()=>{});
    this.presence = {};   // cuisiniers devant un écran cuisine : staffId -> { poste, vu }
    this.secrets = this.opts.secrets || new Secrets(store.dossier);
    this.initialiser();
  }
  imprimer(quoi, d){
    if(d && d.cmd && d.cmd.formation && quoi !== 'ticket' && quoi !== 'addition') return;   // mode formation : rien ne part en cuisine
    this.imprimerBrut(quoi, d);
  }
  versSync(col, id, v){ if(v && v.formation) return; this.versSyncBrut(col, id, v); }

  /* ---------------- Démarrage ---------------- */
  initialiser(){
    let c = this.s.get('cfg', 'general');
    if(!c) c = CFG_DEFAUT();
    else {   // version 1 -> 2 : on ajoute les nouveaux réglages sans toucher aux anciens
      const d = CFG_DEFAUT();
      for(const k of Object.keys(d)) if(c[k] === undefined) c[k] = d[k];
      c.resto = Object.assign({}, d.resto, c.resto);
      c.enligne = Object.assign({}, d.enligne, c.enligne);
      c.fidelite = Object.assign({}, d.fidelite, c.fidelite);
      c.cumulPromos = Object.assign({}, d.cumulPromos, c.cumulPromos);
    }
    if(!c.salle) c.salle = this.planDepuisNombre(c.nbTables || 12, c.tablesNoms || {});
    // lot 1 : le mot de passe Firebase quitte les données (et donc les sauvegardes) pour le fichier des secrets
    if(c.sync && c.sync.motdepasse){ if(!this.secrets.get('syncMotdepasse')) this.secrets.set('syncMotdepasse', c.sync.motdepasse); c = JSON.parse(JSON.stringify(c)); delete c.sync.motdepasse; this.motdepasseDeplace = true; }
    if(JSON.stringify(c) !== JSON.stringify(this.s.get('cfg', 'general'))) this.s.set('cfg', 'general', c);
    if(this.motdepasseDeplace){ this.motdepasseDeplace = false; this.nettoyerCopies(); }
    if(!this.s.liste('arts').length && !this.s.get('meta', 'carteImportee')){
      try{
        const ci = JSON.parse(fs.readFileSync(path.join(__dirname, 'carte-initiale.json'), 'utf8'));
        const mods = [];
        for(const x of ci.cats) mods.push({ t:'set', c:'cats', id:x.id, v:x });
        for(const x of ci.arts) mods.push({ t:'set', c:'arts', id:x.id, v:x });
        mods.push({ t:'set', c:'meta', id:'carteImportee', v:{ le:nowISO() } });
        this.s.ecrire(mods);
      }catch(e){ console.error('Carte initiale non chargée', e.message); }
    }
    // reprise après coupure : on note le redémarrage (l'écran l'annonce) ; les commandes ouvertes sont intactes sur le disque
    const ouvertes = this.s.liste('cmd').filter(x=>x.statut === 'ouverte' || x.statut === 'a_valider').length;
    this.reprise = { le:nowISO(), ouvertes };
    this.migrerDroitsLot2();   // lot 2 : « Gestion » découpé en droits séparés
    this.migrerReportsLot3();  // lot 3 : une commande ouverte restée sur une journée clôturée passe sur la journée en cours
    try{ this.syncEquipe(); }catch(e){}
    this.s.set('meta', 'demarrage', this.reprise);
  }
  cfg(){ return this.s.get('cfg', 'general'); }
  majCfg(fn, moi){ const c = JSON.parse(JSON.stringify(this.cfg())); fn(c); this.ecrireCfg(c, moi); this.diffuser('cfg', (m)=>this.cfgPour(m)); return c; }
  /* Lot 1 : tout changement de réglage est écrit au journal, avec la valeur avant et après (un réglage par ligne) */
  ecrireCfg(c, moi){
    const avant = this.cfg() || {};
    const court = (k, v)=>{ if(v === undefined) return '(vide)'; if(k === 'theme') return v && v.logo ? '(logo de ' + Math.round(String(v.logo).length / 1024) + ' Ko)' : '(pas de logo)';
      const s = JSON.stringify(v); return s.length > 1000 ? s.slice(0, 1000) + '…' : s; };
    for(const k of [...new Set([...Object.keys(avant), ...Object.keys(c)])]){
      if(JSON.stringify(avant[k]) === JSON.stringify(c[k])) continue;
      const carte = ['happyHours', 'platDuJour', 'cumulPromos'].includes(k);   // lot 6 : happy hours, plat du jour et cumul suivis avec la carte
      this.action(moi || null, (carte ? 'Carte — réglage modifié : ' : 'Réglage modifié : ') + k, { type:carte ? 'carte' : 'reglage', cle:k, avant:court(k, avant[k]), apres:court(k, c[k]) });
    }
    this.s.set('cfg', 'general', c);
  }
  /* Lot 1 : enlève l'ancien mot de passe Firebase des copies gardées dans le dossier des données (copies du jour, état avant restauration) */
  nettoyerCopies(){
    const fs = require('fs'), path = require('path');
    const dossiers = [this.s.dossier, path.join(this.s.dossier, 'copies')];
    for(const d of dossiers){
      let noms = []; try{ noms = fs.readdirSync(d); }catch(e){ continue; }
      for(const n of noms){
        if(!/^(etat-\d{4}-\d{2}-\d{2}|avant-restauration-.*)\.json$/.test(n)) continue;
        const f = path.join(d, n);
        try{ const data = JSON.parse(fs.readFileSync(f, 'utf8')); if(retirerMotdepasse(data)) fs.writeFileSync(f, JSON.stringify(data)); }catch(e){}
      }
    }
    try{ this.s.compacter(); }catch(e){}   // la photo etat.json est réécrite et l'ancien journal (qui contenait le mot de passe) est vidé
  }

  /* Plan simple en grille (6 tables par rangée), modifiable ensuite dans Gestion › Salle */
  planDepuisNombre(n, noms){
    const tables = [];
    for(let i = 1; i <= n; i++){
      const k = i - 1;
      tables.push({ id:String(i), nom:(noms && noms[i]) || String(i), zone:'salle', x:40 + (k % 6) * 150, y:50 + Math.floor(k / 6) * 140, l:110, h:90, forme:'carre', places:4 });
    }
    return { zones:[{ id:'salle', nom:'Salle' }, { id:'terrasse', nom:'Terrasse' }], tables };
  }

  /* Journée de service : avant l'heure de coupure (5 h), on est encore dans la journée de la veille */
  jourCourant(d){
    d = d ? new Date(d) : new Date();
    const c = new Date(d.getTime() - (this.cfg().coupureHeure || 5) * 3600000);
    const j = isoLocal(c);
    const z = this.s.get('jours', j);
    if(z && z.clotureLe){   // journée déjà clôturée : les nouvelles commandes vont sur le lendemain
      const n = new Date(c.getFullYear(), c.getMonth(), c.getDate() + 1);
      return isoLocal(n);
    }
    return j;
  }

  /* ---------------- Personnel et connexion ---------------- */
  staffPublic(){
    return this.s.liste('staff').filter(x=>x.actif !== false).map(x=>({ id:x.id, nom:x.nom, role:x.role, poste:x.poste || '', langue:x.langue || 'fr', code:(x.gest || {}).empCode || '' }))
      .sort((a, b)=>a.nom.localeCompare(b.nom, 'fr'));
  }
  aucunAdmin(){ return !this.s.liste('staff').some(x=>x.role === 'admin' && x.actif !== false); }
  premierAdmin(nom, pin){
    if(!this.aucunAdmin()) err('Un administrateur existe déjà', 403);
    if(String(pin) === CODE_ADMIN_ESSAI) err('Code trop facile : choisissez-en un autre');
    return this.enregistrerStaff(null, { nom, role:'admin', pin });
  }
  droitsDe(st){
    if(!st) return {};
    const base = (ROLES[st.role] || ROLES.serveur).droits;
    const d = {}; for(const k of Object.keys(DROITS)) d[k] = base.includes(k);
    if(st.role === 'admin') return d;
    for(const [k, v] of Object.entries(st.droits || {})) if(DROITS[k]) d[k] = !!v;
    for(const k of DROITS_INTERDITS[st.role] || []) d[k] = false;   // lot 2 : jamais pour ce rôle, quoi qu'il arrive
    return d;
  }
  moiPublic(st){
    return { id:st.id, nom:st.nom, role:st.role, droits:this.droitsDe(st), gest:st.role === 'admin' ? Object.assign(gestPropre({ sopstock:1, depenses:1, pointage:1, paie:1, restopro:1, achats:1, stocks:1, planning:1, haccp:1, fiches:1 }), { empCode:(st.gest || {}).empCode || '' }) : this.gestEffectif(st), langue:st.langue || 'fr', poste:st.poste || '', formation:!!st.formation,
      changerPin:!!st.pinProvisoire, taches:st.taches || [], checklist:st.checklist || [], checklistFaite:!!this.s.get('checklists', st.id + '_' + this.jourCourant()), lecture:this.lectureDe(st), remiseMax:st.remiseMax != null ? st.remiseMax : this.cfg().remiseMax,
      caisse:this.caisseDe(st), caisseAppareil:CAISSES[st.caisse] ? st.caisse : '', unTiroir:!this.caissesDeclarees().length,
      argent:this.resumeArgent(st) };   // lot 8 : remises à confirmer et avances confiées   // lot 3 : caisse de cet appareil ('' = pas une caisse)
  }
  verifierPin(staffId, pin){
    const st = this.s.get('staff', staffId);
    if(!st || st.actif === false) err('Employé inconnu', 403);
    const bloc = this.blocages || (this.blocages = {});
    const b = bloc[staffId] || { n:0, jusqu:0 };
    if(b.jusqu > Date.now()) err('Trop d\'essais. Réessayez dans ' + Math.ceil((b.jusqu - Date.now()) / 1000) + ' s', 429);
    if(!st.pin || hashPin(pin, st.pin.sel) !== st.pin.hash){
      b.n++; if(b.n >= 5){ b.jusqu = Date.now() + 30000; b.n = 0; } bloc[staffId] = b;
      err('Code PIN incorrect', 403);
    }
    delete bloc[staffId];
    return st;
  }
  connexion(staffId, pin, appareil, appareilId){
    let st = this.verifierPin(staffId, pin);
    // lot 0 : l'ancien code administrateur d'essai 000000 doit être changé ; le gérant choisit son code dès cette connexion
    if(st.role === 'admin' && String(pin) === CODE_ADMIN_ESSAI && !st.pinProvisoire){
      st = Object.assign({}, st, { pinProvisoire:true }); this.s.set('staff', st.id, st);
      this.action(st, 'Code administrateur 000000 : changement obligatoire demandé');
    }
    const jeton = rid(24);
    this.s.set('jetons', jeton, { staff:st.id, appareil:txt(appareil, 60), appareilId:txt(appareilId, 60), le:nowISO() });   // lot 3 : l'appareil dit de quelle caisse il est
    this.s.set('staff', st.id, Object.assign({}, st, { vuLe:nowISO() }));
    return { jeton, moi:this.moiPublic(st) };
  }
  deconnexion(jeton){ if(this.s.get('jetons', jeton)) this.s.del('jetons', jeton); }
  parJeton(jeton){
    const j = jeton && this.s.get('jetons', jeton); if(!j) return null;
    const st = this.s.get('staff', j.staff);
    if(!st || st.actif === false) return null;
    return st;
  }
  exiger(st, droit){ if(!this.droitsDe(st)[droit]) err('Vous n\'avez pas le droit : ' + (DROITS[droit] || droit), 403); }
  /* Droit manquant : un responsable tape son code sur place (accord = { staff, pin }) */
  exigerOuAccord(st, droit, accord){
    if(this.droitsDe(st)[droit]) return null;
    if(!accord || !accord.staff) err('ACCORD:' + droit, 403);
    const resp = this.verifierPin(accord.staff, accord.pin);
    if(!this.droitsDe(resp)[droit]) err(resp.nom + ' n\'a pas ce droit non plus', 403);
    return resp;
  }
  pinLibre(pin, id){ return !this.s.liste('staff').some(s=>s.id !== id && s.pin && hashPin(pin, s.pin.sel) === s.pin.hash); }
  enregistrerStaff(moi, x){
    if(moi) this.exiger(moi, 'personnel');
    const id = x.id || 'e-' + rid(4);
    const old = this.s.get('staff', id) || {};
    const nom = txt(x.nom, 40); if(!nom) err('Nom obligatoire');
    const role = ROLES[x.role] ? x.role : (old.role || 'serveur');
    // un seul accès administrateur : le gérant (décision du 16/12)
    if(role === 'admin' && old.role !== 'admin' && this.s.liste('staff').some(s=>s.id !== id && s.role === 'admin' && s.actif !== false)) err('Il n\'y a qu\'un seul administrateur : le gérant. Choisissez un autre rôle et donnez les droits utiles.');
    if(old.role === 'admin' && (role !== 'admin' || x.actif === false) && this.s.liste('staff').filter(s=>s.role === 'admin' && s.actif !== false).length <= 1) err('Il faut garder au moins un gérant administrateur');
    // lot 1 : refaire le code d'un autre employé et changer un rôle ou des droits sont réservés au gérant
    const gerant = !moi || moi.role === 'admin';
    if(!gerant && old.id && x.pin && moi.id !== id) err('Seul le gérant peut refaire le code d\'un employé', 403);
    if(!gerant && old.role && old.role !== role) err('Seul le gérant peut changer le rôle d\'un employé', 403);
    if(!gerant && !old.id){ x = Object.assign({}, x, { droits:{}, gest:{}, lecture:{} }); }   // nouvel employé créé par un autre que le gérant : droits de son rôle seulement
    // lot 2 : ce qu'un employé voit (blocs de lecture) est réglé par le gérant seul
    if(!gerant && x.lecture !== undefined && JSON.stringify(this.lecturePropre(x.lecture)) !== JSON.stringify(this.lecturePropre(old.lecture))) err('Seul le gérant règle ce que voit un employé', 403);
    const st = Object.assign({}, old, { id, nom, role, actif:x.actif !== false, droits:x.droits || old.droits || {},
      remiseMax:x.remiseMax != null && x.remiseMax !== '' ? entier(x.remiseMax) : null,
      langue:LANGUES[x.langue] ? x.langue : (old.langue || 'fr'),
      poste:x.poste != null ? txt(x.poste, 20) : (old.poste || ''),
      tel:x.tel != null ? telPropre(x.tel) : (old.tel || ''),
      formation:x.formation != null ? !!x.formation : !!old.formation,
      gest:x.gest != null ? gestPropre(x.gest) : (old.gest || {}),
      fiche:x.fiche != null ? fichePropre(x.fiche) : (old.fiche || {}),
      taches:x.taches != null ? listePropre(x.taches) : (old.taches || []),
      checklist:x.checklist != null ? listePropre(x.checklist) : (old.checklist || []),
      lecture:x.lecture !== undefined && gerant ? this.lecturePropre(x.lecture) : (old.lecture || {}) });
    if(st.droits) st.droits = Object.fromEntries(Object.entries(st.droits).filter(([k])=>DROITS[k]));
    this.verifierInterdits(role, x.droits || {}, st.gest);   // lot 2 : un responsable ne reçoit jamais carte et prix, personnel, ni paie
    if(role !== 'admin') for(const k of DROITS_INTERDITS[role] || []) if(st.droits[k] != null) delete st.droits[k];
    if(x.pin){
      const pin = String(x.pin);
      if(!/^\d{4,6}$/.test(pin)) err('Le code PIN doit avoir 4 à 6 chiffres');
      if(!this.pinLibre(pin, id)) err('Ce code est déjà pris par un autre employé');
      const sel = rid(8); st.pin = { sel, hash:hashPin(pin, sel) };
      // un code donné par le gérant à quelqu'un d'autre est provisoire : l'employé le change à sa prochaine connexion
      st.pinProvisoire = !!moi && moi.id !== id && x.provisoire !== false;
      if(moi) this.action(moi, 'Code PIN ' + (old.pin ? 'refait' : 'créé') + ' pour ' + nom);
    }
    if(!st.pin) err('Code PIN obligatoire pour un nouvel employé');
    // lot 7 : code pointeuse unique, jamais réutilisé (même après un changement de code ou l'archivage de l'employé)
    const codeAvant = (old.gest || {}).empCode || '', codeApres = (st.gest || {}).empCode || '';
    if(codeApres !== codeAvant) this.verifierCodePointeuse(id, codeApres);
    if(old.id){
      const dAvant = JSON.stringify(this.droitsDe(old)), dApres = JSON.stringify(this.droitsDe(st));
      const gAvant = JSON.stringify(gestPropre(old.gest || {})), gApres = JSON.stringify(gestPropre(st.gest || {}));
      if(!gerant && (dAvant !== dApres || gAvant !== gApres)) err('Seul le gérant peut changer les droits d\'un employé', 403);
      const diff = (a, b)=>Object.keys(b).filter(k=>a[k] !== b[k]).map(k=>(b[k] ? '+' : '−') + (DROITS[k] || k)).join(', ');
      if(dAvant !== dApres) this.action(moi, 'Droits de ' + nom + ' modifiés : ' + diff(JSON.parse(dAvant), JSON.parse(dApres)), { type:'droits', avant:dAvant, apres:dApres });
      if(gAvant !== gApres) this.action(moi, 'Droits de gestion de ' + nom + ' modifiés : ' + diff(JSON.parse(gAvant), JSON.parse(gApres)), { type:'droits', avant:gAvant, apres:gApres });
      const rAvant = old.remiseMax == null ? 'réglage général' : old.remiseMax + ' %', rApres = st.remiseMax == null ? 'réglage général' : st.remiseMax + ' %';
      if(rAvant !== rApres) this.action(moi, 'Plafond de remise de ' + nom + ' : ' + rAvant + ' → ' + rApres, { type:'droits', avant:rAvant, apres:rApres });
      const lAvant = JSON.stringify(this.lectureDe(old)), lApres = JSON.stringify(this.lectureDe(st));
      if(lAvant !== lApres){ const a = JSON.parse(lAvant), b = JSON.parse(lApres);
        this.action(moi, 'Ce que voit ' + nom + ' : ' + Object.keys(b).filter(k=>a[k] !== b[k]).map(k=>(b[k] ? '+' : '−') + LECTURE[k]).join(', '), { type:'lecture', avant:lAvant, apres:lApres }); }
      if((old.actif !== false) !== st.actif) this.action(moi, (st.actif ? 'Employé réactivé : ' : 'Employé archivé (accès coupés) : ') + nom, { type:'personnel' });
    }
    if(old.id && codeApres !== codeAvant) this.action(moi, 'Code pointeuse de ' + nom + ' : ' + (codeAvant || 'aucun') + ' → ' + (codeApres || 'aucun') + (codeAvant ? ' (l\'ancien code reste réservé à cet employé)' : ''), { type:'personnel', avant:codeAvant, apres:codeApres });
    if(old.role && old.role !== role && moi) this.action(moi, 'Rôle de ' + nom + ' : ' + ROLES[old.role].nom + ' → ' + ROLES[role].nom, { type:'droits', avant:old.role, apres:role });
    this.s.set('staff', id, st);
    this.noterCodePointeuse(id, codeAvant); this.noterCodePointeuse(id, codeApres);
    if(st.actif === false) for(const [j, v] of Object.entries(this.s.col('jetons'))) if(v.staff === id) this.s.del('jetons', j);
    this.diffuser('staff', this.staffPublic());
    this.syncEquipe();
    this.syncFiche(st);
    return { id };
  }
  /* copie de la fiche RH dans Firebase (lue par le gérant seulement) : sauvegarde et consultation à distance */
  syncFiche(st){ this.versSync('rh_fiches', st.id, { nom:st.nom, role:st.role, poste:st.poste || '', tel:st.tel || '', actif:st.actif !== false, empCode:(st.gest || {}).empCode || '', fiche:st.fiche || {}, taches:st.taches || [], checklist:st.checklist || [], maj:nowISO() }); }
  /* liste RH complète (gérant / droit Gestion) */
  staffRH(moi){
    this.exiger(moi, 'personnel');
    const jour = this.jourCourant();
    return this.s.liste('staff').map(st=>{ const c = this.s.get('checklists', st.id + '_' + jour);
      return { id:st.id, nom:st.nom, role:st.role, poste:st.poste || '', tel:st.tel || '', actif:st.actif !== false, langue:st.langue || 'fr', formation:!!st.formation, pinProvisoire:!!st.pinProvisoire, vuLe:st.vuLe || '',
        droits:st.droits || {}, lecture:st.lecture || {}, remiseMax:st.remiseMax, gest:st.gest || {}, fiche:st.fiche || {}, taches:st.taches || [], checklist:st.checklist || [], checklistJour:c || null }; })
      .sort((a, b)=>(b.actif - a.actif) || a.nom.localeCompare(b.nom, 'fr'));
  }
  /* check-list de début de service : cochée par l'employé à sa première connexion du jour */
  validerChecklist(moi, x){
    const st = this.s.get('staff', moi.id) || err('Employé inconnu');
    const jour = this.jourCourant(), liste = st.checklist || [];
    const faits = liste.map((t, i)=>({ t, ok:!!(x.faits || [])[i] }));
    const v = { staff:st.id, nom:st.nom, jour, le:nowISO(), faits, complet:faits.every(f=>f.ok), note:txt(x.note, 300) };
    this.s.set('checklists', st.id + '_' + jour, v);
    this.versSync('rh_checklists', st.id + '_' + jour, v);
    if(!v.complet) this.action(moi, 'Check-list de début de service incomplète : ' + faits.filter(f=>!f.ok).map(f=>f.t).join(', '));
    return { ok:true, complet:v.complet };
  }
  /* Code admin oublié : appelé seulement après la vérification du compte administrateur en ligne (index.js) */
  secoursAdmin(pin, compte){
    const st = this.s.liste('staff').find(x=>x.role === 'admin' && x.actif !== false) || err('Aucun administrateur');
    if(!this.pinLibre(pin, st.id)) err('Ce code est déjà pris par un employé : choisissez-en un autre');
    const sel = rid(8);
    this.s.set('staff', st.id, Object.assign({}, st, { pin:{ sel, hash:hashPin(pin, sel) }, pinProvisoire:false }));
    this.action(st, 'Code administrateur refait (code oublié), vérifié par le compte de gestion ' + compte);
    return { ok:true, nom:st.nom, id:st.id };
  }
  /* L'employé choisit son propre code (obligatoire après un code provisoire) */
  changerPin(moi, x){
    const st = this.s.get('staff', moi.id);
    if(!st.pinProvisoire) this.verifierPin(moi.id, x.ancien);
    const pin = String(x.pin || '');
    if(!/^\d{4,6}$/.test(pin)) err('Le code PIN doit avoir 4 à 6 chiffres');
    if(['0000', '1234', '000000', '123456', '1111'].includes(pin)) err('Code trop facile : choisissez-en un autre');
    if(!this.pinLibre(pin, st.id)) err('Ce code est déjà pris : choisissez-en un autre');
    const sel = rid(8);
    this.s.set('staff', st.id, Object.assign({}, st, { pin:{ sel, hash:hashPin(pin, sel) }, pinProvisoire:false }));
    this.action(st, 'A changé son code PIN');
    return this.moiPublic(this.s.get('staff', st.id));
  }

  /* ---------------- Carte ---------------- */
  /* lot 6 (E2-A 4) : toute modification de la carte est écrite au journal, un champ par ligne, avec la valeur avant et après */
  journalCarte(moi, quoi, avant, apres, extra){
    const court = (v)=>{ if(v === undefined || v === null || v === '') return '(vide)'; const t = typeof v === 'string' ? v : JSON.stringify(v); return t.length > 1000 ? t.slice(0, 1000) + '…' : t; };
    this.action(moi, quoi, Object.assign({ type:'carte', avant:court(avant), apres:court(apres) }, extra || {}));
  }
  journalDiff(moi, sujet, old, v, champs, extra){
    for(const [k, lib] of Object.entries(champs)){
      if(JSON.stringify(old[k] === undefined ? null : old[k]) === JSON.stringify(v[k] === undefined ? null : v[k])) continue;
      this.journalCarte(moi, sujet + ' : ' + lib + ' modifié', old[k], v[k], Object.assign({ cle:k }, extra || {}));
    }
  }
  carte(){ return { cats:this.s.liste('cats').sort((a, b)=>a.ordre - b.ordre), arts:this.s.liste('arts').sort((a, b)=>a.ordre - b.ordre) }; }
  enregistrerCat(moi, x){
    this.exiger(moi, 'carte');
    const id = x.id || 'c-' + rid(3);
    const old = this.s.get('cats', id) || {};
    const v = Object.assign({}, old, { id, nom:txt(x.nom, 40) || err('Nom obligatoire'), nom_ar:txt(x.nom_ar, 40), nom_en:txt(x.nom_en, 40), poste:txt(x.poste, 20), ordre:entier(x.ordre),
      emb:this.embDe(x.emb), boisson:!!x.boisson, icone:txt(x.icone, 8) });
    if(!old.id) this.journalCarte(moi, 'Carte : catégorie créée — ' + v.nom, null, v, { cat:id });
    else this.journalDiff(moi, 'Carte : catégorie ' + v.nom, old, v, CHAMPS_CAT, { cat:id });
    this.s.set('cats', id, v); this.diffuser('carte', this.carte()); this.syncCarte(); return v;
  }
  embDe(l){ return (Array.isArray(l) ? l : []).map(e=>({ id:txt(e.id, 20), q:Math.max(0, Number(e.q) || 0) })).filter(e=>e.id && e.q); }
  supprimerCat(moi, id){
    this.exiger(moi, 'carte');
    if(this.s.liste('arts').some(a=>a.cat === id && !a.supprime)) err('Catégorie non vide : déplacez ou supprimez d\'abord ses plats');
    const old = this.s.get('cats', id);
    if(old) this.journalCarte(moi, 'Carte : catégorie supprimée — ' + old.nom, old, null, { cat:id });
    this.s.del('cats', id); this.diffuser('carte', this.carte()); this.syncCarte();
  }
  enregistrerArt(moi, x){
    this.exiger(moi, 'carte');
    const id = x.id || 'a-' + rid(4);
    const old = this.s.get('arts', id) || {};
    if(!this.s.get('cats', x.cat)) err('Catégorie inconnue');
    const options = (x.options || []).map(g=>({ titre:txt(g.titre, 40), titre_ar:txt(g.titre_ar, 40), multi:!!g.multi, oblig:!!g.oblig,
      choix:(g.choix || []).map(c=>({ n:txt(c.n, 60), n_ar:txt(c.n_ar, 60), sup:entier(c.sup) })).filter(c=>c.n) })).filter(g=>g.choix.length);
    const formule = (x.formule || []).map(g=>({ titre:txt(g.titre, 40),
      choix:(g.choix || []).map(c=>({ n:txt(c.n, 80), poste:txt(c.poste, 20) })).filter(c=>c.n) })).filter(g=>g.choix.length);
    const v = Object.assign({}, old, { id, nom:txt(x.nom, 60) || err('Nom obligatoire'), nom_ar:txt(x.nom_ar, 60), nom_en:txt(x.nom_en, 60),
      desc:txt(x.desc, 200), desc_ar:txt(x.desc_ar, 200), desc_en:txt(x.desc_en, 200),
      cat:x.cat, prix:Math.max(0, entier(x.prix)), poste:txt(x.poste, 20), ordre:entier(x.ordre), actif:x.actif !== false, epuise:!!x.epuise, options, formule,
      allergenes:(x.allergenes || []).filter(a=>ALLERGENES[a]), prep:Math.max(0, entier(x.prep)), emb:this.embDe(x.emb),
      enLigne:x.enLigne !== false, favori:!!x.favori,
      stock:x.stock === '' || x.stock == null ? null : Math.max(0, entier(x.stock)),
      majLe:nowISO(), majPar:moi.nom });
    if(old.prix != null && old.prix !== v.prix){ v.prixAnciens = (old.prixAnciens || []).concat([{ prix:old.prix, jusqu:nowISO() }]).slice(-20); this.action(moi, 'Prix de ' + v.nom + ' : ' + money(old.prix) + ' → ' + money(v.prix), { type:'carte', cle:'prix', avant:String(old.prix), apres:String(v.prix), art:id }); }
    if(!old.id) this.journalCarte(moi, 'Carte : plat créé — ' + v.nom + ' (' + money(v.prix) + ')', null, v, { art:id });
    else {
      if(old.actif !== false && v.actif === false) this.journalCarte(moi, 'Carte : plat retiré de la vente — ' + v.nom, 'en vente', 'retiré', { art:id, cle:'actif' });
      else if(old.actif === false && v.actif !== false) this.journalCarte(moi, 'Carte : plat réactivé — ' + v.nom, 'retiré', 'en vente', { art:id, cle:'actif' });
      this.journalDiff(moi, 'Carte : ' + v.nom, old, v, CHAMPS_ART, { art:id });
    }
    this.s.set('arts', id, v); this.diffuser('carte', this.carte()); this.syncCarte(); return v;
  }
  /* Photo d'un plat (prise à la tablette ou choisie sur le PC) : fichier JPEG dans donnees/photos */
  photoArt(moi, x){
    this.exiger(moi, 'carte');
    const a = this.s.get('arts', x.id) || err('Plat inconnu');
    const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(String(x.image || ''));
    if(!x.retirer && !m) err('Image illisible');
    const dir = path.join(this.s.dossier, 'photos'); fs.mkdirSync(dir, { recursive:true });
    const f = path.join(dir, a.id + '.jpg');
    this.journalCarte(moi, 'Carte : photo ' + (x.retirer ? 'retirée' : (a.photo ? 'changée' : 'ajoutée')) + ' — ' + a.nom, a.photo ? 'photo' : null, x.retirer ? null : 'photo', { art:a.id, cle:'photo' });
    if(x.retirer){ try{ fs.unlinkSync(f); }catch(e){} this.s.set('arts', a.id, Object.assign({}, a, { photo:null })); }
    else {
      const buf = Buffer.from(m[2], 'base64'); if(buf.length > 1.5e6) err('Photo trop lourde');
      fs.writeFileSync(f, buf);
      this.s.set('arts', a.id, Object.assign({}, a, { photo:Date.now().toString(36) }));
    }
    this.diffuser('carte', this.carte());
    return this.s.get('arts', a.id);
  }
  epuise(moi, id, val){
    this.exiger(moi, 'epuise');
    const a = this.s.get('arts', id) || err('Plat inconnu');
    const v = Object.assign({}, a, { epuise:!!val });
    if(!val && v.stock === 0) v.stock = null;   // remis en vente : on oublie le compteur
    this.s.set('arts', id, v);
    this.action(moi, (val ? 'Épuisé : ' : 'De nouveau disponible : ') + a.nom);
    this.diffuser('carte', this.carte()); this.syncCarte();
  }
  /* Portions restantes du jour (« il reste 6 saumons ») : quand on arrive à 0, le plat devient épuisé partout */
  stockArt(moi, id, n){
    this.exiger(moi, 'epuise');
    const a = this.s.get('arts', id) || err('Plat inconnu');
    const stock = n === '' || n == null ? null : Math.max(0, entier(n));
    this.s.set('arts', id, Object.assign({}, a, { stock, epuise:stock === 0 ? true : (stock > 0 ? false : a.epuise) }));
    this.diffuser('carte', this.carte());
  }
  supprimerArt(moi, id){
    this.exiger(moi, 'carte');
    const a = this.s.get('arts', id) || err('Plat inconnu');
    this.s.set('arts', id, Object.assign({}, a, { actif:false, supprime:true }));   // gardé pour l'historique des ventes
    this.journalCarte(moi, 'Carte : plat retiré (gardé pour l\'historique) — ' + a.nom, a.supprime ? 'retiré' : (a.actif === false ? 'hors vente' : 'en vente'), 'retiré', { art:id, cle:'supprime' });
    this.diffuser('carte', this.carte()); this.syncCarte();
  }
  posteDe(art){ if(art.poste) return art.poste; const c = this.s.get('cats', art.cat); return c ? c.poste : ''; }
  /* L'équipe (liste unique des employés, fiche du logiciel) envoyée à Firebase : planning, RH, HACCP de la gestion la lisent */
  syncEquipe(){
    this.versSync('pos_staff', 'equipe', { liste:this.s.liste('staff').map(st=>({ id:st.id, nom:st.nom, role:st.role, poste:st.poste || '', actif:st.actif !== false,
      tel:st.tel || '', empCode:(st.gest || {}).empCode || '', compte:(st.gest || {}).compte || '' })), maj:nowISO() });
  }
  syncCarte(){ this.versSync('pos_carte', 'carte', { cats:this.s.liste('cats'), arts:this.s.liste('arts').filter(a=>!a.supprime).map(a=>{ const b = Object.assign({}, a); delete b.prixAnciens; return b; }), maj:nowISO() }); }

  /* Prix du moment : plat du jour, puis happy hour */
  prixDuMoment(a, d){
    d = d || new Date();
    const pj = this.cfg().platDuJour;
    if(pj && pj.art === a.id && pj.jour === this.jourCourant() && pj.prix > 0) return { prix:pj.prix, promo:'Plat du jour' };
    const hh = this.happyHourActif(a, d);
    if(hh) return { prix:Math.round(a.prix * (100 - hh.pct) / 100), promo:hh.nom || 'Happy hour' };
    return { prix:a.prix, promo:'' };
  }
  happyHourActif(a, d){
    d = d || new Date();
    const m = d.getHours() * 60 + d.getMinutes();
    for(const h of this.cfg().happyHours || []){
      if(!h.actif || !(h.pct > 0)) continue;
      if(h.jours && h.jours.length && !h.jours.includes(d.getDay())) continue;
      const a1 = minutesHHMM(h.debut), a2 = minutesHHMM(h.fin); if(a1 == null || a2 == null) continue;
      if(!(a1 <= a2 ? m >= a1 && m < a2 : m >= a1 || m < a2)) continue;
      if((h.cats || []).length && !h.cats.includes(a.cat) && !(h.arts || []).includes(a.id)) continue;
      return h;
    }
    return null;
  }

  /* ---------------- Réglages ---------------- */
  enregistrerCfg(moi, x){
    this.exigerPourCfg(moi, x);   // lot 2 : chaque réglage demande son propre droit (carte, réglages, sauvegardes ; qui voit quoi : gérant)
    const c = Object.assign({}, this.cfg());
    if(x.resto) c.resto = { nom:txt(x.resto.nom, 60), adresse:txt(x.resto.adresse, 120), tel:txt(x.resto.tel, 40), pied:txt(x.resto.pied, 200), pied_ar:txt(x.resto.pied_ar, 200),
      nif:txt(x.resto.nif, 30), rc:txt(x.resto.rc, 30), ai:txt(x.resto.ai, 30), nis:txt(x.resto.nis, 30) };
    if(x.theme) c.theme = { logo:String(x.theme.logo || '').slice(0, 400000) };
    if(x.postes) c.postes = x.postes.map(p=>({ id:txt(p.id, 20), nom:txt(p.nom, 30), nom_ar:txt(p.nom_ar, 30), delai:Math.max(1, entier(p.delai) || 10) })).filter(p=>p.id);
    if(x.imprimantes) c.imprimantes = x.imprimantes.map(p=>({ id:txt(p.id, 20) || 'i-' + rid(3), nom:txt(p.nom, 30), type:p.type === 'windows' ? 'windows' : 'reseau', nomWindows:txt(p.nomWindows, 120), ip:txt(p.ip, 40), port:entier(p.port) || 9100,
      largeur:[32, 42, 48].includes(entier(p.largeur)) ? entier(p.largeur) : 48, roles:(p.roles || []).map(r=>txt(r, 20)), arabe:!!p.arabe }));
    if(x.bonsPapier) c.bonsPapier = x.bonsPapier;
    for(const k of ['fraisLivraison', 'remiseMax', 'coupureHeure', 'quotaPersonnel']) if(x[k] != null) c[k] = Math.max(0, entier(x[k]));
    for(const k of ['ticketAuto', 'tiroirAuto', 'alerteRetard']) if(x[k] != null) c[k] = !!x[k];
    if(x.delais) c.delais = this.lireReglagesDelais(x.delais);   // lot 4 : gérant seul (exigerPourCfg)
    if(x.cumulPromos) c.cumulPromos = { code:!!x.cumulPromos.code, manuelle:!!x.cumulPromos.manuelle, points:!!x.cumulPromos.points };   // lot 6 : gérant seul (exigerPourCfg)
    if(x.seuilEcart != null) c.seuilEcart = Math.max(1, entier(x.seuilEcart));   // lot 3 : gérant seul (exigerPourCfg)
    if(x.ticketLangue) c.ticketLangue = ['fr', 'ar', 'fr+ar'].includes(x.ticketLangue) ? x.ticketLangue : 'fr';
    if(x.notesRapides) c.notesRapides = x.notesRapides.map(n=>txt(n, 40)).filter(Boolean).slice(0, 30);
    if(x.checklist) c.checklist = x.checklist.map(n=>txt(n, 80)).filter(Boolean).slice(0, 30);
    if(x.frigos) c.frigos = x.frigos.map(f=>({ nom:txt(f.nom, 40), min:Number(f.min) || 0, max:Number(f.max) || 0 })).filter(f=>f.nom);
    if(x.emballages) c.emballages = x.emballages.map(e=>({ id:txt(e.id, 20) || 'e' + rid(2), nom:txt(e.nom, 40) })).filter(e=>e.nom);
    if(x.zones) c.zones = x.zones.map(z=>({ id:txt(z.id, 20) || 'z' + rid(2), nom:txt(z.nom, 40), prix:Math.max(0, entier(z.prix)), delai:Math.max(0, entier(z.delai)) })).filter(z=>z.nom);
    if(x.happyHours) c.happyHours = x.happyHours.map(h=>({ id:txt(h.id, 20) || 'h' + rid(2), nom:txt(h.nom, 40), debut:txt(h.debut, 5), fin:txt(h.fin, 5), pct:Math.min(90, Math.max(0, entier(h.pct))),
      jours:(h.jours || []).map(entier).filter(j=>j >= 0 && j <= 6), cats:(h.cats || []).map(v=>txt(v, 40)), arts:(h.arts || []).map(v=>txt(v, 40)), actif:h.actif !== false }));
    if(x.platDuJour !== undefined) c.platDuJour = x.platDuJour && x.platDuJour.art ? { art:txt(x.platDuJour.art, 40), prix:Math.max(0, entier(x.platDuJour.prix)), jour:this.jourCourant() } : null;
    if(x.lectureRoles) c.lectureRoles = this.enregistrerLectureRoles(moi, x.lectureRoles);
    if(x.objectifs) { c.objectifs = {}; for(let j = 0; j < 7; j++) c.objectifs[j] = Math.max(0, entier(x.objectifs[j])); }
    if(x.fidelite) c.fidelite = { actif:!!x.fidelite.actif, daParPoint:Math.max(1, entier(x.fidelite.daParPoint) || 100), seuil:Math.max(1, entier(x.fidelite.seuil) || 100), valeur:Math.max(0, entier(x.fidelite.valeur)) };
    if(x.enligne){ const e = x.enligne, ok = (v, d)=>['direct', 'validation', 'appel'].includes(v) ? v : d;
      c.enligne = Object.assign({}, c.enligne, { tablette:ok(e.tablette, c.enligne.tablette), qr:ok(e.qr, c.enligne.qr), site:ok(e.site, c.enligne.site), messageFerme:txt(e.messageFerme, 120) || c.enligne.messageFerme }); }
    if(x.dossierSauvegarde != null) c.dossierSauvegarde = txt(x.dossierSauvegarde, 200);
    if(x.sync){ c.sync = Object.assign({}, c.sync, { actif:!!x.sync.actif, apiKey:txt(x.sync.apiKey, 80), email:txt(x.sync.email, 80), projet:txt(x.sync.projet, 60) || 'allo-sushi-project' }); if(x.sync.motdepasse) this.secrets.set('syncMotdepasse', String(x.sync.motdepasse)); delete c.sync.motdepasse; }
    this.ecrireCfg(c, moi);
    if(x.sync && x.sync.motdepasse) this.action(moi, 'Mot de passe Firebase de la caisse changé');
    this.diffuser('cfg', (m)=>this.cfgPour(m));
    if(x.platDuJour !== undefined || x.happyHours) this.diffuser('carte', this.carte());
    if(x.enligne) this.syncEnLigne && this.syncEnLigne();
    return this.cfgPour(moi);
  }
  cfgPublic(){
    const c = JSON.parse(JSON.stringify(this.cfg()));
    if(c.sync){ c.sync.aMotdepasse = !!this.secrets.get('syncMotdepasse'); delete c.sync.motdepasse; }
    c.pauses = this.pauses ? this.pauses() : {};
    return c;
  }

  /* ---------------- Commandes ---------------- */
  cmd(id){ return this.s.get('cmd', id) || err('Commande introuvable', 404); }
  cmdsActives(){
    const j = this.jourCourant();
    return this.s.liste('cmd').filter(c=>c.jour === j || c.statut === 'ouverte' || c.statut === 'a_valider' || (c.statut === 'payee' && !c.sortie && c.lignes.some(l=>l.statut === 'envoye')));
  }
  sauver(c){
    c.maj = nowISO();
    c.total = this.total(c);
    c.valRemise = this.valeurRemise(c);   // lot 6 : la remise calculée par le serveur (hors plats en promotion quand il n'y a pas de cumul)
    c.paye = c.paiements.reduce((s, p)=>s + p.montant, 0);
    c.suite = c.lignes.filter(l=>l.statut === 'brouillon' && l.tenir).map(l=>l.qte + ' ' + l.nom).join(', ');
    this.s.set('cmd', c.id, c);
    // lot 2 : une commande terminée n'est envoyée qu'aux appareils qui ont le droit de la voir ; les autres la retirent de leur écran
    this.diffuser('cmd', (m)=>this.cmdVisible(m, c) ? c : null);
    this.diffuser('cmdSupprimee', (m)=>this.cmdVisible(m, c) ? null : { id:c.id });
    if(c.statut !== 'ouverte' && c.statut !== 'a_valider') this.versSync('pos_commandes', c.id, c);
    if(c.source === 'site' && this.suiviEnLigne) this.suiviEnLigne(c);
    if(c.livreurId && c.sortie) this.syncLivreur(c.livreurId);   // téléphone du livreur à jour
    return c;
  }
  sousTotal(c){ return c.lignes.filter(l=>l.statut !== 'annule' && !l.offert).reduce((s, l)=>s + l.prix * l.qte, 0); }
  /* lot 6 (G3) : plats déjà en promotion (happy hour, plat du jour, « prêt tout de suite » vendu avec remise) */
  enPromo(l){ return !!(l.promo || l.remisePDS); }
  sousTotalHorsPromo(c){ return c.lignes.filter(l=>l.statut !== 'annule' && !l.offert && !this.enPromo(l)).reduce((s, l)=>s + l.prix * l.qte, 0); }
  /* Base d'une remise de commande (code promo, remise manuelle, points) selon la règle de cumul du gérant (G3).
     Sans cumul, la remise ne porte jamais sur un plat déjà en promotion. Refusée s'il ne reste rien à remettre. */
  baseRemise(c, sorte){
    const cumul = !!(this.cfg().cumulPromos || {})[sorte];
    const st = this.sousTotal(c);
    if(cumul) return { cumul:true, base:st };
    const base = this.sousTotalHorsPromo(c);
    if(st > 0 && base <= 0) err('Pas de cumul des promotions : tous les plats de cette commande sont déjà en promotion (happy hour ou plat du jour). Le gérant peut autoriser le cumul dans Promotions.');
    return { cumul:false, base };
  }
  valeurRemise(c){
    if(!c.remise) return 0;
    // une remise posée sans cumul (lot 6) ne porte que sur les plats hors promotion ; les anciennes remises gardent leur calcul d'origine
    const st = c.remise.surPromos === false ? this.sousTotalHorsPromo(c) : this.sousTotal(c);
    return Math.min(st, c.remise.type === 'pct' ? Math.round(st * c.remise.val / 100) : c.remise.val);
  }
  total(c){
    if(c.nature && c.nature !== 'normal') return 0;
    return Math.max(0, this.sousTotal(c) - this.valeurRemise(c) + (c.type === 'livraison' ? entier(c.fraisLivraison) : 0));
  }
  resteAPayer(c){ return this.total(c) - c.paiements.reduce((s, p)=>s + p.montant, 0); }
  prochainNum(jour){
    const k = this.s.get('compteurs', jour) || { n:0 };
    const n = k.n + 1; this.s.set('compteurs', jour, { n });
    return n;
  }
  cmdOuverteSurTable(t, sauf){
    return this.s.liste('cmd').find(c=>c.id !== sauf && (c.statut === 'ouverte' || c.statut === 'a_valider') && c.type === 'salle' && (c.tables || [c.table]).includes(t));
  }
  creerCmd(moi, x){
    if(moi) this.exiger(moi, 'commande');
    const type = TYPES[x.type] ? x.type : 'salle';
    const table = type === 'salle' ? txt(x.table, 20) : '';
    if(type === 'salle' && !table) err('Choisissez une table');
    if(table){ const deja = this.cmdOuverteSurTable(table); if(deja && !x.forcer) return deja; }
    const jour = this.jourCourant();
    const zone = type === 'livraison' ? (this.cfg().zones || []).find(z=>z.id === x.zone) : null;
    const c = { id:'c' + Date.now().toString(36) + rid(2), num:this.prochainNum(jour), jour, type, table, tables:table ? [table] : [], couverts:entier(x.couverts) || null,
      nature:'normal', client:this.clientDe(x.client), livreur:'', zone:zone ? zone.id : '', note:txt(x.note, 200), allergie:txt(x.allergie, 120),
      fraisLivraison:type === 'livraison' ? (zone ? zone.prix : entier(this.cfg().fraisLivraison)) : 0,
      source:SOURCES[x.source] ? x.source : 'caisse', formation:!!(moi && moi.formation),
      creePar:moi ? moi.id : '', creeParNom:moi ? moi.nom : (SOURCES[x.source] || 'Client'), serveur:moi ? moi.nom : '', serveurId:moi ? moi.id : '',
      creeLe:nowISO(), lignes:[], envois:0, remise:null, paiements:[], statut:x.statut === 'a_valider' ? 'a_valider' : 'ouverte', historique:[] };
    if(c.client && c.client.allergie && !c.allergie) c.allergie = c.client.allergie;
    if(x.programmee) this.programmer(c, x.programmee);
    return this.sauver(c);
  }
  programmer(c, quand){
    if(!quand){ c.programmee = null; return; }
    const d = Date.parse(quand); if(!isFinite(d)) err('Heure programmée illisible');
    if(d < Date.now() - 60000) err('L\'heure programmée est déjà passée');
    c.programmee = new Date(d).toISOString(); c.pretPour = c.programmee;
  }
  clientDe(x){
    if(!x) return null;
    const tel = telPropre(x.tel);
    const v = { tel, nom:txt(x.nom, 60), adresse:txt(x.adresse, 200) };
    if(!v.tel && !v.nom && !v.adresse) return null;
    if(tel){
      const old = this.s.get('clients', tel) || { tel, creeLe:nowISO(), credit:{ plafond:0, solde:0 }, nb:0, points:0 };
      this.s.set('clients', tel, Object.assign({}, old, { nom:v.nom || old.nom || '', adresse:v.adresse || old.adresse || '', vuLe:nowISO() }));
      const cl = this.s.get('clients', tel);
      if(cl.allergie) v.allergie = cl.allergie;
      if(cl.notes) v.notes = cl.notes;
      if(cl.entreprise) v.entreprise = cl.entreprise.nom || '';
      const d = new Date();
      if(cl.naissance && cl.naissance === String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')) v.anniv = true;   // 🎂 c'est son anniversaire aujourd'hui
    }
    return v;
  }
  ouverte(c){ if(c.statut !== 'ouverte' && c.statut !== 'a_valider') err('Cette commande est déjà ' + (c.statut === 'payee' ? 'payée' : 'annulée')); this.exigerModifiable(c); }
  trace(c, moi, quoi){ c.historique = (c.historique || []).concat([{ le:nowISO(), par:moi ? moi.nom : 'Client', quoi }]).slice(-200); }

  majCmd(moi, x){
    this.exiger(moi, 'commande');
    const c = this.cmd(x.id); this.ouverte(c);
    const avant = { type:c.type, table:c.table, allergie:c.allergie || '', note:c.note || '' };   // lot 5 : modification après envoi → bandeau en cuisine
    if(x.type && TYPES[x.type] && x.type !== c.type){
      c.type = x.type; this.trace(c, moi, 'Type → ' + TYPES[c.type]);
      if(c.type !== 'salle'){ c.table = ''; c.tables = []; }
      c.fraisLivraison = c.type === 'livraison' ? this.tarifLivraison(c) : 0;   // lot 6 : toujours le tarif ; un changement passe par un responsable
      c.fraisModif = null;
    }
    if(x.table != null && c.type === 'salle'){
      const t = txt(x.table, 20);
      if(t && t !== c.table){
        if(this.cmdOuverteSurTable(t, c.id)) err('La table ' + t + ' a déjà une commande ouverte');
        this.trace(c, moi, 'Table ' + (c.table || '-') + ' → ' + t); c.table = t; c.tables = [t];
      }
    }
    if(c.type === 'salle' && !c.table) err('Choisissez une table');
    if(x.couverts != null) c.couverts = entier(x.couverts) || null;
    if(x.client !== undefined){ c.client = this.clientDe(x.client); if(c.client && c.client.allergie && !c.allergie) c.allergie = c.client.allergie; }
    if(x.allergie != null){ c.allergie = txt(x.allergie, 120); }
    if(x.livreur != null) c.livreur = txt(x.livreur, 40);
    if(x.note != null) c.note = txt(x.note, 200);
    if(x.paieAvec != null) c.paieAvec = Math.max(0, entier(x.paieAvec)) || null;
    if(x.emporterEmb != null) c.sansEmballage = !x.emporterEmb;
    if(x.zone != null && c.type === 'livraison' && x.zone !== c.zone){
      const z = (this.cfg().zones || []).find(v=>v.id === x.zone); c.zone = z ? z.id : '';
      if(c.fraisModif) this.trace(c, moi, 'Zone changée : frais offerts ou changés annulés, retour au tarif');
      c.fraisLivraison = this.tarifLivraison(c); c.fraisModif = null;
    }
    if(x.fraisLivraison != null && c.type === 'livraison' && Math.max(0, entier(x.fraisLivraison)) !== entier(c.fraisLivraison)) this.changerFrais(moi, c, x);
    if(x.programmee !== undefined) this.programmer(c, x.programmee);
    if(x.pretPour !== undefined){
      // lot 4 : une fois promise, l'heure ne s'écrase plus ; un changement devient un nouveau délai, daté
      if(c.promis && x.pretPour){ const h = new Date(x.pretPour).toISOString(); c.delais = (c.delais || []).concat([{ heure:new Date(Date.parse(h) + (c.promis.trajet || 0) * 60000).toISOString(), le:nowISO(), par:moi.nom, motif:txt(x.motif, 120) }]); c.pretPour = h; c.retard = null; this.trace(c, moi, 'Nouveau délai : prête vers ' + heure(h)); }
      else if(!c.promis) c.pretPour = x.pretPour ? new Date(x.pretPour).toISOString() : null;
    }
    if(x.serveur){ const s = this.s.get('staff', x.serveur); if(s){ this.trace(c, moi, 'Serveur ' + c.serveur + ' → ' + s.nom); c.serveur = s.nom; c.serveurId = s.id; } }
    if(x.additionDemandee != null) c.additionDemandee = !!x.additionDemandee;
    if(x.nature && NATURES[x.nature] && x.nature !== c.nature){
      if(x.nature !== 'normal'){
        const resp = this.exigerOuAccord(moi, 'offrir', x.accord);
        c.natureMotif = txt(x.motif, 120); if(!c.natureMotif) err('Raison obligatoire');
        c.natureAccord = resp ? resp.nom : moi.nom;
        if(x.nature === 'personnel') this.repasCommande(moi, c, x);   // lot 6 : employé choisi dans la liste, limite par employé et par service
        this.action(moi, NATURES[x.nature] + ' — commande n°' + c.num + ' : ' + c.natureMotif, { accord:c.natureAccord, cmd:c.id });
      }
      if(x.nature !== 'personnel'){ c.naturePourId = ''; if(c.nature === 'personnel') c.naturePour = ''; }
      this.trace(c, moi, 'Nature → ' + NATURES[x.nature]); c.nature = x.nature;
    }
    this.sauver(c);
    // lot 5 : changement de canal, de table, d'allergie ou de note alors que des plats sont en cuisine
    const chg = [];
    if(avant.type !== c.type) chg.push((TYPES[c.type] || c.type).toUpperCase());
    if(avant.table !== c.table && c.type === 'salle' && avant.type === 'salle') chg.push('TABLE ' + (avant.table || '-') + ' → ' + c.table);
    if(avant.allergie !== (c.allergie || '')) chg.push('ALLERGIE : ' + (c.allergie || 'aucune'));
    if(avant.note !== (c.note || '')) chg.push('NOTE : ' + (c.note || '—'));
    if(chg.length) this.signalerCuisine(c, moi, 'modification', 'MODIFIÉ : ' + chg.join(' · '), this.postesDe(c.lignes.filter(l=>l.statut === 'envoye')));
    return c;
  }

  /* lot 6 : tarif de livraison de la commande (zone, sinon frais par défaut) */
  tarifLivraison(c){ const z = c.zone && (this.cfg().zones || []).find(v=>v.id === c.zone); return z ? entier(z.prix) : entier(this.cfg().fraisLivraison); }
  /* lot 6 (décision E2 §11.1) : frais de livraison offerts ou changés au cas par cas — responsable (ou son code), motif obligatoire,
     journalisés et comptés au rapport de clôture ; le caissier ne peut plus les changer seul. L'accord du gérant à distance viendra avec le lot 20. */
  changerFrais(moi, c, x){
    const frais = Math.max(0, entier(x.fraisLivraison)), avant = entier(c.fraisLivraison), tarif = this.tarifLivraison(c);
    const motif = txt(x.motifFrais, 120); if(!motif) err('Raison obligatoire pour changer les frais de livraison');
    const resp = this.exigerOuAccord(moi, 'fraisLivraison', x.accord);
    const accord = resp ? resp.nom : moi.nom;
    c.fraisLivraison = frais;
    c.fraisModif = frais === tarif ? null : { tarif, frais, motif, par:moi.nom, accord, le:nowISO() };
    const quoi = 'Frais de livraison n°' + c.num + ' : ' + money(avant) + ' → ' + money(frais) + (frais === 0 ? ' (offerts)' : '') + ' — tarif ' + money(tarif) + ' — ' + motif;
    this.trace(c, moi, quoi);
    this.action(moi, quoi, { type:'fraisLivraison', accord, montant:tarif - frais, cmd:c.id, avant:String(avant), apres:String(frais) });
  }

  /* Ajout de plats : { art, qte, opts:[indices par groupe], choix:[indice par groupe de formule], note, tenir } */
  ajouterLignes(moi, id, items, parClient){
    if(moi) this.exiger(moi, 'commande');
    const c = this.cmd(id); this.ouverte(c);
    for(const it of items || []){
      const a = this.s.get('arts', it.art);
      if(!a || a.supprime || a.actif === false) err('Plat introuvable');
      if(a.epuise) err(a.nom + ' est épuisé');
      if(parClient && a.enLigne === false) err(a.nom + ' n\'est pas disponible ici');
      const qte = Math.max(1, Math.min(99, entier(it.qte) || 1));
      if(a.stock != null && a.stock < qte + this.qteEnAttente(a.id)) err(a.nom + ' : il ne reste que ' + Math.max(0, a.stock - this.qteEnAttente(a.id)) + ' portion(s)');
      const opts = [];
      (a.options || []).forEach((g, gi)=>{
        const sel = (it.opts && it.opts[gi]) || [];
        const idx = (Array.isArray(sel) ? sel : [sel]).map(entier).filter(i=>i >= 0 && i < g.choix.length);
        if(g.oblig && !idx.length) err(a.nom + ' : choisir « ' + g.titre + ' »');
        for(const i of (g.multi ? idx : idx.slice(0, 1))) opts.push({ n:g.choix[i].n, n_ar:g.choix[i].n_ar || '', sup:g.choix[i].sup || 0 });
      });
      const poste = this.posteDe(a);
      let parts;
      if(a.formule && a.formule.length){
        parts = a.formule.map((g, gi)=>{
          const i = Math.max(0, Math.min(g.choix.length - 1, entier(it.choix && it.choix[gi])));
          const ch = g.choix[i];
          return { n:ch.n, poste:ch.poste === undefined ? poste : ch.poste, statut:'attente' };
        }).filter(p=>p.poste);   // « Sans mojito » : rien à préparer
      } else parts = [{ n:a.nom, poste, statut:'attente' }];
      const pm = this.prixDuMoment(a);
      const prix = pm.prix + opts.reduce((s, o)=>s + o.sup, 0);
      const note = txt(it.note, 120);
      const tenir = !!it.tenir;
      const pareille = c.lignes.find(l=>l.statut === 'brouillon' && l.art === a.id && !!l.tenir === tenir && l.prix === prix && !l.opts.length && !opts.length && !l.note && !note && JSON.stringify(l.parts) === JSON.stringify(parts));
      if(pareille){ pareille.qte = Math.min(99, pareille.qte + qte); continue; }   // même plat simple : on augmente la quantité
      c.lignes.push({ id:'l' + rid(4), art:a.id, nom:a.nom, nom_ar:a.nom_ar || '', cat:a.cat, prix, prixCarte:a.prix, promo:pm.promo, qte, opts, parts,
        choixTxt:(a.formule && a.formule.length > 1) ? parts.map(p=>p.n) : [], note, tenir, statut:'brouillon', ajoutePar:moi ? moi.nom : 'Client', ajouteLe:nowISO(),
        allergenes:a.allergenes || [], prep:a.prep || 0 });
    }
    return this.sauver(c);
  }
  /* quantité déjà dans des paniers non envoyés (pour le compteur de portions) */
  qteEnAttente(artId){ let n = 0; for(const c of this.s.liste('cmd')) if(c.statut === 'ouverte' || c.statut === 'a_valider') for(const l of c.lignes) if(l.art === artId && l.statut === 'brouillon') n += l.qte; return n; }
  /* Modifier ou retirer une ligne pas encore envoyée */
  majLigne(moi, id, lid, x){
    this.exiger(moi, 'commande');
    const c = this.cmd(id); this.ouverte(c);
    const i = c.lignes.findIndex(l=>l.id === lid); if(i < 0) err('Ligne introuvable');
    const l = c.lignes[i];
    if(l.statut !== 'brouillon') err('Déjà envoyé en cuisine : utilisez « Annuler le plat »');
    if(x.supprimer || (x.qte != null && entier(x.qte) <= 0)) c.lignes.splice(i, 1);
    else { if(x.qte != null) l.qte = Math.min(99, entier(x.qte)); if(x.note != null) l.note = txt(x.note, 120); if(x.tenir != null) l.tenir = !!x.tenir; }
    return this.sauver(c);
  }
  /* Envoi en cuisine. Les plats « à suivre » (tenir) restent en attente, sauf si on envoie la suite (x.suite). */
  envoyer(moi, id, x){
    x = x || {};
    if(moi) this.exiger(moi, 'commande');
    const c = this.cmd(id); this.ouverte(c);
    if(c.statut === 'a_valider') err('Commande pas encore validée');
    const nouv = c.lignes.filter(l=>l.statut === 'brouillon' && (x.suite || x.tout ? true : !l.tenir) && (!x.lignes || x.lignes.includes(l.id)));
    if(!nouv.length) return c;
    if(c.programmee && Date.parse(c.programmee) - Date.now() > this.delaiPrep(c) * 60000 + 60000 && !x.maintenant){
      this.trace(c, moi, 'Commande programmée : envoi automatique en cuisine à l\'heure');
      for(const l of nouv) l.auto = true;
      return this.sauver(c);
    }
    c.envois = (c.envois || 0) + 1;
    const le = nowISO();
    for(const l of nouv){ l.statut = 'envoye'; l.envoi = c.envois; l.envoyeLe = le; l.envoyePar = moi ? moi.nom : 'Client'; l.tenir = false; delete l.auto; }
    c.sortie = null;   // un nouvel envoi rouvre le suivi au passe
    this.planifierEnvoi(c, nouv, moi);   // lot 4 : heure cible, départ décalé, heure promise figée (jamais écrasée par une suite)
    this.trace(c, moi, (c.envois > 1 ? 'Suite' : 'Envoi') + ' n°' + c.envois + ' en cuisine (' + nouv.length + ' plat(s))');
    this.decompterStock(nouv);
    if(this.repartir) this.repartir(c, nouv);
    this.sauver(c);
    this.imprimer('cuisine', { cmd:c, lignes:nouv, envoi:c.envois });
    this.diffuser('envoi', { id:c.id, num:c.num, table:c.table, postes:[...new Set(nouv.flatMap(l=>l.parts.map(p=>p.poste)))] });
    this.diffuserDelais();
    return c;
  }
  decompterStock(lignes){
    for(const l of lignes){
      const a = this.s.get('arts', l.art);
      if(!a || a.stock == null) continue;
      const stock = Math.max(0, a.stock - l.qte);
      this.s.set('arts', a.id, Object.assign({}, a, { stock, epuise:stock === 0 ? true : a.epuise }));
      if(stock === 0) this.action(null, 'Épuisé automatiquement (portions à zéro) : ' + a.nom);
      this.diffuser('carte', this.carte());
    }
  }
  /* Temps de cuisine d'une commande (lot 4 : calcul sans plafond de m-delais, sans le trajet du livreur) */
  delaiPrep(c, lignes){
    lignes = lignes || c.lignes.filter(l=>l.statut === 'brouillon');
    return this.estimer({ type:c.type, zone:c.zone, lignes, sauf:c.id, sansTrajet:true }).cuisine || 15;
  }
  annulerLigne(moi, x){
    const c = this.cmd(x.id); this.ouverte(c);
    const l = c.lignes.find(y=>y.id === x.lid) || err('Ligne introuvable');
    if(l.statut === 'brouillon') return this.majLigne(moi, x.id, x.lid, { supprimer:true });
    if(l.statut === 'annule') return c;
    const motif = txt(x.motif, 120); if(!motif) err('Raison obligatoire');
    const resp = this.exigerOuAccord(moi, 'annulerEnvoye', x.accord);
    const postes = this.postesDe([l]);
    const pds = this.annulerEnCuisine(c, l, moi, resp, motif, !!x.perte);
    this.trace(c, moi, 'Annulation ' + l.qte + ' x ' + l.nom + ' : ' + motif + (pds ? ' — proposé « prêt tout de suite »' : ''));
    this.action(moi, 'Plat annulé : ' + l.qte + ' x ' + l.nom + ' (n°' + c.num + ') — ' + motif, { accord:l.annule.accord, montant:l.prix * l.qte, cmd:c.id });
    this.sauver(c);
    // lot 5 : bandeau rouge sur les postes concernés jusqu'au « vu » du cuisinier, alerte sur l'écran du passeur
    this.signalerCuisine(c, moi, 'annulation', 'ANNULÉ : ' + l.qte + ' x ' + l.nom + ' — ' + motif, postes);
    if(pds) this.diffuserPretsDeSuite();
    this.imprimer('annulation', { cmd:c, ligne:l });
    if(this.verifierPret) this.verifierPret(c);
    return c;
  }
  /* lot 5 : un plat annulé après envoi.
     - pas commencé : simplement retiré (perte seulement si on la demande, comme avant) ;
     - en préparation ou prêt (pas encore sorti) : proposé « prêt tout de suite » ; perte seulement s'il reste invendu à la clôture ;
     - déjà sorti (servi, remis) : perte tout de suite, comme avant. */
  annulerEnCuisine(c, l, moi, resp, motif, perteDemandee){
    const commence = l.parts.some(p=>p.statut === 'encours' || p.statut === 'pret');
    const sorti = l.parts.length && l.parts.every(p=>p.statut === 'servi');
    l.statut = 'annule'; l.annule = { par:moi.nom, accord:resp ? resp.nom : '', le:nowISO(), motif, perte:sorti || (!commence && perteDemandee) };
    if(commence && !sorti){
      const pds = this.ajouterPretDeSuite(c, l, moi, motif);
      if(pds){ l.annule.pretDeSuite = pds.id; return pds; }
      l.annule.perte = true;   // mode formation : rien n'est proposé
    }
    return null;
  }
  offrirLigne(moi, x){
    const c = this.cmd(x.id); this.ouverte(c);
    const l = c.lignes.find(y=>y.id === x.lid) || err('Ligne introuvable');
    if(x.annuler){ l.offert = null; this.trace(c, moi, 'Retire « offert » : ' + l.nom); return this.sauver(c); }
    const motif = txt(x.motif, 120); if(!motif) err('Raison obligatoire');
    const resp = this.exigerOuAccord(moi, 'offrir', x.accord);
    l.offert = { par:moi.nom, accord:resp ? resp.nom : '', le:nowISO(), motif };
    this.trace(c, moi, 'Offert : ' + l.qte + ' x ' + l.nom + ' (' + motif + ')');
    this.action(moi, 'Offert : ' + l.qte + ' x ' + l.nom + ' (n°' + c.num + ') — ' + motif, { accord:l.offert.accord, montant:l.prix * l.qte, cmd:c.id });
    return this.sauver(c);
  }
  remise(moi, x){
    const c = this.cmd(x.id); this.ouverte(c);
    if(x.retirer){
      if(c.remise && c.remise.points) this.rendrePoints(c);
      if(c.remise && c.remise.code){ const p = this.s.get('promos', c.remise.code); if(p) this.s.set('promos', p.code, Object.assign({}, p, { utilise:Math.max(0, (p.utilise || 1) - 1) })); }
      c.remise = null; this.trace(c, moi, 'Remise retirée'); return this.sauver(c);
    }
    const type = x.type === 'montant' ? 'montant' : 'pct';
    const val = Math.max(0, entier(x.val)); if(!val) err('Valeur de remise vide');
    if(type === 'pct' && val > 100) err('Remise de plus de 100 %');
    const motif = txt(x.motif, 120); if(!motif) err('Raison obligatoire');
    // lot 6 (G3) : une seule remise de commande à la fois ; un code promo ou des points se retirent d'abord (pour les rendre)
    if(c.remise && (c.remise.code || c.remise.points) && !x.code && !x.points) err('Il y a déjà ' + (c.remise.code ? 'le code ' + c.remise.code : 'une récompense fidélité') + ' sur cette commande : retirez-le d\'abord');
    const sorte = x.code ? 'code' : x.points ? 'points' : 'manuelle';
    const br = this.baseRemise(c, sorte);
    const st = br.base;
    const pct = type === 'pct' ? val : (st ? val * 100 / st : 100);
    let resp = null;
    if(!x.systeme){
      const d = this.droitsDe(moi);
      const max = moi.remiseMax != null ? moi.remiseMax : this.cfg().remiseMax;
      if(!d.remise || (moi.role !== 'admin' && pct > max + 1e-9)){
        if(!x.accord || !x.accord.staff) err('ACCORD:remise', 403);
        resp = this.verifierPin(x.accord.staff, x.accord.pin);
        const rmax = resp.role === 'admin' ? 100 : (resp.remiseMax != null ? resp.remiseMax : this.cfg().remiseMax);
        if(!this.droitsDe(resp).remise || pct > rmax + 1e-9) err(resp.nom + ' ne peut pas accorder cette remise', 403);
      }
    }
    c.remise = { type, val, motif, par:moi.nom, accord:resp ? resp.nom : '', le:nowISO(), code:x.code || '', points:x.points || 0, sorte, surPromos:br.cumul };
    const horsPromo = !br.cumul && c.lignes.some(l=>l.statut !== 'annule' && !l.offert && this.enPromo(l));
    this.trace(c, moi, 'Remise ' + (type === 'pct' ? val + ' %' : money(val)) + ' : ' + motif + (horsPromo ? ' (sans cumul : hors plats déjà en promotion)' : ''));
    if(!x.systeme) this.action(moi, 'Remise ' + (type === 'pct' ? val + ' %' : money(val)) + ' (n°' + c.num + ') — ' + motif, { accord:c.remise.accord, montant:this.valeurRemise(c), cmd:c.id });
    return this.sauver(c);
  }
  /* Paiement : { mode, montant, recu (espèces données), lignes:[ids] (partage par plats), pourboire, bon (code du bon cadeau) } */
  payer(moi, x){
    this.exiger(moi, 'encaisser');
    const c = this.cmd(x.id); this.ouverte(c);
    if(!MODES[x.mode]) err('Moyen de paiement inconnu');
    if(c.lignes.some(l=>l.statut === 'brouillon' && !l.tenir && !l.auto)) err('Des plats ne sont pas encore envoyés : envoyez-les ou retirez-les');
    const total = this.total(c);
    const reste = this.resteAPayer(c);
    let montant = x.montant == null || x.montant === '' ? reste : entier(x.montant);
    if(montant <= 0 && reste > 0) err('Montant vide');
    if(montant > reste) err('Le montant dépasse le reste à payer (' + money(reste) + ')');
    if(x.mode === 'credit'){
      const tel = c.client && c.client.tel; if(!tel) err('Crédit : indiquez le téléphone du client');
      const cl = this.s.get('clients', tel) || err('Client inconnu');
      const cr = cl.credit || { plafond:0, solde:0 };
      if(!cr.plafond) err('Ce client n\'a pas de compte crédit (plafond à régler dans Clients)');
      if(cr.solde + montant > cr.plafond){ const g = this.exigerGerantOuAccord(moi, x.accord); this.action(moi, 'Plafond ardoise dépassé pour ' + (cl.nom || tel), { accord:g ? g.nom : moi.nom, montant }); }   // lot 2 : accord du gérant seul
      if(!c.formation) this.s.set('clients', tel, Object.assign({}, cl, { credit:{ plafond:cr.plafond, solde:cr.solde + montant },
        mouvements:(cl.mouvements || []).concat([{ le:nowISO(), montant, cmd:c.id, num:c.num, jour:c.jour, par:moi.nom }]).slice(-500) }));
    }
    if(x.mode === 'bon' && this.utiliserBon) this.utiliserBon(moi, x.bon, montant, c);
    const recu = x.mode === 'especes' && x.recu ? entier(x.recu) : null;
    if(recu != null && recu < montant) err('Somme reçue inférieure au montant');
    const pourboire = Math.max(0, entier(x.pourboire));
    // lot 3 : chaque paiement note la caisse qui encaisse et la journée où l'argent est reçu ; les espèces vont dans le tiroir de cette caisse
    const caisse = x.mode === 'especes' ? this.exigerCaisse(moi) : this.caisseDe(moi);
    if(x.mode === 'especes') this.exigerTiroirNonCompte(caisse);
    if(montant > 0 || pourboire > 0) c.paiements.push({ id:'p' + rid(3), mode:x.mode, montant, recu, rendu:recu != null ? recu - montant - pourboire : null, pourboire, bon:x.mode === 'bon' ? txt(x.bon, 30) : '',
      par:moi.nom, parId:moi.id, le:nowISO(), jour:this.jourCourant(), caisse, lignes:Array.isArray(x.lignes) ? x.lignes.slice(0, 100) : null });
    if(recu != null && recu - montant - pourboire < 0) err('Somme reçue inférieure au montant + pourboire');
    for(const lid of x.lignes || []){ const l = c.lignes.find(y=>y.id === lid); if(l) l.payee = true; }
    const resteApres = total - c.paiements.reduce((s, p)=>s + p.montant, 0);
    this.trace(c, moi, 'Paiement ' + money(montant) + ' (' + MODES[x.mode] + ')' + (pourboire ? ' + pourboire ' + money(pourboire) : ''));
    if(resteApres <= 0) this.cloreCmd(moi, c);
    this.sauver(c);
    if(x.mode === 'especes' && this.cfg().tiroirAuto) this.imprimer('tiroir', { caisse });   // lot 3 : le tiroir de la caisse qui encaisse
    if(c.statut === 'payee' && (this.cfg().ticketAuto || x.ticket)) this.imprimer('ticket', { cmd:c, langue:x.langue, caisse });
    return c;
  }
  /* Commande soldée : on libère les tables, on note le client (fidélité, dernière commande) */
  cloreCmd(moi, c){
    c.statut = 'payee'; c.payeLe = nowISO(); c.encaissePar = moi ? moi.nom : ''; c.encaisseParId = moi ? moi.id : '';
    c.additionDemandee = false;
    if(c.formation) return;
    if(c.client && c.client.tel){
      const cl = this.s.get('clients', c.client.tel);
      if(cl){
        const total = this.total(c);
        const derniere = c.lignes.filter(l=>l.statut !== 'annule').map(l=>({ art:l.art, nom:l.nom, qte:l.qte, note:l.note }));
        const f = this.cfg().fidelite || {};
        const gagnes = f.actif && c.nature === 'normal' ? Math.floor(total / (f.daParPoint || 100)) : 0;
        c.pointsGagnes = gagnes;
        this.s.set('clients', cl.tel, Object.assign({}, cl, { nb:(cl.nb || 0) + 1, totalDepense:(cl.totalDepense || 0) + total, derniere, derniereLe:nowISO(),
          points:(cl.points || 0) + gagnes }));
      }
    }
  }
  annulerPaiement(moi, x){
    const c = this.cmd(x.id);
    const i = c.paiements.findIndex(p=>p.id === x.pid); if(i < 0) err('Paiement introuvable');
    const p = c.paiements[i];
    this.exigerModifiable(c, p);   // lot 3 : jamais sur une journée clôturée
    const resp = this.exigerOuAccord(moi, 'annulerCmd', x.accord);
    if(p.mode === 'credit' && c.client && c.client.tel){
      const cl = this.s.get('clients', c.client.tel);
      if(cl){ const cr = cl.credit || { plafond:0, solde:0 }; this.s.set('clients', cl.tel, Object.assign({}, cl, { credit:{ plafond:cr.plafond, solde:cr.solde - p.montant } })); }
    }
    if(p.mode === 'bon' && this.rendreBon) this.rendreBon(p.bon, p.montant);
    if(c.statut === 'payee' && c.pointsGagnes && c.client && c.client.tel){
      const cl = this.s.get('clients', c.client.tel); if(cl) this.s.set('clients', cl.tel, Object.assign({}, cl, { points:Math.max(0, (cl.points || 0) - c.pointsGagnes), nb:Math.max(0, (cl.nb || 1) - 1) }));
      c.pointsGagnes = 0;
    }
    c.paiements.splice(i, 1);
    c.statut = 'ouverte'; c.payeLe = null;
    this.trace(c, moi, 'Paiement annulé ' + money(p.montant) + (resp ? ' (accord ' + resp.nom + ')' : ''));
    this.action(moi, 'Paiement annulé ' + money(p.montant) + ' (n°' + c.num + ')', { accord:resp ? resp.nom : '', montant:p.montant, cmd:c.id });
    return this.sauver(c);
  }
  annulerCmd(moi, x){
    const c = this.cmd(x.id); this.ouverte(c);
    const envoye = c.lignes.some(l=>l.statut === 'envoye');
    if(c.paiements.length) err('Annulez d\'abord les paiements');
    const motif = txt(x.motif, 120);
    let resp = null;
    if(envoye){ if(!motif) err('Raison obligatoire'); resp = this.exigerOuAccord(moi, 'annulerCmd', x.accord); }
    const enCuisine = c.lignes.filter(l=>l.statut === 'envoye');
    const postes = this.postesDe(enCuisine);
    let pds = 0;
    for(const l of enCuisine) if(this.annulerEnCuisine(c, l, moi, resp, motif, false)) pds++;   // lot 5 : plats commencés → « prêt tout de suite »
    c.lignes = c.lignes.filter(l=>l.statut !== 'brouillon');
    c.statut = 'annulee'; c.annuleLe = nowISO(); c.annule = { par:moi.nom, accord:resp ? resp.nom : '', motif };
    this.trace(c, moi, 'Commande annulée' + (motif ? ' : ' + motif : ''));
    if(envoye) this.action(moi, 'Commande n°' + c.num + ' annulée — ' + motif, { accord:resp ? resp.nom : '', cmd:c.id });
    this.sauver(c);
    if(envoye) this.signalerCuisine(c, moi, 'annulation', 'COMMANDE ANNULÉE — ' + motif, postes);   // lot 5
    if(pds) this.diffuserPretsDeSuite();
    if(envoye) this.imprimer('annulationCmd', { cmd:c });
    if(!c.lignes.length && !envoye){ this.s.del('cmd', c.id); this.diffuser('cmdSupprimee', { id:c.id }); }
    return c;
  }
  /* Déplacer des plats vers une autre commande (ou tout rassembler) */
  fusionner(moi, x){
    this.exiger(moi, 'commande');
    const src = this.cmd(x.de), dst = this.cmd(x.vers);
    this.ouverte(src); this.ouverte(dst);
    if(src.id === dst.id) err('Même commande');
    if(src.paiements.length) err('La commande d\'origine a déjà un paiement');
    const ids = x.lignes && x.lignes.length ? x.lignes : src.lignes.map(l=>l.id);
    const bouge = src.lignes.filter(l=>ids.includes(l.id));
    src.lignes = src.lignes.filter(l=>!ids.includes(l.id));
    dst.lignes = dst.lignes.concat(bouge);
    this.trace(dst, moi, bouge.length + ' plat(s) venus de la commande n°' + src.num);
    this.trace(src, moi, bouge.length + ' plat(s) déplacés vers la commande n°' + dst.num);
    this.sauver(dst);
    if(!src.lignes.length){ src.statut = 'annulee'; src.annule = { par:moi.nom, motif:'Fusionnée avec n°' + dst.num }; src.fusionneeDans = dst.id; }
    this.sauver(src);
    return dst;
  }

  /* ---------------- Cuisine et passe ---------------- */
  statutParts(moi, x){
    this.exiger(moi, 'cuisine');
    const c = this.cmd(x.id);
    // lot 5 : « servi » ne passe plus par ici, seulement par la sortie au passe (après le coche de chaque plat)
    const statut = ['attente', 'encours', 'pret'].includes(x.statut) ? x.statut : 'pret';
    let n = 0;
    for(const l of c.lignes){
      if(l.statut !== 'envoye') continue;
      if(x.envoi && l.envoi !== x.envoi) continue;
      if(x.lid && l.id !== x.lid) continue;
      l.parts.forEach((p, i)=>{
        if(x.poste && p.poste !== x.poste) return;
        if(x.pi != null && x.pi !== i) return;
        if(p.statut === statut || p.statut === 'servi') return;
        if(statut === 'pret' && p.coche) return;   // déjà coché au passe
        p.statut = statut; n++;
        if(statut !== 'pret'){ p.coche = null; p.pretPasseur = false; p.oubliDe = null; }   // lot 5 : le cuisinier reprend le plat, il quitte le passe
        if(statut === 'encours'){ p.lanceLe = nowISO(); }
        if(statut === 'pret'){ p.pretLe = nowISO(); p.pretPar = moi.nom; }
        if(statut === 'attente'){ p.pretLe = null; p.lanceLe = null; }
      });
    }
    if(!n) return c;
    this.sauver(c);
    if(statut === 'pret' && this.verifierPret) this.verifierPret(c);
    this.diffuserDelais();   // lot 4 : la file a changé
    return c;
  }
  /* lot 5 : sortie refusée tant que le passeur n'a pas coché chaque plat ; elle ne remplit jamais l'heure « prêt » ;
     le nom de celui qui sort (passeur ou remplaçant identifié par son PIN) est enregistré */
  sortie(moi, x){
    const qui = this.passeurDe(moi, x.accord);
    const c = this.cmd(x.id);
    this.exigerToutCoche(c);
    const le = nowISO();
    for(const l of c.lignes) if(l.statut === 'envoye') for(const p of l.parts){ if(p.statut !== 'servi'){ p.statut = 'servi'; p.serviLe = le; } }
    c.sortie = { le, par:qui.nom, parId:qui.id, envoi:c.envois };
    moi = qui;
    c.appel = null;
    this.trace(c, moi, c.type === 'livraison' ? 'Remise au livreur' + (c.livreur ? ' ' + c.livreur : '') : c.type === 'emporter' ? 'Remise au client' : 'Servie');
    return this.sauver(c);
  }

  exigerToutCoche(c){
    const parts = c.lignes.filter(l=>l.statut === 'envoye').flatMap(l=>l.parts).filter(p=>p.statut !== 'servi');
    if(!parts.length) err('Rien à sortir pour cette commande');
    const reste = parts.filter(p=>!p.coche);
    if(reste.length) err('Sortie refusée : ' + reste.length + ' plat(s) pas encore coché(s) au passe (' + reste.slice(0, 4).map(p=>p.n).join(', ') + (reste.length > 4 ? '…' : '') + ')');
  }

  /* ---------------- Clients ---------------- */
  chercherClients(q, moi){
    q = txt(q, 40).replace(/\s/g, '').toLowerCase(); if(q.length < 2) return [];
    return this.s.liste('clients').filter(c=>c.tel.includes(q) || (c.nom || '').toLowerCase().replace(/\s/g, '').includes(q) || ((c.entreprise || {}).nom || '').toLowerCase().replace(/\s/g, '').includes(q))
      .sort((a, b)=>(b.nb || 0) - (a.nb || 0)).slice(0, 10).map(c=>moi ? this.clientVue(moi, c) : c);
  }
  enregistrerClient(moi, x){
    const tel = telPropre(x.tel); if(!tel) err('Téléphone obligatoire');
    const old = this.s.get('clients', tel) || { tel, creeLe:nowISO(), credit:{ plafond:0, solde:0 }, nb:0, points:0 };
    if(moi && !this.voit(moi, 'clients')) x = Object.assign({}, x, { naissance:undefined });   // lot 2 : l'anniversaire est réservé à la fiche complète
    const v = Object.assign({}, old, { nom:txt(x.nom, 60), adresse:txt(x.adresse, 200), notes:txt(x.notes, 300), allergie:txt(x.allergie, 120),
      naissance:/^\d{2}-\d{2}$/.test(x.naissance || '') ? x.naissance : (x.naissance === '' ? '' : (old.naissance || '')), zone:txt(x.zone, 20) || old.zone || '' });
    // lot 2 : autoriser l'ardoise, régler son plafond et son délai : gérant seul
    if(x.plafond != null || x.delai != null){
      this.exigerGerant(moi, 'ardoise des clients');
      const cr = old.credit || { plafond:0, solde:0 };
      v.credit = { plafond:x.plafond != null ? Math.max(0, entier(x.plafond)) : (cr.plafond || 0), solde:cr.solde || 0, delai:x.delai != null ? Math.max(1, entier(x.delai) || 30) : (cr.delai || 30) };
      if(JSON.stringify(v.credit) !== JSON.stringify(Object.assign({ delai:30 }, cr, { solde:cr.solde || 0 }))) this.action(moi, 'Ardoise de ' + (v.nom || tel) + ' : plafond ' + money(cr.plafond || 0) + ' → ' + money(v.credit.plafond) + ', délai ' + (cr.delai || 30) + ' → ' + v.credit.delai + ' jours', { type:'ardoise' });
    }
    if(x.entreprise !== undefined){
      v.entreprise = x.entreprise && x.entreprise.nom ? { nom:txt(x.entreprise.nom, 80), nif:txt(x.entreprise.nif, 30), rc:txt(x.entreprise.rc, 30), ai:txt(x.entreprise.ai, 30), nis:txt(x.entreprise.nis, 30), adresse:txt(x.entreprise.adresse, 200) } : null;
    }
    if(x.habitude !== undefined) v.habitude = Array.isArray(x.habitude) ? x.habitude.slice(0, 40).map(h=>({ art:txt(h.art, 40), qte:Math.max(1, entier(h.qte)), note:txt(h.note, 120) })) : null;
    this.s.set('clients', tel, v); return moi ? this.clientVue(moi, v) : v;
  }
  rembourserCredit(moi, x){
    this.exiger(moi, 'encaisser');
    const cl = this.s.get('clients', telPropre(x.tel)) || err('Client inconnu');
    const m = entier(x.montant); if(m <= 0) err('Montant vide');
    const cr = cl.credit || { plafond:0, solde:0 };
    if(m > cr.solde) err('Le client ne doit que ' + money(cr.solde));
    const mode = MODES[x.mode] && x.mode !== 'credit' && x.mode !== 'bon' ? x.mode : 'especes';
    const caisse = mode === 'especes' ? this.exigerCaisse(moi) : this.caisseDe(moi);   // lot 3 : dans le tiroir de la caisse qui encaisse
    if(mode === 'especes') this.exigerTiroirNonCompte(caisse);
    const r = { le:nowISO(), montant:-m, mode, par:moi.nom, jour:this.jourCourant(), caisse };
    this.s.set('clients', cl.tel, Object.assign({}, cl, { credit:{ plafond:cr.plafond, solde:cr.solde - m }, mouvements:(cl.mouvements || []).concat([r]).slice(-500) }));
    this.s.set('reglements', 'r' + Date.now().toString(36) + rid(2), { tel:cl.tel, nom:cl.nom, montant:m, mode, par:moi.nom, le:r.le, jour:r.jour, caisse });
    this.action(moi, 'Remboursement crédit ' + (cl.nom || cl.tel) + ' : ' + money(m), { montant:m });
    if(mode === 'especes' && this.cfg().tiroirAuto) this.imprimer('tiroir', { caisse });
    return this.clientVue(moi, this.s.get('clients', cl.tel));
  }

  /* ---------------- Rapport de la journée ---------------- */
  rapport(jour){
    jour = jour || this.jourCourant();
    const cmds = this.s.liste('cmd').filter(c=>c.jour === jour && !c.formation);
    const R = { jour, nbCmd:0, ca:0, parMode:{}, parType:{}, parServeur:{}, parSource:{}, parHeure:{}, parLivreur:{}, remises:[], annulations:[], offerts:[], natures:{}, ouvertes:[], annuleesCmd:0,
      totRemises:0, totAnnul:0, totOfferts:0, totNatures:0, topPlats:{}, couverts:0, livraison:0, credit:0, reglementsCredit:0, tempsPrep:{}, pourboires:0, pourboiresParServeur:{},
      emballages:{}, pertes:[], totPertes:0, avis:{ n:0, somme:0, notes:{} }, refusDelai:{ n:0, parCanal:{} }, oublis:{}, fraisModifies:[], totFraisModifies:0 };
    const embCfg = this.cfg().emballages || [];
    for(const c of cmds){
      if(c.statut === 'ouverte' || c.statut === 'a_valider'){ R.ouvertes.push({ id:c.id, num:c.num, table:c.table, type:c.type, total:this.total(c) }); continue; }
      for(const l of c.lignes){
        if(l.statut === 'annule'){
          const v = l.prix * l.qte, pd = l.annule.pretDeSuite && this.s.get('pretsDeSuite', l.annule.pretDeSuite);
          R.totAnnul += v;
          // lot 5 : un plat commencé puis annulé n'est une perte que s'il est resté invendu à la clôture
          R.annulations.push({ num:c.num, nom:l.nom, qte:l.qte, valeur:v, motif:l.annule.motif, par:l.annule.par, accord:l.annule.accord, perte:pd ? pd.statut === 'perte' : l.annule.perte, pretDeSuite:pd ? pd.statut : '' });
        }
        else if(l.offert){ const v = l.prix * l.qte; R.totOfferts += v; R.offerts.push({ num:c.num, nom:l.nom, qte:l.qte, valeur:v, motif:l.offert.motif, par:l.offert.par, accord:l.offert.accord }); }
        if(l.statut === 'envoye'){
          R.topPlats[l.nom] = (R.topPlats[l.nom] || 0) + l.qte;
          if(l.remisePDS && c.statut === 'payee' && (!c.nature || c.nature === 'normal')){ R.totRemises += l.remisePDS.valeur; R.remises.push({ num:c.num, valeur:l.remisePDS.valeur, motif:l.remisePDS.motif + ' (' + l.nom + ')', par:l.remisePDS.par, accord:l.remisePDS.accord }); }   // lot 5
          for(const p of l.parts) if(p.pretLe && l.envoyeLe && !p.pretDeSuite){
            const m = (Date.parse(p.pretLe) - Date.parse(l.envoyeLe)) / 60000;
            const t = R.tempsPrep[p.poste] || (R.tempsPrep[p.poste] = { n:0, somme:0, retards:0 });
            const delai = ((this.cfg().postes || []).find(x=>x.id === p.poste) || {}).delai || 15;
            t.n++; t.somme += m; if(m > delai) t.retards++;
          }
          if(c.type !== 'salle' && !c.sansEmballage){
            const a = this.s.get('arts', l.art), cat = a && this.s.get('cats', a.cat);
            const emb = (a && a.emb && a.emb.length) ? a.emb : ((cat && cat.emb) || []);
            for(const e of emb) R.emballages[e.id] = (R.emballages[e.id] || 0) + e.q * l.qte;
          }
        }
        for(const p of l.parts) for(const r of p.refaits || []){ R.pertes.push({ num:c.num, nom:p.n, motif:r.motif, par:r.par, valeur:Math.round(l.prix / Math.max(1, l.parts.length)) }); R.totPertes += Math.round(l.prix / Math.max(1, l.parts.length)); }
      }
      if(c.avis){ R.avis.n++; R.avis.somme += c.avis.note; R.avis.notes[c.avis.note] = (R.avis.notes[c.avis.note] || 0) + 1; }
      if(c.refusDelai){ R.refusDelai.n++; R.refusDelai.parCanal[c.refusDelai.canal] = (R.refusDelai.parCanal[c.refusDelai.canal] || 0) + 1; continue; }   // lot 4 : I-39, pas une annulation
      if(c.statut === 'annulee'){ R.annuleesCmd++; continue; }
      if(c.nature && c.nature !== 'normal'){
        const v = this.sousTotal(c); R.totNatures += v;
        const n = R.natures[c.nature] || (R.natures[c.nature] = { nb:0, valeur:0, details:[] });
        n.nb++; n.valeur += v; n.details.push({ num:c.num, valeur:v, motif:c.natureMotif || '', par:c.natureAccord || '', pour:c.naturePour || '' });
        continue;
      }
      const tot = this.total(c);
      R.nbCmd++; R.ca += tot; R.couverts += c.couverts || 0;
      if(c.type === 'livraison'){
        R.livraison += entier(c.fraisLivraison);
        if(c.fraisModif){ R.fraisModifies.push({ num:c.num, tarif:c.fraisModif.tarif, frais:c.fraisModif.frais, valeur:c.fraisModif.tarif - c.fraisModif.frais, motif:c.fraisModif.motif, par:c.fraisModif.par, accord:c.fraisModif.accord }); R.totFraisModifies += c.fraisModif.tarif - c.fraisModif.frais; }   // lot 6
        const lv = R.parLivreur[c.livreur || '—'] || (R.parLivreur[c.livreur || '—'] = { nb:0, frais:0, montant:0 });
        lv.nb++; lv.frais += entier(c.fraisLivraison); lv.montant += tot;
      }
      const t = R.parType[c.type] || (R.parType[c.type] = { nb:0, ca:0 }); t.nb++; t.ca += tot;
      const s = R.parServeur[c.serveur || '—'] || (R.parServeur[c.serveur || '—'] = { nb:0, ca:0, couverts:0 }); s.nb++; s.ca += tot; s.couverts += c.couverts || 0;
      const so = R.parSource[c.source || 'caisse'] || (R.parSource[c.source || 'caisse'] = { nb:0, ca:0 }); so.nb++; so.ca += tot;
      const h = new Date(c.creeLe).getHours(); R.parHeure[h] = (R.parHeure[h] || 0) + tot;
      if(c.remise){ const v = this.valeurRemise(c); R.totRemises += v; R.remises.push({ num:c.num, valeur:v, motif:c.remise.motif, par:c.remise.par, accord:c.remise.accord }); }
    }
    // lot 5 : plats « prêt tout de suite » de la journée (vendus, repas du personnel, invendus comptés en perte « commande annulée » à la clôture)
    R.pretsDeSuite = { dispo:{ nb:0, valeur:0 }, vendu:{ nb:0, valeur:0 }, personnel:{ nb:0, valeur:0 }, perte:{ nb:0, valeur:0 } };
    for(const p of this.s.liste('pretsDeSuite').filter(p=>p.jour === jour)){
      const e = R.pretsDeSuite[p.statut]; if(!e) continue;
      e.nb += p.qte; e.valeur += p.statut === 'vendu' ? p.vendu.prix * p.qte : p.prix * p.qte;
      if(p.statut === 'perte'){ R.pertes.push({ num:p.de.num, nom:p.nom, qte:p.qte, motif:'Commande annulée', par:p.annulePar, valeur:p.prix * p.qte }); R.totPertes += p.prix * p.qte; }
    }
    // lot 5 (I-32) : « prêt » posé par le passeur, compté pour le cuisinier, sur toutes les commandes de la journée (même pas encore payées)
    for(const c of cmds) for(const l of c.lignes) for(const p of l.parts || []) if(p.pretPasseur) R.oublis[p.oubliDe || ''] = (R.oublis[p.oubliDe || ''] || 0) + 1;
    { const o = {}; for(const [id, n] of Object.entries(R.oublis)){ const st = id && this.s.get('staff', id); o[st ? st.nom : '—'] = (o[st ? st.nom : '—'] || 0) + n; } R.oublis = o; }
    // lot 3 (dictionnaire I-20, I-21) : encaissements et pourboires comptés à la date où l'argent est reçu, même sur une commande pas encore soldée
    R.pourboiresParMode = {}; R.encaissementsEnCours = 0;
    for(const c of this.s.liste('cmd')){
      if(c.formation) continue;
      for(const p of c.paiements || []){
        if((p.jour || c.jour) !== jour) continue;
        R.parMode[p.mode] = (R.parMode[p.mode] || 0) + p.montant;
        if(c.statut === 'ouverte' || c.statut === 'a_valider') R.encaissementsEnCours += p.montant;
        if(p.pourboire){ R.pourboires += p.pourboire; R.pourboiresParMode[p.mode] = (R.pourboiresParMode[p.mode] || 0) + p.pourboire; R.pourboiresParServeur[c.serveur || '—'] = (R.pourboiresParServeur[c.serveur || '—'] || 0) + p.pourboire; }
      }
    }
    for(const r of this.s.liste('reglements').filter(r=>r.jour === jour)){ R.reglementsCredit += r.montant; R.parModeReglements = R.parModeReglements || {}; R.parModeReglements[r.mode] = (R.parModeReglements[r.mode] || 0) + r.montant; }
    R.ventesBons = this.s.liste('ventesBons').filter(v=>v.jour === jour).reduce((s, v)=>s + v.montant, 0);
    R.parModeBons = {}; for(const v of this.s.liste('ventesBons').filter(v=>v.jour === jour)) R.parModeBons[v.mode] = (R.parModeBons[v.mode] || 0) + v.montant;
    R.credit = R.parMode.credit || 0;
    const j = this.s.get('jours', jour) || {};
    // lot 3 : espèces attendues calculées tiroir par tiroir (I-22) ; le total reste pour le rapport du gérant
    R.caisses = this.tiroirs(jour);
    const T = Object.values(R.caisses);
    R.fond = T.reduce((s, t)=>s + t.fond, 0);
    R.sorties = this.s.liste('sorties').filter(s=>s.jour === jour);
    R.totSorties = R.sorties.reduce((s, x)=>s + x.montant, 0);
    R.tiroirs = T.reduce((s, t)=>s + t.tiroirs, 0);
    R.pourboiresEspeces = R.pourboiresParMode.especes || 0;   // seul le pourboire donné en espèces est dans le tiroir
    R.especesAttendues = T.reduce((s, t)=>s + t.attendu, 0);
    R.aCompter = Object.entries(R.caisses).filter(([, t])=>!t.compte || t.compte.enAttente).map(([k])=>k);
    R.reportees = this.s.liste('cmd').filter(c=>c.reportee && c.reportee.de === jour).map(c=>({ num:c.num, numAvant:c.reportee.num, table:c.table, type:c.type, vers:c.jour }));
    R.reporteesIci = this.s.liste('cmd').filter(c=>c.reportee && c.jour === jour).map(c=>({ num:c.num, numAvant:c.reportee.num, table:c.table, de:c.reportee.de }));
    R.ticketMoyen = R.nbCmd ? Math.round(R.ca / R.nbCmd) : 0;
    R.topPlats = Object.entries(R.topPlats).sort((a, b)=>b[1] - a[1]).slice(0, 10).map(([nom, qte])=>({ nom, qte }));
    for(const k of Object.keys(R.tempsPrep)){ const t = R.tempsPrep[k]; t.moyenne = t.n ? Math.round(t.somme / t.n * 10) / 10 : 0; delete t.somme; }
    R.emballages = Object.entries(R.emballages).map(([id, q])=>({ id, nom:(embCfg.find(e=>e.id === id) || {}).nom || id, q:Math.round(q * 10) / 10 }));
    R.avis.moyenne = R.avis.n ? Math.round(R.avis.somme / R.avis.n * 10) / 10 : null;
    R.epuises = this.s.liste('arts').filter(a=>a.epuise && !a.supprime).map(a=>a.nom);
    R.objectif = entier((this.cfg().objectifs || {})[new Date(jour + 'T12:00:00').getDay()]);
    R.cloture = j.clotureLe ? { le:j.clotureLe, par:j.cloturePar, compte:j.compte || null, comptes:this.comptesDuJour(jour) } : null;
    R.ouverture = j.ouverture || null;
    return R;
  }
  historique(jour){ return this.s.liste('cmd').filter(c=>c.jour === jour).sort((a, b)=>a.num - b.num); }
  joursConnus(){ const s = new Set(this.s.liste('cmd').map(c=>c.jour)); return [...s].sort().reverse().slice(0, 180); }
}

Object.assign(Metier.prototype,
  require('./m-service'), require('./m-salle'), require('./m-cuisine'),
  require('./m-clients'), require('./m-enligne'), require('./m-stats'), require('./m-droits'), require('./m-caisses'), require('./m-delais'), require('./m-passe'), require('./m-avances'), require('./m-tresorerie'));

module.exports = { Metier, ErreurMetier, DROITS, ROLES, MODES, TYPES, NATURES, SOURCES, ALLERGENES, LANGUES, BILLETS, money, heure, entier, txt };
