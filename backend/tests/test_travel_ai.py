import asyncio
import copy
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.errors import AppError
from app.features.accounts.router import get_accounts
from app.features.accounts.service import AccountStore
from app.features.travel_ai import provider
from app.features.travel_ai.provider import FitAI, get_ai_provider
from app.features.travel_ai.schemas import Decision, Interpretation
from app.features.travel_planning.routing import get_travel_routing
from app.main import create_app

HEADERS = {'X-Saigon-Client':'web','Origin':'http://127.0.0.1:5173'}
INPUT = {'name':'AI test','startDate':'2026-11-30','dayCount':1,'dailyKm':20,'totalKm':30,'budget':1000000,'travelers':1,
         'origin':{'name':'PRIVATE ORIGIN','lat':10.7758,'lng':106.7004},'modes':['walking','driving']}


class Roads:
    def __init__(self): self.calls = 0
    async def matrix(self,points,mode):
        self.calls += 1
        return [[{'meters':0 if a['lat']==b['lat'] and a['lng']==b['lng'] else 1000,'seconds':300,'mode':mode} for b in points] for a in points]
    async def route(self,a,b,mode):
        self.calls += 1
        return {'meters':0 if a['lat']==b['lat'] and a['lng']==b['lng'] else 1000,'seconds':300,'mode':mode,'geometry':[[a['lng'],a['lat']],[b['lng'],b['lat']]]}


class Model:
    def __init__(self):
        self.result = {'action':'answer','message':'Thông tin từ catalog.','recommendedIds':['independence']}
        self.payloads = []
    def status(self): return {'configured':True,'model':'Qwen-27B','provider':'test'}
    async def structured(self,system,payload,contract):
        self.payloads.append(payload)
        return contract.model_validate(self.result)


@pytest.fixture
def setup(tmp_path):
    model, roads = Model(), Roads()
    app = create_app()
    app.dependency_overrides[get_ai_provider] = lambda:model
    app.dependency_overrides[get_travel_routing] = lambda:roads
    accounts = AccountStore(str(tmp_path/'accounts.sqlite3'))
    app.dependency_overrides[get_accounts] = lambda:accounts
    with TestClient(app) as client:
        trip = client.post('/api/v1/travel/plans',json=INPUT).json()['trip']
        assert trip
        yield client,model,roads,trip


def test_interpret_schema_and_prompt_fields_are_separate_from_coordinates(setup):
    client,model,_,_ = setup
    model.result = {'message':'Kiểm tra form.','fields':{'dayCount':2,'dailyKm':10,'totalKm':18,'modes':['walking','driving']},'questions':[]}
    response = client.post('/api/v1/travel/ai/interpret',headers=HEADERS,json={'message':'Đi hai ngày, 10 km mỗi ngày, 18 km toàn chuyến'})
    assert response.status_code == 200
    assert response.json()['fields']['dailyKm'] == 10
    assert response.json()['fields']['totalKm'] == 18
    assert 'origin' not in model.payloads[0]
    assert 'API_KEY' not in json.dumps(response.json())


def test_outdoor_prompt_requires_both_venues_and_keeps_meals_enabled(setup):
    client, model, _, _ = setup
    prompt = ('TP.HCM 2 ngày từ 2026-12-14, 2 người. Mỗi ngày một khu khác nhau. '
              'Tối đa 25 km/ngày, 45 km/chuyến. Ngân sách 3000000 đồng cả nhóm. Có bữa ăn. '
              'Ưu tiên vui chơi ngoài trời. Bắt buộc Công viên văn hóa Đầm Sen và Khu du lịch Văn Thánh. '
              'Cho phép điểm chưa có giá.')
    response = client.post('/api/v1/travel/ai/interpret', headers=HEADERS, json={'message': prompt})
    assert response.status_code == 200
    result = response.json()
    assert not result['questions'] and not result['skipRhythm'] and not model.payloads
    assert result['fields']['requiredPlaceIds'] == ['dam-sen-cultural', 'khu-du-lich-van-thanh']
    assert result['fields']['interests'] == ['Vui chơi', 'Ngoài trời']
    assert result['fields']['regionPolicy'] == 'distinct' and result['fields']['allowUnknownPrices']


