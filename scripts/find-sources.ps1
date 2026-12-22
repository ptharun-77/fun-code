<#
.SYNOPSIS
Safely searches source files under apps/ and packages/ in the FUN CODE monorepo
without descending into node_modules, .git, dist, coverage, or build directories.
#>
[CmdletBinding()]
param(
  [string]$Root = '',
  [string[]]$Roots = @('apps', 'packages'),
  [string[]]$Include = @('*.ts', '*.tsx', '*.js', '*.jsx', '*.mjs', '*.cjs'),
  [string[]]$ExcludeDirs = @('node_modules', '.git', 'dist', 'coverage', 'build'),
  [string]$Pattern
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($Root)) {
  $scriptDir = if (-not [string]::IsNullOrWhiteSpace($PSScriptRoot)) {
    $PSScriptRoot
  } else {
    Split-Path -Parent $MyInvocation.MyCommand.Path
  }
  $Root = (Resolve-Path -LiteralPath (Join-Path $scriptDir '..')).Path
}

$excludedSet = [System.Collections.Generic.HashSet[string]]::new(
  [System.StringComparer]::OrdinalIgnoreCase
)
foreach ($entry in $ExcludeDirs) {
  foreach ($dirName in ($entry -split ',')) {
    if (-not [string]::IsNullOrWhiteSpace($dirName)) {
      [void]$excludedSet.Add($dirName.Trim())
    }
  }
}

$patterns = @(
  foreach ($entry in $Include) {
    foreach ($glob in ($entry -split ',')) {
      if (-not [string]::IsNullOrWhiteSpace($glob)) {
        [System.Management.Automation.WildcardPattern]::new(
          $glob.Trim(),
          [System.Management.Automation.WildcardOptions]::IgnoreCase
        )
      }
    }
  }
)

function Test-ShouldSkipDirectory {
  param(
    [Parameter(Mandatory = $true)]
    [System.IO.DirectoryInfo]$Directory,
    [Parameter(Mandatory = $true)]
    [System.Collections.Generic.HashSet[string]]$ExcludedNames
  )

  if ($ExcludedNames.Contains($Directory.Name)) {
    return $true
  }

  try {
    return (($Directory.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
  } catch [System.IO.IOException], [System.UnauthorizedAccessException], [System.Security.SecurityException] {
    return $true
  }
}

$visitedDirs = [System.Collections.Generic.HashSet[string]]::new(
  [System.StringComparer]::OrdinalIgnoreCase
)
$queue = [System.Collections.Generic.Queue[string]]::new()

foreach ($entry in $Roots) {
  foreach ($scope in ($entry -split ',')) {
    if ([string]::IsNullOrWhiteSpace($scope)) {
      continue
    }

    $trimmedScope = $scope.Trim()
    $candidate = if ([System.IO.Path]::IsPathRooted($trimmedScope)) {
      $trimmedScope
    } else {
      Join-Path $Root $trimmedScope
    }

    try {
      if (Test-Path -LiteralPath $candidate -PathType Container) {
        $info = [System.IO.DirectoryInfo]::new($candidate)
        if (-not (Test-ShouldSkipDirectory -Directory $info -ExcludedNames $excludedSet)) {
          if ($visitedDirs.Add($info.FullName)) {
            $queue.Enqueue($info.FullName)
          }
        }
      }
    } catch [System.IO.IOException], [System.UnauthorizedAccessException], [System.Security.SecurityException] {
      Write-Warning ("Skipping inaccessible root directory: {0}" -f $candidate)
      continue
    }
  }
}

$matchedFiles = [System.Collections.Generic.List[string]]::new()
while ($queue.Count -gt 0) {
  $currentDir = $queue.Dequeue()

  try {
    if (-not [System.IO.Directory]::Exists($currentDir)) {
      continue
    }
    $dirInfo = [System.IO.DirectoryInfo]::new($currentDir)
    if (Test-ShouldSkipDirectory -Directory $dirInfo -ExcludedNames $excludedSet) {
      continue
    }

    foreach ($subDir in $dirInfo.EnumerateDirectories()) {
      if (Test-ShouldSkipDirectory -Directory $subDir -ExcludedNames $excludedSet) {
        continue
      }
      if ($visitedDirs.Add($subDir.FullName)) {
        $queue.Enqueue($subDir.FullName)
      }
    }

    foreach ($file in $dirInfo.EnumerateFiles()) {
      $isMatch = $false
      foreach ($wildcard in $patterns) {
        if ($wildcard.IsMatch($file.Name)) {
          $isMatch = $true
          break
        }
      }
      if ($isMatch) {
        $matchedFiles.Add($file.FullName)
      }
    }
  } catch [System.IO.IOException], [System.UnauthorizedAccessException], [System.Security.SecurityException] {
    Write-Warning ("Skipping inaccessible or disappearing directory: {0}" -f $currentDir)
    continue
  }
}

if ($matchedFiles.Count -eq 0) {
  return
}

$sortedFiles = $matchedFiles | Sort-Object -Unique
if ([string]::IsNullOrEmpty($Pattern)) {
  $sortedFiles
} else {
  $sortedFiles | Select-String -Pattern $Pattern -ErrorAction SilentlyContinue
}
