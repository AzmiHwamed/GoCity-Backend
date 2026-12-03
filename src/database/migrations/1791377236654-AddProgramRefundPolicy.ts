import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddProgramRefundPolicy1791377236654 implements MigrationInterface {
  name = 'AddProgramRefundPolicy1791377236654';
  async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `organization_programs` ADD `refund_policy` text NULL');
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `organization_programs` DROP COLUMN `refund_policy`');
  }
}
