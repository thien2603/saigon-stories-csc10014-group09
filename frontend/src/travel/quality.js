import { currentPlanning } from './model.js';
import { escapeHTML as esc, icon } from './icons.js';

export function qualityOf(trip) {
  const score = currentPlanning(trip)?.summary.quality;
  if (score?.version !== 1 || !Number.isInteger(score.total) || !Array.isArray(score.parts)
      || score.parts.length !== 5 || !score.parts.every(p => p && Number.isInteger(p.maximum)
        && p.maximum > 0 && Number.isInteger(p.points) && p.points >= 0 && p.points <= p.maximum)
      || score.parts.reduce((n,p) => n+p.maximum,0) !== 100
      || score.parts.reduce((n,p) => n+p.points,0) !== score.total) return null;
  return score;
}

export function scoreLine(trip, before) {
  const score = qualityOf(trip);
  if (!score) return '';
  const diff = score.total - before;
  const compare = Number.isInteger(before) && before >= 0 && before <= 100;
  const delta = diff === 0 ? 'Không đổi' : (diff > 0 ? '+' : '') + diff + ' điểm';
  return `<p class="score-line">Điểm toàn chuyến <strong>${compare ? before + ' → ' : ''}${score.total}/100</strong>${compare ? ` <span>${delta}</span>` : ''}</p>`;
}

export function qualityPanel(trip) {
  const score = qualityOf(trip);
  if (!score) {
    const hasStops = trip.days.some(day => day.stops.some(s => s.status !== 'skipped'));
    return `<p class="score-pending">${hasStops ? '' : 'Thêm ít nhất một điểm dừng. '}Bấm “Tính lại đường đi” để chấm điểm toàn chuyến.</p>`;
  }
  const weakest = score.parts.reduce((a,b) => b.maximum-b.points > a.maximum-a.points ? b : a);
  const hint = score.total === 100 ? 'Đạt đủ 5 tiêu chí' : 'Ưu tiên cải thiện · ' + weakest.label;
  return `<details class="trip-score">
    <summary>
      <span class="score-ring" style="--score:${score.total}%"><b>${score.total}</b><small>/100</small></span>
      <span class="score-title"><strong>Chất lượng lịch trình</strong><small>Toàn chuyến · 5 tiêu chí</small></span>
      <span class="score-open">Chi tiết</span>${icon('chevron')}
    </summary>
    <div class="score-breakdown">
      <strong>${esc(hint)}</strong>
      ${score.parts.map(p=>`<div class="score-part">
        <div><b>${esc(p.label)}</b><strong>${p.points}/${p.maximum}</strong></div>
        <progress value="${p.points}" max="${p.maximum}" aria-label="${esc(p.label)}"></progress>
        <p>${esc(p.detail)}</p>
        ${p.tip ? `<p class="score-tip">${esc(p.tip)}</p>` : ''}
      </div>`).join('')}
      <details class="score-info"><summary>Cách tính điểm</summary>
        <p>Quãng đường so với tuyến ngắn nhất trên ma trận cho cùng các điểm từng ngày. Mốc này bỏ qua giờ và khóa điểm nên có thể không đi được theo lịch.</p>
        <p>Sở thích tính theo tỷ lệ nhóm đã có. Thời gian tính trung bình tỷ lệ không phải chờ hoặc trễ mỗi ngày. Ngày trống được 0 điểm thời gian.</p>
        <p>Ngân sách chỉ xét các khoản đã nhập. Đủ giá được 10 điểm và thêm tối đa 5 điểm khi còn dư 10%. Thiếu giá chỉ được 5 điểm. Lịch miễn phí với hạn mức 0đ được đủ điểm nếu đủ giá.</p>
        <p>Đa dạng tính tỷ lệ hoạt động chính khác loại trong từng ngày, gộp theo số hoạt động. Không trừ điểm nếu chọn đi theo chủ đề.</p>
      </details>
    </div>
  </details>`;
}
