#!/usr/bin/env bash
# =============================================================================
# CLOUD-EXPORT-001 — クラウドの控えから、実 PostgreSQL へ戻せることの検証（往復）
#   1. 使い捨て DB（元）に migrations を適用し、架空のクラブ 2 つぶんのデータを入れる
#   2. アプリの書き出しと同じ形（表ごとの行の配列）で、クラブ A の控え JSON を作る
#   3. scripts/cloud_export_to_sql.js で SQL に直し、別の使い捨て DB（先）に流す
#   4. 元と先で、クラブ A の全部の表が 1 行も違わないことを確かめる
#   確かめること: 引用符・改行・バックスラッシュ・絵文字を含む名前／null／小数／日付／jsonb／論理値、
#     他クラブの行が入らない、2 回流しても増えない、既にある行を上書きしない、
#     ログイン情報が無い幹事は user_id=null で入る、途中で失敗したら何も入らない。
#   前提: ローカル PostgreSQL（psql）と node。無ければ exit 0 で SKIP。実データ不使用（架空のみ）。
# =============================================================================
set -u
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$SCRIPT_DIR/.."
MIG_DIR="$ROOT/supabase/migrations"
SRC="shogi_cloud_export_src_test"; DST="shogi_cloud_export_dst_test"
PSQL_BASE=(psql -X -v ON_ERROR_STOP=1 -q)
TMPD="$(mktemp -d)"
pass=0; fail=0
ok(){ pass=$((pass+1)); [ -n "${VERBOSE:-}" ] && echo "  ✓ $1"; return 0; }
ng(){ fail=$((fail+1)); echo "  ✗ $1"; return 0; }
assert_eq(){ [ "$1" = "$2" ] && ok "$3 (=$1)" || ng "$3 (expected '$2' got '$1')"; }
q(){ psql -X -A -t -d "$1" -c "$2" 2>/dev/null | tail -n1; }

if ! command -v psql >/dev/null 2>&1; then echo "  ⚠ psql 不在のため CLOUD-EXPORT restore pgtest を SKIP"; exit 0; fi
if ! command -v node >/dev/null 2>&1; then echo "  ⚠ node 不在のため CLOUD-EXPORT restore pgtest を SKIP"; exit 0; fi
if ! psql -X -d postgres -c 'select 1' >/dev/null 2>&1; then
  echo "  ⚠ PostgreSQL サーバへ接続できないため CLOUD-EXPORT restore pgtest を SKIP"; exit 0; fi
cleanup(){ psql -X -d postgres -c "drop database if exists $SRC" >/dev/null 2>&1; psql -X -d postgres -c "drop database if exists $DST" >/dev/null 2>&1; rm -rf "$TMPD"; }
trap cleanup EXIT

# 表を作るのに要る migration（realtime・ライブ配信は控えの対象外なので適用しない）
MIGS=(20260620130000_stagea_schema.sql 20260620130100_stagea_rls.sql 20260620130200_stagea_auth_claim.sql
      20260623120000_stageb_entries_tiebreak.sql 20260623150000_stageb_tournaments_app_id.sql 20260623160000_stageb_tournaments_app_id_fix.sql
      20260624120000_stageb_members_deleted_at.sql 20260702150000_stagec_members_master_fields.sql 20260703100000_stagec_members_city_unify.sql
      20260707120000_member_attr_snapshot_entries.sql 20260729120000_cloud_history_scoreboard_snapshot.sql)
