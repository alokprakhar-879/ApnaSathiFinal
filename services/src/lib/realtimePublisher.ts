import type { WsEventMessage } from '@saathi/shared';
import type { DispatchStore } from './dispatchStore.js';

export interface RealtimePublisher {
  sendToConnections(connectionIds: string[], message: WsEventMessage): Promise<void>;
  sendFallbackAlert(params: {
    volunteerId: string;
    channel: 'sns_sms' | 'sns_email' | 'none';
    subject: string;
    body: string;
  }): Promise<void>;
  notifyAdminNoVolunteer(params: { bookingId: string; message: string }): Promise<void>;
}

/**
 * Records all outbound WebSocket and SNS fallback messages in memory (for tests & local dev).
 */
export class InMemoryRealtimePublisher implements RealtimePublisher {
  readonly sentMessages: Array<{ connectionIds: string[]; message: WsEventMessage }> = [];
  readonly fallbackAlerts: Array<{
    volunteerId: string;
    channel: 'sns_sms' | 'sns_email' | 'none';
    subject: string;
    body: string;
  }> = [];
  readonly adminAlerts: Array<{ bookingId: string; message: string }> = [];

  async sendToConnections(connectionIds: string[], message: WsEventMessage): Promise<void> {
    this.sentMessages.push({ connectionIds: [...connectionIds], message });
  }

  async sendFallbackAlert(params: {
    volunteerId: string;
    channel: 'sns_sms' | 'sns_email' | 'none';
    subject: string;
    body: string;
  }): Promise<void> {
    if (params.channel === 'none') return;
    this.fallbackAlerts.push(params);
  }

  async notifyAdminNoVolunteer(params: { bookingId: string; message: string }): Promise<void> {
    this.adminAlerts.push(params);
  }
}

export async function broadcastToUser(
  store: DispatchStore,
  publisher: RealtimePublisher,
  userId: string,
  message: WsEventMessage,
): Promise<void> {
  const conns = await store.listConnectionsByUser(userId);
  if (conns.length > 0) {
    await publisher.sendToConnections(
      conns.map((c) => c.connectionId),
      message,
    );
  }
}

export async function broadcastToVolunteer(
  store: DispatchStore,
  publisher: RealtimePublisher,
  volunteerId: string,
  message: WsEventMessage,
  fallbackIfOffline?: {
    channel: 'sns_sms' | 'sns_email' | 'none';
    subject: string;
    body: string;
  },
): Promise<boolean> {
  const conns = await store.listConnectionsByVolunteer(volunteerId);
  if (conns.length > 0) {
    await publisher.sendToConnections(
      conns.map((c) => c.connectionId),
      message,
    );
    return true;
  }
  if (fallbackIfOffline && fallbackIfOffline.channel !== 'none') {
    await publisher.sendFallbackAlert({
      volunteerId,
      channel: fallbackIfOffline.channel,
      subject: fallbackIfOffline.subject,
      body: fallbackIfOffline.body,
    });
  }
  return false;
}
