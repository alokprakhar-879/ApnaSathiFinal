import { randomUUID } from 'node:crypto';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import {
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  InvalidBookingTransitionError,
  type AuditLogEntry,
  type BookingRecord,
  type BookingStatus,
  type ElderProfile,
  type EmergencyHelpline,
  type PricingConfig,
  type VolunteerProfile,
  type VolunteerVerificationStatus,
  assertTransitionAllowed,
} from '@saathi/shared';

function isConditionalFailure(err: unknown): boolean {
  if (err instanceof ConditionalCheckFailedException) {
    return true;
  }
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: string }).name === 'ConditionalCheckFailedException'
  );
}

export interface SaathiDataRepository {
  // Pricing & Config
  getPricingConfig(countryCode: string, zone: string): Promise<PricingConfig | null>;
  savePricingConfig(config: PricingConfig): Promise<void>;
  getEmergencyNumbers(countryCode: string): Promise<EmergencyHelpline[] | null>;
  saveEmergencyNumbers(countryCode: string, numbers: readonly EmergencyHelpline[]): Promise<void>;

  // Elders
  createElder(elder: ElderProfile): Promise<void>;
  listEldersByUser(ownerUserId: string): Promise<ElderProfile[]>;
  getElderById(ownerUserId: string, elderId: string): Promise<ElderProfile | null>;

  // Volunteers (for seeding & Part 3)
  saveVolunteer(volunteer: VolunteerProfile): Promise<void>;
  listVolunteersByGeohashPrefix(prefix5: string): Promise<VolunteerProfile[]>;
  listVolunteersByStatus(status: VolunteerVerificationStatus): Promise<VolunteerProfile[]>;

  // Bookings
  createBooking(booking: BookingRecord): Promise<void>;
  getBookingById(bookingId: string): Promise<BookingRecord | null>;
  listBookingsByUser(userId: string): Promise<BookingRecord[]>;
  listBookingsByStatus(status: BookingStatus, datePrefix?: string): Promise<BookingRecord[]>;
  /**
   * Conditional transition enforcing BOTH state machine rules AND optimistic concurrency (version).
   */
  transitionBooking(params: {
    bookingId: string;
    expectedStatus: BookingStatus;
    expectedVersion: number;
    toStatus: BookingStatus;
    nowIso: string;
    cancellationReason?: string;
    dispatchIntentRecordedAtIso?: string;
  }): Promise<BookingRecord>;

  // Audit Log
  writeAuditLog(entry: Omit<AuditLogEntry, 'auditId'>): Promise<AuditLogEntry>;

  // Location Cache (TTL-backed)
  getCachedLocation<T>(cacheKey: string): Promise<T | null>;
  setCachedLocation<T>(cacheKey: string, value: T, ttlSeconds: number): Promise<void>;
}

/**
 * Single-table DynamoDB repository for Saathi Part 2.
 *
 * Keys:
 * - Primary Table: pk, sk
 *   - User:             USER#<userId>       / PROFILE
 *   - ElderProfile:     USER#<userId>       / ELDER#<elderId>
 *   - Booking:          BOOKING#<bookingId> / META
 *   - Volunteer:        VOL#<volunteerId>   / PROFILE
 *   - PricingConfig:    CONFIG#PRICING#<CC> / ZONE#<zone>
 *   - EmergencyNumbers: CONFIG#EMERGENCY#<CC> / LIST
 *   - AuditLog:         AUDIT#<type>#<id>   / <timestampIso>#<auditId>
 *   - LocationCache:    CACHE#LOC#<key>     / VAL  (ttlEpochSec)
 *
 * GSIs:
 * - gsi1 (Bookings by User):       gsi1pk = USER#<userId>,      gsi1sk = BOOKING#<createdAtIso>#<id>
 * - gsi2 (Bookings by Status/Day): gsi2pk = STATUS#<status>,    gsi2sk = <dateIso>#<id>
 * - gsi3 (Volunteers by Geohash):  gsi3pk = GEO#<prefix5>,      gsi3sk = VOL#<volunteerId>
 * - gsi4 (Volunteers by Status):   gsi4pk = VOL_STATUS#<st>,    gsi4sk = VOL#<volunteerId>
 */
