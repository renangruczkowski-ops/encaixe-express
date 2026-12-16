# Colocar o Encaixe Express no ar: Netlify + Supabase

O **Netlify** mostra as telas e roda o servidor do sistema. O **Supabase** guarda os dados: profissionais, clientes, fila, vagas e compras. Os dois têm plano grátis para começar.

> **Importante:** arrastar a pasta para o Netlify ("Drop") **não funciona** para este sistema. Desse jeito o Netlify só publica as telas, sem o servidor, e aparece "Page not found". O sistema precisa ser ligado ao GitHub, como explicado abaixo. Depois disso, toda atualização que eu fizer no GitHub vai para o ar sozinha.

---

## Passo 1: criar o banco no Supabase (5 minutos)

1. Entre em **supabase.com** e crie uma conta. Dá para entrar com o GitHub.
2. Clique em **New project** e preencha assim:
   - **Name:** `encaixe-express`
   - **Database Password:** crie uma senha **só com letras e números** (sem símbolos) e **guarde essa senha**.
   - **Region:** escolha **East US (North Virginia)**.
     O servidor do Netlify fica nos Estados Unidos e, com o banco perto dele, o sistema responde bem mais rápido. Para as clientes não muda nada.
3. Clique em **Create new project** e espere uns 2 minutos.
4. No alto da página do projeto, clique em **Connect**.
5. Procure **Transaction pooler** e copie o endereço. Ele é parecido com este:
   ```
   postgresql://postgres.abcdefgh:[YOUR-PASSWORD]@aws-0-us-east-1.pooler.supabase.com:6543/postgres
   ```
6. Troque `[YOUR-PASSWORD]` pela senha que você criou, sem os colchetes. Esse endereço completo é a sua **DATABASE_URL**.

As tabelas não precisam ser criadas: o sistema cria tudo sozinho na primeira vez que abrir.

---

## Passo 2: ligar o Netlify ao GitHub (5 minutos)

1. No Netlify, clique em **Add new project → Import an existing project → GitHub**.
2. Autorize o Netlify a ver o GitHub e escolha o repositório **encaixe-express**.
3. Em **Branch to deploy**, escolha **`sistema-encaixe-express`**.
4. Não mexa no resto (build command, publish directory). O arquivo `netlify.toml` do projeto já preenche tudo.
5. Clique em **Add environment variables** e cadastre as variáveis da tabela abaixo.
6. Clique em **Deploy**.

| Variável | O que colocar |
|---|---|
| `DATABASE_URL` | o endereço do Supabase (Passo 1) |
| `ADMIN_SENHA` | a senha do seu painel de dono, com 12 caracteres ou mais |
| `KIWIFY_WEBHOOK_TOKEN` | o token do webhook da Kiwify (Passo 3) |
| `RESEND_API_KEY` | a chave do Resend (Passo 4) |
| `EMAIL_REMETENTE` | quem envia os e-mails, por exemplo `Encaixe Express <acesso@seudominio.com.br>` |

Se faltar alguma variável, o sistema não liga e avisa qual está faltando. Depois de salvar uma variável nova, vá em **Deploys → Trigger deploy → Deploy site** para ela valer.

Quando terminar, o Netlify mostra o endereço do site, algo como `https://encaixe-express.netlify.app`:

- **Entrada do sistema:** `https://SEU-SITE/app`
- **Seu painel de dono:** `https://SEU-SITE/admin`
- **Link de cada estúdio:** `https://SEU-SITE/studio/nome-do-estudio`, que aparece no painel da profissional

Para usar um domínio próprio, como `app.encaixeexpress.com.br`, vá em **Domain management** no Netlify.

---

## Passo 3: Kiwify

1. Na Kiwify, vá em **Apps → Webhooks → Criar webhook**.
2. Em **URL**, coloque: `https://SEU-SITE/api/webhooks/kiwify`
3. Em **Token**, coloque um texto aleatório e use **o mesmo texto** na variável `KIWIFY_WEBHOOK_TOKEN` do Netlify.
4. Marque os eventos de compra aprovada, reembolso e chargeback.
5. Clique em **Testar webhook**. O teste aparece no seu painel de dono, na aba **Kiwify**.
6. Faça uma compra de teste e peça o reembolso, para conferir o caminho inteiro.

## Passo 4: Resend (e-mails de ativação e de senha)

1. Crie uma conta em **resend.com**.
2. Em **Domains**, adicione o seu domínio e siga as instruções para ele ser verificado.
   Sem um domínio verificado, os e-mails não chegam às compradoras.
3. Em **API Keys**, crie uma chave e coloque na variável `RESEND_API_KEY`.
4. Em `EMAIL_REMETENTE`, use um endereço desse domínio, por exemplo `Encaixe Express <acesso@seudominio.com.br>`.

Se uma compradora não receber o e-mail, abra o **painel de dono → Compras → Gerar link** e mande o link pelo WhatsApp.

---

## Bom saber

- **Lembretes automáticos** (adicional WhatsApp Automático): o Netlify roda essa tarefa a cada 10 minutos, sem você configurar nada.
- **Plano grátis do Supabase:** um projeto parado por 7 dias seguidos é pausado. Com o sistema em uso isso não acontece; se acontecer, é só abrir o Supabase e clicar em **Restore**.
- **Cópia dos dados:** no Supabase, em **Database → Backups**.
- **O app no celular:** a profissional toca em **📲 Instalar app** no painel, e o sistema vira um ícone na tela inicial.
