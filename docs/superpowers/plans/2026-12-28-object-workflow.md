# Object workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the existing manager home and jobs order, make each object easy to understand/edit, and make fixed prices plus approved extras flow safely to the actual delivery sheet.

**Architecture:** Extend existing customer-pricing JSON with an explicitly versioned agreement and object metadata; preserve the saved total/adjustment compatibility with existing backend. Validate at both server save and actual signed snapshot. Add a scoped proposal table only where worker-write / manager-approval needs independent, RLS-controlled persistence. Reuse existing manager, worker, invoice and payroll paths. Existing historical sheets immutable.

**Tech Stack:** Next.js, React, TypeScript, Supabase PostgreSQL/jsonb, current Node tests.

**Spec:** docs/superpowers/specs/2026-12-28-object-workflow-design.md

## Global constraints
- Do not modify manager landing page, sorting or job list.
- Preserve existing records and signed snapshots; no real external invoice or payroll test.
- Integer cents, deterministic validation; legacy hourly estimates must continue to invoice actual time.
- No separate platform; use current APIs and standard branch/CI.

## Review focus
- 209 EUR fixed no-lift job + 70 EUR approved extra => 279 EUR, no duplicate transport/90 EUR minimum.
- Legacy 165 EUR lift estimate => actual 180 EUR remains existing behavior; true fixed lift mode only by explicit selection.
- Unapproved extras never charge; invalid or mismatched rows rejected; no duplicate add with continuation.
- Employee clock and entered payroll unaffected by object assignment; no fictitious lift on no-lift sheet.
- Signed sheet cannot be changed; recipient/reference data remain captured in confirmed preview, no duplicate sending.

### Task 1: Structured pricing and delivery
- [ ] Add failing tests for fixed, structured lines and extra amounts; legacy hourly/no-lift; mismatch; continuation and overnight.
- [ ] Build pricing helper and update customer price form, save validation, delivery snapshot and display. Preserve existing signed sheets.
- [ ] Run core and full suite. Commit independently.

### Task 2: Compact job detail and crew, templates, mobile navigation
- [ ] Add failing structural/pure tests: home unchanged, job detail focus separate from day, templates, team methods, mobile time grid and inline payroll labels.
- [ ] Implement summary, explicit editor and separate time/payroll action, crew, fixed/hourly/no-lift presets, duplicate workflow and compact navigation.
- [ ] Verify worker and mobile states through isolated synthetic fixtures; preserve existing clock action. Commit independently.

### Task 3: Extra requests and invoice safeguards
- [ ] Add failing tests of authorization, approval idempotency, billing unapproved extras, special order and receiver data, invoice preview and locks.
- [ ] Implement scoped worker extra input and manager approval, recipient notes/reference, hold if requested CC unsupported. Keep existing one-time send path untouched except verified metadata.
- [ ] Run relevant tests, full suite, type check, build, review branch and deploy only when safe.
