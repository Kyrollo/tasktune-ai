using System.Reflection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using TaskTune.API.Controllers;
using Xunit;

namespace TaskTune.Tests;

public sealed class TaskWorkflowCoverageTests
{
    [Fact]
    public void CommentsController_ExposesDeleteCommentRoute()
    {
        var action = typeof(CommentsController).GetMethod("DeleteComment", BindingFlags.Instance | BindingFlags.Public);
        Assert.NotNull(action);
        var route = Assert.Single(action!.GetCustomAttributes<HttpDeleteAttribute>(inherit: true));
        Assert.Equal("{commentId:int}", route.Template);
    }
}
