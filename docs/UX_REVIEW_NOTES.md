# UX walkthrough notes (exploratory, real browser)
Walked through as: owner (desktop), waiter (phone 390px), kitchen (phone), customer (phone QR menu), platform admin.
What worked: owner dashboard/staff/roles readable; waiter phone flow (new order sheet, optional guest fields, add-item sheet) clean and thumb-friendly;
kitchen board large buttons + age badge; customer menu luxurious, mobile-first; admin panel responsive.
Observations (candidate problems):
O1. Login page demo-account list is incomplete (no waiter / waiter_b / cashier_b / admin link) and is rendered unconditionally (a DEMO_HINTS config exists but the page ignores it) -> would leak credentials hints in a real deployment.
O2. A waiter sees title "صندوق و سفارش" and a bottom-nav with one item labelled "صندوق" (a waiter is not at the register; one-item tab bar is pointless).
O3. Open-order cards do not show who owns the table, although open tabs are now shared by all waiters.
O4. In the add-item sheet nothing shows what is already in the order (only a toast), easy to double-add.
O5. Kitchen board lists lines flat, not grouped per table/ticket; no sound or visual alert when new lines arrive.
O6. Owner lands on the POS screen after login; a manager would expect the dashboard.
O7. Role editor lists permission groups in catalog order (kitchen/stock first, orders not first).
O8. Admin panel has no change-password for operators.

## Codex critique and outcome
| Note | Codex verdict | Outcome |
|---|---|---|
| O1 demo hints on login | FIX NOW | Fixed: `GET /api/public/config` → `demoHints` (env `DEMO_HINTS`, default false; the demo compose sets true); helper lists waiter/cashier_b too. |
| O2 waiter labelled "register", one-item tab bar | FIX | Fixed: screen is named "سفارش‌ها" for staff without `order.close`; tab bar hidden when there is one destination. |
| O3 owner of an open tab not shown | FIX | Fixed: card shows "ثبت: <name>" when the tab belongs to someone else. |
| O4 add-item sheet blind to the order | FIX | Fixed: picker cards show a count badge of what the order already holds. |
| O5 kitchen flat list, no alert | DEFEND | Lines poll every 3 s, appear in the "new" column and the tab count; grouping by ticket and sound are pilot follow-ups (ROADMAP). |
| O6 owner lands on POS | FIX | Fixed: after sign-in, users with `report.view` land on the dashboard, others on their first screen. |
| O7 permission groups order | FIX | Fixed: orders, menu, kitchen, stock, reports, management. |
| O8 no operator password change | FIX NOW | Fixed: `POST /api/admin/auth/password` (current password required, ≥10 chars, other sessions revoked, audited) + panel dialog. |
Not done on purpose (documented limits): order-list search/filter (small floors only), operator audit viewer, self-signup.
Tests added: API (`platform-admin.spec.ts` password change + config flag) and browser (`e2e/tests/admin.spec.ts`, `waiter.spec.ts`).

## Round 2: navigation, item editor, inventory (after the owner's review)
The owner called the first design too hasty (navigation inside the header, a small modal for item editing). What changed and what Codex said:

* **Navigation:** both the staff app (desktop) and the operator panel now use a persistent right-hand sidebar (brand, navigation, account block at the foot; branch switcher at the top of the staff one). The admin sidebar starts at 768 px; below that it is a top bar with a drawer. Phones keep the bottom tab bar. The sidebar can be collapsed for the kitchen and remembers the choice. Skip links, `aria-current` and named switches were added.
* **Lists as tables:** tenants and admins in the operator panel are tables with the action column early, so it stays visible on a phone (verified at 390 px, which contradicted one Codex finding).
* **Item editor:** a wide two-column dialog with a live preview of the guest-facing card beside the form (full-screen sheet with the preview on top on phones), sections instead of one long modal, sticky save bar.
* **Sizes:** the stock side of a size is now per-material adjustments, not one ratio.
* **Inventory:** per-material report page, material create/edit/archive, search and filters, paged history.
* **Codex outcome:** several rounds, never a "ready" verdict. Real findings fixed: options screen could save before it had loaded (data-loss risk), zoom was blocked, skip link missing on phones, unlabeled fields, missing loading and empty states, a drawer-over-sheet problem. Two findings were wrong and were checked and rejected (`Radio` import, off-screen action column); one was a style preference (ordering of closing a drawer and opening a sheet) that I kept.
* **Not done:** automatic accessibility testing, a real phone, a design review by a human designer.

