// 署名・ダイジェスト・ZIP の共通処理。AegisCMS 本体（crates/aegis-core/src/package.rs と
// crates/aegis-server/src/store.rs）の検証とバイト単位で一致させる
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
} from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

// 32 バイトの Ed25519 の種を PKCS#8 (DER) にするときの接頭辞
const PKCS8_ED25519_PREFIX = Buffer.from(
  "302e020100300506032b657004220420",
  "hex",
);

/** 秘密鍵（32 バイトの種、または PKCS#8 の DER を hex にしたもの）を読む */
export function privateKeyFromHex(hex) {
  const raw = Buffer.from(String(hex ?? "").trim(), "hex");
  if (raw.length === 32) {
    return createPrivateKey({
      key: Buffer.concat([PKCS8_ED25519_PREFIX, raw]),
      format: "der",
      type: "pkcs8",
    });
  }
  if (raw.length === 0) throw new Error("the private key is empty");
  return createPrivateKey({ key: raw, format: "der", type: "pkcs8" });
}

/** 公開鍵（32 バイト）の hex */
export function publicKeyHex(privateKey) {
  const der = createPublicKey(privateKey).export({
    format: "der",
    type: "spki",
  });
  return der.subarray(der.length - 32).toString("hex");
}

/** 新しい鍵の組（種の hex と公開鍵の hex） */
export function generateKeyHex() {
  const { privateKey } = generateKeyPairSync("ed25519");
  const der = privateKey.export({ format: "der", type: "pkcs8" });
  return {
    seed: der.subarray(der.length - 32).toString("hex"),
    publicKey: publicKeyHex(privateKey),
  };
}

export function signHex(privateKey, data) {
  return sign(null, data, privateKey).toString("hex");
}

export function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

const byPath = (a, b) =>
  Buffer.compare(Buffer.from(a.path), Buffer.from(b.path));

/**
 * `dir` の下のファイルを `{ path, data }`（`/` 区切りの相対パス）で返す。`keep(path)` が偽のものは除く
 */
export function collectFiles(dir, keep) {
  const out = [];
  const walk = (current, prefix) => {
    for (const name of readdirSync(current)) {
      const full = join(current, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      const st = statSync(full);
      if (st.isDirectory()) walk(full, rel);
      else if (st.isFile() && keep(rel))
        out.push({ path: rel, data: readFileSync(full) });
    }
  };
  if (!existsSync(dir)) throw new Error(`${dir} does not exist`);
  walk(dir, "");
  return out.sort(byPath);
}

/** パッケージのダイジェスト（`compute_package_entries_digest` と同じ。`signature.json` は除く） */
export function packageDigest(files) {
  const hash = createHash("sha256");
  for (const file of [...files].sort(byPath)) {
    if (file.path === "signature.json") continue;
    hash.update(file.path);
    hash.update(":");
    hash.update(createHash("sha256").update(file.data).digest());
    hash.update("\n");
  }
  return hash.digest();
}

/** `signature.json` を足したファイルの一覧を返す */
export function signPackage(files, privateKey) {
  const signature = {
    algorithm: "ed25519",
    public_key: publicKeyHex(privateKey),
    signature: signHex(privateKey, packageDigest(files)),
    target: "package",
  };
  const rest = files.filter((f) => f.path !== "signature.json");
  return [
    ...rest,
    {
      path: "signature.json",
      data: Buffer.from(JSON.stringify(signature, null, 2) + "\n"),
    },
  ].sort(byPath);
}

/** ZIP を作る（Deflate。時刻は 1980-01-01 に固定して、同じ中身なら同じバイト列にする） */
export function createZip(files) {
  const DOS_TIME = 0;
  const DOS_DATE = (0 << 9) | (1 << 5) | 1;
  const UTF8_FLAG = 0x0800;
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.path, "utf8");
    const compressed = deflateRawSync(file.data, { level: 9 });
    const crc = crc32(file.data) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(UTF8_FLAG, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + compressed.length;
  }
  const centralDir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralDir, end]);
}

/** 配るファイルの選び方 */
export const INCLUDE = {
  // ソース（Cargo.toml・src/）は配らない
  plugin: (path) =>
    [
      "plugin.manifest.json",
      "plugin.wasm",
      "README.md",
      "README.ja.md",
      "CHANGELOG.md",
    ].includes(path) || path.startsWith("assets/"),
  // 本体の `create_theme_zip` と同じ除外
  theme: (path) =>
    !path.startsWith(".") &&
    !path.includes("/.") &&
    !(path === "samples" || path.startsWith("samples/")) &&
    !(path === "target" || path.startsWith("target/")),
};

/** パッケージのマニフェストから、カタログに載せる情報を取り出す */
export function readManifest(kind, files) {
  const pick = (name) => {
    const file = files.find((f) => f.path === name);
    if (!file) throw new Error(`${name} is missing`);
    return JSON.parse(file.data.toString("utf8"));
  };
  if (kind === "plugin") {
    const m = pick("plugin.manifest.json");
    return {
      id: m.name,
      version: m.version,
      name: m.display_name || m.name,
      description: m.description || "",
      license: m.license,
      min_aegis_version: m.min_aegis_version,
      capabilities: m.capabilities ?? {},
    };
  }
  if (kind === "theme") {
    const m = pick("theme.json");
    return {
      id: m.id,
      version: m.version,
      name: m.name || m.id,
      description: m.description || "",
      license: m.license,
      min_aegis_version: m.min_aegis_version,
      capabilities: m.csp ? { csp: m.csp } : {},
    };
  }
  throw new Error(`unknown kind ${kind}`);
}

/** パッケージ ID の形（本体の `is_valid_plugin_name` と同じ） */
export function isValidId(id) {
  return typeof id === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id);
}

/** 取得元の名前の形（ディレクトリ名に使う） */
const SOURCE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/**
 * store.json の取得元を確かめて返す。`{ name: { repository, ref } }`
 */
export function readSources(store) {
  const sources = store.sources ?? {};
  for (const [name, source] of Object.entries(sources)) {
    if (!SOURCE_NAME.test(name))
      throw new Error(`source name ${JSON.stringify(name)} is invalid`);
    if (!/^[\w.-]+\/[\w.-]+$/.test(source.repository ?? "")) {
      throw new Error(`source ${name}: repository must be "owner/name"`);
    }
    if (!source.ref) throw new Error(`source ${name}: ref is required`);
  }
  for (const pkg of store.packages) {
    const name = pkg.source ?? store.default_source;
    if (!sources[name])
      throw new Error(`${pkg.id}: unknown source ${JSON.stringify(name)}`);
  }
  return sources;
}

/** パッケージの取得元の名前と、取得元の中のパス */
export function packageLocation(store, pkg) {
  const source = pkg.source ?? store.default_source;
  const path =
    pkg.path ?? `${pkg.kind === "plugin" ? "plugins" : "themes"}/${pkg.id}`;
  if (path.split("/").some((part) => part === ".." || part === "")) {
    throw new Error(`${pkg.id}: path ${JSON.stringify(path)} is invalid`);
  }
  return { source, path };
}
