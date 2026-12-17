import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { boundsForRadius, isValidPoint } from '../../core/geo.js';
import { mapsSearchUrl } from '../../core/place-source.js';

const FOOD_CATEGORIES = new Map([
  ['restaurant', 'Nhà hàng'], ['fast_food', 'Đồ ăn nhanh'], ['cafe', 'Cà phê'], ['food_court', 'Khu ăn uống'],
]);

export function osmTilesForArea({ searchArea, searchCenter }, zoom) {
  const bounds = searchArea.bounds ?? boundsForRadius(searchCenter, searchArea.radiusKm);
  const tileCount = 2 ** zoom;
  const tileIndex = (fraction) => Math.max(0, Math.min(tileCount - 1, Math.floor(tileCount * fraction)));
  const tileX = (lng) => tileIndex((lng + 180) / 360);
  const tileY = (lat) => tileIndex((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2);
  const west = tileX(bounds.west);
  const east = tileX(bounds.east);
  const north = tileY(bounds.north);
  const south = tileY(bounds.south);
  const columns = bounds.west <= bounds.east ? east - west + 1 : tileCount - west + east + 1;
  if (columns * (south - north + 1) > 36) {
    throw new Error('Vùng tìm OpenStreetMap quá rộng. Hãy phóng to bản đồ hoặc giảm bán kính.');
  }

  const tiles = [];
  for (let column = 0; column < columns; column += 1) {
    const x = (west + column) % tileCount;
    for (let y = north; y <= south; y += 1) tiles.push({ x, y, zoom });
  }
  return tiles;
}

export function osmRestaurant(properties, location) {
  const category = FOOD_CATEGORIES.get(properties.subclass) ?? FOOD_CATEGORIES.get(properties.class);
  const name = properties.name?.trim();
  if (!name || !category || !isValidPoint(location)) return null;
  return {
    id: `osm-${name}-${location.lat.toFixed(5)}-${location.lng.toFixed(5)}`,
    provider: 'osm',
    name,
    category,
    address: '',
    location,
    rating: null,
    openingStatus: 'unknown',
    mapsUrl: mapsSearchUrl(`${name} gần ${location.lat},${location.lng}`),
  };
}

export function readOsmTile(bytes, { x, y, zoom }) {
  const poi = new VectorTile(new PbfReader(bytes)).layers.poi;
  const restaurants = [];
  for (let i = 0; i < (poi?.length ?? 0); i += 1) {
    const feature = poi.feature(i);
    if (!FOOD_CATEGORIES.has(feature.properties.class) && !FOOD_CATEGORIES.has(feature.properties.subclass)) continue;
    const [lng, lat] = feature.toGeoJSON(x, y, zoom).geometry.coordinates;
    const restaurant = osmRestaurant(feature.properties, { lat, lng });
    if (restaurant) restaurants.push(restaurant);
  }
  return restaurants;
}
