import { useCallback, useEffect, useState } from 'react';
import AppLayout from '../../layouts/AppLayout';
import { Badge, Button, Card } from '../../components/ui';
import { securityService } from '../../services/securityService';
import { useTheme } from '../../contexts/ThemeContext';
import {
  Ban,
  CheckCircle2,
  KeyRound,
  Laptop,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
} from 'lucide-react';

export default function SecurityCenter() {
  const { t } = useTheme();
  const [overview, setOverview] = useState(null);
  const [events, setEvents] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [blockIp, setBlockIp] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [blockMinutes, setBlockMinutes] = useState('60');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [ovRes, evRes, sesRes] = await Promise.all([
        securityService.getOverview(),
        securityService.getEvents({ page: 1, pageSize: 40 }),
        securityService.getTenantSessions(),
      ]);
      setOverview(ovRes.data);
      setEvents(evRes.data?.items || []);
      setSessions(sesRes.data?.items || []);
    } catch (err) {
      setError(err?.response?.data?.message || 'Unable to load Security Center telemetry.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleVerifyChain = async () => {
    setVerifying(true);
    setError('');
    try {
      const { data } = await securityService.verifyChain();
      setOverview((prev) => (prev ? { ...prev, chainIntegrity: data } : prev));
      setMessage(data?.message || 'Hash-chain integrity check completed.');
    } catch (err) {
      setError(err?.response?.data?.message || 'Chain verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  const handleBlockIp = async (e) => {
    e.preventDefault();
    if (!blockIp.trim()) return;
    setError('');
    setMessage('');
    try {
      await securityService.blockTarget({
        targetValue: blockIp.trim(),
        reason: blockReason.trim() || 'Manual security block',
        durationMinutes: Number(blockMinutes) || 60,
      });
      setBlockIp('');
      setBlockReason('');
      setMessage(`Blocked ${blockIp.trim()} in ThreatGuard.`);
      await loadAll();
    } catch (err) {
      setError(err?.response?.data?.message || 'Unable to apply IP block.');
    }
  };

  const handleUnblock = async (blockId) => {
    setError('');
    try {
      await securityService.unblockTarget(blockId);
      setMessage('Removed ThreatGuard block.');
      await loadAll();
    } catch (err) {
      setError(err?.response?.data?.message || 'Unable to remove block.');
    }
  };

  const handleRevokeTenantSession = async (sessionId) => {
    setError('');
    try {
      await securityService.revokeTenantSession(sessionId);
      setMessage('Revoked user session family immediately.');
      await loadAll();
    } catch (err) {
      setError(err?.response?.data?.message || 'Unable to revoke session.');
    }
  };

  const chainOk = overview?.chainIntegrity?.isValid !== false;

  return (
    <AppLayout title={t('Security Center', 'Security Center')}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-text-primary flex items-center gap-2">
              <ShieldCheck size={22} className="text-orange" />
              ThreatGuard &amp; Security Center
            </h2>
            <p className="text-sm text-text-muted mt-1">
              Real-time intrusion auto-blocking, tamper-evident hash-chained logs, MFA adoption, and active workspace sessions.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={handleVerifyChain} disabled={verifying}>
              <span className="inline-flex items-center gap-1.5 text-xs">
                <Lock size={14} /> {verifying ? 'Verifying...' : 'Verify Log Chain'}
              </span>
            </Button>
            <Button onClick={loadAll} disabled={loading}>
              <span className="inline-flex items-center gap-1.5 text-xs">
                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
              </span>
            </Button>
          </div>
        </div>

        {error && <div className="p-3.5 rounded-xl bg-danger/10 border border-danger/30 text-danger text-sm">{error}</div>}
        {message && <div className="p-3.5 rounded-xl bg-success/10 border border-success/30 text-success text-sm">{message}</div>}

        {loading && !overview ? (
          <div className="h-56 flex items-center justify-center text-text-muted">
            <Loader2 size={20} className="animate-spin me-2" /> Loading security telemetry...
          </div>
        ) : (
          <>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Card>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-text-muted">Active Auto/Manual Blocks</span>
                  <Ban size={16} className="text-danger" />
                </div>
                <p className="text-2xl font-bold text-text-primary mt-2">{overview?.activeBlocksCount ?? 0}</p>
                <p className="text-xs text-text-muted mt-1">ThreatGuard enforced targets</p>
              </Card>
              <Card>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-text-muted">24h Critical / High Alerts</span>
                  <ShieldAlert size={16} className="text-orange" />
                </div>
                <p className="text-2xl font-bold text-text-primary mt-2">
                  {(overview?.critical24h ?? 0) + (overview?.high24h ?? 0)}
                </p>
                <p className="text-xs text-text-muted mt-1">
                  {overview?.critical24h ?? 0} critical · {overview?.high24h ?? 0} high
                </p>
              </Card>
              <Card>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-text-muted">2FA (TOTP) Adoption</span>
                  <KeyRound size={16} className="text-success" />
                </div>
                <p className="text-2xl font-bold text-text-primary mt-2">
                  {overview?.mfaAdoptedUsers ?? 0} / {overview?.totalActiveUsers ?? 0}
                </p>
                <p className="text-xs text-text-muted mt-1">{overview?.activeSessionCount ?? 0} active sessions</p>
              </Card>
              <Card>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-text-muted">Audit Chain Integrity</span>
                  <CheckCircle2 size={16} className={chainOk ? 'text-success' : 'text-danger'} />
                </div>
                <div className="mt-2">
                  <Badge variant={chainOk ? 'success' : 'danger'}>
                    {chainOk ? 'Verified Intact' : 'Tamper Alert'}
                  </Badge>
                </div>
                <p className="text-xs text-text-muted mt-1.5">
                  {overview?.chainIntegrity?.verifiedCount ?? 0} SHA-256 linked events
                </p>
              </Card>
            </div>

            <div className="grid lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 space-y-6">
                <Card>
                  <h3 className="text-sm font-semibold text-text-primary flex items-center gap-2 mb-3">
                    <Ban size={16} className="text-danger" /> Block IP / Source Manually
                  </h3>
                  <form onSubmit={handleBlockIp} className="space-y-3">
                    <input
                      type="text"
                      required
                      value={blockIp}
                      onChange={(e) => setBlockIp(e.target.value)}
                      placeholder="IP address (e.g. 203.0.113.45)"
                      className="w-full bg-bg border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                    />
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={blockReason}
                        onChange={(e) => setBlockReason(e.target.value)}
                        placeholder="Block reason"
                        className="col-span-2 bg-bg border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                      />
                      <input
                        type="number"
                        min="1"
                        max="43200"
                        value={blockMinutes}
                        onChange={(e) => setBlockMinutes(e.target.value)}
                        aria-label="Duration in minutes"
                        className="bg-bg border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                      />
                    </div>
                    <Button type="submit" variant="secondary" className="w-full">Apply ThreatGuard Block</Button>
                  </form>

                  <div className="mt-4 pt-4 border-t border-border/60 space-y-2">
                    <h4 className="text-xs font-semibold text-text-secondary">
                      Active Blocks ({overview?.activeBlocks?.length || 0})
                    </h4>
                    {(overview?.activeBlocks || []).length === 0 ? (
                      <p className="text-xs text-text-muted">No active IP blocks right now.</p>
                    ) : (
                      overview.activeBlocks.map((b) => (
                        <div key={b.blockId} className="p-2.5 rounded-lg bg-bg border border-border/60 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <p className="font-mono font-semibold text-text-primary">
                              {b.targetValue} <span className="text-[11px] font-sans text-text-muted">({b.source})</span>
                            </p>
                            <p className="text-[11px] text-text-muted truncate">{b.reason}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleUnblock(b.blockId)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-surface border border-border text-text-secondary hover:text-success shrink-0"
                          >
                            <Unlock size={12} /> Unblock
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </Card>

                <Card>
                  <h3 className="text-sm font-semibold text-text-primary flex items-center gap-2 mb-3">
                    <Laptop size={16} className="text-orange" /> Active Workspace Sessions ({sessions.length})
                  </h3>
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {sessions.map((s) => (
                      <div key={s.sessionId} className="p-2.5 rounded-lg bg-bg border border-border/60 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-medium text-text-primary truncate">{s.userName} · {s.userEmail}</p>
                          <p className="text-[11px] text-text-muted truncate">
                            IP {s.ipAddress || 'unknown'} · {new Date(s.createdAt).toLocaleString()}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRevokeTenantSession(s.sessionId)}
                          className="px-2 py-1 rounded bg-danger/10 text-danger hover:bg-danger/20 shrink-0"
                        >
                          Revoke
                        </button>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>

              <div className="lg:col-span-7">
                <Card>
                  <h3 className="text-sm font-semibold text-text-primary mb-3">
                    Hash-Chained Security Event Ledger ({events.length})
                  </h3>
                  {events.length === 0 ? (
                    <p className="text-xs text-text-muted py-6 text-center">No security events recorded yet.</p>
                  ) : (
                    <div className="space-y-2 max-h-[600px] overflow-y-auto">
                      {events.map((ev) => (
                        <div key={ev.securityEventId} className="p-3 rounded-xl bg-bg border border-border/60 text-xs space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Badge variant={ev.severity === 'Critical' || ev.severity === 'High' ? 'danger' : ev.severity === 'Warning' ? 'warning' : 'info'}>
                                {ev.severity}
                              </Badge>
                              <span className="font-semibold text-text-primary">{ev.eventType}</span>
                              <span className="text-text-muted">→ {ev.actionTaken}</span>
                            </div>
                            <span className="text-[11px] text-text-muted">{new Date(ev.createdAt).toLocaleString()}</span>
                          </div>
                          <p className="text-[11px] text-text-secondary font-mono truncate">
                            IP: {ev.ipAddress || 'n/a'} · Path: {ev.requestPath || 'n/a'} · Hash: {ev.eventHashHex?.slice(0, 14)}…
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            </div>
          </>
        )}
      </div>
    </AppLayout>
  );
}
