# 012 残る法的リスクへの対処

## Goal

011 の後に残った法的リスク6件を、公開前に解消するか、残す理由を記録する。

| # | リスク | 重さ |
| --- | --- | --- |
| R1 | AI の学習データ由来で、上流のコードに似た実装が入った可能性 | 中 |
| R2 | 「Haru」の商標 | 中（公開時） |
| R3 | Git 履歴の最初のコミットに旧名「Vikunja クローン」とアイコン「Vク」が残る | 低〜中（公開時） |
| R4 | 作成済み動画（`out/`、Git 管理外）に旧表記と公式版の応答画面が映る | 低〜中（公開時） |
| R5 | Haru 自身のライセンスが未定 | 低 |
| R6 | リポジトリ名・ブランチ名に `vikunja` が入る | 低 |

## 決定事項

| 問い | 回答 |
| --- | --- |
| Q1 公開範囲 | GitHub などで一般公開する。R1〜R6 をすべて対象にする |
| Q2 Haru のライセンス | MIT。著作権者の表記は「Haru contributors」→ 013 の名前の変更に合わせて「Kotoi contributors」→ 014 で「Hitotoi contributors」 |
| Q3 類似度チェックの実施者 | 隔離した別のエージェント。上流のコードは実装側に渡さない |
| Q4 Git 履歴と動画 | 旧名を含まない新しい履歴のブランチを作る。既存のブランチは残す。動画は公開せず、作り直さない |
| 追加 | 公開するリポジトリ名は `haru` → 013 に合わせて `kotoi` → 014 で `hitotoi`。公開用のブランチはローカルの `main` を置き換えて作る。旧 `main` はタグ `legacy/initial` で残す。コミットの作者は `Go Tadano <1005683+53able@users.noreply.github.com>`（GitHub アカウントに紐づく noreply アドレス。登録メールアドレスは GitHub 上で非公開のため） |

調査の時点の製品名は Haru。T2 の結果、[013](../013-rename-kotoi/spec.md) で Kotoi に変更した。公開前の J-PlatPat の確認で Kotoi に先の出願が見つかり、[014](../014-rename-hitotoi/spec.md) で Hitotoi に変更した。以下の記録は、当時の名前のまま残す。

## Acceptance Criteria

| ID | 条件 | 対応するリスク |
| --- | --- | --- |
| AC1 | 隔離したエージェントが、上流 v2.8.0 と Haru の類似度を調べ、しきい値を超える一致のうち、創作的な表現（機能上の値を除く）が0件であることを記録する。報告には Haru 側の位置と点数だけを書き、上流のコード本文を含めない | R1 |
| AC2 | 商標の簡易調査（調べた先、検索語、日付、結果）を記録し、タスク管理ソフトの区分（第9類・第42類）で同一または類似の登録が見つからない | R2 |
| AC3 | `LICENSE` に MIT 全文と「Copyright (c) 2026 Kotoi contributors」がある。`package.json` の `license` が `MIT` で、来歴テストがこの2点を確認する | R5 |
| AC4 | `main` は親を持たないコミット1件だけで構成し、製品の表示（README とアイコン）に旧名「Vikunja クローン」と旧アイコン「Vク」が含まれない（経緯の記録での言及は除く）。旧 `main` はタグ `legacy/initial` から復元できる。作業ブランチは変更しない | R3 |
| AC5 | `main` を空のディレクトリに clone し、`npm ci`、`npm run typecheck`、`npm test` が成功する。作業用ファイル（`scenarios/`、`.replacement/`、`docs/撮影計画.md`、`out/`）が含まれない | R3・R4 |
| AC6 | NOTICE.md、AGENTS.md、spec に、残すリスクと公開時の手順（`main` だけを push し、`--mirror`・`--all`・`--tags` は使わない）を記録する | R4・R6 |

## Out of Scope

- 法的な最終判断（専門家が行う）
- 機能の追加や変更。類似度チェックで一致が見つかった場合の書き直しは、別の spec で扱う
- 動画の作り直しと公開
- GitHub リポジトリの作成と push（利用者が行う）
- ローカルの T3 プロジェクト名や作業ディレクトリ名の変更

## Open Questions

なし（すべて回答済み）

## 結果（2026-12-13）

| AC | 状態 | 根拠 |
| --- | --- | --- |
| AC1 | 達成 | [similarity.md](similarity.md)。コードと CSS の一致は0件。文字列の一致11件は、利用者の判断で機能上の値として許容した |
| AC2 | 未達のまま名前を変更 | [trademark.md](trademark.md)。Haru には同名のアプリと登録商標があり、[013](../013-rename-kotoi/spec.md) で Kotoi に変更した。Kotoi の簡易調査では完全一致の製品や登録はなかった |
| AC3 | 達成 | `LICENSE`、`package.json`、来歴テスト（LICENSE を外すと失敗する） |
| AC6 | 達成 | NOTICE.md の「公開前の確認」、AGENTS.md の push の禁止事項 |
| AC4 | 達成 | `main` は親のないコミット1件。旧名は README・アイコンになく、用語集と 012 の記録で経緯として言及されるだけ。旧 `main` はタグ `legacy/initial` で残した |
| AC5 | 達成 | `main` を空のディレクトリに clone し、`npm ci`、型検査、`npm test`（66件）が成功。作業用ファイルは含まれない。ローカルからの clone ではタグ `legacy/initial` も複製されるため、AGENTS.md で `--tags` の push を禁止した |
