// Bmax 2.0 — jogos com dificuldade (fácil, médio, difícil) que valem pontos no !rank.
// Um jogo por conversa; qualquer pessoa da conversa pode responder.
import { POINTS } from './store.mjs';

export const DIFFICULTIES = {
  facil: { label: 'Fácil', emoji: '🟢' },
  medio: { label: 'Médio', emoji: '🟡' },
  dificil: { label: 'Difícil', emoji: '🔴' },
};

const WORDS = {
  facil: ['gato', 'bola', 'casa', 'pato', 'sapo', 'leite', 'praia', 'livro', 'fruta', 'verde', 'pizza', 'festa', 'carro', 'sorvete', 'janela'],
  medio: ['abacaxi', 'girafa', 'cachorro', 'teclado', 'mochila', 'tomate', 'futebol', 'planeta', 'chocolate', 'guitarra', 'escola', 'camisa', 'montanha', 'pipoca'],
  dificil: ['paralelepipedo', 'otorrinolaringologista', 'hipopotamo', 'computador', 'refrigerante', 'helicoptero', 'astronauta', 'dinossauro', 'arquitetura', 'bicicleta', 'telescopio', 'ornitorrinco', 'liquidificador'],
};

const TIMING = {
  quiz: { facil: 30, medio: 25, dificil: 20 },
  adivinha: { facil: 60, medio: 90, dificil: 120 },
  embaralha: { facil: 45, medio: 40, dificil: 35 },
};

