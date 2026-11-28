/**
 * Bmax 2.0 — jogos de chat com três dificuldades.
 *
 * Motor puro (sem WhatsApp, sem disco): recebe textos, devolve textos e, quando
 * alguém vence, um `award` com os pontos. Um jogo por conversa; em grupos
 * qualquer participante pode responder e quem acerta leva os pontos.
 */

export const DIFFICULTY_LABELS = { easy: 'Fácil', medium: 'Médio', hard: 'Difícil' };
const DEFAULT_POINTS = { easy: 10, medium: 20, hard: 35 };
const LETTERS = ['A', 'B', 'C', 'D'];

export const GAME_LIST = [
  { id: 'quiz', emoji: '🧠', name: 'Quiz', description: 'Pergunta de múltipla escolha; responda com a letra.' },
  { id: 'forca', emoji: '🪢', name: 'Forca', description: 'Descubra a palavra letra por letra antes de perder as vidas.' },
  { id: 'conta', emoji: '🧮', name: 'Conta rápida', description: 'Conta de cabeça contra o relógio.' },
  { id: 'numero', emoji: '🎯', name: 'Adivinhe o número', description: 'Ache o número secreto com dicas de maior ou menor.' },
  { id: 'anagrama', emoji: '🔀', name: 'Anagrama', description: 'Desembaralhe as letras e forme a palavra.' },
];

