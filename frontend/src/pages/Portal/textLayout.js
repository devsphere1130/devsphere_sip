// Turns pdf.js text items into lines. Pure: no pdf.js import, so it can be unit tested.
//
// Items are grouped into lines by their rounded y-position (top of the page first) and ordered left to right.
// With a cellGap, words further apart than that (table cells, side-by-side columns) are separated by a tab so a
// label and its value are not run together with the next column. Without one, they are joined by a space.
export function textLines(items, cellGap = Infinity) {
  const positions = new Map();
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [, , , , x, y] = item.transform;
    const line = Math.round(y / 4) * 4;
    if (!positions.has(line)) positions.set(line, []);
    positions.get(line).push([x, item.str, x + (item.width || 0)]);
  }
  return [...positions].sort(([a], [b]) => b - a).map(([, parts]) => {
    parts.sort(([a], [b]) => a - b);
    let text = '';
    let end = null;
    for (const [x, value, right] of parts) {
      text += end === null ? value : (x - end > cellGap ? '\t' : ' ') + value;
      end = right;
    }
    return text;
  }).join('\n');
}

// A page counts as having its own text when it has at least 24 letters or digits.
export const hasReadableText = (text) => text.replace(/[^\p{L}\p{N}]/gu, '').length >= 24;
