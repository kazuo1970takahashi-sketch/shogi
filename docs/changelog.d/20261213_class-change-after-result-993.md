## CLASS-CHANGE-AFTER-RESULT-001: 対局に関わった参加者のクラス変更を止める（#993）

- **問題**: 対局結果がある参加者を、「名簿から受付」のシートや参加者カードの「⋯ 編集」から別クラスへ変更できてしまっていた。変更すると元クラスの組み合わせ・結果に「そのクラスに居ない人」が残り、対局管理の描画と勝敗入力が例外で止まる（`Cannot read properties of undefined (reading 'push')`）。再読込すると表示は戻るが、その人の対局の行が結果から落ち、相手の勝ち星が 1 つ黙って消える。参加者の削除には同じ状況を止めるガードがあるのに、クラス変更には無かった。本番 v162 で再現（比較試験 EQUIV-MONKEY-001 が 840 パターン中 3 件で検出）。
- **修正**（作者裁定 2026-12-13・案A）:
  - `classChangeBlockReason(playerId, oldCls, state)`（純関数）を追加。元クラスの「現在の組み合わせに入っている」「確定済みの回戦に対局がある」のどちらかなら理由を返す。
  - `changePlayerClass` は、理由があれば何も変更せず `{success:false, error:'in_current_pairing'|'has_results'}` を返す。
  - 止めた理由は、押したシート（「名簿から受付」のシート／参加者カードの「⋯ 編集」シート）の中のスロットに出す（STYLE-GUIDE §3 N5＝発生元の面・`role="alert"`・danger 面色・見出し語「⚠ クラスを変更できません」＋次の行動を 1 つ）。シートは閉じず、「変更しますか?」の確認も別のダイアログも出さない。スロットは開いた時点では空・非表示。組み合わせに居るとき＝その対局の「変更」／結果があるとき＝「大会進行データをリセット」（`buildClassChangeBlockedSlotHtml` / `showClassChangeBlockedInSheet` / `buildClassChangeBlockedMessage`）。Codex 1 巡目 P2（汎用ダイアログ＋`showMsg` では N5 の器にならない）を受けてこの形にした。色・フォント・枠は既存クラス `.bulk-err` をそのまま使い、新しい CSS もインラインの色指定も足していない（Codex 2 巡目 P2。インライン style はレイアウトのみ）。本文は `textContent` で入れる。
  - `handlePastParticipantClassAdd` にも同じ判定を残す（別経路から呼ばれたときの最後の網。確認を出す前に止め、`#reg-msg` に理由を残す）。
  - 保険: `renderTournament` の対戦済み一覧づくりで、参加者一覧に居ない id を読み飛ばす（`generatePairing` の同じ箇所と同じ形）。修正前に壊れたまま残っているデータを開いても、対局管理が止まらない。
- **変えていないもの**: 開始前のクラス・部分開始の待機者（まだ誰とも当たっていない人）のクラス変更は従来どおり。同じクラスを押したときの通知、未登録・不正クラスのエラー名も従来どおり。壊れたデータの自動修復はしない（再読込時に行が落ちる既存の動きは無改変）。
- テスト: `test/test_class_change_after_result_993.js`（76 件。純関数の真理値表・無変更の確認・シート内スロット・確認を出さないこと・従来どおり通す場合・文言と案内先の語の実在・保険）／`test/e2e/class_change_after_result_993.e2e.js`（実ブラウザ 27 件。2 つの入口とも、理由が画面内に収まり隠れていないことまで測る）／変異 8 種（2 つのシートの判定・最後の網・本体のガード・保険・組み合わせ判定・結果判定・p2 側の判定）をそれぞれ外すと赤になることを確認。`test_class_variable_002.js`・`test_guest_tournament_001.js` は `changePlayerClass` を依存関数ごと名前で抜き出しているため、依存リストに `classChangeBlockReason` を足した（命題は無変更）。
