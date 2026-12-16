# Encaixe Express

> **Publicar no Netlify + Supabase:** veja [COMO_PUBLICAR_NETLIFY.md](COMO_PUBLICAR_NETLIFY.md). VPS ou Docker: [COMO_HOSPEDAR.md](COMO_HOSPEDAR.md).

Página de vendas e sistema do Encaixe Express. O sistema faz o caminho completo: compra na Kiwify → link de ativação → estúdio da profissional → link público → cliente pede encaixe → profissional encontra quem cabe na vaga e confirma.

- `index.html` e `assets/`: página de vendas (continua funcionando sozinha no GitHub Pages)
- `server/`: servidor (Node.js 22.5+, sem dependências externas, banco SQLite)
- `ui/`: aplicativo (profissional e cliente), feito para celular
- `test/`: testes da API e teste de ponta a ponta no celular

## O que o sistema tem

- **Página de vendas** em `/`, com o botão “Entrar”.
- **Profissional:** ativação da compra, painel (Vaga, Fila, Mensagens), serviços, histórico, Agenda Completa e WhatsApp Automático (adicionais), link do estúdio para as clientes.
- **Cliente:** cadastro pelo link do estúdio (nome, WhatsApp e senha), pedidos de encaixe, status atualizado sozinho, vários estúdios na mesma conta, exclusão da conta (LGPD).
- **Painel do dono** em `/admin`: faturamento, compras, estúdios, eventos da Kiwify, link de ativação ou de nova senha para mandar pelo WhatsApp do suporte e acesso de cortesia.
- **App no celular:** pode ser instalado na tela inicial (Android e iPhone) e abre a última versão salva quando a internet cai.
- **Privacidade** em `/privacidade`.
- E-mails com a identidade visual (ativação, nova senha, adicional liberado).

## Rodar no seu computador para testar (modo simulação)

