'use strict';
/* Lot 4 : temps d'attente et départ décalé (E4-A, V1). Essai E4 : estimation plafonnée (40 box = 45 min), cuisiniers présents ignorés,
   trajet du livreur jamais ajouté, heure promise écrasée par une suite. Plus : priorité par canal, accord ou refus du client,
   départ décalé sur tous les postes et tous les envois, retard sur l'heure promise, nouveau délai daté. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stockage } = require('../serveur/stockage');
const { Metier } = require('../serveur/metier');

const MIN = 60000;
function nouveau(){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-lot4-'));
  const s = new Stockage(dir);
  const diffus = [];
  const M = new Metier(s, { imprimer:()=>{}, versSync:()=>{}, diffuser:(t, d)=>diffus.push([t, d]) });
  M.premierAdmin('Gérant', '2468');
  const admin = s.liste('staff').find(x=>x.role === 'admin');
  const cree = (nom, role, pin)=>s.get('staff', M.enregistrerStaff(admin, { nom, role, pin }).id);
  const resp = cree('Yacine', 'responsable', '5555'), caissier = cree('Nabil', 'caissier', '4444');
  const cuis1 = cree('Karim', 'cuisine', '1111'), cuis2 = cree('Samir', 'cuisine', '2222');
  return { dir, s, M, admin, resp, caissier, cuis1, cuis2, diffus };
}
/* un plat simple (sans choix obligatoire ni formule) d'un poste donné */
function platDe(M, poste, prep){
  const a = M.s.liste('arts').find(x=>!(x.options || []).some(g=>g.oblig) && !(x.formule || []).length && M.posteDe(x) === poste && !x.epuise);
  if(prep !== undefined) M.s.set('arts', a.id, Object.assign({}, a, { prep }));
  return a.id;
}
function commande(M, qui, type, items, extra){
  const c = M.creerCmd(qui, Object.assign({ type }, type === 'salle' ? { table:String(extra && extra.table || '1'), forcer:true } : {}, extra || {}));
  M.ajouterLignes(qui, c.id, items);
  return M.cmd(c.id);
}
const envoyer = (M, qui, type, items, extra)=>{ const c = commande(M, qui, type, items, extra); M.envoyer(qui, c.id); return M.cmd(c.id); };

test('lot 4 (essai E4) : 40 box en attente donnent bien plus de 45 min (plus de plafond) ; une box seule en cuisine vide = 15 min', ()=>{
  const { M, caissier } = nouveau();
  const box = platDe(M, 'sushi');
  assert.strictEqual(M.estimer({ type:'emporter', lignes:[{ qte:1, prep:0, parts:[{ poste:'sushi' }] }] }).minutes, 15, 'cuisine vide : le temps du plat');
  for(let i = 0; i < 40; i++) envoyer(M, caissier, 'emporter', [{ art:box }]);
  const e = M.estimer({ type:'emporter', lignes:[{ qte:1, prep:0, parts:[{ poste:'sushi' }] }] });
  assert.ok(e.minutes > 45, 'plus de plafond : ' + e.minutes + ' min');
  assert.strictEqual(e.minutes, 40 * 15 + 15, 'file de 40 box × 15 min, un cuisinier, + la box elle-même');
  assert.strictEqual(e.parPoste.sushi.file, 600);
});

test('lot 4 : doubler les cuisiniers présents sur le poste divise la file par deux', ()=>{
  const { M, caissier, cuis1, cuis2 } = nouveau();
  const box = platDe(M, 'sushi');
  for(let i = 0; i < 10; i++) envoyer(M, caissier, 'emporter', [{ art:box }]);
  M.presenceCuisine(cuis1, { poste:'sushi' });
  const un = M.estimer({ type:'emporter' }).parPoste.sushi;
  M.presenceCuisine(cuis2, { poste:'sushi' });
  const deux = M.estimer({ type:'emporter' }).parPoste.sushi;
  assert.strictEqual(un.cuisiniers, 1); assert.strictEqual(deux.cuisiniers, 2);
  assert.strictEqual(un.minutes, 150 + 15); assert.strictEqual(deux.minutes, 75 + 15, 'la file est divisée par deux');
  // un cuisinier d'un autre poste ne compte pas pour les sushis
  M.presenceCuisine(cuis2, { poste:'wok' });
  assert.strictEqual(M.estimer({ type:'emporter' }).parPoste.sushi.cuisiniers, 1);
});

