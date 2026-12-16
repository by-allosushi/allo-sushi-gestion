'use strict';
/* Allo Sushi Gestion (ex « Allo Sushi Caisse ») — programme Windows : caisse + gestion (stock, RH, finances).
   Deux façons d'installer, au choix au premier lancement :
   - « Caisse principale » : ce PC garde toutes les données et fait tourner la caisse (tablettes, téléphones, imprimantes s'y connectent).
     Le serveur tourne dans ce programme ; fermer la fenêtre le laisse tourner près de l'horloge.
   - « Poste secondaire » : un autre PC du resto (bar, bureau…) qui ouvre la caisse principale trouvée sur le réseau. */
const { app, BrowserWindow, Tray, Menu, dialog, ipcMain, shell, nativeImage, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const https = require('https');

const NOM = 'Allo Sushi Gestion';
// le dossier des réglages garde son ancien nom : mode principal/secondaire et connexions de gestion conservés après la mise à jour
app.setPath('userData', path.join(app.getPath('appData'), 'Allo Sushi Caisse'));
const DEV = !app.isPackaged;
const DOSSIER_CAISSE = DEV ? path.join(__dirname, '..') : path.join(process.resourcesPath, 'caisse');
const ICONE = path.join(__dirname, 'icone.png');
const ICONE_TRAY = path.join(__dirname, 'icone-tray.png');
const FICHIER_CFG = path.join(app.getPath('userData'), 'reglages.json');
const DONNEES = process.env.CAISSE_DONNEES || (process.platform === 'win32' ? 'C:\\AlloSushi\\caisse\\donnees' : path.join(app.getPath('userData'), 'donnees'));

let cfg = lireCfg();
let fenetre = null, tray = null, caisse = null, quitter = false;

function lireCfg(){ try{ return JSON.parse(fs.readFileSync(FICHIER_CFG, 'utf8')); }catch(e){ return { port:8080 }; } }
function ecrireCfg(){ fs.mkdirSync(path.dirname(FICHIER_CFG), { recursive:true }); fs.writeFileSync(FICHIER_CFG, JSON.stringify(cfg, null, 2)); }
const urlCaisse = ()=>cfg.mode === 'principal' ? 'http://localhost:' + (cfg.port || 8080) + '/' : 'http://' + cfg.adresse + ':' + (cfg.port || 8080) + '/';

/* ---------- une seule fois ---------- */
if(!app.requestSingleInstanceLock()){ app.quit(); }
else app.on('second-instance', ()=>montrer());

/* ---------- ping d'une caisse ---------- */
function ping(hote, port, delai){
  return new Promise((ok)=>{
    const req = http.get({ host:hote, port, path:'/api/ping', timeout:delai || 800 }, (res)=>{
      let d = ''; res.on('data', (c)=>{ d += c; if(d.length > 2000) req.destroy(); });
      res.on('end', ()=>{ try{ const j = JSON.parse(d); ok(j && j.app === 'allo-sushi-caisse' ? Object.assign({ ip:hote }, j) : null); }catch(e){ ok(null); } });
    });
    req.on('timeout', ()=>{ req.destroy(); ok(null); });
    req.on('error', ()=>ok(null));
  });
}
/* Chercher la caisse principale sur le réseau local (toutes les adresses du même réseau que ce PC) */
async function chercher(port){
  const ips = [];
  for(const l of Object.values(os.networkInterfaces())) for(const a of l || []) if(a.family === 'IPv4' && !a.internal) ips.push(a.address);
  const bases = [...new Set(ips.map(ip=>ip.split('.').slice(0, 3).join('.')))];
  const cibles = []; for(const b of bases) for(let i = 1; i < 255; i++) cibles.push(b + '.' + i);
  const trouves = []; let k = 0;
  await Promise.all(Array.from({ length:64 }, async ()=>{ while(k < cibles.length){ const ip = cibles[k++]; const r = await ping(ip, port || 8080, 700); if(r) trouves.push(r); } }));
  return trouves.sort((a, b)=>a.ip.localeCompare(b.ip, undefined, { numeric:true }));
}

/* ---------- impression des bons en arabe : la page est dessinée puis transformée en image noir et blanc ---------- */
let fileImage = Promise.resolve();
function rasteriser(html, largeur){
  const t = fileImage.then(()=>dessiner(html, largeur));
  fileImage = t.catch(()=>{});
  return t;
}
async function dessiner(html, largeur){
  const w = new BrowserWindow({ show:false, width:largeur, height:40, useContentSize:true, webPreferences:{ offscreen:true, javascript:true } });
  try{
    w.webContents.setZoomFactor(1);
    await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    await w.webContents.executeJavaScript('document.fonts ? document.fonts.ready.then(()=>1) : 1');
    const h = Math.min(6000, Math.ceil(await w.webContents.executeJavaScript('(()=>{ const b = document.body; const r = b.getBoundingClientRect(); return r.bottom + parseFloat(getComputedStyle(b).marginBottom || 0) + 4; })()')));
    w.setContentSize(largeur, h);
    await new Promise((r)=>setTimeout(r, 150));
    const img = await w.webContents.capturePage({ x:0, y:0, width:largeur, height:h });
    const sz = img.getSize();
    const px = img.toBitmap();          // BGRA
    const W = sz.width, H = sz.height, lb = Math.ceil(W / 8);
    const bits = Buffer.alloc(lb * H);
    for(let y = 0; y < H; y++) for(let x = 0; x < W; x++){
      const o = (y * W + x) * 4;
      const lum = 0.114 * px[o] + 0.587 * px[o + 1] + 0.299 * px[o + 2];
      if(px[o + 3] > 0 && lum < 150) bits[y * lb + (x >> 3)] |= 0x80 >> (x & 7);
    }
    return { bits, w:W, h:H };
  } finally { w.destroy(); }
}

/* ---------- caisse principale : le serveur tourne ici ---------- */
async function demarrerServeur(){
  const { demarrer } = require(path.join(DOSSIER_CAISSE, 'serveur', 'index.js'));
  fs.mkdirSync(DONNEES, { recursive:true });
  caisse = demarrer({ port:cfg.port || 8080, donnees:DONNEES, publicDir:path.join(DOSSIER_CAISSE, 'public'), rasteriser });
  try{ await caisse.pret; return true; }
  catch(e){
    caisse = null;
    if(e.code !== 'EADDRINUSE') throw e;
    const r = await ping('127.0.0.1', cfg.port || 8080, 1500);
    const choix = dialog.showMessageBoxSync({ type:'warning', title:NOM, buttons:['Ouvrir la caisse qui tourne', 'Quitter'], defaultId:0,
      message:'Une caisse tourne déjà sur ce PC' + (r ? ' (version ' + r.version + ')' : '') + '.',
      detail:'C\'est sans doute l\'ancienne caisse (fenêtre noire ou tâche planifiée). Fermez-la ou redémarrez le PC pour que ce programme reprenne ses données.' });
    if(choix === 1){ quitter = true; app.quit(); return false; }
    return true;
  }
}

/* ---------- fenêtres ---------- */
function creerFenetre(){
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  fenetre = new BrowserWindow({ width:Math.min(1400, width), height:Math.min(900, height), minWidth:360, minHeight:560, title:NOM, icon:ICONE, show:false, autoHideMenuBar:true, backgroundColor:'#111827',
    webPreferences:{ preload:path.join(__dirname, 'preload.js'), contextIsolation:true, nodeIntegration:false, spellcheck:false } });
  fenetre.removeMenu();
  fenetre.once('ready-to-show', ()=>{ fenetre.maximize(); fenetre.show(); });
  fenetre.on('close', (e)=>{
    if(quitter || cfg.mode !== 'principal') return;
    e.preventDefault(); fenetre.hide();   // la caisse continue pour les tablettes
    if(!cfg.vuAstuce){ cfg.vuAstuce = true; ecrireCfg(); tray && tray.displayBalloon && tray.displayBalloon({ title:NOM, content:'La caisse continue de tourner (icône près de l\'horloge) pour les tablettes et la cuisine.' }); }
  });
  fenetre.webContents.setWindowOpenHandler(({ url })=>{
    if(/\/(tv|ecran)(\?|$)/.test(url)) return { action:'allow', overrideBrowserWindowOptions:{ autoHideMenuBar:true, icon:ICONE, width:1100, height:700, title:NOM } };
    // l'app de gestion en ligne s'ouvre dans sa propre fenêtre du programme (la connexion Google/Firebase y reste gardée)
    if(/^https:\/\/by-allosushi\.github\.io\/allo-sushi-gestion\//.test(url)) return { action:'allow', overrideBrowserWindowOptions:{ autoHideMenuBar:true, icon:ICONE, width:1280, height:820, title:'Allo Sushi · Gestion' } };
    if(/^https?:/.test(url)) shell.openExternal(url);
    return { action:'deny' };
  });
  fenetre.webContents.on('before-input-event', (e, i)=>{
    if(i.type !== 'keyDown') return;
    if(i.key === 'F11'){ fenetre.setFullScreen(!fenetre.isFullScreen()); e.preventDefault(); }
    if(i.key === 'F5'){ fenetre.webContents.reload(); e.preventDefault(); }
    if(i.key === 'F12' && i.control && i.shift) fenetre.webContents.openDevTools({ mode:'detach' });
  });
  fenetre.webContents.on('did-fail-load', (e, code, desc, url, principal)=>{
    if(!principal || code === -3) return;
    accueil('Caisse injoignable à l\'adresse ' + url + ' (' + desc + ')');
  });
}
function accueil(erreur){
  if(!fenetre) creerFenetre();
  fenetre.loadFile(path.join(__dirname, 'accueil.html'), { query:{ erreur:erreur || '', mode:cfg.mode || '', adresse:cfg.adresse || '', version:app.getVersion() } });
}
function ouvrirCaisse(){ if(!fenetre) creerFenetre(); fenetre.loadURL(urlCaisse()); }
function montrer(){ if(!fenetre) return; if(fenetre.isMinimized()) fenetre.restore(); fenetre.show(); fenetre.focus(); }

function majTray(){
  if(!tray){ tray = new Tray(nativeImage.createFromPath(ICONE_TRAY)); tray.on('click', montrer); }
  tray.setToolTip(NOM + (cfg.mode === 'principal' ? ' — caisse principale' : ' — poste secondaire'));
  const adr = caisse ? caisse.adresses().map(a=>'http://' + a + ':' + caisse.port) : [];
  const auto = app.getLoginItemSettings().openAtLogin;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label:'Ouvrir la caisse', click:montrer },
    { type:'separator' },
    ...(adr.length ? [{ label:'Adresse pour les tablettes :', enabled:false }, ...adr.map(a=>({ label:'   ' + a, click:()=>shell.openExternal(a) }))] : []),
    { label:'Écran TV (commandes prêtes)', click:()=>shell.openExternal(urlCaisse() + 'tv') },
    { type:'separator' },
    majDispo ? { label:majEnCours ? 'Mise à jour en cours…' : '⬆ Installer la version ' + majDispo.version, enabled:!majEnCours, click:()=>proposerMaj() } : { label:'Rechercher une mise à jour (version ' + app.getVersion() + ')', click:()=>chercherMaj(true) },
    { label:'Démarrer avec Windows', type:'checkbox', checked:auto, click:(m)=>{ cfg.auto = m.checked; ecrireCfg(); app.setLoginItemSettings({ openAtLogin:m.checked }); } },
    { label:'Changer de mode (principale / secondaire)…', click:()=>{ montrer(); accueil(); } },
    ...(cfg.mode === 'principal' ? [{ label:'Ouvrir le dossier des données', click:()=>shell.openPath(DONNEES) }] : []),
    { type:'separator' },
    { label:'Quitter', click:()=>{
      if(cfg.mode === 'principal' && dialog.showMessageBoxSync({ type:'question', buttons:['Quitter', 'Annuler'], defaultId:1, title:NOM, message:'Arrêter la caisse ?', detail:'Les tablettes, téléphones et écrans cuisine ne pourront plus travailler tant que la caisse est arrêtée.' }) !== 0) return;
      quitter = true; app.quit();
    } }
  ]));
}

