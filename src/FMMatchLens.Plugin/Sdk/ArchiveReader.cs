using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Queries;

namespace FMMatchLens.Plugin.Sdk;

internal sealed partial class LensProvider : IArchiveReader
{
    private readonly ArchiveCatalog? _catalog;
    private ArchiveCatalog Catalog => !_closed && _catalog != null ? _catalog : throw new LensReadException(ReadFailure.Unavailable);

    public Task<ArchiveList> ListArchivesAsync(ArchiveFilter filter, CancellationToken cancellationToken = default) =>
        Catalog.List(filter, cancellationToken);
    public Task<ArchivePreview> ReadArchivePreviewAsync(string id, CancellationToken cancellationToken = default) =>
        Catalog.Preview(id, cancellationToken);
    public Task<ArchiveEvents> ReadArchiveEventsAsync(string id, int offset = 0, int limit = 200,
        CancellationToken cancellationToken = default) => Catalog.Events(id, offset, limit, cancellationToken);
}
