import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

test('S1 empty status stays accessible and a one-line result leaves the queue and Settings in place', async t => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
  t.after(() => browser.close());
  const p = await browser.newPage({ offline: true, viewport: { width: 350, height: 600 } });
  await p.addInitScript(() => {
    chrome.storage = {
      sync: { get: async () => ({ apiKey: 'example', roomKey: 'a', recentRooms: [...'abcdef'] }) },
      local: { get: async () => ({ queue: Array(50).fill({ title: 'Video' }) }) },
      onChanged: { addListener() {} }
    };
    chrome.runtime = { sendMessage: async () => ({ success: true, valid: true }) };
  });
  await p.goto(new URL('../popup.html', import.meta.url).href);
  const status = p.getByRole('status');
  const settings = p.locator('#settings');
  const queue = p.locator('#queueList');
  await settings.waitFor({ timeout: 2000 });
  const empty = await status.count();
  const before = await queue.boundingBox();
  const button = await settings.boundingBox();
  await p.locator('#openRoom').click();
  assert.equal(await status.textContent(), 'Room opened');
  assert.deepEqual(await queue.boundingBox(), before);
  assert.deepEqual(await settings.boundingBox(), button);
  const result = await status.boundingBox();
  assert.ok(result.x > button.x + button.width && Math.abs(result.y - button.y) < 1);
  assert.equal(empty, 1);
  await settings.click();
  assert.equal(await settings.isVisible(), false);
  assert.equal(await status.count(), 1);
});
