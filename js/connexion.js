/* Allo Sushi Gestion — connexion, autorisations, accueil, utilisateurs, sauvegarde, outils communs (repris tel quel de index.html) */
/* ==================== AUTHENTIFICATION & AUTORISATIONS ==================== */
const appUsersCol = db.collection('app_users');
const PAIE_LINK = /[?&]paie(\b|=|&|$)/.test(location.search); // lien commun donné aux employés : …/allo-sushi-gestion/?paie
(function(){ if(PAIE_LINK){ const el = document.getElementById('login-sub'); if(el) el.textContent = 'Ma fiche de paie — connecte-toi'; } })();
const SESSION_KEY = 'allosushi-session';
const MODULE_DEFS = [
  { key:'caisse',   label:'Caisse',    ic:'💰', desc:'Sessions de caisse' },
  { key:'depenses', label:'Dépenses',  ic:'🧾', desc:'Dépenses & pointage' },
  { key:'pointage', label:'Pointage',  ic:'⏱️', desc:'Heures, anomalies & paie' },
  { key:'sopstock', label:'SOP Stock cuisine', ic:'📦', desc:'Stock du poulet : découpe, Wok, Sushi, écarts' },
  { key:'restopro', label:'CA Resto Pro', ic:'📈', desc:'Chiffre d’affaires & remises' },
  { key:'caissemaison', label:'Tableau à distance', ic:'📡', desc:'Chiffres du resto en direct + rapports Z' },
  { key:'fiches', label:'Fiches techniques', ic:'📋', desc:'Coût des plats et food cost' },
  { key:'haccp', label:'HACCP', ic:'🧼', desc:'Températures, DLC, entretien' },
  { key:'planning', label:'Planning', ic:'🗓️', desc:'Horaires de la semaine' },
  { key:'dossiers', label:'Dossiers du personnel', ic:'🗂️', desc:'Contrats, pièces, infos administratives' },
  { key:'rentab', label:'Rentabilité', ic:'📊', desc:'Résultat du mois, comparaison' },
  { key:'stocks', label:'Stock par lieu', ic:'📦', desc:'Articles, stock par lieu, transferts, inventaires' },
  { key:'achats', label:'Achats', ic:'🛒', desc:'Fournisseurs, bons de commande, réceptions, paiements' },
  { key:'paie',     label:'Ma fiche de paie', ic:'💵', desc:'Ma paie de la semaine' },
];
let session = null; // { username, isAdmin, permissions:{caisse,pointage} }
let usersCache = [];
let usersSetupMode = false;

function hasAccess(moduleKey){
  if(!session) return false;
  if(moduleKey === 'paie'){ // fiche personnelle : l’administrateur ne la voit que s’il est relié à un employé
    if(session.isAdmin) return session.empCode !== null && session.empCode !== undefined && session.empCode !== '';
    return !!(session.permissions && session.permissions.paie);
  }
  if(moduleKey === 'dossiers' || moduleKey === 'rentab') return !!session.isAdmin;   // données personnelles : gérant seul
  if(moduleKey === 'planning') return true;   // tout le monde voit le planning ; le droit « planning » permet de le modifier
  if(session.isAdmin) return true;
  if(moduleKey === 'caissemaison') return !!(session.permissions && session.permissions.restopro);   // même droit que CA Resto Pro
  if(moduleKey === 'caisse' && session.permissions && session.permissions.caisseLim) return true;   // accès limité « saisie du soir »
  return !!(session.permissions && session.permissions[moduleKey]);
}

function showAuthError(msg){
  const el = document.getElementById('login-error');
  el.textContent = msg;
  el.classList.add('show');
}
function clearAuthError(){
  document.getElementById('login-error').classList.remove('show');
}

/* ===== Connexion sécurisée (Firebase Authentication) =====
   Chaque utilisateur a un vrai compte Firebase. L'adresse e-mail est fabriquée à partir du nom d'utilisateur
   (personne n'a besoin d'e-mail réel). Les mots de passe ne sont plus jamais stockés dans la base.
   - roles/{uid}          : relie un compte Firebase à un utilisateur de l'appli (écrit par l'admin)
   - auth_index/{userId}  : numéro de version de l'adresse (augmente à chaque réinitialisation par l'admin)
   - app_users/{userId}   : nom, droits, uid, mustChange (mot de passe temporaire à changer) */
const rolesCol = db.collection('roles');
const authIndexCol = db.collection('auth_index');
const AU_MAIL_DOMAIN = 'allo-sushi.app';
let au_busy = false, au_mode = 'login', au_pending = null, au_started = false;

function au_safe(id){ return String(id).toLowerCase().replace(/[^a-z0-9]/g, c=>'-' + c.charCodeAt(0).toString(16) + '-'); }
function au_email(id, v){ return au_safe(id) + (v ? '.v' + v : '') + '@' + AU_MAIL_DOMAIN; }
/* Lecture rapide : réponse du serveur, mais au plus « ms » d'attente ; sinon la copie gardée dans l'appareil (null si aucune) */
function au_timeout(p, ms){ return Promise.race([p, new Promise((_, rej)=>setTimeout(()=>rej(new Error('lent')), ms))]); }
async function au_fastGet(ref, ms){
  try{ return await au_timeout(ref.get(), ms); }
  catch(e){
    if(!e || e.message !== 'lent') throw e;   // refus du serveur : jamais de repli sur la copie de l'appareil
    try{ const c = await ref.get({ source:'cache' }); if(c.exists) return c; }catch(e2){}
    return au_timeout(ref.get(), 20000);
  }
}
async function au_version(id){
  try{ const s = await au_fastGet(authIndexCol.doc(id), 4000); return s.exists ? (Number((s.data() || {}).v) || 0) : 0; }catch(e){ return 0; }
}
function au_nowISO(){ return new Date().toISOString(); }
function au_setBtn(txt, disabled){ const b = document.getElementById('login-submit-btn'); if(b){ b.textContent = txt; b.disabled = !!disabled; } }
function au_errMsg(e){
  const c = (e && e.code) || '';
  if(c === 'auth/network-request-failed') return "Pas de connexion internet. Vérifiez le réseau et réessayez.";
  if(c === 'auth/too-many-requests') return "Trop d'essais. Attendez quelques minutes avant de réessayer.";
  if(c === 'auth/operation-not-allowed' || c === 'auth/configuration-not-found') return "La connexion sécurisée n'est pas encore activée dans Firebase (Authentication › E-mail/Mot de passe).";
  if(c === 'auth/weak-password') return "Mot de passe trop faible : 6 caractères minimum.";
  if(c === 'permission-denied') return "Accès refusé par la base de données.";
  return "Erreur : " + (c || (e && e.message) || 'inconnue');
}

