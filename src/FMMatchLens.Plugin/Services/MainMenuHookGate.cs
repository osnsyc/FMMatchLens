using System.Reflection;

namespace FMMatchLens.Plugin.Services;

// Called from Unity Update. A pause in Update cannot count towards the stable window.
internal sealed class MainMenuHookGate(int seconds, Func<nint> findModule, Func<MainMenuProbe> readMenu, Action<string>? log = null)
{
    private const int MaxFrameGapMs = 500;
    private readonly string _timingMessage = $"timing a {seconds}s interactive main menu window";
    private long _since, _lastFrame, _nextProbe, _nextLog;
    private nint _module, _panel;
    private string? _lastMessage;

    internal MainMenuHookGate(int seconds, Func<nint> findModule, Action<string> log)
        : this(seconds, findModule, CreateMenuProbe(), log) { }

    private static Func<MainMenuProbe> CreateMenuProbe()
    {
        GameMainMenu? menu = null;
        return () => (menu ??= new GameMainMenu()).ReadInteractivePanel();
    }

    internal bool Ready(long now)
    {
        if (now < _nextProbe) return false;

        nint module;
        MainMenuProbe menu;
        try
        {
            module = findModule();
            menu = module == 0 ? new(0, "game_plugin.dll has not loaded") : readMenu();
        }
        catch (Exception ex) when (ex is TargetInvocationException or FileNotFoundException or InvalidOperationException)
        {
            // Game singletons and their generated wrappers can be unavailable during transitions.
            var cause = ex.GetBaseException();
            module = 0;
            menu = new(0, $"UI probe raised {cause.GetType().Name}: {cause.Message}");
        }

        if (menu.Panel == 0)
        {
            _panel = 0;
            _nextProbe = now + 250;
            Report(now, $"waiting for readiness ({menu.WaitReason})");
            return false;
        }

        // Once a candidate appears, verify it every frame, including the installation frame.
        var frameGap = now - _lastFrame;
        if (_panel != menu.Panel || _module != module || frameGap > MaxFrameGapMs)
        {
            _since = now;
            if (_panel != 0 && frameGap > MaxFrameGapMs)
                Report(now, $"restarting the menu timer after a {frameGap} ms Unity Update gap");
        }
        Report(now, _timingMessage);
        _panel = menu.Panel;
        _module = module;
        _lastFrame = now;
        if (now - _since < seconds * 1_000L) return false;

        // If the module vanishes inside Start, require a new full window.
        _panel = 0;
        return true;
    }

    private void Report(long now, string message)
    {
        if (log is null || now < _nextLog || message == _lastMessage) return;
        _lastMessage = message;
        _nextLog = now + 5_000;
        log($"GAME_MATCH deferred hook {message}.");
    }
}

internal readonly record struct MainMenuProbe(nint Panel, string? WaitReason = null);

// Resolve FM's generated interop only in the opt-in mode, on the Unity thread.
// Keep metadata, never a Unity panel or manager that may disappear between frames.
internal sealed class GameMainMenu
{
    private const BindingFlags Static = BindingFlags.Public | BindingFlags.Static | BindingFlags.FlattenHierarchy;
    private readonly Func<object?, object?> _panelsExist, _loadingExists, _screenOpen;
    private readonly PropertyInfo _panels, _loading, _panelId, _name, _description, _layer;
    private readonly PropertyInfo _visible, _animatedIn, _active, _busy, _enabled, _pointer;
    private readonly MethodInfo _getOpenPanels, _clearOpenPanels, _compareLayers;
    private readonly Type _openPanelListType;
    private readonly PropertyInfo _openPanelCount, _openPanelItem;
    private object? _openPanels;

    internal GameMainMenu() : this(
        Assembly.Load("SI.Bindable").GetType("SI.Bindable.PanelManager", true)!,
        Assembly.Load("SI.Core").GetType("SI.Core.LoadingScreenManager", true)!) { }

    internal GameMainMenu(Type panels, Type loading)
    {
        _panelsExist = Bind(Method(panels, "Exists", Static));
        _loadingExists = Bind(Method(loading, "Exists", Static));
        _panels = Property(panels, "Instance", Static);
        _loading = Property(loading, "Instance", Static);
        _screenOpen = Bind(Method(loading, "IsScreenOpen"));
        _getOpenPanels = panels.GetMethods().Single(m => m.Name == "GetAllOpenPanels" && m.GetParameters().Length == 1);
        _openPanelListType = _getOpenPanels.GetParameters()[0].ParameterType;
        _clearOpenPanels = Method(_openPanelListType, "Clear");
        _openPanelCount = Property(_openPanelListType, "Count");
        _openPanelItem = Property(_openPanelListType, "Item");
        var panel = _openPanelItem.PropertyType;
        _panelId = Property(panel, "PanelID");
        _name = Property(_panelId.PropertyType, "name");
        _description = Property(panel, "Description");
        _layer = Property(_description.PropertyType, "layer");
        _compareLayers = _layer.PropertyType.GetMethod("CompareTo", [_layer.PropertyType])
            ?? throw new MissingMethodException(_layer.PropertyType.FullName, "CompareTo");
        _visible = Property(panel, "IsVisible");
        _animatedIn = Property(panel, "IsVisibleAndAnimatedIn");
        _active = Property(panel, "IsActive");
        _busy = Property(panel, "IsLoading");
        _enabled = Property(panel, "enabledInHierarchy");
        _pointer = Property(panel, "Pointer");
    }

