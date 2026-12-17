"""Compact geographic display areas, separate from the hard road radius.

Enumerate the 1/2/3-point supports of the minimum enclosing circle in a local
projection. Haversine coverage plus a 50m margin makes the rendered area contain
every selected stop, including meals. Lodging and road polylines are excluded.
"""
from functools import lru_cache
from itertools import combinations
from math import acos, cos, degrees, hypot, pi, radians, sqrt

from .grouping_distance import geographic_km


@lru_cache(maxsize=4096)
def _circle(coords):
    if not coords:
        return None
    lat0 = sum(p[0] for p in coords) / len(coords)
    lng0 = sum(p[1] for p in coords) / len(coords)
    scale = cos(radians(lat0))
    points = [(6371 * radians(lng - lng0) * scale, 6371 * radians(lat - lat0)) for lat, lng in coords]
    candidates = [(x, y, 0) for x, y in points]
    for a, b in combinations(points, 2):
        candidates.append(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, hypot(a[0] - b[0], a[1] - b[1]) / 2))
    for a, b, c in combinations(points, 3):
        bx, by, cx, cy = b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1]
        det = 2 * (bx * cy - by * cx)
        if abs(det) < 1e-12:
            continue
        bb, cc = bx * bx + by * by, cx * cx + cy * cy
        x, y = a[0] + (cy * bb - by * cc) / det, a[1] + (bx * cc - cx * bb) / det
        candidates.append((x, y, hypot(x - a[0], y - a[1])))
    x, y, _ = min((c for c in candidates if all(hypot(px - c[0], py - c[1]) <= c[2] + 1e-8 for px, py in points)), key=lambda c: c[2])
    center = {'lat': lat0 + degrees(y / 6371), 'lng': lng0 + degrees(x / (6371 * scale))}
    radius = max(.15, max(geographic_km(center, {'lat': lat, 'lng': lng}) for lat, lng in coords) + .05)
    return center['lat'], center['lng'], radius


def compact_footprint(points):
    value = _circle(tuple(sorted(set((p['lat'], p['lng']) for p in points))))
    return {'lat': value[0], 'lng': value[1], 'radiusKm': value[2], 'basis': 'geographic-enclosing-circle', 'paddingMeters': 50} if value else None


def overlap_ratio(a, b):
    """Intersection divided by the smaller circle area (containment is 100%)."""
    if not a or not b:
        return 0.0
    r, s, d = a['radiusKm'], b['radiusKm'], geographic_km(a, b)
    if min(r, s) <= 0 or d >= r + s:
        return 0.0
    if d <= abs(r - s):
        return 1.0
    clamp = lambda x: min(1, max(-1, x))
    area = r*r*acos(clamp((d*d+r*r-s*s)/(2*d*r))) + s*s*acos(clamp((d*d+s*s-r*r)/(2*d*s)))
    area -= .5 * sqrt(max(0, (-d+r+s)*(d+r-s)*(d-r+s)*(d+r+s)))
    return min(1, max(0, area / (pi * min(r, s)**2)))


def overlap_report(days, enabled=True):
    pairs = []
    for i, j in combinations(range(len(days)), 2):
        a, b = (days[k].get('cluster') or {} for k in (i, j))
        if a.get('footprint') and b.get('footprint'):
            pairs.append({'dayA': i + 1, 'dayB': j + 1, 'ratio': overlap_ratio(a['footprint'], b['footprint'])})
    return {'targetMaxRatio': .25, 'policy': 'prefer' if enabled else 'none', 'basis': 'intersection-over-smaller-circle', 'pairs': pairs}
