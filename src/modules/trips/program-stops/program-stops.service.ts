import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthUser } from '../../auth/interfaces/auth-user.interface';
import {
  OrganizationProgram,
  OrganizationProgramType,
} from '../../organizations/entities/organization-program.entity';
import { TripAccessService } from '../access/trip-access.service';
import { TripActivity } from '../entities/trip-activity.entity';
import { Trip } from '../entities/trip.entity';
import { assertNoOverlap } from '../services/activity-overlap';
import { validateActivityDetails } from '../services/activity-validation';
import { ActivityKind, TripMemberRole } from '../trip.enums';
import { AddProgramToTripDto } from './add-program-to-trip.dto';

/** The activity details an organization saved in `content` for a single-activity program. */
type ActivityContent = {
  name?: string;
  description?: string | null;
  startTime?: string;
  endTime?: string;
  placeName?: string | null;
  placeId?: string | null;
  placeLatitude?: number | null;
  placeLongitude?: number | null;
  expense?: number;
};

/**
 * Single activities published by organizations are not joined like full programs: a traveller
 * adds one to a trip they can edit, where it becomes a regular stop linked back to the activity.
 */
@Injectable()
export class ProgramStopsService {
  constructor(
    @InjectRepository(OrganizationProgram)
    private readonly programs: Repository<OrganizationProgram>,
    @InjectRepository(TripActivity) private readonly activities: Repository<TripActivity>,
    @InjectRepository(Trip) private readonly trips: Repository<Trip>,
    private readonly access: TripAccessService,
  ) {}

  async addToTrip(programId: number, user: AuthUser, dto: AddProgramToTripDto) {
    const program = await this.programs.findOne({ where: { id: programId, isPublished: true } });
    if (!program) throw new NotFoundException(`Program #${programId} not found`);
    if (program.programType !== OrganizationProgramType.ACTIVITY)
      throw new BadRequestException(
        'Only single activities can be added to a trip. Join a full program instead.',
      );
    await this.access.assertRole(dto.tripId, user, TripMemberRole.EDITOR);
    const trip = await this.trips.findOne({ where: { id: dto.tripId } });
    if (!trip) throw new NotFoundException(`Trip #${dto.tripId} not found`);
    this.assertSameCity(program, trip);
    if (await this.activities.exists({ where: { tripId: trip.id, programId } }))
      throw new ConflictException(`“${program.title}” is already in “${trip.name}”.`);

    const content = (Array.isArray(program.content) ? program.content[0] : program.content) as
      | ActivityContent
      | undefined;
    // The activity's location: its map pin (meeting point), else the place saved with the stop.
    const pin =
      program.meetingLatitude != null && program.meetingLongitude != null
        ? { latitude: program.meetingLatitude, longitude: program.meetingLongitude }
        : null;
    const place =
      content?.placeLatitude != null && content?.placeLongitude != null
        ? { latitude: content.placeLatitude, longitude: content.placeLongitude }
        : pin;
    const placeName = content?.placeName || program.meetingPoint || program.destination || null;
    const description = content?.description || program.description || null;
    const stop = this.activities.create({
      kind: ActivityKind.ACTIVITY,
      name: (content?.name || program.title).slice(0, 200),
      description: description ? description.slice(0, 2000) : null,
      dayNumber: dto.dayNumber ?? 1,
      ...this.times(program, content, dto.startTime),
      placeName: placeName ? placeName.slice(0, 200) : null,
      placeId: content?.placeId ?? null,
      placeLatitude: place?.latitude ?? null,
      placeLongitude: place?.longitude ?? null,
      meetingPointText: program.meetingPoint ? program.meetingPoint.slice(0, 255) : null,
      meetingLatitude: pin?.latitude ?? null,
      meetingLongitude: pin?.longitude ?? null,
      transportation: null,
      expense: program.price ?? content?.expense ?? 0,
      tripId: trip.id,
      createdById: user.id,
      programId: program.id,
    });
    validateActivityDetails(stop, trip.durationDays);
    await assertNoOverlap(this.activities, trip.id, stop);
    const saved = await this.activities.save(stop);
    await this.programs.increment({ id: program.id }, 'useCount', 1);
    return saved;
  }

  /**
   * An activity only goes into a trip to the same city: the Google city placeIds match when both
   * are known, otherwise the city names do (accents and case ignored). Older activities saved
   * without a city fall back to their destination; with neither, there is nothing to check.
   */
  private assertSameCity(program: OrganizationProgram, trip: Trip) {
    const activityCity = program.city || program.destination;
    if (!activityCity) return;
    const same =
      program.cityPlaceId && trip.cityPlaceId
        ? program.cityPlaceId === trip.cityPlaceId
        : !!trip.city && sameCityName(activityCity, trip.city);
    if (!same)
      throw new BadRequestException(
        `“${program.title}” takes place in ${activityCity}, but “${trip.name}” is a trip to ${trip.city || 'another city'}. Add it to a trip to ${activityCity}.`,
      );
  }

  /**
   * The stop starts when the traveller picked and lasts the activity's duration. Activities saved
   * before durations existed use the length of their saved times.
   */
  private times(program: OrganizationProgram, content: ActivityContent | undefined, picked?: string) {
    const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    const saved =
      content?.startTime && content?.endTime
        ? toMinutes(content.endTime) - toMinutes(content.startTime)
        : 0;
    const duration = program.durationMinutes ?? (saved > 0 ? saved : 120);
    const startTime = (picked ?? '09:00').slice(0, 5);
    const end = toMinutes(startTime) + duration;
    if (end > 24 * 60)
      throw new BadRequestException(
        `“${program.title}” takes ${formatDuration(duration)}, so starting at ${startTime} it would end after midnight. Pick an earlier start time.`,
      );
    // A stop can't end at 24:00, so an activity running to midnight ends at 23:59.
    const endTime = end === 24 * 60 ? '23:59' : `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
    return { startTime, endTime };
  }
}

/** "Tunis" and "tunis, Tunisia" match; accents and case are ignored, and so is a country part. */
export function sameCityName(a: string, b: string) {
  const norm = (v: string) =>
    v.split(',')[0].normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
  return norm(a) !== '' && norm(a) === norm(b);
}

/** 90 → "1 h 30 min", 180 → "3 h". */
export function formatDuration(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
}
