'use strict';
/* Disque en mémoire pour la démo (rien n'est écrit nulle part). */
const F = new Map();
const err = (p)=>{ const e = new Error('ENOENT: ' + p); e.code = 'ENOENT'; return e; };
module.exports = {
  __F:F,
  existsSync:(p)=>F.has(p),
  readFileSync:(p, enc)=>{ if(!F.has(p)) throw err(p); const v = F.get(p); return enc ? String(v) : v; },
  readFile:(p, cb)=>{ F.has(p) ? cb(null, F.get(p)) : cb(err(p)); },
  writeFileSync:(p, d)=>{ F.set(p, d); },
  appendFileSync:(p, d)=>{ F.set(p, (F.get(p) || '') + d); },
  mkdirSync(){}, rmSync(p){ F.delete(p); }, unlinkSync(p){ F.delete(p); },
  renameSync(a, b){ if(F.has(a)){ F.set(b, F.get(a)); F.delete(a); } },
  copyFileSync(a, b){ F.set(b, F.get(a)); },
  readdirSync:(d)=>[...F.keys()].filter(k=>k.startsWith(d + '/')).map(k=>k.slice(d.length + 1)).filter(k=>!k.includes('/')),
  statSync:(p)=>({ size:String(F.get(p) || '').length, mtimeMs:Date.now(), isDirectory:()=>false }),
  statfsSync:()=>({ bavail:5e6, bsize:4096, blocks:1e7 }),
  openSync:()=>1, closeSync(){}, fsyncSync(){}, writeSync(){}
};
