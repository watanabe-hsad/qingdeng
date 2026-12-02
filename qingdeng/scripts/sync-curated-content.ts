import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, copyFileSync, writeFileSync } from "fs";
import { createHash } from "crypto";
import { join, resolve, dirname } from "path";

const args = process.argv.slice(2);
const targetIndex = args.indexOf("--target");
const targetArg = targetIndex >= 0 ? args[targetIndex + 1] : undefined;
const dryRun = args.includes("--dry-run");

if (!targetArg) {
  console.error("用法：bun scripts/sync-curated-content.ts --target /opt/qingdeng-v2 [--dry-run]");
  process.exit(2);
}

const root = resolve(import.meta.dir, "..");
const sourceCurated = join(root, "data", "curated");
const targetRoot = resolve(targetArg);
const targetCurated = join(targetRoot, "data", "curated");

function sha(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function collectFiles(dir: string, prefix = ""): Array<{ rel: string; abs: string }> {
  if (!existsSync(dir)) return [];
  const out: Array<{ rel: string; abs: string }> = [];
  for (const name of readdirSync(dir).sort()) {
    const abs = join(dir, name);
    const st = statSync(abs);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (st.isDirectory()) out.push(...collectFiles(abs, rel));
    else out.push({ rel, abs });
  }
  return out;
}

const files = collectFiles(sourceCurated);
const handbookData = join(root, "data", "handbook-data.js");
if (existsSync(handbookData)) files.push({ rel: "../handbook-data.js", abs: handbookData });

let changed = 0;
let unchanged = 0;
const manifest: Record<string, { sha256: string; bytes: number }> = {};

for (const file of files) {
  const rel = file.rel;
  if (rel === "../handbook-data.js") {
    const sourceBytes = readFileSync(file.abs);
    const dest = join(targetRoot, "data", "handbook-data.js");
    manifest["handbook-data.js"] = { sha256: sha(sourceBytes.toString("utf8")), bytes: sourceBytes.length };
    let needsCopy = true;
    if (existsSync(dest)) {
      const destBytes = readFileSync(dest);
      needsCopy = sha(destBytes.toString("utf8")) !== sha(sourceBytes.toString("utf8"));
    }
    if (needsCopy) {
      changed++;
      if (!dryRun) {
        mkdirSync(join(targetRoot, "data"), { recursive: true });
        copyFileSync(file.abs, dest);
      }
      console.log(`${dryRun ? "WOULD " : ""}UPDATE handbook-data.js`);
    } else unchanged++;
    continue;
  }

  const sourceBytes = readFileSync(file.abs);
  const hash = sha(sourceBytes.toString("utf8"));
  manifest[rel] = { sha256: hash, bytes: sourceBytes.length };
  const dest = join(targetCurated, rel);
  let needsCopy = true;
  if (existsSync(dest)) {
    const destBytes = readFileSync(dest);
    needsCopy = sha(destBytes.toString("utf8")) !== hash;
  }
  if (needsCopy) {
    changed++;
    if (!dryRun) {
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(file.abs, dest);
    }
    console.log(`${dryRun ? "WOULD " : ""}UPDATE data/curated/${rel}`);
  } else unchanged++;
}

const manifestPath = join(targetCurated, ".manifest.json");
if (!dryRun) {
  mkdirSync(targetCurated, { recursive: true });
  writeFileSync(manifestPath, JSON.stringify({ generatedAt: new Date().toISOString(), files: manifest }, null, 2) + "\n");
}

console.log(`\ncurated sync ${dryRun ? "(dry run)" : "complete"}: ${changed} changed, ${unchanged} unchanged, ${files.length} source files`);
console.log("Never copies app.db, sessions, API keys, or private account state.");
