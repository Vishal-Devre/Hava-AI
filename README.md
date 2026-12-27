# Hava AI

A personal AI chatbot workspace with Google OAuth, persistent Supabase chat history, user-isolated personal memory, streaming Ollama responses, and Light/Dark/System themes.

## Structure

- `backend/` — FastAPI server, centralized config (`core/config.py`), Supabase JWT verification + RLS client, Ollama streaming & memory extraction, `.env`, `.env.example`, and `requirements.txt`
- `frontend/` — React + Vite + TypeScript client, centralized config (`src/config/env.ts`), plain modular CSS, React Router, and `@supabase/supabase-js`

## Environment Variables

Copy the example files for local development (never commit `.env` files):

- **Backend (`backend/.env`):** See `backend/.env.example`. Loaded via `backend/core/config.py` (OS / Render environment variables always take precedence over `backend/.env`).
- **Frontend (`frontend/.env`):** Public values only — see `frontend/.env.example`. Loaded and validated via `frontend/src/config/env.ts`:
  ```env
  VITE_SUPABASE_URL=https://your-project-ref.supabase.co
  VITE_SUPABASE_PUBLISHABLE_KEY=your-supabase-publishable-key
  VITE_API_BASE_URL=https://hava-ai.onrender.com
  ```
  To point the local frontend at a local backend instead, set `VITE_API_BASE_URL=http://127.0.0.1:8000` in `frontend/.env`.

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

> Ensure `http://localhost:5173/` and `http://127.0.0.1:5173/` (and your production Render URL) are added to **Supabase Dashboard → Authentication → URL Configuration → Redirect URLs** so Google OAuth returns to the React app.
