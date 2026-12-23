#!/usr/bin/env bash
# Ubuntu 22.04/24.04 一键部署脚本（在 VPS 上以 root 执行）
set -euo pipefail
APP_DIR="${APP_DIR:-/opt/site-cluster}"
DOMAIN="${CLUSTER_DOMAIN:?请设置 CLUSTER_DOMAIN，例如 CLUSTER_DOMAIN=cluster.example.com bash deploy/setup.sh}"

command -v node >/dev/null || { echo "请先安装 Node.js 22+"; exit 1; }
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 22 ] || { echo "需要 Node.js 22+，当前 $(node -v)"; exit 1; }

mkdir -p "$APP_DIR"
cp -r server public scripts deploy package.json README.md "$APP_DIR/"
mkdir -p "$APP_DIR/data"

if [ ! -f "$APP_DIR/.env" ]; then
  cat > "$APP_DIR/.env" <<EOF
CLUSTER_MASTER_KEY=$(openssl rand -hex 32)
CLUSTER_SESSION_SECRET=$(openssl rand -hex 48)
CLUSTER_ADMIN_PASSWORD=$(openssl rand -base64 12)
CLUSTER_WORKERS=3
EOF
  chmod 600 "$APP_DIR/.env"
  echo "已生成初始配置：$APP_DIR/.env（请立即查看并修改管理员密码）"
fi

cp "$APP_DIR/deploy/cluster.service" /etc/systemd/system/cluster.service
sed -i "s#/opt/site-cluster#$APP_DIR#g" /etc/systemd/system/cluster.service
systemctl daemon-reload
systemctl enable --now cluster

if command -v caddy >/dev/null; then
  sed "s#{\$CLUSTER_DOMAIN}#$DOMAIN#" "$APP_DIR/deploy/Caddyfile" > /etc/caddy/Caddyfile
  systemctl reload caddy || systemctl enable --now caddy
else
  echo "未检测到 Caddy，请安装后使用 deploy/Caddyfile 配置 HTTPS 反代"
fi

cp "$APP_DIR/deploy/backup.sh" /etc/cron.daily/site-cluster-backup 2>/dev/null || true
chmod +x /etc/cron.daily/site-cluster-backup 2>/dev/null || true

echo "部署完成。管理员密码见 $APP_DIR/.env，访问 https://$DOMAIN"
