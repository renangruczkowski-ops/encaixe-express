# Como hospedar o Encaixe Express

> **Vai usar o Netlify?** Siga o guia [COMO_PUBLICAR_NETLIFY.md](COMO_PUBLICAR_NETLIFY.md), que usa Netlify + Supabase (sem servidor próprio). Este guia aqui é para VPS ou Docker.

Este pacote tem tudo junto no mesmo endereço:

- **`/`**: a página de vendas (com o botão “Entrar” no topo)
- **`/app`**: o sistema (profissional e cliente)
- **`/studio/nome-do-estudio`**: o link que cada profissional manda para as clientes
- **`/admin`**: o **seu painel de dono** (vendas, estúdios, suporte e cortesias)

> **Importante:** o sistema precisa de um servidor que rode **Node.js** e guarde o banco num **disco que não se apaga**. Hospedagem comum de site (só HTML/PHP, como a hospedagem compartilhada de painel cPanel) e o GitHub Pages **não rodam** o sistema. Use uma **VPS** (caminho A) ou um serviço com **Docker + disco** (caminho B).

Antes de começar, separe:

1. Um **domínio** (ex.: `encaixeexpress.com.br`) com acesso ao painel de DNS.
2. Uma conta no **Resend** (resend.com) para enviar os e-mails de ativação e de “esqueci minha senha”.
3. Acesso à sua conta da **Kiwify**.

---

## Caminho A: VPS (recomendado)

Funciona em qualquer VPS com **Ubuntu 22.04/24.04** ou **Debian 12** (Hostinger VPS, DigitalOcean, Contabo, Magalu Cloud, etc.). 1 GB de memória basta.

1. **Crie a VPS** com Ubuntu 24.04 e anote o **IP** dela.
2. **Aponte o domínio**: no painel de DNS do domínio, crie dois registros do tipo **A**:
   - nome `@` → IP da VPS
   - nome `www` → IP da VPS

   Pode levar de alguns minutos a algumas horas para valer.
3. **Envie o arquivo** `encaixe-express-sistema.zip` para a VPS. Pelo computador, no terminal:

   ```bash
   scp encaixe-express-sistema.zip root@IP-DA-VPS:/root/
   ```

   (Ou use o gerenciador de arquivos do painel da VPS, se ele tiver.)
4. **Entre na VPS** pelo terminal (ou pelo “terminal web” do painel):

   ```bash
   ssh root@IP-DA-VPS
   ```
5. **Instale** (troque pelo seu domínio):

   ```bash
   apt-get update && apt-get install -y unzip
   ```

   ```bash
   cd /root && unzip encaixe-express-sistema.zip && cd encaixe-express
   ```

   ```bash
   bash deploy/instalar-vps.sh encaixeexpress.com.br
   ```

   O instalador coloca o Node.js 22, o Caddy (que cria o HTTPS sozinho), o serviço que mantém o sistema ligado e um backup diário do banco. Ele já gera o `APP_SECRET`, preenche o endereço e define o remetente dos e-mails como `acesso@seudominio.com.br`.
6. **Preencha os 2 itens que faltam** no arquivo de configuração:

   ```bash
   nano /opt/encaixe-express/.env
   ```

   - `KIWIFY_WEBHOOK_TOKEN=` (veja “Kiwify” abaixo)
   - `RESEND_API_KEY=` (veja “Resend” abaixo)

   Salve com `Ctrl+O`, `Enter` e saia com `Ctrl+X`.
7. **Ligue o sistema**:

   ```bash
   systemctl restart encaixe-express
   ```

   ```bash
   systemctl status encaixe-express
   ```

   Deve aparecer “active (running)”. Se aparecer “Configuração de produção incompleta”, a mensagem diz qual item falta no `.env`.
8. Abra `https://seudominio.com.br` no celular. Pronto.
9. **Seu painel de dono:** `https://seudominio.com.br/admin`. A senha aparece no fim da instalação (e fica em `ADMIN_SENHA` no `.env`).

**Comandos úteis na VPS**

- Ver o que está acontecendo (inclui cada compra que chega da Kiwify):

  ```bash
  journalctl -u encaixe-express -f
  ```
- Fazer um backup agora (fica em `/opt/encaixe-express/data/backups/`):

  ```bash
  cd /opt/encaixe-express && sudo -u encaixe node scripts/backup.js
  ```
- **Atualizar** para uma versão nova do sistema: envie o zip novo, descompacte e rode de novo `bash deploy/instalar-vps.sh seudominio.com.br`, depois `systemctl restart encaixe-express`. O `.env` e o banco são mantidos.

---

## Caminho B: Render, Railway ou Fly.io (Docker)

O pacote tem um `Dockerfile` pronto.

