# Antigravity Handoff — QA Management System

This package is the documentation baseline for implementing the QA Management System.

## Read these in order
1. `01_Original_PRD_v1.0_source.txt` — original product scope and business requirements.
2. `02_PRD_Addendum_v1.2.docx` — approved additions and performance requirements.
3. `03_TRD_v1.0.docx` / `.md` — technical requirements.
4. `04_Design_Style_Guide_v1.1.docx` — visual and interaction standards.
5. `05_Implementation_Plan_v1.1.docx` — delivery phases and milestones.
6. `06_Security_Documents/` — auth, security rules, RLS, env/secret handling, threat model, privacy compliance.

## Authority and interpretation
- Treat the original PRD plus the latest PRD Addendum as the product requirements baseline.
- Use the TRD to translate those requirements into implementation.
- Use the Design Style Guide for UI/UX.
- Use the Implementation Plan for sequencing.
- Security documents are mandatory constraints, not optional suggestions.
- If documents conflict, do not silently choose. Identify the conflict, explain the impact, and ask the product owner or record a clearly labelled proposed resolution.
- Where a technology provider/framework is marked TBD, inspect the repository and deployment constraints, recommend an option with trade-offs, and obtain approval before locking in a major irreversible choice.
- Phase 1 scope is Inline QC, Midline QC, Final QC and their supporting modules. Raw Material QC, Component QC and Assembled White Goods QC are Phase 2 in the original PRD; architect for extension but do not build them in Phase 1 without explicit approval.
- Do not claim a control is implemented unless code, configuration and tests demonstrate it.

## Before coding
Inspect the existing repository and report:
- current framework, dependencies, routes, database schema/migrations and deployment setup;
- existing functionality to preserve;
- missing requirements and security gaps;
- technology decisions still TBD;
- proposed architecture and milestone-1 implementation plan.

Do not overwrite an existing application or perform destructive migrations without approval.
