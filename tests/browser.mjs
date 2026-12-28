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
      if (!process.env.CAPTURE || withKV !== ['devices', 'history', 'subscriptions'].includes(name)) return;
      await mkdir('docs/images', { recursive: true });
      await page.screenshot({
        fullPage: ['devices', 'history', 'edges'].includes(name),
        path: 'docs/images/' + name + '.png',
      });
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
    await click('#go-edges');
    await page.waitForSelector('#ip-list input');
    assert.equal(await page.locator('#ip-list input:checked').count(), 8);
    await click('#run');
    await page.waitForFunction(() => document.querySelector('#progress').textContent.includes('已完成'));
    assert.equal(await page.locator('.sample.measured').count(), 7);
    await capture('edges');
    for (const [carrier, prefix] of [
      ['ct', '104.18.33.'],
      ['cu', '104.26.'],
      ['cmcc', '172.66.'],
    ]) {
      await page.selectOption('#edge-carrier', carrier);
      assert.ok((await page.locator('#ip-list input').first().inputValue()).startsWith(prefix));
    }
    await page.selectOption('#edge-carrier', 'cf');
    if (!withKV) {
      let attempts = 0;
      await page.route('**/ui/rtt?*', (route) => {
        attempts++;
        if (attempts === 2) return route.fulfill({ status: 503 });
        if (attempts === 3) return route.fulfill({ json: { nonce: 'stale' } });
        return route.continue();
      });
      await click('#run');
      await page.waitForFunction(() => document.querySelector('#progress').textContent.includes('已完成'));
      assert.equal(attempts, 8);
      assert.equal(await page.locator('.sample.failed').count(), 2);
      assert.match(await page.locator('.metrics').innerText(), /5 \/ 7/);
      await page.unroute('**/ui/rtt?*');
    }
    await click('#ip-list input:first-child >> nth=0');
    const selected = await page
      .locator('#ip-list input:checked')
      .evaluateAll((items) => items.map((el) => el.value));
    assert.equal(selected.length, 7);
    await click('#go-subscriptions');
    await page.waitForSelector('[data-copy=private]');
    await click('#go-edges');
    await page.waitForSelector('#ip-list input');
    assert.equal(await page.locator('#ip-list input:checked').count(), 7);
    const download = page.waitForEvent('download');
    await click('#download');
    const yaml = await download;
    assert.equal(yaml.suggestedFilename(), 'RelayNest.yaml');
    const local = JSON.parse(await (await import('node:fs/promises')).readFile(await yaml.path(), 'utf8'));
    assert.deepEqual(
      local.proxies.slice(1).map((p) => p.server),
      selected,
    );
    await click('#auto-sub');
    await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes('format=mihomo'));
    const auto = await page.evaluate(async () => (await fetch(await navigator.clipboard.readText())).json());
    assert.deepEqual(local, auto);
    await click('#run');
    await click('#run');
    await page.waitForFunction(() => document.querySelector('#progress').textContent.includes('已停止'));
    await page.reload();
    await page.waitForSelector('#ip-list input');
    assert.equal(await page.locator('#ip-list input:checked').count(), 7);

    await click('.compare summary');
    await page.fill('#ranking', '172.64.0.1, 104.24.0.2,172.64.0.1');
    await click('#apply');
    assert.equal(await page.locator('#ip-list input:checked').count(), 2);
    await click('#shuffle');
    assert.equal(await page.locator('#ip-list input:checked').count(), 8);
    await click('#go-subscriptions');
    await page.waitForSelector('[data-client=auto]:enabled');
    if (withKV) await page.fill('#alias', '测试订阅');
    if (process.env.CAPTURE && withKV) {
      await page.waitForSelector('#toast[hidden]', { state: 'attached' });
      await capture('subscriptions');
    }
    const shareLink = async (format) => {
      await click('[data-client=' + format + ']');
      await page.waitForSelector('[data-client=' + format + ']:enabled');
      await page.waitForFunction(
        async (f) => (await navigator.clipboard.readText()).endsWith('format=' + f),
        format,
      );
      return page.evaluate(() => navigator.clipboard.readText());
    };
    const autoLink = await shareLink('auto');
    assert.ok(autoLink.startsWith(base + (withKV ? '/device?id=' : '/profiles?token=')));
    const rocketLink = await shareLink('shadowrocket');
    const clashLink = await shareLink('clash');
    assert.equal(rocketLink, autoLink.replace('format=auto', 'format=shadowrocket'));
    assert.equal(clashLink, autoLink.replace('format=auto', 'format=clash'));
    assert.match(
      await page.evaluate(async (url) => atob(await (await fetch(url)).text()), rocketLink),
      /^vless:/,
    );
    assert.match(await page.evaluate(async (url) => (await fetch(url)).text(), clashLink), /^proxies:$/m);
    assert.match(await page.locator('#node-count').innerText(), /9 个节点/);
    await page.selectOption('#share-carrier', 'cu');
    await click('[data-client=shadowrocket]');
    await page.waitForFunction(async () => (await navigator.clipboard.readText()).endsWith('cnIspCode=cu'));
    const cuLink = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(cuLink, rocketLink + '&cnIspCode=cu');
    const cuText = await page.evaluate(async (link) => atob(await (await fetch(link)).text()), cuLink);
    assert.equal(cuText.split('\n').length, 9);
    await click('[data-client=offline]');
    await page.waitForSelector('#offline canvas');
    assert.equal(await page.locator('#qr-edge option').count(), 9);
    assert.match(await page.locator('#qr-edge option:checked').innerText(), /104\.26\./);
    const signature = () => page.locator('#offline canvas').evaluate((c) => c.toDataURL().slice(-200));
    const before = await signature();
    await page.selectOption('#qr-edge', '2');
    assert.notEqual(before, await signature());
    await click('#copy-nodes');
    await page.waitForFunction(async () => (await navigator.clipboard.readText()).startsWith('vless:'));
    assert.equal(
      (await page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r\n', '\n'),
      cuText,
    );
    const png = page.waitForEvent('download');
    await click('#save-qr');
    assert.equal((await png).suggestedFilename(), 'RelayNest-QR.png');
    const file = page.waitForEvent('download');
    await click('#save-clash');
    const yamlFile = await (await import('node:fs/promises')).readFile(await (await file).path(), 'utf8');
    assert.equal(
      yamlFile,
      await page.evaluate(async (link) => (await fetch(link)).text(), clashLink + '&cnIspCode=cu'),
    );
    await click('#close-offline');
    await page.waitForSelector('#offline', { state: 'detached' });
    await page.selectOption('#share-carrier', 'auto');
    if (withKV) {
      await page.reload();
      await page.waitForSelector('#recipient:enabled');
      await page.selectOption('#recipient', new URL(autoLink).searchParams.get('id'));
      assert.equal(await shareLink('auto'), autoLink);
    }
    await click('[data-copy=private]');
    await page.waitForSelector('[data-copy=private]:enabled');
    await page.waitForFunction(async () => !(await navigator.clipboard.readText()).includes('format='));
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(copied.startsWith(base + '/profiles?token='));

    if (!withKV) {
      assert.equal(await page.locator('#go-settings').isVisible(), false);
      await click('[data-copy=node]');
      await page.waitForFunction(async () => (await navigator.clipboard.readText()).startsWith('vless://'));
      const subscribed = await page.evaluate(async (link) => atob(await (await fetch(link)).text()), copied);
      assert.equal(subscribed.split('\n')[0], await page.evaluate(() => navigator.clipboard.readText()));
    } else {
      await click('#go-edges');
      await click('#push');
      await page.waitForFunction(() =>
        document.querySelector('#pool-status').textContent.includes('8 个入口'),
      );
      const saved = await page.locator('#ip-list input').first().inputValue();
      await click('#shuffle');
      await click('#pull');
      assert.equal(await page.locator('#ip-list input').first().inputValue(), saved);
      await click('#go-devices');
      await page.waitForSelector('#issue:enabled');
      await page.fill('#device-name', '我的手机');
      await click('#issue');
      await page.waitForSelector('#issued:visible');
      await click('#copy-device');
      await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes('/device?id='));
      const first = await page.evaluate(() => navigator.clipboard.readText());
      assert.equal(
        await page.evaluate(async (link) => atob(await (await fetch(link)).text()).split('\n').length, first),
        9,
      );
      await click('#dismiss');
      await page.fill('#device-name', '办公电脑');
      await page.selectOption('#source', 'fixed');
      await click('#issue');
      await page.waitForSelector('#issued:visible');
      await click('#dismiss');
      if (process.env.CAPTURE) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForSelector('#toast[hidden]', { state: 'attached' });
      }
      await capture('devices');
      await click('[data-op=clash] >> nth=1');
      await page.waitForSelector('[data-op=clash]:enabled >> nth=1');
      await page.waitForFunction(async () => (await navigator.clipboard.readText()).endsWith('format=clash'));
      assert.equal(
        await page.evaluate(() => navigator.clipboard.readText()),
        first.replace('format=auto', 'format=clash'),
      );
      await click('[data-op=disable] >> nth=1');
      await page.waitForSelector('[data-op=enable]');
      assert.equal(await page.evaluate(async (link) => (await fetch(link)).status, first), 404);
      await click('#go-history');
      await page.waitForSelector('.trend-line');
      await page.setInputFiles('#report', {
        name: 'report.json',
        mimeType: 'application/json',
        buffer: Buffer.from(
          JSON.stringify({
            kind: 'ip',
            host: '127.0.0.1',
            rows: [{ ip: '172.64.1.2', samples: [19.5, null, 20.2] }],
          }),
        ),
      });
      await page.waitForSelector('#rank button');
      await click('#rank button');
      assert.match(await page.locator('#trend').textContent(), /66.7%/);
      for (const [i, ms] of [63, 49, 55, null, 74, 59, 46].entries()) {
        const done = page.waitForResponse(
          (r) => r.url().endsWith('/admin/cloud/history') && r.request().method() === 'POST',
        );
        const data = {
          kind: 'vless',
          host: '127.0.0.1',
          time: Date.now() - (7 - i) * 3600000,
          rows: [{ ip: null, samples: ms === null ? [null, null, null] : [ms - 2, ms, ms + 3] }],
        };
        await page.setInputFiles('#report', {
          name: 'lines.json',
          mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify(data)),
        });
        assert.ok((await done).ok());
        await page.waitForSelector('#report:enabled');
      }
      await click('#rank button:has-text("VLESS")');
      assert.equal(await page.locator('#trend circle').count(), 7);
      assert.match(await page.locator('#trend').textContent(), /85.7%/);
      if (process.env.CAPTURE) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForSelector('#toast[hidden]', { state: 'attached' });
      }
      await capture('history');
      await click('#go-backup');
      const waitBackup = page.waitForEvent('download');
      await click('#export-config');
      const backup = await (
        await import('node:fs/promises')
      ).readFile(await (await waitBackup).path(), 'utf8');
      const data = JSON.parse(backup);
      assert.equal(data.ips.length, 8);
      data.settings.name = 'Restored';
      await page.setInputFiles('#backup-file', {
        name: 'copy.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(data)),
      });
      page.once('dialog', (dialog) => dialog.accept());
      const restored = page.waitForResponse(
        (r) => r.url().endsWith('/admin/cloud/backup') && r.request().method() === 'POST',
      );
      await click('#restore');
      assert.ok((await restored).ok());
      await page.waitForSelector('#backup-file:enabled');
      await page.waitForSelector('#refresh:enabled');
      await click('#go-settings');
      assert.equal(await page.inputValue('input[name=name]'), 'Restored');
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
      ? [
          'devices',
          'history',
          'backup',
          'edges',
          'subscriptions',
          'settings',
          'addresses',
          'integrations',
          'guide',
          'logs',
          'overview',
        ]
      : ['edges', 'subscriptions', 'guide', 'overview']) {
      await click('#menu');
      await click('#go-' + id);
      await page.waitForSelector('#go-' + id + '[aria-current]', { state: 'attached' });
      if (id === 'devices') await page.waitForSelector('.rn-device');
      if (id === 'history') await page.waitForSelector('#rank button');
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