mkdb(){
  local db="$1"
  psql -X -d postgres -c "drop database if exists $db" >/dev/null 2>&1
  psql -X -d postgres -c "create database $db" >/dev/null 2>&1 || return 1
  "${PSQL_BASE[@]}" -d "$db" >/dev/null 2>&1 <<'SQL' || return 1
create schema if not exists auth;
create table if not exists auth.users(id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid; $$;
create or replace function auth.email() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.email', true), ''); $$;
do $$ begin if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if; end $$;
do $$ begin if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if; end $$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
SQL
  local m
  for m in "${MIGS[@]}"; do "${PSQL_BASE[@]}" -d "$db" -f "$MIG_DIR/$m" >/dev/null 2>&1 || { echo "  ✗ migration 適用に失敗: $m ($db)"; return 1; }; done
  return 0
}
mkdb "$SRC" && ok "元の DB を用意（migrations 適用）" || { ng "元の DB を用意できない"; echo "  CLOUD-EXPORT restore pgtest: PASS=$pass FAIL=$fail"; exit 1; }
mkdb "$DST" && ok "先の DB を用意（migrations 適用）" || { ng "先の DB を用意できない"; echo "  CLOUD-EXPORT restore pgtest: PASS=$pass FAIL=$fail"; exit 1; }

CA='aaaaaaaa-0000-0000-0000-000000000001'; CB='bbbbbbbb-0000-0000-0000-000000000002'
U1='11111111-0000-0000-0000-000000000001'; U2='11111111-0000-0000-0000-000000000002'; U3='22222222-0000-0000-0000-000000000001'
T1='cccccccc-0000-0000-0000-000000000001'; T2='cccccccc-0000-0000-0000-000000000002'; TB='dddddddd-0000-0000-0000-000000000002'
"${PSQL_BASE[@]}" -d "$SRC" >/dev/null 2>&1 <<SQL
insert into auth.users(id,email) values ('$U1','owner@example.test'),('$U2','kanji@example.test'),('$U3','other@example.test');
insert into public.clubs(id,name) values ('$CA','架空将棋クラブA'),('$CB','架空将棋クラブB');
insert into public.organizers(club_id,user_id,email,role,status,display_name) values
 ('$CA','$U1','owner@example.test','owner','active','架空 代表'),
 ('$CA','$U2','kanji@example.test','organizer','active','架空 O''Brien'),
 ('$CA',null,'invited@example.test','viewer','active',null),
 ('$CB','$U3','other@example.test','owner','active','他クラブ 代表');
insert into public.members(club_id,member_id,name,yomi,branch,member_kind,grade,city) values
 ('$CA','m_a1','架空 太郎','かくう たろう','沼津','member','ippan','沼津市'),
 ('$CA','m_a2','引用符''と"と\\バックスラッシュ','いんようふ',null,'other','chu','三島市'),
 ('$CA','m_a3',E'改行\\nを含む名前 🀄','かいぎょう','沼津','member','josei',null),
 ('$CB','m_b1','他クラブ 花子','たくらぶ はなこ','他','member','ippan','富士市');
update public.members set deleted_at='2026-11-01T03:04:05Z' where club_id='$CA' and member_id='m_a3';
insert into public.players(id,club_id,member_id) values
 ('eeeeeeee-0000-0000-0000-000000000001','$CA','m_a1'),('eeeeeeee-0000-0000-0000-000000000002','$CA','m_a2'),
 ('eeeeeeee-0000-0000-0000-000000000003','$CA','m_a3'),('ffffffff-0000-0000-0000-000000000001','$CB','m_b1');
insert into public.tournaments(id,club_id,name,date,season,status,source,app_tournament_id,confirmed_at) values
 ('$T1','$CA','十一月例会（架空）','2026-11-14','2026','confirmed','app_sync','t_2026_11_14_1234','2026-11-14T08:00:00Z'),
 ('$T2','$CA','十二月例会（架空）','2026-12-12','2026','confirmed','app_sync',null,null),
 ('$TB','$CB','他クラブ例会（架空）','2026-12-13','2026','confirmed','app_sync',null,null);
insert into public.entries(club_id,tournament_id,player_id,class,final_rank,wins,losses,draws,bye_count,tiebreak,sos,sodos,rank_points,participated,member_kind,grade,city) values
 ('$CA','$T1','eeeeeeee-0000-0000-0000-000000000001','A',1,3,0,0,1,12.5,7,6.5,10,true,'member','ippan','沼津市'),
 ('$CA','$T1','eeeeeeee-0000-0000-0000-000000000002','A',2,2,1,0,0,9,5,3,7.25,true,'other','chu','三島市'),
 ('$CA','$T2','eeeeeeee-0000-0000-0000-000000000001','B',null,0,0,0,0,null,null,null,null,false,null,null,null),
 ('$CB','$TB','ffffffff-0000-0000-0000-000000000001','A',1,2,0,0,0,4,2,2,5,true,'member','ippan','富士市');
insert into public.tournament_snapshots(tournament_id,club_id,snapshot) values
 ('$T1','$CA','{"schema_version":1,"meta":{"title":"十一月例会（架空）","note":"it''s \\"quoted\\" \\\\ back"},"state":{"rounds":3,"classes":[{"id":"A"}],"players":{"A":[{"id":"p1","name":"架空 太郎"}]},"results":{"A":[]},"pairings":{}}}'::jsonb),
 ('$TB','$CB','{"schema_version":1,"meta":{"title":"他クラブ"},"state":{}}'::jsonb);
SQL
[ $? -eq 0 ] && ok "架空のデータを投入（クラブ A・クラブ B）" || ng "架空のデータの投入に失敗"

# --- アプリの書き出しと同じ形の控えを作る（クラブ A だけ・表ごとの行の配列）---
dump_tables(){ # DB CLUB → {"clubs":[...],...}
  psql -X -A -t -d "$1" -c "select json_build_object(
   'clubs',(select coalesce(json_agg(t order by t.id),'[]'::json) from public.clubs t where t.id='$2'),
   'organizers',(select coalesce(json_agg(t order by t.email),'[]'::json) from public.organizers t where t.club_id='$2'),
   'members',(select coalesce(json_agg(t order by t.member_id),'[]'::json) from public.members t where t.club_id='$2'),
   'players',(select coalesce(json_agg(t order by t.id),'[]'::json) from public.players t where t.club_id='$2'),
   'tournaments',(select coalesce(json_agg(t order by t.id),'[]'::json) from public.tournaments t where t.club_id='$2'),
   'entries',(select coalesce(json_agg(t order by t.id),'[]'::json) from public.entries t where t.club_id='$2'),
   'tournament_snapshots',(select coalesce(json_agg(t order by t.tournament_id),'[]'::json) from public.tournament_snapshots t where t.club_id='$2'))" 2>/dev/null
}
dump_tables "$SRC" "$CA" > "$TMPD/src_tables.json"
node -e "
global.window=global; require('$ROOT/app/auth.js'); var A=global.ShogiAuth, fs=require('fs');
var t=JSON.parse(fs.readFileSync('$TMPD/src_tables.json','utf8'));
var o=A.buildCloudExportObject(t,{exportedAt:'2026-12-16T00:00:00.000Z',clubId:'$CA',clubName:'架空将棋クラブA'});
var bad=A.verifyCloudExportObject(o); if(bad.length){console.error(bad.join('/'));process.exit(1);}
fs.writeFileSync('$TMPD/backup.json',JSON.stringify(o));
" && ok "控えの JSON を作成（つながりの確認も通る）" || ng "控えの JSON を作れない"
node "$ROOT/scripts/cloud_export_to_sql.js" "$TMPD/backup.json" > "$TMPD/restore.sql" 2>"$TMPD/conv.err" && ok "SQL に変換" || ng "SQL に変換できない: $(head -c 200 "$TMPD/conv.err")"

