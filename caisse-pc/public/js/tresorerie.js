'use strict';
/* 💰 Argent — lot 8 : un seul registre de l'argent, tenu par le PC de caisse.
   - Pour chacun : les remises d'argent à confirmer (comptées à l'aveugle, avec son code) et les avances qui lui sont confiées (tickets avec photo).
   - Pour le responsable qui garde le fonds : dépense du fonds, remise au gérant, avance confiée (il ne voit pas le solde de son fonds).
   - Pour le gérant (bloc « Trésorerie ») : soldes, argent en transit, compte du gérant, avances confiées, mouvements « de → vers »,
     apport, retrait, sortie avec son origine, dépôt, solde de départ, correction par opération inverse, réglages. */

const cleUnique = ()=>Date.now().toString(36) + Math.random().toString(36).slice(2, 8);   // même opération renvoyée deux fois = comptée une fois
/* choisir parmi quelques possibilités (boutons) */
function choisirParmi(titre, options, sous){
  return new Promise((ok)=>{
    ouvrir(entete(titre, sous) + '<div class="mb"><div class="choix">' + options.map(([v, t, d])=>'<div class="ch" data-a="parmiChoisi" data-v="' + attr(v) + '">' + t + (d ? ' <span>' + esc(d) + '</span>' : '') + '</div>').join('') + '</div></div>',
      '', { fin:(v)=>ok(v || null) });
  });
}
/* prendre la photo d'un ticket, d'une facture ou d'un bordereau (réduite avant l'envoi) */
function demanderPhoto(titre, facultative){
  return new Promise((ok)=>{
    ouvrir(entete('📷 ' + titre, facultative ? T('Facultatif') : T('Obligatoire')) + '<div class="mb"><input type="file" accept="image/*" capture="environment" data-c="photoChoisie" style="width:100%"></div>' +
      '<div class="mf"><button class="btn c g" data-a="fermer">' + T('Annuler') + '</button>' + (facultative ? '<button class="btn c g f1" data-a="sansPhoto">' + T('Sans photo') + '</button>' : '') + '</div>',
      '', { fin:(v)=>ok(v == null ? null : v) });
  });
}
const nomCompteA = (k)=>T((S.ref.COMPTES || {})[k] || k);

VUES.tresorerie = {
  ic:'💰', t:'Argent',
  montre:()=>!!S.moi && (voit('tresorerie') || ['responsable', 'epouse'].includes(S.moi.role) || !!(S.moi.argent && (S.moi.argent.remises || S.moi.argent.avances))),
  badge:()=>(S.moi.argent || {}).remises || 0,
  rendre(){
    const ui = S.ui;
    if(!ui.argentCharge){
      ui.argentCharge = true;
      Promise.all([api('argent/moi'), voit('tresorerie') ? api('argent/tresorerie') : null]).then(([mien, tr])=>{
        ui.mien = mien; ui.tr = tr; S.moi.argent = { remises:mien.remises.length, avances:mien.avances.length }; rendre();
      }).catch(e=>toast(e.message, true));
    }
    const mien = ui.mien, tr = ui.tr;
    if(!mien) return '<div class="vide">' + T('Chargement…') + '</div>';
    let h = '<div class="col scroll" style="flex:1;min-width:0" data-scroll="argent">';
    // remises à confirmer
    if(mien.remises.length) h += '<div class="bloc"><p class="titre">📥 ' + T('Argent à confirmer') + '</p><div class="mut">' + T('Comptez l\'argent reçu, puis confirmez avec votre code.') + '</div>' +
      mien.remises.map(r=>'<div class="lig" style="padding:8px 0"><span><b>' + esc(r.par) + '</b> · ' + esc(r.de) + (r.livreur ? ' · 🛵 ' + esc(r.livreur) : '') + '<div class="mut">' + jourFr(r.le.slice(0, 10)) + ' ' + hhmm(r.le) + (r.motif ? ' · ' + esc(r.motif) : '') + (r.pour !== S.moi.nom ? ' · ' + T('pour') + ' ' + esc(r.pour) : '') + '</div></span>' +
        '<button class="btn n" data-a="argConfirmer" data-v="' + attr(r.id) + '">' + (r.justifier ? T('Justifier l\'écart') : T('Confirmer')) + '</button></div>').join('') + '</div>';
    // avances confiées à moi
    for(const a of mien.avances) h += '<div class="bloc"><p class="titre">🛒 ' + T('Avance qui vous est confiée') + '</p><div class="lig"><span>' + T('Remis par') + ' ' + esc(a.par) + ' · ' + jourFr(a.le.slice(0, 10)) + '<div class="mut">' + T('À fermer avant') + ' ' + jourFr(a.limite.slice(0, 10)) + ' ' + hhmm(a.limite) + '</div></span><b class="gros">' + money(a.remis) + '</b></div>' +
      a.tickets.map(t=>'<div class="lig mut"><span>🧾 ' + esc(t.fournisseur || t.motif) + '</span><span>' + money(t.montant) + '</span></div>').join('') +
      '<div class="lig"><span>' + T('Reste à rendre') + '</span><b>' + money(a.reste) + '</b></div><button class="btn r" style="margin-top:8px" data-a="argTicket" data-v="' + attr(a.id) + '">+ ' + T('Ticket (photo)') + '</button></div>';
    // responsable qui garde le fonds
    if(mien.tientFonds) h += '<div class="bloc"><p class="titre">👛 ' + T('Mon fonds de roulement') + '</p><div class="mut">' + T('Le solde du fonds est vu par le gérant seul ; il est contrôlé par un comptage.') + '</div><div class="grille" style="grid-template-columns:1fr 1fr;margin-top:8px">' +
      '<button class="btn c g" data-a="argSortie" data-v="fonds">💸 ' + T('Dépense du fonds') + '</button><button class="btn c g" data-a="argRemiseFonds">📤 ' + T('Remettre au gérant') + '</button>' +
      '<button class="btn c g" data-a="argConfier" data-v="fonds">🛒 ' + T('Confier une avance') + '</button></div></div>';
    if(!mien.remises.length && !mien.avances.length && !mien.tientFonds && !tr) h += '<div class="vide">' + T('Rien à faire pour le moment') + '</div>';
    if(tr) h += rendreTresorerie(tr);
    return h + '</div>';
  }
};

