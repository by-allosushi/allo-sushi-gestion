/* Allo Sushi Gestion — rubrique « Ma carte » (plats, prix, menu QR) */
/* ==================== MODULE MA CARTE ====================
   Données Firestore :
   - carte_plats/{id}         : un document par plat (id stable, ex. p_california_saumon)
       { id, nom, nom_ar, desc, desc_ar, cat, ordre, type (plat|formule|boisson|supplement), prix (DA entier),
         prixAnciens:[{prix, jusqu}], rp:[clés fi_key des noms Resto Pro liés], fiche (clé ss_cfg.fiches ou ''),
         poste (wok|sushi|boisson|aucun), canaux:['salle','emporter','livraison'], options:[{n, sup}],
         actif, epuise, surQR, photo, majLe, majPar }
         pieces (nombre ou null)
   - carte_config/categories  : { liste:[{ id, nom, nom_ar, ordre, surQR, groupe (famille affichée au client), pieces }] }
   - carte_config/reglages    : { ecartes:{ <clé Resto Pro>:{ n, le, par } } } (noms écartés par l'assistant de reprise)
   Lot 1 : liste des plats par catégorie (« Quels plats je vends ? »).
   Lot 2 : assistant de reprise (administrateur) : propose les noms vendus dans Resto Pro (60 derniers jours)
           et les fiches techniques de SOP Stock qui ne sont pas encore reliés à un plat de la carte ;
           pour chacun, propose le plat le plus ressemblant (cr_bestMatch) : « Relier », « Nouveau plat » ou « Écarter ».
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
/* Groupes (familles affichées au client), dans l'ordre ; une catégorie sans groupe connu va dans « Autres » */
const CR_GROUPES = ['Sushi', 'Allo Crunch', 'Entrées et à partager', 'Plats chauds et bowls', 'Formules', 'Desserts', 'Boissons'];
/* Catégories dont le nom ne s'ajoute pas devant le nom du plat (le nom seul est déjà clair) */
const CR_CATS_NOM_SEUL = ['formules', 'allo_crunch', 'boissons', 'sushi_boxes', 'bowl'];

/* État de la rubrique (tout est en mémoire, rien dans le téléphone) */
const CR = {
  started:false, un:[],
  plats:[], platsOk:false, cats:null, catsOk:false, regl:{}, reglOk:false, err:'',
  // assistant de reprise
  rp:null, rpLoading:false, rpErr:'', rpAt:'', fiches:{}, drinks:{}, catSel:{}, linkSel:{}, bm:{}, confirmAll:false, busy:false, msg:'', msgOk:true, showEcartes:false,
  openRp:{}   // plats dont la liste des noms Resto Pro reliés est dépliée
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
/* Découpe un nom Resto Pro en morceaux : « 2 Nem Chicken / 3 Gyoza Chiken » → [{q:2,n:'Nem Chicken'},{q:3,n:'Gyoza Chiken'}]
   « 3 x Nigiri Sake (box salmon) » → [{q:3, n:'Nigiri Sake', box:'Box Salmon'}].
   Un morceau est « dans une box » si le nom a plusieurs morceaux (formule) ou une parenthèse « (box …) » / « (formule …) ». */
function cr_parts(nom){
  const t = cr_clean(nom);
  let box = '';
  const base = t.replace(/\(([^)]*)\)/g, (m, x)=>{ if(/box|formule|menu|plateau/i.test(x)) box = cr_clean(x).replace(/(^|\s)\S/g, c=>c.toUpperCase()); return ' '; });
  const bits = base.split('/').map(cr_clean).filter(Boolean);
  const parts = bits.map(b=>{ const m = b.match(/^(\d+(?:[.,]\d+)?)\s*(?:x\s+)?(.+)$/i); return m ? { q:Number(m[1].replace(',', '.')), n:cr_clean(m[2]) } : { q:null, n:b }; });
  const multi = parts.length > 1;
  parts.forEach(x=>{ x.box = box || (multi ? 'Formule' : ''); x.role = x.box ? 'box' : 'seul'; });
  return parts.length ? parts : [{ q:null, n:t, box:'', role:'seul' }];
}
/* Détail d'un lien (plat ↔ nom Resto Pro) : enregistré dans p.rpDet, sinon deviné d'après le nom */
function cr_linkInfo(p, k){
  const d = (p && Array.isArray(p.rpDet)) ? p.rpDet.find(x=>x && x.k === k) : null;
  if(d) return { role:d.role === 'box' ? 'box' : 'seul', pcs:Number(d.pcs) > 0 ? Number(d.pcs) : null, box:d.box || (d.role === 'box' ? 'Box' : '') };
  const c = cr_findCand(cr_key(k)), parts = cr_parts(c ? c.n : k);
  let part = parts[0];
  if(parts.length > 1 && p){ let bs = -1; const pw = cr_words(cr_fullName(p)); parts.forEach(x=>{ const sc = cr_simWords(cr_words(x.n), pw); if(sc > bs){ bs = sc; part = x; } }); }
  return { role:part.role, pcs:part.q, box:part.box };
}
/* Dernier prix Resto Pro seulement s'il date des 7 derniers jours (un prix corrigé depuis ne reste pas signalé) */
function cr_puRecent(c){
  if(!c || !(c.pu > 0)) return 0;
  const d = new Date(); d.setDate(d.getDate() - 6);
  return String(c.puAt || '').slice(0, 10) >= toLocalISO(d) ? c.pu : 0;
}
const cr_rpOf = (p)=>(p && Array.isArray(p.rp)) ? p.rp.filter(k=>cr_key(k)) : [];

/* Nom complet d'un plat : « Uramaki Philadelphia » (catégorie + nom), sauf si le nom contient déjà
   le nom de la catégorie ou si la catégorie se lit sans son nom (formules, Allo Crunch, boissons…) */
function cr_fullName(p){
  const nom = cr_clean(p && p.nom), cat = (p && p.cat) || '';
  if(!cat || CR_CATS_NOM_SEUL.indexOf(cat) >= 0) return nom;
  const cn = cr_clean(cr_catName(cat));
  if(!cn) return nom;
  const a = cr_words(nom).join(' '), b = cr_words(cn).join(' ');
  if(!b || (' ' + a + ' ').indexOf(' ' + b + ' ') >= 0) return nom;
  return cn + ' ' + nom;
}

/* ---------- correspondance nom Resto Pro → plat de la carte ---------- */
/* Petit dictionnaire français → anglais (les plats de la carte sont souvent en anglais) */
const CR_SYN = [['poisson blanc', 'white fish'], ['poulet', 'chicken'], ['crevettes', 'shrimp'], ['crevette', 'shrimp'], ['saumon', 'salmon'],
  ['boeuf', 'beef'], ['surimi', 'kanikama'], ['thon', 'tuna'], ['legumes', 'vegetable'], ['legume', 'vegetable']];
