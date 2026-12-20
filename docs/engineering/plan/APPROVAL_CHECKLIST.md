# APPROVAL_CHECKLIST.md — please mark and reply

## A. Scope & order
- [ ] Approve phase sequence P0 → P1 → P2 → P3 → P4 → P5 → P6 → P7
- [ ] Allow P4 ‖ P5 parallel work? (yes/no)
- [ ] Approve Phase 0: backup + **commit** of current local changes on `feat/production-remediation` (no push)
- [ ] Authorise pushing branches to GitHub for CI evidence (separate from commit)? (yes/no/later)
- [ ] Budget/time accepted (estimate 140–236 h)

## B. Technical decisions
| # | Decision | Options | My recommendation |
|---|---|---|---|
| D1 | Agent/ClamAV egress | (a) `egress` network + host firewall, (b) forward proxy w/ domain allowlist | (a) now, (b) later |
| D2 | Secrets | (a) Docker secrets/`_FILE`, (b) hardened `.env` | (a) |
| D3 | System email storage | reuse `CommunicationOutbox` vs new table | decide after schema read in P4 (likely new/extended) |
| D4 | Email provider | SMTP relay vs transactional API (bounce webhooks) | SMTP via MailKit first |
| D5 | Token strategy | HttpOnly-cookie refresh + in-memory access vs keep storage + CSP | cookie + memory |
| D6 | **Payment provider** | Stripe / Paymob / Merchant of Record / other | **Pending you** — Stripe if eligible entity, Paymob if Egypt-based w/o foreign entity |
| D7 | Hosting | single VPS compose vs orchestrator; where is SQL Server hosted | single VPS compose (assumption) |
| D8 | Off-host backup target | S3/R2/other | you choose |
| D9 | Independent security reviewer | name/party | you choose |

## C. Inputs I need
- [ ] Seller country & legal entity; billing currencies; B2B/B2C
- [ ] Target market/countries for customers
- [ ] Staging VPS/domain availability and date
- [ ] Email provider/domain; canary mailbox
- [ ] Confirm no real cards/charges will ever be used in testing (plan assumes sandbox only)

## D. Reply options
1. "Approved as is" (+ answers to D1–D9)
2. "Approved with changes: …"
3. "Not approved: …"

**No implementation starts until you reply with explicit approval.**
