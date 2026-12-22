/* Allo Sushi Gestion — cuisine : saisie des cuisiniers, SOP Stock, magasinier, inventaire (repris tel quel de index.html) */
/* ==================== CUISINE — SAISIE DES CUISINIERS (version 2 : fiche programmée ingrédient par ingrédient) ====================
   • Tablette murale partagée : le cuisinier touche son prénom, tape son code à 4 chiffres, puis ne voit que SES ingrédients.
     La tablette revient seule à la liste des prénoms après N minutes sans toucher l'écran ; sur téléphone la session est gardée.
   • Chaque ingrédient a sa propre fiche (reconnue par son nom) :
       escalope / bœuf : « à découper » + « transféré vers le poulet haché / la viande hachée » (utilisé = différence) ;
                         le cuisinier du Wok a en plus « hachée directement » (escalope hachée sans découpe → poulet haché)
       saumon / L2     : « à découper » (L2 : « à décortiquer ») + déchet de cette opération (obligatoire, 0 si rien), sans stock de début ;
       avocat          : « disponible au début » (proposé depuis la veille, validé par le cuisinier), puis pesées de déchet (« + Déchet ») autant de fois que nécessaire ;
       gamba           : « à décortiquer » + « déchet » + part pour les nems (proposée = tout le net, validée ou corrigée), le reste va au wok ;
       poulet haché    : « dans les gyozas » (le disponible = chutes des escalopes + escalope hachée directement, les nems se calculent) ;
       viande hachée   : seulement « utilisée dans les gyozas » (achetée pour l'essentiel) ; les chutes de bœuf reçues sont affichées et la répartition chutes / stock acheté se calcule.
     Découpes, déchets et sorties peuvent se saisir plusieurs fois par service ; chaque saisie est corrigeable.
     En fin de service : restantes (coupée / non coupée) et quantités perdues (avec leur motif).
   • Données (collection existante « mise_en_place », rien d'autre ne change) :
       ckcfg                    : { settings:{lockMin,cutoff}, ings:{<id>:{ar}}, cooks:{<codeEmployé>:{n,pin,poste,ings:[]}}, meta:{<id>:{n,u}} }
       ck_<date>_<codeEmployé>  : { ckdate, emp, name, poste, done, recs:{<ingrédient>:{<saisie>:{t:'cut'|'waste'|'start'|'fin', f:{…}, at}}} }
   • Toute saisie est d'abord gardée sur l'appareil, puis envoyée dès que la connexion le permet.
   • La liste des ingrédients vient de Dépenses › Ingrédients (case « Suivi »), les prénoms du module Pointage. */
const CK_COL = db.collection('mise_en_place');
const CK_OBK = 'ck_outbox_v2', CK_SSK = 'ck_session_v1', CK_LGK = 'ck_lang_v1';
let ck_started = false, ck_cfg = { settings:{}, ings:{}, cooks:{}, meta:{} }, ck_cfgReady = false, ck_saveT = null;
let ck_btnsRaw = [], ck_ingsRaw = [], ck_ingsReady = false, ck_emp = {}, ck_empReady = false;
let ck_view = '', ck_tab = 'stock', ck_who = null, ck_pinFor = null, ck_pin = '', ck_pinErr = '', ck_adate = '';
let ck_form = null, ck_ingOpen = null, ck_err = '', ck_ban = null, ck_banT = null, ck_restored = false, ck_metaSent = '';
let ck_last = Date.now(), ck_wl = null, ck_obBusy = false, ck_obFull = false;
let ck_ob = (()=>{ try{ return JSON.parse(localStorage.getItem(CK_OBK) || '{}') || {}; }catch(e){ return {}; } })();
const ck_isAdmin = ()=>!!(session && session.isAdmin);
const ck_isWide = ()=>window.innerWidth >= 700;
const ck_nrm = (s)=>String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const ck_a = (s)=>JSON.stringify(String(s)).replace(/"/g, '&quot;');
const ck_num = (s)=>{ const x = parseFloat(String(s).replace(',', '.')); return isNaN(x) ? null : x; };
const ck_r = (x)=>Math.round(x * 1000) / 1000;
const ck_hm = (iso)=>{ const d = new Date(iso); return isNaN(d) ? '' : String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const ck_ymd = (d)=>d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
function ck_service0(){ const h = ss_cut(), c = isNaN(h) ? 5 : h; return ck_ymd(new Date(Date.now() - c * 3600000)); }
function ck_frDate(ymd){ const p = String(ymd || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : ymd; }
function ck_deepMerge(a, b){
  const o = Object.assign({}, a || {});
  Object.keys(b || {}).forEach(k=>{ const v = b[k]; o[k] = (v && typeof v === 'object' && !Array.isArray(v)) ? ck_deepMerge(o[k] && typeof o[k] === 'object' ? o[k] : {}, v) : v; });
  return o;
}
const ck_addDays = (ymd, n)=>{ const p = String(ymd).split('-').map(Number), d = new Date(p[0], p[1] - 1, p[2] + n); return ck_ymd(d); };
function ck_ingList(){
  const l = (ck_ingsRaw || []).filter(i=>i && i.track && !i.off);
  if(l.length || ck_ingsReady && ck_isAdmin()) return l;
  return Object.keys(ck_cfg.meta || {}).map(id=>({ id, n:ck_cfg.meta[id].n, u:ck_cfg.meta[id].u, track:true }));   // repli : nom gardé dans les réglages
}
function ck_ingById(id){ return ck_ingList().find(i=>i.id === id) || (ck_ingsRaw || []).find(i=>i && i.id === id) || (ck_cfg.meta && ck_cfg.meta[id] ? { id, n:ck_cfg.meta[id].n, u:ck_cfg.meta[id].u } : null); }
function ck_kind(id){
  const n = ck_nrm((ck_ingById(id) || {}).n);
  if(/escalope/.test(n)) return 'escalope';
  if(/saumon/.test(n)) return 'saumon';
  if(/avocat/.test(n)) return 'avocat';
  if(/gamba/.test(n)) return 'gamba';
  if(/crevette/.test(n)) return 'crevette';
  if(/poulet/.test(n) && /hach/.test(n)) return 'poulet';
  if(/viande/.test(n) && /hach/.test(n)) return 'viande';
  if(/b(oe|œ)uf/.test(n)) return 'boeuf';
  return 'simple';
}
function ck_empName(code){ const c = (ck_cfg.cooks || {})[code]; return (c && c.n) || (ck_emp[code] && ck_emp[code].name) || (typeof PT_DEFAULT_NAMES !== 'undefined' && PT_DEFAULT_NAMES[code]) || ('Code ' + code); }
const ck_nowIso = ()=>new Date().toISOString();
function ck_obSave(){ try{ localStorage.setItem(CK_OBK, JSON.stringify(ck_ob)); ck_obFull = false; }catch(e){ ck_obFull = true; } }
let ck_obFail = false;
async function ck_flush(){
  if(ck_obBusy || !Object.keys(ck_ob).length) return; ck_obBusy = true; let failed = false;
  try{
    for(const id of Object.keys(ck_ob)){
      const e = ck_ob[id]; if(!e) continue;
      try{ await Promise.race([CK_COL.doc(id).set(e.data, { merge:true }), new Promise((_, rj)=>setTimeout(()=>rj(new Error('timeout')), 8000))]); }catch(err){ failed = true; break; }
      if(ck_ob[id] && ck_ob[id].seq === e.seq){ delete ck_ob[id]; ck_obSave(); }
    }
  }finally{ ck_obBusy = false; ck_obFail = failed && Object.keys(ck_ob).length > 0; ck_refresh(); if(!failed && Object.keys(ck_ob).length) setTimeout(ck_flush, 50); }   // une saisie arrivée pendant l'envoi part tout de suite
}
function ck_write(id, data){ if(/^ss_/.test(id) && session && typeof ss_canWrite === 'function' && (!ss_canWrite() || (id === 'ss_cfg' && !ss_isAdm()))) return; const e = ck_ob[id]; ck_ob[id] = { data:e ? ck_deepMerge(e.data, data) : data, seq:(e ? e.seq : 0) + 1 }; ck_obSave(); ck_flush(); }
const stk_unitF = (u)=>({ kg:1000, g:1, l:1000, cl:10, ml:1 })[String(u || '').toLowerCase()] || null;
const ck_okDate = (v)=>/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && Number(String(v).slice(0, 4)) >= 2020 && Number(String(v).slice(0, 4)) <= 2100;   // ignore une année en cours de frappe (0002, 0020…)
function stk_rpList(it){ const x = it && it.rp; if(Array.isArray(x)) return x.filter(l=>l && l.n); return String(x || '').split(';').map(n=>n.trim()).filter(Boolean).map(n=>({ n, q:1 })); }
const fi_key = (n)=>rp_normName(n);
const fi_isDrink = (k)=>ss_cans().some(i=>stk_rpList(i).some(l=>rp_normName(l.n) === k));   // les boissons sont déjà suivies dans « Canettes et eau »
function stk_tkMs(D, tk){ const h = String(tk && tk.h || '').slice(0, 5).padStart(5, '0'), m = /^(\d\d):(\d\d)$/.exec(h); if(!m) return NaN; const c = Number((ck_cfg.settings || {}).cutoff), cut = isNaN(c) ? 5 : c; return new Date((Number(m[1]) < cut ? ck_addDays(D, 1) : D) + 'T' + h + ':00').getTime(); }
function stk_boissons(){ const b = (ck_btnsRaw || []).find(x=>x && /boisson/i.test(x.n || '')); return b && Array.isArray(b.items) ? b.items.filter(x=>x && x.n && !x.off).map(x=>x.n) : []; }
/* stock : une vente compte à l'heure d'envoi en cuisine (ligne.e), pas à l'heure de l'encaissement (ticket.h).
   Chaque ticket est découpé par heure d'envoi ; une ligne attachée (choix, note) suit son plat ; sans heure d'envoi : la 1re du ticket, sinon l'encaissement. */
function stk_parEnvoi(rp){
  if(!rp || !Array.isArray(rp.tickets)) return rp;
  const ok = (e)=>/^\d{1,2}:\d{2}/.test(String(e || ''));
  const tickets = [];
  rp.tickets.forEach(tk=>{
    const L = Array.isArray(tk.l) ? tk.l : [], first = L.map(l=>l.e).filter(ok).map(e=>String(e).padStart(5, '0')).sort()[0] || tk.h, par = {}, by = {};
    if(!L.length){ tickets.push(tk); return; }
    L.forEach(l=>{ if(!l.p || String(l.p) === String(l.i)) par[String(l.i)] = l; });
    L.forEach(l=>{ const m = l.p && String(l.p) !== String(l.i) ? par[String(l.p)] : null, src = m || l, h = ok(src.e) ? src.e : first; (by[h] = by[h] || []).push(l); });
    Object.keys(by).forEach(h=>tickets.push(Object.assign({}, tk, { h, l:by[h] })));
  });
  return Object.assign({}, rp, { tickets });
}
/* ---------- moteur commun de SOP Stock cuisine : réglages, employés, ingrédients, comptes ---------- */
let ck_pulls = [], ss_coreOn = false;
function ck_refresh(){ try{ SS.dirty = true; }catch(e){} }
const ss_cut = ()=>{ let c; try{ c = ss_cfgNow().cutoff; }catch(e){ c = undefined; } return c === undefined || c === null || c === '' ? Number((ck_cfg.settings || {}).cutoff) : Number(c); };
function ss_core(){
  if(ss_coreOn) return; ss_coreOn = true;
  const src = (ref, a, e)=>{ if(ck_isAdmin()) ref.onSnapshot(a, e); else { const pull = ()=>ref.get().then(a, e); ck_pulls.push(pull); pull(); } };
  src(CK_COL.doc('ckcfg'), (doc)=>{ ck_cfg = doc.exists ? (doc.data() || {}) : {}; ['settings', 'ings', 'cooks', 'meta'].forEach(k=>{ if(!ck_cfg[k] || typeof ck_cfg[k] !== 'object') ck_cfg[k] = {}; }); ck_cfgReady = true; ck_refresh(); try{ ss_imp(); }catch(e){} }, (e)=>{ console.warn(e); ck_cfgReady = true; ck_refresh(); });
  src(dp_cfgRef, (doc)=>{ ck_btnsRaw = (doc.exists && Array.isArray((doc.data() || {}).boutons)) ? doc.data().boutons : []; ck_ingsRaw = (doc.exists && Array.isArray((doc.data() || {}).ingredients)) ? doc.data().ingredients : []; ck_ingsReady = true; ck_refresh(); }, (e)=>{ console.warn(e); ck_ingsReady = true; ck_refresh(); });
  src(pt_configRef, (doc)=>{ ck_emp = doc.exists ? ((doc.data() || {}).emp || {}) : {}; ck_empReady = true; ck_refresh(); }, (e)=>{ console.warn(e); ck_empReady = true; });
  SOP_COL.doc('niveaux').onSnapshot(s=>{ SS.niv = s.exists ? (s.data() || {}) : {}; SS.nivOk = true; ck_refresh(); try{ ss_mig(); }catch(e){} }, e=>{ console.warn(e); SS.nivOk = true; });
  window.addEventListener('online', ()=>ck_flush());
  document.addEventListener('visibilitychange', ()=>{ if(!document.hidden){ ck_flush(); if(!ck_isAdmin()) ck_pulls.forEach(f=>{ try{ f(); }catch(e){} }); } });
  setInterval(()=>{ if(Object.keys(ck_ob).length) ck_flush(); }, 5000); setTimeout(ck_flush, 1500);
  setInterval(()=>{ if(!document.hidden && !ck_isAdmin()) ck_pulls.forEach(f=>{ try{ f(); }catch(e){} }); }, 600000);
}
/* reprise unique des anciens réglages (codes, noms, boissons, heure de service) vers ss_cfg : SOP Stock ne dépend plus de la Cuisine */
function ss_imp(force){
  if(!ss_isAdm() || !SS.cfgOk || !ck_cfgReady) return; const c = ss_cfgNow(); if(c.imp && !force) return;
  const o = { imp:ck_nowIso() }, acc = {}, cooks = ck_cfg.cooks || {};
  Object.keys(cooks).forEach(code=>{ const k = cooks[code] || {}, a = (c.acc || {})[code] || {}, p = {}; if(k.n && !a.n) p.n = String(k.n); if(Object.keys(p).length) acc[code] = p; });
  if(Object.keys(acc).length) o.acc = acc;
  if(c.cans === undefined){ const cans = {}; (((ck_cfg.stk || {}).items) || []).filter(i=>i && i.k === 'can').forEach(i=>{ cans[i.id] = { n:i.n || '', dep:i.dep || '', rp:stk_rpList(i), seuil:Number(i.seuil) || 0 }; }); o.cans = cans; }
  if(c.cutoff === undefined && ck_cfg.settings && ck_cfg.settings.cutoff !== undefined && ck_cfg.settings.cutoff !== '') o.cutoff = Number(ck_cfg.settings.cutoff);
  ck_write('ss_cfg', o);
}
function ss_cans(){ const c = ss_cfgNow().cans; if(c === undefined || c === null) return (((ck_cfg.stk || {}).items) || []).filter(i=>i && i.k === 'can'); return Object.keys(c).filter(k=>c[k] && !c[k].del).map(k=>Object.assign({ id:k, k:'can' }, c[k])); }
function ss_rpNames(){
  const set = {}; try{ (typeof rp_products === 'function' ? rp_products().list : []).forEach(p=>{ set[p.name] = 1; }); }catch(e){}
  ((SS.rp || {}).tickets || []).forEach(tk=>(tk.l || []).forEach(l=>{ if(l.n) set[String(l.n).replace(/\s+/g, ' ').trim()] = 1; }));
  return Object.keys(set).sort((a, b)=>a.localeCompare(b, 'fr'));
}
const ss_empName = (code)=>{ const a = (ss_cfgNow().acc || {})[String(code)]; return (a && a.n) || ck_empName(code); };
/* Sécurité (14/12/2026) : chaque cuisinier entre avec son propre compte ; plus de code PIN (retiré à la demande du gérant).
   Les niveaux d'accès (Aucun, Voir, Saisir, Admin) sont dans sop_acces/niveaux, que seul l'administrateur peut modifier. */
const SOP_COL = db.collection('sop_acces');
const ss_cook = (code)=>code === null || code === undefined || code === '' ? null : { code:String(code), name:ss_empName(code) };
/* reprise (administrateur) : niveaux sortis de ss_cfg ; anciens codes PIN effacés partout (ss_cfg, ckcfg, sop_acces/pins) */
let ss_migBusy = false, ss_pinsGone = false;
async function ss_mig(){
  if(ss_migBusy || !(session && session.isAdmin) || !SS.cfgOk || !SS.nivOk || !ck_cfgReady) return;
  const FV = firebase.firestore.FieldValue, FP = firebase.firestore.FieldPath, acc = (SS.cfg || {}).acc || {}, cooks = ck_cfg.cooks || {};
  const lvNew = {}, delCfg = [], delCk = [];
  if(!(SS.niv && SS.niv.lv)) Object.keys(acc).forEach(c=>{ lvNew[c] = (acc[c] && acc[c].lv) || 'none'; });
  Object.keys(acc).forEach(c=>{ if(acc[c] && acc[c].pin !== undefined) delCfg.push(c); });
  Object.keys(cooks).forEach(c=>{ if(cooks[c] && cooks[c].pin !== undefined) delCk.push(c); });
  if(!Object.keys(lvNew).length && !delCfg.length && !delCk.length && ss_pinsGone) return;
  ss_migBusy = true;
  try{
    if(Object.keys(lvNew).length) await SOP_COL.doc('niveaux').set({ lv:lvNew, migreLe:ck_nowIso() }, { merge:true });
    const upd = (ref, codes, k)=>{ if(!codes.length) return null; const a = []; codes.forEach(c=>{ a.push(new FP(k, c, 'pin'), FV.delete()); }); return ref.update(a[0], a[1], ...a.slice(2)); };
    await upd(CK_COL.doc('ss_cfg'), delCfg, 'acc'); await upd(CK_COL.doc('ckcfg'), delCk, 'cooks');
    if(!ss_pinsGone){ await SOP_COL.doc('pins').delete(); ss_pinsGone = true; }
  }catch(e){ console.warn('ss_mig', e); }
  finally{ ss_migBusy = false; }
}
const ss_cooks = ()=>Object.keys(ss_cfgNow().acc || {}).filter(c=>ss_roles(c).length || ss_stOk(c)).map(c=>ss_cook(c)).sort((a, b)=>a.name.localeCompare(b.name, 'fr'));
const rst_dl = (iso)=>{ const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('fr-FR', { weekday:'short', day:'2-digit', month:'2-digit' }) + ' · ' + ck_hm(iso); };
function ss_setCut(v){ const n = Number(String(v).replace(',', '.')); if(isNaN(n) || n < 0 || n > 10) return ss_render(); ck_write('ss_cfg', { cutoff:Math.round(n) }); SS.dirty = true; ss_render(); }

/* ==================== SOP STOCK CUISINE (poulet) ====================
   Documents Firestore (collection mise_en_place) :
     ss_cfg    : { aide:{<codeCuisinier>:true}, plats:{<nom normalisé>:{nem,gyo}} }
     ss_<date> : { ssdate, cl, clb, ev:{<id>:{t,p,by,at,ok,no,lat,f:{},fa:{},h:{}}}, fin:{Wok:{f,fa,h},Sushi:{f,fa,h}} }
   t : cut (découpe) · loss (perte de découpe) · rec (réception) · fn (lot de farce nem) · fg (lot de farce gyoza) · cr (cuisson crispy)
   Toutes les quantités sont en grammes ; les pièces en pcs. */
const SS_LK = 'ss_who_v1', SS_HOUR = 3600000;
const SS = { svc:null, svcQ:null, svcAsk:false, who:null, view:'', ing:'poulet', cvOn:{}, cvV:{}, ra:'c', res:{}, rf:'', wt:'rec', st:'rec', ft:'nem', at:'jour', pin:'', pinFor:'', pinErr:'', date:'', adate:'', un:[], docs:{}, cfg:{}, rp:null, buy:[], hist:null, histAt:0, histBusy:false,
  fk:'', fl:'all', openCut:null, open0:null, prevBuys:[], bv:{}, openFor:'', draft:{}, rd:{}, gap:null, err:'', started:false, dirty:true, q:'', sig:'' };
const ss_root = ()=>document.getElementById('ss-root');
function ss_myCode(){ const e = session && session.empCode; return e === null || e === undefined || e === '' ? '' : String(e); }
function ss_accOf(code){ if(code === '' || code === null || code === undefined) return null; const a = (ss_cfgNow().acc || {})[String(code)] || null, n = SS.niv && SS.niv.lv; if(!n) return a; const lv = n[String(code)]; if(!a && !lv) return null; return Object.assign({}, a || {}, { lv:lv || 'none' }); }
function ss_myLv(){ if(!session) return 'none'; if(session.isAdmin) return 'admin'; const a = ss_accOf(ss_myCode()); return a && a.lv ? a.lv : 'none'; }
const ss_isAdm = ()=>!!(session && (session.isAdmin || ss_myLv() === 'admin'));
const ss_canWrite = ()=>{ const l = ss_myLv(); return l === 'write' || l === 'admin'; };
const ss_ingMode = (k)=>{ if(k === 'poulet' || k === 'inv') return 'on'; const g = (ss_cfgNow().ings || {})[k]; return g === 'adm' ? 'adm' : g ? 'on' : 'off'; };   // off : personne · adm : admin seulement · on : cuisiniers selon leur choix
const ss_ingEff = (code, k)=>{ const a = ss_accOf(code); return a && a.ing && typeof a.ing === 'object' ? a.ing[k] === true : true; };   // sans choix enregistré pour ce cuisinier : il suit les réglages généraux
const ss_ingOn = (k)=>{ if(k === 'poulet' || k === 'inv') return true; const m = ss_ingMode(k); if(m === 'off') return false; if(ss_isAdm()) return true; return m === 'on' && ss_ingEff(ss_myCode() || SS.who, k); };
const ss_n = (x)=>Number(x) || 0;
const ss_rd = (x)=>Math.round(x * 10) / 10;
const ss_fmt = (x)=>x === null || x === undefined || isNaN(x) ? '—' : String(ss_rd(x)).replace('.', ',');
const ss_fg = (x, u)=>x === null || x === undefined || isNaN(x) ? '—' : ss_rd(x).toLocaleString('fr-FR', { maximumFractionDigits:1 }).replace(/ | /g, ' ') + '\u00a0' + (u || 'g');
const ss_day = ()=>SS.adate && ss_isAdm() ? SS.adate : ck_service0();
const ss_hm = (iso)=>iso ? ck_hm(iso) : '';
const ss_name = (code)=>code === 'admin' ? 'Admin' : ss_empName(code);
function ss_doc(D){ const id = 'ss_' + D, o = ck_ob[id]; return o ? ck_deepMerge(JSON.parse(JSON.stringify(SS.docs[id] || {})), o.data) : (SS.docs[id] || {}); }
function ss_cfgNow(){ const o = ck_ob['ss_cfg']; return o ? ck_deepMerge(JSON.parse(JSON.stringify(SS.cfg || {})), o.data) : (SS.cfg || {}); }
function ss_evs(doc){ return Object.keys((doc || {}).ev || {}).map(id=>Object.assign({ id }, doc.ev[id])).filter(e=>e && !e.del).sort((a, b)=>String(a.at || '').localeCompare(String(b.at || ''))); }
const ss_fin = (doc, P, k)=>{ const v = ((((doc || {}).fin || {})[P] || {}).f || {})[k]; return v === undefined || v === null ? null : Number(v); };
const ss_escName = ()=>{ const t = ck_ingList().find(x=>ck_kind(x.id) === 'escalope'); return t ? t.n : ''; };
const SS_BV_FROM = '2026-12-04';   // les achats de poulet à partir de cette date doivent être validés par l'aide cuisinier
const ss_bvNow = ()=>{ const o = ck_ob['ss_bv']; return o ? ck_deepMerge(JSON.parse(JSON.stringify(SS.bv || {})), o.data) : (SS.bv || {}); };
const ss_buyList = (list)=>{ const nm = String(ss_escName()).trim().toLowerCase(), out = []; if(!nm) return out; (list || []).forEach(m=>{ if(m.type !== 'Achat' || String(m.articleNom || '').trim().toLowerCase() !== nm) return; const f = stk_unitF(m.unite); out.push({ id:m._id, d:m.date || '', q:Math.round(ss_n(m.quantite) * (f || 1)) }); }); return out; };
const ss_bvSt = (b, v)=>{ const x = ((v || ss_bvNow()).v || {})[b.id]; return b.d && b.d < SS_BV_FROM ? 'ok' : x && x.ok === true ? 'ok' : x && x.ok === false ? 'no' : 'wait'; };
const ss_buyG = (list)=>{ const v = ss_bvNow(); let t = 0; ss_buyList(list).forEach(b=>{ const st = ss_bvSt(b, v); if(st === 'no') return; const x = (v.v || {})[b.id]; t += st === 'ok' && x && x.ok === true && x.q !== undefined && x.q !== null ? ss_n(x.q) : st === 'wait' && x && x.qv !== undefined && x.qv !== null ? ss_n(x.qv) : b.q; }); return Math.round(t); };
const ss_openCut = ()=>{ const o = SS.open0; if(!o) return null; let extra = 0; Object.keys(o.by).forEach(d=>{ extra += ss_buyG(o.by[d]) - (d === o.L ? o.clb : 0); }); return Math.max(0, Math.round(o.cl + extra)); };
const ss_locked = (fa)=>!!fa && !ss_isAdm() && Date.now() - Date.parse(fa) > SS_HOUR;

/* ---------- données en direct ---------- */
function ss_unsub(){ SS.un.forEach(u=>{ try{ u(); }catch(e){} }); SS.un = []; }
function ss_sync(){
  const D = ss_day(); if(SS.date === D && SS.un.length) return;
  ss_unsub(); SS.date = D; SS.mgFor = null; SS.rp = null; SS.buy = []; SS.gap = null; SS.err = ''; SS.cvOn = {}; SS.cvV = {}; SS.rf = '';
  const P = ck_addDays(D, -1), ref = (d)=>CK_COL.doc('ss_' + d).onSnapshot(s=>{ SS.docs['ss_' + d] = s.exists ? (s.data() || {}) : {}; ss_refresh(); }, e=>console.warn(e));
  SS.un.push(ref(P), ref(D));
  SS.un.push(CK_COL.doc('ss_res').onSnapshot(s=>{ SS.res = s.exists ? (s.data() || {}) : {}; ss_refresh(); }, e=>console.warn(e)));
  SS.un.push(CK_COL.doc('ss_iv').onSnapshot(s=>{ SS.iv = s.exists ? (s.data() || {}) : {}; ss_refresh(); }, e=>console.warn(e)));
  SS.un.push(CK_COL.doc('ss_mag').onSnapshot(s=>{ SS.mag = s.exists ? (s.data() || {}) : {}; ss_refresh(); }, e=>console.warn(e)));
  SS.un.push(CK_COL.doc('ss_mgb').onSnapshot(s=>{ SS.mgb = s.exists ? (s.data() || {}) : {}; ss_refresh(); }, e=>console.warn(e)));
  SS.un.push(CK_COL.doc('ss_bv').onSnapshot(s=>{ SS.bv = s.exists ? (s.data() || {}) : {}; ss_refresh(); }, e=>console.warn(e)));
  SS.un.push(CK_COL.doc('ss_cfg').onSnapshot(s=>{ SS.cfg = s.exists ? (s.data() || {}) : {}; SS.cfgOk = true; ss_refresh(); try{ ss_imp(); ss_mig(); }catch(e){} }, e=>console.warn(e)));
  SS.un.push(db.collection('restopro_jours').doc(D).onSnapshot(s=>{ SS.rp = s.exists ? stk_parEnvoi(s.data() || {}) : null; ss_refresh(); }, e=>console.warn(e)));
  SS.un.push(db.collection('depenses_mouvements').where('date', '==', D).onSnapshot(s=>{ SS.buy = s.docs.map(d=>Object.assign({ _id:d.id }, d.data() || {})); ss_refresh(); }, e=>console.warn(e)));
  ss_loadOpen(D);
}
async function ss_loadOpen(D){
  if(SS.openFor === D) return; SS.openFor = D; SS.open0 = null; SS.prevBuys = [];
  try{
    let L = null, cl = 0, clb = 0;
    for(let i = 1; i <= 10; i++){ const d = ck_addDays(D, -i), s = await CK_COL.doc('ss_' + d).get(), dd = s.exists ? (s.data() || {}) : {}; if(dd.cl !== undefined && dd.cl !== null){ L = d; cl = ss_n(dd.cl); clb = ss_n(dd.clb); break; } }
    const st = L || ck_addDays(D, -10), sn = await db.collection('depenses_mouvements').where('date', '>=', st).where('date', '<', D).get(), by = {}, all = []; sn.forEach(x=>{ const m = Object.assign({ _id:x.id }, x.data() || {}); (by[m.date] = by[m.date] || []).push(m); all.push(m); });
    if(SS.openFor === D){ SS.open0 = { cl, L, clb, by }; SS.prevBuys = all; ss_refresh(); }
  }catch(e){ console.warn('ss open', e); if(SS.openFor === D){ SS.open0 = { cl:0, L:null, clb:0, by:{} }; ss_refresh(); } }
}
function ss_typing(){ try{ if(SS.mgp) return true; const a = document.activeElement, r = ss_root(); return !!(a && r && r.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)); }catch(e){ return false; } }
function ss_refresh(){ SS.dirty = true; if(activeModule !== 'sopstock') return; if(ss_typing()) return; ss_render(); }
function ss_show(){
  try{ ss_core(); }catch(e){}
  if(!SS.started){ SS.started = true; setInterval(()=>{ if(activeModule === 'sopstock' && SS.dirty && !ss_typing()) ss_render(); }, 800); }
  if(!ss_isAdm() && !SS.who){ const w = ss_myCode(); if(w) SS.who = w; }
  SS.view = ''; SS.dirty = true; ss_render();
}

/* ---------- rôles ---------- */
function ss_roles(code){ const a = ss_accOf(code); return a && a.lv && a.lv !== 'none' ? ['aide', 'wok', 'sushi', 'mag'].filter(x=>a.r && a.r[x]) : []; }
const ss_roleLab = { aide:'Découpe poulet', wok:'Chaud', sushi:'Sushi', mag:'Magasinier' };
function ss_login(code){ SS.err = ''; SS.who = String(code); SS.pin = ''; SS.pinErr = ''; try{ if(!ck_isWide() && !ss_isAdm()) localStorage.setItem(SS_LK, SS.who); }catch(e){} const r = ss_roles(code); SS.view = r.length === 1 ? r[0] : !r.length && ss_stOk(code) ? 'stock' : 'home'; ss_render(); }
function ss_logout(){ SS.err = ''; SS.gap = null; if(ss_isAdm()){ SS.who = null; SS.view = 'adm'; } else { SS.who = null; SS.view = ''; try{ showModule('home'); }catch(e){} return; } ss_render(); }

/* ---------- saisie automatique : on quitte la case → c’est enregistré ---------- */
function ss_ifld(key, val, unit, fa, o){
  o = o || {}; const has = val !== null && val !== undefined && val !== '', lk = ss_locked(fa);
  return `<div class="ss-fld ${has ? 'done' : ''} ${lk ? 'lk' : ''}"><input type="text" inputmode="decimal" autocomplete="off" data-k="${esc(key)}" value="${has ? esc(ss_fmt(val)) : ''}" placeholder="0" ${lk ? 'readonly' : ''} onfocus="this.select()" onblur="ss_blur(this)"><span class="u">${esc(unit)}</span></div>`;
}
function ss_flush(){ const a = document.activeElement; if(a && a.tagName === 'INPUT' && a.hasAttribute('data-k')) a.blur(); }
document.addEventListener('pointerdown', function(ev){ const a = document.activeElement; if(!a || a.tagName !== 'INPUT' || !a.hasAttribute('data-k')) return; const t = ev.target; if(t === a || (t && t.closest && t.closest('input,textarea,select,button,a,label'))) return; a.blur(); }, true);
function ss_blur(el){
  const k = String(el.getAttribute('data-k') || '').split('|'); if(el.readOnly) return;
  const raw = String(el.value || '').trim(), v = raw === '' ? null : ck_num(raw); if(raw !== '' && (v === null || v < 0)){ el.value = ''; return; }
  if(el.getAttribute('data-def') !== null && raw === el.getAttribute('data-def')) return;   // valeur proposée non modifiée : rien à enregistrer
  const D = SS.date, doc = ss_doc(D), now = ck_nowIso(), who = SS.who || '', byN = !who && ss_isAdm() ? 'Admin' : ss_name(who);
  if(k[0] === 'ev'){
    const id = k[1], f = k[2], e = (doc.ev || {})[id] || {}, old = e.f && e.f[f] !== undefined ? e.f[f] : null;
    if(old === v || (old === null && v === null)) return;
    if(e.fa && e.fa[f] && ss_locked(e.fa[f])){ el.value = old === null ? '' : ss_fmt(old); return; }
    const d = SS.draft[id] || {}, ev = { f:{ [f]:v } };
    if(!e.t){ ev.t = d.t || 'x'; ev.p = d.p || ''; ev.by = String(who); ev.byN = byN; ev.at = now; if(ss_svcCur()) ev.svc = ss_svcCur(); }
    if(!(e.fa && e.fa[f])) ev.fa = { [f]:now };
    if(old !== null) ev.h = { [Date.now()]:{ k:f, o:old, n:v === null ? '' : v, w:byN, a:now } };
    ck_write('ss_' + D, { ssdate:D, ev:{ [id]:ev } });
    ss_lotHook(id, f, v); if(f === 'f' || f === 'o' || f === 'u') ss_fmLive(id);
    { const e2 = (ss_doc(D).ev || {})[id]; if(e2 && e2.t === 'gn' && e2.v2 && e2.no && (f === 'o' || f === 'r')){ const g = e2.f || {}; ck_write('ss_' + D, { ssdate:D, ev:{ [id]:{ f:{ m:Math.max(0, ck_r(ss_n(e2.cf) + ss_n(g.o) - ss_n(g.r))) } } } }); } }
  } else if(k[0] === 'fin'){
    const P = k[1], S = k[3] || ss_svcCur(); if(S !== 'm' && S !== 's') return;
    if(!ss_finPut(P, S, k[2], v, el)) return;
  } else if(k[0] === 'finm'){
    const P = k[1], f = k[2], A = (doc.finA || {})[P] || {}, ids = ss_finAids(A); let id = ids.length ? ids[ids.length - 1] : '';
    const ar = id ? A[id] : {}, old = ar.f && ar.f[f] !== undefined ? ar.f[f] : null; if(old === v) return;
    const o = { f:{ [f]:v } }; if(!id){ id = 'a' + Date.now().toString(36); o.at = now; o.by = 'admin'; o.byN = 'Admin'; }
    if(!(ar.fa && ar.fa[f])) o.fa = { [f]:now }; if(old !== null) o.fe = { [f]:{ n:'Admin', a:now } };
    ck_write('ss_' + D, { ssdate:D, finA:{ [P]:{ [id]:o } } });
  }
  else if(k[0] === 'bv'){ ck_write('ss_bv', { v:{ [k[1]]:{ qv:v } } }); }
  else if(k[0] === 'mgb'){ ck_write('ss_mgb', { v:{ [k[1]]:{ qv:v } } }); }
  else if(k[0] === 'mg'){ const t = ss_mgToday(k[1]) || {}, old = t.q === undefined ? null : t.q; if(old === v) return; ss_mgSave(k[1], { q:v }); }
  else if(k[0] === 'iv'){ const t = ss_ivToday(k[1]) || {}, old = t.q === undefined ? null : t.q; if(old === v) return; ss_ivSave(k[1], { q:v }); }
  else if(k[0] === 'rs'){
    const id = k[1], e = (ss_resNow().ev || {})[id]; if(!e || e.ok) return; const old = e.qv !== undefined && e.qv !== null ? e.qv : null; if(old === v) return;
    ck_write('ss_res', { ev:{ [id]:{ qv:v } } });
  }
  el.parentNode.classList.toggle('done', v !== null);
  SS.dirty = true; setTimeout(()=>{ if(!ss_typing()) ss_render(); }, 450);
}
function ss_lotHook(id, f, v){   // numéro de lot : créé tout seul dès que les cases obligatoires sont remplies
  const D = SS.date, doc = ss_doc(D), e = (doc.ev || {})[id]; if(!e || e.no || e.del) return;
  if(e.t === 'd1' || e.t === 'nt' || e.t === 'sp' || e.t === 'av'){
    if(e.t === 'd1') ss_salSync(id);
    if(e.ok) return; const w = e.f || {}, okS = e.t === 'd1' ? ss_n(w.f) > 0 && w.p !== undefined && w.p !== null : e.t === 'nt' ? ss_n(w.f) > 0 && ss_n(w.o) > 0 : e.t === 'av' ? ss_n(w.w) > 0 : ss_n(w.q) > 0;
    if(okS) ck_write('ss_' + D, { ssdate:D, ev:{ [id]:{ ok:true, lat:ck_nowIso() } } }); return;
  }
  if(e.t === 'dc' || e.t === 'cp' || e.t === 'gd'){ if(e.ok) return; const w = e.f || {}; if(e.t === 'dc' || e.t === 'gd' ? ss_n(w.b) > 0 && ss_n(w.d) > 0 : ss_n(w.q) > 0) ck_write('ss_' + D, { ssdate:D, ev:{ [id]:{ ok:true, lat:ck_nowIso() } } }); return; }
  const fv = e.f || {}, mDef = e.t === 'fn' ? (ss_n(fv.m) > 0 ? ss_n(fv.m) : ss_fnAvail(id)) : 0, ok = e.t === 'fn' ? ss_n(fv.n) > 0 && mDef > 0 : e.t === 'fg' ? ss_n(fv.u) > 0 && ss_n(fv.f) > 0 : e.t === 'cr' ? ss_n(fv.c) > 0 : e.t === 'cc' ? ss_n(fv.m) > 0 && ss_n(fv.o) > 0 : e.t === 'gn' ? ss_n(fv.n) > 0 && ss_n(fv.o) > 0 && fv.r !== undefined && fv.r !== null && (ss_n(fv.u) > 0 || ss_gaDecAvail() > 0) : e.t === 'vg' ? ss_n(fv.u) > 0 && ss_n(fv.f) > 0 : false; if(!ok) return;
  const pf = e.t === 'fn' ? 'N' : e.t === 'fg' ? 'G' : e.t === 'cc' ? 'CR' : e.t === 'gn' ? 'NG' : e.t === 'vg' ? 'GB' : 'C', mmdd = D.slice(5, 7) + D.slice(8, 10);
  let mx = 0; Object.keys(doc.ev || {}).forEach(k=>{ const o = doc.ev[k]; if(o && o.t === e.t && o.no){ const m = /-(\d+)$/.exec(o.no); if(m) mx = Math.max(mx, Number(m[1])); } });
  const up = { no:pf + '-' + mmdd + '-' + String(mx + 1).padStart(2, '0'), lat:ck_nowIso() }; if(e.t === 'fn' && !(ss_n(fv.m) > 0)){ up.f = { m:mDef }; up.mp = true; } if(e.t === 'gn'){ const cf = ss_gaRep(id); up.cf = cf; up.v2 = true; up.f = { m:Math.max(0, ck_r(cf + ss_n(fv.o) - ss_n(fv.r))) }; if(!(ss_n(fv.u) > 0)){ up.f.u = ss_gaDecAvail(); up.up = true; } if(doc.gfv === undefined) up.gfvSet = true; }
  const gs = up.gfvSet; delete up.gfvSet; ck_write('ss_' + D, Object.assign({ ssdate:D, ev:{ [id]:up } }, gs ? { gfv:ss_gaFv(D) } : {}));
}
const ss_fmSub = (av)=>av > 0 ? '· proposée : farce disponible (' + ss_fmt(av) + ' g), corrige selon ton utilisation' : '· aucune farce disponible, saisis la quantité';
function ss_fmLive(id){   // « Farce mise dans les nems » : se met à jour dès que la farce obtenue est saisie, tant que le cuisinier ne l'a pas modifiée
  const e = (ss_doc(SS.date).ev || {})[id]; if(!e || (e.t !== 'fn' && e.t !== 'gn') || ss_n((e.f || {}).m) > 0) return;
  const el = document.querySelector('#ss-root input[data-k="ev|' + id + '|m"]'); if(!el || !el.classList.contains('pre')) return;
  const av = e.t === 'fn' ? ss_fnAvail(id) : ss_gaFarceAvail(id); el.value = ss_fmt(av); el.setAttribute('data-def', ss_fmt(av));
  const sb = document.getElementById('fs_' + id); if(sb) sb.textContent = ss_fmSub(av);
}
function ss_fnAvail(excl){   // farce de nem disponible : reste de la veille + farce obtenue − farce déjà mise dans les lots précédents
  const doc = ss_doc(SS.date), prev = ss_doc(ck_addDays(SS.date, -1)); let t = ss_fin(prev, 'Wok', 'r_fn') || 0;
  ss_evs(doc).filter(e=>e.t === 'fn').forEach(e=>{ t += ss_n((e.f || {}).f); if(e.id !== excl && e.no) t -= ss_n((e.f || {}).m); });
  return Math.max(0, Math.round(t));
}
function ss_cancel(id){ if(!confirm('Annuler cet enregistrement ? Le numéro ne sera pas réutilisé.')) return; const e0 = (ss_doc(SS.date).ev || {})[id]; if(e0 && e0.t === 'd1') ck_write('ss_res', { ev:{ ['a_' + id]:{ del:true } } }); ck_write('ss_' + SS.date, { ssdate:SS.date, ev:{ [id]:{ del:true, delBy:ss_name(SS.who), delAt:ck_nowIso() } } }); SS.draft = {}; ss_render(); }
function ss_newDraft(type, p){ const id = type + '_' + Date.now().toString(36); SS.draft[type] = { id, t:type, p:p || '' }; SS.draft[id] = SS.draft[type]; return id; }
function ss_curDraft(type, p){ const d = SS.draft[type]; if(d){ const e = ((ss_doc(SS.date).ev || {})[d.id]); if(!(e && (e.no || e.ok || e.del))) return d.id; } return ss_newDraft(type, p); }

/* ---------- le calcul (fonction pure : un jour, ses ventes, la veille) ---------- */
function ss_fifo(lots, sales, open){
  const L = (open > 0 ? [{ id:'Veille', t:-1, q:open, left:open, sold:0, loss:0 }] : []).concat(lots.map(l=>({ id:l.id, t:l.t, q:l.q, left:l.q, sold:0, loss:0, f:l.f, u:l.u }))).sort((a, b)=>a.t - b.t); let short = 0;
  sales.slice().sort((a, b)=>a.t - b.t).forEach(s=>{ let r = s.q;
    [true, false].forEach(strict=>{ L.forEach(l=>{ if(r <= 0 || l.left <= 0) return; if(strict && l.t > s.t) return; const x = Math.min(r, l.left); l.left -= x; l.sold += x; r -= x; }); });
    if(r > 0) short += r; });
  return { L, short };
}
function ss_fifoLoss(L, q){ let r = q; L.forEach(l=>{ if(r <= 0 || l.left <= 0) return; const x = Math.min(r, l.left); l.left -= x; l.loss += x; r -= x; }); return r; }
function ss_calc(D, doc, prev, rp, buy, openCut, res){
  const ev = ss_evs(doc), R = { D };
  const cuts = ev.filter(e=>e.t === 'cut' && e.ok), loss = ev.filter(e=>e.t === 'loss'), recsC = ev.filter(e=>e.t === 'rec' && e.ok && (!e.cut || ev.some(c=>c.id === e.cut))), auto = [];   // une réception dont la découpe a été supprimée ne compte plus
  [['Wok', ['w', 'h']], ['Sushi', ['s']]].forEach(a=>{ cuts.forEach(c=>{ if(!a[1].some(k=>ss_n((c.f || {})[k]) > 0) || recsC.some(r=>r.cut === c.id && r.p === a[0])) return; const f = {}; a[1].forEach(k=>{ f[k] = ss_n((c.f || {})[k]); }); auto.push({ t:'rec', p:a[0], cut:c.id, ok:true, auto:true, at:c.at, f, pr:Object.assign({}, f) }); }); });
  const recs = recsC.concat(auto);
  const sum = (l, k)=>l.reduce((a, e)=>a + ss_n((e.f || {})[k]), 0);
  const cW = sum(cuts, 'w'), cH = sum(cuts, 'h'), cS = sum(cuts, 's'), lossQ = sum(loss, 'q'), bg = ss_buyG(buy);
  R.cut = { buy:bg, open:openCut, w:cW, h:cH, s:cS, tot:cW + cH + cS, loss:lossQ, lossPct:bg > 0 ? lossQ / bg * 100 : null, refus:ss_buyList(buy).filter(b=>ss_bvSt(b) === 'no').reduce((a, b)=>a + b.q, 0), attente:ss_buyList(buy).filter(b=>ss_bvSt(b) === 'wait').reduce((a, b)=>a + b.q, 0), avail:openCut === null || openCut === undefined ? null : Math.round(openCut + bg - (cW + cH + cS) - lossQ), n:cuts.length };
  R.autoRec = { n:auto.length, g:auto.reduce((a, r)=>a + Object.keys(r.f).reduce((b, k)=>b + r.f[k], 0), 0) };
  const recOf = (P)=>recs.filter(r=>r.p === P), pend = (P, k)=>cuts.filter(c=>!recs.some(r=>r.cut === c.id && r.p === P)).reduce((a, c)=>a + ss_n((c.f || {})[k]), 0);
  const tr = (P, k)=>recOf(P).reduce((a, r)=>a + Math.max(0, ss_n((r.pr || {})[k]) - ss_n((r.f || {})[k])), 0), su = (P, k)=>recOf(P).reduce((a, r)=>a + Math.max(0, ss_n((r.f || {})[k]) - ss_n((r.pr || {})[k])), 0);
  const gOf = (P, k)=>recOf(P).reduce((a, r)=>a + ss_n((r.f || {})[k]), 0);
  /* ventes : chaque ligne de ticket est lue avec la fiche du plat (poulet wok, crispy, pièces de nem, pièces de gyoza) ; le plat choisi dans une formule est lu sur la ligne attachée du ticket */
  const nemS = [], gyoS = [], crS = [], ctl = { plats:{}, nofiche:{}, noChoice:0 }; let nemQ = 0, gyoQ = 0, wokG = 0, cvwG = 0, cvsG = 0, svwG = 0, svsG = 0, gawG = 0, ganQ = 0, gybQ = 0; const ganS = [];
  const addT = (k, t, q, tm)=>{ const o = ctl.plats[k] || (ctl.plats[k] = { q:0, wok:0, crispy:0, nem:0, gyo:0, cvw:0, cvs:0, svw:0, svs:0, gaw:0, gan:0, gyb:0 }); o.q += q; ['wok', 'crispy', 'nem', 'gyo', 'cvw', 'cvs', 'svw', 'svs', 'gaw', 'gan', 'gyb'].forEach(x=>{ o[x] += t[x] * q; }); gawG += t.gaw * q; gybQ += t.gyb * q; if(t.gan > 0){ ganS.push({ t:tm, q:t.gan * q }); ganQ += t.gan * q; } cvwG += t.cvw * q; cvsG += t.cvs * q; svwG += t.svw * q; svsG += t.svs * q;
    wokG += t.wok * q; if(t.nem > 0){ nemS.push({ t:tm, q:t.nem * q }); nemQ += t.nem * q; } if(t.gyo > 0){ gyoS.push({ t:tm, q:t.gyo * q }); gyoQ += t.gyo * q; } if(t.crispy > 0) crS.push({ t:tm, q:t.crispy * q }); };
  ((rp && rp.tickets) || []).forEach(tk=>{
    let tm = stk_tkMs(D, tk); if(isNaN(tm)) tm = 1e15; const lines = Array.isArray(tk.l) ? tk.l : [], isNote = (l)=>l.p && String(l.p) !== String(l.i), notes = {};
    lines.filter(isNote).forEach(l=>{ (notes[String(l.p)] = notes[String(l.p)] || []).push(l); });
    lines.filter(l=>!isNote(l)).forEach(l=>{
      const k = fi_key(l.n), q = ss_n(l.q); if(!k || !q) return; const fc = ss_fiches()[k], v = ss_fv(k, D);
      if(!v){ if(!(fc && fc.none) && !fi_isDrink(k)) ctl.nofiche[k] = (ctl.nofiche[k] || 0) + q; return; }
      addT(k, ss_tot(k, D, 0), q, tm);
      if(v.ch && v.ch.length){
        const hits = []; (notes[String(l.i)] || []).forEach(n=>{ const nk = fi_key(n.n), o = v.ch.find(x=>x === nk) || v.ch.find(x=>nk.includes(x) || x.includes(nk)); if(o) hits.push({ k:o, q:ss_n(n.q) || 1 }); });
        if(!hits.length) ctl.noChoice += q; else if(hits.length === 1) addT(hits[0].k, ss_tot(hits[0].k, D, 0), q, tm); else hits.forEach(h=>addT(h.k, ss_tot(h.k, D, 0), h.q, tm));
      }
    });
  });
  wokG = Math.round(wokG); const crG = Math.round(crS.reduce((a, s)=>a + s.q, 0)); R.ctl = ctl;
  const fnL = ev.filter(e=>e.t === 'fn' && e.no), fgL = ev.filter(e=>e.t === 'fg' && e.no), crL = ev.filter(e=>e.t === 'cr' && e.no);
  // farce de nem : poulet utilisé et farce obtenue comptés dès la saisie, même sans nems façonnés (pas encore de n° de lot)
  const fnU = ev.filter(e=>e.t === 'fn' && (e.no || ss_n((e.f || {}).u) > 0 || ss_n((e.f || {}).f) > 0));
  /* Wok : poulet wok */
  const oW = ss_fin(prev, 'Wok', 'r_wok') || 0, rW = gOf('Wok', 'w'), pW = ss_fin(doc, 'Wok', 'p_wok') || 0, dW = ss_fin(doc, 'Wok', 'r_wok');
  const thW = oW + rW - wokG - pW; R.wok = { open:oW, rec:rW, sold:wokG, perte:pW, theo:thW, decl:dW, ecart:dW === null ? null : dW - thW, transfer:tr('Wok', 'w'), surplus:su('Wok', 'w'), transit:pend('Wok', 'w') };
  /* poulet à hacher */
  const uN = fnU.reduce((a, e)=>a + ss_n(e.f.u), 0), uG = fgL.reduce((a, e)=>a + ss_n(e.f.u), 0), oH = ss_fin(prev, 'Wok', 'r_hac') || 0, rH = gOf('Wok', 'h'), pH = ss_fin(doc, 'Wok', 'p_hac') || 0, dH = ss_fin(doc, 'Wok', 'r_hac');
  const thH = oH + rH - uN - uG - pH; R.hac = { open:oH, rec:rH, usedN:uN, usedG:uG, perte:pH, theo:thH, decl:dH, ecart:dH === null ? null : dH - thH, transfer:tr('Wok', 'h'), surplus:su('Wok', 'h'), transit:pend('Wok', 'h') };
  /* lots de nems, du plus ancien au plus récent */
  const oP = ss_fin(prev, 'Wok', 'nem_pcs') || 0, fo = ss_fifo(fnL.map(e=>({ id:e.no, t:Date.parse(e.lat || e.at), q:ss_n(e.f.n), f:ss_n(e.f.m), u:ss_n(e.f.u) })), nemS, oP), pP = ss_fin(doc, 'Wok', 'p_nem') || 0;
  ss_fifoLoss(fo.L, pP);
  const rN = ss_resEvs(res, 'n').filter(e=>e.d === D), misN = rN.filter(e=>e.t === 'in').reduce((a, e)=>a + ss_n(e.q), 0), retN = rN.filter(e=>e.t === 'out').reduce((a, e)=>a + ss_n(e.q), 0);
  { let r = misN; fo.L.forEach(l=>{ if(r <= 0 || l.left <= 0) return; const x = Math.min(r, l.left); l.left -= x; r -= x; }); if(retN > 0) fo.L.push({ id:'Retour de la réserve', t:Infinity, q:retN, left:retN, sold:0, loss:0 }); }
  const thP = fo.L.reduce((a, l)=>a + l.left, 0), dP = ss_fin(doc, 'Wok', 'nem_pcs');
  R.nem = { mis:misN, ret:retN, lots:fo.L, open:oP, made:fnL.reduce((a, e)=>a + ss_n(e.f.n), 0), sold:nemQ, perte:pP, theo:thP, decl:dP, ecart:dP === null ? null : dP - thP, short:fo.short };
  /* gyoza : farce utilisée = farce faite − restante − perte, ÷ gyoza vendus */
  const oG = ss_fin(prev, 'Wok', 'r_fg') || 0, fG = fgL.reduce((a, e)=>a + ss_n(e.f.f), 0), rG = ss_fin(doc, 'Wok', 'r_fg'), pG = ss_fin(doc, 'Wok', 'p_fg') || 0, usedG = rG === null ? null : oG + fG - rG - pG;
  R.gyo = { lots:fgL, open:oG, made:fG, rest:rG, perte:pG, used:usedG, sold:gyoQ, gpp:usedG !== null && gyoQ > 0 && usedG > 0 ? usedG / gyoQ : null };
  /* farce de nem : bilan global */
  const oF = ss_fin(prev, 'Wok', 'r_fn') || 0, mF = fnU.reduce((a, e)=>a + ss_n(e.f.f), 0), usF = fnL.reduce((a, e)=>a + ss_n(e.f.m), 0), pF = ss_fin(doc, 'Wok', 'p_fn') || 0, dF = ss_fin(doc, 'Wok', 'r_fn'), thF = oF + mF - usF - pF;
  R.fn = { open:oF, made:mF, used:usF, perte:pF, theo:thF, decl:dF, ecart:dF === null ? null : dF - thF, prop:fnL.filter(e=>e.mp).length };
  /* sushi : cru, crispy */
  const oC = ss_fin(prev, 'Sushi', 'r_cru') || 0, rC = gOf('Sushi', 's'), restC = ss_fin(doc, 'Sushi', 'r_cru'), pC = ss_fin(doc, 'Sushi', 'p_cru') || 0, usedC = restC === null ? null : oC + rC - restC - pC;
  const cobt = crL.reduce((a, e)=>a + ss_n(e.f.c), 0), cf = ss_fifo(crL.map(e=>({ id:e.no, t:Date.parse(e.lat || e.at), q:ss_n(e.f.c) })), crS, 0), jete = ss_fin(doc, 'Sushi', 'c_rest');
  const thCr = cobt - crG; R.sushi = { open:oC, rec:rC, perte:pC, rest:restC, used:usedC, crispy:cobt, rend:usedC !== null && usedC > 0 && cobt > 0 ? cobt / usedC * 100 : null, sold:crG, lots:cf.L, short:cf.short, jete, jetePct:jete !== null && cobt > 0 ? jete / cobt * 100 : null, theo:thCr, ecart:jete === null ? null : jete - thCr, transfer:tr('Sushi', 's'), surplus:su('Sushi', 's'), transit:pend('Sushi', 's') };
  R.crev = ss_crev(D, doc, prev, res, buy, { cvw:Math.round(cvwG), cvs:Math.round(cvsG) });
  R.sal = ss_sal(D, doc, prev, res, buy, { svw:Math.round(svwG), svs:Math.round(svsG) });
  R.gam = ss_gam(D, doc, prev, res, { gaw:Math.round(gawG), nemS:ganS, nemQ:Math.round(ganQ) });
  { const V = ss_vh(D, doc, prev, buy, Math.round(gybQ)); R.vh = V.vh; R.gyb = V.gyb; R.vhAny = V.any; }
  R.noSales = !rp;
  return R;
}
function ss_today(){ return ss_calc(SS.date, ss_doc(SS.date), ss_doc(ck_addDays(SS.date, -1)), SS.rp, SS.buy, ss_openCut(), ss_resNow()); }

/* ---------- habillage ---------- */
const SS_GUIDE = {"aide": {"name": {"fr": "Aide cuisinier · Découpe poulet", "en": "Kitchen assistant · Chicken cutting", "ar": "مساعد الطبخ · تقطيع الدجاج"}, "steps": [{"img": "aide1", "t": {"fr": "Valider l’achat reçu", "en": "Confirm the purchase received", "ar": "تأكيد المشتريات المستلمة"}, "x": {"fr": "Une carte « Achat du JJ/MM » apparaît. Pèse ce que tu as reçu : touche le chiffre pour corriger, puis ✓ Reçu. Pas arrivé ? ✗ Refuser.", "en": "A card “Achat du JJ/MM” (purchase of DD/MM) appears. Weigh what you received: tap the number to correct it, then ✓ Reçu (received). Not delivered? ✗ Refuser (refuse).", "ar": "تظهر بطاقة «Achat du JJ/MM» (مشتريات يوم كذا). زن ما استلمته: المس الرقم لتصحيحه ثم اضغط ✓ Reçu (تم الاستلام). إذا لم تصل: ✗ Refuser (رفض)."}}, {"img": "aide2", "t": {"fr": "Saisir la découpe", "en": "Enter the cut", "ar": "تسجيل التقطيع"}, "x": {"fr": "Saisis les 3 parties en g : wok, à hacher, sushi. Le total se calcule seul. Puis touche ✓ Valider la découpe.", "en": "Enter the 3 parts in g: wok, to mince (à hacher), sushi. The total is calculated for you. Then tap ✓ Valider la découpe (confirm the cut).", "ar": "أدخل الأجزاء الثلاثة بالغرام: wok، à hacher (للفرم)، sushi. يُحسب المجموع تلقائياً. ثم اضغط ✓ Valider la découpe (تأكيد التقطيع)."}}, {"img": "aide3", "t": {"fr": "S’il reste du poulet", "en": "If chicken is left over", "ar": "إذا بقي دجاج"}, "x": {"fr": "Perte de découpe : c’est jeté. Reste à découper : c’est gardé pour demain.", "en": "Perte de découpe (cutting loss): it is thrown away. Reste à découper (left to cut): it is kept for tomorrow.", "ar": "Perte de découpe (خسارة التقطيع): تم رميه. Reste à découper (متبقٍ للتقطيع): يُحفظ لليوم التالي."}}, {"img": "aide4", "t": {"fr": "Une erreur ?", "en": "Made a mistake?", "ar": "هل أخطأت؟"}, "x": {"fr": "Touche Annuler sur la carte de la découpe, dans l’heure qui suit. Après, seul l’admin peut corriger.", "en": "Tap Annuler (cancel) on the cut card within the next hour. After that, only the admin can correct it.", "ar": "اضغط Annuler (إلغاء) على بطاقة التقطيع خلال الساعة التالية. بعد ذلك يمكن للمشرف فقط التصحيح."}}]}, "wok": {"name": {"fr": "Wok · Poulet", "en": "Wok · Chicken", "ar": "الووك · الدجاج"}, "steps": [{"img": "wok1", "t": {"fr": "Réception du poulet", "en": "Receiving the chicken", "ar": "استلام الدجاج"}, "x": {"fr": "Pour chaque découpe de l’aide, vérifie le poulet wok et le poulet à hacher. Poids juste : ✓ Valider tel quel. Sinon touche le chiffre, saisis ta pesée, puis ✓ Valider ma pesée.", "en": "For each cut by the assistant, check the wok chicken and the chicken to mince. Weight correct: ✓ Valider tel quel (accept as is). Otherwise tap the number, enter your own weight, then ✓ Valider ma pesée.", "ar": "لكل تقطيع من المساعد، تحقق من دجاج الـ wok والدجاج المخصص للفرم. إذا كان الوزن صحيحاً: ✓ Valider tel quel. وإلا المس الرقم وأدخل وزنك ثم ✓ Valider ma pesée."}}, {"img": "wok2", "t": {"fr": "Service : farce nems et gyoza", "en": "Service: nem and gyoza filling", "ar": "الخدمة: حشوة النيم والجيوزا"}, "x": {"fr": "Choisis Nem ou Gyoza. Saisis le poulet haché utilisé et la farce obtenue. Pour les nems, ajoute la farce mise dans les nems et le nombre de pièces. Le lot se crée tout seul avec son numéro.", "en": "Choose Nem or Gyoza. Enter the minced chicken used and the filling obtained. For nems, add the filling put in the nems and the number of pieces. The batch is created automatically with its number.", "ar": "اختر Nem أو Gyoza. أدخل الدجاج المفروم المستعمل والحشوة المحصّلة. بالنسبة للنيم أضف الحشوة المستعملة في النيم وعدد القطع. تُنشأ الدفعة تلقائياً برقمها."}}, {"img": "wok3", "t": {"fr": "Fin de service", "en": "End of service", "ar": "نهاية الخدمة"}, "x": {"fr": "Compte ce qui reste : pièces de nem, poulet wok, poulet à hacher, farces. Puis saisis les pertes. Chaque case s’enregistre en passant à la suivante.", "en": "Count what is left: nem pieces, wok chicken, chicken to mince, fillings. Then enter the losses. Each box is saved when you move to the next one.", "ar": "عدّ ما تبقى: قطع النيم، دجاج الـ wok، الدجاج للفرم، الحشوات. ثم أدخل الخسائر. تُحفظ كل خانة عند الانتقال إلى التالية."}}, {"img": "", "t": {"fr": "Une erreur ?", "en": "Made a mistake?", "ar": "هل أخطأت؟"}, "x": {"fr": "Une case se corrige pendant 1 heure. Un lot se supprime avec Annuler le lot. Après, seul l’admin peut corriger.", "en": "A box can be corrected for 1 hour. A batch is deleted with Annuler le lot (cancel the batch). After that, only the admin can correct it.", "ar": "يمكن تصحيح أي خانة خلال ساعة واحدة. تُحذف الدفعة بالزر Annuler le lot (إلغاء الدفعة). بعد ذلك يمكن للمشرف فقط التصحيح."}}]}, "sushi": {"name": {"fr": "Sushi · Poulet", "en": "Sushi · Chicken", "ar": "السوشي · الدجاج"}, "steps": [{"img": "sushi1", "t": {"fr": "Réception du poulet cru", "en": "Receiving the raw chicken", "ar": "استلام الدجاج النيئ"}, "x": {"fr": "Pour chaque découpe de l’aide, vérifie le poulet sushi (cru). Poids juste : ✓ Valider tel quel. Sinon saisis ta pesée puis ✓ Valider ma pesée.", "en": "For each cut by the assistant, check the sushi chicken (raw). Weight correct: ✓ Valider tel quel (accept as is). Otherwise enter your own weight, then ✓ Valider ma pesée.", "ar": "لكل تقطيع من المساعد، تحقق من دجاج السوشي (نيئ). إذا كان الوزن صحيحاً: ✓ Valider tel quel. وإلا أدخل وزنك ثم ✓ Valider ma pesée."}}, {"img": "sushi2", "t": {"fr": "Crispy : nouvelle cuisson", "en": "Crispy: new batch cooked", "ar": "الكريسبي: طبخة جديدة"}, "x": {"fr": "Pèse seulement le crispy obtenu (poids cuit). Le lot est créé tout seul avec son numéro.", "en": "Only weigh the crispy obtained (cooked weight). The batch is created automatically with its number.", "ar": "زن فقط الكريسبي المحصّل (الوزن بعد الطبخ). تُنشأ الدفعة تلقائياً برقمها."}}, {"img": "sushi3", "t": {"fr": "Fin de service", "en": "End of service", "ar": "نهاية الخدمة"}, "x": {"fr": "Compte le poulet cru restant, la perte de poulet cru, puis le crispy restant et jeté (y compris tombé).", "en": "Count the raw chicken left, the raw chicken lost, then the crispy left and thrown away (including what fell).", "ar": "عدّ الدجاج النيئ المتبقي، وخسارة الدجاج النيئ، ثم الكريسبي المتبقي والمرمي (بما في ذلك ما سقط)."}}, {"img": "", "t": {"fr": "Une erreur ?", "en": "Made a mistake?", "ar": "هل أخطأت؟"}, "x": {"fr": "Une case se corrige pendant 1 heure. Un lot se supprime avec Annuler. Après, seul l’admin peut corriger.", "en": "A box can be corrected for 1 hour. A batch is deleted with Annuler (cancel). After that, only the admin can correct it.", "ar": "يمكن تصحيح أي خانة خلال ساعة واحدة. تُحذف الدفعة بالزر Annuler (إلغاء). بعد ذلك يمكن للمشرف فقط التصحيح."}}]}};
const SS_GUI = {"step": {"fr": "Étape {n} sur {t}", "en": "Step {n} of {t}", "ar": "الخطوة {n} من {t}"}, "next": {"fr": "Suivant ›", "en": "Next ›", "ar": "التالي ›"}, "back": {"fr": "‹ Retour", "en": "‹ Back", "ar": "‹ رجوع"}, "skip": {"fr": "Passer", "en": "Skip", "ar": "تخطّي"}, "ok": {"fr": "✓ Compris", "en": "✓ Got it", "ar": "✓ فهمت"}, "btn": {"fr": "? Guide", "en": "? Guide", "ar": "? دليل"}};
const SS_GIMG = {"aide1": "img/guide/aide1.jpg?v=20261212-rangement3", "aide2": "img/guide/aide2.jpg?v=20261212-rangement3", "aide3": "img/guide/aide3.jpg?v=20261212-rangement3", "aide4": "img/guide/aide4.jpg?v=20261212-rangement3", "wok1": "img/guide/wok1.jpg?v=20261212-rangement3", "wok2": "img/guide/wok2.jpg?v=20261212-rangement3", "wok3": "img/guide/wok3.jpg?v=20261212-rangement3", "sushi1": "img/guide/sushi1.jpg?v=20261212-rangement3", "sushi2": "img/guide/sushi2.jpg?v=20261212-rangement3", "sushi3": "img/guide/sushi3.jpg?v=20261212-rangement3"};

/* ---------- guide pas à pas (poulet) : Aide · Wok · Sushi, en français, anglais et arabe ---------- */
function ss_gLang(){ let l = ''; try{ l = localStorage.getItem('ss_glang') || ''; }catch(e){} return SS_GUI.btn[l] ? l : 'fr'; }
function ss_gSeen(role){ try{ return !!localStorage.getItem('ss_gseen_' + role); }catch(e){ return false; } }
function ss_gMark(role){ try{ localStorage.setItem('ss_gseen_' + role, '1'); }catch(e){} }
function ss_gOpen(role){ SS.gd = { role, step:0 }; ss_render(); }
function ss_gClose(){ if(SS.gd){ ss_gMark(SS.gd.role); SS.gDone = SS.gDone || {}; SS.gDone[SS.gd.role] = 1; } SS.gd = null; ss_render(); }
function ss_gGo(d){ const g = SS.gd; if(!g) return; const n = (SS_GUIDE[g.role] || { steps:[] }).steps.length, k = g.step + d; if(k < 0) return; if(k >= n){ ss_gClose(); return; } g.step = k; ss_render(); }
function ss_gSetLang(l){ try{ localStorage.setItem('ss_glang', l); }catch(e){} ss_render(); }
function ss_gHtml(){
  const g = SS.gd, G0 = g && SS_GUIDE[g.role]; if(!G0) return '';
  const l = ss_gLang(), rtl = l === 'ar', n = G0.steps.length, st = G0.steps[Math.min(g.step, n - 1)], last = g.step >= n - 1;
  const dots = G0.steps.map((_, i)=>`<span style="width:${i === g.step ? 22 : 8}px;height:8px;border-radius:4px;background:${i === g.step ? '#2FBF71' : '#3a4540'};display:inline-block;margin:0 3px"></span>`).join('');
  const lb = ['fr', 'en', 'ar'].map(x=>`<button type="button" onclick="ss_gSetLang('${x}')" style="padding:5px 10px;border-radius:9px;font-size:12px;font-family:inherit;border:1px solid ${x === l ? '#2FBF71' : '#3a4540'};background:${x === l ? 'rgba(47,191,113,.18)' : 'transparent'};color:${x === l ? '#7FE3A6' : '#8fa39a'}">${x === 'fr' ? 'FR' : x === 'en' ? 'EN' : 'ع'}</button>`).join('');
  return `<div style="position:fixed;inset:0;background:rgba(0,0,0,.62);z-index:900" onclick="ss_gClose()"></div>
  <div style="position:fixed;left:0;right:0;bottom:0;z-index:901;max-height:90vh;overflow-y:auto;background:#161d1a;color:#e8efeb;border:1px solid #2c3833;border-radius:22px 22px 0 0;padding:16px 16px 20px;box-shadow:0 -10px 30px rgba(0,0,0,.5);max-width:640px;margin:0 auto">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><div>${dots}</div><div style="display:flex;gap:6px">${lb}</div></div>
    <div dir="${rtl ? 'rtl' : 'ltr'}" style="text-align:${rtl ? 'right' : 'left'}">
      <div style="font-size:12px;color:#8fa39a;margin-bottom:2px">${esc(SS_GUI.step[l].replace('{n}', g.step + 1).replace('{t}', n))} · ${esc(G0.name[l])}</div>
      <div style="font-size:19px;font-weight:700;margin-bottom:8px">${esc(st.t[l])}</div>
      <div style="font-size:14.5px;line-height:1.5;color:#c3d0c9;margin-bottom:10px">${esc(st.x[l])}</div>
      ${st.img ? `<img src="${SS_GIMG[st.img]}" style="width:100%;border-radius:12px;border:1px solid #2c3833;margin-bottom:12px;display:block">` : ''}
    </div>
    <div style="display:flex;gap:10px;flex-direction:${rtl ? 'row-reverse' : 'row'}"><button type="button" onclick="${g.step === 0 ? 'ss_gClose()' : 'ss_gGo(-1)'}" style="flex:1;height:46px;border-radius:12px;border:1px solid #3a4540;background:transparent;color:#e8efeb;font:inherit;font-size:14px">${esc(g.step === 0 ? SS_GUI.skip[l] : SS_GUI.back[l])}</button><button type="button" onclick="ss_gGo(1)" style="flex:2;height:46px;border-radius:12px;border:0;background:#2FBF71;color:#06251a;font:inherit;font-size:15px;font-weight:700">${esc(last ? SS_GUI.ok[l] : SS_GUI.next[l])}</button></div>
  </div>`;
}
/* ---------- fiche HACCP du poulet (Aide · Wok · Sushi), FR / EN / AR, modifiable par l'admin ---------- */
const SS_HC = {"T": {"fr": ["⚠️ Danger", "🌡️ Limites", "📅 Conservation", "👁️ Surveillance", "🛠️ Si ça dérape", "🧼 Hygiène"], "en": ["⚠️ Hazard", "🌡️ Limits", "📅 Storage", "👁️ Monitoring", "🛠️ If something goes wrong", "🧼 Hygiene"], "ar": ["⚠️ الخطر", "🌡️ الحدود", "📅 الحفظ", "👁️ المراقبة", "🛠️ إذا حدث خلل", "🧼 النظافة"]}, "UI": {"title": {"fr": "HACCP", "en": "HACCP", "ar": "HACCP"}, "close": {"fr": "Fermer", "en": "Close", "ar": "إغلاق"}, "btn": {"fr": "📋 HACCP", "en": "📋 HACCP", "ar": "📋 HACCP"}, "edit": {"fr": "✎ Modifier", "en": "✎ Edit", "ar": "✎ تعديل"}, "save": {"fr": "Enregistrer", "en": "Save", "ar": "حفظ"}, "reset": {"fr": "Rétablir le texte d’origine", "en": "Restore default text", "ar": "استعادة النص الأصلي"}, "cancel": {"fr": "Annuler", "en": "Cancel", "ar": "إلغاء"}, "days": {"fr": "Durée maximale des nems pré-cuits (jours), pour l’alerte de lot", "en": "Max days for pre-cooked nems (batch alert)", "ar": "المدة القصوى للنيم المطبوخ مسبقاً (أيام) لتنبيه الدفعة"}, "tile": {"fr": "Chiffre clé", "en": "Key figure", "ar": "الرقم الرئيسي"}, "lab": {"fr": "Légende", "en": "Label", "ar": "الشرح"}, "last": {"fr": "Nems pré-cuits : les plus anciens datent du {d}. Dernier jour : à utiliser en premier.", "en": "Pre-cooked nems: the oldest were made on {d}. Last day: use them first.", "ar": "النيم المطبوخ مسبقاً: أقدمه من {d}. آخر يوم: استعمله أولاً."}, "over": {"fr": "Nems pré-cuits : les plus anciens datent du {d}. Limite dépassée : à jeter et saisir en perte.", "en": "Pre-cooked nems: the oldest were made on {d}. Limit exceeded: discard and record as loss.", "ar": "النيم المطبوخ مسبقاً: أقدمه من {d}. تم تجاوز الحد: يُرمى ويُسجَّل كخسارة."}, "tmr": {"fr": "Nems pré-cuits : les plus anciens datent du {d}. Demain : dernier jour.", "en": "Pre-cooked nems: the oldest were made on {d}. Tomorrow is the last day.", "ar": "النيم المطبوخ مسبقاً: أقدمه من {d}. غداً آخر يوم."}}, "R": {"aide": {"ic": "🔪", "nm": {"fr": "Aide cuisinier · Poulet", "en": "Kitchen assistant · Chicken", "ar": "مساعد الطبخ · الدجاج"}, "k": [{"v": {"fr": "0–4 °C", "en": "0–4 °C", "ar": "0–4 °C"}, "l": {"fr": "frigo", "en": "fridge", "ar": "الثلاجة"}}, {"v": {"fr": "36 h", "en": "36 h", "ar": "36 ساعة"}, "l": {"fr": "découpé, maximum", "en": "cut chicken, maximum", "ar": "الدجاج المقطّع، حد أقصى"}}], "b": {"fr": ["Poulet cru : salmonelle, contamination croisée.", "Frigo 0–4 °C\n30 min hors frigo maximum pendant la découpe (petits lots)\n2 h cumulées hors froid : au-delà, on jette", "Poulet découpé : 36 h maximum, bac étiqueté date + heure.", "Lire le thermomètre du frigo · noter l’heure de sortie · date sur chaque bac.", "Plus de 2 h hors froid, odeur ou aspect douteux : jeter, saisir en perte, prévenir.", "Mains lavées entre cru et cuit · planche et couteau cru à part · plan de travail nettoyé."], "en": ["Raw chicken: salmonella, cross-contamination.", "Fridge 0–4 °C\n30 min out of the fridge maximum while cutting (small batches)\n2 h cumulated out of the cold: beyond that, throw it away", "Cut chicken: 36 h maximum, tray labelled with date + time.", "Read the fridge thermometer · note the time it comes out · date on every tray.", "More than 2 h out of the cold, or doubtful smell or look: discard, record as loss, tell the manager.", "Wash hands between raw and cooked · separate board and knife for raw · clean the worktop."], "ar": ["الدجاج النيئ: السالمونيلا والتلوث المتبادل.", "الثلاجة 0–4 °م\nنصف ساعة كحد أقصى خارج الثلاجة أثناء التقطيع (كميات صغيرة)\nساعتان متراكمتان خارج البرودة: بعدها يُرمى", "الدجاج المقطّع: 36 ساعة كحد أقصى، والحاوية عليها التاريخ والساعة.", "قراءة ميزان حرارة الثلاجة · تسجيل ساعة الإخراج · التاريخ على كل حاوية.", "أكثر من ساعتين خارج البرودة، أو رائحة أو شكل مشكوك فيه: يُرمى ويُسجَّل كخسارة ويُبلَّغ المسؤول.", "غسل اليدين بين النيئ والمطبوخ · لوح وسكين منفصلان للنيئ · تنظيف سطح العمل."]}}, "wok": {"ic": "🔥", "nm": {"fr": "Wok · Poulet et nems", "en": "Wok · Chicken and nems", "ar": "الووك · الدجاج والنيم"}, "k": [{"v": {"fr": "24 h", "en": "24 h", "ar": "24 ساعة"}, "l": {"fr": "farce, maximum", "en": "filling, maximum", "ar": "الحشوة، حد أقصى"}}, {"v": {"fr": "{N} jours", "en": "{N} days", "ar": "{N} أيام"}, "l": {"fr": "nems pré-cuits, 0–4 °C", "en": "pre-cooked nems, 0–4 °C", "ar": "النيم المطبوخ مسبقاً، 0–4 °م"}}], "b": {"fr": ["Poulet haché : risque élevé. Nems : toxines si le refroidissement est trop lent.", "Farce : 0–4 °C, 24 h, hachée le jour même\n1ère cuisson : 75 °C à cœur\nRefroidissement : 63 → 10 °C en 2 h maximum\n2ème cuisson avant service : 75 °C à cœur", "Nems pré-cuits : 0–4 °C, {N} jours maximum, bac « PRÉ-CUIT » avec date de fabrication et date limite. Le plus ancien sort en premier.", "Sonde à la 2ème cuisson · étiquette sur chaque bac · frigo contrôlé 2 fois par jour.", "Pré-cuits plus de 2 h à l’ambiante : jeter (perte nem pcs) · sous 75 °C : remettre à cuire · restant après 2ème cuisson : jeté.", "Mains lavées entre cru et cuit · cru et pré-cuit dans des bacs séparés, le pré-cuit au-dessus."], "en": ["Minced chicken: high risk. Nems: toxins if cooling is too slow.", "Filling: 0–4 °C, 24 h, minced the same day\n1st cooking: 75 °C at the core\nCooling: 63 → 10 °C within 2 h maximum\n2nd cooking before serving: 75 °C at the core", "Pre-cooked nems: 0–4 °C, {N} days maximum, tray labelled “PRÉ-CUIT” with production date and limit date. Oldest goes out first.", "Probe at the 2nd cooking · label on every tray · fridge checked twice a day.", "Pre-cooked more than 2 h at room temperature: discard (loss nem pcs) · under 75 °C: cook again · leftovers after the 2nd cooking: thrown away.", "Wash hands between raw and cooked · raw and pre-cooked in separate trays, pre-cooked above."], "ar": ["الدجاج المفروم: خطر مرتفع. النيم: سموم إذا كان التبريد بطيئاً.", "الحشوة: 0–4 °م، 24 ساعة، تُفرم في نفس اليوم\nالطبخ الأول: 75 °م في القلب\nالتبريد: من 63 إلى 10 °م خلال ساعتين كحد أقصى\nالطبخ الثاني قبل التقديم: 75 °م في القلب", "النيم المطبوخ مسبقاً: 0–4 °م، {N} أيام كحد أقصى، حاوية «PRÉ-CUIT» عليها تاريخ التصنيع وتاريخ الانتهاء. الأقدم يخرج أولاً.", "مسبار الحرارة عند الطبخ الثاني · ملصق على كل حاوية · فحص الثلاجة مرتين في اليوم.", "مطبوخ مسبقاً أكثر من ساعتين في حرارة الغرفة: يُرمى (خسارة nem pcs) · أقل من 75 °م: يُعاد طبخه · المتبقي بعد الطبخ الثاني: يُرمى.", "غسل اليدين بين النيئ والمطبوخ · النيئ والمطبوخ مسبقاً في حاويات منفصلة، والمطبوخ فوق."]}}, "sushi": {"ic": "🍣", "nm": {"fr": "Sushi · Poulet crispy", "en": "Sushi · Crispy chicken", "ar": "السوشي · الدجاج المقرمش"}, "k": [{"v": {"fr": "75 °C", "en": "75 °C", "ar": "75 °م"}, "l": {"fr": "cuisson à cœur", "en": "core cooking", "ar": "الطبخ في القلب"}}, {"v": {"fr": "0–4 °C", "en": "0–4 °C", "ar": "0–4 °م"}, "l": {"fr": "poulet cru", "en": "raw chicken", "ar": "الدجاج النيئ"}}], "b": {"fr": ["Poulet cru : salmonelle. Crispy mal cuit ou refroidi lentement.", "Poulet cru : 0–4 °C, 36 h maximum après découpe\nCuisson du crispy : 75 °C à cœur", "Crispy restant en fin de service : jeté et pesé, jamais gardé pour le lendemain.", "Sonde à cœur à chaque cuisson · bac cru étiqueté date + heure.", "Sous 75 °C à cœur : remettre à cuire · poulet cru douteux : jeter et saisir en perte.", "Mains lavées entre cru et cuit · planche et couteau cru à part de ceux du cuit."], "en": ["Raw chicken: salmonella. Undercooked or slowly cooled crispy.", "Raw chicken: 0–4 °C, 36 h maximum after cutting\nCrispy cooking: 75 °C at the core", "Crispy left at the end of service: thrown away and weighed, never kept for the next day.", "Core probe at every cooking · raw tray labelled date + time.", "Under 75 °C at the core: cook again · doubtful raw chicken: discard and record as loss.", "Wash hands between raw and cooked · raw board and knife kept apart from the cooked ones."], "ar": ["الدجاج النيئ: السالمونيلا. كريسبي غير مطبوخ جيداً أو بُرِّد ببطء.", "الدجاج النيئ: 0–4 °م، 36 ساعة كحد أقصى بعد التقطيع\nطبخ الكريسبي: 75 °م في القلب", "الكريسبي المتبقي في نهاية الخدمة: يُرمى ويُوزن، ولا يُحفظ لليوم التالي.", "مسبار القلب عند كل طبخة · حاوية النيئ عليها التاريخ والساعة.", "أقل من 75 °م في القلب: يُعاد طبخه · دجاج نيئ مشكوك فيه: يُرمى ويُسجَّل كخسارة.", "غسل اليدين بين النيئ والمطبوخ · لوح وسكين النيئ منفصلان عن المطبوخ."]}}}};
const SS_HC_COL = ['#E8584C', '#E8A33D', '#5BC0DE', '#4C9BE8', '#E8584C', '#2FBF71'];
const ss_hcCfg = ()=>ss_cfgNow().haccp || {};
function ss_hcDays(){ const n = Number(ss_hcCfg().nemDays); return n >= 1 && n <= 14 ? Math.round(n) : 4; }
const ss_hcTxt = (t)=>String(t).replace(/\{N\}/g, ss_hcDays());
function ss_hcGet(role, l){
  const d = SS_HC.R[role], o = (((ss_hcCfg().over || {})[role] || {})[l]) || {}, ok = o.k || {}, ob = o.b || {};
  return { ic:d.ic, nm:d.nm[l], k:d.k.map((x, i)=>{ const q = ok[i] || {}; return { v:q.v ? q.v : x.v[l], l:q.l ? q.l : x.l[l] }; }), b:d.b[l].map((t, i)=>ob[i] ? ob[i] : t) };
}
function ss_hcOpen(role){ SS.gm = null; SS.hc = { role, ed:false }; ss_render(); }
function ss_hcClose(){ SS.hc = null; ss_render(); }
function ss_hcEdit(){ if(!ss_isAdm() || !SS.hc) return; SS.hc.ed = true; ss_render(); }
function ss_hcCancel(){ if(SS.hc) SS.hc.ed = false; ss_render(); }
function ss_hcSave(reset){
  if(!ss_isAdm() || !SS.hc) return; const role = SS.hc.role, l = ss_gLang(), d = SS_HC.R[role], g = (id)=>{ const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  const k = {}, b = {};
  d.k.forEach((x, i)=>{ const v = reset ? '' : g('hc_kv' + i), t = reset ? '' : g('hc_kl' + i); k[i] = { v:v === x.v[l] ? '' : v, l:t === x.l[l] ? '' : t }; });
  d.b[l].forEach((x, i)=>{ const v = reset ? '' : g('hc_b' + i); b[i] = v === x ? '' : v; });
  const days = Math.round(Number(g('hc_days'))); const p = { over:{ [role]:{ [l]:{ k, b } } } }; if(!reset && days >= 1 && days <= 14) p.nemDays = days;
  ck_write('ss_cfg', { haccp:p }); SS.hc.ed = false; ss_render();
}
function ss_hcHtml(){
  const h = SS.hc, d = h && SS_HC.R[h.role]; if(!d) return '';
  const l = ss_gLang(), rtl = l === 'ar', f = ss_hcGet(h.role, l), U = SS_HC.UI, adm = ss_isAdm();
  const lb = ['fr', 'en', 'ar'].map(x=>`<button type="button" onclick="ss_gSetLang('${x}')" style="padding:5px 10px;border-radius:9px;font-size:12px;font-family:inherit;border:1px solid ${x === l ? '#2FBF71' : '#3a4540'};background:${x === l ? 'rgba(47,191,113,.18)' : 'transparent'};color:${x === l ? '#7FE3A6' : '#8fa39a'}">${x === 'fr' ? 'FR' : x === 'en' ? 'EN' : 'ع'}</button>`).join('');
  const head = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><div style="font-size:12px;color:#8fa39a">${esc(U.title[l])}${adm && !h.ed ? ` · <button type="button" onclick="ss_hcEdit()" style="background:none;border:0;color:#7FE3A6;font:inherit;font-size:12px;text-decoration:underline">${esc(U.edit[l])}</button>` : ''}</div><div style="display:flex;gap:6px">${lb}</div></div>`;
  const shell = (inner)=>`<div style="position:fixed;inset:0;background:rgba(0,0,0,.62);z-index:900" onclick="${h.ed ? '' : 'ss_hcClose()'}"></div><div style="position:fixed;left:0;right:0;bottom:0;z-index:901;max-height:92vh;overflow-y:auto;background:#161d1a;color:#e8efeb;border:1px solid #2c3833;border-radius:22px 22px 0 0;padding:16px 16px 20px;max-width:640px;margin:0 auto;box-shadow:0 -10px 30px rgba(0,0,0,.5)">${head}<div dir="${rtl ? 'rtl' : 'ltr'}" style="text-align:${rtl ? 'right' : 'left'}">${inner}</div></div>`;
  const inp = (id, v, ml)=>ml ? `<textarea id="${id}" rows="${Math.max(2, String(v).split('\n').length + 1)}" style="width:100%;box-sizing:border-box;background:#1d2622;color:#e8efeb;border:1px solid #3a4540;border-radius:10px;padding:8px;font:inherit;font-size:14px">${esc(v)}</textarea>` : `<input id="${id}" value="${esc(v)}" style="width:100%;box-sizing:border-box;background:#1d2622;color:#e8efeb;border:1px solid #3a4540;border-radius:10px;padding:8px;font:inherit;font-size:14px">`;
  if(h.ed){
    const raw = (role, ll)=>{ const o = (((ss_hcCfg().over || {})[role] || {})[ll]) || {}, ok = o.k || {}, ob = o.b || {}; return { k:d.k.map((x, i)=>({ v:(ok[i] || {}).v || x.v[ll], l:(ok[i] || {}).l || x.l[ll] })), b:d.b[ll].map((t, i)=>ob[i] || t) }; };
    const r = raw(h.role, l), lab = (t)=>`<div style="font-size:12px;color:#8fa39a;margin:10px 0 4px">${esc(t)}</div>`;
    let e = `<div style="font-size:18px;font-weight:800;margin-bottom:4px">${esc(d.ic)} ${esc(f.nm)}</div><div style="font-size:12px;color:#8fa39a">{N} = ${ss_hcDays()}</div>`;
    r.k.forEach((x, i)=>{ e += lab(U.tile[l] + ' ' + (i + 1)) + inp('hc_kv' + i, x.v) + `<div style="height:6px"></div>` + inp('hc_kl' + i, x.l); });
    r.b.forEach((t, i)=>{ e += lab(SS_HC.T[l][i]) + inp('hc_b' + i, t, true); });
    e += lab(U.days[l]) + inp('hc_days', String(ss_hcDays()));
    e += `<div style="display:flex;gap:10px;margin-top:14px;flex-direction:${rtl ? 'row-reverse' : 'row'}"><button type="button" onclick="ss_hcCancel()" style="flex:1;height:46px;border-radius:12px;border:1px solid #3a4540;background:transparent;color:#e8efeb;font:inherit;font-size:14px">${esc(U.cancel[l])}</button><button type="button" onclick="ss_hcSave()" style="flex:1;height:46px;border-radius:12px;border:0;background:#2FBF71;color:#06251a;font:inherit;font-size:14px;font-weight:700">${esc(U.save[l])}</button></div><button type="button" onclick="ss_hcSave(true)" style="width:100%;margin-top:10px;background:none;border:0;color:#8fa39a;font:inherit;font-size:12px;text-decoration:underline">${esc(U.reset[l])}</button>`;
    return shell(e);
  }
  const key = f.k.map(x=>`<div style="flex:1;background:#1d2622;border:1px solid #2c3833;border-radius:14px;padding:10px;text-align:center"><div style="font-size:22px;font-weight:800;color:#7FE3A6">${esc(ss_hcTxt(x.v))}</div><div style="font-size:11.5px;color:#8fa39a">${esc(ss_hcTxt(x.l))}</div></div>`).join('');
  const bl = f.b.map((t, i)=>`<div style="background:#1d2622;border-radius:14px;border-${rtl ? 'right' : 'left'}:5px solid ${SS_HC_COL[i]};padding:10px 12px;margin-bottom:9px"><div style="font-size:13px;font-weight:700;color:${SS_HC_COL[i]};margin-bottom:3px">${esc(SS_HC.T[l][i])}</div><div style="font-size:14px;line-height:1.45;color:#dbe6e0;white-space:pre-line">${esc(ss_hcTxt(t))}</div></div>`).join('');
  return shell(`<div style="display:flex;align-items:center;gap:10px;margin-bottom:12px"><div style="font-size:34px">${d.ic}</div><div style="font-size:21px;font-weight:800">${esc(f.nm)}</div></div><div style="display:flex;gap:10px;margin-bottom:12px">${key}</div>${bl}<button type="button" onclick="ss_hcClose()" style="width:100%;height:46px;border-radius:12px;border:1px solid #3a4540;background:transparent;color:#e8efeb;font:inherit;font-size:14px">${esc(U.close[l])}</button>`);
}
/* alerte de lot : nems pré-cuits (durée maximale réglable, 4 jours par défaut) ; la date du plus ancien nem est gardée d'un jour à l'autre */
const ss_dayDiff = (a, b)=>Math.round((Date.parse(a + 'T00:00:00') - Date.parse(b + 'T00:00:00')) / 864e5);
function ss_nemOld(D){ const prev = ss_doc(ck_addDays(D, -1)), s0 = ss_fin(prev, 'Wok', 'nem_pcs') || 0; if(s0 <= 0) return null; const o = prev.nemOld; return /^\d{4}-\d{2}-\d{2}$/.test(o || '') ? o : ck_addDays(D, -1); }
function ss_nemBan(){
  if(SS.view !== 'wok' || !SS.date) return ''; const D = SS.date, o = ss_nemOld(D); if(!o) return ''; const age = ss_dayDiff(D, o), N = ss_hcDays(); if(age < N - 1) return '';
  const l = ss_gLang(), k = age > N ? 'over' : age === N ? 'last' : 'tmr', dt = o.slice(8) + '/' + o.slice(5, 7);
  return `<div class="ss-ban ${age > N ? 'er' : 'wa'}" dir="${l === 'ar' ? 'rtl' : 'ltr'}">⏰ ${esc(SS_HC.UI[k][l].replace('{d}', dt))}</div>`;
}
function ss_nemSync(){
  try{
    if(SS.view !== 'wok' || !ss_canWrite() || !SS.date) return; const D = SS.date, doc = ss_doc(D), dP = ss_fin(doc, 'Wok', 'nem_pcs'); if(dP === null) return;
    const made = ss_evs(doc).filter(e=>e.t === 'fn' && e.no).reduce((a, e)=>a + ss_n((e.f || {}).n), 0), o0 = ss_nemOld(D), nv = dP <= 0 ? '' : (dP <= made ? D : (o0 || ck_addDays(D, -1)));
    if((doc.nemOld || '') !== nv) ck_write('ss_' + D, { ssdate:D, nemOld:nv });
  }catch(e){ console.warn('nemSync', e); }
}
/* ---------- grammages à respecter par plat (Wok · Sushi), lus dans les fiches techniques ; marge ± g par ingrédient, nems et gyoza masqués tant que l'admin ne les active pas ---------- */
const SS_GM = {
  slots:{
    wok:{ ing:'poulet', po:'wok', u:'g', ic:'🍗', l:{ fr:'Poulet wok (cru)', en:'Wok chicken (raw)', ar:'دجاج الووك (نيئ)' } },
    crispy:{ ing:'poulet', po:'sushi', u:'g', ic:'🍗', l:{ fr:'Poulet crispy (cuit)', en:'Crispy chicken (cooked)', ar:'دجاج كريسبي (مطبوخ)' } },
    nem:{ ing:'poulet', po:'wok', u:'pcs', ic:'🥟', l:{ fr:'Pièces de nem chicken', en:'Chicken nem pieces', ar:'قطع نيم الدجاج' } },
    gyo:{ ing:'poulet', po:'wok', u:'pcs', ic:'🥟', l:{ fr:'Pièces de gyoza chicken', en:'Chicken gyoza pieces', ar:'قطع جيوزا الدجاج' } },
    cvw:{ ing:'crev', po:'wok', u:'g', ic:'🦐', l:{ fr:'Crevette L2 crispy', en:'Shrimp L2 crispy', ar:'جمبري L2 كريسبي' } },
    cvs:{ ing:'crev', po:'sushi', u:'g', ic:'🦐', l:{ fr:'Crevette L2 crispy', en:'Shrimp L2 crispy', ar:'جمبري L2 كريسبي' } },
    svw:{ ing:'sal', po:'wok', u:'g', ic:'🐟', l:{ fr:'Saumon nettoyé', en:'Cleaned salmon', ar:'سلمون منظّف' } },
    svs:{ ing:'sal', po:'sushi', u:'g', ic:'🐟', l:{ fr:'Saumon nettoyé', en:'Cleaned salmon', ar:'سلمون منظّف' } } },
  ui:{
    title:{ fr:'Grammages à respecter', en:'Weights to respect', ar:'الأوزان المطلوب احترامها' },
    mine:{ fr:'mes plats', en:'my dishes', ar:'أطباقي' },
    ph:{ fr:'🔍 Chercher un plat', en:'🔍 Search a dish', ar:'🔍 ابحث عن طبق' },
    none:{ fr:'Aucun plat avec grammage pour ce poste.', en:'No dish with a weight for this station.', ar:'لا يوجد طبق بوزن محدد لهذه المحطة.' },
    rng:{ fr:'de {a} à {b} g', en:'from {a} to {b} g', ar:'من {a} إلى {b} غ' },
    close:{ fr:'Fermer', en:'Close', ar:'إغلاق' },
    btn:{ fr:'⚖️ Grammages', en:'⚖️ Weights', ar:'⚖️ الأوزان' } } };
const ss_gmCfg = ()=>ss_cfgNow().gram || {};
function ss_gmMg(ing){ const n = Number((ss_gmCfg().mg || {})[ing]); return n >= 0 && n <= 500 ? n : 10; }
const ss_gmOn = (s)=>{ const d = SS_GM.slots[s]; return !!d && ss_ingOn(d.ing) && (s === 'nem' ? !!ss_gmCfg().nem : s === 'gyo' ? !!ss_gmCfg().gyo : true); };
function ss_gmRows(role, all){
  const F = ss_fiches(), out = [], c = ss_gmCfg(), selOn = !all && !!(c.selOn || {})[role], sel = (c.sel || {})[role] || {};
  Object.keys(F).forEach(k=>{ const f = F[k]; if(!f || f.none) return; if(selOn && sel[k] !== true) return; const t = ss_tot(k, SS.date, 0), sl = Object.keys(SS_GM.slots).filter(s=>SS_GM.slots[s].po === role && ss_gmOn(s) && ss_n(t[s]) > 0).map(s=>({ s, q:ss_n(t[s]) })); if(sl.length) out.push({ k, n:String(f.n || k), sl }); });
  return out.sort((a, b)=>a.n.localeCompare(b.n));
}
const ss_gmNorm = (x)=>String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function ss_gmOpen(role){ SS.hc = null; SS.gm = { role, q:'' }; ss_render(); }
function ss_gmClose(){ SS.gm = null; ss_render(); }
function ss_gmFilt(v){ if(!SS.gm) return; SS.gm.q = v; const q = ss_gmNorm(v).trim(); document.querySelectorAll('#ss-gm-list [data-gm]').forEach(el=>{ el.style.display = !q || el.getAttribute('data-gm').indexOf(q) >= 0 ? '' : 'none'; }); }
function ss_gmHtml(){
  const g = SS.gm; if(!g) return ''; const l = ss_gLang(), rtl = l === 'ar', U = SS_GM.ui, rows = ss_gmRows(g.role), q = ss_gmNorm(g.q).trim();
  const lb = ['fr', 'en', 'ar'].map(x=>`<button type="button" onclick="ss_gSetLang('${x}')" style="padding:5px 10px;border-radius:9px;font-size:12px;font-family:inherit;border:1px solid ${x === l ? '#2FBF71' : '#3a4540'};background:${x === l ? 'rgba(47,191,113,.18)' : 'transparent'};color:${x === l ? '#7FE3A6' : '#8fa39a'}">${x === 'fr' ? 'FR' : x === 'en' ? 'EN' : 'ع'}</button>`).join('');
  const cards = rows.map(x=>`<div data-gm="${esc(ss_gmNorm(x.n))}" style="${q && ss_gmNorm(x.n).indexOf(q) < 0 ? 'display:none;' : ''}background:#1d2622;border:1px solid #2c3833;border-radius:14px;padding:12px;margin-bottom:10px"><div style="font-size:17px;font-weight:800;margin-bottom:6px">${esc(x.n)}</div>` + x.sl.map(y=>{ const d = SS_GM.slots[y.s], m = ss_gmMg(d.ing); return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;background:#0f1a2e;border:1px solid #2a63c9;border-radius:10px;padding:8px 12px;margin-top:6px"><div style="font-size:13px;color:#b8c9e8">${d.ic} ${esc(d.l[l])}</div><div style="text-align:${rtl ? 'left' : 'right'};white-space:nowrap"><div style="font-size:22px;font-weight:800;color:#7FE3A6">${esc(ss_fmt(y.q))} ${d.u === 'g' ? 'g' : 'pcs'}</div>${d.u === 'g' && m > 0 ? `<div style="font-size:12px;color:#ff8a80">${esc(U.rng[l].replace('{a}', ss_fmt(Math.max(0, y.q - m))).replace('{b}', ss_fmt(y.q + m)))}</div>` : ''}</div></div>`; }).join('') + '</div>').join('');
  return `<div style="position:fixed;inset:0;background:rgba(0,0,0,.62);z-index:900" onclick="ss_gmClose()"></div><div style="position:fixed;left:0;right:0;bottom:0;z-index:901;max-height:92vh;overflow-y:auto;background:#161d1a;color:#e8efeb;border:1px solid #2c3833;border-radius:22px 22px 0 0;padding:16px 16px 20px;max-width:640px;margin:0 auto;box-shadow:0 -10px 30px rgba(0,0,0,.5)"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><div style="font-size:12px;color:#8fa39a">${esc(U.title[l])}</div><div style="display:flex;gap:6px">${lb}</div></div><div dir="${rtl ? 'rtl' : 'ltr'}" style="text-align:${rtl ? 'right' : 'left'}"><div style="font-size:21px;font-weight:800;margin-bottom:10px">${g.role === 'wok' ? '🔥 Wok' : '🍣 Sushi'} · ${esc(U.mine[l])}</div><input value="${esc(g.q)}" placeholder="${esc(U.ph[l])}" oninput="ss_gmFilt(this.value)" style="width:100%;box-sizing:border-box;background:#1d2622;color:#e8efeb;border:1px solid #3a4540;border-radius:10px;padding:10px;font:inherit;font-size:14px;margin-bottom:12px"><div id="ss-gm-list">${cards || `<div style="color:#8fa39a;font-size:14px;padding:8px 2px 14px">${esc(U.none[l])}</div>`}</div></div><button type="button" onclick="ss_gmClose()" style="width:100%;height:46px;border-radius:12px;border:1px solid #3a4540;background:transparent;color:#e8efeb;font:inherit;font-size:14px">${esc(U.close[l])}</button></div>`;
}
function ss_gmSetMg(k, v){ const n = Number(String(v).replace(',', '.')); if(!(n >= 0 && n <= 500)) return; ck_write('ss_cfg', { gram:{ mg:{ [k]:n } } }); SS.dirty = true; }
function ss_gmTog(k){ ck_write('ss_cfg', { gram:{ [k]:!ss_gmCfg()[k] } }); ss_render(); }
function ss_gmSel(role, k){
  const c = ss_gmCfg(), on = !!(c.selOn || {})[role], cur = (c.sel || {})[role] || {}; let p;
  if(!on){ const o = {}; ss_gmRows(role, true).forEach(x=>{ o[x.k] = x.k !== k; }); p = { selOn:{ [role]:true }, sel:{ [role]:o } }; }
  else p = { sel:{ [role]:{ [k]:cur[k] !== true } } };
  ck_write('ss_cfg', { gram:p }); ss_render();
}
function ss_gmAllOn(role){ ck_write('ss_cfg', { gram:{ selOn:{ [role]:false } } }); ss_render(); }
function ss_gmRole(r){ SS.gmR = r; SS.gmQ = ''; ss_render(); }
function ss_gmAdmFilt(v){ SS.gmQ = v; const q = ss_gmNorm(v).trim(); document.querySelectorAll('#ss-gm-adm [data-gm]').forEach(el=>{ el.style.display = !q || el.getAttribute('data-gm').indexOf(q) >= 0 ? '' : 'none'; }); }
function ss_admGramSel(){
  const role = SS.gmR === 'sushi' ? 'sushi' : 'wok', c = ss_gmCfg(), on = !!(c.selOn || {})[role], sel = (c.sel || {})[role] || {}, rows = ss_gmRows(role, true), q = ss_gmNorm(SS.gmQ).trim();
  const tab = (r, t)=>`<button type="button" onclick="ss_gmRole('${r}')" style="flex:1;padding:8px 0;font-size:13px;border-radius:10px;font-family:inherit;border:1px solid ${role === r ? '#2FBF71' : '#3a4540'};background:${role === r ? 'rgba(47,191,113,.18)' : 'transparent'};color:${role === r ? '#7FE3A6' : '#8fa39a'}">${t}</button>`;
  const shown = rows.filter(x=>!on || sel[x.k] === true).length;
  return `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#8FC8FF"></span><b>Plats affichés aux cuisiniers</b></div><div class="ss-note" style="margin:0 0 8px">Ne change que l’affichage de « ⚖️ Grammages » : les ventes et le stock ne sont pas touchés. Tant que tu n’as rien coché, tous les plats sont affichés ; dès que tu coches, seuls les plats cochés le sont, et les nouveaux plats restent cachés.</div><div style="display:flex;gap:6px;margin-bottom:8px">${tab('wok', '🔥 Chaud')}${tab('sushi', '🍣 Sushi')}</div><input class="ss-inp" placeholder="🔍 Chercher un plat" value="${esc(SS.gmQ || '')}" oninput="ss_gmAdmFilt(this.value)" style="margin-bottom:8px"><div class="ss-note" style="margin:0 0 6px">${on ? shown + ' plat(s) affiché(s) sur ' + rows.length : 'Tous les plats sont affichés (' + rows.length + ')'}${on ? ` · <a href="#" onclick="ss_gmAllOn('${role}');return false" style="color:#7FE3A6">Tout afficher</a>` : ''}</div><div id="ss-gm-adm">${rows.map(x=>{ const a = !on || sel[x.k] === true; return `<div data-gm="${esc(ss_gmNorm(x.n))}" style="${q && ss_gmNorm(x.n).indexOf(q) < 0 ? 'display:none;' : ''}"><button type="button" onclick="ss_gmSel('${role}',${ck_a(x.k)})" style="width:100%;display:flex;justify-content:space-between;align-items:center;text-align:left;padding:9px 12px;margin:3px 0;border-radius:10px;font-size:14px;font-family:inherit;border:1px solid ${a ? '#2FBF71' : '#3a4540'};background:${a ? 'rgba(47,191,113,.14)' : 'transparent'};color:${a ? '#e8efeb' : '#8fa39a'}"><span>${a ? '✓ ' : ''}${esc(x.n)}</span><span style="font-size:12px;color:#8fa39a">${x.sl.map(y=>ss_fmt(y.q) + (SS_GM.slots[y.s].u === 'g' ? ' g' : ' pcs')).join(' · ')}</span></button></div>`; }).join('') || '<div class="ss-note">Aucun plat avec grammage pour ce poste.</div>'}</div></div>`;
}
function ss_admGram(){
  const tg = (t, f, a)=>`<button type="button" onclick="${f}" style="padding:7px 12px;border-radius:10px;font-size:13px;margin:3px 4px 3px 0;border:1px solid ${a ? '#2FBF71' : '#3a4540'};background:${a ? 'rgba(47,191,113,.18)' : 'transparent'};color:${a ? '#7FE3A6' : '#8fa39a'};font-family:inherit">${a ? '✓ ' : ''}${esc(t)}</button>`;
  const mg = (lab, k)=>`<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:8px"><span class="ss-lab">${esc(lab)}</span><input class="ss-inp" inputmode="decimal" style="width:90px;text-align:center" value="${ss_gmMg(k)}" onblur="ss_gmSetMg('${k}',this.value)"></div>`;
  return `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#8FC8FF"></span><b>Grammages affichés aux cuisiniers</b></div><div class="ss-note" style="margin:0 0 4px">Bouton « ⚖️ Grammages » du Chaud et du Sushi, lu dans les fiches techniques. La marge s’affiche sous chaque grammage (ex. 120 g · de 110 à 130 g).</div>${mg('Poulet · marge ± (g)', 'poulet')}${mg('Crevette L2 · marge ± (g)', 'crev')}${mg('Saumon · marge ± (g)', 'sal')}<div style="margin-top:10px">${tg('Afficher les nems (pièces)', "ss_gmTog('nem')", !!ss_gmCfg().nem)}${tg('Afficher les gyoza (pièces)', "ss_gmTog('gyo')", !!ss_gmCfg().gyo)}</div></div>`;
}
const ss_gBtn = ()=>{ if(!(['aide', 'wok', 'sushi'].indexOf(SS.view) >= 0 && SS.who)) return ''; return ss_nemBan(); };
/* ==================== MAGASINIER : inventaire par article (liste définie par l’admin) ====================
   ss_cfg.mag : { al:<jours d’alerte péremption>, items:{ <id>:{ n, u, g (groupe), s (sous-titre), d (a des dates), o (ordre), off } } }
   ss_<date>.mag : { <id>:{ q, d:[AAAA-MM-JJ], by, byN, at, day } }   (une valeur par article et par jour, enregistrée automatiquement)
   ss_mag : { cur:{<id>:{…dernière saisie}}, prev:{<id>:{…saisie d’un jour précédent}} } → « dernier inventaire » sans relire les anciens jours */
const ss_mgCfg = ()=>{ const c = ss_cfgNow().mag || {}; return { items:c.items || {}, al:c.al }; };
const ss_mgAl = ()=>{ const a = Number(ss_mgCfg().al); return isFinite(a) && a >= 0 && ss_mgCfg().al !== undefined && ss_mgCfg().al !== null ? a : 7; };
function ss_mgList(all){ const it = ss_mgCfg().items; return Object.keys(it).map(id=>Object.assign({ id }, it[id])).filter(x=>x && x.n && (all || !x.off)).sort((a, b)=>(Number(a.o) || 0) - (Number(b.o) || 0)); }
const ss_magNow = ()=>{ const o = ck_ob['ss_mag']; return o ? ck_deepMerge(JSON.parse(JSON.stringify(SS.mag || {})), o.data) : (SS.mag || {}); };
const ss_mgToday = (id)=>(((ss_doc(SS.date) || {}).mag || {})[id]) || null;
function ss_mgLast(id){ const m = ss_magNow(), c = (m.cur || {})[id], p = (m.prev || {})[id]; if(c && c.day !== SS.date) return c; return p || null; }
function ss_mgEffD(id){ const t = ss_mgToday(id), l = ss_mgLast(id), a = t && Array.isArray(t.d) ? t.d : (l && Array.isArray(l.d) ? l.d : []); return a.slice().sort(); }
const ss_mgIn = (n)=>n < 0 ? 'périmée depuis ' + (-n) + ' j' : n === 0 ? 'aujourd’hui' : n === 1 ? 'demain' : n <= 45 ? 'dans ' + n + ' jours' : 'dans ' + Math.round(n / 30) + ' mois';
function ss_mgSave(id, patch){
  const D = SS.date, who = SS.who || '', t = ss_mgToday(id) || {};
  const e = { q:patch.q !== undefined ? patch.q : (t.q === undefined ? null : t.q), d:patch.d !== undefined ? patch.d : ss_mgEffD(id), by:String(who), byN:ss_name(who), at:ck_nowIso(), day:D };
  ck_write('ss_' + D, { ssdate:D, mag:{ [id]:e } });
  if(D !== ck_service0()) return;
  const c = (ss_magNow().cur || {})[id], up = { cur:{ [id]:e } }; if(c && c.day !== D) up.prev = { [id]:c };
  ck_write('ss_mag', up);
}
function ss_mgPop(id){ SS.mgx = null; SS.mgd = SS.mgd === id ? null : id; ss_render(); }
function ss_mgPopClose(){ SS.mgx = null; SS.mgd = null; ss_render(); }
function ss_mgAddDate(id, v){ if(!/^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))) return; const d = ss_mgEffD(id); if(d.indexOf(v) < 0) d.push(v); d.sort(); ss_mgSave(id, { d }); ss_render(); }
function ss_mgDelDate(id, v){ ss_mgSave(id, { d:ss_mgEffD(id).filter(x=>x !== v) }); ss_render(); }
function ss_mgPlace(){
  const r = ss_root(), p = document.getElementById('ss-mgp'), b = r && SS.mgd ? r.querySelector('[data-mgb="' + String(SS.mgd).replace(/"/g, '') + '"]') : null; if(!p) return;
  if(!b){ p.style.top = '120px'; p.style.left = '8px'; return; }
  const rr = r.getBoundingClientRect(), br = b.getBoundingClientRect(), L = Math.max(6, Math.min(br.left - rr.left - 10, rr.width - p.offsetWidth - 6));
  p.style.top = (br.bottom - rr.top + 8) + 'px'; p.style.left = L + 'px'; const a = p.querySelector('.mg-arw'); if(a) a.style.left = Math.max(10, br.left - rr.left - L + 4) + 'px';
}
function ss_mgRmTap(id, d){ const k = id + '|' + d; if(SS.mgx === k){ SS.mgx = null; ss_mgDelDate(id, d); } else { SS.mgx = k; ss_render(); } }
function ss_mgPick(){ const i = document.getElementById('ss-mgdt'); if(!i) return; SS.mgp = true; setTimeout(()=>{ SS.mgp = false; }, 90000); try{ i.focus(); }catch(e){} try{ i.showPicker(); }catch(e){ try{ i.click(); }catch(e2){} } }
function ss_mgPopHtml(){
  const x = ss_mgList(true).find(z=>z.id === SS.mgd); if(!x){ SS.mgd = null; return ''; }
  const ds = ss_mgEffD(x.id), al = ss_mgAl(), w = ss_canWrite();
  const rows = ds.map(d=>{ const n = ss_dayDiff(d, SS.date), col = n < 0 ? 'var(--ss-rT)' : n <= al ? 'var(--ss-aT)' : 'var(--ss-mu)', arm = SS.mgx === x.id + '|' + d;
    return `<div class="mg-pr" ${w ? `onclick="ss_mgRmTap(${ck_a(x.id)},${ck_a(d)})"` : ''}><span style="font-weight:600;color:${n <= al ? col : 'inherit'}">${esc(ck_frDate(d))}</span>${arm ? '<span class="mg-dl mg-rm">✕ Retirer</span>' : `<span class="mg-dl" style="color:${col}">${esc(ss_mgIn(n))}</span>`}</div>`; }).join('');
  return `<div class="mg-bd" onclick="SS.mgx=null;ss_mgPopClose()"></div><div id="ss-mgp" class="mg-pop"><div class="mg-arw"></div><div class="mg-pt">${esc(x.n)} · péremptions</div>${rows || '<div class="ss-note" style="margin:0 0 6px">Aucune date saisie.</div>'}${w ? `<div class="mg-add" onclick="ss_mgPick()">＋ ajouter une date</div><input type="date" id="ss-mgdt" tabindex="-1" aria-hidden="true" style="position:absolute;left:0;bottom:0;width:1px;height:1px;opacity:0;border:0;padding:0" onchange="SS.mgp=false;ss_mgAddDate(${ck_a(x.id)},this.value)" onblur="SS.mgp=false">` : ''}</div>`;
}
function ss_mgRow(x, ind){
  const t = ss_mgToday(x.id), has = !!t && t.q !== null && t.q !== undefined, L = ss_mgLast(x.id), u = x.u || 'pcs', hasL = !!L && L.q !== null && L.q !== undefined;
  let nm = esc(x.n);
  if(x.d){ const ds = ss_mgEffD(x.id), m = ds.length ? Math.min.apply(null, ds.map(d=>ss_dayDiff(d, SS.date))) : null, st = m === null ? 'dt' : m < 0 ? 'ex' : m <= ss_mgAl() ? 'wa' : 'dt'; nm = `<span class="mg-nm ${st}" data-mgb="${esc(x.id)}" onclick="ss_mgPop(${ck_a(x.id)})">${esc(x.n)}</span>${st === 'ex' ? ' <span class="mg-xp ex">⚠ Périmé</span>' : st === 'wa' ? ` <span class="mg-xp wa">⏰ ${m === 0 ? 'auj.' : m + ' j'}</span>` : ''}`; }
  const old = hasL && String(L.day || String(L.at || '').slice(0, 10)) < ck_addDays(ck_service0(), -2), zero = hasL && L.q <= 0;
  const lastH = hasL ? `<b style="font-size:14px;font-weight:500">${esc(ss_fmt(L.q))} ${esc(u)}</b>${zero ? ' <span style="background:var(--ss-rB);color:var(--ss-rT);padding:0 6px;border-radius:8px;font-size:10px">épuisé</span>' : ''}<div class="mg-by ${old ? 'old' : ''}">${esc(L.byN || '')}${L.byN ? ' · ' : ''}${esc(rst_dl(L.at))}</div>` : '<span style="color:var(--ss-pre)">—</span>';
  return `<div class="mg-n ${ind ? 'in' : ''}">${nm}</div><div class="mg-c"><div class="mg-v"><input class="mg-i" type="text" inputmode="decimal" autocomplete="off" data-k="mg|${esc(x.id)}|q" value="${has ? esc(ss_fmt(t.q)) : ''}" placeholder="—" onfocus="this.select()" onblur="ss_blur(this)"><span class="mg-u">${esc(u)}</span></div>${has ? `<div class="mg-by">${esc(t.byN || '')}${t.byN ? ' · ' : ''}${esc(rst_dl(t.at))}</div>` : ''}${ss_mgThHtml(x, has ? t.q : null)}</div><div class="mg-c">${lastH}</div>`;
}
function ss_mgThHtml(x, q){   // boissons : théorique sous le comptage, visible par l'admin seulement (vert = égal, orange = il en manque, rouge = en trop)
  if(!ss_isAdm() || !ss_mgCan(x)) return ''; let R = null; try{ R = ss_mgRep(x); }catch(e){ return ''; }
  if(q === null || q === undefined){ if(!R) return ''; return `<div class="mg-th" style="color:var(--ss-mu)">${esc(ss_fmt(R.T.th))} théo</div>`; }
  if(!R || !R.E) return '<div class="mg-th" style="color:var(--ss-mu)">point de départ</div>';
  const th = R.E.th, c = Number(q), col = c === th ? 'var(--ss-gT)' : th > c ? 'var(--ss-aT)' : 'var(--ss-rT)', bg = c === th ? 'var(--ss-gB)' : th > c ? 'var(--ss-aB)' : 'var(--ss-rB)';
  return `<div class="mg-th" style="color:${col};background:${bg}">${esc(ss_fmt(th))} théo</div>`;
}
function ss_mgTable(){
  const L = ss_mgList(false);
  if(!L.length) return `<div class="ss-empty">${ss_isAdm() ? 'Aucun article. Ajoute-les dans Réglages › Articles du magasinier.' : 'La liste des articles n’est pas encore définie.<br>Demande à l’administrateur.'}</div>`;
  const grp = [], idx = {}; L.forEach(x=>{ const g = x.g || ''; if(!(g in idx)){ idx[g] = grp.length; grp.push({ g, l:[] }); } grp[idx[g]].l.push(x); });
  let h = '<div class="mg-grid"><div class="mg-h">Articles</div><div class="mg-h">À inventorier</div><div class="mg-h">Dernier inventaire</div>';
  grp.forEach(G=>{ if(G.g) h += `<div class="mg-g">${esc(G.g)}</div>`; let ls = ''; G.l.forEach(x=>{ const sb = x.s || ''; if(sb !== ls){ ls = sb; if(sb) h += `<div class="mg-s">${esc(sb)}</div>`; } h += ss_mgRow(x, !!(G.g || sb)); }); });
  return h + '</div>';
}
function ss_mgAlerts(){
  const al = ss_mgAl(), out = [];
  ss_mgList(false).forEach(x=>{ if(!x.d) return; const ds = ss_mgEffD(x.id); if(!ds.length) return; const n = ss_dayDiff(ds[0], SS.date); if(n <= al) out.push({ n:x.n, d:ds[0], k:n }); });
  if(!out.length) return ''; out.sort((a, b)=>a.k - b.k);
  return `<div class="ss-ban ${out.some(o=>o.k < 0) ? 'er' : 'wa'}">${out.slice(0, 4).map(o=>`${o.k < 0 ? '⚠' : '⏰'} ${esc(o.n)} : ${o.k < 0 ? 'périmée depuis le' : 'péremption'} ${esc(ck_frDate(o.d))} (${esc(ss_mgIn(o.k))})`).join('<br>')}${out.length > 4 ? '<br>+ ' + (out.length - 4) + ' autre(s)' : ''}</div>`;
}
function ss_magHtml(){
  ss_mgEnsure(); const L = ss_mgList(false), n = L.filter(x=>{ const t = ss_mgToday(x.id); return t && t.q !== null && t.q !== undefined; }).length;
  return ss_top('Magasinier', ck_frDate(SS.date), ss_isAdm() ? "SS.who=null;SS.view='';ss_render()" : '') + ss_ban() + ss_mgBuyCards() + (L.length ? `<div class="ss-note" style="margin:0 2px 8px">${n} article${n > 1 ? 's' : ''} sur ${L.length} compté${n > 1 ? 's' : ''}</div>` : '') + ss_mgTable() + ss_mgLossHtml();
}
function ss_admMag(){
  ss_mgEnsure(); const al = ss_mgAl(), pairs = [];
  ss_mgList(false).forEach(x=>{ if(x.d) ss_mgEffD(x.id).forEach(d=>pairs.push({ n:x.n, d, k:ss_dayDiff(d, SS.date) })); });
  pairs.sort((a, b)=>a.k - b.k || String(a.n).localeCompare(String(b.n)));
  const lines = pairs.slice(0, 30).map(p=>{ const col = p.k < 0 ? 'var(--ss-rT)' : p.k <= al ? 'var(--ss-aT)' : 'var(--ss-mu)'; return `<div class="ss-kv" style="align-items:center"><span>${esc(p.n)} · ${esc(ck_frDate(p.d))}</span><span style="color:${col};font-size:12.5px">${esc(ss_mgIn(p.k))}</span></div>`; }).join('');
  return `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FFCB66"></span><b>Réserve · à utiliser en premier</b></div>${lines || '<div class="ss-note" style="margin:0">Aucune date de péremption saisie.</div>'}${pairs.length > 30 ? `<div class="ss-note">+ ${pairs.length - 30} autre(s) date(s)</div>` : ''}</div>` + ss_admMgBoissons() + ss_mgBuyCards() + '<div class="ss-note" style="margin:0 2px 8px">Inventaire du ' + esc(ck_frDate(SS.date)) + ' · tu peux saisir ou corriger ici.</div>' + ss_mgTable() + ss_mgLossHtml();
}
/* ---- admin : liste des articles du magasinier ---- */
function ss_mgSet(id, f, v){ v = String(v || '').trim(); if(f === 'n' && !v) return ss_render(); ck_write('ss_cfg', { mag:{ items:{ [id]:{ [f]:v } } } }); ss_render(); }
function ss_mgTog(id, f){ const x = (ss_mgCfg().items || {})[id] || {}; ck_write('ss_cfg', { mag:{ items:{ [id]:{ [f]:!x[f] } } } }); ss_render(); }
function ss_mgSetAl(v){ const n = ck_num(v); if(n === null || n < 0 || n > 365) return ss_render(); ck_write('ss_cfg', { mag:{ al:Math.round(n) } }); ss_render(); }
function ss_mgMove(id, dir){ const L = ss_mgList(true), i = L.findIndex(x=>x.id === id), j = i + dir; if(i < 0 || j < 0 || j >= L.length) return; const t = L[i]; L[i] = L[j]; L[j] = t; const items = {}; L.forEach((x, k)=>{ items[x.id] = { o:k + 1 }; }); ck_write('ss_cfg', { mag:{ items } }); ss_render(); }
function ss_mgAddItem(){
  const a = SS.mgAdd || {}, n = String(a.n || '').trim(); if(!n){ SS.err = 'Saisis le nom de l’article.'; return ss_render(); } SS.err = '';
  const L = ss_mgList(true), o = L.reduce((m, x)=>Math.max(m, Number(x.o) || 0), 0) + 1, id = 'm' + Date.now().toString(36);
  ck_write('ss_cfg', { mag:{ items:{ [id]:{ n, u:String(a.u || '').trim() || 'pcs', g:String(a.g || '').trim(), s:String(a.s || '').trim(), d:!!a.d, o, off:false } } } });
  SS.mgAdd = { n:'', u:'', g:a.g || '', s:a.s || '', d:false }; ss_render();
}
/* ---- boissons (canettes et eau) : suivies par le magasinier, sans passer par Resto Pro pour le stock
   article du magasinier lié à un article « can » de la cuisine : x.can = id de l’article (nom dans Dépenses + produits Resto Pro consommés)
   stock théorique = dernier comptage + achats VALIDÉS (heure de l’achat) − ventes Resto Pro après l’heure du comptage − pertes ; écart = compté − théorique (vu par l’admin seulement)
   ss_mgb : { v:{ <id du mouvement Dépenses>:{ ok, q, q0, d, hm, it, by, byN, at, qv } } } · ss_<date>.mgl : { <id>:{ it, q, n, at, by, byN, del } } */
const ss_mgbNow = ()=>{ const o = ck_ob['ss_mgb']; return o ? ck_deepMerge(JSON.parse(JSON.stringify(SS.mgb || {})), o.data) : (SS.mgb || {}); };
const ss_mgCan = (x)=>x && x.can ? (ss_cans().find(i=>i.id === x.can) || null) : null;
const ss_mgCanList = ()=>ss_mgList(false).filter(x=>ss_mgCan(x));
function ss_mgT(d, hm, dflt){ const m = /^(\d{1,2}):(\d{2})/.exec(String(hm || '')) || /^(\d{1,2}):(\d{2})/.exec(dflt), h = Number(m[1]), c = ss_cut(), cut = isNaN(c) ? 5 : c, t = new Date(d + 'T' + String(h).padStart(2, '0') + ':' + m[2] + ':00').getTime(); return h < cut ? t + 864e5 : t; }
function ss_mgEnsure(){
  const L = ss_mgCanList(); if(!L.length || !SS.date) return; const m = ss_magNow(); let mn = SS.date;
  L.forEach(x=>{ [(m.cur || {})[x.id], (m.prev || {})[x.id]].forEach(e=>{ if(e && e.day && e.day < mn) mn = e.day; }); });
  const cap = ck_addDays(SS.date, -14); if(mn < cap) mn = cap; const key = SS.date + '|' + mn; if(SS.mgFor === key) return; SS.mgFor = key;
  if(mn >= SS.date){ SS.mgH = { buys:[], rp:{} }; return; }
  (async()=>{
    try{
      const sn = await db.collection('depenses_mouvements').where('date', '>=', mn).where('date', '<', SS.date).get(), buys = []; sn.forEach(x=>buys.push(Object.assign({ _id:x.id }, x.data() || {})));
      const rp = {}, ds = []; for(let d = mn; d < SS.date; d = ck_addDays(d, 1)) ds.push(d);
      await Promise.all(ds.map(async d=>{ const q = await db.collection('restopro_jours').doc(d).get(); rp[d] = q.exists ? stk_parEnvoi(q.data() || {}) : null; }));
      if(SS.mgFor === key){ SS.mgH = { buys, rp }; ss_refresh(); }
    }catch(e){ console.warn('ss mag hist', e); }
  })();
}
function ss_mgBuyAll(){
  const H = SS.mgH || {}, seen = {}, mv = [], bv = ss_mgbNow().v || {}, out = [];
  (SS.buy || []).concat(H.buys || []).forEach(m=>{ if(!m._id || seen[m._id]) return; seen[m._id] = 1; mv.push(m); });
  ss_mgCanList().forEach(x=>{ const nm = String(ss_mgCan(x).dep || '').trim().toLowerCase(); if(!nm) return;
    mv.forEach(m=>{ if(m.type !== 'Achat' || String(m.articleNom || '').trim().toLowerCase() !== nm) return; const v = bv[m._id] || {};
      out.push({ id:m._id, x, d:m.date || '', hm:/^\d{1,2}:\d{2}/.test(String(m.heure || '')) ? String(m.heure).slice(0, 5).padStart(5, '0') : '', ts:ss_mgT(m.date, m.heure, '23:59'), q:Number(m.quantite) || 0, f:String(m.fournisseur || ''), st:v.ok === true ? 'ok' : v.ok === false ? 'no' : 'wait', v }); }); });
  return out.sort((a, b)=>a.ts - b.ts);
}
function ss_mgCnt(id){ const m = ss_magNow(), ok = (e)=>e && e.q !== null && e.q !== undefined && e.at ? e : null, c = ok((m.cur || {})[id]), p = ok((m.prev || {})[id]); return { c, p, ref:c ? (c.day === SS.date && p ? Date.parse(p.at) : Date.parse(c.at)) : null }; }
function ss_mgLossAll(){ const out = []; [ck_addDays(SS.date, -1), SS.date].forEach(d=>{ const L = (ss_doc(d) || {}).mgl || {}; Object.keys(L).forEach(k=>{ const l = L[k]; if(l && !l.del && l.it) out.push({ id:k, d, it:l.it, q:Number(l.q) || 0, n:l.n || '', at:l.at, ts:Date.parse(l.at) || 0, byN:l.byN || '' }); }); }); return out.sort((a, b)=>a.ts - b.ts); }
function ss_mgSales(it, t0, t1){
  const list = stk_rpList(it).map(l=>({ k:rp_normName(l.n), q:Number(l.q) > 0 ? Number(l.q) : 1 })); if(!list.length) return 0; let t = 0;
  const days = Object.assign({}, (SS.mgH || {}).rp || {}); days[SS.date] = SS.rp;
  Object.keys(days).forEach(d=>{ const r = days[d]; if(!r) return; (r.tickets || []).forEach(tk=>{ const ts = ss_mgT(d, tk.h, '12:00'); if(!(ts > t0 && ts <= t1)) return; (Array.isArray(tk.l) ? tk.l : []).forEach(l=>{ if(l.p && String(l.p) !== String(l.i)) return; const m = list.find(z=>z.k === rp_normName(l.n)); if(m) t += (Number(l.q) || 0) * m.q; }); }); });
  return ck_r(t);
}
function ss_mgTheo(x, base, t1){
  const t0 = Date.parse(base.at), q = Number(base.q) || 0;
  const a = ck_r(ss_mgBuyAll().filter(b=>b.x.id === x.id && b.st !== 'no' && b.ts > t0 && b.ts <= t1).reduce((n, b)=>n + (b.st === 'ok' ? Number(b.v.q) || 0 : b.v.qv !== undefined && b.v.qv !== null ? Number(b.v.qv) || 0 : Number(b.q) || 0), 0));
  const v = ss_mgSales(ss_mgCan(x), t0, t1), p = ck_r(ss_mgLossAll().filter(l=>l.it === x.id && l.ts > t0 && l.ts <= t1).reduce((n, l)=>n + l.q, 0));
  return { l:q, a, v, p, th:ck_r(q + a - v - p) };
}
function ss_mgRep(x){
  const K = ss_mgCnt(x.id); if(!K.c) return null; const now = Date.now(), T = ss_mgTheo(x, K.c, now); let E = null;
  if(K.p){ const t2 = ss_mgTheo(x, K.p, Date.parse(K.c.at)); E = { th:t2.th, e:ck_r(Number(K.c.q) - t2.th) }; }
  return { c:K.c, T, E };
}
function ss_mgbSet(id, ok){
  ss_syncInputs(); const b = ss_mgBuyAll().concat(ss_gaBuys(), ss_avBuys(), ss_vhBuys()).find(z=>z.id === id); if(!b) return; const q = b.v.qv !== undefined && b.v.qv !== null ? b.v.qv : b.q;
  ck_write('ss_mgb', { v:{ [id]:ok === null ? { ok:null, cor:null } : { ok, q:ok ? q : 0, q0:b.q, d:b.d, hm:b.hm, it:b.x.id, vd:SS.date, by:String(SS.who), byN:ss_name(SS.who), at:ck_nowIso(), cor:null } } }); SS.dirty = true; setTimeout(ss_render, 50);
}
function ss_mgBuyCards(){
  const all = ss_mgBuyAll().filter(b=>{ const K = ss_mgCnt(b.x.id); return K.c && b.ts > K.ref; }), pend = all.filter(b=>b.st === 'wait'), done = all.filter(b=>b.st !== 'wait').slice(-6).reverse(); let h = '';
  pend.forEach(b=>{ const has = b.v.qv !== undefined && b.v.qv !== null;
    h += `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><span class="ss-ttl" style="font-size:16px">${esc(b.x.n)}</span><span class="ss-chip c-a">reçu automatiquement</span></div><div class="ss-note">Acheté${b.hm ? ' à ' + esc(b.hm) : ''}${b.d !== SS.date ? ' le ' + esc(ck_frDate(b.d)) : ''}${b.f ? ' · ' + esc(b.f) : ''} · Dépenses : ${esc(ss_fmt(b.q))} pcs. Compté automatiquement dans le bilan à l’heure de l’achat, non confirmé par toi. Corrige le chiffre si besoin, puis ✓ Reçu (ou ✗ Refuser si rien n’est arrivé).</div><div class="ss-row"><span class="ss-lab">Quantité reçue</span><div class="ss-fld"><input type="text" inputmode="decimal" autocomplete="off" class="${has ? '' : 'pre'}" data-k="mgb|${esc(b.id)}|qv" data-def="${esc(ss_fmt(b.q))}" value="${esc(ss_fmt(has ? b.v.qv : b.q))}" onfocus="this.select()" onblur="ss_blur(this)"><span class="u">pcs</span></div></div><div class="ss-two" style="margin-top:8px"><button class="ss-cta" onclick="ss_mgbSet(${ck_a(b.id)},true)">✓ Reçu</button><button class="ss-cta red" onclick="ss_mgbSet(${ck_a(b.id)},false)">✗ Refuser</button></div></div>`; });
  if(done.length) h += `<div class="ss-card" style="padding:10px 14px"><div class="ss-note" style="margin:0 0 6px">Achats traités</div>` + done.map(b=>`<div class="ss-kv" style="align-items:center"><span>${esc(b.x.n)} · ${esc(b.hm || ck_frDate(b.d))} · ${b.st === 'ok' ? 'reçu ' + esc(ss_fmt(b.v.q)) : 'refusé ' + esc(ss_fmt(b.q))} pcs</span>${ss_isAdm() ? `<button class="ss-bt" style="height:30px;font-size:12px;flex:none" onclick="ss_mgbSet(${ck_a(b.id)},null)">Remettre à valider</button>` : ''}</div>`).join('') + '</div>';
  return h;
}
function ss_mgLossAdd(){
  const A = SS.mgL || {}, q = ck_num(A.q), x = ss_mgCanList().find(z=>z.id === A.it);
  if(!x || q === null || !(q > 0)){ SS.err = 'Choisis la boisson et saisis la quantité perdue.'; return ss_render(); } SS.err = '';
  const D = SS.date, id = 'l' + Date.now().toString(36);
  ck_write('ss_' + D, { ssdate:D, mgl:{ [id]:{ it:x.id, q, n:String(A.n || '').trim(), at:ck_nowIso(), by:String(SS.who || ''), byN:ss_name(SS.who) } } });
  SS.mgL = { it:'', q:'', n:'' }; SS.mgLo = false; ss_render();
}
function ss_mgLossDel(id, d){ ck_write('ss_' + d, { ssdate:d, mgl:{ [id]:{ del:true } } }); ss_render(); }
function ss_mgLossHtml(){
  const cans = ss_mgCanList(); if(!cans.length) return '';
  const A = SS.mgL || (SS.mgL = { it:'', q:'', n:'' }), L = ss_mgLossAll().filter(l=>l.d === SS.date), nmOf = (id)=>((cans.find(z=>z.id === id)) || {}).n || '';
  let h = `<div class="ss-card" style="margin-top:12px"><div class="ss-sh"><span class="ss-dot" style="background:#FF9A8C"></span><b>Pertes</b></div>` + (L.length ? L.map(l=>`<div class="ss-kv" style="align-items:center"><span>${esc(nmOf(l.it))} · ${esc(ss_fmt(l.q))} pcs · ${esc(ck_hm(l.at))}${l.n ? ' · ' + esc(l.n) : ''}</span>${ss_isAdm() ? `<button class="ss-bt" style="height:30px;font-size:12px;flex:none" onclick="ss_mgLossDel(${ck_a(l.id)},${ck_a(l.d)})">✕</button>` : ''}</div>`).join('') : '<div class="ss-note" style="margin:0 0 6px">Aucune perte aujourd’hui.</div>');
  if(SS.mgLo) h += `<select class="ss-inp" onchange="SS.mgL.it=this.value;SS.err=''" style="margin-top:6px"><option value="">Quelle boisson ?</option>${cans.map(x=>`<option value="${esc(x.id)}" ${A.it === x.id ? 'selected' : ''}>${esc(x.n)}</option>`).join('')}</select><div style="display:flex;gap:6px;margin-top:6px"><input class="ss-inp" inputmode="decimal" placeholder="Pièces" value="${esc(A.q)}" oninput="SS.mgL.q=this.value;SS.err=''" style="width:96px;flex:none"><input class="ss-inp" placeholder="Motif (facultatif)" value="${esc(A.n)}" oninput="SS.mgL.n=this.value" style="flex:1;min-width:0"></div><button class="ss-cta" style="margin-top:8px" onclick="ss_mgLossAdd()">Enregistrer la perte</button><button class="ss-bt" style="margin-top:6px" onclick="SS.mgLo=false;SS.err='';ss_render()">Annuler</button>`;
  else h += `<button class="ss-bt" style="margin-top:6px" onclick="SS.mgLo=true;ss_render()">＋ Perte</button>`;
  return h + '</div>';
}
function ss_admMgBoissons(){
  const L = ss_mgCanList(); if(!L.length) return '';
  if(SS.date !== ck_service0()) return '<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#7FE3A6"></span><b>Boissons · stock théorique</b></div><div class="ss-note" style="margin:0">Affiché pour la date du jour seulement.</div></div>';
  const pill = (e)=>`<span class="ss-chip ${e === 0 ? 'c-g' : e < 0 ? 'c-r' : 'c-a'}">${e > 0 ? '+' : e < 0 ? '−' : ''}${esc(ss_fmt(Math.abs(e)))}</span>`;
  const rows = L.map(x=>{ const R = ss_mgRep(x), top = (r)=>`<div style="padding:12px 0;border-top:1px solid var(--ss-ln2)"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><b style="font-size:15px">${esc(x.n)}</b>${r}</div>`;
    if(!R) return top('<span class="ss-note" style="margin:0">pas encore compté</span>') + '</div>';
    const T = R.T; return top(R.E ? pill(R.E.e) : '<span class="ss-note" style="margin:0">point de départ</span>') + `<div class="ss-note" style="margin:4px 0 0">Maintenant : ${esc(ss_fmt(T.l))} (compté ${esc(ck_hm(R.c.at))}) + ${esc(ss_fmt(T.a))} − ${esc(ss_fmt(T.v))} − ${esc(ss_fmt(T.p))} = <b>${esc(ss_fmt(T.th))}</b> théorique</div>` + (R.E ? `<div class="ss-note" style="margin:2px 0 0">Dernier comptage : compté <b>${esc(ss_fmt(R.c.q))}</b> · théorique <b>${esc(ss_fmt(R.E.th))}</b></div>` : '') + '</div>'; }).join('');
  return `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#7FE3A6"></span><b>Boissons · stock théorique</b></div><div class="ss-note" style="margin:0 0 4px">Théorique = dernier comptage + achats validés − ventes Resto Pro − pertes, depuis l’heure du comptage. Le premier comptage est le point de départ. Seul toi vois les écarts.</div>${rows}</div>`;
}
function ss_mgAddCans(){
  const used = {}; ss_mgList(true).forEach(x=>{ if(x.can) used[x.can] = 1; }); const items = {}; let o = ss_mgList(true).reduce((m, x)=>Math.max(m, Number(x.o) || 0), 0);
  ss_cans().forEach(it=>{ if(used[it.id]) return; o++; items['mc' + String(it.id).replace(/[^a-zA-Z0-9]/g, '')] = { n:String(it.n).trim(), u:'pcs', g:'BOISSONS', s:'', d:false, o, off:false, can:it.id }; });
  if(Object.keys(items).length) ck_write('ss_cfg', { mag:{ items } }); ss_render();
}
/* ---- ajout d'une boisson depuis Dépenses + Resto Pro (crée l'article « can » du module Stock puis l'article du magasinier lié) */
function ss_mgBoissonNames(){
  const set = {}; stk_boissons().forEach(n=>{ set[n] = 1; });
  (SS.buy || []).concat(((SS.mgH || {}).buys) || []).forEach(m=>{ if(m && m.type === 'Achat' && m.articleNom) set[String(m.articleNom).trim()] = 1; });
  return Object.keys(set).sort((a, b)=>a.localeCompare(b, 'fr'));
}
function ss_mgbOpen(){ SS.mgB = { open:true, dep:'', rp:{}, q:'' }; ss_render(); }
function ss_mgbX(){ SS.mgB = null; SS.err = ''; ss_render(); }
function ss_mgbDep(v){ const B = SS.mgB; if(!B) return; B.dep = String(v || '').trim(); B.rp = {}; const it = ss_cans().find(i=>String(i.dep || '').trim().toLowerCase() === B.dep.toLowerCase()); if(it) stk_rpList(it).forEach(l=>{ B.rp[l.n] = 1; }); SS.err = ''; ss_render(); }
function ss_mgbTog(n){ const B = SS.mgB; if(!B) return; if(B.rp[n]) delete B.rp[n]; else B.rp[n] = 1; ss_render(); }
function ss_mgbOk(){
  const B = SS.mgB; if(!B) return; const dep = String(B.dep || '').trim(), names = Object.keys(B.rp);
  if(!dep){ SS.err = 'Choisis l’article de Dépenses.'; return ss_render(); }
  if(!names.length){ SS.err = 'Coche au moins un produit Resto Pro.'; return ss_render(); }
  ss_imp(true);
  let it = ss_cans().find(x=>String(x.dep || '').trim().toLowerCase() === dep.toLowerCase());
  const old = it ? stk_rpList(it) : [], keep = old.filter(l=>B.rp[l.n]), have = {}; keep.forEach(l=>{ have[l.n] = 1; });
  const rp = keep.concat(names.filter(n=>!have[n]).map(n=>({ n, q:1 })));
  if(!it) it = { id:'s' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4), n:dep, k:'can', dep, seuil:0 };
  ck_write('ss_cfg', { cans:{ [it.id]:{ n:it.n, dep:it.dep || dep, rp, seuil:Number(it.seuil) || 0 } } });
  const used = ss_mgList(true).some(x=>x.can === it.id);
  if(!used){ const o = ss_mgList(true).reduce((m, x)=>Math.max(m, Number(x.o) || 0), 0) + 1; ck_write('ss_cfg', { mag:{ items:{ ['mc' + String(it.id).replace(/[^a-zA-Z0-9]/g, '')]:{ n:String(it.n).trim(), u:'pcs', g:'BOISSONS', s:'', d:false, o, off:false, can:it.id } } } }); }
  SS.mgB = null; SS.err = ''; ss_render();
}
function ss_admMgBoissonAdd(){
  const B = SS.mgB, head = `<div class="ss-sh"><span class="ss-dot" style="background:#7FE3A6"></span><b>Boissons du magasinier</b></div>`;
  if(!B) return `<div class="ss-card">${head}<div class="ss-note" style="margin:0 0 10px">Relie une boisson à Dépenses (achats) et à Resto Pro (ventes, menus compris). Chaque vente retire 1 boisson.</div><button class="ss-cta" onclick="ss_mgbOpen()">+ Boisson depuis Dépenses / Resto Pro</button></div>`;
  const deps = ss_mgBoissonNames(), all = ss_rpNames(), q = rp_normName(B.q), shown = all.filter(n=>!q || rp_normName(n).indexOf(q) >= 0 || B.rp[n]);
  return `<div class="ss-card">${head}<span class="ss-lab">1 · Article acheté dans Dépenses</span><select class="ss-inp" onchange="ss_mgbDep(this.value)"><option value="">Choisir…</option>${deps.map(n=>`<option value="${esc(n)}" ${B.dep === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`
    + (B.dep ? `<span class="ss-lab" style="margin-top:12px;display:block">2 · Produits Resto Pro qui en consomment 1 (coche tous, menus compris)</span><input class="ss-inp" placeholder="Rechercher un produit…" value="${esc(B.q)}" oninput="SS.mgB.q=this.value" onchange="ss_render()"><div style="max-height:260px;overflow:auto;margin-top:6px">${shown.length ? shown.map(n=>`<button type="button" onclick="ss_mgbTog(${ck_a(n)})" style="display:flex;width:100%;text-align:left;gap:10px;align-items:center;padding:9px 6px;border:0;border-top:1px solid var(--ss-ln2);background:transparent;color:inherit;font-family:inherit;font-size:14px"><span style="width:20px;height:20px;border-radius:6px;border:1px solid ${B.rp[n] ? '#2FBF71' : 'var(--ss-ln3)'};background:${B.rp[n] ? 'rgba(47,191,113,.25)' : 'transparent'};display:inline-flex;align-items:center;justify-content:center;flex:none">${B.rp[n] ? '✓' : ''}</span>${esc(n)}</button>`).join('') : '<div class="ss-note">Aucun produit Resto Pro trouvé.</div>'}</div><div class="ss-note" style="margin:8px 0 0">${Object.keys(B.rp).length} produit(s) coché(s).</div>` : '')
    + (SS.err ? `<div class="ss-banner ss-ban wa" style="margin-top:8px">${esc(SS.err)}</div>` : '') + `<div class="ss-two" style="margin-top:10px"><button class="ss-cta" onclick="ss_mgbOk()">Ajouter la boisson</button><button class="ss-cta alt" onclick="ss_mgbX()">Annuler</button></div></div>`;
}
/* ==================== INVENTAIRE DE LA CUISINE + ONGLET STOCK ====================
   ss_cfg.inv.items : { <id>:{ n, u, g, p:'Aide'|'Wok'|'Sushi', d (dates de péremption), o, off } } · comptages : ss_<date>.inv[id] et ss_iv { cur:{id}, prev:{id} } (même logique que le magasinier)
   onglet Stock : lecture seule, valeurs réelles (pesées de fin de service, inventaires cuisine et magasin) ; la saisie (qui, quand) s'affiche dans une bulle au toucher */
const ss_ivCfg = ()=>(ss_cfgNow().inv || {}).items || {};
function ss_ivList(P, all){ const it = ss_ivCfg(); return Object.keys(it).map(id=>Object.assign({ id }, it[id])).filter(x=>x && x.n && (all || !x.off) && (!P || x.p === P)).sort((a, b)=>(Number(a.o) || 0) - (Number(b.o) || 0)); }
const ss_ivNow = ()=>{ const o = ck_ob['ss_iv']; return o ? ck_deepMerge(JSON.parse(JSON.stringify(SS.iv || {})), o.data) : (SS.iv || {}); };
const ss_ivToday = (id)=>{ const doc = ss_doc(SS.date) || {}, S = ss_svcCur(); if(S && doc.invS) return ((doc.invS[S] || {})[id]) || null; const e = ((doc.inv || {})[id]) || null; return S && e && e.svc && e.svc !== S ? null : e; };   // inventaire = fin de service : un comptage par service (invS.m / invS.s)
function ss_ivLast(id){ if(ss_svcCur() === 's'){ const am = (((ss_doc(SS.date) || {}).invS || {}).m || {})[id]; if(am && am.q !== null && am.q !== undefined) return am; } const m = ss_ivNow(), c = (m.cur || {})[id], p = (m.prev || {})[id]; if(c && c.day !== SS.date) return c; return p || null; }
function ss_ivEffD(id){ const t = ss_ivToday(id), l = ss_ivLast(id), a = t && Array.isArray(t.d) ? t.d : (l && Array.isArray(l.d) ? l.d : []); return a.slice().sort(); }
function ss_ivCur(id){ const t = ss_ivToday(id); return t && t.q !== null && t.q !== undefined ? t : ss_ivLast(id); }
function ss_ivSave(id, patch){
  const D = SS.date, who = SS.who || '', t = ss_ivToday(id) || {};
  const e = { q:patch.q !== undefined ? patch.q : (t.q === undefined ? null : t.q), d:patch.d !== undefined ? patch.d : ss_ivEffD(id), by:String(who), byN:ss_name(who), at:ck_nowIso(), day:D }, S = ss_svcCur(); if(S) e.svc = S;
  ck_write('ss_' + D, S ? { ssdate:D, inv:{ [id]:e }, invS:{ [S]:{ [id]:e } } } : { ssdate:D, inv:{ [id]:e } });
  if(D !== ck_service0()) return;
  const c = (ss_ivNow().cur || {})[id], up = { cur:{ [id]:e } }; if(c && c.day !== D) up.prev = { [id]:c };
  ck_write('ss_iv', up);
}
function ss_ivPop(id){ SS.ivx = null; SS.ivd = SS.ivd === id ? null : id; ss_render(); }
function ss_ivPopClose(){ SS.ivx = null; SS.ivd = null; ss_render(); }
function ss_ivAddDate(id, v){ if(!/^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))) return; const d = ss_ivEffD(id); if(d.indexOf(v) < 0) d.push(v); d.sort(); ss_ivSave(id, { d }); ss_render(); }
function ss_ivDelDate(id, v){ ss_ivSave(id, { d:ss_ivEffD(id).filter(x=>x !== v) }); ss_render(); }
function ss_ivRmTap(id, d){ const k = id + '|' + d; if(SS.ivx === k){ SS.ivx = null; ss_ivDelDate(id, d); } else { SS.ivx = k; ss_render(); } }
function ss_ivPick(){ const i = document.getElementById('ss-ivdt'); if(!i) return; SS.mgp = true; setTimeout(()=>{ SS.mgp = false; }, 90000); try{ i.focus(); }catch(e){} try{ i.showPicker(); }catch(e){ try{ i.click(); }catch(e2){} } }
function ss_ivPopHtml(){
  const x = ss_ivList('', true).find(z=>z.id === SS.ivd); if(!x){ SS.ivd = null; return ''; }
  const ds = ss_ivEffD(x.id), al = ss_mgAl(), w = ss_canWrite();
  const rows = ds.map(d=>{ const n = ss_dayDiff(d, SS.date), col = n < 0 ? 'var(--ss-rT)' : n <= al ? 'var(--ss-aT)' : 'var(--ss-mu)', arm = SS.ivx === x.id + '|' + d;
    return `<div class="mg-pr" ${w ? `onclick="ss_ivRmTap(${ck_a(x.id)},${ck_a(d)})"` : ''}><span style="font-weight:600;color:${n <= al ? col : 'inherit'}">${esc(ck_frDate(d))}</span>${arm ? '<span class="mg-dl mg-rm">✕ Retirer</span>' : `<span class="mg-dl" style="color:${col}">${esc(ss_mgIn(n))}</span>`}</div>`; }).join('');
  return `<div class="mg-bd" onclick="SS.ivx=null;ss_ivPopClose()"></div><div id="ss-ivp" class="mg-pop"><div class="mg-arw"></div><div class="mg-pt">${esc(x.n)} · péremptions</div>${rows || '<div class="ss-note" style="margin:0 0 6px">Aucune date saisie.</div>'}${w ? `<div class="mg-add" onclick="ss_ivPick()">＋ ajouter une date</div><input type="date" id="ss-ivdt" tabindex="-1" aria-hidden="true" style="position:absolute;left:0;bottom:0;width:1px;height:1px;opacity:0;border:0;padding:0" onchange="SS.mgp=false;ss_ivAddDate(${ck_a(x.id)},this.value)" onblur="SS.mgp=false">` : ''}</div>`;
}
function ss_ivPlace(){
  const r = ss_root(), p = document.getElementById('ss-ivp'), b = r && SS.ivd ? r.querySelector('[data-ivb="' + String(SS.ivd).replace(/"/g, '') + '"]') : null; if(!p) return;
  if(!b){ p.style.top = '120px'; p.style.left = '8px'; return; }
  const rr = r.getBoundingClientRect(), br = b.getBoundingClientRect(), L = Math.max(6, Math.min(br.left - rr.left - 10, rr.width - p.offsetWidth - 6));
  p.style.top = (br.bottom - rr.top + 8) + 'px'; p.style.left = L + 'px'; const a = p.querySelector('.mg-arw'); if(a) a.style.left = Math.max(10, br.left - rr.left - L + 4) + 'px';
}
function ss_ivRow(x){
  const t = ss_ivToday(x.id), has = !!t && t.q !== null && t.q !== undefined, L = ss_ivLast(x.id), u = x.u || 'pcs', hasL = !!L && L.q !== null && L.q !== undefined;
  let nm = esc(x.n);
  if(x.d){ const ds = ss_ivEffD(x.id), m = ds.length ? Math.min.apply(null, ds.map(d=>ss_dayDiff(d, SS.date))) : null, st = m === null ? 'dt' : m < 0 ? 'ex' : m <= ss_mgAl() ? 'wa' : 'dt'; nm = `<span class="mg-nm ${st}" data-ivb="${esc(x.id)}" onclick="ss_ivPop(${ck_a(x.id)})">${esc(x.n)}</span>`; }
  const old = hasL && String(L.day || String(L.at || '').slice(0, 10)) < ck_addDays(ck_service0(), -2), zero = hasL && L.q <= 0;
  const lastH = hasL ? `<b style="font-size:14px;font-weight:500">${esc(ss_fmt(L.q))} ${esc(u)}</b>${zero ? ' <span style="background:var(--ss-rB);color:var(--ss-rT);padding:0 6px;border-radius:8px;font-size:10px">épuisé</span>' : ''}<div class="mg-by ${old ? 'old' : ''}">${esc(L.byN || '')}${L.byN ? ' · ' : ''}${esc(rst_dl(L.at))}</div>` : '<span style="color:var(--ss-pre)">—</span>';
  return `<div class="mg-n in">${nm}</div><div class="mg-c"><div class="mg-v"><input class="mg-i" type="text" inputmode="decimal" autocomplete="off" data-k="iv|${esc(x.id)}|q" value="${has ? esc(ss_fmt(t.q)) : ''}" placeholder="—" onfocus="this.select()" onblur="ss_blur(this)"><span class="mg-u">${esc(u)}</span></div>${has ? `<div class="mg-by">${esc(t.byN || '')}${t.byN ? ' · ' : ''}${esc(rst_dl(t.at))}</div>` : ''}</div><div class="mg-c">${lastH}</div>`;
}
function ss_ivAlerts(L){
  const al = ss_mgAl(), out = [];
  L.forEach(x=>{ if(!x.d) return; const ds = ss_ivEffD(x.id); if(!ds.length) return; const n = ss_dayDiff(ds[0], SS.date); if(n <= al) out.push({ n:x.n, d:ds[0], k:n }); });
  if(!out.length) return ''; out.sort((a, b)=>a.k - b.k);
  return `<div class="ss-ban ${out.some(o=>o.k < 0) ? 'er' : 'wa'}">${out.slice(0, 4).map(o=>`${o.k < 0 ? '⚠' : '⏰'} ${esc(o.n)} : ${o.k < 0 ? 'périmée depuis le' : 'péremption'} ${esc(ck_frDate(o.d))} (${esc(ss_mgIn(o.k))})`).join('<br>')}${out.length > 4 ? '<br>+ ' + (out.length - 4) + ' autre(s)' : ''}</div>`;
}
function ss_ivHtml(P){
  const L = ss_ivList(P);
  if(!L.length) return '<div class="ss-empty">Aucun article à inventorier pour ce poste.<br>Demande à l’administrateur.</div>';
  const n = L.filter(x=>{ const t = ss_ivToday(x.id); return t && t.q !== null && t.q !== undefined; }).length;
  const grp = [], idx = {}; L.forEach(x=>{ const g = x.g || ''; if(!(g in idx)){ idx[g] = grp.length; grp.push({ g, l:[] }); } grp[idx[g]].l.push(x); });
  const S = ss_svcCur();
  let h = `<div class="ss-note" style="margin:0 2px 8px">${S ? ss_svcI(S) + ' Inventaire de fin du service du ' + ss_svcN(S) + ' · ' : ''}${n} article${n > 1 ? 's' : ''} sur ${L.length} compté${n > 1 ? 's' : ''}</div>` + ss_ivAlerts(L) + '<div class="mg-grid"><div class="mg-h">Articles</div><div class="mg-h">À inventorier</div><div class="mg-h">Dernier inventaire</div>';
  grp.forEach(G=>{ if(G.g) h += `<div class="mg-g">${esc(G.g)}</div>`; G.l.forEach(x=>{ h += ss_ivRow(x); }); });
  return h + '</div>';
}
/* ---- Réglages : articles de la cuisine ---- */
function ss_ivSet(id, f, v){ v = String(v || '').trim(); if(f === 'n' && !v) return ss_render(); ck_write('ss_cfg', { inv:{ items:{ [id]:{ [f]:v } } } }); ss_render(); }
function ss_ivTog(id, f){ const x = ss_ivCfg()[id] || {}; ck_write('ss_cfg', { inv:{ items:{ [id]:{ [f]:!x[f] } } } }); ss_render(); }
function ss_ivAddItem(){
  const a = SS.ivAdd || {}, n = String(a.n || '').trim(); if(!n){ SS.err = 'Saisis le nom de l’article.'; return ss_render(); } if(!a.p){ SS.err = 'Choisis le poste qui compte cet article.'; return ss_render(); } SS.err = '';
  const o = ss_ivList('', true).reduce((m, x)=>Math.max(m, Number(x.o) || 0), 0) + 1, id = 'v' + Date.now().toString(36);
  ck_write('ss_cfg', { inv:{ items:{ [id]:{ n, u:String(a.u || '').trim() || 'pcs', g:String(a.g || '').trim(), p:a.p, d:!!a.d, o, off:false } } } });
  SS.ivAdd = { n:'', u:'', g:a.g || '', p:a.p, d:false }; ss_render();
}
function ss_admIvCfg(){
  const A = SS.ivAdd || (SS.ivAdd = { n:'', u:'', g:'', p:'', d:false }), L = ss_ivList('', true);
  const tg = (t, f, a)=>`<button type="button" onclick="${f}" style="padding:7px 12px;border-radius:10px;font-size:13px;margin:3px 6px 3px 0;border:1px solid ${a ? '#2FBF71' : 'var(--ss-ln3)'};background:${a ? 'rgba(47,191,113,.18)' : 'transparent'};color:${a ? 'var(--ss-gT)' : 'var(--ss-mu)'};font-family:inherit">${t}</button>`;
  const inp = (v, ph, f, st)=>`<input class="ss-inp" value="${esc(v)}" placeholder="${esc(ph)}" ${f} style="${st || ''}">`;
  const PL = [['Aide', 'Découpe'], ['Wok', 'Chaud'], ['Sushi', 'Sushi']];
  const row = (x)=>`<div style="border-top:1px solid var(--ss-ln2);padding:10px 0;${x.off ? 'opacity:.55' : ''}"><div style="display:flex;gap:6px">${inp(x.n, 'Nom', `onblur="ss_ivSet(${ck_a(x.id)},'n',this.value)"`, 'flex:1;font-weight:600')}<button type="button" class="ss-bt" style="flex:none;height:44px" onclick="ss_ivTog(${ck_a(x.id)},'off')">${x.off ? 'Remettre' : 'Retirer'}</button></div><div style="display:flex;gap:6px;margin-top:6px">${inp(x.u || '', 'Unité', `onblur="ss_ivSet(${ck_a(x.id)},'u',this.value)"`, 'flex:1')}${inp(x.g || '', 'Groupe', `onblur="ss_ivSet(${ck_a(x.id)},'g',this.value)"`, 'flex:2')}</div><div style="margin-top:4px">${PL.map(p=>tg(p[1], `ss_ivSet(${ck_a(x.id)},'p','${p[0]}')`, x.p === p[0])).join('')}${tg(x.d ? '📅 Avec dates' : 'Sans dates', `ss_ivTog(${ck_a(x.id)},'d')`, !!x.d)}</div></div>`;
  return `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FFCB66"></span><b>Inventaire de la cuisine</b></div><div class="ss-note" style="margin:0 0 8px">Les articles que les cuisiniers comptent (pastille 📋 Inventaire). Chaque article est attribué à un poste : tout cuisinier de ce poste peut le compter. Le groupe « Boissons » les classe avec les boissons.</div>${L.map(row).join('') || '<div class="ss-note">Aucun article pour l’instant.</div>'}<div style="border-top:1px solid var(--ss-ln2);margin-top:10px;padding-top:12px"><b style="font-size:14px">+ Nouvel article</b><div style="display:flex;gap:6px;margin-top:8px">${inp(A.n, 'Nom', `oninput="SS.ivAdd.n=this.value"`, 'flex:2')}${inp(A.u, 'Unité', `oninput="SS.ivAdd.u=this.value"`, 'flex:1')}</div><div style="margin-top:6px">${inp(A.g, 'Groupe (ex. ÉPICERIE)', `oninput="SS.ivAdd.g=this.value"`)}</div><div style="margin-top:6px">${PL.map(p=>tg(p[1], `SS.ivAdd.p='${p[0]}';ss_render()`, A.p === p[0])).join('')}${tg(A.d ? '📅 Avec dates' : 'Sans dates', `SS.ivAdd.d=!SS.ivAdd.d;ss_render()`, !!A.d)}</div>${SS.err ? `<div class="ss-banner ss-ban wa" style="margin-top:8px">${esc(SS.err)}</div>` : ''}<button class="ss-cta" style="margin-top:8px" onclick="ss_ivAddItem()">+ Ajouter l’article</button></div></div>`;
}
/* ---- onglet Stock ---- */
function ss_stC(code){ const a = ss_accOf(code); if(!(a && a.lv && a.lv !== 'none')) return false; return a.st === undefined || a.st === null ? ['aide', 'wok', 'sushi'].some(r=>a.r && a.r[r]) : !!a.st; }
function ss_stM(code){ const a = ss_accOf(code); if(!(a && a.lv && a.lv !== 'none')) return false; return a.sm === undefined || a.sm === null ? !!(a.r && a.r.mag) : !!a.sm; }
function ss_stOk(code){ return ss_stC(code) || ss_stM(code); }
const SS_STI = [   // ingrédients : lignes lues dans les pesées de fin de service (poste, clé, libellé, unité)
  { k:'poulet', ic:'🍗', n:'Poulet', r:[['Wok', 'r_wok', 'Wok'], ['Wok', 'r_hac', 'À hacher'], ['Wok', 'r_fn', 'Farce nem'], ['Wok', 'r_fg', 'Farce gyoza'], ['Sushi', 'r_cru', 'Cru Sushi'], ['Wok', 'nem_pcs', 'Nems', 'pcs']] },
  { k:'crev', ic:'🦐', n:'Crevette L2', r:[['Sushi', 'cr_b', 'Brute'], ['Sushi', 'cr_d', 'Décortiquée'], ['Sushi', 'cr_c', 'Crispy']] },
  { k:'sal', ic:'🐟', n:'Saumon', r:[['Sushi', 'sm_f', 'Filets'], ['Sushi', 'sm_n', 'Nettoyé']] },
  { k:'gam', ic:'🦞', n:'Gamba', r:[['Wok', 'ga_b', 'Brute'], ['Wok', 'ga_d', 'Décortiquée'], ['Wok', 'ga_n', 'Nems', 'pcs']] },
  { k:'vh', ic:'🥩', n:'Viande hachée', r:[['Wok', 'vh_r', 'Viande'], ['Wok', 'vh_fr', 'Farce gyoza bœuf']] },
  { k:'avo', ic:'🥑', n:'Avocat', r:[['Sushi', 'av_r', 'Restant']] }
];
function ss_stFin(P, k){   // dernière pesée : aujourd’hui sinon la veille
  const D = SS.date, ds = [D, ck_addDays(D, -1)];
  for(const d of ds){ const fo = ((ss_doc(d) || {}).fin || {})[P] || {}, v = (fo.f || {})[k]; if(v !== undefined && v !== null) return { q:Number(v), byN:fo.byN || '', at:(fo.fa || {})[k] || '' }; }
  return null;
}
function ss_stBub(key){ SS.stb = SS.stb === key ? null : key; ss_render(); }
function ss_stFilt(f){ SS.stf = f; SS.stb = null; ss_render(); }
function ss_stockHtml(){
  const adm = ss_isAdm(), info = {}; let nk = 0; SS.stInfo = info; if(adm) ss_mgEnsure();
  const val = (q, u, who, at, ttl, extra, after)=>{ if(q === null || q === undefined) return '<div class="mg-c" style="padding:9px 8px"><span style="color:var(--ss-pre)">—</span>' + (after || '') + '</div>'; const key = 'v' + (++nk); info[key] = { t:ttl, by:who || '', at:at || '', x:extra || '' };
    return `<div class="mg-c" data-stb="${key}" onclick="ss_stBub('${key}')" style="padding:9px 8px;cursor:pointer"><b style="font-size:15px;font-weight:600;border-bottom:1px dotted var(--ss-mu)">${esc(ss_fmt(q))}</b> <span style="font-size:11px;color:var(--ss-mu)">${esc(u)}</span>${after || ''}</div>`; };
  const cC = adm || ss_stC(SS.who), cM = adm || ss_stM(SS.who), filt = adm || (cC && cM), F = SS.stf || 'all', show = (b)=>(b === 'ing' ? cC : b === 'boi' ? cM : cC || cM) && (!filt || F === 'all' || F === b);
  let h = ss_top('Stock', ck_frDate(SS.date), adm ? "SS.who=null;SS.view='';ss_render()" : '') + ss_ban();
  if(filt) h += `<div style="display:flex;gap:6px;margin:0 0 10px">${[['ing', 'Ingrédients'], ['epi', 'Épicerie'], ['boi', 'Boissons'], ['all', 'Tout']].map(f=>`<button class="ss-bt" style="flex:1;padding:8px 0;font-size:12px;${f[0] === F ? 'background:var(--ss-tx);color:var(--ss-bg);font-weight:700' : ''}" onclick="ss_stFilt('${f[0]}')">${f[1]}</button>`).join('')}</div>`;
  // ingrédients : tuiles
  const tiles = SS_STI.filter(g=>ss_ingOn(g.k)).map(g=>{ const rows = g.r.map(r=>{ const v = ss_stFin(r[0], r[1]); return v ? { l:r[2], v, u:r[3] || 'g' } : null; }).filter(Boolean); if(!rows.length) return '';
    return `<div style="border:1px solid var(--ss-ln);border-radius:12px;background:var(--ss-card);padding:11px 12px"><div style="font-size:13px;font-weight:600;margin-bottom:6px">${g.ic} ${esc(g.n)}</div>${rows.map(r=>{ const k = 'v' + (++nk); info[k] = { t:g.n + ' · ' + r.l, by:r.v.byN, at:r.v.at }; return `<div data-stb="${k}" onclick="ss_stBub('${k}')" style="display:flex;justify-content:space-between;align-items:baseline;font-size:12px;color:var(--ss-mu);padding:3px 0;cursor:pointer"><span>${esc(r.l)}</span><b style="font-size:15px;color:var(--ss-tx);border-bottom:1px dotted var(--ss-mu)">${esc(ss_fmt(r.v.q))}<span style="font-size:11px;font-weight:400;color:var(--ss-mu)"> ${esc(r.u)}</span></b></div>`; }).join('')}</div>`; }).join('');
  if(show('ing')) h += `<div class="mg-g" style="border-radius:10px 10px 0 0;margin-bottom:0">Ingrédients</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:8px 0 12px">${tiles || '<div class="ss-note" style="grid-column:1/-1">Aucune pesée de fin de service récente.</div>'}</div>`;
  // articles et boissons : tableau
  const nk2 = (x)=>String(x || '').trim().toLowerCase(), map = {}, order = [];
  const put = (n, k, o)=>{ const key = nk2(n); if(!map[key]){ map[key] = { n }; order.push(key); } map[key][k] = o; };
  if(cC) ss_ivList('').forEach(x=>put(x.n, 'iv', x));
  if(cM) ss_mgList(false).forEach(x=>put(x.n, 'mg', x));
  const isBoi = (e)=>/boisson/i.test(String((e.mg || e.iv || {}).g || '')) || !!(e.mg && e.mg.can);
  const al = ss_mgAl(), soon = [];
  const rowOf = (e)=>{ const iv = e.iv, mg = e.mg, ds = [].concat(iv && iv.d ? ss_ivEffD(iv.id) : [], mg && mg.d ? ss_mgEffD(mg.id) : []).sort(); let nm = `<div class="mg-n in" style="font-size:13px;padding:9px 8px 9px 14px">${esc(e.n)}</div>`;
    if(ds.length){ const n = ss_dayDiff(ds[0], SS.date), st = n < 0 ? 'ex' : n <= al ? 'wa' : 'dt'; if(n <= al) soon.push({ n:e.n, d:ds[0], k:n }); nm = `<div class="mg-n in" style="font-size:13px;padding:9px 8px 9px 14px"><span class="mg-nm ${st}">${esc(e.n)}</span><div class="mg-by" style="font-size:10.5px;${n <= al ? 'color:var(' + (n < 0 ? '--ss-rT' : '--ss-aT') + ')' : ''}">⏰ ${esc(ck_frDate(ds[0]))}</div></div>`; }
    let r = nm;
    if(cM){ const m = mg ? ss_mgCur(mg.id) : null; let aft = '', xt = '';
      if(adm && mg && mg.can && ss_mgCan(mg)){ const R = SS.date === ck_service0() ? ss_mgRep(mg) : null;
        if(R){ const T = R.T, f = ss_fmt, ec = R.E ? R.E.e : null;
          aft = `<div style="font-size:11px;color:var(--ss-mu);margin-top:2px">théo. <b style="color:var(--ss-tx)">${esc(f(T.th))}</b></div>` + (ec === null ? '' : `<span class="ss-chip ${ec === 0 ? 'c-g' : 'c-a'}" style="font-size:10px;padding:0 6px;margin-top:2px">${ec === 0 ? '0 écart' : (ec > 0 ? '+' : '−') + esc(f(Math.abs(ec))) + ' écart'}</span>`);
          xt = `Théorique maintenant : ${f(T.l)} (compté) + ${f(T.a)} (achats) − ${f(T.v)} (ventes) − ${f(T.p)} (pertes) = ${f(T.th)}` + (R.E ? ` · Dernier comptage : compté ${f(R.c.q)}, théorique ${f(R.E.th)}` : ' · Premier comptage : point de départ'); }
        else if(!m || m.q === null || m.q === undefined) aft = '<div style="font-size:10px;color:var(--ss-aT);margin-top:2px">sans comptage</div>'; }
      r += val(m && m.q !== null && m.q !== undefined ? m.q : null, mg ? (mg.u || 'pcs') : '', m && m.byN, m && m.at, e.n + ' · Magasin', xt, aft); }
    const c = iv ? ss_ivCur(iv.id) : null; if(cC) r += val(c && c.q !== null && c.q !== undefined ? c.q : null, iv ? (iv.u || 'pcs') : '', c && c.byN, c && c.at, e.n + ' · Cuisine', iv ? 'Poste ' + (({ Aide:'Découpe', Wok:'Chaud', Sushi:'Sushi' })[iv.p] || '') : '');
    return r; };
  const blocks = (boi)=>{ const g = {}, go = []; order.map(k=>map[k]).filter(e=>isBoi(e) === boi).forEach(e=>{ const gn = boi ? 'Boissons' : String((e.mg || e.iv || {}).g || 'Épicerie').toUpperCase(); if(!g[gn]){ g[gn] = []; go.push(gn); } g[gn].push(e); });
    return go.map(gn=>`<div class="mg-g" style="grid-column:1/-1">${esc(gn)}</div>` + g[gn].map(rowOf).join('')).join(''); };
  const cols = cM && cC ? '1.4fr 1fr 1fr' : '1.5fr 1fr', head = `<div class="mg-grid" style="grid-template-columns:${cols}"><div class="mg-h">Articles</div>${cM ? '<div class="mg-h">Magasin</div>' : ''}${cC ? '<div class="mg-h">Cuisine</div>' : ''}`;
  const epi = show('epi') ? blocks(false) : '', boi = cM && show('boi') ? blocks(true) : '';
  const body = epi + boi;
  if(soon.length){ soon.sort((a, b)=>a.k - b.k); h = h.replace('<div class="mg-g" style="border-radius', `<div class="ss-ban ${soon.some(o=>o.k < 0) ? 'er' : 'wa'}">${soon.slice(0, 4).map(o=>`${o.k < 0 ? '⚠' : '⏰'} ${esc(o.n)} : ${o.k < 0 ? 'périmée depuis le' : 'péremption'} ${esc(ck_frDate(o.d))} (${esc(ss_mgIn(o.k))})`).join('<br>')}</div><div class="mg-g" style="border-radius`); }
  if(body) h += head + body + '</div>';
  else if(!show('ing') || !tiles) h += `<div class="ss-empty">Rien à afficher pour l’instant.</div>`;
  if(soon.length && !/ss-ban/.test(h.replace(/^[\s\S]*?<div class="ss-hd">/, ''))) h += '';
  return h;
}
function ss_mgCur(id){ const t = ss_mgToday(id); return t && t.q !== null && t.q !== undefined ? t : ss_mgLast(id); }
function ss_stBubHtml(){
  const i = (SS.stInfo || {})[SS.stb]; if(!i) return '';
  const d = new Date(i.at), okd = i.at && !isNaN(d), day = okd ? ck_frDate(String(i.at).slice(0, 10)) : '', hm = okd ? ck_hm(i.at) : '';
  return `<div class="mg-bd" onclick="ss_stBub(null)"></div><div id="ss-stbub" class="mg-pop" style="width:240px"><div class="mg-arw"></div><div style="font-weight:700;font-size:14px;margin-bottom:6px">${esc(i.t)}</div><div style="font-size:13px;line-height:1.5">${i.by ? `<div>Compté par <b>${esc(i.by)}</b></div>` : ''}${okd ? `<div>Le <b>${esc(day)}</b> à <b>${esc(hm)}</b></div>` : '<div>Date inconnue</div>'}${i.x ? `<div style="color:var(--ss-mu);margin-top:2px">${esc(i.x)}</div>` : ''}</div></div>`;
}
function ss_lotBub(key){ SS.lb = SS.lb === key ? null : key; ss_render(); }
function ss_lotBubHtml(){
  const i = (SS.lbInfo || {})[SS.lb]; if(!i) return '';
  const rows = i.ls.length ? i.ls.map(l=>`<div style="padding:7px 0;border-top:1px solid var(--ss-ln2);font-size:13px"><b>${esc(l.id)}</b> · ${ss_fg(l.q)}<div style="color:var(--ss-mu);font-size:12px">vendu ${ss_fg(l.sold)} · restant ${ss_fg(l.left)}</div></div>`).join('') : '<div style="padding:7px 0;border-top:1px solid var(--ss-ln2);font-size:13px;color:var(--ss-mu)">Aucun lot daté dans cette période.</div>';
  return `<div class="mg-bd" onclick="ss_lotBub(null)"></div><div id="ss-lbub" class="mg-pop" style="width:270px"><div class="mg-arw"></div><div style="font-weight:700;font-size:14px;margin-bottom:4px">${esc(i.t)}</div><div style="font-size:12px;color:var(--ss-mu);margin-bottom:2px">Obtenus : ${ss_fg(i.q)}</div>${rows}</div>`;
}
function ss_lotPlace(){
  const r = ss_root(), p = document.getElementById('ss-lbub'), b = r && SS.lb ? r.querySelector('[data-lb="' + SS.lb + '"]') : null; if(!p) return;
  if(!b){ p.style.top = '120px'; p.style.left = '8px'; return; }
  const rr = r.getBoundingClientRect(), br = b.getBoundingClientRect(), L = Math.max(6, Math.min(br.left - rr.left + br.width / 2 - p.offsetWidth / 2, rr.width - p.offsetWidth - 6));
  p.style.top = (br.bottom - rr.top + 8) + 'px'; p.style.left = L + 'px'; const a = p.querySelector('.mg-arw'); if(a) a.style.left = Math.max(10, br.left - rr.left + br.width / 2 - L - 6) + 'px';
}
function ss_stPlace(){
  const r = ss_root(), p = document.getElementById('ss-stbub'), b = r && SS.stb ? r.querySelector('[data-stb="' + SS.stb + '"]') : null; if(!p) return;
  if(!b){ p.style.top = '120px'; p.style.left = '8px'; return; }
  const rr = r.getBoundingClientRect(), br = b.getBoundingClientRect(), L = Math.max(6, Math.min(br.left - rr.left - 10, rr.width - p.offsetWidth - 6));
  p.style.top = (br.bottom - rr.top + 8) + 'px'; p.style.left = L + 'px'; const a = p.querySelector('.mg-arw'); if(a) a.style.left = Math.max(10, br.left - rr.left - L + 4) + 'px';
}
function ss_admMgCfg(){
  const L = ss_mgList(true), A = SS.mgAdd || (SS.mgAdd = { n:'', u:'', g:'', s:'', d:false }), gl = [], cans = ss_cans(), lk = {}; L.forEach(x=>{ if(x.can) lk[x.can] = 1; }); const nCan = cans.filter(c=>!lk[c.id]).length; L.forEach(x=>{ if(x.g && gl.indexOf(x.g) < 0) gl.push(x.g); });
  const tg = (t, f, a)=>`<button type="button" onclick="${f}" style="padding:7px 12px;border-radius:10px;font-size:13px;margin:3px 6px 3px 0;border:1px solid ${a ? '#2FBF71' : 'var(--ss-ln3)'};background:${a ? 'rgba(47,191,113,.18)' : 'transparent'};color:${a ? 'var(--ss-gT)' : 'var(--ss-mu)'};font-family:inherit">${a ? '✓ ' : ''}${t}</button>`;
  const inp = (v, ph, f, st)=>`<input class="ss-inp" value="${esc(v)}" placeholder="${esc(ph)}" ${f} style="${st || ''}">`;
  const row = (x, i)=>`<div style="border-top:1px solid var(--ss-ln2);padding:10px 0;${x.off ? 'opacity:.55' : ''}"><div style="display:flex;gap:6px;align-items:center">${inp(x.n, 'Nom', `onblur="ss_mgSet(${ck_a(x.id)},'n',this.value)"`, 'flex:1;font-weight:600')}<button type="button" class="ss-bt" style="flex:none;height:40px;padding:0 11px" onclick="ss_mgMove(${ck_a(x.id)},-1)" ${i === 0 ? 'disabled' : ''}>▲</button><button type="button" class="ss-bt" style="flex:none;height:40px;padding:0 11px" onclick="ss_mgMove(${ck_a(x.id)},1)" ${i === L.length - 1 ? 'disabled' : ''}>▼</button></div><div style="display:flex;gap:6px;margin-top:6px">${inp(x.u || '', 'Unité', `onblur="ss_mgSet(${ck_a(x.id)},'u',this.value)"`, 'width:76px;flex:none')}${inp(x.g || '', 'Groupe', `list="ss-mg-gl" onblur="ss_mgSet(${ck_a(x.id)},'g',this.value)"`, 'flex:1;min-width:0')}${inp(x.s || '', 'Sous-titre', `onblur="ss_mgSet(${ck_a(x.id)},'s',this.value)"`, 'flex:1;min-width:0')}</div>${cans.length ? `<select class="ss-inp" onchange="ss_mgSet(${ck_a(x.id)},'can',this.value)" style="margin-top:6px"><option value="">Boisson suivie : non</option>${cans.map(c=>`<option value="${esc(c.id)}" ${x.can === c.id ? 'selected' : ''}>Boisson suivie : ${esc(c.n)}</option>`).join('')}</select>` : ''}<div style="margin-top:4px">${tg('📅 Avec dates', `ss_mgTog(${ck_a(x.id)},'d')`, !!x.d)}${tg(x.off ? 'Remettre' : 'Retirer', `ss_mgTog(${ck_a(x.id)},'off')`, false)}</div></div>`;
  return `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FFCB66"></span><b>Articles du magasinier</b></div><div class="ss-note" style="margin:0 0 8px">Tu définis la liste. Le magasinier ne voit que ces articles, regroupés comme ici. « Retirer » masque l’article sans perdre son historique.</div><span class="ss-lab">Alerte péremption : prévenir … jours avant</span>${inp(String(ss_mgAl()), '7', `inputmode="numeric" onblur="ss_mgSetAl(this.value)"`, 'width:90px;margin-bottom:8px')}<datalist id="ss-mg-gl">${gl.map(g=>`<option value="${esc(g)}">`).join('')}</datalist>${nCan ? `<button class="ss-cta alt" style="margin:4px 0 8px" onclick="ss_mgAddCans()">🥤 Ajouter les ${nCan} boisson${nCan > 1 ? 's' : ''} de la cuisine</button>` : ''}${L.map(row).join('') || '<div class="ss-note">Aucun article pour l’instant.</div>'}<div style="border-top:1px solid var(--ss-ln2);margin-top:6px;padding-top:10px"><b style="font-size:14px">＋ Nouvel article</b><div style="display:flex;gap:6px;margin-top:6px">${inp(A.n, 'Nom', 'oninput="SS.mgAdd.n=this.value;SS.err=\'\'"', 'flex:1;min-width:0')}${inp(A.u, 'Unité', 'oninput="SS.mgAdd.u=this.value"', 'width:76px;flex:none')}</div><div style="display:flex;gap:6px;margin-top:6px">${inp(A.g, 'Groupe', 'list="ss-mg-gl" oninput="SS.mgAdd.g=this.value"', 'flex:1;min-width:0')}${inp(A.s, 'Sous-titre', 'oninput="SS.mgAdd.s=this.value"', 'flex:1;min-width:0')}</div><div style="margin-top:4px">${tg('📅 Avec dates', 'SS.mgAdd.d=!SS.mgAdd.d;ss_render()', !!A.d)}</div><button class="ss-cta" style="margin-top:6px" onclick="ss_mgAddItem()">＋ Ajouter l’article</button></div></div>`;
}

const ss_dc = ()=>`<div class="ss-dc"><button onclick="ss_dd(-1)">‹</button><label>${esc(ck_frDate(SS.date))}<input type="date" value="${esc(SS.date)}" onchange="ss_setD(this.value)"></label><button onclick="ss_dd(1)">›</button></div>`;
function ss_top(title, sub, back){
  const adm = ss_isAdm(), c = SS.who ? ss_name(SS.who) : 'Admin';
  back = back || (!adm && SS.view && (ss_roles(SS.who).length > 1 || (ss_roles(SS.who).length && ss_stOk(SS.who))) ? "SS.view='';ss_render()" : '') || (adm && SS.who ? 'ss_logout()' : '');
  SS.bk = back;
  return `<div class="ss-hd">${back ? `<button class="ss-bt ss-bk" onclick="${back}">‹</button>` : ''}${adm ? '' : `<div class="ss-av ${SS.who === 'admin' || !SS.who ? 'ad' : ''}">${esc(String(c).charAt(0).toUpperCase())}</div>`}<div class="ss-grow"><div class="ss-ttl">${esc(title)}</div>${adm && SS.who ? ss_dc() : `<div class="ss-sub">${esc(sub || '')}${adm ? '' : ss_svcChip()}</div>`}</div><button class="ss-bt ss-otbtn" onclick="ss_otOpen()">📖 Outils</button></div>` + ss_gBtn();
}
function ss_otOpen(){ ss_flush(); SS.ot = true; ss_render(); }
function ss_otHtml(){
  const v = SS.view, l = ss_gLang(), t = ss_theme(), adm = ss_isAdm(), fr = l === 'fr', rows = [];
  const row = (ti, su, fn)=>`<button class="ss-otr" onclick="SS.ot=false;${fn}"><b>${esc(ti)}</b>${fr && su ? `<span>${esc(su)}</span>` : ''}</button>`;
  if(['aide', 'wok', 'sushi'].indexOf(v) >= 0 && SS.who){
    if(v !== 'aide') rows.push(row(SS_GM.ui.btn[l], 'Quantités par plat', `ss_gmOpen('${v}')`));
    rows.push(row(SS_HC.UI.btn[l], 'Contrôles et températures', `ss_hcOpen('${v}')`));
    rows.push(row(SS_GUI.btn[l], 'Comment utiliser l’écran', `ss_gOpen('${v}')`));
  }
  if(adm) rows.push(SS.who ? row('⚙️ Retour Admin', 'Tableau de bord', 'ss_logout()') : row('🏠 Accueil', 'Quitter la gestion du stock', "try{showModule('home')}catch(e){}"));
  else rows.push(row('⏏ Quitter', 'Revenir à l’accueil', 'ss_logout()'));
  return `<div class="ss-otb" onclick="SS.ot=false;ss_render()"></div><div class="ss-ots"><div class="ss-otg"></div>${rows.join('')}<div class="ss-oth"><span>🌙 Thème</span><div class="ss-th" style="margin:0"><div><button class="${t === 'lt' ? 'on' : ''}" onclick="ss_setTheme('lt')">Clair</button><button class="${t === 'dk' ? 'on' : ''}" onclick="ss_setTheme('dk')">Sombre</button></div></div></div></div>`;
}
function ss_swipeBack(){ if(SS.ot){ SS.ot = false; ss_render(); return; } if(SS.bk){ try{ new Function(SS.bk)(); }catch(e){} } }
(function(){ if(window.__ssSw) return; window.__ssSw = 1; let st = null;
  document.addEventListener('touchstart', function(e){ const r = document.getElementById('ss-root'); if(!r || !r.offsetParent || e.touches.length !== 1){ st = null; return; } const t = e.touches[0]; st = t.clientX <= 40 ? { x:t.clientX, y:t.clientY } : null; }, { passive:true });
  document.addEventListener('touchend', function(e){ if(!st) return; const t = e.changedTouches[0], dx = t.clientX - st.x, dy = t.clientY - st.y; st = null; if(dx > 80 && Math.abs(dy) < 60 && !ss_typing()) ss_swipeBack(); }, { passive:true });
})();
function ss_ban(){
  let h = ''; const n = Object.keys(ck_ob).length;
  if(n) h += ck_obFail ? `<div class="ss-ban er">⚠ ${n} saisie(s) NON enregistrée(s) sur le serveur (connexion ou droits). Elles restent sur cet appareil et repartent toutes seules ; ne ferme pas l’application avant la disparition de ce message.</div>` : '';
  if(SS.err) h += `<div class="ss-ban er">${esc(SS.err)}</div>`;
  if(session && !session.isAdmin && ss_myLv() === 'view') h += '<div class="ss-ban">👁 Consultation seulement : tu peux voir, pas saisir.</div>';
  return h;
}
function ss_seg(items, cur, fn){ return `<div class="ss-seg">${items.map(i=>`<button class="${i[0] === cur ? 'on' : ''}" onclick="${fn}(${ck_a(i[0])})">${esc(i[1])}</button>`).join('')}</div>`; }
const ss_row = (lab, key, val, unit, fa)=>`<div class="ss-row"><span class="ss-lab">${esc(lab)}</span>${ss_ifld(key, val, unit, fa)}</div>`;
const ss_fval = (e, f)=>e && e.f && e.f[f] !== undefined ? e.f[f] : null;
const ss_ffa = (e, f)=>e && e.fa ? e.fa[f] : '';

const SS_TK = 'ss_theme_v1_';
function ss_theme(){ try{ const t = localStorage.getItem(SS_TK + (SS.who || 'admin')) || localStorage.getItem(SS_TK + 'last'); return t === 'lt' ? 'lt' : 'dk'; }catch(e){ return 'dk'; } }
function ss_setTheme(t){ try{ localStorage.setItem(SS_TK + (SS.who || 'admin'), t); localStorage.setItem(SS_TK + 'last', t); }catch(e){} ss_render(); }
const ss_thHtml = ()=>'';
function ss_render(){
  const r = ss_root(); if(!r) return; SS.dirty = false; SS.bk = ''; r.className = 'ss' + (ss_theme() === 'lt' ? ' lt' : '');
  if(!ck_cfgReady){ SS.dirty = true; r.innerHTML = ss_thHtml() + '<div class="ss-empty">Chargement…</div>'; return; }
  ss_sync();
  let h, gate = false;
  if(!ss_ingOn(SS.ing)) SS.ing = 'poulet';
  if(!ss_isAdm()){
    const me = ss_myCode(), rl = me ? ss_roles(me) : [];
    if(!SS.cfgOk) h = '<div class="ss-empty">Chargement…</div>';
    else if(!rl.length && !ss_stOk(me)){ SS.who = null; h = ss_top('SOP Stock cuisine', '', '') + '<div class="ss-empty">Aucun accès n’est attribué à ton compte.<br>Demande à l’administrateur.</div>'; }
    else if(rl.some(x=>x === 'aide' || x === 'wok' || x === 'sushi') && (!ss_svcCur() || SS.svcAsk || SS.svcQ)){ SS.who = me; gate = true; h = ss_svcHtml(); }
    else { SS.who = me; if(rl.indexOf(SS.view) < 0 && !(SS.view === 'stock' && ss_stOk(me))) SS.view = rl.length === 1 && !ss_stOk(me) ? rl[0] : !rl.length && ss_stOk(me) ? 'stock' : ''; h = SS.view === 'stock' ? ss_stockHtml() : SS.view === 'aide' ? ss_aideHtml() : SS.view === 'wok' ? ss_wokHtml() : SS.view === 'sushi' ? ss_sushiHtml() : SS.view === 'mag' ? ss_magHtml() : ss_homeHtml(); }
  }
  else if(ss_isAdm() && !SS.who) h = ss_adminHtml();
  else if(SS.view === 'aide') h = ss_aideHtml();
  else if(SS.view === 'wok') h = ss_wokHtml();
  else if(SS.view === 'sushi') h = ss_sushiHtml();
  else if(SS.view === 'mag') h = ss_magHtml();
  else if(SS.view === 'stock') h = ss_stockHtml();
  else h = ss_homeHtml();
  if(!gate && !ss_isAdm() && SS.who && ['aide', 'wok', 'sushi'].indexOf(SS.view) >= 0 && !SS.gd && !ss_gSeen(SS.view) && !(SS.gDone || {})[SS.view]) SS.gd = { role:SS.view, step:0 };
  if(SS.gd && (gate || SS.gd.role !== SS.view)) SS.gd = null;
  if(SS.hc && SS.hc.role !== SS.view) SS.hc = null;
  if(SS.gm && SS.gm.role !== SS.view) SS.gm = null;
  r.innerHTML = ss_thHtml() + h;
  if(!ss_canWrite()){ r.querySelectorAll('input,select,textarea').forEach(el=>{ el.disabled = true; }); r.querySelectorAll('.ss-cta, button[onclick]').forEach(el=>{ if(el.classList.contains('ss-cta') || /^(ss_cancel|ss_bvSet|ss_delivOk|ss_cvNew|ss_saNew|ss_cutOk|ss_gapDo|ss_recOk|ss_cutCancel|ss_mgbSet|ss_mgLossAdd|ss_mgLossDel|ss_delivFix|ss_mgbFix|ss_vhNew)/.test(el.getAttribute('onclick') || '')){ el.disabled = true; el.style.opacity = '.4'; } }); }
  if(SS.gd) r.insertAdjacentHTML('beforeend', ss_gHtml());
  if(SS.hc) r.insertAdjacentHTML('beforeend', ss_hcHtml());
  if(SS.gm) r.insertAdjacentHTML('beforeend', ss_gmHtml());
  if(SS.ot) r.insertAdjacentHTML('beforeend', ss_otHtml());
  if(SS.ivd && (['aide', 'wok', 'sushi'].indexOf(SS.view) >= 0)){ r.insertAdjacentHTML('beforeend', ss_ivPopHtml()); ss_ivPlace(); } else SS.ivd = null;
  if(SS.stb && SS.view === 'stock' && (ss_isAdm() ? SS.who : true)){ r.insertAdjacentHTML('beforeend', ss_stBubHtml()); ss_stPlace(); } else SS.stb = null;
  if(SS.lb && ss_isAdm() && SS.at === 'jour'){ r.insertAdjacentHTML('beforeend', ss_lotBubHtml()); ss_lotPlace(); } else SS.lb = null;
  if(SS.mgd && SS.view === 'mag' || SS.mgd && ss_isAdm() && SS.at === 'mag' && !SS.who){ r.insertAdjacentHTML('beforeend', ss_mgPopHtml()); ss_mgPlace(); } else SS.mgd = null;
  ss_nemSync();
}
function ss_ver(){ return `<div style="text-align:center;font-size:11px;color:var(--ss-mu);opacity:.7;margin:18px 0 6px">Version ${esc(APP_VERSION)}</div>`; }
function ss_homeHtml(){ return ss_homeHtml0() + ss_ver(); }
function ss_homeHtml0(){
  const rs = ss_isAdm() ? ['aide', 'wok', 'sushi', 'mag'] : ss_roles(SS.who);
  return ss_top('SOP Stock cuisine', ck_frDate(SS.date), ss_isAdm() ? '' : '') + ss_ban() + (ss_stOk(SS.who) ? `<button class="ss-name" style="width:100%;margin-bottom:8px" onclick="SS.view='stock';ss_render()"><span class="ss-av">📊</span><span>Stock</span></button>` : '') + (rs.length ? rs.map(x=>`<button class="ss-name" style="width:100%;margin-bottom:8px" onclick="SS.view='${x}';ss_render()"><span class="ss-av">${x === 'aide' ? '🔪' : x === 'wok' ? '🥘' : x === 'mag' ? '📦' : '🍣'}</span><span>${esc(ss_roleLab[x])}</span></button>`).join('') : '<div class="ss-empty">Aucun poste ne vous est attribué. Voyez l’administrateur.</div>');
}

/* ---------- aide cuisinier : découpe ---------- */
function ss_aideHtml(){ return ss_aideHtml0() + (ss_ivList('Aide').length ? `<div class="ss-note" style="margin:14px 2px 8px;font-weight:700">📋 Inventaire</div>` + ss_ivHtml('Aide') : ''); }
function ss_aideHtml0(){
  const R = ss_today(), c = R.cut, doc = ss_doc(SS.date), done = ss_evs(doc).filter(e=>e.t === 'cut' && e.ok), id = SS.gap ? SS.gap.id : ss_curDraft('cut'), e = (doc.ev || {})[id] || {}, f = e.f || {};
  const sum = ss_n(f.w) + ss_n(f.h) + ss_n(f.s), av = c.avail;
  let h = ss_top('Découpe · Poulet', ck_frDate(SS.date), ss_isAdm() ? "SS.who=null;SS.view='';ss_render()" : '') + ss_ban();
  h += `<div class="ss-card"><div class="ss-kv f"><span>Acheté aujourd’hui</span><span>${ss_fg(c.buy)}</span></div><div class="ss-kv"><span>Déjà découpé</span><span>${ss_fg(c.tot)}</span></div><div class="ss-kv"><span>Reste à découper</span><span>${av === null ? '…' : ss_fg(Math.max(0, av))}</span></div></div>`;
  if(!SS.gap) h += ss_bvCards('pend');
  if(SS.gap){ h += `<div class="ss-card" style="border-color:#8A6B1C"><div class="ss-sh"><span class="ss-dot" style="background:#FFCB66"></span><b>Il manque ${ss_fg(SS.gap.rem)}</b></div><div class="ss-note">Tu as découpé ${ss_fg(SS.gap.sum)} sur ${ss_fg(SS.gap.av)} à découper. Que faire de la différence ?</div><button class="ss-cta red" style="margin-top:6px" onclick="ss_gapDo('loss')">Perte de découpe</button><button class="ss-cta alt" onclick="ss_gapDo('rest')">Reste à découper</button></div>`; }
  else {
    h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#7FE3A6"></span><b>Nouvelle découpe</b></div>`
      + ss_row('Partie chaude · wok', `ev|${id}|w`, ss_fval(e, 'w'), 'g', ss_ffa(e, 'w')) + ss_row('Partie chaude · à hacher', `ev|${id}|h`, ss_fval(e, 'h'), 'g', ss_ffa(e, 'h')) + ss_row('Partie sushi', `ev|${id}|s`, ss_fval(e, 's'), 'g', ss_ffa(e, 's'))
      + `<div class="ss-res rs-i"><span>Total découpé</span><span>${ss_fg(sum)}</span></div>${SS.err ? '' : ''}<button class="ss-cta" onclick="ss_cutOk(${ck_a(id)})">✓ Valider la découpe</button></div>`;
  }
  done.slice().reverse().forEach(d=>{ h += `<div class="ss-card" style="padding:10px 14px"><div style="display:flex;justify-content:space-between;align-items:center"><b>Découpe de ${esc(ss_hm(d.at))}</b><span style="display:flex;gap:8px;align-items:center"><span class="ss-chip c-g">validée</span>${ss_isAdm() ? `<button class="ss-bt" style="height:30px;font-size:12px" onclick="SS.cutFx=${ck_a(d.id)};ss_render()">Corriger</button>` : ''}${ss_locked(d.at) ? '' : `<button class="ss-bt" style="height:30px;font-size:12px" onclick="ss_cutCancel(${ck_a(d.id)})">Annuler</button>`}</span></div>${SS.cutFx === d.id ? ss_cutFixHtml(d) : ''}<div class="ss-note" style="margin:6px 0 0">Wok ${ss_fg(d.f.w)} · À hacher ${ss_fg(d.f.h)} · Sushi ${ss_fg(d.f.s)}</div>${ss_isAdm() ? ss_cutSvcHtml(d) : ''}</div>`; });
  return h + ss_bvCards('done');
}
function ss_bvPend(){ const seen = {}, v = ss_bvNow(); return ss_buyList((SS.buy || []).concat(SS.prevBuys || [])).filter(b=>{ if(seen[b.id]) return false; seen[b.id] = 1; return b.d >= SS_BV_FROM && ss_bvSt(b, v) === 'wait'; }).sort((a, b)=>String(a.d).localeCompare(String(b.d))); }
function ss_bvSet(id, ok){
  ss_syncInputs(); const b = ss_buyList((SS.buy || []).concat(SS.prevBuys || [])).find(x=>x.id === id); if(!b) return; const x = (ss_bvNow().v || {})[id] || {}, q = x.qv !== undefined && x.qv !== null ? x.qv : b.q;
  ck_write('ss_bv', { v:{ [id]:ok === null ? { ok:null } : { ok, q:ok ? q : 0, q0:b.q, d:b.d, vd:SS.date, by:String(SS.who), byN:ss_name(SS.who), at:ck_nowIso() } } }); SS.dirty = true; setTimeout(ss_render, 50);
}
function ss_bvCards(part){
  const pend = ss_bvPend(), v = ss_bvNow(); let h = '';
  if(part !== 'done') pend.forEach(b=>{ const x = (v.v || {})[b.id] || {}, has = x.qv !== undefined && x.qv !== null;
    h += `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><span class="ss-ttl" style="font-size:16px">Achat du ${esc(ck_frDate(b.d))}</span><span class="ss-chip c-a">reçu automatiquement</span></div><div class="ss-note">Dépenses : ${ss_fg(b.q)}. Compté automatiquement dans le bilan à l’heure de l’achat, non confirmé par toi. Corrige le chiffre si besoin, puis ✓ Reçu (ou ✗ Refuser si rien n’est arrivé).</div><div class="ss-row"><span class="ss-lab">Poids reçu</span><div class="ss-fld"><input type="text" inputmode="decimal" autocomplete="off" class="${has ? '' : 'pre'}" data-k="bv|${esc(b.id)}|qv" data-def="${esc(ss_fmt(b.q))}" value="${esc(ss_fmt(has ? x.qv : b.q))}" onfocus="this.select()" onblur="ss_blur(this)"><span class="u">g</span></div></div><div class="ss-two" style="margin-top:8px"><button class="ss-cta" onclick="ss_bvSet(${ck_a(b.id)},true)">✓ Reçu</button><button class="ss-cta red" onclick="ss_bvSet(${ck_a(b.id)},false)">✗ Refuser</button></div></div>`; });
  const done = ss_buyList((SS.buy || []).concat(SS.prevBuys || [])).filter((b, i, a)=>a.findIndex(z=>z.id === b.id) === i && b.d >= SS_BV_FROM && ss_bvSt(b, v) !== 'wait');
  if(part !== 'pend' && done.length) h += `<div class="ss-card" style="padding:10px 14px"><div class="ss-note" style="margin:0 0 6px">Achats traités</div>` + done.map(b=>{ const x = (v.v || {})[b.id] || {}; return `<div class="ss-kv" style="align-items:center"><span>${esc(ck_frDate(b.d))} · ${x.ok ? 'reçu ' + ss_fg(x.q) : 'refusé ' + ss_fg(b.q)}</span>${ss_isAdm() ? `<button class="ss-bt" style="height:30px;font-size:12px;flex:none" onclick="ss_bvSet(${ck_a(b.id)},null)">Remettre à valider</button>` : ''}</div>`; }).join('') + '</div>';
  return h;
}
function ss_cutOk(id){
  ss_syncInputs(); const doc = ss_doc(SS.date), e = (doc.ev || {})[id] || {}, f = e.f || {}, sum = ss_n(f.w) + ss_n(f.h) + ss_n(f.s), av = ss_today().cut.avail;
  if(!(sum > 0)){ SS.err = 'Saisis au moins une partie.'; return ss_render(); }
  if(av !== null && sum > av + 0.5){ SS.err = 'La somme des parties (' + ss_fg(sum) + ') dépasse ce qui reste à découper (' + ss_fg(Math.max(0, av)) + ').'; return ss_render(); }
  SS.err = ''; const now = ck_nowIso(), rem = av === null ? 0 : Math.round(av - sum);
  ck_write('ss_' + SS.date, { ssdate:SS.date, ev:{ [id]:{ ok:true, at:now, f:{ av:av === null ? 0 : av } } } });
  if(rem > 0){ ss_cl(rem); SS.gap = { id, sum, av, rem }; ss_render(); } else { ss_cl(0); SS.draft = {}; ss_render(); }
}
function ss_cutFixHtml(d){
  const f = d.f || {}, fld = (k, lb)=>`<div class="ss-row"><span class="ss-lab">${lb}</span><div class="ss-fld"><input type="text" inputmode="decimal" autocomplete="off" id="cfx_${k}" value="${esc(ss_fmt(ss_n(f[k])))}" onfocus="this.select()"><span class="u">g</span></div></div>`;
  return `<div style="margin-top:10px">${fld('w', 'Partie chaude · wok')}${fld('h', 'Partie chaude · à hacher')}${fld('s', 'Partie sushi')}<button class="ss-cta" onclick="ss_cutFix(${ck_a(d.id)})">✓ Enregistrer la correction</button><button class="ss-bt" style="width:100%;margin-top:8px" onclick="SS.cutFx=null;ss_render()">Annuler</button><div class="ss-note" style="margin:6px 0 0">La réception du Chaud et du Sushi est corrigée en même temps, et la correction reste dans le Journal.</div></div>`;
}
function ss_cutFix(id){   // admin : corrige une découpe validée et les réceptions qui en dépendent
  if(!ss_isAdm()) return; const D = SS.date, doc = ss_doc(D), c = (doc.ev || {})[id]; if(!c) return; const nf = {};
  for(const k of ['w', 'h', 's']){ const el = document.getElementById('cfx_' + k), v = ck_num(el ? el.value : ''); if(v === null || v < 0){ SS.err = 'Pesée invalide.'; return ss_render(); } nf[k] = v; }
  const now = ck_nowIso(), old = { w:ss_n((c.f || {}).w), h:ss_n((c.f || {}).h), s:ss_n((c.f || {}).s) }, ev = { [id]:{ f:nf, cor:{ at:now, byN:'Admin', de:(c.cor && c.cor.de) || old }, h:{ [Date.now()]:{ k:'découpe', o:old.w + '/' + old.h + '/' + old.s, n:nf.w + '/' + nf.h + '/' + nf.s, w:'Admin', a:now } } } };
  [['Wok', ['w', 'h']], ['Sushi', ['s']]].forEach(a=>{ const rid = 'r_' + id + '_' + a[0], r = (doc.ev || {})[rid]; if(!r) return; const f = {}; a[1].forEach(k=>{ f[k] = nf[k]; });
    ev[rid] = a[1].some(k=>nf[k] > 0) ? { f, pr:Object.assign({}, f), mode:'w', cor:{ at:now, by:'admin', byN:'Admin', de:(r.cor && r.cor.de) || Object.assign({}, r.f || {}) } } : { del:true, delBy:'Admin', delAt:now }; });
  SS.err = ''; SS.cutFx = null; ck_write('ss_' + D, { ssdate:D, ev }); SS.dirty = true; ss_render();
}
function ss_cl(left){ ck_write('ss_' + SS.date, { ssdate:SS.date, cl:Math.max(0, Math.round(left)), clb:ss_buyG(SS.buy) }); }
function ss_cutCancel(id){
  if(!confirm('Annuler cette découpe ?')) return; const w = { del:true, delBy:ss_name(SS.who), delAt:ck_nowIso() }, evs = { [id]:w };
  Object.keys(ss_doc(SS.date).ev || {}).forEach(k=>{ const o = ss_doc(SS.date).ev[k]; if(o && (o.t === 'loss' || o.t === 'rec') && o.cut === id) evs[k] = w; });
  ck_write('ss_' + SS.date, { ssdate:SS.date, ev:evs }); SS.draft = {}; SS.gap = null;
  const av = ss_today().cut.avail; if(av !== null && av !== undefined) ss_cl(Math.max(0, av)); ss_render();
}
function ss_gapDo(ch){
  const g = SS.gap; if(!g) return; const now = ck_nowIso();
  if(ch === 'loss'){ ck_write('ss_' + SS.date, { ssdate:SS.date, ev:{ ['l_' + g.id]:{ t:'loss', by:String(SS.who), byN:ss_name(SS.who), at:now, cut:g.id, f:{ q:g.rem } } } }); ss_cl(0); }
  else ss_cl(g.rem);
  SS.gap = null; SS.draft = {}; ss_render();
}
function ss_syncInputs(){ document.querySelectorAll('#ss-root input[data-k]').forEach(el=>{ if(document.activeElement === el) el.blur(); }); }

/* ---------- niveaux : Réception | Service | Fin + pastilles d'ingrédients ---------- */
const SS_ING = [{ k:'poulet', n:'Poulet', ic:'🍗' }, { k:'crev', n:'Crevette L2', ic:'🦐' }, {k:'sal',n:'Saumon',ic:'🐟'}, { k:'gam', n:'Gamba', ic:'🦞', po:'Wok' }, { k:'avo', n:'Avocat', ic:'🥑', po:'Sushi' }, { k:'vh', n:'Viande hachée', ic:'🥩', po:'Wok' }, { k:'inv', n:'Inventaire', ic:'📋', iv:1 }];
function ss_finCur(P){ const S = ss_svcCur(); return S ? (ss_finSheets(P)[S].o || {}) : (((ss_doc(SS.date).fin || {})[P]) || {}); }
function ss_ingSt(g, P, lv){
  const doc = ss_doc(SS.date), evs = ss_evs(doc);
  if(g.k === 'inv'){ const L = ss_ivList(P), n = L.filter(x=>{ const t = ss_ivToday(x.id); return !(t && t.q !== null && t.q !== undefined); }).length; return { s:!L.length ? 'none' : n ? 'todo' : 'done', n }; }
  if(g.k === 'crev'){
    if(lv === 'rec'){ if(P === 'Wok') return { s:'none', n:0 }; const dl = ss_resEvs(ss_resNow()).filter(e=>e.t === 'out' && e.d === SS.date); if(!dl.length) return { s:'none', n:0 }; const pd = dl.filter(e=>!e.ok).length; return { s:pd ? 'todo' : 'done', n:pd }; }
    if(lv === 'svc') return { s:evs.some(e=>e.p === P && (e.t === 'dc' || e.t === 'cc' || e.t === 'cp')) ? 'done' : 'todo', n:0 };
    if(P === 'Wok') return { s:'none', n:0 };
    const fc = ss_finCur(P); return { s:Object.keys(fc.f || {}).some(k=>/^cr_/.test(k)) ? 'done' : 'todo', n:0 };
  }
  if(g.k === 'sal'){
    const buys = ss_buyCrev(SS.buy, ss_salName());
    if(lv === 'rec'){ if(P === 'Wok') return { s:'none', n:0 }; const dl = ss_resEvs(ss_resNow(), 's').filter(e=>e.t === 'out' && e.d === SS.date), pd = dl.filter(e=>!e.ok).length, d1 = evs.some(e=>e.t === 'd1' && e.ok); if(!dl.length && !buys.length && !d1) return { s:'none', n:0 }; const n = pd + (buys.length && !d1 ? 1 : 0); return { s:n ? 'todo' : 'done', n }; }
    if(lv === 'svc') return { s:evs.some(e=>e.p === P && (e.t === 'nt' || e.t === 'sp') && e.ok) ? 'done' : 'todo', n:0 };
    if(P === 'Wok') return { s:'none', n:0 };
    const fc = ss_finCur(P); return { s:Object.keys(fc.f || {}).some(k=>/^sm_/.test(k)) ? 'done' : 'todo', n:0 };
  }
  if(g.k === 'gam'){
    if(P !== 'Wok') return { s:'none', n:0 };
    const bs = ss_gaBuys(), dl = ss_resEvs(ss_resNow(), 'g').filter(e=>e.t === 'out' && e.d === SS.date);
    if(lv === 'rec'){ const n = bs.filter(b=>b.st === 'wait').length + dl.filter(e=>!e.ok).length; if(!n && !bs.some(b=>b.v.vd === SS.date) && !dl.length) return { s:'none', n:0 }; return { s:n ? 'todo' : 'done', n }; }
    if(lv === 'svc') return { s:evs.some(e=>(e.t === 'gd' || e.t === 'gn') && (e.ok || e.no)) ? 'done' : 'todo', n:0 };
    const fc = ss_finCur(P); return { s:Object.keys(fc.f || {}).some(k=>/^ga_/.test(k)) ? 'done' : 'todo', n:0 };
  }
  if(g.k === 'vh'){
    if(P !== 'Wok') return { s:'none', n:0 };
    if(lv === 'rec'){ const bs = ss_vhBuys(), n = bs.filter(b=>b.st === 'wait').length; if(!n && !bs.some(b=>b.v.vd === SS.date)) return { s:'none', n:0 }; return { s:n ? 'todo' : 'done', n }; }
    if(lv === 'svc') return { s:evs.some(e=>e.t === 'vg' && e.no) ? 'done' : 'todo', n:0 };
    const fv = ss_finCur(P); return { s:Object.keys(fv.f || {}).some(k=>/^vh_/.test(k)) ? 'done' : 'todo', n:0 };
  }
  if(g.k === 'avo'){
    if(P !== 'Sushi') return { s:'none', n:0 };
    if(lv === 'rec'){ const bs = ss_avBuys(), n = bs.filter(b=>b.st === 'wait').length; if(!n && !bs.some(b=>b.v.vd === SS.date)) return { s:'none', n:0 }; return { s:n ? 'todo' : 'done', n }; }
    if(lv === 'svc') return { s:evs.some(e=>e.t === 'av' && e.ok) ? 'done' : 'todo', n:0 };
    const fc = ss_finCur(P); return { s:Object.keys(fc.f || {}).some(k=>/^av_/.test(k)) ? 'done' : 'todo', n:0 };
  }
  if(g.k !== 'poulet') return { s:'none', n:0 };
  if(lv === 'rec'){
    const cuts = evs.filter(e=>e.t === 'cut' && e.ok && (P === 'Wok' ? ss_n(e.f.w) > 0 || ss_n(e.f.h) > 0 : ss_n(e.f.s) > 0));
    if(!cuts.length) return { s:'none', n:0 };
    const pend = cuts.filter(c=>{ const r = (doc.ev || {})['r_' + c.id + '_' + P]; return !(r && r.ok); }).length;
    return { s:pend ? 'todo' : 'done', n:pend };
  }
  if(lv === 'svc'){ const ty = P === 'Wok' ? ['fn', 'fg'] : ['cr']; return { s:evs.some(e=>ty.indexOf(e.t) >= 0 && !e.del) ? 'done' : 'todo', n:0 }; }
  const fo = ss_finCur(P); return { s:Object.keys(fo.f || {}).filter(k=>!/^(cr_|ga_|av_|vh_)/.test(k)).length ? 'done' : 'todo', n:0 };
}
function ss_ingBar(P, lv){
  const col = { todo:'#FFCB66', done:'#7FE3A6', none:'#6B756F' };
  const ings = SS_ING.filter(g=>ss_ingOn(g.k) && (!g.po || g.po === P) && (!g.iv || ss_ivList(P).length)); if(ings.length < 2) return '';
  return `<div class="ss-ings">${ings.map(g=>{ const st = ss_ingSt(g, P, lv); return `<button class="ss-ing ${g.k === SS.ing ? 'on' : ''}" onclick="SS.ing=${ck_a(g.k)};${P === 'Wok' && (g.k === 'crev' || g.k === 'sal') ? "SS.wt='farce';" : ''}ss_render()">${g.ic} ${esc(g.n)}<i style="background:${col[st.s]}"></i>${st.n ? `<small>${st.n}</small>` : ''}</button>`; }).join('')}</div>`;
}

/* ---------- Wok ---------- */
function ss_wokHtml(){
  if((SS.ing === 'inv' && !ss_ivList('Wok').length) || SS.ing === 'avo') SS.ing = 'poulet';
  const lv = SS.wt === 'farce' ? 'svc' : SS.wt;
  let h = ss_top('Chaud', ck_frDate(SS.date), ss_isAdm() ? "SS.who=null;SS.view='';ss_render()" : '') + ss_ban() + ss_seg([['rec', 'Réception'], ['farce', 'Service'], ['fin', 'Fin'], ['ec', 'Écart']], SS.wt, 'ss_setWt') + ss_ingBar('Wok', lv === 'ec' ? 'fin' : lv);
  if(SS.ing === 'inv') return h + ss_ivHtml('Wok');
  if(SS.wt === 'ec') return h + ss_ecHtml('Wok');
  if(SS.ing === 'sal') return h + (SS.wt === 'farce' ? ss_saSvc('Wok') : '<div class="ss-empty">Rien à faire ici pour le saumon.<br>Tout se passe en Service.</div>');
  if(SS.ing === 'gam') return h + (SS.wt === 'rec' ? ss_gaRec() : SS.wt === 'farce' ? ss_gaSvc() : ss_gaFin());
  if(SS.ing === 'vh') return h + (SS.wt === 'rec' ? ss_vhRec() : SS.wt === 'farce' ? ss_vhSvc() : ss_vhFin());
  if(SS.ing === 'crev') return h + (SS.wt === 'farce' ? ss_crSvc('Wok') : '<div class="ss-empty">Rien à faire ici pour la crevette L2.<br>Tout se passe en Service.</div>');
  return h + (SS.wt === 'rec' ? ss_recHtml('Wok') : SS.wt === 'farce' ? ss_farceHtml() : ss_finHtml('Wok'));
}
const ss_setWt = (v)=>{ SS.wt = v; SS.err = ''; ss_render(); }, ss_setSt = (v)=>{ SS.st = v; SS.err = ''; ss_render(); };
function ss_recHtml(P){
  const doc = ss_doc(SS.date), evs = ss_evs(doc), cuts = evs.filter(e=>e.t === 'cut' && e.ok && (P === 'Wok' ? ss_n(e.f.w) > 0 || ss_n(e.f.h) > 0 : ss_n(e.f.s) > 0));
  if(!cuts.length) return '<div class="ss-empty">Rien n’a encore été préparé par l’aide cuisinier.</div>';
  const isOk = (c)=>{ const r = (doc.ev || {})['r_' + c.id + '_' + P]; return !!(r && r.ok); };
  const ordered = cuts.filter(c=>!isOk(c)).concat(cuts.filter(isOk).reverse());
  return ordered.map(c=>{
    const rid = 'r_' + c.id + '_' + P, r = (doc.ev || {})[rid], flds = P === 'Wok' ? [['w', 'Poulet wok'], ['h', 'Poulet à hacher']] : [['s', 'Poulet sushi (cru)']];
    if(r && r.ok && ss_isAdm() && SS.rcor === rid){
      const d = SS.rd[rid] || {};
      return `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><span class="ss-ttl" style="font-size:16px">Réception de ${esc(ss_hm(c.at))}</span><span class="ss-chip c-a">correction</span></div>`
        + flds.map(x=>`<div class="ss-row"><span class="ss-lab">${esc(x[1])}</span><div class="ss-fld"><input type="text" inputmode="decimal" autocomplete="off" data-r="${esc(rid)}|${x[0]}" value="${esc(ss_fmt(d[x[0]] !== undefined ? d[x[0]] : ss_n((r.f || {})[x[0]])))}" onfocus="this.select()" oninput="ss_rdIn(this)"><span class="u">g</span></div></div>`).join('')
        + `<div class="ss-note">Préparé par l’aide : ${esc(flds.map(x=>ss_fg(ss_n((r.pr || {})[x[0]])) + ' ' + x[1].toLowerCase()).join(' · '))}. Saisie actuelle : ${esc(flds.map(x=>ss_fg(ss_n((r.f || {})[x[0]]))).join(' · '))}.</div>`
        + `<button class="ss-cta" id="rc_${esc(rid)}" onclick="ss_recFix(${ck_a(c.id)},${ck_a(P)})">✓ Enregistrer la correction</button><button class="ss-bt" style="width:100%;margin-top:8px" onclick="SS.rcor=null;delete SS.rd[${ck_a(rid)}];ss_render()">Annuler</button></div>`;
    }
    if(r && r.ok){
      return `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><span class="ss-ttl" style="font-size:16px">Réception de ${esc(ss_hm(c.at))}</span><span style="display:flex;align-items:center;gap:8px"><span class="ss-chip c-g">validée ${esc(ss_hm(r.vat || r.at))}</span>${ss_isAdm() ? `<button class="ss-bt" style="height:30px;font-size:12px" onclick="SS.rcor=${ck_a(rid)};delete SS.rd[${ck_a(rid)}];ss_render()">Corriger</button>` : ''}</span></div>`
        + flds.map(x=>{ const pr = ss_n((r.pr || {})[x[0]]), g = ss_n((r.f || {})[x[0]]); return `<div class="ss-kv"><span>${esc(x[1])}</span><span>${ss_fg(g)}${g !== pr ? ` <span class="ss-chip ${g < pr ? 'c-a' : 'c-b'}">${g < pr ? 'perte ' + ss_fg(pr - g) : 'en plus ' + ss_fg(g - pr)}</span>` : ''}</span></div>`; }).join('')
        + `<div class="ss-note" style="margin:8px 0 0">${r.cor ? 'Corrigée par ' + esc(r.cor.byN || 'l’admin') + ' à ' + esc(ss_hm(r.cor.at)) : r.mode === 'w' ? 'Pesée du cuisinier' : 'Validée telle quelle'}</div></div>`;
    }
    const d = SS.rd[rid] || {};
    return `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><span class="ss-ttl" style="font-size:16px">Réception de ${esc(ss_hm(c.at))}</span><span class="ss-chip c-a">reçu automatiquement</span></div>`
      + flds.map(x=>`<div class="ss-row"><span class="ss-lab">${esc(x[1])}</span><div class="ss-fld"><input type="text" inputmode="decimal" autocomplete="off" class="${d[x[0]] !== undefined ? '' : 'pre'}" data-r="${esc(rid)}|${x[0]}" value="${esc(ss_fmt(d[x[0]] !== undefined ? d[x[0]] : ss_n(c.f[x[0]])))}" onfocus="this.select()" oninput="ss_rdIn(this)"><span class="u">g</span></div></div>`).join('')
      + `<div class="ss-note">Compté automatiquement dans le bilan : ${esc(flds.map(x=>ss_fg(ss_n(c.f[x[0]])) + ' ' + x[1].toLowerCase()).join(' · '))} (Aide, ${esc(ss_hm(c.at))}). Non confirmé par toi : valide tel quel ou corrige la pesée.</div><button class="ss-cta" id="rb_${esc(rid)}" onclick="ss_recOk(${ck_a(c.id)},${ck_a(P)})">✓ ${Object.keys(d).length ? 'Valider ma pesée' : 'Valider tel quel'}</button></div>`;
  }).join('');
}
function ss_rdIn(el){
  const a = el.getAttribute('data-r').split('|'), rid = a[0], f = a[1]; el.classList.remove('pre'); (SS.rd[rid] = SS.rd[rid] || {})[f] = el.value;
  const b = document.getElementById('rb_' + rid); if(b) b.textContent = '✓ Valider ma pesée';
}
function ss_recFix(cutId, P){
  if(!ss_isAdm()) return;
  const doc = ss_doc(SS.date), rid = 'r_' + cutId + '_' + P, r = (doc.ev || {})[rid], d = SS.rd[rid] || {}, flds = P === 'Wok' ? ['w', 'h'] : ['s'], f = {}; if(!r || !r.ok) return;
  for(const k of flds){ if(d[k] !== undefined){ const v = ck_num(d[k]); if(v === null || v < 0){ SS.err = 'Pesée invalide.'; return ss_render(); } f[k] = v; } else f[k] = ss_n((r.f || {})[k]); }
  const de = r.cor && r.cor.de ? r.cor.de : Object.assign({}, r.f || {});
  SS.err = ''; SS.rcor = null; ck_write('ss_' + SS.date, { ssdate:SS.date, ev:{ [rid]:{ f, mode:'w', cor:{ at:ck_nowIso(), by:String(SS.who || 'admin'), byN:'Admin', de } } } });
  delete SS.rd[rid]; ss_render();
}
function ss_recOk(cutId, P){
  const doc = ss_doc(SS.date), c = (doc.ev || {})[cutId], rid = 'r_' + cutId + '_' + P, d = SS.rd[rid] || {}, flds = P === 'Wok' ? ['w', 'h'] : ['s'], f = {}, pr = {}; if(!c) return;
  for(const k of flds){ pr[k] = ss_n((c.f || {})[k]); if(d[k] !== undefined){ const v = ck_num(d[k]); if(v === null || v < 0){ SS.err = 'Pesée invalide.'; return ss_render(); } f[k] = v; } else f[k] = pr[k]; }
  SS.err = ''; ck_write('ss_' + SS.date, { ssdate:SS.date, ev:{ [rid]:{ t:'rec', p:P, cut:cutId, ok:true, mode:Object.keys(d).length ? 'w' : 'as', by:String(SS.who), byN:ss_name(SS.who), at:c.at || ck_nowIso(), vat:ck_nowIso(), f, pr, svc:ss_svcCur() || null } } });
  delete SS.rd[rid]; ss_render();
}

/* ---------- farce ---------- */
function ss_lotCard(e, type){
  const f = e.f || {}, nem = type === 'fn', id = e.id, g = nem && ss_n(f.n) > 0 && ss_n(f.m) > 0 ? ss_n(f.m) / ss_n(f.n) : null;
  const locked = ss_locked(((e.fa || {}).n) || ((e.fa || {}).u) || ''),
    cancel = (e.no || (nem && (ss_n(f.u) > 0 || ss_n(f.f) > 0))) && !locked ? `<button class="ss-bt" style="height:30px;font-size:12px" onclick="ss_cancel(${ck_a(id)})">Annuler le lot</button>` : '';
  let mise = '';
  if(nem){
    const stored = ss_n(f.m) > 0, def = stored ? 0 : ss_fnAvail(id), has = stored ? ' done' : '', lk = ss_locked(ss_ffa(e, 'm')) ? ' lk' : '';
    mise = `<div class="ss-row"><span class="ss-lab">Farce mise dans les nems${stored ? '' : ` <span class="ss-sub" id="fs_${esc(id)}">${ss_fmSub(def)}</span>`}</span><div class="ss-fld${has}${lk}"><input type="text" inputmode="decimal" autocomplete="off" class="${stored ? '' : 'pre'}" data-k="${esc('ev|' + id + '|m')}" ${stored ? '' : `data-def="${esc(ss_fmt(def))}"`} value="${esc(ss_fmt(stored ? f.m : def))}" ${lk ? 'readonly' : ''} onfocus="this.select()" oninput="this.classList.remove('pre')" onblur="ss_blur(this)"><span class="u">g</span></div></div>`;
  }
  return `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><span class="ss-ttl" style="font-size:16px">${e.no ? 'Lot ' + esc(e.no) : 'Nouveau lot'}</span>${cancel}</div>`
    + ss_row('Poulet haché utilisé' + (nem ? ' (facultatif)' : ''), `ev|${id}|u`, ss_fval(e, 'u'), 'g', ss_ffa(e, 'u')) + ss_row('Farce obtenue' + (nem ? ' (nouvelle, facultatif)' : ''), `ev|${id}|f`, ss_fval(e, 'f'), 'g', ss_ffa(e, 'f')) + mise + (nem ? ss_row('Pièces de nem obtenues', `ev|${id}|n`, ss_fval(e, 'n'), 'pcs', ss_ffa(e, 'n')) : '')
    + (e.no ? `<div class="ss-res rs-i"><span>${esc(e.no)}${e.mp ? ' · farce proposée' : ''}</span><span>${g !== null ? ss_fmt(g) + ' g par nem' : 'lot créé'}</span></div>` : `<div class="ss-note" style="margin:8px 0 0">${nem ? 'Le lot est créé tout seul dès que les pièces sont saisies.' : 'Le lot est créé tout seul dès que les cases sont remplies.'}</div>`) + '</div>';
}
function ss_farceHtml(){
  const doc = ss_doc(SS.date), type = SS.ft === 'nem' ? 'fn' : 'fg', evs = ss_evs(doc).filter(e=>e.t === type);
  let h = `<div class="ss-card"><span class="ss-lab" style="margin:0">Quelle farce ?</span><div class="ss-tog"><button class="${SS.ft === 'nem' ? 'on' : ''}" onclick="SS.ft='nem';ss_render()">Nem</button><button class="${SS.ft === 'gyoza' ? 'on' : ''}" onclick="SS.ft='gyoza';ss_render()">Gyoza</button></div></div>`;
  const dId = ss_curDraft(type), dr = (doc.ev || {})[dId];
  h += ss_lotCard(dr ? Object.assign({ id:dId }, dr) : { id:dId, f:{}, fa:{} }, type);
  h += ss_svcSplit('Wok', evs.slice().reverse().filter(e=>e.id !== dId), e=>ss_lotCard(e, type), e=>ss_n((e.f || {}).f));
  return h;
}

/* ---------- fin de service ---------- */
const SS_FIN = {
  Wok:[{ t:'1 · Pièces de nem', c:'#8FC8FF', r:[['nem_pcs', 'Pièces de nem restantes', 'pcs']] }, { t:'2 · Restant', c:'#7FE3A6', r:[['r_wok', 'Poulet wok', 'g'], ['r_hac', 'Poulet à hacher', 'g'], ['r_fn', 'Farce nem', 'g'], ['r_fg', 'Farce gyoza', 'g']] },
    { t:'3 · Pertes', c:'#FF9A8C', r:[['p_wok', 'Poulet wok', 'g'], ['p_hac', 'Poulet à hacher', 'g'], ['p_fn', 'Farce nem', 'g'], ['p_nem', 'Pièces de nem', 'pcs'], ['p_fg', 'Farce gyoza', 'g']] }],
  Sushi:[{ t:'1 · Restant', c:'#7FE3A6', r:[['r_cru', 'Poulet cru restant', 'g']] }, { t:'2 · Pertes', c:'#FF9A8C', r:[['p_cru', 'Perte de poulet cru', 'g']] }, { t:'3 · Crispy restant et jeté', c:'#FFCB66', r:[['c_rest', 'Crispy restant et jeté (y compris tombé)', 'g']] }]
};
function ss_finHas(fo){ const f = (fo || {}).f || {}; return Object.keys(f).some(k=>f[k] !== null && f[k] !== undefined); }
function ss_finDone(P){ ck_write('ss_' + SS.date, { ssdate:SS.date, fin:{ [P]:{ done:ck_nowIso() } } }); SS.dirty = true; ss_render(); }
function ss_finArch(P){   // range la fiche du matin (fiche en cours) dans finA et vide les cases pour le soir
  const D = SS.date, fo = ((ss_doc(D).fin || {})[P]) || {}, f = fo.f || {}, ks = Object.keys(f).filter(k=>f[k] !== null && f[k] !== undefined); if(!ks.length) return;
  const fa = fo.fa || {}, at = fo.done || ks.map(k=>fa[k] || '').sort().pop() || ck_nowIso(), id = 'a' + Date.now().toString(36), clr = {}; ks.forEach(k=>{ clr[k] = null; });
  ck_write('ss_' + D, { ssdate:D, finA:{ [P]:{ [id]:{ f:Object.assign({}, f), fa:Object.assign({}, fa), fb:Object.assign({}, fo.fb || {}), fe:Object.assign({}, fo.fe || {}), by:String(fo.by || ''), byN:fo.byN || '', at, svc:'m' } } }, fin:{ [P]:{ f:clr, fa:clr, fb:clr, fe:clr, by:'', byN:'', done:null, svc:null } } });
}
const ss_finAids = (A)=>Object.keys(A || {}).filter(i=>A[i] && !A[i].mg).sort((a, b)=>String(A[a].at || '').localeCompare(String(A[b].at || '')));
/* ---------- matin / soir : une seule fiche de Fin par poste (Chaud, Sushi) et par service ----------
   Le cuisinier choisit son service à la connexion (SS.svc, une fois par jour). Tous les cuisiniers d'un même poste
   et d'un même service remplissent la MÊME fiche : un 2e cuisinier ne crée plus de « relève ».
   ss_<date>.fin.<P>.svc = 'm'|'s' : service de la fiche en cours · finA.<P>.<id>.svc = 'm' : fiche du matin rangée quand le soir commence.
   Anciennes fiches sans svc : classées par l'heure (avant 19 h = matin). */
const SS_SVC_H = 19;
const ss_svcI = (S)=>S === 'm' ? '☀️' : '🌙', ss_svcN = (S)=>S === 'm' ? 'matin' : 'soir';
const ss_finT0 = (fo)=>{ const fa = (fo || {}).fa || {}; return Object.keys(fa).map(k=>fa[k]).filter(Boolean).sort()[0] || ''; };
const ss_finT1 = (fo)=>{ const fa = (fo || {}).fa || {}; return (fo || {}).done || Object.keys(fa).map(k=>fa[k]).filter(Boolean).sort().pop() || ''; };
function ss_svcGuess(D, iso){ const t = Date.parse(iso || ''); if(isNaN(t)) return 's'; return t < new Date(D + 'T' + String(SS_SVC_H).padStart(2, '0') + ':00:00').getTime() ? 'm' : 's'; }
function ss_finSheets(P, D){
  D = D || SS.date; const doc = ss_doc(D), A = (doc.finA || {})[P] || {}, fo = (doc.fin || {})[P] || {}, has = ss_finHas(fo);
  const arch = ss_finAids(A).map(id=>({ id, o:A[id], s:A[id].svc || ss_svcGuess(D, A[id].at || ss_finT0(A[id])) }));
  const mA = arch.filter(a=>a.s === 'm').pop() || null, lS = fo.svc || (mA ? 's' : has ? ss_svcGuess(D, ss_finT0(fo)) : '');
  return { D, fo, has, arch, mA, lS,
    m: has && lS === 'm' ? { live:1, o:fo } : mA ? { id:mA.id, o:mA.o } : has ? { nw:1, o:{} } : { live:1, o:fo },
    s: has && lS === 's' ? { live:1, o:fo } : { live:1, o:{}, arch:has && lS === 'm' } };
}
function ss_finPut(P, S, f, v, el){   // enregistre une case de la fiche du service S ; renvoie false si rien n'a changé
  const D = SS.date, now = ck_nowIso(), who = SS.who || '', adm = ss_isAdm(), byN = !who && adm ? 'Admin' : ss_name(who), X = ss_finSheets(P, D), T = X[S];
  const fo = T.o || {}, old = fo.f && fo.f[f] !== undefined ? fo.f[f] : null;
  if(old === v || (old === null && v === null)) return false;
  if(fo.fa && fo.fa[f] && ss_locked(fo.fa[f])){ if(el) el.value = old === null ? '' : ss_fmt(old); return false; }
  if(T.arch) ss_finArch(P);
  const o = { f:{ [f]:v } };
  if(!adm){ if(!T.live && fo.by){} else { o.by = String(who); o.byN = byN; } if(!(fo.fa && fo.fa[f])) o.fb = { [f]:{ n:byN } }; }
  else { if(!fo.by){ o.by = 'admin'; o.byN = 'Admin'; } if(old !== null) o.fe = { [f]:{ n:'Admin', a:now } }; }
  if(!(fo.fa && fo.fa[f])) o.fa = { [f]:now }; if(old !== null) o.h = { [Date.now()]:{ k:f, o:old, n:v === null ? '' : v, w:byN, a:now } };
  if(T.live){ o.svc = S; ck_write('ss_' + D, { ssdate:D, fin:{ [P]:o } }); }
  else {
    let id = T.id; if(T.nw){ id = 'a' + Date.now().toString(36); o.svc = 'm'; const t0 = Date.parse(ss_finT0(X.fo)), lim = new Date(D + 'T' + String(SS_SVC_H).padStart(2, '0') + ':00:00').getTime(); o.at = new Date(Math.min(isNaN(t0) ? lim : t0 - 1000, lim)).toISOString(); }
    ck_write('ss_' + D, { ssdate:D, finA:{ [P]:{ [id]:o } } });
  }
  return true;
}
function ss_finHtml2(P, tpl, nn){   // admin : deux colonnes Matin | Soir, chacune modifiable
  const X = ss_finSheets(P), mo = X.m.o || {}, so = X.s.o || {}, rf = mo.f || {}, lf = so.f || {};
  const col = (ic, lb, who, at)=>`<div><div class="ss-c2t">${ic} ${lb}</div><div class="ss-c2s">${esc(who || '—')}${at ? ' · ' + esc(ss_hm(at)) : ''}</div></div>`;
  const hd = `<div class="ss-c2">${col('☀️', 'Matin', mo.byN, mo.at || ss_finT1(mo))}${col('🌙', 'Soir', so.byN, ss_finT1(so))}</div>`;
  return (tpl || SS_FIN[P]).map(sc=>{
    const ed = []; sc.r.forEach(r=>{ const a = (mo.fe || {})[r[0]], b = (so.fe || {})[r[0]]; if(a) ed.push(r[1] + ' (Matin) · ' + a.n + ' ' + ss_hm(a.a)); if(b) ed.push(r[1] + ' (Soir) · ' + b.n + ' ' + ss_hm(b.a)); });
    return `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:${sc.c}"></span><b>${esc(sc.t)}</b></div>${sc.n ? `<div class="ss-note" style="margin:0 0 6px">${esc(sc.n())}</div>` : ''}${hd}${sc.r.map(r=>`<div class="ss-row"><span class="ss-lab">${esc(r[1])}</span><div class="ss-pair">${ss_ifld(`fin|${P}|${r[0]}|m`, rf[r[0]], r[2], '')}${ss_ifld(`fin|${P}|${r[0]}|s`, lf[r[0]], r[2], '')}</div></div>`).join('')}${ed.length ? `<div class="ss-note" style="margin:8px 0 0">✎ Corrigé par Admin : ${esc(ed.join(' ; '))}</div>` : ''}</div>`;
  }).join('') + ss_finDet(P, Object.assign({ svc:'m' }, mo), ss_finLabs(P)) + ss_finDet(P, Object.assign({ svc:'s' }, so), ss_finLabs(P)) + (nn ? '' : '<div class="ss-note" style="padding:0 4px">Une seule fiche par service : tous les cuisiniers du même poste et du même service remplissent la même colonne. L’heure et le nom du cuisinier sont conservés quand tu corriges.</div>');
}
function ss_finHtml(P, tpl, nn){
  if(ss_isAdm() && SS.who) return ss_finHtml2(P, tpl, nn);
  const S = ss_svcCur(); if(!S) return '<div class="ss-empty">Choisis d’abord ton service (matin ou soir).</div>';
  const X = ss_finSheets(P), T = X[S], fo = T.o || {}, has = ss_finHas(fo); let top = '', bot = '';
  const names = [...new Set(Object.keys(fo.fb || {}).map(k=>(fo.fb[k] || {}).n).filter(Boolean))], others = names.filter(n=>n !== ss_name(SS.who));
  top = `<div class="ss-banner ss-ban" style="margin-bottom:10px">${ss_svcI(S)} <b>Fin du service du ${ss_svcN(S)}</b>${has ? ` · commencée à ${esc(ss_hm(ss_finT0(fo)))}` : ''}</div>`;
  if(has && others.length) top += `<div class="ss-banner ss-ban wa" style="margin-bottom:10px">Déjà saisie par ${esc(others.join(', '))}. C’est la même fiche pour tout le service : vérifie, complète ou corrige. Ne refais pas une 2e saisie.</div>`;
  if(S === 's' && !has && X.mA) top += `<div class="ss-note" style="margin:0 2px 10px">Fin du matin enregistrée par ${esc(X.mA.o.byN || '—')} à ${esc(ss_hm(X.mA.o.at))}.</div>`;
  if(S === 'm' && X.has && X.lS === 's') top += `<div class="ss-banner ss-ban wa" style="margin-bottom:10px">Le service du soir a déjà commencé : tu modifies la fin du matin.</div>`;
  if(!nn && T.live && has && fo.by && String(fo.by) === String(SS.who)) bot = fo.done ? `<div class="ss-note" style="margin-top:8px">✓ Service terminé à ${esc(ss_hm(fo.done))}</div>` : `<button class="ss-cta" style="margin-top:6px" onclick="ss_finDone(${ck_a(P)})">✓ Terminer mon service</button><div class="ss-note" style="margin-top:6px">Facultatif : tes pesées sont déjà enregistrées avec l’heure.</div>`;
  return top + (tpl || SS_FIN[P]).map(s=>`<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:${s.c}"></span><b>${esc(s.t)}</b></div>${s.n ? `<div class="ss-note" style="margin:0 0 6px">${esc(s.n())}</div>` : ''}${s.r.map(r=>ss_row(r[1], `fin|${P}|${r[0]}`, (fo.f || {})[r[0]], r[2], (fo.fa || {})[r[0]])).join('')}</div>`).join('') + (nn ? '' : '<div class="ss-note" style="padding:0 4px">Chaque case s’enregistre dès que tu passes à la suivante. Correction possible pendant 1 heure.</div>') + ss_finDet(P, fo, ss_finLabs(P)) + bot;
}

/* ---------- service du cuisinier : ☀️ matin / 🌙 soir, choisi à la connexion une fois par jour ---------- */
const SS_SVK = 'ss_svc_v1';
function ss_svcCur(){
  if(ss_isAdm()) return ''; const me = ss_myCode(), d = ck_service0(); if(!me) return '';
  if(SS.svc && SS.svc.w === me && SS.svc.d === d) return SS.svc.s;
  try{ const x = JSON.parse(localStorage.getItem(SS_SVK) || 'null'); if(x && x.w === me && x.d === d && (x.s === 'm' || x.s === 's')){ SS.svc = x; return x.s; } }catch(e){}
  return '';
}
function ss_svcSet(S, ok){
  const h = new Date().getHours();
  if(!ok && ((S === 'm' && h >= SS_SVC_H) || (S === 's' && h >= 5 && h < 12))){ SS.svcQ = S; ss_render(); return; }
  const prev = ss_svcCur(), x = { w:ss_myCode(), d:ck_service0(), s:S, at:ck_nowIso() };
  SS.svcQ = null; SS.svcAsk = false; SS.svc = x; try{ localStorage.setItem(SS_SVK, JSON.stringify(x)); }catch(e){}
  if(prev !== S) ck_write('ss_' + x.d, { ssdate:x.d, svcLog:{ [Date.now()]:{ w:x.w, n:ss_name(x.w), de:prev || '', a:S, at:x.at } } });
  ss_render();
}
function ss_svcHtml(){
  const me = ss_myCode(), nm = ss_name(me), q = SS.svcQ, cur = ss_svcCur(), now = new Date(), hh = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  const top = ss_top('SOP Stock cuisine', nm, '');
  if(q) return top + `<div class="ss-card" style="text-align:center;padding:22px 16px"><div class="ss-ttl" style="font-size:19px;margin-bottom:8px">${ss_svcI(q)} Service du ${ss_svcN(q)} ?</div><div class="ss-note" style="margin-bottom:16px">Il est ${hh}. Tu es sûr de faire le service du ${ss_svcN(q)} ?</div><div class="ss-two"><button onclick="SS.svcQ=null;ss_render()">Non, revenir</button><button class="on" onclick="ss_svcSet('${q}',1)">Oui, je confirme</button></div></div>`;
  const sug = now.getHours() >= 5 && now.getHours() < 17 ? 'm' : 's';
  return top + `<div class="ss-card" style="text-align:center;padding:22px 16px"><div class="ss-ttl" style="font-size:19px;margin-bottom:6px">Bonjour ${esc(nm)}</div><div class="ss-note" style="margin-bottom:16px">Quel service fais-tu aujourd’hui ?</div><div class="ss-two">${['m', 's'].map(S=>`<button class="${S === sug ? 'on' : ''}" style="height:96px;font-size:19px" onclick="ss_svcSet('${S}')">${ss_svcI(S)} ${S === 'm' ? 'Matin' : 'Soir'}</button>`).join('')}</div><div class="ss-note" style="margin-top:12px">Tout ce que tu saisis aujourd’hui (réception, service, fin, inventaire) sera rangé dans ce service.</div>${cur ? `<button class="ss-bt" style="width:100%;margin-top:12px" onclick="SS.svcAsk=false;ss_render()">Garder le service du ${ss_svcN(cur)}</button>` : ''}</div>`;
}
const ss_svcChip = ()=>{ const S = ss_svcCur(); return S && ['aide', 'wok', 'sushi'].indexOf(SS.view) >= 0 ? ` <span onclick="SS.svcAsk=true;ss_render()" style="display:inline-block;margin-left:4px;padding:0 8px;border-radius:9px;border:1px solid var(--ss-ln3);cursor:pointer;white-space:nowrap">${ss_svcI(S)} ${S === 'm' ? 'Matin' : 'Soir'} ✎</span>` : ''; };
/* ---------- Service : saisies rangées en ☀️ matin / 🌙 soir ----------
   chaque saisie garde le service du cuisinier (ev.svc) ; anciennes saisies sans service : rangées par rapport à l'heure de la Fin du matin */
function ss_svcCut(P){ const X = ss_finSheets(P); if(X.mA) return Date.parse(X.mA.o.at || ss_finT1(X.mA.o)); if(X.has && X.lS === 'm') return Date.parse(ss_finT1(X.fo)); return NaN; }
function ss_evSvc(e, cut, P){   // service d'une saisie : celui choisi par le cuisinier ; ancienne saisie : celle du cuisinier qui a fait la Fin du matin = matin, sinon selon l'heure
  // farce de nem : rangée selon l'heure de saisie (comme la découpe), sauf si l'admin l'a déplacée
  if(e.t === 'fn' && e.at && !Object.keys(e.h || {}).some(k=>(e.h[k] || {}).k === 'svc')) return ss_cutSvc({ at:e.at }, 'Wok');
  if(e.svc === 'm' || e.svc === 's') return e.svc;
  if(P && e.by){ const X = ss_finSheets(P), mBy = X.mA ? String(X.mA.o.by || '') : '', sBy = X.has && X.lS === 's' ? String(X.fo.by || '') : ''; if(mBy && mBy !== 'admin' && String(e.by) === mBy && String(e.by) !== sBy) return 'm'; }
  const t = Date.parse(e.lat || e.at || ''); return isNaN(cut) || isNaN(t) ? '' : t > cut ? 's' : 'm';
}
function ss_svcSplit(P, list, card, sumF, unit){   // list : du plus récent au plus ancien
  if(!list.length) return '';
  const cut = ss_svcCut(P), g = { s:[], m:[], '':[] }, tm = (e)=>Date.parse(e.lat || e.at || '');
  list.forEach(e=>{ g[ss_evSvc(e, cut, P)].push(e); });
  if(!g.s.length && !g.m.length) return list.map(card).join('');
  if(g[''].length){ const ts = g.s.map(tm).filter(x=>!isNaN(x)), t0 = ts.length ? Math.min.apply(null, ts) : Infinity; g[''].forEach(e=>{ (tm(e) >= t0 ? g.s : g.m).push(e); }); const srt = (a, b)=>(tm(b) || 0) - (tm(a) || 0); g.s.sort(srt); g.m.sort(srt); }
  const hd = (S, L)=>{ const nm = [...new Set(L.map(e=>e.byN).filter(Boolean))].join(', '), tot = sumF ? L.reduce((a, e)=>a + (Number(sumF(e)) || 0), 0) : null, k = 'sv' + P + S + (L[0] ? L[0].t : ''), op = (SS.det || {})[k];
    return `<div class="ss-sh" style="margin:14px 4px 8px"><span class="ss-dot" style="background:${S === 'm' ? '#FFCB66' : '#8FC8FF'}"></span><b>${ss_svcI(S)} Service du ${ss_svcN(S)}</b><button onclick="ss_detTog('${k}')" style="margin-left:auto;font-size:12.5px;color:var(--ss-tx);text-align:right;background:var(--ss-card);border:1px solid var(--ss-ln3);border-radius:10px;padding:3px 9px;cursor:pointer">${esc(nm || '—')} · ${L.length}${tot !== null ? ' · <b>' + esc(ss_fg(tot, unit)) + '</b>' : ''} ${op ? '▴' : '▾'}</button></div>` + (op ? ss_evDet(L, sumF, unit) : ''); };
  return ['s', 'm'].map(S=>g[S].length ? hd(S, g[S]) + g[S].map(e=>card(e) + ss_evMoveBar(e, S)).join('') : '').join('');
}
/* ---------- détail des saisies (qui, quand, combien, corrections) ---------- */
function ss_hList(h, lab){ return Object.keys(h || {}).sort().map(t=>h[t]).filter(x=>x && x.k !== undefined).map(x=>`✎ ${esc(x.w || '?')} ${esc(ss_hm(x.a))} : ${lab && lab[x.k] ? esc(lab[x.k]) + ' ' : ''}${esc(x.k === 'svc' ? (x.o === 'm' ? 'matin' : 'soir') : ss_fmt(x.o))} → ${esc(x.k === 'svc' ? (x.n === 'm' ? 'matin' : 'soir') : x.n === '' ? 'vide' : ss_fmt(x.n))}`); }
function ss_detTog(k){ SS.det = SS.det || {}; SS.det[k] = !SS.det[k]; ss_render(); }
function ss_evDet(L, sumF, unit){
  return `<div class="ss-card" style="padding:8px 12px;margin:-2px 0 10px">${L.slice().sort((a, b)=>String(a.at || '').localeCompare(String(b.at || ''))).map(e=>{ const hs = ss_hList(e.h); return `<div style="padding:6px 0;border-top:1px solid var(--ss-ln2);font-size:13px"><div style="display:flex;justify-content:space-between;gap:8px"><span>${esc(ss_hm(e.at))} · <b>${esc(e.byN || '?')}</b>${e.no ? ' · ' + esc(e.no) : ''}</span><span style="font-weight:600">${sumF ? esc(ss_fg(Number(sumF(e)) || 0, unit)) : ''}</span></div>${hs.length ? `<div class="ss-note" style="margin:2px 0 0">${hs.join('<br>')}</div>` : ''}</div>`; }).join('')}</div>`;
}
function ss_evMove(id, S){   // admin : ranger une saisie dans l'autre service (suivi gardé dans h)
  if(!ss_isAdm()) return; const D = SS.date, e = (ss_doc(D).ev || {})[id]; if(!e) return; const P = e.p || (/^(cr|av|nt|d1)$/.test(e.t) ? 'Sushi' : 'Wok'), old = ss_evSvc(e, ss_svcCut(P), P) || '';
  ck_write('ss_' + D, { ssdate:D, ev:{ [id]:{ svc:S, h:{ [Date.now()]:{ k:'svc', o:old, n:S, w:'Admin', a:ck_nowIso() } } } } }); SS.dirty = true; ss_render();
}
const ss_evMoveBar = (e, S)=>ss_isAdm() ? `<div class="ss-note" style="margin:-6px 4px 12px;display:flex;justify-content:space-between;align-items:center">Rangé dans le service du ${ss_svcN(S)}<button class="ss-bt" style="height:28px;font-size:12px" onclick="ss_evMove(${ck_a(e.id)},'${S === 'm' ? 's' : 'm'}')">${ss_svcI(S === 'm' ? 's' : 'm')} Passer au ${S === 'm' ? 'soir' : 'matin'}</button></div>` : '';
function ss_finDet(P, fo, labs){
  const f = (fo || {}).f || {}, fa = fo.fa || {}, fb = fo.fb || {}, ks = Object.keys(f).filter(k=>f[k] !== null && f[k] !== undefined && labs[k]);
  if(!ks.length && !Object.keys(fo.h || {}).length) return '';
  const k0 = 'fin' + P + (fo.svc || ''), open = (SS.det || {})[k0];
  return `<button class="ss-bt" style="width:100%;margin:4px 0 8px" onclick="ss_detTog('${k0}')">📋 ${open ? 'Masquer' : 'Voir'} le détail${ss_isAdm() && fo.svc ? ' du ' + ss_svcN(fo.svc) : ''} (qui, quand)</button>` + (open ? `<div class="ss-card" style="padding:8px 12px">${ks.map(k=>`<div style="padding:5px 0;border-top:1px solid var(--ss-ln2);font-size:13px;display:flex;justify-content:space-between;gap:8px"><span>${esc(labs[k])}</span><span><b>${esc(ss_fmt(f[k]))}</b> · ${esc(((fb[k] || {}).n) || '?')} ${esc(ss_hm(fa[k]))}</span></div>`).join('')}${(()=>{ const hs = ss_hList(fo.h, labs); return hs.length ? `<div class="ss-note" style="margin:6px 0 0">Corrections :<br>${hs.join('<br>')}</div>` : ''; })()}</div>` : '');
}
/* ---------- alerte admin : Fin manquante ----------
   un poste dont un cuisinier a choisi le soir (svcLog) doit avoir une Fin du soir ; un cuisinier qui fait matin et soir choisit « matin » et fait une seule Fin */
function ss_admAlert(){
  const D = SS.date, doc = ss_doc(D), log = doc.svcLog || {}, past = D < ck_service0(), out = [];
  ['Wok', 'Sushi'].forEach(P=>{
    const role = P === 'Wok' ? 'wok' : 'sushi', X = ss_finSheets(P, D), last = {};
    Object.keys(log).sort().forEach(t=>{ const x = log[t]; if(x && x.w) last[x.w] = x; });
    const cooks = (S)=>Object.keys(last).filter(w=>last[w].a === S && ss_roles(w).indexOf(role) >= 0).map(w=>last[w].n || ss_name(w));
    const nm = P === 'Wok' ? 'Chaud' : 'Sushi', mDone = ss_finHas(X.m.o), sDone = ss_finHas(X.s.o);
    if(cooks('s').length && !sDone) out.push(`🌙 ${nm} : Fin du soir ${past ? 'manquante' : 'pas encore faite'} (${esc(cooks('s').join(', '))})`);
    if(cooks('m').length && !mDone && (past || cooks('s').length || sDone)) out.push(`☀️ ${nm} : Fin du matin ${past ? 'manquante' : 'pas encore faite'} (${esc(cooks('m').join(', '))})`);
    if(past && !mDone && !sDone && !cooks('m').length && !cooks('s').length && ss_evs(doc).some(e=>e.p === P)) out.push(`${nm} : aucune Fin ce jour-là`);
  });
  return out.length ? `<div class="ss-ban ${past ? 'er' : 'wa'}" style="margin-bottom:10px">${out.join('<br>')}</div>` : '';
}
/* ---------- admin : fusion des Fins en double (ancien fonctionnement : un 2e cuisinier du même service créait une relève) ---------- */
function ss_finLabs(P){ const lab = {}, L = [SS_FIN[P]]; if(P === 'Wok') L.push(SS_FIN_GA, SS_FIN_VH); else L.push(SS_FIN_AV, SS_FIN_SAL, SS_FIN_CRS); L.forEach(t=>(t || []).forEach(sec=>sec.r.forEach(r=>{ lab[r[0]] = sec.t.replace(/^\d+ · /, '') + ' · ' + r[1]; }))); return lab; }
function ss_dupList(P){
  const X = ss_finSheets(P), sA = X.arch.filter(a=>a.s === 's'), mAs = X.arch.filter(a=>a.s === 'm'), out = [];
  if(sA.length) out.push({ S:'s', src:sA, tgt:{ live:1, o:X.fo } });
  const lm = X.has && X.lS === 'm';
  if(mAs.length > 1 || (mAs.length && lm)) out.push({ S:'m', src:lm ? mAs : mAs.slice(0, -1), tgt:lm ? { live:1, o:X.fo } : { id:mAs[mAs.length - 1].id, o:mAs[mAs.length - 1].o } });
  return out;
}
function ss_dupMerged(d){
  const f = {}, fa = {}, fb = {};
  d.src.concat([{ o:d.tgt.o }]).forEach(x=>{ const o = x.o || {}; Object.keys(o.f || {}).forEach(k=>{ const v = o.f[k]; if(v === null || v === undefined) return; f[k] = v; if(o.fa && o.fa[k]) fa[k] = o.fa[k]; if(o.fb && o.fb[k]) fb[k] = o.fb[k]; }); });
  return { f, fa, fb };
}
function ss_dupDo(P, i){
  if(!ss_isAdm()) return; const d = ss_dupList(P)[i]; if(!d) return;
  const M = ss_dupMerged(d), D = SS.date, o = { f:M.f, fa:M.fa, fb:M.fb, svc:d.S }, last = d.src[d.src.length - 1].o, mg = {};
  if(!d.tgt.o.by && last){ o.by = String(last.by || ''); o.byN = last.byN || ''; }
  d.src.forEach(a=>{ mg[a.id] = { mg:ck_nowIso() }; });   // la fiche fusionnée reste dans la base (mg = date de la fusion), elle n'est plus comptée
  if(d.tgt.live) ck_write('ss_' + D, { ssdate:D, fin:{ [P]:o }, finA:{ [P]:mg } });
  else ck_write('ss_' + D, { ssdate:D, finA:{ [P]:Object.assign(mg, { [d.tgt.id]:o }) } });
  SS.dirty = true; ss_render();
}
function ss_admDup(){
  let rows = '';
  ['Wok', 'Sushi'].forEach(P=>{ const lab = ss_finLabs(P); ss_dupList(P).forEach((d, i)=>{
    const M = ss_dupMerged(d), who = d.src.map(a=>(a.o.byN || '?') + ' ' + ss_hm(a.o.at)).concat([d.tgt.live ? (d.tgt.o.byN || 'fiche en cours') + (ss_finT1(d.tgt.o) ? ' ' + ss_hm(ss_finT1(d.tgt.o)) : '') : (d.tgt.o.byN || '?') + ' ' + ss_hm(d.tgt.o.at)]).join(' + ');
    rows += `<div style="border-top:1px solid var(--ss-ln2);padding:10px 0"><b style="font-size:14px">${P === 'Wok' ? 'Chaud' : 'Sushi'} · ${ss_svcI(d.S)} ${ss_svcN(d.S)}</b><div class="ss-note" style="margin:4px 0">${esc(who)}</div>` + Object.keys(M.f).map(k=>`<div class="ss-kv" style="padding:3px 0"><span>${esc(lab[k] || k)}</span><span>${esc(ss_fmt(M.f[k]))}</span></div>`).join('') + `<button class="ss-cta" style="margin-top:8px" onclick="ss_dupDo(${ck_a(P)},${i})">Fusionner en une seule fiche du ${ss_svcN(d.S)}</button></div>`;
  }); });
  return rows ? `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FF9A8C"></span><b>Fins en double le ${esc(ck_frDate(SS.date))}</b></div><div class="ss-note" style="margin:0 0 4px">Deux cuisiniers du même service ont chacun fait une Fin. La fusion garde une seule fiche : pour chaque case, la saisie la plus récente. Vérifie les chiffres avant de fusionner.</div>${rows}</div>` : '';
}

/* ---------- crevette L2 ----------
   ss_res (un seul document, tous les jours) : { ev:{<id>:{t:'in'|'out', d, q, qv, ok, vat, vby, del}}, dp:{<id achat Dépenses>:{on, q, d}} }
   ss_<date>.ev : dc (décorticage : f.b brute, f.d décortiquée) · cc (lot crispy : f.m mise, f.o obtenu, no CR-MMDD-nn) · cp (crispy pris chez le Sushi par le Wok : f.q)
   ss_<date>.fin.<Wok|Sushi>.f : cr_b brute restante · cr_d décortiquée restante · cr_c crispy restant · cr_dp/cr_cp perte décortiquée/crispy · cr_bp perte brute (Sushi seul compte la brute ; le Sushi saisit aussi les restes/pertes du Wok) */
function ss_resNow(){ const o = ck_ob['ss_res']; return o ? ck_deepMerge(JSON.parse(JSON.stringify(SS.res || {})), o.data) : (SS.res || {}); }
const ss_salName = ()=>String(ss_cfgNow().salName || 'saumon').trim().toLowerCase() || 'saumon';
const ss_crevName = ()=>String(ss_cfgNow().crevName || 'crevette').trim().toLowerCase() || 'crevette';
function ss_buyCrev(list, nm0){ const nm = nm0 || ss_crevName(), out = []; (list || []).forEach(m=>{ if(m.type !== 'Achat') return; const a = String(m.articleNom || '').trim().toLowerCase(); if(!a || a.indexOf(nm) < 0) return; const q = Math.round(ss_n(m.quantite) * (stk_unitF(m.unite) || 1)); if(q > 0) out.push({ id:String(m._id || (m.date + '_' + a + '_' + q)), q, n:m.articleNom, d:m.date }); }); return out; }
const ss_resEvs = (res, a)=>Object.keys((res || {}).ev || {}).map(id=>Object.assign({ id }, res.ev[id])).filter(e=>e && !e.del && (e.a || 'c') === (a || 'c'));
const ss_outQ = (e)=>e.qv !== undefined && e.qv !== null ? ss_n(e.qv) : ss_n(e.q);
function ss_resSolde(res, a){ let t = 0; ss_resEvs(res, a).forEach(e=>{ if(e.t === 'in') t += ss_n(e.q); else if(e.t === 'out') t -= ss_outQ(e); }); const dp = a === 's' || a === 'g' || a === 'n' ? {} : ((res || {}).dp || {}); Object.keys(dp).forEach(k=>{ if(dp[k] && dp[k].on) t += ss_n(dp[k].q); }); return Math.round(t); }
function ss_crev(D, doc, prev, res, buy, sold){
  const ev = ss_evs(doc), sum = (l, k)=>l.reduce((a, e)=>a + ss_n((e.f || {})[k]), 0), dp = (res || {}).dp || {}, fin = (d, P, k)=>ss_fin(d, P, k);
  const buys = ss_buyCrev(buy), onRes = (b)=>!!(dp[b.id] && dp[b.id].on), arr = buys.filter(b=>!onRes(b)).reduce((a, b)=>a + b.q, 0), toRes = buys.filter(onRes).reduce((a, b)=>a + b.q, 0);
  const del = ss_resEvs(res).filter(e=>e.t === 'out' && e.d === D), delOk = del.filter(e=>e.ok).reduce((a, e)=>a + ss_outQ(e), 0), delPend = del.filter(e=>!e.ok).reduce((a, e)=>a + ss_n(e.q), 0);
  const dcs = ev.filter(e=>e.t === 'dc' && e.ok), ccs = ev.filter(e=>e.t === 'cc' && e.no), cps = ev.filter(e=>e.t === 'cp' && e.ok), cpQ = sum(cps, 'q');
  const oB = fin(prev, 'Sushi', 'cr_b') || 0, used = sum(dcs, 'b'), dB = fin(doc, 'Sushi', 'cr_b'), pB = fin(doc, 'Sushi', 'cr_bp') || 0, thB = oB + arr + delOk - used - pB;
  const post = (P)=>{
    const d = dcs.filter(e=>e.p === P), c = ccs.filter(e=>e.p === P), b = sum(d, 'b'), dd = sum(d, 'd'), m = sum(c, 'm'), o = sum(c, 'o'), pe = P === 'Wok' ? 0 : (fin(doc, P, 'cr_dp') || 0) + (fin(doc, P, 'cr_p') || 0), pc = P === 'Wok' ? 0 : fin(doc, P, 'cr_cp') || 0;
    const oD = P === 'Wok' ? 0 : fin(prev, P, 'cr_d') || 0, rD = P === 'Wok' ? 0 : fin(doc, P, 'cr_d'), thD = oD + dd - m - pe, oC = P === 'Wok' ? 0 : fin(prev, P, 'cr_c') || 0, rC = P === 'Wok' ? 0 : fin(doc, P, 'cr_c'), sl = P === 'Wok' ? sold.cvw : sold.cvs, thC = oC + o + (P === 'Wok' ? cpQ : -cpQ) - sl - pc;
    return { b, d:dd, car:b - dd, carPct:b > 0 ? (b - dd) / b * 100 : null, m, o, rend:m > 0 && o > 0 ? o / m * 100 : null, perte:pe, perteC:pc, openD:oD, thD, declD:rD, ecD:rD === null ? null : rD - thD, openC:oC, thC, declC:rC, ecC:rC === null ? null : rC - thC, sold:sl, lots:c };
  };
  return { buys, arr, toRes, delOk, delPend, open:oB, used, theoB:thB, declB:dB, perteB:pB, ecB:dB === null ? null : dB - thB, cpQ, Wok:post('Wok'), Sushi:post('Sushi'), solde:ss_resSolde(res), any:buys.length > 0 || del.length > 0 || dcs.length > 0 || ccs.length > 0 || cps.length > 0 || sold.cvw > 0 || sold.cvs > 0 };
}

/* ---------- saumon ----------
   ss_<date>.ev : d1 (1ère découpe, Sushi, Réception : f.f filets sous film, f.p perte) · nt (nettoyage, Sushi, Service : f.f filets pesés, f.o saumon nettoyé) · sp (saumon nettoyé pris chez le Sushi par le Wok : f.q)
   ss_<date>.fin.Sushi.f : sm_f filets restants · sm_fp perte filets · sm_n nettoyé restant · sm_np perte nettoyé
   ss_res.ev (a:'s') : entrées auto 'a_<id d1>' (filets de la 1ère découpe) + entrées / livraisons saisies par l'admin */
function ss_sal(D, doc, prev, res, buy, sold){
  const ev = ss_evs(doc), sum = (l, k)=>l.reduce((a, e)=>a + ss_n((e.f || {})[k]), 0), fin = (d, P, k)=>ss_fin(d, P, k);
  const buys = ss_buyCrev(buy, ss_salName()), recu = buys.reduce((a, b)=>a + b.q, 0), d1 = ev.filter(e=>e.t === 'd1' && e.ok), nt = ev.filter(e=>e.t === 'nt' && e.ok), sp = ev.filter(e=>e.t === 'sp' && e.ok);
  const F1 = sum(d1, 'f'), P1 = sum(d1, 'p'), tot1 = F1 + P1, del = ss_resEvs(res, 's').filter(e=>e.t === 'out' && e.d === D), delOk = del.filter(e=>e.ok).reduce((a, e)=>a + ss_outQ(e), 0), delPend = del.filter(e=>!e.ok).reduce((a, e)=>a + ss_n(e.q), 0);
  const oF = fin(prev, 'Sushi', 'sm_f') || 0, pF = fin(doc, 'Sushi', 'sm_fp') || 0, rF = fin(doc, 'Sushi', 'sm_f'), NF = sum(nt, 'f'), NO = sum(nt, 'o'), thF = oF + delOk - NF - pF;
  const oN = fin(prev, 'Sushi', 'sm_n') || 0, rN = fin(doc, 'Sushi', 'sm_n'), pN = fin(doc, 'Sushi', 'sm_np') || 0, spQ = sum(sp, 'q'), thN = oN + NO - spQ - sold.svs - pN;
  return { buys, recu, F1, P1, tot1, n1:d1.length, ec1:d1.length || recu > 0 ? tot1 - recu : null, rend1:tot1 > 0 ? F1 / tot1 * 100 : null, delOk, delPend, openF:oF, perteF:pF, NF, thF, declF:rF, ecF:rF === null ? null : rF - thF,
    NO, perteC:NF - NO, perteCPct:NF > 0 ? (NF - NO) / NF * 100 : null, rend2:NF > 0 && NO > 0 ? NO / NF * 100 : null, n2:nt.length, openN:oN, perteN:pN, thN, declN:rN, ecN:rN === null ? null : rN - thN, spQ, soldS:sold.svs, soldW:sold.svw,
    ecW:sp.length || sold.svw > 0 ? spQ - sold.svw : null, solde:ss_resSolde(res, 's'), any:buys.length > 0 || del.length > 0 || d1.length > 0 || nt.length > 0 || sp.length > 0 || sold.svs > 0 || sold.svw > 0 };
}
const SS_FIN_SAL = [{ t:'Filets pas nettoyés', c:'#7FE3A6', r:[['sm_f', 'Reste', 'g'], ['sm_fp', 'Perte', 'g']] }, { t:'Saumon nettoyé', c:'#7FE3A6', r:[['sm_n', 'Reste', 'g'], ['sm_np', 'Perte', 'g']] }];
function ss_salSync(id){
  const e = (ss_doc(SS.date).ev || {})[id]; if(!e) return; const q = ss_n((e.f || {}).f), key = 'a_' + id, ex = ((ss_resNow().ev || {})[key]);
  if(q > 0 || ex) ck_write('ss_res', { ev:{ [key]:{ t:'in', a:'s', auto:true, d:SS.date, q, at:(ex && ex.at) || ck_nowIso(), by:'auto', byN:'1ère découpe' } } });
}
function ss_saNew(type, P){ ss_flush(); const id = ss_newDraft(type, P); SS.cvOn[type + '|' + P] = id; SS.cvV['s' + P] = type; SS.err = ''; ss_render(); }
function ss_saBack(P){ ss_flush(); SS.cvV['s' + P] = ''; ss_render(); }
function ss_saCard(e, type){
  const f = e.f || {}, id = e.id, done = !!e.ok, k0 = type === 'sp' ? 'q' : 'f', fl = (lab, k)=>ss_row(lab, `ev|${id}|${k}`, ss_fval(e, k), 'g', ss_ffa(e, k));
  const cx = done && !ss_locked(((e.fa || {})[k0]) || '') ? `<button class="ss-bt" style="height:30px;font-size:12px" onclick="ss_cancel(${ck_a(id)})">Annuler</button>` : '';
  let ttl = '', body = '';
  if(type === 'd1'){
    ttl = done ? '1ère découpe de ' + esc(ss_hm(e.at)) : 'Nouvelle 1ère découpe'; const a = ss_n(f.f), p = ss_n(f.p);
    body = fl('Filets obtenus (sous film)', 'f') + fl('Perte (têtes, arêtes, peau)', 'p') + (a > 0 ? `<div class="ss-res rs-i"><span>Rendement filets</span><span>${ss_fmt(a / (a + p) * 100)} %</span></div>` : '') + (done ? '' : '<div class="ss-note" style="margin:8px 0 0">Enregistré dès que les deux cases sont remplies. Les filets entrent tout seuls dans la réserve.</div>');
  } else if(type === 'nt'){
    ttl = done ? 'Nettoyage de ' + esc(ss_hm(e.at)) : 'Nouveau nettoyage'; const a = ss_n(f.f), o = ss_n(f.o);
    body = fl('Filets pesés (avant nettoyage)', 'f') + fl('Saumon nettoyé obtenu', 'o') + (a > 0 && o > 0 ? (o > a ? `<div class="ss-res rs-w"><span>Le nettoyé dépasse les filets</span><span>${ss_fg(o - a)}</span></div>` : `<div class="ss-res rs-i"><span>Perte (calculée)</span><span>${ss_fg(a - o)} · ${ss_fmt((a - o) / a * 100)} %</span></div><div class="ss-res rs-i"><span>Rendement</span><span>${ss_fmt(o / a * 100)} %</span></div>`) : '');
  } else { ttl = 'Saumon pris chez le Sushi'; body = fl('Quantité prise', 'q') + '<div class="ss-note" style="margin:8px 0 0">Pèse seulement ce dont tu as besoin. Elle est retirée du saumon nettoyé du Sushi.</div>'; }
  return `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><span class="ss-ttl" style="font-size:16px">${ttl}</span>${cx}</div>${body}</div>`;
}
function ss_saSub(type, P){
  const doc = ss_doc(SS.date), NM = { d1:'1ère découpe', nt:'Nettoyage', sp:'Saumon pris chez le Sushi' };
  let h = `<div style="display:flex;align-items:center;gap:10px;margin:0 0 10px"><button class="ss-bt" onclick="ss_saBack(${ck_a(P)})">‹ Retour</button><span class="ss-ttl" style="font-size:16px">${esc(NM[type])}</span></div>`;
  if(type === 'd1'){
    const recu = ss_buyCrev(SS.buy, ss_salName()).reduce((a, b)=>a + b.q, 0), tot = ss_evs(doc).filter(e=>e.t === 'd1' && e.ok).reduce((a, e)=>a + ss_n((e.f || {}).f) + ss_n((e.f || {}).p), 0);
    h += `<div class="ss-card">${ss_kv('Caisses reçues aujourd’hui (Dépenses)', ss_fg(recu), 1)}${ss_kv('Filets + perte déjà saisis', ss_fg(tot))}${recu > 0 || tot > 0 ? ss_pill(tot - recu) : '<div class="ss-note">Aucun achat de saumon dans Dépenses aujourd’hui.</div>'}</div>`;
  }
  let id = SS.cvOn[type + '|' + P], x = id ? (doc.ev || {})[id] : null;
  if(!id || (x && (x.ok || x.del))){ id = ss_newDraft(type, P); SS.cvOn[type + '|' + P] = id; x = null; }
  h += ss_saCard(Object.assign({ id }, x || { f:{}, fa:{} }), type);
  const old = ss_evs(doc).filter(e=>e.t === type && e.p === P && e.ok && e.id !== id).reverse();
  if(old.length) h += ss_svcSplit(P, old, e=>ss_saCard(e, type));
  return h;
}
function ss_saRec(){
  const doc = ss_doc(SS.date); if((SS.cvV || {}).sSushi === 'd1') return ss_saSub('d1', 'Sushi');
  const n = ss_evs(doc).filter(e=>e.t === 'd1' && e.ok).length;
  return `<button class="ss-one" style="width:100%;margin-bottom:10px" onclick="ss_saNew('d1','Sushi')">+ 1ère découpe${n ? ' · ' + n : ''}</button>` + ss_crRec('Sushi', 's');
}
function ss_saSvc(P){
  const doc = ss_doc(SS.date), ty = P === 'Wok' ? 'sp' : 'nt'; if((SS.cvV || {})['s' + P] === ty) return ss_saSub(ty, P);
  const n = ss_evs(doc).filter(e=>e.t === ty && e.p === P && e.ok).length, take = ss_evs(doc).filter(e=>e.t === 'sp' && e.ok).reduce((a, e)=>a + ss_n((e.f || {}).q), 0);
  return `<button class="ss-one" style="width:100%;margin-bottom:10px" onclick="ss_saNew('${ty}',${ck_a(P)})">${P === 'Wok' ? 'Prendre du saumon chez le Sushi' : '+ Nettoyage'}${n ? ' · ' + n : ''}</button>` + (take > 0 ? `<div class="ss-res rs-i" style="margin-bottom:10px"><span>${P === 'Wok' ? 'Pris aujourd’hui' : 'Saumon pris par le Wok'}</span><span>${ss_fg(take)}</span></div>` : '') + '<div class="ss-empty">Touche le bouton pour saisir.</div>';
}
function ss_setSalName(v){ ck_write('ss_cfg', { salName:String(v || '').trim() }); SS.dirty = true; }
function ss_admSal(S){
  if(!S || !S.any) return '';
  let h = `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FF9A8C"></span><b>Saumon · 1ère découpe</b></div>` + ss_kv('Caisses reçues (Dépenses)', ss_fg(S.recu), 1) + ss_kv('Filets · perte', ss_fg(S.F1) + ' · ' + ss_fg(S.P1)) + ss_kv('Filets + perte', ss_fg(S.tot1)) + ss_pill(S.ec1) + `<div class="ss-res rs-i"><span>Rendement filets</span><span>${S.rend1 === null ? '—' : ss_fmt(S.rend1) + ' %'}</span></div></div>`;
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FFCB66"></span><b>Saumon · filets au restaurant</b></div>` + ss_relGrid('salF') + (S.delPend > 0 ? ss_kv('Livraisons pas encore validées', ss_fg(S.delPend)) : '') + ss_kv('Solde de la réserve (chez moi)', ss_fg(S.solde)) + '</div>';
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#7FE3A6"></span><b>Saumon nettoyé · Sushi</b></div>` + ss_relGrid('salN') + ss_kv('Perte de nettoyage (calculée)', ss_fg(S.perteC) + (S.perteCPct !== null ? ' (' + ss_fmt(S.perteCPct) + ' %)' : '')) + `<div class="ss-res rs-i"><span>Rendement nettoyage</span><span>${S.rend2 === null ? '—' : ss_fmt(S.rend2) + ' %'}</span></div>` + '</div>';
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#7FE3A6"></span><b>Saumon · Wok</b></div>` + ss_kv('Pris chez le Sushi', ss_fg(S.spQ), 1) + ss_kv('Vendu (fiches × ventes)', '− ' + ss_fg(S.soldW)) + ss_pill(S.ecW) + '</div>';
  return h;
}
const SS_FIN_CRS = [{ t:'Sushi · Brute', c:'#7FE3A6', r:[['cr_b', 'Reste', 'g'], ['cr_bp', 'Perte', 'g']] }, { t:'Sushi · Décortiquée', c:'#7FE3A6', r:[['cr_d', 'Reste', 'g'], ['cr_dp', 'Perte', 'g']] }, { t:'Sushi · Crispy', c:'#7FE3A6', r:[['cr_c', 'Reste', 'g'], ['cr_cp', 'Perte', 'g']] }];
function ss_crFin(){ return ss_finHtml('Sushi', SS_FIN_CRS); }
function ss_cvNew(type, P){ ss_flush(); const id = ss_newDraft(type, P); SS.cvOn[type + '|' + P] = id; SS.cvV[P] = type; SS.err = ''; ss_render(); }
function ss_cvBack(P){ ss_flush(); SS.cvV[P] = ''; ss_render(); }
function ss_crCard(e, type){
  const f = e.f || {}, id = e.id, done = !!(e.ok || e.no), k0 = type === 'dc' ? 'b' : type === 'cc' ? 'm' : 'q', fl = (lab, k)=>ss_row(lab, `ev|${id}|${k}`, ss_fval(e, k), 'g', ss_ffa(e, k));
  const cx = done && !ss_locked(((e.fa || {})[k0]) || '') ? `<button class="ss-bt" style="height:30px;font-size:12px" onclick="ss_cancel(${ck_a(id)})">Annuler</button>` : '';
  let ttl = '', body = '';
  if(type === 'dc'){
    ttl = done ? 'Décorticage de ' + esc(ss_hm(e.at)) : 'Nouveau décorticage'; const b = ss_n(f.b), d = ss_n(f.d);
    body = fl('Crevette brute sortie du stock', 'b') + fl('Crevette décortiquée obtenue', 'd') + (b > 0 && d > 0 ? (d > b ? `<div class="ss-res rs-w"><span>La décortiquée dépasse la brute</span><span>${ss_fg(d - b)}</span></div>` : `<div class="ss-res rs-i"><span>Carapaces (calculé)</span><span>${ss_fg(b - d)} · ${ss_fmt((b - d) / b * 100)} %</span></div>`) : '');
  } else if(type === 'cc'){
    ttl = e.no ? 'Lot crispy ' + esc(e.no) : 'Nouveau lot crispy'; const m = ss_n(f.m), o = ss_n(f.o);
    body = fl('Décortiquée mise en tempura et panko', 'm') + fl('Crispy obtenu (poids cuit)', 'o') + (m > 0 && o > 0 ? `<div class="ss-res rs-i"><span>Rendement cuit / cru</span><span>${ss_fmt(o / m * 100)} %</span></div>` : '<div class="ss-note" style="margin:8px 0 0">Le lot est créé tout seul dès que les deux cases sont remplies.</div>');
  } else {
    ttl = 'Crispy pris chez le Sushi'; body = fl('Quantité prise', 'q') + '<div class="ss-note" style="margin:8px 0 0">Elle est retirée du crispy du Sushi.</div>';
  }
  return `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><span class="ss-ttl" style="font-size:16px">${ttl}</span>${cx}</div>${body}</div>`;
}
function ss_crSvc(P){
  const doc = ss_doc(SS.date), types = P === 'Wok' ? ['dc', 'cc', 'cp'] : ['dc', 'cc'], ty = (SS.cvV || {})[P] || '', NM = { dc:'Décorticage', cc:'Lot crispy', cp:'Crispy pris chez le Sushi' }, mine = (t)=>ss_evs(doc).filter(e=>e.p === P && e.t === t && (e.ok || e.no));
  if(types.indexOf(ty) < 0){
    const bt = (t, lab, cls)=>{ const n = mine(t).length; return `<button${cls ? ' class="' + cls + '"' : ''} onclick="ss_cvNew('${t}',${ck_a(P)})">${lab}${n ? ' · ' + n : ''}</button>`; };
    let h = `<div class="ss-two">${bt('dc', '+ Décorticage')}${bt('cc', '+ Lot crispy')}</div>` + (P === 'Wok' ? bt('cp', 'Prendre du crispy chez le Sushi', 'ss-one') : '');
    if(P === 'Sushi'){ const take = ss_evs(doc).filter(e=>e.t === 'cp' && e.ok).reduce((a, e)=>a + ss_n((e.f || {}).q), 0); if(take > 0) h += `<div class="ss-res rs-i" style="margin-bottom:10px"><span>Crispy pris par le Wok</span><span>${ss_fg(take)}</span></div>`; }
    return h + '<div class="ss-empty">Touche un bouton pour saisir.</div>';
  }
  let h = `<div style="display:flex;align-items:center;gap:10px;margin:0 0 10px"><button class="ss-bt" onclick="ss_cvBack(${ck_a(P)})">‹ Retour</button><span class="ss-ttl" style="font-size:16px">${esc(NM[ty])}</span></div>`;
  let id = SS.cvOn[ty + '|' + P], x = id ? (doc.ev || {})[id] : null;
  if(!id || (x && (x.ok || x.no || x.del))){ id = ss_newDraft(ty, P); SS.cvOn[ty + '|' + P] = id; x = null; }
  h += ss_crCard(Object.assign({ id }, x || { f:{}, fa:{} }), ty);
  const old = mine(ty).filter(e=>e.id !== id).reverse();
  if(old.length) h += ss_svcSplit(P, old, e=>ss_crCard(e, ty));
  return h;
}
function ss_crRec(P, a){
  if(P === 'Wok') return '';
  const D = SS.date, dl = ss_resEvs(ss_resNow(), a).filter(e=>e.t === 'out' && e.d === D), buys = a === 's' || a === 'g' ? [] : ss_buyCrev(SS.buy); let h = '';
  const dpx = ss_resNow().dp || {}, bq = buys.filter(b=>!(dpx[b.id] && dpx[b.id].on)).reduce((a, b)=>a + b.q, 0); if(bq > 0) h += `<div class="ss-note" style="padding:0 4px">Achats de l’acheteur du jour (Dépenses) : ${ss_fg(bq)}. Déjà comptés, rien à valider.</div>`;
  if(!dl.length) return h + '<div class="ss-empty">Aucune livraison de la réserve à valider.</div>';
  dl.filter(e=>!e.ok).concat(dl.filter(e=>e.ok).reverse()).forEach(e=>{
    if(e.ok && ss_isAdm() && SS.dcor === e.id){ const q = ss_outQ(e);
      h += `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><span class="ss-ttl" style="font-size:16px">Livraison de la réserve</span><span class="ss-chip c-a">correction</span></div><div class="ss-row"><span class="ss-lab">Poids reçu</span><div class="ss-fld"><input type="text" inputmode="decimal" autocomplete="off" id="ss-dcv" value="${esc(ss_fmt(q))}" onfocus="this.select()"><span class="u">g</span></div></div><div class="ss-note">Annoncé par l’admin : ${ss_fg(e.q)}. Saisie actuelle : ${ss_fg(q)}.</div><button class="ss-cta" onclick="ss_delivFix(${ck_a(e.id)})">✓ Enregistrer la correction</button><button class="ss-bt" style="width:100%;margin-top:8px" onclick="SS.dcor=null;ss_render()">Annuler</button></div>`; return; }
    if(e.ok){ const q = ss_outQ(e); h += `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><span class="ss-ttl" style="font-size:16px">Livraison de la réserve</span><span style="display:flex;align-items:center;gap:8px"><span class="ss-chip c-g">validée ${esc(ss_hm(e.vat))}</span>${ss_isAdm() ? `<button class="ss-bt" style="height:30px;font-size:12px" onclick="SS.dcor=${ck_a(e.id)};ss_render()">Corriger</button>` : ''}</span></div>${ss_kv('Reçu', ss_fg(q), 1)}${q !== ss_n(e.q) ? ss_kv('Annoncé par l’admin', ss_fg(e.q)) : ''}${e.cor ? `<div class="ss-note" style="margin:8px 0 0">Corrigée par ${esc(e.cor.byN || 'l’admin')} à ${esc(ss_hm(e.cor.at))} : ${ss_fg(e.cor.de)} → ${ss_fg(q)}</div>` : ''}</div>`; return; }
    const has = e.qv !== undefined && e.qv !== null;
    h += `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><span class="ss-ttl" style="font-size:16px">Livraison de la réserve</span><span class="ss-chip c-a">à valider</span></div><div class="ss-note">Annoncé : ${ss_fg(e.q)}${ss_gpp(e.q, e.pcs)}. Touche le chiffre pour saisir ta pesée.</div><div class="ss-row"><span class="ss-lab">Poids reçu</span><div class="ss-fld"><input type="text" inputmode="decimal" autocomplete="off" class="${has ? '' : 'pre'}" data-k="rs|${esc(e.id)}|qv" data-def="${esc(ss_fmt(e.q))}" value="${esc(ss_fmt(has ? e.qv : e.q))}" onfocus="this.select()" onblur="ss_blur(this)"><span class="u">g</span></div></div><button class="ss-cta" onclick="ss_delivOk(${ck_a(e.id)})">✓ Valider la livraison</button></div>`;
  });
  return h;
}
function ss_delivFix(id){
  if(!ss_isAdm()) return; const e = (ss_resNow().ev || {})[id]; if(!e || !e.ok) return;
  const v = ck_num((document.getElementById('ss-dcv') || {}).value); if(v === null || v < 0){ SS.err = 'Pesée invalide.'; return ss_render(); }
  const de = e.cor && e.cor.de !== undefined ? e.cor.de : ss_outQ(e);
  SS.err = ''; SS.dcor = null; ck_write('ss_res', { ev:{ [id]:{ qv:v, cor:{ at:ck_nowIso(), by:String(SS.who || 'admin'), byN:'Admin', de } } } }); SS.dirty = true; ss_render();
}
function ss_mgbFix(id){
  if(!ss_isAdm()) return; const b = ss_gaBuys().concat(ss_avBuys(), ss_vhBuys()).find(z=>z.id === id); if(!b || b.st === 'wait') return;
  const v = ck_num((document.getElementById('ss-bcv') || {}).value); if(v === null || v < 0){ SS.err = 'Pesée invalide.'; return ss_render(); }
  const de = b.v.cor && b.v.cor.de !== undefined ? b.v.cor.de : (b.st === 'ok' ? ss_n(b.v.q) : null);
  SS.err = ''; SS.bcor = null; ck_write('ss_mgb', { v:{ [id]:{ ok:true, q:v, cor:{ at:ck_nowIso(), by:String(SS.who || 'admin'), byN:'Admin', de } } } }); SS.dirty = true; ss_render();
}
const ss_mgbDe = (de)=>de === null || de === undefined ? 'refusé' : ss_fg(de);
const ss_mgbDone = (b)=>{
  if(ss_isAdm() && SS.bcor === b.id) return `<div style="padding:8px 0;border-top:1px solid var(--ss-ln2)"><div class="ss-row"><span class="ss-lab">${esc(ck_frDate(b.d))} · poids reçu</span><div class="ss-fld"><input type="text" inputmode="decimal" autocomplete="off" id="ss-bcv" value="${esc(ss_fmt(b.st === 'ok' ? ss_n(b.v.q) : b.q))}" onfocus="this.select()"><span class="u">g</span></div></div><div class="ss-note">Dépenses : ${ss_fg(b.q)}. Saisie actuelle : ${b.st === 'ok' ? 'reçu ' + ss_fg(b.v.q) : 'refusé'}.</div><button class="ss-cta" onclick="ss_mgbFix(${ck_a(b.id)})">✓ Enregistrer la correction</button><button class="ss-bt" style="width:100%;margin-top:8px" onclick="SS.bcor=null;ss_render()">Annuler</button></div>`;
  return `<div class="ss-kv" style="align-items:center"><span>${esc(ck_frDate(b.d))} · ${b.st === 'ok' ? 'reçu ' + ss_fg(b.v.q) : 'refusé ' + ss_fg(b.q)}</span>${ss_isAdm() ? `<span style="display:flex;gap:6px;flex:none"><button class="ss-bt" style="height:30px;font-size:12px" onclick="SS.bcor=${ck_a(b.id)};ss_render()">Corriger</button><button class="ss-bt" style="height:30px;font-size:12px" onclick="ss_mgbSet(${ck_a(b.id)},null)">Remettre à valider</button></span>` : ''}</div>${b.v.cor ? `<div class="ss-note" style="margin:0 0 6px">Corrigé par ${esc(b.v.cor.byN || 'l’admin')} à ${esc(ss_hm(b.v.cor.at))} : ${ss_mgbDe(b.v.cor.de)} → ${ss_fg(b.v.q)}</div>` : ''}`;
};
function ss_delivOk(id){ ss_syncInputs(); const e = (ss_resNow().ev || {})[id]; if(!e || e.ok) return; ck_write('ss_res', { ev:{ [id]:{ ok:true, vby:String(SS.who), vbyN:ss_name(SS.who), vat:ck_nowIso() } } }); SS.dirty = true; setTimeout(ss_render, 50); }
const ss_gpp = (q, pcs)=>ss_n(pcs) > 0 && ss_n(q) > 0 ? ' · ' + ss_fmt(ss_n(pcs)) + ' pcs · ' + ss_fmt(ss_n(q) / ss_n(pcs)) + ' g/pc' : '';
function ss_pcsLive(){ const q = ck_num((document.getElementById('ss-rq') || {}).value), c = ck_num((document.getElementById('ss-rpc') || {}).value), el = document.getElementById('ss-rav'); if(el) el.textContent = q > 0 && c > 0 ? ss_fmt(q / c) + ' g/pc' : '—'; }
function ss_resPcs(id, el){ const c = ck_num(el.value); ck_write('ss_res', { dp:{ [id]:{ pcs:c > 0 ? c : null } } }); SS.dirty = true; }
function ss_resAdd(t){ const pc = ck_num((document.getElementById('ss-rpc') || {}).value), q = ck_num((document.getElementById('ss-rq') || {}).value); if(q === null || !(q > 0)){ SS.err = 'Saisis une quantité.'; return ss_render(); } SS.err = ''; SS.rf = ''; const dv = String((document.getElementById('ss-rd') || {}).value || ''), row = { t, d:t === 'in' && /^\d{4}-\d{2}-\d{2}$/.test(dv) ? dv : SS.date, q, at:ck_nowIso(), by:'admin', byN:'Admin' }; if(pc > 0 && SS.ra !== 's' && SS.ra !== 'g') row.pcs = pc; if(SS.ra === 's' || SS.ra === 'g' || SS.ra === 'n') row.a = SS.ra; ck_write('ss_res', { ev:{ [t + '_' + Date.now().toString(36)]:row } }); ss_render(); }
function ss_resDel(id){ if(!confirm('Supprimer cette ligne de la réserve ?')) return; ck_write('ss_res', { ev:{ [id]:{ del:true } } }); ss_render(); }
function ss_resDp(id, q, on){ ck_write('ss_res', { dp:{ [id]:{ on:!!on, q:ss_n(q), d:SS.date } } }); ss_render(); }
function ss_setCrevName(v){ ck_write('ss_cfg', { crevName:String(v || '').trim() }); SS.dirty = true; }
/* ---------- gamba (poste Chaud seulement) ----------
   achats Dépenses (nom contenant ss_cfg.gamName) validés par le cuisinier Chaud : ss_mgb.v[<id achat>] { ok, q, vd (date de validation), … } ; livraisons de la réserve : ss_res.ev (a:'g') validées de la même façon
   ss_<date>.ev : gd (décorticage : f.b brute sortie, f.d décortiquée) · gn (lot de nems gamba : f.m gamba décortiquée mise, f.n nems obtenus, no NG-MMDD-nn)
   ss_<date>.fin.Wok.f : ga_b brute restante · ga_bp perte brute · ga_d décortiquée restante · ga_dp perte décortiquée · ga_n nems gamba restants (pcs) · ga_np nems perdus (pcs) */
const SS_GA_FROM = '2026-12-08';
const ss_gamName = ()=>String(ss_cfgNow().gamName || 'gamba').trim().toLowerCase() || 'gamba';
function ss_setGamName(v){ ck_write('ss_cfg', { gamName:String(v || '').trim() }); SS.dirty = true; }
function ss_gaBuys(){
  const nm = ss_gamName(), bv = ss_mgbNow().v || {}, seen = {}, out = [];
  (SS.buy || []).concat(SS.prevBuys || []).forEach(m=>{
    if(m.type !== 'Achat' || !m._id || seen[m._id]) return; const a = String(m.articleNom || '').trim().toLowerCase(); if(!a || a.indexOf(nm) < 0 || String(m.date || '') < SS_GA_FROM) return; seen[m._id] = 1;
    const q = Math.round(ss_n(m.quantite) * (stk_unitF(m.unite) || 1)); if(!(q > 0)) return; const v = bv[m._id] || {};
    out.push({ id:m._id, x:{ id:'gam', n:'Gamba' }, d:m.date || '', hm:/^\d{1,2}:\d{2}/.test(String(m.heure || '')) ? String(m.heure).slice(0, 5).padStart(5, '0') : '', ts:ss_mgT(m.date, m.heure, '23:59'), q, f:String(m.fournisseur || ''), n:m.articleNom, st:v.ok === true ? 'ok' : v.ok === false ? 'no' : 'wait', v });
  });
  return out.sort((a, b)=>a.ts - b.ts);
}
function ss_gaDecAvail(){ try{ return Math.max(0, Math.round(ss_today().gam.thD)); }catch(e){ return 0; } }   // gamba décortiquée disponible = veille + décortiquée − mise dans les lots − plats Wok vendus − pertes
function ss_gaFv(D){   // farce gamba reportée de la veille = report du jour précédent + farce obtenue − farce mise − perte de farce
  const doc = ss_doc(D); if(doc.gfv !== undefined && doc.gfv !== null) return ss_n(doc.gfv);
  const pv = ss_doc(ck_addDays(D, -1)), ls = ss_evs(pv).filter(e=>e.t === 'gn' && e.no);
  return Math.max(0, Math.round(ss_n(pv.gfv) + ls.reduce((a, e)=>a + ss_n((e.f || {}).o) - ss_n((e.f || {}).m), 0) - (ss_fin(pv, 'Wok', 'ga_fp') || 0)));
}
function ss_gaRep(excl){   // farce gamba reportée avant ce lot
  const D = SS.date, doc = ss_doc(D), ls = ss_evs(doc).filter(e=>e.t === 'gn' && e.no && e.id !== excl);
  return Math.max(0, Math.round(ss_gaFv(D) + ls.reduce((a, e)=>a + ss_n((e.f || {}).o) - ss_n((e.f || {}).m), 0) - (ss_fin(doc, 'Wok', 'ga_fp') || 0)));
}
function ss_gaFarceAvail(id){   // farce gamba obtenue aujourd'hui − farce déjà mise dans les autres lots
  const ev = ss_evs(ss_doc(SS.date)).filter(e=>e.t === 'gn'); return Math.max(0, ev.reduce((a, e)=>a + ss_n((e.f || {}).o), 0) - ev.filter(e=>e.id !== id && e.no).reduce((a, e)=>a + ss_n((e.f || {}).m), 0));
}
function ss_gam(D, doc, prev, res, sold){
  const ev = ss_evs(doc), sum = (l, k)=>l.reduce((a, e)=>a + ss_n((e.f || {})[k]), 0), fin = (d, k)=>ss_fin(d, 'Wok', k), bs = ss_gaBuys();
  const bq = (b)=>b.st === 'ok' ? ss_n(b.v.q) : b.v.qv !== undefined && b.v.qv !== null ? ss_n(b.v.qv) : b.q, arr = bs.filter(b=>b.st !== 'no' && b.d === D).reduce((a, b)=>a + bq(b), 0), refus = bs.filter(b=>b.st === 'no' && b.d === D).reduce((a, b)=>a + b.q, 0), attente = bs.filter(b=>b.st === 'wait' && b.d === D).reduce((a, b)=>a + bq(b), 0);
  const del = ss_resEvs(res, 'g').filter(e=>e.t === 'out' && e.d === D), delOk = del.filter(e=>e.ok).reduce((a, e)=>a + ss_outQ(e), 0), delPend = del.filter(e=>!e.ok).reduce((a, e)=>a + ss_n(e.q), 0);
  const dcs = ev.filter(e=>e.t === 'gd' && e.ok), gns = ev.filter(e=>e.t === 'gn' && e.no);
  const oB = fin(prev, 'ga_b') || 0, used = sum(dcs, 'b'), dB = fin(doc, 'ga_b'), pB = fin(doc, 'ga_bp') || 0, thB = oB + arr + delOk - used - pB;
  const dd = sum(dcs, 'd'), mis = gns.reduce((a, e)=>a + (ss_n((e.f || {}).u) > 0 ? ss_n(e.f.u) : ss_n((e.f || {}).m)), 0), oD = fin(prev, 'ga_d') || 0, rD = fin(doc, 'ga_d'), pD = fin(doc, 'ga_dp') || 0, thD = oD + dd - mis - sold.gaw - pD;
  const oN = fin(prev, 'ga_n') || 0, pN = fin(doc, 'ga_np') || 0, fo = ss_fifo(gns.map(e=>({ id:e.no, t:Date.parse(e.lat || e.at), q:ss_n(e.f.n), f:ss_n(e.f.m) })), sold.nemS, oN); ss_fifoLoss(fo.L, pN);
  const thN = fo.L.reduce((a, l)=>a + l.left, 0), dN = fin(doc, 'ga_n'), fV = ss_n(doc.gfv !== undefined ? doc.gfv : 0), fO = gns.reduce((a, e)=>a + ss_n((e.f || {}).o), 0), fM = gns.reduce((a, e)=>a + ss_n((e.f || {}).m), 0), fP = fin(doc, 'ga_fp') || 0;
  return { arr, refus, attente, delOk, delPend, open:oB, used, perteB:pB, theoB:thB, declB:dB, ecB:dB === null ? null : dB - thB, b:used, d:dd, car:used - dd, carPct:used > 0 ? (used - dd) / used * 100 : null,
    mis, openD:oD, sold:sold.gaw, perteD:pD, thD, declD:rD, ecD:rD === null ? null : rD - thD, lots:fo.L, openN:oN, made:gns.reduce((a, e)=>a + ss_n(e.f.n), 0), nemSold:sold.nemQ, perteN:pN, thN, declN:dN, ecN:dN === null ? null : dN - thN, short:fo.short, solde:ss_resSolde(res, 'g'), farce:{ v:fV, o:fO, m:fM, p:fP, rest:Math.max(0, fV + fO - fM - fP) },
    any:bs.length > 0 || del.length > 0 || dcs.length > 0 || gns.length > 0 || sold.gaw > 0 || sold.nemQ > 0 };
}
const SS_FIN_GA = [{ t:'Gamba · Brute', c:'#7FE3A6', r:[['ga_b', 'Reste', 'g'], ['ga_bp', 'Perte', 'g']] }, { t:'Gamba · Décortiquée', c:'#7FE3A6', r:[['ga_d', 'Reste', 'g'], ['ga_dp', 'Perte', 'g']] }, { t:'Nems gamba', c:'#8FC8FF', r:[['ga_n', 'Pièces de nem restantes', 'pcs'], ['ga_np', 'Pièces de nem perdues', 'pcs']] }, { t:'Farce gamba', c:'#FFCB66', n:()=>'Farce restante reportée au lot suivant : ' + ss_fg(ss_gaRep('') + (ss_fin(ss_doc(SS.date), 'Wok', 'ga_fp') || 0)) + '. La perte saisie ici en est retirée.', r:[['ga_fp', 'Perte de farce', 'g']] }];
const ss_gaFin = ()=>ss_finHtml('Wok', SS_FIN_GA);
function ss_gaRec(){
  const bs = ss_gaBuys(), pend = bs.filter(b=>b.st === 'wait'), done = bs.filter(b=>b.st !== 'wait' && b.v.vd === SS.date).reverse(); let h = '';
  pend.forEach(b=>{ const has = b.v.qv !== undefined && b.v.qv !== null;
    h += `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><span class="ss-ttl" style="font-size:16px">Achat du ${esc(ck_frDate(b.d))}${b.hm ? ' · ' + esc(b.hm) : ''}</span><span class="ss-chip c-a">reçu automatiquement</span></div><div class="ss-note">Dépenses : ${ss_fg(b.q)}${b.f ? ' · ' + esc(b.f) : ''}. Compté automatiquement dans le bilan à l’heure de l’achat, non confirmé par toi. Corrige le chiffre si besoin, puis ✓ Reçu (ou ✗ Refuser si rien n’est arrivé).</div><div class="ss-row"><span class="ss-lab">Poids reçu</span><div class="ss-fld"><input type="text" inputmode="decimal" autocomplete="off" class="${has ? '' : 'pre'}" data-k="mgb|${esc(b.id)}|qv" data-def="${esc(ss_fmt(b.q))}" value="${esc(ss_fmt(has ? b.v.qv : b.q))}" onfocus="this.select()" onblur="ss_blur(this)"><span class="u">g</span></div></div><div class="ss-two" style="margin-top:8px"><button class="ss-cta" onclick="ss_mgbSet(${ck_a(b.id)},true)">✓ Reçu</button><button class="ss-cta red" onclick="ss_mgbSet(${ck_a(b.id)},false)">✗ Refuser</button></div></div>`; });
  if(done.length) h += `<div class="ss-card" style="padding:10px 14px"><div class="ss-note" style="margin:0 0 6px">Achats traités</div>` + done.map(ss_mgbDone).join('') + '</div>';
  return h + ss_crRec('Sushi', 'g');
}
function ss_gaCard(e, type){
  const f = e.f || {}, id = e.id, done = !!(e.ok || e.no), k0 = type === 'gd' ? 'b' : e.v2 ? 'n' : 'm', fl = (lab, k, u)=>ss_row(lab, `ev|${id}|${k}`, ss_fval(e, k), u || 'g', ss_ffa(e, k));
  const cx = done && !ss_locked(((e.fa || {})[k0]) || '') ? `<button class="ss-bt" style="height:30px;font-size:12px" onclick="ss_cancel(${ck_a(id)})">Annuler</button>` : '';
  let ttl = '', body = '';
  if(type === 'gd'){
    ttl = done ? 'Décorticage de ' + esc(ss_hm(e.at)) : 'Nouveau décorticage'; const b = ss_n(f.b), d = ss_n(f.d);
    body = fl('Gamba brute sortie du stock', 'b') + fl('Gamba décortiquée obtenue', 'd') + (b > 0 && d > 0 ? (d > b ? `<div class="ss-res rs-w"><span>La décortiquée dépasse la brute</span><span>${ss_fg(d - b)}</span></div>` : `<div class="ss-res rs-i"><span>Carapaces (calculé)</span><span>${ss_fg(b - d)} · ${ss_fmt((b - d) / b * 100)} %</span></div>`) : '');
  } else {
    ttl = e.no ? 'Lot ' + esc(e.no) : 'Nouveau lot'; const m = ss_n(f.m), n = ss_n(f.n);
    if(done && !e.v2){   // lot enregistré avant le nouveau circuit
      body = fl('Gamba décortiquée utilisée', 'u') + fl('Farce obtenue', 'o') + fl('Farce mise dans les nems', 'm') + fl('Pièces de nem obtenues', 'n', 'pcs') + (m > 0 && n > 0 ? `<div class="ss-res rs-i"><span>${esc(e.no)}</span><span>${ss_fmt(m / n)} g par nem</span></div>` : '');
    } else {
      const cf = done ? ss_n(e.cf) : ss_gaRep(id), su = ss_fval(e, 'u') !== null, av = su ? 0 : ss_gaDecAvail(), lk = ss_locked(ss_ffa(e, 'u')) ? ' lk' : '', u = ss_n(f.u), o = ss_n(f.o);
      body = `<div class="ss-res rs-i" style="margin:0 0 12px"><span>Farce reportée du lot précédent</span><span>${ss_fg(cf)}</span></div>`
        + (su ? fl('1 · Gamba décortiquée utilisée', 'u') : `<div class="ss-row"><span class="ss-lab">1 · Gamba décortiquée utilisée <span class="ss-sub">${av > 0 ? '· proposée : stock disponible, corrige selon ton utilisation' : '· aucun stock disponible, saisis la quantité'}</span></span><div class="ss-fld${lk}"><input type="text" inputmode="decimal" autocomplete="off" class="pre" data-k="${esc('ev|' + id + '|u')}" data-def="${esc(ss_fmt(av))}" value="${esc(ss_fmt(av))}" ${lk ? 'readonly' : ''} onfocus="this.select()" oninput="this.classList.remove('pre')" onblur="ss_blur(this)"><span class="u">g</span></div></div>`)
        + fl('2 · Farce obtenue', 'o') + fl('3 · Nems fabriqués', 'n', 'pcs')
        + `<div class="ss-row"><span class="ss-lab">4 · Farce restante non utilisée <span class="ss-sub">· saisis 0 s’il n’en reste pas</span></span>${ss_ifld(`ev|${id}|r`, ss_fval(e, 'r'), 'g', ss_ffa(e, 'r'))}</div>`
        + (e.no ? `<div class="ss-res rs-i"><span>Farce mise dans les nems</span><span>${ss_fg(m)}</span></div><div class="ss-res rs-i"><span>Poids par nem</span><span>${n > 0 && m > 0 ? ss_fmt(m / n) + ' g' : '—'}</span></div><div class="ss-res rs-i"><span>Rendement gamba → farce</span><span>${u > 0 && o > 0 ? ss_fmt(o / u * 100) + ' %' : '—'}</span></div>${e.up ? '<div class="ss-note" style="margin:8px 0 0">Gamba utilisée : valeur proposée, non modifiée.</div>' : ''}`
          : '<div class="ss-note" style="margin:8px 0 0">Le lot est créé quand les 4 cases sont remplies. La farce restante passe au lot suivant.</div>');
    }
  }
  return `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><span class="ss-ttl" style="font-size:16px">${ttl}</span>${cx}</div>${body}</div>`;
}
function ss_gaSvc(){
  const P = 'Wok', doc = ss_doc(SS.date), types = ['gd', 'gn'], ty = (SS.cvV || {})[P] || '', NM = { gd:'Décorticage', gn:'Lot de nems gamba' }, mine = (t)=>ss_evs(doc).filter(e=>e.p === P && e.t === t && (e.ok || e.no));
  if(types.indexOf(ty) < 0){
    const bt = (t, lab)=>{ const n = mine(t).length; return `<button onclick="ss_cvNew('${t}',${ck_a(P)})">${lab}${n ? ' · ' + n : ''}</button>`; };
    return `<div class="ss-two">${bt('gd', '+ Décorticage')}${bt('gn', '+ Lot de nems')}</div><div class="ss-empty">Touche un bouton pour saisir.</div>`;
  }
  let h = `<div style="display:flex;align-items:center;gap:10px;margin:0 0 10px"><button class="ss-bt" onclick="ss_cvBack(${ck_a(P)})">‹ Retour</button><span class="ss-ttl" style="font-size:16px">${esc(NM[ty])}</span></div>`;
  let id = SS.cvOn[ty + '|' + P], x = id ? (doc.ev || {})[id] : null;
  if(!id || (x && (x.ok || x.no || x.del))){ id = ss_newDraft(ty, P); SS.cvOn[ty + '|' + P] = id; x = null; }
  h += ss_gaCard(Object.assign({ id }, x || { f:{}, fa:{} }), ty);
  const old = mine(ty).filter(e=>e.id !== id).reverse();
  if(old.length) h += ss_svcSplit(P, old, e=>ss_gaCard(e, ty));
  return h;
}
function ss_admGam(G){
  if(!G || !G.any) return '';
  let h = `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FF9A8C"></span><b>Gamba · stock brute du restaurant</b></div>` + ss_relGrid('gamB') + ss_kv('Achats (Dépenses, comptés dès l’achat)', '+ ' + ss_fg(G.arr)) + (G.refus > 0 ? ss_kv('Achats refusés (non comptés)', ss_fg(G.refus)) : '') + (G.attente > 0 ? ss_kv('Achats pas encore validés', ss_fg(G.attente)) : '') + ss_kv('Livraisons de la réserve validées', '+ ' + ss_fg(G.delOk)) + (G.delPend > 0 ? ss_kv('Livraisons pas encore validées', ss_fg(G.delPend)) : '') + ss_kv('Solde de la réserve (chez moi)', ss_fg(G.solde)) + '</div>';
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#7FE3A6"></span><b>Gamba · décortiquée</b></div>` + ss_kv('Brute sortie · décortiquée obtenue', ss_fg(G.b) + ' · ' + ss_fg(G.d), 1) + ss_kv('Carapaces (calculé)', ss_fg(G.car) + (G.carPct !== null ? ' (' + ss_fmt(G.carPct) + ' %)' : '')) + ss_relGrid('gamD') + ss_kv('Dont mise dans les nems · vendue au wok', '− ' + ss_fg(G.mis) + ' · − ' + ss_fg(G.sold)) + '</div>';
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#8FC8FF"></span><b>Nems gamba · lots (le plus ancien d’abord)</b></div>` + (G.lots.length ? G.lots.map(l=>`<div class="ss-kv f" style="flex-direction:column;gap:2px;border-top:1px solid var(--ss-ln2)"><span><b>${esc(l.id)}</b>${l.f > 0 && l.q > 0 ? ' · ' + ss_fmt(l.f / l.q) + ' g par nem' : ''}</span><span style="text-align:left;font-weight:400;color:var(--ss-mu3)">${ss_fg(l.q, 'pcs')} · vendus ${ss_fg(l.sold, 'pcs')} · pertes ${ss_fg(l.loss, 'pcs')} · restant ${ss_fg(l.left, 'pcs')}</span></div>`).join('') : '<div class="ss-note">Aucun lot de nems gamba.</div>')
    + ss_relGrid('gamN', 'Nems gamba') + (G.farce && (G.farce.o > 0 || G.farce.v > 0) ? ss_kv('Farce gamba : reportée · faite · mise · perte', ss_fg(G.farce.v) + ' · ' + ss_fg(G.farce.o) + ' · ' + ss_fg(G.farce.m) + ' · ' + ss_fg(G.farce.p)) + ss_kv('Farce restante (passe au lot suivant)', ss_fg(G.farce.rest)) : '') + (G.short > 0 ? `<div class="ss-banner ss-ban wa" style="margin-top:8px">${ss_fg(G.short, 'pcs')} vendues sans lot correspondant.</div>` : '') + '</div>';
  return h;
}
/* ---------- viande hachée (poste Chaud seulement) ----------
   achats Dépenses (nom contenant ss_cfg.vhName, « viande hachée » par défaut) validés par le cuisinier Chaud : ss_mgb.v[<id achat>] comme la gamba
   ss_<date>.ev : vg (lot de farce gyoza bœuf : f.u viande hachée utilisée, f.f farce obtenue, no GB-MMDD-nn)
   ss_<date>.fin.Wok.f : vh_r viande hachée restante · vh_p perte viande · vh_fr farce gyoza bœuf restante · vh_fp perte farce */
const SS_VH_FROM = '2026-12-11';
const ss_nrm = (x)=>String(x || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const ss_vhName = ()=>ss_nrm(ss_cfgNow().vhName || 'viande hachée') || 'viande hachee';
function ss_vhBuys(list){
  const nm = ss_vhName(), bv = ss_mgbNow().v || {}, seen = {}, out = [];
  (list || (SS.buy || []).concat(SS.prevBuys || [])).forEach(m=>{
    if(!m || m.type !== 'Achat' || !m._id || seen[m._id]) return; const a = ss_nrm(m.articleNom); if(!a || a.indexOf(nm) < 0 || String(m.date || '') < SS_VH_FROM) return; seen[m._id] = 1;
    const q = Math.round(ss_n(m.quantite) * (stk_unitF(m.unite) || 1)); if(!(q > 0)) return; const v = bv[m._id] || {};
    out.push({ id:m._id, x:{ id:'vh', n:'Viande hachée' }, d:m.date || '', hm:/^\d{1,2}:\d{2}/.test(String(m.heure || '')) ? String(m.heure).slice(0, 5).padStart(5, '0') : '', ts:ss_mgT(m.date, m.heure, '23:59'), q, f:String(m.fournisseur || ''), n:m.articleNom, st:v.ok === true ? 'ok' : v.ok === false ? 'no' : 'wait', v });
  });
  return out.sort((a, b)=>a.ts - b.ts);
}
function ss_vhRec(){
  const bs = ss_vhBuys(), pend = bs.filter(b=>b.st === 'wait'), done = bs.filter(b=>b.st !== 'wait' && b.v.vd === SS.date).reverse(); let h = '';
  pend.forEach(b=>{ const has = b.v.qv !== undefined && b.v.qv !== null;
    h += `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><span class="ss-ttl" style="font-size:16px">Achat du ${esc(ck_frDate(b.d))}${b.hm ? ' · ' + esc(b.hm) : ''}</span><span class="ss-chip c-a">reçu automatiquement</span></div><div class="ss-note">Dépenses : ${ss_fg(b.q)}${b.f ? ' · ' + esc(b.f) : ''}. Compté automatiquement dans le bilan à l’heure de l’achat, non confirmé par toi. Corrige le chiffre si besoin, puis ✓ Reçu (ou ✗ Refuser si rien n’est arrivé).</div><div class="ss-row"><span class="ss-lab">Poids reçu</span><div class="ss-fld"><input type="text" inputmode="decimal" autocomplete="off" class="${has ? '' : 'pre'}" data-k="mgb|${esc(b.id)}|qv" data-def="${esc(ss_fmt(b.q))}" value="${esc(ss_fmt(has ? b.v.qv : b.q))}" onfocus="this.select()" onblur="ss_blur(this)"><span class="u">g</span></div></div><div class="ss-two" style="margin-top:8px"><button class="ss-cta" onclick="ss_mgbSet(${ck_a(b.id)},true)">✓ Reçu</button><button class="ss-cta red" onclick="ss_mgbSet(${ck_a(b.id)},false)">✗ Refuser</button></div></div>`; });
  if(done.length) h += `<div class="ss-card" style="padding:10px 14px"><div class="ss-note" style="margin:0 0 6px">Achats traités</div>` + done.map(ss_mgbDone).join('') + '</div>';
  return h || `<div class="ss-empty">Aucun achat de viande hachée à valider.<br>Il apparaît ici quand il est saisi dans Dépenses.</div>`;
}
function ss_vhCard(e){
  const f = e.f || {}, id = e.id, u = ss_n(f.u), o = ss_n(f.f), cx = e.no && !ss_locked(((e.fa || {}).u) || '') ? `<button class="ss-bt" style="height:30px;font-size:12px" onclick="ss_cancel(${ck_a(id)})">Annuler le lot</button>` : '';
  return `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><span class="ss-ttl" style="font-size:16px">${e.no ? 'Lot ' + esc(e.no) : 'Nouveau lot'}</span>${cx}</div>`
    + ss_row('1 · Viande hachée utilisée', `ev|${id}|u`, ss_fval(e, 'u'), 'g', ss_ffa(e, 'u')) + ss_row('2 · Farce gyoza bœuf obtenue', `ev|${id}|f`, ss_fval(e, 'f'), 'g', ss_ffa(e, 'f'))
    + (e.no ? `<div class="ss-res rs-i"><span>Rendement viande → farce</span><span>${u > 0 && o > 0 ? ss_fmt(o / u * 100) + ' %' : '—'}</span></div>` : '<div class="ss-note" style="margin:8px 0 0">Le lot est créé tout seul dès que les deux cases sont remplies.</div>') + '</div>';
}
function ss_vhSvc(){
  const doc = ss_doc(SS.date), lots = ss_evs(doc).filter(e=>e.t === 'vg' && e.no), dId = ss_curDraft('vg', 'Wok'), dr = (doc.ev || {})[dId];
  let h = `<div class="ss-res rs-i" style="margin-bottom:10px"><span>Farce gyoza bœuf du jour${lots.length ? ' · ' + lots.length + ' lot' + (lots.length > 1 ? 's' : '') : ''}</span><span>${ss_fg(lots.reduce((a, e)=>a + ss_n((e.f || {}).f), 0))}</span></div>`;
  h += ss_vhCard(dr ? Object.assign({ id:dId }, dr) : { id:dId, f:{}, fa:{} });
  h += ss_svcSplit('Wok', lots.slice().reverse().filter(e=>e.id !== dId), ss_vhCard, e=>ss_n((e.f || {}).f));
  return h;
}
const SS_FIN_VH = [{ t:'Viande hachée', c:'#FF9A8C', r:[['vh_r', 'Reste', 'g'], ['vh_p', 'Perte', 'g']] }, { t:'Farce gyoza bœuf', c:'#8FC8FF', r:[['vh_fr', 'Reste', 'g'], ['vh_fp', 'Perte', 'g']] }];
const ss_vhFin = ()=>ss_finHtml('Wok', SS_FIN_VH);
function ss_vh(D, doc, prev, buy, gybQ){
  const ev = ss_evs(doc), lots = ev.filter(e=>e.t === 'vg' && e.no), bs = ss_vhBuys(buy ? buy.concat(SS.prevBuys || []) : undefined), fin = (d, k)=>ss_fin(d, 'Wok', k);
  const bq = (b)=>b.st === 'ok' ? ss_n(b.v.q) : b.v.qv !== undefined && b.v.qv !== null ? ss_n(b.v.qv) : b.q, arr = bs.filter(b=>b.st !== 'no' && b.d === D).reduce((a, b)=>a + bq(b), 0);
  const refus = bs.filter(b=>b.st === 'no' && b.d === D).reduce((a, b)=>a + b.q, 0), attente = bs.filter(b=>b.st === 'wait' && b.d === D).reduce((a, b)=>a + bq(b), 0);
  const oV = fin(prev, 'vh_r') || 0, used = lots.reduce((a, e)=>a + ss_n((e.f || {}).u), 0), pV = fin(doc, 'vh_p') || 0, dV = fin(doc, 'vh_r'), thV = oV + arr - used - pV;
  const oF = fin(prev, 'vh_fr') || 0, made = lots.reduce((a, e)=>a + ss_n((e.f || {}).f), 0), rF = fin(doc, 'vh_fr'), pF = fin(doc, 'vh_fp') || 0, usedF = rF === null ? null : oF + made - rF - pF;
  return { vh:{ open:oV, rec:arr, refus, attente, used, perte:pV, theo:thV, decl:dV, ecart:dV === null ? null : dV - thV, lots },
    gyb:{ open:oF, made, rest:rF, perte:pF, used:usedF, sold:gybQ, gpp:usedF !== null && gybQ > 0 && usedF > 0 ? usedF / gybQ : null },
    any:bs.length > 0 || lots.length > 0 || gybQ > 0 || dV !== null || rF !== null || oV > 0 || oF > 0 };
}
function ss_admVh(R){
  if(!R.vhAny && !ss_ingOn('vh')) return ''; const V = R.vh;
  let h = `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FF9A8C"></span><b>Viande hachée</b></div>` + ss_relGrid('vh') + (V.refus > 0 ? ss_kv('Achats refusés (non comptés)', ss_fg(V.refus)) : '') + (V.attente > 0 ? ss_kv('Achats pas encore validés (comptés)', ss_fg(V.attente)) : '') + '</div>';
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#8FC8FF"></span><b>Gyoza bœuf</b></div>` + ss_relGrid2('gyb', 'Farce de gyoza') + '</div>';
  return h;
}
/* ---------- avocat (Sushi) ----------
   Réception : achats Dépenses contenant « avocat » validés par le cuisinier (ss_mgb, comme la gamba) · Service : ss_<date>.ev type 'av' (f.w noyaux et peaux, une pesée par événement)
   Fin : ss_<date>.fin.Sushi.f : av_r avocat restant (entier + chair préparée) · av_p perte avocat abîmé */
const SS_AV_FROM = '2026-12-09';
const ss_avName = ()=>String(ss_cfgNow().avoName || 'avocat').trim().toLowerCase() || 'avocat';
function ss_avBuys(){
  const nm = ss_avName(), bv = ss_mgbNow().v || {}, seen = {}, out = [];
  (SS.buy || []).concat(SS.prevBuys || []).forEach(m=>{
    if(m.type !== 'Achat' || !m._id || seen[m._id]) return; const a = String(m.articleNom || '').trim().toLowerCase(); if(!a || a.indexOf(nm) < 0 || String(m.date || '') < SS_AV_FROM) return; seen[m._id] = 1;
    const q = Math.round(ss_n(m.quantite) * (stk_unitF(m.unite) || 1)); if(!(q > 0)) return; const v = bv[m._id] || {};
    out.push({ id:m._id, x:{ id:'avo', n:'Avocat' }, d:m.date || '', hm:/^\d{1,2}:\d{2}/.test(String(m.heure || '')) ? String(m.heure).slice(0, 5).padStart(5, '0') : '', ts:ss_mgT(m.date, m.heure, '23:59'), q, f:String(m.fournisseur || ''), n:m.articleNom, st:v.ok === true ? 'ok' : v.ok === false ? 'no' : 'wait', v });
  });
  return out.sort((a, b)=>a.ts - b.ts);
}
function ss_avRec(){
  const bs = ss_avBuys(), pend = bs.filter(b=>b.st === 'wait'), done = bs.filter(b=>b.st !== 'wait' && b.v.vd === SS.date).reverse(); let h = '';
  pend.forEach(b=>{ const has = b.v.qv !== undefined && b.v.qv !== null;
    h += `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><span class="ss-ttl" style="font-size:16px">Achat du ${esc(ck_frDate(b.d))}${b.hm ? ' · ' + esc(b.hm) : ''}</span><span class="ss-chip c-a">reçu automatiquement</span></div><div class="ss-note">Dépenses : ${ss_fg(b.q)}${b.f ? ' · ' + esc(b.f) : ''}. Compté automatiquement dans le bilan à l’heure de l’achat, non confirmé par toi. Corrige le chiffre si besoin, puis ✓ Reçu (ou ✗ Refuser si rien n’est arrivé).</div><div class="ss-row"><span class="ss-lab">Poids reçu</span><div class="ss-fld"><input type="text" inputmode="decimal" autocomplete="off" class="${has ? '' : 'pre'}" data-k="mgb|${esc(b.id)}|qv" data-def="${esc(ss_fmt(b.q))}" value="${esc(ss_fmt(has ? b.v.qv : b.q))}" onfocus="this.select()" onblur="ss_blur(this)"><span class="u">g</span></div></div><div class="ss-two" style="margin-top:8px"><button class="ss-cta" onclick="ss_mgbSet(${ck_a(b.id)},true)">✓ Reçu</button><button class="ss-cta red" onclick="ss_mgbSet(${ck_a(b.id)},false)">✗ Refuser</button></div></div>`; });
  if(done.length) h += `<div class="ss-card" style="padding:10px 14px"><div class="ss-note" style="margin:0 0 6px">Achats traités</div>` + done.map(ss_mgbDone).join('') + '</div>';
  return h || `<div class="ss-empty">Aucun achat d’avocat à valider.<br>Il apparaît ici quand il est saisi dans Dépenses.</div>`;
}
function ss_avCard(e){
  const id = e.id, done = !!e.ok, cx = done && !ss_locked(((e.fa || {}).w) || '') ? `<button class="ss-bt" style="height:30px;font-size:12px" onclick="ss_cancel(${ck_a(id)})">Supprimer</button>` : '';
  return `<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><span class="ss-ttl" style="font-size:16px">${done ? 'Pesée de ' + esc(ss_hm(e.at)) : 'Nouvelle pesée'}</span>${cx}</div>${ss_row('Noyaux et peaux', `ev|${id}|w`, ss_fval(e, 'w'), 'g', ss_ffa(e, 'w'))}</div>`;
}
function ss_avSvc(){
  const P = 'Sushi', doc = ss_doc(SS.date), mine = ss_evs(doc).filter(e=>e.p === P && e.t === 'av' && e.ok), tot = mine.reduce((a, e)=>a + ss_n((e.f || {}).w), 0);
  let id = SS.cvOn['av|' + P], x = id ? (doc.ev || {})[id] : null;
  if(!id || (x && (x.ok || x.del))){ id = ss_newDraft('av', P); SS.cvOn['av|' + P] = id; x = null; }
  let h = `<div class="ss-res rs-i" style="margin-bottom:10px"><span>Noyaux et peaux du jour${mine.length ? ' · ' + mine.length + ' pesée' + (mine.length > 1 ? 's' : '') : ''}</span><span>${ss_fg(tot)}</span></div>` + ss_avCard(Object.assign({ id }, x || { f:{}, fa:{} }));
  const old = mine.filter(e=>e.id !== id).reverse();
  if(old.length) h += ss_svcSplit(P, old, e=>ss_avCard(e), e=>ss_n((e.f || {}).w));
  return h + '<div class="ss-note" style="padding:0 4px">Chaque pesée s’enregistre dès que tu quittes la case, puis une nouvelle case s’ouvre.</div>';
}
const SS_FIN_AV = [{ t:'Avocat', c:'#7FE3A6', r:[['av_r', 'Restant (entier + chair préparée)', 'g'], ['av_p', 'Perte avocat abîmé', 'g']] }];
const ss_avFin = ()=>ss_finHtml('Sushi', SS_FIN_AV);
function ss_admAvo(){
  const D = SS.date, doc = ss_doc(D), prev = ss_doc(ck_addDays(D, -1)), bs = ss_avBuys(), ev = ss_evs(doc).filter(e=>e.t === 'av' && e.ok), r = ss_fin(doc, 'Sushi', 'av_r');
  if(!bs.length && !ev.length && r === null) return '';
  const bq = (b)=>b.st === 'ok' ? ss_n(b.v.q) : b.v.qv !== undefined && b.v.qv !== null ? ss_n(b.v.qv) : b.q, arr = bs.filter(b=>b.st !== 'no' && b.d === D).reduce((a, b)=>a + bq(b), 0), refus = bs.filter(b=>b.st === 'no' && b.d === D).reduce((a, b)=>a + b.q, 0), attente = bs.filter(b=>b.st === 'wait' && b.d === D).reduce((a, b)=>a + bq(b), 0);
  const open = ss_fin(prev, 'Sushi', 'av_r') || 0, noy = ev.reduce((a, e)=>a + ss_n((e.f || {}).w), 0), p = ss_fin(doc, 'Sushi', 'av_p') || 0, cons = r === null ? null : open + arr - r - noy - p;
  return `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#7FE3A6"></span><b>Avocat · Sushi</b></div>` + ss_kv('Veille (déclaré)', ss_fg(open), 1) + ss_kv('Achats (Dépenses, comptés dès l’achat)', '+ ' + ss_fg(arr)) + (refus > 0 ? ss_kv('Achats refusés (non comptés)', ss_fg(refus)) : '') + (attente > 0 ? ss_kv('dont non confirmés par le cuisinier', ss_fg(attente)) : '')
    + ss_kv('Noyaux et peaux (' + ev.length + ' pesée' + (ev.length > 1 ? 's' : '') + ')', '− ' + ss_fg(noy)) + ss_kv('Perte avocat abîmé', '− ' + ss_fg(p)) + ss_kv('Restant déclaré', r === null ? '—' : ss_fg(r)) + ss_kv('Consommé en plats (calculé)', cons === null ? '—' : ss_fg(cons))
    + (cons !== null && cons < 0 ? `<div class="ss-banner ss-ban wa" style="margin-top:8px">Le consommé est négatif : un achat ou une pesée manque probablement.</div>` : '') + '</div>';
}
/* ---------- écart par cuisinier (relèves) ----------
   ss_<date>.finA.<Wok|Sushi>.<id> = { f, by, byN, at } : pesées d’un cuisinier archivées quand un autre cuisinier prend la suite · écart de la relève = calcul du jour arrêté à son heure */
const SS_REL = {   // [titre, adaptateur(R) → { o:veille, s:sorties, p:pertes, th:théorique, de:déclaré }, unité, libellé des entrées, libellé des sorties]
  Wok:[['wok', 'Poulet wok', R=>({ o:R.wok.open, s:R.wok.sold, p:R.wok.perte, th:R.wok.theo, de:R.wok.decl }), 'g', 'Reçu', 'Vendus'],
    ['hac', 'Poulet à hacher', R=>({ o:R.hac.open, s:R.hac.usedN + R.hac.usedG, p:R.hac.perte, th:R.hac.theo, de:R.hac.decl }), 'g', 'Reçu', 'Utilisé'],
    ['fn', 'Farce nem', R=>({ o:R.fn.open, s:R.fn.used, p:R.fn.perte, th:R.fn.theo, de:R.fn.decl }), 'g', 'Faite', 'Utilisée'],
    ['nem', 'Nems', R=>({ o:R.nem.open, s:R.nem.sold + (R.nem.mis || 0), p:R.nem.perte, th:R.nem.theo, de:R.nem.decl }), 'pcs', 'Faits + retours', 'Vendus + réserve'],
    ['gamB', 'Gamba brute', R=>({ o:R.gam.open, s:R.gam.used, p:R.gam.perteB, th:R.gam.theoB, de:R.gam.declB }), 'g', 'Reçu', 'Décortiqué'],
    ['gamD', 'Gamba décortiquée', R=>({ o:R.gam.openD, s:R.gam.mis + R.gam.sold, p:R.gam.perteD, th:R.gam.thD, de:R.gam.declD }), 'g', 'Décortiquée', 'Utilisée'],
    ['gamN', 'Nems gamba', R=>({ o:R.gam.openN, s:R.gam.nemSold, p:R.gam.perteN, th:R.gam.thN, de:R.gam.declN }), 'pcs', 'Faits', 'Vendus'],
    ['vh', 'Viande hachée', R=>({ o:R.vh.open, s:R.vh.used, p:R.vh.perte, th:R.vh.theo, de:R.vh.decl }), 'g', 'Reçu', 'Utilisé dans la farce']],
  Sushi:[['crispy', 'Poulet crispy', R=>({ o:0, s:R.sushi.sold, p:0, th:R.sushi.theo, de:R.sushi.jete }), 'g', 'Obtenu', 'Vendu'],
    ['crevB', 'Crevette brute', R=>({ o:R.crev.open, s:R.crev.used, p:R.crev.perteB, th:R.crev.theoB, de:R.crev.declB }), 'g', 'Reçu', 'Décortiquée'],
    ['crevD', 'Crevette décortiquée', R=>({ o:R.crev.Sushi.openD, s:R.crev.Sushi.m, p:R.crev.Sushi.perte, th:R.crev.Sushi.thD, de:R.crev.Sushi.declD }), 'g', 'Décortiquée', 'Mise en crispy'],
    ['crevC', 'Crevette crispy', R=>({ o:R.crev.Sushi.openC, s:R.crev.Sushi.sold, p:R.crev.Sushi.perteC, th:R.crev.Sushi.thC, de:R.crev.Sushi.declC }), 'g', 'Faite', 'Vendue'],
    ['salF', 'Saumon filets', R=>({ o:R.sal.openF, s:R.sal.NF, p:R.sal.perteF, th:R.sal.thF, de:R.sal.declF }), 'g', 'Reçu', 'Nettoyé'],
    ['salN', 'Saumon nettoyé', R=>({ o:R.sal.openN, s:R.sal.spQ + R.sal.soldS, p:R.sal.perteN, th:R.sal.thN, de:R.sal.declN }), 'g', 'Nettoyé', 'Vendu']] };
/* découpe de l'aide : chaque cuisine (Chaud, Sushi) reçoit sa part dans le service en cours chez elle à l'heure de la découpe
   (matin tant que sa Fin du matin n'est pas commencée), quel que soit le service choisi par l'aide. L'admin peut la déplacer (svcP). */
const ss_cutHas = (c, P)=>(P === 'Wok' ? ['w', 'h'] : ['s']).some(k=>ss_n((c.f || {})[k]) > 0);
function ss_cutSvc(c, P, D){
  D = D || SS.date; if(c.svcP && (c.svcP[P] === 'm' || c.svcP[P] === 's')) return c.svcP[P];
  const t = Date.parse(c.at || ''); if(isNaN(t)) return 'm';
  const X = ss_finSheets(P, D), mo = X.mA ? X.mA.o : X.has && X.lS === 'm' ? X.fo : null;
  if(mo){ const l = [ss_finT0(mo), mo.at || ''].map(x=>Date.parse(x)).filter(x=>!isNaN(x)); if(l.length) return t > Math.min.apply(null, l) ? 's' : 'm'; }
  // aucune Fin du matin : soir seulement si les cuisiniers de ce poste n'ont choisi que le soir avant la découpe
  const log = (ss_doc(D).svcLog) || {}, role = P === 'Wok' ? 'wok' : 'sushi', last = {};
  Object.keys(log).sort().forEach(k=>{ const x = log[k]; if(x && x.w && Date.parse(x.at) <= t && ss_roles(x.w).indexOf(role) >= 0) last[x.w] = x.a; });
  const a = Object.keys(last).map(w=>last[w]);
  return a.length && a.every(v=>v === 's') ? 's' : 'm';
}
function ss_cutMove(id, P, S){   // admin : ranger la part d'une cuisine dans l'autre service (suivi gardé dans h)
  if(!ss_isAdm()) return; const D = SS.date, c = (ss_doc(D).ev || {})[id]; if(!c) return;
  ck_write('ss_' + D, { ssdate:D, ev:{ [id]:{ svcP:{ [P]:S }, h:{ [Date.now()]:{ k:'svc', o:ss_cutSvc(c, P, D), n:S, w:'Admin · ' + (P === 'Wok' ? 'Chaud' : 'Sushi'), a:ck_nowIso() } } } } }); SS.dirty = true; ss_render();
}
function ss_cutSvcHtml(c){
  return ['Wok', 'Sushi'].filter(P=>ss_cutHas(c, P)).map(P=>{ const S = ss_cutSvc(c, P), o = S === 'm' ? 's' : 'm';
    return `<div class="ss-note" style="margin:6px 0 0;display:flex;justify-content:space-between;align-items:center"><span>${P === 'Wok' ? 'Chaud' : 'Sushi'} : ${ss_svcI(S)} service du ${ss_svcN(S)}</span><button class="ss-bt" style="height:28px;font-size:12px" onclick="ss_cutMove(${ck_a(c.id)},'${P}','${o}')">${ss_svcI(o)} Passer au ${ss_svcN(o)}</button></div>`; }).join('');
}
function ss_ecAt(P, snap){
  const D = SS.date, doc = JSON.parse(JSON.stringify(ss_doc(D))), cut = Date.parse(snap.at), prev = ss_doc(ck_addDays(D, -1)), sm = (snap.svc || ss_svcGuess(D, snap.at || '')) === 'm';
  doc.fin = Object.assign({}, doc.fin || {}, { [P]:{ f:snap.f, by:snap.by, byN:snap.byN } });
  const all = ss_doc(SS.date).ev || {};
  Object.keys(doc.ev || {}).forEach(id=>{ const e = doc.ev[id], t = Date.parse((e && (e.lat || e.at)) || ''), c = e && (e.t === 'cut' ? Object.assign({ id }, e) : e.t === 'rec' ? all[e.cut] : null), sv = e && sm ? (c ? ss_cutSvc(c, P) : ss_evSvc(e, cut, P)) : ''; if(sv ? sv === 's' : !isNaN(t) && t > cut) delete doc.ev[id]; });
  const rp = SS.rp ? Object.assign({}, SS.rp, { tickets:(SS.rp.tickets || []).filter(tk=>{ const t = stk_tkMs(D, tk); return isNaN(t) || t <= cut; }) }) : SS.rp;
  const buy = (SS.buy || []).filter(m=>ss_mgT(m.date, m.heure, '23:59') <= cut), res = JSON.parse(JSON.stringify(ss_resNow()));
  Object.keys(res.ev || {}).forEach(id=>{ const e = res.ev[id], t = Date.parse((e && (e.vat || e.at)) || ''); if(!isNaN(t) && t > cut) delete res.ev[id]; });
  return ss_calc(D, doc, prev, rp, buy, ss_openCut(), res);
}
/* écart par cuisinier : une colonne par cuisinier qui a saisi (veille = pesée déclarée du précédent) + une colonne « Total journée »
   valeurs d'un cuisinier = différences entre deux calculs cumulés de la journée (arrêtés à l'heure de chaque relève) ; ses pertes = celles qu'il a déclarées lui-même */
function ss_relPrep(R){
  const doc = ss_doc(SS.date), fa = doc.finA || {}, out = { R }; 
  ['Wok', 'Sushi'].forEach(P=>{
    const A = Object.keys(fa[P] || {}).map(id=>fa[P][id]).filter(a=>a && a.at && !a.mg).sort((a, b)=>String(a.at).localeCompare(String(b.at)));
    const live = (doc.fin || {})[P] || {}, hasLive = ss_finHas(live), cums = A.map(a=>{ try{ return ss_ecAt(P, a); }catch(e){ return null; } });
    const heads = A.map(a=>({ n:a.byN || '?', t:ss_hm(a.at) }));
    const lt = ss_finT1(live), ats = A.map(a=>Date.parse(a.at));
    // Fin du matin saisie mais pas encore celle du soir, et découpe arrivée ensuite : la colonne du matin s'arrête là, la suite est « En cours »
    const split = hasLive && ss_finSheets(P).lS === 'm' && ss_evs(doc).some(e=>e.t === 'cut' && e.ok && ss_cutHas(e, P) && ss_cutSvc(e, P) === 's');
    let end = null;
    if(split){
      const m = Object.assign({}, live, { at:live.done || lt, svc:'m' }); try{ cums.push(ss_ecAt(P, m)); }catch(e){ cums.push(null); }
      heads.push({ n:live.byN || '?', t:ss_hm(lt) }); ats.push(Date.parse(m.at));
      const d2 = Object.assign({}, doc, { fin:Object.assign({}, doc.fin, { [P]:{ f:{} } }) }); end = ss_calc(SS.date, d2, ss_doc(ck_addDays(SS.date, -1)), SS.rp, SS.buy, ss_openCut(), ss_resNow());
    }
    heads.push({ n:!split && hasLive ? (live.byN || '?') : 'En cours', t:!split && hasLive ? ss_hm(lt) : '' });
    out[P] = { cums, heads, hasLive, ats, end };
  });
  SS.relC = out; SS.lbInfo = {}; return out;
}
function ss_relGrid(id, label){
  const C = SS.relC; if(!C) return '';
  let P = null, d = null; ['Wok', 'Sushi'].forEach(k=>{ SS_REL[k].forEach(x=>{ if(x[0] === id){ P = k; d = x; } }); }); if(!d) return '';
  const nb = (v)=>{ const x = Number(v); return isNaN(x) ? 0 : ck_r(x); };
  const fm = (v)=>{ const x = ck_r(v), t = String(Math.abs(x)).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, ' '); return (x < 0 ? '−' : '') + t; };
  const neg = (v)=>{ const x = ck_r(v); return x === 0 ? '0' : '−' + fm(Math.abs(x)); };
  const pill = (e)=>e === null ? '<span style="color:var(--ss-mu)">—</span>' : `<div style="width:86%;border-radius:10px;padding:7px 0;text-align:center;font-weight:700;font-size:14px;background:${e === 0 ? 'var(--ss-gB)' : 'var(--ss-aB)'};color:${e === 0 ? 'var(--ss-gT)' : 'var(--ss-aT)'}">${e === 0 ? '0' : (e > 0 ? '+' : '−') + fm(Math.abs(e))}</div>`;
  const cs = 'display:flex;align-items:center;justify-content:center;min-height:42px;box-sizing:border-box;padding:0 2px;text-align:center;', BT = 'border-top:1px solid var(--ss-ln2);';
  const pc = C[P], tk = (R)=>{ try{ const v = d[2](R), o = nb(v.o), s = nb(v.s), p = nb(v.p), th = nb(v.th); return { o, s, p, th, i:th - o + s + p, de:v.de === null || v.de === undefined || isNaN(v.de) ? null : nb(v.de) }; }catch(e){ return null; } };
  const snaps = pc.cums.map(c=>c ? tk(c) : null); snaps.push(tk(pc.end || C.R));
  const u = d[3] === 'pcs' ? 'pcs' : 'g', ttl = label ? `<div style="font-weight:700;font-size:13px;margin:10px 0 2px">${esc(label)} <span style="font-weight:400;color:var(--ss-mu);font-size:12px">${u}</span></div>` : `<div class="ss-note" style="text-align:right;margin:0 0 2px">${u}</div>`;
  if(snaps.every(x=>!x || (x.o === 0 && x.s === 0 && x.p === 0 && x.th === 0 && x.de === null))) return ttl + '<div class="ss-note" style="margin:4px 0 8px">Rien saisi pour l’instant.</div>';
  const cols = []; let prev = null, lastDe = null;
  snaps.forEach((x, k)=>{
    if(!x){ cols.push(null); return; }
    const o = k === 0 || lastDe === null ? x.o : lastDe, di = x.i - (prev ? prev.i : 0), ds = x.s - (prev ? prev.s : 0), p = x.p, th = ck_r(o + di - ds - p);
    cols.push({ k, o, i:di, s:ds, p, th, de:x.de, ec:x.de === null ? null : ck_r(x.de - th) });
    prev = x; if(x.de !== null) lastDe = x.de;
  });
  (SS.relEc = SS.relEc || {})[id] = { cols, u };
  const okc = cols.filter(Boolean); if(!okc.length) return '';
  const last = cols[cols.length - 1], i0 = okc.reduce((a, c)=>a + c.i, 0), s0 = okc.reduce((a, c)=>a + c.s, 0), p0 = okc.reduce((a, c)=>a + c.p, 0), th0 = ck_r(okc[0].o + i0 - s0 - p0), dn = last ? last.de : null;
  const tot = { t:1, k:-1, o:okc[0].o, i:i0, s:s0, p:p0, th:th0, de:dn, ec:dn === null || okc.some(c=>c.de === null) ? null : ck_r(dn - th0) };
  const cr = id === 'crispy', ats = pc.ats || [], lots = cr && C.R.sushi ? C.R.sushi.lots || [] : [];
  const obt = (c)=>{
    if(!cr) return fm(c.i);
    const lo = c.k < 0 ? -Infinity : (ats[c.k - 1] === undefined ? -Infinity : ats[c.k - 1]), hi = c.k < 0 ? Infinity : (ats[c.k] === undefined ? Infinity : ats[c.k]), hd = c.k < 0 ? { n:'Total', t:'journée' } : pc.heads[c.k] || { n:'?', t:'' };
    const evN = {}; ss_evs(ss_doc(SS.date)).forEach(e=>{ if(e.no) evN[e.no] = e; }); const two = ats.length === 1 && ss_finSheets(P).mA, cutS = ss_svcCut(P);
    const ls = lots.filter(l=>{ if(c.k < 0) return true; const e = evN[l.id]; if(two && e){ const sv = ss_evSvc(e, cutS, P); if(sv) return sv === (c.k === 0 ? 'm' : 's'); } return typeof l.t === 'number' && !isNaN(l.t) && l.t > lo && l.t <= hi; });
    SS.lbInfo['c' + c.k] = { t:'Lots · ' + (c.k < 0 ? 'Total journée' : hd.n + (hd.t ? ' ' + hd.t : '')), q:c.i, ls };
    return `<span data-lb="c${c.k}" onclick="ss_lotBub('c${c.k}')" style="border-bottom:1px dotted var(--ss-mu);cursor:pointer">${fm(c.i)}</span>`;
  };
  const rows = [['Veille', c=>fm(c.o)], [d[4], obt], [d[5], c=>neg(c.s)], ['Perte', c=>neg(c.p)], ['Théo·décl.', c=>fm(c.th) + ' · ' + (c.de === null ? '—' : fm(c.de))]];
  if(cr){ const lastK = cols.length - 1; rows.push(['% jeté', c=>{ if(c.de === null) return '—'; if(!c.t && c.k < lastK) return 'gardé'; const base = c.o + c.i; return base > 0 ? ss_fmt(c.de / base * 100) + ' %' : '—'; }]); }   // crispy restant à une relève = gardé pour la suivante, pas jeté ; % jeté = jeté ÷ (veille + obtenu)
  return ss_relBuild(P, cols.concat([tot]), rows, true, ttl);
}
function ss_relBuild(P, all, rows, withEc, ttl){
  const pc = SS.relC[P], N = all.length;
  const fm = (v)=>{ const x = ck_r(v), t = String(Math.abs(x)).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f'); return (x < 0 ? '−' : '') + t; };
  const pill = (e)=>e === null || e === undefined ? '<span style="color:var(--ss-mu)">—</span>' : `<div style="width:86%;border-radius:10px;padding:7px 0;text-align:center;font-weight:700;font-size:14px;background:${e === 0 ? 'var(--ss-gB)' : 'var(--ss-aB)'};color:${e === 0 ? 'var(--ss-gT)' : 'var(--ss-aT)'}">${e === 0 ? '0' : (e > 0 ? '+' : '−') + fm(Math.abs(e))}</div>`;
  const cs = 'display:flex;align-items:center;justify-content:center;min-height:42px;box-sizing:border-box;padding:0 2px;text-align:center;', BT = 'border-top:1px solid var(--ss-ln2);';
  const colS = (c, pos, k)=>c && c.t ? 'background:rgba(127,127,127,.16);border-left:2px solid var(--ss-tx);border-right:2px solid var(--ss-tx);' + (pos === 'top' ? 'border-top:2px solid var(--ss-tx);border-radius:12px 12px 0 0;' : pos === 'bot' ? 'border-bottom:2px solid var(--ss-tx);border-radius:0 0 12px 12px;' : '') : (k > 0 ? 'border-left:1px solid var(--ss-ln2);' : '');
  let g = '<div style="min-height:52px"></div>' + all.map((c, k)=>{ const hd = c && c.t ? { n:'Total', t:'journée' } : pc.heads[k] || { n:'?', t:'' }; return `<div style="${cs}min-height:52px;flex-direction:column;line-height:1.2;${colS(c, withEc ? 'top' : 'top', k)}"><b style="font-size:13px">${esc(hd.n)}</b><span style="font-size:11.5px;color:var(--ss-mu)">${esc(hd.t)}</span></div>`; }).join('');
  rows.forEach((r, ri)=>{ const lastRow = !withEc && ri === rows.length - 1;
    g += `<div style="${cs}${BT}justify-content:flex-start;padding-left:2px;font-size:13.5px;color:var(--ss-mu3);white-space:nowrap">${esc(r[0])}</div>` + all.map((c, k)=>`<div style="${cs}${BT}${colS(c, lastRow ? 'bot' : '', k)}font-size:13.5px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap">${c ? r[1](c) : '—'}</div>`).join(''); });
  if(withEc) g += `<div style="${cs}${BT}justify-content:flex-start;padding-left:2px;min-height:54px;font-weight:700;font-size:14px">Écart</div>` + all.map((c, k)=>`<div style="${cs}${BT}${colS(c, 'bot', k)}min-height:54px">${pill(c ? c.ec : null)}</div>`).join('');
  return ttl + `<div style="overflow-x:auto"><div style="display:grid;grid-template-columns:repeat(${N + 1},minmax(${N > 3 ? 78 : 0}px,1fr));min-width:${N > 3 ? (N + 1) * 78 : 0}px">${g}</div></div>`;
}
/* farce de gyoza et poulet cru du Sushi : pas de quantité théorique (l'utilisé est déduit de la pesée), donc colonnes sans ligne « Écart » */
function ss_relGrid2(kind, label){
  const C = SS.relC; if(!C) return '';
  const gy = kind === 'gyo' || kind === 'gyb', P = gy ? 'Wok' : 'Sushi', pc = C[P];
  const nb = (v)=>{ const x = Number(v); return v === null || v === undefined || isNaN(x) ? 0 : ck_r(x); }, nn = (v)=>v === null || v === undefined || isNaN(Number(v)) ? null : ck_r(Number(v));
  const fm = (v)=>{ const x = ck_r(v), t = String(Math.abs(x)).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f'); return (x < 0 ? '−' : '') + t; };
  const neg = (v)=>{ const x = ck_r(v); return x === 0 ? '0' : '−' + fm(Math.abs(x)); }, op = (v)=>v === null ? '—' : fm(v);
  const tk = (R)=>{ try{ const G = R[kind === 'gyb' ? 'gyb' : 'gyo']; return gy ? { o:nb(G.open), i:nb(G.made), p:nb(G.perte), rest:nn(G.rest), sold:nb(G.sold), cr:0 } : { o:nb(R.sushi.open), i:nb(R.sushi.rec), p:nb(R.sushi.perte), rest:nn(R.sushi.rest), sold:0, cr:nb(R.sushi.crispy) }; }catch(e){ return null; } };
  const snaps = pc.cums.map(c=>c ? tk(c) : null); snaps.push(tk(pc.end || C.R));
  const ttl = `<div style="font-weight:700;font-size:13px;margin:10px 0 2px">${esc(label)} <span style="font-weight:400;color:var(--ss-mu);font-size:12px">g</span></div>`;
  if(snaps.every(x=>!x || (x.o === 0 && x.i === 0 && x.p === 0 && x.sold === 0 && x.cr === 0 && x.rest === null))) return ttl + '<div class="ss-note" style="margin:4px 0 8px">Rien saisi pour l’instant.</div>';
  const cols = []; let prev = null, lastRest = null;
  snaps.forEach((x, k)=>{
    if(!x){ cols.push(null); return; }
    const o = k === 0 || lastRest === null ? x.o : lastRest, i = x.i - (prev ? prev.i : 0), sold = x.sold - (prev ? prev.sold : 0), cr = x.cr - (prev ? prev.cr : 0), p = x.p;
    const used = x.rest === null ? null : ck_r(o + i - x.rest - p);
    cols.push({ o, i, p, rest:x.rest, used, sold:ck_r(sold), cr:ck_r(cr), g:gy && used !== null && sold > 0 && used > 0 ? used / sold : null, rend:!gy && used !== null && used > 0 && cr > 0 ? cr / used * 100 : null });
    prev = x; if(x.rest !== null) lastRest = x.rest;
  });
  (SS.relEc = SS.relEc || {})[kind] = { cols, u:'g' };
  const okc = cols.filter(Boolean); if(!okc.length) return '';
  const last = cols[cols.length - 1], i0 = okc.reduce((a, c)=>a + c.i, 0), p0 = okc.reduce((a, c)=>a + c.p, 0), s0 = okc.reduce((a, c)=>a + c.sold, 0), c0 = okc.reduce((a, c)=>a + c.cr, 0), rest = last ? last.rest : null;
  const used = rest === null || okc.some(c=>c.rest === null) ? null : ck_r(okc[0].o + i0 - rest - p0);
  const tot = { t:1, o:okc[0].o, i:i0, p:p0, rest, used, sold:ck_r(s0), cr:ck_r(c0), g:gy && used !== null && s0 > 0 && used > 0 ? used / s0 : null, rend:!gy && used !== null && used > 0 && c0 > 0 ? c0 / used * 100 : null };
  const rows = gy ? [['Veille', c=>fm(c.o)], ['Faite', c=>fm(c.i)], ['Perte', c=>neg(c.p)], ['Restante', c=>op(c.rest)], ['Utilisée (calc.)', c=>op(c.used)], ['Gyoza vendus', c=>fm(c.sold)], ['g par gyoza', c=>c.g === null ? '—' : ss_fmt(c.g)]]
    : [['Veille', c=>fm(c.o)], ['Reçu', c=>fm(c.i)], ['Perte', c=>neg(c.p)], ['Disponible', c=>fm(c.o + c.i - c.p)], ['Restant', c=>op(c.rest)], ['Différence', c=>c.rest === null || c.cr > 0 ? '—' : ss_crDiff(c)], ['Utilisé (calc.)', c=>op(c.used)], ['Crispy obtenu', c=>fm(c.cr)], ['Rendement', c=>c.rend === null ? '—' : ss_fmt(c.rend) + ' %']];
  return ss_relBuild(P, cols.concat([tot]), rows, false, ttl);
}
/* ---------- réparation : séparer matin et soir quand les pesées du soir ont écrasé celles du matin ---------- */
function ss_relFixList(P){
  const D = SS.date, doc = ss_doc(D), fo = (doc.fin || {})[P] || {}, h = fo.h || {}, fa = fo.fa || {}, first = {};
  if(Object.keys((doc.finA || {})[P] || {}).length) return null;
  Object.keys(h).sort().forEach(t=>{ const e = h[t]; if(e && e.k && !(e.k in first) && e.o !== '' && e.o !== null && e.o !== undefined) first[e.k] = e; });
  const ks = Object.keys(first); if(!ks.length) return null;
  return { fo, first, ks, at:ks.map(k=>fa[k]).filter(Boolean).sort().pop() || first[ks[0]].a || '' };
}
function ss_relFixDo(P){
  const L = ss_relFixList(P); if(!L) return; const D = SS.date, f = {};
  L.ks.forEach(k=>{ f[k] = Number(L.first[k].o); });
  const id = 'a' + Date.now().toString(36);
  ck_write('ss_' + D, { ssdate:D, finA:{ [P]:{ [id]:{ f, by:'rec', byN:'Matin', at:L.at } } } }); SS.dirty = true; ss_render();
}
function ss_admRelFix(){
  let rows = '';
  ['Wok', 'Sushi'].forEach(P=>{
    const L = ss_relFixList(P); if(!L) return;
    const lab = {}; [].concat(SS_FIN[P] || [], P === 'Wok' ? SS_FIN_GA.concat(SS_FIN_VH) : [], P === 'Sushi' ? SS_FIN_AV : []).forEach(sec=>sec.r.forEach(r=>{ lab[r[0]] = r[1]; }));
    rows += `<div style="border-top:1px solid var(--ss-ln2);padding:10px 0"><b style="font-size:14px">${P === 'Wok' ? 'Chaud' : 'Sushi'}</b>` + L.ks.map(k=>`<div class="ss-kv" style="padding:4px 0"><span>${esc(lab[k] || k)}</span><span style="font-weight:400">matin ${esc(ss_fmt(L.first[k].o))} → soir ${esc(ss_fmt(((L.fo.f || {})[k])))}</span></div>`).join('') + `<button class="ss-cta" style="margin-top:8px" onclick="ss_relFixDo(${ck_a(P)})">Séparer matin et soir</button></div>`;
  });
  if(!rows) return '';
  return `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FFCB66"></span><b>Relèves du ${esc(ck_frDate(SS.date))} à séparer</b></div><div class="ss-note" style="margin:0 0 4px">Des chiffres ont été remplacés dans la Fin du jour. L’ancienne valeur est reprise comme relève du matin, la valeur actuelle reste celle du soir. Les cases non remplacées restent au soir.</div>${rows}</div>`;
}
function ss_admRes(){
  const sel = `<div class="ss-two" style="margin-bottom:10px;grid-template-columns:1fr 1fr 1fr 1fr"><button class="${SS.ra === 's' || SS.ra === 'g' || SS.ra === 'n' ? '' : 'on'}" onclick="SS.ra='c';SS.rf='';SS.err='';ss_render()">Crevette L2</button><button class="${SS.ra === 's' ? 'on' : ''}" onclick="SS.ra='s';SS.rf='';SS.err='';ss_render()">Saumon</button><button class="${SS.ra === 'g' ? 'on' : ''}" onclick="SS.ra='g';SS.rf='';SS.err='';ss_render()">Gamba</button><button class="${SS.ra === 'n' ? 'on' : ''}" onclick="SS.ra='n';SS.rf='';SS.err='';ss_render()">Nems</button></div>`;
  return sel + (SS.ra === 'n' ? ss_admResN() : SS.ra === 's' ? ss_admResS('s') : SS.ra === 'g' ? ss_admResS('g') : ss_admResC());
}
function ss_admResS(a){
  a = a || 's'; const G = a === 'g', res = ss_resNow(); let h = `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#8FC8FF"></span><b>Réserve · ${G ? 'gamba (chez moi)' : 'saumon (filets, chez moi)'}</b></div>${ss_kv('Solde de la réserve', `<span style="font-size:22px">${ss_fg(ss_resSolde(res, a))}</span>`, 1)}<div class="ss-note">${G ? 'Saisis ton stock de départ avec « + Entrée ».' : 'Les filets de la 1ère découpe entrent tout seuls.'}</div></div>`;
  h += `<div class="ss-two"><button class="${SS.rf === 'in' ? 'on' : ''}" onclick="SS.rf='in';SS.err='';ss_render()">+ Entrée</button><button class="${SS.rf === 'out' ? 'on' : ''}" onclick="SS.rf='out';SS.err='';ss_render()">+ Livraison au restaurant</button></div>`;
  if(SS.rf) h += `<div class="ss-card"><span class="ss-lab">${SS.rf === 'in' ? 'Entrée en réserve (ajustement)' : 'Livraison au restaurant · ' + esc(ck_frDate(SS.date))}</span>${SS.rf === 'in' ? `<input type="date" class="ss-inp" id="ss-rd" value="${esc(SS.date)}" style="margin:6px 0 10px">` : ''}<div class="ss-fld"><input type="text" inputmode="decimal" autocomplete="off" id="ss-rq" placeholder="0" onfocus="this.select()"><span class="u">g</span></div><button class="ss-cta" onclick="ss_resAdd(${ck_a(SS.rf)})">Enregistrer</button><div class="ss-note" style="margin-top:8px">${SS.rf === 'in' ? (G ? 'Pour un achat payé par toi, ou le stock de départ.' : 'Pour corriger ou ajouter un stock de filets.') : (G ? 'Le cuisinier Chaud la valide en Réception.' : 'Le cuisinier Sushi la valide en Réception.')}</div></div>`;
  const rows = ss_resEvs(res, a).map(e=>({ d:e.d, at:e.at, tx:(e.auto ? '1ère découpe (filets)' : e.t === 'in' ? 'Entrée' : 'Livraison au restaurant') + ' · ' + ss_fg(e.t === 'out' ? ss_outQ(e) : e.q) + (e.t === 'out' ? (e.ok ? ' · validée' : ' · à valider') : ''), act:e.auto ? '' : `ss_resDel(${ck_a(e.id)})` }));
  rows.sort((a, b)=>String(b.d || '').localeCompare(String(a.d || '')) || String(b.at || '').localeCompare(String(a.at || '')));
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#7FE3A6"></span><b>Mouvements de la réserve</b></div>` + (rows.length ? rows.slice(0, 40).map((r, i)=>`<div class="ss-kv ${i ? '' : 'f'}" style="align-items:center"><span>${esc(r.d ? ck_frDate(r.d) : '')} · ${esc(r.tx)}</span>${r.act ? `<button class="ss-bt" style="height:30px;font-size:12px;flex:none" onclick="${r.act}">✕</button>` : ''}</div>`).join('') : '<div class="ss-note">Aucun mouvement.</div>') + '</div>';
  return h;
}
function ss_admResN(){
  const res = ss_resNow(); let h = `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#8FC8FF"></span><b>Réserve · nems pré-cuits (chez moi)</b></div>${ss_kv('Solde de la réserve', `<span style="font-size:22px">${ss_fg(ss_resSolde(res, 'n'), 'pcs')}</span>`, 1)}<div class="ss-note">Mis en réserve = pcs que tu prends à la cuisine. Retour = pcs que tu rends à la cuisine.</div></div>`;
  h += `<div class="ss-two"><button class="${SS.rf === 'in' ? 'on' : ''}" onclick="SS.rf='in';SS.err='';ss_render()">+ Mis en réserve</button><button class="${SS.rf === 'out' ? 'on' : ''}" onclick="SS.rf='out';SS.err='';ss_render()">+ Retour en cuisine</button></div>`;
  if(SS.rf) h += `<div class="ss-card"><span class="ss-lab">${SS.rf === 'in' ? 'Nems pris pour la réserve' : 'Nems rendus à la cuisine'} · ${esc(ck_frDate(SS.date))}</span><div class="ss-fld" style="margin-top:6px"><input type="text" inputmode="decimal" autocomplete="off" id="ss-rq" placeholder="0" onfocus="this.select()"><span class="u">pcs</span></div><button class="ss-cta" onclick="ss_resAdd(${ck_a(SS.rf)})">Enregistrer</button><div class="ss-note" style="margin-top:8px">${SS.rf === 'in' ? 'Retiré du théorique nems de la cuisine (pas d’écart).' : 'Ajouté au théorique nems de la cuisine.'}</div></div>`;
  const rows = ss_resEvs(res, 'n').sort((a, b)=>String(b.at || '').localeCompare(String(a.at || ''))).map(e=>`<div class="ss-kv" style="align-items:center"><span>${esc(e.d ? ck_frDate(e.d) : '')} ${esc(e.at ? ck_hm(e.at) : '')} · ${e.t === 'in' ? 'Mis en réserve' : 'Retour en cuisine'} · ${ss_fg(e.q, 'pcs')}</span><button class="ss-bt" style="height:30px;font-size:12px;flex:none" onclick="ss_resDel(${ck_a(e.id)})">✕</button></div>`);
  return h + `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#7FE3A6"></span><b>Mouvements de la réserve</b></div>` + (rows.length ? rows.slice(0, 40).join('') : '<div class="ss-note">Aucun mouvement.</div>') + '</div>';
}
function ss_admResC(){
  const res = ss_resNow(), dp = res.dp || {}, buys = ss_buyCrev(SS.buy); let h = `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#8FC8FF"></span><b>Réserve · crevette L2 (chez moi)</b></div>${ss_kv('Solde de la réserve', `<span style="font-size:22px">${ss_fg(ss_resSolde(res))}</span>`, 1)}</div>`;
  h += `<div class="ss-two"><button class="${SS.rf === 'in' ? 'on' : ''}" onclick="SS.rf='in';SS.err='';ss_render()">+ Entrée</button><button class="${SS.rf === 'out' ? 'on' : ''}" onclick="SS.rf='out';SS.err='';ss_render()">+ Livraison au restaurant</button></div>`;
  if(SS.rf) h += `<div class="ss-card"><span class="ss-lab">${SS.rf === 'in' ? 'Entrée en réserve' : 'Livraison au restaurant · ' + esc(ck_frDate(SS.date))}</span>${SS.rf === 'in' ? `<input type="date" class="ss-inp" id="ss-rd" value="${esc(SS.date)}" style="margin:6px 0 10px">` : ''}<div class="ss-fld"><input type="text" inputmode="decimal" autocomplete="off" id="ss-rq" placeholder="0" onfocus="this.select()" oninput="ss_pcsLive()"><span class="u">g</span></div><span class="ss-lab" style="margin-top:10px;display:block">Nombre de pcs <span class="ss-sub">· facultatif</span></span><div class="ss-fld"><input type="text" inputmode="decimal" autocomplete="off" id="ss-rpc" placeholder="0" onfocus="this.select()" oninput="ss_pcsLive()"><span class="u">pcs</span></div><div class="ss-res rs-i" style="margin-top:8px"><span>Poids moyen d’une pièce</span><span id="ss-rav">—</span></div><button class="ss-cta" onclick="ss_resAdd(${ck_a(SS.rf)})">Enregistrer</button><div class="ss-note" style="margin-top:8px">${SS.rf === 'in' ? 'Pour un achat payé par toi, ou le stock de départ. Choisis la date de l’entrée ci-dessus.' : 'Le cuisinier Sushi la valide en Réception.'}</div></div>`;
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FFCB66"></span><b>Achats de crevette lus dans Dépenses · ${esc(ck_frDate(SS.date))}</b></div>` + (buys.length ? buys.map(b=>{ const on = !!(dp[b.id] && dp[b.id].on); return `<div class="ss-kv" style="flex-direction:column;gap:8px"><span>${esc(b.n)} · <b>${ss_fg(b.q)}</b></span><span style="display:flex;align-items:center;gap:8px;font-size:13px">Pcs <span class="ss-fld" style="flex:1"><input type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${(dp[b.id] || {}).pcs > 0 ? esc(ss_fmt(dp[b.id].pcs)) : ''}" style="height:34px" onfocus="this.select()" onblur="ss_resPcs(${ck_a(b.id)},this)"><span class="u">pcs</span></span><b>${(dp[b.id] || {}).pcs > 0 ? esc(ss_fmt(b.q / dp[b.id].pcs)) + ' g/pc' : ''}</b></span><span style="display:grid;grid-template-columns:1fr 1fr;gap:8px;text-align:center"><button class="ss-bt ${on ? '' : 'sel'}" style="${on ? '' : 'background:var(--ss-tx);color:var(--ss-bg)'}" onclick="ss_resDp(${ck_a(b.id)},${b.q},false)">Restaurant</button><button class="ss-bt" style="${on ? 'background:var(--ss-tx);color:var(--ss-bg)' : ''}" onclick="ss_resDp(${ck_a(b.id)},${b.q},true)">Vers la réserve</button></span></div>`; }).join('') : `<div class="ss-note">Aucun achat contenant « ${esc(ss_crevName())} » ce jour. Le mot cherché se règle dans Réglages.</div>`) + '</div>';
  const rows = ss_resEvs(res).map(e=>({ d:e.d, at:e.at, tx:(e.t === 'in' ? 'Entrée' : 'Livraison au restaurant') + ' · ' + ss_fg(e.t === 'out' ? ss_outQ(e) : e.q) + ss_gpp(e.q, e.pcs) + (e.t === 'out' ? (e.ok ? ' · validée' : ' · à valider') : ''), act:`ss_resDel(${ck_a(e.id)})` }));
  Object.keys(dp).forEach(k=>{ if(dp[k] && dp[k].on) rows.push({ d:dp[k].d, at:'', tx:'Achat de l’acheteur mis en réserve · ' + ss_fg(dp[k].q) + ss_gpp(dp[k].q, dp[k].pcs), act:`ss_resDp(${ck_a(k)},${ss_n(dp[k].q)},false)` }); });
  rows.sort((a, b)=>String(b.d || '').localeCompare(String(a.d || '')) || String(b.at || '').localeCompare(String(a.at || '')));
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#7FE3A6"></span><b>Mouvements de la réserve</b></div>` + (rows.length ? rows.slice(0, 40).map((r, i)=>`<div class="ss-kv ${i ? '' : 'f'}" style="align-items:center"><span>${esc(r.d ? ck_frDate(r.d) : '')} · ${esc(r.tx)}</span><button class="ss-bt" style="height:30px;font-size:12px;flex:none" onclick="${r.act}">✕</button></div>`).join('') : '<div class="ss-note">Aucun mouvement. Commence par l’entrée de ton stock de départ.</div>') + '</div>';
  return h;
}
function ss_admCrev(C){
  if(!C || !C.any) return '';
  let h = `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FF9A8C"></span><b>Crevette L2 · stock brute du restaurant</b></div>` + ss_relGrid('crevB') + ss_kv('Achats de l’acheteur (Dépenses)', '+ ' + ss_fg(C.arr)) + (C.toRes > 0 ? ss_kv('Achats mis en réserve (non comptés)', ss_fg(C.toRes)) : '') + ss_kv('Livraisons de la réserve validées', '+ ' + ss_fg(C.delOk)) + (C.delPend > 0 ? ss_kv('Livraisons pas encore validées', ss_fg(C.delPend)) : '') + ss_kv('Solde de la réserve (chez moi)', ss_fg(C.solde)) + '</div>';
  ['Wok', 'Sushi'].forEach(P=>{ const x = C[P];
    h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:${P === 'Wok' ? '#7FE3A6' : '#FFCB66'}"></span><b>Crevette L2 · ${P}</b></div>` + ss_kv('Brute sortie · décortiquée obtenue', ss_fg(x.b) + ' · ' + ss_fg(x.d), 1) + ss_kv('Carapaces (calculé)', ss_fg(x.car) + (x.carPct !== null ? ' (' + ss_fmt(x.carPct) + ' %)' : ''))
      + (P === 'Wok' ? ss_kv('Décortiquée obtenue', ss_fg(x.d)) + ss_kv('Mise en tempura et panko', '− ' + ss_fg(x.m)) + ss_kv('Décortiquée non mise en tempura', ss_fg(x.thD)) : ss_kv('Décortiquée : veille ' + ss_fg(x.openD) + ' + obtenue', ss_fg(x.openD + x.d)) + ss_kv('Mise en tempura et panko', '− ' + ss_fg(x.m)) + ss_relGrid('crevD', 'Crevette décortiquée'))
      + ss_kv('Crispy obtenu', ss_fg(x.o)) + `<div class="ss-res rs-i"><span>Rendement cuit / cru</span><span>${x.rend === null ? '—' : ss_fmt(x.rend) + ' %'}</span></div>` + (x.lots.length ? x.lots.map(l=>`<div class="ss-kv"><span>${esc(l.no)}</span><span>${ss_fg(ss_n(l.f.o))}</span></div>`).join('') : '')
      + (C.cpQ > 0 ? ss_kv(P === 'Wok' ? 'Crispy pris chez le Sushi' : 'Crispy pris par le Wok', (P === 'Wok' ? '+ ' : '− ') + ss_fg(C.cpQ)) : '') + ss_kv('Vendu (fiches × ventes)', '− ' + ss_fg(x.sold)) + (P === 'Wok' ? ss_kv('Crispy produit + pris − vendu', ss_fg(x.thC)) : ss_relGrid('crevC', 'Crevette crispy')) + (P === 'Wok' ? ss_pill(x.ecC) : '') + '</div>'; });
  return h;
}

/* ---------- onglet « Écart » des cuisiniers : les mêmes tableaux par relève que l'admin, en lecture seule, pour l'ingrédient choisi ---------- */
const SS_EC = { Wok:{ poulet:[['wok', 'Poulet wok'], ['hac', 'Poulet à hacher'], ['fn', 'Farce de nem'], ['nem', 'Nems'], ['gyo', 'Farce de gyoza', 2]], gam:[['gamB', 'Gamba brute'], ['gamD', 'Gamba décortiquée'], ['gamN', 'Nems gamba']], vh:[['vh', 'Viande hachée'], ['gyb', 'Farce de gyoza bœuf', 2]] },
  Sushi:{ poulet:[['cru', 'Poulet cru', 2], ['crispy', 'Poulet crispy']], crev:[['crevB', 'Crevette brute'], ['crevD', 'Crevette décortiquée'], ['crevC', 'Crevette crispy']], sal:[['salF', 'Saumon filets'], ['salN', 'Saumon nettoyé']] } };
function ss_ecHtml(P){ return ss_isAdm() ? ss_ecHtmlAdm(P) : ss_ecHtmlCook(P); }
function ss_ecHtmlAdm(P){
  const L = (SS_EC[P] || {})[SS.ing];
  if(!L) return '<div class="ss-empty">Pas d’écart suivi ici pour cet ingrédient.</div>';
  let R; try{ R = ss_today(); ss_relPrep(R); }catch(e){ return '<div class="ss-empty">Calcul impossible pour l’instant (données en chargement).</div>'; }
  const body = L.map(x=>{ try{ return x[2] === 2 ? ss_relGrid2(x[0], x[1]) : ss_relGrid(x[0], x[1]); }catch(e){ return ''; } }).join('');
  return `<div class="ss-card">${body}<div class="ss-note" style="margin:10px 0 0">Une colonne par service (☀️ matin, 🌙 soir) et le total de la journée. Écart = compté − ce qui devait rester d’après les ventes.</div></div>`;
}
/* cuisinier : seulement SON service, seulement l'écart ; s'il est négatif, sa valeur en DA au prix du dernier achat (Dépenses) */
const SS_ECP = { wok:'esc', hac:'esc', fn:'esc', nem:'nem', crispy:'esc', gamB:'gam', gamD:'gam', vh:'vh', crevB:'crev', crevD:'crev', crevC:'crev', salF:'sal', salN:'sal' };
function ss_prLoad(){
  if(SS.prL) return; SS.prL = 1;
  db.collection('depenses_mouvements').orderBy('date', 'desc').limit(1500).get().then(sn=>{
    const L = []; sn.forEach(x=>{ const m = x.data() || {}; if(m.type !== 'Achat') return; const q = ss_n(m.quantite) * (stk_unitF(m.unite) || 0); if(!(q > 0) || !(ss_n(m.montant) > 0)) return; L.push({ n:ss_nrm(m.articleNom), d:String(m.date || '') + ' ' + String(m.heure || ''), ppg:ss_n(m.montant) / q }); });
    L.sort((a, b)=>b.d.localeCompare(a.d)); SS.prices = L; ss_refresh();
  }).catch(e=>{ console.warn('ss prix', e); SS.prL = 0; });
}
function ss_ppg(kind){   // prix d'un gramme au dernier achat ; nem : g de poulet haché par nem (lots du jour) × prix du poulet
  if(kind === 'nem'){ const ls = ss_evs(ss_doc(SS.date)).filter(e=>e.t === 'fn' && ss_n((e.f || {}).u) > 0 && ss_n((e.f || {}).n) > 0); const u = ls.reduce((a, e)=>a + ss_n(e.f.u), 0), n = ls.reduce((a, e)=>a + ss_n(e.f.n), 0), p = ss_ppg('esc'); return n > 0 && p ? u / n * p : null; }
  const kw = kind === 'esc' ? ss_nrm(ss_escName() || 'escalope') : kind === 'gam' ? ss_nrm(ss_gamName()) : kind === 'vh' ? ss_vhName() : kind === 'crev' ? ss_nrm(ss_crevName()) : ss_nrm(ss_salName());
  const x = kw ? (SS.prices || []).find(p=>p.n.indexOf(kw) >= 0) : null; return x ? x.ppg : null;
}
function ss_crDiff(c){   // poulet cru sans crispy : compté − disponible, en g et en %
  const dis = c.o + c.i - c.p, d = ck_r(c.rest - dis); if(Math.abs(d) < 0.5) return '0';
  return (d > 0 ? '+ ' : '− ') + ss_fg(Math.abs(d)) + (dis > 0 ? ' (' + (d > 0 ? '+ ' : '− ') + ss_fmt(Math.abs(d) / dis * 100) + ' %)' : '');
}
const ss_daFmt = (v)=>(v > 0 ? '+ ' : v < 0 ? '− ' : '') + Math.abs(Math.round(v)).toLocaleString('fr-FR').replace(/ | /g, ' ') + ' DA';
function ss_ecVal(q, u, pr, pct){   // « −75 g · −75 DA » : écart et sa valeur au prix du dernier achat (positif comme négatif)
  if(q === null || q === undefined) return '<span style="color:var(--ss-mu)">pas encore compté</span>';
  const z = Math.abs(q) < 0.5, fm = ss_rd(Math.abs(q)).toLocaleString('fr-FR', { maximumFractionDigits:1 }).replace(/ | /g, ' ');
  if(z) return '<span style="color:var(--ss-gT);font-weight:700">✅ 0</span>';
  return `<span style="font-weight:700;color:${q < 0 ? 'var(--ss-rT)' : 'var(--ss-tx)'}">${q > 0 ? '+ ' : '− '}${esc(fm)}${pct ? ' (' + esc(pct) + ')' : ''}${pr ? ' · ' + esc(ss_daFmt(q * pr)) : ''}</span>`;
}
function ss_ecHtmlCook(P){
  const L = ((SS_EC[P] || {})[SS.ing] || []).filter(x=>x[2] !== 2 || x[0] === 'cru');
  if(!L.length) return '<div class="ss-empty">Pas d’écart suivi ici pour cet ingrédient.</div>';
  ss_prLoad(); let R; try{ R = ss_today(); ss_relPrep(R); }catch(e){ return '<div class="ss-empty">Calcul impossible pour l’instant (données en chargement).</div>'; }
  const S = ss_svcCur() || 's', X = ss_finSheets(P), mi = X.mA ? X.arch.findIndex(a=>a.id === X.mA.id) : -1; SS.relEc = {};
  const rows = L.map(x=>{
    try{ x[2] === 2 ? ss_relGrid2(x[0], x[1]) : ss_relGrid(x[0], x[1]); }catch(e){}
    const E = SS.relEc[x[0]], c = E ? (S === 'm' && mi >= 0 ? E.cols[mi] : E.cols[E.cols.length - 1]) : null, u = E ? E.u : 'g';
    let v;
    if(x[0] === 'cru'){   // poulet cru : sans crispy = compté − disponible ; avec crispy = son rendement
      if(!c || c.rest === null || c.rest === undefined) v = ss_ecVal(null);
      else if(c.cr > 0) v = `<span style="font-weight:700">rendement ${c.rend === null ? '—' : esc(ss_fmt(c.rend)) + ' %'}</span>`;
      else { const dis = c.o + c.i - c.p, d = ck_r(c.rest - dis); v = ss_ecVal(d, 'g', ss_ppg('esc'), dis > 0 && Math.abs(d) >= 0.5 ? (d > 0 ? '+ ' : '− ') + ss_fmt(Math.abs(d) / dis * 100) + ' %' : ''); }
    } else v = ss_ecVal(c ? c.ec : null, u, ss_ppg(SS_ECP[x[0]]));
    return `<div class="ss-kv" style="padding:10px 0;border-top:1px solid var(--ss-ln2)"><span>${esc(x[1])} <span style="color:var(--ss-mu);font-size:12px">${esc(u)}</span></span><span>${v}</span></div>`;
  }).join('');
  return `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:${S === 'm' ? '#FFCB66' : '#8FC8FF'}"></span><b>Ton écart · ${ss_svcI(S)} service du ${ss_svcN(S)}</b></div>${rows}<div class="ss-note" style="margin:10px 0 0">Écart = ce que tu as compté − ce qui devait rester d’après les ventes. Valeur en DA au prix du dernier achat dans Dépenses.</div></div>`;
}

/* ---------- sushi ---------- */
function ss_sushiHtml(){
  if(SS.ing === 'gam' || SS.ing === 'vh' || (SS.ing === 'inv' && !ss_ivList('Sushi').length)) SS.ing = 'poulet';
  if(SS.ing === 'avo') return ss_top('Sushi', ck_frDate(SS.date), ss_isAdm() ? "SS.who=null;SS.view='';ss_render()" : '') + ss_ban() + ss_seg([['rec', 'Réception'], ['cuis', 'Service'], ['fin', 'Fin'], ['ec', 'Écart']], SS.st, 'ss_setSt') + ss_ingBar('Sushi', SS.st === 'cuis' ? 'svc' : SS.st === 'ec' ? 'fin' : SS.st) + (SS.st === 'ec' ? ss_ecHtml('Sushi') : SS.st === 'rec' ? ss_avRec() : SS.st === 'fin' ? ss_avFin() : ss_avSvc());
  let h = ss_top('Sushi', ck_frDate(SS.date), ss_isAdm() ? "SS.who=null;SS.view='';ss_render()" : '') + ss_ban() + ss_seg([['rec', 'Réception'], ['cuis', 'Service'], ['fin', 'Fin'], ['ec', 'Écart']], SS.st, 'ss_setSt') + ss_ingBar('Sushi', SS.st === 'cuis' ? 'svc' : SS.st === 'ec' ? 'fin' : SS.st);
  if(SS.ing === 'inv') return h + ss_ivHtml('Sushi');
  if(SS.st === 'ec') return h + ss_ecHtml('Sushi');
  if(SS.ing === 'sal') return h + (SS.st === 'rec' ? ss_saRec() : SS.st === 'fin' ? ss_finHtml('Sushi', SS_FIN_SAL) : ss_saSvc('Sushi'));
  if(SS.ing === 'crev') return h + (SS.st === 'rec' ? ss_crRec('Sushi') : SS.st === 'fin' ? ss_crFin() : ss_crSvc('Sushi'));
  if(SS.st === 'rec') return h + ss_recHtml('Sushi');
  if(SS.st === 'fin') return h + ss_finHtml('Sushi');
  const doc = ss_doc(SS.date), evs = ss_evs(doc).filter(e=>e.t === 'cr'), dId = ss_curDraft('cr'), dr = (doc.ev || {})[dId];
  const card = (e)=>`<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><span class="ss-ttl" style="font-size:16px">${e.no ? 'Lot ' + esc(e.no) : 'Nouvelle cuisson'}</span>${e.no && !ss_locked(((e.fa || {}).c) || '') ? `<button class="ss-bt" style="height:30px;font-size:12px" onclick="ss_cancel(${ck_a(e.id)})">Annuler</button>` : ''}</div>${ss_row('Crispy obtenu (poids cuit)', `ev|${e.id}|c`, ss_fval(e, 'c'), 'g', ss_ffa(e, 'c'))}${e.no ? `<div class="ss-res rs-i"><span>${esc(e.no)}</span><span>${ss_fg(ss_fval(e, 'c'))}</span></div>` : '<div class="ss-note" style="margin:8px 0 0">Pèse seulement le crispy obtenu. Le lot est créé tout seul.</div>'}</div>`;
  h += card(dr ? Object.assign({ id:dId }, dr) : { id:dId, f:{}, fa:{} }); h += ss_svcSplit('Sushi', evs.slice().reverse().filter(e=>e.id !== dId), card, e=>ss_n((e.f || {}).c));
  return h;
}

/* ---------- admin ---------- */
function ss_adminHtml(){
  const R = ss_today(), tabs = [['jour', 'Écarts'], ['jrn', 'Journal'], ['poids', 'Poids'], ['fic', 'Fiches'], ['res', 'Réserve'], ['reg', 'Réglages']];
  SS.bk = "try{showModule('home')}catch(e){}";
  let h = `<div class="ss-hd"><button class="ss-bt ss-bk" onclick="${SS.bk}">‹</button><div class="ss-av ad">AD</div><div class="ss-grow"><div class="ss-ttl">SOP Stock cuisine</div><div class="ss-sub">Admin</div></div><button class="ss-bt ss-otbtn" onclick="ss_otOpen()">📖 Outils</button></div>`;
  h += `<div class="ss-card" style="padding:10px"><div style="display:flex;gap:8px;align-items:center"><button class="ss-bt" onclick="ss_dd(-1)">‹</button><input type="date" class="ss-inp" value="${esc(SS.date)}" onchange="ss_setD(this.value)"><button class="ss-bt" onclick="ss_dd(1)">›</button></div><div style="display:flex;gap:3px;margin-top:8px;flex-wrap:nowrap">${[['stock', '📊 Stock'], ['aide', '🔪 Aide'], ['wok', '🥘 Chaud'], ['sushi', '🍣 Sushi'], ['mag', '📦 Magasin']].map(x=>`<button class="ss-bt" style="flex:1;min-width:0;padding:9px 0;font-size:10.5px;white-space:nowrap;overflow:hidden" onclick="SS.who='admin';SS.view='${x[0]}';ss_render()">${x[1]}</button>`).join('')}</div></div>` + ss_ban() + ss_seg(tabs, SS.at, 'ss_setAt');
  return h + (SS.at === 'jour' ? ss_admAlert() + ss_admDup() + ss_admJour(R) : SS.at === 'jrn' ? ss_admJrn() : SS.at === 'poids' ? ss_admPoids() : SS.at === 'fic' ? ss_admFiches() : SS.at === 'res' ? ss_admRes() : SS.at === 'mag' ? ss_admMag() : ss_admReg());
}
const ss_setAt = (v)=>{ SS.at = v; SS.rf = ''; if(v === 'reg') SS.users = null; if(v === 'poids') ss_loadHist(); ss_render(); };
function ss_setD(v){ if(ck_okDate(v)){ SS.adate = v; ss_render(); } }
function ss_dd(n){ SS.adate = ck_addDays(SS.date, n); ss_render(); }
const ss_pill = (e, u)=>e === null || e === undefined ? '<div class="ss-res rs-i"><span>Écart</span><span>non déclaré</span></div>' : `<div class="ss-res ${Math.abs(e) < 0.5 ? 'rs-o' : e < 0 ? 'rs-w' : 'rs-i'}"><span>Écart</span><span>${Math.abs(e) < 0.5 ? '0 ' + (u || 'g') : (e > 0 ? '+ ' : '− ') + ss_fg(Math.abs(e), u)}</span></div>`;
const ss_kv = (a, b, f)=>`<div class="ss-kv ${f ? 'f' : ''}"><span>${a}</span><span>${b}</span></div>`;
function ss_admJour(R){
  const c = R.cut, w = R.wok, hc = R.hac, nm = R.nem, gy = R.gyo, su = R.sushi; let h = ''; ss_relPrep(R);
  if(R.autoRec && R.autoRec.n > 0) h += `<div class="ss-ban wa">${R.autoRec.n} réception(s) d’aide comptée(s) automatiquement (${ss_fg(R.autoRec.g)}, heure de l’aide), pas encore confirmée(s) par le cuisinier.</div>`;
  if(R.noSales) h += '<div class="ss-ban wa">Aucune vente Resto Pro pour ce jour : les ventes comptent pour 0.</div>';
  const CT = ss_admCtl(R); h += CT.top;
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FFCB66"></span><b>Découpe</b></div>` + ss_kv('Acheté (Dépenses, compté dès l’achat)', ss_fg(c.buy), 1) + (c.refus > 0 ? ss_kv('Achats refusés (non comptés)', ss_fg(c.refus)) : '') + (c.attente > 0 ? ss_kv('dont non confirmé par le cuisinier', ss_fg(c.attente)) : '') + ss_kv('Reste de la veille', c.open === null ? '…' : ss_fg(c.open)) + ss_kv('Wok · À hacher · Sushi', ss_fg(c.w) + ' · ' + ss_fg(c.h) + ' · ' + ss_fg(c.s)) + ss_kv('Perte de découpe', ss_fg(c.loss) + (c.lossPct !== null ? ' (' + ss_fmt(c.lossPct) + ' % de l’acheté)' : '')) + ss_kv('Reste à découper', c.avail === null ? '…' : ss_fg(Math.max(0, c.avail))) + '</div>';
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#7FE3A6"></span><b>Wok chicken</b></div>` + ss_relGrid('wok') + (w.transfer > 0 ? ss_kv('Perte de transfert', ss_fg(w.transfer)) : '') + '</div>';
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#7FE3A6"></span><b>Poulet à hacher</b></div>` + ss_relGrid('hac') + ss_kv('Haché : nem ' + ss_fg(hc.usedN) + ' · gyoza ' + ss_fg(hc.usedG), '− ' + ss_fg(hc.usedN + hc.usedG)) + '</div>';
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#8FC8FF"></span><b>Nems · lots (le plus ancien d’abord)</b></div>` + (nm.lots.length ? nm.lots.map(l=>`<div class="ss-kv f" style="flex-direction:column;gap:2px;border-top:1px solid var(--ss-ln2)"><span><b>${esc(l.id)}</b>${l.f > 0 && l.q > 0 ? ' · ' + ss_fmt(l.f / l.q) + ' g par nem' : ''}</span><span style="text-align:left;font-weight:400;color:var(--ss-mu3)">${ss_fg(l.q, 'pcs')} · vendus ${ss_fg(l.sold, 'pcs')} · pertes ${ss_fg(l.loss, 'pcs')} · restant ${ss_fg(l.left, 'pcs')}</span></div>`).join('') : '<div class="ss-note">Aucun lot de nems.</div>')
    + ss_relGrid('fn', 'Farce de nem') + (R.fn.prop ? `<div class="ss-note" style="margin:0 0 6px">${R.fn.prop} lot(s) de farce non pesé(s).</div>` : '') + ss_relGrid('nem', 'Nems') + (nm.mis > 0 || nm.ret > 0 ? `<div class="ss-note" style="margin:0 0 6px">Réserve du jour : mis ${ss_fg(nm.mis, 'pcs')} · retour en cuisine ${ss_fg(nm.ret, 'pcs')}</div>` : '') + (nm.short > 0 ? `<div class="ss-ban wa" style="margin-top:8px">${ss_fg(nm.short, 'pcs')} vendues sans lot correspondant : vérifie les plats réglés dans « Réglages ».</div>` : '') + '</div>';
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#8FC8FF"></span><b>Gyoza</b></div>` + ss_relGrid2('gyo', 'Farce de gyoza') + '</div>';
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FFCB66"></span><b>Sushi · poulet cru et crispy</b></div>` + ss_relGrid2('cru', 'Poulet cru')
    + ss_relGrid('crispy', 'Poulet crispy') + '</div>';
  return h + ss_admCrev(R.crev) + ss_admSal(R.sal) + ss_admGam(R.gam) + ss_admVh(R) + ss_admAvo() + CT.card;
}

/* ---------- fiches techniques (nouvelle structure) ----------
   ss_cfg.fiches[<nom normalisé>] = { n, none, v:[{ from, l:[{s,q}], inc:[{k,q}], ch:[<clé de plat>] }] }
   s : wok (poulet wok cru, g) · crispy (poulet crispy cuit, g) · nem (pièces) · gyo (pièces) ; inc : plats inclus ; ch : plats au choix (le choix est lu sur le ticket) */
const SS_SLOTS = [{ s:'wok', lab:'Poulet wok (cru)', u:'g' }, { s:'crispy', lab:'Poulet crispy (poids cuit)', u:'g' }, { s:'nem', lab:'Pièces de nem chicken', u:'pcs' }, { s:'gyo', lab:'Pièces de gyoza chicken', u:'pcs' }, { s:'cvw', lab:'Crevette L2 crispy · Wok (g)', u:'g' }, { s:'cvs', lab:'Crevette L2 crispy · Sushi (g)', u:'g' }, { s:'svw', lab:'Saumon nettoyé · Wok (g)', u:'g' }, { s:'svs', lab:'Saumon nettoyé · Sushi (g)', u:'g' }, { s:'gaw', lab:'Gamba décortiquée · Chaud (g)', u:'g' }, { s:'gan', lab:'Nem gamba (pièces)', u:'pcs' }, { s:'gyb', lab:'Pièces de gyoza bœuf', u:'pcs' }];
const ss_fiches = ()=>ss_cfgNow().fiches || {};
function ss_fv(k, D){
  const f = ss_fiches()[k]; if(!f || f.none || !Array.isArray(f.v) || !f.v.length) return null; let best = null;
  f.v.forEach(v=>{ if(v && String(v.from) <= D && (!best || String(v.from) >= String(best.from))) best = v; });
  return best || f.v.slice().sort((a, b)=>String(a.from).localeCompare(String(b.from)))[0];
}
function ss_tot(k, D, depth){
  const t = { wok:0, crispy:0, nem:0, gyo:0, cvw:0, cvs:0, svw:0, svs:0, gaw:0, gan:0, gyb:0 }, v = ss_fv(k, D); if(!v || depth > 3) return t;
  (v.l || []).forEach(l=>{ if(t[l.s] !== undefined) t[l.s] += ss_n(l.q); });
  (v.inc || []).forEach(i=>{ const s = ss_tot(i.k, D, depth + 1), m = ss_n(i.q) || 1; Object.keys(t).forEach(x=>{ t[x] += s[x] * m; }); });
  return t;
}
function ss_plats(){
  const P = {}, F = ss_fiches(); 
  Object.keys(F).forEach(k=>{ P[k] = F[k].n || P[k] || k; });
  ((SS.rp && SS.rp.tickets) || []).forEach(tk=>(Array.isArray(tk.l) ? tk.l : []).forEach(l=>{ if(l.p && String(l.p) !== String(l.i)) return; const k = fi_key(l.n); if(k && !fi_isDrink(k)) P[k] = String(l.n).replace(/\s+/g, ' ').trim(); }));
  return P;
}
function ss_soldKeys(){ const o = {}; ((SS.rp && SS.rp.tickets) || []).forEach(tk=>(Array.isArray(tk.l) ? tk.l : []).forEach(l=>{ if(l.p && String(l.p) !== String(l.i)) return; const k = fi_key(l.n); if(k && !fi_isDrink(k)) o[k] = (o[k] || 0) + ss_n(l.q); })); return o; }
const ss_fstate = (k)=>{ const f = ss_fiches()[k]; return f && f.none ? 'none' : f && Array.isArray(f.v) && f.v.length ? 'ok' : 'todo'; };
const ss_fsum = (k)=>{ const v = ss_fv(k, SS.date); if(!v) return ''; const p = []; (v.l || []).forEach(l=>{ const s = SS_SLOTS.find(x=>x.s === l.s); if(s) p.push(s.lab.replace(/ \(.*\)/, '').replace('Pièces de ', '') + ' ' + ss_fmt(l.q) + (s.u === 'g' ? ' g' : '')); }); (v.inc || []).forEach(i=>p.push('+ ' + (ss_plats()[i.k] || i.k))); if((v.ch || []).length) p.push('au choix : ' + v.ch.length); return p.join(' · '); };
function ss_fput(k, mut){ const cur = JSON.parse(JSON.stringify(ss_fiches()[k] || { n:ss_plats()[k] || k, v:[] })); if(!Array.isArray(cur.v)) cur.v = []; mut(cur); cur.n = cur.n || ss_plats()[k] || k; cur.none = !!cur.none; ck_write('ss_cfg', { fiches:{ [k]:cur } }); SS.dirty = true; ss_render(); }
function ss_cur(cur){ if(!cur.v.length) cur.v.push({ from:SS.date, l:[], inc:[], ch:[] }); const v = cur.v.slice().sort((a, b)=>String(a.from).localeCompare(String(b.from))).pop(); v.l = v.l || []; v.inc = v.inc || []; v.ch = v.ch || []; return v; }
const ss_fOpen = (k)=>{ SS.fk = k; ss_render(); window.scrollTo(0, 0); };
const ss_fFil = (v)=>{ SS.fl = v; ss_render(); };
const ss_fAddLine = ()=>ss_fput(SS.fk, c=>{ ss_cur(c).l.push({ s:'', q:0 }); });
const ss_fSlot = (i, s)=>ss_fput(SS.fk, c=>{ ss_cur(c).l[i].s = s; });
const ss_fDel = (i)=>ss_fput(SS.fk, c=>{ ss_cur(c).l.splice(i, 1); });
function ss_fQty(el, i){ const n = ck_num(el.value); ss_fput(SS.fk, c=>{ ss_cur(c).l[i].q = n === null || n < 0 ? 0 : n; }); }
const ss_fAddInc = (k)=>{ if(k) ss_fput(SS.fk, c=>{ ss_cur(c).inc.push({ k, q:1 }); }); };
const ss_fDelInc = (i)=>ss_fput(SS.fk, c=>{ ss_cur(c).inc.splice(i, 1); });
function ss_fIncQ(el, i){ const n = ck_num(el.value); ss_fput(SS.fk, c=>{ ss_cur(c).inc[i].q = n === null || n <= 0 ? 1 : n; }); }
const ss_fAddOpt = (k)=>{ if(k) ss_fput(SS.fk, c=>{ const v = ss_cur(c); if(!v.ch.includes(k)) v.ch.push(k); }); };
const ss_fDelOpt = (i)=>ss_fput(SS.fk, c=>{ ss_cur(c).ch.splice(i, 1); });
const ss_fDate = (d)=>{ if(ck_okDate(d)) ss_fput(SS.fk, c=>{ ss_cur(c).from = d; }); };
const ss_fNew = ()=>ss_fput(SS.fk, c=>{ const v = JSON.parse(JSON.stringify(ss_cur(c))); v.from = ck_ymd(new Date()); c.v = c.v.filter(x=>String(x.from) !== v.from); c.v.push(v); });
const ss_fNone = (on)=>ss_fput(SS.fk, c=>{ c.none = !!on; });
function ss_fCopy(k2){ if(!k2) return; const src = ss_fv(k2, SS.date); if(!src) return; ss_fput(SS.fk, c=>{ const v = ss_cur(c); v.l = JSON.parse(JSON.stringify(src.l || [])); v.inc = JSON.parse(JSON.stringify(src.inc || [])); v.ch = JSON.parse(JSON.stringify(src.ch || [])); c.none = false; }); }
function ss_fNewName(){ const n = String(SS.q || '').replace(/\s+/g, ' ').trim(); if(!n) return; const k = fi_key(n); ss_fput(k, c=>{ c.n = n; }); SS.fk = k; SS.q = ''; ss_render(); }
const ss_selOpts = (list, ph)=>`<option value="">${esc(ph)}</option>` + list.map(x=>`<option value="${esc(x[0])}">${esc(x[1])}</option>`).join('');
function ss_admFiches(){
  const P = ss_plats(), sold = ss_soldKeys();
  if(SS.fk) return ss_fEdit(SS.fk, P);
  const q = String(SS.q || '').trim().toLowerCase(), fl = SS.fl || 'all';
  const todo = Object.keys(sold).filter(k=>ss_fstate(k) === 'todo'), cnt = { ok:0, todo:0, none:0 }; Object.keys(P).forEach(k=>{ cnt[ss_fstate(k)]++; });
  let ks = Object.keys(P).filter(k=>(fl === 'all' || ss_fstate(k) === fl || (fl === 'todo' && false)) && (!q || P[k].toLowerCase().includes(q))); if(!q && fl === 'all') ks = ks.filter(k=>ss_fstate(k) !== 'none'); ks.sort((a, b)=>P[a].localeCompare(P[b], 'fr'));
  const chip = (v, lab, n)=>`<button class="ss-chip ${fl === v ? 'c-n' : 'c-n'}" style="border:none;${fl === v ? 'background:#F2F5F3;color:#0F1412;' : ''}" onclick="ss_fFil('${v}')">${lab}${n === undefined ? '' : ' · ' + n}</button>`;
  let h = todo.length ? `<div class="ss-card" style="border-color:#8A6B1C;background:#2A2410"><b style="color:var(--ss-aT)">${todo.length} plat(s) vendu(s) ce jour sans fiche</b><div class="ss-note" style="margin:4px 0 0">${esc(todo.slice(0, 5).map(k=>P[k]).join(' · '))}${todo.length > 5 ? '…' : ''}</div></div>` : '';
  h += `<input class="ss-inp" style="margin-bottom:10px" placeholder="Chercher un plat…" value="${esc(SS.q)}" oninput="SS.q=this.value;clearTimeout(SS.qt);SS.qt=setTimeout(ss_render,350)" onfocus="var v=this.value;this.value='';this.value=v">`;
  h += `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">${chip('all', 'Tous')}${chip('todo', 'À faire', cnt.todo)}${chip('ok', 'Faites', cnt.ok)}${chip('none', 'Rien à suivre', cnt.none)}</div>`;
  const stl = { ok:['c-g', 'fiche faite'], todo:['c-a', 'à faire'], none:['c-n', 'rien à suivre'] };
  h += `<div class="ss-card" style="padding:4px 14px">${ks.length ? ks.slice(0, 60).map((k, i)=>`<div class="ss-kv ${i ? '' : 'f'}" style="align-items:center;cursor:pointer" onclick="ss_fOpen(${ck_a(k)})"><span><b style="color:var(--ss-tx);font-weight:600">${esc(P[k])}</b><small style="display:block;color:var(--ss-mu);font-size:12px">${esc(ss_fstate(k) === 'ok' ? ss_fsum(k) : sold[k] ? 'Vendu ce jour : ' + ss_fmt(sold[k]) : '')}</small></span><span class="ss-chip ${stl[ss_fstate(k)][0]}">${stl[ss_fstate(k)][1]}</span></div>`).join('') : '<div class="ss-note" style="margin:10px 0">Aucun plat.</div>'}</div>`;
  if(q && !Object.keys(P).some(k=>P[k].toLowerCase() === q)) h += `<button class="ss-cta alt" onclick="ss_fNewName()">+ Créer la fiche « ${esc(SS.q.trim())} »</button>`;
  return h;
}
function ss_fEdit(k, P){
  const f = ss_fiches()[k] || {}, v = ss_fv(k, SS.date) || (Array.isArray(f.v) && f.v.length ? f.v[0] : { from:SS.date, l:[], inc:[], ch:[] }), others = Object.keys(P).filter(x=>x !== k && ss_fstate(x) === 'ok').sort((a, b)=>P[a].localeCompare(P[b], 'fr')).map(x=>[x, P[x]]);
  const sorted = Array.isArray(f.v) ? f.v.slice().sort((a, b)=>String(a.from).localeCompare(String(b.from))) : [], cv = sorted.length ? sorted[sorted.length - 1] : v;
  let h = `<div class="ss-hd"><button class="ss-bt" onclick="SS.fk='';ss_render()">‹ Fiches</button><div class="ss-grow"><div class="ss-ttl">${esc(P[k] || k)}</div><div class="ss-sub">${f.none ? 'Rien à suivre' : sorted.length ? 'Fiche en vigueur depuis le ' + esc(ck_frDate(cv.from)) : 'Nouvelle fiche'}</div></div></div>`;
  if(f.none) return h + `<div class="ss-card"><div class="ss-note">Ce plat ne contient aucun ingrédient suivi.</div><button class="ss-cta alt" onclick="ss_fNone(false)">Remettre à faire</button></div>`;
  h += `<div class="ss-card"><span class="ss-lab">Date d'entrée en vigueur</span><input type="date" class="ss-inp" value="${esc(cv.from)}" onchange="ss_fDate(this.value)">${sorted.length ? `<button class="ss-cta alt" style="height:44px;margin-top:10px;font-size:14px" onclick="ss_fNew()">+ Nouvelle version à partir d'aujourd'hui</button>` : ''}</div>`;
  h += (cv.l || []).map((l, i)=>`<div class="ss-card" style="background:var(--ss-inp)"><span class="ss-lab">Ingrédient · étape</span><select class="ss-inp" style="margin-bottom:8px" onchange="ss_fSlot(${i},this.value)"><option value="">Choisir…</option>${SS_SLOTS.map(s=>`<option value="${s.s}" ${s.s === l.s ? 'selected' : ''}>${esc(s.lab)}</option>`).join('')}</select><span class="ss-lab">Quantité par plat</span>${ss_fq(i, l)}<div style="text-align:right;margin-top:8px"><button class="ss-bt" style="color:var(--ss-rT);height:32px" onclick="ss_fDel(${i})">Supprimer la ligne</button></div></div>`).join('');
  h += `<button class="ss-cta alt" style="margin-top:0;height:48px;border-style:dashed;color:var(--ss-avT)" onclick="ss_fAddLine()">+ Ajouter une ligne</button>`;
  h += `<div class="ss-card" style="margin-top:10px"><div class="ss-sh"><span class="ss-dot" style="background:#8FC8FF"></span><b>Plats inclus (toujours comptés)</b></div>${(cv.inc || []).map((x, i)=>`<div style="display:flex;gap:8px;align-items:center;margin-bottom:8px"><div class="ss-grow" style="font-weight:600">${esc(P[x.k] || x.k)}</div><span class="ss-sub">×</span><input class="ss-pc" inputmode="decimal" value="${esc(ss_fmt(x.q))}" onblur="ss_fIncQ(this,${i})"><button class="ss-bt" style="color:var(--ss-rT)" onclick="ss_fDelInc(${i})">✕</button></div>`).join('')}<select class="ss-inp" onchange="ss_fAddInc(this.value)">${ss_selOpts(others, '+ Ajouter un plat inclus')}</select></div>`;
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FFCB66"></span><b>Plat au choix (formule)</b></div><div class="ss-note">Le plat choisi par le client est lu sur la ligne du ticket Resto Pro. Indique ici les options possibles.</div>${(cv.ch || []).map((x, i)=>`<div style="display:flex;gap:8px;align-items:center;margin-bottom:8px"><div class="ss-grow" style="font-weight:600">Option ${String.fromCharCode(65 + i)} · ${esc(P[x] || x)}</div><button class="ss-bt" style="color:var(--ss-rT)" onclick="ss_fDelOpt(${i})">✕</button></div>`).join('')}<select class="ss-inp" onchange="ss_fAddOpt(this.value)">${ss_selOpts(others, '+ Ajouter une option')}</select></div>`;
  h += `<select class="ss-inp" style="margin-bottom:10px" onchange="ss_fCopy(this.value)">${ss_selOpts(others, 'Copier une autre fiche…')}</select><button class="ss-cta alt" style="height:44px;font-size:14px" onclick="ss_fNone(true)">Ce plat : rien à suivre</button><div class="ss-note" style="margin-top:10px">Chaque case s'enregistre dès que tu la quittes.</div>`;
  return h;
}
const ss_fq = (i, l)=>{ const s = SS_SLOTS.find(x=>x.s === l.s), u = s ? s.u : 'g'; return `<div class="ss-fld ${ss_n(l.q) > 0 ? 'done' : ''}"><input type="text" inputmode="decimal" autocomplete="off" value="${ss_n(l.q) > 0 ? esc(ss_fmt(l.q)) : ''}" placeholder="0" onfocus="this.select()" onblur="ss_fQty(this,${i})"><span class="u">${esc(u)}</span></div>`; };
function ss_admCtl(R){
  const c = R.ctl, P = ss_plats(), ks = Object.keys(c.plats).sort((a, b)=>c.plats[b].q - c.plats[a].q);
  let h = ''; const hasC = ks.some(k=>c.plats[k].cvw > 0 || c.plats[k].cvs > 0);
  if(Object.keys(c.nofiche).length) h += `<div class="ss-ban wa">Plats vendus sans fiche (non comptés) : ${esc(Object.keys(c.nofiche).slice(0, 6).map(k=>(P[k] || k) + ' ×' + ss_fmt(c.nofiche[k])).join(' · '))}</div>`;
  if(c.noChoice > 0) h += `<div class="ss-ban wa">${ss_fmt(c.noChoice)} formule(s) vendue(s) sans choix lu sur le ticket : le plat au choix n'est pas compté.</div>`;
  return { top:h, card:`<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#A9B5AE"></span><b>Ventes lues (contrôle)</b></div>${ks.length ? `<table class="ss-tb"><tr><th>Plat</th><th>Vendus</th><th>Wok g</th><th>Crispy g</th><th>Nem</th><th>Gyoza</th>${hasC ? '<th>Crev. Wok</th><th>Crev. Sushi</th>' : ''}</tr>${ks.map(k=>{ const o = c.plats[k]; return `<tr><td>${esc(P[k] || k)}</td><td>${ss_fmt(o.q)}</td><td>${ss_fmt(o.wok)}</td><td>${ss_fmt(o.crispy)}</td><td>${ss_fmt(o.nem)}</td><td>${ss_fmt(o.gyo)}</td>${hasC ? `<td>${ss_fmt(o.cvw)}</td><td>${ss_fmt(o.cvs)}</td>` : ''}</tr>`; }).join('')}</table>` : '<div class="ss-note">Aucune vente avec fiche ce jour.</div>'}</div>` };
}
function ss_admJrn(){
  const doc = ss_doc(SS.date), rows = [], R = ss_today();
  ss_evs(doc).forEach(e=>{
    const who = e.byN || ss_name(e.by), f = e.f || {};
    if(e.t === 'cut' && e.ok) rows.push({ at:e.at, who, tx:`Découpe validée : wok ${ss_fg(f.w)} · à hacher ${ss_fg(f.h)} · sushi ${ss_fg(f.s)}`, k:'' });
    if(e.t === 'loss') rows.push({ at:e.at, who, tx:`Perte de découpe : ${ss_fg(f.q)}${R.cut.buy > 0 ? ' (' + ss_fmt(ss_n(f.q) / R.cut.buy * 100) + ' % de l’acheté)' : ''}`, k:'r' });
    if(e.t === 'rec' && e.ok && e.cor){ const de = e.cor.de || {}; Object.keys(e.f || {}).forEach(k=>{ if(ss_n(de[k]) !== ss_n(e.f[k])) rows.push({ at:e.cor.at, who:'Admin', tx:`Réception ${e.p} corrigée · ${k === 'w' ? 'poulet wok' : k === 'h' ? 'poulet à hacher' : 'poulet sushi'} : ${ss_fg(de[k])} → ${ss_fg(e.f[k])}`, k:'b' }); }); }
    if(e.t === 'rec' && e.ok){ (e.p === 'Wok' ? ['w', 'h'] : ['s']).forEach(k=>{ const pr = ss_n((e.pr || {})[k]), g = ss_n(f[k]), lb = k === 'w' ? 'poulet wok' : k === 'h' ? 'poulet à hacher' : 'poulet sushi'; if(g < pr) rows.push({ at:e.at, who, tx:`Perte de transfert ${e.p} · ${lb} : ${ss_fg(pr - g)} (préparé ${ss_fg(pr)}, pesé ${ss_fg(g)})`, k:'r' }); else if(g > pr) rows.push({ at:e.at, who, tx:`Surplus accepté ${e.p} · ${lb} : + ${ss_fg(g - pr)}`, k:'b' }); else rows.push({ at:e.at, who, tx:`Réception ${e.p} · ${lb} ${ss_fg(g)} (${e.mode === 'w' ? 'pesée' : 'tel quel'})`, k:'' }); }); }
    if(e.t === 'dc' && e.ok) rows.push({ at:e.at, who, tx:`Décorticage ${e.p} : brute ${ss_fg(f.b)} → décortiquée ${ss_fg(f.d)}`, k:'' });
    if(e.t === 'd1' && e.ok) rows.push({ at:e.at, who, tx:`1ère découpe saumon : filets ${ss_fg(f.f)} · perte ${ss_fg(f.p)}`, k:'' });
    if(e.t === 'nt' && e.ok) rows.push({ at:e.at, who, tx:`Nettoyage saumon : filets ${ss_fg(f.f)} → nettoyé ${ss_fg(f.o)}`, k:'' });
    if(e.t === 'sp' && e.ok) rows.push({ at:e.at, who, tx:`Saumon pris chez le Sushi par le Wok : ${ss_fg(f.q)}`, k:'b' });
    if(e.t === 'gd' && e.ok) rows.push({ at:e.at, who, tx:`Gamba décortiquée : brute ${ss_fg(f.b)} → décortiquée ${ss_fg(f.d)}`, k:'b' });
    if(e.t === 'gn' && e.no) rows.push({ at:e.at, who, tx:e.v2 ? `Lot de nems gamba ${e.no} : gamba ${ss_fg(f.u)}${e.up ? ' (proposée)' : ''} · farce obtenue ${ss_fg(f.o)} · restante ${ss_fg(f.r)} · mise ${ss_fg(f.m)} · ${ss_fmt(ss_n(f.n))} pièces` : `Lot de nems gamba ${e.no} : ${ss_fg(f.m)} de gamba · ${ss_fmt(ss_n(f.n))} pièces`, k:e.up ? 'a' : 'b' });
    if(e.t === 'vg' && e.no) rows.push({ at:e.at, who, tx:`Lot gyoza bœuf ${e.no} : viande hachée ${ss_fg(f.u)} · farce obtenue ${ss_fg(f.f)}`, k:'b' });
    if(e.t === 'cp' && e.ok) rows.push({ at:e.at, who, tx:`Crispy pris chez le Sushi par le Wok : ${ss_fg(f.q)}`, k:'b' });
    if(e.no) rows.push({ at:e.lat || e.at, who, tx:`Lot ${e.no} créé${e.mp ? ' · farce mise dans les nems : valeur proposée, non pesée (' + ss_fg(ss_n(f.m)) + ')' : ''}`, k:e.mp ? 'a' : 'b' });
    Object.keys(e.h || {}).forEach(t=>{ const x = e.h[t]; rows.push({ at:x.a, who:x.w, tx:`Correction (${e.no || e.t}) ${x.k} : ${ss_fmt(x.o)} → ${ss_fmt(x.n)}`, k:'a' }); });
  });
  ['Wok', 'Sushi'].forEach(P=>{ const fo = (doc.fin || {})[P] || {}; Object.keys(fo.h || {}).forEach(t=>{ const x = fo.h[t]; rows.push({ at:x.a, who:x.w, tx:`Correction fin ${P} ${x.k} : ${ss_fmt(x.o)} → ${ss_fmt(x.n)}`, k:'a' }); }); });
  Object.keys(doc.ev || {}).forEach(k=>{ const e = doc.ev[k]; if(e && e.del) rows.push({ at:e.delAt, who:e.delBy, tx:`Lot annulé ${e.no || ''}`, k:'r' }); });
  Object.keys(ss_bvNow().v || {}).map(k=>Object.assign({ id:k }, ss_bvNow().v[k])).filter(x=>x.vd === SS.date && (x.ok === true || x.ok === false)).forEach(x=>{ rows.push({ at:x.at, who:x.byN || '', tx:'Achat poulet du ' + ck_frDate(x.d) + (x.ok ? ' reçu : ' + ss_fg(x.q) : ' refusé : ' + ss_fg(x.q0)), k:'' }); });
  ss_resEvs(ss_resNow()).concat(ss_resEvs(ss_resNow(), 's')).concat(ss_resEvs(ss_resNow(), 'n')).filter(e=>e.d === SS.date && !e.auto).forEach(e=>{ if(e.a === 'n'){ rows.push({ at:e.at, who:'Admin', tx:'Nems · ' + (e.t === 'in' ? 'mis en réserve ' : 'retour en cuisine ') + ss_fg(e.q, 'pcs'), k:'' }); return; } rows.push({ at:e.at, who:'Admin', tx:(e.a === 's' ? 'Saumon · ' : '') + (e.t === 'in' ? 'Réserve · entrée ' : 'Livraison au restaurant annoncée ') + ss_fg(e.q), k:'' }); if(e.t === 'out' && e.ok) rows.push({ at:e.vat, who:e.vbyN || ss_name(e.vby), tx:'Livraison validée : ' + ss_fg(ss_outQ(e)) + (ss_outQ(e) !== ss_n(e.q) ? ' (annoncé ' + ss_fg(e.q) + ')' : ''), k:ss_outQ(e) < ss_n(e.q) ? 'r' : 'b' }); });
  ss_resEvs(ss_resNow()).concat(ss_resEvs(ss_resNow(), 's'), ss_resEvs(ss_resNow(), 'g')).filter(e=>e.t === 'out' && e.ok && e.cor && e.d === SS.date).forEach(e=>{ rows.push({ at:e.cor.at, who:e.cor.byN || 'Admin', tx:(e.a === 's' ? 'Saumon · ' : e.a === 'g' ? 'Gamba · ' : 'Crevette L2 · ') + 'livraison corrigée : ' + ss_fg(e.cor.de) + ' → ' + ss_fg(ss_outQ(e)), k:'a' }); });
  ss_gaBuys().concat(ss_avBuys(), ss_vhBuys()).filter(b=>b.v.cor && b.v.vd === SS.date).forEach(b=>{ rows.push({ at:b.v.cor.at, who:b.v.cor.byN || 'Admin', tx:b.x.n + ' · achat du ' + ck_frDate(b.d) + ' corrigé : ' + ss_mgbDe(b.v.cor.de) + ' → ' + ss_fg(b.v.q), k:'a' }); });
  rows.sort((a, b)=>String(a.at || '').localeCompare(String(b.at || '')));
  return `<div class="ss-card">${rows.length ? rows.map(r=>`<div class="ss-kv ${r === rows[0] ? 'f' : ''}" style="flex-direction:column;gap:2px"><span style="color:var(--ss-mu);font-size:12px;font-weight:400">${esc(ss_hm(r.at))} · ${esc(r.who || '')}</span><span style="text-align:left;font-weight:500;color:${r.k === 'r' ? 'var(--ss-rT)' : r.k === 'a' ? 'var(--ss-aT)' : r.k === 'b' ? 'var(--ss-bT)' : 'var(--ss-tx)'}">${esc(r.tx)}</span></div>`).join('') : '<div class="ss-note">Rien d’enregistré ce jour.</div>'}</div>`;
}
/* base de poids : 21 derniers jours */
async function ss_loadHist(){
  if(SS.histBusy || (SS.hist && Date.now() - SS.histAt < 300000)) return; SS.histBusy = true;
  try{
    const D = ss_day(), out = [];
    for(let i = 0; i <= 21; i++){ const d = ck_addDays(D, -i), pv = ck_addDays(d, -1); out.push(d); }
    const docs = {}, rps = {};
    await Promise.all(out.concat([ck_addDays(D, -22)]).map(async d=>{ const s = await CK_COL.doc('ss_' + d).get(); docs[d] = s.exists ? (s.data() || {}) : {}; }));
    await Promise.all(out.map(async d=>{ if(Object.keys(docs[d].ev || {}).length){ const s = await db.collection('restopro_jours').doc(d).get(); rps[d] = s.exists ? stk_parEnvoi(s.data() || {}) : null; } }));
    SS.hist = out.filter(d=>Object.keys(docs[d].ev || {}).length || Object.keys(docs[d].fin || {}).length).map(d=>ss_calc(d, docs[d], docs[ck_addDays(d, -1)] || {}, rps[d] || null, [], null)); SS.histAt = Date.now();
  }catch(e){ console.warn('ss hist', e); SS.hist = SS.hist || []; }
  SS.histBusy = false; ss_refresh();
}
function ss_stat(list){ const a = list.filter(x=>x !== null && isFinite(x)); if(!a.length) return null; return { avg:a.reduce((s, x)=>s + x, 0) / a.length, min:Math.min.apply(null, a), max:Math.max.apply(null, a), n:a.length }; }
function ss_admPoids(){
  if(!SS.hist) return '<div class="ss-empty">Chargement de la base de poids…</div>';
  const H = SS.hist, nem = [], gyo = [], rend = [], jete = [];
  H.forEach(R=>{ R.nem.lots.forEach(l=>{ if(l.id !== 'Veille' && l.q > 0 && l.f > 0) nem.push(l.f / l.q); }); if(R.gyo.gpp !== null) gyo.push(R.gyo.gpp); if(R.sushi.rend !== null) rend.push(R.sushi.rend); if(R.sushi.jetePct !== null) jete.push(R.sushi.jetePct); });
  const card = (t, chip, s, u, un, dec)=>`<div class="ss-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><span class="ss-ttl" style="font-size:17px">${t}</span><span class="ss-chip c-n">${chip}</span></div>` + (s ? ss_kv('Moyenne', `<span style="font-size:20px">${ss_fmt(s.avg)} ${u}</span>`, 1) + ss_kv('Minimum · maximum', ss_fmt(s.min) + ' ' + u + ' · ' + ss_fmt(s.max) + ' ' + u) + ss_kv('Mesures', s.n + ' ' + un) : '<div class="ss-note">Pas encore de mesure.</div>') + '</div>';
  return card('Nem · farce par pièce', 'comptage direct', ss_stat(nem), 'g', 'lots') + card('Gyoza · farce par pièce', 'calcul sur ventes', ss_stat(gyo), 'g', 'services') + card('Crispy · rendement cuit / cru', 'par service', ss_stat(rend), '%', 'services') + card('Crispy restant et jeté', '% de l’obtenu', ss_stat(jete), '%', 'services') + '<div class="ss-note" style="padding:0 4px">Aucune alerte tant qu’un standard n’est pas fixé. Basé sur les 21 derniers jours saisis.</div>';
}

function ss_loadUsers(){ if(SS.usersLoading) return; SS.usersLoading = true; let q; try{ q = appUsersCol.get(); }catch(e){ SS.usersLoading = false; SS.users = []; return; } q.then(sn=>{ SS.users = sn.docs.map(d=>Object.assign({ id:d.id }, d.data())); SS.usersLoading = false; ss_refresh(); }).catch(()=>{ SS.usersLoading = false; }); }
function ss_ingSet(k, m){ ck_write('ss_cfg', { ings:{ [k]:m === 'on' ? true : m === 'adm' ? 'adm' : false } }); ss_render(); }
function ss_accIng(code, k){ const v = {}; ['crev', 'sal', 'gam', 'vh', 'avo'].forEach(x=>{ v[x] = x === k ? !ss_ingEff(code, x) : ss_ingEff(code, x); }); ck_write('ss_cfg', { acc:{ [code]:{ ing:v } } }); ss_render(); }
function ss_accSt(code){ ck_write('ss_cfg', { acc:{ [code]:{ st:!ss_stC(code) } } }); ss_render(); }
function ss_accSm(code){ ck_write('ss_cfg', { acc:{ [code]:{ sm:!ss_stM(code) } } }); ss_render(); }
function ss_accRole(code, r){ const a = ss_accOf(code) || {}; ck_write('ss_cfg', { acc:{ [code]:{ r:{ [r]:!(a.r && a.r[r]) } } } }); ss_render(); }
function ss_accLv(code, uid, lv){ if(!(session && session.isAdmin)){ alert('Seul l’administrateur peut changer les niveaux d’accès.'); ss_render(); return; } SOP_COL.doc('niveaux').set({ lv:{ [String(code)]:lv } }, { merge:true }).catch(e=>alert('Niveau non enregistré : ' + (e.message || e))); ck_write('ss_cfg', { acc:{ [code]:{ lv } } }); try{ appUsersCol.doc(uid).set({ permissions:{ sopstock:lv !== 'none' } }, { merge:true }).catch(()=>{}); }catch(e){} ss_render(); }
function ss_admAcc(){
  if(!SS.users) ss_loadUsers();
  const on = (t, f, a)=>`<button type="button" onclick="${f}" style="padding:7px 12px;border-radius:10px;font-size:13px;margin:3px 4px 3px 0;border:1px solid ${a ? '#2FBF71' : '#3a4540'};background:${a ? 'rgba(47,191,113,.18)' : 'transparent'};color:${a ? '#7FE3A6' : '#8fa39a'};font-family:inherit">${a ? '✓ ' : ''}${t}</button>`;
  const lvB = (code, uid, cur)=>[['none', 'Aucun'], ['view', 'Voir'], ['write', 'Saisir'], ['admin', 'Admin']].map(x=>`<button type="button" onclick="ss_accLv(${ck_a(code)},${ck_a(uid)},'${x[0]}')" style="flex:1;padding:8px 0;font-size:12.5px;border-radius:9px;font-family:inherit;border:1px solid ${x[0] === cur ? '#2FBF71' : '#3a4540'};background:${x[0] === cur ? 'rgba(47,191,113,.18)' : 'transparent'};color:${x[0] === cur ? '#7FE3A6' : '#8fa39a'}">${x[1]}</button>`).join('');
  let h = `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#7FE3A6"></span><b>Ingrédients suivis</b></div><div class="ss-note" style="margin:0 0 6px">Pour chaque ingrédient : désactivé, visible par toi seule, ou ouvert aux cuisiniers (tu choisis ensuite lesquels dans « Accès à SOP Stock »).</div>${on('🍗 Poulet · toujours suivi', '', true).replace('onclick=""', 'disabled')}${[['crev', '🦐 Crevette L2'], ['sal', '🐟 Saumon'], ['gam', '🦞 Gamba · Chaud'], ['vh', '🥩 Viande hachée · Chaud'], ['avo', '🥑 Avocat · Sushi']].map(g=>`<div style="margin-top:8px"><b style="font-size:14px">${g[1]}</b><div>${on('Désactivé', `ss_ingSet('${g[0]}','off')`, ss_ingMode(g[0]) === 'off')}${on('Moi seule', `ss_ingSet('${g[0]}','adm')`, ss_ingMode(g[0]) === 'adm')}${on('Cuisiniers', `ss_ingSet('${g[0]}','on')`, ss_ingMode(g[0]) === 'on')}</div></div>`).join('')}</div>`;
  const U = (SS.users || []).filter(u=>!u.isAdmin).sort((a, b)=>String(a.id).localeCompare(String(b.id)));
  const ck = (a, f)=>`<button type="button" onclick="${f}" style="width:22px;height:22px;padding:0;border-radius:6px;border:1px solid ${a ? '#2FBF71' : 'var(--ss-ln3)'};background:${a ? 'rgba(47,191,113,.25)' : 'transparent'};color:var(--ss-gT);font-size:14px;line-height:20px;font-family:inherit">${a ? '✓' : ''}</button>`;
  const cell = 'height:42px;display:flex;align-items:center;justify-content:center;border-top:1px solid var(--ss-ln2);', th = 'padding:6px 0;font-size:9.5px;letter-spacing:-.2px;color:var(--ss-mu);font-weight:600;text-align:center;line-height:1.2';
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#7FE3A6"></span><b>Accès à SOP Stock</b></div><div class="ss-note" style="margin:0 0 8px">Postes = ce que l’employé peut saisir. Stock Cuisine / Stock Magasin = ce qu’il peut seulement consulter. Le niveau s’applique à ses postes. Un compte sans accès ne voit pas la rubrique.</div>`;
  if(!SS.users) h += '<div class="ss-note">Chargement des comptes…</div>';
  else if(!U.length) h += '<div class="ss-note">Aucun compte employé.</div>';
  else {
    const L = U.filter(u=>u.empCode !== undefined && u.empCode !== null && u.empCode !== ''), N = U.filter(u=>!(u.empCode !== undefined && u.empCode !== null && u.empCode !== ''));
    let g = '<div></div>' + ['Aide', 'Chaud', 'Sushi', 'Mag.', 'Stock<br>Cuis.', 'Stock<br>Mag.', 'Niveau'].map(x=>`<div style="${th}">${x}</div>`).join('');
    L.forEach(u=>{ const code = String(u.empCode), a = ss_accOf(code) || {};
      g += `<div style="${cell}font-weight:600;font-size:13px;overflow:hidden"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(ss_empName(code))}</span></div>` + ['aide', 'wok', 'sushi', 'mag'].map(r=>`<div style="${cell}">${ck(!!(a.r && a.r[r]), `ss_accRole(${ck_a(code)},'${r}')`)}</div>`).join('') + `<div style="${cell}">${ck(ss_stC(code), `ss_accSt(${ck_a(code)})`)}</div><div style="${cell}">${ck(ss_stM(code), `ss_accSm(${ck_a(code)})`)}</div><div style="${cell}"><select ${session && session.isAdmin ? '' : 'disabled title="Seul l’administrateur change les niveaux"'} onchange="ss_accLv(${ck_a(code)},${ck_a(u.id)},this.value)" style="width:100%;font-size:11px;padding:5px 1px;border-radius:8px;border:1px solid var(--ss-ln3);background:transparent;color:var(--ss-tx);font-family:inherit">${[['none', 'Aucun'], ['view', 'Voir'], ['write', 'Saisir'], ['admin', 'Admin']].map(x=>`<option value="${x[0]}" ${(a.lv || 'none') === x[0] ? 'selected' : ''}>${x[1]}</option>`).join('')}</select></div>`; });
    h += `<div style="display:grid;grid-template-columns:54px repeat(6,32px) 64px;align-items:stretch">${g}</div>`;
    const ings = [['crev', '🦐 Crevette L2'], ['sal', '🐟 Saumon'], ['gam', '🦞 Gamba'], ['vh', '🥩 Viande hachée'], ['avo', '🥑 Avocat']].filter(x=>ss_ingMode(x[0]) === 'on');
    h += L.map(u=>{ const code = String(u.empCode); return `<div style="border-top:1px solid var(--ss-ln2);padding:10px 0"><div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:13.5px">${esc(ss_empName(code))}</b><span style="font-size:12px;color:var(--ss-mu)">compte ${esc(u.id)} · code ${esc(code)}</span></div>${ings.length ? `<div style="margin-top:2px"><span style="font-size:12px;color:var(--ss-mu)">Ingrédients suivis</span><div>${on('🍗 Poulet', '', true).replace('onclick=""', 'disabled')}${ings.map(x=>on(x[1], `ss_accIng(${ck_a(code)},'${x[0]}')`, ss_ingEff(code, x[0]))).join('')}</div></div>` : ''}</div>`; }).join('');
    if(N.length) h += `<div class="ss-note" style="margin:8px 0 0">Comptes non liés à un employé (liens à faire dans Utilisateurs) : ${N.map(u=>esc(u.id)).join(', ')}.</div>`;
  }
  return h + '</div>';
}
function ss_admReg(){
  let h = ss_admAcc();
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FF9A8C"></span><b>Crevette dans Dépenses</b></div><span class="ss-lab">Mot cherché dans le nom de l’article</span><input class="ss-inp" value="${esc(ss_cfgNow().crevName || 'crevette')}" onblur="ss_setCrevName(this.value)"><div class="ss-note" style="margin-top:8px">Les achats dont le nom contient ce mot sont comptés comme crevette.</div></div>`;
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FF9A8C"></span><b>Gamba dans Dépenses</b></div><span class="ss-lab">Mot cherché dans le nom de l’article</span><input class="ss-inp" value="${esc(ss_cfgNow().gamName || 'gamba')}" onblur="ss_setGamName(this.value)"><div class="ss-note" style="margin-top:8px">Les achats dont le nom contient ce mot sont à valider par le cuisinier Chaud, en Réception.</div></div>`;
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#FF9A8C"></span><b>Saumon dans Dépenses</b></div><span class="ss-lab">Mot cherché dans le nom de l’article</span><input class="ss-inp" value="${esc(ss_cfgNow().salName || 'saumon')}" onblur="ss_setSalName(this.value)"><div class="ss-note" style="margin-top:8px">Les achats dont le nom contient ce mot sont comptés comme saumon.</div></div>`;
  h += `<div class="ss-card"><div class="ss-sh"><span class="ss-dot" style="background:#8FC8FF"></span><b>Début du service du jour</b></div><span class="ss-lab">Avant cette heure (0 à 10), les saisies comptent pour la veille</span><input class="ss-inp" inputmode="numeric" value="${esc(String(ss_cut()))}" onblur="ss_setCut(this.value)"></div>`;
  h += ss_admGram() + ss_admGramSel() + ss_admMgBoissonAdd() + ss_admMgCfg() + ss_admIvCfg() + ss_admRelFix() + ss_ver();
  return h;
}
