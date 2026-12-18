param([ValidateSet('start','invite','test')][string]$Action='start')
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$env:LOCAL_ONLY='1'
$env:PORT='4317'
$env:DATABASE_URL=(Get-Content -LiteralPath private/dburl -Raw).Trim()
$ctl=Join-Path $PSScriptRoot 'private/pgtools/node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe'
& $ctl -D private/data status | Out-Null
if($LASTEXITCODE -ne 0){
 & $ctl -D private/data -l private/pg.log -o "-h 127.0.0.1 -p 55439" start
 if($LASTEXITCODE -ne 0){throw 'PostgreSQL failed to start'}
}
if($Action -eq 'invite'){node server/admin.mts invite}
elseif($Action -eq 'test'){node --test server/family.test.mts}
else {
 $health=try { Invoke-RestMethod -Uri http://127.0.0.1:4317/health -TimeoutSec 2 } catch { $null }
 if($health.local -and $health.ok){Write-Output 'OneClick http://127.0.0.1:4317'}
 else {node server/main.mts}
}
