/* Allo Sushi Gestion — VERSION DE TEST uniquement (ce fichier n'est jamais chargé par la vraie application).
   1. Sépare la mémoire du navigateur : la version de test et la vraie application sont sur la même adresse
      (by-allosushi.github.io) ; sans ce préfixe, une saisie en attente d'envoi pourrait passer de l'une à l'autre.
   2. Affiche un bandeau rouge « VERSION DE TEST » pour ne jamais confondre les deux. */
(function(){
  var P = 'TEST__', S = window.Storage && Storage.prototype;
  if(S){
    var g = S.getItem, s = S.setItem, r = S.removeItem;
    S.getItem = function(k){ return g.call(this, P + k); };
    S.setItem = function(k, v){ return s.call(this, P + k, v); };
    S.removeItem = function(k){ return r.call(this, P + k); };
  }
  function bandeau(){
    if(document.getElementById('env-test-bandeau')) return;
    var b = document.createElement('div');
    b.id = 'env-test-bandeau';
    b.textContent = 'VERSION DE TEST — données anonymisées, rien n’est envoyé à la vraie application';
    b.style.cssText = 'position:sticky;top:0;z-index:99999;background:#C62828;color:#fff;text-align:center;font:600 13px system-ui,sans-serif;padding:6px 8px;letter-spacing:.2px';
    document.body.insertBefore(b, document.body.firstChild);
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bandeau); else bandeau();
  document.title = '[TEST] ' + document.title;
})();
