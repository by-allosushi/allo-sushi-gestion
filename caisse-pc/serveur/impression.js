'use strict';
/* Allo Sushi — Caisse maison : impression ESC/POS sur imprimante réseau (Xprinter XP-A260M, port 9100).
   Les impressions passent par une file d'attente : si l'imprimante est éteinte ou débranchée,
   le bon est gardé et réessayé toutes les 5 secondes (il n'est jamais perdu). */
const net = require('net');

const ESC = 0x1b, GS = 0x1d;
const CP = {   // caractères Windows-1252 hors Latin-1
  '€':0x80, '‚':0x82, 'ƒ':0x83, '„':0x84, '…':0x85, '†':0x86, '‡':0x87, 'ˆ':0x88, '‰':0x89, 'Š':0x8a, '‹':0x8b, 'Œ':0x8c, 'Ž':0x8e,
  '‘':0x91, '’':0x92, '“':0x93, '”':0x94, '•':0x95, '–':0x96, '—':0x97, '˜':0x98, '™':0x99, 'š':0x9a, '›':0x9b, 'œ':0x9c, 'ž':0x9e, 'Ÿ':0x9f
};

/* Texte → octets Windows-1252 (l'arabe n'est pas imprimable en mode texte : remplacé par « ? ») */
function encoder(txt){
  const out = [];
  for(const ch of String(txt)){
    const c = ch.codePointAt(0);
    if(c < 0x80 || (c >= 0xa0 && c <= 0xff)) out.push(c);
    else if(CP[ch] !== undefined) out.push(CP[ch]);
    else if(c === 0x202f || c === 0x2009) out.push(0x20);   // espaces fines (format des nombres)
    else out.push(0x3f);
  }
  return Buffer.from(out);
}

class Bon {
  constructor(largeur){ this.l = largeur || 48; this.parts = [Buffer.from([ESC, 0x40, ESC, 0x74, 16])]; }   // init + page de code WPC1252
  raw(a){ this.parts.push(Buffer.from(a)); return this; }
  txt(t){ this.parts.push(encoder(t)); return this; }
  ln(t){ return this.txt((t || '') + '\n'); }
  align(a){ return this.raw([ESC, 0x61, a === 'c' ? 1 : a === 'r' ? 2 : 0]); }
  gras(on){ return this.raw([ESC, 0x45, on ? 1 : 0]); }
  taille(w, h){ this.w = w || 1; return this.raw([GS, 0x21, ((w - 1) << 4) | (h - 1)]); }
  inverse(on){ return this.raw([GS, 0x42, on ? 1 : 0]); }   // blanc sur noir
  /* Bandeau noir sur toute la largeur, texte centré (taille w × h) */
  bandeau(t, w, h){
    w = w || 2; h = h || 2;
    const L = Math.floor(this.l / w); t = String(t).slice(0, L);
    const g = Math.floor((L - t.length) / 2);
    return this.align('l').taille(w, h).gras(true).inverse(true).ln(' '.repeat(g) + t + ' '.repeat(L - g - t.length)).inverse(false).gras(false).taille(1, 1);
  }
  trait(c){ return this.ln((c || '-').repeat(this.l)); }
  /* Ligne gauche + droite alignées (ex. « 2 x Box 1600 .......... 3 200 DA ») */
  lr(g, d, larg){
    const L = larg || this.l; g = String(g); d = String(d);
    if(g.length + d.length + 1 > L){
      const morceaux = couper(g, L - d.length - 1);
      for(let i = 0; i < morceaux.length - 1; i++) this.ln(morceaux[i]);
      g = morceaux[morceaux.length - 1];
    }
    return this.ln(g + ' '.repeat(Math.max(1, L - g.length - d.length)) + d);
  }
  bloc(t, larg){ for(const m of couper(String(t), larg || this.l)) this.ln(m); return this; }
  avance(n){ return this.raw([ESC, 0x64, n || 3]); }
  couper(){ return this.raw([GS, 0x56, 0x42, 0x00]); }   // avance et coupe
  tiroir(){ return this.raw([ESC, 0x70, 0, 25, 250]); }   // impulsion tiroir-caisse (broche 2)
  /* Image noir et blanc (1 bit par point, lignes de ceil(w/8) octets) : GS v 0, par bandes de 256 lignes */
  image(bits, w, h){
    const lb = Math.ceil(w / 8);
    for(let y = 0; y < h; y += 256){
      const hh = Math.min(256, h - y);
      this.raw([GS, 0x76, 0x30, 0, lb & 0xff, lb >> 8, hh & 0xff, hh >> 8]);
      this.parts.push(bits.subarray(y * lb, (y + hh) * lb));
    }
    return this;
  }
  buffer(){ return Buffer.concat(this.parts); }
}

function couper(t, L){
  const res = []; let cur = '';
  for(const mot of String(t).split(/\s+/)){
    if(!mot) continue;
    if(!cur) cur = mot;
    else if(cur.length + 1 + mot.length <= L) cur += ' ' + mot;
    else { res.push(cur); cur = mot; }
    while(cur.length > L){ res.push(cur.slice(0, L)); cur = cur.slice(L); }
  }
  if(cur || !res.length) res.push(cur);
  return res;
}