function rendreTresorerie(tr){
  const carte = (t, v, d, cls)=>'<div class="bloc" style="margin:0"><div class="mut">' + esc(t) + '</div><div class="gros ' + (cls || '') + '">' + money(v) + '</div>' + (d ? '<div class="mut">' + d + '</div>' : '') + '</div>';
  let h = '<div class="bloc"><div class="lig"><p class="titre">🏦 ' + T('Trésorerie') + '</p><button class="btn c sm" data-a="argRecharger">↻</button></div><div class="grille" style="grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px">' +
    tr.tiroirs.map(t=>carte(nomCaisse(t.id), t.attendu, T('espèces attendues') + (t.compte ? ' · ' + T('compté') : ''))).join('') +
    tr.comptes.map(c=>carte(nomCompteA(c.id), c.solde, c.id === 'fonds' && tr.reglages.responsableNom ? esc(tr.reglages.responsableNom) : '')).join('') +
    carte(T('Argent en transit'), tr.enTransit, tr.transit.length + ' ' + T('remise(s)')) +
    carte(T('Le restaurant doit au gérant'), tr.doitAuGerant, T('apports − retraits'), tr.doitAuGerant < 0 ? 'r' : '') +
    (tr.ecarts ? carte(T('Écarts'), tr.ecarts, T('manques aux remises et avances')) : '') + '</div>' +
    '<div class="grille" style="grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px;margin-top:10px">' +
    '<button class="btn c g" data-a="argApport">➕ ' + T('Apport du gérant') + '</button><button class="btn c g" data-a="argRetrait">➖ ' + T('Retrait du gérant') + '</button>' +
    '<button class="btn c g" data-a="argSortie">💸 ' + T('Sortie d\'argent') + '</button><button class="btn c g" data-a="argDepot">🏦 ' + T('Dépôt à la banque') + '</button>' +
    '<button class="btn c g" data-a="argConfier">🛒 ' + T('Confier une avance') + '</button><button class="btn c g" data-a="argDepart">🏁 ' + T('Solde de départ') + '</button>' +
    '<button class="btn c g" data-a="argReglages">⚙️ ' + T('Réglages') + '</button></div></div>';
  if(tr.transit.length) h += '<div class="bloc"><p class="titre">🚚 ' + T('En transit') + '</p>' + tr.transit.map(r=>'<div class="lig"><span>' + esc(r.par) + ' → <b>' + esc(r.pour) + '</b> · ' + esc(r.de) + (r.livreur ? ' · 🛵 ' + esc(r.livreur) : '') + '<div class="mut">' + jourFr(r.le.slice(0, 10)) + ' ' + hhmm(r.le) + (r.recuNote ? ' · ' + T('écart à justifier') : '') + '</div></span><b>' + money(r.montant) + '</b></div>').join('') + '</div>';
  if(tr.avances.length) h += '<div class="bloc"><p class="titre">🛒 ' + T('Avances confiées') + '</p>' + tr.avances.map(a=>'<div class="lig"><span><b>' + esc(a.nom) + '</b> · ' + money(a.remis) + (a.enRetard ? ' <span class="tag r">' + T('délai dépassé') + '</span>' : '') + '<div class="mut">' + T('Reste') + ' ' + moneyTxt(a.reste) + '</div></span><span><button class="btn c sm" data-a="argMonnaie" data-v="' + attr(a.id) + '">' + T('Monnaie rendue') + '</button> <button class="btn c sm" data-a="argFermer" data-v="' + attr(a.id) + '">' + T('Fermer') + '</button></span></div>').join('') + '</div>';
  h += '<div class="bloc"><p class="titre">📒 ' + T('Mouvements') + ' <span class="mut">(' + T('rien n\'est jamais effacé') + ')</span></p><table><tr><th>' + T('Date') + '</th><th>' + T('De → vers') + '</th><th>' + T('Quoi') + '</th><th class="d">' + T('Montant') + '</th><th></th></tr>' +
    tr.mouvements.map(m=>'<tr><td>' + jourFr(m.jour) + ' ' + hhmm(m.le) + '</td><td>' + esc(T(m.deNom)) + ' → ' + esc(T(m.versNom)) + '</td><td>' + esc(T((S.ref.TYPES_ARGENT || {})[m.type] || m.type)) + (m.motif ? '<div class="mut">' + esc(m.motif) + '</div>' : '') +
      '<div class="mut">' + esc(m.par) + (m.accord ? ' · ' + T('accord') + ' ' + esc(m.accord) : '') + (m.photo ? ' · <a href="#" data-a="argPhoto" data-v="' + attr(m.photo) + '">📷</a>' : '') + '</div></td><td class="d"><b>' + money(m.montant) + '</b></td><td class="d">' +
      (m.corrige ? '<span class="tag">' + T('corrigé') + '</span>' : m.inverseDe || m.remise ? '' : '<button class="btn c sm" data-a="argCorriger" data-v="' + attr(m.id) + '">' + T('Corriger') + '</button>') + '</td></tr>').join('') + '</table></div>';
  return h;
}

