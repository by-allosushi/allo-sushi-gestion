'use strict';
/* Allo Sushi — Caisse maison : règles du métier (commandes, cuisine, paiements, droits, rapport Z).
   Tout passe par ici ; le serveur HTTP ne fait qu'appeler ces fonctions. */
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const POSTES_DEFAUT = [
  { id:'sushi', nom:'Sushi', nom_ar:'سوشي', delai:15 },
  { id:'wok',   nom:'Wok',   nom_ar:'ووك',  delai:10 },
  { id:'bar',   nom:'Bar',   nom_ar:'بار',  delai:3 }
];
const MODES = { especes:'Espèces', tpe:'TPE (CIB / Edahabia)', baridimob:'BaridiMob', credit:'Crédit client' };
const TYPES = { salle:'Sur place', emporter:'À emporter', livraison:'Livraison' };
const NATURES = { normal:'Normale', personnel:'Repas personnel', offert:'Offert client', degustation:'Dégustation' };

/* Droits : valeurs par défaut selon le rôle ; l'administrateur peut les changer par personne */
const DROITS = {
  commande:     'Prendre des commandes',
  encaisser:    'Encaisser',
  remise:       'Faire une remise (jusqu\'à la limite)',
  offrir:       'Offrir un plat / repas personnel',
  annulerEnvoye:'Annuler un plat déjà envoyé en cuisine',
  annulerCmd:   'Annuler une commande entière',
  rapport:      'Voir et imprimer le rapport Z',
  tiroir:       'Ouvrir le tiroir-caisse',
  cuisine:      'Écrans cuisine et passe',
  gestion:      'Gestion (carte, tables, personnel, imprimantes)'
};
const ROLES = {
  admin:    { nom:'Administrateur', droits:Object.keys(DROITS) },
  caissier: { nom:'Caissier',       droits:['commande', 'encaisser', 'remise', 'rapport', 'tiroir', 'cuisine'] },
  serveur:  { nom:'Serveur',        droits:['commande'] },
  cuisine:  { nom:'Cuisine',        droits:['cuisine'] }
};

class ErreurMetier extends Error { constructor(msg, code){ super(msg); this.code = code || 400; } }
const err = (m, c)=>{ throw new ErreurMetier(m, c); };

