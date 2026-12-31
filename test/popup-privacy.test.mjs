/**
 * Issue 3: la clave de la API se ingresa oculta y privacy-policy.md no se
 * desactualiza respecto del manifest. Sin navegador: lee los archivos y corre
 * js/popup.js con un DOM de mentira.
 *
 *   node --test test/popup-privacy.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const html = read('popup.html');
const policy = read('privacy-policy.md');
const tag = (id) => html.match(new RegExp(`<\\w+[^>]*\\bid="${id}"[^>]*>`))?.[0] ?? '';
const attr = (el, name) => el.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

async function popup(sync = {}, local = {}) {
  const elements = {}, document = { activeElement: null };
  const element = (id) => (elements[id] ??= {
    type: attr(tag(id), 'type'),
    textContent: html.match(new RegExp(`id="${id}"[^>]*>([^<]*)<`))?.[1].trim() ?? '',
    value: '', hidden: /\bhidden\b/.test(tag(id)), children: [],
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    setAttribute(name, value) { this[name] = value; },
    focus() { document.activeElement = this; },
    contains(node) { return this.children.includes(node); },
    get lastElementChild() { return this.children.at(-1); },
    on: {},
    addEventListener(name, f) { this.on[name] = f; },
  });
  const saved = [], copies = [], messages = [];
  const area = data => ({
    get: async () => structuredClone(data),
    set: async v => { saved.push({ ...v }); Object.assign(data, v); },
    remove: async keys => { for (const k of keys) delete data[k]; }
  });
  let ready, changed;
  document.getElementById = element;
  document.createElement = () => element('dynamic' + Object.keys(elements).length);
  document.addEventListener = (name, f) => { ready = f; };
  vm.runInNewContext(read('js/popup.js'), {
    document,
    chrome: {
      storage: { sync: area(sync), local: area(local), onChanged: { addListener(f) { changed = f; } } },
      runtime: { async sendMessage(m, cb) {
        messages.push({ ...m });
        const result = m.action === 'checkApiKeyValid' ? { valid: sync.apiKeyValid !== false, hasApiKey: !!sync.apiKey } : { success: true, message: 'Done' };
        cb?.(result);
        return result;
      } }
    },
    navigator: { clipboard: { writeText: async t => copies.push(t) } },
    setTimeout() {},
  });
  await ready();
  const change = async (area, key, newValue) => {
    (area === 'sync' ? sync : local)[key] = newValue;
    await changed({ [key]: { newValue } }, area);
    await new Promise(resolve => setImmediate(resolve));
  };
  return { document, element, saved, copies, messages, change, submit: () => element('settingsForm').on.submit({ preventDefault() {} }) };
}

test('la clave de la API es un campo password, sin autocompletar ni corrector', () => {
  const input = tag('apiKey');
  assert.equal(attr(input, 'type'), 'password');
  assert.equal(attr(input, 'autocomplete'), 'off');
  assert.equal(attr(input, 'spellcheck'), 'false');
});

test('el boton muestra la clave y la vuelve a ocultar', async () => {
  assert.equal(attr(tag('toggleApiKey'), 'type'), 'button', 'no debe enviar el formulario');
  assert.equal(attr(tag('toggleApiKey'), 'aria-controls'), 'apiKey');
  const { element, saved } = await popup();
  const input = element('apiKey');
  const button = element('toggleApiKey');
  input.value = 'example';
  assert.equal(button.textContent, 'Show key');

  button.on.click();
  assert.deepEqual([input.type, button.textContent], ['text', 'Hide key']);
  button.on.click();
  assert.deepEqual([input.type, button.textContent], ['password', 'Show key']);
  assert.equal(input.value, 'example');
  assert.deepEqual(saved, []);
});

const css = read('css/popup.css');
const rule = (selector) => css.match(new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
const hex = (body, property) => body.match(new RegExp(`(?:^|[;\\s])${property}:\\s*(#[0-9a-fA-F]{6})`))?.[1];
const luminance = (color) => [1, 3, 5]
  .map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

test('el boton de la clave se lee (4,5:1 o mas, tambien al pasar el mouse) y marca el foco', () => {
  assert.equal(attr(tag('toggleApiKey'), 'class'), 'reveal-btn');
  const text = hex(rule('.reveal-btn'), 'color');
  for (const selector of ['.reveal-btn', '.reveal-btn:hover']) {
    const ratio = contrast(text, hex(rule(selector), 'background-color'));
    assert.ok(ratio >= 4.5, `${selector}: ${ratio.toFixed(2)}:1`);
  }
  assert.match(rule('.reveal-btn:focus-visible'), /outline:/);
});

test('S1 settings writes a manually edited room and trimmed key together', async () => {
  const { element, saved, submit } = await popup({ apiKey: 'old', roomKey: 'oldroom' });
  element('settings').on.click();
  element('apiKey').value = ' example ';
  element('roomKey').value = ' manual ';
  element('roomKey').on.input();
  await submit();
  assert.deepEqual(saved, [{ apiKey: 'example', roomKey: 'manual' }]);
});

test('la politica nombra cada permiso del manifest y cada area de storage', () => {
  const manifest = JSON.parse(read('manifest.json'));
  const declared = [
    ...manifest.permissions,
    ...manifest.host_permissions,
    ...manifest.content_scripts.flatMap((script) => script.matches),
  ];
  for (const name of [...declared, 'storage.sync', 'storage.local', 'storage.session']) {
    assert.ok(policy.includes(`\`${name}\``), `falta \`${name}\``);
  }
});

test('la politica enlaza el repositorio real, sin marcadores', () => {
  assert.doesNotMatch(policy, /your-username/);
  assert.ok(policy.includes('(https://github.com/fedevgonzalez/youtube-to-w2g)'));
});

const queued = { title: 'Queued video', url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa' };
for (const rejected of [false, true]) {
  test(`S1 key first (${rejected ? 'rejected' : 'missing'}), save without losing queue or room`, async () => {
    const sync = { autoCopy: true, roomKey: 'legacy123', recentRooms: ['legacy123', 'other'] };
    if (rejected) Object.assign(sync, { apiKey: 'bad', apiKeyValid: false });
    const { element: el, submit, saved } = await popup(sync, { queue: [queued] });
    assert.ok(el('mainView').hidden && el('advanced').hidden && el('back').hidden);
    assert.equal(el('settingsForm').hidden, false);
    assert.equal(el('formTitle').textContent, rejected ? 'W2G rejected your API key' : 'W2G API key');
    assert.equal(el('status').textContent, '');
    el('apiKey').value = ' good ';
    await submit();
    assert.deepEqual(saved, [{ apiKey: 'good' }]);
    assert.equal(sync.autoCopy, true);
    assert.ok(el('settingsForm').hidden && !el('mainView').hidden);
    assert.match(el('heading').textContent, /Saved room.*legacy/);
    assert.equal(el('queueSend').textContent, 'Send 1 video');
    assert.equal(el('recentRooms').children.length, 1);
  });
}

test('S1 no room, live room and queue controls, keyboard names', async () => {
  const { element: el, messages, change } = await popup({ apiKey: 'example' });
  assert.equal(el('heading').textContent, 'No room yet');
  assert.equal(el('subtitle').textContent, 'Your next video opens one');
  assert.ok(el('roomActions').hidden && el('earlier').hidden && el('queueSection').hidden);
  await change('sync', 'roomKey', 'abcdef123');
  assert.equal(el('roomActions').hidden, false);
  await el('openRoom').on.click();
  assert.equal(messages.at(-1).action, 'goToRoom');
  await change('local', 'queue', [queued, { title: '', url: 'other' }]);
  assert.equal(el('queueSection').hidden, false);
  assert.equal(el('queueSend').textContent, 'Send 2 videos');
  const remove = el('queueList').children[0].children[1];
  assert.equal(remove['aria-label'], 'Remove Queued video');
  await remove.on.click();
  assert.deepEqual(messages.at(-1), { action: 'queueRemove', videoUrl: queued.url });
  await el('queueSend').on.click();
  assert.equal(messages.at(-1).action, 'queueSend');
  assert.equal(el('status').textContent, 'Done');
  await el('queueClear').on.click();
  assert.equal(messages.at(-1).action, 'queueClear');
  await change('local', 'queue', []);
  assert.equal(el('queueSection').hidden, true);
});

test('S1 local calendar dates, first title and five other room buttons', async () => {
  const now = new Date();
  const note = (days, created) => ({
    at: new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 21, 40).getTime(),
    title: 'First ' + days, created
  });
  const roomNotes = { a: note(0, true), b: note(1, false), c: note(3, true), d: note(8, true) };
  const { element: el, change, saved } = await popup({ apiKey: 'example', roomKey: 'a', recentRooms: [...'abcdefg'] }, { roomNotes });
  assert.equal(el('heading').textContent, 'Room from today, 9:40 PM');
  assert.equal(el('subtitle').textContent, 'Started with First 0');
  const rows = el('recentRooms').children;
  assert.equal(rows.length, 5);
  assert.deepEqual(rows[0].children.map(e => e.textContent), ['First 1', 'Yesterday']);
  assert.equal(rows[1].children[1].textContent, new Date(roomNotes.c.at).toLocaleDateString('en-US', { weekday: 'long' }));
  assert.match(rows[2].children[1].textContent, /\d/);
  await rows[0].on.click();
  assert.deepEqual(saved, [{ roomKey: 'b' }]);
  await change('sync', 'roomKey', 'b');
  assert.equal(el('heading').textContent, 'Room used yesterday, 9:40 PM');
  assert.equal(el('subtitle').textContent, 'First video: First 1');
  await change('local', 'roomNotes', { ...roomNotes, b: note(0, false) });
  assert.equal(el('heading').textContent, 'Room used today, 9:40 PM');
});

test('S1 Back discards edits and saving settings preserves a newer room', async () => {
  const { element: el, change, saved, submit } = await popup({ apiKey: 'example', roomKey: 'first' });
  el('settings').on.click();
  assert.ok(!el('advanced').hidden && !el('back').hidden && el('mainView').hidden);
  el('roomKey').value = 'discard';
  el('roomKey').on.input();
  el('back').on.click();
  el('settings').on.click();
  assert.equal(el('roomKey').value, 'first');
  await change('sync', 'roomKey', 'second');
  el('quickJoin').checked = true;
  await el('quickJoin').on.change();
  el('autoSync').checked = false;
  await el('autoSync').on.change();
  await submit();
  assert.deepEqual(saved, [{ quickJoin: true }, { autoSync: false }, { apiKey: 'example' }]);
  assert.match(el('heading').textContent, /second/);
});

test('S2 only Copy link writes the current address and announces Copied', async () => {
  const { element: el, change, copies, saved } = await popup({ apiKey: 'example', roomKey: 'old', autoCopy: false });
  await change('sync', 'roomKey', 'newroom');
  assert.deepEqual(copies, []);
  await el('copyLink').on.click();
  assert.deepEqual(copies, ['https://w2g.tv/?r=newroom']);
  assert.equal(el('status').textContent, 'Copied');
  assert.deepEqual(saved, []);
  assert.doesNotMatch(html, /autoCopy/i);
  assert.deepEqual(JSON.parse(read('manifest.json')).permissions, ['storage', 'tabs', 'contextMenus']);
});

test('S1 popup fits 350px, scrolls the list, announces outcomes and marks keyboard focus', () => {
  assert.equal(attr(tag('status'), 'role'), 'status');
  assert.match(rule('body'), /width:\s*350px/);
  assert.match(css, /box-sizing:\s*border-box/);
  assert.doesNotMatch(rule('body'), /min-height/);
  assert.match(rule('#queueList'), /overflow-y:\s*auto/);
  assert.match(rule(':focus-visible'), /outline:/);
});

test('S7 version and privacy disclosures', () => {
  for (const file of ['manifest.json', 'package.json', 'package-lock.json']) assert.equal(JSON.parse(read(file)).version, '1.4.0');
  assert.equal(JSON.parse(read('manifest.json')).version_name, '1.4.0');
  assert.equal(JSON.parse(read('package-lock.json')).packages[''].version, '1.4.0');
  for (const file of ['privacy-policy.md', 'AGENTS.md', 'README.md', 'CHANGELOG.md']) {
    const doc = read(file);
    assert.match(doc, /oembed/i);
    assert.match(doc, /roomNotes/);
    assert.match(doc, /Copy link/i);
  }
  assert.doesNotMatch(policy, /`scripting`/);
});

test('S1 a send confirming the key while editing leaves Settings and the draft open', async () => {
  const { element: el, change, submit, saved } = await popup({ apiKey: 'example', roomKey: 'old' });
  el('settings').on.click();
  el('roomKey').value = 'draft';
  el('roomKey').on.input();
  await change('sync', 'roomKey', 'created');
  await change('sync', 'apiKeyValid', true);
  assert.equal(el('settingsForm').hidden, false);
  await change('local', 'queue', [queued]);
  await submit();
  assert.deepEqual(saved, [{ apiKey: 'example', roomKey: 'draft' }]);
  assert.equal(el('queueSend').textContent, 'Send 1 video');
});

test('S1 removing a queue row by keyboard keeps focus on a visible action', async () => {
  const { document, element: el, change } = await popup({ apiKey: 'example' }, { queue: [queued, { title: 'Next', url: 'next' }] });
  const remove = el('queueList').children[0].lastElementChild;
  remove.focus();
  await remove.on.click();
  await change('local', 'queue', [{ title: 'Next', url: 'next' }]);
  assert.equal(document.activeElement['aria-label'], 'Remove Next');
  await document.activeElement.on.click();
  await change('local', 'queue', []);
  assert.equal(document.activeElement, el('settings'));
});
