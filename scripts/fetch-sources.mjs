#!/usr/bin/env node
// store.json の取得元（sources）を、指定したタグ・ブランチで `<--out>/<名前>/` に取り出す。
//
//   node scripts/fetch-sources.mjs [--out sources]
//
// 公開リポジトリを前提にする（認証なしの https で clone する）
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { readSources } from "./lib.mjs";

const { values: args } = parseArgs({
  options: { out: { type: "string", default: "sources" } },
});
const store = JSON.parse(readFileSync("store.json", "utf8"));
for (const [name, { repository, ref }] of Object.entries(readSources(store))) {
  const dir = join(args.out, name);
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  execFileSync(
    "git",
    [
      "-c",
      "advice.detachedHead=false",
      "clone",
      "--quiet",
      "--depth",
      "1",
      "--branch",
      ref,
      `https://github.com/${repository}.git`,
      dir,
    ],
    { stdio: "inherit" },
  );
  console.log(`${name}: ${repository}@${ref}`);
}
