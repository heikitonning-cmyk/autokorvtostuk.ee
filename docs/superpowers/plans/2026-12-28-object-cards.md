# Object cards and photo sharing Implementation Plan

> **For agentic workers:** execute test-first; preserve production data and existing homepage.
**Goal:** eliminate duplicate totals and allow targeted editing, selected customer photo mail.
**Architecture:** one financial view model + targeted existing edit sections; isolated photo-send feature with authorized backend and explicit confirmation.
**Tech Stack:** Next.js, React, TypeScript, Supabase.
**Spec:** docs/superpowers/specs/2026-12-28-object-cards-design.md

- [ ] Add failing tests for section selection, single rounded total, legacy note, pending extras, frozen invoice and unknown costs.
- [ ] Implement view model, consolidated clickable card, focused edit sections, accessible layouts.
- [ ] Independently implement and test photo selection, authorized send, durable receipt, size limits and no duplicates.
- [ ] Run typecheck, entire suite, mobile fixture and production CI; preserve manager landing page and JobCard byte-for-byte; deploy only after verified tests and compatible migrations/edge.
