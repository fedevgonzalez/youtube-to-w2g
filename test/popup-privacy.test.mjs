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

async function popup() {
  const elements = {};
  const element = (id) => (elements[id] ??= {
    type: attr(tag(id), 'type'),
    textContent: html.match(new RegExp(`id="${id}"[^>]*>([^<]*)<`))?.[1].trim() ?? '',
    value: '',
    on: {},
    addEventListener(name, f) { this.on[name] = f; },
  });
  const saved = [];
  const area = { get: async () => ({}), set: async (v) => { saved.push({ ...v }); }, remove: async () => {} };
  let ready;
  vm.runInNewContext(read('js/popup.js'), {
    document: { getElementById: element, addEventListener: (name, f) => { ready = f; } },
    chrome: { storage: { sync: area, local: area, onChanged: { addListener() {} } } },
    setTimeout() {},
  });
  await ready();
  return { element, saved };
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

test('guardar el formulario sigue almacenando lo mismo', async () => {
  const { element, saved } = await popup();
  element('apiKey').value = ' example ';
  await element('settingsForm').on.submit({ preventDefault() {} });
  assert.deepEqual(saved, [{ apiKey: 'example', roomKey: '' }]);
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
