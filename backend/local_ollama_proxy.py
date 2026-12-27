"""Authenticated loopback proxy for exposing Ollama through Cloudflare Tunnel.

Run this service locally, and configure the tunnel to target 127.0.0.1:11435.
Ollama itself remains bound to 127.0.0.1:11434.
"""

from __future__ import annotations

import hmac
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request, status
from fastapi.responses import JSONResponse, StreamingResponse
from starlette.background import BackgroundTask

load_dotenv(Path(__file__).resolve().parent / ".env", override=False)

OLLAMA_URL = "http://127.0.0.1:11434"
LISTEN_HOST = "127.0.0.1"
LISTEN_PORT = 11435

# RFC 9110 hop-by-hop headers must not be forwarded by proxies.
HOP_BY_HOP_HEADERS = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
}


def _proxy_token() -> str:
    token = os.getenv("OLLAMA_PROXY_TOKEN", "").strip()
    if not token:
        raise RuntimeError("OLLAMA_PROXY_TOKEN must be set before starting the local Ollama proxy.")
    return token


def _authorized(request: Request) -> bool:
    authorization = request.headers.get("authorization", "")
    scheme, _, token = authorization.partition(" ")
    return scheme.lower() == "bearer" and bool(token) and hmac.compare_digest(token, _proxy_token())


def _request_headers(request: Request) -> dict[str, str]:
    """Keep end-to-end headers while never forwarding proxy credentials or host."""
    return {
        name: value
        for name, value in request.headers.items()
        if name.lower() not in HOP_BY_HOP_HEADERS | {"authorization", "host", "content-length"}
    }


def _response_headers(response: httpx.Response) -> dict[str, str]:
    return {
        name: value
        for name, value in response.headers.items()
        if name.lower() not in HOP_BY_HOP_HEADERS
    }


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    # Validate early: a proxy without a configured secret must never start.
    _proxy_token()
    app.state.http_client = httpx.AsyncClient(timeout=None, follow_redirects=False, trust_env=False)
    try:
        yield
    finally:
        await app.state.http_client.aclose()


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


@app.middleware("http")
async def require_proxy_token(request: Request, call_next):
    if not _authorized(request):
        return JSONResponse(
            status_code=status.HTTP_401_UNAUTHORIZED,
            content={"detail": "Invalid or missing bearer token."},
            headers={"WWW-Authenticate": "Bearer"},
        )
    return await call_next(request)


@app.api_route("/{path:path}", methods=["GET", "POST"])
async def proxy_to_ollama(path: str, request: Request) -> StreamingResponse:
    """Forward authenticated Ollama API requests, without buffering streamed output."""
    upstream_request = request.app.state.http_client.build_request(
        request.method,
        f"{OLLAMA_URL}/{path}",
        params=request.query_params,
        headers=_request_headers(request),
        content=await request.body(),
    )
    try:
        upstream_response = await request.app.state.http_client.send(upstream_request, stream=True)
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Ollama is unavailable on 127.0.0.1:11434.",
        ) from exc

    return StreamingResponse(
        upstream_response.aiter_raw(),
        status_code=upstream_response.status_code,
        headers=_response_headers(upstream_response),
        background=BackgroundTask(upstream_response.aclose),
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host=LISTEN_HOST, port=LISTEN_PORT)
