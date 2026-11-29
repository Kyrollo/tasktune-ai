-- Migration 013: Role-Based Company Knowledge Base & Vector Chunks for Chatbot RAG
-- Safe, idempotent, zero data loss.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID(N'dbo.KnowledgeCollections', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.KnowledgeCollections
    (
        CollectionId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_KnowledgeCollections PRIMARY KEY,
        CompanyId       INT               NOT NULL,
        Name            NVARCHAR(160)     NOT NULL,
        Description     NVARCHAR(1000)    NULL,
        CreatedByUserId INT               NOT NULL,
        IsActive        BIT               NOT NULL CONSTRAINT DF_KnowledgeCollections_IsActive DEFAULT (1),
        CreatedAt       DATETIME2(3)      NOT NULL CONSTRAINT DF_KnowledgeCollections_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt       DATETIME2(3)      NOT NULL CONSTRAINT DF_KnowledgeCollections_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT FK_KnowledgeCollections_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId) ON DELETE NO ACTION,
        CONSTRAINT FK_KnowledgeCollections_Users FOREIGN KEY (CreatedByUserId) REFERENCES dbo.Users(UserId) ON DELETE NO ACTION
    );
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_KnowledgeCollections_Company' AND object_id = OBJECT_ID(N'dbo.KnowledgeCollections')
)
BEGIN
    CREATE INDEX IX_KnowledgeCollections_Company
        ON dbo.KnowledgeCollections (CompanyId, IsActive);
END
GO

IF OBJECT_ID(N'dbo.KnowledgeDocuments', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.KnowledgeDocuments
    (
        DocumentId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_KnowledgeDocuments PRIMARY KEY,
        CompanyId         INT               NOT NULL,
        CollectionId      INT               NOT NULL,
        UploadedByUserId  INT               NOT NULL,
        FileName          NVARCHAR(260)     NOT NULL,
        ContentType       NVARCHAR(120)     NOT NULL,
        SizeBytes         BIGINT            NOT NULL,
        StorageProvider   NVARCHAR(32)      NOT NULL CONSTRAINT DF_KnowledgeDocuments_StorageProvider DEFAULT (N'local'),
        StorageKey        NVARCHAR(500)     NOT NULL,
        Sha256Hex         CHAR(64)          NOT NULL,
        Status            NVARCHAR(32)      NOT NULL CONSTRAINT DF_KnowledgeDocuments_Status DEFAULT (N'Ready'),
        ErrorMessage      NVARCHAR(1000)    NULL,
        PageCount         INT               NOT NULL CONSTRAINT DF_KnowledgeDocuments_PageCount DEFAULT (1),
        ChunkCount        INT               NOT NULL CONSTRAINT DF_KnowledgeDocuments_ChunkCount DEFAULT (0),
        EmbeddingProvider NVARCHAR(40)      NULL,
        EmbeddingModel    NVARCHAR(100)     NULL,
        CreatedAt         DATETIME2(3)      NOT NULL CONSTRAINT DF_KnowledgeDocuments_CreatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT FK_KnowledgeDocuments_Collections FOREIGN KEY (CollectionId) REFERENCES dbo.KnowledgeCollections(CollectionId) ON DELETE CASCADE,
        CONSTRAINT FK_KnowledgeDocuments_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId) ON DELETE NO ACTION,
        CONSTRAINT FK_KnowledgeDocuments_Users FOREIGN KEY (UploadedByUserId) REFERENCES dbo.Users(UserId) ON DELETE NO ACTION
    );
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_KnowledgeDocuments_Collection' AND object_id = OBJECT_ID(N'dbo.KnowledgeDocuments')
)
BEGIN
    CREATE INDEX IX_KnowledgeDocuments_Collection
        ON dbo.KnowledgeDocuments (CollectionId, CreatedAt DESC);
END
GO

