'use strict';
/* Allo Sushi — Caisse v2 : socle de l'écran (état, appels au PC de caisse, direct, fenêtres, traduction, sons). */

/* ---------- petits outils ---------- */
const $ = (s, r)=>(r || document).querySelector(s);
const $$ = (s, r)=>[...(r || document).querySelectorAll(s)];
const esc = (s)=>String(s == null ? '' : s).replace(/[&<>"']/g, c=>({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const nb = (n)=>Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/\s/g, ' ');
const money = (n)=>'<bdi>' + nb(n) + '</bdi> ' + T('DA');
const moneyTxt = (n)=>nb(n) + ' ' + T('DA');
const num = (v)=>{ const n = Math.round(Number(String(v == null ? '' : v).replace(/\s/g, '').replace(',', '.'))); return isFinite(n) ? n : 0; };
const pad2 = (n)=>String(n).padStart(2, '0');
const hhmm = (iso)=>{ if(!iso) return ''; const d = new Date(iso); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
const minDepuis = (iso)=>iso ? Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000)) : 0;
const mmss = (iso)=>{ const s = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000)); return pad2(Math.floor(s / 60)) + ':' + pad2(s % 60); };
const jourFr = (j)=>{ const p = String(j || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : (j || ''); };
const aujourdhui = ()=>{ const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
const ls = { get:(k, d)=>{ try{ const v = localStorage.getItem('caisse-' + k); return v == null ? d : JSON.parse(v); }catch(e){ return d; } }, set:(k, v)=>{ try{ localStorage.setItem('caisse-' + k, JSON.stringify(v)); }catch(e){} } };
/* lot 3 : identifiant de cet appareil, créé une fois ; le gérant le déclare Caisse 1, Caisse 2 ou aucune (Accueil › Cet appareil) */
const appareilId = ()=>{ let id = ls.get('appareilId', ''); if(!id){ id = 'ap-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); ls.set('appareilId', id); } return id; };
const nomCaisse = (k)=>k ? T((S.ref.CAISSES || {})[k] || k) : '';
const estTel = ()=>innerWidth <= 600;
const attr = (s)=>esc(s).replace(/`/g, '&#96;');

/* ---------- traduction : la langue vient de la fiche de l'employé (choisie par le gérant) ---------- */
let LANGUE = 'fr';
function T(fr, v){
  let s = (LANGUE !== 'fr' && window.I18N && I18N[LANGUE] && I18N[LANGUE][fr]) || fr;
  if(v) for(const k of Object.keys(v)) s = s.split('{' + k + '}').join(v[k]);
  return s;
}
/* Nom d'un plat / d'une catégorie dans la langue de l'employé */
const nomL = (x)=>!x ? '' : (LANGUE === 'ar' && x.nom_ar) ? x.nom_ar : (LANGUE === 'en' && x.nom_en) ? x.nom_en : x.nom;
function appliquerLangue(l){
  LANGUE = l || 'fr';
  document.documentElement.lang = LANGUE;
  document.documentElement.dir = LANGUE === 'ar' ? 'rtl' : 'ltr';
  document.body.classList.toggle('ar', LANGUE === 'ar');
}

/* ---------- état ---------- */
const S = {
  jeton:ls.get('jeton', ''), moi:null, cfg:null, carte:{ cats:[], arts:[] }, cmds:{}, staff:[], etat:null, ref:{}, service:null,
  resas:[], attente:[], livreurs:[], top:[], tableau:null,
  vue:ls.get('vue', ''), cmdId:null, joignable:true, accueil:null, cnx:{ staff:null, pin:'' }, ui:{}, appels:[]
};
const droit = (d)=>!!(S.moi && S.moi.droits && S.moi.droits[d]);
/* lot 2 : blocs d'information que le gérant a donnés à cet employé (le serveur n'envoie que ceux-là) */
const voit = (b)=>!!(S.moi && S.moi.lecture && S.moi.lecture[b]);
const estGerant = ()=>!!(S.moi && S.moi.role === 'admin');
const nomPoste = (id)=>{ const p = ((S.cfg && S.cfg.postes) || []).find(x=>x.id === id); return p ? (LANGUE === 'ar' && p.nom_ar ? p.nom_ar : p.nom) : (id || '—'); };
const artDe = (id)=>S.carte.arts.find(a=>a.id === id);
const posteArt = (a)=>{ if(!a) return ''; if(a.poste) return a.poste; const c = S.carte.cats.find(x=>x.id === a.cat); return c ? c.poste : ''; };
const roleNom = (r)=>T(({ admin:'Gérant', responsable:'Responsable', caissier:'Caissier', serveur:'Serveur', cuisine:'Cuisinier', epouse:'Épouse du gérant' })[r] || r);

/* ---------- messages ---------- */
function toast(msg, err){
  let t = $('#toast');
  if(!t){ t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(()=>{ t.hidden = true; }, err ? 4500 : 2200);
  if(err) son('erreur');
}

/* ---------- appels au PC de caisse ---------- */
async function api(nom, corps, opts){
  opts = opts || {};
  let r;
  try{
    r = await fetch('api/' + nom, { method:'POST', headers:{ 'Content-Type':'application/json', 'x-jeton':S.jeton || '' }, body:JSON.stringify(corps || {}) });
  }catch(e){
    joignable(false);
    throw new Error(T('PC de caisse injoignable (Wi-Fi ?)'));
  }
  joignable(true);
  let j = {}; try{ j = await r.json(); }catch(e){}
  if(r.status === 401 && !['connexion', 'premier-admin'].includes(nom)){ deconnecte(); throw new Error(T(j.erreur || 'Session expirée')); }
  if(!r.ok){
    const m = String(j.erreur || 'Erreur ' + r.status);
    if(m.startsWith('ACCORD:') && !opts.sansAccord){
      const accord = await demanderAccord(m.slice(7), opts.quoi);
      if(!accord) throw new Error('Annulé');
      return api(nom, Object.assign({}, corps, { accord }), Object.assign({}, opts, { sansAccord:true }));
    }
    const e = new Error(m.startsWith('ACCORD:') ? T('Accord refusé') : T(m)); e.code = m; throw e;   // lot 6 : le code (ACCORD:…) reste lisible pour les accords en chaîne
  }
  return j;
}
/* Même chose, avec message affiché ; met à jour la commande renvoyée */
async function act(nom, corps, ok, opts){
  try{
    const r = await api(nom, corps, opts);
    if(r && r.id && r.lignes) majCmd(r);
    if(r && r.cmd && r.cmd.id && r.cmd.lignes) majCmd(r.cmd);
    if(ok) toast(ok);
    return r || {};
  }catch(e){ if(e.message !== 'Annulé') toast(e.message, true); return null; }
}
function joignable(v){
  if(S.joignable === v) return;
  S.joignable = v;
  bandeaux();
}

/* ---------- direct (Server-Sent Events) ---------- */
let flux = null;
function ouvrirFlux(){
  if(flux) flux.close();
  flux = new EventSource('api/flux?jeton=' + encodeURIComponent(S.jeton));
  flux.addEventListener('open', ()=>{ joignable(true); if(flux.dejaOuvert) recharger(true); flux.dejaOuvert = true; });
  flux.addEventListener('error', ()=>{ joignable(false); });
  const on = (t, f)=>flux.addEventListener(t, (e)=>{ try{ f(JSON.parse(e.data)); }catch(x){ console.error(t, x); } });
  on('cmd', (c)=>majCmd(c, true));
  on('cmdSupprimee', (d)=>{ delete S.cmds[d.id]; rendreBientot(); });
  on('carte', (d)=>{ S.carte = d; rendreBientot(); });
  on('cfg', (d)=>{ S.cfg = d; rendreBientot(); });
  on('staff', (d)=>{ S.staff = d; });
  on('etat', (d)=>{ S.etat = d; bandeaux(); majPills(); });
  on('jour', ()=>recharger(true));
  on('service', (d)=>{ S.service = d; rendreBientot(); });
  on('resas', (d)=>{ S.resas = d.filter(r=>r.jour === (S.service && S.service.jour)); rendreBientot(); });
  on('attente', (d)=>{ S.attente = d; rendreBientot(); });
  on('livreurs', (d)=>{ S.livreurs = d; rendreBientot(); });
  on('recharger', ()=>location.reload());
  on('appel', (d)=>{ if(window.recevoirAppel) recevoirAppel(d); });
  on('appelClient', (d)=>{ if(window.recevoirAppelClient) recevoirAppelClient(d); });
  on('arrivee', (d)=>{ if(window.recevoirArrivee) recevoirArrivee(d); });
  on('envoi', (d)=>{ if(window.recevoirEnvoi) recevoirEnvoi(d); });
  on('alerte', (d)=>{ if(droit('livraison') || droit('encaisser')){ son('appel'); toast(d.texte, true); } });
  // lot 4 : temps d'attente annoncé (caisses, tablettes) et commandes en retard sur l'heure promise (passeur, responsable)
  on('delais', (d)=>{ S.delais = d; majPills(); rendreBientot(); });
  on('retard', (d)=>{ if(S.vue !== 'cuisine' || ['responsable', 'admin'].includes(S.moi.role)){ son('retard'); toast('⏰ ' + (d.type === 'salle' ? T('Table') + ' ' + d.table : '#' + d.num) + ' : ' + T('en retard sur l\'heure promise') + ' (' + hhmm(d.heure) + ')', true); } rendreBientot(); });
  on('remise', ()=>{ S.moi.argent = Object.assign({}, S.moi.argent, { remises:((S.moi.argent || {}).remises || 0) + 1 }); son('appel'); toast('💰 ' + T('Argent à confirmer'), false); if(S.ui) S.ui.argentCharge = false; rendreBientot(); });   // lot 8
  on('alerteGerant', (d)=>{ S.alertes = [d].concat((S.alertes || []).filter(a=>a.id !== d.id)); son('appel'); toast('⚠ ' + d.texte, true); rendreBientot(); });   // lot 3
  // lot 5 : bandeaux rouges des annulations et modifications après envoi ; liste « prêt tout de suite »
  on('alertesCuisine', (d)=>{
    const neuves = d.filter(a=>!(S.alertesCuisine || []).some(x=>x.id === a.id));
    S.alertesCuisine = d;
    if(neuves.length && (S.vue === 'cuisine' || S.vue === 'passe')){ son('retard'); if(S.vue === 'passe') toast('⛔ ' + neuves.map(a=>a.texte).join(' · '), true); }
    rendreBientot();
  });
  on('pretsDeSuite', (d)=>{ const plus = d.length > (S.pretsDeSuite || []).length; S.pretsDeSuite = d; if(plus && droit('commande') && S.vue !== 'cuisine'){ son('appel'); toast('⚡ ' + T('Plat prêt tout de suite à vendre')); } rendreBientot(); });
  on('avis', (d)=>{ if(voit('avis')) toast('⭐ ' + T('Avis') + ' ' + (d.table ? T('Table') + ' ' + d.table : '#' + d.num) + ' : ' + '★'.repeat(d.note)); });
}
function majCmd(c, duDirect){
  const avant = S.cmds[c.id];
  S.cmds[c.id] = c;
  if(window.surMajCmd) surMajCmd(c, avant, duDirect);
  rendreBientot();
}

/* ---------- sons et voix ---------- */
let audio = null;
function son(type){
  if(ls.get('muet', false)) return;
  try{
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const notes = { bon:[880, 1175], erreur:[300], appel:[660, 880, 1100], retard:[440, 330], ok:[1046] }[type] || [880];
    notes.forEach((f, i)=>{
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f; o.connect(g); g.connect(audio.destination);
      const t0 = audio.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.35, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.32);
      o.start(t0); o.stop(t0 + 0.35);
    });
  }catch(e){}
}
function parler(texte){
  try{
    if(!window.speechSynthesis || ls.get('voix', true) === false) return;
    const u = new SpeechSynthesisUtterance(texte);
    u.lang = { fr:'fr-FR', ar:'ar-SA', en:'en-US' }[LANGUE] || 'fr-FR';
    const v = speechSynthesis.getVoices().find(x=>x.lang && x.lang.startsWith(u.lang.slice(0, 2)));
    if(v) u.voice = v;
    u.rate = 1; speechSynthesis.speak(u);
  }catch(e){}
}
function vibrer(){ try{ navigator.vibrate && navigator.vibrate([200, 100, 200]); }catch(e){} }

/* ---------- fenêtres (empilables) ---------- */
const PILE = [];
function ouvrir(html, cls, opts){
  opts = opts || {};
  const v = document.createElement('div');
  v.className = 'voile';
  v.innerHTML = '<div class="modale ' + (cls || '') + '">' + html + '</div>';
  v.addEventListener('mousedown', (e)=>{ if(e.target === v && !opts.bloque) fermer(); });
  document.body.appendChild(v);
  const m = { v, opts, maj:opts.maj || null };
  PILE.push(m);
  setTimeout(()=>{ const f = v.querySelector('[autofocus]'); if(f) f.focus(); }, 40);
  return m;
}
function majModale(html, m){ m = m || PILE[PILE.length - 1]; if(!m) return; const box = m.v.querySelector('.modale'); const sc = (box.querySelector('.mb') || {}).scrollTop; box.innerHTML = html; const mb = box.querySelector('.mb'); if(mb && sc) mb.scrollTop = sc; }
function fermer(val){
  const m = PILE.pop(); if(!m) return;
  m.v.remove();
  if(m.opts.fin) m.opts.fin(val);
  rendreBientot();
}
function fermerTout(){ while(PILE.length) fermer(); }
const entete = (titre, sous)=>'<div class="mh"><div class="lig"><h2>' + titre + '</h2><button class="btn c sm" data-a="fermer">✕</button></div>' + (sous ? '<div class="mut">' + sous + '</div>' : '') + '</div>';

/* Question oui / non */
function confirmer(texte, oui, danger){
  return new Promise((ok)=>{
    ouvrir(entete(T('Confirmer')) + '<div class="mb"><p style="font-size:16px">' + texte + '</p></div><div class="mf"><button class="btn c g" data-a="fermer">' + T('Non') + '</button><button class="btn ' + (danger ? 'r' : 'n') + ' g f1" data-a="confirmerOui">' + (oui || T('Oui')) + '</button></div>',
      '', { fin:(v)=>ok(!!v) });
  });
}
/* Demander une raison (motif), avec des raisons toutes prêtes */
function demanderTexte(titre, opts){
  opts = opts || {};
  return new Promise((ok)=>{
    const rap = (opts.rapides || []).map(r=>'<span class="cat" data-a="texteRapide" data-v="' + attr(r) + '">' + esc(T(r)) + '</span>').join('');
    ouvrir(entete(titre, opts.sous) + '<div class="mb">' + (rap ? '<div class="cats" style="margin-bottom:10px">' + rap + '</div>' : '') +
      '<input id="dt-val" autofocus placeholder="' + attr(opts.placeholder || T('Raison')) + '" value="' + attr(opts.valeur || '') + '" ' + (opts.type ? 'type="' + opts.type + '" inputmode="numeric"' : '') + '></div>' +
      '<div class="mf"><button class="btn c g" data-a="fermer">' + T('Annuler') + '</button><button class="btn n g f1" data-a="texteOk">' + (opts.ok || T('Valider')) + '</button></div>',
      '', { fin:(v)=>ok(v == null ? null : v) });
  });
}

/* ---------- lot 6 : choisir un employé dans la liste (rattaché par son identifiant, jamais par le nom tapé) ---------- */
function choisirEmploye(titre, sous){
  return new Promise((ok)=>{
    const l = (S.staff || []).filter(st=>st.actif !== false);
    const memeNom = (st)=>l.filter(x=>x.nom.trim().toLowerCase() === st.nom.trim().toLowerCase()).length > 1;   // lot 7 : deux « Ali » se distinguent par leur code
    ouvrir(entete(titre, sous) + '<div class="mb"><div class="choix">' + l.map(st=>'<div class="ch" data-a="employeChoisi" data-v="' + attr(st.id) + '">' + esc(st.nom) + ' <span>' + roleNom(st.role) + (memeNom(st) ? ' · ' + (st.code ? T('code') + ' ' + esc(st.code) : esc(st.poste || st.id)) : '') + '</span></div>').join('') + '</div></div>',
      '', { fin:(v)=>ok(v || null) });
  });
}
/* ---------- accord d'un responsable (PIN) ---------- */
function demanderAccord(d, quoi){
  return new Promise((ok)=>{
    const ui = { staff:null, pin:'' };
    // lot 2 : « gerant » = accord du gérant seul ; lot 5 : « passeur » = tout employé (le serveur vérifie qui peut remplacer), « responsable » = responsable ou gérant
    const resp = S.staff.filter(s=>d === 'passeur' ? true : s.id !== (S.moi && S.moi.id) && (d === 'gerant' ? s.role === 'admin' : d === 'responsable' ? ['responsable', 'admin'].includes(s.role) : ((S.ref.DROITS_ROLES || {})[s.role] || []).includes(d)));
    if(resp.length === 1) ui.staff = resp[0].id;
    const titre = d === 'gerant' ? 'Accord du gérant' : d === 'passeur' ? 'Qui remplace le passeur ?' : 'Accord d\'un responsable';
    const dessin = ()=>entete('🔐 ' + T(titre), esc(S.moi.nom) + ' · <b>' + esc(d === 'gerant' ? T('Accord du gérant') : d === 'responsable' ? T('Remise validée par un responsable') : T((S.ref.DROITS || {})[d] || d)) + '</b>' + (quoi ? ' · ' + esc(quoi) : '')) +
      '<div class="mb"><p class="titre">' + T(d === 'passeur' ? 'Votre nom, puis votre code' : 'Responsable') + '</p><div class="cats">' +
      (resp.length ? resp.map(s=>'<span class="cat ' + (ui.staff === s.id ? 'on' : '') + '" data-a="accordQui" data-v="' + s.id + '">' + esc(s.nom) + ' · ' + roleNom(s.role) + '</span>').join('') : '<span class="mut">' + T('Personne d\'autre n\'a ce droit') + '</span>') + '</div>' +
      '<div class="points" style="margin:14px 0">' + [0, 1, 2, 3, 4, 5].slice(0, Math.max(4, ui.pin.length)).map(i=>'<i class="' + (i < ui.pin.length ? 'p' : '') + '"></i>').join('') + '</div>' +
      '<div class="pave" style="margin:0 auto">' + [1, 2, 3, 4, 5, 6, 7, 8, 9, '⌫', 0, '✓'].map(k=>'<div class="' + (k === '✓' ? 'ok' : '') + '" data-a="accordTouche" data-v="' + k + '">' + k + '</div>').join('') + '</div></div>';
    const m = ouvrir(dessin(), '', { fin:(v)=>ok(v || null) });
    m.ui = ui; m.redessiner = ()=>majModale(dessin(), m);
  });
}

/* ---------- actions générales (boutons data-a) ---------- */
const A = {};
/* lot 4 : détail du temps d'attente annoncé maintenant (calculé par le serveur de la caisse) */
A.voirDelais = async ()=>{
  try{ S.delais = await api('delai/actuel'); }catch(e){}
  const d = S.delais; if(!d) return;
  const ligne = (ic, t, m)=>'<div class="lig" style="font-size:18px;padding:6px 0"><span>' + ic + ' ' + esc(t) + '</span><b>' + m + ' min · ' + hhmm(new Date(Date.now() + m * 60000).toISOString()) + '</b></div>';
  ouvrir(entete('⏱ ' + T('Temps d\'attente annoncé maintenant'), T('Calculé par la caisse : plats en attente sur chaque poste, cuisiniers présents, priorité par canal, trajet de la zone.')) +
    '<div class="mb">' + ligne('🍽', T('Sur place'), d.minutesSalle) + ligne('🛍', T('À emporter'), d.minutesEmporter) + ligne('🛵', T('Livraison') + ' (' + T('sans zone') + ')', d.minutesLivraison) +
    (d.zones || []).map(z=>ligne('🛵', z.nom, z.minutes)).join('') + '</div>');
};
Object.assign(A, {
  fermer(){ fermer(); },
  employeChoisi(v){ fermer(v); },   // lot 6
  confirmerOui(){ fermer(true); },
  texteRapide(v){ const i = $('#dt-val'); if(i){ i.value = v; } A.texteOk(); },
  texteOk(){ const v = ($('#dt-val') || {}).value || ''; if(!v.trim()) return toast(T('Écrivez quelque chose'), true); fermer(v.trim()); },
  accordQui(v){ const m = PILE[PILE.length - 1]; m.ui.staff = v; m.redessiner(); },
  accordTouche(k){
    const m = PILE[PILE.length - 1], ui = m.ui;
    if(k === '⌫') ui.pin = ui.pin.slice(0, -1);
    else if(k === '✓'){ if(!ui.staff) return toast(T('Choisissez le responsable'), true); if(ui.pin.length < 4) return; return fermer({ staff:ui.staff, pin:ui.pin }); }
    else if(ui.pin.length < 6) ui.pin += k;
    m.redessiner();
  }
});
document.addEventListener('click', (e)=>{
  const el = e.target.closest('[data-a]'); if(!el) return;
  const f = A[el.dataset.a]; if(!f) return console.warn('Action inconnue', el.dataset.a);
  e.preventDefault();
  try{ const r = f(el.dataset.v, el, e); if(r && r.catch) r.catch(x=>toast(x.message, true)); }catch(x){ toast(x.message, true); console.error(x); }
});
document.addEventListener('wheel', (e)=>{ const n = e.target.closest && e.target.closest('.nav'); if(n && n.scrollWidth > n.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)){ n.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive:false });
document.addEventListener('input', (e)=>{ const el = e.target.closest('[data-i]'); if(el && A[el.dataset.i]) A[el.dataset.i](el.value, el, e); });
document.addEventListener('change', (e)=>{ const el = e.target.closest('[data-c]'); if(el && A[el.dataset.c]) A[el.dataset.c](el.type === 'checkbox' ? el.checked : el.value, el, e); });
document.addEventListener('keydown', (e)=>{
  if(e.key === 'Escape' && PILE.length){ fermer(); return; }
  if(e.key === 'Enter' && e.target.id === 'dt-val'){ A.texteOk(); return; }
  const m = PILE[PILE.length - 1];
  if(m && m.ui && 'pin' in m.ui && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)){
    if(/^\d$/.test(e.key)) A.accordTouche(e.key); else if(e.key === 'Backspace') A.accordTouche('⌫'); else if(e.key === 'Enter') A.accordTouche('✓');
    return;
  }
  if(!S.moi && S.cnx.staff && !PILE.length){
    if(/^\d$/.test(e.key)) A.pin(e.key); else if(e.key === 'Backspace') A.pin('⌫'); else if(e.key === 'Enter') A.pin('✓');
  }
});

/* ---------- vues et barre du haut ---------- */
const VUES = {};   // nom -> { ic, t, montre(), rendre() }
function vuesNav(){
  const ordre = {
    admin:['tableau', 'salle', 'comptoir', 'passe', 'bons', 'prets', 'cuisine', 'resas', 'clients', 'cloture', 'tresorerie', 'stock', 'qualite', 'rh', 'finances', 'gestion', 'gestionWeb'],
    responsable:['salle', 'comptoir', 'passe', 'bons', 'prets', 'cuisine', 'resas', 'tableau', 'clients', 'cloture', 'tresorerie', 'stock', 'qualite', 'rh', 'finances', 'gestionWeb'],
    caissier:['salle', 'comptoir', 'passe', 'bons', 'prets', 'resas', 'clients', 'cloture', 'tresorerie', 'stock', 'qualite', 'rh', 'finances', 'gestionWeb'],
    serveur:['salle', 'passe', 'bons', 'prets', 'resas', 'tresorerie', 'stock', 'qualite', 'rh', 'finances', 'gestionWeb'],
    cuisine:['cuisine', 'passe', 'tresorerie', 'stock', 'qualite', 'rh', 'finances', 'gestionWeb'],
    epouse:['tresorerie']   // lot 8 : confirme l'argent reçu pour le gérant
  }[S.moi.role] || ['salle'];
  ordre.unshift('accueil');   // 🏠 la fenêtre principale : vue globale de ses rubriques
  return ordre.filter(v=>VUES[v] && (!VUES[v].montre || VUES[v].montre()));
}
let rendreT = null;
function rendreBientot(){ clearTimeout(rendreT); rendreT = setTimeout(rendre, 50); }
function rendre(){
  clearTimeout(rendreT);
  for(const m of PILE) if(m.maj) majModale(m.maj(), m);
  if(!S.moi) return rendreConnexion();
  const nav = vuesNav();
  if(!S.vue || (!VUES[S.vue]) || (VUES[S.vue].montre && !VUES[S.vue].montre())) S.vue = nav[0];
  const V = VUES[S.vue];
  // garder le focus et le défilement pendant qu'on retrace
  const act = document.activeElement, focusId = act && act.id && act.closest('#app') ? act.id : null, sel = focusId && act.selectionStart;
  const scrolls = {}; $$('#app [data-scroll]').forEach(el=>{ scrolls[el.dataset.scroll] = el.scrollTop; });
  const navX = ($('#app .nav') || {}).scrollLeft || 0;   // la barre des rubriques défile si elles ne tiennent pas sur la largeur
  const actif = V.nav || S.vue;
  const kds = !!V.kds;
  document.body.classList.toggle('kds', kds);
  let corps;
  try{ corps = V.rendre(); }catch(e){ console.error(e); corps = '<div class="vide">' + esc(e.message) + '</div>'; }
  $('#app').innerHTML = '<div class="app avecbas">' + haut(nav, actif, V) + '<main class="' + (V.cls || '') + '">' + corps + '</main>' + bas(nav, actif) + '</div>';
  const navEl = $('#app .nav'); if(navEl){ navEl.scrollLeft = navX; const on = navEl.querySelector('a.on'); if(on){ const r = on.getBoundingClientRect(), n = navEl.getBoundingClientRect(); if(r.left < n.left || r.right > n.right) navEl.scrollLeft += r.left - n.left - 20; } }
  $$('#app [data-scroll]').forEach(el=>{ if(scrolls[el.dataset.scroll] != null) el.scrollTop = scrolls[el.dataset.scroll]; });
  if(focusId){ const el = document.getElementById(focusId); if(el){ el.focus(); try{ if(sel != null) el.setSelectionRange(sel, sel); }catch(e){} } }
  if(V.apres) V.apres();
  if(window.cadreGestion) cadreGestion();
  bandeaux();
}
function haut(nav, actif, V){
  const badge = (v)=>{ const n = VUES[v].badge ? VUES[v].badge() : 0; return n ? '<span class="n">' + n + '</span>' : ''; };
  const logo = (S.cfg.theme && S.cfg.theme.logo) || 'logo.png';
  return '<header class="haut"><div class="logo" data-a="vue" data-v="' + nav[0] + '"><img src="' + attr(logo) + '" alt=""><b>' + (V.kds ? esc(V.titreKds ? V.titreKds() : '') : 'ALLO <i>SUSHI</i>') + '</b></div>' +
    '<nav class="nav">' + (V.kds && V.enTete ? '<a data-a="vue" data-v="accueil" title="' + attr(T('Accueil')) + '">🏠</a>' + V.enTete() : nav.length > 1 ? nav.map(v=>'<a class="' + (v === actif ? 'on' : '') + '" data-a="vue" data-v="' + v + '">' + VUES[v].ic + ' <span class="t">' + T(VUES[v].t) + '</span>' + badge(v) + '</a>').join('') : (V.enTete ? V.enTete() : '')) + '</nav>' +
    '<div class="etats" id="pills">' + pills() + '</div>' +
    '<div class="user" data-a="menuMoi"><div class="av">' + esc((S.moi.nom || '?')[0]) + '</div><span>' + esc(S.moi.nom) + '<br><small style="color:#9b9ba3" id="horloge">' + hhmm(new Date().toISOString()) + '</small></span></div></header>';
}
function bas(nav, actif){
  if(nav.length < 2) return '';
  const lien = (v)=>'<a class="' + (v === actif ? 'on' : '') + '" data-a="vue" data-v="' + v + '"><b>' + VUES[v].ic + '</b>' + T(VUES[v].tc || VUES[v].t) + (VUES[v].badge && VUES[v].badge() ? ' (' + VUES[v].badge() + ')' : '') + '</a>';
  if(nav.length <= 5) return '<nav class="bas">' + nav.map(lien).join('') + '</nav>';
  const reste = nav.slice(4);
  return '<nav class="bas">' + nav.slice(0, 4).map(lien).join('') + '<a class="' + (reste.includes(actif) ? 'on' : '') + '" data-a="plusVues"><b>' + (reste.includes(actif) ? VUES[actif].ic : '☰') + '</b>' + (reste.includes(actif) ? T(VUES[actif].tc || VUES[actif].t) : T('Plus')) + '</a></nav>';
}
A.plusVues = ()=>{
  const reste = vuesNav().slice(4);
  ouvrir(entete(T('Plus')) + '<div class="mb"><div class="choix">' + reste.map(v=>'<div class="ch" data-a="vue" data-v="' + v + '">' + VUES[v].ic + ' ' + T(VUES[v].t) + (VUES[v].badge && VUES[v].badge() ? ' (' + VUES[v].badge() + ')' : '') + '</div>').join('') + '</div></div>');
};
function pills(){
  const e = S.etat || {}, out = [];
  if(S.moi.formation) out.push('<span class="pil form">🎓 ' + T('Formation') + '</span>');
  const t = S.tableau;
  if(t && t.pct != null) out.push('<span class="pil ok" title="' + T('Objectif du jour') + '">🎯 ' + T('Objectif') + ' ' + t.pct + ' %</span>');
  // lot 4 : temps d'attente annoncé maintenant, toujours visible pour prendre une commande
  const dl = S.delais;
  if(dl && droit('commande')) out.push('<span class="pil delais click" data-a="voirDelais" title="' + attr(T('Temps d\'attente annoncé maintenant')) + '">⏱ 🍽 ' + dl.minutesSalle + ' · 🛍 ' + dl.minutesEmporter + ' · 🛵 ' + dl.minutesLivraison + (dl.zones && dl.zones.length ? '+' : '') + ' min</span>');
  if(e.sync && e.sync.actif){
    if(e.sync.enLigne === false) out.push('<span class="pil att">⚠ ' + T('Hors ligne') + (e.sync.enAttente ? ' · ' + e.sync.enAttente + ' ' + T('en attente') : '') + '</span>');
    else out.push('<span class="pil ok cache-t">● ' + T('Internet') + '</span>');
  }
  const imps = (S.cfg.imprimantes || []);
  if(imps.length){
    const ko = imps.filter(i=>(e.impression && e.impression.etat && e.impression.etat[i.id] || {}).ok === false).length;
    const file = (e.impression && e.impression.file || []).length;
    out.push('<span class="pil ' + (ko ? 'ko' : 'ok') + ' cache-t' + (droit('reglages') ? ' click" data-a="vueGestion" data-v="imprimantes' : '') + '">🖨 ' + (imps.length - ko) + '/' + imps.length + (file ? ' · ' + file + ' ' + T('en attente') : '') + '</span>');
  }
  return out.join('');
}
function majPills(){ const p = $('#pills'); if(p && S.moi) p.innerHTML = pills(); }
function bandeaux(){
  let h = '';
  if(!S.joignable) h += '<div class="bandeau-haut ko">⚠ ' + T('PC de caisse injoignable : vérifiez le Wi-Fi et que le PC est allumé. Reconnexion automatique…') + '</div>';
  if(S.moi && S.moi.formation) h += '<div class="bandeau-haut form">🎓 ' + T('MODE FORMATION : rien ne part en cuisine, rien ne compte') + '</div>';
  let b = $('#bandeaux'); if(!b){ b = document.createElement('div'); b.id = 'bandeaux'; document.body.prepend(b); }
  if(b.innerHTML !== h) b.innerHTML = h;
  document.body.classList.toggle('avecbandeau', !!h);
}
setInterval(()=>{ const h = $('#horloge'); if(h) h.textContent = hhmm(new Date().toISOString()); if(S.moi && VUES[S.vue] && VUES[S.vue].chaqueSeconde) VUES[S.vue].chaqueSeconde(); }, 1000);
setInterval(()=>{ if(S.moi && VUES[S.vue] && VUES[S.vue].chaqueMinute) VUES[S.vue].chaqueMinute(); }, 30000);

Object.assign(A, {
  vue(v){ S.vue = v; ls.set('vue', v); S.cmdId = null; S.ui = {}; fermerTout(); rendre(); },
  vueGestion(onglet){ S.vue = 'gestion'; S.ui = { onglet }; rendre(); },
  menuMoi(){
    const theme = ls.get('theme', 'clair'), taille = ls.get('taille', 0);
    ouvrir(entete(esc(S.moi.nom), roleNom(S.moi.role)) + '<div class="mb">' +
      '<div class="ligne-chk"><span class="f1">' + T('Thème') + '</span><div class="cats"><span class="cat ' + (theme === 'clair' ? 'on' : '') + '" data-a="theme" data-v="clair">☀️ ' + T('Clair') + '</span><span class="cat ' + (theme === 'sombre' ? 'on' : '') + '" data-a="theme" data-v="sombre">🌙 ' + T('Sombre') + '</span></div></div>' +
      '<div class="ligne-chk"><span class="f1">' + T('Taille du texte') + '</span><div class="cats">' + ['A', 'A+', 'A++'].map((x, i)=>'<span class="cat ' + (taille === i ? 'on' : '') + '" data-a="taille" data-v="' + i + '">' + x + '</span>').join('') + '</div></div>' +
      '<div class="ligne-chk"><span class="f1">' + T('Son') + '</span><div class="cats"><span class="cat ' + (!ls.get('muet', false) ? 'on' : '') + '" data-a="muet" data-v="0">🔊</span><span class="cat ' + (ls.get('muet', false) ? 'on' : '') + '" data-a="muet" data-v="1">🔇</span></div></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="btn c" data-a="changerCode">🔑 ' + T('Changer mon code') + '</button>' +
      ((S.moi.taches || []).length || (S.moi.checklist || []).length ? '<button class="btn c" data-a="mesTaches">📋 ' + T('Mes tâches') + '</button>' : '') +
      (S.moi.role === 'admin' ? '<button class="btn vi" data-a="formationMoi">🎓 ' + (S.moi.formation ? T('Arrêter la formation') : T('Mode formation')) + '</button>' : '') +
      (droit('commande') ? '<button class="btn c" data-a="tabletteClient">📱 ' + T('Tablette client') + '</button>' : '') +
      (droit('encaisser') ? '<button class="btn c" data-a="ouvrirEcranClient">🖥 ' + T('Écran client') + '</button>' : '') +
      '<button class="btn c" data-a="ouvrirTV">📺 ' + T('Écran TV') + '</button>' +
      '<button class="btn c" data-a="ouvrirGestion">🌐 ' + T('App de gestion') + '</button>' +
      (S.moi.role === 'admin' && window.gPerso && !gPerso() ? '<button class="btn c" data-a="lierPerso">🔐 ' + T('Relier mon compte personnel') + '</button>' : '') +
      (/; wv\)/.test(navigator.userAgent) ? '<button class="btn c" data-a="changerCaisse">🔁 ' + T('Changer de caisse') + '</button>' : '') + '</div>' +
      '<p class="mut" style="margin-top:14px">' + T('Version') + ' ' + esc((S.etat || {}).version || '') + ((S.etat || {}).adresses ? ' · ' + T('Adresse') + ' : ' + S.etat.adresses.map(a=>'http://' + a + ':' + S.etat.port).join(' ') : '') + '</p></div>' +
      '<div class="mf"><button class="btn r g f1" data-a="deconnexion">⏻ ' + T('Se déconnecter') + '</button></div>');
  },
  theme(v){ ls.set('theme', v); appliquerApparence(); fermer(); A.menuMoi(); },
  taille(v){ ls.set('taille', Number(v)); appliquerApparence(); fermer(); A.menuMoi(); },
  muet(v){ ls.set('muet', v === '1'); fermer(); A.menuMoi(); },
  async formationMoi(){ const r = await act('formation', { actif:!S.moi.formation }); if(r){ fermer(); await recharger(); toast(S.moi.formation ? T('Mode formation activé') : T('Mode formation arrêté')); } },
  async deconnexion(){ try{ await api('deconnexion'); }catch(e){} fermerTout(); deconnecte(); },
  ouvrirTV(){ window.open('tv', '_blank'); },
  lierPerso(){ fermerTout(); S.vue = 'gestionWeb'; S.ui = { gLier:'perso' }; rendre(); },
  ouvrirGestion(){ fermerTout(); S.vue = ['stock', 'qualite', 'rh', 'finances'].find(r=>VUES[r].montre()) || 'gestionWeb'; S.ui = {}; rendre(); },
  changerCaisse(){ location.href = 'http://localhost/?changer=1'; },   // application Android : retour à la recherche de la caisse
  /* Cette tablette devient la tablette d'une table : les clients commandent eux-mêmes (33) */
  tabletteClient(){
    const tables = ((S.cfg.salle || {}).tables || []);
    ouvrir(entete('📱 ' + T('Tablette client'), T('Choisissez la table où la tablette sera posée')) + '<div class="mb"><div class="cats">' + tables.map(t=>'<span class="cat" data-a="tabletteTable" data-v="' + attr(t.id) + '">' + T('Table') + ' ' + esc(t.nom) + '</span>').join('') + '</div>' +
      '<p class="mut" style="margin-top:12px">' + T('Pour sortir du mode client : appui long (3 secondes) sur le logo, puis le code d\'un employé.') + '</p></div>');
  },
  async tabletteTable(t){ const r = await act('tablette/activer', { table:t }); if(r && r.jeton){ ls.set('jetonTablette', r.jeton); location.href = 'client.html'; } },
  ouvrirEcranClient(){ window.open('ecran?poste=' + encodeURIComponent(posteEcran()), 'ecranclient', 'popup'); }
});
const posteEcran = ()=>ls.get('posteEcran', 'caisse');
function appliquerApparence(){
  document.body.classList.toggle('sombre', ls.get('theme', 'clair') === 'sombre');
  document.body.classList.remove('t1', 't2');
  const t = ls.get('taille', 0); if(t) document.body.classList.add('t' + t);
}

/* ---------- démarrage, connexion ---------- */
async function demarrer(){
  appliquerApparence();
  if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(()=>{});
  if(ls.get('jetonTablette', '')){ location.replace('client.html'); return; }   // tablette posée sur une table
  if(S.jeton){ try{ await recharger(); ouvrirFlux(); apresConnexion(); return; }catch(e){ if(!S.jeton) return; } }
  await ecranConnexion();
}
async function recharger(silencieux){
  const d = await api('init');
  S.moi = d.moi; S.cfg = d.cfg; S.carte = d.carte; S.staff = d.staff; S.etat = d.etat; S.ref = d.ref; S.service = d.service;
  S.resas = d.resas; S.attente = d.attente; S.livreurs = d.livreurs; S.top = d.top; S.tableau = d.tableau; S.alertes = d.alertes || []; S.delais = d.delais || null;
  S.alertesCuisine = d.alertesCuisine || []; S.pretsDeSuite = d.pretsDeSuite || [];   // lot 5
  S.cmds = {}; for(const c of d.cmds) S.cmds[c.id] = c;
  appliquerLangue(S.moi.langue);
  if(!silencieux) S.ui = {};
  rendre();
}
function deconnecte(){
  S.jeton = ''; ls.set('jeton', ''); S.moi = null; if(flux){ flux.close(); flux = null; }
  if(window.oublierCadresGestion) oublierCadresGestion();
  appliquerLangue('fr');
  document.body.classList.remove('kds');
  fermerTout();
  ecranConnexion();
}
async function ecranConnexion(){
  S.cnx = { staff:null, pin:'' };
  try{ S.accueil = await api('accueil'); }catch(e){ S.accueil = null; }
  rendreConnexion();
  if(!S.accueil) setTimeout(()=>{ if(!S.moi) ecranConnexion(); }, 3000);
}
function rendreConnexion(){
  const a = S.accueil, C = S.cnx;
  const logo = (a && a.logo) || 'logo.png';
  let d = '';
  if(!a) d = '<div class="bloc" style="text-align:center">' + T('PC de caisse injoignable… nouvel essai dans 3 s') + '</div>';
  else if(a.aucunAdmin){
    d = '<div class="bloc" style="width:min(420px,100%)"><h2>' + T('Première mise en route') + '</h2><p class="mut">' + T('Créez le compte du gérant (administrateur).') + '</p>' +
      '<label class="l">' + T('Nom') + '</label><input id="pa-nom" value="Gérant"><label class="l">' + T('Code PIN (4 à 6 chiffres)') + '</label><input id="pa-pin" type="password" inputmode="numeric" maxlength="6">' +
      '<button class="btn r g p" style="margin-top:14px" data-a="premierAdmin">' + T('Créer et entrer') + '</button></div>';
  } else {
    const st = C.staff && a.staff.find(s=>s.id === C.staff);
    d = '<h2>' + (st ? esc(st.nom) : T('Qui êtes-vous ?')) + '</h2><div class="noms">' + a.staff.map(s=>'<div class="bloc ' + (s.id === C.staff ? 'on' : '') + '" data-a="choisirNom" data-v="' + s.id + '"><div class="av" style="' + (s.role === 'cuisine' ? 'background:#3F3F46' : '') + '">' + esc(s.nom[0]) + '</div><b style="font-size:14px">' + esc(s.nom) + '</b><div class="mut" style="font-size:12px">' + roleNom(s.role) + '</div></div>').join('') + '</div>';
    if(st) d += '<div class="points">' + [0, 1, 2, 3, 4, 5].slice(0, Math.max(4, C.pin.length)).map(i=>'<i class="' + (i < C.pin.length ? 'p' : '') + '"></i>').join('') + '</div>' +
      '<div class="pave">' + [1, 2, 3, 4, 5, 6, 7, 8, 9, '⌫', 0, '✓'].map(k=>'<div class="' + (k === '✓' ? 'ok' : '') + '" data-a="pin" data-v="' + k + '">' + k + '</div>').join('') + '</div>' +
      (st.role === 'admin' ? '<p style="text-align:center;margin-top:10px"><a class="mut" style="cursor:pointer;text-decoration:underline" data-a="codeOublie">' + T('Code oublié ?') + '</a></p>' : '');
  }
  const reprise = a && a.reprise && a.reprise.ouvertes && Date.now() - Date.parse(a.reprise.le) < 600000 ? '<span class="pil att">↻ ' + T('Caisse redémarrée') + ' ' + hhmm(a.reprise.le) + ' · ' + a.reprise.ouvertes + ' ' + T('commande(s) retrouvée(s)') + '</span>' : '';
  $('#app').innerHTML = '<div class="cnx"><div class="g"><img src="' + attr(logo) + '" alt=""><div style="font-size:15px;color:#bbb">' + esc((a && a.resto) || 'Allo Sushi') + ' · ' + T('Gestion') + '</div>' + reprise + '<div class="mut" style="color:#777">' + (a ? T('Version') + ' ' + esc(a.version) : '') + '</div></div><div class="d"><img src="' + attr(logo) + '" alt="" class="seul-tel" style="width:100px;border-radius:18px;background:#fff">' + d + '</div></div>';
}
Object.assign(A, {
  async premierAdmin(){
    try{ const r = await api('premier-admin', { nom:$('#pa-nom').value, pin:$('#pa-pin').value, appareil:navigator.userAgent.slice(0, 60), appareilId:appareilId() }); S.jeton = r.jeton; ls.set('jeton', r.jeton); await recharger(); ouvrirFlux(); apresConnexion(); }
    catch(e){ toast(e.message, true); }
  },
  choisirNom(id){ S.cnx = { staff:id, pin:'' }; rendreConnexion(); },
  async pin(k){
    const C = S.cnx; if(!C.staff) return;
    if(k === '⌫') C.pin = C.pin.slice(0, -1);
    else if(k === '✓'){
      if(C.pin.length < 4) return;
      try{
        const r = await api('connexion', { staff:C.staff, pin:C.pin, appareil:navigator.userAgent.slice(0, 60), appareilId:appareilId() });
        S.jeton = r.jeton; ls.set('jeton', r.jeton); S.vue = ''; await recharger(); S.vue = window.vueDepart ? vueDepart() : ''; ls.set('vue', S.vue); rendre(); ouvrirFlux(); apresConnexion(); return;
      }catch(e){ toast(e.message, true); C.pin = ''; }
    }
    else if(C.pin.length < 6) C.pin += k;
    rendreConnexion();
    if(C.pin.length === 6) A.pin('✓');
  }
});

/* Code admin oublié : vérifié par le compte administrateur de l'app de gestion (internet nécessaire) */
A.codeOublie = ()=>{
  ouvrir(entete('🔑 ' + T('Code oublié ?'), T('Seul le gérant peut refaire son code, avec son compte de gestion en ligne')) + '<div class="mb">' +
    champ('so-u', T('Nom d\'utilisateur de la gestion'), '', { ph:'ex. : soufyane' }) + champ('so-p', T('Mot de passe de la gestion'), '', { type:'password' }) +
    champ('so-pin', T('Nouveau code PIN (4 à 6 chiffres)'), '', { type:'password', ph:'••••' }) +
    '<p class="mut">' + T('Il faut internet pour cette vérification. Les employés qui oublient leur code demandent au gérant (RH › Accès).') + '</p></div>' +
    '<div class="mf"><button class="btn r g f1" data-a="codeOublieOk">' + T('Refaire mon code') + '</button></div>');
};
A.codeOublieOk = async ()=>{
  try{
    const r = await api('secours-admin', { utilisateur:v('so-u'), motdepasse:v('so-p'), pin:v('so-pin') });
    fermer(); toast(T('Code refait : entrez avec votre nouveau code')); S.cnx = { staff:r.id, pin:'' }; rendreConnexion();
  }catch(e){ toast(e.message, true); }
};
/* Après la connexion : code provisoire à changer, message du jour, ouverture du service */
async function apresConnexion(){
  if(S.moi.changerPin) await A.changerCode(true);
  if(window.checklistDebut) await checklistDebut();
  const mj = S.cfg.messageJour;
  if(mj && mj.texte && mj.jour === S.service.jour && ls.get('mj-vu-' + S.moi.id, '') !== mj.le){
    await new Promise((ok)=>ouvrir(entete('📢 ' + T('Message du jour'), esc(mj.par) + ' · ' + hhmm(mj.le)) + '<div class="mb"><p style="font-size:19px;font-weight:700;white-space:pre-wrap">' + esc(mj.texte) + '</p></div><div class="mf"><button class="btn r g f1" data-a="fermer">' + T('Bien reçu') + '</button></div>', '', { fin:ok }));
    ls.set('mj-vu-' + S.moi.id, mj.le);
  }
  // lot 3 : le fond de caisse se compte tiroir par tiroir, seulement sur un appareil qui est une caisse
  if(droit('encaisser') && S.moi.caisse && !(S.service.ouvertures || {})[S.moi.caisse] && !(S.service.comptes || {})[S.moi.caisse] && window.ouvrirService && S.moi.role !== 'cuisine') ouvrirService();
}
Object.assign(A, {
  changerCode(oblige){
    return new Promise((ok)=>{
      const ui = { etape:oblige === true ? 1 : 0, ancien:'', pin:'', pin2:'' };
      const champ = ()=>ui.etape === 0 ? 'ancien' : ui.etape === 1 ? 'pin' : 'pin2';
      const titre = ()=>ui.etape === 0 ? T('Votre code actuel') : ui.etape === 1 ? T('Choisissez votre nouveau code (4 à 6 chiffres)') : T('Retapez le nouveau code');
      const dessin = ()=>entete('🔑 ' + T('Mon code PIN'), oblige === true ? T('Le gérant vous a donné un code provisoire : choisissez le vôtre. Ne le donnez à personne.') : '') +
        '<div class="mb"><p style="text-align:center;font-weight:700">' + titre() + '</p><div class="points" style="margin:10px 0">' + [0, 1, 2, 3, 4, 5].slice(0, Math.max(4, ui[champ()].length)).map(i=>'<i class="' + (i < ui[champ()].length ? 'p' : '') + '"></i>').join('') + '</div>' +
        '<div class="pave" style="margin:0 auto">' + [1, 2, 3, 4, 5, 6, 7, 8, 9, '⌫', 0, '✓'].map(k=>'<div class="' + (k === '✓' ? 'ok' : '') + '" data-a="codeTouche" data-v="' + k + '">' + k + '</div>').join('') + '</div></div>';
      const m = ouvrir(dessin(), '', { bloque:oblige === true, fin:ok });
      m.ui = { pin:'' };   // pour le clavier physique
      m.code = ui; m.redessiner = ()=>majModale(dessin(), m);
      A.codeTouche = async (k)=>{
        const f = champ();
        if(k === '⌫') ui[f] = ui[f].slice(0, -1);
        else if(k === '✓'){
          if(ui[f].length < 4) return;
          if(ui.etape < 2){ ui.etape++; return m.redessiner(); }
          if(ui.pin !== ui.pin2){ toast(T('Les deux codes ne sont pas pareils'), true); ui.etape = 1; ui.pin = ''; ui.pin2 = ''; return m.redessiner(); }
          try{ S.moi = await api('moi/pin', { ancien:ui.ancien, pin:ui.pin }); toast(T('Code changé')); fermer(true); }
          catch(e){ toast(e.message, true); ui.etape = oblige === true ? 1 : 0; ui.ancien = ''; ui.pin = ''; ui.pin2 = ''; m.redessiner(); }
          return;
        }
        else if(ui[f].length < 6) ui[f] += k;
        m.redessiner();
      };
      A.accordTouche = (k)=>A.codeTouche(k);   // clavier physique
      const fin0 = m.opts.fin; m.opts.fin = (v)=>{ A.accordTouche = ACCORD_TOUCHE; fin0(v); };
    });
  }
});
const ACCORD_TOUCHE = A.accordTouche;

/* ---------- impression d'une page A4 (facture, relevé) ---------- */
function imprimerPage(html){
  let d = $('#impression'); if(!d){ d = document.createElement('div'); d.id = 'impression'; document.body.appendChild(d); }
  d.innerHTML = html;
  setTimeout(()=>window.print(), 100);
}

/* ---------- réduire une photo avant l'envoi (≈ 600 px, JPEG) ---------- */
function reduirePhoto(file, max){
  return new Promise((ok, ko)=>{
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = ()=>{
      const k = Math.min(1, (max || 600) / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = ()=>ko(new Error(T('Image illisible')));
    img.src = url;
  });
}
