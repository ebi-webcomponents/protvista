<!--
Captured on 1 May 2026 (start of grant Q2) and committed on 2 December 2026.
The run used local commit 1f80729, which was never pushed. It differs from 6af97da
(on main) only in docs/sync-from-main.md, scripts/sync-from-main.sh and yarn.lock,
so the measured code is 6af97da: ProtVista 5 development code with the Canvas
variation track and the configuration-driven refactor. Compare with
summary-14632a3.md, the Q1 baseline on the 4.x code (4.7.2).
-->

# Bench results

Captured: 2026-05-01T11:05:28.231Z
Commit: `1f80729`

Numeric cells show `median (min–max)`.

## Lighthouse (5 runs)

| Scenario | Perf | LCP | TBT | CLS | Speed Index |
|---|---|---|---|---|---|
| `accession=P05067` | 67 (67–68) | 5.7 s (5.6–5.7) | 27 ms (11–29) | 0.00 (0.00–0.00) | 2.3 s (2.1–2.4) |
| `accession=P38398` | 61 (61–62) | 46.6 s (46.3–47.0) | 23 ms (17–67) | 0.00 (0.00–0.00) | 4.4 s (4.0–5.2) |
| `accession=A0A2K5ULD0` | 77 (75–78) | 2.6 s (2.4–2.8) | 18 ms (13–25) | 0.00 (0.00–0.00) | 2.4 s (2.3–2.6) |

### Custom milestones (5 runs)

| Scenario | fetch-and-parse | render | total |
|---|---|---|---|
| `accession=P05067` | 2.1 s (1.6–2.2) | 10 ms (9–10) | 2.1 s (1.6–2.2) |
| `accession=P38398` | 5.6 s (4.9–6.9) | 9 ms (8–9) | 5.6 s (4.9–6.9) |
| `accession=A0A2K5ULD0` | 1.9 s (1.9–2.3) | 9 ms (6–20) | 1.9 s (1.9–2.3) |

## Bundle size (library, `dist/`)

| Total raw | Total gzip | Files |
|---|---|---|
| 4896.7 KB | 1230.4 KB | 2 |
