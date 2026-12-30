/** Shared names must retain an unambiguous first/last split for database transfers. */
export function characterName(firstInput: string, lastInput: string): string {
  const first = firstInput.trim(), last = lastInput.trim().replace(/\s+/g, ' ');
  if (!first || !last) throw new Error('First and last names are required.');
  if (/\s/.test(first)) throw new Error('First name cannot contain spaces.');
  for (const [label, value, limit] of [['First', first, 8], ['Last', last, 16]] as const) {
    if (value.length > limit || /[\x00-\x1f]/.test(value)) throw new Error(`${label} name must contain 1–${limit} characters.`);
  }
  return `${first} ${last}`;
}

export function requireCharacterName(input: string): string {
  const [first, ...last] = input.trim().replace(/\s+/g, ' ').split(' ');
  return characterName(first, last.join(' '));
}
