# Deployment

## Environments

| | Local | Staging | Production |
|---|---|---|---|
| Git branch | feature branches | `dev` | `main` |
| Runs on | your computer | Vercel | Hostinger KVM 1, Ubuntu 24.04 |
| Database | PostgreSQL on your computer | Neon | PostgreSQL on the server |
| Settings live in | `backend/.env` | Vercel project settings | `/opt/mns/backend/.env` on the server |
| Start from | [.env.example](../backend/.env.example) | [.env.vercel.example](../backend/.env.vercel.example) | [.env.hostinger.example](../backend/.env.hostinger.example) |

## Database settings

The code is the same everywhere. Only `DATABASE_URL` differs:

| Place | `DATABASE_URL` |
|---|---|
| Local | `postgres://postgres:<password>@localhost:5432/mns_db` |
| Vercel | Neon's pooled address: `postgresql://...-pooler...neon.tech/neondb?sslmode=require` |
| Hostinger | `postgres:///mns` (same server, no password) |

- The databases are separate. Records entered in one never appear in another, so enter real client data only in production.
- With debug on, the backend refuses to start on a database that is not on your computer. For a deliberate exception, set `ALLOW_REMOTE_DATABASE=True` in that terminal window only.
- Every database gets the same tables from the migrations in git. Run `makemigrations` locally and commit the result; never run it on a server.

## Staging setup (Vercel)

### 1. Database (Neon)
Create a database for staging and note two connection strings: **pooled** (host contains `-pooler`) for the app, and **direct** for migrations. Use made-up data in it.

### 2. Redis
Create a Redis database (for example Upstash). The sign-in lock and request limits need it, because Vercel runs several copies of the backend.

### 3. Vercel
Create two projects from this repository:

| Project | Root directory | Settings to add |
|---|---|---|
| Backend | `backend` | everything under "Required" in [backend/.env.vercel.example](../backend/.env.vercel.example) |
| Frontend | `frontend` | `VITE_API_BASE_URL` = `https://<backend domain>/api` |

- In both projects, set the Production Branch to `dev`. Vercel then publishes staging at its normal address and never publishes `main`.
- `VITE_API_BASE_URL` is read at build time. Redeploy the frontend after changing it. It is public, so never put a secret in a `VITE_` setting.

### 4. GitHub
1. Under Settings > Environments, create `staging` with a secret `MIGRATE_DATABASE_URL` holding Neon's **direct** connection string.
2. Protect `main`: require a pull request and the `backend` and `frontend` checks.

The "Migrate staging database" action appears in the Actions tab once its file is on `main`.

## Production setup (Hostinger)

Choose the plain **Ubuntu 24.04** system in the Hostinger panel. Point the domain's `A` record at the server's IP address before step 4, or the HTTPS certificate cannot be issued. If an `AAAA` record exists, it must point at this server too.

### 1. Sign in with an SSH key
Add your public key in the Hostinger panel and check that `ssh root@<server IP>` works without a password. Then switch off password sign-in:

```bash
printf 'PasswordAuthentication no\n' > /etc/ssh/sshd_config.d/00-keys-only.conf
sshd -t && systemctl reload ssh
```

Keep this window open until a second one has signed in successfully.

### 2. Create the user and get the code
As root:

```bash
apt-get update && apt-get install -y git
adduser --disabled-password --gecos "" mns
install -d -o mns -g mns /opt/mns
sudo -iu mns
```

Now as `mns`. If the repository is private, first run `ssh-keygen -t ed25519` and add `~/.ssh/id_ed25519.pub` to GitHub under Settings > Deploy keys, read-only.

```bash
git clone --branch main git@github.com:devsphere1130/devsphere_sip.git /opt/mns
```

### 3. Fill in the settings
Still as `mns`:

```bash
cd /opt/mns/backend
cp .env.hostinger.example .env && chmod 600 .env
nano .env
exit
```

Save a copy of the finished file in a password manager. Without `DOCUMENT_ENCRYPTION_KEY`, stored PDFs cannot be opened, even from a backup.

### 4. Install and release
As root:

```bash
bash /opt/mns/deploy/hostinger/setup.sh your-domain.com
sudo -iu mns bash /opt/mns/deploy/hostinger/deploy.sh
```

Then create the first administrator:

