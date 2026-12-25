const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const GEMINI_MODEL = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();

const COMMAND_PROMPT = `
Eres un traductor de comandos para un bot de enfermería en WhatsApp.
Devuelve ÚNICAMENTE un JSON válido (sin markdown, sin explicaciones).
Formatos posibles:
- {"command":"mezcla","args":"500 9 5 10"}
- {"command":"goteo","args":"..."}
- {"command":"none"}
Si el mensaje no corresponde a un comando claro, devuelve {"command":"none"}.
`.trim();

const ASSIST_PROMPT = `
Responde de forma breve, clara y educativa para apoyo académico en enfermería.
No inventes dosis ni protocolos clínicos específicos; si falta contexto, pide el dato faltante.
`.trim();

function buildGeminiEndpoint() {
  const base = 'https://generativelanguage.googleapis.com/v1beta/models/';
  const model = encodeURIComponent(GEMINI_MODEL || 'gemini-2.5-flash');
  const key = encodeURIComponent(GEMINI_API_KEY);
  return `${base}${model}:generateContent?key=${key}`;
}

async function callGemini({ systemPrompt, userText, maxOutputTokens = 180, temperature = 0.2 }) {
  if (!GEMINI_API_KEY) {
    throw new Error('Falta GEMINI_API_KEY en el entorno.');
  }

  const endpoint = buildGeminiEndpoint();
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemPrompt }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: userText }],
        },
      ],
      generationConfig: {
        maxOutputTokens,
        temperature,
      },
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const apiMsg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Gemini ${res.status}: ${apiMsg}`);
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => p?.text || '').join('').trim();
}

function parseLocalCommand(text = '') {
  const clean = String(text).trim();
  if (!clean) return null;

  const mezclaMatch = clean.match(/mezcl\w*\s+(\d+)\s*(?:al|a)\s*(\d+)\s*(?:con|y)?\s*(\d+)\s*(?:y|,|\s)+(\d+)/i);
  if (mezclaMatch) {
    return {
      command: 'mezcla',
      args: `${mezclaMatch[1]} ${mezclaMatch[2]} ${mezclaMatch[3]} ${mezclaMatch[4]}`,
    };
  }

  return null;
}

async function translateToCommand(text = '') {
  const local = parseLocalCommand(text);
  if (local) return local;

  if (!GEMINI_API_KEY) {
    return { command: 'none' };
  }

  try {
    const raw = await callGemini({
      systemPrompt: COMMAND_PROMPT,
      userText: text,
      maxOutputTokens: 90,
      temperature: 0,
    });
    const cleaned = raw.replace(/```json|```/gi, '').trim();
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed.command === 'string') {
      return {
        command: parsed.command,
        args: typeof parsed.args === 'string' ? parsed.args : '',
      };
    }
  } catch (err) {
    console.warn(`[aiTranslator] Error: ${err.message}`);
  }

  return { command: 'none' };
}

async function translateToNursingCommand(text = '') {
  const result = await translateToCommand(text);
  if (!result || result.command === 'none') return '';
  return result.args ? `${result.command} ${result.args}` : result.command;
}

async function assistNursingQuery(text = '') {
  if (!GEMINI_API_KEY) {
    return 'Configura GEMINI_API_KEY en Render para habilitar respuestas de apoyo.';
  }

  try {
    return await callGemini({
      systemPrompt: ASSIST_PROMPT,
      userText: text,
      maxOutputTokens: 220,
      temperature: 0.3,
    });
  } catch (err) {
    console.warn(`[aiTranslator] Error: ${err.message}`);
    return 'No pude consultar el asistente en este momento.';
  }
}

module.exports = {
  parseLocalCommand,
  translateToCommand,
  translateToNursingCommand,
  assistNursingQuery,
};
