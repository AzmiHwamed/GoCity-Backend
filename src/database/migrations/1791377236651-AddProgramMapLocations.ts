import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddProgramMapLocations1791377236651 implements MigrationInterface {
  name = 'AddProgramMapLocations1791377236651';
  async up(q: QueryRunner): Promise<void> {
    await q.query(
      'ALTER TABLE `organization_programs` ADD `meeting_latitude` decimal(10,7) NULL, ADD `meeting_longitude` decimal(10,7) NULL, ADD `itinerary_stops` json NULL',
    );
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(
      'ALTER TABLE `organization_programs` DROP COLUMN `itinerary_stops`, DROP COLUMN `meeting_longitude`, DROP COLUMN `meeting_latitude`',
    );
  }
}