# --- 先の DB: ログイン情報は U1 だけ残っている想定（U2 は消えている）---
"${PSQL_BASE[@]}" -d "$DST" -c "insert into auth.users(id,email) values ('$U1','owner@example.test')" >/dev/null 2>&1
"${PSQL_BASE[@]}" -d "$DST" -f "$TMPD/restore.sql" >/dev/null 2>"$TMPD/apply.err" && ok "先の DB に流せる" || ng "先の DB に流せない: $(head -c 300 "$TMPD/apply.err")"

# --- 照合: 幹事の user_id 以外は 1 文字も違わない ---
strip_uid='import json,sys; d=json.load(sys.stdin); [o.__setitem__("user_id",None) for o in d["organizers"]]; print(json.dumps(d,sort_keys=True,ensure_ascii=False))'
dump_tables "$SRC" "$CA" | python3 -c "$strip_uid" > "$TMPD/a.json"
dump_tables "$DST" "$CA" | python3 -c "$strip_uid" > "$TMPD/b.json"
if [ -s "$TMPD/a.json" ] && cmp -s "$TMPD/a.json" "$TMPD/b.json"; then ok "R1 クラブ A の全部の表が、元と先で 1 文字も違わない（幹事の user_id を除く）"; else ng "R1 元と先で中身が違う"; diff <(python3 -m json.tool "$TMPD/a.json") <(python3 -m json.tool "$TMPD/b.json") | head -12; fi
assert_eq "$(q "$DST" "select count(*) from public.members where club_id='$CA'")" "3" "R2 会員 3 名"
assert_eq "$(q "$DST" "select name from public.members where member_id='m_a2'")" "$(q "$SRC" "select name from public.members where member_id='m_a2'")" "R3 引用符・バックスラッシュを含む名前がそのまま"
assert_eq "$(q "$DST" "select count(*) from public.members where name like E'%\\n%'")" "1" "R4 改行を含む名前がそのまま"
assert_eq "$(q "$DST" "select tiebreak::text||'/'||rank_points::text from public.entries where final_rank=2")" "9/7.25" "R5 小数がそのまま"
assert_eq "$(q "$DST" "select snapshot->'meta'->>'note' from public.tournament_snapshots where tournament_id='$T1'")" "$(q "$SRC" "select snapshot->'meta'->>'note' from public.tournament_snapshots where tournament_id='$T1'")" "R6 jsonb の中の引用符・バックスラッシュがそのまま"
assert_eq "$(q "$DST" "select count(*) from public.clubs")/$(q "$DST" "select count(*) from public.members where club_id='$CB'")/$(q "$DST" "select count(*) from public.tournaments where club_id='$CB'")" "1/0/0" "R7 他クラブの行は 1 行も入らない"
assert_eq "$(q "$DST" "select coalesce(user_id::text,'null') from public.organizers where email='owner@example.test'")" "$U1" "R8 ログイン情報が残っている幹事は user_id が元のまま"
assert_eq "$(q "$DST" "select coalesce(user_id::text,'null') from public.organizers where email='kanji@example.test'")" "null" "R9 ログイン情報が無い幹事は user_id=null で入る（エラーにならない）"

