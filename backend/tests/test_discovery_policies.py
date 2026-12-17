import asyncio
import copy

import pytest
from pydantic import ValidationError

from app.features.travel_planning import service
from app.features.travel_planning.grouping import assign_days
from app.features.travel_planning.schemas import TripInput, TripRecord
from app.features.travel_planning.rhythm import complete_day
from test_travel_planning import INPUT, Roads


def option(mask, region, diversity=1, km=2):
    return {'mask':mask,'km':km,'cost':0,'stops':[{'placeId':str(mask)}],
            'discovery':{'region':{'id':region,'name':region},'diversityScore':diversity,'repeatedTypes':0}}


def test_distinct_regions_is_hard_and_prefer_is_soft():
    same = [[option(1,'a')],[option(2,'a')]]
    args = (3,0,[{'id':'d1'},{'id':'d2'}],20,100)
    assert assign_days(same,*args,policy={'regionPolicy':'distinct'}) is None
    assert assign_days(same,*args,policy={'regionPolicy':'prefer'})
    different = [same[0], [option(2,'a'),option(4,'b',km=4)]]
    chosen = assign_days(different,1,0,args[2],20,100,policy={'regionPolicy':'prefer'})
    assert chosen[1]['stops'][0]['placeId'] == '4'


def test_diverse_vs_theme_changes_selection_with_same_count():
    choices = [[option(3,'a',1,2),option(12,'a',2,4)]]
    diverse = assign_days(choices,0,0,[{'id':'d1'}],20,100,policy={'regionPolicy':'none','experienceMode':'diverse'})
    theme = assign_days(choices,0,0,[{'id':'d1'}],20,100,policy={'regionPolicy':'none','experienceMode':'theme'})
    assert diverse[0]['stops'][0]['placeId'] == '12'
    assert theme[0]['stops'][0]['placeId'] == '3'


def test_diverse_prefers_new_experiences_across_days_after_requested_categories():
    museum = option(1, 'a')
    museum['discovery']['experienceTypes'] = ['Bảo tàng']
    another_museum = option(2, 'b')
    another_museum['discovery']['experienceTypes'] = ['Bảo tàng']
    ice_rink = option(4, 'b', km=4)
    ice_rink['discovery']['experienceTypes'] = ['Trượt băng']
    args = ([[museum], [another_museum, ice_rink]], 1, 7, [{'id': 'd1'}, {'id': 'd2'}], 20, 100)
    policy = {'regionPolicy': 'distinct', 'experienceMode': 'diverse'}
    days = assign_days(*args, policy=policy, interest_masks=(3, 4))
    assert days[1]['stops'][0]['placeId'] == '4'
    days = assign_days(*args, policy=policy, interest_masks=(7,))
    assert days[1]['stops'][0]['placeId'] == '4'
    constrained = (*args[:4], 4, 100)
    days = assign_days(*constrained, policy=policy, interest_masks=(3, 4))
    assert days[1]['stops'][0]['placeId'] == '2'


def test_soft_region_preference_does_not_underfill_an_otherwise_feasible_day():
    near = option(1, 'a')
    full = option(2, 'a')
    sparse = option(4, 'b')
    near['discovery']['mainVisits'] = full['discovery']['mainVisits'] = 3
    sparse['discovery']['mainVisits'] = 2
    args = ([[near], [full, sparse]], 0, 0, [{'id':'d1'},{'id':'d2'}], 20, 100)
    chosen = assign_days(*args, policy={'regionPolicy':'prefer','pace':'balanced'})
    assert chosen[1]['stops'][0]['placeId'] == '2'
    strict = assign_days(*args, policy={'regionPolicy':'distinct','pace':'balanced'})
    assert strict[1]['stops'][0]['placeId'] == '4'


def test_full_day_counts_as_a_filled_day_instead_of_being_penalized_for_one_stop():
    full_day = option(1, 'a', km=2)
    full_day['discovery'].update(mainVisits=1, fullDay=True)
    short_day = option(2, 'a', km=2)
    short_day['discovery'].update(mainVisits=2)
    days = assign_days([[full_day,short_day]], 0, 0, [{'id':'d1'}], 20, 100,
                       policy={'regionPolicy':'prefer','pace':'balanced'})
    assert days[0]['stops'][0]['placeId'] == '1'


@pytest.fixture
def catalog(monkeypatch):
    values = {}
    for i in range(1,5):
        values[f'p{i}'] = {'id':f'p{i}','name':f'Điểm {i}','category':'Văn hóa','lat':10.777+i*.001,'lng':106.7,
            'region':{'id':'a' if i < 3 else 'b','name':'Khu A' if i < 3 else 'Khu B'},
            'minutes':45,'durationClass':'short','activityKind':'visit','planningEligible':True,'planningPrice':10000,
            'weekly':{str(d):[[420,1320]] for d in range(7)}}
    for i in range(1,4):
        values[f'f{i}'] = copy.deepcopy(values['p1']) | {'id':f'f{i}','name':f'Quán {i}','category':'Ẩm thực','activityKind':'meal','minutes':45,'planningPrice':20000}
    monkeypatch.setattr(service,'planning_catalog',lambda:({'version':'test'},{'version':'test','notice':'snapshot'},values))
    return values


