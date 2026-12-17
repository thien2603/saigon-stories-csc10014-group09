import { icon, escapeHTML as esc } from './icons.js';

export const hasCoordinates = (place) => Number.isFinite(place?.lat) && Number.isFinite(place?.lng);
export function priceLabel(place, meal = null) {
  if (place.nightlyEstimate) return `Dự toán ${place.nightlyEstimate.toLocaleString('vi-VN')}đ/phòng/đêm`;
  if (place.simulatedFields?.includes('price')) return place.price === 0 ? 'Dự toán 0đ' : `Dự toán ${place.price.toLocaleString('vi-VN')}đ/người`;
  if (place.demoKind === 'tourism') {
    const price = new Intl.NumberFormat('vi-VN').format(place.price);
    return `${place.cost?.isSimulated ? 'Dự toán' : 'Giá tham khảo'} · ${price}đ/người`;
  }
  if (place.isDemo) {
    const budget = place.restaurant?.budgetByMeal?.[meal] || place.cost;
    if (budget?.min == null || budget?.max == null) return 'Chưa có dự toán bữa';
    const suffix = {breakfast:'ăn sáng',lunch:'ăn trưa',dinner:'ăn tối'}[meal];
    return `${new Intl.NumberFormat('vi-VN').format(budget.min)}–${new Intl.NumberFormat('vi-VN').format(budget.max)}đ/người/bữa${suffix ? ` · ${suffix}` : ''} dự kiến`;
  }
  if (place.isStay) return 'Giá theo ngày ở';
  if (place.price == null) return 'Chưa có giá';
  if (place.price === 0) return 'Vào cửa tự do';
  const price = new Intl.NumberFormat('vi-VN').format(place.price);
  if (place.cost?.unit === 'round_trip_ticket') return `${price}đ / khứ hồi`;
  if (place.cost?.unit === 'adult_tour_ticket') return `${price}đ / người lớn`;
  if (place.cost?.unit === 'height_based_ticket') return `${price}đ / vé chuẩn`;
  return `${price}đ / người`;
}
export function durationLabel(place) {
  const duration = place.experience?.durationMinutes;
  if (duration) return `${duration.min}–${duration.max} phút theo đơn vị`;
  const profile = place.activity?.duration;
  if (!profile && place.minutes == null) return place.category === 'Trải nghiệm' ? 'Theo lịch của đơn vị' : 'Chưa có thời lượng';
  const label = { half_day: 'Nửa ngày', full_day: 'Cả ngày' }[profile?.classification];
  return `${label ? `${label} · ` : ''}${profile?.suggestedMinutes || place.minutes || '—'} phút gợi ý`;
}
export function experienceSection(place) {
  const experience = place.experience;
  if (!experience) return '';
  return `<section class="source-box experience-info"><h2>${icon('route')} Điểm đón & cách trải nghiệm</h2><p>Nhà vận hành: <strong>${esc(experience.operator)}</strong></p>${experience.boardingPoints.map((point) => `<div class="boarding-point"><strong>${esc(point.name)}</strong><p>${esc(point.address)}</p><small>${esc(point.service)}</small></div>`).join('')}${experience.checkInMinutes ? `<p>Đến trước ${experience.checkInMinutes} phút để làm thủ tục.</p>` : ''}<p>${experience.durationMinutes ? `Thời gian một vòng theo đơn vị: ${experience.durationMinutes.min}–${experience.durationMinutes.max} phút.` : 'Thời gian tùy bến đến, giờ tàu và lượt về bạn chọn.'}</p><p class="experience-map-note">Ghim bản đồ chỉ khu vực đón khách. Chưa mô phỏng tuyến xe/tàu hoặc tính km của hành trình trải nghiệm.</p><a class="btn outline small" href="${esc(experience.scheduleUrl)}" target="_blank" rel="noopener noreferrer">Xem lịch & vé tại nhà vận hành ↗</a></section>`;
}
export function photo(place) {
  return place.image
    ? `<img src="${esc(place.image)}" alt="${esc(place.name)}" loading="lazy"/>`
    : `<span class="photo-placeholder">${icon(place.isStay ? 'people' : 'pin')}<strong>${esc(place.isStay ? 'Một nơi để dừng chân' : place.category)}</strong><small>Chưa có ảnh được duyệt</small></span>`;
}
export function gallery(place) {
  const images = place.images || [];
  return `<div class="detail-gallery ${images.length <= 1 ? 'single-image' : ''}">${images.length ? images.slice(0, 3).map((item) => `<div><img src="${esc(item.url)}" alt="${esc(item.caption || place.name)}" loading="lazy"/><span>${esc(item.isIllustrative ? 'Ảnh tham khảo' : 'Ảnh địa điểm')}</span></div>`).join('') : `<div>${photo(place)}</div>`}</div>${images.length ? `<div class="photo-credits">${images.map((item) => `<span>${esc(item.caption || place.name)} · Ảnh: ${esc(item.author || 'Xem nguồn')} · <a href="${esc(item.sourceUrl)}" target="_blank" rel="noopener noreferrer">Nguồn</a>${item.licenseUrl ? ` · <a href="${esc(item.licenseUrl)}" target="_blank" rel="noopener noreferrer">${esc(item.license)}</a>` : ''}</span>`).join('')}</div>` : ''}`;
}
export function publicPlaceDescription(place) {
  if (place.demoKind === 'outlying_restaurant') {
    const distance = new Intl.NumberFormat('vi-VN').format(place.distanceToAnchorKm);
    const anchor = place.area === 'Củ Chi' ? 'Bến Dược' : 'Vàm Sát';
    return `Cách ${anchor} ${distance} km đường chim bay.`;
  }
  if (place.isDemo && place.restaurant) {
    return place.restaurant.access?.insideAttraction ? `Điểm ăn uống trong khu du lịch tại ${place.area}.` : `Điểm ăn uống ở ${place.area}.`;
  }
  return place.description;
}
export function publicHours(place) {
  if (place.planningHours) return 'Khung dự kiến ' + place.planningHours;
  return place.hours?.replace(/ *\((?:giả lập|dùng thử|lịch thử)\)/gi, '') || 'Chưa có giờ';
}
export function planningNotices(warnings = []) {
  // Catalog provenance stays in the data. Show actionable trip warnings only.
  return warnings.filter((warning) =>
    !/^(?:Chuẩn hóa|Lịch có (?:dữ liệu dùng thử|quán demo))|snapshot|chiếu lập lịch|projection/i.test(warning));
}
export function placeSources(place) {
  const links = new Map((place.sources || []).filter(s => s.url?.startsWith('https://') || s.url?.startsWith('http://')).map(s => [s.url, s]));
  if (place.coordinateSource?.url) links.set(place.coordinateSource.url, place.coordinateSource);
  if (place.cost?.sourceUrl) links.set(place.cost.sourceUrl, {url: place.cost.sourceUrl});
  if (!links.size && !place.availability) return '';
  return `<div class="source-box"><h3>${icon('info')} Nguồn thông tin</h3>
    ${place.availability ? `<p>Lịch tham quan áp dụng từ <time>${esc(place.availability.validFrom)}</time> đến <time>${esc(place.availability.validUntil)}</time>.</p>` : ''}
    ${[...links.keys()].map((url, index) => `<p><a class="text-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Nguồn ${index + 1} · ${esc(url.split('/')[2] || '')} ↗</a></p>`).join('')}</div>`;
}
export function restaurantSection(place) {
  const restaurant = place.restaurant;
  if (!restaurant) return '';
  if (place.planningPending) return '<section class="restaurant-demo-info"><h2>Thông tin bữa ăn</h2><p>Bạn có thể xem địa điểm này. Chưa đủ thông tin để tự xếp bữa.</p></section>';
  const money = (n) => new Intl.NumberFormat('vi-VN').format(n) + 'đ';
  const names = { breakfast: 'Ăn sáng', lunch: 'Ăn trưa', dinner: 'Ăn tối' };
  const menu = (restaurant.menuItems || []).filter((item) => !item.isSimulated && !item.priceIsSimulated && item.price != null);
  const reserve = restaurant.entryConditions?.admissionReservePerPerson;
  return `<section class="restaurant-demo-info" aria-label="Bữa ăn và dự toán">
    <h2>Bữa ăn và dự toán</h2>
    ${reserve != null ? `<p>Dự trù vào khu ${money(reserve)}/người nếu lịch ngày đó chưa có điểm tham quan trong khu.</p>` : ''}
    <div class="restaurant-meals">${restaurant.mealTypes.map((meal) => {
      const budget = restaurant.budgetByMeal[meal];
      return `<div><strong>${names[meal]}</strong><span>${money(budget.min)}–${money(budget.max)}/người dự kiến</span>
        <small>${restaurant.visitDuration.byMeal[meal].recommended} phút gợi ý</small></div>`;
    }).join('')}</div>
    ${menu.length ? `<h3>Món có giá tham khảo</h3><ul class="restaurant-menu">${menu.map((item) =>
      `<li><span>${esc(item.name)}</span><strong>${money(item.price)}</strong></li>`).join('')}</ul>` : ''}</section>`;
}
export function reviewSection(place) {
  return `<section class="place-reviews"><h2>Đánh giá & trải nghiệm</h2><div class="review-empty">${icon('heart')}<div><strong>Chưa có đánh giá trên Saigon Stories</strong><p>Chức năng nhận xét sẽ được bổ sung sau. Bạn có thể tham khảo nguồn đánh giá ngoài nếu có.</p></div></div>${(place.reviewSources || []).map((source) => `<a class="external-review" href="${esc(source.url)}" target="_blank" rel="noopener noreferrer"><span>${esc(source.name)}</span><span>Xem đánh giá tại nguồn ↗</span></a>`).join('')}</section>`;
}
