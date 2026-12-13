/* Allo Sushi Gestion — rubrique « Ma carte » (plats, prix, menu QR) */
/* ==================== MODULE MA CARTE ====================
   Données Firestore :
   - carte_plats/{id}         : un document par plat (id stable, ex. p_california_saumon)
       { id, nom, nom_ar, desc, desc_ar, cat, ordre, type (plat|formule|boisson|supplement), prix (DA entier),
         prixAnciens:[{prix, jusqu}], rp:[clés fi_key des noms Resto Pro liés], fiche (clé ss_cfg.fiches ou ''),
         poste (wok|sushi|boisson|aucun), canaux:['salle','emporter','livraison'], options:[{n, sup}],
         actif, epuise, surQR, photo, majLe, majPar }
   - carte_config/categories  : { liste:[{ id, nom, nom_ar, ordre, surQR }] }
   - carte_config/reglages    : { ecartes:{ <clé Resto Pro>:{ n, le, par } } } (noms écartés par l'assistant de reprise)
   Lot 1 : liste des plats par catégorie (« Quels plats je vends ? »).
   Lot 2 : assistant de reprise (administrateur) : propose les plats vendus dans Resto Pro (60 derniers jours)
           et les fiches techniques de SOP Stock qui ne sont pas encore dans la carte.
   Préfixe des fonctions et variables : cr_ (aucune autre rubrique ne l'utilise). */
const cr_platsCol = db.collection('carte_plats');
const cr_cfgCol = db.collection('carte_config');
const CR_JOURS = 60;                                   // période lue dans Resto Pro pour l'assistant
const CR_CANAUX = ['salle', 'emporter', 'livraison'];
/* Catégories proposées tant que l'administrateur n'en a pas créé (enregistrées à la première utilisation) */
const CR_CATS_DEFAUT = [
  { id:'sushi',       nom:'Sushi',         nom_ar:'', ordre:10, surQR:true },
  { id:'wok',         nom:'Wok',           nom_ar:'', ordre:20, surQR:true },
  { id:'nems_gyoza',  nom:'Nems & gyoza',  nom_ar:'', ordre:30, surQR:true },
  { id:'crispy',      nom:'Crispy',        nom_ar:'', ordre:40, surQR:true },
  { id:'formules',    nom:'Formules',      nom_ar:'', ordre:50, surQR:true },
  { id:'desserts',    nom:'Desserts',      nom_ar:'', ordre:60, surQR:true },
  { id:'boissons',    nom:'Boissons',      nom_ar:'', ordre:70, surQR:true },
  { id:'supplements', nom:'Suppléments',   nom_ar:'', ordre:80, surQR:true }
];

/* État de la rubrique (tout est en mémoire, rien dans le téléphone) */
const CR = {
  started:false, un:[],
  plats:[], platsOk:false, cats:null, catsOk:false, regl:{}, reglOk:false, err:'',
  // assistant de reprise
  rp:null, rpLoading:false, rpErr:'', rpAt:'', fiches:{}, drinks:{}, catSel:{}, confirm:'', busy:false, msg:'', msgOk:true, showEcartes:false
};

