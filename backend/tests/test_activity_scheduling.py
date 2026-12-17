"""Activity constraints use fixed roads and an exhaustive small-route oracle."""
import asyncio
import copy
import json
from itertools import permutations

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.errors import AppError
from app.features.accounts.router import get_accounts
from app.features.accounts.service import AccountStore
from app.features.travel_catalog import activities as profile_data
from app.features.travel_catalog.service import load_catalog
from app.features.travel_planning import service
from app.features.travel_planning.activities import activity_places
from app.features.travel_planning.catalog import planning_catalog
from app.features.travel_planning.optimization import shortest_day
from app.features.travel_planning.routing import get_travel_routing
from app.features.travel_planning.schedule import visit_slot
from app.features.travel_planning.schemas import TripInput, TripRecord
from app.main import create_app
from test_travel_planning import INPUT, Roads


@pytest.fixture
def activities(monkeypatch):
    source, profile, canonical = planning_catalog()
    template = canonical['saigon-zoo']
    places = {}
    for i, key in enumerate(('long', 'short', 'food')):
        places[key] = copy.deepcopy(template) | {'id': key, 'name': key, 'lat': 10.777 + i * .001,
            'planningEligible': True, 'planningPrice': 10000, 'lastEntry': None,
            'weekly': {str(d): [[420, 1320]] for d in range(7)}}
    places['short']['activity'] = copy.deepcopy(canonical['independence']['activity'])
    places['food']['activity'] = copy.deepcopy(canonical['banh-xeo-46a']['activity'])
    monkeypatch.setattr(service, 'planning_catalog', lambda: (source, profile, places))
    return places


def generate(preferences=None, roads=None, **changes):
    values = INPUT | {'dayCount': 1, 'endTime': '22:00', 'dailyKm': 40, 'totalKm': 80,
                      'requiredPlaceIds': ['long'], 'activityPreferences': preferences or []} | changes
    return asyncio.run(service.Planner(roads or Roads()).generate(TripInput(**values)))


def full_day():
    return [{'placeId': 'long', 'durationMinutes': 420}]


def test_every_source_place_has_a_valid_profile_without_invented_source_facts():
    raw = json.loads(profile_data.ACTIVITY_PATH.with_name('hcm-places.v1.json').read_text(encoding='utf-8-sig'))
    catalog = load_catalog(include_demo=False)
    assert len(catalog['places']) == 70
    assert catalog['sourceActivityVersion'] == '1.1.0'
    base_ids = {p['id'] for p in raw['places']}
    profiles = json.loads(profile_data.ACTIVITY_PATH.with_name('hcm-schedules.v1.json').read_text(encoding='utf-8'))
    expected = raw['places']
    for p in expected:
        if p['id'] in profiles:
            p.update(profiles[p['id']])
            if p.get('hoursSource'):
                p['sources'].append({'url': p['hoursSource'], 'accessedAt':'2026-12-14', 'supports':['hours']})
    assert [{k: v for k, v in p.items() if k != 'activity'} for p in catalog['places'] if p['id'] in base_ids] == expected
    assert all(p['activity']['duration'] is None or not p['isStay'] for p in catalog['places'])
    assert all(p['activity']['duration'] or p['isStay'] or
               p['activity']['kind'] == 'experience' and p.get('planningPending') for p in catalog['places'])
    _, _, projected = planning_catalog()
    assert projected['suoi-tien']['minutes'] == 420
    assert projected['saigon-zoo']['durationClass'] == 'half_day'
    assert projected['post-office']['planningEligible']
    assert not planning_catalog(include_demo=False)[2]['post-office']['planningEligible']
    assert projected['suoi-tien']['activity']['breakPolicy']['priceIncluded'] is False


