import { BadRequestException, ConflictException } from '@nestjs/common';
import { UserRole } from '../../users/entities/user.entity';
import {
  OrganizationProgram,
  OrganizationProgramType,
} from '../../organizations/entities/organization-program.entity';
import { TripActivity } from '../entities/trip-activity.entity';
import { Trip } from '../entities/trip.entity';
import { TripMemberRole } from '../trip.enums';
import { ProgramStopsService } from './program-stops.service';

const me = { id: 1, email: 'me@x.com', role: UserRole.USER, travelerCoreSubject: 'core-subject-1' };

function setup(program: Partial<OrganizationProgram>, existing = false) {
  const programs = {
    findOne: jest.fn(async () =>
      Object.assign(new OrganizationProgram(), {
        id: 14,
        title: 'Cooking class',
        description: 'Learn couscous',
        programType: OrganizationProgramType.ACTIVITY,
        isPublished: true,
        price: 30,
        meetingPoint: 'Market gate',
        meetingLatitude: 36.8,
        meetingLongitude: 10.18,
        departureStartDate: null,
        durationMinutes: 180,
        city: 'Tunis',
        cityPlaceId: 'tunis-id',
        content: { name: 'Cooking class', startTime: '10:00', endTime: '13:00', dayNumber: 1 },
        ...program,
      }),
    ),
    increment: jest.fn(),
  };
  const activities = {
    exists: jest.fn(async () => existing),
    find: jest.fn(async () => []),
    create: jest.fn((d: Partial<TripActivity>) => Object.assign(new TripActivity(), d)),
    save: jest.fn(async (a: TripActivity) => ({ ...a, id: 99 })),
  };
  const trips = {
    findOne: jest.fn(async () =>
      Object.assign(new Trip(), { id: 20, name: 'Spring in Tunis', city: 'Tunis', cityPlaceId: 'tunis-id', startDate: '2027-03-10', endDate: '2027-03-14' }),
    ),
  };
  const access = { assertRole: jest.fn() };
  const service = new ProgramStopsService(
    programs as never,
    activities as never,
    trips as never,
    access as never,
  );
  return { service, programs, access };
}

describe('ProgramStopsService.addToTrip', () => {
  it('adds the activity as a linked stop on the picked day and time, lasting its duration', async () => {
    const { service, programs, access } = setup({});
    const stop = await service.addToTrip(14, me, { tripId: 20, dayNumber: 3, startTime: '10:00' });
    expect(access.assertRole).toHaveBeenCalledWith(20, me, TripMemberRole.EDITOR);
    expect(stop).toMatchObject({
      id: 99,
      tripId: 20,
      programId: 14,
      dayNumber: 3,
      name: 'Cooking class',
      startTime: '10:00:00',
      endTime: '13:00:00',
      expense: 30,
      placeName: 'Market gate',
      placeLatitude: 36.8,
      meetingLatitude: 36.8,
    });
    expect(programs.increment).toHaveBeenCalledWith({ id: 14 }, 'useCount', 1);
  });

  it('ends after the duration from the picked start, 09:00 by default', async () => {
    const { service } = setup({ durationMinutes: 90 });
    await expect(service.addToTrip(14, me, { tripId: 20, dayNumber: 2 })).resolves.toMatchObject({
      dayNumber: 2,
      startTime: '09:00:00',
      endTime: '10:30:00',
    });
  });

  it('uses the saved times of an activity without a duration', async () => {
    const { service } = setup({ durationMinutes: null });
    await expect(
      service.addToTrip(14, me, { tripId: 20, startTime: '15:00' }),
    ).resolves.toMatchObject({ startTime: '15:00:00', endTime: '18:00:00' });
  });

  it('refuses a start time that would run past midnight', async () => {
    const { service } = setup({ durationMinutes: 240 });
    await expect(
      service.addToTrip(14, me, { tripId: 20, startTime: '21:00' }),
    ).rejects.toThrow('end after midnight');
  });

  it('refuses a trip to another city', async () => {
    const { service } = setup({ city: 'Sousse', cityPlaceId: 'sousse-id' });
    await expect(service.addToTrip(14, me, { tripId: 20 })).rejects.toThrow(
      'takes place in Sousse, but “Spring in Tunis” is a trip to Tunis',
    );
  });

  it('matches by city name when a placeId is missing, ignoring case, accents and country', async () => {
    await expect(
      setup({ city: 'túnis, Tunisia', cityPlaceId: null }).service.addToTrip(14, me, { tripId: 20 }),
    ).resolves.toMatchObject({ programId: 14 });
  });

  it('refuses full programs and duplicates', async () => {
    await expect(
      setup({ programType: OrganizationProgramType.TRIP }).service.addToTrip(14, me, { tripId: 20 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(setup({}, true).service.addToTrip(14, me, { tripId: 20 })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
