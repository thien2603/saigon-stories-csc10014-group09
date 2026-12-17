import { escapeHTML as esc } from './icons.js';
import { money } from './model.js';

export function discoveryFields(draft) {
  return `<div class="field-grid"><label class="field">Khu vực giữa các ngày<select name="regionPolicy">${[['prefer','Ưu tiên khác khu vực'],['distinct','Bắt buộc khác khu vực'],['none','Không ưu tiên khu vực']].map(([v,l]) => `<option value="${v}" ${(draft.regionPolicy || 'prefer') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label class="field">Cách khám phá<select name="experienceMode">${[['diverse','Đa dạng trải nghiệm'],['theme','Theo sở thích/chủ đề']].map(([v,l]) => `<option value="${v}" ${(draft.experienceMode || 'diverse') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div><label class="field">Nhịp độ tham quan<select name="pace">${[['relaxed','Thư thả · tối đa 2 điểm chính/ngày'],['balanced','Vừa phải · tối đa 3 điểm chính/ngày'],['active','Nhiều hoạt động · tối đa 4 điểm chính/ngày']].map(([v,l]) => `<option value="${v}" ${(draft.pace || 'balanced') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label><p class="field-hint">Ưu tiên vùng các ngày giao nhau không quá 25%; có thể còn giao nhau khi thiếu lựa chọn. Vòng trên bản đồ ôm các điểm đã xếp, không phải bán kính đường đi hay địa giới hành chính. Hoạt động cả ngày vẫn chỉ có một điểm chính.</p>`;
}

const DEFAULT_MEALS = [
  {kind:'breakfast',label:'Ăn sáng',start:'08:30',end:'10:00',durationMinutes:30,estimatedCostPerPerson:40000},
  {kind:'lunch',label:'Ăn trưa',start:'11:30',end:'13:00',durationMinutes:45,estimatedCostPerPerson:60000},
  {kind:'dinner',label:'Ăn tối',start:'17:30',end:'19:30',durationMinutes:60,estimatedCostPerPerson:80000},
];

export function defaultRhythm(draft = {}) {
  const start=draft.startTime || '08:30', end=draft.endTime || '20:00';
  const minutes=(t) => Number(t.slice(0,2))*60+Number(t.slice(3));
  const meals=DEFAULT_MEALS.flatMap((sample) => {
    const a=sample.start>start?sample.start:start, b=sample.end<end?sample.end:end;
    const available=minutes(b)-minutes(a);
    return available>=15 ? [{kind:sample.kind,start:a,end:b,durationMinutes:Math.min(sample.durationMinutes,available),venue:'auto',estimatedCostPerPerson:sample.estimatedCostPerPerson}] : [];
  });
  const restStart=start>'13:00'?start:'13:00', restEnd=end<'14:00'?end:'14:00';
  const restMinutes=minutes(restEnd)-minutes(restStart);
  return {meals,rest:restMinutes>=10 ? {start:restStart,end:restEnd,durationMinutes:Math.min(30,restMinutes)} : null,evening:start>='18:00'};
}

export function prepareMealDraft(draft) {
  if (draft.mealSetupVersion===1) return draft;
  return {...draft,dayRhythm:draft.dayRhythm ?? defaultRhythm(draft),mealSetupVersion:1,
    mealDefaultsApplied:draft.dayRhythm==null};
}

export function rhythmFields(draft) {
  const rhythm = draft.dayRhythm;
  return `<details class="activity-settings" ${rhythm ? 'open' : ''}><summary>Ăn uống, nghỉ trưa và buổi tối · ${rhythm ? 'đã bật' : 'chưa bật'}</summary><label class="option-tile"><input type="checkbox" name="rhythmEnabled" ${rhythm ? 'checked' : ''}/>Sắp xếp bữa ăn và nhịp sinh hoạt mỗi ngày</label><p class="field-hint">Tự động ưu tiên quán phù hợp trong dataset. Nếu chưa chọn được quán, lịch giữ giờ ăn và báo cần tự sắp xếp. Chi phí là dự toán của bạn, không phải báo giá hay đặt bàn.</p>${DEFAULT_MEALS.map((sample) => {
    const m = rhythm?.meals.find((m) => m.kind === sample.kind) || {...sample,venue:'provided'};
    const selected = !rhythm || rhythm.meals.some((m) => m.kind === sample.kind);
    return `<fieldset class="activity-choice"><legend>${sample.label}</legend><label class="option-tile"><input type="checkbox" name="mealEnabled" value="${m.kind}" ${selected ? 'checked' : ''}/>Sắp xếp ${sample.label.toLowerCase()}</label><div class="field-grid"><label class="field">Từ giờ · ${sample.label}<input type="time" name="mealStart:${m.kind}" value="${esc(m.start)}"/></label><label class="field">Đến giờ · ${sample.label}<input type="time" name="mealEnd:${m.kind}" value="${esc(m.end)}"/></label><label class="field">Số phút · ${sample.label}<input type="number" min="15" max="120" name="mealDuration:${m.kind}" value="${esc(m.durationMinutes)}"/></label><label class="field">Cách ăn · ${sample.label}<select name="mealVenue:${m.kind}"><option value="auto" ${m.venue === 'auto' ? 'selected' : ''}>Tự động tìm quán · thiếu thì báo tự sắp xếp</option><option value="provided" ${m.venue === 'provided' ? 'selected' : ''}>Tự sắp xếp / tại nơi ở hoặc khu</option><option value="nearby" ${m.venue === 'nearby' ? 'selected' : ''}>Tìm quán trong dataset quanh cụm</option></select></label><label class="field">Dự toán/người (đ) · ${sample.label}<input type="number" min="0" max="5000000" name="mealCost:${m.kind}" value="${esc(m.estimatedCostPerPerson ?? '')}" placeholder="Chưa biết giá"/></label></div></fieldset>`;
  }).join('')}<fieldset class="activity-choice"><legend>Nghỉ và buổi tối</legend><label class="option-tile"><input type="checkbox" name="restEnabled" ${!rhythm || rhythm.rest ? 'checked' : ''}/>Dành thời gian nghỉ trưa</label><div class="field-grid"><label class="field">Bắt đầu nghỉ<input type="time" name="restStart" value="${esc(rhythm?.rest?.start || '13:00')}"/></label><label class="field">Kết thúc khung nghỉ<input type="time" name="restEnd" value="${esc(rhythm?.rest?.end || '14:00')}"/></label><label class="field">Số phút nghỉ<input type="number" min="10" max="120" name="restDuration" value="${esc(rhythm?.rest?.durationMinutes || 30)}"/></label></div><label class="option-tile"><input type="checkbox" name="eveningEnabled" ${rhythm?.evening ? 'checked' : ''}/>Có hoạt động tham quan buổi tối sau 18:00</label></fieldset><p class="field-hint">Khung ăn/nghỉ phải nằm trong giờ đi và không chồng nhau. Bữa tại chỗ nằm trong hoạt động dài sẽ không cộng thêm thời lượng. Thiếu quán phù hợp sẽ báo rõ.</p></details>`;
}

export function readRhythm(data) {
  if (!data.has('rhythmEnabled')) return null;
  return {meals:data.getAll('mealEnabled').map((kind) => ({kind,start:data.get(`mealStart:${kind}`),end:data.get(`mealEnd:${kind}`),durationMinutes:Number(data.get(`mealDuration:${kind}`)),venue:data.get(`mealVenue:${kind}`),estimatedCostPerPerson:data.get(`mealCost:${kind}`) === '' ? null : Number(data.get(`mealCost:${kind}`))})),
    rest:data.has('restEnabled') ? {start:data.get('restStart'),end:data.get('restEnd'),durationMinutes:Number(data.get('restDuration'))} : null, evening:data.has('eveningEnabled')};
}

export function discoveryPanel(day, trip = {}) {
  const info = day.discovery;
  if (!info) return '';
  const pace = {relaxed:['Thư thả',2],balanced:['Vừa phải',3],active:['Nhiều hoạt động',4]}[trip.pace || 'active'];
  const count = info.mainVisits;
  return `<div class="discovery-report"><strong>${esc(info.region?.name || 'Khu khám phá chưa phân loại')}</strong><span>${info.experienceTypes.map(esc).join(' · ') || 'Chưa có điểm chính'}</span>${info.fullDay ? '<small>Một hoạt động chính cả ngày</small>' : `<small>${pace[0]} · đã xếp ${count}/${pace[1]} điểm tham quan tối đa</small>${count < pace[1] ? '<small>Chưa đủ số điểm theo nhịp: các lựa chọn còn lại có thể thiếu dữ liệu hoặc không đạt giờ, bán kính, km/ngân sách và yêu cầu khu vực. Có thể chỉnh bữa ăn và nghỉ khi tạo lịch.</small>' : ''}`}</div>`;
}

export function rhythmPanel(day) {
  const realMeals = day.stops.filter((s) => s.mealType).map((s) => ({start:s.arrival,end:s.departure,label:({breakfast:'Ăn sáng',lunch:'Ăn trưa',dinner:'Ăn tối'})[s.mealType],location:s.place.name,estimatedCostPerPerson:null,restaurant:true,isSimulatedLocation:!!s.place.isSimulatedLocation}));
  const blocks = [...(day.scheduleBlocks || []),...realMeals].sort((a,b) => a.start.localeCompare(b.start));
  if (!blocks.length) return '';
  return `<section class="rhythm-report" aria-label="Nhịp sinh hoạt trong ngày"><h3>Ăn uống & nghỉ trong ngày</h3>${blocks.map((b) => `<div class="${b.needsArrangement ? 'meal-needs-arrangement' : ''}"><time>${esc(b.start)}–${esc(b.end)}</time><span>${esc(b.label)}${b.restaurant ? ` · ${esc(b.location)}` : b.contained ? ' · trong hoạt động dài' : ''}<small>${b.restaurant ? (b.isSimulatedLocation ? 'Tuyến tới vị trí ước tính' : 'Điểm ăn trong lịch') : b.kind === 'rest' ? 'Khoảng nghỉ đã giữ trong lịch' : b.estimatedCostPerPerson == null ? 'Chưa có giá; bạn tự sắp xếp dịch vụ' : `${money(b.estimatedCostPerPerson)}/người · dự toán của bạn`}</small></span></div>`).join('')}</section>`;
}

const changeNumber = (n, unit) => n == null ? 'Chưa có số liệu trước' : `${n >= 0 ? '+' : ''}${n.toFixed(unit === 'km' ? 2 : 0)} ${unit}`;
export function optionCards(options = []) {
  return options.length ? `<div class="ai-options" aria-label="Các phương án điều chỉnh">${options.map((o) => `<article><strong>Phương án ${o.index}</strong><p>${esc(o.description)}</p><p>${esc(changeNumber(o.metrics.deltaKm,'km'))} · ${esc(changeNumber(o.metrics.deltaMinutes,'phút'))}</p><p>Chi phí điểm/bữa dự kiến: ${money(o.metrics.afterKnownCost)}${o.metrics.unknownCosts ? ' · còn thiếu giá' : ''}</p>${o.changes.kept.length ? `<small>Giữ: ${o.changes.kept.map(esc).join(', ')}</small>` : ''}<button type="button" class="btn plain full small" data-action="preview-ai-option" data-index="${o.index}">Xem lịch & bản đồ ${o.index}</button><button type="button" class="btn outline full small" data-action="choose-ai-option" data-index="${o.index}">Xem phương án ${o.index}</button></article>`).join('')}</div>` : '';
}

export function optionItinerary(option, places) {
  const day = option.proposal.planning.summary.days[option.dayIndex];
  const names = new Map(places.map((p) => [p.id,p.name]));
  return `<div class="option-map" data-option-map style="height:280px;position:relative;border-radius:10px;overflow:hidden"></div><ol class="option-itinerary">${day.stops.map((s) => `<li><strong>${esc(s.arrival)}–${esc(s.departure)}</strong> ${esc(names.get(s.placeId) || 'Địa điểm')} · ${s.durationMinutes} phút</li>`).join('')}</ol><p>${day.km.toFixed(2)} km · ${Math.round(day.totalMinutes)} phút cả ngày · ${money(day.cost)} chi phí đã biết/dự toán</p><button type="button" class="btn primary full" data-action="choose-ai-option" data-index="${option.index}">Chọn phương án ${option.index}</button>`;
}