IF OBJECT_ID(N'dbo.KnowledgeChunks', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.KnowledgeChunks
    (
        ChunkId             BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_KnowledgeChunks PRIMARY KEY,
        CompanyId           INT                  NOT NULL,
        CollectionId        INT                  NOT NULL,
        DocumentId          INT                  NOT NULL,
        ChunkIndex          INT                  NOT NULL,
        PageLabel           NVARCHAR(64)         NULL,
        Content             NVARCHAR(MAX)        NOT NULL,
        TokenCount          INT                  NOT NULL,
        VectorId            NVARCHAR(64)         NOT NULL,
        EmbeddingDimensions INT                  NOT NULL CONSTRAINT DF_KnowledgeChunks_EmbeddingDimensions DEFAULT (0),
        EmbeddingBinary     VARBINARY(MAX)       NULL,
        CreatedAt           DATETIME2(3)         NOT NULL CONSTRAINT DF_KnowledgeChunks_CreatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT FK_KnowledgeChunks_Documents FOREIGN KEY (DocumentId) REFERENCES dbo.KnowledgeDocuments(DocumentId) ON DELETE CASCADE,
        CONSTRAINT FK_KnowledgeChunks_Collections FOREIGN KEY (CollectionId) REFERENCES dbo.KnowledgeCollections(CollectionId) ON DELETE NO ACTION,
        CONSTRAINT FK_KnowledgeChunks_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId) ON DELETE NO ACTION
    );
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_KnowledgeChunks_Company_Collection' AND object_id = OBJECT_ID(N'dbo.KnowledgeChunks')
)
BEGIN
    CREATE INDEX IX_KnowledgeChunks_Company_Collection
        ON dbo.KnowledgeChunks (CompanyId, CollectionId, DocumentId);
END
GO

IF OBJECT_ID(N'dbo.KnowledgeCollectionAccess', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.KnowledgeCollectionAccess
    (
        AccessId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_KnowledgeCollectionAccess PRIMARY KEY,
        CompanyId       INT               NOT NULL,
        CollectionId    INT               NOT NULL,
        GranteeType     NVARCHAR(24)      NOT NULL,
        GranteeId       INT               NOT NULL,
        Permission      NVARCHAR(16)      NOT NULL CONSTRAINT DF_KnowledgeCollectionAccess_Permission DEFAULT (N'Read'),
        GrantedByUserId INT               NOT NULL,
        CreatedAt       DATETIME2(3)      NOT NULL CONSTRAINT DF_KnowledgeCollectionAccess_CreatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT FK_KnowledgeCollectionAccess_Collections FOREIGN KEY (CollectionId) REFERENCES dbo.KnowledgeCollections(CollectionId) ON DELETE CASCADE,
        CONSTRAINT FK_KnowledgeCollectionAccess_Companies FOREIGN KEY (CompanyId) REFERENCES dbo.Companies(CompanyId) ON DELETE NO ACTION,
        CONSTRAINT FK_KnowledgeCollectionAccess_Users FOREIGN KEY (GrantedByUserId) REFERENCES dbo.Users(UserId) ON DELETE NO ACTION
    );
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_KnowledgeCollectionAccess_Lookup' AND object_id = OBJECT_ID(N'dbo.KnowledgeCollectionAccess')
)
BEGIN
    CREATE INDEX IX_KnowledgeCollectionAccess_Lookup
        ON dbo.KnowledgeCollectionAccess (CompanyId, CollectionId, GranteeType, GranteeId);
END
GO

IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.SchemaMigrations WHERE MigrationName = N'20261128_013_knowledge_base_rag.sql')
    BEGIN
        INSERT INTO dbo.SchemaMigrations (MigrationName, Sha256Hex, AppliedAt)
        VALUES (
            N'20261128_013_knowledge_base_rag.sql',
            CONVERT(CHAR(64), HASHBYTES('SHA2_256', N'20261128_013_knowledge_base_rag.sql'), 2),
            SYSUTCDATETIME()
        );
    END
END
GO
