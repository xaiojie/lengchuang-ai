#!/bin/sh
set -eu
mkdir -p /out
cp /boot/vmlinuz-virt /out/vmlinuz
set -- /lib/modules/*
[ "$#" = 1 ] && [ -d "$1" ]
release=${1##*/}
mkdir -p "/guest/lib/modules/$release"
for driver in virtio_pci virtio_console; do
    modprobe --set-version "$release" --show-depends "$driver" > "/tmp/$driver.modules"
    while read -r action file flags; do
        [ "$action" = insmod ] || continue
        mkdir -p "/guest${file%/*}"
        cp "$file" "/guest$file"
    done < "/tmp/$driver.modules"
done
for name in modules.order modules.builtin modules.builtin.modinfo; do
    cp "/lib/modules/$release/$name" "/guest/lib/modules/$release/"
done
depmod -b /guest "$release"
cd /guest
# The guest has no block device. All files and all transient writes live in RAM.
find . | LC_ALL=C sort | cpio -o -H newc > /tmp/guest.cpio
zstd -q -T1 -6 /tmp/guest.cpio -o /out/initramfs.zst
rm /tmp/guest.cpio
chmod 444 /out/vmlinuz /out/initramfs.zst
cd /out
sha256sum vmlinuz initramfs.zst > SHA256SUMS
