# Jaryo Adaptive Design Lab: review checklist

Non-browser validator: `python3 scripts/validate_lab.py` (expect PASS). Catalog phrase: 19 families · 85 curated + 12 optional (97 total).

## Pending browser checks (not yet executed)
- [ ] Keyboard: per-family radios, unselected entry, arrow wrap, Space select, Expand separate, focus retained after choose
- [ ] Focus visible at 200% zoom; no focus loss when switching families
- [ ] Narrow 320/375: family selector usable; cards stack; summary table scrolls locally; no page-wide horizontal scroll
- [ ] localStorage: save/reload; malformed JSON; unavailable storage; orphaned IDs preserved separately; reset reports persist vs in-memory
- [ ] Two tabs: behavior matches README Known limits (the other tab's write is adopted; each save re-reads storage first)
- [ ] prefers-reduced-motion: F13 demos static/useful
- [ ] DEMO/SAMPLE labels visible; journeys labeled as reference sketches not live composition
- [ ] Copper is labeled as an example palette, not the default

## Rollback
Before changing the lab, preserve your uncommitted work and record the current commit. If validation fails, inspect the failure and revert only the changes from that patch.
