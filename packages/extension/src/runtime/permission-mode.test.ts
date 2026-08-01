import { describe, expect, it } from 'vitest';

import { canEnableMode, PERSISTABLE_MODES, REQUIRES_CHECKPOINT } from './permission-mode.js';

describe('canEnableMode', () => {
  it('allows read-only modes with no restore point', () => {
    expect(canEnableMode('plan', { hasRestorePoint: false }).allowed).toBe(true);
  });

  it('allows manual with no restore point, because every edit is reviewed', () => {
    expect(canEnableMode('manual', { hasRestorePoint: false }).allowed).toBe(true);
  });

  it('refuses an unreviewed-write mode with no restore point, and says why', () => {
    const verdict = canEnableMode('acceptEdits', { hasRestorePoint: false });

    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toContain('restore point');
  });

  it('allows an unreviewed-write mode once a restore point exists', () => {
    expect(canEnableMode('acceptEdits', { hasRestorePoint: true }).allowed).toBe(true);
  });

  it('refuses bypassPermissions without a restore point like any other write mode', () => {
    expect(canEnableMode('bypassPermissions', { hasRestorePoint: false }).allowed).toBe(false);
  });
});

describe('mode policy tables', () => {
  it('never lets a strong mode persist as a workspace default', () => {
    for (const mode of ['auto', 'dontAsk', 'bypassPermissions'] as const) {
      expect(PERSISTABLE_MODES.has(mode)).toBe(false);
    }
  });

  it('lets the three everyday modes persist', () => {
    for (const mode of ['plan', 'manual', 'acceptEdits'] as const) {
      expect(PERSISTABLE_MODES.has(mode)).toBe(true);
    }
  });

  it('requires a checkpoint for every mode that writes without review', () => {
    for (const mode of ['acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'] as const) {
      expect(REQUIRES_CHECKPOINT.has(mode)).toBe(true);
    }
  });

  it('exempts the modes that cannot write unreviewed', () => {
    expect(REQUIRES_CHECKPOINT.has('manual')).toBe(false);
    expect(REQUIRES_CHECKPOINT.has('plan')).toBe(false);
  });
});