function envoyer(ip, port, buf, delai){
  return new Promise((ok, ko)=>{
    const s = net.createConnection({ host:ip, port:port || 9100 });
    let fini = false;
    const fin = (e)=>{ if(fini) return; fini = true; s.destroy(); e ? ko(e) : ok(); };
    s.setTimeout(delai || 6000, ()=>fin(new Error('Imprimante injoignable (délai dépassé)')));
    s.on('error', e=>fin(e));
    s.on('connect', ()=>{ s.write(buf, ()=>{ s.end(); }); });
    s.on('close', ()=>fin());
  });
}

/* Imprimante Windows (USB) : envoi RAW par le pilote Windows (imprimer-windows.ps1) */
function envoyerWindows(nom, buf){
  const { execFile } = require('child_process');
  const fs = require('fs'), os = require('os'), path = require('path');
  return new Promise((ok, ko)=>{
    if(process.platform !== 'win32') return ko(new Error('Imprimante Windows : seulement sur le PC Windows'));
    const f = path.join(os.tmpdir(), 'allo-bon-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6) + '.bin');
    fs.writeFileSync(f, buf);
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'imprimer-windows.ps1'), '-Imprimante', nom, '-Fichier', f],
      { timeout:20000, windowsHide:true }, (e, out, errTxt)=>{
        try{ fs.unlinkSync(f); }catch(x){}
        if(e) return ko(new Error(String(errTxt || e.message).trim().split('\n')[0] || 'Impression Windows impossible'));
        ok();
      });
  });
}
function listerImprimantesWindows(){
  const { execFile } = require('child_process');
  return new Promise((ok)=>{
    if(process.platform !== 'win32') return ok([]);
    execFile('powershell.exe', ['-NoProfile', '-Command', 'Get-Printer | Select-Object -ExpandProperty Name'], { timeout:15000, windowsHide:true },
      (e, out)=>ok(e ? [] : String(out).split(/\r?\n/).map(x=>x.trim()).filter(Boolean)));
  });
}

/* Vérifie qu'une imprimante répond (réseau : connexion au port 9100 ; Windows : présente dans la liste) */
function verifier(imp){
  return new Promise((ok)=>{
    if(!imp) return ok({ ok:false, err:'Non réglée' });
    if(imp.type === 'windows'){
      return listerImprimantesWindows().then(l=>ok(l.includes(imp.nomWindows) ? { ok:true } : { ok:false, err:process.platform === 'win32' ? 'Introuvable dans Windows' : 'Seulement sous Windows' }));
    }
    if(!imp.ip) return ok({ ok:false, err:'Adresse manquante' });
    const s = net.createConnection({ host:imp.ip, port:imp.port || 9100 });
    const fin = (r)=>{ try{ s.destroy(); }catch(e){} ok(r); };
    s.setTimeout(2500, ()=>fin({ ok:false, err:'Ne répond pas' }));
    s.on('connect', ()=>fin({ ok:true }));
    s.on('error', (e)=>fin({ ok:false, err:e.code === 'ECONNREFUSED' ? 'Refusée' : 'Injoignable' }));
  });
}

class FileImpression {
  constructor(opts){
    this.getImprimante = opts.getImprimante;   // (id) → { ip, port } ou null
    this.onChange = opts.onChange || (()=>{});
    this.file = [];          // { id, imp, buf, titre, essais, err, cree }
    this.etat = {};          // id imprimante → { ok, err, le }
    this.encours = false;
    setInterval(()=>this.traiter(), 5000);
  }
  ajouter(impId, buf, titre){
    const job = { id:Date.now().toString(36) + Math.random().toString(36).slice(2, 6), imp:impId, buf, titre:titre || '', essais:0, err:'', cree:new Date().toISOString() };
    this.file.push(job);
    this.traiter();
    return job.id;
  }
  async traiter(){
    if(this.encours){ this.relancer = true; return; }
    this.encours = true; this.relancer = false;
    try{
      const bloquees = new Set();
      for(const job of this.file.slice()){
        if(bloquees.has(job.imp)) continue;          // garder l'ordre des bons sur une même imprimante
        const imp = this.getImprimante(job.imp);
        if(!imp || (imp.type === 'windows' ? !imp.nomWindows : !imp.ip)){ job.err = 'Imprimante non réglée'; bloquees.add(job.imp); continue; }
        try{
          if(job.buf && typeof job.buf.then === 'function') job.buf = await job.buf;   // bon rendu en image (arabe)
          if(!job.buf){ this.file.splice(this.file.indexOf(job), 1); continue; }
          if(imp.type === 'windows') await envoyerWindows(imp.nomWindows, job.buf);
          else await envoyer(imp.ip, imp.port, job.buf);
          this.file.splice(this.file.indexOf(job), 1);
          this.etat[job.imp] = { ok:true, err:'', le:new Date().toISOString() };
        }catch(e){
          if(job.buf && typeof job.buf.then === 'function') job.buf = null;
          job.essais++; job.err = e.message || String(e);
          this.etat[job.imp] = { ok:false, err:job.err, le:new Date().toISOString() };
          bloquees.add(job.imp);
        }
      }
    }finally{ this.encours = false; this.onChange(); if(this.relancer) setImmediate(()=>this.traiter()); }
  }
  enAttente(){ return this.file.map(j=>({ id:j.id, imp:j.imp, titre:j.titre, essais:j.essais, err:j.err, cree:j.cree })); }
  annuler(id){ const i = this.file.findIndex(j=>j.id === id); if(i >= 0) this.file.splice(i, 1); this.onChange(); }
}

module.exports = { couperTexte:couper, Bon, FileImpression, encoder, envoyer, couper, listerImprimantesWindows, verifier };
