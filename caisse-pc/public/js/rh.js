'use strict';
/* RH : une seule liste d'employés, tenue par le gérant (seul administrateur).
   Fiche de chaque employé : 👤 identité · 🔐 accès (code, rôle, poste, droits) · 💰 paie (salaire, transport → calcul selon le pointage) · ✅ tâches et check-list de début de service.
   Lot 7 : la paie de l'ancienne application (Pointage et paie) est seulement LUE ici ; la fiche de la caisse n'y écrit plus rien. */
const NATIF_G = {
  rhEmployes:{ rendre:()=>rendreRhEmployes() },
  rhAcces:{ rendre:()=>rendreRhAcces() }
};
const RH_CHAMPS = [['prenom', 'Prénom'], ['nomFamille', 'Nom de famille'], ['naissance', 'Date de naissance', 'date'], ['lieuNaissance', 'Lieu de naissance'], ['adresse', 'Adresse'],
  ['cni', 'N° carte d\'identité'], ['nss', 'N° sécurité sociale'], ['embauche', 'Date d\'embauche', 'date'], ['contrat', 'Contrat'], ['finContrat', 'Fin du contrat', 'date'],
  ['situation', 'Situation familiale'], ['urgenceNom', 'Personne à prévenir'], ['urgenceTel', 'Son téléphone', 'tel'], ['rib', 'RIP / compte CCP'], ['notes', 'Notes']];
const RH_CONTRATS = ['', 'CDI', 'CDD', 'Essai', 'Saisonnier', 'Stage', 'Sans contrat'];

