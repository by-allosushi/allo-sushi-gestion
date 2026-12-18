'use strict';
/* Allo Sushi — Caisse maison : envoi vers Firebase (Firestore) quand internet est là.
   Chaque document à envoyer est mis dans la file « sortie » (gardée sur le disque) ;
   toutes les 20 secondes, s'il y a internet, la file est vidée. Sans internet, rien n'est perdu :
   la caisse continue, et tout part au retour de la connexion. Seule la dernière version d'un document est envoyée. */

const API_KEY_DEFAUT = 'AIzaSyAy-IYGVxejJI9uN_qJDGcY0of-vY6AwIg';   // clé publique du site (la même que dans js/socle.js)

function versFs(v){
  if(v === null || v === undefined) return { nullValue:null };
  if(typeof v === 'boolean') return { booleanValue:v };
  if(typeof v === 'number') return Number.isInteger(v) ? { integerValue:String(v) } : { doubleValue:v };
  if(typeof v === 'string') return { stringValue:v };
  if(Array.isArray(v)) return { arrayValue:{ values:v.map(x=>Array.isArray(x) ? { mapValue:{ fields:{ liste:versFs(x) } } } : versFs(x)) } };
  if(typeof v === 'object'){ const f = {}; for(const [k, x] of Object.entries(v)) if(x !== undefined) f[k] = versFs(x); return { mapValue:{ fields:f } }; }
  return { stringValue:String(v) };
}

function deFs(v){
  if(!v) return null;
  if('nullValue' in v) return null;
  if('booleanValue' in v) return v.booleanValue;
  if('integerValue' in v) return Number(v.integerValue);
  if('doubleValue' in v) return v.doubleValue;
  if('stringValue' in v) return v.stringValue;
  if('timestampValue' in v) return v.timestampValue;
  if('arrayValue' in v) return (v.arrayValue.values || []).map(deFs);
  if('mapValue' in v){ const o = {}; for(const [k, x] of Object.entries(v.mapValue.fields || {})) o[k] = deFs(x); return o; }
  return null;
}

