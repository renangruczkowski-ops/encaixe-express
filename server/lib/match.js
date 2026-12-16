'use strict';
// Regra do encaixe: só entra quem está disponível na janela da vaga e cujo serviço cabe inteiro.
const { toMin, isDate, weekday } = require('./util');

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

// Valida e normaliza a disponibilidade enviada pela cliente.
// Formato: [{ dias:[1,3] , inicio:'15:00', fim:'18:00' } | { data:'2026-12-20', inicio, fim }]
function normalizeAvailability(list) {
  if (!Array.isArray(list) || !list.length) return { error: 'Informe pelo menos um dia e horário em que você pode ir.' };
  if (list.length > 20) return { error: 'Muitas faixas de horário. Use até 20.' };
  const out = [];
  for (const w of list) {
    const ini = toMin(w && w.inicio), fim = toMin(w && w.fim);
    if (ini === null || fim === null || fim <= ini) return { error: 'Cada faixa precisa de um horário inicial menor que o final.' };
    if (w.data !== undefined && w.data !== null && w.data !== '') {
      if (!isDate(w.data)) return { error: 'Data inválida.' };
      out.push({ data: w.data, inicio: w.inicio.padStart(5, '0'), fim: w.fim.padStart(5, '0') });
    } else {
      const dias = [...new Set((w.dias || []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
      if (!dias.length) return { error: 'Escolha os dias da semana de cada faixa.' };
      out.push({ dias, inicio: w.inicio.padStart(5, '0'), fim: w.fim.padStart(5, '0') });
    }
  }
  return { value: out };
}

// Primeiro horário em que a cliente pode começar dentro da vaga, ou null.
function suggestStart(availability, slot, durationMin) {
  const wd = weekday(slot.date);
  let best = null;
  for (const w of availability) {
    const applies = w.data ? w.data === slot.date : (w.dias || []).includes(wd);
    if (!applies) continue;
    const start = Math.max(slot.start_min, toMin(w.inicio));
    const limit = Math.min(slot.end_min, toMin(w.fim));
    if (start + durationMin <= limit && (best === null || start < best)) best = start;
  }
  return best;
}

// candidates: [{ id, created_at, availability:[...], duration_min, ... }]
// Retorna apenas quem cabe, ordenado pela entrada na fila, com o horário sugerido.
function findFits(candidates, slot) {
  return candidates
    .map((c) => ({ ...c, sugestao: suggestStart(c.availability, slot, c.need ?? c.duration_min) }))
    .filter((c) => c.sugestao !== null)
    .sort((a, b) => a.created_at - b.created_at || a.id - b.id);
}

// Motivo, em poucas palavras, de uma cliente não caber na vaga.
function explainNoFit(availability, slot, need, durationMin) {
  const wd = weekday(slot.date);
  const fh = (m) => (m % 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `${Math.floor(m / 60)}h`);
  const ws = availability.filter((w) => (w.data ? w.data === slot.date : (w.dias || []).includes(wd)));
  if (!ws.length) {
    const soDatas = availability.every((w) => w.data);
    return soDatas ? `Não pode em ${slot.date.split('-').reverse().slice(0, 2).join('/')}` : `Não pode ${DIAS[wd]}`;
  }
  // a faixa que chega mais perto de caber
  let best = null;
  for (const w of ws) {
    const start = Math.max(slot.start_min, toMin(w.inicio));
    const limit = Math.min(slot.end_min, toMin(w.fim));
    const falta = start + need - limit;
    if (!best || falta < best.falta) best = { w, start, limit, falta };
  }
  const ini = toMin(best.w.inicio), fim = toMin(best.w.fim);
  if (ini >= slot.end_min) return `Só pode a partir das ${fh(ini)}`;
  if (fim <= slot.start_min) return `Só pode até as ${fh(fim)}`;
  if (ini > slot.start_min) return `Só a partir das ${fh(ini)}: faltam ${best.falta} min`;
  if (fim < slot.end_min) return `Precisa sair às ${fh(fim)}: faltam ${best.falta} min`;
  const dur = durationMin >= 60 ? (durationMin % 60 ? `${Math.floor(durationMin / 60)}h${durationMin % 60}` : `${durationMin / 60}h`) : `${durationMin} min`;
  return `${dur} de serviço não cabe na vaga`;
}

function describeAvailability(av) {
  return av.map((w) => {
    const quando = w.data ? w.data.split('-').reverse().slice(0, 2).join('/')
      : (w.dias.length === 7 ? 'todos os dias' : w.dias.map((d) => DIAS[d].slice(0, 3)).join(', '));
    return `${quando} ${w.inicio}–${w.fim}`;
  }).join(' · ');
}

module.exports = { normalizeAvailability, suggestStart, findFits, explainNoFit, describeAvailability, DIAS };
