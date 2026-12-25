'use client';

import { FC, ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { HttpStatusCode } from 'axios';
import { useRouter } from 'next/navigation';
import { Redirect } from '@gitroom/frontend/components/layout/redirect';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { continueProviderList } from '@gitroom/frontend/components/new-launch/providers/continue-provider/list';
import { IntegrationContext } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import {
  isChannelPopup,
  notifyChannelPopupOpener,
} from '@gitroom/frontend/components/launches/channel.popup';
import { ToolTip } from '@gitroom/frontend/components/layout/top.tip';
import { Row } from '@gitroom/frontend/components/launches/connect.link';
import useSWR from 'swr';
import {
  pickerChannels,
  usePickerChannels,
} from './helpers/use-picker-channels';
import { pageSelectionMessage } from './page-selection-result';
import { Button } from '@gitroom/react/form/button';

interface TwoStepState {
  integrationId: string;
  publicSelection: boolean;
  onboarding: boolean;
  pages: any[];
  returnURL?: string;
  multiAdd?: boolean;
  maxNew?: number;
}

interface SuccessState {
  message: string;
}

interface BatchReceiptState {
  message: string;
  status: 'success' | 'warning';
}

// This browser did not ask for the connection: where the channel goes
interface ConfirmState {
  platform: string;
  workspace: string;
}

const failedReturnURL = (returnURL: string, provider: string, msg: string) =>
  `${returnURL}${
    returnURL.includes('?') ? '&' : '?'
  }failed=${provider}&msg=${encodeURIComponent(msg)}`;

const ConnectionScreen = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-1 w-full items-center justify-center text-white relative overflow-hidden">
    <div className="absolute inset-0 opacity-30" aria-hidden="true">
      <div className="absolute top-[20%] left-[10%] w-[300px] h-[300px] bg-[#612BD3] rounded-full blur-[120px]" />
      <div className="absolute bottom-[20%] right-[10%] w-[250px] h-[250px] bg-[#FC69FF] rounded-full blur-[120px]" />
    </div>
    {children}
  </div>
);

const connectionIcons = {
  success: {
    className: 'bg-green-500/20 text-green-500',
    path: 'M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z',
  },
  warning: {
    className: 'bg-amber-500/20 text-amber-400',
    path: 'M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z',
  },
  error: {
    className: 'bg-red-500/20 text-red-500',
    path: 'M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z',
  },
};

const ConnectionIcon = ({ status }: { status: keyof typeof connectionIcons }) => {
  const { className, path } = connectionIcons[status];
  return (
    <div
      aria-hidden="true"
      className={`w-[80px] h-[80px] mx-auto rounded-full flex items-center justify-center ${className}`}
    >
      <svg className="w-[40px] h-[40px]" fill="currentColor" viewBox="0 0 20 20">
        <path fillRule="evenodd" d={path} clipRule="evenodd" />
      </svg>
    </div>
  );
};

const useSelf = (logged: boolean) => {
  const fetch = useFetch();
  return useSWR(logged ? '/user/self' : null, async (path: string) =>
    (await fetch(path)).json()
  );
};