1. Coloque o código num repositório do GitHub (o branch `sistema-encaixe-express` já tem tudo).
2. Crie um serviço **Web Service** a partir do repositório, usando o **Dockerfile**.
3. Crie um **disco persistente** montado em **`/data`** (no Render: “Disks”; no Railway: “Volumes”). Sem disco, o banco é apagado a cada reinício. Em geral o disco só existe nos planos pagos.
4. Cadastre as variáveis de ambiente:

   | Variável | Valor |
   |---|---|
   | `BASE_URL` | `https://seudominio.com.br` (ou o endereço que o serviço der) |
   | `APP_SECRET` | 64 letras e números aleatórios (gere com `openssl rand -hex 32`) |
   | `KIWIFY_WEBHOOK_TOKEN` | token do webhook da Kiwify |
   | `RESEND_API_KEY` | chave do Resend |
   | `EMAIL_REMETENTE` | `Encaixe Express <acesso@seudominio.com.br>` |

   | `ADMIN_SENHA` | senha do seu painel em `/admin` (12+ caracteres) |

   `DB_FILE=/data/encaixe.db`, `TRUST_PROXY=1` e `PORT=3000` já vêm no Dockerfile.
5. Verificação de saúde (health check): `/api/saude`.
6. Ligue o seu domínio nas configurações do serviço.

---

## Resend (e-mails)

1. Crie a conta em resend.com.
2. Em **Domains**, adicione o seu domínio e crie no seu DNS os registros que o Resend mostrar. Espere ficar “Verified”.
3. Em **API Keys**, crie uma chave e cole em `RESEND_API_KEY`.
4. Em `EMAIL_REMETENTE`, use um endereço desse domínio, por exemplo `Encaixe Express <acesso@seudominio.com.br>`.

## Kiwify

1. **Apps → Webhooks → Criar webhook**
   - URL: `https://seudominio.com.br/api/webhooks/kiwify`
   - Produtos: os do Encaixe Express (todas as ofertas)
   - Eventos: compra aprovada, compra recusada, Pix gerado, boleto gerado, reembolso e chargeback
   - Copie o **token** para `KIWIFY_WEBHOOK_TOKEN` e reinicie o sistema.
2. **Entrega do produto** (área de membros / link de acesso): use `https://seudominio.com.br/app/profissional`. Lá a compradora pede o link de ativação com o e-mail da compra, caso não encontre o e-mail.
3. **Teste antes de vender**: use “Testar webhook” na Kiwify e veja no log (`journalctl -u encaixe-express -f`) a linha `Kiwify: pedido … → link de ativação emitido (base)`.
   - Se aparecer `oferta desconhecida`, a Kiwify mandou um identificador de oferta diferente do esperado. Me envie a linha do log e eu ajusto o `KIWIFY_OFERTAS`.
4. Faça uma **compra real de teste** com um cupom, ative, crie o estúdio e peça o reembolso para conferir que o acesso é encerrado.

## Como cada pessoa entra

- **Profissional (primeira vez):** compra → e-mail “Seu acesso ao Encaixe Express está liberado” → toca no link → preenche nome, WhatsApp, nome do estúdio e cria uma senha → painel aberto.
- **Cliente (primeira vez):** abre o link do estúdio → nome, WhatsApp e cria uma senha → já pode pedir encaixe.
- **Quem já tem cadastro:** `/app` → “Já tenho cadastro” → WhatsApp + senha. O aparelho fica conectado por 6 meses.
- **Esqueceu a senha:**
  - profissional recebe um link no e-mail da compra;
  - cliente pede à profissional, que toca em ⋯ na Fila → “Código para nova senha” e manda o código pelo WhatsApp.

## Seu painel de dono (`/admin`)

- **Resumo:** faturamento das compras aprovadas, estúdios, clientes, encaixes, reembolsos.
- **Compras:** busque pelo e-mail ou nome. Quem comprou e não achou o e-mail: “Gerar link de ativação” e mande pelo WhatsApp, ou “Reenviar e-mail”.
- **Estúdios:** cada profissional com os pacotes liberados e o uso. Esqueceu a senha e não tem acesso ao e-mail: “Link para nova senha” e mande pelo WhatsApp.
- **Cortesia:** libera qualquer pacote para um e-mail (parcerias, sorteios). Não entra no faturamento.
- **Kiwify:** cada evento recebido. Se aparecer “oferta desconhecida”, a Kiwify mandou um identificador que o sistema não reconhece.

## App no celular

Na primeira vez que a profissional abre o painel no celular aparece o botão **“📲 Instalar app”**. No Android instala direto; no iPhone mostra o passo a passo (Compartilhar → Adicionar à Tela de Início). O ícone abre o sistema em tela cheia, como um aplicativo.

## Checklist final

- [ ] `https://seudominio.com.br` abre a página de vendas com cadeado (HTTPS)
- [ ] `https://seudominio.com.br/api/saude` mostra `{"ok":true}`
- [ ] “Testar webhook” da Kiwify aparece no log
- [ ] Compra de teste → e-mail chegou → estúdio criado
- [ ] Link do estúdio aberto em outro celular → cliente cadastrada → pedido aparece na Fila
- [ ] `https://seudominio.com.br/admin` abre com a sua senha
- [ ] Backup diário em `/opt/encaixe-express/data/backups/` (VPS) ou disco com backup no serviço (Docker)
