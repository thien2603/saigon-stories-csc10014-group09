import { scoreLine } from './quality.js';
import { currentPlanning, dateLabel, tripSummary, money, normalizeText } from './model.js';
import { escapeHTML as esc } from './icons.js';
import { PLACES, CATEGORIES } from './data.js';

const costFields = {
  roomPerNight:'Lưu trú cả nhóm / đêm', taxiPerKm:'Taxi cả nhóm / km',
  coffeePerPerson:'Dự trù mỗi lần cà phê / người', reserve:'Dự phòng cả chuyến',
};
const readMoney = (form, name) => Number(form.get(name) || 0);
export const readExpenses = form => Object.fromEntries(Object.keys(costFields).map(key => [key, readMoney(form, key)]));
export const expensesFields = trip => `<div class="field-grid">${Object.entries(costFields).map(([key,label]) => `<label class="field">${label} (đ)<input name="${key}" type="number" min="0" max="${['coffeePerPerson','taxiPerKm'].includes(key)?1000000:100000000}" value="${Number(trip.expenses?.[key] || 0)}" required></label>`).join('')}</div>`;
const footer = label => `<p role="alert" class="form-error" data-error></p><button type="submit" class="btn primary full">${label}</button>`;
export function costForm(trip) {
  const hotels = PLACES.filter(p => p.isStay && Number.isFinite(p.lat) && Number.isFinite(p.lng));
  return `<form data-form="costs"><label class="field">Điểm xuất phát mỗi ngày<select name="hotel"><option value="">Giữ ${esc(trip.origin.name)}</option>${hotels.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}${p.nightlyEstimate ? " · "+money(p.nightlyEstimate)+"/phòng" : ""}</option>`).join('')}</select></label>
  <p class="field-hint">Nếu chưa chọn điểm kết thúc riêng, mỗi ngày sẽ quay lại nơi xuất phát. Dự toán 2 khách/phòng. Bạn có thể chỉnh tổng tiền mỗi đêm của cả nhóm, 0 là chưa dự trù.</p>
  ${expensesFields(trip)}<label class="field">Tổng ngân sách cả nhóm (đ)<input type="number" name="budget" min="0" max="100000000" required value="${Number(trip.budget)}"></label>${footer('Kiểm tra ngân sách và tuyến')}</form>`;
}
export function explanation(stop, trip, day) {
  const tags = (trip.interests || []).filter(x => x === stop.place.category || (x === 'Chụp ảnh' && stop.place.photoSpot));
  const reasons = [
    trip.requiredPlaceIds?.includes(stop.place.id) && 'Đây là điểm bắt buộc trong yêu cầu.',
    tags.length && `Phù hợp sở thích ${tags.join(', ')}.`,
    stop.mealType && 'Quán đáp ứng khung giờ ăn của ngày.',
    day.cluster && `Thuộc nhóm quanh ${day.cluster.name}, giới hạn ${day.cluster.radiusKm} km đường đi.`,
    `Cách điểm trước ${stop.distance.toFixed(2)} km, di chuyển khoảng ${Math.ceil(stop.travelMinutes)} phút.`,
    `Khung ${stop.arrival} – ${stop.departure} phù hợp giờ hoạt động trong dữ liệu.`,
    stop.costPerPerson != null ? `Dự toán cho ${trip.travelers} người là ${money(stop.costPerPerson*trip.travelers)}.` : 'Còn thiếu giá cho điểm này.',
  ].filter(Boolean);
  return `<details class="stop-why"><summary>Vì sao phù hợp?</summary><ul>${reasons.map(t=>`<li>${esc(t)}</li>`).join('')}</ul></details>`;
}
export function preview(trip, catalog, beforeScore) {
  const s = tripSummary(trip,catalog);
  const types = new Set(s.days.flatMap(d=>d.discovery?.experienceTypes || []));
  const omissions = [!trip.expenses?.taxiPerKm && trip.modes.includes('driving') && 'taxi', !trip.expenses?.roomPerNight && trip.dayCount>1 && 'lưu trú'].filter(Boolean);
  return `${scoreLine(trip,beforeScore)}<p><strong>${s.km.toFixed(2)} km · ${money(s.cost)} · ${s.stops} điểm</strong>${s.unknownCosts ? ' · còn thiếu giá' : ''}</p>
  <p>${types.size} loại trải nghiệm · ${Math.ceil(s.days.reduce((sum,d)=>sum+d.travel,0))} phút di chuyển${omissions.length?' · chưa gồm '+omissions.join(', '):''}</p>
  ${s.days.map((day,i)=>`<details><summary>Ngày ${i+1} · ${esc(day.discovery?.region?.name || '')} · ${day.km.toFixed(1)} km · về ${esc(day.returnArrival || day.end)}</summary>
  ${day.stops.map(stop=>`<p>${esc(stop.arrival)}–${esc(stop.departure)} · ${esc(stop.place.name)}</p>`).join('')}
  ${(day.scheduleBlocks||[]).map(b=>`<p>${esc(b.start)}–${esc(b.end)} · ${esc(b.label)}</p>`).join('')}</details>`).join('')}`;
}
export function comparison(options, catalog) {
  return `<p>${options.length === 3 ? 'Các tuyến đã được kiểm tra theo cùng yêu cầu. Tên phương án thể hiện tiêu chí ưu tiên.' : 'Chỉ tìm được '+ options.length +' phương án khác nhau đạt điều kiện.'} Chọn một lịch để lưu.</p>${options.map(({label,trip},i)=>`<section class="compare-option"><h3>${esc(label)}</h3>${preview(trip,catalog)}<button type="button" class="btn outline small" data-action="choose-plan" data-index="${i}">Chọn lịch ${esc(label.toLowerCase())}</button></section>`).join('')}`;
}
export function delayForm(day,i) {
  const last = day.stops.filter(s=>['arrived','done'].includes(s.status)).at(-1);
  return `<form data-form="delay"><p>Ngày ${i+1} · Tính thêm thời gian trễ ${last ? 'sau '+esc(last.place.name) : 'khi khởi hành'}. Giữ các điểm đã đến, điểm khóa và bữa ăn.</p><label class="field">Trễ thêm (phút)<input name="minutes" type="number" value="30" required min="1" max="360"></label>
  <label class="option-tile"><input name="allowSkip" type="checkbox">Cho phép đề xuất bỏ một điểm chưa khóa nếu không kịp giờ</label>${footer('Xem lịch điều chỉnh')}</form>`;
}
export function profileForm(profile={}) {
  return `<form data-form="profile"><p>Dùng cho lần tạo lịch tiếp theo trên trình duyệt này. Yêu cầu trong prompt được ưu tiên.</p>
  <label class="field">Nhịp độ<select name="pace">${Object.entries({relaxed:'Thư thả',balanced:'Vừa phải',active:'Nhiều hoạt động'}).map(([key,label])=>`<option value="${key}" ${key===(profile.pace||'balanced')?'selected':''}>${label}</option>`).join('')}</select></label>
  ${CATEGORIES.slice(1).filter(c=>c!=='Lưu trú').map(c=>`<label class="option-tile"><input type="checkbox" name="interests" value="${c}" ${profile.interests?.includes(c)?'checked':''}>${c}</label>`).join('')}
  ${expensesFields(profile)}${footer('Lưu sở thích')}<button type="button" class="btn plain" data-action="reset-profile">Về mặc định</button></form>`;
}
export function tripText(trip, catalog) {
  const s = tripSummary(trip,catalog);
  return [trip.name, `${trip.startDate} · ${trip.dayCount} ngày · ${s.km.toFixed(1)} km${currentPlanning(trip)?'':' (minh họa)'}`,
    ...s.days.flatMap((day,i)=>{
      const activities = day.stops.map((stop,j)=>`${stop.arrival}–${stop.departure}  ${stop.place.name} · ${modeLabel(day.legs?.[j]?.mode||stop.mode)}`);
      const blocks = (day.scheduleBlocks||[]).map(b=>`${b.start}–${b.end}  ${b.label}`);
      return [`\nNgày ${i+1} · ${dateLabel(trip.startDate,i)}`,...[...activities,...blocks].sort(),`${day.returnArrival || day.end}  Kết thúc`];
    })].join('\n');
}
export function shareForm(text) {
  return `<label class="field">Nội dung chia sẻ<textarea rows="12" readonly data-share-text>${esc(text)}</textarea></label><button class="btn primary" data-action="copy-summary">Sao chép nội dung</button>`;
}
export function weatherRisk(day, hourly, date) {
  return day.stops.map(stop => {
    const start = Number(stop.arrival.slice(0,2)), end = Number(stop.departure.slice(0,2)) + (stop.departure.slice(3)!=='00' ? 1:0);
    const values = hourly.time.flatMap((t,i) => t.startsWith(date+'T') && +t.slice(11,13)>=start && +t.slice(11,13)<end && Number.isFinite(hourly.precipitation_probability[i]) ? [hourly.precipitation_probability[i]]:[]);
    return { stop, risk:values.length ? Math.max(...values):null };
  });
}
export async function weather(trip,i,day) {
  const date = new Date(trip.startDate+'T00:00:00Z');
  date.setUTCDate(date.getUTCDate()+i);
  const iso = date.toISOString().slice(0,10);
  const now = new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'});
  if (iso<now || date-Date.parse(now)>15*86400000) throw new Error('Dự báo chỉ dành cho hôm nay và 15 ngày tiếp theo.');
  const center = day.cluster || day.stops[0]?.place;
  if (!Number.isFinite(center?.lat) || !Number.isFinite(center?.lng)) throw new Error('Chưa xác định khu vực trong ngày.');
  const params = new URLSearchParams({latitude:center.lat.toFixed(2),longitude:center.lng.toFixed(2),hourly:'precipitation_probability',timezone:'Asia/Ho_Chi_Minh',start_date:iso,end_date:iso});
  const res = await fetch('https://api.open-meteo.com/v1/forecast?'+params,{signal:AbortSignal.timeout(12000),referrerPolicy:'no-referrer'});
  if (!res.ok) throw new Error('Chưa có dự báo cho ngày này.');
  const {hourly} = await res.json();
  return `<p>${iso} · Xác suất mưa cao nhất theo giờ quanh ${esc(center.name)}. Nguồn <a target="_blank" rel="noreferrer" href="https://open-meteo.com/">Open-Meteo</a>.</p>${weatherRisk(day,hourly,iso).map(({stop,risk})=>`<section class="compare-option"><b>${esc(stop.arrival)} · ${esc(stop.place.name)}</b><p>${risk==null?'Thiếu dữ liệu':risk+'% khả năng mưa'}</p>${risk>=60 && !stop.locked && stop.status==='pending' && !stop.mealType ? `<button data-action="rain-option" data-stop="${esc(stop.id)}" class="btn outline small">Hỏi AI về điểm trong nhà</button>`:''}</section>`).join('')}`;
}
export const modeLabel = mode => ({walking:'Đi bộ',driving:'Taxi',metro:'Metro',bus:'Xe buýt'})[mode] || '';
export function transit(day,trip,i) {
  const saved = trip.days[i].transit || [];
  const ids = ['@origin', ...day.stops.map(s=>s.placeId), '@end'];
  const points = [trip.origin, ...day.stops.map(s=>s.place), trip.destination||trip.origin];
  const legs = points.slice(1).map((end,i)=>{
    const start=points[i];
    if (![start.lat,start.lng,end.lat,end.lng].every(Number.isFinite)) return '';
    const query=new URLSearchParams({api:'1',origin:[start.lat,start.lng].join(','),destination:[end.lat,end.lng].join(','),travelmode:'transit'});
    const leg = saved.find(s=>s.start===ids[i] && s.end===ids[i+1]);
    return `<details class="transit-leg" ${leg?'open':''}><summary>${esc(start.name)} → ${esc(end.name)} ${leg?' · '+modeLabel(leg.mode):''}</summary>
      <a target="_blank" rel="noreferrer" href="https://www.google.com/maps/dir/?${esc(query.toString())}">Tra trên Google Maps ↗</a>
      <label class="field">Chặng ${i+1}<select name="service${i}"><option value="">Theo lịch đường bộ</option><option value="bus" ${leg?.mode==='bus'?'selected':''}>Xe buýt</option><option value="metro" ${leg?.mode==='metro'?'selected':''}>Metro</option></select></label>
      <div class="field-grid">${[['km','Km',0.01,300],['minutes','Phút',1,720],['fare','Vé/người (đ)',0,1000000]].map(([key,label,min,max])=>`<label class="field">${label}<input type="number" name="${key}${i}" min="${min}" max="${max}" step="${key==='km'?0.01:1}" value="${leg?.[key]??''}"></label>`).join('')}</div></details>`;
  }).join('');
  const names = normalizeText([trip.origin.name,...day.stops.map(s=>s.place.name)].join(' '));
  const stations = [['ben thanh','Bến Thành'],['nha hat','Nhà hát Thành phố'],['ba son','Ba Son'],['van thanh','Công viên Văn Thánh'],['suoi tien','Bến xe Suối Tiên']].filter(([tag])=>names.includes(tag));
  return `<form data-form="transit"><p>Tra tuyến và nhập tổng km, thời gian gồm cả đi bộ và chờ, cùng giá vé mỗi người. Chỉ áp dụng sau khi kiểm tra. Tuyến nhập tay không vẽ đường trên bản đồ.</p>
  <section class="compare-option"><h3>Tra từng chặng</h3><small>Chọn một chặng để mở Google Maps với hai tọa độ và xem các lựa chọn giao thông công cộng.</small>${legs}</section>${footer("Kiểm tra chặng và giá vé")}</form>
  <section class="compare-option"><h3>Metro số 1</h3><p>${stations.length?'Các ga liên quan trong ngày: '+stations.map(s=>s[1]).join(', '):'Bến Thành · Nhà hát Thành phố · Ba Son · Công viên Văn Thánh · Bến xe Suối Tiên'}</p><a target="_blank" rel="noreferrer" href="https://ubmttq.hochiminhcity.gov.vn/tin-tuc/chitiet/6946/quan-5-tham-quan-trai-nghiem-tuyen-metro-so-1-ben-thanh--suoi-tien">Xem danh sách ga</a></section>
  <section class="compare-option"><h3>Xe buýt 152</h3><p>Trung Sơn · Bến Thành · Sân bay Tân Sơn Nhất</p><a target="_blank" rel="noreferrer" href="https://tuoitre.vn/dieu-chinh-hoat-dong-tuyen-xe-buyt-so-1-4-15-43-65-va-152-20260111085106193.htm">Đối chiếu lộ trình</a></section>`;
}

export function readTransit(data, day) {
  const ids = ['@origin', ...day.stops.filter(s=>s.status!=='skipped').map(s=>s.placeId), '@end'];
  const result=[];
  ids.slice(1).forEach((end,i)=>{
    const mode=data.get('service'+i);
    if (!mode) return;
    if (['km','minutes','fare'].some(k=>!data.get(k+i))) throw new Error(`Nhập đủ km, số phút và giá vé chặng ${i+1}.`);
    result.push({start:ids[i],end,mode,km:readMoney(data,'km'+i),minutes:readMoney(data,'minutes'+i),fare:readMoney(data,'fare'+i)});
  });
  return result;
}
