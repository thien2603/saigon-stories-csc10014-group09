"""Share request spacing between travel and legacy restaurant routing in one process."""
import asyncio
import time

_lock = asyncio.Lock()
_last_request = 0.0


async def wait_for_routing_slot():
    global _last_request
    async with _lock:
        await asyncio.sleep(max(0, 1.1 - (time.monotonic() - _last_request)))
        _last_request = time.monotonic()