@pytest.mark.parametrize('mutation', ['duplicate', 'missing', 'version', 'duration'])
def test_invalid_profile_dataset_fails_explicitly(monkeypatch, tmp_path, mutation):
    data = json.loads(profile_data.ACTIVITY_PATH.read_text(encoding='utf-8'))
    if mutation == 'duplicate': data['places'].append(data['places'][0])
    if mutation == 'missing': data['places'].pop()
    if mutation == 'version': data['catalogVersion'] = 'invalid'
    if mutation == 'duration': data['places'][0]['activity']['duration']['maxMinutes'] = 5
    target = tmp_path / 'profiles.json'
    target.write_text(json.dumps(data), encoding='utf-8')
    monkeypatch.setattr(profile_data, 'ACTIVITY_PATH', target)
    with pytest.raises(ValueError): load_catalog()


def test_half_day_keeps_duration_and_can_include_another_visit(activities):
    result = generate(requiredPlaceIds=['long', 'short'])
    assert result['trip'], result['issues']
    day = result['trip']['planning']['summary']['days'][0]
    assert {s['placeId'] for s in day['stops']} >= {'long', 'short'}
    stop = next(s for s in day['stops'] if s['placeId'] == 'long')
    assert stop['durationMinutes'] == 240 and stop['durationClass'] == 'half_day'
    assert [b['kind'] for b in stop['internalBlocks']] == ['rest']


def test_full_day_is_only_visit_but_allows_a_separate_meal(activities):
    result = generate(full_day(), requiredPlaceIds=['long', 'food'])
    assert result['trip'], result['issues']
    day = result['trip']['planning']['summary']['days'][0]
    assert {s['placeId'] for s in day['stops']} == {'long', 'food'}
    stop = next(s for s in day['stops'] if s['placeId'] == 'long')
    assert stop['durationMinutes'] == 420 and stop['durationClass'] == 'full_day'
    assert {b['kind'] for b in stop['internalBlocks']} == {'meal', 'rest'}
    assert day['cost'] == 40000  # two real places * two people, no invented lunch charge
    assert len(day['legs']) == 3  # internal lunch/rest do not become route nodes
    assert day['totalMinutes'] == pytest.approx(day['activityMinutes'] + day['travel'] + day['waitingMinutes'])
    assert day['activityMinutes'] == 480 and day['internalBreakMinutes'] == 90
    for block in stop['internalBlocks']:
        assert stop['arrival'] <= block['start'] < block['end'] <= stop['departure']
        assert block['priceIncluded'] is False and block['contained'] is True
    assert any('không có nghĩa' in w for w in result['warnings'])


def test_two_required_visits_cannot_share_a_full_day_even_when_time_would_fit(activities):
    assert generate(full_day(), requiredPlaceIds=['long', 'short'])['trip'] is None
    result = generate(full_day(), requiredPlaceIds=['long', 'short'], dayCount=2)
    assert result['trip']
    groups = [{s['placeId'] for s in day['stops']} for day in result['trip']['days']]
    assert not any({'long', 'short'} <= group for group in groups)


def test_full_day_is_not_truncated_to_fit_closing_or_return_deadline(activities):
    activities['long']['weekly']['0'] = [[540, 900]]
    result = generate(full_day())
    assert result['trip'] is None
    assert any('không tự rút ngắn' in i for i in result['issues'])
    activities['long']['weekly']['0'] = [[420, 1320]]
    assert generate(full_day(), endTime='15:30')['trip'] is None


def test_morning_and_afternoon_windows_apply_to_the_entire_visit(activities):
    morning = [{'placeId': 'long', 'durationMinutes': 180, 'timeWindow': {'start': '08:00', 'end': '12:00'}}]
    result = generate(morning)
    assert result['trip']
    stop = next(s for s in result['trip']['planning']['summary']['days'][0]['stops'] if s['placeId'] == 'long')
    assert '08:00' <= stop['arrival'] < stop['departure'] <= '12:00'
    afternoon = [{'placeId': 'long', 'durationMinutes': 240, 'timeWindow': {'start': '13:00', 'end': '18:00'}}]
    result = generate(afternoon)
    stop = next(s for s in result['trip']['planning']['summary']['days'][0]['stops'] if s['placeId'] == 'long')
    assert stop['arrival'] >= '13:00' and stop['departure'] <= '18:00'
    morning[0]['durationMinutes'] = 360
    assert generate(morning)['trip'] is None


