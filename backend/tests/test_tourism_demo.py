"""Integration constraints for reference venues with explicit planning assumptions."""
import asyncio
import importlib.util
import json

import pytest
from fastapi.testclient import TestClient

from app.features.travel_catalog.demo import TOURISM_PATH
from app.features.travel_catalog.service import load_catalog
from app.features.travel_planning.catalog import planning_catalog, quality_report
from app.features.travel_planning.schemas import TripInput, TripRecord
from app.features.travel_planning.service import Planner
from app.main import create_app
from test_restaurant_demo import Roads

IDS = ['khu-di-tich-lich-su-dia-dao-cu-chi', 'khu-du-lich-sinh-thai-vam-sat', 'khu-du-lich-van-thanh']


def test_overlay_is_reproducible_and_does_not_import_duplicate_or_unconfirmed_business():
    script = TOURISM_PATH.parents[1] / 'scripts/build_tourism_demo.py'
    spec = importlib.util.spec_from_file_location('tourism_builder', script)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    overlay = json.loads(TOURISM_PATH.read_text(encoding='utf-8'))
    assert module.build() == overlay
    assert {p['id'] for p in overlay['places']} == set(IDS + ['trung-tam-trien-lam-quy-hoach-tphcm', 'cong-vien-sang-tao-creative-park'])
    places = {p['id']: p for p in load_catalog()['places']}
    assert len(places) == 113
    assert 'bao-tang-my-thuat-tphcm' not in places and 'fine-arts' in places
    assert not any('factory-contemporary' in key for key in places)
    for key in IDS:
        p = places[key]
        assert p['isDemo'] and p['demoKind'] == 'tourism'
        assert p['verification'] == {'planningReady': False, 'demoPlanningReady': True}
        assert p['rating'] is None and p['images'] == []
        assert p['coordinateSource']['url'] and not p['isSimulatedLocation']
        assert p['coordinateSource']['entranceVerified'] is False
        assert all(s.get('provenance') != 'user_supplied_claim_unverified' for s in p['sources'])
    report = quality_report()
    assert (report['total'], report['eligible'], report['demoRestaurants'], report['demoTourism']) == (103,103,38,5)
    assert len(load_catalog(include_demo=False)['places']) == 70


def test_tourism_toggle_independent_from_restaurant_toggle(monkeypatch):
    monkeypatch.setenv('APP_TRAVEL_DEMO_TOURISM', 'false')
    assert len(load_catalog()['places']) == 108
    monkeypatch.setenv('APP_TRAVEL_DEMO_TOURISM', 'true')
    monkeypatch.setenv('APP_TRAVEL_DEMO_RESTAURANTS', 'false')
    assert len(load_catalog()['places']) == 75
    assert quality_report()['demoRestaurants'] == 0
    assert quality_report()['demoTourism'] == 5


@pytest.mark.parametrize('key,classification', list(zip(IDS, ['half_day','full_day','half_day'])))
def test_reference_visit_schedules_and_revalidates_with_correct_price_provenance(key, classification):
    place = planning_catalog()[2][key]
    values = {'name':'Thử địa điểm mới', 'startDate':'2026-12-14', 'dayCount':1,
              'dailyKm':8, 'totalKm':8, 'budget':1000000, 'travelers':1,
              'startTime':'07:30', 'endTime':'21:00', 'modes':['driving'],
              'origin':{'name':'Lưu trú gần điểm', 'lat':place['lat']+.001, 'lng':place['lng']},
              'requiredPlaceIds':[key]}
    planner = Planner(Roads())
    result = asyncio.run(planner.generate(TripInput(**values), candidate_ids=[key]))
    assert result['trip'], result.get('issues')
    trip = result['trip']; summary = trip['planning']['summary']
    assert summary['violations'] == [] and 0 < summary['km'] <= 8
    stop = summary['days'][0]['stops'][0]
    assert stop['durationClass'] == classification
    assert stop['durationMinutes'] == place['minutes']
    assert stop['priceBasis'] == ('source_snapshot' if key == IDS[1] else 'simulated')
    assert summary['cost'] == place['price']
    assert asyncio.run(planner.validate(TripRecord(**trip)))['trip']
    denied = asyncio.run(planner.generate(TripInput(**(values | {'budget':1})), candidate_ids=[key]))
    assert denied['trip'] is None


@pytest.mark.parametrize('key', IDS[:2])
def test_outlying_venues_cannot_bypass_twenty_kilometer_daily_limit(key):
    values = {'name':'Giữ giới hạn trung tâm', 'startDate':'2026-12-14', 'dayCount':1,
              'dailyKm':20,'totalKm':45,'budget':1000000,'travelers':1,'modes':['driving'],
              'origin':{'name':'Trung tâm','lat':10.7758,'lng':106.7004}, 'requiredPlaceIds':[key]}
    roads = Roads()
    result = asyncio.run(Planner(roads).generate(TripInput(**values), candidate_ids=[key]))
    assert result['trip'] is None and not roads.matrix_sizes
    assert 'giới hạn km' in result['issues'][0]


def test_api_search_and_quality_include_reference_venues():
    with TestClient(create_app()) as client:
        result = client.get('/api/v1/places', params={'q':'van thanh'}).json()
        assert IDS[2] in [p['id'] for p in result['items']]
        assert client.get('/api/v1/places/'+IDS[1]).json()['hoursStatus'] == 'operator_website_reference'
        assert client.get('/api/v1/travel/planning-catalog').json()['demoTourism'] == 5
