import './styles/global.css';
import { APP_CONFIG } from './core/config.js';
import { createAppShell } from './core/ui/app-shell.js';
import { mountHome } from './features/home/index.js';
import { DEMO_SCENARIOS, mountRestaurantDiscovery } from './features/restaurant-discovery/index.js';
import { mountSearchArea } from './features/search-area/index.js';
import { mountRecommendation } from './features/recommendation/index.js';
import { mountResults } from './features/results/index.js';
import { demoMenu, demoRestaurant, mountMenu } from './features/menu/index.js';
import { mountBudget } from './features/budget/index.js';

const appRoot = document.querySelector('#app');

if (!appRoot) {
  throw new Error('Không tìm thấy phần tử #app để khởi tạo giao diện.');
}

let activeFeature = null;
let selectedRestaurant = null;
let currentSearchContext = null;
let directSearchContext = null;
let directSearchDraft = null;
let directSearchSelection = null;
let currentMenu = demoMenu;
let selectedMenuItems = [];
let mealRestaurantId = null;
let restaurantReturnRoute = '/search';

function currentRoute() {
  const route = window.location.hash.replace(/^#/, '') || '/';
  return route.startsWith('/') ? route : `/${route}`;
}

function navigate(route) {
  const nextHash = `#${route}`;
  if (window.location.hash === nextHash) renderRoute();
  else window.location.hash = nextHash;
}

function openRestaurantMap(restaurant) {
  window.open(restaurant.mapsUrl, '_blank', 'noopener,noreferrer');
}

function menuRestaurant(restaurant) {
  if (!restaurant) return demoRestaurant;
  const route = restaurant.travelMinutes == null
    ? null
    : `${restaurant.distanceKm ?? 'Chưa rõ'} km · ${restaurant.travelMinutes} phút`;

  return {
    ...restaurant,
    route: restaurant.route ?? route,
    verificationStatus: restaurant.verificationStatus
      ?? (restaurant.menuVerified ? 'verified' : 'unverified'),
  };
}

function totalSelectedQuantity() {
  return selectedMenuItems.reduce((total, selection) => total + Number(selection.quantity || 0), 0);
}

function prepareRestaurantMeal() {
  selectedRestaurant ??= demoRestaurant;
  if (mealRestaurantId === selectedRestaurant.id) return;
  mealRestaurantId = selectedRestaurant.id;
  currentMenu = demoMenu;
  selectedMenuItems = [];
}

const shell = createAppShell(appRoot, {
  onBack() {
    const route = currentRoute();
    if (route === '/search' || route === '/recommendation') navigate('/');
    else if (route === '/search-map') navigate('/search');
    else if (route === '/results') navigate('/recommendation');
    else if (route === '/restaurant-detail' || route === '/menu') navigate(restaurantReturnRoute);
    else if (route === '/budget') navigate('/restaurant-detail');
    else navigate('/');
  },
  onClearSelection() {
    activeFeature?.clearSelection?.();
    if (currentRoute() === '/restaurant-detail' || currentRoute() === '/menu') {
      selectedMenuItems = [];
      shell.showToast('Đã bỏ các món đang chọn.', 'info');
    } else {
      selectedRestaurant = null;
      shell.showToast('Đã bỏ lựa chọn quán.', 'info');
    }
    shell.setSelection(null);
  },
  onContinueSelection() {
    const route = currentRoute();
    if (['/search', '/search-map', '/results'].includes(route) && selectedRestaurant) {
      if (selectedRestaurant.mapsUrl) {
        openRestaurantMap(selectedRestaurant);
        return;
      }
      restaurantReturnRoute = route;
      navigate('/restaurant-detail');
    } else if ((route === '/restaurant-detail' || route === '/menu') && totalSelectedQuantity() > 0) {
      navigate('/budget');
    }
  },
});

function showRouteLoading(label, nextRoute) {
  shell.setLoading(true, label);
  window.setTimeout(() => {
    shell.setLoading(false);
    navigate(nextRoute);
  }, 260);
}

function renderHomeRoute() {
  document.title = 'Food Decision - Chọn cách bắt đầu';
  selectedRestaurant = null;
  currentSearchContext = null;
  directSearchContext = null;
  directSearchDraft = null;
  directSearchSelection = null;
  currentMenu = demoMenu;
  selectedMenuItems = [];
  mealRestaurantId = null;
  shell.setSelection(null);
  shell.setBackAction({ visible: false });
  activeFeature = mountHome(shell.main, {
    onContinue(mode) {
      showRouteLoading(
        mode === 'direct' ? 'Đang mở luồng tìm theo món...' : 'Đang mở luồng gợi ý phù hợp...',
        mode === 'direct' ? '/search' : '/recommendation',
      );
    },
  });
}

function renderSearchRoute(route) {
  const isMapPage = route === '/search-map';
  const params = new URLSearchParams(window.location.search);
  const requestedScenario = params.get('scenario');
  const requestedDelay = params.get('delay');
  const demo = DEMO_SCENARIOS.includes(requestedScenario) || requestedDelay !== null;
  const provider = demo ? 'demo' : APP_CONFIG.googleMapsApiKey ? 'google' : 'osm';
  const title = isMapPage ? 'Bản đồ tìm quán' : 'Tìm quán theo món';
  document.title = `Food Decision - ${title}`;
  selectedRestaurant = directSearchSelection;
  shell.setSelection(null);
  shell.setBackAction({ visible: true, label: isMapPage ? 'Danh sách quán' : 'Trang chủ' });
  shell.main.innerHTML = `
    <header class="ui-page-hero${isMapPage ? ' search-map-hero' : ''}">
      <div>
        <p class="ui-kicker">Tìm theo món</p>
        <h1>${title}</h1>
        <p class="ui-page-hero__lead">${isMapPage ? 'Khám phá quán ăn theo khu vực và xem thông tin ngay trên bản đồ.' : demo ? 'Lọc danh sách theo món, khoảng cách và ngân sách.' : 'Tìm quán theo tên, món ăn và khu vực.'}</p>
      </div>
    </header>
    <div class="search-workspace__toolbar"><nav class="search-workspace__navigation" aria-label="Trang tìm quán">
      <a class="ui-button ui-button--${isMapPage ? 'outline' : 'primary'}" href="#/search"${isMapPage ? '' : ' aria-current="page"'}>Danh sách quán</a>
      <a class="ui-button ui-button--${isMapPage ? 'primary' : 'outline'}" href="#/search-map"${isMapPage ? ' aria-current="page"' : ''}>Bản đồ tìm quán</a>
    </nav>${isMapPage ? '<button type="button" class="search-area-outline search-workspace__filter-toggle" aria-expanded="false" aria-controls="search-filters">Tìm & lọc quán <span aria-hidden="true">☷</span></button>' : ''}</div>
    <div class="search-workspace${isMapPage ? ' search-workspace--map' : ''}">
      <aside id="search-filters" class="search-workspace__panel search-workspace__filters" data-role="search-area" aria-label="Điều kiện tìm kiếm"></aside>
      <div class="search-workspace__content">
        ${isMapPage ? '<section class="search-workspace__panel search-workspace__map-summary" data-role="discovery" aria-labelledby="restaurant-result-title"></section>' : ''}
        ${isMapPage ? '<section class="search-workspace__panel" data-role="map-area" aria-label="Bản đồ tìm quán"></section>' : ''}
        ${isMapPage ? '' : '<section class="search-workspace__panel" data-role="discovery" aria-labelledby="restaurant-result-title"></section>'}
      </div>
    </div>`;

  const rawDelay = Number(requestedDelay);
  const scenario = DEMO_SCENARIOS.includes(requestedScenario) ? requestedScenario : 'full';
  const delayMs = requestedDelay !== null && Number.isFinite(rawDelay) ? Math.min(10000, Math.max(0, rawDelay)) : 250;
  const workspace = shell.main.querySelector('.search-workspace');
  const filterToggle = shell.main.querySelector('.search-workspace__filter-toggle');
  filterToggle?.addEventListener('click', () => {
    const expanded = workspace.classList.toggle('search-workspace--filters-open');
    filterToggle.setAttribute('aria-expanded', String(expanded));
  });

  function selectRestaurant(restaurant, { pan = false } = {}) {
    const id = restaurant?.id ?? null;
    const selectionChanged = selectedRestaurant?.id !== restaurant?.id;
    selectedRestaurant = restaurant;
    directSearchSelection = restaurant;
    discovery.selectRestaurant(id);
    searchArea.selectRestaurant(id, { pan });
    updateSearchSelectionBar(restaurant);
    if (restaurant && selectionChanged) shell.showToast(`Đã chọn ${restaurant.name}.`, 'success');
  }

  function updateSearchSelectionBar(restaurant) {
    shell.setSelection(restaurant ? {
      label: 'Quán đã chọn',
      name: restaurant.name,
      actionLabel: restaurant.mapsUrl ? 'Xem trên Google Maps' : 'Xem thực đơn',
    } : null);
  }

  function openDetail(restaurant) {
    if (restaurant.mapsUrl) {
      openRestaurantMap(restaurant);
      return;
    }
    selectedRestaurant = restaurant;
    directSearchSelection = restaurant;
    restaurantReturnRoute = route;
    navigate('/restaurant-detail');
  }

  const discovery = mountRestaurantDiscovery(shell.main.querySelector('[data-role="discovery"]'), {
    provider,
    scenario,
    delayMs,
    showSelectionBar: false,
    showCards: !isMapPage,
    onResultsChange: (restaurants) => searchArea.setRestaurants(restaurants),
    onBusyChange: (busy) => searchArea.setBusy(busy),
    onSelectRestaurant: selectRestaurant,
    onOpenDetail: openDetail,
    onReset: () => searchArea.reset(),
  });
  const searchArea = mountSearchArea(
    shell.main.querySelector('[data-role="search-area"]'),
    shell.main.querySelector('[data-role="map-area"]'),
    {
      provider,
      initialDraft: directSearchDraft,
      appliedContext: directSearchContext,
      onSearch(context) {
        directSearchContext = context;
        if (workspace.classList.contains('search-workspace--filters-open')) {
          workspace.classList.remove('search-workspace--filters-open');
          filterToggle.setAttribute('aria-expanded', 'false');
          filterToggle.focus({ preventScroll: true });
        }
        return discovery.search(context);
      },
      onSelectRestaurant: (restaurant) => selectRestaurant(restaurant, { pan: provider === 'demo' }),
      onOpenDetail: openDetail,
      onOpenProfile: (restaurant) => discovery.openProfile(restaurant),
      onRoute: (restaurant, mode) => discovery.routeRestaurant(restaurant, mode),
    },
  );

  activeFeature = {
    clearSelection: () => selectRestaurant(null),
    unmount() {
      directSearchDraft = searchArea.getDraft();
      discovery.destroy();
      searchArea.destroy();
    },
  };
  if (directSearchContext) discovery.search(directSearchContext, { restoreSelectionId: directSearchSelection?.id });
  else searchArea.search();
}

function renderRecommendationRoute() {
  document.title = 'Food Decision - Gợi ý món phù hợp';
  selectedRestaurant = null;
  shell.setSelection(null);
  shell.setBackAction({ visible: true, label: 'Trang chủ' });
  activeFeature = mountRecommendation(shell.main, {
    initialPreset: currentSearchContext?.preferences?.isColdStart ? 'cold-start' : 'returning',
    onSubmit(searchContext) {
      currentSearchContext = searchContext;
      shell.showToast('Đã tạo yêu cầu gợi ý và chuyển sang bảng xếp hạng.', 'success');
      navigate('/results');
    },
    onSwitchMode() {
      navigate('/search');
    },
  });
}

function renderResultsRoute() {
  document.title = 'Food Decision - Kết quả được xếp hạng';
  selectedRestaurant = null;
  shell.setSelection(null);
  shell.setBackAction({ visible: true, label: 'Sở thích & bối cảnh' });
  activeFeature = mountResults(shell.main, {
    searchContext: currentSearchContext,
    initialScenario: currentSearchContext?.preferences?.isColdStart ? 'cold-start' : 'recommendation',
    onSelectRestaurant(restaurant) {
      selectedRestaurant = restaurant;
      shell.setSelection(restaurant ? {
        label: 'Quán được chọn từ bảng xếp hạng',
        name: restaurant.name,
        actionLabel: 'Xem thực đơn',
      } : null);
      if (restaurant) shell.showToast(`Đã chọn ${restaurant.name}.`, 'success');
    },
    onOpenDetail(restaurant) {
      selectedRestaurant = restaurant;
      restaurantReturnRoute = '/results';
      navigate('/restaurant-detail');
    },
    onOpenFeedback() {
      shell.showToast('Feature Feedback chưa được tích hợp vào main.', 'info');
    },
    onChangeSearchContext() {
      navigate('/recommendation');
    },
  });
}

function renderMenuRoute() {
  prepareRestaurantMeal();
  document.title = `Food Decision - ${selectedRestaurant.name}`;
  shell.setSelection(null);
  shell.setBackAction({
    visible: true,
    label: { '/results': 'Kết quả xếp hạng', '/search-map': 'Bản đồ tìm quán' }[restaurantReturnRoute] ?? 'Kết quả tìm quán',
  });
  activeFeature = mountMenu(shell.main, {
    restaurant: menuRestaurant(selectedRestaurant),
    menu: currentMenu,
    initialSelections: selectedMenuItems,
    onSelectionChange(selections, menuItems) {
      selectedMenuItems = selections.filter((selection) => selection.quantity > 0);
      currentMenu = menuItems;
      const quantity = totalSelectedQuantity();
      shell.setSelection(quantity > 0 ? {
        label: 'Món đã chọn',
        name: `${quantity} phần tại ${selectedRestaurant.name}`,
        actionLabel: 'Kiểm tra ngân sách',
      } : null);
    },
  });

  const quantity = totalSelectedQuantity();
  if (quantity > 0) {
    shell.setSelection({
      label: 'Món đã chọn',
      name: `${quantity} phần tại ${selectedRestaurant.name}`,
      actionLabel: 'Kiểm tra ngân sách',
    });
  }
}

function renderBudgetRoute() {
  prepareRestaurantMeal();
  document.title = `Food Decision - Ngân sách tại ${selectedRestaurant.name}`;
  shell.setSelection(null);
  shell.setBackAction({ visible: true, label: 'Thực đơn' });

  const recommendationBudget = currentSearchContext?.budget;
  activeFeature = mountBudget(shell.main, {
    restaurant: menuRestaurant(selectedRestaurant),
    menu: currentMenu,
    initialSelections: selectedMenuItems,
    initialDinerCount: currentSearchContext?.dinerCount ?? 2,
    initialBudget: recommendationBudget?.amount ?? 200000,
    initialBudgetMode: recommendationBudget?.mode === 'perPerson' ? 'perPerson' : 'total',
  });
}

function renderRoute() {
  shell.setLoading(false);
  activeFeature?.unmount?.();
  activeFeature = null;

  const route = currentRoute();
  if (route === '/') renderHomeRoute();
  else if (route === '/search' || route === '/search-map') renderSearchRoute(route);
  else if (route === '/recommendation') renderRecommendationRoute();
  else if (route === '/results') renderResultsRoute();
  else if (route === '/restaurant-detail' || route === '/menu') renderMenuRoute();
  else if (route === '/budget') renderBudgetRoute();
  else { navigate('/'); return; }

  window.scrollTo({ top: 0, behavior: 'auto' });
  shell.focusMain();
}

window.addEventListener('hashchange', renderRoute);
renderRoute();
