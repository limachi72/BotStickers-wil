'use strict';

const DISCLAIMER = '_Nota: Apoyo académico. Verifica siempre con guías clínicas, diluyente institucional y prescripción médica._';

const CASOS_VERIFICADOS = {
  dosis: [
    { match: '180|250|5', titulo: 'Amoxicilina (mg)', texto: '180 mg; frasco 250 mg / 5 mL -> (180 × 5) ÷ 250 = 900 ÷ 250 = 3.6 mL.' },
    { match: '300|600|4', titulo: 'Clindamicina (mg)', texto: '300 mg; frasco 600 mg / 4 mL -> (300 × 4) ÷ 600 = 1,200 ÷ 600 = 2 mL.' },
    { match: '320|100|5', titulo: 'Ibuprofeno (mg)', texto: '320 mg; frasco 100 mg / 5 mL -> (320 × 5) ÷ 100 = 1,600 ÷ 100 = 16 mL.' },
    { match: '140|250|5', titulo: 'Amoxicilina (mg)', texto: '140 mg; frasco 250 mg / 5 mL -> (140 × 5) ÷ 250 = 700 ÷ 250 = 2.8 mL.' },
    { match: '225|250|5', titulo: 'Cefadroxilo (mg)', texto: '225 mg; frasco 250 mg / 5 mL -> (225 × 5) ÷ 250 = 1,125 ÷ 250 = 4.5 mL.' },
    { match: '260000|400000|5', titulo: 'Penicilina procaínica (UI)', texto: '260,000 UI; frasco 400,000 UI en 5 mL -> (260,000 × 5) ÷ 400,000 = 3.25 mL.' },
    { match: '280000|400000|5', titulo: 'Penicilina procaínica (UI)', texto: '280,000 UI; frasco 400,000 UI en 5 mL -> (280,000 × 5) ÷ 400,000 = 3.5 mL.' },
    { match: '320000|400000|5', titulo: 'Penicilina procaínica (UI)', texto: '320,000 UI; frasco 400,000 UI en 5 mL -> (320,000 × 5) ÷ 400,000 = 4 mL.' },
    { match: '150000|600000|4', titulo: 'Penicilina benzatínica (UI)', texto: '150,000 UI; frasco 600,000 UI en 4 mL -> (150,000 × 4) ÷ 600,000 = 1 mL.' },
  ],
  mezcla: [
    '130 mL al 7% (5% y 10%): 3 partes de 5%, 2 partes de 10%, total 5 -> 26 mL/parte -> 78 mL al 5% + 52 mL al 10% = 130 mL.',
    '150 mL al 6% (5% y 10%): 4 partes de 5%, 1 parte de 10%, total 5 -> 30 mL/parte -> 120 mL al 5% + 30 mL al 10% = 150 mL.',
    '250 mL al 8% (5% y 10%): 2 partes de 5%, 3 partes de 10%, total 5 -> 50 mL/parte -> 100 mL al 5% + 150 mL al 10% = 250 mL.',
    '180 mL al 7% (5% y 10%): 3 partes de 5%, 2 partes de 10%, total 5 -> 36 mL/parte -> 108 mL al 5% + 72 mL al 10% = 180 mL.',
    '140 mL al 7% (5% y 10%): 3 partes de 5%, 2 partes de 10%, total 5 -> 28 mL/parte -> 84 mL al 5% + 56 mL al 10% = 140 mL.',
  ],
  microgotas: [
    '130 mL en 6 h -> 21.67 (redondeo: 22 microgotas/min)',
    '240 mL en 8 h -> 30 microgotas/min',
    '90 mL en 3 h -> 30 microgotas/min',
    '100 mL en 4 h -> 25 microgotas/min',
    '250 mL en 5 h -> 50 microgotas/min',
    '180 mL en 6 h -> 30 microgotas/min',
    '140 mL en 7 h -> 20 microgotas/min',
  ],
};

