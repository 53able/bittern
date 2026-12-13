# 017-release-automation
Ticket: なし（参考：https://github.com/53able/agentic-delivery-skills の specs/001-release-automation）

## Goal
Bittern のリリース作業を自動化する。リリース作業とは、版番号の決定、変更点の記述（CHANGELOG.md）、Git tag の作成、GitHub Release の作成、`package.json` と `package-lock.json` の `version` 更新を指す。人間が行うのはリリースPRの merge だけにする。各版の変更点を記録し、利用者が版を指定して取得できるようにする。

## Constraints
- ツールは release-please を使う。main への merge のたびにリリースPRを1本作成または更新し、人間がそれを merge したときに tag と GitHub Release を作る。semantic-release は使わない。人間の承認点を挟めないため。
- 版番号は SemVer、tag 名は `v` 付き（例：`v0.2.0`）とする。
- 起点：導入時に、現行 main のコミット `9ffc94f` に tag `v0.1.0` と GitHub Release を一度だけ作る。`package.json` に `"version": "0.1.0"` を追加する（`private: true` は維持する）。release notes の対象は `9ffc94f` より後に merge した PR だけとする。
- 版番号は PR タイトルの Conventional Commits 型で決める。merge は squash のみとし、squash コミットのタイトルを PR タイトルにする。
  - 破壊的変更（`feat!:` / `fix!:`、または本文の `BREAKING CHANGE:`）：`/api/v2` の契約変更、既存データ（`.data/`）を読めなくなる変更、起動方法・設定の変更。0.x の間は minor を上げ、1.0.0 以降は major を上げる。
  - minor：`feat:`（機能の追加・挙動の変更）。
  - patch：`fix:`（不具合修正、revert）。
  - リリースしない型：`docs:` `test:` `chore:` `ci:` `refactor:`。`!` は `feat` と `fix` にだけ許す。
  - stacked PR の識別子（例：`[bittern-icon] PR-00`）はタイトルに入れず、scope か本文に書く。
- release notes は日本語で、PR タイトルから生成し、PR 番号を付ける。節見出しは `feat` を「機能」、`fix` を「修正」とする。リリースしない型は載せない。
- リリースPRの作成には、リポジトリ所有者が Bittern 専用に新しく作る GitHub App の短命トークンを使う。他のリポジトリの App は共用しない。App の権限は contents と pull-requests の read/write だけにする。個人の PAT と GITHUB_TOKEN は使わない。GITHUB_TOKEN で作った PR では必須チェックが起動しないため。
- merge の必須チェックは、全 PR（リリースPRを含む）で次の3つとする。`npm run test:browser` は必須にしない。
  1. `pr-title`：PR タイトルが上記の規約に合う
  2. `typecheck`：`npm run typecheck` が成功する
  3. `test`：`npm test` が成功する（来歴検査を含む）。比較用環境には接続しない
- 配布経路（main の git clone）は変えない。リリース成果物（ビルド出力、コンテナイメージ）は作らない。
- AGENTS.md の「公開するのは main だけ」に例外を追記する。例外は、自動化が GitHub 上で作る `vX.Y.Z` tag とリリースPR用ブランチだけとし、手元から tag を push しない規則は残す。
- 新しいトップレベルの項目として `.github/`、`release-please-config.json`、`.release-please-manifest.json`、`CHANGELOG.md` を追加する（2026-12-13 承認済み）。
- PR タイトルの規約と版の意味は README に「コントリビュート」節を新設して書く。版を指定した取得方法（`git clone --branch vX.Y.Z https://github.com/53able/bittern`）も README に書く。
- リポジトリ設定（GitHub App の作成とインストール、secret 登録、squash merge のみへの変更、main の branch protection：PR 必須と3つの必須チェック、`enforce_admins`）は所有者（53able）が行う。実装側は所有者向けの手順書を用意する。
- 検証は本番リポジトリで、実際の運用の中で行う。検証のためだけの PR、tag、Release は作らない。PR タイトル規約と release-please の設定値は単体テストで確かめる。

