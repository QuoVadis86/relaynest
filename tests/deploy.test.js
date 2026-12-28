import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { withKV } from '../scripts/prepare-kv.mjs';

test('KV deployments fail closed when the existing namespace ID is missing or ambiguous', async () => {
  const original = await readFile('wrangler.toml', 'utf8');
  const id = 'a'.repeat(32);
  const configured = withKV(original, id);
  assert.ok(configured.includes('binding = "KV"\nid = "' + id + '"'));
  assert.throws(() => withKV(configured, id));
  for (const invalid of [undefined, '', id.slice(1), 'vpn', id + '"\n'])
    assert.throws(() => withKV(original, invalid));
});
