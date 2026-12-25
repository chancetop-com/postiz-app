import { sign, SignOptions, verify, VerifyOptions } from 'jsonwebtoken';
import { hashSync, compareSync } from 'bcrypt';
import crypto from 'crypto';
// @ts-ignore
import EVP_BytesToKey from 'evp_bytestokey';
const algorithm = 'aes-256-cbc';
const { keyLength, ivLength } = crypto.getCipherInfo(algorithm);

const CROSS_PURPOSE_JWT_CLAIMS = [
  'expires',
  'timeLimit',
  'purpose',
  'type',
] as const;

function deriveLegacyKeyIv(secret: string) {
  const { keyLength, ivLength } = crypto.getCipherInfo(algorithm); // 32, 16
  const pass = Buffer.isBuffer(secret) ? secret : Buffer.from(secret ?? '', 'utf8');

  // evp_bytestokey: key length in **bits**, IV length in **bytes**
  const { key, iv } = EVP_BytesToKey(pass, null, keyLength * 8, ivLength, 'md5');

  if (key.length !== keyLength || iv.length !== ivLength) {
    throw new Error(`Derived wrong sizes (key=${key.length}, iv=${iv.length})`);
  }
  return { key, iv };
}

export function decrypt_legacy_using_IV(hexCiphertext: string) {
  const { key, iv } = deriveLegacyKeyIv(process.env.JWT_SECRET);
  const decipher = crypto.createDecipheriv(algorithm, key, iv);
  const out = Buffer.concat([decipher.update(hexCiphertext, 'hex'), decipher.final()]);
  return out.toString('utf8');
}

export function encrypt_legacy_using_IV(utf8Plaintext: string) {
  const { key, iv } = deriveLegacyKeyIv(process.env.JWT_SECRET);
  const cipher = crypto.createCipheriv(algorithm, key, iv);
  const out = Buffer.concat([cipher.update(utf8Plaintext, 'utf8'), cipher.final()]);
  return out.toString('hex');
}
export class AuthService {
  static hashPassword(password: string) {
    return hashSync(password, 10);
  }
  static comparePassword(password: string, hash: string) {
    return compareSync(password, hash);
  }
  static signJWT(value: object, options?: SignOptions) {
    return sign(value, process.env.JWT_SECRET!, options);
  }
  static verifyJWT(token: string, options?: VerifyOptions) {
    return verify(token, process.env.JWT_SECRET!, options);
  }
  // A token signed before the date (a user's sessionsValidAfter) is no
  // longer accepted. iat is in seconds
  static issuedBefore(payload: unknown, date?: Date | null) {
    if (!date) {
      return false;
    }

    const iat = (payload as { iat?: unknown } | null)?.iat;
    return typeof iat !== 'number' || iat < Math.floor(date.getTime() / 1000);
  }

  static hasCrossPurposeClaims(
    payload: unknown,
    extraForbidden: readonly string[] = []
  ): boolean {
    if (!payload || typeof payload !== 'object') {
      return true;
    }
    return (
      CROSS_PURPOSE_JWT_CLAIMS.some((claim) => claim in payload) ||
      extraForbidden.some((claim) => claim in payload)
    );
  }

  static verifySessionJWT(token: string): { id: string; iat?: number } {
    const payload = verify(token, process.env.JWT_SECRET!, {
      algorithms: ['HS256'],
    });
    // Historical login tokens contain the User record. Keep those sessions
    // working, but never interpret reset/invitation/provisioning/activation
    // tokens as users. These fields identify the format; permissions still
    // come from the DB.
    if (
      typeof payload === 'string' ||
      typeof payload.id !== 'string' ||
      !payload.id ||
      typeof payload.email !== 'string' ||
      typeof payload.providerName !== 'string' ||
      payload.activated !== true ||
      this.hasCrossPurposeClaims(payload)
    ) {
      throw new Error('Invalid session token');
    }
    return {
      id: payload.id,
      ...(typeof payload.iat === 'number' ? { iat: payload.iat } : {}),
    };
  }

  private static passwordResetKey() {
    const secret = process.env.JWT_SECRET;
    if (!secret?.trim()) {
      throw new Error('JWT_SECRET is required for password reset');
    }
    // Same domain-separation approach as upstream PR #2382. Other JWTs and
    // encrypted channel credentials continue to use their existing keys.
    return crypto
      .createHmac('sha256', secret)
      .update('postiz:user-auth:v1:password-reset')
      .digest();
  }

  static signPasswordResetToken(userId: string, validAfter: Date | null = null) {
    const claims = {
      purpose: 'password-reset',
      resetVersion: validAfter?.getTime() ?? null,
    };
    return sign(claims, this.passwordResetKey(), {
      algorithm: 'HS256',
      issuer: 'postiz',
      audience: 'password-reset',
      subject: userId,
      expiresIn: 20 * 60,
    });
  }

  static verifyPasswordResetToken(token: string): {
    id: string;
    iat: number;
    resetVersion?: number | null;
  } {
    const payload = verify(token, this.passwordResetKey(), {
      algorithms: ['HS256'],
      issuer: 'postiz',
      audience: 'password-reset',
    });
    if (
      typeof payload === 'string' ||
      payload.purpose !== 'password-reset' ||
      typeof payload.iat !== 'number' ||
      !Number.isSafeInteger(payload.iat) ||
      (payload.resetVersion != null && !Number.isSafeInteger(payload.resetVersion)) ||
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      typeof payload.exp !== 'number' ||
      !Number.isFinite(payload.exp)
    ) {
      throw new Error('Invalid password reset token');
    }
    return {
      id: payload.sub,
      iat: payload.iat,
      resetVersion: payload.resetVersion,
    };
  }

  private static deleteAccountKey() {
    const secret = process.env.JWT_SECRET;
    if (!secret?.trim()) {
      throw new Error('JWT_SECRET is required for account deletion');
    }
    return crypto
      .createHmac('sha256', secret)
      .update('postiz:user-auth:v1:delete-account')
      .digest();
  }

  static signDeleteAccountToken(userId: string, validAfter: Date | null = null) {
    const claims = {
      purpose: 'delete-account',
      deleteVersion: validAfter?.getTime() ?? null,
    };
    return sign(claims, this.deleteAccountKey(), {
      algorithm: 'HS256',
      issuer: 'postiz',
      audience: 'delete-account',
      subject: userId,
      expiresIn: 20 * 60,
    });
  }

  static verifyDeleteAccountToken(token: string): {
    id: string;
    iat: number;
    exp: number;
    deleteVersion: number | null;
  } {
    const payload = verify(token, this.deleteAccountKey(), {
      algorithms: ['HS256'],
      issuer: 'postiz',
      audience: 'delete-account',
    });
    if (
      typeof payload === 'string' ||
      payload.purpose !== 'delete-account' ||
      typeof payload.iat !== 'number' ||
      !Number.isSafeInteger(payload.iat) ||
      (payload.deleteVersion !== null && !Number.isSafeInteger(payload.deleteVersion)) ||
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      typeof payload.exp !== 'number' ||
      !Number.isFinite(payload.exp)
    ) {
      throw new Error('Invalid delete account token');
    }
    return {
      id: payload.sub,
      iat: payload.iat,
      exp: payload.exp,
      deleteVersion: payload.deleteVersion,
    };
  }

  static fixedEncryption(value: string) {
    return encrypt_legacy_using_IV(value);
  }

  static fixedDecryption(hash: string) {
    return decrypt_legacy_using_IV(hash);
  }
}
