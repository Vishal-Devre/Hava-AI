# Hava AI

A personal AI chatbot workspace with Google OAuth, persistent Supabase chat history, user-isolated personal memory, streaming Ollama responses, and Light/Dark/System themes.

## Structure

- `backend/` — FastAPI server (`api.py`), centralized config (`core/config.py`), `vercel.json`, `.vercelignore`, `.env.example`, and `requirements.txt`
- `frontend/` — React + Vite + TypeScript client, centralized config (`src/config/env.ts`), `vercel.json`, `.vercelignore`, `.env.example`, plain modular CSS, React Router, and `@supabase/supabase-js`

## Environment Variables

Copy the example files for local development (never commit `.env` files):

- **Backend (`backend/.env`):** See `backend/.env.example`. Loaded via `backend/core/config.py` (OS / Vercel environment variables always take precedence over `backend/.env`).
- **Frontend (`frontend/.env`):** Public values only — see `frontend/.env.example`. Loaded and validated via `frontend/src/config/env.ts`:
  ```env
  VITE_SUPABASE_URL=https://your-project-ref.supabase.co
  VITE_SUPABASE_PUBLISHABLE_KEY=your-supabase-publishable-key
  VITE_API_BASE_URL=http://127.0.0.1:8000
  ```

## Running Locally

### 1. Backend (from `backend/`)
```powershell
cd backend
..\venv\Scripts\uvicorn.exe api:app --reload --host 127.0.0.1 --port 8000
```

### 2. Frontend (from `frontend/`)
```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

### Optional: authenticated local Ollama proxy for Cloudflare Tunnel

Keep Ollama bound to its default loopback address (`127.0.0.1:11434`). To expose it through a Cloudflare Tunnel, target the proxy instead (`http://127.0.0.1:11435`) and set a strong `OLLAMA_PROXY_TOKEN` in `backend/.env` (see `backend/.env.example`). Every request to the proxy needs `Authorization: Bearer <OLLAMA_PROXY_TOKEN>`.

```powershell
cd backend
..\venv\Scripts\python.exe local_ollama_proxy.py
```

The proxy only listens on loopback, verifies its bearer token before contacting Ollama, and forwards GET/POST—including streamed responses—to the local Ollama API.

## Deploying on Vercel (Two Projects, Same Repo)

### 1. Backend Vercel Project
- Import this repo and set **Root Directory** to `backend`.
- Uses `backend/vercel.json` (`@vercel/python` → `api.py`) and `backend/requirements.txt`.
- Set Environment Variables in Vercel:
  - `APP_ENV=production`
  - `SUPABASE_URL=<your-supabase-url>`
  - `SUPABASE_PUBLISHABLE_KEY=<your-publishable-key>`
  - `SUPABASE_KEY=<optional-server-side-key>`
  - `SUPABASE_JWT_SECRET=<optional-hs256-secret>`
  - `CORS_ALLOWED_ORIGINS=http://localhost:5173,http://localhost:3000,https://<your-frontend>.vercel.app`
  - `OLLAMA_HOST=<remotely-reachable-ollama-url>`
  - `OLLAMA_MODEL=llama3.2:latest`

### 2. Frontend Vercel Project
- Import this repo again and set **Root Directory** to `frontend`.
- Uses `frontend/vercel.json` (Vite build → `dist`, SPA rewrites → `/index.html`).
- Set Environment Variables in Vercel:
  - `VITE_API_BASE_URL=https://<your-backend>.vercel.app`
  - `VITE_SUPABASE_URL=<your-supabase-url>`
  - `VITE_SUPABASE_PUBLISHABLE_KEY=<your-publishable-key>`

> Ensure `http://localhost:5173/`, `http://127.0.0.1:5173/`, and `https://<your-frontend>.vercel.app/` are added to **Supabase Dashboard → Authentication → URL Configuration → Redirect URLs** so Google OAuth returns to your app.
> Note: Vercel serverless functions cannot run a local Ollama daemon (`127.0.0.1:11434`), so `OLLAMA_HOST` must point to a remotely accessible Ollama server in production.
