import { CaseRecord } from "@/components/CaseRecord";

export default async function CapaRecordPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CaseRecord key={id} id={id}/>;
}
