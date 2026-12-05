# Phase 5/5B: extraction accuracy and production readiness

## What was measured

The benchmark is deliberately synthetic. It contains 14 authored text fixtures across 11 categories, with separate expected values in `frontend/src/pages/Portal/benchmarks/corpus/ground_truth.json`. Provider names, account identifiers, and amounts are invented. It is not a sample of real customer statements.

PDF.js is also exercised against PDFs generated at test time: a two-page searchable CAS, a rotated searchable policy page, and a rotated image-only page. The image-only file has a one-pixel placeholder and verifies only that it has no text layer. Two other fixtures are authored OCR transcript strings with a synthetic confidence score. Phase 5B also ran the bundled browser OCR against an invented scanned health policy; no real provider scan was measured.

No real financial statement PDFs were available. Phase 5B ran browser end-to-end flows using invented synthetic PDFs in Chromium through an existing temporary Playwright installation and isolated local servers. One image-only synthetic health PDF exercised browser OCR. These runs verify workflow behavior only; there is no real-provider accuracy measurement. No project-local Playwright suite is configured.

## Benchmark results

The repeatable command is `npm run benchmark:extraction`; `npm run benchmark:extraction -- --write` updates `docs/phase5-synthetic-benchmark-results.json`.

| Measure | Result |
| --- | ---: |
| Document type classification | 14/14 (100%) |
| Record precision / recall by identifier | 14/15 (93.3%) / 14/15 (93.3%) |
| Expected field exactness | 59/60 (98.3%) |
| Monetary values | 17/17 (100%) |
| Dates | 15/15 (100%) |
| Identifiers | 14/15 (93.3%) |
| Source evidence page accuracy | 52/52 (100%) |
| Authored missing-field checks absent and flagged | 6/6 |
| Review decisions | 14/14; false approvals 0, false reviews 0 |
| Duplicate detection | 14/14 |
| Unsupported layout detection | 14/14 |
| Processing exceptions | 0 |

The identifier error is intentional: the noisy OCR fixture contains `EH1O01` where the authored expected value is `EH1001`. It produces one false positive and one false negative in identifier-based record matching, and the low-confidence OCR signal routes the document to review. The mismatch is recorded without auto-correction. The ordinary life schedule also requires review because it does not identify a policy subtype clearly.

The original 58/59 field result did not include the printed insurer on the incomplete Life fixture in its expected field set, and it did not score the `missing_fields` declarations. The fixture showed `Example Life Assurance Ltd`, but generic extraction missed `insurer`. I added support for that company-name form, added it to ground truth and evidence checks, and added explicit absence/flag metrics. The General/Motor `name` remains absent by design and is correctly flagged for review. Policy subtype remains unverified in the two Life examples and is counted among the expected missing-field checks.

| Category | Documents | Classification | Record precision / recall | Field exactness | Review |
| --- | ---: | ---: | ---: | ---: | ---: |
| Mutual Funds | 1 | 100% | 100% / 100% | 100% | 1/1 |
| Life | 2 | 100% | 100% / 100% | 100% | 2/2 |
| Health | 2 | 100% | 50% / 50% | 90% | 2/2 |
| Motor | 1 | 100% | 100% / 100% | 100% | 1/1 |
| ULIP | 1 | 100% | 100% / 100% | 100% | 1/1 |
| Fixed Deposit | 2 | 100% | 100% / 100% | 100% | 2/2 |
| PPF | 1 | 100% | 100% / 100% | 100% | 1/1 |
| KVP | 1 | 100% | 100% / 100% | 100% | 1/1 |
| NSC | 1 | 100% | 100% / 100% | 100% | 1/1 |
| Bonds | 1 | 100% | 100% / 100% | 100% | 1/1 |
| Unknown | 1 | 100% | N/A | N/A | 1/1 |

Category scores are fixture counts, not estimates of production accuracy. For Unknown, record and field measures do not apply. Field exactness covers only fields listed in the authored ground truth.

## Deterministic fixes

- Added an explicit ULIP product-type signal so shared life-insurance wording does not outrank a printed ULIP label.
- Added document-classification signals for protection schedules, small-savings certificates, and fixed-deposit advice layouts represented in the corpus.
- Made contradiction detection tolerate OCR text that loses punctuation after a clear financial label, while retaining typed value parsing.
- Added provider-scoped template values for insurer or institution names, with page evidence attached.
- Added benchmark tests for category coverage, noisy OCR review, conflict review, expected absent fields, and the overall metrics.

These changes improve the authored cases. They have not been tuned against actual insurer or bank PDFs.

## Production readiness audit

