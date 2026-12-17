import asyncio

from app.features.travel_planning import service
from app.features.travel_planning.schemas import TripRecord
from test_shortest_routes import Roads, problem


def plan(monkeypatch, n=3, *, optimize=False, configure=None):
    trip, places, _ = problem(n)
    if configure:
        configure(trip, places)
    monkeypatch.setattr(service, 'planning_catalog', lambda: (
        {'version':'test'}, {'version':'test','notice':'test'}, places))
    planner = service.Planner(Roads())
    result = asyncio.run((planner.optimize if optimize else planner.validate)(TripRecord(**trip)))
    return result['trip']


def parts(trip):
    score = trip['planning']['summary']['quality']
    assert score['total'] == sum(row['points'] for row in score['parts'])
    assert sum(row['maximum'] for row in score['parts']) == 100
    for row in score['parts']:
        assert 0 <= row['points'] <= row['maximum']
        assert bool(row['tip']) == (row['points'] < row['maximum'])
    return {row['key']:row['points'] for row in score['parts']}


def test_optimize_remeasures_and_improves_score(monkeypatch):
    def reorder(trip, places):
        stops = trip['days'][0]['stops']
        stops[0], stops[1] = stops[1], stops[0]
        trip['planning'] = {'summary':{'quality':{'total':100}}}
    old = plan(monkeypatch, configure=reorder)
    new = plan(monkeypatch, configure=reorder, optimize=True)
    assert parts(old)['distance'] == 16  # 4 / 7.5 * 30
    assert parts(new)['distance'] == 30
    assert new['planning']['optimization']['beforeScore'] == old['planning']['summary']['quality']['total']
    assert new['planning']['summary']['quality']['total'] == old['planning']['summary']['quality']['total'] + 14


def test_interest_coverage_photo_and_skipped_places(monkeypatch):
    def configure(trip, places):
        trip['interests'] = ['Chụp ảnh', 'Cà phê']
        places['p1']['photoSpot'] = True
        places['p3']['category'] = 'Cà phê'
        trip['days'][0]['stops'][-1]['status'] = 'skipped'
    assert parts(plan(monkeypatch, configure=configure))['interests'] == 10


def test_repeated_experiences_respect_theme(monkeypatch):
    assert parts(plan(monkeypatch))['variety'] == 5
    themed = plan(monkeypatch, configure=lambda t,p: t.update(experienceMode='theme'))
    assert parts(themed)['variety'] == 15


def test_wait_penalty_and_empty_day(monkeypatch):
    def late(trip, places):
        trip['days'][0]['startDelay'] = 60
    assert parts(plan(monkeypatch, 1, configure=late))['time'] < 20
    def extra(trip, places):
        trip['dayCount'] = 2
        trip['days'].append({'id':'empty','stops':[]})
    assert parts(plan(monkeypatch, 1, configure=extra))['time'] == 10


def test_budget_boundary_and_unknown_prices(monkeypatch):
    def priced(price):
        def configure(trip, places):
            places['p1']['planningPrice'] = price
            trip['allowUnknownPrices'] = True
        return plan(monkeypatch, 1, configure=configure)
    assert parts(priced(90000))['budget'] == 15
    assert parts(priced(100000))['budget'] == 10
    assert priced(100001) is None
    assert parts(priced(None))['budget'] == 5
    free = plan(monkeypatch, 1, configure=lambda t,p: t.update(budget=0))
    assert free['planning']['summary']['quality']['total'] == 100


def test_no_score_for_empty_route_or_violation():
    for summary in [{'violations': ['late'], 'stops': 1}, {'violations': [], 'stops': 0}]:
        assert service.trip_quality({}, summary, {}, {}, []) is None
