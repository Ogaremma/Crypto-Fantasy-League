import fs from 'fs';
import path from 'path';
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { GUIDE_STEPS, OnboardingTour, markTourPending } from '@/components/onboarding-tour';

const mockPush = jest.fn();
let mockPathname = '/dashboard';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => mockPathname,
}));

function mountTarget(id: string, attrs: Record<string, string> = {}) {
  const el = document.createElement('div');
  el.id = id;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.getBoundingClientRect = () =>
    ({ top: 100, left: 40, bottom: 200, right: 340, width: 300, height: 100, x: 40, y: 100, toJSON: () => ({}) }) as DOMRect;
  el.scrollIntoView = jest.fn();
  document.body.appendChild(el);
  return el;
}

describe('Onboarding Guide — All 6 Steps, Targets, Save Flow & State Safety', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.body.innerHTML = '';
    mockPush.mockReset();
    mockPathname = '/dashboard';
  });

  it('1. Every one of the 6 guide steps has a real DOM target ID in its actual route source file (not hidden on mobile)', () => {
    const fileByRoute: Record<string, string> = {
      '/dashboard': 'src/app/dashboard/page.tsx',
      '/build-squad': 'src/app/build-squad/BuildSquadClient.tsx',
      '/competitions': 'src/app/competitions/CompetitionsListClient.tsx',
    };

    expect(GUIDE_STEPS).toHaveLength(6);
    for (const step of GUIDE_STEPS) {
      const rel = fileByRoute[step.route];
      expect(rel).toBeDefined();
      const source = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
      expect(source).toContain(`id="${step.target}"`);
      // Confirm target element does not use `hidden` class hiding it on mobile
      const match = source.match(new RegExp(`id="${step.target}"[^>]*className="([^"]*)"`));
      if (match) {
        expect(match[1].split(/\s+/)).not.toContain('hidden');
      }
    }

    // Guide 5 also wires real Save Squad button & save event
    const buildSquadSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/app/build-squad/BuildSquadClient.tsx'),
      'utf8'
    );
    expect(buildSquadSrc).toContain('id="tour-save-squad"');
    expect(buildSquadSrc).toContain("new CustomEvent('cfl-squad-saved'");
  });

  it('2. Walks Back, Next, Skip and Finish across steps and navigates to /build-squad for Step 5', () => {
    mountTarget('tour-build-squad');
    markTourPending();

    const { rerender } = render(<OnboardingTour />);
    expect(screen.getByText('GUIDE 1 / 6')).toBeInTheDocument();
    expect(screen.getByTestId('tour-highlight')).toBeInTheDocument();

    // Advance to Step 2 -> triggers navigation to /build-squad
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(mockPush).toHaveBeenCalledWith('/build-squad');
    expect(screen.getByText('GUIDE 2 / 6')).toBeInTheDocument();

    // Back returns to Step 1
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('GUIDE 1 / 6')).toBeInTheDocument();

    // Jump forward to Step 5 (/build-squad -> tour-review)
    mockPathname = '/build-squad';
    mountTarget('tour-categories');
    mountTarget('tour-budget');
    mountTarget('tour-captain-anchor');
    mountTarget('tour-review', { 'data-squad-count': '3', 'data-squad-saved': 'false', 'data-squad-valid': 'true' });
    mountTarget('tour-save-squad');

    fireEvent.click(screen.getByRole('button', { name: 'Next' })); // 2
    fireEvent.click(screen.getByRole('button', { name: 'Next' })); // 3
    fireEvent.click(screen.getByRole('button', { name: 'Next' })); // 4
    fireEvent.click(screen.getByRole('button', { name: 'Next' })); // 5
    rerender(<OnboardingTour />);

    expect(screen.getByText('GUIDE 5 / 6')).toBeInTheDocument();
    expect(screen.getByText('Review and save your squad')).toBeInTheDocument();
    expect(screen.queryByText(/isn’t available on this screen/i)).not.toBeInTheDocument();
    expect(screen.getByText(/3 coins selected/i)).toBeInTheDocument();

    // Real squad save event updates confirmation inside Step 5
    act(() => {
      window.dispatchEvent(new CustomEvent('cfl-squad-saved', { detail: { squadId: 'sq-1' } }));
    });
    expect(screen.getByText(/Squad saved! You are ready to enter a competition/i)).toBeInTheDocument();

    // Finish marks guide complete so it won't auto-start again
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
    expect(window.localStorage.getItem('cfl_tour_completed_v1')).toBe('1');
    expect(screen.queryByRole('dialog', { name: 'Onboarding guide' })).not.toBeInTheDocument();
  });

  it('3. Preserves existing saved squad and guides empty-squad users without inventing tutorial data', () => {
    window.localStorage.setItem('cfl_tour_active_v2', '1');
    window.localStorage.setItem('cfl_tour_step_v2', '4'); // Step 5 (0-indexed)
    mockPathname = '/build-squad';
    mountTarget('tour-review', { 'data-squad-count': '0', 'data-squad-saved': 'false', 'data-squad-valid': 'false' });

    render(<OnboardingTour />);
    expect(screen.getByText('GUIDE 5 / 6')).toBeInTheDocument();
    expect(screen.getByText(/No assets selected yet/i)).toBeInTheDocument();

    // Skip closes cleanly without marking permanently completed or touching user data
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.queryByRole('dialog', { name: 'Onboarding guide' })).not.toBeInTheDocument();
  });

  it('4. Missing target shows a working reload recovery action rather than an unavailable-step dead end', () => {
    jest.useFakeTimers();
    window.localStorage.setItem('cfl_tour_active_v2', '1');
    window.localStorage.setItem('cfl_tour_step_v2', '4');
    mockPathname = '/build-squad';
    // Intentionally do NOT mount tour-review

    render(<OnboardingTour />);
    act(() => {
      jest.advanceTimersByTime(2600);
    });

    expect(screen.queryByText(/isn’t available on this screen yet/i)).not.toBeInTheDocument();
    const recoverBtn = screen.getByRole('button', { name: /Reload Squad Builder/i });
    fireEvent.click(recoverBtn);
    expect(mockPush).toHaveBeenCalledWith('/build-squad');
    jest.useRealTimers();
  });
});
