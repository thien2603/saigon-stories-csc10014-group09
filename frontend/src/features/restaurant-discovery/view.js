import { escapeHtml, formatVnd } from '../../core/dom.js';
import { isValidPoint } from '../../core/geo.js';
import { classifyRestaurants } from './algorithm.js';
import { fetchRestaurants, fetchRestaurantRoute } from './api.js';
import { createRestaurantProfileDialog } from './profile-dialog.js';
import { providerAttribution, OSM_ATTRIBUTION } from '../../core/place-source.js';

const openingLabel = (status) => ({ open: 'Đang mở (mẫu)', closed: 'Đang đóng (mẫu)' }[status] || 'Chưa rõ giờ mở cửa');
const kmLabel = (value) => value == null ? 'Chưa có khoảng cách' : `${value.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} km`;

function renderCard(restaurant, selectedId, number) {
  const pending = restaurant.pendingReasons.length > 0;
  const osm = restaurant.provider === 'osm';
  const live = osm || restaurant.provider === 'google';
  const updated = restaurant.menuUpdatedAt
    ? `Menu mẫu cập nhật ${new Intl.DateTimeFormat('vi-VN').format(new Date(restaurant.menuUpdatedAt))}` : 'Chưa rõ ngày cập nhật menu';
  const warnings = [...new Set([restaurant.warning, ...restaurant.pendingReasons,
    restaurant.routeStatus === 'error' ? 'Không tải được lộ trình. Khoảng cách đường chim bay vẫn hiển thị nếu có tọa độ.' : null].filter(Boolean))];
  const mapLabel = isValidPoint(restaurant.location) ? `ĐIỂM ${number} TRÊN BẢN ĐỒ` : 'CHƯA CÓ TỌA ĐỘ · KHÔNG CÓ MARKER';
  const status = live
    ? { open: 'Đang mở cửa', closed: 'Tạm đóng cửa', unknown: osm ? 'Giờ mở cửa chưa được cập nhật' : 'Xem giờ mở cửa trên Google Maps' }[restaurant.openingStatus]
    : openingLabel(restaurant.openingStatus);
  const routeModeLabel = { driving: 'Ô tô', walking: 'Đi bộ', cycling: 'Xe đạp' }[restaurant.routeMode] ?? '';
  return `<article class="restaurant-card${selectedId === restaurant.id ? ' restaurant-card--selected' : ''}${pending ? ' restaurant-card--partial' : ''}" data-restaurant-id="${escapeHtml(restaurant.id)}" tabindex="-1">
    <div class="restaurant-card__topline">${osm ? '<span class="restaurant-badge">Đánh giá trong ứng dụng</span>' : live ? '<span data-role="provider-attribution"></span>' : `<span class="restaurant-badge restaurant-badge--${restaurant.menuVerified ? 'verified' : 'warning'}">${restaurant.menuVerified ? 'Menu mẫu đã xác minh' : 'Menu chưa xác minh'}</span>`}<span class="restaurant-rating">${restaurant.rating == null ? 'Chưa có rating' : `<span aria-hidden="true">★</span> ${restaurant.rating} <small>(${restaurant.reviewCount ?? '—'})</small>`}</span></div>
    <div><p class="restaurant-number">${mapLabel}</p><h3>${escapeHtml(restaurant.name)}</h3><p class="restaurant-address">${escapeHtml(restaurant.address || restaurant.category)}</p></div>
    <div class="restaurant-facts"><div><strong>${kmLabel(restaurant.distanceKm)}</strong><span>Từ tâm · chim bay</span></div><div><strong>${restaurant.routeStatus === 'ok' ? `~${restaurant.travelMinutes.toLocaleString('vi-VN')} phút` : restaurant.routeStatus === 'loading' ? 'Đang tính…' : 'Chưa có lộ trình'}</strong><span>${restaurant.routeStatus === 'ok' ? `${kmLabel(restaurant.routeDistanceKm)} · ${routeModeLabel} · ${escapeHtml(restaurant.routeOriginLabel ?? 'Từ tâm tìm')}` : 'Bấm tính đường đi'}</span></div><div><strong>${formatVnd(restaurant.pricePerPerson)}</strong><span>${osm ? 'Tham khảo/người · chưa xác minh' : live ? 'Chi phí/người' : 'Ước tính/người · mẫu'}</span></div></div>
    <div class="restaurant-dishes">${(restaurant.dishes ?? []).map((dish) => `<span>${escapeHtml(dish)}</span>`).join('')}</div>
    ${restaurant.menuSource ? `<p class="restaurant-meta">Nguồn menu ${escapeHtml(restaurant.menuSource)} · chưa xác minh${restaurant.queryMatch === 'menu' ? ' · Khớp món trong menu' : ''}</p>` : ''}
    ${restaurant.routeMessage ? `<p class="restaurant-meta" role="status">${escapeHtml(restaurant.routeMessage)}</p>` : ''}
    <p class="restaurant-opening">${status}${restaurant.originDistanceKm == null ? '' : ` · Cách vị trí bạn ${kmLabel(restaurant.originDistanceKm)} đường chim bay`}</p>
    ${warnings.length ? `<div class="restaurant-warning"><strong>${pending ? 'Cần xác minh thêm' : 'Lưu ý dữ liệu'}</strong><p>${warnings.map(escapeHtml).join(' ')}</p></div>` : ''}
    ${osm ? `<div class="restaurant-route-actions"><label>Phương tiện<select data-route-mode="${escapeHtml(restaurant.id)}"><option value="driving" ${restaurant.routeMode === 'driving' ? 'selected' : ''}>Ô tô</option><option value="walking" ${restaurant.routeMode === 'walking' ? 'selected' : ''}>Đi bộ</option><option value="cycling" ${restaurant.routeMode === 'cycling' ? 'selected' : ''}>Xe đạp</option></select></label><button class="restaurant-button restaurant-button--outline" data-action="route" data-id="${escapeHtml(restaurant.id)}" type="button" ${restaurant.routeStatus === 'loading' ? 'disabled' : ''}>Tính đường đi</button></div>` : ''}
    <div class="restaurant-card__footer">${live ? '' : `<div><p>${escapeHtml(updated)}</p><small>Tọa độ và thông tin quán minh họa</small></div>`}<div class="restaurant-actions">${osm ? `<button class="restaurant-button" type="button" data-action="profile" data-id="${escapeHtml(restaurant.id)}">Thông tin & món ăn</button>` : ''}<button class="restaurant-button restaurant-button--outline" type="button" data-action="detail" data-id="${escapeHtml(restaurant.id)}">${live ? 'Xem trên Google Maps ↗' : 'Xem chi tiết'}</button><button class="restaurant-button" type="button" data-action="select" data-id="${escapeHtml(restaurant.id)}" aria-pressed="${selectedId === restaurant.id}">${selectedId === restaurant.id ? 'Đã chọn' : 'Chọn quán'}</button></div></div>
  </article>`;
}