def test_recreation_sample_sets_variety_and_meals_without_requiring_fixed_stops(setup):
    client, model, _, _ = setup
    prompt = ('TP.HCM 2 ngày từ 2026-12-14, 2 người. Mỗi ngày một khu khác nhau. '
              'Tối đa 32 km/ngày, 60 km/chuyến. Ngân sách 3000000 đồng cả nhóm. Có bữa ăn. '
              'Ưu tiên đa dạng điểm vui chơi, ngoài trời và chụp ảnh.')
    response = client.post('/api/v1/travel/ai/interpret', headers=HEADERS, json={'message': prompt})
    assert response.status_code == 200, response.text
    result = response.json()
    assert result['fields']['interests'] == ['Vui chơi', 'Ngoài trời', 'Chụp ảnh']
    assert result['fields']['experienceMode'] == 'diverse'
    assert result['fields']['pace'] == 'balanced'
    assert not result['fields'].get('requiredPlaceIds') and not result['skipRhythm']
    assert not model.payloads


def test_ai_routes_require_browser_headers_and_status_has_no_secret(setup):
    client,model,_,_ = setup
    assert client.get('/api/v1/travel/ai/status').json() == model.status()
    assert client.post('/api/v1/travel/ai/interpret',json={'message':'Hi'}).status_code == 403
    assert client.post('/api/v1/travel/ai/interpret',headers=HEADERS|{'Origin':'https://outside.example'},json={'message':'Hi'}).status_code == 403
    assert not model.payloads


def test_grounded_answer_uses_canonical_links_and_omits_origin_session_and_cached_metrics(setup):
    client,model,_,trip = setup
    trip['planning'] = {'summary':{'km':999999},'secret':'DO NOT SEND'}
    result = client.post('/api/v1/travel/ai/assistant',headers=HEADERS,json={'message':'Gợi ý điểm lịch sử','trip':trip,'dayIndex':0}).json()
    assert result['proposal'] is None and result['sources'][0]['placeId'] == 'independence'
    assert result['sources'][0]['url'].startswith('https://dinhdoclap.gov.vn/')
    sent = json.dumps(model.payloads[-1],ensure_ascii=False)
    assert 'PRIVATE ORIGIN' not in sent and 'DO NOT SEND' not in sent and 'csrfToken' not in sent
    assert 'lat' not in model.payloads[-1]['trip']


def test_unknown_place_from_model_is_rejected_without_mutation(setup):
    client,model,_,trip = setup
    original = copy.deepcopy(trip)
    model.result = {'action':'add_stop','message':'Thêm điểm','placeId':'invented-place','recommendedIds':[]}
    response = client.post('/api/v1/travel/ai/assistant',headers=HEADERS,json={'message':'Thêm điểm','trip':trip,'dayIndex':0})
    assert response.status_code == 502 and response.json()['error']['code'] == 'ai_unknown_place'
    assert trip == original


def test_relax_day_validates_real_proposal_and_keeps_visited_stops(setup):
    client,model,_,trip = setup
    trip['status'] = 'active'
    first = trip['days'][0]['stops'][0]
    first['status'] = 'done'
    original = copy.deepcopy(trip)
    model.result = {'action':'relax_day','message':'Giảm một điểm chưa đi.','recommendedIds':[]}
    response = client.post('/api/v1/travel/ai/assistant',headers=HEADERS,json={'message':'Ngày nhẹ hơn','trip':trip,'dayIndex':0})
    assert response.status_code == 200
    proposed = response.json()['proposal']
    assert proposed is not None
    assert len(proposed['days'][0]['stops']) == len(trip['days'][0]['stops'])-1
    assert next(s for s in proposed['days'][0]['stops'] if s['id']==first['id'])['status'] == 'done'
    assert proposed['planning']['summary']['violations'] == []
    assert trip == original


