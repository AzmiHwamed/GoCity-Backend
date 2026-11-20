import { BadRequestException } from '@nestjs/common';
import { EntityManager, Not, Repository } from 'typeorm';
import { TripActivity } from '../entities/trip-activity.entity';
import { normalizeTime } from '../trip.utils';

type Slot = { name?: string; dayNumber: number; startTime: string; endTime: string };

const hhmm = (time: string) => time.slice(0, 5);
const overlaps = (a: Slot, b: Slot) =>
  a.dayNumber === b.dayNumber && normalizeTime(a.startTime) < normalizeTime(b.endTime) && normalizeTime(a.endTime) > normalizeTime(b.startTime);

/**
 * Two plans can't share a time slot on the same day. Touching is fine (10:00–11:00 then 11:00–12:00).
 * `excludeId` skips the activity being edited; `extra` checks a batch being added together.
 */
export async function assertNoOverlap(
  repo: Repository<TripActivity> | EntityManager,
  tripId: number,
  candidate: Slot,
  options: { excludeId?: number; extra?: Slot[] } = {},
): Promise<void> {
  const where = { tripId, dayNumber: candidate.dayNumber, ...(options.excludeId ? { id: Not(options.excludeId) } : {}) };
  // An EntityManager needs the entity passed in; a repository already knows it.
  const scheduled = 'getRepository' in repo ? await repo.find(TripActivity, { where }) : await (repo as Repository<TripActivity>).find({ where });
  const conflict = [...scheduled, ...(options.extra ?? [])].find((other) => overlaps(candidate, other));
  if (conflict) {
    throw new BadRequestException(
      `“${candidate.name ?? 'This activity'}” overlaps with “${conflict.name}” on day ${candidate.dayNumber} (${hhmm(conflict.startTime)}–${hhmm(conflict.endTime)}). Choose another time.`,
    );
  }
}