export class DynamoSaathiRepository implements SaathiDataRepository {
  constructor(
    private readonly docClient: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  async getPricingConfig(countryCode: string, zone: string): Promise<PricingConfig | null> {
    const res = await this.docClient.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `CONFIG#PRICING#${countryCode}`, sk: `ZONE#${zone}` },
      }),
    );
    return (res.Item?.data as PricingConfig | undefined) ?? null;
  }

  async savePricingConfig(config: PricingConfig): Promise<void> {
    await this.docClient.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: `CONFIG#PRICING#${config.countryCode}`,
          sk: `ZONE#${config.zone}`,
          entityType: 'PRICING_CONFIG',
          data: config,
        },
      }),
    );
  }

  async getEmergencyNumbers(countryCode: string): Promise<EmergencyHelpline[] | null> {
    const res = await this.docClient.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `CONFIG#EMERGENCY#${countryCode}`, sk: 'LIST' },
      }),
    );
    return (res.Item?.data as EmergencyHelpline[] | undefined) ?? null;
  }

  async saveEmergencyNumbers(
    countryCode: string,
    numbers: readonly EmergencyHelpline[],
  ): Promise<void> {
    await this.docClient.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: `CONFIG#EMERGENCY#${countryCode}`,
          sk: 'LIST',
          entityType: 'EMERGENCY_NUMBERS',
          data: numbers,
        },
      }),
    );
  }

  async createElder(elder: ElderProfile): Promise<void> {
    await this.docClient.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: `USER#${elder.ownerUserId}`,
          sk: `ELDER#${elder.elderId}`,
          entityType: 'ELDER',
          data: elder,
        },
      }),
    );
  }

  async listEldersByUser(ownerUserId: string): Promise<ElderProfile[]> {
    const res = await this.docClient.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
        ExpressionAttributeValues: {
          ':pk': `USER#${ownerUserId}`,
          ':prefix': 'ELDER#',
        },
      }),
    );
    return (res.Items ?? []).map((item) => item.data as ElderProfile);
  }

  async getElderById(ownerUserId: string, elderId: string): Promise<ElderProfile | null> {
    const res = await this.docClient.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `USER#${ownerUserId}`, sk: `ELDER#${elderId}` },
      }),
    );
    return (res.Item?.data as ElderProfile | undefined) ?? null;
  }

  async saveVolunteer(volunteer: VolunteerProfile): Promise<void> {
    await this.docClient.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: `VOL#${volunteer.volunteerId}`,
          sk: 'PROFILE',
          entityType: 'VOLUNTEER',
          gsi3pk: volunteer.geohashPrefix5 ? `GEO#${volunteer.geohashPrefix5}` : 'GEO#UNKNOWN',
          gsi3sk: `VOL#${volunteer.volunteerId}`,
          gsi4pk: `VOL_STATUS#${volunteer.status}`,
          gsi4sk: `VOL#${volunteer.volunteerId}`,
          data: volunteer,
        },
      }),
    );
  }

  async listVolunteersByGeohashPrefix(prefix5: string): Promise<VolunteerProfile[]> {
    const res = await this.docClient.send(
      new QueryCommand({
        TableName: this.tableName,
        IndexName: 'gsi3',
        KeyConditionExpression: 'gsi3pk = :pk',
        ExpressionAttributeValues: { ':pk': `GEO#${prefix5}` },
      }),
    );
    return (res.Items ?? []).map((item) => item.data as VolunteerProfile);
  }

  async listVolunteersByStatus(status: VolunteerVerificationStatus): Promise<VolunteerProfile[]> {
    const res = await this.docClient.send(
      new QueryCommand({
        TableName: this.tableName,
        IndexName: 'gsi4',
        KeyConditionExpression: 'gsi4pk = :pk',
        ExpressionAttributeValues: { ':pk': `VOL_STATUS#${status}` },
      }),
    );
    return (res.Items ?? []).map((item) => item.data as VolunteerProfile);
  }

  async createBooking(booking: BookingRecord): Promise<void> {
    const dateKey = booking.scheduledForIso ?? booking.createdAtIso;
    await this.docClient.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: `BOOKING#${booking.id}`,
          sk: 'META',
          entityType: 'BOOKING',
          bookingStatus: booking.status,
          version: booking.version,
          gsi1pk: `USER#${booking.createdBy}`,
          gsi1sk: `BOOKING#${booking.createdAtIso}#${booking.id}`,
          gsi2pk: `STATUS#${booking.status}`,
          gsi2sk: `${dateKey}#${booking.id}`,
          data: booking,
        },
        ConditionExpression: 'attribute_not_exists(pk)',
      }),
    );
  }

  async getBookingById(bookingId: string): Promise<BookingRecord | null> {
    const res = await this.docClient.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `BOOKING#${bookingId}`, sk: 'META' },
        ConsistentRead: true,
      }),
    );
    return (res.Item?.data as BookingRecord | undefined) ?? null;
  }

  async listBookingsByUser(userId: string): Promise<BookingRecord[]> {
    const res = await this.docClient.send(
      new QueryCommand({
        TableName: this.tableName,
        IndexName: 'gsi1',
        KeyConditionExpression: 'gsi1pk = :pk AND begins_with(gsi1sk, :prefix)',
        ExpressionAttributeValues: {
          ':pk': `USER#${userId}`,
          ':prefix': 'BOOKING#',
        },
        ScanIndexForward: false,
      }),
    );
    return (res.Items ?? []).map((item) => item.data as BookingRecord);
  }

  async listBookingsByStatus(status: BookingStatus, datePrefix?: string): Promise<BookingRecord[]> {
    const res = await this.docClient.send(
      new QueryCommand({
        TableName: this.tableName,
        IndexName: 'gsi2',
        KeyConditionExpression: datePrefix
          ? 'gsi2pk = :pk AND begins_with(gsi2sk, :datePrefix)'
          : 'gsi2pk = :pk',
        ExpressionAttributeValues: datePrefix
          ? { ':pk': `STATUS#${status}`, ':datePrefix': datePrefix }
          : { ':pk': `STATUS#${status}` },
      }),
    );
    return (res.Items ?? []).map((item) => item.data as BookingRecord);
  }

  async transitionBooking(params: {
    bookingId: string;
    expectedStatus: BookingStatus;
    expectedVersion: number;
    toStatus: BookingStatus;
    nowIso: string;
    cancellationReason?: string;
    dispatchIntentRecordedAtIso?: string;
  }): Promise<BookingRecord> {
    assertTransitionAllowed(params.expectedStatus, params.toStatus);

    const existing = await this.getBookingById(params.bookingId);
    if (!existing) {
      throw new Error(`Booking not found: ${params.bookingId}`);
    }
    if (existing.status !== params.expectedStatus || existing.version !== params.expectedVersion) {
      throw new InvalidBookingTransitionError(existing.status, params.toStatus);
    }

    const updated: BookingRecord = {
      ...existing,
      status: params.toStatus,
      version: existing.version + 1,
      updatedAtIso: params.nowIso,
      ...(params.cancellationReason !== undefined
        ? { cancellationReason: params.cancellationReason }
        : {}),
      ...(params.dispatchIntentRecordedAtIso !== undefined
        ? { dispatchIntentRecordedAtIso: params.dispatchIntentRecordedAtIso }
        : {}),
    };

    const dateKey = updated.scheduledForIso ?? updated.createdAtIso;
    try {
      await this.docClient.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `BOOKING#${params.bookingId}`, sk: 'META' },
          UpdateExpression:
            'SET #st = :toStatus, #ver = :newVersion, gsi2pk = :gsi2pk, gsi2sk = :gsi2sk, #data = :data',
          ConditionExpression: 'attribute_exists(pk) AND #st = :expectedStatus AND #ver = :expectedVersion',
          ExpressionAttributeNames: {
            '#st': 'bookingStatus',
            '#ver': 'version',
            '#data': 'data',
          },
          ExpressionAttributeValues: {
            ':toStatus': params.toStatus,
            ':newVersion': updated.version,
            ':gsi2pk': `STATUS#${params.toStatus}`,
            ':gsi2sk': `${dateKey}#${updated.id}`,
            ':data': updated,
            ':expectedStatus': params.expectedStatus,
            ':expectedVersion': params.expectedVersion,
          },
        }),
      );
      return updated;
    } catch (err) {
      if (isConditionalFailure(err)) {
        throw new InvalidBookingTransitionError(params.expectedStatus, params.toStatus);
      }
      throw err;
    }
  }

  async writeAuditLog(entry: Omit<AuditLogEntry, 'auditId'>): Promise<AuditLogEntry> {
    const full: AuditLogEntry = {
      auditId: randomUUID(),
      ...entry,
    };
    await this.docClient.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: `AUDIT#${full.entityType}#${full.entityId}`,
          sk: `${full.timestampIso}#${full.auditId}`,
          entityType: 'AUDIT_LOG',
          data: full,
        },
      }),
    );
    return full;
  }

  async getCachedLocation<T>(cacheKey: string): Promise<T | null> {
    const res = await this.docClient.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `CACHE#LOC#${cacheKey}`, sk: 'VAL' },
      }),
    );
    const ttl = typeof res.Item?.ttlEpochSec === 'number' ? res.Item.ttlEpochSec : 0;
    if (!res.Item || (ttl > 0 && ttl <= Math.floor(Date.now() / 1000))) {
      return null;
    }
    return (res.Item.data as T | undefined) ?? null;
  }

  async setCachedLocation<T>(cacheKey: string, value: T, ttlSeconds: number): Promise<void> {
    const ttlEpochSec = Math.floor(Date.now() / 1000) + ttlSeconds;
    await this.docClient.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: `CACHE#LOC#${cacheKey}`,
          sk: 'VAL',
          entityType: 'LOCATION_CACHE',
          ttlEpochSec,
          data: value,
        },
      }),
    );
  }
}