const nowISO = ()=>new Date().toISOString();
const rid = (n)=>crypto.randomBytes(n || 6).toString('hex');
const entier = (v)=>{ const n = Math.round(Number(v)); return isFinite(n) ? n : 0; };
const txt = (v, max)=>String(v == null ? '' : v).trim().slice(0, max || 200);
function pad(n){ return String(n).padStart(2, '0'); }
function isoLocal(d){ return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function heure(iso){ const d = new Date(iso); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function money(n){ return entier(n).toLocaleString('fr-FR').replace(/\s/g, ' ') + ' DA'; }

function hashPin(pin, sel){ return crypto.scryptSync(String(pin), sel, 32).toString('hex'); }

class Metier {
  constructor(store, opts){
    this.s = store;
    this.opts = opts || {};
    this.diffuser = this.opts.diffuser || (()=>{});
    this.imprimer = this.opts.imprimer || (()=>{});
    this.versSync = this.opts.versSync || (()=>{});
    this.initialiser();
  }

  /* ---------------- Démarrage ---------------- */
  initialiser(){
    if(!this.s.get('cfg', 'general')){
      this.s.set('cfg', 'general', {
        resto:{ nom:'Allo Sushi', adresse:'Mostaganem', tel:'', pied:'Merci de votre visite !' },
        nbTables:12, tablesNoms:{}, postes:POSTES_DEFAUT, imprimantes:[], bonsPapier:{ sushi:true, wok:true, bar:true },
        fraisLivraison:200, remiseMax:10, coupureHeure:5, ticketAuto:false, tiroirAuto:true,
        quotaPersonnel:1, sync:{ actif:false, apiKey:'', email:'', motdepasse:'', projet:'allo-sushi-project' }
      });
    }
    if(!this.s.liste('arts').length && !this.s.get('meta', 'carteImportee')){
      try{
        const c = JSON.parse(fs.readFileSync(path.join(__dirname, 'carte-initiale.json'), 'utf8'));
        const mods = [];
        for(const x of c.cats) mods.push({ t:'set', c:'cats', id:x.id, v:x });
        for(const x of c.arts) mods.push({ t:'set', c:'arts', id:x.id, v:x });
        mods.push({ t:'set', c:'meta', id:'carteImportee', v:{ le:nowISO() } });
        this.s.ecrire(mods);
      }catch(e){ console.error('Carte initiale non chargée', e.message); }
    }
  }
  cfg(){ return this.s.get('cfg', 'general'); }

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
    return this.s.liste('staff').filter(x=>x.actif !== false).map(x=>({ id:x.id, nom:x.nom, role:x.role }))
      .sort((a, b)=>a.nom.localeCompare(b.nom, 'fr'));
  }
  aucunAdmin(){ return !this.s.liste('staff').some(x=>x.role === 'admin' && x.actif !== false); }
  premierAdmin(nom, pin){
    if(!this.aucunAdmin()) err('Un administrateur existe déjà', 403);
    return this.enregistrerStaff(null, { nom, role:'admin', pin });
  }
  droitsDe(st){
    if(!st) return {};
    const base = (ROLES[st.role] || ROLES.serveur).droits;
    const d = {}; for(const k of Object.keys(DROITS)) d[k] = base.includes(k);
    if(st.role === 'admin') return d;
    Object.assign(d, st.droits || {});
    return d;
  }
  moiPublic(st){ return { id:st.id, nom:st.nom, role:st.role, droits:this.droitsDe(st), remiseMax:st.remiseMax != null ? st.remiseMax : this.cfg().remiseMax }; }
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
  connexion(staffId, pin, appareil){
    const st = this.verifierPin(staffId, pin);
    const jeton = rid(24);
    this.s.set('jetons', jeton, { staff:st.id, appareil:txt(appareil, 60), le:nowISO() });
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
  enregistrerStaff(moi, x){
    if(moi) this.exiger(moi, 'gestion');
    const id = x.id || 'e-' + rid(4);
    const old = this.s.get('staff', id) || {};
    const nom = txt(x.nom, 40); if(!nom) err('Nom obligatoire');
    const role = ROLES[x.role] ? x.role : 'serveur';
    if(old.role === 'admin' && role !== 'admin' && this.s.liste('staff').filter(s=>s.role === 'admin' && s.actif !== false).length <= 1) err('Il faut garder au moins un administrateur');
    const st = Object.assign({}, old, { id, nom, role, actif:x.actif !== false, droits:x.droits || old.droits || {}, remiseMax:x.remiseMax != null && x.remiseMax !== '' ? entier(x.remiseMax) : null });
    if(x.pin){
      const pin = String(x.pin);
      if(!/^\d{4,6}$/.test(pin)) err('Le code PIN doit avoir 4 à 6 chiffres');
      if(this.s.liste('staff').some(s=>s.id !== id && s.pin && hashPin(pin, s.pin.sel) === s.pin.hash)) err('Ce code est déjà pris par un autre employé');
      const sel = rid(8); st.pin = { sel, hash:hashPin(pin, sel) };
    }
    if(!st.pin) err('Code PIN obligatoire pour un nouvel employé');
    this.s.set('staff', id, st);
    if(st.actif === false) for(const [j, v] of Object.entries(this.s.col('jetons'))) if(v.staff === id) this.s.del('jetons', j);
    this.diffuser('staff', this.staffPublic());
    return { id };
  }

  /* ---------------- Carte ---------------- */
  carte(){ return { cats:this.s.liste('cats').sort((a, b)=>a.ordre - b.ordre), arts:this.s.liste('arts').sort((a, b)=>a.ordre - b.ordre) }; }
  enregistrerCat(moi, x){
    this.exiger(moi, 'gestion');
    const id = x.id || 'c-' + rid(3);
    const v = { id, nom:txt(x.nom, 40) || err('Nom obligatoire'), nom_ar:txt(x.nom_ar, 40), nom_en:txt(x.nom_en, 40), poste:txt(x.poste, 20), ordre:entier(x.ordre) };
    this.s.set('cats', id, v); this.diffuser('carte', this.carte()); this.syncCarte(); return v;
  }
  supprimerCat(moi, id){
    this.exiger(moi, 'gestion');
    if(this.s.liste('arts').some(a=>a.cat === id)) err('Catégorie non vide : déplacez ou supprimez d\'abord ses plats');
    this.s.del('cats', id); this.diffuser('carte', this.carte()); this.syncCarte();
  }
  enregistrerArt(moi, x){
    this.exiger(moi, 'gestion');
    const id = x.id || 'a-' + rid(4);
    const old = this.s.get('arts', id) || {};
    if(!this.s.get('cats', x.cat)) err('Catégorie inconnue');
    const options = (x.options || []).map(g=>({ titre:txt(g.titre, 40), multi:!!g.multi, oblig:!!g.oblig,
      choix:(g.choix || []).map(c=>({ n:txt(c.n, 60), sup:entier(c.sup) })).filter(c=>c.n) })).filter(g=>g.choix.length);
    const formule = (x.formule || []).map(g=>({ titre:txt(g.titre, 40),
      choix:(g.choix || []).map(c=>({ n:txt(c.n, 80), poste:txt(c.poste, 20) })).filter(c=>c.n) })).filter(g=>g.choix.length);
    const v = Object.assign({}, old, { id, nom:txt(x.nom, 60) || err('Nom obligatoire'), nom_ar:txt(x.nom_ar, 60), nom_en:txt(x.nom_en, 60),
      cat:x.cat, prix:Math.max(0, entier(x.prix)), poste:txt(x.poste, 20), ordre:entier(x.ordre), actif:x.actif !== false, epuise:!!x.epuise, options, formule, majLe:nowISO(), majPar:moi.nom });
    if(old.prix != null && old.prix !== v.prix) v.prixAnciens = (old.prixAnciens || []).concat([{ prix:old.prix, jusqu:nowISO() }]).slice(-20);
    this.s.set('arts', id, v); this.diffuser('carte', this.carte()); this.syncCarte(); return v;
  }
  epuise(moi, id, val){
    const st = moi; if(!this.droitsDe(st).gestion && !this.droitsDe(st).cuisine && !this.droitsDe(st).encaisser) err('Pas le droit', 403);
    const a = this.s.get('arts', id) || err('Plat inconnu');
    this.s.set('arts', id, Object.assign({}, a, { epuise:!!val }));
    this.diffuser('carte', this.carte());
  }
  supprimerArt(moi, id){
    this.exiger(moi, 'gestion');
    const a = this.s.get('arts', id) || err('Plat inconnu');
    this.s.set('arts', id, Object.assign({}, a, { actif:false, supprime:true }));   // gardé pour l'historique des ventes
    this.diffuser('carte', this.carte()); this.syncCarte();
  }
  posteDe(art){ if(art.poste) return art.poste; const c = this.s.get('cats', art.cat); return c ? c.poste : ''; }
  syncCarte(){ this.versSync('pos_carte', 'carte', { cats:this.s.liste('cats'), arts:this.s.liste('arts').filter(a=>!a.supprime), maj:nowISO() }); }

  /* ---------------- Réglages ---------------- */
  enregistrerCfg(moi, x){
    this.exiger(moi, 'gestion');
    const c = Object.assign({}, this.cfg());
    if(x.resto) c.resto = { nom:txt(x.resto.nom, 60), adresse:txt(x.resto.adresse, 120), tel:txt(x.resto.tel, 40), pied:txt(x.resto.pied, 200) };
    if(x.nbTables != null) c.nbTables = Math.min(200, Math.max(0, entier(x.nbTables)));
    if(x.tablesNoms) c.tablesNoms = x.tablesNoms;
    if(x.postes) c.postes = x.postes.map(p=>({ id:txt(p.id, 20), nom:txt(p.nom, 30), nom_ar:txt(p.nom_ar, 30), delai:Math.max(1, entier(p.delai) || 10) })).filter(p=>p.id);
    if(x.imprimantes) c.imprimantes = x.imprimantes.map(p=>({ id:txt(p.id, 20) || 'i-' + rid(3), nom:txt(p.nom, 30), type:p.type === 'windows' ? 'windows' : 'reseau', nomWindows:txt(p.nomWindows, 120), ip:txt(p.ip, 40), port:entier(p.port) || 9100,
      largeur:[32, 42, 48].includes(entier(p.largeur)) ? entier(p.largeur) : 48, roles:(p.roles || []).map(r=>txt(r, 20)) }));
    if(x.bonsPapier) c.bonsPapier = x.bonsPapier;
    for(const k of ['fraisLivraison', 'remiseMax', 'coupureHeure', 'quotaPersonnel']) if(x[k] != null) c[k] = Math.max(0, entier(x[k]));
    for(const k of ['ticketAuto', 'tiroirAuto']) if(x[k] != null) c[k] = !!x[k];
    if(x.sync){ c.sync = Object.assign({}, c.sync, { actif:!!x.sync.actif, apiKey:txt(x.sync.apiKey, 80), email:txt(x.sync.email, 80), projet:txt(x.sync.projet, 60) || 'allo-sushi-project' }); if(x.sync.motdepasse) c.sync.motdepasse = String(x.sync.motdepasse); }
    this.s.set('cfg', 'general', c);
    this.diffuser('cfg', this.cfgPublic());
    return this.cfgPublic();
  }
  cfgPublic(){ const c = JSON.parse(JSON.stringify(this.cfg())); if(c.sync){ c.sync.aMotdepasse = !!c.sync.motdepasse; delete c.sync.motdepasse; } return c; }

  /* ---------------- Commandes ---------------- */
  cmd(id){ return this.s.get('cmd', id) || err('Commande introuvable', 404); }
  cmdsActives(){
    const j = this.jourCourant();
    return this.s.liste('cmd').filter(c=>c.jour === j || c.statut === 'ouverte' || (c.statut === 'payee' && !c.sortie && c.lignes.some(l=>l.statut === 'envoye')));
  }
  sauver(c){
    c.maj = nowISO();
    c.total = this.total(c);
    c.paye = c.paiements.reduce((s, p)=>s + p.montant, 0);
    this.s.set('cmd', c.id, c);
    this.diffuser('cmd', c);
    if(c.statut !== 'ouverte') this.versSync('pos_commandes', c.id, c);
    return c;
  }
  sousTotal(c){ return c.lignes.filter(l=>l.statut !== 'annule' && !l.offert).reduce((s, l)=>s + l.prix * l.qte, 0); }
  valeurRemise(c){
    if(!c.remise) return 0;
    const st = this.sousTotal(c);
    return Math.min(st, c.remise.type === 'pct' ? Math.round(st * c.remise.val / 100) : c.remise.val);
  }
  total(c){
    if(c.nature && c.nature !== 'normal') return 0;
    return Math.max(0, this.sousTotal(c) - this.valeurRemise(c) + (c.type === 'livraison' ? entier(c.fraisLivraison) : 0));
  }
  prochainNum(jour){
    const k = this.s.get('compteurs', jour) || { n:0 };
    const n = k.n + 1; this.s.set('compteurs', jour, { n });
    return n;
  }
  creerCmd(moi, x){
    this.exiger(moi, 'commande');
    const type = TYPES[x.type] ? x.type : 'salle';
    const table = type === 'salle' ? txt(x.table, 20) : '';
    if(type === 'salle' && !table) err('Choisissez une table');
    if(table){ const deja = this.s.liste('cmd').find(c=>c.statut === 'ouverte' && c.type === 'salle' && c.table === table); if(deja && !x.forcer) return deja; }
    const jour = this.jourCourant();
    const c = { id:'c' + Date.now().toString(36) + rid(2), num:this.prochainNum(jour), jour, type, table, couverts:entier(x.couverts) || null,
      nature:'normal', client:this.clientDe(x.client), livreur:'', note:txt(x.note, 200), fraisLivraison:type === 'livraison' ? entier(this.cfg().fraisLivraison) : 0,
      creePar:moi.id, creeParNom:moi.nom, serveur:moi.nom, creeLe:nowISO(), lignes:[], envois:0, remise:null, paiements:[], statut:'ouverte', historique:[] };
    return this.sauver(c);
  }
  clientDe(x){
    if(!x) return null;
    const tel = txt(x.tel, 20).replace(/\s/g, '');
    const v = { tel, nom:txt(x.nom, 60), adresse:txt(x.adresse, 200) };
    if(!v.tel && !v.nom && !v.adresse) return null;
    if(tel){
      const old = this.s.get('clients', tel) || { tel, creeLe:nowISO(), credit:{ plafond:0, solde:0 }, nb:0 };
      this.s.set('clients', tel, Object.assign({}, old, { nom:v.nom || old.nom || '', adresse:v.adresse || old.adresse || '', vuLe:nowISO() }));
    }
    return v;
  }
  ouverte(c){ if(c.statut !== 'ouverte') err('Cette commande est déjà ' + (c.statut === 'payee' ? 'payée' : 'annulée')); }
  trace(c, moi, quoi){ c.historique = (c.historique || []).concat([{ le:nowISO(), par:moi.nom, quoi }]).slice(-200); }

  majCmd(moi, x){
    this.exiger(moi, 'commande');
    const c = this.cmd(x.id); this.ouverte(c);
    if(x.type && TYPES[x.type] && x.type !== c.type){
      c.type = x.type; this.trace(c, moi, 'Type → ' + TYPES[c.type]);
      if(c.type !== 'salle') c.table = '';
      c.fraisLivraison = c.type === 'livraison' ? (c.fraisLivraison || entier(this.cfg().fraisLivraison)) : 0;
    }
    if(x.table != null && c.type === 'salle'){
      const t = txt(x.table, 20);
      if(t && t !== c.table){
        if(this.s.liste('cmd').some(o=>o.id !== c.id && o.statut === 'ouverte' && o.type === 'salle' && o.table === t)) err('La table ' + t + ' a déjà une commande ouverte');
        this.trace(c, moi, 'Table ' + (c.table || '-') + ' → ' + t); c.table = t;
      }
    }
    if(c.type === 'salle' && !c.table) err('Choisissez une table');
    if(x.couverts != null) c.couverts = entier(x.couverts) || null;
    if(x.client !== undefined) c.client = this.clientDe(x.client);
    if(x.livreur != null) c.livreur = txt(x.livreur, 40);
    if(x.note != null) c.note = txt(x.note, 200);
    if(x.fraisLivraison != null && c.type === 'livraison') c.fraisLivraison = Math.max(0, entier(x.fraisLivraison));
    if(x.nature && NATURES[x.nature] && x.nature !== c.nature){
      if(x.nature !== 'normal'){
        const resp = this.exigerOuAccord(moi, 'offrir', x.accord);
        c.natureMotif = txt(x.motif, 120); c.natureAccord = resp ? resp.nom : moi.nom;
      }
      this.trace(c, moi, 'Nature → ' + NATURES[x.nature]); c.nature = x.nature;
    }
    return this.sauver(c);
  }

  /* Ajout de plats : { art, qte, opts:[indices par groupe], choix:[indice par groupe de formule], note } */
  ajouterLignes(moi, id, items){
    this.exiger(moi, 'commande');
    const c = this.cmd(id); this.ouverte(c);
    for(const it of items || []){
      const a = this.s.get('arts', it.art);
      if(!a || a.supprime || a.actif === false) err('Plat introuvable');
      if(a.epuise) err(a.nom + ' est épuisé');
      const qte = Math.max(1, Math.min(99, entier(it.qte) || 1));
      const opts = [];
      (a.options || []).forEach((g, gi)=>{
        const sel = (it.opts && it.opts[gi]) || [];
        const idx = (Array.isArray(sel) ? sel : [sel]).map(entier).filter(i=>i >= 0 && i < g.choix.length);
        if(g.oblig && !idx.length) err(a.nom + ' : choisir « ' + g.titre + ' »');
        for(const i of (g.multi ? idx : idx.slice(0, 1))) opts.push({ n:g.choix[i].n, sup:g.choix[i].sup || 0 });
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
      const prix = a.prix + opts.reduce((s, o)=>s + o.sup, 0);
      const note = txt(it.note, 120);
      const pareille = c.lignes.find(l=>l.statut === 'brouillon' && l.art === a.id && !l.opts.length && !opts.length && !l.note && !note && JSON.stringify(l.parts) === JSON.stringify(parts));
      if(pareille){ pareille.qte = Math.min(99, pareille.qte + qte); continue; }   // même plat simple : on augmente la quantité
      c.lignes.push({ id:'l' + rid(4), art:a.id, nom:a.nom, nom_ar:a.nom_ar || '', cat:a.cat, prix, qte, opts, parts,
        choixTxt:(a.formule && a.formule.length > 1) ? parts.map(p=>p.n) : [], note, statut:'brouillon', ajoutePar:moi.nom, ajouteLe:nowISO() });
    }
    return this.sauver(c);
  }
  /* Modifier ou retirer une ligne pas encore envoyée */
  majLigne(moi, id, lid, x){
    this.exiger(moi, 'commande');
    const c = this.cmd(id); this.ouverte(c);
    const i = c.lignes.findIndex(l=>l.id === lid); if(i < 0) err('Ligne introuvable');
    const l = c.lignes[i];
    if(l.statut !== 'brouillon') err('Déjà envoyé en cuisine : utilisez « Annuler le plat »');
    if(x.supprimer || entier(x.qte) <= 0) c.lignes.splice(i, 1);
    else { if(x.qte != null) l.qte = Math.min(99, entier(x.qte)); if(x.note != null) l.note = txt(x.note, 120); }
    return this.sauver(c);
  }
  envoyer(moi, id){
    this.exiger(moi, 'commande');
    const c = this.cmd(id); this.ouverte(c);
    const nouv = c.lignes.filter(l=>l.statut === 'brouillon');
    if(!nouv.length) return c;
    c.envois = (c.envois || 0) + 1;
    const le = nowISO();
    for(const l of nouv){ l.statut = 'envoye'; l.envoi = c.envois; l.envoyeLe = le; l.envoyePar = moi.nom; }
    c.sortie = null;   // un nouvel envoi rouvre le suivi au passe
    this.trace(c, moi, 'Envoi n°' + c.envois + ' en cuisine (' + nouv.length + ' plat(s))');
    this.sauver(c);
    this.imprimer('cuisine', { cmd:c, lignes:nouv, envoi:c.envois });
    return c;
  }
  annulerLigne(moi, x){
    const c = this.cmd(x.id); this.ouverte(c);
    const l = c.lignes.find(y=>y.id === x.lid) || err('Ligne introuvable');
    if(l.statut === 'brouillon') return this.majLigne(moi, x.id, x.lid, { supprimer:true });
    if(l.statut === 'annule') return c;
    const motif = txt(x.motif, 120); if(!motif) err('Motif obligatoire');
    const resp = this.exigerOuAccord(moi, 'annulerEnvoye', x.accord);
    const prepare = l.parts.some(p=>p.statut !== 'attente');
    l.statut = 'annule'; l.annule = { par:moi.nom, accord:resp ? resp.nom : '', le:nowISO(), motif, perte:prepare || !!x.perte };
    this.trace(c, moi, 'Annulation ' + l.qte + ' x ' + l.nom + ' : ' + motif);
    this.sauver(c);
    this.imprimer('annulation', { cmd:c, ligne:l });
    return c;
  }
  offrirLigne(moi, x){
    const c = this.cmd(x.id); this.ouverte(c);
    const l = c.lignes.find(y=>y.id === x.lid) || err('Ligne introuvable');
    if(x.annuler){ l.offert = null; this.trace(c, moi, 'Retire « offert » : ' + l.nom); return this.sauver(c); }
    const motif = txt(x.motif, 120); if(!motif) err('Motif obligatoire');
    const resp = this.exigerOuAccord(moi, 'offrir', x.accord);
    l.offert = { par:moi.nom, accord:resp ? resp.nom : '', le:nowISO(), motif };
    this.trace(c, moi, 'Offert : ' + l.qte + ' x ' + l.nom + ' (' + motif + ')');
    return this.sauver(c);
  }
  remise(moi, x){
    const c = this.cmd(x.id); this.ouverte(c);
    if(x.retirer){ c.remise = null; this.trace(c, moi, 'Remise retirée'); return this.sauver(c); }
    const type = x.type === 'montant' ? 'montant' : 'pct';
    const val = Math.max(0, entier(x.val)); if(!val) err('Valeur de remise vide');
    if(type === 'pct' && val > 100) err('Remise de plus de 100 %');
    const motif = txt(x.motif, 120); if(!motif) err('Motif obligatoire');
    const st = this.sousTotal(c);
    const pct = type === 'pct' ? val : (st ? val * 100 / st : 100);
    let resp = null;
    const d = this.droitsDe(moi);
    const max = moi.remiseMax != null ? moi.remiseMax : this.cfg().remiseMax;
    if(!d.remise || (moi.role !== 'admin' && pct > max + 1e-9)){
      if(!x.accord || !x.accord.staff) err('ACCORD:remise', 403);
      resp = this.verifierPin(x.accord.staff, x.accord.pin);
      const rmax = resp.role === 'admin' ? 100 : (resp.remiseMax != null ? resp.remiseMax : this.cfg().remiseMax);
      if(!this.droitsDe(resp).remise || pct > rmax + 1e-9) err(resp.nom + ' ne peut pas accorder cette remise', 403);
    }
    c.remise = { type, val, motif, par:moi.nom, accord:resp ? resp.nom : '', le:nowISO() };
    this.trace(c, moi, 'Remise ' + (type === 'pct' ? val + ' %' : money(val)) + ' : ' + motif);
    return this.sauver(c);
  }
  /* Paiement : { mode, montant, recu (espèces données), lignes:[ids] (partage par plats) } */
  payer(moi, x){
    this.exiger(moi, 'encaisser');
    const c = this.cmd(x.id); this.ouverte(c);
    if(!MODES[x.mode]) err('Moyen de paiement inconnu');
    if(c.lignes.some(l=>l.statut === 'brouillon')) err('Des plats ne sont pas encore envoyés : envoyez-les ou retirez-les');
    const total = this.total(c);
    const reste = total - c.paiements.reduce((s, p)=>s + p.montant, 0);
    let montant = x.montant == null || x.montant === '' ? reste : entier(x.montant);
    if(montant <= 0 && reste > 0) err('Montant vide');
    if(montant > reste) err('Le montant dépasse le reste à payer (' + money(reste) + ')');
    if(x.mode === 'credit'){
      const tel = c.client && c.client.tel; if(!tel) err('Crédit : indiquez le téléphone du client');
      const cl = this.s.get('clients', tel) || err('Client inconnu');
      const cr = cl.credit || { plafond:0, solde:0 };
      if(!cr.plafond) err('Ce client n\'a pas de compte crédit (plafond à régler dans Gestion › Clients)');
      if(cr.solde + montant > cr.plafond){ const resp = this.exigerOuAccord(moi, 'gestion', x.accord); x._accordCredit = resp ? resp.nom : moi.nom; }
      this.s.set('clients', tel, Object.assign({}, cl, { credit:{ plafond:cr.plafond, solde:cr.solde + montant },
        mouvements:(cl.mouvements || []).concat([{ le:nowISO(), montant, cmd:c.id, num:c.num, jour:c.jour, par:moi.nom }]).slice(-300) }));
    }
    const recu = x.mode === 'especes' && x.recu ? entier(x.recu) : null;
    if(recu != null && recu < montant) err('Somme reçue inférieure au montant');
    if(montant > 0) c.paiements.push({ id:'p' + rid(3), mode:x.mode, montant, recu, rendu:recu != null ? recu - montant : null, par:moi.nom, le:nowISO(), lignes:Array.isArray(x.lignes) ? x.lignes.slice(0, 100) : null });
    for(const lid of x.lignes || []){ const l = c.lignes.find(y=>y.id === lid); if(l) l.payee = true; }
    const resteApres = total - c.paiements.reduce((s, p)=>s + p.montant, 0);
    this.trace(c, moi, 'Paiement ' + money(montant) + ' (' + MODES[x.mode] + ')');
    if(resteApres <= 0){
      c.statut = 'payee'; c.payeLe = nowISO(); c.encaissePar = moi.nom;
      if(c.client && c.client.tel){ const cl = this.s.get('clients', c.client.tel); if(cl) this.s.set('clients', cl.tel, Object.assign({}, cl, { nb:(cl.nb || 0) + 1, totalDepense:(cl.totalDepense || 0) + total })); }
    }
    this.sauver(c);
    if(x.mode === 'especes' && this.cfg().tiroirAuto) this.imprimer('tiroir', {});
    if(c.statut === 'payee' && (this.cfg().ticketAuto || x.ticket)) this.imprimer('ticket', { cmd:c });
    return c;
  }
  annulerPaiement(moi, x){
    const c = this.cmd(x.id);
    const resp = this.exigerOuAccord(moi, 'annulerCmd', x.accord);
    const i = c.paiements.findIndex(p=>p.id === x.pid); if(i < 0) err('Paiement introuvable');
    const p = c.paiements[i];
    if(p.mode === 'credit' && c.client && c.client.tel){
      const cl = this.s.get('clients', c.client.tel);
      if(cl){ const cr = cl.credit || { plafond:0, solde:0 }; this.s.set('clients', cl.tel, Object.assign({}, cl, { credit:{ plafond:cr.plafond, solde:cr.solde - p.montant } })); }
    }
    c.paiements.splice(i, 1);
    c.statut = 'ouverte'; c.payeLe = null;
    this.trace(c, moi, 'Paiement annulé ' + money(p.montant) + (resp ? ' (accord ' + resp.nom + ')' : ''));
    return this.sauver(c);
  }
  annulerCmd(moi, x){
    const c = this.cmd(x.id); this.ouverte(c);
    const envoye = c.lignes.some(l=>l.statut === 'envoye');
    if(c.paiements.length) err('Annulez d\'abord les paiements');
    const motif = txt(x.motif, 120);
    let resp = null;
    if(envoye){ if(!motif) err('Motif obligatoire'); resp = this.exigerOuAccord(moi, 'annulerCmd', x.accord); }
    for(const l of c.lignes) if(l.statut === 'envoye'){ l.statut = 'annule'; l.annule = { par:moi.nom, accord:resp ? resp.nom : '', le:nowISO(), motif, perte:l.parts.some(p=>p.statut !== 'attente') }; }
    c.lignes = c.lignes.filter(l=>l.statut !== 'brouillon');
    c.statut = 'annulee'; c.annuleLe = nowISO(); c.annule = { par:moi.nom, accord:resp ? resp.nom : '', motif };
    this.trace(c, moi, 'Commande annulée' + (motif ? ' : ' + motif : ''));
    this.sauver(c);
    if(envoye) this.imprimer('annulationCmd', { cmd:c });
    if(!c.lignes.length && !envoye){ this.s.del('cmd', c.id); this.diffuser('cmdSupprimee', { id:c.id }); }
    return c;
  }
  /* Rassembler deux tables / déplacer des plats vers une autre commande */
  fusionner(moi, x){
    this.exiger(moi, 'commande');
    const src = this.cmd(x.de), dst = this.cmd(x.vers);
    this.ouverte(src); this.ouverte(dst);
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
    const statut = ['attente', 'pret', 'servi'].includes(x.statut) ? x.statut : 'pret';
    let n = 0;
    for(const l of c.lignes){
      if(l.statut !== 'envoye') continue;
      if(x.envoi && l.envoi !== x.envoi) continue;
      if(x.lid && l.id !== x.lid) continue;
      l.parts.forEach((p, i)=>{
        if(x.poste && p.poste !== x.poste) return;
        if(x.pi != null && x.pi !== i) return;
        if(p.statut === statut) return;
        p.statut = statut; n++;
        if(statut === 'pret'){ p.pretLe = nowISO(); p.pretPar = moi.nom; }
        if(statut === 'attente'){ p.pretLe = null; }
        if(statut === 'servi') p.serviLe = nowISO();
      });
    }
    if(!n) return c;
    return this.sauver(c);
  }
  sortie(moi, x){
    this.exiger(moi, 'cuisine');
    const c = this.cmd(x.id);
    const le = nowISO();
    for(const l of c.lignes) if(l.statut === 'envoye') for(const p of l.parts){ if(p.statut !== 'servi'){ p.statut = 'servi'; p.serviLe = le; if(!p.pretLe) p.pretLe = le; } }
    c.sortie = { le, par:moi.nom, envoi:c.envois };
    this.trace(c, moi, c.type === 'livraison' ? 'Remise au livreur' : c.type === 'emporter' ? 'Remise au client' : 'Servie');
    return this.sauver(c);
  }

  /* ---------------- Clients ---------------- */
  chercherClients(q){
    q = txt(q, 40).replace(/\s/g, '').toLowerCase(); if(q.length < 2) return [];
    return this.s.liste('clients').filter(c=>c.tel.includes(q) || (c.nom || '').toLowerCase().replace(/\s/g, '').includes(q)).slice(0, 10);
  }
  enregistrerClient(moi, x){
    const tel = txt(x.tel, 20).replace(/\s/g, ''); if(!tel) err('Téléphone obligatoire');
    const old = this.s.get('clients', tel) || { tel, creeLe:nowISO(), credit:{ plafond:0, solde:0 }, nb:0 };
    const v = Object.assign({}, old, { nom:txt(x.nom, 60), adresse:txt(x.adresse, 200), notes:txt(x.notes, 300) });
    if(x.plafond != null){ this.exiger(moi, 'gestion'); v.credit = { plafond:Math.max(0, entier(x.plafond)), solde:(old.credit || {}).solde || 0 }; }
    this.s.set('clients', tel, v); return v;
  }
  rembourserCredit(moi, x){
    this.exiger(moi, 'encaisser');
    const cl = this.s.get('clients', txt(x.tel, 20)) || err('Client inconnu');
    const m = entier(x.montant); if(m <= 0) err('Montant vide');
    const cr = cl.credit || { plafond:0, solde:0 };
    if(m > cr.solde) err('Le client ne doit que ' + money(cr.solde));
    const mode = MODES[x.mode] && x.mode !== 'credit' ? x.mode : 'especes';
    const r = { le:nowISO(), montant:-m, mode, par:moi.nom, jour:this.jourCourant() };
    this.s.set('clients', cl.tel, Object.assign({}, cl, { credit:{ plafond:cr.plafond, solde:cr.solde - m }, mouvements:(cl.mouvements || []).concat([r]).slice(-300) }));
    this.s.set('reglements', 'r' + Date.now().toString(36) + rid(2), { tel:cl.tel, nom:cl.nom, montant:m, mode, par:moi.nom, le:r.le, jour:r.jour });
    if(mode === 'especes' && this.cfg().tiroirAuto) this.imprimer('tiroir', {});
    return this.s.get('clients', cl.tel);
  }

  /* ---------------- Rapport Z ---------------- */
  rapport(jour){
    jour = jour || this.jourCourant();
    const cmds = this.s.liste('cmd').filter(c=>c.jour === jour);
    const R = { jour, nbCmd:0, ca:0, parMode:{}, parType:{}, parServeur:{}, remises:[], annulations:[], offerts:[], natures:{}, ouvertes:[], annuleesCmd:0,
      totRemises:0, totAnnul:0, totOfferts:0, totNatures:0, topPlats:{}, couverts:0, livraison:0, credit:0, reglementsCredit:0, tempsPrep:{} };
    for(const c of cmds){
      if(c.statut === 'ouverte'){ R.ouvertes.push({ id:c.id, num:c.num, table:c.table, type:c.type, total:this.total(c) }); continue; }
      for(const l of c.lignes){
        if(l.statut === 'annule'){ const v = l.prix * l.qte; R.totAnnul += v; R.annulations.push({ num:c.num, nom:l.nom, qte:l.qte, valeur:v, motif:l.annule.motif, par:l.annule.par, accord:l.annule.accord, perte:l.annule.perte }); }
        else if(l.offert){ const v = l.prix * l.qte; R.totOfferts += v; R.offerts.push({ num:c.num, nom:l.nom, qte:l.qte, valeur:v, motif:l.offert.motif, par:l.offert.par }); }
        if(l.statut === 'envoye'){
          R.topPlats[l.nom] = (R.topPlats[l.nom] || 0) + l.qte;
          for(const p of l.parts) if(p.pretLe && l.envoyeLe){
            const m = (Date.parse(p.pretLe) - Date.parse(l.envoyeLe)) / 60000;
            const t = R.tempsPrep[p.poste] || (R.tempsPrep[p.poste] = { n:0, somme:0, retards:0 });
            const delai = ((this.cfg().postes || []).find(x=>x.id === p.poste) || {}).delai || 15;
            t.n++; t.somme += m; if(m > delai) t.retards++;
          }
        }
      }
      if(c.statut === 'annulee'){ R.annuleesCmd++; continue; }
      if(c.nature && c.nature !== 'normal'){
        const v = this.sousTotal(c); R.totNatures += v;
        const n = R.natures[c.nature] || (R.natures[c.nature] = { nb:0, valeur:0, details:[] });
        n.nb++; n.valeur += v; n.details.push({ num:c.num, valeur:v, motif:c.natureMotif || '', par:c.natureAccord || '' });
        continue;
      }
      const tot = this.total(c);
      R.nbCmd++; R.ca += tot; R.couverts += c.couverts || 0;
      if(c.type === 'livraison') R.livraison += entier(c.fraisLivraison);
      for(const p of c.paiements) R.parMode[p.mode] = (R.parMode[p.mode] || 0) + p.montant;
      const t = R.parType[c.type] || (R.parType[c.type] = { nb:0, ca:0 }); t.nb++; t.ca += tot;
      const s = R.parServeur[c.serveur] || (R.parServeur[c.serveur] = { nb:0, ca:0 }); s.nb++; s.ca += tot;
      if(c.remise){ const v = this.valeurRemise(c); R.totRemises += v; R.remises.push({ num:c.num, valeur:v, motif:c.remise.motif, par:c.remise.par, accord:c.remise.accord }); }
    }
    for(const r of this.s.liste('reglements').filter(r=>r.jour === jour)){ R.reglementsCredit += r.montant; R.parModeReglements = R.parModeReglements || {}; R.parModeReglements[r.mode] = (R.parModeReglements[r.mode] || 0) + r.montant; }
    R.credit = R.parMode.credit || 0;
    R.especesAttendues = (R.parMode.especes || 0) + ((R.parModeReglements || {}).especes || 0);
    R.ticketMoyen = R.nbCmd ? Math.round(R.ca / R.nbCmd) : 0;
    R.topPlats = Object.entries(R.topPlats).sort((a, b)=>b[1] - a[1]).slice(0, 10).map(([nom, qte])=>({ nom, qte }));
    for(const k of Object.keys(R.tempsPrep)){ const t = R.tempsPrep[k]; t.moyenne = t.n ? Math.round(t.somme / t.n * 10) / 10 : 0; delete t.somme; }
    R.epuises = this.s.liste('arts').filter(a=>a.epuise && !a.supprime).map(a=>a.nom);
    const j = this.s.get('jours', jour); R.cloture = j && j.clotureLe ? { le:j.clotureLe, par:j.cloturePar } : null;
    return R;
  }
  cloturer(moi, jour, forcer){
    this.exiger(moi, 'rapport');
    jour = jour || this.jourCourant();
    const R = this.rapport(jour);
    if(R.ouvertes.length && !forcer) err('Il reste ' + R.ouvertes.length + ' commande(s) ouverte(s) : encaissez-les ou annulez-les');
    if(R.cloture) err('Journée déjà clôturée');
    this.s.set('jours', jour, { jour, clotureLe:nowISO(), cloturePar:moi.nom, z:R });
    const R2 = this.rapport(jour);
    this.versSync('pos_jours', jour, R2);
    try{ this.s.copieDuJour(jour); }catch(e){ console.error('Copie du jour impossible', e.message); }
    this.imprimer('z', { R:R2 });
    this.diffuser('jour', { jour:this.jourCourant() });
    return R2;
  }
  historique(jour){ return this.s.liste('cmd').filter(c=>c.jour === jour).sort((a, b)=>a.num - b.num); }
  joursConnus(){ const s = new Set(this.s.liste('cmd').map(c=>c.jour)); return [...s].sort().reverse().slice(0, 120); }
}

module.exports = { Metier, ErreurMetier, DROITS, ROLES, MODES, TYPES, NATURES, money, heure, entier };
