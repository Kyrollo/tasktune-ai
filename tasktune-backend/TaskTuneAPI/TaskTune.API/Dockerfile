# Multi-stage Dockerfile for TaskTune.API (.NET 10)
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

COPY TaskTune.slnx Directory.Build.props ./
COPY TaskTune.Application/TaskTune.Application.csproj TaskTune.Application/packages.lock.json TaskTune.Application/
COPY TaskTune.Infrastructure/TaskTune.Infrastructure.csproj TaskTune.Infrastructure/packages.lock.json TaskTune.Infrastructure/
COPY TaskTune.API/TaskTune.API.csproj TaskTune.API/packages.lock.json TaskTune.API/
COPY TaskTune.AttachmentMigration/TaskTune.AttachmentMigration.csproj TaskTune.AttachmentMigration/packages.lock.json TaskTune.AttachmentMigration/
COPY TaskTune.Tests/TaskTune.Tests.csproj TaskTune.Tests/packages.lock.json TaskTune.Tests/

RUN dotnet restore TaskTune.API/TaskTune.API.csproj --locked-mode

COPY . .
RUN dotnet publish TaskTune.API/TaskTune.API.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app

# curl is required by docker-compose.prod.yml healthcheck (/api/health/live)
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

COPY --from=build /app/publish .

ENV ASPNETCORE_URLS=http://+:8080
EXPOSE 8080

USER app
ENTRYPOINT ["dotnet", "TaskTune.API.dll"]
