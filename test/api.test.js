'use strict';
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const { findFits, normalizeAvailability } = require('../server/lib/match');
const U = require('../server/lib/util');

const DIA = U.addDays(U.todayLocal(), 2); // data da vaga nos testes
let srv;
before(async () => { srv = await H.startServer(); });
after(async () => { await srv.close(); });

async function addService(pro, nome, duracao) {
  const r = await pro.post('/api/pro/servicos', { nome, duracao });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.id;
}
async function slugOf(pro) { return (await pro.get('/api/pro/painel')).body.estudio.slug; }

describe('Regra do encaixe (exemplo obrigatório)', () => {
  test('Vaga 15h–16h30: sugere só a Ju às 15h; Bia (16h, 90 min) não cabe', () => {
    const slot = { date: DIA, start_min: 15 * 60, end_min: 16 * 60 + 30 };
    const bia = { id: 1, nome: 'Bia', created_at: 1, duration_min: 90, availability: normalizeAvailability([{ data: DIA, inicio: '16:00', fim: '20:00' }]).value };
    const ju = { id: 2, nome: 'Ju', created_at: 2, duration_min: 60, availability: normalizeAvailability([{ data: DIA, inicio: '15:00', fim: '19:00' }]).value };
    const fits = findFits([bia, ju], slot);
    assert.equal(fits.length, 1);
    assert.equal(fits[0].nome, 'Ju');
    assert.equal(U.hhmm(fits[0].sugestao), '15:00');
  });
  test('Várias clientes compatíveis: ordem de entrada na fila e horário sugerido de cada uma', () => {
    const slot = { date: DIA, start_min: 14 * 60, end_min: 17 * 60 };
    const wd = U.weekday(DIA);
    const a = { id: 1, created_at: 30, duration_min: 60, availability: [{ dias: [wd], inicio: '15:30', fim: '18:00' }] };
    const b = { id: 2, created_at: 10, duration_min: 45, availability: [{ dias: [wd], inicio: '13:00', fim: '18:00' }] };
    const c = { id: 3, created_at: 20, duration_min: 60, availability: [{ dias: [(wd + 1) % 7], inicio: '08:00', fim: '20:00' }] };
    const fits = findFits([a, b, c], slot);
    assert.deepEqual(fits.map((f) => [f.id, U.hhmm(f.sugestao)]), [[2, '14:00'], [1, '15:30']]);
  });
});

describe('1. Compra aprovada → ativação → cadastro → painel com link', () => {
  test('webhook sem assinatura válida é recusado', async () => {
    const r = await H.kiwifyEvent(srv.base, H.purchasePayload('ORD-X', 'base', 'x@example.com'), { badSig: true });
    assert.equal(r.status, 401);
  });

  test('pagamento pendente não libera acesso nem link', async () => {
    const r = await H.kiwifyEvent(srv.base, H.purchasePayload('ORD-PEND', 'base', 'pend@example.com', 'waiting_payment', 'pix_created'));
    assert.equal(r.status, 200);
    assert.equal((await H.lastActivationToken(srv.db, 'pend@example.com')), null);
    assert.equal((await srv.db.one("SELECT status FROM purchases WHERE order_id = 'ORD-PEND'")).status, 'pendente');
  });

  test('pendente → aprovada libera o link; evento repetido não duplica', async () => {
    const ok = await H.kiwifyEvent(srv.base, H.purchasePayload('ORD-PEND', 'base', 'pend@example.com'));
    assert.equal(ok.body.acao, 'link de ativação emitido');
    const dup = await H.kiwifyEvent(srv.base, H.purchasePayload('ORD-PEND', 'base', 'pend@example.com'));
    assert.equal(dup.body.duplicado, true);
    assert.equal((await srv.db.one("SELECT COUNT(*) n FROM purchases WHERE order_id = 'ORD-PEND'")).n, 1);
    assert.equal((await srv.db.one("SELECT COUNT(*) n FROM outbox WHERE recipient = 'pend@example.com' AND channel = 'email'")).n, 1);
  });

  test('ativação cria perfil + estúdio e abre o painel com o link público', async () => {
    const { pro, token, ativacao } = await H.buyAndActivate(srv, { order: 'ORD-ANA', email: 'ana.compra@example.com', nome: 'Ana Souza', whatsapp: '(11) 98888-1111', estudio: 'Unhas da Ana' });
    assert.equal(ativacao.estudio.slug, 'unhas-da-ana');
    assert.match(ativacao.estudio.link, /\/studio\/unhas-da-ana$/);
    const p = await pro.get('/api/pro/painel');
    assert.equal(p.status, 200);
    assert.equal(p.body.profissional.nome, 'Ana Souza');
    assert.deepEqual(p.body.recursos, ['base']);
    // o e-mail da compra é diferente do WhatsApp do cadastro
    assert.equal((await srv.db.one("SELECT phone FROM professionals WHERE name = 'Ana Souza'")).phone, '5511988881111');
    // reutilizar o link não cria outro cadastro
    const again = await H.device(srv.base).post('/api/ativacao/' + token, { nome: 'Outra', whatsapp: '11977776666', estudio: 'Outro', senha: 'senha123' });
    assert.equal(again.status, 409);
    assert.equal((await srv.db.one('SELECT COUNT(*) n FROM professionals')).n, 1);
  });

  test('dois estúdios com o mesmo nome recebem endereços diferentes', async () => {
    const { ativacao } = await H.buyAndActivate(srv, { order: 'ORD-ANA2', email: 'outra.ana@example.com', nome: 'Ana Lima', whatsapp: '21 97777-2222', estudio: 'Unhas da Ana' });
    assert.equal(ativacao.estudio.slug, 'unhas-da-ana-2');
  });

  test('profissional volta pelo login com WhatsApp + senha', async () => {
    const d = H.device(srv.base);
    const e = await d.post('/api/entrar', { whatsapp: '11988881111', senha: 'errada1' });
    assert.equal(e.status, 401);
    assert.equal((await d.get('/api/pro/painel')).status, 401);
    const ok = await d.post('/api/entrar', { whatsapp: '(11) 98888-1111', senha: 'senha123' });
    assert.equal(ok.body.profissional, true);
    assert.equal((await d.get('/api/pro/painel')).status, 200);
  });

  test('reenvio do link pelo e-mail da compra', async () => {
    await H.kiwifyEvent(srv.base, H.purchasePayload('ORD-REENVIO', 'base', 'reenvio@example.com'));
    const before = (await srv.db.one("SELECT COUNT(*) n FROM outbox WHERE recipient = 'reenvio@example.com'")).n;
    const r = await H.device(srv.base).post('/api/acesso-por-email', { email: 'reenvio@example.com' });
    assert.equal(r.status, 200);
    assert.equal((await srv.db.one("SELECT COUNT(*) n FROM outbox WHERE recipient = 'reenvio@example.com'")).n, before + 1);
    // e-mail sem compra: mesma resposta, nenhum envio
    const n = await H.device(srv.base).post('/api/acesso-por-email', { email: 'ninguem@example.com' });
    assert.equal(n.status, 200);
    assert.equal((await srv.db.one("SELECT COUNT(*) n FROM outbox WHERE recipient = 'ninguem@example.com'")).n, 0);
  });
});

