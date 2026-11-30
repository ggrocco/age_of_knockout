// ?watch=1: bots play every side and you only watch: no fog, every unit and building shown, no commands. The top bar
// names who plays each side (the learned opponent or the scripted bot, and its tier) and the result card is told from
// neither side. DOM-free, so test/watch.test.js checks the wording headlessly.
import { TEAMS, teamHex } from '../data/teams.js';
import { ageLabel, ageTitle } from '../data/ages.js';

const TIER = { relaxed: 'Relaxed', easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const tierName = tier => TIER[tier] ?? tier;
const percent = share => Math.round(share * 100);

// One entry per bot: its side, whether a learned policy drives it, its tier and its pacer (null when unpaced).
export const watchSides = bots => bots.map(bot =>
  ({ pid: bot.pid, learned: !!bot.policy, tier: bot.difficulty, pacer: bot.pacer ?? null }))
  .sort((a, b) => a.pid - b.pid);

// "Neural net Hard" / "Scripted bot Hard"; short: "Net Hard" / "Script Hard" for the phone header.
export const sideName = (side, short = false) =>
  `${side.learned ? (short ? 'Net' : 'Neural net') : (short ? 'Script' : 'Scripted bot')} ${tierName(side.tier)}`;

// A paced side's strength, as the share of its rival's that its pacer is holding (see src/ai/learned/pacer.js).
export const strengthText = (side, short = false) => side.pacer
  ? `${percent(side.pacer.ratio)}%${short ? '' : ` of ${TEAMS[side.pacer.rival].name}`}` : '';

// The top bar's side chips: team swatch and name, who plays it, then its Age, population and (paced) strength.
// short (the phone header): short names, and with more than two sides only the team and its Age, since four full
// chips do not fit (lineupText then names who plays, and the Kingdom standings panel the rest).
export function watchSidesHtml(game, sides, short = false) {
  const tight = short && sides.length > 2;
  return sides.map(side => {
    const player = game.players[side.pid], team = TEAMS[side.pid].name, age = short ? ageLabel(player.age) : ageTitle(player.age);
    const facts = player.defeated ? ['Fallen']
      : [age, !tight && `${player.pop}/${player.popCap}`, !tight && strengthText(side, short)].filter(Boolean);
    const title = `${team}: ${sideName(side)}${side.pacer ? `, ${strengthText(side)}'s strength` : ''}`;
    return `<span class="watch-side${player.defeated ? ' fallen' : ''}" data-team-id="${side.pid}" title="${title}">`
      + `<i style="background:${teamHex(side.pid)}"></i><b>${team}</b>${tight ? '' : `<span>${sideName(side, short)}</span>`}`
      + `<small>${facts.join(' · ')}</small></span>`;
  }).join('');
}

// Who plays, grouped: "Scripted bot Hard vs 3 Neural net Medium" (short names with short).
export function lineupText(sides, short = false) {
  const groups = new Map();
  for (const side of sides) {
    const name = sideName(side, short);
    groups.set(name, (groups.get(name) ?? 0) + 1);
  }
  return [...groups].map(([name, count]) => count > 1 ? `${count} ${name}` : name).join(' vs ');
}

// How the match ended, told from neither side: { title, reason, lineup }. Reasons not listed here are already neutral and
// come from `fallback(reason)`.
const REASON = {
  resigned: (winner, loser) => `${loser} resigned.`,
  conquest: (winner, loser) => `Every ${loser} unit and building was destroyed.`,
  regicide: (winner, loser) => `${winner} slew the ${loser} King.`,
  wonder: winner => `The ${winner} Wonder stood for three minutes.`,
  relics: winner => `${winner} held all the relics.`,
};
export function watchResult(result, sides, fallback = reason => reason) {
  const lineup = sides.map(side => `${TEAMS[side.pid].name}: ${sideName(side)}`).join(' &middot; ');
  if (result.winner == null) return { title: 'Draw', reason: fallback(result.reason), lineup };
  const winner = TEAMS[result.winner].name, loserId = sides.find(side => side.pid !== result.winner)?.pid;
  const loser = loserId == null ? 'The enemy' : TEAMS[loserId].name;
  return { title: `${winner} wins`, reason: REASON[result.reason]?.(winner, loser) ?? fallback(result.reason), lineup };
}
