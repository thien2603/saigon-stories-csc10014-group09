import asyncio
import copy
from contextlib import asynccontextmanager

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.errors import AppError
from app.features.accounts.router import get_accounts
from app.features.accounts.service import AccountStore
from app.features.travel_planning import routing, service
from app.features.travel_planning.catalog import quality_report
from app.features.travel_planning.routing import get_travel_routing, TravelRouting
from app.features.travel_planning.schemas import TripInput, TripRecord
from app.features.travel_planning.router import bounded, planning_lock
from app.features.travel_planning.grouping import assign_days, cluster_info
from app.main import create_app

INPUT = {'name': 'Kiểm thử lịch', 'startDate': '2026-11-30', 'dayCount': 2, 'dailyKm': 10, 'totalKm': 20,
         'budget': 1_000_000, 'travelers': 2, 'startTime': '08:30', 'endTime': '19:00',
         'origin': {'name': 'Khởi hành', 'lat': 10.7758, 'lng': 106.7004}, 'modes': ['walking', 'driving']}


class Roads:
    def __init__(self, unreachable=False, final_multiplier=1):
        self.unreachable = unreachable
        self.final_multiplier = final_multiplier
        self.calls = []

    def measure(self, a, b, mode):
        same = a['lat'] == b['lat'] and a['lng'] == b['lng']
        distance = 0 if same else 200 + abs(a['lat'] - b['lat']) * 100000 + (100 if a['lat'] > b['lat'] else 0)
        return {'meters': distance, 'seconds': distance / (1 if mode == 'walking' else 6), 'mode': mode}

    async def matrix(self, points, mode):
        self.calls.append(('matrix', len(points), mode))
        return [[None if self.unreachable and i != j else self.measure(a, b, mode) for j, b in enumerate(points)] for i, a in enumerate(points)]

    async def route(self, a, b, mode):
        self.calls.append(('route', mode))
        edge = self.measure(a, b, mode)
        return edge | {'meters': edge['meters'] * self.final_multiplier, 'seconds': edge['seconds'] * self.final_multiplier,
                       'geometry': [[a['lng'], a['lat']], [b['lng'], b['lat']]]}


@pytest.fixture
def catalog(monkeypatch):
    places = {f'p{i}': {'id': f'p{i}', 'name': f'Điểm {i}', 'category': 'Văn hóa', 'lat': 10.776 + i * .001, 'lng': 106.7004,
                        'minutes': 45, 'planningPrice': 10000, 'planningEligible': True,
                        'weekly': {str(d): [[420, 1200]] for d in range(7)}} for i in range(1, 5)}
    monkeypatch.setattr(service, 'planning_catalog', lambda: ({'version': 'test'}, {'version': 'test', 'notice': 'Chưa xác minh cổng vào.'}, places))
    return places


def generate(values=None, roads=None):
    return asyncio.run(service.Planner(roads or Roads()).generate(TripInput(**(INPUT | (values or {})))))


def test_curated_projection_has_sourced_recreation_and_explicit_pending_data():
    quality = quality_report(include_demo=False)
    assert quality['total'] == 32
    assert quality['eligible'] == 28
    assert 0 < quality['withKnownPrice'] < quality['eligible']
    assert len({p['id'] for p in quality['items']}) == 32
    recreation = {'jump-arena-him-lam', 'vincom-ice-rink-landmark-81', 'cau-anh-sao', 'ho-con-rua', 'vinhomes-central-park'}
    assert {p['id'] for p in quality['items'] if p['eligible'] and not p['isDemo']} >= recreation
    assert all(p['sources'] and p['checkedAt'] for p in quality['items'])
    assert next(p for p in quality['items'] if p['id'] == 'post-office')['reasons']


@pytest.mark.parametrize('change', [
    {'dayCount': 5}, {'travelers': 0}, {'modes': []}, {'modes': ['motorbike']},
    {'dailyKm': float('inf')}, {'startTime': '20:00', 'endTime': '08:00'},
    {'startDate': '2026-02-30'}, {'origin': {'lat': 90, 'lng': 106.7}},
    {'requiredPlaceIds': ['p1', 'p1']}, {'name': '   '},
])
def test_trip_contract_rejects_invalid_requests(change):
    with pytest.raises(ValidationError):
        TripInput(**(INPUT | change))