```bash
sudo -iu mns
cd /opt/mns/backend && ../.venv/bin/python manage.py createsuperuser
```

### 5. Copy backups off the server
A backup runs every night at 02:30 server time and before every release. It stays on the server until you do this:

1. As `mns`, run `rclone config`. Add your storage, then a second remote of type `crypt` on top of it, because database backups are not encrypted by themselves.
2. Set `BACKUP_REMOTE` in `.env`, for example `mns-crypt:backups`. Use a folder that holds nothing else: files older than 15 days are deleted from it.
3. Run `bash /opt/mns/deploy/hostinger/backup.sh` and check that the files arrive.

### 6. Automatic releases from GitHub
1. On your computer, create a key used only for this: `ssh-keygen -t ed25519 -f mns-deploy`. Add `mns-deploy.pub` to `/home/mns/.ssh/authorized_keys` on the server (folder mode 700, file mode 600, both owned by `mns`).
2. In GitHub, create an environment `hostinger` with two secrets: `HOSTINGER_SSH_KEY` (the private key file) and `HOSTINGER_KNOWN_HOSTS` (the output of `ssh-keyscan -t ed25519 <server IP>`; compare its fingerprint with the server's).
3. Limit that environment to the `main` branch.
4. Last, add the repository variable `HOSTINGER_HOST` with the server IP. This switches automatic releases on.

## Releasing
1. Merge the feature branch into `dev`. CI runs and Vercel updates staging.
2. If there are new migrations, run **Actions > Migrate staging database** on the `dev` branch. Test on staging.
3. Open a pull request from `dev` to `main`, wait for CI, and merge.
4. GitHub tests `main` again, then releases it on Hostinger: build, backup, migrate, restart, health check.
5. Sign in to the live site and check it.

Without step 6 of the production setup, release by hand: `sudo -iu mns bash /opt/mns/deploy/hostinger/deploy.sh`.

For a moment during a release, the old code runs on the new database. Remove a column only in a release after the one that stops using it.

## Rolling back

**Code:** as `mns`, release an earlier commit: `bash /opt/mns/deploy/hostinger/deploy.sh <commit>`. This does not undo migrations.

**Data:** restoring replaces everything entered since that backup. Practise this once before real clients use the site.

```bash
systemctl stop mns                                              # as root
sudo -iu mns
bash /opt/mns/deploy/hostinger/backup.sh                        # keep the current state too
cd /var/backups/mns && ls
pg_restore --clean --if-exists --single-transaction -d mns db-<time>.dump
tar -C /var/lib/mns/documents -xf documents-<time>.tar          # the same <time>
exit
systemctl start mns
```

## Looking after the server
- **Logs:** `journalctl -u mns -n 100` for the backend, `journalctl -u caddy` for the web server, `journalctl -t mns-backup` for backups.
- **Updates:** Ubuntu installs security updates by itself. Once a month, as root, run `apt update && apt upgrade`, and `reboot` if asked. This also updates Caddy and Node.
- **Uptime:** have a free monitoring service check `https://your-domain.com/api/health/`.
- **Disk:** check `df -h` now and then, since PDFs and 14 days of backups share the disk.

## Limits on Vercel
- Original PDFs are not kept there, because Vercel's disk is temporary. On Hostinger they are kept, encrypted, once `DOCUMENT_ENCRYPTION_KEY` and `DOCUMENT_RETENTION_DAYS` are set.
- Requests are limited to 4.5 MB. PDFs are read in the browser, so imports still work.

## If something fails

| Symptom | Likely cause |
|---|---|
| Every backend request returns 500 or 502 | Read the logs (Vercel, or `journalctl -u mns`). `ImproperlyConfigured` names the missing setting. |
| 400 Bad Request on every call | The backend domain is missing from `DJANGO_ALLOWED_HOSTS`. |
| "Unable to reach the server" on sign-in | `CORS_ALLOWED_ORIGINS` does not exactly match the frontend address, or `VITE_API_BASE_URL` is wrong. |
| Health check returns 503 | `DATABASE_URL` is wrong or the database is down. |
| Health check is fine but sign-in returns 500 | Migrations have not run, or `REDIS_URL` is wrong. |
| No HTTPS certificate on Hostinger | The domain does not point at the server yet. See `journalctl -u caddy`. |
