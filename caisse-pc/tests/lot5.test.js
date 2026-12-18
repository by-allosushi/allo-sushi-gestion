'use strict';
/* Lot 5 : annulations en cuisine et sortie au passe (E4-B). Essais E4 et E9 n° 4 :
   « Servi » accepté même si rien n'est prêt (tous les plats passaient « prêts et servis » à la même seconde) ;
   un plat prêt annulé disparaissait sans prévenir et comptait tout de suite en perte ; tout titulaire du droit « Cuisine » pouvait sortir. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stockage } = require('../serveur/stockage');
const { Metier } = require('../serveur/metier');

function nouveau(){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-lot5-'));
  const s = new Stockage(dir);
  const diffus = [], imprimes = [];
  const M = new Metier(s, { imprimer:(q, d)=>imprimes.push([q, d]), versSync:()=>{}, diffuser:(t, d)=>diffus.push([t, d]) });
  M.premierAdmin('Gérant', '2468');
  const admin = s.liste('staff').find(x=>x.role === 'admin');
  const cree = (nom, role, pin, extra)=>s.get('staff', M.enregistrerStaff(admin, Object.assign({ nom, role, pin }, extra || {})).id);
  const resp = cree('Yacine', 'responsable', '5555'), caissier = cree('Nabil', 'caissier', '4444'), serveur = cree('Sara', 'serveur', '3333');
  const cuis = cree('Karim', 'cuisine', '1111');
  const passeur = cree('Lamine', 'cuisine', '7777', { droits:{ cuisine:false, passeur:true } });
  return { dir, s, M, admin, resp, caissier, serveur, cuis, passeur, diffus, imprimes };
}
const plat = (M, poste)=>M.s.liste('arts').find(a=>!(a.options || []).some(g=>g.oblig) && !(a.formule || []).length && a.prix > 0 && !a.epuise && (!poste || M.posteDe(a) === poste));
function envoyee(M, qui, type, items, extra){
  const c = M.creerCmd(qui, Object.assign({ type }, type === 'salle' ? { table:String((extra && extra.table) || '1'), forcer:true } : {}, extra || {}));
  M.ajouterLignes(qui, c.id, items);
  return M.envoyer(qui, c.id);
}
const accord = (st, pin)=>({ staff:st.id, pin });

test('lot 5 (essai E4) : « Servi » sur une commande sans plat prêt est refusé par le serveur ; rien ne passe « prêt » ni « servi »', ()=>{
  const { M, passeur, caissier } = nouveau();
  const c = envoyee(M, caissier, 'emporter', [{ art:plat(M, 'sushi').id }]);
  assert.throws(()=>M.sortie(passeur, { id:c.id }), /Sortie refusée : 1 plat\(s\) pas encore coché/);
  const y = M.cmd(c.id);
  assert.ok(!y.sortie);
  assert.ok(y.lignes[0].parts.every(p=>p.statut === 'attente' && !p.pretLe && !p.serviLe), 'aucune heure remplie');
});

test('lot 5 : prêt du cuisinier ne suffit pas — il faut le coche du passeur ; la sortie ne touche jamais l\'heure « prêt »', ()=>{
  const { M, passeur, caissier, cuis } = nouveau();
  const c = envoyee(M, caissier, 'emporter', [{ art:plat(M, 'sushi').id }, { art:plat(M, 'wok').id }]);
  M.statutParts(cuis, { id:c.id, statut:'pret' });
  const pretLe = M.cmd(c.id).lignes.map(l=>l.parts[0].pretLe);
  assert.throws(()=>M.sortie(passeur, { id:c.id }), /pas encore coché/);
  M.cocher(passeur, { id:c.id, lid:c.lignes[0].id });
  assert.throws(()=>M.sortie(passeur, { id:c.id }), /1 plat\(s\) pas encore coché/, 'un plat coché sur deux : toujours refusé');
  M.cocher(passeur, { id:c.id, lid:c.lignes[1].id });
  const y = M.sortie(passeur, { id:c.id });
  assert.strictEqual(y.sortie.par, 'Lamine');
  assert.ok(y.lignes.every(l=>l.parts.every(p=>p.statut === 'servi' && p.coche && p.coche.par === 'Lamine')));
  assert.deepStrictEqual(y.lignes.map(l=>l.parts[0].pretLe), pretLe, 'l\'heure « prêt » reste celle du cuisinier');
});

test('lot 5 : l\'appel du serveur part quand le passeur a tout coché, pas quand les cuisiniers ont fini', ()=>{
  const { M, passeur, serveur, cuis, diffus } = nouveau();
  const c = envoyee(M, serveur, 'salle', [{ art:plat(M, 'sushi').id }]);
  M.statutParts(cuis, { id:c.id, statut:'pret' });
  assert.ok(!diffus.some(([t, d])=>t === 'appel' && d.id === c.id), 'pas d\'appel au « prêt » du cuisinier');
  M.cocher(passeur, { id:c.id });
  const ap = diffus.filter(([t, d])=>t === 'appel' && d.id === c.id);
  assert.strictEqual(ap.length, 1); assert.strictEqual(ap[0][1].serveurId, serveur.id);
  M.cocher(passeur, { id:c.id });   // re-cocher : pas de deuxième appel
  assert.strictEqual(diffus.filter(([t, d])=>t === 'appel' && d.id === c.id).length, 1);
});

test('lot 5 (3 bis) : « prêt » oublié — le coche du passeur ferme le bon, l\'heure du coche devient l\'heure de fin, l\'oubli est compté ; alerte au responsable au-delà du seuil ; aucun blocage du cuisinier', ()=>{
  const { M, s, passeur, caissier, cuis, resp, admin } = nouveau();
  M.presenceCuisine(cuis, { poste:'sushi' });
  const sushi = plat(M, 'sushi').id;
  const cmds = [1, 2, 3, 4].map(()=>envoyee(M, caissier, 'emporter', [{ art:sushi }]));
  assert.strictEqual(cmds[0].lignes[0].parts[0].cuisinier, cuis.id);
  // le cuisinier n'est pas bloqué : il lance un autre bon alors que le premier n'est pas « prêt »
  M.statutParts(cuis, { id:cmds[1].id, statut:'encours' });
  const y = M.cocher(passeur, { id:cmds[0].id });
  const p = y.lignes[0].parts[0];
  assert.strictEqual(p.statut, 'pret'); assert.ok(p.pretPasseur); assert.strictEqual(p.pretLe, p.coche.le, 'fin de préparation = heure du coche (I-30)');
  assert.strictEqual(p.oubliDe, cuis.id);
  assert.strictEqual(M.oublisDuJour(cuis.id), 1);
  // seuil réglé à 2 (valeur de départ) : alerte au 3e oubli, une seule fois
  M.cocher(passeur, { id:cmds[1].id });
  assert.ok(!M.alertesPour(resp).some(a=>a.type === 'oublisPret'));
  M.cocher(passeur, { id:cmds[2].id });
  M.cocher(passeur, { id:cmds[3].id });
  const al = M.alertesPour(resp).filter(a=>a.type === 'oublisPret');
  assert.strictEqual(al.length, 1, 'le responsable reçoit l\'alerte'); assert.match(al[0].texte, /Karim a oublié « prêt » 3 fois/);
  assert.ok(M.alertesPour(admin).some(a=>a.type === 'oublisPret'), 'le gérant aussi');
  // la sortie ne remplit jamais l'heure « prêt » : elle reste celle du coche
  M.sortie(passeur, { id:cmds[0].id });
  assert.strictEqual(M.cmd(cmds[0].id).lignes[0].parts[0].pretLe, p.coche.le);
  // rapport : oublis comptés pour le cuisinier ; temps du poste calculés sur l'heure du coche
  assert.strictEqual(M.rapport().oublis.Karim, 4);
  // seuil réglable par le gérant seul
  assert.throws(()=>M.enregistrerCfg(resp, { delais:{ oublisAlerte:5 } }), /gérant/);
  M.enregistrerCfg(admin, { delais:{ oublisAlerte:5 } });
  assert.strictEqual(M.reglagesDelais().oublisAlerte, 5);
  void s;
});

test('lot 5 : un coche retiré par erreur rend le plat au cuisinier ; « pas prêt » du cuisinier retire le coche', ()=>{
  const { M, passeur, caissier, cuis } = nouveau();
  const c = envoyee(M, caissier, 'emporter', [{ art:plat(M, 'sushi').id }]);
  M.cocher(passeur, { id:c.id });
  let p = M.cocher(passeur, { id:c.id, annuler:true }).lignes[0].parts[0];
  assert.strictEqual(p.statut, 'attente'); assert.ok(!p.coche && !p.pretLe && !p.pretPasseur);
  M.statutParts(cuis, { id:c.id, statut:'pret' });
  M.cocher(passeur, { id:c.id });
  p = M.statutParts(cuis, { id:c.id, statut:'attente' }).lignes[0].parts[0];
  assert.ok(!p.coche, 'le plat repart en cuisine : il n\'est plus au passe');
  assert.throws(()=>M.statutParts(cuis, { id:c.id, statut:'servi' }) && M.sortie(passeur, { id:c.id }), /pas encore coché/, '« servi » ne passe plus par l\'écran cuisine');
});

test('lot 5 (4) : droit « Passeur » séparé du droit « Cuisine » ; remplaçant identifié par son PIN, son nom sur le coche et la sortie', ()=>{
  const { M, caissier, cuis, serveur, resp, passeur } = nouveau();
  assert.ok(M.droitsDe(caissier).cuisine && !M.droitsDe(caissier).passeur, 'le caissier garde « Cuisine » mais pas « Passeur »');
  assert.ok(!M.droitsDe(cuis).passeur);
  assert.ok(M.droitsDe(resp).passeur, 'responsable : passeur par défaut');
  assert.ok(M.droitsDe(passeur).passeur && !M.droitsDe(passeur).cuisine);
  const c = envoyee(M, caissier, 'emporter', [{ art:plat(M, 'sushi').id }]);
  assert.throws(()=>M.cocher(caissier, { id:c.id }), /ACCORD:passeur/);
  assert.throws(()=>M.cocher(caissier, { id:c.id, accord:accord(cuis, '0000') }), /PIN incorrect/);
  // un serveur pas connecté aujourd'hui ne peut pas remplacer le passeur
  assert.throws(()=>M.cocher(caissier, { id:c.id, accord:accord(serveur, '3333') }), /ne peut pas remplacer le passeur/);
  // le chef (cuisinier) remplace avec son PIN, sur l'appareil du caissier
  const y = M.cocher(caissier, { id:c.id, accord:accord(cuis, '1111') });
  assert.strictEqual(y.lignes[0].parts[0].coche.par, 'Karim');
  assert.throws(()=>M.sortie(caissier, { id:c.id }), /ACCORD:passeur/);
  const z = M.sortie(caissier, { id:c.id, accord:accord(cuis, '1111') });
  assert.strictEqual(z.sortie.par, 'Karim');
  // un employé présent aujourd'hui (connecté à la caisse) peut aussi remplacer
  M.connexion(serveur.id, '3333', 'Tablette', 'ap-t1');
  const c2 = envoyee(M, caissier, 'emporter', [{ art:plat(M, 'sushi').id }]);
  assert.strictEqual(M.cocher(caissier, { id:c2.id, accord:accord(serveur, '3333') }).lignes[0].parts[0].coche.par, 'Sara');
});

test('lot 5 (essai E4) : un plat prêt annulé → bandeau rouge sur son poste jusqu\'au « vu », alerte au passeur ; « prêt tout de suite », pas une perte avant la clôture', ()=>{
  const { M, caissier, cuis, passeur, resp, admin, diffus } = nouveau();
  const sushi = plat(M, 'sushi'), wok = plat(M, 'wok');
  const c = envoyee(M, caissier, 'emporter', [{ art:sushi.id }, { art:wok.id }]);
  M.statutParts(cuis, { id:c.id, lid:c.lignes[0].id, statut:'pret' });
  M.annulerLigne(caissier, { id:c.id, lid:c.lignes[0].id, motif:'Client parti', accord:accord(resp, '5555') });
  // bandeau sur le poste sushi seulement, envoyé aux écrans cuisine et au passeur, pas aux serveurs
  const al = M.alertesCuisine();
  assert.strictEqual(al.length, 1); assert.deepStrictEqual(al[0].postes, ['sushi']); assert.match(al[0].texte, /ANNULÉ : 1 x /);
  assert.strictEqual(M.alertesCuisinePour(passeur).length, 1, 'le passeur la voit');
  assert.strictEqual(M.alertesCuisinePour(M.s.get('staff', M.s.liste('staff').find(x=>x.nom === 'Sara').id)).length, 0);
  assert.ok(diffus.some(([t])=>t === 'alertesCuisine'));
  assert.throws(()=>M.alerteCuisineVue(cuis, { id:al[0].id, poste:'wok' }), /ne concerne pas/);
  M.alerteCuisineVue(cuis, { id:al[0].id, poste:'sushi' });
  assert.strictEqual(M.alertesCuisine().length, 0, 'disparaît après le « vu » du cuisinier');
  // prêt tout de suite, pas une perte
  const pd = M.pretsDeSuite();
  assert.strictEqual(pd.length, 1); assert.strictEqual(pd[0].nom, sushi.nom); assert.strictEqual(pd[0].prix, sushi.prix);
  assert.strictEqual(M.pretsDeSuitePour(caissier).length, 1, 'visible sur les caisses');
  assert.strictEqual(M.pretsDeSuitePour(cuis).length, 0);
  const R = M.rapport();
  assert.strictEqual(R.totPertes, 0, 'pas de perte avant la clôture');
  assert.strictEqual(R.pretsDeSuite.dispo.nb, 1);
  // le reste de la commande sort normalement
  M.cocher(passeur, { id:c.id });
  M.sortie(passeur, { id:c.id });
  M.payer(caissier, { id:c.id, mode:'tpe' });
  assert.strictEqual(M.rapport().annulations[0].perte, false, 'annulation notée, pas encore une perte');
  assert.strictEqual(M.rapport().totPertes, 0);
  // clôture : invendu → perte « commande annulée », comptée ce jour-là
  const j = M.jourCourant();
  M.compterTiroir(caissier, { vide:true });
  M.cloturer(admin, { jour:j });
  const R2 = M.rapport(j);
  assert.strictEqual(R2.totPertes, sushi.prix);
  assert.ok(R2.pertes.some(p=>p.motif === 'Commande annulée' && p.valeur === sushi.prix));
  assert.strictEqual(R2.annulations[0].perte, true);
  assert.strictEqual(M.s.get('pretsDeSuite', pd[0].id).statut, 'perte');
  assert.ok(M.s.liste('actions').some(a=>/Perte « commande annulée »/.test(a.quoi || a.texte || '')), 'journalisée');
});

test('lot 5 : un plat pas commencé annulé est simplement retiré — ni « prêt tout de suite », ni perte', ()=>{
  const { M, caissier, resp } = nouveau();
  const c = envoyee(M, caissier, 'emporter', [{ art:plat(M, 'sushi').id }, { art:plat(M, 'wok').id }]);
  M.annulerLigne(caissier, { id:c.id, lid:c.lignes[0].id, motif:'Erreur', accord:accord(resp, '5555') });
  assert.strictEqual(M.pretsDeSuite().length, 0);
  assert.strictEqual(M.cmd(c.id).lignes[0].annule.perte, false);
  assert.strictEqual(M.alertesCuisine().length, 1, 'le bandeau prévient quand même le poste');
});

test('lot 5 : commande entière annulée après envoi → bandeau sur chaque poste, plats commencés en « prêt tout de suite »', ()=>{
  const { M, caissier, cuis, resp } = nouveau();
  const c = envoyee(M, caissier, 'emporter', [{ art:plat(M, 'sushi').id }, { art:plat(M, 'wok').id }]);
  M.statutParts(cuis, { id:c.id, lid:c.lignes[1].id, statut:'encours' });
  M.annulerCmd(caissier, { id:c.id, motif:'Client injoignable', accord:accord(resp, '5555') });
  const al = M.alertesCuisine();
  assert.strictEqual(al.length, 1); assert.deepStrictEqual(al[0].postes.sort(), ['sushi', 'wok']); assert.match(al[0].texte, /COMMANDE ANNULÉE/);
  assert.strictEqual(M.alertesCuisinePour(cuis).length, 1, 'arrive à l\'écran cuisine même si la commande est annulée');
  assert.deepStrictEqual(M.pretsDeSuite().map(p=>p.art), [c.lignes[1].art], 'seul le plat en préparation est proposé');
});

test('lot 5 : modification après envoi (allergie, note, table) → bandeau rouge sur les postes concernés', ()=>{
  const { M, serveur, cuis } = nouveau();
  const c = envoyee(M, serveur, 'salle', [{ art:plat(M, 'wok').id }], { table:'7' });
  M.majCmd(serveur, { id:c.id, allergie:'Arachide' });
  const al = M.alertesCuisine();
  assert.strictEqual(al.length, 1); assert.deepStrictEqual(al[0].postes, ['wok']); assert.match(al[0].texte, /ALLERGIE : Arachide/);
  M.majCmd(serveur, { id:c.id, couverts:3 });
  assert.strictEqual(M.alertesCuisine().length, 1, 'un changement sans effet en cuisine ne crée pas de bandeau');
  M.alerteCuisineVue(cuis, { id:al[0].id, poste:'wok' });
  assert.strictEqual(M.alertesCuisine().length, 0);
});

test('lot 5 : vente d\'un « prêt tout de suite » avec remise validée par un responsable ; le plat passe par le passe', ()=>{
  const { M, caissier, cuis, resp, passeur, admin } = nouveau();
  const sushi = plat(M, 'sushi');
  const a = envoyee(M, caissier, 'emporter', [{ art:sushi.id }]);
  M.statutParts(cuis, { id:a.id, statut:'pret' });
  M.annulerLigne(caissier, { id:a.id, lid:a.lignes[0].id, motif:'Client parti', accord:accord(resp, '5555') });
  const pid = M.pretsDeSuite()[0].id;
  const b = M.creerCmd(caissier, { type:'emporter' });
  assert.throws(()=>M.vendrePretDeSuite(caissier, { pid, id:a.id }), /commande d'où vient/);
  assert.throws(()=>M.vendrePretDeSuite(caissier, { pid, id:b.id, remise:30 }), /ACCORD:responsable/);
  assert.throws(()=>M.vendrePretDeSuite(caissier, { pid, id:b.id, remise:30, accord:accord(caissier, '4444') }), /validée par un responsable/);
  const y = M.vendrePretDeSuite(caissier, { pid, id:b.id, remise:30, accord:accord(resp, '5555') });
  const l = y.lignes[0];
  assert.strictEqual(l.prix, Math.round(sushi.prix * 0.7)); assert.strictEqual(l.statut, 'envoye'); assert.strictEqual(l.parts[0].statut, 'pret');
  assert.strictEqual(l.remisePDS.accord, 'Yacine');
  assert.strictEqual(M.pretsDeSuite().length, 0, 'retiré de la liste');
  assert.throws(()=>M.vendrePretDeSuite(caissier, { pid, id:b.id }), /déjà vendu/);
  assert.throws(()=>M.sortie(passeur, { id:b.id }), /pas encore coché/, 'même déjà prêt, il est coché au passe');
  M.cocher(passeur, { id:b.id }); M.sortie(passeur, { id:b.id });
  M.payer(caissier, { id:b.id, mode:'tpe' });
  const R = M.rapport();
  assert.strictEqual(R.pretsDeSuite.vendu.nb, 1);
  assert.ok(R.remises.some(r=>r.accord === 'Yacine' && r.valeur === sushi.prix - Math.round(sushi.prix * 0.7)), 'la remise apparaît au rapport');
  assert.ok(!(R.tempsPrep.sushi && R.tempsPrep.sushi.n > 1), 'le plat revendu ne fausse pas les temps de préparation');
  // vente sans remise : pas d'accord demandé
  const c = envoyee(M, caissier, 'emporter', [{ art:sushi.id }]);
  M.statutParts(cuis, { id:c.id, statut:'pret' });
  M.annulerLigne(admin, { id:c.id, lid:c.lignes[0].id, motif:'Doublon' });
  const d = M.creerCmd(caissier, { type:'emporter' });
  assert.strictEqual(M.vendrePretDeSuite(caissier, { pid:M.pretsDeSuite()[0].id, id:d.id }).lignes[0].prix, sushi.prix);
});

test('lot 5 : « prêt tout de suite » en repas du personnel, dans la limite du quota ; au-delà, accord du gérant', ()=>{
  const { M, caissier, cuis, resp, admin, serveur } = nouveau();
  const sushi = plat(M, 'sushi');
  const deux = [0, 1].map(()=>{ const c = envoyee(M, caissier, 'emporter', [{ art:sushi.id }]); M.statutParts(cuis, { id:c.id, statut:'pret' }); M.annulerLigne(admin, { id:c.id, lid:c.lignes[0].id, motif:'Annulé' }); return c; });
  void deux;
  const [p1, p2] = M.pretsDeSuite();
  M.repasPretDeSuite(caissier, { pid:p1.id, staff:serveur.id });
  assert.strictEqual(M.s.get('pretsDeSuite', p1.id).statut, 'personnel');
  assert.throws(()=>M.repasPretDeSuite(caissier, { pid:p2.id, staff:serveur.id }), /ACCORD:gerant/, 'quota de 1 repas par jour atteint');
  assert.throws(()=>M.repasPretDeSuite(caissier, { pid:p2.id, staff:serveur.id, accord:accord(resp, '5555') }), /seul le gérant/);
  M.repasPretDeSuite(caissier, { pid:p2.id, staff:serveur.id, accord:accord(admin, '2468') });
  assert.strictEqual(M.rapport().pretsDeSuite.personnel.nb, 2);
  assert.strictEqual(M.rapport().totPertes, 0);
});

test('lot 5 : remise au livreur refusée tant que tout n\'est pas coché', ()=>{
  const { M, admin, passeur, caissier } = nouveau();
  const lv = M.enregistrerLivreur(admin, { nom:'Hamid', tel:'0555111222', parCourse:200 });
  const c = envoyee(M, caissier, 'livraison', [{ art:plat(M, 'sushi').id }], { client:{ tel:'0661000000', nom:'Client', adresse:'Cité' } });
  assert.throws(()=>M.departLivraison(admin, { id:c.id, livreur:lv.id }), /pas encore coché/);
  assert.ok(!M.cmd(c.id).livreurId, 'rien n\'a changé sur la commande');
  M.cocher(passeur, { id:c.id });
  const y = M.departLivraison(admin, { id:c.id, livreur:lv.id });
  assert.ok(y.sortie && y.lignes[0].parts[0].statut === 'servi');
});

test('lot 5 : qui voit quoi — oublis par cuisinier avec le bloc « attente au passe » ; montants des « prêt tout de suite » cachés au responsable', ()=>{
  const { M, caissier, resp, passeur, cuis } = nouveau();
  const c = envoyee(M, caissier, 'emporter', [{ art:plat(M, 'sushi').id }]);
  M.statutParts(cuis, { id:c.id, statut:'pret' });
  M.annulerLigne(caissier, { id:c.id, lid:c.lignes[0].id, motif:'Parti', accord:accord(resp, '5555') });
  const c2 = envoyee(M, caissier, 'emporter', [{ art:plat(M, 'sushi').id }]);
  M.cocher(passeur, { id:c2.id });
  const Rr = M.rapportPour(resp);
  assert.ok(Rr.oublis, 'le responsable voit les oublis (bloc « passe » par défaut)');
  assert.ok(Rr.pretsDeSuite && Rr.pretsDeSuite.dispo.nb === 1 && Rr.pretsDeSuite.dispo.valeur === undefined, 'nombre oui, montant non');
  const Rc = M.rapportPour(caissier);
  assert.ok(!Rc.oublis && !Rc.pretsDeSuite);
});