/* ---------- mise à jour automatique ----------
   Cherche sur GitHub (releases « caisse-vX.Y.Z » ou « caisse-vX.Y.Z-essai ») une version plus récente ; ne l'installe
   qu'avec l'accord de la personne devant le PC (jamais en plein service sans le demander). Le Setup garde les données. */
const DEPOT = 'by-allosushi/allo-sushi-gestion';
let majDispo = null, majEnCours = false;
const vNum = (v)=>String(v).split('.').map(n=>parseInt(n, 10) || 0);
const plusRecente = (a, b)=>{ const x = vNum(a), y = vNum(b); for(let i = 0; i < 3; i++){ if(x[i] !== y[i]) return x[i] > y[i]; } return false; };
function getJSON(url){
  return new Promise((ok, ko)=>{
    https.get(url, { headers:{ 'User-Agent':'allo-sushi-gestion', 'Accept':'application/vnd.github+json' }, timeout:15000 }, (r)=>{
      if(r.statusCode >= 300 && r.statusCode < 400 && r.headers.location){ r.resume(); return getJSON(r.headers.location).then(ok, ko); }
      let d = ''; r.on('data', c=>d += c); r.on('end', ()=>{ try{ ok(JSON.parse(d)); }catch(e){ ko(e); } });
    }).on('error', ko).on('timeout', function(){ this.destroy(new Error('délai dépassé')); });
  });
}
function telecharger(url, dest, progres){
  return new Promise((ok, ko)=>{
    https.get(url, { headers:{ 'User-Agent':'allo-sushi-gestion' }, timeout:30000 }, (r)=>{
      if(r.statusCode >= 300 && r.statusCode < 400 && r.headers.location){ r.resume(); return telecharger(r.headers.location, dest, progres).then(ok, ko); }
      if(r.statusCode !== 200){ r.resume(); return ko(new Error('HTTP ' + r.statusCode)); }
      const total = Number(r.headers['content-length']) || 0; let recu = 0;
      const f = fs.createWriteStream(dest);
      r.on('data', c=>{ recu += c.length; if(total && progres) progres(recu / total); });
      r.pipe(f); f.on('finish', ()=>f.close(()=>ok(dest))); f.on('error', ko);
    }).on('error', ko).on('timeout', function(){ this.destroy(new Error('délai dépassé')); });
  });
}
async function chercherMaj(manuel){
  try{
    const l = await getJSON('https://api.github.com/repos/' + DEPOT + '/releases?per_page=15');
    let best = null;
    for(const r of Array.isArray(l) ? l : []){
      const m = /^caisse-v(\d+\.\d+\.\d+)(-essai)?$/.exec(r.tag_name || ''); if(!m || r.draft) continue;
      const exe = (r.assets || []).find(a=>/Setup-.*x64\.exe$/.test(a.name)); if(!exe) continue;
      if(!best || plusRecente(m[1], best.version) || (m[1] === best.version && !m[2])) best = { version:m[1], url:exe.browser_download_url, taille:exe.size, notes:r.body || '' };
    }
    majDispo = best && plusRecente(best.version, app.getVersion()) ? best : null;
    majTray();
    if(majDispo && (manuel || cfg.majVue !== majDispo.version)){ cfg.majVue = majDispo.version; ecrireCfg(); proposerMaj(); }
    else if(manuel) dialog.showMessageBox({ type:'info', title:NOM, message:'Le logiciel est à jour (version ' + app.getVersion() + ').' });
  }catch(e){ if(manuel) dialog.showMessageBox({ type:'warning', title:NOM, message:'Impossible de vérifier les mises à jour', detail:'Vérifiez internet. (' + e.message + ')' }); }
}
async function proposerMaj(){
  if(!majDispo || majEnCours) return;
  const r = await dialog.showMessageBox(fenetre && fenetre.isVisible() ? fenetre : null, { type:'info', buttons:['Installer maintenant', 'Plus tard'], defaultId:1, cancelId:1, title:NOM,
    message:'Nouvelle version disponible : ' + majDispo.version + ' (vous avez ' + app.getVersion() + ')',
    detail:'Les données sont gardées. ' + (cfg.mode === 'principal' ? 'La caisse s\'arrête environ 1 minute pendant l\'installation : faites-le hors service. ' : '') + 'Windows peut demander l\'autorisation d\'installer.' });
  if(r.response !== 0) return;
  majEnCours = true; majTray();
  try{
    const dest = path.join(os.tmpdir(), 'Allo-Sushi-Gestion-Setup-' + majDispo.version + '.exe');
    await telecharger(majDispo.url, dest, (p)=>{ if(tray) tray.setToolTip(NOM + ' — téléchargement de la mise à jour ' + Math.round(p * 100) + ' %'); if(fenetre) fenetre.setProgressBar(p); });
    if(fenetre) fenetre.setProgressBar(-1);
    if(majDispo.taille && fs.statSync(dest).size !== majDispo.taille) throw new Error('fichier incomplet');
    require('child_process').spawn(dest, ['/S', '--force-run'], { detached:true, stdio:'ignore' }).unref();
    quitter = true; setTimeout(()=>app.quit(), 1500);
  }catch(e){
    majEnCours = false; majTray(); if(fenetre) fenetre.setProgressBar(-1);
    dialog.showMessageBox({ type:'error', title:NOM, message:'La mise à jour a échoué', detail:e.message + '\nRéessayez plus tard depuis l\'icône près de l\'horloge.' });
  }
}

