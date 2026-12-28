using FMMatchLens.Plugin.Services;
using Xunit;

public sealed class MainMenuHookTests
{
    [Fact]
    public void DoesNotTouchTheGameUiUntilTheModuleIsLoaded()
    {
        nint module = 0;
        int reads = 0;
        var gate = new MainMenuHookGate(10, () => module, () => { reads++; return new(1); });
        Assert.False(gate.Ready(0));
        Assert.False(gate.Ready(30_000));
        Assert.Equal(0, reads);

        module = 1;
        for (var now = 31_000; now < 41_000; now += 100) Assert.False(gate.Ready(now));
        Assert.False(gate.Ready(40_999));
        Assert.True(gate.Ready(41_000));
    }

    [Theory]
    [InlineData("module missing")]
    [InlineData("new module")]
    [InlineData("menu closed")]
    [InlineData("new panel")]
    [InlineData("transient UI error")]
    public void RechecksOnTheInstallationFrameAndRequiresANewWindow(string change)
    {
        nint module = 1, panel = 2;
        var fail = false;
        var gate = new MainMenuHookGate(1, () => module, () => fail ? throw new InvalidOperationException() : new(panel));
        Assert.False(gate.Ready(0));
        Assert.False(gate.Ready(500));

        switch (change)
        {
            case "module missing": module = 0; break;
            case "new module": module++; break;
            case "menu closed": panel = 0; break;
            case "new panel": panel++; break;
            case "transient UI error": fail = true; break;
        }
        Assert.False(gate.Ready(1_000));
        var since = module == 0 || panel == 0 || fail ? 1_250 : 1_000;
        if (module == 0) module = 1;
        if (panel == 0) panel = 2;
        fail = false;
        Assert.False(gate.Ready(since));
        Assert.False(gate.Ready(since + 500));
        Assert.False(gate.Ready(since + 999));
        Assert.True(gate.Ready(since + 1_000));
    }

    [Fact]
    public void PausedUnityUpdatesCannotSatisfyTheDelay()
    {
        var gate = new MainMenuHookGate(1, () => 1, () => new MainMenuProbe(2));
        Assert.False(gate.Ready(0));
        Assert.False(gate.Ready(400));
        Assert.False(gate.Ready(10_000));
        Assert.False(gate.Ready(10_500));
        Assert.True(gate.Ready(11_000));
    }

    [Fact]
    public void ABlockingDialogResetsAnOtherwiseUnchangedMenu()
    {
        var probe = new GameMainMenu(typeof(Panels), typeof(Loading));
        Loading.Instance = new Loading();
        Panels.Instance = new Panels { Top = new Panel() };
        var gate = new MainMenuHookGate(1, () => 1, probe.ReadInteractivePanel);
        Assert.False(gate.Ready(0));
        Assert.False(gate.Ready(400));
        Panels.Instance.Top = new Panel { PanelID = new("GenericModalDialog") };
        Assert.False(gate.Ready(700));
        Panels.Instance.Top = new Panel();
        Assert.False(gate.Ready(1_000));
        Assert.False(gate.Ready(1_500));
        Assert.True(gate.Ready(2_000));
    }

    [Fact]
    public void StartsTimingWithoutALoadingScreenManagerAndResetsWhenLoadingOpens()
    {
        var probe = new GameMainMenu(typeof(Panels), typeof(Loading));
        Loading.Instance = null;
        Panels.Instance = new Panels { Top = new Panel() };
        var gate = new MainMenuHookGate(1, () => 1, probe.ReadInteractivePanel);

        Assert.False(gate.Ready(0));
        Assert.False(gate.Ready(500));
        Assert.True(gate.Ready(1_000));

        Assert.False(gate.Ready(1_250));
        Loading.Instance = new Loading { Open = true };
        Assert.Equal("loading screen is open", probe.ReadInteractivePanel().WaitReason);
        Assert.False(gate.Ready(1_750));
        Loading.Instance = null;
        Assert.False(gate.Ready(2_000));
        Assert.False(gate.Ready(2_500));
        Assert.True(gate.Ready(3_000));
    }