class Synchro {
  constructor(store, getCfg, onChange){
    this.s = store; this.getCfg = getCfg; this.onChange = onChange || (()=>{});
    this.jeton = null; this.jetonFin = 0; this.refresh = null;
    this.etat = { enLigne:null, dernier:null, err:'', enAttente:0 };
    this.encours = false;
    setInterval(()=>this.tour(), 20000);
    setTimeout(()=>this.tour(), 3000);
  }
  ajouter(col, id, v){
    const cle = col + '~' + id;
    this.s.set('sortie', cle, { col, id, v, le:new Date().toISOString() });
    this.etat.enAttente = Object.keys(this.s.col('sortie')).length;
  }
  async connexion(cfg){
    if(this.jeton && Date.now() < this.jetonFin - 60000) return this.jeton;
    const key = cfg.apiKey || API_KEY_DEFAUT;
    let r, j;
    if(this.refresh){
      r = await fetch('https://securetoken.googleapis.com/v1/token?key=' + key, { method:'POST', headers:{ 'Content-Type':'application/x-www-form-urlencoded' }, body:'grant_type=refresh_token&refresh_token=' + encodeURIComponent(this.refresh) });
      j = await r.json();
      if(r.ok){ this.jeton = j.id_token; this.refresh = j.refresh_token; this.jetonFin = Date.now() + Number(j.expires_in) * 1000; return this.jeton; }
      this.refresh = null;
    }
    r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + key, { method:'POST', headers:{ 'Content-Type':'application/json' },
      body:JSON.stringify({ email:cfg.email, password:cfg.motdepasse, returnSecureToken:true }) });
    j = await r.json();
    if(!r.ok) throw new Error('Connexion Firebase refusée : ' + ((j.error && j.error.message) || r.status));
    this.jeton = j.idToken; this.refresh = j.refreshToken; this.jetonFin = Date.now() + Number(j.expiresIn) * 1000;
    return this.jeton;
  }
  async tour(){
    const cfg = (this.getCfg() || {}).sync || {};
    const file = Object.entries(this.s.col('sortie'));
    this.etat.enAttente = file.length;
    if(this.encours || !cfg.actif || !cfg.email || !cfg.motdepasse) return;
    this.encours = true;
    try{
      const jeton = await this.connexion(cfg);
      const base = 'https://firestore.googleapis.com/v1/projects/' + (cfg.projet || 'allo-sushi-project') + '/databases/(default)/documents/';
      // signal de vie de la caisse (lu par l'application de gestion)
      file.push(['__etat', { col:'pos_meta', id:'caisse', v:{ vuLe:new Date().toISOString(), enAttente:file.length } }]);
      for(const [cle, x] of file.slice(0, 200)){
        const r = await fetch(base + x.col + '/' + encodeURIComponent(x.id), { method:'PATCH', headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + jeton },
          body:JSON.stringify({ fields:versFs(x.v).mapValue.fields }) });
        if(!r.ok){ const t = await r.text(); throw new Error('Envoi refusé (' + r.status + ') ' + t.slice(0, 200)); }
        if(cle !== '__etat'){
          const cur = this.s.get('sortie', cle);
          if(cur && cur.le === x.le) this.s.del('sortie', cle);   // pas modifié entre-temps
        }
      }
      // commandes et réservations déposées par le site internet
      if(this.onSite){
        const r = await fetch(base.replace(/\/documents\/$/, '/documents:runQuery'), { method:'POST', headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + jeton },
          body:JSON.stringify({ structuredQuery:{ from:[{ collectionId:'pos_enligne' }], where:{ fieldFilter:{ field:{ fieldPath:'statut' }, op:'EQUAL', value:{ stringValue:'nouvelle' } } }, limit:50 } }) });
        if(r.ok){
          for(const x of await r.json()){
            if(!x.document) continue;
            const id = x.document.name.split('/').pop();
            const d = Object.assign(deFs({ mapValue:{ fields:x.document.fields || {} } }) || {}, { id });
            try{ this.onSite(d); }catch(e){ console.error('Commande du site', id, e.message); }
            await fetch(base + 'pos_enligne/' + encodeURIComponent(id) + '?updateMask.fieldPaths=statut', { method:'PATCH', headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + jeton },
              body:JSON.stringify({ fields:{ statut:{ stringValue:'recue' } } }) });
          }
          this.etat.site = { ok:true, le:new Date().toISOString() };
        } else this.etat.site = { ok:false, err:'Lecture refusée (' + r.status + ')' };
      }
      // messages des téléphones des livreurs (« livré », « problème »)
      if(this.onLivreur){
        const r = await fetch(base.replace(/\/documents\/$/, '/documents:runQuery'), { method:'POST', headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + jeton },
          body:JSON.stringify({ structuredQuery:{ from:[{ collectionId:'pos_livreur_evt' }], where:{ fieldFilter:{ field:{ fieldPath:'statut' }, op:'EQUAL', value:{ stringValue:'nouveau' } } }, limit:50 } }) });
        if(r.ok){
          for(const x of await r.json()){
            if(!x.document) continue;
            const id = x.document.name.split('/').pop();
            const d = Object.assign(deFs({ mapValue:{ fields:x.document.fields || {} } }) || {}, { id });
            let res = 'ignore';
            try{ res = this.onLivreur(d) ? 'traite' : 'ignore'; }catch(e){ console.error('Livreur', id, e.message); }
            await fetch(base + 'pos_livreur_evt/' + encodeURIComponent(id) + '?updateMask.fieldPaths=statut', { method:'PATCH', headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + jeton },
              body:JSON.stringify({ fields:{ statut:{ stringValue:res } } }) });
          }
        }
      }
      this.etat.enLigne = true; this.etat.dernier = new Date().toISOString(); this.etat.err = '';
    }catch(e){
      this.etat.enLigne = false; this.etat.err = e.message || String(e);
      if(/refusée|INVALID|PERMISSION|40[13]/.test(this.etat.err)) this.jeton = null;
    }finally{
      this.encours = false;
      this.etat.enAttente = Object.keys(this.s.col('sortie')).length;
      this.onChange(this.etat);
    }
  }
}

module.exports = { Synchro, versFs, deFs };
