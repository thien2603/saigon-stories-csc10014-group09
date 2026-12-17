// Display footprint for old saved trips too. Road limits remain server-validated.
const R = 6371, rad = (n) => n * Math.PI / 180, deg = (n) => n * 180 / Math.PI;
export function compactFootprint(places) {
  const valid = places.filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng));
  if (!valid.length) return null;
  const lat0 = valid.reduce((s, p) => s + p.lat, 0) / valid.length;
  const lng0 = valid.reduce((s, p) => s + p.lng, 0) / valid.length, scale = Math.cos(rad(lat0));
  const points = valid.map((p) => [R * rad(p.lng - lng0) * scale, R * rad(p.lat - lat0)]);
  const circles = points.map(([x, y]) => [x, y, 0]);
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
    const a = points[i], b = points[j];
    circles.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.hypot(a[0] - b[0], a[1] - b[1]) / 2]);
    for (let k = j + 1; k < points.length; k++) {
      const c = points[k], bx = b[0] - a[0], by = b[1] - a[1], cx = c[0] - a[0], cy = c[1] - a[1];
      const det = 2 * (bx * cy - by * cx);
      if (Math.abs(det) < 1e-12) continue;
      const bb = bx * bx + by * by, cc = cx * cx + cy * cy;
      const x = a[0] + (cy * bb - by * cc) / det, y = a[1] + (bx * cc - cx * bb) / det;
      circles.push([x, y, Math.hypot(x - a[0], y - a[1])]);
    }
  }
  const best = circles.filter(([x, y, r]) => points.every(([a, b]) => Math.hypot(a - x, b - y) <= r + 1e-8)).sort((a, b) => a[2] - b[2])[0];
  const center = {lat: lat0 + deg(best[1] / R), lng: lng0 + deg(best[0] / (R * scale))};
  const distance = (p) => {
    const h = Math.sin(rad(p.lat - center.lat) / 2) ** 2 + Math.cos(rad(p.lat)) * Math.cos(rad(center.lat)) * Math.sin(rad(p.lng - center.lng) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
  };
  return {...center, radiusKm: Math.max(.15, Math.max(...valid.map(distance)) + .05), basis:'geographic-enclosing-circle', paddingMeters:50};
}

export function dayFootprint(day, catalog = []) {
  if (!day?.cluster) return null;
  return day.cluster.footprint || compactFootprint((day.stops || []).map((s) => s.place || catalog.find((p) => p.id === s.placeId)));
}
