"""Daily road-radius groups and a bounded, joint assignment across travel dates."""
from itertools import combinations
from .grouping_distance import geographic_km
from .footprints import compact_footprint, overlap_ratio


def cluster_info(ids, places, index, matrices, radius):
    """A selected medoid must reach every member in BOTH directions within radius.

    Reachability uses the shortest provided road distance among allowed modes.
    It never uses transitive proximity (A near B near C does not imply one group).
    Lodging/start/end are deliberately excluded from this group radius.
    """
    if not ids or radius is None:
        return None
    centers = []
    for center in ids:
        spread, total, geographic = 0.0, 0.0, 0.0
        for member in ids:
            if center == member:
                continue
            geographic = max(geographic, geographic_km(places[center], places[member]))
            for a, b in ((center, member), (member, center)):
                distances = [table[index[a]][index[b]]['meters'] for table in matrices.values() if table[index[a]][index[b]] is not None]
                if not distances:
                    spread = float('inf')
                    break
                meters = min(distances)
                spread = max(spread, meters / 1000)
                total += meters
            if spread > radius + 1e-9 or geographic > radius + 1e-9:
                break
        if spread <= radius + 1e-9 and geographic <= radius + 1e-9:
            centers.append((spread, total, center))
    if not centers:
        return None
    spread, _, center = min(centers)
    return {'centerPlaceId': center, 'name': places[center]['name'], 'lat': places[center]['lat'], 'lng': places[center]['lng'],
            'radiusKm': radius, 'spreadKm': spread, 'basis': 'bidirectional-road-distance',
            'footprint': compact_footprint([places[i] for i in ids])}


