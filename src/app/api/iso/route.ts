import { NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { answer, body, handle, Refused, type Caller } from "@/lib/api/handler";
import { confirmSigner, recordSignature, SignatureError, signatureErrorBody } from "@/lib/auth/esignature";
import { isoAction, needIso, readiness, reviewFigures, type IsoAction } from "@/lib/iso/service";
import { STARTERS } from "@/lib/iso/starters";

const ANYONE = ["iso:read", "training:read_own"];
const many = async (c: PoolClient, sql: string, v: unknown[]) => (await c.query(sql, v)).rows;

/** ?part= overview, documents, training, audits, reviews, objectives, risks, suppliers or feedback. Everyone sees their own reading list. */
export async function GET(req: NextRequest) {
  const part = req.nextUrl.searchParams.get("part") || "training";
  return handle(req, ANYONE, async (c, me) => {
    await needIso(c); const t = me.tenantId, reads = me.can("iso:read"), manages = me.can("iso:manage");
    if (part !== "training" && !reads) throw new Refused("Your role cannot open this.", 403);
    const data: Record<string, unknown> = { canRead: reads, canManage: manages, userId: me.userId };
    if (reads) data.people = await many(c, "SELECT u.id,u.full_name FROM tenant_memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=$1 AND m.status='active' AND u.status='active' ORDER BY u.full_name LIMIT 1000", [t]);
    if (part === "overview") data.clauses = await readiness(c, t);
    if (part === "documents") data.documents = await many(c, `SELECT d.id,d.code,d.title,d.kind,d.version,d.body,d.status,d.created_by,a.full_name author,p.full_name approver,d.approved_at,d.created_at,
        (SELECT count(*)::int FROM training_assignments x WHERE x.tenant_id=d.tenant_id AND x.document_id=d.id) assigned,(SELECT count(*)::int FROM training_assignments x WHERE x.tenant_id=d.tenant_id AND x.document_id=d.id AND x.completed_at IS NOT NULL) finished
      FROM controlled_documents d JOIN users a ON a.id=d.created_by LEFT JOIN users p ON p.id=d.approved_by WHERE d.tenant_id=$1 ORDER BY d.code,d.version DESC LIMIT 1000`, [t]);
    if (part === "training") {
      data.mine = await many(c, "SELECT x.id,x.due_date,x.completed_at,d.code,d.title,d.version,d.body,d.status FROM training_assignments x JOIN controlled_documents d ON d.id=x.document_id WHERE x.tenant_id=$1 AND x.user_id=$2 ORDER BY x.completed_at NULLS FIRST,x.due_date LIMIT 200", [t, me.userId]);
      if (reads) data.all = await many(c, "SELECT x.id,x.due_date,x.completed_at,u.full_name,d.code,d.title,d.version FROM training_assignments x JOIN controlled_documents d ON d.id=x.document_id JOIN users u ON u.id=x.user_id WHERE x.tenant_id=$1 ORDER BY x.completed_at DESC NULLS FIRST,x.due_date LIMIT 1000", [t]);
    }
    if (part === "audits") {
      data.audits = await many(c, "SELECT a.id,a.title,a.scope,a.planned_date,a.auditor_id,a.status,a.conclusion,a.closed_at,u.full_name auditor FROM internal_audits a JOIN users u ON u.id=a.auditor_id WHERE a.tenant_id=$1 ORDER BY a.planned_date DESC LIMIT 300", [t]);
      data.findings = await many(c, "SELECT f.id,f.audit_id,f.description,f.severity,f.action_owner_id,f.due_date,f.action_note,f.closed_at,u.full_name owner FROM audit_findings f JOIN users u ON u.id=f.action_owner_id WHERE f.tenant_id=$1 ORDER BY f.created_at LIMIT 3000", [t]);
    }
    if (part === "reviews") {
      data.reviews = await many(c, "SELECT r.id,r.period_start,r.period_end,r.summary,r.snapshot,r.status,r.closed_at,u.full_name closed_by FROM management_reviews r LEFT JOIN users u ON u.id=r.closed_by WHERE r.tenant_id=$1 ORDER BY r.period_end DESC LIMIT 100", [t]);
      data.actions = await many(c, "SELECT a.id,a.review_id,a.description,a.owner_id,a.due_date,a.completed_at,a.completion_note,u.full_name owner FROM management_review_actions a JOIN users u ON u.id=a.owner_id WHERE a.tenant_id=$1 ORDER BY a.due_date LIMIT 2000", [t]);
    }
    if (part === "objectives") data.objectives = await many(c, "SELECT o.*,u.full_name owner FROM quality_objectives o JOIN users u ON u.id=o.owner_id WHERE o.tenant_id=$1 ORDER BY (o.status='active') DESC,o.due_date LIMIT 500", [t]);
    if (part === "risks") data.risks = await many(c, "SELECT r.*,r.likelihood*r.severity score,u.full_name owner FROM quality_risks r JOIN users u ON u.id=r.owner_id WHERE r.tenant_id=$1 ORDER BY (r.status='closed'),r.likelihood*r.severity DESC,r.due_date LIMIT 500", [t]);
    if (part === "suppliers") {
      data.suppliers = await many(c, `SELECT s.id,s.name,s.contact,q.status,q.material_scope,q.documentation,q.sample_review,q.decision_note,q.reviewed_at,q.reviewer FROM manufacturing_suppliers s
        LEFT JOIN LATERAL (SELECT x.*,u.full_name reviewer FROM supplier_qualifications x JOIN users u ON u.id=x.reviewed_by WHERE x.tenant_id=s.tenant_id AND x.supplier_id=s.id ORDER BY x.reviewed_at DESC LIMIT 1) q ON true WHERE s.tenant_id=$1 ORDER BY s.name LIMIT 1000`, [t]);
      data.scars = await many(c, "SELECT x.*,u.full_name owner FROM supplier_scars x JOIN users u ON u.id=x.owner_id WHERE x.tenant_id=$1 ORDER BY (x.status='closed'),x.due_date LIMIT 1000", [t]);
    }
    if (part === "feedback") {
      if (!me.can("customers:read")) throw new Refused("Your role cannot see customers.", 403);
      data.feedback = await many(c, "SELECT f.id,f.customer_id,f.received_on,f.score,f.channel,f.comment,k.name customer FROM customer_feedback f JOIN customers k ON k.id=f.customer_id WHERE f.tenant_id=$1 ORDER BY f.received_on DESC,f.created_at DESC LIMIT 500", [t]);
      data.customers = await many(c, "SELECT id,name FROM customers WHERE tenant_id=$1 AND status='active' ORDER BY name LIMIT 2000", [t]);
    }
    return { body: data };
  });
}

/** Saving, in one place, so that every change passes the same checks. */
export async function POST(req: NextRequest) {
  try {
    return await handle(req, ANYONE, async (c, me) => { await needIso(c); const v = await body<IsoAction>(req, isoAction, "Fill in every required box."); const done = await save(req, c, me, v);
      return { body: { success: true, id: done.id }, audit: { action: `ISO_${v.action.replace(/[A-Z]/g, "_$&").toUpperCase()}`, entityType: done.type, entityId: done.id, changes: done.changes } }; });
  } catch (error) { if (error instanceof SignatureError) return answer(signatureErrorBody(error), error.status); throw error; }
}

type Done = { id: string; type: string; changes?: Record<string, unknown> };
async function save(req: NextRequest, c: PoolClient, me: Caller, v: IsoAction): Promise<Done> {
  const t = me.tenantId, u = me.userId, manages = me.can("iso:manage");
  const one = async (sql: string, p: unknown[], missing = "This record no longer exists, or it can no longer be changed.") => { const r = (await c.query(sql, p)).rows[0]; if (!r) throw new Refused(missing, 409); return r; };
  const mine = async (table: string, id: string, column = "id") => one(`SELECT * FROM ${table} WHERE tenant_id=$1 AND ${column}=$2 FOR UPDATE`, [t, id]);
  const member = async (id: string) => { if (!(await c.query("SELECT 1 FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2 AND status='active'", [t, id])).rowCount) throw new Refused("Choose somebody on your team."); };
  if ("ownerId" in v) await member(v.ownerId);

  // Work given to a person can be finished by that person, whatever their role.
  if (v.action === "read") {
    await one("UPDATE training_assignments x SET completed_at=now() FROM controlled_documents d WHERE x.tenant_id=$1 AND x.id=$2 AND x.user_id=$3 AND x.completed_at IS NULL AND d.id=x.document_id RETURNING x.id", [t, v.id, u]);
    return { id: v.id, type: "training" };
  }
  if (v.action === "closeFinding") {
    const f = await mine("audit_findings", v.id); if (f.closed_at) throw new Refused("This finding is already closed.", 409);
    if (!manages && f.action_owner_id !== u) throw new Refused("Only its owner or a QA manager can close this finding.", 403);
    await c.query("UPDATE audit_findings SET action_note=$3,closed_at=now() WHERE tenant_id=$1 AND id=$2", [t, v.id, v.note]); return { id: v.id, type: "audit_finding" };
  }
  if (v.action === "doneReviewAction") {
    const a = await mine("management_review_actions", v.id); if (a.completed_at) throw new Refused("This action is already done.", 409);
    if (!manages && a.owner_id !== u) throw new Refused("Only its owner or a QA manager can finish this action.", 403);
    await c.query("UPDATE management_review_actions SET completed_at=now(),completion_note=$3 WHERE tenant_id=$1 AND id=$2", [t, v.id, v.note]); return { id: v.id, type: "management_review_action" };
  }
  if (v.action === "finding" || v.action === "closeAudit") {
    const a = await mine("internal_audits", v.action === "finding" ? v.auditId : v.id);
    if (!manages && a.auditor_id !== u) throw new Refused("Only the auditor or a QA manager can do this.", 403);
    if (a.status === "closed") throw new Refused("This audit is closed.", 409);
    if (v.action === "closeAudit") {
      if ((await c.query("SELECT 1 FROM audit_findings WHERE tenant_id=$1 AND audit_id=$2 AND closed_at IS NULL LIMIT 1", [t, v.id])).rowCount) throw new Refused("Close every finding first.", 409);
      await c.query("UPDATE internal_audits SET status='closed',conclusion=$3,closed_at=now(),updated_at=now() WHERE tenant_id=$1 AND id=$2", [t, v.id, v.conclusion]); return { id: v.id, type: "internal_audit" };
    }
    await c.query("UPDATE internal_audits SET status='in_progress',updated_at=now() WHERE tenant_id=$1 AND id=$2", [t, a.id]);
    const f = v.id ? await one("UPDATE audit_findings SET description=$3,severity=$4,action_owner_id=$5,due_date=$6 WHERE tenant_id=$1 AND id=$2 AND audit_id=$7 AND closed_at IS NULL RETURNING id", [t, v.id, v.description, v.severity, v.ownerId, v.dueDate, a.id])
      : await one("INSERT INTO audit_findings(tenant_id,audit_id,description,severity,action_owner_id,due_date,recorded_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id", [t, a.id, v.description, v.severity, v.ownerId, v.dueDate, u]);
    return { id: f.id, type: "audit_finding" };
  }
  if (!manages) throw new Refused("Your role cannot change these records.", 403);

  switch (v.action) {
    case "starters": {
      let last = "";
      for (const s of STARTERS) last = (await c.query("INSERT INTO controlled_documents(tenant_id,code,title,kind,version,body,created_by) VALUES($1,$2,$3,$4,1,$5,$6) ON CONFLICT (tenant_id,code,version) DO NOTHING RETURNING id", [t, s.code, s.title, s.kind, s.body, u])).rows[0]?.id || last;
      if (!last) throw new Refused("The starter documents are already here.", 409); return { id: last, type: "controlled_document" };
    }
    case "document": {
      const code = v.code.toUpperCase();
      if (v.id) { const d = await one("UPDATE controlled_documents SET code=$3,title=$4,kind=$5,body=$6 WHERE tenant_id=$1 AND id=$2 AND status='draft' RETURNING id", [t, v.id, code, v.title, v.kind, v.body], "Only a draft can be edited. Write a new version instead."); return { id: d.id, type: "controlled_document" }; }
      if ((await c.query("SELECT 1 FROM controlled_documents WHERE tenant_id=$1 AND code=$2 AND status='draft'", [t, code])).rowCount) throw new Refused(`${code} already has a draft. Edit that one.`, 409);
      const d = await one("INSERT INTO controlled_documents(tenant_id,code,title,kind,version,body,created_by) SELECT $1,$2,$3,$4,coalesce(max(version),0)+1,$5,$6 FROM controlled_documents WHERE tenant_id=$1 AND code=$2 RETURNING id,version", [t, code, v.title, v.kind, v.body, u]);
      return { id: d.id, type: "controlled_document", changes: { code, version: d.version } };
    }
    case "approveDocument": {
      const d = await mine("controlled_documents", v.id);
      if (d.status !== "draft") throw new Refused("This version is already approved.", 409);
      if (d.created_by === u) throw new Refused("Somebody else must approve what you wrote.", 409);
      if (/\[[^\]\n]{2,}\]/.test(d.body)) throw new Refused("Fill in the parts in [square brackets] before approving.", 409);
      const signature = await confirmSigner(req, { tenantId: t, userId: u, roleId: me.roleId }, v.password);
      await c.query("UPDATE controlled_documents SET status='superseded' WHERE tenant_id=$1 AND code=$2 AND status='approved'", [t, d.code]);
      await c.query("UPDATE controlled_documents SET status='approved',approved_by=$3,approved_at=now() WHERE tenant_id=$1 AND id=$2", [t, v.id, u]);
      await recordSignature(c, t, signature, { entityType: "controlled_document", entityId: v.id, meaning: `Approved ${d.code} version ${d.version}` });
      return { id: v.id, type: "controlled_document", changes: { code: d.code, version: d.version } };
    }
    case "assign": {
      await one("SELECT 1 FROM controlled_documents WHERE tenant_id=$1 AND id=$2 AND status='approved'", [t, v.id], "Approve the document before asking people to read it.");
      const r = await c.query("INSERT INTO training_assignments(tenant_id,document_id,user_id,due_date,assigned_by) SELECT $1,$2,m.user_id,$4,$5 FROM tenant_memberships m WHERE m.tenant_id=$1 AND m.status='active' AND m.user_id=ANY($3::uuid[]) ON CONFLICT (tenant_id,document_id,user_id) DO UPDATE SET due_date=EXCLUDED.due_date WHERE training_assignments.completed_at IS NULL RETURNING user_id", [t, v.id, v.userIds, v.dueDate, u]);
      await c.query(`INSERT INTO quality_notifications(tenant_id,user_id,kind,message,dedupe_key) SELECT $1,x,'training',$3,'training:'||$4::text FROM unnest($2::uuid[]) x ON CONFLICT (tenant_id,user_id,dedupe_key) DO NOTHING`, [t, r.rows.map((x) => x.user_id), `Please read a document by ${v.dueDate}`, v.id]);
      return { id: v.id, type: "controlled_document", changes: { people: r.rowCount } };
    }
    case "objective": {
      const p = [t, v.title, v.measure, v.target, v.current || null, v.ownerId, v.dueDate, v.status];
      const r = v.id ? await one("UPDATE quality_objectives SET title=$2,measure=$3,target=$4,current_value=$5,owner_id=$6,due_date=$7,status=$8,updated_at=now() WHERE tenant_id=$1 AND id=$9 RETURNING id", [...p, v.id])
        : await one("INSERT INTO quality_objectives(tenant_id,title,measure,target,current_value,owner_id,due_date,status,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id", [...p, u]);
      return { id: r.id, type: "quality_objective", changes: { target: v.target, current: v.current, status: v.status } };
    }
    case "risk": {
      const checked = v.status === "verified" || v.status === "closed"; if (checked && !v.verification) throw new Refused("Write how you checked that the action worked.");
      const p = [t, v.title, v.category, v.likelihood, v.severity, v.mitigation, v.ownerId, v.dueDate, v.status, v.verification || null, checked ? u : null];
      const r = v.id ? await one("UPDATE quality_risks SET title=$2,category=$3,likelihood=$4,severity=$5,mitigation=$6,owner_id=$7,due_date=$8,status=$9,verification=$10,verified_by=$11,updated_at=now() WHERE tenant_id=$1 AND id=$12 RETURNING id", [...p, v.id])
        : await one("INSERT INTO quality_risks(tenant_id,title,category,likelihood,severity,mitigation,owner_id,due_date,status,verification,verified_by,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id", [...p, u]);
      return { id: r.id, type: "quality_risk", changes: { score: v.likelihood * v.severity, status: v.status } };
    }
    case "audit": {
      await member(v.auditorId); const p = [t, v.title, v.scope, v.plannedDate, v.auditorId];
      const r = v.id ? await one("UPDATE internal_audits SET title=$2,scope=$3,planned_date=$4,auditor_id=$5,updated_at=now() WHERE tenant_id=$1 AND id=$6 AND status<>'closed' RETURNING id", [...p, v.id])
        : await one("INSERT INTO internal_audits(tenant_id,title,scope,planned_date,auditor_id,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id", [...p, u]);
      return { id: r.id, type: "internal_audit" };
    }
    case "review": {
      if (v.periodEnd < v.periodStart) throw new Refused("The end date is before the start date.");
      const p = [t, v.periodStart, v.periodEnd, v.summary, JSON.stringify(await reviewFigures(c, t, v.periodStart, v.periodEnd))];
      const r = v.id ? await one("UPDATE management_reviews SET period_start=$2,period_end=$3,summary=$4,snapshot=$5 WHERE tenant_id=$1 AND id=$6 AND status='draft' RETURNING id", [...p, v.id])
        : await one("INSERT INTO management_reviews(tenant_id,period_start,period_end,summary,snapshot,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id", [...p, u]);
      return { id: r.id, type: "management_review" };
    }
    case "closeReview": {
      const r = await mine("management_reviews", v.id); if (r.status === "closed") throw new Refused("This review is already signed.", 409);
      const signature = await confirmSigner(req, { tenantId: t, userId: u, roleId: me.roleId }, v.password);
      await c.query("UPDATE management_reviews SET status='closed',closed_by=$3,closed_at=now() WHERE tenant_id=$1 AND id=$2", [t, v.id, u]);
      await recordSignature(c, t, signature, { entityType: "management_review", entityId: v.id, meaning: "Management review completed" }); return { id: v.id, type: "management_review" };
    }
    case "reviewAction": {
      await mine("management_reviews", v.reviewId);
      const r = v.id ? await one("UPDATE management_review_actions SET description=$3,owner_id=$4,due_date=$5 WHERE tenant_id=$1 AND id=$2 AND completed_at IS NULL RETURNING id", [t, v.id, v.description, v.ownerId, v.dueDate])
        : await one("INSERT INTO management_review_actions(tenant_id,review_id,description,owner_id,due_date) VALUES($1,$2,$3,$4,$5) RETURNING id", [t, v.reviewId, v.description, v.ownerId, v.dueDate]);
      return { id: r.id, type: "management_review_action" };
    }
    case "supplier": {
      await mine("manufacturing_suppliers", v.supplierId);
      const r = await one("INSERT INTO supplier_qualifications(tenant_id,supplier_id,status,material_scope,documentation,sample_review,decision_note,reviewed_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id", [t, v.supplierId, v.status, v.scope, v.documentation, v.sampleReview, v.note, u]);
      return { id: r.id, type: "supplier_qualification", changes: { supplierId: v.supplierId, status: v.status } };
    }
    case "scar": {
      await mine("manufacturing_suppliers", v.supplierId); const checked = v.status === "verified" || v.status === "closed";
      if (v.status !== "open" && (!v.rootCause || !v.corrective)) throw new Refused("Add the supplier's cause and correction first.");
      if (checked && !v.verification) throw new Refused("Write how you checked the correction.");
      const p = [t, v.supplierId, v.issue, v.containment || null, v.rootCause || null, v.corrective || null, v.preventive || null, v.verification || null, v.ownerId, v.dueDate, v.status, checked ? u : null];
      const r = v.id ? await one("UPDATE supplier_scars SET supplier_id=$2,issue=$3,containment=$4,root_cause=$5,corrective_action=$6,preventive_action=$7,verification=$8,owner_id=$9,due_date=$10,status=$11,verified_by=$12,verified_at=CASE WHEN $12::uuid IS NULL THEN NULL ELSE coalesce(verified_at,now()) END,updated_at=now() WHERE tenant_id=$1 AND id=$13 AND status<>'closed' RETURNING id", [...p, v.id])
        : await one("INSERT INTO supplier_scars(tenant_id,supplier_id,issue,containment,root_cause,corrective_action,preventive_action,verification,owner_id,due_date,status,verified_by,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id", [...p, u]);
      return { id: r.id, type: "supplier_scar", changes: { status: v.status } };
    }
    case "feedback": {
      await mine("customers", v.customerId); const p = [t, v.customerId, v.receivedOn, v.score, v.channel, v.comment];
      const r = v.id ? await one("UPDATE customer_feedback SET customer_id=$2,received_on=$3,score=$4,channel=$5,comment=$6 WHERE tenant_id=$1 AND id=$7 RETURNING id", [...p, v.id])
        : await one("INSERT INTO customer_feedback(tenant_id,customer_id,received_on,score,channel,comment,recorded_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id", [...p, u]);
      return { id: r.id, type: "customer_feedback", changes: { score: v.score } };
    }
  }
}
