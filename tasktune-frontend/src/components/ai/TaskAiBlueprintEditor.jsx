/* eslint-disable react-refresh/only-export-components */
import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Clock,
  Edit3,
  Lightbulb,
  ListChecks,
  Plus,
  Save,
  Shield,
  Target,
  Trash2,
} from 'lucide-react';
import { Badge } from '../ui';

export function normalizeBlueprintData(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      guidance_text: '',
      estimated_time: '',
      definition_of_done: '',
      suggested_subtasks: [],
      task_breakdown: [],
      risk_factors: [],
      resources: [],
      success_criteria: {
        deliverables: [],
        quality_indicators: [],
        completion_checklist: [],
      },
    };
  }
  return {
    guidance_text: raw.guidance_text ?? raw.guidanceText ?? '',
    estimated_time: raw.estimated_time ?? raw.estimatedTime ?? '',
    definition_of_done: raw.definition_of_done ?? raw.definitionOfDone ?? '',
    suggested_subtasks: Array.isArray(raw.suggested_subtasks ?? raw.suggestedSubtasks)
      ? [...(raw.suggested_subtasks ?? raw.suggestedSubtasks)]
      : [],
    task_breakdown: Array.isArray(raw.task_breakdown ?? raw.taskBreakdown)
      ? (raw.task_breakdown ?? raw.taskBreakdown).map((item) => ({
          task: item?.task || '',
          priority: (item?.priority || 'medium').toLowerCase(),
          subtasks: Array.isArray(item?.subtasks) ? [...item.subtasks] : [],
        }))
      : [],
    risk_factors: Array.isArray(raw.risk_factors ?? raw.riskFactors)
      ? [...(raw.risk_factors ?? raw.riskFactors)]
      : [],
    resources: Array.isArray(raw.resources) ? [...raw.resources] : [],
    success_criteria: {
      deliverables: Array.isArray(raw.success_criteria?.deliverables ?? raw.successCriteria?.deliverables)
        ? [...(raw.success_criteria?.deliverables ?? raw.successCriteria?.deliverables ?? [])]
        : [],
      quality_indicators: Array.isArray(raw.success_criteria?.quality_indicators ?? raw.successCriteria?.qualityIndicators)
        ? [...(raw.success_criteria?.quality_indicators ?? raw.successCriteria?.qualityIndicators ?? [])]
        : [],
      completion_checklist: Array.isArray(raw.success_criteria?.completion_checklist ?? raw.successCriteria?.completionChecklist)
        ? [...(raw.success_criteria?.completion_checklist ?? raw.successCriteria?.completionChecklist ?? [])]
        : [],
    },
    _saved: Boolean(raw._saved),
  };
}

