// Flat, shields-style SVG badge generation. No external dependency.

// Approximate per-character width for the badge's default font size (11px).
function textWidth(text) {
  let w = 0;
  for (const ch of text) {
    if (/[iIl.,:;'|!]/.test(ch)) w += 3;
    else if (/[A-Z0-9mwMW]/.test(ch)) w += 8;
    else w += 6.5;
  }
  return Math.ceil(w);
}

function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Build a flat badge SVG with a grey label and a coloured message.
 * @param {string} label
 * @param {string} message
 * @param {string} [color] - message background colour
 * @returns {string}
 */
export function makeBadge(label, message, color = '#30a14e') {
  const padding = 10;
  const labelText = String(label);
  const messageText = String(message);
  const labelWidth = textWidth(labelText) + padding * 2;
  const messageWidth = textWidth(messageText) + padding * 2;
  const totalWidth = labelWidth + messageWidth;
  const height = 20;
  const labelMid = labelWidth / 2;
  const messageMid = labelWidth + messageWidth / 2;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${height}" role="img" aria-label="${escapeXml(labelText)}: ${escapeXml(messageText)}">
  <title>${escapeXml(labelText)}: ${escapeXml(messageText)}</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#bbb" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".1"/>
  </linearGradient>
  <clipPath id="r"><rect width="${totalWidth}" height="${height}" rx="3" fill="#fff"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="${labelWidth}" height="${height}" fill="#555"/>
    <rect x="${labelWidth}" width="${messageWidth}" height="${height}" fill="${color}"/>
    <rect width="${totalWidth}" height="${height}" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${labelMid}" y="15" fill="#010101" fill-opacity=".3">${escapeXml(labelText)}</text>
    <text x="${labelMid}" y="14">${escapeXml(labelText)}</text>
    <text x="${messageMid}" y="15" fill="#010101" fill-opacity=".3">${escapeXml(messageText)}</text>
    <text x="${messageMid}" y="14">${escapeXml(messageText)}</text>
  </g>
</svg>`;
}
