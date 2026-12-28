// Adapted from cmliu/edgetunnel on 2026-12-28. See LICENSE and README.upstream.md.
import { 有效数据长度 } from './sockets.js';
import { asBytes } from '../core/bytes.js';
import { log } from '../core/log.js';

function isSpeedTestSite(hostname) {
  const speedTestDomains = ['speed.cloudflare.com', 'cp.cloudflare.com'];
  hostname = hostname.toLowerCase();
  return speedTestDomains.some((domain) => hostname === domain || hostname.endsWith('.' + domain));
}

function 构造本地204响应(respHeader = null) {
  const 本地204响应 = new TextEncoder().encode(
    'HTTP/1.1 204 No Content\r\n' + 'Content-Length: 0\r\n' + 'Connection: close\r\n' + '\r\n',
  );
  if (有效数据长度(respHeader) === 0) return 本地204响应;
  const 协议响应头 = asBytes(respHeader);
  const response = new Uint8Array(协议响应头.byteLength + 本地204响应.byteLength);
  response.set(协议响应头, 0);
  response.set(本地204响应, 协议响应头.byteLength);
  log(`[TCP转发] 构造本地204响应: ${response.byteLength}B`);
  return response;
}

function 构造WS本地204响应(respHeader = null) {
  const WS本地204响应 = new TextEncoder().encode(
    'HTTP/1.1 204 No Content\r\n' + 'Content-Length: 0\r\n' + 'Connection: keep-alive\r\n' + '\r\n',
  );
  if (有效数据长度(respHeader) === 0) return WS本地204响应;
  const 协议响应头 = asBytes(respHeader);
  const response = new Uint8Array(协议响应头.byteLength + WS本地204响应.byteLength);
  response.set(协议响应头, 0);
  response.set(WS本地204响应, 协议响应头.byteLength);
  return response;
}

export { isSpeedTestSite, 构造本地204响应, 构造WS本地204响应 };