def generate(**changes):
    return asyncio.run(service.Planner(Roads()).generate(TripInput(**(INPUT | {'endTime':'21:00','dailyKm':50,'totalKm':100} | changes))))


def rhythm(venue='provided', evening=False):
    return {'meals':[
        {'kind':'breakfast','start':'08:30','end':'10:00','durationMinutes':30,'venue':venue,'estimatedCostPerPerson':10000},
        {'kind':'lunch','start':'11:30','end':'13:00','durationMinutes':45,'venue':venue,'estimatedCostPerPerson':10000},
        {'kind':'dinner','start':'17:30','end':'19:30','durationMinutes':60,'venue':venue,'estimatedCostPerPerson':10000}],
        'rest':{'start':'13:00','end':'14:00','durationMinutes':30},'evening':evening}


def test_generated_days_have_different_regions_and_validate_manual_violation(catalog):
    result = generate(regionPolicy='distinct',requiredPlaceIds=['p1','p2','p3','p4'])
    assert result['trip'], result['issues']
    days = result['trip']['planning']['summary']['days']
    assert {d['discovery']['region']['id'] for d in days} == {'a','b'}
    for p in catalog.values(): p['region']={'id':'a','name':'Khu A'}
    assert generate(regionPolicy='distinct')['trip'] is None
    result = generate(regionPolicy='prefer')
    assert result['trip'] and any('cùng khu vực' in w for w in result['warnings'])


@pytest.mark.parametrize(('pace','cap'), [('relaxed',2),('balanced',3),('active',4)])
def test_pace_limits_main_stops(catalog,pace,cap):
    result = generate(dayCount=1,pace=pace)
    assert result['trip']
    assert result['trip']['planning']['summary']['days'][0]['discovery']['mainVisits'] <= cap


def test_provided_meals_rest_and_no_evening_are_time_safe_and_costed(catalog):
    result = generate(dayCount=1,dayRhythm=rhythm(),pace='balanced')
    assert result['trip'], result['issues']
    day = result['trip']['planning']['summary']['days'][0]
    assert len(day['scheduleBlocks']) == 4
    assert day['cost'] >= 60000  # three user estimates * two people
    assert day['totalMinutes'] == pytest.approx(day['travel']+day['activityMinutes']+day['outsideBreakMinutes']+day['waitingMinutes'])
    for stop in day['stops']:
        assert stop['departure'] <= '18:00'
        for block in day['scheduleBlocks']:
            assert stop['departure'] <= block['start'] or block['end'] <= stop['arrival']


def test_nearby_meals_are_real_stops_in_their_windows_and_can_repeat_on_other_dates(catalog):
    result = generate(dayRhythm=rhythm('nearby'),pace='relaxed')
    assert result['trip'], result['issues']
    TripRecord(**result['trip'])
    all_meals=[]
    for day in result['trip']['planning']['summary']['days']:
        meals = [s for s in day['stops'] if s.get('mealType')]
        assert len(meals) == 3
        all_meals += [s['placeId'] for s in meals]
        for stop in meals:
            slot=next(m for m in rhythm('nearby')['meals'] if m['kind']==stop['mealType'])
            assert slot['start'] <= stop['arrival'] < stop['departure'] <= slot['end']
        assert len(day['legs']) == len(day['stops'])+1
    assert len(all_meals) > len(set(all_meals))
    # Re-grouping keeps the distinct stop IDs/purposes of repeated restaurants.
    trip=TripRecord(**result['trip'])
    regrouped=asyncio.run(service.Planner(Roads()).regroup(trip,3))
    assert regrouped['trip'],regrouped['issues']
    TripRecord(**regrouped['trip'])
    original_meals=[[(s.id,s.placeId,s.mealType) for s in d.stops if s.mealType] for d in trip.days]
    after_meals=[[(s['id'],s['placeId'],s['mealType']) for s in d['stops'] if s.get('mealType')] for d in regrouped['trip']['days']]
    assert [set(d) for d in original_meals]==[set(d) for d in after_meals]


def test_missing_restaurant_data_never_invents_a_meal_or_relaxes_to_provided(catalog):
    for p in catalog.values():
        if p['activityKind']=='meal': p['planningEligible']=False
    result=generate(dayCount=1,dayRhythm=rhythm('nearby'))
    assert result['trip'] is None and any('quán' in s for s in result['issues'])


