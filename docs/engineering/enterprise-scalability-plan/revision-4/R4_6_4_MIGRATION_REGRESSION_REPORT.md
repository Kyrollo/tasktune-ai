# R4-6.4 — Migration Regression Report (`0001`–`0005`)

**Date:** `2026-12-21` · **Migrations Modified:** **`0`** · **Target DB:** `tasktune-es2-test` (`56aa4dbe-48ec-4fc7-9868-b88de2a4419a`)

| Check | Result | Label |
|---|---|---|
| Active Worker version | `d3a0a1a7-188e-4968-a054-6ccc41a86675` (`Secret Change` atop `6296b01b`) | **`CLOUDFLARE PREVIEW PASS`** |
| `0005` applied count | `cnt = 1` (applied exactly once) | **`LIVE D1 PASS`** |
| `0005` checksum match | `21508f529d1690ef8848c7b94daecc63b336f6e28e5ab1fbffbb80dcf708371a` (disk == DB) | **`LIVE D1 PASS`** |
| `PRAGMA foreign_key_check` | `[]` (`0` violations) | **`LIVE D1 PASS`** |
| Pre-cleanup / post-cleanup `leftover` | `0` / `0` | **`LIVE D1 PASS`** |
| Legacy `es2_*` tables | Untouched | **`LIVE D1 PASS`** |
| 7 protected SHA-256 checksums | All 7 exact match | **`LOCAL PASS`** |
