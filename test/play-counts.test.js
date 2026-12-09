import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPlayCounts } from '../src/ui/play-counts.js';

function browser({ search = '', hostname = 'ggrocco.github.io', pathname = '/age_of_knockout/',
  measurementId = 'G-TEST123456', storage = new Map([['play-counts-consent', 'granted']]),
  webdriver = false, storageBlocked = false } = {}) {
  const scripts = [], listeners = new Map();
  const dialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; },
    addEventListener: (type, fn) => listeners.set(`dialog:${type}`, fn) };
  const button = name => ({ addEventListener: (type, fn) => listeners.set(`${name}:${type}`, fn) });
  const win = {
    addEventListener: (type, fn) => listeners.set(`window:${type}`, fn),
    location: { origin: 'https://ggrocco.github.io', search, hostname, pathname }, navigator: { webdriver },
    localStorage: {
      getItem: key => { if (storageBlocked) throw Error('Storage blocked'); return storage.get(key) ?? null; },
      setItem: (key, value) => { if (storageBlocked) throw Error('Storage blocked'); storage.set(key, value); },
      removeItem: key => { if (storageBlocked) throw Error('Storage blocked'); storage.delete(key); },
    },
    document: {
      cookie: '', referrer: 'https://example.com/games?private=value#fragment',
      querySelector: () => ({ content: measurementId }),
      getElementById: id => id === 'stats-consent' ? dialog : button(id),
      createElement: () => ({}), head: { append: script => scripts.push(script) },
    },
  };
  const counts = createPlayCounts({ win });
  const commands = () => (win.dataLayer ?? []).map(args => [...args]);
  const events = () => commands().filter(args => args[0] === 'event').map(args => args[1]);
  const click = name => listeners.get(`${name}:click`)();
  const storageChange = (key, newValue) => listeners.get('window:storage')({ key, newValue });
  return { win, counts, scripts, dialog, commands, events, click, storageChange };
}

test('initializes GA4 once with safe URLs and advertising disabled; queues early events', () => {
  const b = browser({ search: '?seed=123&speed=8' });
  assert.equal(b.scripts[0].src, 'https://www.googletagmanager.com/gtag/js?id=G-TEST123456');
  const config = b.commands().find(args => args[0] === 'config')[2];
  assert.equal(config.page_location, 'https://ggrocco.github.io/age_of_knockout/');
  assert.equal(config.page_referrer, 'https://example.com/games');
  assert.equal(config.allow_google_signals, false);
  assert.equal(config.allow_ad_personalization_signals, false);
  assert.equal(b.commands()[0][2].ad_storage, 'denied');
  b.counts.startMatch();
  assert.deepEqual(b.events(), ['match_started']);
  b.counts.openSettings();
  b.click('stats-allow');
  assert.equal(b.scripts.length, 1);
});

test('counts each human match and five-minute milestone once, with a fresh clock per match', () => {
  const b = browser();
  const first = b.counts.startMatch();
  first.tick(299);
  assert.deepEqual(b.events(), ['match_started']);
  first.tick(1);
  first.tick(300);
  first.finish();
  first.finish();
  first.tick(300);
  const second = b.counts.startMatch();
  second.tick(1);
  second.finish();
  assert.deepEqual(b.events(), ['match_started', 'match_five_minutes', 'match_finished', 'match_started', 'match_finished']);
});

test('does not load tracking or ask consent locally, without a valid ID, or for bot runs', () => {
  for (const options of [{ hostname: 'localhost' }, { hostname: '127.0.0.1' }, { hostname: 'preview.example.com' },
    { pathname: '/another-game/' }, { measurementId: '' }, { measurementId: 'GTM-ABC123' }, { webdriver: true },
    { search: '?autoplay=1' }, { search: '?autotour=1' }, { search: '?watch=1' }]) {
    const b = browser(options);
    const match = b.counts.startMatch();
    match.tick(300);
    match.finish();
    assert.equal(b.scripts.length, 0, JSON.stringify(options));
    assert.equal(b.dialog.open, false);
    assert.deepEqual(b.events(), []);
  }
});

