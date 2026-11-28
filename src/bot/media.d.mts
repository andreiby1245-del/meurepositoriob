export type StickerMeta = { packName?: string; author?: string; width?: number; height?: number; soundSha256?: string; emojis?: string[] };
export type EncodedOpusResult = { ogg: Buffer; seconds: number; waveform: Uint8Array; sha256Base64: string };
export function escapeXml(value: unknown): string;
export function attachStickerMetadata(webpBuffer: Buffer, meta?: StickerMeta): Promise<Buffer>;
export function makeSticker(image: Buffer, caption?: string, meta?: StickerMeta): Promise<Buffer>;
export function makeTextSticker(text: string, meta?: StickerMeta): Promise<Buffer>;
export function makeAnimatedCardFromImage(image: Buffer, caption?: string, meta?: StickerMeta): Promise<Buffer>;
export function makeAnimatedTextSticker(text: string, meta?: StickerMeta): Promise<Buffer>;
export function makeAnimatedSticker(video: Buffer, meta?: StickerMeta, options?: { maxSeconds?: number; maxBytes?: number; allowSoundLimit?: boolean }): Promise<Buffer>;
export function waveformFromPcm(pcm: Buffer, bars?: number): Uint8Array;
export function encodeOggOpusForSoundSticker(mediaBuffer: Buffer, options?: { ext?: string; maxSeconds?: number; allowMissingAudio?: boolean }): Promise<EncodedOpusResult | null>;
export function makeChimeOgg(): Promise<EncodedOpusResult | null>;
export function makeChime(): Promise<Buffer>;
export function humanizeTextForSpeech(raw: string): string;
export function buildHumanVoiceFilter(preset?: string): string;
export function textToSpeechMp3(
  text: string,
  options?: {
    lang?: string;
    fetchImpl?: typeof fetch;
    voicePreset?: 'natural' | 'warm' | 'bright' | 'calm' | string;
    preset?: string;
    humanize?: boolean;
    slow?: boolean;
  },
): Promise<Buffer>;
export const VOICE_PRESETS: Array<{ id: string; label: string; description: string }>;
export function extractVideoAudio(video: Buffer, options?: { maxSeconds?: number }): Promise<Buffer | null>;
export function isPublicIPv4(address: string): boolean;
export function downloadDirectMp4(url: string): Promise<{ buffer: Buffer; size: number; url: string }>;
export function makeTalkingImageSticker(image: Buffer, meta?: StickerMeta): Promise<Buffer>;
export function makeVoiceFaceSticker(mood?: string, meta?: StickerMeta): Promise<Buffer>;
export function parseStartTime(raw: string): number | null;
export function trimVideoForSticker(video: Buffer, options?: { maxSeconds?: number; start?: number; totalSeconds?: number }): Promise<{ buffer: Buffer; start: number; seconds: number; trimmed: boolean; total: number }>;
