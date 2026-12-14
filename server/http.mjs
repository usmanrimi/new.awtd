export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders
    }
  });
}

export function errorResponse(message, status = 400, code = 'BAD_REQUEST', extra = {}) {
  return jsonResponse({ error: message, code, ...extra }, status);
}

export function csvResponse(filename, headers, rows) {
  const escapeCell = (val) => {
    const s = val == null ? '' : String(val);
    if (/[",\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const lines = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(','))
  ];
  return new Response(lines.join('\r\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store'
    }
  });
}

export async function readJsonBody(req, maxBytes = 15 * 1024 * 1024) {
  const raw = await req.text();
  if (raw.length > maxBytes) {
    const err = new Error('Request payload too large.');
    err.status = 413;
    throw err;
  }
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON request body.');
    err.status = 400;
    throw err;
  }
}

export function cleanText(value, maxLen = 5000) {
  return String(value == null ? '' : value).trim().slice(0, maxLen);
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

export function isValidUuid(val) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val || ''));
}

export function getDateRangeFilter(searchParams, column = 'created_at') {
  const clauses = [];
  const params = [];
  const range = searchParams.get('range');
  const from = searchParams.get('from');
  const to = searchParams.get('to');

  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) {
    params.push(`${from}T00:00:00Z`);
    clauses.push(`${column} >= $${params.length}::timestamptz`);
  } else if (range && ['7d', '30d', '90d', '365d'].includes(range)) {
    const days = parseInt(range, 10);
    params.push(days);
    clauses.push(`${column} >= NOW() - ($${params.length} || ' days')::interval`);
  }

  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
    params.push(`${to}T23:59:59.999Z`);
    clauses.push(`${column} <= $${params.length}::timestamptz`);
  }

  return { clauses, params };
}