def test_auto_meals_use_real_venues_when_available_and_do_not_duplicate_time_or_cost(catalog):
    result=generate(dayCount=1,dayRhythm=rhythm('auto'),pace='relaxed')
    assert result['trip'],result['issues']
    day=result['trip']['planning']['summary']['days'][0]
    meals=[s for s in day['stops'] if s.get('mealType')]
    assert len(meals)==3
    assert all(catalog[s['placeId']]['activityKind']=='meal' for s in meals)
    assert not any(b.get('needsArrangement') for b in day['scheduleBlocks'])
    assert day['totalMinutes']==pytest.approx(day['travel']+day['activityMinutes']+day['outsideBreakMinutes']+day['waitingMinutes'])


def test_auto_meals_keep_explicit_arrangement_blocks_when_no_restaurants_fit(catalog):
    for p in catalog.values():
        if p['activityKind']=='meal': p['planningEligible']=False
    result=generate(dayCount=1,dayRhythm=rhythm('auto'),pace='relaxed')
    assert result['trip'],result['issues']
    day=result['trip']['planning']['summary']['days'][0]
    assert not any(s.get('mealType') for s in day['stops'])
    assert {b['kind'] for b in day['scheduleBlocks'] if b.get('needsArrangement')}=={'breakfast','lunch','dinner'}
    assert any('bạn cần tự sắp xếp' in w for w in result['warnings'])
    assert day['estimatedCost']==60000


def test_auto_can_mix_a_real_meal_and_fallback_without_double_booking(catalog):
    for key in ['f2','f3']: catalog[key]['planningEligible']=False
    catalog['f1']['weekly']={str(d):[[660,810]] for d in range(7)}
    result=generate(dayCount=1,dayRhythm=rhythm('auto'),pace='relaxed')
    assert result['trip'],result['issues']
    day=result['trip']['planning']['summary']['days'][0]
    assert [s['mealType'] for s in day['stops'] if s.get('mealType')]==['lunch']
    assert {b['kind'] for b in day['scheduleBlocks'] if b.get('needsArrangement')}=={'breakfast','dinner'}
    assert len(day['legs'])==len(day['stops'])+1


def test_rebuild_can_fill_missing_auto_meals_without_replacing_an_existing_meal(catalog):
    base=[{'id':'visit','placeId':'p1','mode':'walking','status':'pending'},
          {'id':'kept-dinner','placeId':'f1','mealType':'dinner','mode':'walking','status':'pending'}]
    trip=INPUT|{'dayRhythm':rhythm('auto')}
    variants=list(complete_day(trip,base,catalog,existing=True,fill_missing=True))
    assert variants
    assert all(next(s for s in stops if s.get('mealType')=='dinner')['id']=='kept-dinner' for stops in variants)
    assert any(any(s.get('mealType')=='lunch' for s in stops) for stops in variants)


def test_evening_requires_a_real_visit_after_eighteen(catalog):
    result=generate(dayCount=1,dayRhythm=rhythm(evening=True),pace='relaxed')
    assert result['trip'],result['issues']
    stops=result['trip']['planning']['summary']['days'][0]['stops']
    assert any(s.get('period')=='evening' and s['arrival']>='18:00' for s in stops)


def test_full_day_contains_requested_lunch_and_rest_without_double_count(catalog):
    catalog['p1']['minutes']=420
    catalog['p1']['durationClass']='full_day'
    # Fixture supplies the same typed profile as a real full-day venue.
    catalog['p1']['activity']={'kind':'visit','duration':{'minMinutes':360,'suggestedMinutes':420,'maxMinutes':480},'breakPolicy':{'mealMinutes':60,'restMinutes':30}}
    result=generate(dayCount=1,requiredPlaceIds=['p1'],dayRhythm=rhythm())
    assert result['trip'],result['issues']
    day=result['trip']['planning']['summary']['days'][0]
    assert day['discovery']['mainVisits']==1
    stop=next(s for s in day['stops'] if s['placeId']=='p1')
    assert stop['durationMinutes']==420
    assert [b['kind'] for b in stop['internalBlocks']]==['lunch','rest']
    assert day['internalBreakMinutes']==75
    assert len(day['legs'])==2


@pytest.mark.parametrize('change', [
    {'regionPolicy':'anything'}, {'pace':'fastest'}, {'experienceMode':'random'},
    {'dayRhythm':{'meals':[{'kind':'lunch','start':'12:00','end':'12:15','durationMinutes':60}]}},
    {'dayRhythm':{'meals':[{'kind':'lunch','start':'12:00','end':'13:00'}],'rest':{'start':'12:30','end':'13:30'}}},
    {'dayRhythm':{'meals':[{'kind':'breakfast','start':'07:00','end':'08:00'}]}},
])
def test_invalid_policies_and_overlapping_or_outside_windows_are_rejected(change):
    with pytest.raises(ValidationError): TripInput(**(INPUT|change))
