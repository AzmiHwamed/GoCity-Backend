import { MigrationInterface, QueryRunner } from 'typeorm';

/** Links a GoCity user to their TravelerCore traveler (shared with SmartTravel). */
export class AddUserTravelerCoreSubject1791377236660 implements MigrationInterface {
  name = 'AddUserTravelerCoreSubject1791377236660';
  async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `users` ADD `traveler_core_subject` varchar(36) NULL');
    await q.query('CREATE UNIQUE INDEX `IDX_users_traveler_core_subject` ON `users` (`traveler_core_subject`)');
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP INDEX `IDX_users_traveler_core_subject` ON `users`');
    await q.query('ALTER TABLE `users` DROP COLUMN `traveler_core_subject`');
  }
}
