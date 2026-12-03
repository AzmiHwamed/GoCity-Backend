import { SetMetadata } from '@nestjs/common';

/**
 * One rate limit: at most `limit` requests per `windowMs`, counted per client IP or per email
 * address in the request body (`by: 'email'`, for flows that target one account such as sign-in
 * and password reset). Each rule has its own counter, named by `name`.
 */
export type RateLimitRule = { name: string; limit: number; windowMs: number; by: 'ip' | 'email' };

export const RATE_LIMIT_RULES = 'rateLimitRules';
export const SKIP_RATE_LIMIT = 'skipRateLimit';

/** Stricter limits for a route, applied on top of the global per-IP default. */
export const RateLimit = (...rules: RateLimitRule[]) => SetMetadata(RATE_LIMIT_RULES, rules);

/** No rate limit at all (server-to-server callbacks such as the Moyasar payment webhook). */
export const SkipRateLimit = () => SetMetadata(SKIP_RATE_LIMIT, true);

const MINUTE = 60_000;

/** Limits used by the auth routes. */
export const AUTH_LIMITS = {
  /** Sign-in style routes: 10 per minute per IP. */
  signIn: { name: 'auth-sign-in', limit: 10, windowMs: MINUTE, by: 'ip' } as RateLimitRule,
  /** Password guessing against one account: 10 per 15 minutes per email, from any IP. */
  perAccount: { name: 'auth-account', limit: 10, windowMs: 15 * MINUTE, by: 'email' } as RateLimitRule,
  /** Account creation: 10 per 10 minutes per IP. */
  register: { name: 'auth-register', limit: 10, windowMs: 10 * MINUTE, by: 'ip' } as RateLimitRule,
  /** Emails with codes: 3 per 15 minutes per IP, 1 per minute and 5 per hour per email. */
  sendCodeIp: { name: 'auth-send-code-ip', limit: 3, windowMs: 15 * MINUTE, by: 'ip' } as RateLimitRule,
  sendCodeEmailMinute: { name: 'auth-send-code-email-1m', limit: 1, windowMs: MINUTE, by: 'email' } as RateLimitRule,
  sendCodeEmailHour: { name: 'auth-send-code-email-1h', limit: 5, windowMs: 60 * MINUTE, by: 'email' } as RateLimitRule,
  /** Code checks: 5 per 15 minutes per IP (each code also locks after OTP_MAX_ATTEMPTS wrong tries). */
  verifyCode: { name: 'auth-verify-code', limit: 5, windowMs: 15 * MINUTE, by: 'ip' } as RateLimitRule,
  /** Token refresh / logout: 30 per minute per IP. */
  session: { name: 'auth-session', limit: 30, windowMs: MINUTE, by: 'ip' } as RateLimitRule,
};
