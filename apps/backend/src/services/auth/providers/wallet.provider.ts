import {
  AuthProvider,
  AuthProviderAbstract,
} from '@gitroom/backend/services/auth/providers.interface';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import bs58 from 'bs58';
import nacl from 'tweetnacl';

function parseEd25519SignatureHex(hex: string) {
  const normalized = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]{128}$/.test(normalized)) {
    return null;
  }

  const byteLength = normalized.length / 2;
  const uint8Array = new Uint8Array(byteLength);

  for (let i = 0; i < byteLength; i++) {
    uint8Array[i] = parseInt(normalized.slice(i * 2, i * 2 + 2), 16);
  }

  return uint8Array;
}

@AuthProvider({ provider: 'WALLET' })
export class WalletProvider extends AuthProviderAbstract {
  // the wallet signs the state nonce, which pairs with the oauth-state-token
  // header issued by /auth/oauth/WALLET and lives as long as it
  async generateLink(params: { publicKey: string; state: string }) {
    if (!params.publicKey || !params.state) {
      return;
    }

    await ioRedis.set(`wallet:${params.publicKey}`, params.state, 'EX', 600);

    return params.state;
  }

  async getToken(code: string, _redirectUri?: string) {
    let parsed: { publicKey?: unknown; challenge?: unknown; signature?: unknown };
    try {
      parsed = JSON.parse(Buffer.from(code, 'base64').toString());
    } catch {
      return '';
    }

    const { publicKey, challenge, signature } = parsed || {};
    if (
      typeof publicKey !== 'string' ||
      typeof challenge !== 'string' ||
      typeof signature !== 'string' ||
      !publicKey ||
      !challenge ||
      !signature
    ) {
      return '';
    }

    const publicKeyUint8 = bs58.decodeUnsafe(publicKey);
    if (publicKeyUint8?.length !== 32) {
      return '';
    }
    const signatureUint8 = parseEd25519SignatureHex(signature);
    if (!signatureUint8) {
      return '';
    }

    const messageUint8 = new TextEncoder().encode(challenge);
    let isValid = false;
    try {
      isValid = nacl.sign.detached.verify(
        messageUint8,
        signatureUint8,
        publicKeyUint8
      );
    } catch {
      return '';
    }

    if (!isValid) {
      return '';
    }

    // Atomically verify and consume the challenge so concurrent replays cannot
    // both succeed while invalid signatures never delete an active challenge.
    const consumed = await ioRedis.deleteIfEqual(
      `wallet:${publicKey}`,
      challenge
    );
    if (consumed !== 1) {
      return '';
    }

    return publicKey;
  }

  // the public key comes from getToken, which checked the signature
  async getUser(publicKey: string) {
    if (bs58.decodeUnsafe(publicKey)?.length !== 32) {
      return {
        id: '',
        email: '',
      };
    }

    return {
      id: String(`wallet_${publicKey}`),
      email: String(`wallet_${publicKey}`),
    };
  }
}
