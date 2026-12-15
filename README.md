# Encaixe Express

Página de vendas e sistema do Encaixe Express. O sistema faz o caminho completo: compra na Kiwify → link de ativação → estúdio da profissional → link público → cliente pede encaixe → profissional encontra quem cabe na vaga e confirma.

- `index.html` e `assets/`: página de vendas (continua funcionando sozinha no GitHub Pages)
- `server/`: servidor (Node.js 22.5+, sem dependências externas, banco SQLite)
- `ui/`: aplicativo (profissional e cliente), feito para celular
- `test/`: testes da API e teste de ponta a ponta no celular

## Abrir e testar no seu computador (modo simulação)

Precisa do [Node.js 22.5 ou mais novo](https://nodejs.org).

```bash
npm run simulacao
```

Abra http://localhost:3000/dev. Escolha um pacote, toque em “Enviar evento simulado” e abra o link de ativação. No modo simulação:

- o código de acesso aparece na própria tela, numa caixa amarela;
- e-mails, códigos e mensagens automáticas ficam na “Caixa de saída” em `/dev`;
- nada é enviado para fora.

| Endereço | O que é |
|---|---|
| `/` | Página de vendas |
| `/app` | Tela de entrada: “Sou a Profissional”, “Sou cliente”, “Já tenho cadastro” |
| `/ativar/<token>` | Link de ativação enviado após a compra aprovada |
| `/app/painel` | Painel da profissional |
| `/studio/<nome-do-estudio>` | Link público do estúdio (cadastro e área da cliente) |
| `/dev` | Ferramentas de simulação (só com `SIMULACAO=1`) |

Para rodar os testes:

```bash
npm test
```

```bash
npm run test:celular
```

`npm run test:celular` usa o Playwright com Chromium e salva capturas em `test/screens/`.

## Colocar em produção

1. Hospede em um serviço que rode Node.js e tenha **disco persistente** para o SQLite, por exemplo Render, Railway, Fly.io ou uma VPS. O GitHub Pages não roda servidor.
2. Copie `.env.example` para `.env` (ou cadastre as variáveis no painel da hospedagem) e preencha os campos. O servidor recusa iniciar em produção se faltar algum campo obrigatório e diz qual falta.
3. Comando de início: `npm start`.

### Kiwify
- **Apps → Webhooks → Criar webhook**
  - URL: `https://SEU-DOMINIO/api/webhooks/kiwify`
  - Produtos: os do Encaixe Express
  - Eventos: compra aprovada, compra recusada, Pix gerado, boleto gerado, reembolso e chargeback
  - Copie o token para `KIWIFY_WEBHOOK_TOKEN`
- **Entrega do produto:** use como acesso externo o link `https://SEU-DOMINIO/app/profissional`. Lá a compradora pede o link de ativação pelo e-mail da compra.
- **Antes de vender:** use “Testar webhook” na Kiwify e confira em `webhook_events` (tabela do banco) se a oferta foi reconhecida. O sistema identifica a oferta pelo código do link de checkout (`6uu9fod`, `ATH6p6C`, `x2UvqtT`, `gCkpF73`), pelo ID da oferta ou pelo ID do produto. Se a Kiwify enviar outro identificador, adicione-o em `KIWIFY_OFERTAS`.

### Código de acesso (WhatsApp da plataforma)
- **WhatsApp Cloud API (Meta):** crie um modelo de **autenticação** chamado `codigo_acesso` (pt_BR, botão “copiar código”) e preencha `WA_PLATAFORMA_PHONE_NUMBER_ID` e `WA_PLATAFORMA_TOKEN`.
- **Twilio Verify, como alternativa:** use `OTP_PROVIDER=twilio_verify` e as três chaves do Twilio.

### E-mail (link de ativação)
Crie uma conta no Resend, verifique o domínio do remetente e preencha `RESEND_API_KEY` e `EMAIL_REMETENTE`.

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
- **Mesma profissional, nova compra:** se o e-mail da compra é o mesmo, a compra é vinculada direto ao perfil. Se o e-mail é outro, o link de ativação vincula a compra ao WhatsApp já cadastrado, depois do código de acesso.
- **Encaixe:** aparecem só as clientes disponíveis na janela cujo serviço cabe inteiro, em ordem de entrada na fila, com o horário sugerido de cada uma. Uma vaga só aceita um encaixe confirmado. Isso é garantido por uma transação e por um índice único no banco.
- **Isolamento:** toda consulta da profissional é filtrada pelo estúdio dela. A cliente só vê os próprios pedidos, e só nos estúdios em que entrou.
- **Sessão:** fica num cookie HttpOnly. As ações exigem um cabeçalho do app, como proteção contra CSRF. Os códigos de acesso valem 10 minutos e aceitam 5 tentativas. Há limite de envios por número e por IP. O token do WhatsApp de cada estúdio fica cifrado no banco (AES-256-GCM).
