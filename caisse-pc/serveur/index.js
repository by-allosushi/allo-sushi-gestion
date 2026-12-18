'use strict';
/* Allo Sushi — Caisse maison : serveur local (PC du restaurant).
   Lancé par le programme Windows (bureau/main.js) ou à la main : node serveur/index.js
   Les tablettes et téléphones du resto l'ouvrent sur le même Wi-Fi (l'appli Android le trouve toute seule).
   Fonctionne sans internet ; l'envoi vers Firebase se fait tout seul quand internet revient. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { Stockage } = require('./stockage');
const { Metier, ErreurMetier, DROITS, ROLES, MODES, TYPES, NATURES, SOURCES, ALLERGENES, LANGUES, BILLETS } = require('./metier');
const { LECTURE, LECTURE_ROLES, DROITS_INTERDITS, GEST_INTERDITS, CAISSES, ROLE_IMPRIMANTE_CAISSE, COMPTES, ORIGINES, TYPES_ARGENT } = require('./constantes');
const { FileImpression, Bon, verifier, listerImprimantesWindows } = require('./impression');
const B = require('./bons');
const { Synchro } = require('./synchro');
const { Secrets, retirerMotdepasse } = require('./secrets');
const SYS = require('./systeme');

const VERSION = require('../package.json').version;

const TYPES_MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json',
  '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml', '.ico':'image/x-icon', '.webmanifest':'application/manifest+json', '.woff2':'font/woff2', '.mp3':'audio/mpeg', '.wav':'audio/wav' };

function adressesIP(){
  const res = [];
  for(const [nom, l] of Object.entries(os.networkInterfaces())) for(const a of l || []) if(a.family === 'IPv4' && !a.internal && !/vEthernet|VirtualBox|VMware|WSL/i.test(nom)) res.push(a.address);
  return res;
}

/* opts : { port, donnees, publicDir, rasteriser(html, largeurPx) -> Promise<{ bits, w, h }>, journal } */
function demarrer(opts){
  opts = opts || {};
  const PORT = Number(opts.port || process.env.CAISSE_PORT || 8080);
  const DONNEES = opts.donnees || process.env.CAISSE_DONNEES || path.join(__dirname, '..', 'donnees');
  const PUBLIC = opts.publicDir || path.join(__dirname, '..', 'public');
  const store = new Stockage(DONNEES);
  const flux = new Set();      // connexions « en direct » des employés
  const fluxPublic = new Set(); // écran TV, écran client, tablettes à table

  /* lot 2 : data peut être une fonction (employé connecté -> données ou null) : chaque appareil ne reçoit que ce qu'il a le droit de voir */
  function diffuser(type, data){
    const pourTous = typeof data !== 'function';
    const msg = pourTous ? 'event: ' + type + '\ndata: ' + JSON.stringify(data) + '\n\n' : null;
    for(const c of flux){
      try{
        if(pourTous){ c.res.write(msg); continue; }
        const st = M.s.get('staff', c.moi); if(!st || st.actif === false) continue;
        const d = data(st); if(d == null) continue;
        c.res.write('event: ' + type + '\ndata: ' + JSON.stringify(d) + '\n\n');
      }catch(e){}
    }
    if(type === 'cmd' || type === 'cmdSupprimee') majPublic();
  }
  function diffuserPublic(type, data, filtre){
    const msg = 'event: ' + type + '\ndata: ' + JSON.stringify(data) + '\n\n';
    for(const c of fluxPublic){ if(filtre && !filtre(c)) continue; try{ c.res.write(msg); }catch(e){} }
  }
  let tPublic = null;
  function majPublic(){ clearTimeout(tPublic); tPublic = setTimeout(()=>diffuserPublic('tv', etatTV()), 300); }

  let M;
  const imp = new FileImpression({
    getImprimante:(id)=>(M.cfg().imprimantes || []).find(i=>i.id === id) || null,
    onChange:()=>diffuser('etat', etatSysteme())
  });
  // lot 1 : le mot de passe Firebase est gardé à part (donnees/secrets.json), jamais dans les données ni les sauvegardes
  const secrets = new Secrets(DONNEES);
  const sync = new Synchro(store, ()=>{ const c = store.get('cfg', 'general') || {}; return Object.assign({}, c, { sync:Object.assign({}, c.sync, { motdepasse:secrets.get('syncMotdepasse') }) }); }, ()=>diffuser('etat', etatSysteme()));
  sync.onSite = (d)=>M.importerSite(d);
  sync.onLivreur = (d)=>M.evtLivreur(d);

  const impsPour = (role)=>(M.cfg().imprimantes || []).filter(i=>(i.roles || []).includes(role));
  /* deux caisses possibles : « service à table » (caisse-salle) et « emporter et livraison » (caisse-comptoir) ;
     sans réglage particulier, l'imprimante « Caisse » sert pour tout */
  const impCaisse = (type)=>(type ? impsPour(type === 'salle' ? 'caisse-salle' : 'caisse-comptoir')[0] : null) || impsPour('caisse')[0] || (M.cfg().imprimantes || [])[0] || null;
  /* lot 3 : le tiroir (et le ticket) de la caisse qui encaisse : Caisse 1 = imprimante « caisse-salle », Caisse 2 = « caisse-comptoir » */
  const impDeCaisse = (k)=>(ROLE_IMPRIMANTE_CAISSE[k] ? impsPour(ROLE_IMPRIMANTE_CAISSE[k])[0] : null) || null;
  const largeurPx = (i)=>(i.largeur || 48) <= 32 ? 384 : 576;
  /* Bon en image (pour l'arabe) quand le programme Windows sait dessiner ; sinon null */
  function enImage(i, rendu){
    if(!opts.rasteriser || !rendu) return null;
    return opts.rasteriser(B.pageHtml(rendu.html, largeurPx(i), rendu.rtl), largeurPx(i))
      .then(r=>new Bon(i.largeur).image(r.bits, r.w, r.h).avance(4).couper().buffer());
  }

  function imprimer(quoi, d){
    const cfg = M.cfg();
    try{
      if(quoi === 'cuisine' || quoi === 'annulation' || quoi === 'annulationCmd' || quoi === 'refaire'){
        const lignes = quoi === 'cuisine' ? d.lignes : quoi === 'annulation' || quoi === 'refaire' ? [d.ligne] : d.cmd.lignes.filter(l=>l.statut === 'annule');
        const postes = new Set(); lignes.forEach(l=>l.parts.forEach(p=>p.poste && postes.add(p.poste)));
        for(const poste of postes){
          if(!(cfg.bonsPapier || {})[poste]) continue;
          let cibles = impsPour(poste); if(!cibles.length){ const c = impCaisse(); cibles = c ? [c] : []; }
          for(const i of cibles){
            let buf;
            if(quoi === 'cuisine') buf = (i.arabe && enImage(i, B.bonCuisineHtml(cfg, d.cmd, lignes, d.envoi, poste, 'ar'))) || B.bonCuisine(cfg, i, d.cmd, lignes, d.envoi, poste);
            else if(quoi === 'refaire') buf = B.bonRefaire(cfg, i, d.cmd, d.ligne, poste);
            else buf = B.bonAnnulation(cfg, i, d.cmd, lignes, poste);
            if(buf) imp.ajouter(i.id, buf, ({ cuisine:'Bon ', refaire:'À refaire ', annulation:'Annulation ', annulationCmd:'Annulation ' })[quoi] + poste + ' n°' + d.cmd.num);
          }
        }
        return;
      }
      // lot 3 : le tiroir qui s'ouvre est celui de la caisse qui encaisse (jamais selon le type de commande)
      if(quoi === 'tiroir' && d && d.caisse && CAISSES[d.caisse] && !impDeCaisse(d.caisse) && M.caissesDeclarees().length > 1){
        console.error('Tiroir ' + d.caisse + ' : aucune imprimante « ' + ROLE_IMPRIMANTE_CAISSE[d.caisse] + ' » réglée'); return;
      }
      const i = (d && d.caisse && impDeCaisse(d.caisse)) || impCaisse(quoi === 'tiroir' ? null : d && d.cmd ? d.cmd.type : d && d.type); if(!i) return;
      if(quoi === 'ticket' || quoi === 'addition'){
        const paye = quoi === 'ticket';
        const langue = d.langue || cfg.ticketLangue || 'fr';
        const buf = (langue !== 'fr' && enImage(i, B.ticketHtml(cfg, d.cmd, M, paye, langue))) || B.ticket(cfg, i, d.cmd, M, paye);
        imp.ajouter(i.id, buf, (paye ? 'Ticket n°' : 'Addition n°') + d.cmd.num);
      }
      else if(quoi === 'parts'){ for(let k = 1; k <= d.n; k++) imp.ajouter(i.id, B.bonPart(cfg, i, d.cmd, k, d.n, d.montants[k - 1]), 'Part ' + k + '/' + d.n); }
      else if(quoi === 'z') imp.ajouter(i.id, B.rapportZ(cfg, i, d.R), 'Rapport Z ' + d.R.jour);
      else if(quoi === 'bonCadeau') imp.ajouter(i.id, B.bonCadeau(cfg, i, d.bon), 'Bon cadeau');
      else if(quoi === 'tiroir') imp.ajouter(i.id, new Bon(i.largeur).tiroir().buffer(), 'Tiroir');
    }catch(e){ console.error('Impression', quoi, e); }
  }

  M = new Metier(store, { diffuser, imprimer, secrets, versSync:(c, id, v)=>sync.ajouter(c, id, v) });
  M.syncEnLigne();

  function etatSysteme(){
    return { version:VERSION, impression:{ file:imp.enAttente(), etat:imp.etat }, sync:Object.assign({}, sync.etat, { actif:!!(M.cfg().sync || {}).actif }), jour:M.jourCourant(),
      adresses:adressesIP(), port:PORT, appareils:flux.size, ecrans:fluxPublic.size, disque:SYS.placeDisque(DONNEES), windows:process.platform === 'win32', images:!!opts.rasteriser };
  }
  /* Écran TV (66) : numéros en préparation et prêts (à emporter, livraison, commandes des clients) */
  function etatTV(){
    const j = M.jourCourant();
    const out = { prep:[], prets:[], resto:(M.cfg().resto || {}).nom, logo:((M.cfg().theme || {}).logo) || '' };
    for(const c of M.s.liste('cmd')){
      if(c.jour !== j || c.formation || c.type === 'salle' || c.statut === 'annulee' || c.statut === 'a_valider' || c.sortie) continue;
      const env = c.lignes.filter(l=>l.statut === 'envoye'); if(!env.length) continue;
      const pret = env.every(l=>l.parts.every(p=>p.statut === 'pret' || p.statut === 'servi'));
      (pret ? out.prets : out.prep).push({ num:c.num, nom:c.client && c.client.nom ? c.client.nom.split(' ')[0] : '', pretLe:pret ? Math.max(...env.flatMap(l=>l.parts.map(p=>Date.parse(p.pretLe) || 0))) : null });
    }
    out.prets.sort((a, b)=>b.pretLe - a.pretLe);
    return out;
  }
  /* Écran tourné vers le client (16) : ce que le caissier tape, en direct */
  const ecrans = {};   // poste -> { cmd, merci }
  function etatEcran(poste){
    const e = ecrans[poste] || {};
    const c = e.cmd && M.s.get('cmd', e.cmd);
    const cfg = M.cfg();
    return { resto:cfg.resto.nom, logo:(cfg.theme || {}).logo || '', merci:e.merci || null,
      cmd:c && (c.statut === 'ouverte' || e.merci) ? { num:c.num, type:c.type, table:c.table, total:M.total(c), remise:M.valeurRemise(c), frais:c.type === 'livraison' ? c.fraisLivraison : 0,
        paye:c.paye, rendu:(c.paiements.slice(-1)[0] || {}).rendu, lignes:c.lignes.filter(l=>l.statut !== 'annule').map(l=>({ nom:l.nom, nom_ar:l.nom_ar, qte:l.qte, prix:l.prix, offert:!!l.offert, opts:(l.opts || []).map(o=>o.n) })) } : null };
  }

  /* ---------------- Routes : nom -> { droit (false = public, null = connecté), fn(moi, corps, jeton) } ---------------- */
  const R = {};
  const route = (nom, droit, fn)=>{ R[nom] = { droit, fn }; };
  const ref = { DROITS, LECTURE, LECTURE_ROLES, DROITS_INTERDITS, GEST_INTERDITS, ROLES:Object.fromEntries(Object.entries(ROLES).map(([k, v])=>[k, v.nom])), DROITS_ROLES:Object.fromEntries(Object.entries(ROLES).map(([k, v])=>[k, v.droits])),
    MODES, TYPES, NATURES, SOURCES, ALLERGENES, LANGUES, BILLETS, CAISSES, COMPTES, ORIGINES, TYPES_ARGENT };

  route('ping', false, ()=>({ ok:true, app:'allo-sushi-caisse', version:VERSION, resto:(M.cfg().resto || {}).nom }));
  route('accueil', false, ()=>({ staff:M.staffPublic(), aucunAdmin:M.aucunAdmin(), resto:(M.cfg().resto || {}).nom, logo:((M.cfg().theme || {}).logo) || '', version:VERSION, reprise:M.reprise }));
  route('premier-admin', false, (_, b)=>{ const { id } = M.premierAdmin(b.nom, b.pin); return M.connexion(id, b.pin, b.appareil, b.appareilId); });
  route('connexion', false, (_, b)=>M.connexion(b.staff, b.pin, b.appareil, b.appareilId));
  /* Code admin oublié : on prouve qu'on est l'administrateur de l'app de gestion en ligne (nom d'utilisateur + mot de passe Firebase).
     Personne d'autre ne peut reprendre l'accès gérant. Internet nécessaire. 5 essais par quart d'heure. */
  const essaisSecours = [];
  route('secours-admin', false, async (_, b)=>{
    const now = Date.now(); while(essaisSecours.length && now - essaisSecours[0] > 900000) essaisSecours.shift();
    if(essaisSecours.length >= 5) throw new ErreurMetier('Trop d\'essais : réessayez dans 15 minutes', 429);
    essaisSecours.push(now);
    const pin = String(b.pin || ''); if(!/^\d{4,6}$/.test(pin)) throw new ErreurMetier('Le nouveau code doit avoir 4 à 6 chiffres');
    const uname = String(b.utilisateur || '').trim().toLowerCase(), pwd = String(b.motdepasse || '');
    if(!uname || !pwd) throw new ErreurMetier('Nom d\'utilisateur et mot de passe obligatoires');
    const projet = ((M.cfg().sync || {}).projet) || 'allo-sushi-project', key = ((M.cfg().sync || {}).apiKey) || 'AIzaSyAy-IYGVxejJI9uN_qJDGcY0of-vY6AwIg';
    const base = 'https://firestore.googleapis.com/v1/projects/' + projet + '/databases/(default)/documents/';
    const safe = uname.replace(/[^a-z0-9]/g, c=>'-' + c.charCodeAt(0).toString(16) + '-');
    let v = 0;
    try{ const r = await fetch(base + 'auth_index/' + encodeURIComponent(uname)); if(r.ok){ const j = await r.json(); const f = (j.fields || {}).v || {}; v = Number(f.integerValue || f.doubleValue || 0) || 0; } }
    catch(e){ throw new ErreurMetier('Pas d\'internet : il faut internet pour cette vérification'); }
    const r1 = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + key, { method:'POST', headers:{ 'Content-Type':'application/json' },
      body:JSON.stringify({ email:safe + (v ? '.v' + v : '') + '@allo-sushi.app', password:pwd, returnSecureToken:true }) });
    const j1 = await r1.json();
    if(!r1.ok) throw new ErreurMetier('Nom d\'utilisateur ou mot de passe de gestion incorrect');
    const auth = { headers:{ Authorization:'Bearer ' + j1.idToken } };
    const r2 = await fetch(base + 'roles/' + j1.localId, auth); const j2 = r2.ok ? await r2.json() : {};
    const userId = (((j2.fields || {}).userId) || {}).stringValue;
    const r3 = userId ? await fetch(base + 'app_users/' + encodeURIComponent(userId), auth) : null; const j3 = r3 && r3.ok ? await r3.json() : {};
    if(!(((j3.fields || {}).isAdmin) || {}).booleanValue) throw new ErreurMetier('Ce compte n\'est pas administrateur de la gestion');
    return M.secoursAdmin(pin, userId);
  });
  route('deconnexion', null, (moi, b, jeton)=>{ M.deconnexion(jeton); return { ok:true }; });
  route('moi/pin', null, (moi, b)=>M.changerPin(moi, b));
  route('init', null, (moi)=>({ moi:M.moiPublic(moi), cfg:M.cfgPour(moi), carte:M.carte(), cmds:M.cmdsPour(moi), staff:M.staffPublic(), etat:etatSysteme(), ref,
    service:M.etatService(), resas:M.resas({ du:M.jourCourant(), au:M.jourCourant() }), attente:M.attente(), livreurs:M.livreurs(), top:M.topVentes(), tableau:M.tableau(moi), alertes:M.alertesPour(moi), delais:M.droitsDe(moi).commande ? M.tempsAttente() : null,
    alertesCuisine:M.alertesCuisinePour(moi), pretsDeSuite:M.pretsDeSuitePour(moi) }));   // lot 5
  route('etat', null, ()=>etatSysteme());

  route('cmd/creer', 'commande', (moi, b)=>M.creerCmd(moi, b));
  route('cmd/maj', 'commande', (moi, b)=>M.majCmd(moi, b));
  route('cmd/ajouter', 'commande', (moi, b)=>M.ajouterLignes(moi, b.id, b.items));
  route('cmd/ligne', 'commande', (moi, b)=>M.majLigne(moi, b.id, b.lid, b));
  route('cmd/envoyer', 'commande', (moi, b)=>M.envoyer(moi, b.id, b));
  route('cmd/annuler-ligne', null, (moi, b)=>M.annulerLigne(moi, b));
  route('cmd/offrir', null, (moi, b)=>M.offrirLigne(moi, b));
  route('cmd/remise', null, (moi, b)=>M.remise(moi, b));
  route('cmd/code', 'commande', (moi, b)=>M.appliquerCode(moi, b));
  route('cmd/points', 'encaisser', (moi, b)=>M.utiliserPoints(moi, b));
  route('cmd/payer', 'encaisser', (moi, b)=>M.payer(moi, b));
  route('cmd/annuler-paiement', null, (moi, b)=>M.annulerPaiement(moi, b));
  route('cmd/annuler', null, (moi, b)=>M.annulerCmd(moi, b));
  route('cmd/fusionner', 'commande', (moi, b)=>M.fusionner(moi, b));
  route('cmd/regrouper', 'commande', (moi, b)=>M.regrouper(moi, b));
  route('cmd/degrouper', 'commande', (moi, b)=>M.degrouper(moi, b));
  route('cmd/transferer', 'commande', (moi, b)=>M.transferer(moi, b));
  route('cmd/habitude', 'commande', (moi, b)=>M.enregistrerHabitude(moi, b));
  route('cmd/depuis-client', 'commande', (moi, b)=>M.ajouterDepuisClient(moi, b));
  route('cmd/valider-client', 'commande', (moi, b)=>M.validerClient(moi, b));
  route('cmd/depart', 'livraison', (moi, b)=>M.departLivraison(moi, b));
  route('cmd/facture', 'encaisser', (moi, b)=>M.emettreFacture(moi, b));
  route('cmd/get', null, (moi, b)=>M.cmdPour(moi, b.id));
  route('cmd/imprimer', null, (moi, b)=>{
    const c = M.cmdPour(moi, b.id);
    if(b.quoi === 'addition'){ imprimer('addition', { cmd:c, langue:b.langue }); if(c.statut === 'ouverte' && !c.additionDemandee){ c.additionDemandee = true; M.sauver(c); } }
    else if(b.quoi === 'ticket') imprimer('ticket', { cmd:c, langue:b.langue });
    else if(b.quoi === 'cuisine'){ M.exiger(moi, 'commande'); imprimer('cuisine', { cmd:c, lignes:c.lignes.filter(l=>l.statut === 'envoye'), envoi:c.envois }); }
    else if(b.quoi === 'parts'){
      const n = Math.max(2, Math.min(20, Number(b.n) || 2));
      const reste = M.resteAPayer(c);
      const base = Math.floor(reste / n), montants = Array.from({ length:n }, (_, i)=>base + (i < reste - base * n ? 1 : 0));
      imprimer('parts', { cmd:c, n, montants });
    }
    return { ok:true };
  });

  route('tiroir', 'tiroir', (moi, b)=>M.tiroirSansVente(moi, b));
  // lot 3 : caisse de l'appareil, comptage à l'aveugle d'un tiroir, alertes du gérant
  route('appareil/caisse', 'reglages', (moi, b, jeton)=>M.declarerCaisse(moi, Object.assign({}, b, { appareilId:M.appareilDuJeton(jeton) })));
  route('appareil/liste', 'reglages', ()=>M.appareils());
  route('caisse/compter', 'rapport', (moi, b)=>M.compterTiroir(moi, b));
  route('alertes', null, (moi)=>M.alertesPour(moi));
  route('alertes/vu', null, (moi, b)=>M.alerteVue(moi, b));
  route('caisse/sortie', 'encaisser', (moi, b)=>M.sortieCaisse(moi, b));
  route('caisse/avance', 'encaisser', (moi, b)=>M.avanceCaisse(moi, b));   // lot 7 : avance rattachée à l'employé, accord d'un responsable
  route('rh/avances', 'personnel', (moi, b)=>M.avancesDe(moi, b));
  // lot 8 : un seul registre de l'argent (droits contrôlés dans le métier : tiroir, fonds, banque, CCP, poche du gérant, destinataire d'une remise)
  route('argent/moi', null, (moi)=>M.monArgent(moi));
  route('argent/remettre', null, (moi, b)=>M.remettreArgent(moi, b));
  route('argent/confirmer', null, (moi, b)=>M.confirmerRemise(moi, b));
  route('argent/sortie', null, (moi, b)=>M.sortieArgent(moi, b));
  route('argent/retrait', null, (moi, b)=>M.retraitGerant(moi, b));
  route('argent/apport', null, (moi, b)=>M.apportGerant(moi, b));
  route('argent/depart', null, (moi, b)=>M.soldeDepart(moi, b));
  route('argent/corriger', null, (moi, b)=>M.corrigerMouvement(moi, b));
  route('argent/confier', null, (moi, b)=>M.confierAvance(moi, b));
  route('argent/ticket', null, (moi, b)=>M.ticketAvance(moi, b));
  route('argent/monnaie', null, (moi, b)=>M.rendreMonnaie(moi, b));
  route('argent/fermer', null, (moi, b)=>M.fermerAvance(moi, b));
  route('argent/tresorerie', null, (moi, b)=>M.tresorerie(moi, b));
  route('argent/charges', null, (moi, b)=>M.chargesPour(moi, b));
  route('argent/reglages', null, (moi, b)=>M.reglerTresorerie(moi, b));
  route('argent/photo', null, (moi, b)=>M.photo(moi, b));
  route('service/etat', null, ()=>M.etatService());
  route('service/ouvrir', 'encaisser', (moi, b)=>M.ouvrirService(moi, b));
  route('service/materiel', null, async ()=>{
    const out = [];
    for(const i of M.cfg().imprimantes || []){ const r = await verifier(i); out.push({ quoi:'Imprimante ' + i.nom, ok:r.ok, err:r.err || '' }); }
    const s = M.cfg().sync || {};
    out.push({ quoi:'Internet / Firebase', ok:!s.actif || sync.etat.enLigne !== false, err:!s.actif ? 'Non activé' : sync.etat.err || '', info:true });
    const d = SYS.placeDisque(DONNEES);
    if(d) out.push({ quoi:'Place sur le disque', ok:d.libre > 500e6, err:d.libre > 500e6 ? '' : 'Moins de 500 Mo libres' });
    out.push({ quoi:'Écrans connectés', ok:true, err:'', valeur:flux.size });
    return out;
  });
  route('formation', null, (moi, b)=>M.formation(moi, b));
  route('tableau', null, (moi)=>M.tableau(moi));
  route('prevision', 'tableau', (moi, b)=>M.previsionPour(moi, b.jour));

  // lot 4 : temps d'attente annoncé, heure prévue avant validation, accord ou refus du client, nouveau délai
  route('delai/actuel', 'commande', ()=>M.tempsAttente());
  route('delai/commande', 'commande', (moi, b)=>M.delaiCommande(moi, b));
  route('delai/accepter', 'commande', (moi, b)=>M.accepterDelai(moi, b));
  route('delai/refuser', 'commande', (moi, b)=>M.refuserDelai(moi, b));
  route('delai/nouveau', 'commande', (moi, b)=>M.nouveauDelai(moi, b));
  route('cuisine/statut', 'cuisine', (moi, b)=>M.statutParts(moi, b));
  // lot 5 : sortie et coche au passe : droit « Passeur » ou remplaçant identifié par son PIN (contrôlé dans le métier)
  route('cuisine/sortie', null, (moi, b)=>M.sortie(moi, b));
  route('passe/cocher', null, (moi, b)=>M.cocher(moi, b));
  route('cuisine/alertes', null, (moi)=>M.alertesCuisinePour(moi));
  route('cuisine/vu', 'cuisine', (moi, b)=>M.alerteCuisineVue(moi, b));
  route('prets-de-suite', null, (moi)=>M.pretsDeSuitePour(moi));
  route('prets-de-suite/vendre', 'commande', (moi, b)=>M.vendrePretDeSuite(moi, b));
  route('prets-de-suite/repas', 'commande', (moi, b)=>M.repasPretDeSuite(moi, b));
  route('cuisine/presence', 'cuisine', (moi, b)=>M.presenceCuisine(moi, b));
  route('cuisine/reaffecter', 'cuisine', (moi, b)=>M.reaffecter(moi, b));
  route('cuisine/refaire', 'cuisine', (moi, b)=>M.refaire(moi, b));
  route('cuisine/pause', 'cuisine', (moi, b)=>M.pausePoste(moi, b));
  route('cuisine/appel', null, (moi, b)=>M.appelServeur(moi, b));
  route('carte/epuise', null, (moi, b)=>{ M.epuise(moi, b.id, b.val); return { ok:true }; });
  route('carte/stock', null, (moi, b)=>{ M.stockArt(moi, b.id, b.stock); return { ok:true }; });

  route('clients/chercher', null, (moi, b)=>M.chercherClients(b.q, moi));
  route('clients/get', null, (moi, b)=>M.clientVue(moi, store.get('clients', String(b.tel || '').replace(/[\s.\-]/g, ''))));
  route('clients/enregistrer', 'commande', (moi, b)=>M.enregistrerClient(moi, b));
  // lot 2 : la liste des ardoises est réservée au gérant
  route('clients/credit', 'encaisser', (moi)=>{ M.exigerGerant(moi, 'liste des ardoises'); return store.liste('clients').filter(c=>c.credit && (c.credit.plafond || c.credit.solde)); });
  route('clients/entreprises', 'encaisser', (moi)=>store.liste('clients').filter(c=>c.entreprise).map(c=>M.clientVue(moi, c)));
  route('clients/rembourser', 'encaisser', (moi, b)=>M.rembourserCredit(moi, b));
  route('clients/factures', 'encaisser', (moi, b)=>M.factures(b));
  route('clients/facture', 'encaisser', (moi, b)=>store.get('factures', String(b.num || '')));
  route('crm/listes', null, (moi, b)=>M.crmListes(moi, b));
  route('crm/reglages', null, (moi, b)=>M.crmEnregistrerReglages(moi, b));
  route('crm/envoye', null, (moi, b)=>M.crmEnvoye(moi, b));
  route('crm/stop', null, (moi, b)=>M.crmStop(moi, b));
  route('livreurs/liste', null, ()=>M.livreurs());
  route('livreurs/enregistrer', 'livraison', (moi, b)=>M.enregistrerLivreur(moi, b));
  route('livreurs/lien', 'livraison', (moi, b)=>M.lienLivreur(moi, b.id));
  route('resas/liste', null, (moi, b)=>M.resas(b));
  route('resas/enregistrer', 'reservations', (moi, b)=>M.enregistrerResa(moi, b));
  route('resas/statut', 'reservations', (moi, b)=>M.statutResa(moi, b));
  route('attente/liste', null, ()=>M.attente());
  route('attente/ajouter', 'reservations', (moi, b)=>M.ajouterAttente(moi, b));
  route('attente/sortir', 'reservations', (moi, b)=>M.sortirAttente(moi, b));
  route('promos/liste', 'carte', ()=>M.promos());
  route('promos/enregistrer', 'carte', (moi, b)=>M.enregistrerPromo(moi, b));
  route('bons/liste', 'encaisser', ()=>M.bons());
  route('bons/vendre', 'encaisser', (moi, b)=>M.vendreBon(moi, b));
  route('bons/verifier', null, (moi, b)=>M.verifierBon(b.code));
  route('enligne/arret', 'encaisser', (moi, b)=>M.arretEnLigne(moi, b));
  route('tablette/activer', 'commande', (moi, b)=>M.activerTablette(moi, b));
  route('ecran/maj', null, (moi, b)=>{   // l'écran du caissier dit quelle commande montrer au client
    const poste = String(b.poste || 'caisse').slice(0, 20);
    ecrans[poste] = { cmd:b.cmd || null, merci:b.merci || null };
    diffuserPublic('ecran', etatEcran(poste), c=>c.canal === 'ecran' && c.poste === poste);
    return { ok:true };
  });

  // lot 2 : rapport filtré selon ce que l'employé voit ; un jour passé demande « Jours passés »
  const rapportLu = (moi, jour)=>{ if(jour && jour !== M.jourCourant()) M.exigerLecture(moi, 'joursPasses'); return M.rapportPour(moi, jour); };
  route('rapport', 'rapport', (moi, b)=>rapportLu(moi, b.jour));
  route('rapport/imprimer', 'rapport', (moi, b)=>{ imprimer('z', { R:rapportLu(moi, b.jour) }); return { ok:true }; });
  route('rapport/cloturer', 'rapport', async (moi, b)=>{
    const R = M.cloturer(moi, b);
    if(M.cfg().dossierSauvegarde){ try{ R.copie = SYS.sauvegarderDans(store, M.cfg().dossierSauvegarde); }catch(e){ R.copieErr = e.message; } }
    if(M.cfg().usbAuto){ try{ const l = await SYS.lecteursAmovibles(); if(l[0]) R.usb = await SYS.sauvegarderSur(store, l[0].lettre); }catch(e){ R.usbErr = e.message; } }
    return R;
  });
  route('historique', 'rapport', (moi, b)=>({ jours:M.joursPour(moi), cmds:b.jour ? M.historiquePour(moi, b.jour) : [] }));
  route('actions', 'journal', (moi, b)=>M.actions(moi, b));

  route('gestion/cfg', null, (moi, b)=>{ M.exigerPourCfg(moi, b); if(b.usbAuto != null) M.majCfg(c=>{ c.usbAuto = !!b.usbAuto; }, moi); const x = Object.assign({}, b); delete x.usbAuto; return M.enregistrerCfg(moi, x); });
  route('gestion/message', 'reglages', (moi, b)=>M.messageDuJour(moi, b));
  route('gestion/cat', 'carte', (moi, b)=>b.supprimer ? (M.supprimerCat(moi, b.id), { ok:true }) : M.enregistrerCat(moi, b));
  route('gestion/art', 'carte', (moi, b)=>b.supprimer ? (M.supprimerArt(moi, b.id), { ok:true }) : M.enregistrerArt(moi, b));
  route('gestion/photo', 'carte', (moi, b)=>M.photoArt(moi, b));
  route('gestion/salle', 'reglages', (moi, b)=>M.enregistrerSalle(moi, b));
  route('gestion/qr', 'reglages', (moi, b)=>b.refaire ? M.refaireQR(moi, b) : M.qrTables(moi));
  route('gestion/staff', 'personnel', (moi, b)=>M.enregistrerStaff(moi, b));
  route('rh/liste', 'personnel', (moi)=>M.staffRH(moi));
  route('rh/checklist', null, (moi, b)=>M.validerChecklist(moi, b));
  route('gestion/staff-liste', 'personnel', ()=>store.liste('staff').map(s=>({ id:s.id, nom:s.nom, role:s.role, actif:s.actif !== false, droits:s.droits || {}, lecture:s.lecture || {}, remiseMax:s.remiseMax,
    langue:s.langue || 'fr', poste:s.poste || '', tel:s.tel || '', formation:!!s.formation, gest:s.gest || {}, pinProvisoire:!!s.pinProvisoire, vuLe:s.vuLe || null })));
  route('gestion/test-imprimante', 'reglages', (moi, b)=>{
    const i = (M.cfg().imprimantes || []).find(x=>x.id === b.id); if(!i) throw new ErreurMetier('Imprimante inconnue (enregistrez d\'abord)');
    imp.ajouter(i.id, B.test(i), 'Test');
    if(i.arabe && opts.rasteriser) imp.ajouter(i.id, enImage(i, { html:'<div class="inv">تجربة الطباعة</div><div class="xx">طاولة 5</div><div class="c">Allo Sushi — ' + new Date().toLocaleString('fr-FR') + '</div>', rtl:true }), 'Test arabe');
    return { ok:true };
  });
  route('gestion/verifier-imprimante', 'reglages', (moi, b)=>verifier((M.cfg().imprimantes || []).find(x=>x.id === b.id) || b));
  route('gestion/imprimantes-windows', 'reglages', ()=>listerImprimantesWindows());
  route('gestion/annuler-impression', 'reglages', (moi, b)=>{ imp.annuler(b.id); return { ok:true }; });
  route('gestion/sync-maintenant', 'reglages', ()=>{ sync.tour(); return { ok:true }; });
  route('gestion/sauvegarde', 'sauvegardes', (moi)=>{ const d = JSON.parse(JSON.stringify(store.data)); retirerMotdepasse(d); M.action(moi, 'Sauvegarde téléchargée'); return d; });
  route('gestion/usb', 'sauvegardes', async ()=>{ const l = await SYS.lecteursAmovibles(); for(const d of l) d.sauvegardes = await SYS.sauvegardesSur(d.lettre); return l; });
  route('gestion/usb-copier', 'sauvegardes', async (moi, b)=>{ const r = await SYS.sauvegarderSur(store, b.lettre); M.action(moi, 'Sauvegarde sur clé USB ' + b.lettre); return r; });
  route('gestion/restaurer', 'sauvegardes', async (moi, b)=>{
    if(moi.role !== 'admin') throw new ErreurMetier('Seul le gérant peut restaurer', 403);
    M.verifierPin(moi.id, b.pin);
    const f = path.join(String(b.dossier || ''), 'etat.json');
    if(!/AlloSushi-sauvegardes/.test(f)) throw new ErreurMetier('Dossier de sauvegarde inconnu');
    const data = JSON.parse(fs.readFileSync(f, 'utf8'));
    store.remplacer(data);
    const ph = path.join(String(b.dossier), 'photos'); if(fs.existsSync(ph)) SYS.copierDossier(ph, path.join(DONNEES, 'photos'));
    M.initialiser();
    M.action(moi, 'Données restaurées depuis ' + b.dossier);
    diffuser('recharger', {});
    return { ok:true };
  });

  /* Côté client (tablette à table, QR) : sans compte employé */
  route('client/menu', false, ()=>M.menuClient());
  route('client/commander', false, (_, b)=>M.commandeClient(b));
  route('client/suivi', false, (_, b)=>M.suiviClient(b));
  route('client/appel', false, (_, b)=>M.appelClient(b));
  route('client/avis', false, (_, b)=>M.avisClient(b));
  route('client/sortir', false, (_, b)=>M.sortirTablette(b));
  route('tv', false, ()=>etatTV());
  route('ecran', false, (_, b)=>etatEcran(String(b.poste || 'caisse')));

  function envoyerJson(res, code, obj){
    res.writeHead(code, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
    res.end(JSON.stringify(obj));
  }
  function lireCorps(req){
    return new Promise((ok, ko)=>{
      let t = ''; req.setEncoding('utf8');
      req.on('data', d=>{ t += d; if(t.length > 4e6){ ko(new ErreurMetier('Requête trop grosse')); req.destroy(); } });
      req.on('end', ()=>{ try{ ok(t ? JSON.parse(t) : {}); }catch(e){ ko(new ErreurMetier('Requête illisible')); } });
      req.on('error', ko);
    });
  }
  function fichier(res, f, cache){
    fs.readFile(f, (e, data)=>{
      if(e){ res.writeHead(404); return res.end('Introuvable'); }
      res.writeHead(200, { 'Content-Type':TYPES_MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control':cache || 'no-cache' });
      res.end(data);
    });
  }
  function statique(req, res, p){
    if(p.startsWith('/photos/')){
      const f = path.join(DONNEES, 'photos', path.basename(decodeURIComponent(p)));
      return fichier(res, f, 'max-age=86400');
    }
    if(/^\/t\/[\w]+$/.test(p)) return fichier(res, path.join(PUBLIC, 'client.html'));   // QR de la table
    if(p === '/tv') return fichier(res, path.join(PUBLIC, 'tv.html'));
    if(p === '/ecran') return fichier(res, path.join(PUBLIC, 'ecran.html'));
    let f = path.normalize(path.join(PUBLIC, decodeURIComponent(p)));
    if(!f.startsWith(PUBLIC)){ res.writeHead(403); return res.end(); }
    if(p === '/' || !path.extname(f)) f = path.join(PUBLIC, 'index.html');
    fichier(res, f);
  }

  const serveur = http.createServer(async (req, res)=>{
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;
    res.setHeader('Access-Control-Allow-Origin', '*');   // l'appli Android cherche la caisse depuis sa propre page
    if(req.method === 'OPTIONS'){ res.setHeader('Access-Control-Allow-Headers', 'content-type, x-jeton'); res.writeHead(204); return res.end(); }
    if(p === '/api/flux'){
      const moi = M.parJeton(u.searchParams.get('jeton'));
      if(!moi){ res.writeHead(401); return res.end(); }
      res.writeHead(200, { 'Content-Type':'text/event-stream', 'Cache-Control':'no-store', Connection:'keep-alive', 'X-Accel-Buffering':'no' });
      res.write('retry: 2000\n\n');
      const c = { res, moi:moi.id };
      flux.add(c);
      const ka = setInterval(()=>{ try{ res.write(': ka\n\n'); }catch(e){} }, 15000);
      req.on('close', ()=>{ clearInterval(ka); flux.delete(c); });
      return;
    }
    if(p === '/api/flux-public'){
      res.writeHead(200, { 'Content-Type':'text/event-stream', 'Cache-Control':'no-store', Connection:'keep-alive', 'X-Accel-Buffering':'no' });
      res.write('retry: 2000\n\n');
      const c = { res, canal:u.searchParams.get('canal') || 'tv', poste:u.searchParams.get('poste') || 'caisse' };
      fluxPublic.add(c);
      res.write('event: ' + (c.canal === 'ecran' ? 'ecran' : 'tv') + '\ndata: ' + JSON.stringify(c.canal === 'ecran' ? etatEcran(c.poste) : etatTV()) + '\n\n');
      const ka = setInterval(()=>{ try{ res.write(': ka\n\n'); }catch(e){} }, 15000);
      req.on('close', ()=>{ clearInterval(ka); fluxPublic.delete(c); });
      return;
    }
    if(p.startsWith('/api/')){
      const r = R[p.slice(5)];
      if(!r) return envoyerJson(res, 404, { erreur:'Action inconnue' });
      try{
        const corps = req.method === 'POST' ? await lireCorps(req) : Object.fromEntries(u.searchParams);
        const jeton = req.headers['x-jeton'] || '';
        let moi = null;
        if(r.droit !== false){
          moi = M.parJeton(jeton);
          if(!moi) return envoyerJson(res, 401, { erreur:'Session expirée : reconnectez-vous' });
          moi = Object.assign({}, moi, { caisse:M.caisseDuJeton(jeton) });   // lot 3 : la caisse de l'appareil d'où vient la demande
          if(r.droit) M.exiger(moi, r.droit);
        }
        const out = await r.fn(moi, corps, jeton);
        return envoyerJson(res, 200, out === undefined ? { ok:true } : out);
      }catch(e){
        if(e instanceof ErreurMetier) return envoyerJson(res, e.code, { erreur:e.message });
        console.error(p, e);
        return envoyerJson(res, 500, { erreur:'Erreur interne : ' + (e.message || e) });
      }
    }
    statique(req, res, p);
  });

  const etatCopie = { dernier:null, erreur:'' };
  route('gestion/copie-maintenant', 'sauvegardes', (moi)=>{ const r = SYS.sauvegarderDans(store, M.cfg().dossierSauvegarde); etatCopie.dernier = r; etatCopie.erreur = ''; M.action(moi, 'Copie de sauvegarde dans ' + M.cfg().dossierSauvegarde); return r; });
  route('gestion/copie-etat', 'sauvegardes', ()=>etatCopie);
  const minuteurs = [
    setInterval(()=>diffuser('etat', etatSysteme()), 30000),
    setInterval(()=>{ try{ M.tic(); }catch(e){ console.error('tic', e.message); } }, 30000),
    // copie automatique toutes les heures sur la partition de sauvegarde
    setInterval(()=>{ const d = M.cfg().dossierSauvegarde; if(!d) return; try{ etatCopie.dernier = SYS.sauvegarderDans(store, d); etatCopie.erreur = ''; }catch(e){ etatCopie.erreur = e.message; } }, 3600000),
    // résumé en direct pour le téléphone du gérant (31) : toutes les 5 minutes s'il a changé
    setInterval(()=>{
      try{
        const R = M.rapport();
        const v = { jour:R.jour, ca:R.ca, nb:R.nbCmd, ticketMoyen:R.ticketMoyen, ouvertes:R.ouvertes.length, remises:R.totRemises, annulations:R.totAnnul, offerts:R.totOfferts, objectif:R.objectif };
        const k = JSON.stringify(v);
        if(k !== minuteurs.dernierDirect){ minuteurs.dernierDirect = k; sync.ajouter('pos_meta', 'direct', Object.assign(v, { maj:new Date().toISOString() })); }
      }catch(e){}
    }, 300000)
  ];

  const pret = new Promise((ok, ko)=>{
    serveur.once('error', ko);
    serveur.listen(PORT, '0.0.0.0', ()=>{ serveur.off('error', ko); ok(); });
  });
  function arreter(){ minuteurs.forEach(clearInterval); try{ serveur.close(); }catch(e){} try{ store.fermer(); }catch(e){} }
  return { serveur, M, store, pret, arreter, port:PORT, donnees:DONNEES, adresses:adressesIP, version:VERSION, etat:etatSysteme };
}

module.exports = { demarrer, VERSION, adressesIP };

if(require.main === module){
  const app = demarrer();
  app.pret.then(()=>{
    console.log('');
    console.log('  ALLO SUSHI - Caisse ' + VERSION);
    console.log('  Données : ' + app.donnees);
    console.log('  Sur ce PC      : http://localhost:' + app.port);
    for(const a of adressesIP()) console.log('  Tablettes/tél. : http://' + a + ':' + app.port);
    console.log('  Laissez cette fenêtre ouverte pendant le service.');
    console.log('');
  }).catch(e=>{
    if(e.code === 'EADDRINUSE'){ console.error('Le port ' + app.port + ' est déjà utilisé : la caisse tourne déjà.'); process.exit(2); }
    console.error(e); process.exit(1);
  });
  const fin = ()=>{ app.arreter(); process.exit(0); };
  process.on('SIGINT', fin);
  process.on('SIGTERM', fin);
}
