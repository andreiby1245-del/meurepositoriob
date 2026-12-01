import { db } from '@/db';
import { workspaces } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { reply } from '@/bot/engine.mjs';
import { detectIntent, runAiAssistant } from '@/bot/ai.mjs';
import { normalizeChannels, normalizeChannelEntry } from '@/bot/channel.mjs';
import { resolveIntervals, resolvePoints, resolveLimits, upgradeBuiltinTexts } from '@/bot/defaults.mjs';
import {
  initialWorkspace, guideIds, zones, COMMAND_RENAMES, activeCommands,
  type Workspace, type LogEntry, type BotCommand, type BotSettings, type BotChannel, type VoicePreset,
} from './model';

export class InputError extends Error {}
const local = eq(workspaces.id, 'local');
const VOICE_IDS: VoicePreset[] = ['natural', 'warm', 'bright', 'calm', 'fun'];
const NOTIFY_MODES = ['smart', 'always', 'never'] as const;

/** Ajustes da versão 2.2 (voz inteligente, pontos, intervalos e limites). Chaves de IA não passam por aqui: no painel online elas vêm de variáveis de ambiente. */
function extraSettings(s: Partial<BotSettings>, fallback: Partial<BotSettings>) {
  const notify = NOTIFY_MODES.find(mode => mode === s.pointsNotify) ?? fallback.pointsNotify ?? 'smart';
  return {
    smartVoice: typeof s.smartVoice === 'boolean' ? s.smartVoice : fallback.smartVoice !== false,
    smartVoicePreset: VOICE_IDS.includes(s.smartVoicePreset as VoicePreset) ? (s.smartVoicePreset as VoicePreset) : (fallback.smartVoicePreset ?? 'fun'),
    stickerTextOverlay: typeof s.stickerTextOverlay === 'boolean' ? s.stickerTextOverlay : fallback.stickerTextOverlay === true,
    stickerFit: s.stickerFit === 'cover' || s.stickerFit === 'contain' ? s.stickerFit : (fallback.stickerFit === 'cover' ? 'cover' : 'contain'),
    welcomeImage: typeof s.welcomeImage === 'boolean' ? s.welcomeImage : fallback.welcomeImage !== false,
    tavilyKey: s.tavilyKey ? String(s.tavilyKey).trim().slice(0, 240) : (fallback.tavilyKey || undefined),
    serperKey: s.serperKey ? String(s.serperKey).trim().slice(0, 240) : (fallback.serperKey || undefined),
    pointsNotify: notify,
    strictCommands: typeof s.strictCommands === 'boolean' ? s.strictCommands : fallback.strictCommands !== false,
    gameAnswersWithoutPrefix: typeof s.gameAnswersWithoutPrefix === 'boolean' ? s.gameAnswersWithoutPrefix : fallback.gameAnswersWithoutPrefix === true,
    aiGroupLearning: typeof s.aiGroupLearning === 'boolean' ? s.aiGroupLearning : fallback.aiGroupLearning !== false,
    intervals: resolveIntervals({ intervals: s.intervals ?? fallback.intervals }),
    points: resolvePoints({ points: s.points ?? fallback.points }),
    limits: resolveLimits({ limits: s.limits ?? fallback.limits }),
  };
}

