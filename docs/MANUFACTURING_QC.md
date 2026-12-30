# Furniture manufacturing QC

Open **Manufacturing QC** in the workspace navigation. Access follows the existing
company roles. Order managers register suppliers and create routes; QA managers
publish product checklists, assign inspectors and verify independent checkpoints.
Assigned inspectors record checks. Auditors can review visible records.

## Set up and run

1. Register each workshop in **Suppliers**. Create an order and choose in house
   or outsourced for each line. For in house work, select the actual entry stage:
   raw material, component or assembly. For outsourced work, select the supplier
   and whether sanding and polishing take place in house.
2. For existing orders, use **Add a route to an existing order line**. Existing
   orders without a route retain their previous behavior until a route is added.
   New orders require routing information in the API as well as the form.
3. In **Check setup**, select the product and checkpoint, enter the approved
   drawing/specification reference and publish the inspection topics. The suggested
   topics are editable prompts, not engineering acceptance limits. Use approved
   product specifications, samples and supplier instructions for actual limits.
4. Assign a QA member, or have an inspector select an unassigned route and choose
   **Claim this route**. Order managers can register hardware lots; QA records
   the checks. Work through the displayed sequence. Outsourced work
   includes supplier QC, incoming QC, assembly checks and supplier handover.
   In house routes include the applicable material and machining checks, assembly
   fit, independent assembly verification, sanding, polishing, midline, final and
   packing. A different QA manager verifies assembly; QA managers also record
   packing verification.
5. In **Hardware register**, record hinges, screws, adhesives (including Fevicol),
   sealants and other fittings by supplier and batch. Check identity, condition,
   fit and quantity; adhesives and sealants also require batch/expiry and storage
   checks. Record applicable technical instructions. Close hardware QC only after
   all registered lots pass; use N/A only if there are no applicable lots.
6. A failed check requires affected quantity, disposition and containment location.
   Use the red bin or quarantine reference for segregated goods. Before passing a
   previously failed check, record root cause, correction and verification evidence.
   History retains the original failure and subsequent verification. Disposition
   entries document the decision; physical segregation and disposal remain factory
   procedures.
7. Approve the linked Final QC inspection after preceding checks. Record packing
   before shipping. Review prior failures and corrections under **Product history**.

## Metrics

The dashboard counts loaded visible order lines, completed checkpoints and lines
with unresolved failures. First pass is the number of applicable checkpoints
passed on their first attempt divided by applicable checkpoints attempted. N/A
is excluded. The checkpoint breakdown uses the same basis. Search and pagination
change the loaded population; these are order line checkpoint metrics, not unit
yield or a factory wide production total.

## Database deployment

Fresh database setup includes the new tables. For an existing database, back up
and apply the additive migration to the intended environment using an authorized
administrative connection:

```sh
npm run db:migrate:manufacturing
```

Set `DATABASE_ADMIN_URL` securely in the migration environment. Apply the migration
to the preview database before opening the new UI. The application connection
must use the restricted application role configured by the existing database setup.
For production, follow the normal backup and deployment process and migrate before
deploying this version.

## Reference material

- [UNIDO furniture manufacturing guide](https://downloads.unido.org/ot/48/20/4820340/15001-20000_17525.pdf)
- [ASQ root cause analysis](https://asq.org/quality-resources/root-cause-analysis)
- [Pidilite Fevicol technical data sheet example](https://sealants.pidilite.com/assets/pdf/TDS_Fevicol_ACP_FIXX.pdf)

Use the current data sheet for the exact adhesive or sealant grade purchased.
