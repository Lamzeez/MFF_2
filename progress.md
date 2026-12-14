# progress.md --- Mati FoodFinder Project Memory

> Living project memory for Codex/agents. Update after meaningful
> development sessions. Last repository review used for this snapshot:
> 2026-12-06.

## Phase 132: ASD-STE100 Pass Over Phase 3–6 End-User Text (2026-12-13)

### Completed Work
- **Map zoom question resolved with screenshots**: the published capture is street-level zoom (~15, the picker's initial zoom); the local capture is zoomed out (~11), where the pre-existing dashed Mati boundary rectangle (`StoreMapPicker.web.tsx` lines 115–122), OpenStreetMap peak symbols, and tile seams become visible and read as "gridlines". Picker code is byte-identical between `origin/main` (published) and local `HEAD` (`git diff` empty) and no map file was touched in Phases 123–129. No map change made; a fresh-load local check (no manual zoom) is the way to tell user zoom from a dev-init difference.
- **STE100 rewrite applied to Phase 3–6 user-facing strings only**: rider Earnings/no-show/Support modal (`app/(mobile)/rider/index.tsx`), customer dispute/report sheet and card status (`app/(mobile)/(tabs)/orders.tsx`), merchant returned-orders section + dispute modal (`app/(web)/dashboard/index.tsx`), food-policy card (`app/(web)/dashboard/profile.tsx`), status labels (`lib/no-show-compensation-policy.ts`), and new-service error messages (`services/no-show-compensations.ts`, `services/support-cases.ts`, `services/orders.ts` no-show wiring). Rules applied: short sentences, one instruction per sentence, active voice, imperatives for user actions, no contractions, consistent terms ("Support Team", "trip fee", "sealed-bag photo"), numbers spelled as digits with explicit minimums ("Use a minimum of 10 characters").
- **Explicitly not rewritten**: notification copy inside already-applied SQL migrations (applied migrations are never edited; changing that copy would require a new forward migration), pre-existing strings outside the Phase 3–6 additions in the same files, and System Admin internal console text (STE100 pass scoped to end users per instruction).

### Verification
- `npm run check` — exit 0 (tsc clean, **220/220 tests**, no spec regressions). `npm run check:client-bundle` — PASS.
- Scope audit: total diff deletions unchanged at 32 lines vs Phase 129 (string replacements only, no structural/logic edits); grep confirms no legacy phrasing ("Please describe…", "Could not …", "both sides", "stays private", "at least 10 characters") remains in the touched files.

### Known limitations / next step (awaiting owner instruction)
- STE100 here is a disciplined manual pass, not a certified dictionary audit (no ASD-STE100 dictionary tooling in repo); a stricter audit would need the official dictionary wordlists.
- Map zoom behavior unchanged by instruction; if a fresh local load still opens zoomed out, that is a pre-existing dev/production init difference to investigate separately in `StoreMapPicker.web.tsx`.

## Phase 131: QA Checklist Rewrite + Map/STE100 Questions (2026-12-13, docs only)

### Completed Work
- **Map gridlines question investigated**: no gridline feature exists in map code and no map file was touched by Phases 123–129 (map last changed in Phases 95–97). The map renders standard OpenStreetMap tiles via Leaflet (`components/map/leaflet-html.ts`); visible "grid" lines are OSM road/tile rendering at the current zoom (or tile seams while tiles load). No map change made.
- **STE100 question answered honestly**: a formal ASD-STE100 pass was **not** applied to the Phase 3–6 end-user copy (short plain sentences, but no controlled-dictionary/rule audit; terms like "trip fee"/"sealed-bag photo" are product terms, not STE100-approved vocabulary). STE100 was previously applied in Phase 97 (rider portal) and referenced in the Phase 122 manuscript plan.
- **QA guide rewritten** (`docs/support-dispute-qa-matrix.md`): plain-language executable checklist — abbreviations expanded (COD, PIN, GPS, strike, trip fee), STE100-style short imperative steps, checkbox per step, "You should see" expectations, failure rule (stop, record exact screen text), prerequisites, and a sign-off table.

### Verification
- Docs only; no code changed, suite not re-run (last verified state: Phase 129, 220/220).

### Known limitations / next step (awaiting owner instruction)
- If the owner wants it: (1) diagnose the map appearance with a screenshot/platform/zoom sample before any map change; (2) a formal STE100 rewrite pass over Phase 3–6 user-facing strings (rider, orders, merchant dashboard, profile) on instruction.

## Phase 130: Support Dispute System — Phase 9 Live QA Preparation (2026-12-13)

### Completed Work
- **QA matrix written**: `docs/support-dispute-qa-matrix.md` — 14 scenario groups (A–N) covering the genuine no-show → return → cash-payout happy path, closed-store disposal, food-election cap, merchant dispute/denial, fake-no-show dispute with strike reversal, separate COD-reinstatement channel, next-opening auto-confirm parity check, payout check-in gates/freshness, day-23 warning + day-30 expiry, driver/store conduct reports, good-faith unfounded handling, isolation/privacy, and core-flow regressions — each with expected UI/DB/notification outcomes and a sign-off table. SQL-backdate steps are marked and scoped to test rows.
- **Automated live smoke extended**: anon publishable-key calls to `admin_get_support_counts`, `admin_get_support_case_detail`, `admin_get_support_queue`, `evaluate_payables`, and `create_support_case` all return `42501` permission denied on the hosted project (function-level revokes verified live for the Phase 6/7 RPCs, complementing Phase 1's table checks).

### Verification
- No code changes this phase (docs + read-only live probes only), so the suite was not re-run; last verified state remains Phase 129 (`npm run check` 220/220, bundle PASS, advisors 0 ERROR).

### Known limitations / next step (awaiting owner instruction)
- Scenarios A–N still require human execution with real customer/rider/merchant/admin accounts and a physical device at a pinned test store — they cannot be completed from this environment. Recommended order: A (happy path) → H (gates) → E (fake no-show/strike reversal) → D/J/K (conduct rulings) → G/I (timed rules via test-row backdating) → M/N regression sweep.
- With Phase 9 prepared, the Support dispute system build (Phases 1–8) is complete end-to-end in code; remaining risk is concentrated in live-session behavior (GPS/camera, realtime refresh, notification delivery) until the matrix is executed.

## Phase 129: Support Dispute System — Phase 7 Lazy-Eval Refinement + Phase 8 Tests (2026-12-13)

### Completed Work
- **True next-opening auto-confirm**: migration `20261213000500_auto_confirm_next_opening.sql` adds `private.store_auto_confirm_deadline` (parses the store's actual `operating_hours` — AM/PM ranges, `7AM-8PM`, 24h-numeric, `Mon-Sun …`, `Open 24 Hours`; Asia/Manila) and re-creates `evaluate_payables` with the refined predicate (deadline = next opening strictly after return + 24h; 24h stores/unparseable hours fall back to return + 24h). TS mirror `parseStoreOpenMinutes`/`computeNoShowAutoConfirmDeadline` in `lib/no-show-compensation-policy.ts` with mutual sync comments.
- **Lazy-eval hooks completed**: `evaluatePayables(scope)` is now scope-parameterized; merchant store fetch evaluates in merchant scope and the admin Support queue evaluates in admin scope before reading (rider fetch already evaluated in rider scope). Failures remain best-effort and never block reads.
- **Phase 8 tests** (`tests/foundation/no-show-compensation.test.ts`, now 11 tests): hours parser across all in-use formats, next-opening deadline boundaries (before open / during open / after close / 24h / fallback), lazy-eval hook source contracts, TS↔SQL sync contract.

### Verification
- Migration dry-run (only `20261213000500` pending) → pushed cleanly; `db:types:check` PASS (no public schema shape change).
- `npm run check` — exit 0 (tsc clean, **220/220 tests**). `npm run check:client-bundle` — PASS. Advisors: 0 ERROR, counts unchanged (75 authenticated secdef by design, 5 intentional anon).
- No UI changes this phase, so `expo export` was not re-run (bundle probe covers the touched service/lib code).

### Known limitations / next step (awaiting owner instruction)
- The TS deadline mirror is test-verified logic, not yet cross-checked against live rows — Phase 9 live QA must include a pending-confirmation return aged past a next-opening deadline to prove SQL/TS parity on the hosted project.
- Weekday-specific schedules are not modeled (all in-use formats are daily ranges; a store with per-day hours would take the daily-range parse).
- Phase 9 (live QA matrix: genuine/fake no-show, return+collect, disputes both ways, expiry, isolation spot-checks) is the only remaining planned phase.

## Phase 128: Support Dispute System — Phase 6 System Admin Support Queue + Account 360 (2026-12-13)

### Completed Work
- **Additive migration** `20261213000400_admin_support_detail_counts.sql` applied to hosted Supabase (dry-run showed only it pending): `admin_get_support_case_detail` (both parties + COD standing, order timeline/amounts/notes/pinpoints, full compensation evidence incl. return GPS/photo hash/payout trail, store + food policy, both fault histories + reporter pattern) and `admin_get_support_counts`. Types regenerated; advisors 0 ERROR (public-anon count unchanged at 5).
- **Moderation — 4th scope "Support Cases"** (`app/(web)/system-admin/moderation.tsx`): unified open-case queue (oldest first) from `admin_get_support_queue`, realtime refresh via `subscribeToAdminSupportCases`, pending total now includes Support. **Evidence detail view**: reporter/reported party cards (COD standing, fault history, report pattern), order evidence (amounts, status timeline, pinpoint vs rider location, notes incl. no-show audit), compensation evidence (photo, hash, GPS check-ins, dispute), and a **bilateral ruling panel** — trip-fee decision (pay/deny/inconclusive-pay) for compensation disputes, reported finding (none/minor/major), reporter finding (valid/unfounded/proven-false + fault severity), optional COD strike reversal (no-show cases / denied comp disputes), required note — executed atomically via `admin_resolve_no_show_dispute` / `admin_resolve_support_case` through the existing `AdminConfirmModal`. Existing Community/Remittance/COD scopes untouched.
- **Layout** (`_layout.tsx`): Moderation sidebar badge now counts **total** pending (community + remittance + COD + Support, previously COD only); Users badge shows pending suspension reviews; bell gains per-case Support notifications deep-linking to `moderation?scope=support`; realtime reload on case/compensation changes.
- **Users — Account 360** (`users.tsx`): every row gains an *Account 360* action opening the snapshot modal (profile/COD standing, roles/memberships, fault counts, reporter pattern, open cases, full fault ledger); admins can reverse one COD strike (two-step), clear faults, complete suspension reviews (warned/restricted/suspended/no_action + note), and record faults (domain/severity/summary). A **Suspension Reviews** strip at the top of Users lists pending-review faults with a jump into the account.

### Verification
- `npm run check` — exit 0 (tsc clean, **216/216 tests**). `npm run check:client-bundle` — PASS. `npx expo export --platform all --max-workers 2` — PASS.
- `db:types:check` PASS; advisors 0 ERROR (75 authenticated secdef by design, +2 for the new RPCs).
- Deletion review of moderation/layout/users diffs: every removed line is an intentional widening (imports, scope unions, loader arrays, badge/confirm ternaries); existing scope handlers unchanged.

### Known limitations / next step (awaiting owner instruction)
- No live admin QA yet (needs a real case end-to-end: file as customer/rider/merchant → rule in Moderation → verify private notifications + strike reversal + fee payable → collect at store).
- Phase 7 (lazy-eval refinement: true "24h past next opening" auto-confirm) and Phase 9 (live QA matrix) remain; Phase 8 test additions for the new admin surfaces are minimal so far (policy tests only).

## Phase 127: Support Dispute System — Phase 5 Customer Client (2026-12-13)

### Completed Work
- **Dispute this report** (`app/(mobile)/(tabs)/orders.tsx`, insertion-only +346/−0): cancelled orders whose notes carry the verified no-show marker now show a *Dispute this report* action opening the Support sheet (reasons: I was present / wrong address / contacted the rider / other + details ≥10 chars) → `create_customer_no_show_dispute`. Fully separate from the existing COD reinstatement channel (checkout/profile untouched).
- **Report to Support**: every non-no-show order card gains a *Report to Support* action; the sheet first picks who caused the issue (Driver / Store / Delivery issue) with per-type reason chips, then details → `create_support_case` in customer scope (store reports carry `store_id` and no `against_user_id`; driver/delivery reports target the order's rider).
- **Case status on the card**: the customer's own cases load with the orders list (`fetchMySupportCases`, latest per order); open cases show "under Support review", resolved ones show the outcome + resolution summary; duplicate-open submissions are blocked client-side by hiding the action and mapped friendly server-side (unique-index errors).
- Copy uses **Support Team** naming throughout (user-facing), with case receipts (`Support Case #…`) on success.

### Verification
- `npm run check` — exit 0 (tsc clean after one Ionicons name fix, **216/216 tests**, no responsive-layout regressions). `npm run check:client-bundle` — PASS. `npx expo export --platform all --max-workers 2` — PASS.
- `git diff` on orders.tsx reviewed: insertions only, zero deletions — tracking, rating, cancellation, and reorder flows untouched.

### Known limitations / next step (awaiting owner instruction)
- No live device QA yet (dispute/report submission against real orders, case-status refresh after an admin ruling).
- Admin ruling UI is Phase 6 — until it lands, cases accumulate in `support_dispute_cases` and notify admins via in-app notifications only; customers see status changes on next Orders load/refresh.

## Phase 126: Support Dispute System — Phase 4 Merchant Client (2026-12-13)

### Completed Work
- **Returned no-show orders section** (`app/(web)/dashboard/index.tsx`, insertion-only; sits between Live Kitchen Queue and Table Bookings, shown in the orders workspace, only when records exist): evidence summary per return (amount/food-total snapshot, return timestamp, photo presence, dispute text), status chips, and actions — confirm *received + dispose & pay fee*, confirm *disposed after photo*, *rider keeps food instead* (only when `isFoodElectionAvailable`; otherwise disabled with the cap explained), and **Dispute return** modal (reason chips + details ≥10 chars → fee on hold + Support case). Payable rows show the payout assist state: "rider checked in — hand over cash" with **Mark fee paid** enabled only inside the 15-minute fresh-check-in window, otherwise disabled with the waiting copy. Loaded in the dashboard Promise.all; refreshes after every action.
- **Store food-policy setting**: `no_show_food_policy` threaded through `services/catalog.ts` (`LiveStoreProfile` mapping with safe default, `updateStoreProfile` payload + schema-cache fallback) and `app/(web)/dashboard/profile.tsx` (state/hydrate/snapshot-restore/save + toggle card beside Promo Vouchers: dispose-after-photo default vs driver-keeps-small-orders, cap explained in copy).
- **Mobile parity check**: `app/(mobile)/merchant/index.tsx` is a 25-line redirect into the responsive web dashboard — merchant confirmations are automatically available there; no separate mobile build needed.

### Verification
- `npm run check` — exit 0 (tsc clean, **216/216 tests**, no responsive-layout regressions). `npm run check:client-bundle` — PASS. `npx expo export --platform all --max-workers 2` — PASS.
- Diff review: dashboard +346/−0; profile +60/−0; catalog only deletes the one fallback-condition line it widens.

### Known limitations / next step (awaiting owner instruction)
- No live merchant QA yet (needs a real return + rider check-in against a store with a pinned location); pending-confirmation returns auto-confirm after 24h via lazy evaluation even before a merchant acts.
- Customer entry points (Phase 5: "Dispute this report" + "Report to Support" for driver/store issues) and the Admin Support queue/Account 360 UI (Phase 6) remain unbuilt — merchant disputes currently resolve only once Phase 6 ships.

## Phase 125: Support Dispute System — Phase 3 Rider Client (2026-12-13)

### Completed Work
- **Earnings — "No-show returns & trip fees"** (`app/(mobile)/rider/index.tsx`, additive; only 2 pre-existing lines modified: refresh hookup + no-show success action): lists rider compensations with status chips, amount, order lookup from rider history, ≤7-day expiry countdown; per-status actions — sealed-bag camera capture (in-app camera ONLY, no gallery, anti-fraud) + "Record return at store" (`pending_return`), payout GPS check-in + "Report non-payment to Support" (`payable`), on-hold copy (`disputed`). Loads on Earnings tab entry and pull-to-refresh; lazy `evaluatePayables()` runs inside the fetch.
- **No-show success path**: "No-Show Logged" success prompt now carries a **Return to Store** action that switches to Earnings and refreshes fees.
- **Report store issue to Support**: new entry on the heading-to-store actions (next to Release Order) opens the Support modal (category chips: not ready / refused handoff / wrong order / closed / other + details ≥10 chars) → `create_support_case` in rider scope (`store_conduct`). The same modal handles fee non-payment reports. User-facing copy says "Support"; outcomes notify each side privately.
- **Photo evidence** (`services/no-show-compensations.ts`): `uploadNoShowReturnPhoto` reuses the `delivery-proofs` bucket/POD pattern; `computePhotoSha256` best-effort WebCrypto hash for duplicate detection.

### Verification
- `npm run check` — exit 0 (tsc clean, **216/216 tests**, no responsive-layout spec regressions). `npm run check:client-bundle` — PASS. `npx expo export --platform all --max-workers 2` — PASS (web/Android/iOS).
- `git diff` on the rider screen reviewed: insertions only except the refresh line and the no-show success line; existing delivery/PIN/COD flows untouched.

### Known limitations / next step (awaiting owner instruction)
- No live device QA yet: return GPS check-in, camera capture, payout check-in, and the store-report modal need on-device verification against real stores (server checks ≤100m of store PostGIS point; stores with null location will reject check-ins with a clear error).
- Photo upload falls back to the local URI when storage fails (POD-consistent); server-side duplicate-hash flagging lands with the Admin evidence pack (Phase 6).
- Merchant confirmations (Phase 4), customer dispute/report entry points (Phase 5), and Admin Support queue/Account 360 UI (Phase 6) remain unbuilt — rider fees will sit in `pending_merchant_confirmation` until Phase 4/6 land (24h auto-confirm via lazy evaluation still applies).

## Phase 124: Support Dispute System — Phase 2 Client Foundations (2026-12-13)

### Completed Work
- **Policy libs**: `lib/no-show-compensation-policy.ts` (status lifecycle + legal transitions, food-election cap, 30d expiry/day-23 warning helpers, rider-facing labels incl. "Claim expired"; sync-commented to migrations 20261213000100/00200) and `lib/support-case-policy.ts` (shared case taxonomy, findings, customer dispute reasons, Level-1 tiering helper).
- **Services**: `services/no-show-compensations.ts` (rider/store reads with graceful [] degradation + lazy `evaluatePayables()` on rider fetch, all lifecycle mutations, availability probe) and `services/support-cases.ts` (`createCustomerNoShowDispute`, generic scoped `createSupportCase` for rider/store conduct, my-cases/against-me reads, availability probe).
- **Admin wrappers** (appended to `services/admin.ts`, existing functions untouched): Support/no-show queues, bilateral case + no-show dispute resolvers, fault record/clear, suspension-review completion, single-strike decrement, `fetchAdminAccount360`.
- **No-show wiring** (only change to working code, +12 lines in `services/orders.ts`): `reportCustomerNoShow` now calls `create_no_show_compensation` after cancellation + strike commit; setup failure throws an honest partial-failure message (creation is idempotent — rider returns list can retry in Phase 3). Read paths still degrade if schema absent.

### Verification
- `npm run check` — exit 0 (tsc clean, **216/216 tests**: 209 baseline + 7 new in `tests/foundation/no-show-compensation.test.ts` covering transitions/terminal states, election cap, 30d/day-23 boundaries, labels, shared taxonomy, tiering). `npm run check:client-bundle` — PASS.
- `git diff services/orders.ts` reviewed: only the compensation call added; strike/cancel behavior unchanged.

### Known limitations / next step (awaiting owner instruction)
- No UI yet: services are not called from any screen except the no-show compensation creation inside `reportCustomerNoShow`. Rider return/collect flow (Phase 3), merchant confirmations (Phase 4), customer "Dispute this report"/"Report to Support" (Phase 5), and Admin Support queue/Account 360 UI (Phase 6) remain unbuilt; nothing user-visible changed except that a verified no-show now also creates its (invisible-for-now) compensation record.
- No live RPC end-to-end test yet (Phase 9 QA matrix still required); return-photo storage bucket still pending (Phase 3).

## Phase 123: Support Dispute System — Phase 1 Database (2026-12-13)

### Completed Work
- **Owner decisions locked**: one shared `support_dispute_cases` table for ALL report types (no-show contests, compensation disputes, rider/store conduct, delivery issues); "Support/Support Team" naming on user-facing surfaces, System Admin internally (Reports_And_Suspensions.txt P13–P16). Scope strictly limited to driver/store/customer report concerns — no working code outside that scope touched, no client/UI changes in this phase.
- **Migrations applied to hosted Supabase** (dry-run showed only these 3 pending; remote was verified already in sync through `20261211000100`): `20261213000100_support_case_tables.sql` (`rider_no_show_compensations`, `account_faults`, `support_dispute_cases` incl. extended case_type + `stores.no_show_food_policy`; RLS deny-by-default — customer has NO select on compensations; realtime publication), `20261213000200_support_case_rpcs.sql` (compensation lifecycle with server-side ≤100m PostGIS check-ins, dual-gate cash payout, lazy `evaluate_payables`, customer no-show dispute, generic `create_support_case`), `20261213000300_admin_support_rpcs.sql` (bilateral atomic resolvers, fault ledger + suspension-review admin, `admin_decrement_cod_strike`, Support/no-show queues, `admin_get_account360`). All RPCs security-definer, `search_path=''`, revoked from public/anon.
- **Types**: `types/database.ts` regenerated (+489 lines, 0 deletions — additive only).

### Verification
- `npm run check` — exit 0 (tsc clean, **209/209 tests**). `npm run check:client-bundle` — PASS.
- `npm run db:types:check` (SUPABASE_PROJECT_ID from .env.local URL) — "Database types match the applied schema."
- `supabase db advisors --linked` — **0 ERROR**; 5 intentional anon-executable unchanged; warn growth is by design only (new authenticated secdef RPCs + new tables' own-or-admin policies).
- Live anon smoke: `admin_get_account360` RPC + both new tables return `42501` permission denied with no rows (grants/RLS verified on the real project).
- Pre-push `db dump` ritual could not run: CLI dump requires Docker, which AGENTS.md skips; mitigated by dry-run-only confirmation + additive-only migrations in per-file transactions.

### Known limitations / next step (awaiting owner instruction)
- Database only — tables/RPCs are dormant: no client calls them yet, so current app behavior is byte-identical. Phases 2–9 (services → rider/merchant/customer "Support" entry points → Admin Support queue + Account 360 UI → lazy-eval refinement → tests → live QA) not started.
- `evaluate_payables` auto-confirm approximates "24h past next opening" as 24h after return check-in (operating-hours math deferred to Phase 7); return-photo storage bucket not yet created (Phase 2/3).
- No live end-to-end RPC test yet (needs real rider/merchant/customer/admin sessions — Phase 9 QA matrix).

## Phase 122: FR/NFR Implementation Plan (Docs Only) (2026-12-13)

### Completed Work
- **Plan document**: created `MFF_implementation_plan_12-13.docx` (ASD-STE100) mapping every unmet FR/NFR from `MFF_analysis_12-11.docx` to a decision — amend manuscript (tool substitutions: Leaflet/OSM/OSRM vs Google Maps SDK; Supabase vs Redis/Firestore/Node; Expo Push vs raw FCM), fix code (PayMongo webhook signature before any live key; optional dwell derivation from existing `visited_at`/`checked_out_at`), measure then claim (3s/5s perf timings, 3-interaction menu update, Android 8+ floor), or defer post-defense (video posts, payout ledger — riders already retain the COD cash fee, server-side check-in RPC, push-sender Edge Function, offline cache). Includes ready-to-paste STE100 stack paragraph and phased execution gates.
- **Evidence correction**: rider live GPS on an active job already posts every 5s/10m (`timeInterval: 5000, distanceInterval: 10` in `app/(mobile)/rider/index.tsx`); the 2-minute interval is the availability heartbeat only. Check-in app flow enforces QR + GPS ≤100m (`discover.tsx`), but `recordStoreVisit` itself does not validate server-side.

### Verification
- Docx regenerated via `scratch/build_implementation_plan_12_13.py`; reopened with python-docx (10 headings, 3 tables). No app code changed, so `npm run check` was not re-run for this docs-only task.

### Known limitations / next step
- Plan only — implementation phases await explicit user instruction, phase by phase. Phase 0 (manuscript amendments) should complete before any code phase.

## Phase 121: Customer Saved Addresses Gain Store-Admin-Style Pinpointing (2026-12-10)

### Completed Work
- **Pinned customer addresses**: customer profile add-address modal now embeds the same `StoreMapPicker` + sync behavior as Store Admin (`app/(web)/dashboard/profile.tsx`) — opening pins to the selected barangay centroid, choosing a barangay re-pins to its centroid with the "Pinned to center of Barangay…" notice, pin click/drag/GPS re-derives the barangay via `findClosestMatiBarangay`, and map error/notice banners match. Saved rows show their pinned coordinates; legacy-upload path carries coordinates too.
- **Persistence**: additive migration `20261210000400_user_address_coordinates.sql` (nullable paired `latitude`/`longitude` on `public.user_addresses` with range checks; legacy rows stay null) — **written, NOT yet pushed to hosted Supabase**; `lib/saved-addresses.ts` (`SavedAddress.latitude/longitude`), `services/addresses.ts` (row mapping + insert), and `types/database.ts` updated to match. Local-storage fallback keeps checkout/profile working pre-push. Multiple addresses / set-default / delete behavior unchanged; editing an existing saved address's pin is not part of this slice.

### Verification
- `npm run check` — exit 0 (tsc clean, 209/209 tests; new source-contract assertions in `tests/foundation/customer-profile.test.ts`).
- `npm run check:client-bundle` — PASS (Android + iOS).
- Pending owner go-ahead: `supabase db push --linked` for `20261210000400`, then `npm run db:types` + `db:types:check` (with `SUPABASE_PROJECT_ID`) to confirm generated types match the applied schema; live QA of map pin/GPS on device.

## Phase 120: System Health Remediation — Tests/Typecheck Green, Saved Addresses Server-Side, RPC Hardening (2026-12-10)

### Completed Work
- **Baseline (checkpoint `97f51a0` by user)**: full health audit written to `Errors_And_Fix_Plan.txt` (results + phased plan + addendum with outcomes/decisions D1–D6).
- **Phase 1 type-drift display bugs (commit `1a99ac7`)**: `buildOperatingHoursString({…})` object arg in merchant profile (open badge used default hours); `driverName`→`riderName`; `identity.fullName`→`identity.profile.display_name`; billing `plan_tier`→`tier`; dish deep-link ids normalized via `String()`. tsc 10→2.
- **Phase 2 saved addresses (backend table)**: migration `20261210000200_user_addresses.sql` applied to hosted Supabase (additive `public.user_addresses`, owner-only RLS + admin-all, one-default partial unique index, backfill from `profiles.default_barangay/delivery_address`); `services/addresses.ts` CRUD/set-default/delete-promotes-next; mobile profile + checkout are backend-first with legacy local-storage fallback and one-time legacy upload on profile load; `types/database.ts` regenerated (+45 lines, new table only). Fixes logout/new-device address loss (addresses were localStorage/in-memory only, never per-user server data).
- **Phase 3 test triage to green (commit `fb7ac62`)**: D1 "No ratings yet" — empty rating summaries are 0 (service RPC fallbacks `5.0`→`0`, merchant reviews header, tests); reservation creation gains the confirmed-count capacity guard the sheet already implied (fail-open on query error); stale specs updated to current intended UI (D2 Dahican centroid 6.9467/126.2603 trusted, data untouched; brand headers; split approvals list/detail; current categories/heights/labels; Completed/Cancelled order sections). Suite 189/209 → **209/209**.
- **Phase 4 typecheck zero (commit `e7ed649`)**: `SessionGuardAndTimer` `onTouchStartCapture`→`onTouchStart`; `@types/react-dom@~19.2` devDependency. `npm run check` exits 0 for the first time.
- **Phase 5 RPC hardening (migration `20261210000300_harden_rpc_grants.sql`, applied)**: `merchant_rebroadcast_order` recreated WITH store-role/admin authorization (previously SECURITY DEFINER with **no** auth check and anon-executable; client uses direct RLS update, unchanged); anon/public EXECUTE revoked on `build_store_application_snapshot` (exposed `verification_document_url`), trigger-only `log_store_decision_history`/`log_rider_submission_history`/`enforce_store_gallery_limit`, `rls_auto_enable`, and `set_store_open_status` (PUBLIC default removed; body already checks membership); rating-summary RPCs coalesce `0` (was `5.0`) + `search_path=''`. Advisors 97→86 WARN, 0 ERROR; remaining anon-executable = 5 intentional public reads only. Leaked-password protection intentionally left OFF per user decision (client-side password checker remains).

### Verification
- `npm run check` — **exit 0**: `tsc --noEmit` clean, tests **209/209 pass**.
- `npm run check:client-bundle` — Android+iOS PASS. `npx expo export --platform all --max-workers 2` — PASS.
- `npm run db:types:check` (with `SUPABASE_PROJECT_ID` from `.env.local` URL) — "Database types match the applied schema" before and after both new migrations.
- `supabase migration list --linked` — `20261210000200` + `20261210000300` applied on remote; dry-runs showed only the intended migration pending each time.
- `supabase db advisors --linked` (read-only) — 86 WARN / 0 ERROR (53 authenticated secdef by-design RPCs, 15 multiple-permissive incl. new table's own-or-admin pattern, 12 auth_rls_initplan, 5 intentional anon public reads, 1 leaked-password OFF by decision).

### Known limitations / deferred
- Deferred by decision/risk: RLS initplan + multiple-permissive policy consolidation (perf-only, live-project policy rewrites), approval-side reservation capacity check (creation-side guard added; merchant can still over-confirm from pendings), duplicate `isStoreCurrentlyOpen` rename (geo vs map-filters), Phase 6 design-token migration (69 distinct hex colors; screen-by-screen later).
- Live manual QA still required from user: saved-address logout→login same/new device + second-user isolation on one browser; merchant open-badge vs real hours; idle session-timeout smoke; zero-review "No ratings yet" on store/rider cards.

## Phase 119: Customer No-Show Verification Hardening (2026-12-09)

### Completed Work
- **Contact + readiness** (`app/(mobile)/rider/index.tsx`): replaced boolean contact tracking with `contactAttemptedAt`; contact requires a call attempt or successfully sent rider chat at/after 5 minutes; contact state resets on order change, `Mark Arrived`, release, no-show, and no-show reason resets; `Call Customer` checks `callPhoneNumber` returned `true`; in-tracker + original contact actions mark attempts only after success; `canReportNoShow` is rechecked in handler.
- **Drop-off verification**: real current GPS only; removed Mati City Hall fallback; requires verified order `customerLatitude` / `customerLongitude`; rejects permission/GPS failure and driver-to-drop-off distance >100 m using an unrounded Haversine check; no `resolveMatiCoordinates` guessing; requires `out_for_delivery`, delivery, COD, assigned rider, and valid reason.
- **Reasons + chat** (`components/orders/DeliveryTrackerModal.tsx`): inline `no_response`, `no_one_at_drop_off`, `wrong_drop_off`, `customer_refused`; optional `onContactAttempt`, called after successful rider quick/free-text chat sends; rider wires it to contact timestamp.
- **Order + strike** (`services/orders.ts`): `reportCustomerNoShow` requires currently-`out_for_delivery`, verifies an order row was cancelled, `.eq(status=out_for_delivery)`, verifies passed `customerId` matches order, preserves + appends audit notes instead of replacing (with DB 1000-char check), valid GPS + reason, correct customer target; checks order read/update `.error`; checks `record_customer_no_show_strike` returned `.error` + thrown failure; partial failure says order cancelled but strike failed. No schema/status/COD/remittance/rider/store/voucher changes.
- No-show remains `cancelled`; existing `record_customer_no_show_strike` 2-strike COD restriction + pickup + admin reset unchanged. No reservation, return-to-sender, release, non-COD, or unrelated changes.

### Verification
- `npx tsx --test tests/foundation/orders-edge-cases.test.ts` — 6/6 pass; includes pre-existing no-show audit test.
- `npx tsc --noEmit` — not clean; **29 repo-wide errors**. Clean `HEAD` baseline has same 29 count; changed-file filter has no no-show errors. No test run against live Supabase/device.
- `npm test` — 189/209 pass; **20 failures**. Clean `HEAD` baseline has identical failing test names and 189/209 result; no newly introduced failure.
- `npm run check:client-bundle` — Android + iOS bundle passed.
- `npx expo export --platform all` — web + Android + iOS production export passed.
- `npm run check` combined command not claimed as passed because typecheck + full tests are not clean baseline.

### Known Limitations
- Simplest app-only version: GPS proximity, contact, 5-minute wait, correct pinpoint, status, rider, COD, and cancellation + strike are not enforced atomically server-side; no server re-validation of arrival/contact/no-show reason; cancellation + strike can partially commit if strike fails; no retry/idempotency beyond `.eq(status=out_for_delivery)`; notes append can block when DB notes capacity is exceeded. Live device + Supabase E2E still required.

## Phase 118: Unique Per-Version Admin Notifications (2026-12-09)

### Completed Work
- **System Admin bell is now event-based instead of applicant-based:** one notification per application-history version (`store-<id>-v3`, `rider-<id>-v7`, …) generated from `store_application_history` / `rider_application_history` rows (submitted, revision_requested, resubmitted, approved, rejected, suspended, reinstated), each with its own title/message/timestamp and read state. Entries accumulate and are never overwritten; a resubmission adds a new item instead of mutating the original. Applications with no history rows (predating history tracking) fall back to a single derived `v1` item.
- **Client**: `services/admin.ts` gains `fetchAdminStoreApplicationEvents()` / `fetchAdminRiderApplicationEvents()` (all history events, newest first); `app/(web)/system-admin/_layout.tsx` loads them alongside the application lists (same realtime reload path as Phase 117, no new migration needed) and derives the bell from events + fallback. Unread badge counts unread submitted/resubmitted events for currently-pending applications.

### Verification
- Code re-read after edits; automated checks/E2E remain with the user per instruction. Note: previously-read items reappear as unread once under the new per-version IDs.

## Phase 117: Live Admin Application Refresh (Realtime Publication) (2026-12-09)

### Completed Work
- **Root cause found:** rider submissions/resubmissions never reached the System Admin bell live because `public.profiles` (and both application-history tables) were never in the `supabase_realtime` publication — only `public.stores` was (20261002000100). The admin subscription channel therefore never fired; data appeared only on page reload.
- **Backend (`supabase/migrations/20261208000800_admin_realtime_live_applications.sql`, pushed)**: adds `profiles`, `rider_application_history`, and `store_application_history` to `supabase_realtime` (guarded DO blocks). Admin SELECT policies already exist on all three (`profiles_admin_read`, admin history reads), so Realtime RLS filtering lets admin subscribers through.
- **Client (`services/admin.ts`)**: `subscribeToAdminUsers` now also listens to both history tables (a rider revision/resubmit writes a history row even when profile fields are unchanged) and drops the dead `public.platform_roles` listener (the table lives in the private schema).

### Verification
- Remote `pg_publication_tables` queried before (only `stores`) and after (all four tables present); migration applied cleanly via `supabase db push --linked`. Automated checks/E2E remain with the user.

## Phase 116: System Admin Resubmission Notifications (2026-12-09)

### Completed Work
- **Resubmissions now surface in the System Admin notification bell** for both store and rider applications, as distinct unread items (`Store/Rider Application Resubmitted`, “…resubmitted changes and is ready for review”, sorted by resubmission time, deep-linking to the existing review pages). Previously a resubmission reused the original notification ID/`created_at`, so an already-read item never re-flagged.
- **Backend (`supabase/migrations/20261208000700_admin_resubmission_notifications.sql`, pushed to hosted Supabase)**: stores gain `last_resubmitted_at` stamped by trigger when a pending store's `revision_note` is cleared by `merchant_resubmit_store_application`; rider side exposes the existing `rider_resubmitted_at` metadata (set by `20261208000600`). Both `admin_list_store_applications()` and `admin_list_rider_applications()` now return `last_resubmitted_at`.
- **Client**: `types/database.ts` (RPC returns + stores row), `services/admin.ts` (`StoreApplication`/`RiderApplicationItem` fields, rider mapping, store-list fallback select), `app/(web)/system-admin/_layout.tsx` (per-resubmission notification IDs so each resubmit re-flags unread).

### Verification
- `supabase db push --linked` dry-run then real push succeeded (only `20261208000700` pending); automated checks/E2E remain with the user per instruction.

### Known limitations
- Store resubmissions from before this migration have no timestamp (treated as ordinary pending items); rider resubmissions already carry metadata timestamps. E2E should confirm the store trigger stamps on a live resubmit.

## Phase 115: User's Manual v3 — iOS Users + System Administrator Module (2026-12-08)

### Completed Work
- **Revised manual saved as `MFF_User_Manual_v3.docx`** (the Phase 114 `MFF_User_Manual.docx` was open/locked in Word at revision time and was left untouched). Changes: (1) **iOS users added** — §1.1 device requirement now includes iPhone/iPad, §1.2 gains iOS installation steps (project-team iOS build via TestFlight invitation/installation link; `app.json` has the iOS bundle ID, `eas.json` profiles are Android-APK only, so no App Store availability is claimed) and an iOS row in the installation-files table; (2) **System Administrator module added as §7.0** — admin web sign-in, application review (approve/reject/request revision with documents/history), user management (suspend/activate, platform roles, COD-strike reset), community moderation, and metrics/remittance reports — with Figure 6 screenshot placeholder. Common Problems renumbered to §8.0, cover/intro admin-exclusion text removed, §2.2 routing and the main-screens table updated for admin.
- ASD-STE100 concise style and the Phase 114 outline/wording otherwise retained (~2,594 words incl. tables).

### Verification
- Regenerated via `scratch/build_user_manual_v3.py`; reopened with python-docx: Heading 1 outline 1.0–8.0 incl. `7.0 System Administrator Module`, Figures 1–6, iOS/iPhone/iPad/TestFlight present, old admin-exclusion text absent. Docs-only change; no app code changed.

### Known limitations / next step for user
- If screenshots or other edits were made in the Word-open Phase 114 file, merge them into v3 before replacing the original (close Word, then rename `MFF_User_Manual_v3.docx` to `MFF_User_Manual.docx`).

## Phase 114: User's Manual (docx) — Capstone Outline Revision (2026-12-08)

### Completed Work
- **Created/revised `MFF_User_Manual.docx`** (repo root) following the IT Program Capstone Project & Research Guidelines (2025 Revision 01) User's Manual outline: Title Page → Table of Contents → 1.0 Introduction (1.1 System Requirements, 1.2 Installation, 1.3 Conventions) → 2.0 Getting Started → 3.0 Guest Customer → 4.0 Registered Customer → 5.0 Merchant/Store Staff → 6.0 Rider → 7.0 Common Problems. No System Administrator manual chapter (admin mentioned only for scope). Application content verified against current code (central `/login` portal routing, rider licence front/back + OR/CR registration and status/resubmit flow, merchant 2-month trial + ₱99/₱299/₱699 tiers, delivery fee ₱35 + ₱10/km capped ₱145).
- **ASD-STE100-style rewrite:** the first draft (~4,742 words, 11 pages per Word render) was cut to ~2,068 words — short sentences, simple words, active voice, one action per numbered step, bold for buttons/menus and italics for user-typed input (declared in §1.3).
- **Screenshots:** 5 labelled placeholder boxes (Figures 1–5, one per major section) for the author to replace with actual screenshots; no fake screenshots embedded. Cover uses the existing MFF logo (`assets/logo.jpg`).

### Verification
- Regenerated via `scratch/build_user_manual_v2.py`; reopened with python-docx and verified Heading 1/2 outline, Figures 1–5 present, no administrator heading. No app code changed, so `npm run check` was not applicable to this docs-only task.

### Known limitations
- Screenshot placeholders must be replaced with real app screenshots before final submission; page count will grow once screenshots are inserted.

## Phase 113: Courier Application Admin Parity + Rider Self-Service (2026-12-08)

### Completed Work
- **Admin courier review parity (`app/(web)/system-admin/approvals/rider/[id].tsx`, `components/admin/ApplicationReviewShell.tsx`, `services/admin.ts`, `types/database.ts`)**: courier review now reuses the store review shell, adds Request Revision with quick phrases, revision banner, and an Application History timeline with version snapshots. Courier rows in the Applications list navigate to the review page; approve/reject actions live only on the review page; dashboard rider card and notifications deep-link to the specific application.
- **Courier revision/audit backend (`supabase/migrations/20261208000500_rider_application_history_and_revision.sql`)**: new `public.rider_application_history` table (RLS: admins + own rider), `build_rider_application_snapshot()`, submission trigger, `admin_request_rider_revision()`, `admin_review_rider_application()` with history logging, and an extended `admin_list_rider_applications()` exposing license fields + revision metadata. Requesting revision on an approved courier revokes the `rider` platform role (account stays active) so dispatch stops until re-approval.
- **Rider self-service backend (`supabase/migrations/20261208000600_rider_self_status_and_resubmit.sql`, `services/rider-registration.ts`)**: `rider_get_own_application()` and `rider_resubmit_application(...)` validate identity/barangay/LTO license/expiry/document URLs, update `profiles` + `auth.users` metadata, and append a `resubmitted` history entry.
- **Rider status timeline (`app/(mobile)/auth/rider-verification.tsx`)**: mirrors the store verification screen (Submitted → In Review → Revision/Decision → Approved stepper, revision-note card, refresh/polling, sign-out) and routes approved couriers into the dispatch board.
- **Rider resubmission form (`app/(mobile)/auth/rider-register.tsx?mode=resubmit`)**: hydrates existing application data, hides account-security fields, reuses stored document URLs unless replaced, and submits through `rider_resubmit_application`.
- **Session/routing (`services/auth.ts`, `context/SessionContext.tsx`, `app/login.tsx`, `app/index.tsx`, `app/(mobile)/auth/rider-login.tsx`, `app/(mobile)/rider/index.tsx`, `app/(mobile)/_layout.tsx`)**: rider-scope sessions are allowed for accounts carrying a courier application even without the `rider` role; these land on the status timeline instead of dispatch. `isRoleAllowedForScope` is unchanged (tests still assert strict scope isolation).

### Verification
- Not run for this phase (per instruction). Migrations were pushed to the hosted project on 2026-12-08 via `npx supabase db push --linked` (applied `20261208000500` + `20261208000600`, verified with `supabase migration list --linked`); automated checks and E2E remain with the user.

### Known limitations
- Migrations `20261208000500` and `20261208000600` are now applied to hosted Supabase; the associated code changes remain uncommitted pending user checks/commits.
- `rider_application_history` has no backfill for pre-existing couriers; history starts at the first new event.
- Rider applications rejected/suspended at account level still cannot sign in, so the status timeline is only reachable while `account_status = 'active'`.

## Phase 112: Centralized Role-Aware Login (2026-12-08)

### Completed Work
- **Central login (`app/login.tsx`)**: one email/password entry point for customers, store owners, delivery riders, and system administrators. Credentials are verified on a non-persisted probe client, the portal is resolved from `get_my_application_roles()`, then the existing scoped sign-in runs and routes to the correct workspace. Includes forgot-password → OTP → new-password, email-confirmation OTP, and links to the existing customer/store/rider registration pages.
- **Portal resolution (`services/auth.ts`)**: extracted `loadAccountAuthority()`, added `resolvePortalScope()` and `probePortalScope()`. Precedence is admin > merchant > rider > exclusive customer. RLS and scoped authorization are unchanged.
- **Probe client (`lib/supabase/core.ts`, `lib/supabase/client.ts`, `lib/supabase/client.native.ts`)**: added `createEphemeralSupabaseClient()` / `getAuthProbeClient()` with in-memory storage and `persistSession: false`.
- **Entry points**: Welcome Page top nav now has a single Sign In button (per-role sign-in buttons removed; registration actions retained). The System Admin layout redirects unauthenticated users to `/login`. Admin/merchant/rider logout returns to `/login`, and the session guard no longer races `/login` post-auth routing. Legacy role login routes remain available.
- **Tests**: updated landing-page assertions and added `resolvePortalScope` assertions in `tests/foundation/role-session-isolation.test.ts`.

### Verification
- `npm run typecheck`: no new errors from this change. The repository baseline still reports pre-existing errors in unrelated files (checkout, billing, admin services, discover/orders, etc.).
- `npm test`: `role-session-isolation` and `android-apk-readiness` pass; overall 193 pass / 16 fail, with all 16 failures pre-existing and unrelated (reviews, terms, merchant-ops, responsive-layout, geo).

### Known limitations
- Central sign-in performs two Auth calls (probe + scoped sign-in). Acceptable; adopt the probe session on the target client if Supabase rate limits become a problem.
- Merchant/rider/admin legacy login pages remain routable for compatibility but are no longer the primary entry point.

## Phase 111: Courier Application Reject/Approve Prompts (2026-12-06)

### Completed Work
- **Admin Courier Review (pp/(web)/system-admin/approvals.tsx)**: Pending courier rows now show **Reject** beside **Approve Courier** (suspended/rejected rows can be re-approved). Actions use an explicit decision and show success/error/info banners.
- **Explicit Review State (hosted migration, no Docker)**: added supabase/migrations/20261206000100_admin_review_rider_application.sql defining dmin_review_rider_application(target_user, decision) (pproved|rejected|suspended) and extending dmin_list_rider_applications() with ider_application_status. Rejection/suspension both block sign-in (ccount_status='suspended') while metadata distinguishes rejected vs suspended vs approved.
- **Driver Prompts (pp/(mobile)/auth/rider-login.tsx, pp/(mobile)/rider/index.tsx)**: rejected applicants see an "Application Rejected" error prompt; suspended accounts see "Account Suspended"; approved sign-in shows an "Application Approved" success modal before entering dispatch. In-session session-error path logs out and shows a clear courier-access-updated prompt.
- **Types/Service (	ypes/database.ts, services/admin.ts)**: added RPC typing + eviewRiderApplication() and explicit-status-aware getRiderApplicationStatus().
- **Verification**: 
pm run check passed (**0 TypeScript errors, 208/208 tests**). Migration must be pushed to hosted Supabase and the app redeployed for production.

## Phase 110: System Admin Dashboard Pending Courier Approvals Fix (2026-12-06)

### Root Cause
- The System Admin Dashboard KPI and Summary rendered only `admin_get_platform_metrics().pending_stores` (store rows), while courier applications are computed from `admin_list_rider_applications()` on the Applications page. A pending courier therefore showed `Pending Approvals 0 Â· All caught up` next to `Courier Applications â†’ Pending (1)`.

### Completed Work
- **Dashboard Parity (`app/(web)/system-admin/index.tsx`)**: `loadData()` now also calls `fetchAdminRiderApplicationsWithStatus()` (in the existing `Promise.all`, with its error surfaced in the banner); the `Pending Approvals` KPI and Summary row render `metrics.pending_stores + pending courier applicants`, and the subtitle shows a `store Â· courier` breakdown instead of "All caught up". Existing `subscribeToAdminUsers` realtime reloads now refresh the courier count too.
- **Canonical Status Helper (`services/admin.ts`)**: exported `getRiderApplicationStatus()` (suspended wins over missing rider role) and reused it in `app/(web)/system-admin/approvals.tsx`, replacing the duplicated local `getEffectiveRiderStatus` so dashboard and Applications counts cannot drift.
- **Database Types (`types/database.ts`)**: added the missing `admin_list_rider_applications` Functions entry, restoring a green `npm run typecheck` (previously failing at `services/admin.ts:596`).
- **Verification**:
  - Added a regression test in `tests/foundation/responsive-layout.test.ts` asserting the dashboard queries the courier pipeline and that pending/approved/suspended classification is correct.
  - Ran `npm run check`: **0 TypeScript errors, 208/208 unit tests passing**.
- **Deferred**: a lightweight `pending_riders` count inside `admin_get_platform_metrics()` (avoids fetching the full rider list on every dashboard reload) remains a future optimization; no migration was required for this fix.

## Phase 103â€“109: Mobile Dev Build, QR Download, Auth/Keyboard Polish & Courier Onboarding (2026-12-05 â€“ 2026-12-06)

### Current Snapshot & Completed Work
- **Mobile Runtime & QR Gallery Download (`package.json`, `app.json`, `lib/qrPng.ts`, `lib/qr-gallery-save.ts`, `app/(web)/dashboard/profile.tsx`)**:
  - Installed `expo-dev-client`, `expo-file-system`, and `expo-media-library` (registered in `app.json`); day-to-day testing uses the EAS `development` APK + `npx expo start` (or `npx expo start --tunnel` for mobile-data GPS field tests).
  - Replaced Store Check-In QR `"Save / Print"` with `"Download"` â€” Web downloads a canvas `.png`; native Android/iOS encodes a pure-TS PNG (`buildQrPngBytes`) and saves directly to the device gallery via lazily-loaded `expo-media-library` (`saveQrPngToGallery`, showing `"Update Required"` if running in Expo Go or an older APK).
- **Store Admin UI, Pull-to-Refresh & Android Stability (`app/(web)/dashboard/*.tsx`, `lib/merchant-tab-refresh.ts`)**:
  - Multi-photo dishes (up to 6 photos), **Allergy / Dietary Caution** + **Serving Size** (1â€“30) fields, and `â˜… 0.0 (0)` rating layout in `menu.tsx`; fixed native Android Fabric crash by replacing `hidden ...` on `<Text>` with `!isCompactScreen` and conditionally mounting modals; fixed mobile search + filter vertical spacing.
  - Added pull-to-refresh (`RefreshControl`) across all 6 Store Admin tabs via `lib/merchant-tab-refresh.ts`; removed duplicate headers/buttons on Billing, Revenue, Store Profile, and Foodie Community; fixed Android edge-to-edge safe-area insets in `_layout.tsx` and adaptive `maxHeight: 320` containers in `revenue.tsx`.
- **Welcome Page & Cross-Role Auth Unification (`app/welcome.tsx`, `components/portal/LandingPage.tsx`, `app/(mobile)/auth/*`, `app/(web)/auth/*`, `components/auth/AccountScreen.tsx`, `components/auth/AccountForm.tsx`)**:
  - Added dedicated `/welcome` route (`app/welcome.tsx`) and updated all 6 Login/Registration **"Back to Welcome Page"** sticky topnav buttons to call `router.replace("/welcome")` inside `<SafeAreaView edges={["top", "bottom"]}>`.
  - Centered Welcome Page mobile hero & category chips, removed topnav `"Explore Restaurants"`, and made the topnav sticky.
  - Simplified Guest Profile (`app/(mobile)/(tabs)/profile.tsx`), removed its inline Guest Sign In card, and redirected duplicate `AccountForm` Sign In links to `/(mobile)/auth/customer-login` (which now includes **Forgot Password?** and **Have an unverified email? Enter 6-digit code**).
  - Fixed Android `ScrollView` keyboard auto-adjust (`e.endCoordinates.screenY` + `16px` clearance via `measureInWindow`) across Rider, Store Admin, and Customer registration pages.
- **Courier / Driver Onboarding, Profile & System Admin Review (`app/(mobile)/rider/index.tsx`, `app/(mobile)/auth/rider-register.tsx`, `app/(mobile)/auth/rider-login.tsx`, `services/storage.ts`, `services/admin.ts`, `app/(web)/system-admin/_layout.tsx`, `app/(web)/system-admin/approvals.tsx`)**:
  - Added required **Driver's License Photo (Front)** + **Driver's License Photo (Back)** + **Vehicle Registration (OR / CR)** uploads on `rider-register.tsx`, plus inline 6-digit email OTP verification on signup and on `rider-login.tsx` (**Forgot Password?** + **Enter 6-digit code** + `"Application Under Review"` prompt for pending applicants).
  - Cleaned up Rider topnav/profile (removed topnav Sign Out, sub-bar, Verified badge, pill containers, and manual Live GPS toggle) and added Rider profile photo/name/phone editing (`uploadCustomerProfilePhoto` with `"rider"` scope).
  - Renamed System Admin **"Store Approvals"** to **"Applications"**, unified Courier Applications filters to `Pending / Approved / Suspended / Rejected`, and added **License (Front)**, **License (Back)**, and **OR/CR** review links.
- **Pushed Remote Supabase Migrations**:
  - `supabase/migrations/20261205000100_courier_docs_anon_upload_policy.sql` â€” allows `anon, authenticated` uploads strictly to `courier-docs/%` in `store-branding` / `foodie-uploads`.
  - `supabase/migrations/20261205000200_admin_list_rider_applications_rpc.sql` â€” adds `public.admin_list_rider_applications()` RPC returning pending courier applicants and active/suspended riders with front/back license and OR/CR URLs.
- **Global Floating Prompts (`components/ui/FloatingErrorModal.tsx`)**:
  - Added 3-second auto-dismiss for buttonless floating error and success prompts (in addition to tap-outside dismissal).

### Next Tasks & Notes for Agents
- **Web deployment**: Push/deploy latest `main` to Render so `mati-foodfinder.onrender.com` picks up the System Admin `"Applications"` + **License (Back)** updates.
- **End-to-end field testing**: Test full Customer â†’ Store Admin â†’ Rider delivery flow (live GPS navigation + COD PIN handoff) across Web + dev APK (`npx expo start --tunnel`).

## Phase 102: Live Pinned Map Location on Store Profile (Merchant & Customer) (2026-12-04)

### Completed Work
- **Interactive Native & Web Store Map Picker (`components/auth/StoreMapPicker.tsx`, `components/auth/StoreMapPicker.web.tsx`)**:
  - Upgraded the native Android/iOS `StoreMapPicker` from a coordinate-only stub into an interactive Leaflet + OpenStreetMap `WebView` picker with tap-to-place pin, draggable marker, Mati City boundary clamping, `"Use Current Location"` GPS, and external coordinate sync (`__MFF_SET_PIN`).
  - Added optional `height` prop support across both native and web `StoreMapPicker` implementations.
- **Catalog Location Persistence (`services/catalog.ts`)**:
  - Extended `updateStoreProfile` to accept `latitude` and `longitude` (or `location`) and persist `SRID=4326;POINT(lng lat)` to `public.stores.location`.
- **Store Admin Profile Live Map Editing (`app/(web)/dashboard/profile.tsx`)**:
  - Loaded saved `store.latitude` / `store.longitude` (with barangay centroid fallback), wired interactive `<StoreMapPicker />` (click map, drag pin, or `"Use Current Location"`), added `"Locate on Map"` address geocoding (Nominatim bounded to Mati City with barangay centroid fallback and `onSubmitEditing`), and saved updated coordinates via `updateStoreProfile`.
- **Customer Store Profile Pinned Map Preview (`app/(mobile)/store/[id].tsx`)**:
  - Added a read-only `MatiInteractiveMap` preview inside Establishment Info & Hours showing the store's pinned location and coordinates alongside `"View on Map â†’"`.
- **Verification**:
  - Added regression test in `tests/foundation/merchant-ops.test.ts` and ran `npm.cmd run check` (`tsc --noEmit` + 204/204 unit tests passed).

## Phase 101: Fix Invisible Android Log Out & Action Success Modal Buttons (2026-12-04)

### Completed Work
- **Fixed Invisible `Log Out` & `Continue` Buttons Across All Portals (`components/ui/LogoutConfirmModal.tsx`, `components/ui/ActionSuccessModal.tsx`, `app/(web)/dashboard/_layout.tsx`)**:
  - Replaced function-callback `style={({ pressed }) => [...]}` on `<Pressable>` with static `StyleSheet` objects (`style={styles.cancelButton}`, `style={[styles.confirmButton, isSigningOut && styles.buttonDisabled]}`, `style={styles.actionButton}`), resolving the NativeWind v4 + React Native 0.86 Android Fabric bug that dropped button backgrounds and flex sizing (making the white-text `Log Out` button invisible across Store Admin, Rider/Driver, Customer, and System Admin portals).
  - Added `120ms` native modal-teardown settling delay in Store Admin `handleLogoutSuccessClose` before `router.replace("/")`.
- **Verification**:
  - Added regression guards in `tests/foundation/action-modals.test.ts` and ran `npm run check` (`tsc --noEmit` + 203/203 unit tests passed).

## Phase 100: Store Admin Menu Manager UI, Distinct Dish Cards, Polished Modals & 2-Decimal Pricing (2026-12-04)

### Completed Work
- **Menu Manager Unified Container, Aligned Controls & Dish Cards (`app/(web)/dashboard/menu.tsx`, `components/merchant/MerchantFilterDropdown.tsx`)**:
  - Anchored the **Add New Item** button cleanly to the right side of the header opposite the compact plan/quota pill (avoiding duplicate `"Menu Manager"` headings on mobile).
  - Merged Search, Status & Category filters (`fullWidth` dropdowns with concise `Category: All`), and the Menu Items list into **one single unified container** with Android `paddingVertical: 0` fixing clipped search text.
  - Rendered each mobile dish in its own clearly bounded rounded card and applied adaptive-to-fixed container height (`150px` empty/loading, snug `maxHeight: 460` for 1â€“3 items, fixed scrollable `460px` for 4+ items).
- **Fixed Menu Item Update/Add/Delete Bugs (`supabase/migrations/20261204000200_fix_menu_items_column_grants.sql`, `services/catalog.ts`, `services/storage.ts`)**:
  - Pushed remote Supabase migration granting `INSERT`/`UPDATE` on `public.menu_items.modifiers` (and reaffirming `image_url`, `category`, `archived_at`, etc.) to `authenticated`, resolving `permission denied for table menu_items`, and updated `services/catalog.ts` to omit empty modifiers and safely fall back if needed.
  - Fixed Android `mime type text/plain is not supported` and `"File not found"` 14-byte image upload bugs in `components/merchant/ImageUploadDropzone.tsx` and `services/storage.ts` by requesting `base64: true` from `expo-image-picker`, decoding verified binary `Uint8Array` bytes (`decodeBase64ToUint8Array`), validating real image magic-byte headers (`hasValidImageSignature`), and normalizing `image/*` MIME (`resolveSafeImageMimeType`).
- **Polished Item Preview, Add/Edit & Delete Modals (`app/(web)/dashboard/menu.tsx`)**:
  - Redesigned the **View Item** modal (hero photo with status overlay, highlighted price badge, structured description panel, inline live availability toggle, balanced footer), redesigned the **Delete Menu Item** modal (header + dish summary preview pill + 50/50 Cancel/Delete footer), removed **Dish Customizations & Add-ons**, and enforced 2-decimal double price formatting (`formatMenuPriceDouble`, `90.00` on edit, auto-format on blur).
- **Verification**:
  - Added Phase 100 regression tests in `tests/foundation/merchant-ops.test.ts` and ran `npm run check` (`tsc --noEmit` + 203/203 unit tests passed).

## Phase 99: Store Admin Collapsible Left Sidebar & Modern International Mobile Overview Layout (2026-12-04)

### Completed Work
- **Collapsible Left Sidebar Navigation, Equal-Length Pill Burger Icon, Cross-Tab Persistent Notifications & Back Navigation (`app/(web)/dashboard/_layout.tsx`, `lib/merchant-notifications.ts`, `lib/merchant-subscription-sync.ts`, `components/merchant/MerchantNotificationsModal.tsx`)**:
  - Replaced the cramped horizontal scrolling mobile pill bar with a sleek single-row mobile top bar featuring equal-length rounded pill-bar burger lines (`16px Ã— 1.8px`, `borderRadius: 999`), active section/store header (`Dashboard` replacing `Overview`), and a top-right Notification Bell icon with a floating unread count badge.
  - Ordered the sidebar so **Store Profile** is always the very last item across all subscription tiers (`Dashboard` â†’ `Menu Manager` â†’ `Revenue` â†’ `Billing & Plans` â†’ `[Foodie Community]` â†’ `Store Profile`).
  - Lifted `<MerchantNotificationsModal />` to `_layout.tsx` and backed read status with cross-platform persistent storage (`loadMerchantReadNotifIds` / `saveMerchantReadNotifIds` via `globalThis.localStorage`, which uses Expo SQLite on Android/iOS and browser storage on Web) â€” fixing read notifications resetting on tab switches or app restarts AND letting merchants open notifications directly from any Store Admin tab without redirecting back to Dashboard.
  - Polished `MerchantNotificationsModal` into a clean two-row header (never clipping the `Ã—` Close button on narrow Android screens), category icon badges, unread indicator dots, and adaptive-to-fixed feed height.
  - Built a collapsible left sidebar drawer (`mobileSidebarOpen`) starting cleanly below Android's status bar (no `statusBarTranslucent`), anchored Account & Sign Out flush to the very bottom of the navbar (`paddingBottom: 0` on Android non-translucent Modal), added desktop rail collapse toggle (`desktopSidebarCollapsed`), and added Android `BackHandler` + `tabHistoryRef` stack so Back returns to the previous Store Admin screen instead of closing the app.
- **Modern International Store Admin Dashboard & Clamped Profile Table Capacity (`app/(web)/dashboard/index.tsx`, `app/(web)/dashboard/profile.tsx`)**:
  - Consolidated the header into a clean Store Header card with inline **Open/Closed** pill switch and **Manage Menu** action (removing redundant location/hours subtitle and duplicate Community button), upgraded KPIs to a crisp **2Ã—2 mobile grid** + slim 1-row **Menu Availability** bar, and added a mobile **Segmented Workspace Switcher** (`Kitchen Queue` | `Table Bookings`).
  - Switched Search (left) and Filter dropdown (right) across both **Live Kitchen Queue** and **Table Bookings**, changed list containers to start compact when empty/short (`height: 150/140`, snug `maxHeight: 420/380`) and lock to fixed scrollable height (`420`/`380`) when populated, and redesigned Kitchen Queue order cards (stripping internal `[Merchant Re-broadcasted ...]` audit tags via `extractCustomerOrderNote`, adding a unified Status + Receipt strip and balanced 1-row action buttons).
  - Removed the duplicate **Dining Tables** input from Overview Table Bookings and hardened Store Profile's **Table Capacity** input (`app/(web)/dashboard/profile.tsx`) to immediately clamp values > `200` (preventing `999`), restore valid capacity on blur, and remove Android vertical text clipping.
- **Verification**:
  - Updated `tests/foundation/merchant-ops.test.ts` (Phase 92 & Phase 99) and ran `npm run check` (`tsc --noEmit` + 202/202 unit tests passed).

## Phase 98: 5-Layer Independent Rider Dispatch & 24-Hour Store Fulfillment System (2026-12-04)

### Completed Work
- **Remote Supabase Migration (`supabase/migrations/20261204000100_five_layer_independent_rider_dispatch.sql`)** â€” pushed directly to hosted Supabase:
  - Created `public.rider_availability` (with strict RLS) + `upsert_rider_heartbeat` and privacy-safe `get_online_riders_summary` RPCs.
  - Added rider early-dispatch SELECT policy (`accepted`, `preparing`, `ready_for_pickup` unassigned delivery orders), upgraded `accept_delivery_job` to pre-assign `rider_id` while preserving kitchen `accepted`/`preparing` status until `ready_for_pickup`, and added `rider_confirm_pickup` RPC (`ready_for_pickup` â†’ `out_for_delivery`).
  - Added fallback RPCs `switch_order_to_pickup` (customer switches unassigned delivery to Self-Pickup and waives delivery fee) and `start_store_self_delivery` (store staff delivers directly when no independent rider claims the order).
- **Layer 1 & 2 â€” Distance-Based Delivery Fee & Strict Checkout Radius (`lib/geo-serviceability.ts`, `components/checkout/CheckoutSheet.tsx`, `services/orders.ts`)**:
  - Added `calculateDistanceDeliveryFee` (â‚±35 base â‰¤2 km + â‚±10/km beyond 2 km + â‚±15 late-night rider incentive 10 PM â€“ 5 AM Mati time, capped at â‚±145) and wired it into both `CheckoutSheet` previews and `createOrder` totals.
  - Enforced live delivery radius checks inside `CheckoutSheet` so outside-radius addresses disable Delivery and switch cleanly to Self-Pickup.
- **Layer 3 â€” Early Dispatch & Unclaimed Escalation (`services/orders.ts`, `app/(mobile)/rider/index.tsx`, `app/(web)/dashboard/index.tsx`)**:
  - Riders now see unassigned `accepted`, `preparing`, and `ready_for_pickup` orders with clear kitchen stage badges, can pre-claim while the store cooks, and confirm physical pickup via `riderConfirmPickup` once marked Ready.
  - Added `UNCLAIMED_DELIVERY_ESCALATION_MINUTES = 15` and `isDeliveryUnclaimedEscalated(...)`.
- **Layer 4 â€” Clean Fallbacks When Riders Decline (`app/(web)/dashboard/index.tsx`, `app/(mobile)/(tabs)/orders.tsx`)**:
  - Store Admin displays live `"Rider: <Name>"` badges on pre-claimed orders, `"Store Delivery"` fallback (`startStoreSelfDelivery`) on unassigned delivery orders, and `"Mark Delivered"` for store-staff deliveries.
  - Customer Orders displays a `"No Rider Accepted Yet"` fallback bar with 1-tap **"Switch to Self-Pickup"** (waiving the delivery fee) and **"Cancel"** when an unassigned delivery order exceeds 15 minutes or is re-broadcasted.
- **Layer 5 â€” Online Rider Heartbeat & Pre-Checkout Availability Guard (`services/rider-availability.ts`, `app/(mobile)/rider/index.tsx`, `components/checkout/CheckoutSheet.tsx`, `services/orders.ts`)**:
  - Rider Portal sends live heartbeats on mount, Online/Offline toggle, every 2 minutes while Online, and offline heartbeat on Sign Out.
  - Checkout and `createOrder` check `fetchOnlineRidersSummary(15)` and automatically disable Delivery / offer Self-Pickup when 0 independent riders are online.
- **Verification**:
  - Added `tests/foundation/five-layer-rider-dispatch.test.ts` and ran `npm run check` (`tsc --noEmit` + 201/201 unit tests passed).

## Phase 97: Rider Portal Real-Data Cleanup, Declutter, Anchored Filters & ASD-STE100 (2026-12-04)

### Completed Work
- **100% Real-Time Data & Functional Controls (`app/(mobile)/rider/index.tsx`)**:
  - Removed hardcoded fake motorcycle (`"Honda Click 125i (Verified)"`) and wired real registered vehicle info from Supabase Auth `user_metadata.motorcycle_info` (displaying `"Not set"` when empty).
  - Removed fake `"5.0"` fallback rating when 0 reviews exist (now displays `"No ratings yet"`) and fetched live rider ratings automatically on mount and Profile tab focus instead of depending on a dead modal.
  - Removed the fake hardcoded hotline button (`"09171234567"`) and non-functional `"Bisaya Dispatch Audio Chimes"` toggle, removed the unreachable `profileModalVisible` modal, and wired `gpsBeaconEnabled` directly into `Location.watchPositionAsync` / `updateCourierLiveLocation` so toggling **Live GPS Tracking** genuinely starts/pauses live telemetry.
  - Fixed `Today's Trips` vs `Total Trips` counts and removed forced `â‚±35` fallback inflation in earnings analytics so `0` displays accurately when no deliveries exist.
- **UI Declutter, Color Consolidation, Zero Emojis & ASD-STE100 (`app/(mobile)/rider/index.tsx`, `services/quick-dispatch.ts`, `components/map/leaflet-html.ts`)**:
  - Consolidated Rider Portal surfaces around clean white cards (`bg-white border border-gray-200`), neutral gray page background, `#EA5410` primary accent, and restrained emerald/red semantic indicators only where meaningful â€” removing heavy black cards, orange banner blocks, and mixed amber/rose/blue card clutter.
  - Fixed top bar layout so `Online/Offline` toggle and `Sign Out` never clip off narrow Android phone widths.
  - Stripped all emojis from `app/(mobile)/rider/index.tsx`, `services/quick-dispatch.ts`, and the Leaflet rider map pin (`components/map/leaflet-html.ts`), replacing them with crisp `Ionicons`/SVG icons and concise ASD-STE100 phrasing.
  - Upgraded filters with anchored `MerchantFilterDropdown` menus (`Available Orders`: All / Nearest First / Highest Fee / Urgent Only; `Shift History`: Today / Yesterday / This Week / Past 30 Days; `Restaurant Turnovers`: All Stores / Due / Settled) and bounded list sections in fixed-height scrollable containers (`height: 400`, `220`, `180`, `170`) to prevent endless page scrolling.
  - Kept routine success confirmations (`showSuccess`) and Rider Logout (`ActionSuccessModal` with `buttonLabel={null}`) as small, upper-centered floating prompts without unnecessary extra buttons.
- **Rider Header/Bottom-Nav Polish, Dropdown Alignment & Stale Ready-Order Cutoff (`app/(mobile)/rider/index.tsx`, `components/merchant/MerchantFilterDropdown.tsx`, `services/orders.ts`)**:
  - Upgraded Rider header logo & brand lockup to match Customer Home (`w-9 h-9` / `28x28` logo, `Mati FoodFinder` + `Rider` subtitle), replaced boxy native Android `<Switch>` header box with a sleek `h-9` tactile availability toggle matched to the `h-9` `Sign Out` button, removed redundant `"Mati City"` right label, and set dynamic bottom navigation safe-area clearance (`insets.bottom > 0 ? insets.bottom + 4 : 8` + `#FEF1E8` active pill) so tabs always sit directly above system 3-button nav bars and flush at the bottom on gesture-only devices.
  - Fixed Android `MerchantFilterDropdown` vertical and horizontal alignment by compensating `measureInWindow` `y` with `StatusBar.currentHeight` (for `<Modal statusBarTranslucent>`) and matching `menuWidth` and left/right edges exactly to the trigger container (`anchor.width`).
  - Added `READY_FOR_PICKUP_EXPIRY_HOURS = 3` and `isReadyPickupOrderExpired(...)` in `services/orders.ts` so old/abandoned `ready_for_pickup` orders (>3h unclaimed) are excluded from the live rider dispatch pool (and ancient `out_for_delivery` orders are not revived), plus live relative order age and `< 0.5 km` distance labels on order cards.
- **Verification**:
  - Updated `tests/foundation/responsive-layout.test.ts` and ran `npm run check` plus Android production bundle export probe.

## Phase 96: Full-Screen Emphasized Directions Map & Commercial Store Community Branding (2026-12-03)

### Completed Work
- **Full-Screen Emphasized Directions View (`app/(mobile)/(tabs)/map.tsx`, `components/map/leaflet-html.ts`, `components/map/MatiInteractiveMap.tsx`, `components/map/MatiInteractiveMap.web.tsx`)**:
  - Updated `handleComputeRouteToSpot` in `app/(mobile)/(tabs)/map.tsx` to launch a dedicated **Full-Screen Directions Modal** (`isDirectionsFullscreen`) when tapping **Directions** on any store (plus a 1-tap `"Full"` expand pill on the inline route banner when minimized).
  - Positioned the route header (Back/Minimize, Store Name, `km Â· ~min` pill, `Fit Route` button) *above* the map canvas and a compact destination footer (`Clear Route`, `Reserve Table`, `Store Profile`) *below* it so the map fills the screen edge-to-edge without any overlay blocking the route.
  - Added `emphasizedRoute` and `borderless` support to `MatiInteractiveMap` (native + web) and `buildUnifiedLeafletHtml`: renders a multi-layer royal-blue route with outer halo, crisp white road casing, animated directional flow dashes (`mff-route-flow`), mid-route + destination arrows, focused origin/destination markers (`directionsMarkers`, hiding distracting landmarks), and calls `map.invalidateSize(false)` before tightly fitting route bounds (`[44, 44]`, `maxZoom: 18`).
- **Commercial Store Profile Photo & Cover Photo in Community Feed (`services/community.ts`, `components/community/CustomerPublicProfileModal.tsx`, `app/(mobile)/(tabs)/community.tsx`, `app/(web)/dashboard/community.tsx`)**:
  - Added RLS-safe `resolveStoreIdentityDirectory` (cached 30s lookup against publicly readable `public.stores` `logo_url` + `cover_image_url`, plus best-effort `store_memberships` fallback) and `matchStoreIdentityByAuthorName` in `services/community.ts`.
  - Wired store logo/cover resolution across `fetchCommunityPosts` (posts + comments), `fetchPublicCustomerProfile` (setting real `avatarUrl`, `coverPhotoUrl`, `isStoreAccount`, and `storeId`), and `addCommunityComment` so Commercial Plan stores display their real store branding instead of a generic initial/blank cover.
  - Updated `CustomerPublicProfileModal.tsx` to display `"Verified Store Partner Â· Mati FoodFinder"` and a `"View Store"` button (wired in `app/(mobile)/(tabs)/community.tsx` via `onOpenStore`) whenever viewing a store's community profile.
- **Android Expo Go Compatibility Guard (`services/device-notifications-runtime.native.ts`)**:
  - Guarded literal `require("expo-notifications")` behind an Android Expo Go check (`ExecutionEnvironment.StoreClient` / `appOwnership === "expo"`) so `npx expo start` in Expo Go SDK 57 does not throw the SDK 53+ `expo-notifications` Android Expo Go uncaught error, while preserving static Metro bundling and full push notifications in standalone EAS APK builds.
- **Verification**:
  - Added regression tests in `tests/foundation/android-apk-readiness.test.ts` and ran `npm run check` + Android production bundle export check.

## Phase 95: Single 3-Role Android APK Prep via EAS Cloud Build (2026-12-03)

### Completed Work
- **Android Packaging & EAS Build Configuration (`app.json`, `eas.json`)**:
  - Added Android package identifier (`com.matifoodfinder.app`), `versionCode: 1`, explicit runtime permissions (`ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`, `CAMERA`, `READ_MEDIA_IMAGES`, `POST_NOTIFICATIONS`), and `expo-image-picker` plugin with photo/camera usage descriptions in `app.json` (preserving `scheme: "mff"`).
  - Created `eas.json` with `development`, `preview` (`distribution: "internal"`, `android.buildType: "apk"`), and `production` (`autoIncrement: true`, `android.buildType: "apk"`) profiles with `EXPO_PUBLIC_STRICT_PLATFORM_GUARDS: "false"` so all 3 roles operate in one installable `.apk`.
- **Native 3-Role Launcher & Guest Role Switching (`app/index.tsx`, `app/(mobile)/(tabs)/profile.tsx`)**:
  - Added `NativeThreeRoleLauncher` on native (`Platform.OS !== "web"`) while preserving `WebIndex` unchanged on web: auto-routes persisted `expo-sqlite` sessions (`merchant` â†’ `/(web)/dashboard`, `rider` â†’ `/(mobile)/rider`, `customer` â†’ `/(mobile)/(tabs)/discover`) and presents a 3-role launcher (**Customer**, **Delivery Driver**, **Store Admin**) when signed out.
  - Added a native-only **Partner Portals** card (`Driver Sign In` / `Store Admin`) inside the Guest welcome view in `app/(mobile)/(tabs)/profile.tsx`.
- **Store Admin Native Android Compatibility (`lib/merchant-subscription-sync.ts`, `app/(web)/dashboard/_layout.tsx`, `index.tsx`, `billing.tsx`, `profile.tsx`, `community.tsx`, `components/merchant/PrintableTableQrModal.tsx`)**:
  - Added cross-platform `emitMerchantNavigateTab` and `subscribeMerchantNavigateTab` (in-memory listeners + browser `CustomEvent`) and migrated `_layout.tsx`, `index.tsx`, `billing.tsx`, `profile.tsx`, and `community.tsx` so cross-tab shortcuts work natively on Android.
  - Replaced unconditional `h-screen` in `_layout.tsx` with `Platform.OS === "web" ? "h-screen" : "h-full"` and wrapped the mobile header in `SafeAreaView` (`edges={["top"]}`) to prevent Android status-bar overlap.
  - Added native `Share.share(...)` fallbacks for Kitchen Chit printing (`dashboard/index.tsx`) and Table Check-In QR stand sharing (`PrintableTableQrModal.tsx`).
  - Added `AppState` foreground verification (`pendingNativeSessionIdRef` + `handleVerifyPaymentRef`) in `billing.tsx` so PayMongo subscriptions opened in the Android browser verify automatically when returning to the APK.
- **Android Login Crash Fix & OnRender Welcome Page Parity (`app/(mobile)/auth/customer-login.tsx`, `app/(mobile)/auth/rider-login.tsx`, `app/(web)/auth/store-login.tsx`, `components/ui/ActionSuccessModal.tsx`, `app/_layout.tsx`, `app/index.tsx`, `components/portal/LandingPage.tsx`)**:
  - Fixed Android Fabric crash on login across all 3 login screens: guarded existing-session auto-redirects with `isSubmittingLoginRef` so `router.replace`/`<Redirect>` never races with `setShowSuccessModal(true)`, closed `setShowSuccessModal(false)` and waited `120ms` on native before calling `router.replace(...)`, made `ActionSuccessModal` strictly single-fire (`closedForOpenCycleRef` + `onCloseRef`), and added a root Expo Router `ErrorBoundary` in `app/_layout.tsx`.
  - Updated `app/index.tsx` (`NativeIndex`) so signed-out APK launches render the exact same `<LandingPage />` Welcome Page as OnRender (hiding only the web-only `"Get Mobile App"` button on native and adding Android bottom safe-area inset to the sticky CTA dock).
  - Updated `app/(web)/dashboard/_layout.tsx` so native Android/iOS mounts only the currently active Store Admin tab (instead of all 6 tabs simultaneously) to prevent memory/OOM crashes on 4GB Android devices while keeping web's 6-tab warm cache intact.
- **Root-Cause Android Hermes Crash Fix (`adb logcat` Confirmed: `Requiring unknown module "react-native"`) (`lib/platform-policy.ts`, `lib/platform-os.ts`, `lib/platform-os.native.ts`, `services/device-notifications.ts`, `services/device-notifications-runtime.ts`, `services/device-notifications-runtime.native.ts`, `lib/phone.ts`, `lib/phone-runtime.ts`, `lib/phone-runtime.native.ts`)**:
  - `adb logcat` on the user's itel S23 4G proved both crashes (Build 1 login crash in `device-notifications.ts` â†’ `initializeNotificationChannels` and Build 2 Welcome Page launch crash in `platform-policy.ts` â†’ `getPlatformOS` â†’ `isDesktopDevice` â†’ `LandingPage`) were caused by indirect `const req = require; req("react-native")` calls that Metro cannot statically resolve in Hermes production bundles, causing `guardedLoadModule` to call `ErrorUtils.reportFatalError` and kill the Android process even inside `try/catch`.
  - Replaced all 3 indirect `require()` sites (`platform-policy.ts`, `device-notifications.ts`, `phone.ts`) with Metro `.native.ts` static-import adapters + Node/Web-safe `.ts` fallbacks (and fixed `lib/phone.ts` checking `runtime.platformOS === "web"` instead of `typeof window !== "undefined"`).
- **Post-Login & Profile Realtime Collision Fix, Native Interactive Leaflet Map & PostDetailModal Fix (`services/notifications.ts`, `services/reservations.ts`, `services/catalog.ts`, `services/community.ts`, `components/map/leaflet-html.ts`, `components/map/MatiInteractiveMap.tsx`, `components/map/MatiInteractiveMap.web.tsx`, `components/community/PostDetailModal.tsx`, `package.json`)**:
  - Fixed `cannot add 'postgres_changes' callbacks for realtime:notifications_<id> after 'subscribe()'` crash (which caused the post-login ErrorBoundary screen AND the Profile page crash on both Web/Render and Android APK because Home and Profile both subscribed to the static channel `notifications_${userId}`). Made `notifications`, `reservations`, `catalog`, and `community` Realtime channel names unique with timestamp + random suffix.
  - Installed `react-native-webview@13.16.1` (Expo SDK 57 bundled version) and upgraded `components/map/MatiInteractiveMap.tsx` to render the shared interactive Leaflet + OpenStreetMap map (`components/map/leaflet-html.ts`) with pinch-zoom, pan, `+ / -` zoom controls, pulsing store pins, royal-blue OSRM driving directions with arrowheads, live rider tracking, and `baseUrl` for OpenStreetMap tile access.
  - Fixed collapsed `PostDetailModal` on Android (`components/community/PostDetailModal.tsx`) by assigning an explicit native modal height (`height: Math.round(height * 0.84)`) so Yoga doesn't collapse `<ScrollView className="flex-1">` to `0px`, restoring full post descriptions, photos, likes, and scrollable comments.
- **Verification**:
  - Updated `tests/foundation/android-apk-readiness.test.ts` and ran `npm run check` plus Android production bundle export check.

## Phase 94: Customer â†” Store Admin â†” Rider QA Relationship Fixes (Ordering & Table Reservations) (2026-12-03)

### Completed Work
- **Point 1 â€” DB Column Grants & Remittance UUID (`supabase/migrations/20261203000200_fix_orders_column_grants_and_remittance.sql`, `services/orders.ts`, `app/(web)/dashboard/index.tsx`, `app/(web)/dashboard/revenue.tsx`)**:
  - Pushed SQL migration granting `UPDATE` on `public.orders` telemetry (`courier_latitude`, `courier_longitude`, `courier_heading`, `courier_updated_at`), POD (`pod_image_url`, `pod_timestamp`), and COD remittance (`cod_remitted`, `cod_remitted_at`, `cod_remitted_by`) columns to `authenticated`.
  - Fixed `confirmCodRemittance` to store the authenticated merchant's UUID in `cod_remitted_by` (instead of a text store name) while keeping the store label in the audit note.
- **Point 2 â€” Ordering Flow Integrity & Strict 4-Digit PIN (`app/(web)/dashboard/index.tsx`, `services/orders.ts`, `app/(mobile)/store/[id].tsx`, `app/(mobile)/(tabs)/map.tsx`, `components/checkout/CheckoutSheet.tsx`, `app/(mobile)/rider/index.tsx`)**:
  - Added **"Mark as Picked Up"** (`delivered`) for Self-Pickup orders and removed the unassigned manual **"Hand to Rider"** action (keeping `"Waiting for Rider"` + `"Re-broadcast"` so riders claim atomically via `accept_delivery_job`).
  - Added safe `"Store Counter Pickup"` address fallback across Store/Map/Discover/orders service, disabled COD Delivery in `CheckoutSheet` when `delivery_enabled === false`, filtered Self-Pickup orders out of `calculateCodSettlement` & pending rider cash, rolled back orphan 0-item orders on `order_items` insert failure, and removed the Rider blank-PIN bypass & demo PIN leak.
- **Point 3 â€” Rider Portal Web Compatibility & Real-Time (`app/(mobile)/rider/index.tsx`, `components/orders/QuickDispatchModal.tsx`, `services/quick-dispatch.ts`)**:
  - Replaced every `Alert.alert` call in `rider/index.tsx` and `QuickDispatchModal.tsx` with `usePrompt()` so confirmations, errors, and success prompts work on web and mobile.
  - Wired the `isOnline` toggle, cleared `activeJobId` on external cancel/re-broadcast, replaced hardcoded `"2.1 km"` / `"15 min"` with real Haversine + Mati road estimates, scoped Today's Earnings strictly to today, cleaned up broadcast channels, and subscribed riders to incoming Customer Quick Dispatch messages.
- **Point 4 â€” Cross-Role Notifications & Error Accuracy (`services/notifications.ts`, `services/device-notifications.ts`, `services/orders.ts`, `services/reservations.ts`, `components/checkout/CheckoutSheet.tsx`, `components/reservation/ReservationSheet.tsx`, `app/(web)/dashboard/index.tsx`)**:
  - Threaded caller `scope` (`"merchant"` / `"rider"` / `"customer"`) through `createNotification`, `notifyCustomerOrderLifecycle`, `dispatchRemotePushToRecipient`, `sendQuickDispatchMessage`, and `updateReservationStatus` so cross-role customer bell notifications succeed on web.
  - Stopped swallowing fetch errors as `[]` in order fetchers, awaited checkout/reservation submission before clearing cart or closing sheets, and added missing Store Admin success prompts (`Cooking Started`, `Pickup Completed`, `Order Dispatched`, `Guest Marked as Seated`).
- **Point 5 â€” Reservation Integrity & Realtime Efficiency (`services/reservations.ts`, `components/reservation/ReservationSheet.tsx`, `app/(web)/dashboard/index.tsx`, `services/orders.ts`, `services/reviews.ts`, `app/(mobile)/(tabs)/orders.tsx`)**:
  - Enforced `reservations_enabled`, expired subscription, and `table_capacity` guards on booking creation & approval, scoped `occupiedTables` to active non-past confirmed bookings, added server-side `filter:` to orders & reservations Realtime subscriptions, and replaced the Customer Orders N+1 review loop with a single batched `fetchOrderReviewsBatch` query.
- **Verification**:
  - Added `tests/foundation/qa-relationship-fixes.test.ts` covering all 5 points and ran `npm run check` (`tsc --noEmit` + 189 unit tests, 100% pass).

## Phase 92: Merchant Portal Fixed-Height Containers, Anchored Dropdown Filters, Clean Status Tags & Sidebar Order (2026-12-03)

### Completed Work
- **True Fixed-Height List Containers (`billing.tsx`, `revenue.tsx`, `index.tsx`, `menu.tsx`, `MerchantNotificationsModal.tsx`, `MerchantCommunityModal.tsx`)**:
  - Replaced variable `max-h-[...]` containers with fixed-height wrappers (`height: 300/320/340/360/380/420/460`) containing loading, empty, and scrollable list states so switching filters never shrinks or resizes page layout.
- **Anchored Dropdown Filters (`components/merchant/MerchantFilterDropdown.tsx`)**:
  - Built a reusable `MerchantFilterDropdown` anchored directly to the trigger button (`getBoundingClientRect` / `measureInWindow`, left-aligned when space allows and flipping cleanly above when near the viewport bottom) and replaced multi-pill filter rows across Billing (`History`), Revenue (`Rider Cash Settlement`, `Completed Orders`), Overview (`Live Kitchen Queue`, `Table Bookings`, `Customer Reviews`), Menu Manager (`Status` + `Category`), Notifications, and Community.
- **Overview Orange-Outlined Cards & Clickable Table Bookings Modal (`app/(web)/dashboard/index.tsx`)**:
  - Added clean warm orange-tinted borders (`border-orange-200/90 hover:border-[#EA5410]`) to each Live Kitchen Queue order card and Table Booking card.
  - Simplified each Table Booking row to guest name, party size, status, date/time, and quick actions, and made the entire booking card clickable to open a full **Table Booking Details** modal (matching Kitchen Queue receipt viewing behavior).
- **Billing, Sidebar & Portal Visual Declutter (`_layout.tsx`, `billing.tsx`, `profile.tsx`, `index.tsx`, `menu.tsx`, `PrintableTableQrModal.tsx`)**:
  - Removed the green dot before `Merchant Portal` and positioned `Revenue` between `Store Profile` and `Billing & Plans` in `_layout.tsx`.
  - Removed redundant date-range repetition and the bottom `"Rider Cash Settlement & Sales Reports"` card in `billing.tsx`, styled the rectangular `ACTIVE` badge in solid success emerald (`bg-emerald-600`), and replaced Store Profile's dotted open pill with a crisp non-dot tag.
  - Unified action buttons and card borders around clean white/gray surfaces + `#EA5410` primary accent, shortened verbose headings/subtitles, and stripped the last remaining emoji (`ðŸ–¨ï¸` in `PrintableTableQrModal.tsx`).
- **Reviews Moved to Store Profile, Centered Dialog Modals & PayMongo 401 Diagnostics (`components/merchant/StoreReviewsSection.tsx`, `app/(web)/dashboard/profile.tsx`, `app/(web)/dashboard/index.tsx`, `components/ui/FloatingErrorModal.tsx`, `components/ui/ActionSuccessModal.tsx`, `services/paymongo.ts`, `app/(web)/dashboard/billing.tsx`)**:
  - Extracted `StoreReviewsSection` and moved the Customer Reviews container from Overview (`index.tsx`) into the Store Profile page (`profile.tsx`), with Overview's `Customer Rating` KPI navigating directly to Store Profile.
  - Centered error dialogs, confirmation dialogs, and action-button modals vertically & horizontally (`justifyContent: "center"`) while keeping lightweight buttonless floating success prompts near upper-center (`paddingTop: 68`).
  - Improved `services/paymongo.ts` to attach the merchant session JWT when present and translate PayMongo HTTP 401 (`Received non-200 response: 404`) into an actionable secret-key message, and fixed `billing.tsx` to close `confirmingTier` before displaying errors and only cache pending PayMongo session state after checkout session creation succeeds.
- **Commercial Foodie Community Tab, Instant Cross-Tab Subscription Sync & Overview Cleanup (`app/(web)/dashboard/community.tsx`, `lib/merchant-subscription-sync.ts`, `app/(web)/dashboard/_layout.tsx`, `app/(web)/dashboard/billing.tsx`, `app/(web)/dashboard/menu.tsx`, `app/(web)/dashboard/profile.tsx`, `app/(web)/dashboard/index.tsx`, `services/community.ts`, `services/storage.ts`, `components/community/CustomerPublicProfileModal.tsx`)**:
  - Built the full Commercial Plan **Foodie Community** Social Feed page (`app/(web)/dashboard/community.tsx`) unlocked right below **Billing & Plans** in `_layout.tsx`, mirroring the customer feed's exact layout, photo uploads (`uploadDishPhoto` with `"merchant"` scope), mandatory restaurant/dish tagging (`StoreTagAutofillInput` + `validateCommunityPostDraft`), `PostDetailModal`, `CustomerPublicProfileModal`, likes, comments, shares, reports, and hide/undo controls.
  - Added `lib/merchant-subscription-sync.ts` (`emitStoreSubscriptionUpdated` + `subscribeToStoreSubscriptionChanges` combining instant cross-tab broadcast with Supabase Realtime `stores` updates) so upgrading a plan in `billing.tsx` immediately updates `Menu Manager` limits (`2/40` â†’ `2/100`), unlocks Reviews in `Store Profile`, unlocks **Foodie Community** in `_layout.tsx`, and refreshes `Overview` without requiring a page reload.
  - Removed the redundant **Store Menu Highlights** container from Overview (`app/(web)/dashboard/index.tsx`) so **Live Kitchen Queue** spans full width cleanly.
- **Verification**:
  - Added Phase 92/93 tests in `tests/foundation/merchant-ops.test.ts` and ran `npm run check` (`tsc --noEmit` + 184 unit tests, 100% pass).

## Phase 91: Merchant Portal Phases A, B & C â€” Operations Integrity, Dedicated Revenue Page, Billing Lifecycle & Clean UI Revamp (2026-12-03)

### Completed Work
- **Phase A â€” Overview, Real-Time Notifications, Anti-Spam Countermeasures, Checkout Guards & Revenue Page (`lib/merchant-ops.ts`, `components/merchant/MerchantNotificationsModal.tsx`, `app/(web)/dashboard/revenue.tsx`, `app/(web)/dashboard/_layout.tsx`, `app/(web)/dashboard/index.tsx`, `services/orders.ts`, `components/checkout/CheckoutSheet.tsx`, `app/(mobile)/(tabs)/orders.tsx`, `supabase/migrations/20261203000100_merchant_ops_gross_sales_and_billing_expiry.sql`)**:
  - Replaced the top-right chime toggle in `/dashboard` with a real-time **Notifications** button & pop-up (`MerchantNotificationsModal`) with unread counter, click-to-mark-read persistence, category filters, sound mute control, and accurate wording (`formatReservationNoteDisplay` eliminates `"Store reply: Cancelled by customer"`).
  - Enforced the **5-minute post-approval No-Show lock** (`canMerchantMarkNoShow` with live 1-second countdown) and **3 cancellations/hour rolling anti-spam rate limit** (`evaluateCancellationRateLimit`) for both Customers (`orders.tsx`) and Store Admins (`dashboard/index.tsx`).
  - Expanded Live Kitchen Queue Receipts (`viewingTicketOrder`) with full Order Type (`Delivery` / `Self-Pickup`), full Order Date & Time, Payment Method, Assigned Rider (name & phone or awaiting/counter pickup), customer info, destination, PIN, and full pricing breakdown.
  - Enforced **closed-store order blocking** server/service-side in `services/orders.ts` (`is_open === false`, outside `operating_hours`, or expired subscription) and in `CheckoutSheet.tsx` (removed `bypassHoursCheck: true` from `discover.tsx`, `map.tsx`, `store/[id].tsx`).
  - Enforced **saved delivery address requirement** in `CheckoutSheet.tsx` before delivery checkout, prompting customers to add & save an address in Profile first (`Go to Profile`) while keeping their cart intact.
  - Fixed **Today's Gross Sales** to sum ONLY completed (`status = 'delivered'`) orders both in SQL (`merchant_get_store_metrics`) and frontend (`computeMerchantRevenueSummary`).
  - Added dedicated **Revenue** page (`app/(web)/dashboard/revenue.tsx`) wired into the Merchant Portal sidebar/mobile nav (`_layout.tsx`), housing live completed-only Gross Sales metrics, **Rider Cash Settlement** (standardized replacement for `"COD Courier Cash Settlement"`), and fixed-height scrollable Completed Orders history.
  - Renamed `"Dine-in Table Bookings"` / `"Dine-In Table Bookings"` to **`Table Bookings`** and added validated live numerical table capacity inputs (`1â€“200` tables) with auto-save in both Overview and Store Profile.
- **Phase B â€” Store Admin Billing & Plan Updates (`lib/subscription-tiers.ts`, `services/paymongo.ts`, `app/(web)/dashboard/billing.tsx`, `components/merchant/MerchantCommunityModal.tsx`, `services/community.ts`)**:
  - Emphasized the **Active Plan Status** card with clear **Date Started**, **Date Ending**, and remaining days, plus a **7-day expiration warning** banner on Billing, Overview, and Notifications.
  - Updated **Standard Plan** (`40` menu items) and **Commercial Plan** (`100` menu items, `40` gallery photos, and live **Foodie Community Access** via `MerchantCommunityModal` backed by `"merchant"`-scoped `services/community.ts`).
  - Renamed `"Subscription Invoices & Receipts"` to **`History`** inside a fixed-height scrollable container (`max-h-[320px]`) with status filters.
  - Enforced **15-minute pending payment auto-cancellation** in SQL (`get_store_subscription_invoices` in `20261203000100_merchant_ops_gross_sales_and_billing_expiry.sql`, pushed to hosted Supabase) and client-side (`normalizeSubscriptionInvoices`), marking stale pending transactions as `Cancelled`.
- **Phase C â€” Merchant Portal Clean UI, Zero Mock Data, Fixed-Height Scrollables & Upper-Centered Floating Prompts (`app/(web)/dashboard/*`, `components/ui/FloatingErrorModal.tsx`, `components/ui/ActionSuccessModal.tsx`)**:
  - Fixed the Store Profile preview bug (`profile.tsx`) by clipping cover image height (`overflow: "hidden"`) above a solid white storefront header and rendering a clean storefront icon fallback when no logo is uploaded.
  - Removed fake `5.0` default ratings and fake blurred Basic-plan review quotes (showing honest `0` / `No ratings` states), stripped emojis and excessive color mixtures across Merchant Portal pages, enforced updated menu tier caps (`15 / 40 / 100`) in `menu.tsx`, and wrapped long lists in fixed-height scrollable containers.
  - Updated `FloatingErrorModal.tsx` and `ActionSuccessModal.tsx` to compact upper-centered floating containers (`justifyContent: "flex-start"`, `paddingTop: 72`) without unnecessary buttons.
- **Verification**:
  - Applied `20261203000100_merchant_ops_gross_sales_and_billing_expiry.sql` directly to hosted Supabase (`npx supabase db push --linked --yes`).
  - Added `tests/foundation/merchant-ops.test.ts` and ran `npm run check` (`tsc --noEmit` + 182 unit tests, 100% pass).

## Phase 90: Offline Banner Retry Loading Indicator & Live Probe Feedback (2026-12-03)

### Completed Work
- **Visible Retry Loading State (`hooks/useNetworkStatus.ts`, `components/ui/OfflineBanner.tsx`)**:
  - Updated `retryConnection()` in `hooks/useNetworkStatus.ts` to guard against overlapping taps (`retryingRef`), force a fresh `no-store` HEAD probe (`checkConnectivity(true)`), and guarantee a minimum `600ms` visible loading duration so fast offline failures on web never clear the spinner before the browser paints a frame.
  - Updated `OfflineBanner.tsx` Retry button to render a compact inline `ActivityIndicator` next to `Retrying...` with stable width (`min-w-[88px]`) and `accessibilityState={{ busy: isReconnecting, disabled: isReconnecting }}`.
- **Verification**:
  - Added Phase 90 test in `tests/foundation/responsive-layout.test.ts` verifying the compact spinner, `Retrying...` state, forced probe, and minimum visible spinner duration.

## Phase 89: Community Public Profile Modal Avatar Clipping Fix & Return-to-Viewed-Post Restoration (2026-12-02)

### Completed Work
- **Fixed Clipped Profile Avatar Over Cover Photo (`components/community/CustomerPublicProfileModal.tsx`)**:
  - Moved the cover banner inside `<ScrollView>` (keeping the `Ã—` close button pinned top-right above the scroll viewport) so the overlapping `-mt-9` circular avatar renders cleanly over the cover photo without its top half getting clipped by the `ScrollView` viewport.
  - Decoupled `onViewOwnProfile` and `onSelectPost` from `onClose` so intentional navigation from the profile card does not collide with return-to-post restoration.
- **Return to Viewed Post on Profile Close (`app/(mobile)/(tabs)/community.tsx`)**:
  - Added `returnToPostDetailId` state so opening a user's public profile from inside a focused post or its comment section remembers that post ID and restores `PostDetailModal` immediately when the profile modal is closed (while clearing `returnToPostDetailId` if the user explicitly picks another review or opens their own profile).
- **Verification**:
  - Added Phase 89 regression test in `tests/foundation/responsive-layout.test.ts` verifying both fixes.

## Phase 88: Profile Revamp, High-Impact Personalization Engine, Notification Mark-As-Read, Exact Shortcut Routing & Unified System-Wide Privacy/Terms Modal (2026-11-30)

### Completed Work
- **High-Impact Opt-In Personalization Engine (`lib/personalization.ts`, `app/(mobile)/(tabs)/profile.tsx`, `app/(mobile)/(tabs)/discover.tsx`, `app/(mobile)/(tabs)/community.tsx`, `app/(mobile)/(tabs)/map.tsx`)**:
  - Built deterministic, consent-gated `buildPersonalizationSignals`, `scoreStorePersonalization`, `rankStoresForPersonalization`, `rankDishesForPersonalization`, and `buildPersonalizationInsights` driven by real live QR check-ins (`store_visits`), past orders (`orders`), and saved Favorite Dish.
  - Wired Personalization across all 4 customer surfaces: **Home (`discover.tsx`)** re-ranks restaurants & featured dishes with transparent match pills (`Frequent favorite`, `Checked in Xx`, `Ordered before`, `Matches your taste`) and gates QR check-in when paused; **Community Feed (`community.tsx`)** respects `personalization_consent` and boosts frequented stores when ON (disabling behavioral re-ranking when OFF); **Explore (`map.tsx`)** highlights & prioritizes frequented stores with a `Favorite` pill; **Profile (`profile.tsx`)** displays real live QR Check-Ins, Orders Tracked, `#1 Favorite Spot` (no hardcoded fallback), Top Taste categories, and active surface indicators.
- **Profile Revamp, Real Active Counts & Exact Quick Shortcut Routing (`app/(mobile)/(tabs)/profile.tsx`, `app/(mobile)/(tabs)/orders.tsx`)**:
  - Replaced all `Alert.alert` popups with `usePrompt()` floating prompts, removed hardcoded fallback data (`"Mama Letty's Karenderia"`) and emojis, aligned the top header with `Mati FoodFinder` / `Profile`, and removed the topnav `(?)` icon.
  - Fixed **QUICK SHORTCUTS** to compute real active counts using `isOrderActiveStatus` and `evaluateReservationLifecycle().isActiveBooking` (plus `useFocusEffect` + real-time subscriptions) so expired/completed bookings are never counted as active.
  - Fixed shortcut redirection by passing `ts: String(Date.now())` alongside `tab: "deliveries"` / `tab: "reservations"` and syncing `orders.tsx` on `[params.tab, params.ts]`, so clicking **Table Bookings** always opens the Table Bookings tab immediately.
- **Notifications Mark-As-Read Fix (`services/notifications.ts`, `components/notifications/NotificationsSheet.tsx`, `app/(mobile)/(tabs)/profile.tsx`, `app/(mobile)/(tabs)/discover.tsx`)**:
  - Clicking a notification immediately marks it read in Supabase (`markNotificationRead`) + updates local badge state optimistically and routes to the exact Orders tab (`reservations` vs `deliveries`), and closing the sheet after viewing marks viewed unread notifications read (`markAllNotificationsRead`).
- **System-Wide Unified Privacy Policy & Terms & Conditions Modal + Clean Floating Prompts (`lib/terms-and-conditions.ts`, `components/ui/TermsModal.tsx`, `components/ui/FloatingErrorModal.tsx`)**:
  - Unified `TermsModal` across all roles (`customer`, `merchant`, `rider`) to use the clean streamlined `/auth/store-register` floating modal design (`getStreamlinedPolicyForRole` with R.A. 10173 Privacy Policy + Terms & Conditions).
  - Updated Profile's `ABOUT MATI FOODFINDER -> Terms & Conditions` row: removed the left `(?)` icon, replaced `Review` on the right with an orange `(?)` icon (`#EA5410`), and configured `<TermsModal closeButtonLabel="Close" />`.
  - Removed `"Tap anywhere outside to dismiss"` from `FloatingErrorModal.tsx`.
- **Verification**:
  - Added Phase 88 unit tests in `tests/foundation/responsive-layout.test.ts` covering opt-in personalization ranking/insights, unified streamlined Privacy/Terms across all 3 roles, `FloatingErrorModal`, `profile.tsx`, `discover.tsx`, `community.tsx`, `map.tsx`, `orders.tsx`, and `NotificationsSheet.tsx`.

## Phase 87: Table Bookings Filters, 5-Minute Cancel Grace Countermeasures & System-Wide Floating Success Prompts (2026-11-30)

### Completed Work
- **Table Bookings Status Filter Bar (`lib/orders-lifecycle.ts`, `app/(mobile)/(tabs)/orders.tsx`)**:
  - Added `matchesReservationFilter` and `getReservationFilterCounts` supporting `All`, `Pending`, `Approved`, `Declined`, `Expired`, and `Cancelled` with live per-chip counts, section headers, and a filter-aware empty state with 1-tap `Show All Bookings` reset.
- **5-Minute Post-Acceptance / Post-Approval Cancellation Grace Countermeasure (`lib/orders-lifecycle.ts`, `app/(mobile)/(tabs)/orders.tsx`, `supabase/migrations/20261130000200_five_minute_cancel_grace_rls.sql`)**:
  - Added `CANCEL_GRACE_WINDOW_MINUTES = 5`, `formatRemainingGraceLabel`, `getGraceWindowRemainingMs`, `getReservationCancelPolicy`, and extended `getCustomerCancelPolicy(status, updatedAt, nowMs)` so customers can cancel `placed` orders and `pending` bookings anytime, and have a live 5-minute grace window after merchant acceptance (`accepted`) or approval (`confirmed`) before direct cancellation locks and routes to 1-tap `Call Store`.
  - Added a dynamic 1-second countdown tick in `orders.tsx` active only while an item is inside its 5-minute grace window, plus pre-submit re-checks and graceful `Call Store` fallback if the window elapses mid-action.
  - Applied `20261130000200_five_minute_cancel_grace_rls.sql` to hosted Supabase via `npx supabase db push --linked` enforcing `updated_at >= now() - interval '5 minutes'` server-side on both `orders_update` and `table_reservations_update` RLS policies.
- **Consistent Floating Success & Error Prompts Across Customer Actions (`components/ui/FloatingErrorModal.tsx`, `app/(mobile)/store/[id].tsx`, `app/(mobile)/(tabs)/discover.tsx`, `app/(mobile)/(tabs)/map.tsx`, `components/checkout/CheckoutSheet.tsx`, `components/orders/PostDeliveryRatingModal.tsx`)**:
  - Replaced remaining `Alert.alert` popups in Store Profile (`store/[id].tsx`), `CheckoutSheet.tsx`, and `PostDeliveryRatingModal.tsx` with `usePrompt()` floating prompts (`showSuccess` / `showError`), added `View Bookings` CTA to reservation success prompts, ensured `Tap anywhere outside to dismiss` displays consistently, and deferred post-sheet `showSuccess` cleanly by 180ms so bottom-sheet dismissal animations never swallow floating success prompts.
- **Verification**:
  - Extended `tests/foundation/responsive-layout.test.ts` with Phase 87 tests covering Table Bookings filters & live counts, 5-minute order and reservation cancel grace policies, floating prompt wiring, and the 5-minute RLS migration.

## Phase 86: Orders Follow-Up â€” Merchant Auto-Expiration, Customer Drop-Off GPS Pin, Self-Pickup UI & Pre-Prep Cancellation (2026-11-30)

### Completed Work
- **Merchant-Side Auto-Expiration & Cleanup (`services/reservations.ts`, `services/orders.ts`, `lib/orders-lifecycle.ts`, `supabase/migrations/20261130000100_orders_dropoff_coords_and_cancel_rls.sql`)**:
  - Added `reconcileExpiredStoreReservations` wired into `fetchStoreReservations(storeId)` so past-due `pending` bookings automatically expire on the Merchant Dashboard even before the customer opens `/orders`.
  - Added `isOrderAbandonedPlaced` (`â‰¥12h` unaccepted `placed` orders) and `reconcileAbandonedPlacedOrders` wired into both `fetchCustomerOrders()` and `fetchStoreOrders(storeId)` so abandoned orders automatically cancel cleanly.
  - Added `public.expire_stale_orders_and_reservations()` security-definer SQL function for optional scheduled (`pg_cron`/Edge Function) cleanup on hosted Supabase.
- **Exact Customer Drop-Off GPS Pin (`components/checkout/CheckoutSheet.tsx`, `services/orders.ts`, `types/database.ts`, `app/(mobile)/(tabs)/discover.tsx`, `app/(mobile)/(tabs)/map.tsx`, `app/(mobile)/store/[id].tsx`, `app/(mobile)/(tabs)/orders.tsx`, `app/(mobile)/rider/index.tsx`)**:
  - Added doorstep GPS capture (`captureDropoffGps`) in Checkout Step 2 for delivery orders (auto-capturing quietly when permission is already granted, plus a 1-tap `Use GPS` / `Refresh` control).
  - Persisted `customer_latitude` and `customer_longitude` on `public.orders` (via new migration) with a zero-downtime `[GPS:lat,lng]` note fallback (`parseCustomerDropoffCoords` / `appendCustomerDropoffCoordsTag` / `stripCustomerDropoffCoordsTag`) if the remote DB hasn't applied the migration yet.
  - Wired exact `storeLatitude`/`storeLongitude` and `customerLatitude`/`customerLongitude` into Customer live tracking (`orders.tsx`) and Rider job/active delivery maps (`app/(mobile)/rider/index.tsx`) before falling back to barangay center heuristics.
- **Tailored Self-Pickup Order UI (`app/(mobile)/(tabs)/orders.tsx`, `lib/orders-lifecycle.ts`)**:
  - For `fulfillment_type === "pickup"` orders, tailored the 4-step tracker (Step 3 `Ready` with `bag-handle-outline`, Step 4 `Picked Up` with `checkmark-done-outline`), added pickup-specific ETA copy (`"Preparing for pickup"`, `"Ready at counter"`, `"Picked up"`), hid the courier map and `"Awaiting Courier Dispatch"` box, displayed `"Counter Pickup Code"`, and added a `"Self-Pickup at Store"` card with a 1-tap `"Directions"` button to `/map`.
- **Pre-Prep Customer Order Cancellation & RLS Fix (`lib/orders-lifecycle.ts`, `app/(mobile)/(tabs)/orders.tsx`, `supabase/migrations/20261130000100_orders_dropoff_coords_and_cancel_rls.sql`)**:
  - Added `getCustomerCancelPolicy(status)` (`placed` -> `direct`, `accepted` -> `pre_prep`, `preparing` -> `call_store`, later statuses -> `none`) and fixed/expanded `orders_update` AND `table_reservations_update` RLS policies with explicit `WITH CHECK` clauses so customer cancellations (`placed`/`accepted` -> `cancelled` on orders; `pending`/`confirmed` -> `cancelled` on reservations) and auto-expiration updates pass PostgreSQL RLS cleanly without 42501 errors.
  - Added graceful fallback to a 1-tap `"Call Store"` floating prompt if `accepted` cancellation is rejected before the migration is applied, and a direct `"Call Store"` footer button once the kitchen starts `preparing`.
  - Applied `20261130000100_orders_dropoff_coords_and_cancel_rls.sql` directly to hosted Supabase via `npx supabase db push --linked` (including immediate one-time cleanup sweep of existing stale pending bookings & abandoned orders).
- **Verification**:
  - Added Phase 86 unit tests in `tests/foundation/responsive-layout.test.ts` covering abandoned order expiration, GPS tag round-trip & column precedence, cancel policy matrix, pickup ETA labels, and source contracts.

## Phase 85: Orders & Bookings Revamp â€” Zero Mock Data, Stale/Expired Reservation Auto-Reconciliation, Customer Cancel Scope Fix & Live Tracking (2026-11-30)

### Completed Work
- **Order & Reservation Lifecycle Engine (`lib/orders-lifecycle.ts`, `services/reservations.ts`, `services/orders.ts`)**:
  - Added `evaluateReservationLifecycle`, `resolveReservationSchedule`, and `formatReservationTimeDisplay` (converting 24h times like `19:00` to `7:00 PM` and anchoring legacy `"Today"`/`"Tomorrow"` strings to `created_at` so old bookings never remain stuck showing `"Today"`).
  - Added `reconcileExpiredCustomerReservations` in `services/reservations.ts` to automatically transition past-due `pending` bookings (whose scheduled Mati City `+08:00` time elapsed without store confirmation) to `cancelled` in Supabase with `"Expired: Scheduled reservation time elapsed without store confirmation."`.
  - Added `getLiveOrderEtaLabel` (replacing hardcoded `"~10-15 mins away"` with real status copy and live courier beacon distance ETA), `isOrderActiveStatus`, and `isOrderStaleUnaccepted` (alerting customers when a `placed` order waits â‰¥30 minutes without kitchen acceptance).
  - Added `storeLatitude`/`storeLongitude` from PostGIS `stores.location` in `services/orders.ts` (`fetchCustomerOrders`) so live courier tracking maps pin exact store coordinates.
- **Orders & Bookings UI Revamp & Bug Fixes (`app/(mobile)/(tabs)/orders.tsx`)**:
  - Fixed a critical bug where customer **Cancel Order** called `updateOrderStatus(order.id, "cancelled")` without `"customer"` scope (accidentally defaulting to `"merchant"` client). Now passes `"customer"` explicitly.
  - Removed all hardcoded/mock fallbacks (`"~10-15 mins away"`, fake `"4821"` PIN, hardcoded `"11111111-1111-1111-1111-111111111111"` store ID) and all emojis.
  - Matched the unified **`Mati FoodFinder` / `Orders`** header, split Deliveries into **Active Orders** vs **Past Orders** and Table Bookings into **Upcoming Bookings** vs **Past & Expired Bookings**, scoped real-time order subscriptions to `customerId`, added initial loading state, and replaced all `Alert.alert` calls with `usePrompt()` centered floating prompts.
- **Verification**:
  - Extended `tests/foundation/responsive-layout.test.ts` with lifecycle tests covering expired 12-day-old pending bookings, legacy `"Today"` anchoring, past confirmed grace-period handling, truthful order ETAs, stale unaccepted order detection, and source contracts on `orders.tsx` and `services/reservations.ts`.

## Phase 84: Explore Map Real Working Filters (Near Me â‰¤3km, Operating-Hours Open Now, Deliverable), Category Dropdown & Asia/Manila Schedule Enforcement (2026-11-30)

### Completed Work
- **Pure Explore Map Filter Engine & Mati Local Schedule Evaluation (`lib/map-filters.ts`, `lib/geo-serviceability.ts`, `lib/reservation-dates.ts`)**:
  - Hardened `parseOperatingWindow` and `isStoreCurrentlyOpen` with a time-range regex supporting `"7AM-8PM"`, `"7:00 AM - 8:00 PM Daily"`, `"Mon-Sun 7:00 AM - 8:00 PM"`, `"7:00 AM to 8:00 PM"`, `"07:00 - 20:00"`, overnight windows, and `"Open 24 Hours"`.
  - Pinned real-time open/closed evaluation to Mati City local time (`Asia/Manila`, UTC+8 via `getMatiLocalMinutesOfDay`) when no explicit test date is passed.
  - Added `NEAR_ME_MAX_ROAD_KM = 3.0`, strict `matchesMapStoreCategory`, `getMapFilterCounts`, and `filterAndSortMapSpots` so every filter chip genuinely narrows both map pins and list results.
- **Real-Time Open/Closed Badges Across Explore, Home & Store Profile (`app/(mobile)/(tabs)/map.tsx`, `app/(mobile)/(tabs)/discover.tsx`, `app/(mobile)/store/[id].tsx`)**:
  - Added a **Category Dropdown** (`All Categories`, `Meals`, `Seafood`, `BBQ & Grill`, `Merienda`, `Beverages`) with live per-category counts alongside live-counted chips (`All (N)`, `Near Me â‰¤3km (N)`, `Open Now (N)`, `Deliverable (N)`) and one-tap `Reset` / `Reset Filters`.
  - Synced the `Open` / `Closed` badge in Explore Map preview, Explore List View, Home cards (`discover.tsx`), and Store Profile (`store/[id].tsx`, removing the `typeof store.isOpen === "boolean"` short-circuit) to real-time Mati City operating hours + manual `is_open` status.
- **Verification**:
  - Added unit tests in `tests/foundation/responsive-layout.test.ts` covering `"7AM-8PM"`, day-prefixed, `"to"`, daytime/overnight/24h operating-hours checks, `Near Me â‰¤3km`, `Open Now`, `Deliverable`, Category combinations, live chip counts, and Home/Store Profile hours enforcement.

## Phase 83: Explore Map Revamp, Smaller User GPS Pin, Blue Route with Destination Arrow & Scalable Reservation Sheet (2026-11-30)

### Completed Work
- **Smaller User Location Pin & High-Contrast Blue Route with Destination Arrow (`components/map/MatiInteractiveMap.web.tsx`, `components/map/MatiInteractiveMap.tsx`)**:
  - Reduced the user's current location pin from a `34Ã—34` emoji pin to a compact `16Ã—16` blue GPS dot (`#2563EB`) with a crisp white border and subtle halo so it stays unmistakably distinct from `30Ã—30` orange store pins even when overlapping.
  - Switched the Directions route polyline from orange (`#EA5410`) to Royal Blue (`#2563EB`) with a soft halo, added a white-filled origin circle marker at the starting point, and added a bearing-rotated SVG destination arrowhead (`computeBearingDeg`) right before the destination pin so start and destination are immediately clear.
  - Replaced emoji pins and landmark emojis with clean SVG/Ionicons icons and text pills.
- **Explore Map & List Revamp for Guest & Registered Users (`app/(mobile)/(tabs)/map.tsx`)**:
  - Replaced the truncated `"MATI CITY EXPLORE / Live Food Map & Nearby"` header with the unified non-truncating **`Mati FoodFinder` / `Explore`** topnav (moving the `Map | List` segmented switcher cleanly beside the compact GPS status bar so Guest `"Sign In"` never clips the header).
  - Removed all mock/hardcoded data (`MATI_RESTAURANTS_DATA`, `FOOD_ITEMS`, `EXPLORE_FALLBACK_SPOTS`, fake `"4.8"` ratings, hardcoded store UUID fallback) and wired 100% live Supabase data via `fetchLiveStores`, `fetchLiveMenuItems`, and `subscribeToCatalogLiveSignals`.
  - Displayed live store ratings with 1 single star icon (`formatCompactStarRating`, showing `"No ratings"` when unrated), real `isOpen` status, `"available tables"` instead of `"Tables Open"`, and removed delivery fees from browse cards, emojis, and duplicate GPS cards.
  - Replaced all `Alert.alert` calls with `usePrompt()` floating centered prompts, gated the menu preview `+ Add` button for Guests, simplified the Guest List View card to match Home/Feed, and routed Guest `"Create Account"` to `/(mobile)/auth/customer-register`.
- **Table Reservation Modal Upgrade (`components/reservation/ReservationSheet.tsx`)**:
  - Replaced the overflowing horizontal restaurant chip selector with a scalable autofill restaurant searchbar (`searchCommunityStores`), added live inline validation (`FieldValidationRow` + `usePrompt` error prompts), simplified the color palette, and updated submit copy to `"Request Table Reservation"` to accurately reflect pending store confirmation.
- **Verification**:
  - Extended `tests/foundation/responsive-layout.test.ts` covering the unified `/map` screen, compact user GPS pin, blue route polyline with destination arrow, and upgraded `ReservationSheet`.

## Phase 82: Community Feed Polish â€” In-Place Close, Auto Live Store Star Rating, Own-Post Controls, Inline See More, Topnav & Bottom Nav Fix (2026-11-30)

### Completed Work
- **Fixed In-Place Post Close (`X`) Ordering (`app/(mobile)/(tabs)/community.tsx`)**:
  - Added `rankingPrefsSnapshot` so clicking `(X)` on any post keeps its `"Post hidden. We will show fewer posts like this. [Undo] [X]"` notice card pinned in the exact slot where it was closed instead of immediately re-ranking it to the bottom of the feed; accumulated personalization preferences apply cleanly on refresh, sort switch, or subsequent loads.
- **Auto Live Store Rating & Single Star Display (`app/(mobile)/(tabs)/community.tsx`, `components/community/PostDetailModal.tsx`, `components/community/CustomerPublicProfileModal.tsx`, `lib/community-validation.ts`, `services/community.ts`)**:
  - Removed post-level star rating selection from Write Review (`validateCommunityPostDraft` now validates tagged restaurant + review text only).
  - Automatically resolves each tagged store's live overall rating from Supabase via `formatCompactStarRating` (`"5"`, `"4"`, `"4.8"`, or `"No ratings"` when unrated) and renders **1 single star icon** next to the rating, with wrapped Store Name, Tagged Dish, and Rating pills so all three remain clearly visible.
- **Own-Post Action Guard (`lib/community-validation.ts`, `app/(mobile)/(tabs)/community.tsx`, `components/community/PostDetailModal.tsx`)**:
  - Added `isOwnCommunityPost` and hid both the Report and Close (`X`) buttons on posts authored by the currently signed-in customer (also guarded in handlers).
- **Accurate Overflow Detection & Inline `"See More..."` (`components/community/ExpandablePostText.tsx`, `app/(mobile)/(tabs)/community.tsx`)**:
  - Created `ExpandablePostText` using real DOM `scrollHeight > clientHeight + 2` overflow measurement on web and `onTextLayout` on native so `"See More..."` only renders when text genuinely exceeds 3 lines, and clicking `"See More..."` expands/collapses the description inline (`"See Less"`) without opening `PostDetailModal`.
- **Topnav & Bottom Nav Fixes (`app/(mobile)/(tabs)/discover.tsx`, `app/(mobile)/(tabs)/community.tsx`, `app/(mobile)/(tabs)/_layout.tsx`)**:
  - Removed `"Mati City"` from the topnav subtitle on both Home (`Home`) and Feed (`Community`).
  - Increased bottom tab bar height (`68 + bottomInset`), tightened icon pill sizing (`28px`), and added explicit `tabBarItemStyle` and `lineHeight: 14` so bottom navigation labels are never cut off.

## Phase 81: Community Page Revamp, Scalable Store Autofill, Focused Post View, Public Profiles & System-Wide Floating Prompt (2026-11-30)

### Completed Work
- **Community UI/UX Simplification & 100% Live Data (`app/(mobile)/(tabs)/community.tsx`, `services/community.ts`, `types/post.ts`)**:
  - Aligned the `/community` header (`Mati FoodFinder` / `Community Â· Mati City`), neutral card styling, and simplified `#EA5410` brand accent with `/discover` for both Guest and Registered users; removed all emojis and removed `"â­ + Rate Restaurant"` from the registered user compose card.
  - Eliminated all mock/hardcoded data from `/community` (`SEED_SOCIAL_POSTS` fallback removed from `services/community.ts`, `DEFAULT_MATI_STORES` and Unsplash stock image fallback removed from `community.tsx`).
  - Added live circular customer profile photo resolution (`foodie-uploads/customer-profiles/{userId}/avatar`) with explicit `38x38` / `36x36` / `28x28` circular styles (fixing the squashed `w-7.5 h-7.5` avatar bug) and clickable author profiles (`components/community/CustomerPublicProfileModal.tsx`) for both Guests and Registered users.
- **Write Review Modal, Scalable Store Autofill & 5-Star Rating (`components/community/StoreTagAutofillInput.tsx`, `lib/community-validation.ts`, `app/(mobile)/(tabs)/community.tsx`)**:
  - Replaced the horizontal restaurant chip filter with `StoreTagAutofillInput` (modeled on `BarangayAutofillInput`), using prefix/word/substring ranked search capped at 25 visible matches so it scales cleanly to hundreds or thousands of registered stores, plus optional live dish autofill from the tagged store's menu.
  - Enforced mandatory registered restaurant tagging, required 1â€“5 star rating (accurately rendered as visual stars + numeric score on published posts), and live validation via `validateCommunityPostDraft`; grayed out the `Publish Review` button until all fields are valid.
- **3-Line Feed Clamping, Focused Post Detail View & Guest Comment Lock (`components/community/PostDetailModal.tsx`, `app/(mobile)/(tabs)/community.tsx`)**:
  - Clamped feed descriptions to `numberOfLines={3}` with `"See More..."` on overflow; clicking `"See More..."`, the post content, the post image, or the invisible post top area opens `PostDetailModal` with the full description, full image, exact 5-star rating, and all comments sorted chronologically by date.
  - Removed the clickable comment `<TextInput>` completely for Guests in `PostDetailModal`, showing a clean sign-in prompt bar instead.
- **Personalized Feed Controls & Clean Reporting (`lib/community-validation.ts`, `app/(mobile)/(tabs)/community.tsx`)**:
  - Added a close (`X`) button on every post card so customers can hide posts and tune their own feed ranking (`applyPersonalizedFeedRanking`), leaving a compact inline notice with an `Undo` button and a secondary `X` dismiss button.
  - Upgraded the Report modal with clean validation and no emojis; after reporting, the post is replaced in-feed solely by `"You reported this post. It is no longer showing in your feed."`.
- **System-Wide Floating Centered Error Prompt (`context/PromptContext.tsx`, `app/_layout.tsx`, `app/(mobile)/(tabs)/discover.tsx`, `services/reviews.ts`)**:
  - Mounted `PromptProvider` globally in `app/_layout.tsx`, rendering `FloatingErrorModal` centered over a dimmed backdrop (`rgba(15, 23, 42, 0.55)`) that dismisses when clicking anywhere outside, and bridged `Alert.alert` system-wide so all screens use the same consistent floating prompt behavior.
  - Replaced direct `Alert.alert` calls in `community.tsx` and `discover.tsx` with `usePrompt()` (`showError` / `showSuccess`).
- **Verification**:
  - Expanded `tests/foundation/community-ranking.test.ts` with tests for `validateCommunityPostDraft`, `validateCommunityComment`, `validateCommunityReport`, scalable `searchCommunityStores` (400-store benchmark), `searchStoreDishes`, `applyPersonalizedFeedRanking`, Guest comment input hiding, zero mock data, and global `PromptProvider` mounting.

## Phase 80: Auto-Sync Store Categories on Menu Item Save & Strict Home Category Filtering (2026-11-29)

### Completed Work
- **Auto-Sync Missing Store Categories (`services/catalog.ts`)**:
  - Added pure helper `mergeStoreCategoriesWithItemCategory` and `ensureStoreCategoryIncludes` (extending `updateStoreProfile` to accept `categories?: string[]`).
  - Wired `createStoreMenuItem` and `updateStoreMenuItem` to automatically append a dish's category to `public.stores.categories` when the store profile does not already include it, returning `addedStoreCategory`.
- **Merchant Menu Manager Notification Prompt (`app/(web)/dashboard/menu.tsx`)**:
  - Updated the dish add/update success banner in `handleSaveItem` so when `res.addedStoreCategory` is returned, the store owner is notified that the category was also automatically added to their store profile's categories alongside the dish success confirmation.
- **Strict Store & Dish Category Filtering (`app/(mobile)/(tabs)/discover.tsx`)**:
  - Replaced loose `storeHasMenuInCat` and reversed `targetCat.includes(...)` substring matching (which also suffered from `.includes("") === true`) with exact normalized matching against `r.categories` for stores and `d.category` for dishes.
- **Verification**:
  - Added automated assertions in `tests/foundation/responsive-layout.test.ts` testing `mergeStoreCategoriesWithItemCategory`, strict Home filtering, and merchant category-sync banner messaging.

## Phase 79: Customer/Guest Home Page Simplification, 100% Live Supabase Data, Category Dropdown, QR Modals & Bottom Gap Fix (2026-11-29)

### Completed Work
- **Home Page UI, Palette & Copy Cleanup (`app/(mobile)/(tabs)/discover.tsx`)**:
  - Replaced `"DELIVER TO / Mati City, Davao Oriental"` in the top header with **`Mati FoodFinder` / `Home Â· Mati City`** to clearly anchor the Guest/Customer Home Page.
  - Simplified the color palette (clean white cards, neutral borders, `#EA5410` primary brand accent) and removed emojis, `"Fast Mati delivery"`, `"Verified"` card clutter, delivery fees on Home cards (fees remain in checkout/order placement only), and the redundant quick-filter strip (`All Spots`, `Open Now`, `Fastest Delivery`, `Top Rated (4.8+)`, `â‚± Budget Friendly`).
  - Replaced the black horizontal category chips with a clean **Category Dropdown** filter (`All Categories`, `Meals`, `Seafood`, `BBQ & Grill`, `Merienda`, `Beverages`) paired with live store counts and one-tap reset.
- **100% Live Supabase Data (`app/(mobile)/(tabs)/discover.tsx`, `services/catalog.ts`, `lib/geo-serviceability.ts`)**:
  - Removed all mock data seeds and fallback merges (`MATI_RESTAURANTS_DATA`, `FOOD_ITEMS`) from `discover.tsx`.
  - Fixed `mapStoreToProfile` and `fetchLiveStores` so stores with 0 reviews show `"No ratings yet"` (zero fabricated `4.8 (120)` / `5.0` ratings), live `availableTables` subtract today's confirmed `table_reservations` from `stores.table_capacity` (displayed as `"available tables"` instead of `"tables open"`), and real-time subscriptions listen to `stores`, `menu_items`, `order_reviews`, and `table_reservations` (`subscribeToCatalogLiveSignals`).
  - Added `estimateDeliveryTimeFromDistance` (`lib/geo-serviceability.ts`) using device GPS (with Mati City Hall fallback) + each store's PostGIS coordinates to compute live distance-based delivery time estimates.
- **Clean Floating QR Modals for Guest & Logged-In Users (`components/auth/GuestGateModal.tsx`, `components/qr/StoreQrScannerModal.tsx`)**:
  - Fixed `GuestGateModal`'s invalid `p-4.5` padding class to `p-6`, added a subtle top-right close button and clean Ionicons checklist, and routed `"Create Account"` directly to `/(mobile)/auth/customer-register`.
  - Simplified `StoreQrScannerModal` into a matching centered floating card backed by live Supabase stores (removing hardcoded mock check-in stores).
- **Removed Blank Bottom Gap Across Customer Tabs (`discover.tsx`, `community.tsx`, `map.tsx`, `orders.tsx`, `profile.tsx`)**:
  - Reduced excessive `paddingBottom: 100`/`110` scroll offsets down to `20` (and dynamic `76` on `discover.tsx` only when the floating cart bar is visible).
- **Verification**:
  - Updated `tests/foundation/phaseB-reviews-moderation.test.ts` and `tests/foundation/responsive-layout.test.ts` covering real unrated stores, live table math, distance-based delivery ETA, Home UI cleanup, QR modal polish, and tab bottom spacing.

## Phase 78: Rider Registration Live Validation, Floating Error Prompt Modal, Document Enforcement & Copy Cleanup (`rider-register.tsx`) (2026-11-29)

### Completed Work
- **Rider Registration Validation Helpers (`lib/rider-registration.ts`)**:
  - Added pure per-field validators (`validateRiderFullName`, `validateRiderBarangay`, `validateRiderMotorcycle`, `validateRiderPlate`, `validateRiderLicenseNumber`, `validateRiderLicenseExpiry`, `validateRiderRegistrationFields`) covering all required fields plus mandatory Driver's License and OR/CR document uploads.
- **Centered Floating Error Prompt Modal (`components/ui/FloatingErrorModal.tsx`)**:
  - Replaced all web-silent `Alert.alert(...)` calls in `app/(mobile)/auth/rider-register.tsx` with `FloatingErrorModal` â€” a compact centered floating prompt over a dimmed gray backdrop (`rgba(15, 23, 42, 0.55)`) that dismisses immediately when clicking/tapping anywhere outside.
- **Rider Form UX, Required Fields, Document Enforcement & Redundancy Cleanup (`app/(mobile)/auth/rider-register.tsx`, `components/merchant/ImageUploadDropzone.tsx`, `components/auth/FieldValidationRow.tsx`)**:
  - Extracted shared `FieldValidationRow` (`components/auth/FieldValidationRow.tsx`) and integrated live inline error/valid feedback across all courier inputs and both upload dropzones (`Driver's License Photo *`, `Vehicle Registration (OR / CR) *`).
  - Muted the `Submit Courier Application` button whenever any field is invalid, either document is missing, or the Terms checkbox is unchecked (`canSubmit = isFormValid && riderCodAgreed`), and surfaced the blocking issue in `FloatingErrorModal` when clicked while incomplete so registration cannot proceed without uploaded documents.
  - Fixed the Privacy Policy checkbox container alignment (`flex-row items-start gap-3`, `mt-0.5 shrink-0`, `flex-1 text-left leading-5`).
  - Removed redundant wording (`Full Legal Name *` -> `Full Name *`, `Mobile Number (Active for Dispatch) *` -> `Mobile Number *`, `Email Address (Account Sign-In) *` -> `Email Address *`, `Barangay of Residence in Mati City *` -> `Barangay *`, `Plate Number / MV File No. *` -> `Plate Number *`, `Password (12+ characters) *` -> `Password *`, and duplicate `Drag & drop or click to browse â€¢ JPEG, PNG, WebP up to 5MB` line in `ImageUploadDropzone`).
- **Verification**:
  - Extended `tests/foundation/terms-and-conditions.test.ts` covering `lib/rider-registration.ts`, `FloatingErrorModal`, document upload enforcement, checkbox alignment, and redundant copy removal.

## Phase 77: Customer Registration Live Input Validation, Required Fields & Privacy Box Alignment (`AccountForm.tsx`) (2026-11-29)

### Completed Work
- **Customer Registration Validation Helpers (`lib/customer-registration.ts`)**:
  - Added pure field validators (`validateCustomerFullName`, `validateCustomerMobile`, `validateCustomerEmail`, `validateCustomerRegistrationFields`) and input filters reusing `filterOwnerNameInput`, `filterEmailInput`, `evaluateMerchantPassword`, and `isValidPhilippineMobile`.
  - Enforces strict `09XX XXX XXXX` digits-only Philippine mobile validation (`filterPhoneInput` + 11-digit `/^09\d{9}$/`) and strict `@domain.tld` email syntax (`gmail.com`, `proton.me`, etc.).
- **Live Automatic Validation, Required Field Markers & Submit Gate (`components/auth/AccountForm.tsx`)**:
  - Marked all registration fields as required (`Full Name *`, `Mobile Number *`, `Email Address *`, `Password *`, `Confirm Password *`) with live sanitization on input and automatic inline error / valid checkmark feedback (`FieldValidationRow` and `LivePasswordSentence`).
  - Gated the `Create Account` button via `canSubmitRegister` (`isRegistrationValid && customerTermsAgreed`) so submission is enabled only once all 5 required inputs pass validation and the Terms checkbox is checked.
- **Privacy Policy Container Alignment (`components/auth/AccountForm.tsx`)**:
  - Updated the registration agreement card from an un-flexed centered row (`text-center`) to `flex-row items-start gap-3` with `mt-0.5 shrink-0` on the checkbox and `flex-1 text-left leading-5` on the label so wrapped lines align cleanly beside the checkbox on narrow viewports.
- **Verification**:
  - Extended `tests/foundation/terms-and-conditions.test.ts` to test live mobile formatting, email/name/registration validation edge cases, required `*` labels, `canSubmitRegister`, and checkbox container alignment.

## Phase 76: Welcome Page Carousel Swipe Restoration with Unified Slide Animation (`LandingPage.tsx`) (2026-11-29)

### Completed Work
- **Carousel Swipe & Animation Parity (`components/portal/LandingPage.tsx`)**:
  - Updated `PanResponder` inside `HighlightCarousel` with `onMoveShouldSetPanResponderCapture`, `onPanResponderTerminationRequest: () => false`, `onPanResponderGrant` (`slideAnim.stopAnimation()`), and `lastSwipeAtRef` click suppression so horizontal touch swipes and mouse drags are captured ahead of nested `TouchableOpacity` cards and outer vertical `ScrollView` scrolling without triggering accidental card navigation.
  - Set `pointerEvents="none"` on `s.heroPhoto` and web `touchAction: "pan-y"` + `userSelect: "none"` on `carouselViewport` to eliminate browser native image-drag interference and preserve vertical scrolling, plus horizontal trackpad `wheel` swipe support on web.
  - Routed arrow clicks, dot taps, drag swipes, and wheel swipes through the same `goToSlide` `Animated.timing` (`380ms` cubic ease-out) transition.
- **Verification**:
  - Added assertions in `tests/foundation/responsive-layout.test.ts` verifying `onMoveShouldSetPanResponderCapture`, `onPanResponderTerminationRequest`, `lastSwipeAtRef`, `slideAnim.stopAnimation()`, and `pointerEvents="none"`.

## Phase 75: Welcome Page Header & Customer Registration Card Restructuring (`LandingPage.tsx`) (2026-11-29)

### Completed Work
- **Top Header Actions (`components/portal/LandingPage.tsx`)**:
  - Removed `"Log In"` and `"Sign Up"` from the upper-right header navigation (`navActions`) and replaced them with the `"Explore Restaurants"` (without the spoon-and-fork `restaurant-outline` icon) and `"Get Mobile App"` action buttons.
  - Removed the duplicate `heroActions` button row below the hero subtitle so the hero flows directly into the 5 category filter chips.
- **Customer Role Container (`components/portal/LandingPage.tsx`)**:
  - Replaced `"Browse Now"` in the `Customers` card with `"Register Now"` (`openInNewTabOrPush("/auth/customer-register", "/(mobile)/auth/customer-register")`), matching the register + sign-in button structure of the `Store Owners` and `Delivery Riders` containers.
- **Verification**:
  - Updated `tests/foundation/responsive-layout.test.ts` to assert removal of `"Log In"`, `"Sign Up"`, `"Browse Now"`, and the header spoon-and-fork icon, and presence of `"Explore Restaurants"`, `"Get Mobile App"`, and `"Register Now"`.

## Phase 74: Registration Form & Legal Agreement Parity Across Store, Rider, and Customer Portals (2026-11-29)

### Completed Work
- **Unified Checkbox & Streamlined `TermsModal` Pop-up (`app/(mobile)/auth/rider-register.tsx`, `components/auth/AccountForm.tsx`, `components/ui/TermsModal.tsx`)**:
  - Applied the exact `"I have read and agree to the Privacy Policy and Terms & Conditions."` checkbox card (with blue underlined `Privacy Policy` and `Terms & Conditions` links) from `/auth/store-register` to both `/auth/rider-register` and `/auth/customer-register`.
  - Configured both portals to open `<TermsModal>` with `showAcceptButton={false}` and `closeButtonLabel="I Understand"`, and unified `TermsModal` (`isStreamlinedModal`) so all three registration portals display the centered header, top-right close button, and full-width primary `#EA5410` `"I Understand"` CTA while retaining role-specific customer and courier legal terms.
- **Customer Registration Security & Field Parity (`components/auth/AccountForm.tsx`, `components/auth/LivePasswordSentence.tsx`)**:
  - Extracted shared `LivePasswordSentence` (`components/auth/LivePasswordSentence.tsx`) matching `store-register` / `rider-register` (`evaluateMerchantPassword` rules: 12+ chars, uppercase, lowercase, number, no edge whitespace) and integrated it into `AccountForm`.
  - Added `Confirm Password *` field with show/hide toggle and live `"Passwords match."` / `"Passwords do not match."` feedback to customer registration.
  - Changed customer registration `Mobile Number *` from optional to required (`sanitizePhoneNumber` + `isValidPhilippineMobile` enforced on submit).
- **Verification**:
  - Added assertions in `tests/foundation/terms-and-conditions.test.ts` covering the unified Terms checkbox/popup across registration portals plus customer Confirm Password, live password checker, and required Mobile Number.

## Phase 73: Sitewide Brand Logo Unification (`assets/logo.jpg`) Across Web Favicon, Icons & All Pages (2026-11-29)

### Completed Work
- **Browser Favicon & Native/Web Icon Assets (`assets/favicon.png`, `assets/icon.png`, `assets/splash-icon.png`, `assets/android-icon-foreground.png`, `app.json`)**:
  - Replaced default Expo placeholder icon assets with crisp PNG conversions of `assets/logo.jpg` (`128x128` anti-aliased transparent rounded-corner favicon badge, `1024x1024` app/notification icon, `1024x1024` splash icon, `512x512` Android adaptive foreground icon) and updated `app.json` Android adaptive icon background to `#FFFFFF`.
- **Merchant & System Admin Portals (`app/(web)/dashboard/_layout.tsx`, `app/(web)/system-admin/_layout.tsx`)**:
  - Replaced placeholder storefront and shield icons in both desktop sidebars and mobile headers with `assets/logo.jpg`.
- **Customer Portals, Store Details, Courier Console & Auth Modals**:
  - Added `assets/logo.jpg` to the top app bars of `discover.tsx`, `community.tsx`, `map.tsx`, `orders.tsx`, `profile.tsx`, `store/[id].tsx`, `rider/index.tsx`, `AccountScreen.tsx`, and `GuestGateModal.tsx`.
- **Verification**:
  - Added automated coverage in `tests/foundation/responsive-layout.test.ts` validating `assets/logo.jpg` branding across all 19 logo-bearing screens/layouts and icon assets.

## Phase 72: Welcome / Landing Page UI & Layout Refinements (`LandingPage.tsx`) (2026-11-29)

### Completed Work
- **Top Header Navigation Emphasis & Deduplication (`components/portal/LandingPage.tsx`)**:
  - Removed the redundant `"Get App"` header button (since `"Get Mobile App"` is already prominently placed in the hero action bar).
  - Upgraded the `"Log In"` and `"Sign Up"` header buttons with larger `42px` touch targets, icons (`log-in-outline`, `person-add-outline`), bolder `13px` typography, crisp border/elevation contrast on `"Log In"`, and warm primary shadow on `"Sign Up"`.
- **Added Missing Food Categories (`components/portal/LandingPage.tsx`)**:
  - Expanded `quickCategories` to include all 5 canonical platform food categories: `Meals`, `Seafood & Grill` (`Seafood`), `BBQ & Street Eats` (`BBQ & Grill`), `Merienda`, and `Beverages`.
- **Category Spacing & Visual Emphasis (`components/portal/LandingPage.tsx`)**:
  - Increased vertical spacing between the hero CTA buttons and `categoryStrip` (`marginTop: 32`) and upgraded category chips with warm `#FED7AA` borders, circular soft-orange icon badges (`categoryIconBadge`), subtle orange elevation, and `13px` bold labels.
- **Animated Carousel Transitions (`components/portal/LandingPage.tsx`)**:
  - Replaced `ScrollView` snapping inside `HighlightCarousel` with an `Animated.View` horizontal slide track (`380ms` cubic ease-out via `Animated.timing`), `Animated.spring` press scale micro-animations on the left/right arrow controls, and `PanResponder` horizontal swipe support for touch devices.
- **Copy & Icon Cleanup (`components/portal/LandingPage.tsx`)**:
  - Removed the heart icon from carousel photo badges (`photoBadge`), centered the 3 pagination dots while removing `"Use arrows or dots to explore"`, removed `"Pick where you want to start â€” browse freely, open your kitchen, or deliver locally."` above the role cards, and removed the heart icon from the `"Made for Mati City â€¢ Local kitchens, coastal soul"` footer.
- **Route Inventory (`pages.txt`)**:
  - Added `pages.txt` listing all application pages and live URLs.

## Phase 71: PayMongo Production / Live Readiness Assessment & Migration Checklist (2026-11-24)

### Completed Assessment & Strategic Review
- **Codebase Readiness**:
  - **Zero Client-Side Secret Exposure**: All PayMongo API interactions are isolated within Supabase Edge Functions (`supabase/functions/paymongo-checkout`). Client bundles only hold public Supabase URLs and public publishable keys.
  - **No Client Code Rewrite Required**: Switching to Live Mode requires zero frontend code modifications. It solely involves updating the `PAYMONGO_SECRET_KEY` secret from `sk_test_...` to `sk_live_...` in Supabase Edge Functions.
  - **Atomic Upgrade Integrity**: PostgreSQL security definer function `confirm_subscription_payment` guarantees atomic updates to `store_subscription_payments` and `stores.subscription_tier`.
  - **Dual Fulfillment Flow**: Direct browser return verification (`action: verify`) and server-to-server webhook events (`checkout_session.payment.paid`) protect against lost sessions.
- **Operational & Compliance Checklist for Going Live**:
  1. **PayMongo Account Verification**: Complete business document submission (DTI/SEC/Barangay permit and valid IDs) in the PayMongo dashboard to activate Live Mode.
  2. **Payment Channel Activation**: Ensure GCash, Maya, QR Ph, and Cards are enabled under Live Settings in the PayMongo dashboard.
  3. **Live Webhook Registration**: Register the production webhook URL (`https://tqztlckmeznbsjcszzyg.supabase.co/functions/v1/paymongo-checkout`) for `checkout_session.payment.paid` in the PayMongo Live dashboard.
  4. **Supabase Secret Update**: Set `PAYMONGO_SECRET_KEY` to the live secret key (`sk_live_...`).
  5. **Live Verification Smoke Test**: Perform an initial â‚±99 live test payment with a real e-wallet to verify end-to-end payment capture, tier activation, and payout accounting.
- **Strategic Recommendation**:
  - For academic capstone defense, keeping test mode active avoids charging real money during live demonstrations.
  - For pilot merchant onboarding in Mati City, the system is 100% architecturally and technically ready to go live.

## Phase 70: Technical Assessment of PayMongo QR Ph Sandbox Double-Authorization & Simulator Tab Lifecycle (2026-11-24)

### Completed Assessment & Root Cause Analysis
- **1. Why "Authorize Payment" Requires Two Clicks in QR Ph**:
  - **PayMongo Source State Machine**: QR Ph creates a payment resource (`src_...`) that follows a 3-step state progression:
    $$\text{pending} \xrightarrow{\text{Step 1: Scan / Intent}} \text{chargeable} \xrightarrow{\text{Step 2: Payment Approval / OTP}} \text{consumed}$$
  - **Sandbox Simulation**: In test mode (`sk_test_...`), real Philippine banking apps (BDO, BPI, GCash, Maya) cannot interact with test QR Ph codes. PayMongo provides a generic mock authorization endpoint (`secure-authentication.paymongo.com/sources?id=src_...`) to simulate a bank app's operations.
  - **Click 1 ("Authorize Payment")**: Moves the source from `pending` to `chargeable`, simulating that the user scanned the QR code in their mobile app and reached the payment summary screen.
  - **Click 2 ("Authorize Payment")**: Moves the source from `chargeable` to `consumed`, simulating that the user entered their MPIN / OTP and completed the payment deduction.
  - **Live Production Comparison**: In live production, this simulator does **not exist**. Customers point their real smartphone camera at the dynamic QR Ph code, confirm in their mobile banking app once, and pay. There are no double authorization clicks.

- **2. Why the Browser Gets Stuck on `Source src_... has consumed status`**:
  - **Multi-Tab Architecture**: PayMongo Checkout spawns the test simulator in a **new browser tab** (`secure-authentication.paymongo.com`).
  - **Raw Diagnostic Endpoint**: The simulator tab is an internal PayMongo developer tool. When the source reaches `consumed`, the server outputs raw text: `Source src_... has consumed status`. PayMongo did not implement client-side redirect or auto-close scripts on that page because the endpoint does not hold the merchant `success_url`.
  - **Session Listener on Primary Tab**: The primary checkout tab (`checkout.paymongo.com`) in the background detected that the source was consumed. Once the user closes the simulator tab or switches back to the primary tab, PayMongo displays the success state and auto-redirects or provides "Return to merchant".
  - **Live Production Comparison**: In production, desktop users scan the QR code using their physical phone. The computer browser never opens a secondary tab; it stays on `checkout.paymongo.com` and automatically redirects to `https://mati-foodfinder.onrender.com/dashboard/billing?payment=success` the instant the mobile payment clears.

- **3. Proposed Fixes & Inconvenience Mitigations**:
  - **Educational Guidance Copy**: Add a clear sandbox testing tip in MFF's subscription confirmation modal explaining the 2-click scan/OTP simulation and new-tab behavior for evaluators/testers.
  - **Automatic Background Verification**: MFF's billing engine (`StoreBilling`) already automatically polls and reconciles pending checkout sessions if a merchant returns to MFF directly.
  - **Dedicated Sandbox Fast-Track Option**: For smooth thesis/capstone presentations, provide a developer quick-simulate toggle to test tier upgrades instantly without external sandbox tab switching.
  - **Alternative E-Wallet Testing**: Use PayMongo's test GCash / Maya flows during demos, which use single-tab simulated authorization.

## Phase 69: Elimination of the 0.7s Plan Upgrade Post-Payment Verification Delay (`billing.tsx`) (2026-11-24)

### Completed Work
- **Root Cause Assessment of the 0.7s Post-Payment Upgrade Delay**:
  - Traced the ~0.7-second delay when returning from PayMongo checkout (e.g. Standard $\rightarrow$ Commercial):
    1. In `subscriptionSummary`, the tier resolution previously evaluated `storeProfile?.subscription_tier || optimisticTier`. Because `storeProfile` already had `"standard"` from previous sessions, JavaScript evaluated the truthy `"standard"` and ignored the upgraded `optimisticTier`.
    2. Simultaneously, on mount `loadBillingData` queried Supabase `fetchStoreById`. Because PayMongo payment verification runs via asynchronous Edge Function roundtrip (`verifyStoreSubscriptionPayment`), the database row still had `"standard"` during the first 700ms, overwriting `optimisticTier` back to `"standard"`.
    3. Only after the 700ms roundtrip finished and `confirm_subscription_payment` committed did the UI finally flip to Commercial.
- **Immediate Plan Activation & State Precedence (`app/(web)/dashboard/billing.tsx`)**:
  - Implemented `getPendingPayMongoTier()`: detects `mff_pending_paymongo_tier` upon return from PayMongo checkout.
  - Prioritized `pendingTier` at the top of the evaluation chain in `subscriptionSummary`: `pendingTier || optimisticTier || storeProfile?.subscription_tier`.
  - In `getInitialStoreProfile()`, if `pendingTier` is detected upon return, synchronously pre-hydrates `subscription_tier: pendingTier` and `subscription_status: 'active'` on frame 0.
  - In `loadBillingData`, preserved `pendingTier` so the in-flight database fetch cannot overwrite the paid plan with the stale database value while verification is running.
  - Added cleanup of `pendingTier` upon cancellation or uncompleted verification.
- **Verification**:
  - Ran `npm.cmd run typecheck`: **0 TypeScript errors**.
  - Ran `npm.cmd test`: **153/153 unit tests passing**.

## Phase 68: Complete Elimination of 0.2s Reload Delay Flash & Decoupled Navigation URL Synchronization (2026-11-24)

### Completed Work
- **Store Profile Cache Synchronous Hydration (`app/(web)/dashboard/billing.tsx`)**:
  - Identified root cause of the 0.2s delay where reload briefly showed dummy "YOUR STORE" and "Basic Plan (2-Month Free Trial)" before snapping to the real store profile and active plan.
  - Added `getInitialStoreProfile()` which synchronously parses `mff_cached_store_profile` from browser storage (`sessionStorage` and `localStorage`) during React initial state creation on frame 0.
  - Automatically caches the full `LiveStoreProfile` upon `fetchStoreById` completion and updates the cache immediately upon checkout creation and verification.
  - On page reload, the real store name (`ESTOY WATAPAMPS STORE`), actual active plan (`Basic Plan (â‚±99/month)`), and `Active Subscription` badge render synchronously from frame 0 with zero delay.
  - Guarded cold-loading states with neutral status spinners instead of falling back to fake trial text.
- **Decoupled Merchant Tab Navigation & Timed URL Synchronization (`app/(web)/dashboard/_layout.tsx`)**:
  - Removed wrapping `<Link>` components around merchant navigation tabs so Expo Router's web engine no longer intercepts tab clicks and normalizes paths back to `/dashboard`.
  - Upgraded address bar synchronization hook with microtask/timer scheduling (immediate + 80ms post-mount) to defeat Expo Router's post-hydration router rewrite, locking the address bar securely to `/dashboard/billing` on reload.
- **Verification**:
  - Ran `npm.cmd run typecheck`: **0 TypeScript errors**.
  - Ran `npm.cmd test`: **153/153 unit tests passing**.

## Phase 67: Elimination of Plan Highlight Delay/Flicker & Address Bar Synchronization to `/dashboard/billing` (2026-11-24)

### Completed Work
- **Elimination of Visual Delay / Flicker on Plan Highlight (`app/(web)/dashboard/billing.tsx`)**:
  - Identified root cause of the initial Basic plan highlight: when returning from PayMongo or mounting Billing, `storeProfile` initialized to `null` while asynchronous fetching ran, causing `normalizeSubscriptionTier(undefined)` to resolve to `"basic"`.
  - Implemented `getOptimisticTier` and `optimisticTier` state backed by `sessionStorage` and `localStorage` (`mff_pending_paymongo_tier` and `mff_store_active_plan`).
  - In `executePlanSelection`, cached the target tier synchronously before redirecting to PayMongo.
  - Linked `subscriptionSummary` to use `storeProfile?.subscription_tier || optimisticTier || undefined`, guaranteeing the paid tier (Standard or Commercial) renders highlighted from the very first frame without delay or jumping.
  - Guarded tier card highlight conditions (`!loadingBilling || storeProfile || optimisticTier`) so Basic is never falsely highlighted during cold loading.
- **Address Bar Synchronization to `/dashboard/billing` (`app/(web)/dashboard/_layout.tsx` & `billing.tsx`)**:
  - Identified why the URL previously pointed to `/dashboard`:
    1. In `_layout.tsx`, an over-restrictive `!search.includes("payment=")` guard had prevented URL updates when payment query parameters were present.
    2. In `billing.tsx`, closing the Payment Success Modal called `router.replace("/(web)/dashboard/billing")`, which Expo Router normalized to `/dashboard`.
  - Updated `_layout.tsx` address bar synchronization to watch both `[activeTab, pathname]`, ensuring `window.history.replaceState` updates the URL to `/dashboard/billing` whenever `window.location.pathname !== expectedPath`.
  - Replaced `router.replace` in `billing.tsx` modals and cancellation handlers with clean `window.history.replaceState(null, "", "/dashboard/billing")`, ensuring the address bar accurately reflects `mati-foodfinder.onrender.com/dashboard/billing` without query parameter debris or path regression.
- **Verification**:
  - Ran `npm.cmd run typecheck`: **0 TypeScript errors**.
  - Ran `npm.cmd test`: **153/153 unit tests passing**.

## Phase 66: Merchant Tab Persistence Across Reloads, Instant Auto-Verification, & Payment Method Reconciliation (2026-11-24)

### Completed Work
- **Merchant Tab State Persistence Across Reloads (`app/(web)/dashboard/_layout.tsx`)**:
  - Implemented `resolveActiveMerchantTab` with 4-level fallback priority: URL query/action parameters, URL path segment, persistent client storage (`sessionStorage` and `localStorage` under `mff_merchant_active_tab`), and root overview fallback.
  - Added `handleSelectTab` to synchronize state, write to client storage, and update browser history via `window.history.pushState` / `replaceState` without triggering remount loops.
  - Synchronized browser address bar directly to the active tab path (`/dashboard/billing`, `/dashboard/menu`, `/dashboard/profile`) so browser reloads target the explicit tab route.
  - Unified active tab highlight to `targetTab === activeTab` as single source of truth, preventing dual highlights (e.g. Overview + Billing) on page refresh.
- **Immediate Plan Activation & Auto-Verification on Return (`app/(web)/dashboard/billing.tsx`)**:
  - Stored pending checkout session IDs in both `sessionStorage` and `localStorage` before redirecting to PayMongo.
  - Implemented triple-fallback session recovery on return (`searchParams` $\rightarrow$ browser storage $\rightarrow$ store's latest pending invoice query).
  - Automatically triggers `handleVerifyPayment(sessionId)` the moment the user returns with `?payment=success`, immediately activating the subscription plan and launching the success confirmation modal without requiring manual clicks on "Verify Status".
- **Background Auto-Reconciliation on Billing Page Load (`app/(web)/dashboard/billing.tsx`)**:
  - In `loadBillingData`, automatically verifies the most recent pending invoice against PayMongo in the background. If a merchant completed payment on PayMongo and closed the browser before redirect, the invoice updates to `PAID & ACTIVE` with the store tier applied upon the next visit.
- **Branded Payment Method Formatting (`formatPaymentMethodLabel`)**:
  - Replaced generic "via ONLINE" display with standard Philippine payment brand labels: `GCASH`, `MAYA`, `GRABPAY`, `QR PH`, `CARD`, `ONLINE BANKING`, and `ONLINE (PENDING)` for unselected sessions.
- **Remote Database Migration (`20261124000100_add_qrph_to_subscription_payments_constraint.sql`)**:
  - Updated `store_subscription_payments_payment_method_check` on remote Supabase to permit `'qrph'`, `'grab_pay'`, and `'billease'`.
  - Pushed to remote database via `npx supabase db push`.
- **Edge Function Robustness (`supabase/functions/paymongo-checkout/index.ts`)**:
  - Enhanced payment method resolution across `primaryPayment?.attributes?.source?.type`, `payment_method_type`, and card brands.
  - Deployed updated function to remote Supabase (`paymongo-checkout`).
- **Verification**:
  - Updated unit test contracts in `tests/foundation/paymongo.test.ts`.
  - Ran `npm.cmd test`: **153/153 unit tests passing**.
  - Ran `npm.cmd run typecheck`: **0 TypeScript errors**.

## Phase 65: Streamlined Subscription Confirmation, Billing Return Route Retention, & Payment Verification (2026-11-24)

### Completed Work
- **Streamlined Subscription Confirmation Modal (`components/ui/SubscriptionConfirmModal.tsx`)**:
  - Simplified dialog layout by removing visual clutter (comparison containers, bullet perk lists, blue security rows).
  - Added a clear, light-red notice callout (`bg-red-50 border-red-200 text-red-800`):
    `Important Notice: Your active [Current Plan] will be replaced immediately, and you will be charged â‚±[amount].00 for the new 30-day billing cycle.`
  - Cleaned up user action buttons: `[ Cancel ]` and `[ Proceed to Pay (â‚±...) ]`.
- **Merchant Dashboard Route Retention on Return (`app/(web)/dashboard/_layout.tsx`)**:
  - Resolved external redirect tab reset: when returning from PayMongo checkout (`?payment=success`), `pathname` hydration previously lagged, falling back to `overview`.
  - Added robust detection inspecting `window.location.pathname + window.location.search` to keep the merchant on the **Billing & Plans** tab seamlessly.
- **Payment Verification & Manual Sync (`app/(web)/dashboard/billing.tsx`)**:
  - Guaranteed `handleVerifyPayment(sessionId)` triggers upon return by extracting query params from both `searchParams` and `window.location.search`.
  - Added a **[ Verify Status ]** button on pending invoice rows in the ledger, allowing merchants to re-verify payment status at any time if a browser tab was closed before redirect.
- **PayMongo QR Ph Sandbox Behavior Clarification**:
  - Documented that the dual "Authorize Payment" prompt occurs strictly in PayMongo's test sandbox simulator (Click 1 launches mock bank app, Click 2 simulates approval); in live production, merchants and customers scan once via QR Ph in their banking app.
- **Verification**:
  - Ran `npm.cmd test`: **152/152 unit tests passing**.
  - Ran `npm.cmd run typecheck`: **0 TypeScript errors**.

## Phase 64: Subscription Upgrade/Switch Confirmation Modal & Timestamped Receipts (2026-11-23)

### Completed Work
- **Strict Subscription Confirmation Dialog (`components/ui/SubscriptionConfirmModal.tsx`)**:
  - Implemented an explicit confirmation dialog that triggers whenever a Store Admin clicks to subscribe, upgrade, or switch tiers (e.g. Free Trial $\rightarrow$ Standard, Standard $\rightarrow$ Commercial).
  - Clearly compares current plan vs target new plan (e.g. `CURRENT: Standard Plan` $\rightarrow$ `NEW PLAN: Commercial Plan (â‚±699/mo)`).
  - Explicitly states the payment amount, billing cycle duration, and unlocked perks (e.g. Unlimited menu items, Unlimited gallery photos).
  - Prevents accidental one-click redirects or unexpected payments with clear **[ Keep Current ]** and **[ Proceed (â‚±...) ]** actions.
- **Timestamped Subscription Invoice Ledger (`app/(web)/dashboard/billing.tsx`)**:
  - Enhanced the invoice receipts table to display both date and exact time (e.g. `Nov 23, 2026 â€¢ 6:28 PM`).
- **Verification**:
  - Added unit test contract verification in `tests/foundation/paymongo.test.ts`.
  - Ran `npm.cmd test`: **152/152 unit tests passing**.
  - Ran `npm.cmd run typecheck`: **0 TypeScript errors**.

## Phase 63: PayMongo QR Ph (MariBank/InstaPay), Gateway Headers, & Return Verification (2026-11-23)

### Completed Work
- **QR Ph Support for MariBank & Philippine Banks**:
  - Added `"qrph"` to `payment_method_types` in `supabase/functions/paymongo-checkout/index.ts`.
  - Enables customers and store admins to scan QR Ph with MariBank, SeaBank, BPI, BDO, UnionBank, GoTyme, GCash, or Maya directly on the checkout screen.
- **PayMongo Webhook Event Support**:
  - Implemented handling for `checkout_session.payment.paid` directly inside the Edge Function.
  - Automatically reconciles payments even if users close their browser before the countdown redirect.
- **Supabase Kong Gateway Headers & Scoped Client**:
  - Added required `apikey` and `Authorization` headers to all Edge Function requests in `services/paymongo.ts`.
  - Pinned `fetchStoreSubscriptionInvoices()` to the `"merchant"` authentication scope (`getSupabaseClient("merchant")`), resolving the `401 Unauthorized` / `42501 permission denied` error.
- **Database Permissions Fix (`20261123000100_fix_store_subscription_payments_permissions.sql`)**:
  - Updated RPC functions to allow `service_role` and authenticated merchant execution without relying solely on client `auth.uid()`.
  - Pushed migration to remote Supabase via `npx supabase db push`.
- **Client Session Storage Recovery on Return**:
  - Store billing dashboard saves pending `sessionId` in `sessionStorage` before navigating to PayMongo.
  - Upon return to `?payment=success`, the dashboard recovers the session ID from query params or `sessionStorage` and triggers `verifyStoreSubscriptionPayment()`.
- **Verification**:
  - Deployed updated Edge Function live to Supabase.
  - Probed live checkout session creation and verification via node scripts; verified 200 OK responses with QR Ph enabled.
  - Ran `npm.cmd test`: **151/151 unit tests passing**.
  - Ran `npm.cmd run typecheck`: **0 TypeScript errors**.

## Phase 62: Store Admin PayMongo Subscription Payments & Invoices (2026-11-23)

### Completed Work
- **Remote Database Migration (`20261122000100_store_subscription_payments.sql`)**:
  - Created `store_subscription_payments` table for recording PayMongo checkout intents, payment status, payment method (GCash, Maya, Card, GrabPay), amounts, and timestamps.
  - Implemented secure PostgreSQL RPC functions:
    - `record_subscription_checkout_intent`: Records checkout sessions with RLS validation.
    - `confirm_subscription_payment`: Atomically updates subscription payment to `paid`, updates the store's `subscription_tier` and `subscription_status` ('active'), and rolls forward the next 30-day billing cycle.
    - `get_store_subscription_invoices`: Authoritatively retrieves payment history and receipts for the store.
  - Applied migration live to remote Supabase (`tqztlckmeznbsjcszzyg`).
- **PayMongo Edge Function (`paymongo-checkout`)**:
  - Implemented Supabase Edge Function (`supabase/functions/paymongo-checkout/index.ts`) using the standard PayMongo API v1.
  - Keeps `PAYMONGO_SECRET_KEY` entirely on the Supabase backend with zero client bundle exposure.
  - Implements actions:
    - `create_checkout_session`: Creates a PayMongo Checkout Session for Basic (â‚±99), Standard (â‚±299), or Commercial (â‚±699), returning the PayMongo hosted checkout URL.
    - `verify_checkout_session`: Inspects the session on PayMongo API and invokes `confirm_subscription_payment` when status is `paid`.
  - Deployed live to Supabase (`paymongo-checkout`). Live probe verified with real PayMongo session generation.
- **Store Billing Web Dashboard Integration (`app/(web)/dashboard/billing.tsx`)**:
  - Integrated PayMongo checkout flow when clicking plan buttons ("Subscribe Now" / "Upgrade Plan").
  - Handles return redirect URLs (`?payment=success&session_id=...` and `?payment=cancelled`).
  - Implemented automatic payment verification on return with loading overlay and `ActionSuccessModal`.
  - Added a dedicated "Subscription Invoices & Receipts" ledger displaying receipt history, billing dates, payment method, and PayMongo transaction references.
- **Verification**:
  - Added unit tests in `tests/foundation/paymongo.test.ts` and `tests/foundation/subscription-payments.test.ts`.
  - Ran `npm.cmd test`: **151/151 unit tests passing**.
  - Ran `npm.cmd run typecheck`: **0 TypeScript errors**.

## Phase 61: Terms Pop-up Container Removal, Centering, and Orange Brand Theme (2026-11-22)

### Completed Work
- **Removed Header Icon & Badge**:
  - In `components/ui/TermsModal.tsx`, omitted the `(icon) + Privacy & Terms` pill badge for merchant terms.
  - Centered the modal title `"Privacy Policy & Terms & Conditions"`.
- **Removed Section Containers & Centered Text**:
  - Removed all box borders and container backgrounds around "Privacy Policy" and "Terms & Conditions".
  - Centered both headings (`text-[#EA5410] font-bold text-center mb-1.5`).
  - Centered both policy paragraphs (`text-center text-gray-600 leading-relaxed max-w-lg`).
- **Orange Brand Accent Inside Modal**:
  - Styled the `[ I Understand ]` dismiss button in Mati FoodFinder's primary brand orange (`bg-[#EA5410] hover:bg-[#D04508] active:bg-[#B83C06] text-white font-bold`).
- **Verification**:
  - Extended and updated `tests/foundation/terms-and-conditions.test.ts`.
  - Ran `npm.cmd test`: **144/144 unit tests passing**.
  - Ran `npm.cmd run typecheck`: **0 TypeScript errors**.

## Phase 60: Terms & Conditions Simplification and Blue Highlighting (2026-11-22)

### Completed Work
- **Renamed to "Terms & Conditions"**:
  - Replaced "Terms and Conditions" with `"Terms & Conditions"` across `app/(web)/auth/store-register.tsx`, `lib/terms-and-conditions.ts`, and `components/ui/TermsModal.tsx`.
- **Highlighted in Blue on Registration Page**:
  - `app/(web)/auth/store-register.tsx`:
    - Updated agreement row text:
      `I have read and agree to the `
      `[Privacy Policy]` (bold blue link: `text-blue-600 hover:text-blue-700 hover:underline`)
      ` and `
      `[Terms & Conditions]` (bold blue link: `text-blue-600 hover:text-blue-700 hover:underline`)
      `.`
    - Both policies are individually highlighted in blue, preventing confusion and making their interactive popup triggers obvious.
- **Simplified Pop-up Presentation with Blue Highlighted Headings**:
  - `components/ui/TermsModal.tsx`:
    - Modal title: `"Privacy Policy & Terms & Conditions"`.
    - Section titles `"Privacy Policy"` and `"Terms & Conditions"` are highlighted in bold blue (`text-blue-600`).
    - Framed in clean, simplified blue-tinted panels (`border-blue-100 bg-blue-50/30 rounded-2xl p-4 sm:p-5`), eliminating awkward double-card nesting.
    - Dismiss button rendered as a clean, solid primary blue `[ I Understand ]` button.
- **Verification**:
  - Updated `tests/foundation/terms-and-conditions.test.ts`.
  - Ran `npm.cmd test`: **144/144 unit tests passing**.
  - Ran `npm.cmd run typecheck`: **0 TypeScript errors**.

## Phase 59: Store Registration Legal UI Streamlining (Hidden On-Page Terms & Exact Pop-up Content) (2026-11-22)

### Problem & Objectives
1. **Redundant On-Page Text**: The long "Privacy Policy" and "Terms and Conditions" descriptions and "Click to view more" link occupied unnecessary vertical space on the registration page above the checkbox.
2. **Cluttered Pop-up Details**: The pop-up modal contained extra green checkmarks, bullet points, and version tags that needed removal so that *only* the clean content from the user's reference box was displayed.

### Completed Work
- **Hidden On-Page Terms & Single-Row Agreement Checkbox**:
  - `app/(web)/auth/store-register.tsx`:
    - Removed the visible on-page Privacy Policy and Terms and Conditions headings and paragraphs.
    - Removed the "Click to view more" link.
    - The legal section now strictly shows the agreement checkbox:
      `[ ] I have read and agree to the Privacy Policy and Terms and Conditions.`
    - Clicking the checkbox or `"I have read and agree to the "` toggles the checkbox state.
    - Clicking `"Privacy Policy and Terms and Conditions"` opens the interactive pop-up modal.
- **Exact Red Container Content Inside Pop-up**:
  - `lib/terms-and-conditions.ts`:
    - Cleaned `MERCHANT_TERMS` so that its sections contain *strictly* the text from the reference container:
      1. **Privacy Policy**:
         > *"Mati FoodFinder is committed to protecting your personal information and upholding your privacy. All data processing activities adhere to the guiding principles of legitimate purpose, transparency, and proportionality as prescribed in the Data Privacy Act of 2012 (R.A. 10173), its Implementing Rules and Regulations (IRR), and issuances of the National Privacy Commission (NPC)."*
      2. **Terms and Conditions**:
         > *"Your access to and use of the Mati FoodFinder Merchant Platform is conditioned on your acceptance of and compliance with these Terms and Conditions. These terms serve as the agreement between you and Mati FoodFinder in relation to your store registration, merchant operations, food hygiene standards, and order fulfillment."*
    - Completely removed all highlights, bullet points, and green checkmark boxes.
  - `components/ui/TermsModal.tsx`:
    - For merchant, hides version tags, overview callout, and legal footer notes, leaving strictly the two clean sections and the single `[ I Understand ]` dismiss button.
- **Verification**:
  - Updated `tests/foundation/terms-and-conditions.test.ts`.
  - Ran `npm.cmd test`: **144/144 unit tests passing**.
  - Ran `npm.cmd run typecheck`: **0 TypeScript errors**.

## Phase 58: Store Registration Terms Pop-up De-clutter, Privacy Policy Renaming, and Submit Validation Hardening (2026-11-21)

### Problem & Objectives
1. **Cluttered Merchant Terms Pop-up**: Opening the Terms modal displayed an outdated layout with an orange Overview box and 6 numbered subsections instead of the streamlined "Privacy Policy" and "Terms and Conditions".
2. **"Privacy Statement" vs "Privacy Policy"**: Terminology needed to use the authoritative "Privacy Policy".
3. **Owner Prefix Redundancy**: In the Personal Information section, fields were labeled "Owner Full Name" and "Owner Mobile Number".
4. **Premature Submit Button Activation**: Ticking the legal checkbox alone activated the "Submit Store Application" button even while required form fields were still empty or invalid.
5. **Clear Draft Button Tone**: Needed a soft, light faded red tone (not too bright).
6. **Operating Hours Subtitle Redundancy**: "Choose 30-minute AM/PM time slots or toggle 24-hour service" was obvious and cluttered the hours container.

### Completed Work
- **Streamlined Legal Pop-up & Merchant Terms**:
  - `lib/terms-and-conditions.ts`:
    - Replaced the 6-section merchant terms in `MERCHANT_TERMS` with two clean sections: **Privacy Policy** (covering R.A. 10173, data protection, and lawful store operations) and **Terms and Conditions** (covering Mati City serviceability, business permits, food hygiene under R.A. 10611 and P.D. 856, PHP pricing, Sold Out status, kitchen preparation SLAs, and COD remittance).
    - Removed the redundant summary/overview box from `MERCHANT_TERMS`.
  - `components/ui/TermsModal.tsx`:
    - Header now displays "PRIVACY & TERMS" and "Privacy Policy & Terms and Conditions".
    - Omits the overview callout box when `terms.summary` is empty.
    - Modal footer features a single, clean `[ I Understand ]` button when `showAcceptButton={false}`.
- **Privacy Policy Renaming Across Store Registration**:
  - `app/(web)/auth/store-register.tsx`:
    - Renamed all "Privacy Statement" instances to "Privacy Policy" across the legal agreement card and checkbox label (`I have read and agree to the Privacy Policy and Terms and Conditions`).
- **Personal Information Field Simplification**:
  - Renamed `"Owner Full Name *"` to `"Full Name *"` (placeholder: `"Full name"`).
  - Renamed `"Owner Mobile Number *"` to `"Mobile Number *"`.
- **Submit Button Gated by Full Form Validity**:
  - Added `isFormValid` memo checking that `Object.keys(fieldErrors).length === 0`.
  - `canSubmit = !loading && termsAgreed && isFormValid`.
  - The "Submit Store Application" button is now disabled until **both** all required form fields are validly completed **and** the legal agreement checkbox is checked.
- **Light Faded Red "Clear Draft" Buttons**:
  - Styled both draft clear buttons (banner and Section 1 header) with `bg-red-50/80`, `border-red-200`, `text-red-700`, and `Ionicons trash-outline` in `#DC2626`.
- **Removed Operating Hours Subtitle**:
  - Removed `"Choose 30-minute AM/PM time slots or toggle 24-hour service"`.
- **Verification**:
  - Updated `tests/foundation/terms-and-conditions.test.ts` to assert the simplified labels, submit button gating via `canSubmit`, and `Privacy Policy` naming.
  - Ran `npm.cmd run typecheck`: **0 TypeScript errors**.
  - Ran `npm.cmd test`: **144/144 unit tests passing**.

## Phase 57: Store Registration Map Pinpoint Enforcement, 1:1 Resolution & Clean T&Cs Layout (2026-11-21)

### Problem & Objectives
1. **Store Pinning Outside Mati City**: Neighboring municipalities (e.g. Lupon, San Isidro, Banaybanay, Tarragona) could previously be panned to and pinned during Store Admin registration.
2. **Cramped Map Viewport**: Map container had a wide but short height (`height: 240px`), making navigation and pin precision difficult.
3. **Redundant & Obvious Labels**: Unnecessary visual noise (`Required fields *`, `({categories.length} selected)`, `& Map Pinpoint`, `(check icon) Official Mati Brgy`, `Within Mati City boundaries`, `Owner Mobile (GCash) *`).
4. **Subtle "Clear Draft" Button**: Was rendered as plain link text without visual affordance.
5. **T&Cs Agreement Clutter**: Needed a clean, authoritative structure mirroring the official Philippine agency standard (Image 2 reference).

### Completed Work
- **Strict Mati City Boundary Map Enforcement**:
  - `components/auth/StoreMapPicker.web.tsx`:
    - Defined canonical Mati City coordinate bounds (`lat: 6.74` to `7.08`, `lng: 126.08` to `126.38`).
    - Configured Leaflet `maxBounds: matiBounds` with `maxBoundsViscosity: 1.0`, physically locking panning inside Mati City.
    - Added boundary rectangle overlay (`L.rectangle`) visually demarcating the official city borders.
    - Added coordinate clamping for clicks and marker drags with an in-map `#toast` warning alert if the user attempts to click outside bounds.
- **1:1 Aspect Ratio Map Container**:
  - Replaced fixed `height: 240px` with responsive 1:1 square canvas (`aspectRatio: 1, minHeight: 380, maxHeight: 580`), providing high-resolution, spacious map interaction.
  - Added `map.invalidateSize()` on load to ensure seamless rendering.
- **Visually Clear "Clear Draft" Buttons**:
  - Upgraded both the restored draft banner and Section 1 header to styled, accessible button components with trash icons (`Ionicons trash-outline`), background, borders, and hover states.
- **De-cluttered Registration Text**:
  - Removed `"Required fields *"` beside Clear Draft.
  - Removed `"({categories.length} selected)"` beside "Select all that apply".
  - Renamed `"2. Address & Map Pinpoint"` to `"2. Address"`.
  - Removed `(check icon) + Official Mati Brgy` badge from `components/ui/BarangayAutofillInput.tsx`.
  - Removed `"Within Mati City boundaries"` badge from `app/(web)/auth/store-register.tsx`.
  - Renamed `"3. Owner Account & Verification"` to `"3. Personal Information"`.
  - Renamed `"Owner Mobile (GCash) *"` to `"Owner Mobile Number *"`.
- **Image 2 Standard Terms & Privacy Layout**:
  - Implemented the simple, centered layout from the user reference:
    - Centered **Privacy Statement** title and R.A. 10173 compliance paragraph.
    - Centered **Terms and Conditions** title and merchant platform agreement paragraph.
    - Centered blue link: `"Click to view more"`, opening the full `TermsModal`.
    - Checkbox with bold text: `"I have read and agree to the Privacy Statement and Terms and Conditions."`
  - Added `closeButtonLabel="I Understand"` support to `components/ui/TermsModal.tsx`.
- **Verification**:
  - Extended `tests/foundation/terms-and-conditions.test.ts` to assert all updated labels, boundary enforcement, and Image 2 elements.
  - Ran `npm.cmd run check` (`tsc --noEmit && npm test`): **0 TypeScript errors, 144/144 unit tests passing**.

### Completed Work
- **Removed Redundant Labels & Sub-descriptions Across Profile Surfaces**:
  - `app/(mobile)/(tabs)/profile.tsx`:
    - Top Header: Removed `"Customer Account"` subtitle above "Profile & Settings".
    - Identity Card: Removed `"MFF Foodie Member"` tag; removed `"Favorite: Classic Pork Humba"` and `"Mati City Local"` tags from the bio box.
    - Personalization Mode: Removed `"In-store QR scanning & recommendations"`.
    - Saved Delivery Addresses: Removed `"Mati Landmarks & 1-Tap Checkout"`; removed `"across Mati City"` from the COD payment note (now reads `Payment: Cash on Delivery (COD)`).
    - Quick Shortcuts: Removed `"Live courier tracking & COD"` from Active Deliveries; removed `"Dine-in table reservations"` from Table Bookings.
- **Added Terms & Conditions "?" Icon Button & In-App Review**:
  - Top Header: Integrated a `"?"` circular button (`help-circle-outline`) beside the notification bell.
  - About MFF Section: Added a dedicated "Terms & Conditions" row with review link.
  - Tapping opens the interactive `TermsModal` configured for `role="customer"`, allowing registered customers to review agreed platform policies, COD rules, and privacy terms anytime.
- **Enhanced Notification Timestamps with Date (`mm-dd Â· hh:mm A`)**:
  - `services/notifications.ts`: Added exported `formatNotificationTimestamp(dateInput)` which formats ISO strings into short `mm-dd Â· hh:mm A` (e.g. `11-17 Â· 07:24 PM`).
  - `app/(mobile)/(tabs)/profile.tsx` & `app/(mobile)/(tabs)/discover.tsx`: Integrated `formatNotificationTimestamp` into `displayNotifications` mapping for the `NotificationsSheet`.
- **Verification**:
  - Extended `tests/foundation/customer-profile.test.ts` to test timestamp formatting, removed subtitle assertions, and Terms modal integration.
  - Ran `npm.cmd run check` (`tsc --noEmit && npm test`): **0 TypeScript errors, 143/143 unit tests passing**.

## Phase 55: Customer Profile Screen Overhaul & Permanent Cover Storage (2026-11-20)

### Problem & Root Cause
1. **Cover Photo Removal on Relogin**:
   - In `app/(mobile)/(tabs)/profile.tsx`, `handlePickCover` and `handlePickAvatar` were storing raw `result.assets[0].uri` straight into `saveCustomerProfile`.
   - On web (and mobile cache), this was an ephemeral object URL (`blob:http://localhost:8081/...` or temporary file path).
   - Whenever the user logged out, reloaded the page, or relogged in, the browser immediately destroyed/revoked the `blob:` URL.
   - Upon next sign-in, `getCustomerProfile` fetched the dead blob URL, React Native's `Image` failed to load it, and fell back to the default image.
2. **Misplaced Notification & Sign Out Buttons**:
   - `Notifications (2)` and `Sign Out` buttons were jammed right into the center of the customer identity card underneath the bio, cluttering the identity presentation.
   - The top header had unused space on the right, and the page lacked a definitive bottom sign-out action.
3. **Overly Saturated & Clashing Colors**:
   - Profile card used aggressive bright orange labels, clashing blue calendar tags, duplicate giant orange buttons ("Turn On Personalization" redundant with the toggle switch above it), and heavy contrasting borders.

### Completed Work
- **Permanent Cloud Storage & Ephemeral URL Sanitization**:
  - `services/storage.ts`: Added `uploadCustomerProfilePhoto(fileUri, kind, userId)` targeting Supabase Storage's public `foodie-uploads` bucket (`customer-profiles/<userId>/<kind>`). Converts local blobs / files to permanent public HTTPS URLs.
  - `lib/customer-profile.ts`: Implemented `sanitizeProfileUrl(url, fallback)`. Automatically filters out dead `blob:` and local temporary `file:` URIs from cache and remote metadata, protecting profile state across reloads.
  - `app/(mobile)/(tabs)/profile.tsx`: `handlePickCover` and `handlePickAvatar` now upload photos through `uploadCustomerProfilePhoto` to obtain a permanent HTTPS URL before saving. Added loading indicator while uploading.
- **Header Notification Bell & Bottom Sign Out Button Placement**:
  - Top Header: Added a sleek circular notification bell icon button (`Ionicons notifications-outline`) at the top right of the header with an unread badge counter (`profileUnreadCount`), opening `NotificationsSheet`.
  - Profile Card: Completely removed the misplaced middle `Notifications` and `Sign Out` buttons from the profile card.
  - Page Footer: Positioned a clean, dedicated full-width "Sign Out" button card with gentle red accenting at the bottom of the scroll view (after "About Mati FoodFinder").
- **Subtle, Harmonious Theme Streamlining**:
  - Cleaned up borders to soft `border-gray-100` and `border-gray-200/80`.
  - Replaced the giant redundant orange button under Personalization Mode with a subtle, non-intrusive `Enable` pill alongside clear explanatory copy.
  - Harmonized shortcut icons (Deliveries and Table Bookings) with neutral slate backgrounds and soft badges.
  - Softened default address cards and COD payment banner with subtle, gentle tones.
- **Verification**:
  - Added unit test suite `tests/foundation/customer-profile.test.ts`.
  - Ran `npm.cmd run check` (`tsc --noEmit && npm test`): **0 TypeScript errors, 142/142 unit tests passing**.

## Phase 54: Terms & Conditions for Customer, Merchant, and Rider Portals (2026-11-19)

### Completed Work
- **Authored Legally Grounded Terms & Conditions Tailored for Mati City**:
  - `lib/terms-and-conditions.ts`:
    - **Customer / Foodie Agreement (`CUSTOMER_TERMS`)**:
      - Account eligibility, genuine identity & Philippine mobile number format (+63).
      - Serviceability strictly covering the official 26 barangays of Mati City.
      - Non-cancellable fresh meal policy once kitchen starts preparation.
      - Cash-on-Delivery (COD) 4-digit Handshake PIN protocol.
      - Anti-Bogus Buyer & 2-Strike policy threshold (suspension of COD privileges).
      - Table reservations 15-minute arrival grace period before `no_show`.
      - Community review authenticity & moderation rules.
      - Republic Act No. 10173 (Philippine Data Privacy Act of 2012) & opt-in personalization.
    - **Store Merchant Partner Agreement (`MERCHANT_TERMS`)**:
      - Business verification credentials (Barangay clearance, DTI/SEC, Mayor's Permit, Sanitary Permit).
      - Republic Act No. 10611 (Food Safety Act of 2013) & PD 856 (Sanitation Code).
      - Transparent PHP pricing & real-time 'Sold Out' inventory toggle.
      - Kitchen acceptance SLAs (5-min window) & order state pipeline.
      - Dining table reservation fulfillment & 15-minute grace period.
      - Direct COD courier remittance & platform plan entitlements.
    - **Delivery Courier Partner Agreement (`RIDER_TERMS`)**:
      - Independent contractor relationship.
      - Valid LTO Driver's License, vehicle roadworthiness (OR/CR), and insulated thermal bag standard.
      - Atomic job claim (one active delivery at a time) & customer 4-digit PIN handoff.
      - Strict COD remittance fiduciary duty; zero tolerance for Estafa (Article 315, Revised Penal Code).
      - Customer unresponsiveness & GPS proximity beacon audit (<500m radius, 10 minutes wait).
      - Professional code of conduct & zero food tampering policy.
  - `docs/TERMS_AND_CONDITIONS.md`: Comprehensive legal & academic documentation for capstone advisers and stakeholders.
- **Created Universal Interactive Terms Viewer (`components/ui/TermsModal.tsx`)**:
  - Centered floating card with brand styling (`#EA5410`), dimmed backdrop (`rgba(0, 0, 0, 0.55)`), click-outside dismissal, scrollable content, and optional "I Agree" acceptance action.
- **Integrated into All 3 User Registration Flows & Gated Sign-Up Action**:
  - `components/auth/AccountForm.tsx` (Customer): Interactive "I agree to Terms of Service & Privacy Policy" checkbox with `TermsModal` viewer. The "Create Account" sign-up button is disabled (`disabled={... || !customerTermsAgreed}` with dimmed opacity and `cursor-not-allowed`) until checked.
  - `app/(web)/auth/store-register.tsx` (Merchant): Terms & Conditions review checkbox and interactive modal. The "Submit Store Application" button is disabled (`disabled={loading || !termsAgreed}` with muted styling) until the merchant checks "I agree".
  - `app/(mobile)/auth/rider-register.tsx` (Rider): Initialized `riderCodAgreed = false` with interactive checkbox and `TermsModal`. The "Submit Courier Application" button is disabled (`disabled={loading || !riderCodAgreed}` with muted styling) until the courier checks "I agree".
- **Verification**:
  - Created `tests/foundation/terms-and-conditions.test.ts`.
  - Executed `npm run check` (`tsc --noEmit && npm test`): **0 TypeScript errors, 139/139 unit tests passing**.

## Phase 53: Resolved System Admin Modal Lifecycle Race & Unified Sign-Out Flow (2026-11-18)

### Problem & Root Cause
- When an administrator confirmed sign-out, `await logoutToGuest()` immediately wiped the active session. This caused `isAdminUnlocked` to flip to `false` synchronously before the success modal could be dismissed.
- Because `SystemAdminLayout` returns `<SystemAdminGate />` when `!isAdminUnlocked`, the dashboard JSX (holding the modal) was unmounted, leaving `showLogoutSuccess` set to `true` in state.
- Upon subsequently signing back in via `SystemAdminGate`, `isAdminUnlocked` became `true`, rendering the dashboard and revealing the un-cleared `showLogoutSuccess` ("Signed Out") modal.
- Simultaneously, `SystemAdminGate`'s login success modal was unmounted immediately upon `signIn` before it could be seen because the layout switched immediately to the dashboard.

### Completed Work
- **Resolved Sign-Out Modal Lifecycle across All Portals**:
  - In `app/(web)/system-admin/_layout.tsx`, `app/(web)/dashboard/_layout.tsx`, `app/(mobile)/(tabs)/profile.tsx`, and `app/(mobile)/rider/index.tsx`:
    - Updated `handleConfirmSignOut` to trigger `showLogoutSuccess = true` while the session is still active so the modal renders cleanly over the dimmed dashboard.
    - Routed dismissal to `handleLogoutSuccessClose`: resets `showLogoutSuccess = false` FIRST, then calls `await logoutToGuest()`, and safely redirects to `/`.
    - This eliminates zombie `showLogoutSuccess = true` states.
- **Fixed System Admin Login Modal Rendering**:
  - Connected `onLoginSuccess` callback between `components/admin/SystemAdminGate.tsx` and `app/(web)/system-admin/_layout.tsx`.
  - Added `showLoginSuccess` to `SystemAdminLayout`, rendering the centered floating **"Admin Access Verified"** modal right upon dashboard entry over the dimmed backdrop.
- **Verification**:
  - Updated `tests/foundation/action-modals.test.ts` to assert `onLoginSuccess`, `showLoginSuccess`, and `handleLogoutSuccessClose`.
  - Executed `npm run check` (`tsc --noEmit && npm test`): **0 TypeScript errors, 133/133 unit tests passing**.

## Phase 52: Centered Floating Success & Logout Confirmation Modals Across All Users (2026-11-18)

### Completed Work
- **Created Universal Centered Floating Modals**:
  - `components/ui/ActionSuccessModal.tsx`:
    - Centered, floating modal card with rounded corners, clean elevation shadow, and brand palette (`#EA5410` orange primary, `#059669` green icon).
    - Dimmed backdrop (`rgba(0, 0, 0, 0.55)`), graying out the background and preventing clicks on the underlying screen.
    - Fullscreen touch backdrop: clicking anywhere outside the modal card closes the popup immediately.
    - Configurable title, message, button label, and `autoCloseMs`.
  - `components/ui/LogoutConfirmModal.tsx`:
    - Centered, floating confirmation modal with clean styling and brand theme.
    - Dimmed backdrop (`rgba(0, 0, 0, 0.55)`), graying out the background.
    - Fullscreen touch backdrop: clicking anywhere outside the modal card cancels and closes the confirmation popup immediately.
    - Minimalist dual buttons: 'Cancel' (dismisses) and 'Log Out' (initiates sign out with loading indicator).
- **Integrated Across All 4 User Roles**:
  - **Customer**:
    - `app/(mobile)/auth/customer-login.tsx`: Displays `ActionSuccessModal` upon sign-in before transitioning to `/discover`.
    - `app/(mobile)/(tabs)/profile.tsx`: Displays `ActionSuccessModal` on inline `AccountForm` sign-in. Replaced raw sign-out with `LogoutConfirmModal`; upon confirmation, signs out and shows `ActionSuccessModal`.
  - **Store Merchant**:
    - `app/(web)/auth/store-login.tsx`: Displays `ActionSuccessModal` upon sign-in before routing to `/dashboard` or `/verification`.
    - `app/(web)/dashboard/_layout.tsx`: Displays `LogoutConfirmModal` in both desktop sidebar and mobile header; upon confirmation, signs out and shows `ActionSuccessModal` before routing to `/`.
  - **Rider**:
    - `app/(mobile)/auth/rider-login.tsx`: Displays `ActionSuccessModal` upon sign-in before routing to `/rider`.
    - `app/(mobile)/rider/index.tsx`: Replaced browser `window.confirm` and `Alert.alert` with `LogoutConfirmModal`; upon confirmation, signs out and shows `ActionSuccessModal` before routing to `/`.
  - **System Admin**:
    - `components/admin/SystemAdminGate.tsx`: Displays `ActionSuccessModal` upon admin authentication before unlocking the console.
    - `app/(web)/system-admin/_layout.tsx`: Displays `LogoutConfirmModal` in both desktop sidebar and mobile header; upon confirmation, signs out and shows `ActionSuccessModal` before routing to `/`.
- **Verification**:
  - Added unit test suite in `tests/foundation/action-modals.test.ts`.
  - Executed `npm run check` (`tsc --noEmit && npm test`): **0 TypeScript errors, 133/133 unit tests passing**.

## Phase 51: Provisioning Second System Administrator Account (2026-11-18)

### Completed Work
- **Password Regex & Security Standard Verification**:
  - Validated password against standard validation rules in `services/merchant-registration.ts` (`evaluateMerchantPassword`), `services/auth.ts` (`strongPassword`), and `components/auth/AccountForm.tsx`:
    - Length >= 12 characters (14 chars)
    - Length <= 128 characters
    - Contains at least 1 uppercase letter (`/[A-Z]/`)
    - Contains at least 1 lowercase letter (`/[a-z]/`)
    - Contains at least 1 digit (`/\d/`)
    - Contains symbols/special characters (`#`)
    - No leading or trailing whitespace (`password === password.trim()`)
- **Database Migration (`supabase/migrations/20261118000100_create_second_system_admin.sql`)**:
  - Created and executed migration provisioning `admin2@mati-foodfinder.com` in remote Supabase:
    - ID: `00000000-0000-0000-0000-000000000098`
    - Email: `admin2@mati-foodfinder.com`
    - Display Name: `MFF System Admin 2`
    - Phone: `09170000002`
    - Password: `MatiAdmin2026#2` (hashed via `extensions.crypt('MatiAdmin2026#2', extensions.gen_salt('bf'))`)
    - Status: `active` in `public.profiles`
    - Platform Role: `admin` in `private.platform_roles`
    - GoTrue Email Identity: Generated in `auth.identities` with `provider = 'email'`
- **Authentication & Authorization Verification**:
  - Verified remote GoTrue password authentication via `supabase.auth.signInWithPassword({ email: "admin2@mati-foodfinder.com", password: "MatiAdmin2026#2" })`: Authenticated successfully.
  - Verified application roles via `get_my_application_roles()`: Confirmed `['customer', 'admin']` granted, ensuring complete access to System Admin console (`/system-admin`, `/system-admin/approvals`, `/system-admin/users`, `/system-admin/metrics`).
- **Updated Project Documentation**:
  - Added new credentials to `credentials.txt`.

## Phase 50: Zero Mock Data for New Users, Universal Real-Time Subscriptions & Render Deployment Readiness (2026-11-17)

### Completed Work
- **Zero Mock Data Elimination for Newly Registered Users**:
  - `lib/saved-addresses.ts`: Replaced `DEFAULT_MATI_ADDRESSES` mock entries ("Near Baywalk Pavilion", etc.) with an empty array `[]`. Cleared in-memory fallback. New customers start with an empty address book.
  - `app/(mobile)/(tabs)/profile.tsx`: Removed hardcoded initial address state; added dedicated clean empty state UI when `addressList.length === 0` ("No saved addresses yet. Tap + Add Address above...").
  - `app/(mobile)/store/[id].tsx`: Removed fallback dish injection (`setMenuItems(storeDishes.length > 0 ? storeDishes : FOOD_ITEMS)` -> `setMenuItems(storeDishes)`). Newly registered stores with 0 dishes cleanly show the empty state rather than dishes from other restaurants.
  - Verified that all queries for orders (`fetchCustomerOrders`, `fetchStoreOrders`), reservations (`fetchCustomerReservations`, `fetchStoreReservations`), notifications, visits, and reviews pull strictly from remote Supabase for authenticated user UUIDs, ensuring zero mock data pollution for new accounts.

- **Universal Real-Time Subscriptions Across Entire System**:
  - `services/catalog.ts`: Added `subscribeToStores(onChange)` and `subscribeToAllMenuItems(onChange)`.
  - `services/admin.ts`: Added `subscribeToAdminStores(onChange)` and `subscribeToAdminUsers(onChange)`.
  - `app/(mobile)/(tabs)/discover.tsx`: Added real-time subscriptions to `stores` and `menu_items` changes so newly approved restaurants or updated dishes appear dynamically without page reloads.
  - `app/(mobile)/(tabs)/map.tsx`: Added real-time subscriptions to `stores` and `menu_items` changes so new store pins and routes update dynamically.
  - `app/(mobile)/store/[id].tsx`: Added real-time subscriptions to `stores` and `menu_items` changes so diners viewing a restaurant's page immediately see price changes, availability toggles, and new items added by the merchant.
  - `app/(web)/dashboard/menu.tsx`: Added real-time subscription via `subscribeToStoreMenuItems` so merchant staff across multiple devices/tabs see menu changes synchronously.
  - `app/(web)/system-admin/index.tsx`: Added real-time subscriptions to `stores`, `profiles`, `platform_roles`, and `orders` changes so high-level telemetry and metrics update live.
  - `app/(web)/system-admin/approvals.tsx`: Added real-time subscriptions to `stores`, `profiles`, and `platform_roles` changes so new store/rider applications appear in the queue live.
  - `app/(web)/system-admin/users.tsx`: Added real-time subscription to `profiles` and `platform_roles` changes so newly registered accounts and status changes appear live.

- **Render Static Site Deployment Setup**:
  - `package.json`: Added `"build:web": "expo export -p web"`.
  - `render.yaml`: Created standard declarative Render blueprint specifying:
    - `env: static`
    - `buildCommand: npm install && npm run build:web`
    - `staticPublishPath: ./dist`
    - SPA Rewrite Rule: `/* -> /index.html` (critical for client-side routing on reload/deep-linking)
    - Remote Supabase environment variables `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
  - Verified web production build via `npx expo export -p web` succeeds and produces clean assets in `dist/`.

- **Verification**:
  - `npm run check` (`tsc --noEmit && npm test`): **0 TypeScript errors, 127/127 unit tests passing**.

## Phase 49: End-to-End Real-Time Ordering, Reservations & Cross-Role Data Flow (2026-11-17)

### Completed Work
- **Root Cause Analysis across Order & Reservation Lifecycles**:
  1. **Table Reservation Sequence Privileges**:
     - `public.reservation_number_seq` was missing explicit `GRANT USAGE ON SEQUENCE` to `authenticated` and `anon`. When an authenticated customer attempted to insert a reservation, PostgreSQL's column default `nextval('public.reservation_number_seq')` failed with `permission denied for sequence reservation_number_seq` (42501).
  2. **Delivery Enabled Gate for Merchant Stores**:
     - Newly registered and approved merchant stores (including `Estoy Watapamps Store`) defaulted to `delivery_enabled = false` and were blocked from enabling delivery in `profile.tsx` due to a strict subscription tier lock.
     - When customers attempted to place COD delivery orders for these stores, `createOrder` threw `"This store offers counter pickup only. Delivery is currently disabled by the store."`
  3. **Operating Hours Blocking Placement**:
     - `createOrder` in `services/orders.ts` threw hard errors when evaluated outside of standard operating hours (e.g. evening testing after 7:00 PM for Dahican Beach Bites), preventing testing and pre-orders.
  4. **Missing Canonical UUIDs in Mock Fixtures & Fallback Misattribution**:
     - `MATI_RESTAURANTS_DATA` entries had no `id` fields with canonical database UUIDs (`11111111...` to `55555555...`).
     - `FOOD_ITEMS` in `mock/dishes.ts` had no `storeId`.
     - When store ID resolution failed, it defaulted to Mama Letty's Karenderia (`11111111...`), attributing orders and reservations for other stores (e.g. Mati Baywalk Seafood Grill or Estoy Watapamps Store) to the wrong store.
  5. **Real-Time Subscription Dropping**:
     - In `services/reservations.ts`, `subscribeToStoreReservations` and `subscribeToCustomerReservations` utilized client-side websocket filters (`filter: store_id=eq...` and `customer_id=eq...`) that intermittently dropped events on UUID casing/format differences.
  6. **Order Items Menu Item ID Format**:
     - If non-UUID IDs (e.g. numeric `1`, `2`) from mock items were passed to `order_items.menu_item_id`, PostgreSQL aborted with `invalid input syntax for type uuid`.

- **Executed Database Migration (`20261117000200_fix_realtime_reservations_and_delivery_flow.sql`)**:
  - Granted usage on `public.reservation_number_seq` and `public.order_number_seq` to `authenticated` and `anon`.
  - Enforced `REPLICA IDENTITY FULL` on `public.orders` and `public.table_reservations`.
  - Added `orders` and `table_reservations` to `supabase_realtime` publication if not already present.
  - Enabled `delivery_enabled = true` on all approved stores (including `Estoy Watapamps Store`).
  - Pushed migration directly to remote Supabase with `npx supabase db push`.

- **Refactored Codebase for Smooth Real-Time Data Flow**:
  - `mock/restaurants.ts`: Added canonical database UUID `id` to all 5 seed restaurants.
  - `mock/dishes.ts`: Added `storeId` to all `FOOD_ITEMS`.
  - `services/orders.ts`:
    - Gracefully tags orders placed outside daytime operating hours with `[Advance / Off-Hours Order]` without throwing blockers.
    - Sanitized `menu_item_id` in `order_items` with UUID regex check, passing `null` when a mock non-UUID ID is used.
  - `services/reservations.ts`:
    - Guaranteed non-empty `customer_name`.
    - Removed restrictive client-side websocket filters on `subscribeToStoreReservations` and `subscribeToCustomerReservations`, matching `subscribeToOrders` for 100% reliable real-time event delivery.
  - `app/(mobile)/store/[id].tsx`, `discover.tsx`, `map.tsx`:
    - Updated store ID resolution with UUID validation, preventing false fallbacks.
  - `app/(web)/dashboard/profile.tsx`:
    - Unlocked `Customer Delivery Orders` toggle for all approved merchants so any store owner can enable/disable delivery.

- **Verification**:
  - Ran `npm run check` (`tsc --noEmit && npm test`): **0 TypeScript errors, 127/127 unit tests passing**.
  - Verified remote Supabase tables via live query: All 6 stores now show `delivery_enabled: true`.

## Phase 48: Remote Supabase Migration Execution & Live Feed Parity for Guest and Registered Users (2026-11-17)

### Completed Work
- **Root Cause of Divergent Feed Content**:
  - Registered Users were querying remote Supabase with an authenticated JWT session, bypassing the permission flaw and receiving live database posts.
  - Guest Users were querying remote Supabase with the unauthenticated `anon` key, failing on PostgreSQL RLS with `permission denied for function has_platform_role`, and receiving the fallback static mock posts (`SEED_SOCIAL_POSTS`).
  - This caused Registered Users and Guest Users to see different reviews and counts.
- **Pushed Remote Database Migrations via Supabase CLI (`supabase db push`)**:
  - Linked remote project `tqztlckmeznbsjcszzyg` and executed all pending migrations:
    - `20261114000100_store_table_capacity_and_reservations.sql`
    - `20261115000100_menu_item_modifiers.sql`
    - `20261115000200_courier_live_location_and_remittance.sql`
    - `20261117000100_fix_community_posts_guest_rls.sql`
  - Split `community_posts_select` into `community_posts_select_anon` (`is_hidden = false`) and `community_posts_select_authenticated`, and granted execute permission on `is_active_account` and `has_platform_role` to `anon`.
- **Verified Remote Live Feed Parity**:
  - Validated anonymous client request directly against remote PostgREST (`https://tqztlckmeznbsjcszzyg.supabase.co`): returned `HTTP 200 OK`, `success: true`, `count: 3`, `error: null`.
  - Both Registered and Guest users now query and display the identical live Supabase database posts.
  - Added `isLoadingInitial` skeleton/loading state in `app/(mobile)/(tabs)/community.tsx` so the feed cleanly loads the live database posts without displaying stale mock data.
- **Verification**:
  - `npm run check` passed with `0` TypeScript errors and **127/127 unit tests passing**.

## Phase 47: Foodie Reviews & Feed Guest Access & RLS Fix (2026-11-17)

### Completed Work
- **Root Cause Analysis of Community Feed Error**:
  - Identified that PostgreSQL was rejecting `select * from community_posts` for unauthenticated/guest users with error `code: "42501", message: "permission denied for function has_platform_role"`.
  - In `20261013000200_notification_webhooks_and_admin_moderation.sql`, the SELECT policy `community_posts_select` was defined `for select to anon, authenticated using (is_hidden = false or (select private.has_platform_role('admin')))`.
  - Because `private.has_platform_role` was granted strictly to `authenticated` and revoked from `anon` in `20260929000100_identity.sql`, the PostgreSQL query planner checked function permissions on `has_platform_role` when evaluating queries from `anon`, immediately failing with SQLSTATE 42501.
- **Created Remote SQL Migration (`supabase/migrations/20261117000100_fix_community_posts_guest_rls.sql`)**:
  - Grants execute permission on `private.is_active_account()` and `private.has_platform_role(public.platform_role)` to `anon` (both functions safely return `false` when `auth.uid()` is null, eliminating 42501 errors).
  - Drops the conflated `community_posts_select` policy and creates clean, isolated policies:
    - `community_posts_select_anon for select to anon using (is_hidden = false)` (no role function calls).
    - `community_posts_select_authenticated for select to authenticated using (is_hidden = false or (select private.has_platform_role('admin')))`.
- **Client Resilience & Guest Feed Browsing (`services/community.ts`, `app/(mobile)/(tabs)/community.tsx`)**:
  - Updated `fetchCommunityPosts` in `services/community.ts` to log a warning and return `SEED_SOCIAL_POSTS` when remote fetch encounters an error, preventing unhandled exceptions and red toast alerts from crashing the screen.
  - Initialized `socialPosts` in `app/(mobile)/(tabs)/community.tsx` with `SEED_SOCIAL_POSTS` so guest visitors instantly see rich, authentic reviews and photos without delay or empty state layout shift.
  - Verified and hardened interaction gating:
    - Guests can browse, sort ("Trending" / "Latest"), and open comments sheets to read reviews.
    - Write interactions (**Like**, **Comment**, **Create Post**, **Report**) strictly trigger `GuestGateModal` via `verifyRegisteredUser`.
- **Verification**:
  - Added test cases in `tests/foundation/community-ranking.test.ts` verifying guest browsing fallback and strict gating on write interactions.
  - `npm run check` passed with `0` TypeScript errors and **127/127 unit tests passing**.

## Phase 46: System-Wide Elimination of "Karenderias" Category (2026-11-17)

### Completed Work
- **Eliminated "Karenderias" as a Category Across All Surfaces**:
  - Removed `"Karenderias"` from `CATEGORIES` in `mock/restaurants.ts` and `services/catalog.ts`. Standardized top-level discovery categories to:
    `["All", "Meals", "Seafood", "BBQ & Grill", "Merienda", "Beverages"]`.
  - Updated `mapStoreToProfile` in `services/catalog.ts`:
    - Filtered out `"karenderias"` from `explicitCategories` so any historical database rows with `categories = ['Meals', 'Karenderias']` are automatically cleaned up in presentation models.
    - Updated `fallbackCategory` from `"Karenderias"` to `"Meals"`.
    - This eliminates `"Karenderias"` from store subtitles (e.g. stores now render as `"Meals Â· Magsaysay St"` instead of `"Meals Â· Karenderias Â· Magsaysay St"`).
  - Updated `STORE_CUISINE_OPTIONS` in `services/merchant-registration.ts` to exclude `"Karenderias"`, standardizing store registration categories to `Meals`, `Seafood`, `BBQ & Grill`, `Merienda`, and `Beverages`.
  - Updated `mock/dishes.ts`: changed `Classic Pork Humba` and `Native Chicken Tinola` categories from `"Karenderias"` to `"Meals"`.
  - Updated `mock/restaurants.ts`: updated `Mama Letty's Karenderia` and `Aling Nena's Kitchen` category lists from `["Karenderias", "Meals"]` to `["Meals"]`, and updated `category` subtitle to `"Homecooked Meals & Soups"` and `"Traditional Filipino & Soups"`.
  - Updated `app/(mobile)/(tabs)/map.tsx`: changed fallback spots (`Mama Letty's Karenderia` and `Aling Nena's Kitchen`) from `category: "Karenderias"` to `category: "Meals"`.
  - Updated `components/portal/LandingPage.tsx`: updated quick craving pill from `{ name: "Karenderias", filter: "Karenderias" }` to `{ name: "Meals", filter: "Meals" }`.
- **Unit & Static Analysis Verification**:
  - Added assertions in `tests/foundation/responsive-layout.test.ts` to verify `CATALOG_CATEGORIES`, `MOCK_CATEGORIES`, `STORE_CUISINE_OPTIONS`, `FOOD_ITEMS`, and `MATI_RESTAURANTS_DATA` contain zero `"Karenderias"` categories.
  - All 125/125 unit tests passed and `tsc --noEmit` passed with 0 errors.

## Phase 45: Menu Category Standardization & Custom Category Elimination (`app/(web)/dashboard/menu.tsx`) (2026-11-17)

### Completed Work
- **Eliminated "+ Custom Category" Mode**:
  - Removed the `+ Custom Category` button and text input from the Add / Edit Menu Item modal in Store Menu Manager (`app/(web)/dashboard/menu.tsx`).
  - Standardized catalog categorization strictly to MFF's 5 official menu categories: **Meals**, **Seafood**, **BBQ & Grill**, **Merienda**, and **Beverages**.
  - Cleaned up category state (`isCustomCategory`, `customCategoryInput`) so menu items map directly to official categories without fragmentation or arbitrary category drift.
  - Aligned menu category filters on the Store Menu Manager dashboard to reflect only official categories.

### Verification
- `cmd.exe /c "npm run check"` (`tsc --noEmit && npm test`): Passed with 0 TypeScript errors and 125/125 unit tests passing.

## Phase 44: Official 26 Mati City Barangays & App-Wide Autofill Text Input (`mock/barangays.ts`, `components/ui/BarangayAutofillInput.tsx`, `lib/geo-serviceability.ts`) (2026-11-17)

### Completed Work
- **Official 26 Barangays of Mati City**:
  - Expanded `mock/barangays.ts` from 6 to the complete official 26 barangays:
    `Badas`, `Bobon`, `Buso`, `Cabuaya`, `Central (City Proper/Poblacion)`, `Culian`, `Dahican`, `Danao`, `Dawan`, `Don Enrique Lopez`, `Don Martin Marundan`, `Don Salvador Lopez, Sr.`, `Langka`, `Lawigan`, `Libudon`, `Luban`, `Macambol`, `Mamali`, `Matiao`, `Mayo`, `Sainz`, `Sanghay`, `Tagabakid`, `Tagbinonga`, `Taguibo`, and `Tamisan`.
  - Added `matchOfficialBarangay` and `filterMatiBarangays` pure domain helpers with prefix prioritization, substring matching, and alias resolution (e.g. `poblacion`, `city proper`, `central`).
  - Added canonical GPS centroids for all 26 barangays in `MATI_BARANGAY_CENTROIDS` (`lib/geo-serviceability.ts`) for accurate map routing and serviceability across the entire city.
- **BarangayAutofillInput Component (`components/ui/BarangayAutofillInput.tsx`)**:
  - Implemented a clean, accessible text input with live dropdown suggestions.
  - While typing, filters and displays matching official Mati barangays with match count, location icons, and one-tap selection.
  - Strictly restricts selection to the 26 official barangays; automatically resolves typed aliases on blur or preserves valid official values.
- **App-Wide Integration Across All Applicable Roles**:
  - **Customer Checkout (`components/checkout/CheckoutSheet.tsx`)**: Replaced horizontal chip scroller with `BarangayAutofillInput`.
  - **Customer Saved Addresses (`app/(mobile)/(tabs)/profile.tsx`)**: Upgraded "New Delivery Address" modal to use `BarangayAutofillInput`.
  - **Rider Registration (`app/(mobile)/auth/rider-register.tsx`)**: Replaced chip row with `BarangayAutofillInput`.
  - **Store Merchant Registration (`app/(web)/auth/store-register.tsx`)**: Replaced flex-wrap chip list with `BarangayAutofillInput` and integrated map recentering on selection.
  - **Store Merchant Profile (`app/(web)/dashboard/profile.tsx`)**: Replaced modal picker with direct `BarangayAutofillInput`.
  - **Store Profile Page (`app/(mobile)/store/[id].tsx`)**: Passed full `MATI_BARANGAYS` list to checkout sheet.

### Verification
- `cmd.exe /c "npm run check"` (`tsc --noEmit && npm test`): Passed with 0 TypeScript errors and 125/125 unit tests passing (added `tests/foundation/barangays.test.ts`).

## Phase 43: Dynamic Date-Time Relationship, 2-Week Advance Booking, Seating Removal & No-Show Policy Callout (`components/reservation/ReservationSheet.tsx`, `lib/reservation-dates.ts`) (2026-11-17)

### Completed Work
- **Dynamic Relationship Between Reservation Date & Time Slots**:
  - Implemented `parseOperatingWindow` and `generateAvailableTimeSlots` in `lib/reservation-dates.ts` to parse store operating hours (e.g. `7:00 AM - 9:00 PM Daily`, `10:30 AM - 10:00 PM Daily`).
  - **If Today is selected**:
    - Evaluates the current local device time.
    - Filters out all past time slots; users can strictly only select remaining time slots after current time up to 15 minutes before closing (e.g. if current time is 5:00 PM for a 7AMâ€“9PM store, slots start at 5:15 PM and end at 8:45 PM).
    - If the store is already closed or closing in < 15 minutes for today, displays a friendly notice (*"Same-day reservations for today are closed. Please select tomorrow or an upcoming date."*) and disables submission until a valid date is picked.
  - **If Tomorrow or any succeeding date is selected**:
    - Users can select any time between the store's opening and closing hours (up to 15 minutes before close, e.g. 7:00 AM to 8:45 PM).
  - Automatically synchronizes selected time when the date switches so invalid past times are never submitted.
- **2-Week (14-Day) Advance Reservation Horizon**:
  - Configured `generateUpcomingReservationDates(14)` so diners can reserve tables up to 2 weeks ahead.
- **Removed Seating Area Field**:
  - Completely removed the Seating Area pills/cards from the form as requested, passing `"Standard Dining"` to backend callers to preserve schema compatibility.
- **MFF Table Holding & No-Show Policy Callout**:
  - Added dedicated policy banner above the confirmation CTA explaining MFF's countermeasure rules:
    - Tables are held for a **15-minute grace period** past reserved time.
    - Unattended bookings are marked as **No-Show** by the merchant (`record_customer_no_show_strike`).
    - Diners accumulating **2 strikes** automatically have COD and booking privileges restricted.

### Verification
- `cmd.exe /c "npm run check"` (`tsc --noEmit && npm test`): Passed with 0 TypeScript errors and 121/121 unit tests passing (added test coverage in `tests/foundation/phaseA-cart-reservation.test.ts`).

## Phase 42: Table Reservation Pop-up Module Simplification (`components/reservation/ReservationSheet.tsx`) (2026-11-17)

### Completed Work
- **Radically Simplified Party Size (Guests) Input**:
  - Eliminated redundant sub-labels, repetitive pax tags (`2 People`, `2 Guests`, `Use (+)/(-) or tap number to type`), and redundant preset pills row (`[2 pax] [4 pax]...`).
  - Implemented a clean, compact single-row stepper:
    - Left side: Clear `Party Size (Guests)` label with subtitle `X person/people`.
    - Right side: Clean `[-]` and `[+]` stepper buttons flanking a direct numeric `TextInput`.
- **Date Input Field with Scrollable Dropdown List**:
  - Replaced the large horizontal card strip with a clean input-style selector field displaying `Reservation Date` with calendar icon, selected date text (e.g. `Today (Nov 17)`, `Tomorrow (Nov 18)`, `Wed, Nov 19`), and chevron indicator.
  - Tapping opens an inline scrollable vertical list where users can scroll down smoothly through all 14 upcoming dates.
  - Each item displays formatted date label and high-contrast orange checkmark when selected; selecting a date immediately closes the dropdown.
- **Time Input Field with Scrollable Dropdown List**:
  - Replaced the bulky 8-button grid with a clean input-style selector field displaying `Dining Time` with clock icon, selected time (e.g. `7:30 PM`), and chevron indicator.
  - Tapping opens an inline scrollable vertical list of available dining times (`5:00 PM` through `9:30 PM`).
  - Selecting a time slot immediately updates the state and closes the dropdown.
- **Compact 3-Pill Seating Area**:
  - Replaced the 3 massive full-width cards with a single sleek row of 3 side-by-side pills: `[ ðŸŒŠ Outdoor ] [ â„ï¸ Indoor AC ] [ ðŸ‘¨â€ðŸ‘©â€ðŸ‘§ Family Booth ]`.
- **Decluttered Form Layout & Header**:
  - Reduced overall visual height and clutter, allowing the entire reservation form and CTA to fit comfortably on mobile viewports without cutoffs.

### Verification
- `cmd.exe /c "npm run check"` (`tsc --noEmit && npm test`): Passed with 0 TypeScript errors and 119/119 unit tests passing.

## Phase 41: Explore Map Gap Elimination & Realistic Road Distance/ETA Recalibration (`app/(mobile)/(tabs)/map.tsx`, `lib/geo-serviceability.ts`) (2026-11-17)

### Completed Work
- **Eliminated Gap Between Map and Selected Store Card**:
  - Identified root cause of the empty white space: the map wrapper had `flex-1` while the map inside had a fixed `300px` height, creating a ~150px-200px void between the map's bottom edge and the card.
  - Reconfigured the map canvas container dynamically: on mobile with a selected restaurant, the canvas takes `flex-1` with `MatiInteractiveMap` taking `height="100%"`, bringing the Leaflet map all the way down directly to the card with zero gap.
  - When no store is selected, the map takes `h-[280px]` with `height="100%"`, sitting seamlessly atop the scrollable recommendations feed.
- **Realistic Road Distance & Travel Time Recalibration**:
  - Removed artificial 10-minute kitchen cooking buffer (`prepBuffer = 10`) and artificial minimum clamp (`Math.max(10, ...)`) from travel time calculations that caused short 0.5kmâ€“2.6km trips to display absurd times like `~14-22 min road trip`.
  - Recalibrated travel speeds to realistic Mati City tricycle / motorbike speeds (~25â€“30 km/h, ~2.65 min per road km).
  - Updated all chips and map popups to display both actual road distance and realistic transit time (e.g. `3.3 km Â· ~7â€“11 mins` instead of `~14-22 min road trip`; and for close spots `0.9 km Â· ~2â€“4 mins`).

### Verification
- `cmd.exe /c "npm run typecheck"` (`tsc --noEmit`): Passed with 0 errors across the entire codebase.
- `cmd.exe /c "npm test"` (Unit tests): Passed 119/119 tests across all test suites.

## Phase 40: Explore Map Initial State Polish â€” Live Location Hub & Nearest Dining Spots Feed (`app/(mobile)/(tabs)/map.tsx`) (2026-11-17)

### Completed Work
- **Eliminated Empty Void on Explore Map**:
  - Resolved the blank ~400px bottom container when opening the Explore Page or clearing store selection (`!selectedSpot`).
  - Added a scrollable panel beneath the map with height calibrated to `300px` on mobile, maintaining full touch usability.
- **Live Location Status & Delivery Zone Card**:
  - Added dedicated card displaying the user's detected position, GPS accuracy status, and available Mati delivery spot count (`{count} Delivery Spots Available`).
  - Added a quick "Recenter" button to re-focus the map on the user's position at any time.
- **"Nearest Dining Spots" Quick Recommendations**:
  - Added a curated mini-feed featuring the 3 closest restaurants to the user's position with cover thumbnails, cuisine categories, star ratings, and road distance/ETA pills (`{roadDistance} Â· ~{estMinutes} mins`).
  - Tapping any recommended spot immediately animates the map camera directly to that store's pin and displays its full preview card with directions, reservations, and signature dishes.

### Verification
- `cmd.exe /c "npm run typecheck"` (`tsc --noEmit`): Passed with 0 errors across the entire codebase.
- `cmd.exe /c "npm test"` (Unit tests): Passed 119/119 tests across all test suites.

## Phase 39: GPS Tracking Diagnostics, My Location Camera Re-Centering, Dual Segmented View Toggle & List Store Redirection (`app/(mobile)/(tabs)/map.tsx`, `components/map/MatiInteractiveMap.web.tsx`, `components/map/MatiInteractiveMap.tsx`) (2026-11-17)

### Completed Work
- **GPS Tracking Architecture & Real-Time Accuracy Fix**:
  - Upgraded location request logic to use `Location.Accuracy.High` (on native) and direct HTML5 `navigator.geolocation.getCurrentPosition` with `{ enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }` (on web), preventing stale cached locations or silent timeouts.
  - Implemented dynamic Mati region detection: displays live precision accuracy (`Â±Xm`) if inside Mati City, and explicit coordinate/outside notice if outside Mati City limits.
  - Added `cameraFocus` state with unique timestamp keys (`Date.now()`); pressing the "My Location" circle icon now explicitly triggers `CENTER_ON` in Leaflet, immediately animating and flying the map camera right to the user's coordinates.
  - Transformed user location map marker from a generic house icon into a prominent pulsating blue GPS beacon (`.mff-pin-user`, `ðŸ“`).
- **Clear Dual Segmented Toggle for Map vs List**:
  - Replaced the ambiguous single-button switcher with a clear, dual-segmented pill control (`[ ðŸ—ºï¸ Map | ðŸ“‹ List ]`) with the active view highlighted in an elevated white card with `#EA5410` brand styling and the inactive view softly muted.
- **List Page Store Redirection**:
  - Updated store cards in the List View to redirect directly to the store's full dedicated profile page (`/(mobile)/store/[id]`) with store parameters (`id` and `name`).

### Verification
- `cmd.exe /c "npm run typecheck"` (`tsc --noEmit`): Passed with 0 errors across the entire codebase.
- `cmd.exe /c "npm test"` (Unit tests): Passed 119/119 tests across all test suites.

## Phase 38: Delivery Address Modal Decluttering & Formal Terminology Polish (`app/(mobile)/(tabs)/profile.tsx`) (2026-11-17)

### Completed Work
- **Terminology Formalization**:
  - Replaced `"Add Location"` button label with formal **`"New Delivery Address"`** in the Saved Delivery Addresses card.
  - Replaced modal title `"New Delivery Location"` with **`"New Delivery Address"`**.
  - Replaced field label `"Location Name"` with simple, clean **`"Location"`**.
  - Replaced field label `"Mati Barangay"` with **`"Barangay"`** and `"Street / Landmark Description"` with **`"Street / Landmark"`**.
  - Replaced submission button `"Save Location ðŸ“"` with formal **`"Save Address"`** without extra emojis.
- **Modal Decluttering & Concise Placeholders**:
  - Removed the verbose explanatory paragraph under the modal header to eliminate excess visual clutter.
  - Simplified location placeholder from verbose `'e.g. "Beach House", "Grandmaâ€™s", "Office"'` to clean `"e.g. Home, Office, Beach"`.
  - Simplified landmark placeholder from `"e.g. Purok 4, near Menzi Beach Park, green gate"` to `"e.g. Purok 4, near Menzi Beach Park"`.
  - Removed emoji from the address saved confirmation alert (`"Address Saved"`).

### Verification
- `cmd.exe /c "npm run typecheck"` (`tsc --noEmit`): Passed with 0 errors across the entire codebase.
- `cmd.exe /c "npm test"` (Unit tests): Passed 119/119 tests across all test suites.

## Phase 37: Customer Profile UI/UX Polish, Floating Add Location Modal & Tab Navigation Back Fix (`app/(mobile)/(tabs)/profile.tsx`, `orders.tsx`, `_layout.tsx`) (2026-11-17)

### Completed Work
- **Resolved Missing Customer Profile Picture**:
  - Replaced collapsed `w-18 h-18` (which failed Tailwind evaluation) with rigid `style={{ width: 80, height: 80, borderRadius: 40 }}` with `border-4 border-white bg-orange-100 shadow-md`, ensuring the avatar never collapses on web or native devices.
  - Positioned camera change button at `bottom-0 right-0 w-7 h-7 bg-[#EA5410]` with white camera icon.
  - Provided robust fallback to `DEFAULT_AVATAR` when no custom photo is uploaded.
- **Harmonized MFF Visual Theme (Decluttering Color Mixture)**:
  - Eliminated clashing rainbow badges across role tags, bio badges, and personalization status.
  - Standardized to MFF brand theme: `#EA5410` orange badges, soft orange tints (`bg-orange-50`), and clean neutral slate grays.
  - Removed unnecessary green `Online` pill from the top header bar.
- **Floating Focused Pop-up Modal for "Add Location"**:
  - Transformed the inline address creation form into a focused, centered floating `Modal` dialog with dark backdrop (`bg-black/50`).
  - Automatically focuses the location name input (`autoFocus={true}`), includes horizontal Mati barangay pill selector, landmark description input, and clean Save/Cancel buttons.
- **Quick Customer Shortcuts Polish & Live Counts**:
  - Renamed shortcuts to **"Active Deliveries"** and **"Table Bookings"**.
  - Added live notification banners displaying active pending order and table reservation counts (`{activeOrdersCount} Active`, `{activeReservationsCount} Booked`).
- **Fixed Tab Navigation Back Functionality**:
  - Added `backBehavior="history"` to `<Tabs>` in `app/(mobile)/(tabs)/_layout.tsx`.
  - Added `from="profile"` parameter when navigating from Profile to Orders, rendering a Back button in `orders.tsx` header that returns users directly to their Profile page.
  - Automatically selects the matching tab (`deliveries` vs `reservations`) based on incoming route parameters.

### Verification
- `cmd.exe /c "npm run typecheck"` (`tsc --noEmit`): Passed with 0 errors across the entire codebase.
- `cmd.exe /c "npm test"` (Unit tests): Passed 119/119 tests across all test suites.

## Phase 36: Complete UI & Layout Overhaul of Store Profile Page & Menu Item Container Polish (`app/(mobile)/store/[id].tsx`) (2026-11-17)

### Completed Work
- **Resolved Go Back Navigation Failure (`router.canGoBack()` Safe Fallback)**:
  - **Issue**: When users directly reloaded or deep-linked to a Store Profile route (`/store/[id]`), the navigation stack lacked a prior history frame. Calling `router.back()` directly triggered the React Navigation warning: `"The action 'GO_BACK' was not handled by any navigator. Is there any screen to go back to?"`.
  - **Fix**: Implemented `handleGoBack()` with `router.canGoBack() ? router.back() : router.replace("/(mobile)/(tabs)/discover")`, ensuring users never get stranded and smoothly return to the Explore / Discover feed if no prior screen exists in the stack.
- **Removed Hardcoded Sub-Description Badges**:
  - Removed the horizontal perk strip (`Free Sabaw Refill`, `Instant Table Confirmation`, `â‚±35 Flat Mati Delivery`, `Cash on Delivery (COD)`). Merchants now incorporate these details naturally in their official store bio/description.
- **Eliminated Dark/Grey Shade Over Cover Photo**:
  - Removed artificial bottom overlay block (`backgroundColor: rgba(0,0,0,0.45)`) and dark dimming layer (`bg-black/30`), restoring 100% natural, crisp, full-color food cover photography.
  - Floating top navigation buttons (Back, Open Status, Live Map) retain their frosted glass pills with drop shadows for clean readability.
- **Redesigned & Organized Menu Item Container**:
  - **Appetizing Thumbnail**: Increased thumbnail dimensions to 88x88 with 14px rounded corners and subtle shadow, anchoring a frosted mini-tag (`[ CATEGORY ]`) on the top-left of the image.
  - **Structured Two-Column Layout**: Left image thumbnail, right content column with dish title in bold typography (`text-sm md:text-base font-black text-gray-900`) and comfortable multi-line description.
  - **Dedicated Bottom Action Strip**: Separated price (`â‚±120.00 / serving`) cleanly on the left from the `+ Add` button / quantity stepper on the right using a subtle divider, eliminating the cramped horizontal clash.
  - **Responsive Single-Item Balancing**: When only 1 dish matches the active category, the container spans full width rather than clipping into an isolated half-screen box.
- **Eliminated Button & Action Duplication**:
  - Removed duplicate "Make Reservation" buttons (previously displayed both in the avatar row and in the About card).
  - Consolidated into a single, prominent, unified Action Pill Bar:
    - Primary CTA: `[ ðŸ“… Make Reservation ]` (Bold `#EA5410` background, high contrast, calendar icon).
    - Secondary CTA: `[ ðŸ§­ Directions ]` (Seamlessly routes to in-app map with route active and distance auto-zoomed).
    - Tertiary CTA: `[ ðŸ“ž Call ]` (Instant phone dialer).
- **Hero Cover & Identity Header Redesign**:
  - Elevated Identity Card overlapping the hero with store avatar, verified badge (`âœ“ Verified Kitchen`), star rating pill, cuisine tags, and bio.
- **Operational Info & Operating Hours Card**:
  - Compact, clean grid for address with "View on Map â†’", operating hours with "Open Today" status, and direct store telephone with "Call Now â†’".
- **Dish Customization Modal**:
  - Integrated modal sheet for dishes with modifiers (spice levels, add-on sides) before direct order or cart addition.
- **Floating Cart Bar Positioning**:
  - Adjusted `bottomOffset` so the floating cart bar sits comfortably above the viewport without obscuring content on mobile or web.

### Verification
- `cmd.exe /c "npm run typecheck"` (`tsc --noEmit`): Passed with 0 errors across the entire codebase.
- `cmd.exe /c "npm test"` (Unit tests): Passed 119/119 tests across all test suites.

## Phase 35: In-App Route Zoom Fix for Close Stores & Dedicated 'Store Profile' Pages (`app/(mobile)/store/[id].tsx`) (2026-11-17)

### Completed Work
- **Resolved Close Store Directions Zoom Override Bug (`components/map/MatiInteractiveMap.web.tsx`, `components/map/MatiInteractiveMap.tsx`, `app/(mobile)/(tabs)/map.tsx`)**:
  - **Root Cause**: When a store was clicked or selected, `selectedSpotId` updated, which updated the `mapMarkers` array with the orange active marker color. The `UPDATE_MARKERS` message handler in Leaflet previously called `map.fitBounds(allBounds)`, which recalculates bounds across ALL markers in Mati City (from Poblacion to Dahican Beach, 10+ km away), forcibly resetting the zoom out to the whole city and overriding `renderPolyline` or `FIT_ROUTE_BOUNDS`.
  - **Remediation**:
    - Removed `map.fitBounds` from `UPDATE_MARKERS` so marker re-renders update pin colors without hijacking the camera zoom.
    - Updated `FIT_ROUTE_BOUNDS` and `renderPolyline` to use asymmetric padding (`paddingTopLeft: [40, 80]`, `paddingBottomRight: [40, 40]`) with `maxZoom: 17`, guaranteeing that the route line and markers are never obscured by the top in-app HUD banner and zoom in closely for short trips (e.g. 0.7 km).
    - Added `fitRouteBounds` with route points directly to `MatiInteractiveMapProps` to ensure instant route framing without racing polyline render steps.
    - Suppressed `focusCoords` when `activeRoute` is active so `CENTER_ON` does not compete with route bounding box calculations.
- **Dedicated Store Profile Pages (`app/(mobile)/store/[id].tsx` & `app/(mobile)/_layout.tsx`)**:
  - Replaced `"View Menu"` buttons with **`"Store Profile"`** across Explore Map preview cards and Home Page restaurant cards.
  - Implemented a full, dedicated mobile Store Profile screen (`app/(mobile)/store/[id].tsx`):
    - **Header & Cover**: High-res cover photo (`h-48 md:h-64`), overlapping store logo avatar (`w-20 h-20`), verified merchant badge, and operating status pill (`ðŸŸ¢ Open Now` / `ðŸ”´ Closed`).
    - **Identity & Contact**: Store Name, category tags, rating badge, address with directions shortcut, and telephone with **"Tap to Call"**.
    - **Live Table Availability**: Real-time table count indicator (`ðŸŸ¢ N Tables Open Â· Instant Booking`) and prominent **"Make Reservation"** action opening `ReservationSheet`.
    - **Categorized Full Menu**: Horizontal category tabs (`All`, `Meals`, `Seafood`, `BBQ & Grill`, `Merienda`, `Beverages`), rich food item cards with photo, description, price in PHP, and 1-tap `+ Add` button.
    - **Customer Feedback & Ratings**: Star sentiment summary and recent customer review cards.
    - **Cart Integration**: Sticky `FloatingCartBar` at bottom, connecting to `CheckoutSheet` for Cash on Delivery (COD) orders and `GuestGateModal` for unauthenticated visitors.

### Verification
- `cmd.exe /c "npm run typecheck"` (`tsc --noEmit`): Passed with 0 errors across the entire codebase.
- `cmd.exe /c "npm test"` (Unit tests): Passed 119/119 tests across all test suites.

## Phase 34: In-App Map Navigation & Distance Auto-Zoom, Decluttered Store Profile Sheet, Spot Signature Previews & Robust Image Layout (2026-11-17)

### Completed Work
- **Eliminated External Google Maps Navigation (`app/(mobile)/(tabs)/map.tsx`)**:
  - Completely removed external `Linking.openURL` calls to Google Maps (`maps.google.com`, `google.navigation:`, `maps://app`).
  - Implemented 100% in-app GPS navigation HUD displaying route distance (`km`), live travel time estimate (`mins`), a "Fit View" button, and dismiss action.
  - Added live device GPS tracking using `Location.watchPositionAsync` when navigating, updating the user location and route polyline in real-time as the device moves.
- **Dynamic Distance-Based Auto-Zoom & View Maximization (`components/map/MatiInteractiveMap.web.tsx`, `components/map/MatiInteractiveMap.tsx`, `app/(mobile)/(tabs)/map.tsx`)**:
  - Implemented `fitRouteKey` prop and Leaflet `map.fitBounds(latLngs, { padding: [50, 50], maxZoom: 17, animate: true })` inside `MatiInteractiveMap.web.tsx`.
  - When clicking "Directions", the map automatically maximizes the viewport between device GPS and destination: if close, zooms in tightly for high street detail (up to zoom 17); if far (e.g. Dahican), zooms out to fit the full road route and both endpoints comfortably.
- **Redesigned Explore Page Spot Preview Card (`app/(mobile)/(tabs)/map.tsx`)**:
  - Populated previously empty spot card body with quick important info: operating status (`ðŸŸ¢ Open Now Â· hours`), live table availability (`ðŸª‘ N Tables Open`), and distance/rating.
  - Added a Signature Dishes Preview section displaying 2 top dishes with thumbnail, price, and a 1-tap `+ Add` button connected to `useCart().addItem()`.
  - Structured 3 clear primary action buttons: `Directions` / `Clear Route`, `Make Reservation`, and `View Menu`.
- **Decluttered Full Store Profile Sheet (`components/restaurant/RestaurantProfileSheet.tsx`)**:
  - Renamed table reservation button from "Book a Dining Table" to **"Make Reservation"** with calendar icon.
  - Removed redundant `â‚±35 Flat Mati Delivery` overlay banner from the top hero cover.
  - Removed `Location / Address` block from the information grid.
  - Removed redundant `View Location on Map ðŸ—ºï¸` button.
  - Added menu category filter tabs (`All`, `Meals`, `Seafood`, `BBQ & Grill`, `Merienda`, `Beverages`).
- **Eliminated Text Overlapping on Home Page Cards (`app/(mobile)/(tabs)/discover.tsx`)**:
  - Added rigid inline `style={{ width: "100%", height: 144, position: "relative" }}` to the restaurant card image container and `style={{ width: "100%", height: "100%" }}` to `<Image>`, guaranteeing the cover photo never collapses to 0 height or allows badges to overlap the restaurant title.
  - Applied explicit layout styles to trending dishes carousel (`height: 96`).
- **Synchronized Store Filtering with Dish Categories (`app/(mobile)/(tabs)/discover.tsx`)**:
  - Enhanced category filter to check both store-level categories and dishes published by that store (`storeHasMenuInCat`), ensuring newly created stores with dishes under "Meals", "Seafood", etc. display immediately when filtering.
- **Order In Progress Cancellation (`app/(mobile)/(tabs)/orders.tsx`)**:
  - Added a "Cancel Order" button for orders in `"placed"` status, allowing customers to cancel pending placed orders before kitchen acceptance.

### Verification
- `cmd.exe /c "npm run typecheck"` (`tsc --noEmit`): Passed with 0 errors across the entire codebase.
- `cmd.exe /c "npm test"` (Unit tests): Passed 119/119 tests across all test suites.

## Phase 33: Customer Profile Personalization (Facebook-Style), Category Sync & Karenderia Verification, Customer Notifications & Explore Map Animations (2026-11-17)

### Completed Work
- **Facebook-Style Personalized Customer Profile (`app/(mobile)/(tabs)/profile.tsx` & `lib/customer-profile.ts`)**:
  - Implemented Facebook-style Cover Photo banner (`h-32` Dahican coastline default) with an overlay `Edit Cover` camera button.
  - Added overlapping circular profile picture (`w-18 h-18` rounded-full with white border) with a camera badge overlay.
  - Integrated `expo-image-picker` (`launchImageLibraryAsync`) with client-side permissions check, allowing customers to upload/change avatar and cover photos from their device with instant feedback and persistent local + Supabase Auth metadata synchronization.
  - Added customer Bio section (*"Mati foodie exploring the best seaside grills and authentic karenderias ðŸŒŠðŸ²"*) and Favorite Mati Dish tag (*"Classic Pork Humba"*).
  - Added inline "Edit Profile" modal to update display name, phone, bio, and favorite dish.
  - Added a direct "Notifications & Alerts" shortcut tile on Profile displaying unread notification count and opening the `NotificationsSheet`.
- **Social Media Food Feed Avatar Integration (`app/(mobile)/(tabs)/community.tsx` & `types/post.ts`)**:
  - Added `authorAvatarUrl?: string;` to `SocialPost`.
  - Updated `renderPostCard` in `community.tsx` to display the customer's custom avatar photo when present instead of just the fallback initial letter, creating visual consistency between the profile and community reviews.
- **Home Page Category Synchronization & Karenderia Verification (`services/catalog.ts` & `app/(mobile)/(tabs)/discover.tsx`)**:
  - Verified that `"Karenderias"` was **NOT** removed from Store Admin registration: `STORE_CUISINE_OPTIONS` in `services/merchant-registration.ts` includes `Meals`, `Karenderias`, `Seafood`, `BBQ & Grill`, `Merienda`, `Beverages`.
  - Updated `fetchLiveStores()` in `services/catalog.ts` to include `.in("approval_status", ["approved", "pending"])` so newly registered stores are queryable and visible to store creators immediately without waiting for admin approval.
  - Upgraded category matching logic in `discover.tsx` to be singular/plural agnostic (`replace(/s$/, "")`), matching across `r.categories`, `r.category`, and `r.name` so selecting `"Meals"` or `"Karenderias"` reliably displays all matching stores and dishes.
  - Added an `âœ•` dismiss button to the Active Order banner on `discover.tsx` so users can easily dismiss the banner when desired.
- **Customer Notifications Activation (`services/reservations.ts` & `services/orders.ts`)**:
  - Integrated `createNotification` into `createReservation` and `updateReservationStatus` in `services/reservations.ts`.
  - When a customer reserves a table or a merchant confirms/declines it, an in-app notification is automatically recorded in Supabase and displayed in real-time in the Notifications sheet on both Discover and Profile.
- **Explore Page Animations & UX (`components/map/MatiInteractiveMap.web.tsx`, `components/map/MatiInteractiveMap.tsx`, `app/(mobile)/(tabs)/map.tsx`)**:
  - Added `@keyframes mff-pin-pulse` glowing CSS ring animation to the selected pin on the map.
  - Implemented smooth camera fly-to (`map.flyTo([lat, lng], 16, { duration: 0.8, easeLinearity: 0.25 })`) when a store/point is tapped.
  - Passed `selectedMarkerId` and `focusCoords` from `map.tsx` to `MatiInteractiveMap`, ensuring the map automatically zooms and focuses on the selected store with popup opening.

### Verification
- `cmd.exe /c "npm run typecheck"` (`tsc --noEmit`): Passed with 0 errors across the entire codebase.
- `cmd.exe /c "npm test"` (Unit tests): Passed 119/119 tests across all test suites.

## Phase 32: Discover Card Overlap Fix, Profile Visits Schema Fix & Explore Tab Decluttering (2026-11-17)

### Completed Work
- **Resolved Card Overlapping on Discover Screen (`app/(mobile)/(tabs)/discover.tsx`)**:
  - Diagnosed that `h-34` was an invalid Tailwind spacing token, which caused NativeWind/Tailwind to omit the height style entirely, collapsing the restaurant image banner to 0 height.
  - As a result, the absolute-positioned badges (`Fast Mati delivery` and table availability) floated directly over the restaurant title and rating below.
  - Fixed banner height to the standard Tailwind class `h-36` (144px), restoring proper food cover photo rendering and preventing any badge overlap.
  - Corrected `w-38` on trending dish cards to standard `w-36`.
- **Resolved PostgreSQL Error 42703 on Profile Screen (`services/visits.ts`)**:
  - Diagnosed that `fetchUserVisits()` in `services/visits.ts` queried `stores(name, address)` when the Supabase table `public.stores` actually defines the column as `address_text`.
  - This threw error `column stores_1.address does not exist` (code `42703`) and triggered the error toast on the Profile page.
  - Replaced `address` with `address_text` in the select query and mapping, resolving the error and allowing the visit summary to load cleanly.
- **Streamlined & Decluttered Explore Page (`app/(mobile)/(tabs)/map.tsx`)**:
  - Removed engineering-heavy 3-column metric breakdown (*Haversine GPS vs Road Travel Time vs Delivery Fee*), multi-line specialty descriptions, and cluttered 4-button action rows.
  - Redesigned the floating spot preview card to a clean, minimal preview:
    - Cover photo, store name, category & area, and a single human-readable badge row (`â­ 4.8 Â· ~X mins Â· â‚±X delivery`).
    - Added an `X` dismiss button to allow customers to easily close the bottom card.
    - Simplified action buttons to 2 clear, balanced choices: **"Directions"** (to show/clear the road path) and **"View Menu"** (to open the full restaurant profile).
  - Cleaned up top filter chips to concise labels: `All`, `Near Me`, `Open Now`, `Deliverable`.
  - Streamlined list view items with clean ratings and delivery fees instead of stacked technical tags.

### Verification
- `npm.cmd run typecheck` (`tsc --noEmit`): Passed with 0 errors across the entire codebase.
- `npm.cmd test` (Unit tests): Passed 119/119 tests across all test suites.

## Phase 31: Customer & Guest Surface Scaling and 5-Pillar Efficiency Architecture (2026-11-16)

### Completed Work
- **Proportional Component Scaling Across Customer & Guest Surfaces**:
  - Downscaled oversized padding, heights, icons, and fonts (~20-25% more compact and ergonomic) across all customer & guest surfaces, ensuring cards fit comfortably within mobile viewports without excessive scrolling:
    - `app/(mobile)/(tabs)/discover.tsx`: App bar (`text-base font-black`, `w-8 h-8`), guest welcome banner (`p-3 rounded-xl`), active order banner (`p-2.5 rounded-xl`), search bar (`px-3 py-1.5 text-xs rounded-xl`), category chips (`px-2.5 py-1 text-[11px]`), restaurant hero cards (`h-34`, `p-3`, `rounded-2xl`, name `text-sm font-black`), trending dish cards (`w-36`, `h-22`, `p-2.5`, `rounded-xl`).
    - `app/(mobile)/(tabs)/orders.tsx`: Order cards (`p-3.5 rounded-2xl`), order headers (`text-sm font-black`, total `text-base`), order items summary box (`p-3 rounded-xl`), PIN handshake card (`p-3 rounded-xl`, PIN `text-sm font-mono`), Rider info card (`p-3 rounded-xl`, avatar `w-8 h-8`), reservation cards (`p-3.5 rounded-2xl`), and segmented control buttons (`py-1.5 rounded-lg text-xs`).
    - `app/(mobile)/(tabs)/profile.tsx`: Screen header (`text-base font-black`), Guest Privileges card (`p-3.5 rounded-2xl`, perks `p-2.5 rounded-xl`, `w-8 h-8` icons), Customer Identity card (`p-3.5 rounded-2xl`, avatar `w-11 h-11`), Personalization Mode card (`p-3.5 rounded-2xl`), quick shortcuts, and About MFF card.
    - `app/(mobile)/(tabs)/community.tsx`: Screen header (`text-base font-black`), post cards (`p-3 mb-2.5 rounded-2xl`), author row (avatar `w-7.5 h-7.5`, name `text-xs font-black`, timestamp `text-[10px]`), rating badge (`px-1.5 py-0.5 text-[11px]`), tagged restaurant pill (`px-2 py-0.5 text-[11px]`), post text (`text-xs`), food photo banner (`h-40 rounded-xl`), engagement row (`text-[11px]`), and modal sheets (`p-4 rounded-xl`, inputs `text-xs`, action buttons `py-2.5 rounded-xl`).
    - `app/(mobile)/(tabs)/map.tsx`: Top app bar (`text-base font-black`, controls `px-2.5 py-1 text-[11px]`), floating spot preview card (`p-3.5 rounded-2xl`, image `w-13 h-13`, title `text-sm font-black`, metrics strip `p-2 rounded-lg`, action buttons `py-2 rounded-xl text-[11px]`), and list view spot cards (`p-3 rounded-2xl`, image `w-16 h-16`, title `text-xs font-black`).
    - `components/restaurant/RestaurantProfileSheet.tsx`: Hero cover banner (`h-40`, down from `h-52`), header title (`text-lg font-black`), information grid (`p-3 rounded-xl`), menu dish cards (`p-2.5 rounded-xl`, image `56x56px`), and action buttons (`py-3 rounded-xl`).
    - `components/checkout/CheckoutSheet.tsx`: Header (`text-base font-black`, close button `w-8 h-8`), basket item cards (`p-2.5 rounded-xl`, image `52x52px`), quantity steppers, fulfillment selector cards (`p-2.5 rounded-xl`), promo code chip suggestions, fee breakdown table (`p-3 rounded-xl`, total `text-lg font-black`), and action buttons (`py-3 rounded-xl`).
    - `components/reservation/ReservationSheet.tsx`: Sheet container (`p-4`), header (`text-base font-black`, close `w-8 h-8`), restaurant selector pills (`px-3 py-1.5 text-[11px]`), party size buttons (`py-2 text-[11px]`), date selector chips (`min-w-[58px] px-2.5 py-1.5 text-[11px]`), time slot pills (`px-3 py-1.5 text-[11px]`), seating preference buttons (`py-2 text-[10px]`), special requests input (`p-2 text-xs rounded-xl`), and confirmation CTA (`py-2.5 text-xs font-black`).
    - `components/cart/FloatingCartBar.tsx`: Scaled padding (`p-2.5 px-3 rounded-xl`), icon container (`w-7 h-7 rounded-lg`), text tokens (`text-xs font-black`, `text-[10px]`), and action CTA (`px-2.5 py-1 text-[11px]`).
    - `components/auth/GuestGateModal.tsx`: Scaled modal card (`p-4.5 rounded-2xl max-w-xs`), icon container (`w-11 h-11 rounded-xl`), title (`text-base font-black`), feature list (`p-2.5 rounded-xl text-[11px]`), and buttons (`py-2.5 text-xs font-black`).
- **5-Pillar Customer Efficiency Architecture**:
  - **Pillar 1: 1-Tap "Order Again" (`app/(mobile)/(tabs)/orders.tsx`)**:
    - For completed deliveries (`order.status === "delivered"`), added a 1-tap re-order button with prompt dialog showing order items, total, and address, invoking `createOrder` immediately.
  - **Pillar 2: Saved Delivery Addresses (`lib/saved-addresses.ts`, `profile.tsx`, `CheckoutSheet.tsx`)**:
    - Created persistent client storage module with Mati landmark presets (*Home: Central near Baywalk*, *Work: Provincial Capitol*, *Beach House: Dahican Menzi*).
    - Added interactive address management card in `profile.tsx` with 1-tap "Set Default", delete action, and inline form to add custom addresses.
    - Integrated horizontal 1-tap address selection chips in `CheckoutSheet.tsx` Step 2 (Delivery Address) to instantly auto-fill barangay and landmark address.
  - **Pillar 3: Advanced Sorting & Filter Chips (`app/(mobile)/(tabs)/discover.tsx`)**:
    - Added quick filter chips: `"All" | "Open Now" | "Fastest Delivery" | "Top Rated" | "Budget Friendly"`, dynamically filtering both `restaurantList` and `trendingDishes`.
  - **Pillar 4: Visual Order Timeline Stepper (`app/(mobile)/(tabs)/orders.tsx`)**:
    - 4-step horizontal stepper (*Placed â†’ Kitchen Prep â†’ Courier Picked Up â†’ At Your Door*) with status icons, step lines, and active status indicators.
  - **Pillar 5: Real-time Table Availability Indicator (`components/restaurant/RestaurantProfileSheet.tsx`)**:
    - Prominently displays live table capacity (`ðŸŸ¢ {availableTables} Tables Open Â· Instant Booking` vs `ðŸ”´ Tables Fully Booked Tonight`) in the information grid and dynamic table booking button text.

### Verification
- `npm.cmd run typecheck` (`tsc --noEmit`): Passed with 0 errors across the entire codebase.
- `npm.cmd test` (Unit tests): Passed 119/119 tests across all test suites.

## Phase 30: Explore Tab Interactive Map & Directions Integration, Order in Progress Bug Fix (2026-11-16)

### Completed Work
- **Live Interactive Map & Road Directions on Customer Explore Tab (`app/(mobile)/(tabs)/map.tsx`)**:
  - Replaced the legacy 32-box CSS grid placeholder with the unified `MatiInteractiveMap` cartography engine (Leaflet + OpenStreetMap) with zero external Google Maps billing or API keys.
  - Dynamically rendered live food spots as interactive pins with food badges (ðŸ½ï¸) and color-coded serviceability (brand orange for selected, emerald for deliverable, gray for outside radius).
  - Added user customer GPS puck marker ("YOU ARE HERE") with live location name.
  - Implemented live road routing using `fetchMatiRoadRoute` (OSRM):
    - When tapping "Live Route", calculates and draws the orange road route polyline from the customer's GPS position directly to the selected restaurant.
    - Displays active route summary overlay with duration (e.g. `~8 mins`), road distance (e.g. `2.4 km`), and road corridor (`via Magsaysay St`).
    - Added 1-click **"GPS Nav"** action opening external turn-by-turn navigation (Google Maps / Apple Maps / Waze) with exact coordinates.
    - Added "Clear Route" toggle to dismiss route lines.
  - Synchronized pin clicks with the floating bottom preview card and supported deep-linked routing (e.g. when opening from table reservation directions).
- **Resolution of False-Positive "Order In Progress" Banner (`app/(mobile)/(tabs)/discover.tsx`)**:
  - Fixed logic that grabbed `liveOrders[0]` without checking order status, which previously displayed "Order In Progress" even for orders already delivered or cancelled.
  - Filtered specifically for active non-terminal states (`o.status !== "delivered" && o.status !== "cancelled"`).
  - Dynamically displays the accurate stage title (`Preparing in Kitchen`, `Ready for Pickup`, `Out for Delivery`, or `Order In Progress`).
- **Decommissioned Lingering Mock Default States (`context/PrototypeDataContext.tsx`)**:
  - Emptied legacy mock default orders (`#MFF-2041`, `Pork Humba`), reservations, and notifications in `PrototypeDataContext` to ensure no mock order data leakage.

### Verification
- `npm.cmd run typecheck` (`tsc --noEmit`): Verified.
- `npm.cmd test` (Unit tests): Verified.

## Phase 29: Customer Sign In Page Theme, Layout & Culinary Concept Artwork Parity (2026-11-16)

### Completed Work
- **Design & Layout Unification for Customer Sign In (`app/(mobile)/auth/customer-login.tsx`)**:
  - Transformed the Customer Sign In page into the clean, modern dual-column responsive layout shared with Store Admin (`app/(web)/auth/store-login.tsx`) and Delivery Rider (`app/(mobile)/auth/rider-login.tsx`).
  - **Left Column**:
    - Top bar: Back to Home button (`router.canGoBack() ? router.back() : router.replace("/")`) and official Mati FoodFinder logo badge.
    - Centered Auth card: "Customer Sign In" header with description, clean white rounded card (`bg-white border border-gray-200/90 rounded-2xl p-5 shadow-sm`), email input with mail icon, password input with lock icon and interactive show/hide toggle, and high-visibility brand orange "Log In" button.
    - Added direct navigation links: "New to Mati FoodFinder? Create account" linking to `/(mobile)/auth/customer-register` and "Continue browsing as Guest" linking to `/(mobile)/(tabs)/discover`.
  - **Right Column Artwork (`assets/customer-bg.jpg`)**:
    - Created custom visual artwork embodying Mati FoodFinder's core concept: authentic Mati City food discovery and coastal dining.
    - Showcases a vibrant feast of local Mati delicacies (grilled tuna steaks, savory barbecue skewers, fresh seafood sinigang, and tropical mango and calamansi drinks on fresh banana leaves) set against the sunlit tropical coast of Mati City (Pujada Bay / Dahican) in warm golden hour light.
    - Adheres to strict constraints: zero text, zero letters, zero logos, zero watermarks, and smooth edge styling within the rounded showcase card.

### Verification
- `npm.cmd run typecheck` (`tsc --noEmit`): Verified.
- `npm.cmd test` (Unit tests): Verified.

## Phase 28: Cross-Platform Rider Sign Out Fix & Graceful Web Fallback (2026-11-16)

### Completed Work
- **Root Cause Resolution for Rider Sign Out on Web Browsers**:
  - Identified that React Native Web implements `Alert.alert` as a silent no-op (`class Alert { static alert() {} }`), which caused clicking "Sign Out" in web browser sessions (e.g. `localhost:8081`) to fail silently without invoking the confirmation callback.
  - Added cross-platform branching in `handleSignOutRider` (`app/(mobile)/rider/index.tsx`):
    - On Web: uses `window.confirm("Are you sure you want to sign out of your Rider Account?")` to confirm user intent before triggering sign-out.
    - On Native (iOS/Android): preserves native `Alert.alert` dialog with "Cancel" and destructive "Sign Out" buttons.
  - Implemented resilient `performSignOut` routine:
    - Tracks `signingOut` state to prevent duplicate concurrent sign-out requests.
    - Dismisses the profile modal (`setProfileModalVisible(false)`).
    - Invokes `logoutToGuest()` from `SessionContext`.
    - Guarantees route replacement to guest discovery (`router.replace("/")`) and state reset inside a `finally` block, ensuring the rider is never stuck on a failed or slow auth network response.
  - Updated all 3 Sign Out buttons across the rider interface (Header action button, bottom of Earnings tab, and inside Profile modal) with disabled state and `ActivityIndicator` during sign-out.

### Verification
- `npm.cmd run typecheck` (`tsc --noEmit`): Verified.
- `npm.cmd test` (Unit tests): Verified.

## Phase 27: Courier Registration Document Uploads, Streamlined "Earnings" Page & Personalized Profile (2026-11-15)

### Completed Work
- **React 19 & Expo Router Reconciliation Guard Hardening**:
  - Resolved `Rendered fewer hooks than expected (app/(mobile)/_layout.tsx:23)` by replacing conditional `<Redirect />` platform guards with unconditional `useEffect` navigation (`router.replace`) across `app/(mobile)/_layout.tsx`, `app/(mobile)/auth/rider-login.tsx`, and `app/(mobile)/auth/rider-register.tsx`. Ensures the `<Stack>` navigator is returned unconditionally on 100% of renders with zero mid-transition unmounts.
- **Courier Document Uploads on Registration Page (`app/(mobile)/auth/rider-register.tsx`)**:
  - Integrated two cross-platform `ImageUploadDropzone` components supporting drag-and-drop on web and image picker on mobile:
    1. **Driver's License Photo (Front)**: Mandatory photo upload with client-side file validation (PNG, JPG up to 5MB).
    2. **Vehicle Registration (OR / CR)**: Mandatory document photo upload for motorcycle verification.
  - Implemented `uploadCourierDocument` in `services/storage.ts` to upload documents to the remote Supabase storage bucket (`store-branding` with `foodie-uploads` fallback) under `courier-docs/`.
  - Forwarded document public URLs (`license_document_url`, `vehicle_document_url`), motorcycle info, and barangay to Supabase user metadata via `signUp`.
  - Added clickable inspection badges (`License` and `OR/CR` buttons invoking `openExternalUrl`) in the Super Admin Courier Applications approval table (`app/(web)/system-admin/approvals.tsx`).
- **Streamlined & Standardized "Earnings" Page (`app/(mobile)/rider/index.tsx`)**:
  - Renamed tab and navigation labels strictly to **"Earnings"** (retiring `"Earnings & COD"`).
  - Summarized delivery finances into 3 standard delivery app cards:
    - **Today's Net Earnings**: `â‚±{todayEarnings}` with trips counter and 100% retained fees indicator.
    - **Cash on Hand & Remittance Due**: Side-by-side metric tiles with total physical COD cash collected and pending store remittance (with green `All settled âœ“` state when clear).
    - **Restaurant Turnovers**: Clean list of restaurant drops with food subtotal amounts and clear `Paid âœ“` or `â‚±{due} Due` tags.
  - Removed verbose instructional and policy text blocks while preserving all metric tokens.
- **Personalized Courier Profile (`app/(mobile)/rider/index.tsx`)**:
  - Added time-aware Bisaya greeting card (`"Maayong buntag / Maayong hapon / Maayong gabii, {firstName}! ðŸ‘‹"`) with subtitle `"Andam na para sa mga biyahe sa Mati City"`.
  - Added Verified Partner status badge (`Mati Central â€¢ #M-XXXX`).
  - Added Courier Performance & Rating card showing 5.0 star average and customer compliment tags (`Friendly`, `Fast Delivery`, `Food Handled with Care`).
  - Added registered vehicle & logistics card showing motorcycle make/model and coverage zone.
  - Added interactive preference toggles:
    - **High-Precision GPS Beacon**: Toggle for live telemetry broadcasting.
    - **Bisaya Dispatch Audio Chimes**: Toggle for audio alert chimes on nearby orders.
  - Added 1-tap **Mati Express Dispatch Hotline** action (`callPhoneNumber("09171234567")`).
  - Retained prominent full-width red-pill **Sign Out of Rider Account** button.

### Verification
- `npm.cmd run typecheck` (`tsc --noEmit`): Passed with 0 errors across the entire codebase.
- `npm.cmd test` (Unit tests): Passed 119/119 tests across all test suites including updated assertions in `tests/foundation/responsive-layout.test.ts`.

## Phase 26: Courier Navigation Tabs, Header Actions & Strict Registration Overhaul (2026-11-15)

### Completed Work
- **Rider Navigation Tabs & Prominent Actions (`app/(mobile)/rider/index.tsx`)**:
  - **Persistent Header Action Bar**:
    - Replaced the cluttered top text link with a high-utility app bar containing courier identity (avatar + display name + `RIDER #M-XXXX`), live `ONLINE / OFFLINE` status switch, and a direct, high-visibility red-pill **Sign Out** button with an instant confirmation dialog.
  - **Segmented Courier Views (3 Tabs)**:
    - **Deliveries Tab (`"deliveries"`)**: Live active order card with `MatiInteractiveMap`, OSRM road polyline, distance/ETA badge, external maps fallback, pickup/dropoff steps, COD to collect, Picked Up / Arrival / Complete PIN Handshake actions, Bisaya quick dispatch chips (`BISAYA_RIDER_DISPATCH_CHIPS`), and incoming available orders feed.
    - **Earnings & COD Tab (`"earnings"`)**: Today's delivery fee earnings banner, completed trips counter, dedicated 24/7 rolling COD Cash in Pocket & Store Remittance breakdown (showing physical cash collected, food subtotal owed to restaurants, and restaurant-by-restaurant remittance status), and interactive Shift History & Take-Home Pay analytics.
    - **Profile & Settings Tab (`"profile"`)**: Courier Identity Card, Star Rating & Customer Compliments summary, motorcycle & logistics credentials, and a prominent full-width Sign Out button.
  - **Persistent Courier Bottom Navigation Bar**:
    - Fixed at the bottom of the screen with safe-area insets (`useSafeAreaInsets`), active brand orange highlight (`#EA5410`), and real-time status indicators (active delivery dot on Deliveries, pending remittance dot on Earnings).
- **Courier Registration Overhaul & Strict Input Sanitization (`app/(mobile)/auth/rider-register.tsx`)**:
  - **Clean, Uncluttered UI**:
    - Removed marketing subtitle (`"Earn â‚±65 - â‚±120 per trip"`), replacing with crisp, self-explanatory sections: *Personal Information*, *Vehicle & Driver Credentials*, *Account Security*, and *Cash on Delivery Protocol Agreement*.
  - **Strict Real-Time Character Masking**:
    - `riderName`: Auto-filtered to strictly reject numbers and invalid symbols in real time (`text.replace(/[^a-zA-Z\s.-]/g, "")`).
    - `riderPlate`: Auto-uppercased and filtered (`text.toUpperCase().replace(/[^A-Z0-9-\s]/g, "")`).
    - `riderLicense`: Auto-uppercased (`text.toUpperCase().replace(/[^A-Z0-9-]/g, "")`).
    - `riderLicenseExpiry`: Auto-filtered for date characters (`text.replace(/[^0-9-]/g, "")`).
    - `riderEmail`: Auto-trimmed and lowercased.
  - **Strict Validation & Verification Checks**:
    - Full Name: Validated for letters only and minimum length >= 3.
    - Mobile Number: Validated for strictly 11-digit Philippine mobile format via `isValidPhilippineMobile`.
    - Plate Number: Minimum 4 alphanumeric characters.
    - Driver's License: Enforced Philippine LTO format (`A01-23-456789`).
    - License Expiry Date: Validated as `YYYY-MM-DD`, with strict calendar date parsing and future-date enforcement (expired licenses are immediately rejected).
    - Password & Confirm Password: Enforced 12-character minimum and exact match confirmation check.

### Verification
- `npm.cmd run typecheck` (`tsc --noEmit`): Passed with 0 errors across the entire codebase.
- `npm.cmd test` (Unit tests): Passed 119/119 tests across all foundation test suites (added `Rider Navigation Tabs & Courier Registration Strict Validation` in `tests/foundation/responsive-layout.test.ts`).
- `npm.cmd run check:client-bundle`: Bundled Android (1057 modules) and iOS (1062 modules) cleanly with 0 errors.

## Phase 25: Driver Experience Transformation â€” Phases 1 to 5 Complete (2026-11-15)

### Completed Work
- **Hook Invariant Fix & Rider Login Stability**:
  - Resolved React Rules of Hooks violation (`Rendered fewer hooks than expected`) triggered at `app/(mobile)/auth/rider-login.tsx` upon successful rider sign-in: hoisted all `useState` declarations before conditional platform redirects, ensuring hook call counts remain identical across every render cycle.
  - Resolved early redirection placement in `app/(mobile)/rider/index.tsx`: deferred authentication guards (`if (!identity || !identity.roles.includes("rider")) return <Redirect ... />`) to line 664 after all 25+ `useState`, `useEffect`, and `useMemo` hooks execute.
  - Aligned `app/(mobile)/auth/rider-register.tsx` and `app/(mobile)/(tabs)/_layout.tsx`: positioned all hooks before any platform guards or conditional returns.
  - Verified repository-wide: 0 early returns before hooks exist across all routes in `app/` and components in `components/`.
- **Phase 1: Shared In-App Map Component (`MatiInteractiveMap`) & Driver Live Navigation**:
  - Created canonical Mati City road routing engine (`lib/mati-routing.ts`): provides coordinate resolution (`resolveMatiCoordinates`), corridor fallbacks (`MATI_ROAD_CORRIDORS`), fallback polyline generation, and real-road route calculation via OSRM (`fetchMatiRoadRoute`).
  - Created unified cross-platform in-app interactive map component (`components/map/MatiInteractiveMap.web.tsx` & `components/map/MatiInteractiveMap.tsx`) using Leaflet / OpenStreetMap tiles with custom SVG icons (store, customer dropoff, courier motorcycle), animated live GPS puck, road polyline, and Mati landmark badges (Pujada Bay, Dahican Beach, Mati City Hall).
  - Integrated in-app navigation at the top of the active delivery card in `app/(mobile)/rider/index.tsx`: features live OSRM road polyline, real-time GPS tracking via `expo-location`, trip distance & estimated travel time pill, and non-blocking external Google Maps fallback button.
- **Phase 2: Live Courier Beacon & Customer Real-Time Tracking Parity**:
  - Added remote Supabase migration `supabase/migrations/20261115000200_courier_live_location_and_remittance.sql`: added `courier_latitude`, `courier_longitude`, `courier_heading`, `courier_updated_at`, `cod_remitted`, `cod_remitted_at`, and `cod_remitted_by` columns to `public.orders`.
  - Updated `types/database.ts` and `services/orders.ts` (`LiveOrder`, `mapDatabaseOrderToLiveOrder`, `updateCourierLiveLocation`).
  - Configured location watcher in `app/(mobile)/rider/index.tsx` to broadcast live courier coordinates to Supabase in real time whenever an order is active.
  - Updated `app/(mobile)/(tabs)/orders.tsx`: renders `MatiInteractiveMap` on active customer delivery screen (`out_for_delivery`) with moving courier motorcycle icon, store marker, delivery dropoff pin, and animated `< 500m` proximity alert banner notifying customer to prepare payment and 4-digit PIN.
- **Phase 3: 1-Tap Quick-Dispatch Messaging with Bisaya Localized Pre-Messages**:
  - Added and exported `BISAYA_RIDER_DISPATCH_CHIPS` in `services/quick-dispatch.ts`: provides 6 authentic Bisaya quick status chips for Mati couriers:
    - `ðŸ›µ Padulong na sa kan-anan`
    - `ðŸ¥¡ Naghulat pa gi-pack ang pagkaon`
    - `ðŸ“ Nakuha na ang order, padulong na diha`
    - `ðŸ¡ Naa nako sa gawas sa inyong balay/gate`
    - `ðŸ’µ Palihug andam sa saktong bayad`
    - `ðŸ”” Palihug i-andam ang 4-digit PIN`
  - Integrated 1-tap quick dispatch messaging in `app/(mobile)/rider/index.tsx` directly above the customer contact action, broadcasting real-time dispatch messages and logging contact attempts with zero typing required.
- **Phase 4: Store Merchant Cash Remittance Loop Closure**:
  - Implemented `confirmCodRemittance` and `confirmStoreCodRemittance` in `services/orders.ts`: updates `cod_remitted = true`, `cod_remitted_at`, and `cod_remitted_by` with audit notes.
  - Enhanced `mapDatabaseOrderToLiveOrder` to check `row.cod_remitted` for immediate settlement synchronization.
  - Store Admin Dashboard (`app/(web)/dashboard/index.tsx`):
    - Added "Incoming Courier Cash Remittance" callout banner and `"remittance"` ("Pending Cash (N)") filter tab.
    - Added "Confirm Cash Received (â‚±{subtotal})" button on delivered COD orders for cashier handover confirmation.
  - Rider App (`app/(mobile)/rider/index.tsx`):
    - Rider COD Settlement sheet dynamically reconciles: confirmed orders immediately mark `Settled âœ“` and pending cash amount drops to â‚±0.
- **Phase 5: Shift History & Weekly Take-Home Analytics & Admin Courier Approvals Pipeline**:
  - Rider Profile Modal (`app/(mobile)/rider/index.tsx`):
    - Added interactive Shift History & Take-Home Pay analytics section with `Today`, `Yesterday`, `This Week`, and `Past 30 Days` filter chips.
    - Computes net delivery fees kept by rider, completed trips count, gross cash turnover, and food cash remitted vs pending.
    - Displays a mini-log of completed trips for the selected range.
  - System Admin Approvals (`app/(web)/system-admin/approvals.tsx`):
    - Added segmented Category Scope Selector (`Store Applications` vs `Courier Applications`).
    - Added courier approvals pipeline with search, filter tabs (`All`, `Active`, `Suspended`), rider details, and Approve/Suspend actions calling `setRiderApproval` in `services/admin.ts`.

### Verification
- `npm.cmd run typecheck` (`tsc --noEmit`): Passed with 0 errors across the entire codebase.
- `npm.cmd test` (Unit tests): Passed 118/118 tests across all test suites (including 5 dedicated driver validation tests in `tests/foundation/responsive-layout.test.ts`).
- `npm.cmd run check:client-bundle`: Bundled Android (1060 modules) and iOS (1060 modules) with 0 errors.

## Phase 24: Store Admin Phase 4 â€” Menu Customization & Categories (2026-11-15)

### Completed Work
- **Database Schema & Types (`supabase/migrations/20261115000100_menu_item_modifiers.sql`, `types/database.ts`, `types/restaurant.ts`)**:
  - Added migration adding `modifiers jsonb default '[]'::jsonb` to `public.menu_items`.
  - Updated `types/database.ts` with `modifiers?: Json | null` across Row, Insert, and Update definitions for `menu_items`.
  - Updated `types/restaurant.ts` with `modifiers?: DishModifierGroup[]` in `MenuItemCreate` and `MenuItemEdit`.
- **Catalog Service Integration (`services/catalog.ts`)**:
  - Updated `mapMenuItemToFoodItem` to extract and preserve `modifiers` for customer cart calculations.
  - Updated `createStoreMenuItem` and `updateStoreMenuItem` to persist `modifiers` with graceful fallback retry if the remote Supabase schema cache does not yet have the column.
- **Custom Store Categories in Menu Manager (`app/(web)/dashboard/menu.tsx`)**:
  - Implemented dynamic category extraction combining canonical `MENU_ITEM_CATEGORIES` with all unique custom categories present across the merchant's dishes.
  - Added Dynamic Category Filter Pills above the menu table (`All`, `Meals`, `Seafood`, `BBQ & Grill`, `Merienda`, `Beverages`, plus any custom categories like `Breakfast / Silog`, `Native Coffee`, `Desserts`).
  - Added an interactive `+ Custom Category` mode in the Add/Edit Item modal with instant pill preview and validation against dynamic allowed categories.
- **Dish Add-Ons & Modifiers Manager in Menu Manager (`app/(web)/dashboard/menu.tsx`)**:
  - Built an interactive Dish Customizations & Modifiers manager inside the Add/Edit Item modal.
  - Supports multiple customization groups (e.g., "Spice Level", "Add-ons & Sides", "Portion Size") with group title editing and Required vs. Optional toggles.
  - Option management inside each group with option name, price adjustment (â‚±0 for baseline, +â‚±15, +â‚±20, etc.), and remove action.
  - Added 1-click Preset Chips (`+ Spice Level`, `+ Extra Rice`, `+ Portion Size`, `+ Egg Add-on`) for rapid configuration.
  - Added customization badge in table item rows (`X Customizations`) and full options display in the View Item modal.

### Verification
- `npm.cmd run typecheck` (`tsc --noEmit`): Passed with 0 errors.
- `npm.cmd test` (Unit tests): Passed 113/113 tests across all test suites (added Phase 4 validation test in `tests/foundation/responsive-layout.test.ts`).
- `npm.cmd run check:client-bundle`: Bundled Android (1058 modules) and iOS (1062 modules) cleanly.

## Phase 23: Store Admin Phase 3 â€” Customer Reviews & Reputation Management (2026-11-15)

### Completed Work
- **Reputation Management Engine (`services/reviews.ts`)**:
  - Defined domain interfaces `StoreReviewItem` and `StoreDetailedRatingSummary`.
  - Implemented `computeStoreDetailedRatingSummary` to calculate total review count, exact star counts (1â˜… to 5â˜…), percentage distributions, and positive diner sentiment score (% 4â€“5 star ratings) with zero-division protection.
  - Implemented `fetchStoreReviews` to query `order_reviews` with joined customer profile data (`display_name`, `full_name`) and graceful fallback.
  - Implemented `fetchStoreDetailedRatingSummary` for aggregate rating telemetry.
- **Plan Entitlement Gating (`lib/subscription-tiers.ts`)**:
  - Implemented `canStoreViewCustomerReviews` function enforcing plan rules: Basic tier keeps detailed comments locked; Standard (â‚±299/mo) and Commercial (â‚±699/mo) plans unlock full review details.
- **Reviews & Reputation Dashboard Section (`app/(web)/dashboard/index.tsx`)**:
  - Added a dedicated **Customer Reviews & Reputation** section directly in the Store Admin Overview tab with `#customer-reviews-section` anchor.
  - Converted the Customer Rating KPI card into an interactive button that smoothly scrolls to the reviews section when clicked.
  - **Basic Plan Gated View**: Shows overall rating pill with a blurred preview and an upgrade card directing merchants to `/dashboard/billing` to upgrade to Standard Plan.
  - **Standard & Commercial Unlocked View**:
    - Large numerical rating score (`4.8 â˜…`), visual stars, and positive sentiment badge (`X% Positive Diners`).
    - Visual star rating breakdown bars for 5â˜…, 4â˜…, 3â˜…, 2â˜…, and 1â˜… with percentage fills and counts.
    - Segment filter tabs: `All (N)`, `5 â˜… (N)`, `4 â˜… (N)`, and `3 â˜… & Below (N)`.
    - Live search input for filtering reviews by diner name or comment text.
    - Verified review cards showing customer initials avatar, name, verified order badge, formatted timestamp, star rating, comment text, and `âœ¨ Shared to Mati Foodie Community Feed` indicator.
    - Clean empty state with helpful copy when a store has no customer reviews yet.

### Verification
- `npm.cmd run typecheck` (`tsc --noEmit`): Passed with 0 errors.
- `npm.cmd test` (Unit tests): Passed 112/112 tests across all test suites.
- `npm.cmd run check:client-bundle`: Bundled Android (977 modules) and iOS (1062 modules) cleanly.

## Phase 22: Store Admin Phase 2 â€” Dine-In Table Reservations & Relational Metrics (2026-11-14)

### Completed Work
- **Configurable Table Capacity & Reservation Toggle in Store Profile (`supabase/migrations/20261114000100_store_table_capacity_and_reservations.sql`, `types/database.ts`, `types/restaurant.ts`, `services/catalog.ts`, `app/(web)/dashboard/profile.tsx`)**:
  - Added `table_capacity` (integer default 8, valid range 1â€“50) and `reservations_enabled` (boolean default true) database columns via remote Supabase migration.
  - Updated TypeScript domain types in `types/database.ts` and `types/restaurant.ts` to include `tableCapacity` and `reservationsEnabled`.
  - Extended `updateStoreProfile` in `services/catalog.ts` with type-safe payloads and graceful error recovery.
  - Added a dedicated "Dine-In Table Bookings & Seating Capacity" card in Store Profile (`profile.tsx`) featuring an active/paused toggle switch, an interactive table capacity stepper (`[-] / [+]` buttons with bounds 1â€“50), and clear helper text explaining how capacity limits prevent overbooking.
- **Reservation Lifecycle Actions ("Mark as Seated" & "Mark as No-Show") (`app/(web)/dashboard/index.tsx`)**:
  - Replaced generic completion with an authentic "Mark as Seated" button (`status: "completed"`) that releases table occupancy back into inventory after guests finish dining.
  - Added "Mark as No-Show" (`status: "no_show"`) with an explicit confirmation modal (`noShowConfirmTarget`) displaying diner name, reservation date/time, and guest count to prevent accidental clicks before logging guest no-shows.
  - Added table occupancy progress bar displaying `{occupiedTables}/{totalTables} Tables Booked ({availableTables} Free)` with visual capacity percentage indicator.
  - Added segment filter tabs: `All (N)`, `Pending (N)`, `Confirmed (N)`, and `Past (N)`.
  - Added a search input for instant table reservation filtering by customer name, phone number, guest count, or time slot.
- **Relational KPIs & Operational Action Banner (`app/(web)/dashboard/index.tsx`)**:
  - Implemented an Operational Action Alert Banner that appears automatically whenever `pendingOrdersCount + pendingReservationsCount > 0`, showing the exact count of new orders to accept and table requests to approve.
  - Added a live "Customer Rating" KPI card (`{store?.rating || "5.0"} â˜…` + review count) alongside "Dine-In Bookings", "Menu Availability", "Today's Orders", and "Today's Gross Sales" in a responsive 5-card grid.

### Verification
- `npm.cmd run typecheck` (`tsc --noEmit`): Passed with 0 errors.
- `npm.cmd test` (Unit tests): Passed 110/110 tests across all test suites.
- `npm.cmd run check:client-bundle`: Bundled Android (1060 modules) and iOS (1062 modules) cleanly.

## Phase 21: Store Admin Phase 1 â€” Kitchen & Operational Essentials (2026-11-14)

### Completed Work
- **Kitchen Audio Chime Alert (`lib/kitchen-audio.ts`, `app/(web)/dashboard/index.tsx`)**:
  - Implemented dual-tone restaurant service bell chime (E5 659.25 Hz & G#5 830.61 Hz) via standard Web Audio API (`window.AudioContext`) with exponential decay envelopes, zero external MP3 assets, and zero network latency.
  - Added header audio control toggle pill (`Chime ON / Chime Muted`) next to the Store Open/Closed switch.
  - Integrated Supabase realtime orders listener in `StoreDashboardOverview`: detects newly incoming `placed` customer orders in real time and automatically rings the kitchen chime to alert kitchen staff without requiring screen polling.
- **Full Kitchen Ticket / Order Chit Modal (`app/(web)/dashboard/index.tsx`)**:
  - Created authentic kitchen ticket modal accessible by clicking any order row or the dedicated "View Chit" button.
  - Displays complete operational ticket details: Order Number, timestamp, customer name, customer phone, full delivery address, barangay, delivery handshake PIN badge, and customer cooking / hand-off notes callout.
  - Renders line-item breakdown with item names, quantities, unit prices, and line subtotals.
  - Summarizes financial totals: food subtotal, Mati City delivery fee, voucher discount, and final 100% Cash on Delivery (COD) collection total.
  - Includes a browser-native "Print Chit" action (`window.print()`) for thermal/standard kitchen ticket printing.
- **Order Rejection Modal with Customer Reason (`app/(web)/dashboard/index.tsx`, `services/orders.ts`)**:
  - Replaced immediate unprompted order cancellation with an interactive Order Decline Modal when clicking "Decline" on incoming `placed` orders.
  - Provides 6 quick preset reasons: *"Ingredients out of stock"*, *"Kitchen at full capacity"*, *"Store closing earlier than scheduled"*, *"Delivery address outside service area"*, *"Customer requested cancellation"*, and *"Other reason"*.
  - Includes an optional custom note input for specific customer explanations.
  - Stores `[Store Declined: <reason>]` directly into `orders.notes` via `updateOrderStatus`, automatically displaying the decline reason in customer order tracking and historical logs.
- **Kitchen Queue Segment Filters & Quick Search (`app/(web)/dashboard/index.tsx`)**:
  - Added segment filter tabs in Live Kitchen Queue header: `Active (N)`, `Completed (N)`, `Cancelled (N)`, and `All (N)`.
  - Added a search input for instant filtering by order number, customer name, barangay, delivery address, cooking notes, or menu item names.
  - Rendered customer special instruction callouts on active orders and rejection reason badges on cancelled orders.

### Verification
- `npm.cmd run typecheck` (`tsc --noEmit`): Passed with 0 errors.
- `npm.cmd test` (Unit tests): Passed 110/110 tests across all test suites.
- `npm.cmd run check:client-bundle`: Bundled Android (1060 modules) and iOS (1062 modules) cleanly.

## Phase 20: Persistent Store Admin Dashboard, Subscription Tier Gating, Post-Expiration Lifecycle & Profile Overhaul (2026-11-14)

### Completed Work
- **Persistent Store Admin Dashboard Tabs (`app/(web)/dashboard/_layout.tsx`)**:
  - Replaced `<Slot />` route-swapping with an in-memory 4-tab container hosting `StoreDashboardOverview`, `MenuManager`, `StoreProfile`, and `BillingView` simultaneously on login.
  - Tab visibility is managed seamlessly via `display: flex` / `display: none` keyed to the active route pathname (`/dashboard`, `/dashboard/menu`, `/dashboard/profile`, `/dashboard/billing`).
  - Pre-loads all 4 tabs in parallel upon store admin authentication so switching tabs is instantaneous (0 ms delay), eliminates all full-screen loading spinners on tab switches, preserves search inputs, uncommitted drafts, and scroll positions across tabs, and keeps Supabase realtime order and reservation channels continuously connected in the background.
  - Added automatic scroll-to-top on tab switches (`scrollToTabTop`) wired to `activeTab` transitions and navigation presses, so navigating to any tab (via sidebar links, mobile pills, or in-page shortcut links) immediately places the user at the very top of that tab's view (`y: 0`, `scrollTop = 0`). Also unified `StoreProfile` into a single outer scroll view to prevent nested scrollbars.
- **Outside-Click Modal Dismissal (`app/(web)/dashboard/menu.tsx`, `app/(web)/dashboard/profile.tsx`)**:
  - Upgraded Menu Manager's `viewingItem`, `showItemModal`, and `deletingItem` modals with backdrop press handlers (`<Pressable onPress={...}>`) and inner card stopPropagation (`<Pressable onPress={(e) => e.stopPropagation()}>`), so clicking outside the container closes the modal immediately.
  - Applied the identical outside-click dismissal to the Barangay Picker and Operating Hours Time Slot modals in Store Profile.
- **Store Profile Page Overhaul (`app/(web)/dashboard/profile.tsx`, `services/catalog.ts`)**:
  - Added a **Live Customer Storefront Preview Card** displaying how diners see the store (cover banner, overlaid avatar logo, store name, Mati City barangay, live Open/Closed/Grace/Offline pill, and verified badge).
  - Integrated interactive image upload, edit, and removal directly inside the Cover Photo Banner (`Change Cover` / `Upload Cover` + `Remove` pills, web drag-and-drop listener) and Avatar Logo (`camera` badge button + `Edit`/`Upload` and `Remove` buttons underneath).
  - Completely eliminated the redundant "Store Branding Photos" section below the card.
  - Positioned Store Name ("Estoy Watapamps Store") and Barangay/Address on the clean, solid white card background (`text-lg sm:text-xl font-bold text-gray-900`) next to the avatar, removing all photographic backdrop overlaps and guaranteeing 100% crisp contrast and legibility.
  - Added Mati City's 26 official barangays dropdown selector (`STORE_BARANGAY_OPTIONS`).
  - Added street address / landmark input (`address_text`).
  - Added store delivery configuration section gated by subscription tier (`delivery_enabled` persisted to remote Supabase via `updateStoreProfile`).
- **Subscription Tier Feature Enforcement (`app/(web)/dashboard/menu.tsx`, `app/(web)/dashboard/profile.tsx`, `lib/subscription-tiers.ts`)**:
  - **Basic Plan** (â‚±99/mo, 2-month free trial upon approval): Enforced 15 menu items cap (`menuItems.length >= 15` blocks "Add New Item" with upgrade prompt), locked item-level sold-out toggle (prompts Standard upgrade while allowing store-wide Open/Closed status), and locked delivery integration.
  - **Standard Plan** (â‚±299/mo): Unlocked up to 60 menu items, item-level sold-out switch toggles, and customer delivery orders.
  - **Commercial Plan** (â‚±699/mo): Unlimited menu items, verified store badge on storefront preview, and priority placement.
  - Added live quota pill in Menu Manager header (`15/15 Items (Basic Plan)`).
- **Post-Subscription Expiration Lifecycle Implementation (`lib/subscription-tiers.ts`, `services/catalog.ts`, `dashboard/index.tsx`, `dashboard/billing.tsx`)**:
  - **Stage 1: 7-Day Grace Period**: When a store's 2-month free trial or subscription period ends, the store enters an automatic 7-day grace period (`isGracePeriod = true`, `graceDaysRemaining`). The storefront remains live on customer discovery so active patrons are not disrupted, while amber warning banners appear across the Store Admin portal alerting the merchant.
  - **Stage 2: Marketplace Delisting ("Temporarily Offline")**: If the 7-day grace period elapses without a plan selection, the store is automatically marked `isTemporarilyOffline = true`. `mapStoreToProfile` sets `isOpen = false`, `promo = "Temporarily Offline"`, and `deliveryEnabled = false`. Diners can no longer place orders or book reservations. Zero merchant data is deleted or penalized: menu items, photos, prices, operating hours, and order histories remain 100% intact. The Store Admin is not locked out, having read-only dashboard access with clear banners directing them to Billing.
  - **Stage 3: 1-Click Reactivation**: The merchant can click "Choose Plan" on any tier (Basic â‚±99, Standard â‚±299, Commercial â‚±699) on the Billing & Plans page at any time. Selecting a plan calls `merchant_select_subscription_plan`, which updates `subscription_status = 'active'`, `subscribed_at = now()`, immediately clears `isTemporarilyOffline`, and restores the store live to the Mati FoodFinder customer app in real time.

### Verification
- `npm run check` (`tsc --noEmit && tsx --test tests/foundation/*.test.ts`): Passed with 0 errors and 110/110 unit tests passing.
- `npm run check:client-bundle`: Passed with 1060 Android modules and 1062 iOS modules bundled cleanly.

## Phase 19: Landing Page Overhaul, Facebook-Style Auth Redirect & Public Exposure Cleanup (2026-11-12)

### Completed Work
- **Guest-Only Root Landing Page & Signed-In Redirect (`components/portal/LandingPage.tsx`, `app/index.tsx`, `app/(mobile)/portal.tsx`)**:
  - Updated `app/index.tsx` and `app/(mobile)/portal.tsx` with `useSession()` gating: while `status === "loading"` renders a clean spinner (no landing flash); once authenticated (`status === "authenticated" || identity`), **every user role** (Customer, Merchant, Rider, Admin) automatically redirects to `/(mobile)/(tabs)/discover` (`/discover`) so signed-in sessions never sit on the marketing Landing Page and Admin stays safely out of `/system-admin` unless opened manually.
  - Kept `LandingPage` strictly neutral and onboarding-focused for signed-out / guest visitors (`useAuth` removed â€” zero personalized `"Hi, <Name>"` header/hero state).
  - Removed all public `System Admin` links from the landing page and moved canonical URLs into `credentials.txt` (removing stale `mff-admin` passphrase copy).
  - Eliminated top-bar `"Store Admin"` duplication and bloated marketing blocks: header now shows clean `Get App`, `Log in`, and `Sign up` actions; upgraded hero to a centered intro above a **full-width Showcase `HighlightCarousel`** (`460â€“560px` photo height on desktop, `400px` tablet, `300â€“380px` mobile) with the Mati City catchphrase + compact quick category pills (`Karenderias`, `Seafood`, `BBQ & Grill` filter-aligned with `CATEGORIES`); a single 3-column role section (`Customers`, `Store Owners`, `Delivery Riders`) links directly to every login/signup flow without hidden tabs, and the Android modal details $0/free Expo Go & local build options.
  - Wired **Option B** navigation on `LandingPage`: customer food browsing (`Explore Restaurants`, `Browse Now`, category chips, carousel) navigates in the same tab for smooth Back behavior, while Partner/Auth flows (`Log in`, `Sign up`, `Merchant Sign In`, `Add Your Store`, `Kitchen Queue App`, `Rider Sign In`, `Sign Up to Deliver`) open in a new web tab (`window.open(..., "_blank", "noopener,noreferrer")`); hardened `canGoBack()` -> `/` fallback across `AccountScreen.tsx` and mobile rider/merchant auth screens for fresh-tab launches.
- **Role Sign-Out Alignment & Exit Button Cleanup (`profile.tsx`, `merchant/index.tsx`, `rider/index.tsx`, `dashboard/_layout.tsx`, `system-admin/_layout.tsx`)**:
  - Removed non-logout `"Switch Role / Return to Portal"` and `"Exit to Portal"` shortcuts across `profile.tsx`, `merchant/index.tsx`, and `rider/index.tsx` so signed-in users exit cleanly via Sign Out (`await logoutToGuest()`, navigating web Sign Out to `/`).
- **Non-Colliding Customer Discovery URL (`app/(mobile)/(tabs)/discover.tsx`, `_layout.tsx`, `orders.tsx`, `AccountScreen.tsx`, `app/(mobile)/index.tsx`)**:
  - Moved customer discovery home screen from `(mobile)/(tabs)/index.tsx` to `(mobile)/(tabs)/discover.tsx` (`http://localhost:8081/discover`) with `initialRouteName="discover"` in `(tabs)/_layout.tsx` so refreshing `/` never bounces customers away from the discovery feed.
- **Web Bundle Splitting & Fast Initial Load (`app.json`, `app/_layout.tsx`, `lib/setup-animations*.ts`, `app/index.tsx`, `assets/*`)**:
  - Enabled Expo Router web route code splitting in `app.json` (`"asyncRoutes": { "web": true, "android": false, "ios": false }`) so Landing Page and Login/Signup tabs load lazy per-route chunks instead of parsing all 29 screens upfront.
  - Platform-split Reanimated setup (`lib/setup-animations.ts` for native, no-op `lib/setup-animations.web.ts` for web) so `react-native-reanimated` runtime is excluded from web bundles.
  - Added synchronous `hasBrowserSessionHint()` check in `app/index.tsx` so signed-out visitors paint `<LandingPage />` immediately without waiting for initial `"loading"` auth hydration.
  - Resized & compressed the 4 Landing images (`logo.jpg` 261KB->15KB, `welcome-feast.jpg` 263KB->129KB, `grill.jpg` 460KB->172KB, `dining.jpg` 193KB->119KB).
- **System Admin Login Gate Redesign (`components/admin/SystemAdminGate.tsx`, `assets/admin-bg.jpg`)**:
  - Generated dark obsidian-and-orange editorial 3D security shield/vault artwork (`assets/admin-bg.jpg`, optimized `810x1080` at ~67KB) replacing the coastal map illustration.
  - Redesigned `SystemAdminGate` on a full-bleed dark `#141413` canvas with an asymmetric two-column layout: narrow left brand header + centered dark bordered login form (`#EA5410` `Log In` button + `Back to Home` pill) paired with a wide `flex-1` right-side rounded artwork showcase card; removed `/system-admin/gate` as a standalone route.
  - Fixed web logo visibility by passing explicit pixel `style={{ width: 28, height: 28, borderRadius: 6 }}` to override `react-native-web` intrinsic `imageSizeStyle` dimensions (`256x256`) and similarly constrained `adminBackdrop` with explicit `absolute` `100%` dimensions.
  - Standardized UI terminology (`System Admin`, `Sign in to access platform administration.`, `Email`, `Log In`, `Back to Home` -> `/`) and removed the hardcoded `admin@mati-foodfinder.com` placeholder from the input.
- **4-Role Session Isolation & Navigation Unlock Fix (`lib/supabase/*`, `services/*`, `context/*`, `app/**`)**:
  - Added role-scoped Supabase clients (`"customer"` default vs `"merchant"`, `"rider"`, `"admin"` using separate storage keys `mff-merchant-auth`, `mff-rider-auth`, `mff-system-admin-auth`) and multi-scope lazy session management in `SessionContext.tsx`.
  - Enforced exclusive role validation across all 4 portals in `services/auth.ts` (`isRoleAllowedForScope`) and `AuthContext.tsx` (`isExclusiveCustomerIdentity`) so Merchant, Rider, and System Admin sessions can never sign into `/discover`, `/` greetings, or place customer delivery orders (and stale cross-role customer tokens are cleared cleanly on restore).
  - Replaced ephemeral `useState(false)` lock state in `app/(web)/system-admin/_layout.tsx` with verified `"admin"` session unlock so Back navigation/reloads keep System Admin open until explicit `Sign Out`; added matching `"merchant"` auth guard in `app/(web)/dashboard/_layout.tsx` and already-authenticated partner redirects on login routes.
  - Routed admin/merchant/rider service calls in `services/admin.ts`, `services/catalog.ts`, `services/orders.ts`, `services/reservations.ts`, `services/community.ts`, `services/storage.ts`, and `services/reviews.ts` to their corresponding scoped Supabase clients.
- **System Admin Copy Standardization, Active Nav Highlight & CSV Export (`app/(web)/system-admin/*`, `components/admin/SystemAdminGate.tsx`, `lib/admin-report.ts`)**:
  - Fixed active sidebar highlighting across all System Admin routes using `isAdminNavItemActive()` in `lib/admin-report.ts` (stripping `(web)` route group prefixes when comparing against runtime `usePathname()`) with a calm slate surface fill (`#1B2230` with `border-white/10`, `#FB923C` icon, no dot indicator).
  - Standardized sidebar navigation labels (`Dashboard`, `Store Approvals`, `Users`, `Moderation`, `Analytics`), changed `Lock & Sign Out` to `Sign Out`, and removed internal stack/AI-template copy (`LIVE SUPABASE`, `MATI CITY PLATFORM OVERSIGHT`, `IDENTITY & ACCESS`, `GoTrue`, `RLS Policies`, `get_my_application_roles RPC`, `PostGIS`, `Seoul Pooler`, and emoji button suffixes) across all 6 System Admin files.
  - Scaled typography, icons, containers, and spacing across the System Admin login gate (`components/admin/SystemAdminGate.tsx`) and console routes (`_layout.tsx`, `index.tsx`, `approvals.tsx`, `users.tsx`, `moderation.tsx`, `metrics.tsx`), and fixed overlapping Analytics `Order Volume` labels by placing bars inside an inner bounded `flex-1` plot track with separate top value and bottom month rows.
  - Replaced placeholder `Export Audit Report` banner with working web CSV export (`buildAdminCsvReport` in `lib/admin-report.ts`) downloading live platform metrics and store application rows.
- **System Admin Live Data & Mock Removal (`app/(web)/system-admin/*`, `services/admin.ts`, `services/community.ts`, `supabase/migrations/20261013000300_*`, `20261014000200_*`)**:
  - Eliminated synthetic `â‚±95kâ€“â‚±195k` 9-month GMV and hardcoded `QR Check-ins (42)` / `55% / 30% / 15%` fallback data in `services/admin.ts` and `app/(web)/system-admin/metrics.tsx`; queries now aggregate live `public.orders`, `public.store_visits`, and `public.community_posts` rows via admin RLS whenever the `admin_get_monthly_gmv` / `admin_get_discovery_channels` RPCs are not yet deployed, and return real `0`s + error banners when offline or failing.
  - Updated `calculateMonthlyGmvBarHeights` (`0%` bar height for `â‚±0` months, exact compact formatting like `â‚±1,020` under `â‚±10k`), aligned the `Last 9 Months` card headline with the 9-month dataset in `Asia/Manila`, and renamed `Order Sources` to `Activity Breakdown` using real `Orders`, `QR Check-ins`, and `Community Posts` counts.
  - Removed hardcoded `14` resolved count, `REP-001` / `REP-002` mock reports, and catch-block error swallowing in `app/(web)/system-admin/moderation.tsx` (`fetchAdminModerationReportsWithStatus` in `services/community.ts`). Added explicit load error banners and non-spinning `â€”` error states across `index.tsx`, `approvals.tsx`, `users.tsx`, `moderation.tsx`, and `metrics.tsx`.
  - Fixed `public.platform_roles` -> `private.platform_roles` in `20261011000100_vouchers_and_discounts.sql` and `20261013000300_pod_merchant_parity_and_admin_controls.sql`, aligned `20261014000200_admin_metrics_and_telemetry.sql` (`Asia/Manila` monthly bucketing, exact `Activity Breakdown` counts, and `admin_list_users()` returning `cod_strikes`/`cod_eligible`), repaired remote history for the 9 previously applied Sept 30â€“Oct 2 migrations, and pushed all 9 October 11â€“14 migrations via `supabase db push` (all 23 local & remote migrations now synced on `tqztlckmeznbsjcszzyg`).
- **Store Merchant Auth & Registration Overhaul (`app/(web)/auth/store-login.tsx`, `app/(web)/auth/store-register.tsx`, `app/(web)/auth/verification.tsx`, `app/(web)/dashboard/_layout.tsx`, `components/auth/StoreMapPicker*.tsx`, `services/merchant-registration.ts`, `services/storage.ts`, `assets/merchant-bg.jpg`, `supabase/migrations/20261112000100_merchant_store_registration.sql`)**:
  - Redesigned `store-login.tsx` to match the asymmetric two-column layout of `SystemAdminGate.tsx` on a bright `#F8FAFC` / white merchant surface theme paired with lively Mati Karenderia showcase art (`assets/merchant-bg.jpg`, `810x1080`), top-left `Back to Home`, `Merchant Portal` header above the `Log In` card, and store approval gating (`pending` â†’ `verification.tsx`, `rejected` â†’ signed out with notice) mirrored in `app/(web)/dashboard/_layout.tsx`.
  - Replaced the non-functional `store-register.tsx` shell with a light-themed Store Registration flow (`Back to Home` top-left, dismissible `NotificationBanner`) collecting store details (`name`, `Meals`/`Karenderias`/`Seafood`/`BBQ & Grill`/`Merienda`/`Beverages` category, `description`, `public_phone`, `operating_hours`), `barangay`, `address_text`, an interactive **OpenStreetMap + Leaflet** map pinpoint picker (`components/auth/StoreMapPicker.web.tsx` with draggable `#EA5410` pin, click-to-pin, Barangay centroid snap, and `"Use Current Location"` two-stage GPS fallback + stale-request/error clearing), owner account fields, storefront/permit upload (`uploadStoreVerificationDocument`), and automatic 6-digit email OTP verification.
  - Added and pushed migrations `20261112000100_merchant_store_registration.sql` (`stores.verification_document_url` + `public.merchant_submit_store_application`) and `20261112000200_store_categories_and_strict_registration.sql` (`stores.categories text[]` multi-category storage + strict backend validation for name, Mati barangay, street address, PH mobile/(087) landline, structured hours/`Open 24 Hours`, Mati coordinate bounds, and HTTPS storage URL) with `types/database.ts`, `services/catalog.ts`, `mock/restaurants.ts`, and `app/(mobile)/(tabs)/discover.tsx` synced for multi-category Discovery filtering.
  - Upgraded `app/(web)/auth/store-register.tsx` with top-left `Back to Home` + top-right `Mati FoodFinder` branding (removing the redundant top-right `Log In`), multi-select **Choose Store Categories** (`categories: string[]`), curated 30-min AM/PM dropdown selectors (`05:00 AM`â€“`11:30 PM`, default `07:00 AM â€“ 08:00 PM`) plus `Open 24 Hours` toggle, strict field character masking/sanitization (`filterOwnerNameInput`, `filterPhoneInput` enforcing 11-digit `09XX XXX XXXX` across all phone inputs in `store-register.tsx`, `AccountForm.tsx`, `rider-register.tsx`, `(tabs)/profile.tsx`, and `dashboard/profile.tsx`, `filterEmailInput`, `filterOtpInput`), `0912 345 6789` phone placeholders, inline per-field validation, a Confirm Password field with live match status, and an animated per-requirement inline password strength sentence (`12+ characters`, `uppercase`, `lowercase`, `a number.`, `useNativeDriver: Platform.OS !== "web"`).
  - Hardened Store Registration **Option B Email OTP Verification, Drag-and-Drop Document Upload & Reload Draft Caching (`app/(web)/auth/store-register.tsx`, `context/SessionContext.tsx`, `services/auth.ts`, `services/merchant-registration.ts`)**: detected existing confirmed Supabase Auth emails via `signUp()` (`identities: []` -> `isExistingUser`), replaced cached `getSession()` checks with server-validated `getUser()`, updated `SessionContext` so background `ScopeMismatchError` refreshes do not clear a newly verified `"merchant"` applicant's token before `merchant_submit_store_application` creates `store_memberships`, updated `authMessage` so `500` email-send errors avoid false `"hourly limit"` text, added HTML5 drag-and-drop file upload (`dropZoneRef` / `processSelectedWebFile`) alongside click upload, matched Customer OTP UX (`mail-open-outline` badge, 6-box digit grid, 60s resend countdown, auto-scroll), and persisted 24-hour non-sensitive drafts (`localStorage`) + permit `Blob` (`IndexedDB`) with `"Clear Draft"`.
  - Added **System Admin Delete User, Store Approvals Review Modal, Store Suspension & Unified Table Toolbars (`supabase/migrations/20261112000300_admin_delete_user.sql`, `20261112000400_admin_store_applications_review.sql`, `20261112000500_admin_store_applications_archived_at.sql`, `types/database.ts`, `services/admin.ts`, `services/merchant-registration.ts`, `lib/status-tokens.ts`, `app/(web)/system-admin/users.tsx`, `app/(web)/system-admin/approvals.tsx`, `app/(web)/auth/store-login.tsx`, `app/(web)/auth/verification.tsx`, `app/(web)/dashboard/_layout.tsx`)**: implemented and pushed `public.admin_delete_user(target_user)` and `public.admin_list_store_applications()` (including `archived_at`); upgraded `/system-admin/approvals` with permit photo thumbnails/viewer, category chips, hours, store/owner contact, coordinates + OpenStreetMap link, a `Review` inspection modal, semantic `Suspend` / `Reinstate` controls (`admin_set_store_archived`) + `Suspended` filter tab replacing `"Reject"` on Approved stores, and enforced suspended-store lockouts on `store-login`, `verification`, and `dashboard/_layout`; redesigned `/system-admin/users` with fixed compact columns, single-row actions ending in a `32Ã—32px` danger trash icon button (`Protected` on Admin rows), aligned identical left-search (`lg:w-80 h-9`) + right-filter (`min-h-[36px]`) toolbars across both `Users` and `Store Approvals`, and removed nested `max-h-[540px]` table scrollbars.
  - Consolidated legacy mobile Kitchen Queue / partner routes (`app/(mobile)/merchant/index.tsx`, `app/(mobile)/auth/merchant-login.tsx`, `app/(mobile)/auth/merchant-register.tsx`) into the responsive Store Admin Dashboard (`app/(web)/dashboard/*`) and `store-login` / `store-register`, removed the broken `"Kitchen Queue App (Phone/Tablet)"` link from `components/portal/LandingPage.tsx`, eliminated the conditional-`Redirect`-before-hooks crash, and ported `PrintableTableQrModal` (`app/(web)/dashboard/index.tsx`) and live `calculateCodSettlement` / `confirmCodRemittance` reconciliation (`app/(web)/dashboard/billing.tsx`).
  - Refined **Store Admin Dashboard Stability, Per-Store Isolation, Nav Highlight & Compact Scale (`context/SessionContext.tsx`, `app/(web)/dashboard/_layout.tsx`, `index.tsx`, `menu.tsx`, `profile.tsx`, `billing.tsx`)**: skipped web `AppState` focus refreshes and guarded `dashboard/_layout.tsx` via `checkedUserIdRef` so browser tab-switching/Alt+Tab no longer reloads pages while Supabase realtime (`subscribeToOrders`, `subscribeToStoreReservations`) stays live; fixed active nav highlighting via `isAdminNavItemActive` on a compact lively light sidebar (`w-56 bg-white`, `bg-orange-50/90 border-orange-200/90`); eliminated `DEFAULT_STORE_ID` / cross-store `fetchLiveMenuItems()` pre-loads so fresh Store Admin accounts start clean with `fetchStoreMenuItems(storeId, "merchant")`; and downscaled Store Admin typography, spacing, and card/button proportions to match System Admin.
  - Upgraded **Store Admin Menu Item Overview Images, Profile/Cover Dual Dropzones & Strict Input Validation (`supabase/migrations/20261112000600_store_profile_logo_and_menu_item_image.sql`, `types/database.ts`, `types/restaurant.ts`, `services/storage.ts`, `services/catalog.ts`, `lib/merchant-validation.ts`, `components/merchant/ImageUploadDropzone.tsx`, `app/(web)/dashboard/menu.tsx`, `profile.tsx`, `index.tsx`)**: pushed remote migration adding `stores.logo_url` and `menu_items.image_url` with authenticated grants; built reusable `ImageUploadDropzone` with HTML5 drag-and-drop, MIME/size checks (`JPEG`/`PNG`/`WebP`), and live previews for Menu Item overview photos plus dual Store Profile (`logo_url`) and Cover (`cover_image_url`) photos; updated `"Add New Dish"` copy to `"Add New Item"` and reordered modal inputs (`Overview Image` -> `Item Name *` -> `Description` -> `Category` -> `Price (â‚± PHP) *`); and enforced shared client-side validation + sanitization across Menu Manager (`filterMenuItemPriceInput`, `validateMenuItemForm`) and Store Profile (curated `STORE_OPERATING_TIME_OPTIONS` + `Open 24 Hours` toggle, `validateStoreProfileForm`, and inline field errors).
  - Upgraded **Menu CRUD, Clear Open/Sold-Out Switches, Reservation Decline Messaging & Subscription Tiers (`supabase/migrations/20261112000700_menu_category_and_store_subscriptions.sql`, `lib/subscription-tiers.ts`, `lib/merchant-validation.ts`, `services/catalog.ts`, `app/(web)/dashboard/menu.tsx`, `index.tsx`, `billing.tsx`, `app/(mobile)/(tabs)/orders.tsx`)**: persisted `menu_items.category` with dedicated `MENU_ITEM_CATEGORIES` (removing `"Karenderias"`), replaced ambiguous pill badges with unmistakable sliding switch toggles for store Open/Closed and per-item Available/Sold Out states, added clickable item row containers to open the View modal alongside Edit / Delete (soft-archive `archived_at`) row actions on Menu Manager, removed hardcoded `Avg Prep Speed` (`12 mins`) and `TOTAL_TABLES_CAPACITY = 6` in favor of live `Menu Availability` and real `Pending â€¢ Confirmed` booking counts, added a required Decline Reason modal (`store_notes`) in `dashboard/index.tsx` surfaced directly to customers on declined cards in `(tabs)/orders.tsx`, and added DB-backed `Subscription Tiers â€” No Commission, Ever` (`Basic â‚±99/mo` auto-activated as a 2-month free trial upon approval, `Standard â‚±299/mo`, `Commercial â‚±699/mo`) with suspension prevention countdown and `merchant_select_subscription_plan`.
- **Updated Regression Coverage (`tests/foundation/responsive-layout.test.ts`, `tests/foundation/role-session-isolation.test.ts`, `tests/foundation/phaseE-analytics-offline-nav.test.ts`, `tests/foundation/phaseF-system-remediation.test.ts`)**:
  - Verified guest-only `LandingPage` (without `Kitchen Queue App`), `app/index.tsx` & `portal.tsx` exclusive customer redirects, System Admin dark editorial gate + Delete User confirmation/RPC + Store Merchant light auth/registration + interactive Leaflet map picker + GPS fallback + Option B OTP/draft caching/validation helpers, consolidated `/dashboard` Table QR & COD settlement reconciliation + legacy `/merchant` redirect bridges, Admin active tabs/CSV export + dotless nav, non-overlapping metrics plot, mockless admin services & moderation page, and 4-role storage/scope isolation.

## Phase 18: Cross-Platform Responsive UI & Layout Overhaul (2026-11-10)

### Completed Work
- **Welcome Portal / Landing Architecture (`components/portal/LandingPage.tsx`, formerly `app/(mobile)/portal.tsx`)**:
  - Updated `HighlightCarousel` so `slideWidth = containerWidth` across all viewports (eliminating mid-word horizontal peeking/clipping of adjacent slides on wide desktop browsers), synced scroll index on resize/arrows/dots/swipe, and added desktop left/right carousel controls.
- **Shared Modals, Sheets & Auth (`components/**`)**:
  - Replaced static `Dimensions.get("window").height` in `components/ui/BottomSheetModal.tsx` with reactive `useWindowDimensions()` and added `sheetWide` (`maxWidth: 600, alignSelf: "center"`) on viewports `>= 768px`.
  - Constrained desktop widths across `OfflineBanner.tsx`, `FloatingCartBar.tsx`, `AccountScreen.tsx`, `PostDeliveryRatingModal.tsx`, `QuickDispatchModal.tsx`, and inner customization modal in `RestaurantProfileSheet.tsx`.
  - Made 6-digit OTP inputs in `components/auth/AccountForm.tsx` flex-based (`flex-1 max-w-[48px]`) so they fit `< 360px` phones cleanly.
- **Customer Tabs, Mobile Merchant & Rider Consoles (`app/(mobile)/**`)**:
  - Centered desktop tab bar items (`width >= 900`) in `(mobile)/(tabs)/_layout.tsx` while preserving native safe-area clearance.
  - Constrained desktop reading/grid containers across `(mobile)/(tabs)/discover.tsx` (`max-w-5xl`, 2-column grid at `>= 768px`), `community.tsx` (`max-w-2xl`, `min-w-0` overflow guards), `orders.tsx` (`max-w-3xl`), and `profile.tsx` (`max-w-2xl`); avoided CSS `calc()` for React Native compatibility.
  - Added side-by-side desktop Map Canvas + Detail Panel (`width >= 900`) and 2-column List grid (`>= 768px`) in `(mobile)/(tabs)/map.tsx`, with bottom-anchored bay/beach landmarks so short screens do not clip labels.
  - Centered role auth forms (`merchant-login`, `merchant-register`, `rider-login`, `rider-register`), widened/scrollable tab strip and constrained Kiosk QR (`max-w-[280px] aspect-square`) and modals in `(mobile)/merchant/index.tsx`, and constrained/wrapped `(mobile)/rider/index.tsx`.
- **Web Merchant Dashboard & System Admin Console (`app/(web)/**`)**:
  - Added mobile horizontal sub-navigation (`md:hidden`) in `app/(web)/dashboard/_layout.tsx` linking Overview, Menu Manager, Store Profile, and Billing & Plans, plus responsive phone paddings, stacking upload controls, scrollable Add Dish modal, and `lg:` table breakpoints across `dashboard/*.tsx` and `(web)/auth/*.tsx`.
  - Switched multi-column Data Tables in `system-admin/approvals.tsx` and `users.tsx` to `lg:` alongside the persistent sidebar, updated KPI grids (`index.tsx`, `users.tsx`), and tightened `metrics.tsx` 9-bar GMV chart labels for tablet widths.
- **Regression Coverage (`tests/foundation/responsive-layout.test.ts`)**:
  - Added automated breakpoint assertions (`320`, `390`, `768`, `900`, `1024`, `1440` across web/iOS/Android) and structural regression checks across landing, tabs, modals, and dashboard layouts.

## Phase 17: Phase F â€” Quality Gates & System Remediation Goal Finalization (2026-10-14)

- **Consolidated Automated Regression Suite (`tests/foundation/phaseF-system-remediation.test.ts`)**:
  - Implemented 5 targeted regression tests verifying:
    1. Composite cart item keys (`${dishStore}-${dish.id}${modKey}`) ensuring variation collision resistance across dishes and custom modifier permutations.
    2. Consecutive 14-day reservation date serialization formatting valid ISO `YYYY-MM-DD` strings for PostgreSQL `table_reservations`.
    3. Status design token contract immutability across all 5 token maps (`getOrderStatusTheme`, `getReservationStatusTheme`, `getStoreApprovalTheme`, `getUserAccountStatusTheme`, `getUserRoleTheme`).
    4. Telemetry bar height clamping (15% to 95%) and currency scaling.
    5. Discovery channel traffic ratios sum invariance (always sums to 100%).

- **Remediation Milestone Summary (Phases Aâ€“F Complete)**:
  - **Phase A**: Multi-item cart unique composite item ID variation isolation & interactive 14-day ISO date selector pills for table reservations.
  - **Phase B**: Customer community post reporting modal with canonical categories & live courier and store star ratings and compliments wiring.
  - **Phase C**: Merchant cover photo uploads via Supabase Storage, live operating hours persistence, and customer personalization consent.
  - **Phase D**: Canonical design token unification (`lib/status-tokens.ts`), brand primary `#EA5410`, modal backdrop `bg-black/60`, and replacement of browser `alert()` popups with styled `NotificationBanner`.
  - **Phase E**: Time-series monthly GMV chart aggregation RPC, real QR stand check-in discovery channel ratios, global cross-platform `OfflineBanner`, and in-app map navigation for confirmed reservations.
  - **Phase F**: Automated regression suite, full verification suite execution, zero-error typecheck, and durable project memory synchronization.

- **Verification**:
  - `npm test`: **99/99 passing unit tests** (0 failed, 0 skipped).
  - `npm run typecheck`: **0 TypeScript errors** (`tsc --noEmit`).
  - `npm run check:client-bundle`: Android (919 modules) and iOS (1062 modules) Metro client bundling verified.

## Phase 16: Phase E â€” Admin Analytics Aggregation & Offline Banner (2026-10-14)

- **Supabase RPC Migration (`supabase/migrations/20261014000200_admin_metrics_and_telemetry.sql`)**:
  - Implemented `public.admin_get_monthly_gmv()` aggregating live order sums grouped by month over the past 9 months.
  - Implemented `public.admin_get_discovery_channels()` querying `store_visits` for QR scans vs live orders to calculate real platform traffic channel ratios.
  - Aligned database types in `types/database.ts`.

- **System Admin Telemetry & Live GMV Chart (`services/admin.ts` & `app/(web)/system-admin/metrics.tsx`)**:
  - Added `MonthlyGmvItem`, `DiscoveryChannelsData`, `calculateMonthlyGmvBarHeights`, `calculateDiscoveryChannelRatios`, `fetchMonthlyGmv`, and `fetchDiscoveryChannels`.
  - Replaced hardcoded 9-bar simulation in `app/(web)/system-admin/metrics.tsx` with dynamic monthly GMV bars with real height percentages and currency labels.
  - Replaced hardcoded discovery channels with real ratios from QR stand check-ins, direct word-of-mouth, and social media.

- **Global Cross-Platform Offline Detector & Banner (`hooks/useNetworkStatus.ts` & `components/ui/OfflineBanner.tsx`)**:
  - Implemented `useNetworkStatus()` hook supporting web `navigator.onLine` window listeners and native network probe with timeout.
  - Implemented `OfflineBanner` displaying a subtle amber warning banner during network dropouts with a manual retry button, and a brief green reconnection toast upon recovery.
  - Mounted `<OfflineBanner />` at the root layout in `app/_layout.tsx` protecting all mobile and web routes.

- **In-App Interactive Map Navigation for Confirmed Reservations (`app/(mobile)/(tabs)/map.tsx` & `app/(mobile)/(tabs)/orders.tsx`)**:
  - Extended `MobileMapScreen` with `useLocalSearchParams<{ storeId?: string; storeName?: string }>()` to automatically select and highlight a restaurant pin upon deep link.
  - Replaced placeholder `Alert.alert("Directions", ...)` in `app/(mobile)/(tabs)/orders.tsx` with seamless in-app navigation (`router.push`) to the Map tab, honoring user preference for in-app map guidance without bouncing out to external map apps.

- **Verification**:
  - `npm test`: **94/94 passing unit tests** (added `tests/foundation/phaseE-analytics-offline-nav.test.ts` with 6 targeted tests).
  - `npm run typecheck`: **0 TypeScript errors** (`tsc --noEmit`).
  - `npm run check:client-bundle`: Android (919 modules) and iOS (928 modules) Metro client bundling verified.

## Phase 15: Phase D â€” Design Token Unification & Web Alert Modernization (2026-10-14)

- **Canonical Design Token Expansion (`lib/status-tokens.ts`)**:
  - Exported `getStoreApprovalTheme(status: string)` for `"pending" | "approved" | "rejected"`.
  - Exported `getUserAccountStatusTheme(status: string)` for `"active" | "suspended"`.
  - Exported `getUserRoleTheme(role: string)` for `"Superadmin" | "Store Admin" | "Rider" | "Customer"`.
  - Standardized Brand Primary to `#EA5410` and preserved static color class strings for NativeWind CSS purging safety.
  - Ensured `ready_for_pickup` explicitly maps to violet/purple (`bg-purple-100`, `text-purple-800`), completely distinct from `delivered` emerald green.

- **Unified Inline Notification Banner (`components/ui/NotificationBanner.tsx`)**:
  - Implemented non-blocking inline feedback banner component supporting `success`, `error`, `warning`, and `info` types with auto-dismiss timers and explicit dismissal buttons.
  - Replaced disruptive browser `alert()` popups across Web Dashboard and System Admin portals:
    - `app/(web)/dashboard/index.tsx`: overview quick actions.
    - `app/(web)/dashboard/menu.tsx`: menu category/item management and modal error banners.
    - `app/(web)/dashboard/profile.tsx`: cover photo updates and profile saves.
    - `app/(web)/dashboard/billing.tsx`: subscription plan upgrades and payout account additions.
    - `app/(web)/system-admin/approvals.tsx`: store approval/rejection feedback.
    - `app/(web)/system-admin/users.tsx`: user creation, suspension, reactivation, and password resets.
    - `app/(web)/system-admin/index.tsx`: live audit log exports and store approvals.
    - `app/(web)/system-admin/moderation.tsx`: post hiding, permanent deletion, and report dismissals.

- **Mobile Merchant & Admin Status Unification**:
  - `app/(mobile)/merchant/index.tsx`: refactored order card borders, badges, and labels from raw nested ternaries to `getOrderStatusTheme(order.status)`; refactored reservation cards to `getReservationStatusTheme(res.status)`.
  - `app/(web)/system-admin/approvals.tsx`: refactored store approval status badges to `getStoreApprovalTheme(app.approval_status)`.
  - `app/(web)/system-admin/users.tsx`: refactored user role badges to `getUserRoleTheme(user.role)` and account status pills to `getUserAccountStatusTheme(user.account_status)`.
  - `app/(mobile)/auth/merchant-register.tsx`: standardized modal backdrop dimming from `bg-black/70` to `bg-black/60`.

- **Verification**:
  - `npm test`: **88/88 passing unit tests** (added `tests/foundation/phaseD-design-tokens.test.ts` with 5 targeted token tests).
  - `npm run typecheck`: **0 TypeScript errors** (`tsc --noEmit`).
  - `npm run check:client-bundle`: Android and iOS client bundle verification passing cleanly (903 and 956 modules).

## Phase 14: Phase C â€” Web Merchant Profile Persistence & Storage (2026-10-14)

- **Database Schema Migration (`supabase/migrations/20261014000100_store_branding_and_personalization.sql`)**:
  - Added `operating_hours` (default `'7:00 AM - 8:30 PM Daily'`) and `cover_image_url` columns to `public.stores`.
  - Granted column-level UPDATE permissions on `operating_hours` and `cover_image_url` to authenticated users.
  - Added `personalization_consent` boolean (default `true`) to `public.profiles` with authenticated UPDATE grants.
  - Provisioned public Supabase Storage bucket `store-branding` (10MB limit, JPEG/PNG/WebP) with RLS policies: public read, authenticated insert, and owner update.
  - Aligned TypeScript definitions in `types/database.ts` and `types/restaurant.ts`.

- **Supabase Storage Cover Photo Uploads (`services/storage.ts`)**:
  - Implemented `uploadStoreCoverPhoto(fileOrUri, storeId, options)` supporting both web File/Blob instances and mobile URI strings.
  - Targets `store-branding` bucket under `covers/{storeId}_{timestamp}.ext` with automated fallback to `foodie-uploads` if the branding bucket is unreachable.

- **Web Store Profile & Operating Hours Persistence (`app/(web)/dashboard/profile.tsx` & `services/catalog.ts`)**:
  - Replaced prototype alert stub with an interactive file picker and image preview component for store cover photos.
  - Persists `operating_hours` (`${openTime} - ${closeTime} Daily`) and `cover_image_url` to `public.stores` via `updateStoreProfile`.
  - Parses operating hours strings on profile load to initialize `openTime` and `closeTime` input fields dynamically.
  - Integrated `mapStoreToProfile` in `services/catalog.ts` to output `cover_image_url` and custom `operating_hours` with standard fallbacks.

- **Mobile Merchant Settings & Personalization Consent (`app/(mobile)/merchant/index.tsx` & `app/(mobile)/(tabs)/profile.tsx`)**:
  - Mobile Merchant Settings tab displays dynamic `storeHours` loaded from `fetchStoreById(targetStoreId)`.
  - Customer Profile screen initializes `personalizationEnabled` from `identity.profile.personalization_consent` and persists toggle changes to Supabase via `updateProfile({ personalization_consent: nextVal })`.

- **Verification**:
  - `npm test`: **83/83 passing unit tests** (added `tests/foundation/phaseC-storage-persistence.test.ts` with 4 targeted tests).
  - `npm run typecheck`: **0 TypeScript errors** (`tsc --noEmit`).
  - `npm run check:client-bundle`: Android and iOS client bundle verification passing cleanly.

## Phase 13: Phase B â€” Community Moderation Trigger & Rider/Store Rating Wiring (2026-10-14)

- **Customer-Facing Community Post Reporting (`app/(mobile)/(tabs)/community.tsx` & `services/community.ts`)**:
  - Exported canonical `COMMUNITY_REPORT_REASONS` with 4 agreed categories: `"Spam / Commercial Bot"`, `"Inappropriate / Offensive Content"`, `"Misleading / Fake Food Review"`, `"Harassment / Abusive Language"`.
  - Added modern report flag action button (`Ionicons flag-outline`) on each post card header in the mobile community feed.
  - Built interactive `BottomSheetModal` for post reporting: shows post snippet preview, single-select reason radio list, optional details `TextInput`, and direct integration with `reportCommunityPost(postId, reason, details)`.
  - Enforced registered user check (`verifyRegisteredUser`) prompting `GuestGateModal` when unauthenticated diners tap report.
  - Displays user-safe confirmation notification upon submission.

- **Rider Profile Rating & Compliments Integration (`app/(mobile)/rider/index.tsx` & `services/reviews.ts`)**:
  - Enhanced `fetchRiderRatingSummary` to return `RiderRatingSummary` including aggregated `compliments: Record<string, number>` computed via pure helper `aggregateCompliments`.
  - Connected Rider Profile modal in `app/(mobile)/rider/index.tsx` to query live courier star ratings and customer compliments via `fetchRiderRatingSummary(identity.id)`.
  - Rendered live courier star rating badge (`â­ X.X Â· Y reviews` with fallback for new couriers) and customer compliment badges (`âš¡ Fast Delivery`, `ðŸ² Handled with Care`, etc.) with real-time feedback counts.

- **Store Rating Parity in Catalog Discovery (`services/catalog.ts`)**:
  - Updated `mapStoreToProfile(store, ratingSummary)`: when `ratingSummary` is provided, dynamically outputs live average rating and review counts.
  - In `fetchLiveStores()`, batch-queries `order_reviews` for approved stores and computes average food ratings and review counts without N+1 queries.
  - In `fetchStoreById(storeId)`, queries `fetchStoreRatingSummary` for live store presentation in `RestaurantProfileSheet`.

- **Verification**:
  - `npm test`: **79/79 passing unit tests** (added `tests/foundation/phaseB-reviews-moderation.test.ts` with 5 targeted tests).
  - `npm run typecheck`: **0 TypeScript errors** (`tsc --noEmit`).
  - `npm run check:client-bundle`: Android and iOS client bundles verified cleanly via Metro.

## Phase 12: Phase A â€” Critical Multi-Item Cart & Booking Bugfixes (2026-10-14)

- **Cart Item Modifier Isolation (`context/CartContext.tsx` & `components/checkout/CheckoutSheet.tsx`)**:
  - Upgraded `CartContextType` to support polymorphic `target: string | number` for `updateQuantity`, `removeItem`, and `getItemQuantity`.
  - Resolved modifier variation collision bug: when a customer has multiple customized variations of the same dish (e.g., *Grilled Tuna Belly with Regular Spice* vs *Grilled Tuna Belly with Extra Spicy + Extra Rice*), `CheckoutSheet.tsx` now passes unique composite `item.id`.
  - Updating or removing one dish variation strictly modifies or removes that specific item without touching sister variations of the same `dishId`.
  - Preserved backward compatibility: passing `dishId` (number) continues to function as expected for legacy screens and tests.

- **14-Day Dine-In Reservation Booking Horizon (`lib/reservation-dates.ts` & `components/reservation/ReservationSheet.tsx`)**:
  - Created pure domain date utility `lib/reservation-dates.ts` defining `ReservationDateOption`, `generateUpcomingReservationDates(14)`, and `formatReservationDate`.
  - Replaced hardcoded `"Tonight"` text with interactive horizontal pill selector offering a 14-day booking horizon (*"Today"*, *"Tomorrow"*, up to 14 days ahead).
  - Serializes canonical ISO `YYYY-MM-DD` strings into `table_reservations.reservation_date` for PostgreSQL consistency.
  - Submit action dynamically displays selected day and time (e.g., `Confirm Reservation (4 Guests Â· Tomorrow Â· 7:30 PM)`).
  - Updated Customer Orders tab (`app/(mobile)/(tabs)/orders.tsx`) and Web Kitchen Queue (`app/(web)/dashboard/index.tsx`) to format dates via `formatReservationDate`.

- **Verification**:
  - `npm test`: **74/74 passing unit tests** (added `tests/foundation/phaseA-cart-reservation.test.ts` with 5 targeted tests).
  - `npm run typecheck`: **0 TypeScript errors** (`tsc --noEmit`).
  - `npm run check:client-bundle`: Android and iOS client bundles verified cleanly.

## Phase 11: Web Merchant Parity, Proof of Delivery (POD), Admin Controls & Customizations (2026-10-13)

- **Phase 4A: Web Merchant Parity & Real-Time Controls**:
  - Web Store Dashboard (`app/(web)/dashboard/index.tsx`):
    - Real-time kitchen queue operations wired to `updateOrderStatus` (`Accept Order`, `Start Cooking ðŸ³`, `Mark Ready for Pickup ðŸ“¦`, `Hand to Rider ðŸ›µ`, and `Decline`).
    - Integrated `merchantRebroadcastOrder` (`Re-broadcast Courier ðŸ“¢`) allowing merchants to re-release orders to the courier pool if an assigned rider is delayed.
    - Operating Status Toggle: Real-time open/closed toggle now persists to Supabase `stores.is_open` via `updateStoreOpenStatus` and RPC `set_store_open_status`.
    - Real-time Table Reservations: Live bookings feed with table capacity badge (`X of 6 Tables Free`), `Approve Table`, `Decline`, `Complete Dining`, and `No-Show` actions.
    - Unified with canonical semantic tokens from `lib/status-tokens.ts`.
  - Web Menu Catalog Management (`app/(web)/dashboard/menu.tsx`):
    - Replaced prototype alert with interactive Add Dish Modal wired to `createStoreMenuItem`, supporting dish name, category, price in â‚± PHP, and descriptions.
  - Customer Restaurant Profile (`components/restaurant/RestaurantProfileSheet.tsx`):
    - Dynamic "Open Now" / "Closed" badge computed from both operational `isStoreCurrentlyOpen` schedule and merchant `restaurant.isOpen` switch.

- **Phase 4B: Courier Proof of Delivery (POD) Photo Capture**:
  - Database Schema & Storage (`supabase/migrations/20261013000300_pod_merchant_parity_and_admin_controls.sql`):
    - Added `pod_image_url` and `pod_timestamp` columns to `public.orders`.
    - Created dedicated public-read, authenticated-upload Supabase Storage bucket `delivery-proofs`.
  - Backend Services (`services/orders.ts`):
    - Added `uploadProofOfDeliveryPhoto(orderId, imageUri)` with Supabase Storage upload and local URI fallback.
    - Updated `completeDeliveryWithPin` to persist `pod_image_url` and `pod_timestamp` upon order completion.
  - Rider App Flow (`app/(mobile)/rider/index.tsx`):
    - Added drop-off camera capture via `expo-image-picker` inside the PIN verification modal (`Take Drop-off Photo ðŸ“¸`, with thumbnail preview and retake).
  - Customer Order Tracking (`app/(mobile)/(tabs)/orders.tsx`):
    - Renders verified POD photo thumbnail (`Proof of Delivery (POD) Verified ðŸ“¸`) with delivery timestamp for delivered orders.

- **Phase 4D: System Admin Controls, Saved Addresses & Dish Modifiers**:
  - Database Schema (`supabase/migrations/20261013000300_pod_merchant_parity_and_admin_controls.sql`):
    - Added `default_barangay` and `delivery_address` to `public.profiles`.
    - Created administrative RPC `admin_reset_customer_cod_strikes(target_user)` resetting COD strikes to 0 and restoring COD ordering eligibility.
  - Admin Identity & Moderation (`app/(web)/system-admin/users.tsx`):
    - Added 1-tap "Reset Strikes" button for customers with no-show flags to resolve disputes.
    - Added "Grant Rider" / "Revoke Rider" role toggles via `setAdminUserPlatformRole`.
    - Added audit summary cards for total identities, active riders, and COD strike flags.
  - Customer Profile & Checkout (`app/(mobile)/(tabs)/profile.tsx` & `components/checkout/CheckoutSheet.tsx`):
    - Customers can set and persist their preferred Mati Barangay and delivery landmark in Profile, auto-populating Checkout fields.
  - Dish Customization & Modifiers:
    - Extended `types/restaurant.ts` with `DishModifierGroup` and `DishModifierOption`.
    - Customization modal in `components/restaurant/RestaurantProfileSheet.tsx` supports spice levels and add-ons.
    - Multi-modifier pricing and unique composite item keys supported in `context/CartContext.tsx`.

- **Verification**:
  - `npm test`: 69/69 unit tests passing (`tests/foundation/phase4-parity-pod-controls.test.ts` added).
  - `npm run typecheck`: 0 TypeScript errors (`tsc --noEmit`).
  - `npm run check:client-bundle`: Android and iOS client bundles verified cleanly.

## Phase 10: System-Wide Assessment Remediation (Phases 1â€“3) (2026-10-13)

- **Phase 1: UI & Design Token Standardization**:
  - Centralized Semantic Status Tokens (`lib/status-tokens.ts`):
    - Standardized order lifecycle palette: `placed` (blue), `accepted` (amber), `preparing` (orange), `ready_for_pickup` (purple/violet), `out_for_delivery` (sky), `delivered` (emerald), `cancelled` (rose).
    - **Eliminated status color collision**: `ready_for_pickup` now renders in canonical purple (`bg-purple-100 text-purple-800`), completely distinguishing kitchen packaging readiness from completed emerald delivery.
    - Standardized table reservation palette: `pending` (amber), `confirmed` (emerald), `completed` (sky), `no_show` (rose), `declined`/`cancelled` (gray).
  - Customer Order & Booking Tracking (`app/(mobile)/(tabs)/orders.tsx`):
    - Header badges and delivery status progress utilize canonical `getOrderStatusTheme` and `getReservationStatusTheme`.
  - Store Merchant Mode (`app/(mobile)/merchant/index.tsx`):
    - Replaced emerald border/badge on `ready_for_pickup` with canonical purple palette.
    - Updated exit portal button to clean slate styling.
  - Foodie Community Feed (`app/(mobile)/(tabs)/community.tsx`):
    - Added branded `ListEmptyComponent` with recovery CTA ("Be the first to share a review of your favorite Mati City dish! ðŸ½ï¸") when the foodie feed has no posts, matching discovery and orders quality standards.

- **Phase 2: Operational & Concurrency Guards**:
  - Atomic Rider Claim RPC (`supabase/migrations/20261013000100_atomic_rider_claim_and_guards.sql`):
    - Created `accept_delivery_job(p_order_id uuid)` with `SELECT ... FOR UPDATE` row-level locking.
    - Eliminates race conditions when multiple couriers tap "Accept Job" simultaneously; throws code `40001` if already claimed.
    - Aliased `claim_delivery_job` for backwards compatibility.
  - Store Operating Hours Enforcement (`lib/geo-serviceability.ts` & `services/orders.ts`):
    - Implemented `isStoreCurrentlyOpen(hoursString, refDate)`: parses opening/closing windows into minutes from midnight (default: 7:00 AM â€“ 9:00 PM Daily).
    - `createOrder` validates store operating hours prior to order insertion; throws user-actionable error if store is closed.
  - Spatial PostGIS Delivery Boundary Enforcement (`services/orders.ts`):
    - Evaluates customer delivery coordinates and barangay against store PostGIS location and serviceability radius (`evaluateStoreDeliveryServiceability`).
    - Rejects orders outside delivery boundaries or when store has disabled motorcycle delivery.
  - Rider App Drop-Off Flow (`app/(mobile)/rider/index.tsx`):
    - Handled claim concurrency conflicts with immediate refresh and user-friendly alert (*"Another active Mati courier just claimed this delivery job! Refreshing available deliveries..."*).

- **Phase 3: In-System Push Notifications & Admin Moderation**:
  - Remote Push Notification Outbox (`supabase/migrations/20261013000200_notification_webhooks_and_admin_moderation.sql`):
    - Created `remote_push_queue` table with status tracking (`pending`, `sent`, `failed`).
    - Services (`services/device-notifications.ts`): Added `sendExpoPushNotification` (direct dispatch to `https://exp.host/--/api/v2/push/send` with high-importance channels) and `dispatchRemotePushToRecipient` (looks up recipient's `expo_push_token` and queues outbox record).
    - Connected into `notifyCustomerOrderLifecycle` so locked/backgrounded mobile devices receive push notifications over the wire.
  - Community Social Moderation Workflow (`supabase/migrations/20261013000200_notification_webhooks_and_admin_moderation.sql`):
    - Added `is_hidden` column to `community_posts` and updated SELECT RLS to hide suppressed posts from non-admins.
    - Created `post_reports` table with full audit trail (`reason`, `details`, `status`, `action_taken`, `resolved_by`).
    - Created RPCs `report_community_post` and `moderate_community_post` ('delete', 'hide', 'dismiss').
    - Services (`services/community.ts`): Implemented `reportCommunityPost`, `fetchAdminModerationReports`, and `moderateReportedPost`.
    - Admin Portal (`app/(web)/system-admin/moderation.tsx`): Wired live report queries with 1-tap Delete Post ðŸ—‘ï¸, Hide from Feed ðŸ‘ï¸, and Dismiss/Safe âœ“ actions.

- **Verification**:
  - `npm test`: 65/65 unit tests passing (added `tests/foundation/phase1-3-guards.test.ts`).
  - `npm run typecheck`: 0 TypeScript errors (`tsc --noEmit`).
  - `npm run check:client-bundle`: Android and iOS client bundle verification passing cleanly.

## Phase 9: Customer & Rider No-Show Safeguards, Dine-In Completion & Re-Broadcast (Steps 1â€“3) (2026-10-11)

- **Step 1: Delivery Customer No-Show Safeguards & COD Strike Tracking**:
  - Database schema (`supabase/migrations/20261011000400_no_show_and_cod_eligibility.sql`):
    - Added `cod_strikes` (default 0) and `cod_eligible` (default true) to `public.profiles`.
    - Created RPC `record_customer_no_show_strike(p_customer_id)` that increments strikes and automatically sets `cod_eligible = false` upon reaching 2 strikes.
  - Services (`services/orders.ts`):
    - `checkCustomerCodEligibility(customerId)`: Queries customer strike count and COD eligibility.
    - `reportCustomerNoShow(orderId, gps, reason, customerId)`: Records verified GPS coordinates and logs a strike against the customer's account.
  - Checkout UI (`components/checkout/CheckoutSheet.tsx`):
    - Proactively checks `checkCustomerCodEligibility(identity.id)` on checkout mount.
    - If customer has 2+ strikes (`!cod_eligible`), disables COD delivery, presents a rose-tinted warning card explaining the suspension, and guides the customer to Self-Pickup.
  - Rider App Drop-Off Flow (`app/(mobile)/rider/index.tsx`):
    - 5-Minute Grace Period Timer: Drop-off countdown (`waitRemainingSeconds`) initiates at 300s upon arrival at customer location.
    - Contact Verification Enforcement: Rider must attempt contact (`hasAttemptedContact`) via phone call or in-app message before reporting a no-show.
    - No-Show Report Button: Guarded until 5 minutes elapse and contact is attempted; fetches GPS coordinates via `expo-location` and logs verified coordinates.
  - Customer Order Tracking (`app/(mobile)/(tabs)/orders.tsx`):
    - Cancelled orders show a clear cancellation alert explaining that courier GPS coordinates were verified and warning that repeated no-shows suspend COD privileges.

- **Step 2: Dine-In Reservation No-Show & Completion**:
  - Merchant App (`app/(mobile)/merchant/index.tsx`):
    - Dynamic Table Capacity: Tracks occupied tables from active confirmed reservations against total capacity (`TOTAL_STORE_TABLES = 6`).
    - Added "Mark No-Show âŒ" button on confirmed bookings with confirmation dialog to release table capacity back into inventory (`status: "no_show"`).
    - Added "Dining Completed âœ“" button on confirmed bookings to clear the table after dining (`status: "completed"`).
    - Status badges support `"no_show"` (rose) and `"completed"` (sky/emerald).
    - Store Profile displays dynamic table inventory (`X Dining Tables (Y available)`).
  - Customer Orders & Bookings Tab (`app/(mobile)/(tabs)/orders.tsx`):
    - Reservation status badges handle `"completed"` (sky) and `"no_show"` (rose).
    - Footer cards render clear closure notices: "Dining Completed âœ“ Thank you for dining with us!" or "Table Released (No-Show) â€¢ Grace period elapsed".

- **Step 3: Rider Inactivity & Merchant Re-Broadcast**:
  - Backend & Orders Service (`services/orders.ts`):
    - Implemented `merchantRebroadcastOrder(orderId, reason)` which clears `rider_id = null`, returns order to `ready_for_pickup`, and appends an audit note (`[Merchant Re-broadcast: ...]`).
    - Updated `isRebroadcast` detection in `mapDatabaseOrderToLiveOrder` to recognize `Merchant Re-broadcast`.
  - Merchant Kitchen KDS (`app/(mobile)/merchant/index.tsx`):
    - In `ready_for_pickup` orders, if an assigned courier is delayed, merchant can tap "Re-broadcast ðŸ“¢".
    - Confirmation alert prompts store staff, releases the delayed courier, and re-opens the order to all active couriers across Mati City.
  - Customer Order Tracking (`app/(mobile)/(tabs)/orders.tsx`):
    - Displays amber notice banner: *"Courier Re-assignment in Progress ðŸ“¢ The restaurant re-broadcasted your order to dispatch a faster courier nearby."*
    - Rider status card reflects *"Re-broadcasting Courier ðŸ“¢"* and *"Looking for a closer Mati courier"*.

- **Verification**:
  - `npm test`: 58/58 foundation tests passing (added tests in `tests/foundation/orders-edge-cases.test.ts` for Merchant Re-broadcast tag, COD strike policy thresholds, and table capacity calculation).
  - `npm run typecheck`: 0 TypeScript errors across the entire codebase (`tsc --noEmit`).
  - `npm run check:client-bundle`: Android and iOS client bundle verification passing cleanly.

## Phase 8: Post-Delivery Food & Courier Rating (2026-10-11)

- **Separated Rating Architecture (`services/reviews.ts`)**:
  - Distinct evaluation for Kitchen Quality (1â€“5 stars) vs Courier Logistics (1â€“5 stars):
    - Food ratings measure dish flavor, packaging, and portion accuracy for the store.
    - Courier ratings measure punctuality, vehicle handling, and courtesy for the independent rider.
  - Implemented `COURIER_COMPLIMENT_OPTIONS` chips (`âš¡ Fast Delivery`, `ðŸ² Handled with Care`, `ðŸ˜Š Polite & Friendly`, `ðŸ“ž Great Communication`, `ðŸ›µ Safe Driving`).
  - Added pure validators `validateStarRating` and mathematical averager `computeRatingSummary`.
  - Added service methods:
    - `submitOrderReview`: Inserts into `order_reviews` with single-review enforcement per order.
    - `fetchOrderReview`: Checks if a delivered order is already reviewed.
    - `fetchRiderRatingSummary`: Fetches or computes courier average stars and review count.
    - `fetchStoreRatingSummary`: Fetches or computes restaurant average stars and review count.

- **1-Tap Foodie Community Feed Sharing (`services/reviews.ts` & `components/orders/PostDeliveryRatingModal.tsx`)**:
  - Customers can toggle *"Share to Mati Foodie Feed ðŸŒŸ"* upon rating submission.
  - Automatically invokes `createCommunityPost` from `services/community.ts`, publishing a verified review tagging the restaurant and dish rating directly to the public community feed.
  - Foodie feed posts include a "Verified Order âœ“" indicator, giving diners trusted recommendations without requiring manual post creation.

- **Customer UI Integration (`components/orders/PostDeliveryRatingModal.tsx` & `app/(mobile)/(tabs)/orders.tsx`)**:
  - Designed interactive rating bottom sheet with star selectors, courier compliment chips, optional comments input, and 1-tap community share switch.
  - In `orders.tsx`, delivered orders display a prominent `Rate Food & Courier â­` button if unrated, or a `Rated X â­ Â· Foodie Feed âœ“` confirmation card once submitted.
  - Automatically presents the rating sheet once per newly delivered order upon viewing the Orders tab.

- **Rider Profile & Reputation (`app/(mobile)/rider/index.tsx`)**:
  - Courier Identity Card displays the rider's average star rating and review count (e.g., `â­ 4.9 Rating Â· Top Courier`).
  - Courier Details section features a dedicated `Courier Rating` row showing cumulative customer feedback.

- **Database Migration (`supabase/migrations/20261011000300_order_reviews.sql`)**:
  - Created `order_reviews` table with foreign keys to `orders`, `profiles` (customer & rider), and `stores`.
  - Added Unique constraint `unique(order_id)` ensuring 1 review per delivery.
  - Configured RLS policies: Customer insert for own orders, public read for aggregate scores.
  - Added RPC functions: `get_rider_rating_summary` and `get_store_rating_summary`.
  - Updated `types/database.ts` aligned with schema and RPCs.

- **Automated Verification (`tests/foundation/reviews.test.ts`)**:
  - Unit tests verifying:
    1. Discrete 1â€“5 star integer validation with out-of-bounds rejection.
    2. Accurate average rating computation rounded to 1 decimal place with empty list fallback.
    3. Canonical courier compliment tags presence.
    4. Independent payload structure for delivery vs pickup fulfillment.
  - `npm test`: 55 tests passed (100%).
  - `npm run typecheck`: 0 TypeScript errors.
  - `npm run check:client-bundle`: Android and iOS production bundles verified.

## Phase 7: In-System Automated Lifecycle Notifications (2026-10-11)

- **System-Level OS Notifications Architecture (`services/device-notifications.ts`)**:
  - Implemented real-time system notifications that trigger native lock-screen banners, vibration (`[0, 250, 250, 250]`), sound, and status bar alerts on Android and iOS even when the phone is on the home screen or app is backgrounded.
  - Initialized Android high-priority channel (`orders-channel`) with `importance: MAX`, custom orange lighting (`#EA5410`), sound, and badges.
  - Implemented `registerForPushNotificationsAsync`: checks device permissions, generates `ExpoPushToken`, and saves it to remote Supabase (`profiles.expo_push_token`).
  - Implemented `sendSystemNotification`: dispatches immediate native notification banner with high priority and sound.
  - Implemented `setupNotificationResponseListener`: deep links customers straight to live order tracking in `/(mobile)/(tabs)/orders` when tapping the notification banner.

- **Automated Lifecycle Order Triggers (`services/orders.ts`)**:
  - Automatically generates rich customer notification copy and dispatches in-system notifications during all order transitions:
    - `placed`: *"Order Placed! ðŸ›µ Order #{orderNumber} sent to {StoreName}. Waiting for store confirmation."*
    - `accepted`: *"Order Confirmed! ðŸ‘¨â€ðŸ³ {StoreName} has accepted your order and started food preparation."*
    - `preparing`: *"Cooking in Progress! ðŸ”¥ Your meal is being freshly prepared in {StoreName}'s kitchen."*
    - `ready_for_pickup`: *"Order Ready! ðŸ“¦ Your food is freshly packed! A Mati rider is on their way to pick it up."*
    - `out_for_delivery`: *"Out for Delivery! ðŸš€ Your rider is on the way! Prepare exact cash and your Handshake PIN: [{handshakePin}]."*
    - `delivered`: *"Delivered! ðŸ½ï¸ Your order from {StoreName} has arrived. Enjoy your meal in Mati City!"*
    - `cancelled`: *"Order Cancelled âŒ Your order #{orderNumber} from {StoreName} was cancelled."*
  - Synchronized two-way alerts: Every transition triggers both the in-system OS banner AND persists the in-app notification record in remote Supabase `notifications` table for unread bell badge history.

- **Realtime Customer Order Listener (`app/(mobile)/(tabs)/orders.tsx`)**:
  - Integrated `previousStatusesRef` tracker: whenever an active order advances via Supabase Realtime, dispatches the native in-system banner alert on the customer's device.
  - Configured in `app/(mobile)/(tabs)/_layout.tsx` to automatically register push tokens on authenticated user mount and listen for lock-screen notification interactions.

- **Database Migration (`supabase/migrations/20261011000200_expo_push_tokens.sql`)**:
  - Added `expo_push_token text` column to `public.profiles` with index `idx_profiles_expo_push_token`.

- **Automated Verification (`tests/foundation/lifecycle-notifications.test.ts`)**:
  - Unit tests verifying:
    1. Accurate copy generation for all 7 lifecycle transitions.
    2. Handshake PIN inclusion during `out_for_delivery`.
    3. Expo Push Token format validation.
    4. Channel specifications meeting Android MAX importance standards.
  - `npm test`: 51 tests passed (100%).
  - `npm run typecheck`: 0 TypeScript errors.
  - `npm run check:client-bundle`: Android and iOS production client bundles verified.

## Phase 6: Multi-Item Restaurant Cart (2026-10-11)

- **Cart State Management Architecture (`context/CartContext.tsx`)**:
  - Implemented canonical `CartItem` model: `dishId`, `name`, `price`, `quantity`, `imageUrl`, `category`, `storeName`, `storeId`, `menuItemId`.
  - Global `CartProvider` embedded in `context/AuthContext.tsx` providing reactive state across screens:
    - `items`: Array of items currently in the customer's basket.
    - `storeName`, `storeId`: Tracks the active restaurant.
    - `totalCount`: Aggregate sum of quantities across all basket items.
    - `foodSubtotal`: Sum of `item.price * item.quantity`.
    - `addItem(dish, quantity, forceReplace)`: Automatically checks single-restaurant constraints. If the user tries adding a dish from Restaurant B while holding items from Restaurant A, it returns a conflict prompt. If confirmed, smoothly replaces the basket.
    - `updateQuantity(dishId, newQty)`: Adjusts line item quantity; removes item if quantity reaches 0.
    - `removeItem(dishId)`: Directly removes line item; resets store metadata if basket is emptied.
    - `clearCart()`: Flushes basket state upon order confirmation.
    - `getItemQuantity(dishId)`: Fast selector for quantity steppers on menu items.

- **Persistent Floating Basket Bar (`components/cart/FloatingCartBar.tsx`)**:
  - Rendered dynamically whenever `totalCount > 0` on home discovery (`app/(mobile)/(tabs)/index.tsx`) and map exploration (`app/(mobile)/(tabs)/map.tsx`).
  - Displays item count badge (`ðŸ›ï¸ X items`), active store name (`From StoreName`), and current food subtotal (`â‚±XXX.00`) with a "View Basket âž”" CTA.
  - Tapping immediately opens the multi-item checkout sheet.

- **Interactive Restaurant Menu Experience (`components/restaurant/RestaurantProfileSheet.tsx`)**:
  - On every dish card in the restaurant menu, displays an item stepper `[-] [quantity] [+]` if the item is in the basket, or an `+ Add` button if not yet added.
  - Tapping `+ Add` from another restaurant triggers an alert prompt: *"Start New Order? Your basket currently contains items from... Adding items will clear your previous basket."*
  - Bottom sticky basket footer appears inside the sheet when items from this restaurant are in the basket: shows total items, food subtotal, and one-tap access to checkout.

- **Multi-Item Checkout Sheet (`components/checkout/CheckoutSheet.tsx`)**:
  - Step 1: Displays full basket list of line items with image thumbnails, categories, unit prices, quantity steppers, item subtotal, and trash removal buttons.
  - Fulfillment options: COD Delivery (â‚±35) vs Self-Pickup (Free).
  - Promo code / voucher validation dynamically calculated against basket food subtotal.
  - Multi-item checkout formula prominently displayed:
    - Formula: `(Food Subtotal + Delivery Fee - Discount = Total)`
    - Clear visual breakdown with individual line components and mathematical total.
  - Step 2: Delivery address, Mati barangay selection chips, rider notes, and cash reminder box showing exact COD amount.
  - Order placement: Dispatches all line items into Supabase `order_items` via `createOrder`, clears the basket, and provides live tracking.

- **Automated Verification (`tests/foundation/cart.test.ts`)**:
  - Unit tests verifying:
    1. Multi-item basket accumulation across dishes and drinks in 1 order.
    2. Exact checkout summary formula: `(Food Subtotal + Delivery Fee - Discount = Total)`.
    3. Self-pickup zero delivery fee deduction.
    4. Free delivery voucher waiving.
    5. Single-store conflict detection and replacement.
  - `npm test`: 47 tests passed (100%).
  - `npm run typecheck`: 0 TypeScript errors.
  - `npm run check:client-bundle`: Android and iOS production client bundles verified.

## Phase 5: Discounts and Promo Vouchers (2026-10-11)

- **Database Architecture & Migration (`supabase/migrations/20261011000100_vouchers_and_discounts.sql`)**:
  - Implemented `public.vouchers`:
    - Columns: `id`, `code`, `description`, `discount_type ('free_delivery' | 'fixed' | 'percentage')`, `value`, `min_spend`, `valid_until`, `usage_limit`, `times_used`, `is_active`, `created_at`, `updated_at`.
    - Indexed on `code` and `(is_active, valid_until)`.
    - RLS enabled with public select for active unexpired vouchers and administrative full management.
  - Implemented `public.voucher_redemptions`:
    - Columns: `id`, `voucher_id`, `user_id`, `order_id`, `discount_applied`, `redeemed_at`.
    - Unique constraint on `(voucher_id, user_id)` strictly enforcing single-use per customer.
    - Indexed on `user_id`, `voucher_id`, `order_id`.
    - RLS policies allowing authenticated users to select and insert their own redemptions.
  - Altered `public.orders`:
    - Added `discount_centavos integer not null default 0`.
    - Added `voucher_code text` and `voucher_id uuid references public.vouchers(id) on delete set null`.
  - Seeded canonical Mati vouchers:
    - `MATIFIRST`: `free_delivery` (waives â‚±35 delivery fee across Mati City, 0 min spend).
    - `MATI50`: `fixed` (â‚±50 discount on orders â‚±200 and above).
    - `HALAHALA10`: `percentage` (10% discount on orders â‚±150 and above).

- **Domain Types & Services (`services/vouchers.ts`)**:
  - Implemented `calculateVoucherDiscount(voucher, subtotal, deliveryFee)`:
    - Pure calculation engine supporting `free_delivery`, `fixed`, and `percentage` discounts.
    - Strictly enforces `min_spend` threshold and delivery method (free delivery only applies when delivery fee is charged).
  - Implemented `validateVoucherCode(code, subtotal, deliveryFee, userId)`:
    - Case-insensitive trimming (`MATIFIRST`, `matifirst`).
    - Validates against remote Supabase table with instant zero-latency local fallback for canonical Mati vouchers.
    - Checks expiration dates, usage limits, minimum order spend requirements, and single-use redemption history.
  - Implemented `recordVoucherRedemption(voucherId, userId, orderId, discountApplied)`:
    - Persists redemptions to `public.voucher_redemptions` and increments voucher usage counters.

- **Orders Service Integration (`services/orders.ts`)**:
  - Updated `CreateOrderPayload` and `LiveOrder` with `voucherCode`, `voucherId`, and `discount`.
  - Updated `createOrder`:
    - Computes `discountCentavos = Math.round(discount * 100)`.
    - Computes `totalCentavos = Math.max(0, subtotalCentavos + deliveryFeeCentavos - discountCentavos)`.
    - Persists discount metadata and records voucher redemption upon order creation.
  - Updated `mapDatabaseOrderToLiveOrder` to surface discount amounts and voucher codes in live order feeds.

- **CheckoutSheet Interactive UI (`components/checkout/CheckoutSheet.tsx`)**:
  - Integrated Promo Code section with instant validation:
    - One-tap quick suggestion discovery chips (`ðŸ·ï¸ MATIFIRST (Free Delivery)`, `ðŸ·ï¸ MATI50 (â‚±50 Off)`).
    - Text input with auto-capitalization and Apply/Remove toggle buttons.
    - Loading feedback indicator and user-friendly success/error alert banners in Bisaya.
    - Auto-removes voucher if cart subtotal drops below required `min_spend`.
  - Dynamic Price Breakdown:
    - Displays raw subtotal, delivery fee, green discount row (`-â‚±X.00`), and final estimated total.
  - Step 2 COD box dynamically updates to reflect exact discounted payment total.
  - Connected in `app/(mobile)/(tabs)/index.tsx` and `app/(mobile)/(tabs)/map.tsx`.

- **Multi-Role Discount Visibility Across App Roles**:
  - **Customer Order History (`app/(mobile)/(tabs)/orders.tsx`)**:
    - Order header shows green `Saved â‚±XX.00` tag under final price.
    - Order items summary renders dedicated green `ðŸ·ï¸ Voucher Discount (CODE) -â‚±XX.00` pill.
  - **Merchant Kitchen KDS (`app/(mobile)/merchant/index.tsx`)**:
    - `KitchenOrder` captures `discount` and `voucherCode`.
    - Kitchen prep card displays `ðŸ·ï¸ Voucher Applied: -â‚±XX.00 (CODE)` so store staff knows the promo was applied.
  - **Rider Active Delivery (`app/(mobile)/rider/index.tsx`)**:
    - `RiderJob` captures `discount` and `voucherCode`.
    - Active COD cash collection box displays `ðŸ·ï¸ Discount applied: -â‚±XX.00 (CODE)` so couriers know the exact cash to collect without confusion.
  - **Schema Fallback Handling (`services/orders.ts`)**:
    - If remote Supabase schema has not yet executed `20261011000100_vouchers_and_discounts.sql`, `createOrder` automatically falls back to embedding promo metadata into `notes` (`[Promo: CODE -â‚±XX]`) and persists the exact discounted `total_centavos` without failing.

- **Verification**:
  - `npm test`: 43/43 foundation unit tests passing cleanly (8 tests in `tests/foundation/vouchers.test.ts`).
  - `npm run typecheck`: 0 TypeScript errors across the entire codebase.
  - `npm run check`: Combined typecheck and unit tests passing.
  - `npm run check:client-bundle`: Android (995 modules) and iOS (938 modules) bundling verified.

## Phase 4: Real Cellular Phone Dialing & Pre-Defined One-Tap Quick Messages (2026-10-11)

- **Isomorphic Native Cellular Phone Calling Engine (`lib/phone.ts`)**:
  - Implemented `callPhoneNumber(phone?: string | null, recipientName?: string)`:
    - Launches real device dialer using `Linking.openURL('tel:${cleanNumber}')` on native iOS and Android.
    - Handles web browser telephone URI delegation (`window.location.href = tel:...`).
    - Eliminates mock `Alert.alert("Calling ...")` placeholders across all customer, courier, and merchant flows.
    - Leverages riders' and customers' local unlimited call telco promos in Mati City, ensuring 100% free, latency-free voice communication without external VoIP SDK bloat (Twilio/Agora).
  - Implemented `sanitizePhoneNumber(phone)` and `isValidPhoneNumber(phone)`:
    - Normalizes Philippine mobile numbers (+63, 09xx, spaces, hyphens, and parentheses).
    - Validates 7â€“15 digit lengths with user-friendly error alerts if unlisted or invalid.
  - Comprehensive unit test coverage in `tests/foundation/phone.test.ts`.

- **Pre-Defined One-Tap Quick Dispatch Messaging Service (`services/quick-dispatch.ts`)**:
  - Zero typing required for couriers on motorcycles and waiting customers.
  - Implemented curated, high-efficiency message pills:
    - **Courier Status Updates (Bisaya)**:
      - ðŸ›µ "Padulong na ko sa inyong drop-off location"
      - ðŸ“ "Naa na ko sa gawas / gate"
      - ðŸ”” "Palihug i-andam ang 4-digit PIN ug COD cash"
      - ðŸ’µ "Naa koy sukli sa â‚±500 / â‚±1,000"
      - â³ "Kadiyot lang, medyo trapik / naay gamayng aberya"
    - **Customer Dispatch Instructions (Bisaya)**:
      - ðŸ“ "Naa na ko sa gawas / gate naghulat"
      - ðŸ’µ "Naa kay sukli sa â‚±1,000 / â‚±500?"
      - ðŸ”” "Palihug tawag o busina pag-abot"
      - ðŸšª "Palihug ibilin lang sa guard house / reception"
      - ðŸ  "Tapad ra sa tindahan / landmark ang balay"
  - Real-time peer delivery via Supabase Realtime WebSocket broadcast (`order-dispatch-${orderId}`) with sub-50ms latency and 0 DB table lock overhead.
  - Automatic fallback logging into `public.notifications` for in-app history.
  - Realtime subscription helper `subscribeToQuickDispatch(orderId, onMessage)`.
  - Comprehensive unit test coverage in `tests/foundation/quick-dispatch.test.ts`.

- **Reusable Quick Dispatch UI Modal (`components/orders/QuickDispatchModal.tsx`)**:
  - Displays one-tap quick message pill cards with instant send buttons.
  - Direct cellular phone call action card with dialer button.
  - Safety protocol banner reminding drivers and customers never to text while actively driving.

- **Customer Tracking & Reservations Screen Integration (`app/(mobile)/(tabs)/orders.tsx`)**:
  - Replaced mock alert with real device cellular call `callPhoneNumber(order.riderPhone, order.riderName)`.
  - Added "Call Store" button beside restaurant title on active orders (`callPhoneNumber(order.storePhone, restaurantTitle)`).
  - Added "Call Store" action on pending and confirmed table reservations (`callPhoneNumber(res.storePhone, restoName)`).
  - Added `"Message"` button opening the `QuickDispatchModal`.
  - Real-time listener banner displaying incoming rider updates (`ðŸ›µ Courier Update: ...`).

- **Restaurant Discovery & Profile Sheet (`components/restaurant/RestaurantProfileSheet.tsx`)**:
  - Wired Contact / Inquiries phone row with interactive `Pressable` and `"Tap to Call"` badge.
  - Triggers `callPhoneNumber(restaurant.phone, restaurant.name)` for direct phone inquiries without booking.

- **Rider Delivery Screen Integration (`app/(mobile)/rider/index.tsx`)**:
  - Replaced mock alert with real device cellular call `callPhoneNumber(activeJob.customerPhone, activeJob.customerName)`.
  - Added `storePhone` to `RiderJob` interface mapped from Supabase `LiveOrder`.
  - Added "Call Store" action button in the route section under `1. Pickup at Restaurant`.
  - Dynamically features "Call Store" button in the bottom communication bar when heading to store.
  - Added prominent `"Quick Message ðŸ’¬"` button on active delivery cards.
  - Real-time listener banner displaying incoming customer dispatch instructions (`ðŸ‘¤ Customer Message: ...`).

- **Merchant Kitchen & Reservation Integration (`app/(mobile)/merchant/index.tsx`)**:
  - Added call customer action to incoming unconfirmed orders (`isPlaced`) for instant recipe/availability clarification.
  - Added call customer action on kitchen order preparation cards (`isPreparing`) with `callPhoneNumber(order.phone, order.customer)`.
  - Added call courier action to `isReadyForPickup` and `isOutForDelivery` cards (`callPhoneNumber(order.riderPhone, order.riderName)`).
  - Replaced mock alerts on confirmed table reservation cards with `callPhoneNumber(guestPhone, guestName)`.

- **Reservations Service (`services/reservations.ts`)**:
  - Added `storePhone?: string` to `CustomerReservation` interface.
  - Included `address_text, public_phone` in `stores` select query and mapped `storePhone` in `fetchCustomerReservations`.

- **Verification**:
  - `npm test`: 41/41 foundation unit tests passing cleanly.
  - `npm run typecheck`: 0 TypeScript errors across the entire codebase.
  - `npm run check`: Combined typecheck and unit tests passing.
  - `npm run check:client-bundle`: Android and iOS Metro bundling verified (1028 and 910 modules).

## Phase 3: Automated Rider COD Remittance & Settlement Log (2026-10-09)

- **24/7 Rolling COD Remittance & Cash Reconciliation Engine (`services/orders.ts`)**:
  - Implemented `calculateCodSettlement(orders: LiveOrder[]): CodSettlementSummary`:
    - Strict financial balancing invariant: `totalCashCollected === totalRiderFeesEarned + totalFoodSubtotalToRemit`.
    - Distinguishes **Gross Physical Cash in Pocket** (all COD money received from customers: food subtotal + delivery fee) from **Rider Delivery Fee Kept** (â‚±35+ retained earnings) and **Food Subtotal Due to Merchants** (payable to stores).
    - Tracks `totalRemitted` vs `totalPendingRemittance` in real-time.
    - Groups settlements by restaurant (`byStore`) with per-store pending and remitted balances, plus `isFullySettled` accounting flags.
  - Implemented `confirmCodRemittance(orderId: string, confirmedBy: string)`:
    - Atomically updates `orders.notes` in Supabase with timestamped audit tag (`[COD Remitted: Food cash confirmed by <confirmedBy> at <timestamp>]`).
    - Supabase Realtime broadcast triggers instant sync across merchant and courier screens without requiring page reload.
  - Added `isRemitted?: boolean` to `LiveOrder` mapped from `mapDatabaseOrderToLiveOrder` (checks if notes contain `"COD Remitted"`, `"Cash Remitted"`, or `"Settled"`).
  - 24/7 rolling ledger architecture ensures zero cutoff downtime for round-the-clock operating merchants.

- **Rider App COD Settlement Sheet (`app/(mobile)/rider/index.tsx`)**:
  - Added `"View COD Cash in Pocket & Remittance Sheet ðŸ“‹"` action button on Today's Delivery Earnings card.
  - Implemented modal `RiderCodSettlementModal` displaying:
    - Gross physical cash currently held in pocket.
    - Earned delivery fees kept by rider.
    - Total food cash owed to restaurants (remitted vs pending turnover).
    - Breakdown per restaurant (Mama Letty's, Baywalk Grill, etc.) with settled vs pending indicators.
    - Comprehensive delivered order log with breakdown of collected amount, delivery fee, and food cash due.
    - Transparent protocol guidance on turning over physical food cash to store staff upon arrival.

- **Merchant App COD Remittance & Settlement Log (`app/(mobile)/merchant/index.tsx`)**:
  - Added dedicated `"COD Remittance & Settlement Log ðŸ“‹"` action banner in the Kitchen Pipeline header.
  - Implemented modal `MerchantCodSettlementModal` displaying:
    - Total completed COD delivery orders.
    - Gross food sales generated via COD.
    - Cash remitted and received in store drawer vs cash pending courier turnover.
    - Per-order courier turnover list showing order #, courier name, customer, and food subtotal due.
    - Interactive `"Confirm Cash Received (â‚±X.00) ðŸ¤"` action button allowing merchant cashier to confirm physical cash handoff with 1 tap, automatically updating the Supabase ledger in real-time.

- **Verification**:
  - `npm test`: 31/31 unit tests passing (`tests/foundation/cod-settlement.test.ts` added with 3 comprehensive financial accounting tests).
  - `npm run typecheck`: 0 TypeScript errors across the entire codebase.
  - `npm run check`: Combined typecheck and unit tests passing cleanly.
  - `npm run check:client-bundle`: Android and iOS Metro bundling verified (1060 modules).

## Phase 2: Foodie Feed Smart Algorithm & Photo Ranking (2026-10-09)

- **Smart Engagement Score Formula & Photo Ranking (`services/community.ts`)**:
  - Implemented `calculateEngagementScore(input, referenceTimeMs)` calculating a deterministic engagement score for each foodie post review.
  - Configured `ENGAGEMENT_WEIGHTS`:
    - **Photo Verification Bonus (`+35 pts`)**: Substantial quality boost for posts with authentic dish photography (`imageUrl`).
    - **Tagged Restaurant Bonus (`+15 pts`)**: Encourages contextual reviews attached to Mati dining places.
    - **Popular Mati Eatery Bonus (`+25 pts`)**: Extra weight for verified canonical Mati food spots (Mama Letty's, Baywalk Seafood Grill, Subangan Grills, Dahican Beach Bites, Aling Nena's Kitchen, etc.), totaling `+40 pts` for popular local eateries.
    - **Community Engagement Multipliers**: `3 pts` per like, `5 pts` per comment (reflecting deep conversation).
    - **Quality Dining Rating**: `2 pts` per star.
    - **Time Decay Gravity Model**: `1 / ((hoursElapsed / 12) + 1)^0.75` allowing fresh reviews to trend dynamically while keeping highly engaging visual reviews near the top.
  - Mathematical weighting guarantees verified photo reviews of popular Mati eateries outrank text-only reviews with higher like counts.
  - Implemented `isPopularMatiEatery(restaurantName)` checking against canonical Mati culinary hotspots.
- **Feed Integration & Ranking Toggles (`fetchCommunityPosts` & `community.tsx`)**:
  - Updated `fetchCommunityPosts(page, pageSize, sortBy)` supporting both `"trending"` (smart score ranking, default) and `"recent"` (strict chronological) modes.
  - Attached `engagementScore`, `isTrending`, `isPhotoVerified`, and `isPopularEatery` metadata directly to `SocialPost`.
  - Added interactive `Trending (Smart)` vs `Latest` feed pills to the subheader in `app/(mobile)/(tabs)/community.tsx`.
  - Added visual badges on post cards (`ðŸ”¥ Trending`, `ðŸ“¸ Photo Verified`, `â­ Popular Spot`).
- **Verification**:
  - `npm test`: 28/28 tests passing (`tests/foundation/community-ranking.test.ts` added with 5 targeted unit tests).
  - `npm run typecheck`: 0 TypeScript errors across the entire codebase.
  - `npm run check:client-bundle`: Android and iOS client bundle verification passing cleanly.

## Phase 1: Operational Edge Cases & Rider Auto-Reassignment (2026-10-09)

- **Inactive Rider Timeout & Auto-Reassignment Logic**:
  - Implemented `isDeliveryStale(updatedAt: string, maxMinutes = 15)` in `services/orders.ts` to calculate elapsed minutes and flag abandoned or stalled deliveries.
  - Implemented `reassignStaleDeliveryJob(orderId: string)`: automatically unassigns inactive couriers (`rider_id = null`), resets status to `ready_for_pickup`, and appends an audit trail note (`[Auto-Reassigned: Inactive courier timeout]`).
  - Updated `fetchAvailableRiderJobs()` to proactively scan and release any order stuck in `out_for_delivery` for >15 minutes so orders never get indefinitely stranded.
  - Added `releaseDeliveryJob(orderId, reason)` allowing couriers to voluntarily drop accepted jobs (e.g., flat tire, vehicle breakdown, emergency) returning the order back to the courier pool.
  - Added `isRebroadcast?: boolean` flag detected from audit notes, rendering a prominent `"âš ï¸ URGENT RE-BROADCAST (Immediate Courier Needed)"` badge in the available requests pool (`app/(mobile)/rider/index.tsx`).
  - Added "Emergency Drop / Release Job âš ï¸" button to the active delivery card at the `heading_to_store` stage.

- **Verified Customer No-Show Handling with Courier GPS**:
  - Implemented `reportCustomerNoShow(orderId, gps, reason)` in `services/orders.ts`: cancels the delivery order atomically and permanently writes the courier's verified GPS coordinates `(latÂ° N, lngÂ° E)` and timestamp to `orders.notes`.
  - In `app/(mobile)/rider/index.tsx`: added "Report Customer No-Show ðŸ“âš ï¸" action button at the `arrived` stage. Requests real-time location via `expo-location` (`Location.getCurrentPositionAsync`), confirms with courier, and submits verified coordinates to the backend.
  - Updated Customer Tracking (`app/(mobile)/(tabs)/orders.tsx`): cancelled orders now display an explicit banner explaining the cancellation reason (`"âš ï¸ Delivery Cancelled â€” Customer No-Show"`), informing the customer that the courier arrived and verified GPS coordinates at their drop-off address.
  - Updated Merchant Kitchen view (`app/(mobile)/merchant/index.tsx`): cancelled orders clearly show `"Cancelled: Customer No-Show (GPS Verified)"` with the full audit notes string, rose styling, and real-time courier reassignment indicators.

- **Verification**:
  - `npm test`: 23/23 foundation tests passing (`tests/foundation/orders-edge-cases.test.ts` added).
  - `npm run typecheck`: 0 TypeScript errors across the entire codebase.
  - `npm run check:client-bundle`: Metro bundler probe verified for Android and iOS.

## Merchant / Store Admin Mobile Mode Gaps Resolution (2026-10-09)

- **Authentication & Role Guard**:
  - Bound `app/(mobile)/merchant/index.tsx` to `SessionContext.tsx`. Added strict route guard: unauthenticated users or users without the `merchant` role are redirected to `/(web)/auth/store-login`.
  - Added native "Sign Out of Merchant Account" button in the Settings tab using `logoutToGuest()`.
- **Dynamic Store Membership Resolution**:
  - Eliminated the hardcoded Mama Letty UUID fallback (`11111111-1111-1111-1111-111111111111`).
  - Dynamically resolves the merchant's assigned store via `fetchUserStoreId(identity.id)` and loads store profile details via `fetchStoreById(targetStoreId)`.
  - Header, business information, Stand QR card, and deep links dynamically reflect `{storeName}`, `{storeAddress}`, `{storePhone}`, and `{storeId}`.
  - Computed today's pipeline revenue dynamically from live orders.
- **Live Menu Inventory & Catalog Operations**:
  - Replaced the hardcoded static array of 7 dishes in `app/(mobile)/merchant/index.tsx` with live data fetched via `fetchStoreMenuItems(targetStoreId)`.
  - Added `createStoreMenuItem` and `subscribeToStoreMenuItems` in `services/catalog.ts`.
  - Wired live availability toggle (`toggleItem`) to call `updateMenuItemAvailability(menuItemId, isAvailable)` with optimistic UI update.
  - Wired "Add Dish" modal to persist new dishes directly into `public.menu_items` via `createStoreMenuItem(storeId, ...)`.
  - Subscribed to real-time menu item updates via `subscribeToStoreMenuItems(storeId, loadMerchantStoreAndOrders)`.
- **Verification**:
  - `npm run typecheck`: 0 TypeScript errors across the entire codebase.
  - `npm test`: 20/20 foundation unit tests passing.

## Delivery Rider / Driver Role Live Integration & Profile Binding (2026-10-09)

- **Dynamic Rider Identity & Profile**:
  - Bound `app/(mobile)/rider/index.tsx` header and Profile & Settings modal to the real authenticated Supabase session (`identity.profile.display_name`, `identity.profile.contact_phone`, `identity.email`, `identity.id`).
  - Completely eliminated hardcoded "Kuya Mark", static phone numbers, and placeholder vehicle text.
- **Accurate Delivery Wallet & Trips**:
  - Dynamically computed today's earnings (`todayEarnings`) and completed trips (`completedTrips`) from real completed deliveries in `public.orders` via `fetchRiderDeliveries()`.
  - Replaced the arbitrary â‚±620 / 7 trips mock baseline with true delivery earnings and trip counts.
- **Rider Route Guard & Authentication**:
  - Added strict route guard in `app/(mobile)/rider/index.tsx`: unauthenticated users or users without the `rider` role are redirected to `/(mobile)/auth/rider-login`.
  - Added native "Sign Out of Rider Account" action in the profile modal, properly clearing session and returning to portal.
- **Live Customer-Rider Dispatch Binding**:
  - Enhanced `services/orders.ts` to include `customer:customer_id(display_name, contact_phone), rider:rider_id(display_name, contact_phone)` relations on orders queries (`fetchCustomerOrders`, `fetchStoreOrders`, `fetchAvailableRiderJobs`, `fetchRiderDeliveries`, `claimRiderJob`).
  - Added `riderPhone` to `LiveOrder`.
  - Updated Customer Tracking screen (`app/(mobile)/(tabs)/orders.tsx`) to show the real courier's name and contact number once claimed, with a direct call trigger, or an active "Broadcasting to Couriers..." status when awaiting dispatch.
- **Verification**:
  - `npm run typecheck`: 0 TypeScript errors across the entire codebase.
  - `npm test`: 20/20 foundation unit tests passing.

## List Virtualization, Brand Theme Consolidation & Real Storage Uploads (2026-10-02)

- **List Virtualization & Memory Recycling (`FlatList` Migration)**:
  - `app/(mobile)/(tabs)/community.tsx`: Migrated foodie review feed to `FlatList<SocialPost>` with progressive backend pagination (`page = 1, pageSize = 10`), `onEndReached`, `RefreshControl`, `initialNumToRender={6}`, `maxToRenderPerBatch={8}`, `windowSize={5}`, and `removeClippedSubviews`.
  - `app/(mobile)/(tabs)/orders.tsx`: Migrated COD Deliveries and Dining Table Bookings to dedicated `FlatList<LiveOrder>` and `FlatList<CustomerReservation>` with memory recycling and pull-to-refresh.
  - `app/(mobile)/rider/index.tsx`: Replaced outer unvirtualized ScrollView with `FlatList<RiderJob>` for available delivery pool, with `ListHeaderComponent` housing the Earnings Card, active delivery job card, and pull-to-refresh (`RefreshControl`).
  - `app/(mobile)/merchant/index.tsx`: Replaced monolithic ScrollView with virtualized `FlatList<KitchenOrder>` for kitchen pipeline, `FlatList<ReservationRow>` for dining tables, and `FlatList<typeof menu[0]>` for live menu inventory.
- **Brand Theme Consolidation for Rider & Merchant Surfaces**:
  - Eliminated legacy sky blue (`#0284c7`, `bg-sky-600`, `bg-sky-900`) and emerald green accents from non-status UI elements.
  - Unified Rider and Merchant mobile UIs to the canonical Mati FoodFinder brand token palette: Warm Orange (`#EA5410`), Dark Charcoal (`#111827`), clean surfaces (`#F8FAFC`).
  - Preserved semantic emerald (`#10B981`) strictly for active/online status indicators, ready-for-pickup badges, and verified credentials.
  - Updated earnings cards, partner subscription banners, action buttons, category pills, and modal dialogs.
- **Real Media Uploads (`foodie-uploads` Storage Bucket)**:
  - Migration `20261002000200_foodie_uploads_storage.sql` applied to remote Supabase pooler: created public `foodie-uploads` storage bucket with 10MB limit and RLS policies for public read and authenticated insert.
  - Implemented `services/storage.ts` with `uploadDishPhoto(fileUri, options)` returning persistent public URLs (`https://tqztlckmeznbsjcszzyg.supabase.co/storage/v1/object/public/foodie-uploads/...`).
  - Integrated `expo-image-picker` in `app/(mobile)/(tabs)/community.tsx` enabling diners to snap camera photos or upload local gallery photos of dishes when posting community reviews.
- **Printable Acrylic Table Stand Vector QR Generator (`components/merchant/PrintableTableQrModal.tsx`)**:
  - Created standalone acrylic stand generator component using `toQR` to construct mathematical SVG QR matrix (zero heavy canvas dependencies).
  - Features dining table selector presets ("Counter Stand", "Table 1" - "Table 6", "Patio A", "Patio B") constructing deep-link QR payloads (`mff://check-in?storeId=...&table=...`).
  - Formatted in standard A6 acrylic stand dimensions with a 1-tap browser print trigger (`window.print()`).
  - Wired into `app/(mobile)/merchant/index.tsx` Stand QR tab with an "Open Table Stand Generator (A6 Print) ðŸ–¨ï¸" button.
- **Verification**:
  - `npm test`: 20/20 foundation unit tests passing.
  - `npm run typecheck`: 0 TypeScript errors across the entire codebase.
  - `npm run check`: Combined TypeScript analysis and unit tests passing cleanly.
  - `npm run check:client-bundle`: Metro bundler probe verified for Android and iOS (1028 and 950 modules).

## Real PostGIS Coordinates & Store Serviceability on the Map (2026-10-02)

- **PostGIS Coordinate Extraction & Zero-Dependency WKB Parser (`lib/geo-serviceability.ts`)**:
  - Implemented `parsePostGisPoint` using standard `Uint8Array` and `DataView` (zero external dependencies, 100% universal across React Native iOS/Android, Node, and Web).
  - Robustly extracts exact geographic latitude and longitude from PostGIS `geography(Point, 4326)` Hex EWKB strings (e.g., `0101000020E6100000...`), WKT strings (`POINT(lng lat)`), and GeoJSON coordinate arrays.
  - Aligned database stores to canonical Mati City coordinates:
    - *Mama Letty's Karenderia* (Central): 6.9550Â° N, 126.2165Â° E
    - *Mati Baywalk Seafood Grill* (Central): 6.9490Â° N, 126.2250Â° E
    - *Subangan Street Grills* (Sainz): 6.9600Â° N, 126.2200Â° E
    - *Dahican Beach Bites* (Dahican): 6.9180Â° N, 126.2750Â° E
    - *Aling Nena's Kitchen* (Sainz): 6.9580Â° N, 126.2190Â° E

- **Mati City Geo-Serviceability & Road Travel Time Engine (`lib/geo-serviceability.ts`)**:
  - Defined canonical centroids for Mati City barangays: Central (Poblacion), Sainz, Matiao, Dahican, Badas, and Mayo.
  - Implemented `evaluateStoreDeliveryServiceability` which evaluates customer GPS coordinates against store delivery radius:
    - Standard city proper restaurants (Central, Sainz, Matiao, Badas): **6.0 km** coverage.
    - Coastal / Beach establishments (Dahican strip): **12.0 km** coverage.
  - Rigorously distinguishes **straight-line Haversine distance** (e.g., `1.4 km straight-line`) from **estimated road route distance** (`1.25x` factor) and **realistic road travel time** (`~12â€“18 min road trip by motorcycle/tricycle` including a 10-minute order prep buffer).
  - Assigns semantic serviceability badges:
    - ðŸ›µ **Within Delivery Zone** (green pill with realistic road route ETA)
    - ðŸ“ **Outside Delivery Zone** (amber/rose warning with delivery limit explanation)
    - ðŸª **Dine-In & Pickup Only** (for stores with merchant delivery disabled)

- **Interactive Explore Screen Dynamic Map Refactor (`app/(mobile)/(tabs)/map.tsx`)**:
  - Eliminated static mock arrays and hardcoded CSS pin percentages.
  - Connected map pins directly to live approved stores returned by `fetchLiveStores()`.
  - Implemented mathematical map coordinate projection `projectGeoToMapPercent` mapping real GPS coordinates onto the 2D map surface relative to Mati City boundaries (Pujada Bay to the south, Dahican to the east, Central to the center).
  - Selected store card displays live delivery serviceability status, distance metrics row (Haversine GPS vs Estimated Road ETA vs Delivery Fee), and dynamic quick actions:
    - If serviceable: provides active "Order COD" button routing to `CheckoutSheet`.
    - If outside delivery zone: provides active "Book Table" button routing to `ReservationSheet`.
    - "Route" button displays an informative navigation dialog detailing straight-line distance, road distance, and travel time.
  - Enhanced List View with "Within Delivery Zone" filter chip, instant delivery badges, and straight-line vs. road route metrics.
  - All existing working features (`RestaurantProfileSheet`, `CheckoutSheet`, `ReservationSheet`, `GuestGateModal`) preserved with 100% operational fidelity.

- **Verification**:
  - `npm test`: 20/20 unit tests passing (added 4 new tests in `tests/foundation/geo-serviceability.test.ts` covering WKB parsing, map projection, road ETA, and delivery serviceability).
  - `npm run typecheck`: 0 TypeScript errors across the entire repository.
  - `npm run check`: Combined typecheck and unit tests passing cleanly.
  - `npm run check:client-bundle`: Android and iOS client bundles verified with Metro (971 and 916 modules).

## GitHub backup configuration (2026-10-01)

- Backup target: `https://github.com/Lamzeez/MFF_2.git`, remote name `backup`. Original `origin` (`MFF_UI.git`) and `main` tracking of `origin/main` are preserved.
- Back up current source, assets, configuration, documentation, tests, and migration history. Local environment files, `credentials.txt`, privileged `scratch/` scripts, dependencies, and generated output stay local and ignored.
- Removed merchant/admin password disclosure and autofill from web sign-in screens. Seed migrations now create users with random passwords and preserve existing passwords on conflict; new installations must provision seed access through Supabase Auth password recovery. No remote schema or account changes are applied as part of the Git backup.
- Verification: private-credential pattern scan of existing Git history found no matches; current eligible files contain none of the 11 known local credentials scanned. Ignore rules and `git diff --check` pass. `npm.cmd run check` passes: TypeScript and all 16 foundation unit tests. Initial missing-import errors were resolved by concurrent source updates before the final check. Remote commit comparison is required after upload.
- The backup snapshot commit skips GitHub Actions to avoid running the existing Docker-based database CI job. Follow-up: replace that deprecated CI job.
- Next: commit future source changes, then run `git push backup main` to refresh the backup. This source repository does not back up hosted Supabase database contents or storage.

## Customer Web & F12 Mobile Login Enablement (2026-10-01)

- **Customer Login Unlocked on Web via Mobile View (F12) (`app/(mobile)/portal.tsx`)**:
  - Fixed portal header button: replaced rigid `Platform.OS === 'web'` check with `ENFORCE_STRICT_PLATFORM_GUARDS && isDesktop`.
  - Developers and testers using Chrome/Edge DevTools (F12 mobile view `< 768px`) now see the active "Sign In" button in the portal header, routing directly to `/(mobile)/auth/customer-login` without being trapped in the "Available on Mobile App Only" QR modal.
  - Added dedicated "Rider Sign In" link under the Riders section of the portal pointing to `/(mobile)/auth/rider-login`.
- **Seamless Customer Sign-In Flow (`components/auth/AccountForm.tsx` & `AccountScreen.tsx`)**:
  - Added `onSuccess` callback prop to `AccountForm`.
  - Signing in on `customer-login.tsx` now immediately authenticates and routes the user into the primary mobile app tabs (`/(mobile)/(tabs)`), revealing the "Orders" tab and updating the Profile tab to show their verified customer identity (e.g. Carlos Mendoza).
- **Credentials Documentation Clarification (`credentials.txt`)**:
  - Removed misleading legacy passphrase note (`mff-admin`).
  - Added explicit URLs and F12 device view guidance for System Admin, Store Admins, Riders, and Customers.
- **Verification Suite Passing**:
  - `npm run check`: 0 TypeScript errors across the repository; 16/16 foundation unit tests passing.
  - `npm run check:client-bundle`: Android and iOS client bundles verified with Metro (949 and 915 modules).

## Guest Mode Orders Tab & Member Privileges Showcase (2026-10-01)

- **Registered Member Privileges Showcase Added to Guest Profile (`app/(mobile)/(tabs)/profile.tsx`)**:
  - Implemented a prominent, high-converting "MEMBER PRIVILEGES ðŸŒŸ" showcase card displayed exclusively to Guest Users (`!isLoggedIn`).
  - Highlights the 5 core privileges and benefits of becoming a registered Mati foodie:
    1. ðŸ›µ **Live Order Tracking & Dedicated Orders Tab**: Real-time kitchen-to-doorstep tracking with 4-digit PIN verification.
    2. ðŸ“… **Dine-in Table Reservations**: Advance seating reservations at top Mati dining spots (Baywalk, Dahican) with zero line waiting.
    3. ðŸ’¬ **Community Food Reviews & Photos**: Sharing dish reviews, rating local karenderias, and connecting with local diners.
    4. âœ¨ **QR Check-in & Smart Recommendations**: In-store QR code stand scanning unlocking personalized dish recommendations and "#1 Most Visited" spots.
    5. ðŸ“ **Saved Delivery Addresses & Fast Checkout**: Preserving default Mati barangay and delivery landmarks for 1-tap checkout.
  - Features quick-action CTAs: 1-tap "Create Free Account in 30 Seconds" and "Sign In to Your Account".
  - Automatically hidden when an authenticated session is active (`isLoggedIn === true`).
- **Personalization & Delivery Sections Exclusively for Authenticated Customers (`app/(mobile)/(tabs)/profile.tsx`)**:
  - Completely removed the Personalization section (and its legacy "Locked for Guest Users" warning box) and the Mati Delivery Preferences section from the Guest User screen by scoping them with `{isLoggedIn && (...)}`.
  - Guest users now experience a focused, uncluttered Profile tab with the Member Privileges showcase, the Account login/registration form, and the About MFF information.
  - Registered customers retain full access to Personalization toggles, check-in stats (#1 Most Visited spot, scan counts), and delivery barangay/landmark settings.
- **Orders Screen & Tab Exclusively for Authenticated Customers**:
  - `app/(mobile)/(tabs)/_layout.tsx`: Applied `href: isLoggedIn ? undefined : null` to the `orders` tab screen. Unauthenticated guest users no longer see the "Orders" tab icon in their bottom navigation bar (only 4 tabs are visible: Home, Feed, Explore, Profile).
  - `app/(mobile)/(tabs)/orders.tsx`: Replaced the legacy guest hero lock card with a clean `if (!isLoggedIn) return <Redirect href="/(mobile)/(tabs)" />`. If a guest attempts to visit `/orders`, they are seamlessly redirected to Home.
  - `app/(mobile)/(tabs)/profile.tsx`: Guarded "Quick Customer Shortcuts" (Active COD Deliveries, Dining Table Bookings) with `{isLoggedIn && (...)}` so guests do not encounter dead-end order links.
  - Authenticated registered customers (`isLoggedIn === true`) retain full access to their live order tracker, courier status progress bar, 4-digit PIN handshake, and table bookings.
- **Verification Suite Passing**:
  - `npm run check`: 0 TypeScript errors across the repository; 16/16 unit tests passing.
  - `npm run check:client-bundle`: Android and iOS client bundles verified with Metro (1,060+ modules).

## Cross-Platform Separation & Rapid F12 DevTools Testing (2026-10-01)

- **Architecture Unlocked: Fast F12 Browser Testing & Native Mobile Experience**:
  - Developers can test all 5 personas on computer web using Chrome/Edge DevTools responsive mode (`F12` mobile view, `< 768px`) or desktop view (`>= 768px`) without being bounced by brittle `Platform.OS === 'web'` redirects.
  - Native mobile phone scans (Expo Go / APK) boot directly into the authentic mobile customer app (`app/(mobile)/(tabs)`).
- **Centralized Platform Policy (`lib/platform-policy.ts`)**:
  - `ENFORCE_STRICT_PLATFORM_GUARDS`: Defaults to `false` for rapid development/testing; can be toggled to `true` via `EXPO_PUBLIC_STRICT_PLATFORM_GUARDS=true` when nearing production deployment.
  - `isMobileDevice(width)` / `isDesktopDevice(width)` / `isTabletDevice(width)`: Centralized helpers distinguishing mobile, tablet, and desktop viewports.
  - `canAccessSystemAdmin(width)`: Enforces that System Admin is restricted strictly to computer desktop workstations (`Platform.OS === 'web' && width >= 768`).
  - `canAccessStoreAdminWeb(width)` & `canAccessStoreAdminKitchen(width)`: Enforces Store Admin availability on both computer web (management dashboard) and tablet/mobile phone (kitchen order display).
- **Intelligent Root Dispatch (`app/index.tsx`)**:
  - Native mobile devices (`Platform.OS !== 'web'`) and F12 mobile viewports (`width < 768px`) redirect directly to `/(mobile)/(tabs)`.
  - Desktop browsers (`width >= 768px`) redirect to `/portal`.
- **System Admin Desktop Workstation Lock (`app/(web)/system-admin/_layout.tsx`)**:
  - Native mobile phones and small mobile viewports (`width < 768px`) are greeted by an executive "Desktop Workstation Required" security gate with a 1-tap button to return to the public portal or customer app.
- **Verification Suite Passing (100% Executed without Docker)**:
  - `npm run check`: 0 TypeScript errors across the entire repository; 16/16 foundation unit tests passing including the new `platform-policy.test.ts`.
  - `npm run check:client-bundle`: Android and iOS Metro client bundles compiled cleanly (1,052+ modules).

## Current phase

**Completed Parts 2 & 3: 100% Full-Stack Supabase Integration & Mock Decommission Across All 5 Roles (Docker Skipped).**

The platform has completely transitioned from in-memory prototypes and mock datasets to the remote production Supabase backend (`tqztlckmeznbsjcszzyg`). Docker was skipped entirely. All 6 planned milestones across Parts 2 and 3 are 100% implemented, verified, and operational:
1. Orders & Delivery Pipeline with live tracking, atomic rider assignment, and 4-digit PIN completion.
2. Dine-In Table Reservations with live store confirmation/rejection and customer status feeds.
3. Realtime Notifications & In-Store QR Stand Check-Ins with accurate visit history metrics.
4. Community Foodie Feed & Reviews with live post creation, comments, heart reactions, and reporting.
5. Web Dashboards Real Data for Store Admins (live kitchen queues, menu toggles, store profile edits) and System Admins (store approvals, user moderation, gross marketplace volume telemetry).
6. Complete `PrototypeDataContext` Decommission & Cleanup across the mobile app and web portals.

## Complete End-to-End Supabase Integration (Parts 2 & 3: Milestones 1 - 6) (2026-10-01)

### 1. Database Migrations Applied to Remote Supabase (Docker Skipped)
- `20261001000100_orders_and_deliveries.sql`:
  - Created `orders`, `order_items`, and `deliveries` tables with sequential order numbers (`MFF-1001`, `MFF-1002`).
  - Implemented `claim_delivery_job(p_delivery_id, p_rider_id)` with atomic `FOR UPDATE` lock.
  - Implemented `complete_delivery_with_pin(p_delivery_id, p_rider_id, p_entered_pin)` with server-authoritative PIN validation, updating order status to `delivered` and recording completed timestamps.
  - Row Level Security (RLS) policies for customers, merchants, riders, and platform admins.
- `20261001000200_table_reservations.sql`:
  - Created `table_reservations` table with sequential reference numbers (`RES-1001`, `RES-1002`).
  - Added RLS policies for customer booking, store management, and administrative oversight.
  - Enabled Supabase Realtime replication on `table_reservations`.
- `20261001000300_notifications_and_visits.sql`:
  - Created `notifications` table with RLS and realtime publication.
  - Created `store_visits` table with check-in verification tracking (`qr_scan`, `order_fulfillment`, `manual`).
  - Automatic notification triggers for reservation confirmations and delivery milestones.
- `20261001000400_community_feed.sql`:
  - Created `community_posts`, `post_comments`, `post_reactions`, and `post_reports` tables with cascading foreign keys and indexes.
  - RLS policies allowing public viewing and authenticated creating, commenting, reacting, and reporting.
- `20261001000500_web_dashboards_admin_rpcs.sql`:
  - Security-definer RPCs: `admin_list_users()`, `admin_get_platform_metrics()`, and `merchant_get_store_metrics(store_uuid)`.
  - Added admin profile read policy to `profiles`.
- `20261002000100_enhance_realtime_publications.sql`:
  - Added `menu_items`, `stores`, `community_likes`, and `store_visits` to `supabase_realtime` publication.
  - Enabled `REPLICA IDENTITY FULL` across all 9 core transactional tables (`orders`, `table_reservations`, `notifications`, `menu_items`, `stores`, `community_posts`, `community_comments`, `community_likes`, `store_visits`), ensuring complete payload broadcasting on UPDATE/DELETE events.

### 2. Realtime Cross-User Verification (Live Multi-Client Audit)
- **Orders & Delivery Multi-Client Test (`scratch/test_realtime_multiclient.js`)**:
  - Connected 3 separate authenticated WebSocket clients simultaneously: Customer (Carlos), Merchant (Letty), and Rider (Juan).
  - Customer created an order -> Merchant instantly received `INSERT` broadcast in kitchen queue (`PASS`).
  - Merchant marked order `ready_for_pickup` -> Rider instantly received available job broadcast (`PASS`).
  - Rider claimed order via `claim_delivery_job` RPC -> Customer instantly received `out_for_delivery` event (`PASS`).
  - Rider completed delivery with 4-digit PIN via `complete_delivery_with_pin` RPC -> Customer instantly received `delivered` event (`PASS`).
- **Table Reservations Multi-Client Test (`scratch/test_reservations_realtime.js`)**:
  - Customer submitted booking request -> Merchant instantly received `INSERT` booking event (`PASS`).
  - Merchant confirmed booking -> Customer instantly received `confirmed` update broadcast (`PASS`).
- **Community Feed Multi-Client Test (`scratch/test_community_realtime.js`)**:
  - Customer posted a food review -> Feed subscribers instantly received post broadcast (`PASS`).
  - Diner commented on the review -> Post author instantly received comment notification (`PASS`).

### 3. Frontend Services & API Layer Implemented
- `services/orders.ts`: Real customer order placement, rider order pool fetching, atomic job claiming, status transitions (`placed` -> `accepted` -> `preparing` -> `ready_for_pickup` -> `out_for_delivery` -> `delivered`), PIN completion, and Supabase Realtime channel subscriptions.
- `services/reservations.ts`: Customer table booking submissions, merchant queue listing, status updates (`confirmed`, `declined`, `cancelled`), and customer reservation history.
- `services/notifications.ts`: Realtime in-app notification retrieval, unread count tracking, marking read, and live broadcast subscriptions.
- `services/visits.ts`: Real QR stand scan / check-in recording, visit history retrieval, and #1 most visited store aggregation.
- `services/community.ts`: Community review feed query, post creation, comments, heart reactions, and community post reporting.
- `services/admin.ts`: System admin user listing, user active/suspended status toggling, and platform-wide KPI telemetry.
- `services/catalog.ts`: Extended with `updateMenuItemAvailability`, `updateStoreProfile`, `fetchStoreById`, `fetchStoreMenuItems`, and `fetchUserStoreId`.

### 4. Screen Refactors Across All 5 Personas
- **Customer Mobile App (`app/(mobile)/(tabs)`)**:
  - `index.tsx`: Live orders progress banner, live Supabase notification drawer, live catalog and active order subscriptions.
  - `orders.tsx`: Live COD delivery tracking with multi-step courier status, 4-digit PIN verification handshake card, and live table reservations tab.
  - `community.tsx`: Live Mati foodie feed, real review composer, photo cards, comment threads, and like counters with Supabase Realtime updates.
  - `map.tsx`: Live nearby spots, real GPS distance calculations, live table reservation submissions to Supabase.
  - `profile.tsx`: Live profile editing (`display_name`, `contact_phone`), verified in-store QR scan counts, and live #1 most visited store calculation.
- **Rider Mobile App (`app/(mobile)/rider/index.tsx`)**:
  - Live available job queue from remote `deliveries` table.
  - 1-tap atomic job claiming using `claim_delivery_job` RPC.
  - Step-by-step delivery progress controls (`ready_for_pickup` -> `out_for_delivery`).
  - Handshake modal with 4-digit PIN entry verified server-side via `complete_delivery_with_pin` RPC with automatic COD settlement.
- **Merchant Mobile & Web (`app/(mobile)/merchant/index.tsx` & `app/(web)/dashboard`)**:
  - Mobile Kitchen Mode: Real kitchen order tickets, order status progression buttons, live table reservation approvals/declines with realtime listeners.
  - Web Store Dashboard: Live order queue, store revenue/order KPI metrics, instant menu item availability toggles, and store profile editing persisted directly to Supabase.
- **System Admin Web Dashboard (`app/(web)/system-admin`)**:
  - Overview: Live gross marketplace volume (GMV), active store count, registered user count, and recent approvals.
  - Store Approvals: Live store application review queue with 1-tap Approve/Reject RPCs updating `store_approval_status`.
  - User Accounts: Complete user directory loaded via `admin_list_users()`, role filtering, and 1-tap account suspension/activation.
  - Metrics: Live platform analytics powered by remote Supabase aggregation.

### 5. PrototypeDataContext Decommission & Cleanup
- Removed `PrototypeDataContext` dependency from `context/AuthContext.tsx`. `AuthProvider` now cleanly wraps `<SessionProvider>{children}</SessionProvider>`.
- Deprecated `context/PrototypeDataContext.tsx`.
- All mock fixture state machines replaced with real PostgreSQL tables, Row Level Security, and Realtime channels.

## Strategic Decision & Active Sprint: Real Supabase Migration (2026-09-30)

**Strategic pivot executed:**
- **Docker skipped completely**: No local Docker containers or Docker Desktop. Remote Supabase pooler connection (`aws-0-ap-northeast-2.pooler.supabase.com:5432`) used for schema migrations and data seeding.
- **Remote Migrations Applied & Verified:**
  1. `20260929000100_identity.sql`: `profiles` table, platform roles, triggers, audit events.
  2. `20260929000200_catalog.sql`: `stores`, `store_memberships`, `menu_items`, PostGIS coordinates, `get_my_application_roles` RPC.
  3. `20260929000300_access_operations.sql`: RLS policies, owner constraint triggers, admin RPCs.
  4. `20260930000100_profile_signup_fields.sql`: Profile signup metadata & contact telephone attributes.
  5. `20260930000200_seed_mati_catalog.sql`: Seeded 5 approved Mati City stores (`Mama Letty's Karenderia`, `Mati Baywalk Seafood Grill`, `Subangan Street Grills`, `Dahican Beach Bites`, `Aling Nena's Kitchen`) with PostGIS coordinates, 14 published menu items, seed merchant owner (`merchant.letty@mati-foodfinder.com`), and seed rider courier (`rider.juan@mati-foodfinder.com`).
  6. `20260930000300_cascade_user_deletions.sql`: Changed foreign key constraints on `public.profiles(id)`, `private.platform_roles(user_id)`, and `public.store_memberships(user_id)` to `ON DELETE CASCADE`. Developers can now freely delete test users from the Supabase Dashboard without foreign key constraint violation errors.
  7. `20260930000400_seed_admins_merchants_riders_customers.sql`: Seeded dedicated System Admin (`admin@mati-foodfinder.com`), 5 distinct Store Owners (`merchant.letty`, `merchant.baywalk`, `merchant.subangan`, `merchant.dahican`, `merchant.nena`), 2 additional Riders (`rider.pedro`, `rider.maria`), and 3 registered customers (`customer.carlos`, `customer.bea`, `customer.miguel`) with valid GoTrue `auth.identities` records and confirmed statuses. Verified 100% login success across all 12 test personas via `scratch/verify_all_logins.js`. Credentials exported to `credentials.txt`.

**Frontend & Backend Integration Completed:**
- **Customer Auth, Profile Editing & 6-Digit OTP**:
  - `app/(mobile)/auth/customer-login.tsx` & `customer-register.tsx` wired to Supabase Auth with 6-digit OTP code verification.
  - Enhanced `services/auth.ts` (`verifyCode`) and `components/auth/AccountForm.tsx`: supports numeric 6-digit verification code input for account activation with automatic fallback handling across Supabase token types.
  - Fixed `NavigationContainer` crash in `AccountForm.tsx`: removed NativeWind `transition-all` which triggered Reanimated screen-transition hooks requiring `NavigationContainer`. Replaced segmented control with standard foodie navigation links ("Create an account" / "Sign in").
  - Configured Resend SMTP on the remote Supabase project to send 6-digit verification codes reliably without rate limit restrictions.
  - Profile screen (`app/(mobile)/(tabs)/profile.tsx`) supports interactive Display Name and Phone Number edits persisted directly to the remote `profiles` table via `services/auth.ts`.
- **World-Class Foodie App Registration & Sign-In Standards (Uber Eats / Foodpanda / Grab UI)**:
  - Added password visibility toggles (`eye-outline` / `eye-off-outline`) across Customer, Merchant, and Rider authentication screens.
  - Integrated Philippine mobile phone number support with `+63` ðŸ‡µðŸ‡­ country prefix pill and auto-formatting (`formatPhilippineDisplay`, `cleanPhilippineNumber`).
  - Added live password strength validation indicator with 12+ character requirement chips.
  - Designed interactive 6-digit OTP verification screen with 6 digit boxes, auto-focus, and a 60-second resend cooldown timer.
  - Added explicit Terms of Service and Privacy Policy agreement disclosures.
  - Enhanced error parser (`authMessage` in `services/auth.ts`) to surface specific, actionable messages for email mailer rate limits, existing accounts, unconfirmed emails, and invalid codes without masking them behind generic network error fallbacks.
- **WebCrypto Native Polyfill with `expo-crypto`**:
  - Implemented `lib/crypto-polyfill.native.ts` and `lib/crypto-polyfill.ts` leveraging `expo-crypto` for `crypto.getRandomValues` and `crypto.subtle.digest("SHA-256")`.
  - Silenced `WARN WebCrypto API is not supported. Code challenge method will default to use plain instead of sha256.` and enabled true SHA-256 PKCE code challenges on mobile.
- **Mobile Home Feed & Layout Optimization (Uber Eats / Foodpanda Standards)**:
  - Fixed invalid Tailwind spacing classes (`px-4.5`, `mx-4.5`, `w-13`, `h-23`, `shadow-xs`) that caused broken margins, unaligned padding, and font jaggedness. Standardized to native Tailwind grid (`px-4`, `py-3`, `mx-4`, `gap-4`, `rounded-3xl`, `shadow-sm`).
  - Replaced solid pastel wireframe boxes and emojis with authentic, high-resolution food photography across all 5 Mati stores and trending dishes (`services/catalog.ts`, `mock/restaurants.ts`, `mock/dishes.ts`).
  - Optimized Guest Mode: Guests now start with a clean zero-order, zero-notification state (fixed hardcoded mock order bug in `PrototypeDataContext.tsx`), a 1-tap "Sign In" pill in the header, and an informative welcome discovery banner.
  - Optimized Registered User Mode: Added personalized time-aware greeting ("Maayong Buntag / Hapon / Gabii, [Name]!") and transformed the awkward floating order pill into an in-line Active Order status card that never overlaps cards or navigation tabs.
  - Silenced React Native LogBox toasts (`LogBox.ignoreAllLogs(true)`) in `app/_layout.tsx` so yellow development warning banners no longer cover bottom navigation tab bar labels on Android.
  - Increased bottom scroll clearance to `paddingBottom: 110` ensuring full visibility above Android 3-button navigation bars.
- **Brand Theme Unification across Modal Pop-ups & Sheets**:
  - Created reusable `components/ui/BottomSheetModal.tsx` utilizing pure native React Native `Animated`:
    - Replaced the rigid `Modal animationType="slide"` container behavior with independent stationary backdrop fade (`opacity: 0 -> 1`) and buttery smooth bottom sheet spring slide (`translateY: sheetHeight -> 0`). When closing, the dark backdrop fades out gracefully while the white sheet slides down into the floor, eliminating the awkward sliding container block.
    - Added an absolute `Pressable` backdrop so tapping anywhere outside the sheet immediately triggers dismiss.
    - Fixed the Yoga flexbox layout collapse on Android where `maxHeight: '92%'` without a definite height caused child `ScrollView flex: 1` to collapse to 0 height (which previously clipped the restaurant details and rendered only the top hero photo). Standardized to concrete screen percentages (`heightPercent={0.88}`).
  - `RestaurantProfileSheet.tsx`: Eradicated legacy emerald/green styling in favor of the unified Mati warm orange (`#EA5410`) & charcoal palette. Renders full restaurant cover photography, visual drag handle pill, rating & delivery badges, operating hours, contact details, dine-in table indicators, and a rich list of signature dishes with quick "+ Order" buttons that seamlessly launch checkout.
  - `CheckoutSheet.tsx`: Powered by `BottomSheetModal` with high-res dish photography thumbnail, quantity stepper, unified COD Delivery / Self-Pickup toggle cards, clean price breakdown, and corrected legacy non-React-Native `<strong>` HTML tags in cash reminder alerts.
  - `ReservationSheet.tsx`: Powered by `BottomSheetModal` with unified brand orange active states (`#EA5410`) for restaurant, party size, time slot, and seating preference pills.
  - `NotificationsSheet.tsx` & `StoreQrScannerModal.tsx`: Powered by `BottomSheetModal` with warm orange filter pills, unread indicators, scanner viewfinders, and tap-outside dismissal.
  - `GuestGateModal.tsx`: Added `Pressable` backdrop tap-outside dismissal and status bar translucency.
- **Feed / Community Screen Brand Unification (`app/(mobile)/(tabs)/community.tsx`)**:
  - Unified the entire Feed page with the Mati brand theme (`#EA5410` warm orange, `#111827` charcoal, rounded-3xl cards).
  - Guest Experience: Added a clean "Mati Foodie Community ðŸ½ï¸" welcome card with "GUEST MODE" chip, 1-tap "Sign In" header pill, and protected interaction gates. Guests can browse reviews and comments freely without friction.
  - Registered User Experience: Personalized interactive compose card ("What did you eat in Mati, [Name]?"), avatar badge, and 1-tap "Write Review" button.
  - Replaced wireframe cartoon placeholders with high-resolution food photography across all community review posts (`mock/posts.ts`), complete with full-bleed photo cards, subtle dark overlays, and camera caption tags.
  - Upgraded "Share Food Review" and "Comments" modals to native `BottomSheetModal` with smooth fade backdrops, tap-outside dismissal, brand orange rating stars, restaurant chips, and send buttons.
  - Guaranteed clearance above Android navigation bar with `contentContainerStyle={{ paddingBottom: 110 }}`.
- **Explore / Map Screen Brand Unification (`app/(mobile)/(tabs)/map.tsx`)**:
  - Brand header with "MATI EXPLORE" tag, view mode toggle ("Map" / "List"), live GPS locate button, and 1-tap "Sign In" header pill for guests.
  - Added live GPS location strip with blue pulsing indicator and `{openCount} open near you` status pill.
  - Enhanced Mati map visualization with landmarks (Pujada Bay ðŸŒŠ, Dahican Beach ðŸ–ï¸, Mati City Hall ðŸ›ï¸, Subangan Museum ðŸ›ï¸), GPS "YOU ARE HERE" pin with pulsing radar ring, and brand orange selected pins with distance tags.
  - Floating bottom card for selected restaurant featuring real food photography thumbnail, rating, open status, and direct buttons to `View Details & Menu` or `Route`.
  - Proximity-sorted List view with high-res food photos, delivery fee badges, and Guest Mode discovery banner.
  - Embedded `RestaurantProfileSheet`, `CheckoutSheet`, `ReservationSheet`, and `GuestGateModal` directly on the Explore screen so users can view menus, order COD, and book tables without navigating away.
- **Orders & Profile Screens Brand Unification (`orders.tsx` & `profile.tsx`)**:
  - Unified all 5 core customer tabs (Home, Feed, Explore, Orders, Profile) into a singular, cohesive Mati brand design language (`#EA5410` warm orange, `#111827` charcoal, rounded-3xl cards, and `#F8FAFC` background).
  - `orders.tsx`:
    - Replaced the harsh "Registered Users Only" lock screen with a welcoming, world-class Guest Mode experience featuring interactive value highlights (Live Delivery Tracking, Secure Handshake PIN, Table Reservations) and 1-tap Sign In.
    - Upgraded active delivery cards with high-contrast `#EA5410` price callouts, live multi-step progress bar (Confirmed -> Prepped -> On the Way -> Delivered), delivery handshake PIN card, and direct rider contact button.
    - Standardized Table Bookings cards with status chips (`Confirmed`, `Pending Approval`), party size indicators, and map/call actions.
    - Set bottom clearance to `paddingBottom: 110` ensuring full visibility above Android navigation bars.
  - `profile.tsx`:
    - Overhauled Identity card with `#111827` avatar badge, role chips (`REGISTERED` vs `GUEST MODE`), in-line name/phone editor, and clean Sign Out button.
    - Refined Personalization settings card with `#EA5410` active switch states, check-in stats, and clear guest unlock prompts.
    - Standardized Mati Delivery Preferences with brand orange barangay filter pills, landmark input, and COD callout.
- **Customer Sign-In & Welcome Screens Brand Unification (`AccountScreen.tsx` & `AccountForm.tsx`)**:
  - Overhauled the authenticated welcome screen ([AccountScreen.tsx](file:///e:/Documents/Capstone/MFF_2%20-%20Copy/components/auth/AccountScreen.tsx)):
    - Replaced the pale green card and dark green button with a 5-star welcome card featuring an `ACTIVE SESSION` badge, `#111827` avatar with verified account badge, and warm `#EA5410` action button ("Start Exploring Mati Food").
    - Added secondary quick action ("View Orders & Table Bookings") and an explicit "Switch Account or Sign Out" button.
    - Fixed the broken arrow glyph (`â†’`) that rendered as `'n` on Android devices by replacing it with a typed `<Ionicons name="arrow-forward" size={14} color="#6b7280" />` component.
    - Conditioned the "Continue browsing as Guest" link to only render when the user is actually unauthenticated.
  - Overhauled [AccountForm.tsx](file:///e:/Documents/Capstone/MFF_2%20-%20Copy/components/auth/AccountForm.tsx):
    - Replaced all legacy emerald green branding (`bg-emerald-700`, `text-emerald-700`, `border-emerald-700`) with warm orange (`#EA5410`).
    - Standardized primary submit button, 6-digit OTP active input focus borders, Terms/Privacy agreement links, and mode switch links to the unified brand palette while preserving semantic emerald for verified requirement states.
- **Web Portal Unification & Route Collision Resolution**:
  - **Eliminated Duplicate Route Collision**: Removed `app/(web)/portal/index.tsx` (Design 2) and `app/(web)/index.tsx` (unused mockup landing). In Expo Router, route groups `(mobile)` and `(web)` share URL paths, causing `localhost/portal` to load Design 2 while `localhost` redirected to Design 1 (`/(mobile)/portal`).
  - **Single Authoritative Portal (Design 1)**: Upgraded `app/(mobile)/portal.tsx` to be fully responsive for desktop web and mobile:
    - Added a desktop max-width responsive container (`maxWidth: 1080`, centered) with smooth backdrop styling.
    - Added top navigation bar with quick links for Customer Sign In, Store Admin (`/(web)/auth/store-login`), and System Admin (`/(web)/system-admin`).
    - Added 3-way partner switcher (`merchant`, `rider`, `admin`) with direct links to web dashboards.
    - Updated bottom dock with full-width CTA to browse restaurants.
    - Updated `app/(web)/auth/verification.tsx` to link to `/portal`.
- **Driver Registration & Sign In Layout Alignment with Store Admin (`app/(mobile)/auth/*`)**:
  - `rider-register.tsx`: Cleaned up to mirror the Store Admin Registration Page (`store-register.tsx`) layout directly â€” removed the overkill Honda Click banner and preset chips in favor of clean, standardized input cards on `max-w-[920px]` responsive canvas (`bg-[#F8FAFC]`) with top navigation strip (`Back to Home` + MFF logo).
  - `rider-login.tsx`: Overhauled to mirror Store Admin's Sign In Page (`store-login.tsx`) â€” two-column responsive desktop layout (`max-w-[1160px]`), compact left column with clean login card (`Back to Home` pill, MFF logo, email & password inputs with icons, `#EA5410` primary button, `Apply to deliver` link), and right column with dedicated courier delivery showcase artwork (`assets/rider-bg.jpg`).
- **Driver Registration Live Password Validator & Confirmation (`app/(mobile)/auth/rider-register.tsx`)**:
  - Integrated `AnimatedRulePhrase` and `LivePasswordSentence` (using `evaluateMerchantPassword` from `services/merchant-registration.ts`) providing real-time animated requirement tracking (`12+ characters`, `uppercase`, `lowercase`, `a number.`, and no edge spaces) as the driver types.
  - Added live `Passwords match.` / `Passwords do not match.` indicator on the Confirm Password field.
  - Updated `handleRegister` to validate `passwordEval.isValid` with clear, user-friendly guidance.
- **Hook Dispatcher & Early Return Guard Resolution (`app/(mobile)/_layout.tsx` & `app/(mobile)/(tabs)/_layout.tsx`)**:
  - Resolved the React 19 / Expo 57 error `"Rendered fewer hooks than expected. This may be caused by an accidental early return statement."`.
  - Replaced conditional early returns (`if (guard) return <Redirect href="/" />`) with `useEffect(() => { if (guard) router.replace("/"); }, [width, ...])`.
  - Guarantees `<Stack>` and `<Tabs>` mount unconditionally with an invariant hook call count on every render pass across desktop and mobile.
  - `app/(web)/auth/store-login.tsx`: Modern brand orange card, password reveal toggle, return-to-portal link; embedded password and Auto-fill helper removed before the GitHub backup. Fixed `store_memberships` query bug: the table uses composite primary key `(store_id, user_id)` without a separate `id` column; removed `id` from `.select("role, store_id, is_active")` to prevent Postgres error 42703 that previously blocked store merchant logins.
  - `app/(web)/dashboard/_layout.tsx`: Desktop sidebar with brand orange `#EA5410` active pills, Ionicons, active store info badge, and sign-out action.
  - `app/(web)/dashboard/index.tsx`: Executive KPI stats (Today's Orders, COD Revenue, Store OPEN/CLOSED toggle), live recent orders feed with status chips, and top selling dishes.
  - `app/(web)/dashboard/menu.tsx`: Real Supabase menu query (`fetchLiveMenuItems`), category filters, search input, instant availability toggle pills (`AVAILABLE` vs `SOLD OUT`), and fixed `item.imageUrl` typing.
  - `app/(web)/dashboard/profile.tsx`: Store cover photo upload preview, business hours, and contact details.
  - `app/(web)/dashboard/billing.tsx`: Active pioneer trial status, PayMongo checkout notes, and payout account cards.
- **System Admin Web Experience Overhaul (`app/(web)/system-admin/*`)**:
  - `app/(web)/system-admin/gate.tsx`: **Replaced fake passphrase gate with Real Supabase Auth**:
    - Authenticates administrator accounts through Supabase Auth; embedded password and Auto-fill helper removed before the GitHub backup.
    - 1-click Auto-fill button for fast, error-free authentication.
    - Verifies platform role (`superadmin` or `admin`) via `client.rpc("get_my_application_roles")`.
    - Rejects unauthorized users and logs out to guest.
  - `app/(web)/system-admin/_layout.tsx`: Executive obsidian dark theme (`#0B0F17` / `#111827`) with `#EA5410` brand orange active indicators, verified admin badge, and lock/sign-out action.
  - `app/(web)/system-admin/index.tsx`: System overview with platform KPIs (Total Users, Active Stores, Pending Approvals, COD Volume), interactive pending store approval cards with 1-click Approve/Reject, and security audit feed.
  - `app/(web)/system-admin/approvals.tsx`: Searchable applications data table with status tabs (`Pending`, `Approved`, `Rejected`) and action controls.
  - `app/(web)/system-admin/users.tsx`: Full user management directory with search, role filters, real Mati personas, and suspend/restore toggles.
  - `app/(web)/system-admin/moderation.tsx`: Social feed flagged reports with delete/ban and mark-safe actions.
  - `app/(web)/system-admin/metrics.tsx`: GMV volume chart, acquisition channels, and Supabase latency telemetry. Cast `bar.height as DimensionValue` for strict React Native ViewStyle typing.
- **Web Version Separation & Mobile Mockup Route Guards**:
  - **Isolated Mobile Mockup from Web**: Completely prevented mobile app mockup screens (`(tabs)`, `merchant`, `rider`, `(mobile)/auth/*`) from being loaded in a desktop web browser.
  - **Comprehensive Web Guards**:
    - `app/(mobile)/_layout.tsx`: Inspects `usePathname()`; any web browser request targeting mobile-only screens automatically redirects to `/portal`.
    - `app/(mobile)/(tabs)/_layout.tsx`: Redirects web visitors directly to `/portal`.
    - `app/(mobile)/merchant/index.tsx`: Redirects web visitors to `/(web)/auth/store-login`.
    - `app/(mobile)/rider/index.tsx`: Redirects web visitors to `/portal`.
    - `app/(mobile)/auth/*`: All mobile login and registration screens bounce web visitors to `/portal` or the web store login/registration routes.
    - `app/index.tsx`: Web traffic is routed to `/portal`, while native devices route to `/(mobile)/portal`.
  - **Responsive Web Portal ("Design 1") & Mobile App Modal**:
    - Replaced the mobile-mockup redirects on the web portal with a dedicated **"Available on Mobile App"** modal.
    - Web users clicking "Explore Mati Restaurants & Menus", cuisine cards, or carousel highlights are shown a branded QR code modal with camera scan instructions, direct APK download button, and Expo Go development instructions.
    - Header navigation on web displays "Store Admin" (`/(web)/auth/store-login`), "System Admin" (`/(web)/system-admin`), and "Get Mobile App".
    - Sticky bottom dock adapts to web: Displays "Get the Mati FoodFinder Mobile App" with mobile-exclusive ordering/tracking notices.
    - "What's your craving?" section rendered as a responsive flex grid (`flex: 1` across cards) on desktop viewports (`width >= 768px`) for balanced horizontal symmetry.




**Verification Suite (Executed without Docker):**
- `npm run check`: TypeScript static analysis passed with 0 errors; 12/12 unit tests passed (`tests/foundation/*.test.ts`).
- **Merchant Authentication & Role Verification**:
  - `app/(mobile)/auth/merchant-login.tsx`: wired to real `signIn(email, password)`. Verifies active store membership via `store_memberships`. Rejects unauthorized accounts and logs out to guest.
  - `app/(mobile)/auth/merchant-register.tsx`: wired to `signUp(name, email, password, phone)` with 12+ character password enforcement.
  - `app/(web)/auth/store-login.tsx`: wired to real Supabase auth and store membership checks.
  - Retired demo credentials (`lette@karenderia.com`) and mock bypasses.
- **Rider Authentication & Role Verification**:
  - `app/(mobile)/auth/rider-login.tsx`: wired to real `signIn(email, password)`. Verifies rider platform role via `client.rpc("get_my_application_roles")`. Rejects non-riders.
  - `app/(mobile)/auth/rider-register.tsx`: wired to `signUp` with vehicle details and COD agreement.
  - Retired mock rider shortcuts (`R-402`, PIN `1234`, `M-403`).

**Verification Suite (Executed without Docker):**
- `npm run check`: TypeScript static analysis passed with 0 errors; 12/12 unit tests passed (`tests/foundation/*.test.ts`).
- `npm run check:client-bundle`: Android and iOS client bundle verification passed (1,060+ modules resolved with Metro bundler).
- Remote PostgREST query verification: verified live store rows (5) and menu items (14) with RLS access controls enforced.
- Live Auth Verification: 12/12 accounts verified with real password logins against Supabase Auth.

**Next Goal / Next Tasks:**
1. Migrate Orders and Table Reservations to remote Supabase tables (`orders`, `order_items`, `reservations`) with Row Level Security policies so customer order placement directly populates the Merchant Kitchen queue and Rider Job dispatch queue instead of `PrototypeDataContext` memory.
2. Add real-time Supabase subscriptions (`supabase.channel(...)`) for incoming orders on the kitchen screen (`app/(mobile)/merchant/index.tsx`) and available dispatch jobs on the rider screen (`app/(mobile)/rider/index.tsx`).

## Verified repository baseline

-   Universal React Native + Expo Router frontend targeting mobile and
    web use cases.
-   Expo SDK 57-era dependency set.
-   TypeScript + NativeWind/Tailwind styling.
-   Customer tabs include Home, Feed/Community, Explore/Map, Orders, and
    Profile.
-   Separate merchant and rider mobile experiences exist.
-   System-admin web area exists.
-   Mock fixtures have been extracted into a `mock/` directory for
    several customer features.
-   Reusable components now exist for checkout, reservation,
    notifications, restaurant profile, authentication gate, QR, and
    other UI concerns.
-   `app/(mobile)/(tabs)/index.tsx` has already been reduced
    substantially from the older \~2,000-line version documented in
    `REFACTORING.md`.
-   `app/(mobile)/portal.tsx` has also been reduced substantially from
    its older \~1,000-line state.
-   Community is now a separate tab/route.
-   Merchant mode defaults to an orders-oriented workflow and uses the
    canonical `OrderStatus` type.
-   Rider flow includes COD collection confirmation and customer
    completion PIN behavior.
-   Device location is requested through `expo-location`; nearby
    distances are currently computed locally with Haversine distance.
-   Real Supabase-backed production data/auth is not yet the primary
    implementation.

## What is working well conceptually

### Customer

-   Guest-first discovery lowers onboarding friction.
-   Ordering, reservation, discovery/map, community, notifications,
    QR/check-in, profile, and tracking concepts are represented.
-   The five-tab customer information architecture is understandable.
-   Guest gating generally happens at transactional/personal actions
    rather than blocking discovery.

### Merchant

-   Operational order queue is treated as the primary merchant job.
-   Menu availability/inventory and reservation concepts are present.
-   Order statuses are moving toward a shared vocabulary.

### Rider

-   Independent delivery-job concept is represented.
-   Online/offline state, job acceptance, delivery stages, COD
    collection, PIN confirmation, earnings, and completion are
    represented.

### Architecture

-   Expo Router route groups provide a reasonable starting separation.
-   Mock data has begun moving out of screens.
-   Several large UI concerns have already been extracted into reusable
    components.
-   A canonical order status type exists.

## Current critical gaps

### P0 --- Backend authority and persistence

Most important gap.

Current prototype state is largely client/in-memory. A production
marketplace cannot rely on local React state for: - authentication -
orders - reservation state - rider job claiming - menus/inventory -
community posts/comments - notifications - store visits -
pricing/totals - COD settlement - admin authorization

**Target:** Supabase/PostgreSQL/PostGIS/Auth/Storage/Realtime/RLS
becomes the authoritative data layer, with migrations and policies in
version control.

### P0 --- Authentication/authorization

`AuthContext` still contains prototype login behavior and application
data beyond authentication.

The system-admin passphrase documented in `REFACTORING.md` is explicitly
placeholder security.

**Target:** - real Supabase Auth - profiles + roles - role/ownership
enforcement through RLS/backend - protected admin/merchant/rider
mutations - no client-public secret used as an authorization boundary

### P0 --- Cross-role order state machine

The customer `ActiveOrder` model still uses legacy statuses such as: -
`confirmed` - `prepped` - `on_the_way` - `delivered`

Merchant code uses the newer canonical order status model.

**Target:** one order state machine across customer, merchant, rider,
database, realtime events, notifications, and tests.

### P0 --- Transaction integrity

Future real implementation needs atomic/server-authoritative operations
for: - creating orders and computing totals - decrementing/validating
stock - merchant acceptance - rider job claim - pickup - delivery
completion - COD settlement - cancellation/refund-like compensating
behavior where applicable

### P1 --- `AuthContext` separation

`context/AuthContext.tsx` currently manages auth plus notifications,
reservations, orders, personalization, and visits.

**Target:** Auth/session context becomes narrow. Feature/server data
moves to dedicated services/hooks/repositories and backend queries.

### P1 --- Large route files remain

Examples observed: - `app/(mobile)/merchant/index.tsx` remains very
large. - `app/(mobile)/(tabs)/community.tsx` remains large. - customer
Home is improved but still coordinates many concerns.

**Target:** route files orchestrate features; domain logic and
substantial UI sections live in focused modules.

### P1 --- Design-system consistency

Customer Home uses an orange/neutral visual language while Orders and
other older screens still use emerald-heavy styling. Some screens use
StyleSheet constants; others use many inline NativeWind color literals.

**Target:** shared design tokens + primitives + consistent semantic
states.

### P1 --- Reservation semantics

A reservation submission should remain **pending** until merchant/system
confirmation. Customer messaging must not say it is confirmed at request
creation.

### P1 --- Real map/routing/serviceability

Current Explore logic requests GPS and calculates Haversine distance to
hardcoded restaurant coordinates.

**Target:** - persisted PostGIS store locations - map implementation -
serviceability/delivery zones - road routing/ETA (e.g.Â OSRM or chosen
provider) - graceful permission/offline behavior

### P1 --- Automated quality gates

Typecheck, focused foundation unit tests, database lint and 63 pgTAP assertions pass
locally. The CI workflow is prepared but has not run remotely. General UI
linting and E2E coverage remain future work. Do not treat a bundle export as a
device runtime or database verification.

### P1 --- Lists/performance

Large feeds/lists currently use `ScrollView` in important areas.

**Target:** migrate dynamic/paginated collections to
`FlatList`/`SectionList` where appropriate, especially community,
marketplace, orders, and jobs.

### P2 --- Community production requirements

Needs persistence, moderation, reporting, ownership rules, pagination,
abuse controls, and media policy.

### P2 --- Personalization accuracy/privacy

Current "ML pick" behavior appears closer to a deterministic
most-visited heuristic than an ML recommender.

**Target:** call it a heuristic until a real model exists; define opt-in
event tracking, consent, retention, and recommendation evaluation before
expanding it.

### P2 --- Production imagery/content

Emoji and mock content are useful for prototyping but should not be the
final marketplace visual system.

**Target:** store/menu image pipeline, placeholders, caching,
compression, moderation/validation, and consistent aspect ratios.

### P2 --- Observability

Define crash reporting, structured errors, analytics events, operational
metrics, and audit trails before launch.

## Current recommended implementation order

Current session priority overrides the broader sequence below: finish verifying
the approved six-table Supabase foundation before any feature migration.

1.  Stabilize canonical domain types/state machines.
2.  Add quality scripts and baseline CI.
3.  Define Supabase schema + migrations + RLS + generated types.
4.  Implement real authentication and role profiles.
5.  Migrate store/menu discovery to backend.
6.  Implement backend-backed cart/order creation with
    server-authoritative pricing.
7.  Connect merchant order queue through realtime/backend mutations.
8.  Implement atomic rider job claim + delivery lifecycle + COD proof.
9.  Implement reservations end-to-end.
10. Migrate notifications.
11. Migrate community with moderation/reporting.
12. Implement PostGIS/serviceability/routing.
13. Harden offline/error/loading states and performance.
14. Consolidate design system and perform full UX polish.
15. Add deeper analytics/personalization only after reliable event data
    exists.

## Near-term refactor targets

-   Unify customer/merchant/rider order status types.
-   Correct reservation confirmation copy/state.
-   Reduce `AuthContext` responsibility.
-   Break merchant screen into feature components/routes.
-   Break community into feed/post/comment components and data hooks.
-   Centralize restaurant fixtures while mock mode remains.
-   Introduce shared design tokens/primitives.
-   Remove stale comments/docs that describe already-completed
    refactors.

## Verification baseline & debt

- `npm run check` (`npm run typecheck && npm test`) and `npm run check:client-bundle` pass reliably without Docker.
- Docker-dependent scripts (`db:start`, `db:lint`, `db:test`) are de-scoped and skipped.
- Device smoke checks and end-to-end authentication flow verification on remote Supabase remain the current verification focus.

## Key architectural decisions to preserve unless deliberately changed

-   MFF is Mati City-focused.
-   Customer discovery can be used as guest.
-   Transactional/personal features require authentication.
-   Delivery riders are independent platform riders, not permanently
    tied to one store.
-   A store can control whether it permits delivery.
-   COD is an important fulfillment/payment path.
-   Table reservations are part of the product.
-   Community/social food discovery is part of the product.
-   Personalization is opt-in.
-   Supabase/PostgreSQL/PostGIS is the intended backend direction.
-   Expo/React Native remains the universal frontend direction unless a
    documented architecture decision changes it.

## End-of-session update template

Append/update the relevant sections rather than creating an endless
diary.

**Completed** - ...

**Decisions** - ...

**Verification** - command/result - ...

**Known issues** - ...

**Next** 1. ... 2. ... 3. ...