describe('2–4. Cliente pelo link, pedidos, encaixe e confirmação', () => {
  let ana, slugAna, beto, slugBeto, svcMan, svcAlong, ju, bia;
  before(async () => {
    ({ pro: ana } = await H.buyAndActivate(srv, { order: 'ORD-FLOW', email: 'flow@example.com', nome: 'Carla Dias', whatsapp: '11966665555', estudio: 'Studio Carla' }));
    slugAna = await slugOf(ana);
    svcMan = await addService(ana, 'Manutenção', 60);
    svcAlong = await addService(ana, 'Alongamento', 90);
    ({ pro: beto } = await H.buyAndActivate(srv, { order: 'ORD-FLOW2', email: 'beto@example.com', nome: 'Rita Alves', whatsapp: '31955554444', estudio: 'Esmalteria Rita' }));
    slugBeto = await slugOf(beto);
    await addService(beto, 'Esmaltação', 40);
  });

  test('página pública mostra estúdio e profissional', async () => {
    const r = await H.device(srv.base).get('/api/estudios/' + slugAna);
    assert.equal(r.body.nome, 'Studio Carla');
    assert.equal(r.body.profissional, 'Carla Dias');
  });

  test('cliente entra com nome + WhatsApp + código e cai no estúdio do link', async () => {
    bia = H.device(srv.base);
    const j = await H.clientJoin(srv, bia, slugAna, 'Bia', '11944441111');
    assert.equal(j.status, 200);
    assert.equal(j.body.slug, slugAna);
    const area = await bia.get('/api/cliente/estudios/' + slugAna);
    assert.equal(area.body.estudio.nome, 'Studio Carla');
    assert.equal(area.body.servicos.length, 2);
    assert.equal((await srv.db.one("SELECT password_hash h FROM clients WHERE phone = '5511944441111'")).h.startsWith('s1$'), true); // senha nunca em texto
    // alguém com o WhatsApp dela e senha errada não entra
    const x = H.device(srv.base);
    const sem = await x.post(`/api/estudios/${slugAna}/cliente`, { nome: 'Outra', whatsapp: '11944441111' });
    assert.equal(sem.status, 409);
    assert.equal(sem.body.ja_cadastrada, true);
    const errada = await x.post(`/api/estudios/${slugAna}/cliente`, { nome: 'Outra', whatsapp: '11944441111', senha: '9999' });
    assert.equal(errada.status, 401);
    assert.equal((await x.get('/api/cliente/estudios/' + slugAna)).status, 401);
    // senha curta demais
    assert.equal((await x.post(`/api/estudios/${slugAna}/cliente`, { nome: 'Nova', whatsapp: '11933330000', senha: '12' })).status, 400);
  });

  test('Bia e Ju pedem encaixe (Bia entra antes na fila)', async () => {
    let r = await bia.post(`/api/cliente/estudios/${slugAna}/pedidos`, { servico_id: svcAlong, disponibilidade: [{ data: DIA, inicio: '16:00', fim: '20:00' }] });
    assert.equal(r.status, 200);
    ju = H.device(srv.base);
    await H.clientJoin(srv, ju, slugAna, 'Ju', '11922223333');
    r = await ju.post(`/api/cliente/estudios/${slugAna}/pedidos`, { servico_id: svcMan, disponibilidade: [{ data: DIA, inicio: '15:00', fim: '19:00' }] });
    assert.equal(r.status, 200);
    const lista = await ana.get('/api/pro/lista');
    assert.deepEqual(lista.body.pedidos.map((p) => p.cliente.nome), ['Bia', 'Ju']);
    assert.ok(lista.body.pedidos[0].cliente.whatsapp);
  });

  test('cliente volta em outro aparelho, encontra os pedidos e entra num segundo estúdio', async () => {
    const novo = H.device(srv.base);
    const e = await novo.post('/api/entrar', { whatsapp: '11944441111', senha: '1234' });
    assert.equal(e.body.cliente, true);
    const eu = await novo.get('/api/eu');
    assert.deepEqual(eu.body.cliente.estudios.map((s) => s.slug), [slugAna]);
    const area = await novo.get('/api/cliente/estudios/' + slugAna);
    assert.equal(area.body.pedidos.length, 1);
    // mesmo perfil em outro estúdio
    const j = await novo.post(`/api/estudios/${slugBeto}/entrar`);
    assert.equal(j.status, 200);
    const eu2 = await novo.get('/api/eu');
    assert.deepEqual(eu2.body.cliente.estudios.map((s) => s.slug).sort(), [slugAna, slugBeto].sort());
    assert.equal((await srv.db.one("SELECT COUNT(*) n FROM clients WHERE phone = '5511944441111'")).n, 1);
    // no segundo estúdio ela não vê os pedidos do primeiro
    assert.equal((await novo.get('/api/cliente/estudios/' + slugBeto)).body.pedidos.length, 0);
  });

  let slotId, juReqId;
  test('Encontrar encaixe 15h–16h30: só a Ju, às 15h', async () => {
    const r = await ana.post('/api/pro/vagas', { data: DIA, inicio: '15:00', fim: '16:30' });
    assert.equal(r.status, 200);
    slotId = r.body.vaga.id;
    assert.equal(r.body.compativeis.length, 1);
    assert.equal(r.body.compativeis[0].pedido.cliente.nome, 'Ju');
    assert.equal(r.body.compativeis[0].sugestao, '15:00');
    juReqId = r.body.compativeis[0].pedido.id;
  });

  test('convite registrado → cliente vê "convidada"; confirmação atualiza os dois lados', async () => {
    assert.equal((await ana.post(`/api/pro/pedidos/${juReqId}/convite`, { vaga_id: slotId, canal: 'whatsapp' })).status, 200);
    let area = await ju.get('/api/cliente/estudios/' + slugAna);
    assert.equal(area.body.pedidos[0].status, 'convidada');
    const c = await ana.post(`/api/pro/pedidos/${juReqId}/confirmar`, { vaga_id: slotId });
    assert.equal(c.status, 200);
    assert.equal(c.body.horario, '15:00');
    area = await ju.get('/api/cliente/estudios/' + slugAna);
    assert.equal(area.body.pedidos[0].status, 'confirmado');
    assert.equal(area.body.pedidos[0].inicio, '15:00');
    const painel = await ana.get('/api/pro/painel');
    assert.equal(painel.body.confirmados[0].cliente.nome, 'Ju');
    // a vaga não aceita um segundo encaixe
    const v = await ana.get('/api/pro/vagas/' + slotId);
    assert.equal(v.body.vaga.status, 'preenchida');
    assert.equal(v.body.compativeis.length, 0);
  });

  test('duas confirmações ao mesmo tempo na mesma vaga: só uma vence', async () => {
    const wd = U.weekday(DIA);
    const ids = [];
    for (const [n, tel] of [['Lia', '11911110001'], ['Mel', '11911110002']]) {
      const d = H.device(srv.base);
      await H.clientJoin(srv, d, slugAna, n, tel);
      ids.push((await d.post(`/api/cliente/estudios/${slugAna}/pedidos`, { servico_id: svcMan, disponibilidade: [{ dias: [wd], inicio: '09:00', fim: '12:00' }] })).body.id);
    }
    const slot = (await ana.post('/api/pro/vagas', { data: DIA, inicio: '09:00', fim: '10:00' })).body.vaga.id;
    const ana2 = H.device(srv.base); // a mesma profissional em outro aparelho
    await ana2.post('/api/entrar', { whatsapp: '11966665555', senha: 'senha123' });
    const [r1, r2] = await Promise.all([
      ana.post(`/api/pro/pedidos/${ids[0]}/confirmar`, { vaga_id: slot }),
      ana2.post(`/api/pro/pedidos/${ids[1]}/confirmar`, { vaga_id: slot }),
    ]);
    assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);
    assert.equal((await srv.db.one("SELECT COUNT(*) n FROM requests WHERE slot_id = ? AND status = 'confirmado'", slot)).n, 1);
    const perdeu = r1.status === 409 ? ids[0] : ids[1];
    assert.equal((await srv.db.one('SELECT status FROM requests WHERE id = ?', perdeu)).status, 'pendente');
  });

  test('não pode dessa vez, recusar e encerrar → histórico', async () => {
    const lista = (await ana.get('/api/pro/lista')).body.pedidos;
    const bia1 = lista.find((p) => p.cliente.nome === 'Bia');
    const outro = lista.find((p) => p.cliente.nome !== 'Bia');
    assert.equal((await ana.post(`/api/pro/pedidos/${bia1.id}/recusar`, { motivo: 'Sem horário para alongamento' })).status, 200);
    assert.equal((await ana.post(`/api/pro/pedidos/${outro.id}/encerrar`, {})).status, 200);
    const h = (await ana.get('/api/pro/historico')).body.pedidos.map((p) => p.status).sort();
    assert.deepEqual([...new Set(h)].sort(), ['confirmado', 'encerrado', 'recusado']);
    const area = await bia.get('/api/cliente/estudios/' + slugAna);
    assert.equal(area.body.pedidos[0].status, 'recusado');
  });

  // ---------------- 5. Isolamento ----------------
  test('5. profissionais de estúdios diferentes não acessam os dados uma da outra', async () => {
    const lista = await beto.get('/api/pro/lista');
    assert.equal(lista.body.pedidos.length, 0);
    assert.equal((await beto.get('/api/pro/vagas/' + slotId)).status, 404);
    assert.equal((await beto.post(`/api/pro/pedidos/${juReqId}/encerrar`, {})).status, 404);
    assert.equal((await beto.post(`/api/pro/pedidos/${juReqId}/confirmar`, { vaga_id: slotId })).status, 404);
    const svcAna = (await ana.get('/api/pro/servicos')).body.servicos[0].id;
    assert.equal((await beto.patch('/api/pro/servicos/' + svcAna, { nome: 'Hack' })).status, 404);
    assert.equal((await beto.del('/api/pro/servicos/' + svcAna)).status, 404);
    // o histórico de Rita não contém nada do Studio Carla
    assert.equal((await beto.get('/api/pro/historico')).body.pedidos.length, 0);
  });

  test('5. cliente só vê os próprios pedidos e só estúdios em que entrou', async () => {
    const outsider = H.device(srv.base);
    await H.clientJoin(srv, outsider, slugBeto, 'Zoe', '11900009999');
    assert.equal((await outsider.get('/api/cliente/estudios/' + slugAna)).status, 403);
    assert.equal((await outsider.post(`/api/cliente/pedidos/${juReqId}/cancelar`)).status, 404);
    assert.equal((await outsider.get('/api/pro/lista')).status, 401);
    assert.equal((await H.device(srv.base).get('/api/pro/painel')).status, 401);
    // sem o cabeçalho do app, ações são recusadas (proteção CSRF)
    const r = await fetch(srv.base + '/api/pro/servicos', { method: 'POST', headers: { cookie: ana.cookie, 'content-type': 'application/json' }, body: '{"nome":"x","duracao":30}' });
    assert.equal(r.status, 403);
  });
});