/* Affiche l'écran de connexion dans l'un de ses 3 modes : login, migrate (1re connexion sécurisée), change (mot de passe temporaire) */
function au_showLogin(mode, sub){
  au_mode = mode || 'login';
  document.getElementById('app-shell').style.display = 'none';
  document.getElementById('login-screen').style.display = 'flex';
  const uEl = document.getElementById('login-username');
  const pEl = document.getElementById('login-password');
  const cEl = document.getElementById('login-password-confirm');
  pEl.value = ''; cEl.value = '';
  const newPwd = au_mode !== 'login';
  uEl.readOnly = newPwd;
  document.getElementById('login-confirm-wrap').style.display = newPwd ? 'block' : 'none';
  document.getElementById('login-password-label').textContent = newPwd ? 'Nouveau mot de passe (6 caractères minimum)' : 'Mot de passe';
  pEl.autocomplete = newPwd ? 'new-password' : 'current-password';
  document.getElementById('login-sub').textContent = sub || (PAIE_LINK ? 'Ma fiche de paie — connecte-toi' : "Connexion à l'espace de gestion");
  document.getElementById('login-hint').textContent = au_mode === 'migrate'
    ? "Première connexion sécurisée : choisissez un nouveau mot de passe personnel. C'est lui que vous utiliserez désormais."
    : au_mode === 'change' ? "Votre administrateur vous a donné un mot de passe temporaire : choisissez maintenant le vôtre." : '';
  au_setBtn(au_mode === 'login' ? 'Se connecter' : 'Enregistrer mon nouveau mot de passe', false);
  document.getElementById('sync-label').textContent = '';
}

async function initAuth(){
  if(au_started) return; au_started = true;
  try{ localStorage.removeItem(SESSION_KEY); }catch(e){}   // ancienne session « maison » : plus utilisée
  au_setBtn('Connexion…', true);
  /* Ouverture immédiate : le profil de la dernière connexion sur cet appareil ouvre l'application tout de suite,
     sans attendre Google. Le compte est revérifié auprès du serveur dès que possible (au_recheck). */
  const pc = au_profilLu();
  if(pc){ try{ applySession(pc.u); }catch(e){ console.warn('Ouverture immédiate impossible', e); } }
  auth.onAuthStateChanged(user=>{
    if(au_busy) return;            // une activation est en cours : elle ouvrira la session elle-même
    const p = au_profilLu();
    if(user && p && session && p.uid === user.uid && session.username === p.u.id){ au_recheck(user.uid, p.u.id, p.u); return; }
    if(session && p){ au_profilEfface(); au_busy = true; location.reload(); return; }   // compte changé ou déconnecté : on repart proprement
    if(user) au_loadSession(user);
    else au_showLogin('login');
  });
}

/* Profil gardé dans l'appareil (aucun mot de passe) : nom, droits, employé lié */
const AU_PROFIL_KEY = 'allosushi-profil';
function au_profilLu(){ try{ const p = JSON.parse(localStorage.getItem(AU_PROFIL_KEY) || 'null'); return (p && p.uid && p.u && p.u.id) ? p : null; }catch(e){ return null; } }
function au_profilGarde(uid, u){ try{ localStorage.setItem(AU_PROFIL_KEY, JSON.stringify({ uid, u:{ id:u.id, username:u.username || '', isAdmin:!!u.isAdmin, permissions:u.permissions || {}, empCode:(u.empCode === undefined ? null : u.empCode) } })); }catch(e){} }
function au_profilEfface(){ try{ localStorage.removeItem(AU_PROFIL_KEY); }catch(e){} }
function au_stable(o){ if(!o || typeof o !== 'object') return JSON.stringify(o === undefined ? null : o); return '{' + Object.keys(o).sort().map(k=>JSON.stringify(k) + ':' + au_stable(o[k])).join(',') + '}'; }

/* Compte Firebase connecté → on retrouve l'utilisateur de l'appli et ses droits */
async function au_loadSession(user){
  au_setBtn('Connexion…', true);
  try{
    /* Connexion rapide : si le serveur tarde (> 3 s), on ouvre avec le profil déjà gardé dans l'appareil, puis on revérifie en arrière-plan */
    const r = await au_fastGet(rolesCol.doc(user.uid), 3000);
    if(!r.exists){ au_busy = true; await auth.signOut(); au_busy = false; au_showLogin('login'); showAuthError("Cet accès n'est plus valable. Demandez à l'administrateur."); return; }
    const userId = (r.data() || {}).userId;
    const s = await au_fastGet(appUsersCol.doc(userId), 3000);
    if(!s.exists){ au_busy = true; await auth.signOut(); au_busy = false; au_showLogin('login'); showAuthError("Ce compte a été supprimé."); return; }
    const u = { id:s.id, ...s.data() };
    if(u.mustChange){ au_pending = { id:u.id }; document.getElementById('login-username').value = u.id; au_showLogin('change', 'Choisissez votre mot de passe'); return; }
    au_profilGarde(user.uid, u);
    applySession(u);
    if(r.metadata.fromCache || s.metadata.fromCache) au_recheck(user.uid, userId, u);
  }catch(e){
    au_showLogin('login');
    showAuthError(au_errMsg(e));
  }
}

/* Vérification en arrière-plan quand la session a été ouverte avec la copie de l'appareil */
async function au_recheck(uid, userId, u){
  try{
    const r = await rolesCol.doc(uid).get({ source:'server' });
    const s = r.exists ? await appUsersCol.doc((r.data() || {}).userId).get({ source:'server' }) : null;
    if(!r.exists || !s || !s.exists || (r.data() || {}).userId !== userId){ au_profilEfface(); au_busy = true; await auth.signOut(); location.reload(); return; }
    const d = s.data() || {};
    const ec = (x)=>(x === undefined || x === null || x === '') ? null : Number(x);
    if(d.mustChange){ au_profilEfface(); location.reload(); return; }
    au_profilGarde(uid, { id:userId, ...d });
    if(!!d.isAdmin !== !!u.isAdmin || au_stable(d.permissions || {}) !== au_stable(u.permissions || {}) || ec(d.empCode) !== ec(u.empCode)) location.reload();   // droits changés : on recharge avec les bons
    else if(session && !session.appareil && (d.username || userId) !== session.displayName){ session.displayName = d.username || userId; currentUser = session.displayName; renderUserChip(); }
  }catch(e){
    if(e && e.code === 'permission-denied'){ au_profilEfface(); au_busy = true; try{ await auth.signOut(); }catch(e2){} location.reload(); return; }
    console.warn('Vérification du compte reportée :', e && e.code);
  }
}

function applySession(userDoc){
  session = {
    username: userDoc.id,
    displayName: userDoc.username || userDoc.id,
    isAdmin: !!userDoc.isAdmin,
    permissions: userDoc.permissions || {},
    empCode: (userDoc.empCode === undefined || userDoc.empCode === null || userDoc.empCode === '') ? null : Number(userDoc.empCode)
  };
  if(window.GESTION_INTEGRE && window.GESTION_APP === 'u-appareil') ge_sessionEmploye(userDoc);   // appareil relié une fois : l'employé entre par son PIN dans le logiciel
  currentUser = session.displayName;
  localStorage.setItem(USER_KEY, currentUser);
  vr_check(true);
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('app-shell').style.display = 'block';
  renderUserChip();
  buildModuleTabs();
  if(window.GESTION_INTEGRE){ showModule(window.GESTION_MODULE || 'home'); try{ if(parent !== window && parent.gestionPrete) parent.gestionPrete(window.GESTION_APP, session); }catch(e){} }   // logiciel installable
  else showModule(PAIE_LINK && hasAccess('paie') ? 'paie' : 'home'); // lien « ?paie » : arrivée directe sur la fiche
  if(session.isAdmin){ uu_subscribeUsers(); }
  try{ ca_startSync(); }catch(e){ console.warn('Caisse :', e); }   // seulement si l'utilisateur a le droit de la Caisse
  try{ if(hasAccess('restopro')){ rp_watchMeta(); rp_requestSync(); } }catch(e){ console.warn('CA Resto Pro :', e); }
}

