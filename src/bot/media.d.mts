export type StickerMeta = { packName?: string; author?: string; width?: number; height?: number; soundSha256?: string; emojis?: string[] };
export type EncodedOpusResult = { ogg: Buffer; seconds: number; waveform: Uint8Array; sha256Base64: string };
export function escapeXml(value: unknown): string;
export function attachStickerMetadata(webpBuffer: Buffer, meta?: StickerMeta): Promise<Buffer>;
export type StickerFit = 'contain' | 'cover';
export const STICKER_FITS: StickerFit[];
export function normalizeFit(value: unknown): StickerFit;
export function stickerResize(fit?: unknown): Record<string, unknown>;
export function makeSticker(image: Buffer, caption?: string, meta?: StickerMeta, options?: { fit?: StickerFit }): Promise<Buffer>;
export function makeTextSticker(text: string, meta?: StickerMeta): Promise<Buffer>;
export function makeAnimatedCardFromImage(image: Buffer, caption?: string, meta?: StickerMeta, options?: { fit?: StickerFit }): Promise<Buffer>;
export function makeAnimatedTextSticker(text: string, meta?: StickerMeta): Promise<Buffer>;
export function renderVoiceCardFrames(seedText?: string, frames?: number): Promise<Buffer[]>;
export function makeVoiceCardSticker(meta?: StickerMeta, options?: { seed?: string | number }): Promise<Buffer>;
export function parseClipRange(text: unknown, maxSeconds?: number): { start: number; seconds: number } | null;
export function formatClock(totalSeconds: number): string;
export function trimVideoClip(video: Buffer, options?: { start?: number; seconds?: number }): Promise<Buffer>;
export const STICKER_SIZE: number;
export const stickerTimings: { record(kind: string, ms: number): void; summary(): Array<{ kind: string; count: number; avg: number; last: number }> };
export function stickerVideoFilter(fps: number, fit?: StickerFit): string;
export function makeAnimatedSticker(video: Buffer, meta?: StickerMeta, options?: { maxSeconds?: number; maxBytes?: number; allowSoundLimit?: boolean; fit?: StickerFit }): Promise<Buffer>;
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
export function extractVideoFrame(video: Buffer, options?: { maxSeconds?: number }): Promise<Buffer | null>;
export function extractVideoAudio(video: Buffer, options?: { maxSeconds?: number }): Promise<Buffer | null>;
export function isPublicIPv4(address: string): boolean;
export function downloadDirectMp4(url: string): Promise<{ buffer: Buffer; size: number; url: string }>;
