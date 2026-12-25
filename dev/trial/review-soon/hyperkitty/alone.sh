# HOME WORK COMMAND...: run COMMAND with its own /tmp and a /home of its own run alone.
set -e
home=$1 work=$2; shift 2
mkdir -p /mnt/own /mnt/plugins "$home/.tmp"
mount --bind "$home" /mnt/own
mount --bind /home/plugins /mnt/plugins
mount --bind "$home/.tmp" /tmp
chmod 1777 /tmp
mount -t tmpfs none /home
mount -t tmpfs none /root/.claude
mkdir -p "$home" /home/plugins
mount --move /mnt/own "$home" 2>/dev/null || mount --bind /mnt/own "$home"
mount --bind /mnt/plugins /home/plugins
cd "$work"
exec "$@"
