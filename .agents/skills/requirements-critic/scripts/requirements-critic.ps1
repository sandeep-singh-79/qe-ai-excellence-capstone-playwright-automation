param(
  [string]$Requirements = "artifacts/inputs/requirements.md",
  [string]$Openapi = "artifacts/inputs/openapi.json",
  [string]$OutJson = "artifacts/outputs/sprint1/requirements-critique.json",
  [string]$OutMd = "artifacts/outputs/sprint1/requirements-critique.md"
)

$script = Join-Path $PSScriptRoot "..\..\..\..\.claude\skills\requirements-critic\scripts\critique-requirements.mjs"
node $script --requirements $Requirements --openapi $Openapi --out-json $OutJson --out-md $OutMd
