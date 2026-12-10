#!/usr/bin/env bash
# Compila el firmware del charm desde la terminal (sin el Arduino IDE) con arduino-cli, y deja build/charm.bin: un solo archivo
# con todo (arranque, particiones y programa), listo para cargar con esptool (python):
#   python3 -m esptool --chip esp32s3 write-flash 0x0 build/charm.bin
# Hace falta arduino-cli (https://arduino.github.io/arduino-cli/latest/installation/) y Python 3 con esptool (pip install esptool).
set -euo pipefail
cd "$(dirname "$0")"
command -v arduino-cli >/dev/null || { echo "Falta arduino-cli: https://arduino.github.io/arduino-cli/latest/installation/"; exit 1; }
python3 -m esptool version >/dev/null 2>&1 || { echo "Falta esptool: pip install esptool"; exit 1; }

URL=https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli core update-index --additional-urls "$URL"
arduino-cli core install esp32:esp32@3.3.0 --additional-urls "$URL"

# los mismos ajustes de placa que en el Arduino IDE (README.md): 16 MB de flash con dos lugares para el programa (para actualizarlo
# por wifi más adelante), PSRAM de 8 MB y el USB como monitor serie
FQBN="esp32:esp32:esp32s3:FlashSize=16M,PSRAM=opi,CDCOnBoot=cdc,PartitionScheme=app3M_fat9M_16MB"
arduino-cli compile --fqbn "$FQBN" --output-dir build .

BOOT_APP0="$(arduino-cli config get directories.data)/packages/esp32/hardware/esp32/3.3.0/tools/partitions/boot_app0.bin"
python3 -m esptool --chip esp32s3 merge-bin -o build/charm.bin --flash-mode dio --flash-freq 80m --flash-size 16MB \
  0x0 build/charm.ino.bootloader.bin 0x8000 build/charm.ino.partitions.bin 0xe000 "$BOOT_APP0" 0x10000 build/charm.ino.bin
echo
echo "Listo: build/charm.bin. Para cargarlo (con la placa conectada por USB):"
echo "  python3 -m esptool --chip esp32s3 write-flash 0x0 build/charm.bin"
echo "(Por cable, siempre charm.bin: build/charm.ino.bin es solo el programa y en 0x0 el charm no arranca.)"
