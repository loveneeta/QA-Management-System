import { WorkspaceFrame } from "@/components/WorkspaceFrame";
import { ManufacturingWorkspace } from "@/components/ManufacturingWorkspace";

export const dynamic = "force-dynamic";
export default function ManufacturingPage() {
  return <WorkspaceFrame><ManufacturingWorkspace/></WorkspaceFrame>;
}
