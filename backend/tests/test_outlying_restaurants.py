import asyncio
import hashlib
import importlib.util
import json

import pytest
from fastapi.testclient import TestClient

from app.features.travel_catalog.demo import OUTLYING_PATH
from app.features.travel_planning.catalog import planning_catalog
from app.features.travel_planning.rhythm import stop_place
from app.features.travel_planning.schedule import visit_slot, clock_seconds
from app.features.travel_planning.schemas import TripInput, TripRecord
from app.features.travel_planning.service import Planner
from app.main import create_app
from test_restaurant_demo import Roads

CUCHI='khu-di-tich-lich-su-dia-dao-cu-chi'
VAM='khu-du-lich-sinh-thai-vam-sat'
DUC='lau-de-duc-cuong-2-1988-tinh-lo-15'
PHU='nha-hang-phu-my-2054-tinh-lo-15'
TRUONG='nha-hang-truong-lac-ap-phu-hoa'
NGOC='com-tam-ngoc-doan-duong-van-hanh'
MY='my-hien-quan-ly-hoa-hiep'


def test_positions_are_traceable_and_outside_venues_not_relocated_into_three_km_radius():
    root=OUTLYING_PATH.parent
    data=json.loads((root/'research/hcm-outlying-restaurants.2026-12-14.reviewed.json').read_text(encoding='utf-8'))
    saved=(root/'research/hcm-outlying-restaurants.2026-12-14.input.json').read_bytes()
    assert hashlib.sha256(saved).hexdigest()==data['reviewSummary']['inputSha256']
    assert data['reviewSummary']['withinThreeKmOfRequestedAnchor']==3
    records={r['id']:r for r in data['restaurants']}
    assert [records[k]['distanceToAnchorKm'] for k in (DUC,PHU,TRUONG,NGOC,MY)]==[.448,.648,2.379,5.79,7.056]
    spec=importlib.util.spec_from_file_location('outlying_builder',root.parent/'scripts/build_outlying_restaurants_demo.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    overlay=json.loads(OUTLYING_PATH.read_text(encoding='utf-8'))
    assert module.build()==overlay
    for p in overlay['places']:
        assert (p['lat'],p['lng'])==(records[p['id']]['location']['lat'],records[p['id']]['location']['lng'])
        assert not p['isSimulatedLocation'] and p['coordinateSource']['url']
        assert p['rating'] is None and p['images']==[]
    assert records[NGOC]['anchorAssessment']['withinResearchRadius'] is False
    assert records[MY]['anchorAssessment']['withinResearchRadius'] is False


def test_unknown_meal_venue_stays_browse_only_and_is_not_free_admission(monkeypatch):
    monkeypatch.setenv('APP_TRAVEL_DEMO_PLANNING','false')
    p=planning_catalog()[2][NGOC]
    assert not p['planningEligible'] and p['planningReasons']
    assert p['planningPrice'] is None and p['price'] is None and p['mealTypes']==[]
    roads=Roads()
    values={'name':'Chưa có dữ liệu bữa','startDate':'2026-12-14','dayCount':1,'dailyKm':10,'totalKm':10,
            'budget':1000000,'travelers':1,'origin':{'name':'Tại quán','lat':p['lat'],'lng':p['lng']},
            'modes':['driving'],'allowUnknownPrices':True,'requiredPlaceIds':[NGOC]}
    result=asyncio.run(Planner(roads).generate(TripInput(**values),candidate_ids=[NGOC]))
    assert result['trip'] is None and not roads.matrix_sizes
    with TestClient(create_app()) as client:
        assert client.get('/api/v1/places/'+NGOC).json()['price'] is None
        matches=client.get('/api/v1/places',params={'q':'ngoc doan','meal':'breakfast'}).json()['items']
        assert not any(p['id']==NGOC for p in matches)


def test_breakfast_is_not_inferred_from_phu_my_opening_at_seven_and_tuesday_hours_preserved():
    places=planning_catalog()[2]
    assert places[DUC]['weekly']['0']==[[0,1440]]
    trip={'dayRhythm':{'meals':[{'kind':'breakfast','start':'08:00','end':'10:00','durationMinutes':40,'venue':'nearby'}]}}
    assert stop_place(places[PHU],{'mealType':'breakfast'},trip) is None
    assert stop_place(places[TRUONG],{'mealType':'breakfast'},trip) is None
    effective=stop_place(places[MY],{'mealType':'breakfast'},trip)
    assert visit_slot(clock_seconds('08:00'),effective,1)==clock_seconds('09:00')
    assert visit_slot(clock_seconds('09:45'),effective,1) is None
    assert places[MY]['weekly']['2']==[[420,990]]


def test_cu_chi_half_day_and_explicit_breakfast_fit_and_revalidate():
    p=planning_catalog()[2][CUCHI]
    values={'name':'Bến Dược và ăn sáng','startDate':'2026-12-14','dayCount':1,'dailyKm':4,'totalKm':4,
            'budget':280000,'travelers':1,'startTime':'08:00','endTime':'16:00',
            'origin':{'name':'Lưu trú gần Bến Dược','lat':p['lat']+.001,'lng':p['lng']},'modes':['driving'],
            'requiredPlaceIds':[CUCHI],
            'dayRhythm':{'meals':[{'kind':'breakfast','start':'08:00','end':'09:00','durationMinutes':40,'venue':'nearby'}]}}
    planner=Planner(Roads());ids=[CUCHI,DUC,PHU,TRUONG]
    result=asyncio.run(planner.generate(TripInput(**values),candidate_ids=ids))
    assert result['trip'],result.get('issues')
    trip=result['trip'];summary=trip['planning']['summary'];day=summary['days'][0]
    assert summary['violations']==[] and summary['cost']==280000 and summary['km']<=4
    assert next(s for s in day['stops'] if s.get('mealType'))['placeId']==DUC
    assert next(s for s in day['stops'] if s['placeId']==CUCHI)['durationMinutes']==240
    assert asyncio.run(planner.validate(TripRecord(**trip)))['trip']
    assert asyncio.run(planner.generate(TripInput(**(values|{'budget':279999})),candidate_ids=ids))['trip'] is None


@pytest.mark.parametrize('radius',[3,4])
def test_distant_can_gio_restaurant_cannot_be_forced_into_vam_sat_cluster(radius):
    p=planning_catalog()[2][VAM]
    values={'name':'Giữ bán kính Vàm Sát','startDate':'2026-12-14','dayCount':1,'dailyKm':40,'totalKm':40,
            'budget':1000000,'travelers':1,'startTime':'07:30','endTime':'20:00','clusterRadiusKm':radius,
            'origin':{'name':'Vàm Sát','lat':p['lat'],'lng':p['lng']},'modes':['driving'],
            'requiredPlaceIds':[VAM,MY]}
    result=asyncio.run(Planner(Roads()).generate(TripInput(**values),candidate_ids=[VAM,MY]))
    assert result['trip'] is None and any('bán kính' in s for s in result['issues'])
