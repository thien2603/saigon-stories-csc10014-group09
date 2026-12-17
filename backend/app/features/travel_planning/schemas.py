"""Versioned trip contracts; persisted legacy trips remain readable (up to seven days)."""
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


Mode = Literal['walking', 'driving']
MAX_PLANNING_DAYS = 4


class Contract(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)


class Point(Contract):
    name: str = Field(default='Điểm xuất phát', min_length=1, max_length=120)
    lat: float = Field(ge=10.3, le=11.2)
    lng: float = Field(ge=106.3, le=107.2)


class ActivityWindow(Contract):
    start: str = Field(pattern=r'^([01]\d|2[0-3]):[0-5]\d$')
    end: str = Field(pattern=r'^([01]\d|2[0-3]):[0-5]\d$')

    @model_validator(mode='after')
    def ordered(self):
        if self.start >= self.end:
            raise ValueError('Khoảng hoạt động cần kết thúc sau giờ bắt đầu.')
        return self


class ActivityPreference(Contract):
    placeId: str = Field(min_length=1, max_length=100)
    durationMinutes: int | None = Field(default=None, strict=True, ge=5, le=720)
    timeWindow: ActivityWindow | None = None
    includeInternalBreaks: bool = True


class MealSlot(ActivityWindow):
    kind: Literal['breakfast', 'lunch', 'dinner']
    durationMinutes: int = Field(default=45, ge=15, le=120)
    venue: Literal['nearby', 'provided', 'auto'] = 'nearby'
    estimatedCostPerPerson: float | None = Field(default=None, ge=0, le=5_000_000)


class RestSlot(ActivityWindow):
    durationMinutes: int = Field(default=30, ge=10, le=120)


class DayRhythm(Contract):
    meals: list[MealSlot] = Field(default_factory=list, max_length=3)
    rest: RestSlot | None = None
    evening: bool = False

    @model_validator(mode='after')
    def coherent(self):
        if len({m.kind for m in self.meals}) != len(self.meals):
            raise ValueError('Mỗi loại bữa ăn chỉ được yêu cầu một lần trong ngày.')
        blocks = [*self.meals, *([self.rest] if self.rest else [])]
        for b in blocks:
            start = sum(int(x) * n for x, n in zip(b.start.split(':'), (60, 1)))
            end = sum(int(x) * n for x, n in zip(b.end.split(':'), (60, 1)))
            if end - start < b.durationMinutes:
                raise ValueError('Khung ăn/nghỉ ngắn hơn thời lượng yêu cầu.')
        # Different meal/rest windows may touch but may not overlap.
        ordered = sorted(blocks, key=lambda b: b.start)
        if any(a.end > b.start for a, b in zip(ordered, ordered[1:])):
            raise ValueError('Các khung ăn/nghỉ không được chồng nhau.')
        return self


class Expenses(Contract):
    taxiPerKm: int = Field(default=0, ge=0, le=1_000_000)
    roomPerNight: int = Field(default=0, ge=0, le=100_000_000)
    reserve: int = Field(default=0, ge=0, le=100_000_000)
    coffeePerPerson: int = Field(default=0, ge=0, le=1_000_000)


class TripInput(Contract):
    expenses: Expenses | None = None
    name: str = Field(min_length=1, max_length=100)
    startDate: date
    dayCount: int = Field(default=1, ge=1, le=MAX_PLANNING_DAYS)
    dailyKm: float = Field(gt=0, le=300)
    totalKm: float = Field(gt=0, le=2100)
    clusterRadiusKm: Literal[3, 4] = 3
    budget: float = Field(ge=0, le=100_000_000)
    travelers: int = Field(default=1, ge=1, le=20)
    startTime: str = Field(default='08:30', pattern=r'^([01]\d|2[0-3]):[0-5]\d$')
    endTime: str = Field(default='20:00', pattern=r'^([01]\d|2[0-3]):[0-5]\d$')
    origin: Point
    destination: Point | None = None
    modes: list[Mode] = Field(min_length=1, max_length=2)
    interests: list[str] = Field(default_factory=list, max_length=10)
    notes: str = Field(default='', max_length=500)
    allowUnknownPrices: bool = False
    requiredPlaceIds: list[str] = Field(default_factory=list, max_length=8)
    activityPreferences: list[ActivityPreference] = Field(default_factory=list, max_length=8)
    regionPolicy: Literal['none', 'prefer', 'distinct'] = 'prefer'
    experienceMode: Literal['diverse', 'theme'] = 'diverse'
    pace: Literal['relaxed', 'balanced', 'active'] = 'active'
    dayRhythm: DayRhythm | None = None

    @field_validator('name')
    @classmethod
    def nonempty_name(cls, value):
        if not value.strip():
            raise ValueError('Tên chuyến đi không được để trống.')
        return value.strip()

    @field_validator('startDate')
    @classmethod
    def supported_date(cls, value):
        if not 2000 <= value.year <= 2100:
            raise ValueError('Ngày chuyến đi cần trong khoảng năm 2000–2100.')
        return value

    @field_validator('modes', 'requiredPlaceIds', 'interests')
    @classmethod
    def unique_values(cls, values):
        if len(set(values)) != len(values) or any(len(v) > 100 for v in values):
            raise ValueError('Danh sách chứa giá trị trùng hoặc quá dài.')
        return values

    @model_validator(mode='after')
    def time_order(self):
        if self.startTime >= self.endTime:
            raise ValueError('Giờ kết thúc cần sau giờ bắt đầu trong cùng ngày.')
        ids = [p.placeId for p in self.activityPreferences]
        if len(ids) != len(set(ids)) or not set(ids) <= set(self.requiredPlaceIds):
            raise ValueError('Thiết lập hoạt động không được trùng và phải thuộc các điểm bắt buộc.')
        if self.dayRhythm:
            for b in [*self.dayRhythm.meals, *([self.dayRhythm.rest] if self.dayRhythm.rest else [])]:
                if b.start < self.startTime or b.end > self.endTime:
                    raise ValueError('Khung ăn/nghỉ phải nằm trong giờ bắt đầu và kết thúc của ngày.')
        return self


