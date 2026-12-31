import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import AppLayout from '../../layouts/AppLayout';
import { Card, Badge, Button } from '../../components/ui';
import { evaluationService } from '../../services/evaluationService';
import { useAuth } from '../../contexts/AuthContext';
import { Star, Brain, ClipboardCheck, CheckCircle2, Clock3 } from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { useChartTheme, ThemedTooltip, ThemedLegend } from '../../components/charts/ThemedCharts';

const scoreBadge = (score) => {
  if (score >= 90) return <Badge variant="success">{score}</Badge>;
  if (score >= 75) return <Badge variant="orange">{score}</Badge>;
  if (score >= 60) return <Badge variant="warning">{score}</Badge>;
  return <Badge variant="danger">{score}</Badge>;
};

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function buildPerformanceTrend(evaluations) {
  if (!evaluations?.length) return [];
  const byMonth = {};
  for (const e of evaluations) {
    const d = e.date ? (typeof e.date === 'string' ? e.date.slice(0, 7) : '') : '';
    if (!d) continue;
    const [y, m] = d.split('-').map(Number);
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (!byMonth[key]) byMonth[key] = { key, overall: [], quality: [], timeliness: [] };
    byMonth[key].overall.push(e.overall ?? 0);
    byMonth[key].quality.push(e.quality ?? 0);
    byMonth[key].timeliness.push(e.timeliness ?? 0);
  }
  return Object.values(byMonth)
    .map(({ key, overall, quality, timeliness }) => {
      const [y, m] = key.split('-').map(Number);
      return {
        key,
        month: `${MONTH_NAMES[m - 1] || ''} ${y}`.trim() || key,
        overall: Math.round(overall.reduce((a, b) => a + b, 0) / overall.length) || 0,
        quality: Math.round(quality.reduce((a, b) => a + b, 0) / quality.length) || 0,
        timeliness: Math.round(timeliness.reduce((a, b) => a + b, 0) / timeliness.length) || 0,
      };
    })
    .sort((a, b) => a.key.localeCompare(b.key));
}

