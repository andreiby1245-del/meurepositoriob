import type { Workspace, LogEntry } from '../lib/model';

export type WhatsAppConnectionStatus = 'disconnected' | 'connecting' | 'qr' | 'connected';

export type WhatsAppStateSnapshot = {
  status: WhatsAppConnectionStatus;
  qr: string | null;
  qrDataUrl: string | null;
  qrUpdatedAt: string | null;
  pairingCode: string | null;
  pairingPhone: string | null;
  pairingError: string | null;
  phone: string | null;
  userName: string | null;
  connectedAt: string | null;
  messagesHandled: number;
  lastError: string | null;
  recentEvents: LogEntry[];
};

export type WhatsAppController = {
  connect: (phone?: string) => Promise<WhatsAppStateSnapshot>;
  requestPairing: (phone: string) => Promise<WhatsAppStateSnapshot>;
  getGroups: () => Promise<Array<{ id: string; subject: string }>>;
  disconnect: () => Promise<WhatsAppStateSnapshot>;
  resetSession: (phone?: string) => Promise<WhatsAppStateSnapshot>;
  getState: () => WhatsAppStateSnapshot;
  getStore: () => unknown;
  getMemes: () => unknown;
  getAiMemory: () => unknown;
  getTaste: () => unknown;
};

export function parseCommandText(prefix: string, rawText: string): { name: string; args: string; text: string } | null;
export function extractIncomingPayload(rawMsg: unknown): { text: string; mediaTarget: { kind: 'image' | 'video'; media: Record<string, unknown>; downloadable: unknown } | null } | null;
export function createWhatsAppController(options: {
  authDir: string;
  getConfig: () => Pick<Workspace, 'settings' | 'commands' | 'modules'> | Promise<Pick<Workspace, 'settings' | 'commands' | 'modules'>>;
  onLog?: (entry: LogEntry) => void | Promise<void>;
  onQr?: (qr: string, qrDataUrl: string) => void;
  onStateChange?: (state: WhatsAppStateSnapshot) => void;
  onChannelForward?: (result: { id: string; jid: string }) => Promise<void> | void;
  socketFactory?: (ctx: { auth: unknown; saveCreds: () => Promise<void> }) => Promise<unknown> | unknown;
  mediaDownloader?: (target: { kind: 'image' | 'video'; media: Record<string, unknown>; downloadable: unknown }, maxBytes: number) => Promise<Buffer>;
  ttsGenerator?: (text: string, options?: { voicePreset?: string; humanize?: boolean }) => Promise<Buffer>;
  /** Substitui a IA com visão (usado em testes). */
  visionDescriber?: (input: { image: Buffer; settings: Record<string, unknown>; hint?: string }) => Promise<{ line: string; provider?: string } | null>;
  /** Armazenamento do ranking já criado (o painel local injeta o dele). */
  store?: unknown;
  /** Escolhedor de som para o !fsa (injetável em testes). */
  memeMatcher?: unknown;
  /** Pasta onde o ranking e os limites diários são gravados. Sem ela, ficam só em memória. */
  dataDir?: string;
}): WhatsAppController;
