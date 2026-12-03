import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddProgramPayments1791377236650 implements MigrationInterface {
  name = 'AddProgramPayments1791377236650';
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      "CREATE TABLE `program_payments` (`id` int NOT NULL AUTO_INCREMENT, `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), `deleted_at` datetime(6) NULL, `program_id` int NOT NULL, `user_id` int NOT NULL, `booking_id` int NULL, `payment` enum ('deposit', 'full') NOT NULL, `amount` int NOT NULL, `currency` varchar(3) NOT NULL, `status` enum ('initiated', 'paid', 'failed', 'refunded', 'voided') NOT NULL DEFAULT 'initiated', `moyasar_invoice_id` varchar(64) NULL, `moyasar_payment_id` varchar(64) NULL, `source_type` varchar(20) NULL, `message` varchar(255) NULL, `paid_at` datetime NULL, INDEX `IDX_b1ad841d64bffac5b3afd08055` (`program_id`, `user_id`), UNIQUE INDEX `IDX_08b0937743c678e33959bff947` (`moyasar_invoice_id`), UNIQUE INDEX `IDX_b6b6df7963ed90738cc8a74059` (`moyasar_payment_id`), PRIMARY KEY (`id`)) ENGINE=InnoDB",
    );
    await queryRunner.query(
      'ALTER TABLE `program_payments` ADD CONSTRAINT `FK_0b018b9482d36e5ef2f8eea0705` FOREIGN KEY (`program_id`) REFERENCES `organization_programs`(`id`) ON DELETE CASCADE',
    );
    await queryRunner.query(
      'ALTER TABLE `program_payments` ADD CONSTRAINT `FK_0a9538b87e9fa881f9f019ac5ba` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE',
    );
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `program_payments` DROP FOREIGN KEY `FK_0a9538b87e9fa881f9f019ac5ba`',
    );
    await queryRunner.query(
      'ALTER TABLE `program_payments` DROP FOREIGN KEY `FK_0b018b9482d36e5ef2f8eea0705`',
    );
    await queryRunner.query('DROP TABLE `program_payments`');
  }
}
