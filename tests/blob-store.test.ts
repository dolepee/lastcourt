import { describe, expect, it } from 'vitest';
import { strongEtag } from '@/lib/server/blob-store';

describe('strongEtag', () => {
  it('strips the weak prefix returned for content-encoded Vercel Blob documents', () => {
    expect(strongEtag('W/"40458b684acc1f9dc671063d222bc726"')).toBe('"40458b684acc1f9dc671063d222bc726"');
  });

  it('keeps strong ETags unchanged and handles missing values', () => {
    expect(strongEtag('"40458b684acc1f9dc671063d222bc726"')).toBe('"40458b684acc1f9dc671063d222bc726"');
    expect(strongEtag(null)).toBeNull();
    expect(strongEtag(undefined)).toBeNull();
    expect(strongEtag('')).toBeNull();
  });
});
