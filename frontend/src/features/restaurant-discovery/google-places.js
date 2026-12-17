import { boundsForRadius } from '../../core/geo.js';
import { mapsSearchUrl } from '../../core/place-source.js';

const FIELDS = ['id', 'displayName', 'formattedAddress', 'location', 'rating', 'userRatingCount', 'businessStatus', 'attributions'];
const RESULT_LIMIT = 20;

export async function searchGoogleRestaurants({ Place, SearchNearbyRankPreference }, context) {
  const { query, openNow, searchArea, searchCenter, sortBy, minRating } = context;
  const options = { fields: FIELDS, maxResultCount: RESULT_LIMIT, language: 'vi' };
  const { places } = searchArea.mode === 'circle' && !query && !openNow && !minRating
    ? await Place.searchNearby({
      ...options,
      includedTypes: ['restaurant'],
      locationRestriction: { center: searchCenter, radius: searchArea.radiusKm * 1000 },
      rankPreference: sortBy === 'distance' ? SearchNearbyRankPreference.DISTANCE : SearchNearbyRankPreference.POPULARITY,
    })
    : await Place.searchByText({
      ...options, textQuery: query || 'quán ăn', includedType: 'restaurant', useStrictTypeFiltering: true,
      locationRestriction: searchArea.bounds ?? boundsForRadius(searchCenter, searchArea.radiusKm),
      ...(openNow ? { isOpenNow: true } : {}),
      ...(minRating ? { minRating } : {}),
    });

  return places.filter((place) => place.id && place.displayName && place.location)
    .filter((place) => place.businessStatus !== 'CLOSED_PERMANENTLY')
    .map((place) => ({
      provider: 'google',
      id: place.id,
      name: place.displayName,
      address: place.formattedAddress ?? '',
      location: place.location.toJSON(),
      rating: place.rating ?? null,
      reviewCount: place.userRatingCount ?? null,
      openingStatus: place.businessStatus === 'CLOSED_TEMPORARILY' ? 'closed' : openNow ? 'open' : 'unknown',
      mapsUrl: mapsSearchUrl(place.displayName, place.id),
      attributions: place.attributions ?? [],
    }));
}


