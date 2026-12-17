import asyncio
import math

import pytest
from fastapi.testclient import TestClient

from app.features.travel_catalog.service import load_catalog
from app.features.travel_planning.catalog import planning_catalog
from app.features.travel_planning.rhythm import stop_place
from app.features.travel_planning.schedule import visit_slot, clock_seconds
from app.features.travel_planning.schemas import TripInput, TripRecord
from app.features.travel_planning.service import Planner
from app.features.travel_planning.routing import TravelRouting
from app.main import create_app

STATION = 'suoi-tien-food-station-120-xa-lo-ha-noi'
LONG = 'nha-hang-long-phung-suoi-tien-120-xa-lo-ha-noi'
NGOC = 'bun-bo-hue-ngoc-dung-504-506-hoang-huu-nam'


class Roads:
    """Deterministic directed road fixture; not real OSRM measurements."""
    def __init__(self):
        self.matrix_sizes = []

    def measure(self, a, b, mode):
        lat = math.radians((a['lat'] + b['lat']) / 2)
        d = math.hypot(a['lat']-b['lat'], (a['lng']-b['lng'])*math.cos(lat)) * 111195 * 1.25
        if d and a['lat'] > b['lat']: d += 30
        return {'meters': d, 'seconds': d / (1.25 if mode == 'walking' else 6), 'mode': mode}

    async def matrix(self, points, mode):
        self.matrix_sizes.append(len(points))
        return [[self.measure(a, b, mode) for b in points] for a in points]

    async def route(self, a, b, mode):
        return self.measure(a, b, mode) | {'geometry': [[a['lng'], a['lat']], [b['lng'], b['lat']]]}


def meal(kind, start, end, venue='nearby', duration=45):
    return {'kind': kind, 'start': start, 'end': end, 'venue': venue, 'durationMinutes': duration,
            'estimatedCostPerPerson': 60000}


def test_api_catalog_search_budget_meals_and_demo_switch(monkeypatch):
    with TestClient(create_app()) as client:
        items = client.get('/api/v1/places').json()['items']
        assert len(items) == 113 and sum(p.get('isDemo', False) for p in items) == 43
        assert sum(p.get('isDemo', False) and p.get('restaurant') is not None for p in items) == 38
        assert sum(p.get('isSimulatedLocation', False) for p in items) == 26
        filtered = client.get('/api/v1/places', params={'q': 'bun bo', 'meal': 'breakfast', 'max_budget': 100000}).json()['items']
        assert filtered
        assert all(p['mealBudgets']['breakfast']['max'] <= 100000 for p in filtered)
        assert not client.get('/api/v1/places', params={'meal':'breakfast','max_budget':1}).json()['items']
        assert all(p['category']=='Ẩm thực' for p in client.get('/api/v1/places',params={'max_budget':100000}).json()['items'])
        assert client.get('/api/v1/places', params={'meal':'invalid'}).status_code == 422
        assert client.get('/api/v1/places', params={'max_budget':-1}).status_code == 422
        assert client.get('/api/v1/places/'+STATION).json()['coordinateSource']['url'] is None
        assert any(p['id']=='hanh-dung-com-chay-man-111-113-au-co' for p in client.get('/api/v1/places',params={'vegetarian':True}).json()['items'])
    monkeypatch.setenv('APP_TRAVEL_DEMO_RESTAURANTS','false')
    monkeypatch.setenv('APP_TRAVEL_DEMO_TOURISM','false')
    assert len(load_catalog()['places']) == 70
    assert len(planning_catalog()[2]) == 32


def test_meal_matching_uses_service_windows_minimum_duration_and_meal_budget():
    places = planning_catalog()[2]
    trip = {'dayRhythm':{'meals':[meal('breakfast','08:00','10:00',duration=15)],'rest':None}}
    assert stop_place(places[LONG], {'mealType':'breakfast'}, trip) is None
    p = stop_place(places[STATION], {'mealType':'breakfast'}, trip)
    assert p['minutes'] == 25  # minimum fixture duration; do not squeeze into 15 minutes
    assert p['planningPrice'] == places[STATION]['mealBudgets']['breakfast']['max']
    assert p['priceEstimated']
    assert visit_slot(clock_seconds('08:00'), p, 0) is not None
    trip['dayRhythm']['meals'] = [meal('lunch','14:00','17:00')]
    p = stop_place(places[NGOC], {'mealType':'lunch'}, trip)
    assert visit_slot(clock_seconds('14:00'), p, 0) is None  # closed lunch service, despite evening reopening


