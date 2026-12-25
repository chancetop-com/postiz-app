export interface Params {
  baseUrl: string;
  beforeRequest?: (url: string, options: RequestInit) => Promise<RequestInit>;
  afterRequest?: (
    url: string,
    options: RequestInit,
    response: Response
  ) => Promise<boolean>;
}
export const customFetch = (
  params: Params,
  auth?: string,
  showorg?: string
) => {
  return async function newFetch(
    url: string,
    options: RequestInit = {},
    behavior?: {
      returnHandledResponse?: boolean;
      transport?: (url: string, init: RequestInit) => Promise<Response>;
    }
  ) {
    // The token of the mobile app's WebViews, only on their /provider/ pages:
    // anywhere else a link could make the page act as another account
    const currentUrl =
      typeof window === 'undefined' ? null : new URL(window.location.href);
    const pathname =
      typeof window === 'undefined'
        ? undefined
        : window.location.pathname ?? currentUrl?.pathname;
    const loggedAuth = pathname?.startsWith('/provider/')
      ? currentUrl?.searchParams.get('loggedAuth')
      : undefined;
    const newRequestObject = await params?.beforeRequest?.(url, options);
    const sessionAuth =
      typeof window === 'undefined'
        ? null
        : window.sessionStorage.getItem('auth');

    const sessionOrg =
      typeof window === 'undefined'
        ? null
        : window.sessionStorage.getItem('showorg');

    const sessionImpersonate =
      typeof window === 'undefined'
        ? null
        : window.sessionStorage.getItem('impersonate');

    const oauthRoute = url.match(/^\/auth\/oauth\/([^/?]+)(\/exists)?(?:\?|$)/);
    const oauthStateKey = oauthRoute
      ? `oauth_state:${oauthRoute[1].toUpperCase()}`
      : null;
    const oauthStateToken =
      oauthStateKey && oauthRoute?.[2] && typeof window !== 'undefined'
        ? window.sessionStorage.getItem(oauthStateKey)
        : null;

    const connectBrowserMintRoute =
      /^\/integrations\/(?:social|public\/connect)\/[^/?]+(?:\?|$)/.test(url);
    const connectBrowserCallbackRoute =
      /^\/integrations\/social-connect\/[^/?]+(?:\?|$)/.test(url);
    const connectBrowserToken =
      connectBrowserCallbackRoute && typeof window !== 'undefined'
        ? window.sessionStorage.getItem('connect_browser_token')
        : null;

    const requestInit: RequestInit = {
      ...(newRequestObject || options),
      headers: {
        ...(showorg ? { showorg } : sessionOrg ? { showorg: sessionOrg } : {}),
        ...(options.body instanceof FormData
          ? {}
          : { 'Content-Type': 'application/json' }),
        Accept: 'application/json',
        ...(loggedAuth ? { auth: loggedAuth } : {}),
        ...(connectBrowserToken
          ? { 'connect-browser-token': connectBrowserToken }
          : {}),
        ...options?.headers,
        ...(auth ? { auth } : sessionAuth ? { auth: sessionAuth } : {}),
        ...(sessionImpersonate ? { impersonate: sessionImpersonate } : {}),
        ...(oauthStateToken ? { 'oauth-state-token': oauthStateToken } : {}),
      },
      // @ts-ignore
      ...(!options.next && options.cache !== 'force-cache'
        ? { cache: options.cache || 'no-store' }
        : {}),
    };

    const fetchRequest = await (behavior?.transport ?? fetch)(params.baseUrl + url, requestInit);

    if (oauthStateKey && typeof window !== 'undefined' && fetchRequest.ok) {
      if (oauthRoute?.[2]) {
        window.sessionStorage.removeItem(oauthStateKey);
      } else {
        const stateToken = fetchRequest.headers.get('oauth-state-token');
        if (stateToken) {
          window.sessionStorage.setItem(oauthStateKey, stateToken);
        }
      }
    }

    if (typeof window !== 'undefined' && fetchRequest.ok) {
      if (connectBrowserMintRoute) {
        const browserToken = fetchRequest.headers.get('connect-browser-token');
        if (browserToken) {
          window.sessionStorage.setItem('connect_browser_token', browserToken);
        }
      } else if (connectBrowserCallbackRoute) {
        window.sessionStorage.removeItem('connect_browser_token');
      }
    }

    if (
      !params?.afterRequest ||
      (await params?.afterRequest?.(url, requestInit, fetchRequest)) ||
      behavior?.returnHandledResponse
    ) {
      return fetchRequest;
    }

    // @ts-ignore
    return new Promise((res) => {}) as Response;
  };
};

export const fetchBackend = customFetch({
  get baseUrl() {
    return process.env.BACKEND_URL!;
  },
});
