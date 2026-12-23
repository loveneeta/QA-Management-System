import { NextRequest } from "next/server";
import { updateFactoryRecord } from "@/lib/admin/factory-update";
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return updateFactoryRecord(req, (await params).id, "department");
}
