'use strict';

// Tiny HTML renderer for the browser view of a paste. Everything user
// supplied is escaped — pastes are untrusted text, and the page must never
// let a paste break out of its <pre> block.

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatExpiry(paste) {
  if (paste.expiresAt === null) return 'never';
  return new Date(paste.expiresAt).toISOString();
}

function renderPastePage(paste, baseUrl) {
  const title = escapeHtml(paste.title || 'Untitled paste');
  const body = escapeHtml(paste.body);
  const meta = [
    `Language: ${escapeHtml(paste.language)}`,
    `Created: ${new Date(paste.createdAt).toISOString()}`,
    `Expires: ${formatExpiry(paste)}`,
    `Views: ${paste.views}`,
    paste.burnAfterRead ? 'Burn after read: yes — this paste is now deleted' : 'Burn after read: no',
  ].map((line) => `<li>${line}</li>`).join('\n      ');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — PasteLite</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 900px; margin: 2rem auto; padding: 0 1rem; color: #1a1a1a; }
  pre { background: #f4f4f4; padding: 1rem; overflow-x: auto; white-space: pre-wrap; word-break: break-word; border-radius: 6px; }
  ul { color: #555; font-size: 0.9rem; }
  a { color: #2563eb; }
</style>
</head>
<body>
<h1>${title}</h1>
<ul>
      ${meta}
    </ul>
<pre>${body}</pre>
<p><a href="${baseUrl}/${paste.id}/raw">Raw text</a> · <a href="${baseUrl}/api/pastes/${paste.id}">JSON</a></p>
</body>
</html>
`;
}

function renderIndexPage(stats) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PasteLite</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 900px; margin: 2rem auto; padding: 0 1rem; color: #1a1a1a; }
  pre { background: #f4f4f4; padding: 1rem; overflow-x: auto; border-radius: 6px; }
  code { background: #f4f4f4; padding: 0.1rem 0.3rem; border-radius: 3px; }
</style>
</head>
<body>
<h1>PasteLite</h1>
<p>A self-hosted pastebin. ${stats.total} pastes stored, ${stats.public} public.</p>
<h2>Create a paste</h2>
<pre>curl -X POST localhost:8420/api/pastes -H 'Content-Type: application/json' \\
  -d '{"body": "hello, world", "title": "greeting", "ttl": "1d"}'</pre>
<p>List public pastes at <code>/api/pastes</code>, stats at <code>/api/stats</code>, raw text at <code>/:id/raw</code>.</p>
</body>
</html>
`;
}

module.exports = { escapeHtml, renderPastePage, renderIndexPage };
