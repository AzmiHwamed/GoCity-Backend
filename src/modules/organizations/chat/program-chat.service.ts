import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { MediaType } from '../../media/entities/media.entity';
import { MediaService } from '../../media/media.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { OrganizationProgramMessage } from '../entities/organization-program-message.entity';
import { OrganizationProgramChatRead } from '../entities/organization-program-chat-read.entity';
import { ProgramChatGateway } from './program-chat.gateway';
import { ProgramChatMembership } from './program-chat-membership';

/** A member who isn't watching the chat gets at most one "new messages" notification per program in this window. */
export const CHAT_NOTIFY_INTERVAL_MS = 5 * 60_000;
const MAX_LIMIT = 50;

export interface ProgramChatMessageView {
  id: number;
  programId: number;
  authorId: number;
  content: string;
  image: { id: number; url: string } | null;
  isOrganizer: boolean;
  createdAt: Date;
  author: {
    id: number;
    firstName: string;
    lastName: string;
    organizationName: string | null;
    avatarUrl: string | null;
  };
}

@Injectable()
export class ProgramChatService {
  /** `${programId}:${userId}` → when that member was last notified. In memory: one API instance. */
  private readonly lastNotified = new Map<string, number>();

  constructor(
    @InjectRepository(OrganizationProgramMessage)
    private readonly messages: Repository<OrganizationProgramMessage>,
    @InjectRepository(OrganizationProgramChatRead)
    private readonly reads: Repository<OrganizationProgramChatRead>,
    private readonly membership: ProgramChatMembership,
    private readonly gateway: ProgramChatGateway,
    private readonly notifications: NotificationsService,
    private readonly media: MediaService,
  ) {}

  /** Newest messages last. Pass `before` (a message id) to load the page before it. */
  async list(programId: number, userId: number, before?: number, limit = 30) {
    await this.membership.assert(programId, userId);
    const take = Math.min(Math.max(1, limit), MAX_LIMIT);
    const rows = await this.messages.find({
      where: { programId, ...(before ? { id: LessThan(before) } : {}) },
      relations: { author: { avatar: true }, image: true, program: true },
      order: { id: 'DESC' },
      take: take + 1,
    });
    const hasMore = rows.length > take;
    return {
      items: rows
        .slice(0, take)
        .reverse()
        .map((m) => this.view(m)),
      hasMore,
    };
  }

  async send(programId: number, userId: number, content?: string, image?: Express.Multer.File) {
    const { program } = await this.membership.assert(programId, userId);
    const text = content?.trim() ?? '';
    if (!text && !image) throw new BadRequestException('Write a message or add a photo.');
    if (text.length > 2000)
      throw new BadRequestException('Messages can be at most 2000 characters.');
    if (image) this.media.assertValidImage(image);
    const photo = image
      ? await this.media.upload(userId, image, { type: MediaType.CHAT, entityId: programId })
      : null;
    const saved = await this.messages.save(
      this.messages.create({
        programId,
        authorId: userId,
        content: text,
        imageId: photo?.id ?? null,
      }),
    );
    const message = (await this.messages.findOne({
      where: { id: saved.id },
      relations: { author: { avatar: true }, image: true, program: true },
    }))!;
    const view = this.view(message);
    this.gateway.emitMessage(programId, view);
    // Writing counts as reading everything up to here.
    await this.markRead(programId, userId, saved.id, false);
    await this.notifyAway(program.id, program.title, view);
    return view;
  }

  /** Authors delete their own messages; the organizer can delete any message in their program. */
  async remove(programId: number, userId: number, messageId: number) {
    const { isOrganizer } = await this.membership.assert(programId, userId);
    const message = await this.messages.findOne({
      where: { id: messageId, programId },
      relations: { image: true },
    });
    if (!message) throw new NotFoundException(`Message #${messageId} not found`);
    if (message.authorId !== userId && !isOrganizer)
      throw new ForbiddenException('You can only delete your own messages.');
    await this.messages.delete(message.id);
    if (message.image) await this.media.deleteMedia(message.image);
    this.gateway.emitDeleted(programId, message.id);
  }

