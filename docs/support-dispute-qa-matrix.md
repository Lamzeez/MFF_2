# Support Dispute System — Checklist For Manual Testing

This checklist tells you exactly what to do, step by step.
Do the steps in order. Tick the box after each step.
Write the result in the table at the end.

## Words you must know first

- **COD** means: the customer pays cash when the food arrives.
- **PIN** means: a 4-digit number. The customer tells this number to the rider.
- **GPS** means: the location from the phone.
- **Support Case** means: one report that the Support Team must review.
- **Trip fee** means: the delivery fee money. The store pays this fee to the rider.
- **Strike** means: a bad mark on a customer account after a no-show.
  Two strikes pause COD delivery for 30 days.
- **Admin** means: the system administrator. End users see the name "Support Team".
- **SQL Editor** means: the page in Supabase where you run database commands.
  You need it only for the steps marked **[SQL]**.

## Before you start: things you need

- [ ] 1 customer test account.
- [ ] 1 rider test account. The account must be approved already.
- [ ] 1 merchant (store owner) test account.
- [ ] 1 admin account.
- [ ] 1 more customer, 1 more rider, and 1 more store (for test M only).
- [ ] A real phone for the rider, with camera and GPS turned on.
- [ ] A second phone or browser for the customer.
- [ ] A computer browser for the merchant and for the admin.
- [ ] The test store must have a pin on the map. The rider must stand
      within 100 meters of that pin. The system checks this distance.

Do all tests with test accounts only. Do not use real customer orders.

---

## Test A — Customer does not show up. Rider returns the food. Store pays.

**Goal:** Prove the full money flow works.

- [ ] 1. Sign in as the customer. Place a COD delivery order. Use a
      small order (food total below the delivery fee if possible).
- [ ] 2. Sign in as the rider. Accept the job. Go to the store. Confirm pickup.
- [ ] 3. Go to the customer location. Tap **Mark Arrived**.
- [ ] 4. Wait 5 minutes. Call the customer or send a chat message.
- [ ] 5. Tap **Report No-Show**. Choose "Customer did not respond".
- [ ] 6. Confirm the report.
- [ ] 7. You should see: "No-Show Logged". Tap **Return to Store**.
- [ ] 8. You should see: the Earnings tab with one trip fee record.
- [ ] 9. Go to the store. Tap **Sealed-bag photo**. Take the photo with the camera.
      Note: the gallery is not permitted. You must use the camera.
- [ ] 10. Tap **Record return at store**.
- [ ] 11. You should see: "Return Recorded". The status is now
      "Awaiting store confirmation".
- [ ] 12. Sign in as the merchant. Open the dashboard.
- [ ] 13. Find the card "Returned no-show orders".
- [ ] 14. You should see: the photo, the trip fee amount, and the food total.
- [ ] 15. Tap **Received — dispose & pay fee**.
- [ ] 16. You should see: "Trip fee confirmed". The status is now
      "Ready to collect" in both accounts.
- [ ] 17. Sign in as the rider. Open Earnings. Tap **Check in at store to collect**.
- [ ] 18. Go to the merchant. Give the merchant a chance to act.
- [ ] 19. Sign in as the merchant. Tap **Mark fee paid** (inside 15 minutes
      after the rider check-in).
- [ ] 20. You should see: "Trip Fee Paid" for the merchant and "Paid" for the rider.
- [ ] 21. Check COD totals in Earnings. The delivered-order totals must not change.

If step 15 is not visible: write down what the merchant dashboard shows.

## Test B — Store is closed. Rider disposes the food. Merchant confirms next day.

- [ ] 1. Do Test A steps 1 to 6.
- [ ] 2. Go to the closed store. Take the sealed-bag photo.
- [ ] 3. Record the return. (The store is closed. This is correct behavior.)
- [ ] 4. Next day, sign in as the merchant.
- [ ] 5. Tap **Confirm disposed (photo)**.
- [ ] 6. You should see: the fee becomes payable. Collect it as in Test A steps 17–20.

## Test C — Rider keeps the food instead of the fee

- [ ] 1. Do Test A steps 1 to 11 with a small order (food total ≤ delivery fee).
- [ ] 2. Merchant taps **Rider keeps food instead**.
- [ ] 3. You should see: status "Settled with food". No cash is payable.
- [ ] 4. Repeat with a large order (food total > delivery fee).
- [ ] 5. You should see: the button is disabled, with a note that explains
      the limit. The merchant must use a different button.

