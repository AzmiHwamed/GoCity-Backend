import { MigrationInterface, QueryRunner } from 'typeorm';

/** Shared profile with SmartTravel through TravelerCore: last applied Core profile version and a photo set in the other app. */
export class AddUserSharedProfile1791377236661 implements MigrationInterface {
  name = 'AddUserSharedProfile1791377236661';
  async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `users` ADD `traveler_core_profile_version` int NULL');
    await q.query('ALTER TABLE `users` ADD `shared_photo_url` varchar(1024) NULL');
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `users` DROP COLUMN `shared_photo_url`');
    await q.query('ALTER TABLE `users` DROP COLUMN `traveler_core_profile_version`');
  }
}