def test_activity_cannot_bridge_a_lunch_closure(activities):
    p = activity_places(activities, full_day())['long']
    p['weekly']['0'] = [[480, 690], [780, 1080]]
    assert visit_slot(480 * 60, p, 0) is None


def test_turning_off_internal_breaks_does_not_shorten_or_move_the_visit(activities):
    first = generate(full_day())['trip']['planning']['summary']['days'][0]
    second = generate([full_day()[0] | {'includeInternalBreaks': False}])['trip']['planning']['summary']['days'][0]
    a = next(s for s in first['stops'] if s['placeId'] == 'long')
    b = next(s for s in second['stops'] if s['placeId'] == 'long')
    assert b['internalBlocks'] == []
    assert (a['arrival'], a['departure'], first['km'], first['cost']) == (b['arrival'], b['departure'], second['km'], second['cost'])


@pytest.mark.parametrize('minutes', [360, 420, 480])
def test_internal_blocks_never_overlap_or_extend_the_parent(activities, minutes):
    result = generate([{'placeId': 'long', 'durationMinutes': minutes}])
    assert result['trip']
    stop = next(s for s in result['trip']['planning']['summary']['days'][0]['stops'] if s['placeId'] == 'long')
    blocks = stop['internalBlocks']
    assert len(blocks) == 2
    assert blocks[0]['endSeconds'] <= blocks[1]['startSeconds']
    assert blocks[-1]['endSeconds'] - blocks[0]['startSeconds'] <= minutes * 60


def test_long_activity_rechecks_final_route_and_return_deadline(activities):
    assert generate(full_day(), endTime='15:50')['trip']
    result = generate(full_day(), endTime='15:50', roads=Roads(final_multiplier=10))
    assert result['trip'] is None and any('Tuyến cuối' in issue for issue in result['issues'])


def test_regroup_keeps_duration_window_and_contained_break_preferences(activities):
    prefs = [full_day()[0] | {'timeWindow': {'start': '08:00', 'end': '18:00'}}]
    trip = generate(prefs, requiredPlaceIds=['long', 'short'], dayCount=2)['trip']
    original = copy.deepcopy(trip)
    result = asyncio.run(service.Planner(Roads()).regroup(TripRecord(**trip), 3))
    assert result['trip']
    assert result['trip']['activityPreferences'] == trip['activityPreferences']
    assert trip == original
    stop = next(s for d in result['trip']['planning']['summary']['days'] for s in d['stops'] if s['placeId'] == 'long')
    assert stop['durationMinutes'] == 420
    assert stop['arrival'] >= '08:00' and stop['departure'] <= '18:00'


@pytest.mark.parametrize('preference', [
    {'placeId': 'long', 'durationMinutes': 0}, {'placeId': 'long', 'durationMinutes': 240.5},
    {'placeId': 'long', 'durationMinutes': True},
    {'placeId': 'long', 'timeWindow': {'start': '15:00', 'end': '10:00'}},
    {'placeId': 'long', 'timeWindow': {'start': '25:00', 'end': '26:00'}},
])
def test_malformed_activity_contract_is_rejected(preference):
    with pytest.raises(ValidationError): TripInput(**(INPUT | {'requiredPlaceIds': ['long'], 'activityPreferences': [preference]}))