    [Fact]
    public void IgnoresDecorationsAndBackgroundButStillBlocksDialogsAndLoadingPanels()
    {
        var probe = new GameMainMenu(typeof(Panels), typeof(Loading));
        var version = new Panel { PanelID = new("GameVersion") };
        var menu = new Panel();
        Loading.Instance = null;
        Panels.Instance = new Panels { Top = version };
        Panels.Instance.OpenPanels.AddRange([
            menu,
            new Panel { PanelID = new("Watermark"), Description = new(20) },
            new Panel { PanelID = new("IntroPanelBackground"), Description = new(0) }
        ]);
        Assert.Equal(123, probe.ReadInteractivePanel().Panel);

        var dialog = new Panel { PanelID = new("GenericModalDialog") };
        Panels.Instance.OpenPanels.Add(dialog);
        Assert.Equal(0, probe.ReadInteractivePanel().Panel);
        Panels.Instance.OpenPanels.Remove(dialog);
        Assert.Equal(123, probe.ReadInteractivePanel().Panel);

        var loading = new Panel { PanelID = new("LoadGameLoadingScreen"), Description = new(5), IsVisible = false, IsLoading = true };
        Panels.Instance.OpenPanels.Add(loading);
        Assert.Equal(0, probe.ReadInteractivePanel().Panel);
        Panels.Instance.OpenPanels.Remove(loading);
        Panels.Instance.OpenPanels.Remove(menu);
        Assert.Equal(0, probe.ReadInteractivePanel().Panel);
    }

    [Fact]
    public void OnlyTheEnabledMainMenuAfterItsEntranceAnimationQualifies()
    {
        var probe = new GameMainMenu(typeof(Panels), typeof(Loading));
        var menu = new Panel();
        Panels.Instance = new Panels { Top = menu };
        Loading.Instance = null;
        Assert.Equal(123, probe.ReadInteractivePanel().Panel);
        Loading.Instance = new Loading { Open = true };
        Assert.Equal(0, probe.ReadInteractivePanel().Panel);
        Loading.Instance.Open = false;
        Assert.Equal(123, probe.ReadInteractivePanel().Panel);

        foreach (var top in new Panel?[]
        {
            null,
            new() { PanelID = new("GenericModalDialog") },
            new() { PanelID = new("LoadGameLoadingScreen") },
            new() { PanelID = new("PortalScreen") },
            new() { IsVisible = false },
            new() { AnimatedIn = false },
            new() { IsActive = false },
            new() { IsLoading = true },
            new() { enabledInHierarchy = false }
        })
        {
            Panels.Instance.Top = top;
            Assert.Equal(0, probe.ReadInteractivePanel().Panel);
        }

        Panels.Instance.Top = menu;
        Assert.Equal(123, probe.ReadInteractivePanel().Panel);
        Panels.Instance = null;
        Assert.Equal(0, probe.ReadInteractivePanel().Panel);
    }

    // Mirror the generated singleton and panel properties without loading the game.
    private class Singleton<T>
    {
        public static T? Instance { get; set; }
        public static bool Exists() => Instance is not null;
    }

    private sealed class Loading : Singleton<Loading>
    {
        public bool Open { get; set; }
        public bool IsScreenOpen() => Open;
    }

    private sealed class Panels : Singleton<Panels>
    {
        public Panel? Top { get; set; }
        public List<Panel> OpenPanels { get; } = [];
        public void GetAllOpenPanels(List<Panel> result)
        {
            if (Top is not null) result.Add(Top);
            result.AddRange(OpenPanels);
        }
    }

    private sealed record PanelId(string name);
    private sealed record PanelDescription(int layer);
    private sealed class Panel
    {
        public PanelId PanelID { get; init; } = new("MainMenu");
        public PanelDescription Description { get; init; } = new(1);
        public bool IsVisible { get; init; } = true;
        public bool AnimatedIn { get; init; } = true;
        public bool IsVisibleAndAnimatedIn => IsVisible && AnimatedIn;
        public bool IsActive { get; init; } = true;
        public bool IsLoading { get; init; }
        public bool enabledInHierarchy { get; init; } = true;
        public nint Pointer => 123;
    }
}
