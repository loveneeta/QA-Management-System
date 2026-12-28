# Production stage schedules

Run `npm run db:migrate:manufacturing` with `DATABASE_ADMIN_URL` before using this feature on an existing database. The migration adds `production_stage_tasks` and is additive. The local database has been migrated.

When creating an order, set assembly, polishing, packing, and dispatch dates in sequence and select an active employee for each stage. Dispatch matches the order target date. Outsourced routes without in-house polishing do not create a polishing task. Every order line receives its applicable tasks.

Open **Production orders → Stage schedule** to change a task date or assignee. A date change needs a reason. Dispatch date changes update the order target and dispatch tasks on its other lines. The employee sees assignments in **My Work & Tasks**, with completion counts for the current week and month. Assembly, polishing, and packing completion comes from passed manufacturing checkpoints; dispatch completion requires the clearance to reach dispatched status. The counts are for assigned stage tasks, not every activity in the application.

Assembly and polishing can be assigned to QA inspectors or QA managers. Packing requires a QA manager. Dispatch can be assigned to a company admin, production supervisor, or QA manager. Scheduled QA inspectors can record their assigned manufacturing checkpoint even when another inspector owns the overall route. All preceding checkpoints still need to pass in order.

Every inspection camera offers five optional photo views by default: front, back, left, right, and joinery or hardware detail. Company photo templates can add or replace views and can mark approved views required. Rejected pieces should be selected in the inspection, given a defect and photo, and then sent to the rejection disposition screen for the authorized decision.
