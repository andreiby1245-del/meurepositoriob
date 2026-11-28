/**
 * Bmax 2.0 — Encaminhamento automático de figurinhas com som para um Canal
 * Aceita convite público (chat.whatsapp.com/...), JID de canal (@newsletter)
 * ou nome salvo no Painel. O dono adiciona/remove canais sem reiniciar o bot.
 */

const INVITE_RE = /(?:https?:\/\/)?(?:chat\.whatsapp\.com|whatsapp\.com\/channel)\/([A-Za-z0-9_-]{10,})/i;
const NEWSLETTER_JID_RE = /^\d+@newsletter$/i;
const GROUP_JID_RE = /^\d+(-\d+)?@g\.us$/i;
const USER_JID_RE = /^\d+@s\.whatsapp\.net$/i;

export function parseChannelTarget(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;

  if (NEWSLETTER_JID_RE.test(value)) return { type: 'newsletter', jid: value };
  if (GROUP_JID_RE.test(value)) return { type: 'group', jid: value };
  if (USER_JID_RE.test(value)) return { type: 'user', jid: value };

  const invite = value.match(INVITE_RE);
  if (invite) return { type: 'invite', code: invite[1] };

  if (/^\d{12,}$/.test(value.replace(/\D/g, '')) && value.includes('@')) {
    return { type: 'newsletter', jid: value };
  }

  return { type: 'name', name: value };
}

export function normalizeChannelEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const id = String(entry.id || '').trim() || `ch_${Date.now().toString(36)}`;
  const label = String(entry.label || entry.name || 'Canal').trim().slice(0, 60) || 'Canal';
  const raw = String(entry.target || entry.jid || entry.invite || '').trim();
  const parsed = parseChannelTarget(raw);
  if (!parsed) return null;

  return {
    id,
    label,
    target: raw,
    type: parsed.type,
    jid: entry.jid && /\S+@\S+/.test(String(entry.jid)) ? String(entry.jid) : (parsed.jid || null),
    code: parsed.code || null,
    enabled: entry.enabled !== false,
    forwardSoundStickers: entry.forwardSoundStickers !== false,
    forwardStickers: entry.forwardStickers === true,
    forwardVideos: entry.forwardVideos === true,
    onlyFromGroups: entry.onlyFromGroups !== false,
    credit: entry.credit !== false,
    createdAt: entry.createdAt || new Date().toISOString(),
    resolvedJid: entry.resolvedJid || (parsed.jid || null),
    lastForwardAt: entry.lastForwardAt || null,
    forwardCount: Number(entry.forwardCount || 0),
  };
}

export function normalizeChannels(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const norm = normalizeChannelEntry(item);
    if (!norm) continue;
    const key = norm.resolvedJid || norm.target;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(norm);
    if (out.length >= 20) break;
  }
  return out;
}

export function channelsForEvent(channels, event) {
  const list = normalizeChannels(channels);
  const kind = event?.kind || 'sound_sticker';
  const fromGroup = event?.fromGroup === true;
  const primaryGroup = String(event?.primaryGroupJid || '').trim();
  const sourceGroup = String(event?.sourceGroupJid || '').trim();

  return list.filter(ch => {
    if (!ch.enabled) return false;
    if (ch.onlyFromGroups && (!fromGroup || !primaryGroup || sourceGroup !== primaryGroup)) return false;
    if (kind === 'sound_sticker' && !ch.forwardSoundStickers) return false;
    if (kind === 'sticker' && !ch.forwardStickers) return false;
    if (kind === 'video' && !ch.forwardVideos) return false;
    return true;
  });
}

export async function resolveChannelJid(sock, channel) {
  if (channel.resolvedJid) return channel.resolvedJid;
  if (channel.jid) return channel.jid;

  if (channel.type === 'invite' && channel.code) {
    if (typeof sock.newsletterMetadata === 'function') {
      try {
        const meta = await sock.newsletterMetadata('invite', channel.code);
        if (meta?.id) return meta.id;
      } catch {}
    }
    if (typeof sock.groupAcceptInvite === 'function') {
      try {
        const jid = await sock.groupAcceptInvite(channel.code);
        if (jid) return jid;
      } catch {}
    }
    if (typeof sock.groupGetInviteInfo === 'function') {
      try {
        const info = await sock.groupGetInviteInfo(channel.code);
        if (info?.id) return info.id;
      } catch {}
    }
    return null;
  }

  if (channel.type === 'name' && typeof sock.newsletterFetchAllParticipating === 'function') {
    try {
      const all = await sock.newsletterFetchAllParticipating();
      const wanted = String(channel.name || channel.label || '').toLowerCase().trim();
      for (const [jid, meta] of Object.entries(all || {})) {
        const name = String(meta?.name || meta?.thread_metadata?.name || '').toLowerCase();
        if (name && (name === wanted || name.includes(wanted))) return jid;
      }
    } catch {}
  }

  return null;
}

export function buildForwardCaption(channel, event, settings) {
  if (channel.credit === false) return undefined;
  const who = event?.senderName ? `*${event.senderName}*` : 'um membro';
  const where = event?.groupName ? `no grupo *${event.groupName}*` : 'no WhatsApp';
  const bot = settings?.name || 'Bmax 2.0';
  const author = settings?.author || 'Andrey';
  return `🔊 Figurinha com som criada por ${who} ${where}\n_${bot} · ${author}_`;
}

/**
 * Encaminha a mídia gerada para todos os canais configurados.
 * Nunca lança: falhas são reportadas no retorno para log.
 */
export async function forwardToChannels({
  sock,
  channels,
  event,
  settings,
  sendContent,
  logger,
}) {
  const targets = channelsForEvent(channels, event);
  if (!targets.length) return { sent: 0, results: [] };

  const results = [];
  for (const channel of targets) {
    try {
      const jid = await resolveChannelJid(sock, channel);
      if (!jid) {
        results.push({ id: channel.id, label: channel.label, ok: false, error: 'Canal não encontrado. Confira o link/JID no Painel.' });
        continue;
      }

      const caption = buildForwardCaption(channel, event, settings);
      if (caption) {
        await sock.sendMessage(jid, { text: caption }).catch(() => {});
      }

      await sendContent(jid, channel);

      channel.resolvedJid = jid;
      channel.lastForwardAt = new Date().toISOString();
      channel.forwardCount = Number(channel.forwardCount || 0) + 1;

      results.push({ id: channel.id, label: channel.label, ok: true, jid });
      logger?.('OK', `Figurinha encaminhada ao canal "${channel.label}".`);
    } catch (error) {
      const msg = String(error?.message || error).slice(0, 180);
      results.push({ id: channel.id, label: channel.label, ok: false, error: msg });
      logger?.('WARN', `Falha ao encaminhar para "${channel.label}": ${msg}`);
    }
  }

  return { sent: results.filter(r => r.ok).length, results };
}

export function channelStatusLabel(channel) {
  if (!channel) return '—';
  if (channel.resolvedJid) return 'Pronto';
  if (channel.type === 'invite') return 'Convite pendente';
  if (channel.type === 'name') return 'Buscar por nome';
  return 'Configurado';
}

export function describeChannelKind(channel) {
  const map = {
    newsletter: 'Canal do WhatsApp',
    group: 'Grupo',
    user: 'Conversa privada',
    invite: 'Link de convite',
    name: 'Nome do canal',
  };
  return map[channel?.type] || 'Destino';
}
