"""Effective durations, exclusive full days and contained editorial break blocks."""
from app.core.errors import AppError


def classification(minutes):
    return 'full_day' if minutes >= 360 else 'half_day' if minutes >= 180 else 'short'


def activity_places(places, preferences=()):
    requested = {p['placeId']: p for p in preferences}
    unknown = requested.keys() - places.keys()
    if unknown:
        raise AppError('Hoạt động chưa thuộc tập lập lịch: ' + ', '.join(sorted(unknown)), status_code=422, code='activity_unavailable')
    result = {}
    for place_id, place in places.items():
        profile = place.get('activity') or {}
        duration = profile.get('duration')
        preference = requested.get(place_id, {})
        minutes = preference.get('durationMinutes')
        if duration:
            minutes = minutes if minutes is not None else duration['suggestedMinutes']
            if not duration['minMinutes'] <= minutes <= duration['maxMinutes']:
                raise AppError(f'{place["name"]}: thời lượng cần từ {duration["minMinutes"]} đến {duration["maxMinutes"]} phút; không tự rút ngắn hoạt động.', status_code=422, code='activity_duration_range')
        else:
            minutes = minutes if minutes is not None else place['minutes']
        result[place_id] = {**place, 'minutes': minutes,
                            'region': profile.get('region') or place.get('region'),
                            'activityKind': profile.get('kind', 'meal' if place.get('category') == 'Ẩm thực' else 'visit'),
                            'durationClass': classification(minutes) if duration else 'short',
                            'activityWindow': preference.get('timeWindow'),
                            'includeInternalBreaks': preference.get('includeInternalBreaks', True)}
    return result


def day_activity_issues(stops, places):
    visits = [places[s['placeId']] for s in stops if s.get('status') != 'skipped'
              and places[s['placeId']].get('activityKind', 'visit') in ('visit', 'experience')]
    if any(p.get('durationClass') == 'full_day' for p in visits) and len(visits) > 1:
        return ['Hoạt động cả ngày cần là điểm tham quan duy nhất trong ngày; hãy chuyển điểm tham quan khác sang ngày khác.']
    return []


def internal_blocks(arrival, place):
    """Blocks are contained in the parent, never extra route stops or ticket costs."""
    policy = (place.get('activity') or {}).get('breakPolicy') or {}
    duration = place['minutes']
    if not place.get('includeInternalBreaks', True) or place.get('durationClass') == 'short':
        return []
    blocks = []
    meal = policy.get('mealMinutes', 0) if place.get('durationClass') == 'full_day' else 0
    rest = policy.get('restMinutes', 0)
    if meal:
        blocks.append(('meal', 'Nghỉ ăn tại khu · gợi ý', duration // 2 - meal // 2, meal))
    if rest:
        blocks.append(('rest', 'Nghỉ tại khu · gợi ý', duration * 3 // 4 if meal else duration // 2, rest))
    return [{'kind': kind, 'label': label, 'startSeconds': arrival + offset * 60,
             'endSeconds': arrival + (offset + minutes) * 60, 'durationMinutes': minutes,
             'contained': True, 'status': 'editorial_suggestion', 'priceIncluded': False}
            for kind, label, offset, minutes in blocks if offset + minutes <= duration]
