import asyncio
from math import sqrt

import pytest

from app.features.travel_planning.footprints import compact_footprint, overlap_ratio
from app.features.travel_planning.grouping import assign_days, geographic_km
from app.features.travel_planning import service
from app.features.travel_planning.schemas import TripInput, TripRecord
from test_travel_planning import INPUT, Roads


def point(x, y=0):
    return {'lat': 10.77 + y / 111.2, 'lng': 106.7 + x / 109.2}


@pytest.mark.parametrize('points', [
    [point(0)], [point(0), point(0)],
    [point(0), point(1), point(2)],
    [point(0), point(2), point(1, sqrt(3))],
    [point(0), point(1), point(1, 1), point(0, 1)],
])
def test_compact_circle_contains_every_stop_and_is_order_independent(points):
    circle = compact_footprint(points)
    assert circle == compact_footprint(points[::-1])
    assert .15 <= circle['radiusKm'] < 1.3
    for p in points:
        assert geographic_km(circle, p) + .049 <= circle['radiusKm']
    assert compact_footprint([]) is None


def test_overlap_counts_containment_as_full_overlap_and_handles_tangency():
    a = point(0) | {'radiusKm': 1}
    assert overlap_ratio(a, a) == 1
    assert overlap_ratio(a, a | {'radiusKm': .15}) == 1
    assert overlap_ratio(None, a) == 0
    assert overlap_ratio(a, point(2.1) | {'radiusKm': 1}) == 0
    b = point(1) | {'radiusKm': 1}
    assert .38 < overlap_ratio(a, b) < .41
    assert overlap_ratio(a, b) == pytest.approx(overlap_ratio(b, a))


def choice(mask, x, visits=3):
    return {'mask': mask, 'km': 2, 'cost': 0, 'stops': [{'placeId': str(mask)}],
            'cluster': {'footprint': point(x) | {'radiusKm': .5}},
            'discovery': {'region': {'id': 'same'}, 'mainVisits': visits}}


def test_assignment_prefers_real_separation_even_in_same_editorial_region():
    options = [[choice(1, 0)], [choice(2, 0), choice(4, 2)]]
    args = (options, 1, 0, [{'id': 'd1'}, {'id': 'd2'}], 100, 100)
    days = assign_days(*args, policy={'regionPolicy': 'prefer', 'pace': 'balanced'})
    assert days[1]['stops'][0]['placeId'] == '4'
    unprioritized = assign_days(*args, policy={'regionPolicy': 'none', 'pace': 'balanced'})
    assert unprioritized[1]['stops'][0]['placeId'] == '2'
    # Required points and day coverage outrank a soft overlap preference.
    required = assign_days(options, 3, 0, args[3], 100, 100, policy={'regionPolicy': 'prefer'})
    assert required[1]['stops'][0]['placeId'] == '2'
    options[1][1]['discovery']['mainVisits'] = 2
    full = assign_days(*args, policy={'regionPolicy': 'prefer', 'pace': 'balanced'})
    assert full[1]['stops'][0]['placeId'] == '2'


def test_canonical_validation_recomputes_footprints_and_overlap():
    planner = service.Planner(Roads())
    result = asyncio.run(planner.generate(TripInput(**(INPUT | {'dailyKm': 100, 'totalKm': 200}))))
    assert result['trip'], result['issues']
    trip = result['trip']
    places = service.planning_catalog()[2]
    assert len(trip['planning']['summary']['clusterOverlap']['pairs']) == 1
    for day in trip['planning']['summary']['days']:
        area = day['cluster']['footprint']
        for stop in day['stops']:
            assert geographic_km(area, places[stop['placeId']]) <= area['radiusKm']
        assert area['radiusKm'] < day['cluster']['radiusKm']
    trip['planning']['summary']['clusterOverlap']['pairs'][0]['ratio'] = -999
    trip['planning']['summary']['days'][0]['cluster']['footprint']['radiusKm'] = .001
    checked = asyncio.run(planner.validate(TripRecord(**trip)))
    summary = checked['trip']['planning']['summary']
    assert 0 <= summary['clusterOverlap']['pairs'][0]['ratio'] <= 1
    assert summary['days'][0]['cluster']['footprint']['radiusKm'] >= .15
