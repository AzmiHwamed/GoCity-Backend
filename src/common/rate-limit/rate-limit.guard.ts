import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { RATE_LIMIT_RULES, RateLimitRule, SKIP_RATE_LIMIT } from './rate-limit.decorator';

/** Every HTTP route: 200 requests per minute per IP, unless the route says otherwise. */
const DEFAULT_RULE: RateLimitRule = { name: 'default', limit: 200, windowMs: 60_000, by: 'ip' };
/** Hard cap on tracked keys so a flood of distinct IPs/emails can't exhaust memory. */
const MAX_KEYS = 100_000;

type Counter = { count: number; resetAt: number };

/**
 * Global rate limiter (fixed window, in memory). Runs before authentication so failed sign-ins
 * count too. The client IP is `req.ip`, which only uses X-Forwarded-For when TRUST_PROXY is set
 * (see main.ts), so clients can't spoof their address unless a trusted proxy is configured.
 * Counters are per server instance; several instances behind a load balancer each allow the limit.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly logger = new Logger(RateLimitGuard.name);
  private readonly counters = new Map<string, Counter>();

  constructor(private readonly reflector: Reflector) {
    const timer = setInterval(() => this.sweep(), 60_000);
    timer.unref();
  }

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(SKIP_RATE_LIMIT, targets)) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const rules = [DEFAULT_RULE, ...(this.reflector.getAllAndOverride<RateLimitRule[]>(RATE_LIMIT_RULES, targets) ?? [])];
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const rawEmail = (req.body as Record<string, unknown> | undefined)?.email;
    const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : null;
    const now = Date.now();

    for (const rule of rules) {
      const subject = rule.by === 'email' ? email : ip;
      if (!subject) continue; // no email in the body: the per-IP rules still apply
      const key = `${rule.name}:${subject}`;
      let counter = this.counters.get(key);
      if (!counter || counter.resetAt <= now) {
        if (!counter && this.counters.size >= MAX_KEYS) this.makeRoom(now);
        counter = { count: 0, resetAt: now + rule.windowMs };
        this.counters.set(key, counter);
      }
      counter.count += 1;
      if (counter.count > rule.limit) {
        const retryAfter = Math.max(1, Math.ceil((counter.resetAt - now) / 1000));
        context.switchToHttp().getResponse<Response>().setHeader('Retry-After', String(retryAfter));
        if (rule.name !== DEFAULT_RULE.name || counter.count === rule.limit + 1) {
          this.logger.warn(`Rate limit "${rule.name}" hit by ${rule.by === 'email' ? 'an email' : ip} on ${req.method} ${req.path}`);
        }
        throw new HttpException(`Too many requests. Please try again in ${retryAfter} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
      }
    }
    return true;
  }

  private sweep(now = Date.now()) {
    for (const [key, counter] of this.counters) if (counter.resetAt <= now) this.counters.delete(key);
  }

  private makeRoom(now: number) {
    this.sweep(now);
    // Still full: drop the oldest tenth (Map keeps insertion order).
    if (this.counters.size >= MAX_KEYS) {
      let drop = Math.ceil(MAX_KEYS / 10);
      for (const key of this.counters.keys()) {
        this.counters.delete(key);
        if (--drop <= 0) break;
      }
    }
  }
}