test('lot 4 : une livraison ajoute le trajet de sa zone ; le temps d\'attente actuel est donné par canal et par zone', ()=>{
  const { M, admin, caissier } = nouveau();
  M.enregistrerCfg(admin, { zones:[{ id:'centre', nom:'Centre', prix:200, delai:10 }, { id:'loin', nom:'Salamandre', prix:400, delai:25 }] });
  const wok = platDe(M, 'wok');
  const c = commande(M, caissier, 'livraison', [{ art:wok }], { zone:'loin' });
  const d = M.delaiCommande(caissier, { id:c.id });
  assert.strictEqual(d.trajet, 25); assert.strictEqual(d.cuisine, 10); assert.strictEqual(d.minutes, 35, 'cuisine 10 min + trajet 25 min');
  const t = M.tempsAttente();
  assert.strictEqual(t.minutesSalle, 15, 'commande type : le poste le plus long (sushi 15 min)');
  assert.deepStrictEqual(t.zones.map(z=>[z.nom, z.minutes]), [['Centre', 25], ['Salamandre', 40]]);
  // la promesse d'une livraison est l'heure à la porte du client ; la cuisine doit avoir fini avant le trajet
  M.accepterDelai(caissier, { id:c.id });
  const r = M.cmd(c.id);
  assert.strictEqual(Date.parse(r.promis.heure) - Date.parse(r.pretPour), 25 * MIN);
});

test('lot 4 : temps du plat = sa valeur dans la carte, même plus courte que le délai du poste ; le délai du poste sert seulement sans valeur', ()=>{
  const { M } = nouveau();
  assert.strictEqual(M.tempsPlat({ prep:5 }, { poste:'sushi' }), 5, 'avant : ignoré car plus court que 15 min');
  assert.strictEqual(M.tempsPlat({ prep:25 }, { poste:'sushi' }), 25);
  assert.strictEqual(M.tempsPlat({ prep:0 }, { poste:'sushi' }), 15);
  assert.strictEqual(M.tempsPlat({}, { poste:'bar' }), 3);
});

test('lot 4 : priorité par canal (salle, puis emporter, puis livraison) : une livraison en attente ne retarde pas la salle ; le gérant seul la change', ()=>{
  const { M, admin, resp, caissier } = nouveau();
  const box = platDe(M, 'sushi');
  for(let i = 0; i < 4; i++) envoyer(M, caissier, 'livraison', [{ art:box }]);
  assert.strictEqual(M.estimer({ type:'salle' }).parPoste.sushi.minutes, 15, 'la salle passe avant les livraisons en attente');
  assert.strictEqual(M.estimer({ type:'livraison', sansTrajet:true }).parPoste.sushi.minutes, 60 + 15);
  // un plat déjà commencé compte pour tout le monde
  const c = M.s.liste('cmd').find(x=>x.type === 'livraison');
  M.statutParts(admin, { id:c.id, statut:'encours' });
  assert.ok(M.estimer({ type:'salle' }).parPoste.sushi.file >= 14);
  assert.throws(()=>M.enregistrerCfg(resp, { delais:{ priorite:['livraison', 'salle', 'emporter'] } }), /gérant/i);
  M.enregistrerCfg(admin, { delais:{ priorite:['livraison', 'salle', 'emporter'], seuilGerant:20 } });
  assert.deepStrictEqual(M.reglagesDelais().priorite, ['livraison', 'salle', 'emporter']);
  assert.ok(M.estimer({ type:'salle' }).parPoste.sushi.minutes > 15, 'désormais la salle attend les livraisons');
  assert.ok(M.s.liste('actions').some(a=>a.cle === 'delais'), 'changement journalisé avant / après');
  assert.throws(()=>M.enregistrerCfg(admin, { delais:{ priorite:['salle'] } }), /trois canaux/);
});

