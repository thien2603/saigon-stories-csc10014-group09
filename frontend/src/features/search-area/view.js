import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import { APP_CONFIG } from '../../core/config.js';
import { GOOGLE_MAPS_AUTH_FAILURE } from '../../core/google-maps.js';
import { DEMO_CENTER, isValidPoint, validateSearchArea } from '../../core/geo.js';
import { formatVnd } from '../../core/dom.js';
import { mapsSearchUrl, providerAttribution, OSM_ATTRIBUTION } from '../../core/place-source.js';
import { requestUserLocation } from './geolocation.js';

const OPENING_LABELS = { open: 'Đang mở (mẫu)', closed: 'Đang đóng (mẫu)', unknown: 'Chưa rõ giờ mở cửa' };

function formTemplate(hasMap, provider) {
  const demo = provider === 'demo';
  const osm = provider === 'osm';
  const radius = osm ? 1 : 5;
  const maxRadius = osm ? 5 : 8;
  const note = {
    demo: '<strong>Chế độ minh họa</strong><p>Danh sách, tọa độ quán và giá là dữ liệu mẫu.</p>',
    osm: `<strong>Quán từ OpenStreetMap</strong><p>Kết quả gồm các quán có tên đã được ghi nhận trong vùng tìm. ${OSM_ATTRIBUTION}</p>`,
    google: '<strong class="google-maps-attribution" translate="no">Google Maps</strong><p>Google trả về tối đa 20 quán cho mỗi lượt tìm. Hãy phóng to rồi tìm lại để khám phá từng vùng nhỏ hơn.</p>',
  }[provider];
  return `<div class="search-area-heading"><div><p class="search-area-kicker">Khám phá quanh bạn</p><h2>Hôm nay ăn gì?</h2></div><button type="button" class="search-area-text" data-action="reset">Đặt lại</button></div>
    <form class="search-area-form" data-role="search-form" novalidate>
      <label class="search-area-field search-area-wide"><span>Món ăn, tên hoặc loại quán <small>(tùy chọn)</small></span><input name="query" type="search" maxlength="100" placeholder="Bún bò, cơm tấm, cà phê…"></label>
      ${osm ? `<div class="search-area-categories search-area-wide" role="group" aria-label="Tìm nhanh theo loại quán">
        <button type="button" data-category="" aria-pressed="true">Tất cả</button>
        <button type="button" data-category="Nhà hàng" aria-pressed="false"><span aria-hidden="true">♨</span> Nhà hàng</button>
        <button type="button" data-category="Cà phê" aria-pressed="false"><span aria-hidden="true">☕</span> Cà phê</button>
        <button type="button" data-category="Đồ ăn nhanh" aria-pressed="false">Đồ ăn nhanh</button>
      </div>` : ''}
      <div class="search-area-wide search-area-location-actions"><button type="button" class="search-area-outline" data-action="locate">◎ Dùng vị trí của tôi</button><button type="button" class="search-area-text" data-action="demo-center">Về ${demo ? 'vùng mẫu ' : ''}TP.HCM</button></div>
      <p class="search-area-hint search-area-wide" data-role="location-status" role="status">${hasMap ? 'Chọn vị trí của bạn hoặc bấm vào bản đồ để tìm quanh một điểm.' : 'Chọn vị trí của bạn hoặc chuyển sang bản đồ để chọn điểm tìm.'}</p>
      <label class="search-area-field search-area-wide" data-role="radius-field"><span>Tìm trong bán kính <output data-role="radius-output">${radius} km</output></span><input name="radiusKm" type="range" aria-label="Bán kính tìm quán" min="0.2" max="${maxRadius}" step="0.2" value="${radius}"><span class="search-area-scale"><small>0,2 km</small><small>${maxRadius} km</small></span></label>
      <details class="search-area-coordinates search-area-wide"><summary>Chọn vùng & tọa độ</summary><div>
      <label class="search-area-field search-area-wide"><span>Cách chọn vùng</span><select name="mode"><option value="circle">Bán kính quanh tâm đã chọn</option><option value="bbox">${hasMap ? 'Khung bản đồ đang hiển thị' : 'Khung đã chọn trên bản đồ'}</option></select></label>
      <label class="search-area-field"><span>Vĩ độ tâm tìm <small>(bắt buộc)</small></span><input name="latitude" type="number" step="any" min="-85" max="85" required value="${DEMO_CENTER.lat}" aria-describedby="search-area-error"></label>
      <label class="search-area-field"><span>Kinh độ tâm tìm <small>(bắt buộc)</small></span><input name="longitude" type="number" step="any" min="-180" max="180" required value="${DEMO_CENTER.lng}" aria-describedby="search-area-error"></label>
      </div></details>
      ${demo ? `<label class="search-area-field"><span>Khu vực mẫu</span><select name="area"><option value="all">Tất cả khu vực</option><option value="Quận 1">Quận 1</option><option value="Quận 3">Quận 3</option><option value="Bình Thạnh">Bình Thạnh</option></select></label>
      ` : ''}
      ${provider === 'google' ? '' : `<label class="search-area-field search-area-wide"><span>Ngân sách/người (đ) <small>(tùy chọn)</small></span><input name="budgetPerPerson" type="number" min="0" max="10000000" step="1000" ${demo ? 'required value="150000"' : 'placeholder="Không giới hạn"'}></label>`}
      <label class="search-area-field"><span>Rating tối thiểu</span><select name="minRating"><option value="0">Không giới hạn</option><option value="3">3 sao</option><option value="4">4 sao</option><option value="4.5">4,5 sao</option></select></label>
      <label class="search-area-field"><span>Sắp xếp</span><select name="sortBy"><option value="recommended">Đề xuất phù hợp</option><option value="distance">Gần tâm nhất</option><option value="rating">Rating cao nhất</option></select></label>
      <label class="search-area-check search-area-wide"><input type="checkbox" name="openNow"><span>Chỉ quán đang mở cửa ${demo ? '<small>(theo dữ liệu mẫu)</small>' : ''}</span></label>
      ${osm ? '<p class="search-area-hint search-area-wide">Rating từ người dùng ứng dụng. Giá, menu và lịch mở cửa chưa xác minh được ghi rõ trong kết quả.</p>' : ''}
      <p id="search-area-error" class="search-area-notice search-area-notice--error search-area-wide" role="alert" hidden></p>
      ${hasMap ? '' : '<p class="search-area-hint search-area-wide" data-role="draft-status" role="status" hidden></p>'}
      <button type="submit" class="search-area-primary search-area-wide" data-role="submit">Tìm quán phù hợp <span aria-hidden="true">→</span></button>
    </form>
    <details class="search-area-data-note"><summary>Về thông tin quán</summary>${note}${hasMap ? '' : '<a data-role="map-link" target="_blank" rel="noopener noreferrer">Mở Google Maps ↗</a>'}</details>`;
}

