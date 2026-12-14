#!/usr/bin/env node
// EQUIV-MONKEY-001: 2 つの shogi_v4.html が「利用者から見て同じに動くか」を実ブラウザで突き合わせる道具。
//
//   なぜ要るか:
//     使われていないコードの削除（Issue #798）のような「挙動を変えないはずの大きな変更」は、
//     既存テスト（関数を切り出して単体実行する方式が多い）が緑でも、画面からの挙動が本当に同じかを
//     直接は示せない。この道具は、同じ操作列を 2 つの版に流し、1 操作ごとに
//       - 保存データ（localStorage 全キー）
//       - 画面（<script>/<style> を除く DOM と、入力欄の値）
//       - 利用者に出た通知（alert / confirm / prompt の文言）
//       - 帳票・書き出しの中身（Blob に渡された内容）
//       - 例外
//     が一致するかを比べる。1 つでも違えば、その操作と違いの場所を出して止まる。
//
//   操作列の作り方:
//     乱数（seed）から決める。前半は「参加者を登録 → クラス開始 → 勝敗入力と確定」の筋書きを進め、
//     その合間に「画面に見えていて押せるものを無作為に選んで操作する」手（モンキー操作）を挟む。
//     モンキー操作は、実際にその位置で最前面にある要素だけを対象にする（モーダルの裏は押さない）。
//
//   決定性:
//     Math.random・crypto・時刻とタイマー（Playwright の clock）を固定する。ネットワークは遮断する。
//     同じ版どうしを比べれば必ず一致する（--self で確認できる）。
//
//   使い方:
//     node test/tools/equivalence_monkey.js <基準.html> <対象.html> [--seeds 1-50] [--steps 160] [--viewport 414x896] [--out 結果.json]
//     node test/tools/equivalence_monkey.js <a.html> <a.html> --seeds 1-5          # 自己一致の確認
//   環境変数: PW_CHROME=<chrome の実行ファイル>（サンドボックス用。未指定なら Playwright 既定）
//   終了コード: 0=全 seed 一致 / 1=違いあり / 2=使い方の誤り・実行エラー
//
//   この道具が保証しないこと:
//     - 流していない操作列での一致（無作為なので、通らない道筋は残る）
//     - クラウド（Supabase）とのやり取り。ネットワークを遮断しているので、クラウド系は
//       「つながらないときの挙動」だけを比べている
//     - 見た目の座標・色。比べているのは DOM の文字列で、描画結果の画素ではない
//     - 実機固有の挙動（iOS Safari のキーボード等）。Chromium 1 種で流している
'use strict';
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

function parseArgs(argv) {
  const a = { files: [], seeds: [1, 20], steps: 160, out: null, verbose: false, stripHidden: { classes: [], ids: [], comments: false, emptyStateKeys: [] }, viewport: { width: 414, height: 896 } };
  for (let i = 2; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--seeds') { const m = /^(\d+)-(\d+)$/.exec(argv[++i] || ''); if (!m) return null; a.seeds = [Number(m[1]), Number(m[2])]; }
    else if (x === '--steps') { a.steps = Number(argv[++i]); if (!(a.steps > 0)) return null; }
    else if (x === '--out') { a.out = argv[++i]; }
    else if (x === '--viewport') { const m = /^(\d+)x(\d+)$/.exec(argv[++i] || ''); if (!m) return null; a.viewport = { width: Number(m[1]), height: Number(m[2]) }; }
    else if (x === '--verbose') { a.verbose = true; }
    else if (x === '--strip-hidden') { const c = argv[++i] || ''; if (!/^[A-Za-z0-9_-]+$/.test(c)) return null; a.stripHidden.classes.push(c); }
    else if (x === '--ignore-html-comments') { a.stripHidden.comments = true; }
    else if (x === '--strip-id') { const c = argv[++i] || ''; if (!/^[A-Za-z0-9_-]+$/.test(c)) return null; a.stripHidden.ids.push(c); }
    else if (x === '--ignore-empty-state-key') { const c = argv[++i] || ''; if (!/^[A-Za-z0-9_-]+$/.test(c)) return null; a.stripHidden.emptyStateKeys.push(c); }
    else if (x.startsWith('--')) return null;
    else a.files.push(x);
  }
  return a.files.length === 2 ? a : null;
}

