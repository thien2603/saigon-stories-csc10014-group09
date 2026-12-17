"""Public catalog reader shared by HTTP endpoints and travel services."""
import json
from pathlib import Path
from .activities import attach_activities
from .demo import attach_demo

DATASET_PATH = Path(__file__).resolve().parents[4] / 'data' / 'hcm-places.v1.json'


def load_catalog(include_demo=None):
    return attach_demo(attach_activities(json.loads(DATASET_PATH.read_text(encoding='utf-8-sig'))), include_demo)
