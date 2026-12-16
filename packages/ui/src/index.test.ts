import { describe, expect, it } from 'vitest';
import { funCodeThemeTokens } from './tokens';

describe('ui tokens', () => {
  it('matches FUN CODE palette', () => {
    expect(funCodeThemeTokens.colors.canvas).toBe('#F8F9FE');
    expect(funCodeThemeTokens.colors.primary).toBe('#6C5CE7');
    expect(funCodeThemeTokens.fonts.mono).toBe('JetBrains Mono');
  });
});