// ---- seed から決まる擬似乱数（node 側。両方の版に同じ指示を出すための単一の源） ----
function prng(seed) {
  let s = (seed * 2654435761) >>> 0;
  return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

const NAMES = ['架空 一郎', '架空 二郎', '架空 三郎', '架空 四郎', '架空 五郎', '架空 六郎', '架空 七郎', '架空 八郎', '架空 九郎', '架空 十郎',
  '仮名 春', '仮名 夏', '仮名 秋', '仮名 冬', '仮名 梅', '仮名 桜', '仮名 桃', '仮名 菊', '仮名 藤', '仮名 蘭',
  '試験 東', '試験 西', '試験 南', '試験 北', '試験 天', '試験 地', '試験 山', '試験 川', '試験 海', '試験 空',
  '見本 甲', '見本 乙', '見本 丙', '見本 丁', '見本 戊', '見本 己', '見本 庚', '見本 辛', '見本 壬', '見本 癸'];
const YOMI = ['かくう', 'かめい', 'しけん', 'みほん', 'あいう', 'さしす', 'たちつ', 'なにぬ', 'はひふ', 'まみむ', 'やゆよ', 'らりる', 'わをん', ''];
const TEXTS = ['', ' ', '架空 太郎', 'かくうたろう', '<b>x</b>', '"引用"&\'記号\'', 'ａｂｃ全角', '12', '0', '1000', '沼津市', '長い'.repeat(20), '2026-12-13', '09:30'];

// ---- ページへ入れる固定化（乱数・暗号乱数・通知・Blob・印刷・別窓） ----
function initScript(opt) {
  // 名簿の事前投入（seed によって有り/無し）。再読込では入れ直さない（sessionStorage の印）。
  try {
    if (opt && opt.master && !sessionStorage.getItem('__eq_seeded')) {
      sessionStorage.setItem('__eq_seeded', '1');
      var ms = [];
      for (var mi = 0; mi < opt.master; mi++) {
        ms.push({ id: 'm_seed' + mi, name: '名簿 ' + mi + '番', yomi: (mi % 5 === 0) ? '' : ['あ', 'か', 'さ', 'た', 'な', 'は', 'ま', 'や', 'ら', 'わ'][mi % 10] + 'めいぼ' + mi,
          member: (mi % 7 === 0) ? 'other' : 'member', grade: ['ippan', 'chu', 'josei'][mi % 3], city: (mi % 4 === 0) ? '架空市' : '',
          last_class: ['A', 'B', null][mi % 3], last_attended: '2026-1' + (mi % 2) + '-08', first_attended: '2026-01-11', attendance_count: 1 + (mi % 4),
          tournament_ids: ['t_seed'], deleted: (mi % 11 === 10), deleted_at: (mi % 11 === 10) ? '2026-11-01' : null, note: '' });
      }
      localStorage.setItem('shogi_branch_master', JSON.stringify({ schema_version: 1, updated_at: '2026-12-01T00:00:00.000Z', members: ms }));
    }
  } catch (e) {}
  var s = 12345;
  Math.random = function () { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  var cs = 777;
  try {
    crypto.getRandomValues = function (arr) { for (var i = 0; i < arr.length; i++) { cs = (cs * 1103515245 + 12345) % 2147483648; arr[i] = cs % 256; } return arr; };
    // アプリの generateMemberId は UUID からハイフンを除いた「先頭 12 文字」を会員 ID に使う。
    //   固定するのは乱数の種だけで、先頭の桁も毎回変える（末尾だけ変えると全員が同じ ID になり、
    //   2 人目以降の名簿登録が衝突で失敗する＝名簿反映の流れを試せなくなる。Codex P2・2026-12-13）。
    var hx = function (n) { cs = (cs * 1103515245 + 12345) % 2147483648; return ('00000000' + cs.toString(16)).slice(-n); };
    crypto.randomUUID = function () { return hx(8) + '-' + hx(4) + '-4' + hx(3) + '-8' + hx(3) + '-' + hx(6) + hx(6); };
  } catch (e) { /* 置き換えられない環境では素のまま */ }
  window.__eq = { log: [], answers: [], ai: 0 };
  function fnv(str) { var h = 2166136261; for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = (h * 16777619) >>> 0; } return h.toString(16); }
  window.__eq.fnv = fnv;
  function nextAnswer() { var a = window.__eq.answers; var v = a.length ? a[window.__eq.ai % a.length] : 0.5; window.__eq.ai++; return v; }
  window.alert = function (m) { window.__eq.log.push('alert:' + String(m)); };
  window.confirm = function (m) { var ok = nextAnswer() < 0.8; window.__eq.log.push('confirm:' + String(m) + '=>' + ok); return ok; };
  window.prompt = function (m, d) { var r = nextAnswer(); var v = r < 0.15 ? null : (r < 0.3 ? '' : 'クラス' + Math.floor(r * 90)); window.__eq.log.push('prompt:' + String(m) + '=>' + v); return v; };
  window.print = function () { window.__eq.log.push('print'); };
  window.open = function (u) { window.__eq.log.push('open:' + String(u)); return null; };
  var eqEmptyKeys = (opt && opt.emptyStateKeys) || [];
  function eqAllEmpty(x) {
    if (x === null) return true;
    if (Array.isArray(x)) { for (var a1 = 0; a1 < x.length; a1++) if (!eqAllEmpty(x[a1])) return false; return true; }
    if (typeof x === 'object') { for (var k1 in x) if (Object.prototype.hasOwnProperty.call(x, k1) && !eqAllEmpty(x[k1])) return false; return true; }
    return false;
  }
  function eqStripEmpty(v) {
    if (!v || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(eqStripEmpty);
    var out = {};
    Object.keys(v).forEach(function (k2) {
      if (eqEmptyKeys.indexOf(k2) >= 0 && eqAllEmpty(v[k2])) return;
      var val = v[k2];
      if (typeof val === 'string' && val.length > 1 && val.charAt(0) === '{') { try { val = JSON.stringify(eqStripEmpty(JSON.parse(val))); } catch (e1) {} }
      else val = eqStripEmpty(val);
      out[k2] = val;
    });
    return out;
  }
  var RealBlob = window.Blob;
  window.Blob = function (parts, opts) {
    try {
      var txt = (parts || []).map(function (p) { return typeof p === 'string' ? p : '[bin]'; }).join('');
      // --ignore-empty-state-key: JSON の書き出し（バックアップ）も、保存データと同じ規則で「空の新しい項目」を外してから指紋を取る。
      //   復元の操作で使う lastJson は元のまま（それぞれの版が、自分の書き出した内容を読む）。
      var ftxt = txt;
      if (eqEmptyKeys.length && txt.charAt(0) === '{') { try { ftxt = JSON.stringify(eqStripEmpty(JSON.parse(txt))); } catch (eN) { ftxt = txt; } }
      window.__eq.log.push('blob:' + ((opts && opts.type) || '') + ':' + ftxt.length + ':' + fnv(ftxt));
      if (txt.charAt(0) === '{') window.__eq.lastJson = txt;   // バックアップの中身（復元の操作で使う）
    } catch (e) { window.__eq.log.push('blob:?'); }
    return new RealBlob(parts, opts);
  };
  window.Blob.prototype = RealBlob.prototype;
  try { URL.createObjectURL = function () { return 'blob:eq'; }; URL.revokeObjectURL = function () {}; } catch (e) {}
  try { navigator.share = undefined; } catch (e) {}
}

// ---- ページ内: 押せる候補の一覧（最前面にあるものだけ） ----
function listCandidates() {
  var sel = 'button, input, select, textarea, summary, a, [onclick], [role="button"], [data-mid], [data-cls], [data-row], [data-qfkey], [tabindex]';
  var all = document.querySelectorAll(sel);
  var out = [];
  for (var i = 0; i < all.length; i++) {
    var el = all[i];
    if (el.disabled) continue;
    var tag = el.tagName;
    if (tag === 'INPUT' && (el.type === 'file' || el.type === 'hidden')) continue;
    if (tag === 'A') { var hf = el.getAttribute('href') || ''; if (hf && hf.charAt(0) !== '#') continue; }
    var r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    var cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none') continue;
    var txt = (el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').slice(0, 24);
    out.push({ i: i, d: tag + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.split(/\s+/).slice(0, 2).join('.') : '') + (el.type ? ':' + el.type : '') + '|' + txt });
  }
  window.__eq.cands = out.map(function (o) { return all[o.i]; });
  return out.map(function (o) { return o.d; });
}

// ---- ページ内: 候補 k 番を操作する ----
function actOn(arg) {
  var cands = window.__eq.cands || [];
  window.__eq.answers = arg.answers; window.__eq.ai = 0;
  // k 番から順に「実際にその位置で最前面にある」要素を探す（モーダルやシートの裏にあるものは押さない）。
  var el = null, tried = 0, idx = arg.k;
  for (; tried < Math.min(cands.length, 60); tried++, idx = (idx + 1) % cands.length) {
    var c = cands[idx];
    if (!c || !c.isConnected) continue;
    try { c.scrollIntoView({ block: 'center', inline: 'center' }); } catch (e) {}
    var r = c.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    var cx = Math.min(Math.max(r.left + r.width / 2, 0), window.innerWidth - 1), cy = Math.min(Math.max(r.top + r.height / 2, 0), window.innerHeight - 1);
    var top = document.elementFromPoint(cx, cy);
    if (top && (top === c || c.contains(top) || top.contains(c))) { el = c; break; }
  }
  if (!el) return { res: 'covered', idx: -1 };
  function fire(t) { el.dispatchEvent(new Event(t, { bubbles: true })); }
  var tag = el.tagName;
  if (tag === 'SELECT') {
    if (!el.options.length) return { res: 'select-empty', idx: idx };
    el.selectedIndex = Math.floor(arg.r * el.options.length); fire('input'); fire('change'); return { res: 'select', idx: idx };
  }
  if (tag === 'TEXTAREA' || (tag === 'INPUT' && ['text', 'search', 'number', 'date', 'time', 'tel', 'email', ''].indexOf(el.type) >= 0)) {
    el.focus(); el.value = arg.text; fire('input'); fire('change');
    if (arg.r < 0.3) { el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true })); }
    if (arg.r > 0.6) el.blur();
    return { res: 'type', idx: idx };
  }
  el.click(); return { res: 'click', idx: idx };
}

