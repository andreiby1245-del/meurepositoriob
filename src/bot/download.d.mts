export type PlatformInfo = { id: string; re: RegExp; label: string };
export type DownloadResult = {
  buffer: Buffer;
  size: number;
  platform: string;
  platformId?: string;
  title?: string;
  url: string;
  ext?: string;
};
export function detectPlatform(rawUrl: string): PlatformInfo | null;
export function isPlatformUrl(rawUrl: string): boolean;
export function downloadPlatformVideo(
  rawUrl: string,
  options?: {
    maxBytes?: number;
    timeout?: number;
    cookiesFile?: string;
    prefix?: string;
    runImpl?: (args: string[], platform: PlatformInfo, dir: string, outTemplate: string) => Promise<DownloadResult>;
  },
): Promise<DownloadResult>;
export function downloadDirectMp4(input: string): Promise<DownloadResult>;
export function downloadVideo(
  rawUrl: string,
  options?: { prefix?: string; maxBytes?: number; cookiesFile?: string; runImpl?: (args: string[], platform: PlatformInfo, dir: string, outTemplate: string) => Promise<DownloadResult> },
): Promise<DownloadResult>;
export function isPublicIPv4(address: string): boolean;
export function ytDlpPath(): string;
export function friendlyYtError(stderr: string, platform?: string): string;
