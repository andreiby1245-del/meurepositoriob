export type DetectedIntent = {
  intent: string;
  command: string | null;
  args: string;
  confidence: number;
  needsMedia?: string;
  hasUrl: boolean;
  url: string | null;
  raw: string;
};

export type AiResult = {
  mode: 'route' | 'reply';
  command: string | null;
  args: string;
  intent: string;
  confidence: number;
  reply: string | null;
  usedLlm?: boolean;
  provider?: string;
};

export type SearchResult = { title: string; description?: string; url: string; source?: string };

export function normalizeText(input: unknown): string;
export function extractKeywords(query: string, max?: number): string[];
export function stickerCaptionFromRequest(text: string): string;
export function matchCustomCommand(
  text: string,
  commands?: Array<{ name: string; description?: string; enabled: boolean; module: string }>,
  modules?: Array<{ id: string; enabled: boolean }>,
): { command: string; confidence: number } | null;
export function expandQuery(query: string): string[];
export function detectIntent(text: string, context?: { hasImage?: boolean; hasVideo?: boolean }): DetectedIntent;
export function buildResearchQuery(userText: string, history?: string[]): string;
export function localKnowledgeAnswer(text: string, ctx: { name: string; author: string; prefix: string }): string | null;
export function summarizeForWhatsApp(results: SearchResult[], query: string, maxChars?: number): string | null;
export function tidyChatReply(text: string, maxChars?: number): string;
export function isContinuationRequest(text: string): boolean;
export function askOpenAI(prompt: string, options?: { apiKey?: string; model?: string }): Promise<string | null>;
export function runAiAssistant(options: {
  text: string;
  context?: { hasImage?: boolean; hasVideo?: boolean };
  settings?: { name?: string; author?: string; prefix?: string; greeting?: string; openaiKey?: string; braveKey?: string; groqKey?: string; geminiKey?: string; openrouterKey?: string; nvidiaKey?: string; mistralKey?: string; sambanovaKey?: string; aiKeylessFallback?: boolean; aiAutoSearch?: boolean };
  searchImpl?: (query: string, options?: { raw?: boolean; settings?: Record<string, unknown> }) => Promise<SearchResult[] | string>;
  history?: string[];
  memory?: Array<{ role: 'user' | 'assistant'; content: string }>;
  groupContext?: string;
  allowLlm?: boolean;
  explicit?: boolean;
}): Promise<AiResult>;
export const INTENT_PATTERNS: Array<{ intent: string; command: string | null; weight: number; patterns: RegExp[] }>;
export const STOPWORDS: Set<string>;
