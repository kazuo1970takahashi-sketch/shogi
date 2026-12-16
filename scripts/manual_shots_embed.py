#!/usr/bin/env python3
"""MANUAL-SHOTS-001: scripts/manual_shots.js で撮った画面写真を、docs/manual_first_time.html に埋め込む。

使い方: python3 scripts/manual_shots_embed.py [写真のフォルダ（既定 /tmp/manual_shots）]

マニュアルの中の <img data-shot="名前" ...> の src を、<フォルダ>/<名前>.png から作った WebP（data: URL）に入れ替える。
<span data-shot-version>…</span> には、撮ったアプリの版の番号を入れる。何度実行しても同じ結果になる。
撮った版と、写真 1 枚ずつの指紋（SHA-256）を docs/manual_shots.lock.json に書く。テスト（test_manual_with_change_001.js）は、
マニュアルに入っている写真がこの控えと同じか・控えの版がアプリの版と同じかを見る。この控えは手で書き換えない。
止める条件: マニュアルが使っている名前の写真が無い／撮ったのに使われていない写真がある（_ で始まる確認用は除く）。
"""
import base64, hashlib, io, json, os, re, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOC = os.path.join(ROOT, 'docs', 'manual_first_time.html')
LOCK = os.path.join(ROOT, 'docs', 'manual_shots.lock.json')   # 撮った版と、写真 1 枚ずつの指紋（この道具だけが書く）
SRC = sys.argv[1] if len(sys.argv) > 1 else '/tmp/manual_shots'
MAX_W = 1000   # 表示は最大 760px。それより少し大きく持つ（印刷で粗くならず、ファイルも重くしない）

def webp(path):
    im = Image.open(path).convert('RGB')
    if im.width > MAX_W:
        im = im.resize((MAX_W, round(im.height * MAX_W / im.width)), Image.LANCZOS)
    buf = io.BytesIO(); im.save(buf, 'WEBP', quality=68, method=6)
    return 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode('ascii'), im.size, len(buf.getvalue()), hashlib.sha256(buf.getvalue()).hexdigest()

def main():
    meta = json.load(open(os.path.join(SRC, 'shots.json'), encoding='utf-8'))
    html = open(DOC, encoding='utf-8').read()
    used, total, prints = [], 0, {}
    def rep(m):
        nonlocal total
        name = m.group(2)
        p = os.path.join(SRC, name + '.png')
        if not os.path.exists(p): sys.exit('写真が無い: ' + name)
        url, size, n, h = webp(p); used.append(name); total += n; prints[name] = h
        tag = re.sub(r'\s(?:src|width|height)="[^"]*"', '', m.group(0))
        return tag[:-1] + ' src="%s" width="%d" height="%d">' % (url, size[0], size[1])
    html = re.sub(r'<img(?=[^>]*\sdata-shot="([^"]+)")[^>]*\sdata-shot="([^"]+)"[^>]*>', rep, html)
    unused = [s for s in meta['shots'] if s not in used and not s.startswith('_')]
    if unused: sys.exit('撮ったのにマニュアルで使っていない写真: ' + ', '.join(unused))
    if re.search(r'<img(?![^>]*data-shot=)[^>]*>', html): sys.exit('data-shot の無い <img> が残っている（手で貼った写真は古くなるので置かない）')
    html, k = re.subn(r'(<span data-shot-version>)[^<]*(</span>)', lambda m: m.group(1) + str(meta['version']) + m.group(2), html)
    if k == 0: sys.exit('data-shot-version の場所が無い')
    open(DOC, 'w', encoding='utf-8').write(html)
    json.dump({'version': meta['version'], 'shots': dict(sorted(prints.items()))}, open(LOCK, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    open(LOCK, 'a', encoding='utf-8').write('\n')
    print('埋め込み %d 枚（計 %d KB）・版 %s・%d か所に版の番号' % (len(used), total // 1024, meta['version'], k))

if __name__ == '__main__':
    main()