def test_locked_mandatory_stops_and_transport_permissions_cannot_be_overridden(setup):
    client,model,_,trip = setup
    first = trip['days'][0]['stops'][0]
    first['locked'] = True
    model.result = {'action':'remove_stop','message':'Bỏ điểm','placeId':first['placeId']}
    result = client.post('/api/v1/travel/ai/assistant',headers=HEADERS,json={'message':'Bỏ điểm','trip':trip,'dayIndex':0}).json()
    assert result['proposal'] is None and result['issues']
    for d in trip['days']:
        d['returnMode'] = 'walking'
        for s in d['stops']: s['mode']='walking'
    trip['modes']=['walking']
    model.result = {'action':'change_mode','mode':'driving','message':'Đổi taxi'}
    result = client.post('/api/v1/travel/ai/assistant',headers=HEADERS,json={'message':'Taxi','trip':trip,'dayIndex':0}).json()
    assert result['proposal'] is None and result['issues']


TC05 = ('Đổi chặng đến một điểm chưa đi ở ngày 1 sang taxi để đi bộ ít hơn. '
        'Giữ các địa điểm và khu của từng ngày.')


@pytest.mark.parametrize('message,place_id,expected', [
    (TC05, None, ['city-museum']),
    (TC05, 'ben-thanh', ['ben-thanh']),
    ('Đổi chặng đến Chợ Bến Thành sang taxi.', 'ben-thanh', ['ben-thanh']),
    ('Đổi tất cả các chặng ngày 1 sang taxi.', None, ['city-museum','ben-thanh']),
    ('Đổi một chặng sang taxi, giữ tất cả các chặng khác.', None, []),
    ('Đổi sang taxi.', None, []),
])
def test_tc05_mode_scope(setup, message, place_id, expected):
    client, model, roads, _ = setup
    trip = dict(INPUT, id='tc05', dayCount=2, startDate='2026-12-14', days=[
        dict(id=str(i), returnMode='walking', stops=[
            dict(id=k, placeId=k, mode='walking') for k in places
        ]) for i,places in enumerate([['city-museum','ben-thanh'],
                                     ['trung-tam-trien-lam-quy-hoach-tphcm','city-theatre']])
    ])
    model.result = dict(action='change_mode', dayIndex=0, mode='driving', placeId=place_id, message='Taxi')
    calls = roads.calls
    response = client.post('/api/v1/travel/ai/assistant', headers=HEADERS,
                           json=dict(message=message, trip=trip, dayIndex=0))
    assert response.status_code == 200
    data = response.json()
    if not expected:
        assert data['proposal'] is None and data['needsDestination'] and '?' in data['reply']
        assert calls == roads.calls
        return
    proposal = data['proposal']
    assert proposal and not proposal['planning']['summary']['violations']
    for old,new in zip(trip['days'],proposal['days'],strict=True):
        assert old['returnMode'] == new['returnMode']
        assert [(s['placeId'],s['mode']) for s in new['stops']] == [
            (s['placeId'], 'driving' if s['placeId'] in expected else 'walking') for s in old['stops']
        ]


@pytest.mark.parametrize('guard', ['locked', 'required', 'arrived', 'done', 'skipped', 'already_driving'])
def test_tc05_does_not_change_protected_or_ineligible_stops(guard):
    from app.features.travel_ai.service import TravelAI
    stops = [dict(placeId=k,mode='walking',status='pending') for k in ('a','b','c')]
    if guard == 'locked':
        stops[0]['locked'] = True
    elif guard == 'already_driving':
        stops[0]['mode'] = 'driving'
    elif guard != 'required':
        stops[0]['status'] = guard
    trip = dict(modes=['walking','driving'], requiredPlaceIds=['a'] if guard=='required' else [])
    old = copy.deepcopy(stops)
    decision = Decision(action='change_mode', mode='driving', message='Taxi')
    TravelAI.apply_decision(trip, {'stops':stops}, decision, scope='any_one')
    assert stops == [old[0], dict(old[1], mode='driving'), old[2]]


@pytest.mark.parametrize('place_id',['workshop','banh-xeo-46a'])
def test_missing_hours_or_price_does_not_turn_into_fabricated_availability(setup,place_id,monkeypatch):
    monkeypatch.setenv('APP_TRAVEL_DEMO_PLANNING','false')
    client,model,_,trip = setup
    model.result={'action':'add_stop','placeId':place_id,'message':'Đề xuất thêm'}
    result=client.post('/api/v1/travel/ai/assistant',headers=HEADERS,json={'message':'Thêm quán','trip':trip,'dayIndex':0}).json()
    assert result['proposal'] is None and result['issues']
    assert result['sources'][0]['placeId'] == place_id


