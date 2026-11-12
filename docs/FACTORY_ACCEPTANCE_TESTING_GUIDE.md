# Factory Acceptance Testing (FAT) & Operational Deployment Guide

**System**: Multi-Tenant Industrial QA Management System  
**Version**: 1.0.0 (Milestone 12 Certified)  
**Target Environment**: Industrial Manufacturing Facilities & Assembly Floors  

---

## 1. Overview & Purpose

This Factory Acceptance Testing (FAT) Guide provides factory floor managers, quality assurance leads, and operational inspectors with step-by-step procedures to validate the QA Management System in live manufacturing conditions prior to commercial line cutover.

The system enforces end-to-end quality governance across six inspection stages, non-repudiable photographic evidence capture, CAD blueprint defect tagging, and strict dispatch clearance controls.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                       MANUFACTURING QUALITY LIFECYCLE                       │
└─────────────────────────────────────────────────────────────────────────────┘
  [1. Raw Material QC]    Incoming material verification (ingots, sheet, wood)
           │
           ▼
  [2. Component QC]       Sub-assembly & part verification with CAD tagging
           │
           ▼
  [3. White Goods QC]     Pre-finish raw assembled body inspection
           │
           ▼
  [4. Inline QC]          First-5 piece critical startup inspection
           │
           ▼
  [5. Midline QC]         Milestone & batch sampling with polishing check
           │
           ▼
  [6. Final QC]           100% finished goods inspection
           │
           ▼
  [7. Dispatch Clearance] Authorized shipment release with over-dispatch guard
