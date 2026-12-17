import asyncio
import copy
from itertools import permutations

import pytest
from fastapi.testclient import TestClient

from app.core.errors import AppError
from app.features.travel_planning import service
from app.features.travel_planning.optimization import Label, retain, shortest_day
from app.features.travel_planning.routing import get_travel_routing
from app.features.travel_planning.schemas import TripRecord, TripInput
from app.main import create_app


def problem(n=3):
    places = {f'p{i}': {'id': f'p{i}', 'name': f'Điểm {i}', 'category': 'Văn hóa', 'lat': 10.777 + .001*i, 'lng': 106.7,
                        'minutes': 1, 'weekly': {str(d): [[0, 1440]] for d in range(7)},
                        'planningEligible': True, 'planningPrice': 0} for i in range(1, n+1)}
    stops = [{'id': f's{i}', 'placeId': f'p{i}', 'mode': 'walking', 'status': 'pending', 'locked': False} for i in range(1,n+1)]
    trip = {'id':'trip-shortest', 'name':'Tối ưu', 'startDate':'2026-11-30', 'dayCount':1, 'dailyKm':30, 'totalKm':30, 'budget':100000,
            'travelers':1, 'startTime':'08:00', 'endTime':'20:00', 'origin':{'name':'Nhà', 'lat':10.7758, 'lng':106.7004},
            'destination':None, 'modes':['walking'], 'interests':[], 'notes':'', 'requiredPlaceIds':[], 'status':'planned',
            'clusterRadiusKm': None, 'allowUnknownPrices':False, 'days':[{'id':'d1','stops':stops}]}
    index = {p:i+1 for i,p in enumerate(places)}
    return trip, places, index


def matrix(size, costs=None, times=None, mode='walking'):
    costs, times = costs or {}, times or {}
    return [[{'meters': costs.get((a,b), 0 if a==b else 2000),
              'seconds': times.get((a,b), 0 if a==b else 60), 'mode':mode} for b in range(size)] for a in range(size)]


def test_exact_directed_order_matches_full_permutation_oracle_including_return():
    trip, places, index = problem(5)
    costs = {(a,b): 0 if a==b else ((a*23+b*37+7) % 19 + 1)*100 for a in range(7) for b in range(7)}
    tables = {'walking':matrix(7,costs)}
    answer = shortest_day(trip,0,trip['days'][0]['stops'],places,index,tables)
    optimum = min(sum(costs[a,b] for a,b in zip((0,*p),(*p,6))) for p in permutations(range(1,6)))
    assert answer['meters'] == optimum
    assert {s['id'] for s in answer['stops']} == {s['id'] for s in trip['days'][0]['stops']}


def test_nearest_first_is_not_optimal_when_return_is_asymmetric():
    trip, places, index = problem(2)
    costs = {(0,1):100,(1,2):100,(2,3):10000,(0,2):500,(2,1):500,(1,3):500}
    answer = shortest_day(trip,0,trip['days'][0]['stops'],places,index,{'walking':matrix(4,costs)})
    assert [s['placeId'] for s in answer['stops']] == ['p2','p1']
    assert answer['meters'] == 1500
    trip['days'][0]['stops'][0]['locked'] = True
    fixed = shortest_day(trip,0,trip['days'][0]['stops'],places,index,{'walking':matrix(4,costs)})
    assert [s['placeId'] for s in fixed['stops']] == ['p1','p2']
    assert fixed['meters'] == 10200


def test_pareto_frontier_keeps_longer_but_earlier_labels_needed_for_closing_time():
    trip, places, index = problem(4)
    trip['days'][0]['stops'][2]['locked'] = True
    trip['days'][0]['stops'][3]['locked'] = True
    places['p4']['weekly']['0'] = [[480,540]]
    costs = {(0,1):100,(1,2):100,(2,3):100,(0,2):200,(2,1):200,(1,3):200,(3,4):100,(4,5):100}
    times = {(0,1):3600,(1,2):3600}
    answer = shortest_day(trip,0,trip['days'][0]['stops'],places,index,{'walking':matrix(6,costs,times)})
    assert [s['placeId'] for s in answer['stops']] == ['p2','p1','p3','p4']
    assert answer['meters'] == 800
    labels = []
    retain(labels, Label(100,100,()))
    retain(labels, Label(200,50,()))
    retain(labels, Label(300,150,()))
    assert len(labels) == 2


def test_distance_objective_can_choose_slower_walking_route_and_still_checks_hours():
    trip, places, index = problem(1)
    trip['modes'] = ['walking','driving']
    foot = matrix(3,{(0,1):1000,(1,2):1000},{(0,1):1800,(1,2):1800})
    car = matrix(3,{(0,1):3000,(1,2):3000},{(0,1):100,(1,2):100},'driving')
    answer = shortest_day(trip,0,trip['days'][0]['stops'],places,index,{'walking':foot,'driving':car},False)
    assert answer['meters'] == 2000
    assert answer['stops'][0]['mode'] == answer['returnMode'] == 'walking'
    trip['endTime'] = '08:30'
    constrained = shortest_day(trip,0,trip['days'][0]['stops'],places,index,{'walking':foot,'driving':car},False)
    assert constrained['meters'] == 6000
    assert constrained['stops'][0]['mode'] == constrained['returnMode'] == 'driving'


