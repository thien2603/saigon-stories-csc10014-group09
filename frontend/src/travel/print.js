import { qualityOf } from './quality.js';
import { currentPlanning, dateLabel, money, tripSummary } from './model.js';
import { escapeHTML as esc } from './icons.js';

const mealLabel = { breakfast:'Ăn sáng', lunch:'Ăn trưa', dinner:'Ăn tối' };
const css = `
@page{size:A4;margin:15mm 15mm 14mm}
*{box-sizing:border-box}
body{margin:0;color:#17283b;font:10pt/1.45 Arial,sans-serif;print-color-adjust:exact;-webkit-print-color-adjust:exact;overflow-wrap:anywhere}
header,footer,.row{display:flex;align-items:baseline;gap:12px;justify-content:space-between}
header{border-top:4px solid #196659;padding-top:9px;color:#196659;font-weight:700;letter-spacing:.5px}
h1{font-size:21pt;margin:15px 0 2px;line-height:1.22}
h2{font-size:14pt;margin:0 0 2px}
p{margin:3px 0 6px}
small,footer{font-size:9pt;color:#465973}
.summary{padding:13px 15px;background:#edf6f3;border-radius:9px;margin:12px 0}
.row{padding:10px 0;border-bottom:1px solid #d9e1e7;break-inside:avoid}
.row time{flex-basis:102px;flex-shrink:0;color:#196659;font-weight:bold}
.row div{flex:1;min-width:0}
.row strong{font-size:11pt}
.row small{display:block;margin-top:2px}
section+section{break-before:page}
footer{margin-top:18px;border-top:1px solid #196659;padding-top:9px;break-inside:avoid}
header,.summary,h1,h2{break-after:avoid}
@media screen{body{max-width:760px;margin:24px auto;padding:14px}section+section{margin-top:48px}nav{position:sticky;top:0;background:white;padding:8px 0}button{border:0;background:#196659;color:white;padding:12px 18px;border-radius:7px;cursor:pointer}}
@media print{nav{display:none}}
`;
export function printDocument(trip, catalog) {
  const s = tripSummary(trip,catalog), planned = Boolean(currentPlanning(trip));
  const score = qualityOf(trip);
  const mode = m => ({driving:'Taxi',walking:'Đi bộ',bus:'Xe buýt',metro:'Metro'})[m] || '';
  const amount = (stop) => {
    const price = planned ? stop.costPerPerson : stop.place.price;
    return Number.isFinite(price) ? money(price * trip.travelers) : 'Chưa có giá';
  };
  return `<!doctype html><html lang="vi"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(trip.name)} - Saigon Stories</title><style>${css}</style></head>
  <body><nav><button>In / Lưu dưới dạng PDF</button> &nbsp; Chọn “Lưu dưới dạng PDF” trong hộp thoại in.</nav>
  ${s.days.map((day,i)=>{
    const events = day.stops.map((stop,j)=>({start:stop.arrival, html:`<div class="row"><time>${esc(stop.arrival)} – ${esc(stop.departure)}</time><div>
      <strong>${mealLabel[stop.mealType] ? mealLabel[stop.mealType]+' · ':''}${esc(stop.place.name)}</strong><small>${esc(stop.place.address || stop.place.area)}</small>
      <small>${mode(day.legs?.[j]?.mode||stop.mode)} · ${stop.distance.toFixed(1)} km · ${Math.ceil(stop.travelMinutes)} phút${stop.waitMinutes>=1?' · Chờ '+Math.ceil(stop.waitMinutes)+' phút':''}${stop.delayAfter ? ' · Trễ thêm '+Number(stop.delayAfter)+' phút':''}</small>
      ${(stop.internalBlocks||[]).map(b=>`<small>${esc(b.start)} – ${esc(b.end)} · ${esc(b.label)}</small>`).join('')}</div><span>${amount(stop)}</span></div>`}));
    for(const b of day.scheduleBlocks||[]) if(!b.contained) events.push({start:b.start, html:`<div class="row"><time>${esc(b.start)} – ${esc(b.end)}</time><div>${esc(b.label)}</div></div>`});
    return `<section><header><span>SAIGON STORIES &nbsp; / &nbsp; TP.HCM${score ? ' · Điểm toàn chuyến '+score.total+'/100' : ''}</span><span>NGÀY ${i+1} / ${s.days.length}</span></header>
    <h1>${esc(trip.name)}</h1><p>${trip.travelers} người · ${s.days.length} ngày · ${s.km.toFixed(1)} km · Tạm tính ${money(s.cost)} / ${money(trip.budget)}</p>
    ${trip.expenses ? `<small>Lưu trú ${money(trip.expenses.roomPerNight*(trip.dayCount-1))} · Dự phòng ${money(trip.expenses.reserve)} · Taxi ${money(trip.expenses.taxiPerKm)}/km</small>` : ''}
    <div class="summary"><h2>${dateLabel(trip.startDate,i,{weekday:'long',day:'numeric',month:'long',year:'numeric'})} ${day.discovery?.region ? ' · '+esc(day.discovery.region.name):''}</h2>
    ${day.km.toFixed(1)} km · ${Math.ceil(day.travel)} phút di chuyển · ${money(day.cost)} trong ngày · ${planned?(day.legs.some(l=>l.userTransit)?'Đường bộ và chặng tự nhập':'Tuyến OSRM'):'Lịch minh họa, cần tính lại tuyến'}</div>
    <p><b>${esc(trip.startTime)} &nbsp; Khởi hành</b> · ${esc(trip.origin.name)}${trip.days[i].startDelay?' · Trễ '+Number(trip.days[i].startDelay)+' phút':''}</p>
    ${events.sort((a,b)=>a.start.localeCompare(b.start)).map(e=>e.html).join('')}
    <p><b>${esc(day.returnArrival || day.end)} &nbsp; ${esc((trip.destination||trip.origin).name)}</b> · ${day.legs?.length?mode(day.legs.at(-1).mode)+' · ':''}${day.returnKm.toFixed(1)} km · ${Math.ceil(day.returnMinutes)} phút</p>
    <footer><span>${s.unknownCosts?'Còn '+s.unknownCosts+' lượt thiếu giá. ':''}Chi phí dự kiến cho cả nhóm. ${trip.expenses?'Khoản đặt bằng 0 chưa được dự trù.':'Chưa gồm taxi và lưu trú.'} Kiểm tra lại giờ mở cửa và vé trước khi đi.</span><b>${i+1}/${s.days.length}</b></footer></section>`;
  }).join('')}</body></html>`;
}
export function printTrip(trip,catalog) {
  const page = window.open('', '_blank');
  if (!page) throw new Error('Hãy cho phép mở tab để xem bản in.');
  page.opener = null;
  page.document.open();
  page.document.write(printDocument(trip,catalog));
  page.document.close();
  page.document.querySelector('button').onclick = () => page.print();
}
