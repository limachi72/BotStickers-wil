'use strict';

const GEMINI_API_KEY = String(process.env.GEMINI_API_KEY || '').trim();
const GEMINI_MODEL = String(process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();

const ALLOWED_PREFIXES = [
  '#dosis',
  '#mezcla',
  '#aligacion',
  '#microgotas',
  '#ugtt',
  '#goteo',
  '#signos',
  '#sv',
  '#imc',
  '#glasgow',
  '#enfermeria',
  '#menu-enfermeria',
];

const COMMAND_PROMPT = [
  'Eres un traductor estricto de consultas de enfermeria a comandos del bot.',
  'Devuelve UNICAMENTE UNA linea con el comando exacto, sin markdown, sin explicaciones y sin texto extra.',
  'Si no puedes mapearlo con seguridad a un comando, responde exactamente: NONE',
  '',
  'Reglas:',
  '- "mil" = 1000, "millon" / "millones" = 1000000.',
  '- Tipo A (mg -> ml): #dosis <indicada> <conc_frasco> <ml_frasco> mg <farmaco>',
  '- Tipo B (UI -> ml): #dosis <indicada_ui> <conc_frasco_ui> <ml_frasco> UI <farmaco>',
  '- Tipo C (mezcla dextrosa): #mezcla <vol_ml> <pct_deseado> <pct_menor> <pct_mayor>',
  '- Tipo D (microgotas): #microgotas <vol_ml> <horas>',
].join('\n');

const ASSIST_PROMPT = [
  'Eres un asistente de apoyo academico para enfermeria en WhatsApp.',
  'Responde en espanol, breve, claro y directo (maximo 5 lineas).',
  'Si faltan datos para un calculo (dosis, frasco, volumen, horas o porcentajes), indica exactamente que dato falta y da un ejemplo de comando (#dosis, #mezcla o #microgotas).',
  'No inventes prescripciones ni diagnosticos.',
].join('\n');

function normalizeNumberToken(raw, unitHint = '') {
  const clean = String(raw || '').trim().toLowerCase().replace(',', '.');
  const num = Number(clean);
  if (!Number.isFinite(num)) return null;
  const u = String(unitHint || '').toLowerCase();
  if (u === 'millon' || u === 'millones' || u === 'millón' || u === 'millones') return num * 1000000;
  if (u === 'mil') return num * 1000;
  return num;
}

function fastLocalTranslate(input) {
  const text = String(input || '').trim();
  const lower = text.toLowerCase();

  // Tipo D: microgotas / ugotas / microgotero
  if (/\b(micro|microgotas|ugotas|microgotero)\b/.test(lower)) {
    const volMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*ml/);
    const hrMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*(?:h|hr|hrs|hora|horas)\b/);
    if (volMatch && hrMatch) {
      return `#microgotas ${volMatch[1].replace(',', '.')} ${hrMatch[1].replace(',', '.')}`;
    }
  }

  // Tipo C: mezcla dextrosa / dx / "120 ml al 8%"
  if (
    (/\b(dx|dextrosa)\b/.test(lower) && /%/.test(lower)) ||
    /\d+(?:[.,]\d+)?\s*ml\s+al\s+\d+(?:[.,]\d+)?\s*%/.test(lower)
  ) {
    const volMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*ml/);
    const pctMatch = lower.match(/(?:al\s*)?(\d+(?:[.,]\d+)?)\s*%/);
    if (volMatch && pctMatch) {
      return `#mezcla ${volMatch[1].replace(',', '.')} ${pctMatch[1].replace(',', '.')} 5 10`;
    }
  }

  // Tipo B: UI / mil / millon
  if (/\b(ui|mil|mill[oó]n|millones|peni|proca|benza)\b/.test(lower)) {
    const indMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*(mil|mill[oó]n(?:es)?)?\s*ui/i);
    const ratioMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*(mil|mill[oó]n(?:es)?)?\s*(?:\/|en)\s*(\d+(?:[.,]\d+)?)/i);
    if (indMatch && ratioMatch) {
      const ind = normalizeNumberToken(indMatch[1], indMatch[2]);
      const conc = normalizeNumberToken(ratioMatch[1], ratioMatch[2]);
      const ml = Number(ratioMatch[3].replace(',', '.'));
      if (ind && conc && ml) {
        const drug = (lower.match(/\b(peni(?:\s+\w+)?|proca[ií]nica|benza)\b/i)?.[1] || 'UI')
          .replace(/\s+/g, '_');
        return `#dosis ${ind} ${conc} ${ml} UI ${drug}`;
      }
    }
  }

  // Tipo A: mg -> ml
  if (/\bmg\b/.test(lower)) {
    const indMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*mg/i);
    const ratioMatch = lower.match(/(?:frasco|ampolla|viene|en)\s*(\d+(?:[.,]\d+)?)\s*(?:\/|en)\s*(\d+(?:[.,]\d+)?)/i);
    if (indMatch && ratioMatch) {
      const ind = indMatch[1].replace(',', '.');
      const conc = ratioMatch[1].replace(',', '.');
      const ml = ratioMatch[2].replace(',', '.');
      const drug = (lower.match(/^([a-z0-9áéíóúñ]+)/i)?.[1] || 'farmaco');
      return `#dosis ${ind} ${conc} ${ml} mg ${drug}`;
    }
  }

  return null;
}

function sanitizeCommand(rawText) {
  if (!rawText) return null;
  let line = String(rawText)
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```/g, ''))
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);

  if (!line) return null;
  line = line.replace(/^`+|`+$/g, '').trim();
  if (/^none$/i.test(line)) return null;

  const lower = line.toLowerCase();
  const valid = ALLOWED_PREFIXES.some((p) => lower === p || lower.startsWith(`${p} `));
  return valid ? line : null;
}

function buildGeminiEndpoint() {
  const base = '[https://generativelanguage.googleapis.com/v1beta/models/](https://generativelanguage.googleapis.com/v1beta/models/)';
  const model = encodeURIComponent(GEMINI_MODEL);
  const key = encodeURIComponent(GEMINI_API_KEY);
  return `${base}${model}:generateContent?key=${key}`;
}

async function callGemini({ systemPrompt, userText, maxOutputTokens = 120, temperature = 0 }) {
  if (!GEMINI_API_KEY) {
    throw new Error('Falta GEMINI_API_KEY en el entorno.');
  }

  const endpoint = buildGeminiEndpoint();
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userText }] }],
      generationConfig: {
        temperature,
        maxOutputTokens,
      },
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const apiMsg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Gemini ${res.status}: ${apiMsg}`);
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => p?.text || '').join(' ').trim();
}

async function translateToNursingCommand(text) {
  const input = String(text || '').trim();
  if (!input) return null;

  const localCmd = fastLocalTranslate(input);
  if (localCmd) return localCmd;

  const rawOutput = await callGemini({
    systemPrompt: COMMAND_PROMPT,
    userText: input,
    maxOutputTokens: 80,
    temperature: 0,
  });

  return sanitizeCommand(rawOutput);
}

async function replyWithNursingAi(text) {
  const input = String(text || '').trim();
  if (!input) return null;

  const cmd = await translateToNursingCommand(input).catch(() => null);
  if (cmd) {
    return { kind: 'command', command: cmd };
  }

  const note = await callGemini({
    systemPrompt: ASSIST_PROMPT,
    userText: input,
    maxOutputTokens: 220,
    temperature: 0.2,
  });

  return { kind: 'note', text: note || 'Faltan datos para calcular. Ej: #mezcla 120 8 5 10' };
}

module.exports = {
  translateToNursingCommand,
  replyWithNursingAi,
};