describe('6. O que cada pacote libera (validado no servidor)', () => {
  async function features(pro) {
    const p = await pro.get('/api/pro/painel');
    return {
      recursos: [...p.body.recursos].sort(),
      lista: (await pro.get('/api/pro/lista')).status,
      agenda: (await pro.get('/api/pro/agenda')).status,
      whatsapp: (await pro.get('/api/pro/whatsapp')).status,
    };
  }
  const cases = [
    ['base', 'R$ 12,90', ['base'], 403, 403],
    ['agenda', 'R$ 14,89 Agenda', ['agenda', 'base'], 200, 403],
    ['whatsapp', 'R$ 14,89 WhatsApp', ['base', 'whatsapp'], 403, 200],
    ['completo', 'R$ 16,88', ['agenda', 'base', 'whatsapp'], 200, 200],
  ];
  let i = 0;
  for (const [pacote, nome, recursos, agenda, whatsapp] of cases) {
    test(`${nome} libera exatamente ${recursos.join(' + ')}`, async () => {
      i++;
      const { pro } = await H.buyAndActivate(srv, { order: 'ORD-PAC-' + pacote, pacote, email: `pac${i}@example.com`, nome: 'Prof ' + pacote, whatsapp: `4199990000${i}`, estudio: 'Estudio ' + pacote });
      const f = await features(pro);
      assert.deepEqual(f.recursos, recursos);
      assert.equal(f.lista, 200);
      assert.equal(f.agenda, agenda);
      assert.equal(f.whatsapp, whatsapp);
    });
  }

  test('WhatsApp Automático sem Agenda: confirma encaixe → confirmação e lembrete automáticos', async () => {
    const { pro } = await H.buyAndActivate(srv, { order: 'ORD-WA', pacote: 'whatsapp', email: 'wa@example.com', nome: 'Wanda', whatsapp: '48999990001', estudio: 'Wanda Nails' });
    const slug = await slugOf(pro);
    // sem número conectado, nada é enviado
    assert.equal((await pro.post('/api/pro/whatsapp/conectar', { numero: '48 3333-0000', phone_number_id: '123', token: 'curto' })).status, 400);
    const con = await pro.post('/api/pro/whatsapp/conectar', { numero: '(48) 3333-0000', phone_number_id: '109876543210', token: 'EAAG-token-de-teste-com-mais-de-20-caracteres' });
    assert.equal(con.status, 200);
    // o token fica cifrado no banco
    const stored = (await srv.db.one('SELECT token_enc FROM wa_connections')).token_enc;
    assert.ok(!stored.includes('EAAG'));
    const svc = await addService(pro, 'Esmaltação', 30);
    const amanha = U.addDays(U.todayLocal(), 1);
    const cli = H.device(srv.base);
    await H.clientJoin(srv, cli, slug, 'Nina', '48988887777');
    const reqId = (await cli.post(`/api/cliente/estudios/${slug}/pedidos`, { servico_id: svc, disponibilidade: [{ data: amanha, inicio: '10:00', fim: '12:00' }] })).body.id;
    const slot = (await pro.post('/api/pro/vagas', { data: amanha, inicio: '10:00', fim: '11:00' })).body.vaga.id;
    const c = await pro.post(`/api/pro/pedidos/${reqId}/confirmar`, { vaga_id: slot });
    assert.equal(c.body.whatsapp_automatico.enviado, true);
    const msg = await srv.db.one("SELECT * FROM outbox WHERE channel = 'whatsapp' AND recipient = '5548988887777' ORDER BY id DESC");
    assert.match(msg.body, /confirmado/);
    // lembrete dentro da janela de 24h, enviado uma única vez
    const enviados1 = await srv.app.runReminders(U.localToEpoch(amanha, 10 * 60) - 3600000);
    const enviados2 = await srv.app.runReminders(U.localToEpoch(amanha, 10 * 60) - 1800000);
    assert.equal(enviados1, 1);
    assert.equal(enviados2, 0);
  });

  test('base não envia nada automático e não consegue conectar WhatsApp', async () => {
    const { pro } = await H.buyAndActivate(srv, { order: 'ORD-BASE-WA', pacote: 'base', email: 'basewa@example.com', nome: 'Bela', whatsapp: '48999990002', estudio: 'Bela Unhas' });
    assert.equal((await pro.post('/api/pro/whatsapp/conectar', { numero: '4833330000', phone_number_id: '123456', token: 'x'.repeat(30) })).status, 403);
    assert.equal((await pro.patch('/api/pro/estudio', { lembrete_horas: 2 })).status, 403);
    assert.equal((await pro.post('/api/pro/agenda', { cliente: 'X', servico_id: 1, data: DIA, inicio: '10:00' })).status, 403);
  });

  test('Agenda Completa: criar, remarcar (com conflito) e cancelar abre a vaga', async () => {
    const { pro } = await H.buyAndActivate(srv, { order: 'ORD-AG', pacote: 'agenda', email: 'ag@example.com', nome: 'Gabi', whatsapp: '48999990003', estudio: 'Gabi Studio' });
    const svc = await addService(pro, 'Manutenção', 60);
    const a = await pro.post('/api/pro/agenda', { cliente: 'Lu', whatsapp: '48977776666', servico_id: svc, data: DIA, inicio: '10:00' });
    assert.equal(a.status, 200);
    assert.equal(a.body.whatsapp_automatico.enviado, false); // sem o adicional WhatsApp
    const b = await pro.post('/api/pro/agenda', { cliente: 'Mia', servico_id: svc, data: DIA, inicio: '11:00' });
    assert.equal((await pro.patch('/api/pro/agenda/' + b.body.id, { inicio: '10:30' })).status, 409);
    assert.equal((await pro.patch('/api/pro/agenda/' + b.body.id, { inicio: '13:00' })).status, 200);
    const ag = await pro.get(`/api/pro/agenda?de=${DIA}&ate=${DIA}`);
    assert.deepEqual(ag.body.atendimentos.map((x) => x.inicio), ['10:00', '13:00']);
    const c = await pro.post(`/api/pro/agenda/${a.body.id}/cancelar`);
    assert.deepEqual(c.body.vaga, { data: DIA, inicio: '10:00', fim: '11:00' });
  });

  test('profissional cadastrada compra adicional com o mesmo e-mail: vai direto para o perfil', async () => {
    const { pro } = await H.buyAndActivate(srv, { order: 'ORD-UP1', pacote: 'base', email: 'upgrade@example.com', nome: 'Duda', whatsapp: '48999990004', estudio: 'Duda Nails' });
    const ev = await H.kiwifyEvent(srv.base, H.purchasePayload('ORD-UP2', 'agenda', 'upgrade@example.com'));
    assert.equal(ev.body.acao, 'vinculada ao perfil existente');
    assert.deepEqual((await pro.get('/api/pro/painel')).body.recursos.sort(), ['agenda', 'base']);
    assert.equal((await srv.db.one("SELECT COUNT(*) n FROM professionals WHERE phone = '5548999990004'")).n, 1);
  });

  test('adicional comprado com outro e-mail: ativação com o WhatsApp já cadastrado pede a senha e vincula ao perfil existente', async () => {
    const { pro } = await H.buyAndActivate(srv, { order: 'ORD-UP3', pacote: 'base', email: 'eli1@example.com', nome: 'Eli', whatsapp: '48999990005', estudio: 'Eli Nails' });
    await H.kiwifyEvent(srv.base, H.purchasePayload('ORD-UP4', 'whatsapp', 'eli.outro@example.com'));
    const token = (await H.lastActivationToken(srv.db, 'eli.outro@example.com'));
    const d = H.device(srv.base);
    const r1 = await d.post('/api/ativacao/' + token, { nome: 'Eli', whatsapp: '48999990005', estudio: 'Novo' });
    assert.equal(r1.status, 409);
    assert.equal(r1.body.precisa_senha, true);
    assert.equal((await d.post('/api/ativacao/' + token, { nome: 'Eli', whatsapp: '48999990005', senha_atual: 'errada1' })).status, 401);
    const r2 = await d.post('/api/ativacao/' + token, { nome: 'Eli', whatsapp: '48999990005', senha_atual: 'senha123' });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.novo, false);
    assert.deepEqual((await pro.get('/api/pro/painel')).body.recursos.sort(), ['base', 'whatsapp']);
    assert.equal((await srv.db.one("SELECT COUNT(*) n FROM studios st JOIN professionals p ON p.id = st.professional_id WHERE p.phone = '5548999990005'")).n, 1);
  });

  test('profissional logada usa o link de outra compra: "Adicionar ao meu estúdio"', async () => {
    const { pro } = await H.buyAndActivate(srv, { order: 'ORD-UP5', pacote: 'base', email: 'fe1@example.com', nome: 'Fe', whatsapp: '48999990006', estudio: 'Fe Nails' });
    await H.kiwifyEvent(srv.base, H.purchasePayload('ORD-UP6', 'agenda', 'fe2@example.com'));
    const token = (await H.lastActivationToken(srv.db, 'fe2@example.com'));
    assert.equal((await pro.get('/api/ativacao/' + token)).body.conta_atual.nome, 'Fe');
    assert.equal((await pro.post('/api/ativacao/' + token, { usar_conta_atual: true })).status, 200);
    assert.ok((await pro.get('/api/pro/painel')).body.recursos.includes('agenda'));
  });

  test('reembolso revisa o acesso considerando as outras compras válidas', async () => {
    const { pro } = await H.buyAndActivate(srv, { order: 'ORD-R1', pacote: 'base', email: 'reemb@example.com', nome: 'Gio', whatsapp: '48999990007', estudio: 'Gio Nails' });
    await H.kiwifyEvent(srv.base, H.purchasePayload('ORD-R2', 'completo', 'reemb@example.com'));
    assert.deepEqual((await pro.get('/api/pro/painel')).body.recursos.sort(), ['agenda', 'base', 'whatsapp']);
    // reembolso do pacote completo: continua com o básico da outra compra
    const rf = await H.kiwifyEvent(srv.base, H.purchasePayload('ORD-R2', 'completo', 'reemb@example.com', 'refunded', 'order_refunded'));
    assert.equal(rf.status, 200);
    assert.deepEqual((await pro.get('/api/pro/painel')).body.recursos, ['base']);
    assert.equal((await pro.get('/api/pro/agenda')).status, 403);
    // reembolso repetido e aprovação atrasada não reativam
    assert.equal((await H.kiwifyEvent(srv.base, H.purchasePayload('ORD-R2', 'completo', 'reemb@example.com', 'refunded', 'order_refunded'))).body.duplicado, true);
    await H.kiwifyEvent(srv.base, { ...H.purchasePayload('ORD-R2', 'completo', 'reemb@example.com'), order_status: 'approved' });
    assert.deepEqual((await pro.get('/api/pro/painel')).body.recursos, ['base']);
    // reembolso da última compra válida: acesso inativo
    await H.kiwifyEvent(srv.base, H.purchasePayload('ORD-R1', 'base', 'reemb@example.com', 'chargedback', 'chargeback'));
    const p = await pro.get('/api/pro/painel');
    assert.equal(p.body.ativo, false);
    assert.equal((await pro.get('/api/pro/lista')).status, 403);
  });

  test('oferta desconhecida não libera acesso', async () => {
    const r = await H.kiwifyEvent(srv.base, { ...H.purchasePayload('ORD-UNK', 'base', 'unk@example.com'), checkout_link: 'OUTRA123', Product: { product_id: 'outro' } });
    assert.equal(r.status, 200);
    assert.equal((await srv.db.one("SELECT status FROM purchases WHERE order_id = 'ORD-UNK'")).status, 'oferta_desconhecida');
    assert.equal((await H.lastActivationToken(srv.db, 'unk@example.com')), null);
  });

  test('o link de ativação de compra reembolsada antes da ativação não funciona', async () => {
    await H.kiwifyEvent(srv.base, H.purchasePayload('ORD-RA', 'base', 'ra@example.com'));
    const token = (await H.lastActivationToken(srv.db, 'ra@example.com'));
    await H.kiwifyEvent(srv.base, H.purchasePayload('ORD-RA', 'base', 'ra@example.com', 'refunded', 'order_refunded'));
    const r = await H.device(srv.base).post('/api/ativacao/' + token, { nome: 'Rã', whatsapp: '48999990008', estudio: 'Rã', senha: 'senha123' });
    assert.equal(r.status, 403);
  });
});

