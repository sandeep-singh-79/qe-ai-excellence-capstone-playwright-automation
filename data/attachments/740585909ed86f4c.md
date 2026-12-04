# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: eventhub/api/api-bookings.spec.ts >> Bookings API @api_bookings >> creates a booking successfully and calculates correct total price
- Location: tests/eventhub/api/api-bookings.spec.ts:8:7

# Error details

```
Error: Missing env var EVENTHUB_EMAIL. Set it in .env locally (see .env.example) or as a GitHub secret in CI.
```

# Test source

```ts
  1  | /** Environment configuration. Loaded from .env locally (by playwright.config.ts) and from GitHub secrets in CI. Credentials have no defaults. */
  2  | 
  3  | export const BASE_URL = process.env.EVENTHUB_BASE_URL ?? 'https://eventhub.rahulshettyacademy.com';
  4  | export const API_BASE_URL = process.env.EVENTHUB_API_URL ?? 'https://api.eventhub.rahulshettyacademy.com/api';
  5  | 
  6  | function required(name: string): string {
  7  |   const value = process.env[name];
  8  |   if (!value) {
> 9  |     throw new Error(`Missing env var ${name}. Set it in .env locally (see .env.example) or as a GitHub secret in CI.`);
     |           ^ Error: Missing env var EVENTHUB_EMAIL. Set it in .env locally (see .env.example) or as a GitHub secret in CI.
  10 |   }
  11 |   return value;
  12 | }
  13 | 
  14 | /** Resolved lazily (on access), so importing config never throws; only tests that actually log in need the credentials. */
  15 | export const USER = {
  16 |   get email(): string {
  17 |     return required('EVENTHUB_EMAIL');
  18 |   },
  19 |   get password(): string {
  20 |     return required('EVENTHUB_PASSWORD');
  21 |   },
  22 | };
  23 | 
```