using System.Reflection;
using System.Runtime.InteropServices;
using Il2CppInterop.Runtime;
using Il2CppInterop.Runtime.InteropTypes;

namespace FMMatchLens.Plugin.Services;

// The generated wrappers are supplied by BepInEx in the running game.
// Resolve their managed signatures once before issuing any native requests.
internal sealed class GameScoutingBindings
{
    private readonly PropertyInfo _subsystem, _root, _firstChild, _nextSibling, _nodeName, _nodeKey;
    private readonly PropertyInfo _referenceValue, _isNull;
    private readonly FieldInfo _keyValue;
    private readonly ConstructorInfo _person, _owner;
    private readonly MethodInfo _get, _createValue, _copyValue, _disposeValue, _asSpan, _createChild;
    private readonly Lazy<MethodInfo?> _getContent;
    private readonly MethodInfo _buildRequest, _addContext, _bind, _unbind, _remove, _convertCallback;
    private readonly Func<Il2CppObjectBase, Il2CppObjectBase?> _asReference, _asNumber;
    private readonly Func<Action<Il2CppObjectBase?>, Delegate> _createCallback;
    private readonly object _defaultFlags;
    private readonly int _kindOffset, _signedOffset, _unsignedOffset;
    private readonly byte _signedKind, _unsignedKind;
    private readonly Dictionary<nint, int> _numberOffsets = new();

    internal GameScoutingBindings()
    {
        var ui = Assembly.Load("FM.UI");
        var bindable = Assembly.Load("SI.Bindable");
        var core = Assembly.Load("SI.Core");
        var system = Assembly.Load("Il2Cppmscorlib");
        var bindings = bindable.GetType("SI.Bindable.Bindings", throwOnError: true)!;
        var utils = bindable.GetType("SI.Bindable.BindingUtils", throwOnError: true)!;
        var key = Nested(bindings, "Key");
        var node = Nested(bindings, "Node");
        var flags = Nested(bindings, "NodeFlags");
        var callback = Nested(bindings, "ValueChangedCallback");
        var builder = Nested(utils, "RequestBuilder");
        var typedValue = core.GetType("SI.Core.TypedValue", throwOnError: true)!;
        var referenceValue = core.GetType("SI.Core.ReferenceTypedValue", throwOnError: true)!;
        var numericValue = core.GetType("SI.Core.NumericTypedValue", throwOnError: true)!;
        var gameObject = system.GetType("Il2CppSystem.Object", throwOnError: true)!;
        var span = system.GetType("Il2CppSystem.ReadOnlySpan`1", throwOnError: true)!.MakeGenericType(typeof(char));

        _subsystem = Property(ui.GetType("FM.UI.EmbeddedDataHandler", throwOnError: true)!, "s_bindingSubsystem");
        _root = Property(bindings, "m_root");
        _firstChild = Property(node, "m_firstChild");
        _nextSibling = Property(node, "m_nextSibling");
        _nodeName = Property(node, "m_name");
        _nodeKey = Property(node, "m_key");
        _keyValue = Field(key, "m_key");
        _referenceValue = Property(referenceValue, "m_value");
        _isNull = Property(typedValue, "IsNull");
        _person = Constructor(ui.GetType("FM.UI.PersonReference", throwOnError: true)!, typeof(int));
        _owner = Constructor(gameObject);
        _get = bindings.GetMethods().Single(method => method.Name == "Get" && method.ReturnType == typedValue &&
            method.GetParameters() is [{ ParameterType: var parameter }] && parameter == key.MakeByRefType());
        _getContent = new(() => typedValue.GetMethods().FirstOrDefault(method => method.Name == "Get" &&
            !method.IsGenericMethod && method.GetParameters().Length == 0));
        _createValue = typedValue.GetMethods().Single(method => method.Name == "Create" && method.IsGenericMethodDefinition)
            .MakeGenericMethod(gameObject);
        _copyValue = Method(typedValue, "CreateCopyFrom", typedValue);
        _disposeValue = Method(typedValue, "Dispose");
        _asSpan = Method(system.GetType("Il2CppSystem.MemoryExtensions", throwOnError: true)!, "AsSpan", typeof(string));
        _defaultFlags = Enum.Parse(flags, "None");
        _createChild = Method(utils, "CreateUniqueChild", bindings, key, span, flags);
        _buildRequest = Method(utils, "BuildRequest", bindings, key, typedValue);
        _addContext = Method(builder, "AddContext", span, typedValue);
        _bind = Method(builder, "Bind", span, gameObject, callback);
        _unbind = Method(bindings, "Unbind", key.MakeByRefType(), callback);
        _remove = Method(bindings, "Remove", key.MakeByRefType());
        _convertCallback = Method(callback, "op_Implicit", typeof(Action<,>).MakeGenericType(key, typedValue));

        var makeCast = typeof(GameScoutingBindings).GetMethod(nameof(MakeCast), BindingFlags.NonPublic | BindingFlags.Static)!;
        _asReference = (Func<Il2CppObjectBase, Il2CppObjectBase?>)makeCast.MakeGenericMethod(referenceValue).Invoke(null, null)!;
        _asNumber = (Func<Il2CppObjectBase, Il2CppObjectBase?>)makeCast.MakeGenericMethod(numericValue).Invoke(null, null)!;
        var makeCallback = typeof(GameScoutingBindings).GetMethod(nameof(MakeCallback), BindingFlags.NonPublic | BindingFlags.Static)!;
        _createCallback = (Func<Action<Il2CppObjectBase?>, Delegate>)makeCallback.MakeGenericMethod(key, typedValue).Invoke(null, null)!;

        var number = core.GetType("SI.Core.DynamicNumber", throwOnError: true)!;
        var kind = Field(number, "_Kind_k__BackingField").FieldType;
        var union = Field(number, "m_value").FieldType;
        if (Enum.GetUnderlyingType(kind) != typeof(byte) ||
            Field(union, "SignedWhole").FieldType != typeof(long) || Field(union, "UnsignedWhole").FieldType != typeof(ulong))
            throw new NotSupportedException("Unexpected scouting number layout.");
        _kindOffset = (int)Marshal.OffsetOf(number, "_Kind_k__BackingField");
        var unionOffset = (int)Marshal.OffsetOf(number, "m_value");
        _signedOffset = unionOffset + (int)Marshal.OffsetOf(union, "SignedWhole");
        _unsignedOffset = unionOffset + (int)Marshal.OffsetOf(union, "UnsignedWhole");
        _signedKind = Convert.ToByte(Enum.Parse(kind, "SignedWhole"));
        _unsignedKind = Convert.ToByte(Enum.Parse(kind, "UnsignedWhole"));
    }

