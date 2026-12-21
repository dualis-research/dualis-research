#!/bin/bash
# Who may SSH into the Dualis server, written in full (run as root: `bash web/deploy/rekey.sh` from the server's checkout
# /srv/collector/repo). Public keys only: their private halves never leave their owners. Thierry 2026-12-21: the
# old console deploy key (a copy of it left with Kevin) is replaced, Antoine gets his own key, then port 22 reopens.
# Every key not listed here is dropped. Safe to run again: it rewrites the same files.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "rekey: run it as root"; exit 1; }

# The console deploy (made on Thierry's PC; GitHub secret CONSOLE_DEPLOY_KEY holds its private half): may only run the deploy hook.
DEPLOY='command="/srv/console/deploy-hook.sh",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAireEGMqRSGoP2LqThvhfe4zyTH0AxkfAmCpkshy6bJ dualis-deploy'
# Antoine's Mac (SHA256:UI6c9eVyEz2PLhI2Amw/1sa3ObYzlUaL5BQy4EG6MZM).
ANTOINE='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAlhQKUpND3f4qy95A0MS5oWn9/7LpX7oZWrjmJxGtCL antoine-dualis'

write() { # write <user> <home> <keys>
  install -d -m 700 -o "$1" -g "$1" "$2/.ssh"
  [ -f "$2/.ssh/authorized_keys" ] && cp "$2/.ssh/authorized_keys" "$2/.ssh/authorized_keys.bak-$(date -u +%Y%m%d%H%M)"
  printf '%s\n' "$3" > "$2/.ssh/authorized_keys"
  chown "$1:$1" "$2/.ssh/authorized_keys"
  chmod 600 "$2/.ssh/authorized_keys"
}
write deploy /home/deploy "$DEPLOY"
write root /root "$ANTOINE"

# Keys only, never a password, over SSH (the Hetzner web console is not SSH: Thierry's root login there is unchanged).
printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n' > /etc/ssh/sshd_config.d/00-dualis.conf
sshd -t
systemctl reload ssh 2>/dev/null || systemctl reload sshd

echo "--- every authorized_keys on this server now:"
for f in /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys; do
  [ -f "$f" ] && awk -v f="$f" '{print f": "$NF}' "$f"
done
echo "--- sshd:"
sshd -T | grep -Ei '^(passwordauthentication|permitrootlogin|kbdinteractiveauthentication) '
echo "rekey: done"
