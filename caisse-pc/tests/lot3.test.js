'use strict';
/* Lot 3 : clôtures fiables et deux tiroirs (E3-A). Essai E3 : table ouverte, clôture, paiement le lendemain ;
   paiement d'une journée clôturée ; pourboire sur carte ; Caisse 1 / Caisse 2 ; comptage à l'aveugle avec justification et alerte. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stockage } = require('../serveur/stockage');
const { Metier } = require('../serveur/metier');

function nouveau(){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-lot3-'));
  const s = new Stockage(dir);
  const imprimes = [], diffus = [], syncs = [];
  const M = new Metier(s, { imprimer:(q, d)=>imprimes.push([q, d]), versSync:(c, id, v)=>syncs.push([c, id, v]), diffuser:(t, d)=>diffus.push([t, d]) });
  M.premierAdmin('Gérant', '2468');
  const admin = s.liste('staff').find(x=>x.role === 'admin');
  const cree = (nom, role, pin)=>s.get('staff', M.enregistrerStaff(admin, { nom, role, pin }).id);
  const resp = cree('Yacine', 'responsable', '5555'), caissier = cree('Nabil', 'caissier', '4444'), caissier2 = cree('Amine', 'caissier', '4343'), serveur = cree('Sara', 'serveur', '3333');
  /* employé connecté sur un appareil : même chose que ce que fait le serveur HTTP avec le jeton */
  const sur = (st, pin, appareilId)=>{ const { jeton } = M.connexion(st.id, pin, 'test', appareilId); return Object.assign({}, s.get('staff', st.id), { caisse:M.caisseDuJeton(jeton), jeton }); };
  return { dir, s, M, admin, resp, caissier, caissier2, serveur, imprimes, diffus, syncs, sur };
}
const unPlat = (M)=>M.s.liste('arts').find(a=>!(a.options || []).some(g=>g.oblig) && !(a.formule || []).length && a.prix >= 300);
function commande(M, qui, type, table){
  const c = M.ajouterLignes(qui, M.creerCmd(qui, type === 'salle' ? { type:'salle', table:table || '3' } : { type:type || 'emporter' }).id, [{ art:unPlat(M).id }]);
  M.envoyer(qui, c.id);
  return M.cmd(c.id);
}
/* déclarer deux appareils (gérant) : Caisse 1 et Caisse 2 */
function deuxCaisses(x){
  const g1 = x.sur(x.admin, '2468', 'ap-pc1'); x.M.declarerCaisse(g1, { appareilId:'ap-pc1', caisse:'C1', nom:'PC salle' });
  x.M.declarerCaisse(g1, { appareilId:'ap-pc2', caisse:'C2', nom:'PC comptoir' });
  return { c1:x.sur(x.caissier, '4444', 'ap-pc1'), c2:x.sur(x.caissier2, '4343', 'ap-pc2'), tel:x.sur(x.resp, '5555', 'ap-tel') };
}