/* ---------- échanges avec la page d'accueil ---------- */
ipcMain.handle('chercher', ()=>chercher(cfg.port || 8080));
ipcMain.handle('tester', (e, ip)=>ping(String(ip).trim(), cfg.port || 8080, 2500));
ipcMain.handle('choisir', async (e, choix)=>{
  const ancien = cfg.mode;
  cfg.mode = choix.mode === 'principal' ? 'principal' : 'secondaire';
  if(cfg.mode === 'secondaire') cfg.adresse = String(choix.adresse || '').trim();
  ecrireCfg();
  if(ancien === 'principal' && cfg.mode !== 'principal' && caisse){ caisse.arreter(); caisse = null; }
  if(cfg.mode === 'principal'){
    if(!caisse && !(await demarrerServeur())) return false;
    if(!ancien) app.setLoginItemSettings({ openAtLogin:true });   // la caisse principale démarre avec Windows
  }
  majTray(); ouvrirCaisse();
  return true;
});

/* ---------- démarrage ---------- */
app.whenReady().then(async ()=>{
  app.setAppUserModelId('dz.allosushi.caisse');
  // démarrage avec Windows : remis à chaque lancement (le chemin du programme change avec son nouveau nom)
  if(cfg.mode === 'principal' && cfg.auto !== false) app.setLoginItemSettings({ openAtLogin:true });
  creerFenetre();
  if(!cfg.mode){
    // Première fois : si ce PC a déjà les données de la caisse (ancienne version), on propose directement « caisse principale ».
    accueil();
  } else if(cfg.mode === 'principal'){
    if(!(await demarrerServeur())) return;
    ouvrirCaisse();
  } else {
    const r = await ping(cfg.adresse, cfg.port || 8080, 2500);
    if(r) ouvrirCaisse(); else accueil('La caisse principale (' + cfg.adresse + ') ne répond pas. Vérifiez qu\'elle est allumée et sur le même réseau.');
  }
  majTray();
  setInterval(majTray, 60000);   // l'adresse IP peut changer
  if(!DEV){ setTimeout(()=>chercherMaj(false), 60 * 1000); setInterval(()=>chercherMaj(false), 6 * 3600 * 1000); }   // vérifie au démarrage puis toutes les 6 h
});
app.on('window-all-closed', (e)=>{ if(cfg.mode !== 'principal' || quitter) app.quit(); });
app.on('before-quit', ()=>{ quitter = true; if(caisse){ try{ caisse.arreter(); }catch(e){} } });
ipcMain.handle('infos', ()=>({ donneesExistent:fs.existsSync(path.join(DONNEES, 'etat.json')), donnees:DONNEES, version:app.getVersion(), nomPC:os.hostname() }));