/* Logiciel installable, compte de l'APPAREIL (relié une seule fois) : la session prend le nom et les droits de l'employé
   connecté par PIN dans le logiciel (fiche employé › Gestion), limités aux droits du compte de l'appareil.
   username reste celui du compte de l'appareil (les règles Firebase vérifient ce compte), displayName = l'employé. */
const GE_DROITS = ['sopstock', 'depenses', 'pointage', 'paie', 'restopro', 'achats', 'stocks', 'planning', 'haccp', 'fiches'];
function ge_sessionEmploye(dev){
  let e = null; try{ e = parent.gestionEmploye(new URLSearchParams(location.search).get('e')); }catch(x){}
  const g = (e && e.gest) || {}, perm = {};
  for(const k of GE_DROITS) perm[k] = !!g[k] && (!!dev.isAdmin || !!(dev.permissions || {})[k]);
  const ec = g.empCode;
  session = { username:dev.id, displayName:(e && e.nom) || '—', isAdmin:false, permissions:perm, appareil:true,
    appareilPerms:GE_DROITS.reduce((o, k)=>(o[k] = !!dev.isAdmin || !!(dev.permissions || {})[k], o), {}),
    empCode:(ec === undefined || ec === null || ec === '') ? null : Number(ec) };
}

async function handleAuthSubmit(){
  clearAuthError();
  if(au_mode === 'migrate') return au_finishMigration();
  if(au_mode === 'change') return au_finishChange();
  const uname = (document.getElementById('login-username').value || '').trim().toLowerCase();
  const pwd = document.getElementById('login-password').value || '';
  if(!uname || !pwd){ showAuthError("Entrez un nom d'utilisateur et un mot de passe."); return; }
  au_setBtn('Connexion…', true);
  const v = await au_version(uname);
  try{
    await auth.signInWithEmailAndPassword(au_email(uname, v), pwd);
    return;   // onAuthStateChanged ouvre la session
  }catch(e){
    const c = (e && e.code) || '';
    if(!['auth/invalid-credential', 'auth/invalid-login-credentials', 'auth/user-not-found', 'auth/wrong-password', 'auth/invalid-email'].includes(c)){
      au_setBtn('Se connecter', false); showAuthError(au_errMsg(e)); return;
    }
  }
  // Pas de compte sécurisé : est-ce un ancien compte pas encore activé ? (possible tant que la base n'est pas fermée)
  let legacy = null;
  try{ const s = await appUsersCol.doc(uname).get(); if(s.exists) legacy = { id:s.id, ...s.data() }; }catch(e){}
  au_setBtn('Se connecter', false);
  if(!legacy || !legacy.password || legacy.password !== pwd){ showAuthError("Nom d'utilisateur ou mot de passe incorrect."); return; }
  if(legacy.uid){ showAuthError("Ce compte utilise déjà son nouveau mot de passe. En cas d'oubli, demandez à l'administrateur de le réinitialiser."); return; }
  au_pending = { id:legacy.id, v };
  au_showLogin('migrate', 'Bienvenue ' + (legacy.username || legacy.id) + ' 👋');
}

function au_readNewPwd(){
  const p1 = document.getElementById('login-password').value || '';
  const p2 = document.getElementById('login-password-confirm').value || '';
  if(p1.length < 6){ showAuthError("Le mot de passe doit contenir au moins 6 caractères."); return null; }
  if(p1 !== p2){ showAuthError("Les deux mots de passe ne sont pas identiques."); return null; }
  return p1;
}

/* 1re connexion d'un ancien compte : création du compte Firebase avec le nouveau mot de passe choisi */
async function au_finishMigration(){
  const pwd = au_readNewPwd(); if(!pwd || !au_pending) return;
  const id = au_pending.id, v = au_pending.v || 0;
  au_setBtn('Activation…', true);
  au_busy = true;
  let cred;
  try{
    cred = await auth.createUserWithEmailAndPassword(au_email(id, v), pwd);
  }catch(e){
    au_busy = false; au_setBtn('Enregistrer mon nouveau mot de passe', false);
    if(e && e.code === 'auth/email-already-in-use') showAuthError("Un accès existe déjà pour ce compte. Demandez à l'administrateur de le réinitialiser.");
    else showAuthError(au_errMsg(e));
    return;
  }
  try{
    const uid = cred.user.uid, now = au_nowISO();
    await rolesCol.doc(uid).set({ userId:id, creeLe:now });
    await authIndexCol.doc(id).set({ v }, { merge:true });
    await appUsersCol.doc(id).set({ uid, authV:v, mustChange:false, accesActiveLe:now }, { merge:true });
  }catch(e){
    try{ await cred.user.delete(); }catch(_){ try{ await auth.signOut(); }catch(__){} }
    au_busy = false; au_showLogin('login'); showAuthError("Activation impossible (" + au_errMsg(e) + "). Demandez à l'administrateur."); return;
  }
  au_busy = false; au_pending = null;
  au_loadSession(cred.user);
}

/* Mot de passe temporaire donné par l'admin → l'utilisateur choisit le sien */
async function au_finishChange(){
  const pwd = au_readNewPwd(); if(!pwd || !au_pending) return;
  const user = auth.currentUser; if(!user){ au_showLogin('login'); return; }
  au_setBtn('Enregistrement…', true);
  try{
    await user.updatePassword(pwd);
    await appUsersCol.doc(au_pending.id).set({ mustChange:false, mdpChangeLe:au_nowISO() }, { merge:true });
  }catch(e){
    if(e && e.code === 'auth/requires-recent-login'){ au_busy = true; await auth.signOut(); au_busy = false; au_showLogin('login'); showAuthError("Par sécurité, reconnectez-vous avec le mot de passe temporaire, puis choisissez le vôtre."); return; }
    au_setBtn('Enregistrer mon nouveau mot de passe', false); showAuthError(au_errMsg(e)); return;
  }
  au_pending = null;
  au_loadSession(user);
}

function handleLogout(){
  if(!confirm('Se déconnecter ?')) return;
  session = null;
  try{ ck_who = null; ck_view = ''; }catch(e){}
  currentUser = '';
  au_busy = true;   // on recharge la page : toutes les rubriques repartent de zéro
  au_profilEfface();
  auth.signOut().catch(()=>{}).finally(()=>location.reload());
}

function renderUserChip(){
  const el = document.getElementById('user-who');
  if(!el || !session) return;
  el.innerHTML = `${esc(session.displayName)}<span class="role">${session.isAdmin ? 'Administrateur' : 'Employé'}</span>`;
}

/* ---- Onglets du haut, générés selon les autorisations ---- */
function buildModuleTabs(){
  const nav = document.getElementById('module-tabs');
  let html = `<button data-mod="home" onclick="showModule('home')">🏠 Accueil</button>`;
  MODULE_DEFS.forEach(m=>{
    if(hasAccess(m.key)) html += `<button data-mod="${m.key}" onclick="showModule('${m.key}')">${m.ic} ${m.label}</button>`;
  });
  if(session && session.isAdmin) html += `<button data-mod="users" onclick="showModule('users')">👤 Utilisateurs</button>`;
  if(hasDettesAccess()) html += `<button data-mod="dettes" onclick="showModule('dettes')">💶 Carnet</button>`;
  nav.innerHTML = html;
}