/* ---------- petits outils ---------- */
const cr_key = (n)=>(typeof rp_normName === 'function') ? rp_normName(n) : String(n || '').replace(/\s+/g, ' ').trim().toLowerCase();   // même clé que fi_key (SOP Stock)
const cr_clean = (n)=>String(n || '').replace(/\s+/g, ' ').trim();
const cr_money = (n)=>Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/ | /g, ' ') + ' DA';
const cr_qty = (q)=>{ q = Number(q) || 0; return Math.abs(q - Math.round(q)) < 0.005 ? String(Math.round(q)) : String(Math.round(q * 100) / 100).replace('.', ','); };
const cr_date = (iso)=>{ const p = String(iso || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : String(iso || ''); };
const cr_isAdm = ()=>!!(session && session.isAdmin);
const cr_errTxt = (e)=>{
  const c = (e && e.code) || '';
  if(c === 'permission-denied') return "Accès refusé par la base de données (les règles Firebase de « Ma carte » ne sont peut-être pas encore publiées).";
  return (e && e.message) ? e.message : String(e || 'erreur inconnue');
};
/* Catégories : celles enregistrées, sinon celles par défaut (pas encore créées) */
function cr_catList(){
  const l = (CR.cats && Array.isArray(CR.cats.liste) && CR.cats.liste.length) ? CR.cats.liste : CR_CATS_DEFAUT;
  return l.slice().sort((a, b)=>(Number(a.ordre) || 0) - (Number(b.ordre) || 0) || String(a.nom).localeCompare(String(b.nom), 'fr'));
}
const cr_catName = (id)=>{ const c = cr_catList().find(x=>x.id === id); return c ? c.nom : ''; };
/* Identifiant stable d'un plat à partir de son nom (ex. « California saumon » → p_california_saumon) */
function cr_slug(nom, taken){
  let s = String(nom || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  if(!s) s = 'plat';
  let id = 'p_' + s, i = 2;
  while(taken.has(id)){ id = 'p_' + s + '_' + i; i++; }
  return id;
}

/* ---------- démarrage : écoute des plats et des réglages (petits documents) ---------- */
function cr_start(){
  if(!CR.started){
    CR.started = true;
    CR.un.push(cr_platsCol.onSnapshot(s=>{
      CR.plats = s.docs.map(d=>Object.assign({}, d.data() || {}, { id:d.id })); CR.platsOk = true; CR.err = ''; cr_render();
    }, e=>{ CR.err = cr_errTxt(e); CR.platsOk = true; cr_render(); }));
    CR.un.push(cr_cfgCol.doc('categories').onSnapshot(s=>{ CR.cats = s.exists ? (s.data() || {}) : null; CR.catsOk = true; cr_render(); }, e=>{ console.warn('Ma carte — catégories :', e); CR.catsOk = true; cr_render(); }));
    CR.un.push(cr_cfgCol.doc('reglages').onSnapshot(s=>{ CR.regl = s.exists ? (s.data() || {}) : {}; CR.reglOk = true; cr_render(); }, e=>{ console.warn('Ma carte — réglages :', e); CR.reglOk = true; cr_render(); }));
  }
  if(cr_isAdm() && !CR.rp && !CR.rpLoading && !CR.rpErr) cr_loadRp();   // assistant : une seule lecture à l'ouverture
  cr_render();
}

/* ---------- assistant : lecture des ventes Resto Pro (60 jours) et des fiches techniques — une seule fois, puis bouton « Actualiser » ---------- */
async function cr_loadRp(){
  if(!cr_isAdm() || CR.rpLoading) return;
  CR.rpLoading = true; CR.rpErr = ''; cr_render();
  try{
    const to = todayISO(), d0 = new Date(); d0.setDate(d0.getDate() - (CR_JOURS - 1));
    const from = toLocalISO(d0);
    const FP = firebase.firestore.FieldPath.documentId();
    const [snap, cfgSnap] = await Promise.all([
      db.collection('restopro_jours').where(FP, '>=', from).where(FP, '<=', to).get(),
      db.collection('mise_en_place').doc('ss_cfg').get()
    ]);
    const cfg = cfgSnap.exists ? (cfgSnap.data() || {}) : {};
    CR.fiches = (cfg.fiches && typeof cfg.fiches === 'object') ? cfg.fiches : {};
    CR.drinks = await cr_drinkKeys(cfg);
    CR.rp = cr_compute(snap.docs.map(d=>Object.assign({ id:d.id }, d.data() || {})), from, to);
    CR.rpAt = new Date().toISOString();
  }catch(e){
    CR.rpErr = cr_errTxt(e);
  }
  CR.rpLoading = false; cr_render();
}

/* Noms Resto Pro des boissons (suivies dans SOP Stock › « Canettes et eau ») : même règle que fi_isDrink */
async function cr_drinkKeys(cfg){
  let cans = [];
  const listRp = (it)=>{ const x = it && it.rp; if(Array.isArray(x)) return x.filter(l=>l && l.n); return String(x || '').split(';').map(n=>n.trim()).filter(Boolean).map(n=>({ n })); };
  if(cfg.cans !== undefined && cfg.cans !== null){
    cans = Object.keys(cfg.cans).filter(k=>cfg.cans[k] && !cfg.cans[k].del).map(k=>cfg.cans[k]);
  } else {   // anciens réglages : liste des canettes dans mise_en_place/ckcfg
    try{ const s = await db.collection('mise_en_place').doc('ckcfg').get(); const c = s.exists ? (s.data() || {}) : {}; cans = (((c.stk || {}).items) || []).filter(i=>i && i.k === 'can'); }catch(e){}
  }
  const o = {};
  cans.forEach(it=>listRp(it).forEach(l=>{ const k = cr_key(l.n); if(k) o[k] = true; }));
  return o;
}

/* Regroupe les lignes de plats vendues par nom Resto Pro (clé fi_key) : nom, dernier prix unitaire > 0, quantité, dernière vente */
function cr_compute(days, from, to){
  const map = {}; let daysDetail = 0;
  days.sort((a, b)=>a.id < b.id ? -1 : 1).forEach(day=>{
    if(day.lignes) daysDetail++;
    (day.tickets || []).forEach(t=>{
      const when = day.id + ' ' + String(t.h || '');
      (Array.isArray(t.l) ? t.l : []).forEach(l=>{
        if(l.p && String(l.p) !== String(l.i)) return;          // commentaire attaché à un article, pas un plat
        const k = cr_key(l.n); if(!k || CR.drinks[k]) return;   // boissons retirées
        const q = Number(l.q) || 0, m = Number(l.m) || 0;
        let pu = Number(l.pu) || 0; if(!(pu > 0) && m > 0 && q) pu = m / q;
        const o = map[k] || (map[k] = { k, n:cr_clean(l.n), q:0, pu:0, puAt:'', last:'' });
        o.q += q;
        if(day.id > o.last) o.last = day.id;
        if(pu > 0 && when >= o.puAt){ o.pu = pu; o.puAt = when; o.n = cr_clean(l.n); }
      });
    });
  });
  /* fiches techniques de SOP Stock sans vente sur la période */
  Object.keys(CR.fiches).forEach(k=>{
    if(map[k] || CR.drinks[k]) return;
    const f = CR.fiches[k] || {};
    map[k] = { k, n:cr_clean(f.n) || k, q:0, pu:0, puAt:'', last:'', sansVente:true };
  });
  const list = Object.keys(map).map(k=>map[k]).sort((a, b)=>(b.q - a.q) || a.n.localeCompare(b.n, 'fr'));
  return { list, from, to, nbDays:days.length, daysDetail };
}
const cr_hasFiche = (k)=>{ const f = CR.fiches[k]; return !!(f && !f.none && Array.isArray(f.v) && f.v.length); };

/* Noms Resto Pro déjà reliés à un plat de la carte */
function cr_linked(){ const s = new Set(); CR.plats.forEach(p=>(Array.isArray(p.rp) ? p.rp : []).forEach(k=>{ const x = cr_key(k); if(x) s.add(x); })); return s; }
const cr_ecartes = ()=>(CR.regl && CR.regl.ecartes && typeof CR.regl.ecartes === 'object') ? CR.regl.ecartes : {};

/* Catégorie proposée d'après le nom (simple suggestion, l'administrateur peut la changer) */
function cr_guessCat(n){
  const s = String(n || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(), ids = new Set(cr_catList().map(c=>c.id));
  const pick = (id)=>ids.has(id) ? id : '';
  if(/suppl|\bsupp\b|\bextra\b|sauce/.test(s)) return pick('supplements');
  if(/menu|formule|box|plateau|combo/.test(s)) return pick('formules');
  if(/dessert|tiramisu|mochi|fondant|cheesecake|glace|crepe|brownie|cookie/.test(s)) return pick('desserts');
  if(/\bnems?\b|gyoza|samoussa|spring/.test(s)) return pick('nems_gyoza');
  if(/crispy|tempura|pane/.test(s)) return pick('crispy');
  if(/\bwok\b|nouille|noodle|riz saute|ramen|udon|pad thai|yakisoba/.test(s)) return pick('wok');
  if(/maki|california|sushi|sashimi|roll|nigiri|temaki|chirashi|poke|futomaki|uramaki|spring roll/.test(s)) return pick('sushi');
  return '';
}
const cr_selCat = (k, n)=>CR.catSel[k] !== undefined ? CR.catSel[k] : cr_guessCat(n);

/* Poste et type devinés d'après la catégorie choisie */
function cr_catKind(catId){
  const c = cr_catList().find(x=>x.id === catId) || {};
  return (String(c.id || '') + ' ' + String(c.nom || '')).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}
function cr_guessPoste(catId){
  const s = cr_catKind(catId);
  if(/\bwok\b/.test(s)) return 'wok';
  if(/sushi|crispy/.test(s)) return 'sushi';
  if(/boisson/.test(s)) return 'boisson';
  return 'aucun';
}
function cr_guessType(catId){
  const s = cr_catKind(catId);
  if(/formule/.test(s)) return 'formule';
  if(/boisson/.test(s)) return 'boisson';
  if(/suppl/.test(s)) return 'supplement';
  return 'plat';
}

/* Crée les catégories par défaut dans carte_config/categories si elles n'existent pas encore */
async function cr_ensureCats(){
  if(CR.cats && Array.isArray(CR.cats.liste) && CR.cats.liste.length) return;
  const s = await cr_cfgCol.doc('categories').get();
  const d = s.exists ? (s.data() || {}) : {};
  if(Array.isArray(d.liste) && d.liste.length){ CR.cats = d; return; }
  const liste = CR_CATS_DEFAUT.map(c=>Object.assign({}, c));
  await cr_cfgCol.doc('categories').set({ liste, majLe:new Date().toISOString(), majPar:session.username }, { merge:true });
  CR.cats = { liste };
}

/* Fabrique le document d'un nouveau plat à partir d'un nom Resto Pro */
function cr_newPlat(x, catId, taken, ordre){
  const id = cr_slug(x.n, taken); taken.add(id);
  return { id, data:{
    id, nom:x.n, nom_ar:'', desc:'', desc_ar:'', cat:catId, ordre,
    type:cr_guessType(catId), prix:Math.round(Number(x.pu) || 0), prixAnciens:[],
    rp:[x.k], fiche:CR.fiches[x.k] ? x.k : '', poste:cr_guessPoste(catId),
    canaux:CR_CANAUX.slice(), options:[], actif:true, epuise:false, surQR:true, photo:'',
    majLe:new Date().toISOString(), majPar:session.username
  } };
}
const cr_nextOrdre = (catId)=>CR.plats.filter(p=>p.cat === catId).reduce((m, p)=>Math.max(m, Number(p.ordre) || 0), 0) + 10;
const cr_findCand = (k)=>(CR.rp && CR.rp.list || []).find(x=>x.k === k);
function cr_say(txt, ok){ CR.msg = txt; CR.msgOk = ok !== false; }

/* ---------- actions de l'assistant ---------- */
function cr_setCat(k, v){ CR.catSel[k] = v; CR.confirm = ''; cr_render(); }

async function cr_add(k){
  if(!cr_isAdm() || CR.busy) return;
  const x = cr_findCand(k); if(!x) return;
  const catId = cr_selCat(k, x.n);
  if(!catId){ cr_say(`Choisis d’abord la catégorie de « ${x.n} ».`, false); cr_render(); return; }
  if(cr_linked().has(k)){ cr_say(`« ${x.n} » est déjà dans ta carte.`, false); cr_render(); return; }
  CR.busy = true; CR.msg = ''; cr_render();
  try{
    await cr_ensureCats();
    const p = cr_newPlat(x, catId, new Set(CR.plats.map(p=>p.id)), cr_nextOrdre(catId));
    await cr_platsCol.doc(p.id).set(p.data);
    cr_say(`✅ « ${x.n} » ajouté dans ${cr_catName(catId)}.`);
  }catch(e){ cr_say('Ajout impossible : ' + cr_errTxt(e), false); }
  CR.busy = false; cr_render();
}

async function cr_ecarter(k){
  if(!cr_isAdm() || CR.busy) return;
  const x = cr_findCand(k); if(!x) return;
  CR.busy = true; CR.msg = ''; cr_render();
  try{
    await cr_cfgCol.doc('reglages').set({ ecartes:{ [k]:{ n:x.n, le:new Date().toISOString(), par:session.username } } }, { merge:true });
    cr_say(`« ${x.n} » écarté : il ne sera plus proposé (tu peux le remettre plus bas).`);
  }catch(e){ cr_say('Impossible d’écarter : ' + cr_errTxt(e), false); }
  CR.busy = false; cr_render();
}

async function cr_remettre(k){
  if(!cr_isAdm() || CR.busy) return;
  CR.busy = true; CR.msg = ''; cr_render();
  try{
    await cr_cfgCol.doc('reglages').set({ ecartes:{ [k]:firebase.firestore.FieldValue.delete() } }, { merge:true });
    cr_say('Nom remis dans la liste des propositions.');
  }catch(e){ cr_say('Impossible de remettre ce nom : ' + cr_errTxt(e), false); }
  CR.busy = false; cr_render();
}
function cr_toggleEcartes(){ CR.showEcartes = !CR.showEcartes; cr_render(); }

/* « Tout ajouter » : demande de confirmation dans la page (pas de fenêtre confirm qui bloque) */
function cr_askAll(catId){ CR.confirm = catId; CR.msg = ''; cr_render(); }
function cr_cancelAll(){ CR.confirm = ''; cr_render(); }
async function cr_addAll(catId){
  if(!cr_isAdm() || CR.busy || !catId) return;
  const todo = cr_pending().filter(x=>cr_selCat(x.k, x.n) === catId);
  CR.confirm = '';
  if(!todo.length){ cr_render(); return; }
  CR.busy = true; CR.msg = ''; cr_render();
  try{
    await cr_ensureCats();
    const taken = new Set(CR.plats.map(p=>p.id));
    let ordre = cr_nextOrdre(catId);
    for(let i = 0; i < todo.length; i += 400){   // un lot Firestore = 500 écritures maximum
      const b = db.batch();
      todo.slice(i, i + 400).forEach(x=>{ const p = cr_newPlat(x, catId, taken, ordre); ordre += 10; b.set(cr_platsCol.doc(p.id), p.data); });
      await b.commit();
    }
    cr_say(`✅ ${todo.length} plat${todo.length > 1 ? 's' : ''} ajouté${todo.length > 1 ? 's' : ''} dans ${cr_catName(catId)}.`);
  }catch(e){ cr_say('Ajout impossible : ' + cr_errTxt(e), false); }
  CR.busy = false; cr_render();
}

/* Noms Resto Pro encore à traiter : ni reliés à un plat, ni écartés */
function cr_pending(){
  if(!CR.rp) return [];
  const linked = cr_linked(), ec = cr_ecartes();
  return CR.rp.list.filter(x=>!linked.has(x.k) && !ec[x.k]);
}

/* ---------- affichage ---------- */
function cr_render(){
  const body = document.getElementById('cr-body');
  if(!body || typeof activeModule === 'undefined' || activeModule !== 'carte') return;
  body.innerHTML = cr_blockPlats() + (cr_isAdm() ? cr_blockReprise() : '');
}

/* Bloc 1 — « Quels plats je vends ? » */
function cr_blockPlats(){
  let h = `<div class="ticket cr-card"><div class="cr-q">Quels plats je vends ?</div>`;
  if(CR.err) return h + `<div class="cr-msg bad">${esc(CR.err)}</div></div>`;
  if(!CR.platsOk) return h + `<div class="stat-label">Chargement…</div></div>`;
  if(!CR.plats.length){
    h += `<div class="cr-empty"><div style="font-size:30px;">🍣</div>
      <div style="font-weight:700;margin-top:6px;">Ta carte est encore vide.</div>
      <div class="stat-label" style="font-size:13px;margin-top:6px;">${cr_isAdm()
        ? 'Utilise l’assistant juste en dessous : il retrouve les plats vendus dans Resto Pro et les ajoute à ta carte en un clic.'
        : 'L’administrateur doit d’abord remplir la carte avec l’assistant de reprise.'}</div></div></div>`;
    return h;
  }
  const cats = cr_catList(), known = new Set(cats.map(c=>c.id));
  const groups = cats.map(c=>({ c, l:CR.plats.filter(p=>p.cat === c.id) }));
  const orphans = CR.plats.filter(p=>!known.has(p.cat));
  if(orphans.length) groups.push({ c:{ id:'', nom:'Sans catégorie' }, l:orphans });
  const nbFiche = CR.plats.filter(p=>p.fiche).length;
  h += `<div class="stat-label" style="font-size:13px;margin-bottom:6px;"><b>${CR.plats.length}</b> plat${CR.plats.length > 1 ? 's' : ''} · ${nbFiche} avec fiche technique</div>`;
  groups.filter(g=>g.l.length).forEach(g=>{
    h += `<div class="cr-cat">${esc(g.c.nom)} <span class="cr-n">${g.l.length}</span></div>`;
    g.l.slice().sort((a, b)=>(Number(a.ordre) || 0) - (Number(b.ordre) || 0) || String(a.nom).localeCompare(String(b.nom), 'fr')).forEach(p=>{
      const off = p.actif === false;
      h += `<div class="cr-row${off ? ' off' : ''}"><span class="cr-nm">${esc(p.nom || p.id)}${off ? ' <span class="chip" style="background:var(--rust-bg);color:var(--rust);">masqué</span>' : ''}${p.epuise ? ' <span class="chip" style="background:var(--amber-bg);color:var(--amber);">épuisé</span>' : ''}</span>
        <span class="cr-px mono">${Number(p.prix) > 0 ? cr_money(p.prix) : '<span style="color:var(--amber);">prix ?</span>'}</span>
        <span class="cr-fi" style="color:${p.fiche ? 'var(--moss)' : 'var(--ink-muted)'};">${p.fiche ? '✔ fiche' : '✖ fiche'}</span></div>`;
    });
  });
  return h + '</div>';
}

/* Bloc 2 — « Quels plats Resto Pro ne sont pas encore dans ma carte ? » (administrateur) */
function cr_blockReprise(){
  const dis = CR.busy ? 'disabled' : '';
  let h = `<div class="ticket cr-card" id="cr-reprise"><div class="cr-q">Quels plats Resto Pro ne sont pas encore dans ma carte ?</div>`;
  h += `<div class="row-between" style="gap:8px;margin-bottom:8px;"><span class="stat-label" style="font-size:12px;">${CR.rpAt && CR.rp
      ? 'Ventes des ' + CR_JOURS + ' derniers jours (' + cr_date(CR.rp.from) + ' → ' + cr_date(CR.rp.to) + ') + fiches techniques SOP Stock. Boissons non comprises.'
      : 'Ventes des ' + CR_JOURS + ' derniers jours + fiches techniques SOP Stock.'}</span>
    <button type="button" class="btn ghost small" onclick="cr_loadRp()" ${CR.rpLoading ? 'disabled' : ''}>↻ Actualiser</button></div>`;
  if(CR.msg) h += `<div class="cr-msg ${CR.msgOk ? 'ok' : 'bad'}">${esc(CR.msg)}</div>`;
  if(CR.rpLoading && !CR.rp) return h + `<div class="stat-label" style="font-size:13px;padding:10px 0;">Lecture des ventes Resto Pro…</div></div>`;
  if(CR.rpErr) return h + `<div class="cr-msg bad">Impossible de lire les ventes : ${esc(CR.rpErr)}</div></div>`;
  if(!CR.rp) return h + '</div>';
  if(!CR.platsOk || !CR.reglOk) return h + `<div class="stat-label">Chargement…</div></div>`;

  const todo = cr_pending(), linked = cr_linked(), ec = cr_ecartes();
  const nbIn = CR.rp.list.filter(x=>linked.has(x.k)).length, ecKeys = Object.keys(ec);
  h += `<div class="cr-sum"><b>${todo.length}</b> nom${todo.length > 1 ? 's' : ''} à classer · ${nbIn} déjà dans ma carte · ${ecKeys.length} écarté${ecKeys.length > 1 ? 's' : ''}</div>`;
  if(!CR.rp.daysDetail) h += `<div class="cr-msg bad">Aucun détail de ticket trouvé sur la période : le PC du restaurant n’a peut-être pas encore envoyé les ventes.</div>`;

  if(!todo.length){
    h += `<div class="cr-empty" style="padding:16px 10px;"><div style="font-size:26px;">✅</div><div style="font-weight:700;margin-top:4px;">Tout est classé.</div>
      <div class="stat-label" style="font-size:13px;">Tous les plats vendus dans Resto Pro sont dans ta carte (ou écartés).</div></div>`;
  } else {
    /* lignes regroupées selon la catégorie choisie (ou proposée) ; « À classer » en dernier */
    const cats = cr_catList(), opts = (sel)=>`<option value="">— Catégorie ? —</option>` + cats.map(c=>`<option value="${esc(c.id)}" ${c.id === sel ? 'selected' : ''}>${esc(c.nom)}</option>`).join('');
    const groups = cats.map(c=>({ id:c.id, nom:c.nom, l:[] })).concat([{ id:'', nom:'À classer (choisis une catégorie)', l:[] }]);
    todo.forEach(x=>{ const sel = cr_selCat(x.k, x.n); (groups.find(g=>g.id === sel) || groups[groups.length - 1]).l.push(x); });
    groups.filter(g=>g.l.length).forEach(g=>{
      h += `<div class="cr-cat">${esc(g.nom)} <span class="cr-n">${g.l.length}</span></div>`;
      if(g.id && g.l.length > 1){
        h += CR.confirm === g.id
          ? `<div class="cr-confirm">Ajouter ces <b>${g.l.length}</b> plats dans « ${esc(g.nom)} » ?
              <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;"><button type="button" class="btn moss small" data-c="${esc(g.id)}" onclick="cr_addAll(this.dataset.c)" ${dis}>Oui, tout ajouter</button>
              <button type="button" class="btn ghost small" onclick="cr_cancelAll()">Annuler</button></div></div>`
          : `<div style="margin:2px 0 8px;"><button type="button" class="btn ghost small" data-c="${esc(g.id)}" onclick="cr_askAll(this.dataset.c)" ${dis}>➕ Tout ajouter (${g.l.length}) dans « ${esc(g.nom)} »</button></div>`;
      }
      g.l.forEach(x=>{
        const sel = cr_selCat(x.k, x.n), fi = cr_hasFiche(x.k);
        const vu = x.pu > 0 ? cr_money(x.pu) : '<span style="color:var(--amber);">prix à saisir</span>';
        const vendu = x.sansVente ? '<span style="color:var(--amber);">fiche sans vente</span>' : 'vendu ' + cr_qty(x.q) + ' × · dernier le ' + cr_date(x.last);
        h += `<div class="cr-cand">
          <div class="cr-nm" style="font-weight:700;">${esc(x.n)}</div>
          <div class="cr-meta">${vu} · ${vendu} · <span style="color:${fi ? 'var(--moss)' : 'var(--ink-muted)'};">${fi ? '✔ fiche' : '✖ fiche'}</span></div>
          <div class="cr-act">
            <select data-k="${esc(x.k)}" onchange="cr_setCat(this.dataset.k, this.value)">${opts(sel)}</select>
            <button type="button" class="btn moss small" data-k="${esc(x.k)}" onclick="cr_add(this.dataset.k)" ${dis}>Ajouter à ma carte</button>
            <button type="button" class="btn ghost small" data-k="${esc(x.k)}" onclick="cr_ecarter(this.dataset.k)" ${dis}>Écarter</button>
          </div></div>`;
      });
    });
  }

  /* noms écartés : réversibles */
  if(ecKeys.length){
    h += `<div style="margin-top:14px;"><button type="button" class="btn ghost small" onclick="cr_toggleEcartes()">${CR.showEcartes ? '▾' : '▸'} Noms écartés (${ecKeys.length})</button></div>`;
    if(CR.showEcartes){
      ecKeys.sort((a, b)=>String((ec[a] || {}).n || a).localeCompare(String((ec[b] || {}).n || b), 'fr')).forEach(k=>{
        const e = ec[k] || {};
        h += `<div class="cr-row"><span class="cr-nm">${esc(e.n || k)}<small class="stat-label" style="display:block;">écarté${e.le ? ' le ' + cr_date(String(e.le).slice(0, 10)) : ''}${e.par ? ' par ' + esc(e.par) : ''}</small></span>
          <button type="button" class="btn ghost small" data-k="${esc(k)}" onclick="cr_remettre(this.dataset.k)" ${dis}>Remettre</button></div>`;
      });
    }
  }
  return h + '</div>';
}
