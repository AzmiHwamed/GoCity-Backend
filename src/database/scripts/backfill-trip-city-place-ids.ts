/**
 * Replaces missing and demo-only trip city place IDs with real Google Places IDs.
 *
 * Usage:
 *   npm run backfill:trip-city-place-ids            # report proposed changes only
 *   npm run backfill:trip-city-place-ids -- --apply  # write the changes
 *
 * Requires DB_* and GOOGLE_PLACES_API_KEY in .env.  The default dry run is
 * deliberate: review the output before updating a production database.
 */
import 'dotenv/config';
import dataSource from '../data-source';

const GOOGLE_PLACES_API = 'https://places.googleapis.com/v1';
const APPLY = process.argv.includes('--apply');

interface TripRow {
  id: number;
  city: string;
  country: string | null;
  cityPlaceId: string | null;
}

interface GooglePlace {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  addressComponents?: { longText?: string; types?: string[] }[];
}

async function findCity(
  city: string,
  country: string | null,
  apiKey: string,
): Promise<GooglePlace | null> {
  const query = country ? `${city}, ${country}` : city;
  // Autocomplete restricted to `(cities)` avoids assigning a same-named hotel,
  // restaurant, or landmark that a text search could return first.
  const autocomplete = await fetch(`${GOOGLE_PLACES_API}/places:autocomplete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': 'suggestions.placePrediction.placeId',
    },
    body: JSON.stringify({ input: query, includedPrimaryTypes: ['(cities)'], languageCode: 'en' }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!autocomplete.ok)
    throw new Error(`Google Places returned ${autocomplete.status} for ${query}`);
  const placeId = (
    (await autocomplete.json()) as {
      suggestions?: { placePrediction?: { placeId?: string } }[];
    }
  ).suggestions?.[0]?.placePrediction?.placeId;
  if (!placeId) return null;

  const details = await fetch(
    `${GOOGLE_PLACES_API}/places/${encodeURIComponent(placeId)}?languageCode=en`,
    {
      headers: {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'id,displayName,formattedAddress,location,addressComponents',
      },
      signal: AbortSignal.timeout(8_000),
    },
  );
  if (!details.ok) throw new Error(`Google Places details returned ${details.status} for ${query}`);
  return (await details.json()) as GooglePlace;
}

async function main(): Promise<void> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) throw new Error('GOOGLE_PLACES_API_KEY is required');

  await dataSource.initialize();
  try {
    const trips = await dataSource.query<TripRow[]>(
      `SELECT id, city, country, city_place_id AS cityPlaceId
       FROM trips
       WHERE city IS NOT NULL AND TRIM(city) <> ''
         AND (city_place_id IS NULL OR TRIM(city_place_id) = '' OR city_place_id LIKE 'demo-%')
       ORDER BY id`,
    );
    console.log(`${APPLY ? 'Applying' : 'Dry run:'} ${trips.length} trip(s) need a city place ID.`);

    let updated = 0;
    let unresolved = 0;
    for (const trip of trips) {
      try {
        const place = await findCity(trip.city, trip.country, apiKey);
        if (!place?.id) {
          unresolved++;
          console.warn(
            `#${trip.id}: no Google result for ${trip.city}${trip.country ? `, ${trip.country}` : ''}`,
          );
          continue;
        }

        const country =
          place.addressComponents?.find((component) => component.types?.includes('country'))
            ?.longText ?? trip.country;
        const description = `#${trip.id}: ${trip.city} -> ${place.id} (${place.displayName?.text ?? place.formattedAddress ?? 'unnamed'})`;
        if (!APPLY) {
          console.log(description);
          continue;
        }

        // Repeat the legacy-value check so a concurrent user edit cannot be overwritten.
        const result = await dataSource.query<{ affectedRows?: number }[]>(
          `UPDATE trips
           SET city_place_id = ?, city_latitude = ?, city_longitude = ?, country = ?
           WHERE id = ?
             AND (city_place_id IS NULL OR TRIM(city_place_id) = '' OR city_place_id LIKE 'demo-%')`,
          [
            place.id,
            place.location?.latitude ?? null,
            place.location?.longitude ?? null,
            country,
            trip.id,
          ],
        );
        if (result[0]?.affectedRows) {
          updated++;
          console.log(description);
        } else {
          console.warn(
            `#${trip.id}: skipped because its city_place_id changed during the backfill`,
          );
        }
      } catch (error) {
        unresolved++;
        console.warn(`#${trip.id}: ${(error as Error).message}`);
      }
    }
    console.log(`${APPLY ? `Updated ${updated}` : 'Dry run complete'}; ${unresolved} unresolved.`);
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
