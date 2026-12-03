import { Column, Entity, Index, JoinColumn, ManyToOne, Relation } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { User } from '../../users/entities/user.entity';
import { Media } from '../../media/entities/media.entity';
import { OrganizationProgram } from './organization-program.entity';

@Entity('organization_program_messages')
@Index(['programId', 'createdAt'])
export class OrganizationProgramMessage extends BaseEntity {
  @Column({ name: 'program_id' }) programId: number;
  @ManyToOne(() => OrganizationProgram, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'program_id' })
  program?: Relation<OrganizationProgram>;
  @Column({ name: 'author_id' }) authorId: number;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'author_id' })
  author?: Relation<User>;
  // Bounded body: matches @MaxLength(2000) on CreateOrganizationProgramMessageDto. Empty for a photo-only message.
  @Column({ type: 'varchar', length: 2000 }) content: string;
  @Column({ name: 'image_id', type: 'int', nullable: true }) imageId: number | null;
  @ManyToOne(() => Media, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'image_id' })
  image?: Relation<Media> | null;
}
