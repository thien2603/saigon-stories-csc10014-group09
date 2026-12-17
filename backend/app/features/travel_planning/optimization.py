"""Exact fixed-membership TSP with time windows, directed edges and mode choices.

Held–Karp states (visited set, last stop) retain a distance/finish-time Pareto
frontier. Earlier AND shorter labels dominate because waiting is allowed and
edge times do not depend on the departure time. No beam truncation is used here.
"""
from dataclasses import dataclass
from datetime import date, timedelta

from app.core.errors import AppError
from .schedule import clock_seconds, visit_slot, available_on
from .activities import day_activity_issues
from .rhythm import reservations, travel_departure, stop_place, visit_with_breaks, rhythm_issues


@dataclass(frozen=True, slots=True)
class Label:
    meters: float
    finish: float
    path: tuple


def retain(frontier, candidate):
    # Do not discard a longer-but-earlier label: it may be the only one that
    # can reach a later attraction before its last-admission/closing deadline.
    if any(old.meters <= candidate.meters and old.finish <= candidate.finish for old in frontier):
        return
    frontier[:] = [old for old in frontier if not (candidate.meters <= old.meters and candidate.finish <= old.finish)]
    frontier.append(candidate)


def shortest_day(trip, day_index, stops, places, index, matrices, keep_modes=True, fixed_positions=None):
    """Return the exact shortest feasible ordering on the supplied matrix.

    At most eight active stops. An expansion limit fails explicitly instead of
    mislabelling an unfinished search as exact. No network calls occur here.
    Start/end legs and the taxi wait assumption are included in every solution.
    """
    if len(stops) > 8:
        raise AppError('Tối ưu chính xác hỗ trợ tối đa 8 điểm trong một ngày.', status_code=422, code='optimization_stop_limit')
    if not stops:
        return {'stops': [], 'returnMode': None, 'meters': 0, 'finish': clock_seconds(trip['startTime']), 'expansions': 0}
    if day_activity_issues(stops, places):
        return None
    if rhythm_issues(stops, places, trip): return None
    blocks = reservations(trip, stops)
    positions = fixed_positions if fixed_positions is not None else {p: s['placeId'] for p, s in enumerate(stops) if s.get('locked')}
    by_id = {s['placeId']: i for i, s in enumerate(stops)}
    if any(position >= len(stops) or place_id not in by_id for position, place_id in positions.items()):
        return None
    fixed_ids = set(positions.values())
    day_date = date.fromisoformat(trip['startDate']) + timedelta(days=day_index)
    if any(not available_on(places[s['placeId']], day_date) for s in stops):
        return None
    weekday = day_date.weekday()
    day = trip['days'][day_index]
    cap = (day.get('limitKm') or trip['dailyKm']) * 1000
    end = clock_seconds(trip['endTime'])
    max_internal = trip['clusterRadiusKm'] * 2000 if trip.get('clusterRadiusKm') is not None else None
    states = {(0, -1): [Label(0, clock_seconds(trip['startTime']) + day.get('startDelay', 0)*60, ())]}
    effective_stops = [stop_place(places[s['placeId']], s, trip, stops) for s in stops]
    full = (1 << len(stops)) - 1
    expansions = 0

    for position in range(len(stops)):
        next_states = {}
        for (mask, last), labels in states.items():
            choices = [by_id[positions[position]]] if position in positions else [i for i, s in enumerate(stops) if s['placeId'] not in fixed_ids]
            for nxt in choices:
                if mask & (1 << nxt):
                    continue
                stop = stops[nxt]
                effective = effective_stops[nxt]
                if effective is None: continue
                source = 0 if last == -1 else index[stops[last]['placeId']]
                destination = index[stop['placeId']]
                pinned_mode = stop.get('mode') if keep_modes or stop.get('locked') else None
                for mode, table in matrices.items():
                    if pinned_mode is not None and mode != pinned_mode:
                        continue
                    edge = table[source][destination]
                    if edge is None or last != -1 and max_internal is not None and edge['meters'] > max_internal + 1e-6:
                        continue
                    taxi_wait = 300 if mode == 'driving' and edge['meters'] > 0 else 0
                    for label in labels:
                        expansions += 1
                        if expansions > 250_000:
                            raise AppError('Tìm kiếm vượt giới hạn tính toán. Hãy giảm số điểm trong ngày; lịch cũ vẫn được giữ.', status_code=503, code='optimization_search_limit')
                        meters = label.meters + edge['meters']
                        if meters > cap + 1e-6:
                            continue
                        departure = travel_departure(label.finish, edge['seconds'] + taxi_wait, blocks)
                        arrival = visit_with_breaks(departure + edge['seconds'] + taxi_wait, effective, weekday, visit_slot)
                        if arrival is None:
                            continue
                        finish = arrival + (effective['minutes'] + stop.get('delayAfter', 0)) * 60
                        if finish > end:
                            continue
                        frontier = next_states.setdefault((mask | (1 << nxt), nxt), [])
                        retain(frontier, Label(meters, finish, label.path + ((nxt, mode),)))
        states = next_states
        if not states:
            return None

    best = None
    for (mask, last), labels in states.items():
        if mask != full:
            continue
        for mode, table in matrices.items():
            if keep_modes and day.get('returnMode') is not None and mode != day['returnMode']:
                continue
            edge = table[index[stops[last]['placeId']]][len(index) + 1]
            if edge is None:
                continue
            wait = 300 if mode == 'driving' and edge['meters'] > 0 else 0
            for label in labels:
                meters = label.meters + edge['meters']
                finish = travel_departure(label.finish, edge['seconds'] + wait, blocks) + edge['seconds'] + wait
                finish = max(finish, max((b['endSeconds'] for b in blocks), default=finish))
                if meters > cap + 1e-6 or finish > end:
                    continue
                score = (meters, finish, label.path, mode)
                if best is None or score < best[0]:
                    best = (score, label, mode)
    if best is None:
        return None
    score, label, mode = best
    return {'stops': [dict(stops[i], mode=leg_mode) for i, leg_mode in label.path], 'returnMode': mode,
            'meters': score[0], 'finish': score[1], 'expansions': expansions}
