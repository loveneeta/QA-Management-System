import { ComplaintRecord } from "@/components/ComplaintRecord";

export default async function ComplaintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ComplaintRecord key={id} id={id}/>;
}
