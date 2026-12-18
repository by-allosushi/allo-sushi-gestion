'use strict';
/* Lot 0 : le code administrateur d'essai 000000 ne peut plus rester en place */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stockage } = require('../serveur/stockage');
const { Metier } = require('../serveur/metier');
const { hashPin } = require('../serveur/outils');

function nouveau(){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-lot0-'));
  const s = new Stockage(dir);
  const M = new Metier(s, { imprimer:()=>{}, versSync:()=>{}, diffuser:()=>{} });
  return { s, M };
}

test('première mise en route : le code 000000 est refusé pour le gérant', ()=>{
  const { M } = nouveau();
  assert.throws(()=>M.premierAdmin('Gérant', '000000'), /trop facile/);
  assert.ok(M.aucunAdmin(), 'aucun administrateur créé avec 000000');
  M.premierAdmin('Gérant', '2468');
  assert.ok(!M.aucunAdmin());
});

test('installation d\'essai qui a encore 000000 : changement obligatoire à la connexion, puis 000000 ne marche plus', ()=>{
  const { s, M } = nouveau();
  M.premierAdmin('Gérant', '2468');
  // situation de l'installation d'essai : le code du gérant est 000000 (créé par une version précédente)
  const st = s.liste('staff')[0];
  s.set('staff', st.id, Object.assign({}, st, { pin:{ sel:'abcd', hash:hashPin('000000', 'abcd') }, pinProvisoire:false }));

  const r = M.connexion(st.id, '000000', 'essai');
  assert.strictEqual(r.moi.changerPin, true, 'l\'écran demande un nouveau code');
  // le nouveau code ne peut pas être 000000
  assert.throws(()=>M.changerPin(r.moi, { pin:'000000' }), /trop facile/);
  M.changerPin(r.moi, { pin:'7391' });
  assert.throws(()=>M.connexion(st.id, '000000', 'essai'), /incorrect/);
  const r2 = M.connexion(st.id, '7391', 'essai');
  assert.strictEqual(r2.moi.changerPin, false);
});

test('un gérant avec un autre code n\'est pas dérangé', ()=>{
  const { s, M } = nouveau();
  M.premierAdmin('Gérant', '2468');
  const st = s.liste('staff')[0];
  assert.strictEqual(M.connexion(st.id, '2468', 'essai').moi.changerPin, false);
});
