/* Allo Sushi — Caisse maison : garde l'écran de l'application dans la tablette.
   Réseau d'abord (toujours la dernière version du PC) ; si le PC ne répond pas, on affiche la copie gardée. Les appels /api ne passent jamais par ici. */
const CACHE = 'caisse-v2';
const FICHIERS = ['./', 'index.html', 'style.css', 'icone.svg', 'logo.png', 'manifest.webmanifest', 'vendor/qrcode.js', 'js/i18n.js', 'js/base.js', 'js/salle.js', 'js/commande.js', 'js/cuisine.js', 'js/gerant.js', 'js/tresorerie.js', 'js/gestion.js', 'js/rh.js', 'js/accueil.js', 'client.html', 'js/client.js'];
self.addEventListener('install', (e)=>{ e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FICHIERS)).then(()=>self.skipWaiting())); });
self.addEventListener('activate', (e)=>{ e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x !== CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim())); });
self.addEventListener('fetch', (e)=>{
  const u = new URL(e.request.url);
  if(e.request.method !== 'GET' || u.pathname.includes('/api/') || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r=>{ const copie = r.clone(); caches.open(CACHE).then(c=>c.put(e.request, copie)); return r; })
    .catch(()=>caches.match(e.request).then(r=>r || caches.match('index.html'))));
});
