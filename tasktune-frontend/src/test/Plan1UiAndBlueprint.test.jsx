import { useState } from 'react';
import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, useTheme, THEME_COLLECTIONS } from '../contexts/ThemeContext';
import { buildReportChartSets, formatShortLabel, toRadarData } from '../components/charts/ThemedCharts';
import ScoreInput from '../components/ui/ScoreInput';
import TaskAiBlueprintEditor from '../components/ai/TaskAiBlueprintEditor';

function ThemeProbe() {
  const { theme, setTheme, language, setLanguage, dir, t } = useTheme();
  return (
    <div>
      <span data-testid="theme">{theme}</span>
      <span data-testid="lang">{language}</span>
      <span data-testid="dir">{dir}</span>
      <span data-testid="nav-label">{t('Knowledge Base')}</span>
      <button type="button" onClick={() => setTheme('ocean')}>Ocean</button>
      <button type="button" onClick={() => setTheme('light')}>Light</button>
      <button type="button" onClick={() => setLanguage('ar')}>Arabic</button>
      <button type="button" onClick={() => setLanguage('en')}>English</button>
    </div>
  );
}

function BlueprintHarness({ onChangeSnapshot }) {
  const [bp, setBp] = useState({
    guidance_text: 'Initial guidance',
    estimated_time: '3 hours',
    definition_of_done: 'Initial DoD',
    suggested_subtasks: ['Draft spec'],
    success_criteria: { deliverables: ['API'], quality_indicators: [], completion_checklist: [] },
  });

  return (
    <TaskAiBlueprintEditor
      data={bp}
      editable
      onChange={(next) => {
        setBp(next);
        onChangeSnapshot(next);
      }}
    />
  );
}

describe('Plan 1 Theme, RTL/LTR, Charts, ScoreInput & Editable Blueprint', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('dir');
  });

  it('switches across all 7 curated theme collections and mirrors RTL/LTR with language', async () => {
    expect(THEME_COLLECTIONS.map((c) => c.id)).toEqual([
      'midnight', 'graphite', 'light', 'ocean', 'forest', 'sunset', 'high-contrast',
    ]);

    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    expect(document.documentElement.getAttribute('dir')).toBe('ltr');
    await user.click(screen.getByText('Ocean'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('ocean');

    await user.click(screen.getByText('Arabic'));
    expect(screen.getByTestId('dir').textContent).toBe('rtl');
    expect(document.documentElement.getAttribute('dir')).toBe('rtl');
    expect(screen.getByTestId('nav-label').textContent).toBe('قاعدة المعرفة');

    await user.click(screen.getByText('English'));
    expect(document.documentElement.getAttribute('dir')).toBe('ltr');
  });

  it('keeps Ahmed visible on short axis labels and normalizes Performance Radar 0-100 without fake 100%', () => {
    expect(formatShortLabel('Ahmed Hassan')).toBe('Ahmed H.');

    const radar = toRadarData([
      { employee_name: 'Ahmed Hassan', total_tasks: 2, completed_tasks: 1, on_time_tasks: 1, avg_completion: 80 },
      { employee_name: 'Mona Saeed', total_tasks: 2, completed_tasks: 0, on_time_tasks: 2, avg_completion: 0 },
    ]);

    expect(radar[0].name).toBe('Ahmed H.');
    expect(radar[0].completion).toBe(80);
    expect(radar[0].onTime).toBe(50);
    // Unstarted 0% completion must NEVER show fake 100% On-Time!
    expect(radar[1].onTime).toBe(0);

    const sets = buildReportChartSets({
      employees_summary: [
        { employee_name: 'Ahmed Hassan', total_tasks: 3, completed_tasks: 2, on_time_tasks: 2, late_tasks: 0, avg_completion: 80 },
      ],
    });
    expect(sets.barData[0].dept).toBe('Ahmed H.');
    expect(sets.barData[0].fullName).toBe('Ahmed Hassan');
  });

  it('updates ScoreInput via stepper/preset and allows full editing inside TaskAiBlueprintEditor', async () => {
    const user = userEvent.setup();
    let latestScore = 60;
    const handleScore = (val) => { latestScore = val; };

    const { rerender } = render(
      <ScoreInput id="quality-score" label="Quality" value={latestScore} onChange={handleScore} />,
    );
    await user.click(screen.getByRole('button', { name: '90' }));
    expect(latestScore).toBe(90);

    rerender(<ScoreInput id="quality-score" label="Quality" value={latestScore} onChange={handleScore} />);
    await user.click(screen.getByRole('button', { name: /Increase Quality/i }));
    expect(latestScore).toBe(95);

    let updatedBlueprint = null;
    render(<BlueprintHarness onChangeSnapshot={(next) => { updatedBlueprint = next; }} />);

    const guidInput = screen.getByDisplayValue('Initial guidance');
    await user.clear(guidInput);
    await user.type(guidInput, 'Refined guidance');
    expect(updatedBlueprint.guidance_text).toBe('Refined guidance');
  });
});
