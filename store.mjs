/**
 * Bmax 2.0 — dados internos: ranking de pontos e contadores diários por usuário.
 *
 * Tudo fica em um arquivo JSON local (dados/ranking.json). A gravação é atômica
 * (arquivo temporário + rename) e agrupada, para não travar o bot nem corromper
 * o arquivo se o PC desligar no meio. Sem `dir`, funciona só em memória.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const LEVELS = [
  { min: 0, title: 'Novato' },
  { min: 50, title: 'Figurinheiro' },
  { min: 150, title: 'Animado' },
  { min: 350, title: 'Craque' },
  { min: 700, title: 'Veterano' },
  { min: 1200, title: 'Mestre' },
  { min: 2000, title: 'Elite' },
  { min: 3200, title: 'Lenda' },
  { min: 5000, title: 'Mito' },
];

export function levelFor(points) {
  const value = Math.max(0, Number(points) || 0);
  let index = 0;
  for (let i = 0; i < LEVELS.length; i++) if (value >= LEVELS[i].min) index = i;
  const next = LEVELS[index + 1] || null;
  return {
    level: index + 1,
    title: LEVELS[index].title,
    nextAt: next ? next.min : null,
    missing: next ? next.min - value : 0,
  };
}

export function dayKey(ms, timezone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

export function msUntilMidnight(ms, timezone) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(ms));
    const get = type => Number(parts.find(part => part.type === type)?.value || 0);
    const elapsed = get('hour') * 3600 + get('minute') * 60 + get('second');
    return Math.max(1000, (86400 - elapsed) * 1000);
  } catch {
    return 3_600_000;
  }
}

export function formatDuration(ms) {
  const minutes = Math.max(0, Math.round(Number(ms) / 60000));
  if (minutes < 1) return 'menos de 1 min';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours}h ${rest}min` : `${hours}h`;
}

function emptyData() {
  return { version: 1, users: {}, groups: {}, daily: {} };
}

export function createDataStore({
  dir = null,
  fileName = 'ranking.json',
  getTimezone = () => 'America/Sao_Paulo',
  now = () => Date.now(),
} = {}) {
  // A pasta é escolhida em tempo de execução; o comentário evita que o empacotador do painel online rastreie o projeto inteiro.
  const file = dir ? join(/* turbopackIgnore: true */ dir, fileName) : null;
  let data = emptyData();
  let loaded = !file;
  let loading = null;
  let saveTimer = null;
  let writing = Promise.resolve();

  async function ready() {
    if (loaded) return;
    if (!loading) {
      loading = (async () => {
        try {
          const parsed = JSON.parse(await readFile(file, 'utf8'));
          if (parsed && typeof parsed === 'object') {
            data = {
              version: 1,
              users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
              groups: parsed.groups && typeof parsed.groups === 'object' ? parsed.groups : {},
              daily: parsed.daily && typeof parsed.daily === 'object' ? parsed.daily : {},
            };
          }
        } catch (error) {
          // Arquivo ilegível: preserva uma cópia para não perder o ranking e recomeça limpo.
          if (error?.code !== 'ENOENT') {
            try { await rename(file, `${file}.corrompido-${Date.now()}`); } catch {}
          }
        }
        loaded = true;
      })();
    }
    return loading;
  }

  function scheduleSave() {
    if (!file || saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; void flush(); }, 700);
    if (saveTimer.unref) saveTimer.unref();
  }

  async function flush() {
    if (!file || !loaded) return;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    const snapshot = JSON.stringify(data);
    writing = writing.catch(() => {}).then(async () => {
      await mkdir(dir, { recursive: true });
      const tmp = `${file}.tmp`;
      await writeFile(tmp, snapshot, 'utf8');
      await rename(tmp, file);
    });
    return writing.catch(() => {});
  }

  function today() {
    return dayKey(now(), getTimezone() || 'America/Sao_Paulo');
  }

  function dailyEntry(id) {
    const key = today();
    if (!data.daily[key]) {
      // Só o dia atual interessa: descarta os anteriores para o arquivo não crescer.
      data.daily = { [key]: {} };
    }
    if (!data.daily[key][id]) data.daily[key][id] = {};
    return data.daily[key][id];
  }

  function touchUser(id, name) {
    const stamp = now();
    let user = data.users[id];
    if (!user) {
      user = { name: name || 'Jogador', points: 0, stickers: 0, downloads: 0, gamesWon: 0, gamesPlayed: 0, firstAt: stamp, lastAt: stamp };
      data.users[id] = user;
    }
    if (name && name !== user.name) user.name = name;
    user.lastAt = stamp;
    return user;
  }

  function addPoints(id, { name, points = 0, groupId = null, groupName = null, kind = 'media', stat = null, dailyCap = 0 } = {}) {
    const user = touchUser(id, name);
    const day = dailyEntry(id);
    const firstToday = !day.scored;
    let awarded = Math.max(0, Math.round(Number(points) || 0));
    let capped = false;
    let capNotice = false;

    if (kind === 'media' && dailyCap > 0) {
      const room = Math.max(0, dailyCap - (day.mediaPoints || 0));
      if (awarded > room) {
        awarded = room;
        capped = true;
        if (!day.capNotified) { day.capNotified = true; capNotice = true; }
      }
      day.mediaPoints = (day.mediaPoints || 0) + awarded;
    }

    const before = levelFor(user.points);
    user.points += awarded;
    if (stat) user[stat] = (user[stat] || 0) + 1;
    if (awarded > 0) day.scored = true;

    if (groupId) {
      if (!data.groups[groupId]) data.groups[groupId] = { name: groupName || null, members: {} };
      const group = data.groups[groupId];
      if (groupName) group.name = groupName;
      group.members[id] = (group.members[id] || 0) + awarded;
    }

    const after = levelFor(user.points);
    scheduleSave();
    return {
      awarded,
      total: user.points,
      level: after.level,
      title: after.title,
      leveledUp: after.level > before.level,
      firstToday: firstToday && awarded > 0,
      capped,
      capNotice,
    };
  }

  function recordStat(id, stat, name) {
    const user = touchUser(id, name);
    user[stat] = (user[stat] || 0) + 1;
    scheduleSave();
  }

  function usage(id, kind) {
    return Number(data.daily[today()]?.[id]?.[kind] || 0);
  }

  function consume(id, kind, amount = 1) {
    const day = dailyEntry(id);
    day[kind] = Number(day[kind] || 0) + amount;
    scheduleSave();
    return day[kind];
  }

  /** Devolve true só na primeira vez do dia — para avisos que não devem se repetir. */
  function flagOnce(id, flag) {
    const day = dailyEntry(id);
    const key = 'flag_' + flag;
    if (day[key]) return false;
    day[key] = true;
    scheduleSave();
    return true;
  }

  function sortedRows(groupId) {
    let rows;
    if (groupId) {
      const members = data.groups[groupId]?.members || {};
      rows = Object.entries(members).map(([id, points]) => ({ id, points, user: data.users[id] }));
    } else {
      rows = Object.entries(data.users).map(([id, user]) => ({ id, points: user.points, user }));
    }
    return rows
      .filter(row => row.user && row.points > 0)
      .sort((a, b) => b.points - a.points || (a.user.firstAt || 0) - (b.user.firstAt || 0));
  }

  function describe(row, index) {
    const info = levelFor(row.user.points);
    return {
      position: index + 1,
      id: row.id,
      name: row.user.name,
      points: row.points,
      total: row.user.points,
      level: info.level,
      title: info.title,
      missing: info.missing,
      stickers: row.user.stickers || 0,
      downloads: row.user.downloads || 0,
      gamesWon: row.user.gamesWon || 0,
      gamesPlayed: row.user.gamesPlayed || 0,
      lastAt: row.user.lastAt || null,
    };
  }

  function leaderboard({ groupId = null, limit = 10 } = {}) {
    return sortedRows(groupId).slice(0, Math.max(1, limit)).map(describe);
  }

  function position(id, groupId = null) {
    const rows = sortedRows(groupId);
    const index = rows.findIndex(row => row.id === id);
    return index < 0 ? null : describe(rows[index], index);
  }

  function profile(id) {
    const user = data.users[id];
    if (!user) return null;
    const info = levelFor(user.points);
    const place = position(id);
    return {
      id,
      name: user.name,
      points: user.points,
      level: info.level,
      title: info.title,
      missing: info.missing,
      nextAt: info.nextAt,
      position: place ? place.position : null,
      stickers: user.stickers || 0,
      downloads: user.downloads || 0,
      gamesWon: user.gamesWon || 0,
      gamesPlayed: user.gamesPlayed || 0,
    };
  }

  function summary() {
    const users = Object.values(data.users);
    const todayUsage = Object.values(data.daily[today()] || {});
    return {
      players: users.filter(user => user.points > 0).length,
      known: users.length,
      points: users.reduce((sum, user) => sum + (user.points || 0), 0),
      stickers: users.reduce((sum, user) => sum + (user.stickers || 0), 0),
      downloads: users.reduce((sum, user) => sum + (user.downloads || 0), 0),
      gamesWon: users.reduce((sum, user) => sum + (user.gamesWon || 0), 0),
      aiToday: todayUsage.reduce((sum, entry) => sum + Number(entry.ai || 0), 0),
      visionToday: todayUsage.reduce((sum, entry) => sum + Number(entry.vision || 0), 0),
      resetInMs: msUntilReset(),
    };
  }

  function msUntilReset() {
    return msUntilMidnight(now(), getTimezone() || 'America/Sao_Paulo');
  }

  function adjust(id, delta) {
    const user = data.users[id];
    if (!user) return null;
    user.points = Math.max(0, Math.round(user.points + Number(delta || 0)));
    scheduleSave();
    return user.points;
  }

  function remove(id) {
    if (!data.users[id]) return false;
    delete data.users[id];
    for (const group of Object.values(data.groups)) delete group.members?.[id];
    scheduleSave();
    return true;
  }

  function reset() {
    data = emptyData();
    scheduleSave();
  }

  return {
    ready, flush, addPoints, recordStat, usage, consume, flagOnce,
    leaderboard, position, profile, summary, msUntilReset, adjust, remove, reset,
  };
}
