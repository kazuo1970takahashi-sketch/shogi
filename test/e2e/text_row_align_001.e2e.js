#!/usr/bin/env node
// Playwright E2E: TEXT-ROW-ALIGN-001 同じ行に並ぶ文字・操作部品の高さがそろっている
//   作者指摘 2026-12-16: 画面最下部の行で「更新のお知らせ」だけ文字が少し下にずれていた。
//     1 回目の調査は「同じ親の中で隣り合う文字の上端」しか見ず、ほかのずれ（見出しと操作部品・札・ボタンの高さ）を見落とした。
//   探すもの（横に並べる行＝flex の横並び・grid の中で）:
//     文字 = 3 階層までの、文字の大きさと書体が同じ要素どうしで、文字の縦の中心が 0.3〜6px ずれているもの
//     部品 = 行の直下に並ぶボタン・入力欄・選択欄・リンクで、高さか縦の中心が 0.5〜8px ずれているもの
//     ふりがな = ふりがな付きの氏名（<ruby>）が 2 行以上に折れているもの（ふりがなが漢字と合わなくなる）
//   見る画面: 下の「通った画面」に全部出す（印刷用の文書 3 種＝現在の組み合わせ・対戦成績・大会報告書 も、A4 の印刷幅で開いて見る）。1 つでも開けなければ失敗にする（黙って飛ばさない）。幅 1000px と 375px。
//   氏名の組は 2 つ: ふつうの長さ（最長 8 文字）と、とても長い氏名（14 文字）を 1 人入れた組。後者は氏名の出る画面だけを通る。
//   測るときは書体を 1 つ（IPAGothic）にそろえる（理由は ONE_FONT の説明）。
//   保証しないこと:
//     ・絵文字や記号（📱 ☰ ☁ など）を含む文字の高さ（別の書体で描かれ、機械ごとに 0.5px ほど動くので比べない）。ボタンどうしの高さは見る
//     ・iPhone・Mac・Windows の実際の書体での 1px 未満の差（測るのは IPAGothic）
//     ・行として組まれていない（flex・grid でない）並びのずれ／文字の大きさが違う要素どうしの見た目
//     ・参加者向けのライブ配信の画面（クラウドからの受信が要る。別のテスト live_* が画面を持つ）
//     ・Safari での見え方（このテストは Chromium）
//   SAVE_DIR=<フォルダ> を付けると、見つかった場所の拡大写真を保存する（目で見て確かめるため）。
'use strict';
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const stub = require('../lib/app_cloud_stub');
const ROOT = path.resolve(__dirname, '..', '..');
const SAVE = process.env.SAVE_DIR || '';

