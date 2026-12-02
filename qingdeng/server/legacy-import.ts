import { Database } from "bun:sqlite";
import { existsSync, readdirSync, readFileSync } from "fs";
import { join } from "path";
import { QINGDENG_DATA, type TrackId } from "./config";
import { appDb } from "./db";
import { CATALOG } from "./catalog";
import { boxFromLegacy, dueForBox, masteryOfBox } from "./srs";
import { rebuildTrackKnowledgeMastery } from "./adaptive";

export interface LegacySourceInfo {
  available: boolean;
  files: Array<{
    name: string;
    totalRecords: number;
    byTrack: Record<TrackId, number>;
  }>;
  progressDbRows: number;
}

function mapLegacyRecordTrack(bucket: string, qid: string): TrackId | null {
  if (bucket === "cs") return CATALOG.cs.byId.has(qid) ? "cs" : null;
  if (bucket === "math") return CATALOG.math.byId.has(qid) ? "math" : null;
  if (bucket === "en") return CATALOG.en.byId.has(qid) ? "en" : null;
  if (bucket === "crypto" || bucket === "953") {
    return CATALOG["953"].byId.has(qid) ? "953" : null;
  }
  return null;
}

export function inspectLegacyProgress(): LegacySourceInfo {
  const progDir = join(QINGDENG_DATA, "progress");
  const files: LegacySourceInfo["files"] = [];

  if (existsSync(progDir)) {
    for (const f of readdirSync(progDir).sort()) {
      if (!/^u\d+\.json$/.test(f)) continue;
      try {
        const raw = JSON.parse(readFileSync(join(progDir, f), "utf8")) as Record<string, Record<string, unknown>>;
        const byTrack: Record<TrackId, number> = { cs: 0, "953": 0, math: 0, en: 0, pol: 0 };
        let total = 0;
        for (const bucket of ["cs", "math", "crypto", "953", "en"]) {
          const map = raw[bucket];
          if (!map || typeof map !== "object") continue;
          for (const qid of Object.keys(map)) {
            const t = mapLegacyRecordTrack(bucket, qid);
            if (t) {
              byTrack[t]++;
              total++;
            }
          }
        }
        files.push({ name: f, totalRecords: total, byTrack });
      } catch {}
    }
  }

  let progressDbRows = 0;
  const progDbPath = join(QINGDENG_DATA, "progress.db");
  if (existsSync(progDbPath)) {
    try {
      const legacyDb = new Database(progDbPath, { readonly: true });
      const row = legacyDb.query("SELECT COUNT(*) AS c FROM progress").get() as { c: number } | null;
      progressDbRows = row?.c || 0;
      legacyDb.close();
    } catch {}
  }

  return {
    available: files.some((f) => f.totalRecords > 0) || progressDbRows > 0,
    files,
    progressDbRows,
  };
}

