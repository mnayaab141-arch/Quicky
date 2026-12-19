import { timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import { logger } from '../../utils/logger.js';

export interface OtpProvider {
  request(phoneE164: string): Promise<string | undefined>;
  verify(phoneE164: string, requestId: string | undefined, code: string): Promise<boolean>;
}

class DevelopmentOtpProvider implements OtpProvider {
  async request(_phoneE164: string): Promise<string | undefined> {
    return undefined;
  }

  async verify(_phoneE164: string, _requestId: string | undefined, code: string): Promise<boolean> {
    const expected = env.DEV_OTP_CODE;
    if (!expected || expected.length !== code.length) {
      return false;
    }
    return timingSafeEqual(Buffer.from(expected), Buffer.from(code));
  }
}

interface Msg91Response {
  type?: string;
  request_id?: string;
}

class Msg91OtpProvider implements OtpProvider {
  private readonly baseUrl = 'https://control.msg91.com/api/v5/otp';

  async request(phoneE164: string): Promise<string | undefined> {
    const url = new URL(this.baseUrl);
    url.searchParams.set('template_id', env.MSG91_OTP_TEMPLATE_ID ?? '');
    url.searchParams.set('mobile', phoneE164.replace('+', ''));
    url.searchParams.set('otp_length', '6');
    url.searchParams.set('otp_expiry', '5');

    let response: globalThis.Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { authkey: env.MSG91_AUTH_KEY ?? '', 'content-type': 'application/json' },
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new AppError(503, 'OTP_PROVIDER_UNAVAILABLE', 'The OTP provider could not be reached.');
    }
    const body = await this.readResponse(response);
    if (!response.ok || body.type?.toLowerCase() !== 'success' || !body.request_id) {
      throw new AppError(503, 'OTP_PROVIDER_UNAVAILABLE', 'Unable to send a verification code right now.');
    }
    return body.request_id;
  }

  async verify(phoneE164: string, _requestId: string | undefined, code: string): Promise<boolean> {
    const url = new URL(`${this.baseUrl}/verify`);
    url.searchParams.set('mobile', phoneE164.replace('+', ''));
    url.searchParams.set('otp', code);
    let response: globalThis.Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: { authkey: env.MSG91_AUTH_KEY ?? '' },
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new AppError(503, 'OTP_PROVIDER_UNAVAILABLE', 'The OTP provider could not be reached.');
    }
    const body = await this.readResponse(response);
    if (!response.ok) {
      throw new AppError(503, 'OTP_PROVIDER_UNAVAILABLE', 'The OTP provider could not verify the code.');
    }
    return body.type?.toLowerCase() === 'success';
  }

  private async readResponse(response: globalThis.Response): Promise<Msg91Response> {
    try {
      const body: unknown = await response.json();
      if (typeof body === 'object' && body !== null) {
        const type = 'type' in body && typeof body.type === 'string' ? body.type : undefined;
        const requestId = 'request_id' in body && typeof body.request_id === 'string'
          ? body.request_id
          : undefined;
        return {
          ...(type === undefined ? {} : { type }),
          ...(requestId === undefined ? {} : { request_id: requestId }),
        };
      }
    } catch {
      throw new AppError(503, 'OTP_PROVIDER_UNAVAILABLE', 'The OTP provider returned an invalid response.');
    }
    throw new AppError(503, 'OTP_PROVIDER_UNAVAILABLE', 'The OTP provider returned an invalid response.');
  }
}

export async function sendFast2SmsOtp(phoneE164: string, code: string): Promise<string | undefined> {
  const apiKey = (process.env.FAST2SMS_API_KEY ?? env.FAST2SMS_API_KEY ?? '').trim();
  if (!apiKey) {
    throw new AppError(503, 'OTP_PROVIDER_UNAVAILABLE', 'Fast2SMS API key is not configured.');
  }

  const tenDigit = phoneE164.replace(/^\+91/, '').replace(/\D/g, '');
  if (!/^[6-9]\d{9}$/.test(tenDigit)) {
    throw new AppError(400, 'INVALID_PHONE', 'Enter a valid 10-digit Indian mobile number.');
  }

  const route = ((process.env.FAST2SMS_ROUTE ?? env.FAST2SMS_ROUTE ?? 'otp').trim().toLowerCase()) as 'otp' | 'q' | 'dlt';
  const payload: Record<string, string> = {
    route,
    numbers: tenDigit,
  };

  if (route === 'dlt') {
    payload.sender_id = (process.env.FAST2SMS_SENDER_ID ?? env.FAST2SMS_SENDER_ID ?? '').trim();
    payload.message = (process.env.FAST2SMS_DLT_MESSAGE_ID ?? env.FAST2SMS_DLT_MESSAGE_ID ?? '').trim();
    payload.variables_values = code;
  } else if (route === 'q') {
    payload.message = `Your Quicky verification code is ${code}. Valid for 5 minutes. Do not share this OTP.`;
    payload.language = 'english';
  } else {
    payload.variables_values = code;
  }

  let response: globalThis.Response;
  try {
    response = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        authorization: apiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8_000),
    });
  } catch (error) {
    logger.warn('Fast2SMS network error', {
      route,
      error: error instanceof Error ? error.message : String(error),
    });
    throw new AppError(503, 'OTP_PROVIDER_UNAVAILABLE', 'The SMS OTP provider could not be reached.');
  }

  const body = (await response.json().catch(() => null)) as
    | { return?: boolean; request_id?: string; message?: string | string[] }
    | null;

  if (!response.ok || body?.return !== true) {
    const providerMessage = Array.isArray(body?.message)
      ? body.message.join('; ')
      : typeof body?.message === 'string'
        ? body.message
        : `HTTP ${response.status}`;
    logger.warn('Fast2SMS OTP rejected', {
      route,
      status: response.status,
      providerMessage,
    });
    throw new AppError(503, 'OTP_PROVIDER_UNAVAILABLE', 'Unable to send SMS verification code right now.');
  }

  return typeof body.request_id === 'string' ? body.request_id : undefined;
}

export const otpProvider: OtpProvider =
  env.OTP_PROVIDER === 'msg91' ? new Msg91OtpProvider() : new DevelopmentOtpProvider();