test('lot 4 (essai E4) : l\'heure promise est figée à l\'acceptation ; une suite ne la change pas ; un nouveau délai est un champ à part, daté', ()=>{
  const { M, caissier } = nouveau();
  const sushi = platDe(M, 'sushi'), bar = platDe(M, 'bar');
  const c = commande(M, caissier, 'emporter', [{ art:sushi }]);
  const prevu = M.delaiCommande(caissier, { id:c.id });
  assert.ok(prevu.heure && prevu.minutes === 15, 'heure prévue affichée avant validation');
  M.accepterDelai(caissier, { id:c.id });
  const promis = M.cmd(c.id).promis;
  assert.strictEqual(promis.minutes, 15); assert.strictEqual(promis.par, 'Nabil');
  M.envoyer(caissier, c.id);
  assert.deepStrictEqual(M.cmd(c.id).promis, promis, 'l\'envoi garde la promesse');
  // d'autres commandes arrivent, puis une suite : l'heure promise ne bouge pas
  for(let i = 0; i < 5; i++) envoyer(M, caissier, 'emporter', [{ art:sushi }]);
  M.ajouterLignes(caissier, c.id, [{ art:bar }]); M.envoyer(caissier, c.id);
  const r = M.cmd(c.id);
  assert.strictEqual(r.envois, 2);
  assert.deepStrictEqual(r.promis, promis, 'une suite ne change pas l\'heure promise');
  assert.strictEqual(r.pretPour, promis.heure);
  // la caisse change l'heure : elle devient un nouveau délai, la promesse reste
  M.majCmd(caissier, { id:c.id, pretPour:new Date(Date.now() + 40 * MIN).toISOString() });
  M.nouveauDelai(caissier, { id:c.id, minutes:45, motif:'Rush' });
  const r2 = M.cmd(c.id);
  assert.deepStrictEqual(r2.promis, promis);
  assert.strictEqual(r2.delais.length, 2); assert.strictEqual(r2.delais[1].motif, 'Rush'); assert.ok(r2.delais[1].le && r2.delais[1].par === 'Nabil');
  assert.strictEqual(Date.parse(r2.pretPour), Date.parse(r2.delais[1].heure));
  // une commande envoyée sans accord explicite (salle, tablette) reçoit sa promesse au premier envoi
  const t = envoyer(M, caissier, 'salle', [{ art:sushi }], { table:'7' });
  assert.ok(t.promis && t.promis.auto && t.promis.envoi === 1);
});

test('lot 4 : le client renonce → la commande est gardée « refusée par le client pour délai »', ()=>{
  const { M, caissier } = nouveau();
  const c = commande(M, caissier, 'emporter', [{ art:platDe(M, 'sushi') }], { client:{ tel:'0555000000', nom:'Amel' } });
  M.refuserDelai(caissier, { id:c.id });
  const r = M.cmd(c.id);
  assert.strictEqual(r.statut, 'annulee');
  assert.strictEqual(r.annule.motif, 'Refusée par le client pour délai');
  assert.strictEqual(r.refusDelai.minutes, 15); assert.strictEqual(r.refusDelai.canal, 'emporter');
  assert.ok(M.s.liste('actions').some(a=>a.type === 'refusDelai'), 'trace au journal');
  assert.strictEqual(M.rapport().ca, 0, 'aucune vente');
  assert.deepStrictEqual(M.rapport().refusDelai, { n:1, parCanal:{ emporter:1 } }, 'I-39 : compté à part');
  assert.strictEqual(M.rapport().annuleesCmd, 0, 'ni annulation');
  assert.strictEqual(M.rapport().totAnnul, 0, 'ni plat annulé en DA');
  assert.deepStrictEqual(r.refusDelai.plats.map(p=>p.qte), [1]);
  // refus impossible une fois en cuisine
  const d = envoyer(M, caissier, 'emporter', [{ art:platDe(M, 'sushi') }]);
  assert.throws(()=>M.refuserDelai(caissier, { id:d.id }), /déjà en cuisine/);
});

