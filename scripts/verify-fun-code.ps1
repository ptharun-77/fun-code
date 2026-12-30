[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Split-Path -Parent $PSScriptRoot)).Path
$repoRootUnix = $repoRoot.Replace('\', '/')
$logDir = Join-Path $env:TEMP 'fun-code-dev-logs'
$failed = $false

function Resolve-WebEnvFile {
    param([string]$Root)
    # Vite development mode precedence
    $candidates = @(
        'apps\web\.env.development.local',
        'apps\web\.env.development',
        'apps\web\.env.local',
        'apps\web\.env'
    )
    foreach ($rel in $candidates) {
        $full = Join-Path $Root $rel
        if (Test-Path $full) {
            return $rel
        }
    }
    return $null
}

function Test-RepoOwnedPortListener {
    param(
        [int]$Port,
        [ValidateSet('api', 'web')]
        [string]$ExpectedService
    )
    $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if (-not $conns) {
        return [PSCustomObject]@{ Found = $false; Owned = $false; Details = 'not listening' }
    }

    $pids = @($conns | Select-Object -ExpandProperty OwningProcess -Unique | Where-Object { $_ -gt 0 })
    $detailsList = @()
    $allOwned = $true
    foreach ($procId in $pids) {
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $procId" -ErrorAction SilentlyContinue
        if (-not $proc) {
            $allOwned = $false
            $detailsList += "PID=$procId (unknown, repoOwned=False)"
            continue
        }

        $name = [string]$proc.Name
        $cmd = [string]$proc.CommandLine
        $isNode = $name -ieq 'node.exe' -or $name -ieq 'node'
        $hasRepoPath = $cmd -and (
            $cmd.IndexOf($repoRoot, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -or
            $cmd.IndexOf($repoRootUnix, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
        )

        $matchesServiceCmd = $false
        if ($ExpectedService -eq 'api') {
            $matchesServiceCmd = $cmd -and (
                $cmd.IndexOf('apps\api\dist\main', [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -or
                $cmd.IndexOf('apps/api/dist/main', [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -or
                $cmd.IndexOf('apps\api\src\main', [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -or
                $cmd.IndexOf('apps/api/src/main', [System.StringComparison]::OrdinalIgnoreCase) -ge 0
            )
        } else {
            $matchesServiceCmd = $cmd -and (
                ($cmd.IndexOf('apps\web', [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -or
                 $cmd.IndexOf('apps/web', [System.StringComparison]::OrdinalIgnoreCase) -ge 0) -and
                $cmd.IndexOf('vite', [System.StringComparison]::OrdinalIgnoreCase) -ge 0
            )
        }

        $owned = $isNode -and $hasRepoPath -and $matchesServiceCmd
        if (-not $owned) {
            $allOwned = $false
        }
        $detailsList += "PID=$procId ($name, repoOwned=$owned)"
    }

    return [PSCustomObject]@{
        Found = $true
        Owned = $allOwned
        Details = ($detailsList -join '; ')
    }
}

$apiEnvPath = Join-Path $repoRoot 'apps\api\.env'
if (Test-Path $apiEnvPath) {
    Write-Host '[PASS] API env file exists: apps\api\.env'
} else {
    Write-Host '[FAIL] API env file is missing: apps\api\.env'
    $failed = $true
}

$activeWebEnv = Resolve-WebEnvFile -Root $repoRoot
if ($activeWebEnv) {
    Write-Host "[PASS] Frontend env file exists: $activeWebEnv"
} else {
    Write-Host '[FAIL] Frontend env file is missing (checked apps\web\.env.development.local, .env.development, .env.local, .env)'
    $failed = $true
}

$apiPortCheck = Test-RepoOwnedPortListener -Port 3001 -ExpectedService 'api'
if ($apiPortCheck.Found -and $apiPortCheck.Owned) {
    Write-Host "[PASS] Port 3001 is listening and owned by FUN CODE ($($apiPortCheck.Details))"
} elseif ($apiPortCheck.Found) {
    Write-Host "[FAIL] Port 3001 is occupied by an unrelated or unverified process ($($apiPortCheck.Details))"
    $failed = $true
} else {
    Write-Host '[FAIL] Port 3001 is not listening'
    $failed = $true
}

try {
    $healthResp = $null
    $lastHealthErr = $null
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        try {
            $healthResp = Invoke-WebRequest -Uri 'http://localhost:3001/api/v1/health' -Headers @{ Origin = 'http://localhost:5174' } -UseBasicParsing -TimeoutSec 15
            break
        } catch {
            $lastHealthErr = $_
            Start-Sleep -Seconds 1
        }
    }
    if (-not $healthResp) {
        throw $lastHealthErr
    }

    $corsHeader = $healthResp.Headers['Access-Control-Allow-Origin']
    $healthJson = $healthResp.Content | ConvertFrom-Json

    if ($healthResp.StatusCode -eq 200 -and $healthJson.status -eq 'ok') {
        Write-Host "[PASS] API health status is ok (HTTP $($healthResp.StatusCode))"
    } else {
        Write-Host "[FAIL] API health status is $($healthJson.status) (HTTP $($healthResp.StatusCode))"
        $failed = $true
    }

    if ($healthJson.checks.firestore -eq 'up') {
        Write-Host '[PASS] Firestore check is up'
    } else {
        Write-Host "[FAIL] Firestore check is $($healthJson.checks.firestore)"
        $failed = $true
    }

    if ($healthJson.checks.redis -eq 'up') {
        Write-Host '[PASS] Redis check is up'
    } else {
        Write-Host "[FAIL] Redis check is $($healthJson.checks.redis)"
        $failed = $true
    }

    if ($corsHeader -eq 'http://localhost:5174') {
        Write-Host '[PASS] API CORS allows http://localhost:5174'
    } else {
        Write-Host "[FAIL] API CORS header was '$corsHeader' (expected 'http://localhost:5174')"
        $failed = $true
    }
} catch {
    Write-Host "[FAIL] Unable to reach http://localhost:3001/api/v1/health: $($_.Exception.Message)"
    $failed = $true
}

$webPortCheck = Test-RepoOwnedPortListener -Port 5174 -ExpectedService 'web'
if ($webPortCheck.Found -and $webPortCheck.Owned) {
    Write-Host "[PASS] Port 5174 is listening and owned by FUN CODE ($($webPortCheck.Details))"
} elseif ($webPortCheck.Found) {
    Write-Host "[FAIL] Port 5174 is occupied by an unrelated or unverified process ($($webPortCheck.Details))"
    $failed = $true
} else {
    Write-Host '[FAIL] Port 5174 is not listening'
    $failed = $true
}

try {
    $webResp = $null
    $lastWebErr = $null
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        try {
            $webResp = Invoke-WebRequest -Uri 'http://localhost:5174/' -UseBasicParsing -TimeoutSec 10
            break
        } catch {
            $lastWebErr = $_
            Start-Sleep -Seconds 1
        }
    }
    if (-not $webResp) {
        throw $lastWebErr
    }
    if ($webResp.StatusCode -eq 200) {
        Write-Host '[PASS] Frontend http://localhost:5174/ returned HTTP 200'
    } else {
        Write-Host "[FAIL] Frontend http://localhost:5174/ returned HTTP $($webResp.StatusCode)"
        $failed = $true
    }
} catch {
    Write-Host "[FAIL] Unable to reach http://localhost:5174/: $($_.Exception.Message)"
    $failed = $true
}

if ($failed) {
    Write-Host "[INFO] Check startup logs in $logDir if a service failed to respond."
    exit 1
}

Write-Host '[PASS] All FUN CODE local infrastructure & health checks succeeded.'
Write-Host '[NOTE] Infrastructure HTTP 200 does NOT prove authenticated Firebase login; sign in at http://localhost:5174/login to verify browser auth & /api/v1/me.'
exit 0
