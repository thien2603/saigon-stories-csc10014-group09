import asyncio

from fastapi import APIRouter, Depends, Response

from app.core.errors import AppError
from .catalog import quality_report
from .routing import get_travel_routing
from .delay import replan_delay
from .schemas import DelayInput, TripInput, TripRecord, RegroupInput, OptimizeInput
from .service import Planner

router = APIRouter(prefix='/travel', tags=['travel-planning'])
planning_lock = asyncio.Lock()


@router.get('/planning-catalog')
def planning_catalog_quality():
    return quality_report()


async def bounded(operation, timeout_seconds=90):
    if planning_lock.locked():
        operation.close()
        raise AppError('Một lịch khác đang được tính. Vui lòng thử lại sau ít phút.', status_code=503, code='planner_busy')
    try:
        async with planning_lock, asyncio.timeout(timeout_seconds):
            return await operation
    except TimeoutError as exc:
        raise AppError('Tạo lịch quá thời gian chờ. Chuyến cũ vẫn được giữ; hãy thử lại với ít ngày hơn.', status_code=504, code='planning_timeout') from exc


@router.post('/plans')
async def generate_plan(payload: TripInput, response: Response, routing=Depends(get_travel_routing)):
    response.headers['Cache-Control'] = 'no-store'
    return await bounded(Planner(routing).generate(payload))


@router.post('/plans/validate')
async def validate_plan(payload: TripRecord, response: Response, routing=Depends(get_travel_routing)):
    response.headers['Cache-Control'] = 'no-store'
    return await bounded(Planner(routing).validate(payload))


@router.post('/plans/regroup')
async def regroup_plan(payload: RegroupInput, response: Response, routing=Depends(get_travel_routing)):
    response.headers['Cache-Control'] = 'no-store'
    return await bounded(Planner(routing).regroup(payload.trip, payload.clusterRadiusKm))


@router.post('/plans/optimize')
async def optimize_plan(payload: OptimizeInput, response: Response, routing=Depends(get_travel_routing)):
    response.headers['Cache-Control'] = 'no-store'
    return await bounded(Planner(routing).optimize(payload.trip, payload.dayIndex, payload.keepModes))


@router.post('/plans/compare')
async def compare_plans(payload: TripInput, response: Response, routing=Depends(get_travel_routing)):
    response.headers['Cache-Control'] = 'no-store'
    return await bounded(Planner(routing).generate(payload, compare=True), timeout_seconds=210)


@router.post('/plans/delay')
async def adjust_delay(payload: DelayInput, response: Response, routing=Depends(get_travel_routing)):
    response.headers['Cache-Control'] = 'no-store'
    return await bounded(replan_delay(Planner(routing), payload))