def test_four_days_generate_validate_regroup_and_optimize_without_relaxing_caps(catalog):
    values = {'dayCount':4,'requiredPlaceIds':list(catalog),'budget':100000,'regionPolicy':'none'}
    result = generate(values)
    assert result['trip'], result.get('issues')
    trip = result['trip']
    assert len(trip['days']) == 4 and all(d['stops'] for d in trip['days'])
    assert trip['planning']['summary']['violations'] == []
    assert trip['planning']['summary']['cost'] == 80000
    assert trip['totalKm'] == INPUT['totalKm'] and trip['budget'] == 100000
    planner = service.Planner(Roads())
    assert asyncio.run(planner.validate(TripRecord(**trip)))['trip']
    assert asyncio.run(planner.regroup(TripRecord(**trip),3))['trip']
    assert asyncio.run(planner.optimize(TripRecord(**trip),3,True))['trip']
    assert generate(values | {'budget':79999})['trip'] is None


def test_ai_day_contract_matches_four_day_planner_limit():
    from app.features.travel_ai.schemas import TripPatch
    assert TripPatch(dayCount=4).dayCount == 4
    with pytest.raises(ValidationError): TripPatch(dayCount=5)


def test_backend_generation_uses_network_edges_and_rechecks_final_geometry(catalog):
    roads = Roads()
    result = generate(roads=roads)
    assert result['status'] == 'tentative'
    trip = result['trip']
    assert TripRecord(**trip).dayCount == 2
    summary = trip['planning']['summary']
    assert summary['stops'] == 4
    assert summary['violations'] == []
    assert summary['km'] == pytest.approx(sum(d['km'] for d in summary['days']))
    assert all(d['returnKm'] > 0 for d in summary['days'])
    assert all(leg['geometry'] for d in summary['days'] for leg in d['legs'])
    assert len([c for c in roads.calls if c[0] == 'matrix']) == 2
    assert len([c for c in roads.calls if c[0] == 'route']) == 6
    assert trip['planning']['snapshot'] == service.snapshot(trip)


def test_no_route_never_becomes_zero_distance_or_fake_plan(catalog):
    roads = Roads(unreachable=True)
    result = generate(roads=roads)
    assert result['status'] == 'no_plan_found' and result['trip'] is None
    assert not any(c[0] == 'route' for c in roads.calls)


def test_closed_required_point_is_not_silently_dropped(catalog):
    catalog['p1']['weekly']['0'] = []
    result = generate({'requiredPlaceIds': ['p1'], 'dayCount': 1})
    assert result['status'] == 'no_plan_found'
    assert any('Điểm 1' in issue for issue in result['issues'])
    two_days = generate({'requiredPlaceIds': ['p1'], 'dayCount': 2})['trip']
    assert all(s['placeId'] != 'p1' for s in two_days['days'][0]['stops'])
    assert any(s['placeId'] == 'p1' for s in two_days['days'][1]['stops'])


def test_unknown_price_requires_opt_in_and_is_never_claimed_as_full_budget(catalog):
    catalog['p1']['planningPrice'] = None
    assert generate({'requiredPlaceIds': ['p1']})['trip'] is None
    result = generate({'requiredPlaceIds': ['p1'], 'allowUnknownPrices': True})
    assert result['trip']['planning']['summary']['unknownCosts'] == 1
    assert any('Chưa thể xác nhận' in w for w in result['warnings'])


def test_return_leg_and_whole_trip_cap_are_both_enforced(catalog):
    result = generate({'dailyKm': .3, 'requiredPlaceIds': ['p1']})
    assert result['trip'] is None  # outbound + asymmetric return, not outbound alone
    result = generate({'dailyKm': 10, 'totalKm': .3, 'requiredPlaceIds': ['p1']})
    assert result['trip'] is None


def test_final_route_revalidation_rejects_matrix_underestimate(catalog):
    result = generate({'dailyKm': 2, 'totalKm': 4}, roads=Roads(final_multiplier=100))
    assert result['status'] == 'no_plan_found'
    assert any('Tuyến cuối' in s for s in result['issues'])


def test_split_opening_windows_wait_until_afternoon_and_finish_before_closing(catalog):
    catalog['p1']['weekly']['0'] = [[480, 690], [780, 1020]]
    catalog['p1']['minutes'] = 90
    for key in list(catalog):
        if key != 'p1': del catalog[key]
    result = generate({'dayCount': 1, 'startTime': '10:55', 'requiredPlaceIds': ['p1']})
    stop = result['trip']['planning']['summary']['days'][0]['stops'][0]
    assert stop['arrival'] == '13:00' and stop['departure'] == '14:30'
    assert stop['waitMinutes'] > 100


