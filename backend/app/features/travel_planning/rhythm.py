"""Shared rhythm constraints used identically by solver and final route checks."""
from itertools import product
from uuid import uuid4
from datetime import date
from .schedule import clock_seconds, visit_slot
from .grouping import geographic_km

MEAL_NAMES = {'breakfast': 'Ăn sáng', 'lunch': 'Ăn trưa', 'dinner': 'Ăn tối'}


def reservations(trip, stops=()):
    rhythm = trip.get('dayRhythm') or {}
    routed = {s.get('mealType') for s in stops}
    blocks = [{'kind': m['kind'], 'label': MEAL_NAMES[m['kind']] + (' · cần tự sắp xếp (chưa chọn được quán)' if m['venue'] == 'auto' else ' · tự sắp xếp/tại chỗ'),
               'startSeconds': clock_seconds(m['start']), 'endSeconds': clock_seconds(m['start']) + m['durationMinutes'] * 60,
               'durationMinutes': m['durationMinutes'], 'estimatedCostPerPerson': m.get('estimatedCostPerPerson'),
               'needsArrangement': m['venue'] == 'auto'}
              for m in rhythm.get('meals', []) if m['venue'] == 'provided' or m['venue'] == 'auto' and m['kind'] not in routed]
    rest = rhythm.get('rest')
    if rest:
        blocks.append({'kind': 'rest', 'label': 'Nghỉ trưa', 'startSeconds': clock_seconds(rest['start']),
                       'endSeconds': clock_seconds(rest['start']) + rest['durationMinutes'] * 60,
                       'durationMinutes': rest['durationMinutes']})
    return sorted(blocks, key=lambda b: b['startSeconds'])


def travel_departure(clock, seconds, blocks):
    for b in blocks:
        if clock < b['endSeconds'] and clock + seconds > b['startSeconds']:
            clock = b['endSeconds']
    return clock


def stop_place(place, stop, trip, day_stops=()):
    p = dict(place)
    coffee = (trip.get('expenses') or {}).get('coffeePerPerson')
    if coffee and p.get('category') == 'Cà phê' and (p.get('planningPrice') is None or 'price' in p.get('simulatedFields', [])):
        p.update(planningPrice=coffee, priceEstimated=True, planningPriceIsSimulated=False)
    rhythm = trip.get('dayRhythm')
    if not rhythm: return None if stop.get('mealType') or stop.get('period') else with_admission_reserve(p, day_stops)
    if stop.get('mealType'):
        meal = next((m for m in rhythm['meals'] if m['kind'] == stop['mealType'] and m['venue'] in ('nearby', 'auto')), None)
        if meal is None or p.get('activityKind') != 'meal': return None
        kind = stop['mealType']
        if p.get('mealTypes') is not None and kind not in p['mealTypes']: return None
        duration = p.get('mealDurations', {}).get(kind, {})
        p['minutes'] = max(meal['durationMinutes'], duration.get('min', 0))
        if kind in p.get('mealWeekly', {}):
            service = p['mealWeekly'][kind]
            p['weekly'] = {day: [[max(a, c), min(b, d)] for a, b in ranges
                                 for c, d in service.get(day, []) if max(a, c) < min(b, d)]
                           for day, ranges in p['weekly'].items()}
        if kind in p.get('mealBudgets', {}):
            p['planningPrice'] = p['mealBudgets'][kind]['max']
        if p.get('planningPriceIsSimulated'):
            p['priceEstimated'] = True
        p['activityWindow'] = {'start': meal['start'], 'end': meal['end']}
        p['durationClass'] = 'short'
        p['includeInternalBreaks'] = False
        if p.get('planningPrice') is None and meal.get('estimatedCostPerPerson') is not None:
            p['planningPrice'] = meal['estimatedCostPerPerson']
            p['priceEstimated'] = True
    elif p.get('activityKind', 'visit') in ('visit', 'experience'):
        window = p.get('activityWindow') or {'start': trip['startTime'], 'end': trip['endTime']}
        if stop.get('period') == 'evening':
            p['activityWindow'] = {'start': max(window['start'], '18:00'), 'end': window['end']}
        elif not rhythm.get('evening'):
            p['activityWindow'] = {'start': window['start'], 'end': min(window['end'], '18:00')}
    # Long activities contain requested on-site meals/rest instead of extra blocks.
    p['reservedBlocks'] = reservations(trip, day_stops)
    p['canContainBreaks'] = p.get('durationClass') in ('half_day', 'full_day') and p.get('includeInternalBreaks', True)
    return with_admission_reserve(p, day_stops)


def with_admission_reserve(place, day_stops):
    """Explicit fixture reserve only; reuse the parent visit's ticket that day."""
    entry = place.get('restaurant', {}).get('entryConditions', {})
    reserve = entry.get('admissionReservePerPerson')
    if reserve is None:
        return place
    parent_present = any(s['placeId'] == entry.get('parentPlaceId') and s.get('status') != 'skipped' for s in day_stops)
    applied = 0 if parent_present else reserve
    place['planningPrice'] = (place['planningPrice'] or 0) + applied
    place['admissionReserveApplied'] = applied
    place['planningPriceIsSimulated'] = True
    place['priceEstimated'] = True
    return place