def test_model_cannot_change_budget_to_make_a_proposal_pass(setup):
    client,model,_,trip=setup
    trip['budget']=0
    model.result={'action':'relax_day','message':'Ngày nhẹ hơn'}
    result=client.post('/api/v1/travel/ai/assistant',headers=HEADERS,json={'message':'Ngày nhẹ hơn','trip':trip,'dayIndex':0}).json()
    assert result['proposal'] is None and result['issues']
    assert trip['budget']==0


def test_model_calls_are_rate_limited(setup):
    client,model,_,_=setup
    model.result={'message':'Hi','fields':{},'questions':[]}
    for _ in range(30):
        assert client.post('/api/v1/travel/ai/interpret',headers=HEADERS,json={'message':'Hi'}).status_code==200
    assert client.post('/api/v1/travel/ai/interpret',headers=HEADERS,json={'message':'Hi'}).status_code==429


def test_provider_uses_compatible_endpoint_and_never_returns_raw_auth_error(monkeypatch):
    monkeypatch.setattr(provider,'configuration',lambda:('private-test-key','https://ai.example/v1','Qwen-27B'))
    original = httpx.AsyncClient
    def handler(request):
        assert str(request.url)=='https://ai.example/v1/chat/completions'
        assert request.headers['Authorization']=='Bearer private-test-key'
        body=json.loads(request.content)
        assert body['model']=='Qwen-27B' and body['stream'] is False
        return httpx.Response(401,json={'error':'private-test-key MUST NOT BE RETURNED'})
    monkeypatch.setattr(provider.httpx,'AsyncClient',lambda **kwargs:original(transport=httpx.MockTransport(handler)))
    with pytest.raises(AppError) as error:
        asyncio.run(FitAI().complete([{'role':'user','content':'Hi'}]))
    assert error.value.code=='ai_auth_failed'
    assert 'private-test-key' not in str(error.value)


def test_structured_json_rejects_out_of_range_output_and_accepts_fences(monkeypatch):
    async def good(*args,**kwargs): return '```json\n{"message":"Hi","fields":{"dayCount":2},"questions":[]}\n```'
    ai=FitAI()
    monkeypatch.setattr(ai,'complete',good)
    assert asyncio.run(ai.structured('system',{},Interpretation)).fields.dayCount==2
    async def invalid(*args,**kwargs): return '{"message":"Hi","fields":{"dayCount":9},"questions":[]}'
    monkeypatch.setattr(ai,'complete',invalid)
    with pytest.raises(AppError) as error:
        asyncio.run(ai.structured('system',{},Interpretation))
    assert error.value.code=='ai_invalid_output'


def test_private_config_file_has_separate_values_and_environment_takes_precedence(monkeypatch,tmp_path):
    path=tmp_path/'.env.local'
    path.write_text('FITAI_API_KEY=test-only\nFITAI_BASE_URL=https://one.example/v1\nFITAI_MODEL=Qwen-27B\nUNRELATED=ignored\n',encoding='utf-8')
    monkeypatch.setattr(provider,'LOCAL_CONFIG',path)
    for key in ('FITAI_API_KEY','FITAI_BASE_URL','FITAI_MODEL'): monkeypatch.delenv(key,raising=False)
    assert provider.configuration()==('test-only','https://one.example/v1','Qwen-27B')
    monkeypatch.setenv('FITAI_API_KEY','env-test-only')
    assert provider.configuration()[0]=='env-test-only'


def test_ai_cannot_announce_change_that_failed_validation(setup):
    client, model, _, trip = setup
    model.result = {'action':'remove_stop', 'placeId':'double-decker-bus', 'message':'Đã xóa xe buýt.'}
    data = client.post('/api/v1/travel/ai/assistant', headers=HEADERS,
                       json={'message':'Xóa xe buýt', 'trip':trip, 'dayIndex':0}).json()
    assert data['issues'] and data['proposal'] is None
    assert 'Đã xóa' not in data['reply'] and 'giữ nguyên' in data['reply']


