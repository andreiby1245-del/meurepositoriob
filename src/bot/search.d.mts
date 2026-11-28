export function searchWeb(
  query: string,
  options?: {
    braveKey?: string;
    fetchTextImpl?: (url: string, options?: { accept?: string }) => Promise<string>;
    fetchJsonImpl?: (url: string, options?: { headers?: Record<string, string> }) => Promise<unknown>;
  },
): Promise<string>;
export function searchWebResults(
  query: string,
  options?: { braveKey?: string },
): Promise<Array<{ title: string; description?: string; url: string; source?: string }>>;
export function decodeEntities(value: unknown): string;
export function cleanResultUrl(raw: string): string | null;
export function renderGoogleResults(
  query: string,
  results: Array<{ title: string; description?: string; url: string; source?: string }>,
  instant?: { title: string; description: string; url: string; source?: string } | null,
  suggestions?: string[],
): string;