describe('Senha: entrar, esqueci e limites', () => {
  test('muitas tentativas erradas bloqueiam o número por um tempo', async () => {
    const d = H.device(srv.base);
    await H.clientJoin(srv, d, 'unhas-da-ana', 'Teca', '11955550000', 'certa1');
    for (let k = 0; k < 10; k++) await d.post('/api/entrar', { whatsapp: '11955550000', senha: 'errada' });
    const r = await d.post('/api/entrar', { whatsapp: '11955550000', senha: 'certa1' });
    assert.equal(r.status, 429);
  });
  test('login com número sem cadastro informa que não existe', async () => {
    const r = await H.device(srv.base).post('/api/entrar', { whatsapp: '11912345678', senha: 'x' });
    assert.equal(r.status, 404);
    assert.equal(r.body.sem_cadastro, true);
  });
  test('profissional esqueceu a senha: link no e-mail da compra, entra e cria outra', async () => {
    await H.buyAndActivate(srv, { order: 'ORD-ESQ', email: 'esq@example.com', nome: 'Gabi Rocha', whatsapp: '41988887777', estudio: 'Gabi Nails' });
    const d = H.device(srv.base);
    const r = await d.post('/api/senha/esqueci', { whatsapp: '41988887777' });
    assert.equal(r.body.tipo, 'email');
    assert.equal(r.body.email.includes('esq@example.com'), false); // e-mail mascarado
    const body = (await srv.db.one("SELECT body FROM outbox WHERE recipient = 'esq@example.com' ORDER BY id DESC LIMIT 1")).body;
    const link = body.match(/\/entrar\/link\/[A-Za-z0-9_-]+/)[0];
    const go = await d.raw('GET', link);
    assert.equal(go.status, 302);
    assert.equal(go.headers.get('location'), '/app/painel/conta?nova_senha=1');
    assert.equal((await d.raw('GET', link)).headers.get('location'), '/app/entrar?link=expirado'); // link de uso único
    assert.equal((await d.post('/api/conta/senha', { senha: 'nova456' })).status, 200);
    const e = H.device(srv.base);
    assert.equal((await e.post('/api/entrar', { whatsapp: '41988887777', senha: 'senha123' })).status, 401);
    assert.equal((await e.post('/api/entrar', { whatsapp: '41988887777', senha: 'nova456' })).body.profissional, true);
  });
  test('cliente esqueceu a senha: o estúdio gera um código e ela cria outra', async () => {
    const { pro } = await H.buyAndActivate(srv, { order: 'ORD-CODC', email: 'codc@example.com', nome: 'Lia Melo', whatsapp: '51977776666', estudio: 'Lia Esmalteria' });
    const slug = (await pro.get('/api/pro/painel')).body.estudio.slug;
    await H.clientJoin(srv, H.device(srv.base), slug, 'Duda', '51911112222', 'antiga');
    const outra = await H.buyAndActivate(srv, { order: 'ORD-CODX', email: 'codx@example.com', nome: 'Zoe', whatsapp: '51900001111', estudio: 'Zoe Nails' });
    const cid = (await srv.db.one("SELECT id FROM clients WHERE phone = '5551911112222'")).id;
    assert.equal((await outra.pro.post(`/api/pro/clientes/${cid}/codigo`)).status, 404); // outro estúdio não gera
    const g = await pro.post(`/api/pro/clientes/${cid}/codigo`);
    assert.match(g.body.codigo, /^\d{6}$/);
    assert.ok(g.body.whatsapp_link.startsWith('https://wa.me/5551911112222?text='));
    const d = H.device(srv.base);
    assert.equal((await d.post('/api/senha/esqueci', { whatsapp: '51911112222' })).body.tipo, 'estudio');
    assert.equal((await d.post('/api/senha/codigo', { whatsapp: '51911112222', codigo: '000000', senha: 'nova1' })).status, 400);
    const ok = await d.post('/api/senha/codigo', { whatsapp: '51911112222', codigo: g.body.codigo, senha: 'nova1' });
    assert.equal(ok.status, 200);
    assert.equal((await d.get('/api/cliente/estudios/' + slug)).status, 200);
    assert.equal((await d.post('/api/senha/codigo', { whatsapp: '51911112222', codigo: g.body.codigo, senha: 'outra2' })).status, 400); // uso único
    assert.equal((await H.device(srv.base).post('/api/entrar', { whatsapp: '51911112222', senha: 'nova1' })).body.cliente, true);
  });
  test('cliente colocada na fila pela profissional cria a senha ao abrir o link', async () => {
    const { pro } = await H.buyAndActivate(srv, { order: 'ORD-MAN', email: 'man@example.com', nome: 'Nina Reis', whatsapp: '61988880000', estudio: 'Nina Studio' });
    const slug = (await pro.get('/api/pro/painel')).body.estudio.slug;
    const svc = await addService(pro, 'Manutenção', 60);
    const add = await pro.post('/api/pro/lista', { nome: 'Lu', whatsapp: '61922220000', servico_id: svc, disponibilidade: [{ dias: [1, 2], inicio: '09:00', fim: '12:00' }] });
    assert.equal(add.status, 200);
    const d = H.device(srv.base);
    const e = await d.post('/api/entrar', { whatsapp: '61922220000', senha: 'qualquer' });
    assert.equal(e.body.sem_senha, true);
    const j = await H.clientJoin(srv, d, slug, 'Lu', '61922220000', 'luzinha');
    assert.equal(j.status, 200);
    assert.equal((await d.get('/api/cliente/estudios/' + slug)).body.pedidos.length, 1);
  });
});

