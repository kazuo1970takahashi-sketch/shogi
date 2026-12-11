## REPORT-FAX-FIELD-REMOVE-001: 報告書設定から「FAX番号」の入力欄を撤去

- **問題**: 最終結果タブの報告書設定に「FAX番号」欄があるが、REPORT-UX-007A 以降この値は報告書に出力されない。入力しても何も変わらない欄が残っていた（作者指摘 2026-12-11）。
- **修正**: `#rep-fax` の入力欄とラベルを撤去。「事務局名」は申し送り事項・会計提出文と同じ全幅の1行にした（作者裁定）。「クラブの既定を保存」の説明文から FAX の記述を外し、空欄保存できる項目を「事務局名・会計提出文の2つ」に改めた。
- **変えていないもの**: `state.report.fax`・`normalizeReportFax`・クラブ既定のキー（`CLUB_PROFILE_REPORT_KEYS`）・保存/読込の互換。旧データ・旧バックアップの fax 値はそのまま保持される。JS 側の `getElementById('rep-fax')` は要素が無ければ何もしない既存ガードのまま（無改変）。
- テスト: `test_report_ux_007a.js`（A7-1 を「欄が無い」に反転・A7-1b 追加）／`test_report_form_ui.js`（必須 ID 一覧から除外）／`test_club_profile_001.js`（P15-7・P15-9 の文言 pin を更新）