function renderHome(){
  const grid = document.getElementById('home-grid');
  if(grid && !document.getElementById('home-banner')){ const hb = document.createElement('div'); hb.id = 'home-banner'; grid.parentNode.insertBefore(hb, grid); }
  let html = '';
  MODULE_DEFS.forEach(m=>{
    if(hasAccess(m.key)){
      html += `<div class="home-card" onclick="showModule('${m.key}')">
        <div class="ic">${m.ic}</div>
        <div class="lbl">${m.label}</div>
        <div class="desc">${m.desc}</div>
      </div>`;
    }
  });
  if(session && session.isAdmin){
    html += `<div class="home-card admin" onclick="showModule('users')">
      <div class="ic">👤</div>
      <div class="lbl">Utilisateurs</div>
      <div class="desc">Comptes & autorisations</div>
    </div>`;
  }
  if(hasDettesAccess()){
    html += `<div class="home-card" onclick="showModule('dettes')">
      <div class="ic">💶</div>
      <div class="lbl">Carnet</div>
      <div class="desc">Dettes & emprunts personnels</div>
    </div>`;
  }
  if(!html) html = `<div class="empty-state">Aucune rubrique ne vous a été attribuée. Contactez votre administrateur.</div>`;
  grid.innerHTML = html;
}

/* ---- Gestion des utilisateurs (admin) ---- */
function uu_toggleAdminFields(){
  document.getElementById('nu-perm-detail').style.opacity = document.getElementById('nu-admin').checked ? '0.4' : '1';
}

/* ---- Comptes sécurisés : outils de l'administrateur ---- */
let au_second = null;
function au_secondaryAuth(){   // 2e instance Firebase : créer un compte sans déconnecter l'administrateur
  if(!au_second) au_second = firebase.initializeApp(firebaseConfig, 'admin-secondaire');
  return au_second.auth();
}
function au_tempPassword(){
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  let p = ''; const r = new Uint32Array(8); crypto.getRandomValues(r);
  r.forEach(x=>{ p += abc[x % abc.length]; });
  return p;
}
/* Crée (ou recrée) l'accès sécurisé d'un utilisateur avec un mot de passe temporaire. Renvoie l'uid. */
async function au_createAccess(userId, tempPwd){
  const sec = au_secondaryAuth();
  const cur = usersCache.find(u=>u.id === userId) || {};
  let v = await au_version(userId);
  if(cur.uid) v += 1;                       // réinitialisation : nouvelle adresse, l'ancien accès ne marche plus
  let cred = null;
  for(let i = 0; i < 6 && !cred; i++){
    try{ cred = await sec.createUserWithEmailAndPassword(au_email(userId, v), tempPwd); }
    catch(e){ if(e && e.code === 'auth/email-already-in-use'){ v += 1; continue; } throw e; }
  }
  if(!cred) throw new Error('Adresse déjà utilisée');
  const uid = cred.user.uid, now = au_nowISO();
  try{ await sec.signOut(); }catch(e){}
  await rolesCol.doc(uid).set({ userId, creeLe:now, creePar:currentUser });
  if(cur.uid && cur.uid !== uid){ try{ await rolesCol.doc(cur.uid).delete(); }catch(e){} }
  await authIndexCol.doc(userId).set({ v });
  await appUsersCol.doc(userId).set({ uid, authV:v, mustChange:true, accesActiveLe:now }, { merge:true });
  return uid;
}
/* Compte Firebase du programme « caisse maison » du PC du resto : même type que synchro-pc (rôle synchro, aucun accès aux
   rubriques), autorisé seulement à écrire pos_commandes, pos_jours, pos_carte, pos_meta. Recréer = l'ancien ne marche plus. */
async function au_caisseCompte(btn){
  if(!(session && session.isAdmin)) return;
  if(!confirm("Créer le compte de la caisse maison ?\nVous copierez ensuite l'adresse et le mot de passe dans la caisse du PC (Gestion › Internet / Firebase).\nSi un compte existe déjà, il sera remplacé.")) return;
  const label = btn ? btn.textContent : '';
  try{
    if(btn){ btn.disabled = true; btn.textContent = '⏳ Création…'; }
    const sec = au_secondaryAuth();
    const idx = await authIndexCol.doc('caisse-pc').get();
    const old = idx.exists ? (idx.data() || {}) : {};
    let v = (Number(old.v) || 0) + 1, cred = null;
    const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789', r = new Uint32Array(20); crypto.getRandomValues(r);
    let pwd = ''; r.forEach(x=>{ pwd += abc[x % abc.length]; });
    for(let i = 0; i < 6 && !cred; i++){
      try{ cred = await sec.createUserWithEmailAndPassword(au_email('caisse-pc', v), pwd); }
      catch(e){ if(e && e.code === 'auth/email-already-in-use'){ v += 1; continue; } throw e; }
    }
    if(!cred) throw new Error('Adresse déjà utilisée');
    const uid = cred.user.uid;
    try{ await sec.signOut(); }catch(e){}
    await rolesCol.doc(uid).set({ userId:'caisse-pc', synchro:true, note:'Programme caisse maison du PC du restaurant (pos_* uniquement)', creeLe:au_nowISO(), creePar:currentUser });
    if(old.uid && old.uid !== uid){ try{ await rolesCol.doc(old.uid).delete(); }catch(e){} }
    await authIndexCol.doc('caisse-pc').set({ v, uid });
    prompt("Compte créé ✅\n1) Adresse e-mail à copier dans la caisse :\n" + au_email('caisse-pc', v) + "\n\n2) Mot de passe (copiez-le maintenant, il ne sera plus affiché) :", pwd);
  }catch(e){ alert("Échec : " + au_errMsg(e)); }
  finally{ if(btn){ btn.disabled = false; btn.textContent = label; } }
}
/* Compte d'APPAREIL (PC, tablette, téléphone du resto) : relié une seule fois sur l'appareil, dans le logiciel Allo Sushi Gestion ;
   ensuite chaque employé y entre avec son PIN (même hors ligne). Droits = ceux cochés ici, limités par la fiche de chaque employé. */
