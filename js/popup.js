document.addEventListener('DOMContentLoaded', async () => {
  const el = id => document.getElementById(id);
  const key = el('apiKey');
  const room = el('roomKey');
  const status = el('status');
  let settings, notes, roomEdited, revision = 0;

  function day(at) {
    const date = new Date(at);
    const calendar = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    const days = (calendar(new Date()) - calendar(date)) / 86400000;
    if (days === 0) return 'today';
    if (days === 1) return 'yesterday';
    return date.toLocaleDateString('en-US', days > 1 && days < 7
      ? { weekday: 'long' } : { month: 'short', day: 'numeric', year: 'numeric' });
  }

  const savedRoom = id => 'Saved room · ' + id.slice(0, 6);

  function renderRooms() {
    const { roomKey, recentRooms = [] } = settings;
    const note = notes[roomKey];
    let heading = 'No room yet';
    let subtitle = 'Your next video opens one';
    if (roomKey && note?.at) {
      const time = new Date(note.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      heading = `Room ${note.created ? 'from' : 'used'} ${day(note.at)}, ${time}`;
      subtitle = (note.created ? 'Started with ' : 'First video: ') + note.title;
    } else if (roomKey) {
      heading = savedRoom(roomKey);
      subtitle = '';
    }
    el('heading').textContent = heading;
    el('subtitle').textContent = el('subtitle').title = subtitle;
    el('roomActions').hidden = !roomKey;

    const others = recentRooms.filter(id => id && id !== roomKey).slice(0, 5);
    el('earlier').hidden = !others.length;
    el('recentRooms').replaceChildren();
    for (const id of others) {
      const button = document.createElement('button');
      button.className = 'row';
      const title = document.createElement('span');
      const date = document.createElement('small');
      title.textContent = title.title = notes[id]?.title || savedRoom(id);
      const when = notes[id]?.at && day(notes[id].at);
      date.textContent = when ? when[0].toUpperCase() + when.slice(1) : '';
      button.append(title, date);
      button.addEventListener('click', async () => {
        try {
          await chrome.storage.sync.set({ roomKey: id });
          status.textContent = 'Room switched';
          el('heading').focus();
        } catch {
          status.textContent = 'Could not switch rooms.';
        }
      });
      el('recentRooms').append(button);
    }
  }

  async function command(action, message, videoUrl) {
    try {
      const result = await chrome.runtime.sendMessage(videoUrl ? { action, videoUrl } : { action });
      status.textContent = result.success ? result.message || message : result.error;
    } catch {
      status.textContent = 'Could not complete the request. Reopen the popup and try again.';
    }
  }

  function renderQueue(queue = []) {
    const list = el('queueList');
    const focused = [...list.children].findIndex(row => row.contains(document.activeElement));
    el('queueSection').hidden = !queue.length;
    el('queueSend').textContent = `Send ${queue.length} video${queue.length === 1 ? '' : 's'}`;
    list.replaceChildren();
    for (const item of queue) {
      const row = document.createElement('li');
      const title = document.createElement('span');
      title.textContent = title.title = item.title?.trim() || 'YouTube video';
      const remove = document.createElement('button');
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Remove ' + title.textContent);
      remove.addEventListener('click', () => command('queueRemove', 'Video removed', item.url));
      row.append(title, remove);
      list.append(row);
    }
    if (focused >= 0) {
      const next = list.children[Math.min(focused, queue.length - 1)];
      (next?.lastElementChild || el('settings')).focus();
    }
  }

  el('queueSend').addEventListener('click', async () => {
    status.textContent = 'Sending queue…';
    el('queueSend').disabled = el('queueClear').disabled = true;
    await command('queueSend', 'Queue sent');
    el('queueSend').disabled = el('queueClear').disabled = false;
  });
  el('queueClear').addEventListener('click', () => command('queueClear', 'Queue cleared'));
  el('openRoom').addEventListener('click', () => command('goToRoom', 'Room opened'));
  el('copyLink').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText('https://w2g.tv/?r=' + settings.roomKey);
      status.textContent = 'Copied';
    } catch {
      status.textContent = 'Could not copy the link.';
    }
  });

  function mask(hidden) {
    key.type = hidden ? 'password' : 'text';
    el('toggleApiKey').textContent = hidden ? 'Show key' : 'Hide key';
  }

  function showForm(setup) {
    el('mainView').hidden = true;
    el('settingsForm').hidden = false;
    el('advanced').hidden = el('back').hidden = setup;
    el('formTitle').textContent = !setup ? 'Settings' : settings.apiKey ? 'W2G rejected your API key' : 'W2G API key';
    status.textContent = '';
    key.required = setup && !settings.apiKey;
    key.value = settings.apiKey || '';
    mask(true);
    room.value = settings.roomKey || '';
    roomEdited = false;
    el('autoSync').checked = settings.autoSync !== false;
    el('quickJoin').checked = !!settings.quickJoin;
  }

  function showMain() {
    el('settingsForm').hidden = true;
    el('mainView').hidden = false;
    status.textContent = '';
    mask(true);
  }

  el('settings').addEventListener('click', () => {
    showForm(false);
    key.focus();
  });
  el('back').addEventListener('click', () => {
    showMain();
    el('settings').focus();
  });
  el('toggleApiKey').addEventListener('click', () => mask(key.type !== 'password'));
  el('shortcutsLink').addEventListener('click', e => {
    e.preventDefault();
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  });
  for (const id of ['autoSync', 'quickJoin']) {
    el(id).addEventListener('change', async () => {
      try {
        await chrome.storage.sync.set({ [id]: el(id).checked });
        status.textContent = 'Settings saved';
      } catch {
        status.textContent = 'Could not save settings.';
      }
    });
  }
  room.addEventListener('input', () => { roomEdited = true; });
  el('settingsForm').addEventListener('submit', async e => {
    e.preventDefault();
    const values = { apiKey: key.value.trim() };
    if (roomEdited) values.roomKey = room.value.trim();
    try {
      await chrome.storage.sync.set(values);
      await chrome.storage.sync.remove(['apiKeyValid', 'apiKeyValidFor']);
      await load(true);
      status.textContent = values.apiKey ? 'Settings saved' : 'API key cleared';
      (values.apiKey ? el('heading') : key).focus();
    } catch {
      status.textContent = 'Could not save settings.';
    }
  });

  // Ignore reads overtaken by another storage change. Keep unsaved form edits.
  async function load(selectView) {
    const current = ++revision;
    const [sync, local, validity] = await Promise.all([
      chrome.storage.sync.get(['apiKey', 'roomKey', 'autoSync', 'quickJoin', 'recentRooms']),
      chrome.storage.local.get(['queue', 'roomNotes']),
      chrome.runtime.sendMessage({ action: 'checkApiKeyValid' })
    ]);
    if (current !== revision) return;
    const keyChanged = settings?.apiKey !== sync.apiKey;
    settings = sync;
    notes = local.roomNotes || {};
    renderRooms();
    renderQueue(local.queue);
    if (!settings.apiKey || validity?.valid === false) showForm(true);
    else if (selectView || keyChanged || !el('settingsForm').hidden && el('advanced').hidden) showMain();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session') return;
    if (!settings || changes.apiKey || changes.apiKeyValid || changes.apiKeyValidFor) return load(false);
    if (changes.queue) renderQueue(changes.queue.newValue);
    if (changes.roomNotes) notes = changes.roomNotes.newValue || {};
    for (const id of ['roomKey', 'recentRooms', 'autoSync', 'quickJoin']) {
      if (changes[id]) settings[id] = changes[id].newValue;
    }
    if (changes.roomKey && !roomEdited) room.value = settings.roomKey || '';
    if (changes.roomKey || changes.recentRooms || changes.roomNotes) renderRooms();
  });
  await load(true);
});
