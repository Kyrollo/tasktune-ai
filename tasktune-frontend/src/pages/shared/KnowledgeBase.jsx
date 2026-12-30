import { useCallback, useEffect, useMemo, useState } from 'react';
import AppLayout from '../../layouts/AppLayout';
import { Badge, Button, Card } from '../../components/ui';
import { knowledgeService } from '../../services/knowledgeService';
import { aiRegistryService } from '../../services/aiRegistryService';
import { useTheme } from '../../contexts/ThemeContext';
import {
  BookOpen,
  Building2,
  FileText,
  FolderLock,
  Loader2,
  Plus,
  Search,
  Shield,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';

function formatBytes(bytes) {
  const num = Number(bytes || 0);
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

export default function KnowledgeBase() {
  const { t } = useTheme();
  const [collections, setCollections] = useState([]);
  const [canCreate, setCanCreate] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [collectionProfile, setCollectionProfile] = useState(null);
  const [reindexing, setReindexing] = useState(false);
  const [documents, setDocuments] = useState([]);
  const [assignees, setAssignees] = useState({ departments: [], positions: [], roles: [], users: [] });
  const [loading, setLoading] = useState(true);
  const [docsLoading, setDocsLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  // Create / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCollection, setEditingCollection] = useState(null);
  const [formName, setFormName] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formGrants, setFormGrants] = useState([]);
  const [savingCollection, setSavingCollection] = useState(false);

  // Search tester
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState([]);

  const selectedCollection = useMemo(
    () => collections.find((c) => c.collectionId === selectedId) || null,
    [collections, selectedId],
  );

  const loadDocuments = useCallback(async (collectionId) => {
    if (!collectionId) {
      setDocuments([]);
      setCollectionProfile(null);
      return;
    }
    setDocsLoading(true);
    try {
      const [docsRes, profRes] = await Promise.all([
        knowledgeService.getDocuments(collectionId),
        aiRegistryService.getCollectionProfile(collectionId).catch(() => ({ data: null })),
      ]);
      setDocuments(docsRes.data?.items || []);
      setCollectionProfile(profRes?.data || null);
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Unable to load collection documents.');
    } finally {
      setDocsLoading(false);
    }
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [colRes, assigneeRes] = await Promise.all([
        knowledgeService.getCollections(),
        knowledgeService.getAssignees().catch(() => ({ data: { departments: [], positions: [], roles: [], users: [] } })),
      ]);
      const items = colRes.data?.items || [];
      setCanCreate(Boolean(colRes.data?.canCreate));
      setCollections(items);
      setAssignees(assigneeRes.data || { departments: [], positions: [], roles: [], users: [] });

      if (items.length > 0) {
        const nextSelected = items.some((c) => c.collectionId === selectedId) ? selectedId : items[0].collectionId;
        setSelectedId(nextSelected);
        await loadDocuments(nextSelected);
      } else {
        setSelectedId(null);
        setDocuments([]);
      }
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Failed to load Knowledge Base.');
    } finally {
      setLoading(false);
    }
  }, [loadDocuments, selectedId]);

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectCollection = async (collectionId) => {
    setSelectedId(collectionId);
    setSearchResults([]);
    await loadDocuments(collectionId);
  };

  const openCreateModal = () => {
    setEditingCollection(null);
    setFormName('');
    setFormDesc('');
    setFormGrants([]);
    setModalOpen(true);
  };

  const openEditModal = (col) => {
    setEditingCollection(col);
    setFormName(col.name || '');
    setFormDesc(col.description || '');
    setFormGrants(
      (col.grants || []).map((g) => ({
        granteeType: g.granteeType,
        granteeId: Number(g.granteeId),
        permission: g.permission || 'Read',
      })),
    );
    setModalOpen(true);
  };

  const toggleGrant = (granteeType, granteeId, permission = 'Read') => {
    setFormGrants((prev) => {
      const idx = prev.findIndex((g) => g.granteeType === granteeType && g.granteeId === granteeId);
      if (idx >= 0) {
        return prev.filter((_, i) => i !== idx);
      }
      return [...prev, { granteeType, granteeId, permission }];
    });
  };

  const updateGrantPermission = (granteeType, granteeId, permission) => {
    setFormGrants((prev) =>
      prev.map((g) => (g.granteeType === granteeType && g.granteeId === granteeId ? { ...g, permission } : g)),
    );
  };

  const findGrant = (granteeType, granteeId) =>
    formGrants.find((g) => g.granteeType === granteeType && g.granteeId === granteeId);

  const handleSaveCollection = async (e) => {
    e.preventDefault();
    if (!formName.trim()) {
      setErrorMsg('Collection name is required.');
      return;
    }
    setSavingCollection(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const payload = {
        name: formName.trim(),
        description: formDesc.trim() || null,
        grants: formGrants,
      };
      let createdId = editingCollection?.collectionId;
      if (editingCollection) {
        await knowledgeService.updateCollection(editingCollection.collectionId, payload);
        setStatusMsg(`Updated access & settings for "${formName.trim()}".`);
      } else {
        const { data } = await knowledgeService.createCollection(payload);
        createdId = data.collectionId;
        setStatusMsg(`Created knowledge collection "${formName.trim()}".`);
      }
      setModalOpen(false);
      await loadAll();
      if (createdId) {
        setSelectedId(createdId);
        await loadDocuments(createdId);
      }
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Unable to save knowledge collection.');
    } finally {
      setSavingCollection(false);
    }
  };

  const handleDeleteCollection = async (col) => {
    if (!window.confirm(`Delete collection "${col.name}" and all indexed document chunks?`)) return;
    setErrorMsg('');
    try {
      await knowledgeService.deleteCollection(col.collectionId);
      setStatusMsg(`Deleted collection "${col.name}".`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Unable to delete collection.');
    }
  };

  const handleUploadFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedId) return;

    if (file.size > 25 * 1024 * 1024) {
      setErrorMsg('Document exceeds 25 MB per file limit.');
      return;
    }

    setUploading(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const { data } = await knowledgeService.uploadDocument(selectedId, file);
      setStatusMsg(
        `Indexed "${data.fileName}" (${data.pageCount} pages/sections, ${data.chunkCount} chunks via ${data.embeddingModel}).`,
      );
      await Promise.all([loadDocuments(selectedId), loadAll()]);
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Failed to ingest uploaded document.');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteDocument = async (doc) => {
    if (!window.confirm(`Remove "${doc.fileName}" from this knowledge base?`)) return;
    setErrorMsg('');
    try {
      await knowledgeService.deleteDocument(doc.documentId);
      setStatusMsg(`Removed "${doc.fileName}".`);
      await Promise.all([loadDocuments(selectedId), loadAll()]);
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Unable to delete document.');
    }
  };

  const handleRunSearch = async (e) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    setErrorMsg('');
    try {
      const { data } = await knowledgeService.query({
        query: searchQuery.trim(),
        collectionId: selectedId || null,
        collectionIds: selectedId ? [selectedId] : null,
        topK: 6,
      });
      setSearchResults(data?.matches || data?.results || data?.items || []);
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Knowledge retrieval failed.');
    } finally {
      setSearching(false);
    }
  };

  return (
    <AppLayout title={t('Knowledge Base', 'Knowledge Base')}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-text-primary flex items-center gap-2">
              <BookOpen size={22} className="text-orange" />
              {t('kb.title', 'Company Knowledge Base')}
            </h2>
            <p className="text-sm text-text-muted mt-1">
              {t('kb.subtitle', 'Create role-scoped document collections for grounded AI Chatbot answers.')}
            </p>
          </div>
          {canCreate && (
            <Button onClick={openCreateModal}>
              <span className="inline-flex items-center gap-2">
                <Plus size={16} />
                {t('kb.newCollection', 'New Collection')}
              </span>
            </Button>
          )}
        </div>

        <div data-testid="kb-lexical-disclosure" className="p-3.5 rounded-xl border border-info/30 bg-info/10 text-xs text-info flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-semibold">EU D1 FTS5 Lexical Search ($0 Default)</span>
            <span className="ms-2 text-text-secondary">
              Semantic vector search is disabled until an EU-compatible vector store is verified. Live D1 ACL permissions are checked before any retrieved chunk enters an AI prompt.
            </span>
          </div>
          {collectionProfile && (
            <div data-testid="kb-embedding-profile" className="flex flex-wrap items-center gap-2">
              <Badge variant="info">
                Index v{collectionProfile.indexVersion || 1} · {String(collectionProfile.regionTag || 'eu').toUpperCase()}
              </Badge>
              <Badge variant="warning">
                Profile: {collectionProfile.embeddingModel ? `${collectionProfile.embeddingProviderId}/${collectionProfile.embeddingModel} (${collectionProfile.embeddingDimensions}d)` : 'Lexical Only (No Vector Store)'}
              </Badge>
              {canCreate && selectedId && (
                <button
                  type="button"
                  disabled={reindexing}
                  onClick={async () => {
                    setReindexing(true);
                    setErrorMsg('');
                    try {
                      const { data } = await aiRegistryService.reindexCollection(selectedId);
                      setStatusMsg(`Re-indexed lexical FTS5 index to v${data.indexVersion} (${data.chunksReindexed} chunks).`);
                      await loadDocuments(selectedId);
                    } catch (err) {
                      setErrorMsg(err?.response?.data?.message || 'Unable to re-index collection.');
                    } finally {
                      setReindexing(false);
                    }
                  }}
                  className="px-2.5 py-1 rounded-md border border-info/40 bg-bg/60 text-info hover:bg-bg transition-colors"
                >
                  {reindexing ? 'Re-indexing...' : 'Rebuild FTS5 Index'}
                </button>
              )}
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="p-3.5 rounded-xl border border-danger/40 bg-danger/10 text-danger text-sm flex items-center justify-between gap-3">
            <span>{errorMsg}</span>
            <button type="button" onClick={() => setErrorMsg('')} aria-label="Dismiss error" className="hover:opacity-75">
              <X size={16} />
            </button>
          </div>
        )}
        {statusMsg && (
          <div className="p-3.5 rounded-xl border border-success/40 bg-success/10 text-success text-sm flex items-center justify-between gap-3">
            <span>{statusMsg}</span>
            <button type="button" onClick={() => setStatusMsg('')} aria-label="Dismiss status" className="hover:opacity-75">
              <X size={16} />
            </button>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center h-64 text-text-muted">
            <Loader2 size={20} className="animate-spin me-2" />
            Loading knowledge collections...
          </div>
        ) : (
          <div className="grid lg:grid-cols-12 gap-6">
            <div className="lg:col-span-4 space-y-3">
              <Card>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-semibold text-text-primary flex items-center gap-2">
                    <FolderLock size={16} className="text-orange" />
                    {t('kb.collections', 'Document Collections')} ({collections.length})
                  </h3>
                </div>
                {collections.length === 0 ? (
                  <p className="text-xs text-text-muted py-6 text-center">
                    {canCreate
                      ? 'No knowledge collections yet. Click "New Collection" to upload policies or project docs.'
                      : 'No knowledge collections have been shared with your role, department, or position.'}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {collections.map((col) => {
                      const active = col.collectionId === selectedId;
                      return (
                        <div
                          key={col.collectionId}
                          role="button"
                          tabIndex={0}
                          onClick={() => handleSelectCollection(col.collectionId)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') handleSelectCollection(col.collectionId);
                          }}
                          className={`p-3 rounded-xl border cursor-pointer transition-colors ${
                            active
                              ? 'border-orange bg-orange/10'
                              : 'border-border bg-bg hover:border-border-light'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-text-primary truncate">{col.name}</p>
                              {col.description && (
                                <p className="text-xs text-text-muted line-clamp-2 mt-0.5">{col.description}</p>
                              )}
                            </div>
                            <Badge variant={col.canManage ? 'orange' : 'info'}>
                              {col.canManage ? 'Manage' : 'Read'}
                            </Badge>
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-text-muted mt-2 pt-2 border-t border-border/40">
                            <span>{col.documentCount} docs • {col.chunkCount} chunks</span>
                            <span>{formatBytes(col.totalBytes)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            </div>

            <div className="lg:col-span-8 space-y-6">
              {selectedCollection ? (
                <>
                  <Card>
                    <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-border/60">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-lg font-semibold text-text-primary">{selectedCollection.name}</h3>
                          <Badge variant={selectedCollection.canManage ? 'orange' : 'info'}>
                            {selectedCollection.canManage ? 'Manager' : 'Reader'}
                          </Badge>
                        </div>
                        <p className="text-xs text-text-muted mt-1">
                          {selectedCollection.description || 'Scoped documents available in TaskTune AI Chatbot for authorized members.'}
                        </p>
                      </div>

                      {selectedCollection.canManage && (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button variant="secondary" type="button" onClick={() => openEditModal(selectedCollection)}>
                            <span className="inline-flex items-center gap-1.5 text-xs">
                              <Shield size={14} /> Permissions ({selectedCollection.grants?.length || 0})
                            </span>
                          </Button>
                          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-orange hover:bg-orange-hover text-white text-xs font-medium cursor-pointer transition-colors">
                            {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                            {uploading ? 'Indexing...' : t('kb.uploadDocuments', 'Upload Documents')}
                            <input
                              type="file"
                              accept=".pdf,.docx,.xlsx,.pptx,.txt,.md,.csv"
                              disabled={uploading}
                              onChange={handleUploadFile}
                              className="sr-only"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => handleDeleteCollection(selectedCollection)}
                            aria-label="Delete collection"
                            className="p-2 rounded-lg border border-border text-text-muted hover:text-danger hover:border-danger/40"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="mt-4">
                      <p className="text-xs text-text-muted mb-3">
                        Supported formats: PDF, DOCX, XLSX, PPTX, TXT, MD, CSV (max 25 MB per file).
                      </p>

                      {docsLoading ? (
                        <div className="py-8 text-center text-sm text-text-muted">Loading documents...</div>
                      ) : documents.length === 0 ? (
                        <div className="p-8 rounded-xl border border-dashed border-border text-center text-sm text-text-muted">
                          No documents indexed in this collection yet.
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {documents.map((doc) => (
                            <div
                              key={doc.documentId}
                              className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-bg border border-border/60"
                            >
                              <div className="flex items-start gap-3 min-w-0 flex-1">
                                <FileText size={18} className="text-orange shrink-0 mt-0.5" />
                                <div className="min-w-0">
                                  <p className="text-sm font-medium text-text-primary truncate">{doc.fileName}</p>
                                  <p className="text-xs text-text-muted mt-0.5">
                                    {formatBytes(doc.sizeBytes)} • {doc.pageCount} pages/sections • {doc.chunkCount} chunks •{' '}
                                    <span className="font-mono">{doc.embeddingModel || 'indexed'}</span>
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                <Badge variant={doc.status === 'Ready' ? 'success' : 'warning'}>{doc.status}</Badge>
                                {selectedCollection.canManage && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteDocument(doc)}
                                    aria-label={`Delete ${doc.fileName}`}
                                    className="p-1.5 rounded text-text-muted hover:text-danger"
                                  >
                                    <Trash2 size={15} />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </Card>

                  <Card>
                    <h3 className="text-sm font-semibold text-text-primary flex items-center gap-2 mb-3">
                      <Search size={16} className="text-orange" />
                      Test Permitted RAG Retrieval
                    </h3>
                    <form onSubmit={handleRunSearch} className="flex gap-2 mb-4">
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder={`Search inside "${selectedCollection.name}"...`}
                        className="flex-1 bg-bg border border-border rounded-lg px-3.5 py-2 text-sm text-text-primary focus:outline-none focus:border-orange"
                      />
                      <Button type="submit" disabled={searching || !searchQuery.trim()}>
                        {searching ? 'Searching...' : 'Search'}
                      </Button>
                    </form>
                    {searchResults.length > 0 && (
                      <div className="space-y-2.5">
                        {searchResults.map((hit, idx) => (
                          <div key={`${hit.documentId}-${idx}`} className="p-3 rounded-xl bg-bg border border-border/60 space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-orange">
                                [{hit.fileName} — {hit.pageLabel}]
                              </span>
                              <Badge variant="info">Score: {Number(hit.score).toFixed(3)}</Badge>
                            </div>
                            <p className="text-xs text-text-secondary whitespace-pre-line">{hit.content}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                </>
              ) : (
                <Card>
                  <div className="py-12 text-center text-sm text-text-muted">
                    Select or create a knowledge collection to upload documents and configure role-based access.
                  </div>
                </Card>
              )}
            </div>
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-3xl max-h-[90vh] bg-surface border border-border rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-border flex items-center justify-between">
              <h3 className="text-base font-semibold text-text-primary">
                {editingCollection ? `Edit Collection: ${editingCollection.name}` : 'Create Knowledge Collection'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} aria-label="Close modal" className="text-text-muted hover:text-text-primary">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveCollection} className="flex-1 overflow-y-auto p-6 space-y-5">
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="kb-col-name" className="block text-sm text-text-secondary mb-1.5">Collection Name *</label>
                  <input
                    id="kb-col-name"
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. HR Policies & Handbook"
                    className="w-full bg-bg border border-border rounded-lg px-3.5 py-2 text-sm text-text-primary focus:outline-none focus:border-orange"
                  />
                </div>
                <div>
                  <label htmlFor="kb-col-desc" className="block text-sm text-text-secondary mb-1.5">Description</label>
                  <input
                    id="kb-col-desc"
                    type="text"
                    value={formDesc}
                    onChange={(e) => setFormDesc(e.target.value)}
                    placeholder="What questions should this collection answer?"
                    className="w-full bg-bg border border-border rounded-lg px-3.5 py-2 text-sm text-text-primary focus:outline-none focus:border-orange"
                  />
                </div>
              </div>

              <div className="space-y-4 pt-2 border-t border-border/60">
                <div>
                  <h4 className="text-sm font-semibold text-text-primary flex items-center gap-2">
                    <Shield size={15} className="text-orange" />
                    {t('kb.accessControl', 'Role-Based Access Control')}
                  </h4>
                  <p className="text-xs text-text-muted mt-0.5">
                    Choose which Positions, Departments, Roles, or Specific Users can query or manage this collection via Chatbot. (CEO &amp; Admin always have workspace governance access.)
                  </p>
                </div>

                <div className="grid md:grid-cols-2 gap-4">
                  {/* Positions */}
                  <div className="p-3 rounded-xl bg-bg border border-border/60 space-y-2 max-h-48 overflow-y-auto">
                    <p className="text-xs font-semibold text-text-secondary flex items-center gap-1.5">
                      <UserCheck size={13} className="text-orange" /> Positions ({assignees.positions.length})
                    </p>
                    {assignees.positions.map((pos) => {
                      const grant = findGrant('Position', pos.positionId);
                      return (
                        <div key={pos.positionId} className="flex items-center justify-between gap-2 text-xs">
                          <label className="flex items-center gap-2 cursor-pointer truncate">
                            <input
                              type="checkbox"
                              checked={Boolean(grant)}
                              onChange={() => toggleGrant('Position', pos.positionId)}
                              className="accent-orange"
                            />
                            <span className="truncate text-text-primary">{pos.positionTitle}</span>
                          </label>
                          {grant && (
                            <select
                              value={grant.permission}
                              onChange={(e) => updateGrantPermission('Position', pos.positionId, e.target.value)}
                              className="bg-surface border border-border rounded px-1.5 py-0.5 text-[11px]"
                            >
                              <option value="Read">Read</option>
                              <option value="Manage">Manage</option>
                            </select>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Departments */}
                  <div className="p-3 rounded-xl bg-bg border border-border/60 space-y-2 max-h-48 overflow-y-auto">
                    <p className="text-xs font-semibold text-text-secondary flex items-center gap-1.5">
                      <Building2 size={13} className="text-orange" /> Departments ({assignees.departments.length})
                    </p>
                    {assignees.departments.map((dept) => {
                      const grant = findGrant('Department', dept.departmentId);
                      return (
                        <div key={dept.departmentId} className="flex items-center justify-between gap-2 text-xs">
                          <label className="flex items-center gap-2 cursor-pointer truncate">
                            <input
                              type="checkbox"
                              checked={Boolean(grant)}
                              onChange={() => toggleGrant('Department', dept.departmentId)}
                              className="accent-orange"
                            />
                            <span className="truncate text-text-primary">{dept.departmentName}</span>
                          </label>
                          {grant && (
                            <select
                              value={grant.permission}
                              onChange={(e) => updateGrantPermission('Department', dept.departmentId, e.target.value)}
                              className="bg-surface border border-border rounded px-1.5 py-0.5 text-[11px]"
                            >
                              <option value="Read">Read</option>
                              <option value="Manage">Manage</option>
                            </select>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Roles */}
                  <div className="p-3 rounded-xl bg-bg border border-border/60 space-y-2 max-h-48 overflow-y-auto">
                    <p className="text-xs font-semibold text-text-secondary flex items-center gap-1.5">
                      <Shield size={13} className="text-orange" /> Roles
                    </p>
                    {assignees.roles.map((r) => {
                      const grant = findGrant('Role', r.roleId);
                      return (
                        <div key={r.roleId} className="flex items-center justify-between gap-2 text-xs">
                          <label className="flex items-center gap-2 cursor-pointer truncate">
                            <input
                              type="checkbox"
                              checked={Boolean(grant)}
                              onChange={() => toggleGrant('Role', r.roleId)}
                              className="accent-orange"
                            />
                            <span className="truncate text-text-primary">{r.name}</span>
                          </label>
                          {grant && (
                            <select
                              value={grant.permission}
                              onChange={(e) => updateGrantPermission('Role', r.roleId, e.target.value)}
                              className="bg-surface border border-border rounded px-1.5 py-0.5 text-[11px]"
                            >
                              <option value="Read">Read</option>
                              <option value="Manage">Manage</option>
                            </select>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Specific Users */}
                  <div className="p-3 rounded-xl bg-bg border border-border/60 space-y-2 max-h-48 overflow-y-auto">
                    <p className="text-xs font-semibold text-text-secondary flex items-center gap-1.5">
                      <Users size={13} className="text-orange" /> Specific Users ({assignees.users.length})
                    </p>
                    {assignees.users.map((u) => {
                      const grant = findGrant('User', u.userId);
                      return (
                        <div key={u.userId} className="flex items-center justify-between gap-2 text-xs">
                          <label className="flex items-center gap-2 cursor-pointer truncate">
                            <input
                              type="checkbox"
                              checked={Boolean(grant)}
                              onChange={() => toggleGrant('User', u.userId)}
                              className="accent-orange"
                            />
                            <span className="truncate text-text-primary">
                              {u.fullName} <span className="text-text-muted">({u.positionTitle})</span>
                            </span>
                          </label>
                          {grant && (
                            <select
                              value={grant.permission}
                              onChange={(e) => updateGrantPermission('User', u.userId, e.target.value)}
                              className="bg-surface border border-border rounded px-1.5 py-0.5 text-[11px]"
                            >
                              <option value="Read">Read</option>
                              <option value="Manage">Manage</option>
                            </select>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
                <Button variant="secondary" type="button" onClick={() => setModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={savingCollection}>
                  {savingCollection ? 'Saving...' : editingCollection ? 'Update Access' : 'Create Collection'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppLayout>
  );
}
