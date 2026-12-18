'use strict';
/* Outils système : sauvegarde sur clé USB (18), place sur le disque. */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

function ps(cmd){
  return new Promise((ok)=>{
    if(process.platform !== 'win32') return ok('');
    execFile('powershell.exe', ['-NoProfile', '-Command', cmd], { timeout:20000, windowsHide:true }, (e, out)=>ok(e ? '' : String(out)));
  });
}

/* Clés USB et disques amovibles branchés */
async function lecteursAmovibles(){
  if(process.env.CAISSE_USB_TEST) return [{ lettre:process.env.CAISSE_USB_TEST, nom:'TEST', libre:1e9 }];
  const out = await ps('Get-CimInstance Win32_LogicalDisk -Filter "DriveType=2" | Select-Object DeviceID,VolumeName,FreeSpace | ConvertTo-Json -Compress');
  if(!out.trim()) return [];
  let l; try{ l = JSON.parse(out); }catch(e){ return []; }
  if(!Array.isArray(l)) l = [l];
  return l.map(d=>({ lettre:d.DeviceID, nom:d.VolumeName || 'Clé USB', libre:Number(d.FreeSpace) || 0 }));
}

function copierDossier(src, dst){
  if(!fs.existsSync(src)) return 0;
  fs.mkdirSync(dst, { recursive:true });
  let n = 0;
  for(const f of fs.readdirSync(src)){
    const a = path.join(src, f), b = path.join(dst, f);
    if(fs.statSync(a).isDirectory()) n += copierDossier(a, b);
    else { fs.copyFileSync(a, b); n++; }
  }
  return n;
}

/* Copie complète des données (photo à l'instant + photos des plats) dans X:\AlloSushi-sauvegardes\AAAA-MM-JJ_HHhMM */
async function sauvegarderSur(store, lettre){
  const l = (await lecteursAmovibles()).find(d=>d.lettre === lettre);
  if(!l) throw new Error('Clé USB introuvable : branchez-la puis réessayez');
  const d = new Date(), p2 = (n)=>String(n).padStart(2, '0');
  const nom = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + '_' + p2(d.getHours()) + 'h' + p2(d.getMinutes());
  const racine = process.env.CAISSE_USB_TEST ? path.join(lettre, 'AlloSushi-sauvegardes') : lettre + '\\AlloSushi-sauvegardes';
  const dir = path.join(racine, nom);
  fs.mkdirSync(dir, { recursive:true });
  fs.writeFileSync(path.join(dir, 'etat.json'), JSON.stringify(store.data));
  const photos = copierDossier(path.join(store.dossier, 'photos'), path.join(dir, 'photos'));
  fs.writeFileSync(path.join(dir, 'LISEZMOI.txt'), 'Sauvegarde de la caisse Allo Sushi du ' + d.toLocaleString('fr-FR') + '.\r\n' +
    'Pour la remettre : Gestion > Sauvegarde > Restaurer depuis une clé USB, ou copier etat.json dans C:\\AlloSushi\\caisse\\donnees (caisse arrêtée).\r\n');
  // on garde les 30 dernières sauvegardes sur la clé
  const vieux = fs.readdirSync(racine).filter(x=>/^\d{4}-\d{2}-\d{2}_/.test(x)).sort();
  while(vieux.length > 30){ fs.rmSync(path.join(racine, vieux.shift()), { recursive:true, force:true }); }
  return { dossier:dir, photos, taille:fs.statSync(path.join(dir, 'etat.json')).size };
}

/* Copie automatique dans un dossier fixe (2e partition du disque, ex. D:\AlloSushi-sauvegardes) : toutes les heures et à chaque clôture.
   On garde les 30 jours (une copie par heure le jour même, la dernière de chaque jour avant). */
function sauvegarderDans(store, racine){
  if(!racine || !path.isAbsolute(racine)) throw new Error('Dossier de sauvegarde invalide');
  if(path.resolve(racine).toLowerCase().startsWith(path.resolve(store.dossier).toLowerCase())) throw new Error('Choisissez un dossier sur l\'autre partition, pas dans les données');
  const d = new Date(), p2 = (n)=>String(n).padStart(2, '0');
  const nom = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + '_' + p2(d.getHours()) + 'h' + p2(d.getMinutes());
  const dir = path.join(racine, nom);
  fs.mkdirSync(dir, { recursive:true });
  fs.writeFileSync(path.join(dir, 'etat.json'), JSON.stringify(store.data));
  copierDossier(path.join(store.dossier, 'photos'), path.join(dir, 'photos'));
  const tous = fs.readdirSync(racine).filter(x=>/^\d{4}-\d{2}-\d{2}_/.test(x)).sort();
  const auj = nom.slice(0, 10), garder = new Set(), parJour = {};
  for(const x of tous){ if(x.slice(0, 10) === auj) garder.add(x); else parJour[x.slice(0, 10)] = x; }
  Object.keys(parJour).sort().slice(-30).forEach(j=>garder.add(parJour[j]));
  for(const x of tous) if(!garder.has(x)) fs.rmSync(path.join(racine, x), { recursive:true, force:true });
  return { dossier:dir, le:d.toISOString() };
}

/* Sauvegardes trouvées sur une clé (pour restaurer) */
async function sauvegardesSur(lettre){
  const racine = process.env.CAISSE_USB_TEST ? path.join(lettre, 'AlloSushi-sauvegardes') : lettre + '\\AlloSushi-sauvegardes';
  try{ return fs.readdirSync(racine).filter(x=>/^\d{4}-\d{2}-\d{2}_/.test(x)).sort().reverse().map(n=>({ nom:n, dossier:path.join(racine, n) })); }catch(e){ return []; }
}

function placeDisque(dossier){
  try{ const s = fs.statfsSync(dossier); return { libre:s.bavail * s.bsize, total:s.blocks * s.bsize }; }catch(e){ return null; }
}

module.exports = { sauvegarderDans, lecteursAmovibles, sauvegarderSur, sauvegardesSur, placeDisque, copierDossier };
