import type {
  CreateAuthChallengeTriggerEvent,
  DefineAuthChallengeTriggerEvent,
  VerifyAuthChallengeResponseTriggerEvent,
} from 'aws-lambda';
import { constantTimeHexEqual, generateFourDigitOtp, hashOtpCode } from '@saathi/shared/otp';
import { getSecretValue } from '../lib/secrets.js';

/**
 * Cognito Custom Auth flow: DefineAuthChallenge for optional phone OTP sign-in.
 */
export async function defineAuthChallengeHandler(
  event: DefineAuthChallengeTriggerEvent,
): Promise<DefineAuthChallengeTriggerEvent> {
  const session = event.request.session ?? [];

  if (session.length === 0) {
    event.response.issueTokens = false;
    event.response.failAuthentication = false;
    event.response.challengeName = 'CUSTOM_CHALLENGE';
    return event;
  }

  const lastAttempt = session[session.length - 1];
  if (lastAttempt?.challengeName === 'CUSTOM_CHALLENGE' && lastAttempt.challengeResult === true) {
    event.response.issueTokens = true;
    event.response.failAuthentication = false;
    return event;
  }

  if (session.length >= 5) {
    event.response.issueTokens = false;
    event.response.failAuthentication = true;
    return event;
  }

  event.response.issueTokens = false;
  event.response.failAuthentication = false;
  event.response.challengeName = 'CUSTOM_CHALLENGE';
  return event;
}

/**
 * Cognito Custom Auth flow: CreateAuthChallenge stores only an HMAC hash in privateChallengeParameters.
 */
export async function createAuthChallengeHandler(
  event: CreateAuthChallengeTriggerEvent,
): Promise<CreateAuthChallengeTriggerEvent> {
  const secret = await getSecretValue({
    secretArn: process.env.OTP_HMAC_SECRET_ARN,
    devFallback: process.env.OTP_HMAC_DEV_SECRET,
  });

  const otp = generateFourDigitOtp();
  const salt = `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  const challengeId = event.request.userAttributes.sub ?? event.userName;
  const hmacHash = hashOtpCode(secret, challengeId, salt, otp);
  const expiresAtMs = Date.now() + 10 * 60 * 1000;

  // Delivery via SNS happens here in staging/prod; never log plain OTP
  event.response.publicChallengeParameters = {
    channel: 'sms',
    expiresAtMs: String(expiresAtMs),
  };
  event.response.privateChallengeParameters = {
    hmacHash,
    salt,
    challengeId,
    expiresAtMs: String(expiresAtMs),
  };
  event.response.challengeMetadata = 'SAATHI_PHONE_OTP_V1';
  return event;
}

/**
 * Cognito Custom Auth flow: VerifyAuthChallengeResponse uses constant-time HMAC check.
 */
export async function verifyAuthChallengeResponseHandler(
  event: VerifyAuthChallengeResponseTriggerEvent,
): Promise<VerifyAuthChallengeResponseTriggerEvent> {
  const secret = await getSecretValue({
    secretArn: process.env.OTP_HMAC_SECRET_ARN,
    devFallback: process.env.OTP_HMAC_DEV_SECRET,
  });

  const params = event.request.privateChallengeParameters ?? {};
  const expiresAtMs = Number(params.expiresAtMs ?? 0);
  if (!params.hmacHash || !params.salt || !params.challengeId || Date.now() > expiresAtMs) {
    event.response.answerCorrect = false;
    return event;
  }

  const candidate = (event.request.challengeAnswer ?? '').trim();
  if (!/^\d{4}$/.test(candidate)) {
    event.response.answerCorrect = false;
    return event;
  }

  const candidateHash = hashOtpCode(secret, params.challengeId, params.salt, candidate);
  event.response.answerCorrect = constantTimeHexEqual(candidateHash, params.hmacHash);
  return event;
}
