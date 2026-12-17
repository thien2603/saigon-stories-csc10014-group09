"""Validated editorial activity profiles; no new opening hours or prices."""
import json
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

ACTIVITY_PATH = Path(__file__).resolve().parents[4] / 'data' / 'hcm-activities.v1.json'


class ProfileContract(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)


class Duration(ProfileContract):
    minMinutes: int = Field(ge=5, le=720)
    suggestedMinutes: int = Field(ge=5, le=720)
    maxMinutes: int = Field(ge=5, le=720)
    classification: Literal['short', 'half_day', 'full_day']
    status: Literal['editorial_suggestion', 'operator_published']

    @model_validator(mode='after')
    def ordered(self):
        if not self.minMinutes <= self.suggestedMinutes <= self.maxMinutes:
            raise ValueError('Activity duration range is not ordered.')
        classification = 'full_day' if self.suggestedMinutes >= 360 else 'half_day' if self.suggestedMinutes >= 180 else 'short'
        if classification != self.classification:
            raise ValueError('Duration classification disagrees with suggested minutes.')
        return self


class BreakPolicy(ProfileContract):
    mealMinutes: int = Field(default=0, ge=0, le=90)
    restMinutes: int = Field(default=0, ge=0, le=60)
    status: Literal['editorial_suggestion'] = 'editorial_suggestion'
    priceIncluded: Literal[False] = False


class Activity(ProfileContract):
    kind: Literal['visit', 'meal', 'rest', 'experience', 'stay']
    experienceTypes: list[str] = Field(min_length=1, max_length=8)
    region: dict[str, str] | None = None
    primaryExperience: str | None = None
    duration: Duration | None
    breakPolicy: BreakPolicy = Field(default_factory=BreakPolicy)
    note: str = Field(min_length=1)

    @model_validator(mode='after')
    def stay_duration(self):
        if self.kind == 'stay' and self.duration is not None:
            raise ValueError('Stays have no visit duration.')
        if self.kind not in ('stay', 'experience') and self.duration is None:
            raise ValueError('Visit, meal and rest activities require a duration.')
        if self.duration and self.duration.maxMinutes < self.breakPolicy.mealMinutes + self.breakPolicy.restMinutes:
            raise ValueError('Breaks cannot exceed the activity duration.')
        return self


class Profile(ProfileContract):
    id: str
    activity: Activity


class ActivityDataset(ProfileContract):
    version: str
    catalogVersion: str
    editedAt: str
    notice: str
    places: list[Profile]


def attach_activities(catalog):
    dataset = ActivityDataset.model_validate(json.loads(ACTIVITY_PATH.read_text(encoding='utf-8')))
    ids = [p.id for p in dataset.places]
    if dataset.catalogVersion != catalog['version'] or len(ids) != len(set(ids)) or set(ids) != {p['id'] for p in catalog['places']}:
        raise ValueError('Activity profiles must match every source catalog ID and version.')
    activities = {p.id: p.activity.model_dump() for p in dataset.places}
    return {**catalog, 'activityVersion': dataset.version, 'activityNotice': dataset.notice,
            'places': [{**p, 'activity': activities[p['id']]} for p in catalog['places']]}
