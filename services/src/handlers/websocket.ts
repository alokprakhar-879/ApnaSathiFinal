import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import type { DispatchStore } from '../lib/dispatchStore.js';

export interface WebSocketDeps {
  store: DispatchStore;
  resolveTokenUser?: (token: string | undefined) => {
    userId: string;
    role: 'client' | 'family' | 'volunteer' | 'admin';
    volunteerId?: string;
  } | null;
}

/**
 * API Gateway WebSocket handlers ($connect, $disconnect, $default).
 * Stores connectionId in DynamoDB with TTL (2 hours) and authenticates $connect via Cognito token.
 */
export function createWebSocketHandlers(deps: WebSocketDeps) {
  return {
    async connect(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
      const connectionId = event.requestContext.connectionId;
      if (!connectionId) {
        return { statusCode: 400, body: 'Missing connectionId' };
      }

      const token =
        event.queryStringParameters?.token ??
        event.headers.Authorization?.replace(/^Bearer\s+/i, '');
      const user = deps.resolveTokenUser ? deps.resolveTokenUser(token) : null;
      if (!user) {
        return { statusCode: 401, body: 'Unauthorized' };
      }

      await deps.store.saveWsConnection({
        connectionId,
        userId: user.userId,
        role: user.role,
        volunteerId: user.volunteerId,
        connectedAtIso: new Date().toISOString(),
        ttlEpochSec: Math.floor(Date.now() / 1000) + 2 * 60 * 60,
      });

      return { statusCode: 200, body: 'Connected' };
    },

    async disconnect(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
      const connectionId = event.requestContext.connectionId;
      if (connectionId) {
        await deps.store.removeWsConnection(connectionId);
      }
      return { statusCode: 200, body: 'Disconnected' };
    },

    async defaultHandler(): Promise<APIGatewayProxyResult> {
      return { statusCode: 200, body: JSON.stringify({ type: 'PONG' }) };
    },
  };
}