| Area | Finding |
| --- | --- |
| Authentication and account isolation | Portal endpoints use the portal bearer authenticator and account-scoped lookups. The backend suite passed, including ownership/security tests; browser checks also confirmed family and client accounts cannot read another account's workspace. |
| Import integrity and review | Server-side record validation, transactional imports, extraction attempt metadata, and audit events are covered by the passing backend suite. Browser checks exercised per-record approval, correction, updates, and duplicate detection. |
| Original document storage | Off by default. The only adapter is Fernet-encrypted local storage on a persistent disk; it refuses Vercel. There is no private object-storage adapter. Enabling it requires an encryption key, storage path, and an explicit 1–3650 day retention period. |
| Retention operations | An audited `purge_expired_documents` management command exists. No deployment schedule for it was found. The README documents a separate weekly schedule for portfolio-cache cleanup; that does not purge stored client PDFs. Configure and monitor a document-purge schedule before enabling storage. |
| PDF safety | Upload checks cover PDF signatures, size/page limits, and selected active-content markers. No antivirus scanner is installed; these checks are not malware scanning. Backend ownership and upload-security tests passed. |
| PDF/OCR execution | Parsing and OCR run synchronously in the browser. PDFs are limited to 10 MB; text reading is capped at 500 pages, OCR at 10 pages for policies/investments and 60 for holdings. The browser flow processed one synthetic image-only health policy with bundled OCR; target-device performance and real scans remain unmeasured. |
| Frontend payload | The production build succeeds but warns about large chunks. Output includes an 836 kB main JavaScript chunk, a 938 kB ExcelJS chunk, a 413 kB PDF parser chunk, a 1.38 MB PDF worker, a 2.95 MB English OCR model, and a 3.95 MB OCR WASM asset. These affect first-use download and memory costs; measure them on target devices. |
| Secrets and host configuration | `DEBUG` defaults off, but `DJANGO_SECRET_KEY` falls back to `dev-insecure-key`, and allowed hosts default to localhost. Production must inject a unique secret and explicit host list. No `.env` values were inspected. |
| Database migrations | Migrations 0004–0006 are in the working tree. `makemigrations --check --dry-run` reports no model drift, and all migrations applied to an isolated SQLite database. Production migration state was not inspected and no production migration was run. |
| Backup and rollback | No application-specific database/document restore or migration rollback runbook was found. Document backups must include the encryption key; restoring encrypted files without it is not viable. |
| AI fallback | `DOCUMENT_AI_FALLBACK_ENABLED` defaults false, privacy approval defaults false, and no provider is configured. Fail-closed tests passed. Keep this off until privacy approval and evaluation on authorized, reviewed PDFs show a clear gain. |
| Fund-data sources | Code and tests keep official AMC disclosures primary, use AMFI for fund/NAV reference data, and leave Charlie Alpha disabled by default. Automated provider-failure cases pass; no live source freshness or broad AMC coverage was established in this verification. |

## Verification run

- Frontend: `npm.cmd test` — 9 files, 91 tests passed.
- Frontend: `npm.cmd run build` — passed, with the large-chunk warning described above.
- Synthetic benchmark: 14 documents processed with the metrics above.
- PDF.js generated-PDF checks: 3 passed for multipage extraction/evidence, rotation metadata, and image-only text-layer detection.
- Backend: using an isolated Python 3.12 virtual environment with `backend/requirements.txt`, `manage.py check` reported no issues, `makemigrations --check --dry-run` reported no changes, and `manage.py test` passed all 521 tests. Focused valuation, document-security, record, and portal tests passed all 59 tests.
- Dependency cause: Django was missing because the available base Python environments did not have the backend requirements installed. The repository provides `backend/requirements.txt` but no explicit Python-version pin; the isolated environment used Python 3.12.9. No packages were installed globally.
- Test database safety: the initial default-database test invocation stopped before running because `test_dev_sip` already existed. It was left untouched; verification was rerun against in-memory SQLite.
- Browser E2E: the 12 requested flows were exercised with synthetic documents: PDF upload, classification, scanned-PDF OCR, multi-record detection, required-field review, page evidence, correction, separate approval, category listings, FD valuation, duplicate matching, and family/client access isolation. No browser JavaScript errors were observed. This is not a real-document accuracy result.
- Real-document pilot: no provider PDFs or completed ground truth were available. The repeatable pilot template and local browser runner are in `docs/phase5b-real-document-pilot/` and `frontend/devtools/`.

## Readiness decision

**No-Go for production PDF uploads/release until the blockers below are closed.** The code passes available synthetic and backend checks, but production claims about real-world PDF accuracy are not supported. Run the pilot against an authorized, anonymized, independently reviewed provider corpus; configure a production secret and durable private storage; schedule and monitor retention purges; confirm production migration state; and test database plus encrypted-file restore and rollback. Review the oversized frontend assets on target devices. No deployment or production migration was performed for this audit.
