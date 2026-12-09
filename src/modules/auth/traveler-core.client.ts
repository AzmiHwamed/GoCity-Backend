import { HttpException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Token pair returned by TravelerCore /api/internal/identity/{register,login,issue,refresh}. */
export type TravelerCoreTokens = { subject: string; email: string; accessToken: string; refreshToken: string; expiresIn: number };
/** Profile returned by TravelerCore /api/internal/identity/validate. `id` is the stable subject. */
export type TravelerCoreIdentity = { id: string; email: string; emailVerified?: boolean; firstName?: string | null; lastName?: string | null };
/** Shared profile from TravelerCore /api/internal/identity/profile. */
export type TravelerCoreProfile = TravelerCoreIdentity & { photoUrl: string | null; phone: string | null; language: string | null; currency: string | null; profileVersion: number };
/** Common trip fields shared through TravelerCore. */
export type TravelerCoreTripFields = { title: string; destination?: string | null; country?: string | null; startDate?: string | null; endDate?: string | null; travelers?: number; coverUrl?: string | null; notes?: string | null; budgetTotal?: number | null; currency?: string | null };
export type TravelerCoreExpenseFields = { tripId?: string | null; localTripId?: string | null; amount: number; currency?: string | null; category?: string | null; shop?: string | null; description?: string | null; spentAt: string; scanned?: boolean };
export type TravelerCoreExpense = { id: string; ownerSubject?: string; tripId: string | null; amount: number; currency: string | null; tripAmount: number | null; tripCurrency: string | null; category: string | null; categoryColor: string | null; shop: string | null; description: string | null; spentAt: string; placeId: string | null; address: string | null; latitude: number | null; longitude: number | null; mapsUri: string | null; scanned: boolean; platform: string; localId: string; version: number; updatedAt: string; mine: boolean };
export type TravelerCoreTripExpenses = {
  trip: { id: string; title: string; budgetTotal: number | null; currency: string | null; startDate: string | null; endDate: string | null };
  totals: { spent: number | null; remaining: number | null; unconverted: number; byCurrency: Record<string, number>; count: number };
  expenses: TravelerCoreExpense[];
};
export type TravelerCoreTrip = Required<Omit<TravelerCoreTripFields, 'travelers'>> & { id: string; travelers: number; version: number; updatedBy: string; updatedAt: string; deleted: boolean; localId: string | null; platforms: string[] };
export type TravelerCoreWalletBalance = { subject: string; availableTokens: number };
export type TravelerCoreProfilePatch = Partial<Pick<TravelerCoreProfile, 'firstName' | 'lastName' | 'photoUrl' | 'phone' | 'language' | 'currency'>>;

/**
 * Server-to-server client for TravelerCore's identity API (header `x-traveler-client`).
 * Disabled when TRAVELER_CORE_URL / TRAVELER_CORE_CLIENT are unset. Never call it from a browser.
 */
@Injectable()
export class TravelerCoreClient {
  private readonly url?: string;
  private readonly credential?: string;
  constructor(config: ConfigService) {
    // Accept the Core origin with or without a trailing /api.
    this.url = config.get<string>('TRAVELER_CORE_URL')?.replace(/\/+$/, '').replace(/\/api$/, '') || undefined;
    this.credential = config.get<string>('TRAVELER_CORE_CLIENT') || undefined;
  }
  get enabled() { return Boolean(this.url && this.credential); }

  login(body: { email: string; password: string }) { return this.request<TravelerCoreTokens>('login', body); }
  register(body: { email: string; password: string; firstName?: string; lastName?: string; emailVerified?: boolean }) { return this.request<TravelerCoreTokens>('register', body); }
  /** Issues Core tokens for an existing Core identity. Only call after GoCity itself verified the user's email. */
  issue(email: string) { return this.request<TravelerCoreTokens>('issue', { email }); }
  exists(email: string) { return this.request<{ exists: boolean }>('exists', { email }); }

  /**
   * Verifies a Core access token and resolves the stable subject. This is the single verification
   * seam: today Core checks its HMAC signature and session version itself; when Core moves to
   * RS256/JWKS this can verify locally (and still ask Core about revocation) without changing callers.
   */
  validate(accessToken: string) { return this.request<TravelerCoreIdentity>('validate', { accessToken }); }
  createMobileHandoff(subject: string, targetClient: string) { return this.request<{ code: string; expiresIn: number }>('mobile-handoff/create', { subject, targetClient }); }
  exchangeMobileHandoff(code: string) { return this.request<TravelerCoreTokens>('mobile-handoff/exchange', { code }); }

  /** Shared profile (name, photo, phone, language, currency) kept in sync with SmartTravel. */
  getProfile(subject: string) { return this.request<TravelerCoreProfile>('profile', { subject }); }
  /** Omitted fields are kept; null clears a field. */
  updateProfile(subject: string, patch: TravelerCoreProfilePatch) { return this.request<TravelerCoreProfile>('profile/update', { subject, ...patch }); }

  // ── Shared token wallet (balance is per traveler, shared with SmartTravel) ──
  walletBalance(subject: string) { return this.call<TravelerCoreWalletBalance>('GET', `wallet/${encodeURIComponent(subject)}`); }
  walletPrices() { return this.call<Array<{ service: string; tokenCost: number }>>('GET', 'wallet/prices/services'); }
  /** Debits tokens. 402 NOT_ENOUGH_TOKENS (with requiredTokens/availableTokens) when the balance is too low. */
  walletSpend(subject: string, amount: number, reason: string, idempotencyKey: string) { return this.call<TravelerCoreWalletBalance>('POST', `wallet/${encodeURIComponent(subject)}/spend`, { amount, reason, idempotencyKey }); }
  /** Token packages both apps sell (managed in SmartTravel's admin). Price is in `currency`. */
  walletPackages() { return this.call<Array<{ id: string; name: string; description: string | null; tokenCount: number; price: number; currency: string }>>('GET', 'wallet/packages/list'); }
  /** Credits purchased tokens; `idempotencyKey` makes a retried grant count once. */
  walletGrant(subject: string, amount: number, reason: string, idempotencyKey: string) { return this.call<TravelerCoreWalletBalance>('POST', `wallet/${encodeURIComponent(subject)}/grant`, { amount, reason, idempotencyKey }); }
  /** Reverses the spend made with `idempotencyKey` (applied once). */
  walletRefund(subject: string, idempotencyKey: string, reason: string) { return this.call<TravelerCoreWalletBalance>('POST', `wallet/${encodeURIComponent(subject)}/refund`, { idempotencyKey, reason }); }

  // ── Shared trips (common fields only; each app keeps its own trip) ──
  tripsList(subject: string) { return this.call<TravelerCoreTrip[]>('POST', 'trips/list', { subject }); }
  /** Creates or updates the shared copy of GoCity trip `localId`. Omitted fields are kept. */
  tripsUpsert(subject: string, localId: string, fields: TravelerCoreTripFields) { return this.call<TravelerCoreTrip>('POST', 'trips/upsert', { subject, localId, ...fields }); }
  tripsLink(subject: string, tripId: string, localId: string) { return this.call<TravelerCoreTrip>('POST', 'trips/link', { subject, tripId, localId }); }
  tripsDelete(subject: string, localId: string) { return this.call<{ deleted: boolean }>('POST', 'trips/delete', { subject, localId }); }
  // ── Shared expenses (added in SmartTravel, read here) ──
  /** A shared trip's expenses (every member's) with totals in the trip currency. */
  /** Creates or updates the shared copy of GoCity expense `localId`. */
  expensesUpsert(subject: string, localId: string, fields: TravelerCoreExpenseFields) { return this.call<TravelerCoreExpense>('POST', 'expenses/upsert', { subject, localId, ...fields }); }
  expensesDelete(subject: string, localId: string) { return this.call<{ deleted: boolean }>('POST', 'expenses/delete', { subject, localId }); }
  expensesForTrip(subject: string, tripId: string) { return this.call<TravelerCoreTripExpenses>('POST', 'expenses/trip', { subject, tripId }); }
  tripsUnlink(subject: string, localId: string) { return this.call<{ unlinked: boolean }>('POST', 'trips/unlink', { subject, localId }); }

  private request<T>(path: string, body: object): Promise<T> {
    return this.call<T>('POST', `identity/${path}`, body);
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
    if (!this.enabled) throw new ServiceUnavailableException('TravelerCore is not configured');
    let response: Response;
    try {
      response = await fetch(`${this.url}/api/internal/${path}`, { method, headers: { 'content-type': 'application/json', 'x-traveler-client': this.credential! }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(5000) });
    } catch { throw new ServiceUnavailableException('TravelerCore is unavailable'); }
    const data = (await response.json().catch(() => null)) as ({ code?: string; message?: unknown } & Record<string, unknown>) | null;
    if (!response.ok) {
      const message = typeof data?.message === 'string' ? data.message : 'TravelerCore rejected the request';
      throw new HttpException({ ...(data ?? {}), code: data?.code, message }, response.status >= 500 ? 503 : response.status);
    }
    return data as T;
  }
}
