param([string]$OutputDirectory = "artifacts")
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
[xml]$props = Get-Content -LiteralPath (Join-Path $root "Directory.Build.props") -Raw
$meta = $props.Project.PropertyGroup
$version = "$($meta.SdkApiMajor).$($meta.SdkApiMinor).0"
$contracts = "FMMatchLens.Contracts"
$source = Join-Path $root "src/$contracts"
$build = Join-Path $source "bin/Release/net6.0"
$output = (New-Item -Path $OutputDirectory -ItemType Directory -Force).FullName
$temp = Join-Path ([IO.Path]::GetTempPath()) ("lens-sdk-" + [guid]::NewGuid().ToString("N"))
$stage = Join-Path $temp "sdk"
$target = Join-Path $output "FMMatchLens-sdk-v$($meta.ProjectVersion).zip"
function Invoke-CheckedBuild([string]$Project, [string[]]$Properties = @()) {
  dotnet build $Project -c Release @Properties
  if ($LASTEXITCODE -ne 0) { throw "Consumer build failed for $Project" }
}
try {
  foreach ($folder in @("ref/net6.0", "nuget", "tests/FMMatchLens.Sdk.Tests", "examples/MinimalConsumer")) {
    New-Item -Path (Join-Path $stage $folder) -ItemType Directory -Force | Out-Null
  }
  dotnet pack $source -c Release --no-build -o "$stage/nuget"
  if ($LASTEXITCODE -ne 0 -or !(Test-Path "$stage/nuget/$contracts.$version.nupkg")) { throw "Missing Contracts package $version" }
  foreach ($extension in "dll","xml") {
    Copy-Item -LiteralPath "$build/$contracts.$extension" -Destination "$stage/ref/net6.0"
  }
  $hostAssembly = "$root/src/FMMatchLens.Plugin/bin/Release/net6.0/plugins/FMMatchLens/$contracts.dll"
  if ((Get-FileHash $hostAssembly).Hash -ne (Get-FileHash "$stage/ref/net6.0/$contracts.dll").Hash) {
    throw "The SDK and plugin must contain the same contract binary."
  }
  Copy-Item -LiteralPath "$root/LICENSE" -Destination $stage
  Copy-Item "$root/tests/FMMatchLens.Sdk.Tests/PublicApi.txt" "$stage/tests/FMMatchLens.Sdk.Tests"
  foreach ($sample in "MinimalConsumer") {
    Get-ChildItem -LiteralPath "$root/examples/$sample" -File | Where-Object Extension -In ".cs", ".csproj", ".md" |
      Copy-Item -Destination "$stage/examples/$sample"
  }
  $files = Get-ChildItem -LiteralPath $stage -File -Recurse | Sort-Object FullName
  $relativeRoot = $stage.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  $files | ForEach-Object {
    $name = $_.FullName.Substring($relativeRoot.Length).Replace('\','/')
    "$((Get-FileHash $_.FullName).Hash.ToLowerInvariant())  $name"
  } | Set-Content -LiteralPath "$stage/SHA256SUMS" -Encoding utf8
  $zip = Join-Path $temp "checked.zip"
  [IO.Compression.ZipFile]::CreateFromDirectory($stage, $zip)
  $check = Join-Path $temp "unpacked"
  [IO.Compression.ZipFile]::ExtractToDirectory($zip, $check)
  $dlls = @(Get-ChildItem $check -File -Recurse -Filter "*.dll")
  if ($dlls.Count -ne 1 -or $dlls[0].Name -ne "$contracts.dll") { throw "Unexpected runtime in the SDK" }
  # Build extracted consumers outside the checkout. These compile-time dependencies never enter the ZIP.
  $bep = Join-Path $temp "BepInEx"
  New-Item -ItemType Directory -Path "$bep/core","$bep/interop" | Out-Null
  Copy-Item "$root/src/FMMatchLens.Plugin/lib/*.dll" "$bep/core"
  Copy-Item "$root/.github/references/UnityEngine.CoreModule/bin/Release/net6.0/UnityEngine.CoreModule.dll" "$bep/interop"
  Invoke-CheckedBuild "$check/examples/MinimalConsumer" @("-p:BepInExDir=$bep")
  foreach ($sample in "MinimalConsumer") {
    $bin = "$check/examples/$sample/bin/Release/net6.0"
    if (!(Test-Path "$bin/$sample.dll") -or (Test-Path "$bin/$contracts.dll")) { throw "Invalid $sample output" }
  }
  Copy-Item -LiteralPath $zip -Destination $target -Force
  Get-FileHash -LiteralPath $target -Algorithm SHA256
} finally {
  $resolvedTemp = [IO.Path]::GetFullPath($temp)
  $temporaryRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  if (!$resolvedTemp.StartsWith($temporaryRoot, [StringComparison]::OrdinalIgnoreCase) -or
      !([IO.Path]::GetFileName($resolvedTemp)).StartsWith("lens-sdk-")) { throw "Unexpected staging path; refusing cleanup." }
  if (Test-Path -LiteralPath $resolvedTemp) { Remove-Item -LiteralPath $resolvedTemp -Recurse -Force }
}
