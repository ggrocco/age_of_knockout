// Optional GA4 stats, loaded only after consent. Never import this from the sim.
// Configure the public Measurement ID in index.html's ga-measurement-id meta tag.
const DISABLED_KEY = 'play-counts-disabled';
const CONSENT_KEY = 'play-counts-consent';
const FIVE_MINUTES = 5 * 60;

export function createPlayCounts({ win = window, doc = win.document,
  measurementId = doc.querySelector('meta[name="ga-measurement-id"]')?.content ?? '' } = {}) {
  const params = new URLSearchParams(win.location.search);
  let excluded = params.get('stats') === 'off', consent = null;
  try {
    if (params.get('stats') === 'off') win.localStorage.setItem(DISABLED_KEY, '1');
    if (params.get('stats') === 'on') win.localStorage.removeItem(DISABLED_KEY);
    excluded ||= win.localStorage.getItem(DISABLED_KEY) === '1';
    consent = win.localStorage.getItem(CONSENT_KEY);
  } catch {} // Private browsing/storage restrictions must not prevent playing.
  const available = !excluded && win.location.hostname === 'ggrocco.github.io'
    && win.location.pathname.startsWith('/age_of_knockout/') && !win.navigator.webdriver
    && !['autoplay', 'autotour', 'watch'].some(key => params.get(key) === '1')
    && /^G-[A-Z0-9]+$/.test(measurementId);
  const dialog = doc.getElementById('stats-consent');
  let loaded = false, failed = false;
  const enabled = () => available && !failed && consent === 'granted';
  const tag = (...args) => {
    try { win.gtag?.(...args); } catch {} // Analytics must never break the game.
  };
  // Strip queries/fragments so seeds, URL settings and referring-page parameters aren't collected.
  let referrer = '';
  try {
    const url = new URL(doc.referrer);
    referrer = url.origin + url.pathname;
  } catch {}
  function load() {
    if (loaded || !enabled()) return;
    loaded = true;
    try {
      win.dataLayer = win.dataLayer || [];
      win.gtag = function () { win.dataLayer.push(arguments); };
      tag('consent', 'default', { analytics_storage: 'denied', ad_storage: 'denied',
        ad_user_data: 'denied', ad_personalization: 'denied' });
      tag('consent', 'update', { analytics_storage: 'granted' });
      tag('js', new Date());
      tag('config', measurementId, {
        page_location: win.location.origin + win.location.pathname, page_referrer: referrer,
        page_title: 'Age of Knockout', allow_google_signals: false, allow_ad_personalization_signals: false,
        cookie_prefix: 'aok', cookie_path: '/age_of_knockout/', cookie_domain: 'ggrocco.github.io',
      });
      const script = doc.createElement('script');
      script.async = true;
      script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;
      script.onerror = () => { failed = true; win.dataLayer.length = 0; };
      doc.head.append(script);
    } catch { failed = true; }
  }
  function choose(value, persist = true) {
    consent = value;
    try { if (persist) win.localStorage.setItem(CONSENT_KEY, value); } catch {}
    win[`ga-disable-${measurementId}`] = value !== 'granted';
    if (value === 'granted') {
      load();
      if (loaded) tag('consent', 'update', { analytics_storage: 'granted' });
    } else if (loaded) {
      tag('consent', 'update', { analytics_storage: 'denied' });
      // Delete only this game's analytics cookies, leaving other projects on the origin alone.
      try {
        for (const cookie of doc.cookie.split(';')) {
          const name = cookie.split('=')[0].trim();
          if (!/^aok_ga(?:_|$)/.test(name)) continue;
          for (const domain of ['', '; Domain=ggrocco.github.io']) {
            doc.cookie = `${name}=; Max-Age=0; Path=/age_of_knockout/${domain}`;
          }
        }
      } catch {} // Cookie restrictions must not trap the player in this dialog.
    }
    if (dialog?.open) dialog.close();
  }
  const openSettings = () => {
    if (available && dialog && !dialog.open) dialog.showModal();
  };
  if (available) {
    doc.getElementById('stats-allow')?.addEventListener('click', () => choose('granted'));
    doc.getElementById('stats-decline')?.addEventListener('click', () => choose('denied'));
    dialog?.addEventListener('cancel', () => { if (consent === null) choose('denied'); });
    // Native dialog keys must not reach gameplay shortcuts on direct-to-match links.
    for (const type of ['keydown', 'keyup']) dialog?.addEventListener(type, e => e.stopPropagation());
    win.addEventListener('storage', e => {
      if (e.key === CONSENT_KEY || e.key === null) choose(e.newValue === 'granted' ? 'granted' : 'denied', false);
    });
    if (consent === 'granted') load();
    else if (consent !== 'denied') openSettings();
  }
  const event = name => { if (enabled()) tag('event', name, { send_to: measurementId }); };
  return {
    available, openSettings,
    get settingsOpen() { return !!dialog?.open; },
    startMatch({ autoplay = false } = {}) {
      let finished = autoplay, started = false, played = 0, engaged = false;
      const begin = () => {
        if (!finished && !started && enabled()) {
          started = true;
          event('match_started');
        }
      };
      begin();
      return {
        // Seconds of visible, unpaused human play, independent of the game's speed multiplier.
        tick(seconds) {
          begin();
          if (finished || !started || !enabled() || engaged || !Number.isFinite(seconds) || seconds <= 0) return;
          played += seconds;
          if (played >= FIVE_MINUTES) {
            engaged = true;
            event('match_five_minutes');
          }
        },
        finish() {
          if (finished) return;
          finished = true;
          if (started) event('match_finished');
        },
      };
    },
  };
}
