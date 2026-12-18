'use strict';
/* Petits outils partagés par tous les modules du serveur. */
const crypto = require('crypto');

class ErreurMetier extends Error { constructor(msg, code){ super(msg); this.code = code || 400; } }
const err = (m, c)=>{ throw new ErreurMetier(m, c); };
const nowISO = ()=>new Date().toISOString();
const rid = (n)=>crypto.randomBytes(n || 6).toString('hex');
const entier = (v)=>{ const n = Math.round(Number(v)); return isFinite(n) ? n : 0; };
const txt = (v, max)=>String(v == null ? '' : v).trim().slice(0, max || 200);
const pad = (n)=>String(n).padStart(2, '0');
const isoLocal = (d)=>d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const heure = (iso)=>{ const d = new Date(iso); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const money = (n)=>entier(n).toLocaleString('fr-FR').replace(/\s/g, ' ') + ' DA';
const hashPin = (pin, sel)=>crypto.scryptSync(String(pin), sel, 32).toString('hex');
/* « 14:30 » -> minutes depuis minuit */
const minutesHHMM = (s)=>{ const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const telPropre = (t)=>txt(t, 20).replace(/[\s.\-]/g, '');
const idTemps = (p)=>(p || '') + Date.now().toString(36) + rid(2);

module.exports = { ErreurMetier, err, nowISO, rid, entier, txt, pad, isoLocal, heure, money, hashPin, minutesHHMM, telPropre, idTemps };
