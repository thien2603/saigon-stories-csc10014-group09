import './style.css';
import './quality.css';
import { qualityOf, qualityPanel, scoreLine } from './quality.js';
import * as tools from './trip-tools.js';
import { printTrip } from './print.js';
import { CATEGORIES, DATASET, DEFAULT_ORIGIN, DEMO_TRIP, IMAGES, MAX_TRIP_DAYS, DAY_COLORS } from './data.js';
import { currentPlanning, routeSnapshot, clone, dateLabel, daySummary, filterPlaces, getPlaces, loadState, initialState, money, normalizeText, saveState, tripSummary } from './model.js';
import { escapeHTML as esc, icon } from './icons.js';
import { createTravelMap } from './map.js';
import { dayFootprint } from './cluster-geometry.js';
import * as accounts from './account-api.js';
import * as ai from './ai-api.js';
import * as planningApi from './planning-api.js';
import { activityFields, readActivityPreferences, activityTimeline, durationClassLabel } from './activity-ui.js';
import { discoveryFields, rhythmFields, readRhythm, discoveryPanel, rhythmPanel, optionCards, optionItinerary, prepareMealDraft, defaultRhythm } from './discovery-ui.js';
import { photo, priceLabel, gallery, placeSources, reviewSection, hasCoordinates, durationLabel, experienceSection, publicPlaceDescription, publicHours, planningNotices, restaurantSection } from './catalog-ui.js';

const button = (label, action, symbol = '', variant = '', attributes = '') => `<button type="button" class="btn ${variant}" data-action="${action}" ${attributes}>${symbol ? icon(symbol) : ''}<span>${label}</span></button>`;
const link = (label, href, symbol = '', variant = '') => `<a class="btn ${variant}" href="#${href}">${symbol ? icon(symbol) : ''}<span>${label}</span></a>`;
const badge = (label, variant = '') => `<span class="badge ${variant}">${label}</span>`;
const statusLabel = (status) => ({ planned: 'Sắp khởi hành', active: 'Đang khám phá', paused: 'Tạm dừng', completed: 'Đã hoàn thành' }[status] || 'Bản nháp');
const canAddToItinerary = (place) => place && !place.isStay && (!place.experience || place.scheduleProfile) && !place.planningPending;
const image = (src, alt = '', className = '') => `<img src="${esc(src)}" alt="${esc(alt)}" class="${className}" loading="lazy" />`;

