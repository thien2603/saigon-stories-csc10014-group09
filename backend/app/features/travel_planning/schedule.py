"""Shared earliest feasible visit calculation, in seconds within a local day."""


def available_on(place, day):
    """Inclusive event date bounds; weekly hours cannot extend a temporary event."""
    span = place.get('availability')
    if not span:
        return True
    value = day.isoformat() if hasattr(day, 'isoformat') else str(day)
    return (not span.get('validFrom') or span['validFrom'] <= value) and (not span.get('validUntil') or value <= span['validUntil'])


def visit_slot(clock, place, weekday):
    window = place.get('activityWindow')
    for opening, closing in place['weekly'].get(str(weekday), []):
        if window:
            opening = max(opening, clock_seconds(window['start']) / 60)
            closing = min(closing, clock_seconds(window['end']) / 60)
        arrival = max(clock, opening * 60)
        if arrival + place['minutes'] * 60 <= closing * 60 and (place.get('lastEntry') is None or arrival <= place['lastEntry'] * 60):
            return arrival
    return None


def clock_seconds(value):
    hours, minutes = map(int, value.split(':'))
    return hours * 3600 + minutes * 60
