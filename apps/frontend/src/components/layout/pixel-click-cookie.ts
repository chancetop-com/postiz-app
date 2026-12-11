import { setCookie } from 'react-use-cookie';

// Both tags persist their click ID on the widest domain the browser accepts.
export function setPixelClickCookie(
  name: string,
  value: string,
  days: number,
  isSaved: () => boolean
) {
  const options = {
    days,
    SameSite: 'Lax' as const,
    Secure: window.location.protocol === 'https:',
  };
  const labels = window.location.hostname.split('.');
  for (let count = 2; count <= labels.length; count++) {
    setCookie(name, value, {
      ...options,
      domain: '.' + labels.slice(-count).join('.'),
    });
    if (isSaved()) return;
  }
  setCookie(name, value, options);
}