def test_last_admission_and_individual_day_limit_are_checked(catalog):
    catalog['p1']['lastEntry'] = 9 * 60
    assert generate({'dayCount': 1, 'startTime': '10:00', 'requiredPlaceIds': ['p1']})['trip'] is None
    catalog['p1']['lastEntry'] = None
    trip = generate()['trip']
    trip['days'][0]['limitKm'] = .01
    result = asyncio.run(service.Planner(Roads()).validate(TripRecord(**trip)))
    assert result['trip'] is None
    assert any('km trong ngày' in issue for issue in result['issues'])


def test_no_route_on_final_geometry_invalidates_entire_result(catalog):
    class FailedFinal(Roads):
        async def route(self, *args): return None
    assert generate(roads=FailedFinal())['trip'] is None


def test_validate_ignores_forged_cached_metrics_and_preserves_progress(catalog):
    trip = generate()['trip']
    trip['days'][0]['stops'][0]['status'] = 'done'
    trip['planning']['summary']['km'] = 0
    result = asyncio.run(service.Planner(Roads()).validate(TripRecord(**trip)))
    assert result['trip']['planning']['summary']['km'] > 0
    assert result['trip']['days'][0]['stops'][0]['status'] == 'done'


def test_api_contract_and_routing_errors_are_explicit(monkeypatch):
    app = create_app()
    app.dependency_overrides[get_travel_routing] = lambda: Roads()
    with TestClient(app) as client:
        assert client.get('/api/v1/travel/planning-catalog').json()['total'] == 103
        assert client.post('/api/v1/travel/plans', json=INPUT | {'dayCount': 10}).status_code == 422
        result = client.post('/api/v1/travel/plans', json=INPUT)
        assert result.status_code == 200 and result.json()['trip']['planning']['source'] == 'OSRM / OpenStreetMap'
        assert client.post('/api/v1/travel/plans/validate', json=result.json()['trip']).status_code == 200
        class Unavailable(Roads):
            async def matrix(self, *args): raise AppError('Routing unavailable', status_code=503, code='routing_unavailable')
        app.dependency_overrides[get_travel_routing] = lambda: Unavailable()
        assert client.post('/api/v1/travel/plans', json=INPUT).status_code == 503


def test_library_schema_rejects_invalid_stops_without_overwriting_saved_data(tmp_path):
    app = create_app()
    store = AccountStore(str(tmp_path / 'accounts.sqlite3'))
    app.dependency_overrides[get_accounts] = lambda: store
    app.dependency_overrides[get_travel_routing] = lambda: Roads()
    headers = {'X-Saigon-Client': 'web', 'Origin': 'http://127.0.0.1:5173'}
    with TestClient(app) as client:
        user = client.post('/api/v1/auth/register', headers=headers, json={'email': 'test@example.com', 'name': 'Test', 'password': 'test-password-123'}).json()
        headers['X-CSRF-Token'] = user['csrfToken']
        trip = client.post('/api/v1/travel/plans', json=INPUT).json()['trip']
        payload = {'revision': 0, 'data': {'trips': [trip]}}
        assert client.put('/api/v1/me/library', headers=headers, json=payload).status_code == 200
        saved = client.get('/api/v1/me/library').json()
        assert saved['data']['trips'][0]['planning']['summary']['km'] > 0
        payload['revision'] = 1
        payload['data']['trips'][0]['days'][0]['stops'][0]['placeId'] = 'made-up-place'
        assert client.put('/api/v1/me/library', headers=headers, json=payload).status_code == 422
        assert client.get('/api/v1/me/library').json()['revision'] == 1


@pytest.mark.parametrize('bad', [-10, float('inf'), '12'])
def test_osrm_adapter_rejects_invalid_matrix_measurements(monkeypatch, bad):
    async def fake_request(*args): return {'code': 'Ok', 'distances': [[0, bad], [100, 0]], 'durations': [[0, 60], [60, 0]]}
    adapter = TravelRouting()
    monkeypatch.setattr(adapter, '_request', fake_request)
    with pytest.raises(AppError):
        asyncio.run(adapter.matrix([INPUT['origin'], INPUT['origin']], 'walking'))


def test_osrm_adapter_keeps_asymmetric_null_edges_and_rejects_fallback_speed(monkeypatch):
    async def fake_request(*args): return {'code': 'Ok', 'distances': [[0, 100], [250, 0]], 'durations': [[0, 60], [130, 0]], 'fallback_speed_cells': [[0, 1]]}
    adapter = TravelRouting()
    monkeypatch.setattr(adapter, '_request', fake_request)
    matrix = asyncio.run(adapter.matrix([INPUT['origin'], INPUT['origin']], 'walking'))
    assert matrix[0][1] is None
    assert matrix[1][0]['meters'] == 250


