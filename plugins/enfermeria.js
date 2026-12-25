'use strict';

const DISCLAIMER = '_Nota: Apoyo académico. Verifica siempre con guías clínicas y prescripción médica._';

function fmt(n, decimals = 2) {
  const num = Number(n);
  if (!Number.isFinite(num)) return String(n);
  const fixed = num.toFixed(decimals);
  return fixed.replace(/\.?0+$/, '');
}

function parseNum(raw) {
  if (raw === undefined || raw === null) return NaN;
  return Number(String(raw).replace(',', '.').replace(/[^0-9.\-]/g, ''));
}

const handler = async (message, sock, reply, isGroup, body) => {
  const parts = String(body || '').trim().split(/\s+/);
  const cmd = (parts[0] || '').toLowerCase();
  const args = parts.slice(1);

  // ── AYUDAS DETALLADAS (solo cuando las piden) ─────────────────────────────
  if (cmd === '#microgotas-help') {
    return reply([
      '╭─「 *AYUDA: #microgotas* 」',
      '',
      '*Fórmula:*',
      'microgotas/min = Volumen (mL) ÷ Tiempo (horas)',
      '',
      '*Uso:*',
      '`#microgotas <vol_ml> <horas>`',
      '',
      '*Ejemplos:*',
      '• `#microgotas 130 6` → 21.67 (redondeo: *22 microgotas/min*)',
      '• `#microgotas 240 8` → *30 microgotas/min*',
      '• `#microgotas 90 3` → *30 microgotas/min*',
      '',
      DISCLAIMER,
    ].join('\n'));
  }

  if (cmd === '#dosis-help') {
    return reply([
      '╭─「 *AYUDA: #dosis* 」',
      '',
      '*Fórmula (Regla de tres):*',
      'mL = (Dosis indicada × mL del frasco) ÷ Concentración',
      '',
      '*Uso:*',
      '`#dosis <indicada> <conc_frasco> <ml_frasco> [mg|UI] [fármaco]`',
      '',
      '*Ejemplo:*',
      '• `#dosis 180 250 5 mg Amoxicilina`',
      '',
      DISCLAIMER,
    ].join('\n'));
  }

  if (cmd === '#mezcla-help') {
    return reply([
      '╭─「 *AYUDA: #mezcla* 」',
      '',
      '*Fórmula (Regla de aligación):*',
      'Mezcla de solución menor y mayor para obtener el % deseado.',
      '',
      '*Uso:*',
      '`#mezcla <vol_ml> <pct_deseado> [pct_menor] [pct_mayor]`',
      '',
      '*Ejemplo:*',
      '• `#mezcla 209 7 5 10`',
      '',
      DISCLAIMER,
    ].join('\n'));
  }

  // ── 1. DOSIFICACIÓN (Regla de tres) ───────────────────────────────────────
  if (cmd === '#dosis') {
    const indicada = parseNum(args[0]);
    const conc = parseNum(args[1]);
    const mlFrasco = parseNum(args[2]);
    const unidad = (args[3] || 'mg').trim();
    const farmaco = args.slice(4).join(' ').trim();

    if (!Number.isFinite(indicada) || !Number.isFinite(conc) || !Number.isFinite(mlFrasco) || indicada <= 0 || conc <= 0 || mlFrasco <= 0) {
      return reply(
        '*Uso:* `#dosis <indicada> <conc_frasco> <ml_frasco> [mg|UI] [fármaco]`\n' +
        'Ej: `#dosis 180 250 5 mg Amoxicilina`\n\n' +
        '_Para ver ejemplos y fórmula:_ `#dosis-help`'
      );
    }

    const resultado = (indicada * mlFrasco) / conc;
    const check = (resultado * conc) / mlFrasco;
    const titulo = farmaco ? `*1. Dosificación — ${farmaco}*` : '*1. Dosificación (Regla de tres)*';

    return reply([
      titulo,
      '',
      `*Datos:*`,
      `• Indicada: ${fmt(indicada)} ${unidad}`,
      `• Presentación: ${fmt(conc)} ${unidad} en ${fmt(mlFrasco)} mL`,
      '',
      `*Operación:*`,
      `(${fmt(indicada)} × ${fmt(mlFrasco)}) ÷ ${fmt(conc)} = *${fmt(resultado)} mL*`,
      '',
      `*Comprobación:*`,
      `${fmt(resultado)} × ${fmt(conc)} ÷ ${fmt(mlFrasco)} = *${fmt(check)} ${unidad}*`,
      '',
      DISCLAIMER,
    ].join('\n'));
  }

  // ── 2. MEZCLA DE SOLUCIONES (Aligación) ───────────────────────────────────
  if (cmd === '#mezcla' || cmd === '#aligacion') {
    const vol = parseNum(args[0]);
    const deseado = parseNum(args[1]);
    const menor = args[2] !== undefined ? parseNum(args[2]) : 5;
    const mayor = args[3] !== undefined ? parseNum(args[3]) : 10;

    if (
      !Number.isFinite(vol) || !Number.isFinite(deseado) ||
      !Number.isFinite(menor) || !Number.isFinite(mayor) ||
      vol <= 0 || mayor <= menor || deseado <= menor || deseado >= mayor
    ) {
      return reply(
        '*Uso:* `#mezcla <vol_ml> <pct_deseado> [pct_menor] [pct_mayor]`\n' +
        'Ej: `#mezcla 209 7 5 10`\n\n' +
        '_Para ver ejemplos y fórmula:_ `#mezcla-help`'
      );
    }

    const partesMenor = mayor - deseado;
    const partesMayor = deseado - menor;
    const totalPartes = partesMenor + partesMayor;
    const mlPorParte = vol / totalPartes;
    const volMenor = partesMenor * mlPorParte;
    const volMayor = partesMayor * mlPorParte;
    const check = volMenor + volMayor;

    return reply([
      `*2. Mezcla de Soluciones*`,
      `Objetivo: *${fmt(vol)} mL al ${fmt(deseado)}%*`,
      '',
      `*Paso a paso:*`,
      `1) Partes ${fmt(menor)}%: ${fmt(mayor)} − ${fmt(deseado)} = *${fmt(partesMenor)}*`,
      `2) Partes ${fmt(mayor)}%: ${fmt(deseado)} − ${fmt(menor)} = *${fmt(partesMayor)}*`,
      `3) Total partes: ${fmt(partesMenor)} + ${fmt(partesMayor)} = *${fmt(totalPartes)}*`,
      `4) Valor por parte: ${fmt(vol)} ÷ ${fmt(totalPartes)} = *${fmt(mlPorParte)} mL*`,
      '',
      `*Resultado:*`,
      `• Solución ${fmt(menor)}%: *${fmt(volMenor)} mL*`,
      `• Solución ${fmt(mayor)}%: *${fmt(volMayor)} mL*`,
      '',
      `*Comprobación:* ${fmt(volMenor)} + ${fmt(volMayor)} = *${fmt(check)} mL*`,
      '',
      DISCLAIMER,
    ].join('\n'));
  }

  // ── 3. MICROGOTAS POR MINUTO ──────────────────────────────────────────────
  if (cmd === '#microgotas' || cmd === '#ugtt') {
    const vol = parseNum(args[0]);
    const horas = parseNum(args[1]);

    if (!Number.isFinite(vol) || !Number.isFinite(horas) || vol <= 0 || horas <= 0) {
      return reply(
        '*Uso:* `#microgotas <vol_ml> <horas>`\n' +
        'Ej: `#microgotas 120 4`\n\n' +
        '_Para ver ejemplos y fórmula:_ `#microgotas-help`'
      );
    }

    const exacto = vol / horas;
    const redondeado = Math.round(exacto);
    const check = redondeado * horas;

    return reply([
      '*3. Microgotas por minuto*',
      '',
      `*Fórmula:*`,
      `${fmt(vol)} mL ÷ ${fmt(horas)} h = *${fmt(exacto)} microgotas/min*`,
      '',
      `*Redondeo clínico:*`,
      `*${redondeado} microgotas/min*`,
      '',
      `*Comprobación:*`,
      `${redondeado} × ${fmt(horas)} h = *${fmt(check)} mL*`,
      '',
      DISCLAIMER,
    ].join('\n'));
  }

  // ── GOTEO (Bomba + Macro + Micro) ─────────────────────────────────────────
  if (cmd === '#goteo') {
    const vol = parseNum(args[0]);
    const horas = parseNum(args[1]);

    if (!Number.isFinite(vol) || !Number.isFinite(horas) || vol <= 0 || horas <= 0) {
      return reply('*Uso:* `#goteo <vol_ml> <horas>`\nEj: `#goteo 500 8`');
    }

    const mlh = vol / horas;
    const macro = vol / (horas * 3);
    const micro = vol / horas;

    return reply([
      `*Velocidad de Infusión (${fmt(vol)} mL en ${fmt(horas)} h)*`,
      '',
      `• Bomba: *${fmt(mlh)} mL/h*`,
      `• Macrogoteo (20 gts/mL): *${Math.round(macro)} gotas/min*`,
      `• Microgoteo (60 µgts/mL): *${Math.round(micro)} microgotas/min*`,
      '',
      DISCLAIMER,
    ].join('\n'));
  }

  // ── SIGNOS VITALES ────────────────────────────────────────────────────────
  if (cmd === '#signos' || cmd === '#sv') {
    const grupo = (args[0] || 'adulto').toLowerCase();
    if (grupo.startsWith('ped')) {
      return reply([
        '*Signos Vitales — Pediatría (ref.)*',
        '',
        '• FC: 70–120 lpm',
        '• FR: 18–30 rpm',
        '• Temp: 36.5–37.5 °C',
        '• SpO₂: ≥ 95%',
        '',
        DISCLAIMER,
      ].join('\n'));
    }
    if (grupo === 'rn' || grupo.startsWith('neo')) {
      return reply([
        '*Signos Vitales — Recién Nacido (ref.)*',
        '',
        '• FC: 120–160 lpm',
        '• FR: 40–60 rpm',
        '• Temp: 36.5–37.5 °C',
        '• SpO₂: ≥ 95%',
        '',
        DISCLAIMER,
      ].join('\n'));
    }
    return reply([
      '*Signos Vitales — Adulto (ref.)*',
      '',
      '• PA: < 120/80 mmHg',
      '• FC: 60–100 lpm',
      '• FR: 12–20 rpm',
      '• Temp: 36.5–37.5 °C',
      '• SpO₂: 95–100%',
      '',
      DISCLAIMER,
    ].join('\n'));
  }

  // ── IMC ───────────────────────────────────────────────────────────────────
  if (cmd === '#imc') {
    const peso = parseNum(args[0]);
    let talla = parseNum(args[1]);
    if (talla > 3) talla = talla / 100;

    if (!Number.isFinite(peso) || !Number.isFinite(talla) || peso <= 0 || talla <= 0) {
      return reply('*Uso:* `#imc <peso_kg> <talla_m>`\nEj: `#imc 70 1.72`');
    }

    const imc = peso / (talla * talla);
    let clasif = 'Bajo peso';
    if (imc >= 18.5 && imc < 25) clasif = 'Normal';
    else if (imc >= 25 && imc < 30) clasif = 'Sobrepeso';
    else if (imc >= 30) clasif = 'Obesidad';

    return reply([
      '*Cálculo de IMC*',
      '',
      `• Peso: ${fmt(peso)} kg`,
      `• Talla: ${fmt(talla)} m`,
      `• IMC: *${fmt(imc, 1)}* (${clasif})`,
      '',
      DISCLAIMER,
    ].join('\n'));
  }

  // ── GLASGOW ───────────────────────────────────────────────────────────────
  if (cmd === '#glasgow') {
    return reply([
      '*Escala de Coma de Glasgow*',
      '',
      '*Ocular (O):* 1–4',
      '*Verbal (V):* 1–5',
      '*Motora (M):* 1–6',
      '',
      '*Interpretación:*',
      '• 13–15: Leve',
      '• 9–12: Moderado',
      '• 3–8: Grave',
      '',
      DISCLAIMER,
    ].join('\n'));
  }

  return reply(
    '*Comandos de Enfermería*\n\n' +
    '• `#dosis` / `#dosis-help`\n' +
    '• `#mezcla` / `#mezcla-help`\n' +
    '• `#microgotas` / `#microgotas-help`\n' +
    '• `#goteo`, `#signos`, `#imc`, `#glasgow`'
  );
};

module.exports = {
  command: '#enfermeria',
  aliases: [
    '#dosis', '#dosis-help',
    '#mezcla', '#aligacion', '#mezcla-help',
    '#microgotas', '#ugtt', '#microgotas-help',
    '#goteo', '#signos', '#sv', '#imc', '#glasgow',
  ],
  handler,
};
