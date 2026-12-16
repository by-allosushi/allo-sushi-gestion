/* Allo Sushi Gestion — socle commun : Firebase, compteur de lectures, mise à jour automatique (repris tel quel de index.html) */
/* ==================== SOCLE COMMUN (partagé par les modules) ==================== */
const firebaseConfig = {
  apiKey: "AIzaSyAy-IYGVxejJI9uN_qJDGcY0of-vY6AwIg",
  authDomain: "allo-sushi-project.firebaseapp.com",
  projectId: "allo-sushi-project",
  storageBucket: "allo-sushi-project.firebasestorage.app",
  messagingSenderId: "1063110034519",
  appId: "1:1063110034519:web:6bd3892757bb9ab3f9cf12"
};
/* Dans le logiciel installable (mode intégré), chaque employé garde sa propre connexion Firebase sur l'appareil (window.GESTION_APP) */
const FB_APP = firebase.initializeApp(firebaseConfig, window.GESTION_APP || '[DEFAULT]');
const db = FB_APP.firestore();
const auth = FB_APP.auth();
try{ db.enablePersistence({ synchronizeTabs:true }).catch(e=>console.warn('Cache Firestore indisponible', e && e.code)); }catch(e){}   // lectures déjà faites gardées dans l'appareil : au rechargement, seuls les documents modifiés sont relus