def visit_with_breaks(arrival, place, weekday, visit_slot):
    for _ in range(8):
        arrival = visit_slot(arrival, place, weekday)
        if arrival is None: return None
        finish = arrival + place['minutes'] * 60
        overlap = [b for b in place.get('reservedBlocks', []) if arrival < b['endSeconds'] and finish > b['startSeconds']]
        bad = next((b for b in overlap if not place.get('canContainBreaks') or not (arrival <= b['startSeconds'] and b['endSeconds'] <= finish)), None)
        if bad is None: return arrival
        arrival = bad['endSeconds']
    return None


def rhythm_issues(stops, places, trip):
    rhythm = trip.get('dayRhythm')
    if not rhythm: return []
    issues = []
    for meal in rhythm['meals']:
        matches = [s for s in stops if s.get('mealType') == meal['kind']]
        if meal['venue'] == 'nearby' and len(matches) != 1:
            issues.append(f'{MEAL_NAMES[meal["kind"]]} cần đúng một quán đủ dữ liệu và khung giờ.')
        if meal['venue'] == 'auto' and len(matches) > 1:
            issues.append(f'{MEAL_NAMES[meal["kind"]]} chỉ được xếp một quán hoặc một khoảng tự sắp xếp.')
    if rhythm.get('evening') and not any(s.get('period') == 'evening' for s in stops):
        issues.append('Chưa xếp được hoạt động buổi tối sau 18:00.')
    return issues


def complete_day(trip, base, places, existing=False, fill_missing=False):
    """At most 3 venues per requested meal; no invented or duplicate restaurants."""
    rhythm = trip.get('dayRhythm')
    if not rhythm or existing and not fill_missing:
        yield base
        return
    assigned = {s.get('mealType') for s in base}
    assigned_venues = {s['placeId'] for s in base if s.get('mealType')}
    meals = [m for m in rhythm['meals'] if m['venue'] in ('nearby','auto') and m['kind'] not in assigned]
    restaurants = [p for p in places.values() if p.get('activityKind') == 'meal' and p['id'] not in assigned_venues]
    anchors = [places[s['placeId']] for s in base if places[s['placeId']].get('activityKind', 'visit') != 'meal']
    proximity = {p['id']: sum(geographic_km(p, a) for a in anchors) for p in restaurants}
    restaurants.sort(key=lambda p: (proximity[p['id']], p['id']))
    weekday = date.fromisoformat(trip['startDate']).weekday()
    choices = []
    for m in meals:
        viable = []
        for p in restaurants:
            effective = stop_place(p, {'mealType':m['kind']}, trip, base)
            if (effective and (effective['planningPrice'] is None or effective['planningPrice'] * trip['travelers'] <= trip['budget'])
                    and visit_slot(clock_seconds(m['start']), effective, weekday) is not None):
                viable.append(p)
        shortlist = viable[:2]
        if viable:
            cheapest = min(viable, key=lambda p: (stop_place(p, {'mealType': m['kind']}, trip, base)['planningPrice']
                                                 if stop_place(p, {'mealType': m['kind']}, trip)['planningPrice'] is not None else float('inf'),
                                                 proximity[p['id']], p['id']))
            third = cheapest if cheapest not in shortlist else next((p for p in viable if p not in shortlist), None)
            if third: shortlist.append(third)
        choices.append(shortlist + ([None] if m['venue'] == 'auto' else []))
    combinations = []
    for venues in product(*choices):
        ids = [p['id'] for p in venues if p]
        if len(set(ids)) != len(ids): continue
        combinations.append(venues)
    # Keep a few best geographic candidates for each number of routed meals,
    # including the explicit fallback. Bound auto mode without eliminating all
    # one/two-restaurant options behind infeasible three-restaurant options.
    bounded = []
    for count in range(len(meals), -1, -1):
        group = [v for v in combinations if sum(p is not None for p in v) == count]
        group.sort(key=lambda v: sum(proximity[p['id']] for p in v if p))
        bounded.extend(group[:3] if any(m['venue']=='auto' for m in meals) else group)
    for venues in bounded:
        stops = [dict(s) for s in base]
        for m, p in zip(meals, venues):
            if p is None: continue
            current = next((s for s in stops if s['placeId'] == p['id']), None)
            if current: current['mealType'] = m['kind']
            else: stops.append({'id': str(uuid4()), 'placeId': p['id'], 'mealType': m['kind'], 'status': 'pending', 'locked': False})
        if len(stops) > 8: continue
        if rhythm.get('evening'):
            for i, s in enumerate(stops):
                p = places[s['placeId']]
                if p.get('activityKind', 'visit') in ('visit', 'experience') and p.get('durationClass') != 'full_day':
                    yield [dict(x, period='evening') if n == i else dict(x) for n, x in enumerate(stops)]
        else:
            yield stops
