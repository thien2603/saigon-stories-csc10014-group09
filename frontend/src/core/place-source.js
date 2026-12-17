export const OSM_ATTRIBUTION = '<a href="https://openfreemap.org/" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> · <a href="https://openmaptiles.org/" target="_blank" rel="noopener noreferrer">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>';

export function mapsSearchUrl(query, placeId) {
  const url = new URL('https://www.google.com/maps/search/');
  url.search = new URLSearchParams({ api: '1', query });
  if (placeId) url.searchParams.set('query_place_id', placeId);
  return url.href;
}

export function providerAttribution(restaurant) {
  const container = document.createElement('span');
  const label = document.createElement('span');
  label.className = 'google-maps-attribution';
  label.translate = false;
  label.textContent = 'Google Maps';
  container.append(label);
  for (const { provider, providerURI } of restaurant.attributions ?? []) {
    if (!provider) continue;
    const source = document.createElement(/^https?:\/\//i.test(providerURI ?? '') ? 'a' : 'span');
    source.textContent = provider;
    if (source instanceof HTMLAnchorElement) {
      source.href = providerURI;
      source.target = '_blank';
      source.rel = 'noopener noreferrer';
    }
    container.append(' · ', source);
  }
  return container;
}
