'use strict';
/* Démo : la vraie caisse (serveur/) tourne dans le navigateur, avec des données d'exemple. */
const fs = require('fs');
fs.writeFileSync('/caisse/serveur/carte-initiale.json', JSON.stringify(require('../serveur/carte-initiale.json')));
const { demarrer } = require('../serveur/index.js');
const app = demarrer({ port:8080, donnees:'/donnees' });
const M = app.M;
M.premierAdmin('Soufyane', '000000');
const admin = M.s.liste('staff')[0];
if(globalThis.DEMO_LOGO) M.enregistrerCfg(admin, { theme:{ logo:globalThis.DEMO_LOGO } });
const staff = (nom, role, pin, x)=>M.s.get('staff', M.enregistrerStaff(null, Object.assign({ nom, role, pin, langue:'fr' }, x || {})).id);
const karim = staff('Karim', 'serveur', '1111');
const yasmine = staff('Yasmine', 'caissier', '3333');
staff('Amine', 'cuisine', '2222', { poste:'sushi', langue:'ar' });
staff('Walid', 'cuisine', '4444', { poste:'wok' });
M.enregistrerCfg(admin, { objectifs:{ 0:60000, 1:50000, 2:50000, 3:55000, 4:70000, 5:90000, 6:90000 }, fidelite:{ actif:true, daParPoint:100, seuil:100, valeur:500 },
  zones:[{ nom:'Centre-ville', prix:200, delai:15 }, { nom:'Salamandre', prix:300, delai:25 }, { nom:'Kharouba', prix:350, delai:30 }] });
try{ M.ouvrirService(admin, { billets:{ 1000:5, 500:6, 200:10, 100:10 }, checklist:[true, true, true, true, true], temperatures:['3', '2', '-20'] }); }catch(e){ console.warn(e.message); }
const arts = M.s.liste('arts').filter(a=>!a.supprime);
const art = (re)=>(arts.find(a=>re.test(a.nom)) || arts[0]).id;
const cmd = (moi, x, items, env, pay)=>{
  try{
    let c = M.creerCmd(moi, x); c = M.ajouterLignes(moi, c.id, items);
    if(env) c = M.envoyer(moi, c.id, {});
    if(pay) M.payer(yasmine, { id:c.id, mode:pay, recu:pay === 'especes' ? Math.ceil(M.total(c) / 500) * 500 : undefined });
    return c;
  }catch(e){ console.warn('démo', e.message); }
};
cmd(karim, { type:'salle', table:'2', couverts:2 }, [{ art:art(/Crispy/i), qte:2 }, { art:art(/Mojito/i), qte:2 }], true, 'especes');
cmd(karim, { type:'salle', table:'4', couverts:4 }, [{ art:art(/Box|Party/i), qte:1 }, { art:art(/Uramaki/i), qte:2 }], true, 'tpe');
cmd(yasmine, { type:'emporter', client:{ nom:'Nadia', tel:'0550123456' } }, [{ art:art(/Wok|Nouille/i), qte:2 }], true, 'especes');
cmd(karim, { type:'salle', table:'3', couverts:2 }, [{ art:art(/Nigiri/i), qte:2 }, { art:art(/Gyoza/i), qte:1 }], true);
cmd(karim, { type:'salle', table:'6', couverts:5 }, [{ art:art(/Futo/i), qte:2 }, { art:art(/Crispy/i), qte:1 }, { art:art(/Coca|Eau|Boisson/i), qte:3 }], true);
cmd(yasmine, { type:'livraison', client:{ nom:'Amine B.', tel:'0661987654', adresse:'Rue Larbi Ben M\'hidi' } }, [{ art:art(/Burger/i), qte:2 }], true);
cmd(karim, { type:'salle', table:'9', couverts:3 }, [{ art:art(/Temaki/i), qte:3 }], false);
M.enregistrerResa(admin, { jour:M.jourCourant(), heure:'20:30', nom:'Famille Benali', tel:'0770112233', pers:8, note:'Anniversaire' });
window.DEMO = { qr:()=>M.qrTables(admin)[4].code };
