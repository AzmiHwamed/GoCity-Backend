import { MigrationInterface, QueryRunner } from 'typeorm';

/** Each account picks the language the app is shown in (English by default). */
export class AddUserPreferredLanguage1791377236659 implements MigrationInterface {
  name = 'AddUserPreferredLanguage1791377236659';
  async up(q: QueryRunner): Promise<void> {
    await q.query("ALTER TABLE `users` ADD `preferred_language` varchar(10) NOT NULL DEFAULT 'en'");
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `users` DROP COLUMN `preferred_language`');
  }
}
