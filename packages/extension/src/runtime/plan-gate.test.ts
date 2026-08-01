import { describe, expect, it } from 'vitest';

import { PlanGate } from './plan-gate.js';

describe('PlanGate', () => {
  it('parks a task until someone rules on it', async () => {
    const gate = new PlanGate();
    let settled = false;

    const verdict = gate.request('task_1', 'do the thing').then((value) => {
      settled = true;
      return value;
    });

    expect(settled).toBe(false);
    expect(gate.pending()).toEqual([{ taskId: 'task_1', plan: 'do the thing' }]);

    gate.confirm('task_1');
    expect(await verdict).toBe('confirmed');
  });

  it('reports cancellation distinctly from confirmation', async () => {
    const gate = new PlanGate();

    const verdict = gate.request('task_1', 'plan');
    gate.cancel('task_1');

    expect(await verdict).toBe('cancelled');
  });

  it('clears the pending set once ruled on', async () => {
    const gate = new PlanGate();

    const verdict = gate.request('task_1', 'plan');
    gate.confirm('task_1');
    await verdict;

    expect(gate.pending()).toEqual([]);
  });

  it('cancels a superseded plan rather than leaving both outstanding', async () => {
    const gate = new PlanGate();

    const first = gate.request('task_1', 'old plan');
    const second = gate.request('task_1', 'new plan');

    // Confirming now must apply to the plan actually on screen.
    expect(await first).toBe('cancelled');
    gate.confirm('task_1');
    expect(await second).toBe('confirmed');
  });

  it('keeps separate tasks independent', async () => {
    const gate = new PlanGate();

    const a = gate.request('task_1', 'a');
    const b = gate.request('task_2', 'b');
    gate.cancel('task_1');

    expect(await a).toBe('cancelled');
    expect(gate.pending()).toEqual([{ taskId: 'task_2', plan: 'b' }]);
    gate.confirm('task_2');
    expect(await b).toBe('confirmed');
  });

  it('notifies listeners as the pending set changes', () => {
    const gate = new PlanGate();
    const seen: number[] = [];
    gate.onDidChange((plans) => {
      seen.push(plans.length);
    });

    void gate.request('task_1', 'plan');
    gate.confirm('task_1');

    expect(seen).toEqual([1, 0]);
  });

  it('stops notifying once a listener is disposed', () => {
    const gate = new PlanGate();
    const seen: number[] = [];
    const subscription = gate.onDidChange((plans) => {
      seen.push(plans.length);
    });

    subscription.dispose();
    void gate.request('task_1', 'plan');

    expect(seen).toEqual([]);
  });

  it('ignores a verdict for a task it is not holding', () => {
    const gate = new PlanGate();

    expect(() => {
      gate.confirm('never-seen');
    }).not.toThrow();
  });

  it('cancels everything outstanding on dispose, leaving nothing hanging', async () => {
    const gate = new PlanGate();
    const a = gate.request('task_1', 'a');
    const b = gate.request('task_2', 'b');

    gate.dispose();

    expect(await a).toBe('cancelled');
    expect(await b).toBe('cancelled');
  });
});
