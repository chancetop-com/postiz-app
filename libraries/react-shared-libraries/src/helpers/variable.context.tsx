'use client';

import type { StorageProvider } from '@gitroom/helpers/utils/media.upload';
import { createContext, FC, ReactNode, useContext, useEffect } from 'react';
interface VariableContextInterface {
  stripeClient: string;
  billingEnabled: boolean;
  isChatBase: boolean;
  isGeneral: boolean;
  genericOauth: boolean;
  oauthLogoUrl: string;
  oauthDisplayName: string;
  mcpUrl?: string;
  cloudflareUrl: string;
  mainUrl: string;
  frontEndUrl: string;
  plontoKey: string;
  storageProvider: StorageProvider;
  backendUrl: string;
  environment: string;
  discordUrl: string;
  uploadDirectory: string;
  ssoParentOrigins: string;
  version: string;
  appVersion: string;
  facebookPixel: string;
  xPixel: string;
  xPixelEvents: string;
  linkedinPixel: string;
  linkedinPixelEvents: string;
  telegramBotName: string;
  neynarClientId: string;
  appleClientId: string;
  isSecured: boolean;
  disableImageCompression: boolean;
  disableXAnalytics: boolean;
  language: string;
  dub: boolean;
  mediaProcessing: boolean;
  commentAutomations?: boolean;
  socialComments?: boolean;
  directMessages?: boolean;
  directMessagesTikTok?: boolean;
  directMessagesAutomations?: boolean;
  directMessagesTemplates?: boolean;
  sentryDsn: string;
  extensionId: string;
  googleAdsId?: string;
  googleAdsTrialTracking?: string;
  recaptchaSiteKey?: string;
}
const VariableContext = createContext({
  stripeClient: '',
  billingEnabled: false,
  isGeneral: true,
  genericOauth: false,
  isChatBase: false,
  oauthLogoUrl: '',
  googleAdsId: '',
  googleAdsTrialTracking: '',
  oauthDisplayName: '',
  mcpUrl: '',
  cloudflareUrl: '',
  mainUrl: '',
  frontEndUrl: '',
  storageProvider: 'local',
  plontoKey: '',
  backendUrl: '',
  discordUrl: '',
  uploadDirectory: '',
  ssoParentOrigins: '',
  version: '',
  appVersion: '',
  isSecured: false,
  telegramBotName: '',
  facebookPixel: '',
  xPixel: '',
  xPixelEvents: '',
  linkedinPixel: '',
  linkedinPixelEvents: '',
  neynarClientId: '',
  appleClientId: '',
  disableImageCompression: false,
  disableXAnalytics: false,
  language: '',
  dub: false,
  mediaProcessing: false,
  commentAutomations: false,
  socialComments: false,
  directMessages: false,
  directMessagesTikTok: false,
  directMessagesAutomations: false,
  directMessagesTemplates: false,
  sentryDsn: '',
  extensionId: '',
  recaptchaSiteKey: '',
} as VariableContextInterface);
export const VariableContextComponent: FC<
  VariableContextInterface & {
    children: ReactNode;
  }
> = (props) => {
  const { children, ...otherProps } = props;
  useEffect(() => {
    if (typeof window !== 'undefined') {
      // @ts-ignore
      window.vars = otherProps;
    }
  }, []);
  return (
    <VariableContext.Provider value={otherProps}>
      {children}
    </VariableContext.Provider>
  );
};
export const useVariables = () => {
  return useContext(VariableContext);
};
export const loadVars = () => {
  // @ts-ignore
  return window.vars as VariableContextInterface;
};
