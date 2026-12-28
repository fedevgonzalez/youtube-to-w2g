/**
 * Regresiones del issue 6 en js/background.js, con dobles de la API chrome.
 * Cada boot() es un arranque del service worker sobre el mismo almacenamiento,
 * que es lo que pasa cuando Chrome lo suspende y lo vuelve a levantar.
 *
 *   node --test test/service-worker.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../js/background.js', import.meta.url), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));
const video = { action: 'sendToW2G', videoUrl: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', videoTitle: 't' };

function area(data = {}) {
  return {
    get: async (keys) => {
      await tick();
      return structuredClone(Object.fromEntries([].concat(keys).filter((k) => k in data).map((k) => [k, data[k]])));
    },
    set: async (values) => { await tick(); Object.assign(data, structuredClone(values)); },
  };
}

function browser({ openPopup, autoCopy = true } = {}) {
  const storage = {
    sync: area({ apiKey: 'test-key', roomKey: 'room', autoCopy }),
    local: area(),
    session: area(),
    onChanged: { addListener() {} },
  };
  const notes = [];
  const copies = [];
  const tabsOpened = [];
  const event = { addListener() {} };
  const boot = () => {
    let onMessage;
    const chrome = {
      storage,
      runtime: { onMessage: { addListener: (f) => (onMessage = f) }, onInstalled: event, getURL: (p) => `chrome-extension://id/${p}` },
      tabs: {
        onUpdated: event,
        onRemoved: event,
        query: async () => [{ id: 1, url: video.videoUrl }],
        sendMessage: async (id, m) => { notes.push(m.message); },
        create: async (o) => { tabsOpened.push(o.url); },
      },
      scripting: { executeScript: async ({ args }) => { copies.push(args[0]); } },
      action: { openPopup, setBadgeText() {}, setBadgeBackgroundColor() {} },
      contextMenus: { onClicked: event },
      commands: { onCommand: event },
    };
    vm.runInNewContext(source, {
      chrome, URL, setTimeout, clearTimeout,
      console: { log() {}, error() {} },
      fetch: async () => ({ ok: true }),
    });
    return (request, tabId = 1) => new Promise((resolve) => onMessage(request, { tab: { id: tabId } }, resolve));
  };
  const autoCopyNotes = () => notes.filter((n) => n.startsWith('Auto-copy')).length;
  return { boot, notes, copies, tabsOpened, autoCopyNotes };
}

test('el aviso de auto-copy sale una vez por pestana aunque el service worker se reinicie', async () => {
  const { boot, copies, autoCopyNotes } = browser();

  assert.equal((await boot()(video)).success, true);
  assert.equal(autoCopyNotes(), 1);

  const restarted = boot();
  assert.equal((await restarted(video)).success, true);
  assert.equal(autoCopyNotes(), 1, 'misma pestana tras el reinicio');
  assert.equal(copies.length, 2, 'la URL se sigue copiando en cada envio');

  await Promise.all([restarted(video, 2), restarted(video, 2)]);
  assert.equal(autoCopyNotes(), 2, 'otra pestana avisa una sola vez, aun con dos envios juntos');
});

test('con auto-copy apagado no copia ni avisa', async () => {
  const { boot, copies, notes } = browser({ autoCopy: false });
  assert.equal((await boot()(video)).success, true);
  assert.deepEqual([copies, notes], [[], []]);
});

const settingsTab = 'chrome-extension://id/popup.html';
for (const [name, openPopup, expected] of [
  ['abre el popup sin pestanas de mas', async () => {}, []],
  ['rechazado: abre los ajustes en una pestana', async () => { throw new Error('Could not find an active browser window.'); }, [settingsTab]],
  ['inexistente (Chrome < 127): abre los ajustes en una pestana', undefined, [settingsTab]],
]) {
  test(`openPopup ${name}`, async () => {
    const { boot, tabsOpened } = browser({ openPopup });
    assert.equal((await boot()({ action: 'openPopup' })).success, true);
    assert.deepEqual(tabsOpened, expected);
  });
}