export default function MyEvaluations() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const chartTheme = useChartTheme();
  const [items, setItems] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [reviewForm, setReviewForm] = useState({ employeeUserId: '', reviewPeriod: '2026-Q4', overallScore: '85', strengths: '', improvements: '', summary: '' });
  const [reviewMsg, setReviewMsg] = useState('');
  const [reviewErr, setReviewErr] = useState('');
  const [loading, setLoading] = useState(true);

  const loadReviews = async () => {
    try {
      const res = await evaluationService.getEmployeeReviews();
      setReviews(Array.isArray(res?.data?.items) ? res.data.items : []);
    } catch {
      setReviews([]);
    }
  };

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [{ data }] = await Promise.all([
          evaluationService.getMyEvaluations(),
          loadReviews(),
        ]);
        const rawItems = Array.isArray(data) ? data : [];
        setItems(rawItems.map((item) => ({
          id: item.evaluationId ?? item.id ?? `task-${item.taskId}`,
          type: item.type ?? 'employee',
          reviewState: item.reviewState ?? 'Reviewed',
          needsReview: Boolean(item.needsReview),
          taskId: item.taskId,
          taskName: item.taskName || `Task #${item.taskId}`,
          employeeName: item.employeeName || user?.name || 'Employee',
          departmentName: item.departmentName || '',
          date: item.createdAt ? (typeof item.createdAt === 'string' ? item.createdAt.slice(0, 10) : item.createdAt) : '',
          overall: item.overallScore ?? item.overall ?? 0,
          quality: item.qualityScore ?? item.quality ?? 0,
          timeliness: item.timelinessScore ?? item.timeliness ?? 0,
          collaboration: item.collaborationScore ?? item.collaboration ?? 0,
          feedback: item.manualFeedback ?? item.feedback ?? '',
          aiReport: item.aiGeneratedFeedback ?? item.aiReport ?? '',
          completionPercentage: item.completionPercentage ?? 0,
        })));
      } catch (err) {
        console.error('Failed to load evaluations:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [user?.name]);

  const reviewerMode = ['Supervisor', 'Manager', 'HR', 'CEO', 'Admin'].includes(user?.role);
  const currentUserId = Number(user?.userId ?? user?.id);

  const handleCreateReview = async (e) => {
    e.preventDefault();
    setReviewMsg('');
    setReviewErr('');
    try {
      await evaluationService.createEmployeeReview({
        employeeUserId: Number(reviewForm.employeeUserId),
        reviewPeriod: reviewForm.reviewPeriod.trim(),
        overallScore: Number(reviewForm.overallScore),
        strengths: reviewForm.strengths.trim() || null,
        improvements: reviewForm.improvements.trim() || null,
        summary: reviewForm.summary.trim() || null,
      });
      setReviewForm((f) => ({ ...f, strengths: '', improvements: '', summary: '' }));
      setReviewMsg('Periodic employee review submitted.');
      await loadReviews();
    } catch (err) {
      setReviewErr(err.response?.data?.message || 'Unable to submit employee review.');
    }
  };

  const handleAcknowledgeReview = async (reviewId) => {
    setReviewMsg('');
    setReviewErr('');
    try {
      await evaluationService.acknowledgeEmployeeReview(reviewId);
      setReviewMsg('Review acknowledged.');
      await loadReviews();
    } catch (err) {
      setReviewErr(err.response?.data?.message || 'Unable to acknowledge review.');
    }
  };
  const performanceTrend = buildPerformanceTrend(items.filter((item) => item.type === 'employee'));
  const pendingReviews = items.filter((item) => item.needsReview);
  const reviewedItems = items.filter((item) => !item.needsReview);

  if (loading) return (
    <AppLayout title="My Evaluations">
      <div className="flex items-center justify-center h-64"><div className="text-text-secondary">Loading...</div></div>
    </AppLayout>
  );

  return (
    <AppLayout title="My Evaluations">
      {!reviewerMode && (
        <Card className="mb-6">
          <h3 className="text-lg font-semibold text-text-primary mb-4">Performance Trend</h3>
          {performanceTrend.length === 0 ? (
            <p className="text-sm text-text-muted py-8 text-center">No performance data available yet</p>
          ) : (
            <div dir="ltr">
              <ResponsiveContainer width="100%" height={250}>
                <LineChart data={performanceTrend}>
                  <XAxis dataKey="month" interval={0} stroke={chartTheme.textSecondary} tick={{ fill: chartTheme.textSecondary, fontSize: 12 }} />
                  <YAxis stroke={chartTheme.textSecondary} tick={{ fill: chartTheme.textSecondary, fontSize: 12 }} domain={[0, 100]} />
                  <Tooltip content={<ThemedTooltip valueSuffix="%" />} />
                  <Legend content={<ThemedLegend />} />
                  <Line type="monotone" dataKey="overall" name="Overall" stroke={chartTheme.orange} strokeWidth={2} dot={{ fill: chartTheme.orange }} />
                  <Line type="monotone" dataKey="quality" name="Quality" stroke={chartTheme.success} strokeWidth={2} dot={{ fill: chartTheme.success }} />
                  <Line type="monotone" dataKey="timeliness" name="Timeliness" stroke={chartTheme.info} strokeWidth={2} dot={{ fill: chartTheme.info }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      )}

      {reviewerMode && (
        <div className="grid md:grid-cols-3 gap-4 mb-6">
          <Card>
            <div className="flex items-center gap-3">
              <Clock3 size={18} className="text-warning" />
              <div>
                <p className="text-sm text-text-muted">Pending Review</p>
                <p className="text-2xl font-bold text-white">{pendingReviews.length}</p>
              </div>
            </div>
          </Card>
          <Card>
            <div className="flex items-center gap-3">
              <CheckCircle2 size={18} className="text-success" />
              <div>
                <p className="text-sm text-text-muted">Reviewed</p>
                <p className="text-2xl font-bold text-white">{reviewedItems.length}</p>
              </div>
            </div>
          </Card>
          <Card>
            <div className="flex items-center gap-3">
              <ClipboardCheck size={18} className="text-orange" />
              <div>
                <p className="text-sm text-text-muted">Total In Scope</p>
                <p className="text-2xl font-bold text-white">{items.length}</p>
              </div>
            </div>
          </Card>
        </div>
      )}

      <div className="space-y-4">
        {items.map((ev) => (
          <Card key={ev.id}>
            <div className="flex items-start justify-between mb-4">
              <div>
                <h3 className="text-base font-semibold text-white">{ev.taskName}</h3>
                <p className="text-sm text-text-muted">
                  {reviewerMode ? `${ev.employeeName}${ev.departmentName ? ` • ${ev.departmentName}` : ''}` : `Evaluated on ${ev.date}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {reviewerMode ? (
                  <Badge variant={ev.needsReview ? 'warning' : 'success'}>{ev.reviewState}</Badge>
                ) : (
                  <>
                    <Star size={16} className="text-orange" />
                    <span className="text-lg font-bold text-orange">{ev.overall}</span>
                  </>
                )}
              </div>
            </div>

            {reviewerMode && ev.needsReview ? (
              <div className="space-y-3">
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="p-3 bg-bg rounded-lg border border-border/50">
                    <p className="text-xs text-text-muted mb-1">Completion</p>
                    <p className="text-sm text-white">{ev.completionPercentage}% complete</p>
                  </div>
                  <div className="p-3 bg-bg rounded-lg border border-border/50">
                    <p className="text-xs text-text-muted mb-1">Review Status</p>
                    <p className="text-sm text-warning">Awaiting your evaluation</p>
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button onClick={() => navigate(`/supervisor/review/${ev.taskId}`)}>Review Task</Button>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
                  <div className="p-3 bg-bg rounded-lg text-center">
                    <p className="text-xs text-text-muted mb-1">Overall</p>
                    {scoreBadge(ev.overall)}
                  </div>
                  <div className="p-3 bg-bg rounded-lg text-center">
                    <p className="text-xs text-text-muted mb-1">Quality</p>
                    {scoreBadge(ev.quality)}
                  </div>
                  <div className="p-3 bg-bg rounded-lg text-center">
                    <p className="text-xs text-text-muted mb-1">Timeliness</p>
                    {scoreBadge(ev.timeliness)}
                  </div>
                  <div className="p-3 bg-bg rounded-lg text-center">
                    <p className="text-xs text-text-muted mb-1">Collaboration</p>
                    {scoreBadge(ev.collaboration)}
                  </div>
                </div>

                <div className="p-3 bg-bg rounded-lg border border-border/50 mb-3">
                  <p className="text-xs text-text-muted mb-1">{reviewerMode ? 'Your Feedback' : 'Supervisor Feedback'}</p>
                  <p className="text-sm text-text-secondary">{ev.feedback || 'No manual feedback recorded.'}</p>
                </div>

                <div className="p-3 bg-orange/5 border border-orange/20 rounded-lg">
                  <div className="flex items-center gap-2 mb-1">
                    <Brain size={14} className="text-orange" />
                    <p className="text-xs text-orange font-medium">AI-Generated Report</p>
                  </div>
                  <p className="text-sm text-text-secondary">{ev.aiReport || 'No AI report recorded yet.'}</p>
                </div>
              </>
            )}
          </Card>
        ))}

        {items.length === 0 && (
          <Card>
            <div className="text-center py-8">
              <Star size={40} className="text-text-muted mx-auto mb-3" />
              <p className="text-white font-medium">{reviewerMode ? 'No Reviews In Scope' : 'No Evaluations Yet'}</p>
              <p className="text-sm text-text-secondary mt-1">
                {reviewerMode
                  ? 'Tasks that need your review or were already reviewed will appear here.'
                  : 'Your evaluations will appear here once your work is reviewed.'}
              </p>
            </div>
          </Card>
        )}
      </div>

      <Card className="mt-6" data-testid="employee-reviews-panel">
        <h3 className="text-lg font-semibold text-text-primary mb-3">Employee Periodic Reviews</h3>
        {reviewErr && <p role="alert" className="mb-3 text-sm text-danger">{reviewErr}</p>}
        {reviewMsg && <p role="status" className="mb-3 text-sm text-success">{reviewMsg}</p>}
        {reviewerMode && (
          <form className="grid md:grid-cols-3 gap-3 mb-4 p-3 rounded-lg bg-bg border border-border" onSubmit={handleCreateReview}>
            <input required type="number" min="1" placeholder="Employee User ID" data-testid="emp-review-user-input"
              value={reviewForm.employeeUserId} onChange={(e) => setReviewForm((f) => ({ ...f, employeeUserId: e.target.value }))}
              className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary" />
            <input required type="text" placeholder="Period (e.g. 2026-Q4)" data-testid="emp-review-period-input"
              value={reviewForm.reviewPeriod} onChange={(e) => setReviewForm((f) => ({ ...f, reviewPeriod: e.target.value }))}
              className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary" />
            <input required type="number" min="0" max="100" placeholder="Overall Score" data-testid="emp-review-score-input"
              value={reviewForm.overallScore} onChange={(e) => setReviewForm((f) => ({ ...f, overallScore: e.target.value }))}
              className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary" />
            <input type="text" placeholder="Summary" data-testid="emp-review-summary-input"
              value={reviewForm.summary} onChange={(e) => setReviewForm((f) => ({ ...f, summary: e.target.value }))}
              className="md:col-span-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary" />
            <Button type="submit" data-testid="emp-review-submit-btn">Submit review</Button>
          </form>
        )}
        <div className="space-y-3">
          {reviews.length === 0 ? (
            <p className="text-sm text-text-muted py-4">No periodic employee reviews yet.</p>
          ) : reviews.map((rev) => (
            <div key={rev.reviewId} className="p-3 rounded-lg border border-border bg-bg flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-medium text-text-primary">{rev.employeeName} · {rev.reviewPeriod}</p>
                <p className="text-xs text-text-muted">{rev.summary || 'No summary'} · Reviewer: {rev.reviewerName}</p>
              </div>
              <div className="flex items-center gap-2">
                {scoreBadge(rev.overallScore)}
                <Badge variant={rev.status === 'acknowledged' ? 'success' : 'warning'}>{rev.status}</Badge>
                {rev.status === 'submitted' && Number(rev.employeeUserId) === currentUserId && (
                  <Button size="sm" data-testid={`ack-review-${rev.reviewId}`} onClick={() => handleAcknowledgeReview(rev.reviewId)}>
                    Acknowledge
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>
    </AppLayout>
  );
}