// [pergunta, [correta, errada, errada, errada]] — as opções são embaralhadas a cada rodada.
const QUIZ = {
  easy: [
    ['Qual é a capital do Brasil?', ['Brasília', 'Rio de Janeiro', 'São Paulo', 'Salvador']],
    ['Quantos dias tem um ano bissexto?', ['366', '365', '364', '360']],
    ['Qual é o maior planeta do Sistema Solar?', ['Júpiter', 'Saturno', 'Terra', 'Netuno']],
    ['Quantas cores tem a bandeira do Brasil?', ['4', '3', '5', '2']],
    ['Qual animal é conhecido como o rei da selva?', ['Leão', 'Tigre', 'Elefante', 'Gorila']],
    ['Quanto é 7 × 8?', ['56', '54', '48', '64']],
    ['Em que continente fica o Brasil?', ['América do Sul', 'América Central', 'Europa', 'África']],
    ['Quanto é 100 ÷ 4?', ['25', '20', '40', '15']],
    ['Quantos jogadores um time de futebol tem em campo?', ['11', '10', '12', '9']],
    ['Qual é o satélite natural da Terra?', ['Lua', 'Sol', 'Marte', 'Vênus']],
    ['Qual destes animais é um mamífero?', ['Golfinho', 'Tubarão', 'Jacaré', 'Pinguim']],
    ['Que cor aparece ao misturar azul com amarelo?', ['Verde', 'Roxo', 'Laranja', 'Marrom']],
    ['Quantos meses do ano têm 31 dias?', ['7', '6', '5', '8']],
    ['Quem escreveu "Dom Casmurro"?', ['Machado de Assis', 'José de Alencar', 'Jorge Amado', 'Clarice Lispector']],
    ['Qual é o maior oceano do planeta?', ['Pacífico', 'Atlântico', 'Índico', 'Ártico']],
    ['Quantos lados tem um hexágono?', ['6', '5', '7', '8']],
    ['Que gás os humanos precisam respirar para viver?', ['Oxigênio', 'Gás carbônico', 'Nitrogênio', 'Hélio']],
    ['Em que país fica a Torre Eiffel?', ['França', 'Itália', 'Inglaterra', 'Espanha']],
  ],
  medium: [
    ['Em que ano os portugueses chegaram ao Brasil?', ['1500', '1492', '1822', '1549']],
    ['Qual é o símbolo químico do ouro?', ['Au', 'Ag', 'Ou', 'Fe']],
    ['Qual é o maior país do mundo em território?', ['Rússia', 'Canadá', 'China', 'Estados Unidos']],
    ['Quantos estados tem o Brasil, sem contar o Distrito Federal?', ['26', '27', '25', '24']],
    ['Qual planeta é conhecido como Planeta Vermelho?', ['Marte', 'Vênus', 'Júpiter', 'Mercúrio']],
    ['Quem pintou a Mona Lisa?', ['Leonardo da Vinci', 'Michelangelo', 'Van Gogh', 'Picasso']],
    ['Qual é o maior rio do mundo em volume de água?', ['Amazonas', 'Nilo', 'Mississipi', 'Yangtzé']],
    ['Em que ano foi proclamada a Independência do Brasil?', ['1822', '1889', '1808', '1500']],
    ['Quantos ossos tem o corpo humano adulto?', ['206', '198', '212', '180']],
    ['Qual é a moeda oficial do Japão?', ['Iene', 'Yuan', 'Won', 'Dólar']],
    ['Qual é o menor país do mundo?', ['Vaticano', 'Mônaco', 'Malta', 'San Marino']],
    ['Quanto é a raiz quadrada de 144?', ['12', '14', '11', '13']],
    ['Qual idioma tem mais falantes nativos no mundo?', ['Mandarim', 'Inglês', 'Espanhol', 'Hindi']],
    ['Quem foi a primeira pessoa a pisar na Lua?', ['Neil Armstrong', 'Buzz Aldrin', 'Yuri Gagarin', 'Michael Collins']],
    ['Qual é o maior órgão do corpo humano?', ['Pele', 'Fígado', 'Intestino', 'Pulmão']],
    ['Em que ano o Brasil conquistou o pentacampeonato mundial de futebol?', ['2002', '1994', '1998', '2006']],
    ['Qual é a capital da Austrália?', ['Camberra', 'Sydney', 'Melbourne', 'Perth']],
    ['Quantos minutos tem um dia?', ['1440', '1240', '1400', '3600']],
  ],
  hard: [
    ['Qual é o elemento químico mais abundante no universo?', ['Hidrogênio', 'Hélio', 'Oxigênio', 'Carbono']],
    ['Em que ano caiu o Muro de Berlim?', ['1989', '1991', '1987', '1985']],
    ['Qual é a capital do Canadá?', ['Ottawa', 'Toronto', 'Vancouver', 'Montreal']],
    ['Quem formulou a teoria da relatividade geral?', ['Albert Einstein', 'Isaac Newton', 'Niels Bohr', 'Stephen Hawking']],
    ['Qual é o número atômico do carbono?', ['6', '8', '12', '14']],
    ['Qual é o ponto mais alto do Brasil?', ['Pico da Neblina', 'Pico da Bandeira', 'Monte Roraima', 'Pedra da Mina']],
    ['Em que ano foi proclamada a República no Brasil?', ['1889', '1822', '1891', '1930']],
    ['Qual é a velocidade aproximada da luz no vácuo?', ['300 mil km/s', '150 mil km/s', '30 mil km/s', '3 milhões km/s']],
    ['Qual é o maior deserto do mundo, contando os polares?', ['Antártida', 'Saara', 'Gobi', 'Kalahari']],
    ['Quem escreveu "Grande Sertão: Veredas"?', ['Guimarães Rosa', 'Graciliano Ramos', 'Euclides da Cunha', 'Machado de Assis']],
    ['Qual é a capital da Turquia?', ['Ancara', 'Istambul', 'Izmir', 'Antália']],
    ['Quantos elementos tem a tabela periódica atual?', ['118', '108', '112', '124']],
    ['Qual é o osso mais longo do corpo humano?', ['Fêmur', 'Tíbia', 'Úmero', 'Fíbula']],
    ['Em qual planeta um dia dura mais do que um ano?', ['Vênus', 'Mercúrio', 'Marte', 'Júpiter']],
    ['Quanto é 17 × 23?', ['391', '381', '401', '371']],
    ['Qual metal é líquido em temperatura ambiente?', ['Mercúrio', 'Chumbo', 'Estanho', 'Zinco']],
    ['Quem foi o primeiro presidente do Brasil?', ['Deodoro da Fonseca', 'Floriano Peixoto', 'Getúlio Vargas', 'Prudente de Morais']],
    ['Em que país fica Machu Picchu?', ['Peru', 'Bolívia', 'Equador', 'Colômbia']],
  ],
};

