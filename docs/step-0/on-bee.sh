#!/usr/bin/env bash
# Run hostile.mjs on bee, from this Mac, and bring its numbers back:
#
#     DEPS=<folder with node_modules> BROWSERS=webkit ONLY=freeze docs/step-0/on-bee.sh <name> <out folder>
#
# Browsers never start on the person's Mac. Everything goes into one run directory under
# ~/kehikko-ci/runs/, removed by a trap. The browsers run in user, network, PID and mount namespaces of
# their own: no network but a loopback and a dummy link, only their own processes, and no files of the
# machine's people (/home, /mnt, /root, /run, /var, /tmp and the rest are empty; the pinned bun and
# browsers are there read-only). At most 15 minutes; then everything in the PID namespace is killed.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
name="${1:?a name for the run}" out="${2:?where to put the numbers}"
[[ "$name" =~ ^[a-z0-9-]+$ ]] || { echo "not a name: $name" >&2; exit 2; }
for value in "${BROWSERS:-}" "${ONLY:-}" "${LAYOUTS:-}" "${CASES:-}"; do
  [[ "$value" =~ ^[a-z,-]*$ ]] || { echo "not a list: $value" >&2; exit 2; }
done
mkdir -p "$out"
# Sent as one archive: nothing is fetched or cached on bee.
pack="$(mktemp -d)"
trap 'rm -rf -- "${pack:?}"' EXIT
cp "$here/hostile.mjs" "$pack/hostile.mjs"
COPYFILE_DISABLE=1 tar -C "$pack" --no-xattrs -czf "$pack/drive.tgz" hostile.mjs
COPYFILE_DISABLE=1 tar -C "${DEPS:?}" --no-xattrs -czf "$pack/deps.tgz" node_modules package.json
{
  printf 'NAME=%q\nexport BROWSERS=%q ONLY=%q LAYOUTS=%q CASES=%q\n' "$name" "${BROWSERS:-chromium,webkit}" "${ONLY:-gate}" "${LAYOUTS:-names,ports}" "${CASES:-}"
  cat <<'BEE'
set -euo pipefail
CI="$HOME/kehikko-ci" # // kehikot-storage: allow a folder on the CI machine, not this module's data
RUN="$CI/runs/prototypes-$NAME-$(date +%Y%m%d-%H%M%S)-$$"
mkdir -p "$RUN/home" "$RUN/tmp" "$RUN/src"
NS=
clean() {
  [ -z "$NS" ] || kill -KILL "$NS" 2>/dev/null || true
  case "$RUN" in "$HOME"/kehikko-ci/runs/prototypes-*) rm -rf -- "${RUN:?}" ;; esac
}
trap clean EXIT
trap 'exit 129' HUP INT TERM
BEE
  printf 'base64 -d > "$RUN/src/deps.tgz" <<"DEPS_END"\n'; base64 < "$pack/deps.tgz"; printf 'DEPS_END\n'
  printf 'base64 -d > "$RUN/src/drive.tgz" <<"DRIVE_END"\n'; base64 < "$pack/drive.tgz"; printf 'DRIVE_END\n'
  cat <<'BEE'
