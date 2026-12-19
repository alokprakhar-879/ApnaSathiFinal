export type UserGroup = 'client' | 'family' | 'volunteer' | 'admin';

export type AuthIntent = 'need_help' | 'book_for_parent' | 'want_to_help';

export interface AuthUser {
  sub: string;
  email?: string;
  phoneNumber?: string;
  name: string;
  picture?: string;
  groups: UserGroup[];
  selectedIntent?: AuthIntent;
  authMethod: 'google' | 'phone_otp';
}

export type SessionErrorCode =
  | 'SESSION_EXPIRED'
  | 'SESSION_REVOKED'
  | 'SESSION_MISSING'
  | 'RATE_LIMITED'
  | 'INVALID_REQUEST';

export interface SessionState {
  authenticated: boolean;
  user: AuthUser | null;
  expiresAtEpochSec?: number;
  errorCode?: SessionErrorCode;
}
