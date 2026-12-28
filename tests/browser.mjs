import { chromium } from 'playwright-core';
import { Miniflare } from 'miniflare';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

for (const withKV of [false, true]) {
  const errors = [];
  const ADMIN = crypto.randomUUID();
  const mf = new Miniflare({
    https: true,
    host: '127.0.0.1',
    port: 0,
    modules: true,
    scriptPath: 'dist/_worker.js',
    compatibilityDate: '2025-11-04',
    bindings: {
      ADMIN,
      HOST: 'edge.example.org',
      PROFILE_TOKEN: crypto.randomUUID(),
    },
    kvNamespaces: withKV ? ['KV'] : [],
    cf: { colo: 'HKG', country: 'CN', city: 'Shanghai', asn: 64500 },
    outboundService: () => new Response('offline', { status: 502 }),
  });
  let browser;
  try {
    const base = (await mf.ready).origin;
    browser = await chromium.launch({
      channel: process.env.BROWSER_CHANNEL || 'chrome',
      headless: true,
      args: ['--ignore-certificate-errors'],
    });
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 1360, height: 900 },
      locale: 'zh-CN',
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const page = await context.newPage();
    page.setDefaultTimeout(4500);
    page.on('pageerror', (err) => {
      errors.push(err.message);
      console.error(err.message);
    });
    page.on('request', (r) => {
      if (!r.url().startsWith(base + '/')) errors.push('Unexpected origin');
    });
    const capture = async (name) => {
      if (!process.env.CAPTURE || withKV) return;
      await mkdir('docs/images', { recursive: true });
      await page.screenshot({ path: 'docs/images/' + name + '.png' });
    };
    const click = (selector) => page.locator(selector).click();
    const checkWidth = async () =>
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), page.url());
    await page.goto(base + '/admin');
    await page.waitForSelector('#login');
    assert.match(await page.title(), /RelayNest/);
    await capture('login');
    await page.fill('input[name=password]', 'wrong');
    await click('#login .primary');
    await page.waitForSelector('#error:not(:empty)');
    await page.fill('input[name=password]', ADMIN);
    await click('#login .primary');
    await page.waitForSelector('.hero');
    await checkWidth();
    assert.equal(await page.locator('aside .brand').innerText(), 'RelayNest');
    await capture('overview');
    await click('#go-subscriptions');
    await click('[data-copy=private]');
    await page.waitForSelector('#toast:not([hidden])');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(copied.startsWith(base + '/profiles?token='));

    if (!withKV) {
      assert.equal(await page.locator('#go-settings').isVisible(), false);
      await click('[data-copy=node]');
      await page.waitForFunction(async () => (await navigator.clipboard.readText()).startsWith('vless://'));
      const subscribed = await page.evaluate(async (link) => atob(await (await fetch(link)).text()), copied);
      assert.equal(subscribed, await page.evaluate(() => navigator.clipboard.readText()));
    } else {
      await click('#go-settings');
      await page.fill('input[name=name]', 'Edge QA');
      await page.selectOption('select[name=transport]', 'grpc');
      const save = async (selector) => {
        const done = page.waitForResponse(
          (r) => r.url().endsWith('/admin/config.json') && r.request().method() === 'POST',
        );
        await click(selector);
        assert.ok((await done).ok());
        await page.waitForSelector('#refresh:enabled');
      };
      await save('#settings .primary');
      await page.reload();
      await page.waitForSelector('#settings');
      assert.equal(await page.inputValue('input[name=name]'), 'Edge QA');
      assert.equal(await page.inputValue('select[name=transport]'), 'grpc');
      await click('#go-addresses');
      await page.selectOption('[name=source]', 'manual');
      await page.waitForSelector('textarea:not([readonly])');
      await page.fill('textarea', 'edge.example.org:443#test');
      await save('#addresses .primary');
      await page.reload();
      await page.waitForSelector('textarea:not([readonly])');
      assert.equal(await page.inputValue('textarea'), 'edge.example.org:443#test');
      await click('#go-logs');
      await page.fill('#filter', 'no-match');
      await page.waitForSelector('#events .empty');
    }
    await click('#theme');
    assert.equal(await page.locator('body').getAttribute('class'), 'light');
    await click('#theme');
    await click('#go-overview');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForSelector('.hero');
    await page.waitForTimeout(120);
    await capture('mobile');
    for (const id of withKV
      ? ['subscriptions', 'settings', 'addresses', 'integrations', 'guide', 'logs', 'overview']
      : ['subscriptions', 'guide', 'overview']) {
      await click('#menu');
      await click('#go-' + id);
      await page.waitForSelector('#go-' + id + '[aria-current]', { state: 'attached' });
      await checkWidth();
    }
    await click('#menu');
    await click('[href="/logout"]');
    await page.waitForSelector('#login');
    assert.ok(!(await context.cookies()).some((c) => c.name === 'auth'));
    assert.deepEqual(errors, []);
    console.log(withKV ? 'Console with KV passed' : 'Standalone console and direct VLESS link passed');
  } finally {
    await browser?.close();
    await mf.dispose();
  }
}