/**
 * In-memory implementation for local dev server and unit/integration tests.
 */
export class InMemorySaathiRepository implements SaathiDataRepository {
  readonly pricingConfigs = new Map<string, PricingConfig>();
  readonly emergencyNumbers = new Map<string, EmergencyHelpline[]>();
  readonly elders = new Map<string, ElderProfile>();
  readonly volunteers = new Map<string, VolunteerProfile>();
  readonly bookings = new Map<string, BookingRecord>();
  readonly auditLogs: AuditLogEntry[] = [];
  readonly locationCache = new Map<string, { value: unknown; expiresAtMs: number }>();

  async getPricingConfig(countryCode: string, zone: string): Promise<PricingConfig | null> {
    return this.pricingConfigs.get(`${countryCode}#${zone}`) ?? null;
  }

  async savePricingConfig(config: PricingConfig): Promise<void> {
    this.pricingConfigs.set(`${config.countryCode}#${config.zone}`, { ...config });
  }

  async getEmergencyNumbers(countryCode: string): Promise<EmergencyHelpline[] | null> {
    return this.emergencyNumbers.get(countryCode) ?? null;
  }

  async saveEmergencyNumbers(
    countryCode: string,
    numbers: readonly EmergencyHelpline[],
  ): Promise<void> {
    this.emergencyNumbers.set(countryCode, [...numbers]);
  }

