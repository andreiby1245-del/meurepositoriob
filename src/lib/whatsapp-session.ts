import path from 'node:path';
import { createWhatsAppController, type WhatsAppController, type WhatsAppStateSnapshot } from '@/bot/wa-client.mjs';
import { getWorkspace, appendWorkspaceLog, markChannelForwarded } from './workspace';

const globalForWa = globalThis as typeof globalThis & {
  __botforgeWaController?: WhatsAppController;
};

export function getWhatsAppController(): WhatsAppController {
  if (!globalForWa.__botforgeWaController) {
    globalForWa.__botforgeWaController = createWhatsAppController({
      authDir: path.join(process.cwd(), '.whatsapp-auth'),
      dataDir: path.join(process.cwd(), '.bmax-data'),
      getConfig: () => getWorkspace(),
      onLog: entry => appendWorkspaceLog(entry).catch(() => {}),
      onChannelForward: ({ id, jid }) => markChannelForwarded(id, jid).catch(() => {}),
    });
  }
  return globalForWa.__botforgeWaController;
}

export async function waitForQrOrOpen(controller: WhatsAppController, timeoutMs = 4500): Promise<WhatsAppStateSnapshot> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const current = controller.getState();
    if (current.status === 'qr' || current.status === 'connected' || current.lastError) {
      return current;
    }
    await new Promise(resolve => setTimeout(resolve, 180));
  }
  return controller.getState();
}
