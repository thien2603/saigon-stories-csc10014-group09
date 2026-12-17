from datetime import date
from typing import Literal

from pydantic import Field

from app.features.travel_planning.schemas import Contract, Mode, TripRecord, ActivityWindow, DayRhythm, MAX_PLANNING_DAYS, Expenses

Category = Literal['Văn hóa','Ẩm thực','Cà phê','Ngoài trời','Chụp ảnh','Lưu trú','Vui chơi','Trải nghiệm']


class TripPatch(Contract):
    expenses: Expenses | None = None
    name: str | None = Field(default=None, min_length=1, max_length=100)
    startDate: date | None = None
    dayCount: int | None = Field(default=None, ge=1, le=MAX_PLANNING_DAYS)
    dailyKm: float | None = Field(default=None, gt=0, le=300)
    totalKm: float | None = Field(default=None, gt=0, le=2100)
    budget: float | None = Field(default=None, ge=0, le=100_000_000)
    travelers: int | None = Field(default=None, ge=1, le=20)
    startTime: str | None = Field(default=None, pattern=r'^([01]\d|2[0-3]):[0-5]\d$')
    endTime: str | None = Field(default=None, pattern=r'^([01]\d|2[0-3]):[0-5]\d$')
    modes: list[Mode] | None = Field(default=None, max_length=2)
    interests: list[Category] | None = Field(default=None, max_length=8)
    clusterRadiusKm: Literal[3,4] | None = None
    requiredPlaceIds: list[str] | None = Field(default=None, max_length=8)
    regionPolicy: Literal['none','prefer','distinct'] | None = None
    experienceMode: Literal['diverse','theme'] | None = None
    pace: Literal['relaxed','balanced','active'] | None = None
    allowUnknownPrices: bool | None = None
    dayRhythm: DayRhythm | None = None


class InterpretInput(Contract):
    message: str = Field(min_length=1, max_length=2000)
    current: TripPatch | None = None


class Interpretation(Contract):
    message: str = Field(min_length=1, max_length=1200)
    fields: TripPatch
    questions: list[str] = Field(default_factory=list, max_length=3)
    skipRhythm: bool = False
    originPlaceId: str | None = Field(default=None, max_length=100)


class ChatMessage(Contract):
    role: Literal['user','assistant']
    content: str = Field(max_length=2000)


class Decision(Contract):
    action: Literal['answer','relax_day','add_stop','remove_stop','replace_stop','change_mode','optimize','regroup','suggest_replacement','set_activity','rebuild_day','select_option']
    message: str = Field(min_length=1, max_length=1800)
    recommendedIds: list[str] = Field(default_factory=list, max_length=8)
    dayIndex: int | None = Field(default=None, ge=0, le=6)
    placeId: str | None = Field(default=None, max_length=100)
    replacementId: str | None = Field(default=None, max_length=100)
    mode: Mode | None = None
    radiusKm: Literal[3,4] | None = None
    categories: list[Category] = Field(default_factory=list, max_length=4)
    experienceTypes: list[str] = Field(default_factory=list, max_length=4)
    regionId: str | None = Field(default=None, max_length=60)
    durationMinutes: int | None = Field(default=None, strict=True, ge=5, le=720)
    timeWindow: ActivityWindow | None = None
    clearTimeWindow: bool = False
    preservePlaceIds: list[str] = Field(default_factory=list, max_length=8)
    optionIndex: int | None = Field(default=None, ge=1, le=3)


class Choice(Contract):
    index: int = Field(ge=1, le=3)
    fingerprint: str = Field(pattern=r'^[a-f0-9]{64}$')
    decision: Decision


class AssistantInput(Contract):
    message: str = Field(min_length=1, max_length=2000)
    trip: TripRecord
    dayIndex: int = Field(ge=0, le=6)
    history: list[ChatMessage] = Field(default_factory=list, max_length=6)
    choices: list[Choice] = Field(default_factory=list, max_length=3)
