#!/usr/bin/env node
// CLOUD-EXPORT-001: クラウドの控え（アプリの「クラウドのデータを書き出す」で保存した JSON）を、
//   データベースへ戻すための SQL に直す。
//
//   使い方: node scripts/cloud_export_to_sql.js <控えの.json> > restore.sql
//           出てきた restore.sql を、戻したい Supabase プロジェクトの SQL Editor に貼って実行する。
//           （先に supabase/migrations を適用して、表ができている状態にしておく）
//
//   どう戻るか:
//     - 表の順（clubs → organizers → members → players → tournaments → entries → tournament_snapshots）で
//       insert する。全体を 1 つのトランザクションにするので、途中で失敗したら何も入らない。
//     - すでに同じ行（同じ主キー）があるときは、その行には触らない（on conflict do nothing）。
//       ＝空のデータベースへ戻す用途。新しいデータを古い控えで上書きすることはない。
//     - 幹事の user_id は、ログイン情報（auth.users）にその人が残っていれば元の値、無ければ null で入れる。
//       null で入った幹事は、同じメールアドレスでログインし直したときに結び直される（招待と同じ仕組み）。
//   保証しないこと:
//     - ログイン情報（auth.users）そのもの・ライブ配信の一時データは控えに無いので戻らない。
//     - すでにある行を控えの内容に置き換えることはしない。
//   このスクリプトは控えの中身（名簿を含む）を SQL として出力する。出力したファイルも控えと同じように扱うこと。
'use strict';
var fs = require('fs'), path = require('path');
global.window = global;
require(path.join(__dirname, '..', 'app', 'auth.js'));
var A = global.ShogiAuth;

var ORDER = ['clubs'].concat(A.CLOUD_EXPORT_TABLES.map(function (t) { return t.name; }));
var CONFLICT = { clubs: '(id)', organizers: '(id)', members: '(club_id, member_id)', players: '(id)', tournaments: '(id)', entries: '(id)', tournament_snapshots: '(tournament_id)' };
var IDENT = /^[a-z_][a-z0-9_]*$/;
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// 1 行に収める: 制御文字と、行の区切りとして扱われうる文字（U+0085・U+2028・U+2029）を空白にする。
function oneLine(v) { return String(v === null || v === undefined ? '' : v).replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]/g, ' '); }

function lit(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') { if (!isFinite(v)) throw new Error('数値として扱えない値があります'); return String(v); }
  if (typeof v === 'object') return "'" + JSON.stringify(v).replace(/'/g, "''") + "'::jsonb";
  var s = String(v);
  if (s.indexOf('\u0000') >= 0) throw new Error('文字列に NUL が含まれています');
  // standard_conforming_strings=on（PostgreSQL の既定）を前提に、' だけを二重にする。\ はそのまま通る。
  return "'" + s.replace(/'/g, "''") + "'";
}
function toSql(obj) {
  var bad = A.verifyCloudExportObject(obj);
  if (bad.length) throw new Error('控えの中身に問題があります: ' + bad.join(' / '));
  // SQL のコメントに出す値は、控えの中身（＝外から来た文字列）なので、行を分けられる文字をすべて落とす。
  //   コメントは begin; より前にあるので、ここで改行が通ると、別の SQL 文として実行されてしまう。
  if (!UUID.test(String(obj.club_id))) throw new Error('控えのクラブ ID の形が正しくありません');
  var out = [];
  out.push('-- SHOGI-TOUR クラウドの控えから戻す SQL');
  out.push('--   クラブ: ' + oneLine(obj.club_name) + '（' + oneLine(obj.club_id) + '）');
  out.push('--   書き出した日時: ' + oneLine(obj.exported_at));
  out.push('--   件数: ' + ORDER.map(function (n) { return n + '=' + Number(obj.counts[n]); }).join(' '));
  out.push('set standard_conforming_strings = on;');
  out.push('begin;');
  ORDER.forEach(function (name) {
    var rows = obj.tables[name];
    out.push('-- ' + name + '（' + rows.length + ' 行）');
    rows.forEach(function (row) {
      var cols = Object.keys(row);
      cols.forEach(function (c) { if (!IDENT.test(c)) throw new Error(name + ' に使えない列名があります: ' + c); });
      var vals = cols.map(function (c) {
        if (name === 'organizers' && c === 'user_id' && row[c] != null) return '(select id from auth.users where id = ' + lit(row[c]) + ')';
        return lit(row[c]);
      });
      out.push('insert into public.' + name + ' (' + cols.map(function (c) { return '"' + c + '"'; }).join(', ') + ') values (' + vals.join(', ') + ') on conflict ' + CONFLICT[name] + ' do nothing;');
    });
  });
  out.push('commit;');
  return out.join('\n') + '\n';
}

if (require.main === module) {
  var file = process.argv[2];
  if (!file) { console.error('使い方: node scripts/cloud_export_to_sql.js <控えの.json> > restore.sql'); process.exit(2); }
  var obj;
  try { obj = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error('控えを読めません: ' + e.message); process.exit(1); }
  try { process.stdout.write(toSql(obj)); } catch (e2) { console.error(e2.message); process.exit(1); }
}
module.exports = { toSql: toSql, lit: lit, oneLine: oneLine };