const CR_MOTS_VIDES = new Set(['x', 'pc', 'pcs', 'pce', 'pces', 'piece', 'pieces', 'p', 'de', 'du', 'des', 'la', 'le', 'les', 'l', 'au', 'aux', 'a', 'et', 'avec', 'the', 'with', 'and', 'of', 'en']);
/* Mots normalisés : accents retirés, minuscules, nombres et « x / pcs » retirés, synonymes traduits, « s » final ignoré */
function cr_words(n){
  let s = ' ' + String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' ';
  CR_SYN.forEach(([fr, en])=>{ s = s.split(' ' + fr + ' ').join(' ' + en + ' '); });
  return s.split(' ').filter(w=>w && !/^\d+$/.test(w) && !/^\d+(x|p|pc|pcs|pces)$/.test(w) && !CR_MOTS_VIDES.has(w))
    .map(w=>(w.length > 3 && /s$/.test(w) && !/ss$/.test(w)) ? w.slice(0, -1) : w);
}
/* Deux mots se ressemblent : identiques, ou une seule faute de frappe sur un mot de 5 lettres ou plus */
function cr_wordEq(a, b){
  if(a === b) return true;
  if(a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, d = 0;
  while(i < a.length && j < b.length){
    if(a[i] === b[j]){ i++; j++; continue; }
    if(++d > 1) return false;
    if(a.length > b.length) i++; else if(b.length > a.length) j++; else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
}
/* Score de ressemblance entre deux listes de mots (0 à 1) : mots communs ×2 / (total des mots) */
function cr_simWords(a, b){
  if(!a.length || !b.length) return 0;
  const used = new Array(b.length).fill(false); let c = 0;
  a.forEach(w=>{ const j = b.findIndex((x, i)=>!used[i] && cr_wordEq(w, x)); if(j >= 0){ used[j] = true; c++; } });
  return 2 * c / (a.length + b.length);
}
const CR_SEUIL = 0.5;   // en dessous : pas de proposition
/* Meilleur plat de la carte pour un nom Resto Pro : id du plat, ou '' si rien d'assez ressemblant (ou deux plats à égalité) */
function cr_bestMatch(nomRp){
  const w = cr_words(nomRp);
  if(!w.length) return '';
  const ws = ' ' + w.join(' ') + ' ';
  let best = '', bs = 0, second = 0;
  CR.plats.forEach(p=>{
    if(!p || !p.id) return;
    let sc = Math.max(cr_simWords(w, cr_words(cr_fullName(p))), cr_simWords(w, cr_words(p.nom)));
    const cw = cr_words(cr_catName(p.cat)).join(' ');
    if(sc > 0 && cw && ws.indexOf(' ' + cw + ' ') >= 0) sc += 0.1;   // le nom de la catégorie apparaît dans le nom Resto Pro
    if(sc > bs){ second = bs; bs = sc; best = p.id; }
    else if(sc > second) second = sc;
  });
  if(bs < CR_SEUIL || bs - second < 0.001) return '';
  return best;
}
/* Proposition mémorisée (recalculée quand la carte change) */
function cr_bm(x, i){
  const id = x.k + '#' + (i || 0);
  if(CR.bm[id] === undefined){ const pt = cr_parts(x.n)[i || 0]; CR.bm[id] = pt ? cr_bestMatch(pt.n) : ''; }
  return CR.bm[id];
}
/* Plat choisi dans « Relier à… » : choix de l'administrateur, sinon la proposition */
function cr_selLink(x, i){
  const v = CR.linkSel[x.k + '#' + (i || 0)];
  if(v !== undefined) return CR.plats.some(p=>p.id === v) ? v : '';
  return cr_bm(x, i);
}
/* Liens prévus pour un nom Resto Pro : un par morceau → [{ i, part, id }] ; complet si chaque morceau a un plat */
function cr_plan(x){
  return cr_parts(x.n).map((part, i)=>({ i, part, id:cr_selLink(x, i) }));
}
const cr_planOk = (pl)=>pl.length && pl.every(o=>o.id && cr_platById(o.id));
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
      const all = s.docs.map(d=>Object.assign({}, d.data() || {}, { id:d.id }));
      CR.plats = all.filter(p=>p.actif !== false);          // plats actifs : affichés et proposés pour la liaison
      CR.platsArch = all.filter(p=>p.actif === false);      // plats mis de côté (archivés) : ni affichés ni proposés
      CR.platsOk = true; CR.err = ''; CR.bm = {}; cr_render();
    }, e=>{ CR.err = cr_errTxt(e); CR.platsOk = true; cr_render(); }));
    CR.un.push(cr_cfgCol.doc('categories').onSnapshot(s=>{ CR.cats = s.exists ? (s.data() || {}) : null; CR.catsOk = true; CR.bm = {}; cr_render(); }, e=>{ console.warn('Ma carte — catégories :', e); CR.catsOk = true; cr_render(); }));
    CR.un.push(cr_cfgCol.doc('reglages').onSnapshot(s=>{ CR.regl = s.exists ? (s.data() || {}) : {}; CR.reglOk = true; cr_render(); }, e=>{ console.warn('Ma carte — réglages :', e); CR.reglOk = true; cr_render(); }));
  }
  if(cr_isAdm() && !CR.rp && !CR.rpLoading && !CR.rpErr) cr_loadRp();   // assistant : une seule lecture à l'ouverture
  if(cr_isAdm() && !CR.coutStarted){
    CR.coutStarted = true;
    if(typeof px_load === 'function') px_load(()=>cr_render());
    CR.un.push(db.collection('depenses_config').doc('boutons').onSnapshot(s=>{ const d = s.exists ? (s.data() || {}) : {}; CR.ings = (Array.isArray(d.ingredients) ? d.ingredients : []).filter(i=>i && i.n && !i.off); cr_render(); }, e=>console.warn('Ma carte — ingrédients :', e)));
    CR.un.push(cr_cfgCol.doc('kit').onSnapshot(s=>{ CR.kit = s.exists ? (s.data() || {}) : {}; cr_render(); }, e=>console.warn('Ma carte — kit :', e)));
    CR.un.push(cr_cfgCol.doc('preparations').onSnapshot(s=>{ const d = s.exists ? (s.data() || {}) : {}; CR.preps = Array.isArray(d.liste) ? d.liste : []; cr_render(); }, e=>console.warn('Ma carte — préparations :', e)));
  }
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
  const map = {}; let daysDetail = 0; CR.tk = [];
  const d30 = (()=>{ const d = new Date(); d.setDate(d.getDate() - 29); return toLocalISO(d); })();
  days.sort((a, b)=>a.id < b.id ? -1 : 1).forEach(day=>{
    if(day.lignes) daysDetail++;
    (day.tickets || []).forEach(t=>{
      const when = day.id + ' ' + String(t.h || ''), tkL = [];
      if(day.id >= d30) CR.tk.push({ d:day.id, l:tkL });
      (Array.isArray(t.l) ? t.l : []).forEach(l=>{
        if(l.p && String(l.p) !== String(l.i)) return;          // commentaire attaché à un article, pas un plat
        const k = cr_key(l.n); if(!k || CR.drinks[k]) return;   // boissons retirées
        const q = Number(l.q) || 0, m = Number(l.m) || 0;
        tkL.push([k, q]);
        let pu = Number(l.pu) || 0; if(!(pu > 0) && m > 0 && q) pu = m / q;
        const o = map[k] || (map[k] = { k, n:cr_clean(l.n), q:0, pu:0, puAt:'', last:'' });
        o.q += q;
        if(day.id > o.last) o.last = day.id;
        if(!o.first || day.id < o.first) o.first = day.id;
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
  /* d'abord : le nom d'une catégorie de la carte apparaît dans le nom (ex. « 4 x Uramaki Philadelphia » → Uramaki) */
  const ws = ' ' + cr_words(n).join(' ') + ' ';
  const hit = cr_catList().find(c=>{ const cw = cr_words(c.nom).join(' '); return cw && ws.indexOf(' ' + cw + ' ') >= 0; });
  if(hit) return hit.id;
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
    canaux:CR_CANAUX.slice(), options:[], actif:true, epuise:false, surQR:true, photo:'', pieces:null,
    majLe:new Date().toISOString(), majPar:session.username
  } };
}
const cr_nextOrdre = (catId)=>CR.plats.filter(p=>p.cat === catId).reduce((m, p)=>Math.max(m, Number(p.ordre) || 0), 0) + 10;
const cr_findCand = (k)=>(CR.rp && CR.rp.list || []).find(x=>x.k === k);
function cr_say(txt, ok){ CR.msg = txt; CR.msgOk = ok !== false; }

/* ---------- actions de l'assistant ---------- */
function cr_setCat(k, v){ CR.catSel[k] = v; cr_render(); }
function cr_setLink(id, v){ CR.linkSel[id] = v; CR.confirmAll = false; cr_render(); }
/* Changements à écrire sur un plat pour y relier des noms Resto Pro : liste [{k, part}] */
function cr_linkUpd(p, items, now){
  const det = (Array.isArray(p.rpDet) ? p.rpDet : []).filter(d=>d && !items.some(o=>o.k === d.k));
  items.forEach(o=>det.push({ k:o.k, role:o.part.role, pcs:Number(o.part.q) > 0 ? Number(o.part.q) : null, box:o.part.box || '' }));
  const upd = { rp:firebase.firestore.FieldValue.arrayUnion(...items.map(o=>o.k)), rpDet:det, majLe:now, majPar:session.username };
  const fk = items.find(o=>o.part.role === 'seul' && cr_hasFiche(o.k));
  if(!p.fiche && fk) upd.fiche = fk.k;   // le plat reprend la fiche technique SOP Stock du nom vendu seul
  return upd;
}
const cr_platById = (id)=>CR.plats.find(p=>p.id === id);

/* « Relier » : ajoute le nom Resto Pro (clé) à la liste rp du plat choisi */
async function cr_link(k){
  if(!cr_isAdm() || CR.busy) return;
  const x = cr_findCand(k); if(!x) return;
  const pl = cr_plan(x);
  if(!cr_planOk(pl)){ cr_say(`Choisis d’abord le plat de ${pl.length > 1 ? 'chaque morceau de' : ''} « ${x.n} ».`, false); cr_render(); return; }
  CR.busy = true; CR.msg = ''; cr_render();
  try{
    await cr_writeLinks([{ x, pl }]);
    cr_say(`🔗 « ${x.n} » relié à ${pl.map(o=>'« ' + cr_fullName(cr_platById(o.id)) + ' »').join(' + ')}.`);
  }catch(e){ cr_say('Liaison impossible : ' + cr_errTxt(e), false); }
  CR.busy = false; cr_render();
}

/* « Délier » : retire un nom Resto Pro d'un plat (valeur exacte enregistrée) */
async function cr_unlink(platId, i){
  if(!cr_isAdm() || CR.busy) return;
  const p = cr_platById(platId); if(!p) return;
  const v = cr_rpOf(p)[Number(i)]; if(v === undefined) return;
  CR.busy = true; CR.msg = ''; cr_render();
  try{
    const det = (Array.isArray(p.rpDet) ? p.rpDet : []).filter(d=>d && d.k !== v);
    await cr_platsCol.doc(p.id).update({ rp:firebase.firestore.FieldValue.arrayRemove(v), rpDet:det, majLe:new Date().toISOString(), majPar:session.username });
    const c = cr_findCand(cr_key(v));
    cr_say(`« ${c ? c.n : v} » n’est plus relié à « ${cr_fullName(p)} » (il revient dans les propositions).`);
  }catch(e){ cr_say('Impossible de retirer ce nom : ' + cr_errTxt(e), false); }
  CR.busy = false; cr_render();
}
/* « vendu seul » ⇄ « dans une box » pour un lien déjà fait */
async function cr_toggleRole(platId, i){
  if(!cr_isAdm() || CR.busy) return;
  const p = cr_platById(platId); if(!p) return;
  const k = cr_rpOf(p)[Number(i)]; if(k === undefined) return;
  const inf = cr_linkInfo(p, k), role = inf.role === 'box' ? 'seul' : 'box';
  const det = (Array.isArray(p.rpDet) ? p.rpDet : []).filter(d=>d && d.k !== k);
  det.push({ k, role, pcs:inf.pcs, box:role === 'box' ? (inf.box || 'Box') : '' });
  CR.busy = true; CR.msg = ''; cr_render();
  try{ await cr_platsCol.doc(p.id).update({ rpDet:det, majLe:new Date().toISOString(), majPar:session.username }); }
  catch(e){ cr_say('Changement impossible : ' + cr_errTxt(e), false); }
  CR.busy = false; cr_render();
}
function cr_toggleRp(platId){ CR.openRp[platId] = !CR.openRp[platId]; cr_render(); }

async function cr_add(k){
  if(!cr_isAdm() || CR.busy) return;
  const x = cr_findCand(k); if(!x) return;
  const catId = cr_selCat(k, x.n);
  if(!catId){ cr_say(`Choisis d’abord la catégorie de « ${x.n} ».`, false); cr_render(); return; }
  if(cr_linked().has(k)){ cr_say(`« ${x.n} » est déjà dans ta carte.`, false); cr_render(); return; }
  CR.busy = true; CR.msg = ''; cr_render();
  try{
    await cr_ensureCats();
    const p = cr_newPlat(x, catId, new Set(CR.plats.concat(CR.platsArch || []).map(p=>p.id)), cr_nextOrdre(catId));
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

/* « Relier toutes les correspondances proposées » : confirmation dans la page (pas de fenêtre confirm qui bloque) */
const cr_toLinkAll = ()=>cr_pending().map(x=>({ x, pl:cr_plan(x) })).filter(o=>cr_planOk(o.pl));
/* Écrit les liens (un seul changement par plat), par lots Firestore */
async function cr_writeLinks(todo){
  const parPlat = {};
  todo.forEach(o=>o.pl.forEach(l=>{ (parPlat[l.id] = parPlat[l.id] || []).push({ k:o.x.k, part:l.part }); }));
  const ids = Object.keys(parPlat), now = new Date().toISOString();
  for(let i = 0; i < ids.length; i += 400){   // un lot Firestore = 500 écritures maximum
    const b = db.batch();
    ids.slice(i, i + 400).forEach(id=>b.update(cr_platsCol.doc(id), cr_linkUpd(cr_platById(id), parPlat[id], now)));
    await b.commit();
  }
  todo.forEach(o=>o.pl.forEach(l=>{ delete CR.linkSel[o.x.k + '#' + l.i]; }));
  return ids.length;
}
function cr_askAll(){ CR.confirmAll = true; CR.msg = ''; cr_render(); }
function cr_cancelAll(){ CR.confirmAll = false; cr_render(); }
async function cr_linkAll(){
  if(!cr_isAdm() || CR.busy) return;
  const todo = cr_toLinkAll();
  CR.confirmAll = false;
  if(!todo.length){ cr_render(); return; }
  CR.busy = true; CR.msg = ''; cr_render();
  try{
    const nb = await cr_writeLinks(todo);
    cr_say(`🔗 ${todo.length} nom${todo.length > 1 ? 's' : ''} Resto Pro relié${todo.length > 1 ? 's' : ''} à ${nb} plat${nb > 1 ? 's' : ''} de ta carte.`);
  }catch(e){ cr_say('Liaison impossible : ' + cr_errTxt(e), false); }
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
  if(CR.open && !cr_platById(CR.open)) CR.open = '';
  /* fiche ouverte : on garde ce qui est en train d'être tapé si l'écran se redessine (mise à jour reçue de la base) */
  const keep = {};
  if(CR.open && CR.keepFor === CR.open) body.querySelectorAll('[id^="crf-"]').forEach(el=>{ keep[el.id] = el.type === 'checkbox' ? el.checked : el.value; });
  body.innerHTML = CR.open ? cr_blockFiche(cr_platById(CR.open))
    : cr_tabs() + (CR.view === 'verif' && cr_isAdm() ? cr_blockVerif() : CR.view === 'prep' && cr_isAdm() ? cr_blockPreps() : cr_blockPlats() + (cr_isAdm() ? cr_blockReprise() : ''));
  Object.keys(keep).forEach(id=>{ const el = document.getElementById(id); if(el){ if(el.type === 'checkbox') el.checked = keep[id]; else el.value = keep[id]; } });
  CR.keepFor = CR.open;
}

/* ==================== Lot 4 : « À vérifier » (administrateur) ==================== */
/* Liste des points à vérifier : { prix:[], noms:[], fiches:[], qr:[] } (null tant que les ventes ne sont pas lues) */
function cr_verif(){
  if(!CR.rp || !CR.platsOk || !CR.reglOk) return null;
  const prix = [], fiches = [], qr = [];
  const sansFicheCats = ['formules', 'sushi_boxes', 'boissons'];   // coût = plats qu'elles contiennent, ou prix d'achat (boissons)
  CR.plats.forEach(p=>{
    const rows = cr_rpOf(p).map(k=>({ k, c:cr_findCand(cr_key(k)), inf:cr_linkInfo(p, k) }));
    rows.filter(r=>r.inf.role === 'seul').forEach(r=>{
      const pu = cr_puRecent(r.c);
      if(pu > 0 && Number(p.prix) > 0 && Math.round(pu) !== Math.round(Number(p.prix))) prix.push({ p, pu, n:r.c.n });
    });
    const vendus = rows.reduce((t, r)=>t + (r.c && !r.c.sansVente ? Number(r.c.q) || 0 : 0), 0);
    if(vendus > 0 && !cr_recLines(p).length && sansFicheCats.indexOf(p.cat) < 0 && p.type !== 'boisson') fiches.push({ p, q:vendus });
    if(p.surQR !== false){
      const m = [];
      if(!(Number(p.prix) > 0)) m.push('prix');
      if(!p.nom_ar) m.push('nom arabe');
      if(!p.desc) m.push('description');
      if(!p.desc_ar) m.push('description arabe');
      if(!cr_catList().some(c=>c.id === p.cat)) m.push('catégorie');
      if(m.length) qr.push({ p, m });
    }
  });
  const noms = cr_pending().filter(x=>!x.sansVente);
  fiches.sort((a, b)=>b.q - a.q);
  return { prix, noms, fiches, qr, n:prix.length + noms.length + fiches.length + qr.length + cr_sansPrix().length };
}
function cr_setView(v){ CR.view = v; CR.msg = ''; cr_render(); try{ window.scrollTo(0, 0); }catch(e){} }
function cr_tabs(){
  if(!cr_isAdm()) return '';
  const v = cr_verif(), n = v ? v.n : 0, on = CR.view === 'verif';
  return `<div class="cr-tabs"><button type="button" class="${on || CR.view === 'prep' ? '' : 'on'}" onclick="cr_setView('carte')">Ma carte</button>
    <button type="button" class="${on ? 'on' : ''}${n ? ' warn' : ' fine'}" onclick="cr_setView('verif')">${n || !v ? 'À vérifier' + (v ? ' · ' + n : '') : '✓ Rien à vérifier'}</button>
    <button type="button" class="${CR.view === 'prep' ? 'on' : ''}" onclick="cr_setView('prep')">Préparations</button></div>`;
}
/* « Relier » depuis À vérifier : retour à la carte, sur le nom dans l'assistant */
function cr_gotoCand(k){
  CR.view = 'carte'; cr_render();
  try{ const el = document.querySelector('[data-cand="' + (window.CSS && CSS.escape ? CSS.escape(k) : k) + '"]'); if(el){ el.scrollIntoView({ block:'center' }); el.classList.add('flash'); } }catch(e){}
}
function cr_toggleVerif(k){ CR.vOpen = CR.vOpen || {}; CR.vOpen[k] = !CR.vOpen[k]; cr_render(); }
function cr_blockVerif(){
  let h = `<div class="ticket cr-card cr-verif">`;
  const v = cr_verif(), vo = CR.vOpen || {};
  if(CR.rpErr) return h + `<div class="cr-msg bad">Impossible de lire les ventes : ${esc(CR.rpErr)}</div></div>`;
  if(!v) return h + `<div class="cv-sub">Lecture des ventes Resto Pro…</div></div>`;
  if(!v.n) return h + `<div class="cr-empty"><div style="font-size:30px;">✅</div><div style="font-weight:700;margin-top:6px;">Rien à vérifier.</div>
    <div class="cv-sub">Prix, noms Resto Pro, fiches techniques et menu QR sont en ordre.</div></div></div>`;
  const q = (t)=>`<div class="cv-q">${t}</div>`;
  const ok = (t)=>`<div class="cv-ok">✓ ${t}</div>`;
  const row = (nm, sub, right)=>`<div class="cv-row"><div class="cv-main"><div class="cv-nm">${nm}</div><div class="cv-sub">${sub}</div></div>${right || ''}</div>`;
  const more = (k, n)=>`<button type="button" class="cv-more" onclick="cr_toggleVerif('${k}')">${vo[k] ? 'Voir moins' : 'Voir les ' + n + ' autres'}</button>`;
  const fmt = (n)=>Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ');

  h += q('1. Quels prix sont différents de Resto Pro ?');
  h += v.prix.length ? v.prix.map(o=>row(esc(o.p.nom), `carte ${fmt(o.p.prix)} · Resto Pro ${fmt(o.pu)}`,
      `<button type="button" class="cv-btn" data-p="${esc(o.p.id)}" onclick="cr_openPlat(this.dataset.p)">Ouvrir</button>`)).join('') : ok('Tous les prix sont pareils');

  h += q('2. Quels nouveaux noms sont vendus sans être reliés ?');
  h += v.noms.length ? v.noms.map(x=>{ const prop = cr_plan(x).filter(o=>o.id).map(o=>cr_platById(o.id).nom);
      return row(esc(x.n), `vendu ${cr_qty(x.q)} fois depuis le ${cr_date(x.first)} · proposé : ${prop.length ? esc(prop.join(' + ')) : 'aucun'}`,
        `<button type="button" class="cv-btn" data-k="${esc(x.k)}" onclick="cr_gotoCand(this.dataset.k)">Relier</button>`); }).join('')
    : ok('Tous les noms vendus sont reliés');

  h += q('3. Quels plats vendus n’ont pas de recette (coût inconnu) ?');
  if(v.fiches.length){
    const l = vo.fiches ? v.fiches : v.fiches.slice(0, 5);
    h += l.map(o=>row(esc(cr_fullName(o.p)), `${fmt(o.q)} ventes · coût inconnu`, `<button type="button" class="cv-btn" data-p="${esc(o.p.id)}" onclick="cr_openPlat(this.dataset.p)">Ouvrir</button>`)).join('');
    if(v.fiches.length > 5) h += more('fiches', v.fiches.length - 5);
  } else h += ok('Tous les plats vendus ont une recette');
  /* ingrédients des recettes sans prix d'achat */
  const sp = cr_sansPrix();
  if(sp.length){
    h += q('5. Quels ingrédients n’ont pas de prix d’achat ?');
    h += row(`${sp.length} ingrédient${sp.length > 1 ? 's' : ''}`, esc(sp.join(', ')) + ' — à enregistrer dans Dépenses lors du prochain achat');
  }

  h += q('4. Que manque-t-il pour le menu QR ?');
  if(v.qr.length){
    const parM = {};
    v.qr.forEach(o=>o.m.forEach(m=>{ (parM[m] = parM[m] || []).push(o.p); }));
    Object.keys(parM).forEach(m=>{
      const l = parM[m], cats = [];
      l.forEach(p=>{ const c = cr_catName(p.cat); if(cats.indexOf(c) < 0) cats.push(c); });
      h += `<div class="cv-row cv-tap" onclick="cr_toggleVerif('qr_${m}')"><div class="cv-main"><div class="cv-nm">${l.length} plat${l.length > 1 ? 's' : ''} sans ${m}</div><div class="cv-sub">${esc(cats.join(', '))}</div></div><span class="cv-tag">${vo['qr_' + m] ? '▾' : '▸'}</span></div>`;
      if(vo['qr_' + m]) h += `<div class="cr-chips" style="margin:-4px 0 10px;">${l.map(p=>`<button type="button" class="btn ghost small" data-p="${esc(p.id)}" onclick="cr_openPlat(this.dataset.p)">${esc(cr_fullName(p))}</button>`).join('')}</div>`;
    });
  } else h += ok('Tout est prêt pour le menu QR');
  return h + '</div>';
}

/* ==================== Lot 5 : coût d'un plat (recette × prix d'achat de Dépenses) — administrateur ====================
   carte_plats/{id}.recette = { l:[{ ing:<nom Dépenses> | prep:<id préparation>, q:<grammes>, est:true si estimé (à peser) }], majLe, majPar }
   carte_config/preparations = { liste:[{ id, nom, rend:<grammes obtenus>, l:[{ ing, q }] }] } (riz vinaigré, sauces, farces…)
   Prix au gramme : achats Dépenses (px_parGramme : moyenne 30 jours, sinon dernier achat 90 jours ; un liquide en ml compte comme des grammes). */
const cr_recLines = (p)=>(p && p.recette && Array.isArray(p.recette.l)) ? p.recette.l.filter(l=>l && (l.ing || l.prep)) : [];
const cr_prepById = (id)=>(CR.preps || []).find(x=>x && x.id === id);
function cr_pxG(nom){
  if(typeof px_parGramme !== 'function') return null;
  const g = px_parGramme(nom); if(g) return g;
  if(typeof px_achats === 'undefined' || !px_achats) return null;   // liquides : 1 ml ≈ 1 g
  const k = px_norm(nom);
  let M = px_achats.filter(m=>px_norm(m.articleNom) === k && px_unit(m.unite)[0] === 'v');
  if(!M.length) M = px_achats.filter(m=>px_norm(m.articleNom) === k && px_unit(m.unite)[0] === 'u');   // achat à la pièce : prix par pièce
  if(!M.length) return null;
  const d30 = px_day(30), R = M.filter(m=>m.date >= d30), S = R.length ? R : [M.sort((a, b)=>String(a.date).localeCompare(String(b.date)))[M.length - 1]];
  let q = 0, mt = 0; S.forEach(m=>{ q += Number(m.quantite) * px_unit(m.unite)[1]; mt += Number(m.montant); });
  return q > 0 ? mt / q : null;
}
/* Coût d'une liste de lignes : { total, manque:[noms sans prix], est:true si une ligne est estimée } */
function cr_cout(lines, depth){
  const r = { total:0, manque:[], est:false, det:[] };
  if((depth || 0) > 3) return r;
  lines.forEach(l=>{
    const q = Number(l.q) || 0; let pg = null, nom = l.ing || '';
    if(l.prep){ const pr = cr_prepById(l.prep); nom = pr ? pr.nom : '?'; const c = pr ? cr_prepCout(pr, (depth || 0) + 1) : null;
      if(c && c.pg !== null){ pg = c.pg; c.manque.forEach(m=>{ if(r.manque.indexOf(m) < 0) r.manque.push(m); }); } else if(pr) cr_prepCout(pr, 1).manque.forEach(m=>{ if(r.manque.indexOf(m) < 0) r.manque.push(m); }); }
    else pg = cr_pxG(l.ing);
    if(pg === null){ if(!l.prep && r.manque.indexOf(nom) < 0) r.manque.push(nom); }
    else r.total += q * pg;
    if(l.est) r.est = true;
    r.det.push({ l, nom, q, da:pg === null ? null : q * pg });
  });
  return r;
}
/* Préparation : coût au gramme = coût des ingrédients / grammes obtenus (null si un prix manque ou rendement inconnu) */
function cr_prepCout(pr, depth){
  const c = cr_cout((pr.l || []).filter(l=>l && (l.ing || (l.prep && l.prep !== pr.id))), depth), rend = Number(pr.rend) || 0;
  return { pg:(rend > 0 && !c.manque.length) ? c.total / rend : null, total:c.total, manque:c.manque };
}
function cr_sansPrix(){
  const o = [];
  if(typeof px_achats === 'undefined' || !px_achats) return o;
  CR.plats.forEach(p=>cr_cout(cr_recLines(p)).manque.forEach(m=>{ if(o.indexOf(m) < 0) o.push(m); }));
  cr_cout(((CR.kit || {}).l || []).filter(l=>l && (l.ing || l.prep))).manque.forEach(m=>{ if(o.indexOf(m) < 0) o.push(m); });
  return o.sort((a, b)=>a.localeCompare(b, 'fr'));
}
const cr_ingNames = ()=>(CR.ings || []).map(i=>String(i.n)).sort((a, b)=>a.localeCompare(b, 'fr'));
const cr_fcCol = (fc)=>fc <= 30 ? 'var(--moss)' : fc <= 35 ? 'var(--amber)' : 'var(--rust)';

/* éditeur (plat ou préparation) : CR.recEdit = { kind:'plat'|'prep', id, l:[...], nom, rend } */
function cr_recStart(kind, id){
  if(kind === 'plat'){ const p = cr_platById(id); CR.recEdit = { kind, id, l:JSON.parse(JSON.stringify(cr_recLines(p))) }; }
  else if(kind === 'kit'){ const K = CR.kit || {}; CR.recEdit = { kind, id:'kit', l:JSON.parse(JSON.stringify(Array.isArray(K.l) ? K.l : [])), part:K.partEmporter !== undefined ? K.partEmporter : '' }; }
  else { const pr = cr_prepById(id) || { id:'', nom:'', rend:'', l:[] }; CR.recEdit = { kind, id:pr.id, nom:pr.nom, rend:pr.rend, l:JSON.parse(JSON.stringify(pr.l || [])) }; }
  if(!CR.recEdit.l.length) CR.recEdit.l.push({ ing:'', q:'' });
  CR.msg = ''; cr_render();
}
function cr_recRead(){
  const E = CR.recEdit; if(!E) return;
  E.l.forEach((l, i)=>{
    const sel = document.getElementById('cre-s-' + i), q = document.getElementById('cre-q-' + i);
    if(sel){ const v = sel.value; if(v.indexOf('prep:') === 0){ l.prep = v.slice(5); delete l.ing; } else { l.ing = v; delete l.prep; } }
    if(q){ const nv = String(q.value).replace(',', '.'); if(String(l.q) !== nv) delete l.est; l.q = nv; }
    const c = document.getElementById('cre-c-' + i); if(c) l.cond = c.value;
  });
  const pe = document.getElementById('cre-part'); if(pe) E.part = pe.value;
  const n = document.getElementById('cre-nom'), r = document.getElementById('cre-rend');
  if(n) E.nom = n.value; if(r) E.rend = r.value;
}
function cr_recAdd(){ cr_recRead(); CR.recEdit.l.push({ ing:'', q:'' }); cr_render(); }
function cr_recStartAdd(kind, id){ cr_recStart(kind, id); if(CR.recEdit.l.some(l=>l.ing || l.prep)) CR.recEdit.l.push({ ing:'', q:'' }); cr_render(); }
function cr_recDel(i){ cr_recRead(); CR.recEdit.l.splice(Number(i), 1); cr_render(); }
function cr_recCancel(){ CR.recEdit = null; cr_render(); }
function cr_recPeser(i){ cr_recRead(); delete CR.recEdit.l[Number(i)].est; cr_render(); }
async function cr_recSave(){
  if(!cr_isAdm() || CR.busy || !CR.recEdit) return;
  cr_recRead();
  const E = CR.recEdit, l = E.l.filter(x=>(x.ing || x.prep) && Number(x.q) > 0).map(x=>Object.assign({ q:Math.round(Number(x.q) * 10) / 10 }, x.ing ? { ing:x.ing } : { prep:x.prep }, x.est ? { est:true } : {}, x.sop ? { sop:x.sop } : {}, E.kind === 'kit' ? { cond:x.cond || 'toujours' } : {}));
  const now = new Date().toISOString();
  CR.busy = true; cr_render();
  try{
    if(E.kind === 'kit'){
      const part = Math.max(0, Math.min(100, Math.round(Number(String(E.part).replace(',', '.')) || 0)));
      await cr_cfgCol.doc('kit').set({ l, partEmporter:part, majLe:now, majPar:session.username });
      cr_say('✅ Kit commande enregistré.');
    } else if(E.kind === 'plat'){
      await cr_platsCol.doc(E.id).update({ recette:{ l, majLe:now, majPar:session.username }, majLe:now, majPar:session.username });
      cr_say('✅ Recette enregistrée.');
    } else {
      const nom = cr_clean(E.nom), rend = Math.round(Number(String(E.rend).replace(',', '.')) || 0);
      if(!nom || !(rend > 0)){ cr_say('Donne un nom à la préparation et ce qu’elle rend (en grammes).', false); CR.busy = false; cr_render(); return; }
      const liste = (CR.preps || []).map(x=>Object.assign({}, x));
      const id = E.id || cr_slug(nom, new Set(liste.map(x=>x.id))).replace(/^p_/, 'prep_');
      const it = { id, nom, rend, l:l.filter(x=>x.ing || (x.prep && x.prep !== id)) };
      const i = liste.findIndex(x=>x.id === id); if(i >= 0) liste[i] = it; else liste.push(it);
      await cr_cfgCol.doc('preparations').set({ liste, majLe:now, majPar:session.username }, { merge:true });
      cr_say(`✅ Préparation « ${nom} » enregistrée.`);
    }
    CR.recEdit = null;
  }catch(e){ cr_say('Enregistrement impossible : ' + cr_errTxt(e), false); }
  CR.busy = false; cr_render();
}
function cr_recEditor(withPreps){
  const E = CR.recEdit, ings = cr_ingNames(), dis = CR.busy ? 'disabled' : '';
  const opts = (l)=>`<option value="">— ingrédient —</option>` + ings.map(n=>`<option value="${esc(n)}" ${l.ing === n ? 'selected' : ''}>${esc(n)}</option>`).join('') +
    (withPreps && (CR.preps || []).length ? `<optgroup label="Préparations">${CR.preps.map(pr=>`<option value="prep:${esc(pr.id)}" ${l.prep === pr.id ? 'selected' : ''}>${esc(pr.nom)}</option>`).join('')}</optgroup>` : '') +
    (l.ing && ings.indexOf(l.ing) < 0 ? `<option value="${esc(l.ing)}" selected>${esc(l.ing)} (absent de Dépenses)</option>` : '');
  let h = E.l.map((l, i)=>`<div class="cre-row"><select id="cre-s-${i}">${opts(l)}</select>
      <input id="cre-q-${i}" inputmode="decimal" value="${esc(l.q)}" placeholder="g"><span class="cre-u">${E.kind === 'kit' && l.ing && !/sauce|soja|gingembre|wasabi/i.test(l.ing) ? 'g/pcs' : 'g'}</span>
      ${E.kind === 'kit' ? `<select id="cre-c-${i}" class="cre-cond">${Object.keys(CR_KIT_COND).map(c=>`<option value="${c}" ${(l.cond || 'toujours') === c ? 'selected' : ''}>${CR_KIT_COND[c]}</option>`).join('')}</select>` : ''}
      ${l.est ? `<button type="button" class="cre-est" onclick="cr_recPeser(${i})" title="Touche quand le grammage a été pesé">estimé</button>` : ''}
      <button type="button" class="btn ghost small" onclick="cr_recDel(${i})" aria-label="Retirer">✕</button></div>`).join('');
  h += `<div class="crf-btns" style="border:none;margin-top:6px;padding-top:0;"><button type="button" class="btn ghost small" onclick="cr_recAdd()">+ ingrédient</button></div>
    <div class="stat-label" style="font-size:12px;">Un ingrédient manque ? Ajoute-le d’abord dans Dépenses › Réglages › Ingrédients (même nom que sur les achats).</div>
    <div class="crf-btns"><button type="button" class="btn moss" onclick="cr_recSave()" ${dis}>Enregistrer la recette</button><button type="button" class="btn ghost" onclick="cr_recCancel()">Annuler</button></div>`;
  return h;
}

/* Tableau des lignes d'une recette (plat ou préparation) */
function cr_coutTable(c){
  const fmt = (n)=>Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ');
  return `<table class="cre-t">` + c.det.map(d=>`<tr><td>${esc(d.nom)}${d.l.sop ? ' <small>SOP Stock</small>' : d.l.prep ? ' <small>préparation</small>' : ''}</td>
    <td class="r g">${d.l.est ? '≈ ' : ''}${cr_qty(d.q)} g</td><td class="r">${d.da === null ? '<span style="color:var(--amber);">prix ?</span>' : fmt(d.da) + ' DA'}</td></tr>`).join('') + `</table>`;
}
/* Fiche d'un plat › « 6. Combien me coûte ce plat ? » */
function cr_blockCout(p){
  const fmt = (n)=>Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ');
  const cat = cr_catList().find(c=>c.id === p.cat) || {}, prix = Number(p.prix) || 0;
  let h = `<div class="cre-box"><div class="cre-head">${esc(p.nom)}${Number(cat.pieces) > 0 ? ' · ' + cr_qty(cat.pieces) + ' pièces' : ''}${prix > 0 ? ' · vendu ' + fmt(prix) + ' DA' : ''}</div>
    <div class="cre-q">6. Combien me coûte ce plat ?</div>`;
  if(CR.recEdit && CR.recEdit.kind === 'plat' && CR.recEdit.id === p.id) return h + cr_recEditor(true) + '</div>';
  const L = cr_recLines(p), btns = `<div class="cre-btns"><button type="button" class="cre-b wide" data-p="${esc(p.id)}" onclick="cr_recStart('plat', this.dataset.p)">${L.length ? 'Modifier la recette' : 'Écrire la recette'}</button>
    <button type="button" class="cre-b" data-p="${esc(p.id)}" onclick="cr_recStartAdd('plat', this.dataset.p)">+ ingrédient</button></div>`;
  if(!L.length) return h + `<div class="cre-note">Pas encore de recette : le coût de ce plat est inconnu.</div>` + btns + '</div>';
  const c = cr_cout(L), fc = prix > 0 ? c.total / prix * 100 : 0, inc = c.manque.length > 0;
  h += cr_coutTable(c);
  h += `<div class="cre-kpi"><div><small>Coût du plat</small><b>${inc ? '≥ ' : ''}${fmt(c.total)} DA</b></div>
    <div><small>Food cost</small><b style="color:${prix > 0 && !inc ? cr_fcCol(fc) : 'var(--ink-muted)'};">${prix > 0 ? (inc ? '≥ ' : '') + Math.round(fc) + ' %' : '—'}</b></div></div>
    <div class="cre-note">Marge brute : ${inc ? '≤ ' : ''}${fmt(prix - c.total)} DA par plat${inc ? ' · ' + c.manque.length + ' prix manquant' + (c.manque.length > 1 ? 's' : '') : ''}${c.est ? ' · ≈ grammage estimé, à peser' : ''}</div>`;
  if(typeof px_achats === 'undefined' || !px_achats) h += `<div class="cre-note">Lecture des prix d’achat…</div>`;
  return h + btns + '</div>';
}

/* ==================== Kit commande : ce qui part avec chaque commande (sauces, gingembre, wasabi, baguettes, sac) ====================
   carte_config/kit = { l:[{ ing|prep, q, cond }], partEmporter:<% des commandes à emporter ou en livraison> }
   Resto Pro ne dit pas si une commande est en salle, à emporter ou en livraison : la condition « emporter » est comptée × partEmporter %. */
const CR_KIT_COND = { toujours:'chaque commande', sushi:'si sushi', nem:'si nems', gyoza:'si gyoza', multi:'si plusieurs plats', cru:'si poisson cru', emporter:'à emporter / livraison' };
const CR_KIT_TAG = { toujours:'', sushi:'si sushi', nem:'si nems', gyoza:'si gyoza', multi:'si plusieurs plats', cru:'si poisson cru', emporter:'emporter / livraison' };
function cr_platsDuNom(k){ return CR.plats.filter(p=>cr_rpOf(p).some(x=>cr_key(x) === k)); }
function cr_estCru(p){ return p.cat === 'sashimi' || (p.cat !== 'crispy' && cr_recLines(p).some(l=>l.ing === 'Saumon' || l.ing === 'Poisson blanc')); }
/* Ce qu'une commande contient : { sushi, nem, gyoza, cru, n:<nombre de plats> } */
function cr_tkFlags(t){
  const f = { sushi:false, nem:false, gyoza:false, cru:false, n:0 };
  t.l.forEach(([k, q])=>{
    const ps = cr_platsDuNom(k); if(!ps.length) return;
    f.n += ps.length * (Number(q) || 1);
    ps.forEach(p=>{ const c = cr_catList().find(x=>x.id === p.cat) || {};
      if(c.groupe === 'Sushi' || c.groupe === 'Allo Crunch') f.sushi = true;
      if(p.cat === 'nem') f.nem = true; if(p.cat === 'gyoza') f.gyoza = true; if(cr_estCru(p)) f.cru = true; });
  });
  return f;
}
/* Coût du kit sur les 30 derniers jours : { total, nb, moy, min, max, det, manque } */
function cr_kitCout(){
  const K = CR.kit || {}, L = (Array.isArray(K.l) ? K.l : []).filter(l=>l && (l.ing || l.prep));
  const c = cr_cout(L), part = (Number(K.partEmporter) || 0) / 100;
  const r = { total:0, nb:0, min:null, max:null, det:c.det, manque:c.manque, L };
  if(!CR.tk) return r;
  CR.tk.forEach(t=>{
    const f = cr_tkFlags(t); if(!f.n) return;
    let v = 0;
    c.det.forEach(d=>{ const cd = d.l.cond || 'toujours'; if(d.da === null) return;
      const ok = cd === 'toujours' || cd === 'emporter' || (cd === 'multi' ? f.n >= 2 : f[cd]);
      if(ok) v += d.da * (cd === 'emporter' ? part : 1); });
    r.total += v; r.nb++; r.min = r.min === null ? v : Math.min(r.min, v); r.max = r.max === null ? v : Math.max(r.max, v);
  });
  r.moy = r.nb ? r.total / r.nb : 0;
  return r;
}
function cr_blockKit(){
  const fmt = (n)=>Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ');
  let h = `<div class="cre-box" style="margin-top:0;"><div class="cre-q" style="padding-top:0;">Combien me coûte ce qui part avec chaque commande ?</div>`;
  if(CR.recEdit && CR.recEdit.kind === 'kit'){
    const E = CR.recEdit;
    return h + cr_recEditor(true).replace('<div class="crf-btns"><button type="button" class="btn moss"',
      `<div class="cre-row"><span style="flex:1;">Part des commandes à emporter ou en livraison</span><input id="cre-part" inputmode="numeric" value="${esc(E.part)}" style="width:70px;"><span class="cre-u">%</span></div>
      <div class="cre-note" style="margin-top:0;">Resto Pro ne le dit pas : mets ton estimation, on aura le vrai chiffre avec la caisse de l’application.</div><div class="crf-btns"><button type="button" class="btn moss"`) + '</div>';
  }
  const r = cr_kitCout(), K = CR.kit || {};
  if(!r.L.length) return h + `<div class="cre-note">Pas encore de kit : les sauces et accompagnements ne sont pas comptés.</div>
    <div class="cre-btns"><button type="button" class="cre-b wide" onclick="cr_recStart('kit', 'kit')">Écrire le kit</button></div></div>`;
  h += `<table class="cre-t">` + r.det.map(d=>{ const cd = d.l.cond || 'toujours';
    return `<tr><td>${esc(d.nom)}${CR_KIT_TAG[cd] ? ' <small>' + CR_KIT_TAG[cd] + '</small>' : ''}</td><td class="r g">${d.l.est ? '≈ ' : ''}${cr_qty(d.q)}${/baguette|sac|boite|boîte/i.test(d.nom) ? '' : ' g'}</td>
      <td class="r">${d.da === null ? '<span style="color:var(--amber);">prix ?</span>' : fmt(d.da) + ' DA'}</td></tr>`; }).join('') + `</table>`;
  const inc = r.manque.length ? '≥ ' : '';
  h += `<div class="cre-kpi"><div><small>Par commande (moyenne)</small><b>${inc}${fmt(r.moy)} DA</b></div><div><small>30 derniers jours</small><b>${inc}${fmt(r.total)} DA</b></div></div>
    <div class="cre-note">${fmt(r.nb)} commandes dans Resto Pro · de ${fmt(r.min)} à ${fmt(r.max)} DA selon la commande · à emporter / livraison : ${Number(K.partEmporter) || 0} %${r.manque.length ? ' · ' + r.manque.length + ' prix manquant' + (r.manque.length > 1 ? 's' : '') : ''}</div>
    <div class="cre-btns"><button type="button" class="cre-b wide" onclick="cr_recStart('kit', 'kit')">Modifier le kit</button><button type="button" class="cre-b" onclick="cr_recStartAdd('kit', 'kit')">+ ingrédient</button></div></div>`;
  return h;
}

/* Onglet « Préparations » : riz vinaigré, sauces, farces… */
function cr_blockPreps(){
  const fmt = (n)=>Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ');
  let h = `<div class="ticket cr-card cr-verif">` + cr_blockKit() + `<div class="cv-q">Combien me coûte chaque sous-préparation ?</div>`;
  if(CR.msg) h += `<div class="cr-msg ${CR.msgOk ? 'ok' : 'bad'}">${esc(CR.msg)}</div>`;
  const E = CR.recEdit && CR.recEdit.kind === 'prep' ? CR.recEdit : null, vo = CR.vOpen || {};
  const usage = (id)=>CR.plats.filter(p=>cr_recLines(p).some(l=>l.prep === id)).length + (CR.preps || []).filter(x=>(x.l || []).some(l=>l.prep === id)).length;
  (CR.preps || []).slice().sort((a, b)=>String(a.nom).localeCompare(String(b.nom), 'fr')).forEach(pr=>{
    if(E && E.id === pr.id) return;
    const c = cr_prepCout(pr, 0), det = cr_cout((pr.l || []).filter(l=>l && (l.ing || l.prep)), 0), open = !!vo['prep_' + pr.id], u = usage(pr.id);
    const est = (pr.l || []).some(l=>l.est);
    h += `<div class="cv-row cv-tap" data-k="${esc('prep_' + pr.id)}" onclick="cr_toggleVerif(this.dataset.k)"><div class="cv-main"><div class="cv-nm">${esc(pr.nom)}</div>
      <div class="cv-sub">${cr_qty(pr.rend)} g obtenus · utilisée dans ${u} recette${u > 1 ? 's' : ''}${est ? ' · ≈ estimée' : ''}</div></div>
      <span class="cv-tag" style="text-align:right;">${c.pg !== null ? '<b style="color:var(--ink);font-size:15px;">' + fmt(c.pg * 1000) + ' DA</b><br>le kg' : '<span style="color:var(--amber);">prix ?</span>'}</span></div>`;
    if(open) h += `<div class="cre-box" style="margin:0 0 12px;">` + cr_coutTable(det) +
      `<div class="cre-note">Total ${det.manque.length ? '≥ ' : ''}${fmt(det.total)} DA pour ${cr_qty(pr.rend)} g${det.manque.length ? ' · prix manquants : ' + esc(det.manque.join(', ')) : ''}</div>
      <div class="cre-btns"><button type="button" class="cre-b wide" data-id="${esc(pr.id)}" onclick="cr_recStart('prep', this.dataset.id)">Modifier la fiche</button></div></div>`;
  });
  if(E) h += `<div class="cre-box"><input id="cre-nom" placeholder="Nom (ex. Sauce nem)" value="${esc(E.nom || '')}">
      ${cr_recEditor(true).replace('<div class="crf-btns"><button type="button" class="btn moss"', `<div class="cre-row"><span style="flex:1;">Ça donne combien au total ?</span><input id="cre-rend" inputmode="numeric" value="${esc(E.rend || '')}" placeholder="g" style="width:90px;"><span class="cre-u">g</span></div><div class="crf-btns"><button type="button" class="btn moss"`)}</div>`;
  else h += `<div class="cre-btns"><button type="button" class="cre-b wide" onclick="cr_recStart('prep', '')">+ Nouvelle sous-préparation</button></div>`;
  return h + '</div>';
}

/* ==================== Lot 3 : fiche d'un plat ==================== */
const cr_canEdit = ()=>cr_isAdm() || !!(session && session.permissions && session.permissions.carte);
const cr_isEpuise = (p)=>!!(p && p.epuise && p.epuiseLe === todayISO());   // « épuisé aujourd'hui » : redevient disponible le lendemain
function cr_openPlat(id){ CR.open = id; CR.keepFor = ''; CR.recEdit = null; CR.confirmArch = false; CR.msg = ''; cr_render(); try{ window.scrollTo(0, 0); }catch(e){} }
function cr_closePlat(){ const id = CR.open; CR.open = ''; cr_render(); try{ const el = document.querySelector('[data-row="' + id + '"]'); if(el) el.scrollIntoView({ block:'center' }); }catch(e){} }
const cr_val = (id)=>{ const el = document.getElementById(id); return el ? el.value : ''; };

/* Enregistrer : nom, arabe, prix (l'ancien prix part dans l'historique), descriptions, catégorie, canaux, menu QR */
async function cr_savePlat(){
  const p = cr_platById(CR.open); if(!p || !cr_canEdit() || CR.busy) return;
  const nom = cr_clean(cr_val('crf-nom')), prix = Math.round(Number(String(cr_val('crf-prix')).replace(/\s/g, '').replace(',', '.')));
  if(!nom){ cr_say('Le nom du plat ne peut pas être vide.', false); cr_render(); return; }
  if(!(prix >= 0) || isNaN(prix)){ cr_say('Le prix doit être un nombre (en DA).', false); cr_render(); return; }
  const canaux = CR_CANAUX.filter(c=>{ const el = document.getElementById('crf-c-' + c); return el && el.checked; });
  const upd = { nom, nom_ar:cr_clean(cr_val('crf-nomar')), desc:cr_clean(cr_val('crf-desc')), desc_ar:cr_clean(cr_val('crf-descar')),
    cat:cr_val('crf-cat') || p.cat, canaux, surQR:!!(document.getElementById('crf-qr') || {}).checked, majLe:new Date().toISOString(), majPar:session.username };
  const old = Math.round(Number(p.prix) || 0);
  if(prix !== old){
    upd.prix = prix;
    if(old > 0) upd.prixAnciens = (Array.isArray(p.prixAnciens) ? p.prixAnciens : []).concat([{ prix:old, jusqu:todayISO(), par:session.username }]);
  }
  CR.busy = true; cr_render();
  try{ await cr_platsCol.doc(p.id).update(upd); cr_say(prix !== old ? `✅ Enregistré. Nouveau prix : ${cr_money(prix)} (ancien : ${cr_money(old)}).` : '✅ Enregistré.'); }
  catch(e){ cr_say('Enregistrement impossible : ' + cr_errTxt(e), false); }
  CR.busy = false; cr_render();
}
async function cr_toggleEpuise(){
  const p = cr_platById(CR.open); if(!p || !cr_canEdit() || CR.busy) return;
  const on = !cr_isEpuise(p);
  CR.busy = true; cr_render();
  try{ await cr_platsCol.doc(p.id).update({ epuise:on, epuiseLe:on ? todayISO() : '', majLe:new Date().toISOString(), majPar:session.username });
    cr_say(on ? '⛔ Épuisé pour aujourd’hui : il redevient disponible demain matin tout seul.' : '✅ De nouveau disponible.'); }
  catch(e){ cr_say('Changement impossible : ' + cr_errTxt(e), false); }
  CR.busy = false; cr_render();
}
function cr_askArch(v){ CR.confirmArch = !!v; cr_render(); }
async function cr_archPlat(){
  const p = cr_platById(CR.open); if(!p || !cr_canEdit() || CR.busy) return;
  CR.busy = true; cr_render();
  try{ await cr_platsCol.doc(p.id).update({ actif:false, surQR:false, archiveLe:new Date().toISOString(), archivePar:session.username, majLe:new Date().toISOString(), majPar:session.username });
    CR.open = ''; cr_say(`« ${p.nom} » est retiré de la carte (rangé, pas effacé : ses ventes passées sont gardées).`); }
  catch(e){ cr_say('Impossible de retirer ce plat : ' + cr_errTxt(e), false); }
  CR.busy = false; CR.confirmArch = false; cr_render();
}

function cr_blockFiche(p){
  const ed = cr_canEdit(), dis = (CR.busy || !ed) ? 'disabled' : '', ro = ed ? '' : 'readonly';
  const cat = cr_catList().find(c=>c.id === p.cat) || {}, ep = cr_isEpuise(p);
  const q = (t)=>`<div class="crf-q">${t}</div>`;
  let h = `<div class="ticket cr-card">
    <div class="row-between" style="gap:8px;margin-bottom:6px;"><button type="button" class="btn ghost small" onclick="cr_closePlat()">← Ma carte</button>
      <span class="chip" style="${ep ? 'background:var(--rust-bg);color:var(--rust);' : 'background:var(--moss-bg);color:var(--moss);'}">${ep ? 'Épuisé aujourd’hui' : 'Disponible'}</span></div>
    <div class="stat-label" style="font-size:13px;">${esc(cat.nom || 'Sans catégorie')}${Number(cat.pieces) > 0 ? ' · ' + cr_qty(cat.pieces) + ' pièces' : ''}</div>`;
  if(CR.msg) h += `<div class="cr-msg ${CR.msgOk ? 'ok' : 'bad'}">${esc(CR.msg)}</div>`;
  h += q('1. Comment s’appelle ce plat ?') +
    `<input id="crf-nom" value="${esc(p.nom || '')}" ${ro}><input id="crf-nomar" dir="rtl" lang="ar" placeholder="الاسم بالعربية" value="${esc(p.nom_ar || '')}" ${ro}>`;
  /* prix + contrôle Resto Pro (noms reliés « vendu seul ») */
  const seuls = cr_rpOf(p).filter(k=>cr_linkInfo(p, k).role === 'seul').map(k=>cr_findCand(cr_key(k))).filter(c=>cr_puRecent(c) > 0);
  let chk = '';
  if(seuls.length){
    const diff = seuls.filter(c=>Math.round(cr_puRecent(c)) !== Math.round(Number(p.prix) || 0));
    chk = diff.length ? `<span style="color:var(--rust);font-weight:700;">⚠ Resto Pro : ${diff.map(c=>cr_money(cr_puRecent(c))).join(', ')}</span>` : `<span style="color:var(--moss);">✔ pareil dans Resto Pro</span>`;
  } else if(cr_isAdm() && CR.rp) chk = '<span class="stat-label">pas vendu seul dans Resto Pro</span>';
  h += q('2. Combien il coûte au client ?') +
    `<div class="crf-px"><input id="crf-prix" inputmode="numeric" value="${Math.round(Number(p.prix) || 0)}" ${ro}><span>DA</span><span class="crf-chk">${chk}</span></div>`;
  const anc = (Array.isArray(p.prixAnciens) ? p.prixAnciens : []).slice().reverse();
  if(anc.length) h += `<div class="stat-label" style="font-size:12px;margin-top:4px;">${anc.map(a=>'Avant : ' + cr_money(a.prix) + ' jusqu’au ' + cr_date(a.jusqu)).join('<br>')}</div>`;
  h += q('3. Qu’est-ce que le client lit sur le menu ?') +
    `<textarea id="crf-desc" rows="2" placeholder="Description en français" ${ro}>${esc(p.desc || '')}</textarea>
     <textarea id="crf-descar" rows="2" dir="rtl" lang="ar" placeholder="الوصف بالعربية" ${ro}>${esc(p.desc_ar || '')}</textarea>`;
  const can = Array.isArray(p.canaux) ? p.canaux : CR_CANAUX, lab = { salle:'Salle', emporter:'À emporter', livraison:'Livraison' };
  h += q('4. Où il est vendu ?') + `<div class="crf-ch">` +
    CR_CANAUX.map(c=>`<label><input type="checkbox" id="crf-c-${c}" ${can.indexOf(c) >= 0 ? 'checked' : ''} ${dis}> ${lab[c]}</label>`).join('') +
    `<label><input type="checkbox" id="crf-qr" ${p.surQR !== false ? 'checked' : ''} ${dis}> Menu QR</label></div>
    <div style="margin-top:8px;"><select id="crf-cat" ${dis}>${cr_catList().map(c=>`<option value="${esc(c.id)}" ${c.id === p.cat ? 'selected' : ''}>${esc((c.groupe ? c.groupe + ' › ' : '') + c.nom)}</option>`).join('')}</select></div>`;
  /* 5. liens Resto Pro (lecture) */
  const rows = cr_rpOf(p).map(k=>({ c:cr_findCand(cr_key(k)), k, inf:cr_linkInfo(p, k) }));
  const seulTxt = rows.filter(r=>r.inf.role === 'seul').map(r=>esc(r.c ? r.c.n : r.k)).join(', ');
  const boxTxt = rows.filter(r=>r.inf.role === 'box').map(r=>esc((r.inf.box || 'Box') + (r.inf.pcs ? ' ' + cr_qty(r.inf.pcs) + ' pcs' : ''))).join(' · ');
  h += q('5. Comment Resto Pro l’appelle ?') + `<div style="font-size:14px;line-height:1.6;">${rows.length
      ? (seulTxt ? 'Seul : ' + seulTxt : '<span class="stat-label">Jamais vendu seul</span>') + (boxTxt ? `<br><span class="stat-label">Box : ${boxTxt}</span>` : '')
      : '<span class="stat-label">Aucun nom Resto Pro relié.</span>'}</div>
    <div class="stat-label" style="font-size:12px;">Pour changer ces liens : touche « 🔗 » dans la liste des plats.</div>`;
  if(cr_isAdm()) h += cr_blockCout(p);
  if(ed){
    h += `<div class="crf-btns"><button type="button" class="btn moss" onclick="cr_savePlat()" ${dis}>Enregistrer</button>
      <button type="button" class="btn ghost" onclick="cr_toggleEpuise()" ${dis}>${ep ? 'Remettre disponible' : 'Épuisé aujourd’hui'}</button>
      <button type="button" class="btn ghost" onclick="cr_askArch(1)" ${dis} title="Retirer de la carte">🗄</button></div>`;
    if(CR.confirmArch) h += `<div class="cr-confirm">Retirer « ${esc(p.nom)} » de la carte ? Il ne sera plus affiché ni sur le menu QR. Rien n’est effacé : ses ventes passées sont gardées.
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;"><button type="button" class="btn small" style="background:var(--rust);color:#fff;" onclick="cr_archPlat()" ${dis}>Oui, retirer</button>
      <button type="button" class="btn ghost small" onclick="cr_askArch(0)">Annuler</button></div></div>`;
  }
  return h + '</div>';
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
  const nbFiche = CR.plats.filter(p=>p.fiche).length, nbSans = CR.plats.filter(p=>!cr_rpOf(p).length).length;
  h += `<div class="stat-label" style="font-size:13px;margin-bottom:6px;"><b>${CR.plats.length}</b> plat${CR.plats.length > 1 ? 's' : ''} · ${nbFiche} avec fiche technique · ${nbSans ? '<span style="color:var(--rust);">' + nbSans + ' sans nom Resto Pro</span>' : 'tous reliés à Resto Pro'}</div>`;
  /* groupes (familles) dans l'ordre, puis « Autres » ; si aucune catégorie n'a de groupe, pas de titre de groupe */
  const withGrp = cats.some(c=>c.groupe);
  const grpOf = (c)=>CR_GROUPES.indexOf(c.groupe) >= 0 ? c.groupe : 'Autres';
  const familles = CR_GROUPES.concat(['Autres']).map(g=>({ g, cats:cats.filter(c=>grpOf(c) === g).map(c=>({ c, l:CR.plats.filter(p=>p.cat === c.id) })) }));
  const orphans = CR.plats.filter(p=>!known.has(p.cat));
  if(orphans.length) familles[familles.length - 1].cats.push({ c:{ id:'', nom:'Sans catégorie' }, l:orphans });
  familles.forEach(f=>{
    const fc = f.cats.filter(x=>x.l.length);
    if(!fc.length) return;
    if(withGrp) h += `<div class="cr-grp">${esc(f.g)}</div>`;
    fc.forEach(x=>{
      const pc = Number(x.c.pieces) > 0 ? ' · ' + cr_qty(x.c.pieces) + ' pièce' + (Number(x.c.pieces) > 1 ? 's' : '') : '';
      h += `<div class="cr-cat">${esc(x.c.nom + pc)} <span class="cr-n">${x.l.length}</span></div>`;
      x.l.slice().sort((a, b)=>(Number(a.ordre) || 0) - (Number(b.ordre) || 0) || String(a.nom).localeCompare(String(b.nom), 'fr')).forEach(p=>{ h += cr_rowPlat(p); });
    });
  });
  return h + '</div>';
}

/* Une ligne de plat : nom, prix, 🔗 n (noms Resto Pro reliés, touchable pour voir/retirer), fiche */
function cr_rowPlat(p){
  const off = p.actif === false, rp = cr_rpOf(p), open = !!CR.openRp[p.id], dis = CR.busy ? 'disabled' : '';
  let h = `<div class="cr-row${off ? ' off' : ''}" data-row="${esc(p.id)}"><span class="cr-nm cr-open" data-p="${esc(p.id)}" onclick="cr_openPlat(this.dataset.p)" title="Ouvrir la fiche du plat">${esc(p.nom || p.id)}${p.nom_ar ? ` <small class="stat-label" dir="rtl">${esc(p.nom_ar)}</small>` : ''}${off ? ' <span class="chip" style="background:var(--rust-bg);color:var(--rust);">masqué</span>' : ''}${cr_isEpuise(p) ? ' <span class="chip" style="background:var(--amber-bg);color:var(--amber);">épuisé</span>' : ''}</span>
    <span class="cr-px mono">${Number(p.prix) > 0 ? cr_money(p.prix) : '<span style="color:var(--amber);">prix ?</span>'}</span>
    <button type="button" class="cr-lk${rp.length ? '' : ' zero'}${open ? ' on' : ''}" data-p="${esc(p.id)}" onclick="cr_toggleRp(this.dataset.p)" title="Noms Resto Pro reliés à ce plat">🔗 ${rp.length}</button>
    <span class="cr-fi" style="color:${p.fiche ? 'var(--moss)' : 'var(--ink-muted)'};">${p.fiche ? '✔ fiche' : '✖ fiche'}</span></div>`;
  if(open){
    h += `<div class="cr-rpl">`;
    if(!rp.length) h += `<div class="stat-label" style="font-size:13px;">Aucun nom Resto Pro relié : ce plat n’est pas encore compté dans les ventes.${cr_isAdm() ? ' Utilise l’assistant plus bas pour le relier.' : ''}</div>`;
    const rows = rp.map((k, i)=>({ k, i, c:cr_findCand(cr_key(k)), inf:cr_linkInfo(p, k) }));
    [['seul', 'Vendu seul'], ['box', 'Dans une box ou une formule']].forEach(([role, titre])=>{
      const l = rows.filter(r=>r.inf.role === role); if(!l.length) return;
      h += `<div class="cr-rpt">${titre}</div>`;
      l.forEach(r=>{
        const pcs = r.inf.pcs ? cr_qty(r.inf.pcs) + ' pcs · ' : '';
        let info = r.c && !r.c.sansVente ? ` <small class="stat-label">· vendu ${cr_qty(r.c.q)} ×</small>` : '';
        if(role === 'seul' && cr_puRecent(r.c) > 0 && Number(p.prix) > 0){
          const ok = Math.round(cr_puRecent(r.c)) === Math.round(Number(p.prix));
          info += ok ? ' <small style="color:var(--moss);">✔ prix vérifié</small>' : ` <small style="color:var(--rust);font-weight:700;">⚠ Resto Pro ${cr_money(cr_puRecent(r.c))}</small>`;
        }
        const nm = role === 'box' ? pcs + (r.inf.box || 'Box') : pcs + (r.c ? r.c.n : r.k);
        h += `<div class="cr-rpi"><span class="cr-nm">${esc(nm)}${info}${role === 'box' ? `<small class="stat-label" style="display:block;">${esc(r.c ? r.c.n : r.k)}</small>` : ''}</span>${cr_isAdm()
          ? `<button type="button" class="btn ghost small" data-p="${esc(p.id)}" data-i="${r.i}" onclick="cr_toggleRole(this.dataset.p, this.dataset.i)" ${dis} title="Changer : vendu seul ⇄ dans une box">${role === 'box' ? '→ seul' : '→ box'}</button>
             <button type="button" class="btn ghost small" data-p="${esc(p.id)}" data-i="${r.i}" onclick="cr_unlink(this.dataset.p, this.dataset.i)" ${dis}>retirer</button>` : ''}</div>`;
      });
    });
    h += `</div>`;
  }
  return h;
}

/* Bloc 2 — « Quels noms Resto Pro ne sont pas encore reliés à un plat de ma carte ? » (administrateur) */
function cr_blockReprise(){
  const dis = CR.busy ? 'disabled' : '';
  let h = `<div class="ticket cr-card" id="cr-reprise"><div class="cr-q">Quels noms Resto Pro ne sont pas encore reliés à un plat de ma carte ?</div>`;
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
  h += `<div class="cr-sum"><b>${todo.length}</b> nom${todo.length > 1 ? 's' : ''} à relier · ${nbIn} déjà relié${nbIn > 1 ? 's' : ''} · ${ecKeys.length} écarté${ecKeys.length > 1 ? 's' : ''}</div>`;
  if(!CR.rp.daysDetail) h += `<div class="cr-msg bad">Aucun détail de ticket trouvé sur la période : le PC du restaurant n’a peut-être pas encore envoyé les ventes.</div>`;

  if(!todo.length){
    h += `<div class="cr-empty" style="padding:16px 10px;"><div style="font-size:26px;">✅</div><div style="font-weight:700;margin-top:4px;">Tout est relié.</div>
      <div class="stat-label" style="font-size:13px;">Tous les noms vendus dans Resto Pro sont reliés à un plat de ta carte (ou écartés).</div></div>`;
  } else {
    /* bouton global : relier chaque nom au plat choisi dans son menu « Relier à… » */
    const all = cr_toLinkAll();
    if(all.length){
      h += CR.confirmAll
        ? `<div class="cr-confirm">Relier ces <b>${all.length}</b> nom${all.length > 1 ? 's' : ''} Resto Pro au plat affiché dans leur menu « Relier à… » ?
            <div class="stat-label" style="font-size:12px;margin-top:4px;">Vérifie d’abord les propositions ci-dessous : tu pourras toujours retirer un lien (touche « 🔗 » dans la liste des plats).</div>
            <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;"><button type="button" class="btn moss small" onclick="cr_linkAll()" ${dis}>Oui, tout relier</button>
            <button type="button" class="btn ghost small" onclick="cr_cancelAll()">Annuler</button></div></div>`
        : `<div style="margin:2px 0 8px;"><button type="button" class="btn ghost small" onclick="cr_askAll()" ${dis}>🔗 Relier toutes les correspondances proposées (${all.length})</button></div>`;
    }
    /* menu « Relier à… » : tous les plats, groupés par catégorie */
    const cats = cr_catList(), known = new Set(cats.map(c=>c.id));
    const sortP = (l)=>l.slice().sort((a, b)=>(Number(a.ordre) || 0) - (Number(b.ordre) || 0) || String(a.nom).localeCompare(String(b.nom), 'fr'));
    const platGroups = cats.map(c=>({ nom:c.nom, l:sortP(CR.plats.filter(p=>p.cat === c.id)) }))
      .concat([{ nom:'Sans catégorie', l:sortP(CR.plats.filter(p=>!known.has(p.cat))) }]).filter(g=>g.l.length);
    const linkOpts = (sel)=>`<option value="">${CR.plats.length ? '— Relier à… —' : '— Carte vide —'}</option>` + platGroups.map(g=>`<optgroup label="${esc(g.nom)}">` +
      g.l.map(p=>`<option value="${esc(p.id)}" ${p.id === sel ? 'selected' : ''}>${esc(cr_fullName(p) || p.id)}</option>`).join('') + '</optgroup>').join('');
    const catOpts = (sel)=>`<option value="">— Catégorie ? —</option>` + cats.map(c=>`<option value="${esc(c.id)}" ${c.id === sel ? 'selected' : ''}>${esc(c.nom)}</option>`).join('');
    todo.forEach(x=>{
      const pl = cr_plan(x), multi = pl.length > 1, sel = pl[0].id, p = (!multi && pl[0].part.role === 'seul' && sel) ? cr_platById(sel) : null, fi = cr_hasFiche(x.k);
      const auto = pl.some(o=>CR.linkSel[x.k + '#' + o.i] === undefined && o.id), ok = cr_planOk(pl);
      const vu = x.pu > 0 ? cr_money(x.pu) : '<span style="color:var(--amber);">prix inconnu</span>';
      const vendu = x.sansVente ? '<span style="color:var(--amber);">fiche sans vente</span>' : 'vendu ' + cr_qty(x.q) + ' × · dernier le ' + cr_date(x.last);
      let cmp = '';
      if(p){
        const diff = x.pu > 0 && Number(p.prix) > 0 && Math.round(x.pu) !== Math.round(Number(p.prix));
        cmp = ` · carte : <span style="${diff ? 'color:var(--rust);font-weight:700;' : ''}">${Number(p.prix) > 0 ? cr_money(p.prix) : 'prix ?'}</span>${diff ? ' <span style="color:var(--rust);">(prix différent)</span>' : ''}`;
      }
      h += `<div class="cr-cand" data-cand="${esc(x.k)}">
        <div class="cr-nm" style="font-weight:700;">${esc(x.n)}</div>
        <div class="cr-meta">Resto Pro : ${vu}${cmp} · ${vendu} · <span style="color:${fi ? 'var(--moss)' : 'var(--ink-muted)'};">${fi ? '✔ fiche' : '✖ fiche'}</span>${auto ? ' · <span style="color:var(--moss);">plat proposé</span>' : ''}</div>
        ${pl.map(o=>`<div class="cr-act cr-part">${(multi || o.part.box) ? `<span class="cr-pc">${o.part.q ? cr_qty(o.part.q) + ' × ' : ''}${esc(o.part.n)}${o.part.box ? ' <small class="stat-label">· ' + esc(o.part.box) + '</small>' : ''}</span>` : ''}
          <select data-id="${esc(x.k + '#' + o.i)}" onchange="cr_setLink(this.dataset.id, this.value)">${linkOpts(o.id)}</select></div>`).join('')}
        <div class="cr-act"><button type="button" class="btn moss small" data-k="${esc(x.k)}" onclick="cr_link(this.dataset.k)" ${dis || (ok ? '' : 'disabled')}>Relier${multi ? ' les ' + pl.length + ' plats' : ''}</button></div>
        <div class="cr-act cr-act2">
          <select class="cr-mini" data-k="${esc(x.k)}" onchange="cr_setCat(this.dataset.k, this.value)" title="Catégorie du nouveau plat">${catOpts(cr_selCat(x.k, x.n))}</select>
          <button type="button" class="btn ghost small" data-k="${esc(x.k)}" onclick="cr_add(this.dataset.k)" ${dis}>Nouveau plat</button>
          <button type="button" class="btn ghost small" data-k="${esc(x.k)}" onclick="cr_ecarter(this.dataset.k)" ${dis}>Écarter</button>
        </div></div>`;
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