export function mountSearchArea(formContainer, mapContainer, options = {}) {
  const provider = options.provider ?? 'demo';
  const google = provider === 'google';
  const osm = provider === 'osm';
  formContainer.innerHTML = formTemplate(Boolean(mapContainer), provider);
  if (mapContainer) mapContainer.innerHTML = `<div class="search-area-map-heading"><div><h2 id="search-area-map-title">Chọn quán trên bản đồ</h2><p class="search-area-hint">${osm ? 'Bấm cụm số để phóng to · Rê qua ghim để xem tên quán' : 'Rê qua ghim để xem tên · Bấm ghim để xem thông tin'}</p></div><span class="search-area-map-label">${google ? 'Google Maps' : 'OpenStreetMap'}</span></div>
    <div class="search-area-map-frame">
      <div class="search-area-map" data-role="map" role="region" aria-labelledby="search-area-map-title"></div>
      <div class="search-area-map-toolbar"><button class="search-area-primary" type="button" data-action="search-viewport" disabled>Tìm trong vùng này</button><button class="search-area-outline search-area-recenter" type="button" data-action="recenter" aria-label="Về vùng đã tìm" title="Về vùng đã tìm">⌖</button></div>
    </div>
    <p class="search-area-notice" data-role="tile-status" role="status">Đang tải bản đồ…</p>
    <p class="search-area-notice search-area-notice--warning" data-role="draft-status" role="status" hidden></p>
    <div class="search-area-legend"><span><i class="search-area-legend__pin"></i> Quán tìm được</span><span><i class="search-area-legend__location"></i> Vị trí của bạn</span><span><i class="search-area-legend__draft"></i> Vùng đang chọn</span><span><i class="search-area-legend__applied"></i> Vùng đã tìm</span></div>
    <div class="search-area-map-footer"><p class="search-area-hint">Kéo bản đồ để khám phá. Bấm khoảng trống để chọn tâm tìm.</p><a data-role="map-link" target="_blank" rel="noopener noreferrer">Mở Google Maps ↗</a></div>
    <button class="search-area-outline" type="button" data-action="retry-map" hidden>Thử tải bản đồ lại</button>`;

  const form = formContainer.querySelector('form');
  const field = (name) => form.elements.namedItem(name);
  const find = (role) => formContainer.querySelector(`[data-role="${role}"]`) || mapContainer?.querySelector(`[data-role="${role}"]`);
  const error = formContainer.querySelector('#search-area-error');
  const gpsButton = formContainer.querySelector('[data-action="locate"]');
  const viewportButton = mapContainer?.querySelector('[data-action="search-viewport"]');
  const retryMapButton = mapContainer?.querySelector('[data-action="retry-map"]');
  const colors = getComputedStyle(formContainer);
  const token = (name) => colors.getPropertyValue(`--color-${name}`).trim();
  const initialDraft = options.initialDraft;
  let center = { ...(initialDraft?.center ?? DEMO_CENTER) };
  let userLocation = initialDraft?.location ?? null;
  let previousViewport = initialDraft?.viewport ?? null;
  let savedBounds = initialDraft?.bounds ?? options.appliedContext?.searchArea.bounds ?? null;
  let dirty = initialDraft?.dirty ?? false;
  let viewportDirty = initialDraft?.viewportDirty ?? false;
  let conditionsDirty = initialDraft?.conditionsDirty ?? (dirty && !viewportDirty);
  for (const [name, value] of Object.entries(initialDraft?.fields ?? {})) {
    const input = field(name);
    if (input) input.value = value;
  }
  if (field('openNow')) field('openNow').checked = initialDraft?.openNow ?? false;
  let gpsGeneration = 0;
  let programmaticMove = false;
  let userViewportChange = false;
  let selectedId = null;
  let busy = false;
  let destroyed = false;
  let tileFailures = 0;
  let fallbackAttempted = false;
  let fallbackLayer = null;
  let fallbackAttribution = null;
  let markers = new Map();
  let googleMap;
  let googleAuthFailed = false;
  let googleRestaurants = [];
  let appliedContext = options.appliedContext;
  const map = mapContainer && !google
    ? L.map(find('map'), { scrollWheelZoom: false, zoomControl: false, zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false, minZoom: 2, maxZoom: 19, maxBounds: [[-85, -Infinity], [85, Infinity]], maxBoundsViscosity: 1 }).setView(previousViewport?.center ?? center, previousViewport?.zoom ?? 13)
    : null;
  const tiles = map && L.tileLayer(APP_CONFIG.mapTileUrl, {
    attribution: APP_CONFIG.mapAttribution, maxZoom: 19, keepBuffer: 0,
  });
  tiles?.on('loading', () => { if (fallbackAttempted) return; tileFailures = 0; find('tile-status').textContent = 'Đang tải bản đồ…'; find('tile-status').hidden = false; });
  tiles?.on('tileerror', () => {
    if (fallbackAttempted) return;
    tileFailures += 1;
    find('tile-status').hidden = false;
    find('tile-status').textContent = 'Một phần bản đồ chưa tải được. Kiểm tra Internet và thử lại; bạn vẫn có thể dùng tọa độ và danh sách quán.';
    retryMapButton.hidden = false;
    if (!fallbackAttempted) enableFallback();
  });
  tiles?.on('load', () => { if (!tileFailures && !fallbackAttempted) { find('tile-status').hidden = true; retryMapButton.hidden = true; } });
  tiles?.addTo(map);
  if (map) L.control.scale({ imperial: false }).addTo(map);
  if (map) L.control.zoom({ position: 'bottomright', zoomInTitle: 'Phóng to', zoomOutTitle: 'Thu nhỏ' }).addTo(map);
  const draftLayer = map && L.layerGroup().addTo(map);
  const appliedLayer = map && L.layerGroup().addTo(map);
  const userLayer = map && L.layerGroup().addTo(map);
  const restaurantLayer = map && (osm
    ? L.markerClusterGroup({
      animate: false,
      maxClusterRadius: 42,
      showCoverageOnHover: false,
      iconCreateFunction(cluster) {
        const count = cluster.getChildCount();
        const label = document.createElement('span');
        label.textContent = count;
        label.title = `${count} quán · bấm để xem`;
        label.setAttribute('role', 'img');
        label.setAttribute('aria-label', `${count} quán, bấm để phóng to`);
        return L.divIcon({ className: 'search-area-cluster', html: label, iconSize: [44, 44] });
      },
    }) : L.layerGroup()).addTo(map);

  async function enableFallback() {
    fallbackAttempted = true;
    retryMapButton.disabled = true;
    find('tile-status').hidden = false;
    find('tile-status').textContent = 'Đang tải nguồn bản đồ dự phòng…';
    try {
      const { addFallbackBasemap, FALLBACK_ATTRIBUTION } = await import('./map-fallback.js');
      if (destroyed) return;
      if (map.hasLayer(tiles)) map.removeLayer(tiles);
      if (fallbackLayer) map.removeLayer(fallbackLayer);
      if (fallbackAttribution) map.attributionControl.removeAttribution(fallbackAttribution);
      fallbackAttribution = FALLBACK_ATTRIBUTION;
      map.attributionControl.addAttribution(fallbackAttribution);
      let hadError = false;
      fallbackLayer = addFallbackBasemap(map, APP_CONFIG.mapFallbackStyle, {
        onReady: () => {
          if (destroyed || hadError) return;
          mapContainer.querySelector('.search-area-map-label').textContent = 'OpenFreeMap · OSM';
          find('tile-status').hidden = true;
          retryMapButton.hidden = true;
        },
        onError: () => {
          hadError = true;
          if (destroyed) return;
          find('tile-status').hidden = false;
          find('tile-status').textContent = 'Chưa tải đủ bản đồ. Kiểm tra Internet rồi thử lại; bạn vẫn có thể dùng tọa độ và danh sách.';
          retryMapButton.hidden = false;
        },
      });
    } catch {
      find('tile-status').textContent = 'Không tải được bản đồ dự phòng. Hãy kiểm tra kết nối hoặc tiếp tục bằng tọa độ và danh sách quán.';
      retryMapButton.hidden = false;
    } finally { retryMapButton.disabled = false; }
  }

  function moveMap(callback) {
    userViewportChange = false;
    programmaticMove = true;
    try { callback(); } finally { programmaticMove = false; }
  }

  function markDirty(viewport = false) {
    dirty = true;
    viewportDirty ||= viewport;
    conditionsDirty ||= !viewport;
    renderDraftStatus();
  }

  function renderDraftStatus() {
    find('draft-status').hidden = !dirty;
    find('draft-status').textContent = mapContainer && viewportDirty
      ? 'Bạn đang xem vùng mới. Bấm “Tìm trong vùng này” để cập nhật quán.'
      : 'Điều kiện đã đổi. Bấm “Tìm quán phù hợp” để cập nhật kết quả.';
  }

  function boundsValue() {
    if (googleMap) return googleMap.getBounds() ?? savedBounds;
    if (!map) return savedBounds;
    const bounds = map.getBounds();
    return { south: bounds.getSouth(), west: bounds.getWest(), north: bounds.getNorth(), east: bounds.getEast() };
  }

  function getViewport() {
    if (googleMap) return googleMap.getViewport();
    if (!map) return previousViewport;
    const { lat, lng } = map.getCenter().wrap();
    return { center: { lat, lng }, zoom: map.getZoom() };
  }

  function drawArea(layer, context, applied = false) {
    if (!layer) return;
    layer.clearLayers();
    const color = token(applied ? 'ink' : 'accent-strong');
    const style = { color, weight: 2, fillOpacity: applied ? 0.025 : 0.055, dashArray: applied ? undefined : '6 6', interactive: false };
    if (context.searchArea.mode === 'bbox') {
      const b = context.searchArea.bounds;
      L.rectangle([[b.south, b.west], [b.north, b.east]], style).addTo(layer);
    } else {
      L.circle([context.searchCenter.lat, context.searchCenter.lng], { ...style, radius: context.searchArea.radiusKm * 1000 }).addTo(layer);
    }
    if (!applied) L.circleMarker([context.searchCenter.lat, context.searchCenter.lng], { color, radius: 6, fillOpacity: 1, interactive: false }).addTo(layer);
  }

  function readContext() {
    return {
      mode: 'direct', query: field('query').value.trim(), area: field('area')?.value ?? 'all',
      searchCenter: { ...center }, location: userLocation ? { ...userLocation } : null,
      routeOrigin: userLocation ? { lat: userLocation.lat, lng: userLocation.lng } : null,
      searchArea: { mode: field('mode').value, radiusKm: Number(field('radiusKm').value), bounds: field('mode').value === 'bbox' ? boundsValue() : null },
      budgetPerPerson: field('budgetPerPerson')?.value ? Number(field('budgetPerPerson').value) : null,
      minRating: Number(field('minRating')?.value ?? 0),
      openNow: field('openNow')?.checked ?? false, sortBy: field('sortBy')?.value ?? 'distance',
    };
  }

  function refreshDraft() {
    field('mode').querySelector('option[value="bbox"]').disabled = !boundsValue();
    const context = readContext();
    const valid = !validateSearchArea(context);
    const showDraft = valid && (dirty || !appliedContext);
    if (showDraft) drawArea(draftLayer, context);
    else draftLayer?.clearLayers();
    googleMap?.drawArea('draft', showDraft ? context : null, token('accent-strong'));
    find('radius-field').hidden = field('mode').value === 'bbox';
    find('radius-output').value = `${field('radiusKm').value} km`;
    const point = viewportDirty || field('mode').value === 'bbox' ? getViewport()?.center ?? center : center;
    find('map-link').href = mapsSearchUrl(`${context.query || 'Quán ăn'} gần ${point.lat.toFixed(5)},${point.lng.toFixed(5)}`);
    for (const button of form.querySelectorAll('[data-category]')) {
      button.setAttribute('aria-pressed', String(button.dataset.category === context.query));
    }
    updateViewportButton();
  }

  function stopPendingGps() {
    gpsGeneration += 1;
    gpsButton.disabled = false;
    gpsButton.textContent = '◎ Dùng vị trí của tôi';
  }

  function setCenter(point, { move = true, cancelGps = true } = {}) {
    if (!isValidPoint(point)) return;
    if (cancelGps) stopPendingGps();
    center = { ...point };
    field('latitude').value = center.lat.toFixed(6);
    field('longitude').value = center.lng.toFixed(6);
    if (move && map) moveMap(() => map.setView(center, 13, { animate: false }));
    if (move) googleMap?.setView(center);
    if (!map && !googleMap && move) previousViewport = null;
    markDirty();
    refreshDraft();
  }

  function setBusy(value) {
    busy = value;
    find('submit').disabled = value;
    find('submit').textContent = value ? 'Đang tìm quán…' : 'Tìm quán phù hợp →';
    for (const button of form.querySelectorAll('[data-category]')) button.disabled = value;
    updateViewportButton();
  }

  function updateViewportButton() {
    if (!viewportButton) return;
    viewportButton.disabled = busy || googleAuthFailed || !(map || googleMap?.getBounds());
    viewportButton.textContent = busy ? 'Đang tìm quán…' : 'Tìm trong vùng này';
  }

  async function search({ viewport = false } = {}) {
    if (busy) return;
    if (viewport) {
      const currentViewport = getViewport();
      if (!currentViewport || !boundsValue()) return;
      field('mode').value = 'bbox';
      setCenter(currentViewport.center, { move: false });
    }
    if (!form.checkValidity()) {
      const coordinates = form.querySelector('.search-area-coordinates');
      if (coordinates.querySelector(':invalid')) coordinates.open = true;
      form.reportValidity();
      return;
    }
    const context = readContext();
    const message = validateSearchArea(context);
    error.hidden = !message;
    error.textContent = message || '';
    if (message) return;
    dirty = false;
    viewportDirty = false;
    conditionsDirty = false;
    savedBounds = context.searchArea.bounds;
    if (!map && !googleMap && !mapContainer) previousViewport = null;
    renderDraftStatus();
    appliedContext = context;
    drawArea(appliedLayer, context, true);
    googleMap?.drawArea('applied', context, token('ink'));
    if (context.searchArea.mode === 'circle') googleMap?.fitArea();
    if (map && context.searchArea.mode === 'circle') {
      moveMap(() => map.fitBounds(appliedLayer.getLayers()[0].getBounds(), { padding: [20, 20], maxZoom: 15, animate: false }));
    }
    refreshDraft();
    await options.onSearch?.(structuredClone(context));
  }

  function renderUserLocation() {
    googleMap?.setLocation(userLocation, token('info'));
    if (!userLocation) return;
    const { lat, lng, accuracyMeters } = userLocation;
    find('location-status').textContent = `Đã xác định vị trí của bạn, sai số khoảng ${Math.round(accuracyMeters)} m. Bấm tìm để xem quán gần đây.`;
    if (!userLayer) return;
    userLayer.clearLayers();
    L.circle([lat, lng], { radius: accuracyMeters, color: token('info'), fillOpacity: 0.1, interactive: false }).addTo(userLayer);
    L.marker([lat, lng], {
      icon: L.divIcon({ className: 'search-area-user-pin', html: '◎', iconSize: [30, 30], iconAnchor: [15, 15] }),
      title: 'Vị trí của bạn', alt: 'Vị trí của bạn',
    }).bindTooltip('Vị trí của bạn').addTo(userLayer);
  }

  async function locate() {
    const status = find('location-status');
    const generation = ++gpsGeneration;
    gpsButton.disabled = true;
    gpsButton.textContent = 'Đang lấy vị trí…';
    status.textContent = 'Hãy cho phép quyền vị trí trong trình duyệt. Bạn vẫn có thể chọn điểm thủ công.';
    try {
      const location = await requestUserLocation(navigator.geolocation, window.isSecureContext);
      if (destroyed || generation !== gpsGeneration) return;
      const point = { lat: location.lat, lng: location.lng };
      userLocation = location;
      stopPendingGps();
      renderUserLocation();
      field('mode').value = 'circle';
      setCenter(point, { cancelGps: false });
    } catch (failure) {
      if (destroyed || generation !== gpsGeneration) return;
      stopPendingGps();
      status.textContent = failure.message;
    }
  }

  function markerIcon(index, selected, pending) {
    const size = osm ? 32 : 44;
    return L.divIcon({ className: `search-area-pin${selected ? ' search-area-pin--selected' : ''}${pending ? ' search-area-pin--pending' : ''}`,
      html: `<span>${index + 1}</span>`, iconSize: [size, size], iconAnchor: [size / 2, size], popupAnchor: [0, -size + 2] });
  }

  function popupContent(restaurant) {
    const wrapper = document.createElement('div');
    wrapper.className = 'search-area-popup';
    const heading = document.createElement('strong');
    heading.textContent = restaurant.name;
    const facts = document.createElement('p');
    if (restaurant.mapsUrl) {
      const distance = restaurant.distanceKm == null ? null : restaurant.distanceKm < 1
        ? `${Math.round(restaurant.distanceKm * 1000)} m từ tâm tìm`
        : `${restaurant.distanceKm.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km từ tâm tìm`;
      const category = document.createElement('small');
      category.className = 'search-area-popup-category';
      category.textContent = restaurant.category ?? 'Quán ăn';
      facts.textContent = [restaurant.address, distance, restaurant.rating == null ? null : `★ ${restaurant.rating} (${restaurant.reviewCount ?? '—'})`].filter(Boolean).join(' · ');
      const link = document.createElement('a');
      link.className = 'search-area-outline';
      link.href = restaurant.mapsUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Xem trên Google Maps ↗';
      wrapper.append(category, heading);
      if (facts.textContent) wrapper.append(facts);
      if (!osm) wrapper.append(providerAttribution(restaurant));
      if (osm) {
        const opening = document.createElement('p');
        opening.textContent = restaurant.openingStatus === 'open' ? 'Đang mở theo lịch đã cung cấp' : restaurant.openingStatus === 'closed' ? 'Đang đóng theo lịch đã cung cấp' : 'Chưa có lịch mở cửa';
        const rating = document.createElement('p');
        rating.textContent = restaurant.rating == null ? 'Chưa có đánh giá trong ứng dụng' : `★ ${restaurant.rating} · ${restaurant.reviewCount} đánh giá trong ứng dụng`;
        const budget = document.createElement('p');
        budget.textContent = restaurant.pricePerPerson == null ? 'Chưa có chi phí tham khảo' : `${formatVnd(restaurant.pricePerPerson)}/người · chưa xác minh`;
        const profile = document.createElement('button');
        profile.type = 'button';
        profile.className = 'search-area-outline';
        profile.textContent = 'Thông tin & món ăn';
        profile.dataset.action = 'restaurant-profile';
        profile.addEventListener('click', () => options.onOpenProfile?.(restaurant));
        const route = document.createElement('p');
        route.setAttribute('role', 'status');
        route.textContent = restaurant.routeStatus === 'ok'
          ? `~${restaurant.travelMinutes.toLocaleString('vi-VN')} phút · ${restaurant.routeDistanceKm.toLocaleString('vi-VN')} km · ${restaurant.routeOriginLabel}`
          : restaurant.routeStatus === 'loading' ? 'Đang tính đường đi…' : restaurant.routeMessage ?? 'Chọn phương tiện để tính thời gian di chuyển.';
        const modeLabel = document.createElement('label');
        modeLabel.textContent = 'Phương tiện';
        const modeSelect = document.createElement('select');
        for (const [value, label] of [['driving', 'Ô tô'], ['walking', 'Đi bộ'], ['cycling', 'Xe đạp']]) {
          const option = new Option(label, value);
          modeSelect.add(option);
        }
        modeSelect.value = restaurant.routeMode ?? 'driving';
        modeLabel.append(modeSelect);
        const routeButton = document.createElement('button');
        routeButton.type = 'button';
        routeButton.className = 'search-area-outline';
        routeButton.textContent = 'Tính đường đi';
        routeButton.disabled = restaurant.routeStatus === 'loading';
        routeButton.addEventListener('click', () => options.onRoute?.(restaurant, modeSelect.value));
        wrapper.append(opening, rating, budget, profile, route, modeLabel, routeButton);
      }
      wrapper.append(link);
      return wrapper;
    }
    facts.textContent = `${restaurant.rating == null ? 'Chưa có rating' : `★ ${restaurant.rating} (mẫu)`} · ${formatVnd(restaurant.pricePerPerson)} · ${OPENING_LABELS[restaurant.openingStatus] || OPENING_LABELS.unknown}`;
    const note = document.createElement('p');
    note.textContent = restaurant.pendingReasons.length ? `Cần xác minh: ${restaurant.pendingReasons.join(' ')}` : 'Tọa độ và thông tin quán chỉ để minh họa.';
    const button = document.createElement('button');
    button.className = 'search-area-outline';
    button.type = 'button';
    button.textContent = 'Xem chi tiết';
    button.addEventListener('click', () => options.onOpenDetail?.(restaurant));
    wrapper.append(heading, facts, note, button);
    return wrapper;
  }

  function setRestaurants(restaurants) {
    if (google && mapContainer) {
      googleRestaurants = restaurants;
      googleMap?.setRestaurants(restaurants);
    }
    if (!restaurantLayer) return;
    restaurantLayer.clearLayers();
    markers = new Map();
    restaurants.forEach((restaurant, index) => {
      if (!isValidPoint(restaurant.location)) return;
      const name = document.createElement('span');
      name.textContent = restaurant.name;
      const marker = L.marker([restaurant.location.lat, restaurant.location.lng], {
        icon: markerIcon(index, restaurant.id === selectedId, restaurant.pendingReasons.length > 0),
        riseOnHover: true, alt: restaurant.name,
      }).bindTooltip(name, { direction: 'top', offset: [0, osm ? -34 : -46], opacity: 1, className: 'search-area-leaflet-tooltip' })
        .bindPopup(popupContent(restaurant), { autoPan: osm });
      marker.on('add', () => {
        const pin = marker.getElement();
        pin?.setAttribute('aria-label', `${index + 1}. ${restaurant.name}${osm ? '' : ', tọa độ minh họa'}`);
        pin?.classList.toggle('search-area-pin--selected', restaurant.id === selectedId);
      });
      marker.on('click', () => options.onSelectRestaurant?.(restaurant));
      marker.on('keypress', ({ originalEvent }) => {
        if (!['Enter', ' '].includes(originalEvent.key)) return;
        originalEvent.preventDefault();
        options.onSelectRestaurant?.(restaurant);
      });
      markers.set(restaurant.id, marker);
    });
    if (osm) restaurantLayer.addLayers([...markers.values()]);
    else for (const marker of markers.values()) restaurantLayer.addLayer(marker);
  }

  function selectRestaurant(id, { pan = true } = {}) {
    selectedId = id;
    googleMap?.selectRestaurant(id, { pan });
    for (const [markerId, marker] of markers) {
      marker.getElement()?.classList.toggle('search-area-pin--selected', markerId === id);
      if (markerId !== id) marker.closePopup();
    }
    const marker = markers.get(id);
    if (osm && marker && !marker.getElement()) {
      moveMap(() => restaurantLayer.zoomToShowLayer(marker, () => {
        if (!destroyed && selectedId === id && markers.get(id) === marker) selectRestaurant(id, { pan: false });
      }));
      return;
    }
    if (marker) {
      marker.closeTooltip();
      const shouldPan = pan || !map.getBounds().contains(marker.getLatLng());
      marker.getPopup().options.maxWidth = Math.max(140, Math.min(260, map.getSize().x - 60));
      marker.getPopup().options.maxHeight = Math.max(120, map.getSize().y - 100);
      // Keep the popup inside the map without treating this programmatic pan as a new search area.
      moveMap(() => {
        if (shouldPan) {
          const popupCenter = map.unproject(map.project(marker.getLatLng()).subtract([0, map.getSize().y * 0.25]));
          map.panTo(popupCenter, { animate: false });
        }
        marker.openPopup();
        if (shouldPan) {
          marker.getPopup().update();
          const popupBounds = marker.getPopup().getElement().getBoundingClientRect();
          const mapBounds = map.getContainer().getBoundingClientRect();
          const offsetX = popupBounds.left < mapBounds.left + 10 ? popupBounds.left - mapBounds.left - 10
            : popupBounds.right > mapBounds.right - 10 ? popupBounds.right - mapBounds.right + 10 : 0;
          const offsetY = popupBounds.top < mapBounds.top + 10 ? popupBounds.top - mapBounds.top - 10
            : popupBounds.bottom > mapBounds.bottom - 10 ? popupBounds.bottom - mapBounds.bottom + 10 : 0;
          if (offsetX || offsetY) map.panBy([offsetX, offsetY], { animate: false });
        }
      });
    }
  }

  async function reset() {
    stopPendingGps();
    userLocation = null;
    selectedId = null;
    savedBounds = null;
    userLayer?.clearLayers();
    renderUserLocation();
    form.reset();
    error.hidden = true;
    find('location-status').textContent = 'Đã về TP.HCM. Chưa lấy vị trí người dùng.';
    setCenter(DEMO_CENTER);
    setBusy(false);
    await search();
  }

  function recenter() {
    if (!appliedContext) return;
    if (map) {
      moveMap(() => {
        restaurantLayer.unspiderfy?.();
        map.closePopup();
        map.fitBounds(appliedLayer.getLayers()[0].getBounds(), { padding: [32, 32], maxZoom: 16, animate: false });
      });
    }
    googleMap?.fitArea();
    viewportDirty = false;
    dirty = conditionsDirty;
    renderDraftStatus();
    refreshDraft();
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); search(); });
  form.addEventListener('input', (event) => {
    if (['latitude', 'longitude'].includes(event.target.name)) {
      stopPendingGps();
      const lat = field('latitude').valueAsNumber;
      const lng = field('longitude').valueAsNumber;
      if (isValidPoint({ lat, lng })) center = { lat, lng };
    }
    markDirty();
    refreshDraft();
  });
  form.addEventListener('change', () => { markDirty(); refreshDraft(); });
  formContainer.addEventListener('click', (event) => {
    const category = event.target.closest('[data-category]');
    if (category && !busy) {
      field('query').value = category.dataset.category;
      markDirty();
      refreshDraft();
      search();
    }
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action === 'locate') locate();
    if (action === 'reset') reset();
    if (action === 'demo-center') { field('mode').value = 'circle'; setCenter(DEMO_CENTER); }
  });
  mapContainer?.addEventListener('click', (event) => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action === 'search-viewport') search({ viewport: true });
    if (action === 'recenter') recenter();
    if (action === 'retry-map') {
      if (google) initializeGoogleMap();
      else if (fallbackAttempted) enableFallback();
      else tiles.redraw();
    }
  });
  function pickCenter(point) {
    field('mode').value = 'circle';
    setCenter({ lat: point.lat, lng: point.lng }, { move: false });
  }
  map?.on('click', (event) => pickCenter(event.latlng.wrap()));
  map?.on('dragstart', () => { userViewportChange = true; });
  map?.on('zoomstart', () => { if (!programmaticMove) userViewportChange = true; });
  find('map')?.addEventListener('keydown', (event) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) userViewportChange = true;
  });
  map?.on('moveend', () => {
    if (!programmaticMove && userViewportChange) {
      userViewportChange = false;
      markDirty(true);
      refreshDraft();
    }
  });
  if (map && options.appliedContext) {
    drawArea(appliedLayer, options.appliedContext, true);
    if (!previousViewport && !dirty) {
      moveMap(() => map.fitBounds(appliedLayer.getLayers()[0].getBounds(), { padding: [20, 20], maxZoom: 15, animate: false }));
    }
  }
  renderUserLocation();
  renderDraftStatus();
  refreshDraft();

  async function initializeGoogleMap() {
    retryMapButton.hidden = true;
    find('tile-status').hidden = false;
    find('tile-status').textContent = 'Đang tải Google Maps…';
    try {
      const { mountGoogleMap } = await import('./google-map.js');
      if (destroyed) return;
      googleMap = await mountGoogleMap(find('map'), {
        viewport: previousViewport ?? { center, zoom: 13 },
        onPick: pickCenter,
        onIdle: (moved) => {
          if (moved) markDirty(true);
          refreshDraft();
        },
        onSelect: options.onSelectRestaurant,
        popupContent,
      });
      if (destroyed || !googleMap) return;
      if (appliedContext) {
        googleMap.drawArea('applied', appliedContext, token('ink'));
        if (!previousViewport && !dirty) googleMap.fitArea();
      }
      renderUserLocation();
      setRestaurants(googleRestaurants);
      googleMap.selectRestaurant(selectedId, { pan: false });
      refreshDraft();
      find('tile-status').hidden = !googleAuthFailed;
    } catch (failure) {
      if (destroyed || googleAuthFailed) return;
      find('tile-status').textContent = failure.message;
      retryMapButton.hidden = false;
    }
  }
  function showGoogleAuthFailure() {
    googleAuthFailed = true;
    find('tile-status').textContent = 'Google Maps từ chối API key. Kiểm tra cấu hình trong .env.local rồi khởi động lại Vite.';
    find('tile-status').hidden = false;
    retryMapButton.hidden = true;
    updateViewportButton();
  }
  if (mapContainer && google) {
    window.addEventListener(GOOGLE_MAPS_AUTH_FAILURE, showGoogleAuthFailure);
    initializeGoogleMap();
  }

  return {
    search, reset, setRestaurants, selectRestaurant, setBusy,
    getDraft: () => ({
      fields: Object.fromEntries(new FormData(form)),
      openNow: field('openNow')?.checked ?? false,
      center: { ...center },
      location: userLocation,
      viewport: getViewport(),
      bounds: viewportDirty ? boundsValue() : savedBounds ?? (field('mode').value === 'bbox' ? boundsValue() : null),
      dirty,
      viewportDirty,
      conditionsDirty,
    }),
    invalidateSize: () => { if (map) moveMap(() => map.invalidateSize({ pan: false })); },
    destroy() {
      destroyed = true;
      stopPendingGps();
      window.removeEventListener(GOOGLE_MAPS_AUTH_FAILURE, showGoogleAuthFailure);
      map?.remove();
      googleMap?.destroy();
    },
  };
}
