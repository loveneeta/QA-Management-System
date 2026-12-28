import { InspectionWorkspace } from "@/components/InspectionWorkspace";

export default async function InspectionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <InspectionWorkspace key={id} id={id}/>;
}
