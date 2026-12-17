"""Source corrections and an integrated breakfast route around Van Thanh."""
import asyncio
import hashlib
import importlib.util
import json

from app.features.travel_catalog.demo import NEIGHBORHOOD_PATH
from app.features.travel_planning.catalog import planning_catalog, quality_report
from app.features.travel_planning.rhythm import stop_place
from app.features.travel_planning.schemas import TripInput, TripRecord
from app.features.travel_planning.service import Planner
from test_restaurant_demo import Roads

PHO='pho-nha-152-nguyen-van-thuong'
SUON='com-tam-suon-que-371-dien-bien-phu'
NGOAI='ngoai-6-16-42-nguyen-van-thuong'
VAN='khu-du-lich-van-thanh'


def test_original_preserved_source_hours_corrected_and_two_positions_have_references():
    root=NEIGHBORHOOD_PATH.parent
    original=(root/'research/hcm-van-thanh-breakfast.2026-12-14.original.json').read_bytes()
    reviewed=json.loads((root/'research/hcm-van-thanh-breakfast.2026-12-14.reviewed.json').read_text(encoding='utf-8'))
    assert hashlib.sha256(original).hexdigest()==reviewed['reviewSummary']['originalSha256']
    assert reviewed['reviewSummary']['remainingRequestedRestaurants']==6
    records={r['id']:r for g in reviewed['groups'] for r in g['restaurants']}
    assert records[SUON]['openingHours']['text'] is None
    assert records[SUON]['mealTypes']==[] and records[SUON]['location']['lat'] is None
    assert 'Ba Ghiền' in records[SUON]['conflicts'][0]
    assert records[PHO]['distanceToAnchorKm']==0.801
    assert records[NGOAI]['distanceToAnchorKm']==0.533
    assert records[NGOAI]['menuObservations'][0]['price']==63000
    assert 'delivery' in records[NGOAI]['menuObservations'][0]['status']


def test_neighborhood_fixture_reproduces_without_fabricating_breakfast_for_other_shops():
    script=NEIGHBORHOOD_PATH.parent.parent/'scripts/build_van_thanh_breakfast_demo.py'
    spec=importlib.util.spec_from_file_location('breakfast_builder',script)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    overlay=json.loads(NEIGHBORHOOD_PATH.read_text(encoding='utf-8'))
    assert module.build()==overlay
    records={p['id']:p for p in overlay['places']}
    assert len(records)==3
    assert [key for key,p in records.items() if 'breakfast' in p['mealTypes']]==[PHO]
    assert records[SUON]['isSimulatedLocation'] and records[SUON]['coordinateSource']['url'] is None
    assert not records[PHO]['isSimulatedLocation'] and not records[NGOAI]['isSimulatedLocation']
    assert all(p['rating'] is None and p['images']==[] for p in records.values())
    assert all(not p['coordinateSource']['entranceVerified'] for p in records.values())
    q=quality_report()
    assert (q['total'],q['eligible'],q['demoRestaurants'],q['demoTourism'])==(103,103,38,5)


def breakfast_trip():
    p=planning_catalog()[2][VAN]
    return {'name':'Ăn sáng quanh Văn Thánh','startDate':'2026-12-14','dayCount':1,
            'startTime':'08:00','endTime':'13:00','dailyKm':4,'totalKm':4,'budget':150000,'travelers':1,
            'origin':{'name':'Gần Văn Thánh','lat':p['lat']+.001,'lng':p['lng']},'modes':['driving'],
            'requiredPlaceIds':[VAN],'dayRhythm':{'meals':[{'kind':'breakfast','start':'08:00','end':'09:00','durationMinutes':40,'venue':'nearby'}]}}


def test_breakfast_selects_pho_nha_keeps_half_day_and_budget_and_revalidates():
    planner=Planner(Roads());values=breakfast_trip();ids=[VAN,PHO,SUON,NGOAI]
    result=asyncio.run(planner.generate(TripInput(**values),candidate_ids=ids))
    assert result['trip'],result.get('issues')
    trip=result['trip'];summary=trip['planning']['summary'];day=summary['days'][0]
    assert summary['violations']==[] and 0<summary['km']<=4 and summary['cost']==150000
    meal=next(s for s in day['stops'] if s.get('mealType'))
    assert meal['placeId']==PHO and meal['mealType']=='breakfast' and meal['priceBasis']=='simulated'
    assert not meal['isSimulatedLocation']
    assert meal['arrival']>='08:00' and meal['departure']<='09:00'
    assert next(s for s in day['stops'] if s['placeId']==VAN)['durationMinutes']==180
    assert asyncio.run(planner.validate(TripRecord(**trip)))['trip']
    denied=asyncio.run(planner.generate(TripInput(**(values|{'budget':149999})),candidate_ids=ids))
    assert denied['trip'] is None


def test_outside_neighborhood_meals_do_not_inherit_resort_entry_reserve():
    places=planning_catalog()[2];trip=breakfast_trip()
    for key in (PHO,SUON,NGOAI):
        p=places[key]
        assert 'admissionReservePerPerson' not in p['restaurant']['entryConditions']
        if key==PHO:
            assert stop_place(p,{'mealType':'breakfast'},trip,[])['planningPrice']==100000
        else:
            assert stop_place(p,{'mealType':'breakfast'},trip,[]) is None
