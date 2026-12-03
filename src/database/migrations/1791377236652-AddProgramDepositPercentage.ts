import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddProgramDepositPercentage1791377236652 implements MigrationInterface {
  name = 'AddProgramDepositPercentage1791377236652';
  async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `organization_programs` ADD `deposit_percentage` decimal(5,2) NULL');
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `organization_programs` DROP COLUMN `deposit_percentage`');
  }
}
