import { MigrationInterface, QueryRunner } from 'typeorm';

/** Clicks on partner links (GET /booking/go), to match with Travelpayouts sub_id statistics. */
export class AddPartnerClicks1796212800000 implements MigrationInterface {
  name = 'AddPartnerClicks1796212800000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(
      'CREATE TABLE `partner_clicks` (' +
        '`id` int NOT NULL AUTO_INCREMENT, ' +
        '`user_id` int NULL, ' +
        '`trip_id` int NULL, ' +
        '`screen` varchar(20) NOT NULL, ' +
        '`partner` varchar(30) NOT NULL, ' +
        '`offer` varchar(120) NULL, ' +
        '`sub_id` varchar(60) NOT NULL, ' +
        '`target_url` text NOT NULL, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        'PRIMARY KEY (`id`)' +
        ') ENGINE=InnoDB',
    );
    await q.query('CREATE INDEX `IDX_partner_clicks_trip_id` ON `partner_clicks` (`trip_id`)');
    await q.query('CREATE INDEX `IDX_partner_clicks_user_id` ON `partner_clicks` (`user_id`)');
    await q.query('CREATE INDEX `IDX_partner_clicks_created_at` ON `partner_clicks` (`created_at`)');
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE `partner_clicks`');
  }
}