// [PALAVRA sem acento, dica]
const WORDS = {
  easy: [
    ['GATO', 'animal'], ['BOLA', 'objeto'], ['CASA', 'lugar'], ['PATO', 'animal'], ['FOGO', 'natureza'],
    ['LIVRO', 'objeto'], ['PRAIA', 'lugar'], ['CARRO', 'veículo'], ['PIZZA', 'comida'], ['TIGRE', 'animal'],
    ['CHUVA', 'natureza'], ['FESTA', 'evento'], ['PEIXE', 'animal'], ['LEITE', 'bebida'], ['NUVEM', 'natureza'],
  ],
  medium: [
    ['CACHORRO', 'animal'], ['ABACAXI', 'fruta'], ['FUTEBOL', 'esporte'], ['CELULAR', 'objeto'], ['JANELA', 'objeto'],
    ['ESCOLA', 'lugar'], ['BANANA', 'fruta'], ['GIRAFA', 'animal'], ['PIPOCA', 'comida'], ['VIOLAO', 'instrumento'],
    ['FOGUETE', 'veículo'], ['MACACO', 'animal'], ['SORVETE', 'comida'], ['TECLADO', 'objeto'], ['PLANETA', 'astronomia'],
    ['COELHO', 'animal'],
  ],
  hard: [
    ['BORBOLETA', 'animal'], ['HELICOPTERO', 'veículo'], ['CHOCOLATE', 'comida'], ['FIGURINHA', 'WhatsApp'],
    ['COMPUTADOR', 'objeto'], ['RINOCERONTE', 'animal'], ['BIBLIOTECA', 'lugar'], ['TELEVISAO', 'objeto'],
    ['ASTRONAUTA', 'profissão'], ['PARALELEPIPEDO', 'objeto'], ['DINOSSAURO', 'animal'], ['ARQUITETURA', 'área de estudo'],
    ['HIPOPOTAMO', 'animal'], ['FOTOGRAFIA', 'arte'], ['UNIVERSIDADE', 'lugar'], ['LIQUIDIFICADOR', 'objeto'],
  ],
};

const SETTINGS = {
  quiz: { easy: { seconds: 30 }, medium: { seconds: 25 }, hard: { seconds: 20 } },
  conta: { easy: { seconds: 25 }, medium: { seconds: 25 }, hard: { seconds: 30 } },
  anagrama: { easy: { seconds: 60 }, medium: { seconds: 75 }, hard: { seconds: 90 } },
  forca: { easy: { seconds: 180, lives: 6 }, medium: { seconds: 180, lives: 6 }, hard: { seconds: 180, lives: 5 } },
  numero: {
    easy: { seconds: 120, max: 20, tries: 5 },
    medium: { seconds: 120, max: 100, tries: 7 },
    hard: { seconds: 150, max: 500, tries: 9 },
  },
};

