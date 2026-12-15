import { RES_KIND } from '../sim/util.js';

// Original clips packed in cues.mp3. Each slot includes silence at both ends
// so decoder padding and small timing differences can't expose the next attack.
const offsets = {
  click: 0, villager: 1, building: 2, soldier: 3, move: 4, wood: 5, ore: 6, food: 7, water: 8,
  build: 9, attack: 10, refused: 11, queue: 12, bell: 13, alarm: 14, collapse: 15,
  trained: 16, completed: 17, advance: 18, victory: 21, defeat: 24, start: 27,
};

// Keep sustained fanfares close to the score, with headroom for overlapping orders.
const fanfares = new Set(['advance', 'victory', 'defeat']);
// Only vary unpitched hits. The other cues share the score's key.
const percussion = new Set(['click', 'move', 'wood', 'collapse']);
const labels = { music: 'Music', effects: 'Effects' };
const buttonText = (channel, on) => labels[channel] + (on ? ' on' : ' off');

export function orderCue(command, target) {
  switch (command.type) {
    case 'gather': {
      if (target.type === 'fish') return 'water';
      const kind = target.gatherType || RES_KIND[target.type];
      return kind === 'gold' || kind === 'stone' ? 'ore' : kind;
    }
    case 'construct': case 'build': case 'repair': case 'wall': return 'build';
    case 'train': case 'research': case 'age': return 'queue';
    case 'board': case 'unload': return 'water';
    case 'relic': return 'bell';
    case 'delete': return 'collapse';
    case 'move': case 'attack': return command.type;
  }
}

function enabled(channel) {
  try { return localStorage.getItem(channel) !== 'off'; } catch { return true; }
}

export function createAudio() {
  const settings = { music: enabled('music'), effects: enabled('effects') };
  const last = new Map();
  let context, clips, track, active = false, unlocked = false;
  const sources = new Set();

  // Stream the score separately so we never decode several minutes of stereo into memory.
  function syncMusic() {
    if (!active || !settings.music || document.hidden || !unlocked) {
      track?.pause();
      return;
    }
    if (!track) {
      track = new Audio(new URL('../assets/river-song.mp3', import.meta.url).href);
      track.loop = true;
    }
    if (track.paused) track.play().catch(() => {}); // retry on the next gesture
  }

  function unlock() {
    unlocked = true;
    syncMusic();
    if (!settings.effects || !window.AudioContext) return;
    if (!context) {
      try { context = new AudioContext(); } catch { return; }
      clips = fetch(new URL('../assets/cues.mp3', import.meta.url))
        .then(response => response.arrayBuffer()).then(data => context.decodeAudioData(data))
        .catch(() => null);
    }
    if (context.state !== 'running') context.resume().catch(() => {});
  }
  for (const event of ['pointerdown', 'touchend', 'keydown', 'click']) {
    document.addEventListener(event, unlock, { capture: true, passive: true });
  }

  function stopEffects() {
    for (const source of sources) source.stop();
    last.clear();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopEffects();
    syncMusic();
  });

  async function play(name, cooldown = 180) {
    if (!Object.hasOwn(offsets, name) || !clips || !settings.effects || document.hidden) return;
    const now = performance.now();
    if (now - last.get(name) < cooldown) return;
    last.set(name, now);
    const buffer = await clips;
    if (!buffer || last.get(name) !== now || document.hidden || !settings.effects) return;
    const source = context.createBufferSource(), gain = context.createGain();
    source.buffer = buffer;
    const offset = offsets[name];
    if (percussion.has(name)) source.playbackRate.value = .98 + Math.random() * .04;
    const fanfare = fanfares.has(name);
    gain.gain.value = fanfare ? .22 : .36;
    source.connect(gain).connect(context.destination);
    sources.add(source);
    source.onended = () => sources.delete(source);
    source.start(0, offset, fanfare ? 3 : name === 'start' ? 2 : 1);
  }

  function controls() {
    return '<div class="seg" role="group" aria-label="Audio">' + Object.keys(labels).map(channel => {
      const on = settings[channel];
      return `<button class="btn ${on ? 'on' : ''}" data-audio="${channel}" aria-pressed="${on}">${buttonText(channel, on)}</button>`;
    }).join('') + '</div>';
  }
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-audio]');
    if (!button) return;
    const channel = button.dataset.audio, on = !settings[channel];
    settings[channel] = on;
    try { localStorage.setItem(channel, on ? 'on' : 'off'); } catch {}
    button.classList.toggle('on', on);
    button.setAttribute('aria-pressed', on);
    button.textContent = buttonText(channel, on);
    if (!settings.effects) stopEffects();
    unlock();
    play('click');
  });

  return {
    play, controls, stopEffects,
    playing(value) {
      if (active === value) return;
      active = value;
      syncMusic();
    },
    select(entity) {
      play(entity.kind === 'building' ? 'building' : entity.naval ? 'water'
        : entity.type === 'villager' ? 'villager' : 'soldier');
    },
    // Use real time for cooldowns, even for mass training or battles at high game speed.
    notify(event, owner) {
      if (owner !== 0) return;
      // Keep the attack cue for explicit orders. A sustained fight needs just the warning horn.
      if (event === 'damage') play('alarm', 14000);
      else if (event === 'researched') play('bell', 1300);
      else play(event, 1300);
    },
  };
}