function rhListe(){
  const ui = S.ui;
  if(!ui.rhL && !ui.rhCharge){ ui.rhCharge = true; api('rh/liste', {}).then(l=>{ ui.rhL = l; ui.rhCharge = false; rendre(); }).catch(e=>{ ui.rhCharge = false; toast(e.message, true); }); }
  return ui.rhL;
}
const rhAge = (d)=>{ if(!d) return ''; const n = new Date(d), a = new Date(); let x = a.getFullYear() - n.getFullYear(); if(a < new Date(a.getFullYear(), n.getMonth(), n.getDate())) x--; return isNaN(x) ? '' : x + ' ' + T('ans'); };
const rhNomComplet = (s)=>{ const f = s.fiche || {}; return (f.prenom || f.nomFamille) ? [f.prenom, f.nomFamille].filter(Boolean).join(' ') : s.nom; };
function rendreRhEmployes(){
  const l = rhListe(); if(!l) return '<div class="vide">' + T('Chargement…') + '</div>';
  const fin = l.filter(s=>s.actif && s.fiche.finContrat && (Date.parse(s.fiche.finContrat) - Date.now()) < 30 * 86400000);
  return (fin.length ? '<div class="bloc" style="border:2px solid var(--orange)"><b>⚠ ' + T('Contrats qui finissent bientôt') + '</b>' + fin.map(s=>'<div class="mut">' + esc(rhNomComplet(s)) + ' · ' + jourFr(s.fiche.finContrat) + '</div>').join('') + '</div>' : '') +
    '<div class="bloc"><div class="lig"><p class="titre" style="margin:0">👥 ' + T('Liste des employés') + ' (' + l.filter(s=>s.actif).length + ')</p><button class="btn r sm" data-a="rhNouveau">+ ' + T('Employé') + '</button></div>' +
    '<table><tr><th>' + T('Nom') + '</th><th>' + T('Poste') + '</th><th class="masque-tel">' + T('Code pointeuse') + '</th><th class="masque-tel">' + T('Téléphone') + '</th><th class="masque-tel">' + T('Naissance') + '</th><th class="masque-tel">' + T('Début de service') + '</th><th></th></tr>' +
    l.map(s=>'<tr style="cursor:pointer;' + (s.actif ? '' : 'opacity:.5') + '" data-a="rhFiche" data-v="' + s.id + '"><td><b>' + esc(rhNomComplet(s)) + '</b>' + (rhNomComplet(s) !== s.nom ? '<div class="mut">' + T('Connexion') + ' : ' + esc(s.nom) + '</div>' : '') + '</td>' +
      '<td>' + roleNom(s.role) + (s.poste ? ' · ' + esc(nomPoste(s.poste)) : '') + '</td><td class="masque-tel">' + esc(s.gest.empCode || '—') + '</td><td class="masque-tel">' + esc(s.tel || '') + '</td>' +
      '<td class="masque-tel">' + (s.fiche.naissance ? jourFr(s.fiche.naissance) + ' <span class="mut">' + rhAge(s.fiche.naissance) + '</span>' : '—') + '</td>' +
      '<td class="masque-tel">' + (!s.checklist.length ? '<span class="mut">—</span>' : s.checklistJour ? (s.checklistJour.complet ? '<span class="tag v">✓ ' + hhmm(s.checklistJour.le) + '</span>' : '<span class="tag o">' + T('incomplète') + '</span>') : '<span class="mut">' + T('pas encore') + '</span>') + '</td>' +
      '<td class="d">›</td></tr>').join('') + '</table></div>';
}
function rendreRhAcces(){
  const l = rhListe(); if(!l) return '<div class="vide">' + T('Chargement…') + '</div>';
  return '<div class="bloc"><p class="titre">🔐 ' + T('Autorisations d\'accès') + '</p><p class="mut">' + T('Chaque employé se connecte avec son nom et son code d\'accès personnel. Le gérant est le seul administrateur ; il donne à chacun le rôle, le poste et les droits utiles.') + '</p>' +
    '<table><tr><th>' + T('Employé') + '</th><th>' + T('Rôle') + '</th><th class="masque-tel">' + T('Droits en plus / en moins') + '</th><th class="masque-tel">' + T('Gestion') + '</th><th class="masque-tel">' + T('Dernière connexion') + '</th><th></th></tr>' +
    l.map(s=>{ const plus = Object.entries(s.droits || {}).map(([k, v])=>(v ? '+' : '−') + T((S.ref.DROITS || {})[k] || k)); const g = GEST_DROITS_UI.filter(([k])=>s.gest[k]).map(([, t])=>T(t));
      return '<tr style="' + (s.actif ? '' : 'opacity:.5') + '"><td><b>' + esc(s.nom) + '</b>' + (s.pinProvisoire ? ' <span class="tag o">' + T('code provisoire') + '</span>' : '') + (s.actif ? '' : ' <span class="tag">' + T('désactivé') + '</span>') + '</td><td>' + roleNom(s.role) + (s.poste ? ' · ' + esc(nomPoste(s.poste)) : '') + '</td>' +
        '<td class="masque-tel mut" style="font-size:12px">' + (s.role === 'admin' ? T('tous') : esc(plus.join(', ') || '—')) + '</td><td class="masque-tel mut" style="font-size:12px">' + (s.role === 'admin' ? T('tout') : esc(g.join(', ') || '—')) + '</td>' +
        '<td class="masque-tel mut">' + (s.vuLe ? jourFr(s.vuLe.slice(0, 10)) + ' ' + hhmm(s.vuLe) : '—') + '</td><td class="d"><button class="btn c sm" data-a="rhAccesModifier" data-v="' + s.id + '">✎</button></td></tr>'; }).join('') + '</table></div>';
}

