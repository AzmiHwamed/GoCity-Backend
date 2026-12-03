import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Durable retry queue for trip/expense changes that could not be sent to TravelerCore
 * (entity CoreSyncOutbox, table `core_sync_outbox`). Column and index names match what TypeORM
 * creates from the entity in development, so both kinds of database end up identical.
 * Uses IF [NOT] EXISTS so it is safe on a database where synchronize already created the table.
 */
export class AddCoreSyncOutbox1796380000000 implements MigrationInterface {
  name = 'AddCoreSyncOutbox1796380000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS \`core_sync_outbox\` (
      \`id\` int NOT NULL AUTO_INCREMENT,
      \`kind\` varchar(32) NOT NULL,
      \`localId\` int NOT NULL,
      \`attempts\` int NOT NULL DEFAULT '0',
      \`nextAttemptAt\` datetime NULL,
      \`lastError\` varchar(500) NULL,
      \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      UNIQUE INDEX \`IDX_0894ef754b08d3c48b3fb51eb7\` (\`kind\`, \`localId\`),
      PRIMARY KEY (\`id\`)
    ) ENGINE=InnoDB`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE IF EXISTS `core_sync_outbox`');
  }
}