def test_osrm_http_contract_profiles_coordinates_and_geometry(monkeypatch):
    requests = []
    def handler(request):
        requests.append(request)
        if '/table/' in request.url.path:
            return httpx.Response(200, json={'code': 'Ok', 'distances': [[0, 100], [200, 0]], 'durations': [[0, 60], [120, 0]]})
        return httpx.Response(200, json={'code': 'Ok', 'routes': [{'distance': 105, 'duration': 61, 'geometry': {'type': 'LineString', 'coordinates': [[106.7004, 10.7758], [106.701, 10.776]]}}]})
    @asynccontextmanager
    async def client():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as transport:
            yield transport
    monkeypatch.setattr(routing, 'create_http_client', client)
    async def exercise():
        adapter = TravelRouting()
        points = [INPUT['origin'], {'lat': 10.776, 'lng': 106.701}]
        matrix = await adapter.matrix(points, 'walking')
        await adapter.matrix(points, 'walking')  # cache
        route = await adapter.route(*points, 'driving')
        return matrix, route
    matrix, route = asyncio.run(exercise())
    assert matrix[1][0]['meters'] == 200 and route['meters'] == 105
    assert len(requests) == 2
    assert '/routed-foot/table/' in requests[0].url.path
    assert requests[0].url.params['annotations'] == 'distance,duration'
    assert '/routed-car/route/' in requests[1].url.path
    assert requests[1].url.params['geometries'] == 'geojson'


def test_busy_planner_rejects_work_without_leaking_coroutines():
    async def exercise():
        async with planning_lock:
            with pytest.raises(AppError) as error:
                await bounded(asyncio.sleep(0))
            assert error.value.code == 'planner_busy'
        assert await bounded(asyncio.sleep(0, result='recovered')) == 'recovered'
    asyncio.run(exercise())


def test_planner_timeout_releases_capacity(monkeypatch):
    timeout = asyncio.timeout
    monkeypatch.setattr(asyncio, 'timeout', lambda _seconds: timeout(.01))
    async def exercise():
        with pytest.raises(AppError) as error:
            await bounded(asyncio.sleep(.1))
        assert error.value.status_code == 504
        assert not planning_lock.locked()
    asyncio.run(exercise())


def two_regions(catalog):
    template = copy.deepcopy(catalog['p1'])
    catalog.clear()
    for i in range(6):
        catalog[f'p{i+1}'] = template | {'id': f'p{i+1}', 'name': f'Điểm {i+1}',
                                        'lat': 10.777 + (0 if i < 3 else .09) + (i % 3) * .001}
    return catalog


def test_far_stop_is_assigned_with_its_neighbors_on_another_day(catalog):
    two_regions(catalog)
    roads = Roads()
    result = generate({'requiredPlaceIds': list(catalog), 'dailyKm': 40, 'totalKm': 70}, roads)
    assert result['trip'], result['issues']
    trip = result['trip']
    groups = [{s['placeId'] for s in d['stops']} for d in trip['days']]
    assert groups == [{'p1', 'p2', 'p3'}, {'p4', 'p5', 'p6'}]
    for day in trip['planning']['summary']['days']:
        assert day['cluster']['spreadKm'] <= 3
    # The remote day still pays for outbound/return travel from the lodging.
    assert trip['planning']['summary']['days'][1]['km'] > 18


def test_remote_required_point_cannot_be_forced_into_a_nearby_day(catalog):
    two_regions(catalog)
    result = generate({'dayCount': 1, 'requiredPlaceIds': ['p1', 'p4'], 'dailyKm': 100, 'totalKm': 100})
    assert result['trip'] is None
    assert any('bán kính 3 km' in issue for issue in result['issues'])


def test_three_and_four_km_are_different_hard_limits(catalog):
    catalog['p2']['lat'] = catalog['p1']['lat'] + .03
    result = generate({'dayCount': 1, 'requiredPlaceIds': ['p1', 'p2'], 'dailyKm': 50, 'totalKm': 50, 'clusterRadiusKm': 3})
    # Other candidates are close to p1, so none can bridge the distant point as medoid.
    assert result['trip'] is None
    result = generate({'dayCount': 1, 'requiredPlaceIds': ['p1', 'p2'], 'dailyKm': 50, 'totalKm': 50, 'clusterRadiusKm': 4})
    assert result['trip'] is not None
    assert result['trip']['planning']['summary']['days'][0]['cluster']['spreadKm'] <= 4


def test_proximity_chain_is_not_treated_as_one_three_km_group(catalog):
    for i, place in enumerate(catalog.values()):
        place['lat'] = 10.777 + .023 * i
    result = generate({'dayCount': 1, 'requiredPlaceIds': list(catalog), 'dailyKm': 100, 'totalKm': 100})
    assert result['trip'] is None