// ---- ページ内: 筋書きの操作 ----
function opRegister(arg) {
  window.__eq.answers = arg.answers; window.__eq.ai = 0;
  var n = document.getElementById('inp-name'), y = document.getElementById('inp-yomi'), c = document.getElementById('inp-class'), b = document.getElementById('addBtn');
  if (!n || !c || !b) return 'no-form';
  var tab = document.getElementById('tab-reg'); if (tab) tab.click();
  n.value = arg.name; n.dispatchEvent(new Event('input', { bubbles: true }));
  if (y) { y.value = arg.yomi; y.dispatchEvent(new Event('input', { bubbles: true })); }
  if (c.options.length) { c.selectedIndex = Math.floor(arg.r * c.options.length); c.dispatchEvent(new Event('change', { bubbles: true })); }
  b.click(); return 'reg:' + c.value;
}
function opCall(arg) {
  // 両方の版に存在する「画面のボタンが呼ぶ関数」を、同じ引数で呼ぶ（深い状態へ確実に進めるため）。
  window.__eq.answers = arg.answers; window.__eq.ai = 0;
  try {
    var cls = (window.state && Array.isArray(state.classes) && state.classes.length) ? state.classes[Math.floor(arg.r * state.classes.length)].id : 'A';
    switch (arg.op) {
      case 'meibo': saveData(); return 'meibo';
      case 'start': startTournamentForClass(cls); return 'start:' + cls;
      case 'partial': if (typeof startClassPartial === 'function') startClassPartial(cls); return 'partial:' + cls;
      case 'addAll': if (typeof onClickAddAllTables === 'function') onClickAddAllTables(cls); return 'addAll:' + cls;
      case 'play': {
        var ps = (state.pairings && state.pairings[cls]) || [];
        for (var i = 0; i < ps.length; i++) {
          var m = ps[i]; if (!m || !m.p1 || !m.p2) continue;
          var w = (((i * 7 + Math.floor(arg.r * 1000)) % 3) === 0) ? m.p2 : m.p1;
          if (m.winner !== w) setWinner(cls, i, w);
        }
        return 'play:' + cls + ':' + ps.length;
      }
      case 'submit': submitRound(cls); return 'submit:' + cls;
      case 'withdraw': {
        var arr = (state.players && state.players[cls]) || []; if (!arr.length) return 'withdraw:none';
        var p = arr[Math.floor(arg.r2 * arr.length)]; toggleWithdrawn(p.id, cls); return 'withdraw:' + cls;
      }
      case 'tab': { var ids = ['tab-reg', 'tab-tournament', 'tab-result', 'tab-master', 'tab-history']; var t = document.getElementById(ids[Math.floor(arg.r * ids.length)]); if (t) t.click(); return 'tab'; }
      case 'results': renderResults(); return 'results';
      case 'print': printResults(); return 'print';
      case 'printPairings': printPairings(); return 'printPairings';
      case 'report': downloadReport(); return 'report';
      case 'backup': exportTournamentBackup(); return 'backup';
      case 'resetProgress': resetTournamentProgressOnly(); return 'resetProgress';
      case 'resetAll': resetAll(); return 'resetAll';
      case 'undo': undoLastReset(); return 'undo';
      case 'archive': saveCurrentTournamentToArchive(); return 'archive';
      case 'reload': return 'reload';
      case 'startAll': (state.classes || []).forEach(function (c) { startTournamentForClass(c.id); }); return 'startAll';
      case 'playAll': (state.classes || []).forEach(function (c) {
          var ps2 = (state.pairings && state.pairings[c.id]) || [];
          for (var i2 = 0; i2 < ps2.length; i2++) { var m2 = ps2[i2]; if (!m2 || !m2.p1 || !m2.p2) continue; var w2 = (((i2 * 5 + Math.floor(arg.r * 1000)) % 3) === 0) ? m2.p2 : m2.p1; if (m2.winner !== w2) setWinner(c.id, i2, w2); }
        }); return 'playAll';
      case 'submitAll': (state.classes || []).forEach(function (c) { if (((state.pairings && state.pairings[c.id]) || []).length) submitRound(c.id); }); return 'submitAll';
      case 'evenize': {
        // 奇数のクラスに運営者を 1 名足す（画面の手入力フォームから）
        var n = 0;
        (state.classes || []).forEach(function (c) {
          var cnt = ((state.players && state.players[c.id]) || []).length;
          if (cnt % 2 === 1 || cnt === 0) {
            var nm = document.getElementById('inp-name'), cl = document.getElementById('inp-class'), bt = document.getElementById('addBtn');
            if (!nm || !cl || !bt) return;
            for (var k2 = 0; k2 < (cnt === 0 ? 2 : 1); k2++) { nm.value = '運営 ' + c.id + (cnt + k2); nm.dispatchEvent(new Event('input', { bubbles: true })); cl.value = c.id; cl.dispatchEvent(new Event('change', { bubbles: true })); bt.click(); n++; }
          }
        });
        return 'evenize:' + n;
      }
      case 'changePairing': { var cp = (state.pairings && state.pairings[cls]) || []; if (!cp.length) return 'changePairing:none'; changePairing(cls, Math.floor(arg.r2 * cp.length)); return 'changePairing:' + cls; }
      case 'editPast': { var rs = (state.results && state.results[cls]) || []; if (!rs.length) return 'editPast:none'; var ri = Math.floor(arg.r2 * rs.length); if (!rs[ri] || !rs[ri].length) return 'editPast:none'; editPastResult(cls, ri, Math.floor(arg.r * rs[ri].length)); return 'editPast:' + cls; }
      case 'editSheet': { var ar = (state.players && state.players[cls]) || []; if (!ar.length) return 'editSheet:none'; openPlayerEditSheet(ar[Math.floor(arg.r2 * ar.length)].id, cls); return 'editSheet:' + cls; }
      case 'removePlayer': { var ar2 = (state.players && state.players[cls]) || []; if (!ar2.length) return 'removePlayer:none'; removePlayer(ar2[Math.floor(arg.r2 * ar2.length)].id, cls); return 'removePlayer:' + cls; }
      case 'ppOpen': openPpFullscreen(); return 'ppOpen';
      case 'ppTap': { var mm = []; try { mm = (JSON.parse(localStorage.getItem('shogi_branch_master') || '{}').members || []).filter(function (x) { return !x.deleted; }); } catch (e) {} if (!mm.length) return 'ppTap:none'; handlePpDenseTap(mm[Math.floor(arg.r2 * mm.length)].id); return 'ppTap'; }
      case 'backupModal': openBackupModal(); return 'backupModal';
      case 'restore': { if (!window.__eq.lastJson) return 'restore:none'; importTournamentBackupFromText(window.__eq.lastJson); return 'restore'; }
      case 'addClass': onClickAddClass(); return 'addClass';
      case 'resetClass': resetClassForClass(cls); return 'resetClass:' + cls;
      case 'appendFirst': onClickAppendFirstRound(cls); return 'appendFirst:' + cls;
      case 'bulkOpen': openBulkEntryFullscreen(); return 'bulkOpen';
      case 'help': openHelpModal(['reg', 'tournament', 'result', 'master', 'history'][Math.floor(arg.r2 * 5)]); return 'help';
      case 'closeModals': { var ks = 0; /* 確認ダイアログは先に「キャンセル」で畳む。DOM だけ消すと、アプリ側の後始末（二重実行防止フラグの解除など）が走らず、以降の操作が空振りになる（Codex P2・2026-12-13） */ try { for (var gk = 0; gk < 5 && typeof __resolveAppModal === 'function' && __resolveAppModal(false); gk++) { ks++; } } catch (eR) {} ['app-modal', 'chg-modal', 'edit-past-modal', 'backup-modal', 'help-modal', 'bulk-edit-modal'].forEach(function (id) { var e3 = document.getElementById(id); if (e3) { e3.remove(); ks++; } }); return 'closeModals:' + ks; }
    }
    return 'unknown';
  } catch (e) { return 'threw:' + String(e && e.message); }
}