export function importLegacyProgress(userId: number, fileName = "u1.json"): {
  imported: number;
  byTrack: Record<TrackId, number>;
} {
  const byTrack: Record<TrackId, number> = { cs: 0, "953": 0, math: 0, en: 0, pol: 0 };
  let imported = 0;
  const now = Date.now();

  const upsert = appDb.query(
    `INSERT INTO question_state
     (user_id, track, question_id, box, due_at, mastery, attempt_count, correct_count, wrong_count, streak, last_answer, last_correct, last_time_ms, note, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT(user_id, track, question_id) DO UPDATE SET
       box = MAX(question_state.box, excluded.box),
       due_at = COALESCE(excluded.due_at, question_state.due_at),
       mastery = CASE WHEN excluded.attempt_count >= question_state.attempt_count THEN excluded.mastery ELSE question_state.mastery END,
       attempt_count = MAX(question_state.attempt_count, excluded.attempt_count),
       correct_count = MAX(question_state.correct_count, excluded.correct_count),
       wrong_count = MAX(question_state.wrong_count, excluded.wrong_count),
       note = CASE WHEN length(excluded.note) > length(question_state.note) THEN excluded.note ELSE question_state.note END,
       updated_at = MAX(question_state.updated_at, excluded.updated_at)`
  );

  appDb.transaction(() => {
    // 1) Import from JSON file
    const filePath = join(QINGDENG_DATA, "progress", fileName);
    if (existsSync(filePath)) {
      const raw = JSON.parse(readFileSync(filePath, "utf8")) as Record<string, Record<string, Record<string, unknown>>>;
      for (const bucket of ["cs", "math", "crypto", "953", "en"]) {
        const map = raw[bucket];
        if (!map || typeof map !== "object") continue;
        for (const [qid, rec] of Object.entries(map)) {
          const track = mapLegacyRecordTrack(bucket, qid);
          if (!track || !rec || typeof rec !== "object") continue;
          const attempts = Number(rec.attempts || (rec.answered ? 1 : 0));
          const correct = Number(rec.correct || 0);
          const wrong = Number(rec.wrong || 0);
          if (attempts === 0 && !rec.mastery && !rec.note) continue;

          const box =
            rec.box != null && rec.box !== ""
              ? Math.max(0, Math.min(5, Number(rec.box) || 0))
              : boxFromLegacy(rec.mastery);
          const updatedAt = Number(rec.updated_at) || now;
          const dueAt =
            rec.due != null && Number.isFinite(Number(rec.due))
              ? Number(rec.due)
              : box > 0
                ? dueForBox(box, updatedAt)
                : null;
          const mastery = masteryOfBox(box);
          const lastOk = rec.last_ok === true ? 1 : rec.last_ok === false ? 0 : null;
          const note = typeof rec.note === "string" ? rec.note : "";

          upsert.run(
            userId,
            track,
            qid,
            box,
            dueAt,
            mastery,
            attempts,
            correct,
            wrong,
            lastOk === 1 ? 1 : 0,
            typeof rec.selected === "string" ? rec.selected : null,
            lastOk,
            note,
            updatedAt
          );
          byTrack[track]++;
          imported++;
        }
      }
    }

    // 2) Import 408 progress.db rows if present
    const progDbPath = join(QINGDENG_DATA, "progress.db");
    if (existsSync(progDbPath)) {
      try {
        const legacyDb = new Database(progDbPath, { readonly: true });
        const rows = legacyDb
          .query(
            `SELECT question_id, selected, is_correct, mastery, attempt_count, correct_count, last_submit_at, note, box, due_at
             FROM progress WHERE user_id = 1`
          )
          .all() as Array<{
          question_id: number;
          selected: string | null;
          is_correct: number | null;
          mastery: number | null;
          attempt_count: number | null;
          correct_count: number | null;
          last_submit_at: string | null;
          note: string | null;
          box?: number | null;
          due_at?: string | null;
        }>;
        for (const r of rows) {
          const qid = String(r.question_id);
          if (!CATALOG.cs.byId.has(qid)) continue;
          const attempts = Number(r.attempt_count || 0);
          const correct = Number(r.correct_count || 0);
          const wrong = Math.max(0, attempts - correct);
          const box = r.box != null ? Math.max(0, Math.min(5, Number(r.box))) : boxFromLegacy(r.mastery);
          const updatedAt = r.last_submit_at ? Date.parse(r.last_submit_at) || now : now;
          const dueAt = r.due_at ? Date.parse(r.due_at) || null : box > 0 ? dueForBox(box, updatedAt) : null;
          upsert.run(
            userId,
            "cs",
            qid,
            box,
            dueAt,
            masteryOfBox(box),
            attempts,
            correct,
            wrong,
            r.is_correct === 1 ? 1 : 0,
            r.selected,
            r.is_correct,
            r.note || "",
            updatedAt
          );
          byTrack.cs++;
          imported++;
        }
        legacyDb.close();
      } catch {}
    }
  })();

  // Recalculate knowledge mastery for all primary tracks
  for (const t of ["cs", "953", "math", "en", "pol"] as TrackId[]) {
    rebuildTrackKnowledgeMastery(userId, t);
  }

  return { imported, byTrack };
}
