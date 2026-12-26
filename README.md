# Hava AI

A personal AI chatbot workspace with Google OAuth, persistent Supabase chat history, user-isolated personal memory, streaming Ollama responses, and Light/Dark/System themes.

## Structure

- `backend/` — FastAPI server, Supabase JWT verification + RLS client, Ollama streaming & memory extraction, `.env`, and `requirements.txt`
- `frontend/` — React + Vite + TypeScript client with plain modular CSS, React Router, and `@supabase/supabase-js`

## Environment Variables

- `backend/.env` — `SUPABASE_URL`, `SUPABASE_KEY` (server-side only), `SUPABASE_PUBLISHABLE_KEY`, optional `SUPABASE_JWT_SECRET` / `OLLAMA_HOST`
- `frontend/.env` — Public values only (see `frontend/.env.example`):
  ```env
  VITE_SUPABASE_URL=
  VITE_SUPABASE_PUBLISHABLE_KEY=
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

> Ensure `http://localhost:5173/` and `http://127.0.0.1:5173/` are added to **Supabase Dashboard → Authentication → URL Configuration → Redirect URLs** so Google OAuth returns to the React app.