/* recharger après chaque opération */
async function argAct(route, corps, ok){
  const r = await act(route, corps, ok);
  if(r){ S.ui.argentCharge = false; rendre(); }
  return r;
}
const montantDemande = async (titre)=>{ const v = await demanderTexte(titre, { type:'number', placeholder:'DA' }); return v && num(v) > 0 ? num(v) : null; };

Object.assign(A, {
  parmiChoisi(v){ fermer(v); },
  sansPhoto(){ fermer(''); },
  async photoChoisie(_, el){ const f = el.files && el.files[0]; if(!f) return; try{ fermer(await reduirePhoto(f, 900)); }catch(e){ toast(e.message, true); } },
  argRecharger(){ S.ui.argentCharge = false; rendre(); },
  async argPhoto(id){ try{ const p = await api('argent/photo', { id }); ouvrir(entete('📷') + '<div class="mb" style="text-align:center"><img src="' + attr(p.data) + '" style="max-width:100%"></div>'); }catch(e){ toast(e.message, true); } },
  /* confirmer une remise : compter à l'aveugle, puis son code ; justification si écart */
  async argConfirmer(id){
    const r = ((S.ui.mien || {}).remises || []).find(x=>x.id === id) || {};
    let montant;
    if(!r.justifier){ const v = await demanderTexte(T('Combien avez-vous reçu ?'), { type:'number', placeholder:'DA', sous:T('Comptez les billets') }); if(v == null || v === '') return; montant = num(v); }
    const pin = await demanderTexte(T('Votre code pour confirmer'), { type:'password', placeholder:'••••' }); if(!pin) return;
    try{
      let x = await api('argent/confirmer', { id, montant, pin });
      if(x.justifier){
        const j = await demanderTexte(T('Le montant ne correspond pas : expliquez l\'écart'), { rapides:['Billets manquants', 'Erreur de comptage'], sous:T('Le gérant est prévenu') }); if(!j) return;
        x = await api('argent/confirmer', { id, pin, justification:j });
      }
      toast(T('Remise confirmée')); S.ui.argentCharge = false; rendre();
    }catch(e){ toast(e.message, true); }
  },
  async argTicket(id){
    const montant = await montantDemande(T('Montant du ticket')); if(!montant) return;
    const motif = await demanderTexte(T('Acheté quoi, et où ?'), { rapides:['Légumes', 'Poisson', 'Pain', 'Emballages'] }); if(!motif) return;
    const photo = await demanderPhoto(T('Photo du ticket')); if(!photo) return;
    await argAct('argent/ticket', { id, montant, motif, photo, cle:cleUnique() }, T('Ticket noté'));
  },
  async argMonnaie(id){
    const montant = await montantDemande(T('Monnaie rendue')); if(!montant) return;
    const vers = estGerant() ? await choisirParmi(T('Où va la monnaie ?'), [['gerant', '👤 ' + T('Chez moi (gérant)')], ['fonds', '👛 ' + T('Dans le fonds')], ['tiroir', '🗄 ' + T('Dans le tiroir de cette caisse')]]) : 'tiroir';
    if(!vers) return;
    await argAct('argent/monnaie', { id, montant, vers }, T('Monnaie notée'));
  },
  async argFermer(id){
    const j = await demanderTexte(T('Fermer l\'avance'), { sous:T('S\'il reste de l\'argent, expliquez pourquoi (le manque est noté en écart)'), rapides:['Tout est rendu'] }); if(!j) return;
    await argAct('argent/fermer', { id, justification:j === 'Tout est rendu' ? '' : j }, T('Avance fermée'));
  },
  /* sortie d'argent avec son origine (gérant : toutes ; responsable : son fonds) */
  async argSortie(origineImposee){
    const type = await choisirParmi(T('Qu\'est-ce que c\'est ?'), [['depense', '🧾 ' + T('Dépense')], ['achat', '🛒 ' + T('Achat payé comptant')], ['fournisseur', '🚚 ' + T('Paiement fournisseur')], ['avance', '💵 ' + T('Avance sur salaire')], ['salaire', '💰 ' + T('Salaire')]]); if(!type) return;
    const origine = origineImposee || await choisirParmi(T('D\'où vient l\'argent ?'), [['fonds', '👛 ' + T('Fonds du responsable')], ['banque', '🏦 ' + T('Banque')], ['ccp', '📮 CCP'], ['gerant', '👤 ' + T('Ma poche (apport)')]]); if(!origine) return;
    let staffId;
    if(type === 'avance' || type === 'salaire'){ staffId = await choisirEmploye(T('Quel employé ?')); if(!staffId) return; }
    const montant = await montantDemande(T('Montant')); if(!montant) return;
    const motif = await demanderTexte(T('Pour quoi ? Chez qui ?'), { rapides:type === 'depense' ? ['Gaz (Sonelgaz)', 'Eau', 'Réparation', 'Transport'] : ['—'] }); if(motif == null) return;
    const photo = await demanderPhoto(T('Photo du ticket ou de la facture'), true); if(photo == null) return;
    await argAct('argent/sortie', { type, origine, staffId, montant, motif:motif === '—' ? '' : motif, photo, cle:cleUnique() }, T('Sortie notée'));
  },
  async argDepot(){
    const origine = await choisirParmi(T('Dépôt : d\'où vient l\'argent ?'), [['fonds', '👛 ' + T('Fonds du responsable')], ['gerant', '👤 ' + T('Ma poche (apport)')]], T('Le dépôt depuis un tiroir se fait à la caisse (Sortie d\'argent)')); if(!origine) return;
    const vers = await choisirParmi(T('Sur quel compte ?'), [['banque', '🏦 ' + T('Banque')], ['ccp', '📮 CCP']]); if(!vers) return;
    const montant = await montantDemande(T('Montant déposé')); if(!montant) return;
    const photo = await demanderPhoto(T('Photo du bordereau'), true); if(photo == null) return;
    await argAct('argent/sortie', { type:'depot', origine, vers, montant, photo, cle:cleUnique() }, T('Dépôt noté'));
  },
  async argApport(){
    const vers = await choisirParmi(T('Apport : où va l\'argent ?'), [['fonds', '👛 ' + T('Fonds du responsable')], ['banque', '🏦 ' + T('Banque')], ['ccp', '📮 CCP'], ['C1', '🗄 ' + nomCaisse('C1')], ['C2', '🗄 ' + nomCaisse('C2')]]); if(!vers) return;
    const montant = await montantDemande(T('Montant apporté')); if(!montant) return;
    const motif = await demanderTexte(T('Remarque (facultatif)'), { rapides:['—'] }); if(motif == null) return;
    await argAct('argent/apport', { vers, montant, motif:motif === '—' ? '' : motif, cle:cleUnique() }, T('Apport noté'));
  },
  async argRetrait(){
    const de = await choisirParmi(T('Retrait : d\'où ?'), [['banque', '🏦 ' + T('Banque')], ['ccp', '📮 CCP'], ['fonds', '👛 ' + T('Fonds du responsable')]], T('L\'argent d\'un tiroir vous est remis par la caisse (Sortie d\'argent › Remise)')); if(!de) return;
    const montant = await montantDemande(T('Montant retiré')); if(!montant) return;
    await argAct('argent/retrait', { de, montant, cle:cleUnique() }, T('Retrait noté'));
  },
  async argConfier(origineImposee){
    const acheteur = await choisirEmploye(T('Avance confiée à qui ?')); if(!acheteur) return;
    const origine = origineImposee || await choisirParmi(T('D\'où vient l\'argent ?'), [['fonds', '👛 ' + T('Fonds du responsable')], ['banque', '🏦 ' + T('Banque')], ['ccp', '📮 CCP'], ['gerant', '👤 ' + T('Ma poche (apport)')]]); if(!origine) return;
    const montant = await montantDemande(T('Montant remis')); if(!montant) return;
    const motif = await demanderTexte(T('Pour quels achats ?'), { rapides:['Marché', 'Poissonnerie', '—'] }); if(motif == null) return;
    await argAct('argent/confier', { acheteur, origine, montant, motif:motif === '—' ? '' : motif, cle:cleUnique() }, T('Avance confiée'));
  },
  async argRemiseFonds(){
    const montant = await montantDemande(T('Montant remis au gérant')); if(!montant) return;
    await argAct('argent/remettre', { de:'fonds', vers:'gerant', montant, cle:cleUnique() }, T('Remise en transit : le gérant confirme à la réception'));
  },
  async argDepart(){
    const compte = await choisirParmi(T('Solde de départ (une seule fois par compte)'), [['fonds', '👛 ' + T('Fonds du responsable')], ['banque', '🏦 ' + T('Banque')], ['ccp', '📮 CCP'], ['gerant', '👤 ' + T('Ce que le restaurant me doit déjà')]]); if(!compte) return;
    const montant = await montantDemande(T('Montant')); if(!montant) return;
    await argAct('argent/depart', { compte, montant }, T('Solde de départ noté'));
  },
  async argCorriger(id){
    const motif = await demanderTexte(T('Corriger : une opération inverse est ajoutée, l\'original reste'), { placeholder:T('Motif') }); if(!motif) return;
    if(!await confirmer(T('Ajouter l\'opération inverse de ce mouvement ?'))) return;
    await argAct('argent/corriger', { id, motif }, T('Correction notée'));
  },
  async argReglages(){
    const tr = S.ui.tr || { reglages:{} };
    const resps = (S.staff || []).filter(s=>s.role === 'responsable' && s.actif !== false);
    const r = await choisirParmi(T('Qui garde le fonds de roulement ?'), resps.map(s=>[s.id, esc(s.nom), s.id === tr.reglages.responsable ? T('actuel') : '']).concat([['aucun', T('Personne')]]));
    if(!r) return;
    const d = await demanderTexte(T('Délai pour fermer une avance confiée (heures)'), { type:'number', valeur:String(tr.reglages.delaiAvanceH || 24) }); if(!d) return;
    await argAct('argent/reglages', { responsable:r === 'aucun' ? '' : r, delaiAvanceH:num(d) }, T('Réglages enregistrés'));
  }
});
