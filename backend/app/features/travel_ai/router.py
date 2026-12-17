from fastapi import APIRouter, Depends, Request, Response

from app.features.accounts.router import browser_write, get_accounts
from app.features.travel_planning.router import bounded
from app.features.travel_planning.routing import get_travel_routing
from .provider import get_ai_provider
from .schemas import AssistantInput, InterpretInput
from .service import TravelAI

router = APIRouter(prefix='/travel/ai', tags=['travel-ai'])


def ai_write(request: Request, accounts=Depends(get_accounts)):
    browser_write(request)
    accounts.throttle('travel-ai:' + (request.client.host if request.client else 'unknown'),30,3600)


@router.get('/status')
def ai_status(response: Response, provider=Depends(get_ai_provider)):
    response.headers['Cache-Control'] = 'no-store'
    return provider.status()


@router.post('/interpret', dependencies=[Depends(ai_write)])
async def interpret(payload: InterpretInput, response: Response, provider=Depends(get_ai_provider), routing=Depends(get_travel_routing)):
    response.headers['Cache-Control'] = 'no-store'
    return await bounded(TravelAI(provider,routing).interpret(payload), timeout_seconds=110)


@router.post('/assistant', dependencies=[Depends(ai_write)])
async def assistant(payload: AssistantInput, response: Response, provider=Depends(get_ai_provider), routing=Depends(get_travel_routing)):
    response.headers['Cache-Control'] = 'no-store'
    return await bounded(TravelAI(provider,routing).chat(payload), timeout_seconds=210)
