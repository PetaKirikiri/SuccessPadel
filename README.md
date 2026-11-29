# SuccessPadel

Weekly padel club competition tracker — standings, admin game settings, LINE Login / LIFF.

## Setup

1. Create a [Supabase](https://supabase.com) project.
2. Apply migration: `supabase/migrations/20260303120000_initial_schema.sql` (Dashboard SQL or `supabase db push`).
3. Copy `.env.example` → `.env.local` and set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
4. Optional LINE: set `VITE_LIFF_ID`, configure Supabase Auth custom OIDC provider `custom:line`, deploy Edge Functions.
5. `npm install && npm run dev`

## Admin bootstrap

After first signup, promote your user:

```sql
update public.profiles set is_admin = true where id = '<your-auth-user-uuid>';
```

## Deploy (Vercel)

- Root: `SuccessPadel`
- Env: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_LIFF_ID`
- Supabase Auth redirect URLs: `https://<your-domain>/auth/callback`
- LINE LIFF endpoint: same production URL

### Public Padel checkout

Use a separate Supabase sandbox and the ChillPay sandbox route to verify a hosted payment, the background callback and the paid booking on the calendar. Set the server-only `CHILLPAY_*` variables listed in `.env.example`. The checkout RPC also uses the booking API’s existing `BOOKING_SUPABASE_URL`, `BOOKING_SUPABASE_PUBLISHABLE_KEY` and `BOOKING_GOOGLE_SESSION_KEY`. The latter must match the booking signing secret already stored in the database.

In the merchant dashboard, set **URL Background** to `https://successpadel.app/api/booking-chillpay` and **URL Result** to `https://successpadel.app/api/booking-chillpay?return=1` for each enabled production channel. Use the equivalent sandbox host for sandbox testing. The signed background notification and an independent payment-status query authorize settlement. The browser return only opens the booking page.

Apply the booking migrations to the booking Supabase project before publishing the web release. Guests can confirm a court or coaching session and pay at the club while online payment is unavailable. The reservation appears on the calendar with an outstanding balance. The owner can publish the cancellation cutoff and outcomes in the booking app’s top-right settings.

Online checkout activates when the cancellation terms are published, the merchant route and channels are configured, and ChillPay is reachable. Test the merchant route in sandbox before enabling production credentials. If an issued payment still needs confirmation, the guest can check its status. Late or partial payments on expired holds remain recorded for staff reconciliation. Review the transaction in ChillPay before issuing any refund.

## Edge Functions

```bash
supabase functions deploy line-liff-auth --no-verify-jwt
supabase functions deploy parse-match
supabase functions deploy weekly-summary
```

Secrets: `OPENAI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (for `line-liff-auth`).
