'use strict';
/* Allo Sushi — Caisse maison : serveur local (PC Windows du restaurant).
   Lancer : node serveur/index.js   (ou demarrer-caisse.bat)
   Les tablettes et téléphones du resto ouvrent http://<adresse du PC>:8080 sur le même Wi-Fi.
   Fonctionne sans internet ; l'envoi vers Firebase se fait tout seul quand internet revient. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { Stockage } = require('./stockage');
const { Metier, ErreurMetier, DROITS, ROLES, MODES, TYPES, NATURES } = require('./metier');
const { FileImpression } = require('./impression');
const B = require('./bons');
const { Synchro } = require('./synchro');

const VERSION = '2026.12.15-1';
const PORT = Number(process.env.CAISSE_PORT || 8080);
const DONNEES = process.env.CAISSE_DONNEES || path.join(__dirname, '..', 'donnees');
const PUBLIC = path.join(__dirname, '..', 'public');

const store = new Stockage(DONNEES);
const clientsFlux = new Set();   // connexions « en direct » (Server-Sent Events)

function diffuser(type, data){
  const msg = 'event: ' + type + '\ndata: ' + JSON.stringify(data) + '\n\n';
  for(const c of clientsFlux){ try{ c.res.write(msg); }catch(e){} }
}

let M;
const imp = new FileImpression({
  getImprimante:(id)=>(M.cfg().imprimantes || []).find(i=>i.id === id) || null,
  onChange:()=>diffuser('etat', etatSysteme())
});
const sync = new Synchro(store, ()=>store.get('cfg', 'general'), ()=>diffuser('etat', etatSysteme()));

/* Quelle imprimante pour quel rôle (caisse, sushi, wok, bar, passe) */
function impsPour(role){ return (M.cfg().imprimantes || []).filter(i=>(i.roles || []).includes(role)); }
function impCaisse(){ return impsPour('caisse')[0] || (M.cfg().imprimantes || [])[0] || null; }

function imprimer(quoi, d){
  const cfg = M.cfg();
  try{
    if(quoi === 'cuisine' || quoi === 'annulation' || quoi === 'annulationCmd'){
      const lignes = quoi === 'cuisine' ? d.lignes : quoi === 'annulation' ? [d.ligne] : d.cmd.lignes.filter(l=>l.statut === 'annule');
      const postes = new Set(); lignes.forEach(l=>l.parts.forEach(p=>p.poste && postes.add(p.poste)));
      for(const poste of postes){
        if(!(cfg.bonsPapier || {})[poste]) continue;
        let cibles = impsPour(poste); if(!cibles.length){ const c = impCaisse(); cibles = c ? [c] : []; }
        for(const i of cibles){
          const buf = quoi === 'cuisine' ? B.bonCuisine(cfg, i, d.cmd, lignes, d.envoi, poste) : B.bonAnnulation(cfg, i, d.cmd, lignes, poste);
          if(buf) imp.ajouter(i.id, buf, (quoi === 'cuisine' ? 'Bon ' : 'Annulation ') + poste + ' n°' + d.cmd.num);
        }
      }
      return;
    }
    const i = impCaisse(); if(!i) return;
    if(quoi === 'ticket') imp.ajouter(i.id, B.ticket(cfg, i, d.cmd, M, true), 'Ticket n°' + d.cmd.num);
    else if(quoi === 'addition') imp.ajouter(i.id, B.ticket(cfg, i, d.cmd, M, false), 'Addition n°' + d.cmd.num);
    else if(quoi === 'parts'){ for(let k = 1; k <= d.n; k++) imp.ajouter(i.id, B.bonPart(cfg, i, d.cmd, k, d.n, d.montants[k - 1]), 'Part ' + k + '/' + d.n); }
    else if(quoi === 'z') imp.ajouter(i.id, B.rapportZ(cfg, i, d.R), 'Rapport Z ' + d.R.jour);
    else if(quoi === 'tiroir'){ const { Bon } = require('./impression'); imp.ajouter(i.id, new Bon(i.largeur).tiroir().buffer(), 'Tiroir'); }
  }catch(e){ console.error('Impression', quoi, e); }
}

M = new Metier(store, { diffuser, imprimer, versSync:(c, id, v)=>sync.ajouter(c, id, v) });

function adressesIP(){
  const res = [];
  for(const l of Object.values(os.networkInterfaces())) for(const a of l || []) if(a.family === 'IPv4' && !a.internal) res.push(a.address);
  return res;
}
function etatSysteme(){
  return { version:VERSION, impression:{ file:imp.enAttente(), etat:imp.etat }, sync:Object.assign({}, sync.etat), jour:M.jourCourant(), adresses:adressesIP(), port:PORT, appareils:clientsFlux.size };
}

/* ---------------- HTTP ---------------- */
const TYPES_MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json',
  '.png':'image/png', '.svg':'image/svg+xml', '.ico':'image/x-icon', '.webmanifest':'application/manifest+json', '.woff2':'font/woff2' };

