import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { jsonResponse } from '../lib/response.js';

export async function handler(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return jsonResponse(
    200,
    {
      status: 'ok',
      service: 'saathi-api',
      env: process.env.SAATHI_ENV ?? 'dev',
      timestamp: new Date().toISOString(),
    },
    {
      origin: event.headers.origin ?? event.headers.Origin,
      allowedOrigins,
    },
  );
}
