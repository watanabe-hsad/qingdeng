#!/usr/bin/env bun
/**
 * Validates all curated overlays in data/curated/ against the loaded catalogs
 * and prints before/after quality audit stats across all tracks + handbooks.
 */
import { existsSync, readdirSync, readFileSync } from "fs";
import { join } from "path";
import {
  CATALOG,
  detectQuestionDefects,
  getEffectiveQuestionDetail,
  getMergedHandbookBooks,
} from "../server/catalog";
import { CURATED_DIR } from "../server/curated";
import type { TrackId } from "../server/config";

let errors = 0;
let warnings = 0;

function checkBalancedLatex(str: string): boolean {
  // Strip escaped \$
  const cleaned = str.replace(/\\\$/g, "");
  // Check $$ pairs first
  const dd = (cleaned.match(/\$\$/g) || []).length;
  if (dd % 2 !== 0) return false;
  const withoutDd = cleaned.replace(/\$\$/g, "");
  const single = (withoutDd.match(/\$/g) || []).length;
  return single % 2 === 0;
}

console.log("=== 1. CURATED JSON FILE VALIDATION ===");
const files = existsSync(CURATED_DIR)
  ? readdirSync(CURATED_DIR).filter((f) => f.endsWith(".json")).sort()
  : [];
if (files.length === 0) {
  console.log("(no curated overlay files in data/curated — skipping overlay checks)");
}
for (const fname of files) {
  const full = join(CURATED_DIR, fname);
  let parsed: any;
  try {
    parsed = JSON.parse(readFileSync(full, "utf-8"));
  } catch (err) {
    console.error(`[ERROR] Invalid JSON in ${fname}:`, err);
    errors++;
    continue;
  }

  const m = fname.match(/^questions_(953|math|en|pol|cs)(?:_.*)?\.json$/);
  const isPolXb8 = fname === "pol_xb8.json";
  if (!m && !isPolXb8) {
    console.log(`[OK] ${fname} (non-question curated file)`);
    continue;
  }
  const track = (isPolXb8 ? "pol" : m![1]) as TrackId;
  const entries: Array<[string, any]> = Array.isArray(parsed)
    ? parsed.map((item: any) => [String(item?.id || ""), item])
    : Object.entries(parsed as Record<string, any>);
  let fileErrs = 0;
  let fileWarns = 0;

  for (const [qid, ov] of entries) {
    if (ov && (ov as any).hide) {
      // Hidden overlays are applied before validation runs, so tracks whose
      // getDetail() consults the visible byId map may no longer resolve the id.
      const base = CATALOG[track].getDetail(qid);
      if (!base) console.log(`  [OK] ${fname}: hidden questionId ${qid} (removed from catalog)`);
      continue;
    }
    const base = CATALOG[track].getDetail(qid);
    if (!base) {
      console.error(`  [ERROR] ${fname}: unknown questionId ${qid}`);
      fileErrs++;
      continue;
    }
    const eff = getEffectiveQuestionDetail(track, qid);
    if (!eff) {
      console.log(`  [OK] ${fname}: questionId ${qid} is hidden by another overlay (removed from catalog)`);
      continue;
    }
    const defects = detectQuestionDefects(eff);
    if (defects.length > 0) {
      console.warn(`  [WARN] ${fname} -> ${qid} still has defects: ${defects.join(", ")}`);
      fileWarns++;
    }
    if (eff.options && Object.keys(eff.options).length >= 2) {
      const a = (eff.answer || "").trim();
      if (!/^[A-F]+$|^[√×对错]$/.test(a)) {
        console.warn(`  [WARN] ${fname} -> ${qid} non-standard choice answer: "${a}"`);
        fileWarns++;
      }
    }
    if (/【待核】|【待统一删除|待确认/.test(`${eff.stem || ""} ${eff.answer || ""} ${eff.analysis || ""}`)) {
      console.warn(`  [WARN] ${fname} -> ${qid} still contains dirty marker`);
      fileWarns++;
    }
    for (const [field, val] of [
      ["stem", ov.stem],
      ["answer", ov.answer],
      ["analysis", ov.analysis],
      ["hint", ov.hint],
    ] as const) {
      if (typeof val === "string" && val.includes("$") && !checkBalancedLatex(val)) {
        console.warn(`  [WARN] ${fname} -> ${qid}.${field} unbalanced LaTeX $ delimiters`);
        fileWarns++;
      }
    }
  }
  errors += fileErrs;
  warnings += fileWarns;
  console.log(`[${fileErrs ? "FAIL" : "OK"}] ${fname}: ${entries.length} items (errors=${fileErrs}, warnings=${fileWarns})`);
}

