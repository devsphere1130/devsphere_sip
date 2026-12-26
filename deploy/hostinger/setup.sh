#!/usr/bin/env bash
# Prepares a fresh Ubuntu 24.04 server. Run once as root: bash /opt/mns/deploy/hostinger/setup.sh your-domain.com
# Safe to run again, for example to change the domain. It never deletes data.
set -euo pipefail
domain=${1:?Usage: setup.sh your-domain.com}
[[ $domain =~ ^[A-Za-z0-9.-]+$ ]] || { echo 'Give the domain only, without https://' >&2; exit 1; }
[ "$(id -u)" = 0 ] || { echo 'Run this as root.' >&2; exit 1; }
id mns > /dev/null && [ -d /opt/mns/.git ] || { echo 'First create the mns user and clone the project (see docs/deployment.md).' >&2; exit 1; }
here=/opt/mns/deploy/hostinger

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y curl gpg git rsync ufw cron rclone python3-venv postgresql redis-server unattended-upgrades

# Node 22 and Caddy come from their official package sources.
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
echo 'deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main' > /etc/apt/sources.list.d/nodesource.list
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable.gpg
echo 'deb [signed-by=/usr/share/keyrings/caddy-stable.gpg] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main' > /etc/apt/sources.list.d/caddy-stable.list
chmod 644 /usr/share/keyrings/nodesource.gpg /usr/share/keyrings/caddy-stable.gpg
apt-get update
apt-get install -y nodejs caddy

# The mns system user signs in to PostgreSQL through the local socket, so there is no database password to leak.
cd /
sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname = 'mns'" | grep -q 1 || sudo -u postgres createuser mns
sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname = 'mns'" | grep -q 1 || sudo -u postgres createdb --owner=mns mns

install -d -o mns -g mns -m 755 /var/www/mns
install -d -o mns -g mns -m 700 /var/backups/mns /var/lib/mns /var/lib/mns/documents

# Swap keeps a frontend build from running the server out of memory.
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

install -m 644 "$here/mns.service" /etc/systemd/system/mns.service
sed "s/DOMAIN_HERE/$domain/" "$here/Caddyfile" > /etc/caddy/Caddyfile
echo 'mns ALL=(root) NOPASSWD: /usr/bin/systemctl restart mns' > /etc/sudoers.d/mns
chmod 440 /etc/sudoers.d/mns
visudo -cf /etc/sudoers.d/mns
cat > /etc/cron.d/mns <<'CRON'
30 2 * * * mns bash /opt/mns/deploy/hostinger/backup.sh 2>&1 | logger -t mns-backup
0 3 * * * mns cd /opt/mns/backend && grep -q '^DOCUMENT_RETENTION_DAYS=[0-9]' .env && /opt/mns/.venv/bin/python manage.py purge_expired_documents 2>&1 | logger -t mns-purge
CRON

ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

systemctl daemon-reload
systemctl enable mns
systemctl enable --now postgresql redis-server caddy
systemctl reload caddy
echo "Server ready for $domain. Next: fill in /opt/mns/backend/.env, then run deploy.sh as the mns user."