function normalizeSettings(raw: Partial<BotSettings> | undefined, fallback: BotSettings): BotSettings {
  const s = raw || {};
  const voice = VOICE_IDS.includes(s.voicePreset as VoicePreset) ? (s.voicePreset as VoicePreset) : (fallback.voicePreset || 'natural');
  return {
    name: String(s.name || fallback.name || 'Bmax 2.0').trim().slice(0, 40) || 'Bmax 2.0',
    author: String(s.author || fallback.author || 'Andrey').trim().slice(0, 60) || 'Andrey',
    prefix: String(s.prefix || fallback.prefix || '!').trim().slice(0, 3) || '!',
    greeting: String(s.greeting || fallback.greeting || '').trim().slice(0, 500) || 'Olá! Sou o Bmax 2.0. Envie !menu para começar.',
    timezone: zones.includes(String(s.timezone || fallback.timezone)) ? String(s.timezone || fallback.timezone) : 'America/Sao_Paulo',
    braveKey: s.braveKey ? String(s.braveKey).trim().slice(0, 200) : (fallback.braveKey || undefined),
    cookiesFile: s.cookiesFile ? String(s.cookiesFile).trim().slice(0, 300) : (fallback.cookiesFile || undefined),
    openaiKey: s.openaiKey ? String(s.openaiKey).trim().slice(0, 240) : (fallback.openaiKey || undefined),
    aiEnabled: typeof s.aiEnabled === 'boolean' ? s.aiEnabled : fallback.aiEnabled !== false,
    aiNaturalLanguage: typeof s.aiNaturalLanguage === 'boolean' ? s.aiNaturalLanguage : fallback.aiNaturalLanguage !== false,
    aiAutoSearch: typeof s.aiAutoSearch === 'boolean' ? s.aiAutoSearch : fallback.aiAutoSearch !== false,
    voicePreset: voice,
    voiceHumanized: typeof s.voiceHumanized === 'boolean' ? s.voiceHumanized : fallback.voiceHumanized !== false,
    pairingPhone: typeof s.pairingPhone === 'string' ? s.pairingPhone.replace(/\D/g, '').slice(0, 15) || undefined : fallback.pairingPhone,
    primaryGroupJid: typeof s.primaryGroupJid === 'string' && /^\d+(?:-\d+)?@g\.us$/.test(s.primaryGroupJid.trim())
      ? s.primaryGroupJid.trim() : fallback.primaryGroupJid,
    ...extraSettings(s, fallback),
  };
}