function envoyerJson(res, code, obj){
  const b = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
  res.end(b);
}
function lireCorps(req){
  return new Promise((ok, ko)=>{
    let t = ''; req.setEncoding('utf8');
    req.on('data', d=>{ t += d; if(t.length > 2e6){ ko(new ErreurMetier('Requête trop grosse')); req.destroy(); } });
    req.on('end', ()=>{ try{ ok(t ? JSON.parse(t) : {}); }catch(e){ ko(new ErreurMetier('Requête illisible')); } });
    req.on('error', ko);
  });
}
function fichierStatique(req, res, p){
  let f = path.normalize(path.join(PUBLIC, decodeURIComponent(p)));
  if(!f.startsWith(PUBLIC)){ res.writeHead(403); return res.end(); }
  if(p === '/' || !path.extname(f)) f = path.join(PUBLIC, 'index.html');
  fs.readFile(f, (e, data)=>{
    if(e){ res.writeHead(404); return res.end('Introuvable'); }
    res.writeHead(200, { 'Content-Type':TYPES_MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control':path.basename(f) === 'sw.js' || f.endsWith('.html') ? 'no-cache' : 'no-cache' });
    res.end(data);
  });
}

/* Routes : [nom, droit nécessaire (null = connecté, false = public), fonction(moi, corps)] */
const R = {};
const route = (nom, droit, fn)=>{ R[nom] = { droit, fn }; };

route('ping', false, ()=>({ ok:true, version:VERSION }));
route('accueil', false, ()=>({ staff:M.staffPublic(), aucunAdmin:M.aucunAdmin(), resto:(M.cfg().resto || {}).nom, version:VERSION }));
route('premier-admin', false, (_, b)=>{ M.premierAdmin(b.nom, b.pin); return M.connexion(M.staffPublic().find(s=>s.nom === String(b.nom).trim()).id, b.pin, b.appareil); });
route('connexion', false, (_, b)=>M.connexion(b.staff, b.pin, b.appareil));
route('deconnexion', null, (moi, b, jeton)=>{ M.deconnexion(jeton); return { ok:true }; });
route('init', null, (moi)=>({ moi:M.moiPublic(moi), cfg:M.cfgPublic(), carte:M.carte(), cmds:M.cmdsActives(), staff:M.staffPublic(), etat:etatSysteme(),
  ref:{ DROITS, ROLES:Object.fromEntries(Object.entries(ROLES).map(([k, v])=>[k, v.nom])), MODES, TYPES, NATURES } }));

route('cmd/creer', 'commande', (moi, b)=>M.creerCmd(moi, b));
route('cmd/maj', 'commande', (moi, b)=>M.majCmd(moi, b));
route('cmd/ajouter', 'commande', (moi, b)=>M.ajouterLignes(moi, b.id, b.items));
route('cmd/ligne', 'commande', (moi, b)=>M.majLigne(moi, b.id, b.lid, b));
route('cmd/envoyer', 'commande', (moi, b)=>M.envoyer(moi, b.id));
route('cmd/annuler-ligne', null, (moi, b)=>M.annulerLigne(moi, b));
route('cmd/offrir', null, (moi, b)=>M.offrirLigne(moi, b));
route('cmd/remise', null, (moi, b)=>M.remise(moi, b));
route('cmd/payer', 'encaisser', (moi, b)=>M.payer(moi, b));
route('cmd/annuler-paiement', null, (moi, b)=>M.annulerPaiement(moi, b));
route('cmd/annuler', null, (moi, b)=>M.annulerCmd(moi, b));
route('cmd/fusionner', 'commande', (moi, b)=>M.fusionner(moi, b));
route('cmd/imprimer', null, (moi, b)=>{
  const c = M.cmd(b.id);
  if(b.quoi === 'addition') imprimer('addition', { cmd:c });
  else if(b.quoi === 'ticket') imprimer('ticket', { cmd:c });
  else if(b.quoi === 'cuisine'){ M.exiger(moi, 'commande'); imprimer('cuisine', { cmd:c, lignes:c.lignes.filter(l=>l.statut === 'envoye'), envoi:c.envois }); }
  else if(b.quoi === 'parts'){
    const n = Math.max(2, Math.min(20, Number(b.n) || 2));
    const reste = M.total(c) - c.paiements.reduce((s, p)=>s + p.montant, 0);
    const base = Math.floor(reste / n), montants = Array.from({ length:n }, (_, i)=>base + (i < reste - base * n ? 1 : 0));
    imprimer('parts', { cmd:c, n, montants });
  }
  return { ok:true };
});
route('cmd/get', null, (moi, b)=>M.cmd(b.id));
route('tiroir', 'tiroir', ()=>{ imprimer('tiroir', {}); return { ok:true }; });
route('cuisine/statut', 'cuisine', (moi, b)=>M.statutParts(moi, b));
route('cuisine/sortie', 'cuisine', (moi, b)=>M.sortie(moi, b));
route('carte/epuise', null, (moi, b)=>{ M.epuise(moi, b.id, b.val); return { ok:true }; });

route('clients/chercher', null, (moi, b)=>M.chercherClients(b.q));
route('clients/get', null, (moi, b)=>store.get('clients', String(b.tel || '')));
route('clients/enregistrer', 'commande', (moi, b)=>M.enregistrerClient(moi, b));
route('clients/credit', 'encaisser', ()=>store.liste('clients').filter(c=>c.credit && (c.credit.plafond || c.credit.solde)));
route('clients/rembourser', 'encaisser', (moi, b)=>M.rembourserCredit(moi, b));

route('rapport', 'rapport', (moi, b)=>M.rapport(b.jour));
route('rapport/imprimer', 'rapport', (moi, b)=>{ imprimer('z', { R:M.rapport(b.jour) }); return { ok:true }; });
route('rapport/cloturer', 'rapport', (moi, b)=>M.cloturer(moi, b.jour, b.forcer));
route('historique', 'rapport', (moi, b)=>({ jours:M.joursConnus(), cmds:b.jour ? M.historique(b.jour) : [] }));

route('gestion/cfg', 'gestion', (moi, b)=>M.enregistrerCfg(moi, b));
route('gestion/cat', 'gestion', (moi, b)=>b.supprimer ? (M.supprimerCat(moi, b.id), { ok:true }) : M.enregistrerCat(moi, b));
route('gestion/art', 'gestion', (moi, b)=>b.supprimer ? (M.supprimerArt(moi, b.id), { ok:true }) : M.enregistrerArt(moi, b));
route('gestion/staff', 'gestion', (moi, b)=>M.enregistrerStaff(moi, b));
route('gestion/staff-liste', 'gestion', ()=>store.liste('staff').map(s=>({ id:s.id, nom:s.nom, role:s.role, actif:s.actif !== false, droits:s.droits || {}, remiseMax:s.remiseMax })));
route('gestion/test-imprimante', 'gestion', (moi, b)=>{
  const i = (M.cfg().imprimantes || []).find(x=>x.id === b.id); if(!i) throw new ErreurMetier('Imprimante inconnue (enregistrez d\'abord)');
  imp.ajouter(i.id, B.test(i), 'Test'); return { ok:true };
});
route('gestion/imprimantes-windows', 'gestion', ()=>require('./impression').listerImprimantesWindows());
route('gestion/annuler-impression', 'gestion', (moi, b)=>{ imp.annuler(b.id); return { ok:true }; });
route('gestion/sync-maintenant', 'gestion', ()=>{ sync.tour(); return { ok:true }; });
route('gestion/sauvegarde', 'gestion', ()=>store.data);
route('etat', null, ()=>etatSysteme());

const serveur = http.createServer(async (req, res)=>{
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  if(p === '/api/flux'){
    const moi = M.parJeton(u.searchParams.get('jeton'));
    if(!moi){ res.writeHead(401); return res.end(); }
    res.writeHead(200, { 'Content-Type':'text/event-stream', 'Cache-Control':'no-store', Connection:'keep-alive', 'X-Accel-Buffering':'no' });
    res.write('retry: 2000\n\n');
    const c = { res, moi:moi.id };
    clientsFlux.add(c);
    const ka = setInterval(()=>{ try{ res.write(': ka\n\n'); }catch(e){} }, 15000);
    req.on('close', ()=>{ clearInterval(ka); clientsFlux.delete(c); });
    return;
  }
  if(p.startsWith('/api/')){
    const nom = p.slice(5);
    const r = R[nom];
    if(!r) return envoyerJson(res, 404, { erreur:'Action inconnue' });
    try{
      const corps = req.method === 'POST' ? await lireCorps(req) : {};
      const jeton = req.headers['x-jeton'] || '';
      let moi = null;
      if(r.droit !== false){
        moi = M.parJeton(jeton);
        if(!moi) return envoyerJson(res, 401, { erreur:'Session expirée : reconnectez-vous' });
        if(r.droit) M.exiger(moi, r.droit);
      }
      const out = await r.fn(moi, corps, jeton);
      return envoyerJson(res, 200, out === undefined ? { ok:true } : out);
    }catch(e){
      if(e instanceof ErreurMetier) return envoyerJson(res, e.code, { erreur:e.message });
      console.error(nom, e);
      return envoyerJson(res, 500, { erreur:'Erreur interne : ' + (e.message || e) });
    }
  }
  fichierStatique(req, res, p);
});

serveur.listen(PORT, '0.0.0.0', ()=>{
  console.log('');
  console.log('  ALLO SUSHI - Caisse maison ' + VERSION);
  console.log('  Données : ' + DONNEES);
  console.log('  Sur ce PC      : http://localhost:' + PORT);
  for(const a of adressesIP()) console.log('  Tablettes/tél. : http://' + a + ':' + PORT);
  console.log('  Laissez cette fenêtre ouverte pendant le service.');
  console.log('');
});
serveur.on('error', e=>{
  if(e.code === 'EADDRINUSE'){ console.error('Le port ' + PORT + ' est déjà utilisé : la caisse tourne déjà.'); process.exit(2); }   // 2 = ne pas relancer en boucle
  console.error(e);
  process.exit(1);
});

function arret(){ try{ store.fermer(); }catch(e){} process.exit(0); }
process.on('SIGINT', arret);
process.on('SIGTERM', arret);
setInterval(()=>diffuser('etat', etatSysteme()), 30000);

module.exports = { serveur, M, store };
