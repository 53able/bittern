# リリース自動化の設定手順（リポジトリ所有者向け）

リリース自動化（[specs/017-release-automation](../specs/017-release-automation/spec.md)）を動かすには、所有者の設定が必要です。検証用のリポジトリは作らず、本番（`53able/bittern`）で、実際の運用の中で確かめます。手順は 1〜6 の順に行ってください。secret の登録（手順4）は、実装PRの merge 後まで行いません。secret が無いときに workflow が止まることを、本番で一度だけ確かめるためです。

使う名前の一覧：

| 種類 | 名前 |
| --- | --- |
| secret | `RELEASE_APP_CLIENT_ID`、`RELEASE_APP_PRIVATE_KEY` |
| 必須チェック（job 名） | `pr-title`、`typecheck`、`test` |
| workflow | `pr-checks.yml`、`release-please.yml`、`release-audit.yml` |
| release-please が使うラベル | `autorelease: pending`、`autorelease: tagged` |

## 1. Bittern 専用の GitHub App を作る

他のリポジトリの App は共用しません。

1. Settings → Developer settings → GitHub Apps → New GitHub App を開く。
2. 名前は任意（例：`bittern-release`）。Webhook は Active を外す。
3. Repository permissions は次の2つだけを付け、ほかは No access のままにする。
   - Contents: Read and write
   - Pull requests: Read and write
4. 「Where can this GitHub App be installed?」は Only on this account にする。
5. 作成後、Client ID を控え、Private key を生成して `.pem` を保存する。
6. Install App から `53able/bittern` だけにインストールする。

## 2. ラベル、merge 方式、main の保護を設定する

ラベルは、App に Issues 権限を付けずに済むよう先に作ります。

```bash
repo=53able/bittern
gh label create 'autorelease: pending' --repo "$repo"
gh label create 'autorelease: tagged' --repo "$repo"

# squash merge のみにし、squash コミットのタイトルを PR タイトルにする
gh api -X PATCH "repos/$repo" \
  -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false \
  -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=PR_BODY

# main を PR 必須にし、3つのチェックを必須にする
gh api -X PUT "repos/$repo/branches/main/protection" --input - <<'JSON'
{
  "required_status_checks": {
    "strict": false,
    "checks": [
      { "context": "pr-title", "app_id": 15368 },
      { "context": "typecheck", "app_id": 15368 },
      { "context": "test", "app_id": 15368 }
    ]
  },
  "enforce_admins": true,
  "required_pull_request_reviews": { "required_approving_review_count": 0 },
  "restrictions": null
}
JSON
```

- `squash_merge_commit_title=PR_TITLE` が必要な理由：版番号は main 上のコミットタイトル（＝PR タイトル）から決まるため。
- `app_id: 15368` は GitHub Actions。同じ名前のチェックを別の App が報告しても、必須チェックを満たさないようにするため。
- `enforce_admins: true` の理由：所有者も必須チェックを迂回できないようにするため。緊急時に一時的に外す場合は `gh api -X DELETE repos/53able/bittern/branches/main/protection/enforce_admins` を実行し、作業後に `-X POST` で戻す。

## 3. 実装PRを merge し、secret が無いときの停止を確かめる