## Acceptance Criteria
- [ ] 導入完了時点で、tag `v0.1.0` が `9ffc94f` を指し、GitHub Release `v0.1.0` が存在する。
- [ ] `feat:` の PR を main に merge すると、5分以内にリリースPRが作成または更新される。リリースPRは minor を上げた版番号を示し、`package.json` と `package-lock.json` の `version` 変更と CHANGELOG.md の追記を含む。
- [ ] 0.x の間、リリースPRに `fix:` の PR だけが含まれるときは patch だけが上がり、`feat!:` または `BREAKING CHANGE:` を含むときは minor が上がる。
- [ ] `docs:` `test:` `chore:` `ci:` `refactor:` の PR だけを merge したときは、リリースPRを作成も更新もしない。
- [ ] リリースPRを merge すると、10分以内に tag `vX.Y.Z` と同名の GitHub Release が1つずつ作られる。Release 本文には、前回の版以降に merge した `feat:` / `fix:` の PR タイトルが PR 番号付きで日本語の節見出しの下に載る。
- [ ] tag `vX.Y.Z` が指すコミットの `package.json` の `version` が `X.Y.Z` である。
- [ ] 規約に合わないタイトル（例：`Add x`、`docs!: x`、`[bittern-icon] PR-00: x`）の PR では `pr-title` が失敗し、merge できない。
- [ ] 型エラーまたはテスト失敗を含む PR では、それぞれ `typecheck` または `test` が失敗し、merge できない。
- [ ] リリースPRでも3つの必須チェックが自動で起動する。
- [ ] If リリース workflow が tag 作成後・Release 作成前に失敗した場合、同じ workflow を再実行すれば Release が作られ、tag も Release も重複しない。 <!-- Failure-mode -->
- [ ] If GitHub App の secret が未設定またはトークンを取得できない場合、workflow は失敗で終わる。リリースPRも tag も作らず、ログに不足している secret 名か取得失敗を出す。 <!-- Failure-mode -->
- [ ] While リリース workflow の実行中に別の PR が main に merge された場合でも、未 merge のリリースPRは常に1本で、最後に merge した PR まで含む。 <!-- Concurrency -->
- [ ] 監査 workflow が毎時実行され、作成から20時間を過ぎても同名の GitHub Release が無い `vX.Y.Z` tag があれば失敗し、その tag 名を出力する。リリース workflow と監査 workflow の失敗は GitHub の標準通知で所有者に届く。 <!-- Observability -->
- [ ] When 誤った内容をリリースしたら、原因 PR を revert する `fix:` PR とリリースPRを merge して次の patch 版を出す。既存の tag と Release は削除せず、誤った版の Release 本文の先頭に修正版へのリンクを追記する。この手順が README に書かれている。 <!-- Rollback -->
- [ ] When リリース workflow を無効化すると、以後はリリースPRも tag も作られず、main への merge と必須チェックは影響を受けない。停止と再開のコマンドが手順書に書かれている。 <!-- Rollback -->

### 検証方法（本番で実際の運用の中で行う）
- PR タイトル規約：単体テスト（`npm test` に含める）で全型と `!` の組み合わせを確かめる。
- 版の上がり方：版を決めるのは release-please 本体なので、単体テストでは設定値（0.x で破壊的変更を minor にする設定、release notes に載せる型、起点）だけを確かめる。実際の上がり方は導入後の実 PR で確かめ、`implementation_notes.md` に記録する。`feat!:` / `BREAKING CHANGE:` は発生するまで未検証として記録する（2026-12-13 変更）。
- secret 未設定時の失敗：secret 登録前に workflow を手動実行して確かめる。
- 再実行で重複しないこと：最初の Release 作成後に workflow を再実行し、tag と Release が1つずつのままであることを確かめる。tag 作成後・Release 作成前の途中失敗は意図的には起こさない。
- 同時 merge：意図的には起こさない。発生した時点で未 merge のリリースPRが1本であることを確かめ、`implementation_notes.md` に記録する。

## Out of Scope
- ビルド成果物の Release 添付、コンテナイメージ、npm 公開など新しい配布経路
- `npm run test:browser` の CI 実行
- `9ffc94f` 以前の履歴の release notes 化と、過去のコミットメッセージ・PR タイトルの書き換え
- アプリの機能変更
- 検証専用の sandbox リポジトリ

## Success signal
導入後最初の `feat:` / `fix:` の merge から、人間の操作がリリースPRの merge 1回だけで、tag・GitHub Release・CHANGELOG.md・`package.json` の `version` が揃う。導入後3か月の間、手作業で作った tag と Release が0件である。

## Open Questions
- なし（2026-12-13：GitHub App は Bittern 専用に新しく作ると決め、Constraints に移した）

## Follow-on work
- ビルド成果物またはコンテナイメージを Release に載せるかの判断（ライセンス表示と来歴検査の範囲を含む）
- `npm run test:browser` を CI で安定して実行できるかの調査
