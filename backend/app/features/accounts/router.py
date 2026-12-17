import secrets
from functools import lru_cache
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr, field_validator

from app.core.config import get_settings
from app.core.errors import AppError
from app.features.accounts.service import AccountStore
from app.features.travel_planning.schemas import TripRecord
from app.features.travel_planning.service import assert_catalog_ids

router = APIRouter(tags=["accounts"])
COOKIE_NAME = "saigon_session"


@lru_cache
def get_accounts():
    return AccountStore(get_settings().account_db_path)


class LoginInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr
    password: Annotated[SecretStr, Field(min_length=1, max_length=128)]

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value):
        return value.strip().casefold() if isinstance(value, str) else value


class RegisterInput(LoginInput):
    name: str = Field(min_length=1, max_length=60)
    password: Annotated[SecretStr, Field(min_length=8, max_length=128)]

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value):
        value = " ".join(value.split())
        if not value:
            raise ValueError("Tên không được để trống.")
        return value


class LibraryData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    favorites: list[str] = Field(default_factory=list, max_length=200)
    trips: list[TripRecord] = Field(default_factory=list, max_length=50)
    draft: dict[str, Any] | None = None

    @field_validator("favorites")
    @classmethod
    def favorite_ids(cls, values):
        if any(len(value) > 100 for value in values):
            raise ValueError("ID địa điểm không hợp lệ.")
        return list(dict.fromkeys(values))

    @field_validator('trips')
    @classmethod
    def validate_trip_ids(cls, values):
        if len({trip.id for trip in values}) != len(values):
            raise ValueError('ID chuyến đi bị trùng.')
        for trip in values:
            assert_catalog_ids(trip)
        return values


class LibraryInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=0)
    data: LibraryData


def browser_write(request: Request):
    origin = request.headers.get("origin")
    allowed = set(get_settings().cors_origins) | {str(request.base_url).rstrip("/")}
    if origin and origin not in allowed:
        raise AppError("Nguồn yêu cầu không hợp lệ.", status_code=403, code="invalid_origin")
    if request.headers.get("x-saigon-client") != "web":
        raise AppError("Thiếu thông tin xác nhận yêu cầu.", status_code=403, code="client_header_required")


def current_session(request: Request, store: AccountStore = Depends(get_accounts)):
    result = store.session(request.cookies.get(COOKIE_NAME))
    if not result:
        raise AppError("Vui lòng đăng nhập để tiếp tục.", status_code=401, code="login_required")
    return result


def protected_write(request: Request, session: dict = Depends(current_session)):
    browser_write(request)
    if not secrets.compare_digest(request.headers.get("x-csrf-token", ""), session["csrfToken"]):
        raise AppError("Phiên thao tác không hợp lệ. Hãy tải lại trang.", status_code=403, code="invalid_csrf")
    return session


def set_session(response: Response, request: Request, user: dict, store: AccountStore):
    settings = get_settings()
    token, csrf = store.create_session(user["id"], settings.session_ttl_seconds, request.cookies.get(COOKIE_NAME))
    response.set_cookie(COOKIE_NAME, token, httponly=True, secure=settings.cookie_secure, samesite="lax", max_age=settings.session_ttl_seconds, path="/api")
    response.headers["Cache-Control"] = "no-store"
    return {"user": user, "csrfToken": csrf}


@router.post("/auth/register", status_code=201, dependencies=[Depends(browser_write)])
def register(payload: RegisterInput, request: Request, response: Response, store: AccountStore = Depends(get_accounts)):
    store.throttle("register:" + (request.client.host if request.client else "unknown"), 20, 3600)
    user = store.register(str(payload.email).casefold(), payload.name, payload.password.get_secret_value())
    return set_session(response, request, user, store)


@router.post("/auth/login", dependencies=[Depends(browser_write)])
def login(payload: LoginInput, request: Request, response: Response, store: AccountStore = Depends(get_accounts)):
    host = request.client.host if request.client else "unknown"
    store.throttle("login-ip:" + host, 100)
    store.throttle("login:" + host + ":" + str(payload.email).casefold(), 15)
    user = store.login(str(payload.email).casefold(), payload.password.get_secret_value())
    return set_session(response, request, user, store)


@router.get("/auth/me")
def me(response: Response, session: dict = Depends(current_session)):
    response.headers["Cache-Control"] = "no-store"
    return session


@router.post("/auth/logout", status_code=204)
def logout(request: Request, response: Response, session: dict = Depends(protected_write), store: AccountStore = Depends(get_accounts)):
    store.logout(request.cookies[COOKIE_NAME])
    response.delete_cookie(COOKIE_NAME, path="/api", secure=get_settings().cookie_secure, httponly=True, samesite="lax")
    response.headers["Cache-Control"] = "no-store"


@router.get("/me/library")
def get_library(response: Response, session: dict = Depends(current_session), store: AccountStore = Depends(get_accounts)):
    response.headers["Cache-Control"] = "no-store"
    return store.library(session["user"]["id"])


@router.put("/me/library")
def put_library(payload: LibraryInput, response: Response, session: dict = Depends(protected_write), store: AccountStore = Depends(get_accounts)):
    response.headers["Cache-Control"] = "no-store"
    return store.save_library(session["user"]["id"], payload.revision, payload.data.model_dump(mode='json'))