Precisa do [Node.js 22.5 ou mais novo](https://nodejs.org).

```bash
npm run simulacao
```

Abra http://localhost:3000/dev. Escolha um pacote, toque em “Enviar evento simulado” e abra o link de ativação. No modo simulação:

- e-mails (ativação e “esqueci minha senha”) e mensagens automáticas ficam na “Caixa de saída” em `/dev`;
- nada é enviado para fora.

| Endereço | O que é |
|---|---|
| `/` | Página de vendas |
| `/app` | Tela de entrada: “Sou a Profissional”, “Sou cliente”, “Já tenho cadastro” |
| `/ativar/<token>` | Link de ativação enviado após a compra aprovada |
| `/app/painel` | Painel da profissional |
| `/studio/<nome-do-estudio>` | Link público do estúdio (cadastro e área da cliente) |
| `/admin` | Painel do dono (precisa de `ADMIN_SENHA`) |
| `/privacidade` | Privacidade e dados |
| `/dev` | Ferramentas de teste (só existe com `SIMULACAO=1`, nunca em produção) |

Para rodar os testes:

```bash
npm test
```

```bash
npm run test:celular
```

`npm run test:celular` usa o Playwright com Chromium e salva capturas em `test/screens/`.

## Colocar em produção

O passo a passo completo, para quem nunca hospedou um sistema, está em **[COMO_HOSPEDAR.md](COMO_HOSPEDAR.md)**. Resumo:

1. Hospede num serviço que rode Node.js 22.5+ (ou Docker) e tenha **disco persistente** para o banco: uma VPS (`deploy/instalar-vps.sh` instala tudo), Render, Railway ou Fly.io (`Dockerfile`). Hospedagem só de sites (PHP/HTML) e o GitHub Pages não rodam o sistema.
2. Preencha o `.env` (modelo em `.env.example`). Em produção são 5 itens: `BASE_URL`, `APP_SECRET`, `KIWIFY_WEBHOOK_TOKEN`, `RESEND_API_KEY` e `EMAIL_REMETENTE`. O servidor recusa iniciar se faltar algum e diz qual. Para o painel do dono, defina também `ADMIN_SENHA` (o instalador da VPS já gera uma).
3. Comando de início: `npm start`. Verificação de saúde: `GET /api/saude`.
4. Backup do banco: `node scripts/backup.js` (o instalador da VPS agenda um por dia).

### Kiwify
- **Apps → Webhooks → Criar webhook**
  - URL: `https://SEU-DOMINIO/api/webhooks/kiwify`
  - Produtos: os do Encaixe Express
  - Eventos: compra aprovada, compra recusada, Pix gerado, boleto gerado, reembolso e chargeback
  - Copie o token para `KIWIFY_WEBHOOK_TOKEN`
- **Entrega do produto:** use como acesso externo o link `https://SEU-DOMINIO/app/profissional`. Lá a compradora pede o link de ativação pelo e-mail da compra.
- **Antes de vender:** use “Testar webhook” na Kiwify e confira em `webhook_events` (tabela do banco) se a oferta foi reconhecida. O sistema identifica a oferta pelo código do link de checkout (`6uu9fod`, `ATH6p6C`, `x2UvqtT`, `gCkpF73`), pelo ID da oferta ou pelo ID do produto. Se a Kiwify enviar outro identificador, adicione-o em `KIWIFY_OFERTAS`.

### E-mail (link de ativação e “esqueci minha senha”)
Crie uma conta no Resend, verifique o domínio do remetente e preencha `RESEND_API_KEY` e `EMAIL_REMETENTE`.

### Entrar na conta
- **Profissional:** cria a senha na ativação (nome, WhatsApp, nome do estúdio e senha). Depois entra em “Já tenho cadastro” com WhatsApp + senha. Esqueceu: recebe um link no e-mail da compra para criar outra.
- **Cliente:** no link do estúdio informa nome, WhatsApp e cria uma senha. Em outro estúdio ou outro aparelho, só o WhatsApp e a senha. Esqueceu: a profissional toca em ⋯ na fila → “Código para nova senha” e manda o código de 6 números pelo WhatsApp.
- Não há código por SMS/WhatsApp para entrar, então não é preciso contratar Twilio nem WhatsApp Cloud API da plataforma.

### WhatsApp Automático (adicional)
Cada profissional conecta o próprio número comercial no painel, na aba WhatsApp Automático. Ela informa o número, o Phone Number ID e o token da WhatsApp Cloud API. A conta dela na Meta precisa ter dois modelos aprovados (categoria utilidade, pt_BR), cada um com 5 variáveis:

- `encaixe_confirmacao`: “Oi, {{1}}! Seu horário no {{5}} está confirmado: {{2}} às {{3}}, {{4}}. Se tiver um imprevisto, responda esta mensagem.”
- `encaixe_lembrete`: “Oi, {{1}}! Lembrete do {{5}}: {{2}} às {{3}}, {{4}}. Até logo!”

## Regras implementadas
- Uma compra (order_id) é registrada uma única vez. Um evento repetido não duplica compra, e-mail ou ativação. Pagamento pendente não libera acesso. Reembolso e chargeback recalculam o acesso com base nas outras compras válidas.
- **Pacotes, validados no servidor:**

  | Pacote | O que libera |
  |---|---|
  | `base` (R$ 12,90) | painel, link, lista, busca, mensagens, guia |
  | `agenda` (R$ 14,89) | `base` + calendário e lembretes |
  | `whatsapp` (R$ 14,89) | `base` + envio automático |
  | `completo` (R$ 16,88) | tudo |
- **Mesma profissional, nova compra:** se o e-mail da compra é o mesmo, a compra é vinculada direto ao perfil. Se o e-mail é outro, o link de ativação vincula a compra ao WhatsApp já cadastrado, depois da senha desse cadastro.
- **Encaixe:** aparecem só as clientes disponíveis na janela cujo serviço cabe inteiro, em ordem de entrada na fila, com o horário sugerido de cada uma. Uma vaga só aceita um encaixe confirmado. Isso é garantido por uma transação e por um índice único no banco.
- **Isolamento:** toda consulta da profissional é filtrada pelo estúdio dela. A cliente só vê os próprios pedidos, e só nos estúdios em que entrou.
- **Sessão:** fica num cookie HttpOnly. As ações exigem um cabeçalho do app, como proteção contra CSRF. As senhas ficam guardadas com scrypt e sal (nunca em texto). Há limite de tentativas por número e por IP (10 senhas erradas em 15 minutos bloqueiam o número por um tempo). O código de nova senha da cliente vale 24 horas, aceita 5 tentativas e é de uso único. O token do WhatsApp de cada estúdio fica cifrado no banco (AES-256-GCM).
