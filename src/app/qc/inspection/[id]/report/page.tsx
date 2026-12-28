import { InspectionReportView } from "@/components/InspectionReportView";

export default async function InspectionReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <InspectionReportView key={id} id={id}/>;
}
