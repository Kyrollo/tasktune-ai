#nullable enable
namespace TaskTune.Infrastructure.Models;

public partial class Company
{
    public string Status { get; set; } = "Active";
    public DateTime? SuspendedAt { get; set; }
    public bool AiSuspended { get; set; }
    public string? AiSuspensionReason { get; set; }
    public bool IsPlatformHost { get; set; }
}