function fmtNum(n, maxDecimals = 2) {
  if (!Number.isFinite(n)) return '';
  const rounded = Number(n.toFixed(maxDecimals));
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function parseNumberLoose(raw) {
  if (raw === undefined || raw === null) return NaN;
  const cleaned = String(raw).trim().replace(/,/g, '');
  return Number(cleaned);
}

function getSignos(filtro = '') {
  const f = filtro.toLowerCase();

  const rn = [
    '*Recién Nacido (RN):*',
    '• FC: 120 – 160 lpm | FR: 30 – 60 rpm',
    '• TA: 60–80 / 30–50 mmHg | Temp: 36.5 – 37.5 °C | SpO₂: 95 – 100 %',
  ].join('\n');

  const ped = [
    '*Pediátrico (aprox.):*',
    '• Lactante (1–12 m): FC 100–160 | FR 30–53',
    '• Preescolar (1–5 a): FC 80–130 | FR 22–34',
    '• Escolar (6–12 a): FC 70–110 | FR 18–30',
    '• Temp: 36.5 – 37.5 °C | SpO₂: 95 – 100 %',
  ].join('\n');

  const adulto = [
    '*Adulto:*',
    '• FC: 60 – 100 lpm | FR: 12 – 20 rpm',
    '• TA: < 120/80 mmHg | Temp: 36.5 – 37.5 °C | SpO₂: 95 – 100 %',
  ].join('\n');

  if (f.startsWith('rn') || f.includes('recien') || f.includes('neo')) return rn;
  if (f.startsWith('ped') || f.includes('niñ') || f.includes('nin') || f.includes('bebe')) return ped;
  if (f.startsWith('adul')) return adulto;
  return `${adulto}\n\n${ped}\n\n${rn}`;
}

function getGlasgow() {
  return [
    '*Escala de Coma de Glasgow (3 – 15):*',
    '• Ocular (1–4) | Verbal (1–5) | Motora (1–6)',
    '• Leve: 13–15 | Moderado: 9–12 | Grave: ≤ 8',
  ].join('\n');
}

// 1. DOSIFICACIÓN DE FÁRMACOS EN mg O UI A mL (REGLA DE TRES)
function calcDosis(args) {
  if (!args || args.length < 3) {
    return [
      '*1. Dosificación (Regla de Tres — mg o UI → mL)*',
      'Faltan datos: necesito *indicada*, *concentración del frasco* y *mL del frasco*.',
      '• Uso: `#dosis <indicada> <frasco_conc> <frasco_ml> [mg|UI] [fármaco]`',
      '• Ejemplos verificados: `' + CASOS_VERIFICADOS.dosis.slice(0, 2).map((c) => c.texto).join(' / ') + '`',
    ].join('\n');
  }

  const indicada = parseNumberLoose(args[0]);
  const frascoConc = parseNumberLoose(args[1]);
  const frascoMl = parseNumberLoose(args[2]);
  const rawUnit = (args[3] || '').toLowerCase();
  const unit = rawUnit === 'ui' ? 'UI' : rawUnit === 'mg' ? 'mg' : (indicada >= 10000 ? 'UI' : 'mg');
  const farmaco = args.slice(rawUnit === 'ui' || rawUnit === 'mg' ? 4 : 3).join(' ').replace(/_/g, ' ').trim();

  if (![indicada, frascoConc, frascoMl].every((n) => Number.isFinite(n) && n > 0)) {
    return 'Revisa los valores: *indicada*, *concentración* y *mL* deben ser mayores que 0.';
  }

  const prod = indicada * frascoMl;
  const mlFinal = prod / frascoConc;
  const comprobacion = (mlFinal * frascoConc) / frascoMl;

  const clave = `${Math.round(indicada)}|${Math.round(frascoConc)}|${fmtNum(frascoMl, 2)}`;
  const casoMatch = CASOS_VERIFICADOS.dosis.find((c) => c.match === clave);

  const lines = [
    farmaco ? `*1. Dosificación — ${farmaco} (${unit} → mL)*` : `*1. Dosificación (${unit} → mL)*`,
    `Planteamiento: mL = (${fmtNum(indicada)} ${unit} × ${fmtNum(frascoMl)} mL) ÷ ${fmtNum(frascoConc)} ${unit}`,
    `1) Multiplicar: ${fmtNum(indicada)} × ${fmtNum(frascoMl)} = *${fmtNum(prod)}*`,
    `2) Dividir: ${fmtNum(prod)} ÷ ${fmtNum(frascoConc)} = *${fmtNum(mlFinal, 4)} mL*`,
  ];

  if (unit === 'UI' && indicada >= 10000 && frascoConc >= 10000) {
    lines.push('Tip UI: tacha la misma cantidad de ceros arriba y abajo antes de dividir.');
  }

  lines.push(
    `Comprobación: (${fmtNum(mlFinal, 4)} × ${fmtNum(frascoConc)}) ÷ ${fmtNum(frascoMl)} = *${fmtNum(comprobacion, 2)} ${unit}*`,
    'Nota clínica: el diluyente estándar puede variar según el protocolo docente o institucional.',
  );

  if (casoMatch) {
    lines.push(`Referencia verificada (${casoMatch.titulo}): ${casoMatch.texto}`);
  }

  return lines.join('\n');
}

// 2. PREPARACIÓN DE SOLUCIONES POR MEZCLA (REGLA DE ALIGACIÓN)
function calcMezcla(args) {
  if (!args || args.length < 3) {
    return [
      '*2. Mezcla de Soluciones (Regla de Aligación)*',
      'Faltan datos: necesito *volumen total (mL)*, *% deseado* y al menos *% menor* / *% mayor* (por defecto 5% y 10%).',
      '• Uso: `#mezcla <vol_ml> <pct_deseado> [pct_menor] [pct_mayor]`',
      '• Ejemplos verificados: ' + CASOS_VERIFICADOS.mezcla.slice(0, 2).join(' | '),
    ].join('\n');
  }

  const volTotal = parseNumberLoose(args[0]);
  const deseado = parseNumberLoose(args[1]);
  const c1 = args[2] !== undefined ? parseNumberLoose(args[2]) : 5;
  const c2 = args[3] !== undefined ? parseNumberLoose(args[3]) : 10;

  if (![volTotal, deseado, c1, c2].every((n) => Number.isFinite(n) && n > 0)) {
    return 'Revisa los datos: volumen y porcentajes deben ser mayores que 0.';
  }

  const menor = Math.min(c1, c2);
  const mayor = Math.max(c1, c2);
  if (deseado <= menor || deseado >= mayor) {
    return `El % deseado (${deseado}%) debe estar entre ${menor}% y ${mayor}%.`;
  }

  const partesMenor = mayor - deseado; // C2 - P
  const partesMayor = deseado - menor; // P - C1
  const totalPartes = partesMenor + partesMayor;
  const valorParte = volTotal / totalPartes;
  const volMenor = valorParte * partesMenor;
  const volMayor = valorParte * partesMayor;
  const sumaComprobacion = volMenor + volMayor;

  return [
    `*2. Mezcla de Soluciones (${fmtNum(volTotal)} mL al ${fmtNum(deseado)}%)*`,
    `Planteamiento: C1 = ${fmtNum(menor)}% (arriba), C2 = ${fmtNum(mayor)}% (abajo), P = ${fmtNum(deseado)}% (centro).`,
    `1) Partes ${fmtNum(menor)}%: ${fmtNum(mayor)} - ${fmtNum(deseado)} = *${fmtNum(partesMenor)}*`,
    `2) Partes ${fmtNum(mayor)}%: ${fmtNum(deseado)} - ${fmtNum(menor)} = *${fmtNum(partesMayor)}*`,
    `3) Total partes: ${fmtNum(partesMenor)} + ${fmtNum(partesMayor)} = *${fmtNum(totalPartes)}*`,
    `4) Valor por parte: ${fmtNum(volTotal)} ÷ ${fmtNum(totalPartes)} = *${fmtNum(valorParte, 4)} mL/parte*`,
    `5) Volúmenes: *${fmtNum(volMenor, 2)} mL* al ${fmtNum(menor)}% + *${fmtNum(volMayor, 2)} mL* al ${fmtNum(mayor)}%`,
    `6) Comprobación: ${fmtNum(volMenor, 2)} + ${fmtNum(volMayor, 2)} = *${fmtNum(sumaComprobacion, 2)} mL*`,
  ].join('\n');
}

// 3. VELOCIDAD DE INFUSIÓN EN MICROGOTAS POR MINUTO
function calcMicrogotas(args) {
  if (!args || args.length < 2) {
    return [
      '*3. Microgotas por minuto*',
      'Faltan datos: necesito *volumen total (mL)* y *tiempo (horas)*.',
      '• Uso: `#microgotas <vol_ml> <horas>`',
      '• Ejemplos verificados: ' + CASOS_VERIFICADOS.microgotas.slice(0, 3).join(' | '),
    ].join('\n');
  }

  const vol = parseNumberLoose(args[0]);
  const horas = parseNumberLoose(args[1]);
  if (![vol, horas].every((n) => Number.isFinite(n) && n > 0)) {
    return 'Revisa los valores: volumen y horas deben ser mayores que 0.';
  }

  const exacto = vol / horas;
  const redondeo = Math.round(exacto);
  const comprobacion = redondeo * horas;

  return [
    '*3. Velocidad de Infusión (Microgotas/min)*',
    'Planteamiento: microgotas/min = Volumen total (mL) ÷ Tiempo (horas) (sin convertir a minutos).',
    `Operación: ${fmtNum(vol)} ÷ ${fmtNum(horas)} = *${fmtNum(exacto, 2)} microgotas/min*`,
    `Redondeo clínico habitual: *${redondeo} microgotas/min*`,
    `Comprobación: ${redondeo} × ${fmtNum(horas)} = *${fmtNum(comprobacion, 2)} mL*`,
  ].join('\n');
}

function calcGoteo(args) {
  const vol = parseNumberLoose(args[0]);
  const horas = parseNumberLoose(args[1]);
  if (![vol, horas].every((n) => Number.isFinite(n) && n > 0)) {
    return 'Uso: `#goteo <volumen_ml> <horas>` (ej. `#goteo 1000 8`).';
  }
  const mlHora = vol / horas;
  return [
    '*Cálculo de Goteo:*',
    `• Bomba: *${mlHora.toFixed(1)} mL/h*`,
    `• Macrogoteo (20 gotas/mL): *${(mlHora / 3).toFixed(1)} gotas/min*`,
    `• Microgoteo (60 microgotas/mL): *${mlHora.toFixed(1)} microgotas/min*`,
  ].join('\n');
}

function calcImc(args) {
  const peso = parseNumberLoose(args[0]);
  let talla = parseNumberLoose(args[1]);
  if (![peso, talla].every((n) => Number.isFinite(n) && n > 0)) {
    return 'Uso: `#imc <peso_kg> <talla_m>` (ej. `#imc 70 1.75`).';
  }
  if (talla > 3) talla = talla / 100;
  const imc = peso / (talla * talla);
  let clasif = 'Obesidad';
  if (imc < 18.5) clasif = 'Bajo peso';
  else if (imc < 25) clasif = 'Normal';
  else if (imc < 30) clasif = 'Sobrepeso';
  return `*IMC:* ${imc.toFixed(2)} (${clasif}) — ${peso} kg / ${talla.toFixed(2)} m`;
}

const handler = async (_message, _sock, reply, _isGroup, body) => {
  const parts = String(body || '').trim().split(/\s+/);
  const cmd = (parts[0] || '').toLowerCase();
  const args = parts.slice(1);

  let text = '';
  if (cmd === '#dosis') text = calcDosis(args);
  else if (cmd === '#mezcla' || cmd === '#aligacion') text = calcMezcla(args);
  else if (cmd === '#microgotas' || cmd === '#ugtt') text = calcMicrogotas(args);
  else if (cmd === '#goteo') text = calcGoteo(args);
  else if (cmd === '#signos' || cmd === '#sv') text = getSignos(args.join(' '));
  else if (cmd === '#imc') text = calcImc(args);
  else if (cmd === '#glasgow') text = getGlasgow();
  else {
    text = [
      '*Enfermería — Orden de cálculos:*',
      '1. `#dosis <indicada> <frasco_conc> <frasco_ml> [mg|UI] [fármaco]`',
      '2. `#mezcla <vol_ml> <pct_deseado> [pct_menor] [pct_mayor]`',
      '3. `#microgotas <vol_ml> <horas>`',
      'Extras: `#signos [adulto|ped|rn]`, `#goteo`, `#imc`, `#glasgow`',
    ].join('\n');
  }

  await reply(`${text}\n\n${DISCLAIMER}`);
};

module.exports = {
  command: '#enfermeria',
  aliases: ['#dosis', '#mezcla', '#aligacion', '#microgotas', '#ugtt', '#goteo', '#signos', '#sv', '#imc', '#glasgow'],
  handler,
};
