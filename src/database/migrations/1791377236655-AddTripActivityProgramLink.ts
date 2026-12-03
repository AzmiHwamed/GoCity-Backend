import { MigrationInterface, QueryRunner } from 'typeorm';

/** Links a trip stop to the organization activity it was added from (POST /programs/:id/add-to-trip). */
export class AddTripActivityProgramLink1791377236655 implements MigrationInterface {
  name = 'AddTripActivityProgramLink1791377236655';
  async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `trip_activities` ADD `program_id` int NULL');
    await q.query(
      'ALTER TABLE `trip_activities` ADD CONSTRAINT `FK_trip_activities_program` FOREIGN KEY (`program_id`) REFERENCES `organization_programs`(`id`) ON DELETE SET NULL ON UPDATE NO ACTION',
    );
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `trip_activities` DROP FOREIGN KEY `FK_trip_activities_program`');
    await q.query('ALTER TABLE `trip_activities` DROP COLUMN `program_id`');
  }
}
