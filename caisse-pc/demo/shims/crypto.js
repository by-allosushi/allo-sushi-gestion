'use strict';
const { Buffer } = require('buffer');
function randomBytes(n){ const b = Buffer.alloc(n); crypto.getRandomValues(b);
  const ts = b.toString.bind(b); b.toString = (e, ...r)=>e === 'base64url' ? ts('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : ts(e, ...r);
  return b; }
/* « scrypt » de démo : un simple brassage (les codes ne protègent rien ici) */
function scryptSync(pin, sel, len){
  const s = String(pin) + '|' + String(sel); const out = Buffer.alloc(len); let h = 2166136261;
  for(let r = 0; r < len; r++){ for(let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i) + r; h = Math.imul(h, 16777619) >>> 0; } out[r] = h & 255; }
  return out;
}
module.exports = { randomBytes, scryptSync };
