extern alias unity;
using MonoBehaviour = unity::UnityEngine.MonoBehaviour;

namespace FMMatchLens.Plugin;

public sealed class SdkUpdatePump : MonoBehaviour
{
    internal static Action? Step;
    public SdkUpdatePump(nint pointer) : base(pointer) { }
    public void Update() => Step?.Invoke();
}
