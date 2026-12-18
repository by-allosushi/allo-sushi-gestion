'use strict';
/* Lot 8 : un seul registre de l'argent (E6-A).
   Essais E6 : une remise de 20 000 DA confirmée par quelqu'un d'autre que le destinataire est refusée ; confirmée à 15 000 DA → justification
   et alerte ; 27 500 DA de sorties sur un tiroir de 10 000 DA refusées ; un retrait du gérant n'apparaît pas dans les charges. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stockage } = require('../serveur/stockage');
const { Metier } = require('../serveur/metier');

const PHOTO = 'data:image/jpeg;base64,' + Buffer.from('ticket').toString('base64');
function nouveau(fond){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-lot8-'));
  const s = new Stockage(dir);
  const envois = [];
  const M = new Metier(s, { imprimer:()=>{}, versSync:(col, id, v)=>envois.push({ col, id, v }), diffuser:()=>{} });
  M.premierAdmin('Gérant', '2468');
  const admin = s.liste('staff').find(x=>x.role === 'admin');
  const cree = (nom, role, pin)=>s.get('staff', M.enregistrerStaff(admin, { nom, role, pin }).id);
  const resp = cree('Yacine', 'responsable', '5555'), resp2 = cree('Karim', 'responsable', '5656'), caissier = cree('Nabil', 'caissier', '4444'),
    epouse = cree('Madame', 'epouse', '7777'), acheteur = cree('Ali', 'serveur', '3333');
  M.reglerTresorerie(admin, { responsable:resp.id });
  M.ouvrirService(caissier, { billets:fond || { 2000:15 } });   // 30 000 DA de fond au départ
  return { s, M, admin, resp, resp2, caissier, epouse, acheteur, envois };
}
const accord = (st, pin)=>({ staff:st.id, pin });
const ANCIENNES = /^(pointage_|paie_|depenses_|rh_dossiers$|pl_|app_users$|caisse_|achats_|stock)/;

test('lot 8 (essai E6) : une remise de 20 000 DA confirmée par quelqu\'un d\'autre que le destinataire est refusée', ()=>{
  const { M, admin, caissier, resp, resp2, epouse } = nouveau();
  const r = M.sortieCaisse(caissier, { type:'remise', vers:'responsable', montant:20000, cle:'rem1' });
  assert.strictEqual(r.statut, 'transit');
  // l'argent est sorti du tiroir et attend, « en transit »
  assert.strictEqual(M.soldeCompte('transit'), 20000);
  assert.strictEqual(M.tiroirs(M.jourCourant()).C1.attendu, 10000);
  assert.strictEqual(M.soldeCompte('fonds'), 0, 'rien dans le fonds tant que ce n\'est pas confirmé');
  // ni un autre responsable, ni le caissier, ni l'épouse (remise pour le responsable), ni le gérant
  for(const [st, pin] of [[resp2, '5656'], [caissier, '4444'], [epouse, '7777'], [admin, '2468']])
    assert.throws(()=>M.confirmerRemise(st, { id:r.id, montant:20000, pin }), /Seul Yacine/);
  // le bon PIN est exigé
  assert.throws(()=>M.confirmerRemise(resp, { id:r.id, montant:20000, pin:'0000' }), /PIN incorrect/);
  // le destinataire voit la remise à confirmer, sans le montant (il compte à l'aveugle)
  const l = M.remisesAConfirmer(resp);
  assert.strictEqual(l.length, 1); assert.strictEqual(l[0].montant, undefined);
  assert.deepStrictEqual(M.remisesAConfirmer(resp2), []);
  assert.deepStrictEqual(M.confirmerRemise(resp, { id:r.id, montant:20000, pin:'5555' }), { id:r.id, fait:true });
  assert.strictEqual(M.soldeCompte('transit'), 0);
  assert.strictEqual(M.soldeCompte('fonds'), 20000);
  assert.throws(()=>M.confirmerRemise(resp, { id:r.id, montant:20000, pin:'5555' }), /déjà confirmée/);
  // double clic sur la remise : une seule
  assert.strictEqual(M.sortieCaisse(caissier, { type:'remise', vers:'responsable', montant:20000, cle:'rem1' }).deja, true);
  assert.strictEqual(M.s.liste('remises').length, 1);
});

test('lot 8 (essai E6) : remise confirmée à 15 000 DA au lieu de 20 000 → justification obligatoire et alerte au gérant', ()=>{
  const { M, caissier, resp } = nouveau();
  const r = M.sortieCaisse(caissier, { type:'remise', vers:'responsable', montant:20000 });
  const a = M.confirmerRemise(resp, { id:r.id, montant:15000, pin:'5555' });
  assert.deepStrictEqual(a, { id:r.id, justifier:true }, 'on demande la justification, sans dire l\'écart');
  assert.strictEqual(M.s.get('remises', r.id).statut, 'transit');
  assert.strictEqual(M.s.liste('alertes').filter(x=>x.type === 'remise').length, 0);
  assert.throws(()=>M.confirmerRemise(resp, { id:r.id, montant:20000, pin:'5555', justification:'recompté' }), /déjà noté/, 'on ne recompte pas');
  M.confirmerRemise(resp, { id:r.id, pin:'5555', justification:'Billets manquants dans l\'enveloppe' });
  const fin = M.s.get('remises', r.id);
  assert.strictEqual(fin.statut, 'recue'); assert.strictEqual(fin.ecart, -5000);
  assert.strictEqual(M.soldeCompte('fonds'), 15000);
  assert.strictEqual(M.soldeCompte('transit'), 0);
  assert.strictEqual(M.soldeCompte('ecarts'), 5000);
  const al = M.s.liste('alertes').find(x=>x.type === 'remise');
  assert.ok(al && al.ecart === -5000 && al.donne === 20000 && al.recu === 15000 && /Billets manquants/.test(al.texte));
});

test('lot 8 (essai E6) : 27 500 DA de sorties sur un tiroir de 10 000 DA sont refusées', ()=>{
  const { M, caissier, resp, acheteur } = nouveau({ 1000:10 });
  const acc = accord(resp, '5555');
  M.sortieCaisse(caissier, { montant:4500, motif:'Pain', accord:acc });
  M.sortieCaisse(caissier, { type:'achat', montant:3000, motif:'Citrons', accord:acc });
  assert.throws(()=>M.sortieCaisse(caissier, { type:'remise', vers:'responsable', montant:20000 }), /pas assez d'espèces/);
  assert.throws(()=>M.sortieCaisse(caissier, { montant:2600, motif:'Gaz', accord:acc }), /pas assez d'espèces/);
  assert.throws(()=>M.avanceCaisse(caissier, { staffId:acheteur.id, montant:2600, accord:acc }), /pas assez d'espèces/);
  assert.ok(M.sortieCaisse(caissier, { montant:2500, motif:'Gaz', accord:acc }), 'jusqu\'aux espèces attendues, c\'est accepté');
  assert.strictEqual(M.tiroirs(M.jourCourant()).C1.attendu, 0, 'jamais en dessous de zéro');
  // chaque sortie du tiroir est aussi un mouvement du registre
  const L = M.mouvementsArgent().filter(m=>m.de === 'C1');
  assert.strictEqual(L.reduce((t, m)=>t + m.montant, 0), 10000);
  assert.ok(L.every(m=>m.sortie && M.s.get('sorties', m.sortie)));
});

test('lot 8 (essai E6) : un retrait du gérant n\'apparaît pas dans les charges ; un apport non plus ; son solde dit ce que le restaurant lui doit', ()=>{
  const { M, admin, caissier, resp, epouse } = nouveau();
  M.soldeDepart(admin, { compte:'banque', montant:100000 });
  // apport : achat payé de sa poche
  M.sortieArgent(admin, { type:'fournisseur', origine:'gerant', montant:40000, fournisseur:'Poissonnerie' });
  // retrait : 50 000 DA de la banque chez le gérant ; 10 000 DA du tiroir remis à son épouse
  M.retraitGerant(admin, { de:'banque', montant:50000, motif:'Retrait' });
  const r = M.sortieCaisse(caissier, { type:'remise', vers:'gerant', montant:10000 });
  M.confirmerRemise(epouse, { id:r.id, montant:10000, pin:'7777' });   // remise comptée comme remise au gérant
  // dépense ordinaire du fonds
  M.reglerTresorerie(admin, { responsable:resp.id });
  M.apportGerant(admin, { vers:'fonds', montant:5000 });
  M.sortieArgent(resp, { type:'depense', origine:'fonds', montant:3000, motif:'Facture Sonelgaz' });
  const ch = M.chargesPeriode();
  assert.strictEqual(ch.total, 43000, 'seulement le fournisseur (40 000) et la dépense (3 000)');
  assert.deepStrictEqual(ch.par, { fournisseur:40000, depense:3000 });
  assert.ok(!M.mouvementsArgent().some(m=>m.vers === 'exterieur' && ['retraitGerant', 'apportGerant'].includes(m.type)));
  // ce que le restaurant doit au gérant : 40 000 + 5 000 apportés − 50 000 − 10 000 retirés = −15 000
  assert.strictEqual(M.doitAuGerant(), -15000);
  assert.strictEqual(M.soldeCompte('banque'), 50000);
  assert.strictEqual(M.soldeCompte('fonds'), 2000);
  assert.strictEqual(M.tresorerie(admin).doitAuGerant, -15000);
});

test('lot 8 : l\'épouse du gérant n\'a aucun droit de caisse ; l\'enveloppe confiée au livreur est confirmée par le gérant seul', ()=>{
  const { M, admin, caissier, epouse } = nouveau();
  assert.ok(Object.values(M.droitsDe(epouse)).every(v=>!v), 'aucun droit');
  assert.throws(()=>M.enregistrerStaff(admin, { id:epouse.id, nom:'Madame', role:'epouse', droits:{ encaisser:true } }), /ne peut jamais recevoir/);
  assert.throws(()=>M.tresorerie(epouse), /non autorisée/);
  const r = M.sortieCaisse(caissier, { type:'remise', vers:'gerant', montant:8000, livreur:'Mourad' });
  assert.deepStrictEqual(M.remisesAConfirmer(epouse), []);
  assert.throws(()=>M.confirmerRemise(epouse, { id:r.id, montant:8000, pin:'7777' }), /gérant seul/);
  M.confirmerRemise(admin, { id:r.id, montant:8000, pin:'2468' });
  assert.strictEqual(M.doitAuGerant(), -8000);
  assert.throws(()=>M.sortieCaisse(caissier, { type:'remise', vers:'responsable', montant:100, livreur:'Mourad' }), /va au gérant/);
});

test('lot 8 : origine obligatoire pour toute sortie d\'argent ; chaque origine contrôlée par le serveur', ()=>{
  const { M, admin, caissier, resp, resp2, acheteur } = nouveau();
  assert.throws(()=>M.sortieArgent(admin, { type:'depense', montant:1000, motif:'Gaz' }), /Origine de l'argent obligatoire/);
  assert.throws(()=>M.sortieArgent(admin, { type:'x', origine:'banque', montant:1000 }), /Choisissez/);
  // banque, CCP, poche du gérant : le gérant seul
  for(const o of ['banque', 'ccp', 'gerant']) assert.throws(()=>M.sortieArgent(resp, { type:'depense', origine:o, montant:1000, motif:'Gaz' }), /Réservé au gérant/);
  // fonds : le responsable désigné (ou le gérant) seulement
  assert.throws(()=>M.sortieArgent(resp2, { type:'depense', origine:'fonds', montant:1000, motif:'Gaz' }), /garde le fonds/);
  // tiroir : sortie d'espèces du tiroir de cette caisse, avec l'accord d'un responsable
  assert.throws(()=>M.sortieArgent(caissier, { type:'depense', origine:'tiroir', montant:1000, motif:'Gaz' }), /ACCORD:responsable/);
  const m = M.sortieArgent(caissier, { type:'depense', origine:'tiroir', montant:1000, motif:'Gaz', fournisseur:'Naftal', accord:accord(resp, '5555'), cle:'dep1' });
  assert.strictEqual(m.de, 'C1'); assert.strictEqual(m.accord, 'Yacine');
  assert.ok(M.s.get('sorties', m.sortie), 'sortie d\'espèces du tiroir créée');
  assert.strictEqual(M.sortieArgent(caissier, { type:'depense', origine:'tiroir', montant:1000, motif:'Gaz', accord:accord(resp, '5555'), cle:'dep1' }).deja, true, 'double clic');
  assert.strictEqual(M.rapport().totSorties, 1000);
  // poche du gérant : crée l'apport
  const p = M.sortieArgent(admin, { type:'salaire', origine:'gerant', montant:6000, staffId:acheteur.id });
  assert.strictEqual(p.de, 'gerant'); assert.strictEqual(p.apport, true); assert.strictEqual(M.doitAuGerant(), 6000);
  // avance hors tiroir : employé de la liste et accord ; notée sur sa fiche
  assert.throws(()=>M.sortieArgent(admin, { type:'avance', origine:'banque', montant:1000, nom:'Ali' }), /introuvable/);
  M.sortieArgent(admin, { type:'avance', origine:'gerant', montant:2000, staffId:acheteur.id });
  assert.strictEqual(M.avancesDe(admin, { staffId:acheteur.id }).total, 2000);
  // dépôt à la banque depuis le tiroir
  const d = M.sortieArgent(caissier, { type:'depot', origine:'tiroir', vers:'banque', montant:5000, accord:accord(resp, '5555'), photo:PHOTO });
  assert.strictEqual(d.vers, 'banque'); assert.ok(d.photo && M.s.get('photos', d.photo));
  assert.strictEqual(M.soldeCompte('banque'), 5000);
});

test('lot 8 : avance confiée à l\'acheteur — tickets avec photo, monnaie rendue, fermée à zéro ; alerte si pas fermée dans le délai', ()=>{
  const { M, admin, caissier, resp, acheteur } = nouveau();
  assert.throws(()=>M.confierAvance(caissier, { acheteur:acheteur.id, origine:'tiroir', montant:5000 }), /responsable ou le gérant/);
  const a = M.confierAvance(resp, { acheteur:acheteur.id, origine:'tiroir', montant:5000, motif:'Marché' });
  assert.strictEqual(M.soldeCompte(a.compte), 5000);
  assert.strictEqual(M.tiroirs(M.jourCourant()).C1.attendu, 25000, 'sortie du tiroir');
  assert.strictEqual(M.mesAvancesConfiees(acheteur).length, 1);
  // tickets : photo obligatoire, jamais plus que ce qui reste, seulement par l'acheteur (ou le gérant)
  assert.throws(()=>M.ticketAvance(acheteur, { id:a.id, montant:1000, motif:'Légumes' }), /Photo du ticket obligatoire/);
  assert.throws(()=>M.ticketAvance(caissier, { id:a.id, montant:1000, motif:'Légumes', photo:PHOTO }), /acheteur/);
  assert.throws(()=>M.ticketAvance(acheteur, { id:a.id, montant:6000, motif:'Légumes', photo:PHOTO }), /Plus que ce qui reste/);
  M.ticketAvance(acheteur, { id:a.id, montant:3200, motif:'Légumes', photo:PHOTO, cle:'t1' });
  M.ticketAvance(acheteur, { id:a.id, montant:3200, motif:'Légumes', photo:PHOTO, cle:'t1' });   // double clic
  M.ticketAvance(acheteur, { id:a.id, montant:800, fournisseur:'Boulangerie', photo:PHOTO });
  assert.strictEqual(M.soldeCompte(a.compte), 1000);
  // monnaie rendue : notée par celui qui la reçoit (caissier → son tiroir) ; fermée à zéro
  assert.throws(()=>M.rendreMonnaie(acheteur, { id:a.id, montant:1000 }), /celui qui la reçoit/);
  const r = M.rendreMonnaie(caissier, { id:a.id, montant:1000 });
  assert.strictEqual(r.reste, 0); assert.strictEqual(r.statut, 'fermee');
  assert.strictEqual(M.tiroirs(M.jourCourant()).C1.attendu, 26000, 'la monnaie revient dans le tiroir');
  assert.strictEqual(M.chargesPeriode().par.achat, 4000);
  assert.throws(()=>M.ticketAvance(acheteur, { id:a.id, montant:100, motif:'x', photo:PHOTO }), /déjà fermée/);
  // délai dépassé : alerte au gérant, une seule fois
  const b = M.confierAvance(admin, { acheteur:acheteur.id, origine:'gerant', montant:2000 });
  assert.strictEqual(M.doitAuGerant(), 2000, 'avance sortie de la poche du gérant = apport');
  M.s.set('avancesConfiees', b.id, Object.assign({}, M.s.get('avancesConfiees', b.id), { limite:new Date(Date.now() - 60000).toISOString() }));
  M.verifierAvancesConfiees(); M.verifierAvancesConfiees();
  const al = M.s.liste('alertes').filter(x=>x.type === 'avance');
  assert.strictEqual(al.length, 1); assert.ok(/pas fermée dans le délai/.test(al[0].texte));
  // fermer avec un reste : gérant seul, justification, écart et alerte
  assert.throws(()=>M.fermerAvance(resp, { id:b.id, justification:'perdu' }), /Réservé au gérant/);
  assert.throws(()=>M.fermerAvance(admin, { id:b.id }), /justification obligatoire/);
  M.fermerAvance(admin, { id:b.id, justification:'Billet perdu' });
  assert.strictEqual(M.soldeCompte(b.compte), 0);
  assert.strictEqual(M.s.get('avancesConfiees', b.id).statut, 'fermee');
});

test('lot 8 : rien n\'est effacé ; une erreur se corrige par une opération inverse avec motif et accord du gérant', ()=>{
  const { M, admin, caissier, resp } = nouveau();
  const m = M.sortieArgent(caissier, { type:'depense', origine:'tiroir', montant:1200, motif:'Pain', accord:accord(resp, '5555') });
  assert.throws(()=>M.corrigerMouvement(resp, { id:m.id, motif:'erreur' }), /ACCORD:gerant/);
  assert.throws(()=>M.corrigerMouvement(resp, { id:m.id, motif:'erreur', accord:accord(resp, '5555') }), /gérant/);
  assert.throws(()=>M.corrigerMouvement(admin, { id:m.id }), /Motif obligatoire/);
  const inv = M.corrigerMouvement(resp, { id:m.id, motif:'Pain payé deux fois', accord:accord(admin, '2468') });
  assert.strictEqual(inv.de, 'exterieur'); assert.strictEqual(inv.vers, 'C1'); assert.strictEqual(inv.inverseDe, m.id); assert.strictEqual(inv.accord, 'Gérant');
  assert.deepStrictEqual(M.s.get('argent', m.id), m, 'l\'original n\'est jamais touché');
  assert.strictEqual(M.tiroirs(M.jourCourant()).C1.attendu, 30000, 'l\'argent revient dans le tiroir');
  assert.strictEqual(M.chargesPeriode().total, 0, 'la charge corrigée est annulée');
  assert.throws(()=>M.corrigerMouvement(admin, { id:m.id, motif:'encore' }), /déjà corrigé/);
  assert.strictEqual(M.s.liste('argent').length, 2);
  // aucune route ni fonction pour effacer une ligne du registre
  assert.ok(!Object.keys(Object.getPrototypeOf(M)).some(k=>/supprim|effac/i.test(k) && /argent|mouvement|tresor/i.test(k)));
  // une remise encore en transit ne se corrige pas : elle se confirme
  const r = M.sortieCaisse(caissier, { type:'remise', vers:'responsable', montant:1000 });
  assert.throws(()=>M.corrigerMouvement(admin, { id:M.s.get('remises', r.id).mouvement, motif:'x' }), /en transit/);
});

test('lot 8 : la trésorerie est réservée au gérant (bloc « Trésorerie ») ; Firebase reçoit une copie à part, rien dans l\'ancienne application', ()=>{
  const { M, admin, caissier, resp, envois } = nouveau();
  assert.throws(()=>M.tresorerie(resp), /non autorisée/);
  assert.throws(()=>M.tresorerie(caissier), /non autorisée/);
  assert.throws(()=>M.chargesPour(resp), /non autorisée/);
  assert.throws(()=>M.reglerTresorerie(resp, { responsable:resp.id }), /Réservé au gérant/);
  const r = M.sortieCaisse(caissier, { type:'remise', vers:'responsable', montant:5000 });
  M.confirmerRemise(resp, { id:r.id, montant:5000, pin:'5555' });
  const t = M.tresorerie(admin);
  assert.strictEqual(t.comptes.find(c=>c.id === 'fonds').solde, 5000);
  assert.strictEqual(t.tiroirs.find(c=>c.id === 'C1').attendu, 25000);
  assert.ok(t.mouvements.length >= 2 && t.mouvements.every(m=>m.deNom && m.versNom));
  // le responsable désigné ne voit pas le solde de son fonds (décision E6 §14.2) : ni dans « mon argent », ni dans ses réglages
  assert.ok(!JSON.stringify(M.monArgent(resp)).includes('5000'));
  assert.strictEqual(M.moiPublic(resp).lecture.tresorerie, false);
  // copie Firebase : collection à part, en lecture seule
  const copie = envois.filter(e=>e.col === 'pos_tresorerie').pop();
  assert.ok(copie && copie.id === 'etat' && copie.v.comptes.fonds === 5000);
  assert.deepStrictEqual(envois.filter(e=>ANCIENNES.test(e.col)).map(e=>e.col), [], 'aucun envoi vers Dépenses, Caisse, Pointage ou paie de l\'ancienne application');
  // mode formation : rien ne compte
  M.formation(admin, { staff:caissier.id, actif:true });
  const f = M.s.get('staff', caissier.id);
  M.sortieCaisse(f, { type:'achat', montant:500, motif:'Essai', accord:accord(resp, '5555') });
  assert.strictEqual(M.mouvementsArgent().filter(m=>m.motif === 'Essai').length, 0);
});
