# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: eventhub/ui/failing-demo.spec.ts >> Failing demo >> always fails: login with wrong credentials is expected to succeed
- Location: tests/eventhub/ui/failing-demo.spec.ts:17:7

# Error details

```
Error: Missing env var EVENTHUB_EMAIL. Set it in .env locally (see .env.example) or as a GitHub secret in CI.
```

# Page snapshot

```yaml
- generic [active] [ref=e1]:
  - generic [ref=e2]:
    - generic [ref=e3]:
      - generic [ref=e4]:
        - generic [ref=e5]:
          - generic [ref=e6]: RSA
          - generic [ref=e7]: Rahul Shetty Academy
        - generic [ref=e11]:
          - generic [ref=e12]:
            - generic [ref=e13]: Next event · In person
            - generic [ref=e14]: Limited seats
          - generic [ref=e16]:
            - img "Rahul Shetty" [ref=e17]
            - generic [ref=e18]:
              - heading "QA Summit Hyderabad" [level=3] [ref=e19]
              - paragraph [ref=e20]: with Rahul Shetty
              - paragraph [ref=e21]: Instructor to 1M+ QA learners · Founder, Rahul Shetty Academy
          - paragraph [ref=e22]: Let's get 2027 right. See how QA is evolving in the AI era and set your career goals in a focused 4-hour event with Rahul Shetty.
          - generic [ref=e23]:
            - generic [ref=e24]:
              - generic [aria-hidden] [ref=e25]: 📅
              - text: Sat, 30 Jan 2027 · 10:00 AM – 2:00 PM
            - generic [ref=e26]:
              - generic [aria-hidden] [ref=e27]: 📍
              - text: IEI ESCI Convention Centre, Gachibowli
          - generic [ref=e28]:
            - generic [ref=e29]: AI Testing
            - generic [ref=e30]: Test Automation
            - generic [ref=e31]: Career Guidance
          - generic [ref=e32]:
            - generic [ref=e33]:
              - paragraph [ref=e34]: Agenda
              - paragraph [ref=e35]: 8 sessions · live Q&A with Rahul Shetty
            - list [ref=e36]:
              - listitem [ref=e37]:
                - generic [ref=e38]: 10:00
                - generic [ref=e39]: "Opening keynote: The State of Software Testing in 2027"
              - listitem [ref=e40]:
                - generic [ref=e41]: 10:15
                - generic [ref=e42]: "The Evolution of AI in Testing: Prompting → Context → Skills → AI Agents"
              - listitem [ref=e43]:
                - generic [ref=e44]: 10:45
                - generic [ref=e45]: "Beyond Script Generation: AI Across the Entire Testing Lifecycle"
              - listitem [ref=e46]:
                - generic [ref=e47]: 11:15
                - generic [ref=e48]: "Don't Just Prompt AI: Teach It Your Thought Process"
              - listitem [ref=e49]:
                - generic [ref=e50]: 11:40
                - generic [ref=e51]: Networking & refreshment break
              - listitem [ref=e52]:
                - generic [ref=e53]: 12:00
                - generic [ref=e54]: "The Future of QA Roles: How Mid & Senior Testers Must Evolve"
              - listitem [ref=e55]:
                - generic [ref=e56]: 12:30
                - generic [ref=e57]: AI May Change Tools, But These QA Skills Will Always Win Jobs
              - listitem [ref=e58]:
                - generic [ref=e59]: 12:55
                - generic [ref=e60]: "From Tester to Creator: Building a Startup Mindset in QA"
              - listitem [ref=e61]:
                - generic [ref=e62]: 13:20
                - generic [ref=e63]: "Your 2027 Career Upgrade: Manual → Automation → AI-Enabled QA"
              - listitem [ref=e64]:
                - generic [ref=e65]: 13:45
                - generic [ref=e66]: Closing session + live Q&A
          - link "Book your seat — Hyderabad, 30 Jan" [ref=e67] [cursor=pointer]:
            - /url: https://rahulshettyacademy.com/hyd-qa-summit
          - paragraph [ref=e70]: Only a limited number of seats available — book early
        - list [ref=e72]:
          - listitem [ref=e73]:
            - generic [ref=e74]: ⚡
            - generic [ref=e75]: Live REST APIs — test real endpoints, not mocks
          - listitem [ref=e76]:
            - generic [ref=e77]: 🔒
            - generic [ref=e78]: Isolated sandbox — your data, your tests, no conflicts
          - listitem [ref=e79]:
            - generic [ref=e80]: 🎫
            - generic [ref=e81]: Auth, CRUD, bookings — flows you'll face on the job
          - listitem [ref=e82]:
            - generic [ref=e83]: 🤖
            - generic [ref=e84]: Built for Selenium, Playwright, RestAssured & more
      - generic [ref=e86]:
        - paragraph [ref=e87]: 50,000+
        - paragraph [ref=e88]: QA engineers trained worldwide
    - generic [ref=e90]:
      - generic [ref=e91]:
        - 'heading "The #1 QA Practice Hub for Automation Engineers" [level=2] [ref=e92]': "The #1 QA Practice Hubfor Automation Engineers"
        - paragraph [ref=e93]: EventHub is a production-grade practice app designed so you can sharpen your testing skills on real-world scenarios — before your next interview or project.
      - link "API Documentation (Swagger)" [ref=e94] [cursor=pointer]:
        - /url: https://api.eventhub.rahulshettyacademy.com/api/docs
      - generic [ref=e97]:
        - generic [ref=e98]:
          - heading "Sign in to EventHub" [level=1] [ref=e102]
          - paragraph [ref=e103]: Enter your credentials to continue
        - generic [ref=e104]:
          - generic [ref=e105]:
            - generic [ref=e106]: Email
            - textbox "Email" [ref=e107]:
              - /placeholder: you@email.com
          - generic [ref=e108]:
            - generic [ref=e109]: Password
            - textbox "Password" [ref=e110]:
              - /placeholder: ••••••
          - button "Sign In" [ref=e111] [cursor=pointer]
        - paragraph [ref=e112]:
          - text: Don't have an account?
          - link "Register" [ref=e113] [cursor=pointer]:
            - /url: /register
      - paragraph [ref=e114]:
        - text: A practice environment by
        - link "RahulShettyAcademy.com" [ref=e115] [cursor=pointer]:
          - /url: https://rahulshettyacademy.com
        - text: — used by QA engineers worldwide to master automation testing.
  - alert [ref=e116]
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