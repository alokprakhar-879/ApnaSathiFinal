import type { APIGatewayProxyResult } from 'aws-lambda';

export interface CorsConfig {
  allowedOrigins: string[];
  allowCredentials?: boolean;
}

export function resolveCorsOrigin(
  requestOrigin: string | undefined,
  allowedOrigins: string[],
): string | null {
  if (!requestOrigin) {
    return null;
  }
  const normalized = requestOrigin.trim().toLowerCase();
  for (const allowed of allowedOrigins) {
    if (allowed.trim().toLowerCase() === normalized) {
      return requestOrigin;
    }
  }
  return null;
}

export function jsonResponse(
  statusCode: number,
  body: unknown,
  options: {
    origin?: string;
    allowedOrigins: string[];
    setCookies?: string[];
    extraHeaders?: Record<string, string>;
  },
): APIGatewayProxyResult {
  const matchedOrigin = resolveCorsOrigin(options.origin, options.allowedOrigins);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(options.extraHeaders ?? {}),
  };

  if (matchedOrigin) {
    headers['Access-Control-Allow-Origin'] = matchedOrigin;
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers['Vary'] = 'Origin';
  }

  const result: APIGatewayProxyResult = {
    statusCode,
    headers,
    body: JSON.stringify(body),
  };

  if (options.setCookies && options.setCookies.length > 0) {
    result.multiValueHeaders = {
      'Set-Cookie': options.setCookies,
    };
  }

  return result;
}
