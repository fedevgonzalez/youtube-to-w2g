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
      runtime: { onMessage: { addListener: (f) => (onMessage = f) }, onInstalled: event },
      tabs: {
        onUpdated: event,
        onRemoved: event,
        query: async () => [{ id: 1, url: video.videoUrl }],
        sendMessage: async (id, m) => { notes.push([id, m.message]); },
        create: async (o) => { tabsOpened.push(o.url); },
      },
      scripting: { executeScript: async ({ args }) => { copies.push(args[0]); } },
      action: { openPopup, setBadgeText() {}, setBadgeBackgroundColor() {} },
      contextMenus: { onClicked: event },
      commands: { onCommand: event },
    };
    vm.runInNewContext(source, {
      chrome, URL, AbortSignal, setTimeout, clearTimeout,
      console: { log() {}, error() {} },
      fetch: async () => ({ ok: true }),
    });
    return (request, tabId = 1) => new Promise((resolve) => onMessage(request, { tab: { id: tabId } }, resolve));
  };
  const autoCopyNotes = () => notes.filter(([, m]) => m.startsWith('Auto-copy')).length;
  return { boot, notes, copies, tabsOpened, autoCopyNotes };
}

// La respuesta no espera a la copia: se le da un momento para terminar
const copiada = () => new Promise((f) => setTimeout(f, 20));

test('el aviso de auto-copy sale una vez por pestana aunque el service worker se reinicie', async () => {
  const { boot, copies, notes, autoCopyNotes } = browser();

  assert.equal((await boot()(video)).success, true);
  await copiada();
  assert.equal(autoCopyNotes(), 1);

  const restarted = boot();
  assert.equal((await restarted(video)).success, true);
  await copiada();
  assert.equal(autoCopyNotes(), 1, 'misma pestana tras el reinicio');
  assert.equal(copies.length, 2, 'la URL se sigue copiando en cada envio');

  await Promise.all([restarted(video, 2), restarted(video, 2)]);
  await copiada();
  assert.equal(autoCopyNotes(), 2, 'otra pestana avisa una sola vez, aun con dos envios juntos');
  assert.deepEqual(notes.map(([id]) => id), [1, 1], 'va a la pestana de YouTube activa, como antes');
});

test('con auto-copy apagado no copia ni avisa', async () => {
  const { boot, copies, notes } = browser({ autoCopy: false });
  assert.equal((await boot()(video)).success, true);
  await copiada();
  assert.deepEqual([copies, notes], [[], []]);
});

const hint = [7, 'Click the Y2W icon in your browser toolbar to finish setting it up.'];
for (const [name, openPopup, expected] of [
  ['abre el popup sin avisos de mas', async () => {}, []],
  ['rechazado: avisa en la pestana desde la que se intento', async () => { throw new Error('Could not find an active browser window.'); }, [hint]],
  ['inexistente (Chrome < 127): avisa en la pestana desde la que se intento', undefined, [hint]],
]) {
  test(`openPopup ${name}`, async () => {
    const { boot, notes, tabsOpened } = browser({ openPopup });
    assert.equal((await boot()({ action: 'openPopup' }, 7)).success, true);
    assert.deepEqual(notes, expected);
    assert.deepEqual(tabsOpened, [], 'una pestana con los ajustes podria guardar una sala vieja');
  });
}
