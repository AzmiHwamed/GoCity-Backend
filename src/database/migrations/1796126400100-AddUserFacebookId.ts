import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Facebook sign-in is matched by the Facebook user id, not by email (Facebook doesn't say whether
 * an email is verified). Null until the account signs in with Facebook (or connects it with its password).
 */
export class AddUserFacebookId1796126400100 implements MigrationInterface {
  name = 'AddUserFacebookId1796126400100';
  async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `users` ADD `facebook_id` varchar(64) NULL');
    await q.query('CREATE UNIQUE INDEX `IDX_users_facebook_id` ON `users` (`facebook_id`)');
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP INDEX `IDX_users_facebook_id` ON `users`');
    await q.query('ALTER TABLE `users` DROP COLUMN `facebook_id`');
  }
}