tar -C "$RUN/src" -xzf "$RUN/src/deps.tgz" 2>/dev/null; tar -C "$RUN/src" -xzf "$RUN/src/drive.tgz" 2>/dev/null
cat > "$RUN/src/inside.sh" <<'INSIDE'
set -euo pipefail
ip link set lo up; ip link add d0 type dummy; ip addr add 10.9.0.1/24 dev d0; ip link set d0 up; ip route add default via 10.9.0.2
# This network namespace's own setting: the drive, not root in there, answers DNS.
echo 0 > /proc/sys/net/ipv4/ip_unprivileged_port_start
mount --make-rprivate /
mount -t tmpfs none /mnt; mkdir /mnt/run /mnt/bun /mnt/pw
mount --bind "$RUN" /mnt/run
mount --bind "$CI/bun" /mnt/bun; mount -o remount,bind,ro /mnt/bun
mount --bind "$CI/ms-playwright" /mnt/pw; mount -o remount,bind,ro /mnt/pw
for empty in /home /root /run /tmp /var /srv /opt /media /dev/shm; do [ ! -d "$empty" ] || mount -t tmpfs none "$empty"; done
mkdir /var/tmp; chmod 1777 /tmp /var/tmp /dev/shm
for device in /dev/dxg /dev/vsock /dev/kvm /dev/fuse; do [ ! -e "$device" ] || mount --bind /dev/null "$device"; done
echo 'nameserver 127.0.0.1' > /mnt/run/resolv; echo '127.0.0.1 localhost prototypes.kehikot.localhost notes.kehikot.localhost' > /mnt/run/hosts
# /etc/resolv.conf is a link into /mnt or /run, both empty in here.
target="$(readlink -m /etc/resolv.conf)"; mkdir -p "$(dirname "$target")"; [ -e "$target" ] || : > "$target"
mount --bind /mnt/run/resolv "$target"
mount --bind /mnt/run/hosts /etc/hosts
cd /mnt/run/src
exec env -i LANG=C.UTF-8 PATH=/mnt/bun/bin:/usr/bin:/bin:/usr/sbin:/sbin HOME=/mnt/run/home TMPDIR=/mnt/run/tmp XDG_RUNTIME_DIR=/mnt/run/tmp \
  PLAYWRIGHT_BROWSERS_PATH=/mnt/pw PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 BROWSERS="$BROWSERS" ONLY="$ONLY" LAYOUTS="$LAYOUTS" CASES="$CASES" SINK_DNS=1 SINK_ADDRESS=10.9.0.1 \
  OUTER_PID="$OUTER_PID" OUTER_NET="$OUTER_NET" OUTER_MNT="$OUTER_MNT" \
  unshare -U --map-user=1000 --map-group=1000 -- setpriv --no-new-privs sh -c 'echo "inside: uid $(id -u); entries in /home: $(ls -A /home | wc -l); processes: $(ls /proc | grep -c "^[0-9]"); links: $(ip -br link | cut -c1-30 | tr "\n" ";")"; exec bun hostile.mjs /mnt/run/out.json'
INSIDE
export RUN CI OUTER_PID="$(readlink /proc/self/ns/pid)" OUTER_NET="$(readlink /proc/self/ns/net)" OUTER_MNT="$(readlink /proc/self/ns/mnt)"
timeout -k 15 840 unshare -Urnmpf --mount-proc --kill-child=SIGKILL bash "$RUN/src/inside.sh" > "$RUN/log" 2>&1 < /dev/null &
NS=$!
echo "run $RUN pid $NS started $(date -u +%FT%TZ) browsers=$BROWSERS only=$ONLY cases=$CASES layouts=$LAYOUTS"
code=0; wait "$NS" || code=$?
NS=
echo "ended $(date -u +%FT%TZ) exit $code"
cat "$RUN/log"
echo "--8<--"
base64 -w0 "$RUN/out.json" 2>/dev/null || true
echo
echo "--8<--"
clean; trap - EXIT
sleep 1
echo "left: directory $([ -e "$RUN" ] && echo THERE || echo gone); browser processes: $(ps -eo comm= | grep -ciE 'chrom|minibrowser|webkit|wpe' || true); processes naming the run: $(ps -eo args= | grep -F "$RUN" | grep -vc grep || true)"
BEE
} | ssh -o BatchMode=yes -o ServerAliveInterval=30 "${BEE_SSH:-bee}" "wsl -d ${BEE_DISTRO:-Ubuntu-24.04} -- bash -s" \
  | awk -v json="$out/$name.b64" '/^--8<--\r?$/ { on = !on; next } on { print > json; next } { print; fflush() }' | tee "$out/$name.log"
[ -s "$out/$name.b64" ] && tr -d '\r\n' < "$out/$name.b64" | base64 -d > "$out/$name.json"
rm -f -- "${out:?}/${name:?}.b64"
