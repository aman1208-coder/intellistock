const DEV_TUNNEL_HOST = /^[a-z0-9-]+-5173\.[a-z0-9.-]+\.devtunnels\.ms$/i;

function isLocalNetworkHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || !host.includes('.') || host.endsWith('.localhost') || host.endsWith('.local')) {
    return true;
  }
  if (host === '::1' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }

  const octets = host.split('.').map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return false;
  }
  return octets[0] === 10
    || octets[0] === 127
    || octets[0] === 169 && octets[1] === 254
    || octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31
    || octets[0] === 192 && octets[1] === 168;
}

export function getMemberLoginLink(
  location: Pick<Location, 'origin' | 'hostname' | 'port'> = window.location,
  configuredUrl: string | undefined = import.meta.env.VITE_MEMBER_LOGIN_URL,
): string {
  if (configuredUrl) {
    return configuredUrl;
  }

  if (DEV_TUNNEL_HOST.test(location.hostname)) {
    const url = new URL(location.origin);
    url.hostname = location.hostname.replace(/-5173(?=\.)/i, '-5174');
    return url.origin;
  }

  if (location.port === '5173' && isLocalNetworkHost(location.hostname)) {
    const url = new URL(location.origin);
    url.port = '5174';
    return url.origin;
  }

  return location.origin;
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:')
      && !url.username
      && !url.password;
  } catch {
    return false;
  }
}
