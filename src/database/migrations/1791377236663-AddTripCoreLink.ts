import { MigrationInterface, QueryRunner } from 'typeorm';

/** Trip sync with SmartTravel: the shared TravelerCore trip a GoCity trip mirrors, and the last version applied. */
export class AddTripCoreLink1791377236663 implements MigrationInterface {
  name = 'AddTripCoreLink1791377236663';
  async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `trips` ADD `core_trip_id` varchar(36) NULL');
    await q.query('ALTER TABLE `trips` ADD `core_trip_version` int NULL');
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `trips` DROP COLUMN `core_trip_version`');
    await q.query('ALTER TABLE `trips` DROP COLUMN `core_trip_id`');
  }
}
