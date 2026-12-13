# Real-app evaluation candidate

Baseline: production `3076f61` (notification fix, PR #93). Candidate: draft PR #94, branch `evaluation/reminder-walk-journey`. Do not merge or promote this branch to production for evaluation. No Harmonica service has been connected or supplied with data.

Use the preview's `/app` route. `/demo/app` is a separate seeded QA/demo route and is not the evaluation destination. The candidate retains the existing stack, design, authentication and backend. It is not an isolated database: signed-in actions use the account's real data. Use an evaluator-controlled account; email/password sign-in stays in the preview, whereas OAuth/email-link redirects can still return to the configured production origin. Preview access may require the owner's Vercel login. No protection setting or authentication allowlist was changed.

## Improvements

- Stephen's “electricity” direction: charcoal/citron Home headline, tactile coral actions, punchier walk copy and a one-shot saved-walk celebration. Real avatars and the existing layout/flows remain; reduced-motion preferences disable animation and transitions. No guilt-based inactivity claims or fictional progress are introduced.
- Includes the baseline's server-confirmed notification enrollment, explicit device-only test send, error/retry handling and expired-device recovery. The existing opt-in sender was restored before this candidate began; candidate work does not change any scheduler.
- Home's Start a walk immediately starts a Neighborhood Walk, including in supported areas. The nearby pick and Explore remain available for deliberate destination discovery. Resume keeps the existing outing.
- A late memory response cannot replace another dog's Journey. Each successful response recalculates both adventure and distinct-place counts. Switching clears the previous dog's visible entries while the new request loads; request versions also reject older A→B→A responses.
- Finishing uses the outing's recorded owner rather than a subsequently selected profile. The persistence bridge enforces this as well. The saved recap opens that owner's Journey, and profile-selection writes are sequenced.
- Server saves receive the elapsed duration rather than the original “Open end” target. Both selected participants and optional media remain intact.

## Review flow

1. Open `/app`, sign in to an evaluator-controlled account, and use real dog profiles.
2. On a Home Screen install, enable notifications in Pack → Settings, choose times, and send a test. The permission prompt and observed receipt require the device owner. Preview installs have their own permission/subscription; production permission does not automatically enroll a preview origin.
3. Tap Start a walk once. Check the timer, Pause/Resume, minimize and return; the same session should remain.
4. Switch the selected dog while a walk is active, then finish online. Check that the server memory belongs to the original outing owner, the correct Journey opens and the elapsed duration is retained.
5. Switch dogs quickly with delayed requests; the displayed memories/counts must follow the final selected dog. Test no-photo and multiple-photo saves, and cancellation without saving.

## Verification boundaries

Automated tests use local mobile emulation and controlled adapters; they are not evidence of an actual iPhone receiving a push or a real signed-in account writing to production. The candidate itself contains no test auth bypass or fixture injection.

The existing phone-only fallback on failed cloud saves is retained; cross-dog offline save/reload and durable cloud retry still need explicit evaluation before a production release. No offline synchronization guarantee is made. Native push, App Store signing, real iPhone delivery, preview OAuth allowlisting and a full authenticated cloud save must not be marked verified without device/account evidence.