def test_directed_road_detour_rejects_points_that_only_look_close_on_map(catalog):
    class Detour(Roads):
        def measure(self, a, b, mode):
            edge = super().measure(a, b, mode)
            if abs(a['lat'] - b['lat']) > 1e-9 and (a.get('id') == 'p1' or b.get('id') == 'p1'):
                edge['meters'] = 10000
            return edge
    result = generate({'dayCount': 1, 'requiredPlaceIds': ['p1', 'p2'], 'dailyKm': 100, 'totalKm': 100}, Detour())
    assert result['trip'] is None


def test_existing_road_plan_must_be_regrouped_after_invalid_manual_move(catalog):
    two_regions(catalog)
    trip = generate({'requiredPlaceIds': list(catalog), 'dailyKm': 40, 'totalKm': 70})['trip']
    # Simulate the reported bug: one remote point is mixed into the city-center day.
    moved = trip['days'][1]['stops'].pop()
    moved['locked'] = False
    trip['days'][0]['stops'].append(moved)
    for day in trip['days']:
        for stop in day['stops']: stop['locked'] = False
    old = copy.deepcopy(trip)
    invalid = asyncio.run(service.Planner(Roads()).validate(TripRecord(**trip)))
    assert invalid['trip'] is None
    regrouped = asyncio.run(service.Planner(Roads()).regroup(TripRecord(**trip), 3))
    assert regrouped['trip'] is not None
    assert trip == old
    assert {s['id'] for d in regrouped['trip']['days'] for s in d['stops']} == {s['id'] for d in trip['days'] for s in d['stops']}
    assert [{s['placeId'] for s in d['stops']} for d in regrouped['trip']['days']] == [{'p1', 'p2', 'p3'}, {'p4', 'p5', 'p6'}]


def test_regroup_preserves_locked_day_and_position_and_rejects_started_trips(catalog):
    two_regions(catalog)
    trip = generate({'requiredPlaceIds': list(catalog), 'dailyKm': 40, 'totalKm': 70})['trip']
    trip['days'].reverse()
    fixed = trip['days'][0]['stops'][0]
    # All mandatory points are initially locked. Changing day IDs does not change dates.
    result = asyncio.run(service.Planner(Roads()).regroup(TripRecord(**trip), 3))
    assert result['trip']['days'][0]['stops'][0]['id'] == fixed['id']
    trip['days'][0]['stops'][0]['status'] = 'done'
    with pytest.raises(AppError) as error:
        asyncio.run(service.Planner(Roads()).regroup(TripRecord(**trip), 3))
    assert error.value.status_code == 409


def test_day_assignment_matches_exhaustive_solution_for_small_network():
    from itertools import product
    options = [
        [{'mask': 0, 'km': 0, 'cost': 0, 'stops': []}, {'mask': 3, 'km': 3, 'cost': 10, 'stops': ['a','b']}, {'mask': 4, 'km': 22, 'cost': 10, 'stops': ['c']}],
        [{'mask': 0, 'km': 0, 'cost': 0, 'stops': []}, {'mask': 3, 'km': 3, 'cost': 10, 'stops': ['a','b']}, {'mask': 12, 'km': 23, 'cost': 20, 'stops': ['c','d']}],
    ]
    feasible = [sum(d['km'] for d in pair) for pair in product(*options) if not pair[0]['mask'] & pair[1]['mask'] and pair[0]['mask'] | pair[1]['mask'] == 15]
    days = assign_days(options, 15, 0, [{'id':'d1'}, {'id':'d2'}], 30, 100)
    assert days == [{'id':'d1','stops':['a','b']}, {'id':'d2','stops':['c','d']}]
    assert min(feasible) == 26
    assert assign_days(options, 15, 0, [{'id':'d1'}, {'id':'d2'}], 25, 100) is None


def test_regroup_endpoint_returns_proposal_without_mutating_input():
    app = create_app()
    app.dependency_overrides[get_travel_routing] = lambda: Roads()
    with TestClient(app) as client:
        trip = client.post('/api/v1/travel/plans', json=INPUT).json()['trip']
        original = copy.deepcopy(trip)
        response = client.post('/api/v1/travel/plans/regroup', json={'trip': trip, 'clusterRadiusKm': 4})
        assert response.status_code == 200
        assert response.json()['trip']['clusterRadiusKm'] == 4
        assert trip == original
        assert client.post('/api/v1/travel/plans', json=INPUT | {'clusterRadiusKm': 10}).status_code == 422
