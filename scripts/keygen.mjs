#!/usr/bin/env node
// 署名鍵を作る。秘密鍵（種）は GitHub の Actions secret に入れ、ファイルやリポジトリには残さない。
//
//   node scripts/keygen.mjs
import { generateKeyHex } from "./lib.mjs";

for (const [label, secret] of [
  ["カタログの鍵", "CATALOG_SIGNING_KEY"],
  ["ZIP の鍵", "PACKAGE_SIGNING_KEY"],
]) {
  const { seed, publicKey } = generateKeyHex();
  console.log(`# ${label}`);
  console.log(`secret ${secret} = ${seed}`);
  console.log(`public key       = ${publicKey}`);
  console.log("");
}
console.log(
  "カタログの公開鍵は AegisCMS の [[store.catalogs]].public_key に書く。",
);