export function mountTravelApp(root) {
  let storage;
  try { storage = window.localStorage; } catch { storage = { getItem: () => null, setItem: () => { throw new Error('unavailable'); } }; }
  let state = loadState(storage);
  let sessionReady = Promise.resolve();
  let authEpoch = 0, libraryRevision = 0, saveQueue = Promise.resolve(), pendingSaves = 0, syncError = false;
  let planningBusy = false;
  let map = null, toastTimer;
  const ui = { day: 0, selected: null, category: 'Tất cả', area: 'Tất cả', query: '', free: false, meal: '', maxBudget: '', vegetarian: false, exploreMap: false, itineraryView: 'timeline', assistant: false, messages: [], proposal: null, tripFilter: 'all', adminTab: 'places', aiBusy: false, aiStatus: null, aiTripId: null, lastPrompt: '', interpretFeedback: '', aiOptions: [], aiChoices: [] };
  const route = () => {
    const [path, query = ''] = (location.hash.slice(1) || '/').split('?');
    return { path, params: new URLSearchParams(query) };
  };
  const places = () => getPlaces(state);
  const catalog = () => getPlaces({ ...state, hiddenPlaces: [] });
  const tripNow = () => state.trips.find((trip) => trip.id === route().path.split('/')[2]);
  function updateSaveStatus() {
    const label = root.querySelector('[data-action="save-trip"] span');
    if (label) label.textContent = syncError ? 'Chưa lưu được' : pendingSaves ? 'Đang lưu…' : state.user ? 'Đã lưu tài khoản' : 'Đã lưu trên thiết bị';
  }
  let compareOptions = [], revisionBase = null;
  const storageKey = kind => 'saigon-stories.' + kind + '.' + (state.user?.id || state.user?.email || 'guest');
  const localRead = (key, fallback) => {
    try { return JSON.parse(storage.getItem(storageKey(key))) ?? fallback; } catch { return fallback; }
  };
  const localWrite = (key, value) => {
    try { storage.setItem(storageKey(key), JSON.stringify(value)); return true; }
    catch { toast('Thiết bị không đủ bộ nhớ để lưu tùy chọn hoặc phiên bản.'); return false; }
  };
  function recordHistory() {
    const trip = tripNow();
    if (!trip || !revisionBase || revisionBase.key !== storageKey(trip.id)) return;
    const current = JSON.stringify(trip);
    if (revisionBase.json === current) return;
    const key = 'history.'+trip.id;
    const rows = localRead(key,[]);
    rows.unshift({savedAt:Date.now(),trip:JSON.parse(revisionBase.json)});
    localWrite(key, rows.slice(0,5));
    revisionBase.json = current;
  }
  function persist() {
    recordHistory();
    if (!state.user) {
      if (!saveState(storage, { ...state, user: null })) toast('Bộ nhớ trình duyệt không khả dụng. Thay đổi đang được giữ trong phiên này.');
      return;
    }
    const epoch = authEpoch;
    const payload = clone({ favorites: state.favorites, trips: state.trips, draft: state.draft });
    pendingSaves++; updateSaveStatus();
    saveQueue = saveQueue.then(async () => {
      if (epoch !== authEpoch || syncError) return;
      const saved = await accounts.saveLibrary(libraryRevision, payload);
      if (epoch === authEpoch) libraryRevision = saved.revision;
    }).catch((error) => { if (epoch === authEpoch) { syncError = true; toast(error.message); } }).finally(() => {
      if (epoch === authEpoch) { pendingSaves--; updateSaveStatus(); }
    });
  }
  async function adoptSession(session, epoch) {
    const library = await accounts.getLibrary();
    if (epoch !== authEpoch) return;
    ui.messages = []; ui.aiOptions=[]; ui.aiChoices=[]; ui.proposal = null; ui.interpretFeedback = '';
    libraryRevision = library.revision;
    syncError = false; pendingSaves = 0;
    state = { ...initialState(), ...library.data, user: session.user, customPlaces: [], hiddenPlaces: [] };
  }
  async function restoreSession() {
    const epoch = authEpoch;
    try { const session = await accounts.getSession(); if (session && epoch === authEpoch) { await adoptSession(session, epoch); if (epoch === authEpoch) render(); } }
    catch { /* Public catalog remains usable when the account server is offline. */ }
  }
  const navigate = (path) => { if (location.hash === `#${path}`) render(); else location.hash = path; };
  function toast(message) {
    let target = document.querySelector('#travel-toast');
    if (!target) return;
    clearTimeout(toastTimer); target.textContent = message; target.classList.add('show');
    toastTimer = setTimeout(() => target.classList.remove('show'), 4200);
  }
  function modal(title, content) {
    root.querySelector('dialog')?.remove();
    const previous = document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'travel-dialog';
    dialog.innerHTML = `<div class="dialog-heading"><h2>${esc(title)}</h2>${button('Đóng', 'close-dialog', 'close', 'icon-btn')}</div>${content}`;
    root.append(dialog); dialog.showModal();
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => { if (['grouping', 'distance','delay','costs','transit'].includes(ui.proposal?.kind)) ui.proposal = null; dialog.remove(); if (previous?.isConnected) previous.focus(); });
  }
  const closeModal = () => root.querySelector('dialog')?.close();
  const routeNote = () => `<p class="field-hint">Tính lại đường đi để cập nhật quãng đường và thời gian.</p>`;

  function header(path) {
    const nav = [['/', 'Trang chủ'], ['/explore', 'Khám phá'], ['/trips', 'Chuyến của tôi'], ['/favorites', 'Yêu thích']];
    return `<a class="skip-link" href="#travel-main">Bỏ qua đến nội dung</a>
      <header class="site-header"><div class="header-inner">
        <a class="brand" href="#/" aria-label="Saigon Stories — Trang chủ"><span class="brand-icon">${icon('compass')}</span><span>saigon<span class="brand-light">stories</span><i>.</i></span></a>
        <nav class="main-nav" aria-label="Điều hướng chính">${nav.map(([href, label]) => `<a href="#${href}" class="${path === href || href === '/trips' && path.startsWith('/trips/') ? 'active' : ''}" ${path === href ? 'aria-current="page"' : ''}>${label}</a>`).join('')}${!state.user ? '<a class="mobile-auth" href="#/login">Đăng nhập</a><a class="mobile-auth" href="#/register">Đăng ký</a>' : ''}</nav>
        <div class="header-actions"><span class="location-label">${icon('pin')} TP. Hồ Chí Minh</span>${state.user ? button(esc(state.user.name.split(' ').slice(-1)[0]), 'account', 'people', 'account-btn') : link('Đăng nhập', '/login', '', 'login-link')}${link('Tạo chuyến đi', '/plan', 'plus', 'primary small')}<button class="btn icon-btn mobile-menu" data-action="menu" aria-label="Mở điều hướng" aria-expanded="false">${icon('menu')}</button></div>
      </div></header>`;
  }
  function footer() {
    return `<footer class="site-footer"><a class="brand" href="#/">${icon('compass')} saigonstories<span>.</span></a><p>Đi gần. Trải nghiệm xa.</p><div><a href="#/admin">Quản trị dữ liệu</a><a href="https://unsplash.com/photos/wUk2U5Wirxg" target="_blank" rel="noopener noreferrer">Ảnh: Unsplash</a></div><small>Được tạo cho những người yêu khám phá Sài Gòn.</small></footer>`;
  }
  function pageHead(kicker, title, description, actions = '') {
    return `<div class="page-heading"><div><p class="eyebrow">${kicker}</p><h1>${title}</h1>${description ? `<p class="muted">${description}</p>` : ''}</div>${actions}</div>`;
  }
  function placeCard(place, compact = false) {
    const saved = state.favorites.includes(place.id);
    return `<article class="place-card${compact ? ' compact' : ''}" data-place-card="${place.id}"><a class="place-photo" href="#/places/${place.id}">${photo(place)}<span class="photo-shade"></span>${badge(place.category, 'photo-badge')}<span class="photo-caption">${place.image ? (place.images?.[0]?.isIllustrative ? 'Ảnh tham khảo · xem nguồn ở chi tiết' : 'Ảnh địa điểm · xem nguồn ở chi tiết') : 'Ảnh đang bổ sung'}</span></a><button class="favorite-button ${saved ? 'saved' : ''}" data-action="favorite" data-id="${place.id}" aria-label="${saved ? 'Bỏ lưu' : 'Lưu'} ${esc(place.name)}" aria-pressed="${saved}">${icon('heart')}</button><div class="place-copy"><p class="place-area">${icon('pin')}${esc(place.area)} · TP.HCM</p><h3><a href="#/places/${place.id}">${esc(place.name)}</a></h3><p class="place-description">${esc(publicPlaceDescription(place))}</p><div class="place-meta"><span>${icon(place.isStay ? 'people' : 'clock')}${place.isStay ? 'Nơi lưu trú' : `${durationLabel(place)}`}</span><span>${esc(priceLabel(place, route().path === '/explore' ? ui.meal : null))}</span></div><p class="card-review">Chưa có đánh giá trên web</p><div class="place-bottom"><span class="soft-tag">${esc(place.tags[0] || place.category)}</span>${place.experience || !canAddToItinerary(place) ? `<a class="add-place-btn" href="#/places/${place.id}">${icon('arrow')}${place.isStay ? 'Xem chỗ ở' : place.category === 'Trải nghiệm' ? 'Xem trải nghiệm' : 'Xem chi tiết'}</a>` : `<button class="add-place-btn" data-action="add-place" data-id="${place.id}" aria-label="Thêm ${esc(place.name)} vào chuyến">${icon('plus')}<span>Thêm vào chuyến</span></button>`}</div></div></article>`;
  }
  function home() {
    return `<div class="home-page"><section class="hero page-width">
      <div class="hero-copy"><span class="hero-label"><span></span> MỘT THÀNH PHỐ, VÔ VÀN TRẢI NGHIỆM</span><h1>Sài Gòn,<br>theo cách <span>của bạn.<svg viewBox="0 0 300 16" aria-hidden="true"><path d="M3 11Q140-5 296 9"/></svg></span></h1><p>Từ một góc cà phê quen đến những nơi chưa từng ghé.<br>Lên kế hoạch cho chuyến đi đáng nhớ, theo nhịp riêng của bạn.</p><div class="hero-buttons">${link('Lên kế hoạch chuyến đi', '/plan', 'spark', 'primary large')}${link('Khám phá ngay', '/explore', 'arrow', 'plain large')}</div><div class="hero-proof"><div class="avatar-stack"><span>H</span><span>M</span><span>A</span><span>+</span></div><div><strong>Một nơi cho cả hành trình</strong><small>Lịch trình · Bản đồ · Những điều bạn thích</small></div></div></div>
      <div class="hero-visual"><div class="hero-image">${image(IMAGES.skyline, 'Đường chân trời TP.HCM bên sông Sài Gòn')}<div class="hero-image-label">${icon('pin')} Một buổi chiều ở Sài Gòn</div><span class="hero-coordinate">10.7769° N &nbsp; 106.7009° E</span></div><span class="hero-sticker">a little<br><b>saigon magic ✦</b></span><a href="#/trips/saigon-weekend/itinerary" class="floating-trip" data-action="open-sample"><span class="floating-trip-icon">${icon('route')}</span><div><small>CHUYẾN ĐI CỦA BẠN</small><strong>3 ngày, thật nhiều điều hay</strong><span><i></i> Lịch trình và bản đồ ở cùng một nơi</span></div>${icon('arrow')}</a><div class="hero-dots" aria-hidden="true">✦</div></div>
      </section>
      <section class="benefit-strip page-width"><div>${icon('map')}<span><strong>Lịch trình & bản đồ</strong><small>Mọi điểm đến, trong một tầm nhìn</small></span></div><div>${icon('spark')}<span><strong>Mang dấu ấn của bạn</strong><small>Sở thích riêng, hành trình riêng</small></span></div><div>${icon('route')}<span><strong>Đi vừa đủ, vui thật nhiều</strong><small>Chủ động số km và thời gian</small></span></div></section>
      <section class="discover-section page-width"><div class="section-heading"><div><p class="eyebrow">BẮT ĐẦU TỪ MỘT ĐIỀU BẠN THÍCH</p><h2>Hôm nay, bạn muốn đi đâu?</h2><p class="muted">Một chút văn hóa, một món ngon, hay chỉ là một nơi để ngồi thật lâu.</p></div>${link('Xem tất cả địa điểm', '/explore', 'arrow', 'plain')}</div><div class="category-row">${CATEGORIES.map((category, index) => `<a class="chip ${index === 0 ? 'selected' : ''}" href="#/explore?category=${encodeURIComponent(category)}">${icon(['compass', 'globe', 'wallet', 'sun', 'map', 'pin', 'people', 'spark', 'route'][index])}${category}</a>`).join('')}</div><div class="place-grid home-grid">${places().filter((place) => ['post-office', 'nguyen-hue', 'binh-tay', 'coucou'].includes(place.id)).map((place) => placeCard(place)).join('')}</div></section>
      <section class="sample-trip page-width"><div class="sample-image">${image(IMAGES.river)}<span>CHẬM LẠI MỘT CHÚT</span></div><div class="sample-copy"><p class="eyebrow">MỘT CHÚT CẢM HỨNG</p><h2>Một cuối tuần,<br>một Sài Gòn rất khác.</h2><p>Đi qua những công trình cũ, ghé một quán nhỏ và kết ngày bằng hoàng hôn bên sông. Lịch trình mẫu để bạn bắt đầu.</p><div class="sample-facts"><span>${icon('calendar')}3 ngày</span><span>${icon('walk')}Đi bộ + taxi</span><span>${icon('pin')}12 điểm dừng</span></div>${button('Mở lịch trình mẫu', 'open-sample', 'arrow', 'primary')}</div></section>${footer()}</div>`;
  }
  function explore() {
    const matches = filterPlaces(places(), ui);
    return `<div class="page-width explore-page">${pageHead('ĐI ĐÂU CŨNG CÓ ĐIỀU HAY', 'Khám phá <em>Sài Gòn.</em>', 'Những nơi thú vị, dành cho một hành trình rất riêng.', button(ui.exploreMap ? 'Xem danh sách' : 'Xem bản đồ', 'explore-map', ui.exploreMap ? 'list' : 'map', 'outline'))}
      <form id="explore-filters" class="explore-search" data-form="explore"><label class="search-input">${icon('search')}<input name="query" value="${esc(ui.query)}" placeholder="Tìm địa điểm, món ăn, hay một điều bạn thích…" aria-label="Tìm địa điểm" /></label><label class="area-select">${icon('pin')}<select name="area" aria-label="Lọc khu vực">${['Tất cả', ...new Set(places().map((place) => place.area))].map((area) => `<option ${ui.area === area ? 'selected' : ''}>${area}</option>`).join('')}</select></label><button class="btn primary" type="submit">Tìm kiếm ${icon('arrow')}</button></form>
      <div class="filter-bar"><div class="category-row">${CATEGORIES.map((category) => `<button class="chip ${ui.category === category ? 'selected' : ''}" data-action="category" data-category="${category}">${category}</button>`).join('')}</div><label class="checkbox-inline"><input type="checkbox" data-change="free" ${ui.free ? 'checked' : ''}/>Điểm miễn phí</label></div>
      <div class="restaurant-filter-row" aria-label="Lọc quán ăn"><label>Bữa ăn<select name="meal" form="explore-filters"><option value="">Tất cả bữa</option>${[['breakfast','Ăn sáng'],['lunch','Ăn trưa'],['dinner','Ăn tối']].map(([v,l]) => `<option value="${v}" ${ui.meal===v?'selected':''}>${l}</option>`).join('')}</select></label><label>Ngân sách tối đa/người/bữa<select name="maxBudget" form="explore-filters"><option value="">Không giới hạn</option>${[50000,100000,150000,250000].map((v) => `<option value="${v}" ${String(ui.maxBudget)===String(v)?'selected':''}>${money(v)}</option>`).join('')}</select></label><label class="checkbox-inline"><input type="checkbox" name="vegetarian" form="explore-filters" ${ui.vegetarian?'checked':''}/>Có món chay · demo</label></div>
      <div class="results-heading"><p><strong>${matches.length} địa điểm</strong> để bắt đầu khám phá</p></div>
      ${matches.length ? `<div class="explore-layout ${ui.exploreMap ? 'with-map' : ''}"><div class="place-grid">${matches.map((place) => placeCard(place)).join('')}</div>${ui.exploreMap ? `<div class="explore-map-panel"><div data-map class="map-canvas"></div><div class="map-caption">${matches.filter(hasCoordinates).length}/${matches.length} điểm có tọa độ tham khảo · chọn pin để xem · © OpenStreetMap</div></div>` : ''}</div>` : empty('Chưa tìm thấy điểm phù hợp', 'Thử một từ khóa khác hoặc bỏ bớt bộ lọc.', button('Xóa bộ lọc', 'reset-filters', 'search', 'primary'))}</div>`;
  }
  function empty(title, description, action = '') { return `<div class="empty-state"><span>${icon('compass')}</span><h2>${title}</h2><p>${description}</p>${action}</div>`; }
  function detail(id) {
    const place = places().find((item) => item.id === id);
    if (!place) return notFound('Địa điểm hiện không có trong danh sách.');
    const source = place.sources?.[0]?.url || '#/explore';
    const sourceLabel = place.isStay ? 'Xem nơi lưu trú' : place.category === 'Trải nghiệm' ? 'Xem lịch & vé' : 'Xem thông tin tại nguồn';
    const detailAction = canAddToItinerary(place)
      ? button('Thêm vào chuyến', 'add-place', 'plus', 'primary', `data-id="${id}"`) + (place.category === 'Trải nghiệm' ? `<a class="btn outline" href="${esc(place.experience?.bookingUrl || source)}" target="_blank" rel="noopener noreferrer">Xem lịch & vé</a>` : '')
      : `<a class="btn primary" href="${esc(place.experience?.bookingUrl || source)}" target="_blank" rel="noopener noreferrer">${icon('arrow')}${sourceLabel}</a>`;
    return `<div class="page-width detail-page"><a class="breadcrumb" href="#/explore">← Khám phá Sài Gòn</a><div class="detail-top"><div>${badge(place.category, 'coral')}<h1>${esc(place.name)}</h1><p class="muted">${icon('pin')} ${esc(place.address)}</p></div><div>${button(state.favorites.includes(id) ? 'Đã lưu' : 'Lưu địa điểm', 'favorite', 'heart', 'outline', `data-id="${id}"`)}${detailAction}</div></div>${gallery(place)}<div class="detail-layout"><section><h2>${place.isStay ? 'Một nơi để dừng chân' : 'Một điểm dừng đáng nhớ'}</h2><p class="detail-description">${esc(publicPlaceDescription(place))}</p><div class="category-row">${place.tags.map((tag) => badge(esc(tag))).join('')}</div><h2>${place.isStay ? 'Thông tin lưu trú' : place.category === 'Trải nghiệm' ? 'Thông tin trải nghiệm' : 'Thông tin tham quan'}</h2><div class="facts-grid"><div>${icon('clock')}<small>${place.isStay ? 'Nhận / trả phòng' : place.durationStatus === 'operator_published' ? 'Thời gian theo nhà vận hành' : 'Thời lượng gợi ý'}</small><strong>${place.isStay ? (place.stay?.checkIn ? `${esc(place.stay.checkIn)} / ${esc(place.stay.checkOut)}` : 'Cần hỏi cơ sở') : durationLabel(place)}</strong></div><div>${icon('calendar')}<small>${place.isStay ? 'Phòng trống' : place.hoursStatus === 'simulated' ? 'Khung giờ dự kiến' : 'Giờ hoạt động'}</small><strong>${place.isStay ? 'Kiểm tra theo ngày ở' : esc(publicHours(place))}</strong></div><div>${icon('wallet')}<small>${place.isStay ? 'Chi phí lưu trú' : place.cost?.isSimulated ? 'Dự toán' : 'Giá tham khảo'}</small><strong>${esc(priceLabel(place))}</strong></div></div>${place.planningPending && !place.restaurant ? `<p class="muted">${esc(place.planningPending)}</p>` : ''}${restaurantSection(place)}${experienceSection(place)}${placeSources(place)}${reviewSection(place)}</section><aside class="detail-map-card">${hasCoordinates(place) ? '<div data-map class="map-canvas"></div>' : `<div class="map-pending">${icon('pin')}<strong>Vị trí đang đối chiếu</strong><p>Xem địa chỉ và nguồn cơ sở bên dưới. Chưa đặt ghim khi thiếu tọa độ phù hợp.</p></div>`}<div><h3>${esc(place.name)}</h3><p class="muted">${esc(place.address)}</p>${hasCoordinates(place) ? `<p class="map-source-note">${place.experience ? 'Khu vực đón khách' : place.isSimulatedLocation ? 'Vị trí ước tính' : 'Vị trí trên bản đồ'}</p><a class="text-link" href="${esc(place.coordinateSource?.url || place.sources?.[0]?.url || `https://www.openstreetmap.org/?mlat=${place.lat}&mlon=${place.lng}#map=17/${place.lat}/${place.lng}`)}" target="_blank" rel="noopener noreferrer">Xem nguồn vị trí ↗</a>` : `<a class="text-link" href="${esc(place.sources?.[0]?.url || '#/explore')}" target="_blank" rel="noopener noreferrer">Xem nguồn địa chỉ ↗</a>`}</div></aside></div></div>`;
  }
  function tripDefaults() {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
    return {
      origin: DEFAULT_ORIGIN, destination: null, allowUnknownPrices: false, requiredPlaceIds: [], activityPreferences: [],
      clusterRadiusKm: 3, name: 'Chuyến Sài Gòn của tôi', startDate: today, dayCount: 2,
      dailyKm: 20, totalKm: 45, travelers: 2, budget: 1500000, startTime: '08:30', endTime: '20:00',
      modes: ['walking', 'driving'], interests: ['Văn hóa', 'Ẩm thực'], notes: '',
      regionPolicy: 'prefer', experienceMode: 'diverse', pace: 'balanced', expenses:null, ...localRead('profile',{}),
    };
  }

  function builder() {
    const fromId = route().params.get('from');
    const source = state.trips.find((trip) => trip.id === fromId);
    if (source) return variationBuilder(source);
    const draft = { ...tripDefaults(), ...promptDraft() };
    const today = tripDefaults().startDate;
    const cafePrompt = `TP.HCM 1 ngày từ ${today}, 2 người. Mỗi ngày một khu khác nhau. Tối đa 25 km/ngày, 25 km/chuyến. Ngân sách 1500000 đồng cả nhóm. Chỉ tham quan. Cà phê và xe buýt hai tầng, dự trù 100000 đồng cà phê mỗi người.`;
    const outdoorPrompt = `TP.HCM 2 ngày từ ${today}, 2 người. Mỗi ngày một khu khác nhau. Tối đa 25 km/ngày, 45 km/chuyến. Ngân sách 3000000 đồng cả nhóm. Có bữa ăn. Ưu tiên vui chơi ngoài trời. Bắt buộc Công viên văn hóa Đầm Sen và Khu du lịch Văn Thánh. Cho phép điểm chưa có giá.`;
    const diversePrompt = `TP.HCM 2 ngày từ ${today}, 2 người. Mỗi ngày một khu khác nhau. Tối đa 32 km/ngày, 60 km/chuyến. Ngân sách 3000000 đồng cả nhóm. Có bữa ăn. Ưu tiên đa dạng điểm vui chơi, ngoài trời và chụp ảnh.`;
    return `<div class="page-width builder-page"><div class="prompt-builder">
      <header class="prompt-builder-heading"><span class="spark-box">${icon('spark')}</span><h1>Bạn muốn đi đâu ở TP.HCM?</h1>
        <p>Mô tả chuyến đi. Saigon Stories sẽ xếp các điểm, bữa ăn và đường đi theo yêu cầu của bạn.</p></header>
      <form class="prompt-form" data-form="interpret"><label for="trip-prompt">Mô tả chuyến đi</label>
        <textarea id="trip-prompt" name="prompt" rows="5" required maxlength="2000" placeholder="Ví dụ: Đi 2 ngày, mỗi ngày một khu khác nhau. Tối đa 20 km mỗi ngày, 45 km cả chuyến. Ngân sách 1,5 triệu cho 2 người.">${esc(ui.lastPrompt)}</textarea>
        <div><small>Mặc định ${draft.dayCount} ngày · ${draft.travelers} người · ${esc(draft.origin.name)} · ${money(draft.budget)}</small>
        <button type="submit" class="btn primary" ${planningBusy ? 'disabled' : ''}>Tạo lịch trình ${icon('arrow')}</button></div>
        <div class="more-plan-actions">${button('Sở thích của tôi','profile','', 'plain small')}<button class="btn outline small" type="submit" value="compare">So sánh 3 phương án</button></div>
        <p class="ai-form-feedback"  data-ai-feedback role="status">${esc(ui.interpretFeedback)}</p></form>
      <div class="category-row" aria-label="Prompt mẫu">
        <button type="button" class="chip" data-action="fill-trip-prompt" data-prompt="${esc(cafePrompt)}">Cà phê và xe buýt 2 tầng</button>
        <button type="button" class="chip" data-action="fill-trip-prompt" data-prompt="${esc(diversePrompt)}">Vui chơi đa dạng và ăn uống</button>
        <button type="button" class="chip" data-action="fill-trip-prompt" data-prompt="${esc(outdoorPrompt)}">Đầm Sen, Văn Thánh và ăn uống</button>
        ${[[2, 40, 1500000], [3, 60, 2000000], [4, 85, 2600000]].map(([days, total, budget]) =>
        `<button type="button" class="chip" data-action="fill-trip-prompt" data-prompt="${esc(`TP.HCM ${days} ngày từ ${today}, 2 người. Mỗi ngày một khu khác nhau. Tối đa 25 km/ngày, ${total} km/chuyến. Ngân sách ${budget} đồng cả nhóm. Chỉ tham quan.`)}">${days} ngày · khác khu</button>`).join('')}</div>
      <p class="field-hint">Bạn có thể chỉnh dự toán cà phê, taxi và lưu trú trong Sở thích của tôi. Sau khi tạo lịch, bạn có thể chỉnh từng điểm hoặc trò chuyện với trợ lý.</p>
    </div></div>`;
  }

  function promptDraft() {
    return state.draft?.fromTripId ? {} : state.draft || {};
  }

  function variationDraft(sourceId) {
    const draft = state.draft;
    return (draft?.fromTripId === sourceId || sourceId === DEMO_TRIP.id && !draft?.fromTripId) ? draft : null;
  }

  function variationBuilder(source) {
    const defaults = tripDefaults();
    const base = source.id === DEMO_TRIP.id ? defaults :
      Object.fromEntries(Object.keys(defaults).filter((key) => source[key] !== undefined).map((key) => [key, source[key]]));
    const draft = prepareMealDraft({ ...defaults, ...base, ...variationDraft(source.id) });
    return `<div class="page-width builder-page">${pageHead('', 'Tạo bản mới từ lịch đã có', esc(source.name))}<div class="builder-layout"><div>
      <form class="trip-form" data-form="build"><div class="form-section-title"><span>01</span><h2>Chuyến đi của bạn</h2></div><label class="field">Tên chuyến đi<input name="name" required maxlength="100" value="${esc(draft.name)}" /></label><div class="field-grid three"><label class="field">Ngày bắt đầu<input type="date" name="startDate" required value="${esc(draft.startDate)}" /></label><label class="field">Số ngày<select name="dayCount">${Array.from({ length: MAX_TRIP_DAYS }, (_, index) => `<option value="${index + 1}" ${Math.min(MAX_TRIP_DAYS, Number(draft.dayCount)) === index + 1 ? 'selected' : ''}>${index + 1} ngày</option>`).join('')}</select></label><label class="field">Số người<input type="number" name="travelers" min="1" max="20" required value="${draft.travelers}" /></label></div><label class="field">Tên điểm xuất phát<input name="originName" required maxlength="120" value="${esc(draft.origin.name)}" /></label><div class="field-grid"><label class="field">Vĩ độ điểm xuất phát<input name="originLat" type="number" step="any" min="10.3" max="11.2" required value="${draft.origin.lat}" /></label><label class="field">Kinh độ điểm xuất phát<input name="originLng" type="number" step="any" min="106.3" max="107.2" required value="${draft.origin.lng}" /></label></div><label class="option-tile"><input name="separateEnd" type="checkbox" ${draft.destination ? 'checked' : ''} />Kết thúc mỗi ngày ở một điểm khác</label><div data-end-fields ${draft.destination ? '' : 'hidden'}><label class="field">Tên điểm kết thúc<input name="destinationName" maxlength="120" value="${esc(draft.destination?.name || 'Điểm kết thúc')}" /></label><div class="field-grid"><label class="field">Vĩ độ điểm kết thúc<input name="destinationLat" type="number" step="any" min="10.3" max="11.2" value="${draft.destination?.lat || draft.origin.lat}" /></label><label class="field">Kinh độ điểm kết thúc<input name="destinationLng" type="number" step="any" min="106.3" max="107.2" value="${draft.destination?.lng || draft.origin.lng}" /></label></div></div><p class="field-hint">Mỗi ngày bắt đầu tại điểm xuất phát và kết thúc tại điểm bạn chọn. Chưa có tìm địa chỉ tự động; hãy nhập tọa độ điểm đón phù hợp.</p>
      <div class="form-section-title"><span>02</span><h2>Giới hạn & nhịp đi</h2></div><div class="field-grid three"><label class="field">Tối đa km / ngày<input type="number" name="dailyKm" min="0.1" max="300" step="0.1" required value="${draft.dailyKm}" /></label><label class="field">Tối đa km / chuyến<input type="number" name="totalKm" min="0.1" max="2100" step="0.1" required value="${draft.totalKm}" /></label><label class="field">Ngân sách cả nhóm (đ)<input type="number" name="budget" min="10000" max="100000000" step="10000" required value="${draft.budget}" /></label></div><div class="field-grid"><label class="field">Bắt đầu mỗi ngày<input type="time" name="startTime" required value="${draft.startTime}" /></label><label class="field">Kết thúc mỗi ngày<input type="time" name="endTime" required value="${draft.endTime}" /></label></div><label class="field">Bán kính nhóm điểm mỗi ngày<select name="clusterRadiusKm">${[3,4].map((r) => `<option value="${r}" ${Number(draft.clusterRadiusKm) === r ? 'selected' : ''}>${r} km theo đường đi</option>`).join('')}</select></label><p class="field-hint">Các điểm trong ngày được gom quanh một điểm trung tâm, kiểm tra cả chiều đi và về. Điểm xuất phát/kết thúc có thể ở xa nhóm nhưng vẫn cộng vào giới hạn km/ngày và cả chuyến.</p><p class="field-label">Phương tiện có thể kết hợp</p><div class="option-row">${[['walking', 'Đi bộ', 'walk'], ['driving', 'Taxi / ô tô', 'car']].map(([value, label, symbol]) => `<label class="option-tile"><input type="checkbox" name="modes" value="${value}" ${draft.modes.includes(value) ? 'checked' : ''}/>${icon(symbol)}${label}</label>`).join('')}</div>
      <div class="form-section-title"><span>03</span><h2>Điều khiến bạn háo hức</h2></div><div class="option-row">${CATEGORIES.slice(1).map((category) => `<label class="option-tile"><input type="checkbox" name="interests" value="${category}" ${draft.interests.includes(category) ? 'checked' : ''}/>${category}</label>`).join('')}</div><label class="field">Điểm bắt buộc (giữ Ctrl để chọn nhiều)<select name="requiredPlaceIds" multiple size="4">${places().filter(canAddToItinerary).map((p) => `<option value="${p.id}" ${(draft.requiredPlaceIds || []).includes(p.id) ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label><p class="field-hint">Điểm bắt buộc thiếu giờ/giá/tọa độ sẽ được báo rõ; không tự bỏ qua lựa chọn.</p><label class="option-tile"><input name="allowUnknownPrices" type="checkbox" ${draft.allowUnknownPrices ? 'checked' : ''} />Cho phép điểm chưa có giá (ngân sách còn thiếu)</label>${tools.expensesFields(draft)}${discoveryFields(draft)}${rhythmFields(draft)}${activityFields(places(), draft)}<label class="field">Ghi chú cho chuyến đi<textarea name="notes" rows="2" maxlength="500" placeholder="Những điều bạn muốn ghi nhớ…">${esc(draft.notes || '')}</textarea></label><p class="form-error" data-error role="alert"></p><button type="submit" class="btn primary large full">${icon('spark')} Tạo lịch trình ${icon('arrow')}</button><p class="field-hint" data-plan-status role="status" aria-live="polite">Tạo lịch 1–${MAX_TRIP_DAYS} ngày bằng đường đi thực tế; có thể mất tới 90 giây. Chưa tính giao thông trực tiếp. Ngân sách chỉ kiểm tra giá điểm đến đã biết.</p></form></div>
      <aside class="builder-aside"><div class="builder-photo">${image(IMAGES.river)}<span>YOUR NEXT<br><b>little adventure.</b></span></div><div class="builder-aside-copy"><h3>Để chuyến đi nhẹ tênh</h3><p>${icon('check')} Cả km mỗi ngày và toàn chuyến</p><p>${icon('check')} Đi bộ và taxi trong cùng lịch trình</p><p>${icon('check')} Bản đồ đi cùng từng điểm đến</p><p>${icon('check')} Lưu và chỉnh sửa bất cứ lúc nào</p><div class="aside-note">${icon('info')} Lịch mới dùng tuyến đường thực tế và kiểm tra giờ theo dữ liệu nguồn. Giờ, giá, cổng vào và thời lượng vẫn cần đối chiếu trước khi đi.</div></div></aside></div></div>`;
  }
  function itinerary(trip) {
    if (!trip) return notFound('Chưa tìm thấy chuyến đi. Hãy kiểm tra tài khoản đang đăng nhập hoặc quay lại Chuyến của tôi.');
    ui.day = Math.min(ui.day, trip.days.length - 1);
    const summary = tripSummary(trip, catalog()), day = summary.days[ui.day];
    const planning = currentPlanning(trip);
    revisionBase = { key:storageKey(trip.id), json:JSON.stringify(trip) };
    const currentDay = trip.days[ui.day];
    const footprint = dayFootprint(day, catalog());
    const overlaps = (planning?.summary.clusterOverlap?.pairs || []).filter((p) => p.dayA === ui.day + 1 || p.dayB === ui.day + 1);
    const dayLimit = currentDay.limitKm ?? trip.dailyKm;
    return `<div class="itinerary-page"><aside class="trip-sidebar"><a class="breadcrumb" href="#/trips">← Chuyến của tôi</a><div class="sidebar-cover">${image(IMAGES.skyline)}<span>HO CHI MINH CITY</span></div><h2>${esc(trip.name)}</h2><p class="muted">${dateLabel(trip.startDate, 0, { day: 'numeric', month: 'numeric' })} – ${dateLabel(trip.startDate, trip.dayCount - 1)} · ${trip.travelers} người</p>${badge(statusLabel(trip.status), trip.status === 'active' ? 'green' : '')}<div class="sidebar-section-label">HÀNH TRÌNH CỦA BẠN</div><button class="sidebar-nav ${ui.itineraryView === 'timeline' ? 'active' : ''}" data-action="trip-tab" data-tab="timeline">${icon('route')}Lịch trình<span>${summary.stops}</span></button><button class="sidebar-nav ${ui.itineraryView === 'budget' ? 'active' : ''}" data-action="trip-tab" data-tab="budget">${icon('wallet')}Ngân sách</button><div class="sidebar-days">${trip.days.map((_, index) => `<button class="day-nav ${ui.day === index ? 'active' : ''}" data-action="day" data-day="${index}"><span style="--day-color:${DAY_COLORS[index % DAY_COLORS.length]}"></span><div>Ngày ${index + 1}<small>${dateLabel(trip.startDate, index)}</small></div><b>${summary.days[index].stops.length}</b></button>`).join('')}</div><div class="sidebar-bottom"><div class="progress-heading"><span>Toàn chuyến <small>ước tính</small></span><strong>${summary.km.toFixed(1)} / ${trip.totalKm} km</strong></div><progress max="${trip.totalKm}" value="${summary.km}"></progress><small>${summary.finished}/${summary.stops} điểm đã hoàn tất</small>${button('Chỉnh tên chuyến', 'rename-trip', 'edit', 'plain full')}${button('Tải lịch trình JSON', 'export-trip', 'copy', 'plain full')}</div></aside>
      <section class="itinerary-content"><div class="itinerary-top"><div><p class="eyebrow">LƯU LẠI NHỮNG ĐIỀU HAY</p><h1>${ui.itineraryView === 'budget' ? 'Ngân sách chuyến đi' : `Ngày ${ui.day + 1} <span>· ${dateLabel(trip.startDate, ui.day)}</span>`}</h1></div><div>${link('Tạo bản mới từ lịch này', `/plan?from=${encodeURIComponent(trip.id)}`, 'edit', 'plain small')}${button('Trợ lý chuyến đi', 'assistant', 'spark', 'outline small')}${button('Tối ưu quãng đường', 'optimize-trip', 'route', 'outline small')}${button('Gom điểm theo ngày', 'group-trip', 'map', 'outline small')}${button('Tính lại đường đi', 'recalculate-plan', 'route', 'outline small')}${button('Giới hạn', 'trip-limits', 'route', 'outline small')}${button('Đã lưu trên thiết bị', 'save-trip', 'check', 'soft small')}</div></div><div class="mobile-day-tabs">${button('Lịch trình', 'trip-tab', 'route', 'small outline', 'data-tab="timeline"')}${button('Ngân sách', 'trip-tab', 'wallet', 'small outline', 'data-tab="budget"')}${trip.days.map((_, index) => `<button class="chip ${ui.day === index ? 'selected' : ''}" data-action="day" data-day="${index}">Ngày ${index + 1}</button>`).join('')}</div>
      <div class="trip-tools">
        ${button('Xuất PDF','print-trip','copy','outline small')}
        ${button('Báo trễ','delay','clock','outline small')}
        ${button('Thời tiết','weather','sun','outline small')}
        ${button('Chi phí & chỗ ở','costs','wallet','outline small')}
        ${button('Lịch sử','history','', 'plain small')}
        ${button('Chia sẻ','share','', 'plain small')}
        ${button('Buýt & metro','transit','', 'plain small')}
      </div>
      ${qualityPanel(trip)}
      ${currentDay.startDelay ? `<p class="warning-box">Trễ ${Number(currentDay.startDelay)} phút khi khởi hành.</p>` : ''}
      ${planning?.optimization ? `<div class="optimization-result" data-optimization-result role="status"><strong>${planning.optimization.savedKm > .001 ? `Đã giảm ${planning.optimization.savedKm.toFixed(2)} km` : 'Đã kiểm tra tối ưu thứ tự ghé điểm'}</strong><p>${planning.optimization.afterKm.toFixed(2)} km cả chuyến · giữ nguyên nhóm điểm từng ngày · tính cả chặng về.</p></div>` : ''}
      ${planning ? `<div class="warning-box planning-report" role="status"><div><strong>Đã tính tuyến thực tế</strong>${currentDay.transit?.length?'<p>Chặng buýt và metro tính theo số liệu bạn nhập.</p>':''}${planningNotices(planning.warnings).map((w) => `<p>${esc(w)}</p>`).join('')}</div></div>` : trip.planning ? '<div class="warning-box" role="status">Lịch đã thay đổi. Số liệu dưới đây là minh họa; bấm “Tính lại đường đi” để kiểm tra tuyến và giới hạn trên backend.</div>' : ''}
      ${summary.violations.length ? `<div class="warning-box" role="status">${icon('info')}<div><strong>Cần điều chỉnh lịch trình</strong>${summary.violations.map((message) => `<p>${esc(message)}</p>`).join('')}</div></div>` : ''}
      ${ui.itineraryView === 'budget' ? budgetContent(trip, summary) : `<div class="day-overview"><div><span>${icon('pin')}Điểm dừng</span><strong>${day.stops.length} <small>địa điểm</small></strong></div><div><span>${icon('route')}${planning ? 'Quãng đường tuyến' : 'Quãng đường mẫu'}</span><strong>${day.km.toFixed(1)} <small>/ ${dayLimit} km</small></strong></div><div><span>${icon('clock')}${planning ? 'Di chuyển ước tính' : 'Di chuyển mẫu'}</span><strong>${Math.ceil(day.travel)} <small>phút</small></strong></div><div><span>${icon('wallet')}${day.unknownCosts ? 'Tạm tính · còn thiếu giá' : 'Tạm tính trong ngày'}</span><strong>${money(day.cost)}</strong></div></div>${discoveryPanel(day, trip)}${rhythmPanel(day)}<div class="timeline-heading"><span>${icon('sun')} Một ngày, thật nhiều điều hay</span><span class="tiny-pill">${[...new Set([...trip.modes,...(currentDay.transit||[]).map(l=>l.mode)])].map(tools.modeLabel).join(" + ")}</span></div><div class="timeline"><div class="origin-stop"><span class="origin-dot">${icon('pin')}</span><div><strong>${esc(trip.origin.name)}</strong><small>Khởi hành ${trip.startTime}</small></div></div>${day.stops.map((stop, index) => stopCard(stop, index, currentDay)).join('')}${trip.days[ui.day].stops.filter((stop) => stop.status === 'skipped').map((stop) => `<div class="skipped-stop"><span>Đã bỏ qua: ${esc(places().find((place) => place.id === stop.placeId)?.name || 'Địa điểm')}</span>${button('Khôi phục', 'restore-stop', '', 'plain small', `data-stop="${stop.id}"`)}</div>`).join('')}<button class="timeline-add" data-action="add-itinerary-place">${icon('plus')} Thêm điểm đến cho ngày ${ui.day + 1}</button><div class="origin-stop return-stop"><span class="origin-dot">${icon('pin')}</span><div><strong>${trip.destination ? esc(trip.destination.name) : 'Quay về điểm xuất phát'}</strong><small>${planning && day.legs?.length ? `${tools.modeLabel(day.legs.at(-1).mode)} · ` : ''}${day.returnKm.toFixed(1)} km · ${Math.ceil(day.returnMinutes)} phút${planning ? '' : ' mẫu'} · đến ${day.returnArrival || day.end}</small></div></div></div><div class="journey-controls">${button(trip.status === 'active' ? 'Tạm dừng hành trình' : trip.status === 'completed' ? 'Mở lại hành trình' : 'Bắt đầu hành trình', 'journey', trip.status === 'active' ? 'clock' : 'route', 'primary')}${button('Kết thúc chuyến', 'finish-trip', 'check', 'outline')}</div>${planning ? '' : routeNote()}`}</section>
      <aside class="itinerary-map"><div class="map-top-label">${icon('map')} Bản đồ hành trình <span>Ngày ${ui.day + 1}</span></div><div data-map class="map-canvas"></div><div class="map-floating-tools">${day.cluster ? button('Vùng trong ngày', 'fit-cluster', 'map', 'map-tool') : ''}${trip.days.length > 1 && day.cluster ? button('Các ngày', 'fit-areas', 'map', 'map-tool') : ''}${button('Toàn tuyến', 'fit-map', 'route', 'map-tool')}</div><div class="map-day-card"><span class="map-day-dot"></span><div><strong>Ngày ${ui.day + 1} · ${day.stops.length} điểm đến</strong><small>${planning ? 'Tuyến OSM · xanh: đi bộ · cam: taxi' : 'Nét đứt nối điểm minh họa · cần tính lại tuyến'}</small>${day.cluster ? `<small class="day-cluster-label">Vùng khám phá R ${footprint?.radiusKm.toFixed(2) || "?"} km · giới hạn đường đi ${day.cluster.radiusKm} km</small>${overlaps.length ? `<small class="cluster-overlap-label">${overlaps.map((p) => `Giao ngày ${p.dayA === ui.day + 1 ? p.dayB : p.dayA}: ${(p.ratio * 100).toFixed(0)}%`).join(" · ")} · ${trip.regionPolicy === 'none' ? 'tham khảo' : 'ưu tiên ≤25%'}</small>` : ""}` : ''}</div></div></aside>
      ${ui.assistant ? assistantPanel() : ''}</div>`;
  }
  function stopCard(stop, index, currentDay) {
    const realIndex = currentDay.stops.findIndex((item) => item.id === stop.id);
    const transitLeg=currentPlanning(tripNow())?.summary.days[ui.day].legs[index]?.userTransit ? currentPlanning(tripNow()).summary.days[ui.day].legs[index] : null;
    return `<div class="travel-leg">${transitLeg ? `<button class="text-button" data-action="transit">${tools.modeLabel(transitLeg.mode)} · ${money(transitLeg.fare)}/người</button>` : `${icon(stop.mode === 'driving' ? 'car' : 'walk')}<select aria-label="Phương tiện tới ${esc(stop.place.name)}" data-change="stop-mode" data-stop="${stop.id}">${tripNow().modes.map((mode) => `<option value="${mode}" ${mode === stop.mode ? 'selected' : ''}>${mode === 'walking' ? 'Đi bộ' : 'Taxi'}</option>`).join('')}</select>`}<span>${Math.ceil(stop.travelMinutes)} phút · ${stop.distance.toFixed(1)} km <small>${transitLeg?'bạn nhập':currentPlanning(tripNow()) ? 'OSRM' : 'mẫu'}</small></span></div><article class="stop-card ${stop.status === 'done' ? 'done' : ''} ${ui.selected === stop.placeId ? 'selected' : ''}" data-stop-card="${stop.placeId}"><button class="stop-number" data-action="select-stop" data-id="${stop.placeId}" aria-label="Xem ${esc(stop.place.name)} trên bản đồ">${stop.status === 'done' ? icon('check') : index + 1}</button><div class="stop-main"><div class="stop-time">${stop.arrival} – ${stop.departure}<span>${stop.durationMinutes ?? stop.place.minutes} phút${stop.durationClass && stop.durationClass !== 'short' ? ` · ${durationClassLabel(stop.durationClass)}` : ''}${stop.waitMinutes ? ` · chờ ${Math.ceil(stop.waitMinutes)} phút` : ''}</span>${stop.mealType ? badge(({breakfast:'Ăn sáng',lunch:'Ăn trưa',dinner:'Ăn tối'})[stop.mealType], 'food') : ''}${stop.locked ? badge('Đã khóa', 'purple') : ''}</div>${stop.delayAfter ? `<p>Trễ thêm ${Number(stop.delayAfter)} phút sau điểm này</p>`:''}${activityTimeline(stop)}<div class="stop-body"><div><h3><button class="text-button" data-action="select-stop" data-id="${stop.placeId}">${esc(stop.place.name)}</button></h3><p>${esc(publicPlaceDescription(stop.place))}</p><div class="stop-tags">${badge(stop.place.category)}<span>${esc((stop.mealType || stop.place.category==='Cà phê') && ['user_estimate','simulated'].includes(stop.priceBasis) ? `Dự toán ${money(stop.costPerPerson)}/người` : priceLabel(stop.place))}</span></div></div><a class="stop-image" href="#/places/${stop.placeId}">${photo(stop.place)}</a></div>${currentPlanning(tripNow()) ? tools.explanation(stop,tripNow(),currentPlanning(tripNow()).summary.days[ui.day]):''}<div class="stop-actions"><button class="status-button ${stop.status}" data-action="progress" data-stop="${stop.id}">${icon(stop.status === 'done' ? 'check' : stop.status === 'arrived' ? 'location' : 'pin')}${{ pending: 'Đánh dấu đã đến', arrived: 'Hoàn tất điểm này', done: 'Đã hoàn tất · hoàn tác' }[stop.status]}</button><div><button class="mini-button ${stop.locked ? 'active' : ''}" data-action="lock-stop" data-stop="${stop.id}" aria-label="${stop.locked ? 'Bỏ khóa' : 'Khóa'} ${esc(stop.place.name)}" aria-pressed="${stop.locked}">${icon('lock')}</button><button class="mini-button" data-action="move-stop" data-stop="${stop.id}" data-direction="-1" aria-label="Đưa ${esc(stop.place.name)} lên" ${realIndex === 0 || stop.locked ? 'disabled' : ''}>↑</button><button class="mini-button" data-action="move-stop" data-stop="${stop.id}" data-direction="1" aria-label="Đưa ${esc(stop.place.name)} xuống" ${realIndex === currentDay.stops.length - 1 || stop.locked ? 'disabled' : ''}>↓</button><button class="mini-button" data-action="skip-stop" data-stop="${stop.id}" aria-label="Bỏ qua ${esc(stop.place.name)}" ${stop.locked || stop.status === 'done' ? 'disabled' : ''}>${icon('close')}</button></div></div></div></article>`;
  }
  function budgetContent(trip, summary) {
    return `<div class="budget-summary"><span>${icon('wallet')}</span><small>Ngân sách cả nhóm</small><h2>${money(trip.budget)}</h2><p>${trip.travelers} người · ${trip.dayCount} ngày</p><progress max="${trip.budget}" value="${summary.cost}"></progress><div><span>Chi phí đã có giá tham khảo</span><strong>${money(summary.cost)}</strong></div></div><div class="budget-days">${summary.days.map((day, index) => `<div><span>Ngày ${index + 1}<small>${day.stops.length} địa điểm</small></span><strong>${money(day.cost)}</strong></div>`).join('')}</div><div class="warning-box">${icon('info')}<p>${summary.unknownCosts ? `Còn ${summary.unknownCosts} lượt điểm đến chưa có giá; tổng trên chỉ cộng các khoản đã biết. ` : ''}${trip.expenses ? `Lưu trú ${money(trip.expenses.roomPerNight*(trip.dayCount-1))} · Dự phòng ${money(trip.expenses.reserve)} · Taxi trong các ngày ${money(summary.days.reduce((sum,d)=>sum+(d.taxiCost||0),0))}. Khoản bằng 0 chưa được dự trù.`:'Chưa gồm lưu trú, taxi và các khoản phát sinh.'} Vé buýt và metro ${money(summary.days.reduce((sum,d)=>sum+(d.transitCost||0),0))}. Đây là dự toán cho cả nhóm.</p></div>`;
  }
  function assistantPanel() {
    return `<aside class="assistant-panel"><div class="assistant-panel-heading"><span class="spark-box">${icon('spark')}</span><div><h3>Bạn đồng hành</h3><small data-ai-model>${esc(ui.aiStatus?.model || 'AI')} · đề xuất có kiểm tra</small></div>${button('Đóng trợ lý', 'assistant', 'close', 'icon-btn')}</div><div class="assistant-messages" aria-live="polite"><div class="assistant-message">Mình có thể giải thích thông tin trong dataset và đề xuất chỉnh lịch. Giờ, km và ngân sách được kiểm tra; bạn xem trước rồi mới áp dụng.</div>${ui.messages.map((message) => `<div class="assistant-message ${message.role}">${esc(message.text)}${message.sources?.length ? `<div class="ai-source-list">${message.sources.map((source) => `<a href="#/places/${encodeURIComponent(source.placeId)}">${esc(source.name)}</a><small>${esc(publicHours(source))} · ${source.price == null ? "Chưa có giá" : (source.isDemo ? "Dự toán " : "") + money(source.price)}</small><a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">Xem nguồn ↗</a>`).join('')}</div>` : ''}</div>`).join('')}${ui.aiBusy ? '<div class="assistant-message" role="status">AI đang đọc yêu cầu và kiểm tra phương án…</div>' : ''}${optionCards(ui.aiOptions)}${ui.proposal?.kind === 'ai' ? `<div class="proposal-card"><strong>Đề xuất đã kiểm tra</strong><p>${esc(ui.proposal.description)}</p>${scoreLine(ui.proposal.trip,qualityOf(tripNow())?.total)}${button('Áp dụng thay đổi', 'apply-proposal', 'check', 'primary full small')}${button('Giữ lịch hiện tại', 'discard-proposal', '', 'plain full small')}</div>` : ''}</div><div class="assistant-suggestions">${['Ít đi bộ hơn', 'Gợi ý điểm chụp ảnh', 'Ngày nhẹ nhàng hơn'].map((text) => `<button class="chip" data-action="assistant-prompt" data-prompt="${text}" ${ui.aiBusy ? 'disabled' : ''}>${text}</button>`).join('')}</div><form data-form="assistant" class="assistant-input"><input name="message" placeholder="Bạn muốn hỏi hoặc chỉnh điều gì?" aria-label="Yêu cầu điều chỉnh lịch" required maxlength="1000" ${ui.aiBusy ? 'disabled' : ''}/><button class="btn primary icon-btn" aria-label="Gửi yêu cầu" ${ui.aiBusy ? 'disabled' : ''}>${icon('arrow')}</button></form></aside>`;
  }
  function tripsPage() {
    const matches = state.trips.filter((trip) => ui.tripFilter === 'all' || trip.status === ui.tripFilter);
    return `<div class="page-width trips-page">${pageHead('NHỮNG CHUYẾN ĐI MANG TÊN BẠN', 'Chuyến đi <em>của tôi.</em>', 'Mọi kế hoạch, mọi kỷ niệm — gói gọn ở đây.', link('Tạo chuyến mới', '/plan', 'plus', 'primary'))}<div class="trip-tabs">${[['all', 'Tất cả'], ['planned', 'Sắp khởi hành'], ['active', 'Đang đi'], ['completed', 'Hoàn thành']].map(([value, label]) => `<button class="${ui.tripFilter === value ? 'active' : ''}" data-action="trip-filter" data-filter="${value}">${label}</button>`).join('')}</div>${matches.length ? `<div class="trip-grid">${matches.map((trip) => { const summary = tripSummary(trip, catalog()); return `<article class="trip-card"><a class="trip-cover" href="#/trips/${trip.id}/itinerary">${image(IMAGES.skyline)}${badge(statusLabel(trip.status), 'photo-badge')}</a><div class="trip-card-copy"><p class="place-area">${icon('pin')}TP. Hồ Chí Minh</p><h2><a href="#/trips/${trip.id}/itinerary">${esc(trip.name)}</a></h2><p class="muted">${dateLabel(trip.startDate)} · ${trip.dayCount} ngày · ${trip.travelers} người</p><div class="trip-card-facts"><span>${icon('pin')}${summary.stops} điểm</span><span>${icon('route')}${summary.km.toFixed(1)} km${currentPlanning(trip) ? ' tuyến' : ' mẫu'}</span></div><div class="trip-card-bottom">${link('Mở lịch trình', `/trips/${trip.id}/itinerary`, 'arrow', 'plain')}<div><button class="mini-button" data-action="copy-trip" data-trip="${trip.id}" aria-label="Nhân bản ${esc(trip.name)}">${icon('copy')}</button><button class="mini-button" data-action="delete-trip" data-trip="${trip.id}" aria-label="Xóa ${esc(trip.name)}">${icon('trash')}</button></div></div></div></article>`; }).join('')}<a class="new-trip-card" href="#/plan"><span>${icon('plus')}</span><h3>Chuyến đi tiếp theo?</h3><p>Một hành trình mới đang chờ bạn.</p></a></div>` : empty('Một hành trình mới đang chờ', 'Tạo chuyến đi đầu tiên hoặc khám phá lịch trình mẫu.', `${link('Tạo chuyến đi', '/plan', 'plus', 'primary')}${button('Mở lịch trình mẫu', 'open-sample', 'route', 'outline')}`)}</div>`;
  }
  function favoritesPage() {
    const saved = places().filter((place) => state.favorites.includes(place.id));
    return `<div class="page-width favorites-page">${pageHead('GIỮ LẠI MỘT CHÚT CẢM HỨNG', 'Những nơi <em>muốn đến.</em>', `${saved.length} địa điểm đã lưu cho chuyến đi tiếp theo.`, link('Khám phá thêm', '/explore', 'compass', 'outline'))}${saved.length ? `<div class="favorites-banner">${icon('heart')}<div><strong>Ý tưởng hôm nay, hành trình ngày mai.</strong><p>Chọn “Thêm vào chuyến” để đưa địa điểm yêu thích vào một ngày cụ thể.</p></div></div><div class="place-grid">${saved.map((place) => placeCard(place)).join('')}</div>` : empty('Danh sách yêu thích còn trống', 'Chạm vào trái tim ở một địa điểm để lưu lại.', link('Khám phá địa điểm', '/explore', 'heart', 'primary'))}</div>`;
  }
  function authPage(register) {
    return `<div class="auth-layout"><div class="auth-visual">${image(IMAGES.skyline)}<div><span class="eyebrow">SAIGON STORIES</span><h2>Mỗi chuyến đi,<br>một câu chuyện.</h2><p>Lưu lại những nơi bạn muốn đến<br>và những khoảnh khắc muốn nhớ.</p></div></div><section class="auth-form-wrap"><a class="breadcrumb" href="#/">← Về trang chủ</a><span class="spark-box">${icon('compass')}</span><h1>${register ? 'Bắt đầu câu chuyện của bạn.' : 'Chào bạn trở lại.'}</h1><p class="muted">${register ? 'Tạo tài khoản để lưu những nơi muốn đến và chuyến đi của riêng bạn.' : 'Đăng nhập để mở lại danh sách yêu thích và những chuyến đi đã lưu.'}</p><form data-form="auth">${register ? '<label class="field">Tên của bạn<input name="name" autocomplete="name" required maxlength="60" placeholder="Bạn muốn được gọi là gì?" /></label>' : ''}<label class="field">Email<input name="email" type="email" autocomplete="email" required maxlength="120" placeholder="ban@example.com" /></label><label class="field">Mật khẩu<input name="password" type="password" minlength="8" maxlength="128" required autocomplete="${register ? 'new-password' : 'current-password'}" placeholder="Ít nhất 8 ký tự" /></label>${register ? '<label class="field">Nhập lại mật khẩu<input name="confirmPassword" type="password" minlength="8" maxlength="128" required autocomplete="new-password" placeholder="Nhập lại mật khẩu của bạn" /></label>' : ''}<p class="form-error" data-error role="alert"></p><button type="submit" class="btn primary full">${register ? 'Tạo tài khoản' : 'Đăng nhập'}${icon('arrow')}</button></form><p class="auth-switch">${register ? 'Đã có tài khoản?' : 'Chưa có tài khoản?'} <a href="#/${register ? 'login' : 'register'}">${register ? 'Đăng nhập' : 'Đăng ký'}</a></p><p class="auth-disclosure">Bạn vẫn có thể khám phá địa điểm khi chưa đăng nhập. Tài khoản giúp lưu dữ liệu riêng trên máy chủ; chưa có chức năng xác minh email hoặc khôi phục mật khẩu.</p></section></div>`;
  }
  function adminPage() {
    const all = getPlaces({ ...state, hiddenPlaces: [] });
    return `<div class="page-width admin-page">${pageHead('KHÔNG GIAN QUẢN TRỊ', 'Dữ liệu tốt, <em>chuyến đi hay.</em>', 'Biên tập bản sao local của dataset ${DATASET.places.length} địa điểm có nguồn.', button('Thêm địa điểm', 'new-place', 'plus', 'primary'))}<div class="admin-warning">${icon('info')} Khu vực quản trị frontend minh họa, chưa có phân quyền máy chủ. Thay đổi chỉ lưu trong trình duyệt.</div><div class="admin-stats"><div><span>Địa điểm</span><strong>${all.length}</strong><small>${all.length - state.hiddenPlaces.length} đang hiển thị</small></div><div><span>Khu vực trải nghiệm</span><strong>${new Set(all.map((place) => place.area)).size}</strong><small>Trong TP. Hồ Chí Minh</small></div><div><span>Chuyến trên thiết bị</span><strong>${state.trips.length}</strong><small>Dữ liệu local</small></div></div><div class="trip-tabs">${[['places', 'Địa điểm'], ['sources', 'Nguồn & xác minh'], ['import', 'Nhập dữ liệu']].map(([value, label]) => `<button data-action="admin-tab" data-tab="${value}" class="${ui.adminTab === value ? 'active' : ''}">${label}</button>`).join('')}</div>${ui.adminTab === 'places' ? `<div class="table-wrap"><table><thead><tr><th>Địa điểm</th><th>Loại hình</th><th>Khu vực</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>${all.map((place) => `<tr><td><div class="table-place">${photo(place)}<span><strong>${esc(place.name)}</strong><small>${esc(place.id)}</small></span></div></td><td>${esc(place.category)}</td><td>${esc(place.area)}</td><td>${state.hiddenPlaces.includes(place.id) ? 'Đã ẩn' : 'Hiển thị'}</td><td><div class="table-actions">${button('Sửa', 'edit-place', 'edit', 'plain small', `data-id="${place.id}"`)}${button(state.hiddenPlaces.includes(place.id) ? 'Hiện' : 'Ẩn', 'toggle-place', '', 'outline small', `data-id="${place.id}"`)}</div></td></tr>`).join('')}</tbody></table></div>` : ui.adminTab === 'sources' ? `<div class="source-box"><h2>Nguồn và chất lượng dữ liệu</h2><p>Dataset ghi nguồn theo từng địa điểm. Trường có nguồn không có nghĩa toàn bộ hồ sơ hoặc cổng vào đã được xác minh; thông tin thiếu được giữ trống.</p><div class="source-list"><div>${icon('map')}<span><strong>Nền bản đồ</strong><small>OpenStreetMap · ghi công trên bản đồ</small></span>${badge('Nguồn ngoài')}</div><div>${icon('globe')}<span><strong>Hình ảnh</strong><small>Wikimedia Commons theo từng địa điểm; Unsplash cho ảnh trang trí</small></span>${badge('Minh họa')}</div><div>${icon('info')}<span><strong>Thông tin địa điểm</strong><small>20 hồ sơ kèm nguồn · tiếp tục bổ sung tọa độ, ảnh và thông tin còn thiếu</small></span></div></div></div>` : `<section class="source-box"><h2>Nhập địa điểm từ JSON</h2><p>Dán mảng địa điểm. Kiểm tra toàn bộ trước khi lưu; tối đa 50 dòng/lần. Nội dung nhập luôn ở trạng thái chưa xác minh.</p><pre class="json-example">[{"name":"Địa điểm mới","category":"Văn hóa",
"area":"Trung tâm","lat":10.77,"lng":106.70,
"minutes":60,"price":0}]</pre><form data-form="import"><label class="field">Dữ liệu JSON<textarea name="json" rows="8" required placeholder="Dán dữ liệu JSON tại đây…"></textarea></label><p class="form-error" data-error role="alert"></p><button type="submit" class="btn primary">${icon('plus')}Kiểm tra và nhập</button></form></section>`}</div>`;
  }
  function notFound(message) { return `<div class="page-width">${empty('Chưa tìm thấy trang này', message, link('Về trang chủ', '/', 'compass', 'primary'))}</div>`; }

  function render() {
    const { path, params } = route();
    const chatTrip = /^\/trips\/[^/]+\/itinerary$/.test(path) ? path.split('/')[2] : null;
    if (ui.aiTripId !== chatTrip) { ui.aiTripId = chatTrip; ui.messages = []; ui.aiOptions=[]; ui.aiChoices=[]; ui.proposal = null; }
    const focused = root.contains(document.activeElement) ? document.activeElement : null;
    const focusAttributes = focused ? ['data-action', 'data-id', 'data-stop', 'data-day', 'data-tab', 'data-change', 'name'].filter((key) => focused.hasAttribute(key)).map((key) => `[${key}="${CSS.escape(focused.getAttribute(key))}"]`).join('') : '';
    map?.destroy(); map = null;
    let content, title;
    if (path === '/') { content = home(); title = 'Sài Gòn, theo cách của bạn'; }
    else if (path === '/explore') { if (params.has('category')) ui.category = params.get('category'); content = explore(); title = 'Khám phá'; }
    else if (path.startsWith('/places/')) { content = detail(path.split('/')[2]); title = 'Chi tiết địa điểm'; }
    else if (path === '/plan') { content = builder(); title = 'Tạo kế hoạch'; }
    else if (/^\/trips\/[^/]+\/itinerary$/.test(path)) { content = itinerary(tripNow()); title = 'Lịch trình & Theo dõi'; }
    else if (path === '/trips') { content = tripsPage(); title = 'Chuyến của tôi'; }
    else if (path === '/favorites') { content = favoritesPage(); title = 'Yêu thích'; }
    else if (path === '/login' || path === '/register') { content = authPage(path === '/register'); title = path === '/login' ? 'Đăng nhập' : 'Đăng ký'; }
    else if (path === '/admin') { content = adminPage(); title = 'Quản trị dữ liệu mẫu'; }
    else { content = notFound('Hãy chọn một trang từ thanh điều hướng.'); title = 'Không tìm thấy'; }
    document.title = `${title} · Saigon Stories`;
    root.innerHTML = `${header(path)}<main id="travel-main" tabindex="-1">${content}</main><div id="travel-toast" class="toast" role="status" aria-live="polite"></div>`;
    const host = root.querySelector('[data-map]');
    if (host) {
      if (path === '/explore') map = createTravelMap(host, { places: filterPlaces(places(), ui), onSelect: (id) => navigate(`/places/${id}`) });
      else if (path.startsWith('/places/')) map = createTravelMap(host, { places: places().filter((place) => place.id === path.split('/')[2]) });
      else if (tripNow()) map = createTravelMap(host, { route: true, origin: tripNow().origin, destination: tripNow().destination, segments: currentPlanning(tripNow())?.summary.days[ui.day].legs, cluster: currentPlanning(tripNow())?.summary.days[ui.day].cluster, dayAreas: (currentPlanning(tripNow())?.summary.days || []).map((d) => dayFootprint(d, catalog())), dayIndex: ui.day, places: daySummary(tripNow(), ui.day, catalog()).stops.map((stop) => ({ ...stop.place, status: stop.status })), selectedId: ui.selected, onSelect: selectStop });
    }
    if (focusAttributes) root.querySelector(focusAttributes)?.focus({ preventScroll: true });
    updateSaveStatus();
  }
  function selectStop(id) {
    ui.selected = id;
    root.querySelectorAll('[data-stop-card]').forEach((card) => card.classList.toggle('selected', card.dataset.stopCard === id));
    root.querySelector(`[data-stop-card="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    map?.focus(id);
  }
  function showAddPlace(id = null) {
    if (!state.trips.length) { modal('Tạo một chuyến đi trước nhé', `<p>Bạn có thể lưu yêu thích trước, hoặc tạo một chuyến minh họa để thêm điểm đến.</p>${link('Tạo chuyến mới', '/plan', 'plus', 'primary')}`); return; }
    const trip = tripNow() || state.trips[0];
    const pick = places().filter((place) => canAddToItinerary(place) && (!id || place.id === id));
    modal('Thêm một điểm dừng', `<form data-form="add-stop"><label class="field">Địa điểm<select name="placeId">${pick.map((place) => `<option value="${place.id}">${esc(place.name)}</option>`).join('')}</select></label><label class="field">Chuyến đi<select name="tripId" data-change="add-trip">${state.trips.map((item) => `<option value="${item.id}" ${trip.id === item.id ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label><label class="field">Ngày<select name="day">${trip.days.map((_, index) => `<option value="${index}" ${tripNow() && index === ui.day ? 'selected' : ''}>Ngày ${index + 1}</option>`).join('')}</select></label><p class="form-error" data-error role="alert"></p><button class="btn primary full" type="submit">${icon('plus')}Thêm vào lịch trình</button></form>`);
  }
  async function propose(text) {
    const trip = tripNow(); if (!trip || planningBusy) return;
    const epoch = authEpoch, baseProgress = JSON.stringify(trip.days), baseRoute = JSON.stringify(routeSnapshot(trip));
    const history = ui.messages.slice(-6).map((m) => ({ role:m.role === 'user' ? 'user' : 'assistant', content:m.text.slice(0,2000) }));
    ui.messages.push({ role:'user', text }); ui.messages = ui.messages.slice(-12); ui.proposal = null;
    ui.aiBusy = planningBusy = true; render(); scrollAssistant();
    try {
      const result = await ai.chat(trip, ui.day, text, history, ui.aiChoices);
      if (epoch !== authEpoch || tripNow()?.id !== trip.id) return;
      if (baseProgress !== JSON.stringify(tripNow().days) || baseRoute !== JSON.stringify(routeSnapshot(tripNow()))) {
        ui.messages.push({ role:'assistant', text:'Lịch đã thay đổi trong lúc AI xử lý. Chưa áp dụng đề xuất; hãy gửi lại yêu cầu.' });
        return;
      }
      ui.messages.push({ role:'assistant', text:[result.reply,...result.issues].join('\n\n'), sources:result.sources });
      ui.aiOptions = (result.options || []).map((o) => ({...o,baseProgress,baseRoute}));
      ui.aiChoices = ui.aiOptions.map((o) => o.choice);
      if (result.proposal) ui.proposal = { trip:result.proposal, baseProgress, baseRoute, description:result.description, kind:'ai' };
    } catch (error) { if (epoch === authEpoch && tripNow()?.id === trip.id) ui.messages.push({ role:'assistant', text:error.message }); }
    finally { ui.aiBusy = planningBusy = false; ui.messages = ui.messages.slice(-12); if (epoch === authEpoch && tripNow()?.id === trip.id) { render(); scrollAssistant(); } }
  }
  function scrollAssistant() { const messages = root.querySelector('.assistant-messages'); if (messages) messages.scrollTop = messages.scrollHeight; }
  function placeEditor(id) {
    const place = getPlaces({ ...state, hiddenPlaces: [] }).find((item) => item.id === id);
    modal(place ? 'Biên tập địa điểm mẫu' : 'Thêm địa điểm mẫu', `<form data-form="place-editor" data-id="${place?.id || ''}"><label class="field">Tên địa điểm<input name="name" required maxlength="120" value="${esc(place?.name || '')}" /></label><div class="field-grid"><label class="field">Loại hình<select name="category">${CATEGORIES.slice(1).map((category) => `<option ${place?.category === category ? 'selected' : ''}>${category}</option>`).join('')}</select></label><label class="field">Khu vực<input name="area" required maxlength="60" value="${esc(place?.area || 'Trung tâm')}" /></label><label class="field">Vĩ độ<input type="number" step="any" name="lat" min="10.3" max="11.2" required value="${place?.lat || 10.7769}" /></label><label class="field">Kinh độ<input type="number" step="any" name="lng" min="106.3" max="107.2" required value="${place?.lng || 106.7009}" /></label><label class="field">Thời lượng mẫu (phút)<input type="number" name="minutes" min="5" max="480" value="${place?.minutes || 60}" required /></label><label class="field">Giá mẫu / người (đ)<input type="number" name="price" min="0" max="10000000" value="${place?.price || 0}" required /></label></div><label class="field">Mô tả<textarea name="description" rows="3" maxlength="600">${esc(place?.description || '')}</textarea></label><p class="form-error" data-error role="alert"></p><button type="submit" class="btn primary full">Lưu dữ liệu mẫu</button></form>`);
  }

  root.addEventListener('click', async (event) => {
    const control = event.target.closest('[data-action]');
    if (!control || control.disabled) return;
    const action = control.dataset.action, id = control.dataset.id;
    await sessionReady;
    const trip = tripNow(), stop = trip?.days[ui.day]?.stops.find((item) => item.id === control.dataset.stop);
    switch (action) {
      case 'choose-plan': {
        const option = compareOptions[Number(control.dataset.index)];
        if (!option) break;
        compareOptions = [];
        state.trips.unshift(option.trip); state.draft=null; ui.lastPrompt=ui.interpretFeedback='';
        ui.itineraryView='timeline'; ui.day=0;
        persist(); closeModal(); navigate('/trips/'+option.trip.id+'/itinerary'); break;
      }
      case 'profile': modal('Sở thích của tôi',tools.profileForm(localRead('profile',{}))); break;
      case 'reset-profile': localWrite('profile',{}); closeModal(); render(); break;
      case 'print-trip': try { printTrip(trip,catalog()); } catch(error) { toast(error.message); } break;
      case 'share': modal('Chia sẻ lịch trình',tools.shareForm(tools.tripText(trip,catalog()))); break;
      case 'copy-summary': {
        const input=root.querySelector('[data-share-text]');
        input.select();
        try { await navigator.clipboard.writeText(input.value); control.textContent='Đã sao chép'; }
        catch { control.textContent='Nhấn Ctrl+C để sao chép'; }
        break;
      }
      case 'history': {
        const rows=localRead('history.'+trip.id,[]);
        modal('Lịch sử trên thiết bị',`<p>Giữ 5 phiên bản gần nhất của chuyến này. Khôi phục sẽ thay cả tiến độ.</p>${rows.map((row,i)=>`<section class="compare-option"><b>${new Date(row.savedAt).toLocaleString('vi-VN')} · ${esc(row.trip.name)}</b>${tools.preview(row.trip,catalog())}${button('Khôi phục phiên bản','restore-version','','outline small',`data-index="${i}"`)}</section>`).join('') || '<p>Chưa có phiên bản trước.</p>'}`);
        break;
      }
      case 'restore-version': {
        const previous=localRead('history.'+trip.id,[])[Number(control.dataset.index)]?.trip;
        if (previous?.id!==trip.id) break;
        state.trips=state.trips.map(t=>t.id===trip.id?previous:t);
        ui.proposal=null; ui.aiOptions=[]; ui.aiChoices=[]; persist(); closeModal(); render(); toast('Đã khôi phục phiên bản.'); break;
      }
      case 'delay': modal('Báo trễ',tools.delayForm(daySummary(trip,ui.day,catalog()),ui.day)); break;
      case 'costs': modal('Chi phí & chỗ ở',tools.costForm(trip)); break;
      case 'transit': modal('Buýt & metro',tools.transit(daySummary(trip,ui.day,catalog()),trip,ui.day)); break;
      case 'weather': {
        modal('Thời tiết theo lịch', '<div role="status" data-weather>Đang lấy dự báo…</div>');
        const target = root.querySelector('[data-weather]');
        try { target.innerHTML=await tools.weather(trip,ui.day,daySummary(trip,ui.day,catalog())); }
        catch(error) { target.textContent=error instanceof TypeError || error.name==='TimeoutError'?'Không kết nối được Open-Meteo. Lịch được giữ nguyên.':error.message; }
        break;
      }
      case 'rain-option': {
        closeModal(); ui.assistant=true; render();
        await propose(`Ngày ${ui.day+1}, do dự báo mưa, gợi ý thay ${catalog().find(p=>p.id===stop.placeId)?.name} bằng điểm trong nhà. Giữ các bữa ăn, điểm khóa và ngày còn lại.`);
        break;
      }
      case 'optimize-trip': {
        if (!trip || planningBusy) break;
        modal('Tối ưu quãng đường', `<form data-form="optimize-distance"><p>Giữ các điểm và ngày đã chọn, tìm thứ tự ghé ít km nhất trên dữ liệu tuyến hiện có. Điểm khóa giữ vị trí. Chỉ áp dụng cho chuyến chưa bắt đầu.</p><label class="field">Phạm vi<select name="dayIndex"><option value="all">Tất cả các ngày</option>${trip.days.map((_, i) => `<option value="${i}">Chỉ ngày ${i+1}</option>`).join('')}</select></label><label class="option-tile"><input type="checkbox" name="keepModes" checked />Giữ phương tiện đã chọn cho từng chặng</label><p class="field-hint">Bỏ chọn để hệ thống cân nhắc các phương tiện bạn cho phép; phương tiện tại điểm khóa vẫn được giữ. Tính cả chặng xuất phát và kết thúc, kiểm tra giờ mở cửa và giới hạn km.</p><p class="form-error" data-error role="alert"></p><button type="submit" class="btn primary full">Tìm thứ tự ít km nhất</button></form>`);
        break;
      }
      case 'group-trip': {
        if (!trip || planningBusy) break;
        modal('Gom địa điểm theo từng ngày', `<form data-form="regroup"><p>Giữ toàn bộ điểm đang xếp, chuyển điểm xa sang ngày có nhóm phù hợp. Điểm khóa giữ ngày và vị trí hiện tại. Chỉ áp dụng cho chuyến chưa bắt đầu.</p><label class="field">Bán kính nhóm điểm<select name="clusterRadiusKm">${[3,4].map((r) => `<option value="${r}" ${(trip.clusterRadiusKm || 3) === r ? 'selected' : ''}>${r} km theo đường đi</option>`).join('')}</select></label><p class="field-hint">Vẫn kiểm tra giờ mở cửa, tổng km ngày/cả chuyến và ngân sách. Bạn được xem trước trước khi áp dụng.</p><p class="form-error" data-error role="alert"></p><button type="submit" class="btn primary full">Tính phương án chia ngày</button></form>`);
        break;
      }
      case 'recalculate-plan': {
        if (!trip || planningBusy) break;
        planningBusy = true; control.disabled = true;
        const base = JSON.stringify(routeSnapshot(trip)), epoch = authEpoch;
        toast('Đang tính đường đi và kiểm tra giờ, km, giá…');
        try {
          const updated = await planningApi.validatePlan(trip);
          const current = state.trips.find((t) => t.id === trip.id);
          if (epoch !== authEpoch || !current || JSON.stringify(routeSnapshot(current)) !== base) throw new Error('Lịch hoặc tài khoản đã thay đổi. Hãy tính lại với phiên bản mới.');
          current.planning = updated.planning;
          persist(); render(); toast('Đã tính lại tuyến và kiểm tra giới hạn.');
        } catch (error) { toast(error.message); }
        finally { planningBusy = false; if (control.isConnected) control.disabled = false; }
        break;
      }
      case 'menu': { const nav = root.querySelector('.main-nav'); const open = nav.classList.toggle('open'); control.setAttribute('aria-expanded', String(open)); break; }
      case 'close-dialog': closeModal(); break;
      case 'account': if (state.user) modal(`Chào ${state.user.name}`, `<p>${esc(state.user.email)}</p><p>Yêu thích và chuyến đi được lưu riêng trong tài khoản của bạn.</p>${link('Chuyến của tôi', '/trips', 'route', 'primary')}${button('Đăng xuất', 'logout', 'logout', 'outline')}`); break;
      case 'logout': try { await saveQueue; await accounts.logout(); authEpoch++; pendingSaves = 0; syncError = false; state = loadState(storage); closeModal(); navigate('/explore'); toast('Đã đăng xuất.'); } catch (error) { toast(error.message); } break;
      case 'favorite': state.favorites = state.favorites.includes(id) ? state.favorites.filter((value) => value !== id) : [...state.favorites, id]; persist(); render(); toast(state.favorites.includes(id) ? 'Đã lưu vào những nơi muốn đến.' : 'Đã bỏ lưu địa điểm.'); break;
      case 'category': ui.category = control.dataset.category; if (location.hash.includes('?')) history.replaceState(null, '', '#/explore'); render(); break;
      case 'explore-map': ui.exploreMap = !ui.exploreMap; render(); break;
      case 'reset-filters': Object.assign(ui, { query: '', category: 'Tất cả', area: 'Tất cả', free: false, meal: '', maxBudget: '', vegetarian: false }); history.replaceState(null, '', '#/explore'); render(); break;
      case 'open-sample': if (!state.trips.some((item) => item.id === DEMO_TRIP.id)) { state.trips.push(clone(DEMO_TRIP)); persist(); } ui.day = 0; navigate(`/trips/${DEMO_TRIP.id}/itinerary`); break;
      case 'add-place': showAddPlace(id); break;
      case 'add-itinerary-place': showAddPlace(); break;
      case 'fill-trip-prompt': {
        const input = root.querySelector('#trip-prompt');
        if (input && !planningBusy) { input.value = control.dataset.prompt; ui.lastPrompt = input.value; input.focus(); }
        break;
      }
      case 'day': ui.day = Number(control.dataset.day); ui.selected = null; ui.proposal = null; ui.itineraryView = 'timeline'; render(); break;
      case 'trip-tab': ui.itineraryView = control.dataset.tab; render(); break;
      case 'select-stop': selectStop(id); break;
      case 'progress': if (stop) { stop.status = { pending: 'arrived', arrived: 'done', done: 'pending' }[stop.status]; stop.confirmedAt = new Date().toISOString(); persist(); render(); } break;
      case 'lock-stop': if (stop) { stop.locked = !stop.locked; ui.proposal = null; persist(); render(); } break;
      case 'skip-stop': if (stop && !stop.locked && stop.status !== 'done') { stop.status = 'skipped'; ui.proposal = null; persist(); render(); } break;
      case 'restore-stop': if (stop) { stop.status = 'pending'; ui.proposal = null; persist(); render(); } break;
      case 'move-stop': if (stop && !stop.locked) { const list = trip.days[ui.day].stops, index = list.indexOf(stop), target = index + Number(control.dataset.direction); if (list[target] && !list[target].locked) { [list[index], list[target]] = [list[target], list[index]]; ui.proposal = null; persist(); render(); } } break;
      case 'journey': if (trip) { trip.status = trip.status === 'active' ? 'paused' : 'active'; persist(); render(); toast(trip.status === 'active' ? 'Hành trình bắt đầu. Chúc bạn có một ngày thật vui!' : 'Đã tạm dừng hành trình.'); } break;
      case 'finish-trip': if (trip) { trip.status = 'completed'; persist(); render(); toast('Đã lưu trạng thái hoàn thành chuyến đi.'); } break;
      case 'trip-limits': if (trip) modal('Giới hạn & ngân sách', `<form data-form="limits"><label class="field">Km tối đa ngày ${ui.day + 1}<input type="number" name="dayKm" min="0.1" max="300" step="0.1" required value="${trip.days[ui.day].limitKm ?? trip.dailyKm}" /></label><label class="field">Km tối đa toàn chuyến<input type="number" name="totalKm" min="0.1" max="2100" step="0.1" required value="${trip.totalKm}" /></label><label class="field">Ngân sách cả nhóm (đ)<input type="number" name="budget" min="10000" max="100000000" required value="${trip.budget}" /></label><p class="form-error" data-error role="alert"></p><button type="submit" class="btn primary full">Lưu và kiểm tra lịch</button></form>`); break;
      case 'save-trip': persist(); await saveQueue; if (!syncError) toast(state.user ? 'Đã lưu lịch trình vào tài khoản.' : 'Lịch trình đã lưu trên thiết bị; đăng nhập để lưu vào tài khoản.'); break;
      case 'fit-cluster': map?.fitCluster(); break;
      case 'fit-areas': map?.fitAreas(); break;
      case 'fit-map': map?.fit(); break;
      case 'assistant': ui.assistant = !ui.assistant; ui.proposal = null; render(); scrollAssistant(); break;
      case 'assistant-prompt': await propose(control.dataset.prompt); break;
      case 'preview-ai-option': { const option=ui.aiOptions.find((o) => o.index===Number(control.dataset.index)); if (!option || !trip) break; if (option.baseProgress!==JSON.stringify(trip.days) || option.baseRoute!==JSON.stringify(routeSnapshot(trip))) { toast('Lịch đã thay đổi, hãy yêu cầu phương án mới.'); break; } modal(`Phương án ${option.index} · lịch & tuyến`,optionItinerary(option,catalog())); const day=option.proposal.planning.summary.days[option.dayIndex]; const preview=createTravelMap(root.querySelector('[data-option-map]'),{places:day.stops.map((s) => catalog().find((p) => p.id===s.placeId)),route:true,origin:trip.origin,destination:trip.destination,segments:day.legs,cluster:day.cluster}); root.querySelector('dialog').addEventListener('close',() => preview.destroy(),{once:true}); break; }
      case 'choose-ai-option': { const option = ui.aiOptions.find((o) => o.index === Number(control.dataset.index)); if (!option || !trip) break; if (option.baseProgress !== JSON.stringify(trip.days) || option.baseRoute !== JSON.stringify(routeSnapshot(trip))) { ui.aiOptions=[]; ui.aiChoices=[]; toast('Lịch đã thay đổi, hãy yêu cầu phương án mới.'); render(); break; } closeModal(); ui.proposal={trip:option.proposal,baseProgress:option.baseProgress,baseRoute:option.baseRoute,description:option.description,kind:'ai'}; render(); scrollAssistant(); break; }
      case 'discard-proposal': ui.proposal = null; ui.aiOptions=[]; ui.aiChoices=[]; render(); break;
      case 'apply-proposal': if (trip && ui.proposal) {
        if (ui.proposal.baseProgress && ui.proposal.baseProgress !== JSON.stringify(trip.days) || ui.proposal.baseRoute && ui.proposal.baseRoute !== JSON.stringify(routeSnapshot(trip))) {
          toast('Lịch đã thay đổi. Hãy yêu cầu đề xuất mới.'); ui.proposal = null; break;
        }
        const grouping = ui.proposal.kind === 'grouping', distance = ui.proposal.kind === 'distance';
        state.trips = state.trips.map((item) => item.id === trip.id ? ui.proposal.trip : item);
        ui.proposal = null; ui.aiOptions=[]; ui.aiChoices=[]; persist(); render(); toast(distance ? 'Đã cập nhật thứ tự và tuyến tối ưu.' : grouping ? 'Đã gom địa điểm theo ngày và cập nhật tuyến.' : 'Đã áp dụng đề xuất đã kiểm tra.');
      } break;
      case 'rename-trip': if (trip) modal('Một cái tên cho hành trình', `<form data-form="rename"><label class="field">Tên chuyến<input name="name" required maxlength="100" value="${esc(trip.name)}" /></label><button type="submit" class="btn primary full">Lưu tên chuyến</button></form>`); break;
      case 'export-trip': if (trip) { const url = URL.createObjectURL(new Blob([JSON.stringify(trip, null, 2)], { type: 'application/json' })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'saigon-stories-trip.json'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); toast('Đã xuất lịch trình JSON.'); } break;
      case 'trip-filter': ui.tripFilter = control.dataset.filter; render(); break;
      case 'copy-trip': { const source = state.trips.find((item) => item.id === control.dataset.trip); if (source) { const next = clone(source); next.id = `trip-${crypto.randomUUID()}`; next.name += ' (bản sao)'; next.status = 'planned'; next.days.forEach((day) => day.stops.forEach((item) => { item.status = 'pending'; delete item.confirmedAt; })); state.trips.unshift(next); persist(); render(); toast('Đã tạo bản sao chuyến đi.'); } break; }
      case 'delete-trip': modal('Xóa chuyến trên thiết bị?', `<p>Chuyến này sẽ bị xóa khỏi bản trải nghiệm trong trình duyệt.</p>${button('Giữ lại', 'close-dialog', '', 'outline')}${button('Xóa chuyến', 'confirm-delete', 'trash', 'danger', `data-trip="${control.dataset.trip}"`)}`); break;
      case 'confirm-delete': localWrite('history.'+control.dataset.trip,[]); state.trips = state.trips.filter((item) => item.id !== control.dataset.trip); persist(); closeModal(); render(); toast('Đã xóa chuyến trên thiết bị.'); break;
      case 'admin-tab': ui.adminTab = control.dataset.tab; render(); break;
      case 'toggle-place': state.hiddenPlaces = state.hiddenPlaces.includes(id) ? state.hiddenPlaces.filter((value) => value !== id) : [...state.hiddenPlaces, id]; persist(); render(); toast('Đã cập nhật hiển thị địa điểm mẫu.'); break;
      case 'new-place': placeEditor(); break;
      case 'edit-place': placeEditor(id); break;
    }
  });
  function readDraft(form) {
    const data = new FormData(form);
    const activityPreferences = readActivityPreferences(data);
    return { expenses:tools.readExpenses(data), name: String(data.get('name') || '').trim(), startDate: data.get('startDate'), dayCount: Number(data.get('dayCount')), dailyKm: Number(data.get('dailyKm')), totalKm: Number(data.get('totalKm')), budget: Number(data.get('budget')), travelers: Number(data.get('travelers')), startTime: data.get('startTime'), endTime: data.get('endTime'), modes: data.getAll('modes'), interests: data.getAll('interests'), notes: data.get('notes'), clusterRadiusKm: Number(data.get('clusterRadiusKm')), origin: { name: String(data.get('originName') || '').trim(), lat: Number(data.get('originLat')), lng: Number(data.get('originLng')) }, destination: data.has('separateEnd') ? { name: String(data.get('destinationName') || 'Điểm kết thúc'), lat: Number(data.get('destinationLat')), lng: Number(data.get('destinationLng')) } : null, allowUnknownPrices: data.has('allowUnknownPrices'), requiredPlaceIds: [...new Set([...data.getAll('requiredPlaceIds'), ...activityPreferences.map((p) => p.placeId)])], activityPreferences, regionPolicy:data.get('regionPolicy'), experienceMode:data.get('experienceMode'), pace:data.get('pace'), dayRhythm:readRhythm(data) };
  }
  root.addEventListener('change', async (event) => {
    const target = event.target;
    await sessionReady;
    if (target.name === 'hotel') {
      const selected=places().find(p=>p.isStay && p.id===target.value);
      const nightly=target.form.elements.namedItem('roomPerNight');
      nightly.value=selected?.nightlyEstimate ? selected.nightlyEstimate*Math.ceil(tripNow().travelers/2) : tripNow().expenses?.roomPerNight || 0;
    }
    if (target.name === 'separateEnd') target.closest('form').querySelector('[data-end-fields]').hidden = !target.checked;
    if (target.closest('[data-form="build"]')) {
      const fromId = route().params.get('from');
      const previous = variationDraft(fromId);
      let auto = previous?.mealDefaultsApplied ?? (previous?.dayRhythm == null);
      if (/^(meal|rest|evening|rhythm)/.test(target.name)) auto = false;
      const draft = readDraft(target.closest('form'));
      if (auto && ['startTime','endTime'].includes(target.name)) draft.dayRhythm=defaultRhythm(draft);
      state.draft = { ...draft, fromTripId: fromId, mealSetupVersion: 1, mealDefaultsApplied: auto };
      persist();
      if (auto && ['startTime','endTime'].includes(target.name)) render();
    }
    if (target.dataset.change === 'free') { ui.free = target.checked; render(); }
    if (target.dataset.change === 'stop-mode') { const stop = tripNow()?.days[ui.day].stops.find((item) => item.id === target.dataset.stop); if (stop) { stop.mode = target.value; ui.proposal = null; persist(); render(); } }
    if (target.dataset.change === 'add-trip') { const trip = state.trips.find((item) => item.id === target.value); target.closest('form').querySelector('[name="day"]').innerHTML = trip.days.map((_, index) => `<option value="${index}">Ngày ${index + 1}</option>`).join(''); }
  });
  root.addEventListener('submit', async (event) => {
    const form = event.target.closest('[data-form]'); if (!form) return;
    event.preventDefault(); const data = new FormData(form);
    await sessionReady;
    try {
      switch (form.dataset.form) {
        case 'profile': {
          const interests=data.getAll('interests');
          const settings={pace:data.get('pace'), expenses:tools.readExpenses(data), ...(interests.length?{interests}:{})};
          if(localWrite('profile',settings)) {closeModal();render();toast('Đã lưu sở thích trên trình duyệt.');}
          break;
        }
        case 'transit':
        case 'costs':
        case 'delay': {
          const trip=tripNow(), kind=form.dataset.form, i=ui.day;
          if (!trip || planningBusy) break;
          const copy=clone(trip), epoch=authEpoch, baseProgress=JSON.stringify(trip.days), baseRoute=JSON.stringify(routeSnapshot(trip));
          if (kind==='transit') {
            const before=copy.days[i].transit||[];
            const next=tools.readTransit(data,copy.days[i]);
            const active=copy.days[i].stops.filter(s=>s.status!=='skipped');
            for (const s of active.filter(s=>s.status!=='pending')) {
              if(JSON.stringify(before.find(l=>l.end===s.placeId))!==JSON.stringify(next.find(l=>l.end===s.placeId))) throw new Error('Giữ nguyên chặng đã đi.');
            }
            copy.days[i].transit=next;
          }
          if (kind==='costs') {
            copy.expenses=tools.readExpenses(data); copy.budget=Number(data.get('budget'));
            const hotel=places().find(p=>p.id===data.get('hotel') && p.isStay);
            if(hotel) {
              if(trip.days.some(d=>d.stops.some(s=>['arrived','done'].includes(s.status)))) throw new Error('Chỉ đổi nơi xuất phát khi chưa đến điểm nào.');
              if(copy.days.some(d=>d.transit?.length)) throw new Error('Hãy gỡ chặng buýt/metro trước khi đổi khách sạn.');
              copy.origin={name:hotel.name,lat:hotel.lat,lng:hotel.lng};
            }
          }
          const submit=form.querySelector('[type=submit]');
          planningBusy=submit.disabled=true;
          form.querySelector('[data-error]').textContent='Đang kiểm tra tuyến…';
          try {
            const updated=kind==='delay'?await planningApi.adjustDelay(copy,i,Number(data.get('minutes')),data.has('allowSkip')):await planningApi.validatePlan(copy);
            if(!form.isConnected || epoch!==authEpoch || trip!==tripNow()) break;
            ui.proposal={kind,trip:updated,baseProgress,baseRoute};
            const report=updated.planning.delay;
            modal('Xem trước thay đổi',`<div class="compare-option">${report?`<b>Ngày ${i+1} · trễ thêm ${report.minutes} phút</b><p>${report.skipped?'Đề xuất bỏ '+esc(report.skipped):'Giữ toàn bộ điểm.'} Giờ về ${daySummary(trip,i,catalog()).returnArrival || 'chưa biết'} → ${updated.planning.summary.days[i].returnArrival}</p>`:`<p>Xuất phát từ ${esc(updated.origin.name)} · Ngân sách ${money(updated.budget)}</p>`}${tools.preview(updated,catalog(),qualityOf(trip)?.total)}</div>${button('Áp dụng thay đổi','apply-proposal','','primary full')}`);
          } finally { planningBusy=false; submit.disabled=false; }
          break;
        }
        case 'optimize-distance': {
          const trip = tripNow(); if (!trip || planningBusy) break;
          const epoch = authEpoch, baseProgress = JSON.stringify(trip.days), baseRoute = JSON.stringify(routeSnapshot(trip));
          const submit = form.querySelector('[type="submit"]');
          planningBusy = true; submit.disabled = true; submit.textContent = 'Đang tìm và kiểm tra tuyến…';
          form.querySelector('[data-error]').textContent = '';
          try {
            const updated = await planningApi.optimizePlan(trip, { dayIndex: data.get('dayIndex') === 'all' ? null : Number(data.get('dayIndex')), keepModes: data.has('keepModes') });
            if (!form.isConnected) break;
            if (epoch !== authEpoch || tripNow()?.id !== trip.id || baseProgress !== JSON.stringify(tripNow().days) || baseRoute !== JSON.stringify(routeSnapshot(tripNow()))) throw new Error('Lịch đã thay đổi. Hãy tính phương án mới.');
            ui.proposal = { trip: updated, baseProgress, baseRoute, kind: 'distance' };
            const report = updated.planning.optimization, summary = updated.planning.summary;
            const headline = report.beforeKm == null ? 'Đã tìm được thứ tự thỏa các giới hạn' : report.savedKm > .001 ? `Giảm ${report.savedKm.toFixed(2)} km` : report.reason === 'kept_original_after_route_check' ? 'Giữ tuyến hiện tại sau khi kiểm tra thực tế' : 'Thứ tự hiện tại đã phù hợp với các tuyến được xét';
            modal('Xem trước tuyến tối ưu', `<div class="grouping-preview optimization-preview"><h3>${esc(headline)}</h3>${scoreLine(updated,report.beforeScore)}<p>${report.beforeKm == null ? 'Lịch cũ chưa qua được kiểm tra nên chưa có số km trước hợp lệ.' : `Trước: ${report.beforeKm.toFixed(2)} km → Sau: ${report.afterKm.toFixed(2)} km, theo tuyến vừa kiểm tra.`}</p>${updated.days.map((day, i) => `<section class="grouping-day"><strong>Ngày ${i+1} · ${summary.days[i].km.toFixed(2)} km cả ngày</strong><ol>${day.stops.filter((s) => s.status !== 'skipped').map((s, position) => `<li>${esc(catalog().find((p) => p.id === s.placeId)?.name || s.placeId)}${s.locked ? ' · đã khóa' : ''}<small>Thứ tự cũ ${report.beforePlaceIds[i].indexOf(s.placeId)+1} → ${position+1} · ${s.mode === 'walking' ? 'Đi bộ' : 'Taxi'}</small></li>`).join('') || '<li>Chưa xếp hoạt động</li>'}</ol></section>`).join('')}<p>Chưa thay đổi chuyến đã lưu. ${esc(report.notice)}</p>${button('Áp dụng tuyến tối ưu', 'apply-proposal', 'check', 'primary full')}${button('Giữ lịch hiện tại', 'close-dialog', '', 'outline full')}</div>`);
          } finally { planningBusy = false; if (submit.isConnected) { submit.disabled = false; submit.textContent = 'Tìm thứ tự ít km nhất'; } }
          break;
        }
        case 'regroup': {
          const trip = tripNow(); if (!trip || planningBusy) break;
          const epoch = authEpoch, baseProgress = JSON.stringify(trip.days), baseRoute = JSON.stringify(routeSnapshot(trip));
          const submit = form.querySelector('[type="submit"]');
          planningBusy = true; submit.disabled = true; submit.textContent = 'Đang chia nhóm và tính tuyến…';
          form.querySelector('[data-error]').textContent = '';
          try {
            const updated = await planningApi.regroupPlan(trip, Number(data.get('clusterRadiusKm')));
            if (!form.isConnected) break;
            if (epoch !== authEpoch || tripNow()?.id !== trip.id || baseProgress !== JSON.stringify(tripNow().days) || baseRoute !== JSON.stringify(routeSnapshot(tripNow()))) throw new Error('Lịch đã thay đổi. Hãy tính phương án mới.');
            ui.proposal = { trip: updated, baseProgress, baseRoute, kind: 'grouping' };
            const oldSummary = tripSummary(trip, catalog()), next = updated.planning.summary;
            modal('Xem trước cách chia ngày', `<div class="grouping-preview">${scoreLine(updated,qualityOf(trip)?.total)}<p>Trước (${currentPlanning(trip) ? 'OSRM' : 'minh họa'}): ${oldSummary.km.toFixed(1)} km · Sau (OSRM): ${next.km.toFixed(1)} km. Chưa thay đổi chuyến đã lưu.</p>${updated.days.map((day, i) => `<section class="grouping-day"><strong>Ngày ${i+1} · nhóm ${updated.clusterRadiusKm} km · ${next.days[i].km.toFixed(1)} km cả ngày</strong><ul>${day.stops.filter((s) => s.status !== 'skipped').map((s) => `<li>${esc(catalog().find((p) => p.id === s.placeId)?.name || s.placeId)}${s.locked ? ' · đã khóa' : ''}${trip.days.findIndex((d) => d.stops.some((old) => old.id === s.id)) !== i ? `<small>Chuyển từ ngày ${trip.days.findIndex((d) => d.stops.some((old) => old.id === s.id)) + 1}</small>` : ''}</li>`).join('') || '<li>Chưa xếp hoạt động</li>'}</ul></section>`).join('')}<p>Giữ toàn bộ điểm đang xếp và kiểm tra lại tuyến cuối. Giờ, giá và cổng vào vẫn cần xác minh theo nguồn.</p>${button('Áp dụng cách chia ngày', 'apply-proposal', 'check', 'primary full')}${button('Giữ lịch hiện tại', 'close-dialog', '', 'outline full')}</div>`);
          } finally { planningBusy = false; if (submit.isConnected) { submit.disabled = false; submit.textContent = 'Tính phương án chia ngày'; } }
          break;
        }
        case 'explore': ui.query = String(data.get('query')); ui.area = String(data.get('area')); ui.meal=String(data.get('meal') || ''); ui.maxBudget=String(data.get('maxBudget') || ''); ui.vegetarian=data.has('vegetarian'); render(); break;
        case 'interpret': {
          if (planningBusy) break;
          const prompt = String(data.get('prompt') || '').trim();
          const feedback = form.querySelector('[data-ai-feedback]');
          if (!prompt) { feedback.textContent = 'Hãy mô tả chuyến đi của bạn.'; break; }
          const epoch = authEpoch, initialHash = location.hash;
          const current = () => epoch === authEpoch && location.hash === initialHash;
          const defaults = tripDefaults(), saved = promptDraft();
          const draft = { ...defaults, ...Object.fromEntries(Object.keys(defaults).filter((key) => Object.hasOwn(saved, key)).map((key) => [key, saved[key]])) };
          const submit = form.querySelector('[type="submit"]'), textarea = form.querySelector('textarea');
          ui.lastPrompt = prompt;
          planningBusy = submit.disabled = textarea.readOnly = true;
          form.querySelector('[value="compare"]').disabled = true;
          form.setAttribute('aria-busy', 'true');
          const updateFeedback = (message) => {
            if (!current()) return;
            ui.interpretFeedback = message;
            const target = root.querySelector('[data-ai-feedback]');
            if (target) target.textContent = message;
          };
          updateFeedback('Đang đọc yêu cầu…');
          try {
            const interpretation = await ai.interpret(prompt, draft);
            if (!current()) break;
            if (interpretation.questions?.length) {
              updateFeedback(interpretation.questions.join(' '));
              break;
            }
            const request = { ...draft, ...interpretation.fields, ...(interpretation.origin ? { origin: interpretation.origin } : {}) };
            if (draft.expenses && interpretation.fields.expenses) {
              request.expenses = { ...draft.expenses, ...interpretation.fields.expenses };
            }
            request.dayRhythm = interpretation.skipRhythm ? null : request.dayRhythm ?? defaultRhythm(request);
            updateFeedback('Đang tính đường đi và xếp lịch…');
            const comparing = event.submitter?.value === 'compare';
            const started = Date.now();
            const ticker = setInterval(() => updateFeedback(`${comparing ? 'Đang so sánh các phương án' : 'Đang xếp lịch và kiểm tra tuyến'} · ${Math.floor((Date.now()-started)/1000)} giây`),1000);
            let trip;
            try {
              if (comparing) {
                const choices = await planningApi.comparePlans(request);
                if (current()) {
                  compareOptions = choices;
                  updateFeedback('Chọn một phương án để lưu lịch.');
                  modal('So sánh lịch trình',tools.comparison(choices,catalog()));
                }
                break;
              }
              trip = await planningApi.generatePlan(request);
            } finally { clearInterval(ticker); }
            if (!current()) break;
            state.trips.unshift(trip);
            state.draft = null;
            persist();
            ui.day = 0;
            ui.itineraryView = 'timeline';
            ui.lastPrompt = ui.interpretFeedback = '';
            navigate(`/trips/${trip.id}/itinerary`);
          } catch (error) {
            updateFeedback(error.message);
          } finally {
            planningBusy = false;
            submit.disabled = textarea.readOnly = false;
            form.querySelector('[value="compare"]').disabled = false;
            form.removeAttribute('aria-busy');
            if (current() && !form.isConnected) render();
            if (current() && form.isConnected) textarea.focus();
          }
          break;
        }
        case 'build': {
          if (planningBusy) break;
          const submit = form.querySelector('[type="submit"]'), epoch = authEpoch;
          const draft = readDraft(form), originalPath = route().path;
          planningBusy = true; submit.disabled = true; submit.textContent = 'Đang tính tuyến và xếp lịch…';
          form.querySelectorAll('input,select,textarea').forEach((control) => { control.disabled = true; });
          form.setAttribute('aria-busy', 'true'); form.querySelector('[data-error]').textContent = '';
          form.querySelector('[data-plan-status]').textContent = 'Đang lấy tuyến thực tế và kiểm tra giờ mở cửa, giới hạn km. Bạn có thể chờ tối đa 90 giây.';
          try {
            const trip = await planningApi.generatePlan(draft);
            if (epoch !== authEpoch) throw new Error('Tài khoản đã thay đổi. Hãy tạo lại lịch.');
            state.trips.unshift(trip); state.draft = null; persist(); ui.day = 0; ui.itineraryView = 'timeline';
            if (route().path === originalPath) navigate(`/trips/${trip.id}/itinerary`);
            else toast('Đã tạo lịch. Bạn có thể mở trong Chuyến của tôi.');
          } finally {
            planningBusy = false;
            if (submit.isConnected) { form.querySelectorAll('input,select,textarea').forEach((control) => { control.disabled = false; }); submit.disabled = false; submit.textContent = 'Tạo lịch trình'; form.removeAttribute('aria-busy'); form.querySelector('[data-plan-status]').textContent = 'Lịch cũ vẫn được giữ. Bạn có thể điều chỉnh form và thử lại.'; }
          }
          break;
        }
        case 'add-stop': {
          const trip = state.trips.find((item) => item.id === data.get('tripId')); const dayIndex = Number(data.get('day')); const day = trip?.days[dayIndex];
          if (!day) throw new Error('Chọn chuyến và ngày hợp lệ.');
          const place = places().find((item) => item.id === data.get('placeId'));
          if (!canAddToItinerary(place)) throw new Error('Chọn một địa điểm tham quan hợp lệ.');
          if (!hasCoordinates(place)) throw new Error('Tọa độ địa điểm này đang được đối chiếu. Bạn có thể lưu yêu thích trước khi thêm vào tuyến.');
          if (day.stops.some((stop) => stop.placeId === data.get('placeId'))) throw new Error('Địa điểm đã có trong ngày này.');
          const stop = { id: crypto.randomUUID(), placeId: data.get('placeId'), mode: trip.modes[0], status: 'pending', locked: false };
          day.stops.push(stop); const summary = tripSummary(trip, catalog()); if (summary.violations.length) { day.stops.pop(); throw new Error(summary.violations.join(' ')); }
          ui.proposal = null; persist(); closeModal(); ui.day = dayIndex; navigate(`/trips/${trip.id}/itinerary`); toast('Đã thêm địa điểm vào lịch trình.'); break;
        }
        case 'assistant': await propose(String(data.get('message'))); break;
        case 'limits': { const trip = tripNow(); const dayKm = Number(data.get('dayKm')), totalKm = Number(data.get('totalKm')), budget = Number(data.get('budget')); if (![dayKm, totalKm, budget].every((value) => Number.isFinite(value) && value > 0)) throw new Error('Các giới hạn phải lớn hơn 0.'); trip.days[ui.day].limitKm = dayKm; trip.totalKm = totalKm; trip.budget = budget; ui.proposal = null; persist(); closeModal(); render(); toast('Đã cập nhật giới hạn và kiểm tra lại lịch.'); break; }
        case 'rename': { tripNow().name = String(data.get('name')).trim(); persist(); closeModal(); render(); toast('Đã đổi tên chuyến.'); break; }
        case 'auth': {
          const email = String(data.get('email')).trim(), password = String(data.get('password'));
          const isRegister = route().path === '/register';
          if (isRegister && password !== String(data.get('confirmPassword'))) throw new Error('Mật khẩu nhập lại chưa khớp.');
          if (isRegister && password.length < 8) throw new Error('Mật khẩu cần ít nhất 8 ký tự.');
          const submit = form.querySelector('[type="submit"]'); submit.disabled = true;
          const epoch = ++authEpoch;
          try {
            const session = isRegister ? await accounts.register({ email, password, name: String(data.get('name')).trim() }) : await accounts.login({ email, password });
            await adoptSession(session, epoch); form.reset(); navigate('/explore'); toast(isRegister ? 'Đã tạo tài khoản. Chào mừng bạn đến với Saigon Stories!' : 'Đăng nhập thành công.');
          } finally { if (submit.isConnected) submit.disabled = false; }
          break;
        }
        case 'place-editor': {
          const existing = getPlaces({ ...state, hiddenPlaces: [] }).find((place) => place.id === form.dataset.id);
          const next = { ...(existing || {}), id: existing?.id || `local-${crypto.randomUUID()}`, name: String(data.get('name')).trim(), category: data.get('category'), area: String(data.get('area')).trim(), lat: Number(data.get('lat')), lng: Number(data.get('lng')), minutes: Number(data.get('minutes')), price: Number(data.get('price')), description: String(data.get('description')).trim(), image: existing?.image || null, tags: existing?.tags || ['Địa điểm mới'], hours: existing?.hours || 'Chưa xác minh', address: existing?.address || 'TP.HCM', color: existing?.color || '#ee735d' };
          state.customPlaces = state.customPlaces.filter((place) => place.id !== next.id); state.customPlaces.push(next); persist(); closeModal(); render(); toast('Đã lưu địa điểm minh họa.'); break;
        }
        case 'import': {
          const values = JSON.parse(String(data.get('json')));
          if (!Array.isArray(values) || !values.length || values.length > 50) throw new Error('Cần một mảng từ 1 đến 50 địa điểm.');
          const imported = values.map((value, index) => {
            if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 120 || !CATEGORIES.slice(1).includes(value.category) || typeof value.area !== 'string' || !value.area.trim() || value.area.length > 60 || !Number.isFinite(value.lat) || value.lat < 10.3 || value.lat > 11.2 || !Number.isFinite(value.lng) || value.lng < 106.3 || value.lng > 107.2 || !Number.isFinite(value.minutes) || value.minutes < 5 || value.minutes > 480 || !Number.isFinite(value.price) || value.price < 0 || value.price > 10000000) throw new Error(`Dòng ${index + 1}: kiểm tra tên, loại, khu vực, tọa độ TP.HCM, minutes (5–480) và price (0–10 triệu). Chưa lưu dòng nào.`);
            return { id: `local-${crypto.randomUUID()}`, name: value.name.trim(), category: value.category, area: value.area.trim(), lat: value.lat, lng: value.lng, minutes: value.minutes, price: value.price, description: typeof value.description === 'string' ? value.description.slice(0, 600) : 'Địa điểm nhập để kiểm tra giao diện.', image: null, images: [], tags: ['Chưa xác minh'], hours: 'Chưa xác minh', address: 'TP.HCM', color: '#ee735d' };
          });
          state.customPlaces.push(...imported); persist(); ui.adminTab = 'places'; render(); toast(`Đã nhập ${imported.length} địa điểm mẫu.`); break;
        }
      }
    } catch (error) { const target = form.querySelector('[data-error]'); if (target) target.textContent = error instanceof SyntaxError ? 'JSON chưa hợp lệ. Kiểm tra dấu ngoặc và dấu phẩy.' : error.message; else toast(error.message); }
  });
  window.addEventListener('hashchange', () => { ui.proposal = null; ui.selected = null; render(); window.scrollTo(0, 0); root.querySelector('main')?.focus({ preventScroll: true }); });
  render();
  sessionReady = restoreSession();
  ai.status().then((status) => { ui.aiStatus = status; root.querySelectorAll('[data-ai-model]').forEach((label) => { label.textContent = status.configured ? status.model : 'AI chưa cấu hình'; }); }).catch(() => {});
  return { destroy() { map?.destroy(); clearTimeout(toastTimer); } };
}
