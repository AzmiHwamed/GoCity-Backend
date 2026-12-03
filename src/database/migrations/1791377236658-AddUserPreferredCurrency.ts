import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Each account picks the currency prices are shown in; payments record the program-currency
 * amount and the rate when the charge is in another currency.
 */
export class AddUserPreferredCurrency1791377236658 implements MigrationInterface {
  name = 'AddUserPreferredCurrency1791377236658';
  async up(q: QueryRunner): Promise<void> {
    await q.query("ALTER TABLE `users` ADD `preferred_currency` varchar(3) NOT NULL DEFAULT 'USD'");
    await q.query('ALTER TABLE `program_payments` ADD `program_amount` decimal(10,2) NULL');
    await q.query('ALTER TABLE `program_payments` ADD `program_currency` varchar(3) NULL');
    await q.query('ALTER TABLE `program_payments` ADD `exchange_rate` decimal(18,8) NULL');
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `program_payments` DROP COLUMN `exchange_rate`');
    await q.query('ALTER TABLE `program_payments` DROP COLUMN `program_currency`');
    await q.query('ALTER TABLE `program_payments` DROP COLUMN `program_amount`');
    await q.query('ALTER TABLE `users` DROP COLUMN `preferred_currency`');
  }
}
