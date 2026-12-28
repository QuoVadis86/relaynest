// JSON is valid YAML. Serialize rather than interpolating user-controlled fields into YAML.
function config(domain, uuid, ips, path) {
  const proxies = [domain, ...ips].map((server, i) => ({
    name: i === 0 ? 'RelayNest · DNS' : 'CF · ' + server,
    type: 'vless',
    server,
    port: 443,
    uuid,
    tls: true,
    servername: domain,
    network: 'ws',
    'ws-opts': { path, headers: { Host: domain } },
  }));
  const names = proxies.map((p) => p.name);
  return {
    mode: 'rule',
    proxies,
    'proxy-groups': [
      {
        name: 'RelayNest',
        type: 'select',
        proxies: ['Auto', ...names],
      },
      {
        name: 'Auto',
        type: 'url-test',
        proxies: names,
        url: 'https://www.gstatic.com/generate_204',
        'expected-status': 204,
        interval: 300,
        timeout: 5000,
        tolerance: 30,
        lazy: false,
      },
    ],
    rules: ['MATCH,RelayNest'],
  };
}

export function mihomoProfile(domain, uuid, ips, path = '/') {
  return JSON.stringify(config(domain, uuid, ips, path), null, 2);
}

// Use block lists so subscription importers can recognize the YAML section names.
// Flow items are JSON-encoded to preserve quoting for paths, UUIDs and labels.
export function clashProfile(domain, uuid, ips, path = '/') {
  const data = config(domain, uuid, ips, path);
  return (
    Object.entries(data)
      .map(
        ([key, value]) =>
          key +
          ':' +
          (Array.isArray(value)
            ? value.map((item) => '\n  - ' + JSON.stringify(item)).join('')
            : ' ' + JSON.stringify(value)),
      )
      .join('\n') + '\n'
  );
}
