#!/usr/bin/env bash

# Releases a commit as the mns user.
# Usage: deploy.sh [commit]
# Without a commit, releases the latest origin/main.

set -euo pipefail

[ "$(id -un)" = mns ] || {
    echo 'Run this as the mns user.' >&2
    exit 1
}

cd /opt/mns

# Prevent simultaneous deployments
exec 9> /var/lib/mns/deploy.lock
flock -n 9 || {
    echo 'Another deployment is running.' >&2
    exit 1
}

# Verify production environment configuration
[ -f backend/.env ] || {
    echo 'backend/.env is missing.' >&2
    exit 1
}

chmod 600 backend/.env

# Verify Python virtual environment
[ -x .venv/bin/python ] || {
    echo 'Production Python virtual environment is missing.' >&2
    exit 1
}

# Ensure Python 3.13 compatibility
.venv/bin/python -c \
'import sys; sys.exit(0 if sys.version_info[:2] == (3, 13) else 1)' || {
    echo 'Python 3.13 is required.' >&2
    exit 1
}

echo "Python version: $(.venv/bin/python --version)"

# Download latest project code
git fetch --prune origin
git checkout --quiet --detach "${1:-origin/main}"

echo "Releasing $(git log -1 --format='%h %s')"

# Install backend dependencies
.venv/bin/python -m pip install \
    --quiet \
    -r backend/requirements.txt \
    'gunicorn>=23,<24'

# Install frontend dependencies and build React
(
    cd frontend
    npm ci --no-audit --no-fund
    VITE_API_BASE_URL=/api npm run build
)

# Backup database and documents
bash deploy/hostinger/backup.sh

# Apply Django database migrations
(
    cd backend
    ../.venv/bin/python manage.py migrate --noinput
    ../.venv/bin/python manage.py collectstatic --noinput
)

# Restart Django production service
sudo /usr/bin/systemctl restart mns

# Verify backend health
host=$(sed -n 's/^DJANGO_ALLOWED_HOSTS=\([^,[:space:]]*\).*/\1/p' backend/.env)

curl -fsS \
    --retry 15 \
    --retry-delay 1 \
    --retry-all-errors \
    --max-time 5 \
    -o /dev/null \
    -H "Host: $host" \
    -H 'X-Forwarded-Proto: https' \
    http://127.0.0.1:8000/api/health/ \
    || {
        echo 'The backend is not healthy. See: journalctl -u mns -n 100' >&2
        exit 1
    }

# Publish frontend build
rsync -a --delete-after frontend/dist/ /var/www/mns/

echo 'Release is live and healthy.'