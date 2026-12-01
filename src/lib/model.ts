export type PageId = 'overview' | 'whatsapp' | 'ai' | 'channels' | 'bot' | 'commands' | 'modules' | 'terminal' | 'extensions' | 'guide' | 'updates';
export type ModuleId = 'core' | 'utilities' | 'replies' | 'multimedia' | 'download' | 'search' | 'ai' | 'games';
import type { Intervals, PointsConfig, Limits } from '@/bot/defaults.mjs';
export type VoicePreset = 'natural' | 'warm' | 'bright' | 'calm' | 'fun';
export type BotSettings = {
  name: string;
  author: string;
  prefix: string;
  greeting: string;
  timezone: string;
  braveKey?: string;
  cookiesFile?: string;
  openaiKey?: string;
  aiEnabled: boolean;
  aiNaturalLanguage: boolean;
  aiAutoSearch: boolean;
  voicePreset: VoicePreset;
  voiceHumanized: boolean;
  pairingPhone?: string;
  primaryGroupJid?: string;
  groqKey?: string;
  geminiKey?: string;
  openrouterKey?: string;
  mistralKey?: string;
  nvidiaKey?: string;
  sambanovaKey?: string;
  /** Padrão ligado: usa a reserva sem chave (Pollinations, só texto) quando nenhuma chave responde. */
  aiKeylessFallback?: boolean;
  smartVoice?: boolean;
  smartVoicePreset?: VoicePreset;
  stickerTextOverlay?: boolean;
  /** Enquadramento 512×512: 'contain' (inteira, padrão) ou 'cover' (cheia, recortada). */
  stickerFit?: 'contain' | 'cover';
  /** Cartão de imagem junto com as boas-vindas (padrão ligado). */
  welcomeImage?: boolean;
  /** Chaves opcionais de pesquisa (além da Brave). */
  tavilyKey?: string;
  serperKey?: string;
  pointsNotify?: 'smart' | 'always' | 'never';
  intervals?: Intervals;
  points?: PointsConfig;
  limits?: Limits;
  /** Padrão ligado: o bot só reconhece prefixo + comando ativo. */
  strictCommands?: boolean;
  gameAnswersWithoutPrefix?: boolean;
  /** Padrão ligado: lembranças e resumo do grupo entram no contexto do !ia. */
  aiGroupLearning?: boolean;
};
export type BotChannel = {
  id: string;
  label: string;
  target: string;
  type: 'newsletter' | 'group' | 'user' | 'invite' | 'name';
  jid: string | null;
  code: string | null;
  enabled: boolean;
  forwardSoundStickers: boolean;
  forwardStickers: boolean;
  forwardVideos: boolean;
  onlyFromGroups: boolean;
  credit: boolean;
  createdAt: string;
  resolvedJid: string | null;
  lastForwardAt: string | null;
  forwardCount: number;
};
export type BotCommand = { id: string; name: string; description: string; response: string; module: ModuleId; enabled: boolean };
export type BotModule = { id: ModuleId; name: string; description: string; enabled: boolean };
export type LogEntry = { id: string; at: string; level: 'INFO' | 'OK' | 'CMD' | 'BOT' | 'WARN' | 'AI'; text: string };
export type Workspace = {
  settings: BotSettings;
  commands: BotCommand[];
  modules: BotModule[];
  channels: BotChannel[];
  logs: LogEntry[];
  completedSteps: string[];
};
export type Action = { type: 'settings'; settings: BotSettings }
  | { type: 'command.save'; command: Omit<BotCommand, 'id'> & { id?: string } }
  | { type: 'command.toggle' | 'command.delete'; id: string }
  | { type: 'module.toggle'; id: ModuleId }
  | { type: 'channel.save'; channel: Partial<BotChannel> & { id?: string } }
  | { type: 'channel.toggle' | 'channel.delete'; id: string }
  | { type: 'ai.ask'; input: string }
  | { type: 'test'; input: string }
  | { type: 'guide.check'; id: string };
