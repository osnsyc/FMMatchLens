using FMMatchLens.Plugin.Services;
using Xunit;

public sealed class ScoutingBindingResponsesTests
{
    [Fact]
    public void FinishingTextRequestsDoesNotShortenTheAttributeDeadline()
    {
        var attributes = new ScoutingBindingResponses(0);
        var transferValue = new ScoutingBindingResponses(0);
        var weeklyWage = new ScoutingBindingResponses(0);
        attributes.StartRequest();
        attributes.StartRequest();
        transferValue.StartRequest();
        weeklyWage.StartRequest();

        transferValue.FinishRequest(10, received: true);
        weeklyWage.FinishRequest(20, received: false);

        Assert.True(transferValue.Complete(20));
        Assert.True(weeklyWage.Complete(20));
        Assert.False(attributes.Complete(2_499));
        Assert.True(attributes.Complete(2_500));
    }

    [Fact]
    public void OnlySuccessfulAttributeResponsesStartTheAttributeIdleTimer()
    {
        var attributes = new ScoutingBindingResponses(0);
        var weeklyWage = new ScoutingBindingResponses(0);
        attributes.StartRequest();
        attributes.StartRequest();
        attributes.StartRequest();
        weeklyWage.StartRequest();

        attributes.FinishRequest(10, received: false);
        Assert.False(attributes.Complete(800));

        attributes.FinishRequest(900, received: true);
        Assert.False(attributes.Complete(1_299));
        Assert.True(attributes.Complete(1_300));
        Assert.False(weeklyWage.Complete(1_300));

        weeklyWage.FinishRequest(1_500, received: true);
        Assert.True(weeklyWage.Complete(1_500));
    }
}
