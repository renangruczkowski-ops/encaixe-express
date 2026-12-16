#!/usr/bin/env bash
# Instalação do Encaixe Express em um servidor Ubuntu 22.04/24.04 ou Debian 12 novo.
# Uso (como root, dentro da pasta descompactada):  bash deploy/instalar-vps.sh seudominio.com.br
set -euo pipefail
DOMINIO="${1:?Informe o domínio. Ex.: bash deploy/instalar-vps.sh encaixeexpress.com.br}"
DESTINO=/opt/encaixe-express

echo "== 1/5 Node.js 22"
if ! node -v 2>/dev/null | grep -qE '^v(2[2-9]|[3-9][0-9])\.'; then
  apt-get update
  apt-get install -y ca-certificates curl gnupg
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -v

echo "== 2/5 Caddy (HTTPS automático)"
if ! command -v caddy >/dev/null; then
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gnupg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update
  apt-get install -y caddy
fi

echo "== 3/5 Arquivos em $DESTINO"
id encaixe >/dev/null 2>&1 || useradd --system --home "$DESTINO" --shell /usr/sbin/nologin encaixe
mkdir -p "$DESTINO/data"
for f in package.json package-lock.json index.html server ui assets scripts deploy; do [ -e "$f" ] && cp -r "$f" "$DESTINO/"; done
if [ ! -f "$DESTINO/.env" ]; then
  cp .env.example "$DESTINO/.env"
  SEGREDO=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
  ADMIN=$(node -e "console.log(require('crypto').randomBytes(12).toString('base64url'))")
  sed -i "s|^APP_SECRET=.*|APP_SECRET=$SEGREDO|; s|^BASE_URL=.*|BASE_URL=https://$DOMINIO|; s|^DB_FILE=.*|DB_FILE=$DESTINO/data/encaixe.db|; s|^EMAIL_REMETENTE=.*|EMAIL_REMETENTE=Encaixe Express <acesso@$DOMINIO>|; s|^ADMIN_SENHA=.*|ADMIN_SENHA=$ADMIN|" "$DESTINO/.env"
fi
chown -R encaixe:encaixe "$DESTINO"
chmod 600 "$DESTINO/.env"

echo "== 4/5 Serviço"
NODE_BIN=$(command -v node)
sed "s|/usr/bin/node|$NODE_BIN|" deploy/encaixe-express.service > /etc/systemd/system/encaixe-express.service
systemctl daemon-reload
systemctl enable encaixe-express

echo "== 5/5 HTTPS para $DOMINIO"
mkdir -p /etc/caddy
printf '%s, www.%s {\n\tencode gzip\n\treverse_proxy 127.0.0.1:3000\n}\n' "$DOMINIO" "$DOMINIO" > /etc/caddy/Caddyfile
systemctl reload caddy || systemctl restart caddy

# Backup diário às 3h
mkdir -p /etc/cron.d
echo "0 3 * * * encaixe cd $DESTINO && $NODE_BIN scripts/backup.js >/dev/null 2>&1" > /etc/cron.d/encaixe-express-backup

echo
echo "Quase pronto! Falta preencher 2 itens em $DESTINO/.env:"
echo "  KIWIFY_WEBHOOK_TOKEN e RESEND_API_KEY"
echo "(o remetente dos e-mails ficou acesso@$DOMINIO: verifique esse domínio no Resend)"
echo
echo "Painel do dono: https://$DOMINIO/admin"
echo "Senha do painel: $(grep '^ADMIN_SENHA=' "$DESTINO/.env" | cut -d= -f2-)   (guarde; dá para trocar no .env)"
echo "Depois rode:  systemctl restart encaixe-express && systemctl status encaixe-express"
