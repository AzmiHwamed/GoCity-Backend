import { MigrationInterface, QueryRunner } from 'typeorm';

/** Single activities have a duration instead of a date. */
export class AddProgramDurationMinutes1791377236656 implements MigrationInterface {
  name = 'AddProgramDurationMinutes1791377236656';
  async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `organization_programs` ADD `duration_minutes` int NULL');
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `organization_programs` DROP COLUMN `duration_minutes`');
  }
}
