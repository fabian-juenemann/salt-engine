# PowerShell entry point for the same pinned, verified build inputs.
param([string]$Destination = (Join-Path (Get-Location) 'build/tinybvh'), [switch]$Check)
$ErrorActionPreference = 'Stop'
$arguments = @((Join-Path $PSScriptRoot 'deps.mjs'), $Destination)
if ($Check) { $arguments += '--check' }
& node @arguments
if ($LASTEXITCODE -ne 0) { throw 'TinyBVH verification failed' }
