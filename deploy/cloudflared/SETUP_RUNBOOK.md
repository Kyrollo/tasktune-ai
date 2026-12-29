# ES-4 Cloudflare Tunnel (`cloudflared`) Setup Runbook — Option 2 (`$0.00/mo`)

**Status:** **RUNBOOK ONLY — NO TUNNEL CREATED, NO DNS MODIFIED**
**Config template:** [`config.yml.template`](config.yml.template)

> [!IMPORTANT]
> CPython Agent Service **MUST** remain bound strictly to **`127.0.0.1:8090`** (loopback only).
> External traffic routes **exclusively** through the authenticated `.NET 10` gateway (`127.0.0.1:5000`).

## 1. Install `cloudflared` (Owner Action — Not Installed on Host)

**Windows (WinGet):**
```powershell
winget install --id Cloudflare.cloudflared --exact
cloudflared --version
```

**WSL2 Ubuntu 24.04 (optional):**
```bash
curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o ~/.local/bin/cloudflared
chmod +x ~/.local/bin/cloudflared
~/.local/bin/cloudflared --version
```

## 2. Create Named Tunnel (Requires Explicit Owner Approval)

```powershell
# Authenticate (browser OAuth; never paste tokens into chat/git)
cloudflared tunnel login

# Create isolated pilot tunnel ($0.00/mo outbound connector)
cloudflared tunnel create tasktune-pilot
```

Copy `config.yml.template` to `config.yml`, substitute `<TUNNEL_UUID>` and credentials-file path, and **keep the catch-all `- service: http_status:404` rule** so `127.0.0.1:8090` is never exposed.

## 3. Start Local Services (Loopback-Bound)

```powershell
# 1. Internal CPython Agent Service (loopback ONLY; HMAC keyring required)
$env:TASKTUNE_AGENT_HMAC_KEYRING_JSON = '{"k2":"<32+ byte secret>"}'
.\.venv-remediation\Scripts\python.exe -m uvicorn internal_service.app:app --app-dir tasktune-agents --host 127.0.0.1 --port 8090

# 2. .NET 10 Gateway (loopback ONLY; BCrypt $2a$11$ + PDF + HMAC proxy to 127.0.0.1:8090)
# Bound to http://127.0.0.1:5000

# 3. Validate tunnel config BEFORE running
cloudflared tunnel --config deploy\cloudflared\config.yml ingress validate
cloudflared tunnel --config deploy\cloudflared\config.yml run tasktune-pilot
```

## 4. Mandatory Security Verification Before Marking `ES-4` `LIVE PASS`
- Verify external request directly to port `8090` is refused/unreachable.
- Verify unsigned / replayed (`>300 s`) / tampered-tenant calls to `/internal/agents/*/run` return `401`/`403`.
- Verify `k1`→`k2` HMAC key rotation succeeds without downtime.
- Verify timeout, disconnect, and retry behavior produces zero duplicate side effects.
