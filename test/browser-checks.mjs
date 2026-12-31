// Pure checks shared by the live YouTube run and offline regression tests.
export function matchesTitle(card, item) {
  if (new URL(card.href, 'https://www.youtube.com').searchParams.has('list')) {
    const title = item?.title?.trim();
    return !!title && title !== 'YouTube video';
  }
  return !!card.title && item?.title === card.title;
}

export function matchesPlaylist(calls, expected, minimum) {
  const items = calls.flatMap(c => c.body.add_items);
  const requests = calls.map(c => JSON.stringify(c.body.add_items?.map(i => i.url)));
  return items.length >= minimum && calls.length === Math.ceil(expected.length / 25) &&
    new Set(requests).size === calls.length &&
    calls.every(c => c.body.add_items?.length <= 25) && items.every(i => i?.title) &&
    JSON.stringify(items.map(i => i.url)) === JSON.stringify(expected);
}
