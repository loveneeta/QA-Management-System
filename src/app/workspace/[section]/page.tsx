import { notFound } from "next/navigation";
import { DashboardShell } from "@/components/DashboardShell";

export const dynamic = "force-dynamic";
const sections = ["midline_qc", "rework", "final_qc", "reports", "launch"] as const;
type Section = typeof sections[number];

export default async function WorkspaceSection({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (!sections.includes(section as Section)) notFound();
  return <DashboardShell key={section} initialTab={section as Section}/>;
}