export const ContinueIntegration: FC<{
  provider: string;
  searchParams: any;
}> = (props) => {
  const { provider, searchParams } = props;
  const { push } = useRouter();
  const t = useT();
  const fetch = useFetch();
  const { extensionId, backendUrl } = useVariables();
  const [error, setError] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorReturnURL, setErrorReturnURL] = useState<string | null>(null);
  const [twoStepState, setTwoStepState] = useState<TwoStepState | null>(null);
  const [twoStepError, setTwoStepError] = useState<string | null>(null);
  const [successState, setSuccessState] = useState<SuccessState | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const logged = typeof window !== 'undefined' && !!window.sessionStorage.getItem('auth');
  const showQuota = logged && !!twoStepState?.multiAdd && !twoStepState.publicSelection;
  const [batchReceipt, setBatchReceipt] = useState<BatchReceiptState | null>(null);
  const { data: self } = useSelf(showQuota);
  // loaded once the login's row exists, to tell it is in this workspace
  const { data: channels } = usePickerChannels(showQuota);

  // Helper to handle navigation - redirects if logged or returnURL exists, otherwise shows inline
  const navigateOrShow = useCallback(
    (path: string, returnURL: string | undefined, message: string, failed = false) => {
      // Popup mode: opened from an iframe to handle OAuth without navigating the iframe itself.
      // Send postMessage to the opener so it refreshes the channel list, then close popup.
      if (isChannelPopup()) {
        notifyChannelPopupOpener(provider, window.opener);
        window.close();
        return;
      }

      if (returnURL) {
        // If returnURL exists, always redirect to it with the path params
        const params = path.includes('?') ? path.split('?')[1] : '';
        // a returnURL of the public API may carry its own query string
        const separator = returnURL.includes('?') ? '&' : '?';
        push(params ? `${returnURL}${separator}${params}` : returnURL);
      } else if (window.sessionStorage.getItem('auth')) {
        // If logged in without returnURL, use normal navigation
        push(path);
      } else if (failed) {
        setErrorMessage(message);
        setError(true);
      } else {
        setSuccessState({ message });
      }
    },
    [provider, push]
  );

  // Non-popup failures with returnURL show the 3s error screen and redirect to
  // failed=<provider>&msg=<reason>; popup mode notifies the opener and closes.
  const showOrReturnError = useCallback(
    (message: string, returnURL?: string) => {
      if (returnURL) {
        if (isChannelPopup()) {
          navigateOrShow(
            `/launches?msg=${encodeURIComponent(message)}`,
            returnURL,
            message,
            true
          );
          return;
        }
        setErrorMessage(message);
        setErrorReturnURL(failedReturnURL(returnURL, provider, message));
        setError(true);
        return;
      }
      setErrorMessage(message);
      setError(true);
    },
    [navigateOrShow, provider]
  );
  const modifiedParams = useMemo(() => {
    if (provider === 'mewe') {
      return {
        state: searchParams.state || '',
        code: searchParams.loginRequestToken || '',
        refresh: searchParams.refresh || '',
      };
    }
    if (provider === 'x') {
      return {
        // a sign-in cancelled on X comes back with only `denied`, the oauth_token
        state:
          searchParams.oauth_token ||
          searchParams.denied ||
          searchParams.state ||
          '',
        code: searchParams.oauth_verifier || searchParams.code || '',
        refresh: searchParams.refresh || '',
      };
    }

    if (provider === 'tiktok-business') {
      // The TikTok Business API redirects back with `auth_code` instead of `code`
      return {
        state: searchParams.state || '',
        code: searchParams.auth_code || searchParams.code || '',
        refresh: searchParams.refresh || '',
      };
    }

    if (provider === 'vk') {
      return {
        ...searchParams,
        state: searchParams.state || '',
        code: searchParams.code
          ? searchParams.code + '&&&&' + searchParams.device_id
          : '',
      };
    }

    if (provider === 'mewe') {
      const hash =
        typeof window !== 'undefined' ? window.location.hash.substring(1) : '';
      const hashParams = new URLSearchParams(hash);
      return {
        state: hashParams.get('state') || searchParams.state || '',
        code: hashParams.get('loginRequestToken') || '',
        refresh: searchParams.refresh || '',
      };
    }

    return { ...searchParams, code: searchParams.code || '' };
  }, []);

  const connect = useCallback((confirmed: boolean) => {
    (async () => {
      const timezone = String(newDayjs().utcOffset());

      // Try public endpoint first (handles both public and fallback scenarios)
      let data = await fetch(`/integrations/social-connect/${provider}`, {
        method: 'POST',
        // after the page's parameters: only the button below confirms
        body: JSON.stringify({ ...modifiedParams, timezone, confirmed }),
      });
      // A 400 body is read once to decide whether this was a public flow at
      // all; keep it so a genuine provider refusal can still be shown.
      let errorData: any = null;

      // If public endpoint fails with specific errors, try authenticated endpoint
      if (data.status === HttpStatusCode.BadRequest) {
        errorData = await data.json().catch(() => ({}));
        // "Invalid connection type" means this wasn't started as a public flow
        if (
          errorData.message?.includes('Invalid connection type') ||
          errorData.message?.includes('Invalid or expired state')
        ) {
          errorData = null;
          data = await fetch(`/integrations/social-connect/${provider}`, {
            method: 'POST',
            // after the page's parameters: only the button below confirms
            body: JSON.stringify({ ...modifiedParams, timezone, confirmed }),
          });
        }
      }

      if (data.status === HttpStatusCode.PreconditionRequired) {
        const { confirm } = await data.json().catch(() => ({}));
        setConfirmState({
          platform: confirm?.platform || provider,
          workspace: confirm?.workspace || '',
        });
        return;
      }

      if (data.status === HttpStatusCode.PreconditionFailed) {
        const { returnURL } = await data.json().catch(() => ({}));
        navigateOrShow(
          '/launches?precondition=true',
          returnURL,
          t(
            'channel_connection_refused',
            'This channel could not be connected to the workspace.'
          ),
          true
        );
        return;
      }

      if (data.status === HttpStatusCode.NotAcceptable) {
        const { msg, message, returnURL } = await data.json().catch(() => ({}));
        const reason = msg || message || 'Could not add provider';
        navigateOrShow(
          `/launches?msg=${encodeURIComponent(reason)}`,
          returnURL,
          reason,
          true
        );
        return;
      }

      if (
        data.status !== HttpStatusCode.Ok &&
        data.status !== HttpStatusCode.Created
      ) {
        errorData = errorData || (await data.json().catch(() => ({})));
        const message =
          errorData.message || errorData.msg || 'Could not add provider';
        showOrReturnError(message, errorData.returnURL);
        return;
      }

      const {
        inBetweenSteps,
        publicSelection,
        id,
        onboarding: resOnboarding,
        pages,
        returnURL,
        extensionToken,
        multiAdd,
        maxNew,
      } = await data.json();
      const onboarding = resOnboarding || searchParams.onboarding === 'true';

      // Store refresh token in extension for background cookie refresh
      if (
        extensionToken &&
        extensionId &&
        typeof chrome !== 'undefined' &&
        chrome?.runtime?.sendMessage
      ) {
        try {
          chrome.runtime.sendMessage(
            extensionId,
            {
              type: 'STORE_REFRESH_TOKEN',
              provider,
              integrationId: id,
              jwt: extensionToken,
              backendUrl,
            },
            () => {
              if (chrome.runtime.lastError) {
                return;
              }
            }
          );
        } catch {
          // Silently ignore — extension may not be available
        }
      }

      // If it's a two-step provider, show the selection UI inline
      if (inBetweenSteps && (publicSelection || !searchParams.refresh)) {
        setTwoStepState({
          integrationId: id,
          publicSelection: !!publicSelection,
          onboarding,
          pages: pages || [],
          returnURL,
          multiAdd,
          maxNew,
        });
        return;
      }

      navigateOrShow(
        `/launches?added=${provider}&msg=Channel Updated${
          onboarding ? '&onboarding=true' : ''
        }`,
        returnURL,
        'Channel Updated'
      );
    })();
  }, []);

  useEffect(() => {
    connect(false);
  }, []);

  const onSave = useCallback(
    async (data: any) => {
      if (!twoStepState) return;

      setIsSaving(true);
      setTwoStepError(null);

      try {
        // Use public or authenticated endpoint based on the flow
        const logged = !!window.sessionStorage.getItem('auth');
        const endpoint =
          logged && !twoStepState.publicSelection
            ? `/integrations/provider/${twoStepState.integrationId}/connect`
            : `/integrations/public/provider/${twoStepState.integrationId}/connect`;

        const body = JSON.stringify({ ...modifiedParams, ...data });
        let response: Response;
        try {
          response = await fetch(endpoint, {
            method: 'POST',
            body,
          });
        } catch {
          // The request never reached the API, so nothing was written either.
          setTwoStepError(
            t('failed_to_save_channel', 'Failed to save channel configuration')
          );
          return;
        }

        // Logged into another organization than the one the channel is added
        // to (a connect link or an invite link): save it by the connection state
        if (
          logged &&
          !twoStepState.publicSelection &&
          response.status === HttpStatusCode.NotFound
        ) {
          response = await fetch(
            `/integrations/public/provider/${twoStepState.integrationId}/connect`,
            {
              method: 'POST',
              body,
            }
          );
        }

        if (
          response.status !== HttpStatusCode.Ok &&
          response.status !== HttpStatusCode.Created
        ) {
          const errorData = await response.json().catch(() => ({}));
          // Keep the popup on the selection: the binding was not written, so
          // reporting completion here would show a connection that does not
          // exist. The chooser stays usable for another attempt.
          if (twoStepState.publicSelection && twoStepState.returnURL) {
            const message =
              errorData.message || 'Could not complete channel selection';
            showOrReturnError(message, twoStepState.returnURL);
            return;
          }
          setTwoStepError(
            errorData.message ||
              t(
                'failed_to_save_channel',
                'Failed to save channel configuration'
              )
          );
          return;
        }

        if (Array.isArray(data.pages)) {
          const result = await response.json();
          const message = pageSelectionMessage(result, data.pages, twoStepState.pages);
          if (!result.saved.length) {
            if (twoStepState.publicSelection && twoStepState.returnURL) {
              showOrReturnError(message, twoStepState.returnURL);
              return;
            }
            setTwoStepError(message);
          } else {
            setBatchReceipt({
              message,
              status: result.failed.length ? 'warning' : 'success',
            });
          }
          return;
        }
        navigateOrShow(
          `/launches?added=${provider}&msg=Channel Added${twoStepState.onboarding ? '&onboarding=true' : ''}`,
          twoStepState.returnURL,
          'Channel Added'
        );
      } finally {
        setIsSaving(false);
      }
    },
    [twoStepState, fetch, modifiedParams, provider, navigateOrShow, showOrReturnError, t]
  );

  // Several pages when the provider supports it, in the app and through
  // connect links alike: the login's answer marks the pages that are already
  // channels and caps the new ones
  const multiple = useMemo(() => {
    if (
      !twoStepState?.multiAdd ||
      !continueProviderList[provider as keyof typeof continueProviderList]
        ?.multiple
    ) {
      return undefined;
    }
    return {
      maxNew: twoStepState.maxNew,
      connectedIds: twoStepState.pages
        .filter((page: any) => page.connected)
        .map((page: any) => String(page.id)),
    };
  }, [twoStepState, provider]);

  // The plan's quota line only for a signed-in person adding to their own
  // workspace, never through a connect link
  const channelQuota = useMemo(() => {
    if (
      !multiple ||
      !self?.totalChannels ||
      !Array.isArray(channels) ||
      !channels.some((p: any) => p.id === twoStepState?.integrationId)
    ) {
      return undefined;
    }
    return {
      used: pickerChannels(channels).used,
      total: self.totalChannels,
    };
  }, [multiple, self, channels, twoStepState]);

  const Provider = useMemo(() => {
    return (
      continueProviderList[provider as keyof typeof continueProviderList] ||
      null
    );
  }, [provider]);

  const providerDisplayName = useMemo(() => {
    const names: Record<string, string> = {
      facebook: 'Facebook',
      instagram: 'Instagram',
      'linkedin-page': 'LinkedIn',
      youtube: 'YouTube',
      gmb: 'Google Business',
      tumblr: 'Tumblr',
      'tiktok-business': 'TikTok Business',
    };
    return names[provider] || provider;
  }, [provider]);

  // The platform sent back a browser that did not ask for the connection
  if (confirmState) {
    const values = {
      platform: confirmState.platform,
      workspace: confirmState.workspace,
      interpolation: { escapeValue: false },
    };
    return (
      <ConnectionScreen>
        <div className="relative z-10 w-full max-w-[550px] mx-auto px-[20px]">
          <div className="bg-[#1A1919] rounded-[16px] p-[32px] flex flex-col gap-[24px]">
            <h1 className="text-[24px] leading-[32px] font-semibold text-center">
              {t(
                'connect_confirm_title',
                'Connect your {{platform}} to the Postiz workspace "{{workspace}}"?',
                values
              )}
            </h1>

            <div className="border border-[#2A2929] rounded-[12px] p-[16px] flex flex-col gap-[14px] text-[14px]">
              <Row
                icon={
                  <path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z" />
                }
              >
                {t(
                  'connect_confirm_trust',
                  'Only continue if you started this connection yourself, or you trust whoever sent you the link'
                )}
              </Row>
              <Row
                icon={
                  <>
                    <rect x="4" y="4" width="16" height="6" rx="1.5" />
                    <rect x="4" y="14" width="16" height="6" rx="1.5" />
                    <path d="M8 7h.01M8 17h.01" />
                  </>
                }
              >
                {t(
                  'connect_confirm_workspace',
                  'Whoever manages the workspace "{{workspace}}" will be able to schedule and publish posts from your {{platform}} account',
                  values
                )}
              </Row>
            </div>

            <div className="flex flex-col gap-[12px]">
              <button
                type="button"
                onClick={() => {
                  setConfirmState(null);
                  connect(true);
                }}
                className="bg-[#612BD3] hover:bg-[#7B3FF2] text-white rounded-[8px] py-[12px] px-[16px] text-[14px] font-semibold transition-colors"
              >
                {t('connect_confirm_continue', 'Yes, connect my account')}
              </button>
              <div className="text-[12px] text-[#9C9C9C] text-center">
                {t(
                  'connect_link_close',
                  'Not what you expected? Close this page and nothing will be connected.'
                )}
              </div>
            </div>
          </div>
        </div>
      </ConnectionScreen>
    );
  }

  if (successState || error) {
    // Without a return URL an anonymous recipient stays here after Done.
    const status = successState ? batchReceipt?.status ?? 'success' : 'error';
    const title = {
      success: t('channel_connected', 'Channel Connected!'),
      warning: t('results', 'Results'),
      error: t('could_not_add_provider', 'Could not add provider'),
    }[status];
    const message = successState
      ? successState.message ||
        t(
          'channel_connected_description',
          `Your ${providerDisplayName} channel has been successfully connected. You can close this window now.`
        )
      : errorMessage ||
        t(
          'you_are_being_redirected_back',
          'An error occurred. Please try again.'
        );

    return (
      <ConnectionScreen>
        <div className="relative z-10 text-center w-full max-w-[440px] px-[20px] break-words">
          <ConnectionIcon status={status} />
          <div className="text-[28px] font-semibold mt-[24px] mb-[12px]">
            {title}
          </div>
          <div dir="auto" className="text-[16px] text-gray-400">
            {message}
          </div>
          {status === 'error' &&
            !isChannelPopup() &&
            (errorReturnURL ? (
              <Redirect url={errorReturnURL} delay={3000} />
            ) : (
              typeof window !== 'undefined' &&
              window.sessionStorage.getItem('auth') && (
                <Redirect url="/launches" delay={3000} />
              )
            ))}
        </div>
      </ConnectionScreen>
    );
  }

  if (batchReceipt && twoStepState) {
    return (
      <ConnectionScreen>
        <div
          role="group"
          aria-label={t('results', 'Results')}
          className="relative z-10 flex flex-col items-center justify-center gap-[20px] text-center max-w-[440px] w-full px-[20px]"
        >
          <ConnectionIcon status={batchReceipt.status} />
          <p
            role="status"
            dir="auto"
            className="w-full break-words text-[18px] leading-[26px] font-medium"
          >
            {batchReceipt.message}
          </p>
          <Button
            className="rounded-[8px]"
            onClick={() =>
              navigateOrShow(
                `/launches?added=${provider}&msg=${encodeURIComponent(
                  batchReceipt.message
                )}${twoStepState.onboarding ? '&onboarding=true' : ''}`,
                twoStepState.returnURL,
                batchReceipt.message
              )
            }
          >
            {t('done', 'Done')}
          </Button>
        </div>
      </ConnectionScreen>
    );
  }

  // Show the two-step selection UI
  if (twoStepState && Provider) {
    return (
      <ConnectionScreen>
        <ToolTip />
        <div className="relative z-10 w-full max-w-[550px] mx-auto px-[20px]">
          <div className="bg-[#1A1919] rounded-[16px] p-[32px] flex flex-col gap-[24px]">
            <div className="flex flex-col gap-[8px] text-center">
              <h1 className="text-[24px] font-semibold">
                {multiple
                  ? t('configure_your_channels', 'Configure Your Channel(s)')
                  : t('configure_your_channel', 'Configure Your Channel')}
              </h1>
              <p className="text-[14px] text-gray-400">
                {multiple
                  ? t(
                      'select_the_pages_or_accounts',
                      'Select the {{provider}} page(s) or account(s) you want to connect.',
                      {
                        provider: providerDisplayName,
                        interpolation: { escapeValue: false },
                      }
                    )
                  : t(
                      'select_the_page_or_account',
                      `Select the ${providerDisplayName} page or account you want to connect.`
                    )}
              </p>
            </div>

            <IntegrationContext.Provider
              value={{
                date: newDayjs(),
                value: [],
                allIntegrations: [],
                integration: {
                  editor: 'normal',
                  additionalSettings: '',
                  display: '',
                  time: [{ time: 0 }],
                  id: twoStepState.integrationId,
                  type: '',
                  name: '',
                  picture: '',
                  inBetweenSteps: true,
                  changeNickName: false,
                  changeProfilePicture: false,
                  identifier: provider,
                },
              }}
            >
              {twoStepError && (
                <div
                  role="alert"
                  dir="auto"
                  className="break-words text-[14px] text-red-400 bg-red-500/10 border border-red-500/30 rounded-[8px] p-[12px]"
                >
                  {twoStepError}
                </div>
              )}
              <Provider
                onSave={onSave}
                existingId={[]}
                initialData={twoStepState.pages}
                isSaving={isSaving}
                allowMultiple={!!multiple}
                maxNew={multiple?.maxNew}
                connectedIds={multiple?.connectedIds}
                channelQuota={channelQuota}
                onBack={
                  logged || twoStepState.returnURL
                    ? () =>
                        navigateOrShow(
                          twoStepState.returnURL
                            ? `/launches?failed=${provider}&msg=Channel setup cancelled`
                            : '/launches',
                          twoStepState.returnURL,
                          'Channel setup cancelled'
                        )
                    : undefined
                }
              />
            </IntegrationContext.Provider>
          </div>
        </div>
      </ConnectionScreen>
    );
  }

  // Loading state
  return (
    <ConnectionScreen>
      <div className="relative z-10 text-center">
        <div className="text-[28px] font-semibold mb-[12px]">
          {t('adding_channel', 'Adding Channel')}
        </div>
        <div className="text-[16px] text-gray-400">
          {t('please_wait', 'Please wait while we connect your account...')}
        </div>
        {/* Loading spinner */}
        <div className="mt-[32px] flex justify-center">
          <div className="w-[48px] h-[48px] border-[3px] border-[#612BD3] border-t-transparent rounded-full animate-spin" />
        </div>
      </div>
    </ConnectionScreen>
  );
};
