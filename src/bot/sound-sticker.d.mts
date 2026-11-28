export function installSoundStickerCodec(proto: unknown): boolean;
export function buildSoundStickerEnvelope(options: {
  proto: unknown;
  generateWAMessageFromContent: Function;
  jid: string;
  stickerMessage: Record<string, unknown>;
  audioMessage: Record<string, unknown>;
  quoted?: unknown;
  userJid?: string;
}): { key: { id: string; remoteJid?: string }; message: unknown };