    internal MainMenuProbe ReadInteractivePanel()
    {
        if (_panelsExist(null) is not true || _panels.GetValue(null) is not { } manager)
            return new(0, "panel manager is unavailable");

        var panels = _openPanels ??= Activator.CreateInstance(_openPanelListType)!;
        try
        {
            _getOpenPanels.Invoke(manager, [panels]);
            var count = (int)_openPanelCount.GetValue(panels)!;
            var menu = FindMainMenu(panels, count);
            if (menu is null)
                return new(0, "MainMenu is not open");
            var readiness = ReadMainMenu(menu);
            if (readiness.Panel == 0)
                return readiness;
            if (PanelLayer(menu) is not { } menuLayer)
                return new(0, "MainMenu has no layer");

            // Version and watermark are decorative overlays above the menu.
            // Background panels can remain open below it throughout startup.
            for (var index = 0; index < count; index++)
            {
                if (_openPanelItem.GetValue(panels, [index]) is not { } panel) continue;
                if (_visible.GetValue(panel) is not true && _busy.GetValue(panel) is not true) continue;
                var name = PanelName(panel);
                if (name is "GameVersion" or "Watermark" ||
                    (name == "MainMenu" && (nint)_pointer.GetValue(panel)! == readiness.Panel)) continue;
                if (PanelLayer(panel) is not { } layer || (int)_compareLayers.Invoke(layer, [menuLayer])! >= 0)
                    return new(0, $"panel '{name ?? "(unnamed)"}' is open on or above the MainMenu layer");
            }

            // Check the loading provider only after the UI has produced a ready MainMenu.
            if (_loadingExists(null) is true && (_loading.GetValue(null) is not { } loading || _screenOpen(loading) is not false))
                return new(0, "loading screen is open");
            return readiness;
        }
        finally
        {
            _clearOpenPanels.Invoke(panels, null);
        }
    }

    private object? FindMainMenu(object panels, int count)
    {
        for (var index = 0; index < count; index++)
            if (_openPanelItem.GetValue(panels, [index]) is { } panel && PanelName(panel) == "MainMenu")
                return panel;
        return null;
    }

    private string? PanelName(object panel) =>
        _panelId.GetValue(panel) is { } id ? _name.GetValue(id) as string : null;

    private object? PanelLayer(object panel) =>
        _description.GetValue(panel) is { } description ? _layer.GetValue(description) : null;

    private MainMenuProbe ReadMainMenu(object panel)
    {
        var animatedIn = _animatedIn.GetValue(panel) is true;
        var active = _active.GetValue(panel) is true;
        var busy = _busy.GetValue(panel) is not false;
        var enabled = _enabled.GetValue(panel) is true;
        if (!animatedIn || !active || busy || !enabled)
            return new(0, $"MainMenu is not interactive (animatedIn={animatedIn}, active={active}, loading={busy}, enabled={enabled})");

        // IL2CPP may wrap the same native panel in a different managed object on each call.
        var pointer = (nint)_pointer.GetValue(panel)!;
        return pointer == 0 ? new(0, "MainMenu has no native pointer") : new(pointer);
    }

    private static MethodInfo Method(Type type, string name, BindingFlags flags = BindingFlags.Public | BindingFlags.Instance)
    {
        // Some generated wrappers expose optional parameters even for a no-argument C# call.
        return type.GetMethod(name, flags, null, Type.EmptyTypes, null)
            ?? type.GetMethods(flags).SingleOrDefault(m => m.Name == name && m.GetParameters().All(p => p.HasDefaultValue))
            ?? throw new MissingMethodException(type.FullName, name);
    }

    private static Func<object?, object?> Bind(MethodInfo method)
    {
        var arguments = method.GetParameters().Select(p => p.DefaultValue).ToArray();
        return target => method.Invoke(target, arguments);
    }

    private static PropertyInfo Property(Type type, string name, BindingFlags flags = BindingFlags.Public | BindingFlags.Instance) =>
        type.GetProperty(name, flags) ?? throw new MissingMemberException(type.FullName, name);
}
