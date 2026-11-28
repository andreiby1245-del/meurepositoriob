// Bmax 2.0 — armazenamento local (JSON) para rank, pontos, jogos e limite diário da IA.
// Tudo fica na pasta "dados/" ao lado do bot; nada é enviado para fora do PC.
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

export const POINTS = {
  f: 5,
  a: 7,
  fs: 8,
  fst: 8,
  b: 6,
  game: { facil: 10, medio: 20, dificil: 40 },
};

export const POINT_REASONS = {
  f: 'figurinha',
  a: 'figurinha animada',
  fs: 'figurinha com som',
  fst: 'figurinha com voz',
  b: 'download de vídeo',
  game: 'vitória em jogo',
};

export function dayKey(timezone = 'America/Sao_Paulo', date = new Date()) {
  try {
    return date.toLocaleDateString('en-CA', { timeZone: timezone });
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function normalizeUserId(jid) {
  return String(jid || '').split(':')[0].replace(/@.*$/, '') || 'desconhecido';
}

function emptyData() {
  return { version: 1, users: {}, aiUsage: { day: '', counts: {}, warned: {} } };
}

export function createStore(dir, { timezone = () => 'America/Sao_Paulo' } = {}) {
  const file = join(dir, 'rank.json');
  let data = emptyData();
  try {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      data = { ...emptyData(), ...parsed, aiUsage: { ...emptyData().aiUsage, ...(parsed.aiUsage || {}) } };
    }
  } catch {
    data = emptyData();
  }

  let saveTimer = null;
  let saving = Promise.resolve();
  function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      const snapshot = JSON.stringify(data, null, 2);
      saving = saving.then(async () => {
        const tmp = file + '.tmp';
        await writeFile(tmp, snapshot, 'utf8');
        await rename(tmp, file);
      }).catch(() => {});
    }, 400);
  }

  function user(jid, name) {
    const id = normalizeUserId(jid);
    if (!data.users[id]) {
      data.users[id] = { id, name: name || '', points: 0, stickers: 0, downloads: 0, gamesWon: 0, groups: [], updatedAt: null };
    }
    const u = data.users[id];
    if (name && typeof name === 'string') u.name = name.slice(0, 40);
    return u;
  }

  function rollAiDay() {
    const today = dayKey(timezone());
    if (data.aiUsage.day !== today) data.aiUsage = { day: today, counts: {}, warned: {} };
  }

  return {
    addPoints({ jid, name, group, points, kind }) {
      const u = user(jid, name);
      const pts = Math.max(0, Math.round(Number(points) || 0));
      u.points += pts;
      if (['f', 'a', 'fs', 'fst'].includes(kind)) u.stickers += 1;
      if (kind === 'b') u.downloads += 1;
      if (kind === 'game') u.gamesWon += 1;
      if (group && /@g\.us$/.test(group) && !u.groups.includes(group)) u.groups = [...u.groups, group].slice(-30);
      u.updatedAt = new Date().toISOString();
      scheduleSave();
      return { total: u.points, added: pts };
    },
    touch({ jid, name, group }) {
      const u = user(jid, name);
      if (group && /@g\.us$/.test(group) && !u.groups.includes(group)) {
        u.groups = [...u.groups, group].slice(-30);
        scheduleSave();
      }
      return u;
    },
    getUser(jid) {
      return data.users[normalizeUserId(jid)] || null;
    },
    ranking({ group, limit = 10 } = {}) {
      const all = Object.values(data.users)
        .filter(u => u.points > 0 && (!group || (u.groups || []).includes(group)))
        .sort((a, b) => b.points - a.points || (a.updatedAt || '').localeCompare(b.updatedAt || ''));
      return { top: all.slice(0, limit), total: all.length, all };
    },
    position(jid, group) {
      const id = normalizeUserId(jid);
      const { all } = this.ranking({ group, limit: 0 });
      const idx = all.findIndex(u => u.id === id);
      return idx < 0 ? null : idx + 1;
    },
    resetRanking() {
      data.users = {};
      scheduleSave();
    },
    aiPeek(jid, limit) {
      rollAiDay();
      const id = normalizeUserId(jid);
      const used = data.aiUsage.counts[id] || 0;
      const cap = Math.max(0, Number(limit) || 0);
      return { used, limit: cap, remaining: cap ? Math.max(0, cap - used) : Infinity, unlimited: !cap };
    },
    aiConsume(jid, limit) {
      rollAiDay();
      const id = normalizeUserId(jid);
      data.aiUsage.counts[id] = (data.aiUsage.counts[id] || 0) + 1;
      scheduleSave();
      return this.aiPeek(jid, limit);
    },
    aiShouldWarnLimit(jid) {
      rollAiDay();
      const id = normalizeUserId(jid);
      if (data.aiUsage.warned[id]) return false;
      data.aiUsage.warned[id] = true;
      scheduleSave();
      return true;
    },
    aiStats() {
      rollAiDay();
      const counts = data.aiUsage.counts;
      return { day: data.aiUsage.day, users: Object.keys(counts).length, calls: Object.values(counts).reduce((a, b) => a + b, 0) };
    },
    summary() {
      const { top, total } = this.ranking({ limit: 15 });
      return { top, total, ai: this.aiStats() };
    },
    async flush() {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
        const tmp = file + '.tmp';
        await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8').then(() => rename(tmp, file)).catch(() => {});
      }
      await saving;
    },
  };
}

export function formatRanking(store, { group, requester, name, prefix = '!', botName = 'Bmax 2.0' }) {
  const medals = ['🥇', '🥈', '🥉'];
  const { top, total } = store.ranking({ group, limit: 10 });
  const title = group ? '🏆 *RANK DO GRUPO*' : '🏆 *RANK GERAL*';
  if (!top.length) {
    return `${title}\n\nNinguém pontuou ainda! 🎯\n\nGanhe pontos:\n• Figurinhas (${prefix}f, ${prefix}fs, ${prefix}fst, ${prefix}a)\n• Downloads (${prefix}b)\n• Jogos (${prefix}jogo)`;
  }
  const lines = top.map((u, i) => {
    const label = u.name || ('+' + u.id.slice(0, 4) + '••••' + u.id.slice(-2));
    return `${medals[i] || `*${i + 1}.*`} ${label} — *${u.points}* pts  _(🖼️${u.stickers} 📥${u.downloads} 🎮${u.gamesWon})_`;
  });
  const me = requester ? store.getUser(requester) : null;
  const pos = requester ? store.position(requester, group) : null;
  const mine = me && pos
    ? `\n\n📍 ${name || 'Você'}: *${pos}º lugar* com *${me.points}* pts`
    : `\n\n📍 Você ainda não pontuou${group ? ' neste grupo' : ''}. Bora criar uma figurinha!`;
  return `${title} · ${botName}\n_${total} participante(s)_\n\n${lines.join('\n')}${mine}\n\n` +
    `💡 Pontos: figurinha +${POINTS.f} · som/voz +${POINTS.fs} · animada +${POINTS.a} · download +${POINTS.b} · jogos +${POINTS.game.facil}/${POINTS.game.medio}/${POINTS.game.dificil}` +
    (group ? `\nUse *${prefix}rank geral* para ver o rank de todos.` : '');
}
