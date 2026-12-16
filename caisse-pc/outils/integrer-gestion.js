'use strict';
/* Met l'app de gestion (dossier racine du dépôt : index.html, js/, css/, img/) DANS le logiciel :
   public/gestion/ — même code que l'app des téléphones (une seule source), sans aucun lien internet pour les fichiers
   (Firebase et Excel sont dans public/vendor/). Lancé avant les tests et avant la fabrication du Setup.
   node outils/integrer-gestion.js */
const fs = require('fs'), path = require('path');
const RACINE = path.join(__dirname, '..', '..'), DEST = path.join(__dirname, '..', 'public', 'gestion');
if(!fs.existsSync(path.join(RACINE, 'js', 'socle.js'))){ console.error('App de gestion introuvable dans', RACINE); process.exit(1); }
fs.rmSync(DEST, { recursive:true, force:true });
const copier = (de, vers)=>{
  fs.mkdirSync(vers, { recursive:true });
  for(const f of fs.readdirSync(de, { withFileTypes:true })){
    const a = path.join(de, f.name), b = path.join(vers, f.name);
    if(f.isDirectory()) copier(a, b); else fs.copyFileSync(a, b);
  }
};
for(const d of ['js', 'css', 'img']) if(fs.existsSync(path.join(RACINE, d))) copier(path.join(RACINE, d), path.join(DEST, d));
fs.copyFileSync(path.join(__dirname, 'gestion-integre.css'), path.join(DEST, 'integre.css'));

let h = fs.readFileSync(path.join(RACINE, 'index.html'), 'utf8');
const remplacer = (re, par, nom)=>{ if(!re.test(h)) throw new Error('index.html : « ' + nom + ' » introuvable'); h = h.replace(re, par); };
remplacer(/<script src="https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\/firebase-(app|auth|firestore)-compat\.js"><\/script>/g, (m, n)=>'<script src="../vendor/firebase/firebase-' + n + '-compat.js"></script>', 'Firebase');
remplacer(/<script async src="https:\/\/cdn\.jsdelivr\.net\/npm\/xlsx@[^"]+"><\/script>/, '<script async src="../vendor/xlsx.full.min.js"></script>', 'Excel');
h = h.replace(/<link[^>]+fonts\.googleapis\.com[^>]*>\s*/g, '').replace(/<link rel="preconnect"[^>]*>\s*/g, '');
remplacer(/(<link rel="stylesheet" href="css\/style\.css[^"]*">)/, '$1\n<link rel="stylesheet" href="integre.css">', 'feuille de style');
// réglages du mode intégré, lus par socle.js et connexion.js : un « compte » Firebase gardé par employé du logiciel (?u=), rubrique demandée (?m=)
remplacer(/(<script>\s*const APP_VERSION)/, '<script>\nwindow.GESTION_INTEGRE = true;\n(function(){ const q = new URLSearchParams(location.search); window.GESTION_APP = \'u-\' + (q.get(\'u\') || \'poste\'); window.GESTION_MODULE = q.get(\'m\') || \'home\'; })();\n</script>\n$1', 'APP_VERSION');
h = h.replace(/if\('serviceWorker' in navigator[^\n]*\n/, '');
fs.writeFileSync(path.join(DEST, 'index.html'), h);
console.log('App de gestion intégrée dans public/gestion (' + fs.readdirSync(path.join(DEST, 'js')).length + ' modules)');
