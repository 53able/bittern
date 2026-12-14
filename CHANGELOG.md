# Changelog

## [0.3.0](https://github.com/53able/bittern/compare/v0.2.0...v0.3.0) (2026-12-14)


### ⚠ BREAKING CHANGES

* `/api/v2/register`・`login`・`logout` を削除し、`/api/auth` に移しました。起動には環境変数 `BETTER_AUTH_SECRET`（32文字以上）が必要です。初回の起動で DB を移行し、既存のセッションは無効になります。

### 機能

* BETTER_AUTH_SECRET を1コマンドで作り直せるようにする ([#10](https://github.com/53able/bittern/issues/10)) ([c493063](https://github.com/53able/bittern/commit/c493063f7d11f14c34b13d3417097d124a70c95c))
* **web:** 操作 UI を Glass Controls に刷新する ([#6](https://github.com/53able/bittern/issues/6)) ([d49369f](https://github.com/53able/bittern/commit/d49369f8f1a3736e69c24ccd0b6dfec629c9ccc3))
* 認証を better-auth に置き換える ([#7](https://github.com/53able/bittern/issues/7)) ([987530c](https://github.com/53able/bittern/commit/987530cbb42a2a3064bf540d152325fc7fae7212))
* 起動時に作業ディレクトリの .env を読む ([#9](https://github.com/53able/bittern/issues/9)) ([a91fdd1](https://github.com/53able/bittern/commit/a91fdd1ccf792cdd9d5ea55bffa1a8e1ef15a31c))

## [0.2.0](https://github.com/53able/bittern/compare/v0.1.0...v0.2.0) (2026-12-13)


### ⚠ BREAKING CHANGES

* リリースを自動化し、直接起動を node server.mts に変える ([#2](https://github.com/53able/bittern/issues/2))

### 機能

* リリースを自動化し、直接起動を node server.mts に変える ([#2](https://github.com/53able/bittern/issues/2)) ([a08381e](https://github.com/53able/bittern/commit/a08381ea19182296042caf85352fb5b349422b58))
