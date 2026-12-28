import { describe, expect, test } from 'bun:test';
import { shellQuote } from './frontend-command';

describe('shellQuote', () => {
  test('quotes empty and ordinary arguments', () => {
    expect(shellQuote('')).toBe("''");
    expect(shellQuote('content-type: application/json')).toBe("'content-type: application/json'");
  });

  test('escapes every apostrophe in a JSON payload', () => {
    const payload = JSON.stringify({ values: { name: "O'Brien's" } });
    expect(shellQuote(payload)).toBe("'{\"values\":{\"name\":\"O'\\''Brien'\\''s\"}}'");
  });

  test('keeps shell metacharacters and newlines inside literal quotes', () => {
    const value = '$(command); `command` "$HOME" \\ path\nnext line';
    expect(shellQuote(value)).toBe(`'${value}'`);
  });
});
