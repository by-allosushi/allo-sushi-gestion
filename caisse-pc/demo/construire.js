'use strict';
/* Fabrique demo/caisse-demo.html : une seule page où la vraie caisse tourne dans le navigateur.
   node construire.js [dossier node_modules contenant esbuild, path-browserify, events, buffer] */
const fs = require('fs'), path = require('path');
const MODS = process.argv[2] || path.join(__dirname, 'node_modules');
const esbuild = require(path.join(MODS, 'esbuild'));
const ICI = __dirname, PUB = path.join(ICI, '..', 'public');
const lire = (f)=>fs.readFileSync(path.join(PUB, f), 'utf8');

const shim = (n)=>path.join(ICI, 'shims', n + '.js');
const r = esbuild.buildSync({
  entryPoints:[path.join(ICI, 'entree.js')], bundle:true, write:false, platform:'browser', format:'iife', target:'es2020', minify:true,
  nodePaths:[MODS], alias:{ fs:shim('fs'), crypto:shim('crypto'), os:shim('os'), net:shim('net'), child_process:shim('child_process'), http:shim('http'), path:'path-browserify' },
  banner:{ js:'var __dirname="/caisse/serveur";var process={env:{},platform:"browser",cwd:function(){return"/"},nextTick:function(f){setTimeout(f,0)},on:function(){},exit:function(){}};' },
  inject:[path.join(ICI, 'shims', 'globaux.js')]
});
const serveur = r.outputFiles[0].text;

const sansScript = (t)=>t.replace(/<\/script/gi, '<\\/script');
let base = lire('js/base.js')
  .replace("if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(()=>{});", '')
  .replace("location.href = 'client.html'; }", "window.parent.demoAller('tablette', window.DEMO_ID); }")
  .replace("location.replace('client.html'); return;", "window.parent.demoAller('tablette', window.DEMO_ID); return;")
  .replace(/'caisse-' \+ k/g, "'caisse-' + (window.DEMO_ID || '') + k");
if(base.includes('navigator.serviceWorker.register') || !base.includes("demoAller('tablette', window.DEMO_ID); }") || !base.includes("demoAller('tablette', window.DEMO_ID); return;")) throw new Error('base.js : remplacements démo impossibles');
const appJs = [lire('vendor/qrcode.js'), lire('js/i18n.js'), base, lire('js/salle.js'), lire('js/commande.js'), lire('js/cuisine.js'), lire('js/gerant.js'), lire('js/gestion.js')].join('\n;\n');
const clientJs = lire('js/client.js').replace("|| '';\nconst S = {", "|| window.DEMO_QR || '';\nconst S = {").replace("location.href = '/';", "window.parent.demoAller('caisse', window.DEMO_ID);").replace(/'caisse-' \+ k/g, "'caisse-' + (window.DEMO_ID || '') + k");
if(!/window\.DEMO_QR/.test(clientJs)) throw new Error('client.js : remplacement DEMO_QR impossible');
const extraireStyle = (h)=>(h.match(/<style>([\s\S]*?)<\/style>/) || [])[1] || '';
const extraireScript = (h)=>(h.match(/<script>([\s\S]*?)<\/script>/) || [])[1] || '';
const pages = {
  app:{ css:lire('style.css'), corps:'<div id="app"></div>', js:appJs + '\n;demarrer();' },
  client:{ css:extraireStyle(lire('client.html')), corps:'<div id="app"></div>', js:clientJs },
  tv:{ css:extraireStyle(lire('tv.html')), corps:lire('tv.html').match(/<body>([\s\S]*?)<script>/)[1], js:extraireScript(lire('tv.html')) },
  ecran:{ css:extraireStyle(lire('ecran.html')), corps:'<div id="app"></div>', js:extraireScript(lire('ecran.html')) }
};
const logo = 'data:image/png;base64,' + fs.readFileSync(path.join(PUB, 'logo.png')).toString('base64');
for(const k of Object.keys(pages)) for(const c of ['css', 'corps', 'js']) pages[k][c] = pages[k][c].split("'/logo.png'").join(JSON.stringify(logo)).split('"/logo.png"').join('"' + logo + '"');
const fetchDemo = fs.readFileSync(path.join(ICI, 'fetch-demo.js'), 'utf8');
let html = fs.readFileSync(path.join(ICI, 'modele.html'), 'utf8')
  .replace('/*SERVEUR*/', ()=>'globalThis.DEMO_LOGO=' + JSON.stringify(logo) + ';\n' + sansScript(serveur))
  .replace('/*PAGES*/', ()=>'const PAGES=' + sansScript(JSON.stringify(pages)) + ';const FETCH_DEMO=' + sansScript(JSON.stringify(fetchDemo)) + ';')
  .replace(/LOGO_DATA/g, logo);
fs.writeFileSync(path.join(ICI, 'caisse-demo.html'), html);
console.log('demo/caisse-demo.html', Math.round(html.length / 1024) + ' Ko');
