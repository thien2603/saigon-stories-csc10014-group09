import hashlib
import json
import secrets
import sqlite3
import time
from contextlib import closing
from pathlib import Path

from pwdlib import PasswordHash

from app.core.errors import AppError


class AccountStore:
    def __init__(self, path: str):
        self.path = path
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.passwords = PasswordHash.recommended()
        self.dummy_hash = self.passwords.hash(secrets.token_urlsafe(32))
        with closing(self.connect()) as db, db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE,
                    name TEXT NOT NULL, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS account_sessions (
                    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    csrf_token TEXT NOT NULL, expires_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS user_libraries (
                    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                    revision INTEGER NOT NULL DEFAULT 0, payload TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS auth_rate_limits (
                    key TEXT PRIMARY KEY, started_at INTEGER NOT NULL, attempts INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS account_session_expiry ON account_sessions(expires_at);
            """)

    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        return db

    @staticmethod
    def public_user(row):
        return {"id": row["id"], "email": row["email"], "name": row["name"], "emailVerified": False}

    def throttle(self, key: str, limit: int, window: int = 600):
        now = int(time.time())
        digest = hashlib.sha256(key.encode()).hexdigest()
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("DELETE FROM auth_rate_limits WHERE started_at < ?", (now - 3600,))
            row = db.execute("SELECT * FROM auth_rate_limits WHERE key=?", (digest,)).fetchone()
            if not row or row["started_at"] <= now - window:
                db.execute("INSERT OR REPLACE INTO auth_rate_limits VALUES (?,?,1)", (digest, now))
            elif row["attempts"] >= limit:
                raise AppError("Bạn thao tác quá nhiều lần. Vui lòng thử lại sau.", status_code=429, code="auth_rate_limited")
            else:
                db.execute("UPDATE auth_rate_limits SET attempts=attempts+1 WHERE key=?", (digest,))

    def register(self, email: str, name: str, password: str):
        user_id = secrets.token_hex(16)
        hashed = self.passwords.hash(password)
        try:
            with closing(self.connect()) as db, db:
                db.execute("INSERT INTO users VALUES (?,?,?,?,?)", (user_id, email, name, hashed, int(time.time())))
                db.execute("INSERT INTO user_libraries VALUES (?,0,?)", (user_id, json.dumps({"favorites": [], "trips": [], "draft": None})))
        except sqlite3.IntegrityError:
            raise AppError("Email này đã được đăng ký. Hãy đăng nhập bằng tài khoản của bạn.", status_code=409, code="email_exists") from None
        return {"id": user_id, "email": email, "name": name, "emailVerified": False}

    def login(self, email: str, password: str):
        with closing(self.connect()) as db:
            row = db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
        valid = self.passwords.verify(password, row["password_hash"] if row else self.dummy_hash)
        if not row or not valid:
            raise AppError("Email hoặc mật khẩu không đúng.", status_code=401, code="invalid_credentials")
        return self.public_user(row)

    def create_session(self, user_id: str, ttl: int, previous_token: str | None = None):
        token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        now = int(time.time())
        with closing(self.connect()) as db, db:
            db.execute("DELETE FROM account_sessions WHERE expires_at<=?", (now,))
            if previous_token:
                db.execute("DELETE FROM account_sessions WHERE token_hash=?", (hashlib.sha256(previous_token.encode()).hexdigest(),))
            db.execute("INSERT INTO account_sessions VALUES (?,?,?,?)", (hashlib.sha256(token.encode()).hexdigest(), user_id, csrf, now + ttl))
        return token, csrf

    def session(self, token: str | None):
        if not token or len(token) > 200:
            return None
        with closing(self.connect()) as db:
            row = db.execute("""SELECT u.id,u.email,u.name,s.csrf_token,s.expires_at
                FROM account_sessions s JOIN users u ON u.id=s.user_id
                WHERE s.token_hash=? AND s.expires_at>?""", (hashlib.sha256(token.encode()).hexdigest(), int(time.time()))).fetchone()
        return {"user": self.public_user(row), "csrfToken": row["csrf_token"]} if row else None

    def logout(self, token: str):
        with closing(self.connect()) as db, db:
            db.execute("DELETE FROM account_sessions WHERE token_hash=?", (hashlib.sha256(token.encode()).hexdigest(),))

    def library(self, user_id: str):
        with closing(self.connect()) as db:
            row = db.execute("SELECT revision,payload FROM user_libraries WHERE user_id=?", (user_id,)).fetchone()
        return {"revision": row["revision"], "data": json.loads(row["payload"])}

    def save_library(self, user_id: str, revision: int, payload: dict):
        encoded = json.dumps(payload, ensure_ascii=False, allow_nan=False)
        if len(encoded.encode()) > 256_000:
            raise AppError("Thư viện vượt giới hạn lưu trữ cho mỗi tài khoản.", status_code=413, code="library_too_large")
        with closing(self.connect()) as db, db:
            cursor = db.execute("UPDATE user_libraries SET payload=?,revision=revision+1 WHERE user_id=? AND revision=?", (encoded, user_id, revision))
            if cursor.rowcount != 1:
                raise AppError("Thư viện đã thay đổi ở phiên khác. Tải lại trang trước khi lưu tiếp.", status_code=409, code="library_conflict")
        return {"revision": revision + 1}
