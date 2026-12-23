#!/usr/bin/env bash
# 每日备份 SQLite（在线安全备份）与密钥文件，保留最近 14 天
set -euo pipefail
APP_DIR="${APP_DIR:-/opt/site-cluster}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/site-cluster}"
RETENTION="${RETENTION:-14}"
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"

node -e "
const { DatabaseSync } = require('node:sqlite');
const src = new DatabaseSync('$APP_DIR/data/cluster.db', { readOnly: true });
src.exec(\"VACUUM INTO '$BACKUP_DIR/cluster-$STAMP.db'\");
src.close();
"
tar -czf "$BACKUP_DIR/keys-$STAMP.tar.gz" -C "$APP_DIR/data" .master.key .session.key .admin_password 2>/dev/null || true
find "$BACKUP_DIR" -name 'cluster-*.db' -o -name 'keys-*.tar.gz' | xargs -r ls -t | tail -n +$((RETENTION * 2 + 1)) | xargs -r rm -f
echo "backup done: $STAMP"
