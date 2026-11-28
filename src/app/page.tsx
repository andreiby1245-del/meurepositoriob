import { getWorkspace } from '@/lib/workspace';
import { WorkspaceApp } from '@/components/workspace-app';

export const dynamic = 'force-dynamic';
export default async function HomePage() {
  const workspace = await getWorkspace();
  return <WorkspaceApp initial={workspace} nodeVersion={process.versions.node}/>;
}
