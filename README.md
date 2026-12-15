# Money Navigating Solutions – Financial Planning Suite

- `frontend/` – React (Vite) app
- `backend/` – Django REST API (PostgreSQL, JWT auth)

See the [project handoff](docs/project-handoff.md) for completed changes, verification, and next steps.

## Frontend
```
cd frontend
npm install
npm run dev
```
Set `VITE_API_BASE_URL` in `frontend/.env` (see `.env.example`).

## Backend
```
cd backend
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env      # then edit DATABASE_URL
python manage.py migrate
python manage.py createsuperuser   # run only if you need an Administrator account
python manage.py runserver
```

Use `http://localhost:8000/api` as the local frontend API base URL. If you
explicitly set `DJANGO_SECURE_SSL_REDIRECT=True`, remove that override when
running Django's built-in HTTP server and restart it.

Django uses an in-process cache by default. Set REDIS_URL in a deployed backend to share cached AMFI NAV responses and request limits across workers.

## Deploying to Vercel
Create two Vercel projects from this repo: one with root directory `frontend`, one with `backend`.
Set the env vars from each `.env.example` in Vercel. Use a hosted PostgreSQL (Neon, Supabase, Vercel Postgres) for `DATABASE_URL`.
