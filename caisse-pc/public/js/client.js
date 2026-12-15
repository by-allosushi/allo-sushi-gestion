'use strict';
/* Commande par le client : tablette posée sur la table (33) ou QR code de la table (34).
   Le client choisit sa langue (FR / AR / EN), regarde la carte en photos, commande, suit sa commande, appelle le serveur, demande l'addition et donne son avis. */
(function(){
const $ = (s)=>document.querySelector(s);
const esc = (s)=>String(s == null ? '' : s).replace(/[&<>"']/g, c=>({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', '\'':'&#39;' }[c]));
const nb = (n)=>Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/ /g, ' ');
const ls = { get:(k, d)=>{ try{ const v = localStorage.getItem('caisse-' + k); return v == null ? d : JSON.parse(v); }catch(e){ return d; } }, set:(k, v)=>{ try{ localStorage.setItem('caisse-' + k, JSON.stringify(v)); }catch(e){} } };

const TXT = {
  fr:{ choisir:'Choisissez votre langue', panier:'Mon panier', commander:'Commander', envoyer:'Envoyer la commande', ajouter:'Ajouter', total:'Total', vide:'Votre panier est vide',
    suivi:'Ma commande', serveur:'Appeler le serveur', addition:'L\'addition', avis:'Votre avis', merci:'Merci !', envoye:'Commande envoyée en cuisine', attenteVal:'Commande reçue : le serveur va la confirmer',
    attente:'À confirmer', cuisine:'En cuisine', prepa:'En préparation', pret:'Prêt', servi:'Servi', panierEt:'Au panier', epuise:'Épuisé', obligatoire:'obligatoire', plusieurs:'plusieurs choix',
    note:'Une remarque ? (sans wasabi, bien cuit…)', allergie:'Allergie ? Dites-le nous', appele:'Le serveur arrive', additionDemandee:'Addition demandée : le serveur arrive',
    avisQ:'Comment était votre repas ?', avisMot:'Un mot pour nous ? (facultatif)', envoyerAvis:'Envoyer', ferme:'Les commandes sont fermées pour le moment', chargement:'Chargement…',
    introuvable:'Cette table n\'est plus reconnue : demandez au serveur', retour:'Retour', rien:'Rien commandé pour le moment', promo:'Promo', DA:'DA', sortir:'Sortie (personnel)', code:'Code du personnel',
    total2:'Total de la table', paye:'Payé', reessayer:'Réessayer', horsLigne:'Pas de connexion avec la caisse', voirCarte:'Voir la carte', qte:'Quantité', choisirFormule:'Votre choix' },
  ar:{ choisir:'اختر لغتك', panier:'سلتي', commander:'اطلب', envoyer:'أرسل الطلب', ajouter:'أضف', total:'المجموع', vide:'سلتك فارغة',
    suivi:'طلبي', serveur:'نادِ النادل', addition:'الحساب', avis:'رأيك', merci:'شكرا !', envoye:'تم إرسال الطلب إلى المطبخ', attenteVal:'وصل طلبك : سيؤكده النادل',
    attente:'في انتظار التأكيد', cuisine:'في المطبخ', prepa:'قيد التحضير', pret:'جاهز', servi:'تم التقديم', panierEt:'في السلة', epuise:'نفد', obligatoire:'إجباري', plusieurs:'عدة اختيارات',
    note:'ملاحظة ؟ (بدون واسابي…)', allergie:'حساسية ؟ أخبرنا', appele:'النادل قادم', additionDemandee:'تم طلب الحساب : النادل قادم',
    avisQ:'كيف كانت وجبتك ؟', avisMot:'كلمة لنا ؟ (اختياري)', envoyerAvis:'أرسل', ferme:'الطلبات متوقفة حاليا', chargement:'جار التحميل…',
    introuvable:'لم يعد يتم التعرف على هذه الطاولة : اسأل النادل', retour:'رجوع', rien:'لا يوجد طلب بعد', promo:'تخفيض', DA:'دج', sortir:'خروج (الموظفين)', code:'رمز الموظف',
    total2:'مجموع الطاولة', paye:'مدفوع', reessayer:'أعد المحاولة', horsLigne:'لا يوجد اتصال بالصندوق', voirCarte:'القائمة', qte:'الكمية', choisirFormule:'اختيارك' },
  en:{ choisir:'Choose your language', panier:'My cart', commander:'Order', envoyer:'Send my order', ajouter:'Add', total:'Total', vide:'Your cart is empty',
    suivi:'My order', serveur:'Call the waiter', addition:'The bill', avis:'Your opinion', merci:'Thank you!', envoye:'Order sent to the kitchen', attenteVal:'Order received: the waiter will confirm it',
    attente:'To be confirmed', cuisine:'In the kitchen', prepa:'Being prepared', pret:'Ready', servi:'Served', panierEt:'In cart', epuise:'Sold out', obligatoire:'required', plusieurs:'several choices',
    note:'Any request? (no wasabi, well done…)', allergie:'Allergy? Tell us', appele:'The waiter is coming', additionDemandee:'Bill requested: the waiter is coming',
    avisQ:'How was your meal?', avisMot:'A word for us? (optional)', envoyerAvis:'Send', ferme:'Ordering is closed for now', chargement:'Loading…',
    introuvable:'This table is no longer recognised: please ask the waiter', retour:'Back', rien:'Nothing ordered yet', promo:'Deal', DA:'DA', sortir:'Exit (staff)', code:'Staff code',
    total2:'Table total', paye:'Paid', reessayer:'Try again', horsLigne:'No connection with the till', voirCarte:'Menu', qte:'Quantity', choisirFormule:'Your choice' }
};
const ALLERG = { poisson:['Poisson', 'سمك', 'Fish'], crustaces:['Crustacés', 'قشريات', 'Shellfish'], gluten:['Gluten', 'غلوتين', 'Gluten'], soja:['Soja', 'صويا', 'Soy'], sesame:['Sésame', 'سمسم', 'Sesame'],
  lait:['Lait', 'حليب', 'Milk'], oeuf:['Œuf', 'بيض', 'Egg'], arachide:['Arachide', 'فول سوداني', 'Peanut'], fruitsCoque:['Fruits à coque', 'مكسرات', 'Nuts'], moutarde:['Moutarde', 'خردل', 'Mustard'], celeri:['Céleri', 'كرفس', 'Celery'] };
const ICONES = ['🍣', '🍱', '🥢', '🍤', '🍜', '🥟', '🍔', '🥗', '🍡', '🥤'];

const qrCode = (location.pathname.match(/^\/t\/(\w+)/) || [])[1] || '';
const S = { langue:ls.get('langueClient', ''), menu:null, cat:null, panier:[], suivi:null, vue:'carte', jeton:qrCode ? '' : ls.get('jetonTablette', ''), qr:qrCode, err:null, dernierMvt:Date.now() };
const L = ()=>TXT[S.langue] || TXT.fr;
const ix = ()=>({ fr:0, ar:1, en:2 }[S.langue] || 0);
const nomDe = (o)=>(S.langue === 'ar' && o.nom_ar) || (S.langue === 'en' && o.nom_en) || o.nom;
const descDe = (o)=>(S.langue === 'ar' && o.desc_ar) || (S.langue === 'en' && o.desc_en) || o.desc || '';
const money = (n)=>'<bdi>' + nb(n) + ' ' + L().DA + '</bdi>';
const ident = ()=>({ jeton:S.jeton || undefined, qr:S.qr || undefined });

async function api(nom, corps){
  const r = await fetch('/api/' + nom, { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(corps || {}) });
  const d = await r.json().catch(()=>({ erreur:'?' }));
  if(!r.ok || d.erreur) throw new Error(d.erreur || ('Erreur ' + r.status));
  return d;
}
function toast(t, err){ const d = document.createElement('div'); d.className = 'toast' + (err ? ' err' : ''); d.textContent = t; document.body.appendChild(d); setTimeout(()=>d.remove(), 3200); }

/* ---------- affichage ---------- */
function rendre(){
  document.body.classList.toggle('rtl', S.langue === 'ar');
  document.documentElement.lang = S.langue || 'fr';
  const app = $('#app');
  if(!S.jeton && !S.qr) return app.innerHTML = '<div class="ferme">' + esc(TXT.fr.introuvable) + '<br><span dir="rtl">' + esc(TXT.ar.introuvable) + '</span></div>';
  if(!S.langue) return app.innerHTML = choixLangue();
  if(S.err && !S.menu) return app.innerHTML = haut() + '<div class="ferme">' + esc(S.err) + '<br><br><button class="r" data-a="recharger">' + L().reessayer + '</button></div>';
  if(!S.menu) return app.innerHTML = '<div class="vide">' + L().chargement + '</div>';
  const sc = window.scrollY;
  app.innerHTML = haut() + (S.vue === 'suivi' ? vueSuivi() : vueCarte()) + barre();
  if(S.vue === 'carte') window.scrollTo(0, sc);
}
function choixLangue(){
  const logo = (S.menu && S.menu.resto.logo) || '/logo.png';
  return '<div style="min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:24px;padding:20px"><img src="' + esc(logo) + '" style="width:130px;height:130px;border-radius:26px;background:#fff;object-fit:contain">' +
    '<div style="font-size:20px;font-weight:800;text-align:center">Choisissez votre langue<br><span dir="rtl">اختر لغتك</span><br>Choose your language</div>' +
    '<div style="display:flex;flex-direction:column;gap:12px;width:100%;max-width:340px"><button class="g" data-a="langue" data-v="fr">🇫🇷 Français</button><button class="g" data-a="langue" data-v="ar">🇩🇿 العربية</button><button class="g" data-a="langue" data-v="en">🇬🇧 English</button></div></div>';
}
function haut(){
  const m = S.menu || { resto:{} };
  return '<div class="haut"><img src="' + esc(m.resto.logo || '/logo.png') + '" data-a="logo"><div class="f1"><b>' + esc(m.resto.nom || 'Allo Sushi') + '</b><span class="mut">' + (S.suivi ? (S.langue === 'ar' ? 'طاولة ' : S.langue === 'en' ? 'Table ' : 'Table ') + esc(S.suivi.table) : '') + '</span></div>' +
    '<div class="langs">' + ['fr', 'ar', 'en'].map(l=>'<span class="' + (S.langue === l ? 'on' : '') + '" data-a="langue" data-v="' + l + '">' + { fr:'FR', ar:'ع', en:'EN' }[l] + '</span>').join('') + '</div></div>';
}
function vueCarte(){
  const m = S.menu;
  if(!m.ouvert) return '<div class="ferme">' + esc(m.messageFerme || L().ferme) + '</div>' + (S.suivi && S.suivi.cmd ? '' : '');
  const cats = m.cats.filter(c=>m.arts.some(a=>a.cat === c.id));
  if(!S.cat || !cats.find(c=>c.id === S.cat)) S.cat = (cats[0] || {}).id;
  const qteDe = (id)=>S.panier.filter(p=>p.art === id).reduce((s, p)=>s + p.qte, 0);
  const arts = m.arts.filter(a=>a.cat === S.cat);
  return '<div class="cats">' + cats.map(c=>'<span class="' + (c.id === S.cat ? 'on' : '') + '" data-a="cat" data-v="' + c.id + '">' + esc(c.icone || '') + ' ' + esc(nomDe(c)) + '</span>').join('') + '</div>' +
    '<div class="grille">' + arts.map((a, i)=>{ const q = qteDe(a.id); return '<div class="plat' + (a.epuise ? ' ep' : '') + '" data-ep="' + esc(L().epuise) + '" data-a="' + (a.epuise ? '' : 'plat') + '" data-v="' + a.id + '">' +
      '<div class="ph">' + (a.photo ? '<img loading="lazy" src="/photos/' + a.id + '.jpg?v=' + a.photo + '">' : ICONES[i % ICONES.length]) + '</div>' + (a.promo ? '<span class="badge">' + L().promo + '</span>' : '') + (q ? '<span class="q">' + q + '</span>' : '') +
      '<div class="inf"><span class="nom">' + esc(nomDe(a)) + '</span>' + (descDe(a) ? '<span class="mut">' + esc(descDe(a)) + '</span>' : '') +
      (a.allergenes.length ? '<span class="allerg">⚠ ' + a.allergenes.map(k=>(ALLERG[k] || [k])[ix()] || k).join(', ') + '</span>' : '') +
      '<span class="prix">' + money(a.prix) + (a.promo && a.prixCarte > a.prix ? '<s>' + nb(a.prixCarte) + '</s>' : '') + '</span></div></div>'; }).join('') + '</div>';
}
function vueSuivi(){
  const c = S.suivi && S.suivi.cmd;
  if(!c || !c.lignes.length) return '<div class="vide">' + L().rien + '<br><br><button data-a="vue" data-v="carte">' + L().voirCarte + '</button></div>';
  const lignes = c.lignes.filter(l=>l.etat !== 'panier');
  return '<div style="padding:14px 14px 140px"><h2 style="margin:4px 0 10px">' + L().suivi + ' · N° ' + c.num + '</h2>' +
    lignes.map(l=>'<div class="lig"><b>' + l.qte + '×</b><span class="f1">' + esc(S.langue === 'ar' && l.nom_ar ? l.nom_ar : l.nom) + '</span><span class="etat e-' + l.etat + '">' + esc(L()[l.etat] || l.etat) + '</span></div>').join('') +
    '<div class="lig" style="font-size:20px"><b class="f1">' + L().total2 + '</b><b>' + money(c.total) + '</b></div>' + (c.paye >= c.total && c.total > 0 ? '<p style="color:#4ade80;font-weight:800">✓ ' + L().paye + '</p>' : '') +
    (c.avis ? '<p style="font-size:40px;text-align:center">' + ['', '😞', '😐', '🙂', '😍'][c.avis.note] + '</p>' : '<button class="g" style="width:100%;margin-top:16px" data-a="avis">⭐ ' + L().avis + '</button>') + '</div>';
}
function barre(){
  const n = S.panier.reduce((s, p)=>s + p.qte, 0), tot = S.panier.reduce((s, p)=>s + p.qte * p.prix, 0);
  return '<div class="barre">' + (S.vue === 'suivi' ? '<button data-a="vue" data-v="carte">🍣 ' + L().voirCarte + '</button>' : '<button data-a="vue" data-v="suivi">🧾 ' + L().suivi + '</button>') +
    '<button data-a="appel" data-v="serveur">🙋</button><button data-a="appel" data-v="addition">💳</button>' +
    (n ? '<button class="r" data-a="voirPanier">🛒 ' + n + ' · ' + money(tot) + '</button>' : '') + '</div>';
}

/* ---------- fenêtres ---------- */
let voile = null;
function feuille(html){ fermerFeuille(); voile = document.createElement('div'); voile.className = 'voile'; voile.innerHTML = '<div class="feuille">' + html + '</div>'; voile.addEventListener('click', (e)=>{ if(e.target === voile) fermerFeuille(); }); document.body.appendChild(voile); return voile; }
function fermerFeuille(){ if(voile){ voile.remove(); voile = null; } }

function fichePlat(id){
  const a = S.menu.arts.find(x=>x.id === id); if(!a) return;
  const sel = { art:a.id, qte:1, opts:a.options.map(()=>[]), choix:a.formule.map(()=>0), note:'' };
  const prix = ()=>a.prix + a.options.reduce((s, g, gi)=>s + sel.opts[gi].reduce((t, i)=>t + (g.choix[i].sup || 0), 0), 0);
  const dessin = ()=>'<div class="ph">' + (a.photo ? '<img src="/photos/' + a.id + '.jpg?v=' + a.photo + '">' : '') + '</div><h2>' + esc(nomDe(a)) + '</h2>' + (descDe(a) ? '<p class="mut">' + esc(descDe(a)) + '</p>' : '') +
    (a.allergenes.length ? '<p class="allerg">⚠ ' + a.allergenes.map(k=>(ALLERG[k] || [k])[ix()]).join(', ') + '</p>' : '') +
    a.formule.map((g, gi)=>g.choix.length > 1 ? '<b>' + esc(g.titre || L().choisirFormule) + '</b><div class="choix">' + g.choix.map((c, ci)=>'<span class="' + (sel.choix[gi] === ci ? 'on' : '') + '" data-a="fChoix" data-v="' + gi + '|' + ci + '">' + esc(c.n) + '</span>').join('') + '</div>' : '').join('') +
    a.options.map((g, gi)=>'<b>' + esc(g.titre) + '</b> <span class="mut">' + (g.oblig ? L().obligatoire : '') + (g.multi ? ' · ' + L().plusieurs : '') + '</span><div class="choix">' + g.choix.map((c, ci)=>'<span class="' + (sel.opts[gi].includes(ci) ? 'on' : '') + '" data-a="oChoix" data-v="' + gi + '|' + ci + '">' + esc(S.langue === 'ar' && c.n_ar ? c.n_ar : c.n) + (c.sup ? ' +' + nb(c.sup) : '') + '</span>').join('') + '</div>').join('') +
    '<input id="f-note" placeholder="' + esc(L().note) + '" value="' + esc(sel.note) + '" style="margin:6px 0 14px">' +
    '<div style="display:flex;gap:12px;align-items:center"><div class="qte"><button data-a="fQte" data-v="-1">−</button><b style="font-size:22px;min-width:26px;text-align:center">' + sel.qte + '</b><button data-a="fQte" data-v="1">+</button></div>' +
    '<button class="r g" style="flex:1" data-a="fAjouter">' + L().ajouter + ' · ' + money(prix() * sel.qte) + '</button></div>';
  const v = feuille(dessin());
  v.sel = sel; v.a = a; v.prix = prix; v.redessiner = ()=>{ sel.note = ($('#f-note') || {}).value || ''; v.firstChild.innerHTML = dessin(); };
}
function voirPanier(){
  const tot = S.panier.reduce((s, p)=>s + p.qte * p.prix, 0);
  feuille('<h2>🛒 ' + L().panier + '</h2>' + (S.panier.length ? S.panier.map((p, i)=>'<div class="lig"><div class="f1"><b>' + esc(p.nom) + '</b>' + (p.detail ? '<div class="mut">' + esc(p.detail) + '</div>' : '') + '</div><div class="qte"><button data-a="pQte" data-v="' + i + '|-1">−</button><b>' + p.qte + '</b><button data-a="pQte" data-v="' + i + '|1">+</button></div><b style="min-width:80px;text-align:end">' + money(p.qte * p.prix) + '</b></div>').join('') +
    '<input id="p-allergie" placeholder="⚠ ' + esc(L().allergie) + '" style="margin:14px 0">' +
    '<div class="lig" style="font-size:20px"><b class="f1">' + L().total + '</b><b>' + money(tot) + '</b></div><button class="r g" style="width:100%;margin-top:12px" data-a="commander">' + L().envoyer + '</button>' : '<div class="vide">' + L().vide + '</div>'));
}
function avis(){
  let note = 0;
  const v = feuille('<h2>' + L().avisQ + '</h2><div class="smileys">' + ['😞', '😐', '🙂', '😍'].map((s, i)=>'<span data-a="note" data-v="' + (i + 1) + '">' + s + '</span>').join('') + '</div><textarea id="a-mot" rows="3" placeholder="' + esc(L().avisMot) + '"></textarea><button class="r g" style="width:100%;margin-top:12px" data-a="envoyerAvis">' + L().envoyerAvis + '</button>');
  v.note = ()=>note; v.setNote = (n)=>{ note = n; v.querySelectorAll('.smileys span').forEach((e, i)=>e.classList.toggle('on', i + 1 === n)); };
}
/* Sortie de la tablette : appui long sur le logo, puis un employé choisit son nom et tape son code */
async function sortie(){
  let acc; try{ acc = await api('accueil'); }catch(e){ return toast(e.message, true); }
  const st = { staff:null, pin:'' };
  const dessin = ()=>'<h2>' + L().sortir + '</h2>' + (!st.staff ? '<div class="choix">' + acc.staff.map(s=>'<span data-a="sStaff" data-v="' + esc(s.id) + '">' + esc(s.nom) + '</span>').join('') + '</div>'
    : '<p>' + esc(acc.staff.find(s=>s.id === st.staff).nom) + ' · ' + L().code + '</p><div style="font-size:30px;letter-spacing:10px;text-align:center">' + '•'.repeat(st.pin.length) + '&nbsp;</div><div class="pave">' + [1, 2, 3, 4, 5, 6, 7, 8, 9, '⌫', 0, '✓'].map(k=>'<button data-a="sPin" data-v="' + k + '"' + (k === '✓' ? ' class="r"' : '') + '>' + k + '</button>').join('') + '</div>');
  const v = feuille(dessin()); v.st = st; v.redessiner = ()=>{ v.firstChild.innerHTML = dessin(); };
}

/* ---------- actions ---------- */
const A = {
  langue(l){ S.langue = l; ls.set('langueClient', l); rendre(); },
  recharger(){ S.err = null; charger(); },
  cat(c){ S.cat = c; rendre(); window.scrollTo(0, 0); },
  vue(v){ S.vue = v; rendre(); window.scrollTo(0, 0); if(v === 'suivi') majSuivi(); },
  plat(id){ fichePlat(id); },
  fChoix(x){ const [gi, ci] = x.split('|').map(Number); voile.sel.choix[gi] = ci; voile.redessiner(); },
  oChoix(x){ const [gi, ci] = x.split('|').map(Number); const g = voile.a.options[gi], l = voile.sel.opts[gi]; const k = l.indexOf(ci);
    if(k >= 0) l.splice(k, 1); else if(g.multi) l.push(ci); else { l.length = 0; l.push(ci); } voile.redessiner(); },
  fQte(d){ voile.sel.qte = Math.max(1, Math.min(20, voile.sel.qte + Number(d))); voile.redessiner(); },
  fAjouter(){
    const a = voile.a, sel = voile.sel; sel.note = ($('#f-note') || {}).value || '';
    const manque = a.options.find((g, gi)=>g.oblig && !sel.opts[gi].length); if(manque) return toast(manque.titre + ' : ' + L().obligatoire, true);
    const detail = a.formule.filter(g=>g.choix.length > 1).map((g, gi)=>g.choix[sel.choix[a.formule.indexOf(g)]].n).concat(a.options.flatMap((g, gi)=>sel.opts[gi].map(i=>g.choix[i].n))).concat(sel.note ? [sel.note] : []).join(' · ');
    S.panier.push({ art:a.id, nom:nomDe(a), qte:sel.qte, opts:sel.opts, choix:sel.choix, note:sel.note, prix:voile.prix(), detail });
    fermerFeuille(); rendre(); toast('✓ ' + nomDe(a));
  },
  voirPanier(){ voirPanier(); },
  pQte(x){ const [i, d] = x.split('|').map(Number); S.panier[i].qte += d; if(S.panier[i].qte <= 0) S.panier.splice(i, 1); rendre(); voirPanier(); },
  async commander(){
    const btn = voile && voile.querySelector('[data-a="commander"]'); if(btn) btn.disabled = true;
    try{
      const r = await api('client/commander', Object.assign(ident(), { items:S.panier.map(p=>({ art:p.art, qte:p.qte, opts:p.opts, choix:p.choix, note:p.note })), allergie:($('#p-allergie') || {}).value || '' }));
      S.panier = []; S.suivi = r; fermerFeuille();
      const attente = r.cmd && r.cmd.lignes.some(l=>l.etat === 'attente');
      S.vue = 'suivi'; rendre(); toast(attente ? L().attenteVal : L().envoye);
    }catch(e){ toast(e.message, true); if(btn) btn.disabled = false; charger(); }
  },
  async appel(r){ try{ await api('client/appel', Object.assign(ident(), { raison:r })); toast(r === 'addition' ? L().additionDemandee : L().appele); }catch(e){ toast(e.message, true); } },
  avis(){ avis(); },
  note(n){ voile.setNote(Number(n)); },
  async envoyerAvis(){ const n = voile.note(); if(!n) return; try{ await api('client/avis', Object.assign(ident(), { note:n, mot:($('#a-mot') || {}).value || '' })); fermerFeuille(); toast(L().merci); majSuivi(); }catch(e){ toast(e.message, true); } },
  sStaff(id){ voile.st.staff = id; voile.redessiner(); },
  async sPin(k){
    const st = voile.st;
    if(k === '⌫') st.pin = st.pin.slice(0, -1); else if(k === '✓'){
      try{ await api('client/sortir', { staff:st.staff, pin:st.pin, jeton:S.jeton }); ls.set('jetonTablette', ''); location.href = '/'; }catch(e){ st.pin = ''; toast(e.message, true); }
    } else if(st.pin.length < 6) st.pin += k;
    voile.redessiner();
  }
};
document.addEventListener('click', (e)=>{ S.dernierMvt = Date.now(); const el = e.target.closest('[data-a]'); if(!el || !el.dataset.a) return; const f = A[el.dataset.a]; if(f) f(el.dataset.v, el); });
/* appui long (3 s) sur le logo = sortie du mode tablette */
let tLogo = null;
document.addEventListener('pointerdown', (e)=>{ if(S.jeton && e.target.closest('[data-a="logo"]')) tLogo = setTimeout(sortie, 3000); });
document.addEventListener('pointerup', ()=>clearTimeout(tLogo));

/* ---------- données ---------- */
async function charger(){
  try{ S.menu = await api('client/menu'); S.err = null; }catch(e){ S.err = e.message; }
  await majSuivi(); rendre();
}
async function majSuivi(){
  try{ S.suivi = await api('client/suivi', ident()); S.err = null; }catch(e){ if(/reconnue/.test(e.message)) S.err = L().introuvable; }
  if(S.vue === 'suivi' && !voile) rendre();
}
setInterval(majSuivi, 10000);
setInterval(async ()=>{ try{ const m = await api('client/menu'); const avant = JSON.stringify(S.menu); S.menu = m; if(!voile && avant !== JSON.stringify(m) && S.vue === 'carte') rendre(); }catch(e){} }, 30000);
/* Tablette : après 3 min sans toucher, panier vide → retour au choix de la langue pour le client suivant */
setInterval(()=>{ if(S.jeton && !S.panier.length && !voile && S.langue && Date.now() - S.dernierMvt > 180000 && !(S.suivi && S.suivi.cmd && S.suivi.cmd.statut === 'ouverte')){ S.langue = ''; ls.set('langueClient', ''); rendre(); } }, 30000);

rendre(); charger();
})();
