// One column only. Newlines and control characters are never valid in a name.
export function parseRoster(input: string, max: number): string[] {
  const rows = input.replace(/^\uFEFF/, '').replace(/(?:\r\n?|\n)$/, '').split(/\r\n?|\n/);
  if (!/^(?:fullname|"fullname")$/i.test(rows.shift()?.trim() ?? '')) {
    throw new Error('Start with a single column named fullName.');
  }
  if (!rows.length) throw new Error('Add at least one co-traveller.');
  if (rows.length > max) throw new Error(`This group can take up to ${max} additional travellers.`);
  return rows.map((row, i) => {
    const quoted = /^"((?:[^"]|"")*)"$/.exec(row);
    if (!quoted && /[",]/.test(row)) {
      throw new Error(`Row ${i + 2} must contain one name. Quote names containing commas.`);
    }
    const name = (quoted ? quoted[1].replace(/""/g, '"') : row).trim();
    if (/\p{Cc}|\uFFFD/u.test(row) || name.length < 2 || name.length > 100) {
      throw new Error(`Check row ${i + 2}. Use a name of 2–100 characters and UTF-8 encoding.`);
    }
    return name;
  });
}