function EditableStringListCard({
  title,
  icon: Icon,
  accentClass = 'text-orange',
  items = [],
  editable = false,
  placeholder = 'Add item...',
  emptyText = 'No items listed.',
  bullet = '•',
  onChangeItems,
  onQuickCreateSubtask,
  showCheckboxes = false,
  selectedIndices = [],
  onToggleSelect,
}) {
  const [draftItem, setDraftItem] = useState('');

  const handleAdd = () => {
    const val = draftItem.trim();
    if (!val) return;
    onChangeItems?.([...items, val]);
    setDraftItem('');
  };

  const handleUpdate = (idx, next) => {
    const copy = [...items];
    copy[idx] = next;
    onChangeItems?.(copy);
  };

  const handleRemove = (idx) => {
    onChangeItems?.(items.filter((_, i) => i !== idx));
  };

  const handleMove = (idx, delta) => {
    const target = idx + delta;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    onChangeItems?.(copy);
  };

  if (!editable && items.length === 0) return null;

  return (
    <div className="rounded-xl bg-surface border border-border p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {Icon && <Icon size={15} className={accentClass} />}
          <h5 className="text-xs font-semibold text-text-primary uppercase tracking-wider">{title}</h5>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-bg border border-border text-text-secondary">
            {items.length}
          </span>
        </div>
        {showCheckboxes && items.length > 0 && onToggleSelect && (
          <div className="flex items-center gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => onToggleSelect('all')}
              className="text-orange hover:underline"
            >
              Select all
            </button>
            <button
              type="button"
              onClick={() => onToggleSelect('none')}
              className="text-text-muted hover:text-text-primary"
            >
              Clear
            </button>
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-text-muted italic">{emptyText}</p>
      ) : (
        <div className="space-y-1.5">
          {items.map((item, idx) => (
            <div
              key={idx}
              className="flex items-center gap-2 p-2 rounded-lg bg-bg border border-border/60"
            >
              {showCheckboxes && onToggleSelect ? (
                <input
                  type="checkbox"
                  checked={selectedIndices.includes(idx)}
                  onChange={() => onToggleSelect(idx)}
                  aria-label={`Include ${item}`}
                  className="accent-orange shrink-0"
                />
              ) : (
                <span className={`text-xs shrink-0 ${accentClass}`}>{bullet}</span>
              )}

              {editable ? (
                <input
                  type="text"
                  value={item}
                  onChange={(e) => handleUpdate(idx, e.target.value)}
                  aria-label={`${title} item ${idx + 1}`}
                  className="flex-1 min-w-0 bg-surface border border-border rounded-md px-2.5 py-1 text-xs text-text-primary focus:outline-none focus:border-orange"
                />
              ) : (
                <span className="flex-1 text-xs text-text-secondary leading-relaxed">{item}</span>
              )}

              {onQuickCreateSubtask && (
                <button
                  type="button"
                  onClick={() => onQuickCreateSubtask(item)}
                  className="px-2 py-1 rounded text-[11px] bg-orange-light text-orange hover:bg-orange/20 shrink-0"
                >
                  + Subtask
                </button>
              )}

              {editable && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label="Move up"
                    onClick={() => handleMove(idx, -1)}
                    disabled={idx === 0}
                    className="p-1 text-text-muted hover:text-text-primary disabled:opacity-30"
                  >
                    <ArrowUp size={12} />
                  </button>
                  <button
                    type="button"
                    aria-label="Move down"
                    onClick={() => handleMove(idx, 1)}
                    disabled={idx === items.length - 1}
                    className="p-1 text-text-muted hover:text-text-primary disabled:opacity-30"
                  >
                    <ArrowDown size={12} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${title} item ${idx + 1}`}
                    onClick={() => handleRemove(idx)}
                    className="p-1 text-text-muted hover:text-danger"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {editable && (
        <div className="flex items-center gap-2 pt-1">
          <input
            type="text"
            value={draftItem}
            onChange={(e) => setDraftItem(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAdd();
              }
            }}
            placeholder={placeholder}
            className="flex-1 bg-bg border border-border rounded-lg px-3 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange"
          />
          <button
            type="button"
            onClick={handleAdd}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-orange-light text-orange border border-orange/30 hover:bg-orange/20 shrink-0"
          >
            <Plus size={12} /> Add
          </button>
        </div>
      )}
    </div>
  );
}

export default function TaskAiBlueprintEditor({
  data,
  editable = false,
  onChange,
  onSave,
  saving = false,
  onApplyDescription,
  onApplyChecklistAsDod,
  onQuickCreateSubtask,
  showSubtaskCheckboxes = false,
  selectedSubtasks = [],
  onToggleSubtaskSelect,
}) {
  const blueprint = normalizeBlueprintData(data);

  const patch = (updater) => {
    if (!onChange) return;
    const next = typeof updater === 'function' ? updater(blueprint) : { ...blueprint, ...updater };
    onChange(next);
  };

  return (
    <div className="space-y-3">
      {/* Summary + Estimate card */}
      <div className="rounded-xl bg-surface border border-border p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Lightbulb size={15} className="text-orange" />
            <h5 className="text-xs font-semibold text-text-primary uppercase tracking-wider">Guidance &amp; Estimate</h5>
          </div>
          <div className="flex items-center gap-2">
            {editable ? (
              <div className="flex items-center gap-1.5">
                <Clock size={13} className="text-info" />
                <input
                  type="text"
                  aria-label="Estimated Time"
                  value={blueprint.estimated_time}
                  onChange={(e) => patch({ ...blueprint, estimated_time: e.target.value })}
                  placeholder="e.g. 2-3 days"
                  className="w-36 bg-bg border border-border rounded-lg px-2.5 py-1 text-xs text-text-primary focus:outline-none focus:border-orange"
                />
              </div>
            ) : (
              blueprint.estimated_time && (
                <Badge variant="info">
                  <span className="flex items-center gap-1">
                    <Clock size={11} /> {blueprint.estimated_time}
                  </span>
                </Badge>
              )
            )}
            {onSave && editable && (
              <button
                type="button"
                disabled={saving}
                onClick={() => onSave(blueprint)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium bg-orange text-white hover:bg-orange-hover disabled:opacity-50"
              >
                <Save size={12} /> {saving ? 'Saving...' : 'Save Blueprint'}
              </button>
            )}
          </div>
        </div>

        {editable ? (
          <textarea
            rows={3}
            aria-label="AI Guidance Text"
            value={blueprint.guidance_text}
            onChange={(e) => patch({ ...blueprint, guidance_text: e.target.value })}
            placeholder="Write or refine AI guidance summary..."
            className="w-full bg-bg border border-border rounded-lg p-3 text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange resize-y leading-relaxed"
          />
        ) : (
          blueprint.guidance_text && (
            <p className="text-xs text-text-secondary leading-relaxed whitespace-pre-wrap">
              {blueprint.guidance_text}
            </p>
          )
        )}

        {onApplyDescription && blueprint.guidance_text && (
          <button
            type="button"
            onClick={() => onApplyDescription(blueprint.guidance_text)}
            className="inline-flex items-center gap-1 text-xs text-orange hover:underline"
          >
            <ArrowRight size={12} /> Use summary as Task Description
          </button>
        )}
      </div>

      {/* Suggested Subtasks */}
      <EditableStringListCard
        title="Suggested Subtasks"
        icon={CheckCircle2}
        accentClass="text-success"
        items={blueprint.suggested_subtasks}
        editable={editable}
        placeholder="Add an actionable subtask..."
        emptyText="No subtasks suggested yet."
        bullet="✓"
        showCheckboxes={showSubtaskCheckboxes}
        selectedIndices={selectedSubtasks}
        onToggleSelect={onToggleSubtaskSelect}
        onQuickCreateSubtask={onQuickCreateSubtask}
        onChangeItems={(next) => patch({ ...blueprint, suggested_subtasks: next })}
      />

      {/* Phased Breakdown */}
      {(editable || blueprint.task_breakdown.length > 0) && (
        <div className="rounded-xl bg-surface border border-border p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Target size={15} className="text-info" />
              <h5 className="text-xs font-semibold text-text-primary uppercase tracking-wider">Phased Breakdown</h5>
            </div>
            {editable && (
              <button
                type="button"
                onClick={() =>
                  patch({
                    ...blueprint,
                    task_breakdown: [
                      ...blueprint.task_breakdown,
                      { task: `Phase ${blueprint.task_breakdown.length + 1}`, priority: 'medium', subtasks: [] },
                    ],
                  })
                }
                className="inline-flex items-center gap-1 text-xs text-orange hover:underline"
              >
                <Plus size={12} /> Add Phase
              </button>
            )}
          </div>
          {blueprint.task_breakdown.length === 0 ? (
            <p className="text-xs text-text-muted italic">No phases defined.</p>
          ) : (
            <div className="space-y-2">
              {blueprint.task_breakdown.map((phase, pIdx) => (
                <div key={pIdx} className="p-2.5 rounded-lg bg-bg border border-border/60 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    {editable ? (
                      <input
                        type="text"
                        value={phase.task}
                        aria-label={`Phase ${pIdx + 1} title`}
                        onChange={(e) => {
                          const copy = [...blueprint.task_breakdown];
                          copy[pIdx] = { ...copy[pIdx], task: e.target.value };
                          patch({ ...blueprint, task_breakdown: copy });
                        }}
                        className="flex-1 bg-surface border border-border rounded-md px-2.5 py-1 text-xs font-medium text-text-primary focus:outline-none focus:border-orange"
                      />
                    ) : (
                      <span className="text-xs font-semibold text-text-primary">{pIdx + 1}. {phase.task}</span>
                    )}

                    <div className="flex items-center gap-1.5 shrink-0">
                      {editable ? (
                        <select
                          aria-label={`Phase ${pIdx + 1} priority`}
                          value={phase.priority || 'medium'}
                          onChange={(e) => {
                            const copy = [...blueprint.task_breakdown];
                            copy[pIdx] = { ...copy[pIdx], priority: e.target.value };
                            patch({ ...blueprint, task_breakdown: copy });
                          }}
                          className="bg-surface border border-border rounded-md px-2 py-1 text-[11px] text-text-primary focus:outline-none focus:border-orange"
                        >
                          <option value="low">low</option>
                          <option value="medium">medium</option>
                          <option value="high">high</option>
                        </select>
                      ) : (
                        <Badge variant={phase.priority === 'high' ? 'danger' : phase.priority === 'medium' ? 'warning' : 'default'}>
                          {phase.priority}
                        </Badge>
                      )}
                      {editable && (
                        <button
                          type="button"
                          aria-label={`Remove phase ${pIdx + 1}`}
                          onClick={() =>
                            patch({
                              ...blueprint,
                              task_breakdown: blueprint.task_breakdown.filter((_, i) => i !== pIdx),
                            })
                          }
                          className="p-1 text-text-muted hover:text-danger"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                  {(editable || phase.subtasks?.length > 0) && (
                    <div className="ps-3 space-y-1">
                      {(phase.subtasks || []).map((st, sIdx) => (
                        <div key={sIdx} className="flex items-center gap-2 text-[11px]">
                          <span className="text-text-muted">•</span>
                          {editable ? (
                            <>
                              <input
                                type="text"
                                value={st}
                                onChange={(e) => {
                                  const copy = [...blueprint.task_breakdown];
                                  const subs = [...(copy[pIdx].subtasks || [])];
                                  subs[sIdx] = e.target.value;
                                  copy[pIdx] = { ...copy[pIdx], subtasks: subs };
                                  patch({ ...blueprint, task_breakdown: copy });
                                }}
                                className="flex-1 bg-surface border border-border rounded px-2 py-0.5 text-[11px] text-text-primary focus:outline-none focus:border-orange"
                              />
                              <button
                                type="button"
                                aria-label="Remove subtask"
                                title="Remove subtask"
                                onClick={() => {
                                  const copy = [...blueprint.task_breakdown];
                                  copy[pIdx] = {
                                    ...copy[pIdx],
                                    subtasks: copy[pIdx].subtasks.filter((_, k) => k !== sIdx),
                                  };
                                  patch({ ...blueprint, task_breakdown: copy });
                                }}
                                className="text-text-muted hover:text-danger"
                              >
                                <Trash2 size={11} />
                              </button>
                            </>
                          ) : (
                            <span className="text-text-secondary">{st}</span>
                          )}
                        </div>
                      ))}
                      {editable && (
                        <button
                          type="button"
                          onClick={() => {
                            const copy = [...blueprint.task_breakdown];
                            copy[pIdx] = { ...copy[pIdx], subtasks: [...(copy[pIdx].subtasks || []), 'New milestone step'] };
                            patch({ ...blueprint, task_breakdown: copy });
                          }}
                          className="text-[11px] text-orange hover:underline"
                        >
                          + Add step
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Deliverables, Quality Indicators & Completion Checklist */}
      <EditableStringListCard
        title="Deliverables"
        icon={Shield}
        accentClass="text-success"
        items={blueprint.success_criteria.deliverables}
        editable={editable}
        placeholder="Add concrete deliverable..."
        bullet="✓"
        onChangeItems={(next) =>
          patch({ ...blueprint, success_criteria: { ...blueprint.success_criteria, deliverables: next } })
        }
      />

      <EditableStringListCard
        title="Quality Indicators"
        icon={Target}
        accentClass="text-info"
        items={blueprint.success_criteria.quality_indicators}
        editable={editable}
        placeholder="Add measurable quality indicator..."
        bullet="◆"
        onChangeItems={(next) =>
          patch({ ...blueprint, success_criteria: { ...blueprint.success_criteria, quality_indicators: next } })
        }
      />

      <div className="space-y-2">
        <EditableStringListCard
          title="Completion Checklist"
          icon={ListChecks}
          accentClass="text-orange"
          items={blueprint.success_criteria.completion_checklist}
          editable={editable}
          placeholder="Add checklist gate before completion..."
          bullet="☐"
          onChangeItems={(next) =>
            patch({ ...blueprint, success_criteria: { ...blueprint.success_criteria, completion_checklist: next } })
          }
        />
        {onApplyChecklistAsDod && blueprint.success_criteria.completion_checklist.length > 0 && (
          <button
            type="button"
            onClick={() => onApplyChecklistAsDod(blueprint.success_criteria.completion_checklist.join('; '))}
            className="inline-flex items-center gap-1 text-xs text-orange hover:underline px-1"
          >
            <Edit3 size={12} /> Copy checklist to Definition of Done
          </button>
        )}
      </div>

      {/* Risks & Resources */}
      <EditableStringListCard
        title="Risk Factors"
        icon={AlertTriangle}
        accentClass="text-warning"
        items={blueprint.risk_factors}
        editable={editable}
        placeholder="Add delivery risk or blocker..."
        bullet="⚠"
        onChangeItems={(next) => patch({ ...blueprint, risk_factors: next })}
      />

      <EditableStringListCard
        title="Recommended Resources"
        icon={BookOpen}
        accentClass="text-info"
        items={blueprint.resources}
        editable={editable}
        placeholder="Add reference guide, doc, or tool..."
        bullet="→"
        onChangeItems={(next) => patch({ ...blueprint, resources: next })}
      />
    </div>
  );
}
