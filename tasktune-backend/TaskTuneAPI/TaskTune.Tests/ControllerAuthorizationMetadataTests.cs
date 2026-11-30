using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using TaskTune.API.Controllers;
using Xunit;
using Xunit.Abstractions;

namespace TaskTune.Tests;

public sealed class ControllerAuthorizationMetadataTests
{
    private readonly ITestOutputHelper _output;

    public ControllerAuthorizationMetadataTests(ITestOutputHelper output) => _output = output;

    private static readonly HashSet<string> ExplicitAnonymousActions = new(StringComparer.Ordinal)
    {
        "AuthController.Login",
        "AuthController.RefreshToken",
        "AuthController.ForgotPassword",
        "AuthController.ResetPassword",
        "AuthController.Register",
        "BillingWebhooksController.ReceiveWebhook",
        "OnboardingController.CreateWorkspace",
        "OnboardingController.GetAvailablePlans",
        "HealthCheckController.Live",
        "HealthCheckController.Ready",
        "HealthCheckController.Check"
    };

    [Fact]
    public void EveryApiActionDeclaresAuthorizationOrExplicitAnonymousAccess()
    {
        var apiControllers = typeof(AuthController).Assembly.GetTypes()
            .Where(type =>
                !type.IsAbstract &&
                typeof(ControllerBase).IsAssignableFrom(type) &&
                type.GetCustomAttribute<ApiControllerAttribute>(inherit: true) is not null)
            .ToArray();

        Assert.NotEmpty(apiControllers);
        var violations = new List<string>();

        foreach (var controller in apiControllers)
        {
            var controllerRequiresAuth = controller
                .GetCustomAttributes(inherit: true)
                .OfType<IAuthorizeData>()
                .Any();
            var controllerAllowsAnonymous = controller
                .GetCustomAttributes(inherit: true)
                .OfType<AllowAnonymousAttribute>()
                .Any();

            var actions = controller.GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.DeclaredOnly)
                .Where(method => method.GetCustomAttributes(inherit: true).OfType<HttpMethodAttribute>().Any());

            foreach (var action in actions)
            {
                var methodAttributes = action.GetCustomAttributes(inherit: true).ToArray();
                var methodRequiresAuth = methodAttributes.OfType<IAuthorizeData>().Any();
                var methodAllowsAnonymous = methodAttributes.OfType<AllowAnonymousAttribute>().Any();

                if (!(controllerRequiresAuth || methodRequiresAuth ||
                      controllerAllowsAnonymous || methodAllowsAnonymous))
                    violations.Add($"{controller.Name}.{action.Name}");
            }
        }