## Test D — Store disputes the return. Admin denies the rider.

- [ ] 1. Do Test A steps 1 to 11.
- [ ] 2. Merchant taps **Dispute return**. Choose "Rider never arrived".
      Write a description of at least 10 characters. Tap **Send to Support**.
- [ ] 3. You should see: status "Under Support review". The fee is on hold.
      The rider sees a notification about the hold.
- [ ] 4. Sign in as admin. Open **Moderation → Support Cases**.
- [ ] 5. Open the case. Tap **View evidence & rule**.
- [ ] 6. You should see: both accounts, the order, the photo, and fault history.
- [ ] 7. Rule: decision **Deny**. Reported finding: **Minor fault**.
      Reporter finding: **Valid report**. Write a note (minimum 10 characters).
- [ ] 8. Tap **Rule on this case**. Confirm the ruling.
- [ ] 9. You should see: the rider gets a "denied" notification and a fault
      in Users → Account 360. The customer strike does **not** change.

## Test E — Rider files a fake no-show. Customer disputes it. Strike is reversed.

- [ ] 1. Make sure the test customer has 1 strike already (from Test A or B).
- [ ] 2. Place a new COD delivery order. The rider starts the delivery.
- [ ] 3. The rider reports a no-show. The customer is in fact present.
- [ ] 4. Sign in as the customer. Open Orders. Find the cancelled order.
- [ ] 5. Tap **Dispute this report**. Choose "I was present".
      Write what happened (minimum 10 characters). Tap **Send to Support**.
- [ ] 6. You should see: "Support Case #…" on the order card.
- [ ] 7. Try to dispute the same order again.
- [ ] 8. You should see: no second dispute button. Only one case is open.
- [ ] 9. Sign in as admin. Open the case in Moderation → Support Cases.
- [ ] 10. Rule: reporter finding **Valid report**. Reported finding
      **Major fault**. Tick **Reverse one COD strike**. Write the note.
- [ ] 11. Confirm the ruling.
- [ ] 12. You should see: the customer strike count goes down by 1.
      The customer gets a "Strike Reversed" notification.
      The rider gets a fault in Account 360.

## Test F — COD reinstatement request still works (separate process)

- [ ] 1. Use a customer with COD paused (2 strikes).
- [ ] 2. At checkout, send a COD reinstatement request.
- [ ] 3. Admin approves it in Moderation → COD Reviews.
- [ ] 4. You should see: COD delivery works again. Strikes are cleared.
      This path is independent from Test E disputes.

## Test G — Merchant does not act. The fee confirms by itself. [SQL]

**Purpose:** Prove the "next opening + 24 hours" rule on the server.

- [ ] 1. Create a return that waits at "Awaiting store confirmation" (Test A step 11).
- [ ] 2. Write down the store opening hours (Store Profile page).
- [ ] 3. Compute the expected deadline: first opening time **after** the
      rider return time, plus 24 hours. (Example: hours 7:30 AM–9:00 PM,
      return at 10:00 PM → next opening tomorrow 7:30 AM → deadline the
      day after at 7:30 AM.)
- [ ] 4. **[SQL]** In the SQL Editor, set the test record's
      `return_checkin_at` to a time before that deadline minus 24 hours.
      Keep the record id in your notes.
- [ ] 5. Rider opens Earnings (this triggers the automatic check).
- [ ] 6. You should see: status is now "Ready to collect" (payable),
      with no merchant action.
- [ ] 7. Repeat step 4 with a return time inside the deadline window.
- [ ] 8. You should see: the status does **not** change yet.

## Test H — Cash payment gates

- [ ] 1. With a payable fee, merchant tries **Mark fee paid** before the
      rider check-in. You should see: the button is disabled.
- [ ] 2. Rider checks in at the store. Wait more than 15 minutes.
- [ ] 3. Merchant refreshes the dashboard.
- [ ] 4. You should see: the button is disabled again (check-in is stale).
- [ ] 5. Rider checks in again. Merchant taps **Mark fee paid** at once.
- [ ] 6. You should see: payment succeeds.

