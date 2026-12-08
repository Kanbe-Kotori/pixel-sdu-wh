[CmdletBinding()]
param(
    [Parameter(Mandatory, Position = 0)]
    [ValidateSet('install', 'dev', 'build', 'build:server', 'start', 'admin:bootstrap', 'admin:create-user', 'preview', 'dev:api', 'dev:admin', 'dev:trial', 'dev:local', 'dev:local:admin', 'export:offline', 'export:beta', 'export:online', 'export:full', 'export:project', 'compile:scene', 'typecheck', 'test:geo', 'test:browser', 'test:api')]
    [string] $Task,
    [Parameter(ValueFromRemainingArguments)]
    [string[]] $TaskArguments
)

$ErrorActionPreference = 'Stop'
$npm = if ([Environment]::OSVersion.Platform -eq 'Win32NT') { 'npm.cmd' } else { 'npm' }
Push-Location (Join-Path $PSScriptRoot '..')
try {
    if ($Task -eq 'install') {
        & $npm ci
    } elseif ($TaskArguments.Count -gt 0) {
        & $npm run $Task -- @TaskArguments
    } else {
        & $npm run $Task
    }
    $status = $LASTEXITCODE
} finally {
    Pop-Location
}
exit $status