def test_coffee_and_bus_with_estimate_and_fixed_costs(setup):
    client, model, roads, trip = setup
    text = 'TP.HCM 1 ngày từ 2026-12-14, 2 người. Mỗi ngày một khu khác nhau. Tối đa 25 km/ngày, 25 km/chuyến. Ngân sách 1500000 đồng cả nhóm. Chỉ tham quan. Cà phê và xe buýt hai tầng, dự trù 100000 đồng cà phê mỗi người.'
    response = client.post('/api/v1/travel/ai/interpret', headers=HEADERS,json={'message':text}).json()
    assert response['interpretationSource'] == 'template'
    config = INPUT | response['fields'] | {'modes':['driving']}
    config['expenses'].update(taxiPerKm=10000, reserve=20000, roomPerNight=350000)
    result = client.post('/api/v1/travel/plans',json=config).json()
    assert result['trip'],result
    summary = result['trip']['planning']['summary']
    stops = {s['placeId']:s for s in summary['days'][0]['stops']}
    assert stops['double-decker-bus']['durationMinutes'] == 75
    assert stops['sai-gon-oi-nguyen-hue']['priceBasis'] == 'user_estimate'
    assert summary['fixedCost'] == 20000 and summary['cost'] == 550000
    assert not client.post('/api/v1/travel/plans',json=config | {'budget':549999}).json()['trip']


def test_dynamic_delay_preserves_completed_stop_and_validates_end_time(setup):
    client, _, _, trip = setup
    completed = trip['days'][0]['stops'][0]
    completed.update(status='done',locked=True)
    payload = {'trip': trip, 'dayIndex': 0, 'minutes': 15}
    result = client.post('/api/v1/travel/plans/delay',json=payload).json()
    assert result.get('trip'), result
    updated = result['trip']
    from app.features.travel_planning.schemas import Stop
    assert updated['days'][0]['stops'][0] == Stop(**completed).model_dump(mode='json') | {'delayAfter':15}
    assert updated['planning']['summary']['days'][0]['stops'][0]['arrival'] == trip['planning']['summary']['days'][0]['stops'][0]['arrival']
    assert not updated['planning']['summary']['violations']
    assert not client.post('/api/v1/travel/plans/delay', json=payload | {'trip':trip | {'endTime':'08:35'}}).json()['trip']
    assert client.post('/api/v1/travel/plans/delay',json=payload | {'minutes':-1}).status_code == 422


def test_compare_shares_routing_and_keeps_required_points(setup):
    client,_,roads,_=setup
    data = client.post('/api/v1/travel/plans/compare',json=INPUT | {'requiredPlaceIds':['independence'], 'pace':'relaxed'}).json()
    assert len(data['options']) == 3
    signatures = set()
    for option in data['options']:
        summary = option['trip']['planning']['summary']
        assert not summary['violations']
        ids = frozenset(s['placeId'] for s in summary['days'][0]['stops'])
        assert 'independence' in ids
        signatures.add(ids)
    assert len(signatures) == 3


def test_manual_transit_counts_fares_distance_duration_and_never_fakes_geometry(setup):
    client, _, roads, trip = setup
    leg = {'start':'@origin','end':trip['days'][0]['stops'][0]['placeId'],
           'mode':'metro','km':1.2,'minutes':19,'fare':12000}
    trip['days'][0]['transit']=[leg]
    trip['travelers']=2
    trip['budget']=5000000
    result=client.post('/api/v1/travel/plans/validate',json=trip).json()
    assert result.get('trip'),result
    day = result['trip']['planning']['summary']['days'][0]
    assert day['transitCost']==24000
    assert day['legs'][0]['mode']=='metro' and not day['legs'][0]['geometry']
    assert day['stops'][0]['distance']==1.2 and day['stops'][0]['travelMinutes']==19
    leg['start']='wrong-endpoint'
    assert not client.post('/api/v1/travel/plans/validate',json=trip).json()['trip']