export type Mutate = (action: Action) => Promise<boolean>;

export const pageLabels: Record<PageId, string> = {
  overview: 'Visão geral',
  whatsapp: 'Conectar QR',
  ai: 'Inteligência IA',
  channels: 'Canais',
  bot: 'Meu bot',
  commands: 'Comandos',
  modules: 'Módulos',
  terminal: 'Terminal',
  extensions: 'Extensões',
  guide: 'Guia para PC',
  updates: 'Atualizações & Ranking',
};

export const pageSlugs: Record<PageId, string> = {
  overview: 'visao-geral',
  whatsapp: 'whatsapp',
  ai: 'inteligencia',
  channels: 'canais',
  bot: 'meu-bot',
  commands: 'comandos',
  modules: 'modulos',
  terminal: 'terminal',
  extensions: 'extensoes',
  guide: 'instalacao',
  updates: 'atualizacoes',
};

export const pageDescriptions: Record<PageId, string> = {
  overview: 'Bmax 2.0 por Andrey — IA que entende linguagem natural, figurinhas com voz humana e canais automáticos.',
  whatsapp: 'Vincule seu celular pelo QR Code do WhatsApp Web em segundos — sem API da Meta nem tokens.',
  ai: 'Treine a IA: voz humanizada do !fst, entendimento natural e pesquisa inteligente com resumo.',
  channels: 'Encaminhe automaticamente figurinhas com som criadas em grupos para os canais que você escolher.',
  bot: 'Personalize nome, autoria (Andrey), prefixo e chaves opcionais. Tudo sincroniza no bot na hora.',
  commands: 'Crie, edite e apague comandos pelo Painel — o bot já usa a nova estrutura automaticamente.',
  modules: 'Escolha os conjuntos de recursos disponíveis no seu projeto.',
  terminal: 'Converse com a IA e simule comandos localmente em tempo real.',
  extensions: 'Node.js, FFmpeg e yt-dlp no PC para figurinhas, som e download de Reels/TikTok/YouTube.',
  guide: 'Rode no PC com 2 cliques, escaneie o QR Code e fale naturalmente com o bot.',
  updates: 'Importe novidades pelo painel do PC sem fechar o bot — e conheça o ranking, os jogos e a voz que enxerga a imagem.',
};

export const zones = ['America/Sao_Paulo', 'America/Manaus', 'America/Recife', 'Europe/Lisbon', 'UTC'];

export const COMMAND_RENAMES: Record<string, string> = {
  figurinha: 'f',
  animar: 'a',
  baixar: 'b',
  pesquisar: 'p',
  figsomtext: 'fst',
  fstext: 'fst',
  figsom: 'fs',
};

export function activeCommands(w: Workspace) {
  return w.commands.filter(c => c.enabled && w.modules.some(m => m.id === c.module && m.enabled));
}

export const guideIds = ['runtime', 'export', 'qr', 'features', 'hosting'];

