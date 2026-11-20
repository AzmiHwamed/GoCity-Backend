/**
 * Development data for the Discover feeds and trip workspace.
 * Usage: npm run seed:demo
 *
 * Safe to run repeatedly: it updates the named demo accounts/trips instead of adding duplicates.
 * All demo accounts use the password from DEMO_PASSWORD, or `DemoPass123!` by default.
 */
import * as bcrypt from 'bcryptjs';
import { createHash, randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { mkdir, unlink, writeFile } from 'fs/promises';
import { join } from 'path';
import { Media, MediaType } from '../../modules/media/entities/media.entity';
import { UPLOAD_DIR } from '../../modules/media/media.constants';
import dataSource from '../data-source';
import { SALT_ROUNDS } from '../../modules/users/users.service';
import { User, UserRole } from '../../modules/users/entities/user.entity';
import { Trip } from '../../modules/trips/entities/trip.entity';
import { TripActivity } from '../../modules/trips/entities/trip-activity.entity';
import { TripExpense } from '../../modules/trips/entities/trip-expense.entity';
import { TripMember } from '../../modules/trips/entities/trip-member.entity';
import { TripTip } from '../../modules/trips/entities/trip-tip.entity';
import {
  ActivityKind,
  ExpenseCategory,
  Transportation,
  TripMemberRole,
  TripVisibility,
} from '../../modules/trips/trip.enums';

type DemoUser = Pick<User, 'firstName' | 'lastName' | 'email' | 'role'> &
  Partial<Pick<User, 'organizationName' | 'organizationLocationName' | 'organizationLatitude' | 'organizationLongitude'>>;

type DemoTrip = Omit<Partial<Trip>, 'ownerId'> & {
  name: string;
  ownerEmail: string;
  startDate: string;
  endDate: string;
  city: string;
  cityPlaceId: string;
  country: string;
  visibility: TripVisibility;
};

/**
 * Real, specific photos per destination (landmarks, streets, food), reviewed by hand. Credits and
 * licences for every photo are in seed-photos.json (Wikimedia Commons CC licences, Unsplash License).
 * Each trip gets PHOTOS_PER_TRIP of its city's photos, starting at a different one per trip, so trips
 * in the same city look different; the first is the cover.
 */
type SeedPhoto = { subject: string; url: string; source: string; author: string; license: string };
const CITY_PHOTOS: Record<string, SeedPhoto[]> = JSON.parse(readFileSync(join(__dirname, 'seed-photos.json'), 'utf8'));
const PHOTOS_PER_TRIP = 2;
const SEED_PHOTO_PREFIX = 'seed-photo-';
const photoKey = (photo: SeedPhoto) => `${SEED_PHOTO_PREFIX}${createHash('sha1').update(photo.url).digest('hex').slice(0, 16)}.jpg`;
const photosForTrip = (city: string, tripIndex: number): SeedPhoto[] => {
  const pool = CITY_PHOTOS[city] ?? [];
  const count = Math.min(PHOTOS_PER_TRIP, pool.length);
  return Array.from({ length: count }, (_, i) => pool[(tripIndex * 3 + i) % pool.length]);
};

/** Downloads each photo at most once per run. null when offline or the photo is gone. */
const photoCache = new Map<string, Promise<Buffer | null>>();
function downloadPhoto(url: string): Promise<Buffer | null> {
  if (!photoCache.has(url)) {
    // Wikimedia sometimes drops a connection mid-download, so each photo gets up to 3 tries.
    const attempt = (left: number): Promise<Buffer | null> =>
      fetch(url, { headers: { 'User-Agent': 'GoCity demo seed (local development)' }, signal: AbortSignal.timeout(30_000) })
        .then(async (res) => (res.ok ? Buffer.from(await res.arrayBuffer()) : null))
        .catch(() => (left > 1 ? new Promise((r) => setTimeout(r, 1500)).then(() => attempt(left - 1)) : null));
    photoCache.set(url, attempt(3));
  }
  return photoCache.get(url)!;
}

const seedCode = (prefix: string, ownerId: number, name: string) =>
  `${prefix}${createHash('sha256').update(`${ownerId}:${name}`).digest('hex').slice(0, 14)}`;

const users: DemoUser[] = [
  { firstName: 'Maya', lastName: 'Santos', email: 'maya@example.test', role: UserRole.USER },
  { firstName: 'Noah', lastName: 'Bennett', email: 'noah@example.test', role: UserRole.USER },
  { firstName: 'Amina', lastName: 'Khaled', email: 'amina@example.test', role: UserRole.USER },
  {
    firstName: 'Sofia', lastName: 'Marin', email: 'hello@mediterraneo.example.test', role: UserRole.ORGANIZATION,
    organizationName: 'Mediterráneo Escapes', organizationLocationName: 'Amalfi, Italy', organizationLatitude: 40.634, organizationLongitude: 14.6027,
  },
  {
    firstName: 'Youssef', lastName: 'Ben Ali', email: 'team@atlas.example.test', role: UserRole.ORGANIZATION,
    organizationName: 'Atlas City Breaks', organizationLocationName: 'Marrakech, Morocco', organizationLatitude: 31.6295, organizationLongitude: -7.9811,
  },
  ...Array.from({ length: 24 }, (_, index) => ({
    firstName: ['Emma', 'Leo', 'Nina', 'Omar', 'Clara', 'Hugo'][index % 6],
    lastName: ['Wilson', 'Martin', 'Costa', 'Haddad', 'Rossi', 'Kim'][Math.floor(index / 6) % 6],
    email: `traveller${index + 1}@example.test`,
    role: UserRole.USER,
  })),
  ...Array.from({ length: 6 }, (_, index) => ({
    firstName: ['Elena', 'Rami', 'Lucia', 'Theo', 'Sara', 'Milo'][index],
    lastName: 'Travel Team',
    email: `agency${index + 1}@example.test`,
    role: UserRole.ORGANIZATION,
    organizationName: ['Coastal Stories', 'Northern Lights Co.', 'City Weekend Club', 'Alpine Routes', 'Nomad Notes', 'Island Pace'][index],
    organizationLocationName: ['Barcelona, Spain', 'Reykjavík, Iceland', 'Paris, France', 'Innsbruck, Austria', 'Istanbul, Türkiye', 'Athens, Greece'][index],
  })),
];

const trips: DemoTrip[] = [
  {
    name: 'Lisbon after the rain', ownerEmail: 'maya@example.test', startDate: '2026-11-12', endDate: '2026-11-15',
    city: 'Lisbon', cityPlaceId: 'demo-lisbon', country: 'Portugal', cityLatitude: 38.7223, cityLongitude: -9.1393,
    travelersCount: 2, budgetPerPerson: 420, hotelName: 'Baixa House', visibility: TripVisibility.PRIVATE,
    story: 'A slow four-day plan for tiled streets, miradouros and late dinners.',
  },
  {
    name: 'Our Lisbon trip', ownerEmail: 'noah@example.test', startDate: '2026-12-03', endDate: '2026-12-06',
    city: 'Lisbon', cityPlaceId: 'demo-lisbon', country: 'Portugal', cityLatitude: 38.7223, cityLongitude: -9.1393,
    travelersCount: 3, budgetPerPerson: 460, hotelName: 'Alfama Loft', visibility: TripVisibility.PUBLIC,
    story: 'A local-food-first Lisbon weekend, with room to wander.', actualSpentPerPerson: 438,
  },
  {
    name: 'Amalfi Coast, unhurried', ownerEmail: 'hello@mediterraneo.example.test', startDate: '2027-05-08', endDate: '2027-05-13',
    city: 'Amalfi', cityPlaceId: 'demo-amalfi', country: 'Italy', cityLatitude: 40.634, cityLongitude: 14.6027,
    travelersCount: 8, budgetPerPerson: 980, hotelName: 'Casa Marina', visibility: TripVisibility.PUBLIC,
    story: 'Five sun-washed days between Amalfi, Ravello and a long lunch in Cetara.',
  },
  {
    name: 'Marrakech at golden hour', ownerEmail: 'team@atlas.example.test', startDate: '2027-03-18', endDate: '2027-03-22',
    city: 'Marrakech', cityPlaceId: 'demo-marrakech', country: 'Morocco', cityLatitude: 31.6295, cityLongitude: -7.9811,
    travelersCount: 10, budgetPerPerson: 610, hotelName: 'Riad Atlas', visibility: TripVisibility.PUBLIC,
    story: 'A small-group city break built around gardens, makers and rooftops.',
  },
  {
    name: 'Kyoto in blossom season', ownerEmail: 'amina@example.test', startDate: '2027-04-02', endDate: '2027-04-06',
    city: 'Kyoto', cityPlaceId: 'demo-kyoto', country: 'Japan', cityLatitude: 35.0116, cityLongitude: 135.7681,
    travelersCount: 2, budgetPerPerson: 1180, hotelName: 'Gion Corner House', visibility: TripVisibility.PUBLIC,
    story: 'Early temples, quiet alleys and a spring picnic by the canal.',
  },
  ...Array.from({ length: 90 }, (_, index): DemoTrip => {
    const destinations = [
      { city: 'Barcelona', placeId: 'demo-barcelona', country: 'Spain', latitude: 41.3874, longitude: 2.1686 },
      { city: 'Paris', placeId: 'demo-paris', country: 'France', latitude: 48.8566, longitude: 2.3522 },
      { city: 'Rome', placeId: 'demo-rome', country: 'Italy', latitude: 41.9028, longitude: 12.4964 },
      { city: 'Istanbul', placeId: 'demo-istanbul', country: 'Türkiye', latitude: 41.0082, longitude: 28.9784 },
      { city: 'Reykjavík', placeId: 'demo-reykjavik', country: 'Iceland', latitude: 64.1466, longitude: -21.9426 },
      { city: 'Athens', placeId: 'demo-athens', country: 'Greece', latitude: 37.9838, longitude: 23.7275 },
      { city: 'Prague', placeId: 'demo-prague', country: 'Czechia', latitude: 50.0755, longitude: 14.4378 },
      { city: 'Seville', placeId: 'demo-seville', country: 'Spain', latitude: 37.3891, longitude: -5.9845 },
      { city: 'Lisbon', placeId: 'demo-lisbon', country: 'Portugal', latitude: 38.7223, longitude: -9.1393 },
      { city: 'Marrakech', placeId: 'demo-marrakech', country: 'Morocco', latitude: 31.6295, longitude: -7.9811 },
    ];
    const destination = destinations[index % destinations.length];
    const agency = index % 3 === 0;
    const ownerEmail = agency
      ? `agency${(index % 6) + 1}@example.test`
      : `traveller${(index % 24) + 1}@example.test`;
    const day = String((index % 25) + 1).padStart(2, '0');
    const duration = 2 + (index % 5);
    const endDay = String(Math.min(Number(day) + duration - 1, 28)).padStart(2, '0');
    const visibility = index % 17 === 0 ? TripVisibility.LINK : index % 13 === 0 ? TripVisibility.PRIVATE : TripVisibility.PUBLIC;
    return {
      name: `${destination.city} ${agency ? 'guided escape' : 'weekend notes'} #${index + 1}`,
      ownerEmail,
      startDate: `2027-${String((index % 10) + 1).padStart(2, '0')}-${day}`,
      endDate: `2027-${String((index % 10) + 1).padStart(2, '0')}-${endDay}`,
      city: destination.city,
      cityPlaceId: destination.placeId,
      country: destination.country,
      cityLatitude: destination.latitude,
      cityLongitude: destination.longitude,
      travelersCount: agency ? 6 + (index % 9) : 1 + (index % 4),
      budgetPerPerson: 260 + (index % 8) * 115,
      hotelName: `${destination.city} Stay ${index + 1}`,
      visibility,
      story: agency
        ? `A local team’s ${duration}-day route through ${destination.city}, with the essentials thoughtfully arranged.`
        : `A personal ${duration}-day plan for the corners of ${destination.city} worth slowing down for.`,
    };
  }),
];

async function seedDemo() {
  await dataSource.initialize();
  if ((process.env.DB_SYNCHRONIZE ?? 'true') === 'true') await dataSource.synchronize();
  try {
    const password = process.env.DEMO_PASSWORD ?? 'DemoPass123!';
    if (password.length < 8) throw new Error('DEMO_PASSWORD must be at least 8 characters');
    const [userRepo, tripRepo, memberRepo, activityRepo, expenseRepo, tipRepo, mediaRepo] = [
      dataSource.getRepository(User), dataSource.getRepository(Trip), dataSource.getRepository(TripMember),
      dataSource.getRepository(TripActivity), dataSource.getRepository(TripExpense), dataSource.getRepository(TripTip),
      dataSource.getRepository(Media),
    ];
    await mkdir(UPLOAD_DIR, { recursive: true });
    let photosAdded = 0;
    let photosMissing = 0;
    /** Gives the trip its own set of city photos (skipped when it already has exactly that set). */
    const seedPhotos = async (trip: Trip, ownerId: number, city: string, tripIndex: number) => {
      const wanted = photosForTrip(city, tripIndex);
      const existing = await mediaRepo.find({ where: { type: MediaType.TRIP, entityId: trip.id } });
      const seeded = existing.filter((m) => m.originalName.startsWith(SEED_PHOTO_PREFIX));
      const wantedKeys = wanted.map(photoKey);
      if (seeded.length === wantedKeys.length && seeded.every((m) => wantedKeys.includes(m.originalName))) return;
      // Replace only photos this script added; anything a user uploaded stays.
      for (const old of seeded) {
        await mediaRepo.delete(old.id);
        await unlink(join(UPLOAD_DIR, old.filename)).catch(() => undefined);
      }
      const saved: Media[] = [];
      for (const [position, photo] of wanted.entries()) {
        const buffer = await downloadPhoto(photo.url);
        if (!buffer) { photosMissing++; continue; }
        const filename = `${randomUUID()}.jpg`;
        await writeFile(join(UPLOAD_DIR, filename), buffer);
        saved.push(await mediaRepo.save(mediaRepo.create({
          filename, originalName: photoKey(photo), mimeType: 'image/jpeg', size: buffer.length,
          type: MediaType.TRIP, ownerId, entityId: trip.id, position: existing.length - seeded.length + position,
        })));
        photosAdded++;
      }
      if (saved[0]) await tripRepo.update(trip.id, { coverMediaId: saved[0].id });
    };
    const saveMembership = async (tripId: number, userId: number, role: TripMemberRole) => {
      const existing = await memberRepo.findOne({ where: { tripId, userId } });
      return memberRepo.save(existing ? Object.assign(existing, { role }) : memberRepo.create({ tripId, userId, role }));
    };

    const accounts = new Map<string, User>();
    for (const input of users) {
      const email = input.email.toLowerCase();
      let account = await userRepo.findOne({ where: { email }, withDeleted: true });
      if (!account) {
        account = userRepo.create({ ...input, email, password: await bcrypt.hash(password, SALT_ROUNDS), isActive: true });
      } else {
        Object.assign(account, input, { email, isActive: true });
      }
      accounts.set(email, await userRepo.save(account));
    }

    for (const [tripIndex, input] of trips.entries()) {
      const owner = accounts.get(input.ownerEmail)!;
      const { ownerEmail, ...values } = input;
      let trip = await tripRepo.findOne({ where: { ownerId: owner.id, name: input.name } });
      if (!trip) {
        trip = tripRepo.create({
          ...values, ownerId: owner.id, inviteCode: seedCode('i', owner.id, input.name),
          shareCode: input.visibility === TripVisibility.PRIVATE ? null : seedCode('s', owner.id, input.name),
        });
      } else {
        Object.assign(trip, values);
      }
      trip = await tripRepo.save(trip);

      await saveMembership(trip.id, owner.id, TripMemberRole.OWNER);
      await seedPhotos(trip, owner.id, input.city, tripIndex);
      if (input.name === 'Lisbon after the rain') {
        const noah = accounts.get('noah@example.test')!;
        await saveMembership(trip.id, noah.id, TripMemberRole.EDITOR);
      }

      await activityRepo.delete({ tripId: trip.id });
      await expenseRepo.delete({ tripId: trip.id });
      await tipRepo.delete({ tripId: trip.id });
      await activityRepo.save([
        activityRepo.create({ tripId: trip.id, createdById: owner.id, kind: ActivityKind.ACTIVITY, name: `Walk through ${input.city}`, description: 'A relaxed first look at the city.', dayNumber: 1, startTime: '10:00:00', endTime: '12:00:00', placeName: `${input.city} old town`, placeId: null, placeLatitude: input.cityLatitude ?? null, placeLongitude: input.cityLongitude ?? null, meetingPointText: null, meetingLatitude: null, meetingLongitude: null, transportation: Transportation.WALK, expense: 0 }),
        activityRepo.create({ tripId: trip.id, createdById: owner.id, kind: ActivityKind.ACTIVITY, name: 'Local dinner', description: 'A table worth lingering over.', dayNumber: Math.min(2, trip.durationDays), startTime: '19:30:00', endTime: '21:30:00', placeName: null, placeId: null, placeLatitude: null, placeLongitude: null, meetingPointText: null, meetingLatitude: null, meetingLongitude: null, transportation: Transportation.WALK, expense: 42 }),
      ]);
      await expenseRepo.save(expenseRepo.create({ tripId: trip.id, title: 'Hotel stay', amount: (input.budgetPerPerson ?? 300) * (input.travelersCount ?? 1) * 0.45, currency: 'EUR', category: ExpenseCategory.HOTEL, date: input.startDate, notes: 'Demo seed', paidById: owner.id, createdById: owner.id, isHotelStay: true }));
      await tipRepo.save([
        tipRepo.create({ tripId: trip.id, position: 0, text: 'Book the first popular stop in advance.' }),
        tipRepo.create({ tripId: trip.id, position: 1, text: 'Leave one afternoon free for spontaneous finds.' }),
      ]);
    }

    console.log(`Seeded ${accounts.size} demo accounts and ${trips.length} trips.`);
    console.log(`Trip photos: ${photosAdded} added${photosMissing ? `, ${photosMissing} could not be downloaded (offline?)` : ''}.`);
    console.log(`Demo password: ${password}`);
    console.log('Sign in as maya@example.test to see Lisbon recommendations in the For you feed.');
  } finally {
    await dataSource.destroy();
  }
}

seedDemo().catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