def test_route_with_no_return_or_more_than_eight_stops_is_not_fabricated():
    trip, places, index = problem(1)
    tables = {'walking':matrix(3)}
    tables['walking'][1][2] = None
    assert shortest_day(trip,0,trip['days'][0]['stops'],places,index,tables) is None
    trip, places, index = problem(9)
    with pytest.raises(AppError) as error:
        shortest_day(trip,0,trip['days'][0]['stops'],places,index,{'walking':matrix(11)})
    assert error.value.status_code == 422


class Roads:
    costs = {('o','p1'):1000,('p1','p2'):1000,('p2','p3'):1000,('p3','o'):1000,
             ('o','p2'):1500,('p2','p1'):2500,('p1','p3'):2500,('p1','o'):2000,
             ('p2','o'):1500,('o','p3'):2200,('p3','p1'):2200,('p3','p2'):1800}
    def edge(self,a,b,mode):
        a,b = a.get('id','o'),b.get('id','o')
        meters = 0 if a==b else self.costs.get((a,b),2000)
        return {'meters':meters,'seconds':meters/2,'mode':mode}
    async def matrix(self,points,mode):
        return [[self.edge(a,b,mode) for b in points] for a in points]
    async def route(self,a,b,mode):
        return self.edge(a,b,mode) | {'geometry':[[a['lng'],a['lat']],[b['lng'],b['lat']]]}


@pytest.fixture
def stored(monkeypatch):
    trip, places, index = problem(3)
    trip['clusterRadiusKm'] = 3
    trip['days'][0]['stops'] = [trip['days'][0]['stops'][i] for i in [1,0,2]]
    monkeypatch.setattr(service,'planning_catalog',lambda: ({'version':'test'},{'version':'test','notice':'Nguồn kiểm thử'},places))
    return trip,places


def test_optimization_reduces_fresh_road_measurements_keeps_ids_and_does_not_mutate_input(stored):
    trip,_ = stored
    trip['planning'] = {'summary':{'km':0}}  # forged display cache must be ignored
    original = copy.deepcopy(trip)
    result = asyncio.run(service.Planner(Roads()).optimize(TripRecord(**trip)))
    optimized = result['trip']
    assert optimized is not None
    report = optimized['planning']['optimization']
    assert report['beforeKm'] == 7.5 and report['afterKm'] == 4 and report['savedKm'] == 3.5
    assert report['matrixOptimal'] is True
    assert optimized['id'] == trip['id']
    assert trip == original
    assert [s['placeId'] for s in optimized['days'][0]['stops']] == ['p1','p2','p3']
    assert optimized['planning']['snapshot'] == service.snapshot(optimized)


def test_final_geometry_that_is_longer_keeps_original_route(stored):
    class ChangedRoads(Roads):
        async def route(self,a,b,mode):
            edge = await super().route(a,b,mode)
            if a.get('id') == 'p1' and b.get('id') == 'p2':
                edge['meters'] = 10000
            return edge
    trip,_ = stored
    result = asyncio.run(service.Planner(ChangedRoads()).optimize(TripRecord(**trip)))
    report = result['trip']['planning']['optimization']
    assert report['afterKm'] == report['beforeKm'] == 7.5
    assert report['reason'] == 'kept_original_after_route_check'
    assert report['savedKm'] == 0 and report['matrixOptimal'] is False


def test_optimize_only_selected_day_preserves_other_day_membership(stored):
    trip,places = stored
    other = copy.deepcopy(places['p1']) | {'id':'p4','name':'Khác','lat':10.781}
    places['p4'] = other
    trip['dayCount'] = 2
    trip['days'].append({'id':'d2','stops':[{'id':'s4','placeId':'p4','mode':'walking','status':'pending','locked':False}]})
    second = copy.deepcopy(trip['days'][1])
    result = asyncio.run(service.Planner(Roads()).optimize(TripRecord(**trip),0))
    assert result['trip']['days'][1]['stops'][0]['placeId'] == second['stops'][0]['placeId']
    assert result['trip']['days'][1]['stops'][0]['id'] == second['stops'][0]['id']
    assert result['trip']['planning']['optimization']['dayIndex'] == 0


def test_endpoint_validates_day_and_refuses_to_reorder_visited_stops(stored):
    trip,_ = stored
    app = create_app()
    app.dependency_overrides[get_travel_routing] = lambda: Roads()
    with TestClient(app) as client:
        response = client.post('/api/v1/travel/plans/optimize',json={'trip':trip})
        assert response.status_code == 200
        assert response.json()['trip']['planning']['optimization']['savedKm'] == 3.5
        assert client.post('/api/v1/travel/plans/optimize',json={'trip':trip,'dayIndex':2}).status_code == 422
        trip['days'][0]['stops'][0]['status'] = 'done'
        assert client.post('/api/v1/travel/plans/optimize',json={'trip':trip}).status_code == 409


def test_generation_uses_shortest_distance_mode_instead_of_fastest_mode(stored):
    class FastDetour(Roads):
        def edge(self,a,b,mode):
            edge = super().edge(a,b,mode)
            if mode == 'driving':
                edge['meters'] *= 3
                edge['seconds'] /= 10
            return edge
    trip,_ = stored
    request = {key:value for key,value in trip.items() if key not in ('id','days','status')}
    request['modes'] = ['walking','driving']
    request['requiredPlaceIds'] = ['p1','p2','p3']
    result = asyncio.run(service.Planner(FastDetour()).generate(TripInput(**request)))
    assert result['trip']['planning']['summary']['km'] == 4
    assert all(s['mode'] == 'walking' for s in result['trip']['days'][0]['stops'])
    assert result['trip']['days'][0]['returnMode'] == 'walking'
