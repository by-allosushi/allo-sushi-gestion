'use strict';
/* Tests des nouveautés de la version 2 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stockage } = require('../serveur/stockage');
const { Metier } = require('../serveur/metier');

function nouveau(){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-v2-'));
  const imprimes = [], diffus = [], syncs = [];
  const s = new Stockage(dir);
  const M = new Metier(s, { imprimer:(q, d)=>imprimes.push([q, d]), versSync:(c, id, v)=>syncs.push([c, id, v]), diffuser:(t, d)=>diffus.push([t, d]) });
  M.premierAdmin('Gérant', '1234');
  const admin = s.liste('staff')[0];
  M.enregistrerStaff(admin, { nom:'Nabil', role:'caissier', pin:'4444', provisoire:false });
  M.enregistrerStaff(admin, { nom:'Amina', role:'serveur', pin:'3333', provisoire:false });
  M.enregistrerStaff(admin, { nom:'Karim', role:'cuisine', pin:'2222', poste:'wok', provisoire:false });
  M.enregistrerStaff(admin, { nom:'Yacine', role:'cuisine', pin:'2223', poste:'wok', provisoire:false });
  M.enregistrerStaff(admin, { nom:'Sara', role:'responsable', pin:'5555', provisoire:false });
  const par = (n)=>s.liste('staff').find(x=>x.nom === n);
  return { dir, s, M, admin, caissier:par('Nabil'), serveur:par('Amina'), k1:par('Karim'), k2:par('Yacine'), resp:par('Sara'), imprimes, diffus, syncs };
}
const unWok = (M)=>M.carte().arts.find(a=>!a.formule.length && !(a.options || []).some(g=>g.oblig) && M.posteDe(a) === 'wok');
const unSushi = (M)=>M.carte().arts.find(a=>!a.formule.length && !(a.options || []).some(g=>g.oblig) && M.posteDe(a) === 'sushi');
const uneBoisson = (M)=>M.carte().arts.find(a=>!a.formule.length && !(a.options || []).some(g=>g.oblig) && M.posteDe(a) === 'bar');

test('plan de salle créé depuis l\'ancienne config, et modifiable', ()=>{
  const { M, admin } = nouveau();
  assert.strictEqual(M.tablesListe().length, 12);
  M.enregistrerSalle(admin, { zones:[{ id:'s', nom:'Salle' }], tables:[{ nom:'1', x:10, y:10 }, { nom:'2', forme:'rond' }, { nom:'T3', forme:'long', l:220 }] });
  assert.deepStrictEqual(M.tablesListe().map(t=>t.id), ['1', '2', 'T3']);
  assert.throws(()=>M.enregistrerSalle(admin, { tables:[{ nom:'1' }, { nom:'1' }] }), /même nom/);
});

test('code PIN donné par le gérant = provisoire, l\'employé le change', ()=>{
  const { M, admin, s } = nouveau();
  M.enregistrerStaff(admin, { nom:'Lina', role:'serveur', pin:'7777' });
  const lina = s.liste('staff').find(x=>x.nom === 'Lina');
  const co = M.connexion(lina.id, '7777');
  assert.strictEqual(co.moi.changerPin, true);
  assert.throws(()=>M.changerPin(lina, { pin:'1234' }), /trop facile/);
  const moi = M.changerPin(s.get('staff', lina.id), { pin:'8642' });
  assert.strictEqual(moi.changerPin, false);
  assert.ok(M.connexion(lina.id, '8642').jeton);
});

test('regrouper 3 tables : une commande « 5+6+7 », libérées au paiement', ()=>{
  const { M, serveur, caissier } = nouveau();
  const a = unWok(M);
  const c6 = M.creerCmd(serveur, { type:'salle', table:'6' });
  M.ajouterLignes(serveur, c6.id, [{ art:a.id }]);
  const c7 = M.creerCmd(serveur, { type:'salle', table:'7' });
  M.ajouterLignes(serveur, c7.id, [{ art:a.id, qte:2 }]);
  let g = M.regrouper(serveur, { tables:['5', '6', '7'], couverts:11 });
  assert.strictEqual(g.table, '5+6+7');
  assert.strictEqual(g.lignes.reduce((s, l)=>s + l.qte, 0), 3);
  assert.strictEqual(M.cmdOuverteSurTable('5').id, g.id);
  assert.strictEqual(M.cmdOuverteSurTable('7').id, g.id);
  assert.strictEqual(M.s.liste('cmd').filter(c=>c.statut === 'ouverte').length, 1);
  M.envoyer(serveur, g.id);
  M.payer(caissier, { id:g.id, mode:'especes' });
  assert.strictEqual(M.cmdOuverteSurTable('5'), undefined);
  // transfert
  const c = M.creerCmd(serveur, { type:'salle', table:'1' });
  M.transferer(serveur, { id:c.id, table:'2' });
  assert.strictEqual(M.cmd(c.id).table, '2');
  M.creerCmd(serveur, { type:'salle', table:'3' });
  assert.throws(()=>M.transferer(serveur, { id:c.id, table:'3' }), /occupée/);
});

test('envoi en plusieurs temps : la suite attend, puis part', ()=>{
  const { M, serveur, imprimes } = nouveau();
  const c = M.creerCmd(serveur, { type:'salle', table:'4' });
  M.ajouterLignes(serveur, c.id, [{ art:unSushi(M).id }, { art:unWok(M).id, tenir:true }]);
  let x = M.envoyer(serveur, c.id);
  assert.strictEqual(x.lignes.filter(l=>l.statut === 'envoye').length, 1);
  assert.ok(x.suite.length > 0);
  assert.strictEqual(imprimes.filter(i=>i[0] === 'cuisine').length, 1);
  x = M.envoyer(serveur, c.id, { suite:true });
  assert.strictEqual(x.envois, 2);
  assert.strictEqual(x.suite, '');
});

test('répartition : le bon va au cuisinier du poste le moins chargé ; réaffectation ; refaire ; appel du serveur', ()=>{
  const { M, admin, serveur, k1, k2, diffus, imprimes } = nouveau();
  M.presenceCuisine(k1, { poste:'wok' }); M.presenceCuisine(k2, { poste:'wok' });
  const w = unWok(M);
  const c1 = M.envoyer(serveur, M.ajouterLignes(serveur, M.creerCmd(serveur, { type:'salle', table:'1' }).id, [{ art:w.id, qte:3 }]).id);
  const c2 = M.envoyer(serveur, M.ajouterLignes(serveur, M.creerCmd(serveur, { type:'salle', table:'2' }).id, [{ art:w.id }]).id);
  const q1 = c1.lignes[0].parts[0].cuisinier, q2 = c2.lignes[0].parts[0].cuisinier;
  assert.ok(q1 && q2 && q1 !== q2, 'deux cuisiniers différents');
  const r = M.reaffecter(k1, { id:c2.id, poste:'wok', cuisinier:q1 });
  assert.strictEqual(r.lignes[0].parts[0].cuisinier, q1);
  // prêt puis coché au passe -> appel automatique du serveur (lot 5, décision E4 §13.2 : l'appel part au coche du passeur)
  M.statutParts(k1, { id:c2.id, statut:'pret' });
  assert.ok(!diffus.some(d=>d[0] === 'appel' && d[1].id === c2.id), 'pas d\'appel tant que le passeur n\'a pas coché');
  M.cocher(admin, { id:c2.id });
  assert.ok(diffus.some(d=>d[0] === 'appel' && d[1].id === c2.id && d[1].serveurId === serveur.id));
  // bon à refaire
  const rf = M.refaire(k1, { id:c2.id, lid:c2.lignes[0].id, motif:'Tombé' });
  assert.strictEqual(rf.lignes[0].parts[0].statut, 'attente');
  assert.ok(imprimes.some(i=>i[0] === 'refaire'));
  assert.ok(M.rapport().totPertes >= 0);
  assert.throws(()=>M.refaire(k1, { id:c2.id, lid:c2.lignes[0].id }), /Raison/);
});

test('pause d\'un poste : délai rallongé et plats retirés des commandes clients', ()=>{
  const { M, k1, serveur } = nouveau();
  const c = M.ajouterLignes(serveur, M.creerCmd(serveur, { type:'emporter' }).id, [{ art:unWok(M).id }]);
  const d0 = M.delaiPrep(c);
  M.pausePoste(k1, { poste:'wok', minutes:20 });
  assert.ok(M.delaiPrep(c) >= d0 + 20);
  assert.ok(M.menuClient().arts.find(a=>a.id === unWok(M).id).epuise);
  M.pausePoste(k1, { poste:'wok', minutes:0 });
  assert.deepStrictEqual(M.pauses(), {});
});

test('happy hour, plat du jour, portions restantes → épuisé automatique', ()=>{
  const { M, admin, serveur } = nouveau();
  const a = unSushi(M);
  M.enregistrerCfg(admin, { happyHours:[{ nom:'HH', debut:'00:00', fin:'23:59', pct:20, cats:[a.cat] }] });
  let c = M.ajouterLignes(serveur, M.creerCmd(serveur, { type:'emporter' }).id, [{ art:a.id }]);
  const premiers = [c.id];
  assert.strictEqual(c.lignes[0].prix, Math.round(a.prix * 0.8));
  M.enregistrerCfg(admin, { happyHours:[], platDuJour:{ art:a.id, prix:500 } });
  c = M.ajouterLignes(serveur, M.creerCmd(serveur, { type:'emporter' }).id, [{ art:a.id }]);
  assert.strictEqual(c.lignes[0].prix, 500);
  premiers.push(c.id);
  M.stockArt(admin, a.id, 4);   // 2 déjà dans des paniers non envoyés
  c = M.ajouterLignes(serveur, M.creerCmd(serveur, { type:'emporter' }).id, [{ art:a.id, qte:2 }]);
  assert.throws(()=>M.ajouterLignes(serveur, M.creerCmd(serveur, { type:'emporter' }).id, [{ art:a.id }]), /il ne reste que 0/);
  M.envoyer(serveur, c.id);
  assert.strictEqual(M.s.get('arts', a.id).stock, 2);
  for(const id of premiers) M.envoyer(serveur, id);
  assert.strictEqual(M.s.get('arts', a.id).epuise, true);
});

test('promo, bon cadeau, fidélité, pourboire', ()=>{
  const { M, admin, caissier, serveur } = nouveau();
  const a = unWok(M);
  M.enregistrerPromo(admin, { code:'noel', type:'pct', val:10, max:1 });
  let c = M.ajouterLignes(serveur, M.creerCmd(serveur, { type:'emporter' }).id, [{ art:a.id, qte:2 }]);
  c = M.appliquerCode(serveur, { id:c.id, code:'NOEL' });
  assert.strictEqual(c.total, Math.round(a.prix * 2 * 0.9));
  const c2 = M.ajouterLignes(serveur, M.creerCmd(serveur, { type:'emporter' }).id, [{ art:a.id }]);
  assert.throws(()=>M.appliquerCode(serveur, { id:c2.id, code:'NOEL' }), /nombre de fois/);
  // bon cadeau
  const b = M.vendreBon(caissier, { montant:5000, mode:'especes' });
  M.envoyer(serveur, c.id);
  c = M.payer(caissier, { id:c.id, mode:'bon', bon:b.code, montant:c.total });
  assert.strictEqual(c.statut, 'payee');
  assert.strictEqual(M.s.get('bons', b.code).solde, 5000 - c.total);
  // fidélité
  M.enregistrerCfg(admin, { fidelite:{ actif:true, daParPoint:100, seuil:10, valeur:300 } });
  let f = M.ajouterLignes(serveur, M.creerCmd(serveur, { type:'emporter', client:{ tel:'0555 11 22 33', nom:'Ali' } }).id, [{ art:a.id, qte:3 }]);
  M.envoyer(serveur, f.id);
  f = M.payer(caissier, { id:f.id, mode:'especes', recu:10000, pourboire:200 });
  assert.ok(M.s.get('clients', '0555112233').points >= 10);
  assert.strictEqual(f.paiements[0].rendu, 10000 - f.total - 200);
  let g = M.ajouterLignes(serveur, M.creerCmd(serveur, { type:'emporter', client:{ tel:'0555112233' } }).id, [{ art:a.id, qte:3 }]);
  g = M.utiliserPoints(caissier, { id:g.id });
  assert.strictEqual(M.valeurRemise(g), 300);
  const R = M.rapport();
  assert.strictEqual(R.pourboires, 200);
  assert.strictEqual(R.ventesBons, 5000);
});

test('ouverture + clôture avec comptage des billets et écart', ()=>{
  const { M, caissier, serveur } = nouveau();
  M.ouvrirService(caissier, { billets:{ 1000:2, 500:2 }, checklist:[true, true], temperatures:[3, 9, -20] });
  const so = M.etatService();
  assert.strictEqual(so.ouverture.fond, 3000);
  assert.deepStrictEqual(so.ouverture.alertes, ['Frigo wok : 9 °C']);
  const c = M.ajouterLignes(serveur, M.creerCmd(serveur, { type:'emporter' }).id, [{ art:unWok(M).id }]);
  M.envoyer(serveur, c.id);
  M.payer(caissier, { id:c.id, mode:'especes' });
  assert.throws(()=>M.sortieCaisse(caissier, { montant:500, motif:'Pain' }), /ACCORD/);
  M.sortieCaisse(caissier, { montant:500, motif:'Pain', accord:{ staff:M.s.liste('staff').find(x=>x.nom === 'Sara').id, pin:'5555' } });
  M.tiroirSansVente(caissier, { motif:'Monnaie' });
  const att = 3000 + c.total - 500;
  const R = M.cloturer(caissier, { billets:{ 1000:Math.floor(att / 1000) }, commentaire:'ok' });
  // lot 2 : comptage à l'aveugle — le caissier qui a compté ne reçoit ni l'attendu ni l'écart ; ils sont gardés pour le gérant
  assert.strictEqual(R.cloture.compte.attendu, undefined); assert.strictEqual(R.cloture.compte.ecart, undefined); assert.strictEqual(R.especesAttendues, undefined);
  const Z = M.s.get('jours', R.jour).z;
  assert.strictEqual(Z.compte.attendu, att);
  assert.strictEqual(Z.compte.ecart, Math.floor(att / 1000) * 1000 - att);
  assert.strictEqual(R.tiroirs, 1);
});

test('mode formation : rien ne part en cuisine, rien ne compte', ()=>{
  const { M, admin, serveur, imprimes, syncs } = nouveau();
  M.formation(admin, { staff:serveur.id, actif:true });
  const moi = M.s.get('staff', serveur.id);
  const c = M.ajouterLignes(moi, M.creerCmd(moi, { type:'emporter' }).id, [{ art:unWok(M).id }]);
  assert.ok(c.formation);
  M.envoyer(moi, c.id);
  assert.strictEqual(imprimes.filter(i=>i[0] === 'cuisine').length, 0);
  assert.strictEqual(M.rapport().ouvertes.length, 0);
  assert.ok(!syncs.some(x=>x[0] === 'pos_commandes'));
});

test('tablette à table : commande à valider par le serveur ; QR ; direct', ()=>{
  const { M, admin, serveur, imprimes, diffus } = nouveau();
  const { jeton } = M.activerTablette(admin, { table:'8' });
  const a = unSushi(M);
  M.enregistrerCfg(admin, { enligne:{ tablette:'validation' } });
  const r = M.commandeClient({ jeton, items:[{ art:a.id, qte:2 }] });
  assert.strictEqual(r.cmd.statut, 'a_valider');
  assert.ok(diffus.some(d=>d[0] === 'arrivee'));
  assert.strictEqual(imprimes.filter(i=>i[0] === 'cuisine').length, 0);
  const c = M.validerClient(serveur, { id:r.cmd.id });
  assert.strictEqual(c.statut, 'ouverte');
  assert.strictEqual(c.serveur, 'Amina');
  assert.strictEqual(imprimes.filter(i=>i[0] === 'cuisine').length, 1);
  // QR, envoi direct
  const qr = M.qrTables(admin).find(q=>q.table === '9');
  M.enregistrerCfg(admin, { enligne:{ qr:'direct' } });
  const r2 = M.commandeClient({ qr:qr.code, items:[{ art:a.id }] });
  assert.strictEqual(r2.cmd.lignes[0].etat, 'cuisine');
  M.appelClient({ qr:qr.code, raison:'addition' });
  assert.ok(M.cmdOuverteSurTable('9').additionDemandee);
  // arrêt en 1 clic
  assert.throws(()=>M.commandeClient({ qr:'faux', items:[{ art:a.id }] }), /plus reconnue/);
  M.arretEnLigne(admin, { ouvert:false });
  assert.throws(()=>M.commandeClient({ qr:qr.code, items:[{ art:a.id }] }), /ferm/);
});

test('site internet : commande importée, à confirmer par appel, suivi renvoyé', ()=>{
  const { M, caissier, syncs } = nouveau();
  const a = unWok(M);
  const r = M.importerSite({ id:'web1', type:'livraison', nom:'Samir', tel:'0661000000', adresse:'Rue 1', items:[{ art:a.id, qte:1 }, { art:'inconnu', nom:'Truc' }] });
  assert.strictEqual(r.cmd.statut, 'a_valider');
  assert.match(r.cmd.note, /NON AJOUTÉ/);
  assert.strictEqual(M.importerSite({ id:'web1' }), null, 'pas deux fois');
  const c = M.validerClient(caissier, { id:r.cmd.id, confirme:true });
  assert.ok(c.confirmeTel);
  assert.ok(syncs.some(x=>x[0] === 'pos_enligne_suivi' && x[1] === 'web1' && x[2].etat === 'en_preparation'));
  const rr = M.importerSite({ id:'web2', type:'resa', nom:'Nadia', tel:'0770', jour:M.jourCourant(), heure:'20:30', pers:6 });
  assert.strictEqual(rr.resa.pers, 6);
});

test('réservation : arrivée sur 2 tables ; liste d\'attente placée', ()=>{
  const { M, serveur } = nouveau();
  const r = M.enregistrerResa(serveur, { jour:M.jourCourant(), heure:'20:00', nom:'Famille B', tel:'0550', pers:8 });
  const { cmd } = M.statutResa(serveur, { id:r.id, statut:'arrivee', table:'1+2' });
  assert.strictEqual(cmd.table, '1+2');
  const w = M.ajouterAttente(serveur, { nom:'Omar', pers:2 });
  assert.strictEqual(M.attente().length, 1);
  const o = M.sortirAttente(serveur, { id:w.id, table:'3' });
  assert.strictEqual(o.cmd.table, '3');
  assert.strictEqual(M.attente().length, 0);
});

test('entreprise : commande habituelle, facture NIF/RC du mois', ()=>{
  const { M, serveur, caissier, admin } = nouveau();
  M.enregistrerClient(admin, { tel:'0770 12', nom:'Sonatrach base', plafond:100000, entreprise:{ nom:'SARL Test', nif:'123', rc:'RC9' } });
  const a = unWok(M), b = uneBoisson(M);
  let c = M.ajouterLignes(serveur, M.creerCmd(serveur, { type:'emporter', client:{ tel:'077012' } }).id, [{ art:a.id, qte:4 }, { art:b.id, qte:4 }]);
  M.enregistrerHabitude(serveur, { id:c.id });
  M.envoyer(serveur, c.id);
  M.payer(caissier, { id:c.id, mode:'credit' });
  let c2 = M.creerCmd(serveur, { type:'emporter', client:{ tel:'077012' } });
  const { cmd } = M.ajouterDepuisClient(serveur, { id:c2.id, tel:'077012', quoi:'habitude' });
  assert.strictEqual(cmd.lignes.length, 2);
  const f = M.emettreFacture(caissier, { tel:'077012', mois:M.jourCourant().slice(0, 7) });
  assert.strictEqual(f.entreprise.nif, '123');
  assert.strictEqual(f.total, c.total);
  assert.match(f.num, /^\d{4}-0001$/);
});

test('objectif : l\'équipe ne voit que le pourcentage', ()=>{
  const { M, admin, serveur, caissier } = nouveau();
  const obj = {}; for(let j = 0; j < 7; j++) obj[j] = 10000;
  M.enregistrerCfg(admin, { objectifs:obj });
  const c = M.ajouterLignes(serveur, M.creerCmd(serveur, { type:'emporter' }).id, [{ art:unWok(M).id }]);
  M.envoyer(serveur, c.id); M.payer(caissier, { id:c.id, mode:'especes' });
  const t = M.tableau(serveur);
  assert.deepStrictEqual(Object.keys(t), ['pct']);
  assert.strictEqual(t.pct, Math.round(c.total * 100 / 10000));
  assert.ok(M.tableau(admin).R.ca === c.total);
});

test('commande programmée : envoyée seule à l\'heure', ()=>{
  const { M, serveur, imprimes } = nouveau();
  const c = M.creerCmd(serveur, { type:'emporter', programmee:new Date(Date.now() + 3 * 3600000).toISOString() });
  M.ajouterLignes(serveur, c.id, [{ art:unWok(M).id }]);
  M.envoyer(serveur, c.id);
  assert.strictEqual(imprimes.filter(i=>i[0] === 'cuisine').length, 0);
  M.tic();
  assert.strictEqual(imprimes.filter(i=>i[0] === 'cuisine').length, 0);
  const x = M.cmd(c.id); x.programmee = new Date(Date.now() + 60000).toISOString(); M.s.set('cmd', x.id, x);
  M.tic();
  assert.strictEqual(imprimes.filter(i=>i[0] === 'cuisine').length, 1);
});

test('app de gestion intégrée : fichiers locaux, aucun lien internet pour le code', ()=>{
  require('child_process').execFileSync(process.execPath, [path.join(__dirname, '..', 'outils', 'integrer-gestion.js')]);
  const g = path.join(__dirname, '..', 'public', 'gestion');
  const h = fs.readFileSync(path.join(g, 'index.html'), 'utf8');
  assert.ok(h.includes('window.GESTION_INTEGRE = true'));
  assert.ok(!/gstatic\.com|jsdelivr\.net|github\.io/.test(h));
  for(const f of h.match(/src="[^"]+"/g)) assert.ok(fs.existsSync(path.join(g, f.slice(5, -1).split('?')[0])), f);
  assert.ok(fs.readFileSync(path.join(g, 'js', 'socle.js'), 'utf8').includes('window.GESTION_APP'));
});

test('CRM : groupes de clients (anniversaire, perdus, nouveaux) et pause après un message', ()=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-crm-'));
  const s = new Stockage(dir);
  const M = new Metier(s, { imprimer:()=>{}, versSync:()=>{} });
  M.premierAdmin('Gérant', '1234');
  const admin = s.liste('staff')[0];
  const ilYa = (j)=>new Date(Date.now() - j * 86400000).toISOString();
  const auj = new Date(), mmjj = String(auj.getMonth() + 1).padStart(2, '0') + '-' + String(auj.getDate()).padStart(2, '0');
  s.set('clients', '0555000001', { tel:'0555000001', nom:'Anniv', nb:3, derniereLe:ilYa(5), naissance:mmjj });
  s.set('clients', '0555000002', { tel:'0555000002', nom:'Perdu', nb:4, totalDepense:12000, derniereLe:ilYa(60) });
  s.set('clients', '0555000003', { tel:'0555000003', nom:'Nouveau', nb:1, derniereLe:ilYa(20) });
  s.set('clients', '0412345678', { tel:'0412345678', nom:'Fixe', nb:4, derniereLe:ilYa(60) });
  s.set('clients', '0666000004', { tel:'0666000004', nom:'Stop', nb:4, derniereLe:ilYa(60), stopPub:true });
  const r = M.crmListes(admin, {});
  assert.deepStrictEqual(r.listes.anniv.map(c=>c.nom), ['Anniv']);
  assert.deepStrictEqual(r.listes.perdu.map(c=>c.nom), ['Perdu']);   // pas le fixe, pas celui qui a refusé
  assert.deepStrictEqual(r.listes.nouveau.map(c=>c.nom), ['Nouveau']);
  assert.strictEqual(r.sansWhatsapp, 1);
  M.crmEnvoye(admin, { tel:'0555000002', quoi:'perdu' });
  assert.strictEqual(M.crmListes(admin, {}).listes.perdu[0].pause, true);
  const cais = s.liste('staff').find(x=>x.id !== admin.id) || M.s.get('staff', M.enregistrerStaff(admin, { nom:'Nabil', role:'caissier', pin:'4444' }).id);
  assert.throws(()=>M.crmListes(cais, {}));
  const reg = M.crmEnregistrerReglages(admin, { perduJours:30, offre:'-10 %' });
  assert.strictEqual(reg.perduJours, 30); assert.strictEqual(reg.offre, '-10 %'); assert.ok(reg.modeles.anniv.includes('{nom}'));
});

test('Livreurs : lien secret, liste du jour envoyée, « livré » depuis le téléphone, lien refait', ()=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-liv-'));
  const s = new Stockage(dir), envois = [];
  const M = new Metier(s, { imprimer:()=>{}, versSync:(c, id, v)=>envois.push([c, id, v]) });
  M.premierAdmin('Gérant', '1234');
  const admin = s.liste('staff')[0];
  const lv = M.enregistrerLivreur(admin, { nom:'Hamid', tel:'0555111222', parCourse:200 });
  assert.ok(!lv.jeton && !M.livreurs()[0].jeton);   // le code ne circule pas dans la caisse
  const { jeton } = M.lienLivreur(admin, lv.id);
  assert.strictEqual(jeton.length, 24);
  M.ouvrirService(admin, { billets:{ 1000:1 } });
  const art = M.carte().arts.find(a=>!a.formule || !a.formule.length);
  let c = M.creerCmd(admin, { type:'livraison', client:{ tel:'0661000000', nom:'Client', adresse:'Cité 5 juillet' } });
  c = M.ajouterLignes(admin, c.id, [{ art:art.id, qte:1 }]); c = M.envoyer(admin, c.id, {});
  M.cocher(admin, { id:c.id });   // lot 5 : plats cochés au passe avant la remise au livreur
  M.departLivraison(admin, { id:c.id, livreur:lv.id });
  const doc = envois.filter(e=>e[0] === 'pos_livreurs' && e[1] === jeton).pop()[2];
  assert.strictEqual(doc.courses.length, 1); assert.strictEqual(doc.courses[0].adresse, 'Cité 5 juillet');
  assert.strictEqual(M.evtLivreur({ jeton:'X'.repeat(24), cmd:c.id, quoi:'livre', encaisse:100 }), null);   // faux code : ignoré
  const r = M.evtLivreur({ jeton, cmd:c.id, quoi:'livre', encaisse:1500, mode:'especes' });
  assert.strictEqual(r.livre.encaisse, 1500);
  assert.ok(envois.filter(e=>e[0] === 'pos_livreurs' && e[1] === jeton).pop()[2].courses[0].livre);
  M.enregistrerLivreur(admin, Object.assign({}, M.livreurs()[0], { nouveauLien:true }));
  assert.ok(envois.some(e=>e[0] === 'pos_livreurs' && e[1] === jeton && e[2].revoque));
  assert.notStrictEqual(M.lienLivreur(admin, lv.id).jeton, jeton);
});

test('RH : un seul administrateur, fiche employé, check-list du début de service', ()=>{
  const { M, admin, serveur, syncs } = nouveau();
  assert.throws(()=>M.enregistrerStaff(admin, { nom:'Autre', role:'admin', pin:'9876' }), /seul administrateur/);
  M.enregistrerStaff(admin, Object.assign({}, M.staffRH(admin).find(x=>x.id === serveur.id), { fiche:{ prenom:'Amina', naissance:'1999-03-02' }, checklist:'Tenue propre\nMains lavées', taches:['Vitrine'] }));
  const f = M.staffRH(admin).find(x=>x.id === serveur.id);
  assert.strictEqual(f.fiche.prenom, 'Amina'); assert.deepStrictEqual(f.checklist, ['Tenue propre', 'Mains lavées']);
  assert.ok(syncs.some(e=>e[0] === 'rh_fiches' && e[1] === serveur.id));
  assert.throws(()=>M.staffRH(serveur));   // la liste RH est réservée au gérant
  const r = M.validerChecklist(serveur, { faits:[true, false] });
  assert.strictEqual(r.complet, false);
  assert.strictEqual(M.staffRH(admin).find(x=>x.id === serveur.id).checklistJour.complet, false);
  assert.ok(syncs.some(e=>e[0] === 'rh_checklists'));
});

test('deux caisses : le ticket sort sur l\'imprimante de la bonne caisse', ()=>{
  const src = fs.readFileSync(path.join(__dirname, '..', 'serveur', 'index.js'), 'utf8');
  assert.match(src, /caisse-salle/); assert.match(src, /caisse-comptoir/);
  // lot 3 : d'abord l'imprimante de la caisse qui encaisse (tiroir et ticket), sinon celle du type de commande
  assert.match(src, /\(d && d\.caisse && impDeCaisse\(d\.caisse\)\) \|\| impCaisse\(quoi === 'tiroir' \? null : d && d\.cmd \? d\.cmd\.type/);
});

test('code admin oublié : le code du gérant est refait (après vérification en ligne)', ()=>{
  const { M, admin } = nouveau();
  assert.throws(()=>M.secoursAdmin('4444', 'g'), /déjà pris/);
  const r = M.secoursAdmin('8642', 'gerant');
  assert.strictEqual(r.id, admin.id);
  assert.ok(M.connexion(admin.id, '8642', 'test').jeton);
});

test('copie automatique sur la partition de sauvegarde', ()=>{
  const SYS = require('../serveur/systeme');
  const { s } = nouveau();
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'AlloSushi-sauvegardes-'));
  const r = SYS.sauvegarderDans(s, dest);
  assert.ok(fs.existsSync(path.join(r.dossier, 'etat.json')));
  assert.throws(()=>SYS.sauvegarderDans(s, path.join(s.dossier, 'x')), /autre partition/);
});
