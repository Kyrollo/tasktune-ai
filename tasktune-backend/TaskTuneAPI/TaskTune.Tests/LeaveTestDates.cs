namespace TaskTune.Tests;

internal static class LeaveTestDates
{
    // Both working days must use the same balance and avoid the January 1 holiday.
    public static DateOnly FutureMonday(DateOnly today)
    {
        var start = today.AddDays(7);
        while (start.DayOfWeek != DayOfWeek.Monday ||
               start.DayOfYear == 1 || start.AddDays(1).Year != start.Year)
            start = start.AddDays(1);
        return start;
    }
}
