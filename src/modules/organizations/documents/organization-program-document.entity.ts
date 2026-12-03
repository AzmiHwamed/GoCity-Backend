import { Column, Entity, Index, JoinColumn, ManyToOne, Relation } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { OrganizationProgram } from '../entities/organization-program.entity';

export enum ProgramDocumentVisibility {
  /** Only the organizer and current participants can see and open it (the default). */
  PARTICIPANTS = 'participants',
  /** Anyone who can see the program, e.g. a brochure. */
  PUBLIC = 'public',
}

/**
 * A file an organization attached to a program (itinerary, packing list, waiver, tickets…).
 * Files live outside the public uploads folder and are only served through an endpoint that
 * checks who is asking, so participant-only documents never have a public URL.
 */
@Entity('organization_program_documents')
@Index(['programId', 'position'])
export class OrganizationProgramDocument extends BaseEntity {
  @Column({ name: 'program_id' }) programId: number;
  @ManyToOne(() => OrganizationProgram, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'program_id' })
  program?: Relation<OrganizationProgram>;

  @Column({ name: 'uploaded_by_id' }) uploadedById: number;
  @Column({ length: 200 }) title: string;
  @Column({ type: 'text', nullable: true }) description: string | null;
  @Column({ type: 'varchar', length: 60, nullable: true }) category: string | null;
  @Column({
    type: 'enum',
    enum: ProgramDocumentVisibility,
    default: ProgramDocumentVisibility.PARTICIPANTS,
  })
  visibility: ProgramDocumentVisibility;
  @Column({ type: 'int', default: 0 }) position: number;

  /** Stored file name (random) inside the private documents folder. */
  @Column({ length: 80 }) filename: string;
  @Column({ name: 'original_name', length: 255 }) originalName: string;
  @Column({ name: 'mime_type', length: 120 }) mimeType: string;
  @Column({ type: 'int' }) size: number;
}
