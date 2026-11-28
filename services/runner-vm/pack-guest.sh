#!/bin/sh
# Keep the kernel drivers, fsck and entrypoint in RAM. DSH runs from SquashFS.
set -eu
set -- /lib/modules/*
[ "$#" = 1 ] && [ -d "$1" ]
release=${1##*/}
modules="/early/lib/modules/$release"
mkdir -p "$modules" /out
# ext4's metadata checksum is a crypto algorithm selected at runtime.
for driver in virtio_mmio virtio_console virtio_blk squashfs crc32c_generic ext4; do
    modprobe --set-version "$release" --show-depends "$driver" > /tmp/lc-modules
    while read -r operation path rest; do
        [ "$operation" = insmod ] || continue
        mkdir -p "/early${path%/*}"
        cp "$path" "/early$path"
    done < /tmp/lc-modules
done
for file in modules.order modules.builtin modules.builtin.modinfo; do
    cp "/lib/modules/$release/$file" "$modules/"
done
depmod -b /early "$release"
cp /boot/vmlinuz-virt /out/vmlinuz
cd /early
find . | LC_ALL=C sort | cpio -o -H newc > /tmp/runner-boot.cpio
zstd -q -T1 -6 /tmp/runner-boot.cpio -o /out/initramfs.zst
chmod 0444 /out/vmlinuz /out/initramfs.zst
