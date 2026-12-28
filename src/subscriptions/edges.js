// Subset of Cloudflare's published IPv4 ranges, https://www.cloudflare.com/ips-v4/.
// A candidate is not necessarily reachable or routed to the same colo on every network.
const blocks = [
  [104, 16, 8],
  [172, 64, 8],
  [104, 24, 4],
  [162, 158, 2],
  [198, 41, 1, 128, 128],
  [188, 114, 1, 96, 16],
  [108, 162, 1, 192, 64],
  [141, 101, 1, 64, 64],
];
export const MAX_EDGES = 12;

export function isEdgeAddress(ip) {
  if (typeof ip !== 'string') return false;
  const parts = ip.split('.');
  if (parts.length !== 4 || !parts.every((v) => /^(0|[1-9]\d{0,2})$/.test(v) && Number(v) <= 255))
    return false;
  const [a, b, c] = parts.map(Number);
  return blocks.some(
    ([first, base, width, offset = 0, size = 256]) =>
      a === first && b >= base && b < base + width && c >= offset && c < offset + size,
  );
}

export function parseEdges(value) {
  if (value == null) return [];
  if (typeof value !== 'string' || value.length > MAX_EDGES * 16) throw Error('Invalid IP list');
  const ips = value.split(',');
  if (ips.length > MAX_EDGES || !ips.every(isEdgeAddress)) throw Error('Invalid Cloudflare IP');
  return [...new Set(ips)];
}

// The same domain gets the same candidates on every device and subscription refresh.
// This is only a reproducible choice of public IPs. No credential is used as a seed.
const primary = [
  [104, 21, 1],
  [172, 67, 1],
  [104, 25, 1],
  [104, 18, 1],
  [104, 16, 1],
  [104, 26, 1],
  [104, 19, 1],
  [104, 17, 1],
  [104, 20, 1],
  [104, 24, 1],
  [172, 66, 1],
  [104, 27, 1],
];
// Selected networks from https://github.com/cmliu/cmliu/tree/main/CF-CIDR
// Each tuple is [octet1, octet2, width2, firstOctet3, width3].
const rangesByCarrier = {
  ct: [
    [104, 18, 1, 33, 1],
    [104, 17, 1, 144, 16],
    [172, 66, 1, 0, 4],
    [104, 16, 1, 205, 1],
    [104, 19, 1, 2, 1],
    [172, 64, 1, 150, 2],
    [104, 16, 1, 218, 1],
    [104, 18, 1, 40, 2],
    [104, 17, 1, 215, 1],
    [172, 64, 1, 146, 1],
    [104, 19, 1, 17, 1],
    [172, 66, 1, 214, 1],
  ],
  cu: [
    [104, 26, 1, 0, 16],
    [172, 67, 1, 64, 16],
    [104, 17, 1, 132, 1],
    [104, 18, 1, 38, 2],
    [104, 20, 1, 30, 1],
    [172, 64, 1, 67, 1],
    [104, 17, 1, 136, 2],
    [172, 67, 1, 251, 1],
    [104, 18, 1, 41, 1],
    [172, 64, 1, 83, 1],
    [104, 17, 1, 154, 1],
    [172, 64, 1, 151, 1],
  ],
  cmcc: [
    [172, 66, 1, 0, 4],
    [104, 16, 1, 144, 16],
    [104, 17, 1, 16, 16],
    [104, 19, 1, 32, 4],
    [104, 18, 1, 33, 1],
    [104, 26, 1, 15, 1],
    [104, 17, 1, 96, 16],
    [104, 19, 1, 48, 8],
    [104, 16, 1, 240, 16],
    [104, 17, 1, 208, 16],
    [172, 64, 1, 154, 1],
    [104, 19, 1, 144, 8],
  ],
};
const rangesFor = (carrier, fallback) =>
  Object.hasOwn(rangesByCarrier, carrier) ? rangesByCarrier[carrier] : fallback;
export function defaultEdges(host, count = 8, carrier = 'cf') {
  let seed = 2166136261;
  for (const char of host.toLowerCase()) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  return generate(
    count,
    (n) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 4294967296) * n);
    },
    rangesFor(carrier, primary),
  );
}

export function sampleEdges(count = blocks.length, carrier = 'cf') {
  return generate(count, (n) => Math.floor(Math.random() * n), rangesFor(carrier, blocks));
}

function generate(count, pick, ranges = blocks) {
  if (!Number.isInteger(count) || count < 1 || count > 200) throw RangeError('Invalid candidate count');
  const result = [];
  const seen = new Set();
  for (let i = 0; i < count; i++) {
    const [first, base, width, offset = 0, size = 256] = ranges[i % ranges.length];
    const prefix = [first, base + pick(width), offset + pick(size)].join('.');
    let last = 1 + pick(254);
    while (seen.has(prefix + '.' + last)) last = (last % 254) + 1;
    const ip = prefix + '.' + last;
    seen.add(ip);
    result.push(ip);
  }
  return result;
}

export function uniqueAddresses(values) {
  const seen = new Set();
  return values.filter((raw) => {
    const endpoint = raw.split('#', 1)[0].trim().toLowerCase().replace(/:443$/, '');
    // Legacy subscriptions can select different upstream routes in the label.
    const route = raw.match(/\$(?:socks5|http|https|turn|sstp):\/\/[^#\s]+/i)?.[0] ?? '';
    const key = endpoint + '#' + route;
    if (!endpoint || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
