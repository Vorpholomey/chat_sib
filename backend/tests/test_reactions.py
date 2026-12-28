"""Integration tests for message reactions API (PostgreSQL required)."""

from __future__ import annotations

from sqlalchemy import create_engine, text
from starlette.testclient import TestClient

from app.core.config import settings
from tests.conftest import auth_headers, login, register_user


def test_get_global_message_reactions_empty(client: TestClient) -> None:
    """Test getting reactions for a global message with no reactions."""
    u = register_user(client)
    t = login(client, u["email"])
    h = auth_headers(t["access_token"])

    # Create a global message
    r = client.post(
        "/api/messages",
        json={"text": "Test message", "content_type": "text"},
        headers=h,
    )
    assert r.status_code == 200
    msg_id = r.json()["id"]

    # Get reactions (should be empty)
    r = client.get(
        f"/api/messages/{msg_id}/reactions",
        params={"scope": "global"},
        headers=h,
    )
    assert r.status_code == 200
    data = r.json()
    assert data["reactions"] == []


def test_get_global_message_reactions_with_usernames(client: TestClient) -> None:
    """Test getting reactions for a global message with usernames."""
    u1 = register_user(client)
    u2 = register_user(client)
    
    t1 = login(client, u1["email"])
    t2 = login(client, u2["email"])
    h1 = auth_headers(t1["access_token"])
    h2 = auth_headers(t2["access_token"])

    # Create a global message as user1
    r = client.post(
        "/api/messages",
        json={"text": "Test message", "content_type": "text"},
        headers=h1,
    )
    assert r.status_code == 200
    msg_id = r.json()["id"]

    # User2 adds a reaction via direct DB insert (simulating WebSocket reaction)
    engine = create_engine(settings.database_url_sync)
    with engine.connect() as conn:
        conn.execute(
            text(
                "INSERT INTO global_message_reactions (message_id, user_id, reaction_kind) "
                "VALUES (:msg_id, :user_id, :kind)"
            ),
            {"msg_id": msg_id, "user_id": u2["id"], "kind": "thumbs_up"},
        )
        conn.commit()

    # Get reactions
    r = client.get(
        f"/api/messages/{msg_id}/reactions",
        params={"scope": "global"},
        headers=h2,
    )
    assert r.status_code == 200
    data = r.json()
    assert len(data["reactions"]) == 1
    
    reaction = data["reactions"][0]
    assert reaction["emoji"] == "thumbs_up"
    assert reaction["user_id"] == u2["id"]
    assert reaction["username"] == u2["username"]


def test_get_private_message_reactions_with_usernames(client: TestClient) -> None:
    """Test getting reactions for a private message with usernames."""
    u1 = register_user(client)
    u2 = register_user(client)
    
    t1 = login(client, u1["email"])
    t2 = login(client, u2["email"])
    h1 = auth_headers(t1["access_token"])
    h2 = auth_headers(t2["access_token"])

    # Create a private message from user1 to user2
    r = client.post(
        "/api/private/messages",
        json={"recipient_id": u2["id"], "text": "Private test", "content_type": "text"},
        headers=h1,
    )
    assert r.status_code == 200
    msg_id = r.json()["id"]

    # User2 adds a reaction (simulated via direct DB insert)
    engine = create_engine(settings.database_url_sync)
    with engine.connect() as conn:
        conn.execute(
            text(
                "INSERT INTO private_message_reactions (message_id, user_id, reaction_kind) "
                "VALUES (:msg_id, :user_id, :kind)"
            ),
            {"msg_id": msg_id, "user_id": u2["id"], "kind": "heart"},
        )
        conn.commit()

    # Get reactions
    r = client.get(
        f"/api/messages/{msg_id}/reactions",
        params={"scope": "private"},
        headers=h2,
    )
    assert r.status_code == 200
    data = r.json()
    assert len(data["reactions"]) == 1
    
    reaction = data["reactions"][0]
    assert reaction["emoji"] == "heart"
    assert reaction["user_id"] == u2["id"]
    assert reaction["username"] == u2["username"]


def test_get_reactions_multiple_users(client: TestClient) -> None:
    """Test getting reactions from multiple users on a single message."""
    u1 = register_user(client)
    u2 = register_user(client)
    u3 = register_user(client)
    
    t1 = login(client, u1["email"])
    t2 = login(client, u2["email"])
    t3 = login(client, u3["email"])
    h1 = auth_headers(t1["access_token"])

    # Create a global message as user1
    r = client.post(
        "/api/messages",
        json={"text": "Test message", "content_type": "text"},
        headers=h1,
    )
    assert r.status_code == 200
    msg_id = r.json()["id"]

    # Add reactions from user2 and user3
    engine = create_engine(settings.database_url_sync)
    with engine.connect() as conn:
        conn.execute(
            text(
                "INSERT INTO global_message_reactions (message_id, user_id, reaction_kind) "
                "VALUES (:msg_id, :user_id, :kind)"
            ),
            {"msg_id": msg_id, "user_id": u2["id"], "kind": "fire"},
        )
        conn.execute(
            text(
                "INSERT INTO global_message_reactions (message_id, user_id, reaction_kind) "
                "VALUES (:msg_id, :user_id, :kind)"
            ),
            {"msg_id": msg_id, "user_id": u3["id"], "kind": "joy"},
        )
        conn.commit()

    # Get reactions
    r = client.get(
        f"/api/messages/{msg_id}/reactions",
        params={"scope": "global"},
        headers=h1,
    )
    assert r.status_code == 200
    data = r.json()
    assert len(data["reactions"]) == 2
    
    # Check that both reactions are present (order may vary)
    emojis = [r["emoji"] for r in data["reactions"]]
    user_ids = [r["user_id"] for r in data["reactions"]]
    usernames = [r["username"] for r in data["reactions"]]
    
    assert "fire" in emojis
    assert "joy" in emojis
    assert u2["id"] in user_ids
    assert u3["id"] in user_ids
    assert u2["username"] in usernames
    assert u3["username"] in usernames