describe('Painel do dono (/admin)', () => {
  test('exige a senha e mostra resumo, compras, profissionais e webhooks', async () => {
    const d = H.device(srv.base);
    assert.equal((await d.get('/api/admin/resumo')).status, 401);
    assert.equal((await d.post('/api/admin/entrar', { senha: 'errada' })).status, 401);
    assert.equal((await d.post('/api/admin/entrar', { senha: 'senha-do-dono-teste' })).status, 200);
    const r = await d.get('/api/admin/resumo');
    assert.equal(r.status, 200);
    assert.ok(r.body.estudios > 0);
    assert.ok(r.body.faturamento > 0);
    const c = await d.get('/api/admin/compras?q=flow@example.com');
    assert.equal(c.body.compras[0].estudio, 'Studio Carla');
    const p = await d.get('/api/admin/profissionais?q=11966665555');
    assert.equal(p.body.profissionais[0].name, 'Carla Dias');
    assert.deepEqual(p.body.profissionais[0].recursos, ['base']);
    const w = await d.get('/api/admin/webhooks');
    assert.ok(w.body.eventos.length > 0);
    // sessão de profissional ou cliente não abre o painel do dono
    const { pro } = await H.buyAndActivate(srv, { order: 'ORD-ADM', email: 'adm@example.com', nome: 'Bela', whatsapp: '71988880000', estudio: 'Bela Nails' });
    assert.equal((await pro.get('/api/admin/resumo')).status, 401);
  });
  test('compra sem ativar: novo link de ativação para mandar pelo suporte', async () => {
    const d = H.device(srv.base);
    await d.post('/api/admin/entrar', { senha: 'senha-do-dono-teste' });
    await H.kiwifyEvent(srv.base, H.purchasePayload('ORD-SUP', 'agenda', 'suporte@example.com'));
    const id = (await d.get('/api/admin/compras?q=suporte@example.com')).body.compras[0].id;
    const old = (await H.lastActivationToken(srv.db, 'suporte@example.com'));
    const g = await d.post(`/api/admin/compras/${id}/link`);
    assert.match(g.body.link, /\/ativar\/[A-Za-z0-9_-]+$/);
    assert.equal((await H.device(srv.base).get('/api/ativacao/' + old)).status, 404); // o link antigo deixa de valer
    const tok = g.body.link.split('/ativar/')[1];
    const a = await H.device(srv.base).post('/api/ativacao/' + tok, { nome: 'Sol', whatsapp: '71977770000', estudio: 'Sol Studio', senha: 'sol12345' });
    assert.equal(a.status, 200);
    assert.equal((await d.post(`/api/admin/compras/${id}/link`)).status, 409);
  });
  test('cortesia libera o pacote sem passar pela Kiwify e não entra no faturamento', async () => {
    const d = H.device(srv.base);
    await d.post('/api/admin/entrar', { senha: 'senha-do-dono-teste' });
    const antes = (await d.get('/api/admin/resumo')).body.faturamento;
    const c = await d.post('/api/admin/cortesia', { email: 'parceira@example.com', pacote: 'completo', nome: 'Parceira' });
    assert.ok(c.body.link);
    const pro = H.device(srv.base);
    await pro.post('/api/ativacao/' + c.body.link.split('/ativar/')[1], { nome: 'Parceira', whatsapp: '71966660000', estudio: 'Parceira Nails', senha: 'parc1234' });
    assert.deepEqual((await pro.get('/api/pro/painel')).body.recursos.sort(), ['agenda', 'base', 'whatsapp']);
    assert.equal((await d.get('/api/admin/resumo')).body.faturamento, antes);
  });
  test('link para nova senha da profissional (suporte)', async () => {
    const d = H.device(srv.base);
    await d.post('/api/admin/entrar', { senha: 'senha-do-dono-teste' });
    const id = (await d.get('/api/admin/profissionais?q=Carla')).body.profissionais[0].id;
    const l = await d.post(`/api/admin/profissionais/${id}/link-senha`);
    const go = await H.device(srv.base).raw('GET', l.body.link.replace(/^https?:\/\/[^/]+/, ''));
    assert.equal(go.headers.get('location'), '/app/painel/conta?nova_senha=1');
  });
});

