'use strict';
/* Allo Sushi — Caisse maison : stockage local résistant aux coupures de courant.
   - etat.json      : photo complète des données (réécrite de temps en temps, par fichier temporaire puis renommage)
   - journal.jsonl  : chaque modification ajoutée à la fin, écrite sur le disque tout de suite (fsync)
   Au démarrage : on relit la photo, puis on rejoue le journal. Une ligne coupée par une panne est ignorée.
   Une modification = { t:'set', c:'collection', id, v:objet } ou { t:'del', c, id }. */
const fs = require('fs');
const path = require('path');

class Stockage {
  constructor(dossier){
    this.dossier = dossier;
    fs.mkdirSync(dossier, { recursive:true });
    this.fEtat = path.join(dossier, 'etat.json');
    this.fJournal = path.join(dossier, 'journal.jsonl');
    this.data = {};
    this.nJournal = 0;
    this.charger();
    this.fd = fs.openSync(this.fJournal, 'a');
  }

  charger(){
    for(const f of [this.fEtat, this.fEtat + '.tmp']){
      // .tmp : photo complète écrite juste avant une panne, si le renommage n'a pas eu lieu
      if(f.endsWith('.tmp') && Object.keys(this.data).length) break;
      try{ const t = fs.readFileSync(f, 'utf8'); if(t.trim()) this.data = JSON.parse(t); }catch(e){ if(e.code !== 'ENOENT') console.error('Photo illisible', f, e.message); }
    }
    let lignes = [];
    try{ lignes = fs.readFileSync(this.fJournal, 'utf8').split('\n'); }catch(e){ if(e.code !== 'ENOENT') throw e; }
    let ok = 0, ko = 0;
    for(const l of lignes){
      if(!l.trim()) continue;
      try{ this.appliquer(JSON.parse(l)); ok++; }catch(e){ ko++; }
    }
    this.nJournal = ok;
    if(ko) console.warn(ko + ' ligne(s) du journal ignorée(s) (coupure pendant l\'écriture)');
  }

  appliquer(m){
    if(!m || !m.c) return;
    const col = this.data[m.c] || (this.data[m.c] = {});
    if(m.t === 'set') col[m.id] = m.v;
    else if(m.t === 'del') delete col[m.id];
  }

  col(c){ return this.data[c] || (this.data[c] = {}); }
  get(c, id){ const x = this.col(c)[id]; return x === undefined ? null : x; }
  liste(c){ return Object.values(this.col(c)); }

  ecrire(mods){
    if(!Array.isArray(mods)) mods = [mods];
    const txt = mods.map(m=>JSON.stringify(m)).join('\n') + '\n';
    fs.writeSync(this.fd, txt);
    try{ fs.fsyncSync(this.fd); }catch(e){}
    for(const m of mods) this.appliquer(m);
    this.nJournal += mods.length;
    if(this.nJournal > 3000) this.compacter();
  }
  set(c, id, v){ this.ecrire({ t:'set', c, id, v }); return v; }
  del(c, id){ this.ecrire({ t:'del', c, id }); }

  /* Réécrit la photo complète et vide le journal */
  compacter(){
    const tmp = this.fEtat + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    fs.writeSync(fd, JSON.stringify(this.data));
    try{ fs.fsyncSync(fd); }catch(e){}
    fs.closeSync(fd);
    fs.renameSync(tmp, this.fEtat);
    fs.closeSync(this.fd);
    this.fd = fs.openSync(this.fJournal, 'w');
    try{ fs.fsyncSync(this.fd); }catch(e){}
    this.nJournal = 0;
  }

  /* Copie de sécurité datée (une par jour, gardée 30 jours) */
  copieDuJour(jour){
    const dir = path.join(this.dossier, 'copies');
    fs.mkdirSync(dir, { recursive:true });
    const f = path.join(dir, 'etat-' + jour + '.json');
    fs.writeFileSync(f, JSON.stringify(this.data));
    const vieux = fs.readdirSync(dir).filter(x=>/^etat-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort();
    while(vieux.length > 30) fs.unlinkSync(path.join(dir, vieux.shift()));
  }

  /* Restauration d'une sauvegarde : l'état actuel est gardé à côté avant d'être remplacé */
  remplacer(data){
    if(!data || typeof data !== 'object' || !data.cfg) throw new Error('Sauvegarde illisible');
    const d = new Date().toISOString().replace(/[:.]/g, '-');
    fs.writeFileSync(path.join(this.dossier, 'avant-restauration-' + d + '.json'), JSON.stringify(this.data));
    this.data = data;
    this.compacter();
  }
  fermer(){ try{ this.compacter(); fs.closeSync(this.fd); }catch(e){} }
}

module.exports = { Stockage };
