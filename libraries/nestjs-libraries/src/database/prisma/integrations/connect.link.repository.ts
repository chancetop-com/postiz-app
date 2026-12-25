import { HttpException, Injectable } from '@nestjs/common';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';

type CallbackField =
  | 'login'
  | 'provider'
  | 'organization'
  | 'external'
  | 'refresh'
  | 'onboarding'
  | 'webhookUrl'
  | 'redirect'
  | 'browser';

export type ChannelAuthorizationOptions = Partial<
  Record<
    'external' | 'refresh' | 'onboarding' | 'webhookUrl' | 'redirect' | 'browser',
    string
  >
>;

interface ConnectLink {
  org: string;
  integration: string;
  redirectUrl?: string;
  redirectTo?: string;
  allowMultiple?: boolean;
}

const lifetime = 3600;

@Injectable()
export class ConnectLinkRepository {
  readCallbackField(state: string, field: CallbackField) {
    return ioRedis.get(`${field}:${state}`);
  }

  clearCallbackFields(state: string, ...fields: CallbackField[]) {
    if (fields.length)
      return ioRedis.del(...fields.map((field) => `${field}:${state}`));
  }

  storeLink(token: string, link: ConnectLink) {
    return ioRedis.set(
      `connectLink:${token}`,
      JSON.stringify(link),
      'EX',
      lifetime
    );
  }

  async loadLink(token: string, expiredStatus = 404): Promise<ConnectLink> {
    const value = await ioRedis.get(`connectLink:${token}`);
    if (!value)
      throw new HttpException(
        'This connection link expired, please ask for a new one',
        expiredStatus
      );
    return JSON.parse(value);
  }

  async storeChannelAuthorization(
    state: string,
    org: string,
    provider: string,
    verifier: string,
    options: ChannelAuthorizationOptions = {}
  ) {
    // The verifier makes a receipt usable. Publish it last, with the same
    // expiry as its owner and provider, including after a partial Redis write.
    const expiresAt = Date.now() + lifetime * 1000;
    for (const [field, value] of Object.entries(options)) {
      if (value !== undefined)
        await ioRedis.set(`${field}:${state}`, value, 'PXAT', expiresAt);
    }
    await ioRedis.set(`provider:${state}`, provider, 'PXAT', expiresAt);
    await ioRedis.set(`organization:${state}`, org, 'PXAT', expiresAt);
    await ioRedis.set(`login:${state}`, verifier, 'PXAT', expiresAt);
  }

  async startAuthorization(
    state: string,
    token: string,
    codeVerifier: string,
    provider: string,
    browser?: string
  ) {
    await ioRedis.set(`provider:${state}`, provider, 'EX', lifetime);
    if (browser) {
      await ioRedis.set(`browser:${state}`, browser, 'EX', lifetime);
    }
    return ioRedis.set(
      `connectOAuth:${state}`,
      JSON.stringify({ token, codeVerifier }),
      'EX',
      lifetime
    );
  }

  private async loadAuthorization(state: string, provider: string) {
    const key = `connectOAuth:${state}`;
    const value = await ioRedis.get(key);
    if (!value) return undefined;
    const { token, codeVerifier } = JSON.parse(value) as {
      token: string;
      codeVerifier: string;
    };
    const link = await this.loadLink(token, 400);
    if (link.integration !== provider) {
      throw new HttpException(
        'Invalid connection state for this provider',
        400
      );
    }
    return { key, data: { ...link, token, codeVerifier } };
  }

  async peekAuthorization(state: string, provider: string) {
    return (await this.loadAuthorization(state, provider))?.data;
  }

  async claimAuthorization(state: string, provider: string) {
    const auth = await this.loadAuthorization(state, provider);
    if (!auth) return undefined;
    if (!(await ioRedis.del(auth.key))) {
      throw new HttpException(
        'Invalid connection state for this provider',
        400
      );
    }
    return auth.data;
  }

  async saveWithCustomFieldsState<T>(
    { state, verifier }: { state: string; verifier: string },
    save: () => Promise<T>
  ): Promise<T> {
    const key = `login:${state}`;
    // An empty verifier reserves this submission until its original expiry.
    if (!(await ioRedis.replaceIfEqual(key, verifier, ''))) {
      throw new HttpException(
        'This connection state expired or was already used',
        400
      );
    }
    let result: T;
    try {
      result = await save();
    } catch (error) {
      await ioRedis.replaceIfEqual(key, '', verifier);
      throw error;
    }
    await ioRedis.del(key);
    return result;
  }

  storeSelection(state: string, id: string, value: string) {
    return ioRedis.set(
      `connectSelection:${state}:${id}`,
      value,
      'EX',
      lifetime
    );
  }

  async readSelection(state: string, id: string) {
    const value = await ioRedis.get(`connectSelection:${state}:${id}`);
    if (!value)
      throw new HttpException(
        'This selection expired. Open the connection link again.',
        400
      );
    return value;
  }

  async claimSelection(state: string, id: string) {
    const value = await this.readSelection(state, id);
    const key = `connectSelection:${state}:${id}`;
    // Keep the original expiry. An empty value consumes the whole selection,
    // including while the provider and database are processing its pages.
    if (!(await ioRedis.replaceIfEqual(key, value, ''))) {
      throw new HttpException('This selection was already used', 400);
    }
    return value;
  }

  restoreSelection(state: string, id: string, value: string) {
    return ioRedis.replaceIfEqual(`connectSelection:${state}:${id}`, '', value);
  }

  async consumeSelection(state: string, id: string) {
    if (!(await ioRedis.del(`connectSelection:${state}:${id}`))) {
      throw new HttpException('This selection was already used', 400);
    }
  }
}
