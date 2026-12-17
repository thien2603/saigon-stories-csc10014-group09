import copy

from app.features.travel_ai.suggestions import fingerprint
from app.features.travel_planning.schemas import TripRecord
from test_travel_ai import setup, HEADERS, INPUT


def single(trip):
    trip=copy.deepcopy(trip)
    trip['allowUnknownPrices']=True
    trip['requiredPlaceIds']=[]
    trip['activityPreferences']=[]
    trip['days']=[{'id':'d1','stops':[{'id':'s1','placeId':'city-museum','mode':'walking','status':'pending','locked':False}]}]
    return trip


def ask(client,trip,choices=None):
    return client.post('/api/v1/travel/ai/assistant',headers=HEADERS,json={'message':'Kiểm tra điều chỉnh','trip':trip,'dayIndex':0,'choices':choices or []})


def test_category_replacement_returns_comparable_validated_options_and_preserves_input(setup):
    client,model,_,trip=setup
    trip=single(trip); before=copy.deepcopy(trip)
    trip['planning']['summary']['km']=0  # old client cache must not define before metrics
    model.result={'action':'suggest_replacement','message':'Đổi bảo tàng sang ngắm cảnh.','placeId':'city-museum','categories':['Ngoài trời','Vui chơi']}
    response=ask(client,trip)
    assert response.status_code==200,response.text
    options=response.json()['options']
    assert 1<len(options)<=3
    assert len({o['choice']['decision']['replacementId'] for o in options})==len(options)
    assert all(o['metrics']['beforeKm']>0 and not o['proposal']['planning']['summary']['violations'] for o in options)
    assert all(o['changes']['removed']==['Bảo tàng TP.HCM'] for o in options)
    assert trip['days']==before['days']


def test_choose_option_two_and_reject_a_stale_choice(setup):
    client,model,_,trip=setup
    trip=single(trip)
    model.result={'action':'suggest_replacement','message':'Gợi ý đổi.','placeId':'city-museum','categories':['Ngoài trời','Vui chơi']}
    options=ask(client,trip).json()['options']
    assert len(options)>=2
    model.result={'action':'select_option','message':'Chọn phương án 2.','optionIndex':2}
    result=ask(client,trip,[o['choice'] for o in options]).json()
    assert result['proposal']
    expected=options[1]['choice']['decision']['replacementId']
    assert result['proposal']['days'][0]['stops'][0]['placeId']==expected
    trip['totalKm']+=1
    stale=ask(client,trip,[o['choice'] for o in options]).json()
    assert stale['proposal'] is None and any('hiệu lực' in i for i in stale['issues'])


def test_ai_can_set_full_day_duration_but_cannot_drop_locked_companion(setup):
    client,model,_,trip=setup
    trip=single(trip)
    trip['days'][0]['stops'][0]['placeId']='saigon-zoo'
    trip['days'][0]['stops'].append({'id':'second','placeId':'city-museum','mode':'walking','status':'pending','locked':False})
    model.result={'action':'set_activity','message':'Dành cả ngày tại Thảo Cầm Viên.','placeId':'saigon-zoo','durationMinutes':420}
    response=ask(client,trip)
    assert response.status_code==200,response.text
    proposal=response.json()['proposal']
    assert proposal, response.json()['issues']
    assert [s['placeId'] for s in proposal['days'][0]['stops']]==['saigon-zoo']
    assert proposal['activityPreferences'][0]['durationMinutes']==420
    trip['days'][0]['stops'][1]['locked']=True
    refused=ask(client,trip).json()
    assert refused['proposal'] is None and any('khóa' in i for i in refused['issues'])


def test_rebuild_only_target_day_preserves_other_dates_and_locked_place(setup):
    client,model,_,trip=setup
    values=INPUT|{'dayCount':2,'dailyKm':100,'totalKm':200,'allowUnknownPrices':True}
    trip=client.post('/api/v1/travel/plans',json=values).json()['trip']
    assert trip
    # A simple unstarted two-day itinerary with one mandatory museum kept on day 2.
    trip['requiredPlaceIds']=['independence']
    trip['days'][0]['stops']=[{'id':'first','placeId':'city-museum','mode':'walking','status':'pending','locked':False}]
    trip['days'][1]['stops']=[{'id':'other','placeId':'independence','mode':'walking','status':'pending','locked':True}]
    original=TripRecord(**trip).model_dump(mode='json')
    model.result={'action':'rebuild_day','message':'Đổi ngày 1 sang ngoài trời.','dayIndex':0,'categories':['Ngoài trời']}
    response=ask(client,trip)
    assert response.status_code==200,response.text
    result=response.json()
    assert result['proposal'],result['issues']
    assert result['proposal']['days'][1]==original['days'][1]
    assert 'independence' in result['proposal']['requiredPlaceIds']
    assert result['proposal']['days'][0]['id']==original['days'][0]['id']


def test_ambiguous_or_missing_target_and_unavailable_choices_do_not_mutate(setup):
    client,model,_,trip=setup
    before=copy.deepcopy(trip)
    model.result={'action':'suggest_replacement','message':'Đổi điểm.','categories':['Vui chơi']}
    result=ask(client,trip).json()
    assert result['proposal'] is None and result['issues']
    model.result={'action':'select_option','message':'Chọn phương án.','optionIndex':2}
    result=ask(client,trip).json()
    assert result['proposal'] is None and result['issues']
    assert trip==before


def test_requested_region_cannot_be_claimed_when_a_locked_anchor_keeps_the_old_region(setup):
    client,model,_,trip=setup
    trip=single(trip)
    trip['days'][0]['stops'][0]['locked']=True
    trip['requiredPlaceIds']=['city-museum']
    model.result={'action':'rebuild_day','message':'Chuyển sang ven sông.','regionId':'river','categories':['Ngoài trời']}
    result=ask(client,trip).json()
    assert result['proposal'] is None
    assert any('khu yêu cầu' in i or 'chia nhóm' in i for i in result['issues'])
