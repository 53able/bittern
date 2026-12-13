# Learn: 011-license-provenance

| 問い | 答え | 反映先 |
| --- | --- | --- |
| spec に漏れていた要件は？ | 最初の依頼には spec がなく、作業用ファイルの扱いが要件に入っていなかった。人間の指摘で追加した | spec.md の A7 |
| plan のアプローチは変わったか？ | 文言の検査だけでは不十分で、ライセンス全文のビルド出力とバイナリの来歴まで広げた。レビューで、縮小時に zustand の著作権表示が消えると分かったため | spec.md の A5・A6 |
| Done when は緩すぎ/厳しすぎたか？ | 最初の来歴テストは、テキスト以外の形式、license 欄の欠落、Git 管理外のディレクトリを見ておらず緩かった | tests/provenance.test.mjs |
| rules / skill にすべきパターンは？ | クリーンルームの禁止事項と名前の使い方はリポジトリ全体の制約 | AGENTS.md、docs/glossary.md |
| 次に spec にすべきものは？ | Bittern のライセンス決定、動画の作り直し、推移的依存のライセンス収集 | spec.md の Follow-on work |
| どのチェックがあれば防げたか？ | コミット対象のトップレベルの項目を、既知の役割と照合する検査 | docs/review-items.md の RI-002 + トップレベル検査（修正前の .gitignore で失敗、修正後に通過を確認） |

削除したルール: なし（既存の AGENTS.md・rules・review-items がなかったため）。