test('lot 3 (essai E3) : table ouverte à la clôture → reportée sur la journée suivante ; payée ensuite, la vente est sur la nouvelle journée et le Z figé ne bouge pas', ()=>{
  const { M, caissier, admin } = nouveau();
  const j1 = M.jourCourant();
  M.ouvrirService(caissier, { billets:{ 1000:2 } });
  const c = commande(M, caissier, 'salle', '3');
  M.compterTiroir(caissier, { billets:{ 1000:2 } });
  assert.throws(()=>M.cloturer(caissier, { jour:j1 }), /ouverte/, 'sans confirmation, la clôture prévient');
  M.cloturer(caissier, { jour:j1, forcer:true });
  const Z = M.s.get('jours', j1).z;
  assert.strictEqual(Z.ca, 0); assert.strictEqual(Z.ouvertes.length, 0, 'aucune commande ouverte ne reste sur la journée clôturée');
  assert.strictEqual(Z.reportees.length, 1); assert.strictEqual(Z.reportees[0].table, '3');
  const j2 = M.jourCourant();
  assert.notStrictEqual(j2, j1);
  let r = M.cmd(c.id);
  assert.strictEqual(r.jour, j2); assert.deepStrictEqual([r.reportee.de, r.reportee.num], [j1, c.num]);
  assert.ok(r.historique.some(h=>/Reportée/.test(h.quoi)));
  assert.strictEqual(M.rapport(j2).ca, 0, 'jamais comptée comme vente tant qu\'elle n\'est pas payée');
  // le lendemain : ouverture et paiement
  M.ouvrirService(caissier, { billets:{ 1000:1 } });
  r = M.payer(caissier, { id:c.id, mode:'especes' });
  assert.strictEqual(M.rapport(j2).ca, r.total, 'la vente est sur la nouvelle journée');
  assert.strictEqual(M.rapport(j2).caisses.C1.attendu, 1000 + r.total, 'les espèces sont attendues dans le tiroir du jour du paiement');
  assert.strictEqual(M.rapport(j1).ca, Z.ca, 'le rapport de la journée clôturée ne change pas');
  assert.strictEqual(M.rapport(j1).especesAttendues, Z.especesAttendues);
  assert.strictEqual(M.rapportPour(admin, j2).reporteesIci.length, 1);
  // la nouvelle journée n'a pas deux commandes avec le même numéro
  const autre = commande(M, caissier);
  assert.notStrictEqual(autre.num, r.num);
});

test('lot 3 : un paiement partiel avant la clôture reste dans le tiroir de sa journée ; le reste est payé le lendemain', ()=>{
  const { M, caissier } = nouveau();
  const j1 = M.jourCourant();
  const c = commande(M, caissier, 'salle', '5');
  M.payer(caissier, { id:c.id, mode:'especes', montant:100 });
  assert.strictEqual(M.rapport(j1).caisses.C1.especes, 100, 'l\'argent est dans le tiroir dès qu\'il est reçu');
  assert.strictEqual(M.rapport(j1).encaissementsEnCours, 100);
  M.cloturer(caissier, { jour:j1, forcer:true, billets:{ 100:1 } });
  const j2 = M.jourCourant();
  M.payer(caissier, { id:c.id, mode:'tpe' });
  assert.strictEqual(M.rapport(j1).parMode.especes, 100);
  assert.strictEqual(M.rapport(j2).parMode.tpe, c.total - 100);
  assert.strictEqual(M.rapport(j2).caisses.C1.especes, 0);
  // annuler le paiement partiel de la journée clôturée : refusé
  const p = M.cmd(c.id).paiements[0];
  assert.throws(()=>M.annulerPaiement(caissier, { id:c.id, pid:p.id, accord:null }), /clôturée/);
});

test('lot 3 : journée clôturée verrouillée — annuler un de ses paiements ou noter une perte est refusé', ()=>{
  const { M, caissier, admin } = nouveau();
  const j1 = M.jourCourant();
  const c = commande(M, caissier);
  const payee = M.payer(caissier, { id:c.id, mode:'tpe' });
  M.compterTiroir(caissier, { vide:true });
  M.cloturer(caissier, { jour:j1 });
  const avant = JSON.stringify(M.s.get('jours', j1).z.ca);
  assert.throws(()=>M.annulerPaiement(admin, { id:c.id, pid:payee.paiements[0].id }), /clôturée/);
  assert.throws(()=>M.refaire(admin, { id:c.id, lid:c.lignes[0].id, motif:'tombé' }), /clôturée/);
  assert.strictEqual(M.cmd(c.id).statut, 'payee', 'la commande reste payée');
  assert.strictEqual(JSON.stringify(M.rapport(j1).ca), avant);
  assert.throws(()=>M.cloturer(admin, { jour:j1 }), /déjà clôturée/);
  assert.throws(()=>M.compterTiroir(admin, { jour:j1, billets:{ 1000:1 } }), /déjà clôturée/);
});

