import os
from pathlib import Path
from dataclasses import dataclass
from functools import lru_cache


@dataclass(frozen=True, slots=True)
class Settings:
    app_name: str
    api_prefix: str
    environment: str
    cors_origins: tuple[str, ...]
    http_timeout_seconds: float
    restaurant_db_path: str
    osm_tilejson_url: str
    routing_url: str
    account_db_path: str = str(Path(__file__).resolve().parents[2] / ".data" / "accounts.sqlite3")
    session_ttl_seconds: int = 604800
    cookie_secure: bool = False


def _parse_origins(raw_origins: str) -> tuple[str, ...]:
    return tuple(origin.strip() for origin in raw_origins.split(",") if origin.strip())


@lru_cache
def get_settings() -> Settings:
    return Settings(
        app_name="Food Decision API",
        api_prefix="/api/v1",
        environment=os.getenv("APP_ENV", "development"),
        cors_origins=_parse_origins(
            os.getenv(
                "APP_CORS_ORIGINS",
                "http://127.0.0.1:5173,http://localhost:5173",
            )
        ),
        http_timeout_seconds=float(os.getenv("APP_HTTP_TIMEOUT_SECONDS", "10")),
        restaurant_db_path=os.getenv("APP_RESTAURANT_DB_PATH", str(Path(__file__).resolve().parents[2] / ".data" / "restaurants.sqlite3")),
        osm_tilejson_url=os.getenv("APP_OSM_TILEJSON_URL", "https://tiles.openfreemap.org/planet"),
        routing_url=os.getenv("APP_ROUTING_URL", "https://routing.openstreetmap.de"),
        account_db_path=os.getenv("APP_ACCOUNT_DB_PATH", str(Path(__file__).resolve().parents[2] / ".data" / "accounts.sqlite3")),
        session_ttl_seconds=int(os.getenv("APP_SESSION_TTL_SECONDS", "604800")),
        cookie_secure=os.getenv("APP_COOKIE_SECURE", "true" if os.getenv("APP_ENV") == "production" else "false").lower() == "true",
    )
