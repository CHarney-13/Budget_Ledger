const fs = require('fs');
const path = require('path');

// Docker Model Runner exposes an OpenAI-compatible API on the host when TCP access is enabled
// (Docker Desktop: Settings > AI > Enable host-side TCP support, default port 12434).
const DEFAULT_BASE_URL = 'http://localhost:12434/engines/v1';
const DEFAULT_MODEL = 'hf.co/ggml-org/SmolLM3-3B-GGUF';
const REQUEST_TIMEOUT_MS = 120000;
const MAX_INVOICE_CHARS = 6000;

const baseUrl = () => (process.env.MODEL_RUNNER_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
const modelName = () => process.env.MODEL_RUNNER_MODEL || DEFAULT_MODEL;

async function request(endpoint, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeout || REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${baseUrl()}${endpoint}`, { ...options, signal: controller.signal });
    if (!res.ok) throw new Error(`Model Runner responded ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function getStatus() {
  try {
    const models = await request('/models', { timeout: 4000 });
    const model = modelName();
    // Runner lowercases Hugging Face ids and may append a tag such as ":latest"
    const wanted = model.toLowerCase();
    const modelPulled = (models.data || []).some((m) => {
      const id = String(m.id).toLowerCase();
      return id === wanted || id.startsWith(`${wanted}:`);
    });
    return { available: true, model, modelPulled, baseUrl: baseUrl() };
  } catch (err) {
    return { available: false, model: modelName(), modelPulled: false, baseUrl: baseUrl(), error: err.message };
  }
}

async function chat(messages, { temperature = 0.2, maxTokens = 700 } = {}) {
  const body = await request('/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: modelName(), messages, temperature, max_tokens: maxTokens })
  });
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('Empty response from model');
  // Reasoning models (e.g. SmolLM3) may emit <think>...</think> before the answer.
  return content.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

// summary: { today, currency, months: [{ month, income, outgoings: [{date,label,amount,frequency}], savingsGoal }] }
async function adviseOnSpending(summary) {
  const system = 'You are a concise personal finance assistant inside a local budgeting app. '
    + 'Use only the data provided. List upcoming payments in date order, flag months where outgoings plus the '
    + 'savings goal exceed income, and give at most three practical tips. Use plain text, under 200 words.';
  return chat([
    { role: 'system', content: system },
    { role: 'user', content: `Today is ${summary.today}. Currency: ${summary.currency}.\n${JSON.stringify(summary.months)}` }
  ], { maxTokens: 600 });
}

async function extractText(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.pdf') {
    const pdfParse = require('pdf-parse');
    const parsed = await pdfParse(fs.readFileSync(filePath));
    return parsed.text || '';
  }
  if (['.txt', '.csv', '.json', '.md', '.eml'].includes(ext)) {
    return fs.readFileSync(filePath, 'utf8');
  }
  throw new Error('Unsupported file type. Upload a PDF or text invoice.');
}

function parseJsonObject(text) {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('Model did not return JSON');
  return JSON.parse(match[0]);
}

function validIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value ? null : value;
}

// Turns raw model output into a safe ledger entry; throws if no usable amount is present.
function normaliseInvoice(raw, fallbackDate) {
  const amount = Math.round(Number(String(raw.total ?? raw.amount ?? '').replace(/[^0-9.\-]/g, '')) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Could not find an invoice total');
  const vendor = String(raw.vendor || raw.supplier || '').trim().slice(0, 80) || 'Invoice';
  const date = validIsoDate(raw.dueDate) || validIsoDate(raw.invoiceDate) || fallbackDate;
  return { label: vendor, amount, date, frequency: 'once' };
}

async function parseInvoiceFile(filePath, today) {
  const text = (await extractText(filePath)).trim().slice(0, MAX_INVOICE_CHARS);
  if (!text) throw new Error('No readable text found in the invoice (scanned images are not supported)');

  const reply = await chat([
    {
      role: 'system',
      content: 'Extract invoice data. Reply with only a JSON object: '
        + '{"vendor": string, "total": number, "invoiceDate": "YYYY-MM-DD" or null, "dueDate": "YYYY-MM-DD" or null}. '
        + 'total is the final amount payable as a plain number.'
    },
    { role: 'user', content: text }
  ], { temperature: 0, maxTokens: 300 });

  return normaliseInvoice(parseJsonObject(reply), today);
}

module.exports = { getStatus, adviseOnSpending, parseInvoiceFile, normaliseInvoice };
