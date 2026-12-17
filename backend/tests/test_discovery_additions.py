"""Event validity and resort meal costs use the actual integrated dataset."""
import asyncio
import copy
import hashlib
import importlib.util
import json

import pytest

from app.features.travel_catalog.demo import RESORT_PATH
from app.features.travel_catalog.service import load_catalog
from app.features.travel_planning.catalog import planning_catalog
from app.features.travel_planning.rhythm import stop_place
from app.features.travel_planning.schemas import TripInput, TripRecord
from app.features.travel_planning.service import Planner
from test_restaurant_demo import Roads

EXHIBIT = 'trung-tam-trien-lam-quy-hoach-tphcm'
PARK = 'cong-vien-sang-tao-creative-park'
VAN = 'khu-du-lich-van-thanh'
RESTAURANT = 'he-thong-nha-hang-kdl-van-thanh'


def values(place_id, **changes):
    p = planning_catalog()[2][place_id]
    return {'name':'Kiểm tra dữ liệu bổ sung', 'startDate':'2026-12-14', 'dayCount':1,
            'dailyKm':4,'totalKm':8,'budget':1000000,'travelers':1,'startTime':'08:00','endTime':'20:00',
            'origin':{'name':'Gần khu','lat':p['lat']+.0002,'lng':p['lng']},'modes':['driving'],
            'requiredPlaceIds':[place_id], **changes}


def generate(place_id, **changes):
    return asyncio.run(Planner(Roads()).generate(TripInput(**values(place_id, **changes)),candidate_ids=[place_id]))


def test_new_batch_is_traceable_and_resort_fixture_reproducible():
    root=RESORT_PATH.parent
    original=(root/'research/hcm-discovery-additions.2026-12-14.original.json').read_bytes()
    reviewed=json.loads((root/'research/hcm-discovery-additions.2026-12-14.reviewed.json').read_text(encoding='utf-8'))
    assert hashlib.sha256(original).hexdigest()==reviewed['reviewSummary']['originalSha256']
    assert reviewed['reviewSummary']['missingRestaurants']==9
    assert all(r['location']['lat'] is None for batch in reviewed['batches'] for r in batch['restaurants'])
    path=root.parent/'scripts/build_resort_restaurants_demo.py'
    spec=importlib.util.spec_from_file_location('resort_builder',path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    overlay=json.loads(RESORT_PATH.read_text(encoding='utf-8'))
    assert module.build()==overlay
    for p in overlay['places']:
        assert p['isSimulatedLocation'] and p['coordinateSource']['url'] is None
        assert 'breakfast' not in p['mealTypes']
        assert p['activity']['region']['id'] in ('cu-chi','can-gio','binh-thanh')
    assert len({p['id'] for p in load_catalog()['places']})==113


@pytest.mark.parametrize('day',['2026-11-23','2026-12-22'])
def test_exhibition_inclusive_boundary_days_schedule(day):
    result=generate(EXHIBIT,startDate=day)
    assert result['trip'],result.get('issues')
    assert result['trip']['planning']['summary']['days'][0]['stops'][0]['durationMinutes']==180


@pytest.mark.parametrize('day',['2026-11-22','2026-12-23','2027-01-01'])
def test_expired_or_not_yet_open_exhibition_rejected_before_routing(day):
    roads=Roads()
    result=asyncio.run(Planner(roads).generate(TripInput(**values(EXHIBIT,startDate=day)),candidate_ids=[EXHIBIT]))
    assert result['trip'] is None and not roads.matrix_sizes
    assert 'ngoài khoảng ngày' in result['issues'][0]


def test_weekly_split_hours_and_sunday_are_not_replaced_by_continuous_hours():
    sunday=generate(EXHIBIT,startDate='2026-12-20',startTime='11:00')
    assert sunday['trip'] is None
    monday=generate(EXHIBIT,startDate='2026-12-21',startTime='11:00')
    assert monday['trip'],monday.get('issues')
    assert monday['trip']['planning']['summary']['days'][0]['stops'][0]['arrival']=='15:00'


def test_revalidation_rejects_old_schedule_moved_beyond_exhibition_end():
    trip=generate(EXHIBIT,startDate='2026-12-22')['trip']
    trip['startDate']='2026-12-23'
    result=asyncio.run(Planner(Roads()).validate(TripRecord(**trip)))
    assert result['trip'] is None and any('ngoài khoảng ngày' in issue for issue in result['issues'])


def test_cross_boundary_trip_assigns_exhibition_to_open_day():
    trip_input=TripInput(**values(EXHIBIT,startDate='2026-12-22',dayCount=2,regionPolicy='none',requiredPlaceIds=[EXHIBIT,PARK]))
    result=asyncio.run(Planner(Roads()).generate(trip_input,candidate_ids=[EXHIBIT,PARK]))
    assert result['trip'],result.get('issues')
    days=result['trip']['planning']['summary']['days']
    assert any(s['placeId']==EXHIBIT for s in days[0]['stops'])
    assert all(s['placeId']!=EXHIBIT for s in days[1]['stops'])


def test_restaurant_entry_reserve_applies_only_when_parent_visit_not_in_same_day():
    p=planning_catalog()[2][RESTAURANT]
    trip=values(VAN,dayRhythm={'meals':[{'kind':'lunch','start':'11:00','end':'14:00','durationMinutes':60,'venue':'nearby'}]})
    base=p['mealBudgets']['lunch']['max'];reserve=p['restaurant']['entryConditions']['admissionReservePerPerson']
    for day_stops,expected in [([],base+reserve),([{'placeId':VAN}],base),([{'placeId':VAN,'status':'skipped'}],base+reserve)]:
        effective=stop_place(p,{'mealType':'lunch'},trip,day_stops)
        assert effective['planningPrice']==expected
    assert p['planningPrice']==base  # no mutation leaking into another day
    only_restaurant=stop_place(p,{},values(RESTAURANT),[])
    assert only_restaurant['planningPrice']==base+reserve


def test_half_day_and_lunch_revalidate_without_double_charging_parent_entry():
    trip_input=values(VAN,budget=210000,dayRhythm={'meals':[{'kind':'lunch','start':'11:00','end':'14:00','durationMinutes':60,'venue':'nearby'}]})
    planner=Planner(Roads())
    result=asyncio.run(planner.generate(TripInput(**trip_input),candidate_ids=[VAN,RESTAURANT]))
    assert result['trip'],result.get('issues')
    trip=result['trip'];summary=trip['planning']['summary']
    assert summary['cost']==210000 and summary['violations']==[]
    assert {s['placeId'] for s in summary['days'][0]['stops']}=={VAN,RESTAURANT}
    assert asyncio.run(planner.validate(TripRecord(**trip)))['trip']
    denied=asyncio.run(planner.generate(TripInput(**(trip_input|{'budget':209999})),candidate_ids=[VAN,RESTAURANT]))
    assert denied['trip'] is None
