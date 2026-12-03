import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

/**
 * How far a member has read a program's group chat. Messages with a higher id (and not written by
 * the member) are unread. An id is used rather than a time because message times are per second.
 */
@Entity('organization_program_chat_reads')
@Index(['programId', 'userId'], { unique: true })
export class OrganizationProgramChatRead extends BaseEntity {
  @Column({ name: 'program_id' }) programId: number;
  @Column({ name: 'user_id' }) userId: number;
  @Column({ name: 'last_read_message_id', type: 'int', default: 0 }) lastReadMessageId: number;
}
