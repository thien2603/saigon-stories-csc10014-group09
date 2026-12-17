"""Shared catalog overlays with explicit version and ID checks."""
import json
import os
from pathlib import Path

from .activities import Activity

DEMO_PATH = Path(__file__).resolve().parents[4] / 'data' / 'hcm-restaurants.demo.v1.json'
TOURISM_PATH = DEMO_PATH.with_name('hcm-tourism.demo.v1.json')
RESORT_PATH = DEMO_PATH.with_name('hcm-resort-restaurants.demo.v1.json')
NEIGHBORHOOD_PATH = DEMO_PATH.with_name('hcm-van-thanh-restaurants.demo.v1.json')
OUTLYING_PATH = DEMO_PATH.with_name('hcm-outlying-restaurants.demo.v1.json')
RECREATION_PATH = DEMO_PATH.with_name('hcm-recreation.v1.json')
EXPLORE_PATH = DEMO_PATH.with_name('hcm-explore.v1.json')


def attach_demo(catalog, enabled=None):
    source_version, activity_version = catalog['version'], catalog['activityVersion']
    result = catalog
    for path, flag, key in [(DEMO_PATH, 'APP_TRAVEL_DEMO_RESTAURANTS', 'demoRestaurantVersion'),
                            (TOURISM_PATH, 'APP_TRAVEL_DEMO_TOURISM', 'demoTourismVersion'),
                            (RESORT_PATH, 'APP_TRAVEL_DEMO_RESTAURANTS', 'demoResortRestaurantVersion'),
                            (NEIGHBORHOOD_PATH, 'APP_TRAVEL_DEMO_RESTAURANTS', 'demoNeighborhoodRestaurantVersion'),
                            (OUTLYING_PATH, 'APP_TRAVEL_DEMO_RESTAURANTS', 'demoOutlyingRestaurantVersion'),
                            (RECREATION_PATH, None, 'recreationVersion'),
                            (EXPLORE_PATH, None, 'exploreVersion')]:
        if flag is not None and not (os.getenv(flag, 'true').lower() == 'true' if enabled is None else enabled):
            continue
        overlay = json.loads(path.read_text(encoding='utf-8'))
        ids = [p['id'] for p in overlay['places']]
        if (overlay['sourceCatalogVersion'] != source_version or overlay['sourceActivityVersion'] != activity_version
                or len(ids) != len(set(ids)) or set(ids) & {p['id'] for p in result['places']}):
            raise ValueError('Overlays must match the source catalog without duplicate IDs.')
        for p in overlay['places']:
            Activity.model_validate(p['activity'])
        result = {**result, 'sourceCatalogVersion': source_version, 'sourceActivityVersion': activity_version,
                  'version': result['version'] + '+' + overlay['version'],
                  'activityVersion': result['activityVersion'] + '+' + overlay['version'],
                  key: overlay['version'],
                  'places': [*result['places'], *overlay['places']]}
        if flag is not None:
            result['demoNotice'] = ' '.join(filter(None, [result.get('demoNotice'), overlay['notice']]))
    schedules = json.loads(DEMO_PATH.with_name('hcm-schedules.v1.json').read_text(encoding='utf-8'))
    for place in result['places']:
        if spec := schedules.get(place['id']):
            place.update(spec)
            if spec.get('hoursSource'):
                place['sources'] = [*place['sources'], {'url': spec['hoursSource'], 'accessedAt':'2026-12-14', 'supports':['hours']}]
            if place['id'] == 'double-decker-bus':
                place['activity']['duration'].update(minMinutes=75, suggestedMinutes=75, maxMinutes=75)
    enabled_fill = enabled if enabled is not None else os.getenv(
        'APP_TRAVEL_DEMO_PLANNING', os.getenv('APP_TRAVEL_DEMO_RESTAURANTS', 'true')).lower() == 'true'
    if enabled_fill:
        fill = json.loads(DEMO_PATH.with_name('hcm-planning-fill.demo.v1.json').read_text(encoding='utf-8'))
        for place in result['places']:
            patch = fill['profiles'].get(place['id'])
            if not patch:
                continue
            for key in ('price','lat','lng','minutes','weekly'):
                if key in patch and place.get(key) is not None:
                    raise ValueError(f"Remove stale demo {key} for {place['id']} before using updated data.")
            place.update(patch)
            if patch.get('plannedDuration'):
                place['activity']['duration'] = patch['plannedDuration']
                Activity.model_validate(place['activity'])
            if patch.get('mealTypes'):
                place['restaurant'] = {**(place.get('restaurant') or {}), 'mealTypes':patch['mealTypes'],
                    'budgetByMeal':patch['mealBudgets'], 'visitDuration':{'byMeal':{
                        m:{'recommended':place['minutes']} for m in patch['mealTypes']}}}
            if place['category'] in ('Trải nghiệm','Cà phê'):
                place['scheduleProfile'] = True
        result['planningFillVersion'] = fill['version']
        result['version'] += '+' + fill['version']
        result['activityVersion'] += '+' + fill['version']
        result['demoNotice'] = ' '.join(filter(None,[result.get('demoNotice'),fill['notice']]))
    return result
