param(
  [string]$DistributionDirectory = "src/FMMatchLens.Plugin/bin/Release/net6.0/plugins/FMMatchLens",
  [string]$OutputDirectory = "artifacts"
)
$ErrorActionPreference = "Stop"
$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
[xml]$props = Get-Content -LiteralPath (Join-Path $repositoryRoot "Directory.Build.props") -Raw
$version = [string]$props.Project.PropertyGroup.ProjectVersion
$source = (Resolve-Path -LiteralPath $DistributionDirectory).Path
$expected = @(
  "FMMatchLens.Plugin.dll", "FMMatchLens.Contracts.dll", "Microsoft.Data.Sqlite.dll", "SQLitePCLRaw.core.dll",
  "SQLitePCLRaw.provider.e_sqlite3.dll", "SQLitePCLRaw.batteries_v2.dll",
  "native/win-x64/e_sqlite3.dll"
)
$actual = @(Get-ChildItem -LiteralPath $source -Recurse -File | ForEach-Object {
  $_.FullName.Substring($source.Length + 1).Replace('\', '/')
})
if (Compare-Object ($expected | Sort-Object) ($actual | Sort-Object)) {
  throw "Plugin distribution must contain exactly the six managed assemblies and the Windows x64 native library. Clean/rebuild if stale files exist."
}
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$output = (Resolve-Path -LiteralPath $OutputDirectory).Path
$stageRoot = Join-Path ([IO.Path]::GetTempPath()) ("fmmatchlens-package-" + [guid]::NewGuid().ToString('N'))
$pluginTarget = Join-Path $stageRoot "BepInEx/plugins/FMMatchLens"
$configTarget = Join-Path $stageRoot "BepInEx/config"
New-Item -ItemType Directory -Force -Path $pluginTarget, $configTarget | Out-Null
try {
  foreach ($relative in $expected) {
    $destination = Join-Path $pluginTarget $relative
    New-Item -ItemType Directory -Force -Path ([IO.Path]::GetDirectoryName($destination)) | Out-Null
    Copy-Item -LiteralPath (Join-Path $source $relative) -Destination $destination
  }
  Copy-Item -LiteralPath (Join-Path $repositoryRoot "config/com.fmmatchlens.plugin.cfg.example") -Destination $configTarget
  foreach ($document in @("README.md", "README.zh-cn.md", "CHANGELOG.md", "LICENSE")) {
    Copy-Item -LiteralPath (Join-Path $repositoryRoot $document) -Destination $stageRoot
  }
  $archivePath = Join-Path $output "FMMatchLens-plugin-v$version.zip"
  Compress-Archive -Path (Join-Path $stageRoot "*") -DestinationPath $archivePath -CompressionLevel Optimal -Force
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [IO.Compression.ZipFile]::OpenRead($archivePath)
  try {
    $files = @(foreach ($relative in $expected) {
      $file = Get-Item -LiteralPath (Join-Path $source $relative)
      $entry = $zip.Entries | Where-Object { $_.FullName.Replace('\', '/') -eq "BepInEx/plugins/FMMatchLens/$relative" }
      if ($null -eq $entry) { throw "Packaged file missing: $relative" }
      [pscustomobject]@{ Path = $relative; Bytes = $file.Length; CompressedBytes = $entry.CompressedLength }
    })
  }
  finally { $zip.Dispose() }
  $report = [pscustomobject]@{
    Version = $version
    Files = $files
    PluginBytes = ($files | Measure-Object Bytes -Sum).Sum
    PackageUncompressedBytes = (Get-ChildItem -LiteralPath $stageRoot -Recurse -File | Measure-Object Length -Sum).Sum
    ZipBytes = (Get-Item -LiteralPath $archivePath).Length
    Sha256 = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
  }
  $report | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $output "plugin-size-report.json") -Encoding utf8
  $report | ConvertTo-Json -Depth 4
}
finally {
  $resolvedStage = [IO.Path]::GetFullPath($stageRoot)
  $temporaryRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  if (!$resolvedStage.StartsWith($temporaryRoot, [StringComparison]::OrdinalIgnoreCase) -or
      !([IO.Path]::GetFileName($resolvedStage)).StartsWith("fmmatchlens-package-")) { throw "Unexpected staging path; refusing cleanup." }
  Remove-Item -LiteralPath $resolvedStage -Recurse -Force
}
