"""Deterministic transport fixture for browser tests ONLY; never enabled by the app."""
import math
import json
import unicodedata

from fastapi import FastAPI, Request, HTTPException

app = FastAPI()


@app.post('/v1/chat/completions')
async def fake_model(request: Request):
    if request.headers.get('authorization') != 'Bearer e2e-only-not-a-secret':
        raise HTTPException(status_code=403, detail='Test fixture requires its own dummy key')
    payload = await request.json()
    user = json.loads(payload['messages'][-1]['content'])
    message = ''.join(c for c in unicodedata.normalize('NFD',user['message'].casefold().replace('đ','d')) if not unicodedata.combining(c))
    if 'current' in user:
        result = {'message':'Đã nhận diện yêu cầu. Hãy kiểm tra form.', 'fields':{'dayCount':2,'dailyKm':10,'totalKm':18,'budget':1200000,'travelers':2,'modes':['walking','driving'],'interests':['Văn hóa','Ẩm thực']},'questions':[]}
    elif 'phuong an 2' in message:
        result = {'action':'select_option','optionIndex':2,'message':'Chọn phương án 2.'}
    elif 'doi bao tang' in message or 'thay bao tang' in message:
        result = {'action':'suggest_replacement','placeId':'city-museum','categories':['Ngoài trời','Vui chơi'],'message':'Đổi bảo tàng sang điểm ngoài trời hoặc vui chơi.'}
    elif 'doi ngay' in message:
        result = {'action':'rebuild_day','dayIndex':0,'categories':['Ngoài trời'],'message':'Xây lại ngày 1 theo hoạt động ngoài trời.'}
    elif 'ca ngay' in message:
        result = {'action':'set_activity','placeId':'saigon-zoo','durationMinutes':420,'message':'Dành cả ngày ở Thảo Cầm Viên.'}
    elif 'nhe' in message:
        result = {'action':'relax_day','message':'Đề xuất bớt một điểm chưa đi; giữ điểm đã hoàn thành.', 'recommendedIds':[]}
    elif 'it di bo' in message:
        result = {'action':'change_mode','mode':'driving','message':'Đề xuất đổi các chặng pending phù hợp sang taxi.', 'recommendedIds':[]}
    else:
        result = {'action':'answer','message':'Có thể xem Dinh Độc Lập theo dữ liệu có nguồn trong catalog.', 'recommendedIds':['independence']}
    return {'choices':[{'finish_reason':'stop','message':{'role':'assistant','content':json.dumps(result,ensure_ascii=False)}}]}


def measure(a, b, profile):
    rad = math.pi / 180
    delta_lat, delta_lng = (b[1] - a[1]) * rad, (b[0] - a[0]) * rad
    h = math.sin(delta_lat / 2)**2 + math.cos(a[1]*rad) * math.cos(b[1]*rad) * math.sin(delta_lng / 2)**2
    distance = 6371000 * 2 * math.atan2(math.sqrt(h), math.sqrt(max(0, 1-h))) * 1.25
    return distance, distance / (1.25 if profile == 'routed-foot' else 6)


@app.get('/health')
def health():
    return {'fixture': 'test-only'}


@app.get('/{profile}/{service}/v1/{mode}/{coordinates:path}')
def route(profile: str, service: str, mode: str, coordinates: str):
    points = [list(map(float, p.split(','))) for p in coordinates.split(';')]
    if service == 'table':
        return {'code': 'Ok', 'distances': [[measure(a,b,profile)[0] for b in points] for a in points],
                'durations': [[measure(a,b,profile)[1] for b in points] for a in points]}
    meters, seconds = measure(points[0], points[-1], profile)
    return {'code': 'Ok', 'routes': [{'distance': meters, 'duration': seconds, 'geometry': {'type': 'LineString', 'coordinates': points}}]}
