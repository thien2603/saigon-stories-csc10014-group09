import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { escapeHTML } from './icons.js';
import { compactFootprint } from './cluster-geometry.js';
import { DAY_COLORS } from './data.js';

export function createTravelMap(host, { places = [], route = false, origin = null, destination = null, segments = null, cluster = null, dayAreas = [], dayIndex = 0, onSelect = () => {}, selectedId = null } = {}) {
  places = places.filter((place) => Number.isFinite(place.lat) && Number.isFinite(place.lng));
  if (origin && (!Number.isFinite(origin.lat) || !Number.isFinite(origin.lng))) origin = null;
  let destroyed = false;
  let fitting = false;
  let view = cluster ? 'cluster' : 'route';
  const map = L.map(host, { zoomControl: false, scrollWheelZoom: false, fadeAnimation: false, zoomAnimation: false, markerZoomAnimation: false }).setView([10.7768, 106.7008], 14);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  map.on('dragstart', () => { view = 'manual'; });
  map.on('zoomstart', () => { if (!fitting) view = 'manual'; });
  let failed = false;
  const layer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
  }).addTo(map);
  layer.on('tileerror', () => { if (!failed) { failed = true; host.dataset.tileError = 'true'; } });
  const footprint = cluster ? cluster.footprint || compactFootprint(places) : null;
  const otherAreas = dayAreas.flatMap((area, i) => area && i !== dayIndex ? [L.circle([area.lat, area.lng], {radius:area.radiusKm * 1000,
    className:'travel-other-cluster', color:DAY_COLORS[i % DAY_COLORS.length], weight:1.5, dashArray:'5 7', fillOpacity:.04, interactive:false}).addTo(map)] : []);
  const clusterLayer = footprint ? L.circle([footprint.lat, footprint.lng], { radius: footprint.radiusKm * 1000,
    className: 'travel-cluster-boundary', color: '#39775d', weight: 2.5, dashArray: '7 5', fillOpacity: .07, interactive: false }).addTo(map) : null;
  dayAreas.forEach((area, i) => {
    if (!area) return;
    L.marker([area.lat + area.radiusKm / 111.2, area.lng], {interactive:false, keyboard:false,
      icon:L.divIcon({className:'travel-area-label',html:`<span>Ngày ${i + 1}</span>`,iconSize:[64,24],iconAnchor:[32,12]})}).addTo(map);
  });
  const markers = new Map();
  places.forEach((place, index) => {
    const markerLabel = place.isSimulatedLocation ? `${place.name} · vị trí ước tính` : place.name;
    const marker = L.marker([place.lat, place.lng], { title: markerLabel, keyboard: true,
      icon: L.divIcon({ className: 'travel-marker', html: `<span class="marker-pin${place.id === selectedId ? ' is-selected' : ''}" style="--pin:${place.status === 'done' ? '#418b73' : place.color || '#ed715a'}"><b>${place.status === 'done' ? '✓' : index + 1}</b></span>`, iconSize: [34, 42], iconAnchor: [17, 41] }),
    }).addTo(map);
    marker.bindTooltip(escapeHTML(markerLabel), { direction: 'top', offset: [0, -36] });
    marker.on('click', () => onSelect(place.id));
    markers.set(place.id, marker);
  });
  let line;
  if (origin) L.circleMarker([origin.lat, origin.lng], { radius: 7, color: '#fff', fillColor: '#3b4554', fillOpacity: 1, weight: 3 }).addTo(map).bindTooltip(escapeHTML(origin.name));
  if (route && segments?.length) {
    segments.filter(segment=>!segment.userTransit).forEach((segment) => L.geoJSON({ type: 'LineString', coordinates: segment.geometry }, { style: { color: segment.mode === 'walking' ? '#418b73' : '#ed715a', weight: 4, opacity: 0.85 } }).addTo(map));
  } else if (route && places.length) {
    const points = [...(origin ? [origin] : []), ...places, ...((destination || origin) ? [destination || origin] : [])].map((place) => [place.lat, place.lng]);
    line = L.polyline(points, { color: '#ed715a', weight: 4, opacity: 0.8, dashArray: '7 9', lineCap: 'round' }).addTo(map);
  }
  if (destination && (destination.lat !== origin?.lat || destination.lng !== origin?.lng)) L.circleMarker([destination.lat, destination.lng], { radius: 7, color: '#fff', fillColor: '#418b73', fillOpacity: 1, weight: 3 }).addTo(map).bindTooltip(escapeHTML(destination.name));
  function fitView(kind) {
    const points = [...places, ...(origin ? [origin] : []), ...(destination ? [destination] : []), ...(segments || []).flatMap((segment) => segment.geometry.map(([lng, lat]) => ({ lat, lng })))].map((place) => [place.lat, place.lng]);
    const bounds = points.length ? L.latLngBounds(points) : L.latLngBounds([]);
    if ((kind === 'cluster' || kind === 'areas') && clusterLayer) bounds.extend(clusterLayer.getBounds());
    if (kind === 'areas') otherAreas.forEach((area) => bounds.extend(area.getBounds()));
    view = kind;
    fitting = true;
    try {
      if (bounds.isValid()) map.fitBounds(bounds, { paddingTopLeft: [35, 90], paddingBottomRight: [35, 135], maxZoom: 15, animate: false });
    } finally { fitting = false; }
  }
  const fit = () => fitView('route');
  const fitCluster = () => fitView(clusterLayer ? 'cluster' : 'route');
  fitView(view);
  const resize = new ResizeObserver(() => {
    if (destroyed) return;
    map.invalidateSize({ pan: false });
    if (view !== 'manual') fitView(view);
  });
  resize.observe(host);
  return {
    fit, fitCluster, fitAreas: () => fitView('areas'),
    focus(id) {
      const place = places.find((item) => item.id === id);
      if (!place) return;
      view = 'manual';
      markers.forEach((marker, markerId) => marker.getElement()?.querySelector('.marker-pin')?.classList.toggle('is-selected', markerId === id));
      map.panTo([place.lat, place.lng], { animate: false }); markers.get(id)?.openTooltip();
    },
    destroy() { destroyed = true; resize.disconnect(); map.stop(); map.remove(); },
  };
}