# --- 2 回流しても増えない・既にある行は上書きしない ---
"${PSQL_BASE[@]}" -d "$DST" -c "update public.members set name='あとから直した名前' where club_id='$CA' and member_id='m_a1'" >/dev/null 2>&1
before="$(q "$DST" "select (select count(*) from public.members)||'/'||(select count(*) from public.entries)||'/'||(select count(*) from public.tournament_snapshots)||'/'||(select count(*) from public.organizers)")"
"${PSQL_BASE[@]}" -d "$DST" -f "$TMPD/restore.sql" >/dev/null 2>&1 && ok "R10 2 回目も流せる" || ng "R10 2 回目が失敗する"
assert_eq "$(q "$DST" "select (select count(*) from public.members)||'/'||(select count(*) from public.entries)||'/'||(select count(*) from public.tournament_snapshots)||'/'||(select count(*) from public.organizers)")" "$before" "R11 2 回流しても行が増えない"
assert_eq "$(q "$DST" "select name from public.members where club_id='$CA' and member_id='m_a1'")" "あとから直した名前" "R12 既にある行は、古い控えで上書きしない"

# --- 途中で失敗したら何も入らない（1 つのトランザクション）---
psql -X -d postgres -c "drop database if exists $DST" >/dev/null 2>&1; mkdb "$DST" >/dev/null 2>&1
python3 - "$TMPD/restore.sql" "$TMPD/broken.sql" <<'PY'
import sys
s=open(sys.argv[1],encoding='utf-8').read().split('\n')
i=max(k for k,l in enumerate(s) if l.startswith('insert into public.entries'))
s[i]=s[i].replace('insert into public.entries','insert into public.no_such_table')
open(sys.argv[2],'w',encoding='utf-8').write('\n'.join(s))
PY
"${PSQL_BASE[@]}" -d "$DST" -f "$TMPD/broken.sql" >/dev/null 2>&1 && ng "R13 壊した SQL が通ってしまう" || ok "R13 壊した SQL は失敗する"
assert_eq "$(q "$DST" "select (select count(*) from public.clubs)+(select count(*) from public.members)+(select count(*) from public.entries)")" "0" "R14 途中で失敗したら 1 行も入らない"

echo "  CLOUD-EXPORT restore pgtest: PASS=$pass FAIL=$fail"
[ "$fail" -eq 0 ]
