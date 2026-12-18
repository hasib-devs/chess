// Request-body composition for the invite form and the Quick Play picker.
// The UI owns presentation; this module owns exactly what gets POSTed, so the
// body shape (and guest/sign-in differences) is testable without a DOM.
import { describe, expect, it } from 'vitest';
import { buildCreateGameBody } from '../app/lib/create-game-request';

describe('buildCreateGameBody', () => {
  it('sends a preset key for a preset selection', () => {
    expect(buildCreateGameBody({ key: '10+0', signedIn: true })).toEqual({
      timeControl: '10+0',
      side: 'white',
    });
    expect(buildCreateGameBody({ key: 'unlimited', signedIn: true })).toEqual({
      timeControl: 'unlimited',
      side: 'white',
    });
  });

  it('passes the creator side when signed in', () => {
    expect(buildCreateGameBody({ key: '15+10', side: 'black', signedIn: true })).toEqual({
      timeControl: '15+10',
      side: 'black',
    });
    expect(buildCreateGameBody({ key: '5+0', side: 'random', signedIn: true })).toEqual({
      timeControl: '5+0',
      side: 'random',
    });
  });

  it('forces guests onto white whatever side was attempted', () => {
    expect(buildCreateGameBody({ key: '10+0', side: 'black', signedIn: false })).toEqual({
      timeControl: '10+0',
      side: 'white',
    });
    expect(buildCreateGameBody({ key: '10+0', signedIn: false })).toEqual({
      timeControl: '10+0',
      side: 'white',
    });
  });

  it('expands a valid custom control into baseMinutes/incrementSeconds', () => {
    expect(
      buildCreateGameBody({ key: 'custom', baseMinutes: 7, incrementSeconds: 5, signedIn: true }),
    ).toEqual({ timeControl: 'custom', baseMinutes: 7, incrementSeconds: 5, side: 'white' });
    expect(
      buildCreateGameBody({ key: 'custom', baseMinutes: 1, incrementSeconds: 0, signedIn: false }),
    ).toEqual({ timeControl: 'custom', baseMinutes: 1, incrementSeconds: 0, side: 'white' });
  });

  it('rejects an out-of-bounds or missing custom control with null', () => {
    expect(buildCreateGameBody({ key: 'custom', baseMinutes: 0, incrementSeconds: 0, signedIn: true })).toBeNull();
    expect(buildCreateGameBody({ key: 'custom', baseMinutes: 61, incrementSeconds: 0, signedIn: true })).toBeNull();
    expect(buildCreateGameBody({ key: 'custom', baseMinutes: 10, incrementSeconds: 61, signedIn: true })).toBeNull();
    expect(buildCreateGameBody({ key: 'custom', incrementSeconds: 0, signedIn: true })).toBeNull();
    expect(buildCreateGameBody({ key: 'custom', baseMinutes: 2.5, incrementSeconds: 0, signedIn: true })).toBeNull();
  });

  it('rejects an unknown key with null', () => {
    expect(buildCreateGameBody({ key: '10min', signedIn: true })).toBeNull();
    expect(buildCreateGameBody({ key: '', signedIn: true })).toBeNull();
  });
});

describe('quick-play eligibility stays in time-controls', () => {
  it('lists the timed presets only, never Unlimited', async () => {
    const { TIME_CONTROLS, isQuickPlayEligible } = await import('../app/lib/time-controls');
    expect(TIME_CONTROLS.filter((t) => isQuickPlayEligible(t.key)).map((t) => t.key)).toEqual([
      '1+0',
      '3+0',
      '5+0',
      '10+0',
      '15+10',
    ]);
  });
});