/* ---------- fiche de l'employé ---------- */
const mRh = ()=>PILE.find(x=>x.rh);
function rhFicheDessin(ui){
  const s = ui.s, f = s.fiche, o = ui.onglet;
  const ong = [['id', '👤 ' + T('Identité')], ['acces', '🔐 ' + T('Accès')], ['paie', '💰 ' + T('Paie')]].concat(s.id ? [['avances', '💵 ' + T('Avances')]] : []).concat([['taches', '✅ ' + T('Tâches')]]);
  let corps = '';
  if(o === 'id'){
    corps = '<div class="form2">' + champ('rh-nom', T('Nom affiché (connexion)'), s.nom) + champ('rh-tel', T('Téléphone'), s.tel) +
      RH_CHAMPS.map(([k, t, ty])=>k === 'contrat' ? champ('rh-f-' + k, T(t), f[k] || '', { select:RH_CONTRATS.map(c=>[c, c ? T(c) : '—']) }) : k === 'notes' ? '' : champ('rh-f-' + k, T(t), f[k] || '', { type:ty })).join('') +
      champ('rh-emp', T('Code pointeuse'), s.gest.empCode || '', { type:'number' }) + '</div>' +
      '<label class="l">' + T('Notes') + '</label><textarea id="rh-f-notes" rows="3" style="width:100%">' + esc(f.notes || '') + '</textarea>' +
      (f.naissance ? '<p class="mut">' + T('Âge') + ' : ' + rhAge(f.naissance) + '</p>' : '');
  } else if(o === 'acces'){
    corps = '<div class="ligne-chk"><span class="f1">' + T('Rôle') + '</span><b>' + roleNom(s.role) + (s.poste ? ' · ' + esc(nomPoste(s.poste)) : '') + '</b></div>' +
      '<div class="ligne-chk"><span class="f1">' + T('Code d\'accès') + '</span><b>' + (s.id ? (s.pinProvisoire ? T('provisoire (à changer par l\'employé)') : T('personnel')) : '—') + '</b></div>' +
      '<div class="ligne-chk"><span class="f1">' + T('Langue de l\'application') + '</span><b>' + esc((S.ref.LANGUES || {})[s.langue] || s.langue) + '</b></div>' +
      '<div class="ligne-chk"><span class="f1">' + T('Actif (peut se connecter)') + '</span><b>' + (s.actif ? T('Oui') : T('Non')) + '</b></div>' +
      (s.id ? '<button class="btn n" style="margin-top:10px" data-a="rhAccesModifier" data-v="' + s.id + '">🔐 ' + T('Modifier le code, le rôle, le poste et les droits') + '</button>' : '<p class="mut">' + T('Enregistrez d\'abord la fiche, puis donnez-lui son code et ses droits.') + '</p>');
  } else if(o === 'paie'){
    const p = ui.paie, code = s.gest.empCode;
    corps = !code ? '<p class="mut">' + T('Indiquez d\'abord le code pointeuse dans Identité : la paie est calculée d\'après les pointages de ce code.') + '</p>'
      : p === undefined ? '<div class="vide">' + T('Chargement…') + '</div>'
      : p === null ? '<p class="mut">' + T('La paie est enregistrée dans la gestion (internet). Ouvrez une fois RH › Paie et pointage pour relier la gestion, puis revenez ici.') + '</p><button class="btn c" data-a="rhAllerPaie">💰 ' + T('Paie et pointage') + '</button>'
      : '<div class="ligne-chk"><span class="f1">' + T('Mode de salaire') + '</span><b>' + (p.payMode === 'daily' ? T('DA / jour travaillé') : T('DA / heure')) + '</b></div>' +
        '<div class="ligne-chk"><span class="f1">' + (p.payMode === 'daily' ? T('Salaire par jour (DA)') : T('Salaire horaire (DA)')) + '</span><b>' + esc(p.rate || '—') + '</b></div>' +
        '<div class="ligne-chk"><span class="f1">' + T('Prime de transport par jour (DA)') + '</span><b>' + ((p.transport || {}).enabled ? esc((p.transport || {}).amount) : '—') + '</b></div>' +
        '<p class="mut">' + T('Lecture seule : la fiche de la caisse n\'écrit rien dans Pointage et paie. Le salaire se change dans Paie et pointage, où se fait aussi le calcul avec la clôture de la période.') + '</p>' +
        '<button class="btn c sm" data-a="rhAllerPaie">💰 ' + T('Voir sa paie et ses pointages') + '</button>';
  } else if(o === 'avances'){
    const a = ui.avances;
    corps = a === undefined ? '<div class="vide">' + T('Chargement…') + '</div>'
      : '<p class="mut">' + T('Avances prises dans le tiroir de la caisse, rattachées à cet employé. Pendant l\'essai, notez-les aussi dans l\'ancienne paie : elles seront déduites automatiquement quand la paie sera dans la caisse.') + '</p>' +
        (a.liste.length ? '<table style="width:100%"><tr><th>' + T('Date') + '</th><th>' + T('Montant') + '</th><th>' + T('Accord') + '</th><th>' + T('Remarque') + '</th></tr>' +
          a.liste.map(x=>'<tr><td class="mut">' + jourFr(x.jour) + ' ' + hhmm(x.le) + '</td><td class="d">' + money(x.montant) + '</td><td>' + esc(x.accord) + '</td><td>' + esc(x.motif || '') + '</td></tr>').join('') +
          '<tr><td><b>' + T('Total') + '</b></td><td class="d"><b>' + money(a.total) + '</b></td><td></td><td></td></tr></table>'
        : '<p class="mut">' + T('Aucune avance') + '</p>');
  } else {
    corps = '<label class="l">' + T('Ses tâches (une par ligne)') + '</label><textarea id="rh-taches" rows="6" style="width:100%" placeholder="' + attr(T('ex. : nettoyer la vitrine réfrigérée')) + '">' + esc(s.taches.join('\n')) + '</textarea>' +
      '<label class="l" style="margin-top:10px">' + T('Check-list de début de service (une par ligne)') + '</label><textarea id="rh-chk" rows="6" style="width:100%" placeholder="' + attr(T('ex. : tenue propre et charlotte')) + '">' + esc(s.checklist.join('\n')) + '</textarea>' +
      '<p class="mut">' + T('À sa première connexion du jour, l\'employé coche sa check-list avant de commencer. Vous voyez le résultat dans la liste des employés.') + '</p>' +
      (s.checklistJour ? '<div class="bloc"><b>' + T('Aujourd\'hui') + ' · ' + hhmm(s.checklistJour.le) + '</b>' + s.checklistJour.faits.map(x=>'<div>' + (x.ok ? '✅' : '❌') + ' ' + esc(x.t) + '</div>').join('') + (s.checklistJour.note ? '<div class="mut">' + esc(s.checklistJour.note) + '</div>' : '') + '</div>' : '');
  }
  return entete('👤 ' + (s.id ? esc(rhNomComplet(s)) : T('Nouvel employé')), s.id ? roleNom(s.role) + (s.gest.empCode ? ' · ' + T('code pointeuse') + ' ' + esc(s.gest.empCode) : '') : '') +
    '<div class="mb"><div class="cats" style="margin-bottom:10px">' + ong.map(([k, t])=>'<span class="cat ' + (o === k ? 'on' : '') + '" data-a="rhOnglet" data-v="' + k + '">' + t + '</span>').join('') + '</div>' + corps + '</div>' +
    '<div class="mf"><button class="btn c g" data-a="fermer">' + T('Fermer') + '</button><button class="btn r g f1" data-a="rhEnregistrer">' + T('Enregistrer') + '</button></div>';
}
function rhLire(ui){
  const s = ui.s;
  if($('#rh-nom')){ s.nom = v('rh-nom'); s.tel = v('rh-tel'); const f = {}; for(const [k] of RH_CHAMPS){ const x = v('rh-f-' + k); if(x !== undefined) f[k] = x; } s.fiche = Object.assign({}, s.fiche, f); s.gest = Object.assign({}, s.gest, { empCode:v('rh-emp') }); }
  if($('#rh-taches')){ s.taches = v('rh-taches').split('\n').map(x=>x.trim()).filter(Boolean); s.checklist = v('rh-chk').split('\n').map(x=>x.trim()).filter(Boolean); }
}
/* Firebase de la gestion intégrée (même origine) : null si elle n'est pas encore ouverte et connectée */
function rhGestionDb(){
  try{ const f = cadresG[cleCadre()]; const w = f && f.contentWindow; if(w && w.eval('typeof db !== "undefined" && typeof session !== "undefined" && !!session')) return w.eval('db'); }catch(e){}
  return null;
}
async function rhChargerPaie(ui){
  const code = ui.s.gest.empCode; if(!code){ ui.paie = undefined; return; }
  const db = rhGestionDb(); if(!db){ ui.paie = null; return; }
  try{ const d = await db.collection('pointage_salaires').doc('employes').get(); ui.paie = ((d.exists && d.data().emp) || {})[code] || {}; }
  catch(e){ ui.paie = null; toast(T('Paie') + ' : ' + (e.code === 'permission-denied' ? T('accès refusé (droit Pointage)') : e.message), true); }
}
A.rhNouveau = ()=>A.rhFiche(null);
A.rhFiche = (id)=>{
  const s0 = id ? JSON.parse(JSON.stringify((S.ui.rhL || []).find(x=>x.id === id))) : { nom:'', tel:'', role:'serveur', langue:'fr', actif:true, droits:{}, gest:{}, fiche:{}, taches:[], checklist:[] };
  const ui = { s:s0, onglet:'id', paie:undefined };
  const m = ouvrir(rhFicheDessin(ui), 'large'); m.rh = ui;
  m.redessiner = ()=>{ rhLire(ui); majModale(rhFicheDessin(ui), m); };
};
Object.assign(A, {
  async rhOnglet(o){
    const m = mRh(); if(!m) return; m.redessiner(); m.rh.onglet = o; majModale(rhFicheDessin(m.rh), m);
    if(o === 'paie' && m.rh.paie === undefined){ await rhChargerPaie(m.rh); if(mRh() === m) majModale(rhFicheDessin(m.rh), m); }
    if(o === 'avances' && m.rh.avances === undefined){ try{ m.rh.avances = await api('rh/avances', { staffId:m.rh.s.id }); }catch(e){ m.rh.avances = { liste:[], total:0 }; toast(e.message, true); } if(mRh() === m) majModale(rhFicheDessin(m.rh), m); }
  },
  async rhEnregistrer(){
    const m = mRh(); if(!m) return; rhLire(m.rh); const s = m.rh.s;
    if(!s.nom.trim()) return toast(T('Nom obligatoire'), true);
    let id = s.id;
    if(!id){
      // nouvel employé : son code d'accès provisoire est demandé tout de suite
      const pin = await demanderTexte(T('Code d\'accès provisoire (4 à 6 chiffres)'), { type:'number', placeholder:'••••' }); if(!pin) return;
      const r = await act('gestion/staff', { nom:s.nom, tel:s.tel, role:'serveur', langue:'fr', actif:true, gest:s.gest, fiche:s.fiche, taches:s.taches, checklist:s.checklist, pin }); if(!r) return;
      id = r.id;
    } else {
      const r = await act('gestion/staff', { id, nom:s.nom, tel:s.tel, role:s.role, poste:s.poste, langue:s.langue, actif:s.actif, formation:s.formation, droits:s.droits, remiseMax:s.remiseMax, gest:s.gest, fiche:s.fiche, taches:s.taches, checklist:s.checklist }); if(!r) return;
    }
    // lot 7 : la fiche de la caisse n'écrit plus rien dans le Pointage de l'ancienne application
    toast(T('Fiche enregistrée')); S.ui.rhL = null; S.ui.staffL = null; fermer();
    if(!s.id){ await new Promise(r=>setTimeout(r, 50)); const l = await api('rh/liste', {}); S.ui.rhL = l; A.rhFiche(id); A.rhOnglet('acces'); } else rendre();
  },
  rhAccesModifier(id){ S.ui.staffL = S.ui.rhL; A.gStaff(id); },
  rhAllerPaie(){ fermerTout(); S.ui.gOnglet = 'pointage'; rendre(); }
});

