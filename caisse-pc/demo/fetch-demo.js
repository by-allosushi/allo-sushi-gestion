/* Dans chaque écran de la démo : les appels à /api/… vont à la caisse qui tourne dans la page principale. */
(function(){
  const H = ()=>window.parent.__demoHandler || window.__demoHandler;
  const chemin = (u)=>{ u = String(u); const i = u.indexOf('api/'); return '/' + u.slice(i); };
  function appel(url, methode, entetes, corps, surEcrit){
    return new Promise((ok)=>{
      const ev = {}; const req = { method:methode, url:chemin(url), headers:entetes, setEncoding(){}, destroy(){}, on(t, f){ (ev[t] = ev[t] || []).push(f); return req; } };
      let code = 200, morceaux = '';
      const res = { setHeader(){}, writeHead(c){ code = c; }, write(t){ surEcrit ? surEcrit(String(t)) : (morceaux += t); return true; }, end(t){ if(t) morceaux += t; ok({ code, texte:morceaux }); } };
      H()(req, res);
      setTimeout(()=>{ if(corps) (ev.data || []).forEach(f=>f(corps)); (ev.end || []).forEach(f=>f()); }, 0);
      req.fermer = ()=>(ev.close || []).forEach(f=>f());
      if(surEcrit) ok({ req });
    });
  }
  const vraiFetch = window.fetch;
  window.fetch = async function(url, o){
    if(!/api\//.test(String(url))) return vraiFetch.apply(this, arguments);
    o = o || {}; const h = {}; for(const [k, v] of Object.entries(o.headers || {})) h[k.toLowerCase()] = v;
    const r = await appel(url, o.method || 'GET', h, o.body || '');
    return new Response(r.texte || '{}', { status:r.code, headers:{ 'Content-Type':'application/json' } });
  };
  window.EventSource = function(url){
    const es = this; es.l = {}; es.readyState = 1;
    es.addEventListener = (t, f)=>{ (es.l[t] = es.l[t] || []).push(f); };
    es.close = ()=>{ es.readyState = 2; if(es.req) es.req.fermer(); };
    let tampon = '';
    setTimeout(async ()=>{
      const r = await appel(url, 'GET', {}, '', (t)=>{
        tampon += t; let i;
        while((i = tampon.indexOf('\n\n')) >= 0){
          const bloc = tampon.slice(0, i); tampon = tampon.slice(i + 2);
          let type = 'message', data = '';
          for(const l of bloc.split('\n')){ if(l.startsWith('event: ')) type = l.slice(7); else if(l.startsWith('data: ')) data += l.slice(6); }
          if(data) setTimeout(()=>(es.l[type] || []).forEach(f=>f({ data })), 0);
        }
      });
      es.req = r.req;
      (es.l.open || []).forEach(f=>f({}));
    }, 0);
  };
  window.open = function(u){ window.parent.demoAller && window.parent.demoAller(/tv/.test(u) ? 'tv' : /ecran/.test(u) ? 'ecran' : 'caisse'); return null; };
})();
