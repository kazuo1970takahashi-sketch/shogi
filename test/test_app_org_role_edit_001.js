#!/usr/bin/env node
// ORG-ROLE-EDIT-001 — クラウド管理の幹事管理で、登録済みの人の役割を変える（app/auth.js + app/index.html）。
//   背景（作者要望 2026-12-14）: 役割は招待のときにしか決められず、変えるには退任→招待し直すしかなかった。
//     クラウド側（RLS organizers_update）は owner/admin による役割変更を元から許しており、
//     「認証可能な active owner/admin が 0 人になる変更」はトリガ trg_organizers_last_admin が拒否する。足すのは画面だけ。
//   観点:
//     L  変えられない行の判定（オーナーの行・自分の行）と理由の文
//     R  行の HTML（ペン・編集欄・選択肢・変えられない行には編集欄を作らない・escape）
//     U  updateOrganizerRole（送る内容・弾く条件・結果の文）
//     C  結線と CSS の器（index.html）・cache-bust
//   実データ不使用（架空のみ）。supabase は mock。当日運営(shogi_v4.html)は触らない。
//   実ブラウザでの通しは test/e2e/app_org_role_edit_001.e2e.js。

const fs = require('fs');
const path = require('path');

const AUTH_JS = fs.readFileSync(path.join(__dirname, '..', 'app', 'auth.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
const EXPECTED_CHECKS = 55;

let pass = 0, fail = 0;
function assert(c, m) { if (c) { pass++; if (process.env.VERBOSE) console.log('  ✓ ' + m); } else { fail++; console.error('  ✗ ' + m); } }

function loadAuth() {
  const win = { location: { origin: 'https://app.test', pathname: '/app/' } };
  new Function('window', AUTH_JS)(win);
  return win.ShogiAuth;
}
const A = loadAuth();

// ---- 架空データ ----
const owner = { id: 'o-1', email: 'owner@example.com', display_name: '架空 代表', role: 'owner', status: 'active', user_id: 'u-owner' };
const admin = { id: 'o-2', email: 'admin@example.com', display_name: '架空 管理', role: 'admin', status: 'active', user_id: 'u-admin' };
const kanji = { id: 'o-3', email: 'kanji@example.com', display_name: '架空 幹事', role: 'organizer', status: 'active', user_id: 'u-kanji' };
const viewr = { id: 'o-4', email: 'View@Example.com', display_name: '', role: 'viewer', status: 'suspended', user_id: null };
const orgs = () => [owner, admin, kanji, viewr].map((o) => Object.assign({}, o));
const selfAdmin = { userId: 'u-admin', email: 'admin@example.com' };

// mock client: update の中身を記録する
function makeClient(opts) {
  opts = opts || {};
  const calls = [];
  return {
    _calls: calls,
    from(table) {
      return { update(patch) { return { eq(col, val) { calls.push({ table, patch, col, val }); return Promise.resolve({ data: null, error: opts.error || null }); } }; } };
    },
  };
}

(async () => {
  // ================================================================ L: 変えられない行
  assert(A.isSelfOrganizer(admin, selfAdmin) === true, 'L1 user_id が一致 → 自分の行');
  assert(A.isSelfOrganizer(kanji, selfAdmin) === false, 'L2 別人 → 自分の行ではない');
  assert(A.isSelfOrganizer(viewr, { userId: 'u-x', email: 'view@example.com' }) === true, 'L3 user_id が空の行（まだログインしていない人）は、メール（大文字小文字を無視）で判定');
  assert(A.isSelfOrganizer(viewr, { userId: '', email: '' }) === false && A.isSelfOrganizer(viewr, null) === false && A.isSelfOrganizer(null, selfAdmin) === false, 'L4 手がかりが空・null → 自分の行ではない（例外を出さない）');
  assert(A.isSelfOrganizer({ id: 'x', email: '', user_id: null }, { userId: '', email: '' }) === false, 'L5 両方メールが空でも「一致」としない');
  assert(A.organizerRoleLockReason(owner, selfAdmin) === 'owner', 'L6 オーナーの行 → owner');
  assert(A.organizerRoleLockReason(admin, selfAdmin) === 'self', 'L7 自分の行 → self');
  assert(A.organizerRoleLockReason(kanji, selfAdmin) === null && A.organizerRoleLockReason(viewr, selfAdmin) === null, 'L8 それ以外 → null（変えられる）');
  assert(A.organizerRoleLockReason(owner, { userId: 'u-owner', email: 'owner@example.com' }) === 'owner', 'L9 オーナー本人が見たオーナーの行 → owner（理由はオーナーを優先）');
  assert(A.organizerRoleLockReason(kanji, undefined) === null, 'L10 self を渡さない（旧来の呼び出し）→ 自分の行の判定はしない');
  assert(A.organizerRoleLockMessage('owner') === 'オーナーの役割は、この画面では変更できません。', 'L11 オーナーの理由の文');
  assert(A.organizerRoleLockMessage('self') === '自分の役割は変更できません。ほかの管理者かオーナーに依頼してください。', 'L12 自分の理由の文（次にどうすればよいかを含む）');

  // ================================================================ R: 行の HTML
  const list = orgs();
  const rowKanji = A.buildOrganizerRowHtml(kanji, list, selfAdmin);
  assert(rowKanji.indexOf('<td class="org-role-cell" data-id="o-3" title="タップで役割を変更">') >= 0, 'R1 変えられる行: 役割セルにタップの案内');
  assert(/org-role-badge rb-organizer">幹事<\/span><span class="org-pen" aria-hidden="true">✎<\/span><\/td>/.test(rowKanji), 'R2 変えられる行: 役割バッジの横にペン');
  assert(rowKanji.indexOf('<tr class="org-role-edit-row" data-id="o-3" style="display:none"><td colspan="5">') >= 0, 'R3 編集欄は行の直下の 1 行（colspan=5）で、初期は非表示');
  assert(rowKanji.indexOf('<label for="orgRoleSel-o-3">架空 幹事 の役割</label>') >= 0 && rowKanji.indexOf('id="orgRoleSel-o-3"') >= 0, 'R4 編集欄に、だれの役割かのラベル（select と結び付く）');
  const opts = (rowKanji.match(/<option value="[a-z]+"( selected)?>[^<]+<\/option>/g) || []).join('');
  assert(opts === '<option value="organizer" selected>幹事</option><option value="admin">管理者</option><option value="viewer">閲覧</option>', 'R5 選択肢は 幹事・管理者・閲覧 の 3 つ。いまの役割が selected（オーナーは無い）');
  assert(rowKanji.indexOf('class="act-role-save" data-id="o-3">保存</button>') >= 0 && rowKanji.indexOf('class="act-role-cancel" data-id="o-3">やめる</button>') >= 0, 'R6 ボタンは「保存」「やめる」');
  const rowOwner = A.buildOrganizerRowHtml(owner, list, selfAdmin);
  assert(rowOwner.indexOf('<td class="org-role-cell org-role-locked" data-id="o-1" data-lock="owner">') >= 0, 'R7 オーナーの行: data-lock="owner"');
  assert(rowOwner.indexOf('org-role-edit-row') < 0 && rowOwner.indexOf('act-role-save') < 0, 'R8 オーナーの行: 編集欄を作らない');
  assert(rowOwner.split('org-pen').length - 1 === 1, 'R9 オーナーの行: ペンは氏名の 1 つだけ（役割には付けない）');
  const rowSelf = A.buildOrganizerRowHtml(admin, list, selfAdmin);
  assert(rowSelf.indexOf('data-lock="self"') >= 0 && rowSelf.indexOf('org-role-edit-row') < 0, 'R10 自分の行: data-lock="self"・編集欄を作らない');
  const rowViewer = A.buildOrganizerRowHtml(viewr, list, selfAdmin);
  assert(rowViewer.indexOf('<option value="viewer" selected>閲覧</option>') >= 0 && rowViewer.indexOf('（氏名未登録） の役割') >= 0, 'R11 停止中・氏名未登録の人も変えられる（ラベルは「（氏名未登録）」）');
  const evil = { id: 'o-9"><b>', email: 'e@example.com', display_name: '<img src=x onerror=1>', role: 'organizer', status: 'active', user_id: 'u9' };
  const rowEvil = A.buildOrganizerRowHtml(evil, [evil], selfAdmin);
  assert(rowEvil.indexOf('<img') < 0 && rowEvil.indexOf('o-9"><b>') < 0 && rowEvil.indexOf('&lt;img src=x onerror=1&gt; の役割') >= 0, 'R12 氏名・id は escape して入れる');
  // 旧来の呼び出し（self なし）でも壊れない
  const rowOld = A.buildOrganizerRowHtml(kanji, list);
  assert(rowOld.indexOf('org-role-edit-row') >= 0 && rowOld.indexOf('org-role-badge rb-organizer') >= 0, 'R13 self を渡さない呼び出しでも行が作れる（既存テストの呼び方）');
  // パネル全体: summary の selfUserId / selfEmail が行に伝わる
  const panel = A.buildAdminPanelHtml(list, { isAdmin: true, clubId: 'c-1', selfUserId: 'u-admin', selfEmail: 'admin@example.com' });
  assert(panel.indexOf('data-id="o-2" data-lock="self"') >= 0 && panel.indexOf('data-id="o-1" data-lock="owner"') >= 0, 'R14 パネル: ログイン中の本人の行とオーナーの行に lock が付く');
  assert((panel.match(/class="org-role-edit-row"/g) || []).length === 2, 'R15 パネル: 編集欄は変えられる 2 人ぶんだけ');
  assert(panel.indexOf('<colgroup><col class="oc-chk"><col class="oc-name"><col class="oc-mail"><col class="oc-role"><col class="oc-st"></colgroup>') >= 0, 'R16 一覧の列は 5 つのまま（colspan=5 と合う）');

  // ================================================================ U: updateOrganizerRole
  let c = makeClient();
  let r = await A.updateOrganizerRole(c, 'o-3', 'admin', orgs(), selfAdmin);
  assert(r.ok === true && r.message === '架空 幹事 の役割を「管理者」に変更しました。', 'U1 幹事→管理者: 成功の文に 氏名 と 新しい役割');
  assert(c._calls.length === 1 && c._calls[0].table === 'organizers' && JSON.stringify(c._calls[0].patch) === '{"role":"admin"}' && c._calls[0].col === 'id' && c._calls[0].val === 'o-3', 'U2 送るのは organizers の role だけ・対象は id で 1 行');
  c = makeClient();
  r = await A.updateOrganizerRole(c, 'o-4', 'organizer', orgs(), selfAdmin);
  assert(r.ok === true && r.message === 'View@Example.com の役割を「幹事」に変更しました。', 'U3 氏名が未登録の人は、メールで呼ぶ');
  c = makeClient();
  r = await A.updateOrganizerRole(c, 'o-1', 'organizer', orgs(), selfAdmin);
  assert(r.ok === false && r.message === 'オーナーの役割は、この画面では変更できません。' && c._calls.length === 0, 'U4 オーナーは変えられない（送らない）');
  c = makeClient();
  r = await A.updateOrganizerRole(c, 'o-2', 'organizer', orgs(), selfAdmin);
  assert(r.ok === false && r.message.indexOf('自分の役割は変更できません') === 0 && c._calls.length === 0, 'U5 自分は変えられない（送らない）');
  c = makeClient();
  r = await A.updateOrganizerRole(c, 'o-3', 'organizer', orgs(), selfAdmin);
  assert(r.ok === false && r.message === '架空 幹事 はすでに「幹事」です。' && c._calls.length === 0, 'U6 同じ役割 → 送らずに知らせる');
  for (const bad of ['owner', '', 'root', null, undefined]) {
    c = makeClient();
    r = await A.updateOrganizerRole(c, 'o-3', bad, orgs(), selfAdmin);
    assert(r.ok === false && r.message === '役割を選んでください。' && c._calls.length === 0, 'U7 選べない役割（' + String(bad) + '）は送らない（owner への変更を含む）');
  }
  c = makeClient();
  r = await A.updateOrganizerRole(c, 'nope', 'admin', orgs(), selfAdmin);
  assert(r.ok === false && r.message.indexOf('対象の幹事が見つかりません') === 0 && c._calls.length === 0, 'U8 一覧に無い id は送らない');
  // 最後の管理者は下げられない: 有効な owner/admin が「下げる対象の 1 人」だけ
  {
    const l = orgs(); l[0].status = 'suspended';   // オーナーは停止中 → 有効な管理者は o-2 だけ
    c = makeClient();
    r = await A.updateOrganizerRole(c, 'o-2', 'organizer', l, { userId: 'u-kanji', email: 'kanji@example.com' });
    assert(r.ok === false && r.message === '最後のオーナー/管理者の役割は下げられません。先に別の人を管理者にしてください。' && c._calls.length === 0, 'U9 最後の有効な管理者は下げられない（次の行動つき・送らない）');
    l[2].role = 'admin';                            // o-3 も管理者にすると 2 人 → 下げられる
    c = makeClient();
    r = await A.updateOrganizerRole(c, 'o-2', 'viewer', l, { userId: 'u-kanji', email: 'kanji@example.com' });
    assert(r.ok === true && c._calls.length === 1, 'U10 有効な管理者が 2 人いれば、もう 1 人を下げられる');
  }
  // クラウド側が拒否したとき
  c = makeClient({ error: { message: 'permission denied' } });
  r = await A.updateOrganizerRole(c, 'o-3', 'admin', orgs(), selfAdmin);
  assert(r.ok === false && r.message === '役割を変更できませんでした。通信の状態を確かめて、もう一度「保存」を押してください。', 'U11 クラウド側の拒否は ok:false・平易な文＋次の行動 1 つ（STYLE-GUIDE §4.3）');
  assert(r.message.indexOf('permission denied') < 0, 'U11b 生のエラー文字列を画面用の文に入れない');
  {
    // 詳細は console.warn に出す（画面には出さない）
    const warns = [];
    const win2 = { location: { origin: 'https://app.test', pathname: '/app/' }, console: { warn: function (m) { warns.push(String(m)); } } };
    new Function('window', AUTH_JS)(win2);
    const r2 = await win2.ShogiAuth.updateOrganizerRole(makeClient({ error: { message: 'permission denied' } }), 'o-3', 'admin', orgs(), selfAdmin);
    assert(r2.ok === false && warns.length === 1 && warns[0].indexOf('permission denied') >= 0 && warns[0].indexOf('o-3') >= 0, 'U11c 詳細（元のエラー文・対象の id）は console.warn に出す');
    const okWarns = warns.length;
    await win2.ShogiAuth.updateOrganizerRole(makeClient(), 'o-3', 'admin', orgs(), selfAdmin);
    assert(warns.length === okWarns, 'U11d 成功したときは console.warn を出さない');
  }
  // self を渡さない呼び出しでも、オーナーは守る
  c = makeClient();
  r = await A.updateOrganizerRole(c, 'o-1', 'viewer', orgs());
  assert(r.ok === false && c._calls.length === 0, 'U12 self なしでも、オーナーは変えられない');

  // ================================================================ C: 結線と器
  assert(AUTH_JS.indexOf("summary.selfUserId = (session.user && session.user.id) || '';") > 0 && AUTH_JS.indexOf('summary.selfEmail = email;') > 0, 'C1 ログイン中の本人の id とメールを summary に持たせる');
  assert(AUTH_JS.indexOf("if (lock) { setMsg('adminMsg', organizerRoleLockMessage(lock), 'err'); return; }") > 0, 'C2 変えられない役割をタップしたら、理由を adminMsg に出す');
  assert(AUTH_JS.indexOf("refreshAdmin().then(function () { setMsg('adminMsg', r.message, 'ok'); });") > 0, 'C3 成功の文は、一覧を描き直したあとに出し直す（描き直しで消さない）');
  assert(AUTH_JS.indexOf('if (sel && cur && EDITABLE_ROLES.indexOf(cur.role) >= 0) sel.value = cur.role;') > 0, 'C4 編集欄を開くたびに、選択を「いまの役割」に戻す');
  assert(/\.org-role-edit select \{[^}]*height:44px;[^}]*font-size:16px;/.test(INDEX_HTML), 'C5 選択欄は高さ 44px（STYLE-GUIDE §10.3）・文字 16px（iOS の自動ズーム防止）');
  assert(/\.org-role-edit button \{[^}]*height:44px;[^}]*font-size:15px;/.test(INDEX_HTML) && /\.org-role-cell \{ cursor:pointer; \}/.test(INDEX_HTML) && /\.org-role-cell\.org-role-locked \{ cursor:default; \}/.test(INDEX_HTML), 'C6 ボタン 40px・タップできる行だけ pointer');
  const vm = INDEX_HTML.match(/auth\.js\?v=(\d+)/);
  assert(!!vm && Number(vm[1]) >= 47, 'C7 auth.js の cache-bust を上げている（v=' + (vm && vm[1]) + '）');
  assert(/EDITABLE_ROLES = \['organizer', 'admin', 'viewer'\]/.test(AUTH_JS), 'C8 画面から選べる役割は 3 つ（owner を含めない）');

  console.log('');
  console.log('  ORG-ROLE-EDIT-001: PASS ' + pass + '件 / FAIL ' + fail + '件');
  if (pass + fail < EXPECTED_CHECKS) { console.error('  ✗ 実行本数が下限 ' + EXPECTED_CHECKS + ' に届かない（' + (pass + fail) + '）'); process.exit(1); }
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('ERR', e && e.stack || e); process.exit(1); });