export function normalizeAnswer(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseDifficulty(text) {
  const value = normalizeAnswer(text).split(' ')[0] || '';
  if (/^(dificil|hard|d|3|pro|expert)$/.test(value)) return 'hard';
  if (/^(medio|media|medium|m|2|normal)$/.test(value)) return 'medium';
  return 'easy';
}

function timeLabel(seconds) {
  if (seconds < 90) return `${seconds}s`;
  const minutes = seconds / 60;
  return Number.isInteger(minutes) ? `${minutes} min` : `${Math.floor(minutes)} min ${seconds % 60}s`;
}

const HOW_TO_ANSWER = {
  quiz: ['Responda só com a letra', 'b'],
  conta: ['Responda só com o número', '42'],
  anagrama: ['Responda com a palavra', 'palavra'],
  forca: ['Mande uma letra por vez ou arrisque a palavra inteira', 'a'],
  numero: ['Mande só o número', '7'],
};

/** Como responder: direto no chat ou, no modo "só comandos", pelo comando de resposta (ex.: !r b). */
function howTo(session) {
  const [plain, example] = HOW_TO_ANSWER[session.game];
  const command = session.answerCommand;
  if (!command) return plain;
  if (session.game === 'forca') return `Responda com *${command} a* (uma letra por vez) ou arrisque a palavra: *${command} palavra*`;
  return `Responda com *${command} ${example}*`;
}
export function createGameEngine({
  random = Math.random,
  now = () => Date.now(),
  getPoints = () => DEFAULT_POINTS,
} = {}) {
  const sessions = new Map();
  const recentByChat = new Map();
  let tokenSeq = 0;

  const randInt = (min, max) => min + Math.floor(random() * (max - min + 1));
  const shuffle = list => {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };
  const basePoints = difficulty => {
    const value = Number(getPoints()?.[difficulty]);
    return Math.max(1, Math.round(Number.isFinite(value) && value > 0 ? value : DEFAULT_POINTS[difficulty]));
  };

  /** Sorteia evitando repetir as últimas escolhas da mesma conversa. */
  function pickFresh(chatId, bucket, list) {
    const key = `${chatId}|${bucket}`;
    const recent = recentByChat.get(key) || [];
    const candidates = list.map((_, index) => index).filter(index => !recent.includes(index));
    const pool = candidates.length ? candidates : list.map((_, index) => index);
    const chosen = pool[Math.floor(random() * pool.length)];
    recent.push(chosen);
    recentByChat.set(key, recent.slice(-Math.max(1, Math.floor(list.length * 0.7))));
    if (recentByChat.size > 600) recentByChat.delete(recentByChat.keys().next().value);
    return list[chosen];
  }

  function speedBonus(session) {
    const total = Math.max(1, session.expiresAt - session.startedAt);
    const left = Math.max(0, session.expiresAt - now());
    return Math.round(session.base * 0.5 * (left / total));
  }

  function header(session, emoji, title, upTo = false) {
    return `${emoji} *${title} — ${DIFFICULTY_LABELS[session.difficulty]}* · vale ${upTo ? 'até ' : ''}*${session.base} pts*`;
  }

  function forcaBoard(d) {
    const word = d.word.split('').map(ch => (d.guessed.has(ch) ? ch : '_')).join(' ');
    const lives = '❤️'.repeat(Math.max(0, d.lives - d.errors)) + '🖤'.repeat(d.errors);
    const used = [...d.guessed].sort().join(' ');
    return '```' + word + '```\n' + `${lives}  ·  💡 ${d.hint}` + (used ? `\n🔤 Usadas: ${used}` : '');
  }

  const SETUP = {
    quiz(session) {
      const cfg = SETTINGS.quiz[session.difficulty];
      const [question, options] = pickFresh(session.chatId, 'quiz-' + session.difficulty, QUIZ[session.difficulty]);
      const shuffled = shuffle(options);
      session.data = { question, options: shuffled, correct: shuffled.indexOf(options[0]) };
      const lines = shuffled.map((option, index) => `*${LETTERS[index]})* ${option}`).join('\n');
      return {
        seconds: cfg.seconds,
        text: `${header(session, '🧠', 'Quiz')} + bônus de velocidade\n\n${question}\n\n${lines}\n\n_${howTo(session)}. Tempo: ${timeLabel(cfg.seconds)} ⏱️_`,
      };
    },
    conta(session) {
      const cfg = SETTINGS.conta[session.difficulty];
      let expression;
      let answer;
      if (session.difficulty === 'easy') {
        const a = randInt(6, 30);
        const b = randInt(2, 20);
        if (random() < 0.5) { expression = `${a} + ${b}`; answer = a + b; }
        else { const hi = Math.max(a, b); const lo = Math.min(a, b); expression = `${hi} − ${lo}`; answer = hi - lo; }
      } else if (session.difficulty === 'medium') {
        if (random() < 0.5) {
          const a = randInt(3, 12);
          const b = randInt(3, 12);
          expression = `${a} × ${b}`; answer = a * b;
        } else {
          const a = randInt(25, 90);
          const b = randInt(15, 80);
          const c = randInt(5, 40);
          expression = `${a} + ${b} − ${c}`; answer = a + b - c;
        }
      } else {
        const kind = randInt(0, 2);
        if (kind === 0) {
          const a = randInt(6, 15); const b = randInt(6, 15); const c = randInt(10, 99);
          expression = `${a} × ${b} + ${c}`; answer = a * b + c;
        } else if (kind === 1) {
          const a = randInt(8, 15); const b = randInt(8, 15); const c = randInt(10, 60);
          expression = `${a} × ${b} − ${c}`; answer = a * b - c;
        } else {
          const a = randInt(5, 20); const b = randInt(5, 20); const c = randInt(3, 9);
          expression = `(${a} + ${b}) × ${c}`; answer = (a + b) * c;
        }
      }
      session.data = { expression, answer };
      return {
        seconds: cfg.seconds,
        text: `${header(session, '🧮', 'Conta rápida')} + bônus de velocidade\n\nQuanto é *${expression}*?\n\n_${howTo(session)}. Tempo: ${timeLabel(cfg.seconds)} ⏱️_`,
      };
    },
    anagrama(session) {
      const cfg = SETTINGS.anagrama[session.difficulty];
      const [word, hint] = pickFresh(session.chatId, 'anagrama-' + session.difficulty, WORDS[session.difficulty]);
      let scrambled = word;
      for (let attempt = 0; attempt < 12 && scrambled === word; attempt++) scrambled = shuffle(word.split('')).join('');
      if (scrambled === word) scrambled = word.split('').reverse().join('');
      session.data = { word, hint };
      return {
        seconds: cfg.seconds,
        text: `${header(session, '🔀', 'Anagrama')} + bônus de velocidade\n\nDesembaralhe: *${scrambled.split('').join(' ')}*\n💡 Dica: ${hint}\n\n_${howTo(session)}. Tempo: ${timeLabel(cfg.seconds)} ⏱️_`,
      };
    },
    forca(session) {
      const cfg = SETTINGS.forca[session.difficulty];
      const [word, hint] = pickFresh(session.chatId, 'forca-' + session.difficulty, WORDS[session.difficulty]);
      session.data = { word, hint, guessed: new Set(), errors: 0, lives: cfg.lives };
      return {
        seconds: cfg.seconds,
        text: `${header(session, '🪢', 'Forca', true)}\n\n${forcaBoard(session.data)}\n\n_${howTo(session)}. Tempo: ${timeLabel(cfg.seconds)} ⏱️_`,
      };
    },
    numero(session) {
      const cfg = SETTINGS.numero[session.difficulty];
      session.data = { secret: randInt(1, cfg.max), max: cfg.max, tries: cfg.tries, left: cfg.tries };
      return {
        seconds: cfg.seconds,
        text: `${header(session, '🎯', 'Adivinhe o número', true)}\n\nPensei em um número de *1 a ${cfg.max}*. São *${cfg.tries} tentativas*.\n\n_${howTo(session)}. Tempo: ${timeLabel(cfg.seconds)} ⏱️_`,
      };
    },
  };

  function solution(session) {
    const d = session.data;
    if (session.game === 'quiz') return `${LETTERS[d.correct]}) ${d.options[d.correct]}`;
    if (session.game === 'conta') return String(d.answer);
    if (session.game === 'numero') return String(d.secret);
    return d.word;
  }

  const win = (player, points, text) => ({
    finished: true,
    text,
    award: { playerId: player.id, name: player.name, points },
  });

  const ANSWER = {
    quiz(session, player, text) {
      const d = session.data;
      const norm = normalizeAnswer(text);
      let index = -1;
      if (/^[a-d]$/.test(norm)) index = norm.charCodeAt(0) - 97;
      else if (/^(letra|opcao|alternativa) [a-d]$/.test(norm)) index = norm.charCodeAt(norm.length - 1) - 97;
      else index = d.options.findIndex(option => normalizeAnswer(option) === norm);
      if (index < 0) return null;

      const tries = session.attempts.get(player.id) || 0;
      if (tries >= 1) {
        if (tries >= 2) return null;
        session.attempts.set(player.id, 2);
        return { finished: false, text: `✋ *${player.name}*, cada pessoa tem um palpite por pergunta. Aguarde o resultado!` };
      }
      session.attempts.set(player.id, 1);

      if (index === d.correct) {
        const bonus = speedBonus(session);
        return win(player, session.base + bonus,
          `✅ *${player.name}* acertou! Resposta: *${solution(session)}*` + (bonus ? `\n⚡ Bônus de velocidade: +${bonus}` : ''));
      }
      if (session.solo) {
        return { finished: true, text: `❌ Não foi dessa vez! A resposta era *${solution(session)}*.` };
      }
      return { finished: false, text: `❌ *${player.name}* marcou ${LETTERS[index]} e errou. Ainda dá tempo, pessoal!` };
    },

    conta(session, player, text) {
      const compact = text.replace(/\s+/g, '').replace('−', '-');
      if (!/^-?\d{1,7}$/.test(compact)) return null;
      const tries = session.attempts.get(player.id) || 0;
      if (tries >= 3) return null;
      const value = Number(compact);
      if (value === session.data.answer) {
        const bonus = speedBonus(session);
        const raw = (session.base + bonus) * (1 - 0.2 * tries);
        const points = Math.max(Math.round(session.base * 0.4), Math.round(raw));
        return win(player, points, `✅ *${player.name}* acertou! *${session.data.expression} = ${session.data.answer}*` + (bonus && !tries ? `\n⚡ Bônus de velocidade: +${bonus}` : ''));
      }
      session.attempts.set(player.id, tries + 1);
      if (tries + 1 >= 3 && session.solo) {
        return { finished: true, text: `❌ Acabaram as tentativas! *${session.data.expression} = ${session.data.answer}*.` };
      }
      return { finished: false, text: `❌ ${value} não é. (${tries + 1}/3 tentativas de ${player.name})` };
    },

    anagrama(session, player, text) {
      const norm = normalizeAnswer(text).toUpperCase();
      if (!/^[A-Z]{3,20}$/.test(norm)) return null;
      const { word } = session.data;
      if (norm === word) {
        const bonus = speedBonus(session);
        return win(player, session.base + bonus, `✅ *${player.name}* desembaralhou! A palavra era *${word}*.` + (bonus ? `\n⚡ Bônus de velocidade: +${bonus}` : ''));
      }
      const sameLetters = norm.length === word.length && norm.split('').sort().join('') === word.split('').sort().join('');
      if (!sameLetters) return null;
      return { finished: false, text: `🔀 Quase, *${player.name}*! As letras são essas, mas a palavra é outra.` };
    },

    forca(session, player, text) {
      const d = session.data;
      const norm = normalizeAnswer(text).toUpperCase();
      const lose = () => ({ finished: true, text: `💀 Fim de jogo! A palavra era *${d.word}*.` });
      const victory = () => {
        const points = Math.max(1, Math.round(session.base * (0.5 + 0.5 * (1 - d.errors / d.lives))));
        return win(player, points, `🎉 *${player.name}* fechou a palavra: *${d.word}*!`);
      };

      if (/^[A-Z]$/.test(norm)) {
        if (d.guessed.has(norm)) return { finished: false, text: `🔁 A letra *${norm}* já foi usada.\n\n${forcaBoard(d)}` };
        d.guessed.add(norm);
        if (d.word.includes(norm)) {
          if (d.word.split('').every(ch => d.guessed.has(ch))) return victory();
          return { finished: false, text: `✅ Tem *${norm}*!\n\n${forcaBoard(d)}` };
        }
        d.errors += 1;
        if (d.errors >= d.lives) return lose();
        return { finished: false, text: `❌ Não tem *${norm}*.\n\n${forcaBoard(d)}` };
      }
      if (/^[A-Z]+$/.test(norm) && norm.length === d.word.length) {
        if (norm === d.word) return victory();
        d.errors += 1;
        if (d.errors >= d.lives) return lose();
        return { finished: false, text: `❌ Não é *${norm}*.\n\n${forcaBoard(d)}` };
      }
      return null;
    },

    numero(session, player, text) {
      const compact = text.replace(/\s+/g, '');
      if (!/^\d{1,4}$/.test(compact)) return null;
      const d = session.data;
      const value = Number(compact);
      if (value < 1 || value > d.max) return { finished: false, text: `↔️ O número está entre *1 e ${d.max}*.` };
      d.left -= 1;
      if (value === d.secret) {
        const points = Math.max(1, Math.round(session.base * (0.5 + 0.5 * (d.left / d.tries))));
        return win(player, points, `🎯 *${player.name}* acertou! O número era *${d.secret}* (em ${d.tries - d.left} tentativa${d.tries - d.left === 1 ? '' : 's'}).`);
      }
      if (d.left <= 0) return { finished: true, text: `💥 Acabaram as tentativas! O número era *${d.secret}*.` };
      return {
        finished: false,
        text: `${value < d.secret ? '📈 É *maior*' : '📉 É *menor*'} que ${value}. Restam *${d.left}* tentativa${d.left === 1 ? '' : 's'}.`,
      };
    },
  };

  function start(chatId, gameId, difficulty = 'easy', starter = null, options = {}) {
    const info = GAME_LIST.find(game => game.id === gameId);
    if (!info || !SETUP[gameId]) return null;
    const level = DIFFICULTY_LABELS[difficulty] ? difficulty : 'easy';
    const session = {
      token: ++tokenSeq,
      chatId,
      game: gameId,
      label: info.name,
      answerCommand: typeof options.answerCommand === 'string' && options.answerCommand ? options.answerCommand : null,
      difficulty: level,
      base: basePoints(level),
      solo: !/@g\.us$/i.test(String(chatId)),
      startedAt: now(),
      expiresAt: 0,
      attempts: new Map(),
      participants: new Set(starter?.id ? [starter.id] : []),
      data: {},
    };
    const intro = SETUP[gameId](session);
    session.expiresAt = session.startedAt + intro.seconds * 1000;
    sessions.set(chatId, session);
    return {
      token: session.token,
      text: intro.text,
      timeoutMs: intro.seconds * 1000,
      game: gameId,
      label: info.name,
      difficulty: level,
      difficultyLabel: DIFFICULTY_LABELS[level],
    };
  }

  function answer(chatId, player, rawText) {
    const session = sessions.get(chatId);
    if (!session || !player?.id) return null;
    const text = String(rawText ?? '').trim();
    if (!text || text.length > 60) return null;

    if (now() > session.expiresAt) {
      const expired = expire(chatId, session.token);
      return expired ? { ...expired, finished: true, game: session.game, participants: [...session.participants] } : null;
    }

    const result = ANSWER[session.game](session, player, text);
    if (!result) return null;
    session.participants.add(player.id);
    if (result.finished) sessions.delete(chatId);
    return {
      ...result,
      game: session.game,
      difficulty: session.difficulty,
      participants: [...session.participants],
    };
  }

  /** Chamado pelo cronômetro: só encerra se ainda for a mesma rodada. */
  function expire(chatId, token) {
    const session = sessions.get(chatId);
    if (!session || (token !== undefined && session.token !== token)) return null;
    sessions.delete(chatId);
    return {
      game: session.game,
      participants: [...session.participants],
      text: `⏰ *Tempo esgotado!* A resposta era *${solution(session)}*.`,
    };
  }

  function stop(chatId) {
    const session = sessions.get(chatId);
    if (!session) return null;
    sessions.delete(chatId);
    return {
      game: session.game,
      participants: [...session.participants],
      text: `🛑 *${session.label}* encerrado. A resposta era *${solution(session)}*.`,
    };
  }

  function active(chatId) {
    const session = sessions.get(chatId);
    if (!session) return null;
    return {
      game: session.game,
      label: session.label,
      difficulty: session.difficulty,
      token: session.token,
      expiresAt: session.expiresAt,
      answerHelp: howTo(session),
    };
  }

  return { start, answer, expire, stop, active, count: () => sessions.size };
}
