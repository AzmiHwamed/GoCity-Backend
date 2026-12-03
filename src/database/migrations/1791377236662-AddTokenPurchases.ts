import { MigrationInterface, QueryRunner } from 'typeorm';

/** Traveler token purchases made in GoCity (credited to the shared TravelerCore wallet). */
export class AddTokenPurchases1791377236662 implements MigrationInterface {
  name = 'AddTokenPurchases1791377236662';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE \`token_purchases\` (
      \`id\` int NOT NULL AUTO_INCREMENT,
      \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      \`deleted_at\` datetime(6) NULL,
      \`user_id\` int NOT NULL,
      \`core_subject\` varchar(36) NOT NULL,
      \`package_id\` varchar(64) NOT NULL,
      \`package_name\` varchar(150) NOT NULL,
      \`token_count\` int NOT NULL,
      \`amount\` int NOT NULL,
      \`currency\` varchar(3) NOT NULL,
      \`status\` enum('initiated','paid','failed') NOT NULL DEFAULT 'initiated',
      \`moyasar_invoice_id\` varchar(64) NULL,
      \`core_granted_at\` datetime NULL,
      \`message\` varchar(255) NULL,
      UNIQUE INDEX \`IDX_token_purchases_invoice\` (\`moyasar_invoice_id\`),
      INDEX \`IDX_token_purchases_user\` (\`user_id\`, \`created_at\`),
      PRIMARY KEY (\`id\`)
    ) ENGINE=InnoDB`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE `token_purchases`');
  }
}
