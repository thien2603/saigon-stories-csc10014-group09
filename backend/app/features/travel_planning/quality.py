"""Diagnostic score for a validated trip. It never relaxes planner constraints."""
from functools import cache
from math import inf


def reference_meters(day, index, matrices):
    """Shortest visit order on the directed matrix, ignoring time windows and locks.

    At most 12 stops per day. An entered transit leg is an additional option only
    for its own directed endpoints. No additional routing calls are needed.
    """
    nodes = [0, *(index[s['placeId']] for s in day['stops']), len(index) + 1]
    end = len(nodes) - 1
    if end == 1:
        return 0

    def distance(a, b):
        return min((t[a][b]['meters'] for t in matrices.values() if t[a][b] is not None), default=inf)

    edges = [[distance(a, b) for b in nodes] for a in nodes]
    for i, leg in enumerate(day['legs']):
        if leg.get('userTransit'):
            edges[i][i+1] = min(edges[i][i+1], leg['meters'])

    @cache
    def visit(at, remaining):
        if not remaining:
            return edges[at][end]
        return min(edges[at][j] + visit(j, remaining ^ (1 << j))
                   for j in range(1, end) if remaining & (1 << j))

    best = visit(0, (1 << end) - 2)
    visit.cache_clear()
    return best


def trip_quality(trip, summary, index, matrices, missing_interests):
    if summary['violations'] or not summary['stops']:
        return None

    days = summary['days']
    reference = sum(reference_meters(d, index, matrices) for d in days) / 1000
    distance = summary['km']
    waiting = sum(d['waitingMinutes'] for d in days)
    empty = sum(not d['stops'] for d in days)
    time_ratio = sum(1 - d['waitingMinutes'] / d['totalMinutes']
                     for d in days if d['stops'] and d['totalMinutes']) / len(days)
    interests = len(trip['interests'])
    unknown = summary['unknownCosts']
    budget = trip['budget']
    balance = max(0, budget - summary['cost'])
    # Reserve receives full credit at a 10% margin, including a fully free trip.
    reserve = min(1, 10 * balance / budget) if budget else 1
    discovery = [d['discovery'] for d in days]
    visits = sum(d['mainVisits'] for d in discovery)
    unique = sum(len(d['experienceTypes']) for d in discovery)
    themed = trip.get('experienceMode') == 'theme'

    parts = []

    def add(key, label, maximum, ratio, detail, tip=''):
        points = round(maximum * min(1, max(0, ratio)))
        parts.append(dict(key=key, label=label, points=points, maximum=maximum,
                          detail=detail, tip=tip if points < maximum else ''))

    add('distance', 'Hiệu quả quãng đường', 30, reference / distance if distance else 1,
        f'Tuyến đã tính {distance:.2f} km. Mốc so sánh {reference:.2f} km cho cùng các điểm từng ngày, kể cả chặng về.',
        'Thử tối ưu thứ tự ghé. Giờ mở cửa và điểm khóa có thể khiến tuyến dài hơn.')
    add('interests', 'Phù hợp sở thích', 20, 1 - len(missing_interests) / interests if interests else 1,
        f'Đã đáp ứng {interests - len(missing_interests)}/{interests} sở thích.' if interests
        else 'Chưa chọn sở thích nên không trừ điểm.',
        'Thử thêm điểm thuộc nhóm ' + ', '.join(missing_interests) + '.')
    add('time', 'Phân bổ thời gian', 20, time_ratio,
        f'Tổng thời gian chờ và trễ {waiting:.0f} phút. Có lịch ở {len(days)-empty}/{len(days)} ngày.',
        'Thêm hoạt động cho ngày còn trống.' if empty else
        'Điều chỉnh giờ xuất phát hoặc đổi thứ tự ghé để bớt chờ.')
    add('budget', 'Ngân sách', 15, (10 + 5 * reserve) / 15 if not unknown else 5 / 15,
        f'Còn {balance:,.0f}đ theo các khoản đã tính.'.replace(',', '.') +
        (f' Còn thiếu giá của {unknown} khoản.' if unknown else ''),
        'Bổ sung giá còn thiếu để kiểm tra ngân sách.' if unknown else
        'Thử phương án tiết kiệm để còn dư ít nhất 10% ngân sách.')
    add('variety', 'Đa dạng trải nghiệm', 15, unique / visits if visits and not themed else 1,
        'Chế độ theo chủ đề cho phép lặp trải nghiệm.' if themed else
        f'{visits} hoạt động chính, {visits - unique} lượt lặp loại trong cùng ngày. Không tính bữa ăn.',
        'Đổi một điểm cùng loại sang hoạt động khác trong khu vực.')
    return {'version': 1, 'total': sum(p['points'] for p in parts), 'parts': parts}