export async function getWorkspace(): Promise<Workspace> {
  let [row] = await db.select().from(workspaces).where(local);
  if (!row) {
    await db.insert(workspaces).values({ id: 'local', data: initialWorkspace() }).onConflictDoNothing();
    [row] = await db.select().from(workspaces).where(local);
  }
  const w = row.data;
  const defaults = initialWorkspace();
  let changed = false;

  if (!Array.isArray(w.modules)) { w.modules = []; changed = true; }
  if (!Array.isArray(w.commands)) { w.commands = []; changed = true; }
  if (!Array.isArray(w.logs)) { w.logs = []; changed = true; }
  if (!Array.isArray(w.completedSteps)) { w.completedSteps = []; changed = true; }
  if (!Array.isArray(w.channels)) { w.channels = []; changed = true; }
  else {
    const normalized = normalizeChannels(w.channels);
    if (JSON.stringify(normalized) !== JSON.stringify(w.channels)) { w.channels = normalized; changed = true; }
  }

  for (const defaultModule of defaults.modules) {
    if (!w.modules.some(item => item.id === defaultModule.id)) { w.modules.push(defaultModule); changed = true; }
  }

  // Rename legacy command names → short aliases
  for (const cmd of w.commands) {
    const rename = COMMAND_RENAMES[cmd.name];
    if (rename && rename !== cmd.name) {
      const clash = w.commands.find(c => c.name === rename && c.id !== cmd.id);
      if (!clash) {
        cmd.name = rename;
        if (rename === 'f') {
          cmd.description = 'Cria figurinha WebP com autoria a partir de foto enviada ou respondida.';
          cmd.response = `Envie uma foto com a legenda {{prefixo}}f [texto] ou responda a uma foto existente na conversa.`;
        }
        if (rename === 'a') {
          cmd.description = 'Transforma um vídeo MP4 curto (até 10s) em figurinha animada + som.';
          cmd.response = 'Envie, encaminhe ou responda a um vídeo MP4 curto com {{prefixo}}a (requer FFmpeg no PC).';
        }
        if (rename === 'b') {
          cmd.description = 'Baixa vídeos de Instagram Reels, TikTok e YouTube/Shorts (ou link .mp4).';
          cmd.response = 'Use {{prefixo}}b com o link do Reels/TikTok/Shorts. Requer yt-dlp instalado no PC.';
        }
        if (rename === 'p') {
          cmd.description = 'Pesquisa no Google (web + notícias) e devolve resumos com links.';
          cmd.response = 'Use {{prefixo}}p sua dúvida. Busca estilo Google com resultados da web e notícias.';
        }
        if (rename === 'fst') {
          cmd.description = 'Gera figurinha com som nativo falado a partir do texto escrito.';
          cmd.response = 'Escreva {{prefixo}}fst seguido do texto (ex: {{prefixo}}fst Bom dia galera!).';
        }
        if (rename === 'fs') {
          cmd.description = 'Transforma vídeo curto (até 10s) ou foto em figurinha com som nativo.';
        }
        cmd.id = rename === 'fs' ? 'fs' : rename;
        changed = true;
      } else if (cmd.name === 'figsom' || cmd.name === 'fstext') {
        w.commands = w.commands.filter(c => c.id !== cmd.id);
        changed = true;
      }
    }
  }

  for (const command of defaults.commands) {
    const existing = w.commands.find(item => item.name === command.name);
    if (!existing) {
      w.commands.push(command);
      changed = true;
    }
  }
  // Textos padrão que ninguém editou acompanham as novidades (ex.: !fs agora corta vídeos longos).
  if (upgradeBuiltinTexts(w.commands)) changed = true;

  const nextSettings = normalizeSettings(w.settings, defaults.settings);
  if (w.settings?.author === 'Desenvolvedor' || !w.settings?.author) {
    nextSettings.author = 'Andrey';
  }
  if (w.settings?.name === 'ForgeBot') {
    nextSettings.name = 'Bmax 2.0';
  }
  if (/ForgeBot/i.test(nextSettings.greeting)) {
    nextSettings.greeting = nextSettings.greeting.replace(/ForgeBot/gi, nextSettings.name || 'Bmax 2.0');
  }
  if (/Desenvolvedor/i.test(nextSettings.greeting) && nextSettings.author === 'Andrey') {
    nextSettings.greeting = nextSettings.greeting.replace(/Desenvolvedor/gi, 'Andrey');
  }
  if (JSON.stringify(nextSettings) !== JSON.stringify(w.settings)) {
    w.settings = nextSettings;
    changed = true;
  }

  const validGuideSteps = w.completedSteps.filter(step => guideIds.includes(step));
  if (validGuideSteps.length !== w.completedSteps.length) {
    w.completedSteps = validGuideSteps;
    changed = true;
  }

  if (changed) {
    w.logs.push({
      id: randomUUID(),
      at: new Date().toISOString(),
      level: 'OK',
      text: 'Workspace sincronizado: comandos, jogos (!rank !jogos) e ajustes da versão 2.2 em dia.',
    });
    w.logs = w.logs.slice(-200);
    await db.update(workspaces).set({ data: w, updatedAt: new Date() }).where(local);
  }
  return w;
}

export async function appendWorkspaceLog(entry: LogEntry): Promise<void> {
  await getWorkspace();
  await db.transaction(async tx => {
    const [row] = await tx.select().from(workspaces).where(local).for('update');
    if (!row) return;
    const w = row.data;
    w.logs.push({ id: entry.id || randomUUID(), at: entry.at || new Date().toISOString(), level: entry.level, text: entry.text });
    w.logs = w.logs.slice(-200);
    await tx.update(workspaces).set({ data: w, updatedAt: new Date() }).where(local);
  });
}

export async function markChannelForwarded(id: string, jid: string): Promise<void> {
  await getWorkspace();
  await db.transaction(async tx => {
    const [row] = await tx.select().from(workspaces).where(local).for('update');
    if (!row) return;
    const w = row.data;
    const channel = w.channels?.find(c => c.id === id);
    if (!channel) return;
    channel.resolvedJid = jid;
    channel.lastForwardAt = new Date().toISOString();
    channel.forwardCount = (channel.forwardCount || 0) + 1;
    await tx.update(workspaces).set({ data: w, updatedAt: new Date() }).where(local);
  });
}