async function au_appareilCompte(btn){
  if(!(session && session.isAdmin)) return;
  const nom = (prompt("Nom de l'appareil (ex. : pc-resto, tablette1, telephone-soufyane) :", '') || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
  if(!nom) return;
  const userId = 'appareil-' + nom;
  if(usersCache.some(u=>u.id === userId) && !confirm("Le compte « " + userId + " » existe déjà. Le remplacer ? (l'appareil devra être relié de nouveau)")) return;
  const label = btn ? btn.textContent : '';
  try{
    if(btn){ btn.disabled = true; btn.textContent = '⏳ Création…'; }
    await appUsersCol.doc(userId).set({ username:'Appareil ' + nom, isAdmin:false, appareil:true,
      permissions:{ sopstock:true, depenses:true, pointage:true, paie:true, restopro:true, fiches:true, haccp:true, planning:true, stocks:true, achats:true }, creeLe:au_nowISO(), creePar:currentUser }, { merge:true });
    const abc = 'abcdefghjkmnpqrstuvwxyz23456789', r = new Uint32Array(14); crypto.getRandomValues(r);
    let pwd = ''; r.forEach(x=>{ pwd += abc[x % abc.length]; });
    await au_createAccess(userId, pwd);
    await appUsersCol.doc(userId).set({ mustChange:false }, { merge:true });
    prompt("Compte de l'appareil créé ✅ (copiez-le maintenant, le mot de passe ne sera plus affiché)\nSur l'appareil : Allo Sushi Gestion › 🔗 Gestion › « Reliez cet appareil ».\nNom d'utilisateur : " + userId + "\nMot de passe :", pwd);
  }catch(e){ alert("Échec : " + au_errMsg(e)); }
  finally{ if(btn){ btn.disabled = false; btn.textContent = label; } }
}
/* Liste unique des employés : la fiche employé du logiciel (pos_staff/equipe) indique quel compte de gestion est le sien */
let uu_equipe = null;
function uu_employeDe(u){
  if(uu_equipe === null){ uu_equipe = []; db.collection('pos_staff').doc('equipe').onSnapshot(s=>{ uu_equipe = (s.exists && s.data().liste) || []; if(activeModule === 'users') uu_render(); }, ()=>{}); }
  if(u.appareil) return ' <span style="font-size:11px;color:var(--ink-muted)">📱 appareil</span>';
  const e = uu_equipe.find(x=>x.compte && x.compte === u.id) || (u.empCode != null && u.empCode !== '' ? uu_equipe.find(x=>x.empCode && String(x.empCode) === String(u.empCode)) : null);
  return e ? ' <span style="font-size:11px;color:var(--ink-muted)">👤 ' + esc(e.nom) + (e.actif ? '' : ' (inactif)') + '</span>' : (uu_equipe.length ? ' <span style="font-size:11px;color:var(--amber)">pas relié à un employé du logiciel</span>' : '');
}
function au_showTemp(userId, pwd){
  prompt(`Mot de passe temporaire pour « ${userId} » (copiez-le et donnez-le à la personne).\nÀ sa prochaine connexion, elle choisira son propre mot de passe.`, pwd);
}
function au_statusBadge(u){
  if(!u.uid) return `<span style="font-size:12px;align-self:center;color:var(--amber);">⏳ Pas encore activé</span>`;
  if(u.mustChange) return `<span style="font-size:12px;align-self:center;color:var(--amber);">🔑 Mot de passe temporaire</span>`;
  return `<span style="font-size:12px;align-self:center;color:var(--moss);">✅ Accès sécurisé</span>`;
}
function au_accessLabel(u){
  if(session && u.id === session.username) return '🔑 Mon mot de passe';
  return u.uid ? '🔑 Réinitialiser' : '🔓 Activer';
}

async function uu_createUser(){
  const uname = (document.getElementById('nu-username').value || '').trim().toLowerCase();
  let pwd = (document.getElementById('nu-password').value || '').trim();
  if(!uname){ alert("Entrez un nom d'utilisateur."); return; }
  if(pwd && pwd.length < 6){ alert("Le mot de passe temporaire doit contenir au moins 6 caractères (ou laissez vide)."); return; }
  if(!pwd) pwd = au_tempPassword();
  if(usersCache.some(u=>u.id===uname)){ alert("Ce nom d'utilisateur existe déjà."); return; }
  const isAdmin = document.getElementById('nu-admin').checked;
  if(!isAdmin && document.getElementById('nu-perm-paie').checked && document.getElementById('nu-emp').value === ''){ alert("Pour « Ma fiche de paie », choisis l'employé correspondant."); return; }
  const userDoc = {
    username: uname,
    isAdmin,
    permissions: isAdmin ? { caisse:true, pointage:true, mep:true, depenses:true, soldeTheorique:true, soldeReel:true, ecart:true, verification:true, historiqueVerification:true } : {
      depenses: document.getElementById('nu-perm-depenses').checked,
      soldeTheorique: false,
      soldeReel: document.getElementById('nu-perm-solde-reel').checked,
      ecart: true,
      verification: document.getElementById('nu-perm-verification').checked,
      historiqueVerification: false,
      caisse: document.getElementById('nu-perm-caisse').checked,
      caisseLim: document.getElementById('nu-perm-caisselim').checked,
      pointage: document.getElementById('nu-perm-pointage').checked,
      paie: document.getElementById('nu-perm-paie').checked
    },
    empCode: (document.getElementById('nu-emp').value === '') ? null : Number(document.getElementById('nu-emp').value),
    creeLe: new Date().toISOString(),
    creePar: currentUser
  };
  try{ await appUsersCol.doc(uname).set(userDoc); }catch(e){ alert("Création impossible : " + au_errMsg(e)); return; }
  usersCache.push({ id:uname, ...userDoc });
  try{ await au_createAccess(uname, pwd); }
  catch(e){ alert("Le compte est créé mais son accès n'a pas pu être activé (" + au_errMsg(e) + "). Utilisez le bouton « 🔓 Activer »."); return; }
  document.getElementById('nu-username').value = '';
  document.getElementById('nu-password').value = '';
  document.getElementById('nu-admin').checked = false;
  ['caisse', 'caisselim', 'pointage', 'paie'].forEach(k=>{ document.getElementById('nu-perm-' + k).checked = false; });
  document.getElementById('nu-emp').value = '';
  uu_toggleAdminFields();
  au_showTemp(uname, pwd);
}

async function uu_togglePerm(userId, key, checked){
  await appUsersCol.doc(userId).set({ permissions: { [key]: checked } }, { merge:true });
}
async function uu_toggleAdmin(userId, checked){
  const patch = { isAdmin: checked };
  if(checked) patch.permissions = { caisse:true, pointage:true, depenses:true, soldeTheorique:true, soldeReel:true, ecart:true, verification:true, historiqueVerification:true };
  await appUsersCol.doc(userId).set(patch, { merge:true });
}
async function uu_deleteUser(userId){
  if(userId === session.username){ alert("Vous ne pouvez pas supprimer votre propre compte."); return; }
  if(!confirm(`Supprimer l'utilisateur "${userId}" ? Son accès sera coupé immédiatement.`)) return;
  const u = usersCache.find(x=>x.id === userId) || {};
  try{
    if(u.uid) await rolesCol.doc(u.uid).delete();
    await appUsersCol.doc(userId).delete();
  }catch(e){ alert("Suppression impossible : " + au_errMsg(e)); }
}
/* Bouton 🔑 / 🔓 : activer ou réinitialiser l'accès d'un employé, ou changer son propre mot de passe */
async function uu_resetPassword(userId){
  if(userId === session.username) return au_changeOwnPassword();
  const u = usersCache.find(x=>x.id === userId) || {};
  const msg = u.uid
    ? `Réinitialiser l'accès de « ${userId} » ? Son mot de passe actuel ne marchera plus et vous lui donnerez un mot de passe temporaire.`
    : `Activer l'accès sécurisé de « ${userId} » ? Vous lui donnerez un mot de passe temporaire.`;
  if(!confirm(msg)) return;
  const pwd = au_tempPassword();
  try{ await au_createAccess(userId, pwd); }catch(e){ alert("Échec : " + au_errMsg(e)); return; }
  au_showTemp(userId, pwd);
}
async function au_changeOwnPassword(){
  const p1 = prompt("Nouveau mot de passe (6 caractères minimum) :"); if(!p1) return;
  if(p1.length < 6){ alert("6 caractères minimum."); return; }
  const p2 = prompt("Retapez le nouveau mot de passe :"); if(p2 !== p1){ alert("Les deux mots de passe ne sont pas identiques."); return; }
  try{ await auth.currentUser.updatePassword(p1); alert("Mot de passe changé ✅"); }
  catch(e){
    if(e && e.code === 'auth/requires-recent-login') alert("Par sécurité, déconnectez-vous puis reconnectez-vous, et recommencez tout de suite.");
    else alert("Échec : " + au_errMsg(e));
  }
}

/* ---- Encadré de sécurité en haut de « Utilisateurs » ---- */
function au_renderAdminBox(listEl){
  const main = listEl.closest('main'); if(!main) return;
  let box = document.getElementById('au-admin-box');
  if(!box){ box = document.createElement('div'); box.id = 'au-admin-box'; box.className = 'ticket'; box.style.marginBottom = '18px'; main.insertBefore(box, main.firstChild); }
  const todo = usersCache.filter(u=>!u.uid);
  const legacy = usersCache.filter(u=>u.password !== undefined);
  let h = `<div style="font-weight:700;margin-bottom:6px;">🔐 Sécurité des comptes</div>`;
  h += todo.length
    ? `<div style="font-size:13px;color:var(--amber);margin-bottom:8px;">⏳ ${todo.length} compte(s) pas encore activé(s) : ${todo.map(u=>esc(u.id)).join(', ')}. Ils s'activent seuls à la prochaine connexion, ou avec le bouton « 🔓 Activer ».</div>`
    : `<div style="font-size:13px;color:var(--moss);margin-bottom:8px;">✅ Tous les comptes ont un accès sécurisé. Vous pouvez publier les nouvelles règles Firebase.</div>`;
  h += `<div style="display:flex;gap:8px;flex-wrap:wrap;">
    <button class="btn ghost small b-neutral" onclick="bk_download(this)">💾 Télécharger une sauvegarde</button>
    <button class="btn ghost small b-neutral" onclick="sup_voir(this)">🗑️ Historique des suppressions</button>
    <button class="btn ghost small b-neutral" onclick="mod_voir()">✏️ Historique des modifications</button>
    <button class="btn ghost small b-neutral" onclick="au_caisseCompte(this)">🍣 Compte de la caisse maison (PC)</button>
    <button class="btn ghost small b-neutral" onclick="au_appareilCompte(this)">📱 Créer un compte d'appareil</button>
    ${legacy.length ? `<button class="btn ghost small b-neutral" onclick="au_purgeLegacy()">🧹 Effacer les anciens mots de passe (${legacy.length})</button>` : ''}
  </div><div id="sup-liste"></div>`;
  box.innerHTML = h;
}
/* Historique des suppressions faites par les employés (administrateur) : 100 dernières */
const SUP_NOMS = { caisse_sessions:'Caisse (journée)', depenses_mouvements:'Dépenses (mouvement)', pointage_entries:'Pointage (heures, avance, prêt)', pointage_clotures:'Pointage (clôture)', pointage_events:'Pointage (pointeuse)' };
/* ===== Suivi des modifications : qui a changé quoi, quand (documents déjà existants des rubriques sensibles) =====
   Chaque modification d'un document existant écrit aussi modifs/{id} = { col, doc, champs, avant, apres, par, qui, le }.
   L'ancienne valeur est lue dans la copie de l'appareil (marche hors ligne). Lecture : administrateur. */
const MOD_COLS = { depenses_mouvements:'Dépenses', pointage_entries:'Pointage', pointage_events:'Pointage (pointeuse)', pointage_salaires:'Salaires', paie_fiches:'Fiches de paie',
  ft_fiches:'Fiches techniques', ft_config:'Prix des ingrédients', hc_config:'HACCP (réglages)', hc_releves:'HACCP (températures)', hc_dlc:'HACCP (DLC)', rh_dossiers:'Dossiers du personnel', pl_semaines:'Planning',
  st_articles:'Articles', st_fournisseurs:'Fournisseurs', st_bc:'Bons de commande', st_mouvements:'Stock', st_receptions:'Réceptions', st_paiements:'Paiements fournisseurs', st_config:'Lieux et familles', app_users:'Comptes' };
(function mod_patch(){
  try{
    const P = Object.getPrototypeOf(db.collection('_x').doc('_x')); if(P.__modPatch) return; P.__modPatch = true;
    const coupe = (o)=>{ if(!o || typeof o !== 'object') return o; const r = {}; for(const [k, v] of Object.entries(o)){ if(v && typeof v === 'object' && v.constructor && /FieldValue|Sentinel/.test(v.constructor.name || '')) continue; const t = JSON.stringify(v); r[k] = t && t.length > 300 ? t.slice(0, 300) + '…' : v; } return r; };
    const trace = (ref, data)=>{
      const col = ref.parent && ref.parent.id; if(!MOD_COLS[col] || !session || !data || typeof data !== 'object') return;
      ref.get({ source:'cache' }).then(s=>{
        if(!s.exists) return;   // création : pas une modification
        const av = s.data() || {}, champs = Object.keys(data).filter(k=>JSON.stringify(av[k]) !== JSON.stringify(data[k]));
        if(!champs.length) return;
        const avant = {}, apres = {}; champs.forEach(k=>{ avant[k] = av[k] === undefined ? null : av[k]; apres[k] = data[k]; });
        return db.collection('modifs').add({ col, doc:ref.id, champs, avant:coupe(avant), apres:coupe(apres), par:session.username || '', qui:currentUser || session.displayName || '', le:firebase.firestore.FieldValue.serverTimestamp() });
      }).catch(()=>{});
    };
    const set0 = P.set, upd0 = P.update;
    P.set = function(data, opts){ try{ trace(this, data); }catch(e){} return set0.apply(this, arguments); };
    P.update = function(data){ try{ if(data && typeof data === 'object') trace(this, data); }catch(e){} return upd0.apply(this, arguments); };
  }catch(e){ console.warn('Suivi des modifications indisponible', e); }
})();
async function mod_voir(){
  const el = document.getElementById('sup-liste'); if(!el) return;
  el.innerHTML = '<div style="font-size:13px;margin-top:8px;">Chargement…</div>';
  try{
    const sn = await db.collection('modifs').orderBy('le', 'desc').limit(150).get();
    if(sn.empty){ el.innerHTML = '<div style="font-size:13px;margin-top:8px;">Aucune modification enregistrée.</div>'; return; }
    const v = (x)=>x === null || x === undefined ? '—' : esc(typeof x === 'object' ? JSON.stringify(x).slice(0, 120) : String(x));
    let h = '<div style="margin-top:10px;font-size:13px;">';
    sn.forEach(d=>{ const j = d.data() || {}, t = j.le && j.le.toDate ? j.le.toDate() : null;
      h += `<div style="border-top:1px solid rgba(128,128,128,.25);padding:6px 0;"><b>${t ? esc(t.toLocaleString('fr-FR', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' })) : '—'}</b> · ${esc(j.qui || j.par || '?')} · ${esc(MOD_COLS[j.col] || j.col || '')}<br>` +
        (j.champs || []).map(k=>`<span style="opacity:.8">${esc(k)} : ${v((j.avant || {})[k])} → <b>${v((j.apres || {})[k])}</b></span>`).join('<br>') + '</div>'; });
    el.innerHTML = h + '</div>';
  }catch(e){ el.innerHTML = '<div style="font-size:13px;margin-top:8px;color:var(--rust);">Lecture impossible : ' + esc(e.message || String(e)) + '</div>'; }
}
async function sup_voir(btn){
  const el = document.getElementById('sup-liste'); if(!el) return;
  if(el.innerHTML){ el.innerHTML = ''; return; }
  el.innerHTML = '<div style="font-size:13px;margin-top:8px;">Chargement…</div>';
  try{
    const sn = await db.collection('suppressions').orderBy('le', 'desc').limit(100).get();
    if(sn.empty){ el.innerHTML = '<div style="font-size:13px;margin-top:8px;">Aucune suppression faite par un employé.</div>'; return; }
    const det = (a)=>{ if(!a) return ''; const x = []; ['date', 'type', 'libelle', 'articleNom', 'employeNom', 'montant', 'amount', 'kind'].forEach(k=>{ if(a[k] !== undefined && a[k] !== null && a[k] !== '') x.push(esc(String(a[k]))); }); return x.join(' · '); };
    let h = '<div style="margin-top:10px;font-size:13px;">';
    sn.forEach(d=>{ const j = d.data() || {}, t = j.le && j.le.toDate ? j.le.toDate() : null;
      h += `<div style="border-top:1px solid rgba(128,128,128,.25);padding:6px 0;"><b>${t ? esc(t.toLocaleString('fr-FR', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' })) : '—'}</b> · ${esc(j.qui || j.par || '?')} (compte ${esc(j.par || '?')})<br>${esc(SUP_NOMS[j.col] || j.col || '')} · ${esc(j.doc || '')}${det(j.avant) ? '<br><span style="opacity:.75">' + det(j.avant) + '</span>' : ''}</div>`; });
    el.innerHTML = h + '</div>';
  }catch(e){ el.innerHTML = '<div style="font-size:13px;margin-top:8px;color:var(--rust);">Lecture impossible : ' + esc(e.message || String(e)) + '</div>'; }
}
async function au_purgeLegacy(){
  const todo = usersCache.filter(u=>!u.uid);
  let msg = "Effacer définitivement les anciens mots de passe de la base ?\nL'ancienne version de l'application ne permettra plus de se connecter.";
  if(todo.length) msg += `\n\n⚠️ ${todo.length} compte(s) pas encore activé(s) (${todo.map(u=>u.id).join(', ')}) : il faudra les activer avec « 🔓 Activer ».`;
  if(!confirm(msg)) return;
  const del = firebase.firestore.FieldValue.delete();
  try{
    for(const u of usersCache.filter(x=>x.password !== undefined)) await appUsersCol.doc(u.id).update({ password:del });
    alert("Anciens mots de passe effacés ✅");
  }catch(e){ alert("Échec : " + au_errMsg(e)); }
}

/* ---- Sauvegarde complète (fichier JSON téléchargé sur l'appareil) ---- */
const BK_COLS = ['app_users', 'roles', 'auth_index', 'caisse_sessions', 'depenses_archives', 'depenses_clotures', 'depenses_config', 'depenses_journal', 'depenses_mouvements', 'depenses_pointages', 'depenses_verifications', 'dettes_perso', 'diag_lectures', 'mise_en_place', 'paie_fiches', 'paie_vues', 'pointage_clotures', 'pointage_config', 'pointage_entries', 'pointage_events', 'pointage_salaires', 'restopro_jours', 'restopro_meta', 'pos_jours', 'pos_commandes', 'pos_carte', 'pos_meta', 'sop_acces', 'suppressions', 'suppressions_dernier', 'pos_staff', 'ft_fiches', 'ft_config', 'hc_config', 'hc_releves', 'hc_dlc', 'hc_entretien', 'pl_semaines', 'pl_config', 'rh_dossiers', 'modifs', 'st_config', 'st_articles', 'st_stock', 'st_mouvements', 'st_inventaires', 'st_ventes', 'st_fournisseurs', 'st_bc', 'st_receptions', 'st_paiements', 'rh_fiches', 'rh_checklists'];
async function bk_download(btn){
  const label = btn ? btn.textContent : '';
  const out = { type:'sauvegarde-allo-sushi', creeLe:au_nowISO(), projet:firebaseConfig.projectId, collections:{} };
  const counts = [];
  try{
    for(let i = 0; i < BK_COLS.length; i++){
      const c = BK_COLS[i];
      if(btn) btn.textContent = `💾 ${i + 1}/${BK_COLS.length}…`;
      let snap;
      try{ snap = await db.collection(c).get({ source:'server' }); }
      catch(e){ if(c.startsWith('pos_')){ counts.push(`${c} : non lu`); continue; } throw e; }   // caisse maison : règles peut-être pas encore publiées
      out.collections[c] = {};
      snap.docs.forEach(d=>{ out.collections[c][d.id] = d.data(); });
      counts.push(`${c} : ${snap.size}`);
    }
  }catch(e){ if(btn) btn.textContent = label; alert("Sauvegarde interrompue : " + au_errMsg(e)); return; }
  const blob = new Blob([JSON.stringify(out)], { type:'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `sauvegarde-allo-sushi-${todayISO()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href), 5000);
  if(btn) btn.textContent = label;
  alert("Sauvegarde téléchargée ✅\n\n" + counts.join('\n'));
}

let uu_unsub = null;
function uu_subscribeUsers(){
  if(uu_unsub) return;
  uu_unsub = appUsersCol.onSnapshot(snap=>{
    usersCache = snap.docs.map(d=>({ id:d.id, ...d.data() }));
    uu_render();
    // Si notre propre compte a été modifié (retrait admin, permissions), on met à jour la session
    if(session){
      const me = usersCache.find(u=>u.id===session.username);
      if(me){
        session.isAdmin = !!me.isAdmin;
        session.permissions = me.permissions || {};
        buildModuleTabs();
        renderUserChip();
        if(!session.isAdmin && document.getElementById('module-users').classList.contains('active')) showModule('home');
      }
    }
  });
}

function uu_fillNewEmp(){ // liste des employés du formulaire « Nouvel utilisateur »
  const el = document.getElementById('nu-emp'); if(!el || typeof pt_codes !== 'function') return;
  const cur = el.value;
  el.innerHTML = '<option value="">— Aucun employé —</option>' + pt_activeCodes().map(c=>`<option value="${c}">${esc(pt_label(c))} (code ${c})</option>`).join('');
  el.value = cur;
}
function uu_empSelect(u){
  const codes = (typeof pt_activeCodes === 'function') ? pt_activeCodes() : [];
  const cur = (u.empCode === undefined || u.empCode === null || u.empCode === '') ? '' : String(u.empCode);
  const opts = ['<option value="">— Aucun employé —</option>'].concat(codes.map(c=>`<option value="${c}" ${String(c) === cur ? 'selected' : ''}>${esc(pt_label(c))} (code ${c})</option>`));
  if(cur && !codes.map(String).includes(cur)) opts.push(`<option value="${esc(cur)}" selected>Code ${esc(cur)}</option>`);
  return `<div style="padding:2px 0 8px;"><div style="font-size:12px;color:var(--ink-muted);">Employé correspondant (pointage) — nécessaire pour « Ma fiche de paie »</div>
    <select class="pa-emp" onchange="uu_setEmp('${u.id}', this.value)">${opts.join('')}</select></div>`;
}
async function uu_setEmp(userId, v){
  const code = v === '' ? null : Number(v);
  await appUsersCol.doc(userId).set({ empCode: code }, { merge:true });
}
var uu_pwShown = {}, uu_pwTimers = {};
function uu_viewPassword(userId){
  if(uu_pwTimers[userId]){ clearTimeout(uu_pwTimers[userId]); delete uu_pwTimers[userId]; }
  if(uu_pwShown[userId]){ delete uu_pwShown[userId]; }
  else {
    uu_pwShown[userId] = true;
    uu_pwTimers[userId] = setTimeout(function(){ delete uu_pwShown[userId]; delete uu_pwTimers[userId]; uu_render(); }, 10000);
  }
  uu_render();
}
function uu_depPermRows(u, perms){
  if(!u.isAdmin && !perms.depenses) return '';   // sous-réglages sans effet tant que « Dépenses » n’est pas coché
  const row = (ic, lab, key, on, dis)=>`<div class="perm-row"><span>${ic} ${lab}</span><label class="switch"><input type="checkbox" ${on?'checked':''} ${dis?'disabled':''} onchange="uu_togglePerm('${u.id}','${key}',this.checked)"><span class="slider"></span></label></div>`;
  return row('💵','Dépenses : saisie du solde réel','soldeReel',perms.soldeReel!==false,u.isAdmin) + row('🔎','Dépenses : vérification / écart','verification',perms.verification!==false,u.isAdmin);
}
function uu_render(){
  const el = document.getElementById('users-list');
  if(!el) return;
  au_renderAdminBox(el);
  el.innerHTML = usersCache.slice().sort((a,b)=>a.id.localeCompare(b.id)).map(u=>{
    const perms = u.permissions || {};
    const permRows = MODULE_DEFS.map(m=>`
      <div class="perm-row">
        <span>${m.ic} ${m.label}</span>
        <label class="switch">
          <input type="checkbox" ${perms[m.key]?'checked':''} ${(u.isAdmin && m.key !== 'paie')?'disabled':''}
            onchange="uu_togglePerm('${u.id}','${m.key}',this.checked)">
          <span class="slider"></span>
        </label>
      </div>` + (m.key === 'paie' ? uu_empSelect(u) : '') + (m.key === 'depenses' ? uu_depPermRows(u, perms) : '') + (m.key === 'caisse' ? `<div class="perm-row"><span>↳ Caisse : accès limité (début de caisse, sorties, retenu)</span><label class="switch"><input type="checkbox" ${perms.caisseLim?'checked':''} ${u.isAdmin?'disabled':''} onchange="uu_togglePerm('${u.id}','caisseLim',this.checked)"><span class="slider"></span></label></div>` : '')).join('');
    return `<div class="user-card">
      <div class="uh">
        <div class="uname">${esc(u.username||u.id)}${u.isAdmin?'<span class="badge-admin">Admin</span>':''}${uu_employeDe(u)}</div>
        <div style="display:flex;gap:6px;">
          ${au_statusBadge(u)}
          <button class="btn ghost small b-neutral" onclick="uu_resetPassword('${u.id}')">${au_accessLabel(u)}</button>
          <button class="btn rust small b-neutral" onclick="uu_deleteUser('${u.id}')">🗑️</button>
        </div>
      </div>
      <div class="perm-row">
        <span>Administrateur</span>
        <label class="switch"><input type="checkbox" ${u.isAdmin?'checked':''} onchange="uu_toggleAdmin('${u.id}',this.checked)"><span class="slider"></span></label>
      </div>
      ${permRows}
    </div>`;
  }).join('') || `<div class="empty-state">Aucun utilisateur.</div>`;
}

function esc(s){ return (s||'').toString().replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function uid(){ return Math.random().toString(36).slice(2,10); }
function toLocalISO(d){
  const y = d.getFullYear();
  const m = String(d.getMonth()+1).padStart(2,'0');
  const day = String(d.getDate()).padStart(2,'0');
  return `${y}-${m}-${day}`;
}
function todayISO(){ return toLocalISO(new Date()); }
function prevDateStr(dateStr){
  const d = new Date(dateStr+'T00:00:00');
  d.setDate(d.getDate()-1);
  return toLocalISO(d);
}
function fmtDateShort(iso){
  if(!iso) return '—';
  const d = new Date(iso+'T00:00:00');
  return d.toLocaleDateString('fr-FR',{day:'2-digit', month:'2-digit', year:'numeric'});
}
let activeModule = 'home';
function showModule(name){
  if(name!=='home' && name!=='users' && !hasAccess(name)) name = 'home';
  if(name==='users' && !(session && session.isAdmin)) name = 'home';
  if(name==='dettes' && !hasDettesAccess()) name = 'home';
  const modEl = (n)=>document.getElementById('module-' + n);
  if(!modEl(name)) name = 'home'; // module inexistant (ex. ancienne rubrique supprimée)
  const prevMod = activeModule;
  activeModule = name;
  document.querySelectorAll('.module').forEach(m=>m.classList.remove('active'));
  modEl(name).classList.add('active');
  document.querySelectorAll('#module-tabs button').forEach(b=>{
    b.classList.toggle('active', b.getAttribute('data-mod')===name);
  });
  if(name==='home') renderHome();
  if(name==='sopstock' && typeof ss_show==='function') ss_show();
  if(name==='users'){ if(typeof pt_start==='function') pt_start(); uu_render(); uu_fillNewEmp(); }
  if(name==='caisse'){ if(typeof ca_startSync==='function') ca_startSync(); if(typeof ca_render==='function') ca_render(); }
  if(name==='depenses'){ if(typeof dp_start==='function') dp_start(); if(typeof dp_render==='function') dp_render(); }
  if(name==='pointage'){ if(typeof pt_start==='function') pt_start(); if(typeof pt_render==='function') pt_render(); }
  if(name==='restopro'){ if(typeof rp_start==='function') rp_start(); }
  if(name==='fiches'){ if(typeof ft_start==='function') ft_start(); }
  if(name==='haccp'){ if(typeof hc_start==='function') hc_start(); }
  if(name==='planning'){ if(typeof pl_start==='function') pl_start(); }
  if(name==='dossiers'){ if(typeof rh_start==='function') rh_start(); }
  if(name==='rentab'){ if(typeof rb_start==='function') rb_start(); }
  if(name==='stocks'){ if(typeof sk_start==='function') sk_start(); }
  if(name==='achats'){ if(typeof ac_start==='function') ac_start(); }
  if(name==='caissemaison'){ if(typeof cm_start==='function') cm_start(); }
  if(name==='dettes'){ if(typeof dt_start==='function') dt_start(); if(typeof dt_render==='function') dt_render(); }
  if(name==='paie'){ if(pa_live()){ if(typeof pt_start==='function') pt_start(); } else pa_fetch(); if(typeof pa_render==='function') pa_render(); }
}

document.getElementById('today-label').textContent =
  new Date().toLocaleDateString('fr-FR',{weekday:'long', day:'numeric', month:'long', year:'numeric'});


/* ---- Suppression tracée (14/12/2026) ----
   Hors administrateur, les règles n'acceptent une suppression (Caisse, Dépenses, Pointage) que si elle est notée,
   dans le même envoi, dans « suppressions » : collection, document, copie de ce qui est supprimé, compte, nom, heure du serveur.
   suppressions_dernier/{collection~document} permet aux règles de retrouver cette note. Seul l'administrateur lit l'historique. */
async function sup_del(ref){
  if(session && session.isAdmin) return ref.delete();
  let avant = null;
  try{ const s = await ref.get(); avant = s.exists ? (s.data() || {}) : null; }catch(e){ console.warn('sup_del lecture', e); }
  const FV = firebase.firestore.FieldValue, col = ref.parent.id, id = ref.id, j = db.collection('suppressions').doc(), b = db.batch();
  b.set(j, { col, doc:id, avant, par:(session && session.username) || '', qui:currentUser || (session && session.displayName) || '', le:FV.serverTimestamp() });
  b.set(db.collection('suppressions_dernier').doc(col + '~' + id), { ref:j.id, le:FV.serverTimestamp() });
  b.delete(ref);
  return b.commit();
}