test('lot 4 : départ décalé calculé par le serveur, sur tous les postes et tous les envois en cours', ()=>{
  const { M, caissier } = nouveau();
  const sushi = platDe(M, 'sushi'), bar = platDe(M, 'bar'), wok = platDe(M, 'wok', 12);
  const c = envoyer(M, caissier, 'salle', [{ art:sushi }, { art:wok }, { art:bar }], { table:'4' });
  const part = (poste)=>{ for(const l of c.lignes) for(const p of l.parts) if(p.poste === poste) return { l, p }; };
  const cible = Date.parse(part('sushi').l.cible);
  assert.ok(Math.abs(cible - Date.now() - 15 * MIN) < 5000, 'cible = maintenant + plat le plus long');
  assert.ok(Math.abs(Date.parse(part('sushi').p.lancerA) - (cible - 15 * MIN)) < 1000, 'le plat le plus long part tout de suite');
  assert.strictEqual(Date.parse(part('wok').p.lancerA), cible - 12 * MIN, 'wok (12 min) lancé 3 min après');
  assert.strictEqual(Date.parse(part('bar').p.lancerA), cible - 3 * MIN, 'boisson (3 min) lancée 12 min après');
  // un ajout pendant que le premier envoi est en cuisine se cale sur la même heure cible
  M.ajouterLignes(caissier, c.id, [{ art:bar }]); M.envoyer(caissier, c.id);
  const l2 = M.cmd(c.id).lignes.find(l=>l.envoi === 2);
  assert.strictEqual(Date.parse(l2.cible), cible, 'même cible que l\'envoi en cours');
  assert.strictEqual(Date.parse(l2.parts[0].lancerA), cible - 3 * MIN);
  // un plat à refaire se lance tout de suite
  M.refaire(caissier, { id:c.id, lid:part('bar').l.id, motif:'tombé' });
  const p = M.cmd(c.id).lignes.find(l=>l.id === part('bar').l.id).parts[0];
  assert.ok(Date.parse(p.lancerA) <= Date.now());
});

test('lot 4 : retard = heure promise dépassée → alerte au passeur et au responsable ; au-delà du seuil, alerte au gérant ; nouveau délai annoncé', ()=>{
  const { M, s, caissier, resp, cuis1, admin, diffus } = nouveau();
  const c = envoyer(M, caissier, 'emporter', [{ art:platDe(M, 'sushi') }]);
  M.verifierRetards();
  assert.ok(!M.cmd(c.id).retard, 'pas encore en retard');
  // l'heure promise est dépassée de 5 min
  const x = M.cmd(c.id); x.promis.heure = new Date(Date.now() - 5 * MIN).toISOString(); s.set('cmd', x.id, x);
  M.verifierRetards();
  const r = M.cmd(c.id);
  assert.ok(r.retard && r.retard.depuis, 'marquée en retard (le bon clignote)');
  const ev = diffus.filter(([t])=>t === 'retard');
  assert.strictEqual(ev.length, 1);
  const pour = (st)=>ev[0][1](st);
  assert.ok(pour(cuis1), 'le passeur (écran cuisine) est prévenu'); assert.ok(pour(resp), 'le responsable est prévenu');
  assert.strictEqual(M.alertesPour(admin).filter(a=>a.type === 'retard').length, 0, 'sous le seuil (15 min) : pas d\'alerte au gérant');
  M.verifierRetards();
  assert.strictEqual(diffus.filter(([t])=>t === 'retard').length, 1, 'signalé une seule fois');
  // 20 min de retard : alerte au gérant, une seule fois
  const y = M.cmd(c.id); y.promis.heure = new Date(Date.now() - 20 * MIN).toISOString(); y.retard.depuis = y.promis.heure; s.set('cmd', y.id, y);
  M.verifierRetards(); M.verifierRetards();
  const al = M.alertesPour(admin).filter(a=>a.type === 'retard');
  assert.strictEqual(al.length, 1); assert.match(al[0].texte, /en retard de 20 min/);
  assert.ok(M.tableau(admin).retardsPromis.some(t=>t.id === c.id), 'au tableau du service');
  // nouveau délai annoncé : le retard repart de cette heure, la promesse reste
  M.nouveauDelai(caissier, { id:c.id, minutes:10, motif:'Four plein' });
  M.verifierRetards();
  assert.ok(!M.cmd(c.id).retard);
  assert.strictEqual(M.cmd(c.id).promis.heure, y.promis.heure);
  // une fois servie, plus de retard
  M.cocher(admin, { id:c.id }); M.sortie(admin, { id:c.id });   // lot 5 : coche au passe avant la sortie
  const z = M.cmd(c.id); z.delais = []; z.retard = null; s.set('cmd', z.id, z);
  M.verifierRetards();
  assert.ok(!M.cmd(c.id).retard);
});

test('lot 4 : le temps d\'attente actuel est envoyé aux caisses et tablettes, jamais aux écrans sans droit « commande »', ()=>{
  const { M, caissier, cuis1, diffus } = nouveau();
  envoyer(M, caissier, 'emporter', [{ art:platDe(M, 'sushi') }]);
  const ev = diffus.filter(([t])=>t === 'delais').pop();
  assert.ok(ev, 'diffusé après un envoi');
  assert.strictEqual(ev[1](caissier).minutesEmporter, 30);
  assert.strictEqual(ev[1](cuis1), null);
});
