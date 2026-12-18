'use strict';
/* Lot 7 (E7-A 1 à 3) : un seul employé, avances rattachées.
   - La fiche de la caisse est la seule fiche de l'employé ; son code pointeuse est unique et n'est jamais réutilisé
     (registre « codesPointeuse » : code -> employé, gardé même si le code change ou si l'employé est archivé).
   - Une avance prise dans la caisse : employé choisi dans la liste (par son identifiant, jamais par le nom),
     accord d'un responsable ou du gérant, origine « tiroir », notée sur la fiche de l'employé, sortie du tiroir.
     Identifiant créé sur l'appareil (« cle ») : un double clic ne compte qu'une fois.
   - Rien n'est envoyé vers la paie ni le Pointage de l'ancienne application (décision du gérant du 18/12/2026) :
     pendant l'essai, le gérant note aussi l'avance à la main dans l'ancienne paie ; elle sera déduite automatiquement au lot 22. */
const { err, nowISO, entier, txt, money, idTemps } = require('./outils');
const { CAISSES } = require('./constantes');

const RESPONSABLES = ['responsable', 'admin'];

module.exports = {
  /* ---------- code pointeuse unique, jamais réutilisé ---------- */
  proprietaireCode(code){
    if(!code) return null;
    const r = this.s.get('codesPointeuse', code);
    if(r && r.staff) return r.staff;
    const st = this.s.liste('staff').find(s=>(s.gest || {}).empCode === code);   // codes donnés avant le lot 7
    return st ? st.id : null;
  },
  verifierCodePointeuse(id, code){
    if(!code) return;
    const pris = this.proprietaireCode(code);
    if(pris && pris !== id){
      const autre = this.s.get('staff', pris);
      err('Code pointeuse ' + code + ' déjà donné à ' + (autre ? autre.nom + (autre.actif === false ? ' (archivé)' : '') : 'un ancien employé') + ' : un code n\'est jamais réutilisé');
    }
  },
  noterCodePointeuse(id, code){
    if(code && !this.s.get('codesPointeuse', code)) this.s.set('codesPointeuse', code, { staff:id, le:nowISO() });
  },

  /* ---------- avance sur salaire prise dans le tiroir ---------- */
  avanceCaisse(moi, x){
    x = x || {};
    this.exiger(moi, 'encaisser');
    // identifiant créé sur l'appareil : la même avance envoyée deux fois (double clic, réseau) n'est comptée qu'une fois
    const cle = String(x.cle || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
    const id = cle ? 'av-' + cle : idTemps('av');
    const deja = cle && this.s.get('avances', id);
    if(deja) return Object.assign({ deja:true }, deja);
    const st = x.staffId && this.s.get('staff', String(x.staffId));
    if(!st || st.actif === false) err('Employé introuvable dans la liste : avance refusée');
    const montant = entier(x.montant); if(montant <= 0) err('Montant vide');
    const caisse = this.exigerCaisse(moi);   // l'argent sort du tiroir de cette caisse
    this.exigerTiroirNonCompte(caisse);
    this.exigerEspeces(caisse, montant);    // lot 8 : jamais plus que les espèces attendues du tiroir
    // accord d'un responsable ou du gérant ; une avance pour soi-même est accordée par quelqu'un d'autre (sauf le gérant)
    let resp = null;
    const soiMeme = (p)=>p.id === st.id && p.role !== 'admin';
    if(RESPONSABLES.includes(moi.role) && !soiMeme(moi)) resp = moi;
    else {
      if(!x.accord || !x.accord.staff) err('ACCORD:responsable', 403);
      resp = this.verifierPin(x.accord.staff, x.accord.pin);
      if(!RESPONSABLES.includes(resp.role)) err('Une avance doit être accordée par un responsable ou le gérant', 403);
      if(soiMeme(resp)) err('Une avance pour soi-même doit être accordée par un autre responsable ou le gérant', 403);
    }
    const jour = this.jourCourant(), le = nowISO(), motif = txt(x.motif, 120);
    const a = { id, cle, jour, le, staffId:st.id, nom:st.nom, empCode:(st.gest || {}).empCode || '', montant, origine:'tiroir', caisse,
      motif, par:moi.nom, parId:moi.id, accord:resp.nom, accordId:resp.id, sortie:'' };
    if(moi.formation) return Object.assign(a, { formation:true });   // mode formation : rien ne compte
    const s = { id:idTemps('s'), jour, le, montant, motif:'Avance sur salaire — ' + st.nom + (motif ? ' (' + motif + ')' : ''), par:moi.nom, accord:resp.nom, caisse,
      type:'avance', avance:id, staffId:st.id };
    a.sortie = s.id;
    // lot 8 : la sortie est aussi un mouvement du registre de l'argent (tiroir → hors du restaurant)
    const m = this.ecrireMouvement(moi, { type:'avance', de:caisse, vers:'exterieur', montant, caisse, staffId:st.id, nom:st.nom, motif, origine:'tiroir', accord:resp.nom, accordId:resp.id, sortie:s.id, avance:id });
    s.mouvement = m.id; a.mouvement = m.id;
    this.s.set('avances', id, a);
    this.s.set('sorties', s.id, s);   // déduite des espèces attendues de ce tiroir
    this.action(moi, 'Avance sur salaire ' + money(montant) + ' à ' + st.nom + ' (' + CAISSES[caisse] + ', tiroir)' + (motif ? ' : ' + motif : ''),
      { type:'avance', montant, accord:resp.nom, caisse, staff:st.id, avance:id });
    this.imprimer('tiroir', { caisse });
    return a;
  },
  /* avances notées sur la fiche d'un employé (gérant : droit « personnel ») */
  avancesDe(moi, x){
    this.exiger(moi, 'personnel');
    const staffId = String((x || {}).staffId || '');
    if(!this.s.get('staff', staffId)) err('Employé inconnu');
    const liste = this.s.liste('avances').filter(a=>a.staffId === staffId).sort((a, b)=>b.le.localeCompare(a.le));
    return { liste, total:liste.reduce((t, a)=>t + a.montant, 0) };
  }
};
