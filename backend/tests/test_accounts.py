import hashlib
import json
import sqlite3

import pytest
from fastapi.testclient import TestClient

from app.features.accounts.router import get_accounts
from app.features.accounts.service import AccountStore
from app.main import create_app

HEADERS = {"X-Saigon-Client": "web", "Origin": "http://127.0.0.1:5173"}


@pytest.fixture
def setup_accounts(tmp_path):
    store = AccountStore(str(tmp_path / "accounts.sqlite3"))
    app = create_app()
    app.dependency_overrides[get_accounts] = lambda: store
    return app, store


def register(client, email="one@example.com"):
    response = client.post("/api/v1/auth/register", headers=HEADERS, json={"name": "Khách kiểm thử", "email": email, "password": "sample-password-123"})
    assert response.status_code == 201, response.text
    return response


def test_registration_hashes_password_and_stores_only_session_digest(setup_accounts):
    app, store = setup_accounts
    with TestClient(app) as client:
        response = register(client)
        cookie = response.headers["set-cookie"]
        assert "HttpOnly" in cookie and "SameSite=lax" in cookie and "Path=/api" in cookie
        body = response.json()
        assert "password" not in json.dumps(body)
        assert body["user"]["emailVerified"] is False
        with sqlite3.connect(store.path) as db:
            hashed = db.execute("SELECT password_hash FROM users").fetchone()[0]
            digest = db.execute("SELECT token_hash FROM account_sessions").fetchone()[0]
        assert hashed.startswith("$argon2")
        assert hashed != "sample-password-123"
        token = client.cookies.get("saigon_session")
        assert digest == hashlib.sha256(token.encode()).hexdigest()
        assert client.get("/api/v1/auth/me").json()["user"]["id"] == body["user"]["id"]


def test_duplicate_email_login_case_normalization_wrong_password_and_logout(setup_accounts):
    app, _ = setup_accounts
    with TestClient(app) as client:
        register(client)
        duplicate = client.post("/api/v1/auth/register", headers=HEADERS, json={"name": "Khác", "email": "ONE@EXAMPLE.COM", "password": "sample-password-123"})
        assert duplicate.status_code == 409
        response = client.post("/api/v1/auth/login", headers=HEADERS, json={"email": "ONE@example.com", "password": "wrong"})
        assert response.status_code == 401
        response = client.post("/api/v1/auth/login", headers=HEADERS, json={"email": "ONE@example.com", "password": "sample-password-123"})
        assert response.status_code == 200
        token = client.cookies.get("saigon_session")
        csrf = response.json()["csrfToken"]
        assert client.post("/api/v1/auth/logout", headers={**HEADERS, "X-CSRF-Token": csrf}).status_code == 204
        assert client.get("/api/v1/auth/me").status_code == 401
        client.cookies.set("saigon_session", token)
        assert client.get("/api/v1/auth/me").status_code == 401


def test_private_library_isolated_persistent_and_revision_checked(setup_accounts):
    app, store = setup_accounts
    with TestClient(app) as first, TestClient(app) as second:
        one = register(first).json()
        register(second, "two@example.com")
        payload = {"revision": 0, "data": {"favorites": ["post-office"], "trips": [], "draft": None}}
        headers = {**HEADERS, "X-CSRF-Token": one["csrfToken"]}
        assert first.put("/api/v1/me/library", headers=headers, json=payload).status_code == 200
        assert first.get("/api/v1/me/library").json()["data"]["favorites"] == ["post-office"]
        assert second.get("/api/v1/me/library").json()["data"]["favorites"] == []
        assert first.put("/api/v1/me/library", headers=headers, json=payload).status_code == 409
        assert AccountStore(store.path).library(one["user"]["id"])["data"]["favorites"] == ["post-office"]


def test_authentication_and_csrf_required_and_foreign_origins_rejected(setup_accounts):
    app, _ = setup_accounts
    with TestClient(app) as client:
        assert client.get("/api/v1/me/library").status_code == 401
        response = register(client)
        payload = {"revision": 0, "data": {"favorites": [], "trips": []}}
        assert client.put("/api/v1/me/library", headers=HEADERS, json=payload).status_code == 403
        assert client.put("/api/v1/me/library", headers={**HEADERS, "Origin": "https://untrusted.example", "X-CSRF-Token": response.json()["csrfToken"]}, json=payload).status_code == 403
        assert client.post("/api/v1/auth/register", json={"name": "x", "email": "x@example.com", "password": "sample-password-123"}).status_code == 403


def test_validation_expiry_and_rate_limit(setup_accounts):
    app, store = setup_accounts
    with TestClient(app) as client:
        for values in [{"name": "x", "email": "bad", "password": "long-password"}, {"name": "   ", "email": "x@example.com", "password": "long-password"}, {"name": "x", "email": "x@example.com", "password": "short"}]:
            assert client.post("/api/v1/auth/register", headers=HEADERS, json=values).status_code == 422
        user = register(client).json()["user"]
        token, _ = store.create_session(user["id"], -1)
        assert store.session(token) is None
        for _ in range(15):
            assert client.post("/api/v1/auth/login", headers=HEADERS, json={"email": "missing@example.com", "password": "wrong"}).status_code == 401
        assert client.post("/api/v1/auth/login", headers=HEADERS, json={"email": "missing@example.com", "password": "wrong"}).status_code == 429


def test_catalog_source_records_plus_demo_restaurants_and_category_alias_filters():
    app = create_app()
    with TestClient(app) as client:
        response = client.get("/api/v1/places")
        assert response.status_code == 200
        items = response.json()["items"]
        assert len(items) == len({p["id"] for p in items}) == 113
        assert sum(not p.get('isDemo') for p in items) == 70
        assert all(p["sources"] and p["address"] for p in items)
        assert client.get("/api/v1/places?category=Lưu trú").json()["total"] == 10
        assert client.get("/api/v1/places?q=buu dien").json()["items"][0]["id"] == "post-office"
        assert client.get("/api/v1/places/post-office").json()["datasetId"] == "hcm-005"
        assert client.get("/api/v1/places/missing").status_code == 404
        assert client.get("/api/v1/places?category=Chụp ảnh").json()["total"] >= 10
        for category in ('Cà phê', 'Vui chơi', 'Trải nghiệm'):
            assert client.get('/api/v1/places', params={'category': category}).json()['total'] == 10
        bus = client.get("/api/v1/places?q=xe bus 2 tang").json()["items"][0]
        assert bus["datasetId"] == "hcm-021"
        assert len(bus["experience"]["boardingPoints"]) == 2
        assert bus["cost"]["unit"] == "adult_tour_ticket"