export function parseDifficulty(raw) {
  const t = String(raw || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  if (/^(f|facil|easy|1)$/.test(t)) return 'facil';
  if (/^(m|medio|normal|2)$/.test(t)) return 'medio';
  if (/^(d|dificil|hard|3)$/.test(t)) return 'dificil';
  return null;
}

function rand(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function normalizeWord(v) {
  return String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '');
}

function shuffleWord(word) {
  const letters = word.split('');
  for (let tries = 0; tries < 8; tries += 1) {
    for (let i = letters.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [letters[i], letters[j]] = [letters[j], letters[i]];
    }
    if (letters.join('') !== word) break;
  }
  return letters.join('').toUpperCase().split('').join(' ');
}

function makeQuiz(diff) {
  if (diff === 'facil') {
    const a = rand(2, 20); const b = rand(2, 20);
    return Math.random() < 0.5 ? { q: `${a} + ${b}`, answer: a + b } : { q: `${Math.max(a, b)} - ${Math.min(a, b)}`, answer: Math.abs(a - b) };
  }
  if (diff === 'medio') {
    const kind = rand(0, 2);
    if (kind === 0) { const a = rand(3, 12); const b = rand(3, 12); return { q: `${a} × ${b}`, answer: a * b }; }
    if (kind === 1) { const a = rand(40, 200); const b = rand(20, 150); return { q: `${a} + ${b}`, answer: a + b }; }
    const b = rand(2, 9); const ans = rand(3, 15); return { q: `${b * ans} ÷ ${b}`, answer: ans };
  }
  const kind = rand(0, 2);
  if (kind === 0) { const a = rand(11, 25); const b = rand(6, 19); const c = rand(10, 99); return { q: `${a} × ${b} + ${c}`, answer: a * b + c }; }
  if (kind === 1) { const a = rand(12, 30); return { q: `${a}²`, answer: a * a }; }
  const a = rand(100, 500); const b = rand(3, 9); const c = rand(20, 90); return { q: `(${a} - ${c}) × ${b}`, answer: (a - c) * b };
}

export function gamesMenu(prefix) {
  return `🎮 *JOGOS DO BMAX* — valem pontos no ${prefix}rank!\n\n` +
    `🧮 *${prefix}quiz* [facil|medio|dificil] — conta rápida contra o tempo\n` +
    `🔢 *${prefix}adivinha* [facil|medio|dificil] — descubra o número secreto\n` +
    `🔤 *${prefix}embaralha* [facil|medio|dificil] — desembaralhe a palavra\n` +
    `🏳️ *${prefix}desistir* — encerra o jogo atual\n` +
    `🏆 *${prefix}rank* — ranking · *${prefix}pontos* — seus pontos\n\n` +
    `*Prêmios:* 🟢 Fácil +${POINTS.game.facil} · 🟡 Médio +${POINTS.game.medio} · 🔴 Difícil +${POINTS.game.dificil}\n` +
    `Responda digitando a resposta (ou *${prefix}r resposta*). Quem acertar primeiro leva!`;
}

/**
 * @param {{ send: (jid: string, text: string) => Promise<unknown>, onWin: (info: object) => {total:number, added:number} | undefined, log?: (lvl: string, text: string) => void }} deps
 */
export function createGameManager({ send, onWin, log = () => {} }) {
  const active = new Map();

  function clear(jid) {
    const g = active.get(jid);
    if (g) {
      clearTimeout(g.timer);
      clearTimeout(g.hintTimer);
      active.delete(jid);
    }
    return g;
  }

  function start(jid, type, diff, { prefix = '!' } = {}) {
    if (active.has(jid)) {
      const g = active.get(jid);
      const left = Math.max(1, Math.ceil((g.endsAt - Date.now()) / 1000));
      return `⚠️ Já tem um jogo de *${g.title}* rolando aqui (${left}s restantes).\nResponda ou use *${prefix}desistir*.`;
    }
    const d = DIFFICULTIES[diff];
    const seconds = TIMING[type][diff];
    const game = { type, diff, startedAt: Date.now(), endsAt: Date.now() + seconds * 1000, attempts: 0, prefix };
    let intro = '';
    if (type === 'quiz') {
      const { q, answer } = makeQuiz(diff);
      Object.assign(game, { title: 'Quiz de matemática', answer, question: q });
      intro = `🧮 *QUIZ ${d.emoji} ${d.label.toUpperCase()}*\n\nQuanto é *${q}* ?\n\n⏱️ ${seconds}s · prêmio +${POINTS.game[diff]} pts`;
    } else if (type === 'adivinha') {
      const max = diff === 'facil' ? 20 : diff === 'medio' ? 100 : 500;
      const maxAttempts = diff === 'facil' ? 6 : diff === 'medio' ? 8 : 10;
      Object.assign(game, { title: 'Adivinha o número', answer: rand(1, max), max, maxAttempts });
      intro = `🔢 *ADIVINHA ${d.emoji} ${d.label.toUpperCase()}*\n\nPensei em um número de *1 a ${max}*.\nVocês têm *${maxAttempts} tentativas* e ${seconds}s!\n\nPrêmio +${POINTS.game[diff]} pts`;
    } else {
      const word = WORDS[diff][rand(0, WORDS[diff].length - 1)];
      Object.assign(game, { title: 'Palavra embaralhada', answer: word, scrambled: shuffleWord(word) });
      intro = `🔤 *EMBARALHA ${d.emoji} ${d.label.toUpperCase()}*\n\nDesembaralhe: *${game.scrambled}*\n_(${word.length} letras)_\n\n⏱️ ${seconds}s · prêmio +${POINTS.game[diff]} pts`;
      game.hintTimer = setTimeout(() => {
        if (active.get(jid) !== game) return;
        const hint = word.slice(0, Math.max(1, Math.floor(word.length / 3))).toUpperCase();
        void send(jid, `💡 Dica: começa com *${hint}…*`).catch(() => {});
      }, Math.floor(seconds * 500));
    }
    game.timer = setTimeout(() => {
      if (active.get(jid) !== game) return;
      clear(jid);
      log('INFO', `Jogo ${game.title} encerrado por tempo.`);
      void send(jid, `⏰ *Tempo esgotado!*\nA resposta era *${String(game.answer).toUpperCase()}*.\nJogue de novo: *${prefix}${type} ${diff}*`).catch(() => {});
    }, seconds * 1000);
    active.set(jid, game);
    log('INFO', `Jogo ${game.title} (${d.label}) iniciado.`);
    return intro;
  }

  function stop(jid, prefix = '!') {
    const g = clear(jid);
    if (!g) return `Nenhum jogo ativo agora. Veja os jogos em *${prefix}jogo*.`;
    return `🏳️ Jogo encerrado. A resposta era *${String(g.answer).toUpperCase()}*.`;
  }

  /** Retorna o texto de resposta se a mensagem foi uma tentativa; null caso contrário. */
  function handleAnswer({ jid, sender, name, text }) {
    const g = active.get(jid);
    if (!g) return null;
    const raw = String(text || '').trim();
    if (!raw || raw.length > 40) return null;

    if (g.type === 'quiz' || g.type === 'adivinha') {
      if (!/^-?\d{1,6}$/.test(raw.replace(/\s/g, ''))) return null;
      const n = Number(raw.replace(/\s/g, ''));
      g.attempts += 1;
      if (n === g.answer) return win(jid, g, sender, name);
      if (g.type === 'quiz') return null; // silêncio para não poluir o grupo
      if (g.attempts >= g.maxAttempts) {
        clear(jid);
        return `💥 Acabaram as tentativas! O número era *${g.answer}*.\nNova rodada: *${g.prefix}adivinha ${g.diff}*`;
      }
      const left = g.maxAttempts - g.attempts;
      return `${n < g.answer ? '⬆️ É *maior* que' : '⬇️ É *menor* que'} ${n}! (${left} tentativa${left === 1 ? '' : 's'})`;
    }

    if (g.type === 'embaralha') {
      if (/\s/.test(raw) || !/^[\p{L}]+$/u.test(raw)) return null;
      g.attempts += 1;
      if (normalizeWord(raw) === normalizeWord(g.answer)) return win(jid, g, sender, name);
      return null;
    }
    return null;
  }

  function win(jid, g, sender, name) {
    clear(jid);
    const secs = ((Date.now() - g.startedAt) / 1000).toFixed(1);
    const base = POINTS.game[g.diff];
    const speedBonus = Date.now() - g.startedAt < 8000 ? Math.round(base * 0.25) : 0;
    const result = onWin?.({ jid, sender, name, diff: g.diff, points: base + speedBonus, type: g.type });
    log('OK', `${name || 'Alguém'} venceu ${g.title} (${g.diff}).`);
    return `🎉 *${name || 'Você'} acertou!* Resposta: *${String(g.answer).toUpperCase()}* em ${secs}s\n` +
      `+${base} pts${speedBonus ? ` (+${speedBonus} bônus de rapidez ⚡)` : ''}` +
      (result ? ` · total: *${result.total}* pts` : '') +
      `\n\nVer ranking: *${g.prefix}rank*`;
  }

  return {
    start, stop, handleAnswer,
    isActive: jid => active.has(jid),
    stopAll() { for (const jid of [...active.keys()]) clear(jid); },
  };
}
