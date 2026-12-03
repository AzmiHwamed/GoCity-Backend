import { MigrationInterface, QueryRunner } from 'typeorm';

const BASE_COLUMNS =
  '`id` int NOT NULL AUTO_INCREMENT, `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), `deleted_at` datetime(6) NULL';

/**
 * Accommodation groups on programs ("Hotel stays", "Food"…) with their options, and the picks each
 * booking and payment is for.
 */
export class AddProgramAccommodations1791377236653 implements MigrationInterface {
  name = 'AddProgramAccommodations1791377236653';
  async up(q: QueryRunner): Promise<void> {
    await q.query(
      `CREATE TABLE \`program_accommodation_groups\` (${BASE_COLUMNS}, \`program_id\` int NOT NULL, \`name\` varchar(120) NOT NULL, \`required\` tinyint NOT NULL DEFAULT 1, \`sort_order\` int NOT NULL DEFAULT 0, INDEX \`IDX_program_accommodation_groups_sort\` (\`program_id\`, \`sort_order\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
    await q.query(
      `CREATE TABLE \`program_accommodations\` (${BASE_COLUMNS}, \`program_id\` int NOT NULL, \`group_id\` int NOT NULL, \`name\` varchar(120) NOT NULL, \`fee\` decimal(10,2) NOT NULL DEFAULT 0, \`description\` varchar(500) NULL, \`capacity\` int NULL, \`sort_order\` int NOT NULL DEFAULT 0, INDEX \`IDX_program_accommodations_sort\` (\`program_id\`, \`sort_order\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
    await q.query(
      'ALTER TABLE `program_accommodation_groups` ADD CONSTRAINT `FK_program_accommodation_groups_program` FOREIGN KEY (`program_id`) REFERENCES `organization_programs`(`id`) ON DELETE CASCADE',
    );
    await q.query(
      'ALTER TABLE `program_accommodations` ADD CONSTRAINT `FK_program_accommodations_program` FOREIGN KEY (`program_id`) REFERENCES `organization_programs`(`id`) ON DELETE CASCADE',
    );
    await q.query(
      'ALTER TABLE `program_accommodations` ADD CONSTRAINT `FK_program_accommodations_group` FOREIGN KEY (`group_id`) REFERENCES `program_accommodation_groups`(`id`) ON DELETE CASCADE',
    );
    for (const table of ['organization_bookings', 'program_payments']) {
      await q.query(
        `ALTER TABLE \`${table}\` ADD \`accommodation_selections\` json NULL, ADD \`accommodation_fee\` decimal(10,2) NULL`,
      );
    }
  }
  async down(q: QueryRunner): Promise<void> {
    for (const table of ['organization_bookings', 'program_payments']) {
      await q.query(
        `ALTER TABLE \`${table}\` DROP COLUMN \`accommodation_fee\`, DROP COLUMN \`accommodation_selections\``,
      );
    }
    await q.query('DROP TABLE `program_accommodations`');
    await q.query('DROP TABLE `program_accommodation_groups`');
  }
}