describe('LGPD: cliente exclui a conta', () => {
  test('dados pessoais saem, pedidos abertos são encerrados e ela não entra mais', async () => {
    const { pro } = await H.buyAndActivate(srv, { order: 'ORD-LGPD', email: 'lgpd@example.com', nome: 'Íris', whatsapp: '81988880000', estudio: 'Íris Nails' });
    const slug = (await pro.get('/api/pro/painel')).body.estudio.slug;
    const svc = await addService(pro, 'Manutenção', 60);
    const c = H.device(srv.base);
    await H.clientJoin(srv, c, slug, 'Tati', '81922220000', 'tati12');
    await c.post(`/api/cliente/estudios/${slug}/pedidos`, { servico_id: svc, disponibilidade: [{ dias: [1, 2, 3], inicio: '09:00', fim: '12:00' }] });
    assert.equal((await c.post('/api/cliente/excluir-conta', { senha: 'errada' })).status, 401);
    assert.equal((await c.post('/api/cliente/excluir-conta', { senha: 'tati12' })).status, 200);
    assert.equal((await srv.db.one("SELECT COUNT(*) n FROM clients WHERE phone = '5581922220000'")).n, 0);
    assert.equal((await pro.get('/api/pro/lista')).body.pedidos.length, 0);
    assert.equal((await c.get('/api/cliente/estudios/' + slug)).status, 401);
    assert.equal((await H.device(srv.base).post('/api/entrar', { whatsapp: '81922220000', senha: 'tati12' })).status, 404);
    // o mesmo número pode se cadastrar de novo do zero
    assert.equal((await H.clientJoin(srv, H.device(srv.base), slug, 'Tati', '81922220000', 'nova12')).status, 200);
  });
});

