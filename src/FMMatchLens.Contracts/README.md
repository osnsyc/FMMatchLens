# FMMatchLens.Contracts

Compile-time contracts for BepInEx 6 IL2CPP mods. Install the full FMMatchLens host in the game and enable `[Sdk] Enabled = true`. The host supplies the only runtime copy of this assembly.

```xml
<PackageReference Include="FMMatchLens.Contracts" Version="1.1.0" ExcludeAssets="runtime" />
```

Use `LensApi.TryGetProvider()`, check `ApiMajorVersion == 1` and inspect `Capabilities` before calling optional readers. Archive support was added in 1.1. See the [MinimalConsumer example](https://github.com/osnsyc/FMMatchLens/tree/main/examples/MinimalConsumer).
