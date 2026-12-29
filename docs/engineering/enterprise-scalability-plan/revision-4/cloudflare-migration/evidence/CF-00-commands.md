# CF-00 reproduction

PowerShell from the remediation root. Per-job process environment used CI=true and an unset TASKTUNE_SQLSERVER_TEST_CONNECTION before the loopback guard. The local SQL build, license, NuGet, compile, lint, migration and Vitest intermediate exits were zero. The paths below refer to private log names. Output is not published.

```powershell
backend.log (exit 0)
if ((sqlcmd -S 'lpc:.\SQLEXPRESS' -E -C -l 4 -Q "SET NOCOUNT ON; SELECT CONNECTIONPROPERTY('net_transport'),SERVERPROPERTY('InstanceName')" -W) -match 'Shared memory SQLEXPRESS') { $env:TASKTUNE_SQLSERVER_TEST_CONNECTION='Server=lpc:.\SQLEXPRESS;Database=TaskTuneDisposable_'+[guid]::NewGuid().ToString('N')+';Integrated Security=True;TrustServerCertificate=True'; dotnet build tasktune-backend/TaskTuneAPI/TaskTune.slnx -c Release --no-restore; "build $LASTEXITCODE"; if(!$LASTEXITCODE){dotnet test tasktune-backend/TaskTuneAPI/TaskTune.Tests/TaskTune.Tests.csproj -c Release --no-build}} else {throw 'Local SQL unavailable'}

frontend.log (exit 0)
Set-Location tasktune-frontend; npm.cmd run lint; "lint $LASTEXITCODE"; npm.cmd test; "tests $LASTEXITCODE"; npm.cmd run build; "build $LASTEXITCODE"

python.log (exit 0)
python -B scripts/verify_r4_wave2.py; "wave $LASTEXITCODE"; .venv-remediation/Scripts/python.exe -m compileall -q tasktune-agents; "compile $LASTEXITCODE"; .venv-remediation/Scripts/python.exe -m pytest scripts/tests/test_r4_migrations.py -q; "migrations $LASTEXITCODE"; .venv-remediation/Scripts/python.exe -m pytest scripts/tests tasktune-agents/tests -q --tb=short

workers.log (exit 0)
node --test "workers/*/tests/*.test.mjs"

pip.log (exit 1)
.venv-remediation/Scripts/python.exe -m pip_audit --progress-spinner off

audit.log (exit 0)
.venv-remediation/Scripts/python.exe scripts/check-licenses.py --strict; "licenses $LASTEXITCODE"; dotnet list tasktune-backend/TaskTuneAPI/TaskTune.slnx package --vulnerable --include-transitive --no-restore; "nuget $LASTEXITCODE"; Set-Location tasktune-frontend; npm.cmd audit --json

browser.log (exit 0)
$env:NODE_PATH="$env:LOCALAPPDATA/npm-cache/_npx/d77349f55c2be1c0/node_modules"; node scripts/verify_r4_local.cjs --browser

reflection.log (exit 0)
dotnet test tasktune-backend/TaskTuneAPI/TaskTune.Tests/TaskTune.Tests.csproj -c Release --no-build --filter FullyQualifiedName~EmitsRouteAndAuthorizationMetadataInventoryForEveryApiAction --logger "console;verbosity=detailed"
```

Git 2.55.0.windows.3, Git LFS 3.7.1. Inventory commands exited 0. The checked Gitleaks release was downloaded outside the worktree and its ZIP matched the published SHA-256. The scan exited 1 on findings. Recreate the private output directory with a new name before repeating capture.

```powershell
git status -sb -uall
git rev-parse HEAD
git diff --numstat
git diff --cached --stat
git diff --check
git count-objects -vH
git lfs ls-files
git ls-files --others -i --exclude-standard
python "$private/freeze.py"
python "$private/check.py"
Get-Content "$private/reflection.log" | python scripts/r4_route_inventory.py | Set-Content -Encoding utf8 "$private/routes.csv"
& "$private/scanner/gitleaks.exe" dir . --redact=100 --no-banner --report-format json --report-path "$private/full.json" --log-level error
```

The private capture scripts use CFWORK for the output folder, OLDDELTA for the original backup, CFBASE for revision-4/continuation and CFDOCS for revision-4/cloudflare-migration. They capture an inventory at a point in time. Later report additions are expected differences.
