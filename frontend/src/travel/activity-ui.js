import { escapeHTML as esc } from './icons.js';

export const durationClassLabel = (value) => ({ short: 'Ghé ngắn', half_day: 'Nửa ngày', full_day: 'Cả ngày' }[value] || 'Hoạt động');

export function activityFields(places, draft) {
  const long = places.filter((p) => p.activity?.duration?.maxMinutes >= 180 && p.activity.kind !== 'meal');
  return `<details class="activity-settings" ${draft.activityPreferences?.length ? 'open' : ''}><summary>Hoạt động nửa ngày / cả ngày</summary><p class="field-hint">Chọn để dành thời gian cho một điểm. Điểm được chọn tự trở thành bắt buộc. Hoạt động cả ngày là điểm tham quan duy nhất của ngày đó; vẫn tính thời gian đi và về.</p>${long.map((p) => {
    const saved = draft.activityPreferences?.find((a) => a.placeId === p.id);
    const d = p.activity.duration;
    const options = [...new Set([d.minMinutes, d.suggestedMinutes, 180, 240, 360, 420, 480, d.maxMinutes, saved?.durationMinutes])].filter((n) => Number.isInteger(n) && n >= d.minMinutes && n <= d.maxMinutes).sort((a, b) => a - b);
    const part = !saved?.timeWindow ? 'any' : saved.timeWindow.start === '08:00' && saved.timeWindow.end === '12:00' ? 'morning' : saved.timeWindow.start === '13:00' && saved.timeWindow.end === '18:00' ? 'afternoon' : 'custom';
    return `<fieldset class="activity-choice"><legend>${esc(p.name)}</legend><label class="option-tile"><input type="checkbox" name="activityPlaceIds" value="${esc(p.id)}" ${saved ? 'checked' : ''}/>Dành thời gian tại đây</label><div class="field-grid"><label class="field">Thời lượng · ${esc(p.name)}<select name="activityDuration:${esc(p.id)}">${options.map((n) => `<option value="${n}" ${n === (saved?.durationMinutes ?? d.suggestedMinutes) ? 'selected' : ''}>${durationClassLabel(n >= 360 ? 'full_day' : n >= 180 ? 'half_day' : 'short')} · ${n} phút</option>`).join('')}</select></label><label class="field">Khung hoạt động · ${esc(p.name)}<select name="activityPart:${esc(p.id)}">${[['any','Linh hoạt trong ngày'],['morning','Buổi sáng · 08:00–12:00'],['afternoon','Buổi chiều · 13:00–18:00'], ...(part === 'custom' ? [['custom', `Đã chọn · ${saved.timeWindow.start}–${saved.timeWindow.end}`]] : [])].map(([v,label]) => `<option value="${v}" ${part === v ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label></div>${part === 'custom' ? `<input type="hidden" name="activityStart:${esc(p.id)}" value="${esc(saved.timeWindow.start)}"/><input type="hidden" name="activityEnd:${esc(p.id)}" value="${esc(saved.timeWindow.end)}"/>` : ''}<label class="option-tile"><input type="checkbox" name="activityBreaks:${esc(p.id)}" ${saved?.includeInternalBreaks === false ? '' : 'checked'}/>Hiện khoảng ăn/nghỉ gợi ý trong hoạt động</label></fieldset>`;
  }).join('')}<p class="field-hint">Thời lượng là gợi ý biên tập. Ăn/nghỉ nằm trong tổng thời gian, không có nghĩa là vé bao gồm bữa ăn. Điểm thiếu giờ/giá vẫn được kiểm tra khi tạo lịch.</p></details>`;
}

export function readActivityPreferences(data) {
  return data.getAll('activityPlaceIds').map((placeId) => {
    const part = data.get(`activityPart:${placeId}`);
    return { placeId, durationMinutes: Number(data.get(`activityDuration:${placeId}`)),
      timeWindow: part === 'morning' ? { start: '08:00', end: '12:00' } : part === 'afternoon' ? { start: '13:00', end: '18:00' } : part === 'custom' ? { start: data.get(`activityStart:${placeId}`), end: data.get(`activityEnd:${placeId}`) } : null,
      includeInternalBreaks: data.has(`activityBreaks:${placeId}`) };
  });
}

export function activityTimeline(stop) {
  return stop.internalBlocks?.length ? `<ul class="activity-breaks" aria-label="Ăn nghỉ trong hoạt động">${stop.internalBlocks.map((b) => `<li><span>${esc(b.start)}–${esc(b.end)}</span> ${esc(b.label)} · ${b.durationMinutes} phút</li>`).join('')}<li class="activity-break-note">Đã nằm trong thời lượng trên; chưa gồm chi phí ăn uống.</li></ul>` : '';
}
