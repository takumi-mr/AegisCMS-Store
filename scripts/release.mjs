#!/usr/bin/env node
// store.json のパッケージを、取得元（sources）のチェックアウトから ZIP にして署名し、まだ無いバージョンの
// GitHub Release を作る。タグは `<id>-v<version>`、アセットは ZIP と、カタログ用の情報（`.json`）。
//
//   node scripts/release.mjs [--sources sources] [--source core=../AegisCMS] [--out dist] [--dry-run]
//
// 取得元は `<--sources>/<名前>/` から読む（fetch-sources.mjs が取り出す）。`--source 名前=パス` で
// 個別に手元のディレクトリを指定できる（手元での確認用）。
// 環境変数: PACKAGE_SIGNING_KEY（ZIP の署名鍵。32 バイトの種の hex）、GH_TOKEN（--dry-run 以外）、
// GITHUB_REPOSITORY（Release を作るリポジトリ。既定は git の origin）
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  collectFiles,
  createZip,
  INCLUDE,
  isValidId,
  packageLocation,
  privateKeyFromHex,
  publicKeyHex,
  readManifest,
  readSources,
  sha256Hex,
  signPackage,
} from "./lib.mjs";

const { values: args } = parseArgs({
  options: {
    sources: { type: "string", default: "sources" },
    source: { type: "string", multiple: true, default: [] },
    out: { type: "string", default: "dist" },
    "dry-run": { type: "boolean", default: false },
  },
});
const dryRun = args["dry-run"];
const store = JSON.parse(readFileSync("store.json", "utf8"));
const key = privateKeyFromHex(process.env.PACKAGE_SIGNING_KEY);
const repo = process.env.GITHUB_REPOSITORY || originRepo();
const sources = readSources(store);
const sourceDirs = Object.fromEntries(
  Object.keys(sources).map((name) => [name, join(args.sources, name)]),
);
for (const override of args.source) {
  const [name, dir] = override.split(/=(.*)/s);
  if (!sources[name] || !dir)
    throw new Error(`--source ${override}: unknown source`);
  sourceDirs[name] = dir;
}

function originRepo() {
  const url = execFileSync("git", ["remote", "get-url", "origin"], {
    encoding: "utf8",
  }).trim();
  const m = url.match(/github\.com[:/](.+?)(\.git)?$/);
  if (!m) throw new Error(`cannot read the repository from ${url}`);
  return m[1];
}

function releaseExists(tag) {
  try {
    execFileSync("gh", ["release", "view", tag, "--repo", repo], {
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
let created = 0;
// 先に全パッケージを読んで確かめる。誤りがあれば Release を 1 つも作らずに止める
const prepared = store.packages.map((pkg) => {
  const location = packageLocation(store, pkg);
  const dir = join(sourceDirs[location.source], location.path);
  const files = collectFiles(dir, INCLUDE[pkg.kind]);
  const meta = readManifest(pkg.kind, files);
  if (!isValidId(pkg.id) || meta.id !== pkg.id) {
    throw new Error(
      `${dir}: the manifest id ${JSON.stringify(meta.id)} must equal ${pkg.id}`,
    );
  }
  if (!SEMVER.test(meta.version ?? "")) {
    throw new Error(
      `${pkg.id}: version ${JSON.stringify(meta.version)} is not semver`,
    );
  }
  return { pkg, files, meta, location };
});

for (const { pkg, files, meta, location } of prepared) {
  const tag = `${pkg.id}-v${meta.version}`;
  if (!dryRun && releaseExists(tag)) {
    console.log(`= ${tag} (already released)`);
    continue;
  }

  const zip = createZip(signPackage(files, key));
  const zipName = `${pkg.id}-${meta.version}.zip`;
  const info = {
    kind: pkg.kind,
    id: pkg.id,
    version: meta.version,
    name: meta.name,
    description: meta.description,
    publisher: pkg.publisher ?? store.publisher,
    ...((pkg.license ?? meta.license)
      ? { license: pkg.license ?? meta.license }
      : {}),
    ...(meta.min_aegis_version
      ? { min_aegis_version: meta.min_aegis_version }
      : {}),
    capabilities: meta.capabilities,
    url: `https://github.com/${repo}/releases/download/${tag}/${zipName}`,
    sha256: sha256Hex(zip),
    size: zip.length,
    public_key: publicKeyHex(key),
    source: { ...sources[location.source], path: location.path },
  };
  const outDir = join(args.out, tag);
  mkdirSync(outDir, { recursive: true });
  const zipPath = join(outDir, zipName);
  const infoPath = join(outDir, `${pkg.id}-${meta.version}.json`);
  writeFileSync(zipPath, zip);
  writeFileSync(infoPath, JSON.stringify(info, null, 2) + "\n");

  if (dryRun) {
    console.log(`+ ${tag} (dry run: ${zipPath})`);
    continue;
  }
  execFileSync(
    "gh",
    [
      "release",
      "create",
      tag,
      zipPath,
      infoPath,
      "--repo",
      repo,
      "--title",
      `${meta.name} ${meta.version}`,
      "--notes",
      `${pkg.kind} ${pkg.id} ${meta.version}, built from ${sources[location.source].repository}@${sources[location.source].ref} (${location.path}).`,
    ],
    { stdio: "inherit" },
  );
  created += 1;
  console.log(`+ ${tag}`);
}
console.log(`${created} release(s) created`);
