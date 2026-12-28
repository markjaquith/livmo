/** Quote a single argument for POSIX-compatible shells, including zsh. */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}
