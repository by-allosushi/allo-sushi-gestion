/* Allo Sushi — Caisse maison : application des tablettes, téléphones et du PC de caisse.
   Tout est servi par le PC du restaurant (serveur local) ; l'écran se met à jour en direct (flux /api/flux). */
'use strict';

/* ======================= Outils ======================= */
const $ = (s)=>document.querySelector(s);
const esc = (s)=>String(s == null ? '' : s).replace(/[&<>"']/g, c=>({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const money = (n)=>Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/\s/g, ' ') + ' DA';
const num = (v)=>{ const n = Math.round(Number(String(v == null ? '' : v).replace(/\s/g, '').replace(',', '.'))); return isFinite(n) ? n : 0; };
const hhmm = (iso)=>{ if(!iso) return ''; const d = new Date(iso); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const minutesDepuis = (iso)=>iso ? Math.floor((Date.now() - Date.parse(iso)) / 60000) : 0;
const jourFr = (j)=>{ const p = String(j || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : (j || ''); };
const ls = { get:(k, d)=>{ try{ const v = localStorage.getItem('caisse-' + k); return v == null ? d : JSON.parse(v); }catch(e){ return d; } }, set:(k, v)=>{ try{ localStorage.setItem('caisse-' + k, JSON.stringify(v)); }catch(e){} } };

const S = {
  jeton:ls.get('jeton', ''), moi:null, cfg:null, carte:{ cats:[], arts:[] }, cmds:{}, staff:[], etat:null, ref:{},
  vue:ls.get('vue', 'salle'), poste:ls.get('poste', 'sushi'), cmdId:null, cat:null, recherche:'', joignable:true,
  connexion:{ staff:null, pin:'' }, accueil:null, m:null, gestion:ls.get('gestion-onglet', 'carte'), rapportJour:null, histo:null, sel:[]
};

function toast(msg, err){
  const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(()=>{ t.hidden = true; }, err ? 4500 : 2200);
}

/* Appel au PC du restaurant. Si un droit manque, demande l'accord d'un responsable puis recommence. */
async function api(nom, corps, opts){
  opts = opts || {};
  let r;
  try{
    r = await fetch('api/' + nom, { method:'POST', headers:{ 'Content-Type':'application/json', 'x-jeton':S.jeton || '' }, body:JSON.stringify(corps || {}) });
  }catch(e){
    joignable(false);
    throw new Error('PC de caisse injoignable (Wi-Fi ?)');
  }
  joignable(true);
  let j = {}; try{ j = await r.json(); }catch(e){}
  if(r.status === 401 && nom !== 'connexion'){ deconnecte(); throw new Error(j.erreur || 'Session expirée'); }
  if(!r.ok){
    const m = String(j.erreur || 'Erreur ' + r.status);
    if(m.startsWith('ACCORD:') && !opts.sansAccord){
      const accord = await demanderAccord(m.slice(7));
      if(!accord) throw new Error('Annulé');
      return api(nom, Object.assign({}, corps, { accord }), { sansAccord:true });
    }
    throw new Error(m.startsWith('ACCORD:') ? 'Accord refusé' : m);
  }
  return j;
}
/* Même chose, avec message d'erreur affiché */
async function act(nom, corps, ok){
  try{ const r = await api(nom, corps); if(r && r.id && r.lignes) majCmd(r); if(ok) toast(ok); return r; }
  catch(e){ if(e.message !== 'Annulé') toast(e.message, true); return null; }
}

function joignable(v){
  if(S.joignable === v) return;
  S.joignable = v;
  const b = $('#bandeau');
  b.hidden = v; b.textContent = '⚠ PC de caisse injoignable : vérifiez le Wi-Fi et que le PC est allumé. Reconnexion automatique…';
}

/* ======================= Flux en direct ======================= */
let flux = null;
function ouvrirFlux(){
  if(flux) flux.close();
  flux = new EventSource('api/flux?jeton=' + encodeURIComponent(S.jeton));
  flux.addEventListener('open', ()=>{ joignable(true); if(flux.dejaOuvert) recharger(); flux.dejaOuvert = true; });
  flux.addEventListener('error', ()=>{ joignable(false); });
  flux.addEventListener('cmd', (e)=>{ majCmd(JSON.parse(e.data)); });
  flux.addEventListener('cmdSupprimee', (e)=>{ delete S.cmds[JSON.parse(e.data).id]; rendreBientot(); });
  flux.addEventListener('carte', (e)=>{ S.carte = JSON.parse(e.data); rendreBientot(); });
  flux.addEventListener('cfg', (e)=>{ S.cfg = JSON.parse(e.data); rendreBientot(); });
  flux.addEventListener('staff', (e)=>{ S.staff = JSON.parse(e.data); });
  flux.addEventListener('etat', (e)=>{ S.etat = JSON.parse(e.data); rendreEtat(); });
  flux.addEventListener('jour', ()=>{ recharger(); });
}
function majCmd(c){
  const avant = S.cmds[c.id];
  S.cmds[c.id] = c;
  // nouveau bon pour ce poste : petit bip
  if(S.vue === 'cuisine' && c.lignes.some(l=>l.statut === 'envoye' && l.parts.some(p=>p.poste === S.poste && p.statut === 'attente')) &&
     (!avant || avant.envois !== c.envois)) bip();
  rendreBientot();
}
let bipCtx = null;
function bip(){
  try{
    bipCtx = bipCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = bipCtx.createOscillator(), g = bipCtx.createGain();
    o.frequency.value = 880; o.connect(g); g.connect(bipCtx.destination);
    g.gain.setValueAtTime(0.25, bipCtx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, bipCtx.currentTime + 0.5);
    o.start(); o.stop(bipCtx.currentTime + 0.5);
  }catch(e){}
}
let rendreT = null;
function rendreBientot(){ clearTimeout(rendreT); rendreT = setTimeout(rendre, 60); }

/* ======================= Démarrage et connexion ======================= */
async function demarrer(){
  if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(()=>{});
  if(S.jeton){ try{ await recharger(); ouvrirFlux(); return; }catch(e){ if(!S.jeton) return; } }
  await ecranConnexion();
}
async function recharger(){
  const d = await api('init');
  S.moi = d.moi; S.cfg = d.cfg; S.carte = d.carte; S.staff = d.staff; S.etat = d.etat; S.ref = d.ref;
  S.cmds = {}; for(const c of d.cmds) S.cmds[c.id] = c;
  if(!vuesPermises().includes(S.vue)) S.vue = vuesPermises()[0];
  rendre();
}
function deconnecte(){
  S.jeton = ''; ls.set('jeton', ''); S.moi = null; if(flux){ flux.close(); flux = null; }
  ecranConnexion();
}
async function ecranConnexion(){
  S.vue = S.vue || 'salle'; S.connexion = { staff:null, pin:'' };
  try{ S.accueil = await api('accueil'); }catch(e){ S.accueil = null; }
  rendreConnexion();
  if(!S.accueil) setTimeout(ecranConnexion, 3000);
}
function rendreConnexion(){
  const a = S.accueil, C = S.connexion;
  let h = '<div class="connexion"><div class="marque">ALLO SUSHI</div><div class="centre muted">Caisse maison</div>';
  if(!a) h += '<div class="carte centre" style="margin-top:20px">PC de caisse injoignable… nouvel essai dans 3 s</div>';
  else if(a.aucunAdmin){
    h += `<div class="carte" style="margin-top:20px"><h2>Première mise en route</h2><p class="muted">Créez le compte administrateur (le gérant).</p>
      <label>Nom</label><input id="pa-nom" value="Soufyane"><label>Code PIN (4 à 6 chiffres)</label><input id="pa-pin" type="password" inputmode="numeric" maxlength="6">
      <div class="boutons" style="margin-top:14px"><button class="noir gros plein" onclick="A.premierAdmin()">Créer et entrer</button></div></div>`;
  } else if(!C.staff){
    h += '<h2 class="centre" style="margin-top:20px">Qui êtes-vous ?</h2><div class="noms">' +
      a.staff.map(s=>`<button onclick="A.choisirNom('${s.id}')">${esc(s.nom)}<div class="petit muted">${esc(roleNom(s.role))}</div></button>`).join('') + '</div>';
  } else {
    const st = a.staff.find(s=>s.id === C.staff) || {};
    h += `<h2 class="centre" style="margin-top:20px">${esc(st.nom)}</h2><div class="centre muted">Tapez votre code</div>
      <div class="points">${[0, 1, 2, 3, 4, 5].slice(0, Math.max(4, C.pin.length)).map(i=>`<span class="${i < C.pin.length ? 'plein' : ''}"></span>`).join('')}</div>
      <div class="pave">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n=>`<button onclick="A.pin('${n}')">${n}</button>`).join('')}
      <button onclick="A.pin('<')">⌫</button><button onclick="A.pin('0')">0</button><button class="noir" onclick="A.pin('ok')">OK</button></div>
      <div class="centre"><button class="lien" onclick="A.choisirNom(null)">← Changer de nom</button></div>`;
  }
  h += `<div class="centre petit muted" style="margin-top:30px">${a ? 'Version ' + esc(a.version) : ''}</div></div>`;
  $('#app').innerHTML = h;
}
const roleNom = (r)=>({ admin:'Administrateur', caissier:'Caissier', serveur:'Serveur', cuisine:'Cuisine' }[r] || r);

/* Clavier physique (PC de caisse) sur l'écran du code */
document.addEventListener('keydown', (e)=>{
  if(S.moi || !S.connexion.staff || $('#modal-fond').hidden === false) return;
  if(/^\d$/.test(e.key)) A.pin(e.key); else if(e.key === 'Backspace') A.pin('<'); else if(e.key === 'Enter') A.pin('ok');
});

/* ======================= Accord d'un responsable ======================= */
function demanderAccord(droit){
  return new Promise((ok)=>{
    const resp = S.staff.filter(s=>s.id !== (S.moi && S.moi.id) && (s.role === 'admin' || s.role === 'caissier'));
    S.m = { type:'accord', pin:'', staff:resp.length === 1 ? resp[0].id : (resp[0] && resp[0].id) };
    const nomDroit = (S.ref.DROITS || {})[droit] || droit;
    ouvrirModal(`<h2>Accord d'un responsable</h2><p class="muted">Il faut l'accord de quelqu'un qui a le droit : <b>${esc(nomDroit)}</b>.</p>
      <label>Responsable</label><select id="ac-staff">${S.staff.filter(s=>s.id !== S.moi.id).map(s=>`<option value="${s.id}" ${s.id === S.m.staff ? 'selected' : ''}>${esc(s.nom)} (${esc(roleNom(s.role))})</option>`).join('')}</select>
      <label>Son code PIN</label><input id="ac-pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off">
      <div class="boutons"><button onclick="A.fermer()">Annuler</button><button class="noir" id="ac-ok">Valider</button></div>`);
    const fin = (v)=>{ fermerModal(); ok(v); };
    $('#ac-ok').onclick = ()=>fin({ staff:$('#ac-staff').value, pin:$('#ac-pin').value });
    $('#ac-pin').onkeydown = (e)=>{ if(e.key === 'Enter') $('#ac-ok').click(); };
    S.m.annuler = ()=>ok(null);
    setTimeout(()=>$('#ac-pin').focus(), 50);
  });
}

/* ======================= Fenêtres ======================= */
function ouvrirModal(html, large){
  $('#modal').className = 'modal' + (large ? ' large' : '');
  $('#modal').innerHTML = html; $('#modal-fond').hidden = false;
}
function fermerModal(){ $('#modal-fond').hidden = true; $('#modal').innerHTML = ''; const m = S.m; S.m = null; if(m && m.annuler && !m.fini) m.annuler(); rendreBientot(); }
$('#modal-fond').addEventListener('click', (e)=>{ if(e.target.id === 'modal-fond') A.fermer(); });

/* ======================= Rendu général ======================= */
function vuesPermises(){
  const d = (S.moi && S.moi.droits) || {};
  const v = [];
  if(d.commande) v.push('salle');
  if(d.cuisine) v.push('cuisine', 'passe');
  if(d.encaisser) v.push('credit');
  if(d.rapport) v.push('rapport');
  if(d.gestion) v.push('gestion');
  return v.length ? v : ['salle'];
}
const NOMS_VUES = { salle:'Commandes', cuisine:'Cuisine', passe:'Passe', credit:'Clients crédit', rapport:'Rapport Z', gestion:'Gestion' };

function rendre(){
  if(!S.moi){ return; }
  if(!$('#modal-fond').hidden && S.m && S.m.bloquant) return;
  const act = document.activeElement;
  if(act && act.closest && act.closest('#app') && /INPUT|TEXTAREA|SELECT/.test(act.tagName) && S.vue !== 'cmd'){ rendreT = setTimeout(rendre, 800); return; }
  let corps = '';
  if(S.vue === 'cmd' && S.cmdId) corps = vueCmd();
  else if(S.vue === 'cuisine') corps = vueCuisine();
  else if(S.vue === 'passe') corps = vuePasse();
  else if(S.vue === 'rapport') corps = vueRapport();
  else if(S.vue === 'gestion') corps = vueGestion();
  else if(S.vue === 'credit') corps = vueCredit();
  else { S.vue = 'salle'; corps = vueSalle(); }
  const garde = S.vue === 'cmd' ? sauverScroll() : null;
  $('#app').innerHTML = barre() + corps;
  if(garde) restaurerScroll(garde);
  if(S.vue === 'cmd'){ const r = $('#rech'); if(r && act && act.id === 'rech'){ r.focus(); r.setSelectionRange(r.value.length, r.value.length); } }
}
function sauverScroll(){ const a = $('.arts'), t = $('.ticket .corps'); return { a:a ? a.scrollTop : 0, t:t ? t.scrollTop : 0, w:window.scrollY }; }
function restaurerScroll(g){ const a = $('.arts'), t = $('.ticket .corps'); if(a) a.scrollTop = g.a; if(t) t.scrollTop = g.t; window.scrollTo(0, g.w); }

function barre(){
  const vues = vuesPermises();
  const actif = S.vue === 'cmd' ? 'salle' : S.vue;
  return `<div class="haut"><div class="marque">ALLO SUSHI</div><div class="onglets">${vues.map(v=>`<button class="${v === actif ? 'actif' : ''}" onclick="A.vue('${v}')">${NOMS_VUES[v]}</button>`).join('')}</div>
    <div class="etat" id="etat">${etatHtml()}</div><button class="qui" onclick="A.menuMoi()">${esc(S.moi.nom)} ▾</button></div>`;
}
function etatHtml(){
  const e = S.etat || {};
  const imp = e.impression || {};
  const kos = Object.values(imp.etat || {}).filter(x=>!x.ok).length;
  const fileImp = (imp.file || []).length;
  const sy = e.sync || {};
  const vImp = fileImp ? (kos ? 'ko' : 'att') : (Object.keys(imp.etat || {}).length ? 'ok' : '');
  const vNet = !S.cfg || !S.cfg.sync || !S.cfg.sync.actif ? '' : sy.enLigne ? (sy.enAttente ? 'att' : 'ok') : sy.enLigne === false ? 'ko' : '';
  return `<span title="Imprimantes${fileImp ? ' : ' + fileImp + ' bon(s) en attente' : ''}"><span class="voyant ${vImp}"></span> 🖨${fileImp ? ' ' + fileImp : ''}</span>
    <span title="Internet / Firebase${sy.enAttente ? ' : ' + sy.enAttente + ' envoi(s) en attente' : ''}"><span class="voyant ${vNet}"></span> ☁</span>`;
}
function rendreEtat(){ const el = $('#etat'); if(el) el.innerHTML = etatHtml(); }

/* ======================= Plan de salle et liste des commandes ======================= */
function cmdsOuvertes(){ return Object.values(S.cmds).filter(c=>c.statut === 'ouverte').sort((a, b)=>a.num - b.num); }
function etatCuisine(c){
  const parts = []; for(const l of c.lignes) if(l.statut === 'envoye') parts.push(...l.parts);
  if(!parts.length) return '';
  if(c.sortie && c.sortie.envoi === c.envois) return 'servie';
  if(parts.every(p=>p.statut !== 'attente')) return 'prete';
  return 'cuisine';
}
function tablesListe(){
  const n = S.cfg.nbTables || 0, noms = S.cfg.tablesNoms || {};
  const res = []; for(let i = 1; i <= n; i++) res.push(noms[i] || String(i));
  return res;
}
function vueSalle(){
  const ouvertes = cmdsOuvertes();
  const parTable = {}; for(const c of ouvertes) if(c.type === 'salle') parTable[c.table] = c;
  const tables = tablesListe();
  for(const t of Object.keys(parTable)) if(!tables.includes(t)) tables.push(t);
  const tablesHtml = tables.map(t=>{
    const c = parTable[t];
    if(!c) return `<button class="table" onclick="A.ouvrirTable('${esc(t)}')"><div class="nom">${esc(t)}</div><div class="info">libre</div></button>`;
    const ec = etatCuisine(c);
    const cls = ec === 'prete' ? 'prete' : 'occupee';
    const brouillon = c.lignes.some(l=>l.statut === 'brouillon');
    return `<button class="table ${cls}" onclick="A.ouvrir('${c.id}')"><div class="ligne"><div class="nom">${esc(t)}</div><span class="esp"></span>${c.couverts ? '<span class="petit">👤' + c.couverts + '</span>' : ''}</div>
      <div class="info">n°${c.num} · ${hhmm(c.creeLe)} · ${esc(c.serveur)}</div><div class="ligne"><b>${money(c.total)}</b><span class="esp"></span>${brouillon ? '<span class="puce jaune">à envoyer</span>' : ec === 'prete' ? '<span class="puce vert">prêt</span>' : ec === 'servie' ? '<span class="puce">servie</span>' : ec ? '<span class="puce orange">cuisine</span>' : ''}</div></button>`;
  }).join('');
  const autres = ouvertes.filter(c=>c.type !== 'salle');
  const payeesEnCours = Object.values(S.cmds).filter(c=>c.statut === 'payee' && c.type !== 'salle' && etatCuisine(c) && etatCuisine(c) !== 'servie');
  const item = (c)=>{
    const ec = etatCuisine(c);
    return `<button class="itemcmd" onclick="A.ouvrir('${c.id}')"><div style="font-size:22px">${c.type === 'livraison' ? '🛵' : '🥡'}</div>
      <div class="esp"><div class="gras">n°${c.num} · ${esc(c.client && (c.client.nom || c.client.tel) || (c.type === 'livraison' ? 'Livraison' : 'À emporter'))}</div>
      <div class="petit muted">${hhmm(c.creeLe)} · ${esc(c.serveur)}${c.livreur ? ' · livreur ' + esc(c.livreur) : ''}</div></div>
      <div class="droite"><div class="gras">${money(c.total)}</div>${c.statut === 'payee' ? '<span class="puce bleu">payée</span> ' : ''}${ec === 'prete' ? '<span class="puce vert">prête</span>' : ec === 'servie' ? '<span class="puce">remise</span>' : ec ? '<span class="puce orange">cuisine</span>' : '<span class="puce jaune">à envoyer</span>'}</div></button>`;
  };
  return `<div class="page"><div class="colonnes"><div>
      <div class="ligne" style="margin-bottom:10px"><h2 style="margin:0">Salle</h2><span class="esp"></span><span class="muted petit">Journée du ${jourFr(S.etat && S.etat.jour)}</span></div>
      <div class="salle">${tablesHtml || '<div class="muted">Aucune table (Gestion › Réglages)</div>'}</div></div>
    <div><div class="grille2" style="margin-bottom:10px"><button class="orange gros" onclick="A.nouvelle('emporter')">🥡 À emporter</button><button class="bleu gros" onclick="A.nouvelle('livraison')">🛵 Livraison</button></div>
      <div class="listecmd">${autres.map(item).join('') || '<div class="muted petit">Aucune commande à emporter / livraison en cours.</div>'}</div>
      ${payeesEnCours.length ? '<h3>Payées, en préparation</h3><div class="listecmd">' + payeesEnCours.map(item).join('') + '</div>' : ''}
      ${S.moi.droits.tiroir ? '<div style="margin-top:14px"><button class="clair plein" onclick="A.tiroir()">Ouvrir le tiroir-caisse</button></div>' : ''}
    </div></div></div>`;
}

/* ======================= Prise de commande ======================= */
function cmdCourante(){ return S.cmds[S.cmdId]; }
function artsVisibles(){
  const q = S.recherche.trim().toLowerCase();
  let a = S.carte.arts.filter(x=>x.actif !== false && !x.supprime);
  if(q) a = a.filter(x=>(x.nom + ' ' + (x.nom_ar || '') + ' ' + (x.nom_en || '')).toLowerCase().includes(q));
  else a = a.filter(x=>x.cat === S.cat);
  return a;
}
function posteArt(a){ if(a.poste) return a.poste; const c = S.carte.cats.find(x=>x.id === a.cat); return c ? c.poste : ''; }
function vueCmd(){
  const c = cmdCourante();
  if(!c){ S.vue = 'salle'; return vueSalle(); }
  if(!S.cat || !S.carte.cats.some(x=>x.id === S.cat)) S.cat = (S.carte.cats[0] || {}).id;
  const ouverte = c.statut === 'ouverte';
  const cats = S.carte.cats.filter(ct=>S.carte.arts.some(a=>a.cat === ct.id && a.actif !== false && !a.supprime));
  const menu = ouverte ? `<div class="menu"><input id="rech" class="recherche" placeholder="🔍 Chercher un plat…" value="${esc(S.recherche)}" oninput="A.rech(this.value)">
    <div class="cats">${cats.map(ct=>`<button class="${ct.id === S.cat && !S.recherche ? 'actif' : ''}" onclick="A.cat('${ct.id}')">${esc(ct.nom)}</button>`).join('')}</div>
    <div class="arts">${artsVisibles().map(a=>`<button class="art ${posteArt(a)} ${a.epuise ? 'epuise' : ''}" onclick="A.art('${a.id}')"><div class="gras">${esc(a.nom)}</div>
      ${a.nom_ar ? '<div class="petit muted" dir="rtl">' + esc(a.nom_ar) + '</div>' : ''}<div class="p">${money(a.prix)}${a.formule && a.formule.length > 1 ? ' · formule' : ''}${a.options && a.options.length ? ' · options' : ''}</div></button>`).join('') || '<div class="muted">Aucun plat</div>'}</div></div>`
    : `<div class="menu"><div class="carte"><h2>Commande ${c.statut === 'payee' ? 'payée' : 'annulée'}</h2><p class="muted">Elle ne peut plus être modifiée.</p>
      ${c.statut === 'payee' ? `<button class="clair" onclick="A.imprimer('ticket')">Réimprimer le ticket</button>` : ''}
      ${c.statut === 'payee' && S.moi.droits.encaisser ? ` <button class="clair" onclick="A.voirPaiements()">Paiements…</button>` : ''}</div></div>`;
  return `<div class="prise">${menu}${ticketHtml(c)}</div>`;
}
function titreCmd(c){
  if(c.type === 'salle') return 'Table ' + esc(c.table);
  if(c.type === 'livraison') return '🛵 Livraison';
  return '🥡 À emporter';
}
function ticketHtml(c){
  const ouverte = c.statut === 'ouverte';
  const brouillons = c.lignes.filter(l=>l.statut === 'brouillon');
  const sousTotal = c.lignes.filter(l=>l.statut !== 'annule' && !l.offert).reduce((s, l)=>s + l.prix * l.qte, 0);
  const remise = c.remise ? Math.min(sousTotal, c.remise.type === 'pct' ? Math.round(sousTotal * c.remise.val / 100) : c.remise.val) : 0;
  const reste = c.total - (c.paye || 0);
  const lignes = c.lignes.map(l=>{
    const st = l.statut === 'brouillon' ? '<span class="puce jaune">à envoyer</span>' : l.statut === 'annule' ? '<span class="puce rouge">annulé</span>'
      : l.parts.every(p=>p.statut === 'servi') ? '<span class="puce">servi</span>' : l.parts.every(p=>p.statut !== 'attente') ? '<span class="puce vert">prêt</span>' : '<span class="puce orange">en cuisine</span>';
    const sous = [];
    if(l.choixTxt && l.choixTxt.length) sous.push(l.choixTxt.map(esc).join(' · '));
    for(const o of l.opts || []) sous.push('+ ' + esc(o.n) + (o.sup ? ' (' + money(o.sup) + ')' : ''));
    if(l.note) sous.push('<b style="color:var(--rouge)">' + esc(l.note) + '</b>');
    if(l.offert) sous.push('<span class="puce violet">offert : ' + esc(l.offert.motif) + '</span>');
    if(l.annule) sous.push('Annulé : ' + esc(l.annule.motif));
    return `<div class="lig ${l.statut}" onclick="A.ligne('${l.id}')"><div class="q">${l.qte}×</div><div class="n">${esc(l.nom)}<div class="sous">${sous.join('<br>')}</div><div style="margin-top:3px">${st}</div></div>
      <div class="m">${l.offert ? '<s>' + money(l.prix * l.qte) + '</s>' : money(l.prix * l.qte)}</div></div>`;
  }).join('');
  const client = c.client && (c.client.nom || c.client.tel) ? `<div class="petit">👤 ${esc([c.client.nom, c.client.tel].filter(Boolean).join(' · '))}${c.client.adresse ? '<br>📍 ' + esc(c.client.adresse) : ''}</div>` : '';
  const nature = c.nature && c.nature !== 'normal' ? `<span class="puce violet">${esc(S.ref.NATURES[c.nature])}</span>` : '';
  return `<div class="ticket"><div class="tete"><div class="ligne"><button class="clair" onclick="A.vue('salle')">←</button><div class="esp"><div class="gras" style="font-size:18px">${titreCmd(c)} <span class="muted">n°${c.num}</span></div>
      <div class="petit muted">${hhmm(c.creeLe)} · ${esc(c.serveur)}${c.couverts ? ' · 👤' + c.couverts : ''}${c.livreur ? ' · livreur ' + esc(c.livreur) : ''}</div></div>${ouverte ? `<button class="clair" onclick="A.infos()">✎</button>` : ''}</div>${client}${nature}
      ${c.note ? '<div class="petit"><b>Note :</b> ' + esc(c.note) + '</div>' : ''}</div>
    <div class="corps">${lignes || '<div class="muted centre" style="padding:30px 10px">Touchez les plats à gauche pour les ajouter.</div>'}</div>
    <div class="pied"><div class="totaux">
      ${remise || c.fraisLivraison ? `<div class="lr"><span>Sous-total</span><span>${money(sousTotal)}</span></div>` : ''}
      ${remise ? `<div class="lr" style="color:var(--violet)"><span>Remise ${c.remise.type === 'pct' ? c.remise.val + ' %' : ''} (${esc(c.remise.motif)})</span><span>−${money(remise)}</span></div>` : ''}
      ${c.type === 'livraison' && c.fraisLivraison ? `<div class="lr"><span>Livraison</span><span>${money(c.fraisLivraison)}</span></div>` : ''}
      <div class="lr total"><span>Total</span><span>${money(c.total)}</span></div>
      ${c.paye ? `<div class="lr"><span>Déjà payé</span><span>${money(c.paye)}</span></div><div class="lr gras"><span>Reste</span><span>${money(reste)}</span></div>` : ''}</div>
      ${ouverte ? `
      <button class="orange gros plein" ${brouillons.length ? '' : 'disabled'} onclick="A.envoyer()">Envoyer en cuisine${brouillons.length ? ' (' + brouillons.reduce((s, l)=>s + l.qte, 0) + ')' : ''}</button>
      <div class="grille2"><button class="clair" onclick="A.imprimer('addition')">Addition</button>
        ${S.moi.droits.encaisser ? `<button class="vert" onclick="A.encaisser()">Encaisser</button>` : `<button class="clair" onclick="A.plus()">Plus…</button>`}</div>
      ${S.moi.droits.encaisser ? `<button class="clair" onclick="A.plus()">Remise, offert, déplacer, annuler…</button>` : ''}` : ''}
    </div></div>`;
}

/* Choix d'un plat avec options ou formule */
function fenetreArticle(a){
  S.m = { type:'art', art:a.id, qte:1, opts:(a.options || []).map(()=>[]), choix:(a.formule || []).map(()=>0), note:'' };
  dessinerArticle();
}
function dessinerArticle(){
  const m = S.m, a = S.carte.arts.find(x=>x.id === m.art);
  const sup = (a.options || []).reduce((s, g, gi)=>s + m.opts[gi].reduce((t, i)=>t + (g.choix[i].sup || 0), 0), 0);
  let h = `<h2>${esc(a.nom)} <span class="muted">${money(a.prix)}</span></h2>`;
  (a.formule || []).forEach((g, gi)=>{
    if(g.choix.length < 2) return;
    h += `<label>${esc(g.titre || 'Choix')}</label><div class="choix">${g.choix.map((c, ci)=>`<button class="${m.choix[gi] === ci ? 'actif' : ''}" onclick="A.mChoix(${gi},${ci})">${esc(c.n)}</button>`).join('')}</div>`;
  });
  (a.options || []).forEach((g, gi)=>{
    h += `<label>${esc(g.titre)}${g.oblig ? ' *' : ''}${g.multi ? ' (plusieurs possibles)' : ''}</label><div class="choix">${g.choix.map((c, ci)=>`<button class="${m.opts[gi].includes(ci) ? 'actif' : ''}" onclick="A.mOpt(${gi},${ci})">${esc(c.n)}${c.sup ? ' +' + money(c.sup) : ''}</button>`).join('')}</div>`;
  });
  h += `<label>Note pour la cuisine</label><input id="m-note" value="${esc(m.note)}" placeholder="ex : sans avocat, bien cuit…" oninput="S.m.note=this.value">
    <label>Quantité</label><div class="ligne"><button class="clair gros" onclick="A.mQte(-1)">−</button><div class="gras centre" style="font-size:22px;min-width:50px">${m.qte}</div><button class="clair gros" onclick="A.mQte(1)">+</button>
    <span class="esp"></span><b style="font-size:18px">${money((a.prix + sup) * m.qte)}</b></div>
    <div class="boutons"><button onclick="A.fermer()">Annuler</button><button class="noir gros" onclick="A.mAjouter()">Ajouter</button></div>`;
  ouvrirModal(h);
}

/* Fenêtre d'une ligne du ticket */
function fenetreLigne(l){
  const c = cmdCourante(); const ouverte = c.statut === 'ouverte';
  S.m = { type:'ligne', lid:l.id };
  let h = `<h2>${l.qte} × ${esc(l.nom)}</h2>`;
  if(l.statut === 'brouillon' && ouverte){
    h += `<label>Quantité</label><div class="ligne"><button class="clair gros" onclick="A.lQte(${l.qte - 1})">−</button><div class="gras centre" style="font-size:22px;min-width:50px">${l.qte}</div><button class="clair gros" onclick="A.lQte(${l.qte + 1})">+</button></div>
      <label>Note pour la cuisine</label><input id="l-note" value="${esc(l.note || '')}">
      <div class="boutons"><button class="rouge" onclick="A.lQte(0)">Retirer</button><span class="esp"></span><button onclick="A.fermer()">Fermer</button><button class="noir" onclick="A.lNote()">Enregistrer</button></div>`;
  } else if(l.statut === 'envoye' && ouverte){
    h += `<p class="muted">Envoyé à ${hhmm(l.envoyeLe)} par ${esc(l.envoyePar)}. ${l.parts.map(p=>esc(p.n) + ' : ' + (p.statut === 'attente' ? 'en préparation' : p.statut === 'pret' ? 'prêt' : 'servi')).join(' · ')}</p>
      <label>Motif (obligatoire)</label><input id="l-motif" placeholder="ex : erreur de saisie, client a changé d'avis, plat raté…">
      <div class="boutons"><button class="clair" onclick="A.fermer()">Fermer</button>
      ${l.offert ? `<button class="clair" onclick="A.lOffrir(true)">Ne plus offrir</button>` : `<button class="clair" onclick="A.lOffrir()">Offrir ce plat</button>`}
      <button class="rouge" onclick="A.lAnnuler()">Annuler le plat</button></div>`;
  } else {
    h += `<p class="muted">${l.statut === 'annule' ? 'Annulé par ' + esc(l.annule.par) + ' : ' + esc(l.annule.motif) : 'Aucune action possible.'}</p><div class="boutons"><button onclick="A.fermer()">Fermer</button></div>`;
  }
  ouvrirModal(h);
}

/* Infos de la commande : table, couverts, client, livreur, note */
function fenetreInfos(){
  const c = cmdCourante();
  S.m = { type:'infos' };
  const cl = c.client || {};
  ouvrirModal(`<h2>Commande n°${c.num}</h2>
    <label>Type</label><div class="choix" id="i-type">${Object.entries(S.ref.TYPES).map(([k, v])=>`<button class="${c.type === k ? 'actif' : ''}" data-v="${k}" onclick="A.iType(this)">${esc(v)}</button>`).join('')}</div>
    <div class="grille2"><div><label>Table</label><select id="i-table"><option value="">—</option>${tablesListe().map(t=>`<option ${t === c.table ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
    <div><label>Couverts</label><input id="i-couv" inputmode="numeric" value="${c.couverts || ''}"></div></div>
    <label>Téléphone du client</label><input id="i-tel" inputmode="tel" value="${esc(cl.tel || '')}" oninput="A.iTel(this.value)"><div id="i-sugg" class="choix" style="margin-top:6px"></div>
    <div class="grille2"><div><label>Nom du client</label><input id="i-nom" value="${esc(cl.nom || '')}"></div><div><label>Livreur</label><input id="i-liv" value="${esc(c.livreur || '')}"></div></div>
    <label>Adresse (livraison)</label><input id="i-adr" value="${esc(cl.adresse || '')}">
    <div class="grille2"><div><label>Frais de livraison (DA)</label><input id="i-frais" inputmode="numeric" value="${c.fraisLivraison || ''}"></div><div><label>Note pour la cuisine</label><input id="i-note" value="${esc(c.note || '')}"></div></div>
    <div class="boutons"><button onclick="A.fermer()">Annuler</button><button class="noir" onclick="A.iEnregistrer()">Enregistrer</button></div>`);
}

/* Plus d'actions : remise, nature, déplacer, fusionner, annuler */
function fenetrePlus(){
  const c = cmdCourante();
  S.m = { type:'plus' };
  const autres = cmdsOuvertes().filter(o=>o.id !== c.id);
  ouvrirModal(`<h2>Commande n°${c.num}</h2>
    <h3>Remise</h3>${c.remise ? `<p>Remise actuelle : <b>${c.remise.type === 'pct' ? c.remise.val + ' %' : money(c.remise.val)}</b> (${esc(c.remise.motif)}) <button class="lien" onclick="A.remiseRetirer()">Retirer</button></p>` : ''}
    <div class="grille3"><div><label>Type</label><select id="r-type"><option value="pct">%</option><option value="montant">DA</option></select></div><div><label>Valeur</label><input id="r-val" inputmode="numeric"></div>
    <div><label>&nbsp;</label><button class="noir plein" onclick="A.remise()">Appliquer</button></div></div>
    <label>Motif de la remise</label><input id="r-motif" placeholder="ex : client fidèle, retard, geste commercial…">
    <p class="petit muted">Votre limite : ${S.moi.droits.remise ? S.moi.remiseMax + ' %' : 'pas de remise'} ; au-delà, un responsable tape son code.</p>
    <h3>Type de commande</h3><div class="choix">${Object.entries(S.ref.NATURES).map(([k, v])=>`<button class="${(c.nature || 'normal') === k ? 'actif' : ''}" onclick="A.nature('${k}')">${esc(v)}</button>`).join('')}</div>
    <p class="petit muted">Repas personnel, offert, dégustation : commande à 0 DA, comptée à part dans le rapport.</p>
    ${autres.length ? `<h3>Rassembler avec une autre commande</h3><div class="ligne"><select id="f-vers">${autres.map(o=>`<option value="${o.id}">${o.type === 'salle' ? 'Table ' + esc(o.table) : esc(S.ref.TYPES[o.type])} · n°${o.num}</option>`).join('')}</select><button class="clair" onclick="A.fusionner()">Tout déplacer</button></div>` : ''}
    <h3>Annuler la commande</h3><div class="ligne"><input id="a-motif" placeholder="Motif"><button class="rouge" onclick="A.annulerCmd()">Annuler</button></div>
    <div class="boutons"><button onclick="A.fermer()">Fermer</button></div>`);
}

/* Encaissement (avec partage de l'addition) */
function fenetrePaiement(){
  const c = cmdCourante();
  if(c.lignes.some(l=>l.statut === 'brouillon')){ toast('Envoyez d\'abord les plats en cuisine (ou retirez-les)', true); return; }
  S.m = { type:'pay', mode:'especes', montant:'', recu:'', partage:'', n:2, partsPayees:0, lignes:[] };
  dessinerPaiement();
}
function dessinerPaiement(){
  const c = cmdCourante(), m = S.m;
  const reste = c.total - (c.paye || 0);
  let montant = m.montant !== '' ? num(m.montant) : reste;
  if(m.partage === 'egal') montant = Math.ceil(reste / Math.max(1, m.n - m.partsPayees));
  if(m.partage === 'plats') montant = c.lignes.filter(l=>m.lignes.includes(l.id)).reduce((s, l)=>s + (l.offert ? 0 : l.prix * l.qte), 0);
  montant = Math.min(montant, reste);
  m.calc = montant;
  const recu = num(m.recu);
  const billets = [montant, 500, 1000, 2000, 5000].filter((v, i, t)=>v >= montant && t.indexOf(v) === i).slice(0, 4);
  let h = `<h2>Encaisser · n°${c.num}</h2><div class="chiffres"><div class="chiffre"><div class="l">Total</div><div class="v">${money(c.total)}</div></div>
    <div class="chiffre"><div class="l">Reste à payer</div><div class="v">${money(reste)}</div></div></div>
    <label>Partager l'addition</label><div class="choix"><button class="${!m.partage ? 'actif' : ''}" onclick="A.pPartage('')">Non</button><button class="${m.partage === 'egal' ? 'actif' : ''}" onclick="A.pPartage('egal')">Parts égales</button><button class="${m.partage === 'plats' ? 'actif' : ''}" onclick="A.pPartage('plats')">Par plats</button></div>`;
  if(m.partage === 'egal') h += `<div class="ligne" style="margin-top:8px"><span>Nombre de personnes</span><button class="clair" onclick="A.pN(-1)">−</button><b>${m.n}</b><button class="clair" onclick="A.pN(1)">+</button>${m.partsPayees ? '<span class="puce vert">' + m.partsPayees + ' part(s) payée(s)</span>' : ''}<span class="esp"></span><button class="lien" onclick="A.pBons()">Imprimer un bon par personne</button></div>`;
  if(m.partage === 'plats') h += `<div style="max-height:220px;overflow:auto;margin-top:8px;border:1px solid var(--bord);border-radius:10px">${c.lignes.filter(l=>l.statut === 'envoye' && !l.payee).map(l=>`<div class="lig ${m.lignes.includes(l.id) ? 'choisie' : ''}" onclick="A.pLigne('${l.id}')"><div class="q">${l.qte}×</div><div class="n">${esc(l.nom)}</div><div class="m">${l.offert ? 'offert' : money(l.prix * l.qte)}</div></div>`).join('') || '<div class="muted petit" style="padding:8px">Tous les plats sont déjà payés.</div>'}</div>`;
  h += `<label>Moyen de paiement</label><div class="choix">${Object.entries(S.ref.MODES).map(([k, v])=>`<button class="${m.mode === k ? 'actif' : ''}" onclick="A.pMode('${k}')">${esc(v)}</button>`).join('')}</div>
    <div class="grille2"><div><label>Montant de ce paiement</label><input id="p-mont" inputmode="numeric" value="${m.partage ? montant : m.montant}" placeholder="${reste}" ${m.partage ? 'disabled' : ''} oninput="S.m.montant=this.value;A.pMaj()"></div>
    ${m.mode === 'especes' ? `<div><label>Somme reçue (espèces)</label><input id="p-recu" inputmode="numeric" value="${esc(m.recu)}" oninput="S.m.recu=this.value;A.pMaj()"></div>` : '<div></div>'}</div>
    ${m.mode === 'especes' ? `<div class="choix" style="margin-top:8px">${billets.map(b=>`<button onclick="A.pRecu(${b})">${money(b)}</button>`).join('')}</div>` : ''}
    <div id="p-rendu" style="font-size:22px;font-weight:800;margin-top:10px">${m.mode === 'especes' && recu ? (recu >= montant ? 'À rendre : ' + money(recu - montant) : '<span style="color:var(--rouge)">Il manque ' + money(montant - recu) + '</span>') : ''}</div>
    ${m.mode === 'credit' ? `<p class="petit muted">Mis sur le compte du client ${esc(c.client && c.client.tel || '(téléphone à indiquer dans ✎)')}.</p>` : ''}
    <label class="ligne" style="color:var(--texte)"><input type="checkbox" id="p-ticket" style="width:auto" ${S.cfg.ticketAuto ? 'checked' : ''}> Imprimer le ticket client</label>
    ${c.paiements.length ? '<h3>Paiements déjà faits</h3>' + c.paiements.map(p=>`<div class="ligne petit"><span>${hhmm(p.le)} ${esc(S.ref.MODES[p.mode])} · ${esc(p.par)}</span><span class="esp"></span><b>${money(p.montant)}</b><button class="lien" onclick="A.pAnnuler('${p.id}')">annuler</button></div>`).join('') : ''}
    <div class="boutons"><button onclick="A.fermer()">Fermer</button><button class="vert gros" onclick="A.pValider()" ${montant > 0 || reste === 0 ? '' : 'disabled'}>Valider ${money(montant)}</button></div>`;
  ouvrirModal(h);
}

/* ======================= Écrans cuisine et passe ======================= */
function couleurAge(min, delai){ return min >= delai * 1.5 ? 'rouge' : min >= delai ? 'orange' : 'vert'; }
function vueCuisine(){
  const postes = S.cfg.postes || [];
  const P = postes.find(p=>p.id === S.poste) || postes[0] || { id:'', nom:'', delai:10 };
  const bons = [];
  for(const c of Object.values(S.cmds)){
    if(c.statut === 'annulee') continue;
    const parEnvoi = {};
    for(const l of c.lignes){
      if(l.statut !== 'envoye') continue;
      l.parts.forEach((p, i)=>{ if(p.poste !== P.id || p.statut === 'servi') return; (parEnvoi[l.envoi] || (parEnvoi[l.envoi] = { c, envoi:l.envoi, le:l.envoyeLe, items:[] })).items.push({ l, p, i }); });
    }
    for(const b of Object.values(parEnvoi)) if(b.items.some(x=>x.p.statut === 'attente')) bons.push(b);
  }
  bons.sort((a, b)=>String(a.le).localeCompare(String(b.le)));
  const choixPoste = `<div class="ligne wrap" style="padding:10px 10px 0"><span class="gras">Poste :</span>${postes.map(p=>`<button class="${p.id === P.id ? 'noir' : 'clair'}" onclick="A.poste('${p.id}')">${esc(p.nom)}</button>`).join('')}
    <span class="esp"></span><span class="muted petit">${bons.length} bon(s) · délai ${P.delai} min</span><button class="clair" onclick="A.epuises()">Plats épuisés</button></div>`;
  if(!bons.length) return choixPoste + '<div class="kds-vide">Aucune commande en attente pour ' + esc(P.nom) + ' 👍</div>';
  return choixPoste + '<div class="kds">' + bons.map(b=>{
    const min = minutesDepuis(b.le), c = b.c;
    return `<div class="bon ${couleurAge(min, P.delai)}"><div class="tete"><div><div class="t">${c.type === 'salle' ? 'Table ' + esc(c.table) : c.type === 'livraison' ? '🛵 Livraison' : '🥡 Emporter'}</div>
      <div class="petit muted">n°${c.num}${b.envoi > 1 ? ' · suite ' + b.envoi : ''} · ${esc(c.serveur)} · ${hhmm(b.le)}</div></div><div class="chrono">${min} min</div></div>
      ${b.items.map(x=>`<button class="item ${x.p.statut !== 'attente' ? 'pret' : ''}" onclick="A.kPart('${c.id}','${x.l.id}',${x.i},'${x.p.statut === 'attente' ? 'pret' : 'attente'}')"><b>${x.l.qte}×</b><span>${esc(x.p.n)}
        ${x.p.n !== x.l.nom ? '<span class="opt">(' + esc(x.l.nom) + ')</span>' : ''}${x.l.nom_ar && x.p.n === x.l.nom ? '<span class="ar">' + esc(x.l.nom_ar) + '</span>' : ''}
        ${(x.l.opts || []).map(o=>'<span class="opt">+ ' + esc(o.n) + '</span>').join('')}${x.l.note ? '<span class="note">⚠ ' + esc(x.l.note) + '</span>' : ''}</span></button>`).join('')}
      ${c.note ? '<div class="item"><span class="note">Note : ' + esc(c.note) + '</span></div>' : ''}
      <div class="actions"><button class="vert gros plein" onclick="A.kTout('${c.id}',${b.envoi})">✓ Tout prêt</button></div></div>`;
  }).join('') + '</div>';
}
function vuePasse(){
  const postes = S.cfg.postes || [];
  const liste = Object.values(S.cmds).filter(c=>c.statut !== 'annulee' && etatCuisine(c) && etatCuisine(c) !== 'servie')
    .sort((a, b)=>{ const pa = etatCuisine(a) === 'prete' ? 0 : 1, pb = etatCuisine(b) === 'prete' ? 0 : 1; return pa - pb || a.num - b.num; });
  if(!liste.length) return '<div class="kds-vide">Rien en cours au passe.</div>';
  return '<div class="kds">' + liste.map(c=>{
    const envoyes = c.lignes.filter(l=>l.statut === 'envoye');
    const debut = envoyes.reduce((m, l)=>!m || l.envoyeLe < m ? l.envoyeLe : m, '');
    const min = minutesDepuis(debut);
    const lampes = postes.map(P=>{
      const parts = []; envoyes.forEach(l=>l.parts.forEach(p=>{ if(p.poste === P.id && p.statut !== 'servi') parts.push(p); }));
      if(!parts.length) return `<span class="lampe rien">${esc(P.nom)}</span>`;
      const ok = parts.every(p=>p.statut === 'pret');
      return `<span class="lampe ${ok ? 'pret' : 'attente'}">${ok ? '✓' : '…'} ${esc(P.nom)}</span>`;
    }).join('');
    const prete = etatCuisine(c) === 'prete';
    return `<div class="bon ${prete ? 'vert' : couleurAge(min, 20)}"><div class="tete"><div><div class="t">${c.type === 'salle' ? 'Table ' + esc(c.table) : c.type === 'livraison' ? '🛵 Livraison' : '🥡 Emporter'}</div>
      <div class="petit muted">n°${c.num} · ${esc(c.serveur)}${c.client && c.client.nom ? ' · ' + esc(c.client.nom) : ''}${c.statut === 'payee' ? ' · payée' : ''}</div></div><div class="chrono">${min} min</div></div>
      <div class="lampes">${lampes}</div>
      ${envoyes.map(l=>l.parts.map((p, i)=>p.statut === 'servi' ? '' : `<div class="item ${p.statut === 'pret' ? 'pret' : ''}"><b>${l.qte}×</b><span>${esc(p.n)}${l.note ? '<span class="note">⚠ ' + esc(l.note) + '</span>' : ''}</span></div>`).join('')).join('')}
      <div class="actions"><button class="${prete ? 'vert' : 'clair'} gros plein" onclick="A.sortie('${c.id}')">${c.type === 'livraison' ? 'Remise au livreur' : c.type === 'emporter' ? 'Remise au client' : 'Servie'}</button></div></div>`;
  }).join('') + '</div>';
}
setInterval(()=>{ if(S.moi && (S.vue === 'cuisine' || S.vue === 'passe') && $('#modal-fond').hidden) rendre(); }, 20000);

/* ======================= Clients à crédit ======================= */
function vueCredit(){
  if(!S.creditListe){ api('clients/credit').then(l=>{ S.creditListe = l; rendre(); }).catch(e=>toast(e.message, true)); return '<div class="page muted">Chargement…</div>'; }
  const l = S.creditListe.slice().sort((a, b)=>(b.credit.solde || 0) - (a.credit.solde || 0));
  return `<div class="page"><div class="ligne"><h2>Clients à crédit</h2><span class="esp"></span><button class="clair" onclick="S.creditListe=null;rendre()">Actualiser</button></div>
    <p class="muted petit">Pour ouvrir un compte crédit à un client : Gestion › Clients (plafond). Une addition « Crédit client » s'ajoute ici.</p>
    <table class="t"><tr><th>Client</th><th>Téléphone</th><th class="n">Plafond</th><th class="n">Doit</th><th></th></tr>
    ${l.map(c=>`<tr><td>${esc(c.nom)}</td><td>${esc(c.tel)}</td><td class="n">${money(c.credit.plafond)}</td><td class="n gras" style="color:${c.credit.solde > c.credit.plafond ? 'var(--rouge)' : 'inherit'}">${money(c.credit.solde)}</td>
      <td class="droite">${c.credit.solde > 0 ? `<button class="vert" onclick="A.rembourser('${esc(c.tel)}')">Il paie</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Aucun client à crédit.</td></tr>'}</table></div>`;
}

/* ======================= Rapport Z ======================= */
function vueRapport(){
  const jour = S.rapportJour || (S.etat && S.etat.jour);
  if(!S.rapport || S.rapport.jour !== jour){
    api('rapport', { jour }).then(r=>{ S.rapport = r; rendre(); }).catch(e=>toast(e.message, true));
    if(!S.histo) api('historique', {}).then(h=>{ S.histo = h; rendre(); }).catch(()=>{});
    return '<div class="page muted">Chargement…</div>';
  }
  const R = S.rapport;
  const jours = (S.histo && S.histo.jours) || [];
  if(!jours.includes(jour)) jours.unshift(jour);
  const lignesMode = Object.entries(R.parMode).map(([k, v])=>`<tr><td>${esc(S.ref.MODES[k] || k)}</td><td class="n">${money(v)}</td></tr>`).join('');
  const lignesType = Object.entries(R.parType).map(([k, v])=>`<tr><td>${esc(S.ref.TYPES[k] || k)}</td><td class="n">${v.nb}</td><td class="n">${money(v.ca)}</td></tr>`).join('');
  const lignesServ = Object.entries(R.parServeur).map(([k, v])=>`<tr><td>${esc(k)}</td><td class="n">${v.nb}</td><td class="n">${money(v.ca)}</td></tr>`).join('');
  const ctrl = [].concat(
    R.remises.map(r=>`<tr><td>Remise</td><td>n°${r.num}</td><td>${esc(r.par)}${r.accord ? ' (accord ' + esc(r.accord) + ')' : ''}</td><td>${esc(r.motif)}</td><td class="n">${money(r.valeur)}</td></tr>`),
    R.annulations.map(r=>`<tr><td>Annulation${r.perte ? ' <span class="puce rouge">perte</span>' : ''}</td><td>n°${r.num}</td><td>${esc(r.par)}${r.accord ? ' (accord ' + esc(r.accord) + ')' : ''}</td><td>${r.qte}× ${esc(r.nom)} — ${esc(r.motif)}</td><td class="n">${money(r.valeur)}</td></tr>`),
    R.offerts.map(r=>`<tr><td>Offert</td><td>n°${r.num}</td><td>${esc(r.par)}</td><td>${r.qte}× ${esc(r.nom)} — ${esc(r.motif)}</td><td class="n">${money(r.valeur)}</td></tr>`),
    Object.entries(R.natures).flatMap(([k, v])=>v.details.map(d=>`<tr><td>${esc(S.ref.NATURES[k])}</td><td>n°${d.num}</td><td>${esc(d.par)}</td><td>${esc(d.motif)}</td><td class="n">${money(d.valeur)}</td></tr>`))
  ).join('');
  const histo = S.histo && S.histo.jourCmds === jour ? S.histo.cmds : null;
  return `<div class="page"><div class="ligne wrap" style="margin-bottom:12px"><h2 style="margin:0">Rapport Z</h2><select style="width:auto" onchange="A.rJour(this.value)">${jours.map(j=>`<option value="${j}" ${j === jour ? 'selected' : ''}>${jourFr(j)}</option>`).join('')}</select>
    <span class="esp"></span><button class="clair" onclick="S.rapport=null;rendre()">Actualiser</button><button class="clair" onclick="A.rImprimer()">Imprimer</button>
    ${R.cloture ? `<span class="puce vert">Clôturé à ${hhmm(R.cloture.le)} par ${esc(R.cloture.par)}</span>` : `<button class="noir" onclick="A.rCloturer()">Clôturer la journée</button>`}</div>
    ${R.ouvertes.length ? `<div class="carte" style="background:var(--jaune-c);margin-bottom:12px">⚠ ${R.ouvertes.length} commande(s) encore ouverte(s) : ${R.ouvertes.map(o=>'n°' + o.num + (o.table ? ' (table ' + esc(o.table) + ')' : '')).join(', ')}</div>` : ''}
    <div class="chiffres"><div class="chiffre"><div class="l">Chiffre d'affaires</div><div class="v">${money(R.ca)}</div></div><div class="chiffre"><div class="l">Commandes</div><div class="v">${R.nbCmd}</div></div>
      <div class="chiffre"><div class="l">Ticket moyen</div><div class="v">${money(R.ticketMoyen)}</div></div><div class="chiffre"><div class="l">Espèces attendues</div><div class="v">${money(R.especesAttendues)}</div></div>
      <div class="chiffre"><div class="l">Remises · annulations · offerts</div><div class="v">${money(R.totRemises + R.totAnnul + R.totOfferts + R.totNatures)}</div></div></div>
    <div class="grille2"><div><h3>Par moyen de paiement</h3><table class="t">${lignesMode || '<tr><td class="muted">—</td></tr>'}${R.reglementsCredit ? `<tr><td>Remboursements crédits clients</td><td class="n">${money(R.reglementsCredit)}</td></tr>` : ''}</table>
      <h3>Par canal</h3><table class="t"><tr><th>Canal</th><th class="n">Nb</th><th class="n">CA</th></tr>${lignesType}</table>
      ${R.livraison ? `<p class="petit muted">dont frais de livraison : ${money(R.livraison)}</p>` : ''}</div>
    <div><h3>Par serveur / caissier</h3><table class="t"><tr><th>Nom</th><th class="n">Nb</th><th class="n">CA</th></tr>${lignesServ}</table>
      <h3>Temps de préparation</h3><table class="t"><tr><th>Poste</th><th class="n">Moyenne</th><th class="n">En retard</th></tr>${Object.entries(R.tempsPrep).map(([k, t])=>`<tr><td>${esc(nomPoste(k))}</td><td class="n">${String(t.moyenne).replace('.', ',')} min</td><td class="n">${t.retards} / ${t.n}</td></tr>`).join('')}</table>
      <h3>Top plats</h3><table class="t">${R.topPlats.map(p=>`<tr><td>${esc(p.nom)}</td><td class="n">${p.qte}</td></tr>`).join('')}</table>
      ${R.epuises.length ? '<p class="petit">Épuisés : ' + R.epuises.map(esc).join(', ') + '</p>' : ''}</div></div>
    <h3>Contrôle : remises, annulations, offerts, repas du personnel</h3><table class="t"><tr><th>Type</th><th>Cmd</th><th>Par</th><th>Détail</th><th class="n">Valeur</th></tr>${ctrl || '<tr><td colspan="5" class="muted">Rien à signaler.</td></tr>'}</table>
    <h3>Toutes les commandes du jour</h3>${histo ? `<table class="t"><tr><th>N°</th><th>Heure</th><th>Type</th><th>Serveur</th><th>Statut</th><th class="n">Total</th></tr>${histo.map(c=>`<tr onclick="A.ouvrir('${c.id}', true)" style="cursor:pointer"><td>${c.num}</td><td>${hhmm(c.creeLe)}</td><td>${c.type === 'salle' ? 'Table ' + esc(c.table) : esc(S.ref.TYPES[c.type])}</td><td>${esc(c.serveur)}</td><td>${c.statut === 'payee' ? 'payée' : c.statut === 'annulee' ? 'annulée' : 'ouverte'}${c.nature && c.nature !== 'normal' ? ' · ' + esc(S.ref.NATURES[c.nature]) : ''}</td><td class="n">${money(c.total)}</td></tr>`).join('')}</table>` : `<button class="clair" onclick="A.rHisto()">Afficher</button>`}
  </div>`;
}

/* ======================= Gestion ======================= */
const ONGLETS_G = { carte:'Carte', reglages:'Réglages et tables', personnel:'Personnel', imprimantes:'Imprimantes', clients:'Clients', synchro:'Internet / Firebase', etat:'État du système' };
function vueGestion(){
  const o = S.gestion;
  let h = `<div class="page"><div class="sous-onglets">${Object.entries(ONGLETS_G).map(([k, v])=>`<button class="${k === o ? 'actif' : ''}" onclick="A.gOnglet('${k}')">${v}</button>`).join('')}</div>`;
  if(o === 'carte') h += gCarte();
  else if(o === 'reglages') h += gReglages();
  else if(o === 'personnel') h += gPersonnel();
  else if(o === 'imprimantes') h += gImprimantes();
  else if(o === 'clients') h += gClients();
  else if(o === 'synchro') h += gSynchro();
  else h += gEtat();
  return h + '</div>';
}
function nomPoste(id){ const p = (S.cfg.postes || []).find(x=>x.id === id); return p ? p.nom : (id || '—'); }
function gCarte(){
  return `<div class="ligne"><h2 style="margin:0">Carte</h2><span class="esp"></span><button class="clair" onclick="A.gCat()">+ Catégorie</button><button class="noir" onclick="A.gArt()">+ Plat</button></div>
    <p class="petit muted">Le poste (Sushi, Wok, Bar) décide sur quel écran et quel bon part le plat. Un plat « épuisé » ne peut plus être commandé.</p>` +
    S.carte.cats.map(ct=>`<h3 class="ligne">${esc(ct.nom)} <span class="puce">${esc(nomPoste(ct.poste))}</span><span class="esp"></span><button class="lien" onclick="A.gCat('${ct.id}')">modifier</button></h3>
    <table class="t">${S.carte.arts.filter(a=>a.cat === ct.id && !a.supprime).map(a=>`<tr><td>${esc(a.nom)}${a.nom_ar ? ' <span class="muted" dir="rtl">' + esc(a.nom_ar) + '</span>' : ''}
      ${a.formule && a.formule.length ? ' <span class="puce bleu">formule</span>' : ''}${a.options && a.options.length ? ' <span class="puce">options</span>' : ''}${a.actif === false ? ' <span class="puce rouge">caché</span>' : ''}${a.epuise ? ' <span class="puce jaune">épuisé</span>' : ''}</td>
      <td>${a.poste ? esc(nomPoste(a.poste)) : ''}</td><td class="n">${money(a.prix)}</td><td class="droite"><button class="lien" onclick="A.gArt('${a.id}')">modifier</button></td></tr>`).join('') || '<tr><td class="muted">Aucun plat</td></tr>'}</table>`).join('');
}
function selPoste(id, val, vide){
  return `<select id="${id}">${vide ? `<option value="">${vide}</option>` : ''}${(S.cfg.postes || []).map(p=>`<option value="${p.id}" ${p.id === val ? 'selected' : ''}>${esc(p.nom)}</option>`).join('')}<option value="aucun" ${val === 'aucun' ? 'selected' : ''}>Aucun (rien à préparer)</option></select>`;
}
function fenetreCat(id){
  const c = S.carte.cats.find(x=>x.id === id) || { nom:'', nom_ar:'', nom_en:'', poste:'sushi', ordre:(S.carte.cats.length + 1) * 10 };
  ouvrirModal(`<h2>${id ? 'Modifier' : 'Nouvelle'} catégorie</h2><label>Nom</label><input id="gc-nom" value="${esc(c.nom)}">
    <div class="grille2"><div><label>Nom en arabe</label><input id="gc-ar" dir="rtl" value="${esc(c.nom_ar)}"></div><div><label>Nom en anglais</label><input id="gc-en" value="${esc(c.nom_en)}"></div></div>
    <div class="grille2"><div><label>Poste par défaut</label>${selPoste('gc-poste', c.poste)}</div><div><label>Ordre</label><input id="gc-ordre" inputmode="numeric" value="${c.ordre}"></div></div>
    <div class="boutons">${id ? `<button class="rouge" onclick="A.gCatSuppr('${id}')">Supprimer</button><span class="esp"></span>` : ''}<button onclick="A.fermer()">Annuler</button><button class="noir" onclick="A.gCatOk('${id || ''}')">Enregistrer</button></div>`);
}
function fenetreArt(id){
  const a = JSON.parse(JSON.stringify(S.carte.arts.find(x=>x.id === id) || { nom:'', nom_ar:'', nom_en:'', cat:S.carte.cats[0] && S.carte.cats[0].id, prix:0, poste:'', ordre:(S.carte.arts.length + 1) * 10, actif:true, epuise:false, options:[], formule:[] }));
  S.m = { type:'gart', a, id };
  dessinerArt();
}
function dessinerArt(){
  const a = S.m.a;
  const opt = a.options.map((g, gi)=>`<div class="groupe-opt"><div class="ligne"><input value="${esc(g.titre)}" placeholder="Titre (ex : Sauce)" oninput="S.m.a.options[${gi}].titre=this.value">
      <label class="ligne" style="margin:0;white-space:nowrap"><input type="checkbox" style="width:auto" ${g.multi ? 'checked' : ''} onchange="S.m.a.options[${gi}].multi=this.checked"> plusieurs</label>
      <label class="ligne" style="margin:0;white-space:nowrap"><input type="checkbox" style="width:auto" ${g.oblig ? 'checked' : ''} onchange="S.m.a.options[${gi}].oblig=this.checked"> obligatoire</label><button class="lien" onclick="A.gaSuppr('options',${gi})">✕</button></div>
      ${g.choix.map((c, ci)=>`<div class="ligne" style="margin-top:6px"><input value="${esc(c.n)}" placeholder="Choix (ex : sans avocat)" oninput="S.m.a.options[${gi}].choix[${ci}].n=this.value"><input style="width:110px" inputmode="numeric" value="${c.sup || ''}" placeholder="+ DA" oninput="S.m.a.options[${gi}].choix[${ci}].sup=this.value"><button class="lien" onclick="A.gaSupprChoix('options',${gi},${ci})">✕</button></div>`).join('')}
      <button class="lien" onclick="A.gaChoix('options',${gi})">+ choix</button></div>`).join('');
  const form = a.formule.map((g, gi)=>`<div class="groupe-opt"><div class="ligne"><input value="${esc(g.titre)}" placeholder="Titre (ex : Au choix)" oninput="S.m.a.formule[${gi}].titre=this.value"><button class="lien" onclick="A.gaSuppr('formule',${gi})">✕</button></div>
      ${g.choix.map((c, ci)=>`<div class="ligne" style="margin-top:6px"><input value="${esc(c.n)}" placeholder="Ce qui est préparé" oninput="S.m.a.formule[${gi}].choix[${ci}].n=this.value">
        <select style="width:130px" onchange="S.m.a.formule[${gi}].choix[${ci}].poste=this.value">${(S.cfg.postes || []).map(p=>`<option value="${p.id}" ${p.id === c.poste ? 'selected' : ''}>${esc(p.nom)}</option>`).join('')}<option value="" ${!c.poste ? 'selected' : ''}>Rien</option></select>
        <button class="lien" onclick="A.gaSupprChoix('formule',${gi},${ci})">✕</button></div>`).join('')}
      <button class="lien" onclick="A.gaChoix('formule',${gi})">+ choix (si plusieurs : le serveur choisit)</button></div>`).join('');
  ouvrirModal(`<h2>${S.m.id ? 'Modifier' : 'Nouveau'} plat</h2>
    <label>Nom</label><input value="${esc(a.nom)}" oninput="S.m.a.nom=this.value">
    <div class="grille2"><div><label>Nom en arabe</label><input dir="rtl" value="${esc(a.nom_ar)}" oninput="S.m.a.nom_ar=this.value"></div><div><label>Nom en anglais</label><input value="${esc(a.nom_en)}" oninput="S.m.a.nom_en=this.value"></div></div>
    <div class="grille3"><div><label>Prix (DA)</label><input inputmode="numeric" value="${a.prix}" oninput="S.m.a.prix=this.value"></div>
      <div><label>Catégorie</label><select onchange="S.m.a.cat=this.value">${S.carte.cats.map(c=>`<option value="${c.id}" ${c.id === a.cat ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}</select></div>
      <div><label>Poste</label><select onchange="S.m.a.poste=this.value"><option value="">Celui de la catégorie</option>${(S.cfg.postes || []).map(p=>`<option value="${p.id}" ${p.id === a.poste ? 'selected' : ''}>${esc(p.nom)}</option>`).join('')}</select></div></div>
    <div class="grille3"><div><label>Ordre</label><input inputmode="numeric" value="${a.ordre}" oninput="S.m.a.ordre=this.value"></div>
      <div><label>&nbsp;</label><label class="ligne" style="color:var(--texte)"><input type="checkbox" style="width:auto" ${a.actif !== false ? 'checked' : ''} onchange="S.m.a.actif=this.checked"> En vente</label></div>
      <div><label>&nbsp;</label><label class="ligne" style="color:var(--texte)"><input type="checkbox" style="width:auto" ${a.epuise ? 'checked' : ''} onchange="S.m.a.epuise=this.checked"> Épuisé</label></div></div>
    <h3>Options et suppléments</h3>${opt}<button class="clair" onclick="A.gaGroupe('options')">+ groupe d'options</button>
    <h3>Formule / box (ce que la cuisine prépare)</h3><p class="petit muted">Laisser vide pour un plat simple. Chaque ligne part sur le poste choisi.</p>${form}<button class="clair" onclick="A.gaGroupe('formule')">+ élément de formule</button>
    <div class="boutons">${S.m.id ? `<button class="rouge" onclick="A.gArtSuppr()">Supprimer</button><span class="esp"></span>` : ''}<button onclick="A.fermer()">Annuler</button><button class="noir" onclick="A.gArtOk()">Enregistrer</button></div>`, true);
}
function gReglages(){
  const c = S.cfg, r = c.resto || {};
  return `<div class="grille2"><div class="carte"><h2>Restaurant (en-tête du ticket)</h2>
      <label>Nom</label><input id="gr-nom" value="${esc(r.nom)}"><label>Adresse</label><input id="gr-adr" value="${esc(r.adresse)}">
      <label>Téléphone</label><input id="gr-tel" value="${esc(r.tel)}"><label>Message en bas du ticket</label><input id="gr-pied" value="${esc(r.pied)}"></div>
    <div class="carte"><h2>Salle et caisse</h2>
      <div class="grille2"><div><label>Nombre de tables</label><input id="gr-nbt" inputmode="numeric" value="${c.nbTables}"></div><div><label>Frais de livraison (DA)</label><input id="gr-frais" inputmode="numeric" value="${c.fraisLivraison}"></div></div>
      <label>Noms des tables (facultatif, ex : 1=Terrasse 1, 2=VIP)</label><input id="gr-noms" value="${esc(Object.entries(c.tablesNoms || {}).map(([k, v])=>k + '=' + v).join(', '))}">
      <div class="grille2"><div><label>Remise max sans accord (%)</label><input id="gr-rem" inputmode="numeric" value="${c.remiseMax}"></div><div><label>Fin de journée (heure)</label><input id="gr-coup" inputmode="numeric" value="${c.coupureHeure}"></div></div>
      <label class="ligne" style="color:var(--texte)"><input type="checkbox" id="gr-ticket" style="width:auto" ${c.ticketAuto ? 'checked' : ''}> Imprimer le ticket client à chaque paiement</label>
      <label class="ligne" style="color:var(--texte)"><input type="checkbox" id="gr-tiroir" style="width:auto" ${c.tiroirAuto ? 'checked' : ''}> Ouvrir le tiroir à chaque paiement en espèces</label></div></div>
    <div class="carte" style="margin-top:12px"><h2>Postes de cuisine</h2><table class="t"><tr><th>Code</th><th>Nom</th><th>Nom arabe</th><th>Délai normal (min)</th><th>Bon papier</th></tr>
      ${(c.postes || []).map((p, i)=>`<tr><td>${esc(p.id)}</td><td><input id="gp-nom-${i}" value="${esc(p.nom)}"></td><td><input id="gp-ar-${i}" dir="rtl" value="${esc(p.nom_ar || '')}"></td><td><input id="gp-del-${i}" inputmode="numeric" value="${p.delai}"></td>
      <td><input type="checkbox" id="gp-pap-${i}" style="width:auto" ${(c.bonsPapier || {})[p.id] ? 'checked' : ''}></td></tr>`).join('')}</table>
      <p class="petit muted">Le bon change de couleur : orange au-delà du délai, rouge à 1,5 fois le délai.</p></div>
    <div style="margin-top:12px"><button class="noir gros" onclick="A.gReglagesOk()">Enregistrer les réglages</button></div>`;
}
function gPersonnel(){
  if(!S.gStaff){ api('gestion/staff-liste').then(l=>{ S.gStaff = l; rendre(); }).catch(e=>toast(e.message, true)); return '<p class="muted">Chargement…</p>'; }
  return `<div class="ligne"><h2 style="margin:0">Personnel</h2><span class="esp"></span><button class="noir" onclick="A.gStaff()">+ Employé</button></div>
    <p class="petit muted">Chaque employé a son code PIN (4 à 6 chiffres, différent pour chacun). Rôle = droits de départ, que vous pouvez ajuster.</p>
    <table class="t"><tr><th>Nom</th><th>Rôle</th><th>Statut</th><th></th></tr>${S.gStaff.map(s=>`<tr><td>${esc(s.nom)}</td><td>${esc(roleNom(s.role))}</td><td>${s.actif ? '<span class="puce vert">actif</span>' : '<span class="puce">désactivé</span>'}</td><td class="droite"><button class="lien" onclick="A.gStaff('${s.id}')">modifier</button></td></tr>`).join('')}</table>`;
}
function fenetreStaff(id){
  const s = (S.gStaff || []).find(x=>x.id === id) || { nom:'', role:'serveur', actif:true, droits:{}, remiseMax:null };
  S.m = { type:'staff', s:JSON.parse(JSON.stringify(s)), id };
  dessinerStaff();
}
const DROITS_ROLE = { admin:null, caissier:['commande', 'encaisser', 'remise', 'rapport', 'tiroir', 'cuisine'], serveur:['commande'], cuisine:['cuisine'] };
function dessinerStaff(){
  const s = S.m.s;
  const base = DROITS_ROLE[s.role];
  const droits = Object.entries(S.ref.DROITS).map(([k, v])=>{
    const val = s.droits[k] != null ? s.droits[k] : (base ? base.includes(k) : true);
    return `<label class="ligne" style="color:var(--texte);margin:4px 0"><input type="checkbox" style="width:auto" ${val ? 'checked' : ''} ${s.role === 'admin' ? 'disabled' : ''} onchange="S.m.s.droits['${k}']=this.checked"> ${esc(v)}</label>`;
  }).join('');
  ouvrirModal(`<h2>${S.m.id ? 'Modifier' : 'Nouvel'} employé</h2>
    <div class="grille2"><div><label>Nom</label><input value="${esc(s.nom)}" oninput="S.m.s.nom=this.value"></div>
    <div><label>Rôle</label><select onchange="S.m.s.role=this.value;S.m.s.droits={};A.redessiner()">${Object.entries(S.ref.ROLES).map(([k, v])=>`<option value="${k}" ${k === s.role ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div></div>
    <div class="grille2"><div><label>${S.m.id ? 'Nouveau code PIN (laisser vide pour garder)' : 'Code PIN'}</label><input inputmode="numeric" maxlength="6" type="password" autocomplete="new-password" oninput="S.m.s.pin=this.value"></div>
    <div><label>Remise max sans accord (%)</label><input inputmode="numeric" value="${s.remiseMax == null ? '' : s.remiseMax}" placeholder="${S.cfg.remiseMax} (général)" oninput="S.m.s.remiseMax=this.value"></div></div>
    <h3>Droits</h3>${droits}
    <label class="ligne" style="color:var(--texte);margin-top:10px"><input type="checkbox" style="width:auto" ${s.actif !== false ? 'checked' : ''} onchange="S.m.s.actif=this.checked"> Compte actif</label>
    <div class="boutons"><button onclick="A.fermer()">Annuler</button><button class="noir" onclick="A.gStaffOk()">Enregistrer</button></div>`);
}
function gImprimantes(){
  const l = S.gImp || (S.gImp = JSON.parse(JSON.stringify(S.cfg.imprimantes || [])));
  if(!S.impWin){ S.impWin = []; api('gestion/imprimantes-windows').then(x=>{ S.impWin = x || []; if(S.vue === 'gestion' && S.gestion === 'imprimantes') rendre(); }).catch(()=>{}); }
  const roles = [['caisse', 'Caisse (tickets, Z)']].concat((S.cfg.postes || []).map(p=>[p.id, 'Bons ' + p.nom]));
  const e = (S.etat && S.etat.impression) || {};
  return `<h2>Imprimantes</h2><p class="petit muted">Réseau : adresse IP (page d'autotest : bouton FEED maintenu à l'allumage), port 9100. USB : choisir l'imprimante installée dans Windows (ex. XP-80C).
    Une seule imprimante peut tout faire : cochez tous les rôles.</p>
    ${l.map((p, i)=>`<div class="carte" style="margin-bottom:10px"><div class="grille3"><div><label>Nom</label><input value="${esc(p.nom)}" oninput="S.gImp[${i}].nom=this.value"></div>
      <div><label>Branchement</label><select onchange="S.gImp[${i}].type=this.value;rendre()"><option value="reseau" ${p.type !== 'windows' ? 'selected' : ''}>Réseau (adresse IP)</option><option value="windows" ${p.type === 'windows' ? 'selected' : ''}>USB (imprimante Windows)</option></select></div>
      ${p.type === 'windows'
        ? `<div><label>Imprimante Windows</label><select onchange="S.gImp[${i}].nomWindows=this.value"><option value="">— choisir —</option>${(S.impWin || []).concat(p.nomWindows && !(S.impWin || []).includes(p.nomWindows) ? [p.nomWindows] : []).map(n=>`<option ${n === p.nomWindows ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>`
        : `<div><label>Adresse IP</label><input value="${esc(p.ip)}" placeholder="192.168.1.100" oninput="S.gImp[${i}].ip=this.value"></div>`}</div><div class="grille3">
      <div><label>Largeur (caractères)</label><select onchange="S.gImp[${i}].largeur=this.value">${[[48, '80 mm (48)'], [42, '80 mm police B (42)'], [32, '58 mm (32)']].map(([v, t])=>`<option value="${v}" ${Number(p.largeur) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div></div>
      <label>Rôles</label><div class="ligne wrap">${roles.map(([k, t])=>`<label class="ligne" style="color:var(--texte);margin:0 10px 0 0"><input type="checkbox" style="width:auto" ${(p.roles || []).includes(k) ? 'checked' : ''} onchange="A.gImpRole(${i},'${k}',this.checked)"> ${esc(t)}</label>`).join('')}</div>
      <div class="ligne" style="margin-top:10px">${e.etat && e.etat[p.id] ? (e.etat[p.id].ok ? '<span class="puce vert">OK ' + hhmm(e.etat[p.id].le) + '</span>' : '<span class="puce rouge">' + esc(e.etat[p.id].err) + '</span>') : ''}
      <span class="esp"></span>${p.id ? `<button class="clair" onclick="A.gImpTest('${p.id}')">Imprimer un test</button>` : ''}<button class="lien" onclick="S.gImp.splice(${i},1);rendre()">Retirer</button></div></div>`).join('')}
    <div class="ligne"><button class="clair" onclick="S.gImp.push({id:'',nom:'Xprinter',type:'reseau',ip:'',port:9100,largeur:48,roles:[]});rendre()">+ Imprimante</button><button class="noir" onclick="A.gImpOk()">Enregistrer</button></div>
    ${(e.file || []).length ? `<h3>Bons en attente d'impression</h3><table class="t">${e.file.map(j=>`<tr><td>${esc(j.titre)}</td><td>${hhmm(j.cree)}</td><td>${esc(j.err)}</td><td class="droite"><button class="lien" onclick="A.gImpAnnuler('${j.id}')">supprimer</button></td></tr>`).join('')}</table>` : ''}`;
}
function gClients(){
  return `<h2>Clients</h2><div class="ligne"><input id="gcl-q" placeholder="Téléphone ou nom" onkeydown="if(event.key==='Enter')A.gClChercher()"><button class="noir" onclick="A.gClChercher()">Chercher</button><button class="clair" onclick="A.gClient()">+ Client</button></div>
    <div id="gcl-res" style="margin-top:10px">${(S.gCl || []).map(c=>`<div class="itemcmd" onclick="A.gClient('${esc(c.tel)}')"><div class="esp"><b>${esc(c.nom || '—')}</b> · ${esc(c.tel)}<div class="petit muted">${esc(c.adresse || '')} · ${c.nb || 0} commande(s)</div></div>
      ${c.credit && c.credit.plafond ? '<span class="puce bleu">crédit ' + money(c.credit.solde) + ' / ' + money(c.credit.plafond) + '</span>' : ''}</div>`).join('')}</div>`;
}
function fenetreClient(c){
  c = c || { tel:'', nom:'', adresse:'', notes:'', credit:{ plafond:0, solde:0 } };
  ouvrirModal(`<h2>Client</h2><div class="grille2"><div><label>Téléphone</label><input id="cl-tel" value="${esc(c.tel)}" ${c.tel ? 'disabled' : ''}></div><div><label>Nom</label><input id="cl-nom" value="${esc(c.nom)}"></div></div>
    <label>Adresse</label><input id="cl-adr" value="${esc(c.adresse)}"><label>Notes</label><input id="cl-notes" value="${esc(c.notes || '')}">
    <label>Plafond de crédit (DA, 0 = pas de crédit)</label><input id="cl-plaf" inputmode="numeric" value="${(c.credit || {}).plafond || 0}">
    ${c.credit && c.credit.solde ? `<p>Doit actuellement : <b>${money(c.credit.solde)}</b></p>` : ''}
    ${(c.mouvements || []).length ? '<h3>Derniers mouvements</h3>' + c.mouvements.slice(-10).reverse().map(m=>`<div class="petit">${jourFr(m.jour)} · ${m.montant > 0 ? 'commande n°' + m.num : 'paiement'} · ${money(m.montant)} · ${esc(m.par)}</div>`).join('') : ''}
    <div class="boutons"><button onclick="A.fermer()">Annuler</button><button class="noir" onclick="A.gClientOk()">Enregistrer</button></div>`);
}
function gSynchro(){
  const s = S.cfg.sync || {}, e = (S.etat && S.etat.sync) || {};
  return `<div class="carte"><h2>Envoi vers l'application de gestion (Firebase)</h2>
    <p class="petit muted">Quand internet est là, la caisse envoie les commandes payées, le rapport Z et la carte vers Firebase (rubrique « Caisse maison » de l'application de gestion).
    Sans internet, tout est gardé et part au retour de la connexion. Utilisez le compte du programme du PC (le même que la synchro Resto Pro).</p>
    <label class="ligne" style="color:var(--texte)"><input type="checkbox" id="gs-actif" style="width:auto" ${s.actif ? 'checked' : ''}> Envoi activé</label>
    <div class="grille2"><div><label>Adresse e-mail du compte</label><input id="gs-email" value="${esc(s.email || '')}"></div><div><label>Mot de passe ${s.aMotdepasse ? '(déjà enregistré : laisser vide pour garder)' : ''}</label><input id="gs-mdp" type="password" autocomplete="new-password"></div></div>
    <div class="ligne" style="margin-top:12px"><button class="noir" onclick="A.gSyncOk()">Enregistrer</button><button class="clair" onclick="A.gSyncTest()">Envoyer maintenant</button></div>
    <p>État : ${e.enLigne ? '<span class="puce vert">connecté</span>' : e.enLigne === false ? '<span class="puce rouge">pas d\'envoi</span> ' + esc(e.err || '') : '<span class="puce">pas encore essayé</span>'}
    · ${e.enAttente || 0} document(s) en attente${e.dernier ? ' · dernier envoi ' + hhmm(e.dernier) : ''}</p></div>`;
}
function gEtat(){
  const e = S.etat || {};
  return `<div class="carte"><h2>État du système</h2><p>Version : <b>${esc(e.version)}</b> · Journée en cours : <b>${jourFr(e.jour)}</b> · Appareils connectés : <b>${e.appareils || 0}</b></p>
    <p>Adresse à taper sur les tablettes et téléphones (même Wi-Fi) :</p>${(e.adresses || []).map(a=>`<div style="font-size:22px;font-weight:800">http://${esc(a)}:${e.port}</div>`).join('')}
    <p class="petit muted">Conseil : donnez au PC une adresse fixe dans la box (réservation DHCP) pour qu'elle ne change pas.</p>
    <h3>Sauvegarde</h3><p class="petit muted">Les données sont dans le dossier « donnees » à côté du programme, avec une copie automatique à chaque clôture (30 jours gardés).</p>
    <button class="clair" onclick="A.gSauvegarde()">Télécharger une sauvegarde maintenant</button></div>`;
}

/* ======================= Actions ======================= */
const A = {
  fermer(){ fermerModal(); },
  redessiner(){ if(S.m && S.m.type === 'staff') dessinerStaff(); },
  async premierAdmin(){
    try{ const r = await api('premier-admin', { nom:$('#pa-nom').value, pin:$('#pa-pin').value, appareil:navigator.userAgent.slice(0, 60) }); S.jeton = r.jeton; ls.set('jeton', r.jeton); S.vue = 'gestion'; await recharger(); ouvrirFlux(); }
    catch(e){ toast(e.message, true); }
  },
  choisirNom(id){ S.connexion = { staff:id, pin:'' }; rendreConnexion(); },
  async pin(k){
    const C = S.connexion;
    if(k === '<') C.pin = C.pin.slice(0, -1);
    else if(k === 'ok'){
      if(C.pin.length < 4) return;
      try{ const r = await api('connexion', { staff:C.staff, pin:C.pin, appareil:navigator.userAgent.slice(0, 60) }); S.jeton = r.jeton; ls.set('jeton', r.jeton); await recharger(); ouvrirFlux(); return; }
      catch(e){ toast(e.message, true); C.pin = ''; }
    }
    else if(C.pin.length < 6) C.pin += k;
    rendreConnexion();
    if(C.pin.length === 6) A.pin('ok');
  },
  menuMoi(){
    ouvrirModal(`<h2>${esc(S.moi.nom)}</h2><p class="muted">${esc(roleNom(S.moi.role))}</p>
      <p class="petit muted">Sur une tablette de cuisine, restez connecté : l'écran reste ouvert sur votre poste.</p>
      <div class="boutons"><button onclick="A.fermer()">Fermer</button><button class="rouge" onclick="A.deconnexion()">Se déconnecter</button></div>`);
  },
  async deconnexion(){ try{ await api('deconnexion'); }catch(e){} fermerModal(); deconnecte(); },
  vue(v){ S.vue = v; ls.set('vue', v); S.cmdId = null; S.recherche = ''; if(v === 'credit') S.creditListe = null; if(v === 'rapport'){ S.rapport = null; S.histo = null; } if(v === 'gestion'){ S.gStaff = null; S.gImp = null; } rendre(); window.scrollTo(0, 0); },
  async ouvrirTable(t){
    const c = await act('cmd/creer', { type:'salle', table:t });
    if(c){ S.cmdId = c.id; S.vue = 'cmd'; S.recherche = ''; rendre(); }
  },
  async nouvelle(type){
    const c = await act('cmd/creer', { type });
    if(c){ S.cmdId = c.id; S.vue = 'cmd'; S.recherche = ''; rendre(); if(type === 'livraison') fenetreInfos(); }
  },
  async ouvrir(id, charger){
    if(charger && !S.cmds[id]){ const c = await act('cmd/get', { id }); if(!c) return; }
    S.cmdId = id; S.vue = 'cmd'; S.recherche = ''; rendre(); window.scrollTo(0, 0);
  },
  cat(id){ S.cat = id; S.recherche = ''; rendre(); },
  rech(v){ S.recherche = v; rendre(); },
  art(id){
    const a = S.carte.arts.find(x=>x.id === id); if(!a) return;
    if(a.epuise){ toast(a.nom + ' est épuisé', true); return; }
    const choixMultiples = (a.formule || []).some(g=>g.choix.length > 1);
    if(choixMultiples || (a.options || []).length) return fenetreArticle(a);
    act('cmd/ajouter', { id:S.cmdId, items:[{ art:id, qte:1 }] });
  },
  mChoix(gi, ci){ S.m.choix[gi] = ci; dessinerArticle(); },
  mOpt(gi, ci){
    const a = S.carte.arts.find(x=>x.id === S.m.art), g = a.options[gi], l = S.m.opts[gi];
    const i = l.indexOf(ci);
    if(i >= 0) l.splice(i, 1); else if(g.multi) l.push(ci); else S.m.opts[gi] = [ci];
    dessinerArticle();
  },
  mQte(d){ S.m.qte = Math.max(1, S.m.qte + d); dessinerArticle(); },
  async mAjouter(){
    const m = S.m;
    const r = await act('cmd/ajouter', { id:S.cmdId, items:[{ art:m.art, qte:m.qte, opts:m.opts, choix:m.choix, note:m.note }] });
    if(r){ S.m.fini = true; fermerModal(); }
  },
  ligne(lid){ const c = cmdCourante(); const l = c && c.lignes.find(x=>x.id === lid); if(l) fenetreLigne(l); },
  async lQte(q){ const r = await act('cmd/ligne', { id:S.cmdId, lid:S.m.lid, qte:q, supprimer:q <= 0 }); if(r){ if(q <= 0) fermerModal(); else fenetreLigne(r.lignes.find(x=>x.id === S.m.lid)); } },
  async lNote(){ const r = await act('cmd/ligne', { id:S.cmdId, lid:S.m.lid, note:$('#l-note').value }); if(r) fermerModal(); },
  async lAnnuler(){ const r = await act('cmd/annuler-ligne', { id:S.cmdId, lid:S.m.lid, motif:$('#l-motif').value }, 'Plat annulé'); if(r) fermerModal(); },
  async lOffrir(retirer){ const r = await act('cmd/offrir', { id:S.cmdId, lid:S.m.lid, motif:retirer ? '' : $('#l-motif').value, annuler:!!retirer }, retirer ? 'OK' : 'Plat offert'); if(r) fermerModal(); },
  async envoyer(){ const r = await act('cmd/envoyer', { id:S.cmdId }, 'Envoyé en cuisine'); if(r && S.moi.role === 'serveur'){ S.vue = 'salle'; S.cmdId = null; rendre(); } },
  async imprimer(quoi){ await act('cmd/imprimer', { id:S.cmdId, quoi }, quoi === 'addition' ? 'Addition imprimée' : 'Impression lancée'); },
  infos(){ fenetreInfos(); },
  iType(b){ document.querySelectorAll('#i-type button').forEach(x=>x.classList.toggle('actif', x === b)); },
  async iTel(v){
    const box = $('#i-sugg'); if(!box) return;
    if(v.replace(/\s/g, '').length < 3){ box.innerHTML = ''; return; }
    try{
      const l = await api('clients/chercher', { q:v });
      box.innerHTML = l.map(c=>`<button onclick="A.iClient('${esc(c.tel)}')">${esc(c.tel)} · ${esc(c.nom || '')}${c.credit && c.credit.solde ? ' · doit ' + money(c.credit.solde) : ''}</button>`).join('');
      A._sugg = l;
    }catch(e){}
  },
  iClient(tel){ const c = (A._sugg || []).find(x=>x.tel === tel); if(!c) return; $('#i-tel').value = c.tel; $('#i-nom').value = c.nom || ''; $('#i-adr').value = c.adresse || ''; $('#i-sugg').innerHTML = ''; },
  async iEnregistrer(){
    const t = document.querySelector('#i-type button.actif');
    const r = await act('cmd/maj', { id:S.cmdId, type:t ? t.dataset.v : undefined, table:$('#i-table').value, couverts:$('#i-couv').value,
      client:{ tel:$('#i-tel').value, nom:$('#i-nom').value, adresse:$('#i-adr').value }, livreur:$('#i-liv').value, note:$('#i-note').value, fraisLivraison:$('#i-frais').value });
    if(r) fermerModal();
  },
  plus(){ fenetrePlus(); },
  async remise(){ const r = await act('cmd/remise', { id:S.cmdId, type:$('#r-type').value, val:$('#r-val').value, motif:$('#r-motif').value }, 'Remise appliquée'); if(r) fermerModal(); },
  async remiseRetirer(){ const r = await act('cmd/remise', { id:S.cmdId, retirer:true }); if(r) fermerModal(); },
  async nature(n){
    let motif = '';
    if(n !== 'normal'){ motif = prompt('Motif (ex : repas de Karim, client mécontent…)') || ''; if(!motif) return; }
    const r = await act('cmd/maj', { id:S.cmdId, nature:n, motif }); if(r) fermerModal();
  },
  async fusionner(){ const r = await act('cmd/fusionner', { de:S.cmdId, vers:$('#f-vers').value }, 'Commandes rassemblées'); if(r){ fermerModal(); S.cmdId = r.id; rendre(); } },
  async annulerCmd(){
    const c = cmdCourante();
    if(!confirm('Annuler la commande n°' + c.num + ' ?')) return;
    const r = await act('cmd/annuler', { id:S.cmdId, motif:$('#a-motif').value }, 'Commande annulée');
    if(r){ fermerModal(); S.vue = 'salle'; S.cmdId = null; rendre(); }
  },
  encaisser(){ fenetrePaiement(); },
  pPartage(p){ S.m.partage = p; S.m.montant = ''; S.m.lignes = []; dessinerPaiement(); },
  pN(d){ S.m.n = Math.max(2, S.m.partsPayees + 1, Math.min(20, S.m.n + d)); dessinerPaiement(); },
  pLigne(id){ const l = S.m.lignes, i = l.indexOf(id); if(i >= 0) l.splice(i, 1); else l.push(id); dessinerPaiement(); },
  pMode(k){ S.m.mode = k; dessinerPaiement(); },
  pRecu(v){ S.m.recu = String(v); dessinerPaiement(); },
  pMaj(){
    const c = cmdCourante(), m = S.m, reste = c.total - (c.paye || 0);
    const montant = Math.min(reste, m.partage ? m.calc : (m.montant !== '' ? num(m.montant) : reste)), recu = num(m.recu);
    m.calc = montant;
    const el = $('#p-rendu'); if(el) el.innerHTML = m.mode === 'especes' && recu ? (recu >= montant ? 'À rendre : ' + money(recu - montant) : '<span style="color:var(--rouge)">Il manque ' + money(montant - recu) + '</span>') : '';
    const b = document.querySelector('.modal .boutons button.vert'); if(b){ b.textContent = 'Valider ' + money(montant); b.disabled = !(montant > 0 || reste === 0); }
  },
  async pBons(){ await act('cmd/imprimer', { id:S.cmdId, quoi:'parts', n:S.m.n }, 'Bons imprimés'); },
  async pValider(){
    const m = S.m, c = cmdCourante();
    const ticket = $('#p-ticket') && $('#p-ticket').checked;
    const r = await act('cmd/payer', { id:S.cmdId, mode:m.mode, montant:m.calc, recu:m.mode === 'especes' && m.recu ? num(m.recu) : null, lignes:m.partage === 'plats' ? m.lignes : null, ticket });
    if(!r) return;
    if(r.statut === 'payee'){
      const rendu = m.mode === 'especes' && m.recu ? num(m.recu) - m.calc : 0;
      S.m.fini = true; fermerModal();
      toast('Payée' + (rendu > 0 ? ' · rendre ' + money(rendu) : ''));
      if(r.type === 'salle' || etatCuisine(r) === 'servie' || !etatCuisine(r)){ S.vue = 'salle'; S.cmdId = null; }
      rendre();
    } else { if(m.partage === 'egal') m.partsPayees++; S.m.montant = ''; S.m.recu = ''; S.m.lignes = []; dessinerPaiement(); toast('Paiement enregistré, reste ' + money(r.total - r.paye)); }
  },
  async pAnnuler(pid){ if(!confirm('Annuler ce paiement ?')) return; const r = await act('cmd/annuler-paiement', { id:S.cmdId, pid }); if(r){ if(S.m && S.m.type === 'pay') dessinerPaiement(); else fermerModal(); } },
  voirPaiements(){
    const c = cmdCourante();
    S.m = { type:'vpay' };
    ouvrirModal(`<h2>Paiements · n°${c.num}</h2>${c.paiements.map(p=>`<div class="ligne"><span>${hhmm(p.le)} ${esc(S.ref.MODES[p.mode])} · ${esc(p.par)}</span><span class="esp"></span><b>${money(p.montant)}</b><button class="lien" onclick="A.pAnnuler('${p.id}')">annuler</button></div>`).join('')}
      <p class="petit muted">Annuler un paiement rouvre la commande (accord d'un responsable si besoin).</p><div class="boutons"><button onclick="A.fermer()">Fermer</button></div>`);
  },
  async tiroir(){ await act('tiroir', {}, 'Tiroir ouvert'); },
  poste(p){ S.poste = p; ls.set('poste', p); rendre(); },
  async kPart(id, lid, pi, statut){ await act('cuisine/statut', { id, lid, pi, statut }); },
  async kTout(id, envoi){ await act('cuisine/statut', { id, envoi, poste:S.poste, statut:'pret' }); },
  async sortie(id){ await act('cuisine/sortie', { id }); },
  epuises(){
    const arts = S.carte.arts.filter(a=>!a.supprime && a.actif !== false && posteArt(a) === S.poste);
    S.m = { type:'epuises' };
    ouvrirModal(`<h2>Plats épuisés · ${esc(nomPoste(S.poste))}</h2><p class="petit muted">Touchez un plat pour le marquer épuisé (la caisse ne pourra plus le vendre).</p>
      <div class="choix">${arts.map(a=>`<button class="${a.epuise ? 'actif' : ''}" onclick="A.epuise('${a.id}',${!a.epuise})">${a.epuise ? '⛔ ' : ''}${esc(a.nom)}</button>`).join('')}</div><div class="boutons"><button onclick="A.fermer()">Fermer</button></div>`);
  },
  async epuise(id, v){ const r = await act('carte/epuise', { id, val:v }); if(r){ const a = S.carte.arts.find(x=>x.id === id); if(a) a.epuise = v; A.epuises(); } },
  async rembourser(tel){
    const c = S.creditListe.find(x=>x.tel === tel);
    const m = prompt(c.nom + ' doit ' + money(c.credit.solde) + '. Montant payé (DA) :', c.credit.solde); if(!m) return;
    const mode = confirm('Payé en espèces ? (Annuler = TPE / BaridiMob)') ? 'especes' : (confirm('Par TPE ? (Annuler = BaridiMob)') ? 'tpe' : 'baridimob');
    const r = await act('clients/rembourser', { tel, montant:num(m), mode }, 'Paiement enregistré');
    if(r){ S.creditListe = null; rendre(); }
  },
  rJour(j){ S.rapportJour = j; S.rapport = null; if(S.histo) S.histo.jourCmds = null; rendre(); },
  async rImprimer(){ await act('rapport/imprimer', { jour:S.rapport.jour }, 'Rapport imprimé'); },
  async rCloturer(){
    const R = S.rapport;
    if(!confirm('Clôturer la journée du ' + jourFr(R.jour) + ' ? Le rapport Z sera imprimé et les nouvelles commandes iront sur la journée suivante.')) return;
    let r = await act('rapport/cloturer', { jour:R.jour }, 'Journée clôturée');
    if(!r && R.ouvertes.length && confirm('Il reste des commandes ouvertes. Clôturer quand même ? (elles resteront ouvertes)')) r = await act('rapport/cloturer', { jour:R.jour, forcer:true }, 'Journée clôturée');
    if(r){ S.rapport = r; rendre(); }
  },
  async rHisto(){ const h = await act('historique', { jour:S.rapport.jour }); if(h){ S.histo = Object.assign(h, { jourCmds:S.rapport.jour }); for(const c of h.cmds) if(!S.cmds[c.id]) S.cmds[c.id] = c; rendre(); } },
  gOnglet(o){ S.gestion = o; ls.set('gestion-onglet', o); S.gStaff = null; S.gImp = null; rendre(); },
  gCat(id){ S.m = { type:'gcat' }; fenetreCat(id); },
  async gCatOk(id){
    const r = await act('gestion/cat', { id:id || undefined, nom:$('#gc-nom').value, nom_ar:$('#gc-ar').value, nom_en:$('#gc-en').value, poste:$('#gc-poste').value === 'aucun' ? '' : $('#gc-poste').value, ordre:$('#gc-ordre').value }, 'Enregistré');
    if(r) fermerModal();
  },
  async gCatSuppr(id){ if(!confirm('Supprimer cette catégorie ?')) return; const r = await act('gestion/cat', { id, supprimer:true }, 'Supprimée'); if(r) fermerModal(); },
  gArt(id){ fenetreArt(id); },
  gaGroupe(k){ S.m.a[k].push(k === 'options' ? { titre:'', multi:false, oblig:false, choix:[{ n:'', sup:0 }] } : { titre:'', choix:[{ n:'', poste:(S.cfg.postes[0] || {}).id }] }); dessinerArt(); },
  gaChoix(k, gi){ S.m.a[k][gi].choix.push(k === 'options' ? { n:'', sup:0 } : { n:'', poste:(S.cfg.postes[0] || {}).id }); dessinerArt(); },
  gaSuppr(k, gi){ S.m.a[k].splice(gi, 1); dessinerArt(); },
  gaSupprChoix(k, gi, ci){ S.m.a[k][gi].choix.splice(ci, 1); dessinerArt(); },
  async gArtOk(){ const r = await act('gestion/art', Object.assign({}, S.m.a, { id:S.m.id || undefined }), 'Plat enregistré'); if(r){ S.m.fini = true; fermerModal(); } },
  async gArtSuppr(){ if(!confirm('Supprimer ce plat de la carte ?')) return; const r = await act('gestion/art', { id:S.m.id, supprimer:true }, 'Supprimé'); if(r) fermerModal(); },
  async gReglagesOk(){
    const noms = {}; $('#gr-noms').value.split(',').forEach(x=>{ const [k, v] = x.split('='); if(k && v && k.trim() && v.trim()) noms[k.trim()] = v.trim(); });
    const postes = (S.cfg.postes || []).map((p, i)=>({ id:p.id, nom:$('#gp-nom-' + i).value, nom_ar:$('#gp-ar-' + i).value, delai:$('#gp-del-' + i).value }));
    const bonsPapier = {}; (S.cfg.postes || []).forEach((p, i)=>{ bonsPapier[p.id] = $('#gp-pap-' + i).checked; });
    const r = await act('gestion/cfg', { resto:{ nom:$('#gr-nom').value, adresse:$('#gr-adr').value, tel:$('#gr-tel').value, pied:$('#gr-pied').value },
      nbTables:$('#gr-nbt').value, tablesNoms:noms, fraisLivraison:$('#gr-frais').value, remiseMax:$('#gr-rem').value, coupureHeure:$('#gr-coup').value,
      ticketAuto:$('#gr-ticket').checked, tiroirAuto:$('#gr-tiroir').checked, postes, bonsPapier }, 'Réglages enregistrés');
    if(r){ S.cfg = r; rendre(); }
  },
  gStaff(id){ fenetreStaff(id); },
  async gStaffOk(){ const s = S.m.s; const r = await act('gestion/staff', { id:S.m.id || undefined, nom:s.nom, role:s.role, pin:s.pin, actif:s.actif !== false, droits:s.droits, remiseMax:s.remiseMax }, 'Employé enregistré'); if(r){ S.m.fini = true; fermerModal(); S.gStaff = null; rendre(); } },
  gImpRole(i, k, on){ const r = S.gImp[i].roles || (S.gImp[i].roles = []); const j = r.indexOf(k); if(on && j < 0) r.push(k); if(!on && j >= 0) r.splice(j, 1); },
  async gImpOk(){ const r = await act('gestion/cfg', { imprimantes:S.gImp }, 'Imprimantes enregistrées'); if(r){ S.cfg = r; S.gImp = null; rendre(); } },
  async gImpTest(id){ await act('gestion/test-imprimante', { id }, 'Test envoyé'); },
  async gImpAnnuler(id){ await act('gestion/annuler-impression', { id }); },
  async gClChercher(){ const q = $('#gcl-q').value; const l = await act('clients/chercher', { q }); if(l){ S.gCl = l; rendre(); const i = $('#gcl-q'); if(i) i.value = q; } },
  async gClient(tel){ S.m = { type:'client' }; let c = null; if(tel) c = await act('clients/get', { tel }); fenetreClient(c); },
  async gClientOk(){ const r = await act('clients/enregistrer', { tel:$('#cl-tel').value, nom:$('#cl-nom').value, adresse:$('#cl-adr').value, notes:$('#cl-notes').value, plafond:$('#cl-plaf').value }, 'Client enregistré'); if(r){ fermerModal(); S.gCl = [r]; rendre(); } },
  async gSyncOk(){ const r = await act('gestion/cfg', { sync:{ actif:$('#gs-actif').checked, email:$('#gs-email').value, motdepasse:$('#gs-mdp').value } }, 'Enregistré'); if(r){ S.cfg = r; rendre(); } },
  async gSyncTest(){ await act('gestion/sync-maintenant', {}, 'Envoi lancé…'); },
  async gSauvegarde(){
    const d = await act('gestion/sauvegarde'); if(!d) return;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(d)], { type:'application/json' }));
    a.download = 'caisse-sauvegarde-' + new Date().toISOString().slice(0, 10) + '.json'; a.click();
  }
};
window.A = A; window.S = S; window.rendre = rendre;

demarrer();
