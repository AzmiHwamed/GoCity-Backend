import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { ProgramChatMembership } from './program-chat-membership';

const room = (programId: number) => `program:${programId}`;

/**
 * Live delivery for program group chats (namespace /programs). A socket signs in with the JWT
 * and joins one room per program; joining is refused to anyone who isn't a member. Messages are
 * sent over REST, which checks membership again, then broadcast here.
 */
@WebSocketGateway({ namespace: '/programs', cors: { origin: process.env.CORS_ORIGIN || '*' } })
export class ProgramChatGateway {
  private readonly logger = new Logger(ProgramChatGateway.name);
  @WebSocketServer() server: Server;
  constructor(
    private readonly jwt: JwtService,
    private readonly membership: ProgramChatMembership,
  ) {}

  async handleConnection(client: Socket) {
    try {
      const raw = String(
        client.handshake.auth?.token || client.handshake.headers.authorization || '',
      ).replace(/^Bearer\s+/i, '');
      const payload = await this.jwt.verifyAsync<{ sub: number }>(raw);
      client.data.userId = payload.sub;
    } catch {
      client.disconnect(true);
    }
  }

  @SubscribeMessage('program:join')
  async join(@MessageBody() payload: { programId?: number }, @ConnectedSocket() client: Socket) {
    const programId = Number(payload?.programId);
    const userId = client.data.userId as number | undefined;
    if (!userId || !Number.isInteger(programId) || programId < 1) return { ok: false };
    if (!(await this.membership.check(programId, userId))) {
      this.logger.warn(`Rejected program chat join for user ${userId}, program ${programId}`);
      return { ok: false };
    }
    await client.join(room(programId));
    return { ok: true };
  }

  @SubscribeMessage('program:leave')
  async leave(@MessageBody() payload: { programId?: number }, @ConnectedSocket() client: Socket) {
    await client.leave(room(Number(payload?.programId)));
    return { ok: true };
  }

  emitMessage(programId: number, message: unknown) {
    this.server?.to(room(programId)).emit('program:message', message);
  }

  emitDeleted(programId: number, messageId: number) {
    this.server?.to(room(programId)).emit('program:message-deleted', { programId, id: messageId });
  }

  /** Users with a socket in the program's room right now (they see new messages live). */
  async connectedUserIds(programId: number): Promise<Set<number>> {
    if (!this.server) return new Set();
    const sockets = await this.server.in(room(programId)).fetchSockets();
    return new Set(sockets.map((s) => s.data.userId as number));
  }

  /** Removes someone who left the program from the live room. */
  async evict(programId: number, userId: number) {
    if (!this.server) return;
    const sockets = await this.server.in(room(programId)).fetchSockets();
    for (const socket of sockets.filter((s) => s.data.userId === userId)) {
      socket.leave(room(programId));
      socket.emit('program:removed', { programId });
    }
  }
}
