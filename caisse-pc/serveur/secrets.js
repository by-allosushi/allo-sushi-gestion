'use strict';
/* Allo Sushi — Caisse maison : codes secrets de la caisse (lot 1).
   Le mot de passe du compte Firebase de la caisse n'est plus gardé dans les données (etat.json, journal.jsonl),
   donc plus dans les sauvegardes (copies du jour, 2e partition, clé USB) ni dans l'action « sauvegarde ».
   Il est gardé à part, dans donnees/secrets.json, que les sauvegardes ne copient jamais.
   Après une restauration sur un autre PC, le gérant le retape une fois dans Réglages › Synchronisation. */
const fs = require('fs');
const path = require('path');

class Secrets {
  constructor(dossier){ this.f = path.join(dossier, 'secrets.json'); }
  lire(){ try{ const o = JSON.parse(fs.readFileSync(this.f, 'utf8')); return o && typeof o === 'object' ? o : {}; }catch(e){ return {}; } }
  get(k){ return this.lire()[k] || ''; }
  set(k, v){
    const o = this.lire();
    if(v) o[k] = String(v); else delete o[k];
    const tmp = this.f + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(o), { mode:0o600 });
    fs.renameSync(tmp, this.f);
  }
}

/* Retire le mot de passe Firebase d'un objet de données complet (photo etat.json ou copie) ; renvoie true s'il y en avait un */
function retirerMotdepasse(data){
  const s = data && data.cfg && data.cfg.general && data.cfg.general.sync;
  if(!s || !s.motdepasse) return false;
  delete s.motdepasse;
  return true;
}

module.exports = { Secrets, retirerMotdepasse };
