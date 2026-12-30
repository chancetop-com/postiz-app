import { Agent } from 'node:https';
import axios from 'axios';
import { Injectable } from '@nestjs/common';

const redemptionUrl = 'https://auth-service/auth/code/redeem';

const managedOrigins = {
  dev: 'https://postiz.connexup-dev.net',
  uat: 'https://postiz.connexup-uat.net',
};

const managedHosts = new Set(
  Object.values(managedOrigins).map((origin) => new URL(origin).hostname)
);

function standaloneFrontend(value: string | undefined) {
  if (!value || !/^https?:\/\/[^\\/@?#\s]+\/?$/i.test(value)) return false;
  try {
    // URL canonicalizes case, escaped hostnames and explicit default ports.
    const host = new URL(value).hostname.replace(/\.+$/, '');
    return Boolean(host) && !managedHosts.has(host);
  } catch {
    return false;
  }
}

function standaloneTarget(value: string) {
  try {
    const target = new URL(value);
    return (
      /^https:\/\//i.test(value) &&
      !/[\s#\\]/.test(value) &&
      !target.username &&
      !target.password
    );
  } catch {
    return false;
  }
}

export interface SsoUserInfo {
  merchantId: string;
  merchantName: string;
}

@Injectable()
export class SsoService {
  async verifyToken(token: string): Promise<SsoUserInfo> {
    const ssoServerUrl = process.env.SSO_SERVER_URL;

    const namespace = process.env.SSO_NAMESPACE;
    const frontend = process.env.FRONTEND_URL;
    if (namespace === undefined) {
      if (!standaloneFrontend(frontend)) {
        throw new Error('Invalid SSO environment');
      }
      if (!ssoServerUrl || !standaloneTarget(ssoServerUrl)) {
        throw new Error('Invalid SSO_SERVER_URL');
      }
    } else {
      if (
        (namespace !== 'dev' && namespace !== 'uat') ||
        frontend !== managedOrigins[namespace]
      ) {
        throw new Error('Invalid SSO environment');
      }
      if (ssoServerUrl !== redemptionUrl) {
        throw new Error('Invalid SSO_SERVER_URL');
      }
    }

    // The UAT exception is request-local. The Pod namespace comes from the
    // downward API. Never share its connection or forward this POST.
    const { data } = await axios
      .post(
        ssoServerUrl,
        { auth_code: token },
        {
          httpsAgent: new Agent({
            rejectUnauthorized: namespace !== 'uat',
            keepAlive: false,
          }),
          proxy: false,
          maxRedirects: 0,
          timeout: 10_000,
          maxContentLength: 64 * 1024,
        }
      )
      .catch(() => {
        // Transport errors may include the entire request body.
        throw new Error('Invalid or expired SSO token');
      });

    if (
      typeof data?.merchant_id !== 'string' ||
      !data.merchant_id ||
      /[\s@]/.test(data.merchant_id) ||
      typeof data.merchant_name !== 'string' ||
      !data.merchant_name.trim()
    ) {
      throw new Error('SSO server returned incomplete user info');
    }

    return {
      merchantId: data.merchant_id,
      merchantName: data.merchant_name,
    };
  }
}