1. 実装PR（[#2](https://github.com/53able/bittern/pull/2)、タイトル `feat!: リリースを自動化し、直接起動を node server.mts に変える`）で `pr-title`、`typecheck`、`test` の3つが成功していることを確かめてから merge する。`feat!:` にしているのは、`.mjs` を `.mts` にしたことで直接起動のコマンドが `node server.mjs` から `node server.mts` に変わり、spec の定義で破壊的変更にあたるため。`npm start` は変わらない。
2. merge で起動した release-please の実行が失敗し、ログに「secret が未設定です: RELEASE_APP_CLIENT_ID RELEASE_APP_PRIVATE_KEY」が出ることを確かめる。

```bash
gh run list --repo 53able/bittern --workflow release-please.yml -L 1
gh pr list --repo 53able/bittern --label 'autorelease: pending'   # 0件
gh api repos/53able/bittern/tags --jq 'length'                    # 0
```

## 4. v0.1.0 を作る

secret の登録より前に作る。最初のリリースPRの比較元を v0.1.0 にするため。

```bash
gh release create v0.1.0 --repo 53able/bittern \
  --target 9ffc94f950a065d0e7b5ba92898c04605439b2be \
  --title v0.1.0 --notes 'リリース自動化の導入前の版です。'
gh release view v0.1.0 --repo 53able/bittern --json tagName,targetCommitish
gh workflow run release-audit.yml --repo 53able/bittern   # 成功する
```

## 5. secret を登録して再実行する

```bash
repo=53able/bittern
gh secret set RELEASE_APP_CLIENT_ID --repo "$repo" --body '<Client ID>'
gh secret set RELEASE_APP_PRIVATE_KEY --repo "$repo" < path/to/key.pem
gh workflow run release-please.yml --repo "$repo"
gh pr list --repo "$repo" --label 'autorelease: pending'
```

実行が成功し、5分以内にリリースPR（`chore(main): release 0.2.0`）が1本できることを確かめる。実装PRは `feat!:` なので、0.x の間は minor が上がり 0.2.0 になる。次も確かめ、手順6の表の #1・#2・#6 として記録する。

- CHANGELOG.md と `package.json`・`package-lock.json` の `version` の変更を含む。
- 本文に実装PRのタイトルが破壊的変更として載る。
- `pr-title`、`typecheck`、`test` が自動で走っている。

このリリースPRの merge は、手順6の表の #4・#5 の確認を兼ねる。

## 6. 導入後の実 PR で確かめる

検証のためだけの PR は作りません。次の項目は、実際の PR で起きた時点で確かめ、結果を `specs/017-release-automation/implementation_notes.md` に記録します。起きていない項目は「未検証」と書きます。

| # | 起きたこと | 期待する結果 |
| --- | --- | --- |
| 1 | 最初の `feat:` または `fix:` を merge した | 5分以内にリリースPRができる。`feat` なら minor、`fix` だけなら patch が上がり、CHANGELOG.md と `package.json`・`package-lock.json` の `version` の変更を含む |
| 2 | リリースPRができた | `pr-title`、`typecheck`、`test` が自動で走っている |
| 3 | `docs:` などリリースしない型だけを merge した | リリースPRが作成も更新もされない（未 merge のリリースPRがあれば、その更新日時が変わらない）。更新された場合は spec の受け入れ基準と食い違うので、`implementation_notes.md` に記録して spec 承認者に相談する |
| 4 | リリースPRを merge した | 10分以内に tag `vX.Y.Z` と Release が1つずつでき、本文に PR 番号付きのタイトルが「機能」「修正」の見出しの下に載る。tag 時点の `package.json` の `version` が `X.Y.Z` である |
| 5 | 4の後に `gh workflow run release-please.yml` を実行した | tag も Release も増えない |
| 6 | `feat!:` または `BREAKING CHANGE:` を含む PR を merge した | 0.x の間は minor が上がる |
| 7 | release-please の実行中に別の PR が merge された | 未 merge のリリースPRは1本で、後から merge した PR も含む |
| 8 | release-please が tag 作成後・Release 作成前に失敗した | 再実行すると Release が1つだけ作られる |

監査は毎時17分（UTC）に実行し、tag 作成から20時間以上経っても Release が無ければ失敗します。24時間の期限までに release-please の実行履歴を確認し、再実行してください。軽量 tag ではコミット日時を作成日時とみなします。

## 停止と再開

- 停止：`gh workflow disable release-please.yml --repo 53able/bittern`。以後はリリースPRも tag も作られない。main への merge と必須チェックは影響を受けない。
- 再開：`gh workflow enable release-please.yml --repo 53able/bittern`
- 公開リポジトリの schedule workflow は、60日間リポジトリに活動が無いと GitHub が自動で無効にする。`release-audit` が止まっていないかは Actions 画面で確認する。

## 実装PRそのものを差し戻すとき

main の保護は `pr-title`・`typecheck`・`test` を必須にしている。差し戻しの PR では workflow ごと消えるので、このチェックが報告されず、そのままでは merge できない。次の順に行う。

1. `gh workflow disable release-please.yml --repo 53able/bittern` と `gh workflow disable release-audit.yml --repo 53able/bittern` を実行する。
2. 必須チェックを外す：`gh api -X DELETE repos/53able/bittern/branches/main/protection/required_status_checks`。
3. 実装PRを revert する PR を作り、merge する。
4. merge 方式（squash のみ）と、PR 必須の保護をどうするかを決める。作成済みの tag と Release は削除しない。