/* ===== Mesure des lectures Firestore (compteur par appareil, envoyé dans « diag_lectures ») ===== */
const RD = { c:{}, day:'', dirty:false, id:'', err:'', patched:false };
const rd_today = ()=>{ const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
function rd_off(){ try{ return !!(ck_cfg && ck_cfg.settings && ck_cfg.settings.diagOff); }catch(e){ return false; } }
function rd_label(){ try{ const t = window.innerWidth >= 700 ? 'Tablette' : 'Téléphone'; const who = (typeof ck_who !== 'undefined' && ck_who) ? ck_empName(ck_who) : ((session && session.username) || ''); return t + (who ? ' · ' + who : ''); }catch(e){ return 'Appareil'; } }
try{
  RD.id = localStorage.getItem('rd-dev') || ''; if(!RD.id){ RD.id = Math.random().toString(36).slice(2, 8); localStorage.setItem('rd-dev', RD.id); }
  const s = JSON.parse(localStorage.getItem('rd-cnt') || 'null'); if(s && s.day){ RD.day = s.day; RD.c = s.c || {}; RD.dirty = Object.keys(RD.c).length > 0; }
}catch(e){ if(!RD.id) RD.id = 'x' + Math.random().toString(36).slice(2, 6); }
function rd_save(){ try{ localStorage.setItem('rd-cnt', JSON.stringify({ day:RD.day, c:RD.c })); }catch(e){} }
function rd_flush(){
  if(!RD.dirty || rd_off() || !RD.day) return Promise.resolve();
  const p = { day:RD.day, dev:RD.id, label:rd_label(), c:Object.assign({}, RD.c), at:new Date().toISOString() };
  RD.dirty = false;
  return db.collection('diag_lectures').doc(p.day + '_' + RD.id).set(p).then(()=>{ RD.err = ''; }).catch(e=>{ RD.dirty = true; RD.err = (e && e.code) || 'erreur'; });
}
function rd_add(col, n){
  if(!col || col === 'diag_lectures' || !(n > 0) || rd_off()) return;
  const t = rd_today(); if(RD.day !== t){ if(RD.day) rd_flush(); RD.day = t; RD.c = {}; }
  RD.c[col] = (RD.c[col] || 0) + n; RD.dirty = true; rd_save();
}
try{
  const F = firebase.firestore, Q = F.Query && F.Query.prototype, D = F.DocumentReference && F.DocumentReference.prototype;
  const colOf = (d)=>{ try{ return d.ref.parent.id; }catch(e){ return ''; } };
  const cnt = (s, first)=>{ try{
    if(s.metadata && (s.metadata.hasPendingWrites || s.metadata.fromCache)) return;
    if('docs' in s){ const docs = first ? s.docs : s.docChanges().map(c=>c.doc), by = {}; docs.forEach(d=>{ const c = colOf(d); if(c) by[c] = (by[c] || 0) + 1; }); Object.keys(by).forEach(c=>rd_add(c, by[c])); }
    else rd_add(colOf(s), 1);
  }catch(e){} };
  const wrapSnap = (proto)=>{ const o = proto && proto.onSnapshot; if(!o) return false; proto.onSnapshot = function(){
    const a = Array.prototype.slice.call(arguments), i = a.findIndex(x=>typeof x === 'function');
    if(i >= 0){ const f = a[i]; let first = true; a[i] = function(s){ cnt(s, first); first = false; return f.apply(this, arguments); }; }
    else { const j = a.findIndex(x=>x && typeof x === 'object' && typeof x.next === 'function'); if(j >= 0){ const ob = a[j]; let first = true; a[j] = Object.assign({}, ob, { next(s){ cnt(s, first); first = false; return ob.next(s); } }); } }
    return o.apply(this, a); }; return true; };
  const wrapGet = (proto)=>{ const o = proto && proto.get; if(!o) return false; proto.get = function(){ const p = o.apply(this, arguments); try{ p.then(s=>cnt(s, true)).catch(()=>{}); }catch(e){} return p; }; return true; };
  RD.patched = wrapSnap(Q) && wrapSnap(D) && wrapGet(Q) && wrapGet(D);
}catch(e){ console.warn('Compteur de lectures indisponible', e); }
setInterval(()=>{ rd_flush(); }, 900000);
document.addEventListener('visibilitychange', ()=>{ if(document.hidden) rd_flush(); });
window.addEventListener('pagehide', ()=>{ rd_flush(); });

/* ===== Version de l'application : rechargement automatique quand un nouveau fichier est en ligne (aucune lecture Firestore) ===== */
/* APP_VERSION est déclarée dans index.html (le contrôle de mise à jour la lit dans ce fichier). */
let vr_busy = false, vr_last = 0;
async function vr_check(force){
  if(vr_busy || window.GESTION_INTEGRE) return;   // logiciel installable : mis à jour par son Setup
  try{
    if(!force){
      if(Date.now() - vr_last < 300000) return;
      if(typeof session !== 'undefined' && session && session.isAdmin) return;   // l'administratrice n'est jamais interrompue en pleine saisie
      if(typeof activeModule !== 'undefined' && activeModule === 'sopstock' && typeof ss_typing === 'function' && ss_typing()) return;
    }
    if(typeof ck_ob !== 'undefined' && Object.keys(ck_ob).length) return;   // saisie en attente d'envoi
    vr_busy = true; vr_last = Date.now();
    const r = await fetch(location.pathname + '?_c=' + Date.now(), { cache:'no-store' }); if(!r.ok) return;
    const m = (await r.text()).match(new RegExp("APP_VERSION = '" + "([0-9a-z-]+)'"));
    if(!m || m[1] === APP_VERSION) return;
    let tried = ''; try{ tried = sessionStorage.getItem('av-try') || ''; }catch(e){}
    if(tried === m[1]) return;   // évite toute boucle si le fichier en cache n'est pas encore à jour
    try{ sessionStorage.setItem('av-try', m[1]); }catch(e){}
    const q = location.search.replace(/([?&])_v=[^&]*&?/g, '$1').replace(/[?&]$/, '');
    location.replace(location.pathname + (q ? q + '&' : '?') + '_v=' + m[1] + location.hash);
  }catch(e){}finally{ vr_busy = false; }
}
setTimeout(()=>vr_check(true), 1500);
document.addEventListener('visibilitychange', ()=>{ if(!document.hidden) vr_check(); });
setInterval(()=>vr_check(), 1800000);

const USER_KEY = 'allosushi-user';
let currentUser = '';
function askUserName(){ /* obsolète : l'utilisateur est désormais défini via la connexion */ }

