import { Database } from "bun:sqlite";
import { randomBytes } from "crypto";
import { mkdirSync } from "fs";
import { join } from "path";
import { ADMIN_PASSWORD, ADMIN_USER, DATA_DIR, REQUIRE_AUTH } from "./config";
mkdirSync(DATA_DIR, { recursive: true });

export const appDb = new Database(join(DATA_DIR, "app.db"));
appDb.exec("PRAGMA journal_mode = WAL;");
appDb.exec("PRAGMA busy_timeout = 5000;");
appDb.exec("PRAGMA foreign_keys = ON;");

appDb.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    pass_hash TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );


  CREATE TABLE IF NOT EXISTS question_state (
    user_id INTEGER NOT NULL,
    track TEXT NOT NULL,
    question_id TEXT NOT NULL,
    box INTEGER NOT NULL DEFAULT 0,
    due_at INTEGER,
    mastery TEXT NOT NULL DEFAULT 'not_started',
    attempt_count INTEGER NOT NULL DEFAULT 0,
    correct_count INTEGER NOT NULL DEFAULT 0,
    wrong_count INTEGER NOT NULL DEFAULT 0,
    streak INTEGER NOT NULL DEFAULT 0,
    last_answer TEXT,
    last_correct INTEGER,
    last_time_ms INTEGER DEFAULT 0,
    note TEXT DEFAULT '',
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, track, question_id)
  );
  CREATE INDEX IF NOT EXISTS idx_qs_user_track_due ON question_state(user_id, track, due_at);
  CREATE INDEX IF NOT EXISTS idx_qs_user_track_mastery ON question_state(user_id, track, mastery);

  CREATE TABLE IF NOT EXISTS attempt_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    track TEXT NOT NULL,
    question_id TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'adaptive',
    kp_id TEXT,
    kp_name TEXT,
    is_correct INTEGER,
    self_rating TEXT,
    answer_text TEXT,
    time_spent_ms INTEGER DEFAULT 0,
    used_hint INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ae_user_time ON attempt_events(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_ae_user_track_kp ON attempt_events(user_id, track, kp_id);

  CREATE TABLE IF NOT EXISTS knowledge_mastery (
    user_id INTEGER NOT NULL,
    track TEXT NOT NULL,
    kp_id TEXT NOT NULL,
    kp_name TEXT NOT NULL,
    parent_name TEXT DEFAULT '',
    mastery_score REAL NOT NULL DEFAULT 50,
    weakness_score REAL NOT NULL DEFAULT 50,
    attempts INTEGER NOT NULL DEFAULT 0,
    correct INTEGER NOT NULL DEFAULT 0,
    wrong INTEGER NOT NULL DEFAULT 0,
    recent_streak INTEGER NOT NULL DEFAULT 0,
    avg_time_ms INTEGER NOT NULL DEFAULT 0,
    last_practiced_at INTEGER,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, track, kp_id)
  );
  CREATE INDEX IF NOT EXISTS idx_km_user_track_weak ON knowledge_mastery(user_id, track, weakness_score DESC);

  CREATE TABLE IF NOT EXISTS paper_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    track TEXT NOT NULL,
    paper_id TEXT NOT NULL,
    paper_title TEXT NOT NULL,
    answers_json TEXT NOT NULL DEFAULT '{}',
    results_json TEXT NOT NULL DEFAULT '{}',
    score REAL DEFAULT 0,
    total REAL DEFAULT 0,
    correct_count INTEGER DEFAULT 0,
    graded_count INTEGER DEFAULT 0,
    duration_sec INTEGER DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'completed',
    ai_report_id INTEGER,
    started_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_ps_user_track ON paper_sessions(user_id, track, finished_at DESC);

  CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (user_id, name)
  );

  CREATE TABLE IF NOT EXISTS collection_items (
    collection_id INTEGER NOT NULL,
    track TEXT NOT NULL,
    question_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (collection_id, track, question_id),
    FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS question_ink (
    user_id INTEGER NOT NULL,
    track TEXT NOT NULL,
    question_id TEXT NOT NULL,
    scratch_strokes_json TEXT NOT NULL DEFAULT '[]',
    stem_strokes_json TEXT NOT NULL DEFAULT '[]',
    paper_style TEXT NOT NULL DEFAULT 'dot',
    canvas_height INTEGER NOT NULL DEFAULT 560,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, track, question_id)
  );

  CREATE TABLE IF NOT EXISTS handbook_overrides (
    id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL,
    chapter_id TEXT NOT NULL,
    chapter_title TEXT NOT NULL DEFAULT '',
    item_index INTEGER NOT NULL DEFAULT -1,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    is_custom INTEGER NOT NULL DEFAULT 0,
    model_used TEXT DEFAULT '',
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ho_book ON handbook_overrides(book_id, chapter_id);

  CREATE TABLE IF NOT EXISTS handbook_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    book_id TEXT NOT NULL,
    chapter_id TEXT NOT NULL,
    item_title TEXT NOT NULL,
    track TEXT NOT NULL,
    question_id TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    UNIQUE (user_id, book_id, chapter_id, item_title, track, question_id)
  );
  CREATE INDEX IF NOT EXISTS idx_hl_item ON handbook_links(user_id, book_id, chapter_id, item_title);

  CREATE TABLE IF NOT EXISTS ink_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    track TEXT NOT NULL,
    question_id TEXT NOT NULL,
    attempt_id INTEGER,
    kp_id TEXT NOT NULL DEFAULT '',
    kp_name TEXT NOT NULL DEFAULT '',
    stage_label TEXT NOT NULL DEFAULT '',
    strokes_json TEXT NOT NULL DEFAULT '[]',
    stem_strokes_json TEXT NOT NULL DEFAULT '[]',
    image_data_url TEXT NOT NULL DEFAULT '',
    paper_style TEXT NOT NULL DEFAULT 'dot',
    canvas_height INTEGER NOT NULL DEFAULT 520,
    stroke_hash TEXT NOT NULL DEFAULT '',
    is_correct INTEGER,
    error_type TEXT NOT NULL DEFAULT '',
    ai_verdict TEXT NOT NULL DEFAULT '',
    ai_score INTEGER,
    thinking_bottleneck TEXT NOT NULL DEFAULT '',
    ai_feedback_md TEXT NOT NULL DEFAULT '',
    user_reflection TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_is_user_track_time ON ink_snapshots(user_id, track, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_is_user_q ON ink_snapshots(user_id, track, question_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS paper_drafts (
    user_id INTEGER NOT NULL,
    track TEXT NOT NULL,
    paper_id TEXT NOT NULL,
    paper_title TEXT NOT NULL DEFAULT '',
    answers_json TEXT NOT NULL DEFAULT '{}',
    flagged_ids_json TEXT NOT NULL DEFAULT '[]',
    current_index INTEGER NOT NULL DEFAULT 0,
    elapsed_sec INTEGER NOT NULL DEFAULT 0,
    answered_count INTEGER NOT NULL DEFAULT 0,
    total_count INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, track, paper_id)
  );
  CREATE INDEX IF NOT EXISTS idx_pd_user_track ON paper_drafts(user_id, track, updated_at DESC);

  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS english_vocab (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    word TEXT NOT NULL,
    surface TEXT NOT NULL DEFAULT '',
    definition TEXT NOT NULL DEFAULT '',
    context_sentence TEXT NOT NULL DEFAULT '',
    source_label TEXT NOT NULL DEFAULT '',
    question_id TEXT NOT NULL DEFAULT '',
    lookup_count INTEGER NOT NULL DEFAULT 1,
    box INTEGER NOT NULL DEFAULT 0,
    due_at INTEGER NOT NULL,
    mastery TEXT NOT NULL DEFAULT 'learning',
    stability REAL NOT NULL DEFAULT 0,
    difficulty REAL NOT NULL DEFAULT 5,
    reps INTEGER NOT NULL DEFAULT 0,
    lapses INTEGER NOT NULL DEFAULT 0,
    last_review_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(user_id, word)
  );
  CREATE INDEX IF NOT EXISTS idx_ev_user_due ON english_vocab(user_id, due_at);

  CREATE TABLE IF NOT EXISTS user_ai_config (
    user_id INTEGER PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    base_url TEXT NOT NULL DEFAULT '',
    api_key TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    vision_model TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS question_issues (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    track TEXT NOT NULL,
    question_id TEXT NOT NULL,
    issue_type TEXT NOT NULL DEFAULT 'content',
    description TEXT NOT NULL DEFAULT '',
    ai_audit_json TEXT NOT NULL DEFAULT '',
    suggested_patch_json TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open',
    reviewer_note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_qi_status_time ON question_issues(status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_qi_track_q ON question_issues(track, question_id);
`);

// Safe idempotent column migrations for existing databases
function ensureColumn(table: string, column: string, definition: string) {
  const cols = appDb.query(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    appDb.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn("question_state", "stability", "REAL NOT NULL DEFAULT 0");
ensureColumn("question_state", "difficulty", "REAL NOT NULL DEFAULT 5");
ensureColumn("question_state", "reps", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("question_state", "lapses", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("question_state", "last_review_at", "INTEGER");
ensureColumn("question_state", "last_error_type", "TEXT NOT NULL DEFAULT ''");
ensureColumn("attempt_events", "error_type", "TEXT NOT NULL DEFAULT ''");
ensureColumn("users", "show_408_track", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("users", "exam_date", "TEXT NOT NULL DEFAULT ''");
ensureColumn("collections", "share_code", "TEXT NOT NULL DEFAULT ''");
ensureColumn("collections", "description", "TEXT NOT NULL DEFAULT ''");

export function ensureDefaults() {
  const userRow = appDb.query("SELECT id FROM users ORDER BY id LIMIT 1").get() as { id: number } | null;
  if (!userRow) {
    const initialPass = ADMIN_PASSWORD || randomBytes(8).toString("hex");
    const hash = Bun.password.hashSync(initialPass);
    appDb
      .query("INSERT INTO users (name, pass_hash, is_admin, created_at) VALUES (?, ?, 1, ?)")
      .run(ADMIN_USER, hash, Date.now());
    if (REQUIRE_AUTH && !ADMIN_PASSWORD) {
      console.log(`[qingdeng] Initialized admin "${ADMIN_USER}" with generated password: ${initialPass}`);
    }
  }
  // Ensure default bookmark collection exists for user 1
  const u1 = appDb.query("SELECT id FROM users ORDER BY id LIMIT 1").get() as { id: number };
  if (u1) {
    appDb
      .query("INSERT OR IGNORE INTO collections (user_id, name, created_at) VALUES (?, ?, ?)")
      .run(u1.id, "重点收藏", Date.now());
    appDb
      .query("INSERT OR IGNORE INTO collections (user_id, name, created_at) VALUES (?, ?, ?)")
      .run(u1.id, "高频易错", Date.now());
  }
}

ensureDefaults();

// One-time idempotent cleanup: retire the AI tutor / smart-paper / variant / sprint feature set.
// Every step is safe to re-run; the marker is only written once all steps succeeded.
(function runWikiCleanupMigration() {
  const KEY = "wiki_cleanup_remove_ai_smart_sprint_v1";
  const done = appDb.query("SELECT value FROM app_meta WHERE key = ?").get(KEY) as { value: string } | null;
  if (done) return;

  const tableExists = (name: string) =>
    Boolean(appDb.query("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
  const columnExists = (table: string, column: string) =>
    (appDb.query(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some(
      (c) => c.name === column
    );

  let failed = false;
  const step = (label: string, fn: () => void) => {
    try {
      fn();
    } catch (err) {
      failed = true;
      console.warn(`[migration] ${KEY} step "${label}" failed:`, err);
    }
  };

  step("rename used_ai_hint", () => {
    if (tableExists("attempt_events") && columnExists("attempt_events", "used_ai_hint")) {
      appDb.exec("ALTER TABLE attempt_events RENAME COLUMN used_ai_hint TO used_hint");
    }
  });
  ensureColumn("attempt_events", "used_hint", "INTEGER NOT NULL DEFAULT 0");

  step("drop retired tables", () => {
    for (const tbl of [
      "custom_papers",
      "ai_reports",
      "ai_threads",
      "ai_settings",
      "variants",
      "variant_seen",
      "sprint_daily_logs",
      "sprint_day_flags",
      "question_overrides",
    ]) {
      if (tableExists(tbl)) appDb.exec(`DROP TABLE IF EXISTS "${tbl}"`);
    }
  });

  step("purge smart papers", () => {
    if (tableExists("paper_drafts")) {
      appDb.query("DELETE FROM paper_drafts WHERE paper_id LIKE 'smart:%'").run();
    }
    if (tableExists("paper_sessions")) {
      appDb.query("DELETE FROM paper_sessions WHERE paper_id LIKE 'smart:%'").run();
    }
  });

  step("clear AI diagnoses", () => {
    if (tableExists("knowledge_mastery") && columnExists("knowledge_mastery", "ai_diagnosis")) {
      appDb.query("UPDATE knowledge_mastery SET ai_diagnosis = ''").run();
    }
  });

  if (!failed) {
    appDb
      .query("INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)")
      .run(KEY, JSON.stringify({ ok: true, at: Date.now() }), Date.now());
  }
})();
