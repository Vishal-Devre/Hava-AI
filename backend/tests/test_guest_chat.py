import json
from types import SimpleNamespace

from fastapi.testclient import TestClient
from groq import APIConnectionError
import httpx
import pytest

import api
from api import AuthenticatedUser, app, get_current_user, get_user_db
from tests.fakes import FakeDatabase

USER_ID = "00000000-0000-0000-0000-000000000001"


class FakeGuestGroqState:
    def __init__(self):
        self.tokens = ["Hello ", "from ", "Hava!"]
        self.error = None
        self.calls = []


class FakeAsyncCompletions:
    def __init__(self, state):
        self.state = state

    async def create(self, **kwargs):
        self.state.calls.append(kwargs)
        if self.state.error:
            raise self.state.error

        async def _stream():
            for tok in self.state.tokens:
                yield SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content=tok))])

        return _stream()


@pytest.fixture(autouse=True)
def reset_guest_state(monkeypatch):
    api._guest_usage_by_id.clear()
    api._guest_ip_timestamps.clear()
    state = FakeGuestGroqState()
    monkeypatch.setattr(
        api,
        "create_async_groq_client",
        lambda: SimpleNamespace(chat=SimpleNamespace(completions=FakeAsyncCompletions(state))),
    )
    yield state
    app.dependency_overrides.clear()
    api._guest_usage_by_id.clear()
    api._guest_ip_timestamps.clear()


def _parse_sse(raw_text: str) -> list[tuple[str, dict]]:
    events = []
    for block in raw_text.replace("\r\n", "\n").split("\n\n"):
        if not block.strip():
            continue
        event_name = "message"
        data_lines = []
        for line in block.split("\n"):
            if line.startswith("event:"):
                event_name = line[6:].strip()
            elif line.startswith("data:"):
                data_lines.append(line[5:].strip())
        if data_lines:
            events.append((event_name, json.loads("\n".join(data_lines))))
    return events


def test_guest_chat_allows_three_prompts_then_enforces_limit(reset_guest_state):
    guest_id = "guest-session-123456"
    with TestClient(app) as client:
        for idx in range(3):
            res = client.post(
                "/api/v1/guest/chat/stream",
                json={
                    "message": f"Question {idx + 1}",
                    "guest_id": guest_id,
                    "history": [],
                },
            )
            assert res.status_code == 200
            events = _parse_sse(res.text)
            done = next(data for name, data in events if name == "done")
            assert done["reply"] == "Hello from Hava!"
            assert done["remaining_prompts"] == 2 - idx

        fourth = client.post(
            "/api/v1/guest/chat/stream",
            json={
                "message": "Question 4",
                "guest_id": guest_id,
                "history": [],
            },
        )
        assert fourth.status_code == 429
        assert "Guest limit reached" in fourth.json()["detail"]


def test_failed_guest_request_does_not_consume_quota(reset_guest_state):
    guest_id = "guest-failure-123456"
    reset_guest_state.error = APIConnectionError(
        request=httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")
    )
    with TestClient(app) as client:
        failed = client.post(
            "/api/v1/guest/chat/stream",
            json={"message": "Will fail", "guest_id": guest_id, "history": []},
        )
        assert failed.status_code == 200
        events = _parse_sse(failed.text)
        assert any(name == "error" for name, _ in events)

        reset_guest_state.error = None
        for _ in range(3):
            ok = client.post(
                "/api/v1/guest/chat/stream",
                json={"message": "Now works", "guest_id": guest_id, "history": []},
            )
            assert ok.status_code == 200
            assert next(d for n, d in _parse_sse(ok.text) if n == "done")["reply"] == "Hello from Hava!"


def test_guest_cannot_access_authenticated_routes():
    with TestClient(app) as client:
        assert client.get("/api/v1/documents").status_code == 401
        assert client.get("/conversations").status_code == 401
        assert client.post("/chat/stream", json={"message": "hi"}).status_code == 401


def test_import_guest_conversation_persists_clean_messages_under_user():
    database = FakeDatabase(active_user_id=USER_ID)
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        user_id=USER_ID,
        access_token="test-token",
    )
    app.dependency_overrides[get_user_db] = lambda: database

    with TestClient(app) as client:
        res = client.post(
            "/conversations/imported-guest-1/import",
            json={
                "messages": [
                    {"role": "user", "content": "Explain vector search"},
                    {"role": "assistant", "content": "Vector search compares embeddings."},
                ]
            },
        )
        assert res.status_code == 200
        assert res.json()["imported"] == 2

        # Idempotent re-import
        res2 = client.post(
            "/conversations/imported-guest-1/import",
            json={
                "messages": [
                    {"role": "user", "content": "Explain vector search"},
                    {"role": "assistant", "content": "Vector search compares embeddings."},
                ]
            },
        )
        assert res2.status_code == 200
        assert res2.json()["imported"] == 0

        history = client.get("/conversations/imported-guest-1")
        assert history.status_code == 200
        assert [m["content"] for m in history.json()["messages"]] == [
            "Explain vector search",
            "Vector search compares embeddings.",
        ]
