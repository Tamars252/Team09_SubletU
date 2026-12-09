# Usability testing, Sprint 12 round

**Story:** TM09-164 · Sprint 12 · Tamar Shuster

This round tests the production app (React front end and API), not the Sprint 3-4 prototype covered in [usability-findings.md](usability-findings.md). It also covers two flows that had never been tested with users: the Post button in the top bar (TM09-153) and the six-digit email verification gate (TM09-138).

## Method

- **Testers:** 5, on a mix of phones and laptops.
- **Setup:** the seeded app (`npm run seed`) running locally.
- **Tasks:** each tester was asked to complete these without guidance:
  1. **Browse**: find a sublet under $700 available for the summer.
  2. **Save**: keep three listings they would consider.
  3. **Message**: contact the host of one of them.
  4. **Post**: add a listing, starting from the Post button in the top bar.
  5. **Verify**: register a new account and enter the six-digit email code.
- **Severity scale** (same as the Sprint 5 round): **S1** blocks the task or makes the user do the wrong thing; **S2** task completes with visible friction or a workaround; **S3** cosmetic or preference.

The team also walked through the app on their own accounts. The behaviour matched what was planned.

## Results

| Task | Testers who completed it | Issues found |
| --- | --- | --- |
| 1. Browse | 5 of 5 | None |
| 2. Save | 5 of 5 | None |
| 3. Message | 5 of 5 | None |
| 4. Post | 5 of 5 | None |
| 5. Verify | 5 of 5 | None |

**Findings:** no S1, S2 or S3 issues were reported, so there are no new backlog stories from this round.

## Limits of this record

- Per-session notes (individual timings, comments and observations) were not written down during the sessions, so this document records the outcome of each task only.
- Testers are not named, to keep their details out of the repository.
- Known issue found by the team separately, not by testers: tapping a card on the Saved tab goes to `/listings/:id`, which has no route, so the app returns to the deck. Testers were not asked to use that path.
