import { WorkspaceFrame } from "@/components/WorkspaceFrame";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <WorkspaceFrame>{children}</WorkspaceFrame>;
}
