"""Shared geographic distance without importing assignment policies."""
from math import asin, cos, radians, sin, sqrt


def geographic_km(a, b):
    lat = radians(b['lat'] - a['lat'])
    lng = radians(b['lng'] - a['lng'])
    h = sin(lat / 2)**2 + cos(radians(a['lat'])) * cos(radians(b['lat'])) * sin(lng / 2)**2
    return 6371 * 2 * asin(sqrt(min(1, max(0, h))))