test('lot 3 : pourboire compté dans les espèces seulement s\'il est donné en espèces', ()=>{
  const { M, caissier } = nouveau();
  const a = commande(M, caissier), b = commande(M, caissier);
  M.payer(caissier, { id:a.id, mode:'tpe', pourboire:200 });
  M.payer(caissier, { id:b.id, mode:'especes', pourboire:100, recu:b.total + 100 });
  const R = M.rapport();
  assert.strictEqual(R.pourboires, 300, 'tous les pourboires restent au rapport (I-21)');
  assert.strictEqual(R.pourboiresEspeces, 100);
  assert.deepStrictEqual(R.pourboiresParMode, { tpe:200, especes:100 });
  assert.strictEqual(R.caisses.C1.attendu, b.total + 100, 'le pourboire laissé sur la carte n\'est pas dans le tiroir');
  assert.strictEqual(R.especesAttendues, b.total + 100);
});

test('lot 3 : deux caisses — chaque paiement, sortie et ouverture du tiroir note sa caisse ; espèces attendues par tiroir ; le tiroir qui s\'ouvre est celui de la caisse qui encaisse', ()=>{
  const x = nouveau(); const { M, imprimes, admin, serveur } = x;
  const { c1, c2, tel } = deuxCaisses(x);
  assert.strictEqual(c1.caisse, 'C1'); assert.strictEqual(c2.caisse, 'C2'); assert.strictEqual(tel.caisse, '');
  assert.deepStrictEqual(M.caissesDeclarees(), ['C1', 'C2']);
  M.ouvrirService(c1, { billets:{ 1000:3 } });
  M.ouvrirService(c2, { billets:{ 1000:1 } });
  // une table encaissée sur la caisse 2 : c'est le tiroir de la caisse 2 qui s'ouvre (avant : celui de la salle)
  const t = commande(M, serveur, 'salle', '7');
  M.payer(c2, { id:t.id, mode:'especes' });
  assert.deepStrictEqual(imprimes.filter(([q])=>q === 'tiroir').pop()[1], { caisse:'C2' });
  const e = commande(M, c1);
  M.payer(c1, { id:e.id, mode:'especes', pourboire:50, recu:e.total + 50 });
  assert.deepStrictEqual(imprimes.filter(([q])=>q === 'tiroir').pop()[1], { caisse:'C1' });
  M.sortieCaisse(c1, { montant:500, motif:'Pain', accord:{ staff:x.resp.id, pin:'5555' } });
  M.tiroirSansVente(c2, { motif:'Monnaie' });
  assert.deepStrictEqual(imprimes.filter(([q])=>q === 'tiroir').pop()[1], { caisse:'C2' });
  const p = M.cmd(t.id).paiements[0];
  assert.strictEqual(p.caisse, 'C2'); assert.strictEqual(p.jour, M.jourCourant());
  const R = M.rapport();
  assert.strictEqual(R.caisses.C1.attendu, 3000 + e.total + 50 - 500);
  assert.strictEqual(R.caisses.C2.attendu, 1000 + t.total);
  assert.strictEqual(R.caisses.C1.tiroirs, 0); assert.strictEqual(R.caisses.C2.tiroirs, 1);
  assert.strictEqual(R.especesAttendues, R.caisses.C1.attendu + R.caisses.C2.attendu);
  // un téléphone qui n'est pas une caisse ne prend pas d'espèces (il n'a pas de tiroir) ; la carte reste possible
  const v = commande(M, tel);
  assert.throws(()=>M.payer(tel, { id:v.id, mode:'especes' }), /n'est pas une caisse/);
  assert.throws(()=>M.tiroirSansVente(tel, { motif:'x' }), /n'est pas une caisse/);
  assert.strictEqual(M.payer(tel, { id:v.id, mode:'tpe' }).statut, 'payee');
  // ardoise remboursée et bon cadeau vendus en espèces : dans le tiroir de la caisse qui encaisse
  M.enregistrerClient(admin, { tel:'0550000000', nom:'Ali', plafond:5000 });
  const ar = M.ajouterLignes(c2, M.creerCmd(c2, { type:'emporter', client:{ tel:'0550000000' } }).id, [{ art:unPlat(M).id }]); M.envoyer(c2, ar.id);
  M.payer(c2, { id:ar.id, mode:'credit' });
  M.rembourserCredit(c2, { tel:'0550000000', montant:300, mode:'especes' });
  M.vendreBon(c1, { montant:1000, mode:'especes' });
  const R2 = M.rapport();
  assert.strictEqual(R2.caisses.C2.reglements, 300); assert.strictEqual(R2.caisses.C1.bons, 1000);
  // une caisse n'a qu'un appareil : déclarer un autre appareil « Caisse 2 » la retire du premier
  M.declarerCaisse(x.sur(admin, '2468', 'ap-pc1'), { appareilId:'ap-nouveau', caisse:'C2' });
  assert.strictEqual(M.s.get('appareils', 'ap-pc2').caisse, '');
  assert.ok(M.s.liste('actions').some(a=>a.type === 'caisse' && /Caisse 2 retirée/.test(a.quoi)));
  // seul quelqu'un qui a « Réglages » déclare un appareil
  assert.throws(()=>M.declarerCaisse(c1, { appareilId:'ap-pc1', caisse:'C2' }), /Réglages/);
});

test('lot 3 : clôture — chaque tiroir compté à l\'aveugle, sinon refusée ; un tiroir compté ne prend plus d\'espèces', ()=>{
  const x = nouveau(); const { M } = x;
  const { c1, c2 } = deuxCaisses(x);
  M.ouvrirService(c1, { billets:{ 1000:2 } }); M.ouvrirService(c2, { billets:{ 1000:1 } });
  const a = commande(M, c1); M.payer(c1, { id:a.id, mode:'tpe' });
  assert.throws(()=>M.cloturer(c1, {}), /Comptage obligatoire.*Caisse 1.*Caisse 2/);
  const r = M.compterTiroir(c1, { billets:{ 1000:2 } });
  assert.deepStrictEqual(r, { caisse:'C1', nom:'Caisse 1', total:2000, justifier:false, fait:true }, 'la réponse ne dit ni l\'attendu ni l\'écart');
  assert.throws(()=>M.compterTiroir(c1, { billets:{ 1000:3 } }), /déjà compté/, 'un comptage ne se refait pas');
  const b = commande(M, c1);
  assert.throws(()=>M.payer(c1, { id:b.id, mode:'especes' }), /déjà compté/);
  assert.throws(()=>M.sortieCaisse(c1, { montant:100, motif:'x', accord:{ staff:x.resp.id, pin:'5555' } }), /déjà compté/);
  M.payer(c2, { id:b.id, mode:'especes' });
  assert.throws(()=>M.cloturer(c1, {}), /Caisse 2 \(à compter\)/);
  M.compterTiroir(c2, { billets:{ 1000:1 }, justification:'Écart à vérifier' });
  const R = M.cloturer(c1, {});
  assert.ok(R.cloture);
  const z = M.s.get('jours', R.jour);
  assert.strictEqual(z.comptes.C1.total, 2000); assert.strictEqual(z.comptes.C2.ecart, -b.total);
  assert.strictEqual(z.compte.total, 3000, 'le compte de la journée = total des tiroirs');
});

test('lot 3 : comptage à l\'aveugle — dès 1 DA d\'écart, justification obligatoire et alerte au gérant ; le caissier ne voit jamais le montant', ()=>{
  const x = nouveau(); const { M, admin, resp, caissier, syncs, diffus } = x;
  M.ouvrirService(caissier, { billets:{ 1000:2 } });
  const c = commande(M, caissier); M.payer(caissier, { id:c.id, mode:'especes' });
  const attendu = 2000 + c.total;
  const r = M.compterTiroir(caissier, { billets:{ 1000:2 } });
  assert.deepStrictEqual(Object.keys(r).sort(), ['caisse', 'fait', 'justifier', 'nom', 'total']);
  assert.strictEqual(r.justifier, true);
  assert.throws(()=>M.cloturer(caissier, {}), /justification de l'écart/);
  assert.throws(()=>M.compterTiroir(caissier, { billets:{ 1000:5 } }), /on ne recompte pas/, 'on ne peut pas chercher l\'attendu en recomptant');
  assert.strictEqual(M.alertesPour(admin).length, 0, 'pas d\'alerte avant la justification');
  M.compterTiroir(caissier, { justification:'Erreur de rendu' });
  const al = M.alertesPour(admin);
  assert.strictEqual(al.length, 1); assert.strictEqual(al[0].ecart, 2000 - attendu); assert.strictEqual(al[0].justification, 'Erreur de rendu');
  assert.ok(/Écart de caisse Caisse 1/.test(al[0].texte));
  assert.deepStrictEqual(M.alertesPour(caissier), [], 'les alertes sont pour le gérant seul');
  assert.ok(syncs.some(([col, id])=>col === 'pos_meta' && id === 'alertes'), 'copie dans Firebase pour le téléphone du gérant');
  const envoi = diffus.filter(([t])=>t === 'alerteGerant').pop()[1];
  assert.strictEqual(envoi(caissier), null); assert.strictEqual(envoi(admin).id, al[0].id);
  // le caissier qui a compté ne voit ni l'attendu ni l'écart, même avec le bloc « Espèces attendues »
  M.enregistrerStaff(admin, { id:caissier.id, nom:caissier.nom, role:'caissier', lecture:{ especes:true, fondSorties:true, paiements:true } });
  const vu = M.rapportPour(M.s.get('staff', caissier.id));
  assert.strictEqual(vu.especesAttendues, undefined); assert.strictEqual(vu.caisses.C1.attendu, undefined); assert.strictEqual(vu.caisses.C1.compte.ecart, undefined);
  assert.strictEqual(vu.caisses.C1.fond, undefined); assert.strictEqual(vu.caisses.C1.especes, undefined); assert.strictEqual((vu.parMode || {}).especes, undefined);
  assert.strictEqual(vu.caisses.C1.compte.total, 2000, 'il garde ce qu\'il a compté');
  // le responsable voit qu'il y a un écart justifié, sans montant (bloc non donné) ; le gérant voit tout
  const vr = M.rapportPour(resp);
  assert.strictEqual(vr.caisses.C1.compte.justification, 'Erreur de rendu'); assert.strictEqual(vr.caisses.C1.compte.aJustifier, true);
  assert.strictEqual(vr.caisses.C1.compte.ecart, undefined); assert.strictEqual(vr.caisses.C1.compte.total, undefined); assert.strictEqual(vr.caisses.C1.attendu, undefined);
  assert.strictEqual(M.rapportPour(admin).caisses.C1.compte.ecart, 2000 - attendu);
  M.alerteVue(admin, { id:al[0].id });
  assert.strictEqual(M.alertesPour(admin).length, 0);
  assert.throws(()=>M.alerteVue(resp, { id:al[0].id }), /Réservé au gérant/);
});

test('lot 3 : tiroir juste → pas de justification ni d\'alerte ; le seuil d\'écart est réglé par le gérant seul', ()=>{
  const { M, admin, resp, caissier } = nouveau();
  M.ouvrirService(caissier, { billets:{ 1000:2 } });
  assert.strictEqual(M.compterTiroir(caissier, { billets:{ 1000:2 } }).justifier, false);
  assert.strictEqual(M.alertesPour(admin).length, 0);
  M.enregistrerStaff(admin, { id:resp.id, nom:resp.nom, role:'responsable', droits:{ reglages:true } });
  assert.throws(()=>M.enregistrerCfg(M.s.get('staff', resp.id), { seuilEcart:500 }), /Réservé au gérant/);
  M.enregistrerCfg(admin, { seuilEcart:500 });
  assert.strictEqual(M.cfg().seuilEcart, 500);
  assert.ok(M.s.liste('actions').some(a=>a.type === 'reglage' && a.cle === 'seuilEcart'), 'changement journalisé');
  // seuil à 500 : 100 DA d'écart ne demandent pas de justification
  const x = nouveau(); x.M.enregistrerCfg(x.admin, { seuilEcart:500 });
  x.M.ouvrirService(x.caissier, { billets:{ 1000:1, 100:1 } });
  assert.strictEqual(x.M.compterTiroir(x.caissier, { billets:{ 1000:1 } }).justifier, false);
  assert.throws(()=>x.M.compterTiroir(x.caissier2, { caisse:'C1', billets:{ 1000:1 } }), /déjà compté/, 'un autre caissier ne recompte pas non plus');
});

test('lot 3 : au démarrage, une commande ouverte restée sur une journée déjà clôturée passe sur la journée en cours', ()=>{
  const { dir, s, M, caissier } = nouveau();
  const j1 = M.jourCourant();
  const c = commande(M, caissier, 'salle', '9');
  // ancienne clôture (avant le lot 3) : la commande ouverte était restée sur la journée clôturée
  s.set('jours', j1, { jour:j1, clotureLe:new Date().toISOString(), cloturePar:'X', compte:null });
  s.fermer && s.fermer();
  const s2 = new Stockage(dir), M2 = new Metier(s2, { imprimer:()=>{}, versSync:()=>{}, diffuser:()=>{} });
  const r = s2.get('cmd', c.id);
  assert.notStrictEqual(r.jour, j1); assert.strictEqual(r.jour, M2.jourCourant()); assert.strictEqual(r.reportee.de, j1);
  assert.strictEqual(M2.payer(s2.get('staff', caissier.id), { id:c.id, mode:'tpe' }).statut, 'payee');
});

test('lot 3 : le responsable par défaut ne reçoit aucun montant des tiroirs', ()=>{
  const x = nouveau(); const { M, resp } = x;
  const { c1, c2 } = deuxCaisses(x);
  M.ouvrirService(c1, { billets:{ 1000:2 } }); M.ouvrirService(c2, { billets:{ 500:1 } });
  const a = commande(M, c1); M.payer(c1, { id:a.id, mode:'especes', pourboire:100, recu:a.total + 100 });
  M.sortieCaisse(c2, { montant:200, motif:'Pain', accord:{ staff:resp.id, pin:'5555' } });
  M.compterTiroir(c2, { billets:{ 100:2 }, justification:'Pièces' });
  const R = M.rapportPour(resp);
  const DA = ['fond', 'especes', 'reglements', 'bons', 'pourboires', 'sorties', 'attendu', 'ecart', 'total', 'billets'];
  for(const [k, t] of Object.entries(R.caisses)){
    for(const d of DA) assert.strictEqual(t[d], undefined, k + '.' + d);
    if(t.compte) for(const d of DA) assert.strictEqual(t.compte[d], undefined, k + '.compte.' + d);
  }
  for(const d of ['especesAttendues', 'pourboiresEspeces', 'pourboiresParMode', 'encaissementsEnCours', 'parMode', 'fond', 'totSorties']) assert.strictEqual(R[d], undefined, d);
  assert.strictEqual(R.caisses.C2.compte.justification, 'Pièces');
  // le Z imprimé avec deux tiroirs ne casse pas, ni pour le gérant ni pour le responsable
  const B = require('../serveur/bons');
  B.rapportZ(M.cfg(), { largeur:48 }, M.rapportPour(x.admin)); B.rapportZ(M.cfg(), { largeur:48 }, R);
});
