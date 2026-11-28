#!/bin/sh
set -eu
set -- /lib/modules/*
[ "$#" = 1 ] && [ -d "$1" ]
release=${1##*/}
modules=/early/lib/modules/$release
mkdir -p "$modules" /out /early/payload /early/newroot /early/sys /early/proc /early/dev
for driver in virtio_pci virtio_console virtio_blk squashfs; do
    modprobe --set-version "$release" --show-depends "$driver" > /tmp/browser-modules
    while read -r op path more; do
        [ "$op" = insmod ] || continue
        mkdir -p "/early${path%/*}"
        cp "$path" "/early$path"
    done < /tmp/browser-modules
done
for f in modules.order modules.builtin modules.builtin.modinfo; do cp "/lib/modules/$release/$f" "$modules/"; done
depmod -b /early "$release"
cp /boot/vmlinuz-virt /out/vmlinuz
chmod 0755 /early/init
cd /early
find . | LC_ALL=C sort | cpio -o -H newc > /tmp/early.cpio
zstd -q -T1 -6 /tmp/early.cpio -o /out/initramfs.zst
