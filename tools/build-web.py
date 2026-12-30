#!/usr/bin/env python3
"""Merakit web/index.html dari mockup (versi Claude) + penghubung server.
Pakai: python3 tools/build-web.py path/ke/mockup-index.html
"""
import sys, re, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
src = pathlib.Path(sys.argv[1]).read_text(encoding='utf-8')
LOGO = '/_blob/44ab96d4136368c7ee0a9d2a2df06d9b'
assert LOGO in src, 'logo blob tidak ditemukan'
s = src.replace(LOGO, 'icons/logo-header.png')
head_add = ('<link rel="manifest" href="manifest.webmanifest">\n<meta name="theme-color" content="#0e5b43">\n'
            '<link rel="icon" href="icons/icon-192.png">\n<link rel="apple-touch-icon" href="icons/icon-192.png">\n'
            '<script src="js/config.js"></script>\n<script src="js/store.js"></script>\n')
i = s.index('<head>') + len('<head>')
s = s[:i] + '\n' + head_add + s[i:]
MARK = 'const H=window.claude?.hot;\nif(H?.ready)H.ready(start);'
assert s.count(MARK) == 1, 'titik sisip tidak ditemukan'
srv = (root / 'web' / 'js' / 'server.js').read_text(encoding='utf-8')
s = s.replace(MARK, '/* ---- penghubung server (dari web/js/server.js) ---- */\n' + srv + '\n' + MARK)
tail = ("<script>if('serviceWorker' in navigator&&/^https?:$/.test(location.protocol)&&!window.Capacitor&&location.hostname!=='localhost')navigator.serviceWorker.register('sw.js').catch(()=>{})</script>\n")
j = s.rindex('</body>')
s = s[:j] + tail + s[j:]
(root / 'web' / 'index.html').write_text(s, encoding='utf-8')
print('web/index.html', len(s), 'bytes')
