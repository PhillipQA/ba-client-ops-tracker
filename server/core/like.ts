// Search text for SQL LIKE / ILIKE: what the person typed is matched as plain text, so % and _ are not wildcards.

/** The text itself, with LIKE's special characters escaped (for an exact, case-insensitive ILIKE match). */
export const exactLike = (value: string) => value.replace(/[\\%_]/g, character => `\\${character}`)

/** A pattern that matches the text anywhere in the value. */
export const containsLike = (value: string) => `%${exactLike(value)}%`
