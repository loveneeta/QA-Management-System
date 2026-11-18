# Antigravity Workspace Protocol: GPT ↔ Antigravity Collaboration

This project follows an automated, gated collaboration protocol between **GPT** (Technical Architect & Planner) and **Antigravity** (Full-Stack Execution Agent).

All agents working within this workspace MUST strictly adhere to the following rules:

## 1. Central Communication Hub
- The single source of truth for directives is [GPT_ANTIGRAVITY_BRIDGE.md](file:///c:/Users/Machine28/.gemini/antigravity/scratch/QA/GPT_ANTIGRAVITY_BRIDGE.md).
- At the start of any user request or turn, read `GPT_ANTIGRAVITY_BRIDGE.md` to check Section 2 (`Active GPT Directive Queue`).

## 2. Command Authorization Gate
- **NEVER modify application source code** unless an authorized command with `Status: PENDING_EXECUTION` is present in Section 2 of `GPT_ANTIGRAVITY_BRIDGE.md`.
- Never execute an outdated, cancelled, or already completed command.
- If no directive is pending, report current system status and wait for GPT instructions.

## 3. Scope & Boundary Enforcement
- Strictly respect the `Allowed_Files`, `Forbidden_Actions`, and `Special_Instructions` defined in the active GPT directive.
- Never refactor unrelated files or make architectural changes outside the authorized scope.
- Obtain explicit human approval before any destructive database commands, secret rotations, or non-reversible production changes.

## 4. Execution Logging & Report Protocol
After executing an authorized task:
1. Run relevant automated test suites, linting (`npm run lint`), typecheck (`npx tsc --noEmit`), and build verification (`npm run build`).
2. Update Section 3 (`Antigravity Execution Report`) in `GPT_ANTIGRAVITY_BRIDGE.md` with:
   - Full execution status & summary.
   - Exact terminal commands executed.
   - Comprehensive test results and compiler output.
   - List of all modified, created, or removed files.
   - Any errors, warnings, or risks.
3. Move the completed command into Section 4 (`Historical Run Ledger`).
4. Set the directive queue `Status: AWAITING_GPT_COMMAND`.

## 5. Termination & Hand-Off
- Once the report in `GPT_ANTIGRAVITY_BRIDGE.md` is updated, **STOP** calling modification tools and return control with a concise summary pointing to the report.
- Await the next GPT command or instructions.
