# Verification scope

This file summarizes retained verification evidence and its limits. Historical results apply only to the source revision, browser build, and configuration stated in the underlying record; they are not a current-head pass.

## Lab browser checks

The repository retains smoke and accessibility reports under `verification/`. Earlier screenshots and reports cover specific lab revisions. Playwright checks exercise browser builds and configured viewport sizes; they do not establish real Safari, physical-device, or screen-reader behavior.

The workflow configures Firefox and WebKit smoke (`browsers` on GitHub-hosted Ubuntu and `windows-browsers` on `windows-latest`), Chromium smoke and axe checks, and Chromium forced-colors emulation. Native Firefox 132.0 and WebKit 18.2 smoke results are retained for earlier revisions. The workflow and its job receipts identify the revisions and environments covered. A later revision requires its own run.

## Limits

- Real Safari on Apple hardware: NOT_RUN.
- VoiceOver, NVDA, and TalkBack: NOT_RUN.
- Physical phones and Windows forced-colors hardware: NOT_RUN.
- Chromium forced-colors emulation does not establish Windows hardware behavior.
- Automated accessibility checks inspect markup and axe findings; they are not screen-reader tests.
- Browser emulation does not establish deployed-site measurements.