def test_preferences_must_be_unique_mandatory_and_within_profile_range(activities):
    with pytest.raises(ValidationError): TripInput(**(INPUT | {'activityPreferences': full_day()}))
    with pytest.raises(ValidationError): generate(full_day() * 2)
    with pytest.raises(AppError, match='thời lượng'): generate([{'placeId': 'long', 'durationMinutes': 60}])
    with pytest.raises(AppError, match='chưa thuộc'): generate([{'placeId': 'missing'}], requiredPlaceIds=['missing'])


def test_validation_recomputes_duration_and_rejects_an_inserted_visit(activities):
    trip = generate(full_day())['trip']
    original = copy.deepcopy(trip)
    trip['planning']['summary']['days'][0]['stops'][0]['durationMinutes'] = 1
    result = asyncio.run(service.Planner(Roads()).validate(TripRecord(**trip)))
    assert next(s for s in result['trip']['planning']['summary']['days'][0]['stops'] if s['placeId'] == 'long')['durationMinutes'] == 420
    trip['days'][0]['stops'].append({'id': 'extra', 'placeId': 'short', 'mode': 'walking'})
    result = asyncio.run(service.Planner(Roads()).validate(TripRecord(**trip)))
    assert result['trip'] is None and any('duy nhất' in i for i in result['issues'])
    assert original['activityPreferences'][0]['durationMinutes'] == 420


def test_optimizer_matches_exhaustive_orders_with_activity_window(activities):
    trip = generate(requiredPlaceIds=['long', 'short', 'food'])['trip']
    for stop in trip['days'][0]['stops']: stop['locked'] = False
    places = activity_places(activities, [{'placeId': 'long', 'timeWindow': {'start': '13:00', 'end': '18:00'}}])
    trip['activityPreferences'] = [{'placeId': 'long', 'timeWindow': {'start': '13:00', 'end': '18:00'}}]
    points, index, tables = asyncio.run(service.Planner(Roads()).prepare(trip, list(places), places))
    best = shortest_day(trip, 0, trip['days'][0]['stops'], places, index, tables)
    assert best
    lengths = []
    for order in permutations(trip['days'][0]['stops']):
        fixed = copy.deepcopy(trip)
        fixed['days'][0]['stops'] = list(order)
        summary = service.Planner(Roads()).evaluate(fixed, places, index, tables)
        if not summary['violations']: lengths.append(summary['km'] * 1000)
    assert best['meters'] == pytest.approx(min(lengths))


def test_api_library_reload_and_optimization_preserve_activity_preferences(tmp_path):
    app = create_app()
    app.dependency_overrides[get_travel_routing] = lambda: Roads()
    accounts = AccountStore(str(tmp_path / 'accounts.sqlite3'))
    app.dependency_overrides[get_accounts] = lambda: accounts
    with TestClient(app) as client:
        headers = {'X-Saigon-Client': 'web'}
        auth = client.post('/api/v1/auth/register', headers=headers, json={'email': 'activity@example.com', 'name': 'Activity', 'password': 'test-password-123'}).json()
        request = INPUT | {'dayCount': 1, 'dailyKm': 100, 'totalKm': 200, 'endTime': '22:00', 'requiredPlaceIds': ['suoi-tien'],
                           'allowUnknownPrices': True,
                           'activityPreferences': [{'placeId': 'suoi-tien', 'durationMinutes': 420}]}
        result = client.post('/api/v1/travel/plans', json=request)
        assert result.status_code == 200
        trip = result.json()['trip']
        assert trip, result.json()['issues']
        saved = client.put('/api/v1/me/library', headers=headers | {'X-CSRF-Token': auth['csrfToken']},
                           json={'revision': 0, 'data': {'trips': [trip], 'favorites': [], 'draft': None}})
        assert saved.status_code == 200
        restored = client.get('/api/v1/me/library').json()['data']['trips'][0]
        assert restored['activityPreferences'] == trip['activityPreferences']
        optimized = client.post('/api/v1/travel/plans/optimize', json={'trip': restored}).json()['trip']
        assert optimized['activityPreferences'] == restored['activityPreferences']
