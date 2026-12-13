#!/usr/bin/env python3
"""Fabrique la VERSION DE TEST de l'application dans le dossier test/.

Usage : python3 outils/maj-test.py [dossier_source]
  dossier_source : dossier contenant index.html, css/, js/, img/ à tester (par défaut : la racine du dépôt).

La copie de test :
  - se connecte au projet Firebase « allo-sushi-test » (base de test anonymisée), jamais à la vraie base ;
  - charge outils/env-test.js (mémoire du navigateur séparée + bandeau rouge « VERSION DE TEST ») ;
  - n'est pas référencée par les moteurs de recherche.
Adresse : https://by-allosushi.github.io/allo-sushi-gestion/test/
"""
import re
import shutil
import sys
from pathlib import Path

RACINE = Path(__file__).resolve().parent.parent
SOURCE = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else RACINE
CIBLE = RACINE / 'test'

CONFIG_TEST = '''const firebaseConfig = {
  apiKey: "AIzaSyC-uXcnuCIzqxxlp_P2y7iXy_x2zioQ6GI",
  authDomain: "allo-sushi-test.firebaseapp.com",
  projectId: "allo-sushi-test",
  storageBucket: "allo-sushi-test.firebasestorage.app",
  messagingSenderId: "813970485760",
  appId: "1:813970485760:web:924ff18da8930b2ce3dee5"
};'''


def main():
    if CIBLE.exists():
        shutil.rmtree(CIBLE)
    CIBLE.mkdir()
    for d in ('css', 'js', 'img'):
        shutil.copytree(SOURCE / d, CIBLE / d)
    shutil.copy(RACINE / 'outils' / 'env-test.js', CIBLE / 'js' / 'env-test.js')

    socle = CIBLE / 'js' / 'socle.js'
    txt = socle.read_text(encoding='utf-8')
    txt, n = re.subn(r'const firebaseConfig = \{.*?\};', CONFIG_TEST, txt, count=1, flags=re.S)
    if n != 1 or 'allo-sushi-project' in txt:
        sys.exit('ERREUR : configuration Firebase non remplacée dans socle.js')
    socle.write_text(txt, encoding='utf-8')

    html = (SOURCE / 'index.html').read_text(encoding='utf-8')
    version = re.search(r"APP_VERSION = '([0-9a-z-]+)'", html).group(1)
    html, n = re.subn(r'(<script src="js/socle\.js)', '<script src="js/env-test.js?v=' + version + '"></script>\n\\1', html, count=1)
    if n != 1:
        sys.exit('ERREUR : socle.js introuvable dans index.html')
    html = html.replace('<head>', '<head>\n<meta name="robots" content="noindex, nofollow">', 1)
    (CIBLE / 'index.html').write_text(html, encoding='utf-8')

    for f in CIBLE.rglob('*'):
        if f.is_file() and f.suffix in ('.js', '.html', '.css'):
            if 'allo-sushi-project' in f.read_text(encoding='utf-8'):
                sys.exit('ERREUR : la vraie base est encore mentionnée dans ' + str(f))
    print('Version de test prête dans test/ (version ' + version + ')')


if __name__ == '__main__':
    main()