  async createElder(elder: ElderProfile): Promise<void> {
    this.elders.set(`${elder.ownerUserId}#${elder.elderId}`, { ...elder });
  }

  async listEldersByUser(ownerUserId: string): Promise<ElderProfile[]> {
    return Array.from(this.elders.values()).filter((e) => e.ownerUserId === ownerUserId);
  }

  async getElderById(ownerUserId: string, elderId: string): Promise<ElderProfile | null> {
    return this.elders.get(`${ownerUserId}#${elderId}`) ?? null;
  }

  async saveVolunteer(volunteer: VolunteerProfile): Promise<void> {
    this.volunteers.set(volunteer.volunteerId, { ...volunteer });
  }

  async listVolunteersByGeohashPrefix(prefix5: string): Promise<VolunteerProfile[]> {
    return Array.from(this.volunteers.values()).filter((v) => v.geohashPrefix5 === prefix5);
  }

  async listVolunteersByStatus(status: VolunteerVerificationStatus): Promise<VolunteerProfile[]> {
    return Array.from(this.volunteers.values()).filter((v) => v.status === status);
  }

  async createBooking(booking: BookingRecord): Promise<void> {
    if (this.bookings.has(booking.id)) {
      throw new Error(`Booking already exists: ${booking.id}`);
    }
    this.bookings.set(booking.id, { ...booking });
  }

