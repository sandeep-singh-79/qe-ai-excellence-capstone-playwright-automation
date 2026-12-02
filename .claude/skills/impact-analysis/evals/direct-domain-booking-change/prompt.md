Run `@impact-analyzer` for an EventHub PR that modified:
- `src/routes/bookings.ts`
- `src/components/BookingCheckoutModal.tsx`

Verify that Tier 1 smoke floor is preserved, booking UI + API specs are selected in Tier 2, `coreEscalation` is `false`, and unrelated UI specs are deferred.
