import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Expense sync with SmartTravel through TravelerCore: the shared expense a GoCity expense mirrors,
 * the version last applied, when it was last sent, and where it was added (null = GoCity).
 */
export class AddTripExpenseCoreLink1795780000000 implements MigrationInterface {
  name = 'AddTripExpenseCoreLink1795780000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `trip_expenses` ADD `core_expense_id` varchar(36) NULL');
    await q.query('ALTER TABLE `trip_expenses` ADD `core_expense_version` int NULL');
    await q.query('ALTER TABLE `trip_expenses` ADD `core_synced_at` datetime(6) NULL');
    await q.query('ALTER TABLE `trip_expenses` ADD `origin` varchar(30) NULL');
    await q.query('CREATE UNIQUE INDEX `UQ_trip_expenses_core_expense` ON `trip_expenses` (`core_expense_id`)');
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP INDEX `UQ_trip_expenses_core_expense` ON `trip_expenses`');
    await q.query('ALTER TABLE `trip_expenses` DROP COLUMN `origin`');
    await q.query('ALTER TABLE `trip_expenses` DROP COLUMN `core_synced_at`');
    await q.query('ALTER TABLE `trip_expenses` DROP COLUMN `core_expense_version`');
    await q.query('ALTER TABLE `trip_expenses` DROP COLUMN `core_expense_id`');
  }
}
