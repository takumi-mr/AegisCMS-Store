#!/usr/bin/env node
// Releases に置いたカタログ用の情報（`<id>-<version>.json`）を集めて catalog.json を作り、署名する。
//
//   node scripts/catalog.mjs [--out public] [--from-dist dist]
//
// --from-dist を付けると、Releases ではなく release.mjs --dry-run の出力から作る（手元での確認用）。
// 環境変数: CATALOG_SIGNING_KEY（カタログの署名鍵。32 バイトの種の hex）、GH_TOKEN、GITHUB_REPOSITORY
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { privateKeyFromHex, publicKeyHex, signHex } from "./lib.mjs";

const { values: args } = parseArgs({
  options: {
    out: { type: "string", default: "public" },
    "from-dist": { type: "string" },
  },
});
const store = JSON.parse(readFileSync("store.json", "utf8"));
const key = privateKeyFromHex(process.env.CATALOG_SIGNING_KEY);

// カタログの鍵の切り替え（README の「カタログの鍵を替える」）。
// - next_catalog_public_key: 次の鍵の予告。今の鍵で署名したカタログに載せ、各サーバーが記録する
// - previous_catalog_public_key: 新しい鍵に切り替えたあと、前の鍵を載せる（予告を受け取れなかった
//   サーバーに、鍵が替わったことを知らせるため）
const signingPublicKey = publicKeyHex(key);
const rotationKey = (field) => {
  const value = store[field];
  if (value === undefined || value === null || value === "") return undefined;
  const hex = String(value).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hex)) {
    throw new Error(
      `store.json: ${field} must be 32 bytes (64 hex characters)`,
    );
  }
  if (hex === signingPublicKey) {
    throw new Error(
      `store.json: ${field} is the key this catalog is signed with (CATALOG_SIGNING_KEY)`,
    );
  }
  return hex;
};
const nextPublicKey = rotationKey("next_catalog_public_key");
const previousPublicKey = rotationKey("previous_catalog_public_key");

/** 情報の JSON を置いたディレクトリの一覧（再帰しない 1 段の下） */
function infoFilesIn(root) {
  const out = [];
  for (const tag of readdirSync(root)) {
    for (const name of readdirSync(join(root, tag))) {
      if (name.endsWith(".json")) out.push(join(root, tag, name));
    }
  }
  return out;
}

function downloadInfoFiles() {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) throw new Error("GITHUB_REPOSITORY is not set");
  const list = JSON.parse(
    execFileSync(
      "gh",
      [
        "release",
        "list",
        "--repo",
        repo,
        "--limit",
        "1000",
        "--json",
        "tagName,isDraft",
      ],
      { encoding: "utf8" },
    ),
  );
  const root = mkdtempSync(join(tmpdir(), "aegis-store-"));
  for (const { tagName, isDraft } of list) {
    if (isDraft) continue;
    const dir = join(root, tagName);
    mkdirSync(dir);
    execFileSync(
      "gh",
      [
        "release",
        "download",
        tagName,
        "--repo",
        repo,
        "--pattern",
        "*.json",
        "--dir",
        dir,
      ],
      { stdio: "inherit" },
    );
  }
  return root;
}

const root = args["from-dist"] ?? downloadInfoFiles();
const packages = new Map();
for (const file of infoFilesIn(root)) {
  const info = JSON.parse(readFileSync(file, "utf8"));
  const k = `${info.kind}/${info.id}`;
  const entry = packages.get(k) ?? { latest: null, versions: [] };
  entry.versions.push(info);
  packages.set(k, entry);
}
if (!args["from-dist"]) rmSync(root, { recursive: true, force: true });

const semverKey = (v) => v.split(/[-+]/)[0].split(".").map(Number);
const newerFirst = (a, b) => {
  const [x, y] = [semverKey(a.version), semverKey(b.version)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i];
  return 0;
};

const isRecommended = ({ kind, id }) =>
  (store.packages ?? []).some(
    (p) => p.kind === kind && p.id === id && p.recommended === true,
  );

const now = new Date();
const catalog = {
  schema_version: 1,
  // 公開のたびに増える番号（秒）。CMS はこれより小さいカタログを拒否する
  sequence: Math.floor(now.getTime() / 1000),
  generated_at: now.toISOString().replace(/\.\d+Z$/, "Z"),
  expires_at: new Date(now.getTime() + store.expires_days * 86400_000)
    .toISOString()
    .replace(/\.\d+Z$/, "Z"),
  ...(nextPublicKey ? { next_public_key: nextPublicKey } : {}),
  ...(previousPublicKey ? { previous_public_key: previousPublicKey } : {}),
  packages: [...packages.values()]
    .map(({ versions }) => {
      versions.sort(newerFirst);
      const latest = versions[0];
      return {
        id: latest.id,
        kind: latest.kind,
        name: latest.name,
        description: latest.description,
        publisher: latest.publisher,
        ...(latest.license ? { license: latest.license } : {}),
        // store.json の `recommended`。CMS のストアのタブで、おすすめとして先に並ぶ
        ...(isRecommended(latest) ? { recommended: true } : {}),
        versions: versions.map((v) => ({
          version: v.version,
          ...(v.min_aegis_version
            ? { min_aegis_version: v.min_aegis_version }
            : {}),
          capabilities: v.capabilities,
          url: v.url,
          sha256: v.sha256,
          size: v.size,
          public_key: v.public_key,
        })),
      };
    })
    .sort((a, b) => `${a.kind}/${a.id}`.localeCompare(`${b.kind}/${b.id}`)),
};

const body = Buffer.from(JSON.stringify(catalog, null, 2) + "\n");
mkdirSync(args.out, { recursive: true });
writeFileSync(join(args.out, "catalog.json"), body);
writeFileSync(join(args.out, "catalog.json.sig"), signHex(key, body) + "\n");
writeFileSync(join(args.out, ".nojekyll"), "");
console.log(
  `catalog.json: ${catalog.packages.length} package(s), sequence ${catalog.sequence}, expires ${catalog.expires_at}`,
);