class Stop(Contract):
    delayAfter: int = Field(default=0, ge=0, le=720)
    id: str = Field(min_length=1, max_length=100)
    placeId: str = Field(min_length=1, max_length=100)
    mode: Mode
    status: Literal['pending', 'arrived', 'done', 'skipped'] = 'pending'
    locked: bool = False
    confirmedAt: datetime | None = None
    mealType: Literal['breakfast', 'lunch', 'dinner'] | None = None
    period: Literal['evening'] | None = None


class TransitLeg(Contract):
    start: str = Field(min_length=1, max_length=100)
    end: str = Field(min_length=1, max_length=100)
    mode: Literal['bus','metro']
    km: float = Field(gt=0, le=300)
    minutes: int = Field(ge=1, le=720)
    fare: int = Field(ge=0, le=1_000_000)


class Day(Contract):
    transit: list[TransitLeg] = Field(default_factory=list, max_length=13)
    startDelay: int = Field(default=0, ge=0, le=720)
    id: str = Field(min_length=1, max_length=100)
    stops: list[Stop] = Field(default_factory=list, max_length=12)
    limitKm: float | None = Field(default=None, gt=0, le=300)
    returnMode: Mode | None = None


class TripRecord(TripInput):
    id: str = Field(min_length=1, max_length=100)
    dayCount: int = Field(ge=1, le=7)
    clusterRadiusKm: Literal[3, 4] | None = None
    days: list[Day] = Field(min_length=1, max_length=7)
    status: Literal['planned', 'active', 'paused', 'completed', 'draft'] = 'planned'
    # Display cache only. Validation endpoints always recalculate from canonical data.
    planning: dict | None = None

    @model_validator(mode='after')
    def coherent_days(self):
        if len(self.days) != self.dayCount or len({d.id for d in self.days}) != len(self.days):
            raise ValueError('Số ngày hoặc ID ngày không hợp lệ.')
        stops = [s for d in self.days for s in d.stops]
        if not self.dayRhythm and any(s.mealType or s.period for s in stops):
            raise ValueError('Bữa ăn hoặc hoạt động buổi tối cần có cấu hình nhịp trong ngày.')
        if len({s.id for s in stops}) != len(stops):
            raise ValueError('ID điểm dừng bị trùng.')
        active = [s for s in stops if s.status != 'skipped']
        for place_id in {s.placeId for s in active}:
            same = [s for s in active if s.placeId == place_id]
            if len(same) > 1 and not all(s.mealType for s in same):
                raise ValueError('Điểm tham quan chỉ được xếp một lần; quán ăn có thể dùng cho các bữa riêng.')
        if any(len({s.placeId for s in d.stops if s.status != 'skipped'}) != len([s for s in d.stops if s.status != 'skipped']) for d in self.days):
            raise ValueError('Không lặp cùng địa điểm trong một ngày.')
        if any(s.mode not in self.modes for s in stops):
            raise ValueError('Phương tiện của điểm dừng không thuộc lựa chọn của chuyến.')
        if any(d.returnMode is not None and d.returnMode not in self.modes for d in self.days):
            raise ValueError('Phương tiện chặng về không thuộc lựa chọn của chuyến.')
        return self


class RegroupInput(Contract):
    trip: TripRecord
    clusterRadiusKm: Literal[3, 4] = 3


class OptimizeInput(Contract):
    trip: TripRecord
    dayIndex: int | None = Field(default=None, ge=0, le=6)
    keepModes: bool = True


class DelayInput(Contract):
    trip: TripRecord
    dayIndex: int = Field(ge=0, le=6)
    minutes: int = Field(ge=1, le=360)
    allowSkip: bool = False