// 目で見て「そろえる対象ではない」と確かめたもの。理由を必ず書く。
const ALLOW = [
  // クラウド管理の幹事一覧の上の帯: 太字の「選択 0件」と、ふつうの太さのボタンの文字。測るのに使う書体（IPAGothic）では 0.9px、
  //   Noto Sans CJK では 0.3px 未満＝書体しだいで 1px 未満動く。クラウド管理のこの帯は今回の変更の外（作者に報告済み 2026-12-16）。
  { a: /^SPAN#orgSelCount/, b: /^BUTTON#bulk/, why: 'クラウド管理の「選択 0件」とボタン: 書体しだいで 1px 未満ずれる' },
];

// 書体を 1 つにそろえてから測る。
//   アプリの指定は 'Hiragino Sans','Meiryo',sans-serif。iPhone・Mac・Windows では英数字も日本語も同じ書体で描かれるが、
//   テストを回す機械（Linux）にはどちらも無く、英数字と日本語が別々の書体になる。すると「vs」と「修正」のように
//   英数字だけの文字と日本語の文字が 1px ずれて見え、機械に入っている書体しだいで結果が変わっていた
//   （手元では 0 件・GitHub の自動テストでは赤、の原因。2026-12-16）。
//   そこで、英数字・かな・漢字を 1 つで持つ IPAGothic（Playwright がブラウザと一緒に入れる書体）を全部の文字に当てて測る。
//   これで見つかるのは、アプリの指定（行の高さ・余白・そろえ方）が原因のずれだけになる。IPAGothic が無い機械では失敗にする。
const ONE_FONT = () => {
  if (document.getElementById('__one_font')) return false;
  const cv = document.createElement('canvas').getContext('2d'); const T = 'mmmmlli10 あいう漢字';
  const w = (f) => { cv.font = '40px ' + f; return cv.measureText(T).width; };
  if (w('IPAGothic,serif') === w('serif') && w('IPAGothic,monospace') === w('monospace')) throw new Error('この機械に IPAGothic が無い（書体をそろえられないので測れない）');
  const st = document.createElement('style'); st.id = '__one_font'; st.textContent = '*{font-family:IPAGothic !important}';
  document.head.appendChild(st); window.dispatchEvent(new Event('resize')); void document.body.offsetHeight; return true;
};

const SCAN = () => {
  const out = [];
  const PICT = /[\u2190-\u21FF\u2300-\u27BF\u2B00-\u2BFF\uD83C-\uD83E]/;
  const vis = (e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0.05; };
  const name = (e) => e.tagName + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' && e.className ? '.' + e.className.split(' ')[0] : '');
  const label = (e) => name(e) + ':' + (e.tagName === 'INPUT' || e.tagName === 'SELECT' ? '' : e.textContent.trim().slice(0, 12));
  const tr = (e) => { for (const n of e.childNodes) { if (n.nodeType === 3 && n.textContent.trim()) { const g = document.createRange(); g.selectNodeContents(n); const rs = g.getClientRects(); if (rs.length) return rs[0]; } } return null; };
  const box = (a, b) => { const x0 = Math.min(a.left, b.left), y0 = Math.min(a.top, b.top), x1 = Math.max(a.right, b.right), y1 = Math.max(a.bottom, b.bottom); return { x: x0 + scrollX, y: y0 + scrollY, w: x1 - x0, h: y1 - y0 }; };
  document.querySelectorAll('body *').forEach((row) => {
    if (!vis(row)) return;
    const cs = getComputedStyle(row);
    const isFlexRow = cs.display.indexOf('flex') >= 0 && cs.flexDirection.indexOf('row') >= 0;
    if (!isFlexRow && cs.display !== 'grid') return;
    const leaves = [];
    const walk = (e, d) => { if (d > 3) return; [...e.children].forEach((c) => { if (!vis(c)) return; const t = tr(c); if (t && t.width > 3) leaves.push({ c, t, cs: getComputedStyle(c) }); const k = getComputedStyle(c); const stacked = (k.display.indexOf('flex') >= 0 && k.flexDirection.indexOf('column') >= 0) || k.display === 'block' && d >= 1 && c.children.length > 1 && [...c.children].some((x) => getComputedStyle(x).display === 'block'); if (!stacked) walk(c, d + 1); }); };
    walk(row, 1);
    for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) {
      const a = leaves[i], b = leaves[j];
      if (a.cs.fontSize !== b.cs.fontSize || a.cs.fontFamily !== b.cs.fontFamily) continue;
      if (a.c.contains(b.c) || b.c.contains(a.c)) continue;
      if (PICT.test(a.c.textContent) || PICT.test(b.c.textContent)) continue;   // 絵文字・記号を含む文字は比べない（下の「保証しないこと」）
      const ov = Math.min(a.t.bottom, b.t.bottom) - Math.max(a.t.top, b.t.top);
      if (ov < Math.min(a.t.height, b.t.height) * 0.5) continue;
      const d = Math.abs((a.t.top + a.t.bottom) / 2 - (b.t.top + b.t.bottom) / 2);
      if (d >= 0.3 && d <= 6) out.push({ kind: '文字', d: d.toFixed(2) + 'px', a: label(a.c), b: label(b.c), key: name(a.c) + '|' + name(b.c), box: box(a.t, b.t) });
    }
    const ctl = [...row.children].filter((c) => vis(c) && /^(BUTTON|INPUT|SELECT|A)$/.test(c.tagName) && !/^(checkbox|radio|hidden|file|range)$/.test(c.type || '')).map((c) => ({ c, r: c.getBoundingClientRect() }));
    for (let i = 0; i < ctl.length; i++) for (let j = i + 1; j < ctl.length; j++) {
      const a = ctl[i], b = ctl[j];
      const ov = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (ov < Math.min(a.r.height, b.r.height) * 0.5) continue;
      const dh = Math.abs(a.r.height - b.r.height), dc = Math.abs((a.r.top + a.r.bottom) / 2 - (b.r.top + b.r.bottom) / 2);
      if ((dh >= 0.5 && dh <= 8) || (dc >= 0.5 && dc <= 8)) out.push({ kind: '部品', d: '高さの差 ' + dh.toFixed(1) + 'px・中心の差 ' + dc.toFixed(1) + 'px', a: label(a.c) + '[' + a.r.height.toFixed(1) + ']', b: label(b.c) + '[' + b.r.height.toFixed(1) + ']', key: name(a.c) + '|' + name(b.c), box: box(a.r, b.r) });
    }
  });
  // ふりがな = <ruby>（ふりがな付きの氏名）が 2 行以上に折れているもの。折れると、ふりがなが文字数の割合で分かれて漢字と合わなくなる。
  document.querySelectorAll('ruby').forEach((rb) => {
    if (!vis(rb)) return;
    const base = [...rb.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim())[0]; if (!base) return;
    const g = document.createRange(); g.selectNodeContents(base);
    const tops = {}; [...g.getClientRects()].forEach((r) => { if (r.width > 1) tops[Math.round(r.top)] = 1; });
    if (Object.keys(tops).length > 1) { const r = rb.getBoundingClientRect(); const host = rb.closest('[id]'); out.push({ kind: 'ふりがな', d: Object.keys(tops).length + ' 行に折れている', a: 'RUBY:' + rb.textContent.trim().slice(0, 14), b: '（' + (host ? '#' + host.id : '') + '）', key: 'ruby|' + rb.textContent.trim().slice(0, 4) + '|' + (host ? host.id.replace(/[0-9]+/g, 'N') : '') + '|' + (rb.parentNode.className || rb.parentNode.tagName), box: { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height } }); }
  });
  // はみ出し = ふりがな付きの氏名が、入っている箱（はみ出しを切る箱・画面）の外に出ているもの
  document.querySelectorAll('ruby').forEach((rb) => {
    if (!vis(rb)) return;
    const r = rb.getBoundingClientRect(); let p = rb.parentNode, lim = null;
    while (p && p !== document.body) { const cs = getComputedStyle(p); if (/(hidden|clip|auto|scroll)/.test(cs.overflowX)) { lim = p; break; } p = p.parentNode; }
    const lr = lim ? lim.getBoundingClientRect() : { left: 0, right: document.documentElement.clientWidth };
    const scrolls = lim && /(auto|scroll)/.test(getComputedStyle(lim).overflowX);
    if (!scrolls && (r.right > lr.right + 1 || r.left < lr.left - 1)) { const host = rb.closest('[id]'); out.push({ kind: 'はみ出し', d: (r.right - lr.right).toFixed(0) + 'px 外', a: 'RUBY:' + rb.textContent.trim().slice(0, 14), b: '（' + (host ? '#' + host.id : '') + '）', key: 'rubyover|' + rb.textContent.trim().slice(0, 4) + '|' + (host ? host.id.replace(/[0-9]+/g, 'N') : '') + '|' + (rb.parentNode.className || rb.parentNode.tagName), box: { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height } }); }
  });
  // 箱からのはみ出し = ふりがな付きの氏名が、入っている箱（ボタン・表のマス・枠線や地色のある箱）の外に出ているもの
  document.querySelectorAll('ruby').forEach((rb) => {
    if (!vis(rb)) return;
    const r = rb.getBoundingClientRect(); let p = rb.parentNode, bx = null;
    while (p && p !== document.body) { const cs = getComputedStyle(p); const boxy = /^(BUTTON|TD|TH|LI)$/.test(p.tagName) || parseFloat(cs.borderLeftWidth) > 0 || parseFloat(cs.borderRightWidth) > 0 || (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent'); if (boxy && cs.display !== 'inline') { bx = p; break; } p = p.parentNode; }
    if (!bx) return;
    const b = bx.getBoundingClientRect();
    if (r.right > b.right + 1 || r.left < b.left - 1) { const host = rb.closest('[id]'); out.push({ kind: '箱からはみ出し', d: Math.max(r.right - b.right, b.left - r.left).toFixed(0) + 'px 外', a: 'RUBY:' + rb.textContent.trim().slice(0, 14), b: '（' + name(bx) + (host ? ' in #' + host.id : '') + '）', key: 'rubybox|' + rb.textContent.trim().slice(0, 4) + '|' + name(bx).replace(/[0-9]+/g, 'N') + '|' + (host ? host.id.replace(/[0-9]+/g, 'N') : ''), box: { x: Math.min(r.left, b.left) + scrollX, y: Math.min(r.top, b.top) + scrollY, w: Math.max(r.right, b.right) - Math.min(r.left, b.left), h: Math.max(r.bottom, b.bottom) - Math.min(r.top, b.top) } }); }
  });
  return out;
};

const NAMES = [['山田 太郎', 'やまだ たろう', 'A'], ['鈴木 一郎', 'すずき いちろう', 'A'], ['佐藤 花子', 'さとう はなこ', 'A'], ['勅使河原 龍之介', 'てしがわら りゅうのすけ', 'A'], ['高橋 三郎', 'たかはし さぶろう', 'B'], ['伊藤 さくら', 'いとう さくら', 'B'], ['小比類巻 かほる', 'こひるいまき かほる', 'B'], ['長谷川 勇気', 'はせがわ ゆうき', 'B'], ['小林 誠', 'こばやし まこと', 'B']];

// とても長い氏名（14 文字）を 1 人入れた組。ふつうの長さの氏名だけでは出ない「箱からのはみ出し」を見る（Codex 指摘 2026-12-16:
//   長い氏名を入れていなかったので、対局カードの氏名ボタンからのはみ出しを見落とした）。
const LONG_NAMES = NAMES.map((n) => (n[0] === '佐藤 花子' ? ['アレクサンダー クリストファー', 'あれくさんだー くりすとふぁー', 'A'] : n));
// とても長い氏名のときだけ出る、いまは直していないもの（この PR の前＝本番 v163 から同じ。作者に報告済み 2026-12-16）。
//   ここに無いものが 1 件でも出たら失敗。ここにあるのに出なくなったものがあっても失敗（直ったら、この表から消す）。
const KNOWN_LONG = [
  { kind: 'ふりがな', a: /^RUBY:アレクサンダー/, b: /#wb_/, why: '対局カードの氏名ボタン: 幅に上限があるので 2 行に折る（折らないとボタンからはみ出す）' },
  { kind: 'はみ出し', a: /^RUBY:アレクサンダー/, b: /#[ab]-list/, why: '受付の一覧（スマホ幅）: 長い氏名は「…」で省略する作り' },
  { kind: '箱からはみ出し', a: /^RUBY:アレクサンダー/, b: /sb-col-name/, why: 'スマホ星取表（スマホ幅）: 氏名の列の幅が決まっていて、長い氏名が隣の列に重なる' },
  { kind: 'はみ出し', a: /^RUBY:/, b: /^（）$/, where: /印刷: 対戦成績/, why: '印刷の対戦成績: とても長い氏名が 1 人いると、表が紙の幅より広くなる' },
];

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined, args: ['--lang=ja-JP'] });
  const visited = [], sets = [];
  let shotNo = 0;
  if (SAVE) fs.mkdirSync(SAVE, { recursive: true });
  const fileOnly = (pg) => pg.route('**/*', (r) => (r.request().url().startsWith('file:') ? r.continue() : r.abort()));
  for (const SET of [{ tag: '', names: NAMES, allow: ALLOW }, { tag: '長い氏名: ', names: LONG_NAMES, allow: KNOWN_LONG }]) {
  const found = {}; sets.push({ SET, found });
  for (const W of [1000, 375]) {
    const see = async (pg, label) => {
      label = SET.tag + label; visited.push(W + ' ' + label);
      if (await pg.evaluate(ONE_FONT)) await pg.waitForTimeout(120);
      const r = await pg.evaluate(SCAN);
      for (const x of r) {
        const k = x.kind + '|' + x.key;
        if (found[k]) continue;
        const allow = SET.allow.filter((al) => (!al.kind || al.kind === x.kind) && al.a.test(x.a) && al.b.test(x.b) && (!al.where || al.where.test(label)))[0];
        if (allow) allow.hit = true;
        found[k] = { where: W + ' ' + label, x, allow: allow ? allow.why : '' };
        if (SAVE && !allow) { const b = x.box, pad = 40; const full = await pg.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight })); try { await pg.screenshot({ path: path.join(SAVE, String(++shotNo).padStart(2, '0') + '.png'), fullPage: true, clip: { x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), width: Math.min(full.w - Math.max(0, b.x - pad), b.w + 2 * pad), height: Math.min(full.h - Math.max(0, b.y - pad), b.h + 2 * pad) } }); found[k].shot = shotNo; } catch (e) { found[k].shot = 'x'; } }
      }
    };
    const ctx = await browser.newContext({ viewport: { width: W, height: 900 }, deviceScaleFactor: SAVE ? 2 : 1, timezoneId: 'Asia/Tokyo', locale: 'ja-JP' });
    const pg = await ctx.newPage();
    await fileOnly(pg);
    const URL = 'file://' + path.join(ROOT, 'shogi_v4.html');
    await pg.goto(URL); await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object');
    const sl = (ms) => pg.waitForTimeout(ms);
    const must = async (sel, what) => { const l = (typeof sel === 'string' ? pg.locator(sel) : sel).first(); if (!(await l.isVisible())) throw new Error('画面を開けない: ' + what + '（幅 ' + W + '）'); return l; };
    const modalBtn = (re) => pg.locator('#app-modal button', { hasText: re }).first();
    const yes = async (label) => { for (let k = 0; k < 3; k++) { const b = modalBtn(/^(はい|OK|今日の日付に直す)$/); if (!(await b.isVisible())) return; await see(pg, '確認画面 ' + label + (k ? ' ' + (k + 1) : '')); await b.click(); await sl(150); } };
    const openAll = () => pg.evaluate(() => { [...document.querySelectorAll('details')].forEach((d) => { if (d.getBoundingClientRect().width > 0) d.open = true; }); });

    // 印刷用の文書（別ウィンドウに出す HTML）を取り出し、A4 縦の印刷幅（約 718px）で開いて同じ検査にかける。
    const seePrint = async (fn, label) => {
      const html = await pg.evaluate(async (fn) => { let cap = null; const oc = URL.createObjectURL, ow = window.open, oa = window.alert; URL.createObjectURL = function (b) { cap = b; return 'blob:x'; }; window.open = function () { return { focus: function () {}, closed: false }; }; window.alert = function () {}; try { window[fn](); } finally { URL.createObjectURL = oc; window.open = ow; window.alert = oa; } return cap ? await cap.text() : null; }, fn);
      if (!html || html.length < 500) throw new Error('印刷用の文書を取り出せない: ' + label);
      const c3 = await browser.newContext({ viewport: { width: 718, height: 1000 }, deviceScaleFactor: SAVE ? 2 : 1 }); const p4 = await c3.newPage(); await fileOnly(p4);
      await p4.setContent(html.replace(/window\.print\(\)/g, 'void 0').replace(/window\.close\(\)/g, 'void 0')); await p4.emulateMedia({ media: 'print' }); await p4.waitForTimeout(200);
      await see(p4, '印刷: ' + label); await c3.close();
    };
    await see(pg, '受付（開いた直後）');
    await openAll(); await see(pg, '受付（折りたたみを全部開く）');
    for (const n of SET.names) { await pg.fill('#inp-name', n[0]); await pg.fill('#inp-yomi', n[1]); await pg.selectOption('#inp-class', n[2]); await pg.click('#addBtn'); await sl(40); }
    await see(pg, '受付（9 名）');
    await (await must(pg.locator('#reg-class-grid button', { hasText: '⋯ 編集' }), '行の編集メニュー')).click(); await sl(250);
    await must('#pes-name', '編集メニュー'); await see(pg, '編集メニュー');
    await pg.click('#pes-name'); await sl(250); await must(modalBtn(/^OK$/), '名前の入力'); await see(pg, '名前の入力');
    await modalBtn(/^キャンセル$/).click(); await sl(200);
    await pg.click('#tab-tournament'); await sl(150); await see(pg, '対局管理（開始前）');
    await pg.click('#startBtnClass_A'); await sl(200); await yes('A 開始');
    await pg.click('#startBtnPartial_B'); await sl(200); await yes('B 部分開始'); await see(pg, '対局管理（B 部分開始・未割当）');
    await (await must(pg.locator('button', { hasText: '未手合いをまとめて1局目作成' }), '未手合いをまとめて')).click(); await sl(200);
    await must(modalBtn(/^はい$/), '奇数の確認画面'); await yes('B 1 局目');
    await see(pg, '対局管理（1 回戦・未入力）');
    if (W === 1000) await seePrint('printPairings', '現在の組み合わせ');
    const pick = async (c) => { const n = await pg.evaluate((c) => { const btn = document.getElementById('submitBtn_' + c); let box = btn.parentNode; while (box && box.querySelectorAll('.winner-btn').length < 2) box = box.parentNode; const bs = [...box.querySelectorAll('.winner-btn')]; let k = 0; for (let i = 0; i + 1 < bs.length; i += 2) { if (!bs[i].classList.contains('selected') && !bs[i + 1].classList.contains('selected')) { bs[i].click(); k++; } } return k; }, c); await sl(150); return n; };
    await pg.evaluate(() => document.querySelector('.winner-btn').click()); await sl(150); await see(pg, '対局管理（1 卓だけ入力）');
    await pick('A'); await see(pg, '対局管理（全卓入力・不戦勝の案内）');
    for (const c of ['A', 'B']) for (let r = 1; r <= 4; r++) { await pick(c); await must('#submitBtn_' + c, c + ' ' + r + ' 回戦の確定'); await pg.click('#submitBtn_' + c); await sl(200); await yes(c + ' ' + r + ' 回戦 確定'); if (await pg.locator('#backup-nudge').isVisible()) { await see(pg, '節目の帯 ' + c + r); await pg.click('#backup-nudge-later'); await sl(100); } if (r === 2) await see(pg, '対局管理（' + c + ' 3 回戦）'); }
    await see(pg, '対局管理（全部終了）');
    if (W === 1000) { await seePrint('printResults', '対戦成績'); await seePrint('downloadReport', '大会報告書'); }
    for (const t of [['result', '最終結果'], ['master', '会員名簿'], ['history', '大会履歴'], ['reg', '参加者登録（対局後）']]) { await pg.click('#tab-' + t[0]); await sl(200); await see(pg, t[1]); await openAll(); await sl(100); await see(pg, t[1] + '（全部開く）'); }
    await pg.click('#saveBtn'); await sl(300); await yes('名簿に反映');
    await pg.click('#tab-master'); await sl(250); await see(pg, '会員名簿（9 名）');
    await pg.click('#tab-history'); await sl(150); await pg.click('#history-save-btn'); await sl(250); await yes('履歴へ保存'); await see(pg, '大会履歴（保存後）');
    await pg.click('#tab-reg'); await sl(150);
    await pg.click('#headerMenuBtn'); await sl(250); await must('#backupBtn', '☰ メニュー'); await see(pg, '☰ メニュー');
    await pg.click('#backupBtn'); await sl(300); await must(pg.locator('#backup-modal button', { hasText: '閉じる' }), 'バックアップ'); await see(pg, 'バックアップ');
    await pg.locator('#backup-modal button', { hasText: '閉じる' }).first().click(); await sl(150);
    await pg.locator('#app-footer button').first().click(); await sl(250); await must('#release-notes-modal', '更新のお知らせ'); await see(pg, '更新のお知らせ');
    await pg.keyboard.press('Escape'); await sl(150);
    // ヘルプ（各タブの「？ ヘルプ」）
    for (const t of ['reg', 'tournament', 'result', 'master', 'history']) {
      await pg.click('#tab-' + t); await sl(150);
      const ids = await pg.evaluate(() => [...document.querySelectorAll('button[id^="helpBtn"]')].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map((b) => b.id));
      for (const id of ids) { await pg.evaluate((id) => document.getElementById(id).click(), id); await sl(250); await must('#help-modal', 'ヘルプ ' + id); await see(pg, 'ヘルプ ' + id); await pg.keyboard.press('Escape'); await sl(150); if (await pg.locator('#help-modal').isVisible()) { await pg.evaluate(() => { const b = document.querySelector('#help-modal button'); if (b) b.click(); }); await sl(120); } }
    }
    // スマホ星取表（同じ端末の別タブ）
    const p2 = await ctx.newPage(); await fileOnly(p2); await p2.goto(URL + '#scoreboard'); await p2.waitForTimeout(800);
    if (!(await p2.evaluate(() => document.body.classList.contains('sb-active')))) throw new Error('スマホ星取表を開けない（幅 ' + W + '）');
    await see(p2, 'スマホ星取表');
    // 自分の名前を選んだあとの表示（個人の成績・次の対局）
    const sIn = p2.locator('#scoreboard-view input[type="search"], #scoreboard-view input[type="text"]').first();
    if (!(await sIn.isVisible())) throw new Error('スマホ星取表の検索欄が無い（幅 ' + W + '）');
    await sIn.fill('勅使'); await p2.waitForTimeout(300);
    const pk = p2.locator('[data-sbpick]').first(); if (!(await pk.isVisible())) throw new Error('スマホ星取表で名前を選べない（幅 ' + W + '）');
    await see(p2, 'スマホ星取表（名前の候補）'); await pk.click(); await p2.waitForTimeout(300);
    if (!(await p2.locator('.sb-pv-name').first().isVisible())) throw new Error('スマホ星取表の個人の表示を開けない（幅 ' + W + '）');
    await see(p2, 'スマホ星取表（自分の表示）'); await p2.close();
    await ctx.close();

    if (SET.tag) continue;   // ここから下の画面には参加者の氏名が出ない＝長い氏名の組では見ない
    // クラウド管理（偽クラウド・管理者）
    { const o = await stub.open(browser, stub.seedDb(6), stub.ADMIN, null, { width: W, height: 900 });
      await see(o.pg, 'クラウド管理（最初）');
      const navs = await o.pg.evaluate(() => [...document.querySelectorAll('.nav-pill')].map((e) => e.getAttribute('data-nav')));
      if (navs.length < 3) throw new Error('クラウド管理のメニューが無い');
      for (const n of navs) { await o.pg.click('.nav-pill[data-nav="' + n + '"]'); await o.pg.waitForTimeout(400); await see(o.pg, 'クラウド管理 ' + n); await o.pg.evaluate(() => { [...document.querySelectorAll('details')].forEach((d) => { if (d.getBoundingClientRect().width > 0) d.open = true; }); }); await o.pg.waitForTimeout(100); await see(o.pg, 'クラウド管理 ' + n + '（全部開く）'); }
      await o.ctx.close(); }
    // そのほかのページ
    for (const f of ['index.html', 'app/index.html', 'docs/privacy.html', 'docs/terms.html', 'docs/manual_first_time.html', 'docs/manual_print.html', 'docs/manual_sp.html', 'docs/install_guide.html']) {
      const c2 = await browser.newContext({ viewport: { width: W, height: 900 }, deviceScaleFactor: SAVE ? 2 : 1 }); const p3 = await c2.newPage(); await fileOnly(p3);
      await p3.goto('file://' + path.join(ROOT, f)); await p3.waitForTimeout(400);
      if ((await p3.evaluate(() => document.body.innerText.length)) < 50) throw new Error('ページを開けない: ' + f);
      await see(p3, f); await c2.close();
    }
  }
  }
  await browser.close();
  const all = [].concat.apply([], sets.map((st) => Object.keys(st.found).map((k) => st.found[k]))), real = all.filter((f) => !f.allow), allowed = all.filter((f) => f.allow);
  console.log('  通った画面 ' + visited.length + ' 個: ' + visited.filter((v) => v.indexOf('1000 ') === 0).map((v) => v.slice(5)).join(' / '));
  real.forEach((f) => console.log('  ✗ ' + (f.shot ? '[' + f.shot + '] ' : '') + f.where + ' | ' + f.x.kind + ' ' + f.x.d + ' | ' + f.x.a + ' | ' + f.x.b));
  allowed.forEach((f) => console.log('  （対象外）' + f.where + ' | ' + f.x.a + ' | ' + f.x.b + ' — ' + f.allow));
  let pass = 0, fail = 0; const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };
  ok(visited.length >= 204 && visited.filter((v) => v.indexOf('1000 ') === 0).length === visited.filter((v) => v.indexOf('375 ') === 0).length + 6, 'A1 画面を黙って飛ばしていない（' + visited.length + ' 個・幅 2 通り）');
  ok(KNOWN_LONG.filter((k) => !k.hit).length === 0, 'A3 「長い氏名で直していないもの」の表に、もう出なくなったものが無い（残り: ' + KNOWN_LONG.filter((k) => !k.hit).map((k) => k.why.slice(0, 12)).join(' / ') + '）');
  ok(real.length === 0, 'A2 同じ行の文字・操作部品の高さのずれ、ふりがなの折れ 0 件（実際 ' + real.length + ' 件）');
  console.log('  TEXT-ROW-ALIGN-001 e2e: ' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('  ✗ FAIL: ' + String(e && e.message || e)); console.log('  TEXT-ROW-ALIGN-001 e2e: 0 PASS / 1 FAIL'); process.exit(1); });
