import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// Workers Builds runs this before Wrangler reads its config. Keep deployment-specific
// identifiers out of the public repository. Do not deploy if the binding is missing.
export function withKV(config, id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/i.test(id))
    throw Error('Set RELAYNEST_KV_ID to the existing namespace ID in Workers Builds.');
  if (/^\s*\[\[\s*kv_namespaces\s*\]\]/m.test(config))
    throw Error('KV is already configured in wrangler.toml.');
  return config.trimEnd() + '\n\n[[kv_namespaces]]\nbinding = "KV"\nid = "' + id + '"\n';
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = await readFile('wrangler.toml', 'utf8');
  await writeFile('wrangler.kv.toml', withKV(config, process.env.RELAYNEST_KV_ID), { mode: 0o600 });
}
