# 012 Tasks

状態: すべて完了（2026-12-13）。T2 の結果により、[013](../013-rename-kotoi/spec.md) で名前を Kotoi に変更してから T3 以降を実施した。

実行モード: 1つのセッションで依存の順に進める。T1 だけは、隔離のため別モデルのサブエージェントに渡す。T1 と T2 は並行して進める。diff は小さいので、タスクごとにセッションを分ける必要はない。

| ID | 作業 | Depends on | Files | Done when | AC |
| --- | --- | --- | --- | --- | --- |
| T1 | 上流 v2.8.0 との類似度を、隔離したエージェントで調べる | none | `specs/012-legal-residual/similarity.md`（エージェントが報告を返し、実装側が転記する） | 報告に、コマンド、版、しきい値、結果が記録され、しきい値を超える一致が0件。報告に上流のコード本文が含まれず、clone は削除済み | AC1 |
| T2 | 「Haru」の商標を簡易調査する | none | `specs/012-legal-residual/trademark.md` | 調べた先、検索語、日付、結果が記録され、第9類・第42類で同一または類似の登録が0件 | AC2 |
| T3 | MIT の LICENSE（Kotoi contributors）を追加し、来歴テストで固定する | T2, 013 完了 | `LICENSE`、`package.json`、`tests/provenance.test.mjs`、`README.md` | LICENSE を一時的に外すと `npm test` が失敗し、戻すと成功する | AC3 |
| T4 | 調査結果と公開手順を記録する | T1, T2, T3 | `NOTICE.md`、`AGENTS.md`、`specs/012-legal-residual/spec.md` | NOTICE に類似度・商標の結果と残るリスクがあり、AGENTS.md に push の禁止事項がある。`npm test` が成功する | AC6 |
| T5 | 今のブランチにコミットし、`main` を置き換える | T4 | Git のみ | `git rev-list --count main` が 1。`main` のツリーに「Vikunja クローン」と「Vク」がない。タグ `legacy/initial` が旧 `main`（602caab）を指す。作業ブランチの先頭は、今回のコミットの追加以外に変わっていない | AC4 |
| T6 | 空のディレクトリへの clone で検証する | T5 | なし（作業用ディレクトリ） | clone した `main` で `npm ci && npm run typecheck && npm test` が exit 0。作業用ファイルが含まれない | AC5 |

## 整合性チェック

- [x] AC1〜AC6 は、それぞれ T1、T2、T3、T5、T6、T4 の Done when で確認する
- [x] Out of Scope（書き直し、動画、push、ローカル名の変更）に触れるタスクはない
- [x] 011 の来歴テストの方式を拡張している
- [x] Trade-Offs に、不採用の案と切り替える条件を書いた
- [x] 種類の異なるテストを網羅している。来歴テストは単体テストにあたり、clone での検証は配布物の結合確認にあたる。API とマイグレーションの変更はない
- [x] Sequencing は依存関係で決めている（調査の結果がライセンスの表記と履歴の内容を左右する）
