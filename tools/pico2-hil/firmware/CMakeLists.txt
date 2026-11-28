# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: code.
# Test images for the pico2 P1-F3 board-load checks on real hardware (HIL-01, 02, 04, 05, 06, 07, 09, 10; docs/hardware/p1-f3-runs/).
# Development only, not part of the site. Board pico2_w, platform rp2350-riscv. Every image has USB stdio with the SDK's reset
# interface, so `picotool reboot -f -u` returns the board to BOOTSEL without a hand on the button (unattended runs).
#   cmake -S tools/pico2-hil/firmware -B <outside the repository> -G Ninja -DPICO_BOARD=pico2_w -DPICO_PLATFORM=rp2350-riscv
cmake_minimum_required(VERSION 3.13)
include($ENV{PICO_SDK_PATH}/external/pico_sdk_import.cmake)
project(mavilera_hil C CXX ASM)
set(CMAKE_C_STANDARD 11)
pico_sdk_init()

function(hil_image NAME SRC)
  add_executable(${NAME} ${SRC})
  target_link_libraries(${NAME} pico_stdlib)
  pico_enable_stdio_usb(${NAME} 1)
  pico_enable_stdio_uart(${NAME} 1)
  pico_add_extra_outputs(${NAME})
endfunction()

# blink<n>-<half>ms: GP15 (rig red LED, tester channel DP15) toggles every <half> ms; prints "build <n> half <ms> tick <k>"
foreach(PAIR "1;100" "2;200" "3;300" "4;400" "5;500")
  list(GET PAIR 0 N)
  list(GET PAIR 1 MS)
  hil_image(blink${N}-${MS}ms blink.c)
  target_compile_definitions(blink${N}-${MS}ms PRIVATE BUILD_NO=${N} HALF_MS=${MS})
endforeach()

# RAM image (REBOOT2 RAM_IMAGE): double flash, 50 ms, then 600 ms off; runs from SRAM only
hil_image(ramblink blink.c)
target_compile_definitions(ramblink PRIVATE BUILD_NO=90 HALF_MS=50 DOUBLE_FLASH=1)
pico_set_binary_type(ramblink no_flash)

# USB stdio for the serial monitor (HIL-06): a line per second, GP15 toggles each second, typed characters echoed in [ ]
hil_image(usbhello usbhello.c)

# HIL-07 C and assembly (SDK-built part): C calls assembly and the assembly calls C; GP15 high 100/200/300 ms in turn, low 100 ms
hil_image(casm "casm.c;casm_pattern.S")

# T13 (interruption late in the write): blink3 with 512 KiB of padding in flash, so that a load lasts several seconds
hil_image(bigblink3-300ms blink.c)
target_compile_definitions(bigblink3-300ms PRIVATE BUILD_NO=33 HALF_MS=300 PAD_KB=512)

# T17 (attended unplug): blink3 with 3,000 KiB of padding, so that a load lasts long enough for a person to pull the cable
hil_image(hugeblink3-300ms blink.c)
target_compile_definitions(hugeblink3-300ms PRIVATE BUILD_NO=34 HALF_MS=300 PAD_KB=3000)