    internal Il2CppObjectBase? GetSubsystem() => (Il2CppObjectBase?)_subsystem.GetValue(null);

    internal Il2CppObjectBase? ReadHuman(Il2CppObjectBase bindings)
    {
        var root = _root.GetValue(bindings);
        if (root is null) return null;
        for (var node = _firstChild.GetValue(root); node is not null; node = _nextSibling.GetValue(node))
            if (string.Equals((string?)_nodeName.GetValue(node), "Human", StringComparison.OrdinalIgnoreCase))
                return (Il2CppObjectBase?)_get.Invoke(bindings, [_nodeKey.GetValue(node)]);
        return null;
    }

    internal nint ReferencePointer(Il2CppObjectBase value) =>
        _asReference(value) is { } reference && _referenceValue.GetValue(reference) is Il2CppObjectBase target
            ? target.Pointer : IntPtr.Zero;

    internal bool IsNull(Il2CppObjectBase value) => (bool)_isNull.GetValue(value)!;

    internal string? ReadText(Il2CppObjectBase value)
    {
        if (IsNull(value) || _asNumber(value) is not null) return null;
        var content = (_asReference(value) is { } reference
            ? _referenceValue.GetValue(reference) : _getContent.Value?.Invoke(value, null)) as Il2CppObjectBase;
        if (content is null) return null;
        var klass = IL2CPP.il2cpp_object_get_class(content.Pointer);
        return Marshal.PtrToStringAnsi(IL2CPP.il2cpp_class_get_name(klass)) == "String" &&
            Marshal.PtrToStringAnsi(IL2CPP.il2cpp_class_get_namespace(klass)) == "System"
            ? IL2CPP.Il2CppStringToManaged(content.Pointer)
            : null;
    }