console.log("\n=== 2. TRACK QUALITY AUDIT ===");
for (const t of ["953", "math", "en", "pol", "cs"] as TrackId[]) {
  const defectCounts: Record<string, number> = {};
  let total = 0;
  let needsReview = 0;
  let missingImage = 0;
  const priority: Array<{ id: string; defects: string[] }> = [];
  for (const s of CATALOG[t].summaries) {
    const d = getEffectiveQuestionDetail(t, s.id);
    if (!d) continue;
    total++;
    if (d.verificationStatus === "needs_review") needsReview++;
    if (d.missingImage) missingImage++;
    const defects = detectQuestionDefects(d);
    if (defects.length === 0) continue;
    for (const label of defects) defectCounts[label] = (defectCounts[label] || 0) + 1;
    priority.push({ id: s.id, defects });
  }
  priority.sort((a, b) => b.defects.length - a.defects.length || a.id.localeCompare(b.id));
  console.log(`  ${t.padEnd(4)}:`, JSON.stringify({ total, needsReview, missingImage, ...defectCounts }));
  for (const p of priority.slice(0, 10)) console.log(`         - ${p.id}: ${p.defects.join(" / ")}`);
}

console.log("\n=== 3. HANDBOOK SUMMARY ===");
for (const b of getMergedHandbookBooks()) {
  const count = b.chapters.reduce((s, c) => s + c.items.length, 0);
  console.log(`  ${b.id.padEnd(6)} | ${b.name} | chapters=${b.chapters.length} items=${count}`);
}

console.log("\n=== 4. DEEP QUALITY DIAGNOSTICS (ADVISORY) ===");
const verboseDeep = process.argv.includes("--deep");
for (const t of ["953", "math", "en", "pol", "cs"] as TrackId[]) {
  let unbalancedLatex = 0;
  let brokenImages = 0;
  let veryShortAnalysis = 0;
  let duplicateStems = 0;
  const stemSeen = new Map<string, string>();
  const deepSamples: string[] = [];

  for (const s of CATALOG[t].summaries) {
    const d = getEffectiveQuestionDetail(t, s.id);
    if (!d) continue;
    const stemClean = String(d.stem || "").replace(/<[^>]+>/g, "").replace(/\s+/g, "").trim();
    const ansClean = String(d.answer || "").replace(/<[^>]+>/g, "").trim();
    const anaClean = String(d.analysis || "").replace(/<[^>]+>/g, "").trim();

    if (t !== "en") {
      for (const [label, txt] of [
        ["stem", d.stem],
        ["analysis", d.analysis],
      ] as const) {
        if (typeof txt === "string" && txt.includes("$") && !checkBalancedLatex(txt)) {
          unbalancedLatex++;
          if (deepSamples.length < 8) deepSamples.push(`${d.id}.${label}: unbalanced LaTeX`);
          break;
        }
      }
    }
    if (/(?:src=["']\s*["']|asset:\/\/sha256\/)/.test(`${d.stem || ""} ${d.analysis || ""}`)) {
      brokenImages++;
      if (deepSamples.length < 8) deepSamples.push(`${d.id}: unresolved image src`);
    }
    if (d.kind === "subjective" && anaClean.length > 0 && anaClean.length < 12 && ansClean.length < 12) {
      veryShortAnalysis++;
    }
    if (stemClean.length >= 24) {
      const prev = stemSeen.get(stemClean);
      if (prev) {
        duplicateStems++;
        if (verboseDeep && deepSamples.length < 12) deepSamples.push(`${d.id} dup-of ${prev}`);
      } else {
        stemSeen.set(stemClean, d.id);
      }
    }
  }
  console.log(
    `  ${t.padEnd(4)}:`,
    JSON.stringify({ unbalancedLatex, brokenImages, veryShortAnalysis, duplicateStems })
  );
  if (verboseDeep) {
    for (const line of deepSamples) console.log(`         - ${line}`);
  }
}

console.log(`\nValidation complete: errors=${errors}, warnings=${warnings}`);
if (errors > 0) process.exit(1);