export function createRestaurantDiscoveryView(options = {}) {
  const showCards = options.showCards !== false;
  const provider = options.provider ?? 'demo';
  let root;
  let selectedId = null;
  let currentContext;
  let candidates = [];
  let requestGeneration = 0;
  let destroyed = false;
  let activeRequest;
  let visibleCount = 40;
  const profileDialog = createRestaurantProfileDialog(() => {
    if (currentContext && !destroyed) search(currentContext, { restoreSelectionId: selectedId });
  });

  const element = (role) => root.querySelector(`[data-role="${role}"]`) || options.selectionContainer?.querySelector(`[data-role="${role}"]`);

  function renderCards() {
    if (!showCards) return;
    const visible = candidates.slice(0, visibleCount).map((item, index) => ({ item, index }));
    const matched = visible.filter(({ item }) => !item.pendingReasons.length);
    const pending = visible.filter(({ item }) => item.pendingReasons.length);
    element('list').innerHTML = matched.map(({ item, index }) => renderCard(item, selectedId, index + 1)).join('');
    element('pending').innerHTML = pending.length
      ? `<h3 class="restaurant-pending-title">Cần xác minh trước khi quyết định</h3><p class="restaurant-meta">Các quán này chưa được xác nhận thỏa tất cả điều kiện.</p>${pending.map(({ item, index }) => renderCard(item, selectedId, index + 1)).join('')}`
      : '';
    element('more').hidden = visibleCount >= candidates.length;
    element('more').textContent = `Xem thêm quán (${Math.max(0, candidates.length - visibleCount)} còn lại)`;
    if (provider === 'google') {
      const byId = new Map(candidates.map((restaurant) => [restaurant.id, restaurant]));
      for (const card of root.querySelectorAll('.restaurant-card')) {
        card.querySelector('[data-role="provider-attribution"]').append(providerAttribution(byId.get(card.dataset.restaurantId)));
      }
    }
  }

  function renderSelection() {
    const restaurant = candidates.find((item) => item.id === selectedId);
    element('selection').hidden = !restaurant || options.showSelectionBar === false;
    element('selected-name').textContent = restaurant?.name || '';
    for (const card of root.querySelectorAll('.restaurant-card')) {
      const selected = card.dataset.restaurantId === selectedId;
      card.classList.toggle('restaurant-card--selected', selected);
      const button = card.querySelector('[data-action="select"]');
      button.setAttribute('aria-pressed', String(selected));
      button.textContent = selected ? 'Đã chọn' : 'Chọn quán';
    }
  }

  function selectRestaurant(id, { focus = false } = {}) {
    selectedId = candidates.some((item) => item.id === id) ? id : null;
    const index = candidates.findIndex((item) => item.id === selectedId);
    if (showCards && index >= visibleCount) {
      visibleCount = index + 1;
      renderCards();
    }
    renderSelection();
    if (focus && selectedId) {
      const card = [...root.querySelectorAll('.restaurant-card')].find((item) => item.dataset.restaurantId === selectedId);
      card?.focus({ preventScroll: true });
    }
  }

  async function search(context, { restoreSelectionId } = {}) {
    currentContext = structuredClone(context);
    const generation = ++requestGeneration;
    activeRequest?.abort();
    activeRequest = new AbortController();
    const snapshot = structuredClone(context);
    const areaText = snapshot.searchArea.mode === 'bbox'
      ? 'Trong vùng bản đồ đã chọn'
      : `Trong bán kính ${snapshot.searchArea.radiusKm.toLocaleString('vi-VN')} km`;
    element('summary').textContent = `${snapshot.query ? `“${snapshot.query}”` : 'Tất cả quán'} · ${areaText}${provider === 'demo' ? ` · tối đa ${formatVnd(snapshot.budgetPerPerson)}/người` : ''}`;
    root.setAttribute('aria-busy', 'true');
    element('count').textContent = 'Đang tìm…';
    element('status').hidden = false;
    element('status').innerHTML = '<strong>Đang tải dữ liệu quán…</strong><span>Đang đối chiếu vùng tìm và bộ lọc.</span>';
    element('list').innerHTML = showCards
      ? '<div class="restaurant-skeleton" aria-hidden="true"></div><div class="restaurant-skeleton" aria-hidden="true"></div>'
      : '';
    element('pending').innerHTML = '';
    element('partial-notice').hidden = true;
    element('more').hidden = true;
    element('source-notice').hidden = true;
    candidates = [];
    selectedId = null;
    renderSelection();
    options.onResultsChange?.([]);
    if (!restoreSelectionId) options.onSelectRestaurant?.(null);
    options.onBusyChange?.(true);
    try {
      const restaurants = await fetchRestaurants({ scenario: options.scenario, delayMs: options.delayMs, provider, context: snapshot, signal: activeRequest.signal });
      if (destroyed || generation !== requestGeneration) return;
      const { items, pending, warnings = [] } = Array.isArray(restaurants) ? classifyRestaurants(restaurants, snapshot) : restaurants;
      element('source-notice').hidden = !warnings.length;
      element('source-notice').textContent = warnings.join(' ');
      candidates = [...items, ...pending];
      const restoredRestaurant = candidates.find((item) => item.id === restoreSelectionId);
      selectedId = restoredRestaurant?.id ?? null;
      visibleCount = Math.max(40, candidates.findIndex((item) => item.id === selectedId) + 1);
      element('count').textContent = `${items.length.toLocaleString('vi-VN')} quán${pending.length ? ` · ${pending.length} cần xác minh` : ''}`;
      element('status').hidden = candidates.length > 0;
      if (!candidates.length) {
        element('status').innerHTML = provider !== 'demo'
          ? '<strong>Chưa tìm thấy quán phù hợp.</strong><span>Thử đổi từ khóa, mở rộng vùng tìm hoặc bỏ bớt bộ lọc.</span>'
          : '<strong>Chưa tìm thấy quán phù hợp.</strong><span>Quán mẫu chỉ nằm quanh TP.HCM. Thử tăng ngân sách/bán kính, bỏ bộ lọc hoặc đặt lại vùng mẫu.</span><button type="button" class="restaurant-button" data-action="reset">Đặt lại vùng mẫu</button>';
      }
      renderCards();
      const missingLocations = candidates.filter((item) => !isValidPoint(item.location)).length;
      if (pending.length || missingLocations) {
        element('partial-notice').hidden = false;
        element('partial-notice').textContent = `${pending.length} quán cần xác minh thêm.${missingLocations ? ` ${missingLocations} quán chưa có tọa độ nên không có marker.` : ''} Các trường thiếu được giữ nguyên, không thay bằng 0.`;
      }
      renderSelection();
      options.onResultsChange?.(candidates);
      if (restoreSelectionId) options.onSelectRestaurant?.(restoredRestaurant ?? null);
    } catch (error) {
      if (destroyed || generation !== requestGeneration) return;
      element('count').textContent = 'Không tải được';
      element('list').innerHTML = '';
      element('status').hidden = false;
      element('status').innerHTML = `<strong>Không tải được dữ liệu quán.</strong><span>${escapeHtml(error.message)}</span><button type="button" class="restaurant-button" data-action="retry">Thử lại</button>`;
      if (restoreSelectionId) options.onSelectRestaurant?.(null);
    } finally {
      if (!destroyed && generation === requestGeneration) {
        root.setAttribute('aria-busy', 'false');
        options.onBusyChange?.(false);
      }
    }
  }

  function mount(container) {
    root = container;
    const sortDescription = {
      google: 'Thứ tự đề xuất dựa trên rating và khoảng cách.',
      osm: `Quán từ backend và dữ liệu OpenStreetMap. ${OSM_ATTRIBUTION}`,
      demo: 'Thứ tự đề xuất dùng rating, menu mẫu và khoảng cách.',
    }[provider];
    root.innerHTML = `<div class="restaurant-heading"><div>${showCards ? '<p class="restaurant-kicker">Quán trong vùng</p>' : ''}<h2 id="restaurant-result-title">${showCards ? 'Chọn nơi cho bữa ăn của bạn' : 'Quán quanh bạn'}</h2></div><span class="restaurant-count" data-role="count" role="status">Chưa tìm</span></div>
      <p class="restaurant-summary" data-role="summary"></p>
      <p class="restaurant-meta">Khoảng cách tính từ tâm tìm theo đường chim bay. ${sortDescription}</p>
      <p class="restaurant-warning" data-role="partial-notice" role="status" hidden></p>
      <p class="restaurant-meta" data-role="source-notice" role="status" hidden></p>
      <div class="restaurant-status" data-role="status" role="status" hidden></div>
      <div class="restaurant-list" data-role="list"${showCards ? '' : ' hidden'}></div><div class="restaurant-pending" data-role="pending"${showCards ? '' : ' hidden'}></div>
      <button class="restaurant-button restaurant-button--outline" type="button" data-action="more" data-role="more" hidden>Xem thêm quán</button>
      <div class="restaurant-selection" data-role="selection" role="status" hidden><div><small>Quán đang chọn</small><strong data-role="selected-name"></strong></div><button class="restaurant-button restaurant-button--outline" type="button" data-action="clear">Bỏ chọn</button></div>`;
    if (options.selectionContainer) {
      options.selectionContainer.append(element('selection'));
      options.selectionContainer.addEventListener('click', (event) => {
        if (event.target.closest('[data-action="clear"]')) options.onSelectRestaurant?.(null);
      });
    }
    root.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button) {
        const card = event.target.closest('.restaurant-card');
        const restaurant = candidates.find((item) => item.id === card?.dataset.restaurantId);
        if (restaurant) options.onSelectRestaurant?.(restaurant);
        return;
      }
      const action = button.dataset.action;
      const restaurant = candidates.find((item) => item.id === button.dataset.id);
      if (action === 'select' && restaurant) options.onSelectRestaurant?.(restaurant);
      if (action === 'detail' && restaurant) options.onOpenDetail?.(restaurant);
      if (action === 'profile' && restaurant) profileDialog.open(restaurant);
      if (action === 'route' && restaurant) {
        const mode = button.closest('.restaurant-card').querySelector('select[data-route-mode]').value;
        routeRestaurant(restaurant, mode);
      }
      if (action === 'more') {
        visibleCount += 40;
        renderCards();
        renderSelection();
      }
      if (action === 'clear') options.onSelectRestaurant?.(null);
      if (action === 'reset') options.onReset?.();
      if (action === 'retry' && currentContext) search(currentContext);
    });
  }

  async function routeRestaurant(restaurant, mode = 'driving') {
    const generation = requestGeneration;
    if (restaurant.routeStatus === 'loading' || !currentContext) return;
    const origin = currentContext.routeOrigin ?? currentContext.searchCenter;
    function update(result) {
      const index = candidates.findIndex((item) => item.id === restaurant.id);
      if (index < 0) return;
      candidates[index] = { ...candidates[index], ...result };
      if (showCards) {
        const card = [...root.querySelectorAll('.restaurant-card')].find((item) => item.dataset.restaurantId === restaurant.id);
        if (card) {
          const hadFocus = card.contains(document.activeElement);
          const replacement = document.createElement('template');
          replacement.innerHTML = renderCard(candidates[index], selectedId, index + 1);
          const nextCard = replacement.content.firstElementChild;
          card.replaceWith(nextCard);
          if (hadFocus) {
            const button = nextCard.querySelector('[data-action="route"]');
            (button.disabled ? nextCard : button).focus({ preventScroll: true });
          }
        }
      }
      options.onResultsChange?.(candidates);
      if (selectedId === restaurant.id) options.onSelectRestaurant?.(candidates[index]);
    }
    update({ routeStatus: 'loading', routeMode: mode });
    try {
      const result = await fetchRestaurantRoute(restaurant.id, origin, mode);
      if (!destroyed && generation === requestGeneration) {
        update({ ...result, routeMessage: result.message, routeOriginLabel: currentContext.routeOrigin ? 'Từ vị trí bạn' : 'Từ tâm tìm' });
      }
    } catch (error) {
      if (!destroyed && generation === requestGeneration) update({ routeStatus: 'error', travelMinutes: null, routeDistanceKm: null, routeMessage: error.message });
    }
  }

  return {
    mount, search, selectRestaurant, routeRestaurant, openProfile: profileDialog.open,
    destroy() { destroyed = true; requestGeneration += 1; activeRequest?.abort(); profileDialog.destroy(); },
  };
}
