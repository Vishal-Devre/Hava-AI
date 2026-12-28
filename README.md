# Hava AI

A personal AI chatbot workspace with Google OAuth, persistent Supabase chat history, user-isolated personal memory, streaming Groq responses, and Light/Dark/System themes.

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

### Legacy local Ollama proxy

`backend/local_ollama_proxy.py` is retained only as an unused legacy file while the Groq migration is verified. It is not part of the active inference path.

Do not run this service for Groq deployments.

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
  - `GROQ_API_KEY=<server-side-groq-api-key>`
  - `GROQ_MODEL=openai/gpt-oss-20b`
  - `GEMINI_API_KEY=<server-side-google-ai-api-key>`
  - `GEMINI_EMBEDDING_MODEL=gemini-embedding-001`

### 2. Frontend Vercel Project
- Import this repo again and set **Root Directory** to `frontend`.
- Uses `frontend/vercel.json` (Vite build → `dist`, SPA rewrites → `/index.html`).
- Set Environment Variables in Vercel:
  - `VITE_API_BASE_URL=https://<your-backend>.vercel.app`
  - `VITE_SUPABASE_URL=<your-supabase-url>`
  - `VITE_SUPABASE_PUBLISHABLE_KEY=<your-publishable-key>`

> Groq requests are made only by the backend. Do not set `GROQ_API_KEY` in the frontend project or use a `VITE_` prefix for it.

## PDF document ingestion

Apply `backend/migrations/20261228_documents_rag.sql` manually in the Supabase SQL Editor before using document management. It creates the user-owned document/chunk tables, RLS policies, vector index, and private PDF Storage bucket; the app does not execute migrations.

Set `GEMINI_API_KEY` and `GEMINI_EMBEDDING_MODEL=gemini-embedding-001` in the backend environment only. The backend stores document files in the private `documents` bucket and creates 768-dimensional embeddings. `POST /api/v1/documents/upload`, `GET /api/v1/documents`, `GET /api/v1/documents/{document_id}`, and `DELETE /api/v1/documents/{document_id}` require a Supabase bearer token.

Semantic document search is provided by `POST /api/v1/documents/search`. Apply `backend/migrations/20261228_match_document_chunks.sql` manually after the document migration; it creates the user-scoped `match_document_chunks` RPC. Search uses Gemini embeddings and pgvector and is not yet wired into Groq chat responses.

> Ensure `http://localhost:5173/`, `http://127.0.0.1:5173/`, and `https://<your-frontend>.vercel.app/` are added to **Supabase Dashboard → Authentication → URL Configuration → Redirect URLs** so Google OAuth returns to your app.
> Groq is hosted, so the Vercel backend calls the Groq API directly and does not require a local Ollama process or Cloudflare Tunnel.