    internal Il2CppObjectBase PersonValue(int index) =>
        (Il2CppObjectBase)_createValue.Invoke(null, [_person.Invoke([index])])!;

    internal Il2CppObjectBase Copy(Il2CppObjectBase value) => (Il2CppObjectBase)_copyValue.Invoke(null, [value])!;

    internal void DisposeValue(Il2CppObjectBase value) => _disposeValue.Invoke(value, null);

    internal object CreateOwner() => _owner.Invoke(null);

    internal object CreateContainer(Il2CppObjectBase bindings) =>
        _createChild.Invoke(null, [bindings, _nodeKey.GetValue(_root.GetValue(bindings)), Span("FMMatchLensAttributes"), _defaultFlags])!;

    internal object CreateCallback(Action<Il2CppObjectBase?> receive) =>
        _convertCallback.Invoke(null, [_createCallback(receive)])!;

    internal object Bind(Il2CppObjectBase bindings, object container, Il2CppObjectBase source, string path,
        (string Name, Il2CppObjectBase Value)[] contexts, object owner, object callback)
    {
        var builder = _buildRequest.Invoke(null, [bindings, container, Copy(source)]);
        foreach (var (name, value) in contexts)
            builder = _addContext.Invoke(builder, [Span(name), Copy(value)]);
        return _bind.Invoke(builder, [Span(path), owner, callback])!;
    }

    internal void Unbind(Il2CppObjectBase bindings, object key, object callback)
    {
        if (_keyValue.GetValue(key) is ulong value && value != 0)
            _unbind.Invoke(bindings, [key, callback]);
    }

    internal void Remove(Il2CppObjectBase bindings, object key) => _remove.Invoke(bindings, [key]);

    internal bool TryReadInteger(Il2CppObjectBase value, out long number)
    {
        number = 0;
        if (_asNumber(value) is not { } numeric) return false;
        var klass = IL2CPP.il2cpp_object_get_class(numeric.Pointer);
        if (!_numberOffsets.TryGetValue(klass, out var offset))
        {
            var field = IL2CPP.il2cpp_class_get_field_from_name(klass, "m_value");
            if (field == IntPtr.Zero) return false;
            _numberOffsets[klass] = offset = (int)IL2CPP.il2cpp_field_get_offset(field);
        }
        // Read the field at its native offset. The generated generic accessor can read the object header.
        var address = numeric.Pointer + offset;
        var kind = Marshal.ReadByte(address, _kindOffset);
        if (kind == _signedKind)
        {
            number = Marshal.ReadInt64(address, _signedOffset);
            return true;
        }
        if (kind != _unsignedKind) return false;
        number = Marshal.ReadInt64(address, _unsignedOffset);
        return number >= 0;
    }

    private object Span(string value) => _asSpan.Invoke(null, [value])!;

    private static Func<Il2CppObjectBase, Il2CppObjectBase?> MakeCast<T>() where T : Il2CppObjectBase =>
        value => value.TryCast<T>();

    private static Func<Action<Il2CppObjectBase?>, Delegate> MakeCallback<TKey, TValue>() where TValue : Il2CppObjectBase =>
        receive => new Action<TKey, TValue>((_, value) => receive(value));

    private static Type Nested(Type type, string name) =>
        type.GetNestedType(name, BindingFlags.Public | BindingFlags.NonPublic) ?? throw new TypeLoadException($"{type.FullName}+{name}");

    private static PropertyInfo Property(Type type, string name) =>
        type.GetProperty(name) ?? throw new MissingMemberException(type.FullName, name);

    private static FieldInfo Field(Type type, string name) =>
        type.GetField(name) ?? throw new MissingFieldException(type.FullName, name);

    private static ConstructorInfo Constructor(Type type, params Type[] parameters) =>
        type.GetConstructor(parameters) ?? throw new MissingMethodException(type.FullName, ".ctor");

    private static MethodInfo Method(Type type, string name, params Type[] parameters) =>
        type.GetMethod(name, parameters) ?? throw new MissingMethodException(type.FullName, name);
}
