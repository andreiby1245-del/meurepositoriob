export type Intervals = {
  sticker: number;
  soundSticker: number;
  download: number;
  search: number;
  ai: number;
  game: number;
  burstPerMinute: number;
  replyDelayMin: number;
  replyDelayMax: number;
  mediaWindow: number;
};
export type PointsConfig = {
  sticker: number;
  animated: number;
  soundSticker: number;
  download: number;
  gameEasy: number;
  gameMedium: number;
  gameHard: number;
  dailyMediaCap: number;
};
export type Limits = { aiDaily: number; visionDaily: number };
export type UpdateSettings = {
  source: 'github' | 'url';
  repo: string;
  branch: string;
  path: string;
  url: string;
  auto: boolean;
  checkMinutes: number;
};
type SettingsLike = { intervals?: unknown; points?: unknown; limits?: unknown; update?: unknown } | null | undefined;

export const BUILTIN_MODULES: Array<{ id: string; name: string; enabled: boolean; description: string }>;
export const BUILTIN_COMMANDS: Array<{ id: string; name: string; module: string; enabled: boolean; description: string; response: string }>;
export const DEFAULT_INTERVALS: Intervals;
export const DEFAULT_POINTS: PointsConfig;
export const DEFAULT_LIMITS: Limits;
export const DEFAULT_UPDATE: UpdateSettings;
export const VOICE_PRESET_IDS: string[];
export const POINTS_NOTIFY_MODES: string[];
export function resolveIntervals(settings?: SettingsLike): Intervals;
export function resolvePoints(settings?: SettingsLike): PointsConfig;
export function resolveLimits(settings?: SettingsLike): Limits;
export function resolveUpdate(settings?: SettingsLike): UpdateSettings;
export function migrateConfig<T>(config: T): { config: T; changed: boolean; added: string[] };
export function upgradeBuiltinTexts(commands: Array<{ id: string; name: string; description: string; response: string }>): boolean;
