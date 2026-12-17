import { APP_CONFIG } from '../../core/config.js';
import { loadGoogleMaps } from '../../core/google-maps.js';
import { isValidPoint } from '../../core/geo.js';

export async function mountGoogleMap(element, options) {
  const maps = await loadGoogleMaps();
  const [{ Map, Circle, Rectangle, InfoWindow }, { AdvancedMarkerElement }] = await Promise.all([
    maps.importLibrary('maps'), maps.importLibrary('marker'),
  ]);
  if (!element.isConnected) return null;
  const map = new Map(element, {
    center: options.viewport.center, zoom: options.viewport.zoom,
    mapId: APP_CONFIG.googleMapsMapId, minZoom: 2, maxZoom: 19,
    gestureHandling: 'cooperative', mapTypeControl: false, streetViewControl: false,
    fullscreenControl: false, scaleControl: true, clickableIcons: true,
  });
  const popup = new InfoWindow({ maxWidth: 240 });
  const pins = new globalThis.Map();
  const overlays = {};
  let userMoved = false;
  let moving = false;

  function move(callback) {
    moving = true;
    userMoved = false;
    callback();
  }
  function startUserMove() {
    moving = false;
    userMoved = true;
  }
  map.addListener('dragstart', startUserMove);
  map.addListener('zoom_changed', () => { if (!moving) userMoved = true; });
  element.addEventListener('keydown', (event) => {
    if (event.target === element || !event.target.closest('button, a, [role="button"]')) {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) startUserMove();
    }
  });
  map.addListener('idle', () => {
    moving = false;
    options.onIdle(userMoved);
    userMoved = false;
  });
  map.addListener('click', ({ latLng, placeId }) => {
    if (!placeId && latLng) options.onPick(latLng.toJSON());
  });

  function drawOverlay(key, shape, color) {
    overlays[key]?.setMap(null);
    const style = { map, clickable: false, strokeColor: color, strokeWeight: 2, fillColor: color, fillOpacity: 0.07 };
    overlays[key] = !shape ? null : shape.bounds
      ? new Rectangle({ ...style, bounds: shape.bounds })
      : new Circle({ ...style, center: shape.center, radius: shape.radius });
  }

  function clearPins() {
    popup.close();
    for (const { marker } of pins.values()) marker.map = null;
    pins.clear();
  }

  return {
    getViewport: () => ({ center: map.getCenter()?.toJSON() ?? options.viewport.center, zoom: map.getZoom() }),
    getBounds: () => map.getBounds()?.toJSON(),
    setView: (center) => move(() => { map.setCenter(center); map.setZoom(13); }),
    drawArea(key, context, color) {
      const bounds = context?.searchArea.mode === 'bbox' ? context.searchArea.bounds : null;
      drawOverlay(key, context && { bounds, center: context.searchCenter, radius: context.searchArea.radiusKm * 1000 }, color);
      if (key === 'draft') {
        drawOverlay('center', context && { center: context.searchCenter, radius: 30 }, color);
      }
    },
    fitArea: () => {
      const bounds = overlays.applied?.getBounds();
      if (bounds) move(() => map.fitBounds(bounds, 24));
    },
    setLocation: (location, color) => {
      drawOverlay('accuracy', location && { center: location, radius: location.accuracyMeters }, color);
      drawOverlay('location', location && { center: location, radius: 25 }, color);
    },
    setRestaurants(restaurants) {
      clearPins();
      restaurants.forEach((restaurant, index) => {
        if (!isValidPoint(restaurant.location)) return;
        const marker = new AdvancedMarkerElement({
          map, position: restaurant.location, gmpClickable: true, title: restaurant.name,
        });
        marker.classList.add('search-area-google-marker');
        const body = document.createElement('span');
        body.className = 'search-area-google-pin-body';
        const pin = document.createElement('span');
        pin.className = 'search-area-pin';
        pin.classList.toggle('search-area-pin--pending', restaurant.pendingReasons.length > 0);
        pin.textContent = index + 1;
        pin.setAttribute('aria-hidden', 'true');
        const name = document.createElement('span');
        name.className = 'search-area-google-tooltip';
        name.textContent = restaurant.name;
        name.setAttribute('aria-hidden', 'true');
        body.append(pin, name);
        marker.append(body);
        marker.addEventListener('gmp-click', () => options.onSelect(restaurant));
        marker.addEventListener('pointerenter', () => { marker.zIndex = 1000; });
        marker.addEventListener('pointerleave', () => { marker.zIndex = null; });
        pins.set(restaurant.id, { marker, restaurant, pin });
      });
    },
    selectRestaurant(id, { pan }) {
      for (const [markerId, { pin }] of pins) pin.classList.toggle('search-area-pin--selected', markerId === id);
      const entry = pins.get(id);
      if (!entry) { popup.close(); return; }
      if (pan || !map.getBounds()?.contains(entry.restaurant.location)) {
        move(() => {
          map.setCenter(entry.restaurant.location);
          map.panBy(0, -element.clientHeight * 0.18);
        });
      }
      popup.setContent(options.popupContent(entry.restaurant));
      popup.open({ map, anchor: entry.marker, shouldFocus: false });
    },
    destroy() {
      clearPins();
      for (const overlay of Object.values(overlays)) overlay?.setMap(null);
      maps.event.clearInstanceListeners(map);
      element.replaceChildren();
    },
  };
}
