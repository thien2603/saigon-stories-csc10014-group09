import asyncio
from collections import Counter
from datetime import date

from app.features.travel_planning.catalog import planning_catalog
from app.features.travel_planning.schedule import visit_slot
from app.features.travel_planning.schemas import TripInput
from app.features.travel_planning.service import Planner
from test_restaurant_demo import Roads


def test_planning_fill_covers_the_catalog_without_overwriting_sourced_positions_or_prices(monkeypatch):
    source, _, places = planning_catalog()
    monkeypatch.setenv('APP_TRAVEL_DEMO_PLANNING', 'false')
    baseline, _, original = planning_catalog()
    old = {p['id']:p for p in baseline['places']}
    assert len(old) == len(source['places']) == 113
    assert sum(p['planningEligible'] for p in original.values()) == 70
    assert len(places) == 103
    assert Counter(p['category'] for p in places.values()) == {
        'Ẩm thực':48, 'Văn hóa':14, 'Cà phê':10, 'Ngoài trời':11, 'Trải nghiệm':10, 'Vui chơi':10}
    for p in source['places']:
        key = p['id']
        assert 10.3 <= p['lat'] <= 11.2 and 106.3 <= p['lng'] <= 107.2
        for field in ('lat','lng','price','rating','minutes','weekly'):
            if old[key].get(field) is not None:
                assert p.get(field) == old[key][field], (key,field)
        if p['isStay']:
            assert key not in places and p['nightlyEstimate'] > 0
        else:
            assert places[key]['planningEligible'] and places[key]['planningPrice'] is not None, key


def test_each_stop_can_be_scheduled_on_its_own_in_a_valid_window():
    _, _, places = planning_catalog()
    planner = Planner(Roads())
    for key, place in places.items():
        start = next(day for day in range(7) if visit_slot(5*3600,place,day) is not None)
        request = TripInput(name='Kiểm tra giờ',startDate=date(2026,12,14+start),dayCount=1,
            startTime='05:00',endTime='23:59',dailyKm=10,totalKm=10,travelers=1,budget=10000000,
            modes=['walking'],origin={'lat':place['lat']+.00015,'lng':place['lng']},requiredPlaceIds=[key])
        result = asyncio.run(planner.generate(request,candidate_ids=[key]))
        assert result['trip'], (key,result['issues'])
        summary = result['trip']['planning']['summary']
        assert summary['stops']==1 and not summary['violations'] and not summary['unknownCosts'], key


def test_fixed_slots_and_holiday_constraints():
    _,_,places=planning_catalog()
    assert visit_slot(9*3600,places['beryland-binh-tan'],2) is None
    assert visit_slot(9*3600,places['dam-sen-water'],1) is None
    assert visit_slot(18*3600+60,places['ao-show-saigon'],0)==20*3600
    assert visit_slot(17*3600,places['lemlab-pottery-workshop'],0) is None
    assert places['com-tam-ngoc-doan-duong-van-hanh']['mealTypes']==['breakfast']
