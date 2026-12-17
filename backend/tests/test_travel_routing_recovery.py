import asyncio
from contextlib import asynccontextmanager

import httpx
import pytest

from app.core.errors import AppError
from app.features.travel_planning import routing
from app.features.travel_planning.routing import TravelRouting


@pytest.fixture
def transport(monkeypatch):
    def install(handler):
        @asynccontextmanager
        async def client():
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as session:
                yield session
        monkeypatch.setattr(routing, 'create_http_client', client)
    async def noop(*args): pass
    monkeypatch.setattr(routing, 'wait_for_routing_slot', noop)
    monkeypatch.setattr(routing.asyncio, 'sleep', noop)
    return install


def test_full_catalog_table_is_sent_once(monkeypatch):
    adapter = TravelRouting(max_table_points=64)
    points = [{'lat':10.7+i*.001,'lng':106.7} for i in range(45)]
    calls = []
    async def request(mode, service, chunk, params):
        calls.append(len(chunk))
        return {'code':'Ok', 'distances':[[i*100+j for j in range(len(chunk))] for i in range(len(chunk))],
                'durations':[[i+j for j in range(len(chunk))] for i in range(len(chunk))]}
    monkeypatch.setattr(adapter, '_request', request)
    result = asyncio.run(adapter.matrix(points, 'walking'))
    assert calls == [45] and result[44][2]['meters'] == 4402


def test_provider_too_big_splits_without_losing_directed_or_unreachable_edges(transport):
    requests = []
    def handler(request):
        coords = request.url.path.rsplit('/',1)[-1].split(';')
        ids = [round((float(c.split(',')[1])-10.7)*1000) for c in coords]
        requests.append(len(ids))
        if len(ids)>4: return httpx.Response(400,json={'code':'TooBig','message':'capacity'})
        matrix = [[None if (a,b)==(1,5) else a*100+b for b in ids] for a in ids]
        return httpx.Response(200,json={'code':'Ok','distances':matrix,'durations':matrix})
    transport(handler)
    points = [{'lat':10.7+i*.001,'lng':106.7} for i in range(7)]
    result = asyncio.run(TravelRouting(max_table_points=8).matrix(points,'driving'))
    assert requests[0]==7 and all(size<=4 for size in requests[1:])
    assert result[1][5] is None and result[5][1]['meters']==501


def test_catalog_with_origin_and_destination_can_exceed_one_provider_table(monkeypatch):
    adapter = TravelRouting(max_table_points=64)
    points = [{'lat': 10.7 + i * .001, 'lng': 106.7} for i in range(65)]
    calls = []

    async def request(mode, service, chunk, params):
        calls.append(len(chunk))
        indices = [round((p['lat'] - 10.7) * 1000) for p in chunk]
        return {'code': 'Ok', 'distances': [[a * 100 + b for b in indices] for a in indices],
                'durations': [[a + b for b in indices] for a in indices]}

    monkeypatch.setattr(adapter, '_request', request)
    result = asyncio.run(adapter.matrix(points, 'walking'))
    assert max(calls) == 64
    assert result[64][2]['meters'] == 6402
    assert result[2][64]['meters'] == 264


@pytest.mark.parametrize('first', ['timeout', 'rate_limit', 'upstream'])
def test_transient_failure_retries_once_then_caches_success(transport, first):
    requests = []
    def handler(request):
        requests.append(request)
        if len(requests)==1:
            if first=='timeout': raise httpx.ReadTimeout('transient',request=request)
            return httpx.Response(429 if first=='rate_limit' else 503,json={'error':'busy'},headers={'Retry-After':'1'})
        return httpx.Response(200,json={'code':'Ok','distances':[[0,1],[2,0]],'durations':[[0,1],[2,0]]})
    transport(handler)
    async def exercise():
        adapter=TravelRouting()
        points=[{'lat':10.7,'lng':106.7},{'lat':10.701,'lng':106.7}]
        assert (await adapter.matrix(points,'walking'))[1][0]['meters']==2
        await adapter.matrix(points,'walking')
    asyncio.run(exercise())
    assert len(requests)==2


@pytest.mark.parametrize('status,expected', [(429,'travel_routing_rate_limited'),(503,'travel_routing_unavailable')])
def test_exhausted_retry_preserves_actionable_error_without_response_secrets(transport,status,expected):
    calls=[]
    def handler(request):
        calls.append(request)
        return httpx.Response(status,json={'error':'private-upstream-diagnostic'})
    transport(handler)
    with pytest.raises(AppError) as caught:
        asyncio.run(TravelRouting().matrix([{'lat':10.7,'lng':106.7}]*2,'walking'))
    assert len(calls)==2 and caught.value.code==expected
    assert 'private-upstream' not in caught.value.message


def test_bad_coordinate_is_not_reported_as_lost_service_or_retried(transport):
    calls=[]
    def handler(request):
        calls.append(request)
        return httpx.Response(400,json={'code':'NoSegment','message':'point outside graph'})
    transport(handler)
    with pytest.raises(AppError) as caught:
        asyncio.run(TravelRouting().matrix([{'lat':10.7,'lng':106.7}]*2,'walking'))
    assert caught.value.code=='travel_routing_point_off_network'
    assert caught.value.status_code==422 and len(calls)==1