## Test I — Expiry warning and expiry [SQL]

- [ ] 1. On a test payable record, **[SQL]** set `payable_created_at` to
      23 days ago. Keep `expires_at` in the future.
- [ ] 2. Rider opens Earnings. You should see: one "expiring soon" notification.
- [ ] 3. Rider reloads Earnings. You should see: **no** second notification.
- [ ] 4. **[SQL]** Set `expires_at` to the past.
- [ ] 5. Rider reloads Earnings. You should see: status "Claim expired"
      and one expiry notification. The record is still in the list.

## Test J — Customer reports a rude rider

- [ ] 1. Finish a delivery (PIN handover completed).
- [ ] 2. Customer opens Orders. Tap **Report to Support**.
- [ ] 3. Choose **Driver / rider**. Choose "Rude or unprofessional rider".
      Write the details. Send the report.
- [ ] 4. Admin rules in Moderation → Support Cases: reported finding
      **Minor fault**, reporter finding **Valid report**, note required.
- [ ] 5. You should see: the rider gets a warning notification. The fault
      appears in Users → Account 360 for the rider.
      The customer sees only "resolved" — no fault details about the rider.

## Test K — Rider reports a store problem

- [ ] 1. Rider accepts a job. The store is not ready, or refuses handover.
- [ ] 2. Rider taps **Report store issue to Support**. Choose the reason.
      Write the details. Send the report.
- [ ] 3. Admin rules: reported finding **Minor fault** (this faults the
      store owner account).
- [ ] 4. You should see: the store gets a notification. The fault appears
      in Account 360 of the store owner.

## Test L — Honest report, but the evidence does not support it

- [ ] 1. Customer files a driver report. The evidence shows the rider did
      nothing wrong (for example, GPS shows a correct, on-time delivery).
- [ ] 2. Admin rules: reporter finding **Unfounded but good faith**.
      Reported finding **No violation**.
- [ ] 3. You should see: **no fault on either side**.
      The reporter's pattern count goes up by 1 in Account 360.
      (Repeat 3 times to see the pattern number grow. No automatic penalty.)

## Test M — Privacy and isolation

- [ ] 1. Customer session: open the API/table browser for the customer and
      try to read the fee records table (`rider_no_show_compensations`).
- [ ] 2. You should see: zero rows. The customer must never see fee GPS or photos.
- [ ] 3. Sign in as the second rider. Open Earnings.
- [ ] 4. You should see: none of the first rider's fee records.
- [ ] 5. Sign in as the second store. Open the dashboard.
- [ ] 6. You should see: none of the first store's returned orders.
- [ ] 7. In the Supabase table editor, open Notifications.
- [ ] 8. For each ruling in Tests D, E, J, K: confirm each notification
      went only to its own user, with only that user's outcome text.

## Test N — Main flows still work (regression)

- [ ] 1. Guest (not signed in): browse stores, a store page, and the menu.
      You should **not** be forced to sign in yet.
- [ ] 2. Pickup order: complete it. You should see normal completion.
- [ ] 3. Dine-in QR order: scan, order, merchant confirms. Normal completion.
- [ ] 4. COD delivery with PIN: complete it. Confirm COD cash in the
      merchant dashboard (existing flow).
- [ ] 5. Moderation: Community, Rider Cash, and COD scopes still load.
- [ ] 6. Sidebar Moderation badge: compare with the sum of the four
      pending counts (Community + Rider Cash + COD + Support). They must match.

---

## Result table (fill in for every test)

| Test | Result (Pass/Fail) | Date | Tester name | Evidence (order number / case number / screenshot) | Notes |
|------|--------------------|------|-------------|--------------------------------------------------------|-------|
| A |  |  |  |  |  |
| B |  |  |  |  |  |
| C |  |  |  |  |  |
| D |  |  |  |  |  |
| E |  |  |  |  |  |
| F |  |  |  |  |  |
| G |  |  |  |  |  |
| H |  |  |  |  |  |
| I |  |  |  |  |  |
| J |  |  |  |  |  |
| K |  |  |  |  |  |
| L |  |  |  |  |  |
| M |  |  |  |  |  |
| N |  |  |  |  |  |

**Rule for failures:** Stop at the failed step. Write the exact screen text
you saw. Do not continue to later steps that depend on the failed step.
