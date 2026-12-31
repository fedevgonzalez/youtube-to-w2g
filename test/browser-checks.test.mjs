import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesTitle, matchesPlaylist } from './browser-checks.mjs';

test('6 only playlist and mix covers accept an original title instead of a translation', () => {
  const card = { href: '/watch?v=aaaaaaaaaaa', title: 'Traducido' };
  assert.ok(matchesTitle(card, card));
  assert.ok(!matchesTitle(card, { title: 'Original' }));
  for (const id of ['PL123', 'RD123']) {
    const cover = { ...card, href: card.href + '&list=' + id };
    assert.ok(matchesTitle(cover, { title: 'Original' }));
    for (const title of ['', ' ', 'YouTube video']) assert.ok(!matchesTitle(cover, { title }));
  }
});

test('12 the long playlist must send more than 100 in order without repeating requests', () => {
  const expected = Array.from({ length: 201 }, (_, i) => String(i));
  const calls = [];
  for (let i = 0; i < expected.length; i += 25) {
    calls.push({ body: { add_items: expected.slice(i, i + 25).map(url => ({ url, title: 'Video' })) } });
  }
  assert.ok(matchesPlaylist(calls, expected, 101));
  assert.ok(!matchesPlaylist(calls.slice(0, 4), expected.slice(0, 100), 101));
  assert.ok(!matchesPlaylist([...calls, calls[0]], expected, 101));
  calls[4] = calls[0];
  assert.ok(!matchesPlaylist(calls, expected, 101));
  const repeated = calls.flatMap(c => c.body.add_items.map(i => i.url));
  assert.ok(!matchesPlaylist(calls, repeated, 101));
});
