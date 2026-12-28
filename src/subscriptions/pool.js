import { requestedCarrier } from '../core/carrier.js';
import { defaultEdges, isEdgeAddress } from './edges.js';

export const poolKey = 'rn:pool:v1';
export async function getPool(kv) {
  const data = kv ? await kv.get(poolKey, 'json') : null;
  const byCarrier = {};
  for (const code of ['ct', 'cu', 'cmcc'])
    byCarrier[code] = (data?.byCarrier?.[code] ?? []).filter(isEdgeAddress);
  return {
    version: data?.version ?? '',
    updated: data?.updated ?? 0,
    ips: (data?.ips ?? []).filter(isEdgeAddress),
    byCarrier,
  };
}

export function chooseEdges(host, pool, fixed, carrier, automatic) {
  // [] explicitly requests DNS only. null follows the selected pool.
  if (fixed != null) return fixed.filter(isEdgeAddress);
  const local = pool.byCarrier?.[carrier];
  if (local?.length) return local;
  if ((automatic || carrier === 'cf') && pool.ips.length) return pool.ips;
  return defaultEdges(host, 8, carrier);
}

export async function subscriptionEdges(kv, host, fixed, request, url) {
  if (fixed != null) return fixed.filter(isEdgeAddress);
  const carrier = requestedCarrier(request, url);
  return chooseEdges(host, await getPool(kv), null, carrier, url.searchParams.get('cnIspCode') !== carrier);
}
