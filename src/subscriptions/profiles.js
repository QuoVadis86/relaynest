import { parseEdges } from './edges.js';
import { subscriptionEdges } from './pool.js';
import { clashProfile, mihomoProfile } from './mihomo.js';
export function dnsName(input) {
  if (
    typeof input !== 'string' ||
    input.length > 253 ||
    !input.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  ) {
    throw new Error('Expected a DNS hostname');
  }
  return input.toLowerCase();
}

export function profileLink(host, uuid, edge = null, path = '/') {
  const domain = dnsName(host);
  const query = new URLSearchParams({
    security: 'tls',
    encryption: 'none',
    type: 'ws',
    host: domain,
    sni: domain,
    path,
  });
  return `vless://${uuid}@${edge ?? domain}:443?${query}#VLESS-WS${edge ? '-' + edge : ''}`;
}

export async function serveProfiles({ request, url, env, host, userID }) {
  const reply = (body, status) =>
    new Response(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
  const token = env.PROFILE_TOKEN;
  if (
    request.method !== 'GET' ||
    url.protocol !== 'https:' ||
    !env.ADMIN ||
    !token ||
    token.length < 32 ||
    url.searchParams.get('token') !== token
  ) {
    return reply('Not found', 404);
  }
  const format = url.searchParams.get('format') ?? 'base64';
  let ips;
  try {
    if (url.searchParams.has('ips')) ips = parseEdges(url.searchParams.get('ips'));
    else if (url.searchParams.get('mode') === 'dns') ips = [];
  } catch {
    return reply('Invalid Cloudflare addresses', 400);
  }
  try {
    ips = await subscriptionEdges(env.KV, host, ips, request, url);
  } catch {
    return reply('Unable to load subscription addresses', 503);
  }
  return renderProfile(host, userID, ips, format, '/', request.headers.get('User-Agent'));
}
export function renderProfile(host, userID, ips, format, path = '/', ua = '') {
  const auto = format === 'auto';
  if (auto)
    format = /shadowrocket/i.test(ua)
      ? 'shadowrocket'
      : /clash|mihomo|verge|stash/i.test(ua)
        ? 'clash'
        : 'shadowrocket';
  const headers = {
    'Cache-Control': 'private, no-store',
    'Content-Type': 'text/plain; charset=utf-8',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Profile-Update-Interval': '6',
    ...(auto ? { Vary: 'User-Agent' } : {}),
  };
  const reply = (body, status) => new Response(body, { status, headers });
  if (!['uri', 'base64', 'mihomo', 'clash', 'shadowrocket'].includes(format))
    return reply('Unknown format', 400);
  try {
    const domain = dnsName(host);
    if (format === 'mihomo' || format === 'clash') {
      headers['Content-Type'] = 'application/x-yaml; charset=utf-8';
      headers['Content-Disposition'] = 'attachment; filename="RelayNest.yaml"';
      const build = format === 'clash' ? clashProfile : mihomoProfile;
      return reply(build(domain, userID, ips, path), 200);
    }
    const text = [
      profileLink(domain, userID, null, path),
      ...ips.map((ip) => profileLink(domain, userID, ip, path)),
    ].join('\n');
    return reply(format === 'uri' ? text : btoa(text), 200);
  } catch {
    return reply('Invalid profile configuration', 503);
  }
}