// ---- ページ内: 1 操作後の指紋 ----
function digest(strip) {
  // --strip-hidden <class>: 「その class を持ち、かつ hidden の要素」を比較から外す（意図して足した、見えない空の器のため）。
  //   表示された（hidden でない）ものは外さない＝見える違いは必ず数える。
  // --strip-id <id>: その id の要素を比較から外す（意図して消した、利用者に見えない要素のため。例: display:none の隠し入力欄）。
  //   外すのは名指しした id だけ。入力値の比較（vals）からも同じ要素を外す。
  var stripSel = [];
  if (strip && strip.classes) strip.classes.forEach(function (k) { stripSel.push('.' + k + '[hidden]'); });
  if (strip && strip.ids) strip.ids.forEach(function (k) { stripSel.push('#' + k); });
  // --ignore-html-comments: HTML のコメント（<!-- … -->）を比較から外す。コメントは利用者に見えないが DOM には残るので、
  //   コメントの文面だけを直した変更でも「違い」になる。外すのは指定したときだけ。
  //   --strip-id / --ignore-html-comments を使うと、消した要素やコメントの前後の空白（改行と字下げ）だけが残って違いになる。
  //   そのため、このどちらかを指定したときに限り、タグとタグの間の空白の並びを詰めてから比べる。
  var noCmt = function (s) {
    if (strip && strip.comments) s = s.replace(/<!--[\s\S]*?-->/g, '');
    if (strip && (strip.comments || (strip.ids && strip.ids.length))) s = s.replace(/>\s+</g, '><');
    return s;
  };
  var html = function (c) {
    if (!stripSel.length) return noCmt(c.outerHTML);
    var sel = stripSel.join(',');
    if (!c.querySelector(sel)) return noCmt(c.outerHTML);
    var cl = c.cloneNode(true); var xs = cl.querySelectorAll(sel); for (var q = 0; q < xs.length; q++) xs[q].parentNode.removeChild(xs[q]);
    return noCmt(cl.outerHTML);
  };
  // --ignore-empty-state-key <key>: 保存データ（JSON）の中の <key> が「空」のとき（null・空の配列・空のオブジェクトだけで
  //   できているとき）、その項目を比較から外す（意図して足した、中身の無い新しい項目のため。例: 不戦勝が 1 つも無い byes）。
  //   中身が 1 つでも入っていれば外さない＝実際に記録された違いは必ず数える。JSON 文字列の入れ子（undo の控え）も辿る。
  var emptyKeys = (strip && strip.emptyStateKeys) || [];
  var allEmpty = function (x) {
    if (x === null) return true;
    if (Array.isArray(x)) { for (var a1 = 0; a1 < x.length; a1++) if (!allEmpty(x[a1])) return false; return true; }
    if (typeof x === 'object') { for (var k1 in x) if (Object.prototype.hasOwnProperty.call(x, k1) && !allEmpty(x[k1])) return false; return true; }
    return false;
  };
  var stripEmpty = function (v) {
    if (!v || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(stripEmpty);
    var out = {};
    Object.keys(v).forEach(function (k2) {
      if (emptyKeys.indexOf(k2) >= 0 && allEmpty(v[k2])) return;
      var val = v[k2];
      if (typeof val === 'string' && val.length > 1 && val.charAt(0) === '{') { try { val = JSON.stringify(stripEmpty(JSON.parse(val))); } catch (e1) {} }
      else val = stripEmpty(val);
      out[k2] = val;
    });
    return out;
  };
  var lsNorm = function (s) {
    if (!emptyKeys.length) return s;
    try { var pj = JSON.parse(s); if (!pj || typeof pj !== 'object') return s; return JSON.stringify(stripEmpty(pj)); } catch (e2) { return s; }
  };
  var f = window.__eq.fnv, o = { ls: {}, dom: [], vals: '', log: '', title: document.title };
  try { var keys = Object.keys(localStorage).sort(); for (var i = 0; i < keys.length; i++) o.ls[keys[i]] = f(lsNorm(String(localStorage.getItem(keys[i])))); } catch (e) { o.ls = 'err'; }
  try { var sk = Object.keys(sessionStorage).sort(); o.ss = f(sk.map(function (k) { return k + '=' + sessionStorage.getItem(k); }).join('\n')); } catch (e) {}
  var roots = [document.head, document.body];
  for (var ri = 0; ri < roots.length; ri++) {
    var ch = roots[ri].children;
    for (var j = 0; j < ch.length; j++) {
      var c = ch[j]; if (c.tagName === 'SCRIPT' || c.tagName === 'STYLE') continue;
      o.dom.push(c.tagName + '#' + (c.id || '') + ':' + f(html(c)));
    }
  }
  var v = [], fs = document.querySelectorAll('input, select, textarea, details');
  for (var k = 0; k < fs.length; k++) { var e2 = fs[k]; if (strip && strip.ids && e2.id && strip.ids.indexOf(e2.id) >= 0) continue; v.push(e2.tagName === 'DETAILS' ? (e2.open ? 'o' : 'c') : (e2.type === 'checkbox' || e2.type === 'radio' ? (e2.checked ? '1' : '0') : String(e2.value))); }
  o.vals = f(v.join('\u0001'));
  o.log = f(window.__eq.log.join('\u0001')) + ':' + window.__eq.log.length;
  o.hash = location.hash;
  return JSON.stringify(o);
}
function dumpDetail(strip) {
  // --strip-hidden <class>: 「その class を持ち、かつ hidden の要素」を比較から外す（意図して足した、見えない空の器のため）。
  //   表示された（hidden でない）ものは外さない＝見える違いは必ず数える。
  // --strip-id <id>: その id の要素を比較から外す（意図して消した、利用者に見えない要素のため。例: display:none の隠し入力欄）。
  //   外すのは名指しした id だけ。入力値の比較（vals）からも同じ要素を外す。
  var stripSel = [];
  if (strip && strip.classes) strip.classes.forEach(function (k) { stripSel.push('.' + k + '[hidden]'); });
  if (strip && strip.ids) strip.ids.forEach(function (k) { stripSel.push('#' + k); });
  // --ignore-html-comments: HTML のコメント（<!-- … -->）を比較から外す。コメントは利用者に見えないが DOM には残るので、
  //   コメントの文面だけを直した変更でも「違い」になる。外すのは指定したときだけ。
  //   --strip-id / --ignore-html-comments を使うと、消した要素やコメントの前後の空白（改行と字下げ）だけが残って違いになる。
  //   そのため、このどちらかを指定したときに限り、タグとタグの間の空白の並びを詰めてから比べる。
  var noCmt = function (s) {
    if (strip && strip.comments) s = s.replace(/<!--[\s\S]*?-->/g, '');
    if (strip && (strip.comments || (strip.ids && strip.ids.length))) s = s.replace(/>\s+</g, '><');
    return s;
  };
  var html = function (c) {
    if (!stripSel.length) return noCmt(c.outerHTML);
    var sel = stripSel.join(',');
    if (!c.querySelector(sel)) return noCmt(c.outerHTML);
    var cl = c.cloneNode(true); var xs = cl.querySelectorAll(sel); for (var q = 0; q < xs.length; q++) xs[q].parentNode.removeChild(xs[q]);
    return noCmt(cl.outerHTML);
  };
  // --ignore-empty-state-key <key>: 保存データ（JSON）の中の <key> が「空」のとき（null・空の配列・空のオブジェクトだけで
  //   できているとき）、その項目を比較から外す（意図して足した、中身の無い新しい項目のため。例: 不戦勝が 1 つも無い byes）。
  //   中身が 1 つでも入っていれば外さない＝実際に記録された違いは必ず数える。JSON 文字列の入れ子（undo の控え）も辿る。
  var emptyKeys = (strip && strip.emptyStateKeys) || [];
  var allEmpty = function (x) {
    if (x === null) return true;
    if (Array.isArray(x)) { for (var a1 = 0; a1 < x.length; a1++) if (!allEmpty(x[a1])) return false; return true; }
    if (typeof x === 'object') { for (var k1 in x) if (Object.prototype.hasOwnProperty.call(x, k1) && !allEmpty(x[k1])) return false; return true; }
    return false;
  };
  var stripEmpty = function (v) {
    if (!v || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(stripEmpty);
    var out = {};
    Object.keys(v).forEach(function (k2) {
      if (emptyKeys.indexOf(k2) >= 0 && allEmpty(v[k2])) return;
      var val = v[k2];
      if (typeof val === 'string' && val.length > 1 && val.charAt(0) === '{') { try { val = JSON.stringify(stripEmpty(JSON.parse(val))); } catch (e1) {} }
      else val = stripEmpty(val);
      out[k2] = val;
    });
    return out;
  };
  var lsNorm = function (s) {
    if (!emptyKeys.length) return s;
    try { var pj = JSON.parse(s); if (!pj || typeof pj !== 'object') return s; return JSON.stringify(stripEmpty(pj)); } catch (e2) { return s; }
  };
  var o = { ls: {}, dom: {}, log: window.__eq.log.slice(-12) };
  try { Object.keys(localStorage).forEach(function (k) { o.ls[k] = lsNorm(String(localStorage.getItem(k))); }); } catch (e) {}
  [document.head, document.body].forEach(function (root) { for (var j = 0; j < root.children.length; j++) { var c = root.children[j]; if (c.tagName === 'SCRIPT' || c.tagName === 'STYLE') continue; o.dom[c.tagName + '#' + (c.id || '') + '@' + j] = html(c); } });
  return o;
}

function firstDiff(a, b) { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return { at: i, a: a.slice(Math.max(0, i - 60), i + 100), b: b.slice(Math.max(0, i - 60), i + 100) }; }

function buildScript(seed, steps) {
  // seed から「何をどの順で行うか」の指示列を作る（ページの状態に依らない部分）。
  const R = prng(seed);
  const pick = (arr) => arr[Math.floor(R() * arr.length)];
  const answers = () => [R(), R(), R(), R()];
  const plan = [];
  const opt = { master: R() < 0.6 ? [8, 20, 45][Math.floor(R() * 3)] : 0 };
  const nPlayers = [4, 6, 7, 8, 9, 12, 13, 16, 21, 30, 44][Math.floor(R() * 11)];
  const monkey = (n) => { for (let i = 0; i < n; i++) plan.push({ t: 'monkey', r: R(), k: R(), text: pick(TEXTS), answers: answers() }); };
  const call = (op) => plan.push({ t: 'call', op, r: R(), r2: R(), answers: answers() });
  const SIDE = ['changePairing', 'editPast', 'editSheet', 'withdraw', 'ppOpen', 'ppTap', 'backupModal', 'help', 'tab', 'results', 'print', 'printPairings', 'report', 'backup', 'archive', 'bulkOpen', 'appendFirst'];
  const side = () => { call(pick(SIDE)); monkey(1 + Math.floor(R() * 4)); if (R() < 0.5) call('closeModals'); };

  monkey(Math.floor(R() * 5));
  if (R() < 0.25) { call('addClass'); monkey(2); call('closeModals'); }
  const used = {};
  for (let i = 0; i < nPlayers; i++) {
    if (opt.master && R() < 0.5) { call('ppTap'); }
    else {
      let nm = pick(NAMES); if (used[nm] && R() < 0.9) nm = nm + (i + 1); used[nm] = 1;
      plan.push({ t: 'reg', name: nm, yomi: R() < 0.2 ? '' : pick(YOMI) + i, r: R(), answers: answers() });
    }
    if (R() < 0.1) monkey(1 + Math.floor(R() * 3));
    if (R() < 0.04) call('removePlayer');
  }
  if (R() < 0.7) { call('meibo'); monkey(2); call('closeModals'); }
  monkey(2 + Math.floor(R() * 6)); call('closeModals');
  if (R() < 0.85) call('evenize');
  const style = R();
  if (style < 0.6) call('startAll');
  else if (style < 0.8) { for (let c = 0; c < 3; c++) call('start'); }
  else { call('partial'); monkey(3); if (R() < 0.7) call('addAll'); if (R() < 0.5) call('appendFirst'); monkey(2); call('closeModals'); call('startAll'); }
  const rounds = 2 + Math.floor(R() * 4);
  for (let r = 0; r < rounds; r++) {
    if (R() < 0.8) { call('playAll'); } else { for (let c = 0; c < 3; c++) call('play'); }
    if (R() < 0.45) side();
    if (R() < 0.9) call('submitAll'); else { for (let c = 0; c < 3; c++) call('submit'); }
    if (R() < 0.5) side();
    if (R() < 0.3) monkey(2 + Math.floor(R() * 5));
    if (R() < 0.1) call('closeModals');
    if (R() < 0.06) call('reload');
  }
  ['results', 'print', 'report', 'backup', 'archive'].forEach((op) => { if (R() < 0.7) call(op); });
  monkey(4 + Math.floor(R() * 8)); call('closeModals');
  const end = R();
  if (end < 0.3) { call(pick(['resetProgress', 'resetAll', 'resetClass'])); monkey(1); if (R() < 0.7) call('undo'); monkey(3); }
  else if (end < 0.5) { call('backup'); call(pick(['resetAll', 'resetProgress'])); call('restore'); monkey(3); call('results'); }
  while (plan.length < steps) { if (R() < 0.15) side(); else monkey(1); }
  return { plan, opt };
}

async function openPage(browser, file, opt) {
  const ctx = await browser.newContext({ viewport: (opt && opt.viewport) || { width: 414, height: 896 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errs = [];
  const stacks = [];
  page.on('pageerror', (e) => { errs.push(String(e && e.message)); stacks.push(String(e && e.stack || '').split('\n').slice(0, 4).join(' | ')); });
  // 2 つの版を「同じ URL」で開く（ファイルの置き場所の違いが画面や保存データに混ざらないように）。
  //   中身はそれぞれのファイルから差し込み、それ以外の通信はすべて遮断する。
  const url = 'https://eq-shogi.test/shogi/shogi_v4.html';
  const body = fs.readFileSync(path.resolve(file));
  await page.route('**/*', (route) => {
    const u = route.request().url().split('#')[0].split('?')[0];
    if (u === url) route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
    else route.abort();
  });
  await page.clock.install({ time: new Date('2026-12-13T01:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-13T01:00:10Z'));   // 以後、時刻は runFor でしか進まない（実時間に依らない）
  await page.addInitScript(initScript, opt || {});
  await page.goto(url);
  await page.clock.runFor(1500);
  return { ctx, page, errs, stacks, url };
}

async function runSeed(browser, files, seed, steps, verbose, viewport, stripHidden) {
  const { plan, opt } = buildScript(seed, steps);
  opt.viewport = viewport;
  opt.emptyStateKeys = (stripHidden && stripHidden.emptyStateKeys) || [];
  const P = await Promise.all(files.map((f) => openPage(browser, f, opt)));
  const trace = []; const errAt = []; let errSeen = 0;
  let result = { seed, steps: 0, ok: true };
  try {
    for (let si = 0; si < plan.length; si++) {
      const st = plan[si];
      let desc;
      if (st.t === 'monkey') {
        const cands = await Promise.all(P.map((p) => p.page.evaluate(listCandidates)));
        if (JSON.stringify(cands[0]) !== JSON.stringify(cands[1])) {
          let j = 0; while (j < cands[0].length && cands[0][j] === cands[1][j]) j++;
          result = { seed, steps: si, ok: false, kind: 'candidates', detail: { index: j, a: cands[0][j], b: cands[1][j], lenA: cands[0].length, lenB: cands[1].length }, trace: trace.slice(-8) };
          break;
        }
        if (!cands[0].length) { desc = 'monkey:none'; }
        else {
          const k = Math.floor(st.k * cands[0].length);
          const res = await Promise.all(P.map((p) => p.page.evaluate(actOn, { k, r: st.r, text: st.text, answers: st.answers })));
          desc = 'monkey:' + (res[0].idx >= 0 ? cands[0][res[0].idx] : '(押せるものなし)') + ' -> ' + res[0].res;
          if (JSON.stringify(res[0]) !== JSON.stringify(res[1])) { result = { seed, steps: si, ok: false, kind: 'action-result', detail: { a: res[0], b: res[1], on: cands[0][k] }, trace: trace.slice(-8) }; break; }
        }
      } else if (st.t === 'reg') {
        const res = await Promise.all(P.map((p) => p.page.evaluate(opRegister, st)));
        desc = 'reg:' + st.name + ' -> ' + res[0];
        if (res[0] !== res[1]) { result = { seed, steps: si, ok: false, kind: 'action-result', detail: { a: res[0], b: res[1] }, trace: trace.slice(-8) }; break; }
      } else {
        const res = await Promise.all(P.map((p) => p.page.evaluate(opCall, st)));
        desc = 'call:' + res[0];
        if (res[0] !== res[1]) { result = { seed, steps: si, ok: false, kind: 'action-result', detail: { a: res[0], b: res[1] }, trace: trace.slice(-8) }; break; }
        if (st.op === 'reload') { await Promise.all(P.map((p) => p.page.reload())); await Promise.all(P.map((p) => p.page.clock.runFor(1500))); }
      }
      // 時刻とタイマーは固定だが、遮断したネットワーク要求の失敗通知だけは実時間で届く。
      //   2 つの版で届く順が前後しうるので、少し待ってから比べ、違っていたら落ち着くまで数回待ち直す
      //   （本当の違いは待っても消えない）。
      //   待ち直しでは **アプリ内の時計を進めない**。進めると、表示時間の長さのような「時間に関わる違い」が
      //   待っているうちに消えて一致に見えてしまう（Codex P2・2026-12-13）。時計を進めるのは 1 操作につき 1 回・同じ量だけ。
      const realWait = (ms) => new Promise((r) => setTimeout(r, ms));
      await realWait(40);
      await Promise.all(P.map((p) => p.page.clock.runFor(400)));
      await realWait(15);
      let dg = await Promise.all(P.map((p) => p.page.evaluate(digest, stripHidden)));
      for (let retry = 0; retry < 8 && dg[0] !== dg[1]; retry++) { await realWait(250); dg = await Promise.all(P.map((p) => p.page.evaluate(digest, stripHidden))); }
      trace.push(desc);
      if (P[0].errs.length > errSeen) { for (let ei = errSeen; ei < P[0].errs.length; ei++) errAt.push({ step: si, after: desc, message: P[0].errs[ei], stack: P[0].stacks[ei] }); errSeen = P[0].errs.length; }
      if (verbose) console.log('  [' + seed + ':' + si + '] ' + desc);
      result.steps = si + 1;
      const errEq = JSON.stringify(P[0].errs) === JSON.stringify(P[1].errs);
      if (dg[0] !== dg[1] || !errEq) {
        const det = await Promise.all(P.map((p) => p.page.evaluate(dumpDetail, stripHidden)));
        const where = [];
        const allLs = new Set([...Object.keys(det[0].ls), ...Object.keys(det[1].ls)]);
        allLs.forEach((k) => { if (det[0].ls[k] !== det[1].ls[k]) where.push({ where: 'localStorage:' + k, diff: firstDiff(String(det[0].ls[k]), String(det[1].ls[k])) }); });
        const allDom = new Set([...Object.keys(det[0].dom), ...Object.keys(det[1].dom)]);
        allDom.forEach((k) => { if (det[0].dom[k] !== det[1].dom[k]) where.push({ where: 'dom:' + k, diff: firstDiff(String(det[0].dom[k]), String(det[1].dom[k])) }); });
        if (JSON.stringify(det[0].log) !== JSON.stringify(det[1].log)) where.push({ where: 'log', a: det[0].log, b: det[1].log });
        if (!errEq) where.push({ where: 'pageerror', a: P[0].errs.slice(-3), b: P[1].errs.slice(-3) });
        if (!where.length) { const A = JSON.parse(dg[0]), B = JSON.parse(dg[1]); Object.keys(A).forEach((k) => { if (JSON.stringify(A[k]) !== JSON.stringify(B[k])) where.push({ where: 'digest:' + k, a: JSON.stringify(A[k]).slice(0, 300), b: JSON.stringify(B[k]).slice(0, 300) }); }); }
        result = { seed, steps: si, ok: false, kind: 'state', detail: where.slice(0, 6), trace: trace.slice(-8) };
        break;
      }
    }
    result.errors = P[0].errs.length;
    if (errAt.length) result.errorAt = errAt.slice(0, 5);   // 両版で同じ例外が出た場合の中身（違いではないが、調べる価値がある）
    result.kinds = trace.reduce((m, d) => {
      let k;
      if (d.startsWith('monkey:')) k = 'monkey:' + d.split(' -> ').pop();
      else if (d.startsWith('reg:')) k = 'reg';
      else { const body = d.slice(5); k = 'call:' + (body.startsWith('threw') ? 'threw' : body.split(':')[0]); }
      m[k] = (m[k] || 0) + 1; return m;
    }, {});
    // どこまで進んだかの記録（基準側の最終状態から）。比較には使わない。
    result.final = await P[0].page.evaluate(() => {
      try {
        const o = { players: 0, classes: 0, started: 0, rounds: 0, withdrawn: 0, logN: window.__eq.log.length, blobs: window.__eq.log.filter((x) => x.startsWith('blob:')).length, alerts: window.__eq.log.filter((x) => x.startsWith('alert:')).length, archive: 0, master: 0, masterIds: 0, flagStuck: false };
        (state.classes || []).forEach((c) => { o.classes++; if (c.started) o.started++; const ps = (state.players && state.players[c.id]) || []; o.players += ps.length; ps.forEach((p) => { if (p.withdrawn) o.withdrawn++; }); o.rounds = Math.max(o.rounds, ((state.results && state.results[c.id]) || []).length); });
        try { var mm = (JSON.parse(localStorage.getItem('shogi_branch_master') || '{}').members || []); o.master = mm.length; var seen = {}; mm.forEach(function (x) { seen[x.id] = 1; }); o.masterIds = Object.keys(seen).length; } catch (e) {}
        // 道具の自己点検: 確認ダイアログが出ていないのに 1 局目追加の二重実行防止フラグが立ったまま＝道具が後始末を飛ばした印
        try { o.flagStuck = (typeof firstRoundAppendInFlight !== 'undefined' && firstRoundAppendInFlight === true && !document.getElementById('app-modal')); } catch (e) {}
        return o;
      } catch (e) { return { err: String(e && e.message) }; }
    });
  } finally { await Promise.all(P.map((p) => p.ctx.close())); }
  return result;
}

(async () => {
  const a = parseArgs(process.argv);
  if (!a) { console.error('使い方: node test/tools/equivalence_monkey.js <基準.html> <対象.html> [--seeds 1-50] [--steps 160] [--viewport 414x896] [--out 結果.json] [--strip-hidden <class>] [--strip-id <id>] [--ignore-html-comments] [--ignore-empty-state-key <key>] [--verbose]'); process.exit(2); }
  for (const f of a.files) if (!fs.existsSync(f)) { console.error('ファイルが無い: ' + f); process.exit(2); }
  const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
  const results = []; let bad = 0, flaky = 0, totalSteps = 0; const kinds = {};
  const t0 = Date.now();
  for (let seed = a.seeds[0]; seed <= a.seeds[1]; seed++) {
    let r;
    try { r = await runSeed(browser, a.files, seed, a.steps, a.verbose, a.viewport, a.stripHidden); }
    catch (e) { r = { seed, ok: false, kind: 'harness-error', detail: String(e && e.message), steps: 0 }; }
    if (!r.ok) {
      // 違いが出た seed は 2 回流し直す。本当の違いは操作列が同じなら必ず再現する。
      //   流し直して一致するなら、実時間で届く通知（遮断した通信の失敗など）の前後による揺れと判断し、
      //   「不安定」として別に数える（黙って一致に含めない）。
      const first = r; let reproduced = 0;
      for (let k = 0; k < 2; k++) {
        let r2;
        try { r2 = await runSeed(browser, a.files, seed, a.steps, false, a.viewport, a.stripHidden); }
        catch (e) { r2 = { ok: false, kind: 'harness-error', detail: String(e && e.message) }; }
        if (!r2.ok) reproduced++; else r = r2;
      }
      if (reproduced === 2) { r = first; r.reproduced = true; }
      else { r.flaky = { firstKind: first.kind, firstStep: first.steps, firstDetail: first.detail, firstTrace: first.trace, reproduced: reproduced + '/2' }; r.ok = (reproduced === 0); if (!r.ok) { r.kind = 'unstable'; r.detail = first.detail; r.trace = first.trace; } }
    }
    results.push(r); totalSteps += r.steps || 0; if (!r.ok) bad++; if (r.flaky) flaky++;
    Object.keys(r.kinds || {}).forEach((k) => { kinds[k] = (kinds[k] || 0) + r.kinds[k]; });
    console.log((r.ok ? '  ✓' : '  ✗') + ' seed ' + seed + ' : ' + (r.steps || 0) + ' 操作' + (r.ok ? (r.flaky ? ' … 1 回目は不一致・流し直し 2 回は一致（不安定として記録）' : '') : ' … 違い（' + r.kind + '）'));
    if (!r.ok) console.log(JSON.stringify({ detail: r.detail, trace: r.trace }, null, 1).slice(0, 3000));
  }
  await browser.close();
  const summary = { base: a.files[0], target: a.files[1], viewport: a.viewport, seeds: a.seeds, seedsRun: results.length, mismatchSeeds: bad, flakySeeds: flaky, totalSteps, kinds, seconds: Math.round((Date.now() - t0) / 1000) };
  console.log('EQUIV-MONKEY-001: seeds=' + results.length + ' 一致=' + (results.length - bad) + ' 違い=' + bad + ' 不安定=' + flaky + ' 操作数=' + totalSteps + ' (' + summary.seconds + '秒)');
  if (a.out) fs.writeFileSync(a.out, JSON.stringify({ summary, results }, null, 1));
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('実行エラー: ' + (e && e.stack || e)); process.exit(2); });
