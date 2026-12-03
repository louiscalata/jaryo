# Roadmap

Jaryo explores interfaces for existing pipelines. The repository contains a design lab, an interface specification, reference screens, and a read-only adaptor prototype. The screens use fictional data. The CLI can render saved pipeline records; it is not a live monitor or a published package.

A checked item below links to a source file or test that demonstrates the capability. Unchecked items remain future work.

## Design source

- [x] Publish the interface specification, reference screens, adaptor prototype, and tests in [`spec/`](spec/).
- [x] Define the visible pipeline states and their sources in the [interface specification](spec/docs/spec/JARYO-INTERFACE-SPEC.md).
- [x] Keep Copper as the skin for the reference screens; it is an example in the lab, not a saved choice.

## Read-only pipeline views

- [x] Map declared steps and recorded states into a `jaryo-view/0` document. Missing declared records are UNKNOWN; undeclared records remain unnamed. See the [adaptor](spec/adaptor/jaryo-adaptor.mjs) and [sample pipeline](spec/pipeline/).
- [x] Read Nisi run journals with a separate adaptor. The view is unauthenticated, input is bounded, and the hash chain is not checked. See [ADAPTOR-V0](spec/docs/adaptor/ADAPTOR-V0.md).
- [x] Compare the Nisi adaptor with Nisi's reader using the tracked [differential corpus](spec/pipeline/fixtures/nisi-differential-corpus.jsonl) and [tests](spec/tests/nisi-differential.test.mjs).
- [x] Provide a read-only CLI that runs from a repository clone: [`spec/adaptor/jaryo-cli.mjs`](spec/adaptor/jaryo-cli.mjs).
- [ ] Connect and validate another independently maintained pipeline against the [acceptance criteria](spec/docs/adaptor/ADAPTOR-V0.md#connect-another-pipeline).
- [ ] Test the CLI with users who did not build it.

## Acceptance work

- [ ] Complete VoiceOver and NVDA checks. NOT_RUN; the automated accessibility check inspects markup structure only (`spec/tests/reference-a11y.test.mjs`).
- [ ] Check the reference screens on a physical phone, including home-screen launch and safe-area behavior. NOT_RUN; simulator checks are not physical-device checks.
- [ ] Check native file-picker behavior with Escape. NOT_RUN; no public evidence is retained.
- [ ] Run a gated action against a sandbox pipeline and verify that refusing or cancelling leaves the pipeline unchanged. The adaptors and pages are read-only.
- [ ] Repeat pipeline acceptance with a second independently maintained pipeline.
- [ ] Gather first-use feedback from people who did not build Jaryo.

## Packaging and deployment

- [x] Document local clone-based use of the read-only CLI in [`spec/README.md`](spec/README.md).
- [ ] Package the CLI for distribution and validate first-use installation with people who did not build it. Jaryo is not published to npm or PyPI.

## Verification scope

The repository's [local checks](AGENTS.md#static-and-dom-checks) cover source validation and jsdom behavior. They do not establish screen-reader or physical-device results. Playwright browser checks, hosted CI, real Safari, Windows forced-colors hardware, and current-head browser results are separate evidence; consult the current workflow for configured jobs and retained receipts. This documentation revision's test results are recorded in the change summary, not treated as product acceptance.

The workflow runs Playwright Firefox and WebKit smoke checks on GitHub-hosted `windows-latest` and Ubuntu runners. Windows Firefox and WebKit smoke runs now use a separate hosted `windows-latest` job. These browser builds do not establish real Safari or physical-device behavior. Current-head results are available in the workflow runs for that revision.
