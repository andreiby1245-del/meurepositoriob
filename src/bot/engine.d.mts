import type { Workspace } from '../lib/model';
export function reply(config: Pick<Workspace, 'settings' | 'commands' | 'modules'>, input: string): string | null;
