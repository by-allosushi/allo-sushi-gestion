/* App de gestion : ouverture sans internet.
   - Pages et fichiers de l'app (même site) : réseau d'abord (toujours la dernière version), copie gardée ;
     sans réponse en 4 s ou sans internet → la copie gardée.
   - Bibliothèques externes à version fixe (Firebase, polices, Excel) : copie gardée d'abord.
   - Les données (Firestore, connexion Google) ne passent PAS par ici : Firebase garde lui-même ses données
     dans l'appareil et renvoie les saisies faites hors ligne au retour de la connexion. */
const CACHE = 'gestion-v1';
const EXTERNES = /^https:\/\/(www\.gstatic\.com\/firebasejs\/|fonts\.googleapis\.com\/|fonts\.gstatic\.com\/|cdn\.jsdelivr\.net\/npm\/xlsx@)/;

self.addEventListener('install', (e)=>{
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll(['./', './index.html']).catch(()=>{})));
});
self.addEventListener('activate', (e)=>{
  e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('gestion-') && k !== CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});

function garder(req, rep){
  // la page elle-même est gardée sous un seul nom (les ?_v=… de mise à jour ne font pas de copies en plus)
  const cle = req.mode === 'navigate' ? './index.html' : req;
  if(rep && (rep.ok || rep.type === 'opaque')){ const copie = rep.clone(); caches.open(CACHE).then(c=>c.put(cle, copie)); }
  return rep;
}
function reseauDabord(req){
  return new Promise((ok)=>{
    let fini = false;
    const secours = ()=>(req.mode === 'navigate' ? caches.match('./index.html') : caches.match(req));
    const minuteur = setTimeout(()=>{ secours().then(r=>{ if(r && !fini){ fini = true; ok(r); } }); }, 4000);
    fetch(req).then(rep=>{ garder(req, rep); if(!fini){ fini = true; clearTimeout(minuteur); ok(rep); } })
      .catch(()=>secours().then(r=>{ if(!fini){ fini = true; clearTimeout(minuteur); ok(r || Response.error()); } }));
  });
}

self.addEventListener('fetch', (e)=>{
  const req = e.request;
  if(req.method !== 'GET') return;
  const u = new URL(req.url);
  if(u.origin === self.location.origin){
    const base = self.registration.scope;
    if(!req.url.startsWith(base) || u.pathname.includes('/caisse-pc/')) return;   // la caisse a son propre fonctionnement
    if(u.searchParams.has('_c')) return;   // vérification de nouvelle version : toujours le vrai serveur
    e.respondWith(reseauDabord(req));
    return;
  }
  if(EXTERNES.test(req.url)){
    e.respondWith(caches.match(req).then(r=>r || fetch(req).then(rep=>garder(req, rep))));
  }
});
