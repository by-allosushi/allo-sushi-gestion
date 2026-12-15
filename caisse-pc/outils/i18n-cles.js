/* Liste les textes T('…') de l'écran qui n'ont pas encore de traduction dans public/js/i18n.js. Lancer depuis caisse-pc : node outils/i18n-cles.js */
const fs=require('fs'), path=require('path'); process.chdir(path.join(__dirname, '..')); const set=new Set();
for(const f of fs.readdirSync('public/js').filter(f=>f.endsWith('.js')&&!['i18n.js','client.js'].includes(f))){
  const s=fs.readFileSync('public/js/'+f,'utf8');
  for(const m of s.matchAll(/\bT\('((?:[^'\\]|\\.)*)'/g)) set.add(m[1].replace(/\\'/g,"'"));
  for(const m of s.matchAll(/\b(?:t|tc):'((?:[^'\\]|\\.)*)'/g)) set.add(m[1].replace(/\\'/g,"'"));
  for(const m of s.matchAll(/\['\w+', '[^']*', '((?:[^'\\]|\\.)*)'\]/g)) set.add(m[1].replace(/\\'/g,"'"));
  for(const m of s.matchAll(/rapides:\[([^\]]*)\]/g)) for(const x of m[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)) set.add(x[1]);
  for(const m of s.matchAll(/\{ carre:'Carrée'[^}]*\}|\{ tablette:'[^}]*\}/g)) for(const x of m[0].matchAll(/:'((?:[^'\\]|\\.)*)'/g)) set.add(x[1].replace(/\\'/g,"'"));
}
const C=require(path.join(__dirname, '..', 'serveur', 'constantes'));
for(const v of Object.values(C.DROITS)) set.add(v); for(const v of Object.values(C.ROLES)) set.add(v.nom); for(const v of Object.values(C.ALLERGENES)) set.add(v);
for(const v of Object.values(C.MODES)) set.add(v); for(const o of [C.TYPES,C.NATURES,C.SOURCES]) for(const v of Object.values(o)) set.add(typeof v==='string'?v:v.nom||'');
const all=[...set].filter(x=>x&&!/^\s*$/.test(x)).sort();
const I = (new Function('window', fs.readFileSync('public/js/i18n.js','utf8') + ';return window.I18N;'))({});
const manque = all.map(k=>k.replace(/\\'/g, "'")).filter(k=>!(k in I.ar) && !/^[\d\s+\-—A]*$/.test(k));
console.log(all.length + ' textes, ' + manque.length + ' sans traduction :'); manque.forEach(k=>console.log('  ' + k));