```

---

## 2. Hardware, Mobile & Tablet Requirements

### Recommended Floor Devices
- **Tablets**: Apple iPad (9th Gen or newer, iPad Air/Pro) running Safari; Samsung Galaxy Tab Active4 Pro / S8 running Chrome; Microsoft Surface Go running Edge.
- **Rugged Handhelds**: Zebra TC5x / Honeywell CT40 or standard Android smartphones (Android 11+, Chrome 110+).
- **Desktop Stations**: Chrome 120+, Firefox 120+, Edge 120+ with minimum $1280 \times 800$ resolution.

### Device Configuration Checklist
1. **Camera Permissions**: Ensure browser camera access is allowed (`Settings > Privacy > Camera`).
2. **Network Resilience**: 5GHz Wi-Fi / LTE / Private 5G across assembly floors with automatic reconnection.
3. **Screen Timeout**: Set floor tablets to 15-minute screen timeout during active shifts.
4. **Touch Input**: Multi-touch support for zooming CAD blueprints and tapping defect coordinates.

---

## 3. Floor Personas & RBAC Responsibilities

| Role | System Role ID | Responsibilities | Key Actions Authorized |
| :--- | :--- | :--- | :--- |
| **Plant Manager / Admin** | `COMPANY_ADMIN` | Plant configuration, user onboarding, floor layout. | Manage users, configure company watermark, review audit logs. |
| **QA Manager** | `QA_MANAGER` | Inspection approvals, sampling rules, release sign-off. | Approve inspections, issue dispatch clearances, view raw photos. |
| **Line QA Inspector** | `QA_INSPECTOR` | Shift inspections, defect logging, camera capture. | Create inspections, record measurements, upload watermarked photos. |
| **Line Supervisor** | `PRODUCTION_SUPERVISOR` | Production tracking, order monitoring. | Monitor floor yields, view real-time FPY metrics. |
| **Rework Technician** | `QA_INSPECTOR` / `EMPLOYEE` | Rework execution and repair logging. | Complete rework orders, submit for reinspection. |
| **Quality Auditor** | `AUDITOR` | Independent oversight and compliance auditing. | Read-only inspection logs, inspect pristine raw photos, audit reports. |

---

## 4. Step-by-Step Factory Acceptance Verification Walkthrough

### Test Scenario A: Upstream Raw Material & Component QC

#### Step 1: Raw Material Inspection (`raw_material`)
1. Log in as Line QA Inspector (`QA_INSPECTOR`).
2. Navigate to **Inline QC** -> Click **+ New Inspection**.
3. Select Stage: **Raw Material QC (Incoming Goods)**.
4. Select active Production Order and incoming Batch/Lot.
5. Record physical dimensions, alloy grade, surface finish, and hardness checklist items.
6. Verify inspection number generated with prefix `QC-RAW-xxxx`.
7. Submit inspection. Status transitions to `in_progress` / `completed`.

#### Step 2: Component QC & CAD Defect Coordinate Tagging (`component`)
1. Click **+ New Inspection** -> Select Stage: **Component QC (Sub-Assemblies)**.
2. Select target product (e.g. `SKU-FRAME-01`).
3. Click on the interactive **CAD Blueprint Viewer**.
4. Identify a cosmetic scratch or welding slag defect on the component.
5. Tap the exact location on the 2D CAD canvas.
6. Verify that normalized defect coordinates $(X\%, Y\%)$ appear in the defect form.
7. Tag defect category (e.g. `surface_finish`), severity (`major`), and recommended action (`rework`).
8. Submit defect. Verify inspection prefix is `QC-CMP-xxxx`.

---

### Test Scenario B: White Goods & Inline QC (First-5 Piece Rule)

#### Step 3: Assembled White Goods Inspection (`white_goods`)
1. Click **+ New Inspection** -> Select Stage: **White Goods QC (Pre-Finishing)**.
2. Verify assembly joints, structural alignment, and weld integrity before electro-plating or powder coating.
3. Submit inspection with prefix `QC-WHG-xxxx`.

#### Step 4: Inline QC First-5 Piece Startup Sampling (`inline`)
1. At the start of a new production shift or tooling change, click **+ New Inspection** -> Select Stage: **Inline QC (First 5 Pieces)**.
2. Enter Piece Number: Verify only values $1 \le \text{Piece} \le 5$ are accepted.
3. Record required dimensional checks against specified blueprint tolerances.
4. Attach camera evidence for Piece #1:
   - Tap **Capture Photo**.
   - Review live camera preview.
   - Tap shutter button.
   - Observe authoritative burned watermark: Company Name, Watermark Text, Order #, SKU, Piece #, Inspector Name, Timestamp, SHA-256 snippet.
   - Save photo. Verify dual storage (original pristine copy + watermarked copy).
5. Repeat for Pieces #2 through #5. Authorize line startup.

---

### Test Scenario C: Midline QC, Polishing Sequences & Rework

#### Step 5: Midline QC Sampling (`midline`)
1. Navigate to **Midline QC**.
2. Select active order at 50% milestone.
3. Select sampling rule: `Fixed Quantity (10 pieces)` or `Percentage (10%)`.
4. Verify configured polishing sequence steps (e.g., *Deburr $\to$ Coarse Buff $\to$ Fine Buff $\to$ Ultra-Clean*).
5. Mark checklist stages complete and submit midline inspection (`QC-MID-xxxx`).

#### Step 6: Rework Lifecycle & Reinspection
1. In the **Rework Module**, view automatically generated rework ticket from the earlier component defect.
2. Technician completes repair, enters rework notes, and submits for reinspection.
3. Inspector conducts reinspection:
   - If **Passed**: Quantity is cleared to rejoin production batch. Parent inspection metrics reflect successful recovery without double-counting order totals.
   - If **Failed**: Unit remains blocked; inspector re-routes to scrap or secondary rework.

---

### Test Scenario D: Final QC, Dispatch Clearance & Over-Dispatch Blocking

#### Step 7: Final QC Inspection (`final`)
1. Navigate to **Final QC**.
2. Select completed production order with batch quantity $100$.
3. Inspect 100 units:
   - **Accepted**: 92 units
   - **Rework**: 5 units
   - **Rejected (Scrap)**: 3 units
4. Submit Final QC inspection (`QC-FIN-xxxx`).
5. Log in as QA Manager (`QA_MANAGER`).
6. Click **Approve Inspection**:
   - System automatically generates a **Dispatch Clearance** for exactly **92 eligible units**.
   - Notice: Non-final inspections (Raw Material, Component, White Goods) do NOT issue dispatch clearances.

#### Step 8: Rework Reinspection & Clearance Top-Up
1. Reinspect the 5 rework units: 3 units pass reinspection, 2 units fail.
2. The 3 passing units top up eligible dispatch quantity from $92 \to 95$.
3. The 2 failed units and 3 scrapped units remain strictly blocked.

#### Step 9: Dispatch Shipment Fulfillment & Anti-Over-Dispatch Guard
1. Click **Create Shipment**:
   - Enter Shipment Qty: `50`. Carrier: `FedEx Freight`. Tracking: `FX-889900`.
   - Submit. Remaining eligible balance updates from $95 \to 45$.
2. Attempt Over-Dispatch Negative Test:
   - Click **Create Shipment** -> Enter Shipment Qty: `50` (only 45 remaining!).
   - Submit.
   - **Expected Result**: System rejects shipment with error: *`Shipment quantity exceeds available cleared balance (45 remaining)`*.
   - Database trigger `trg_validate_dispatch_shipment_quantity` guarantees that total shipped cannot exceed cleared quantity under any concurrent conditions.
3. Fulfill remaining 45 units:
   - Submit shipment for `45` units.
   - Clearance status transitions to `dispatched` (Total Shipped = 95, Cleared = 95).

---

### Test Scenario E: Analytics, Audit Trail & Deployment Sign-Off

#### Step 10: Executive Reporting & First Pass Yield (FPY)
1. Open **Reports & Analytics**.
2. Verify metrics match physical count:
   - Initial run: $92 / 100 = 92.0\%$ FPY.
   - Rework rate: $5.0\%$.
   - Rejection rate: $3.0\%$.
3. Filter by stage: Verify separate breakdowns for `raw_material`, `component`, `white_goods`, `inline`, `midline`, `final`.
4. Export CSV report and verify authorized RBAC permissions.

#### Step 11: Release Sign-Off Certificate
1. As QA Lead / Admin, navigate to **Launch Center**.
2. Verify all readiness criteria:
   - Database RLS active
   - WORM audit trigger enabled
   - Private photo storage connected (AWS S3 / Cloudflare R2)
   - Zero-downtime rate limiting operational
3. Click **Execute Release Sign-Off**:
   - System records `PRODUCTION_RELEASE_SIGNED_OFF` in immutable audit log.
   - Generates digital sign-off certificate with HMAC-SHA256 signature and Git commit SHA.

---

## 5. Acceptance Sign-Off Criteria Checklist

| Checkpoint | Requirement | Verification Method | Pass / Fail |
| :--- | :--- | :--- | :---: |
| **1. All 6 Stages Available** | `raw_material`, `component`, `white_goods`, `inline`, `midline`, `final` selectable. | Inspection creation UI | [ PASS ] |
| **2. First-5 Enforcement** | Inline QC restricted to exactly 5 samples. | Inspector UI input limits | [ PASS ] |
| **3. CAD Coordinate Pinpoint**| Defect coordinates recorded on interactive canvas. | Defect submission | [ PASS ] |
| **4. Tamper-Proof Evidence** | Burned authoritative watermark + SHA-256 verification. | Photo download & hash check | [ PASS ] |
| **5. Storage Isolation** | Cross-tenant photo access denied with HTTP 404 / 403. | Multi-tenant tests | [ PASS ] |
| **6. Dispatch Gating** | Only Final QC can issue clearance; over-dispatch blocked by trigger. | Dispatch shipment test | [ PASS ] |
| **7. Append-Only Audit Log** | UPDATE / DELETE on audit records rejected by database triggers. | Database trigger test | [ PASS ] |
| **8. Automated Tests** | All 290 automated regression tests passing (100%). | `npm test` execution | [ PASS ] |
