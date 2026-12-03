import { MigrationInterface, QueryRunner } from 'typeorm';

/** Single activities have a city, matched against the trip city when added to a trip. */
export class AddProgramCity1791377236657 implements MigrationInterface {
  name = 'AddProgramCity1791377236657';
  async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `organization_programs` ADD `city` varchar(150) NULL');
    await q.query('ALTER TABLE `organization_programs` ADD `city_place_id` varchar(255) NULL');
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `organization_programs` DROP COLUMN `city_place_id`');
    await q.query('ALTER TABLE `organization_programs` DROP COLUMN `city`');
  }
}
