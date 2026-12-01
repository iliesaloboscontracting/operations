// Characters that never belong in text a person types or a file name a scan sends (security review CE-001 / HO-003,
// Ilies approved 1 Dec 2026): C0 controls (tab, newline and carriage return are left to each caller), DEL and the C1
// controls, and every invisible "format" (\p{Cf} - zero-width spaces, the bidi overrides U+202A-202E and isolates
// U+2066-2069, U+2060-2064, the soft hyphen, Unicode tag characters), private-use (\p{Co}) and unassigned (\p{Cn})
// code point. No imports - shared by the calendar events' rules and the hand-over folder rules.

// Typed text (calendar event title / address / note / reason): as above, but the zero-width joiner U+200D is allowed
// so ordinary emoji sequences (👷\u200D♂️) still work; U+FE0F (the emoji presentation selector) is not a format character.
export const UNSAFE_TEXT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]|(?!\u200D)[\p{Cf}\p{Co}\p{Cn}]/u;

// Names from the laptop's scan (folder and file names): nothing invisible at all, the joiner included.
export const UNSAFE_NAME = /[\u0000-\u001F\u007F-\u009F\p{Cf}\p{Co}\p{Cn}]/u;
