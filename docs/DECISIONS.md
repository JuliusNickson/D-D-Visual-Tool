# Decisions and ADR log

Status: initial proposal. Adopted defaults are implementation starting points, not permanent product commitments.

| ID | Decision | Status | Why |
|---|---|---|---|
| ADR-001 | Browser-first; React + Three.js/R3F for visualization | Adopted | Familiar frontend and easy player access |
| ADR-002 | Rust + Axum/Tokio authoritative server | Adopted | Typed, testable rules and synchronized sessions |
| ADR-003 | Cargo workspace and TypeScript web app | Adopted | Clear dependency direction |
| ADR-004 | PostgreSQL + SQLx; snapshot + audit events | Adopted | Durable state without full event sourcing |
| ADR-005 | Orthographic camera; 1 grid cell = 5 ft | Adopted | Tactical readability |
| ADR-006 | Discrete surface graph with overlapping levels | Adopted | Supports stairs, bridges, balconies |
| ADR-007 | DM-controlled semi-automation | Adopted | Table adjudication and homebrew remain possible |
| ADR-008 | External Aurora/Obsidian references, no assumed API | Adopted | Avoids unnecessary character/lore scope |
| ADR-009 | Logical object state changes, no rigid-body destruction | Adopted | Deterministic combat |
| ADR-010 | MVP is 2014/2024-neutral; choose edition/profile before automation | Pending | Rule differences must be explicit |
| ADR-011 | Square diagonal movement default: one cell per step, selectable variants later | Proposed | Simple; confirm table preference |
| ADR-012 | Auth provider and player invitation scheme | Pending | Decide after local prototype; never ship anonymous write access |
| ADR-013 | Hosting, database backups and asset storage provider | Pending | Cost and region unknown |
| ADR-014 | Asset palette and target model budget | Proposed | Validate with a sample scene |
| ADR-015 | Public release/licensing and SRD content | Pending | Audit relevant licenses before distribution |

## ADR template
- Date / decision owner
- Context and options
- Decision and rationale
- Consequences, compatibility and rollout
- Verification and review date
