# Plan change requests

1. A user with SETTINGS/EDIT submits a request on /settings/billing (plan, add-ons, note). Expired companies can too.
2. A SUPERADMIN decides on /admin/plan-requests. Rejection needs a reason.
3. Approval is blocked while vehicles or seat users exceed the new plan limits.
4. The owner sees the status on the billing page and gets a notification.

Approving a plan gives it 30 days, added to the running paid period (the existing activatePlan rule).
Turning an add-on off needs no approval.

Later, a Click/Payme webhook can implement `PaymentConfirmationPort` and call `approvePlanRequest`.
