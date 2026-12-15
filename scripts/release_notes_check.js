#!/usr/bin/env node
// RELEASE-NOTES-001: 本番に出す前の番号合わせ。
//   使い方: node scripts/release_notes_check.js <出荷物のフォルダ> <出す版の番号>
//     例:   node scripts/release_notes_check.js /tmp/rel164 164
//   確かめること（1 つでも外れたら終了コード 1）:
//     1. shogi_v4.html の RELEASE_NOTES の先頭の版 = 出す番号
//     2. その版に日付（YYYY-MM-DD）が入っている・説明が 1 行以上ある
//     3. index.html の shogi_v4.html?v= と sw.js の shogi-tour-v が、どちらも出す番号
//     4. docs/privacy.html・docs/terms.html があり、【要確認】が残っていない
//   保証しないこと: 説明の文が変更の中身と合っているか（人が読む）。日付が実際に出した日か。
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var dir = process.argv[2], want = parseInt(process.argv[3], 10);
if (!dir || !(want > 0)) { console.error('使い方: node scripts/release_notes_check.js <出荷物のフォルダ> <出す版の番号>'); process.exit(2); }
var bad = [];
function read(f) { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch (e) { bad.push(f + ' を読めない'); return ''; } }
var app = read('shogi_v4.html'), index = read('index.html'), sw = read('sw.js');
var notes = null;
var a = app.indexOf('var RELEASE_NOTES=['), b = a >= 0 ? app.indexOf('\n];', a) : -1;
if (a < 0 || b < 0) bad.push('shogi_v4.html に RELEASE_NOTES が無い');
else { try { var box = {}; vm.runInNewContext(app.slice(a, b + 3) + '\nthis.out=RELEASE_NOTES;', box); notes = box.out; } catch (e) { bad.push('RELEASE_NOTES を読めない: ' + e.message); } }
if (notes) {
  var top = notes[0];
  if (!top || top.v !== want) bad.push('RELEASE_NOTES の先頭の版が ' + (top && top.v) + '（出す番号は ' + want + '）');
  else {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(top.date || '')) bad.push('版 ' + want + ' に日付が入っていない（date: \'YYYY-MM-DD\'）');
    if (!Array.isArray(top.items) || !top.items.length) bad.push('版 ' + want + ' に説明が 1 行も無い');
  }
}
var mi = index.match(/shogi_v4\.html\?v=(\d+)/g) || [];
if (!mi.length) bad.push('index.html に shogi_v4.html?v= が無い');
mi.forEach(function (m) { if (m !== 'shogi_v4.html?v=' + want) bad.push('index.html の版が ' + m + '（出す番号は ' + want + '）'); });
var ms = sw.match(/shogi-tour-v(\d+)/);
if (!ms) bad.push('sw.js に shogi-tour-v が無い'); else if (parseInt(ms[1], 10) !== want) bad.push('sw.js の版が ' + ms[0] + '（出す番号は ' + want + '）');
['docs/privacy.html', 'docs/terms.html'].forEach(function (f) {
  var t = read(f);
  if (t && t.indexOf('【要確認') >= 0) bad.push(f + ' に【要確認】が残っている');
});
if (bad.length) { bad.forEach(function (m) { console.log('  NG: ' + m); }); console.log('release_notes_check: NG ' + bad.length + ' 件'); process.exit(1); }
console.log('release_notes_check: OK（版 ' + want + '・' + notes[0].date + '・説明 ' + notes[0].items.length + ' 行）');
