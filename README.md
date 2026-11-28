# AegisCMS Store

AegisCMS の公式プラグイン・テーマを配るリポジトリです。設計は AegisCMS の [docs/store.ja.md](https://github.com/takumi-mr/AegisCMS/blob/main/docs/store.ja.md)。

- **パッケージの正本は取得元のリポジトリ**（`store.json` の `sources`。AegisCMS 本体と、本体から移した公式プラグインの AegisCMS-Plugin）。このリポジトリは、どのパッケージをどの取得元のどのタグから配るか（`store.json`）と、配るためのスクリプトだけを持つ。
- **ZIP**: GitHub Releases（タグは `<id>-v<version>`）。アセットは ZIP と、カタログ用の情報 `<id>-<version>.json`。一度出したバージョンは差し替えない。
- **カタログ**: GitHub Pages の `catalog.json` と `catalog.json.sig`。

```text
https://takumi-mr.github.io/AegisCMS-Store/catalog.json
https://takumi-mr.github.io/AegisCMS-Store/catalog.json.sig
```

## 初回の準備

1. 鍵を作る（カタログ用と ZIP 用の 2 組）。秘密鍵は表示されるだけで、どこにも保存されない。

   ```bash
   node scripts/keygen.mjs
   ```

2. GitHub の **Settings › Secrets and variables › Actions** に `CATALOG_SIGNING_KEY` と `PACKAGE_SIGNING_KEY` を登録する（表示された `secret ... =` の値）。手元の控えは安全な場所（パスワードマネージャーなど）に置く。カタログの鍵の控えは必ず残す（下記）。
3. **Settings › Pages** の Source を **GitHub Actions** にする。
4. **Actions** の **Publish** を手動で実行する（または main に push する）。
5. AegisCMS 側は `[store] enabled = true` だけで、このカタログを読む（URL と公開鍵は本体の `crates/aegis-server/src/store.rs` の `OFFICIAL_CATALOG_*` に組み込み済み）。

カタログの鍵を替えると、新しい公開鍵を組み込んだ版の AegisCMS でしか読めなくなる。`CATALOG_SIGNING_KEY` の秘密鍵は、secret とは別にパスワードマネージャーなどに控えておく。

## 新しいバージョンを配る

1. AegisCMS 本体でプラグイン・テーマのバージョン（`plugin.manifest.json` / `theme.json` の `version`）を上げてリリースする。
2. `store.json` の `sources.<取得元>.ref` をそのタグに変えて main に push する。

ワークフローが、まだ Release の無いバージョンだけを ZIP にして Release を作り、カタログを出し直します。前のバージョンもカタログに残ります。パッケージを足すときは `store.json` の `packages` に `{ "kind": "plugin" | "theme", "id": "..." }` を足します（`publisher`・`license` を個別に上書きもできる）。

## store.json

```json
{
  "sources": {
    "core": { "repository": "takumi-mr/AegisCMS", "ref": "v0.12.0" },
    "plugins": {
      "repository": "takumi-mr/AegisCMS-Plugin",
      "ref": "v2026.11.28"
    }
  },
  "default_source": "core",
  "packages": [
    { "kind": "plugin", "id": "official-blocks" },
    { "kind": "plugin", "id": "official-ads", "source": "plugins" },
    {
      "kind": "theme",
      "id": "roastery",
      "source": "plugins",
      "path": "themes/roastery"
    }
  ]
}
```

- `sources`: 取得元。公開リポジトリと、取り出すタグ（またはブランチ）。ワークフローが `sources/<名前>/` に取り出す。
- `source`: パッケージの取得元（省略時は `default_source`）。
- `path`: 取得元の中の場所（省略時は `plugins/<id>` か `themes/<id>`）。
- `recommended`: `true` にすると、カタログに `recommended: true` が付き、CMS のストアのタブで「おすすめ」として先に並ぶ（新しいサイトには何も有効になっていないので、まず入れるものを示す）。
- パッケージを別の取得元に移しても、ID とバージョンが同じなら出し済みの Release はそのまま使われる。移したあとは、バージョンを上げてから出す。

カタログは毎週月曜にも出し直し、`expires_at`（既定 90 日後。`store.json` の `expires_days`）を延ばします。ワークフローが 90 日止まると、CMS はカタログを期限切れとして拒否します。

## 手元での確認

使い捨ての鍵で、Release を作らずに ZIP とカタログを作れます。

```bash
node scripts/keygen.mjs   # 表示された種を下の 2 つに入れる
PACKAGE_SIGNING_KEY=<種> node scripts/release.mjs --source core=../AegisCMS --out dist --dry-run
CATALOG_SIGNING_KEY=<種> node scripts/catalog.mjs --from-dist dist --out public
```

## 配るファイル

- プラグイン: `plugin.manifest.json`・`plugin.wasm`・`README.md`・`README.ja.md`・`CHANGELOG.md`・`assets/`。ソース（`Cargo.toml`・`src/`）は入れない。
- テーマ: ディレクトリの全体（`.` で始まるもの・`samples/`・`target/` を除く。本体の Theme Builder の書き出しと同じ）。
- どちらも ZIP の直下に `signature.json`（ZIP 用の鍵による Ed25519 署名）を入れる。

## カタログの鍵を替える

本体はカタログの公開鍵を組み込んでいる（`OFFICIAL_CATALOG_PUBLIC_KEY`）。計画して替えるときは、出し済みのサーバーが新しい鍵を知るよう、先に予告する（本体の [docs/store.ja.md の 5](https://github.com/takumi-mr/AegisCMS/blob/main/docs/store.ja.md#5-鍵の管理)）。

1. `node scripts/keygen.mjs` で新しい鍵を作る。種は、まだ secret に入れずに控える。
2. `store.json` に `"next_catalog_public_key": "<新しい公開鍵>"` を書き、今の鍵のままカタログを出す（予告）。受け入れたサーバーは、新しい鍵も信頼するようになる。
3. 同時に、本体の `OFFICIAL_CATALOG_PUBLIC_KEY` を新しい鍵にした版を出す（予告を受け取らないまま更新したサーバーのため）。
4. 予告を長めに出し続ける（目安は `expires_days` 以上。管理者が Admin Studio を開いたときにしかカタログを取らないので、開かれないサイトには届かない）。
5. 切り替える: `CATALOG_SIGNING_KEY` を新しい種にし、`store.json` から `next_catalog_public_key` を消して `"previous_catalog_public_key": "<前の公開鍵>"` を書く。
6. 予告を受け取れなかったサーバーは、カタログを断り、管理画面とログに「新しい鍵に切り替わった（AegisCMS を更新するか、`[[store.catalogs]]` に新しい公開鍵を書く）」と出る。鍵の値はカタログから読まないので、ここ（README）と本体のリリースノートで新しい公開鍵を知らせる。

予告をやめる（切り替えを取りやめる）ときは、`next_catalog_public_key` を消して出し直す。受け入れたサーバーは記録を消す。

ZIP の鍵は、カタログに版ごとに書くので予告は要らない。ただし、古い鍵で署名した版をカタログから消さない（本体は、インストール済みのものの鍵がカタログのそのパッケージのどれかの版に載っているときだけ更新を知らせる）。カタログは Releases に出した全部の版から作るので、Release を消さなければ残る。

## 鍵が漏れたら

予告は、計画して替えるときにしか使えない（漏れた鍵でも予告を出せてしまう）。本体は、組み込みの鍵が替わると古い予告を捨てるので、漏れたときは本体の更新で替える。

1. `node scripts/keygen.mjs` で作り直し、secret を差し替える。
2. カタログの鍵なら、本体の `OFFICIAL_CATALOG_PUBLIC_KEY` を新しい公開鍵に変えてリリースする（それまで各サイトは `[[store.catalogs]]` に新しい公開鍵を書けば読める）。
3. ZIP の鍵なら、漏れた鍵で署名した Release を消し、バージョンを上げて出し直す（カタログの `public_key` は新しい鍵になる）。
