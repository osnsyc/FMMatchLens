extern alias unity;
using MonoBehaviour = unity::UnityEngine.MonoBehaviour;

namespace FMMatchLens.Plugin;

public sealed class HookInstallPump : MonoBehaviour
{
    internal static Action? Step;
    public HookInstallPump(nint pointer) : base(pointer) { }
    public void Update() => Step?.Invoke();
}
