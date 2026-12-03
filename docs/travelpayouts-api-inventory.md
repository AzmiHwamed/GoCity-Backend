# Travelpayouts API: what data we can actually get (tested 2026-12-01)

On 2026-12-01 I called every endpoint below once with Go City's own `TRAVELPAYOUTS_TOKEN`, sent in the
`X-Access-Token` header, read-only. The status shown is what came back for us. Example route: LIS → PAR, January 2027.

Sources:
- [Travelpayouts API reference (Slate)](https://travelpayouts.github.io/slate/): an older reference.
- Travelpayouts help center articles, found by search but not readable by our fetcher (HTTP 403):
  - [Aviasales Data API](https://support.travelpayouts.com/hc/en-us/articles/203956163)
  - [Price Map API](https://support.travelpayouts.com/hc/en-us/articles/203755406-Price-Map-API)
  - [Flight data in JSON](https://support.travelpayouts.com/hc/en-us/articles/360018907280-Data-in-json-format)
  - [Flights Search API](https://support.travelpayouts.com/hc/en-us/articles/30565016140434)
  - [GraphQL](https://support.travelpayouts.com/hc/en-us/articles/4417975783314)
  - [Booking statistics API](https://support.travelpayouts.com/hc/en-us/articles/360019864079-API-of-affiliate-programs-booking-statistics)
  - [Data API access requirements](https://support.travelpayouts.com/hc/en-us/articles/203956083-Requirements-for-Aviasales-data-API-access)

Important: all flight prices are **cached prices that Aviasales users found recently** (the last 48 hours up to a few days), not live
availability. Prices are per passenger. Each result has a `link` that opens the offer on Aviasales.

## 1. Flight prices (Aviasales Data API v3), works with our token

| Endpoint | What it gives | Fields per result |
|---|---|---|
| `GET /aviasales/v3/prices_for_dates` (**used by Go City**) | Cheapest tickets for a route and a date or month, one-way or round trip, filters for direct flights | price, airline, flight_number, origin / destination (city), origin_airport / destination_airport, departure_at, return_at, transfers, return_transfers, duration, duration_to, duration_back, gate (selling agency), link |
| `GET /aviasales/v3/grouped_prices` | **Price calendar**: cheapest per day (`group_by=departure_at`) or per month (`group_by=month`) | same fields, keyed by date/month (23 days / 10 months returned for LIS→PAR) |
| `GET /aviasales/v3/get_latest_prices` | Latest prices found for a route or from a city | depart_date, return_date, value, gate, found_at, trip_class, number_of_changes, duration, distance, actual |
| `GET /aviasales/v3/search_by_price_range` | Flights between a min and max price ("under €100") | origin_code/name/airport, destination_code/name/airport, departure_at, price, transfers, duration, link |
| `GET /aviasales/v3/get_special_offers` | Airline **special offers / deals** from a city | title, mini_title, airline, airline_title, origin/destination (+ names), departure_at, flight_number, duration, price, link (9 offers from LIS) |

## 2. Flight prices (GraphQL), works with our token and is the most detailed
`POST https://api.travelpayouts.com/graphql/v1/query`

Queries: `prices_one_way`, `prices_round_trip`, `special_offers_one_way`, `special_offers_round_trip`, `weekend_prices_round_trip`.

**Filters:**
- origin and destination (city, airport or country)
- exact dates or months, date ranges
- trip length, min/max price
- direct only, "convenient" only, no low-cost, no visa needed at the transfer, with baggage
- trip class

Grouping: by departure date, by direction, dates, or year-month.
Sorting: price, price per km, popularity, discount.

**Fields per offer:**
- **Price and fare:** price and currency, `gate` (agency), main airline, `discount` (% below usual), with_baggage and baggage_code (for example `0PC` = no checked bag)
- **Trip:** trip duration in days, number of changes, `convenient`, no_lowcost, no_night_change, no_visa_at_transfer, distance, popularity (`route_weight`), found_at, ticket_link
- **Segments** (out and back): departure_at, **arrival_at**
- **Flight legs:** origin, destination, departure_at, **arrival_at**, flight_number, **operating_carrier**, **aircraft_code**
- **Transfers:** airport, layover duration, night_transfer, visa_required

Tested: LIS→PAR returned Ryanair FR1083 on a 73H (Boeing 737-800), arriving 18:55, no checked bag, 54% below the usual price, sold by Wingie.

## 3. Older price endpoints (v1 / v2), still answer with our token
- `v2/prices/latest`: latest prices
- `v2/prices/month-matrix`: a price for every day of a month (30 rows)
- `v2/prices/week-matrix`: ±3 days around the chosen dates (7 rows)
- `v2/prices/nearest-places-matrix`: **nearby airports/cities** for the same trip, with gate, main_airline, duration, link
- `v1/prices/cheap`, `v1/prices/direct`: cheapest tickets, and non-stop only
- `v1/prices/calendar`: a price per day (69 days)
- `v1/prices/monthly`: a price per month
- `v1/city-directions`: **the most popular destinations from a city**, with prices (29 from LIS)
- `v1/airline-directions`: an airline's most popular routes

## 4. Reference data (no token needed), works
- `data/en/countries.json` (253): name, currency, translations
- `data/en/cities.json` (9,653): coordinates, time zone, has_flightable_airport
- `data/en/airports.json` (10,379): city, coordinates, time zone, flightable
- `data/en/airlines.json` (1,183): name, **is_lowcost**
- `data/planes.json` (310): aircraft code → name
- `data/routes.json` (64,965 routes): airline, from/to airports, codeshare, aircraft
- `autocomplete.travelpayouts.com/places2`: city and airport autocomplete (**used by Go City**)
- `www.travelpayouts.com/whereami`: visitor's nearest city from their IP (it answered "Tunis")
- Airline logos: `https://pics.avs.io/{w}/{h}/{IATA}.png` (**used by Go City**)
- `airlines_alliances.json`: **404, gone**

## 5. Your account data, works with our token
- `GET /statistics/v1/get_fields_list` (plus the query endpoint): every click, booking and commission. Fields: campaign (program), action_id, price and profit (EUR/USD/RUB, paid or processing), state, date/hour/month, **sub_id / long_sub_id**, page_url, referrer_domain, user_country, user_device_type, is_bot, traffic_source, product_type…
- `GET /finance/v2/get_user_balance`: your balance (currently 0 EUR / 0 USD)
- `GET /finance/v2/get_user_payments`: your payouts (none yet)

## 6. Not available / needs approval
- **Hotels (Hotellook API):** `engine.hotellook.com` returns 404. The old hotel data API no longer works, so hotels have to come from another source (Google Places, as now) plus hotel partner links.
- **Live flight search** (`POST /v1/flight_search` + results + booking link): real-time prices from all agencies. Needs approval from Travelpayouts support. According to the older Slate reference, the rules are:
  - user-initiated searches only, called from the server
  - 200 searches per hour per IP
  - conversion targets of about 9% search → click and 5% click → sale
  - results are valid for 15 minutes
- **eSIM, hotels, tours, cars, insurance programs:** Travelpayouts gives affiliate **links** for these. Their prices and plans come from the partner's own API (for example the Airalo Partner API), not from Travelpayouts.
- **Aviasales app links:** no API and no public URL format. The partner creates them in the dashboard (Aviasales program > Tools > Links: an "all apps" page on aviasales.app, iOS / App Store, Android / Google Play). A user who installs the app from them is assigned to the partner for life (30-day cookie). Go City reads them from `AVIASALES_APP_LINK`, `AVIASALES_APP_IOS_LINK` and `AVIASALES_APP_ANDROID_LINK`, serves them tracked from `GET /booking/app-link` (sub_id screen `app`) and hides the banner while they are empty. Source: Travelpayouts blog, "Earn Lifetime Commissions for Users of the Aviasales App" (18 Jan 2021).
