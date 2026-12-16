#!/usr/bin/env node
// MANUAL-SHOTS-001: 「はじめての運営マニュアル」（docs/manual_first_time.html）の画面写真を、いまのアプリから撮り直す。
//
//   使い方: PW_CHROME=<chromium> node scripts/manual_shots.js [出力フォルダ]     （既定 /tmp/manual_shots）
//           python3 scripts/manual_shots_embed.py [出力フォルダ]                  （マニュアルへ埋め込む）
//
//   なぜ道具にするか: 画面写真は手で撮ると、アプリを変えるたびに古くなる（2026-12 時点で v134 の写真のまま 30 版ぶん放置されていた）。
//     アプリを変えたら、この道具を回して撮り直す。マニュアルの本文に「どの版で撮ったか」も、この道具の結果から書き込む。
//   撮り方: マニュアルの手順と同じ順に、実ブラウザでアプリを操作する（練習と同じ流れ）。登場する名前はすべて架空。
//     ネットワークは遮断（クラウドへは出ない）。日付は固定（実行した日に左右されない）。
//   保証しないこと: 写真の中身が説明文と合っているかは、人が見て確かめる（道具は「撮れたこと」しか確かめない）。
'use strict';
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const TARGET = 'file://' + path.join(ROOT, 'shogi_v4.html');
const OUT = path.resolve(process.argv[2] || '/tmp/manual_shots');
const EXEC = process.env.PW_CHROME || undefined;
const TODAY = '2027-01-16T09:00:00+09:00';   // 架空の大会当日（土曜）
const W = parseInt(process.env.MS_W || '1000', 10);

const A = [['山田 太郎', 'やまだ たろう'], ['鈴木 一郎', 'すずき いちろう'], ['佐藤 花子', 'さとう はなこ'], ['田中 次郎', 'たなか じろう']];
const B = [['高橋 三郎', 'たかはし さぶろう'], ['伊藤 さくら', 'いとう さくら'], ['渡辺 健', 'わたなべ けん'], ['中村 勇気', 'なかむら ゆうき'], ['小林 誠', 'こばやし まこと']];