/* ---------- check-list de début de service et tâches (employé) ---------- */
async function checklistDebut(){
  if(!S.moi || !(S.moi.checklist || []).length || S.moi.checklistFaite) return;
  await new Promise((ok)=>{
    const l = S.moi.checklist;
    ouvrir(entete('✅ ' + T('Check-list de début de service'), T('Cochez chaque point avant de commencer')) + '<div class="mb">' +
      l.map((t, i)=>'<label class="ligne-chk" style="font-size:17px;padding:10px 0"><input type="checkbox" id="ck-' + i + '" style="width:24px;height:24px"><span class="f1">' + esc(t) + '</span></label>').join('') +
      ((S.moi.taches || []).length ? '<p class="titre" style="margin-top:12px">📋 ' + T('Mes tâches') + '</p>' + S.moi.taches.map(t=>'<div>• ' + esc(t) + '</div>').join('') : '') +
      '<label class="l" style="margin-top:12px">' + T('Remarque (facultatif)') + '</label><input id="ck-note"></div>' +
      '<div class="mf"><button class="btn v g f1" data-a="checklistOk">' + T('Je commence mon service') + '</button></div>', '', { bloque:true, fin:()=>ok() });
  });
}
A.checklistOk = async ()=>{
  const faits = (S.moi.checklist || []).map((_, i)=>!!v('ck-' + i));
  if(faits.some(x=>!x) && !await confirmer(T('Des points ne sont pas cochés. Le gérant sera prévenu. Continuer ?'))) return;
  try{ await api('rh/checklist', { faits, note:v('ck-note') }); S.moi.checklistFaite = true; fermer(); }catch(e){ toast(e.message, true); }
};
A.mesTaches = ()=>ouvrir(entete('📋 ' + T('Mes tâches')) + '<div class="mb">' + ((S.moi.taches || []).map(t=>'<div class="ligne-chk" style="font-size:16px">• ' + esc(t) + '</div>').join('') || '<p class="mut">' + T('Aucune tâche') + '</p>') +
  ((S.moi.checklist || []).length ? '<p class="titre" style="margin-top:12px">✅ ' + T('Check-list de début de service') + '</p>' + S.moi.checklist.map(t=>'<div class="mut">• ' + esc(t) + '</div>').join('') : '') + '</div>');