export function initialWorkspace(): Workspace {
  const commands: BotCommand[] = [
    { id: 'menu', name: 'menu', description: 'Lista todos os comandos disponíveis.', response: 'Comandos de {{bot}}:\n{{comandos}}', module: 'core', enabled: true },
    { id: 'ajuda', name: 'ajuda', description: 'Mostra os atalhos !f !a !b !p !fs !fst.', response: 'Olá! Sou {{bot}} por {{autor}}.\n\n{{prefixo}}f — figurinha de foto\n{{prefixo}}fs — figurinha com som (vídeo curto/foto)\n{{prefixo}}fst texto — figurinha com som falado\n{{prefixo}}a — animar vídeo curto\n{{prefixo}}b link — baixar Instagram/TikTok/YouTube\n{{prefixo}}p pesquisa — buscar no Google\n{{prefixo}}menu — lista completa', module: 'core', enabled: true },
    { id: 'sobre', name: 'sobre', description: 'Apresenta o bot e a sua autoria.', response: 'Eu sou {{bot}}, criado por {{autor}} e conectado via QR Code no WhatsApp Web.', module: 'core', enabled: true },
    { id: 'bemvindo', name: 'bemvindo', description: 'Sauda quem entra no grupo (automático).', response: 'As boas-vindas estão ligadas: quando alguém entra no grupo, eu mando uma saudação. Pause este comando em Módulos para desligar.', module: 'core', enabled: true },
    { id: 'avisodeatualizacao', name: 'avisodeatualizacao', description: 'Avisa os grupos quando o bot é atualizado (automático).', response: 'O aviso de atualização está ligado: depois de cada atualização importada pelo painel, eu aviso os grupos o que mudou. Pause este comando para desligar.', module: 'core', enabled: true },
    { id: 'ping', name: 'ping', description: 'Verifica se o motor está respondendo.', response: 'Pong! O motor de {{bot}} está online.', module: 'utilities', enabled: true },
    { id: 'hora', name: 'hora', description: 'Consulta a hora no fuso configurado.', response: 'Agora são {{hora}}.', module: 'utilities', enabled: true },
    { id: 'data', name: 'data', description: 'Exibe a data de hoje.', response: 'Hoje é {{data}}.', module: 'utilities', enabled: true },
    { id: 'ola', name: 'ola', description: 'Envia uma saudação personalizada.', response: '{{saudacao}}', module: 'replies', enabled: true },
    { id: 'contato', name: 'contato', description: 'Identifica o responsável pelo bot.', response: 'O responsável por {{bot}} é {{autor}}.', module: 'replies', enabled: true },
    { id: 'f', name: 'f', description: 'Cria figurinha WebP com autoria a partir de foto enviada ou respondida.', response: 'Envie uma foto com a legenda {{prefixo}}f [texto] ou responda a uma foto existente na conversa.', module: 'multimedia', enabled: true },
    { id: 'fs', name: 'fs', description: 'Vídeo de qualquer duração vira figurinha com som (corte automático de 10s); foto vira figurinha narrada pela IA.', response: 'Envie ou encaminhe um vídeo de qualquer duração (eu corto 10s sozinho) ou uma foto e mande {{prefixo}}fs. Para escolher o trecho: {{prefixo}}fs 0:20', module: 'multimedia', enabled: true },
    { id: 'fst', name: 'fst', description: 'Gera figurinha com som nativo falado a partir do texto escrito.', response: 'Escreva {{prefixo}}fst seguido do texto (ex: {{prefixo}}fst Bom dia galera!). Pode usar só texto ou junto com foto/vídeo.', module: 'multimedia', enabled: true },
    { id: 'fsa', name: 'fsa', description: 'Menu de sons de meme para você escolher e colocar na foto ou vídeo.', response: 'Envie, encaminhe ou responda a uma foto ou vídeo com {{prefixo}}fsa: eu mostro o menu de sons (Myinstants + Melhores Memes) e você escolhe com {{prefixo}}fsa 3. {{prefixo}}fsa buscar gato filtra; {{prefixo}}fsa sorteio deixa comigo.', module: 'multimedia', enabled: true },
    { id: 'fsw', name: 'fsw', description: 'Figurinha com som de meme parecido com o que você escrever (foto ou vídeo).', response: 'Envie uma foto ou vídeo com {{prefixo}}fsw risada de bebê (ou outro som) e eu acho o som mais parecido no Myinstants e no Melhores Memes.', module: 'multimedia', enabled: true },
    { id: 'a', name: 'a', description: 'Transforma um vídeo MP4 curto (até 10s) em figurinha animada + som.', response: 'Envie, encaminhe ou responda a um vídeo MP4 curto com {{prefixo}}a (requer FFmpeg no PC).', module: 'multimedia', enabled: true },
    { id: 'b', name: 'b', description: 'Baixa vídeos de Instagram Reels, TikTok e YouTube/Shorts (ou link .mp4).', response: 'Use {{prefixo}}b com o link do Reels/TikTok/Shorts. Requer yt-dlp instalado no PC. Ex.: {{prefixo}}b https://www.instagram.com/reel/...', module: 'download', enabled: true },
    { id: 'p', name: 'p', description: 'Pesquisa no Google com resumo da IA e fontes verificáveis.', response: 'Use {{prefixo}}p sua dúvida. A IA pesquisa, resume e cita as fontes.', module: 'search', enabled: true },
    { id: 'ia', name: 'ia', description: 'IA que aprende com o grupo: perguntas livres, lembre que … e esqueça.', response: 'Use {{prefixo}}ia seguido da sua pergunta. Ex.: {{prefixo}}ia o que é energia solar?', module: 'ai', enabled: true },
    { id: 'rank', name: 'rank', description: 'Mostra o ranking de pontos (figurinhas, vídeos e jogos).', response: 'Envie {{prefixo}}rank no WhatsApp para ver o ranking. {{prefixo}}rank geral mostra todos os grupos.', module: 'games', enabled: true },
    { id: 'pontos', name: 'pontos', description: 'Mostra seus pontos, nível e limites de uso de hoje.', response: 'Envie {{prefixo}}pontos no WhatsApp para ver sua pontuação, nível e uso diário da IA.', module: 'games', enabled: true },
    { id: 'jogos', name: 'jogos', description: 'Lista os jogos e as dificuldades disponíveis.', response: 'Jogos de {{bot}}: {{prefixo}}quiz, {{prefixo}}forca, {{prefixo}}conta, {{prefixo}}numero e {{prefixo}}anagrama. Acrescente facil, medio ou dificil.', module: 'games', enabled: true },
    { id: 'quiz', name: 'quiz', description: 'Pergunta de múltipla escolha (facil, medio ou dificil).', response: 'Use {{prefixo}}quiz facil, {{prefixo}}quiz medio ou {{prefixo}}quiz dificil no WhatsApp.', module: 'games', enabled: true },
    { id: 'forca', name: 'forca', description: 'Jogo da forca com dica (facil, medio ou dificil).', response: 'Use {{prefixo}}forca facil, {{prefixo}}forca medio ou {{prefixo}}forca dificil no WhatsApp.', module: 'games', enabled: true },
    { id: 'conta', name: 'conta', description: 'Conta de cabeça contra o relógio (facil, medio ou dificil).', response: 'Use {{prefixo}}conta facil, {{prefixo}}conta medio ou {{prefixo}}conta dificil no WhatsApp.', module: 'games', enabled: true },
    { id: 'numero', name: 'numero', description: 'Adivinhe o número secreto com poucas tentativas.', response: 'Use {{prefixo}}numero facil, {{prefixo}}numero medio ou {{prefixo}}numero dificil no WhatsApp.', module: 'games', enabled: true },
    { id: 'anagrama', name: 'anagrama', description: 'Descubra a palavra com as letras embaralhadas.', response: 'Use {{prefixo}}anagrama facil, {{prefixo}}anagrama medio ou {{prefixo}}anagrama dificil no WhatsApp.', module: 'games', enabled: true },
    { id: 'parar', name: 'parar', description: 'Encerra o jogo em andamento na conversa.', response: 'Envie {{prefixo}}parar no WhatsApp para encerrar o jogo em andamento.', module: 'games', enabled: true },
    { id: 'r', name: 'r', description: 'Responde ao jogo em andamento (letra, número ou palavra).', response: 'Use {{prefixo}}r seguido da resposta do jogo. Ex.: {{prefixo}}r b', module: 'games', enabled: true },
  ];
  const at = new Date().toISOString();
  return {
    settings: {
      name: 'Bmax 2.0',
      author: 'Andrey',
      prefix: '!',
      greeting: 'Olá! Sou o Bmax 2.0 por Andrey. Envie !menu para ver os comandos.',
      timezone: 'America/Sao_Paulo',
      aiEnabled: true,
      aiNaturalLanguage: true,
      aiAutoSearch: true,
      voicePreset: 'natural',
      voiceHumanized: true,
      smartVoice: true,
      smartVoicePreset: 'fun',
      stickerTextOverlay: false,
      stickerFit: 'contain',
      welcomeImage: true,
      pointsNotify: 'smart',
      strictCommands: true,
      gameAnswersWithoutPrefix: false,
      aiGroupLearning: true,
    },
    commands,
    channels: [],
    modules: [
      { id: 'core', name: 'Núcleo do bot', description: 'Menu de comandos, ajuda e apresentação do seu bot.', enabled: true },
      { id: 'utilities', name: 'Utilitários', description: 'Ferramentas de data, hora e diagnóstico do motor.', enabled: true },
      { id: 'replies', name: 'Respostas rápidas', description: 'Saudações e mensagens personalizadas por você.', enabled: true },
      { id: 'multimedia', name: 'Figurinhas e som', description: '!f !fs !fst !a — figurinhas estáticas, animadas e com voz humanizada.', enabled: true },
      { id: 'download', name: 'Downloads de vídeo', description: '!b — Instagram Reels, TikTok, YouTube/Shorts e links .mp4.', enabled: true },
      { id: 'search', name: 'Pesquisa inteligente', description: '!p — busca com resumo da IA e fontes citadas.', enabled: true },
      { id: 'ai', name: 'Inteligência artificial', description: '!ia e linguagem natural — entende o que o usuário quer e responde.', enabled: true },
      { id: 'games', name: 'Jogos e ranking', description: '!jogos, !quiz, !forca, !conta, !numero, !anagrama e o !rank com pontos.', enabled: true },
    ],
    completedSteps: [],
    logs: [
      { id: 'init-1', at, level: 'INFO', text: 'Workspace Bmax 2.0 iniciado — autoria Andrey.' },
      { id: 'init-2', at, level: 'AI', text: 'IA ativa: entende linguagem natural e resume pesquisas.' },
      { id: 'init-3', at, level: 'OK', text: 'Voz humanizada ligada para !fst (preset Natural).' },
      { id: 'init-4', at, level: 'INFO', text: 'Canais: adicione destinos para receber figurinhas com som.' },
    ],
  };
}