def assign_days(options, required_mask, interest_mask, daily_templates, total_km, budget, beam_width=256, policy=None, interest_masks=()):
    """Combine date-specific day options, enforcing no repeat and whole-trip caps.

    Keep the best distance for each (selected set, used day count). Bound only the
    cross-day search; candidate subsets/orderings already passed full day checks.
    """
    suffix = [0] * (len(options) + 1)
    for i in range(len(options) - 1, -1, -1):
        suffix[i] = suffix[i + 1]
        for option in options[i]:
            suffix[i] |= option['mask']
    states = [{'mask': 0, 'km': 0, 'cost': 0, 'used': 0, 'days': [], 'dayKm': (), 'regions': (), 'experienceTypes': frozenset(), 'diversity': 0, 'repeats': 0, 'assignments': (), 'routeStops': 0, 'paceCoverage': 0, 'routedMeals': 0, 'footprints': (), 'overlapExcess': 0}]
    diverse = (policy or {}).get('experienceMode') == 'diverse'

    def rank(state):
        mask = state['mask']
        if policy:
            return (-(mask & required_mask).bit_count(), -state['used'],
                    -state['routedMeals'],
                    -state['paceCoverage'],
                    round(state['overlapExcess'], 6) if policy.get('regionPolicy', 'prefer') != 'none' else 0,
                    -len(set(state['regions'])) if policy.get('regionPolicy') != 'none' else 0,
                    -sum(bool(mask & category_mask) for category_mask in interest_masks) if diverse else 0,
                    -len(state['experienceTypes']) if diverse else 0,
                    -(mask & interest_mask).bit_count(),
                    -state['diversity'] if diverse else 0,
                    -mask.bit_count(),
                    state['repeats'] if diverse else 0,
                    state['km'], state['dayKm'])
        return (-(mask & required_mask).bit_count(), -mask.bit_count(), -(mask & interest_mask).bit_count(),
                -state['used'], state['km'], state['dayKm'])

    for day_index, day_options in enumerate(options):
        best = {}
        for state in states:
            for option in day_options:
                if state['mask'] & option['mask'] & ~option.get('repeatMask', 0):
                    continue
                mask = state['mask'] | option['mask']
                if required_mask & ~(mask | suffix[day_index + 1]):
                    continue
                km, cost = state['km'] + option['km'], state['cost'] + option['cost']
                if km > total_km + 1e-9 or cost > budget + 1e-9:
                    continue
                used = state['used'] + bool(option['mask'])
                route_stops = state['routeStops'] + len(option['stops'])
                if policy and route_stops > 20: continue
                region = (option.get('discovery', {}).get('region') or {}).get('id')
                if policy and policy.get('regionPolicy') == 'distinct' and (not region or region in state['regions']):
                    continue
                info = option.get('discovery', {})
                candidate = {'mask': mask, 'km': km, 'cost': cost, 'used': used,
                             'days': state['days'] + [daily_templates[day_index] | {'stops': option['stops'], **({'returnMode': option['returnMode']} if 'returnMode' in option else {})}],
                             'dayKm': state['dayKm'] + (option['km'],),
                             'regions': state['regions'] + ((region,) if region else ()),
                             'experienceTypes': state['experienceTypes'].union(info.get('experienceTypes', ())),
                             'diversity': state['diversity'] + info.get('diversityScore', 0),
                             'repeats': state['repeats'] + info.get('repeatedTypes', 0),
                             'assignments': state['assignments'] + (option['mask'],)}
                candidate['routeStops'] = route_stops
                candidate['routedMeals'] = state['routedMeals'] + option.get('routedMeals', 0)
                footprint = (option.get('cluster') or {}).get('footprint')
                candidate['footprints'] = state['footprints'] + ((footprint,) if footprint else ())
                candidate['overlapExcess'] = state['overlapExcess'] + sum(max(0, overlap_ratio(footprint, old) - .25) for old in state['footprints'])
                target = {'relaxed': 2, 'balanced': 3, 'active': 4}.get((policy or {}).get('pace'), 4)
                # A full-day visit fills the day. Soft region variety must not
                # prefer an otherwise needlessly sparse morning-only itinerary.
                coverage = target if info.get('fullDay') else min(target, info.get('mainVisits', 0))
                candidate['paceCoverage'] = state['paceCoverage'] + coverage
                # Preserve region/category/date history; it changes future feasibility/rank.
                key = (mask, used, candidate['assignments']) if policy else (mask, used)
                if key not in best or rank(candidate) < rank(best[key]):
                    best[key] = candidate
        states = sorted(best.values(), key=rank)[:beam_width]
        if not states:
            return None
    feasible = [s for s in states if s['mask'] and s['mask'] & required_mask == required_mask]
    if feasible and policy and policy.get('_compare'):
        # Rank only complete, feasible assignments from the same bounded search.
        pool = [s for s in feasible if s['used'] == len(options)] or feasible
        choices = []
        seen = set()
        for label, score in [
            ('Cân bằng', rank),
            ('Tiết kiệm', lambda s: (-s['routedMeals'], s['cost'], s['km'], rank(s))),
            ('Nhiều trải nghiệm', lambda s: (-len(s['experienceTypes']), -s['paceCoverage'], -s['routeStops'], rank(s))),
        ]:
            for candidate in sorted(pool, key=score):
                # Reversing the order of whole days alone is not a new plan.
                signature = tuple(sorted(candidate['assignments']))
                if signature not in seen:
                    choices.append((label, candidate['days']))
                    seen.add(signature)
                    break
        return choices
    return min(feasible, key=rank)['days'] if feasible else None


def spatial_subsets(ids, places, index, matrices, radius, max_size=4):
    """At most 16 curated candidates and four visits/day in the initial planner."""
    # A feasible set must have at least one member adjacent to all others.
    neighbors = {k: {k} for k in ids}
    if radius is not None:
        for a, b in combinations(ids, 2):
            if geographic_km(places[a], places[b]) <= radius + 1e-9 and all(
                any(t[index[x]][index[y]] is not None and t[index[x]][index[y]]['meters'] <= radius * 1000 + 1e-6
                    for t in matrices.values()) for x, y in ((a,b),(b,a))
            ):
                neighbors[a].add(b)
                neighbors[b].add(a)
    result = []
    for size in range(1, min(max_size, len(ids)) + 1):
        for subset in combinations(ids, size):
            if radius is not None and not any(neighbors[c].issuperset(subset) for c in subset):
                continue
            cluster = cluster_info(subset, places, index, matrices, radius)
            if radius is None or cluster:
                result.append((subset, cluster))
    return result