test('loads nothing before consent, never replays earlier gameplay, and saves either choice', () => {
  const storage = new Map();
  const b = browser({ storage });
  assert.equal(b.counts.settingsOpen, true);
  assert.equal(b.scripts.length, 0);
  const early = b.counts.startMatch();
  early.tick(300);
  early.finish();
  b.click('stats-allow');
  assert.equal(b.dialog.open, false);
  assert.equal(b.scripts.length, 1);
  assert.deepEqual(b.events(), []);
  const match = b.counts.startMatch();
  match.finish();
  assert.equal(browser({ storage }).scripts.length, 1);
  b.counts.openSettings();
  b.win.document.cookie = 'aok_ga=123';
  b.click('stats-decline');
  assert.equal(b.win['ga-disable-G-TEST123456'], true);
  assert.match(b.win.document.cookie, /Max-Age=0/);
  assert.equal(browser({ storage }).scripts.length, 0);
  assert.equal(browser({ storage }).dialog.open, false);
  b.counts.startMatch().finish();
  assert.deepEqual(b.events(), ['match_started', 'match_finished']);
});

test('a match already in progress starts counting only after consent, without earlier play time', () => {
  const b = browser({ storage: new Map() });
  const match = b.counts.startMatch();
  match.tick(299);
  b.click('stats-allow');
  match.tick(1);
  assert.deepEqual(b.events(), ['match_started']);
  match.tick(299);
  assert.deepEqual(b.events(), ['match_started', 'match_five_minutes']);
});

test('consent changes and clearing storage stop collection in already-open tabs without echo writes', () => {
  const storage = new Map([['play-counts-consent', 'granted']]);
  const first = browser({ storage }), other = browser({ storage });
  first.click('stats-decline');
  other.storageChange('play-counts-consent', 'denied');
  other.counts.startMatch().finish();
  assert.deepEqual(other.events(), []);
  assert.equal(other.win['ga-disable-G-TEST123456'], true);
  first.click('stats-allow');
  other.storageChange('play-counts-consent', 'granted');
  other.counts.startMatch().finish();
  assert.deepEqual(other.events(), ['match_started', 'match_finished']);
  assert.equal(other.scripts.length, 1);
  storage.clear();
  other.storageChange(null, null);
  other.counts.startMatch().finish();
  assert.deepEqual(other.events(), ['match_started', 'match_finished']);
  assert.equal(storage.size, 0);
});

test('withdrawing consent still closes the dialog when cookie access is blocked', () => {
  const b = browser();
  b.counts.openSettings();
  Object.defineProperty(b.win.document, 'cookie', { get() { throw Error('Cookies blocked'); } });
  assert.doesNotThrow(() => b.click('stats-decline'));
  assert.equal(b.dialog.open, false);
  assert.equal(b.win['ga-disable-G-TEST123456'], true);
  b.counts.startMatch().finish();
  assert.deepEqual(b.events(), []);
});

test('owner opt-out persists across visits and reverses independently of player consent', () => {
  const storage = new Map([['play-counts-consent', 'granted']]);
  assert.equal(browser({ search: '?stats=off', storage }).scripts.length, 0);
  assert.equal(browser({ storage }).scripts.length, 0);
  assert.equal(browser({ search: '?stats=on', storage }).scripts.length, 1);
  assert.equal(browser({ search: '?stats=off', storageBlocked: true }).scripts.length, 0);
  const blocked = browser({ storageBlocked: true });
  assert.equal(blocked.scripts.length, 0);
  assert.doesNotThrow(() => blocked.click('stats-allow'));
  assert.equal(blocked.scripts.length, 1);
});

test('autoplay matches and invalid elapsed time never count as human play', () => {
  const b = browser();
  const bot = b.counts.startMatch({ autoplay: true });
  bot.tick(300);
  bot.finish();
  const human = b.counts.startMatch();
  for (const seconds of [NaN, Infinity, -300, 0]) human.tick(seconds);
  human.tick(299);
  assert.deepEqual(b.events(), ['match_started']);
  human.tick(1);
  assert.equal(b.events().at(-1), 'match_five_minutes');
});

test('failed loads and throwing analytics never interrupt gameplay', () => {
  const b = browser();
  const early = b.counts.startMatch();
  b.scripts[0].onerror();
  assert.doesNotThrow(() => { early.tick(300); early.finish(); b.counts.startMatch().finish(); });
  assert.deepEqual(b.events(), []);
  const broken = browser();
  broken.win.gtag = () => { throw Error('Analytics unavailable'); };
  assert.doesNotThrow(() => {
    const match = broken.counts.startMatch();
    match.tick(300);
    match.finish();
  });
});