  async getBookingById(bookingId: string): Promise<BookingRecord | null> {
    const b = this.bookings.get(bookingId);
    return b ? { ...b } : null;
  }

  async listBookingsByUser(userId: string): Promise<BookingRecord[]> {
    return Array.from(this.bookings.values())
      .filter((b) => b.createdBy === userId)
      .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
  }

  async listBookingsByStatus(status: BookingStatus, datePrefix?: string): Promise<BookingRecord[]> {
    return Array.from(this.bookings.values()).filter((b) => {
      if (b.status !== status) return false;
      if (!datePrefix) return true;
      const dateKey = b.scheduledForIso ?? b.createdAtIso;
      return dateKey.startsWith(datePrefix);
    });
  }

  async transitionBooking(params: {
    bookingId: string;
    expectedStatus: BookingStatus;
    expectedVersion: number;
    toStatus: BookingStatus;
    nowIso: string;
    cancellationReason?: string;
    dispatchIntentRecordedAtIso?: string;
  }): Promise<BookingRecord> {
    assertTransitionAllowed(params.expectedStatus, params.toStatus);
    const existing = this.bookings.get(params.bookingId);
    if (!existing) {
      throw new Error(`Booking not found: ${params.bookingId}`);
    }
    if (existing.status !== params.expectedStatus || existing.version !== params.expectedVersion) {
      throw new InvalidBookingTransitionError(existing.status, params.toStatus);
    }
    const updated: BookingRecord = {
      ...existing,
      status: params.toStatus,
      version: existing.version + 1,
      updatedAtIso: params.nowIso,
      ...(params.cancellationReason !== undefined
        ? { cancellationReason: params.cancellationReason }
        : {}),
      ...(params.dispatchIntentRecordedAtIso !== undefined
        ? { dispatchIntentRecordedAtIso: params.dispatchIntentRecordedAtIso }
        : {}),
    };
    this.bookings.set(params.bookingId, updated);
    return { ...updated };
  }

  async writeAuditLog(entry: Omit<AuditLogEntry, 'auditId'>): Promise<AuditLogEntry> {
    const full: AuditLogEntry = {
      auditId: randomUUID(),
      ...entry,
    };
    this.auditLogs.push(full);
    return full;
  }

  async getCachedLocation<T>(cacheKey: string): Promise<T | null> {
    const entry = this.locationCache.get(cacheKey);
    if (!entry || entry.expiresAtMs <= Date.now()) {
      this.locationCache.delete(cacheKey);
      return null;
    }
    return entry.value as T;
  }

  async setCachedLocation<T>(cacheKey: string, value: T, ttlSeconds: number): Promise<void> {
    this.locationCache.set(cacheKey, {
      value,
      expiresAtMs: Date.now() + ttlSeconds * 1000,
    });
  }
}
