export type ChannelEntry = {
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

export type ForwardEvent = {
  kind: 'sound_sticker' | 'sticker' | 'video';
  fromGroup: boolean;
  sourceGroupJid?: string;
  primaryGroupJid?: string;
  senderName?: string;
  groupName?: string;
};

export function parseChannelTarget(raw: string): { type: string; jid?: string; code?: string; name?: string } | null;
export function normalizeChannelEntry(entry: unknown): ChannelEntry | null;
export function normalizeChannels(list: unknown): ChannelEntry[];
export function channelsForEvent(channels: unknown, event: ForwardEvent): ChannelEntry[];
export function resolveChannelJid(sock: unknown, channel: ChannelEntry): Promise<string | null>;
export function buildForwardCaption(channel: ChannelEntry, event: ForwardEvent, settings: Record<string, unknown>): string | undefined;
export function forwardToChannels(options: {
  sock: unknown;
  channels: unknown;
  event: ForwardEvent;
  settings?: Record<string, unknown>;
  sendContent: (jid: string, channel: ChannelEntry) => Promise<unknown>;
  logger?: (level: string, text: string) => void;
}): Promise<{ sent: number; results: Array<{ id: string; label: string; ok: boolean; jid?: string; error?: string }> }>;
export function channelStatusLabel(channel: ChannelEntry): string;
export function describeChannelKind(channel: ChannelEntry): string;