function object(x: unknown): Record<string, unknown> {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new InputError('Formato de dados inválido.');
  return x as Record<string, unknown>;
}
function field(x: unknown, label: string, max: number) {
  if (typeof x !== 'string' || !x.trim() || x.trim().length > max) throw new InputError(`${label}: preencha de 1 a ${max} caracteres.`);
  return x.trim();
}
function log(w: Workspace, level: LogEntry['level'], text: string) {
  w.logs.push({ id: randomUUID(), at: new Date().toISOString(), level, text });
  w.logs = w.logs.slice(-200);
}

export async function updateWorkspace(payload: unknown): Promise<Workspace> {
  const a = object(payload);
  await getWorkspace();
  return db.transaction(async tx => {
    const [row] = await tx.select().from(workspaces).where(local).for('update');
    const w = row.data;
    switch (a.type) {
      case 'settings': {
        const s = object(a.settings);
        const prefix = field(s.prefix, 'Prefixo', 3);
        if (!/^[!./?#$%&*+~-]{1,3}$/.test(prefix)) throw new InputError('Use de 1 a 3 símbolos no prefixo, como ! ou /.');
        const zone = field(s.timezone, 'Fuso horário', 64);
        if (!zones.includes(zone)) throw new InputError('Fuso horário não disponível.');
        const voice = VOICE_IDS.includes(s.voicePreset as VoicePreset) ? (s.voicePreset as VoicePreset) : w.settings.voicePreset || 'natural';
        w.settings = {
          name: field(s.name, 'Nome', 40),
          author: field(s.author, 'Autoria', 60),
          greeting: field(s.greeting, 'Saudação', 500),
          prefix,
          timezone: zone,
          braveKey: typeof s.braveKey === 'string' ? s.braveKey.trim().slice(0, 200) || undefined : w.settings.braveKey,
          cookiesFile: typeof s.cookiesFile === 'string' ? s.cookiesFile.trim().slice(0, 300) || undefined : w.settings.cookiesFile,
          openaiKey: typeof s.openaiKey === 'string' ? s.openaiKey.trim().slice(0, 240) || undefined : w.settings.openaiKey,
          aiEnabled: typeof s.aiEnabled === 'boolean' ? s.aiEnabled : w.settings.aiEnabled !== false,
          aiNaturalLanguage: typeof s.aiNaturalLanguage === 'boolean' ? s.aiNaturalLanguage : w.settings.aiNaturalLanguage !== false,
          aiAutoSearch: typeof s.aiAutoSearch === 'boolean' ? s.aiAutoSearch : w.settings.aiAutoSearch !== false,
          voicePreset: voice,
          voiceHumanized: typeof s.voiceHumanized === 'boolean' ? s.voiceHumanized : w.settings.voiceHumanized !== false,
          pairingPhone: typeof s.pairingPhone === 'string' ? s.pairingPhone.replace(/\D/g, '').slice(0, 15) || undefined : w.settings.pairingPhone,
          primaryGroupJid: typeof s.primaryGroupJid === 'string' ? s.primaryGroupJid.trim().slice(0, 80) || undefined : w.settings.primaryGroupJid,
          ...extraSettings(s as Partial<BotSettings>, w.settings),
        };
        if (w.settings.pairingPhone && !/^\d{10,15}$/.test(w.settings.pairingPhone)) {
          throw new InputError('Número para o código: use de 10 a 15 dígitos incluindo DDI e DDD.');
        }
        if (w.settings.primaryGroupJid && !/^\d+(?:-\d+)?@g\.us$/.test(w.settings.primaryGroupJid)) {
          throw new InputError('Grupo principal inválido. Escolha um grupo conectado ou use um JID terminado em @g.us.');
        }
        log(w, 'OK', `Configurações de ${w.settings.name} salvas — IA e voz sincronizadas no bot.`);
        break;
      }
      case 'command.save': {
        const c = object(a.command);
        const name = field(c.name, 'Comando', 24).toLowerCase();
        if (!/^[a-z0-9][a-z0-9_-]*$/.test(name)) throw new InputError('Use letras sem acentos, números, hífen ou sublinhado no comando.');
        if (w.commands.some(x => x.name === name && x.id !== c.id)) throw new InputError('Já existe um comando com esse nome.');
        const mod = w.modules.find(m => m.id === c.module);
        if (!mod || typeof c.enabled !== 'boolean') throw new InputError('Configuração de comando inválida.');
        const existing = w.commands.find(x => x.id === c.id);
        if (c.id && !existing) throw new InputError('Comando não encontrado.');
        if (!existing && w.commands.length >= 100) throw new InputError('O limite deste workspace é de 100 comandos.');
        const command: BotCommand = {
          id: existing?.id ?? randomUUID(),
          name,
          description: field(c.description, 'Descrição', 120),
          response: field(c.response, 'Resposta', 2000),
          module: mod.id,
          enabled: c.enabled,
        };
        if (existing) w.commands[w.commands.indexOf(existing)] = command;
        else w.commands.push(command);
        log(w, 'OK', `Comando ${w.settings.prefix}${name} ${existing ? 'atualizado' : 'criado'} — ativo no bot na hora.`);
        break;
      }
      case 'command.toggle':
      case 'command.delete': {
        const c = w.commands.find(x => x.id === a.id);
        if (!c) throw new InputError('Comando não encontrado.');
        if (a.type === 'command.delete') {
          w.commands = w.commands.filter(x => x.id !== c.id);
          log(w, 'INFO', `Comando ${w.settings.prefix}${c.name} excluído do bot.`);
        } else {
          c.enabled = !c.enabled;
          log(w, 'INFO', `${w.settings.prefix}${c.name}: ${c.enabled ? 'ativado' : 'pausado'} no bot.`);
        }
        break;
      }
      case 'module.toggle': {
        const m = w.modules.find(x => x.id === a.id);
        if (!m) throw new InputError('Módulo não encontrado.');
        m.enabled = !m.enabled;
        log(w, 'INFO', `Módulo ${m.name} ${m.enabled ? 'ativado' : 'pausado'} — bot sincronizado.`);
        break;
      }
      case 'channel.save': {
        const raw = object(a.channel);
        const existing = raw.id ? w.channels.find(x => x.id === raw.id) : null;
        if (raw.id && !existing) throw new InputError('Canal não encontrado.');
        if (!existing && w.channels.length >= 20) throw new InputError('O limite é de 20 canais.');

        const label = field(raw.label ?? existing?.label, 'Nome do canal', 60);
        const target = field(raw.target ?? existing?.target, 'Destino do canal', 300);
        const normalized = normalizeChannelEntry({
          id: existing?.id ?? randomUUID(),
          label,
          target,
          enabled: typeof raw.enabled === 'boolean' ? raw.enabled : existing?.enabled !== false,
          forwardSoundStickers: typeof raw.forwardSoundStickers === 'boolean' ? raw.forwardSoundStickers : existing?.forwardSoundStickers !== false,
          forwardStickers: typeof raw.forwardStickers === 'boolean' ? raw.forwardStickers : existing?.forwardStickers === true,
          forwardVideos: typeof raw.forwardVideos === 'boolean' ? raw.forwardVideos : existing?.forwardVideos === true,
          onlyFromGroups: typeof raw.onlyFromGroups === 'boolean' ? raw.onlyFromGroups : existing?.onlyFromGroups !== false,
          credit: typeof raw.credit === 'boolean' ? raw.credit : existing?.credit !== false,
          createdAt: existing?.createdAt,
          resolvedJid: target === existing?.target ? existing?.resolvedJid : null,
          forwardCount: existing?.forwardCount ?? 0,
          lastForwardAt: existing?.lastForwardAt ?? null,
        });
        if (!normalized) throw new InputError('Destino inválido. Use um link de canal/grupo, o JID (…@newsletter) ou o nome do canal.');

        if (existing) w.channels[w.channels.indexOf(existing)] = normalized as BotChannel;
        else w.channels.push(normalized as BotChannel);
        log(w, 'OK', `Canal "${normalized.label}" ${existing ? 'atualizado' : 'adicionado'} — encaminhamento automático ativo.`);
        break;
      }
      case 'channel.toggle':
      case 'channel.delete': {
        const ch = w.channels.find(x => x.id === a.id);
        if (!ch) throw new InputError('Canal não encontrado.');
        if (a.type === 'channel.delete') {
          w.channels = w.channels.filter(x => x.id !== ch.id);
          log(w, 'INFO', `Canal "${ch.label}" removido do encaminhamento.`);
        } else {
          ch.enabled = !ch.enabled;
          log(w, 'INFO', `Canal "${ch.label}": ${ch.enabled ? 'ativado' : 'pausado'}.`);
        }
        break;
      }
      case 'ai.ask': {
        const text = field(a.input, 'Mensagem', 500);
        log(w, 'CMD', text);
        const settings = { ...w.settings, braveKey: w.settings.braveKey, openaiKey: w.settings.openaiKey };
        const result = await runAiAssistant({ text, context: {}, settings });
        if (result.mode === 'route' && result.command) {
          log(w, 'AI', `IA entendeu: "${text.slice(0, 48)}" → ${w.settings.prefix}${result.command} (${Math.round(result.confidence * 100)}%)`);
          const routed = reply(w, `${w.settings.prefix}${result.command}${result.args ? ' ' + result.args : ''}`);
          log(w, 'BOT', routed ?? `Comando ${w.settings.prefix}${result.command} acionado pela IA.`);
        } else {
          log(w, 'AI', `IA respondeu diretamente (intenção: ${result.intent}).`);
          log(w, 'BOT', result.reply || 'Sem resposta.');
        }
        break;
      }
      case 'test': {
        const text = field(a.input, 'Mensagem', 500);
        log(w, 'CMD', text);
        // Simula o modo "só comandos": o que não é prefixo + comando ativo é ignorado, como no WhatsApp.
        const strict = w.settings.strictCommands !== false;
        const typed = text.startsWith(w.settings.prefix) ? text.slice(w.settings.prefix.length).split(/\s+/)[0].toLowerCase() : null;
        if (strict && !(typed && activeCommands(w).some(c => c.name === typed))) {
          log(w, 'WARN', `Ignorada: no modo "só comandos" o bot só age em mensagens que começam com ${w.settings.prefix} e são um comando ativo.`);
          break;
        }
        const response = reply(w, text);
        if (response !== null) {
          log(w, 'BOT', response);
          break;
        }
        if (w.settings.aiEnabled !== false && w.settings.aiNaturalLanguage !== false) {
          const detected = detectIntent(text, {});
          if (detected.command && detected.confidence >= 0.62) {
            log(w, 'AI', `IA roteou para ${w.settings.prefix}${detected.command} (${Math.round(detected.confidence * 100)}% de confiança).`);
            const routed = reply(w, `${w.settings.prefix}${detected.command}${detected.args ? ' ' + detected.args : ''}`);
            log(w, 'BOT', routed ?? `Comando ${w.settings.prefix}${detected.command} acionado pela IA.`);
            break;
          }
        }
        log(w, 'WARN', `Mensagem sem comando. Comece com ${w.settings.prefix} ou fale naturalmente (ex.: "o que é IA?").`);
        break;
      }
      case 'guide.check': {
        if (typeof a.id !== 'string' || !guideIds.includes(a.id)) throw new InputError('Etapa inválida.');
        w.completedSteps = w.completedSteps.includes(a.id) ? w.completedSteps.filter(x => x !== a.id) : [...w.completedSteps, a.id];
        break;
      }
      default:
        throw new InputError('Ação desconhecida.');
    }
    await tx.update(workspaces).set({ data: w, updatedAt: new Date() }).where(local);
    return w;
  });
}