describe('Provedores reais (chamadas simuladas com fetch falso)', () => {
  const config = require('../server/lib/config');
  const { makeProviders } = require('../server/lib/providers');
  const { open } = require('../server/lib/db');
  test('Resend e WhatsApp Cloud: formato das chamadas', async () => {
    const db = await open(':memory:');
    const calls = [];
    const fake = async (url, opt) => { calls.push({ url, body: JSON.parse(opt.body), auth: opt.headers.Authorization }); return { ok: true, status: 200, json: async () => ({ id: 'x' }) }; };
    const old = { ...config };
    Object.assign(config, { EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_x', WHATSAPP_AUTO_PROVIDER: 'whatsapp_cloud' });
    try {
      const pv = makeProviders(db, { fetch: fake });
      await pv.sendEmail('a@example.com', 'Assunto', 'Texto');
      assert.equal(calls[0].url, 'https://api.resend.com/emails');
      assert.equal(calls[0].auth, 'Bearer re_x');
      assert.deepEqual(calls[0].body.to, ['a@example.com']);
      assert.equal(calls[0].body.text, 'Texto');
      assert.match(calls[0].body.html, /Encaixe Express/);
      await pv.sendEmail('a@example.com', 'Ativação', 'Oi <b>!\n\nhttps://x.example/ativar/abc', { texto: 'Criar meu estúdio', url: 'https://x.example/ativar/abc' });
      assert.match(calls[1].body.html, /href="https:\/\/x\.example\/ativar\/abc"[^>]*>Criar meu estúdio</);
      assert.ok(!calls[1].body.html.includes('<b>!')); // texto escapado
      calls.splice(0, 1);
      await pv.sendStudioTemplate({ phone_number_id: '555', token_enc: 'enc' }, () => 'tok', '5511999998888', 'encaixe_confirmacao', ['Ju', '17/12', '15h', 'manutenção', 'Studio'], 'prévia');
      assert.match(calls[1].url, /graph\.facebook\.com\/v\d+\.\d+\/555\/messages$/);
      assert.equal(calls[1].auth, 'Bearer tok');
      assert.equal(calls[1].body.template.name, 'encaixe_confirmacao');
      assert.equal(calls[1].body.template.components[0].parameters.length, 5);
    } finally { Object.assign(config, old); db.close(); }
  });
});
