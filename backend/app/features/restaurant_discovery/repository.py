import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path

from app.core.errors import AppError
from app.features.restaurant_discovery.live_schemas import LiveRestaurant, RestaurantProfile, ReviewInput


class RestaurantRepository:
    def __init__(self, path: str):
        self.path = path
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS restaurants (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS profiles (
                    restaurant_id TEXT PRIMARY KEY REFERENCES restaurants(id),
                    revision INTEGER NOT NULL, payload TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS reviews (
                    restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
                    request_id TEXT NOT NULL, rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
                    text TEXT NOT NULL, created_at TEXT NOT NULL,
                    PRIMARY KEY (restaurant_id, request_id)
                );
            """)

    @contextmanager
    def connect(self):
        with closing(sqlite3.connect(self.path, timeout=10)) as db:
            db.execute("PRAGMA foreign_keys = ON")
            db.row_factory = sqlite3.Row
            with db:
                yield db

    def remember(self, restaurants: list[LiveRestaurant]):
        with self.connect() as db:
            db.executemany(
                "INSERT INTO restaurants VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
                [(item.id, item.model_dump_json(by_alias=True)) for item in restaurants],
            )

    def restaurant(self, restaurant_id: str) -> LiveRestaurant:
        with self.connect() as db:
            row = db.execute("SELECT payload FROM restaurants WHERE id=?", (restaurant_id,)).fetchone()
        if row is None:
            raise AppError("Không tìm thấy quán. Hãy tìm lại trên bản đồ.", status_code=404)
        return LiveRestaurant.model_validate_json(row["payload"])

    def profiles(self) -> dict[str, RestaurantProfile]:
        with self.connect() as db:
            return {
                row["restaurant_id"]: RestaurantProfile.model_validate_json(row["payload"])
                for row in db.execute("SELECT restaurant_id, payload FROM profiles")
            }

    def profile(self, restaurant_id: str) -> RestaurantProfile:
        self.restaurant(restaurant_id)
        with self.connect() as db:
            row = db.execute("SELECT payload FROM profiles WHERE restaurant_id=?", (restaurant_id,)).fetchone()
        return RestaurantProfile.model_validate_json(row["payload"]) if row else RestaurantProfile()

    def save_profile(self, restaurant_id: str, profile: RestaurantProfile) -> RestaurantProfile:
        self.restaurant(restaurant_id)
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT revision FROM profiles WHERE restaurant_id=?", (restaurant_id,)).fetchone()
            revision = row["revision"] if row else 0
            if profile.revision != revision:
                raise AppError("Thông tin đã được cập nhật ở phiên khác. Đóng và mở lại quán trước khi lưu.", status_code=409)
            saved = profile.model_copy(update={"revision": revision + 1, "updated_at": datetime.now(timezone.utc)})
            db.execute(
                "INSERT INTO profiles VALUES (?, ?, ?) ON CONFLICT(restaurant_id) DO UPDATE SET revision=excluded.revision, payload=excluded.payload",
                (restaurant_id, saved.revision, saved.model_dump_json(by_alias=True)),
            )
        return saved

    def ratings(self) -> dict[str, tuple[float, int]]:
        with self.connect() as db:
            return {
                row["restaurant_id"]: (round(row["rating"], 2), row["count"])
                for row in db.execute("SELECT restaurant_id, AVG(rating) AS rating, COUNT(*) AS count FROM reviews GROUP BY restaurant_id")
            }

    def add_review(self, restaurant_id: str, review: ReviewInput):
        self.restaurant(restaurant_id)
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            existing = db.execute(
                "SELECT rating, text FROM reviews WHERE restaurant_id=? AND request_id=?",
                (restaurant_id, review.request_id),
            ).fetchone()
            if existing and (existing["rating"] != review.rating or existing["text"] != review.text):
                raise AppError("Mã gửi đánh giá đã được dùng cho nội dung khác.", status_code=409)
            db.execute(
                "INSERT OR IGNORE INTO reviews VALUES (?, ?, ?, ?, ?)",
                (restaurant_id, review.request_id, review.rating, review.text, datetime.now(timezone.utc).isoformat()),
            )

    def reviews(self, restaurant_id: str) -> list[dict]:
        self.restaurant(restaurant_id)
        with self.connect() as db:
            return [dict(row) for row in db.execute(
                "SELECT rating, text, created_at AS createdAt FROM reviews WHERE restaurant_id=? ORDER BY created_at DESC LIMIT 20",
                (restaurant_id,),
            )]
