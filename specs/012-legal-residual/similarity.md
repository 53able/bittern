# T1 類似度チェック（R1）

隔離したエージェント（別モデル、Haru の実装に関与していない新しいセッション）が実施した。上流のコードと文字列は報告に含めていない。実装側は上流の clone を開いていない。clone と作業ディレクトリは調査後に削除済み。

- 実施日: 2026-12-13
- 上流: https://github.com/go-vikunja/vikunja tag v2.8.0（commit 6e788bf87cebe50e2b8d034b213fcf94ae5449ee）
- Haru の対象: `src/`（.ts・.tsx）、`public/`（.css・.html）、`server.mjs`、`schedule.mjs`、`scripts/build.mjs`（52ファイル）
- 上流の対象: `frontend/src` の .ts（531）、.vue（241、`<script>` は .ts に抽出）、.scss・.css（25）、`i18n/lang/en.json`・`ja-JP.json`。Go のバックエンドは対象外
- ツール: jscpd 4.3.0、Node.js 26.13.1、TypeScript コンパイラ API による文字列抽出、簡易 CSS パーサ
- しきい値: jscpd 50トークン・5行以上、文字列は20文字以上の完全一致、CSS は連続5宣言

## 結果

| 区分 | しきい値を超える一致 |
| --- | --- |
| jscpd（コードの複製） | 0 |
| CSS | 0 |
| 文字列リテラル | 11（すべて機能上の値。下表） |
| 参考: API 経路名 | 13件中9件が一致（互換に必須の名前） |

| Haru の位置 | 値の種類 |
| --- | --- |
| src/boards/views.ts:13、src/details/labels.ts:39、src/details/notifications.ts:52、src/server/task-input.ts:8、src/tasks/schedule.ts:4 | API が「日付なし」に使う Go のゼロ時刻 `0001-01-01T00:00:00Z` |
| src/boards/views.ts:261、:268 | API の項目名 `bucket_configuration_mode`、`bucket_configuration` |
| src/details/attachments.ts:33、:127、src/web/attachment-preview.tsx:14 | 標準の MIME タイプ `application/octet-stream` |
| src/server/middleware.ts:32 | 一般的な HTTP エラー文 `Internal server error` |

## 限界

- 名前の付け替えや言い換え、構造だけをまねた実装は検出できない。Haru は React、上流は Vue で、フレームワーク間の写しは構文に現れにくい。
- Go のバックエンドとは機械比較していない。
- 文字列は完全一致のみ。locale は英語と日本語だけ。CSS は同じブロック内の連続一致だけ。
- 画面の構成やレイアウトの類似は対象外。

## 利用者の判断（2026-12-13）

一致した文字列11件は、互換に必要な機能上の値（日付なしを表す値、API の項目名、標準の MIME タイプ、一般的なエラー文）として許容する。創作的な表現の一致は0件。