  /** Marks the chat read up to `messageId`, or up to the newest message. Never moves backwards. */
  async markRead(programId: number, userId: number, messageId?: number, check = true) {
    if (check) await this.membership.assert(programId, userId);
    const upTo =
      messageId ??
      (
        await this.messages.findOne({
          where: { programId },
          order: { id: 'DESC' },
          select: { id: true },
        })
      )?.id ??
      0;
    const row = await this.reads.findOne({ where: { programId, userId } });
    if (row && row.lastReadMessageId >= upTo)
      return { unreadCount: await this.unreadCount(programId, userId) };
    await this.reads.save(
      row
        ? Object.assign(row, { lastReadMessageId: upTo })
        : this.reads.create({ programId, userId, lastReadMessageId: upTo }),
    );
    return { unreadCount: await this.unreadCount(programId, userId) };
  }

  async readState(programId: number, userId: number) {
    await this.membership.assert(programId, userId);
    return { unreadCount: await this.unreadCount(programId, userId) };
  }

  /** Unread messages per program for one user (messages by others after their read marker). */
  async unreadCounts(userId: number, programIds: number[]): Promise<Map<number, number>> {
    if (!programIds.length) return new Map();
    const rows = await this.messages
      .createQueryBuilder('message')
      .leftJoin(
        OrganizationProgramChatRead,
        'chatRead',
        'chatRead.program_id = message.program_id AND chatRead.user_id = :userId',
        { userId },
      )
      .select('message.program_id', 'programId')
      .addSelect('COUNT(*)', 'count')
      .where('message.program_id IN (:...programIds)', { programIds })
      .andWhere('message.author_id <> :userId', { userId })
      .andWhere('message.id > COALESCE(chatRead.last_read_message_id, 0)')
      .groupBy('message.program_id')
      .getRawMany<{ programId: number; count: string }>();
    return new Map(rows.map((r) => [Number(r.programId), Number(r.count)]));
  }

  async unreadCount(programId: number, userId: number) {
    return (await this.unreadCounts(userId, [programId])).get(programId) ?? 0;
  }

  /** Called when someone leaves the program: they drop out of the live room too. */
  evict(programId: number, userId: number) {
    return this.gateway.evict(programId, userId);
  }

  /** Members who aren't in the chat room right now get a notification, at most once per interval. */
  private async notifyAway(programId: number, title: string, message: ProgramChatMessageView) {
    try {
      const { program } = (await this.membership.check(programId, message.authorId))!;
      const [members, connected] = await Promise.all([
        this.membership.memberIds(program),
        this.gateway.connectedUserIds(programId),
      ]);
      const now = Date.now();
      const name = message.isOrganizer
        ? message.author?.organizationName || 'The organizer'
        : message.author?.firstName || 'A participant';
      await Promise.all(
        members
          .filter((id) => id !== message.authorId && !connected.has(id))
          .filter(
            (id) =>
              now - (this.lastNotified.get(`${programId}:${id}`) ?? 0) >= CHAT_NOTIFY_INTERVAL_MS,
          )
          .map((id) => {
            this.lastNotified.set(`${programId}:${id}`, now);
            return this.notifications.create(id, {
              type: 'program_message',
              title: `New messages in “${title}”`.slice(0, 150),
              body: `${name}: ${message.content || 'sent a photo'}`.slice(0, 150),
              data: { programId: String(programId), url: `/programs/${programId}?tab=chat` },
            });
          }),
      );
    } catch {
      // A failed notification must not fail the message.
    }
  }

  private view(m: OrganizationProgramMessage): ProgramChatMessageView {
    const author = m.author;
    return {
      id: m.id,
      programId: m.programId,
      authorId: m.authorId,
      content: m.content,
      image: m.image ? { id: m.image.id, url: m.image.url } : null,
      isOrganizer: !!m.program && m.program.organizationId === m.authorId,
      createdAt: m.createdAt,
      author: author
        ? {
            id: author.id,
            firstName: author.firstName,
            lastName: author.lastName,
            organizationName: author.organizationName ?? null,
            avatarUrl: author.avatar?.url ?? null,
          }
        : // A deleted account isn't loaded (soft-deleted); its messages stay, shown as "Deleted user".
          {
            id: m.authorId,
            firstName: 'Deleted',
            lastName: 'user',
            organizationName: null,
            avatarUrl: null,
          },
    };
  }
}