        Assert.True(violations.Count == 0,
            "API actions must declare [Authorize] (class or method) or an explicit [AllowAnonymous]: " +
            string.Join(", ", violations));
    }

    [Fact]
    public void EmitsRouteAndAuthorizationMetadataInventoryForEveryApiAction()
    {
        var apiControllers = typeof(AuthController).Assembly.GetTypes()
            .Where(type =>
                !type.IsAbstract &&
                typeof(ControllerBase).IsAssignableFrom(type) &&
                type.GetCustomAttribute<ApiControllerAttribute>(inherit: true) is not null)
            .OrderBy(type => type.Name, StringComparer.Ordinal)
            .ToArray();
        var endpointCount = 0;

        _output.WriteLine("AUTHZ_MATRIX|controller|action|http_methods|controller_route|action_route|authorize_policy|authorize_roles|requires_authentication|allow_anonymous");
        foreach (var controller in apiControllers)
        {
            var controllerRoutes = controller.GetCustomAttributes<RouteAttribute>(inherit: true)
                .Select(route => route.Template ?? string.Empty)
                .DefaultIfEmpty(string.Empty)
                .ToArray();
            var controllerAuthorization = controller.GetCustomAttributes(inherit: true)
                .OfType<IAuthorizeData>()
                .ToArray();
            var controllerAllowsAnonymous = controller.GetCustomAttributes(inherit: true)
                .OfType<AllowAnonymousAttribute>()
                .Any();

            var actions = controller.GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.DeclaredOnly)
                .Select(method => (Method: method, Http: method.GetCustomAttributes(inherit: true).OfType<HttpMethodAttribute>().ToArray()))
                .Where(item => item.Http.Length > 0)
                .OrderBy(item => item.Method.Name, StringComparer.Ordinal);

            foreach (var (action, httpAttributes) in actions)
            {
                var actionAuthorization = action.GetCustomAttributes(inherit: true)
                    .OfType<IAuthorizeData>()
                    .ToArray();
                var authorization = controllerAuthorization.Concat(actionAuthorization).ToArray();
                var allowsAnonymous = controllerAllowsAnonymous || action.GetCustomAttributes(inherit: true)
                    .OfType<AllowAnonymousAttribute>()
                    .Any();

                foreach (var controllerRoute in controllerRoutes)
                foreach (var httpAttribute in httpAttributes)
                {
                    var methods = string.Join(",", httpAttribute.HttpMethods.OrderBy(method => method, StringComparer.Ordinal));
                    var policies = string.Join(";", authorization.Select(item => item.Policy ?? ""));
                    var roles = string.Join(";", authorization.Select(item => item.Roles ?? ""));
                    _output.WriteLine("AUTHZ_MATRIX|{0}|{1}|{2}|{3}|{4}|{5}|{6}|{7}|{8}",
                        controller.Name, action.Name, methods, controllerRoute, httpAttribute.Template ?? "", policies, roles, authorization.Length > 0 && !allowsAnonymous, allowsAnonymous);
                    endpointCount++;
                }
            }
        }

        Assert.True(endpointCount > 0, "Expected the API assembly to expose routed actions.");
    }

    [Fact]
    public void AnonymousApiActionsMatchTheReviewedPublicEndpointAllowlist()
    {
        var actual = new HashSet<string>(StringComparer.Ordinal);
        var apiControllers = typeof(AuthController).Assembly.GetTypes()
            .Where(type =>
                !type.IsAbstract &&
                typeof(ControllerBase).IsAssignableFrom(type) &&
                type.GetCustomAttribute<ApiControllerAttribute>(inherit: true) is not null);

        foreach (var controller in apiControllers)
        {
            var classAllowsAnonymous = controller
                .GetCustomAttributes(inherit: true)
                .OfType<AllowAnonymousAttribute>()
                .Any();
            var actions = controller.GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.DeclaredOnly)
                .Where(method => method.GetCustomAttributes(inherit: true).OfType<HttpMethodAttribute>().Any());

            foreach (var action in actions)
            {
                var methodAllowsAnonymous = action
                    .GetCustomAttributes(inherit: true)
                    .OfType<AllowAnonymousAttribute>()
                    .Any();
                if (classAllowsAnonymous || methodAllowsAnonymous)
                    actual.Add($"{controller.Name}.{action.Name}");
            }
        }

        Assert.Equal(ExplicitAnonymousActions.OrderBy(value => value),
            actual.OrderBy(value => value));
    }
    
    [Fact]
    public void CommunicationOutboxOperatorActionsRequireCeoOrAdmin()
    {
        var controller = typeof(CommunicationsController);
        var expected = new[]
        {
            nameof(CommunicationsController.GetOutboxMetrics),
            nameof(CommunicationsController.GetDeadLetterOutbox),
            nameof(CommunicationsController.ReplayDeadLetter)
        };

        foreach (var actionName in expected)
        {
            var action = controller.GetMethod(actionName);
            Assert.NotNull(action);
            var authorization = action!.GetCustomAttributes<AuthorizeAttribute>(inherit: true).SingleOrDefault();
            Assert.NotNull(authorization);
            Assert.Equal("CEO,Admin", authorization!.Roles);
            Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>(inherit: true));
        }
    }

    [Fact]
    public void TenantUsageControllerRequiresAuthentication()
    {
        var controller = typeof(TenantUsageController);
        Assert.NotEmpty(controller.GetCustomAttributes<AuthorizeAttribute>(inherit: true));
        Assert.Null(controller.GetCustomAttribute<AllowAnonymousAttribute>(inherit: true));
    }

    [Fact]
    public void TenantEntitlementsControllerRequiresAuthentication()
    {
        var controller = typeof(TenantEntitlementsController);
        Assert.NotEmpty(controller.GetCustomAttributes<AuthorizeAttribute>(inherit: true));
        Assert.Null(controller.GetCustomAttribute<AllowAnonymousAttribute>(inherit: true));
    }

    [Fact]
    public void PlatformPlansAndSubscriptionsRequirePlatformAdminPolicy()
    {
        foreach (var controller in new[] { typeof(PlatformPlansController), typeof(PlatformSubscriptionsController), typeof(PlatformAuditLogsController) })
        {
            var authorization = controller.GetCustomAttributes<AuthorizeAttribute>(inherit: true).SingleOrDefault();
            Assert.NotNull(authorization);
            Assert.Equal("PlatformAdmin", authorization!.Policy);
            Assert.Null(controller.GetCustomAttribute<AllowAnonymousAttribute>(inherit: true));
        }
    }

    [Fact]
    public void PlatformTenantUsageActionIsPartOfThePlatformAdminController()
    {
        var controller = typeof(PlatformTenantsController);
        var authorization = controller.GetCustomAttributes<AuthorizeAttribute>(inherit: true).SingleOrDefault();
        Assert.NotNull(authorization);
        Assert.Equal("PlatformAdmin", authorization!.Policy);
        var action = controller.GetMethod(nameof(PlatformTenantsController.GetTenantUsage));
        Assert.NotNull(action);
        Assert.NotNull(action!.GetCustomAttributes<HttpGetAttribute>(inherit: true).SingleOrDefault());
        Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>(inherit: true));
    }

    [Fact]
    public void PlatformTenantControllerRequiresThePlatformAdminPolicy()
    {
        var controller = typeof(PlatformTenantsController);
        var authorization = controller.GetCustomAttributes<AuthorizeAttribute>(inherit: true).SingleOrDefault();
        Assert.NotNull(authorization);
        Assert.Equal("PlatformAdmin", authorization!.Policy);
        Assert.Null(controller.GetCustomAttribute<AllowAnonymousAttribute>(inherit: true));
    }

    [Fact]
    public void NotificationsControllerRequiresAuthenticationAndHasNoAnonymousOverrides()
    {
        var controller = typeof(NotificationsController);
        Assert.NotEmpty(controller.GetCustomAttributes<AuthorizeAttribute>(inherit: true));

        var actions = controller.GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.DeclaredOnly)
            .Where(method => method.GetCustomAttributes(inherit: true).OfType<HttpMethodAttribute>().Any());
        Assert.NotEmpty(actions);
        Assert.All(actions, action =>
            Assert.Empty(action.GetCustomAttributes<AllowAnonymousAttribute>(inherit: true)));
    }
}