def test_full_day_suoi_tien_gets_two_external_meals_with_demo_costs_and_revalidation():
    places = planning_catalog()[2]
    visit = places['suoi-tien']
    values = {'name':'Suối Tiên demo','startDate':'2026-12-14','dayCount':1,'dailyKm':8,'totalKm':8,'budget':1000000,
              'travelers':1,'allowUnknownPrices':True,'startTime':'08:00','endTime':'21:00','origin':{'name':'Khởi hành tại cụm','lat':visit['lat'],'lng':visit['lng']},
              'modes':['walking','driving'],'requiredPlaceIds':['suoi-tien'],'dayRhythm':{'meals':[
                  meal('breakfast','08:00','09:30'),meal('lunch','11:30','13:00','provided'),meal('dinner','17:30','20:00',duration=60)]}}
    roads = Roads()
    planner = Planner(roads)
    result = asyncio.run(planner.generate(TripInput(**values)))
    assert max(roads.matrix_sizes) <= 22  # far-away central restaurants must be pruned before network calls
    assert result['trip'], result.get('issues')
    trip = result['trip']; summary = trip['planning']['summary']; day = summary['days'][0]
    assert summary['violations'] == [] and 0 < summary['km'] <= 8 and summary['cost'] <= values['budget']
    assert {s['mealType'] for s in day['stops'] if s.get('mealType')} == {'breakfast','dinner'}
    assert len([s for s in day['stops'] if s['activityKind']=='visit']) == 1
    assert day['estimatedCost'] > 0
    assert all(s['priceBasis']=='simulated' for s in day['stops'] if s.get('mealType'))
    assert any('giả lập' in w for w in result['warnings'])
    assert all(s['isSimulatedLocation'] for s in day['stops'] if s.get('mealType'))
    again = asyncio.run(planner.validate(TripRecord(**trip)))
    assert again['trip'] and again['trip']['planning']['summary']['violations'] == []
    for changes in [{'dailyKm':0.05}, {'totalKm':0.05}, {'budget':1}]:
        denied = asyncio.run(planner.generate(TripInput(**(values | changes)), candidate_ids=['suoi-tien', STATION, LONG]))
        assert denied['trip'] is None


def test_batched_road_matrix_keeps_directed_edges_unreachable_and_fallback_cells(monkeypatch):
    points = [{'lat':10.7+i*.001,'lng':106.7,'index':i} for i in range(45)]
    calls = []
    adapter = TravelRouting(max_table_points=22)

    async def request(mode, service, chunk, params):
        assert len(chunk) <= 22
        calls.append(len(chunk))
        matrix = [[a['index']*1000+b['index']+1 for b in chunk] for a in chunk]
        fallbacks = []
        for i,a in enumerate(chunk):
            for j,b in enumerate(chunk):
                if (a['index'],b['index']) == (3,17): matrix[i][j] = None
                if (a['index'],b['index']) == (4,8): fallbacks.append([i,j])
        return {'code':'Ok','distances':matrix,'durations':matrix,'fallback_speed_cells':fallbacks}

    monkeypatch.setattr(adapter,'_request',request)
    matrix = asyncio.run(adapter.matrix(points,'driving'))
    assert len(calls) == 14
    assert matrix[3][17] is None and matrix[4][8] is None
    assert matrix[44][2]['meters'] == 44003 and matrix[2][44]['meters'] == 2045
    assert all(matrix[i][j] is not None for i in range(45) for j in range(45) if (i,j) not in [(3,17),(4,8)])
    with pytest.raises(ValueError): asyncio.run(adapter.matrix(points*3,'driving'))