export const VOICE_PRESET_OPTIONS: Array<{ id: VoicePreset; label: string; hint: string }> = [
  { id: 'natural', label: 'Natural', hint: 'Ritmo e timbre de conversa real — recomendado.' },
  { id: 'warm', label: 'Grave e acolhedora', hint: 'Mais corpo e calor, ritmo tranquilo.' },
  { id: 'bright', label: 'Clara e animada', hint: 'Mais presença e brilho, um pouco mais rápida.' },
  { id: 'calm', label: 'Calma e suave', hint: 'Ritmo pausado, ideal para recados.' },
  { id: 'fun', label: 'Divertida', hint: 'Mais aguda e animada — a voz das figurinhas narradas.' },
];

export const AI_EXAMPLES = [
  { text: 'faz figurinha dessa foto', maps: '!f', hint: 'Envie junto a imagem' },
  { text: 'figurinha com som desse vídeo', maps: '!fs', hint: 'Envie junto o vídeo curto' },
  { text: 'figurinha falando: bom dia galera', maps: '!fst', hint: 'Voz humanizada' },
  { text: 'anima esse vídeo', maps: '!a', hint: 'Vídeo até 10s' },
  { text: 'baixa esse reel https://instagram.com/reel/…', maps: '!b', hint: 'Instagram, TikTok, YouTube' },
  { text: 'o que é buraco negro?', maps: '!p', hint: 'Pesquisa com resumo da IA' },
  { text: 'me explica o que é juros compostos', maps: '!ia', hint: 'Resposta direta da IA' },
];
