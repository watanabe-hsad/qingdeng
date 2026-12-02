#!/usr/bin/env bash
set -euo pipefail
umask 077

APP_ROOT="${APP_ROOT:-/opt/qingdeng-v2}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/qingdeng-v2}"
KEEP="${KEEP:-14}"
STAMP="$(date +%Y%m%d-%H%M%S)"
SRC_DB="$APP_ROOT/data/app.db"

mkdir -p "$BACKUP_DIR"
DEST_DB="$BACKUP_DIR/app-${STAMP}.db"

python3 - "$SRC_DB" "$DEST_DB" <<'PY'
from contextlib import closing
from pathlib import Path
import sqlite3, sys

src_uri = Path(sys.argv[1]).resolve().as_uri() + "?mode=ro"
with closing(sqlite3.connect(src_uri, uri=True)) as src:
    with closing(sqlite3.connect(sys.argv[2])) as dest:
        src.backup(dest)
        dest.execute("PRAGMA journal_mode=DELETE")
PY

gzip -f "$DEST_DB"

# Keep most recent $KEEP backups
ls -1t "$BACKUP_DIR"/app-*.db.gz 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
echo "[backup-v2] saved ${DEST_DB}.gz"
