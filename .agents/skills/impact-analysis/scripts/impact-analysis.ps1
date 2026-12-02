param(
  [string]$ChangedFiles = "",
  [string]$AppDiff = "",
  [string]$AppRepo = "",
  [string]$Base = "HEAD~1",
  [string]$Rtm = "artifacts/rtm/rtm.json",
  [string]$Openapi = "artifacts/inputs/openapi.json",
  [string]$Memory = "artifacts/memory.jsonl",
  [string]$TestsDir = "tests/eventhub",
  [string]$OutJson = "artifacts/outputs/sprint1/impact-report.json",
  [string]$OutMd = "artifacts/outputs/sprint1/impact-report.md"
)

$script = Join-Path $PSScriptRoot "..\..\..\..\.claude\skills\impact-analysis\scripts\analyze-impact.mjs"
$argsList = @($script, "--rtm", $Rtm, "--openapi", $Openapi, "--memory", $Memory, "--tests-dir", $TestsDir, "--out-json", $OutJson, "--out-md", $OutMd)
if ($ChangedFiles) { $argsList += @("--changed-files", $ChangedFiles) }
if ($AppDiff) { $argsList += @("--app-diff", $AppDiff) }
if ($AppRepo) { $argsList += @("--app-repo", $AppRepo, "--base", $Base) }
node @argsList