const done = [];
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: EXEC, args: ['--lang=ja-JP'], env: Object.assign({}, process.env, { LANGUAGE: 'ja', LC_ALL: 'ja_JP.UTF-8' }) })   // 日付・時刻の欄を日本語の書式で出す;
  const ctx = await browser.newContext({ viewport: { width: W, height: 900 }, deviceScaleFactor: 1.5, timezoneId: 'Asia/Tokyo', locale: 'ja-JP', acceptDownloads: true });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', (e) => errs.push(String(e.message)));
  await pg.route('**/*', (r) => (r.request().url().startsWith('file:') ? r.continue() : r.abort()));
  await pg.clock.install({ time: new Date(TODAY) });
  // 組み合わせの乱数を固定する（撮るたびに対戦相手が変わらないように）。
  await pg.addInitScript(() => { let x = 20270116; Math.random = function () { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; }; });
  await pg.goto(TARGET);
  await pg.waitForFunction(() => typeof addPlayer === 'function' && typeof state === 'object');
  await pg.addStyleTag({ content: '.ms-frame{outline:3px solid #d32f2f !important;outline-offset:3px !important;border-radius:8px}' });
  const sleep = (ms) => pg.waitForTimeout(ms);

  // 赤枠を付ける／外す
  const frame = (sels, on) => pg.evaluate(([sels, on]) => { sels.forEach((s) => { document.querySelectorAll(s).forEach((e) => e.classList[on ? 'add' : 'remove']('ms-frame')); }); }, [sels, on]);
  // 撮る。opt.sel=この要素（複数可）を囲む範囲／opt.clip=固定範囲／なければ表示中の画面。opt.frame=赤枠を付ける要素。opt.pad=余白。
  async function shot(name, opt) {
    opt = opt || {};
    await pg.clock.runFor(6000);   // 一時的なお知らせ（「保存しました」など）が消えるのを待つ
    if (opt.tall) { await pg.setViewportSize({ width: W, height: opt.tall }); await sleep(150); }
    if (opt.frame) await frame(opt.frame, true);
    let clip = opt.clip || null;
    if (opt.sel) {
      const sels = [].concat(opt.sel);
      await pg.locator(sels[0]).first().scrollIntoViewIfNeeded();
      if (opt.scrollTop != null) await pg.evaluate((y) => window.scrollTo(0, y), opt.scrollTop);
      await sleep(120);
      clip = await pg.evaluate(([sels, pad, full]) => {
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
        sels.forEach((s) => { const e = document.querySelector(s); if (!e) throw new Error('要素が無い: ' + s); const r = e.getBoundingClientRect(); x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom); });
        if (full) { x0 = 0; x1 = window.innerWidth; }
        x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(window.innerWidth, x1 + pad); y1 = Math.min(window.innerHeight, y1 + pad);
        return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
      }, [sels, opt.pad == null ? 10 : opt.pad, !!opt.fullWidth]);
      if (opt.maxHeight && clip.height > opt.maxHeight) clip.height = opt.maxHeight;
    }
    const file = path.join(OUT, name + '.png');
    await pg.screenshot(clip ? { path: file, clip } : { path: file });
    if (opt.frame) await frame(opt.frame, false);
    if (opt.tall) { await pg.setViewportSize({ width: W, height: 900 }); await sleep(100); }
    done.push(name);
    console.log('  撮影 ' + name + (clip ? '  ' + Math.round(clip.width) + '×' + Math.round(clip.height) : ''));
  }
  const modalShown = () => { const m = document.getElementById('app-modal'); return !!m && getComputedStyle(m).display !== 'none'; };
  const modalText = () => { const m = document.getElementById('app-modal'); return m && getComputedStyle(m).display !== 'none' ? m.innerText : '(なし)'; };
  const dbg = async (label, fn) => console.log('DBG ' + label + ': ' + JSON.stringify(await pg.evaluate(fn)));
  const tab = async (id) => { await pg.click('#' + id); await sleep(150); await pg.evaluate(() => window.scrollTo(0, 0)); };
  const modalYes = async () => { await pg.locator('#app-modal button', { hasText: /^(はい|OK|開始する|確定する)$/ }).first().click(); await sleep(200); };

  // ---- 第1章 開いた直後 ----
  await shot('first_open', { clip: { x: 0, y: 0, width: W, height: 760 } });
  await shot('header_sync', { clip: { x: 0, y: 0, width: W, height: 120 }, frame: ['#saveBtn'] });

  // ---- 第3章 大会の設定（開催日）----
  await pg.evaluate(() => { document.getElementById('reg-setup-details').open = true; });
  await shot('setup_date', { sel: ['#reg-setup-details'], frame: ['#inp-setup-date'], maxHeight: 520 });
  await shot('setup_rounds', { sel: ['#class-manager-section', '#rounds-config-section'], frame: ['#inp-rounds'] });
  await pg.evaluate(() => { document.getElementById('reg-setup-details').open = false; });

  // ---- 第3章 手入力 ----
  await pg.evaluate(() => { document.getElementById('reg-manual-details').open = true; });
  await pg.fill('#inp-name', A[0][0]); await pg.fill('#inp-yomi', A[0][1]); await pg.selectOption('#inp-class', 'A');
  await pg.evaluate(() => document.activeElement && document.activeElement.blur());
  await shot('manual_entry', { sel: ['#reg-manual-details'], fullWidth: true, frame: ['#reg-manual-details button.btn-primary, #addBtn'], pad: 60, maxHeight: 430 });

  // ---- 第3章 9 名を登録 ----
  const reg = async (nm, yomi, cls) => { await pg.fill('#inp-name', nm); await pg.fill('#inp-yomi', yomi); await pg.selectOption('#inp-class', cls); await pg.click('#addBtn'); await sleep(80); };
  for (const p of A) await reg(p[0], p[1], 'A');
  for (const p of B) await reg(p[0], p[1], 'B');
  await pg.evaluate(() => { document.getElementById('reg-manual-details').open = false; });
  await pg.evaluate(() => window.scrollTo(0, 0));
  await shot('reg_list', { sel: ['#reg-class-grid'], fullWidth: true, pad: 12, tall: 1500 });

  // ---- 第4章 対局管理（偶数 A・奇数 B）----
  await tab('tab-tournament');
  await shot('start_even_odd', { clip: { x: 0, y: 0, width: W, height: 420 }, frame: ['#startBtnClass_A'] });
  await pg.click('#startBtnClass_A'); await sleep(250);
  if (await pg.evaluate(modalShown)) await modalYes();
  // 奇数の B: 部分開始 → 未手合いをまとめて 1 局目作成 → 確認画面
  await pg.click('#startBtnPartial_B'); await sleep(250);
  if (await pg.evaluate(modalShown)) await modalYes();
  await pg.locator('button', { hasText: '未手合いをまとめて1局目作成' }).first().click(); await sleep(250);
  await shot('odd_confirm', { sel: ['#app-modal .app-modal-box'], pad: 24 });
  await modalYes();
  // 目印を付ける（撮る範囲を選ぶため。アプリの動きには関わらない）
  const mark = (name, fn) => pg.evaluate(([name, src]) => { const e = (new Function('return (' + src + ')()'))(); if (!e) throw new Error('目印を付けられない: ' + name); document.querySelectorAll('[data-ms="' + name + '"]').forEach((x) => x.removeAttribute('data-ms')); e.setAttribute('data-ms', name); }, [name, fn.toString()]);
  const M = (name) => '[data-ms="' + name + '"]';
  const cardOf = (cls) => new Function('return document.getElementById("submitBtn_' + cls + '").closest(".section,.card,.class-col,[data-class-id]") || document.getElementById("submitBtn_' + cls + '").parentNode.parentNode');

  // ---- 第5章 節目の帯・抜け番（不戦勝）の案内 ----
  await pg.evaluate(() => window.scrollTo(0, 0));
  await shot('backup_nudge', { sel: ['#backup-nudge'], fullWidth: true, pad: 6 });
  await pg.click('#backup-nudge-later'); await sleep(150);
  await mark('bye', () => [...document.querySelectorAll('.alert-warn')].filter((e) => /不戦勝/.test(e.innerText))[0]);
  await mark('byeBtn', () => document.getElementById('submitBtn_B'));
  await shot('bye_notice', { sel: [M('bye'), '#submitBtn_B'], pad: 14 });

  // ---- 第5章 勝敗の入力 ----
  const pickAll = async (cls, which) => { await pg.evaluate(([cls, which]) => { const btn = document.getElementById('submitBtn_' + cls); let box = btn.parentNode; while (box && box.querySelectorAll('.winner-btn').length < 2) box = box.parentNode; const bs = [...box.querySelectorAll('.winner-btn')]; for (let i = 0; i + 1 < bs.length; i += 2) { if (!bs[i].classList.contains('selected') && !bs[i + 1].classList.contains('selected')) bs[i + (which || 0)].click(); } }, [cls, which || 0]); await sleep(200); };
  // 1 卓だけ入力した状態（勝った人の色が変わる）
  await pg.evaluate(() => { const b = document.querySelector('.winner-btn'); b.click(); });
  await sleep(200);
  await mark('card1', () => document.querySelector('.winner-btn.selected').closest('div[class*="match"],.pairing-card') || document.querySelector('.winner-btn.selected').parentNode.parentNode.parentNode);
  await shot('winner_pick', { sel: [M('card1')], pad: 12 });
  await pickAll('A');
  await mark('okbar', () => [...document.querySelectorAll('.alert-ok')].filter((e) => /入力済みです/.test(e.innerText))[0]);
  await shot('confirm_next', { sel: [M('okbar'), '#submitBtn_A'], pad: 14, frame: ['#submitBtn_A'] });
  const next = async (cls) => { await pg.click('#submitBtn_' + cls); await sleep(250); if (await pg.evaluate(modalShown)) { await dbg('確定の確認 ' + cls, modalText); await modalYes(); } if (await pg.evaluate(() => getComputedStyle(document.getElementById('backup-nudge')).display !== 'none')) { await pg.click('#backup-nudge-later'); await sleep(100); } };
  await next('A');                       // A 2 回戦へ
  await pickAll('A'); await next('A');   // A 3 回戦へ（勝数の違う同士が当たる）
  await mark('warn3', () => [...document.querySelectorAll('.alert-warn')].filter((e) => /要確認/.test(e.innerText))[0]);
  await mark('colA', () => { let e = document.getElementById('submitBtn_A'); while (e && !(e.getBoundingClientRect().width > 300 && /開始済み/.test(e.innerText))) e = e.parentNode; return e; });
  await shot('need_check', { sel: [M('colA')], pad: 6, maxHeight: 760, tall: 1600 });
  await pickAll('A'); await next('A'); await pickAll('A'); await next('A');   // A 4 回戦まで終了
  // B: 1 回戦を確定（小林さんが不戦勝）→ 2 回戦
  await pickAll('B'); await next('B');

  // ---- 第7章 名前の修正・棄権 ----
  await tab('tab-reg');
  // 参加者の行と、その行の「⋯ 編集」に目印を付ける
  const markRow = (key, nm) => pg.evaluate(([key, nm]) => {
    const isEdit = (x) => /編集/.test(x.innerText) && !/一括/.test(x.innerText);
    const b = [...document.querySelectorAll('#reg-class-grid button')].filter(isEdit).filter((x) => {
      let e = x.parentNode, row = null;   // その「⋯ 編集」だけを含む、いちばん大きい囲み＝その人の行
      while (e && [...e.querySelectorAll('button')].filter(isEdit).length === 1) { row = e; e = e.parentNode; }
      x.__row = row; return !!row && row.innerText.indexOf(nm) >= 0;
    })[0];
    if (!b) throw new Error('行が無い: ' + nm);
    document.querySelectorAll('[data-ms="' + key + '"],[data-ms="' + key + 'Btn"]').forEach((x) => x.removeAttribute('data-ms'));
    b.setAttribute('data-ms', key + 'Btn'); b.__row.setAttribute('data-ms', key);
  }, [key, nm]);
  await markRow('rowY', '山田 太郎');
  await shot('row_edit', { sel: [M('rowY')], fullWidth: true, pad: 12, frame: [M('rowYBtn')] });
  await markRow('rowN', '中村 勇気');
  await pg.click(M('rowNBtn')); await sleep(250);
  await mark('sheet', () => document.getElementById('pes-name').parentNode);
  await shot('edit_menu', { sel: [M('sheet')], pad: 14 });
  await pg.click('#pes-name'); await sleep(250);
  await pg.locator('#app-modal input').first().fill('中村 勇樹');
  await pg.locator('#app-modal button', { hasText: /^OK$/ }).click(); await sleep(300);
  await mark('nameBox', () => { const m = document.getElementById('member-sync-modal'); return m.querySelector('[class*="box"],[role="document"]') || m.firstElementChild || m; });
  await shot('name_confirm', { sel: [M('nameBox')], pad: 16 });
  await pg.locator('#member-sync-modal button', { hasText: 'この大会のみ修正' }).click(); await sleep(250);
  // 棄権（小林 誠）
  await markRow('rowK', '小林 誠');
  await pg.click(M('rowKBtn')); await sleep(250);
  await pg.click('#pes-withdraw'); await sleep(250);
  if (await pg.evaluate(modalShown)) { await dbg('棄権の確認', modalText); await modalYes(); }
  await markRow('rowK', '小林 誠');
  await shot('withdrawn_row', { sel: [M('rowK')], fullWidth: true, pad: 12 });

  // ---- B を最後まで ----
  await tab('tab-tournament');
  for (let r = 0; r < 3; r++) { await pickAll('B'); await next('B'); }

  // ---- 第6章 最終結果・報告書 ----
  await tab('tab-result');
  await shot('result_standings', { sel: ['#result-list'], fullWidth: true, pad: 8, tall: 2600 });
  await mark('sendRow', () => document.getElementById('cloudSendBtn').parentNode);
  await shot('cloud_send', { sel: [M('sendRow')], fullWidth: true, pad: 30, frame: ['#cloudSendBtn'], tall: 2600 });
  await mark('repForm', () => document.getElementById('rep-title').closest('.rep-form'));
  await shot('report_form', { sel: [M('repForm')], fullWidth: true, pad: 8, tall: 3200, frame: ['#rep-date'] });

  // ---- 第6章 片付け: 名簿に反映 → 履歴へ保存 → バックアップ ----
  await pg.evaluate(() => window.scrollTo(0, 0));
  await pg.click('#saveBtn'); await sleep(300);
  for (let k = 0; k < 4 && await pg.evaluate(modalShown); k++) { await dbg('名簿に反映 ' + k, modalText); await modalYes(); }
  await tab('tab-history');
  await shot('history_before', { clip: { x: 0, y: 0, width: W, height: 560 }, frame: ['#history-save-btn'] });
  await pg.click('#history-save-btn'); await sleep(300);
  for (let k = 0; k < 3 && await pg.evaluate(modalShown); k++) { await dbg('履歴へ保存 ' + k, modalText); await modalYes(); }
  await pg.evaluate(() => window.scrollTo(0, 0));
  await shot('history_after', { clip: { x: 0, y: 0, width: W, height: 640 } });

  // ---- 第2章 ☰ メニュー・バックアップ・全リセット ----
  await pg.click('#headerMenuBtn'); await sleep(300);
  await mark('menu', () => document.getElementById('backupBtn').parentNode);
  await shot('menu_sheet', { sel: [M('menu')], pad: 14, frame: ['#backupBtn', '#resetBtn'] });
  await pg.click('#backupBtn'); await sleep(350);
  await mark('bkBox', () => { const m = document.getElementById('backup-modal'); return [...m.querySelectorAll('div')].filter((d) => /バックアップを保存/.test(d.innerText) && d.getBoundingClientRect().width < 500)[0] || m; });
  await shot('backup_modal', { sel: [M('bkBox')], pad: 14 });
  await pg.locator('#backup-modal button', { hasText: '閉じる' }).first().click(); await sleep(200);
  await pg.click('#headerMenuBtn'); await sleep(300);
  await pg.click('#resetBtn'); await sleep(300);
  await dbg('全リセットの確認', modalText);
  await shot('reset_confirm', { sel: ['#app-modal .app-modal-box'], pad: 24 });
  await modalYes();
  for (let k = 0; k < 2 && await pg.evaluate(modalShown); k++) { await dbg('全リセット 追加の確認 ' + k, modalText); await modalYes(); }
  await pg.evaluate(() => window.scrollTo(0, 0));
  await tab('tab-master');
  await shot('master_after_reset', { clip: { x: 0, y: 0, width: W, height: 860 } });

  // ---- 版の番号・更新のお知らせ ----
  await tab('tab-reg');
  await shot('footer_version', { sel: ['#app-footer'], fullWidth: true, pad: 16, tall: 1400, maxHeight: 76 });
  await pg.locator('#app-footer button').first().click(); await sleep(300);
  await mark('rnBox', () => { const m = document.getElementById('release-notes-modal'); return m.querySelector('.rnm-box') || m.firstElementChild; });
  await shot('release_notes', { sel: [M('rnBox')], pad: 14, maxHeight: 620 });
  const versionP = pg.evaluate(() => getCurrentRelease().v);
  await versionP;
  await browser.close();
  fs.writeFileSync(path.join(OUT, 'shots.json'), JSON.stringify({ version: await versionP, shots: done }, null, 1));
  console.log('撮影 ' + done.length + ' 枚・版 ' + (await versionP) + '・ページのエラー ' + errs.length + ' 件 ' + errs.join(' / '));
  if (errs.length) process.exit(1);
})().catch((e) => { console.error(String(e && e.stack || e)); process.exit(1); });
