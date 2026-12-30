[CmdletBinding()]
param(
    [switch]$Restart,
    [int]$TimeoutSeconds = 120
)

$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Split-Path -Parent $PSScriptRoot)).Path
$repoRootUnix = $repoRoot.Replace('\', '/')
$composeFile = Join-Path $repoRoot 'infra\docker\docker-compose.yml'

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

$apiEnvPath = Join-Path $repoRoot 'apps\api\.env'
if (-not (Test-Path $apiEnvPath)) {
    Write-Error "Missing apps\api\.env. Copy apps\api\.env.example to apps\api\.env and configure FIREBASE_PROJECT_ID and credentials before starting FUN CODE."
    exit 1
}

$activeWebEnv = Resolve-WebEnvFile -Root $repoRoot
if (-not $activeWebEnv) {
    Write-Error "Missing frontend environment file (checked apps\web\.env.development.local, .env.development, .env.local, .env). Copy apps\web\.env.example to apps\web\.env.local and configure VITE_FIREBASE_* values."
    exit 1
}
Write-Host "Environment config detected: apps\api\.env and $activeWebEnv"

function Test-RepoOwnedListener {
    param(
        [int]$ProcessId,
        [ValidateSet('api', 'web')]
        [string]$ExpectedService
    )

    $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
    if (-not $proc) {
        return [PSCustomObject]@{
            Owned = $false
            Pid = $ProcessId
            Name = 'unknown'
            ExecutablePath = ''
            CommandLine = ''
            Reason = 'Process metadata unavailable'
        }
    }

    $name = [string]$proc.Name
    $exe = [string]$proc.ExecutablePath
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
    $reason = if ($owned) {
        'Verified FUN CODE listener'
    } elseif (-not $isNode) {
        "Unexpected process name '$name'"
    } elseif (-not $hasRepoPath) {
        'CommandLine does not reference this repository'
    } else {
        "CommandLine does not match expected $ExpectedService command"
    }

    return [PSCustomObject]@{
        Owned = $owned
        Pid = [int]$proc.ProcessId
        Name = $name
        ExecutablePath = $exe
        CommandLine = $cmd
        Reason = $reason
    }
}

function Get-PortListeners {
    param(
        [int]$Port,
        [ValidateSet('api', 'web')]
        [string]$ExpectedService
    )
    $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if (-not $conns) {
        return @()
    }
    $pids = @($conns | Select-Object -ExpandProperty OwningProcess -Unique | Where-Object { $_ -gt 0 })
    $results = @()
    foreach ($procId in $pids) {
        $results += (Test-RepoOwnedListener -ProcessId $procId -ExpectedService $ExpectedService)
    }
    return $results
}

function Ensure-PortSafeAndHandleRestart {
    param(
        [int]$Port,
        [ValidateSet('api', 'web')]
        [string]$ExpectedService,
        [string]$ServiceLabel,
        [switch]$ShouldRestart
    )

    $listeners = Get-PortListeners -Port $Port -ExpectedService $ExpectedService
    foreach ($listener in $listeners) {
        if (-not $listener.Owned) {
            Write-Error (
                "Port $Port ($ServiceLabel) is occupied by an unrelated or unverified process and will NOT be terminated or reused.`n" +
                "  Reason: $($listener.Reason)`n" +
                "  PID: $($listener.Pid)`n" +
                "  Name: $($listener.Name)`n" +
                "  Executable: $($listener.ExecutablePath)`n" +
                "  CommandLine: $($listener.CommandLine)"
            )
            exit 1
        }
    }

    if ($listeners.Count -eq 0) {
        return $false
    }

    if ($ShouldRestart) {
        foreach ($listener in $listeners) {
            Write-Host "Stopping verified FUN CODE $ServiceLabel listener PID $($listener.Pid) on port $Port..."
            Stop-Process -Id $listener.Pid -Force -ErrorAction Stop
        }
        $waitDeadline = (Get-Date).AddSeconds(10)
        while ((Get-Date) -lt $waitDeadline) {
            if ((Get-PortListeners -Port $Port -ExpectedService $ExpectedService).Count -eq 0) {
                return $false
            }
            Start-Sleep -Milliseconds 300
        }
        Write-Error "Verified FUN CODE $ServiceLabel listener on port $Port did not release the port within 10s. Exiting without killing additional processes."
        exit 1
    }

    $reusedPids = ($listeners | ForEach-Object { $_.Pid }) -join ', '
    Write-Host "Reusing verified FUN CODE $ServiceLabel process on port $Port (PID: $reusedPids)."
    return $true
}

function Ensure-DockerAndRedis {
    $dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
    if (-not $dockerCmd) {
        Write-Error 'Docker CLI was not found on PATH. Install Docker Desktop to run the repository Redis service.'
        exit 1
    }

    if (-not (Test-Path $composeFile)) {
        Write-Error "Missing Docker Compose file at $composeFile."
        exit 1
    }

    $dockerReady = $false
    try {
        & docker info *> $null
        if ($LASTEXITCODE -eq 0) {
            $dockerReady = $true
        }
    } catch {
        $dockerReady = $false
    }

    if (-not $dockerReady) {
        $desktopExe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
        if (-not (Test-Path $desktopExe)) {
            Write-Error 'Docker daemon is not running and Docker Desktop was not found at the default path. Start Docker manually and retry.'
            exit 1
        }
        Write-Host 'Docker daemon is not running. Starting Docker Desktop...'
        Start-Process -FilePath $desktopExe | Out-Null

        $dockerDeadline = (Get-Date).AddSeconds(60)
        while ((Get-Date) -lt $dockerDeadline) {
            try {
                & docker info *> $null
                if ($LASTEXITCODE -eq 0) {
                    $dockerReady = $true
                    break
                }
            } catch {
                # Wait for Docker Desktop daemon
            }
            Start-Sleep -Seconds 2
        }

        if (-not $dockerReady) {
            Write-Error 'Docker Desktop did not become ready within 60s. Open Docker Desktop to check its status and retry.'
            exit 1
        }
    }

    $redisState = & docker inspect --format '{{.State.Running}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}' funcode-redis 2>$null
    if ($LASTEXITCODE -ne 0 -or -not ($redisState -like 'true|*')) {
        Write-Host 'Starting Redis service via infra/docker/docker-compose.yml...'
        & docker compose -f $composeFile up -d redis
        if ($LASTEXITCODE -ne 0) {
            Write-Error 'Failed to start Redis via docker compose.'
            exit 1
        }
    } else {
        Write-Host 'Reusing existing funcode-redis container.'
    }

    $redisDeadline = (Get-Date).AddSeconds(30)
    $redisHealthy = $false
    while ((Get-Date) -lt $redisDeadline) {
        $pingOut = & docker exec funcode-redis redis-cli ping 2>$null
        if ($LASTEXITCODE -eq 0 -and ($pingOut -join '').Trim() -eq 'PONG') {
            $redisHealthy = $true
            break
        }
        Start-Sleep -Seconds 1
    }

    if (-not $redisHealthy) {
        Write-Error 'funcode-redis container did not respond with PONG within 30s. Run: docker logs funcode-redis'
        exit 1
    }
    Write-Host 'Redis is healthy (funcode-redis -> PONG).'
}

# 1. Verify ports & ownership BEFORE starting anything
$apiAlreadyRunning = Ensure-PortSafeAndHandleRestart -Port 3001 -ExpectedService 'api' -ServiceLabel 'API' -ShouldRestart:$Restart
$webAlreadyRunning = Ensure-PortSafeAndHandleRestart -Port 5174 -ExpectedService 'web' -ServiceLabel 'Web' -ShouldRestart:$Restart

# 2. Ensure Docker + repository Redis service are running
Ensure-DockerAndRedis

# 3. Prepare log paths and resolve pnpm
$logDir = Join-Path $env:TEMP 'fun-code-dev-logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$apiOutLog = Join-Path $logDir 'api.out.log'
$apiErrLog = Join-Path $logDir 'api.err.log'
$webOutLog = Join-Path $logDir 'web.out.log'
$webErrLog = Join-Path $logDir 'web.err.log'

$pnpmCmd = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
if (-not $pnpmCmd) {
    $pnpmCmd = Get-Command pnpm -ErrorAction Stop
}
$pnpmExe = $pnpmCmd.Source

# 4. Start API first and wait intelligently for readiness (detecting early exit immediately)
$apiProc = $null
if (-not $apiAlreadyRunning) {
    Write-Host "Starting FUN CODE API (port 3001)... Logs: $apiOutLog"
    $apiProc = Start-Process -FilePath $pnpmExe `
        -ArgumentList 'dev:api' `
        -WorkingDirectory $repoRoot `
        -WindowStyle Hidden `
        -PassThru `
        -RedirectStandardOutput $apiOutLog `
        -RedirectStandardError $apiErrLog
}

$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
$apiReady = $false
$lastHealthError = ''
while ((Get-Date) -lt $deadline) {
    if ($apiProc -and $apiProc.HasExited) {
        Write-Host "[ERROR] FUN CODE API process exited early with code $($apiProc.ExitCode)."
        Write-Host "Diagnostic logs: $apiOutLog and $apiErrLog"
        if (Test-Path $apiErrLog) { Get-Content $apiErrLog -Tail 30 }
        if (Test-Path $apiOutLog) { Get-Content $apiOutLog -Tail 30 }
        exit 1
    }

    try {
        $resp = Invoke-WebRequest -Uri 'http://localhost:3001/api/v1/health' -UseBasicParsing -TimeoutSec 15
        if ($resp.StatusCode -eq 200) {
            $json = $resp.Content | ConvertFrom-Json
            if ($json.status -eq 'ok' -and $json.checks.firestore -eq 'up' -and $json.checks.redis -eq 'up') {
                $apiReady = $true
                break
            }
            $lastHealthError = "Health returned status=$($json.status) firestore=$($json.checks.firestore) redis=$($json.checks.redis)"
        } else {
            $lastHealthError = "Health returned HTTP $($resp.StatusCode)"
        }
    } catch {
        $lastHealthError = $_.Exception.Message
    }
    Start-Sleep -Seconds 1
}

if (-not $apiReady) {
    Write-Host "[ERROR] FUN CODE API did not become healthy on http://localhost:3001/api/v1/health within ${TimeoutSeconds}s."
    if ($lastHealthError) {
        Write-Host "Last health check result: $lastHealthError"
    }
    Write-Host "Diagnostic logs: $apiOutLog and $apiErrLog"
    if (Test-Path $apiErrLog) { Get-Content $apiErrLog -Tail 30 }
    if (Test-Path $apiOutLog) { Get-Content $apiOutLog -Tail 30 }
    exit 1
}

# 5. Only after Redis + API are healthy, start Web if not already running
$webProc = $null
if (-not $webAlreadyRunning) {
    Write-Host "Starting FUN CODE Web (port 5174)... Logs: $webOutLog"
    $webProc = Start-Process -FilePath $pnpmExe `
        -ArgumentList 'dev:web' `
        -WorkingDirectory $repoRoot `
        -WindowStyle Hidden `
        -PassThru `
        -RedirectStandardOutput $webOutLog `
        -RedirectStandardError $webErrLog
}

$webDeadline = (Get-Date).AddSeconds(30)
$webReady = $false
$lastWebError = ''
while ((Get-Date) -lt $webDeadline) {
    if ($webProc -and $webProc.HasExited) {
        Write-Host "[ERROR] FUN CODE Web process exited early with code $($webProc.ExitCode)."
        Write-Host "Diagnostic logs: $webOutLog and $webErrLog"
        if (Test-Path $webErrLog) { Get-Content $webErrLog -Tail 30 }
        if (Test-Path $webOutLog) { Get-Content $webOutLog -Tail 30 }
        exit 1
    }

    try {
        $webResp = Invoke-WebRequest -Uri 'http://localhost:5174/' -UseBasicParsing -TimeoutSec 5
        if ($webResp.StatusCode -eq 200) {
            $webReady = $true
            break
        }
        $lastWebError = "Web returned HTTP $($webResp.StatusCode)"
    } catch {
        $lastWebError = $_.Exception.Message
    }
    Start-Sleep -Seconds 1
}

if (-not $webReady) {
    Write-Host "[ERROR] FUN CODE Web did not respond on http://localhost:5174/ within 30s."
    if ($lastWebError) {
        Write-Host "Last Web check result: $lastWebError"
    }
    Write-Host "Diagnostic logs: $webOutLog and $webErrLog"
    if (Test-Path $webErrLog) { Get-Content $webErrLog -Tail 30 }
    exit 1
}

Write-Host 'FUN CODE infrastructure started successfully:'
Write-Host '  Redis: funcode-redis (PONG)'
Write-Host '  API:   http://localhost:3001 (health: ok, firestore: up, redis: up)'
Write-Host '  Web:   http://localhost:5174 (HTTP 200)'
Write-Host "  Logs:  $logDir"
exit 0
